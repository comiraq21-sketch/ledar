from decimal import Decimal
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("purchases", "0001_initial"),
        ("treasury", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="purchaseinvoice",
            name="attachments_json",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="cash_account",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="purchase_invoices",
                to="treasury.cashbankaccount",
            ),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="due_date",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="extra_charges_json",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="extra_charges_total",
            field=models.DecimalField(decimal_places=2, default=Decimal("0.00"), max_digits=18),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="internal_notes",
            field=models.CharField(blank=True, default="", max_length=500),
        ),
        migrations.AddField(
            model_name="purchaseinvoice",
            name="payment_mode",
            field=models.CharField(default="CASH", max_length=16),
        ),
    ]
