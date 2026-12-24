from decimal import Decimal
from django.db import migrations
from django.utils import timezone


def fix_statuses_and_verify_voucher_je_directions(apps, schema_editor):
    """1) Reset PARTIALLY_RETURNED/RETURNED invoices with 0 actual returns back to POSTED.
    2) Audit POSTED AdjustmentVoucher JEs: if any SALES_ALLOWANCE or PURCHASE_ALLOWANCE JE was
       posted with inverted AR/AP direction, reverse it with a documented REVERSAL entry and
       post a new corrected entry (never mutating a posted JE).
    """
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    SalesReturn = apps.get_model("sales", "SalesReturn")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    PurchaseReturn = apps.get_model("purchases", "PurchaseReturn")
    AdjustmentVoucher = apps.get_model("contacts", "AdjustmentVoucher")
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")

    # Part 1: Fix false PARTIALLY_RETURNED / RETURNED statuses
    sales_with_returns = set(SalesReturn.objects.values_list("invoice_id", flat=True).distinct())
    SalesInvoice.objects.filter(status__in=["PARTIALLY_RETURNED", "RETURNED"]).exclude(
        id__in=sales_with_returns
    ).update(status="POSTED")

    purchases_with_returns = set(PurchaseReturn.objects.values_list("invoice_id", flat=True).distinct())
    PurchaseInvoice.objects.filter(status__in=["PARTIALLY_RETURNED", "RETURNED"]).exclude(
        id__in=purchases_with_returns
    ).update(status="POSTED")

    # Part 2: Audit & correct any inverted allowance journal entries via Reversal + Corrected JE
    def _next_je_number(company_id, on_date):
        prefix = f"JE-{on_date.year}-"
        last = (
            JournalEntry.objects.filter(company_id=company_id, entry_number__startswith=prefix)
            .order_by("-entry_number")
            .values_list("entry_number", flat=True)
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.split("-")[-1]) + 1
            except (ValueError, IndexError):
                seq = 1
        return f"{prefix}{seq:04d}"

    now = timezone.now()
    for v in AdjustmentVoucher.objects.filter(
        status="POSTED",
        voucher_kind__in=["PURCHASE_ALLOWANCE", "SALES_ALLOWANCE"],
        journal_entry__isnull=False,
    ).select_related("journal_entry"):
        je = v.journal_entry
        if je is None or je.status != "POSTED":
            continue
        lines = list(JournalLine.objects.filter(entry=je).select_related("account"))
        inverted = False
        if v.voucher_kind == "PURCHASE_ALLOWANCE":
            for ln in lines:
                if ln.account.system_code == "AP" and ln.credit > Decimal("0") and ln.debit == Decimal("0"):
                    inverted = True
                    break
        elif v.voucher_kind == "SALES_ALLOWANCE":
            for ln in lines:
                if ln.account.system_code == "AR" and ln.debit > Decimal("0") and ln.credit == Decimal("0"):
                    inverted = True
                    break
        if not inverted:
            continue

        # 1) Create documented REVERSAL entry
        rev_num = _next_je_number(v.company_id, je.entry_date)
        rev = JournalEntry.objects.create(
            company_id=v.company_id,
            branch_id=je.branch_id,
            entry_number=rev_num,
            entry_date=je.entry_date,
            currency=je.currency,
            exchange_rate=je.exchange_rate,
            entry_type="REVERSAL",
            description=f"قيد عكسي لتصحيح اتجاه سند السماح {v.voucher_number} ({je.entry_number})",
            status="POSTED",
            source_module="REVERSAL",
            source_reference=je.entry_number,
            reversed_entry=je,
            created_by_id=je.created_by_id,
            posted_by_id=je.posted_by_id,
            posted_at=now,
        )
        for ln in lines:
            JournalLine.objects.create(
                company_id=v.company_id,
                entry=rev,
                line_order=ln.line_order,
                account_id=ln.account_id,
                party_type=ln.party_type,
                party_name=ln.party_name,
                movement_type="REVERSAL",
                debit=ln.credit,
                credit=ln.debit,
                debit_iqd=ln.credit_iqd,
                credit_iqd=ln.debit_iqd,
                description=ln.description,
            )
        je.status = "REVERSED"
        je.save(update_fields=["status", "updated_at"])

        # 2) Create new corrected POSTED entry (swapping debit/credit of inverted entry)
        corr_num = _next_je_number(v.company_id, je.entry_date)
        corr = JournalEntry.objects.create(
            company_id=v.company_id,
            branch_id=je.branch_id,
            entry_number=corr_num,
            entry_date=je.entry_date,
            currency=je.currency,
            exchange_rate=je.exchange_rate,
            entry_type="MANUAL",
            description=f"قيد مصحح لسند السماح {v.voucher_number} — {v.party_name}",
            status="POSTED",
            source_module="ADJUSTMENT_VOUCHER",
            source_reference=v.voucher_number,
            created_by_id=je.created_by_id,
            posted_by_id=je.posted_by_id,
            posted_at=now,
        )
        for ln in lines:
            JournalLine.objects.create(
                company_id=v.company_id,
                entry=corr,
                line_order=ln.line_order,
                account_id=ln.account_id,
                party_type=ln.party_type,
                party_name=ln.party_name,
                movement_type="ADJUSTMENT",
                debit=ln.credit,
                credit=ln.debit,
                debit_iqd=ln.credit_iqd,
                credit_iqd=ln.debit_iqd,
                description=ln.description,
            )
        v.journal_entry = corr
        v.save(update_fields=["journal_entry", "updated_at"])


class Migration(migrations.Migration):
    dependencies = [
        ("contacts", "0003_fix_invoice_return_statuses"),
    ]

    operations = [
        migrations.RunPython(fix_statuses_and_verify_voucher_je_directions, migrations.RunPython.noop),
    ]
