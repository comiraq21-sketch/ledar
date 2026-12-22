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
            role=data["role"],
            branch_scope=data["branch_scope"],
            assigned_branch_id=data.get("assigned_branch_id"),
            preferred_language=data.get("preferred_language", "ar"),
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
            role=data.get("role"),
            branch_scope=data.get("branch_scope"),
            assigned_branch_id=data.get("assigned_branch_id"),
            is_active=data.get("is_active"),
            new_password=data.get("new_password"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(CompanyMembershipSerializer(membership).data)
