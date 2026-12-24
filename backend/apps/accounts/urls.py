from django.urls import path
from apps.accounts.views import (
    ChangeOwnPasswordView,
    CompanyUserDetailView,
    CompanyUserPermissionsView,
    CompanyUsersView,
    CopyUserPermissionsView,
    CsrfTokenView,
    LanguagePreferenceView,
    LoginView,
    LogoutView,
    PermissionsCatalogView,
    SelectCompanyView,
    SessionContextView,
    SwitchBranchView,
)

urlpatterns = [
    path("csrf/", CsrfTokenView.as_view(), name="auth-csrf"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("session/", SessionContextView.as_view(), name="auth-session"),
    path("select-company/", SelectCompanyView.as_view(), name="auth-select-company"),
    path("switch-branch/", SwitchBranchView.as_view(), name="auth-switch-branch"),
    path("language/", LanguagePreferenceView.as_view(), name="auth-language"),
    path("change-password/", ChangeOwnPasswordView.as_view(), name="auth-change-password"),
    path("permissions/catalog/", PermissionsCatalogView.as_view(), name="permissions-catalog"),
    path("users/", CompanyUsersView.as_view(), name="company-users"),
    path("users/<uuid:membership_id>/", CompanyUserDetailView.as_view(), name="company-user-detail"),
    path("users/<uuid:membership_id>/permissions/", CompanyUserPermissionsView.as_view(), name="company-user-permissions"),
    path("users/<uuid:membership_id>/permissions/copy-from/", CopyUserPermissionsView.as_view(), name="company-user-permissions-copy"),
]
