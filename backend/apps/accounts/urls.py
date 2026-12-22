from django.urls import path
from apps.accounts.views import (
    ChangeOwnPasswordView,
    CompanyUserDetailView,
    CompanyUsersView,
    CsrfTokenView,
    LanguagePreferenceView,
    LoginView,
    LogoutView,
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
    path("users/", CompanyUsersView.as_view(), name="company-users"),
    path("users/<uuid:membership_id>/", CompanyUserDetailView.as_view(), name="company-user-detail"),
]
