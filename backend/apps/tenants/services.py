from datetime import date
from django.db import IntegrityError, transaction
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import NotFoundServiceError, PermissionDeniedError, ValidationServiceError
from apps.core.money import validate_positive_decimal
from apps.core.permissions import membership_has_permission
from apps.tenants.models import Branch, Company, CompanyMembership, Currency, ExchangeRate


class CompanyService:
    @staticmethod
    @transaction.atomic
    def create_company(*, name: str, code: str, actor=None, request=None) -> Company:
        name = (name or "").strip()
        code = (code or "").strip().upper()
        if not name or not code:
            raise ValidationServiceError(code="INVALID_COMPANY", message="Company name and code are required.")
        try:
            company = Company.objects.create(
                name=name,
                code=code,
                base_currency=Currency.IQD,
                secondary_currency=Currency.USD,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_COMPANY_CODE", message="Company code already exists.") from exc

        AuditService.log(
            action=AuditLog.Action.COMPANY_CREATED,
            actor=actor,
            company=company,
            target_type="Company",
            target_id=company.id,
            metadata={"name": company.name, "code": company.code},
            request=request,
        )
        from apps.accounting.services import ChartOfAccountsService
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        return company

    @staticmethod
    @transaction.atomic
    def update_company(*, company: Company, membership: CompanyMembership, name: str, actor, branch=None, request=None) -> Company:
        if not membership_has_permission(membership, "company.manage"):
            raise PermissionDeniedError(message="Not allowed to update company settings.")
        name = (name or "").strip()
        if not name:
            raise ValidationServiceError(code="INVALID_COMPANY_NAME", message="Company name is required.")
        old_name = company.name
        company.name = name
        company.save(update_fields=["name", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.COMPANY_UPDATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="Company",
            target_id=company.id,
            metadata={"old_name": old_name, "new_name": company.name},
            request=request,
        )
        return company


class ExchangeRateService:
    @staticmethod
    def get_latest_rate(*, company: Company) -> ExchangeRate | None:
        return (
            ExchangeRate.objects.for_company(company)
            .filter(from_currency=Currency.USD, to_currency=Currency.IQD)
            .order_by("-effective_date", "-created_at")
            .first()
        )

    @staticmethod
    def list_rates(*, company: Company, limit: int = 20):
        return (
            ExchangeRate.objects.for_company(company)
            .select_related("created_by")
            .order_by("-effective_date", "-created_at")[:limit]
        )

    @staticmethod
    @transaction.atomic
    def record_rate(
        *,
        company: Company,
        membership: CompanyMembership,
        rate_value,
        effective_date: date,
        actor,
        branch=None,
        request=None,
    ) -> ExchangeRate:
        if not membership_has_permission(membership, "exchange_rate.manage"):
            raise PermissionDeniedError(message="Not allowed to update exchange rate.")

        try:
            decimal_rate = validate_positive_decimal(rate_value)
        except ValueError as exc:
            raise ValidationServiceError(
                code=str(exc),
                message="Exchange rate must be a positive decimal value.",
            ) from exc

        if not isinstance(effective_date, date):
            raise ValidationServiceError(code="INVALID_DATE", message="Effective date is required.")

        rate_obj = ExchangeRate.objects.create(
            company=company,
            from_currency=Currency.USD,
            to_currency=Currency.IQD,
            rate=decimal_rate,
            effective_date=effective_date,
            created_by=actor,
        )
        AuditService.log(
            action=AuditLog.Action.EXCHANGE_RATE_UPDATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="ExchangeRate",
            target_id=rate_obj.id,
            metadata={
                "from_currency": rate_obj.from_currency,
                "to_currency": rate_obj.to_currency,
                "rate": str(rate_obj.rate),
                "effective_date": rate_obj.effective_date.isoformat(),
            },
            request=request,
        )
        return rate_obj


class BranchService:
    @staticmethod
    def list_branches_for_membership(*, company: Company, membership: CompanyMembership):
        qs = Branch.objects.for_company(company).order_by("created_at")
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            return qs.filter(id=membership.assigned_branch_id)
        return qs

    @staticmethod
    def get_branch(*, company: Company, membership: CompanyMembership, branch_id) -> Branch:
        branch = Branch.objects.for_company(company).filter(id=branch_id).first()
        if branch is None:
            raise NotFoundServiceError(code="BRANCH_NOT_FOUND", message="Branch not found.")
        if (
            membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH
            and membership.assigned_branch_id != branch.id
        ):
            raise PermissionDeniedError(message="Not allowed to access this branch.")
        return branch

    @staticmethod
    @transaction.atomic
    def create_branch(
        *,
        company: Company,
        membership: CompanyMembership,
        name: str,
        code: str,
        actor,
        active_branch=None,
        request=None,
    ) -> Branch:
        if not membership_has_permission(membership, "branch.manage"):
            raise PermissionDeniedError(message="Not allowed to create branches.")
        if membership.branch_scope != CompanyMembership.BranchScope.ALL_BRANCHES:
            raise PermissionDeniedError(message="Single-branch users cannot create new branches.")

        name = (name or "").strip()
        code = (code or "").strip().upper()
        if not name or not code:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Branch name and code are required.")

        try:
            branch = Branch.objects.create(company=company, name=name, code=code, is_active=True)
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_BRANCH_CODE", message="Branch code already exists in this company.") from exc

        AuditService.log(
            action=AuditLog.Action.BRANCH_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Branch",
            target_id=branch.id,
            metadata={"name": branch.name, "code": branch.code},
            request=request,
        )
        from apps.inventory.services import WarehouseService
        WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=branch)
        return branch

    @staticmethod
    @transaction.atomic
    def update_branch(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id,
        name: str | None = None,
        is_active: bool | None = None,
        actor=None,
        active_branch=None,
        request=None,
    ) -> Branch:
        if not membership_has_permission(membership, "branch.manage"):
            raise PermissionDeniedError(message="Not allowed to update branches.")

        branch = BranchService.get_branch(company=company, membership=membership, branch_id=branch_id)
        changes = {}

        if name is not None:
            clean_name = name.strip()
            if not clean_name:
                raise ValidationServiceError(code="INVALID_BRANCH_NAME", message="Branch name cannot be empty.")
            if clean_name != branch.name:
                changes["name"] = {"from": branch.name, "to": clean_name}
                branch.name = clean_name

        if is_active is not None and is_active != branch.is_active:
            if not is_active and Branch.objects.for_company(company).filter(is_active=True).exclude(id=branch.id).count() == 0:
                raise ValidationServiceError(code="LAST_ACTIVE_BRANCH", message="Cannot deactivate the last active branch.")
            changes["is_active"] = {"from": branch.is_active, "to": is_active}
            branch.is_active = is_active

        if changes:
            branch.save(update_fields=["name", "is_active", "updated_at"])
            AuditService.log(
                action=AuditLog.Action.BRANCH_UPDATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="Branch",
                target_id=branch.id,
                metadata=changes,
                request=request,
            )
        return branch
