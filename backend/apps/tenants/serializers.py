from rest_framework import serializers
from apps.tenants.models import Branch, Company, ExchangeRate


class BranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ["id", "name", "code", "is_active", "created_at"]


class BranchCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    code = serializers.CharField(max_length=50)


class BranchUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150, required=False)
    is_active = serializers.BooleanField(required=False)


class ExchangeRateSerializer(serializers.ModelSerializer):
    created_by_email = serializers.SerializerMethodField()

    class Meta:
        model = ExchangeRate
        fields = [
            "id",
            "from_currency",
            "to_currency",
            "rate",
            "effective_date",
            "created_by_email",
            "created_at",
        ]

    def get_created_by_email(self, obj):
        return obj.created_by.email if obj.created_by else None


class ExchangeRateCreateSerializer(serializers.Serializer):
    # Accept string only (or Decimal) to forbid IEEE-754 float precision issues
    rate = serializers.CharField(max_length=32)
    effective_date = serializers.DateField()

    def to_internal_value(self, data):
        raw_rate = data.get("rate") if isinstance(data, dict) else None
        if isinstance(raw_rate, float):
            raise serializers.ValidationError({"rate": ["Float values are forbidden; provide a decimal string."]})
        return super().to_internal_value(data)


class CompanySerializer(serializers.ModelSerializer):
    latest_exchange_rate = serializers.SerializerMethodField()
    logo_url = serializers.SerializerMethodField()
    logo_data_url = serializers.SerializerMethodField()

    class Meta:
        model = Company
        fields = [
            "id",
            "name",
            "code",
            "phone",
            "address",
            "tax_number",
            "default_language",
            "invoice_footer_note",
            "print_template",
            "print_settings",
            "logo_url",
            "logo_data_url",
            "auto_backup_enabled",
            "auto_backup_frequency",
            "base_currency",
            "secondary_currency",
            "is_active",
            "latest_exchange_rate",
        ]

    def get_logo_url(self, obj):
        return obj.logo_url

    def get_logo_data_url(self, obj):
        return obj.logo_data_url

    def get_latest_exchange_rate(self, obj):
        rate = (
            ExchangeRate.objects.for_company(obj)
            .order_by("-effective_date", "-created_at")
            .first()
        )
        return ExchangeRateSerializer(rate).data if rate else None


class CompanyUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200, required=False)
    phone = serializers.CharField(max_length=50, required=False, allow_blank=True)
    address = serializers.CharField(required=False, allow_blank=True)
    tax_number = serializers.CharField(max_length=80, required=False, allow_blank=True)
    default_language = serializers.ChoiceField(choices=["ar", "en", "ckb"], required=False)
    invoice_footer_note = serializers.CharField(required=False, allow_blank=True)
    print_template = serializers.ChoiceField(choices=["A4", "THERMAL_80"], required=False)
    print_settings = serializers.JSONField(required=False)
