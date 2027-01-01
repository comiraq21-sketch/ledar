from decimal import Decimal
from django.conf import settings
from django.db import models
from apps.core.models import TenantModel
from apps.inventory.models import InventoryDocument, Product, UnitOfMeasure, Warehouse
from apps.tenants.models import Branch, Currency


class PurchaseInvoice(TenantModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"
        PARTIALLY_RETURNED = "PARTIALLY_RETURNED", "Partially Returned"
        RETURNED = "RETURNED", "Returned"
        CANCELLED = "CANCELLED", "Cancelled"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="purchase_invoices", db_index=True)
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="purchase_invoices")
    invoice_number = models.CharField(max_length=40)
    supplier_invoice_number = models.CharField(max_length=80, blank=True, default="")
    invoice_date = models.DateField(db_index=True)
    supplier_name = models.CharField(max_length=200)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=Decimal("1.000000"))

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
        related_name="purchase_invoices",
    )

    status = models.CharField(max_length=24, choices=Status.choices, default=Status.DRAFT, db_index=True)
    notes = models.CharField(max_length=500, blank=True, default="")
    internal_notes = models.CharField(max_length=500, blank=True, default="")
    attachments_json = models.JSONField(default=list, blank=True)
    reference_key = models.CharField(max_length=100, blank=True, default="")

    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="purchase_invoices",
    )
    inventory_document = models.ForeignKey(
        InventoryDocument,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="purchase_invoices",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_purchase_invoices")
    posted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="posted_purchase_invoices")
    posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-invoice_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "invoice_number"], name="uq_purchase_invoice_company_number"),
        ]
        indexes = [
            models.Index(fields=["company", "branch", "invoice_date"]),
            models.Index(fields=["company", "status"]),
        ]

    def __str__(self):
        return f"{self.invoice_number} - {self.supplier_name}"

    def delete(self, *args, **kwargs):
        if self.status != self.Status.DRAFT:
            from apps.core.exceptions import ValidationServiceError

            raise ValidationServiceError(
                code="POSTED_INVOICE_IMMUTABLE",
                message="لا يمكن حذف فاتورة مشتريات مرحّلة. استخدم الإلغاء أو المرتجع لتوثيق الأثر في سجل التدقيق.",
                status_code=400,
            )
        return super().delete(*args, **kwargs)


class PurchaseInvoiceLine(TenantModel):
    invoice = models.ForeignKey(PurchaseInvoice, on_delete=models.CASCADE, related_name="lines")
    line_order = models.PositiveSmallIntegerField(default=1)
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="purchase_invoice_lines")
    uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, null=True, blank=True, related_name="purchase_invoice_lines")
    uom_name = models.CharField(max_length=60, blank=True, default="")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4, default=Decimal("1.0000"))
    base_quantity = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity = models.DecimalField(max_digits=18, decimal_places=3)
    unit_cost = models.DecimalField(max_digits=18, decimal_places=2)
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


class PurchaseReturn(TenantModel):
    class SettlementType(models.TextChoices):
        CASH = "CASH", "Cash Refund"
        AP_DEBIT = "AP_DEBIT", "Deduct from Supplier Payable"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="purchase_returns")
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="purchase_returns")
    return_number = models.CharField(max_length=40)
    return_date = models.DateField(db_index=True)
    invoice = models.ForeignKey(PurchaseInvoice, on_delete=models.PROTECT, related_name="returns")
    settlement_type = models.CharField(max_length=20, choices=SettlementType.choices, default=SettlementType.CASH)
    total_amount = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    notes = models.CharField(max_length=500, blank=True, default="")
    reference_key = models.CharField(max_length=100, blank=True, default="")
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="purchase_returns",
    )
    inventory_document = models.ForeignKey(
        InventoryDocument,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="purchase_returns",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_purchase_returns")

    class Meta:
        ordering = ["-return_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "return_number"], name="uq_purchase_return_company_number"),
        ]


class PurchaseReturnLine(TenantModel):
    purchase_return = models.ForeignKey(PurchaseReturn, on_delete=models.CASCADE, related_name="lines")
    invoice_line = models.ForeignKey(PurchaseInvoiceLine, on_delete=models.PROTECT, related_name="return_lines")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="purchase_return_lines")
    uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, null=True, blank=True, related_name="purchase_return_lines")
    uom_name = models.CharField(max_length=60, blank=True, default="")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4, default=Decimal("1.0000"))
    base_quantity = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity = models.DecimalField(max_digits=18, decimal_places=3)
    unit_cost = models.DecimalField(max_digits=18, decimal_places=2)
    line_total = models.DecimalField(max_digits=18, decimal_places=2)
    unit_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    total_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))


class SupplierPayment(TenantModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="supplier_payments")
    payment_number = models.CharField(max_length=40)
    payment_date = models.DateField(db_index=True)
    invoice = models.ForeignKey(
        PurchaseInvoice,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="payments",
    )
    supplier_name = models.CharField(max_length=200)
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
        related_name="supplier_payments",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_supplier_payments")

    class Meta:
        ordering = ["-payment_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "payment_number"], name="uq_supplier_payment_company_number"),
        ]
