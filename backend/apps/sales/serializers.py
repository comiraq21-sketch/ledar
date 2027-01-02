from django.db import models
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
    uom_id = serializers.UUIDField(required=False, allow_null=True)
    packing_id = serializers.CharField(max_length=64, required=False, allow_blank=True, allow_null=True)
    quantity = serializers.CharField(max_length=32)
    unit_price = serializers.CharField(max_length=32)
    line_discount = serializers.CharField(max_length=32, required=False, default="0")

    def to_internal_value(self, data):
        _reject_floats(data, ("quantity", "unit_price", "line_discount"))
        return super().to_internal_value(data)


class ExtraChargeInputSerializer(serializers.Serializer):
    description = serializers.CharField(max_length=250)
    amount = serializers.CharField(max_length=32)
    account_id = serializers.UUIDField(required=False, allow_null=True)

    def to_internal_value(self, data):
        _reject_floats(data, ("amount",))
        return super().to_internal_value(data)


class SalesInvoiceCreateSerializer(serializers.Serializer):
    invoice_date = serializers.DateField()
    due_date = serializers.DateField(required=False, allow_null=True)
    branch_id = serializers.UUIDField(required=False, allow_null=True)
    warehouse_id = serializers.UUIDField(required=False, allow_null=True)
    customer_name = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    currency = serializers.ChoiceField(choices=Currency.choices, default=Currency.IQD)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    price_tier = serializers.ChoiceField(choices=PriceTier.choices, default=PriceTier.RETAIL)
    payment_mode = serializers.ChoiceField(choices=[("CASH", "CASH"), ("CREDIT", "CREDIT"), ("PARTIAL", "PARTIAL")], required=False, default="CASH")
    cash_account_id = serializers.UUIDField(required=False, allow_null=True)
    discount_amount = serializers.CharField(max_length=32, required=False, default="0")
    extra_charges = ExtraChargeInputSerializer(many=True, required=False, default=list)
    paid_amount = serializers.CharField(max_length=32, required=False, default="0")
    is_pos = serializers.BooleanField(required=False, default=False)
    auto_post = serializers.BooleanField(required=False, default=False)
    quotation_id = serializers.UUIDField(required=False, allow_null=True)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    internal_notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    sales_rep_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    commission_type = serializers.ChoiceField(choices=[("PERCENT", "PERCENT"), ("AMOUNT", "AMOUNT")], required=False, default="PERCENT")
    commission_value = serializers.CharField(max_length=32, required=False, default="0")
    delivery_mode = serializers.ChoiceField(choices=[("PICKUP", "PICKUP"), ("DELIVERY", "DELIVERY")], required=False, default="PICKUP")
    delivery_address = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")
    delivery_phone = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    save_delivery_to_customer = serializers.BooleanField(required=False, default=False)
    override_credit_limit = serializers.BooleanField(required=False, default=False)
    approve_discount = serializers.BooleanField(required=False, default=False)
    attachments = serializers.ListField(child=serializers.DictField(), required=False, default=list)
    reference_key = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")
    lines = SalesLineInputSerializer(many=True)

    def to_internal_value(self, data):
        _reject_floats(data, ("exchange_rate", "discount_amount", "paid_amount", "commission_value"))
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
    uom_name = serializers.SerializerMethodField()

    def get_uom_name(self, obj):
        if obj.uom_name:
            return obj.uom_name
        if obj.uom_id and obj.uom:
            return obj.uom.name
        if obj.product_id and obj.product and obj.product.base_unit_id:
            return obj.product.base_unit.name
        return ""

    class Meta:
        model = SalesInvoiceLine
        fields = [
            "id",
            "line_order",
            "product_id",
            "product_code",
            "product_name",
            "uom_name",
            "conversion_factor",
            "base_quantity",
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
    cash_account_name = serializers.CharField(source="cash_account.name", read_only=True, allow_null=True)
    journal_entry_id = serializers.UUIDField(source="journal_entry.id", read_only=True, allow_null=True)
    journal_entry_number = serializers.CharField(source="journal_entry.entry_number", read_only=True, allow_null=True)
    inventory_document_number = serializers.CharField(source="inventory_document.document_number", read_only=True, allow_null=True)
    quotation_id = serializers.UUIDField(source="quotation.id", read_only=True, allow_null=True)
    quotation_number = serializers.CharField(source="quotation.quotation_number", read_only=True, allow_null=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    lines = SalesInvoiceLineOutputSerializer(many=True, read_only=True)
    returned_amount = serializers.SerializerMethodField()
    allowance_amount = serializers.SerializerMethodField()
    adjustment_vouchers = serializers.SerializerMethodField()
    linked_receipts = serializers.SerializerMethodField()
    cancellation_info = serializers.SerializerMethodField()
    customer_phone = serializers.SerializerMethodField()
    customer_address = serializers.SerializerMethodField()
    customer_previous_balance = serializers.SerializerMethodField()
    customer_current_balance = serializers.SerializerMethodField()

    def _get_party_snapshot(self, obj):
        cache = getattr(obj, "_cached_party_snapshot", None)
        if cache is not None:
            return cache
        if not self.context.get("include_party_info"):
            snap = {
                "phone": obj.delivery_phone or "",
                "address": obj.delivery_address or "",
                "previous_balance": None,
                "current_balance": None,
            }
            obj._cached_party_snapshot = snap
            return snap
        from apps.contacts.models import Contact
        from apps.contacts.services import ContactLedgerService

        is_posted = obj.status in (
            SalesInvoice.Status.POSTED,
            SalesInvoice.Status.PARTIALLY_RETURNED,
            SalesInvoice.Status.RETURNED,
        )
        snap = ContactLedgerService.get_invoice_party_snapshot(
            company=obj.company,
            membership=self.context.get("membership"),
            contact_type=Contact.ContactType.CUSTOMER,
            party_name=obj.customer_name,
            currency=obj.currency,
            invoice_remaining_amount=obj.remaining_amount,
            is_posted=is_posted,
            fallback_phone=obj.delivery_phone or "",
            fallback_address=obj.delivery_address or "",
        )
        obj._cached_party_snapshot = snap
        return snap

    def get_customer_phone(self, obj):
        return self._get_party_snapshot(obj)["phone"]

    def get_customer_address(self, obj):
        return self._get_party_snapshot(obj)["address"]

    def get_customer_previous_balance(self, obj):
        return self._get_party_snapshot(obj)["previous_balance"]

    def get_customer_current_balance(self, obj):
        return self._get_party_snapshot(obj)["current_balance"]

    def get_linked_receipts(self, obj):
        from apps.treasury.models import TreasuryVoucher
        items = []
        for r in obj.receipts.select_related("journal_entry").order_by("receipt_date", "created_at"):
            items.append(
                {
                    "id": str(r.id),
                    "source": "CUSTOMER_RECEIPT",
                    "number": r.receipt_number,
                    "date": r.receipt_date.isoformat(),
                    "amount": str(r.amount),
                    "currency": r.currency,
                    "cash_account_name": obj.cash_account.name if obj.cash_account_id else "الصندوق الرئيسي",
                    "status": "POSTED",
                    "notes": r.notes or "",
                    "journal_entry_id": str(r.journal_entry_id) if r.journal_entry_id else None,
                    "journal_entry_number": r.journal_entry.entry_number if r.journal_entry else None,
                }
            )
        tv_qs = (
            TreasuryVoucher.objects.filter(
                company_id=obj.company_id,
                voucher_type=TreasuryVoucher.VoucherType.RECEIPT,
                sales_invoice=obj,
            )
            .select_related("cash_account", "journal_entry")
            .order_by("voucher_date", "created_at")
        )
        for tv in tv_qs:
            items.append(
                {
                    "id": str(tv.id),
                    "source": "TREASURY_RECEIPT",
                    "number": tv.voucher_number,
                    "date": tv.voucher_date.isoformat(),
                    "amount": str(tv.amount),
                    "currency": tv.currency,
                    "cash_account_name": tv.cash_account.name if tv.cash_account else "الصندوق",
                    "status": tv.status,
                    "notes": tv.description or "",
                    "journal_entry_id": str(tv.journal_entry_id) if tv.journal_entry_id else None,
                    "journal_entry_number": tv.journal_entry.entry_number if tv.journal_entry else None,
                }
            )
        return items

    def get_cancellation_info(self, obj):
        if obj.status != SalesInvoice.Status.CANCELLED:
            return None
        from apps.audit.models import AuditLog
        log = (
            AuditLog.objects.filter(
                company_id=obj.company_id,
                action=AuditLog.Action.SALE_CANCELLED,
            )
            .filter(
                models.Q(target_id=str(obj.id))
                | models.Q(target_id=obj.invoice_number)
                | models.Q(metadata__invoice_number=obj.invoice_number)
            )
            .select_related("actor")
            .order_by("-created_at")
            .first()
        )
        reversal_id = None
        reversal_num = None
        if obj.journal_entry_id:
            rev = getattr(obj.journal_entry, "reversal_entry", None)
            if rev:
                reversal_id = str(rev.id)
                reversal_num = rev.entry_number
        meta = (log.metadata if log and isinstance(log.metadata, dict) else {})
        return {
            "cancelled_by": (
                log.actor.full_name
                if log and log.actor
                else (obj.created_by.full_name if obj.created_by else "—")
            ),
            "cancelled_at": (
                log.created_at.strftime("%Y-%m-%d %H:%M")
                if log
                else obj.updated_at.strftime("%Y-%m-%d %H:%M")
            ),
            "reason": meta.get("reason") or obj.notes or "",
            "reversal_entry_id": reversal_id,
            "reversal_entry_number": reversal_num,
        }

    def get_returned_amount(self, obj):
        from decimal import Decimal
        total = obj.returns.aggregate(s=models.Sum("total_amount"))["s"]
        return str((total or Decimal("0.00")).quantize(Decimal("0.01")))

    def get_allowance_amount(self, obj):
        from decimal import Decimal
        from apps.contacts.models import AdjustmentVoucher
        total = AdjustmentVoucher.objects.filter(
            sales_invoice=obj,
            status=AdjustmentVoucher.Status.POSTED,
            voucher_kind=AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
        ).aggregate(s=models.Sum("amount"))["s"]
        return str((total or Decimal("0.00")).quantize(Decimal("0.01")))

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
            "due_date",
            "branch_id",
            "branch_name",
            "warehouse_id",
            "warehouse_name",
            "customer_name",
            "customer_phone",
            "customer_address",
            "customer_previous_balance",
            "customer_current_balance",
            "currency",
            "exchange_rate",
            "price_tier",
            "payment_mode",
            "cash_account_id",
            "cash_account_name",
            "is_pos",
            "subtotal",
            "discount_amount",
            "extra_charges_total",
            "extra_charges_json",
            "total_amount",
            "returned_amount",
            "allowance_amount",
            "paid_amount",
            "remaining_amount",
            "sales_rep_name",
            "commission_type",
            "commission_value",
            "commission_amount",
            "delivery_mode",
            "delivery_address",
            "delivery_phone",
            "discount_approval_status",
            "status",
            "notes",
            "internal_notes",
            "attachments_json",
            "quotation_id",
            "quotation_number",
            "journal_entry_id",
            "journal_entry_number",
            "inventory_document_number",
            "created_by_name",
            "created_at",
            "lines",
            "adjustment_vouchers",
            "linked_receipts",
            "cancellation_info",
        ]

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        if not self.context.get("can_view_prices", True):
            for field in ("subtotal", "discount_amount", "total_amount", "returned_amount", "allowance_amount", "paid_amount", "remaining_amount"):
                rep.pop(field, None)
        return rep


class SalesReturnLineOutputSerializer(serializers.ModelSerializer):
    product_code = serializers.CharField(source="product.code", read_only=True)
    product_name = serializers.CharField(source="product.name", read_only=True)
    uom_name = serializers.SerializerMethodField()

    def get_uom_name(self, obj):
        if obj.invoice_line_id and obj.invoice_line and obj.invoice_line.uom_name:
            return obj.invoice_line.uom_name
        return obj.product.base_unit.name if obj.product_id and obj.product.base_unit_id else ""

    class Meta:
        model = SalesReturnLine
        fields = ["id", "invoice_line_id", "product_id", "product_code", "product_name", "uom_name", "quantity", "unit_price", "line_total"]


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


def invoice_serializer_context(request, include_party_info: bool = False) -> dict:
    return {
        "can_view_prices": membership_has_permission(request.tenant_membership, "sales.view_prices"),
        "include_party_info": include_party_info,
        "membership": request.tenant_membership,
    }
