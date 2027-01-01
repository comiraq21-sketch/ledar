from rest_framework import serializers
from apps.inventory.models import Category, InventoryDocument, StockMovement, UnitOfMeasure


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "code", "name", "is_active"]


class UnitOfMeasureSerializer(serializers.ModelSerializer):
    class Meta:
        model = UnitOfMeasure
        fields = ["id", "code", "name", "is_active"]


class CategoryCreateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=50)
    name = serializers.CharField(max_length=150)


class CategoryUpdateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=50, required=False)
    name = serializers.CharField(max_length=150, required=False)
    is_active = serializers.BooleanField(required=False)


class UnitCreateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=32)
    name = serializers.CharField(max_length=100)


class UnitUpdateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=32, required=False)
    name = serializers.CharField(max_length=100, required=False)
    is_active = serializers.BooleanField(required=False)


class WarehouseCreateSerializer(serializers.Serializer):
    branch_id = serializers.UUIDField()
    code = serializers.CharField(max_length=50)
    name = serializers.CharField(max_length=150)


class ProductPackingInputSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False, allow_null=True)
    conversion_factor = serializers.CharField(max_length=32)
    retail_price_iqd = serializers.CharField(max_length=32, required=False, default="0")
    purchase_price_iqd = serializers.CharField(max_length=32, required=False, default="0")

    def to_internal_value(self, data):
        if isinstance(data, dict):
            for f in ("conversion_factor", "retail_price_iqd", "purchase_price_iqd"):
                if isinstance(data.get(f), float):
                    raise serializers.ValidationError({f: ["Float values are forbidden; send a decimal string."]})
        return super().to_internal_value(data)


class ProductCreateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    name = serializers.CharField(max_length=200)
    name_en = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    name_ckb = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    category_id = serializers.UUIDField(required=False, allow_null=True)
    barcode = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)
    base_unit_id = serializers.UUIDField()
    secondary_unit_id = serializers.UUIDField(required=False, allow_null=True)
    conversion_factor = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    retail_price_iqd = serializers.CharField(max_length=32, required=False, default="0")
    wholesale_price_iqd = serializers.CharField(max_length=32, required=False, default="0")
    secondary_retail_price_iqd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    secondary_purchase_price_iqd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    packings = ProductPackingInputSerializer(many=True, required=False)
    retail_price_usd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    wholesale_price_usd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    reorder_level = serializers.CharField(max_length=32, required=False, default="0")
    track_expiry = serializers.BooleanField(required=False, default=False)
    track_serial = serializers.BooleanField(required=False, default=False)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            for f in (
                "retail_price_iqd",
                "wholesale_price_iqd",
                "secondary_retail_price_iqd",
                "secondary_purchase_price_iqd",
                "retail_price_usd",
                "wholesale_price_usd",
                "reorder_level",
                "conversion_factor",
            ):
                if isinstance(data.get(f), float):
                    raise serializers.ValidationError({f: ["Float values are forbidden; send a decimal string."]})
        return super().to_internal_value(data)


class ProductUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200, required=False)
    name_en = serializers.CharField(max_length=200, required=False, allow_blank=True)
    name_ckb = serializers.CharField(max_length=200, required=False, allow_blank=True)
    category_id = serializers.UUIDField(required=False, allow_null=True)
    base_unit_id = serializers.UUIDField(required=False)
    secondary_unit_id = serializers.UUIDField(required=False, allow_null=True)
    conversion_factor = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    barcode = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)
    retail_price_iqd = serializers.CharField(max_length=32, required=False)
    wholesale_price_iqd = serializers.CharField(max_length=32, required=False)
    secondary_retail_price_iqd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    secondary_purchase_price_iqd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    retail_price_usd = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    reorder_level = serializers.CharField(max_length=32, required=False)
    track_expiry = serializers.BooleanField(required=False)
    track_serial = serializers.BooleanField(required=False)
    is_active = serializers.BooleanField(required=False)
    packings = ProductPackingInputSerializer(many=True, required=False)


class OpeningLineSerializer(serializers.Serializer):
    product_id = serializers.UUIDField()
    quantity = serializers.CharField(max_length=32)
    unit_cost_iqd = serializers.CharField(max_length=32)
    expiry_date = serializers.DateField(required=False, allow_null=True)
    serial_number = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")

    def to_internal_value(self, data):
        if isinstance(data, dict):
            for f in ("quantity", "unit_cost_iqd"):
                if isinstance(data.get(f), float):
                    raise serializers.ValidationError({f: ["Float values are forbidden."]})
        return super().to_internal_value(data)


class OpeningStockSerializer(serializers.Serializer):
    warehouse_id = serializers.UUIDField()
    doc_date = serializers.DateField()
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = OpeningLineSerializer(many=True)


class TransferLineSerializer(serializers.Serializer):
    product_id = serializers.UUIDField()
    quantity = serializers.CharField(max_length=32)

    def to_internal_value(self, data):
        if isinstance(data, dict) and isinstance(data.get("quantity"), float):
            raise serializers.ValidationError({"quantity": ["Float values are forbidden."]})
        return super().to_internal_value(data)


class TransferSerializer(serializers.Serializer):
    source_warehouse_id = serializers.UUIDField()
    destination_warehouse_id = serializers.UUIDField()
    doc_date = serializers.DateField()
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = TransferLineSerializer(many=True)


class StocktakeLineSerializer(serializers.Serializer):
    product_id = serializers.UUIDField()
    actual_quantity = serializers.CharField(max_length=32)

    def to_internal_value(self, data):
        if isinstance(data, dict) and isinstance(data.get("actual_quantity"), float):
            raise serializers.ValidationError({"actual_quantity": ["Float values are forbidden."]})
        return super().to_internal_value(data)


class StocktakeAdjustmentSerializer(serializers.Serializer):
    warehouse_id = serializers.UUIDField()
    doc_date = serializers.DateField()
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = StocktakeLineSerializer(many=True)


class InventoryDocumentOutputSerializer(serializers.ModelSerializer):
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    destination_warehouse_name = serializers.SerializerMethodField()
    journal_entry_id = serializers.UUIDField(source="journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="journal_entry.entry_number", read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = InventoryDocument
        fields = [
            "id",
            "document_number",
            "doc_type",
            "doc_date",
            "warehouse_id",
            "warehouse_name",
            "destination_warehouse_id",
            "destination_warehouse_name",
            "status",
            "notes",
            "journal_entry_id",
            "journal_entry_number",
            "created_by_name",
            "created_at",
        ]

    def get_destination_warehouse_name(self, obj):
        return obj.destination_warehouse.name if obj.destination_warehouse else None


class StockMovementOutputSerializer(serializers.ModelSerializer):
    document_number = serializers.CharField(source="document.document_number", read_only=True)
    doc_type = serializers.CharField(source="document.doc_type", read_only=True)
    journal_entry_id = serializers.UUIDField(source="document.journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="document.journal_entry.entry_number", read_only=True, allow_null=True)
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = StockMovement
        fields = [
            "id",
            "document_number",
            "doc_type",
            "movement_type",
            "movement_date",
            "warehouse_id",
            "warehouse_name",
            "branch_name",
            "product_id",
            "product_code",
            "product_name",
            "quantity_in",
            "quantity_out",
            "unit_cost_iqd",
            "total_cost_iqd",
            "journal_entry_id",
            "journal_entry_number",
            "created_by_name",
            "created_at",
        ]
