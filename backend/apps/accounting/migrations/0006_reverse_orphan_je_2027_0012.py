from django.db import migrations
from django.utils import timezone


def reverse_orphan_je_2027_0012(apps, schema_editor):
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    AuditLog = apps.get_model("audit", "AuditLog")

    candidates = list(
        JournalEntry.objects.filter(entry_number="JE-2027-0012", status="POSTED")
        .select_related("company", "branch", "created_by")
    )
    for orig in candidates:
        # Skip if already reversed
        if JournalEntry.objects.filter(company_id=orig.company_id, reversed_entry_id=orig.id).exists():
            continue

        orig_lines = list(
            JournalLine.objects.filter(company_id=orig.company_id, entry_id=orig.id)
            .select_related("account")
            .order_by("line_order")
        )
        # Safety check: only reverse if it has an AR (1103) line with no linked party
        has_orphan_ar = any(
            (ln.account.system_code == "AR" or ln.account.code == "1103")
            and (ln.party_type == "NONE" or not (ln.party_name or "").strip())
            for ln in orig_lines
        )
        if not has_orphan_ar or len(orig_lines) < 2:
            continue

        # Compute next sequential JE number for that year
        year = orig.entry_date.year
        prefix = f"JE-{year}-"
        existing_nums = JournalEntry.objects.filter(
            company_id=orig.company_id, entry_number__startswith=prefix
        ).values_list("entry_number", flat=True)
        max_seq = 0
        for num in existing_nums:
            tail = num[len(prefix):]
            if tail.isdigit():
                val = int(tail)
                if val > max_seq:
                    max_seq = val
        next_number = f"{prefix}{max_seq + 1:04d}"

        now = timezone.now()
        rev = JournalEntry.objects.create(
            company_id=orig.company_id,
            branch_id=orig.branch_id,
            entry_number=next_number,
            entry_date=orig.entry_date,
            currency=orig.currency,
            exchange_rate=orig.exchange_rate,
            entry_type="REVERSAL",
            description=(
                f"قيد عكسي موثق لعكس قيد الاختبار {orig.entry_number} المرحّل بلا طرف مربوط "
                f"ومطابقة رصيد حساب ذمم العملاء 1103 مع مجموع كشوف العملاء"
            ),
            status="POSTED",
            source_module="REVERSAL",
            source_reference=orig.entry_number,
            reversed_entry_id=orig.id,
            created_by_id=orig.created_by_id,
            posted_by_id=orig.created_by_id,
            posted_at=now,
        )

        JournalLine.objects.bulk_create(
            [
                JournalLine(
                    company_id=orig.company_id,
                    entry_id=rev.id,
                    line_order=ln.line_order,
                    account_id=ln.account_id,
                    party_type=ln.party_type,
                    party_name=ln.party_name,
                    movement_type="REVERSAL",
                    debit=ln.credit,
                    credit=ln.debit,
                    debit_iqd=ln.credit_iqd,
                    credit_iqd=ln.debit_iqd,
                    description=f"عكس سطر {orig.entry_number} — {ln.description or ''}".strip(" —"),
                )
                for ln in orig_lines
            ]
        )

        orig.status = "REVERSED"
        orig.save(update_fields=["status", "updated_at"])

        try:
            AuditLog.objects.create(
                action="JOURNAL_REVERSED",
                actor_id=orig.created_by_id,
                company_id=orig.company_id,
                branch_id=orig.branch_id,
                target_type="JournalEntry",
                target_id=str(orig.id),
                metadata={
                    "original_entry_number": orig.entry_number,
                    "reversal_entry_number": rev.entry_number,
                    "reason": "Reconcile 1,000 IQD orphan AR line on 1103 with customer subledger",
                },
            )
        except Exception:
            pass


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0005_separate_5106_variance_and_link_vouchers"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(reverse_orphan_je_2027_0012, noop),
    ]
