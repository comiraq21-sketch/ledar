from datetime import date
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.permissions import IsPlatformOwner
from apps.tenants.platform_service import PlatformSubscriptionService


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError:
        return None


class PublicLandingConfigView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_public_landing_config())


class PublicContactSubmitView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        body = request.data or {}
        res = PlatformSubscriptionService.create_public_contact_message(
            name=body.get("name", ""),
            company_name=body.get("company_name", ""),
            email=body.get("email", ""),
            phone=body.get("phone", ""),
            subject=body.get("subject", ""),
            message=body.get("message", ""),
            http_request=request,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class PublicContactRateView(APIView):
    permission_classes = [AllowAny]

    def post(self, request, message_id):
        body = request.data or {}
        res = PlatformSubscriptionService.submit_public_contact_rating(
            message_id=message_id,
            rating=body.get("rating", 5),
            comment=body.get("comment", ""),
        )
        return Response(res, status=status.HTTP_200_OK)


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


class PlatformCustomerCreateView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request):
        body = request.data or {}
        res = PlatformSubscriptionService.create_customer(
            company_name=body.get("company_name", ""),
            owner_name=body.get("owner_name", ""),
            email=body.get("email", ""),
            password=body.get("password", ""),
            phone=body.get("phone", ""),
            plan_code=body.get("plan_code", "PRO"),
            billing_cycle=body.get("billing_cycle", "MONTHLY"),
            duration_months=int(body.get("duration_months") or 1),
            amount_received=body.get("amount_received", 0),
            currency=body.get("currency", "IQD"),
            payment_method=body.get("payment_method", "CASH"),
            note=body.get("note", ""),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class PlatformCompanyDetailView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request, company_id):
        return Response(PlatformSubscriptionService.get_company_detail(company_id=company_id))

    def patch(self, request, company_id):
        body = request.data or {}
        res = PlatformSubscriptionService.update_customer(
            company_id=company_id,
            company_name=body.get("company_name"),
            owner_name=body.get("owner_name"),
            phone=body.get("phone"),
            owner_email=body.get("owner_email"),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)

    def delete(self, request, company_id):
        body = request.data or {}
        confirm_code = body.get("confirm_code") or request.query_params.get("confirm_code", "")
        res = PlatformSubscriptionService.delete_customer(
            company_id=company_id,
            confirm_code=confirm_code,
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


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


class PlatformCompanyRestoreView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, company_id):
        res = PlatformSubscriptionService.restore_customer(
            company_id=company_id,
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformContactsListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(
            PlatformSubscriptionService.list_contact_messages(
                status_filter=request.query_params.get("status", "")
            )
        )


class PlatformContactHandleView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, message_id):
        body = request.data or {}
        res = PlatformSubscriptionService.handle_contact_message(
            message_id=message_id,
            action=body.get("action", "RESOLVE"),
            admin_note=body.get("admin_note", ""),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformContactReplyView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, message_id):
        body = request.data or {}
        res = PlatformSubscriptionService.reply_contact_message(
            message_id=message_id,
            channel=body.get("channel", "EMAIL"),
            reply_subject=body.get("reply_subject", ""),
            reply_body=body.get("reply_body", ""),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformContactFinishView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, message_id):
        body = request.data or {}
        res = PlatformSubscriptionService.finish_contact_message(
            message_id=message_id,
            base_url=body.get("base_url", ""),
            send_email=bool(body.get("send_email", True)),
            confirm_sent=bool(body.get("confirm_sent", True)),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformSmtpTestView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request):
        body = request.data or {}
        res = PlatformSubscriptionService.test_smtp_email(
            to_email=body.get("to_email", ""),
            actor=request.user,
            smtp_override=body.get("smtp_settings"),
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformContactDeleteView(APIView):
    permission_classes = [IsPlatformOwner]

    def delete(self, request, message_id):
        PlatformSubscriptionService.delete_contact_message(message_id=message_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlatformNotificationsListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(PlatformSubscriptionService.list_notifications())


class PlatformNotificationReadView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request, notification_id):
        return Response(PlatformSubscriptionService.mark_notification_read(notification_id=notification_id))


class PlatformNotificationsReadAllView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request):
        count = PlatformSubscriptionService.mark_all_notifications_read()
        return Response({"marked_read": count}, status=status.HTTP_200_OK)


class PlatformNotificationsClearView(APIView):
    permission_classes = [IsPlatformOwner]

    def delete(self, request):
        count = PlatformSubscriptionService.clear_all_notifications()
        return Response({"cleared": count}, status=status.HTTP_200_OK)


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
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformRequestDeleteView(APIView):
    permission_classes = [IsPlatformOwner]

    def delete(self, request, request_id):
        PlatformSubscriptionService.delete_request(request_id=request_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlatformRequestsArchiveFinishedView(APIView):
    permission_classes = [IsPlatformOwner]

    def post(self, request):
        deleted = PlatformSubscriptionService.archive_finished_requests()
        return Response({"archived_count": deleted}, status=status.HTTP_200_OK)


class PlatformAuditListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(
            {
                "entries": PlatformSubscriptionService.list_audit_entries(
                    search=request.query_params.get("search", ""),
                    action_filter=request.query_params.get("action", ""),
                    limit=200,
                )
            }
        )


class PlatformPlansListView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response({"plans": PlatformSubscriptionService.list_plans(include_inactive=True)})

    def post(self, request):
        created = PlatformSubscriptionService.create_plan(
            payload=request.data or {},
            actor=request.user,
            http_request=request,
        )
        return Response(created, status=status.HTTP_201_CREATED)


class PlatformPlanDetailView(APIView):
    permission_classes = [IsPlatformOwner]

    def patch(self, request, plan_code):
        updated = PlatformSubscriptionService.update_plan(
            plan_code=plan_code,
            payload=request.data or {},
            actor=request.user,
            http_request=request,
        )
        return Response(updated, status=status.HTTP_200_OK)

    def delete(self, request, plan_code):
        res = PlatformSubscriptionService.delete_plan(
            plan_code=plan_code,
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformSettingsView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(PlatformSubscriptionService.get_settings())

    def patch(self, request):
        return Response(
            PlatformSubscriptionService.update_settings(
                payload=request.data or {},
                actor=request.user,
                http_request=request,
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
            platform_role=body.get("platform_role", "SUPER_OWNER"),
            actor=request.user,
            http_request=request,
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
            platform_role=body.get("platform_role"),
            new_password=body.get("new_password"),
            actor=request.user,
            http_request=request,
        )
        return Response(res, status=status.HTTP_200_OK)

    def delete(self, request, user_id):
        res = PlatformSubscriptionService.delete_platform_admin(
            user_id=user_id,
            actor=request.user,
        )
        return Response(res, status=status.HTTP_200_OK)


class PlatformReportsView(APIView):
    permission_classes = [IsPlatformOwner]

    def get(self, request):
        return Response(
            PlatformSubscriptionService.get_reports(
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
            )
        )
