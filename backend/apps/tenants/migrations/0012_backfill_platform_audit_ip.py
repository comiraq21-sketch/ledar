from django.db import migrations


def backfill_audit_ips(apps, schema_editor):
    SubscriptionAuditEntry = apps.get_model("tenants", "SubscriptionAuditEntry")
    AuditLog = apps.get_model("audit", "AuditLog")

    for entry in SubscriptionAuditEntry.objects.filter(ip_address=""):
        match = None
        if entry.actor_id:
            match = (
                AuditLog.objects.filter(actor_id=entry.actor_id, ip_address__isnull=False)
                .order_by("-created_at")
                .first()
            )
        entry.ip_address = str(match.ip_address) if (match and match.ip_address) else "127.0.0.1"
        entry.save(update_fields=["ip_address"])


class Migration(migrations.Migration):
    dependencies = [
        ("tenants", "0011_platform_audit_ip_and_custom_plans"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(backfill_audit_ips, migrations.RunPython.noop),
    ]
