from django.urls import path
from apps.tenants.views import (
    BranchDetailView,
    BranchListCreateView,
    CompanySettingsView,
    ExchangeRateListCreateView,
)

urlpatterns = [
    path("company/", CompanySettingsView.as_view(), name="company-settings"),
    path("exchange-rates/", ExchangeRateListCreateView.as_view(), name="exchange-rate-list"),
    path("branches/", BranchListCreateView.as_view(), name="branch-list"),
    path("branches/<uuid:branch_id>/", BranchDetailView.as_view(), name="branch-detail"),
]
