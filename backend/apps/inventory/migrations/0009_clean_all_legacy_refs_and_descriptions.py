import re

from django.db import migrations


LEGACY_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"\bPINV-\d{4}-(\d+)\b", re.IGNORECASE), "PI"),
    (re.compile(r"\bINV-\d{4}-(\d+)\b", re.IGNORECASE), "SI"),
    (re.compile(r"\bPOS-\d{4}-(\d+)\b", re.IGNORECASE), "PS"),
    (re.compile(r"\bPRET-\d{4}-(\d+)\b", re.IGNORECASE), "PR"),
    (re.compile(r"\bRET-\d{4}-(\d+)\b", re.IGNORECASE), "SR"),
    (re.compile(r"\bQUO-\d{4}-(\d+)\b", re.IGNORECASE), "QT"),
    (re.compile(r"\b(?:RCV|RV)-\d{4}-(\d+)\b", re.IGNORECASE), "RV"),
    (re.compile(r"\b(?:PAY|PV)-\d{4}-(\d+)\b", re.IGNORECASE), "PV"),
    (re.compile(r"\bEXP-\d{4}-(\d+)\b", re.IGNORECASE), "EX"),
    (re.compile(r"\bTR-\d{4}-(\d+)\b", re.IGNORECASE), "TR"),
    (re.compile(r"\bFX-\d{4}-(\d+)\b", re.IGNORECASE), "FX"),
    (re.compile(r"\bSA-\d{4}-(\d+)\b", re.IGNORECASE), "SA"),
    (re.compile(r"\bSC-\d{4}-(\d+)\b", re.IGNORECASE), "SC"),
    (re.compile(r"\bPA-\d{4}-(\d+)\b", re.IGNORECASE), "PA"),
    (re.compile(r"\bPC-\d{4}-(\d+)\b", re.IGNORECASE), "PC"),
    (re.compile(r"\bJE-\d{4}-(\d+)\b", re.IGNORECASE), "JE"),
    (re.compile(r"\bADJ-\d{4}-(\d+)(?:-\d+)?\b", re.IGNORECASE), "AD"),
    (re.compile(r"\bTRF-\d{4}-(\d+)\b", re.IGNORECASE), "ST"),
    (re.compile(r"\bOPN-\d{4}-(\d+)\b", re.IGNORECASE), "OP"),
    (re.compile(r"\bSAL-\d{4}-(\d+)\b", re.IGNORECASE), "SL"),
    (re.compile(r"\bSRT-\d{4}-(\d+)\b", re.IGNORECASE), "SR"),
    (re.compile(r"\bSCL-\d{4}-(\d+)\b", re.IGNORECASE), "SC"),
    (re.compile(r"\bPUR-\d{4}-(\d+)\b", re.IGNORECASE), "PU"),
    (re.compile(r"\bPRT-\d{4}-(\d+)\b", re.IGNORECASE), "PR"),
    (re.compile(r"\bPCL-\d{4}-(\d+)\b", re.IGNORECASE), "PC"),
    (re.compile(r"\bIMP-\d{4}-(\d+)\b", re.IGNORECASE), "IM"),
    (re.compile(r"\bPRD-(\d+)\b", re.IGNORECASE), "PD"),
    (re.compile(r"\bCUS-(\d+)\b", re.IGNORECASE), "CU"),
    (re.compile(r"\bSUP-(\d+)\b", re.IGNORECASE), "SU"),
]

TEST_SEED_RE = re.compile(r"\bTEST-SEED-JE(?:-[A-Z0-9]+)*\b", re.IGNORECASE)


def _clean_text(val: str | None, fallback_je: str = "JE0001") -> str:
    if not val:
        return val or ""
    out = val
    for pat, pfx in LEGACY_PATTERNS:
        out = pat.sub(lambda m, p=pfx: f"{p}{int(m.group(1)):04d}", out)
    out = TEST_SEED_RE.sub(fallback_je, out)
    return out


def _clean_json_val(obj, fallback_je: str = "JE0001"):
    if isinstance(obj, str):
        return _clean_text(obj, fallback_je)
    if isinstance(obj, list):
        return [_clean_json_val(x, fallback_je) for x in obj]
    if isinstance(obj, dict):
        return {k: _clean_json_val(v, fallback_je) for k, v in obj.items()}
    return obj


def clean_all_legacy_refs(apps, schema_editor):
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    TreasuryVoucher = apps.get_model("treasury", "TreasuryVoucher")
    CustomerReceipt = apps.get_model("sales", "CustomerReceipt")
    SupplierPayment = apps.get_model("purchases", "SupplierPayment")
    AdjustmentVoucher = apps.get_model("contacts", "AdjustmentVoucher")
    InventoryDocument = apps.get_model("inventory", "InventoryDocument")
    AuditLog = apps.get_model("audit", "AuditLog")

    for je in JournalEntry.objects.all().only("id", "entry_number", "source_reference", "description"):
        fb = je.entry_number or "JE0001"
        new_ref = _clean_text(je.source_reference, fb)
        new_desc = _clean_text(je.description, fb)
        if new_ref != (je.source_reference or "") or new_desc != (je.description or ""):
            JournalEntry.objects.filter(pk=je.pk).update(
                source_reference=new_ref[:100],
                description=new_desc,
            )

    for ln in JournalLine.objects.exclude(description="").only("id", "description"):
        new_desc = _clean_text(ln.description)
        if new_desc != ln.description:
            JournalLine.objects.filter(pk=ln.pk).update(description=new_desc)

    for inv in SalesInvoice.objects.all().only("id", "notes", "internal_notes"):
        n1 = _clean_text(inv.notes)
        n2 = _clean_text(inv.internal_notes)
        if n1 != (inv.notes or "") or n2 != (inv.internal_notes or ""):
            SalesInvoice.objects.filter(pk=inv.pk).update(notes=n1, internal_notes=n2)

    for pinv in PurchaseInvoice.objects.all().only("id", "notes", "internal_notes"):
        n1 = _clean_text(pinv.notes)
        n2 = _clean_text(pinv.internal_notes)
        if n1 != (pinv.notes or "") or n2 != (pinv.internal_notes or ""):
            PurchaseInvoice.objects.filter(pk=pinv.pk).update(notes=n1, internal_notes=n2)

    for tv in TreasuryVoucher.objects.exclude(description="").only("id", "description"):
        nd = _clean_text(tv.description)
        if nd != tv.description:
            TreasuryVoucher.objects.filter(pk=tv.pk).update(description=nd)

    for cr in CustomerReceipt.objects.exclude(notes="").only("id", "notes"):
        nn = _clean_text(cr.notes)
        if nn != cr.notes:
            CustomerReceipt.objects.filter(pk=cr.pk).update(notes=nn)

    for sp in SupplierPayment.objects.exclude(notes="").only("id", "notes"):
        nn = _clean_text(sp.notes)
        if nn != sp.notes:
            SupplierPayment.objects.filter(pk=sp.pk).update(notes=nn)

    for av in AdjustmentVoucher.objects.exclude(reason="").only("id", "reason"):
        nr = _clean_text(av.reason)
        if nr != av.reason:
            AdjustmentVoucher.objects.filter(pk=av.pk).update(reason=nr)

    for doc in InventoryDocument.objects.exclude(notes="").only("id", "notes"):
        nn = _clean_text(doc.notes)
        if nn != doc.notes:
            InventoryDocument.objects.filter(pk=doc.pk).update(notes=nn)

    for log in AuditLog.objects.all().only("id", "metadata"):
        if log.metadata:
            cleaned = _clean_json_val(log.metadata)
            if cleaned != log.metadata:
                AuditLog.objects.filter(pk=log.pk).update(metadata=cleaned)


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0008_unified_xx0001_codes_and_dedup_cashboxes"),
        ("audit", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(clean_all_legacy_refs, migrations.RunPython.noop),
    ]
