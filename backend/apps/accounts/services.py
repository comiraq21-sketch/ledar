from datetime import timedelta
from django.conf import settings
from django.contrib.auth import login as django_login, logout as django_logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import (
    AccountLockedError,
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.permissions import (
    ALL_PERMISSION_KEYS,
    PERMISSION_MATRIX_SECTIONS,
    ROLE_PERMISSIONS,
    get_allowed_branch_ids,
    get_allowed_cash_account_ids,
    get_allowed_warehouse_ids,
    get_effective_permissions,
    get_role_permissions,
    membership_has_permission,
)
from apps.accounts.role_service import RoleService, assert_actor_can_grant_permissions
from apps.tenants.models import Branch, Company, CompanyMembership, CompanyRole
from apps.tenants.services import BranchService


class AuthService:
    @staticmethod
    def _resolve_initial_branch(membership: CompanyMembership) -> Branch | None:
        allowed_ids = get_allowed_branch_ids(membership.company, membership)
        qs = Branch.objects.for_company(membership.company).filter(is_active=True)
        if allowed_ids is not None:
            qs = qs.filter(id__in=allowed_ids)
        return qs.order_by("created_at").first()

    @staticmethod
    def login_user(*, request, email: str, password: str, remember_me: bool = False) -> dict:
        clean_email = (email or "").strip().lower()
        if not clean_email or not password:
            raise ValidationServiceError(code="INVALID_CREDENTIALS", message="Invalid email or password.")

        user = User.objects.filter(email=clean_email).first()
        now = timezone.now()

        if user is None:
            AuditService.log(
                action=AuditLog.Action.LOGIN_FAILED,
                metadata={"email": clean_email, "reason": "unknown_email"},
                request=request,
            )
            referer = str(request.META.get("HTTP_REFERER", "") or "").lower()
            if "/platform-admin" in referer:
                from apps.tenants.models import PlatformNotification
                from apps.tenants.platform_service import PlatformSubscriptionService, _extract_ip

                PlatformSubscriptionService.notify_platform(
                    category=PlatformNotification.Category.FAILED_ADMIN_LOGIN,
                    severity=PlatformNotification.Severity.DANGER,
                    title="محاولة دخول فاشلة للوحة المنصة",
                    message=f"بريد غير معروف ({clean_email}) من IP: {_extract_ip(request)}",
                    target_section="audit",
                )
            raise ValidationServiceError(code="INVALID_CREDENTIALS", message="Invalid email or password.")

        # Check temporary lockout
        if user.locked_until and user.locked_until > now:
            remaining = int((user.locked_until - now).total_seconds())
            first_membership = (
                CompanyMembership.objects.select_related("company")
                .filter(user=user, is_active=True)
                .first()
            )
            AuditService.log(
                action=AuditLog.Action.LOGIN_LOCKED,
                actor=user,
                company=first_membership.company if first_membership else None,
                metadata={"remaining_seconds": remaining},
                request=request,
            )
            raise AccountLockedError(
                code="ACCOUNT_LOCKED",
                message="Account is temporarily locked due to multiple failed login attempts.",
                extra={"remaining_seconds": remaining},
            )

        if not user.is_active or not user.check_password(password):
            user.failed_login_attempts += 1
            max_attempts = getattr(settings, "LEDAR_LOGIN_MAX_ATTEMPTS", 5)
            lockout_minutes = getattr(settings, "LEDAR_LOGIN_LOCKOUT_MINUTES", 15)
            first_membership = (
                CompanyMembership.objects.select_related("company")
                .filter(user=user, is_active=True)
                .first()
            )
            company = first_membership.company if first_membership else None

            if user.failed_login_attempts >= max_attempts:
                user.locked_until = now + timedelta(minutes=lockout_minutes)
                user.save(update_fields=["failed_login_attempts", "locked_until", "updated_at"])
                AuditService.log(
                    action=AuditLog.Action.LOGIN_LOCKED,
                    actor=user,
                    company=company,
                    metadata={"failed_attempts": user.failed_login_attempts, "lockout_minutes": lockout_minutes},
                    request=request,
                )
                raise AccountLockedError(
                    code="ACCOUNT_LOCKED",
                    message="Account is temporarily locked due to multiple failed login attempts.",
                    extra={"remaining_seconds": lockout_minutes * 60},
                )

            user.save(update_fields=["failed_login_attempts", "updated_at"])
            AuditService.log(
                action=AuditLog.Action.LOGIN_FAILED,
                actor=user,
                company=company,
                metadata={"failed_attempts": user.failed_login_attempts},
                request=request,
            )
            referer = str(request.META.get("HTTP_REFERER", "") or "").lower()
            if user.is_superuser or "/platform-admin" in referer:
                from apps.tenants.models import PlatformNotification
                from apps.tenants.platform_service import PlatformSubscriptionService, _extract_ip

                PlatformSubscriptionService.notify_platform(
                    category=PlatformNotification.Category.FAILED_ADMIN_LOGIN,
                    severity=PlatformNotification.Severity.DANGER,
                    title="محاولة دخول فاشلة للوحة المنصة",
                    message=f"كلمة مرور خاطئة للحساب {clean_email} (محاولة #{user.failed_login_attempts}) — IP: {_extract_ip(request)}",
                    target_section="audit",
                )
            raise ValidationServiceError(
                code="INVALID_CREDENTIALS",
                message="Invalid email or password.",
                extra={"remaining_attempts": max(0, max_attempts - user.failed_login_attempts)},
            )

        # Credentials valid -> reset lockout counters
        if user.failed_login_attempts > 0 or user.locked_until is not None:
            user.failed_login_attempts = 0
            user.locked_until = None
            user.save(update_fields=["failed_login_attempts", "locked_until", "updated_at"])

        memberships = list(
            CompanyMembership.objects.select_related("company", "assigned_branch")
            .filter(user=user, is_active=True, company__is_active=True)
            .order_by("created_at")
        )
        if not memberships and not user.is_superuser:
            raise PermissionDeniedError(
                code="NO_ACTIVE_COMPANY",
                message="No active company is assigned to this account.",
            )

        django_login(request, user)
        if remember_me:
            request.session.set_expiry(getattr(settings, "LEDAR_REMEMBER_ME_AGE_SECONDS", 60 * 60 * 24 * 14))
        else:
            request.session.set_expiry(0)

        request.session.pop("active_company_id", None)
        request.session.pop("active_branch_id", None)
        request.session["branch_view_mode"] = "SINGLE"

        if user.is_superuser and not memberships:
            request.tenant_company = None
            request.tenant_branch = None
            request.tenant_membership = None
            AuditService.log(
                action=AuditLog.Action.LOGIN_SUCCESS,
                actor=user,
                company=None,
                metadata={"remember_me": remember_me, "platform_owner": True},
                request=request,
            )
            return AuthService.build_session_payload(request)

        if len(memberships) == 1:
            m = memberships[0]
            branch = AuthService._resolve_initial_branch(m)
            request.session["active_company_id"] = str(m.company_id)
            if branch:
                request.session["active_branch_id"] = str(branch.id)
            request.tenant_company = m.company
            request.tenant_branch = branch
            request.tenant_membership = m
            request.tenant_branch_view_mode = "SINGLE"

            AuditService.log(
                action=AuditLog.Action.LOGIN_SUCCESS,
                actor=user,
                company=m.company,
                branch=branch,
                metadata={"remember_me": remember_me, "auto_selected_company": True},
                request=request,
            )
        else:
            request.tenant_company = None
            request.tenant_branch = None
            request.tenant_membership = None
            AuditService.log(
                action=AuditLog.Action.LOGIN_SUCCESS,
                actor=user,
                company=None,
                metadata={"remember_me": remember_me, "requires_company_selection": True},
                request=request,
            )

        return AuthService.build_session_payload(request)

    @staticmethod
    def select_company(*, request, user: User, company_id) -> dict:
        membership = (
            CompanyMembership.objects.select_related("company", "assigned_branch")
            .filter(
                user=user,
                company_id=company_id,
                is_active=True,
                company__is_active=True,
            )
            .first()
        )
        if membership is None:
            raise PermissionDeniedError(
                code="COMPANY_ACCESS_DENIED",
                message="You do not have access to the selected company.",
            )

        branch = AuthService._resolve_initial_branch(membership)
        request.session["active_company_id"] = str(membership.company_id)
        request.session["branch_view_mode"] = "SINGLE"
        if branch:
            request.session["active_branch_id"] = str(branch.id)
        else:
            request.session.pop("active_branch_id", None)

        request.tenant_company = membership.company
        request.tenant_branch = branch
        request.tenant_membership = membership
        request.tenant_branch_view_mode = "SINGLE"

        AuditService.log(
            action=AuditLog.Action.COMPANY_SWITCHED,
            actor=user,
            company=membership.company,
            branch=branch,
            target_type="Company",
            target_id=membership.company_id,
            request=request,
        )
        return AuthService.build_session_payload(request)

    @staticmethod
    def switch_branch(*, request, user: User, company: Company, membership: CompanyMembership, branch_id) -> dict:
        import uuid

        allowed_ids = get_allowed_branch_ids(company, membership)
        raw_bid = str(branch_id or "").strip()

        if raw_bid.upper() == "ALL":
            if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH or (
                allowed_ids is not None and len(allowed_ids) <= 1
            ):
                raise PermissionDeniedError(
                    code="BRANCH_SCOPE_RESTRICTED",
                    message="صلاحيتك محددة بفرع واحد ولا يمكنك تفعيل عرض كل الفروع.",
                )
            previous_branch_id = (
                "ALL"
                if getattr(request, "tenant_branch_view_mode", "SINGLE") == "ALL"
                else (str(request.tenant_branch.id) if request.tenant_branch else None)
            )
            request.session["branch_view_mode"] = "ALL"
            request.tenant_branch_view_mode = "ALL"
            AuditService.log(
                action=AuditLog.Action.BRANCH_SWITCHED,
                actor=user,
                company=company,
                branch=request.tenant_branch,
                target_type="Branch",
                target_id=request.tenant_branch.id if request.tenant_branch else None,
                metadata={"from_branch_id": previous_branch_id, "to_branch_id": "ALL"},
                request=request,
            )
            return AuthService.build_session_payload(request)

        try:
            parsed_uuid = uuid.UUID(raw_bid)
        except ValueError as exc:
            raise ValidationServiceError(code="INVALID_BRANCH_ID", message="معرّف الفرع غير صالح.") from exc

        branch = Branch.objects.for_company(company).filter(id=parsed_uuid, is_active=True).first()
        if branch is None:
            raise PermissionDeniedError(
                code="BRANCH_ACCESS_DENIED",
                message="Branch is not accessible in the current company.",
            )
        if allowed_ids is not None and branch.id not in allowed_ids:
            raise PermissionDeniedError(
                code="BRANCH_SCOPE_RESTRICTED",
                message="Your account is not allowed to access the selected branch.",
            )

        previous_branch_id = (
            "ALL"
            if getattr(request, "tenant_branch_view_mode", "SINGLE") == "ALL"
            else (str(request.tenant_branch.id) if request.tenant_branch else None)
        )
        request.session["active_branch_id"] = str(branch.id)
        request.session["branch_view_mode"] = "SINGLE"
        request.tenant_branch = branch
        request.tenant_branch_view_mode = "SINGLE"

        AuditService.log(
            action=AuditLog.Action.BRANCH_SWITCHED,
            actor=user,
            company=company,
            branch=branch,
            target_type="Branch",
            target_id=branch.id,
            metadata={"from_branch_id": previous_branch_id, "to_branch_id": str(branch.id)},
            request=request,
        )
        return AuthService.build_session_payload(request)

    @staticmethod
    def logout_user(*, request) -> None:
        user = getattr(request, "user", None)
        if user and user.is_authenticated:
            AuditService.log(
                action=AuditLog.Action.LOGOUT,
                actor=user,
                company=getattr(request, "tenant_company", None),
                branch=getattr(request, "tenant_branch", None),
                request=request,
            )
        django_logout(request)

    @staticmethod
    def update_language(*, user: User, language: str) -> User:
        valid_languages = {choice[0] for choice in User.Language.choices}
        if language not in valid_languages:
            raise ValidationServiceError(code="INVALID_LANGUAGE", message="Unsupported language.")
        if user.preferred_language != language:
            user.preferred_language = language
            user.save(update_fields=["preferred_language", "updated_at"])
        return user

    @staticmethod
    def build_session_payload(request) -> dict:
        user = request.user
        memberships = list(
            CompanyMembership.objects.select_related("company", "assigned_branch")
            .filter(user=user, is_active=True, company__is_active=True)
            .order_by("created_at")
        )

        available_companies = [
            {
                "id": str(m.company_id),
                "name": m.company.name,
                "code": m.company.code,
                "role": m.role,
                "branch_scope": m.branch_scope,
            }
            for m in memberships
        ]

        active_company = getattr(request, "tenant_company", None)
        active_branch = getattr(request, "tenant_branch", None)
        active_membership = getattr(request, "tenant_membership", None)

        available_branches = []
        permissions = []
        allowed_warehouse_ids = None
        allowed_cash_account_ids = None
        subscription_summary = None
        if active_company and active_membership:
            branches = BranchService.list_branches_for_membership(
                company=active_company,
                membership=active_membership,
            ).filter(is_active=True)
            available_branches = [
                {"id": str(b.id), "name": b.name, "code": b.code}
                for b in branches
            ]
            permissions = sorted(get_effective_permissions(active_membership))
            w_ids = get_allowed_warehouse_ids(active_company, active_membership)
            c_ids = get_allowed_cash_account_ids(active_company, active_membership)
            allowed_warehouse_ids = [str(x) for x in w_ids] if w_ids is not None else None
            allowed_cash_account_ids = [str(x) for x in c_ids] if c_ids is not None else None
            try:
                from apps.tenants.subscription_backup import SubscriptionService
                sub_ov = SubscriptionService.get_overview(company=active_company)
                sub_info = sub_ov["subscription"]
                sub_usage = sub_ov["usage"]
                subscription_summary = {
                    "plan_code": sub_info["plan_code"],
                    "plan_name_ar": sub_info["plan"]["name_ar"],
                    "plan_name_en": sub_info["plan"]["name_en"],
                    "plan_name_ckb": sub_info["plan"]["name_ckb"],
                    "status": sub_info["status"],
                    "is_trial": sub_info["is_trial"],
                    "is_read_only": sub_info["is_read_only"],
                    "expires_at": sub_info["expires_at"],
                    "days_remaining": sub_info["days_remaining"],
                    "grace_days_left": sub_info["grace_days_left"],
                    "expiring_soon": sub_info["expiring_soon"],
                    "in_grace_period": sub_info["in_grace_period"],
                    "suspended_reason": sub_info["suspended_reason"],
                    "ai_included": sub_usage["ai_included"],
                    "ai_level": sub_usage["ai_level"],
                    "max_branches": sub_usage["max_branches"],
                    "max_users": sub_usage["max_users"],
                }
            except Exception:
                subscription_summary = None

        return {
            "authenticated": True,
            "is_platform_owner": bool(user.is_superuser),
            "user": {
                "id": str(user.id),
                "email": user.email,
                "full_name": user.full_name,
                "preferred_language": user.preferred_language,
            },
            "requires_company_selection": (not user.is_superuser) and active_company is None and len(available_companies) > 1,
            "available_companies": available_companies,
            "active_company": (
                {
                    "id": str(active_company.id),
                    "name": active_company.name,
                    "code": active_company.code,
                    "base_currency": active_company.base_currency,
                    "secondary_currency": active_company.secondary_currency,
                    "phone": active_company.phone,
                    "address": active_company.address,
                    "tax_number": active_company.tax_number,
                    "invoice_footer_note": active_company.invoice_footer_note,
                    "print_template": active_company.print_template,
                    "print_settings": active_company.print_settings or {},
                    "logo_url": active_company.logo_url,
                    "logo_data_url": active_company.logo_data_url,
                }
                if active_company
                else None
            ),
            "active_branch": (
                {
                    "id": str(active_branch.id),
                    "name": active_branch.name,
                    "code": active_branch.code,
                }
                if active_branch
                else None
            ),
            "available_branches": available_branches,
            "branch_view_mode": getattr(request, "tenant_branch_view_mode", "SINGLE"),
            "can_view_all_branches": bool(
                active_membership
                and active_membership.branch_scope != CompanyMembership.BranchScope.SINGLE_BRANCH
                and len(available_branches) > 1
            ),
            "role": active_membership.role if active_membership else None,
            "branch_scope": active_membership.branch_scope if active_membership else None,
            "permissions": permissions,
            "allowed_warehouse_ids": allowed_warehouse_ids,
            "allowed_cash_account_ids": allowed_cash_account_ids,
            "subscription": subscription_summary,
            "app_version": settings.APP_VERSION,
            "build_date": settings.BUILD_DATE,
        }

    @staticmethod
    @transaction.atomic
    def register_trial_company(
        *,
        request,
        company_name: str,
        full_name: str,
        email: str,
        password: str,
        phone: str = "",
        branch_name: str = "الفرع الرئيسي",
    ) -> dict:
        import secrets
        from apps.accounting.services import ChartOfAccountsService
        from apps.inventory.models import Warehouse
        from apps.tenants.models import CompanySubscription, SubscriptionAuditEntry
        from apps.treasury.models import CashBankAccount

        clean_company = (company_name or "").strip()
        clean_name = (full_name or "").strip()
        clean_email = (email or "").strip().lower()
        clean_phone = (phone or "").strip()
        clean_branch = (branch_name or "").strip() or "الفرع الرئيسي"

        if not clean_company or len(clean_company) < 2:
            raise ValidationServiceError(code="INVALID_COMPANY", message="يرجى إدخال اسم الشركة.")
        if not clean_name or len(clean_name) < 2:
            raise ValidationServiceError(code="INVALID_NAME", message="يرجى إدخال الاسم الكامل.")
        if not clean_email or "@" not in clean_email:
            raise ValidationServiceError(code="INVALID_EMAIL", message="يرجى إدخال بريد إلكتروني صحيح.")
        if User.objects.filter(email=clean_email).exists():
            raise ValidationServiceError(code="EMAIL_EXISTS", message="هذا البريد الإلكتروني مسجل مسبقاً. يمكنك تسجيل الدخول.")

        try:
            validate_password(password)
        except DjangoValidationError as exc:
            raise ValidationServiceError(
                code="WEAK_PASSWORD",
                message=" ".join(exc.messages) or "كلمة المرور ضعيفة، يرجى استخدام 8 أحرف على الأقل.",
            ) from exc

        # Generate unique company code
        code = f"CO-{secrets.token_hex(3).upper()}"
        while Company.objects.filter(code=code).exists():
            code = f"CO-{secrets.token_hex(3).upper()}"

        company = Company.objects.create(
            name=clean_company,
            code=code,
            phone=clean_phone,
            default_language="ar",
        )
        branch = Branch.objects.create(
            company=company,
            name=clean_branch,
            code="MAIN",
            is_active=True,
        )
        user = User.objects.create_user(
            email=clean_email,
            password=password,
            full_name=clean_name,
            preferred_language="ar",
            is_active=True,
        )
        RoleService.ensure_default_roles(company=company)
        owner_role = CompanyRole.objects.filter(company=company, code="OWNER").first()
        membership = CompanyMembership.objects.create(
            company=company,
            user=user,
            role=CompanyMembership.Role.OWNER,
            custom_role=owner_role,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
            assigned_branch=branch,
            is_active=True,
        )

        # Seed default chart of accounts, warehouse, and main cash safe
        ChartOfAccountsService.ensure_default_chart(company=company, actor=user)
        Warehouse.objects.create(
            company=company,
            branch=branch,
            name="المخزن الرئيسي",
            code="WH-MAIN",
            is_active=True,
        )
        from apps.accounting.models import Account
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

        # Automatic 14-day PRO Trial + 7-day grace
        today = timezone.localdate()
        sub = CompanySubscription.objects.create(
            company=company,
            plan_code=CompanySubscription.PlanCode.PRO,
            status=CompanySubscription.Status.TRIAL,
            billing_cycle=CompanySubscription.BillingCycle.TRIAL,
            is_trial=True,
            starts_at=today,
            expires_at=today + timedelta(days=14),
            grace_days=7,
            notes="تجربة مجانية 14 يوماً على الباقة الاحترافية",
        )
        SubscriptionAuditEntry.objects.create(
            company=company,
            subscription=sub,
            action=SubscriptionAuditEntry.Action.TRIAL_START,
            actor=user,
            new_plan=CompanySubscription.PlanCode.PRO,
            new_status=CompanySubscription.Status.TRIAL,
            billing_cycle=CompanySubscription.BillingCycle.TRIAL,
            new_expires_at=sub.expires_at,
            note="تسجيل شركة جديدة — تجربة 14 يوماً تلقائياً على الباقة الاحترافية",
        )

        django_login(request, user)
        request.session["active_company_id"] = str(company.id)
        request.session["active_branch_id"] = str(branch.id)
        request.session["branch_view_mode"] = "SINGLE"
        request.tenant_company = company
        request.tenant_branch = branch
        request.tenant_membership = membership
        request.tenant_branch_view_mode = "SINGLE"

        AuditService.log(
            action=AuditLog.Action.COMPANY_CREATED,
            actor=user,
            company=company,
            branch=branch,
            target_type="Company",
            target_id=company.id,
            metadata={"trial_days": 14, "plan_code": "PRO"},
            request=request,
        )
        from apps.tenants.models import PlatformNotification
        from apps.tenants.platform_service import PlatformSubscriptionService

        PlatformSubscriptionService.notify_platform(
            category=PlatformNotification.Category.NEW_TRIAL,
            severity=PlatformNotification.Severity.INFO,
            title=f"طلب نسخة تجريبية — {company.name}",
            message=f"سجّلت شركة جديدة «{company.name}» ({clean_email}) لتجربة 14 يوماً مجانياً.",
            target_section="customers",
            company=company,
        )
        return AuthService.build_session_payload(request)


class UserManagementService:
    @staticmethod
    def list_company_memberships(*, company: Company, membership: CompanyMembership):
        if not membership_has_permission(membership, "user.view"):
            raise PermissionDeniedError(message="Not allowed to view users.")
        qs = (
            CompanyMembership.objects.for_company(company)
            .select_related("user", "assigned_branch", "custom_role")
            .order_by("created_at")
        )
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(assigned_branch_id=membership.assigned_branch_id)
        return qs

    @staticmethod
    @transaction.atomic
    def create_company_user(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        email: str,
        full_name: str,
        password: str,
        role: str,
        branch_scope: str,
        assigned_branch_id=None,
        preferred_language: str = User.Language.AR,
        custom_role_id=None,
        custom_permissions: list[str] | None = None,
        allowed_branch_ids: list | None = None,
        allowed_warehouse_ids: list | None = None,
        allowed_cash_account_ids: list | None = None,
        actor: User,
        active_branch: Branch | None = None,
        request=None,
    ) -> CompanyMembership:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="Not allowed to manage users.")

        from apps.tenants.subscription_backup import SubscriptionService
        SubscriptionService.assert_within_user_limit(company=company)
        RoleService.ensure_default_roles(company=company)

        custom_role = None
        if custom_role_id:
            custom_role = CompanyRole.objects.for_company(company).filter(id=custom_role_id).first()
            if custom_role is None:
                raise ValidationServiceError(code="INVALID_ROLE", message="الدور المختار غير موجود.")
            if custom_role.code in CompanyMembership.Role.values:
                role = custom_role.code
            else:
                role = CompanyMembership.Role.EMPLOYEE

        if role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
            raise PermissionDeniedError(message="Only a company owner can assign the Owner role.")

        # Prevent granting permissions wider than actor's own permissions
        if custom_permissions is not None and role != CompanyMembership.Role.OWNER:
            invalid = [p for p in custom_permissions if p not in ALL_PERMISSION_KEYS]
            if invalid:
                raise ValidationServiceError(code="INVALID_PERMISSIONS", message="توجد مفاتيح صلاحيات غير صالحة.")
            assert_actor_can_grant_permissions(actor_membership, set(custom_permissions))
        elif custom_role is not None and role != CompanyMembership.Role.OWNER:
            assert_actor_can_grant_permissions(actor_membership, set(custom_role.permissions or []) & ALL_PERMISSION_KEYS)
        elif role != CompanyMembership.Role.OWNER:
            assert_actor_can_grant_permissions(actor_membership, get_role_permissions(role))

        if actor_membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            branch_scope = CompanyMembership.BranchScope.SINGLE_BRANCH
            assigned_branch_id = actor_membership.assigned_branch_id

        assigned_branch = None
        if branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            if not assigned_branch_id:
                raise ValidationServiceError(code="BRANCH_REQUIRED", message="An assigned branch is required for single-branch scope.")
            assigned_branch = Branch.objects.for_company(company).filter(id=assigned_branch_id).first()
            if assigned_branch is None:
                raise ValidationServiceError(code="INVALID_BRANCH", message="Assigned branch does not belong to this company.")

        clean_email = (email or "").strip().lower()
        clean_name = (full_name or "").strip()
        if not clean_email or not clean_name:
            raise ValidationServiceError(code="INVALID_USER", message="Email and full name are required.")

        user = User.objects.filter(email=clean_email).first()
        created_new_user = False
        if user is None:
            try:
                validate_password(password)
            except DjangoValidationError as exc:
                raise ValidationServiceError(code="WEAK_PASSWORD", message="Password does not meet security requirements.") from exc
            user = User.objects.create_user(
                email=clean_email,
                password=password,
                full_name=clean_name,
                preferred_language=preferred_language,
            )
            created_new_user = True

        if CompanyMembership.objects.for_company(company).filter(user=user).exists():
            raise ValidationServiceError(code="USER_ALREADY_IN_COMPANY", message="User already belongs to this company.")

        new_membership = CompanyMembership.objects.create(
            company=company,
            user=user,
            role=role,
            custom_role=custom_role,
            branch_scope=branch_scope,
            assigned_branch=assigned_branch,
            custom_permissions=(sorted(set(custom_permissions)) if (custom_permissions is not None and role != CompanyMembership.Role.OWNER) else None),
            is_active=True,
        )

        if allowed_branch_ids is not None:
            new_membership.allowed_branches.set(Branch.objects.for_company(company).filter(id__in=allowed_branch_ids))
        if allowed_warehouse_ids is not None:
            from apps.inventory.models import Warehouse
            new_membership.allowed_warehouses.set(Warehouse.objects.for_company(company).filter(id__in=allowed_warehouse_ids))
        if allowed_cash_account_ids is not None:
            from apps.treasury.models import CashBankAccount
            new_membership.allowed_cash_accounts.set(CashBankAccount.objects.for_company(company).filter(id__in=allowed_cash_account_ids))

        if created_new_user:
            AuditService.log(
                action=AuditLog.Action.USER_CREATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="User",
                target_id=user.id,
                metadata={"email": user.email, "full_name": user.full_name},
                request=request,
            )

        AuditService.log(
            action=AuditLog.Action.MEMBERSHIP_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyMembership",
            target_id=new_membership.id,
            metadata={
                "user_email": user.email,
                "role": new_membership.role,
                "branch_scope": new_membership.branch_scope,
                "assigned_branch_id": str(assigned_branch.id) if assigned_branch else None,
            },
            request=request,
        )
        return new_membership

    @staticmethod
    @transaction.atomic
    def update_company_membership(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        membership_id,
        full_name: str | None = None,
        role: str | None = None,
        custom_role_id=None,
        branch_scope: str | None = None,
        assigned_branch_id=None,
        is_active: bool | None = None,
        new_password: str | None = None,
        reset_to_role_permissions: bool = False,
        actor: User,
        active_branch: Branch | None = None,
        request=None,
    ) -> CompanyMembership:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="Not allowed to manage users.")

        from apps.tenants.subscription_backup import SubscriptionService
        SubscriptionService.assert_within_user_limit(company=company)

        target = (
            CompanyMembership.objects.for_company(company)
            .select_related("user", "assigned_branch")
            .filter(id=membership_id)
            .first()
        )
        if target is None:
            raise NotFoundServiceError(code="MEMBERSHIP_NOT_FOUND", message="User membership not found.")

        if (
            actor_membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH
            and target.assigned_branch_id != actor_membership.assigned_branch_id
        ):
            raise PermissionDeniedError(message="Not allowed to modify users outside your branch.")

        if target.role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
            raise PermissionDeniedError(message="Only a company owner can modify an Owner membership.")

        # Self-deactivation protection: never let a user deactivate their own account
        if target.user_id == actor_membership.user_id and is_active is False:
            AuditService.log(
                action=AuditLog.Action.MEMBERSHIP_UPDATED,
                actor=actor,
                company=company,
                target_type="CompanyMembership",
                target_id=target.id,
                metadata={
                    "email": target.user.email,
                    "rejected": True,
                    "reason": "تم رفض محاولة تعطيل الحساب الشخصي أثناء تسجيل الدخول",
                },
                request=request,
            )
            raise ValidationServiceError(
                code="SELF_DEACTIVATE_FORBIDDEN",
                message="لا يمكنك تعطيل حسابك الشخصي أثناء تسجيل الدخول.",
            )

        # Last-owner protection: never demote or deactivate the last active OWNER
        if target.role == CompanyMembership.Role.OWNER and target.is_active:
            active_owners = (
                CompanyMembership.objects.for_company(company)
                .filter(role=CompanyMembership.Role.OWNER, is_active=True)
                .count()
            )
            if active_owners <= 1:
                if (role is not None and role != CompanyMembership.Role.OWNER) or (is_active is False):
                    AuditService.log(
                        action=AuditLog.Action.MEMBERSHIP_UPDATED,
                        actor=actor,
                        company=company,
                        target_type="CompanyMembership",
                        target_id=target.id,
                        metadata={
                            "email": target.user.email,
                            "rejected": True,
                            "reason": "تم رفض محاولة تعطيل آخر مالك في الشركة أو سحب صلاحياته",
                        },
                        request=request,
                    )
                    raise ValidationServiceError(
                        code="LAST_OWNER_PROTECTED",
                        message="لا يمكن تعطيل آخر مالك في الشركة أو سحب صلاحيات المالك منه.",
                    )

        changes = {}
        if full_name is not None:
            clean_fn = full_name.strip()
            if clean_fn and clean_fn != target.user.full_name:
                changes["full_name"] = {"from": target.user.full_name, "to": clean_fn}
                target.user.full_name = clean_fn
                target.user.save(update_fields=["full_name", "updated_at"])

        if custom_role_id is not None:
            cr = CompanyRole.objects.for_company(company).filter(id=custom_role_id).first()
            if cr is None:
                raise ValidationServiceError(code="INVALID_ROLE", message="الدور المختار غير موجود.")
            if cr.code == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
                raise PermissionDeniedError(message="Only a company owner can assign the Owner role.")
            if cr.code != CompanyMembership.Role.OWNER:
                assert_actor_can_grant_permissions(actor_membership, set(cr.permissions or []) & ALL_PERMISSION_KEYS)
            if target.custom_role_id != cr.id:
                changes["custom_role"] = {"from": str(target.custom_role_id), "to": str(cr.id), "to_name": cr.name}
                target.custom_role = cr
            role = cr.code if cr.code in CompanyMembership.Role.values else CompanyMembership.Role.EMPLOYEE

        if role is not None and role != target.role:
            if role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
                raise PermissionDeniedError(message="Only a company owner can assign the Owner role.")
            changes["role"] = {"from": target.role, "to": role}
            target.role = role

        if reset_to_role_permissions and target.custom_permissions is not None:
            changes["custom_permissions"] = "reset_to_role"
            target.custom_permissions = None

        new_scope = branch_scope if branch_scope is not None else target.branch_scope
        if actor_membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            new_scope = CompanyMembership.BranchScope.SINGLE_BRANCH
            assigned_branch_id = actor_membership.assigned_branch_id

        if new_scope != target.branch_scope:
            changes["branch_scope"] = {"from": target.branch_scope, "to": new_scope}
            target.branch_scope = new_scope

        if target.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            branch_lookup_id = assigned_branch_id if assigned_branch_id is not None else target.assigned_branch_id
            if not branch_lookup_id:
                raise ValidationServiceError(code="BRANCH_REQUIRED", message="An assigned branch is required for single-branch scope.")
            branch = Branch.objects.for_company(company).filter(id=branch_lookup_id).first()
            if branch is None:
                raise ValidationServiceError(code="INVALID_BRANCH", message="Assigned branch does not belong to this company.")
            if target.assigned_branch_id != branch.id:
                changes["assigned_branch_id"] = {
                    "from": str(target.assigned_branch_id) if target.assigned_branch_id else None,
                    "to": str(branch.id),
                }
                target.assigned_branch = branch
        else:
            if target.assigned_branch_id is not None:
                changes["assigned_branch_id"] = {"from": str(target.assigned_branch_id), "to": None}
                target.assigned_branch = None

        if is_active is not None and is_active != target.is_active:
            if target.id == actor_membership.id and not is_active:
                raise ValidationServiceError(code="CANNOT_DEACTIVATE_SELF", message="You cannot deactivate your own membership.")
            changes["is_active"] = {"from": target.is_active, "to": is_active}
            target.is_active = is_active

        if changes:
            target.save(update_fields=["role", "custom_role", "custom_permissions", "branch_scope", "assigned_branch", "is_active", "updated_at"])
            AuditService.log(
                action=AuditLog.Action.MEMBERSHIP_UPDATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="CompanyMembership",
                target_id=target.id,
                metadata=changes,
                request=request,
            )

        if new_password:
            target.user.set_password(new_password)
            target.user.save(update_fields=["password", "updated_at"])
            AuditService.log(
                action=AuditLog.Action.USER_PASSWORD_RESET,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="User",
                target_id=target.user_id,
                metadata={"user_email": target.user.email},
                request=request,
            )

        return target

    @staticmethod
    def get_permissions_catalog(*, company: Company, actor_membership: CompanyMembership) -> dict:
        if not membership_has_permission(actor_membership, "user.view"):
            raise PermissionDeniedError(message="Not allowed to view user permissions.")
        from apps.inventory.models import Warehouse
        from apps.treasury.models import CashBankAccount

        branches = [
            {"id": str(b.id), "code": b.code, "name": b.name}
            for b in Branch.objects.for_company(company).filter(is_active=True).order_by("created_at")
        ]
        warehouses = [
            {"id": str(w.id), "code": w.code, "name": w.name, "branch_id": str(w.branch_id)}
            for w in Warehouse.objects.for_company(company).filter(is_active=True).order_by("name")
        ]
        cash_accounts = [
            {
                "id": str(c.id),
                "code": c.code,
                "name": c.name,
                "kind": c.kind,
                "currency": c.currency,
                "branch_id": str(c.branch_id),
            }
            for c in CashBankAccount.objects.for_company(company).filter(is_active=True).order_by("name")
        ]
        role_templates = {
            role_code: sorted(perms)
            for role_code, perms in ROLE_PERMISSIONS.items()
        }
        return {
            "sections": PERMISSION_MATRIX_SECTIONS,
            "role_templates": role_templates,
            "branches": branches,
            "warehouses": warehouses,
            "cash_accounts": cash_accounts,
        }

    @staticmethod
    def get_membership_permissions(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        membership_id,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.view"):
            raise PermissionDeniedError(message="Not allowed to view user permissions.")
        target = (
            CompanyMembership.objects.for_company(company)
            .select_related("user", "assigned_branch")
            .prefetch_related("allowed_branches", "allowed_warehouses", "allowed_cash_accounts")
            .filter(id=membership_id)
            .first()
        )
        if target is None:
            raise NotFoundServiceError(code="MEMBERSHIP_NOT_FOUND", message="User membership not found.")

        active_owners = (
            CompanyMembership.objects.for_company(company)
            .filter(role=CompanyMembership.Role.OWNER, is_active=True)
            .count()
        )
        is_last_owner = target.role == CompanyMembership.Role.OWNER and target.is_active and active_owners <= 1
        return {
            "membership_id": str(target.id),
            "user_id": str(target.user_id),
            "email": target.user.email,
            "full_name": target.user.full_name,
            "role": target.role,
            "is_active": target.is_active,
            "is_owner": target.role == CompanyMembership.Role.OWNER,
            "is_last_owner": is_last_owner,
            "is_customized": target.custom_permissions is not None,
            "permissions": sorted(get_effective_permissions(target)),
            "branch_scope": target.branch_scope,
            "assigned_branch_id": str(target.assigned_branch_id) if target.assigned_branch_id else None,
            "allowed_branch_ids": [str(b.id) for b in target.allowed_branches.all()],
            "allowed_warehouse_ids": [str(w.id) for w in target.allowed_warehouses.all()],
            "allowed_cash_account_ids": [str(c.id) for c in target.allowed_cash_accounts.all()],
        }

    @staticmethod
    @transaction.atomic
    def update_membership_permissions(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        membership_id,
        permissions: list[str] | None = None,
        allowed_branch_ids: list | None = None,
        allowed_warehouse_ids: list | None = None,
        allowed_cash_account_ids: list | None = None,
        template_role: str | None = None,
        reset_to_role: bool = False,
        actor: User,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="Not allowed to manage user permissions.")

        target = (
            CompanyMembership.objects.for_company(company)
            .select_related("user", "assigned_branch")
            .prefetch_related("allowed_branches", "allowed_warehouses", "allowed_cash_accounts")
            .filter(id=membership_id)
            .first()
        )
        if target is None:
            raise NotFoundServiceError(code="MEMBERSHIP_NOT_FOUND", message="User membership not found.")

        if target.role == CompanyMembership.Role.OWNER:
            raise ValidationServiceError(
                code="OWNER_PERMISSIONS_LOCKED",
                message="المالك يمتلك جميع الصلاحيات دائماً ولا يمكن تقييد أو سحب صلاحياته.",
            )

        from apps.inventory.models import Warehouse
        from apps.treasury.models import CashBankAccount

        before_perms = get_effective_permissions(target)
        before_branches = sorted(str(b.id) for b in target.allowed_branches.all())
        before_warehouses = sorted(str(w.id) for w in target.allowed_warehouses.all())
        before_cash = sorted(str(c.id) for c in target.allowed_cash_accounts.all())

        if reset_to_role:
            target.custom_permissions = None
        elif template_role is not None:
            if template_role not in ROLE_PERMISSIONS:
                raise ValidationServiceError(code="INVALID_TEMPLATE_ROLE", message="Invalid role template.")
            if template_role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
                raise PermissionDeniedError(message="Only a company owner can apply the Owner template.")
            tpl_set = get_role_permissions(template_role)
            assert_actor_can_grant_permissions(actor_membership, tpl_set)
            target.custom_permissions = sorted(tpl_set)
        elif permissions is not None:
            invalid = [p for p in permissions if p not in ALL_PERMISSION_KEYS]
            if invalid:
                raise ValidationServiceError(
                    code="INVALID_PERMISSIONS",
                    message=f"Unknown permission keys: {', '.join(invalid[:5])}",
                )
            perm_set = set(permissions)
            assert_actor_can_grant_permissions(actor_membership, perm_set)
            target.custom_permissions = sorted(perm_set)

        target.save(update_fields=["custom_permissions", "updated_at"])

        scope_changes = {}
        if allowed_branch_ids is not None:
            valid_branches = list(Branch.objects.for_company(company).filter(id__in=allowed_branch_ids))
            target.allowed_branches.set(valid_branches)
            after_branches = sorted(str(b.id) for b in valid_branches)
            if after_branches != before_branches:
                scope_changes["allowed_branches"] = {"from": before_branches, "to": after_branches}

        if allowed_warehouse_ids is not None:
            valid_whs = list(Warehouse.objects.for_company(company).filter(id__in=allowed_warehouse_ids))
            target.allowed_warehouses.set(valid_whs)
            after_whs = sorted(str(w.id) for w in valid_whs)
            if after_whs != before_warehouses:
                scope_changes["allowed_warehouses"] = {"from": before_warehouses, "to": after_whs}

        if allowed_cash_account_ids is not None:
            valid_cash = list(CashBankAccount.objects.for_company(company).filter(id__in=allowed_cash_account_ids))
            target.allowed_cash_accounts.set(valid_cash)
            after_cash = sorted(str(c.id) for c in valid_cash)
            if after_cash != before_cash:
                scope_changes["allowed_cash_accounts"] = {"from": before_cash, "to": after_cash}

        after_perms = get_effective_permissions(target)
        added = sorted(after_perms - before_perms)
        removed = sorted(before_perms - after_perms)

        if added or removed or scope_changes or template_role:
            AuditService.log(
                action=AuditLog.Action.PERMISSIONS_UPDATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="CompanyMembership",
                target_id=target.id,
                metadata={
                    "target_user_email": target.user.email,
                    "target_user_name": target.user.full_name,
                    "template_role": template_role,
                    "permissions_added": added,
                    "permissions_removed": removed,
                    "scope_changes": scope_changes,
                },
                request=request,
            )

        return UserManagementService.get_membership_permissions(
            company=company,
            actor_membership=actor_membership,
            membership_id=target.id,
        )

    @staticmethod
    @transaction.atomic
    def copy_membership_permissions(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        membership_id,
        source_membership_id,
        actor: User,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="Not allowed to manage user permissions.")

        source = (
            CompanyMembership.objects.for_company(company)
            .select_related("user")
            .prefetch_related("allowed_branches", "allowed_warehouses", "allowed_cash_accounts")
            .filter(id=source_membership_id)
            .first()
        )
        if source is None:
            raise NotFoundServiceError(code="SOURCE_MEMBERSHIP_NOT_FOUND", message="Source user membership not found.")

        source_perms = sorted(get_effective_permissions(source))
        source_branches = [b.id for b in source.allowed_branches.all()]
        source_whs = [w.id for w in source.allowed_warehouses.all()]
        source_cash = [c.id for c in source.allowed_cash_accounts.all()]

        result = UserManagementService.update_membership_permissions(
            company=company,
            actor_membership=actor_membership,
            membership_id=membership_id,
            permissions=source_perms,
            allowed_branch_ids=source_branches,
            allowed_warehouse_ids=source_whs,
            allowed_cash_account_ids=source_cash,
            actor=actor,
            active_branch=active_branch,
            request=request,
        )
        AuditService.log(
            action=AuditLog.Action.PERMISSIONS_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyMembership",
            target_id=membership_id,
            metadata={
                "copied_from_membership_id": str(source.id),
                "copied_from_email": source.user.email,
                "target_user_email": result["email"],
            },
            request=request,
        )
        return result
