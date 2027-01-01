from django.urls import path
from apps.reports.views import (
    AccountMovementsReportView,
    CashBanksReportView,
    CashFlowReportView,
    DashboardSummaryView,
    DebtsReportView,
    ExpensesReportView,
    InventoryReportView,
    ItemMovementReportView,
    ProfitLossReportView,
    PurchasesBySupplierReportView,
    PurchasesReportView,
    SalesBreakdownReportView,
    SalesReportView,
    TrialBalanceReportView,
)

urlpatterns = [
    path("dashboard/", DashboardSummaryView.as_view(), name="report-dashboard-summary"),
    path("trial-balance/", TrialBalanceReportView.as_view(), name="report-trial-balance"),
    path("account-movements/<uuid:account_id>/", AccountMovementsReportView.as_view(), name="report-account-movements"),
    path("profit-loss/", ProfitLossReportView.as_view(), name="report-profit-loss"),
    path("sales/", SalesReportView.as_view(), name="report-sales"),
    path("purchases/", PurchasesReportView.as_view(), name="report-purchases"),
    path("inventory/", InventoryReportView.as_view(), name="report-inventory"),
    path("cash-banks/", CashBanksReportView.as_view(), name="report-cash-banks"),
    path("debts/", DebtsReportView.as_view(), name="report-debts"),
    path("expenses/", ExpensesReportView.as_view(), name="report-expenses"),
    path("item-movement/", ItemMovementReportView.as_view(), name="report-item-movement"),
    path("sales-breakdown/", SalesBreakdownReportView.as_view(), name="report-sales-breakdown"),
    path("purchases-by-supplier/", PurchasesBySupplierReportView.as_view(), name="report-purchases-by-supplier"),
    path("cash-flow/", CashFlowReportView.as_view(), name="report-cash-flow"),
]
