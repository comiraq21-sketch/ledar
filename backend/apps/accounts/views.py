from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.accounts.serializers import (
    CompanyMembershipSerializer,
    CreateCompanyUserSerializer,
    LanguageUpdateSerializer,
    LoginSerializer,
    SelectCompanySerializer,
    SwitchBranchSerializer,
    UpdateCompanyMembershipSerializer,
)
from apps.accounts.role_service import RoleService
from apps.accounts.services import AuthService, UserManagementService
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission


@method_decorator(ensure_csrf_cookie, name="dispatch")
class CsrfTokenView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"csrfToken": get_token(request)})


@method_decorator(ensure_csrf_cookie, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = AuthService.login_user(
            request=request,
            email=serializer.validated_data["email"],
            password=serializer.validated_data["password"],
            remember_me=serializer.validated_data.get("remember_me", False),
        )
        return Response(payload, status=status.HTTP_200_OK)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class TrialRegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        body = request.data or {}
        payload = AuthService.register_trial_company(
            request=request,
            company_name=body.get("company_name", ""),
            full_name=body.get("full_name", ""),
            email=body.get("email", ""),
            password=body.get("password", ""),
            phone=body.get("phone", ""),
            branch_name=body.get("branch_name", "الفرع الرئيسي"),
        )
        return Response(payload, status=status.HTTP_201_CREATED)


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        AuthService.logout_user(request=request)
        return Response({"authenticated": False}, status=status.HTTP_200_OK)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class SessionContextView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        if not request.user or not request.user.is_authenticated:
            return Response({"authenticated": False}, status=status.HTTP_200_OK)
        return Response(AuthService.build_session_payload(request), status=status.HTTP_200_OK)


class SelectCompanyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = SelectCompanySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = AuthService.select_company(
            request=request,
            user=request.user,
            company_id=serializer.validated_data["company_id"],
        )
        return Response(payload, status=status.HTTP_200_OK)


class SwitchBranchView(APIView):
    permission_classes = [HasActiveTenantContext]

    def post(self, request):
        serializer = SwitchBranchSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = AuthService.switch_branch(
            request=request,
            user=request.user,
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=serializer.validated_data["branch_id"],
        )
        return Response(payload, status=status.HTTP_200_OK)


class LanguagePreferenceView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request):
        serializer = LanguageUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = AuthService.update_language(
            user=request.user,
            language=serializer.validated_data["language"],
        )
        return Response({"preferred_language": user.preferred_language}, status=status.HTTP_200_OK)


class CompanyUsersView(APIView):
    permission_classes = [require_tenant_permission("user.view")]

    def get(self, request):
        memberships = UserManagementService.list_company_memberships(
            company=request.tenant_company,
            membership=request.tenant_membership,
        )
        return Response(CompanyMembershipSerializer(memberships, many=True).data)

    def post(self, request):
        serializer = CreateCompanyUserSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        membership = UserManagementService.create_company_user(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            email=data["email"],
            full_name=data["full_name"],
            password=data["password"],
            role=data.get("role", "VIEWER"),
            custom_role_id=data.get("custom_role_id"),
            branch_scope=data["branch_scope"],
            assigned_branch_id=data.get("assigned_branch_id"),
            preferred_language=data.get("preferred_language", "ar"),
            custom_permissions=data.get("custom_permissions"),
            allowed_branch_ids=data.get("allowed_branch_ids"),
            allowed_warehouse_ids=data.get("allowed_warehouse_ids"),
            allowed_cash_account_ids=data.get("allowed_cash_account_ids"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(CompanyMembershipSerializer(membership).data, status=status.HTTP_201_CREATED)


class CompanyUserDetailView(APIView):
    permission_classes = [require_tenant_permission("user.manage")]

    def patch(self, request, membership_id):
        serializer = UpdateCompanyMembershipSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        membership = UserManagementService.update_company_membership(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            membership_id=membership_id,
            full_name=data.get("full_name"),
            role=data.get("role"),
            custom_role_id=data.get("custom_role_id"),
            branch_scope=data.get("branch_scope"),
            assigned_branch_id=data.get("assigned_branch_id"),
            is_active=data.get("is_active"),
            new_password=data.get("new_password"),
            reset_to_role_permissions=bool(data.get("reset_to_role_permissions", False)),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(CompanyMembershipSerializer(membership).data)


class ChangeOwnPasswordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from django.contrib.auth import update_session_auth_hash
        from apps.audit.models import AuditLog
        from apps.audit.services import AuditService
        from apps.core.exceptions import ValidationServiceError

        body = request.data or {}
        current_pw = body.get("current_password") or ""
        new_pw = body.get("new_password") or ""
        if not request.user.check_password(current_pw):
            raise ValidationServiceError(code="INVALID_CURRENT_PASSWORD", message="Current password is incorrect.")
        if len(new_pw) < 10:
            raise ValidationServiceError(code="PASSWORD_TOO_SHORT", message="New password must be at least 10 characters.")
        request.user.set_password(new_pw)
        request.user.save(update_fields=["password", "updated_at"])
        update_session_auth_hash(request, request.user)
        AuditService.log(
            action=AuditLog.Action.USER_PASSWORD_RESET,
            actor=request.user,
            company=getattr(request, "tenant_company", None),
            branch=getattr(request, "tenant_branch", None),
            target_type="User",
            target_id=request.user.id,
            metadata={"self_change": True},
            request=request,
        )
        return Response({"status": "PASSWORD_CHANGED"})


class PermissionsCatalogView(APIView):
    permission_classes = [require_tenant_permission("user.view")]

    def get(self, request):
        data = UserManagementService.get_permissions_catalog(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
        )
        return Response(data)


class CompanyUserPermissionsView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [require_tenant_permission("user.view")()]
        return [require_tenant_permission("user.manage")()]

    def get(self, request, membership_id):
        data = UserManagementService.get_membership_permissions(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            membership_id=membership_id,
        )
        return Response(data)

    def put(self, request, membership_id):
        body = request.data or {}
        data = UserManagementService.update_membership_permissions(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            membership_id=membership_id,
            permissions=body.get("permissions"),
            allowed_branch_ids=body.get("allowed_branch_ids"),
            allowed_warehouse_ids=body.get("allowed_warehouse_ids"),
            allowed_cash_account_ids=body.get("allowed_cash_account_ids"),
            template_role=body.get("template_role"),
            reset_to_role=bool(body.get("reset_to_role", False)),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(data)


class CompanyRolesView(APIView):
    def get_permissions(self):
        if self.request.method == "GET":
            return [require_tenant_permission("user.view")()]
        return [require_tenant_permission("user.manage")()]

    def get(self, request):
        return Response(
            RoleService.list_roles(
                company=request.tenant_company,
                actor_membership=request.tenant_membership,
            )
        )

    def post(self, request):
        body = request.data or {}
        role = RoleService.create_role(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            name=body.get("name", ""),
            permissions=body.get("permissions"),
            copy_from_role_id=body.get("copy_from_role_id"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(role, status=status.HTTP_201_CREATED)


class CompanyRoleDetailView(APIView):
    permission_classes = [require_tenant_permission("user.manage")]

    def patch(self, request, role_id):
        body = request.data or {}
        role = RoleService.update_role(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            role_id=role_id,
            name=body.get("name"),
            permissions=body.get("permissions"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(role)

    def delete(self, request, role_id):
        res = RoleService.delete_role(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            role_id=role_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class CompanyRoleDuplicateView(APIView):
    permission_classes = [require_tenant_permission("user.manage")]

    def post(self, request, role_id):
        body = request.data or {}
        role = RoleService.create_role(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            name=body.get("name", ""),
            copy_from_role_id=role_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(role, status=status.HTTP_201_CREATED)


class CopyUserPermissionsView(APIView):
    permission_classes = [require_tenant_permission("user.manage")]

    def post(self, request, membership_id):
        source_id = (request.data or {}).get("source_membership_id")
        data = UserManagementService.copy_membership_permissions(
            company=request.tenant_company,
            actor_membership=request.tenant_membership,
            membership_id=membership_id,
            source_membership_id=source_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(data)
