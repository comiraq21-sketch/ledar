from decimal import Decimal
from django.db import migrations


def ensure_agreed_plan_prices(apps, schema_editor):
    PlatformPlan = apps.get_model("tenants", "PlatformPlan")
    specs = [
        (
            "BASIC",
            "الباقة الأساسية",
            "Basic Plan",
            "پاکێجی بنەڕەتی",
            Decimal("50000.00"),
            Decimal("500000.00"),
            1,
            3,
            False,
            "NONE",
            False,
            1,
        ),
        (
            "PRO",
            "الباقة الاحترافية",
            "Professional Plan",
            "پاکێجی پرۆفیشناڵ",
            Decimal("150000.00"),
            Decimal("1500000.00"),
            5,
            15,
            True,
            "STANDARD",
            True,
            2,
        ),
        (
            "ENTERPRISE",
            "باقة الشركات",
            "Enterprise Plan",
            "پاکێجی کۆمپانیاکان",
            Decimal("400000.00"),
            Decimal("4000000.00"),
            50,
            200,
            True,
            "ADVANCED",
            False,
            3,
        ),
    ]
    for (
        code,
        name_ar,
        name_en,
        name_ckb,
        monthly,
        yearly,
        max_b,
        max_u,
        ai_inc,
        ai_lvl,
        featured,
        sort_order,
    ) in specs:
        PlatformPlan.objects.update_or_create(
            code=code,
            defaults={
                "name_ar": name_ar,
                "name_en": name_en,
                "name_ckb": name_ckb,
                "monthly_price_iqd": monthly,
                "yearly_price_iqd": yearly,
                "max_branches": max_b,
                "max_users": max_u,
                "ai_included": ai_inc,
                "ai_level": ai_lvl,
                "is_featured": featured,
                "is_active": True,
                "sort_order": sort_order,
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("tenants", "0009_platform_settings_and_plans"),
    ]

    operations = [
        migrations.RunPython(ensure_agreed_plan_prices, migrations.RunPython.noop),
    ]
