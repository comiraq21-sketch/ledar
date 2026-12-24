from rest_framework import serializers
from apps.accounts.models import User
from apps.tenants.models import CompanyMembership


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    remember_me = serializers.BooleanField(default=False, required=False)


class SelectCompanySerializer(serializers.Serializer):
    company_id = serializers.UUIDField()


class SwitchBranchSerializer(serializers.Serializer):
    branch_id = serializers.CharField(max_length=64)


class LanguageUpdateSerializer(serializers.Serializer):
    language = serializers.ChoiceField(choices=User.Language.choices)


class CompanyMembershipSerializer(serializers.ModelSerializer):
    user_id = serializers.UUIDField(source="user.id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    full_name = serializers.CharField(source="user.full_name", read_only=True)
    preferred_language = serializers.CharField(source="user.preferred_language", read_only=True)
    assigned_branch_id = serializers.UUIDField(source="assigned_branch.id", read_only=True, allow_null=True)
    assigned_branch_name = serializers.CharField(source="assigned_branch.name", read_only=True, allow_null=True)
    custom_role_id = serializers.UUIDField(source="custom_role.id", read_only=True, allow_null=True)
    custom_role_name = serializers.SerializerMethodField()
    is_customized = serializers.SerializerMethodField()
    permissions_count = serializers.SerializerMethodField()

    def get_custom_role_name(self, obj):
        if obj.custom_role_id and obj.custom_role:
            return obj.custom_role.name
        from apps.core.permissions import SYSTEM_ROLE_DEFAULT_NAMES
        return SYSTEM_ROLE_DEFAULT_NAMES.get(obj.role, obj.role)

    def get_is_customized(self, obj):
        return obj.custom_permissions is not None

    def get_permissions_count(self, obj):
        from apps.core.permissions import DISPLAYABLE_PERMISSION_KEYS, get_effective_permissions
        return len(get_effective_permissions(obj) & DISPLAYABLE_PERMISSION_KEYS)

    class Meta:
        model = CompanyMembership
        fields = [
            "id",
            "user_id",
            "email",
            "full_name",
            "preferred_language",
            "role",
            "custom_role_id",
            "custom_role_name",
            "branch_scope",
            "assigned_branch_id",
            "assigned_branch_name",
            "is_customized",
            "permissions_count",
            "is_active",
            "created_at",
        ]


class CreateCompanyUserSerializer(serializers.Serializer):
    email = serializers.EmailField()
    full_name = serializers.CharField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8, trim_whitespace=False)
    role = serializers.ChoiceField(choices=CompanyMembership.Role.choices, required=False, default=CompanyMembership.Role.VIEWER)
    custom_role_id = serializers.UUIDField(required=False, allow_null=True)
    branch_scope = serializers.ChoiceField(choices=CompanyMembership.BranchScope.choices)
    assigned_branch_id = serializers.UUIDField(required=False, allow_null=True)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default=User.Language.AR, required=False)
    custom_permissions = serializers.ListField(child=serializers.CharField(), required=False, allow_null=True)
    allowed_branch_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    allowed_warehouse_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    allowed_cash_account_ids = serializers.ListField(child=serializers.UUIDField(), required=False)


class UpdateCompanyMembershipSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=150, required=False)
    role = serializers.ChoiceField(choices=CompanyMembership.Role.choices, required=False)
    custom_role_id = serializers.UUIDField(required=False, allow_null=True)
    branch_scope = serializers.ChoiceField(choices=CompanyMembership.BranchScope.choices, required=False)
    assigned_branch_id = serializers.UUIDField(required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)
    new_password = serializers.CharField(min_length=10, max_length=128, required=False, allow_blank=False)
    reset_to_role_permissions = serializers.BooleanField(required=False)
