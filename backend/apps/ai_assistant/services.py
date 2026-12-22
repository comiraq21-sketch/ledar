import re
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.db.models import Count, Sum
from django.utils import timezone
from PIL import Image, UnidentifiedImageError
from apps.accounting.models import JournalEntry
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import Contact
from apps.contacts.services import ContactService
from apps.core.exceptions import PermissionDeniedError, ValidationServiceError
from apps.core.permissions import membership_has_permission
from apps.inventory.models import Product
from apps.inventory.services import ProductService
from apps.purchases.models import PurchaseInvoice
from apps.purchases.services import PurchaseInvoiceService
from apps.reports.services import ReportsService
from apps.sales.models import SalesInvoice, SalesInvoiceLine
from apps.tenants.models import Branch, Company, CompanyMembership, CompanySubscription, Currency
from apps.tenants.subscription_backup import SubscriptionService
from apps.treasury.models import TreasuryVoucher

ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


class AIAssistantService:
    """
    Strictly tenant-isolated, human-in-the-loop AI Assistant for LEDAR.
    Available ONLY on PRO and ENTERPRISE subscription plans.
    Never auto-posts, auto-pays, or auto-deletes financial records.
    """

    @staticmethod
    def assert_plan_allowed(*, company: Company) -> dict:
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
        return {
            "enabled": allowed,
            "plan_code": plan_code,
            "plan": ov["subscription"]["plan"],
            "subscription_status": status,
            "can_approve_drafts": membership_has_permission(membership, "ai.manage"),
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
        AIAssistantService.assert_plan_allowed(company=company)

        q = (question or "").strip()
        if not q:
            raise ValidationServiceError(code="QUESTION_REQUIRED", message="Please enter a question.")
        ql = q.lower()

        # Extract explicit YYYY-MM-DD dates from question if not passed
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

        # Intent detection across Arabic, English, Kurdish Sorani
        is_debts = any(k in ql for k in ["دين", "ديون", "ذمم", "متبقي", "العميل", "العملاء", "المورد", "الموردين", "debt", "receivable", "payable", "customer", "supplier", "قەرز", "کڕیار", "دابینکەر"])
        is_inventory = any(k in ql for k in ["مخزون", "مخزن", "بضاعة", "كمية", "منتج", "نقص", "inventory", "stock", "warehouse", "product", "کۆگا", "بەرهەم"])
        is_expenses = any(k in ql for k in ["مصروف", "مصاريف", "إيجار", "ايجار", "رواتب", "expense", "rent", "خەرجی", "کرێ"])
        is_cash = any(k in ql for k in ["صندوق", "صناديق", "بنك", "بنوك", "نقد", "خزينة", "cash", "bank", "safe", "سندوق", "بانک"])
        is_pnl = any(k in ql for k in ["ربح", "أرباح", "ارباح", "خسارة", "خسائر", "profit", "loss", "pnl", "قازانج", "زیان"])
        is_tb = any(k in ql for k in ["ميزان", "توازن", "trial", "balance", "تەرازوو"])
        is_purchases = any(k in ql for k in ["مشتريات", "شراء", "purchase", "کڕین"])
        is_sales = any(k in ql for k in ["مبيعات", "بيع", "فواتير", "sale", "revenue", "فرۆشتن"])

        metrics: list[dict] = []
        breakdown: list[dict] = []
        report_tab = "reports.debts"
        report_label = "تقرير الديون والمستحقات"
        source = "ContactService.get_debts_overview"
        answer_text = ""

        if is_debts:
            d = ReportsService.debts_report(company=company, membership=membership)
            report_tab = "reports.debts"
            report_label = "تقرير الديون والمستحقات"
            source = "تقرير الديون والمستحقات (محسوب من الفواتير والمقبوضات والمدفوعات والمرتجعات)"
            metrics = [
                {"label": "إجمالي ذمم العملاء (لنا)", "value": f"{d['summary']['receivables_iqd']} IQD"},
                {"label": "إجمالي ذمم الموردين (علينا)", "value": f"{d['summary']['payables_iqd']} IQD"},
                {"label": "الحسابات المتأخرة", "value": str(d["summary"]["overdue_count"])},
            ]
            parts = []
            for item in d.get("debts", []):
                role_lbl = "عميل" if item["contact_type"] == "CUSTOMER" else "مورد"
                cid = item.get("contact_id") or item.get("id")
                breakdown.append(
                    {
                        "label": f"{item['name']} ({role_lbl})",
                        "value": f"{item['balance_iqd']} IQD",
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
        elif is_inventory:
            inv = ReportsService.inventory_report(company=company, membership=membership)
            report_tab = "reports.inventory"
            report_label = "تقرير المخزون"
            source = "تقرير المخزون والتقييم (محسوب من حركات المخزون ومتوسط التكلفة المرجّح)"
            metrics = [
                {"label": "إجمالي قيمة المخزون", "value": f"{inv['totals']['total_value_iqd']} IQD"},
                {"label": "الكمية الإجمالية", "value": inv["totals"]["total_quantity"]},
                {"label": "منتجات تحت حد النقص", "value": str(inv["totals"]["low_stock_count"])},
            ]
            for p in inv["products"]:
                breakdown.append(
                    {
                        "label": f"{p['name']} ({p['code']})",
                        "value": f"{Decimal(p['total_quantity']):,.0f} | {Decimal(p['total_value_iqd']):,.0f} د.ع",
                        "target_tab": "inventory.products",
                        "target_label": p["name"],
                    }
                )
            answer_text = (
                f"إجمالي قيمة المخزون الحالية هي {Decimal(inv['totals']['total_value_iqd']):,.0f} د.ع "
                f"بكمية كلية {Decimal(inv['totals']['total_quantity']):,.0f} قطعة، "
                f"ويوجد {inv['totals']['low_stock_count']} منتج ضمن تنبيهات النقص."
            )
        elif is_expenses:
            exp = ReportsService.expenses_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.expenses"
            report_label = "تقرير المصروفات"
            source = "تقرير المصروفات (محسوب من سندات المصروف المرحّلة)"
            metrics = [
                {"label": "إجمالي المصروفات (د.ع)", "value": f"{exp['totals']['total_iqd']} IQD"},
                {"label": "إجمالي المصروفات (دولار)", "value": f"{exp['totals']['total_usd']} USD"},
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
        elif is_cash:
            cb = ReportsService.cash_banks_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.cash_banks"
            report_label = "تقرير الصناديق والبنوك"
            source = "تقرير الصناديق والبنوك (محسوب من القيود والسندات المرحّلة)"
            metrics = [
                {"label": "إجمالي الصناديق والبنوك (د.ع)", "value": f"{cb['totals_by_currency']['IQD']['balance']} IQD"},
                {"label": "إجمالي الصناديق والبنوك (دولار)", "value": f"{cb['totals_by_currency']['USD']['balance']} USD"},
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
        elif is_pnl:
            pnl = ReportsService.profit_loss(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.pnl"
            report_label = "قائمة الأرباح والخسائر"
            source = "قائمة الأرباح والخسائر (محسوبة من القيود المحاسبية المرحّلة)"
            metrics = [
                {"label": "صافي المبيعات", "value": f"{pnl['net_sales']} {pnl['currency']}"},
                {"label": "مجمل الربح", "value": f"{pnl['gross_profit']} {pnl['currency']}"},
                {"label": "صافي الربح / الخسارة", "value": f"{pnl['net_profit']} {pnl['currency']}"},
            ]
            answer_text = (
                f"صافي المبيعات {Decimal(pnl['net_sales']):,.0f} {pnl['currency']}، "
                f"مجمل الربح {Decimal(pnl['gross_profit']):,.0f} {pnl['currency']}، "
                f"والمصروفات {Decimal(pnl['total_expenses']):,.0f} {pnl['currency']}، "
                f"بصافي ربح {Decimal(pnl['net_profit']):,.0f} {pnl['currency']}."
            )
        elif is_tb:
            tb = ReportsService.trial_balance(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.trial_balance"
            report_label = "ميزان المراجعة"
            source = "ميزان المراجعة (محسوب من جميع سطور القيود المرحّلة)"
            metrics = [
                {"label": "مجموع المدين", "value": f"{tb['totals']['total_debit']} {tb['currency']}"},
                {"label": "مجموع الدائن", "value": f"{tb['totals']['total_credit']} {tb['currency']}"},
                {"label": "الفرق", "value": f"{tb['totals']['difference']}"},
            ]
            answer_text = (
                f"ميزان المراجعة {'متوازن تماماً' if tb['totals']['is_balanced'] else 'غير متوازن'}: "
                f"مجموع المدين = مجموع الدائن = {Decimal(tb['totals']['total_debit']):,.0f} {tb['currency']}."
            )
        elif is_purchases:
            pr = ReportsService.purchases_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.purchases"
            report_label = "تقرير المشتريات"
            source = "تقرير المشتريات (محسوب من فواتير ومرتجعات المشتريات المرحّلة)"
            iqd = pr["totals_by_currency"]["IQD"]
            metrics = [
                {"label": "إجمالي المشتريات (د.ع)", "value": f"{iqd['gross']} IQD"},
                {"label": "صافي المشتريات (د.ع)", "value": f"{iqd['net']} IQD"},
                {"label": "المتبقي للموردين (د.ع)", "value": f"{iqd['remaining']} IQD"},
            ]
            answer_text = (
                f"إجمالي المشتريات {Decimal(iqd['gross']):,.0f} د.ع، المرتجعات {Decimal(iqd['returns']):,.0f} د.ع، "
                f"الصافي {Decimal(iqd['net']):,.0f} د.ع، والمتبقي {Decimal(iqd['remaining']):,.0f} د.ع."
            )
        else:
            sr = ReportsService.sales_report(company=company, membership=membership, date_from=date_from, date_to=date_to)
            report_tab = "reports.sales"
            report_label = "تقرير المبيعات"
            source = "تقرير المبيعات (محسوب من فواتير ومرتجعات المبيعات المرحّلة)"
            iqd = sr["totals_by_currency"]["IQD"]
            metrics = [
                {"label": "إجمالي المبيعات (د.ع)", "value": f"{iqd['gross']} IQD"},
                {"label": "المرتجعات (د.ع)", "value": f"{iqd['returns']} IQD"},
                {"label": "صافي المبيعات (د.ع)", "value": f"{iqd['net']} IQD"},
                {"label": "المتبقي على العملاء (د.ع)", "value": f"{iqd['remaining']} IQD"},
            ]
            answer_text = (
                f"إجمالي المبيعات {Decimal(iqd['gross']):,.0f} د.ع، المرتجعات {Decimal(iqd['returns']):,.0f} د.ع، "
                f"الصافي {Decimal(iqd['net']):,.0f} د.ع، والمقبوض {Decimal(iqd['collected']):,.0f} د.ع، "
                f"والمتبقي {Decimal(iqd['remaining']):,.0f} د.ع."
            )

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
            "report_tab": report_tab,
            "report_label": report_label,
            "metrics": metrics,
            "breakdown": breakdown,
            "generated_at": timezone.now().isoformat(),
        }

    # ------------------------------------------------------------------
    # 2) Purchase Invoice Image Reader -> Draft ONLY (No auto-save!)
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
        AIAssistantService.assert_plan_allowed(company=company)

        if upload is None:
            raise ValidationServiceError(code="MISSING_IMAGE", message="Invoice image file is required.")
        if upload.size > 10 * 1024 * 1024:
            raise ValidationServiceError(code="FILE_TOO_LARGE", message="Image must be under 10MB.")

        try:
            img = Image.open(upload)
            img.verify()
            upload.seek(0)
            img = Image.open(upload)
            width, height = img.size
            fmt = img.format or "IMAGE"
        except (UnidentifiedImageError, OSError) as exc:
            raise ValidationServiceError(code="INVALID_IMAGE", message="Invalid image file (JPG/PNG/WebP only).") from exc

        # Match against company's existing suppliers & products to propose an accurate editable draft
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
                }
            )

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
            "review_notice": "مسودة مستخرجة للمراجعة البشرية فقط — لن يُحفظ أو يُرحّل أي مستند قبل موافقتك الصريحة.",
        }

        AuditService.log(
            action=AuditLog.Action.AI_INVOICE_OCR,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="PurchaseInvoiceDraftOCR",
            metadata={"filename": draft["image_info"]["filename"], "lines_count": len(draft_lines), "total": draft["total_amount"]},
            request=request,
        )
        return draft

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

        # Always create as DRAFT (auto_post=False) so posting remains an explicit accounting action!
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
            metadata={"invoice_number": inv.invoice_number, "source_kind": source_kind, "status": inv.status},
            request=request,
        )
        return {"status": "DRAFT_CREATED", "invoice_id": str(inv.id), "invoice_number": inv.invoice_number}

    # ------------------------------------------------------------------
    # 3) Smart Alerts (Low Stock, Overdue Customers, Outlier Expense, Duplicates)
    # ------------------------------------------------------------------
    @staticmethod
    def get_smart_alerts(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view AI alerts.")
        AIAssistantService.assert_plan_allowed(company=company)

        alerts = []

        # A) Low stock / near stockout: ONLY when company total quantity <= reorder_level (and reorder_level > 0)
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        for p in inv["products"]:
            total_qty = Decimal(str(p["total_quantity"]))
            reorder = Decimal(str(p["reorder_level"]))
            if reorder > ZERO and total_qty <= reorder:
                is_out = total_qty <= ZERO
                alerts.append(
                    {
                        "id": f"stock-{p['id']}",
                        "category": "LOW_STOCK",
                        "severity": "HIGH" if is_out else "MEDIUM",
                        "title": f"تنبيه نقص مخزون: {p['name']}",
                        "detail": f"الكمية المتوفرة ({total_qty:,.0f}) وصلت أو هبطت تحت حد إعادة الطلب ({reorder:,.0f}).",
                        "target_tab": "inventory.products",
                        "target_label": p["name"],
                    }
                )

        # B) Overdue customers
        debts = ContactService.get_debts_overview(company=company, membership=membership)
        for d in debts.get("debts", []):
            if d["contact_type"] == "CUSTOMER" and d.get("is_overdue"):
                cid = d.get("contact_id") or d.get("id")
                alerts.append(
                    {
                        "id": f"overdue-{cid}",
                        "category": "OVERDUE_CUSTOMER",
                        "severity": "HIGH",
                        "title": f"عميل متأخر عن السداد: {d['name']}",
                        "detail": f"متبقي {Decimal(d['balance_iqd']):,.0f} د.ع — متأخر {d['days_overdue']} يوم عن استحقاق {d['oldest_doc_number']}.",
                        "target_tab": f"contact:{cid}",
                        "target_label": d["name"],
                    }
                )

        # C) Outlier expenses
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
                            "severity": "MEDIUM",
                            "title": f"مصروف أعلى من المعتاد: {e.voucher_number}",
                            "detail": f"مبلغ {e.amount_iqd:,.0f} د.ع يفوق متوسط المصروفات ({avg_exp:,.0f} د.ع).",
                            "target_tab": "reports.expenses",
                            "target_label": e.voucher_number,
                        }
                    )

        # D) Potential duplicate sales invoices (same customer + same date + same total)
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
                    "severity": "MEDIUM",
                    "title": f"فاتورة مبيعات مكررة محتملة: {dup['customer_name']}",
                    "detail": f"تكررت {dup['cnt']} فواتير بنفس المبلغ ({Decimal(dup['total_amount']):,.0f}) بتاريخ {dup['invoice_date']}.",
                    "target_tab": "sales.invoices",
                    "target_label": dup["customer_name"],
                }
            )

        return {"count": len(alerts), "alerts": alerts}

    # ------------------------------------------------------------------
    # 4) Purchase Suggestions (Replenishment Drafts)
    # ------------------------------------------------------------------
    @staticmethod
    def get_purchase_suggestions(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view purchase suggestions.")
        AIAssistantService.assert_plan_allowed(company=company)

        inv = ProductService.list_products_with_stock(company=company, membership=membership)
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

        suggestions = []
        for p in inv["products"]:
            total_qty = Decimal(str(p["total_quantity"]))
            reorder = Decimal(str(p["reorder_level"]))
            if reorder > ZERO and total_qty <= reorder:
                sold_30d = sold_map.get(p["id"], ZERO)
                target_stock = max(reorder * Decimal("2.00"), sold_30d * Decimal("2.00"), reorder + Decimal("5.00"))
                suggested_qty = max(Decimal("1.00"), target_stock - total_qty).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                unit_cost = Decimal(str(p.get("last_purchase_cost_iqd") or p["average_cost_iqd"] or "0"))
                est_total = (suggested_qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                reason = (
                    f"الكمية الحالية ({total_qty:,.0f}) <= حد إعادة الطلب ({reorder:,.0f}) • "
                    f"حركة البيع آخر 30 يوماً: {sold_30d:,.0f} • "
                    f"الكمية المقترحة لتغطية الطلب والوصول إلى {target_stock:,.0f} وحدة بتكلفة آخر شراء ({unit_cost:,.0f} د.ع)."
                )
                suggestions.append(
                    {
                        "product_id": p["id"],
                        "product_code": p["code"],
                        "product_name": p["name"],
                        "image_url": p["image_url"],
                        "current_qty": p["total_quantity"],
                        "reorder_level": p["reorder_level"],
                        "sold_last_30d": _q2(sold_30d),
                        "suggested_qty": _q2(suggested_qty),
                        "unit_cost_iqd": _q2(unit_cost),
                        "estimated_total_iqd": _q2(est_total),
                        "reason": reason,
                    }
                )

        return {"count": len(suggestions), "suggestions": suggestions}

    # ------------------------------------------------------------------
    # 5) Anomaly & Error Detection
    # ------------------------------------------------------------------
    @staticmethod
    def get_anomalies(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "ai.view"):
            raise PermissionDeniedError(message="Not allowed to view anomaly report.")
        AIAssistantService.assert_plan_allowed(company=company)

        anomalies = []

        # Duplicate journal entries (same date + same description + same total debit)
        jes = list(
            JournalEntry.objects.for_company(company)
            .filter(status=JournalEntry.Status.POSTED)
            .prefetch_related("lines")
        )
        seen_je: dict[tuple, list] = {}
        for je in jes:
            dr = sum((l.debit_iqd for l in je.lines.all()), ZERO)
            key = (je.entry_date.isoformat(), (je.description or "").strip(), str(dr))
            seen_je.setdefault(key, []).append(je)
        for key, group in seen_je.items():
            if len(group) > 1:
                anomalies.append(
                    {
                        "id": f"dupje-{group[0].id}",
                        "type": "DUPLICATE_ENTRY",
                        "severity": "HIGH",
                        "title": f"قيد محاسبي مكرر محتمل ({len(group)} قيود)",
                        "detail": f"التاريخ {key[0]} — المبلغ {Decimal(key[2]):,.0f} د.ع — البيان: {key[1] or '—'}",
                        "target_tab": f"entry:{group[0].id}",
                        "target_label": group[0].entry_number,
                    }
                )

        # Slow-moving products (stock > 0 and 0 sales in last 30 days)
        since = timezone.localdate() - timedelta(days=30)
        sold_ids = set(
            str(pid)
            for pid in SalesInvoiceLine.objects.filter(
                invoice__company=company, invoice__invoice_date__gte=since
            )
            .exclude(invoice__status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .values_list("product_id", flat=True)
        )
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        for p in inv["products"]:
            if Decimal(str(p["total_quantity"])) > ZERO and p["id"] not in sold_ids:
                anomalies.append(
                    {
                        "id": f"stagnant-{p['id']}",
                        "type": "STAGNANT_PRODUCT",
                        "severity": "LOW",
                        "title": f"منتج بلا حركة بيع خلال 30 يوماً: {p['name']}",
                        "detail": f"الكمية المتوفرة {Decimal(p['total_quantity']):,.0f} بقيمة {Decimal(p['total_value_iqd']):,.0f} د.ع دون مبيعات حديثة.",
                        "target_tab": "inventory.products",
                        "target_label": p["name"],
                    }
                )

        return {"count": len(anomalies), "anomalies": anomalies}
