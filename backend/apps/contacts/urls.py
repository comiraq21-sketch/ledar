from django.urls import path
from apps.contacts.views import (
    ContactDetailView,
    ContactImportBatchListView,
    ContactImportBatchRollbackView,
    ContactImportCommitView,
    ContactImportPreviewView,
    ContactImportTemplateView,
    ContactListCreateView,
    ContactOpeningBalanceView,
    ContactStatementView,
    DebtsOverviewView,
)

urlpatterns = [
    path("", ContactListCreateView.as_view(), name="contacts-list-create"),
    path("debts/", DebtsOverviewView.as_view(), name="contacts-debts"),
    path("import/template/", ContactImportTemplateView.as_view(), name="contacts-import-template"),
    path("import/preview/", ContactImportPreviewView.as_view(), name="contacts-import-preview"),
    path("import/commit/", ContactImportCommitView.as_view(), name="contacts-import-commit"),
    path("import/batches/", ContactImportBatchListView.as_view(), name="contacts-import-batches"),
    path("import/batches/<uuid:batch_id>/rollback/", ContactImportBatchRollbackView.as_view(), name="contacts-import-rollback"),
    path("<uuid:contact_id>/", ContactDetailView.as_view(), name="contacts-detail"),
    path("<uuid:contact_id>/statement/", ContactStatementView.as_view(), name="contacts-statement"),
    path("<uuid:contact_id>/opening-balance/", ContactOpeningBalanceView.as_view(), name="contacts-opening-balance"),
]
