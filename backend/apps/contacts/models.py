from django.conf import settings
from django.db import models
from apps.core.models import TenantModel


class Contact(TenantModel):
    class ContactType(models.TextChoices):
        CUSTOMER = "CUSTOMER", "Customer"
        SUPPLIER = "SUPPLIER", "Supplier"

    contact_type = models.CharField(max_length=16, choices=ContactType.choices, db_index=True)
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=200)
    phone = models.CharField(max_length=40, blank=True, default="")
    address = models.CharField(max_length=300, blank=True, default="")
    credit_limit_iqd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    notes = models.CharField(max_length=500, blank=True, default="")
    is_active = models.BooleanField(default=True, db_index=True)
    opening_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="contact_openings",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="created_contacts",
    )

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_contact_company_code"),
            models.UniqueConstraint(
                fields=["company", "contact_type", "name"],
                name="uq_contact_company_type_name",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "contact_type", "is_active"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name} ({self.contact_type})"


class ContactImportBatch(TenantModel):
    class Status(models.TextChoices):
        COMMITTED = "COMMITTED", "Committed"
        ROLLED_BACK = "ROLLED_BACK", "Rolled Back"

    batch_number = models.CharField(max_length=40)
    contact_type = models.CharField(max_length=16, choices=Contact.ContactType.choices, db_index=True)
    opening_date = models.DateField()
    filename = models.CharField(max_length=255, blank=True, default="")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.COMMITTED, db_index=True)

    total_rows = models.PositiveIntegerField(default=0)
    created_count = models.PositiveIntegerField(default=0)
    updated_count = models.PositiveIntegerField(default=0)
    skipped_count = models.PositiveIntegerField(default=0)
    error_count = models.PositiveIntegerField(default=0)

    total_debit_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    total_credit_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    total_debit_usd = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    total_credit_usd = models.DecimalField(max_digits=18, decimal_places=2, default=0)

    journal_entry_iqd = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="contact_import_batches_iqd",
    )
    journal_entry_usd = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="contact_import_batches_usd",
    )
    report_json = models.JSONField(default=dict, blank=True)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="contact_import_batches",
    )
    rolled_back_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="rolled_back_contact_imports",
    )
    rolled_back_at = models.DateTimeField(null=True, blank=True)
    rollback_reason = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "batch_number"], name="uq_contact_import_batch_number"),
        ]

    def __str__(self):
        return f"{self.batch_number} ({self.contact_type})"


class ContactImportBatchItem(TenantModel):
    class Action(models.TextChoices):
        CREATED = "CREATED", "Created"
        UPDATED = "UPDATED", "Updated"
        SKIPPED = "SKIPPED", "Skipped"
        ERROR = "ERROR", "Error"

    batch = models.ForeignKey(ContactImportBatch, on_delete=models.CASCADE, related_name="items")
    row_number = models.PositiveIntegerField()
    action = models.CharField(max_length=16, choices=Action.choices)
    contact = models.ForeignKey(
        Contact,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="import_items",
    )
    contact_name = models.CharField(max_length=200, blank=True, default="")
    opening_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    direction = models.CharField(max_length=16, blank=True, default="")
    currency = models.CharField(max_length=3, blank=True, default="IQD")
    reason = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["row_number"]


class AdjustmentVoucher(TenantModel):
    """Sales & Purchase Discount / Allowance Vouchers (4 types) linked to an invoice."""

    class VoucherKind(models.TextChoices):
        SALES_ALLOWANCE = "SALES_ALLOWANCE", "سماح مبيعات"
        SALES_CHARGE = "SALES_CHARGE", "خصم/إشعار مدين مبيعات"
        PURCHASE_ALLOWANCE = "PURCHASE_ALLOWANCE", "سماح مشتريات"
        PURCHASE_CHARGE = "PURCHASE_CHARGE", "خصم/إشعار دائن مشتريات"

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "مسودة"
        POSTED = "POSTED", "مرحّل"
        CANCELLED = "CANCELLED", "ملغي"

    voucher_number = models.CharField(max_length=40)
    voucher_kind = models.CharField(max_length=24, choices=VoucherKind.choices, db_index=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.DRAFT, db_index=True)

    branch = models.ForeignKey("tenants.Branch", on_delete=models.PROTECT, related_name="adjustment_vouchers")
    voucher_date = models.DateField(db_index=True)
    currency = models.CharField(max_length=3, default="IQD")
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=1)

    party_name = models.CharField(max_length=200, db_index=True)
    sales_invoice = models.ForeignKey(
        "sales.SalesInvoice",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="adjustment_vouchers",
    )
    purchase_invoice = models.ForeignKey(
        "purchases.PurchaseInvoice",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="adjustment_vouchers",
    )

    amount = models.DecimalField(max_digits=18, decimal_places=2)
    percentage = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    reason = models.CharField(max_length=300)
    notes = models.CharField(max_length=500, blank=True, default="")

    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="adjustment_vouchers",
    )
    reversal_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="reversed_adjustment_vouchers",
    )
    cancel_reason = models.CharField(max_length=300, blank=True, default="")

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="created_adjustment_vouchers",
    )
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="posted_adjustment_vouchers",
    )
    posted_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="cancelled_adjustment_vouchers",
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-voucher_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "voucher_number"], name="uq_adjustment_voucher_number"),
        ]
        indexes = [
            models.Index(fields=["company", "voucher_kind", "status"]),
            models.Index(fields=["company", "voucher_date"]),
        ]

    def __str__(self):
        return f"{self.voucher_number} ({self.voucher_kind})"
