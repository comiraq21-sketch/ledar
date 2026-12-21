from django.urls import path
from apps.contacts.views import (
    ContactDetailView,
    ContactListCreateView,
    ContactOpeningBalanceView,
    ContactStatementView,
    DebtsOverviewView,
)

urlpatterns = [
    path("", ContactListCreateView.as_view(), name="contacts-list-create"),
    path("debts/", DebtsOverviewView.as_view(), name="contacts-debts"),
    path("<uuid:contact_id>/", ContactDetailView.as_view(), name="contacts-detail"),
    path("<uuid:contact_id>/statement/", ContactStatementView.as_view(), name="contacts-statement"),
    path("<uuid:contact_id>/opening-balance/", ContactOpeningBalanceView.as_view(), name="contacts-opening-balance"),
]
