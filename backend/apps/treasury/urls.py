from django.urls import path
from apps.treasury.views import (
    CashBankAccountDetailView,
    CashBankAccountListCreateView,
    CashBankAccountStatementView,
    CurrencyExchangeListCreateView,
    ExpenseCategoryListCreateView,
    TreasuryVoucherCancelView,
    TreasuryVoucherDetailView,
    TreasuryVoucherListCreateView,
)

urlpatterns = [
    path("accounts/", CashBankAccountListCreateView.as_view(), name="treasury-accounts"),
    path("accounts/<uuid:account_id>/", CashBankAccountDetailView.as_view(), name="treasury-account-detail"),
    path("accounts/<uuid:account_id>/statement/", CashBankAccountStatementView.as_view(), name="treasury-account-statement"),
    path("expense-categories/", ExpenseCategoryListCreateView.as_view(), name="treasury-expense-categories"),
    path("vouchers/", TreasuryVoucherListCreateView.as_view(), name="treasury-vouchers"),
    path("vouchers/<uuid:voucher_id>/", TreasuryVoucherDetailView.as_view(), name="treasury-voucher-detail"),
    path("vouchers/<uuid:voucher_id>/cancel/", TreasuryVoucherCancelView.as_view(), name="treasury-voucher-cancel"),
    path("fx-exchange/", CurrencyExchangeListCreateView.as_view(), name="treasury-fx-exchange"),
]
