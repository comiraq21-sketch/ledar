from django.urls import path
from apps.ai_assistant.views import (
    AIAlertsView,
    AIAnomaliesView,
    AIAskReportView,
    AIDraftDecisionView,
    AIOcrInvoiceView,
    AIPurchaseSuggestionsView,
    AIStatusView,
)

urlpatterns = [
    path("status/", AIStatusView.as_view(), name="ai-status"),
    path("ask/", AIAskReportView.as_view(), name="ai-ask"),
    path("ocr-invoice/", AIOcrInvoiceView.as_view(), name="ai-ocr-invoice"),
    path("draft-decision/", AIDraftDecisionView.as_view(), name="ai-draft-decision"),
    path("alerts/", AIAlertsView.as_view(), name="ai-alerts"),
    path("purchase-suggestions/", AIPurchaseSuggestionsView.as_view(), name="ai-purchase-suggestions"),
    path("anomalies/", AIAnomaliesView.as_view(), name="ai-anomalies"),
]
