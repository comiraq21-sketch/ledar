from decimal import Decimal
from rest_framework import serializers
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.tenants.models import Currency


class AccountCreateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=32)
    name = serializers.CharField(max_length=200)
    parent_id = serializers.UUIDField(required=False, allow_null=True)
    account_type = serializers.ChoiceField(choices=Account.AccountType.choices)
    normal_balance = serializers.ChoiceField(choices=Account.NormalBalance.choices)
    is_postable = serializers.BooleanField(default=True, required=False)


class AccountUpdateSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=32, required=False)
    name = serializers.CharField(max_length=200, required=False)
    account_type = serializers.ChoiceField(choices=Account.AccountType.choices, required=False)
    is_active = serializers.BooleanField(required=False)


class JournalLineInputSerializer(serializers.Serializer):
    account_id = serializers.UUIDField()
    party_type = serializers.ChoiceField(
        choices=JournalLine.PartyType.choices,
        default=JournalLine.PartyType.NONE,
        required=False,
    )
    party_name = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    movement_type = serializers.ChoiceField(
        choices=JournalLine.MovementType.choices,
        default=JournalLine.MovementType.GENERAL,
        required=False,
    )
    debit = serializers.CharField(max_length=32, required=False, default="0")
    credit = serializers.CharField(max_length=32, required=False, default="0")
    description = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")

    def to_internal_value(self, data):
        if isinstance(data, dict):
            for field in ("debit", "credit"):
                if isinstance(data.get(field), float):
                    raise serializers.ValidationError({field: ["Float values are forbidden; send a decimal string."]})
        return super().to_internal_value(data)


class JournalEntryCreateSerializer(serializers.Serializer):
    entry_date = serializers.DateField()
    branch_id = serializers.UUIDField(required=False, allow_null=True)
    currency = serializers.ChoiceField(choices=Currency.choices, default=Currency.IQD)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    entry_type = serializers.ChoiceField(choices=JournalEntry.EntryType.choices, default=JournalEntry.EntryType.MANUAL)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    source_module = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    source_reference = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")
    auto_post = serializers.BooleanField(default=False, required=False)
    lines = JournalLineInputSerializer(many=True)

    def to_internal_value(self, data):
        if isinstance(data, dict) and isinstance(data.get("exchange_rate"), float):
            raise serializers.ValidationError({"exchange_rate": ["Float values are forbidden; send a decimal string."]})
        return super().to_internal_value(data)


class JournalEntryUpdateSerializer(serializers.Serializer):
    entry_date = serializers.DateField(required=False)
    currency = serializers.ChoiceField(choices=Currency.choices, required=False)
    exchange_rate = serializers.CharField(max_length=32, required=False, allow_blank=True, allow_null=True)
    entry_type = serializers.ChoiceField(choices=JournalEntry.EntryType.choices, required=False)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)
    lines = JournalLineInputSerializer(many=True, required=False)

    def to_internal_value(self, data):
        if isinstance(data, dict) and isinstance(data.get("exchange_rate"), float):
            raise serializers.ValidationError({"exchange_rate": ["Float values are forbidden; send a decimal string."]})
        return super().to_internal_value(data)


class JournalEntryReverseSerializer(serializers.Serializer):
    reversal_date = serializers.DateField(required=False)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)


class JournalLineOutputSerializer(serializers.ModelSerializer):
    account_id = serializers.UUIDField(source="account.id", read_only=True)
    account_code = serializers.CharField(source="account.code", read_only=True)
    account_name = serializers.CharField(source="account.name", read_only=True)
    account_type = serializers.CharField(source="account.account_type", read_only=True)

    class Meta:
        model = JournalLine
        fields = [
            "id",
            "line_order",
            "account_id",
            "account_code",
            "account_name",
            "account_type",
            "party_type",
            "party_name",
            "movement_type",
            "debit",
            "credit",
            "debit_iqd",
            "credit_iqd",
            "description",
        ]


class JournalEntryOutputSerializer(serializers.ModelSerializer):
    branch_id = serializers.UUIDField(source="branch.id", read_only=True)
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    created_by_email = serializers.EmailField(source="created_by.email", read_only=True)
    posted_by_name = serializers.SerializerMethodField()
    reversed_entry_id = serializers.UUIDField(source="reversed_entry.id", read_only=True, allow_null=True)
    reversed_entry_number = serializers.CharField(source="reversed_entry.entry_number", read_only=True, allow_null=True)
    reversal_entry_id = serializers.SerializerMethodField()
    reversal_entry_number = serializers.SerializerMethodField()
    total_debit = serializers.SerializerMethodField()
    total_credit = serializers.SerializerMethodField()
    total_debit_iqd = serializers.SerializerMethodField()
    total_credit_iqd = serializers.SerializerMethodField()
    lines = JournalLineOutputSerializer(many=True, read_only=True)

    class Meta:
        model = JournalEntry
        fields = [
            "id",
            "entry_number",
            "entry_date",
            "branch_id",
            "branch_name",
            "currency",
            "exchange_rate",
            "entry_type",
            "description",
            "status",
            "source_module",
            "source_reference",
            "reversed_entry_id",
            "reversed_entry_number",
            "reversal_entry_id",
            "reversal_entry_number",
            "created_by_name",
            "created_by_email",
            "posted_by_name",
            "posted_at",
            "created_at",
            "total_debit",
            "total_credit",
            "total_debit_iqd",
            "total_credit_iqd",
            "lines",
        ]

    def get_posted_by_name(self, obj):
        return obj.posted_by.full_name if obj.posted_by else None

    def get_reversal_entry_id(self, obj):
        rev = getattr(obj, "reversal_entry", None)
        return str(rev.id) if rev else None

    def get_reversal_entry_number(self, obj):
        rev = getattr(obj, "reversal_entry", None)
        return rev.entry_number if rev else None

    def get_total_debit(self, obj):
        return str(sum((l.debit for l in obj.lines.all()), Decimal("0.00")))

    def get_total_credit(self, obj):
        return str(sum((l.credit for l in obj.lines.all()), Decimal("0.00")))

    def get_total_debit_iqd(self, obj):
        return str(sum((l.debit_iqd for l in obj.lines.all()), Decimal("0.00")))

    def get_total_credit_iqd(self, obj):
        return str(sum((l.credit_iqd for l in obj.lines.all()), Decimal("0.00")))
