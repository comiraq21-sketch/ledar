import re

from django.db import migrations


FOUR_DIGIT_RE = re.compile(r"^\d{4}$")


def _normalize_company_codes(qs, field_name: str, start_at: int = 1001):
    """Assign unique 4-digit numeric codes per company to any non-4-digit records."""
    rows = list(qs.order_by("created_at", "id"))
    if not rows:
        return
    used = set()
    to_update = []
    for obj in rows:
        val = (getattr(obj, field_name) or "").strip()
        if FOUR_DIGIT_RE.match(val) and val not in used:
            used.add(val)
        else:
            to_update.append(obj)
    if not to_update:
        return
    nxt = start_at
    for obj in to_update:
        while f"{nxt:04d}" in used:
            nxt += 1
        new_code = f"{nxt:04d}"
        used.add(new_code)
        setattr(obj, field_name, new_code)
        obj.save(update_fields=[field_name])
        nxt += 1


def normalize_all_entity_codes(apps, schema_editor):
    Company = apps.get_model("tenants", "Company")
    Branch = apps.get_model("tenants", "Branch")
    Warehouse = apps.get_model("inventory", "Warehouse")
    Category = apps.get_model("inventory", "Category")
    Product = apps.get_model("inventory", "Product")
    Contact = apps.get_model("contacts", "Contact")
    ContactImportBatch = apps.get_model("contacts", "ContactImportBatch")
    CashBankAccount = apps.get_model("treasury", "CashBankAccount")

    for company in Company.objects.all():
        _normalize_company_codes(Branch.objects.filter(company=company), "code", 1001)
        _normalize_company_codes(Warehouse.objects.filter(company=company), "code", 1001)
        _normalize_company_codes(Category.objects.filter(company=company), "code", 1001)
        _normalize_company_codes(Product.objects.filter(company=company), "code", 1001)

        # Contacts: 1001+ for customers, 2001+ for suppliers (unique per company)
        contacts = list(Contact.objects.filter(company=company).order_by("created_at", "id"))
        used_contacts = set()
        needs_fix = []
        for c in contacts:
            val = (c.code or "").strip()
            if FOUR_DIGIT_RE.match(val) and val not in used_contacts:
                used_contacts.add(val)
            else:
                needs_fix.append(c)
        cust_seq = 1001
        supp_seq = 2001
        for c in needs_fix:
            if c.contact_type == "CUSTOMER":
                while f"{cust_seq:04d}" in used_contacts:
                    cust_seq += 1
                new_code = f"{cust_seq:04d}"
                cust_seq += 1
            else:
                while f"{supp_seq:04d}" in used_contacts:
                    supp_seq += 1
                new_code = f"{supp_seq:04d}"
                supp_seq += 1
            used_contacts.add(new_code)
            c.code = new_code
            c.save(update_fields=["code"])

        _normalize_company_codes(
            ContactImportBatch.objects.filter(company=company), "batch_number", 1001
        )
        _normalize_company_codes(
            CashBankAccount.objects.filter(company=company), "code", 1001
        )


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0006_productpacking"),
        ("tenants", "0017_contact_completed_rating_smtp"),
        ("contacts", "0004_fix_invoice_return_statuses_and_voucher_je"),
        ("treasury", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(normalize_all_entity_codes, migrations.RunPython.noop),
    ]
