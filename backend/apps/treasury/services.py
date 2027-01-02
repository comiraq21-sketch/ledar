from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import Contact
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.money import validate_positive_decimal
from apps.core.permissions import membership_has_permission
from apps.purchases.models import PurchaseInvoice
from apps.sales.models import SalesInvoice
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.tenants.services import ExchangeRateService
from apps.treasury.models import CashBankAccount, ExpenseCategory, TreasuryVoucher

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")

DEFAULT_EXPENSE_CATEGORIES = [
    ("RENT", "إيجار"),
    ("SALARIES", "رواتب"),
    ("ELECTRICITY", "كهرباء"),
    ("TRANSPORT", "نقل"),
    ("OTHER", "أخرى"),
]


def _next_voucher_number(*, company: Company, voucher_type: str, voucher_date: date) -> str:
    prefix_map = {
        TreasuryVoucher.VoucherType.RECEIPT: "RV",
        TreasuryVoucher.VoucherType.PAYMENT: "PV",
        TreasuryVoucher.VoucherType.EXPENSE: "EXP",
        TreasuryVoucher.VoucherType.TRANSFER: "TR",
    }
    prefix = f"{prefix_map[voucher_type]}-{voucher_date.year}-"
    last = (
        TreasuryVoucher.objects.select_for_update()
        .for_company(company)
        .filter(voucher_number__startswith=prefix)
        .order_by("-voucher_number")
        .first()
    )
    seq = 1
    if last:
        try:
            seq = int(last.voucher_number.split("-")[-1]) + 1
        except ValueError:
            seq = TreasuryVoucher.objects.for_company(company).filter(voucher_number__startswith=prefix).count() + 1
    return f"{prefix}{seq:04d}"


def _resolve_rate(*, company: Company, currency: str, raw_rate=None) -> Decimal:
    if currency == Currency.IQD:
        return Decimal("1.000000")
    if raw_rate not in (None, ""):
        try:
            return validate_positive_decimal(raw_rate)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Exchange rate must be positive Decimal.") from exc
    latest = ExchangeRateService.get_latest_rate(company=company)
    return latest.rate if latest else Decimal("1310.000000")


class TreasurySetupService:
    @staticmethod
    @transaction.atomic
    def ensure_defaults(*, company: Company, actor=None) -> None:
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        cash_gl = Account.objects.for_company(company).get(system_code="CASH")
        for code, name in DEFAULT_EXPENSE_CATEGORIES:
            ExpenseCategory.objects.get_or_create(
                company=company,
                code=code,
                defaults={"name": name, "is_active": True},
            )
        for br in Branch.objects.for_company(company).filter(is_active=True):
            for curr, curr_label in [(Currency.IQD, "دينار"), (Currency.USD, "دولار")]:
                code = f"CSH-{br.code}-{curr}"[:40]
                CashBankAccount.objects.get_or_create(
                    company=company,
                    code=code,
                    defaults={
                        "branch": br,
                        "name": f"صندوق {br.name} — {curr_label}",
                        "kind": CashBankAccount.AccountKind.CASHBOX,
                        "currency": curr,
                        "gl_account": cash_gl,
                        "is_default": True,
                        "is_active": True,
                    },
                )


class CashBankService:
    @staticmethod
    def allowed_accounts_qs(*, company: Company, membership: CompanyMembership, kind: str | None = None):
        from apps.core.permissions import get_allowed_branch_ids, get_allowed_cash_account_ids

        qs = CashBankAccount.objects.for_company(company).select_related("branch", "gl_account").filter(is_active=True)
        if kind in (CashBankAccount.AccountKind.CASHBOX, CashBankAccount.AccountKind.BANK):
            qs = qs.filter(kind=kind)
        allowed_branches = get_allowed_branch_ids(company, membership)
        if allowed_branches is not None:
            qs = qs.filter(branch_id__in=allowed_branches)
        allowed_cash = get_allowed_cash_account_ids(company, membership)
        if allowed_cash is not None:
            qs = qs.filter(id__in=allowed_cash)
        return qs

    @staticmethod
    def build_account_statement(
        *,
        company: Company,
        membership: CompanyMembership,
        account: CashBankAccount,
        date_from: date | None = None,
        date_to: date | None = None,
    ) -> dict:
        events: list[dict] = []

        if account.kind == CashBankAccount.AccountKind.CASHBOX and account.is_default:
            # Default branch+currency cashbox reflects ALL posted GL lines on CASH (1101) for that branch & currency
            # (includes Phase 02 opening/manual, Phase 04 sales/receipts, Phase 05 purchases/payments, Phase 07 vouchers)
            jlines = (
                JournalLine.objects.for_company(company)
                .filter(
                    account_id=account.gl_account_id,
                    entry__status__in=[JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED],
                    entry__branch_id=account.branch_id,
                    entry__currency=account.currency,
                )
                .select_related("entry")
                .order_by("entry__entry_date", "created_at")
            )
            for ln in jlines:
                events.append(
                    {
                        "date": ln.entry.entry_date,
                        "created_at": ln.created_at,
                        "doc_id": str(ln.entry_id),
                        "doc_number": ln.entry.source_reference or ln.entry.entry_number,
                        "entry_number": ln.entry.entry_number,
                        "doc_type": ln.entry.source_module or ln.movement_type,
                        "description": ln.description or ln.entry.description,
                        "debit": ln.debit,
                        "credit": ln.credit,
                    }
                )
        else:
            # Bank account or custom cashbox: derived from posted/cancelled TreasuryVouchers touching this account
            vouchers = (
                TreasuryVoucher.objects.for_company(company)
                .filter(
                    Q(cash_account_id=account.id) | Q(destination_cash_account_id=account.id),
                    status=TreasuryVoucher.Status.POSTED,
                )
                .select_related("journal_entry")
                .order_by("voucher_date", "created_at")
            )
            for v in vouchers:
                is_in = (
                    (v.voucher_type == TreasuryVoucher.VoucherType.RECEIPT and v.cash_account_id == account.id)
                    or (v.voucher_type == TreasuryVoucher.VoucherType.TRANSFER and v.destination_cash_account_id == account.id)
                )
                events.append(
                    {
                        "date": v.voucher_date,
                        "created_at": v.created_at,
                        "doc_id": str(v.journal_entry_id) if v.journal_entry_id else str(v.id),
                        "doc_number": v.voucher_number,
                        "entry_number": v.journal_entry.entry_number if v.journal_entry else v.voucher_number,
                        "doc_type": v.voucher_type,
                        "description": v.description or v.voucher_number,
                        "debit": v.amount if is_in else ZERO,
                        "credit": ZERO if is_in else v.amount,
                    }
                )

        events.sort(key=lambda e: (e["date"], e["created_at"]))
        opening = ZERO
        running = ZERO
        total_in = ZERO
        total_out = ZERO
        lines_out = []

        for ev in events:
            delta = ev["debit"] - ev["credit"]
            if date_from and ev["date"] < date_from:
                opening += delta
                running += delta
                continue
            if date_to and ev["date"] > date_to:
                continue
            running += delta
            total_in += ev["debit"]
            total_out += ev["credit"]
            lines_out.append(
                {
                    "date": ev["date"].isoformat(),
                    "doc_id": ev["doc_id"],
                    "doc_number": ev["doc_number"],
                    "entry_number": ev["entry_number"],
                    "doc_type": ev["doc_type"],
                    "description": ev["description"],
                    "debit": str(ev["debit"].quantize(TWO_PLACES)),
                    "credit": str(ev["credit"].quantize(TWO_PLACES)),
                    "running_balance": str(running.quantize(TWO_PLACES)),
                }
            )

        return {
            "account": {
                "id": str(account.id),
                "code": account.code,
                "name": account.name,
                "kind": account.kind,
                "currency": account.currency,
                "branch_id": str(account.branch_id),
                "branch_name": account.branch.name,
                "bank_name": account.bank_name,
                "account_number": account.account_number,
                "is_default": account.is_default,
            },
            "opening_balance": str(opening.quantize(TWO_PLACES)),
            "total_in": str(total_in.quantize(TWO_PLACES)),
            "total_out": str(total_out.quantize(TWO_PLACES)),
            "balance": str(running.quantize(TWO_PLACES)),
            "lines": lines_out,
        }

    @staticmethod
    def get_account_balance(*, company: Company, membership: CompanyMembership, account: CashBankAccount) -> Decimal:
        st = CashBankService.build_account_statement(company=company, membership=membership, account=account)
        return Decimal(st["balance"])

    @staticmethod
    def list_accounts(
        *,
        company: Company,
        membership: CompanyMembership,
        kind: str | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "treasury.view"):
            raise PermissionDeniedError(message="Not allowed to view cash and bank accounts.")
        TreasurySetupService.ensure_defaults(company=company)
        qs = CashBankService.allowed_accounts_qs(company=company, membership=membership, kind=kind)
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        accounts = list(qs)
        total_iqd = ZERO
        total_usd = ZERO
        items = []
        for acc in accounts:
            bal = CashBankService.get_account_balance(company=company, membership=membership, account=acc)
            if acc.currency == Currency.IQD:
                total_iqd += bal
            else:
                total_usd += bal
            items.append(
                {
                    "id": str(acc.id),
                    "code": acc.code,
                    "name": acc.name,
                    "kind": acc.kind,
                    "currency": acc.currency,
                    "branch_id": str(acc.branch_id),
                    "branch_name": acc.branch.name,
                    "bank_name": acc.bank_name,
                    "account_number": acc.account_number,
                    "is_default": acc.is_default,
                    "is_active": acc.is_active,
                    "balance": str(bal.quantize(TWO_PLACES)),
                }
            )
        return {
            "summary": {
                "count": len(items),
                "total_iqd": str(total_iqd.quantize(TWO_PLACES)),
                "total_usd": str(total_usd.quantize(TWO_PLACES)),
            },
            "accounts": items,
        }

    @staticmethod
    @transaction.atomic
    def create_bank_or_cash_account(
        *,
        company: Company,
        membership: CompanyMembership,
        kind: str,
        name: str,
        currency: str,
        branch_id=None,
        bank_name: str = "",
        account_number: str = "",
        code: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "treasury.manage"):
            raise PermissionDeniedError(message="Not allowed to create cash/bank accounts.")
        if kind not in (CashBankAccount.AccountKind.CASHBOX, CashBankAccount.AccountKind.BANK):
            raise ValidationServiceError(code="INVALID_KIND", message="Account kind must be CASHBOX or BANK.")
        if currency not in (Currency.IQD, Currency.USD):
            raise ValidationServiceError(code="INVALID_CURRENCY", message="Currency must be IQD or USD.")
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValidationServiceError(code="NAME_REQUIRED", message="Account name is required.")

        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            branch = membership.assigned_branch
        else:
            bid = branch_id or (active_branch.id if active_branch else None)
            branch = Branch.objects.for_company(company).filter(id=bid, is_active=True).first()
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Active branch is required.")

        TreasurySetupService.ensure_defaults(company=company, actor=actor)
        gl_sys = "BANK" if kind == CashBankAccount.AccountKind.BANK else "CASH"
        gl_acc = Account.objects.for_company(company).get(system_code=gl_sys)

        clean_code = (code or "").strip().upper()
        if not clean_code:
            existing_codes = {
                (c or "").strip()
                for c in CashBankAccount.objects.for_company(company).values_list("code", flat=True)
            }
            nxt = 2001 if kind == CashBankAccount.AccountKind.BANK else 1001
            while f"{nxt:04d}" in existing_codes:
                nxt += 1
            clean_code = f"{nxt:04d}"

        try:
            acc = CashBankAccount.objects.create(
                company=company,
                branch=branch,
                code=clean_code,
                name=clean_name,
                kind=kind,
                currency=currency,
                bank_name=(bank_name or "").strip(),
                account_number=(account_number or "").strip(),
                gl_account=gl_acc,
                is_default=False,
                is_active=True,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_ACCOUNT_CODE", message="Account code already exists.") from exc

        AuditService.log(
            action=AuditLog.Action.CASH_ACCOUNT_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="CashBankAccount",
            target_id=acc.id,
            metadata={"code": acc.code, "name": acc.name, "kind": acc.kind, "currency": acc.currency},
            request=request,
        )
        return {
            "id": str(acc.id),
            "code": acc.code,
            "name": acc.name,
            "kind": acc.kind,
            "currency": acc.currency,
            "branch_id": str(acc.branch_id),
            "branch_name": acc.branch.name,
            "bank_name": acc.bank_name,
            "account_number": acc.account_number,
            "balance": "0.00",
        }


class TreasuryVoucherService:
    @staticmethod
    def _serialize(v: TreasuryVoucher) -> dict:
        return {
            "id": str(v.id),
            "voucher_number": v.voucher_number,
            "voucher_type": v.voucher_type,
            "voucher_date": v.voucher_date.isoformat(),
            "branch_id": str(v.branch_id),
            "branch_name": v.branch.name,
            "currency": v.currency,
            "exchange_rate": str(v.exchange_rate),
            "amount": str(v.amount),
            "amount_iqd": str(v.amount_iqd),
            "cash_account_id": str(v.cash_account_id),
            "cash_account_name": v.cash_account.name,
            "destination_cash_account_id": str(v.destination_cash_account_id) if v.destination_cash_account_id else None,
            "destination_cash_account_name": v.destination_cash_account.name if v.destination_cash_account else None,
            "contact_id": str(v.contact_id) if v.contact_id else None,
            "contact_name": v.contact.name if v.contact else None,
            "sales_invoice_id": str(v.sales_invoice_id) if v.sales_invoice_id else None,
            "sales_invoice_number": v.sales_invoice.invoice_number if v.sales_invoice else None,
            "purchase_invoice_id": str(v.purchase_invoice_id) if v.purchase_invoice_id else None,
            "purchase_invoice_number": v.purchase_invoice.invoice_number if v.purchase_invoice else None,
            "expense_category_id": str(v.expense_category_id) if v.expense_category_id else None,
            "expense_category_name": v.expense_category.name if v.expense_category else None,
            "description": v.description,
            "status": v.status,
            "journal_entry_id": str(v.journal_entry_id) if v.journal_entry_id else None,
            "journal_entry_number": v.journal_entry.entry_number if v.journal_entry else None,
            "reversal_journal_entry_number": v.reversal_journal_entry.entry_number if v.reversal_journal_entry else None,
            "created_by_name": v.created_by.full_name,
        }

    @staticmethod
    def list_vouchers(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_type: str | None = None,
        expense_category_id=None,
        date_from: str | None = None,
        date_to: str | None = None,
        search: str | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "treasury.view"):
            raise PermissionDeniedError(message="Not allowed to view treasury vouchers.")
        qs = TreasuryVoucher.objects.for_company(company).select_related(
            "branch",
            "cash_account",
            "destination_cash_account",
            "contact",
            "sales_invoice",
            "purchase_invoice",
            "expense_category",
            "journal_entry",
            "reversal_journal_entry",
            "created_by",
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        if voucher_type:
            qs = qs.filter(voucher_type=voucher_type)
        if expense_category_id:
            qs = qs.filter(expense_category_id=expense_category_id)
        if date_from:
            qs = qs.filter(voucher_date__gte=date_from)
        if date_to:
            qs = qs.filter(voucher_date__lte=date_to)
        if search:
            term = search.strip()
            qs = qs.filter(
                Q(voucher_number__icontains=term)
                | Q(description__icontains=term)
                | Q(contact__name__icontains=term)
                | Q(cash_account__name__icontains=term)
            )
        items = list(qs.order_by("-voucher_date", "-created_at"))
        total_iqd = ZERO
        total_usd = ZERO
        for v in items:
            if v.status == TreasuryVoucher.Status.CANCELLED:
                continue
            if v.currency == Currency.IQD:
                total_iqd += v.amount
            else:
                total_usd += v.amount
        serialized = [TreasuryVoucherService._serialize(v) for v in items]

        # When listing EXPENSE vouchers without a specific treasury category filter,
        # also include GL-only operating expenses & inventory variance (5103 + 5105)
        # so Expenses List matches Expenses Report, P&L, and Trial Balance (5103 + 5105).
        if voucher_type == TreasuryVoucher.VoucherType.EXPENSE and not expense_category_id:
            voucher_je_ids = {v.journal_entry_id for v in items if v.journal_entry_id}
            gl_qs = (
                JournalLine.objects.filter(
                    entry__company=company,
                    entry__status__in=[JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED],
                    account__system_code__in=["EXPENSES", "INVENTORY_VARIANCE"],
                )
                .exclude(entry_id__in=voucher_je_ids)
                .select_related("entry", "entry__branch", "account")
                .order_by("-entry__entry_date", "-entry__created_at")
            )
            if branch_ids is not None:
                gl_qs = gl_qs.filter(entry__branch_id__in=branch_ids)
            elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
                gl_qs = gl_qs.filter(entry__branch_id=membership.assigned_branch_id)
            if date_from:
                gl_qs = gl_qs.filter(entry__entry_date__gte=date_from)
            if date_to:
                gl_qs = gl_qs.filter(entry__entry_date__lte=date_to)
            if search:
                term = search.strip()
                gl_qs = gl_qs.filter(
                    Q(entry__entry_number__icontains=term)
                    | Q(entry__source_reference__icontains=term)
                    | Q(description__icontains=term)
                    | Q(entry__description__icontains=term)
                )
            for ln in gl_qs:
                net_amt = (ln.debit - ln.credit) if ln.entry.currency == Currency.USD else (ln.debit_iqd - ln.credit_iqd)
                if net_amt == ZERO:
                    continue
                is_var = ln.account.system_code == "INVENTORY_VARIANCE"
                if ln.entry.currency == Currency.USD:
                    total_usd += net_amt
                else:
                    total_iqd += net_amt
                serialized.append(
                    {
                        "id": str(ln.id),
                        "voucher_number": ln.entry.source_reference or ln.entry.entry_number,
                        "voucher_type": TreasuryVoucher.VoucherType.EXPENSE,
                        "voucher_date": ln.entry.entry_date.isoformat(),
                        "branch_id": str(ln.entry.branch_id),
                        "branch_name": ln.entry.branch.name,
                        "cash_account_id": "",
                        "cash_account_name": "قيد محاسبي (عجز/زيادة مخزون)" if is_var else "قيد محاسبي (تسويات)",
                        "destination_cash_account_id": None,
                        "destination_cash_account_name": None,
                        "contact_id": None,
                        "contact_name": None,
                        "sales_invoice_id": None,
                        "sales_invoice_number": None,
                        "purchase_invoice_id": None,
                        "purchase_invoice_number": None,
                        "expense_category_id": "INVENTORY_VARIANCE" if is_var else "GL_OTHER",
                        "expense_category_name": "عجز/زيادة المخزون (5106)" if is_var else "مصروفات وتسويات أخرى (قيود)",
                        "currency": ln.entry.currency,
                        "exchange_rate": str(ln.entry.exchange_rate),
                        "amount": str(net_amt.quantize(TWO_PLACES)),
                        "amount_iqd": str((ln.debit_iqd - ln.credit_iqd).quantize(TWO_PLACES)),
                        "description": ln.description or ln.entry.description,
                        "status": TreasuryVoucher.Status.POSTED,
                        "journal_entry_id": str(ln.entry_id),
                        "journal_entry_number": ln.entry.entry_number,
                        "reversal_journal_entry_id": None,
                        "is_gl_only": True,
                    }
                )

        # Unified Receipt / Payment lists: include CustomerReceipts (RCV) in RECEIPT and SupplierPayments (PAY) in PAYMENT
        if voucher_type == TreasuryVoucher.VoucherType.RECEIPT:
            from apps.sales.models import CustomerReceipt
            rc_qs = CustomerReceipt.objects.for_company(company).select_related("branch", "invoice", "journal_entry").order_by("-receipt_date", "-created_at")
            if branch_ids is not None:
                rc_qs = rc_qs.filter(branch_id__in=branch_ids)
            elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
                rc_qs = rc_qs.filter(branch_id=membership.assigned_branch_id)
            if date_from:
                rc_qs = rc_qs.filter(receipt_date__gte=date_from)
            if date_to:
                rc_qs = rc_qs.filter(receipt_date__lte=date_to)
            if search:
                term = search.strip()
                rc_qs = rc_qs.filter(Q(receipt_number__icontains=term) | Q(customer_name__icontains=term) | Q(notes__icontains=term))
            existing_nums = {x.get("voucher_number") for x in serialized}
            existing_jes = {x.get("journal_entry_id") for x in serialized if x.get("journal_entry_id")}
            for r in rc_qs[:200]:
                r_je = str(r.journal_entry_id) if r.journal_entry_id else None
                if r.receipt_number in existing_nums or (r_je and r_je in existing_jes):
                    continue
                if r.currency == Currency.USD:
                    total_usd += r.amount
                else:
                    total_iqd += r.amount
                serialized.append({
                    "id": str(r.id),
                    "voucher_number": r.receipt_number,
                    "voucher_type": TreasuryVoucher.VoucherType.RECEIPT,
                    "voucher_date": r.receipt_date.isoformat(),
                    "branch_id": str(r.branch_id),
                    "branch_name": r.branch.name,
                    "cash_account_id": "",
                    "cash_account_name": "مقبوضات العملاء",
                    "destination_cash_account_id": None,
                    "destination_cash_account_name": None,
                    "contact_id": None,
                    "contact_name": r.customer_name,
                    "sales_invoice_id": str(r.invoice_id) if r.invoice_id else None,
                    "sales_invoice_number": r.invoice.invoice_number if r.invoice_id else None,
                    "purchase_invoice_id": None,
                    "purchase_invoice_number": None,
                    "expense_category_id": None,
                    "expense_category_name": None,
                    "currency": r.currency,
                    "exchange_rate": str(r.exchange_rate),
                    "amount": str(r.amount.quantize(TWO_PLACES)),
                    "amount_iqd": str(r.amount_iqd.quantize(TWO_PLACES)),
                    "description": r.notes or (f"قبض عن فاتورة {r.invoice.invoice_number}" if r.invoice_id else "سند قبض عميل"),
                    "status": TreasuryVoucher.Status.POSTED,
                    "journal_entry_id": str(r.journal_entry_id) if r.journal_entry_id else None,
                    "journal_entry_number": r.journal_entry.entry_number if r.journal_entry_id else None,
                    "reversal_journal_entry_id": None,
                    "source_kind": "CUSTOMER_RECEIPT",
                })
        elif voucher_type == TreasuryVoucher.VoucherType.PAYMENT:
            from apps.purchases.models import SupplierPayment
            sp_qs = SupplierPayment.objects.for_company(company).select_related("branch", "invoice", "journal_entry").order_by("-payment_date", "-created_at")
            if branch_ids is not None:
                sp_qs = sp_qs.filter(branch_id__in=branch_ids)
            elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
                sp_qs = sp_qs.filter(branch_id=membership.assigned_branch_id)
            if date_from:
                sp_qs = sp_qs.filter(payment_date__gte=date_from)
            if date_to:
                sp_qs = sp_qs.filter(payment_date__lte=date_to)
            if search:
                term = search.strip()
                sp_qs = sp_qs.filter(Q(payment_number__icontains=term) | Q(supplier_name__icontains=term) | Q(notes__icontains=term))
            existing_nums = {x.get("voucher_number") for x in serialized}
            existing_jes = {x.get("journal_entry_id") for x in serialized if x.get("journal_entry_id")}
            for p in sp_qs[:200]:
                p_je = str(p.journal_entry_id) if p.journal_entry_id else None
                if p.payment_number in existing_nums or (p_je and p_je in existing_jes):
                    continue
                if p.currency == Currency.USD:
                    total_usd += p.amount
                else:
                    total_iqd += p.amount
                serialized.append({
                    "id": str(p.id),
                    "voucher_number": p.payment_number,
                    "voucher_type": TreasuryVoucher.VoucherType.PAYMENT,
                    "voucher_date": p.payment_date.isoformat(),
                    "branch_id": str(p.branch_id),
                    "branch_name": p.branch.name,
                    "cash_account_id": "",
                    "cash_account_name": "مدفوعات الموردين",
                    "destination_cash_account_id": None,
                    "destination_cash_account_name": None,
                    "contact_id": None,
                    "contact_name": p.supplier_name,
                    "sales_invoice_id": None,
                    "sales_invoice_number": None,
                    "purchase_invoice_id": str(p.invoice_id) if p.invoice_id else None,
                    "purchase_invoice_number": p.invoice.invoice_number if p.invoice_id else None,
                    "expense_category_id": None,
                    "expense_category_name": None,
                    "currency": p.currency,
                    "exchange_rate": str(p.exchange_rate),
                    "amount": str(p.amount.quantize(TWO_PLACES)),
                    "amount_iqd": str(p.amount_iqd.quantize(TWO_PLACES)),
                    "description": p.notes or (f"دفع عن فاتورة {p.invoice.invoice_number}" if p.invoice_id else "سند صرف مورد"),
                    "status": TreasuryVoucher.Status.POSTED,
                    "journal_entry_id": str(p.journal_entry_id) if p.journal_entry_id else None,
                    "journal_entry_number": p.journal_entry.entry_number if p.journal_entry_id else None,
                    "reversal_journal_entry_id": None,
                    "source_kind": "SUPPLIER_PAYMENT",
                })

        TreasurySetupService.ensure_defaults(company=company)
        cats = list(
            ExpenseCategory.objects.for_company(company)
            .filter(is_active=True)
            .order_by("code")
        )
        return {
            "summary": {
                "count": len(serialized),
                "total_iqd": str(total_iqd.quantize(TWO_PLACES)),
                "total_usd": str(total_usd.quantize(TWO_PLACES)),
            },
            "categories": [{"id": str(c.id), "code": c.code, "name": c.name} for c in cats],
            "vouchers": serialized,
        }

    @staticmethod
    @transaction.atomic
    def create_voucher(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_type: str,
        voucher_date: date,
        cash_account_id,
        amount,
        destination_cash_account_id=None,
        contact_id=None,
        sales_invoice_id=None,
        purchase_invoice_id=None,
        counter_account_id=None,
        expense_category_id=None,
        exchange_rate=None,
        description: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> dict:
        if voucher_type == TreasuryVoucher.VoucherType.RECEIPT:
            if not (membership_has_permission(membership, "treasury.manage") or membership_has_permission(membership, "treasury.receipt")):
                raise PermissionDeniedError(message="Not allowed to post receipt vouchers.")
        else:
            if not membership_has_permission(membership, "treasury.manage"):
                raise PermissionDeniedError(message="Not allowed to post this treasury voucher.")

        if voucher_type not in TreasuryVoucher.VoucherType.values:
            raise ValidationServiceError(code="INVALID_VOUCHER_TYPE", message="Invalid voucher type.")

        try:
            amt = validate_positive_decimal(amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Amount must be a positive Decimal.") from exc

        TreasurySetupService.ensure_defaults(company=company, actor=actor)
        cash_acc = CashBankService.allowed_accounts_qs(company=company, membership=membership).filter(id=cash_account_id).first()
        if cash_acc is None:
            raise NotFoundServiceError(code="CASH_ACCOUNT_NOT_FOUND", message="Cash/Bank account not found or not allowed for your branch.")

        currency = cash_acc.currency
        rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)
        amt_iqd = (amt * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        # Outgoing vouchers MUST NOT exceed available cashbox/bank balance!
        if voucher_type in (
            TreasuryVoucher.VoucherType.PAYMENT,
            TreasuryVoucher.VoucherType.EXPENSE,
            TreasuryVoucher.VoucherType.TRANSFER,
        ):
            available = CashBankService.get_account_balance(company=company, membership=membership, account=cash_acc)
            if amt > available:
                raise ValidationServiceError(
                    code="INSUFFICIENT_TREASURY_BALANCE",
                    message=f"Insufficient balance in {cash_acc.name}: available {available} {currency}, requested {amt} {currency}.",
                )

        dest_acc = None
        contact = None
        sales_inv = None
        purchase_inv = None
        counter_acc = None
        exp_cat = None

        ar_acc = Account.objects.for_company(company).get(system_code="AR")
        ap_acc = Account.objects.for_company(company).get(system_code="AP")
        exp_acc = Account.objects.for_company(company).get(system_code="EXPENSES")
        sales_acc = Account.objects.for_company(company).get(system_code="SALES")

        v_num = _next_voucher_number(company=company, voucher_type=voucher_type, voucher_date=voucher_date)
        je_lines = []
        audit_action = AuditLog.Action.VOUCHER_POSTED

        if voucher_type == TreasuryVoucher.VoucherType.RECEIPT:
            if sales_invoice_id:
                sales_inv = SalesInvoice.objects.select_for_update().for_company(company).filter(id=sales_invoice_id).first()
                if sales_inv is None:
                    raise NotFoundServiceError(code="INVOICE_NOT_FOUND", message="Sales invoice not found.")
                if sales_inv.currency != currency:
                    raise ValidationServiceError(code="CURRENCY_MISMATCH", message="Cashbox currency must match invoice currency.")
                if amt > sales_inv.remaining_amount:
                    raise ValidationServiceError(
                        code="EXCEEDS_REMAINING",
                        message=f"Receipt amount ({amt}) exceeds remaining invoice balance ({sales_inv.remaining_amount}).",
                    )
                if not contact_id:
                    contact = Contact.objects.for_company(company).filter(
                        contact_type=Contact.ContactType.CUSTOMER, name__iexact=sales_inv.customer_name
                    ).first()
            if contact_id and contact is None:
                contact = Contact.objects.for_company(company).filter(id=contact_id).first()
            if counter_account_id:
                counter_acc = Account.objects.for_company(company).filter(id=counter_account_id, is_postable=True, is_active=True).first()

            credit_acc = ar_acc if (contact or sales_inv) else (counter_acc or sales_acc)
            party_type = JournalLine.PartyType.CUSTOMER if (contact or sales_inv) else JournalLine.PartyType.NONE
            party_name = contact.name if contact else (sales_inv.customer_name if sales_inv else "")
            je_lines = [
                {
                    "account_id": str(cash_acc.gl_account_id),
                    "movement_type": JournalLine.MovementType.RECEIPT,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": description or f"سند قبض {v_num} — {cash_acc.name}",
                },
                {
                    "account_id": str(credit_acc.id),
                    "party_type": party_type,
                    "party_name": party_name,
                    "movement_type": JournalLine.MovementType.RECEIPT,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": description or f"سند قبض {v_num} — {party_name or credit_acc.name}",
                },
            ]

        elif voucher_type == TreasuryVoucher.VoucherType.PAYMENT:
            if purchase_invoice_id:
                purchase_inv = PurchaseInvoice.objects.select_for_update().for_company(company).filter(id=purchase_invoice_id).first()
                if purchase_inv is None:
                    raise NotFoundServiceError(code="INVOICE_NOT_FOUND", message="Purchase invoice not found.")
                if purchase_inv.currency != currency:
                    raise ValidationServiceError(code="CURRENCY_MISMATCH", message="Cashbox currency must match purchase invoice currency.")
                if amt > purchase_inv.remaining_amount:
                    raise ValidationServiceError(
                        code="EXCEEDS_REMAINING",
                        message=f"Payment amount ({amt}) exceeds remaining payable ({purchase_inv.remaining_amount}).",
                    )
                if not contact_id:
                    contact = Contact.objects.for_company(company).filter(
                        contact_type=Contact.ContactType.SUPPLIER, name__iexact=purchase_inv.supplier_name
                    ).first()
            if contact_id and contact is None:
                contact = Contact.objects.for_company(company).filter(id=contact_id).first()
            if counter_account_id:
                counter_acc = Account.objects.for_company(company).filter(id=counter_account_id, is_postable=True, is_active=True).first()

            debit_acc = ap_acc if (contact or purchase_inv) else (counter_acc or exp_acc)
            party_type = JournalLine.PartyType.SUPPLIER if (contact or purchase_inv) else JournalLine.PartyType.NONE
            party_name = contact.name if contact else (purchase_inv.supplier_name if purchase_inv else "")
            je_lines = [
                {
                    "account_id": str(debit_acc.id),
                    "party_type": party_type,
                    "party_name": party_name,
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": description or f"سند صرف {v_num} — {party_name or debit_acc.name}",
                },
                {
                    "account_id": str(cash_acc.gl_account_id),
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": description or f"سند صرف {v_num} — {cash_acc.name}",
                },
            ]

        elif voucher_type == TreasuryVoucher.VoucherType.EXPENSE:
            audit_action = AuditLog.Action.EXPENSE_POSTED
            if expense_category_id:
                exp_cat = ExpenseCategory.objects.for_company(company).filter(id=expense_category_id).first()
            if exp_cat is None:
                exp_cat = ExpenseCategory.objects.for_company(company).filter(code="OTHER").first()
            cat_label = exp_cat.name if exp_cat else "مصروف"
            je_lines = [
                {
                    "account_id": str(exp_acc.id),
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": description or f"مصروف {cat_label} ({v_num})",
                },
                {
                    "account_id": str(cash_acc.gl_account_id),
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": description or f"صرف مصروف {cat_label} من {cash_acc.name}",
                },
            ]

        elif voucher_type == TreasuryVoucher.VoucherType.TRANSFER:
            audit_action = AuditLog.Action.TRANSFER_POSTED
            if not destination_cash_account_id or str(destination_cash_account_id) == str(cash_acc.id):
                raise ValidationServiceError(code="INVALID_DESTINATION", message="A different destination cashbox/bank is required.")
            dest_acc = CashBankAccount.objects.for_company(company).filter(id=destination_cash_account_id, is_active=True).first()
            if dest_acc is None:
                raise NotFoundServiceError(code="DESTINATION_NOT_FOUND", message="Destination cash/bank account not found.")
            if dest_acc.currency != currency:
                raise ValidationServiceError(code="CURRENCY_MISMATCH", message="Source and destination accounts must have the same currency.")
            # Transfer is strictly asset-to-asset (NOT revenue or expense)
            je_lines = [
                {
                    "account_id": str(dest_acc.gl_account_id),
                    "movement_type": JournalLine.MovementType.GENERAL,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": description or f"تحويل وارد إلى {dest_acc.name} ({v_num})",
                },
                {
                    "account_id": str(cash_acc.gl_account_id),
                    "movement_type": JournalLine.MovementType.GENERAL,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": description or f"تحويل صادر من {cash_acc.name} ({v_num})",
                },
            ]

        je = JournalEntryService.create_system_entry(
            company=company,
            branch=cash_acc.branch,
            entry_date=voucher_date,
            currency=currency,
            exchange_rate=rate,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=description or f"{voucher_type} {v_num}",
            source_module=f"TREASURY_{voucher_type}",
            source_reference=v_num,
            lines=je_lines,
            actor=actor,
            request=request,
        )

        voucher = TreasuryVoucher.objects.create(
            company=company,
            branch=cash_acc.branch,
            voucher_number=v_num,
            voucher_type=voucher_type,
            voucher_date=voucher_date,
            currency=currency,
            exchange_rate=rate,
            amount=amt,
            amount_iqd=amt_iqd,
            cash_account=cash_acc,
            destination_cash_account=dest_acc,
            contact=contact,
            sales_invoice=sales_inv,
            purchase_invoice=purchase_inv,
            counter_account=counter_acc,
            expense_category=exp_cat,
            description=(description or "").strip(),
            reference_key=(reference_key or "").strip(),
            status=TreasuryVoucher.Status.POSTED,
            journal_entry=je,
            created_by=actor,
        )

        # Update linked invoice balances
        if sales_inv is not None:
            sales_inv.paid_amount = (sales_inv.paid_amount + amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            sales_inv.remaining_amount = (sales_inv.remaining_amount - amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            sales_inv.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])
        if purchase_inv is not None:
            purchase_inv.paid_amount = (purchase_inv.paid_amount + amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            purchase_inv.remaining_amount = (purchase_inv.remaining_amount - amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            purchase_inv.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])

        AuditService.log(
            action=audit_action,
            actor=actor,
            company=company,
            branch=cash_acc.branch,
            target_type="TreasuryVoucher",
            target_id=voucher.id,
            metadata={"voucher_number": v_num, "voucher_type": voucher_type, "amount": str(amt), "currency": currency},
            request=request,
        )
        return TreasuryVoucherService._serialize(voucher)

    @staticmethod
    @transaction.atomic
    def cancel_voucher(*, company: Company, membership: CompanyMembership, voucher_id, reason: str, actor, request=None) -> dict:
        if not membership_has_permission(membership, "treasury.cancel"):
            raise PermissionDeniedError(message="Not allowed to cancel treasury vouchers.")
        clean_reason = (reason or "").strip()
        if not clean_reason:
            raise ValidationServiceError(code="REASON_REQUIRED", message="Cancellation reason is required.")

        qs = TreasuryVoucher.objects.select_for_update(of=("self",)).for_company(company).select_related(
            "branch", "cash_account", "destination_cash_account", "contact", "sales_invoice", "purchase_invoice", "expense_category", "journal_entry", "created_by"
        )
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        v = qs.filter(id=voucher_id).first()
        if v is None:
            raise NotFoundServiceError(code="VOUCHER_NOT_FOUND", message="Treasury voucher not found.")
        if v.status != TreasuryVoucher.Status.POSTED:
            raise ValidationServiceError(code="ALREADY_CANCELLED", message="Voucher is already cancelled.")

        rev_je = None
        if v.journal_entry_id and v.journal_entry.status == JournalEntry.Status.POSTED:
            rev_je = JournalEntryService.reverse_entry(
                company=company,
                membership=membership,
                entry_id=v.journal_entry_id,
                reversal_date=date.today(),
                description=f"إلغاء السند {v.voucher_number}: {clean_reason}",
                actor=actor,
                request=request,
            )

        # Restore linked invoice balances if any
        if v.sales_invoice_id:
            inv = SalesInvoice.objects.select_for_update().get(id=v.sales_invoice_id)
            inv.paid_amount = max(ZERO, inv.paid_amount - v.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            inv.remaining_amount = (inv.remaining_amount + v.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            inv.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])
        if v.purchase_invoice_id:
            pinv = PurchaseInvoice.objects.select_for_update().get(id=v.purchase_invoice_id)
            pinv.paid_amount = max(ZERO, pinv.paid_amount - v.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            pinv.remaining_amount = (pinv.remaining_amount + v.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            pinv.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])

        v.status = TreasuryVoucher.Status.CANCELLED
        v.reversal_journal_entry = rev_je
        v.cancelled_by = actor
        v.cancelled_at = timezone.now()
        v.cancel_reason = clean_reason
        v.save(update_fields=["status", "reversal_journal_entry", "cancelled_by", "cancelled_at", "cancel_reason", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.VOUCHER_CANCELLED,
            actor=actor,
            company=company,
            branch=v.branch,
            target_type="TreasuryVoucher",
            target_id=v.id,
            metadata={"voucher_number": v.voucher_number, "reason": clean_reason},
            request=request,
        )
        return TreasuryVoucherService._serialize(v)

    @staticmethod
    def list_fx_exchanges(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "treasury.view"):
            raise PermissionDeniedError(message="Not allowed to view currency exchanges.")
        qs = (
            TreasuryVoucher.objects.for_company(company)
            .filter(voucher_type=TreasuryVoucher.VoucherType.TRANSFER, reference_key__startswith="FX:")
            .select_related("branch", "cash_account", "destination_cash_account", "journal_entry")
            .order_by("-voucher_date", "-created_at")
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        rows = []
        tot_iqd = ZERO
        for v in qs[:100]:
            tot_iqd += v.amount_iqd
            parts = (v.reference_key or "").split("|")
            dest_amt = parts[1] if len(parts) > 1 else str(v.amount_iqd)
            bureau = parts[2] if len(parts) > 2 else ""
            rows.append(
                {
                    **TreasuryVoucherService._serialize(v),
                    "source_currency": v.cash_account.currency,
                    "destination_currency": v.destination_cash_account.currency if v.destination_cash_account else Currency.IQD,
                    "destination_amount": dest_amt,
                    "exchange_bureau": bureau,
                }
            )
        return {"count": len(rows), "total_iqd": str(tot_iqd.quantize(TWO_PLACES)), "vouchers": rows}

    @staticmethod
    @transaction.atomic
    def create_fx_exchange(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_date: date,
        source_cash_account_id,
        destination_cash_account_id,
        source_amount,
        exchange_rate,
        destination_amount=None,
        exchange_bureau: str = "",
        description: str = "",
        actor,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "treasury.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية إنشاء سند تصريف عملة.")
        src = CashBankAccount.objects.for_company(company).filter(id=source_cash_account_id, is_active=True).first()
        dst = CashBankAccount.objects.for_company(company).filter(id=destination_cash_account_id, is_active=True).first()
        if not src or not dst:
            raise NotFoundServiceError(code="ACCOUNT_NOT_FOUND", message="يرجى اختيار صندوقي المصدر والهدف بشكل صحيح.")
        if src.id == dst.id or src.currency == dst.currency:
            raise ValidationServiceError(code="SAME_CURRENCY", message="يجب أن تختلف عملة صندوق المصدر عن عملة صندوق الهدف في سند تصريف العملة.")

        amt_src = validate_positive_decimal(source_amount, "المبلغ المصروف")
        rate = validate_positive_decimal(exchange_rate, "سعر الصرف")

        available = CashBankService.get_account_balance(company=company, membership=membership, account=src)
        if amt_src > available:
            raise ValidationServiceError(
                code="INSUFFICIENT_BALANCE",
                message=f"الرصيد المتاح في «{src.name}» ({available:,.2f} {src.currency}) غير كافٍ لصرف {amt_src:,.2f} {src.currency}.",
            )

        if src.currency == Currency.USD and dst.currency == Currency.IQD:
            calc_dst = (amt_src * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            amt_iqd = calc_dst
        else:
            calc_dst = (amt_src / rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            amt_iqd = amt_src.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        amt_dst = validate_positive_decimal(destination_amount, "المبلغ المستلم") if destination_amount else calc_dst

        # Generate unique FX voucher number
        prefix = f"FX-{voucher_date.year}-"
        last_fx = (
            TreasuryVoucher.objects.for_company(company)
            .filter(voucher_number__startswith=prefix)
            .order_by("-voucher_number")
            .first()
        )
        seq = 1
        if last_fx:
            try:
                seq = int(last_fx.voucher_number.rsplit("-", 1)[-1]) + 1
            except ValueError:
                seq = 1
        v_num = f"{prefix}{seq:04d}"

        # Reference rate check for FX gain/loss
        ref_rate = _resolve_rate(company=company, currency=Currency.USD, raw_rate=None)
        if src.currency == Currency.USD:
            src_iqd_ref = (amt_src * ref_rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            dst_iqd_val = amt_dst.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        else:
            src_iqd_ref = amt_src.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            dst_iqd_val = (amt_dst * ref_rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        fx_diff = (dst_iqd_val - src_iqd_ref).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        note_clean = (description or "").strip() or f"تصريف عملة {amt_src:,.2f} {src.currency} ← {amt_dst:,.2f} {dst.currency} بسعر {rate:,.2f}"
        if exchange_bureau:
            note_clean = f"{note_clean} ({exchange_bureau.strip()})"

        je_lines = [
            {
                "account_id": str(dst.gl_account_id),
                "movement_type": JournalLine.MovementType.GENERAL,
                "debit": str(dst_iqd_val),
                "credit": "0.00",
                "description": f"وارد تصريف عملة {v_num} إلى {dst.name}",
            },
            {
                "account_id": str(src.gl_account_id),
                "movement_type": JournalLine.MovementType.GENERAL,
                "debit": "0.00",
                "credit": str(src_iqd_ref),
                "description": f"صادر تصريف عملة {v_num} من {src.name}",
            },
        ]
        if fx_diff != ZERO:
            fx_acc = (
                Account.objects.for_company(company).filter(system_code="EXPENSES").first()
                or Account.objects.for_company(company).filter(is_postable=True, is_active=True).first()
            )
            if fx_acc:
                if fx_diff > ZERO:
                    je_lines.append({
                        "account_id": str(fx_acc.id),
                        "movement_type": JournalLine.MovementType.GENERAL,
                        "debit": "0.00",
                        "credit": str(abs(fx_diff)),
                        "description": f"فروقات تصريف عملة (ربح) {v_num}",
                    })
                else:
                    je_lines.append({
                        "account_id": str(fx_acc.id),
                        "movement_type": JournalLine.MovementType.GENERAL,
                        "debit": str(abs(fx_diff)),
                        "credit": "0.00",
                        "description": f"فروقات تصريف عملة (خسارة) {v_num}",
                    })

        je = JournalEntryService.create_system_entry(
            company=company,
            branch=src.branch,
            entry_date=voucher_date,
            currency=Currency.IQD,
            exchange_rate=Decimal("1.000000"),
            entry_type=JournalEntry.EntryType.MANUAL,
            description=note_clean,
            source_module="TREASURY_FX",
            source_reference=v_num,
            lines=je_lines,
            actor=actor,
            request=request,
        )

        voucher = TreasuryVoucher.objects.create(
            company=company,
            branch=src.branch,
            voucher_number=v_num,
            voucher_type=TreasuryVoucher.VoucherType.TRANSFER,
            voucher_date=voucher_date,
            currency=src.currency,
            exchange_rate=rate,
            amount=amt_src,
            amount_iqd=amt_iqd,
            cash_account=src,
            destination_cash_account=dst,
            description=note_clean,
            reference_key=f"FX:{v_num}|{amt_dst}|{(exchange_bureau or '').strip()[:60]}",
            status=TreasuryVoucher.Status.POSTED,
            journal_entry=je,
            created_by=actor,
        )

        AuditService.log(
            action=AuditLog.Action.TRANSFER_POSTED,
            actor=actor,
            company=company,
            branch=src.branch,
            target_type="CurrencyExchange",
            target_id=voucher.id,
            metadata={"voucher_number": v_num, "from": f"{amt_src} {src.currency}", "to": f"{amt_dst} {dst.currency}", "rate": str(rate)},
            request=request,
        )
        return {
            **TreasuryVoucherService._serialize(voucher),
            "source_currency": src.currency,
            "destination_currency": dst.currency,
            "destination_amount": str(amt_dst),
            "exchange_bureau": (exchange_bureau or "").strip(),
        }
