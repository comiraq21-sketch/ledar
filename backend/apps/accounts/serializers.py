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
    branch_id = serializers.UUIDField()


class LanguageUpdateSerializer(serializers.Serializer):
    language = serializers.ChoiceField(choices=User.Language.choices)


class CompanyMembershipSerializer(serializers.ModelSerializer):
    user_id = serializers.UUIDField(source="user.id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    full_name = serializers.CharField(source="user.full_name", read_only=True)
    preferred_language = serializers.CharField(source="user.preferred_language", read_only=True)
    assigned_branch_id = serializers.UUIDField(source="assigned_branch.id", read_only=True, allow_null=True)
    assigned_branch_name = serializers.CharField(source="assigned_branch.name", read_only=True, allow_null=True)
    is_customized = serializers.SerializerMethodField()

    def get_is_customized(self, obj):
        return obj.custom_permissions is not None

    class Meta:
        model = CompanyMembership
        fields = [
            "id",
            "user_id",
            "email",
            "full_name",
            "preferred_language",
            "role",
            "branch_scope",
            "assigned_branch_id",
            "assigned_branch_name",
            "is_customized",
            "is_active",
            "created_at",
        ]


class CreateCompanyUserSerializer(serializers.Serializer):
    email = serializers.EmailField()
    full_name = serializers.CharField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8, trim_whitespace=False)
    role = serializers.ChoiceField(choices=CompanyMembership.Role.choices)
    branch_scope = serializers.ChoiceField(choices=CompanyMembership.BranchScope.choices)
    assigned_branch_id = serializers.UUIDField(required=False, allow_null=True)
    preferred_language = serializers.ChoiceField(choices=User.Language.choices, default=User.Language.AR, required=False)


class UpdateCompanyMembershipSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=CompanyMembership.Role.choices, required=False)
    branch_scope = serializers.ChoiceField(choices=CompanyMembership.BranchScope.choices, required=False)
    assigned_branch_id = serializers.UUIDField(required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)
    new_password = serializers.CharField(min_length=10, max_length=128, required=False, allow_blank=False)
