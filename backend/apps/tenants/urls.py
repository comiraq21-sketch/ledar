from django.urls import path
from apps.tenants.platform_views import PublicContactRateView, PublicContactSubmitView, PublicLandingConfigView
from apps.tenants.views import (
    BackupDownloadView,
    BackupListCreateView,
    BackupRestoreView,
    BackupScheduleView,
    BranchDetailView,
    BranchListCreateView,
    CompanyLogoView,
    CompanyPrintTemplateValidateView,
    CompanySettingsView,
    ExchangeRateListCreateView,
    SubscriptionActivateView,
    SubscriptionOverviewView,
    SubscriptionRequestCreateView,
)

urlpatterns = [
    path("public/landing-config/", PublicLandingConfigView.as_view(), name="public-landing-config"),
    path("public/contact/", PublicContactSubmitView.as_view(), name="public-contact-submit"),
    path("public/contact/<uuid:message_id>/rate/", PublicContactRateView.as_view(), name="public-contact-rate"),
    path("company/", CompanySettingsView.as_view(), name="company-settings"),
    path("company/logo/", CompanyLogoView.as_view(), name="company-logo"),
    path("company/print-template/validate/", CompanyPrintTemplateValidateView.as_view(), name="company-print-template-validate"),
    path("exchange-rates/", ExchangeRateListCreateView.as_view(), name="exchange-rate-list"),
    path("branches/", BranchListCreateView.as_view(), name="branch-list"),
    path("branches/<uuid:branch_id>/", BranchDetailView.as_view(), name="branch-detail"),
    path("subscription/", SubscriptionOverviewView.as_view(), name="company-subscription"),
    path("subscription/request/", SubscriptionRequestCreateView.as_view(), name="company-subscription-request"),
    path("subscription/activate/", SubscriptionActivateView.as_view(), name="company-subscription-activate"),
    path("backups/", BackupListCreateView.as_view(), name="company-backups"),
    path("backups/schedule/", BackupScheduleView.as_view(), name="company-backups-schedule"),
    path("backups/<uuid:backup_id>/download/", BackupDownloadView.as_view(), name="company-backup-download"),
    path("backups/<uuid:backup_id>/restore/", BackupRestoreView.as_view(), name="company-backup-restore"),
]
