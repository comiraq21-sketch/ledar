from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission
from apps.tenants.serializers import (
    BranchCreateSerializer,
    BranchSerializer,
    BranchUpdateSerializer,
    CompanySerializer,
    CompanyUpdateSerializer,
    ExchangeRateCreateSerializer,
    ExchangeRateSerializer,
)
from apps.tenants.services import BranchService, CompanyService, ExchangeRateService


class CompanySettingsView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(CompanySerializer(request.tenant_company).data)

    def patch(self, request):
        serializer = CompanyUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        company = CompanyService.update_company(
            company=request.tenant_company,
            membership=request.tenant_membership,
            name=serializer.validated_data["name"],
            actor=request.user,
            branch=request.tenant_branch,
            request=request,
        )
        return Response(CompanySerializer(company).data)


class ExchangeRateListCreateView(APIView):
    permission_classes = [require_tenant_permission("exchange_rate.view")]

    def get(self, request):
        rates = ExchangeRateService.list_rates(company=request.tenant_company)
        return Response(ExchangeRateSerializer(rates, many=True).data)

    def post(self, request):
        serializer = ExchangeRateCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rate = ExchangeRateService.record_rate(
            company=request.tenant_company,
            membership=request.tenant_membership,
            rate_value=serializer.validated_data["rate"],
            effective_date=serializer.validated_data["effective_date"],
            actor=request.user,
            branch=request.tenant_branch,
            request=request,
        )
        return Response(ExchangeRateSerializer(rate).data, status=status.HTTP_201_CREATED)


class BranchListCreateView(APIView):
    permission_classes = [require_tenant_permission("branch.view")]

    def get(self, request):
        branches = BranchService.list_branches_for_membership(
            company=request.tenant_company,
            membership=request.tenant_membership,
        )
        return Response(BranchSerializer(branches, many=True).data)

    def post(self, request):
        serializer = BranchCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = BranchService.create_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            name=serializer.validated_data["name"],
            code=serializer.validated_data["code"],
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(BranchSerializer(branch).data, status=status.HTTP_201_CREATED)


class BranchDetailView(APIView):
    permission_classes = [require_tenant_permission("branch.view")]

    def get(self, request, branch_id):
        branch = BranchService.get_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=branch_id,
        )
        return Response(BranchSerializer(branch).data)

    def patch(self, request, branch_id):
        serializer = BranchUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = BranchService.update_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=branch_id,
            name=serializer.validated_data.get("name"),
            is_active=serializer.validated_data.get("is_active"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(BranchSerializer(branch).data)
