import os
from django.contrib.auth.hashers import make_password
from django.db import migrations


def ensure_platform_owner(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    email = (os.getenv("LEDAR_PLATFORM_OWNER_EMAIL") or "platform@ledar.iq").strip().lower()
    raw_password = os.getenv("LEDAR_PLATFORM_OWNER_PASSWORD") or "LedarPlatform@2026"
    existing = User.objects.filter(email=email).first()
    if existing is None:
        User.objects.create(
            email=email,
            full_name="مالك منصة LEDAR",
            preferred_language="ar",
            is_active=True,
            is_staff=True,
            is_superuser=True,
            password=make_password(raw_password),
        )
    else:
        changed = False
        if not existing.is_superuser:
            existing.is_superuser = True
            changed = True
        if not existing.is_staff:
            existing.is_staff = True
            changed = True
        if not existing.is_active:
            existing.is_active = True
            changed = True
        if changed:
            existing.save(update_fields=["is_superuser", "is_staff", "is_active"])


class Migration(migrations.Migration):
    dependencies = [
        ("tenants", "0006_platform_subscriptions"),
        ("accounts", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(ensure_platform_owner, migrations.RunPython.noop),
    ]
