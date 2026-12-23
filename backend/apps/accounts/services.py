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
from apps.core.permissions import get_role_permissions, membership_has_permission
from apps.tenants.models import Branch, Company, CompanyMembership
from apps.tenants.services import BranchService


class AuthService:
    @staticmethod
    def _resolve_initial_branch(membership: CompanyMembership) -> Branch | None:
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            if membership.assigned_branch and membership.assigned_branch.is_active:
                return membership.assigned_branch
            return None
        return (
            Branch.objects.for_company(membership.company)
            .filter(is_active=True)
            .order_by("created_at")
            .first()
        )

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
        if not memberships:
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

        if len(memberships) == 1:
            m = memberships[0]
            branch = AuthService._resolve_initial_branch(m)
            request.session["active_company_id"] = str(m.company_id)
            if branch:
                request.session["active_branch_id"] = str(branch.id)
            request.tenant_company = m.company
            request.tenant_branch = branch
            request.tenant_membership = m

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
        if branch:
            request.session["active_branch_id"] = str(branch.id)
        else:
            request.session.pop("active_branch_id", None)

        request.tenant_company = membership.company
        request.tenant_branch = branch
        request.tenant_membership = membership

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
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            if str(membership.assigned_branch_id) != str(branch_id):
                raise PermissionDeniedError(
                    code="BRANCH_SCOPE_RESTRICTED",
                    message="Your account is restricted to a single branch.",
                )

        branch = Branch.objects.for_company(company).filter(id=branch_id, is_active=True).first()
        if branch is None:
            raise PermissionDeniedError(
                code="BRANCH_ACCESS_DENIED",
                message="Branch is not accessible in the current company.",
            )

        previous_branch_id = str(request.tenant_branch.id) if request.tenant_branch else None
        request.session["active_branch_id"] = str(branch.id)
        request.tenant_branch = branch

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
        if active_company and active_membership:
            branches = BranchService.list_branches_for_membership(
                company=active_company,
                membership=active_membership,
            ).filter(is_active=True)
            available_branches = [
                {"id": str(b.id), "name": b.name, "code": b.code}
                for b in branches
            ]
            permissions = sorted(get_role_permissions(active_membership.role))

        return {
            "authenticated": True,
            "user": {
                "id": str(user.id),
                "email": user.email,
                "full_name": user.full_name,
                "preferred_language": user.preferred_language,
            },
            "requires_company_selection": active_company is None and len(available_companies) > 1,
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
            "role": active_membership.role if active_membership else None,
            "branch_scope": active_membership.branch_scope if active_membership else None,
            "permissions": permissions,
            "app_version": settings.APP_VERSION,
            "build_date": settings.BUILD_DATE,
        }


class UserManagementService:
    @staticmethod
    def list_company_memberships(*, company: Company, membership: CompanyMembership):
        if not membership_has_permission(membership, "user.view"):
            raise PermissionDeniedError(message="Not allowed to view users.")
        qs = (
            CompanyMembership.objects.for_company(company)
            .select_related("user", "assigned_branch")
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
        actor: User,
        active_branch: Branch | None = None,
        request=None,
    ) -> CompanyMembership:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="Not allowed to manage users.")

        from apps.tenants.subscription_backup import SubscriptionService
        SubscriptionService.assert_within_user_limit(company=company)

        if role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
            raise PermissionDeniedError(message="Only a company owner can assign the Owner role.")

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
            branch_scope=branch_scope,
            assigned_branch=assigned_branch,
            is_active=True,
        )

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
        role: str | None = None,
        branch_scope: str | None = None,
        assigned_branch_id=None,
        is_active: bool | None = None,
        new_password: str | None = None,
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

        changes = {}
        if role is not None and role != target.role:
            if role == CompanyMembership.Role.OWNER and actor_membership.role != CompanyMembership.Role.OWNER:
                raise PermissionDeniedError(message="Only a company owner can assign the Owner role.")
            changes["role"] = {"from": target.role, "to": role}
            target.role = role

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
            target.save(update_fields=["role", "branch_scope", "assigned_branch", "is_active", "updated_at"])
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
