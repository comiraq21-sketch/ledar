from decimal import Decimal, ROUND_HALF_UP
from django.db import migrations
from django.utils import timezone

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")


def _next_je_number(JournalEntry, company_id, year):
    prefix = f"JE-{year}-"
    existing = JournalEntry.objects.filter(
        company_id=company_id, entry_number__startswith=prefix
    ).values_list("entry_number", flat=True)
    max_seq = 0
    for val in existing:
        try:
            seq = int(str(val).split("-")[-1])
            if seq > max_seq:
                max_seq = seq
        except (ValueError, IndexError):
            continue
    return f"{prefix}{max_seq + 1:04d}"


def run_reconciliation_0005(apps, schema_editor):
    Account = apps.get_model("accounting", "Account")
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    InventoryDocument = apps.get_model("inventory", "InventoryDocument")
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    TreasuryVoucher = apps.get_model("treasury", "TreasuryVoucher")
    AuditLog = apps.get_model("audit", "AuditLog")

    now = timezone.now()

    # ------------------------------------------------------------------
    # 1) Restore 5105 to PURCHASE_ALLOWANCES ("سماحات وخصومات المشتريات"),
    #    create dedicated 5106 ("عجز/زيادة المخزون" / INVENTORY_VARIANCE),
    #    and transfer 280,000 shortage from 5105 -> 5106 via documented JE!
    # ------------------------------------------------------------------
    for acc_5105 in Account.objects.filter(code="5105"):
        company_id = acc_5105.company_id
        # Restore 5105 to its original PURCHASE_ALLOWANCES identity
        if acc_5105.system_code != "PURCHASE_ALLOWANCES" or acc_5105.name != "سماحات وخصومات المشتريات":
            Account.objects.filter(pk=acc_5105.id).update(
                system_code="PURCHASE_ALLOWANCES",
                name="سماحات وخصومات المشتريات",
            )

        exp_root = Account.objects.filter(
            company_id=company_id, system_code="EXPENSE_ROOT"
        ).first()

        acc_5106 = Account.objects.filter(company_id=company_id, code="5106").first()
        if acc_5106 is None:
            acc_5106 = Account.objects.create(
                company_id=company_id,
                code="5106",
                name="عجز/زيادة المخزون",
                parent_id=exp_root.id if exp_root else None,
                account_type="EXPENSE",
                normal_balance="DEBIT",
                is_postable=True,
                is_active=True,
                is_system=True,
                system_code="INVENTORY_VARIANCE",
            )
        elif acc_5106.system_code != "INVENTORY_VARIANCE" or acc_5106.name != "عجز/زيادة المخزون":
            Account.objects.filter(pk=acc_5106.id).update(
                system_code="INVENTORY_VARIANCE",
                name="عجز/زيادة المخزون",
            )

        # Find any 0004 reconciliation JE that moved stocktake variance into 5105
        reclass_jes = list(
            JournalEntry.objects.filter(
                company_id=company_id,
                source_module="RECONCILIATION",
                status="POSTED",
            ).order_by("entry_date", "entry_number")
        )
        for prev_je in reclass_jes:
            src_ref_5106 = f"{prev_je.source_reference}-5106"
            if JournalEntry.objects.filter(
                company_id=company_id,
                source_module="RECONCILIATION",
                source_reference=src_ref_5106,
            ).exists():
                continue

            lines_5105 = list(
                JournalLine.objects.filter(
                    entry_id=prev_je.id,
                    account_id=acc_5105.id,
                )
            )
            if not lines_5105:
                continue

            net_5105 = sum((ln.debit_iqd - ln.credit_iqd for ln in lines_5105), ZERO).quantize(
                TWO_PLACES, rounding=ROUND_HALF_UP
            )
            if net_5105 == ZERO:
                continue

            je_num = _next_je_number(JournalEntry, company_id, prev_je.entry_date.year)
            new_je = JournalEntry.objects.create(
                company_id=company_id,
                branch_id=prev_je.branch_id,
                entry_number=je_num,
                entry_date=prev_je.entry_date,
                currency="IQD",
                exchange_rate=Decimal("1.000000"),
                entry_type="MANUAL",
                description=(
                    f"قيد تصحيحي لنقل عجز الجرد {prev_je.source_reference} (المرتبط بـ {prev_je.entry_number}) "
                    f"من 5105 (سماحات وخصومات المشتريات) إلى الحساب المستقل 5106 (عجز/زيادة المخزون)"
                ),
                status="DRAFT",
                source_module="RECONCILIATION",
                source_reference=src_ref_5106,
                created_by_id=prev_je.created_by_id,
                posted_by_id=prev_je.posted_by_id or prev_je.created_by_id,
                posted_at=now,
            )
            abs_amt = abs(net_5105)
            dr_acc, cr_acc = (acc_5106, acc_5105) if net_5105 > ZERO else (acc_5105, acc_5106)
            JournalLine.objects.create(
                company_id=company_id,
                entry_id=new_je.id,
                line_order=1,
                account_id=dr_acc.id,
                party_type="NONE",
                party_name="",
                movement_type="ADJUSTMENT",
                debit=abs_amt,
                credit=ZERO,
                debit_iqd=abs_amt,
                credit_iqd=ZERO,
                description=f"نقل عجز/زيادة الجرد {prev_je.source_reference} إلى 5106",
            )
            JournalLine.objects.create(
                company_id=company_id,
                entry_id=new_je.id,
                line_order=2,
                account_id=cr_acc.id,
                party_type="NONE",
                party_name="",
                movement_type="ADJUSTMENT",
                debit=ZERO,
                credit=abs_amt,
                debit_iqd=ZERO,
                credit_iqd=abs_amt,
                description=f"إعادة حساب 5105 لسماحات المشتريات فقط ({prev_je.entry_number})",
            )
            JournalEntry.objects.filter(pk=new_je.id).update(status="POSTED", posted_at=now)

            AuditLog.objects.create(
                company_id=company_id,
                branch_id=prev_je.branch_id,
                actor_id=prev_je.posted_by_id or prev_je.created_by_id,
                action="JOURNAL_POSTED",
                target_type="JournalEntry",
                target_id=str(new_je.id),
                metadata={
                    "entry_number": je_num,
                    "source_entry": prev_je.entry_number,
                    "document_number": prev_je.source_reference,
                    "amount_iqd": str(abs_amt),
                    "reason": "فصل عجز/زيادة المخزون (5106) عن سماحات وخصومات المشتريات (5105)",
                },
            )

    # ------------------------------------------------------------------
    # 2) Safely link unlinked RV-2026-0001 / PV-2026-0001 to their matching
    #    invoices (INV-2026-0001 / PINV-2026-0001) if unlinked, logged in AuditLog.
    # ------------------------------------------------------------------
    for tv in TreasuryVoucher.objects.filter(
        voucher_type="RECEIPT",
        status="POSTED",
        sales_invoice__isnull=True,
        contact__isnull=False,
    ).select_related("contact"):
        inv = SalesInvoice.objects.filter(
            company_id=tv.company_id,
            customer_name__iexact=tv.contact.name,
            currency=tv.currency,
            status__in=["POSTED", "PARTIALLY_RETURNED"],
        ).order_by("invoice_date").first()
        if inv:
            TreasuryVoucher.objects.filter(pk=tv.id).update(sales_invoice_id=inv.id)
            AuditLog.objects.create(
                company_id=tv.company_id,
                branch_id=tv.branch_id,
                actor_id=tv.created_by_id,
                action="VOUCHER_POSTED",
                target_type="TreasuryVoucher",
                target_id=str(tv.id),
                metadata={
                    "voucher_number": tv.voucher_number,
                    "invoice_number": inv.invoice_number,
                    "amount": str(tv.amount),
                    "reason": "ربط سند قبض بفاتورة المبيعات المطابقة للعميل دون تغيير رصيد أو قيد",
                },
            )

    for tv in TreasuryVoucher.objects.filter(
        voucher_type="PAYMENT",
        status="POSTED",
        purchase_invoice__isnull=True,
        contact__isnull=False,
    ).select_related("contact"):
        pinv = PurchaseInvoice.objects.filter(
            company_id=tv.company_id,
            supplier_name__iexact=tv.contact.name,
            currency=tv.currency,
            status__in=["POSTED", "PARTIALLY_RETURNED"],
        ).order_by("invoice_date").first()
        if pinv:
            TreasuryVoucher.objects.filter(pk=tv.id).update(purchase_invoice_id=pinv.id)
            AuditLog.objects.create(
                company_id=tv.company_id,
                branch_id=tv.branch_id,
                actor_id=tv.created_by_id,
                action="VOUCHER_POSTED",
                target_type="TreasuryVoucher",
                target_id=str(tv.id),
                metadata={
                    "voucher_number": tv.voucher_number,
                    "invoice_number": pinv.invoice_number,
                    "amount": str(tv.amount),
                    "reason": "ربط سند صرف بفاتورة الشراء المطابقة للمورد دون تغيير رصيد أو قيد",
                },
            )


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0004_receipts_backfill_variance_reclass_and_cancelled_inv"),
        ("sales", "0002_salesinvoice_attachments_json_and_more"),
        ("purchases", "0001_initial"),
        ("treasury", "0001_initial"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(
            run_reconciliation_0005,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
