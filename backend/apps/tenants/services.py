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
    def update_company(
        *,
        company: Company,
        membership: CompanyMembership,
        name: str | None = None,
        phone: str | None = None,
        address: str | None = None,
        tax_number: str | None = None,
        default_language: str | None = None,
        invoice_footer_note: str | None = None,
        print_template: str | None = None,
        print_settings: dict | None = None,
        actor,
        branch=None,
        request=None,
    ) -> Company:
        if not membership_has_permission(membership, "company.manage"):
            raise PermissionDeniedError(message="Not allowed to update company settings.")
        changes = {}
        if name is not None:
            clean_name = name.strip()
            if not clean_name:
                raise ValidationServiceError(code="INVALID_COMPANY_NAME", message="Company name is required.")
            if clean_name != company.name:
                changes["name"] = {"from": company.name, "to": clean_name}
                company.name = clean_name
        for field_name, val in [
            ("phone", phone),
            ("address", address),
            ("tax_number", tax_number),
            ("default_language", default_language),
            ("invoice_footer_note", invoice_footer_note),
            ("print_template", print_template),
        ]:
            if val is not None:
                clean_v = val.strip() if isinstance(val, str) else val
                if getattr(company, field_name) != clean_v:
                    changes[field_name] = {"from": getattr(company, field_name), "to": clean_v}
                    setattr(company, field_name, clean_v)
        if isinstance(print_settings, dict):
            from apps.tenants.template_sanitizer import sanitize_print_settings_payload
            clean_ps = sanitize_print_settings_payload(print_settings)
            merged = dict(company.print_settings or {})
            merged.update(clean_ps)
            company.print_settings = merged
            changes["print_settings"] = True
        if changes:
            company.save()
            AuditService.log(
                action=AuditLog.Action.COMPANY_UPDATED,
                actor=actor,
                company=company,
                branch=branch,
                target_type="Company",
                target_id=company.id,
                metadata=changes,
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
        from apps.core.permissions import get_allowed_branch_ids

        qs = Branch.objects.for_company(company).order_by("created_at")
        allowed_ids = get_allowed_branch_ids(company, membership)
        if allowed_ids is not None:
            return qs.filter(id__in=allowed_ids)
        return qs

    @staticmethod
    def get_branch(*, company: Company, membership: CompanyMembership, branch_id) -> Branch:
        from apps.core.permissions import get_allowed_branch_ids

        branch = Branch.objects.for_company(company).filter(id=branch_id).first()
        if branch is None:
            raise NotFoundServiceError(code="BRANCH_NOT_FOUND", message="Branch not found.")
        allowed_ids = get_allowed_branch_ids(company, membership)
        if allowed_ids is not None and branch.id not in allowed_ids:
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

        from apps.tenants.subscription_backup import SubscriptionService
        SubscriptionService.assert_within_branch_limit(company=company)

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
        from apps.treasury.services import TreasurySetupService
        WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=branch)
        TreasurySetupService.ensure_defaults(company=company, actor=actor)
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

    @staticmethod
    @transaction.atomic
    def delete_branch(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id,
        actor=None,
        active_branch=None,
        request=None,
    ) -> None:
        if not membership_has_permission(membership, "branch.manage"):
            raise PermissionDeniedError(message="Not allowed to delete branches.")
        branch = BranchService.get_branch(company=company, membership=membership, branch_id=branch_id)
        if Branch.objects.for_company(company).exclude(id=branch.id).count() == 0:
            raise ValidationServiceError(code="LAST_BRANCH", message="Cannot delete the only branch in the company.")

        from apps.accounting.models import JournalEntry
        from apps.inventory.models import StockMovement
        from apps.purchases.models import PurchaseInvoice
        from apps.sales.models import SalesInvoice
        from apps.treasury.models import TreasuryVoucher

        has_activity = (
            JournalEntry.objects.for_company(company).filter(branch=branch).exists()
            or StockMovement.objects.for_company(company).filter(warehouse__branch=branch).exists()
            or SalesInvoice.objects.for_company(company).filter(branch=branch).exists()
            or PurchaseInvoice.objects.for_company(company).filter(branch=branch).exists()
            or TreasuryVoucher.objects.for_company(company).filter(branch=branch).exists()
            or CompanyMembership.objects.for_company(company).filter(assigned_branch=branch).exists()
        )
        if has_activity:
            raise ValidationServiceError(
                code="BRANCH_IN_USE",
                message="Cannot delete a branch that has transactions or assigned users; deactivate it instead.",
            )

        code = branch.code
        name = branch.name
        bid = branch.id
        branch.delete()
        AuditService.log(
            action=AuditLog.Action.BRANCH_DELETED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Branch",
            target_id=bid,
            metadata={"code": code, "name": name},
            request=request,
        )
