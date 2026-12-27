from datetime import date
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.ai_assistant.services import AIAssistantService
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError:
        return None


class AIStatusView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(
            AIAssistantService.get_status(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AIOverviewView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_overview(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AISettingsView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(
            AIAssistantService.get_settings_payload(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )

    def patch(self, request):
        res = AIAssistantService.update_ai_settings(
            company=request.tenant_company,
            membership=request.tenant_membership,
            payload=request.data or {},
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class AIAskReportView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def post(self, request):
        body = request.data or {}
        res = AIAssistantService.ask_report_assistant(
            company=request.tenant_company,
            membership=request.tenant_membership,
            question=body.get("question", ""),
            date_from=_parse_date(body.get("date_from")),
            date_to=_parse_date(body.get("date_to")),
            context=body.get("context") if isinstance(body.get("context"), dict) else None,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class AIOcrInvoiceView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        upload = request.FILES.get("image") or request.FILES.get("file")
        res = AIAssistantService.read_invoice_image_to_draft(
            company=request.tenant_company,
            membership=request.tenant_membership,
            upload=upload,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class AIOcrHistoryView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_ocr_history(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AIOcrHistoryDeleteView(APIView):
    permission_classes = [require_tenant_permission("ai.manage")]

    def delete(self, request, entry_id):
        return Response(
            AIAssistantService.delete_ocr_history_entry(
                company=request.tenant_company,
                membership=request.tenant_membership,
                entry_id=str(entry_id),
                actor=request.user,
                active_branch=request.tenant_branch,
                request=request,
            )
        )


class AIDraftDecisionView(APIView):
    permission_classes = [require_tenant_permission("ai.manage")]

    def post(self, request):
        body = request.data or {}
        res = AIAssistantService.approve_or_reject_draft(
            company=request.tenant_company,
            membership=request.tenant_membership,
            decision=body.get("decision", ""),
            source_kind=body.get("source_kind", "AI_DRAFT"),
            payload=body.get("payload") or {},
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res, status=status.HTTP_201_CREATED if res.get("status") == "DRAFT_CREATED" else status.HTTP_200_OK)


class AIAlertsView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_smart_alerts(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AIPurchaseSuggestionsView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_purchase_suggestions(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AIAnomaliesView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_anomalies(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )


class AIInsightsView(APIView):
    permission_classes = [require_tenant_permission("ai.view")]

    def get(self, request):
        return Response(
            AIAssistantService.get_insights(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )
