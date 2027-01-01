from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.money import to_decimal, validate_positive_decimal
from apps.core.permissions import membership_has_permission
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.tenants.services import ExchangeRateService

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")
POSTED_STATUSES = [JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED]

DEFAULT_CHART_SPEC = [
    # (code, name, parent_code, account_type, normal_balance, is_postable, system_code)
    ("1000", "الأصول", None, Account.AccountType.ASSET, Account.NormalBalance.DEBIT, False, "ASSETS_ROOT"),
    ("1100", "الأصول المتداولة", "1000", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, False, "CURRENT_ASSETS"),
    ("1101", "الصندوق", "1100", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, True, "CASH"),
    ("1102", "البنك", "1100", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, True, "BANK"),
    ("1103", "ذمم العملاء", "1100", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, True, "AR"),
    ("1104", "المخزون", "1100", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, True, "INVENTORY"),
    ("1105", "ذمم الموظفين", "1100", Account.AccountType.ASSET, Account.NormalBalance.DEBIT, True, "EMPLOYEE_AR"),
    ("2000", "الخصوم", None, Account.AccountType.LIABILITY, Account.NormalBalance.CREDIT, False, "LIABILITIES_ROOT"),
    ("2100", "الخصوم المتداولة", "2000", Account.AccountType.LIABILITY, Account.NormalBalance.CREDIT, False, "CURRENT_LIABILITIES"),
    ("2101", "ذمم الموردين", "2100", Account.AccountType.LIABILITY, Account.NormalBalance.CREDIT, True, "AP"),
    ("3000", "حقوق الملكية", None, Account.AccountType.EQUITY, Account.NormalBalance.CREDIT, False, "EQUITY_ROOT"),
    ("3101", "رأس المال", "3000", Account.AccountType.EQUITY, Account.NormalBalance.CREDIT, True, "CAPITAL"),
    ("3102", "الأرباح المحتجزة", "3000", Account.AccountType.EQUITY, Account.NormalBalance.CREDIT, True, "RETAINED_EARNINGS"),
    ("4000", "الإيرادات", None, Account.AccountType.REVENUE, Account.NormalBalance.CREDIT, False, "REVENUE_ROOT"),
    ("4101", "المبيعات", "4000", Account.AccountType.REVENUE, Account.NormalBalance.CREDIT, True, "SALES"),
    ("5000", "المصروفات", None, Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, False, "EXPENSE_ROOT"),
    ("5101", "المشتريات", "5000", Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, True, "PURCHASES"),
    ("5102", "تكلفة المبيعات", "5000", Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, True, "COGS"),
    ("5103", "المصروفات", "5000", Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, True, "EXPENSES"),
    ("5104", "فروقات أسعار الصرف", "5000", Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, True, "FX_DIFF"),
    ("5106", "عجز/زيادة المخزون", "5000", Account.AccountType.EXPENSE, Account.NormalBalance.DEBIT, True, "INVENTORY_VARIANCE"),
]


class ChartOfAccountsService:
    @staticmethod
    @transaction.atomic
    def ensure_default_chart(*, company: Company, actor=None) -> list[Account]:
        by_code: dict[str, Account] = {
            a.code: a for a in Account.objects.for_company(company)
        }
        created_accounts = []
        for code, name, parent_code, acc_type, normal_bal, is_postable, sys_code in DEFAULT_CHART_SPEC:
            if code in by_code:
                continue
            parent = by_code.get(parent_code) if parent_code else None
            acc = Account.objects.create(
                company=company,
                code=code,
                name=name,
                parent=parent,
                account_type=acc_type,
                normal_balance=normal_bal,
                is_postable=is_postable,
                is_active=True,
                is_system=True,
                system_code=sys_code,
            )
            by_code[code] = acc
            created_accounts.append(acc)
        return created_accounts

    @staticmethod
    def compute_account_balances_iqd(
        *, company: Company, membership: CompanyMembership, branch_id=None, branch_ids: set | None = None
    ) -> dict:
        line_qs = JournalLine.objects.for_company(company).filter(
            entry__status__in=POSTED_STATUSES
        )
        if branch_ids is not None:
            line_qs = line_qs.filter(entry__branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            line_qs = line_qs.filter(entry__branch_id=membership.assigned_branch_id)
        elif branch_id:
            line_qs = line_qs.filter(entry__branch_id=branch_id)

        agg = (
            line_qs.values("account_id")
            .annotate(
                total_debit=Sum("debit_iqd"),
                total_credit=Sum("credit_iqd"),
            )
        )
        direct_map: dict = {}
        for row in agg:
            d = row["total_debit"] or ZERO
            c = row["total_credit"] or ZERO
            direct_map[row["account_id"]] = (d, c)
        return direct_map

    @staticmethod
    def list_accounts_with_balances(
        *, company: Company, membership: CompanyMembership, branch_id=None, branch_ids: set | None = None
    ) -> list[dict]:
        if not membership_has_permission(membership, "accounting.view"):
            raise PermissionDeniedError(message="Not allowed to view chart of accounts.")

        ChartOfAccountsService.ensure_default_chart(company=company)
        accounts = list(Account.objects.for_company(company).select_related("parent").order_by("code"))
        direct_map = ChartOfAccountsService.compute_account_balances_iqd(
            company=company,
            membership=membership,
            branch_id=branch_id,
            branch_ids=branch_ids,
        )

        children_by_parent: dict = {}
        for acc in accounts:
            children_by_parent.setdefault(acc.parent_id, []).append(acc)

        # Recursively roll up debit/credit IQD totals from leaf accounts to group parents
        totals_cache: dict = {}

        def get_totals(acc_id):
            if acc_id in totals_cache:
                return totals_cache[acc_id]
            d, c = direct_map.get(acc_id, (ZERO, ZERO))
            for child in children_by_parent.get(acc_id, []):
                cd, cc = get_totals(child.id)
                d += cd
                c += cc
            totals_cache[acc_id] = (d, c)
            return d, c

        result = []
        for acc in accounts:
            total_debit, total_credit = get_totals(acc.id)
            if acc.normal_balance == Account.NormalBalance.DEBIT:
                balance = (total_debit - total_credit).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            else:
                balance = (total_credit - total_debit).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            result.append(
                {
                    "id": str(acc.id),
                    "code": acc.code,
                    "name": acc.name,
                    "parent_id": str(acc.parent_id) if acc.parent_id else None,
                    "parent_code": acc.parent.code if acc.parent else None,
                    "parent_name": acc.parent.name if acc.parent else None,
                    "account_type": acc.account_type,
                    "normal_balance": acc.normal_balance,
                    "is_postable": acc.is_postable,
                    "is_active": acc.is_active,
                    "is_system": acc.is_system,
                    "system_code": acc.system_code,
                    "debit_total_iqd": str(total_debit.quantize(TWO_PLACES)),
                    "credit_total_iqd": str(total_credit.quantize(TWO_PLACES)),
                    "balance_iqd": str(balance),
                }
            )
        return result

    @staticmethod
    @transaction.atomic
    def create_account(
        *,
        company: Company,
        membership: CompanyMembership,
        code: str,
        name: str,
        parent_id=None,
        account_type: str,
        normal_balance: str,
        is_postable: bool = True,
        actor=None,
        active_branch=None,
        request=None,
    ) -> Account:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to manage accounts.")

        clean_code = (code or "").strip()
        clean_name = (name or "").strip()
        if not clean_code or not clean_name:
            raise ValidationServiceError(code="INVALID_ACCOUNT", message="Account code and name are required.")

        parent = None
        if parent_id:
            parent = Account.objects.for_company(company).filter(id=parent_id).first()
            if parent is None:
                raise ValidationServiceError(code="INVALID_PARENT", message="Parent account not found in this company.")
            if parent.is_postable:
                raise ValidationServiceError(
                    code="PARENT_MUST_BE_GROUP",
                    message="Parent account must be a non-postable group account.",
                )

        try:
            acc = Account.objects.create(
                company=company,
                code=clean_code,
                name=clean_name,
                parent=parent,
                account_type=account_type,
                normal_balance=normal_balance,
                is_postable=is_postable,
                is_active=True,
                is_system=False,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(
                code="DUPLICATE_ACCOUNT_CODE",
                message="An account with this code already exists in this company.",
            ) from exc

        AuditService.log(
            action=AuditLog.Action.ACCOUNT_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Account",
            target_id=acc.id,
            metadata={"code": acc.code, "name": acc.name, "account_type": acc.account_type},
            request=request,
        )
        return acc

    @staticmethod
    @transaction.atomic
    def update_account(
        *,
        company: Company,
        membership: CompanyMembership,
        account_id,
        name: str | None = None,
        code: str | None = None,
        account_type: str | None = None,
        is_active: bool | None = None,
        actor=None,
        active_branch=None,
        request=None,
    ) -> Account:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to manage accounts.")

        acc = Account.objects.for_company(company).filter(id=account_id).first()
        if acc is None:
            raise NotFoundServiceError(code="ACCOUNT_NOT_FOUND", message="Account not found.")

        changes = {}
        if code is not None and code.strip() != acc.code:
            if acc.is_system:
                raise ValidationServiceError(
                    code="SYSTEM_ACCOUNT_PROTECTED",
                    message="System account code cannot be changed.",
                )
            changes["code"] = {"from": acc.code, "to": code.strip()}
            acc.code = code.strip()

        if account_type is not None and account_type != acc.account_type:
            if acc.is_system:
                raise ValidationServiceError(
                    code="SYSTEM_ACCOUNT_PROTECTED",
                    message="System account type cannot be changed.",
                )
            changes["account_type"] = {"from": acc.account_type, "to": account_type}
            acc.account_type = account_type

        if name is not None:
            clean_name = name.strip()
            if not clean_name:
                raise ValidationServiceError(code="INVALID_ACCOUNT_NAME", message="Account name cannot be empty.")
            if clean_name != acc.name:
                changes["name"] = {"from": acc.name, "to": clean_name}
                acc.name = clean_name

        deactivated = False
        if is_active is not None and is_active != acc.is_active:
            changes["is_active"] = {"from": acc.is_active, "to": is_active}
            acc.is_active = is_active
            if not is_active:
                deactivated = True

        if changes:
            try:
                acc.save(update_fields=["code", "name", "account_type", "is_active", "updated_at"])
            except IntegrityError as exc:
                raise ValidationServiceError(
                    code="DUPLICATE_ACCOUNT_CODE",
                    message="Account code already exists in this company.",
                ) from exc

            AuditService.log(
                action=AuditLog.Action.ACCOUNT_DEACTIVATED if deactivated else AuditLog.Action.ACCOUNT_UPDATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="Account",
                target_id=acc.id,
                metadata=changes,
                request=request,
            )
        return acc

    @staticmethod
    @transaction.atomic
    def delete_account(*, company: Company, membership: CompanyMembership, account_id, actor=None, active_branch=None, request=None):
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to manage accounts.")

        acc = Account.objects.for_company(company).filter(id=account_id).first()
        if acc is None:
            raise NotFoundServiceError(code="ACCOUNT_NOT_FOUND", message="Account not found.")
        if acc.is_system:
            raise ValidationServiceError(code="SYSTEM_ACCOUNT_PROTECTED", message="System accounts cannot be deleted.")
        if Account.objects.for_company(company).filter(parent=acc).exists():
            raise ValidationServiceError(code="ACCOUNT_HAS_CHILDREN", message="Cannot delete an account with child accounts.")
        if JournalLine.objects.for_company(company).filter(account=acc, entry__status__in=POSTED_STATUSES).exists():
            raise ValidationServiceError(
                code="ACCOUNT_USED_IN_POSTED_ENTRY",
                message="Accounts used in posted entries cannot be deleted; deactivate instead.",
            )
        if JournalLine.objects.for_company(company).filter(account=acc).exists():
            raise ValidationServiceError(
                code="ACCOUNT_USED_IN_DRAFT_ENTRY",
                message="Account is referenced in a draft entry.",
            )

        acc_code, acc_name, acc_id = acc.code, acc.name, acc.id
        acc.delete()
        AuditService.log(
            action=AuditLog.Action.ACCOUNT_DEACTIVATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Account",
            target_id=acc_id,
            metadata={"deleted": True, "code": acc_code, "name": acc_name},
            request=request,
        )


class JournalEntryService:
    @staticmethod
    def _resolve_branch(*, company: Company, membership: CompanyMembership, branch_id=None, fallback_branch=None) -> Branch:
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            if branch_id and str(branch_id) != str(membership.assigned_branch_id):
                raise PermissionDeniedError(message="Not allowed to operate on another branch.")
            if not membership.assigned_branch or not membership.assigned_branch.is_active:
                raise ValidationServiceError(code="INVALID_BRANCH", message="Assigned branch is inactive.")
            return membership.assigned_branch

        target_id = branch_id or (fallback_branch.id if fallback_branch else None)
        branch = Branch.objects.for_company(company).filter(id=target_id, is_active=True).first()
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Valid active branch is required.")
        return branch

    @staticmethod
    def _next_entry_number(*, company: Company, entry_date: date) -> str:
        prefix = f"JE-{entry_date.year}-"
        last = (
            JournalEntry.objects.select_for_update()
            .for_company(company)
            .filter(entry_number__startswith=prefix)
            .order_by("-entry_number")
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.entry_number.split("-")[-1]) + 1
            except ValueError:
                seq = JournalEntry.objects.for_company(company).filter(entry_number__startswith=prefix).count() + 1
        return f"{prefix}{seq:04d}"

    @staticmethod
    def _resolve_exchange_rate(*, company: Company, currency: str, raw_rate=None) -> Decimal:
        if currency == Currency.IQD:
            return Decimal("1.000000")
        if raw_rate is not None and str(raw_rate).strip() != "":
            try:
                return validate_positive_decimal(raw_rate)
            except ValueError as exc:
                raise ValidationServiceError(
                    code=str(exc),
                    message="Exchange rate must be a positive decimal value.",
                ) from exc
        latest = ExchangeRateService.get_latest_rate(company=company)
        if latest is None:
            raise ValidationServiceError(
                code="EXCHANGE_RATE_REQUIRED",
                message="An exchange rate is required for USD journal entries.",
            )
        return latest.rate

    @staticmethod
    def _validate_and_prepare_lines(*, company: Company, exchange_rate: Decimal, raw_lines: list[dict]) -> list[dict]:
        if not isinstance(raw_lines, list) or len(raw_lines) < 2:
            raise ValidationServiceError(
                code="MINIMUM_TWO_LINES",
                message="A journal entry must contain at least two lines.",
            )

        account_ids = [line.get("account_id") for line in raw_lines]
        accounts_map = {
            str(a.id): a
            for a in Account.objects.for_company(company).filter(id__in=account_ids)
        }

        prepared = []
        for idx, raw in enumerate(raw_lines, start=1):
            acc_id = str(raw.get("account_id") or "")
            acc = accounts_map.get(acc_id)
            if acc is None:
                raise ValidationServiceError(
                    code="ACCOUNT_NOT_FOUND",
                    message="Selected account does not belong to this company.",
                )
            if not acc.is_postable:
                raise ValidationServiceError(
                    code="ACCOUNT_NOT_POSTABLE",
                    message=f"Cannot post to summary/group account {acc.code}.",
                )
            if not acc.is_active:
                raise ValidationServiceError(
                    code="ACCOUNT_INACTIVE",
                    message=f"Cannot post to inactive account {acc.code}.",
                )

            try:
                debit = to_decimal(raw.get("debit", "0")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                credit = to_decimal(raw.get("credit", "0")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(
                    code=str(exc),
                    message="Amounts must be valid Decimal values (float is forbidden).",
                ) from exc

            if debit < ZERO or credit < ZERO:
                raise ValidationServiceError(code="NEGATIVE_AMOUNT", message="Debit and credit cannot be negative.")
            if (debit > ZERO and credit > ZERO) or (debit == ZERO and credit == ZERO):
                raise ValidationServiceError(
                    code="LINE_MUST_BE_DEBIT_OR_CREDIT",
                    message="Each line must have either a positive debit or a positive credit, not both or zero.",
                )

            debit_iqd = (debit * exchange_rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            credit_iqd = (credit * exchange_rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

            party_type = raw.get("party_type") or JournalLine.PartyType.NONE
            if party_type not in JournalLine.PartyType.values:
                raise ValidationServiceError(code="INVALID_PARTY_TYPE", message="Invalid party type.")

            party_name = (raw.get("party_name") or "").strip()
            if acc.system_code == "AR":
                if not party_name:
                    raise ValidationServiceError(
                        code="PARTY_REQUIRED_FOR_CONTROL_ACCOUNT",
                        message="الترحيل على حساب ذمم العملاء (1103) يتطلب تحديد اسم العميل لضمان مطابقة ميزان المراجعة مع كشف الحساب.",
                    )
                if party_type == JournalLine.PartyType.NONE:
                    party_type = JournalLine.PartyType.CUSTOMER
            elif acc.system_code == "AP":
                if not party_name:
                    raise ValidationServiceError(
                        code="PARTY_REQUIRED_FOR_CONTROL_ACCOUNT",
                        message="الترحيل على حساب ذمم الموردين (2101) يتطلب تحديد اسم المورد لضمان مطابقة ميزان المراجعة مع كشف الحساب.",
                    )
                if party_type == JournalLine.PartyType.NONE:
                    party_type = JournalLine.PartyType.SUPPLIER

            movement_type = raw.get("movement_type") or JournalLine.MovementType.GENERAL
            if movement_type not in JournalLine.MovementType.values:
                raise ValidationServiceError(code="INVALID_MOVEMENT_TYPE", message="Invalid movement type.")

            prepared.append(
                {
                    "line_order": idx,
                    "account": acc,
                    "party_type": party_type,
                    "party_name": party_name,
                    "movement_type": movement_type,
                    "debit": debit,
                    "credit": credit,
                    "debit_iqd": debit_iqd,
                    "credit_iqd": credit_iqd,
                    "description": (raw.get("description") or "").strip(),
                }
            )
        return prepared

    @staticmethod
    def _assert_balanced(lines_data: list[dict]) -> None:
        total_debit = sum((l["debit"] for l in lines_data), ZERO)
        total_credit = sum((l["credit"] for l in lines_data), ZERO)
        total_debit_iqd = sum((l["debit_iqd"] for l in lines_data), ZERO)
        total_credit_iqd = sum((l["credit_iqd"] for l in lines_data), ZERO)
        if total_debit <= ZERO or total_debit != total_credit or total_debit_iqd != total_credit_iqd:
            raise ValidationServiceError(
                code="ENTRY_UNBALANCED",
                message="Journal entry is not balanced. Total debit must equal total credit in both entry currency and IQD equivalent.",
            )

    @staticmethod
    def _get_entry_for_membership(*, company: Company, membership: CompanyMembership, entry_id) -> JournalEntry:
        qs = JournalEntry.objects.for_company(company).select_related(
            "branch", "created_by", "posted_by", "reversed_entry"
        ).prefetch_related("lines__account")
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        entry = qs.filter(id=entry_id).first()
        if entry is None:
            raise NotFoundServiceError(code="ENTRY_NOT_FOUND", message="Journal entry not found.")
        return entry

    @staticmethod
    def list_entries(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id=None,
        branch_ids: set | None = None,
        entry_date: date | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        entry_type: str | None = None,
        status: str | None = None,
        search: str | None = None,
    ):
        if not membership_has_permission(membership, "accounting.view"):
            raise PermissionDeniedError(message="Not allowed to view journal entries.")

        qs = (
            JournalEntry.objects.for_company(company)
            .select_related("branch", "created_by", "posted_by", "reversed_entry")
            .prefetch_related("lines__account")
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        elif branch_id:
            qs = qs.filter(branch_id=branch_id)

        if entry_date:
            qs = qs.filter(entry_date=entry_date)
        if date_from:
            qs = qs.filter(entry_date__gte=date_from)
        if date_to:
            qs = qs.filter(entry_date__lte=date_to)
        if entry_type:
            qs = qs.filter(entry_type=entry_type)
        if status:
            qs = qs.filter(status=status)
        if search:
            term = search.strip()
            qs = qs.filter(
                Q(entry_number__icontains=term)
                | Q(description__icontains=term)
                | Q(source_reference__icontains=term)
                | Q(lines__account__name__icontains=term)
                | Q(lines__account__code__icontains=term)
                | Q(lines__party_name__icontains=term)
            ).distinct()

        return qs.order_by("-entry_date", "-created_at")

    @staticmethod
    def get_entry(*, company: Company, membership: CompanyMembership, entry_id) -> JournalEntry:
        if not membership_has_permission(membership, "accounting.view"):
            raise PermissionDeniedError(message="Not allowed to view journal entries.")
        return JournalEntryService._get_entry_for_membership(
            company=company, membership=membership, entry_id=entry_id
        )

    @staticmethod
    @transaction.atomic
    def create_entry(
        *,
        company: Company,
        membership: CompanyMembership,
        entry_date: date,
        currency: str,
        exchange_rate=None,
        entry_type: str,
        description: str,
        lines: list[dict],
        branch_id=None,
        source_module: str = "",
        source_reference: str = "",
        auto_post: bool = False,
        actor,
        active_branch=None,
        request=None,
    ) -> JournalEntry:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to create journal entries.")
        if entry_type == JournalEntry.EntryType.REVERSAL:
            raise ValidationServiceError(
                code="USE_REVERSE_ENDPOINT",
                message="Reversal entries must be created via the reverse action on a posted entry.",
            )

        branch = JournalEntryService._resolve_branch(
            company=company,
            membership=membership,
            branch_id=branch_id,
            fallback_branch=active_branch,
        )
        resolved_rate = JournalEntryService._resolve_exchange_rate(
            company=company, currency=currency, raw_rate=exchange_rate
        )
        prepared_lines = JournalEntryService._validate_and_prepare_lines(
            company=company, exchange_rate=resolved_rate, raw_lines=lines
        )

        if auto_post:
            JournalEntryService._assert_balanced(prepared_lines)
            if (source_module or "").strip().upper() in ("", "MANUAL", "ACCOUNTING"):
                for ld in prepared_lines:
                    acc = ld["account"]
                    if acc.system_code in ("AR", "AP", "EMPLOYEE_AR") or acc.code in ("1103", "1105", "2101", "2201"):
                        if ld.get("party_type", "NONE") == "NONE" or not (ld.get("party_name") or "").strip():
                            raise ValidationServiceError(
                                code="AR_AP_PARTY_REQUIRED",
                                message="يجب تحديد طرف (عميل أو مورد أو موظف) لحساب الذمم قبل ترحيل القيد.",
                            )

        entry_number = JournalEntryService._next_entry_number(company=company, entry_date=entry_date)
        now = timezone.now()
        entry = JournalEntry.objects.create(
            company=company,
            branch=branch,
            entry_number=entry_number,
            entry_date=entry_date,
            currency=currency,
            exchange_rate=resolved_rate,
            entry_type=entry_type,
            description=(description or "").strip(),
            status=JournalEntry.Status.DRAFT,
            source_module=(source_module or "").strip(),
            source_reference=(source_reference or "").strip(),
            created_by=actor,
            posted_by=None,
            posted_at=None,
        )

        JournalLine.objects.bulk_create(
            [
                JournalLine(
                    company=company,
                    entry=entry,
                    **line_dict,
                )
                for line_dict in prepared_lines
            ]
        )

        if auto_post:
            entry.status = JournalEntry.Status.POSTED
            entry.posted_by = actor
            entry.posted_at = now
            entry.save(update_fields=["status", "posted_by", "posted_at", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.JOURNAL_POSTED if auto_post else AuditLog.Action.JOURNAL_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="JournalEntry",
            target_id=entry.id,
            metadata={
                "entry_number": entry.entry_number,
                "currency": entry.currency,
                "exchange_rate": str(entry.exchange_rate),
                "entry_type": entry.entry_type,
                "status": entry.status,
            },
            request=request,
        )
        return JournalEntryService.get_entry(company=company, membership=membership, entry_id=entry.id)

    @staticmethod
    @transaction.atomic
    def update_draft_entry(
        *,
        company: Company,
        membership: CompanyMembership,
        entry_id,
        entry_date: date | None = None,
        currency: str | None = None,
        exchange_rate=None,
        entry_type: str | None = None,
        description: str | None = None,
        lines: list[dict] | None = None,
        actor,
        request=None,
    ) -> JournalEntry:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to modify journal entries.")

        entry = JournalEntryService._get_entry_for_membership(
            company=company, membership=membership, entry_id=entry_id
        )
        if entry.status != JournalEntry.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_ENTRY_IMMUTABLE",
                message="لا يمكن تعديل قيد مرحّل أو معكوس. استخدم القيد العكسي ثم قيداً جديداً موثقاً للتصحيح.",
                status_code=400,
            )

        if entry_date is not None:
            entry.entry_date = entry_date
        if entry_type is not None:
            if entry_type == JournalEntry.EntryType.REVERSAL:
                raise ValidationServiceError(code="INVALID_ENTRY_TYPE", message="Cannot set type to REVERSAL.")
            entry.entry_type = entry_type
        if description is not None:
            entry.description = description.strip()
        if currency is not None:
            entry.currency = currency

        resolved_rate = JournalEntryService._resolve_exchange_rate(
            company=company,
            currency=entry.currency,
            raw_rate=exchange_rate if exchange_rate is not None else (entry.exchange_rate if entry.currency == Currency.USD else None),
        )
        entry.exchange_rate = resolved_rate

        if lines is not None:
            prepared_lines = JournalEntryService._validate_and_prepare_lines(
                company=company, exchange_rate=resolved_rate, raw_lines=lines
            )
            entry.lines.all().delete()
            JournalLine.objects.bulk_create(
                [JournalLine(company=company, entry=entry, **l) for l in prepared_lines]
            )

        entry.save()
        AuditService.log(
            action=AuditLog.Action.JOURNAL_UPDATED,
            actor=actor,
            company=company,
            branch=entry.branch,
            target_type="JournalEntry",
            target_id=entry.id,
            metadata={"entry_number": entry.entry_number},
            request=request,
        )
        return JournalEntryService.get_entry(company=company, membership=membership, entry_id=entry.id)

    @staticmethod
    @transaction.atomic
    def delete_draft_entry(*, company: Company, membership: CompanyMembership, entry_id, actor, request=None) -> None:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to delete journal entries.")

        entry = JournalEntryService._get_entry_for_membership(
            company=company, membership=membership, entry_id=entry_id
        )
        if entry.status != JournalEntry.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_ENTRY_IMMUTABLE",
                message="لا يمكن حذف قيد مرحّل أو معكوس. استخدم القيد العكسي بدلاً من الحذف.",
                status_code=400,
            )

        num, branch, eid = entry.entry_number, entry.branch, entry.id
        entry.delete()
        AuditService.log(
            action=AuditLog.Action.JOURNAL_DELETED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="JournalEntry",
            target_id=eid,
            metadata={"entry_number": num},
            request=request,
        )

    @staticmethod
    @transaction.atomic
    def post_entry(*, company: Company, membership: CompanyMembership, entry_id, actor, request=None) -> JournalEntry:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to post journal entries.")

        entry = JournalEntryService._get_entry_for_membership(
            company=company, membership=membership, entry_id=entry_id
        )
        if entry.status != JournalEntry.Status.DRAFT:
            raise ValidationServiceError(code="ALREADY_POSTED", message="Only draft entries can be posted.")

        db_lines = list(entry.lines.select_related("account").all())
        if len(db_lines) < 2:
            raise ValidationServiceError(code="MINIMUM_TWO_LINES", message="At least two lines are required.")

        lines_data = []
        for l in db_lines:
            if not l.account.is_postable:
                raise ValidationServiceError(code="ACCOUNT_NOT_POSTABLE", message=f"Account {l.account.code} is not postable.")
            if not l.account.is_active:
                raise ValidationServiceError(code="ACCOUNT_INACTIVE", message=f"Account {l.account.code} is inactive.")
            lines_data.append(
                {
                    "debit": l.debit,
                    "credit": l.credit,
                    "debit_iqd": l.debit_iqd,
                    "credit_iqd": l.credit_iqd,
                }
            )
        JournalEntryService._assert_balanced(lines_data)
        if (entry.source_module or "").strip().upper() in ("", "MANUAL", "ACCOUNTING"):
            for l in db_lines:
                if l.account.system_code in ("AR", "AP", "EMPLOYEE_AR") or l.account.code in ("1103", "1105", "2101", "2201"):
                    if l.party_type == JournalLine.PartyType.NONE or not (l.party_name or "").strip():
                        raise ValidationServiceError(
                            code="AR_AP_PARTY_REQUIRED",
                            message="يجب تحديد طرف (عميل أو مورد أو موظف) لحساب الذمم قبل ترحيل القيد.",
                        )

        entry.status = JournalEntry.Status.POSTED
        entry.posted_by = actor
        entry.posted_at = timezone.now()
        entry.save(update_fields=["status", "posted_by", "posted_at", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.JOURNAL_POSTED,
            actor=actor,
            company=company,
            branch=entry.branch,
            target_type="JournalEntry",
            target_id=entry.id,
            metadata={"entry_number": entry.entry_number},
            request=request,
        )
        return JournalEntryService.get_entry(company=company, membership=membership, entry_id=entry.id)

    @staticmethod
    @transaction.atomic
    def reverse_entry(
        *,
        company: Company,
        membership: CompanyMembership,
        entry_id,
        reversal_date: date | None = None,
        description: str | None = None,
        actor,
        request=None,
    ) -> JournalEntry:
        if not membership_has_permission(membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to reverse journal entries.")

        original = JournalEntryService._get_entry_for_membership(
            company=company, membership=membership, entry_id=entry_id
        )
        if original.status == JournalEntry.Status.REVERSED:
            raise ValidationServiceError(
                code="ALREADY_REVERSED",
                message="This journal entry has already been reversed.",
            )
        if original.status != JournalEntry.Status.POSTED:
            raise ValidationServiceError(
                code="ONLY_POSTED_CAN_BE_REVERSED",
                message="Only posted journal entries can be reversed.",
            )

        rev_date = reversal_date or timezone.localdate()
        rev_number = JournalEntryService._next_entry_number(company=company, entry_date=rev_date)
        now = timezone.now()

        reversal = JournalEntry.objects.create(
            company=company,
            branch=original.branch,
            entry_number=rev_number,
            entry_date=rev_date,
            currency=original.currency,
            exchange_rate=original.exchange_rate,
            entry_type=JournalEntry.EntryType.REVERSAL,
            description=(description or f"قيد عكسي للقيد {original.entry_number}").strip(),
            status=JournalEntry.Status.DRAFT,
            source_module="REVERSAL",
            source_reference=original.entry_number,
            reversed_entry=original,
            created_by=actor,
            posted_by=None,
            posted_at=None,
        )

        orig_lines = list(original.lines.all())
        JournalLine.objects.bulk_create(
            [
                JournalLine(
                    company=company,
                    entry=reversal,
                    line_order=l.line_order,
                    account=l.account,
                    party_type=l.party_type,
                    party_name=l.party_name,
                    movement_type=JournalLine.MovementType.REVERSAL,
                    debit=l.credit,
                    credit=l.debit,
                    debit_iqd=l.credit_iqd,
                    credit_iqd=l.debit_iqd,
                    description=l.description,
                )
                for l in orig_lines
            ]
        )

        reversal.status = JournalEntry.Status.POSTED
        reversal.posted_by = actor
        reversal.posted_at = now
        reversal.save(update_fields=["status", "posted_by", "posted_at", "updated_at"])

        original.status = JournalEntry.Status.REVERSED
        original.save(update_fields=["status", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.JOURNAL_REVERSED,
            actor=actor,
            company=company,
            branch=original.branch,
            target_type="JournalEntry",
            target_id=original.id,
            metadata={
                "original_entry_number": original.entry_number,
                "reversal_entry_number": reversal.entry_number,
                "reversal_entry_id": str(reversal.id),
            },
            request=request,
        )
        return JournalEntryService.get_entry(company=company, membership=membership, entry_id=reversal.id)

    @staticmethod
    @transaction.atomic
    def create_system_entry(
        *,
        company: Company,
        branch: Branch,
        entry_date: date,
        entry_type: str,
        description: str,
        lines: list[dict],
        source_module: str,
        source_reference: str,
        actor,
        currency: str = Currency.IQD,
        exchange_rate: Decimal | None = None,
        request=None,
    ) -> JournalEntry:
        """Creates and posts a balanced journal entry generated by an authorized operational module."""
        resolved_rate = Decimal("1.000000") if currency == Currency.IQD else (exchange_rate or Decimal("1.000000"))
        prepared_lines = JournalEntryService._validate_and_prepare_lines(
            company=company, exchange_rate=resolved_rate, raw_lines=lines
        )
        JournalEntryService._assert_balanced(prepared_lines)

        entry_number = JournalEntryService._next_entry_number(company=company, entry_date=entry_date)
        now = timezone.now()
        entry = JournalEntry.objects.create(
            company=company,
            branch=branch,
            entry_number=entry_number,
            entry_date=entry_date,
            currency=currency,
            exchange_rate=resolved_rate,
            entry_type=entry_type,
            description=(description or "").strip(),
            status=JournalEntry.Status.DRAFT,
            source_module=source_module,
            source_reference=source_reference,
            created_by=actor,
            posted_by=None,
            posted_at=None,
        )
        JournalLine.objects.bulk_create(
            [JournalLine(company=company, entry=entry, **line_dict) for line_dict in prepared_lines]
        )
        entry.status = JournalEntry.Status.POSTED
        entry.posted_by = actor
        entry.posted_at = now
        entry.save(update_fields=["status", "posted_by", "posted_at", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.JOURNAL_POSTED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="JournalEntry",
            target_id=entry.id,
            metadata={
                "entry_number": entry.entry_number,
                "source_module": source_module,
                "source_reference": source_reference,
            },
            request=request,
        )
        return entry

    @staticmethod
    def get_daily_journal(
        *,
        company: Company,
        membership: CompanyMembership,
        target_date: date | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        branch_ids: set | None = None,
        entry_type: str | None = None,
        search: str | None = None,
        all_dates: bool = False,
    ) -> dict:
        if not membership_has_permission(membership, "accounting.view"):
            raise PermissionDeniedError(message="Not allowed to view daily journal.")

        base_qs = (
            JournalLine.objects.for_company(company)
            .filter(entry__status__in=POSTED_STATUSES)
            .select_related("entry", "entry__branch", "account")
        )

        if branch_ids is not None:
            base_qs = base_qs.filter(entry__branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            base_qs = base_qs.filter(entry__branch_id=membership.assigned_branch_id)
        elif branch_id:
            base_qs = base_qs.filter(entry__branch_id=branch_id)

        # Default to the latest date that actually has entries (unless user is searching or explicitly cleared date)
        effective_date = target_date
        if effective_date is None and date_from is None and date_to is None and not all_dates and not (search and search.strip()):
            latest_line = base_qs.order_by("-entry__entry_date").values_list("entry__entry_date", flat=True).first()
            effective_date = latest_line or timezone.localdate()

        line_qs = base_qs
        if date_from or date_to:
            if date_from:
                line_qs = line_qs.filter(entry__entry_date__gte=date_from)
            if date_to:
                line_qs = line_qs.filter(entry__entry_date__lte=date_to)
        elif effective_date:
            line_qs = line_qs.filter(entry__entry_date=effective_date)
        if entry_type:
            if entry_type == JournalEntry.EntryType.MANUAL:
                line_qs = line_qs.filter(
                    entry__entry_type=JournalEntry.EntryType.MANUAL,
                    entry__source_module__in=["", "MANUAL", "ACCOUNTING"],
                )
            else:
                line_qs = line_qs.filter(entry__entry_type=entry_type)
        if search:
            term = search.strip()
            line_qs = line_qs.filter(
                Q(entry__entry_number__icontains=term)
                | Q(entry__description__icontains=term)
                | Q(account__name__icontains=term)
                | Q(account__code__icontains=term)
                | Q(party_name__icontains=term)
                | Q(description__icontains=term)
            )

        lines = list(line_qs.order_by("entry__entry_date", "entry__created_at", "line_order"))

        # Separate IQD and USD native totals (NEVER mix currencies into one sum!)
        iqd_debit_total = ZERO
        iqd_credit_total = ZERO
        usd_debit_total = ZERO
        usd_credit_total = ZERO
        entry_ids = set()

        movements = []
        for l in lines:
            entry = l.entry
            entry_ids.add(entry.id)
            is_usd = entry.currency == Currency.USD
            if is_usd:
                usd_debit_total += l.debit
                usd_credit_total += l.credit
            else:
                iqd_debit_total += l.debit
                iqd_credit_total += l.credit

            ts = entry.posted_at or entry.created_at
            movements.append(
                {
                    "id": str(l.id),
                    "entry_id": str(entry.id),
                    "entry_number": entry.entry_number,
                    "entry_date": entry.entry_date.isoformat(),
                    "time": timezone.localtime(ts).strftime("%H:%M"),
                    "entry_type": entry.entry_type,
                    "entry_status": entry.status,
                    "branch_id": str(entry.branch_id),
                    "branch_name": entry.branch.name,
                    "currency": entry.currency,
                    "exchange_rate": str(entry.exchange_rate),
                    "movement_type": l.movement_type,
                    "account_id": str(l.account_id),
                    "account_code": l.account.code,
                    "account_name": l.account.name,
                    "account_type": l.account.account_type,
                    "party_type": l.party_type,
                    "party_name": l.party_name,
                    "description": l.description or entry.description,
                    "debit_iqd": str(l.debit) if not is_usd else "0.00",
                    "credit_iqd": str(l.credit) if not is_usd else "0.00",
                    "debit_usd": str(l.debit) if is_usd else "0.00",
                    "credit_usd": str(l.credit) if is_usd else "0.00",
                    "debit_iqd_equivalent": str(l.debit_iqd),
                    "credit_iqd_equivalent": str(l.credit_iqd),
                }
            )

        # Real Cash account balance (IQD equivalent) from posted lines
        cash_account = Account.objects.for_company(company).filter(system_code="CASH").first()
        cash_balance_iqd = ZERO
        if cash_account:
            balances = ChartOfAccountsService.compute_account_balances_iqd(
                company=company,
                membership=membership,
                branch_id=branch_id,
                branch_ids=branch_ids,
            )
            cd, cc = balances.get(cash_account.id, (ZERO, ZERO))
            cash_balance_iqd = (cd - cc).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        return {
            "date": effective_date.isoformat() if effective_date else None,
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "movements_count": len(movements),
            "entries_count": len(entry_ids),
            "totals": {
                "iqd_debit": str(iqd_debit_total.quantize(TWO_PLACES)),
                "iqd_credit": str(iqd_credit_total.quantize(TWO_PLACES)),
                "usd_debit": str(usd_debit_total.quantize(TWO_PLACES)),
                "usd_credit": str(usd_credit_total.quantize(TWO_PLACES)),
                "iqd_balanced": iqd_debit_total == iqd_credit_total,
                "usd_balanced": usd_debit_total == usd_credit_total,
                "cash_balance_iqd": str(cash_balance_iqd),
            },
            "movements": movements,
        }

    @staticmethod
    def list_employee_parties(*, company: Company, membership: CompanyMembership) -> list[dict]:
        if not membership_has_permission(membership, "accounting.view"):
            raise PermissionDeniedError(message="Not allowed to view employee parties.")
        memberships = list(
            CompanyMembership.objects.for_company(company)
            .filter(is_active=True)
            .select_related("user")
            .order_by("created_at", "user__full_name")
        )
        agg = (
            JournalLine.objects.for_company(company)
            .filter(entry__status__in=POSTED_STATUSES)
            .filter(Q(account__system_code="EMPLOYEE_AR") | Q(account__code="1105"))
            .exclude(party_name="")
            .values("party_name")
            .annotate(dr=Sum("debit_iqd"), cr=Sum("credit_iqd"))
        )
        bal_map: dict[str, Decimal] = {}
        for row in agg:
            key = (row["party_name"] or "").strip().lower()
            bal_map[key] = (row["dr"] or ZERO) - (row["cr"] or ZERO)

        out = []
        for idx, m in enumerate(memberships, start=1):
            name = (m.user.full_name or "").strip()
            if not name:
                continue
            bal = bal_map.get(name.lower(), ZERO).quantize(TWO_PLACES)
            out.append(
                {
                    "id": str(m.user_id),
                    "code": f"EMP-{idx:04d}",
                    "name": name,
                    "balance_iqd": str(bal),
                }
            )
        return out
