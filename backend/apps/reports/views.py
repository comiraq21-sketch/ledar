from datetime import date
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission
from apps.reports.services import ReportsService


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class TrialBalanceReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.trial_balance(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
            )
        )


class AccountMovementsReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request, account_id):
        return Response(
            ReportsService.account_movements(
                company=request.tenant_company,
                membership=request.tenant_membership,
                account_id=account_id,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
            )
        )


class ProfitLossReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.profit_loss(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
            )
        )


class SalesReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.sales_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
                customer_name=request.query_params.get("customer_name"),
                product_id=request.query_params.get("product_id"),
            )
        )


class PurchasesReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.purchases_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
                supplier_name=request.query_params.get("supplier_name"),
                product_id=request.query_params.get("product_id"),
            )
        )


class InventoryReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.inventory_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                branch_id=request.query_params.get("branch_id"),
                warehouse_id=request.query_params.get("warehouse_id"),
                category_id=request.query_params.get("category_id"),
                low_stock_only=request.query_params.get("low_stock_only") in ("1", "true", "True"),
                search=request.query_params.get("search"),
            )
        )


class CashBanksReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.cash_banks_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
            )
        )


class DebtsReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.debts_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                currency=request.query_params.get("currency"),
            )
        )


class ExpensesReportView(APIView):
    permission_classes = [require_tenant_permission("reports.view")]

    def get(self, request):
        return Response(
            ReportsService.expenses_report(
                company=request.tenant_company,
                membership=request.tenant_membership,
                date_from=_parse_date(request.query_params.get("date_from")),
                date_to=_parse_date(request.query_params.get("date_to")),
                branch_id=request.query_params.get("branch_id"),
                currency=request.query_params.get("currency"),
                expense_category_id=request.query_params.get("expense_category_id"),
            )
        )


class DashboardSummaryView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(
            ReportsService.dashboard_summary(
                company=request.tenant_company,
                membership=request.tenant_membership,
                branch_id=request.query_params.get("branch_id"),
            )
        )
