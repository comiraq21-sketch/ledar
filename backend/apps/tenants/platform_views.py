from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.permissions import IsPlatformOwner
from apps.tenants.platform_service import PlatformSubscriptionService


class PublicLandingConfigView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_public_landing_config())


class PlatformDashboardView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_dashboard())


class PlatformCompaniesListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        res = PlatformSubscriptionService.list_companies(
            search=request.query_params.get("search", ""),
            status_filter=request.query_params.get("status", ""),
            plan_filter=request.query_params.get("plan", ""),
            expiry_filter=request.query_params.get("expiry", ""),
        )
        return Response(res)


class PlatformCompanyDetailView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request, company_id):
        return Response(PlatformSubscriptionService.get_company_detail(company_id=company_id))


class PlatformCompanyActivateView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, company_id):
        body = request.data or {}
        res = PlatformSubscriptionService.activate_company(
            company_id=company_id,
            plan_code=body.get("plan_code", ""),
            billing_cycle=body.get("billing_cycle", "MONTHLY"),
            duration_months=body.get("duration_months"),
            amount_received=body.get("amount_received", 0),
            currency=body.get("currency", "IQD"),
            payment_method=body.get("payment_method", "CASH"),
            note=body.get("note", ""),
            request_id=body.get("request_id"),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformCompanyExtendView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, company_id):
        body = request.data or {}
        res = PlatformSubscriptionService.extend_company(
            company_id=company_id,
            days=body.get("days", 0),
            note=body.get("note", ""),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformCompanySuspendView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, company_id):
        body = request.data or {}
        res = PlatformSubscriptionService.suspend_or_reactivate(
            company_id=company_id,
            action=body.get("action", ""),
            note=body.get("note", ""),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformRequestsListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(
            PlatformSubscriptionService.list_requests(
                status_filter=request.query_params.get("status", "")
            )
        )


class PlatformRequestRejectView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, request_id):
        body = request.data or {}
        res = PlatformSubscriptionService.reject_request(
            request_id=request_id,
            admin_note=body.get("admin_note", ""),
            actor=request.user,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformAuditListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(
            {"entries": PlatformSubscriptionService.list_audit_entries(limit=150)}
        )


class PlatformPlansListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response({"plans": PlatformSubscriptionService.list_plans()})


class PlatformPlanDetailView(APIView):
    permission_classes = [IsPlatformOwner]

    def patch(self, request, plan_code):
        updated = PlatformSubscriptionService.update_plan(
            plan_code=plan_code,
            payload=request.data or {},
            actor=request.user,
        )
        return Response(updated, status=status.HTTP_200_OK)


class PlatformSettingsView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_settings())

    def patch(self, request):
        return Response(
            PlatformSubscriptionService.update_settings(
                payload=request.data or {},
                actor=request.user,
            )
        )


class PlatformAdminsListCreateView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response({"admins": PlatformSubscriptionService.list_platform_admins()})

    def post(self, request):
        body = request.data or {}
        res = PlatformSubscriptionService.create_platform_admin(
            email=body.get("email", ""),
            full_name=body.get("full_name", ""),
            password=body.get("password", ""),
            actor=request.user,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class PlatformAdminDetailView(APIView):
    permission_classes = [IsPlatformOwner]

    def patch(self, request, user_id):
        body = request.data or {}
        res = PlatformSubscriptionService.update_platform_admin(
            user_id=user_id,
            is_active=body.get("is_active"),
            full_name=body.get("full_name"),
            actor=request.user,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformReportsView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_reports())
