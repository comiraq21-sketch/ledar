import json
from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry
from apps.audit.models import AuditLog, Notification
from apps.audit.services import AuditService
from apps.contacts.models import Contact
from apps.core.exceptions import NotFoundServiceError, PermissionDeniedError, ValidationServiceError
from apps.core.permissions import membership_has_permission
from apps.inventory.models import Product, Warehouse
from apps.purchases.models import PurchaseInvoice
from apps.sales.models import SalesInvoice
from apps.tenants.models import (
    Branch,
    Company,
    CompanyBackup,
    CompanyMembership,
    CompanySubscription,
    ExchangeRate,
    PlatformPlan,
    PlatformSettings,
    SubscriptionAuditEntry,
    SubscriptionRequest,
)
from apps.treasury.models import CashBankAccount, TreasuryVoucher

PLANS_CATALOG = [
    {
        "code": CompanySubscription.PlanCode.BASIC,
        "name_ar": "الباقة الأساسية",
        "name_en": "Basic Plan",
        "name_ckb": "پاکێجی بنەڕەتی",
        "subtitle_ar": "مثالية للمتاجر والمشاريع الصغيرة",
        "subtitle_en": "Ideal for shops and small businesses",
        "subtitle_ckb": "گونجاو بۆ فرۆشگا و پرۆژە بچووکەکان",
        "price_iqd": "50000.00",
        "yearly_price_iqd": "500000.00",
        "max_branches": 1,
        "max_users": 3,
        "ai_included": False,
        "ai_level": "NONE",
        "is_featured": False,
        "sort_order": 1,
        "features": ["branch_1", "users_3", "accounting", "inventory", "sales_pos", "reports_basic"],
        "features_ar": [
            "فرع واحد (1 فرع)",
            "حتى 3 مستخدمين",
            "المحاسبة والمبيعات والمشتريات والمخزون",
            "الصندوق والبنوك والتقارير الأساسية",
            "طباعة A4 وحرارية ونسخ احتياطي",
        ],
        "features_en": [
            "1 branch included",
            "Up to 3 users",
            "Accounting, sales, purchases & inventory",
            "Cashboxes, banks & essential reports",
            "A4 & thermal printing + backups",
        ],
        "features_ckb": [
            "١ لق (تاکە لق)",
            "تا ٣ بەکارهێنەر",
            "ژمێریاری و فرۆشتن و کڕین و کۆگا",
            "سندووق و بانک و ڕاپۆرتە سەرەکییەکان",
            "چاپی A4 و 80mm و پاڵپشتی داتا",
        ],
    },
    {
        "code": CompanySubscription.PlanCode.PRO,
        "name_ar": "الباقة الاحترافية",
        "name_en": "Professional Plan",
        "name_ckb": "پاکێجی پرۆفیشناڵ",
        "subtitle_ar": "الأكثر اختياراً للشركات النامية",
        "subtitle_en": "Most popular for growing companies",
        "subtitle_ckb": "زۆرترین هەڵبژێردراو بۆ کۆمپانیا گەشەکردووەکان",
        "price_iqd": "150000.00",
        "yearly_price_iqd": "1500000.00",
        "max_branches": 5,
        "max_users": 15,
        "ai_included": True,
        "ai_level": "STANDARD",
        "is_featured": True,
        "sort_order": 2,
        "features": ["branches_5", "users_15", "all_modules", "full_reports", "backups", "audit_log", "ai_assistant"],
        "features_ar": [
            "حتى 5 فروع",
            "حتى 15 مستخدماً بصلاحيات مخصصة",
            "جميع الأقسام والتقارير الكاملة وسجل التدقيق",
            "الذكاء الاصطناعي (مساعد التقارير + قراءة الفواتير + التنبيهات)",
            "نسخ احتياطي دوري وتصدير Excel وPDF",
        ],
        "features_en": [
            "Up to 5 branches",
            "Up to 15 users with custom permissions",
            "All modules, full reports & audit log",
            "Built-in AI (Report Assistant + Invoice OCR + Smart Alerts)",
            "Scheduled backups & Excel / PDF export",
        ],
        "features_ckb": [
            "تا ٥ لق",
            "تا ١٥ بەکارهێنەر بە دەسەڵاتی تایبەت",
            "هەموو بەشەکان و ڕاپۆرتە تەواوەکان و تۆماری وردبینی",
            "زیرەکی دەستکرد (یاریدەدەری ڕاپۆرت + خوێندنەوەی پسوولە + ئاگادارکردنەوە)",
            "پاڵپشتی خۆکار و هەناردەکردنی Excel و PDF",
        ],
    },
    {
        "code": CompanySubscription.PlanCode.ENTERPRISE,
        "name_ar": "باقة الشركات",
        "name_en": "Enterprise Plan",
        "name_ckb": "پاکێجی کۆمپانیاکان",
        "subtitle_ar": "للمؤسسات والشركات متعددة الفروع",
        "subtitle_en": "Built for large multi-branch organizations",
        "subtitle_ckb": "بۆ دامەزراوە و کۆمپانیا فرە-لقەکان",
        "price_iqd": "400000.00",
        "yearly_price_iqd": "4000000.00",
        "max_branches": 50,
        "max_users": 200,
        "ai_included": True,
        "ai_level": "ADVANCED",
        "is_featured": False,
        "sort_order": 3,
        "features": ["branches_50", "users_200", "all_modules", "priority_support", "daily_backups", "audit_log", "ai_advanced"],
        "features_ar": [
            "حتى 50 فرعاً",
            "حتى 200 مستخدم بصلاحيات متقدمة",
            "ذكاء اصطناعي متقدم بحدود استخدام عالية",
            "نسخ احتياطي يومي وأولوية في الدعم الفني",
            "عزل كامل للبيانات وسجل تدقيق شامل",
        ],
        "features_en": [
            "Up to 50 branches",
            "Up to 200 users with advanced RBAC",
            "Advanced AI with high monthly limits",
            "Daily backups & priority support",
            "Full tenant isolation & complete audit trail",
        ],
        "features_ckb": [
            "تا ٥٠ لق",
            "تا ٢٠٠ بەکارهێنەر بە دەسەڵاتی پێشکەوتوو",
            "زیرەکی دەستکردی پێشکەوتوو بە سنووری بەرز",
            "پاڵپشتی ڕۆژانە و ئەولەویەتی پشتگیری تەکنیکی",
            "جیاکردنەوەی تەواوی داتا و تۆماری وردبینی گشتگیر",
        ],
    },
]

PLANS_BY_CODE = {p["code"]: p for p in PLANS_CATALOG}


def get_live_plans_catalog() -> list[dict]:
    """Return DB-backed plans (auto-seeding defaults on first call without altering agreed prices)."""
    try:
        existing = list(PlatformPlan.objects.filter(is_active=True).order_by("sort_order", "code"))
        if not existing:
            for item in PLANS_CATALOG:
                PlatformPlan.objects.get_or_create(
                    code=item["code"],
                    defaults={
                        "name_ar": item["name_ar"],
                        "name_en": item["name_en"],
                        "name_ckb": item["name_ckb"],
                        "subtitle_ar": item["subtitle_ar"],
                        "subtitle_en": item["subtitle_en"],
                        "subtitle_ckb": item["subtitle_ckb"],
                        "monthly_price_iqd": item["price_iqd"],
                        "yearly_price_iqd": item["yearly_price_iqd"],
                        "max_branches": item["max_branches"],
                        "max_users": item["max_users"],
                        "ai_included": item["ai_included"],
                        "ai_level": item["ai_level"],
                        "features_ar": item["features_ar"],
                        "features_en": item["features_en"],
                        "features_ckb": item["features_ckb"],
                        "is_featured": item["is_featured"],
                        "sort_order": item["sort_order"],
                    },
                )
            existing = list(PlatformPlan.objects.filter(is_active=True).order_by("sort_order", "code"))
        return [
            {
                "code": p.code,
                "name_ar": p.name_ar,
                "name_en": p.name_en,
                "name_ckb": p.name_ckb,
                "subtitle_ar": p.subtitle_ar,
                "subtitle_en": p.subtitle_en,
                "subtitle_ckb": p.subtitle_ckb,
                "price_iqd": f"{p.monthly_price_iqd:.2f}",
                "yearly_price_iqd": f"{p.yearly_price_iqd:.2f}",
                "max_branches": p.max_branches,
                "max_users": p.max_users,
                "ai_included": p.ai_included,
                "ai_level": p.ai_level,
                "is_featured": p.is_featured,
                "sort_order": p.sort_order,
                "features_ar": p.features_ar or [],
                "features_en": p.features_en or [],
                "features_ckb": p.features_ckb or [],
                "features": PLANS_BY_CODE.get(p.code, {}).get("features", []),
            }
            for p in existing
        ]
    except Exception:
        return PLANS_CATALOG


def get_live_plan_by_code(plan_code: str) -> dict:
    catalog = get_live_plans_catalog()
    by_code = {p["code"]: p for p in catalog}
    return by_code.get(plan_code) or by_code.get(CompanySubscription.PlanCode.PRO) or PLANS_CATALOG[1]


class SubscriptionService:
    @staticmethod
    def ensure_subscription(
        *,
        company: Company,
        default_plan: str = CompanySubscription.PlanCode.PRO,
        is_trial: bool = False,
    ) -> CompanySubscription:
        sub = CompanySubscription.objects.filter(company=company).first()
        if sub is None:
            today = timezone.localdate()
            if is_trial:
                sub = CompanySubscription.objects.create(
                    company=company,
                    plan_code=CompanySubscription.PlanCode.PRO,
                    status=CompanySubscription.Status.TRIAL,
                    billing_cycle=CompanySubscription.BillingCycle.TRIAL,
                    is_trial=True,
                    starts_at=today,
                    expires_at=today + timedelta(days=14),
                    grace_days=7,
                )
            else:
                sub = CompanySubscription.objects.create(
                    company=company,
                    plan_code=default_plan,
                    status=CompanySubscription.Status.ACTIVE,
                    billing_cycle=CompanySubscription.BillingCycle.YEARLY,
                    is_trial=False,
                    starts_at=today,
                    expires_at=today + timedelta(days=365),
                    grace_days=7,
                )
        return sub

    @staticmethod
    def _effective_status(sub: CompanySubscription) -> tuple[str, int, date, bool]:
        today = timezone.localdate()
        days_remaining = (sub.expires_at - today).days
        grace_until = sub.expires_at + timedelta(days=sub.grace_days)

        if sub.status == CompanySubscription.Status.SUSPENDED:
            return CompanySubscription.Status.SUSPENDED, days_remaining, grace_until, True

        if days_remaining >= 0:
            base_status = (
                CompanySubscription.Status.TRIAL
                if sub.is_trial
                else CompanySubscription.Status.ACTIVE
            )
            return base_status, days_remaining, grace_until, days_remaining <= 7

        if today <= grace_until:
            return CompanySubscription.Status.GRACE, days_remaining, grace_until, True

        return CompanySubscription.Status.EXPIRED, days_remaining, grace_until, True

    @staticmethod
    def get_read_only_state(*, company: Company) -> tuple[bool, str, str]:
        sub = SubscriptionService.ensure_subscription(company=company)
        eff_status, _days_remaining, _grace_until, _expiring = SubscriptionService._effective_status(sub)
        if eff_status != sub.status:
            sub.status = eff_status
            sub.save(update_fields=["status", "updated_at"])

        if eff_status == CompanySubscription.Status.SUSPENDED:
            return (
                True,
                eff_status,
                "اشتراك الشركة موقوف مؤقتاً من إدارة المنصة — النظام في وضع القراءة فقط. يمكنك العرض والطباعة والتصدير والنسخ الاحتياطي، وللمتابعة يرجى التواصل مع إدارة المنصة.",
            )
        if eff_status == CompanySubscription.Status.EXPIRED:
            return (
                True,
                eff_status,
                "انتهى اشتراك الشركة وانتهت فترة السماح (7 أيام) — النظام الآن في وضع القراءة فقط. يمكنك المشاهدة والطباعة والتصدير والنسخ الاحتياطي، ولإضافة عمليات جديدة يرجى طلب تجديد الاشتراك.",
            )
        return False, eff_status, ""

    @staticmethod
    def sync_expiry_notifications(*, company: Company) -> None:
        """Create non-duplicate in-app expiry notifications at 7, 3, 1 days, grace start, and expired."""
        sub = SubscriptionService.ensure_subscription(company=company)
        eff_status, days_remaining, grace_until, _expiring = SubscriptionService._effective_status(sub)

        if eff_status == CompanySubscription.Status.SUSPENDED:
            return

        milestone = None
        title = ""
        message = ""
        severity = Notification.Severity.WARNING

        if eff_status == CompanySubscription.Status.EXPIRED:
            milestone = -100
            title = "انتهى اشتراك الشركة — وضع القراءة فقط"
            message = "انتهى اشتراكك وفترة السماح. بياناتك محفوظة بالكامل ويمكنك العرض والطباعة والتصدير والنسخ الاحتياطي. اطلب التجديد لإعادة الإدخال."
            severity = Notification.Severity.DANGER
        elif eff_status == CompanySubscription.Status.GRACE:
            milestone = 0
            grace_left = max(0, (grace_until - timezone.localdate()).days)
            title = "انتهى الاشتراك — أنت في فترة السماح (7 أيام)"
            message = f"متبقي {grace_left} يوم من فترة السماح قبل التحول لوضع القراءة فقط. يرجى طلب التجديد."
            severity = Notification.Severity.DANGER
        elif days_remaining <= 1:
            milestone = 1
            title = "تذكير عاجل: ينتهي اشتراكك خلال يوم واحد"
            message = f"تاريخ انتهاء الاشتراك: {sub.expires_at.isoformat()}. اطلب التجديد الآن لتفادي انقطاع العمل."
            severity = Notification.Severity.DANGER
        elif days_remaining <= 3:
            milestone = 3
            title = f"تذكير: متبقي {days_remaining} أيام على انتهاء الاشتراك"
            message = f"تاريخ انتهاء الاشتراك: {sub.expires_at.isoformat()}. يرجى إرسال طلب تجديد من شاشة الاشتراك."
            severity = Notification.Severity.WARNING
        elif days_remaining <= 7:
            milestone = 7
            title = f"تنبيه: متبقي {days_remaining} أيام على انتهاء الاشتراك"
            message = f"تاريخ انتهاء الاشتراك: {sub.expires_at.isoformat()}. يمكنك إرسال طلب تجديد مبكر من شاشة الاشتراك والباقات."
            severity = Notification.Severity.WARNING

        if milestone is None:
            return

        # Only fire when crossing into a stricter milestone
        if sub.last_notified_milestone is not None and sub.last_notified_milestone <= milestone:
            return

        try:
            Notification.objects.create(
                company=company,
                category=Notification.Category.SUBSCRIPTION,
                severity=severity,
                title=title,
                message=message[:490],
                target_tab="settings.subscription",
                target_label="الاشتراك والباقات",
                required_permission="subscription.view",
            )
            sub.last_notified_milestone = milestone
            sub.save(update_fields=["last_notified_milestone", "updated_at"])
        except Exception:
            pass

    @staticmethod
    def get_overview(*, company: Company) -> dict:
        sub = SubscriptionService.ensure_subscription(company=company)
        live_plans = get_live_plans_catalog()
        plan = get_live_plan_by_code(sub.plan_code)
        eff_status, days_remaining, grace_until, expiring_soon = SubscriptionService._effective_status(sub)
        if eff_status != sub.status:
            sub.status = eff_status
            sub.save(update_fields=["status", "updated_at"])

        SubscriptionService.sync_expiry_notifications(company=company)

        active_branches = Branch.objects.for_company(company).filter(is_active=True).count()
        active_users = CompanyMembership.objects.for_company(company).filter(is_active=True).count()
        is_read_only = eff_status in (
            CompanySubscription.Status.EXPIRED,
            CompanySubscription.Status.SUSPENDED,
        )
        grace_days_left = (
            max(0, (grace_until - timezone.localdate()).days)
            if eff_status == CompanySubscription.Status.GRACE
            else 0
        )

        reqs = SubscriptionRequest.objects.filter(company=company).select_related("requested_by")[:20]
        ps = PlatformSettings.objects.filter(singleton_key="default").first()
        payment_instructions = (ps.manual_payment_instructions if ps and isinstance(ps.manual_payment_instructions, dict) else {}) or {
            "zaincash": "زين كاش: 0780 000 0000",
            "mastercard": "ماستر كارد / كي كارد: متاح عند التواصل",
            "bank_transfer": "تحويل بنكي: متاح للشركات",
            "cash": "دفع نقدي مباشر عبر مندوب المبيعات",
        }

        return {
            "subscription": {
                "plan_code": sub.plan_code,
                "plan": plan,
                "status": eff_status,
                "billing_cycle": sub.billing_cycle,
                "is_trial": sub.is_trial,
                "is_read_only": is_read_only,
                "starts_at": sub.starts_at.isoformat(),
                "expires_at": sub.expires_at.isoformat(),
                "grace_days": sub.grace_days,
                "grace_until": grace_until.isoformat(),
                "grace_days_left": grace_days_left,
                "days_remaining": days_remaining,
                "expiring_soon": expiring_soon,
                "in_grace_period": eff_status == CompanySubscription.Status.GRACE,
                "suspended_reason": sub.suspended_reason,
                "notes": sub.notes,
            },
            "usage": {
                "active_branches": active_branches,
                "max_branches": plan["max_branches"],
                "active_users": active_users,
                "max_users": plan["max_users"],
                "ai_included": plan["ai_included"],
                "ai_level": plan["ai_level"],
            },
            "plans": live_plans,
            "manual_payment_instructions": payment_instructions,
            "platform_contact": {
                "phone": ps.contact_phone if ps else "+964 770 000 0000",
                "whatsapp": ps.whatsapp_number if ps else "+9647700000000",
                "email": ps.contact_email if ps else "sales@ledar.iq",
            },
            "requests": [
                {
                    "id": str(r.id),
                    "request_type": r.request_type,
                    "current_plan": r.current_plan,
                    "requested_plan": r.requested_plan,
                    "requested_plan_name_ar": PLANS_BY_CODE.get(r.requested_plan, {}).get("name_ar", r.requested_plan),
                    "billing_cycle": r.billing_cycle,
                    "contact_phone": r.contact_phone,
                    "note": r.note,
                    "status": r.status,
                    "admin_note": r.admin_note,
                    "created_at": r.created_at.isoformat(),
                    "handled_at": r.handled_at.isoformat() if r.handled_at else None,
                }
                for r in reqs
            ],
        }

    @staticmethod
    def assert_within_branch_limit(*, company: Company) -> None:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = get_live_plan_by_code(sub.plan_code)
        active_branches = Branch.objects.for_company(company).filter(is_active=True).count()
        if active_branches >= plan["max_branches"]:
            raise ValidationServiceError(
                code="PLAN_LIMIT_EXCEEDED",
                message=f"بلغت الحد الأقصى للفروع المسموح بها في «{plan['name_ar']}» ({plan['max_branches']} فرع). يرجى طلب ترقية الباقة من شاشة الاشتراك والباقات.",
            )

    @staticmethod
    def assert_within_user_limit(*, company: Company) -> None:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = get_live_plan_by_code(sub.plan_code)
        active_users = CompanyMembership.objects.for_company(company).filter(is_active=True).count()
        if active_users >= plan["max_users"]:
            raise ValidationServiceError(
                code="PLAN_LIMIT_EXCEEDED",
                message=f"بلغت الحد الأقصى للمستخدمين المسموح بهم في «{plan['name_ar']}» ({plan['max_users']} مستخدم). يرجى طلب ترقية الباقة من شاشة الاشتراك والباقات.",
            )

    @staticmethod
    def assert_ai_allowed(*, company: Company) -> dict:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = get_live_plan_by_code(sub.plan_code)
        if not plan.get("ai_included"):
            raise PermissionDeniedError(
                code="AI_PLAN_REQUIRED",
                message=f"ميزة الذكاء الاصطناعي غير مشمولة في «{plan['name_ar']}». يرجى طلب الترقية إلى الباقة الاحترافية أو باقة الشركات.",
            )
        return plan

    @staticmethod
    @transaction.atomic
    def submit_request(
        *,
        company: Company,
        membership: CompanyMembership,
        requested_plan: str,
        billing_cycle: str = "MONTHLY",
        request_type: str = "",
        contact_phone: str = "",
        note: str = "",
        actor,
    ) -> dict:
        if not (
            membership_has_permission(membership, "subscription.view")
            or membership_has_permission(membership, "subscription.manage")
            or membership.role == CompanyMembership.Role.OWNER
        ):
            raise PermissionDeniedError(message="ليست لديك صلاحية إرسال طلب ترقية أو تجديد الاشتراك.")

        plan_code = (requested_plan or "").strip().upper()
        if plan_code not in PLANS_BY_CODE:
            raise ValidationServiceError(code="INVALID_PLAN", message="الباقة المطلوبة غير صالحة.")

        cycle = (billing_cycle or "MONTHLY").strip().upper()
        if cycle not in (CompanySubscription.BillingCycle.MONTHLY, CompanySubscription.BillingCycle.YEARLY):
            cycle = CompanySubscription.BillingCycle.MONTHLY

        sub = SubscriptionService.ensure_subscription(company=company)
        req_type = (request_type or "").strip().upper()
        if req_type not in (SubscriptionRequest.RequestType.UPGRADE, SubscriptionRequest.RequestType.RENEW):
            req_type = (
                SubscriptionRequest.RequestType.RENEW
                if plan_code == sub.plan_code
                else SubscriptionRequest.RequestType.UPGRADE
            )

        req = SubscriptionRequest.objects.create(
            company=company,
            requested_by=actor,
            request_type=req_type,
            current_plan=sub.plan_code,
            requested_plan=plan_code,
            billing_cycle=cycle,
            contact_phone=(contact_phone or company.phone or "").strip(),
            note=(note or "").strip(),
            status=SubscriptionRequest.RequestStatus.PENDING,
        )

        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            target_type="SubscriptionRequest",
            target_id=req.id,
            metadata={
                "event": "SUBSCRIPTION_REQUEST_SUBMITTED",
                "request_type": req_type,
                "requested_plan": plan_code,
                "billing_cycle": cycle,
            },
        )
        from apps.tenants.models import PlatformNotification
        from apps.tenants.platform_service import PlatformSubscriptionService

        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.SUBSCRIPTION_REQUEST,
            severity=PlatformNotification.Severity.WARNING,
            title=f"طلب {req.get_request_type_display()} — {company.name}",
            message=f"قدّمت شركة «{company.name}» طلباً للباقة {plan_code} ({cycle}).",
            target_section="requests",
            target_subtab="subscriptions",
            company=company,
        )
        return SubscriptionService.get_overview(company=company)

    @staticmethod
    @transaction.atomic
    def activate_plan(
        *,
        company: Company,
        membership: CompanyMembership,
        plan_code: str,
        duration_months: int = 12,
        grace_days: int = 7,
        notes: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not getattr(actor, "is_superuser", False):
            raise PermissionDeniedError(
                code="PLATFORM_OWNER_ONLY",
                message="التفعيل اليدوي للاشتراكات متاح لمالك المنصة فقط. يمكنك إرسال طلب ترقية أو تجديد من شاشة الاشتراك.",
            )
        if plan_code not in PLANS_BY_CODE:
            raise ValidationServiceError(code="INVALID_PLAN", message="الباقة غير صالحة.")
        if duration_months < 1 or duration_months > 60:
            raise ValidationServiceError(code="INVALID_DURATION", message="المدة يجب أن تكون بين 1 و 60 شهراً.")

        sub = SubscriptionService.ensure_subscription(company=company)
        old_plan = sub.plan_code
        old_status = sub.status
        old_expires = sub.expires_at
        today = timezone.localdate()
        sub.plan_code = plan_code
        sub.status = CompanySubscription.Status.ACTIVE
        sub.is_trial = False
        sub.billing_cycle = (
            CompanySubscription.BillingCycle.YEARLY
            if duration_months == 12
            else CompanySubscription.BillingCycle.MONTHLY
            if duration_months == 1
            else CompanySubscription.BillingCycle.CUSTOM
        )
        sub.starts_at = today
        sub.expires_at = today + timedelta(days=30 * duration_months)
        sub.grace_days = max(0, min(int(grace_days), 60))
        sub.suspended_at = None
        sub.suspended_reason = ""
        sub.last_notified_milestone = None
        sub.notes = (notes or "").strip()
        sub.activated_by = actor
        sub.save()

        SubscriptionAuditEntry.objects.create(
            company=company,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.ACTIVATE,
            actor=actor,
            old_plan=old_plan,
            new_plan=plan_code,
            old_status=old_status,
            new_status=sub.status,
            billing_cycle=sub.billing_cycle,
            duration_months=duration_months,
            old_expires_at=old_expires,
            new_expires_at=sub.expires_at,
            note=(notes or "").strip(),
        )

        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanySubscription",
            target_id=sub.id,
            metadata={
                "old_plan": old_plan,
                "new_plan": plan_code,
                "expires_at": sub.expires_at.isoformat(),
                "duration_months": duration_months,
            },
            request=request,
        )
        return SubscriptionService.get_overview(company=company)


class BackupService:
    @staticmethod
    def _build_snapshot_payload(*, company: Company) -> tuple[dict, dict]:
        branches = list(
            Branch.objects.for_company(company).values("id", "name", "code", "is_active")
        )
        accounts = list(
            Account.objects.for_company(company).values("id", "code", "name", "account_type", "normal_balance", "is_active")
        )
        products = list(
            Product.objects.for_company(company).values("id", "code", "name", "retail_price_iqd", "wholesale_price_iqd", "is_active")
        )
        contacts = list(
            Contact.objects.for_company(company).values("id", "code", "name", "contact_type", "phone", "credit_limit_iqd", "is_active")
        )
        cash_accounts = list(
            CashBankAccount.objects.for_company(company).values("id", "code", "name", "kind", "currency", "is_active")
        )
        counts = {
            "branches": len(branches),
            "accounts": len(accounts),
            "products": len(products),
            "contacts": len(contacts),
            "warehouses": Warehouse.objects.for_company(company).count(),
            "sales_invoices": SalesInvoice.objects.for_company(company).count(),
            "purchase_invoices": PurchaseInvoice.objects.for_company(company).count(),
            "journal_entries": JournalEntry.objects.for_company(company).count(),
            "treasury_vouchers": TreasuryVoucher.objects.for_company(company).count(),
            "exchange_rates": ExchangeRate.objects.for_company(company).count(),
        }
        payload = {
            "system": "LEDAR | ليدار",
            "exported_at": timezone.now().isoformat(),
            "company": {
                "id": str(company.id),
                "code": company.code,
                "name": company.name,
                "phone": company.phone,
                "address": company.address,
                "tax_number": company.tax_number,
                "default_language": company.default_language,
                "invoice_footer_note": company.invoice_footer_note,
                "print_template": company.print_template,
                "base_currency": company.base_currency,
                "secondary_currency": company.secondary_currency,
            },
            "record_counts": counts,
            "branches": branches,
            "accounts": accounts,
            "products": products,
            "contacts": contacts,
            "cash_accounts": cash_accounts,
        }
        return payload, counts

    @staticmethod
    def serialize_backup(b: CompanyBackup) -> dict:
        return {
            "id": str(b.id),
            "filename": b.filename,
            "backup_type": b.backup_type,
            "size_bytes": b.size_bytes,
            "record_counts": b.record_counts,
            "notes": b.notes,
            "created_by_email": b.created_by.email if b.created_by else None,
            "created_at": b.created_at.isoformat(),
        }

    @staticmethod
    def list_backups_and_security(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "backup.view"):
            raise PermissionDeniedError(message="Not allowed to view backups and security.")
        backups = CompanyBackup.objects.for_company(company).select_related("created_by")[:50]
        login_events = (
            AuditLog.objects.for_company(company)
            .filter(action__in=[AuditLog.Action.LOGIN_SUCCESS, AuditLog.Action.LOGIN_FAILED, AuditLog.Action.LOGIN_LOCKED])
            .select_related("actor")
            .order_by("-created_at")[:40]
        )
        return {
            "schedule": {
                "auto_backup_enabled": company.auto_backup_enabled,
                "auto_backup_frequency": company.auto_backup_frequency,
            },
            "backups": [BackupService.serialize_backup(b) for b in backups],
            "login_logs": [
                {
                    "id": str(ev.id),
                    "action": ev.action,
                    "actor_email": ev.actor.email if ev.actor else (ev.metadata.get("email") if isinstance(ev.metadata, dict) else None),
                    "ip_address": ev.ip_address,
                    "created_at": ev.created_at.isoformat(),
                }
                for ev in login_events
            ],
        }

    @staticmethod
    @transaction.atomic
    def create_backup(
        *,
        company: Company,
        membership: CompanyMembership,
        backup_type: str = CompanyBackup.BackupType.MANUAL,
        notes: str = "",
        actor=None,
        active_branch=None,
        request=None,
    ) -> CompanyBackup:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can create backups.")
        payload, counts = BackupService._build_snapshot_payload(company=company)
        raw_json = json.dumps(payload, ensure_ascii=False, default=str, indent=2)
        ts = timezone.now().strftime("%Y%m%d-%H%M%S")
        filename = f"ledar-{company.code.lower()}-backup-{ts}.json"
        b = CompanyBackup.objects.create(
            company=company,
            filename=filename,
            backup_type=backup_type,
            size_bytes=len(raw_json.encode("utf-8")),
            record_counts=counts,
            payload_json=raw_json,
            notes=(notes or "").strip(),
            created_by=actor,
        )
        AuditService.log(
            action=AuditLog.Action.BACKUP_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyBackup",
            target_id=b.id,
            metadata={"filename": b.filename, "size_bytes": b.size_bytes, "backup_type": backup_type},
            request=request,
        )
        return b

    @staticmethod
    @transaction.atomic
    def restore_backup(
        *,
        company: Company,
        membership: CompanyMembership,
        backup_id,
        confirm_text: str,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can restore backups.")
        if (confirm_text or "").strip().upper() != "RESTORE":
            raise ValidationServiceError(code="CONFIRMATION_REQUIRED", message="Type RESTORE to confirm.")
        target = CompanyBackup.objects.for_company(company).filter(id=backup_id).first()
        if target is None:
            raise NotFoundServiceError(code="BACKUP_NOT_FOUND", message="Backup not found.")

        # Always create a pre-restore safety backup first
        safety = BackupService.create_backup(
            company=company,
            membership=membership,
            backup_type=CompanyBackup.BackupType.MANUAL,
            notes=f"Pre-restore safety backup before {target.filename}",
            actor=actor,
            active_branch=active_branch,
            request=request,
        )

        parsed = json.loads(target.payload_json)
        comp_data = parsed.get("company") or {}
        if comp_data.get("name"):
            company.name = comp_data["name"]
            company.phone = comp_data.get("phone", company.phone)
            company.address = comp_data.get("address", company.address)
            company.tax_number = comp_data.get("tax_number", company.tax_number)
            company.invoice_footer_note = comp_data.get("invoice_footer_note", company.invoice_footer_note)
            company.print_template = comp_data.get("print_template", company.print_template)
            company.save(update_fields=["name", "phone", "address", "tax_number", "invoice_footer_note", "print_template", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.BACKUP_RESTORED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyBackup",
            target_id=target.id,
            metadata={"restored_filename": target.filename, "safety_backup_id": str(safety.id)},
            request=request,
        )
        return {"restored": target.filename, "safety_backup": BackupService.serialize_backup(safety)}

    @staticmethod
    @transaction.atomic
    def update_schedule(
        *,
        company: Company,
        membership: CompanyMembership,
        auto_backup_enabled: bool,
        auto_backup_frequency: str,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can update backup schedule.")
        freq = (auto_backup_frequency or "DAILY").upper()
        if freq not in ("DAILY", "WEEKLY"):
            freq = "DAILY"
        company.auto_backup_enabled = bool(auto_backup_enabled)
        company.auto_backup_frequency = freq
        company.save(update_fields=["auto_backup_enabled", "auto_backup_frequency", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.COMPANY_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Company",
            target_id=company.id,
            metadata={"auto_backup_enabled": company.auto_backup_enabled, "auto_backup_frequency": company.auto_backup_frequency},
            request=request,
        )
        return {"auto_backup_enabled": company.auto_backup_enabled, "auto_backup_frequency": company.auto_backup_frequency}
