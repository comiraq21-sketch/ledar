from rest_framework.response import Response
from rest_framework.views import APIView
from apps.audit.serializers import AuditLogSerializer
from apps.audit.services import AuditService
from apps.core.permissions import require_tenant_permission


class AuditLogListView(APIView):
    permission_classes = [require_tenant_permission("audit.view")]

    def get(self, request):
        logs = AuditService.list_for_company(company=request.tenant_company, limit=100)
        return Response(AuditLogSerializer(logs, many=True).data)
