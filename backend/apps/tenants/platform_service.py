from datetime import timedelta
from decimal import Decimal, InvalidOperation
from django.db import transaction
from django.db.models import Max, Q
from django.utils import timezone
from apps.audit.models import AuditLog, Notification
from apps.audit.services import AuditService
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.tenants.models import (
    Branch,
    Company,
    CompanyMembership,
    CompanySubscription,
    Currency,
    SubscriptionAuditEntry,
    SubscriptionRequest,
)
from apps.tenants.subscription_backup import PLANS_BY_CODE, PLANS_CATALOG, SubscriptionService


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
            "plans": PLANS_CATALOG,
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
