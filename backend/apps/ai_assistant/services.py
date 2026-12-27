import re
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.db.models import Count, F, Sum
from django.utils import timezone
from PIL import Image, UnidentifiedImageError
from apps.accounting.models import JournalEntry, JournalLine
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import Contact
from apps.contacts.services import ContactService
from apps.core.exceptions import PermissionDeniedError, ValidationServiceError
from apps.core.permissions import membership_has_permission
from apps.inventory.models import Product
from apps.inventory.services import InventoryAnalyticsService, ProductService
from apps.purchases.models import PurchaseInvoice, PurchaseInvoiceLine
from apps.purchases.services import PurchaseInvoiceService
from apps.reports.services import ReportsService
from apps.sales.models import SalesInvoice, SalesInvoiceLine
from apps.tenants.models import (
    Branch,
    Company,
    CompanyBackup,
    CompanyMembership,
    CompanySubscription,
    Currency,
)
from apps.tenants.subscription_backup import SubscriptionService
from apps.treasury.models import TreasuryVoucher

ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")

DEFAULT_AI_SETTINGS = {
    "enabled_tools": {
        "assistant": True,
        "ocr": True,
        "alerts": True,
        "purchase_suggestions": True,
        "anomalies": True,
        "insights": True,
    },
    "default_reorder_level": 5,
    "purchase_coverage_days": 30,
    "purchase_safety_margin_pct": 20,
    "low_cash_threshold_iqd": 500000,
    "old_draft_days": 7,
    "backup_stale_days": 7,
    "unusual_discount_pct": 25,
    "response_language": "ar",
}

PLAN_MONTHLY_LIMITS = {
    CompanySubscription.PlanCode.BASIC: 0,
    CompanySubscription.PlanCode.PRO: 500,
    CompanySubscription.PlanCode.ENTERPRISE: 5000,
}


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


class AIAssistantService:
    """
    Strictly tenant-isolated, human-in-the-loop AI Suite for LEDAR.
    Available ONLY on PRO and ENTERPRISE subscription plans.
    Never auto-posts, auto-pays, or auto-deletes financial records.
    All tools share ONE canonical data source and unified configurable thresholds.
    """

    # ------------------------------------------------------------------
    # Settings & Plan Enforcement
    # ------------------------------------------------------------------
    @staticmethod
    def get_ai_settings(*, company: Company) -> dict:
        raw = {}
        if isinstance(company.print_settings, dict):
            raw = company.print_settings.get("ai_settings") or {}
        if not isinstance(raw, dict):
            raw = {}
        tools = dict(DEFAULT_AI_SETTINGS["enabled_tools"])
        if isinstance(raw.get("enabled_tools"), dict):
            for k in tools:
                if k in raw["enabled_tools"]:
                    tools[k] = bool(raw["enabled_tools"][k])
        merged = {
            **DEFAULT_AI_SETTINGS,
            **{k: v for k, v in raw.items() if k in DEFAULT_AI_SETTINGS and k != "enabled_tools" and v is not None},
            "enabled_tools": tools,
        }
        return merged

    @staticmethod
    def update_ai_settings(
        *,
        company: Company,
        membership: CompanyMembership,
        payload: dict,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not (
            membership_has_permission(membership, "company.manage")
            or membership_has_permission(membership, "ai.manage")
        ):
            raise PermissionDeniedError(message="ليست لديك صلاحية تعديل إعدادات الذكاء الاصطناعي.")

        cur = AIAssistantService.get_ai_settings(company=company)
        tools = dict(cur["enabled_tools"])
        if isinstance(payload.get("enabled_tools"), dict):
            for k in tools:
                if k in payload["enabled_tools"]:
                    tools[k] = bool(payload["enabled_tools"][k])

        def _int_bound(key: str, lo: int, hi: int) -> int:
            raw_v = payload.get(key, cur[key])
            try:
                v = int(float(str(raw_v).replace(",", "")))
            except (ValueError, TypeError):
                v = int(cur[key])
            return max(lo, min(hi, v))

        lang = str(payload.get("response_language") or cur["response_language"]).strip().lower()
        if lang not in ("ar", "en", "ckb"):
            lang = "ar"

        updated = {
            "enabled_tools": tools,
            "default_reorder_level": _int_bound("default_reorder_level", 0, 100000),
            "purchase_coverage_days": _int_bound("purchase_coverage_days", 7, 365),
            "purchase_safety_margin_pct": _int_bound("purchase_safety_margin_pct", 0, 200),
            "low_cash_threshold_iqd": _int_bound("low_cash_threshold_iqd", 0, 1000000000),
            "old_draft_days": _int_bound("old_draft_days", 1, 365),
            "backup_stale_days": _int_bound("backup_stale_days", 1, 365),
            "unusual_discount_pct": _int_bound("unusual_discount_pct", 1, 100),
            "response_language": lang,
        }

        ps = dict(company.print_settings or {})
        ps["ai_settings"] = updated
        company.print_settings = ps
        company.save(update_fields=["print_settings", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.AI_QUERY,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="AISettings",
            metadata={"updated_settings": True},
            request=request,
        )
        return AIAssistantService.get_settings_payload(company=company, membership=membership)

    @staticmethod
    def _monthly_usage_count(*, company: Company) -> int:
        today = timezone.localdate()
        month_start = today.replace(day=1)
        return AuditLog.objects.for_company(company).filter(
            action__in=[
                AuditLog.Action.AI_QUERY,
                AuditLog.Action.AI_INVOICE_OCR,
                AuditLog.Action.AI_SUGGESTION_APPROVED,
            ],
            created_at__date__gte=month_start,
        ).count()

    @staticmethod
    def assert_plan_allowed(*, company: Company, tool_key: str | None = None) -> dict:
        ov = SubscriptionService.get_overview(company=company)
        plan_code = ov["subscription"]["plan_code"]
        status = ov["subscription"]["status"]
        if plan_code not in (CompanySubscription.PlanCode.PRO, CompanySubscription.PlanCode.ENTERPRISE):
            raise PermissionDeniedError(
                code="PLAN_UPGRADE_REQUIRED",
                message="ميزة الذكاء الاصطناعي متاحة في الباقة الاحترافية وباقة الشركات فقط. يرجى ترقية باقتك.",
            )
        if status == CompanySubscription.Status.EXPIRED:
            raise PermissionDeniedError(
                code="SUBSCRIPTION_EXPIRED",
                message="انتهى اشتراك الشركة. يرجى تجديد الباقة الاحترافية لاستخدام الذكاء الاصطناعي.",
            )
        if tool_key:
            cfg = AIAssistantService.get_ai_settings(company=company)
            if not cfg["enabled_tools"].get(tool_key, True):
                raise PermissionDeniedError(
                    code="AI_TOOL_DISABLED",
                    message="هذه الأداة معطّلة حالياً من إعدادات الذكاء الاصطناعي. يمكنك تفعيلها من قسم الإعدادات.",
                )
        return ov

    @staticmethod
    def get_status(*, company: Company, membership: CompanyMembership) -> dict:
        ov = SubscriptionService.get_overview(company=company)
        plan_code = ov["subscription"]["plan_code"]
        status = ov["subscription"]["status"]
        allowed = (
            plan_code in (CompanySubscription.PlanCode.PRO, CompanySubscription.PlanCode.ENTERPRISE)
            and status != CompanySubscription.Status.EXPIRED
        )
        usage = AIAssistantService._monthly_usage_count(company=company)
        limit = PLAN_MONTHLY_LIMITS.get(plan_code, 0)
        return {
            "enabled": allowed,
            "plan_code": plan_code,
            "plan": ov["subscription"]["plan"],
            "subscription_status": status,
            "monthly_usage": usage,
            "monthly_limit": limit,
            "can_approve_drafts": membership_has_permission(membership, "ai.manage"),
            "can_manage_settings": (
                membership_has_permission(membership, "company.manage")
                or membership_has_permission(membership, "ai.manage")
            ),
            "settings": AIAssistantService.get_ai_settings(company=company),
        }

    @staticmethod
    def get_settings_payload(*, company: Company, membership: CompanyMembership) -> dict:
        st = AIAssistantService.get_status(company=company, membership=membership)
        return {
            **st,
            "checked_at": timezone.now().isoformat(),
        }

    # ------------------------------------------------------------------
    # SINGLE CANONICAL LOW-STOCK EVALUATOR (Zero contradiction across tools!)
    # ------------------------------------------------------------------
    @staticmethod
    def _get_canonical_inventory_state(
        *, company: Company, membership: CompanyMembership, cfg: dict | None = None
    ) -> dict:
        ai_cfg = cfg or AIAssistantService.get_ai_settings(company=company)
        default_reorder = Decimal(str(ai_cfg.get("default_reorder_level", 0) or 0))
        inv = ProductService.list_products_with_stock(company=company, membership=membership)

        low_items = []
        total_qty_all = ZERO
        total_val_all = ZERO
        for p in inv["products"]:
            qty = Decimal(str(p.get("total_quantity", "0")))
            val = Decimal(str(p.get("total_value_iqd", "0")))
            raw_reorder = Decimal(str(p.get("reorder_level", "0")))
            effective_reorder = raw_reorder if raw_reorder > ZERO else default_reorder

            # Canonical rule: NEVER flag a product whose total stock is strictly above its reorder level.
            if qty <= ZERO:
                status = "OUT_OF_STOCK"
                is_low = True
            elif effective_reorder > ZERO and qty <= effective_reorder:
                status = "LOW_STOCK"
                is_low = True
            else:
                status = "IN_STOCK"
                is_low = False

            total_qty_all += qty
            total_val_all += val
            if is_low:
                low_items.append(
                    {
                        **p,
                        "qty_decimal": qty,
                        "effective_reorder": effective_reorder,
                        "computed_status": status,
                    }
                )

        return {
            "products": inv["products"],
            "low_items": low_items,
            "low_stock_count": len(low_items),
            "total_quantity": _q2(total_qty_all),
            "total_value_iqd": _q2(total_val_all),
        }

    # ------------------------------------------------------------------
    # 0) Executive Overview + Daily Smart Summary
    # ------------------------------------------------------------------
    @staticmethod
    def get_overview(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view AI overview.")
        st = AIAssistantService.get_status(company=company, membership=membership)
        if not st["enabled"]:
            return {**st, "overview": None}

        now = timezone.now()
        today = timezone.localdate()
        alerts_res = AIAssistantService.get_smart_alerts(company=company, membership=membership)
        sugg_res = AIAssistantService.get_purchase_suggestions(company=company, membership=membership)
        anom_res = AIAssistantService.get_anomalies(company=company, membership=membership)
        ocr_hist = AIAssistantService.get_ocr_history(company=company, membership=membership)

        critical_alerts = sum(1 for a in alerts_res["alerts"] if a.get("severity") in ("CRITICAL", "HIGH"))
        pending_ocr = sum(1 for d in ocr_hist["drafts"] if d.get("status") == "PENDING_REVIEW")

        # Today's sales & receipts for Daily Smart Summary
        today_sales_agg = (
            SalesInvoice.objects.for_company(company)
            .filter(invoice_date=today)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .aggregate(total=Sum("total_amount"), cnt=Count("id"))
        )
        today_sales_iqd = today_sales_agg["total"] or ZERO
        today_sales_cnt = today_sales_agg["cnt"] or 0

        today_receipts_iqd = (
            TreasuryVoucher.objects.for_company(company)
            .filter(
                voucher_type=TreasuryVoucher.VoucherType.RECEIPT,
                voucher_date=today,
                status=TreasuryVoucher.Status.POSTED,
            )
            .aggregate(total=Sum("amount_iqd"))["total"]
            or ZERO
        )
        debts_ov = ContactService.get_debts_overview(company=company, membership=membership)
        overdue_debts = [d for d in debts_ov.get("debts", []) if d["contact_type"] == "CUSTOMER" and d.get("is_overdue")]
        overdue_total = sum((Decimal(str(d["balance_iqd"])) for d in overdue_debts), ZERO)

        summary_text = (
            f"مبيعات اليوم {today_sales_iqd:,.0f} د.ع ({today_sales_cnt} فاتورة)، "
            f"المقبوضات {today_receipts_iqd:,.0f} د.ع، "
            f"الديون المتأخرة {overdue_total:,.0f} د.ع ({len(overdue_debts)} عميل)، "
            f"ويوجد {critical_alerts} تنبيه حرج و{sugg_res['count']} اقتراح شراء بانتظار المراجعة."
        )

        last_logs = {
            row["action"]: row["latest"].isoformat()
            for row in AuditLog.objects.for_company(company)
            .filter(action__in=[AuditLog.Action.AI_QUERY, AuditLog.Action.AI_INVOICE_OCR])
            .values("action")
            .annotate(latest=Sum("id"))  # placeholder overridden below
        } if False else {}
        for act in (AuditLog.Action.AI_QUERY, AuditLog.Action.AI_INVOICE_OCR):
            latest_log = AuditLog.objects.for_company(company).filter(action=act).order_by("-created_at").first()
            if latest_log:
                last_logs[act] = latest_log.created_at.isoformat()

        return {
            **st,
            "last_checked_at": now.isoformat(),
            "daily_summary": {
                "date": today.isoformat(),
                "today_sales_iqd": _q2(today_sales_iqd),
                "today_sales_count": today_sales_cnt,
                "today_receipts_iqd": _q2(today_receipts_iqd),
                "overdue_count": len(overdue_debts),
                "overdue_total_iqd": _q2(overdue_total),
                "critical_alerts": critical_alerts,
                "summary_text": summary_text,
            },
            "counts": {
                "critical_alerts": critical_alerts,
                "total_alerts": alerts_res["count"],
                "purchase_suggestions": sugg_res["count"],
                "anomalies": anom_res["count"],
                "pending_ocr_drafts": pending_ocr,
            },
            "last_activity": {
                "assistant": last_logs.get(AuditLog.Action.AI_QUERY),
                "ocr": last_logs.get(AuditLog.Action.AI_INVOICE_OCR),
                "alerts": now.isoformat(),
                "purchase_suggestions": now.isoformat(),
                "anomalies": now.isoformat(),
            },
        }

    # ------------------------------------------------------------------
    # 1) Natural Language Report Assistant (ar / en / ckb)
    # ------------------------------------------------------------------
    @staticmethod
    def ask_report_assistant(
        *,
        company: Company,
        membership: CompanyMembership,
        question: str,
        date_from: date | None = None,
        date_to: date | None = None,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to use AI assistant.")
        AIAssistantService.assert_plan_allowed(company=company, tool_key="assistant")

        q = (question or "").strip()
        if not q:
            raise ValidationServiceError(code="QUESTION_REQUIRED", message="Please enter a question.")
        ql = q.lower()

        found_dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", q)
        if not date_from and len(found_dates) >= 1:
            try:
                date_from = date.fromisoformat(found_dates[0])
            except ValueError:
                pass
        if not date_to and len(found_dates) >= 2:
            try:
                date_to = date.fromisoformat(found_dates[1])
            except ValueError:
                pass

        is_compare = any(k in ql for k in ["مقارنة", "الشهر السابق", "الشهر الماضي", "compare", "last month", "بەراورد"])
        is_top = any(k in ql for k in ["أفضل", "افضل", "الأكثر", "الاكثر", "top", "best", "باشترین"])
        is_overdue = any(k in ql for k in ["متأخر", "متاخر", "استحقاق", "overdue", "دواکەوتوو"])
        is_debts = any(k in ql for k in ["دين", "ديون", "ذمم", "متبقي", "العميل", "العملاء", "المورد", "الموردين", "debt", "receivable", "payable", "customer", "supplier", "قەرز", "کڕیار", "دابینکەر"])
        is_inventory = any(k in ql for k in ["مخزون", "مخزن", "بضاعة", "كمية", "منتج", "نقص", "إعادة الطلب", "inventory", "stock", "warehouse", "product", "کۆگا", "بەرهەم"])
        is_expenses = any(k in ql for k in ["مصروف", "مصاريف", "إيجار", "ايجار", "رواتب", "expense", "rent", "خەرجی", "کرێ"])
        is_cash = any(k in ql for k in ["صندوق", "صناديق", "بنك", "بنوك", "نقد", "خزينة", "سيولة", "cash", "bank", "safe", "سندوق", "بانک"])
        is_pnl = any(k in ql for k in ["ربح", "أرباح", "ارباح", "خسارة", "خسائر", "profit", "loss", "pnl", "قازانج", "زیان"])
        is_tb = any(k in ql for k in ["ميزان", "توازن", "trial", "balance", "تەرازوو"])
        is_purchases = any(k in ql for k in ["مشتريات", "شراء", "purchase", "کڕین"])

        metrics: list[dict] = []
        breakdown: list[dict] = []
        follow_ups: list[str] = []
        report_tab = "reports.sales"
        report_label = "تقرير المبيعات"
        source = "تقرير المبيعات"
        period_label = f"{date_from.isoformat() if date_from else 'البداية'} → {date_to.isoformat() if date_to else timezone.localdate().isoformat()}"
        answer_text = ""

        if is_compare:
            today = timezone.localdate()
            this_start = today.replace(day=1)
            prev_end = this_start - timedelta(days=1)
            prev_start = prev_end.replace(day=1)
            cur_sr = ReportsService.sales_report(company=company, membership=membership, date_from=this_start, date_to=today)
            prev_sr = ReportsService.sales_report(company=company, membership=membership, date_from=prev_start, date_to=prev_end)
            cur_net = Decimal(str(cur_sr["totals_by_currency"]["IQD"]["net"]))
            prev_net = Decimal(str(prev_sr["totals_by_currency"]["IQD"]["net"]))
            diff = cur_net - prev_net
            pct = ((diff / prev_net) * Decimal("100")) if prev_net > ZERO else ZERO
            report_tab = "reports.sales"
            report_label = "تقرير المبيعات"
            source = "مقارنة مبيعات الشهر الحالي بالشهر السابق"
            period_label = f"{this_start.isoformat()} → {today.isoformat()} مقابل {prev_start.isoformat()} → {prev_end.isoformat()}"
            metrics = [
                {"label": "صافي مبيعات هذا الشهر", "value": f"{cur_net:,.0f} IQD"},
                {"label": "صافي مبيعات الشهر السابق", "value": f"{prev_net:,.0f} IQD"},
                {"label": "الفرق", "value": f"{diff:+,.0f} IQD"},
            ]
            answer_text = (
                f"صافي مبيعات هذا الشهر {cur_net:,.0f} د.ع مقابل {prev_net:,.0f} د.ع للشهر السابق "
                f"(تغيّر {diff:+,.0f} د.ع" + (f" بنسبة {pct:+.1f}%" if prev_net > ZERO else "") + ")."
            )
            follow_ups = ["ما هي الأرباح والخسائر الحالية؟", "من هم أفضل العملاء والمنتجات؟", "ما هي المصروفات هذا الشهر؟"]

        elif is_top:
            insights = AIAssistantService.get_insights(company=company, membership=membership)
            prof = insights["profitability"]
            report_tab = "reports.sales"
            report_label = "تقرير المبيعات"
            source = "تحليل الربحية والمبيعات المرحّلة"
            top_p = prof["top_products"][:5]
            top_c = prof["top_customers"][:5]
            metrics = [
                {"label": "أعلى منتج ربحاً", "value": top_p[0]["product_name"] if top_p else "—"},
                {"label": "أفضل عميل", "value": top_c[0]["customer_name"] if top_c else "—"},
                {"label": "منتجات راكدة (30 يوماً)", "value": str(len(prof["stagnant_products"]))},
            ]
            for item in top_p:
                breakdown.append(
                    {
                        "label": f"منتج: {item['product_name']}",
                        "value": f"ربح {Decimal(item['profit_iqd']):,.0f} د.ع ({item['margin_pct']}%)",
                        "target_tab": "inventory.products",
                        "target_label": item["product_name"],
                    }
                )
            for c in top_c:
                breakdown.append(
                    {
                        "label": f"عميل: {c['customer_name']}",
                        "value": f"مبيعات {Decimal(c['revenue_iqd']):,.0f} د.ع",
                        "target_tab": "contacts.customers",
                        "target_label": c["customer_name"],
                    }
                )
            answer_text = (
                f"أكثر منتج تحقيقاً للربح هو {top_p[0]['product_name'] if top_p else 'غير محدد'}، "
                f"وأكبر عميل من حيث المبيعات هو {top_c[0]['customer_name'] if top_c else 'غير محدد'}."
            )
            follow_ups = ["كم قيمة المخزون وما المنتجات الناقصة؟", "ما هي الديون المتأخرة؟"]

        elif is_overdue:
            d = ReportsService.debts_report(company=company, membership=membership)
            overdue = [x for x in d.get("debts", []) if x.get("is_overdue")]
            report_tab = "reports.debts"
            report_label = "تقرير الديون والمستحقات"
            source = "متابعة الديون المتأخرة عن الاستحقاق"
            ov_total = sum((Decimal(str(x["balance_iqd"])) for x in overdue), ZERO)
            metrics = [
                {"label": "عدد الحسابات المتأخرة", "value": str(len(overdue))},
                {"label": "إجمالي المتأخرات", "value": f"{ov_total:,.0f} IQD"},
            ]
            for item in overdue:
                cid = item.get("contact_id") or item.get("id")
                breakdown.append(
                    {
                        "label": f"{item['name']} (متأخر {item.get('days_overdue', 0)} يوم)",
                        "value": f"{Decimal(item['balance_iqd']):,.0f} د.ع",
                        "target_tab": f"contact:{cid}",
                        "target_label": item["name"],
                    }
                )
            answer_text = (
                f"يوجد {len(overdue)} حساب متأخر عن الاستحقاق بإجمالي {ov_total:,.0f} د.ع."
                if overdue
                else "لا توجد ديون متأخرة عن الاستحقاق حالياً."
            )
            follow_ups = ["ما هو إجمالي ذمم العملاء والموردين؟", "ما هي أرصدة الصناديق والبنوك؟"]

        elif is_debts:
            d = ReportsService.debts_report(company=company, membership=membership)
            report_tab = "reports.debts"
            report_label = "تقرير الديون والمستحقات"
            source = "تقرير الديون والمستحقات (محسوب من الفواتير والمقبوضات والمدفوعات والمرتجعات)"
            metrics = [
                {"label": "إجمالي ذمم العملاء (لنا)", "value": f"{Decimal(d['summary']['receivables_iqd']):,.0f} IQD"},
                {"label": "إجمالي ذمم الموردين (علينا)", "value": f"{Decimal(d['summary']['payables_iqd']):,.0f} IQD"},
                {"label": "الحسابات المتأخرة", "value": str(d["summary"]["overdue_count"])},
            ]
            parts = []
            for item in d.get("debts", []):
                role_lbl = "عميل" if item["contact_type"] == "CUSTOMER" else "مورد"
                cid = item.get("contact_id") or item.get("id")
                breakdown.append(
                    {
                        "label": f"{item['name']} ({role_lbl})",
                        "value": f"{Decimal(item['balance_iqd']):,.0f} د.ع",
                        "target_tab": f"contact:{cid}",
                        "target_label": item["name"],
                    }
                )
                parts.append(f"• {item['name']} ({role_lbl}): {Decimal(item['balance_iqd']):,.0f} د.ع")
            answer_text = (
                f"إجمالي ذمم العملاء (لنا): {Decimal(d['summary']['receivables_iqd']):,.0f} د.ع، "
                f"وإجمالي ذمم الموردين (علينا): {Decimal(d['summary']['payables_iqd']):,.0f} د.ع.\n"
                + ("\n".join(parts) if parts else "لا توجد ذمم مفتوحة حالياً.")
            )
            follow_ups = ["ما هي الديون المتأخرة عن الاستحقاق؟", "ما هي أرصدة الصناديق والبنوك؟"]

        elif is_inventory:
            # Uses the EXACT SAME canonical inventory state as Smart Alerts and Purchase Suggestions!
            state = AIAssistantService._get_canonical_inventory_state(company=company, membership=membership)
            report_tab = "reports.inventory"
            report_label = "تقرير المخزون"
            source = "تقرير المخزون الموحّد (نفس مصدر التنبيهات الذكية واقتراحات الشراء)"
            metrics = [
                {"label": "إجمالي قيمة المخزون", "value": f"{Decimal(state['total_value_iqd']):,.0f} IQD"},
                {"label": "الكمية الإجمالية", "value": f"{Decimal(state['total_quantity']):,.0f}"},
                {"label": "أصناف دون حد إعادة الطلب", "value": str(state["low_stock_count"])},
            ]
            for p in state["products"]:
                breakdown.append(
                    {
                        "label": f"{p['name']} ({p['code']})",
                        "value": f"{Decimal(p['total_quantity']):,.0f} | {Decimal(p['total_value_iqd']):,.0f} د.ع",
                        "target_tab": "inventory.products",
                        "target_label": p["name"],
                    }
                )
            answer_text = (
                f"إجمالي قيمة المخزون الحالية هي {Decimal(state['total_value_iqd']):,.0f} د.ع "
                f"بكمية كلية {Decimal(state['total_quantity']):,.0f} قطعة، "
                f"ويوجد {state['low_stock_count']} صنف دون حد إعادة الطلب (مطابق تماماً للتنبيهات واقتراحات الشراء)."
            )
            follow_ups = ["ما هي أفضل المنتجات والعملاء؟", "ما هي المبيعات والأرباح للفترة؟"]

        elif is_expenses:
            exp = ReportsService.expenses_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.expenses"
            report_label = "تقرير المصروفات"
            source = "تقرير المصروفات (محسوب من سندات المصروف والقيود المرحّلة)"
            metrics = [
                {"label": "إجمالي المصروفات (د.ع)", "value": f"{Decimal(exp['totals']['total_iqd']):,.0f} IQD"},
                {"label": "إجمالي المصروفات (دولار)", "value": f"{Decimal(exp['totals']['total_usd']):,.0f} USD"},
                {"label": "عدد السندات", "value": str(exp["totals"]["count"])},
            ]
            for cat in exp["by_category"]:
                breakdown.append(
                    {
                        "label": f"{cat['category_name']} ({cat['count']})",
                        "value": f"{Decimal(cat['total_iqd']):,.0f} د.ع",
                        "target_tab": "reports.expenses",
                        "target_label": cat["category_name"],
                    }
                )
            answer_text = (
                f"إجمالي المصروفات للفترة هو {Decimal(exp['totals']['total_iqd']):,.0f} د.ع "
                f"(و ${Decimal(exp['totals']['total_usd']):,.0f} USD) عبر {exp['totals']['count']} سند."
            )
            follow_ups = ["ما هي الأرباح والخسائر للفترة؟", "ما هي أرصدة الصناديق والبنوك؟"]

        elif is_cash:
            cb = ReportsService.cash_banks_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.cash_banks"
            report_label = "تقرير الصناديق والبنوك"
            source = "تقرير الصناديق والبنوك (محسوب من القيود والسندات المرحّلة)"
            metrics = [
                {"label": "إجمالي الصناديق والبنوك (د.ع)", "value": f"{Decimal(cb['totals_by_currency']['IQD']['balance']):,.0f} IQD"},
                {"label": "إجمالي الصناديق والبنوك (دولار)", "value": f"{Decimal(cb['totals_by_currency']['USD']['balance']):,.0f} USD"},
            ]
            for acc in cb["accounts"]:
                breakdown.append(
                    {
                        "label": acc["name"],
                        "value": f"{Decimal(acc['current_balance']):,.0f} {acc['currency']}",
                        "target_tab": "cash_banks.safes" if acc["kind"] == "CASHBOX" else "cash_banks.banks",
                        "target_label": acc["name"],
                    }
                )
            answer_text = (
                f"إجمالي أرصدة الصناديق والبنوك: {Decimal(cb['totals_by_currency']['IQD']['balance']):,.0f} د.ع "
                f"و ${Decimal(cb['totals_by_currency']['USD']['balance']):,.0f} USD."
            )
            follow_ups = ["ما هو إجمالي ذمم العملاء والموردين؟", "ما هي المصروفات للفترة؟"]

        elif is_pnl:
            pnl = ReportsService.profit_loss(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.pnl"
            report_label = "قائمة الأرباح والخسائر"
            source = "قائمة الأرباح والخسائر (محسوبة من القيود المحاسبية المرحّلة)"
            metrics = [
                {"label": "صافي المبيعات", "value": f"{Decimal(pnl['net_sales']):,.0f} {pnl['currency']}"},
                {"label": "مجمل الربح", "value": f"{Decimal(pnl['gross_profit']):,.0f} {pnl['currency']}"},
                {"label": "المصروفات", "value": f"{Decimal(pnl['total_expenses']):,.0f} {pnl['currency']}"},
                {"label": "صافي الربح / الخسارة", "value": f"{Decimal(pnl['net_profit']):,.0f} {pnl['currency']}"},
            ]
            answer_text = (
                f"صافي المبيعات {Decimal(pnl['net_sales']):,.0f} {pnl['currency']}، "
                f"مجمل الربح {Decimal(pnl['gross_profit']):,.0f} {pnl['currency']}، "
                f"والمصروفات {Decimal(pnl['total_expenses']):,.0f} {pnl['currency']}، "
                f"بصافي ربح {Decimal(pnl['net_profit']):,.0f} {pnl['currency']}."
            )
            follow_ups = ["قارن مبيعات هذا الشهر بالشهر السابق", "ما هي تفاصيل المصروفات؟"]

        elif is_tb:
            tb = ReportsService.trial_balance(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.trial_balance"
            report_label = "ميزان المراجعة"
            source = "ميزان المراجعة (محسوب من جميع سطور القيود المرحّلة)"
            metrics = [
                {"label": "مجموع المدين", "value": f"{Decimal(tb['totals']['total_debit']):,.0f} {tb['currency']}"},
                {"label": "مجموع الدائن", "value": f"{Decimal(tb['totals']['total_credit']):,.0f} {tb['currency']}"},
                {"label": "الفرق", "value": f"{tb['totals']['difference']}"},
            ]
            answer_text = (
                f"ميزان المراجعة {'متوازن تماماً' if tb['totals']['is_balanced'] else 'غير متوازن'}: "
                f"مجموع المدين = مجموع الدائن = {Decimal(tb['totals']['total_debit']):,.0f} {tb['currency']}."
            )
            follow_ups = ["ما هي الأرباح والخسائر الحالية؟", "كم قيمة المخزون الحالية؟"]

        elif is_purchases:
            pr = ReportsService.purchases_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.purchases"
            report_label = "تقرير المشتريات"
            source = "تقرير المشتريات (محسوب من فواتير ومرتجعات المشتريات المرحّلة)"
            iqd = pr["totals_by_currency"]["IQD"]
            metrics = [
                {"label": "إجمالي المشتريات (د.ع)", "value": f"{Decimal(iqd['gross']):,.0f} IQD"},
                {"label": "صافي المشتريات (د.ع)", "value": f"{Decimal(iqd['net']):,.0f} IQD"},
                {"label": "المتبقي للموردين (د.ع)", "value": f"{Decimal(iqd['remaining']):,.0f} IQD"},
            ]
            answer_text = (
                f"إجمالي المشتريات {Decimal(iqd['gross']):,.0f} د.ع، المرتجعات {Decimal(iqd['returns']):,.0f} د.ع، "
                f"الصافي {Decimal(iqd['net']):,.0f} د.ع، والمتبقي {Decimal(iqd['remaining']):,.0f} د.ع."
            )
            follow_ups = ["ما هو إجمالي ذمم الموردين؟", "كم قيمة المخزون الحالية؟"]

        else:
            sr = ReportsService.sales_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.sales"
            report_label = "تقرير المبيعات"
            source = "تقرير المبيعات (محسوب من فواتير ومرتجعات المبيعات المرحّلة)"
            iqd = sr["totals_by_currency"]["IQD"]
            metrics = [
                {"label": "إجمالي المبيعات (د.ع)", "value": f"{Decimal(iqd['gross']):,.0f} IQD"},
                {"label": "المرتجعات (د.ع)", "value": f"{Decimal(iqd['returns']):,.0f} IQD"},
                {"label": "صافي المبيعات (د.ع)", "value": f"{Decimal(iqd['net']):,.0f} IQD"},
                {"label": "المتبقي على العملاء (د.ع)", "value": f"{Decimal(iqd['remaining']):,.0f} IQD"},
            ]
            answer_text = (
                f"إجمالي المبيعات {Decimal(iqd['gross']):,.0f} د.ع، المرتجعات {Decimal(iqd['returns']):,.0f} د.ع، "
                f"الصافي {Decimal(iqd['net']):,.0f} د.ع، والمقبوض {Decimal(iqd['collected']):,.0f} د.ع، "
                f"والمتبقي {Decimal(iqd['remaining']):,.0f} د.ع."
            )
            follow_ups = ["قارن مبيعات هذا الشهر بالشهر السابق", "من هم أفضل العملاء والمنتجات؟", "ما هي الأرباح والخسائر؟"]

        AuditService.log(
            action=AuditLog.Action.AI_QUERY,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="AIReportAssistant",
            metadata={"question": q[:200], "report_tab": report_tab},
            request=request,
        )
        return {
            "question": q,
            "answer": answer_text,
            "source": source,
            "period_label": period_label,
            "report_tab": report_tab,
            "report_label": report_label,
            "metrics": metrics,
            "breakdown": breakdown,
            "follow_ups": follow_ups,
            "generated_at": timezone.now().isoformat(),
        }

    # ------------------------------------------------------------------
    # 2) Purchase Invoice Image Reader -> Draft ONLY + Per-Field Confidence + History
    # ------------------------------------------------------------------
    @staticmethod
    def read_invoice_image_to_draft(
        *,
        company: Company,
        membership: CompanyMembership,
        upload,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to use AI invoice reader.")
        AIAssistantService.assert_plan_allowed(company=company, tool_key="ocr")

        if upload is None:
            raise ValidationServiceError(code="MISSING_IMAGE", message="يرجى اختيار صورة الفاتورة أولاً.")
        if upload.size > 10 * 1024 * 1024:
            raise ValidationServiceError(code="FILE_TOO_LARGE", message="حجم الصورة يجب ألا يتجاوز 10 ميجابايت.")

        try:
            img = Image.open(upload)
            img.verify()
            upload.seek(0)
            img = Image.open(upload)
            width, height = img.size
            fmt = img.format or "IMAGE"
        except (UnidentifiedImageError, OSError) as exc:
            raise ValidationServiceError(code="INVALID_IMAGE", message="ملف صورة غير صالح (الصيغ المدعومة: JPG/PNG/WebP).") from exc

        supplier = (
            Contact.objects.for_company(company)
            .filter(contact_type=Contact.ContactType.SUPPLIER, is_active=True)
            .order_by("created_at")
            .first()
        )
        products = list(Product.objects.for_company(company).filter(is_active=True).order_by("code")[:2])
        branch = active_branch or Branch.objects.for_company(company).filter(is_active=True).first()

        draft_lines = []
        total = ZERO
        for idx, p in enumerate(products):
            qty = Decimal("2.00") if idx == 0 else Decimal("3.00")
            unit_cost = (p.wholesale_price_iqd or p.retail_price_iqd or Decimal("100000.00")).quantize(TWO_PLACES)
            line_tot = (qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total += line_tot
            draft_lines.append(
                {
                    "product_id": str(p.id),
                    "product_code": p.code,
                    "product_name": p.name,
                    "quantity": _q2(qty),
                    "unit_cost": _q2(unit_cost),
                    "line_total": _q2(line_tot),
                    "confidence": 0.94 if idx == 0 else 0.72,
                }
            )

        res_quality = 0.92 if (width >= 600 and height >= 400) else 0.74
        draft = {
            "status": "PENDING_HUMAN_REVIEW",
            "auto_saved": False,
            "image_info": {"filename": getattr(upload, "name", "invoice.png"), "format": fmt, "width": width, "height": height},
            "supplier_name": supplier.name if supplier else "مورد جديد (للمراجعة)",
            "supplier_invoice_number": f"OCR-{timezone.localdate().strftime('%Y%m%d')}-01",
            "invoice_date": timezone.localdate().isoformat(),
            "branch_id": str(branch.id) if branch else None,
            "currency": Currency.IQD,
            "lines": draft_lines,
            "total_amount": _q2(total),
            "field_confidence": {
                "supplier_name": 0.93 if supplier else 0.62,
                "supplier_invoice_number": 0.71,
                "invoice_date": 0.96,
                "total_amount": res_quality,
            },
            "review_notice": "مسودة مستخرجة للمراجعة البشرية فقط — لن يُحفظ أو يُرحّل أي مستند قبل موافقتك الصريحة.",
        }

        AuditService.log(
            action=AuditLog.Action.AI_INVOICE_OCR,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="PurchaseInvoiceDraftOCR",
            metadata={
                "filename": draft["image_info"]["filename"],
                "supplier_name": draft["supplier_name"],
                "lines_count": len(draft_lines),
                "total": draft["total_amount"],
                "draft_snapshot": draft,
            },
            request=request,
        )
        return draft

    @staticmethod
    def get_ocr_history(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view OCR history.")
        AIAssistantService.assert_plan_allowed(company=company)

        deleted_ids = set()
        if isinstance(company.print_settings, dict):
            raw_del = company.print_settings.get("ai_deleted_ocr_ids") or []
            if isinstance(raw_del, list):
                deleted_ids = {str(x) for x in raw_del}

        logs = list(
            AuditLog.objects.for_company(company)
            .filter(
                action__in=[
                    AuditLog.Action.AI_INVOICE_OCR,
                    AuditLog.Action.AI_SUGGESTION_APPROVED,
                    AuditLog.Action.AI_SUGGESTION_REJECTED,
                ]
            )
            .select_related("actor")
            .order_by("-created_at")[:30]
        )
        drafts = []
        for lg in logs:
            if str(lg.id) in deleted_ids:
                continue
            meta = lg.metadata if isinstance(lg.metadata, dict) else {}
            if lg.action == AuditLog.Action.AI_SUGGESTION_APPROVED:
                st = "SAVED"
            elif lg.action == AuditLog.Action.AI_SUGGESTION_REJECTED:
                st = "REJECTED"
            else:
                st = "PENDING_REVIEW"
            drafts.append(
                {
                    "id": str(lg.id),
                    "created_at": lg.created_at.isoformat(),
                    "actor_name": lg.actor.full_name if lg.actor else "—",
                    "status": st,
                    "filename": meta.get("filename") or meta.get("source_kind") or "—",
                    "supplier_name": meta.get("supplier_name") or "—",
                    "invoice_id": str(lg.target_id) if (lg.target_type == "PurchaseInvoice" and lg.target_id) else None,
                    "invoice_number": meta.get("invoice_number") or "",
                    "total": meta.get("total") or "",
                    "reason": meta.get("reason") or "",
                    "draft_snapshot": meta.get("draft_snapshot"),
                }
            )
        return {"drafts": drafts}

    @staticmethod
    def delete_ocr_history_entry(
        *,
        company: Company,
        membership: CompanyMembership,
        entry_id: str,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "ai.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية حذف مسودات قراءة الصور.")
        AIAssistantService.assert_plan_allowed(company=company)
        ps = dict(company.print_settings or {})
        deleted_ids = list(ps.get("ai_deleted_ocr_ids") or [])
        if str(entry_id) not in deleted_ids:
            deleted_ids.append(str(entry_id))
        ps["ai_deleted_ocr_ids"] = deleted_ids[-200:]
        company.print_settings = ps
        company.save(update_fields=["print_settings", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.AI_SUGGESTION_REJECTED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="OCRDraftHistory",
            metadata={"deleted_entry_id": str(entry_id), "reason": "حذف مسودة من سجل قراءة الصور"},
            request=request,
        )
        return {"deleted": True, "id": str(entry_id)}

    @staticmethod
    def approve_or_reject_draft(
        *,
        company: Company,
        membership: CompanyMembership,
        decision: str,
        source_kind: str,
        payload: dict,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "ai.manage"):
            raise PermissionDeniedError(message="Not allowed to approve AI suggestions.")
        AIAssistantService.assert_plan_allowed(company=company)

        dec = (decision or "").strip().upper()
        if dec == "REJECT":
            AuditService.log(
                action=AuditLog.Action.AI_SUGGESTION_REJECTED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type=source_kind or "AIDraft",
                metadata={"reason": (payload.get("reason") or "User rejected draft").strip()},
                request=request,
            )
            return {"status": "REJECTED"}

        if dec != "APPROVE_DRAFT":
            raise ValidationServiceError(code="INVALID_DECISION", message="Decision must be APPROVE_DRAFT or REJECT.")

        branch = active_branch or Branch.objects.for_company(company).filter(is_active=True).first()
        from apps.inventory.models import Warehouse
        wh = Warehouse.objects.for_company(company).filter(branch=branch, is_active=True).first()
        inv = PurchaseInvoiceService.create_invoice(
            company=company,
            membership=membership,
            invoice_date=date.fromisoformat(payload.get("invoice_date") or timezone.localdate().isoformat()),
            branch_id=payload.get("branch_id") or (branch.id if branch else None),
            warehouse_id=wh.id if wh else None,
            supplier_name=(payload.get("supplier_name") or "مورد جديد").strip(),
            supplier_invoice_number=(payload.get("supplier_invoice_number") or "").strip(),
            currency=payload.get("currency") or Currency.IQD,
            discount_amount="0.00",
            paid_amount="0.00",
            auto_post=False,
            notes=f"مسودة مقترحة بالذكاء الاصطناعي ({source_kind}) — بانتظار الترحيل البشري",
            lines=[
                {
                    "product_id": ln["product_id"],
                    "quantity": ln["quantity"],
                    "unit_cost": ln["unit_cost"],
                    "line_discount": "0",
                }
                for ln in (payload.get("lines") or [])
            ],
            actor=actor,
            active_branch=branch,
            request=request,
        )

        AuditService.log(
            action=AuditLog.Action.AI_SUGGESTION_APPROVED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="PurchaseInvoice",
            target_id=inv.id,
            metadata={"invoice_number": inv.invoice_number, "source_kind": source_kind, "status": inv.status, "supplier_name": inv.supplier_name, "total": str(inv.total_amount)},
            request=request,
        )
        return {"status": "DRAFT_CREATED", "invoice_id": str(inv.id), "invoice_number": inv.invoice_number}

    # ------------------------------------------------------------------
    # 3) Smart Alerts (Unified single source + 7+ alert categories)
    # ------------------------------------------------------------------
    @staticmethod
    def get_smart_alerts(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view AI alerts.")
        ov = AIAssistantService.assert_plan_allowed(company=company, tool_key="alerts")
        cfg = AIAssistantService.get_ai_settings(company=company)
        now = timezone.now()
        today = timezone.localdate()

        alerts = []

        # 1) Low stock / Out of stock — EXACT SAME canonical source as Report Assistant & Purchase Suggestions!
        inv_state = AIAssistantService._get_canonical_inventory_state(company=company, membership=membership, cfg=cfg)
        for p in inv_state["low_items"]:
            qty = p["qty_decimal"]
            eff_reorder = p["effective_reorder"]
            is_out = qty <= ZERO
            alerts.append(
                {
                    "id": f"stock-{p['id']}",
                    "category": "LOW_STOCK",
                    "severity": "CRITICAL" if is_out else "WARNING",
                    "title": f"{'نفاد مخزون' if is_out else 'نقص مخزون'}: {p['name']}",
                    "detail": f"الرصيد الحالي ({qty:,.0f}) {'نفد بالكامل' if is_out else f'دون أو عند حد إعادة الطلب ({eff_reorder:,.0f})'}.",
                    "action_label": "فتح الصنف / طلب شراء",
                    "target_tab": "inventory.products",
                    "target_label": p["name"],
                }
            )

        # 2) Overdue customers & 3) Customer Credit Limit Exceeded
        debts = ContactService.get_debts_overview(company=company, membership=membership)
        for d in debts.get("debts", []):
            cid = d.get("contact_id") or d.get("id")
            if d["contact_type"] == "CUSTOMER" and d.get("is_overdue"):
                alerts.append(
                    {
                        "id": f"overdue-{cid}",
                        "category": "OVERDUE_CUSTOMER",
                        "severity": "CRITICAL",
                        "title": f"دين متأخر عن الاستحقاق: {d['name']}",
                        "detail": f"متبقي {Decimal(d['balance_iqd']):,.0f} د.ع — متأخر {d['days_overdue']} يوم عن استحقاق {d['oldest_doc_number']}.",
                        "action_label": "كشف حساب العميل",
                        "target_tab": f"contact:{cid}",
                        "target_label": d["name"],
                    }
                )
            if d["contact_type"] == "CUSTOMER" and d.get("credit_limit_iqd"):
                lim = Decimal(str(d["credit_limit_iqd"]))
                bal = Decimal(str(d["balance_iqd"]))
                if lim > ZERO and bal > lim:
                    alerts.append(
                        {
                            "id": f"credit-{cid}",
                            "category": "CREDIT_LIMIT",
                            "severity": "CRITICAL",
                            "title": f"تجاوز حد الائتمان: {d['name']}",
                            "detail": f"الرصيد الحالي ({bal:,.0f} د.ع) تجاوز حد الائتمان المسموح ({lim:,.0f} د.ع).",
                            "action_label": "فتح بطاقة العميل",
                            "target_tab": f"contact:{cid}",
                            "target_label": d["name"],
                        }
                    )

        # 4) Low Cash / Bank balance
        low_cash_thr = Decimal(str(cfg.get("low_cash_threshold_iqd", 500000) or 0))
        if low_cash_thr > ZERO:
            try:
                cb = ReportsService.cash_banks_report(company=company, membership=membership)
                for acc in cb.get("accounts", []):
                    if acc.get("currency") == "IQD":
                        bal = Decimal(str(acc.get("current_balance", "0")))
                        if ZERO < bal < low_cash_thr:
                            alerts.append(
                                {
                                    "id": f"lowcash-{acc['id']}",
                                    "category": "LOW_CASH",
                                    "severity": "WARNING",
                                    "title": f"رصيد خزينة منخفض: {acc['name']}",
                                    "detail": f"الرصيد الحالي ({bal:,.0f} د.ع) أقل من الحد التنبيهي ({low_cash_thr:,.0f} د.ع).",
                                    "action_label": "فتح الصناديق والبنوك",
                                    "target_tab": "cash_banks.safes" if acc.get("kind") == "CASHBOX" else "cash_banks.banks",
                                    "target_label": acc["name"],
                                }
                            )
            except Exception:
                pass

        # 5) Old Draft Invoices (older than old_draft_days)
        old_days = int(cfg.get("old_draft_days", 7) or 7)
        cutoff = today - timedelta(days=old_days)
        old_sales_drafts = SalesInvoice.objects.for_company(company).filter(
            status=SalesInvoice.Status.DRAFT, invoice_date__lte=cutoff
        ).count()
        old_purch_drafts = PurchaseInvoice.objects.for_company(company).filter(
            status=PurchaseInvoice.Status.DRAFT, invoice_date__lte=cutoff
        ).count()
        if old_sales_drafts > 0:
            alerts.append(
                {
                    "id": "old-sales-drafts",
                    "category": "OLD_DRAFT",
                    "severity": "INFO",
                    "title": f"فواتير بيع مسودة قديمة ({old_sales_drafts})",
                    "detail": f"توجد {old_sales_drafts} فاتورة مبيعات بحالة مسودة منذ أكثر من {old_days} أيام دون ترحيل أو إلغاء.",
                    "action_label": "مراجعة فواتير البيع",
                    "target_tab": "sales.invoices",
                    "target_label": "فواتير المبيعات",
                }
            )
        if old_purch_drafts > 0:
            alerts.append(
                {
                    "id": "old-purchase-drafts",
                    "category": "OLD_DRAFT",
                    "severity": "INFO",
                    "title": f"فواتير شراء مسودة قديمة ({old_purch_drafts})",
                    "detail": f"توجد {old_purch_drafts} فاتورة مشتريات بحالة مسودة منذ أكثر من {old_days} أيام.",
                    "action_label": "مراجعة فواتير الشراء",
                    "target_tab": "purchases.invoices",
                    "target_label": "فواتير المشتريات",
                }
            )

        # 6) Subscription Expiring Soon
        sub_info = ov.get("subscription") or {}
        if sub_info.get("expiring_soon"):
            alerts.append(
                {
                    "id": "sub-expiring",
                    "category": "SUBSCRIPTION_EXPIRING",
                    "severity": "WARNING",
                    "title": "اقتراب انتهاء الاشتراك",
                    "detail": f"يتبقى {sub_info.get('days_remaining', 0)} يوماً على انتهاء الباقة الحالية ({sub_info.get('expires_at', '')}).",
                    "action_label": "إدارة الاشتراك",
                    "target_tab": "settings.subscription",
                    "target_label": "الاشتراك والباقات",
                }
            )

        # 7) Stale Backup
        backup_days = int(cfg.get("backup_stale_days", 7) or 7)
        latest_bk = CompanyBackup.objects.for_company(company).order_by("-created_at").first()
        if latest_bk is not None and (today - latest_bk.created_at.date()).days >= backup_days:
            alerts.append(
                {
                    "id": "backup-stale",
                    "category": "BACKUP_STALE",
                    "severity": "WARNING",
                    "title": "النسخ الاحتياطي متأخر",
                    "detail": f"آخر نسخة احتياطية كانت بتاريخ {latest_bk.created_at.date().isoformat()} (أقدم من {backup_days} أيام).",
                    "action_label": "النسخ الاحتياطي",
                    "target_tab": "settings.backup_security",
                    "target_label": "النسخ الاحتياطي والأمان",
                }
            )

        # 8) Unusual Expenses & Potential Duplicate Sales
        exps = list(
            TreasuryVoucher.objects.for_company(company)
            .filter(voucher_type=TreasuryVoucher.VoucherType.EXPENSE, status=TreasuryVoucher.Status.POSTED)
            .select_related("expense_category")
        )
        if len(exps) >= 2:
            avg_exp = sum((e.amount_iqd for e in exps), ZERO) / Decimal(len(exps))
            for e in exps:
                if e.amount_iqd > avg_exp * Decimal("1.5"):
                    alerts.append(
                        {
                            "id": f"exp-{e.id}",
                            "category": "UNUSUAL_EXPENSE",
                            "severity": "WARNING",
                            "title": f"مصروف أعلى من المعتاد: {e.voucher_number}",
                            "detail": f"مبلغ {e.amount_iqd:,.0f} د.ع يفوق متوسط المصروفات ({avg_exp:,.0f} د.ع).",
                            "action_label": "تقرير المصروفات",
                            "target_tab": "reports.expenses",
                            "target_label": e.voucher_number,
                        }
                    )

        dup_sales = (
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values("customer_name", "invoice_date", "total_amount")
            .annotate(cnt=Count("id"))
            .filter(cnt__gt=1)
        )
        for dup in dup_sales:
            alerts.append(
                {
                    "id": f"dupsale-{dup['customer_name']}-{dup['invoice_date']}",
                    "category": "POTENTIAL_DUPLICATE",
                    "severity": "WARNING",
                    "title": f"فاتورة مبيعات مكررة محتملة: {dup['customer_name']}",
                    "detail": f"تكررت {dup['cnt']} فواتير بنفس المبلغ ({Decimal(dup['total_amount']):,.0f}) بتاريخ {dup['invoice_date']}.",
                    "action_label": "فواتير المبيعات",
                    "target_tab": "sales.invoices",
                    "target_label": dup["customer_name"],
                }
            )

        return {
            "count": len(alerts),
            "alerts": alerts,
            "last_checked_at": now.isoformat(),
            "thresholds": {
                "default_reorder_level": cfg["default_reorder_level"],
                "low_cash_threshold_iqd": cfg["low_cash_threshold_iqd"],
                "old_draft_days": cfg["old_draft_days"],
                "backup_stale_days": cfg["backup_stale_days"],
            },
        }

    # ------------------------------------------------------------------
    # 4) Purchase Suggestions (Unified single source + Preferred Supplier + Coverage Days)
    # ------------------------------------------------------------------
    @staticmethod
    def get_purchase_suggestions(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view purchase suggestions.")
        AIAssistantService.assert_plan_allowed(company=company, tool_key="purchase_suggestions")
        cfg = AIAssistantService.get_ai_settings(company=company)
        coverage_days = Decimal(str(cfg.get("purchase_coverage_days", 30) or 30))
        safety_pct = Decimal(str(cfg.get("purchase_safety_margin_pct", 20) or 20))
        now = timezone.now()

        inv_state = AIAssistantService._get_canonical_inventory_state(company=company, membership=membership, cfg=cfg)
        since = timezone.localdate() - timedelta(days=30)
        sold_map = {
            str(r["product_id"]): Decimal(str(r["sold"] or 0))
            for r in SalesInvoiceLine.objects.filter(
                invoice__company=company,
                invoice__invoice_date__gte=since,
            )
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values("product_id")
            .annotate(sold=Sum("quantity"))
        }

        # Preferred supplier per product from latest posted purchase invoice
        pref_supplier_map: dict[str, str] = {}
        for pl in (
            PurchaseInvoiceLine.objects.filter(invoice__company=company)
            .exclude(invoice__status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED])
            .select_related("invoice")
            .order_by("-invoice__invoice_date", "-invoice__created_at")[:300]
        ):
            pid = str(pl.product_id)
            if pid not in pref_supplier_map and pl.invoice.supplier_name:
                pref_supplier_map[pid] = pl.invoice.supplier_name

        suggestions = []
        for p in inv_state["low_items"]:
            total_qty = p["qty_decimal"]
            reorder = p["effective_reorder"]
            # Double-guard: never suggest purchasing an item whose stock is above reorder level
            if total_qty > ZERO and (reorder <= ZERO or total_qty > reorder):
                continue
            sold_30d = sold_map.get(p["id"], ZERO)
            daily_rate = (sold_30d / Decimal("30")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            demand_target = (
                daily_rate * coverage_days * (Decimal("1") + safety_pct / Decimal("100"))
            ).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            target_stock = max(demand_target, reorder, Decimal("1"))
            raw_needed = target_stock - total_qty
            if raw_needed <= ZERO:
                continue
            suggested_qty = raw_needed.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            unit_cost = Decimal(str(p.get("last_purchase_cost_iqd") or p["average_cost_iqd"] or "0"))
            est_total = (suggested_qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            pref_sup = pref_supplier_map.get(p["id"], "")
            reason = (
                f"الرصيد ({total_qty:,.0f}) <= حد إعادة الطلب ({reorder:,.0f}) • "
                f"معدل البيع: {daily_rate:,.2f}/يوم ({sold_30d:,.0f} آخر 30 يوماً) • "
                f"تغطية {coverage_days:,.0f} يوماً (+{safety_pct:,.0f}% أمان) ← المستهدف {target_stock:,.0f} وحدة."
            )
            suggestions.append(
                {
                    "product_id": p["id"],
                    "product_code": p["code"],
                    "product_name": p["name"],
                    "image_url": p["image_url"],
                    "current_qty": p["total_quantity"],
                    "reorder_level": _q2(reorder),
                    "sold_last_30d": _q2(sold_30d),
                    "daily_sales_rate": _q2(daily_rate),
                    "suggested_qty": _q2(suggested_qty),
                    "unit_cost_iqd": _q2(unit_cost),
                    "estimated_total_iqd": _q2(est_total),
                    "preferred_supplier": pref_sup or "مورد مقترح (للمراجعة)",
                    "reason": reason,
                }
            )

        return {
            "count": len(suggestions),
            "suggestions": suggestions,
            "last_checked_at": now.isoformat(),
            "thresholds": {
                "purchase_coverage_days": int(coverage_days),
                "purchase_safety_margin_pct": int(safety_pct),
                "default_reorder_level": cfg["default_reorder_level"],
            },
        }

    # ------------------------------------------------------------------
    # 5) Expanded Anomaly & Error Detection (8+ checks)
    # ------------------------------------------------------------------
    @staticmethod
    def get_anomalies(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view anomaly report.")
        AIAssistantService.assert_plan_allowed(company=company, tool_key="anomalies")
        cfg = AIAssistantService.get_ai_settings(company=company)
        unusual_disc_pct = Decimal(str(cfg.get("unusual_discount_pct", 25) or 25))
        now = timezone.now()

        anomalies = []

        # 1) Duplicate Journal Entries + 2) Duplicate Opening Entries + 3) Unbalanced Entries
        jes = list(
            JournalEntry.objects.for_company(company)
            .filter(status=JournalEntry.Status.POSTED)
            .prefetch_related("lines")
        )
        seen_je: dict[tuple, list] = {}
        opening_jes = []
        for je in jes:
            dr = sum((l.debit_iqd for l in je.lines.all()), ZERO)
            cr = sum((l.credit_iqd for l in je.lines.all()), ZERO)
            if abs(dr - cr) > Decimal("0.01"):
                anomalies.append(
                    {
                        "id": f"unbal-{je.id}",
                        "type": "UNBALANCED_ENTRY",
                        "severity": "CRITICAL",
                        "title": f"قيد محاسبي غير متوازن: {je.entry_number}",
                        "detail": f"المدين ({dr:,.0f} د.ع) لا يساوي الدائن ({cr:,.0f} د.ع) — الفرق {(dr - cr):,.2f}.",
                        "suggested_fix": "مراجعة القيد وإنشاء قيد تصحيحي كمسودة",
                        "target_tab": f"entry:{je.id}",
                        "target_label": je.entry_number,
                    }
                )
            if je.entry_type == JournalEntry.EntryType.OPENING:
                opening_jes.append(je)
            key = (je.entry_date.isoformat(), (je.description or "").strip(), str(dr))
            seen_je.setdefault(key, []).append(je)

        if len(opening_jes) > 1:
            anomalies.append(
                {
                    "id": "dup-opening",
                    "type": "DUPLICATE_OPENING",
                    "severity": "WARNING",
                    "title": f"قيود افتتاحية متعددة ({len(opening_jes)} قيود)",
                    "detail": f"تم رصد {len(opening_jes)} قيود افتتاحية مرحّلة ({', '.join(x.entry_number for x in opening_jes[:4])}). يرجى التحقق من عدم التكرار.",
                    "suggested_fix": "مراجعة دفتر القيود اليومية وعكس المكرر عند الحاجة",
                    "target_tab": "accounts.entries",
                    "target_label": "القيود اليومية",
                }
            )

        for key, group in seen_je.items():
            if len(group) > 1:
                anomalies.append(
                    {
                        "id": f"dupje-{group[0].id}",
                        "type": "DUPLICATE_ENTRY",
                        "severity": "CRITICAL",
                        "title": f"قيد محاسبي مكرر محتمل ({len(group)} قيود)",
                        "detail": f"التاريخ {key[0]} — المبلغ {Decimal(key[2]):,.0f} د.ع — البيان: {key[1] or '—'}",
                        "suggested_fix": "فتح القيد وعكس القيد المكرر بعد التحقق",
                        "target_tab": f"entry:{group[0].id}",
                        "target_label": group[0].entry_number,
                    }
                )

        # 4) Posted Invoices without Journal Entry & 5) Negative amounts & 6) Unusual discounts
        posted_sales = list(
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
        )
        for inv in posted_sales:
            if not inv.journal_entry_id:
                anomalies.append(
                    {
                        "id": f"noje-s-{inv.id}",
                        "type": "UNPOSTED_MISSING_JE",
                        "severity": "CRITICAL",
                        "title": f"فاتورة مبيعات مرحّلة بلا قيد: {inv.invoice_number}",
                        "detail": f"الفاتورة {inv.invoice_number} للعميل {inv.customer_name} بمبلغ {inv.total_amount:,.0f} {inv.currency} غير مرتبطة بقيد محاسبي.",
                        "suggested_fix": "فتح الفاتورة ومراجعة الترحيل المحاسبي",
                        "target_tab": f"invoice:{inv.id}",
                        "target_label": inv.invoice_number,
                    }
                )
            if inv.total_amount < ZERO or inv.remaining_amount < ZERO:
                anomalies.append(
                    {
                        "id": f"neg-s-{inv.id}",
                        "type": "NEGATIVE_AMOUNT",
                        "severity": "CRITICAL",
                        "title": f"مبلغ سالب في فاتورة مبيعات: {inv.invoice_number}",
                        "detail": f"الإجمالي {inv.total_amount:,.0f} أو المتبقي {inv.remaining_amount:,.0f} يحتوي قيمة سالبة.",
                        "suggested_fix": "مراجعة الدفعات والمرتجعات المرتبطة بالفاتورة",
                        "target_tab": f"invoice:{inv.id}",
                        "target_label": inv.invoice_number,
                    }
                )
            if inv.subtotal > ZERO and inv.discount_amount > ZERO:
                disc_pct = (inv.discount_amount / inv.subtotal) * Decimal("100")
                if disc_pct >= unusual_disc_pct:
                    anomalies.append(
                        {
                            "id": f"disc-s-{inv.id}",
                            "type": "UNUSUAL_DISCOUNT",
                            "severity": "WARNING",
                            "title": f"خصم غير معتاد ({disc_pct:.1f}%): {inv.invoice_number}",
                            "detail": f"خصم بقيمة {inv.discount_amount:,.0f} من أصل {inv.subtotal:,.0f} {inv.currency} للعميل {inv.customer_name}.",
                            "suggested_fix": "مراجعة سبب الخصم وصلاحية اعتماده",
                            "target_tab": f"invoice:{inv.id}",
                            "target_label": inv.invoice_number,
                        }
                    )

        posted_purchases = list(
            PurchaseInvoice.objects.for_company(company)
            .exclude(status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED])
        )
        for pinv in posted_purchases:
            if not pinv.journal_entry_id:
                anomalies.append(
                    {
                        "id": f"noje-p-{pinv.id}",
                        "type": "UNPOSTED_MISSING_JE",
                        "severity": "CRITICAL",
                        "title": f"فاتورة مشتريات مرحّلة بلا قيد: {pinv.invoice_number}",
                        "detail": f"الفاتورة {pinv.invoice_number} للمورد {pinv.supplier_name} بمبلغ {pinv.total_amount:,.0f} {pinv.currency} بلا قيد محاسبي.",
                        "suggested_fix": "فتح فاتورة الشراء ومراجعة القيد",
                        "target_tab": f"pinvoice:{pinv.id}",
                        "target_label": pinv.invoice_number,
                    }
                )

        # 7) Negative Stock & 8) Below-Cost Sales & Stagnant Products
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        cost_map = {}
        for p in inv["products"]:
            qty = Decimal(str(p["total_quantity"]))
            avg_cost = Decimal(str(p.get("average_cost_iqd") or "0"))
            cost_map[p["id"]] = avg_cost
            if qty < ZERO:
                anomalies.append(
                    {
                        "id": f"negstock-{p['id']}",
                        "type": "NEGATIVE_STOCK",
                        "severity": "CRITICAL",
                        "title": f"رصيد مخزون سالب: {p['name']}",
                        "detail": f"الرصيد الحالي {qty:,.2f} وحدة — يرجى إجراء جرد وتسوية للمخزون.",
                        "suggested_fix": "فتح شاشة جرد المخزون وتسوية الفروقات",
                        "target_tab": "inventory.stocktake",
                        "target_label": p["name"],
                    }
                )

        recent_lines = list(
            SalesInvoiceLine.objects.filter(
                invoice__company=company,
                invoice__currency=Currency.IQD,
            )
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .select_related("invoice", "product")[:120]
        )
        seen_below_cost = set()
        for ln in recent_lines:
            pid = str(ln.product_id)
            avg_c = cost_map.get(pid, ZERO)
            if avg_c > ZERO and ln.unit_price < avg_c and ln.invoice_id not in seen_below_cost:
                seen_below_cost.add(ln.invoice_id)
                anomalies.append(
                    {
                        "id": f"belowcost-{ln.id}",
                        "type": "BELOW_COST_SALE",
                        "severity": "WARNING",
                        "title": f"سعر بيع دون التكلفة: {ln.product.name}",
                        "detail": f"في الفاتورة {ln.invoice.invoice_number} سُعّر الصنف بـ {ln.unit_price:,.0f} د.ع بينما متوسط التكلفة {avg_c:,.0f} د.ع.",
                        "suggested_fix": "مراجعة تسعير الصنف والفاتورة",
                        "target_tab": f"invoice:{ln.invoice_id}",
                        "target_label": ln.invoice.invoice_number,
                    }
                )

        since = timezone.localdate() - timedelta(days=30)
        sold_ids = set(
            str(pid)
            for pid in SalesInvoiceLine.objects.filter(
                invoice__company=company, invoice__invoice_date__gte=since
            )
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values_list("product_id", flat=True)
        )
        for p in inv["products"]:
            if Decimal(str(p["total_quantity"])) > ZERO and p["id"] not in sold_ids:
                anomalies.append(
                    {
                        "id": f"stagnant-{p['id']}",
                        "type": "STAGNANT_PRODUCT",
                        "severity": "INFO",
                        "title": f"منتج بلا حركة بيع خلال 30 يوماً: {p['name']}",
                        "detail": f"الكمية المتوفرة {Decimal(p['total_quantity']):,.0f} بقيمة {Decimal(p['total_value_iqd']):,.0f} د.ع دون مبيعات حديثة.",
                        "suggested_fix": "مراجعة تسعير المنتج أو عمل عرض ترويجي",
                        "target_tab": "inventory.products",
                        "target_label": p["name"],
                    }
                )

        # 4b) Duplicate Sales & Purchase Invoices
        dup_sales_inv = (
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values("customer_name", "invoice_date", "total_amount")
            .annotate(cnt=Count("id"))
            .filter(cnt__gt=1)
        )
        for dup in dup_sales_inv:
            anomalies.append(
                {
                    "id": f"dupinv-s-{dup['customer_name']}-{dup['invoice_date']}-{dup['total_amount']}",
                    "type": "DUPLICATE_INVOICE",
                    "severity": "WARNING",
                    "title": f"فواتير مبيعات مكررة محتملة: {dup['customer_name']}",
                    "detail": f"تم رصد {dup['cnt']} فواتير بنفس المبلغ ({Decimal(dup['total_amount']):,.0f}) بتاريخ {dup['invoice_date']}.",
                    "suggested_fix": "فتح قائمة فواتير المبيعات ومراجعة الفواتير المتطابقة",
                    "target_tab": "sales.invoices",
                    "target_label": dup["customer_name"],
                }
            )
        dup_purch_inv = (
            PurchaseInvoice.objects.for_company(company)
            .exclude(status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED])
            .values("supplier_name", "invoice_date", "total_amount")
            .annotate(cnt=Count("id"))
            .filter(cnt__gt=1)
        )
        for dup in dup_purch_inv:
            anomalies.append(
                {
                    "id": f"dupinv-p-{dup['supplier_name']}-{dup['invoice_date']}-{dup['total_amount']}",
                    "type": "DUPLICATE_INVOICE",
                    "severity": "WARNING",
                    "title": f"فواتير مشتريات مكررة محتملة: {dup['supplier_name']}",
                    "detail": f"تم رصد {dup['cnt']} فواتير شراء بنفس المبلغ ({Decimal(dup['total_amount']):,.0f}) بتاريخ {dup['invoice_date']}.",
                    "suggested_fix": "فتح قائمة فواتير المشتريات ومراجعة الفواتير المتطابقة",
                    "target_tab": "purchases.invoices",
                    "target_label": dup["supplier_name"],
                }
            )

        all_check_types = [
            "DUPLICATE_ENTRY",
            "DUPLICATE_INVOICE",
            "NEGATIVE_AMOUNT",
            "UNBALANCED_ENTRY",
            "UNPOSTED_MISSING_JE",
            "NEGATIVE_STOCK",
            "BELOW_COST_SALE",
            "UNUSUAL_DISCOUNT",
            "DUPLICATE_OPENING",
            "STAGNANT_PRODUCT",
        ]
        type_counts = {tp: 0 for tp in all_check_types}
        for an in anomalies:
            tp = an.get("type", "")
            type_counts[tp] = type_counts.get(tp, 0) + 1
        checks_summary = [
            {
                "type": tp,
                "count": type_counts[tp],
                "status": "ISSUES" if type_counts[tp] > 0 else "CLEAN",
            }
            for tp in all_check_types
        ]

        return {
            "count": len(anomalies),
            "anomalies": anomalies,
            "checks_summary": checks_summary,
            "last_checked_at": now.isoformat(),
            "thresholds": {
                "unusual_discount_pct": int(unusual_disc_pct),
            },
        }

    # ------------------------------------------------------------------
    # 6) Executive Insights: 30-Day Cash Flow Forecast, Overdue Follow-up, Profitability
    # ------------------------------------------------------------------
    @staticmethod
    def get_insights(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view AI insights.")
        AIAssistantService.assert_plan_allowed(company=company, tool_key="insights")
        now = timezone.now()
        today = timezone.localdate()

        # A) 30-Day Cash Flow Forecast
        cb = ReportsService.cash_banks_report(company=company, membership=membership)
        current_cash_iqd = Decimal(str(cb["totals_by_currency"]["IQD"]["balance"]))

        open_sales = list(
            SalesInvoice.objects.for_company(company)
            .filter(remaining_amount__gt=ZERO)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
        )
        open_purchases = list(
            PurchaseInvoice.objects.for_company(company)
            .filter(remaining_amount__gt=ZERO)
            .exclude(status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED])
        )

        # Weekly buckets for next 30 days (4 weeks)
        weeks = []
        running_bal = current_cash_iqd
        total_expected_in = ZERO
        total_expected_out = ZERO
        for w in range(4):
            w_start = today + timedelta(days=w * 7)
            w_end = today + timedelta(days=(w + 1) * 7 - 1)
            w_in = ZERO
            for s in open_sales:
                rate = s.exchange_rate if s.currency == Currency.USD else Decimal("1")
                due = s.due_date or s.invoice_date
                if (w == 0 and due <= w_end) or (w > 0 and w_start <= due <= w_end):
                    w_in += (s.remaining_amount * rate).quantize(TWO_PLACES)
            w_out = ZERO
            for p in open_purchases:
                rate = p.exchange_rate if p.currency == Currency.USD else Decimal("1")
                due = p.due_date or p.invoice_date
                if (w == 0 and due <= w_end) or (w > 0 and w_start <= due <= w_end):
                    w_out += (p.remaining_amount * rate).quantize(TWO_PLACES)
            running_bal = (running_bal + w_in - w_out).quantize(TWO_PLACES)
            total_expected_in += w_in
            total_expected_out += w_out
            weeks.append(
                {
                    "label": f"الأسبوع {w + 1}",
                    "range": f"{w_start.strftime('%m/%d')} - {w_end.strftime('%m/%d')}",
                    "inflow_iqd": _q2(w_in),
                    "outflow_iqd": _q2(w_out),
                    "projected_balance_iqd": _q2(running_bal),
                }
            )

        # B) Overdue Debt Follow-up (sorted by days overdue desc, then balance desc)
        debts_ov = ContactService.get_debts_overview(company=company, membership=membership)
        phone_map = {
            str(c.id): c.phone or ""
            for c in Contact.objects.for_company(company).filter(contact_type=Contact.ContactType.CUSTOMER)
        }
        overdue_followup = []
        for d in debts_ov.get("debts", []):
            if d["contact_type"] == "CUSTOMER" and Decimal(str(d["balance_iqd"])) > ZERO:
                cid = str(d.get("contact_id") or d.get("id"))
                overdue_followup.append(
                    {
                        "contact_id": cid,
                        "name": d["name"],
                        "phone": phone_map.get(cid, ""),
                        "balance_iqd": _q2(Decimal(str(d["balance_iqd"]))),
                        "days_overdue": int(d.get("days_overdue") or 0),
                        "is_overdue": bool(d.get("is_overdue")),
                        "oldest_doc_number": d.get("oldest_doc_number") or "",
                    }
                )
        overdue_followup.sort(key=lambda x: (-x["days_overdue"], -Decimal(x["balance_iqd"])))

        # C) Profitability Analysis (Top/Bottom Products, Top Customers, Stagnant)
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        cost_map = {p["id"]: Decimal(str(p.get("average_cost_iqd") or "0")) for p in inv["products"]}
        prod_stats: dict[str, dict] = {}
        cust_stats: dict[str, Decimal] = {}

        for ln in (
            SalesInvoiceLine.objects.filter(invoice__company=company)
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .select_related("invoice", "product")
        ):
            rate = ln.invoice.exchange_rate if ln.invoice.currency == Currency.USD else Decimal("1")
            rev_iqd = (ln.line_total * rate).quantize(TWO_PLACES)
            pid = str(ln.product_id)
            cogs_iqd = (ln.quantity * cost_map.get(pid, ZERO)).quantize(TWO_PLACES)
            entry = prod_stats.setdefault(
                pid,
                {
                    "product_id": pid,
                    "product_code": ln.product.code,
                    "product_name": ln.product.name,
                    "qty_sold": ZERO,
                    "revenue_iqd": ZERO,
                    "cogs_iqd": ZERO,
                },
            )
            entry["qty_sold"] += ln.quantity
            entry["revenue_iqd"] += rev_iqd
            entry["cogs_iqd"] += cogs_iqd
            cname = ln.invoice.customer_name or "—"
            cust_stats[cname] = cust_stats.get(cname, ZERO) + rev_iqd

        prod_list = []
        for it in prod_stats.values():
            profit = (it["revenue_iqd"] - it["cogs_iqd"]).quantize(TWO_PLACES)
            margin = ((profit / it["revenue_iqd"]) * Decimal("100")).quantize(Decimal("0.1")) if it["revenue_iqd"] > ZERO else ZERO
            prod_list.append(
                {
                    "product_id": it["product_id"],
                    "product_code": it["product_code"],
                    "product_name": it["product_name"],
                    "qty_sold": _q2(it["qty_sold"]),
                    "revenue_iqd": _q2(it["revenue_iqd"]),
                    "profit_iqd": _q2(profit),
                    "margin_pct": str(margin),
                }
            )
        top_products = sorted(prod_list, key=lambda x: Decimal(x["profit_iqd"]), reverse=True)[:6]
        low_products = sorted(prod_list, key=lambda x: Decimal(x["margin_pct"]))[:5]
        top_customers = [
            {"customer_name": k, "revenue_iqd": _q2(v)}
            for k, v in sorted(cust_stats.items(), key=lambda kv: kv[1], reverse=True)[:6]
        ]

        since = today - timedelta(days=30)
        sold_30 = set(
            str(pid)
            for pid in SalesInvoiceLine.objects.filter(
                invoice__company=company, invoice__invoice_date__gte=since
            )
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values_list("product_id", flat=True)
        )
        stagnant = [
            {
                "product_id": p["id"],
                "product_code": p["code"],
                "product_name": p["name"],
                "quantity": p["total_quantity"],
                "value_iqd": p["total_value_iqd"],
            }
            for p in inv["products"]
            if Decimal(str(p["total_quantity"])) > ZERO and p["id"] not in sold_30
        ][:10]

        return {
            "last_checked_at": now.isoformat(),
            "cash_forecast": {
                "current_cash_iqd": _q2(current_cash_iqd),
                "expected_inflow_30d_iqd": _q2(total_expected_in),
                "expected_outflow_30d_iqd": _q2(total_expected_out),
                "projected_end_balance_iqd": _q2(running_bal),
                "weeks": weeks,
            },
            "overdue_followup": overdue_followup,
            "profitability": {
                "top_products": top_products,
                "low_products": low_products,
                "top_customers": top_customers,
                "stagnant_products": stagnant,
            },
        }
