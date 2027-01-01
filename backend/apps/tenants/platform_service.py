from datetime import timedelta
from decimal import Decimal, InvalidOperation
from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Max, Q
from django.utils import timezone
from apps.accounts.models import User
from apps.audit.models import AuditLog, Notification
from apps.audit.services import AuditService
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.tenants.models import (
    Branch,
    Company,
    CompanyBackup,
    CompanyMembership,
    CompanySubscription,
    Currency,
    PlatformPlan,
    PlatformSettings,
    SubscriptionAuditEntry,
    SubscriptionRequest,
)
from apps.tenants.subscription_backup import (
    PLANS_BY_CODE,
    PLANS_CATALOG,
    SubscriptionService,
    get_live_plan_by_code,
    get_live_plans_catalog,
)


def _parse_decimal(raw) -> Decimal:
    if raw is None or str(raw).strip() == "":
        return Decimal("0.00")
    try:
        val = Decimal(str(raw).replace(",", "").strip())
    except InvalidOperation as exc:
        raise ValidationServiceError(code="INVALID_AMOUNT", message="قيمة المبلغ غير صالحة.") from exc
    if val < 0:
        raise ValidationServiceError(code="INVALID_AMOUNT", message="المبلغ لا يمكن أن يكون سالباً.")
    return val.quantize(Decimal("0.01"))


class PlatformSubscriptionService:
    """
    Odoo-style Platform Owner Subscription Console Service.
    Every endpoint invoking this service MUST be guarded by IsPlatformOwner.
    """

    @staticmethod
    def _serialize_audit(entry: SubscriptionAuditEntry) -> dict:
        plan_new = PLANS_BY_CODE.get(entry.new_plan)
        plan_old = PLANS_BY_CODE.get(entry.old_plan)
        return {
            "id": str(entry.id),
            "company_id": str(entry.company_id),
            "company_name": entry.company.name,
            "company_code": entry.company.code,
            "action": entry.action,
            "actor_email": entry.actor.email if entry.actor else None,
            "actor_name": entry.actor.full_name if entry.actor else None,
            "old_plan": entry.old_plan,
            "old_plan_name_ar": plan_old["name_ar"] if plan_old else entry.old_plan,
            "new_plan": entry.new_plan,
            "new_plan_name_ar": plan_new["name_ar"] if plan_new else entry.new_plan,
            "old_status": entry.old_status,
            "new_status": entry.new_status,
            "billing_cycle": entry.billing_cycle,
            "duration_months": entry.duration_months,
            "extended_days": entry.extended_days,
            "old_expires_at": entry.old_expires_at.isoformat() if entry.old_expires_at else None,
            "new_expires_at": entry.new_expires_at.isoformat() if entry.new_expires_at else None,
            "amount_received": str(entry.amount_received),
            "currency": entry.currency,
            "payment_method": entry.payment_method,
            "note": entry.note,
            "created_at": entry.created_at.isoformat(),
        }

    @staticmethod
    def _serialize_request(req: SubscriptionRequest) -> dict:
        req_plan = PLANS_BY_CODE.get(req.requested_plan)
        cur_plan = PLANS_BY_CODE.get(req.current_plan)
        return {
            "id": str(req.id),
            "company_id": str(req.company_id),
            "company_name": req.company.name,
            "company_code": req.company.code,
            "requested_by_email": req.requested_by.email if req.requested_by else None,
            "requested_by_name": req.requested_by.full_name if req.requested_by else None,
            "request_type": req.request_type,
            "current_plan": req.current_plan,
            "current_plan_name_ar": cur_plan["name_ar"] if cur_plan else req.current_plan,
            "requested_plan": req.requested_plan,
            "requested_plan_name_ar": req_plan["name_ar"] if req_plan else req.requested_plan,
            "billing_cycle": req.billing_cycle,
            "contact_phone": req.contact_phone,
            "note": req.note,
            "status": req.status,
            "handled_by_email": req.handled_by.email if req.handled_by else None,
            "handled_at": req.handled_at.isoformat() if req.handled_at else None,
            "admin_note": req.admin_note,
            "created_at": req.created_at.isoformat(),
        }

    @staticmethod
    def _build_company_row(company: Company, last_login_map: dict, pending_req_map: dict) -> dict:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = PLANS_BY_CODE.get(sub.plan_code, PLANS_BY_CODE[CompanySubscription.PlanCode.PRO])
        eff_status, days_remaining, grace_until, expiring_soon = SubscriptionService._effective_status(sub)
        if eff_status != sub.status:
            sub.status = eff_status
            sub.save(update_fields=["status", "updated_at"])

        active_branches = Branch.objects.filter(company=company, is_active=True).count()
        active_users = CompanyMembership.objects.filter(company=company, is_active=True).count()
        owner_membership = (
            CompanyMembership.objects.select_related("user")
            .filter(company=company, role=CompanyMembership.Role.OWNER, is_active=True)
            .first()
        )
        last_login = last_login_map.get(company.id)

        return {
            "id": str(company.id),
            "name": company.name,
            "code": company.code,
            "phone": company.phone,
            "owner_name": owner_membership.user.full_name if owner_membership else "",
            "owner_email": owner_membership.user.email if owner_membership else "",
            "plan_code": sub.plan_code,
            "plan": plan,
            "status": eff_status,
            "billing_cycle": sub.billing_cycle,
            "is_trial": sub.is_trial,
            "is_read_only": eff_status in (
                CompanySubscription.Status.EXPIRED,
                CompanySubscription.Status.SUSPENDED,
            ),
            "starts_at": sub.starts_at.isoformat(),
            "expires_at": sub.expires_at.isoformat(),
            "grace_days": sub.grace_days,
            "grace_until": grace_until.isoformat(),
            "days_remaining": days_remaining,
            "expiring_soon": expiring_soon,
            "suspended_reason": sub.suspended_reason,
            "notes": sub.notes,
            "active_branches": active_branches,
            "max_branches": plan["max_branches"],
            "active_users": active_users,
            "max_users": plan["max_users"],
            "last_login_at": last_login.isoformat() if last_login else None,
            "pending_requests_count": pending_req_map.get(company.id, 0),
            "created_at": company.created_at.isoformat(),
        }

    @staticmethod
    def _last_login_by_company() -> dict:
        rows = (
            AuditLog.objects.filter(
                action=AuditLog.Action.LOGIN_SUCCESS,
                company_id__isnull=False,
            )
            .values("company_id")
            .annotate(last_login=Max("created_at"))
        )
        return {r["company_id"]: r["last_login"] for r in rows}

    @staticmethod
    def _pending_requests_by_company() -> dict:
        out: dict = {}
        for cid in SubscriptionRequest.objects.filter(
            status=SubscriptionRequest.RequestStatus.PENDING
        ).values_list("company_id", flat=True):
            out[cid] = out.get(cid, 0) + 1
        return out

    @staticmethod
    def list_companies(
        *,
        search: str = "",
        status_filter: str = "",
        plan_filter: str = "",
        expiry_filter: str = "",
    ) -> dict:
        qs = Company.objects.all().order_by("-created_at")
        q = (search or "").strip()
        if q:
            qs = qs.filter(Q(name__icontains=q) | Q(code__icontains=q) | Q(phone__icontains=q))

        last_login_map = PlatformSubscriptionService._last_login_by_company()
        pending_req_map = PlatformSubscriptionService._pending_requests_by_company()

        all_rows = [
            PlatformSubscriptionService._build_company_row(c, last_login_map, pending_req_map)
            for c in qs
        ]

        summary = {
            "total_companies": len(all_rows),
            "active_count": sum(1 for r in all_rows if r["status"] == CompanySubscription.Status.ACTIVE),
            "trial_count": sum(1 for r in all_rows if r["status"] == CompanySubscription.Status.TRIAL),
            "grace_count": sum(1 for r in all_rows if r["status"] == CompanySubscription.Status.GRACE),
            "expired_count": sum(1 for r in all_rows if r["status"] == CompanySubscription.Status.EXPIRED),
            "suspended_count": sum(1 for r in all_rows if r["status"] == CompanySubscription.Status.SUSPENDED),
            "pending_requests_count": SubscriptionRequest.objects.filter(
                status=SubscriptionRequest.RequestStatus.PENDING
            ).count(),
        }

        filtered = all_rows
        sf = (status_filter or "").strip().upper()
        if sf and sf != "ALL":
            filtered = [r for r in filtered if r["status"] == sf]

        pf = (plan_filter or "").strip().upper()
        if pf and pf != "ALL":
            filtered = [r for r in filtered if r["plan_code"] == pf]

        ef = (expiry_filter or "").strip().upper()
        if ef == "EXPIRING_7":
            filtered = [r for r in filtered if 0 <= r["days_remaining"] <= 7]
        elif ef == "EXPIRING_30":
            filtered = [r for r in filtered if 0 <= r["days_remaining"] <= 30]
        elif ef == "EXPIRED":
            filtered = [r for r in filtered if r["days_remaining"] < 0]

        return {
            "summary": summary,
            "companies": filtered,
            "plans": get_live_plans_catalog(),
        }

    @staticmethod
    def get_company_detail(*, company_id) -> dict:
        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")
        last_login_map = PlatformSubscriptionService._last_login_by_company()
        pending_req_map = PlatformSubscriptionService._pending_requests_by_company()
        row = PlatformSubscriptionService._build_company_row(company, last_login_map, pending_req_map)
        audits = SubscriptionAuditEntry.objects.filter(company=company).select_related("actor", "company")[:50]
        reqs = SubscriptionRequest.objects.filter(company=company).select_related("requested_by", "handled_by", "company")[:30]
        return {
            "company": row,
            "audit_entries": [PlatformSubscriptionService._serialize_audit(a) for a in audits],
            "requests": [PlatformSubscriptionService._serialize_request(r) for r in reqs],
        }

    @staticmethod
    @transaction.atomic
    def activate_company(
        *,
        company_id,
        plan_code: str,
        billing_cycle: str = "MONTHLY",
        duration_months: int | None = None,
        amount_received=0,
        currency: str = "IQD",
        payment_method: str = "CASH",
        note: str = "",
        request_id=None,
        actor,
        http_request=None,
    ) -> dict:
        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")

        plan_code = (plan_code or "").strip().upper()
        if plan_code not in PLANS_BY_CODE:
            raise ValidationServiceError(code="INVALID_PLAN", message="الباقة المحددة غير صالحة.")

        cycle = (billing_cycle or "MONTHLY").strip().upper()
        if cycle == CompanySubscription.BillingCycle.MONTHLY:
            months = int(duration_months or 1)
        elif cycle == CompanySubscription.BillingCycle.YEARLY:
            months = int(duration_months or 12)
        else:
            cycle = CompanySubscription.BillingCycle.CUSTOM
            months = int(duration_months or 1)

        if months < 1 or months > 60:
            raise ValidationServiceError(code="INVALID_DURATION", message="المدة يجب أن تكون بين 1 و 60 شهراً.")

        cur = (currency or "IQD").strip().upper()
        if cur not in (Currency.IQD, Currency.USD):
            cur = Currency.IQD

        pm = (payment_method or "CASH").strip().upper()
        valid_pm = {c[0] for c in SubscriptionAuditEntry.PaymentMethod.choices}
        if pm not in valid_pm:
            pm = SubscriptionAuditEntry.PaymentMethod.OTHER

        amt = _parse_decimal(amount_received)
        sub = SubscriptionService.ensure_subscription(company=company)
        old_plan = sub.plan_code
        old_status = sub.status
        old_expires = sub.expires_at
        today = timezone.localdate()

        # Determine action type
        plan_rank = {"BASIC": 1, "PRO": 2, "ENTERPRISE": 3}
        if old_status in (CompanySubscription.Status.TRIAL, CompanySubscription.Status.EXPIRED, CompanySubscription.Status.SUSPENDED):
            action = SubscriptionAuditEntry.Action.ACTIVATE
        elif plan_rank.get(plan_code, 0) > plan_rank.get(old_plan, 0):
            action = SubscriptionAuditEntry.Action.UPGRADE
        else:
            action = SubscriptionAuditEntry.Action.RENEW

        # If renewing an active non-trial subscription before expiry, extend from current expires_at
        base_date = today
        if (
            action == SubscriptionAuditEntry.Action.RENEW
            and old_status == CompanySubscription.Status.ACTIVE
            and not sub.is_trial
            and old_expires > today
        ):
            base_date = old_expires

        days_to_add = 365 if (cycle == CompanySubscription.BillingCycle.YEARLY and months == 12) else (30 * months)
        new_expires = base_date + timedelta(days=days_to_add)

        sub.plan_code = plan_code
        sub.status = CompanySubscription.Status.ACTIVE
        sub.billing_cycle = cycle
        sub.is_trial = False
        sub.starts_at = today if base_date == today else sub.starts_at
        sub.expires_at = new_expires
        sub.suspended_at = None
        sub.suspended_reason = ""
        sub.last_notified_milestone = None
        sub.notes = (note or "").strip()
        sub.activated_by = actor
        sub.save()

        audit_entry = SubscriptionAuditEntry.objects.create(
            company=company,
            subscription=sub,
            action=action,
            actor=actor,
            old_plan=old_plan,
            new_plan=plan_code,
            old_status=old_status,
            new_status=sub.status,
            billing_cycle=cycle,
            duration_months=months,
            old_expires_at=old_expires,
            new_expires_at=new_expires,
            amount_received=amt,
            currency=cur,
            payment_method=pm,
            note=(note or "").strip(),
        )

        # Auto-approve linked request if provided (or any matching pending request)
        if request_id:
            req = SubscriptionRequest.objects.filter(
                id=request_id,
                company=company,
                status=SubscriptionRequest.RequestStatus.PENDING,
            ).first()
            if req:
                req.status = SubscriptionRequest.RequestStatus.APPROVED
                req.handled_by = actor
                req.handled_at = timezone.now()
                req.admin_note = (note or "").strip() or "تم التفعيل يدوياً من لوحة المنصة."
                req.save(update_fields=["status", "handled_by", "handled_at", "admin_note", "updated_at"])

        plan_name_ar = PLANS_BY_CODE[plan_code]["name_ar"]
        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            target_type="CompanySubscription",
            target_id=sub.id,
            metadata={
                "action": action,
                "old_plan": old_plan,
                "new_plan": plan_code,
                "duration_months": months,
                "expires_at": new_expires.isoformat(),
                "amount_received": str(amt),
                "currency": cur,
                "payment_method": pm,
                "note": (note or "").strip(),
            },
            request=http_request,
        )

        Notification.objects.create(
            company=company,
            category=Notification.Category.SUBSCRIPTION,
            severity=Notification.Severity.SUCCESS,
            title="تم تفعيل اشتراكك بنجاح",
            message=f"تم تفعيل {plan_name_ar} حتى تاريخ {new_expires.isoformat()}.",
            target_tab="settings.subscription",
            target_label="الاشتراك والباقات",
            required_permission="subscription.view",
        )

        return {
            "detail": PlatformSubscriptionService.get_company_detail(company_id=company.id),
            "audit_entry": PlatformSubscriptionService._serialize_audit(audit_entry),
        }

    @staticmethod
    @transaction.atomic
    def extend_company(
        *,
        company_id,
        days: int,
        note: str = "",
        actor,
        http_request=None,
    ) -> dict:
        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")

        try:
            d = int(days)
        except (ValueError, TypeError) as exc:
            raise ValidationServiceError(code="INVALID_DAYS", message="عدد الأيام غير صالح.") from exc
        if d < 1 or d > 365:
            raise ValidationServiceError(code="INVALID_DAYS", message="عدد أيام التمديد يجب أن يكون بين 1 و 365 يوماً.")

        sub = SubscriptionService.ensure_subscription(company=company)
        old_status = sub.status
        old_expires = sub.expires_at
        today = timezone.localdate()
        base_date = old_expires if old_expires >= today else today
        new_expires = base_date + timedelta(days=d)

        sub.expires_at = new_expires
        if sub.status in (CompanySubscription.Status.EXPIRED, CompanySubscription.Status.GRACE):
            sub.status = CompanySubscription.Status.TRIAL if sub.is_trial else CompanySubscription.Status.ACTIVE
        sub.last_notified_milestone = None
        sub.activated_by = actor
        sub.save()

        audit_entry = SubscriptionAuditEntry.objects.create(
            company=company,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.EXTEND,
            actor=actor,
            old_plan=sub.plan_code,
            new_plan=sub.plan_code,
            old_status=old_status,
            new_status=sub.status,
            billing_cycle=sub.billing_cycle,
            extended_days=d,
            old_expires_at=old_expires,
            new_expires_at=new_expires,
            note=(note or "").strip(),
        )

        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            target_type="CompanySubscription",
            target_id=sub.id,
            metadata={"action": "EXTEND", "extended_days": d, "new_expires_at": new_expires.isoformat(), "note": (note or "").strip()},
            request=http_request,
        )

        Notification.objects.create(
            company=company,
            category=Notification.Category.SUBSCRIPTION,
            severity=Notification.Severity.INFO,
            title="تم تمديد اشتراك الشركة",
            message=f"تم تمديد اشتراكك بمقدار {d} يوم ليصبح تاريخ الانتهاء {new_expires.isoformat()}.",
            target_tab="settings.subscription",
            target_label="الاشتراك والباقات",
            required_permission="subscription.view",
        )

        return {
            "detail": PlatformSubscriptionService.get_company_detail(company_id=company.id),
            "audit_entry": PlatformSubscriptionService._serialize_audit(audit_entry),
        }

    @staticmethod
    @transaction.atomic
    def suspend_or_reactivate(
        *,
        company_id,
        action: str,
        note: str = "",
        actor,
        http_request=None,
    ) -> dict:
        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")

        act = (action or "").strip().upper()
        if act not in ("SUSPEND", "REACTIVATE"):
            raise ValidationServiceError(code="INVALID_ACTION", message="الإجراء يجب أن يكون إيقافاً أو إعادة تفعيل.")

        sub = SubscriptionService.ensure_subscription(company=company)
        old_status = sub.status

        if act == "SUSPEND":
            sub.status = CompanySubscription.Status.SUSPENDED
            sub.suspended_at = timezone.now()
            sub.suspended_reason = (note or "").strip() or "تم إيقاف الاشتراك من قبل إدارة المنصة."
            audit_action = SubscriptionAuditEntry.Action.SUSPEND
            notif_title = "تم إيقاف اشتراك الشركة مؤقتاً"
            notif_msg = sub.suspended_reason
            notif_sev = Notification.Severity.DANGER
        else:
            sub.suspended_at = None
            sub.suspended_reason = ""
            # Restore effective status based on expiry
            today = timezone.localdate()
            if sub.expires_at >= today:
                sub.status = CompanySubscription.Status.TRIAL if sub.is_trial else CompanySubscription.Status.ACTIVE
            elif today <= sub.expires_at + timedelta(days=sub.grace_days):
                sub.status = CompanySubscription.Status.GRACE
            else:
                sub.status = CompanySubscription.Status.EXPIRED
            audit_action = SubscriptionAuditEntry.Action.REACTIVATE
            notif_title = "تمت إعادة تفعيل اشتراك الشركة"
            notif_msg = f"تمت إعادة تفعيل الاشتراك بنجاح (تاريخ الانتهاء: {sub.expires_at.isoformat()})."
            notif_sev = Notification.Severity.SUCCESS

        sub.activated_by = actor
        sub.save()

        audit_entry = SubscriptionAuditEntry.objects.create(
            company=company,
            subscription=sub,
            action=audit_action,
            actor=actor,
            old_plan=sub.plan_code,
            new_plan=sub.plan_code,
            old_status=old_status,
            new_status=sub.status,
            billing_cycle=sub.billing_cycle,
            old_expires_at=sub.expires_at,
            new_expires_at=sub.expires_at,
            note=(note or "").strip(),
        )

        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            target_type="CompanySubscription",
            target_id=sub.id,
            metadata={"action": act, "new_status": sub.status, "note": (note or "").strip()},
            request=http_request,
        )

        Notification.objects.create(
            company=company,
            category=Notification.Category.SUBSCRIPTION,
            severity=notif_sev,
            title=notif_title,
            message=notif_msg[:490],
            target_tab="settings.subscription",
            target_label="الاشتراك والباقات",
            required_permission="subscription.view",
        )

        return {
            "detail": PlatformSubscriptionService.get_company_detail(company_id=company.id),
            "audit_entry": PlatformSubscriptionService._serialize_audit(audit_entry),
        }

    @staticmethod
    def list_requests(*, status_filter: str = "") -> dict:
        qs = SubscriptionRequest.objects.select_related("company", "requested_by", "handled_by").order_by("-created_at")
        sf = (status_filter or "").strip().upper()
        if sf and sf != "ALL":
            qs = qs.filter(status=sf)
        pending_count = SubscriptionRequest.objects.filter(
            status=SubscriptionRequest.RequestStatus.PENDING
        ).count()
        return {
            "pending_count": pending_count,
            "requests": [PlatformSubscriptionService._serialize_request(r) for r in qs[:100]],
        }

    @staticmethod
    @transaction.atomic
    def reject_request(*, request_id, admin_note: str = "", actor) -> dict:
        req = SubscriptionRequest.objects.select_related("company", "requested_by").filter(id=request_id).first()
        if req is None:
            raise NotFoundServiceError(code="REQUEST_NOT_FOUND", message="الطلب غير موجود.")
        if req.status != SubscriptionRequest.RequestStatus.PENDING:
            raise ValidationServiceError(code="REQUEST_ALREADY_HANDLED", message="تمت معالجة هذا الطلب مسبقاً.")

        req.status = SubscriptionRequest.RequestStatus.REJECTED
        req.handled_by = actor
        req.handled_at = timezone.now()
        req.admin_note = (admin_note or "").strip()
        req.save(update_fields=["status", "handled_by", "handled_at", "admin_note", "updated_at"])

        Notification.objects.create(
            company=req.company,
            category=Notification.Category.SUBSCRIPTION,
            severity=Notification.Severity.WARNING,
            title="تحديث على طلب ترقية/تجديد الاشتراك",
            message=req.admin_note or "تعذّر قبول طلب الاشتراك حالياً. يرجى التواصل مع إدارة المنصة.",
            target_tab="settings.subscription",
            target_label="الاشتراك والباقات",
            required_permission="subscription.view",
        )
        return PlatformSubscriptionService._serialize_request(req)

    @staticmethod
    def list_audit_entries(*, limit: int = 100) -> list[dict]:
        qs = SubscriptionAuditEntry.objects.select_related("company", "actor").order_by("-created_at")[:limit]
        return [PlatformSubscriptionService._serialize_audit(a) for a in qs]

    @staticmethod
    def get_dashboard() -> dict:
        comp_data = PlatformSubscriptionService.list_companies()
        summary = comp_data["summary"]
        companies = comp_data["companies"]

        monthly_revenue_iqd = Decimal("0.00")
        yearly_revenue_iqd = Decimal("0.00")
        for r in companies:
            if r["status"] == CompanySubscription.Status.ACTIVE:
                plan = r["plan"]
                if r["billing_cycle"] == CompanySubscription.BillingCycle.YEARLY:
                    yearly_revenue_iqd += Decimal(str(plan.get("yearly_price_iqd") or "0"))
                else:
                    monthly_revenue_iqd += Decimal(str(plan.get("price_iqd") or "0"))

        collected_total_iqd = Decimal("0.00")
        for entry in SubscriptionAuditEntry.objects.filter(currency=Currency.IQD).only("amount_received"):
            collected_total_iqd += entry.amount_received or Decimal("0.00")

        expiring_soon = [
            r for r in companies if 0 <= r["days_remaining"] <= 14 or r["status"] == CompanySubscription.Status.GRACE
        ]
        expiring_soon.sort(key=lambda x: x["days_remaining"])

        recent_audits = PlatformSubscriptionService.list_audit_entries(limit=12)
        pending_reqs = PlatformSubscriptionService.list_requests(status_filter="PENDING")

        return {
            "summary": {
                **summary,
                "monthly_recurring_iqd": f"{monthly_revenue_iqd:.2f}",
                "yearly_recurring_iqd": f"{yearly_revenue_iqd:.2f}",
                "collected_total_iqd": f"{collected_total_iqd:.2f}",
            },
            "expiring_soon": expiring_soon[:15],
            "pending_requests": pending_reqs["requests"][:10],
            "recent_audits": recent_audits,
        }

    @staticmethod
    def list_plans() -> list[dict]:
        return get_live_plans_catalog()

    @staticmethod
    @transaction.atomic
    def update_plan(*, plan_code: str, payload: dict, actor) -> dict:
        get_live_plans_catalog()  # ensure seeded
        code = (plan_code or "").strip().upper()
        plan = PlatformPlan.objects.filter(code=code).first()
        if plan is None:
            raise NotFoundServiceError(code="PLAN_NOT_FOUND", message="الباقة غير موجودة.")

        for field in ("name_ar", "name_en", "name_ckb", "subtitle_ar", "subtitle_en", "subtitle_ckb"):
            if field in payload and payload[field] is not None:
                setattr(plan, field, str(payload[field]).strip())

        if "monthly_price_iqd" in payload or "price_iqd" in payload:
            raw_m = payload.get("monthly_price_iqd", payload.get("price_iqd"))
            plan.monthly_price_iqd = _parse_decimal(raw_m)
        if "yearly_price_iqd" in payload:
            plan.yearly_price_iqd = _parse_decimal(payload["yearly_price_iqd"])

        if "max_branches" in payload:
            mb = int(payload["max_branches"])
            if mb < 1 or mb > 1000:
                raise ValidationServiceError(code="INVALID_LIMIT", message="حد الفروع غير صالح.")
            plan.max_branches = mb
        if "max_users" in payload:
            mu = int(payload["max_users"])
            if mu < 1 or mu > 10000:
                raise ValidationServiceError(code="INVALID_LIMIT", message="حد المستخدمين غير صالح.")
            plan.max_users = mu

        if "ai_included" in payload:
            plan.ai_included = bool(payload["ai_included"])
        if "ai_level" in payload:
            lvl = str(payload["ai_level"]).strip().upper()
            if lvl in ("NONE", "STANDARD", "ADVANCED"):
                plan.ai_level = lvl
                plan.ai_included = lvl != "NONE"

        for fkey in ("features_ar", "features_en", "features_ckb"):
            if fkey in payload and isinstance(payload[fkey], list):
                setattr(plan, fkey, [str(x).strip() for x in payload[fkey] if str(x).strip()])

        plan.save()
        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=None,
            target_type="PlatformPlan",
            target_id=plan.id,
            metadata={
                "event": "PLATFORM_PLAN_UPDATED",
                "code": plan.code,
                "monthly_price_iqd": str(plan.monthly_price_iqd),
                "yearly_price_iqd": str(plan.yearly_price_iqd),
                "max_branches": plan.max_branches,
                "max_users": plan.max_users,
                "ai_level": plan.ai_level,
            },
        )
        return get_live_plan_by_code(plan.code)

    @staticmethod
    def ensure_platform_settings() -> PlatformSettings:
        obj, _created = PlatformSettings.objects.get_or_create(
            singleton_key="default",
            defaults={
                "platform_name": "LEDAR | ليدار",
                "contact_phone": "+964 770 000 0000",
                "contact_email": "sales@ledar.iq",
                "whatsapp_number": "+9647700000000",
                "manual_payment_instructions": {
                    "zaincash": "زين كاش: 0780 000 0000",
                    "mastercard": "ماستر كارد / كي كارد: متاح عند التواصل",
                    "bank_transfer": "تحويل بنكي: متاح للشركات",
                    "cash": "دفع نقدي مباشر عبر مندوب المبيعات",
                },
                "trial_days": 14,
                "grace_days": 7,
                "expiry_alert_days": [7, 3, 1],
                "enabled_languages": ["ar", "en", "ckb"],
                "landing_content": {},
            },
        )
        return obj

    @staticmethod
    def serialize_platform_settings(obj: PlatformSettings) -> dict:
        return {
            "platform_name": obj.platform_name,
            "contact_phone": obj.contact_phone,
            "contact_email": obj.contact_email,
            "whatsapp_number": obj.whatsapp_number,
            "manual_payment_instructions": obj.manual_payment_instructions or {},
            "trial_days": obj.trial_days,
            "grace_days": obj.grace_days,
            "expiry_alert_days": obj.expiry_alert_days or [7, 3, 1],
            "enabled_languages": obj.enabled_languages or ["ar", "en", "ckb"],
            "landing_content": obj.landing_content or {},
            "system_health": {
                "app_version": getattr(settings, "APP_VERSION", ""),
                "build_date": getattr(settings, "BUILD_DATE", ""),
                "total_companies": Company.objects.count(),
                "total_users": User.objects.count(),
                "total_backups": CompanyBackup.objects.count(),
                "status": "HEALTHY",
            },
        }

    @staticmethod
    def get_settings() -> dict:
        return PlatformSubscriptionService.serialize_platform_settings(
            PlatformSubscriptionService.ensure_platform_settings()
        )

    @staticmethod
    @transaction.atomic
    def update_settings(*, payload: dict, actor) -> dict:
        obj = PlatformSubscriptionService.ensure_platform_settings()
        for field in ("platform_name", "contact_phone", "contact_email", "whatsapp_number"):
            if field in payload and payload[field] is not None:
                setattr(obj, field, str(payload[field]).strip())

        if "trial_days" in payload:
            td = int(payload["trial_days"])
            if td < 1 or td > 90:
                raise ValidationServiceError(code="INVALID_TRIAL_DAYS", message="مدة التجربة يجب أن تكون بين 1 و 90 يوماً.")
            obj.trial_days = td
        if "grace_days" in payload:
            gd = int(payload["grace_days"])
            if gd < 0 or gd > 60:
                raise ValidationServiceError(code="INVALID_GRACE_DAYS", message="فترة السماح يجب أن تكون بين 0 و 60 يوماً.")
            obj.grace_days = gd
        if "manual_payment_instructions" in payload and isinstance(payload["manual_payment_instructions"], dict):
            obj.manual_payment_instructions = payload["manual_payment_instructions"]
        if "expiry_alert_days" in payload and isinstance(payload["expiry_alert_days"], list):
            obj.expiry_alert_days = sorted({int(x) for x in payload["expiry_alert_days"] if int(x) > 0}, reverse=True)
        if "enabled_languages" in payload and isinstance(payload["enabled_languages"], list):
            valid_langs = [x for x in payload["enabled_languages"] if x in ("ar", "en", "ckb")]
            if valid_langs:
                obj.enabled_languages = valid_langs
        if "landing_content" in payload and isinstance(payload["landing_content"], dict):
            obj.landing_content = payload["landing_content"]

        obj.save()
        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=None,
            target_type="PlatformSettings",
            target_id=obj.id,
            metadata={"event": "PLATFORM_SETTINGS_UPDATED", "platform_name": obj.platform_name},
        )
        return PlatformSubscriptionService.serialize_platform_settings(obj)

    @staticmethod
    def get_public_landing_config() -> dict:
        obj = PlatformSubscriptionService.ensure_platform_settings()
        return {
            "platform_name": obj.platform_name,
            "contact_phone": obj.contact_phone,
            "contact_email": obj.contact_email,
            "whatsapp_number": obj.whatsapp_number,
            "trial_days": obj.trial_days,
            "grace_days": obj.grace_days,
            "enabled_languages": obj.enabled_languages or ["ar", "en", "ckb"],
            "landing_content": obj.landing_content or {},
            "plans": get_live_plans_catalog(),
        }

    @staticmethod
    def list_platform_admins() -> list[dict]:
        qs = User.objects.filter(is_superuser=True).order_by("-created_at")
        return [
            {
                "id": str(u.id),
                "email": u.email,
                "full_name": u.full_name,
                "is_active": u.is_active,
                "last_login": u.last_login.isoformat() if u.last_login else None,
                "created_at": u.created_at.isoformat(),
            }
            for u in qs
        ]

    @staticmethod
    @transaction.atomic
    def create_platform_admin(*, email: str, full_name: str, password: str, actor) -> dict:
        clean_email = (email or "").strip().lower()
        clean_name = (full_name or "").strip()
        if not clean_email or "@" not in clean_email:
            raise ValidationServiceError(code="INVALID_EMAIL", message="البريد الإلكتروني غير صالح.")
        if not clean_name:
            raise ValidationServiceError(code="INVALID_NAME", message="الاسم الكامل مطلوب.")
        if User.objects.filter(email=clean_email).exists():
            raise ValidationServiceError(code="EMAIL_EXISTS", message="هذا البريد مستخدم مسبقاً.")
        try:
            validate_password(password)
        except DjangoValidationError as exc:
            raise ValidationServiceError(code="WEAK_PASSWORD", message=" ".join(exc.messages)) from exc

        u = User.objects.create_superuser(email=clean_email, password=password, full_name=clean_name)
        AuditService.log(
            action=AuditLog.Action.USER_CREATED,
            actor=actor,
            company=None,
            target_type="PlatformAdmin",
            target_id=u.id,
            metadata={"email": u.email, "full_name": u.full_name},
        )
        return {
            "id": str(u.id),
            "email": u.email,
            "full_name": u.full_name,
            "is_active": u.is_active,
            "last_login": None,
            "created_at": u.created_at.isoformat(),
        }

    @staticmethod
    @transaction.atomic
    def update_platform_admin(*, user_id, is_active: bool | None = None, full_name: str | None = None, actor) -> dict:
        u = User.objects.filter(id=user_id, is_superuser=True).first()
        if u is None:
            raise NotFoundServiceError(code="ADMIN_NOT_FOUND", message="حساب مالك المنصة غير موجود.")
        if is_active is False and str(u.id) == str(actor.id):
            raise ValidationServiceError(code="CANNOT_DISABLE_SELF", message="لا يمكنك تعطيل حسابك الشخصي الحالي.")
        if is_active is not None:
            u.is_active = bool(is_active)
        if full_name is not None and full_name.strip():
            u.full_name = full_name.strip()
        u.save(update_fields=["is_active", "full_name", "updated_at"])
        return {
            "id": str(u.id),
            "email": u.email,
            "full_name": u.full_name,
            "is_active": u.is_active,
            "last_login": u.last_login.isoformat() if u.last_login else None,
            "created_at": u.created_at.isoformat(),
        }

    @staticmethod
    def get_reports() -> dict:
        entries = SubscriptionAuditEntry.objects.select_related("company").order_by("created_at")
        rev_by_month: dict[str, dict] = {}
        rev_by_plan: dict[str, dict] = {}

        for e in entries:
            mkey = e.created_at.strftime("%Y-%m")
            if mkey not in rev_by_month:
                rev_by_month[mkey] = {"month": mkey, "revenue_iqd": Decimal("0.00"), "activations": 0}
            if e.action in (
                SubscriptionAuditEntry.Action.ACTIVATE,
                SubscriptionAuditEntry.Action.UPGRADE,
                SubscriptionAuditEntry.Action.RENEW,
            ):
                rev_by_month[mkey]["activations"] += 1
                if e.currency == Currency.IQD:
                    rev_by_month[mkey]["revenue_iqd"] += e.amount_received or Decimal("0.00")

                pcode = e.new_plan or "PRO"
                if pcode not in rev_by_plan:
                    pinfo = get_live_plan_by_code(pcode)
                    rev_by_plan[pcode] = {
                        "plan_code": pcode,
                        "plan_name_ar": pinfo["name_ar"],
                        "revenue_iqd": Decimal("0.00"),
                        "count": 0,
                    }
                rev_by_plan[pcode]["count"] += 1
                if e.currency == Currency.IQD:
                    rev_by_plan[pcode]["revenue_iqd"] += e.amount_received or Decimal("0.00")

        companies_data = PlatformSubscriptionService.list_companies()["companies"]
        new_by_month: dict[str, int] = {}
        expired_count = 0
        for c in companies_data:
            mk = c["created_at"][:7]
            new_by_month[mk] = new_by_month.get(mk, 0) + 1
            if c["status"] in (CompanySubscription.Status.EXPIRED, CompanySubscription.Status.SUSPENDED):
                expired_count += 1

        return {
            "revenue_by_month": [
                {
                    "month": k,
                    "revenue_iqd": f"{v['revenue_iqd']:.2f}",
                    "activations": v["activations"],
                    "new_companies": new_by_month.get(k, 0),
                }
                for k, v in sorted(rev_by_month.items())
            ],
            "revenue_by_plan": [
                {
                    "plan_code": v["plan_code"],
                    "plan_name_ar": v["plan_name_ar"],
                    "revenue_iqd": f"{v['revenue_iqd']:.2f}",
                    "count": v["count"],
                }
                for v in rev_by_plan.values()
            ],
            "totals": {
                "total_companies": len(companies_data),
                "expired_or_suspended": expired_count,
                "total_revenue_iqd": f"{sum((v['revenue_iqd'] for v in rev_by_month.values()), Decimal('0.00')):.2f}",
            },
        }
