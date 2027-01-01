from django.urls import path
from apps.accounting.views import (
    AccountDetailView,
    AccountListCreateView,
    DailyJournalView,
    EmployeePartyListView,
    JournalEntryDetailView,
    JournalEntryListCreateView,
    JournalEntryPostView,
    JournalEntryReverseView,
)

urlpatterns = [
    path("accounts/", AccountListCreateView.as_view(), name="accounting-accounts"),
    path("accounts/<uuid:account_id>/", AccountDetailView.as_view(), name="accounting-account-detail"),
    path("entries/", JournalEntryListCreateView.as_view(), name="accounting-entries"),
    path("entries/<uuid:entry_id>/", JournalEntryDetailView.as_view(), name="accounting-entry-detail"),
    path("entries/<uuid:entry_id>/post/", JournalEntryPostView.as_view(), name="accounting-entry-post"),
    path("entries/<uuid:entry_id>/reverse/", JournalEntryReverseView.as_view(), name="accounting-entry-reverse"),
    path("daily-journal/", DailyJournalView.as_view(), name="accounting-daily-journal"),
    path("employee-parties/", EmployeePartyListView.as_view(), name="accounting-employee-parties"),
]
