from decimal import Decimal
from django.db import migrations


def reset_agreed_plan_prices(apps, schema_editor):
    PlatformPlan = apps.get_model("tenants", "PlatformPlan")
    agreed = {
        "BASIC": (Decimal("50000.00"), Decimal("500000.00"), 1, 3, False, "NONE"),
        "PRO": (Decimal("150000.00"), Decimal("1500000.00"), 5, 15, True, "STANDARD"),
        "ENTERPRISE": (Decimal("400000.00"), Decimal("4000000.00"), 50, 200, True, "ADVANCED"),
    }
    for code, (m_price, y_price, max_b, max_u, ai_inc, ai_lvl) in agreed.items():
        PlatformPlan.objects.filter(code=code).update(
            monthly_price_iqd=m_price,
            yearly_price_iqd=y_price,
            max_branches=max_b,
            max_users=max_u,
            ai_included=ai_inc,
            ai_level=ai_lvl,
            is_active=True,
        )


class Migration(migrations.Migration):

    dependencies = [
        ("tenants", "0013_platform_contact_social_restore"),
    ]

    operations = [
        migrations.RunPython(reset_agreed_plan_prices, migrations.RunPython.noop),
    ]
