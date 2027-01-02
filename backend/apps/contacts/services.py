from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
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
from apps.core.money import to_decimal, validate_positive_decimal
from apps.core.permissions import membership_has_permission
from apps.purchases.models import PurchaseInvoice, PurchaseReturn, SupplierPayment
from apps.sales.models import CustomerReceipt, SalesInvoice, SalesReturn
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.tenants.services import ExchangeRateService

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")
POSTED_INVOICE_STATUSES = ("POSTED", "PARTIALLY_RETURNED", "RETURNED")
DEFAULT_DUE_DAYS = 30


def _next_contact_code(*, company: Company, contact_type: str) -> str:
    existing = {
        (c or "").strip()
        for c in Contact.objects.select_for_update().for_company(company).values_list("code", flat=True)
    }
    base = 1000 if contact_type == Contact.ContactType.CUSTOMER else 2000
    max_num = base
    for c in existing:
        if len(c) == 4 and c.isdigit():
            n = int(c)
            if contact_type == Contact.ContactType.CUSTOMER and 1001 <= n < 2000 and n > max_num:
                max_num = n
            elif contact_type != Contact.ContactType.CUSTOMER and n >= 2001 and n > max_num:
                max_num = n
    nxt = max_num + 1
    while f"{nxt:04d}" in existing:
        nxt += 1
    return f"{nxt:04d}"


OPERATIONAL_CONTACT_SOURCE_MODULES = {
    "CONTACT_OPENING",
    "SALES_INVOICE",
    "SALES_RETURN",
    "CUSTOMER_RECEIPT",
    "TREASURY_RECEIPT",
    "PURCHASE_INVOICE",
    "PURCHASE_RETURN",
    "SUPPLIER_PAYMENT",
    "TREASURY_PAYMENT",
    "ADJUSTMENT_VOUCHER",
    "REVERSAL",
}


def _branch_filter_kwargs(membership: CompanyMembership, branch_ids: set | None = None) -> dict:
    if branch_ids is not None:
        return {"branch_id__in": branch_ids}
    if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
        return {"branch_id": membership.assigned_branch_id}
    return {}


class ContactLedgerService:
    """Computes live customer/supplier balances & chronological statements matching GL control accounts 100%."""

    @staticmethod
    def _opening_entries_for_contact(
        *, company: Company, membership: CompanyMembership, contact: Contact, branch_ids: set | None = None
    ) -> list[dict]:
        party_type = (
            JournalLine.PartyType.CUSTOMER
            if contact.contact_type == Contact.ContactType.CUSTOMER
            else JournalLine.PartyType.SUPPLIER
        )
        qs = JournalLine.objects.for_company(company).filter(
            entry__status=JournalEntry.Status.POSTED,
            entry__source_module="CONTACT_OPENING",
            party_type=party_type,
            party_name__iexact=contact.name,
        ).select_related("entry", "entry__branch")
        if branch_ids is not None:
            qs = qs.filter(entry__branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(entry__branch_id=membership.assigned_branch_id)
        rows = []
        for ln in qs.order_by("entry__entry_date", "created_at"):
            is_cust = contact.contact_type == Contact.ContactType.CUSTOMER
            debit_iqd = ln.debit_iqd
            credit_iqd = ln.credit_iqd
            # Customer balance = debit - credit; Supplier payable balance = credit - debit
            delta_iqd = (debit_iqd - credit_iqd) if is_cust else (credit_iqd - debit_iqd)
            delta_usd = (
                (ln.debit - ln.credit) if is_cust else (ln.credit - ln.debit)
            ) if ln.entry.currency == Currency.USD else ZERO
            rows.append(
                {
                    "date": ln.entry.entry_date,
                    "created_at": ln.created_at,
                    "doc_type": "OPENING",
                    "doc_id": str(ln.entry_id),
                    "doc_number": ln.entry.entry_number,
                    "description": ln.description or ln.entry.description,
                    "currency": ln.entry.currency,
                    "debit_iqd": debit_iqd,
                    "credit_iqd": credit_iqd,
                    "delta_iqd": delta_iqd,
                    "delta_usd": delta_usd,
                    "settlement_note": "",
                    "link_type": "entry",
                }
            )
        return rows

    @staticmethod
    def _direct_gl_entries_for_contact(
        *, company: Company, membership: CompanyMembership, contact: Contact, branch_ids: set | None = None
    ) -> list[dict]:
        """Include posted manual/direct GL lines touching AR (1103) or AP (2101) for this contact
        so the subledger statement and contacts list ALWAYS match the Trial Balance 100%."""
        is_cust = contact.contact_type == Contact.ContactType.CUSTOMER
        sys_code = "AR" if is_cust else "AP"
        non_reversal_op_modules = OPERATIONAL_CONTACT_SOURCE_MODULES - {"REVERSAL"}
        qs = (
            JournalLine.objects.for_company(company)
            .filter(
                entry__status__in=[JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED],
                account__system_code=sys_code,
                party_name__iexact=contact.name,
            )
            .exclude(entry__source_module__in=non_reversal_op_modules)
            .exclude(
                entry__entry_type=JournalEntry.EntryType.REVERSAL,
                entry__reversed_entry__source_module__in=non_reversal_op_modules,
            )
            .select_related("entry", "entry__branch", "entry__reversed_entry")
        )
        if branch_ids is not None:
            qs = qs.filter(entry__branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(entry__branch_id=membership.assigned_branch_id)

        rows = []
        for ln in qs.order_by("entry__entry_date", "created_at"):
            debit_iqd = ln.debit_iqd
            credit_iqd = ln.credit_iqd
            delta_iqd = (debit_iqd - credit_iqd) if is_cust else (credit_iqd - debit_iqd)
            delta_usd = (
                (ln.debit - ln.credit) if is_cust else (ln.credit - ln.debit)
            ) if ln.entry.currency == Currency.USD else ZERO
            rows.append(
                {
                    "date": ln.entry.entry_date,
                    "created_at": ln.created_at,
                    "doc_type": "MANUAL_JOURNAL",
                    "doc_id": str(ln.entry_id),
                    "doc_number": ln.entry.entry_number,
                    "description": ln.description or ln.entry.description or f"قيد محاسبي {ln.entry.entry_number}",
                    "currency": ln.entry.currency,
                    "debit_iqd": debit_iqd,
                    "credit_iqd": credit_iqd,
                    "delta_iqd": delta_iqd,
                    "delta_usd": delta_usd,
                    "settlement_note": "",
                    "link_type": "entry",
                }
            )
        return rows

    @staticmethod
    def build_statement(
        *,
        company: Company,
        membership: CompanyMembership,
        contact: Contact,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        bf = _branch_filter_kwargs(membership, branch_ids=branch_ids)
        events: list[dict] = list(
            ContactLedgerService._opening_entries_for_contact(
                company=company, membership=membership, contact=contact, branch_ids=branch_ids
            )
        )
        events.extend(
            ContactLedgerService._direct_gl_entries_for_contact(
                company=company, membership=membership, contact=contact, branch_ids=branch_ids
            )
        )

        if contact.contact_type == Contact.ContactType.CUSTOMER:
            invs = list(
                SalesInvoice.objects.for_company(company)
                .filter(customer_name__iexact=contact.name, status__in=POSTED_INVOICE_STATUSES, **bf)
                .order_by("invoice_date", "created_at")
            )
            inv_ids = [i.id for i in invs]
            rcvs = list(
                CustomerReceipt.objects.for_company(company)
                .filter(Q(invoice_id__in=inv_ids) | Q(customer_name__iexact=contact.name), **bf)
                .select_related("invoice", "journal_entry")
                .order_by("receipt_date", "created_at")
            )
            rcv_sum_by_inv: dict = {}
            for r in rcvs:
                if r.invoice_id:
                    rcv_sum_by_inv[r.invoice_id] = rcv_sum_by_inv.get(r.invoice_id, ZERO) + r.amount

            from apps.treasury.models import TreasuryVoucher
            tr_rcvs = list(
                TreasuryVoucher.objects.for_company(company)
                .filter(
                    voucher_type=TreasuryVoucher.VoucherType.RECEIPT,
                    status=TreasuryVoucher.Status.POSTED,
                    **bf,
                )
                .filter(Q(contact_id=contact.id) | Q(sales_invoice_id__in=inv_ids))
                .select_related("journal_entry", "sales_invoice")
                .order_by("voucher_date", "created_at")
            )
            for tv in tr_rcvs:
                if tv.sales_invoice_id:
                    rcv_sum_by_inv[tv.sales_invoice_id] = rcv_sum_by_inv.get(tv.sales_invoice_id, ZERO) + tv.amount

            rets = list(
                SalesReturn.objects.for_company(company)
                .filter(invoice_id__in=inv_ids, **bf)
                .select_related("invoice", "journal_entry")
                .order_by("return_date", "created_at")
            )

            for inv in invs:
                rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
                tot_iqd = (inv.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                events.append(
                    {
                        "date": inv.invoice_date,
                        "created_at": inv.created_at,
                        "doc_type": "SALES_INVOICE",
                        "doc_id": str(inv.id),
                        "doc_number": inv.invoice_number,
                        "description": inv.notes or f"فاتورة مبيعات {inv.invoice_number}",
                        "currency": inv.currency,
                        "debit_iqd": tot_iqd,
                        "credit_iqd": ZERO,
                        "delta_iqd": tot_iqd,
                        "delta_usd": inv.total_amount if inv.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "invoice",
                    }
                )
                initial_paid = max(ZERO, inv.paid_amount - rcv_sum_by_inv.get(inv.id, ZERO))
                if initial_paid > ZERO:
                    paid_iqd = (initial_paid * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                    events.append(
                        {
                            "date": inv.invoice_date,
                            "created_at": inv.created_at,
                            "doc_type": "INVOICE_CASH_PAYMENT",
                            "doc_id": str(inv.id),
                            "doc_number": inv.invoice_number,
                            "description": f"دفعة نقدية مع الفاتورة {inv.invoice_number}",
                            "currency": inv.currency,
                            "debit_iqd": ZERO,
                            "credit_iqd": paid_iqd,
                            "delta_iqd": -paid_iqd,
                            "delta_usd": -initial_paid if inv.currency == Currency.USD else ZERO,
                            "settlement_note": "",
                            "link_type": "invoice",
                        }
                    )

            for ret in rets:
                inv = ret.invoice
                rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
                ret_iqd = (ret.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                if ret.settlement_type == SalesReturn.SettlementType.AR_CREDIT:
                    events.append(
                        {
                            "date": ret.return_date,
                            "created_at": ret.created_at,
                            "doc_type": "SALES_RETURN",
                            "doc_id": str(ret.id),
                            "doc_number": ret.return_number,
                            "description": ret.notes or f"مرتجع مبيعات {ret.return_number} (خصم من الذمة)",
                            "currency": inv.currency,
                            "debit_iqd": ZERO,
                            "credit_iqd": ret_iqd,
                            "delta_iqd": -ret_iqd,
                            "delta_usd": -ret.total_amount if inv.currency == Currency.USD else ZERO,
                            "settlement_note": "AR_CREDIT",
                            "link_type": "return",
                        }
                    )
                else:
                    events.append(
                        {
                            "date": ret.return_date,
                            "created_at": ret.created_at,
                            "doc_type": "SALES_RETURN_CASH",
                            "doc_id": str(ret.id),
                            "doc_number": ret.return_number,
                            "description": f"{ret.notes or 'مرتجع مبيعات'} ({ret.return_number} — تسوية نقداً)",
                            "currency": inv.currency,
                            "debit_iqd": ret_iqd,
                            "credit_iqd": ret_iqd,
                            "delta_iqd": ZERO,
                            "delta_usd": ZERO,
                            "settlement_note": f"CASH:{ret_iqd}",
                            "link_type": "return",
                        }
                    )

            for rcv in rcvs:
                events.append(
                    {
                        "date": rcv.receipt_date,
                        "created_at": rcv.created_at,
                        "doc_type": "CUSTOMER_RECEIPT",
                        "doc_id": str(rcv.id),
                        "doc_number": rcv.receipt_number,
                        "description": rcv.notes or f"سند قبض {rcv.receipt_number}",
                        "currency": rcv.currency,
                        "debit_iqd": ZERO,
                        "credit_iqd": rcv.amount_iqd,
                        "delta_iqd": -rcv.amount_iqd,
                        "delta_usd": -rcv.amount if rcv.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "receipt",
                    }
                )
            for tv in tr_rcvs:
                events.append(
                    {
                        "date": tv.voucher_date,
                        "created_at": tv.created_at,
                        "doc_type": "CUSTOMER_RECEIPT",
                        "doc_id": str(tv.id),
                        "doc_number": tv.voucher_number,
                        "description": tv.description or f"سند قبض {tv.voucher_number}",
                        "currency": tv.currency,
                        "debit_iqd": ZERO,
                        "credit_iqd": tv.amount_iqd,
                        "delta_iqd": -tv.amount_iqd,
                        "delta_usd": -tv.amount if tv.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "voucher",
                    }
                )
            from apps.contacts.models import AdjustmentVoucher
            adj_vouchers = list(
                AdjustmentVoucher.objects.for_company(company)
                .filter(
                    voucher_kind__in=[
                        AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
                        AdjustmentVoucher.VoucherKind.SALES_CHARGE,
                    ],
                    status=AdjustmentVoucher.Status.POSTED,
                    party_name__iexact=contact.name,
                    **bf,
                )
                .select_related("sales_invoice", "journal_entry")
                .order_by("voucher_date", "created_at")
            )
            for av in adj_vouchers:
                fx = av.exchange_rate if av.currency == Currency.USD else Decimal("1")
                amt_iqd = (av.amount * fx).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                is_allow = av.voucher_kind == AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE
                events.append(
                    {
                        "date": av.voucher_date,
                        "created_at": av.created_at,
                        "doc_type": av.voucher_kind,
                        "doc_id": str(av.journal_entry_id) if av.journal_entry_id else (str(av.sales_invoice_id) if av.sales_invoice_id else str(av.id)),
                        "doc_number": av.voucher_number,
                        "description": f"{AdjustmentVoucher.VoucherKind(av.voucher_kind).label} ({av.sales_invoice.invoice_number if av.sales_invoice else ''}) — {av.reason}",
                        "currency": av.currency,
                        "debit_iqd": ZERO if is_allow else amt_iqd,
                        "credit_iqd": amt_iqd if is_allow else ZERO,
                        "delta_iqd": -amt_iqd if is_allow else amt_iqd,
                        "delta_usd": (-av.amount if is_allow else av.amount) if av.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "entry" if av.journal_entry_id else "invoice",
                    }
                )
        else:
            # SUPPLIER
            pinvs = list(
                PurchaseInvoice.objects.for_company(company)
                .filter(supplier_name__iexact=contact.name, status__in=POSTED_INVOICE_STATUSES, **bf)
                .order_by("invoice_date", "created_at")
            )
            pinv_ids = [i.id for i in pinvs]
            pays = list(
                SupplierPayment.objects.for_company(company)
                .filter(Q(invoice_id__in=pinv_ids) | Q(supplier_name__iexact=contact.name), **bf)
                .select_related("invoice", "journal_entry")
                .order_by("payment_date", "created_at")
            )
            pay_sum_by_inv: dict = {}
            for p in pays:
                if p.invoice_id:
                    pay_sum_by_inv[p.invoice_id] = pay_sum_by_inv.get(p.invoice_id, ZERO) + p.amount

            from apps.treasury.models import TreasuryVoucher
            tr_pays = list(
                TreasuryVoucher.objects.for_company(company)
                .filter(
                    voucher_type=TreasuryVoucher.VoucherType.PAYMENT,
                    status=TreasuryVoucher.Status.POSTED,
                    **bf,
                )
                .filter(Q(contact_id=contact.id) | Q(purchase_invoice_id__in=pinv_ids))
                .select_related("journal_entry", "purchase_invoice")
                .order_by("voucher_date", "created_at")
            )
            for tp in tr_pays:
                if tp.purchase_invoice_id:
                    pay_sum_by_inv[tp.purchase_invoice_id] = pay_sum_by_inv.get(tp.purchase_invoice_id, ZERO) + tp.amount

            prets = list(
                PurchaseReturn.objects.for_company(company)
                .filter(invoice_id__in=pinv_ids, **bf)
                .select_related("invoice", "journal_entry")
                .order_by("return_date", "created_at")
            )

            for inv in pinvs:
                rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
                tot_iqd = (inv.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                events.append(
                    {
                        "date": inv.invoice_date,
                        "created_at": inv.created_at,
                        "doc_type": "PURCHASE_INVOICE",
                        "doc_id": str(inv.id),
                        "doc_number": inv.invoice_number,
                        "description": inv.notes or f"فاتورة مشتريات {inv.invoice_number}",
                        "currency": inv.currency,
                        "debit_iqd": ZERO,
                        "credit_iqd": tot_iqd,
                        "delta_iqd": tot_iqd,
                        "delta_usd": inv.total_amount if inv.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "pinvoice",
                    }
                )
                initial_paid = max(ZERO, inv.paid_amount - pay_sum_by_inv.get(inv.id, ZERO))
                if initial_paid > ZERO:
                    paid_iqd = (initial_paid * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                    events.append(
                        {
                            "date": inv.invoice_date,
                            "created_at": inv.created_at,
                            "doc_type": "PURCHASE_CASH_PAYMENT",
                            "doc_id": str(inv.id),
                            "doc_number": inv.invoice_number,
                            "description": f"دفعة نقدية مع فاتورة الشراء {inv.invoice_number}",
                            "currency": inv.currency,
                            "debit_iqd": paid_iqd,
                            "credit_iqd": ZERO,
                            "delta_iqd": -paid_iqd,
                            "delta_usd": -initial_paid if inv.currency == Currency.USD else ZERO,
                            "settlement_note": "",
                            "link_type": "pinvoice",
                        }
                    )

            for ret in prets:
                inv = ret.invoice
                rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
                ret_iqd = (ret.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                if ret.settlement_type == PurchaseReturn.SettlementType.AP_DEBIT:
                    events.append(
                        {
                            "date": ret.return_date,
                            "created_at": ret.created_at,
                            "doc_type": "PURCHASE_RETURN",
                            "doc_id": str(ret.invoice_id),
                            "doc_number": ret.return_number,
                            "description": ret.notes or f"مرتجع مشتريات {ret.return_number} (خصم من الذمة)",
                            "currency": inv.currency,
                            "debit_iqd": ret_iqd,
                            "credit_iqd": ZERO,
                            "delta_iqd": -ret_iqd,
                            "delta_usd": -ret.total_amount if inv.currency == Currency.USD else ZERO,
                            "settlement_note": "AP_DEBIT",
                            "link_type": "pinvoice",
                        }
                    )
                else:
                    events.append(
                        {
                            "date": ret.return_date,
                            "created_at": ret.created_at,
                            "doc_type": "PURCHASE_RETURN_CASH",
                            "doc_id": str(ret.invoice_id),
                            "doc_number": ret.return_number,
                            "description": f"{ret.notes or 'مرتجع مشتريات'} — تسوية نقداً ({ret_iqd:,.0f})",
                            "currency": inv.currency,
                            "debit_iqd": ZERO,
                            "credit_iqd": ZERO,
                            "delta_iqd": ZERO,
                            "delta_usd": ZERO,
                            "settlement_note": f"CASH:{ret_iqd}",
                            "link_type": "pinvoice",
                        }
                    )

            for pay in pays:
                events.append(
                    {
                        "date": pay.payment_date,
                        "created_at": pay.created_at,
                        "doc_type": "SUPPLIER_PAYMENT",
                        "doc_id": str(pay.journal_entry_id) if pay.journal_entry_id else (str(pay.invoice_id) if pay.invoice_id else str(pay.id)),
                        "doc_number": pay.payment_number,
                        "description": pay.notes or f"سند دفع مورد {pay.payment_number}",
                        "currency": pay.currency,
                        "debit_iqd": pay.amount_iqd,
                        "credit_iqd": ZERO,
                        "delta_iqd": -pay.amount_iqd,
                        "delta_usd": -pay.amount if pay.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "entry" if pay.journal_entry_id else "pinvoice",
                    }
                )
            for tp in tr_pays:
                events.append(
                    {
                        "date": tp.voucher_date,
                        "created_at": tp.created_at,
                        "doc_type": "SUPPLIER_PAYMENT",
                        "doc_id": str(tp.journal_entry_id) if tp.journal_entry_id else (str(tp.purchase_invoice_id) if tp.purchase_invoice_id else str(tp.id)),
                        "doc_number": tp.voucher_number,
                        "description": tp.description or f"سند صرف {tp.voucher_number}",
                        "currency": tp.currency,
                        "debit_iqd": tp.amount_iqd,
                        "credit_iqd": ZERO,
                        "delta_iqd": -tp.amount_iqd,
                        "delta_usd": -tp.amount if tp.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "entry" if tp.journal_entry_id else "pinvoice",
                    }
                )
            from apps.contacts.models import AdjustmentVoucher
            adj_vouchers = list(
                AdjustmentVoucher.objects.for_company(company)
                .filter(
                    voucher_kind__in=[
                        AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE,
                        AdjustmentVoucher.VoucherKind.PURCHASE_CHARGE,
                    ],
                    status=AdjustmentVoucher.Status.POSTED,
                    party_name__iexact=contact.name,
                    **bf,
                )
                .select_related("purchase_invoice", "journal_entry")
                .order_by("voucher_date", "created_at")
            )
            for av in adj_vouchers:
                fx = av.exchange_rate if av.currency == Currency.USD else Decimal("1")
                amt_iqd = (av.amount * fx).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                is_allow = av.voucher_kind == AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE
                events.append(
                    {
                        "date": av.voucher_date,
                        "created_at": av.created_at,
                        "doc_type": av.voucher_kind,
                        "doc_id": str(av.journal_entry_id) if av.journal_entry_id else (str(av.purchase_invoice_id) if av.purchase_invoice_id else str(av.id)),
                        "doc_number": av.voucher_number,
                        "description": f"{AdjustmentVoucher.VoucherKind(av.voucher_kind).label} ({av.purchase_invoice.invoice_number if av.purchase_invoice else ''}) — {av.reason}",
                        "currency": av.currency,
                        "debit_iqd": amt_iqd if is_allow else ZERO,
                        "credit_iqd": ZERO if is_allow else amt_iqd,
                        "delta_iqd": -amt_iqd if is_allow else amt_iqd,
                        "delta_usd": (-av.amount if is_allow else av.amount) if av.currency == Currency.USD else ZERO,
                        "settlement_note": "",
                        "link_type": "entry" if av.journal_entry_id else "pinvoice",
                    }
                )

        # Sort chronologically
        events.sort(key=lambda e: (e["date"], e["created_at"]))

        opening_before_range = ZERO
        opening_before_range_usd = ZERO
        lines_out = []
        running_iqd = ZERO
        running_usd = ZERO
        total_debit_iqd = ZERO
        total_credit_iqd = ZERO

        for ev in events:
            if date_from and ev["date"] < date_from:
                opening_before_range += ev["delta_iqd"]
                opening_before_range_usd += ev["delta_usd"]
                running_iqd += ev["delta_iqd"]
                running_usd += ev["delta_usd"]
                continue
            if date_to and ev["date"] > date_to:
                continue
            running_iqd += ev["delta_iqd"]
            running_usd += ev["delta_usd"]
            total_debit_iqd += ev["debit_iqd"]
            total_credit_iqd += ev["credit_iqd"]
            lines_out.append(
                {
                    "date": ev["date"].isoformat(),
                    "doc_type": ev["doc_type"],
                    "doc_id": ev["doc_id"],
                    "doc_number": ev["doc_number"],
                    "description": ev["description"],
                    "currency": ev["currency"],
                    "debit_iqd": str(ev["debit_iqd"].quantize(TWO_PLACES)),
                    "credit_iqd": str(ev["credit_iqd"].quantize(TWO_PLACES)),
                    "running_balance_iqd": str(running_iqd.quantize(TWO_PLACES)),
                    "settlement_note": ev["settlement_note"],
                    "link_type": ev["link_type"],
                }
            )

        return {
            "contact": {
                "id": str(contact.id),
                "code": contact.code,
                "name": contact.name,
                "contact_type": contact.contact_type,
                "phone": contact.phone,
                "address": contact.address,
                "credit_limit_iqd": str(contact.credit_limit_iqd) if contact.credit_limit_iqd is not None else None,
                "remaining_credit_iqd": (
                    str(max(ZERO, contact.credit_limit_iqd - running_iqd).quantize(TWO_PLACES))
                    if contact.credit_limit_iqd is not None
                    else None
                ),
                "is_active": contact.is_active,
            },
            "opening_balance_iqd": str(opening_before_range.quantize(TWO_PLACES)),
            "total_debit_iqd": str(total_debit_iqd.quantize(TWO_PLACES)),
            "total_credit_iqd": str(total_credit_iqd.quantize(TWO_PLACES)),
            "closing_balance_iqd": str(running_iqd.quantize(TWO_PLACES)),
            "closing_balance_usd": str(running_usd.quantize(TWO_PLACES)),
            "lines": lines_out,
        }

    @staticmethod
    def get_contact_balance(
        *,
        company: Company,
        membership: CompanyMembership,
        contact: Contact,
        branch_ids: set | None = None,
    ) -> tuple[Decimal, Decimal]:
        st = ContactLedgerService.build_statement(
            company=company, membership=membership, contact=contact, branch_ids=branch_ids
        )
        return Decimal(st["closing_balance_iqd"]), Decimal(st["closing_balance_usd"])

    @staticmethod
    def get_invoice_party_snapshot(
        *,
        company: Company,
        membership: CompanyMembership | None,
        contact_type: str,
        party_name: str,
        currency: str,
        invoice_remaining_amount,
        is_posted: bool,
        fallback_phone: str = "",
        fallback_address: str = "",
    ) -> dict:
        clean_name = (party_name or "").strip()
        rem = to_decimal(invoice_remaining_amount or "0.00")
        contact = (
            Contact.objects.for_company(company)
            .filter(contact_type=contact_type, name__iexact=clean_name)
            .first()
            if clean_name
            else None
        )
        phone = (contact.phone if contact and contact.phone else fallback_phone) or ""
        address = (contact.address if contact and contact.address else fallback_address) or ""
        if contact is not None and membership is not None:
            bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(
                company=company, membership=membership, contact=contact
            )
            curr_bal = bal_usd if currency == Currency.USD else bal_iqd
            prev_bal = (curr_bal - rem) if is_posted else curr_bal
        else:
            prev_bal = ZERO
            curr_bal = rem if is_posted else ZERO
        return {
            "phone": phone,
            "address": address,
            "previous_balance": str(prev_bal.quantize(TWO_PLACES)),
            "current_balance": str(curr_bal.quantize(TWO_PLACES)),
        }


class ContactService:
    @staticmethod
    def _serialize(contact: Contact, bal_iqd: Decimal, bal_usd: Decimal) -> dict:
        return {
            "id": str(contact.id),
            "contact_type": contact.contact_type,
            "code": contact.code,
            "name": contact.name,
            "phone": contact.phone,
            "address": contact.address,
            "credit_limit_iqd": str(contact.credit_limit_iqd) if contact.credit_limit_iqd is not None else None,
            "notes": contact.notes,
            "is_active": contact.is_active,
            "has_opening_balance": contact.opening_journal_entry_id is not None,
            "opening_journal_entry_id": str(contact.opening_journal_entry_id) if contact.opening_journal_entry_id else None,
            "opening_journal_entry_number": contact.opening_journal_entry.entry_number if contact.opening_journal_entry else None,
            "balance_iqd": str(bal_iqd.quantize(TWO_PLACES)),
            "balance_usd": str(bal_usd.quantize(TWO_PLACES)),
            "remaining_credit_iqd": (
                str(max(ZERO, contact.credit_limit_iqd - bal_iqd).quantize(TWO_PLACES))
                if contact.credit_limit_iqd is not None
                else None
            ),
        }

    @staticmethod
    def list_contacts(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_type: str | None = None,
        search: str | None = None,
        is_active: bool | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.view"):
            raise PermissionDeniedError(message="Not allowed to view contacts.")
        qs = Contact.objects.for_company(company).select_related("opening_journal_entry")
        if contact_type in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            qs = qs.filter(contact_type=contact_type)
        if is_active is not None:
            qs = qs.filter(is_active=is_active)
        if search:
            term = search.strip()
            qs = qs.filter(Q(name__icontains=term) | Q(code__icontains=term) | Q(phone__icontains=term))

        items = []
        total_iqd = ZERO
        total_usd = ZERO
        for c in qs.order_by("name"):
            bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(
                company=company, membership=membership, contact=c, branch_ids=branch_ids
            )
            total_iqd += bal_iqd
            total_usd += bal_usd
            items.append(ContactService._serialize(c, bal_iqd, bal_usd))

        return {
            "summary": {
                "count": len(items),
                "total_balance_iqd": str(total_iqd.quantize(TWO_PLACES)),
                "total_balance_usd": str(total_usd.quantize(TWO_PLACES)),
            },
            "contacts": items,
        }

    @staticmethod
    @transaction.atomic
    def create_contact(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_type: str,
        name: str,
        phone: str = "",
        address: str = "",
        credit_limit_iqd=None,
        notes: str = "",
        code: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.manage"):
            raise PermissionDeniedError(message="Not allowed to manage contacts.")
        if contact_type not in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            raise ValidationServiceError(code="INVALID_CONTACT_TYPE", message="Contact type must be CUSTOMER or SUPPLIER.")
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValidationServiceError(code="NAME_REQUIRED", message="Contact name is required.")

        limit_val = None
        if credit_limit_iqd not in (None, ""):
            try:
                limit_val = to_decimal(credit_limit_iqd).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Credit limit must be a valid Decimal.") from exc
            if limit_val < ZERO:
                raise ValidationServiceError(code="NEGATIVE_CREDIT_LIMIT", message="Credit limit cannot be negative.")

        clean_code = (code or "").strip().upper() or _next_contact_code(company=company, contact_type=contact_type)
        try:
            c = Contact.objects.create(
                company=company,
                contact_type=contact_type,
                code=clean_code,
                name=clean_name,
                phone=(phone or "").strip(),
                address=(address or "").strip(),
                credit_limit_iqd=limit_val,
                notes=(notes or "").strip(),
                is_active=True,
                created_by=actor,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_CONTACT", message="A contact with this code or name already exists.") from exc

        AuditService.log(
            action=AuditLog.Action.CONTACT_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Contact",
            target_id=c.id,
            metadata={"code": c.code, "name": c.name, "contact_type": c.contact_type},
            request=request,
        )
        bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
        return ContactService._serialize(c, bal_iqd, bal_usd)

    @staticmethod
    @transaction.atomic
    def update_contact(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_id,
        data: dict,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.manage"):
            raise PermissionDeniedError(message="Not allowed to manage contacts.")
        c = Contact.objects.for_company(company).filter(id=contact_id).first()
        if c is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="Contact not found.")

        deactivated = False
        if "name" in data and (data["name"] or "").strip():
            c.name = data["name"].strip()
        if "phone" in data:
            c.phone = (data["phone"] or "").strip()
        if "address" in data:
            c.address = (data["address"] or "").strip()
        if "notes" in data:
            c.notes = (data["notes"] or "").strip()
        if "credit_limit_iqd" in data:
            raw_lim = data["credit_limit_iqd"]
            if raw_lim in (None, ""):
                c.credit_limit_iqd = None
            else:
                try:
                    val = to_decimal(raw_lim).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                except ValueError as exc:
                    raise ValidationServiceError(code=str(exc), message="Credit limit must be a valid Decimal.") from exc
                if val < ZERO:
                    raise ValidationServiceError(code="NEGATIVE_CREDIT_LIMIT", message="Credit limit cannot be negative.")
                c.credit_limit_iqd = val
        if "is_active" in data and bool(data["is_active"]) != c.is_active:
            c.is_active = bool(data["is_active"])
            if not c.is_active:
                deactivated = True

        try:
            c.save()
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_CONTACT", message="A contact with this name already exists.") from exc

        AuditService.log(
            action=AuditLog.Action.CONTACT_DEACTIVATED if deactivated else AuditLog.Action.CONTACT_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Contact",
            target_id=c.id,
            metadata={"code": c.code, "is_active": c.is_active, "reason": (data.get("reason") or "").strip()},
            request=request,
        )
        bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
        return ContactService._serialize(c, bal_iqd, bal_usd)

    @staticmethod
    @transaction.atomic
    def post_opening_balance(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_id,
        amount,
        entry_date: date,
        currency: str = Currency.IQD,
        exchange_rate=None,
        notes: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.opening_balance"):
            raise PermissionDeniedError(message="Not allowed to post contact opening balances.")
        c = Contact.objects.for_company(company).select_for_update().filter(id=contact_id).first()
        if c is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="Contact not found.")
        if c.opening_journal_entry_id is not None:
            raise ValidationServiceError(
                code="OPENING_BALANCE_EXISTS",
                message="Opening balance has already been posted for this contact.",
            )
        try:
            amt = validate_positive_decimal(amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Opening balance amount must be positive Decimal.") from exc

        if currency not in (Currency.IQD, Currency.USD):
            raise ValidationServiceError(code="INVALID_CURRENCY", message="Currency must be IQD or USD.")
        if currency == Currency.IQD:
            rate = Decimal("1.000000")
        else:
            if exchange_rate not in (None, ""):
                rate = validate_positive_decimal(exchange_rate)
            else:
                latest = ExchangeRateService.get_latest_rate(company=company)
                rate = latest.rate if latest else Decimal("1310.000000")

        branch = (
            membership.assigned_branch
            if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH
            else (active_branch or Branch.objects.for_company(company).filter(is_active=True).first())
        )
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Active branch is required.")

        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        cap_acc = Account.objects.for_company(company).get(system_code="CAPITAL")

        if c.contact_type == Contact.ContactType.CUSTOMER:
            ar_acc = Account.objects.for_company(company).get(system_code="AR")
            je_lines = [
                {
                    "account_id": str(ar_acc.id),
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": c.name,
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": notes or f"رصيد افتتاحي للعميل {c.name}",
                },
                {
                    "account_id": str(cap_acc.id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": notes or f"رصيد افتتاحي للعميل {c.name}",
                },
            ]
        else:
            ap_acc = Account.objects.for_company(company).get(system_code="AP")
            je_lines = [
                {
                    "account_id": str(cap_acc.id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": notes or f"رصيد افتتاحي للمورد {c.name}",
                },
                {
                    "account_id": str(ap_acc.id),
                    "party_type": JournalLine.PartyType.SUPPLIER,
                    "party_name": c.name,
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": notes or f"رصيد افتتاحي للمورد {c.name}",
                },
            ]

        je = JournalEntryService.create_system_entry(
            company=company,
            branch=branch,
            entry_date=entry_date,
            currency=currency,
            exchange_rate=rate,
            entry_type=JournalEntry.EntryType.OPENING,
            description=notes or f"رصيد افتتاحي — {c.name} ({c.code})",
            source_module="CONTACT_OPENING",
            source_reference=c.code,
            lines=je_lines,
            actor=actor,
            request=request,
        )
        c.opening_journal_entry = je
        c.save(update_fields=["opening_journal_entry", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.CONTACT_OPENING_POSTED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="Contact",
            target_id=c.id,
            metadata={"code": c.code, "name": c.name, "amount": str(amt), "currency": currency, "journal_entry": je.entry_number},
            request=request,
        )
        bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
        return ContactService._serialize(c, bal_iqd, bal_usd)

    @staticmethod
    def get_debts_overview(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.view"):
            raise PermissionDeniedError(message="Not allowed to view debts and receivables.")

        bf = _branch_filter_kwargs(membership, branch_ids=branch_ids)
        today = date.today()
        contacts = list(Contact.objects.for_company(company).select_related("opening_journal_entry"))

        receivables_iqd = ZERO
        receivables_usd = ZERO
        payables_iqd = ZERO
        payables_usd = ZERO
        debt_rows = []

        for c in contacts:
            bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(
                company=company, membership=membership, contact=c, branch_ids=branch_ids
            )
            if bal_iqd <= ZERO and bal_usd <= ZERO:
                continue

            if c.contact_type == Contact.ContactType.CUSTOMER:
                receivables_iqd += bal_iqd
                receivables_usd += bal_usd
                oldest_inv = (
                    SalesInvoice.objects.for_company(company)
                    .filter(
                        customer_name__iexact=c.name,
                        status__in=POSTED_INVOICE_STATUSES,
                        remaining_amount__gt=ZERO,
                        **bf,
                    )
                    .order_by("invoice_date", "created_at")
                    .first()
                )
                oldest_id = str(oldest_inv.id) if oldest_inv else (str(c.opening_journal_entry_id) if c.opening_journal_entry_id else None)
                oldest_num = oldest_inv.invoice_number if oldest_inv else (c.opening_journal_entry.entry_number if c.opening_journal_entry else None)
                oldest_date = oldest_inv.invoice_date if oldest_inv else (c.opening_journal_entry.entry_date if c.opening_journal_entry else today)
                link_type = "invoice" if oldest_inv else "entry"
            else:
                payables_iqd += bal_iqd
                payables_usd += bal_usd
                oldest_inv = (
                    PurchaseInvoice.objects.for_company(company)
                    .filter(
                        supplier_name__iexact=c.name,
                        status__in=POSTED_INVOICE_STATUSES,
                        remaining_amount__gt=ZERO,
                        **bf,
                    )
                    .order_by("invoice_date", "created_at")
                    .first()
                )
                oldest_id = str(oldest_inv.id) if oldest_inv else (str(c.opening_journal_entry_id) if c.opening_journal_entry_id else None)
                oldest_num = oldest_inv.invoice_number if oldest_inv else (c.opening_journal_entry.entry_number if c.opening_journal_entry else None)
                oldest_date = oldest_inv.invoice_date if oldest_inv else (c.opening_journal_entry.entry_date if c.opening_journal_entry else today)
                link_type = "pinvoice" if oldest_inv else "entry"

            due_date = oldest_date + timedelta(days=DEFAULT_DUE_DAYS)
            is_overdue = due_date < today
            days_overdue = (today - due_date).days if is_overdue else 0

            debt_rows.append(
                {
                    "contact_id": str(c.id),
                    "contact_type": c.contact_type,
                    "code": c.code,
                    "name": c.name,
                    "phone": c.phone,
                    "balance_iqd": str(bal_iqd.quantize(TWO_PLACES)),
                    "balance_usd": str(bal_usd.quantize(TWO_PLACES)),
                    "oldest_doc_id": oldest_id,
                    "oldest_doc_number": oldest_num,
                    "oldest_doc_date": oldest_date.isoformat(),
                    "due_date": due_date.isoformat(),
                    "is_overdue": is_overdue,
                    "days_overdue": days_overdue,
                    "link_type": link_type,
                }
            )

        debt_rows.sort(key=lambda r: (r["oldest_doc_date"], r["name"]))
        return {
            "summary": {
                "receivables_iqd": str(receivables_iqd.quantize(TWO_PLACES)),
                "receivables_usd": str(receivables_usd.quantize(TWO_PLACES)),
                "payables_iqd": str(payables_iqd.quantize(TWO_PLACES)),
                "payables_usd": str(payables_usd.quantize(TWO_PLACES)),
                "overdue_count": sum(1 for r in debt_rows if r["is_overdue"]),
                "total_count": len(debt_rows),
            },
            "debts": debt_rows,
        }
