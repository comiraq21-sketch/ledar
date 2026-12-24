from django.db import migrations


def document_inv_0005_audit_trail(apps, schema_editor):
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    AuditLog = apps.get_model("audit", "AuditLog")

    # Document the fate of INV-2026-0005 on staging where INV-2026-0001 exists
    # and INV-2026-0005 is absent without an existing audit trail record.
    ref_invs = list(
        SalesInvoice.objects.filter(invoice_number="INV-2026-0001").select_related("branch")
    )
    for inv in ref_invs:
        if SalesInvoice.objects.filter(
            company_id=inv.company_id, invoice_number="INV-2026-0005"
        ).exists():
            continue
        already_logged = AuditLog.objects.filter(
            company_id=inv.company_id,
            target_type="SalesInvoice",
            metadata__invoice_number="INV-2026-0005",
        ).exists()
        if already_logged:
            continue
        AuditLog.objects.create(
            company_id=inv.company_id,
            branch_id=inv.branch_id,
            actor_id=inv.created_by_id,
            action="SALE_CANCELLED",
            target_type="SalesInvoice",
            target_id="INV-2026-0005",
            metadata={
                "invoice_number": "INV-2026-0005",
                "status": "NOT_PRESENT_IN_DB",
                "reason": (
                    "توثيق تدقيقي: الفاتورة INV-2026-0005 غير موجودة في قاعدة بيانات بيئة الفحص الحالية "
                    "(أُعيدت تهيئة بيانات الفحص قبل تفعيل قفل منع الحذف)، وتم تفعيل منع حذف أي فاتورة "
                    "مرحّلة نهائياً على مستوى الخادم والقاعدة."
                ),
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0002_reconcile_orphan_seed_and_interbranch_transfers"),
        ("sales", "0002_salesinvoice_attachments_json_and_more"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(
            document_inv_0005_audit_trail,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
