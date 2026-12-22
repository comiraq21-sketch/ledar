from datetime import date
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.audit.serializers import AuditLogSerializer
from apps.audit.services import AuditService
from apps.core.permissions import require_tenant_permission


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
