from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from django.db import transaction
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import AdjustmentVoucher, Contact
from apps.contacts.services import ContactLedgerService
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.permissions import get_allowed_branch_ids, membership_has_permission
from apps.purchases.models import PurchaseInvoice
from apps.sales.models import SalesInvoice
from apps.tenants.models import Branch, Company, CompanyMembership, Currency


ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


def _to_dec(raw, field_name: str = "المبلغ") -> Decimal:
    if raw is None or str(raw).strip() == "":
        return ZERO
    try:
        d = Decimal(str(raw).strip().replace(",", ""))
        if not d.is_finite():
            raise InvalidOperation()
        return d.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError) as exc:
        raise ValidationServiceError(code="INVALID_NUMBER", message=f"قيمة غير صالحة في {field_name}.") from exc


def _is_sales_kind(kind: str) -> bool:
    return kind in (
        AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
        AdjustmentVoucher.VoucherKind.SALES_CHARGE,
    )


def _is_reduction_kind(kind: str) -> bool:
    return kind in (
        AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
        AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE,
    )


def _perm_for(kind: str, action: str) -> str:
    prefix = "sales" if _is_sales_kind(kind) else "purchases"
    return f"{prefix}.discount_voucher_{action}"


def _prefix_for(kind: str) -> str:
    return {
        AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE: "SA",
        AdjustmentVoucher.VoucherKind.SALES_CHARGE: "SC",
        AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE: "PA",
        AdjustmentVoucher.VoucherKind.PURCHASE_CHARGE: "PC",
    }[kind]


def _next_voucher_number(company: Company, kind: str, v_date: date) -> str:
    prefix = f"{_prefix_for(kind)}-{v_date.year}-"
    existing = (
        AdjustmentVoucher.objects.select_for_update()
        .for_company(company)
        .filter(voucher_number__startswith=prefix)
        .order_by("-voucher_number")
        .values_list("voucher_number", flat=True)
        .first()
    )
    seq = 1
    if existing:
        try:
            seq = int(existing.split("-")[-1]) + 1
        except (ValueError, IndexError):
            seq = 1
    return f"{prefix}{seq:04d}"


def _ensure_allowance_account(company: Company, is_sales: bool) -> Account:
    ChartOfAccountsService.ensure_default_chart(company=company)
    if is_sales:
        acc = Account.objects.for_company(company).filter(system_code="SALES_ALLOWANCES").first()
        if acc:
            return acc
        acc = Account.objects.for_company(company).filter(code="4102").first()
        if acc:
            return acc
        parent = Account.objects.for_company(company).filter(code="4000").first()
        if parent is None:
            return Account.objects.for_company(company).get(system_code="SALES")
        return Account.objects.create(
            company=company,
            code="4102",
            name="سماحات وخصومات المبيعات",
            parent=parent,
            account_type=Account.AccountType.REVENUE,
            normal_balance=Account.NormalBalance.DEBIT,
            is_postable=True,
            is_active=True,
            is_system=True,
            system_code="SALES_ALLOWANCES",
        )
    else:
        acc = Account.objects.for_company(company).filter(system_code="PURCHASE_ALLOWANCES").first()
        if acc:
            return acc
        acc = Account.objects.for_company(company).filter(code="5105").first()
        if acc:
            return acc
        parent = Account.objects.for_company(company).filter(code="5000").first()
        if parent is None:
            return Account.objects.for_company(company).get(system_code="COGS")
        return Account.objects.create(
            company=company,
            code="5105",
            name="سماحات وخصومات المشتريات",
            parent=parent,
            account_type=Account.AccountType.EXPENSE,
            normal_balance=Account.NormalBalance.CREDIT,
            is_postable=True,
            is_active=True,
            is_system=True,
            system_code="PURCHASE_ALLOWANCES",
        )


def _build_journal_lines(
    *,
    company: Company,
    kind: str,
    party_name: str,
    amount: Decimal,
    exchange_rate: Decimal,
    currency: str,
    invoice_number: str,
    reason: str,
) -> list[dict]:
    ChartOfAccountsService.ensure_default_chart(company=company)
    ar_acc = Account.objects.for_company(company).get(system_code="AR")
    ap_acc = Account.objects.for_company(company).get(system_code="AP")
    sales_acc = Account.objects.for_company(company).get(system_code="SALES")
    sales_allow_acc = _ensure_allowance_account(company, is_sales=True)
    purch_allow_acc = _ensure_allowance_account(company, is_sales=False)

    desc = f"{AdjustmentVoucher.VoucherKind(kind).label} — فاتورة {invoice_number}: {reason}"[:300]

    if kind == AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE:
        raw_lines = [
            (sales_allow_acc, JournalLine.PartyType.NONE, "", amount, ZERO),
            (ar_acc, JournalLine.PartyType.CUSTOMER, party_name, ZERO, amount),
        ]
    elif kind == AdjustmentVoucher.VoucherKind.SALES_CHARGE:
        raw_lines = [
            (ar_acc, JournalLine.PartyType.CUSTOMER, party_name, amount, ZERO),
            (sales_acc, JournalLine.PartyType.NONE, "", ZERO, amount),
        ]
    elif kind == AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE:
        raw_lines = [
            (ap_acc, JournalLine.PartyType.SUPPLIER, party_name, amount, ZERO),
            (purch_allow_acc, JournalLine.PartyType.NONE, "", ZERO, amount),
        ]
    else:  # PURCHASE_CHARGE
        raw_lines = [
            (purch_allow_acc, JournalLine.PartyType.NONE, "", amount, ZERO),
            (ap_acc, JournalLine.PartyType.SUPPLIER, party_name, ZERO, amount),
        ]

    fx = Decimal("1.000000") if currency == Currency.IQD else exchange_rate
    lines = []
    for acc, ptype, pname, dr, cr in raw_lines:
        dr_iqd = (dr * fx).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        cr_iqd = (cr * fx).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        lines.append(
            {
                "account_id": acc.id,
                "account_code": acc.code,
                "account_name": acc.name,
                "party_type": ptype,
                "party_name": pname,
                "movement_type": JournalLine.MovementType.ADJUSTMENT,
                "debit": dr,
                "credit": cr,
                "debit_iqd": dr_iqd,
                "credit_iqd": cr_iqd,
                "description": desc,
            }
        )
    return lines


class AdjustmentVoucherService:
    @staticmethod
    def _resolve_invoice(
        *,
        company: Company,
        membership: CompanyMembership,
        kind: str,
        invoice_id,
    ):
        allowed_branches = get_allowed_branch_ids(company, membership)
        if _is_sales_kind(kind):
            qs = SalesInvoice.objects.for_company(company).select_related("branch")
            if allowed_branches is not None:
                qs = qs.filter(branch_id__in=allowed_branches)
            inv = qs.filter(id=invoice_id).first()
            if inv is None:
                raise NotFoundServiceError(code="INVOICE_NOT_FOUND", message="فاتورة المبيعات غير موجودة أو خارج نطاق صلاحيتك.")
            if inv.status in (SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED):
                raise ValidationServiceError(
                    code="INVOICE_NOT_POSTED",
                    message="يجب أن تكون الفاتورة مرحّلة لإصدار سند خصم أو سماح عليها.",
                )
            return inv, None
        else:
            qs = PurchaseInvoice.objects.for_company(company).select_related("branch")
            if allowed_branches is not None:
                qs = qs.filter(branch_id__in=allowed_branches)
            inv = qs.filter(id=invoice_id).first()
            if inv is None:
                raise NotFoundServiceError(code="INVOICE_NOT_FOUND", message="فاتورة المشتريات غير موجودة أو خارج نطاق صلاحيتك.")
            if inv.status in (PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED):
                raise ValidationServiceError(
                    code="INVOICE_NOT_POSTED",
                    message="يجب أن تكون فاتورة المشتريات مرحّلة لإصدار سند خصم أو سماح عليها.",
                )
            return None, inv

    @staticmethod
    def _compute_amount(*, invoice, amount_raw, percentage_raw) -> tuple[Decimal, Decimal | None]:
        pct = None
        if percentage_raw is not None and str(percentage_raw).strip() != "":
            pct = _to_dec(percentage_raw, "النسبة المئوية")
            if pct <= ZERO or pct > Decimal("100.00"):
                raise ValidationServiceError(
                    code="INVALID_PERCENTAGE",
                    message="النسبة المئوية يجب أن تكون أكبر من 0 ولا تتجاوز 100%.",
                )
            computed = (invoice.total_amount * pct / Decimal("100")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            return computed, pct
        amt = _to_dec(amount_raw, "المبلغ")
        if amt <= ZERO:
            raise ValidationServiceError(code="INVALID_AMOUNT", message="مبلغ السند يجب أن يكون أكبر من صفر.")
        return amt, None

    @staticmethod
    def preview_voucher(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_kind: str,
        invoice_id,
        amount=None,
        percentage=None,
        reason: str = "",
    ) -> dict:
        if voucher_kind not in AdjustmentVoucher.VoucherKind.values:
            raise ValidationServiceError(code="INVALID_VOUCHER_KIND", message="نوع السند غير صالح.")
        if not membership_has_permission(membership, _perm_for(voucher_kind, "view")):
            raise PermissionDeniedError(message="ليست لديك صلاحية معاينة سندات الخصم والسماح.")

        s_inv, p_inv = AdjustmentVoucherService._resolve_invoice(
            company=company, membership=membership, kind=voucher_kind, invoice_id=invoice_id
        )
        inv = s_inv or p_inv
        amt, pct = AdjustmentVoucherService._compute_amount(
            invoice=inv, amount_raw=amount, percentage_raw=percentage
        )

        is_reduction = _is_reduction_kind(voucher_kind)
        if is_reduction and amt > inv.remaining_amount:
            raise ValidationServiceError(
                code="EXCEEDS_INVOICE_REMAINING",
                message=f"مبلغ سند السماح ({_q2(amt)} {inv.currency}) يتجاوز المتبقي من الفاتورة ({_q2(inv.remaining_amount)} {inv.currency}).",
            )

        party_name = s_inv.customer_name if s_inv else p_inv.supplier_name
        contact_type = Contact.ContactType.CUSTOMER if s_inv else Contact.ContactType.SUPPLIER
        contact = Contact.objects.for_company(company).filter(
            contact_type=contact_type, name__iexact=party_name
        ).first()

        current_bal_iqd = ZERO
        current_bal_usd = ZERO
        if contact:
            current_bal_iqd, current_bal_usd = ContactLedgerService.get_contact_balance(
                company=company, membership=membership, contact=contact
            )

        signed_delta = -amt if is_reduction else amt
        fx = Decimal("1.000000") if inv.currency == Currency.IQD else inv.exchange_rate
        delta_iqd = (signed_delta * fx).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        delta_usd = signed_delta if inv.currency == Currency.USD else ZERO

        new_remaining = (inv.remaining_amount + signed_delta).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        lines = _build_journal_lines(
            company=company,
            kind=voucher_kind,
            party_name=party_name,
            amount=amt,
            exchange_rate=inv.exchange_rate,
            currency=inv.currency,
            invoice_number=inv.invoice_number,
            reason=reason or "معاينة",
        )

        return {
            "voucher_kind": voucher_kind,
            "invoice_id": str(inv.id),
            "invoice_number": inv.invoice_number,
            "party_name": party_name,
            "currency": inv.currency,
            "exchange_rate": str(inv.exchange_rate),
            "invoice_total": _q2(inv.total_amount),
            "invoice_remaining_before": _q2(inv.remaining_amount),
            "invoice_remaining_after": _q2(new_remaining),
            "amount": _q2(amt),
            "percentage": _q2(pct) if pct is not None else None,
            "balance_direction": "-" if is_reduction else "+",
            "party_balance_before_iqd": _q2(current_bal_iqd),
            "party_balance_after_iqd": _q2(current_bal_iqd + delta_iqd),
            "party_balance_before_usd": _q2(current_bal_usd),
            "party_balance_after_usd": _q2(current_bal_usd + delta_usd),
            "journal_lines": [
                {
                    "account_code": ln["account_code"],
                    "account_name": ln["account_name"],
                    "party_name": ln["party_name"],
                    "debit": _q2(ln["debit"]),
                    "credit": _q2(ln["credit"]),
                    "debit_iqd": _q2(ln["debit_iqd"]),
                    "credit_iqd": _q2(ln["credit_iqd"]),
                    "description": ln["description"],
                }
                for ln in lines
            ],
        }

    @staticmethod
    @transaction.atomic
    def create_voucher(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_kind: str,
        invoice_id,
        voucher_date: date,
        reason: str,
        amount=None,
        percentage=None,
        branch_id=None,
        notes: str = "",
        post_now: bool = False,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if voucher_kind not in AdjustmentVoucher.VoucherKind.values:
            raise ValidationServiceError(code="INVALID_VOUCHER_KIND", message="نوع السند غير صالح.")
        if not membership_has_permission(membership, _perm_for(voucher_kind, "create")):
            raise PermissionDeniedError(message="ليست لديك صلاحية إنشاء سند خصم أو سماح.")
        if post_now and not membership_has_permission(membership, _perm_for(voucher_kind, "post")):
            raise PermissionDeniedError(message="ليست لديك صلاحية ترحيل سندات الخصم والسماح.")

        clean_reason = (reason or "").strip()
        if not clean_reason:
            raise ValidationServiceError(code="REASON_REQUIRED", message="سبب السند إلزامي.")

        s_inv, p_inv = AdjustmentVoucherService._resolve_invoice(
            company=company, membership=membership, kind=voucher_kind, invoice_id=invoice_id
        )
        inv = s_inv or p_inv
        amt, pct = AdjustmentVoucherService._compute_amount(
            invoice=inv, amount_raw=amount, percentage_raw=percentage
        )

        if _is_reduction_kind(voucher_kind) and amt > inv.remaining_amount:
            raise ValidationServiceError(
                code="EXCEEDS_INVOICE_REMAINING",
                message=f"مبلغ سند السماح ({_q2(amt)} {inv.currency}) يتجاوز المتبقي من الفاتورة ({_q2(inv.remaining_amount)} {inv.currency}).",
            )

        branch = inv.branch
        if branch_id:
            allowed_branches = get_allowed_branch_ids(company, membership)
            b_qs = Branch.objects.for_company(company).filter(id=branch_id, is_active=True)
            if allowed_branches is not None:
                b_qs = b_qs.filter(id__in=allowed_branches)
            chosen_b = b_qs.first()
            if chosen_b is None:
                raise ValidationServiceError(code="INVALID_BRANCH", message="الفرع المختار غير صالح أو خارج نطاق صلاحيتك.")
            branch = chosen_b

        party_name = s_inv.customer_name if s_inv else p_inv.supplier_name
        v_num = _next_voucher_number(company, voucher_kind, voucher_date)

        voucher = AdjustmentVoucher.objects.create(
            company=company,
            voucher_number=v_num,
            voucher_kind=voucher_kind,
            status=AdjustmentVoucher.Status.DRAFT,
            branch=branch,
            voucher_date=voucher_date,
            currency=inv.currency,
            exchange_rate=inv.exchange_rate,
            party_name=party_name,
            sales_invoice=s_inv,
            purchase_invoice=p_inv,
            amount=amt,
            percentage=pct,
            reason=clean_reason[:300],
            notes=(notes or "").strip()[:500],
            created_by=actor,
        )

        AuditService.log(
            action=AuditLog.Action.DISCOUNT_VOUCHER_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="AdjustmentVoucher",
            target_id=voucher.id,
            metadata={
                "voucher_number": voucher.voucher_number,
                "voucher_kind": voucher.voucher_kind,
                "invoice_number": inv.invoice_number,
                "party_name": party_name,
                "amount": _q2(amt),
                "currency": inv.currency,
            },
            request=request,
        )

        if post_now:
            return AdjustmentVoucherService.post_voucher(
                company=company,
                membership=membership,
                voucher_id=voucher.id,
                actor=actor,
                active_branch=branch,
                request=request,
            )

        return AdjustmentVoucherService._serialize(voucher)

    @staticmethod
    @transaction.atomic
    def post_voucher(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_id,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        voucher = (
            AdjustmentVoucher.objects.select_for_update(of=("self",))
            .for_company(company)
            .select_related("branch", "sales_invoice", "purchase_invoice")
            .filter(id=voucher_id)
            .first()
        )
        if voucher is None:
            raise NotFoundServiceError(code="VOUCHER_NOT_FOUND", message="السند غير موجود.")
        if not membership_has_permission(membership, _perm_for(voucher.voucher_kind, "post")):
            raise PermissionDeniedError(message="ليست لديك صلاحية ترحيل هذا السند.")
        if voucher.status != AdjustmentVoucher.Status.DRAFT:
            raise ValidationServiceError(code="INVALID_STATUS", message="يمكن ترحيل السندات في حالة المسودة فقط.")

        inv = voucher.sales_invoice or voucher.purchase_invoice
        if inv is None or inv.status in ("DRAFT", "CANCELLED"):
            raise ValidationServiceError(code="INVOICE_NOT_POSTED", message="الفاتورة المرتبطة لم تعد مرحّلة.")

        is_reduction = _is_reduction_kind(voucher.voucher_kind)
        if is_reduction and voucher.amount > inv.remaining_amount:
            raise ValidationServiceError(
                code="EXCEEDS_INVOICE_REMAINING",
                message=f"مبلغ سند السماح ({_q2(voucher.amount)} {voucher.currency}) يتجاوز المتبقي من الفاتورة ({_q2(inv.remaining_amount)} {voucher.currency}).",
            )

        lines_data = _build_journal_lines(
            company=company,
            kind=voucher.voucher_kind,
            party_name=voucher.party_name,
            amount=voucher.amount,
            exchange_rate=voucher.exchange_rate,
            currency=voucher.currency,
            invoice_number=inv.invoice_number,
            reason=voucher.reason,
        )

        je = JournalEntryService.create_system_entry(
            company=company,
            branch=voucher.branch,
            entry_date=voucher.voucher_date,
            currency=voucher.currency,
            exchange_rate=voucher.exchange_rate,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=f"{AdjustmentVoucher.VoucherKind(voucher.voucher_kind).label} {voucher.voucher_number} — {voucher.party_name} ({inv.invoice_number})",
            source_module="ADJUSTMENT_VOUCHER",
            source_reference=voucher.voucher_number,
            lines=[
                {
                    "account_id": ln["account_id"],
                    "party_type": ln["party_type"],
                    "party_name": ln["party_name"],
                    "movement_type": ln["movement_type"],
                    "debit": ln["debit"],
                    "credit": ln["credit"],
                    "description": ln["description"],
                }
                for ln in lines_data
            ],
            actor=actor,
            request=request,
        )

        # Update invoice remaining amount
        if is_reduction:
            inv.remaining_amount = (inv.remaining_amount - voucher.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        else:
            inv.remaining_amount = (inv.remaining_amount + voucher.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        inv.save(update_fields=["remaining_amount", "updated_at"])

        voucher.status = AdjustmentVoucher.Status.POSTED
        voucher.journal_entry = je
        voucher.posted_by = actor
        voucher.posted_at = timezone.now()
        voucher.save(update_fields=["status", "journal_entry", "posted_by", "posted_at", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.DISCOUNT_VOUCHER_POSTED,
            actor=actor,
            company=company,
            branch=voucher.branch,
            target_type="AdjustmentVoucher",
            target_id=voucher.id,
            metadata={
                "voucher_number": voucher.voucher_number,
                "voucher_kind": voucher.voucher_kind,
                "invoice_number": inv.invoice_number,
                "amount": _q2(voucher.amount),
                "currency": voucher.currency,
                "journal_entry_number": je.entry_number,
            },
            request=request,
        )

        return AdjustmentVoucherService._serialize(voucher)

    @staticmethod
    @transaction.atomic
    def cancel_voucher(
        *,
        company: Company,
        membership: CompanyMembership,
        voucher_id,
        reason: str,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        clean_reason = (reason or "").strip()
        if not clean_reason:
            raise ValidationServiceError(code="CANCEL_REASON_REQUIRED", message="سبب الإلغاء إلزامي.")

        voucher = (
            AdjustmentVoucher.objects.select_for_update(of=("self",))
            .for_company(company)
            .select_related("branch", "sales_invoice", "purchase_invoice", "journal_entry")
            .filter(id=voucher_id)
            .first()
        )
        if voucher is None:
            raise NotFoundServiceError(code="VOUCHER_NOT_FOUND", message="السند غير موجود.")
        if not membership_has_permission(membership, _perm_for(voucher.voucher_kind, "cancel")):
            raise PermissionDeniedError(message="ليست لديك صلاحية إلغاء أو عكس هذا السند.")
        if voucher.status == AdjustmentVoucher.Status.CANCELLED:
            raise ValidationServiceError(code="ALREADY_CANCELLED", message="السند ملغي مسبقاً.")

        inv = voucher.sales_invoice or voucher.purchase_invoice
        rev_je = None

        if voucher.status == AdjustmentVoucher.Status.POSTED:
            if voucher.journal_entry and voucher.journal_entry.status == JournalEntry.Status.POSTED:
                rev_je = JournalEntryService.reverse_entry(
                    company=company,
                    membership=membership,
                    entry_id=voucher.journal_entry_id,
                    reversal_date=date.today(),
                    description=f"إلغاء {voucher.voucher_number}: {clean_reason}",
                    actor=actor,
                    request=request,
                )
            # Restore invoice remaining amount
            if inv:
                if _is_reduction_kind(voucher.voucher_kind):
                    inv.remaining_amount = (inv.remaining_amount + voucher.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                else:
                    inv.remaining_amount = max(
                        ZERO,
                        (inv.remaining_amount - voucher.amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP),
                    )
                inv.save(update_fields=["remaining_amount", "updated_at"])

        voucher.status = AdjustmentVoucher.Status.CANCELLED
        voucher.reversal_journal_entry = rev_je
        voucher.cancel_reason = clean_reason[:300]
        voucher.cancelled_by = actor
        voucher.cancelled_at = timezone.now()
        voucher.save(
            update_fields=[
                "status",
                "reversal_journal_entry",
                "cancel_reason",
                "cancelled_by",
                "cancelled_at",
                "updated_at",
            ]
        )

        AuditService.log(
            action=AuditLog.Action.DISCOUNT_VOUCHER_CANCELLED,
            actor=actor,
            company=company,
            branch=voucher.branch,
            target_type="AdjustmentVoucher",
            target_id=voucher.id,
            metadata={
                "voucher_number": voucher.voucher_number,
                "voucher_kind": voucher.voucher_kind,
                "cancel_reason": clean_reason,
                "reversal_entry_number": rev_je.entry_number if rev_je else None,
            },
            request=request,
        )

        return AdjustmentVoucherService._serialize(voucher)

    @staticmethod
    def list_vouchers(
        *,
        company: Company,
        membership: CompanyMembership,
        domain: str,  # "SALES" or "PURCHASES"
        voucher_kind: str | None = None,
        status_filter: str | None = None,
        search: str | None = None,
        branch_ids: set | None = None,
    ) -> list[dict]:
        perm = "sales.discount_voucher_view" if domain == "SALES" else "purchases.discount_voucher_view"
        if not membership_has_permission(membership, perm):
            raise PermissionDeniedError(message="ليست لديك صلاحية عرض سندات الخصم والسماح.")

        kinds = (
            [AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE, AdjustmentVoucher.VoucherKind.SALES_CHARGE]
            if domain == "SALES"
            else [AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE, AdjustmentVoucher.VoucherKind.PURCHASE_CHARGE]
        )
        qs = (
            AdjustmentVoucher.objects.for_company(company)
            .filter(voucher_kind__in=kinds)
            .select_related(
                "branch",
                "sales_invoice",
                "purchase_invoice",
                "journal_entry",
                "reversal_journal_entry",
                "created_by",
                "posted_by",
                "cancelled_by",
            )
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        else:
            allowed_branches = get_allowed_branch_ids(company, membership)
            if allowed_branches is not None:
                qs = qs.filter(branch_id__in=allowed_branches)
        if voucher_kind in kinds:
            qs = qs.filter(voucher_kind=voucher_kind)
        if status_filter in AdjustmentVoucher.Status.values:
            qs = qs.filter(status=status_filter)
        if search:
            term = search.strip()
            from django.db.models import Q
            qs = qs.filter(
                Q(voucher_number__icontains=term)
                | Q(party_name__icontains=term)
                | Q(reason__icontains=term)
                | Q(sales_invoice__invoice_number__icontains=term)
                | Q(purchase_invoice__invoice_number__icontains=term)
            )
        return [AdjustmentVoucherService._serialize(v) for v in qs[:200]]

    @staticmethod
    def _serialize(v: AdjustmentVoucher) -> dict:
        inv = v.sales_invoice or v.purchase_invoice
        return {
            "id": str(v.id),
            "voucher_number": v.voucher_number,
            "voucher_kind": v.voucher_kind,
            "status": v.status,
            "branch_id": str(v.branch_id),
            "branch_name": v.branch.name if v.branch else "",
            "voucher_date": v.voucher_date.isoformat(),
            "currency": v.currency,
            "exchange_rate": str(v.exchange_rate),
            "party_name": v.party_name,
            "invoice_id": str(inv.id) if inv else None,
            "invoice_number": inv.invoice_number if inv else None,
            "invoice_total": _q2(inv.total_amount) if inv else None,
            "invoice_remaining": _q2(inv.remaining_amount) if inv else None,
            "amount": _q2(v.amount),
            "percentage": _q2(v.percentage) if v.percentage is not None else None,
            "balance_direction": "-" if _is_reduction_kind(v.voucher_kind) else "+",
            "reason": v.reason,
            "notes": v.notes,
            "journal_entry_id": str(v.journal_entry_id) if v.journal_entry_id else None,
            "journal_entry_number": v.journal_entry.entry_number if v.journal_entry else None,
            "reversal_journal_entry_id": str(v.reversal_journal_entry_id) if v.reversal_journal_entry_id else None,
            "reversal_journal_entry_number": v.reversal_journal_entry.entry_number if v.reversal_journal_entry else None,
            "cancel_reason": v.cancel_reason,
            "created_by_name": v.created_by.full_name if v.created_by else None,
            "posted_by_name": v.posted_by.full_name if v.posted_by else None,
            "posted_at": v.posted_at.isoformat() if v.posted_at else None,
            "cancelled_by_name": v.cancelled_by.full_name if v.cancelled_by else None,
            "cancelled_at": v.cancelled_at.isoformat() if v.cancelled_at else None,
            "created_at": v.created_at.isoformat(),
        }
