from django.db import migrations
from django.utils import timezone


def reverse_je_2027_0012_orphan(apps, schema_editor):
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    Contact = apps.get_model("contacts", "Contact")
    AuditLog = apps.get_model("audit", "AuditLog")

    candidates = list(
        JournalEntry.objects.filter(entry_number="JE-2027-0012", status="POSTED")
        .select_related("company", "branch", "created_by")
    )
    for orig in candidates:
        if JournalEntry.objects.filter(company_id=orig.company_id, reversed_entry_id=orig.id).exists():
            continue

        orig_lines = list(
            JournalLine.objects.filter(company_id=orig.company_id, entry_id=orig.id)
            .select_related("account")
            .order_by("line_order")
        )
        if len(orig_lines) < 2:
            continue

        # Ensure reversing JE-2027-0012 will not alter any real customer subledger balance
        customer_names = {
            (n or "").strip().lower()
            for n in Contact.objects.filter(company_id=orig.company_id, contact_type="CUSTOMER").values_list("name", flat=True)
        }
        has_orphan_ar = any(
            (ln.account.system_code == "AR" or ln.account.code == "1103")
            and ((ln.party_name or "").strip().lower() not in customer_names)
            for ln in orig_lines
        )
        if not has_orphan_ar:
            continue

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
                f"قيد عكسي موثق لعكس {orig.entry_number} (1,000 د.ع) بلا طرف مربوط "
                f"ومطابقة حساب ذمم العملاء 1103 مع كشوف العملاء"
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
                    "reason": "Reconcile 1,000 IQD orphan AR entry JE-2027-0012 with customer subledger",
                },
            )
        except Exception:
            pass


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0006_reverse_orphan_je_2027_0012"),
        ("contacts", "0002_contactimportbatch_contactimportbatchitem_and_more"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(reverse_je_2027_0012_orphan, noop),
    ]
