import re

from django.db import migrations


XX0001_RE = re.compile(r"^[A-Z]{2}\d{4}$")


def _extract_tail_num(val: str) -> int | None:
    m = re.search(r"(\d+)$", (val or "").strip())
    return int(m.group(1)) if m else None


def _rewrite_model_codes(rows, field_name: str, prefix_fn, rename_map: dict[str, str] | None = None):
    """
    Safely rewrite every record's code/number to canonical XX0001 (2 English uppercase letters + 4 digits).
    Uses a two-phase temporary key only when needed to avoid unique-constraint collisions.
    """
    rows = list(rows)
    if not rows:
        return

    used: set[str] = set()
    plan: list[tuple[object, str, str]] = []
    seq_by_prefix: dict[str, int] = {}

    # Preserve already-canonical codes first
    for obj in rows:
        cur = (getattr(obj, field_name) or "").strip()
        pfx = prefix_fn(obj)
        if XX0001_RE.match(cur) and cur.startswith(pfx) and cur not in used:
            used.add(cur)
            n = int(cur[2:])
            if n > seq_by_prefix.get(pfx, 0):
                seq_by_prefix[pfx] = n

    for obj in rows:
        cur = (getattr(obj, field_name) or "").strip()
        pfx = prefix_fn(obj)
        if XX0001_RE.match(cur) and cur.startswith(pfx) and cur in used:
            # Already canonical and claimed above; check if duplicate in rows
            continue
        # Try preserving original numeric suffix when small & free (e.g. INV-2026-0001 -> SI0001)
        tail = _extract_tail_num(cur)
        candidate = None
        if tail is not None and 1 <= tail <= 9999:
            cand = f"{pfx}{tail:04d}"
            if cand not in used:
                candidate = cand
        if candidate is None:
            nxt = seq_by_prefix.get(pfx, 0) + 1
            while f"{pfx}{nxt:04d}" in used:
                nxt += 1
            candidate = f"{pfx}{nxt:04d}"
            seq_by_prefix[pfx] = nxt
        used.add(candidate)
        plan.append((obj, cur, candidate))
        if rename_map is not None and cur:
            rename_map[cur] = candidate

    if not plan:
        return

    # Phase 1: move conflicting targets to temporary unique values
    existing_all = {(getattr(o, field_name) or "").strip() for o in rows}
    temp_updates = []
    for idx, (obj, old_val, new_val) in enumerate(plan):
        if new_val in existing_all and new_val != old_val:
            tmp = f"__TMP_{idx}_{str(obj.id)[:8]}"
            setattr(obj, field_name, tmp)
            obj.save(update_fields=[field_name])
            temp_updates.append((obj, new_val))
        else:
            setattr(obj, field_name, new_val)
            obj.save(update_fields=[field_name])
            existing_all.add(new_val)

    # Phase 2: apply final values for temp-moved rows
    for obj, new_val in temp_updates:
        setattr(obj, field_name, new_val)
        obj.save(update_fields=[field_name])


def _deduplicate_cashboxes(company, CashBankAccount, TreasuryVoucher):
    """
    Deactivate duplicate CashBankAccount rows that share (branch_id, kind, currency, name)
    so each cashbox appears once in dropdowns while preserving any vouchers on the kept account.
    """
    accounts = list(
        CashBankAccount.objects.filter(company=company, is_active=True).order_by("created_at", "id")
    )
    groups: dict[tuple, list] = {}
    for acc in accounts:
        key = (acc.branch_id, acc.kind, acc.currency, (acc.name or "").strip().lower())
        groups.setdefault(key, []).append(acc)

    for grp in groups.values():
        if len(grp) <= 1:
            continue
        # Keep the account that has vouchers (or the oldest default one)
        def score(a):
            v_cnt = TreasuryVoucher.objects.filter(company=company, cash_account_id=a.id).count()
            d_cnt = TreasuryVoucher.objects.filter(company=company, destination_cash_account_id=a.id).count()
            return (-(v_cnt + d_cnt), 0 if a.is_default else 1, a.created_at)

        grp.sort(key=score)
        keeper = grp[0]
        for dup in grp[1:]:
            TreasuryVoucher.objects.filter(company=company, cash_account_id=dup.id).update(
                cash_account_id=keeper.id
            )
            TreasuryVoucher.objects.filter(company=company, destination_cash_account_id=dup.id).update(
                destination_cash_account_id=keeper.id
            )
            dup.is_active = False
            dup.is_default = False
            dup.save(update_fields=["is_active", "is_default"])


def unify_all_codes_to_xx0001(apps, schema_editor):
    Company = apps.get_model("tenants", "Company")
    Branch = apps.get_model("tenants", "Branch")
    Warehouse = apps.get_model("inventory", "Warehouse")
    Category = apps.get_model("inventory", "Category")
    Product = apps.get_model("inventory", "Product")
    InventoryDocument = apps.get_model("inventory", "InventoryDocument")
    Contact = apps.get_model("contacts", "Contact")
    ContactImportBatch = apps.get_model("contacts", "ContactImportBatch")
    AdjustmentVoucher = apps.get_model("contacts", "AdjustmentVoucher")
    CashBankAccount = apps.get_model("treasury", "CashBankAccount")
    TreasuryVoucher = apps.get_model("treasury", "TreasuryVoucher")
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    SalesReturn = apps.get_model("sales", "SalesReturn")
    Quotation = apps.get_model("sales", "Quotation")
    CustomerReceipt = apps.get_model("sales", "CustomerReceipt")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    PurchaseReturn = apps.get_model("purchases", "PurchaseReturn")
    SupplierPayment = apps.get_model("purchases", "SupplierPayment")
    JournalEntry = apps.get_model("accounting", "JournalEntry")

    inv_doc_prefixes = {
        "OPENING": "OP",
        "TRANSFER": "ST",
        "ADJUSTMENT": "AD",
        "SALE": "SL",
        "SALE_RETURN": "SR",
        "SALE_CANCEL": "SC",
        "PURCHASE": "PU",
        "PURCHASE_RETURN": "PR",
        "PURCHASE_CANCEL": "PC",
    }
    tr_prefixes = {
        "RECEIPT": "RV",
        "PAYMENT": "PV",
        "EXPENSE": "EX",
        "TRANSFER": "TR",
    }
    adj_prefixes = {
        "SALES_ALLOWANCE": "SA",
        "SALES_CHARGE": "SC",
        "PURCHASE_ALLOWANCE": "PA",
        "PURCHASE_CHARGE": "PC",
    }

    for company in Company.objects.all():
        # 1. Deduplicate duplicate cashboxes created before ensure_defaults fix
        _deduplicate_cashboxes(company, CashBankAccount, TreasuryVoucher)

        rename_map: dict[str, str] = {}

        # 2. Master Entity Codes (XX0001)
        _rewrite_model_codes(Branch.objects.filter(company=company).order_by("created_at", "id"), "code", lambda o: "BR")
        _rewrite_model_codes(Warehouse.objects.filter(company=company).order_by("created_at", "id"), "code", lambda o: "WH")
        _rewrite_model_codes(Category.objects.filter(company=company).order_by("created_at", "id"), "code", lambda o: "CT")
        _rewrite_model_codes(Product.objects.filter(company=company).order_by("created_at", "id"), "code", lambda o: "PD")
        _rewrite_model_codes(
            Contact.objects.filter(company=company).order_by("created_at", "id"),
            "code",
            lambda o: "CU" if o.contact_type == "CUSTOMER" else "SU",
        )
        _rewrite_model_codes(
            ContactImportBatch.objects.filter(company=company).order_by("created_at", "id"),
            "batch_number",
            lambda o: "IM",
            rename_map,
        )
        _rewrite_model_codes(
            CashBankAccount.objects.filter(company=company).order_by("created_at", "id"),
            "code",
            lambda o: "BK" if o.kind == "BANK" else "CB",
        )

        # 3. Document & Voucher Numbers (XX0001)
        _rewrite_model_codes(
            SalesInvoice.objects.filter(company=company).order_by("invoice_date", "created_at", "id"),
            "invoice_number",
            lambda o: "PS" if o.is_pos else "SI",
            rename_map,
        )
        _rewrite_model_codes(
            SalesReturn.objects.filter(company=company).order_by("return_date", "created_at", "id"),
            "return_number",
            lambda o: "SR",
            rename_map,
        )
        _rewrite_model_codes(
            Quotation.objects.filter(company=company).order_by("quotation_date", "created_at", "id"),
            "quotation_number",
            lambda o: "QT",
            rename_map,
        )
        _rewrite_model_codes(
            CustomerReceipt.objects.filter(company=company).order_by("receipt_date", "created_at", "id"),
            "receipt_number",
            lambda o: "RV",
            rename_map,
        )
        _rewrite_model_codes(
            PurchaseInvoice.objects.filter(company=company).order_by("invoice_date", "created_at", "id"),
            "invoice_number",
            lambda o: "PI",
            rename_map,
        )
        _rewrite_model_codes(
            PurchaseReturn.objects.filter(company=company).order_by("return_date", "created_at", "id"),
            "return_number",
            lambda o: "PR",
            rename_map,
        )
        _rewrite_model_codes(
            SupplierPayment.objects.filter(company=company).order_by("payment_date", "created_at", "id"),
            "payment_number",
            lambda o: "PV",
            rename_map,
        )
        _rewrite_model_codes(
            TreasuryVoucher.objects.filter(company=company).order_by("voucher_date", "created_at", "id"),
            "voucher_number",
            lambda o: "FX" if (o.voucher_number or "").upper().startswith("FX") else tr_prefixes.get(o.voucher_type, "RV"),
            rename_map,
        )
        _rewrite_model_codes(
            AdjustmentVoucher.objects.filter(company=company).order_by("voucher_date", "created_at", "id"),
            "voucher_number",
            lambda o: adj_prefixes.get(o.voucher_kind, "SA"),
            rename_map,
        )
        _rewrite_model_codes(
            InventoryDocument.objects.filter(company=company).order_by("document_date", "created_at", "id"),
            "document_number",
            lambda o: inv_doc_prefixes.get(o.doc_type, "ST"),
            rename_map,
        )
        _rewrite_model_codes(
            JournalEntry.objects.filter(company=company).order_by("entry_date", "created_at", "id"),
            "entry_number",
            lambda o: "JE",
            rename_map,
        )

        # 4. Sync JournalEntry.source_reference so all reports/statements resolve new numbers cleanly
        if rename_map:
            for je in JournalEntry.objects.filter(company=company).exclude(source_reference=""):
                ref = (je.source_reference or "").strip()
                if ref in rename_map:
                    je.source_reference = rename_map[ref]
                    je.save(update_fields=["source_reference"])


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0007_short_4digit_entity_codes"),
        ("sales", "0003_quotationline_base_quantity_and_more"),
        ("purchases", "0003_purchaseinvoiceline_base_quantity_and_more"),
        ("accounting", "0007_force_reverse_je_2027_0012"),
    ]

    operations = [
        migrations.RunPython(unify_all_codes_to_xx0001, migrations.RunPython.noop),
    ]
