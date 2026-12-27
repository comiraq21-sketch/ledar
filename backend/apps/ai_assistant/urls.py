from django.urls import path
from apps.ai_assistant.views import (
    AIAlertsView,
    AIAnomaliesView,
    AIAskReportView,
    AIDraftDecisionView,
    AIInsightsView,
    AIOcrHistoryDeleteView,
    AIOcrHistoryView,
    AIOcrInvoiceView,
    AIOverviewView,
    AIPurchaseSuggestionsView,
    AISettingsView,
    AIStatusView,
)

urlpatterns = [
    path("status/", AIStatusView.as_view(), name="ai-status"),
    path("overview/", AIOverviewView.as_view(), name="ai-overview"),
    path("settings/", AISettingsView.as_view(), name="ai-settings"),
    path("ask/", AIAskReportView.as_view(), name="ai-ask"),
    path("ocr-invoice/", AIOcrInvoiceView.as_view(), name="ai-ocr-invoice"),
    path("ocr-history/", AIOcrHistoryView.as_view(), name="ai-ocr-history"),
    path("ocr-history/<uuid:entry_id>/", AIOcrHistoryDeleteView.as_view(), name="ai-ocr-history-delete"),
    path("draft-decision/", AIDraftDecisionView.as_view(), name="ai-draft-decision"),
    path("alerts/", AIAlertsView.as_view(), name="ai-alerts"),
    path("purchase-suggestions/", AIPurchaseSuggestionsView.as_view(), name="ai-purchase-suggestions"),
    path("anomalies/", AIAnomaliesView.as_view(), name="ai-anomalies"),
    path("insights/", AIInsightsView.as_view(), name="ai-insights"),
]
