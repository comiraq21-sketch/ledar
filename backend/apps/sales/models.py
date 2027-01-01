from decimal import Decimal
from django.conf import settings
from django.db import models
from apps.core.models import TenantModel
from apps.inventory.models import InventoryDocument, Product, UnitOfMeasure, Warehouse
from apps.tenants.models import Branch, Currency


class PriceTier(models.TextChoices):
    RETAIL = "RETAIL", "Retail"
    WHOLESALE = "WHOLESALE", "Wholesale"


class Quotation(TenantModel):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        CONVERTED = "CONVERTED", "Converted"
        CANCELLED = "CANCELLED", "Cancelled"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="quotations")
    quotation_number = models.CharField(max_length=40)
    quotation_date = models.DateField(db_index=True)
    valid_until = models.DateField(null=True, blank=True)
    customer_name = models.CharField(max_length=200)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=Decimal("1.000000"))
    price_tier = models.CharField(max_length=20, choices=PriceTier.choices, default=PriceTier.RETAIL)
    subtotal = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    discount_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    total_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN, db_index=True)
    notes = models.CharField(max_length=500, blank=True, default="")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_quotations")

    class Meta:
        ordering = ["-quotation_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "quotation_number"], name="uq_quotation_company_number"),
        ]

    def __str__(self):
        return f"{self.quotation_number} - {self.customer_name}"


class QuotationLine(TenantModel):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="lines")
    line_order = models.PositiveSmallIntegerField(default=1)
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="quotation_lines")
    uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, null=True, blank=True, related_name="quotation_lines")
    uom_name = models.CharField(max_length=60, blank=True, default="")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4, default=Decimal("1.0000"))
    base_quantity = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2)
    line_discount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    line_total = models.DecimalField(max_digits=18, decimal_places=2)

    class Meta:
        ordering = ["line_order", "created_at"]


class SalesInvoice(TenantModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"
        PARTIALLY_RETURNED = "PARTIALLY_RETURNED", "Partially Returned"
        RETURNED = "RETURNED", "Returned"
        CANCELLED = "CANCELLED", "Cancelled"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="sales_invoices", db_index=True)
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="sales_invoices")
    invoice_number = models.CharField(max_length=40)
    invoice_date = models.DateField(db_index=True)
    customer_name = models.CharField(max_length=200)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=Decimal("1.000000"))
    price_tier = models.CharField(max_length=20, choices=PriceTier.choices, default=PriceTier.RETAIL)
    is_pos = models.BooleanField(default=False, db_index=True)

    subtotal = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    discount_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    extra_charges_total = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    extra_charges_json = models.JSONField(default=list, blank=True)
    total_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    paid_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    remaining_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))

    due_date = models.DateField(null=True, blank=True)
    payment_mode = models.CharField(max_length=16, default="CASH")
    cash_account = models.ForeignKey(
        "treasury.CashBankAccount",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_invoices",
    )

    sales_rep_name = models.CharField(max_length=150, blank=True, default="")
    commission_type = models.CharField(max_length=16, blank=True, default="PERCENT")
    commission_value = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    commission_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))

    delivery_mode = models.CharField(max_length=16, blank=True, default="PICKUP")
    delivery_address = models.CharField(max_length=300, blank=True, default="")
    delivery_phone = models.CharField(max_length=60, blank=True, default="")

    discount_approval_status = models.CharField(max_length=24, blank=True, default="NOT_REQUIRED")
    discount_approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_discount_sales_invoices",
    )

    status = models.CharField(max_length=24, choices=Status.choices, default=Status.DRAFT, db_index=True)
    notes = models.CharField(max_length=500, blank=True, default="")
    internal_notes = models.CharField(max_length=500, blank=True, default="")
    attachments_json = models.JSONField(default=list, blank=True)
    reference_key = models.CharField(max_length=100, blank=True, default="")

    quotation = models.OneToOneField(
        Quotation,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="converted_invoice",
    )
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_invoices",
    )
    cogs_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_cogs_invoices",
    )
    inventory_document = models.ForeignKey(
        InventoryDocument,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_invoices",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_sales_invoices")
    posted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="posted_sales_invoices")
    posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-invoice_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "invoice_number"], name="uq_sales_invoice_company_number"),
        ]
        indexes = [
            models.Index(fields=["company", "branch", "invoice_date"]),
            models.Index(fields=["company", "status"]),
        ]

    def __str__(self):
        return f"{self.invoice_number} - {self.customer_name}"

    def delete(self, *args, **kwargs):
        if self.status != self.Status.DRAFT:
            from apps.core.exceptions import ValidationServiceError

            raise ValidationServiceError(
                code="POSTED_INVOICE_IMMUTABLE",
                message="لا يمكن حذف فاتورة مبيعات مرحّلة. استخدم الإلغاء أو المرتجع لتوثيق الأثر في سجل التدقيق.",
                status_code=400,
            )
        return super().delete(*args, **kwargs)


class SalesInvoiceLine(TenantModel):
    invoice = models.ForeignKey(SalesInvoice, on_delete=models.CASCADE, related_name="lines")
    line_order = models.PositiveSmallIntegerField(default=1)
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="sales_invoice_lines")
    uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, null=True, blank=True, related_name="sales_invoice_lines")
    uom_name = models.CharField(max_length=60, blank=True, default="")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4, default=Decimal("1.0000"))
    base_quantity = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2)
    line_discount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    line_total = models.DecimalField(max_digits=18, decimal_places=2)
    unit_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    total_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))

    @property
    def effective_base_qty(self) -> Decimal:
        if self.base_quantity and self.base_quantity > Decimal("0"):
            return self.base_quantity
        factor = self.conversion_factor if (self.conversion_factor and self.conversion_factor > Decimal("0")) else Decimal("1")
        return (self.quantity * factor).quantize(Decimal("0.001"))

    class Meta:
        ordering = ["line_order", "created_at"]


class SalesReturn(TenantModel):
    class SettlementType(models.TextChoices):
        CASH = "CASH", "Cash Refund"
        AR_CREDIT = "AR_CREDIT", "Deduct from Customer Balance"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="sales_returns")
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="sales_returns")
    return_number = models.CharField(max_length=40)
    return_date = models.DateField(db_index=True)
    invoice = models.ForeignKey(SalesInvoice, on_delete=models.PROTECT, related_name="returns")
    settlement_type = models.CharField(max_length=20, choices=SettlementType.choices, default=SettlementType.CASH)
    total_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    notes = models.CharField(max_length=500, blank=True, default="")
    reference_key = models.CharField(max_length=100, blank=True, default="")
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_returns",
    )
    cogs_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_return_cogs",
    )
    inventory_document = models.ForeignKey(
        InventoryDocument,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="sales_returns",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_sales_returns")

    class Meta:
        ordering = ["-return_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "return_number"], name="uq_sales_return_company_number"),
        ]


class SalesReturnLine(TenantModel):
    sales_return = models.ForeignKey(SalesReturn, on_delete=models.CASCADE, related_name="lines")
    invoice_line = models.ForeignKey(SalesInvoiceLine, on_delete=models.PROTECT, related_name="return_lines")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="sales_return_lines")
    uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, null=True, blank=True, related_name="sales_return_lines")
    uom_name = models.CharField(max_length=60, blank=True, default="")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4, default=Decimal("1.0000"))
    base_quantity = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2)
    line_total = models.DecimalField(max_digits=18, decimal_places=2)
    unit_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    total_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))


class CustomerReceipt(TenantModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="customer_receipts")
    receipt_number = models.CharField(max_length=40)
    receipt_date = models.DateField(db_index=True)
    invoice = models.ForeignKey(
        SalesInvoice,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="receipts",
    )
    customer_name = models.CharField(max_length=200)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=Decimal("1.000000"))
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    amount_iqd = models.DecimalField(max_digits=18, decimal_places=2)
    notes = models.CharField(max_length=500, blank=True, default="")
    reference_key = models.CharField(max_length=100, blank=True, default="")
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="customer_receipts",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_customer_receipts")

    class Meta:
        ordering = ["-receipt_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "receipt_number"], name="uq_customer_receipt_company_number"),
        ]
