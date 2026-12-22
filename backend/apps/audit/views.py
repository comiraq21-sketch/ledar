from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.audit.notifications import NotificationService
from apps.audit.serializers import AuditLogSerializer
from apps.audit.services import AuditService
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission


def _parse_date(raw: str | None):
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError:
        return None


class AuditLogListView(APIView):
    permission_classes = [require_tenant_permission("audit.view")]

    def get(self, request):
        logs = AuditService.list_for_company(
            company=request.tenant_company,
            limit=int(request.query_params.get("limit") or 200),
            search=request.query_params.get("search"),
            action=request.query_params.get("action"),
            date_from=_parse_date(request.query_params.get("date_from")),
            date_to=_parse_date(request.query_params.get("date_to")),
        )
        return Response(AuditLogSerializer(logs, many=True).data)


class NotificationListView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(
            NotificationService.list_for_user(
                company=request.tenant_company,
                membership=request.tenant_membership,
                user=request.user,
            )
        )


class NotificationMarkReadView(APIView):
    permission_classes = [HasActiveTenantContext]

    def post(self, request, notification_id):
        return Response(
            NotificationService.mark_read(
                company=request.tenant_company,
                membership=request.tenant_membership,
                user=request.user,
                notification_id=notification_id,
            )
        )


class NotificationMarkAllReadView(APIView):
    permission_classes = [HasActiveTenantContext]

    def post(self, request):
        return Response(
            NotificationService.mark_all_read(
                company=request.tenant_company,
                membership=request.tenant_membership,
                user=request.user,
            )
        )


class NotificationDeleteView(APIView):
    permission_classes = [HasActiveTenantContext]

    def delete(self, request, notification_id):
        NotificationService.dismiss(
            company=request.tenant_company,
            membership=request.tenant_membership,
            user=request.user,
            notification_id=notification_id,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)
