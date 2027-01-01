from django.urls import path
from apps.tenants.platform_views import (
    PlatformAuditListView,
    PlatformCompaniesListView,
    PlatformCompanyActivateView,
    PlatformCompanyDetailView,
    PlatformCompanyExtendView,
    PlatformCompanySuspendView,
    PlatformRequestRejectView,
    PlatformRequestsListView,
)

urlpatterns = [
    path("companies/", PlatformCompaniesListView.as_view(), name="platform-companies-list"),
    path("companies/<uuid:company_id>/", PlatformCompanyDetailView.as_view(), name="platform-company-detail"),
    path("companies/<uuid:company_id>/activate/", PlatformCompanyActivateView.as_view(), name="platform-company-activate"),
    path("companies/<uuid:company_id>/extend/", PlatformCompanyExtendView.as_view(), name="platform-company-extend"),
    path("companies/<uuid:company_id>/suspend/", PlatformCompanySuspendView.as_view(), name="platform-company-suspend"),
    path("requests/", PlatformRequestsListView.as_view(), name="platform-requests-list"),
    path("requests/<uuid:request_id>/reject/", PlatformRequestRejectView.as_view(), name="platform-request-reject"),
    path("audit/", PlatformAuditListView.as_view(), name="platform-audit-list"),
]
