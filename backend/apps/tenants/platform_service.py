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
    PlatformContactMessage,
    PlatformNotification,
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


def _extract_ip(http_request) -> str:
    if http_request is None:
        return "127.0.0.1"
    for hdr in ("HTTP_CF_CONNECTING_IP", "HTTP_X_REAL_IP", "HTTP_X_FORWARDED_FOR", "REMOTE_ADDR"):
        val = http_request.META.get(hdr)
        if val:
            ip = str(val).split(",")[0].strip()[:60]
            if ip:
                return ip
    return "127.0.0.1"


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
        plan_new = get_live_plan_by_code(entry.new_plan) if entry.new_plan else None
        plan_old = get_live_plan_by_code(entry.old_plan) if entry.old_plan else None
        cname = entry.company.name if entry.company else (entry.company_name_snapshot or "—")
        ccode = entry.company.code if entry.company else ""
        return {
            "id": str(entry.id),
            "company_id": str(entry.company_id) if entry.company_id else None,
            "company_name": cname,
            "company_code": ccode,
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
            "ip_address": entry.ip_address or "",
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
            "is_active": company.is_active,
            "is_deleted": not company.is_active,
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
        sf = (status_filter or "").strip().upper()
        q = (search or "").strip()

        active_qs = Company.objects.filter(is_active=True).order_by("-created_at")
        deleted_qs = Company.objects.filter(is_active=False).order_by("-updated_at")
        deleted_count = deleted_qs.count()

        last_login_map = PlatformSubscriptionService._last_login_by_company()
        pending_req_map = PlatformSubscriptionService._pending_requests_by_company()

        # Summary ALWAYS excludes soft-deleted companies
        active_rows = [
            PlatformSubscriptionService._build_company_row(c, last_login_map, pending_req_map)
            for c in active_qs
        ]

        summary = {
            "total_companies": len(active_rows),
            "active_count": sum(1 for r in active_rows if r["status"] == CompanySubscription.Status.ACTIVE),
            "trial_count": sum(1 for r in active_rows if r["status"] == CompanySubscription.Status.TRIAL),
            "grace_count": sum(1 for r in active_rows if r["status"] == CompanySubscription.Status.GRACE),
            "expired_count": sum(1 for r in active_rows if r["status"] == CompanySubscription.Status.EXPIRED),
            "suspended_count": sum(1 for r in active_rows if r["status"] == CompanySubscription.Status.SUSPENDED),
            "deleted_count": deleted_count,
            "pending_requests_count": SubscriptionRequest.objects.filter(
                status=SubscriptionRequest.RequestStatus.PENDING
            ).count(),
            "pending_contacts_count": PlatformContactMessage.objects.filter(
                status=PlatformContactMessage.Status.PENDING
            ).count(),
        }

        if sf == "DELETED":
            base_qs = deleted_qs
            if q:
                base_qs = base_qs.filter(Q(name__icontains=q) | Q(code__icontains=q) | Q(phone__icontains=q))
            filtered = [
                PlatformSubscriptionService._build_company_row(c, last_login_map, pending_req_map)
                for c in base_qs
            ]
        else:
            filtered = active_rows
            if q:
                ql = q.lower()
                filtered = [
                    r
                    for r in filtered
                    if ql in (r["name"] or "").lower()
                    or ql in (r["code"] or "").lower()
                    or ql in (r["phone"] or "").lower()
                    or ql in (r["owner_name"] or "").lower()
                    or ql in (r["owner_email"] or "").lower()
                ]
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
        live_plans = {p["code"]: p for p in get_live_plans_catalog()}
        if plan_code not in live_plans and plan_code not in PLANS_BY_CODE:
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

        # Renewals / activations on an existing active subscription ALWAYS extend from current expires_at (never shorten!)
        days_to_add = 365 if (cycle == CompanySubscription.BillingCycle.YEARLY and months == 12) else (30 * months)
        if old_expires and old_expires > today and not sub.is_trial:
            base_date = old_expires
        else:
            base_date = today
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
            company_name_snapshot=company.name,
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
            ip_address=_extract_ip(http_request),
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

        plan_name_ar = get_live_plan_by_code(plan_code)["name_ar"]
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

        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.PAYMENT_ACTIVATION,
            severity=PlatformNotification.Severity.SUCCESS,
            title="تم تفعيل اشتراك / تسجيل دفعة",
            message=f"شركة «{company.name}» — {plan_name_ar} ({amt:,.0f} {cur}) حتى {new_expires.isoformat()}.",
            target_section="audit",
            company=company,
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
            company_name_snapshot=company.name,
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
            ip_address=_extract_ip(http_request),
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
            company_name_snapshot=company.name,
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
            ip_address=_extract_ip(http_request),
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

        if act == "SUSPEND":
            PlatformSubscriptionService.notify_platform(
                category=PlatformNotification.Category.SUBSCRIPTION_CANCELLED,
                severity=PlatformNotification.Severity.WARNING,
                title=f"إيقاف / إلغاء اشتراك — {company.name}",
                message=sub.suspended_reason[:240],
                target_section="subscriptions",
                company=company,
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
    def reject_request(*, request_id, admin_note: str = "", actor, http_request=None) -> dict:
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

        SubscriptionAuditEntry.objects.create(
            company=req.company,
            company_name_snapshot=req.company.name,
            action=SubscriptionAuditEntry.Action.REQUEST_REJECTED,
            actor=actor,
            old_plan=req.current_plan,
            new_plan=req.requested_plan,
            ip_address=_extract_ip(http_request),
            note=req.admin_note or "رفض طلب الترقية/التجديد",
        )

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
    @transaction.atomic
    def delete_request(*, request_id) -> None:
        req = SubscriptionRequest.objects.filter(id=request_id).first()
        if req is None:
            raise NotFoundServiceError(code="REQUEST_NOT_FOUND", message="الطلب غير موجود.")
        req.delete()

    @staticmethod
    @transaction.atomic
    def archive_finished_requests() -> int:
        deleted, _ = SubscriptionRequest.objects.filter(
            status__in=[SubscriptionRequest.RequestStatus.APPROVED, SubscriptionRequest.RequestStatus.REJECTED]
        ).delete()
        return int(deleted)

    @staticmethod
    @transaction.atomic
    def create_customer(
        *,
        company_name: str,
        owner_name: str,
        email: str,
        password: str,
        phone: str = "",
        plan_code: str = "PRO",
        billing_cycle: str = "MONTHLY",
        duration_months: int = 1,
        amount_received=0,
        currency: str = "IQD",
        payment_method: str = "CASH",
        note: str = "",
        actor,
        http_request=None,
    ) -> dict:
        import secrets
        from apps.accounting.models import Account
        from apps.accounting.services import ChartOfAccountsService
        from apps.accounts.role_service import RoleService
        from apps.inventory.models import Warehouse
        from apps.tenants.models import CompanyRole
        from apps.treasury.models import CashBankAccount

        clean_company = (company_name or "").strip()
        clean_owner = (owner_name or "").strip()
        clean_email = (email or "").strip().lower()
        clean_phone = (phone or "").strip()
        if not clean_company or len(clean_company) < 2:
            raise ValidationServiceError(code="INVALID_COMPANY", message="يرجى إدخال اسم الشركة.")
        if not clean_owner or len(clean_owner) < 2:
            raise ValidationServiceError(code="INVALID_NAME", message="يرجى إدخال اسم العميل الكامل.")
        if not clean_email or "@" not in clean_email:
            raise ValidationServiceError(code="INVALID_EMAIL", message="يرجى إدخال بريد إلكتروني صحيح.")
        if User.objects.filter(email=clean_email).exists():
            raise ValidationServiceError(code="EMAIL_EXISTS", message="هذا البريد الإلكتروني مسجل مسبقاً.")
        try:
            validate_password(password)
        except DjangoValidationError as exc:
            raise ValidationServiceError(code="WEAK_PASSWORD", message=" ".join(exc.messages)) from exc

        code = f"CO-{secrets.token_hex(3).upper()}"
        while Company.objects.filter(code=code).exists():
            code = f"CO-{secrets.token_hex(3).upper()}"

        company = Company.objects.create(name=clean_company, code=code, phone=clean_phone, default_language="ar")
        branch = Branch.objects.create(company=company, name="الفرع الرئيسي", code="MAIN", is_active=True)
        owner_user = User.objects.create_user(
            email=clean_email,
            password=password,
            full_name=clean_owner,
            preferred_language="ar",
            is_active=True,
        )
        RoleService.ensure_default_roles(company=company)
        owner_role = CompanyRole.objects.filter(company=company, code="OWNER").first()
        CompanyMembership.objects.create(
            company=company,
            user=owner_user,
            role=CompanyMembership.Role.OWNER,
            custom_role=owner_role,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
            assigned_branch=branch,
            is_active=True,
        )
        ChartOfAccountsService.ensure_default_chart(company=company, actor=owner_user)
        Warehouse.objects.create(company=company, branch=branch, name="المخزن الرئيسي", code="WH-MAIN", is_active=True)
        cash_gl = Account.objects.for_company(company).filter(code="1101").first()
        if cash_gl:
            CashBankAccount.objects.create(
                company=company,
                branch=branch,
                name="الصندوق الرئيسي — دينار",
                code="CASH-IQD",
                kind=CashBankAccount.AccountKind.CASHBOX,
                currency="IQD",
                gl_account=cash_gl,
                is_default=True,
                is_active=True,
            )

        ps = PlatformSubscriptionService.ensure_platform_settings()
        today = timezone.localdate()
        cycle = (billing_cycle or "MONTHLY").strip().upper()
        pcode = (plan_code or "PRO").strip().upper()
        amt = _parse_decimal(amount_received)
        pm = (payment_method or "CASH").strip().upper()
        cur = (currency or "IQD").strip().upper()

        if cycle == "TRIAL":
            is_trial = True
            status_val = CompanySubscription.Status.TRIAL
            months = 0
            expires_at = today + timedelta(days=int(ps.trial_days or 14))
        else:
            is_trial = False
            status_val = CompanySubscription.Status.ACTIVE
            months = 12 if cycle == "YEARLY" else max(1, int(duration_months or 1))
            days_add = 365 if (cycle == "YEARLY" and months == 12) else (30 * months)
            expires_at = today + timedelta(days=days_add)

        sub = CompanySubscription.objects.create(
            company=company,
            plan_code=pcode,
            status=status_val,
            billing_cycle=cycle if cycle in ("TRIAL", "MONTHLY", "YEARLY", "CUSTOM") else "MONTHLY",
            is_trial=is_trial,
            starts_at=today,
            expires_at=expires_at,
            grace_days=int(ps.grace_days or 7),
            notes=(note or "").strip(),
            activated_by=actor,
        )

        SubscriptionAuditEntry.objects.create(
            company=company,
            company_name_snapshot=company.name,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.CUSTOMER_CREATED,
            actor=actor,
            new_plan=pcode,
            new_status=status_val,
            billing_cycle=sub.billing_cycle,
            duration_months=months,
            new_expires_at=expires_at,
            amount_received=amt,
            currency=cur if cur in (Currency.IQD, Currency.USD) else Currency.IQD,
            payment_method=pm,
            ip_address=_extract_ip(http_request),
            note=(note or "").strip() or f"إضافة عميل جديد ({clean_owner})",
        )
        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.PAYMENT_ACTIVATION if amt > 0 else PlatformNotification.Category.NEW_COMPANY,
            severity=PlatformNotification.Severity.SUCCESS if amt > 0 else PlatformNotification.Severity.INFO,
            title="تسجيل شركة جديدة" + (" وتحصيل دفعة" if amt > 0 else ""),
            message=f"شركة «{company.name}» ({clean_owner}) — الباقة {pcode}" + (f" • {amt:,.0f} {cur}" if amt > 0 else ""),
            target_section="customers",
            company=company,
        )
        return PlatformSubscriptionService.get_company_detail(company_id=company.id)

    @staticmethod
    @transaction.atomic
    def update_customer(
        *,
        company_id,
        company_name: str | None = None,
        owner_name: str | None = None,
        phone: str | None = None,
        owner_email: str | None = None,
        actor,
        http_request=None,
    ) -> dict:
        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")

        if company_name is not None and company_name.strip():
            company.name = company_name.strip()
        if phone is not None:
            company.phone = phone.strip()
        company.save(update_fields=["name", "phone", "updated_at"])

        owner_m = (
            CompanyMembership.objects.select_related("user")
            .filter(company=company, role=CompanyMembership.Role.OWNER, is_active=True)
            .first()
        )
        if owner_m:
            u = owner_m.user
            changed = False
            if owner_name is not None and owner_name.strip():
                u.full_name = owner_name.strip()
                changed = True
            if owner_email is not None and owner_email.strip().lower() != u.email:
                ne = owner_email.strip().lower()
                if User.objects.filter(email=ne).exclude(id=u.id).exists():
                    raise ValidationServiceError(code="EMAIL_EXISTS", message="هذا البريد الإلكتروني مستخدم لحساب آخر.")
                u.email = ne
                changed = True
            if changed:
                u.save(update_fields=["full_name", "email", "updated_at"])

        sub = CompanySubscription.objects.filter(company=company).first()
        SubscriptionAuditEntry.objects.create(
            company=company,
            company_name_snapshot=company.name,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.CUSTOMER_UPDATED,
            actor=actor,
            new_plan=sub.plan_code if sub else "",
            ip_address=_extract_ip(http_request),
            note=f"تحديث بيانات العميل / الشركة ({company.name})",
        )
        return PlatformSubscriptionService.get_company_detail(company_id=company.id)

    @staticmethod
    @transaction.atomic
    def delete_customer(*, company_id, confirm_code: str = "", actor, http_request=None) -> dict:
        from apps.accounting.models import JournalEntry
        from apps.inventory.models import Product
        from apps.sales.models import SalesInvoice

        company = Company.objects.filter(id=company_id).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة غير موجودة.")

        has_data = (
            SalesInvoice.objects.filter(company=company).exists()
            or JournalEntry.objects.filter(company=company).exists()
            or Product.objects.filter(company=company).exists()
        )
        if has_data and (confirm_code or "").strip().upper() != company.code.upper():
            raise ValidationServiceError(
                code="CONFIRM_CODE_REQUIRED",
                message=f"هذه الشركة تحتوي على بيانات تشغيلية (فواتير/قيود/منتجات). للتأكيد الصريح اكتب رمز الشركة: {company.code}",
            )

        cname = company.name
        ccode = company.code
        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot=f"{cname} ({ccode})",
            action=SubscriptionAuditEntry.Action.CUSTOMER_DELETED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"حذف شركة العميل نهائياً ({cname} — {ccode})",
        )
        # Soft-deactivate if protected foreign keys prevent hard cascade
        try:
            company.delete()
        except Exception:
            company.is_active = False
            company.name = f"[محذوفة] {company.name}"
            company.save(update_fields=["is_active", "name", "updated_at"])
            sub = CompanySubscription.objects.filter(company=company).first()
            if sub:
                sub.status = CompanySubscription.Status.SUSPENDED
                sub.suspended_reason = "تم حذف/أرشفة حساب الشركة من لوحة مالك المنصة."
                sub.save(update_fields=["status", "suspended_reason", "updated_at"])
        return {"deleted": True, "company_code": ccode}

    @staticmethod
    @transaction.atomic
    def restore_customer(*, company_id, actor, http_request=None) -> dict:
        company = Company.objects.filter(id=company_id, is_active=False).first()
        if company is None:
            raise NotFoundServiceError(code="COMPANY_NOT_FOUND", message="الشركة المحذوفة غير موجودة.")

        clean_name = company.name
        while clean_name.startswith("[محذوفة] "):
            clean_name = clean_name[len("[محذوفة] ") :].strip()
        company.name = clean_name or company.code
        company.is_active = True
        company.save(update_fields=["name", "is_active", "updated_at"])

        sub = CompanySubscription.objects.filter(company=company).first()
        if sub:
            today = timezone.localdate()
            sub.suspended_at = None
            sub.suspended_reason = ""
            if sub.expires_at >= today:
                sub.status = CompanySubscription.Status.TRIAL if sub.is_trial else CompanySubscription.Status.ACTIVE
            elif today <= sub.expires_at + timedelta(days=sub.grace_days):
                sub.status = CompanySubscription.Status.GRACE
            else:
                sub.status = CompanySubscription.Status.EXPIRED
            sub.save(update_fields=["status", "suspended_at", "suspended_reason", "updated_at"])

        SubscriptionAuditEntry.objects.create(
            company=company,
            company_name_snapshot=company.name,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.CUSTOMER_RESTORED,
            actor=actor,
            new_plan=sub.plan_code if sub else "",
            new_status=sub.status if sub else "",
            ip_address=_extract_ip(http_request),
            note=f"استرجاع شركة العميل ({company.name} — {company.code})",
        )
        return PlatformSubscriptionService.get_company_detail(company_id=company.id)

    @staticmethod
    def _serialize_contact(msg: PlatformContactMessage) -> dict:
        return {
            "id": str(msg.id),
            "name": msg.name,
            "company_name": msg.company_name,
            "email": msg.email,
            "phone": msg.phone,
            "subject": msg.subject,
            "message": msg.message,
            "status": msg.status,
            "replied_at": msg.replied_at.isoformat() if msg.replied_at else None,
            "reply_channel": msg.reply_channel or "",
            "reply_subject": msg.reply_subject or "",
            "reply_body": msg.reply_body or "",
            "completed_at": msg.completed_at.isoformat() if msg.completed_at else None,
            "rating": msg.rating,
            "rating_comment": msg.rating_comment or "",
            "rated_at": msg.rated_at.isoformat() if msg.rated_at else None,
            "handled_by_email": msg.handled_by.email if msg.handled_by else None,
            "handled_at": msg.handled_at.isoformat() if msg.handled_at else None,
            "admin_note": msg.admin_note,
            "ip_address": msg.ip_address,
            "created_at": msg.created_at.isoformat(),
        }

    @staticmethod
    @transaction.atomic
    def create_public_contact_message(
        *,
        name: str,
        company_name: str = "",
        email: str = "",
        phone: str = "",
        subject: str = "",
        message: str = "",
        http_request=None,
    ) -> dict:
        clean_name = (name or "").strip()
        clean_msg = (message or "").strip()
        clean_email = (email or "").strip().lower()
        clean_phone = (phone or "").strip()
        if len(clean_name) < 2:
            raise ValidationServiceError(code="INVALID_NAME", message="يرجى إدخال الاسم الكامل.")
        if not clean_email and not clean_phone:
            raise ValidationServiceError(code="CONTACT_REQUIRED", message="يرجى إدخال رقم الهاتف أو البريد الإلكتروني للتواصل معك.")
        if len(clean_msg) < 5:
            raise ValidationServiceError(code="INVALID_MESSAGE", message="يرجى كتابة رسالتك أو استفسارك.")

        obj = PlatformContactMessage.objects.create(
            name=clean_name[:150],
            company_name=(company_name or "").strip()[:200],
            email=clean_email[:254],
            phone=clean_phone[:60],
            subject=(subject or "").strip()[:200],
            message=clean_msg[:3000],
            ip_address=_extract_ip(http_request),
        )
        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.NEW_CONTACT,
            severity=PlatformNotification.Severity.INFO,
            title=f"رسالة تواصل جديدة من {obj.name}",
            message=(obj.subject + " — " if obj.subject else "") + obj.message[:180],
            target_section="requests",
            target_subtab="contacts",
        )
        return PlatformSubscriptionService._serialize_contact(obj)

    @staticmethod
    def list_contact_messages(*, status_filter: str = "") -> dict:
        qs = PlatformContactMessage.objects.select_related("handled_by").order_by("-created_at")
        sf = (status_filter or "").strip().upper()
        if sf and sf != "ALL":
            qs = qs.filter(status=sf)
        pending_count = PlatformContactMessage.objects.filter(
            status=PlatformContactMessage.Status.PENDING
        ).count()
        return {
            "pending_count": pending_count,
            "messages": [PlatformSubscriptionService._serialize_contact(m) for m in qs[:150]],
        }

    @staticmethod
    @transaction.atomic
    def handle_contact_message(
        *,
        message_id,
        action: str,
        admin_note: str = "",
        actor,
        http_request=None,
    ) -> dict:
        msg = PlatformContactMessage.objects.filter(id=message_id).first()
        if msg is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="رسالة التواصل غير موجودة.")
        act = (action or "").strip().upper()
        if act == "RESOLVE":
            msg.status = PlatformContactMessage.Status.RESOLVED
        elif act == "REJECT":
            msg.status = PlatformContactMessage.Status.REJECTED
        else:
            raise ValidationServiceError(code="INVALID_ACTION", message="الإجراء غير صالح.")
        msg.handled_by = actor
        msg.handled_at = timezone.now()
        msg.admin_note = (admin_note or "").strip()
        msg.save(update_fields=["status", "handled_by", "handled_at", "admin_note", "updated_at"])

        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot=msg.company_name or msg.name,
            action=SubscriptionAuditEntry.Action.CONTACT_HANDLED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"{'معالجة' if act == 'RESOLVE' else 'رفض/أرشفة'} رسالة تواصل من {msg.name} ({msg.phone or msg.email})"
            + (f" — {msg.admin_note}" if msg.admin_note else ""),
        )
        return PlatformSubscriptionService._serialize_contact(msg)

    @staticmethod
    def _render_ledar_email_html(
        *,
        heading: str,
        greeting: str,
        body_html: str,
        quote_title: str = "",
        quote_text: str = "",
        cta_label: str = "",
        cta_url: str = "",
    ) -> str:
        from django.utils.html import escape

        quote_block = ""
        if quote_text:
            quote_block = (
                f'<div style="margin:18px 0;padding:14px 16px;background:#f8fafc;'
                f'border:1px solid #e2e8f0;border-right:4px solid #c99a3b;border-radius:10px;">'
                f'<div style="font-size:12px;font-weight:700;color:#0b2142;margin-bottom:6px;">{escape(quote_title)}</div>'
                f'<div style="font-size:13.5px;color:#475569;line-height:1.7;white-space:pre-line;">{escape(quote_text)}</div>'
                f'</div>'
            )
        cta_block = ""
        if cta_label and cta_url:
            cta_block = (
                f'<div style="text-align:center;margin:24px 0 10px;">'
                f'<a href="{escape(cta_url)}" style="display:inline-block;background:#0d9488;color:#ffffff;'
                f'text-decoration:none;padding:12px 26px;border-radius:10px;font-weight:800;font-size:14px;">'
                f'{escape(cta_label)}</a></div>'
            )
        return (
            '<!DOCTYPE html><html dir="rtl" lang="ar"><body style="margin:0;padding:20px;background:#f1f5f9;'
            'font-family:Tahoma,Arial,sans-serif;color:#0f172a;">'
            '<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;'
            'overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 8px 24px rgba(11,33,66,0.08);">'
            '<div style="background:#0b2142;padding:22px 26px;border-bottom:3px solid #c99a3b;">'
            '<div style="font-size:20px;font-weight:900;color:#ffffff;letter-spacing:0.5px;">LEDAR | ليدار</div>'
            f'<div style="font-size:13px;color:#cbd5e1;margin-top:4px;">{escape(heading)}</div>'
            '</div>'
            '<div style="padding:24px 26px;line-height:1.8;font-size:14.5px;color:#1e293b;">'
            f'<p style="margin:0 0 12px;font-weight:800;color:#0b2142;">{escape(greeting)}</p>'
            f'{body_html}'
            f'{quote_block}'
            f'{cta_block}'
            '</div>'
            '<div style="background:#f8fafc;padding:14px 26px;border-top:1px solid #e2e8f0;'
            'font-size:12px;color:#64748b;text-align:center;">'
            'LEDAR | ليدار — نظام المحاسبة وإدارة الأعمال السحابي المتكامل'
            '</div></div></body></html>'
        )

    @staticmethod
    def _send_platform_email(
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str = "",
        raise_on_error: bool = True,
        smtp_override: dict | None = None,
    ) -> tuple[bool, str]:
        from django.core.mail import EmailMultiAlternatives, get_connection

        ps = PlatformSubscriptionService.ensure_platform_settings()
        smtp = dict(ps.smtp_settings or {})
        if isinstance(smtp_override, dict):
            for k in ("host", "port", "username", "from_email", "use_tls", "use_ssl"):
                if k in smtp_override and smtp_override[k] not in (None, ""):
                    smtp[k] = smtp_override[k]
            if (smtp_override.get("password") or "").strip():
                smtp["password"] = smtp_override["password"].strip()
        host = (smtp.get("host") or getattr(settings, "EMAIL_HOST", "") or "").strip()
        port = int(smtp.get("port") or getattr(settings, "EMAIL_PORT", 587) or 587)
        username = (smtp.get("username") or getattr(settings, "EMAIL_HOST_USER", "") or "").strip()
        password = (smtp.get("password") or getattr(settings, "EMAIL_HOST_PASSWORD", "") or "").strip()
        use_tls = bool(smtp.get("use_tls", getattr(settings, "EMAIL_USE_TLS", True)))
        use_ssl = bool(smtp.get("use_ssl", getattr(settings, "EMAIL_USE_SSL", False)))
        from_email = (
            smtp.get("from_email")
            or getattr(settings, "DEFAULT_FROM_EMAIL", "")
            or username
            or "LEDAR | ليدار <noreply@ledar.iq>"
        ).strip()

        is_testing = getattr(settings, "IS_TESTING", False)
        if not is_testing and not host:
            err = "لم يتم ضبط إعدادات البريد الإلكتروني (SMTP) بعد. يرجى إدخال بيانات SMTP من إعدادات المنصة ← البريد الإلكتروني."
            if raise_on_error:
                raise ValidationServiceError(code="SMTP_NOT_CONFIGURED", message=err)
            return False, err

        try:
            if is_testing:
                conn = get_connection()
            else:
                conn = get_connection(
                    backend="django.core.mail.backends.smtp.EmailBackend",
                    host=host,
                    port=port,
                    username=username,
                    password=password,
                    use_tls=use_tls and not use_ssl,
                    use_ssl=use_ssl,
                    timeout=15,
                )
            mail_msg = EmailMultiAlternatives(
                subject=subject,
                body=text_body,
                from_email=from_email,
                to=[to_email],
                connection=conn,
            )
            if html_body:
                mail_msg.attach_alternative(html_body, "text/html")
            sent = mail_msg.send(fail_silently=False)
            if not sent:
                raise RuntimeError("SMTP server did not accept the message.")
            return True, ""
        except Exception as exc:
            err = f"تعذّر إرسال البريد الإلكتروني إلى {to_email}: {exc}"
            if raise_on_error:
                raise ValidationServiceError(code="EMAIL_SEND_FAILED", message=err) from exc
            return False, err

    @staticmethod
    @transaction.atomic
    def reply_contact_message(
        *,
        message_id,
        channel: str = "EMAIL",
        reply_subject: str = "",
        reply_body: str = "",
        actor,
        http_request=None,
    ) -> dict:
        from django.utils.html import escape

        msg = PlatformContactMessage.objects.filter(id=message_id).first()
        if msg is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="رسالة التواصل غير موجودة.")

        ch = (channel or "EMAIL").strip().upper()
        if ch not in ("EMAIL", "WHATSAPP"):
            raise ValidationServiceError(code="INVALID_CHANNEL", message="قناة الرد غير صالحة.")

        clean_body = (reply_body or "").strip()
        clean_subj = (reply_subject or "").strip() or f"رداً على رسالتك في LEDAR | ليدار{f' — {msg.subject}' if msg.subject else ''}"
        email_dispatched = False

        if ch == "EMAIL":
            if not msg.email:
                raise ValidationServiceError(code="NO_EMAIL", message="لا يوجد بريد إلكتروني مسجل لهذا المرسل.")
            if len(clean_body) < 2:
                raise ValidationServiceError(code="REPLY_REQUIRED", message="يرجى كتابة نص الرد قبل الإرسال.")
            full_email_text = (
                f"مرحباً {msg.name}،\n\n"
                f"{clean_body}\n\n"
                f"────────────────────────────\n"
                f"الرسالة الأصلية ({msg.created_at.strftime('%Y-%m-%d %H:%M')}):\n"
                f"{msg.message}\n"
                f"────────────────────────────\n"
                f"فريق LEDAR | ليدار"
            )
            html_body = PlatformSubscriptionService._render_ledar_email_html(
                heading=clean_subj,
                greeting=f"مرحباً {msg.name}،",
                body_html=f'<div style="white-space:pre-line;">{escape(clean_body)}</div>',
                quote_title=f"رسالتك الأصلية ({msg.created_at.strftime('%Y-%m-%d %H:%M')})",
                quote_text=msg.message,
            )
            email_dispatched, _ = PlatformSubscriptionService._send_platform_email(
                to_email=msg.email,
                subject=clean_subj,
                text_body=full_email_text,
                html_body=html_body,
                raise_on_error=True,
            )

        now = timezone.now()
        msg.status = PlatformContactMessage.Status.REPLIED
        msg.replied_at = now
        msg.reply_channel = ch
        msg.reply_subject = clean_subj[:255] if ch == "EMAIL" else ""
        msg.reply_body = clean_body[:4000] if clean_body else (f"تواصل مباشر عبر واتساب ({msg.phone})" if ch == "WHATSAPP" else "")
        msg.handled_by = actor
        msg.handled_at = now
        msg.save(
            update_fields=[
                "status",
                "replied_at",
                "reply_channel",
                "reply_subject",
                "reply_body",
                "handled_by",
                "handled_at",
                "updated_at",
            ]
        )

        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot=msg.company_name or msg.name,
            action=SubscriptionAuditEntry.Action.CONTACT_HANDLED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"تم الرد عبر {'البريد الإلكتروني' if ch == 'EMAIL' else 'واتساب'} على {msg.name} ({msg.email or msg.phone})",
        )
        res = PlatformSubscriptionService._serialize_contact(msg)
        res["email_dispatched"] = email_dispatched
        return res

    @staticmethod
    @transaction.atomic
    def finish_contact_message(
        *,
        message_id,
        base_url: str = "",
        send_email: bool = True,
        confirm_sent: bool = True,
        actor,
        http_request=None,
    ) -> dict:
        msg = PlatformContactMessage.objects.filter(id=message_id).first()
        if msg is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="رسالة التواصل غير موجودة.")
        if not confirm_sent:
            raise ValidationServiceError(
                code="CONFIRM_SEND_REQUIRED",
                message="يرجى تأكيد إرسال رسالة إنهاء التواصل قبل تغيير الحالة إلى منتهية.",
            )

        origin = (base_url or "").strip().rstrip("/")
        if not origin and http_request is not None:
            origin = http_request.build_absolute_uri("/").rstrip("/")
        rating_url = f"{origin}/?rate={msg.id}#/rate" if origin else f"/?rate={msg.id}#/rate"

        email_sent = False
        if send_email and msg.email:
            subj = "تم إنهاء التواصل — يسعدنا تقييمك لخدمة LEDAR | ليدار"
            text_body = (
                f"مرحباً {msg.name}،\n\n"
                f"شكراً لتواصلك مع فريق LEDAR | ليدار. نود إعلامك بأنه تم إنهاء التواصل بخصوص استفسارك.\n"
                f"رأيك يهمنا جداً! يمكنك تقييم جودة الخدمة خلال ثوانٍ عبر الرابط التالي:\n"
                f"{rating_url}\n\n"
                f"نتمنى لك عملاً موفقاً،\nفريق LEDAR | ليدار"
            )
            html_body = PlatformSubscriptionService._render_ledar_email_html(
                heading="تم إنهاء التواصل — تقييم جودة الخدمة",
                greeting=f"مرحباً {msg.name}،",
                body_html=(
                    "<p style='margin:0 0 10px;'>شكراً لتواصلك مع فريق <strong>LEDAR | ليدار</strong>. "
                    "نود إعلامك بأنه تم إنهاء التواصل بخصوص رسالتك بنجاح.</p>"
                    "<p style='margin:0;'>نسعد دائماً بتطوير خدماتنا، ويشرّفنا تقييمك لتجربتك معنا عبر الزر أدناه:</p>"
                ),
                quote_title="ملخص استفسارك",
                quote_text=msg.message,
                cta_label="قيّم جودة الخدمة الآن ★",
                cta_url=rating_url,
            )
            # Strictly require email delivery when send_email=True so COMPLETED is never falsely recorded!
            email_sent, _ = PlatformSubscriptionService._send_platform_email(
                to_email=msg.email,
                subject=subj,
                text_body=text_body,
                html_body=html_body,
                raise_on_error=True,
            )

        now = timezone.now()
        msg.status = PlatformContactMessage.Status.COMPLETED
        msg.completed_at = now
        msg.handled_by = actor
        msg.handled_at = now
        msg.save(update_fields=["status", "completed_at", "handled_by", "handled_at", "updated_at"])

        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot=msg.company_name or msg.name,
            action=SubscriptionAuditEntry.Action.CONTACT_HANDLED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"إنهاء التواصل مع {msg.name} وإرسال رابط التقييم" + (" (تم تأكيد إرسال الإيميل)" if email_sent else " (تم تأكيد إرسال واتساب)"),
        )
        res = PlatformSubscriptionService._serialize_contact(msg)
        res["rating_url"] = rating_url
        res["email_sent"] = email_sent
        return res

    @staticmethod
    @transaction.atomic
    def submit_public_contact_rating(*, message_id, rating: int, comment: str = "") -> dict:
        msg = PlatformContactMessage.objects.filter(id=message_id).first()
        if msg is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="رابط التقييم غير صالح.")
        try:
            r = int(rating)
        except (ValueError, TypeError) as exc:
            raise ValidationServiceError(code="INVALID_RATING", message="يرجى اختيار تقييم من 1 إلى 5 نجوم.") from exc
        if r < 1 or r > 5:
            raise ValidationServiceError(code="INVALID_RATING", message="التقييم يجب أن يكون بين 1 و 5 نجوم.")
        msg.rating = r
        msg.rating_comment = (comment or "").strip()[:1000]
        msg.rated_at = timezone.now()
        msg.save(update_fields=["rating", "rating_comment", "rated_at", "updated_at"])

        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.NEW_CONTACT,
            severity=PlatformNotification.Severity.SUCCESS,
            title=f"تقييم خدمة جديد ({r}/5 ★) من {msg.name}",
            message=msg.rating_comment or f"قيّم {msg.name} جودة الخدمة بـ {r} من 5 نجوم.",
            target_section="requests",
            target_subtab="contacts",
        )
        return {"id": str(msg.id), "rating": msg.rating, "rated_at": msg.rated_at.isoformat()}

    @staticmethod
    def test_smtp_email(*, to_email: str, actor, smtp_override: dict | None = None) -> dict:
        target = (to_email or "").strip() or (actor.email if actor else "")
        if not target or "@" not in target:
            raise ValidationServiceError(code="INVALID_EMAIL", message="يرجى إدخال بريد إلكتروني صحيح للاختبار.")
        html = PlatformSubscriptionService._render_ledar_email_html(
            heading="اختبار إعدادات البريد الإلكتروني (SMTP)",
            greeting="مرحباً مالك منصة LEDAR،",
            body_html="<p style='margin:0;'>تم التحقق من إعدادات البريد الإلكتروني (SMTP) بنجاح. رسائل الرد وإنهاء التواصل ستصل الآن مباشرة إلى بريد عملائك بهوية LEDAR الاحترافية.</p>",
        )
        PlatformSubscriptionService._send_platform_email(
            to_email=target,
            subject="اختبار البريد الإلكتروني — LEDAR | ليدار",
            text_body="تم التحقق من إعدادات البريد الإلكتروني (SMTP) لمنصة LEDAR بنجاح.",
            html_body=html,
            raise_on_error=True,
            smtp_override=smtp_override,
        )
        return {"sent": True, "to_email": target}

    @staticmethod
    @transaction.atomic
    def delete_contact_message(*, message_id) -> None:
        msg = PlatformContactMessage.objects.filter(id=message_id).first()
        if msg is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="رسالة التواصل غير موجودة.")
        msg.delete()

    @staticmethod
    def notify_platform(
        *,
        category: str,
        title: str,
        message: str,
        severity: str = "INFO",
        target_section: str = "dashboard",
        target_subtab: str = "",
        company: Company | None = None,
        dedup_key: str = "",
    ) -> PlatformNotification | None:
        if dedup_key and PlatformNotification.objects.filter(dedup_key=dedup_key).exists():
            return None
        return PlatformNotification.objects.create(
            category=category,
            severity=severity,
            title=(title or "")[:200],
            message=(message or "")[:500],
            target_section=target_section or "dashboard",
            target_subtab=target_subtab or "",
            company=company,
            dedup_key=(dedup_key or "")[:140],
        )

    @staticmethod
    def _serialize_notification(n: PlatformNotification) -> dict:
        return {
            "id": str(n.id),
            "category": n.category,
            "severity": n.severity,
            "title": n.title,
            "message": n.message,
            "target_section": n.target_section,
            "target_subtab": n.target_subtab,
            "company_id": str(n.company_id) if n.company_id else None,
            "is_read": n.is_read,
            "read_at": n.read_at.isoformat() if n.read_at else None,
            "created_at": n.created_at.isoformat(),
        }

    @staticmethod
    def sync_expiry_notifications() -> None:
        # 1) Expiring soon / expired active companies
        active_companies = Company.objects.filter(is_active=True)
        for comp in active_companies:
            sub = SubscriptionService.ensure_subscription(company=comp)
            eff_status, days_remaining, _grace_until, _exp_soon = SubscriptionService._effective_status(sub)
            if eff_status == CompanySubscription.Status.EXPIRED:
                PlatformSubscriptionService.notify_platform(
                    category=PlatformNotification.Category.EXPIRED,
                    severity=PlatformNotification.Severity.DANGER,
                    title=f"انتهى اشتراك شركة «{comp.name}»",
                    message=f"انتهى الاشتراك بتاريخ {sub.expires_at.isoformat()} ودخل الحساب وضع القراءة فقط.",
                    target_section="subscriptions",
                    company=comp,
                    dedup_key=f"exp:{comp.id}:EXPIRED:{sub.expires_at.isoformat()}",
                )
            elif eff_status == CompanySubscription.Status.GRACE or (0 <= days_remaining <= 14):
                PlatformSubscriptionService.notify_platform(
                    category=PlatformNotification.Category.EXPIRING_SOON,
                    severity=PlatformNotification.Severity.WARNING,
                    title=f"اشتراك «{comp.name}» قارب على الانتهاء",
                    message=f"متبقي {max(0, days_remaining)} يوم (ينتهي في {sub.expires_at.isoformat()}).",
                    target_section="subscriptions",
                    company=comp,
                    dedup_key=f"exp:{comp.id}:SOON:{sub.expires_at.isoformat()}",
                )

        # 2) Ensure existing pending contact messages & subscription requests are also in notification center
        for m in PlatformContactMessage.objects.filter(status=PlatformContactMessage.Status.PENDING)[:25]:
            PlatformSubscriptionService.notify_platform(
                category=PlatformNotification.Category.NEW_CONTACT,
                severity=PlatformNotification.Severity.INFO,
                title=f"رسالة تواصل جديدة من {m.name}",
                message=(m.subject + " — " if m.subject else "") + m.message[:180],
                target_section="requests",
                target_subtab="contacts",
                dedup_key=f"contact:{m.id}",
            )
        for r in SubscriptionRequest.objects.filter(status=SubscriptionRequest.RequestStatus.PENDING).select_related("company")[:25]:
            PlatformSubscriptionService.notify_platform(
                category=PlatformNotification.Category.SUBSCRIPTION_REQUEST,
                severity=PlatformNotification.Severity.WARNING,
                title=f"طلب {r.get_request_type_display()} — {r.company.name}",
                message=f"طلبت شركة «{r.company.name}» باقة {r.requested_plan} ({r.billing_cycle}).",
                target_section="requests",
                target_subtab="subscriptions",
                company=r.company,
                dedup_key=f"subreq:{r.id}",
            )

    @staticmethod
    def list_notifications(*, limit: int = 60) -> dict:
        PlatformSubscriptionService.sync_expiry_notifications()
        qs = PlatformNotification.objects.order_by("-created_at")
        unread_count = qs.filter(is_read=False).count()
        return {
            "unread_count": unread_count,
            "notifications": [PlatformSubscriptionService._serialize_notification(n) for n in qs[:limit]],
        }

    @staticmethod
    @transaction.atomic
    def mark_notification_read(*, notification_id) -> dict:
        n = PlatformNotification.objects.filter(id=notification_id).first()
        if n is None:
            raise NotFoundServiceError(code="NOTIFICATION_NOT_FOUND", message="الإشعار غير موجود.")
        if not n.is_read:
            n.is_read = True
            n.read_at = timezone.now()
            n.save(update_fields=["is_read", "read_at", "updated_at"])
        return PlatformSubscriptionService._serialize_notification(n)

    @staticmethod
    @transaction.atomic
    def mark_all_notifications_read() -> int:
        updated = PlatformNotification.objects.filter(is_read=False).update(
            is_read=True,
            read_at=timezone.now(),
        )
        return int(updated)

    @staticmethod
    @transaction.atomic
    def clear_all_notifications() -> int:
        deleted, _ = PlatformNotification.objects.all().delete()
        return int(deleted)

    @staticmethod
    def list_audit_entries(*, search: str = "", action_filter: str = "", limit: int = 150) -> list[dict]:
        qs = SubscriptionAuditEntry.objects.select_related("company", "actor").order_by("-created_at")
        af = (action_filter or "").strip().upper()
        if af and af != "ALL":
            qs = qs.filter(action=af)
        q = (search or "").strip()
        if q:
            qs = qs.filter(
                Q(company__name__icontains=q)
                | Q(company__code__icontains=q)
                | Q(company_name_snapshot__icontains=q)
                | Q(actor__email__icontains=q)
                | Q(actor__full_name__icontains=q)
                | Q(note__icontains=q)
                | Q(ip_address__icontains=q)
            )
        return [PlatformSubscriptionService._serialize_audit(a) for a in qs[:limit]]

    @staticmethod
    def _compute_collected_revenue(*, date_from=None, date_to=None) -> dict:
        """SINGLE SOURCE OF TRUTH for Platform Dashboard & Platform Reports revenue numbers."""
        today = timezone.localdate()
        cur_month = today.strftime("%Y-%m")
        cur_year = today.strftime("%Y")

        qs = SubscriptionAuditEntry.objects.select_related("company").order_by("created_at")
        if date_from:
            qs = qs.filter(created_at__date__gte=date_from)
        if date_to:
            qs = qs.filter(created_at__date__lte=date_to)

        rev_by_month: dict[str, dict] = {}
        rev_by_plan: dict[str, dict] = {}
        monthly_collected = Decimal("0.00")
        yearly_collected = Decimal("0.00")
        total_collected = Decimal("0.00")

        revenue_actions = {
            SubscriptionAuditEntry.Action.ACTIVATE,
            SubscriptionAuditEntry.Action.UPGRADE,
            SubscriptionAuditEntry.Action.RENEW,
            SubscriptionAuditEntry.Action.CUSTOMER_CREATED,
        }

        for e in qs:
            if e.action not in revenue_actions:
                continue
            amt = (e.amount_received or Decimal("0.00")) if e.currency == Currency.IQD else Decimal("0.00")
            mkey = e.created_at.strftime("%Y-%m")
            ykey = e.created_at.strftime("%Y")

            if mkey not in rev_by_month:
                rev_by_month[mkey] = {"month": mkey, "revenue_iqd": Decimal("0.00"), "activations": 0}
            rev_by_month[mkey]["activations"] += 1
            rev_by_month[mkey]["revenue_iqd"] += amt

            if amt > 0:
                total_collected += amt
                if mkey == cur_month:
                    monthly_collected += amt
                if ykey == cur_year:
                    yearly_collected += amt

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
                rev_by_plan[pcode]["revenue_iqd"] += amt

        return {
            "monthly_collected_iqd": f"{monthly_collected:.2f}",
            "yearly_collected_iqd": f"{yearly_collected:.2f}",
            "total_collected_iqd": f"{total_collected:.2f}",
            "rev_by_month": rev_by_month,
            "rev_by_plan": rev_by_plan,
        }

    @staticmethod
    def get_dashboard() -> dict:
        comp_data = PlatformSubscriptionService.list_companies()
        summary = comp_data["summary"]
        companies = comp_data["companies"]

        rev = PlatformSubscriptionService._compute_collected_revenue()

        expiring_soon = [
            r for r in companies if 0 <= r["days_remaining"] <= 14 or r["status"] == CompanySubscription.Status.GRACE
        ]
        expiring_soon.sort(key=lambda x: x["days_remaining"])

        recent_audits = PlatformSubscriptionService.list_audit_entries(limit=12)
        pending_reqs = PlatformSubscriptionService.list_requests(status_filter="PENDING")

        paid_company_ids = set(
            SubscriptionAuditEntry.objects.filter(
                company_id__isnull=False,
                amount_received__gt=0,
            ).values_list("company_id", flat=True)
        )
        paid_active_count = sum(
            1 for c in companies
            if c["status"] == CompanySubscription.Status.ACTIVE and str(c["id"]) in {str(x) for x in paid_company_ids}
        )
        complimentary_active_count = max(0, summary["active_count"] - paid_active_count)

        return {
            "summary": {
                **summary,
                "paid_active_count": paid_active_count,
                "complimentary_active_count": complimentary_active_count,
                "monthly_recurring_iqd": rev["monthly_collected_iqd"],
                "yearly_recurring_iqd": rev["yearly_collected_iqd"],
                "collected_total_iqd": rev["total_collected_iqd"],
            },
            "revenue_chart": [
                {
                    "month": k,
                    "revenue_iqd": f"{v['revenue_iqd']:.2f}",
                    "activations": v["activations"],
                }
                for k, v in sorted(rev["rev_by_month"].items())[-6:]
            ],
            "recent_customers": companies[:6],
            "expiring_soon": expiring_soon[:15],
            "pending_requests": pending_reqs["requests"][:10],
            "recent_audits": recent_audits,
        }

    @staticmethod
    def list_plans(*, include_inactive: bool = True) -> list[dict]:
        get_live_plans_catalog()  # ensure defaults seeded
        qs = PlatformPlan.objects.all().order_by("sort_order", "code")
        if not include_inactive:
            qs = qs.filter(is_active=True)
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
                "is_active": p.is_active,
                "sort_order": p.sort_order,
                "features_ar": p.features_ar or [],
                "features_en": p.features_en or [],
                "features_ckb": p.features_ckb or [],
            }
            for p in qs
        ]

    @staticmethod
    @transaction.atomic
    def create_plan(*, payload: dict, actor, http_request=None) -> dict:
        code = (payload.get("code") or "").strip().upper().replace(" ", "_")
        if not code or len(code) < 2:
            raise ValidationServiceError(code="INVALID_CODE", message="يرجى إدخال رمز الباقة (مثال: GOLD).")
        if PlatformPlan.objects.filter(code=code).exists():
            raise ValidationServiceError(code="PLAN_EXISTS", message="يوجد باقة بهذا الرمز مسبقاً.")
        name_ar = (payload.get("name_ar") or "").strip()
        if not name_ar:
            raise ValidationServiceError(code="INVALID_NAME", message="يرجى إدخال اسم الباقة بالعربية.")

        monthly = _parse_decimal(payload.get("monthly_price_iqd", payload.get("price_iqd", 0)))
        yearly = _parse_decimal(payload.get("yearly_price_iqd", monthly * 10))
        ai_lvl = (payload.get("ai_level") or "NONE").strip().upper()
        if ai_lvl not in ("NONE", "STANDARD", "ADVANCED"):
            ai_lvl = "NONE"

        plan = PlatformPlan.objects.create(
            code=code,
            name_ar=name_ar,
            name_en=(payload.get("name_en") or name_ar).strip(),
            name_ckb=(payload.get("name_ckb") or name_ar).strip(),
            subtitle_ar=(payload.get("subtitle_ar") or "").strip(),
            subtitle_en=(payload.get("subtitle_en") or "").strip(),
            subtitle_ckb=(payload.get("subtitle_ckb") or "").strip(),
            monthly_price_iqd=monthly,
            yearly_price_iqd=yearly,
            max_branches=max(1, int(payload.get("max_branches") or 1)),
            max_users=max(1, int(payload.get("max_users") or 3)),
            ai_included=ai_lvl != "NONE",
            ai_level=ai_lvl,
            features_ar=[str(x).strip() for x in (payload.get("features_ar") or []) if str(x).strip()],
            features_en=[str(x).strip() for x in (payload.get("features_en") or []) if str(x).strip()],
            features_ckb=[str(x).strip() for x in (payload.get("features_ckb") or []) if str(x).strip()],
            is_active=True,
            sort_order=PlatformPlan.objects.count() + 1,
        )
        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.PLAN_CREATED,
            actor=actor,
            new_plan=plan.code,
            ip_address=_extract_ip(http_request),
            note=f"إضافة باقة جديدة: {plan.name_ar} ({plan.monthly_price_iqd} د.ع)",
        )
        return get_live_plan_by_code(plan.code)

    @staticmethod
    @transaction.atomic
    def update_plan(*, plan_code: str, payload: dict, actor, http_request=None) -> dict:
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

        if "is_active" in payload:
            plan.is_active = bool(payload["is_active"])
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
        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.PLAN_UPDATED,
            actor=actor,
            new_plan=plan.code,
            ip_address=_extract_ip(http_request),
            note=f"تحديث باقة {plan.name_ar} — شهري: {plan.monthly_price_iqd} د.ع، سنوي: {plan.yearly_price_iqd} د.ع",
        )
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
    @transaction.atomic
    def delete_plan(*, plan_code: str, actor, http_request=None) -> dict:
        code = (plan_code or "").strip().upper()
        if code in ("BASIC", "PRO", "ENTERPRISE"):
            raise ValidationServiceError(code="CORE_PLAN_LOCKED", message="لا يمكن حذف الباقات الأساسية الثلاث (يمكنك تعديلها أو تعطيلها).")
        plan = PlatformPlan.objects.filter(code=code).first()
        if plan is None:
            raise NotFoundServiceError(code="PLAN_NOT_FOUND", message="الباقة غير موجودة.")
        if CompanySubscription.objects.filter(plan_code=code).exists():
            raise ValidationServiceError(code="PLAN_IN_USE", message="لا يمكن حذف هذه الباقة لوجود شركات مشتركة عليها حالياً.")
        pname = plan.name_ar
        plan.delete()
        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.PLAN_DELETED,
            actor=actor,
            old_plan=code,
            ip_address=_extract_ip(http_request),
            note=f"حذف باقة: {pname} ({code})",
        )
        return {"deleted": True, "code": code}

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
            "social_links": obj.social_links or {},
            "smtp_settings": {
                "host": (obj.smtp_settings or {}).get("host", ""),
                "port": (obj.smtp_settings or {}).get("port", 587),
                "username": (obj.smtp_settings or {}).get("username", ""),
                "has_password": bool((obj.smtp_settings or {}).get("password")),
                "from_email": (obj.smtp_settings or {}).get("from_email", ""),
                "use_tls": bool((obj.smtp_settings or {}).get("use_tls", True)),
                "use_ssl": bool((obj.smtp_settings or {}).get("use_ssl", False)),
            },
            "system_health": {
                "app_version": getattr(settings, "APP_VERSION", ""),
                "build_date": getattr(settings, "BUILD_DATE", ""),
                "total_companies": Company.objects.filter(is_active=True).count(),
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
    def update_settings(*, payload: dict, actor, http_request=None) -> dict:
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
        if "social_links" in payload and isinstance(payload["social_links"], dict):
            allowed_social = ("facebook", "instagram", "telegram", "whatsapp", "x", "linkedin")
            obj.social_links = {
                k: str(payload["social_links"].get(k) or "").strip()[:300]
                for k in allowed_social
            }
        if "smtp_settings" in payload and isinstance(payload["smtp_settings"], dict):
            s = payload["smtp_settings"]
            cur_smtp = dict(obj.smtp_settings or {})
            new_pw = str(s.get("password") or "").strip()
            obj.smtp_settings = {
                "host": str(s.get("host") or "").strip()[:200],
                "port": int(s.get("port") or 587),
                "username": str(s.get("username") or "").strip()[:200],
                "password": new_pw if new_pw else cur_smtp.get("password", ""),
                "from_email": str(s.get("from_email") or "").strip()[:200],
                "use_tls": bool(s.get("use_tls", True)),
                "use_ssl": bool(s.get("use_ssl", False)),
            }

        obj.save()
        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.SETTINGS_UPDATED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"تحديث إعدادات المنصة / صفحة الهبوط ({obj.platform_name})",
        )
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
            "social_links": obj.social_links or {},
            "smtp_settings": {
                "host": (obj.smtp_settings or {}).get("host", ""),
                "port": (obj.smtp_settings or {}).get("port", 587),
                "username": (obj.smtp_settings or {}).get("username", ""),
                "has_password": bool((obj.smtp_settings or {}).get("password")),
                "from_email": (obj.smtp_settings or {}).get("from_email", ""),
                "use_tls": bool((obj.smtp_settings or {}).get("use_tls", True)),
                "use_ssl": bool((obj.smtp_settings or {}).get("use_ssl", False)),
            },
            "plans": get_live_plans_catalog(),
        }

    @staticmethod
    def list_platform_admins() -> list[dict]:
        ps = PlatformSubscriptionService.ensure_platform_settings()
        roles_map = (ps.manual_payment_instructions or {}).get("_admin_roles", {})
        if not isinstance(roles_map, dict):
            roles_map = {}
        qs = User.objects.filter(is_superuser=True).order_by("-created_at")
        return [
            {
                "id": str(u.id),
                "email": u.email,
                "full_name": u.full_name,
                "platform_role": roles_map.get(str(u.id), "SUPER_OWNER"),
                "is_active": u.is_active,
                "last_login": u.last_login.isoformat() if u.last_login else None,
                "created_at": u.created_at.isoformat(),
            }
            for u in qs
        ]

    @staticmethod
    @transaction.atomic
    def create_platform_admin(
        *,
        email: str,
        full_name: str,
        password: str,
        platform_role: str = "SUPER_OWNER",
        actor,
        http_request=None,
    ) -> dict:
        clean_email = (email or "").strip().lower()
        clean_name = (full_name or "").strip()
        role = (platform_role or "SUPER_OWNER").strip().upper()
        if role not in ("SUPER_OWNER", "PLATFORM_MANAGER", "PLATFORM_SUPPORT"):
            role = "SUPER_OWNER"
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
        ps = PlatformSubscriptionService.ensure_platform_settings()
        pm = dict(ps.manual_payment_instructions or {})
        roles_map = dict(pm.get("_admin_roles") or {})
        roles_map[str(u.id)] = role
        pm["_admin_roles"] = roles_map
        ps.manual_payment_instructions = pm
        ps.save(update_fields=["manual_payment_instructions", "updated_at"])

        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.SETTINGS_UPDATED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"إضافة حساب مشرف منصة: {u.email} ({role})",
        )
        return {
            "id": str(u.id),
            "email": u.email,
            "full_name": u.full_name,
            "platform_role": role,
            "is_active": u.is_active,
            "last_login": None,
            "created_at": u.created_at.isoformat(),
        }

    @staticmethod
    @transaction.atomic
    def update_platform_admin(
        *,
        user_id,
        is_active: bool | None = None,
        full_name: str | None = None,
        platform_role: str | None = None,
        new_password: str | None = None,
        actor,
        http_request=None,
    ) -> dict:
        u = User.objects.filter(id=user_id, is_superuser=True).first()
        if u is None:
            raise NotFoundServiceError(code="ADMIN_NOT_FOUND", message="حساب مالك المنصة غير موجود.")
        if is_active is False and str(u.id) == str(actor.id):
            raise ValidationServiceError(code="CANNOT_DISABLE_SELF", message="لا يمكنك تعطيل حسابك الشخصي الحالي.")
        if is_active is not None:
            u.is_active = bool(is_active)
        if full_name is not None and full_name.strip():
            u.full_name = full_name.strip()
        if new_password and new_password.strip():
            try:
                validate_password(new_password.strip())
            except DjangoValidationError as exc:
                raise ValidationServiceError(code="WEAK_PASSWORD", message=" ".join(exc.messages)) from exc
            u.set_password(new_password.strip())
        u.save()

        ps = PlatformSubscriptionService.ensure_platform_settings()
        pm = dict(ps.manual_payment_instructions or {})
        roles_map = dict(pm.get("_admin_roles") or {})
        if platform_role and platform_role.strip().upper() in ("SUPER_OWNER", "PLATFORM_MANAGER", "PLATFORM_SUPPORT"):
            roles_map[str(u.id)] = platform_role.strip().upper()
            pm["_admin_roles"] = roles_map
            ps.manual_payment_instructions = pm
            ps.save(update_fields=["manual_payment_instructions", "updated_at"])

        SubscriptionAuditEntry.objects.create(
            company=None,
            company_name_snapshot="المنصة",
            action=SubscriptionAuditEntry.Action.SETTINGS_UPDATED,
            actor=actor,
            ip_address=_extract_ip(http_request),
            note=f"تحديث حساب مشرف منصة: {u.email}",
        )
        return {
            "id": str(u.id),
            "email": u.email,
            "full_name": u.full_name,
            "platform_role": roles_map.get(str(u.id), "SUPER_OWNER"),
            "is_active": u.is_active,
            "last_login": u.last_login.isoformat() if u.last_login else None,
            "created_at": u.created_at.isoformat(),
        }

    @staticmethod
    @transaction.atomic
    def delete_platform_admin(*, user_id, actor) -> dict:
        u = User.objects.filter(id=user_id, is_superuser=True).first()
        if u is None:
            raise NotFoundServiceError(code="ADMIN_NOT_FOUND", message="حساب مالك المنصة غير موجود.")
        if str(u.id) == str(actor.id):
            raise ValidationServiceError(code="CANNOT_DELETE_SELF", message="لا يمكنك حذف حسابك الشخصي الحالي.")
        email = u.email
        u.delete()
        return {"deleted": True, "email": email}

    @staticmethod
    def get_reports(*, date_from=None, date_to=None) -> dict:
        rev = PlatformSubscriptionService._compute_collected_revenue(date_from=date_from, date_to=date_to)
        rev_by_month = rev["rev_by_month"]
        rev_by_plan = rev["rev_by_plan"]

        companies_data = PlatformSubscriptionService.list_companies()["companies"]
        paid_company_ids = {
            str(x)
            for x in SubscriptionAuditEntry.objects.filter(
                company_id__isnull=False,
                amount_received__gt=0,
            ).values_list("company_id", flat=True)
        }
        active_count = sum(1 for c in companies_data if c["status"] == CompanySubscription.Status.ACTIVE)
        paid_active_count = sum(
            1 for c in companies_data
            if c["status"] == CompanySubscription.Status.ACTIVE and str(c["id"]) in paid_company_ids
        )
        complimentary_active_count = max(0, active_count - paid_active_count)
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
                "active_companies": active_count,
                "paid_active_count": paid_active_count,
                "complimentary_active_count": complimentary_active_count,
                "expired_or_suspended": expired_count,
                "monthly_collected_iqd": rev["monthly_collected_iqd"],
                "yearly_collected_iqd": rev["yearly_collected_iqd"],
                "total_revenue_iqd": rev["total_collected_iqd"],
            },
        }
