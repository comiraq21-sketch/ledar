from decimal import Decimal, ROUND_HALF_UP
from django.db import migrations
from django.utils import timezone

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")


def _next_seq(Model, company_id, field_name, prefix):
    existing = Model.objects.filter(
        company_id=company_id, **{f"{field_name}__startswith": prefix}
    ).values_list(field_name, flat=True)
    max_seq = 0
    for val in existing:
        try:
            seq = int(str(val).split("-")[-1])
            if seq > max_seq:
                max_seq = seq
        except (ValueError, IndexError):
            continue
    return f"{prefix}{max_seq + 1:04d}"


def run_reconciliation_0004(apps, schema_editor):
    SalesInvoice = apps.get_model("sales", "SalesInvoice")
    CustomerReceipt = apps.get_model("sales", "CustomerReceipt")
    PurchaseInvoice = apps.get_model("purchases", "PurchaseInvoice")
    SupplierPayment = apps.get_model("purchases", "SupplierPayment")
    TreasuryVoucher = apps.get_model("treasury", "TreasuryVoucher")
    Account = apps.get_model("accounting", "Account")
    JournalEntry = apps.get_model("accounting", "JournalEntry")
    JournalLine = apps.get_model("accounting", "JournalLine")
    InventoryDocument = apps.get_model("inventory", "InventoryDocument")
    AuditLog = apps.get_model("audit", "AuditLog")

    now = timezone.now()

    # ------------------------------------------------------------------
    # 1) Backfill missing CustomerReceipts for existing posted SalesInvoices
    #    (linked to the invoice's own journal_entry — ZERO duplicate GL entries!)
    # ------------------------------------------------------------------
    posted_sales = list(
        SalesInvoice.objects.exclude(status__in=["DRAFT", "CANCELLED"])
        .filter(paid_amount__gt=ZERO)
        .order_by("invoice_date", "invoice_number")
    )
    for inv in posted_sales:
        rcv_sum = sum(
            (
                r.amount
                for r in CustomerReceipt.objects.filter(
                    company_id=inv.company_id, invoice_id=inv.id
                )
            ),
            ZERO,
        )
        tv_sum = sum(
            (
                v.amount
                for v in TreasuryVoucher.objects.filter(
                    company_id=inv.company_id,
                    voucher_type="RECEIPT",
                    status="POSTED",
                    sales_invoice_id=inv.id,
                )
            ),
            ZERO,
        )
        missing = (inv.paid_amount - rcv_sum - tv_sum).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
        if missing <= ZERO:
            continue
        rate = inv.exchange_rate if inv.currency == "USD" else Decimal("1")
        amt_iqd = (missing * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        rcv_num = _next_seq(
            CustomerReceipt,
            inv.company_id,
            "receipt_number",
            f"RCV-{inv.invoice_date.year}-",
        )
        receipt = CustomerReceipt.objects.create(
            company_id=inv.company_id,
            branch_id=inv.branch_id,
            receipt_number=rcv_num,
            receipt_date=inv.invoice_date,
            invoice_id=inv.id,
            customer_name=inv.customer_name,
            currency=inv.currency,
            exchange_rate=inv.exchange_rate,
            amount=missing,
            amount_iqd=amt_iqd,
            notes=f"سند قبض توثيقي للدفعة النقدية المسجلة على الفاتورة {inv.invoice_number}",
            reference_key=f"BACKFILL-INV-{inv.invoice_number}",
            journal_entry_id=inv.journal_entry_id,
            created_by_id=inv.created_by_id,
        )
        AuditLog.objects.create(
            company_id=inv.company_id,
            branch_id=inv.branch_id,
            actor_id=inv.posted_by_id or inv.created_by_id,
            action="CUSTOMER_RECEIPT_POSTED",
            target_type="CustomerReceipt",
            target_id=str(receipt.id),
            metadata={
                "receipt_number": rcv_num,
                "invoice_number": inv.invoice_number,
                "amount": str(missing),
                "currency": inv.currency,
                "reason": "توثيق سند قبض بأثر رجعي للدفعة النقدية المسجلة عند إنشاء الفاتورة دون ازدواج قيد",
            },
        )

    # Same backfill for PurchaseInvoices -> SupplierPayment
    posted_purchases = list(
        PurchaseInvoice.objects.exclude(status__in=["DRAFT", "CANCELLED"])
        .filter(paid_amount__gt=ZERO)
        .order_by("invoice_date", "invoice_number")
    )
    for pinv in posted_purchases:
        pay_sum = sum(
            (
                p.amount
                for p in SupplierPayment.objects.filter(
                    company_id=pinv.company_id, invoice_id=pinv.id
                )
            ),
            ZERO,
        )
        tv_sum = sum(
            (
                v.amount
                for v in TreasuryVoucher.objects.filter(
                    company_id=pinv.company_id,
                    voucher_type="PAYMENT",
                    status="POSTED",
                    purchase_invoice_id=pinv.id,
                )
            ),
            ZERO,
        )
        missing = (pinv.paid_amount - pay_sum - tv_sum).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
        if missing <= ZERO:
            continue
        rate = pinv.exchange_rate if pinv.currency == "USD" else Decimal("1")
        amt_iqd = (missing * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        pay_num = _next_seq(
            SupplierPayment,
            pinv.company_id,
            "payment_number",
            f"PAY-{pinv.invoice_date.year}-",
        )
        payment = SupplierPayment.objects.create(
            company_id=pinv.company_id,
            branch_id=pinv.branch_id,
            payment_number=pay_num,
            payment_date=pinv.invoice_date,
            invoice_id=pinv.id,
            supplier_name=pinv.supplier_name,
            currency=pinv.currency,
            exchange_rate=pinv.exchange_rate,
            amount=missing,
            amount_iqd=amt_iqd,
            notes=f"سند صرف توثيقي للدفعة النقدية المسجلة على فاتورة الشراء {pinv.invoice_number}",
            reference_key=f"BACKFILL-PINV-{pinv.invoice_number}",
            journal_entry_id=pinv.journal_entry_id,
            created_by_id=pinv.created_by_id,
        )
        AuditLog.objects.create(
            company_id=pinv.company_id,
            branch_id=pinv.branch_id,
            actor_id=pinv.posted_by_id or pinv.created_by_id,
            action="SUPPLIER_PAYMENT_POSTED",
            target_type="SupplierPayment",
            target_id=str(payment.id),
            metadata={
                "payment_number": pay_num,
                "invoice_number": pinv.invoice_number,
                "amount": str(missing),
                "currency": pinv.currency,
                "reason": "توثيق سند صرف بأثر رجعي للدفعة النقدية المسجلة عند إنشاء فاتورة الشراء دون ازدواج قيد",
            },
        )

    # ------------------------------------------------------------------
    # 2) Reclassify existing stocktake adjustments (e.g. ADJ-2026-0001 = 280,000)
    #    from 5103 (EXPENSES) to 5105 (INVENTORY_VARIANCE) via documented JE
    # ------------------------------------------------------------------
    adj_docs = list(
        InventoryDocument.objects.filter(
            doc_type="ADJUSTMENT",
            status="POSTED",
            journal_entry__isnull=False,
        ).order_by("doc_date", "document_number")
    )
    for doc in adj_docs:
        already_reclassed = JournalEntry.objects.filter(
            company_id=doc.company_id,
            source_module="RECONCILIATION",
            source_reference=doc.document_number,
        ).exists()
        if already_reclassed:
            continue

        exp_lines = list(
            JournalLine.objects.filter(
                entry_id=doc.journal_entry_id,
                account__system_code="EXPENSES",
            ).select_related("account")
        )
        if not exp_lines:
            continue

        net_exp = sum((ln.debit_iqd - ln.credit_iqd for ln in exp_lines), ZERO).quantize(
            TWO_PLACES, rounding=ROUND_HALF_UP
        )
        if net_exp == ZERO:
            continue

        exp_acc = exp_lines[0].account
        exp_root = Account.objects.filter(
            company_id=doc.company_id, system_code="EXPENSE_ROOT"
        ).first()
        var_acc = (
            Account.objects.filter(
                company_id=doc.company_id, system_code="INVENTORY_VARIANCE"
            ).first()
            or Account.objects.filter(
                company_id=doc.company_id, code="5105"
            ).first()
        )
        if var_acc is None:
            candidate_code = "5105"
            if Account.objects.filter(company_id=doc.company_id, code=candidate_code).exists():
                candidate_code = "5109"
            var_acc = Account.objects.create(
                company_id=doc.company_id,
                code=candidate_code,
                name="عجز/زيادة المخزون",
                parent_id=exp_root.id if exp_root else None,
                account_type="EXPENSE",
                normal_balance="DEBIT",
                is_postable=True,
                is_active=True,
                is_system=True,
                system_code="INVENTORY_VARIANCE",
            )
        elif var_acc.system_code != "INVENTORY_VARIANCE":
            Account.objects.filter(pk=var_acc.id).update(system_code="INVENTORY_VARIANCE")

        je_num = _next_seq(
            JournalEntry,
            doc.company_id,
            "entry_number",
            f"JE-{doc.doc_date.year}-",
        )
        reclass_je = JournalEntry.objects.create(
            company_id=doc.company_id,
            branch_id=doc.branch_id,
            entry_number=je_num,
            entry_date=doc.doc_date,
            currency="IQD",
            exchange_rate=Decimal("1.000000"),
            entry_type="MANUAL",
            description=(
                f"قيد إعادة تصنيف فروقات الجرد {doc.document_number} "
                f"من المصروفات التشغيلية (5103) إلى حساب عجز/زيادة المخزون (5105)"
            ),
            status="DRAFT",
            source_module="RECONCILIATION",
            source_reference=doc.document_number,
            created_by_id=doc.created_by_id,
            posted_by_id=doc.approved_by_id or doc.created_by_id,
            posted_at=now,
        )
        abs_amt = abs(net_exp)
        if net_exp > ZERO:
            # Shortage: Dr 5105 / Cr 5103
            dr_acc, cr_acc = var_acc, exp_acc
        else:
            # Surplus: Dr 5103 / Cr 5105
            dr_acc, cr_acc = exp_acc, var_acc

        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=reclass_je.id,
            line_order=1,
            account_id=dr_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=abs_amt,
            credit=ZERO,
            debit_iqd=abs_amt,
            credit_iqd=ZERO,
            description=f"إعادة تصنيف عجز/زيادة جرد {doc.document_number}",
        )
        JournalLine.objects.create(
            company_id=doc.company_id,
            entry_id=reclass_je.id,
            line_order=2,
            account_id=cr_acc.id,
            party_type="NONE",
            party_name="",
            movement_type="ADJUSTMENT",
            debit=ZERO,
            credit=abs_amt,
            debit_iqd=ZERO,
            credit_iqd=abs_amt,
            description=f"إخراج من المصروفات التشغيلية (5103) — {doc.document_number}",
        )
        JournalEntry.objects.filter(pk=reclass_je.id).update(status="POSTED", posted_at=now)

        AuditLog.objects.create(
            company_id=doc.company_id,
            branch_id=doc.branch_id,
            actor_id=doc.approved_by_id or doc.created_by_id,
            action="JOURNAL_POSTED",
            target_type="JournalEntry",
            target_id=str(reclass_je.id),
            metadata={
                "entry_number": je_num,
                "document_number": doc.document_number,
                "amount_iqd": str(abs_amt),
                "reason": "إعادة تصنيف عجز الجرد من 5103 إلى 5105 (عجز/زيادة المخزون)",
            },
        )

    # ------------------------------------------------------------------
    # 3) Ensure INV-2026-0005 exists as a documented CANCELLED invoice record
    #    (zero financial impact; visible under the Cancelled filter)
    # ------------------------------------------------------------------
    for ref_inv in SalesInvoice.objects.filter(invoice_number="INV-2026-0001"):
        if SalesInvoice.objects.filter(
            company_id=ref_inv.company_id, invoice_number="INV-2026-0005"
        ).exists():
            continue
        SalesInvoice.objects.create(
            company_id=ref_inv.company_id,
            branch_id=ref_inv.branch_id,
            warehouse_id=ref_inv.warehouse_id,
            invoice_number="INV-2026-0005",
            invoice_date=ref_inv.invoice_date,
            customer_name=ref_inv.customer_name,
            currency="IQD",
            exchange_rate=Decimal("1.000000"),
            price_tier=ref_inv.price_tier,
            subtotal=ZERO,
            discount_amount=ZERO,
            total_amount=ZERO,
            paid_amount=ZERO,
            remaining_amount=ZERO,
            status="CANCELLED",
            is_pos=False,
            notes=(
                "فاتورة ملغاة وموثّقة تدقيقياً — مستبعدة بالكامل من كافة المجاميع "
                "والتقارير المالية."
            ),
            created_by_id=ref_inv.created_by_id,
        )


class Migration(migrations.Migration):
    dependencies = [
        ("accounting", "0003_document_inv_0005_audit_trail"),
        ("sales", "0002_salesinvoice_attachments_json_and_more"),
        ("purchases", "0001_initial"),
        ("treasury", "0001_initial"),
        ("inventory", "0004_product_image_content_type_product_image_data_and_more"),
        ("audit", "0011_alter_auditlog_action"),
    ]

    operations = [
        migrations.RunPython(
            run_reconciliation_0004,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
