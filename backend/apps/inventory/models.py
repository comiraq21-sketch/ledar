from decimal import Decimal
from django.conf import settings
from django.db import models
from apps.core.models import TenantModel
from apps.tenants.models import Branch


class Category(TenantModel):
    code = models.CharField(max_length=50)
    name = models.CharField(max_length=150)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_inv_category_company_code"),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class UnitOfMeasure(TenantModel):
    code = models.CharField(max_length=32)
    name = models.CharField(max_length=100)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_inv_uom_company_code"),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class Product(TenantModel):
    code = models.CharField(max_length=60)
    name = models.CharField(max_length=200)
    name_en = models.CharField(max_length=200, blank=True, default="")
    name_ckb = models.CharField(max_length=200, blank=True, default="")
    category = models.ForeignKey(
        Category,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="products",
    )
    barcode = models.CharField(max_length=100, null=True, blank=True)
    base_unit = models.ForeignKey(
        UnitOfMeasure,
        on_delete=models.PROTECT,
        related_name="base_products",
    )
    secondary_unit = models.ForeignKey(
        UnitOfMeasure,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="secondary_products",
    )
    conversion_factor = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        null=True,
        blank=True,
    )
    retail_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    wholesale_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    secondary_retail_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    secondary_purchase_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    retail_price_usd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    wholesale_price_usd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    reorder_level = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    track_expiry = models.BooleanField(default=False)
    track_serial = models.BooleanField(default=False)
    image_data = models.BinaryField(null=True, blank=True, editable=False)
    image_content_type = models.CharField(max_length=40, blank=True, default="")
    image_updated_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    @property
    def image_url(self) -> str | None:
        if not self.image_data or not self.image_updated_at:
            return None
        return f"/api/v1/inventory/products/{self.id}/image/?v={int(self.image_updated_at.timestamp())}"

    class Meta:
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_inv_product_company_code"),
            models.UniqueConstraint(
                fields=["company", "barcode"],
                condition=models.Q(barcode__isnull=False),
                name="uq_inv_product_company_barcode",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "code"]),
            models.Index(fields=["company", "is_active"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class ProductPacking(TenantModel):
    product = models.ForeignKey(
        Product,
        on_delete=models.CASCADE,
        related_name="packings",
    )
    unit_name = models.CharField(max_length=60, default="كارتون")
    conversion_factor = models.DecimalField(max_digits=14, decimal_places=4)
    retail_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    purchase_price_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["conversion_factor", "created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "product", "conversion_factor"],
                name="uq_inv_product_packing_factor",
            ),
        ]

    def __str__(self):
        return f"{self.product.code} - {self.unit_name} ({self.conversion_factor})"


class Warehouse(TenantModel):
    branch = models.ForeignKey(
        Branch,
        on_delete=models.PROTECT,
        related_name="warehouses",
        db_index=True,
    )
    code = models.CharField(max_length=50)
    name = models.CharField(max_length=150)
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["branch__created_at", "name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_inv_warehouse_company_code"),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class InventoryDocument(TenantModel):
    class DocType(models.TextChoices):
        OPENING = "OPENING", "Opening Stock"
        TRANSFER = "TRANSFER", "Warehouse Transfer"
        ADJUSTMENT = "ADJUSTMENT", "Stocktake Adjustment"
        SALE = "SALE", "Sales Dispatch"
        SALE_RETURN = "SALE_RETURN", "Sales Return"
        SALE_CANCEL = "SALE_CANCEL", "Sales Cancellation"
        PURCHASE = "PURCHASE", "Purchase Receipt"
        PURCHASE_RETURN = "PURCHASE_RETURN", "Purchase Return"
        PURCHASE_CANCEL = "PURCHASE_CANCEL", "Purchase Cancellation"

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="inventory_documents")
    document_number = models.CharField(max_length=40)
    doc_type = models.CharField(max_length=20, choices=DocType.choices, db_index=True)
    doc_date = models.DateField(db_index=True)
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="documents")
    destination_warehouse = models.ForeignKey(
        Warehouse,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="incoming_transfer_documents",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.POSTED)
    notes = models.CharField(max_length=500, blank=True, default="")
    reference_key = models.CharField(max_length=100, blank=True, default="")
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="inventory_documents",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_inventory_documents",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="approved_inventory_documents",
    )
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-doc_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "document_number"],
                name="uq_inv_doc_company_number",
            )
        ]

    def __str__(self):
        return f"{self.document_number} ({self.doc_type})"


class StockMovement(TenantModel):
    class MovementType(models.TextChoices):
        OPENING_IN = "OPENING_IN", "Opening In"
        TRANSFER_OUT = "TRANSFER_OUT", "Transfer Out"
        TRANSFER_IN = "TRANSFER_IN", "Transfer In"
        ADJUSTMENT_IN = "ADJUSTMENT_IN", "Adjustment In"
        ADJUSTMENT_OUT = "ADJUSTMENT_OUT", "Adjustment Out"
        SALE_OUT = "SALE_OUT", "Sale Out"
        SALE_RETURN_IN = "SALE_RETURN_IN", "Sale Return In"
        SALE_CANCEL_IN = "SALE_CANCEL_IN", "Sale Cancel In"
        PURCHASE_IN = "PURCHASE_IN", "Purchase In"
        PURCHASE_RETURN_OUT = "PURCHASE_RETURN_OUT", "Purchase Return Out"
        PURCHASE_CANCEL_OUT = "PURCHASE_CANCEL_OUT", "Purchase Cancel Out"

    document = models.ForeignKey(
        InventoryDocument,
        on_delete=models.PROTECT,
        related_name="movements",
    )
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="stock_movements")
    warehouse = models.ForeignKey(Warehouse, on_delete=models.PROTECT, related_name="movements")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="movements")
    movement_type = models.CharField(max_length=20, choices=MovementType.choices, db_index=True)
    movement_date = models.DateField(db_index=True)
    quantity_in = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    quantity_out = models.DecimalField(max_digits=18, decimal_places=3, default=Decimal("0.000"))
    unit_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    total_cost_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    expiry_date = models.DateField(null=True, blank=True)
    serial_number = models.CharField(max_length=120, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_stock_movements",
    )

    class Meta:
        ordering = ["-movement_date", "-created_at"]
        indexes = [
            models.Index(fields=["company", "product", "warehouse"]),
            models.Index(fields=["company", "warehouse", "movement_date"]),
        ]

    def __str__(self):
        return f"{self.document.document_number} {self.product.code} (+{self.quantity_in}/-{self.quantity_out})"
