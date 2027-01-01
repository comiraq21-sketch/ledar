from django.urls import include, path
from apps.core.views import HealthCheckView, custom_404_view, custom_500_view

urlpatterns = [
    path("api/v1/health/", HealthCheckView.as_view(), name="health-check"),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/tenants/", include("apps.tenants.urls")),
    path("api/v1/audit/", include("apps.audit.urls")),
    path("api/v1/accounting/", include("apps.accounting.urls")),
    path("api/v1/inventory/", include("apps.inventory.urls")),
    path("api/v1/sales/", include("apps.sales.urls")),
    path("api/v1/purchases/", include("apps.purchases.urls")),
    path("api/v1/contacts/", include("apps.contacts.urls")),
    path("api/v1/treasury/", include("apps.treasury.urls")),
    path("api/v1/reports/", include("apps.reports.urls")),
    path("api/v1/ai/", include("apps.ai_assistant.urls")),
    path("api/v1/platform/", include("apps.tenants.platform_urls")),
]

handler404 = custom_404_view
handler500 = custom_500_view
