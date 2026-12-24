from django.db import migrations


def fix_invoice_return_statuses(apps, schema_editor):
    """Reset status back to POSTED for any Sales/Purchase invoice marked PARTIALLY_RETURNED/RETURNED with 0 actual returns."""
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    SalesReturn = apps.get_model("sales", "SalesReturn")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    PurchaseReturn = apps.get_model("purchases", "PurchaseReturn")

    sales_with_returns = set(SalesReturn.objects.values_list("invoice_id", flat=True).distinct())
    SalesInvoice.objects.filter(status__in=["PARTIALLY_RETURNED", "RETURNED"]).exclude(
        id__in=sales_with_returns
    ).update(status="POSTED")

    purchases_with_returns = set(PurchaseReturn.objects.values_list("invoice_id", flat=True).distinct())
    PurchaseInvoice.objects.filter(status__in=["PARTIALLY_RETURNED", "RETURNED"]).exclude(
        id__in=purchases_with_returns
    ).update(status="POSTED")


class Migration(migrations.Migration):
    dependencies = [
        ("contacts", "0002_contactimportbatch_contactimportbatchitem_and_more"),
        ("sales", "0001_initial"),
        ("purchases", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(fix_invoice_return_statuses, migrations.RunPython.noop),
    ]
