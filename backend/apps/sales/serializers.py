from rest_framework import serializers
from apps.core.permissions import membership_has_permission
from apps.sales.models import (
    CustomerReceipt,
    PriceTier,
    Quotation,
    QuotationLine,
    SalesInvoice,
    SalesInvoiceLine,
    SalesReturn,
    SalesReturnLine,
)
from apps.tenants.models import Currency


def _reject_floats(data, fields):
    if isinstance(data, dict):
        for f in fields:
            if isinstance(data.get(f), float):
                raise serializers.ValidationError({f: ["Float values are forbidden; provide a decimal string."]})


class SalesLineInputSerializer(serializers.Serializer):
    product_id = serializers.UUIDField()
    quantity = serializers.CharField(max_length=32)
    unit_price = serializers.CharField(max_length=32)
    line_discount = serializers.CharField(max_length=32, required=False, default="0")

    def to_internal_value(self, data):
        _reject_floats(data, ("quantity", "unit_price", "line_discount"))
        return super().to_internal_value(data)


class SalesInvoiceCreateSerializer(serializers.Serializer):
    invoice_date = serializers.DateField()
    branch_id = serializers.UUIDField(required=False, allow_null=True)
    warehouse_id = serializers.UUIDField(required=False, allow_null=True)
    customer_name = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    currency = serializers.ChoiceField(choices=Currency.choices, default=Currency.IQD)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    price_tier = serializers.ChoiceField(choices=PriceTier.choices, default=PriceTier.RETAIL)
    discount_amount = serializers.CharField(max_length=32, required=False, default="0")
    paid_amount = serializers.CharField(max_length=32, required=False, default="0")
    is_pos = serializers.BooleanField(required=False, default=False)
    auto_post = serializers.BooleanField(required=False, default=False)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = SalesLineInputSerializer(many=True)

    def to_internal_value(self, data):
        _reject_floats(data, ("exchange_rate", "discount_amount", "paid_amount"))
        return super().to_internal_value(data)


class SalesReturnLineInputSerializer(serializers.Serializer):
    invoice_line_id = serializers.UUIDField()
    quantity = serializers.CharField(max_length=32)

    def to_internal_value(self, data):
        _reject_floats(data, ("quantity",))
        return super().to_internal_value(data)


class SalesReturnCreateSerializer(serializers.Serializer):
    invoice_id = serializers.UUIDField()
    return_date = serializers.DateField()
    settlement_type = serializers.ChoiceField(choices=SalesReturn.SettlementType.choices, default=SalesReturn.SettlementType.CASH)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = SalesReturnLineInputSerializer(many=True)


class QuotationCreateSerializer(serializers.Serializer):
    quotation_date = serializers.DateField()
    valid_until = serializers.DateField(required=False, allow_null=True)
    branch_id = serializers.UUIDField(required=False, allow_null=True)
    customer_name = serializers.CharField(max_length=200)
    currency = serializers.ChoiceField(choices=Currency.choices, default=Currency.IQD)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    price_tier = serializers.ChoiceField(choices=PriceTier.choices, default=PriceTier.RETAIL)
    discount_amount = serializers.CharField(max_length=32, required=False, default="0")
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    lines = SalesLineInputSerializer(many=True)

    def to_internal_value(self, data):
        _reject_floats(data, ("exchange_rate", "discount_amount"))
        return super().to_internal_value(data)


class CustomerReceiptCreateSerializer(serializers.Serializer):
    receipt_date = serializers.DateField()
    invoice_id = serializers.UUIDField(required=False, allow_null=True)
    branch_id = serializers.UUIDField(required=False, allow_null=True)
    customer_name = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    currency = serializers.ChoiceField(choices=Currency.choices, default=Currency.IQD)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    amount = serializers.CharField(max_length=32)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def to_internal_value(self, data):
        _reject_floats(data, ("exchange_rate", "amount"))
        return super().to_internal_value(data)


class SalesInvoiceLineOutputSerializer(serializers.ModelSerializer):
    product_id = serializers.UUIDField(source="product.id", read_only=True)
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)

    class Meta:
        model = SalesInvoiceLine
        fields = [
            "id",
            "line_order",
            "product_id",
            "product_code",
            "product_name",
            "quantity",
            "unit_price",
            "line_discount",
            "line_total",
        ]

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        if not self.context.get("can_view_prices", True):
            rep.pop("unit_price", None)
            rep.pop("line_discount", None)
            rep.pop("line_total", None)
        return rep


class SalesInvoiceOutputSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    warehouse_name = serializers.CharField(source="warehouse.name", read_only=True)
    journal_entry_id = serializers.UUIDField(source="journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="journal_entry.entry_number", read_only=True, allow_null=True)
    inventory_document_number = serializers.CharField(source="inventory_document.document_number", read_only=True, allow_null=True)
    quotation_number = serializers.CharField(source="quotation.quotation_number", read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    lines = SalesInvoiceLineOutputSerializer(many=True, read_only=True)
    adjustment_vouchers = serializers.SerializerMethodField()

    def get_adjustment_vouchers(self, obj):
        from apps.contacts.models import AdjustmentVoucher
        qs = (
            AdjustmentVoucher.objects.filter(
                sales_invoice=obj,
                status=AdjustmentVoucher.Status.POSTED,
            )
            .select_related("journal_entry")
            .order_by("voucher_date", "created_at")
        )
        return [
            {
                "id": str(v.id),
                "voucher_number": v.voucher_number,
                "voucher_kind": v.voucher_kind,
                "voucher_date": v.voucher_date.isoformat(),
                "amount": str(v.amount),
                "currency": v.currency,
                "balance_direction": "-" if v.voucher_kind == AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE else "+",
                "reason": v.reason,
                "journal_entry_id": str(v.journal_entry_id) if v.journal_entry_id else None,
                "journal_entry_number": v.journal_entry.entry_number if v.journal_entry else None,
            }
            for v in qs
        ]

    class Meta:
        model = SalesInvoice
        fields = [
            "id",
            "invoice_number",
            "invoice_date",
            "branch_id",
            "branch_name",
            "warehouse_id",
            "warehouse_name",
            "customer_name",
            "currency",
            "exchange_rate",
            "price_tier",
            "is_pos",
            "subtotal",
            "discount_amount",
            "total_amount",
            "paid_amount",
            "remaining_amount",
            "status",
            "notes",
            "quotation_number",
            "journal_entry_id",
            "journal_entry_number",
            "inventory_document_number",
            "created_by_name",
            "created_at",
            "lines",
            "adjustment_vouchers",
        ]

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        if not self.context.get("can_view_prices", True):
            for field in ("subtotal", "discount_amount", "total_amount", "paid_amount", "remaining_amount"):
                rep.pop(field, None)
        return rep


class SalesReturnLineOutputSerializer(serializers.ModelSerializer):
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)

    class Meta:
        model = SalesReturnLine
        fields = ["id", "invoice_line_id", "product_id", "product_code", "product_name", "quantity", "unit_price", "line_total"]


class SalesReturnOutputSerializer(serializers.ModelSerializer):
    invoice_number = serializers.CharField(source="invoice.invoice_number", read_only=True)
    customer_name = serializers.CharField(source="invoice.customer_name", read_only=True)
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    journal_entry_id = serializers.UUIDField(source="journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="journal_entry.entry_number", read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    lines = SalesReturnLineOutputSerializer(many=True, read_only=True)

    class Meta:
        model = SalesReturn
        fields = [
            "id",
            "return_number",
            "return_date",
            "invoice_id",
            "invoice_number",
            "customer_name",
            "branch_name",
            "settlement_type",
            "total_amount",
            "notes",
            "journal_entry_id",
            "journal_entry_number",
            "created_by_name",
            "lines",
        ]


class QuotationLineOutputSerializer(serializers.ModelSerializer):
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)

    class Meta:
        model = QuotationLine
        fields = ["id", "product_id", "product_code", "product_name", "quantity", "unit_price", "line_discount", "line_total"]


class QuotationOutputSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    converted_invoice_id = serializers.SerializerMethodField()
    converted_invoice_number = serializers.SerializerMethodField()
    lines = QuotationLineOutputSerializer(many=True, read_only=True)

    class Meta:
        model = Quotation
        fields = [
            "id",
            "quotation_number",
            "quotation_date",
            "valid_until",
            "branch_name",
            "customer_name",
            "currency",
            "exchange_rate",
            "price_tier",
            "subtotal",
            "discount_amount",
            "total_amount",
            "status",
            "notes",
            "converted_invoice_id",
            "converted_invoice_number",
            "lines",
        ]

    def get_converted_invoice_id(self, obj):
        inv = getattr(obj, "converted_invoice", None)
        return str(inv.id) if inv else None

    def get_converted_invoice_number(self, obj):
        inv = getattr(obj, "converted_invoice", None)
        return inv.invoice_number if inv else None


class CustomerReceiptOutputSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    invoice_number = serializers.CharField(source="invoice.invoice_number", read_only=True, allow_null=True)
    journal_entry_id = serializers.UUIDField(source="journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="journal_entry.entry_number", read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = CustomerReceipt
        fields = [
            "id",
            "receipt_number",
            "receipt_date",
            "branch_name",
            "invoice_id",
            "invoice_number",
            "customer_name",
            "currency",
            "exchange_rate",
            "amount",
            "amount_iqd",
            "notes",
            "journal_entry_id",
            "journal_entry_number",
            "created_by_name",
        ]


def invoice_serializer_context(request) -> dict:
    return {"can_view_prices": membership_has_permission(request.tenant_membership, "sales.view_prices")}
