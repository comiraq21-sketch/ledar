from datetime import timedelta
from django.db import migrations
from django.utils import timezone


def restore_test_company_enterprise(apps, schema_editor):
    Company = apps.get_model("tenants", "Company")
    CompanySubscription = apps.get_model("tenants", "CompanySubscription")

    today = timezone.localdate()

    # Ensure all subscriptions have 7-day grace period
    CompanySubscription.objects.exclude(grace_days=7).update(grace_days=7)

    # Restore primary TEST company to ENTERPRISE (active, 7-day grace)
    test_company = (
        Company.objects.filter(code__iexact="TEST").first()
        or Company.objects.filter(name__icontains="ليدار التجريبية").first()
    )
    if test_company is None:
        return

    sub = CompanySubscription.objects.filter(company=test_company).first()
    if sub is None:
        CompanySubscription.objects.create(
            company=test_company,
            plan_code="ENTERPRISE",
            status="ACTIVE",
            billing_cycle="YEARLY",
            is_trial=False,
            starts_at=today,
            expires_at=today + timedelta(days=365),
            grace_days=7,
            notes="باقة الشركات المفعلة للشركة التجريبية الرئيسية",
        )
    else:
        sub.plan_code = "ENTERPRISE"
        sub.status = "ACTIVE"
        sub.is_trial = False
        sub.grace_days = 7
        sub.suspended_at = None
        sub.suspended_reason = ""
        if not sub.expires_at or sub.expires_at <= today + timedelta(days=15):
            sub.expires_at = today + timedelta(days=365)
        sub.save()


class Migration(migrations.Migration):
    dependencies = [
        ("tenants", "0007_seed_platform_owner"),
    ]

    operations = [
        migrations.RunPython(restore_test_company_enterprise, migrations.RunPython.noop),
    ]
