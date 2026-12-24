from decimal import Decimal, ROUND_HALF_UP
from django.db import migrations
from django.utils import timezone

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")


def _next_entry_number(JournalEntry, company_id, year):
    prefix = f"JE-{year}-"
    existing = (
        JournalEntry.objects.filter(company_id=company_id, entry_number__startswith=prefix)
        .values_list("entry_number", flat=True)
    )
    max_seq = 0
    for num in existing:
        try:
            seq = int(num.split("-")[-1])
            if seq > max_seq:
                max_seq = seq
        except (ValueError, IndexError):
            continue
    return f"{prefix}{max_seq + 1:04d}"


def reconcile_orphan_seed_and_interbranch_transfers(apps, schema_editor):
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    Account = apps.get_model("accounting", "Account")
    InventoryDocument = apps.get_model("inventory", "InventoryDocument")
    StockMovement = apps.get_model("inventory", "StockMovement")
    AuditLog = apps.get_model("audit", "AuditLog")

    now = timezone.now()

    # ------------------------------------------------------------------
    # Part A: Reverse orphan TEST_SEED revenue entries (e.g. JE-2026-0001, JE-2026-0002)
    # that have no backing SalesInvoice document, via documented REVERSAL entries
    # and AuditLog records (never mutating posted lines or amounts).
    # ------------------------------------------------------------------
    seed_entries = list(
        JournalEntry.objects.filter(
            source_module="TEST_SEED",
            status="POSTED",
        )
        .select_related("branch")
        .order_by("entry_date", "entry_number")
    )

    for orig in seed_entries:
        # Skip if already reversed
        if JournalEntry.objects.filter(reversed_entry_id=orig.id).exists():
            continue

        orig_lines = list(
            JournalLine.objects.filter(entry_id=orig.id)
            .select_related("account")
            .order_by("line_order")
        )
        touches_sales = any(ln.account.system_code == "SALES" for ln in orig_lines)
        if not touches_sales:
            continue

        rev_num = _next_entry_number(JournalEntry, orig.company_id, orig.entry_date.year)
        rev_entry = JournalEntry.objects.create(
            company_id=orig.company_id,
            branch_id=orig.branch_id,
            entry_number=rev_num,
            entry_date=orig.entry_date,
            currency=orig.currency,
            exchange_rate=orig.exchange_rate,
            entry_type="REVERSAL",
            description=(
                f"قيد عكسي تصحيحي لإزالة قيد إيراد تجريبي بلا مستند مبيعات "
                f"({orig.entry_number} / {orig.source_reference or 'TEST_SEED'})"
            ),
            status="POSTED",
            source_module="RECONCILIATION",
            source_reference=orig.entry_number,
            reversed_entry_id=orig.id,
            created_by_id=orig.created_by_id,
            posted_by_id=orig.posted_by_id or orig.created_by_id,
            posted_at=now,
        )

        for idx, ln in enumerate(orig_lines, start=1):
            JournalLine.objects.create(
                company_id=orig.company_id,
                entry_id=rev_entry.id,
                line_order=idx,
                account_id=ln.account_id,
                party_type=ln.party_type,
                party_name=ln.party_name,
                movement_type="REVERSAL",
                debit=ln.credit,
                credit=ln.debit,
                debit_iqd=ln.credit_iqd,
                credit_iqd=ln.debit_iqd,
                description=f"عكس تصحيحي لـ {orig.entry_number}: {ln.description or ''}"[:300],
            )

        JournalEntry.objects.filter(pk=orig.id).update(status="REVERSED")

        AuditLog.objects.create(
            company_id=orig.company_id,
            branch_id=orig.branch_id,
            actor_id=orig.posted_by_id or orig.created_by_id,
            action="JOURNAL_REVERSED",
            target_type="JournalEntry",
            target_id=str(orig.id),
            metadata={
                "entry_number": orig.entry_number,
                "reversal_entry_number": rev_num,
                "source_reference": orig.source_reference,
                "currency": orig.currency,
                "reason": "قيد عكسي تصحيحي لقيد إيراد تجريبي بلا مستند مبيعات لتوحيد مصدر رقم المبيعات والنقد والذمم",
            },
        )

    # ------------------------------------------------------------------
    # Part B: Backfill documented inter-branch GL transfer entries for any posted
    # inter-branch TRANSFER InventoryDocument lacking a journal_entry so each
    # branch's GL 1104 (Inventory) matches its physical warehouse stock value.
    # ------------------------------------------------------------------
    interbranch_docs = list(
        InventoryDocument.objects.filter(
            doc_type="TRANSFER",
            status="POSTED",
            journal_entry__isnull=True,
            destination_warehouse__isnull=False,
        )
        .select_related("warehouse__branch", "destination_warehouse__branch")
        .order_by("doc_date", "document_number")
    )

    for doc in interbranch_docs:
        src_wh = doc.warehouse
        dst_wh = doc.destination_warehouse
        if not src_wh or not dst_wh or src_wh.branch_id == dst_wh.branch_id:
            continue

        out_moves = list(
            StockMovement.objects.filter(
                document_id=doc.id,
                movement_type="TRANSFER_OUT",
            )
        )
        total_val = sum((m.total_cost_iqd or ZERO for m in out_moves), ZERO).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
        if total_val <= ZERO:
            continue

        inv_acc = Account.objects.filter(
            company_id=doc.company_id, system_code="INVENTORY"
        ).first()
        if not inv_acc:
            continue

        parent_ca = Account.objects.filter(
            company_id=doc.company_id, system_code="CURRENT_ASSETS"
        ).first()
        ib_acc, _ = Account.objects.get_or_create(
            company_id=doc.company_id,
            system_code="INTERBRANCH_TRANSFER",
            defaults={
                "code": "1199",
                "name": "تحويلات مخزنية بين الفروع",
                "parent_id": parent_ca.id if parent_ca else None,
                "account_type": "ASSET",
                "normal_balance": "DEBIT",
                "is_postable": True,
                "is_active": True,
                "is_system": True,
            },
        )

        src_num = _next_entry_number(JournalEntry, doc.company_id, doc.doc_date.year)
        src_je = JournalEntry.objects.create(
            company_id=doc.company_id,
            branch_id=src_wh.branch_id,
            entry_number=src_num,
            entry_date=doc.doc_date,
            currency="IQD",
            exchange_rate=Decimal("1.000000"),
            entry_type="MANUAL",
            description=f"قيد تسوية تحويل مخزني صادر إلى {dst_wh.branch.name} — {doc.document_number}",
            status="POSTED",
            source_module="INVENTORY",
            source_reference=doc.document_number,
            created_by_id=doc.created_by_id,
            posted_by_id=doc.approved_by_id or doc.created_by_id,
            posted_at=now,
        )
        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=src_je.id,
            line_order=1,
            account_id=ib_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=total_val,
            credit=ZERO,
            debit_iqd=total_val,
            credit_iqd=ZERO,
            description=f"{doc.document_number} — صادر إلى {dst_wh.name}",
        )
        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=src_je.id,
            line_order=2,
            account_id=inv_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=ZERO,
            credit=total_val,
            debit_iqd=ZERO,
            credit_iqd=total_val,
            description=f"{doc.document_number} — خروج من {src_wh.name}",
        )

        dst_num = _next_entry_number(JournalEntry, doc.company_id, doc.doc_date.year)
        dst_je = JournalEntry.objects.create(
            company_id=doc.company_id,
            branch_id=dst_wh.branch_id,
            entry_number=dst_num,
            entry_date=doc.doc_date,
            currency="IQD",
            exchange_rate=Decimal("1.000000"),
            entry_type="MANUAL",
            description=f"قيد تسوية تحويل مخزني وارد من {src_wh.branch.name} — {doc.document_number}",
            status="POSTED",
            source_module="INVENTORY",
            source_reference=doc.document_number,
            created_by_id=doc.created_by_id,
            posted_by_id=doc.approved_by_id or doc.created_by_id,
            posted_at=now,
        )
        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=dst_je.id,
            line_order=1,
            account_id=inv_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=total_val,
            credit=ZERO,
            debit_iqd=total_val,
            credit_iqd=ZERO,
            description=f"{doc.document_number} — دخول إلى {dst_wh.name}",
        )
        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=dst_je.id,
            line_order=2,
            account_id=ib_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=ZERO,
            credit=total_val,
            debit_iqd=ZERO,
            credit_iqd=total_val,
            description=f"{doc.document_number} — وارد من {src_wh.name}",
        )

        InventoryDocument.objects.filter(pk=doc.id).update(journal_entry_id=src_je.id)

        AuditLog.objects.create(
            company_id=doc.company_id,
            branch_id=src_wh.branch_id,
            actor_id=doc.approved_by_id or doc.created_by_id,
            action="JOURNAL_POSTED",
            target_type="InventoryDocument",
            target_id=str(doc.id),
            metadata={
                "document_number": doc.document_number,
                "source_entry_number": src_num,
                "dest_entry_number": dst_num,
                "amount_iqd": str(total_val),
                "reason": "قيد تسوية تحويل مخزني بين الفروع لمطابقة حساب المخزون 1104 مع شاشة المنتجات وتقرير المخزون",
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0001_initial"),
        ("inventory", "0004_product_image_content_type_product_image_data_and_more"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(
            reconcile_orphan_seed_and_interbranch_transfers,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
