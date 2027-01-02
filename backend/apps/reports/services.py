from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from django.db.models import Q
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.contacts.services import ContactService
from apps.core.exceptions import NotFoundServiceError, PermissionDeniedError
from apps.core.permissions import (
    get_allowed_branch_ids,
    membership_has_permission,
    resolve_effective_branch_ids,
)
from apps.inventory.models import Warehouse
from apps.inventory.services import InventoryAnalyticsService, ProductService
from apps.purchases.models import PurchaseInvoice, PurchaseReturn
from apps.sales.models import SalesInvoice, SalesReturn
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.treasury.models import ExpenseCategory, TreasuryVoucher
from apps.treasury.services import CashBankService, TreasurySetupService

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")
POSTED_STATUSES = [JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED]


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


def _resolve_branch_ids(
    *,
    company: Company,
    membership: CompanyMembership,
    branch_id=None,
    active_branch=None,
    branch_view_mode: str = "ALL",
) -> set | None:
    """Resolve effective set of branch UUIDs (None = all company branches)."""
    return resolve_effective_branch_ids(
        company=company,
        membership=membership,
        explicit_branch_id=branch_id,
        active_branch=active_branch,
        branch_view_mode=branch_view_mode,
    )


def _branch_id_display(eff_branch_ids: set | None) -> str | None:
    if eff_branch_ids is not None and len(eff_branch_ids) == 1:
        return str(next(iter(eff_branch_ids)))
    return None


def _assert_reports_permission(membership: CompanyMembership) -> None:
    if not membership_has_permission(membership, "reports.view"):
        raise PermissionDeniedError(message="Not allowed to view reports.")


class ReportsService:
    # ------------------------------------------------------------------
    # 1) Trial Balance + Account Movements drill-down
    # ------------------------------------------------------------------
    @staticmethod
    def trial_balance(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        accounts = list(
            Account.objects.for_company(company)
            .filter(is_active=True)
            .order_by("code")
        )
        lines_qs = (
            JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
            )
            .select_related("account", "entry")
        )
        if eff_branch_ids is not None:
            lines_qs = lines_qs.filter(entry__branch_id__in=eff_branch_ids)
        if date_from:
            lines_qs = lines_qs.filter(entry__entry_date__gte=date_from)
        if date_to:
            lines_qs = lines_qs.filter(entry__entry_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            lines_qs = lines_qs.filter(entry__currency=curr_filter)

        totals_by_acc: dict = {}
        for ln in lines_qs:
            acc_id = ln.account_id
            if acc_id not in totals_by_acc:
                totals_by_acc[acc_id] = [ZERO, ZERO]
            if curr_filter == Currency.USD:
                totals_by_acc[acc_id][0] += ln.debit
                totals_by_acc[acc_id][1] += ln.credit
            else:
                totals_by_acc[acc_id][0] += ln.debit_iqd
                totals_by_acc[acc_id][1] += ln.credit_iqd

        rows = []
        total_debit = ZERO
        total_credit = ZERO
        total_bal_debit = ZERO
        total_bal_credit = ZERO

        for acc in accounts:
            dr, cr = totals_by_acc.get(acc.id, [ZERO, ZERO])
            if dr == ZERO and cr == ZERO and not acc.is_postable:
                continue
            net = dr - cr
            bal_dr = net if net > ZERO else ZERO
            bal_cr = -net if net < ZERO else ZERO
            total_debit += dr
            total_credit += cr
            total_bal_debit += bal_dr
            total_bal_credit += bal_cr
            rows.append(
                {
                    "account_id": str(acc.id),
                    "code": acc.code,
                    "name": acc.name,
                    "account_type": acc.account_type,
                    "normal_balance": acc.normal_balance,
                    "is_postable": acc.is_postable,
                    "debit": _q2(dr),
                    "credit": _q2(cr),
                    "balance_debit": _q2(bal_dr),
                    "balance_credit": _q2(bal_cr),
                    "net_balance": _q2(net),
                }
            )

        diff = (total_debit - total_credit).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        bal_diff = (total_bal_debit - total_bal_credit).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        display_currency = Currency.USD if curr_filter == Currency.USD else Currency.IQD

        return {
            "currency": display_currency,
            "currency_filter": curr_filter,
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "accounting_model": "PERPETUAL_INVENTORY",
            "accounting_model_note": (
                "يعتمد النظام نموذج الجرد المستمر (Perpetual Inventory): "
                "تُرحَّل فواتير المشتريات مباشرة إلى حساب المخزون (1104) وتُرحَّل تكلفة البضاعة المباعة عند البيع إلى (5102)، "
                "لذلك يبقى حساب المشتريات (5101) صفراً بطبيعته ولا يعني ذلك غياب المشتريات."
            ),
            "rows": rows,
            "totals": {
                "total_debit": _q2(total_debit),
                "total_credit": _q2(total_credit),
                "difference": _q2(diff),
                "is_balanced": diff == ZERO and bal_diff == ZERO,
                "total_balance_debit": _q2(total_bal_debit),
                "total_balance_credit": _q2(total_bal_credit),
            },
        }

    @staticmethod
    def account_movements(
        *,
        company: Company,
        membership: CompanyMembership,
        account_id,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        acc = Account.objects.for_company(company).filter(id=account_id).first()
        if acc is None:
            raise NotFoundServiceError(code="ACCOUNT_NOT_FOUND", message="Account not found.")

        lines_qs = (
            JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
                account=acc,
            )
            .select_related("entry", "entry__branch")
            .order_by("entry__entry_date", "entry__created_at", "line_order")
        )
        if eff_branch_ids is not None:
            lines_qs = lines_qs.filter(entry__branch_id__in=eff_branch_ids)
        if date_from:
            lines_qs = lines_qs.filter(entry__entry_date__gte=date_from)
        if date_to:
            lines_qs = lines_qs.filter(entry__entry_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            lines_qs = lines_qs.filter(entry__currency=curr_filter)

        running = ZERO
        total_dr = ZERO
        total_cr = ZERO
        movements = []
        for ln in lines_qs:
            dr = ln.debit if curr_filter == Currency.USD else ln.debit_iqd
            cr = ln.credit if curr_filter == Currency.USD else ln.credit_iqd
            total_dr += dr
            total_cr += cr
            if acc.normal_balance == Account.NormalBalance.CREDIT:
                running += cr - dr
            else:
                running += dr - cr
            movements.append(
                {
                    "id": str(ln.id),
                    "entry_id": str(ln.entry_id),
                    "entry_number": ln.entry.entry_number,
                    "entry_date": ln.entry.entry_date.isoformat(),
                    "branch_name": ln.entry.branch.name,
                    "currency": ln.entry.currency,
                    "party_name": ln.party_name,
                    "description": ln.description or ln.entry.description,
                    "debit": _q2(dr),
                    "credit": _q2(cr),
                    "running_balance": _q2(running),
                }
            )

        return {
            "account": {
                "id": str(acc.id),
                "code": acc.code,
                "name": acc.name,
                "account_type": acc.account_type,
                "normal_balance": acc.normal_balance,
            },
            "currency": Currency.USD if curr_filter == Currency.USD else Currency.IQD,
            "total_debit": _q2(total_dr),
            "total_credit": _q2(total_cr),
            "closing_balance": _q2(running),
            "movements": movements,
        }

    # ------------------------------------------------------------------
    # 2) Profit & Loss (Income Statement)
    # ------------------------------------------------------------------
    @staticmethod
    def profit_loss(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"
        display_currency = Currency.USD if curr_filter == Currency.USD else Currency.IQD

        lines_qs = (
            JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
                account__account_type__in=[Account.AccountType.REVENUE, Account.AccountType.EXPENSE],
            )
            .select_related("account", "entry")
        )
        if eff_branch_ids is not None:
            lines_qs = lines_qs.filter(entry__branch_id__in=eff_branch_ids)
        if date_from:
            lines_qs = lines_qs.filter(entry__entry_date__gte=date_from)
        if date_to:
            lines_qs = lines_qs.filter(entry__entry_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            lines_qs = lines_qs.filter(entry__currency=curr_filter)

        gross_sales = ZERO
        sales_returns = ZERO
        sales_allowances = ZERO
        other_revenue = ZERO
        cogs = ZERO
        purchase_allowances = ZERO
        total_opex_gl = ZERO
        inventory_variance_gl = ZERO

        sales_acc_id = None
        cogs_acc_id = None
        purchase_allowances_acc_id = None
        expenses_acc_id = None
        inv_var_acc_id = None

        for ln in lines_qs:
            dr = ln.debit if curr_filter == Currency.USD else ln.debit_iqd
            cr = ln.credit if curr_filter == Currency.USD else ln.credit_iqd
            sys_code = ln.account.system_code
            if ln.account.account_type == Account.AccountType.REVENUE:
                if sys_code == "SALES":
                    sales_acc_id = str(ln.account_id)
                    if ln.entry.entry_type == JournalEntry.EntryType.REVERSAL:
                        gross_sales += cr - dr
                    else:
                        if cr > ZERO:
                            gross_sales += cr
                        if dr > ZERO:
                            sales_returns += dr
                elif sys_code == "SALES_ALLOWANCES":
                    sales_allowances += dr - cr
                else:
                    other_revenue += cr - dr
            elif ln.account.account_type == Account.AccountType.EXPENSE:
                if sys_code == "COGS":
                    cogs_acc_id = str(ln.account_id)
                    cogs += dr - cr
                elif sys_code == "PURCHASE_ALLOWANCES":
                    purchase_allowances_acc_id = str(ln.account_id)
                    purchase_allowances += cr - dr
                elif sys_code == "PURCHASES":
                    continue
                elif sys_code == "INVENTORY_VARIANCE":
                    inv_var_acc_id = str(ln.account_id)
                    inventory_variance_gl += dr - cr
                    total_opex_gl += dr - cr
                else:
                    if sys_code == "EXPENSES":
                        expenses_acc_id = str(ln.account_id)
                    total_opex_gl += dr - cr

        # Break down operating expenses by ExpenseCategory from posted EXPENSE vouchers
        v_qs = TreasuryVoucher.objects.for_company(company).filter(
            voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
            status=TreasuryVoucher.Status.POSTED,
        ).select_related("expense_category")
        if eff_branch_ids is not None:
            v_qs = v_qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            v_qs = v_qs.filter(voucher_date__gte=date_from)
        if date_to:
            v_qs = v_qs.filter(voucher_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            v_qs = v_qs.filter(currency=curr_filter)

        cat_totals: dict[str, dict] = {}
        voucher_exp_sum = ZERO
        for v in v_qs:
            amt = v.amount if curr_filter == Currency.USD else v.amount_iqd
            voucher_exp_sum += amt
            cid = str(v.expense_category_id) if v.expense_category_id else "UNCAT"
            cname = v.expense_category.name if v.expense_category else "أخرى"
            if cid not in cat_totals:
                cat_totals[cid] = {"category_id": cid, "category_name": cname, "amount": ZERO}
            cat_totals[cid]["amount"] += amt

        expense_breakdown = [
            {
                "category_id": item["category_id"],
                "category_name": item["category_name"],
                "amount": _q2(item["amount"]),
                "account_id": expenses_acc_id,
            }
            for item in cat_totals.values()
        ]
        if inventory_variance_gl != ZERO:
            expense_breakdown.append(
                {
                    "category_id": "INVENTORY_VARIANCE",
                    "category_name": "عجز/زيادة المخزون (5106)",
                    "amount": _q2(inventory_variance_gl),
                    "account_id": inv_var_acc_id or expenses_acc_id,
                }
            )
        other_gl_exp = (total_opex_gl - voucher_exp_sum - inventory_variance_gl).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if other_gl_exp != ZERO:
            expense_breakdown.append(
                {
                    "category_id": "GL_OTHER",
                    "category_name": "مصروفات وتسويات أخرى (قيود)",
                    "amount": _q2(other_gl_exp),
                    "account_id": expenses_acc_id,
                }
            )

        net_sales = gross_sales - sales_returns - sales_allowances
        net_cogs = cogs - purchase_allowances
        gross_profit = net_sales + other_revenue - net_cogs
        net_profit = gross_profit - total_opex_gl

        return {
            "currency": display_currency,
            "currency_filter": curr_filter,
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "gross_sales": _q2(gross_sales),
            "sales_returns": _q2(sales_returns),
            "sales_allowances": _q2(sales_allowances),
            "net_sales": _q2(net_sales),
            "other_revenue": _q2(other_revenue),
            "cogs": _q2(cogs),
            "purchase_allowances": _q2(purchase_allowances),
            "net_cogs": _q2(net_cogs),
            "gross_profit": _q2(gross_profit),
            "total_expenses": _q2(total_opex_gl),
            "net_profit": _q2(net_profit),
            "sales_account_id": sales_acc_id,
            "cogs_account_id": cogs_acc_id,
            "purchase_allowances_account_id": purchase_allowances_acc_id,
            "expenses_account_id": expenses_acc_id,
            "expense_breakdown": expense_breakdown,
        }

    # ------------------------------------------------------------------
    # 2b) Balance Sheet (Statement of Financial Position / قائمة المركز المالي)
    # ------------------------------------------------------------------
    @staticmethod
    def balance_sheet(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"
        display_currency = Currency.USD if curr_filter == Currency.USD else Currency.IQD

        accounts = list(
            Account.objects.for_company(company)
            .filter(is_active=True)
            .order_by("code")
        )
        lines_qs = (
            JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
            )
            .select_related("account", "entry")
        )
        if eff_branch_ids is not None:
            lines_qs = lines_qs.filter(entry__branch_id__in=eff_branch_ids)
        if date_from:
            lines_qs = lines_qs.filter(entry__entry_date__gte=date_from)
        if date_to:
            lines_qs = lines_qs.filter(entry__entry_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            lines_qs = lines_qs.filter(entry__currency=curr_filter)

        totals_by_acc: dict = {}
        for ln in lines_qs:
            acc_id = ln.account_id
            if acc_id not in totals_by_acc:
                totals_by_acc[acc_id] = [ZERO, ZERO]
            if curr_filter == Currency.USD:
                totals_by_acc[acc_id][0] += ln.debit
                totals_by_acc[acc_id][1] += ln.credit
            else:
                totals_by_acc[acc_id][0] += ln.debit_iqd
                totals_by_acc[acc_id][1] += ln.credit_iqd

        assets = []
        liabilities = []
        equity = []
        total_assets = ZERO
        total_liabilities = ZERO
        base_equity = ZERO
        total_revenue_net = ZERO
        total_expense_net = ZERO

        for acc in accounts:
            dr, cr = totals_by_acc.get(acc.id, [ZERO, ZERO])
            if dr == ZERO and cr == ZERO:
                continue
            if acc.account_type == Account.AccountType.ASSET:
                bal = dr - cr
                if bal != ZERO:
                    total_assets += bal
                    assets.append({
                        "account_id": str(acc.id),
                        "code": acc.code,
                        "name": acc.name,
                        "balance": _q2(bal),
                    })
            elif acc.account_type == Account.AccountType.LIABILITY:
                bal = cr - dr
                if bal != ZERO:
                    total_liabilities += bal
                    liabilities.append({
                        "account_id": str(acc.id),
                        "code": acc.code,
                        "name": acc.name,
                        "balance": _q2(bal),
                    })
            elif acc.account_type == Account.AccountType.EQUITY:
                bal = cr - dr
                if bal != ZERO:
                    base_equity += bal
                    equity.append({
                        "account_id": str(acc.id),
                        "code": acc.code,
                        "name": acc.name,
                        "balance": _q2(bal),
                    })
            elif acc.account_type == Account.AccountType.REVENUE:
                total_revenue_net += cr - dr
            elif acc.account_type == Account.AccountType.EXPENSE:
                total_expense_net += dr - cr

        current_net_profit = (total_revenue_net - total_expense_net).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        total_equity = (base_equity + current_net_profit).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        total_liabilities_and_equity = (total_liabilities + total_equity).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        difference = (total_assets - total_liabilities_and_equity).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        return {
            "currency": display_currency,
            "currency_filter": curr_filter,
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "assets": assets,
            "liabilities": liabilities,
            "equity": equity,
            "current_net_profit": _q2(current_net_profit),
            "totals": {
                "total_assets": _q2(total_assets),
                "total_liabilities": _q2(total_liabilities),
                "base_equity": _q2(base_equity),
                "current_net_profit": _q2(current_net_profit),
                "total_equity": _q2(total_equity),
                "total_liabilities_and_equity": _q2(total_liabilities_and_equity),
                "difference": _q2(difference),
                "is_balanced": difference == ZERO,
            },
        }

    # ------------------------------------------------------------------
    # 3) Sales Report
    # ------------------------------------------------------------------
    @staticmethod
    def sales_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        customer_name: str | None = None,
        product_id=None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        inv_qs = (
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .select_related("branch", "warehouse")
            .prefetch_related("lines__product")
        )
        ret_qs = SalesReturn.objects.for_company(company).select_related("invoice", "branch")

        if eff_branch_ids is not None:
            inv_qs = inv_qs.filter(branch_id__in=eff_branch_ids)
            ret_qs = ret_qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            inv_qs = inv_qs.filter(invoice_date__gte=date_from)
            ret_qs = ret_qs.filter(return_date__gte=date_from)
        if date_to:
            inv_qs = inv_qs.filter(invoice_date__lte=date_to)
            ret_qs = ret_qs.filter(return_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            inv_qs = inv_qs.filter(currency=curr_filter)
            ret_qs = ret_qs.filter(invoice__currency=curr_filter)
        if customer_name:
            term = customer_name.strip()
            inv_qs = inv_qs.filter(customer_name__icontains=term)
            ret_qs = ret_qs.filter(invoice__customer_name__icontains=term)
        if product_id:
            inv_qs = inv_qs.filter(lines__product_id=product_id).distinct()
            ret_qs = ret_qs.filter(lines__product_id=product_id).distinct()

        totals = {
            "IQD": {"gross": ZERO, "returns": ZERO, "net": ZERO, "collected": ZERO, "remaining": ZERO, "count": 0},
            "USD": {"gross": ZERO, "returns": ZERO, "net": ZERO, "collected": ZERO, "remaining": ZERO, "count": 0},
        }
        rows = []
        for inv in inv_qs.order_by("-invoice_date", "-created_at"):
            c = inv.currency
            totals[c]["gross"] += inv.total_amount
            totals[c]["collected"] += inv.paid_amount
            totals[c]["remaining"] += inv.remaining_amount
            totals[c]["count"] += 1
            rows.append(
                {
                    "id": str(inv.id),
                    "invoice_number": inv.invoice_number,
                    "invoice_date": inv.invoice_date.isoformat(),
                    "branch_name": inv.branch.name,
                    "customer_name": inv.customer_name,
                    "currency": inv.currency,
                    "is_pos": inv.is_pos,
                    "status": inv.status,
                    "total_amount": _q2(inv.total_amount),
                    "paid_amount": _q2(inv.paid_amount),
                    "remaining_amount": _q2(inv.remaining_amount),
                }
            )

        returns_count = {"IQD": 0, "USD": 0}
        for ret in ret_qs:
            c = ret.invoice.currency
            totals[c]["returns"] += ret.total_amount
            returns_count[c] += 1

        from apps.contacts.models import AdjustmentVoucher
        v_qs = AdjustmentVoucher.objects.for_company(company).filter(
            voucher_kind__in=[
                AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
                AdjustmentVoucher.VoucherKind.SALES_CHARGE,
            ],
            status=AdjustmentVoucher.Status.POSTED,
        )
        if eff_branch_ids is not None:
            v_qs = v_qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            v_qs = v_qs.filter(voucher_date__gte=date_from)
        if date_to:
            v_qs = v_qs.filter(voucher_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            v_qs = v_qs.filter(currency=curr_filter)
        if customer_name:
            v_qs = v_qs.filter(party_name__icontains=customer_name.strip())

        allowances_by_c = {"IQD": ZERO, "USD": ZERO}
        charges_by_c = {"IQD": ZERO, "USD": ZERO}
        for av in v_qs:
            if av.voucher_kind == AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE:
                allowances_by_c[av.currency] += av.amount
            else:
                charges_by_c[av.currency] += av.amount

        for c in ("IQD", "USD"):
            totals[c]["net"] = totals[c]["gross"] - totals[c]["returns"] - allowances_by_c[c] + charges_by_c[c]
            totals[c]["remaining"] = max(ZERO, totals[c]["net"] - totals[c]["collected"])

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "currency_filter": curr_filter,
            "returns_definition": "مجموع مرتجعات المبيعات الموثقة خلال نفس الفترة والفرع والعملة.",
            "totals_by_currency": {
                c: {
                    "count": totals[c]["count"],
                    "returns_count": returns_count[c],
                    "gross": _q2(totals[c]["gross"]),
                    "returns": _q2(totals[c]["returns"]),
                    "allowances": _q2(allowances_by_c[c]),
                    "charges": _q2(charges_by_c[c]),
                    "net": _q2(totals[c]["net"]),
                    "collected": _q2(totals[c]["collected"]),
                    "remaining": _q2(totals[c]["remaining"]),
                }
                for c in ("IQD", "USD")
            },
            "invoices": rows,
        }

    # ------------------------------------------------------------------
    # 4) Purchases Report
    # ------------------------------------------------------------------
    @staticmethod
    def purchases_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        supplier_name: str | None = None,
        product_id=None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        inv_qs = (
            PurchaseInvoice.objects.for_company(company)
            .exclude(status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED])
            .select_related("branch", "warehouse")
            .prefetch_related("lines__product")
        )
        ret_qs = PurchaseReturn.objects.for_company(company).select_related("invoice", "branch")

        if eff_branch_ids is not None:
            inv_qs = inv_qs.filter(branch_id__in=eff_branch_ids)
            ret_qs = ret_qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            inv_qs = inv_qs.filter(invoice_date__gte=date_from)
            ret_qs = ret_qs.filter(return_date__gte=date_from)
        if date_to:
            inv_qs = inv_qs.filter(invoice_date__lte=date_to)
            ret_qs = ret_qs.filter(return_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            inv_qs = inv_qs.filter(currency=curr_filter)
            ret_qs = ret_qs.filter(invoice__currency=curr_filter)
        if supplier_name:
            term = supplier_name.strip()
            inv_qs = inv_qs.filter(supplier_name__icontains=term)
            ret_qs = ret_qs.filter(invoice__supplier_name__icontains=term)
        if product_id:
            inv_qs = inv_qs.filter(lines__product_id=product_id).distinct()
            ret_qs = ret_qs.filter(lines__product_id=product_id).distinct()

        totals = {
            "IQD": {"gross": ZERO, "returns": ZERO, "net": ZERO, "paid": ZERO, "remaining": ZERO, "count": 0},
            "USD": {"gross": ZERO, "returns": ZERO, "net": ZERO, "paid": ZERO, "remaining": ZERO, "count": 0},
        }
        rows = []
        for inv in inv_qs.order_by("-invoice_date", "-created_at"):
            c = inv.currency
            totals[c]["gross"] += inv.total_amount
            totals[c]["paid"] += inv.paid_amount
            totals[c]["remaining"] += inv.remaining_amount
            totals[c]["count"] += 1
            rows.append(
                {
                    "id": str(inv.id),
                    "invoice_number": inv.invoice_number,
                    "supplier_invoice_number": inv.supplier_invoice_number,
                    "invoice_date": inv.invoice_date.isoformat(),
                    "branch_name": inv.branch.name,
                    "supplier_name": inv.supplier_name,
                    "currency": inv.currency,
                    "status": inv.status,
                    "total_amount": _q2(inv.total_amount),
                    "paid_amount": _q2(inv.paid_amount),
                    "remaining_amount": _q2(inv.remaining_amount),
                }
            )

        returns_count = {"IQD": 0, "USD": 0}
        for ret in ret_qs:
            c = ret.invoice.currency
            totals[c]["returns"] += ret.total_amount
            returns_count[c] += 1

        from apps.contacts.models import AdjustmentVoucher
        pv_qs = AdjustmentVoucher.objects.for_company(company).filter(
            voucher_kind__in=[
                AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE,
                AdjustmentVoucher.VoucherKind.PURCHASE_CHARGE,
            ],
            status=AdjustmentVoucher.Status.POSTED,
        )
        if eff_branch_ids is not None:
            pv_qs = pv_qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            pv_qs = pv_qs.filter(voucher_date__gte=date_from)
        if date_to:
            pv_qs = pv_qs.filter(voucher_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            pv_qs = pv_qs.filter(currency=curr_filter)
        if supplier_name:
            pv_qs = pv_qs.filter(party_name__icontains=supplier_name.strip())

        allowances_by_c = {"IQD": ZERO, "USD": ZERO}
        charges_by_c = {"IQD": ZERO, "USD": ZERO}
        for av in pv_qs:
            if av.voucher_kind == AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE:
                allowances_by_c[av.currency] += av.amount
            else:
                charges_by_c[av.currency] += av.amount

        for c in ("IQD", "USD"):
            totals[c]["net"] = totals[c]["gross"] - totals[c]["returns"] - allowances_by_c[c] + charges_by_c[c]
            totals[c]["remaining"] = max(ZERO, totals[c]["net"] - totals[c]["paid"])

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "currency_filter": curr_filter,
            "totals_by_currency": {
                c: {
                    "count": totals[c]["count"],
                    "returns_count": returns_count[c],
                    "gross": _q2(totals[c]["gross"]),
                    "returns": _q2(totals[c]["returns"]),
                    "allowances": _q2(allowances_by_c[c]),
                    "charges": _q2(charges_by_c[c]),
                    "net": _q2(totals[c]["net"]),
                    "paid": _q2(totals[c]["paid"]),
                    "remaining": _q2(totals[c]["remaining"]),
                }
                for c in ("IQD", "USD")
            },
            "invoices": rows,
        }

    # ------------------------------------------------------------------
    # 5) Inventory Report (exact match to ProductService.list_products_with_stock)
    # ------------------------------------------------------------------
    @staticmethod
    def inventory_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        warehouse_id=None,
        category_id=None,
        low_stock_only: bool = False,
        search: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        data = ProductService.list_products_with_stock(
            company=company,
            membership=membership,
            warehouse_id=warehouse_id,
            category_id=category_id,
            search=search,
            branch_ids=eff_branch_ids,
        )
        warehouses = data["warehouses"]
        allowed_wh_ids = {w["id"] for w in warehouses}
        wh_totals: dict[str, dict] = {
            w["id"]: {"warehouse_id": w["id"], "warehouse_name": w["name"], "total_quantity": ZERO, "total_value_iqd": ZERO}
            for w in warehouses
        }

        products = []
        total_qty = ZERO
        total_val = ZERO
        low_count = 0
        for p in data["products"]:
            wh_stocks = [ws for ws in p["warehouse_stocks"] if ws["warehouse_id"] in allowed_wh_ids]
            qty_sum = sum((Decimal(str(ws["quantity"])) for ws in wh_stocks), ZERO)
            val = Decimal(str(p["total_value_iqd"]))
            avg_cost = Decimal(str(p.get("average_cost_iqd") or "0"))
            reorder = Decimal(str(p.get("reorder_level", "0")))
            if qty_sum <= ZERO:
                computed_status = "OUT_OF_STOCK"
            elif reorder > ZERO and qty_sum <= reorder:
                computed_status = "LOW_STOCK"
            else:
                computed_status = "IN_STOCK"
            is_low = computed_status in ("LOW_STOCK", "OUT_OF_STOCK")
            if low_stock_only and not is_low:
                continue
            if is_low:
                low_count += 1
            total_qty += qty_sum
            total_val += val
            for ws in wh_stocks:
                wid = ws["warehouse_id"]
                wq = Decimal(str(ws["quantity"]))
                if wid in wh_totals:
                    wh_totals[wid]["total_quantity"] += wq
                    wh_totals[wid]["total_value_iqd"] += (wq * avg_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            products.append(
                {
                    **p,
                    "stock_status": computed_status,
                    "warehouse_stocks": wh_stocks,
                    "total_quantity": _q2(qty_sum),
                    "total_value_iqd": _q2(val),
                }
            )

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "warehouses": warehouses,
            "by_warehouse": [
                {
                    "warehouse_id": v["warehouse_id"],
                    "warehouse_name": v["warehouse_name"],
                    "total_quantity": _q2(v["total_quantity"]),
                    "total_value_iqd": _q2(v["total_value_iqd"]),
                }
                for v in wh_totals.values()
            ],
            "products": products,
            "totals": {
                "product_count": len(products),
                "total_quantity": _q2(total_qty),
                "total_value_iqd": _q2(total_val),
                "low_stock_count": low_count,
            },
        }

    # ------------------------------------------------------------------
    # 6) Cash & Banks Report (exact match to Phase 07)
    # ------------------------------------------------------------------
    @staticmethod
    def cash_banks_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        TreasurySetupService.ensure_defaults(company=company)
        qs = CashBankService.allowed_accounts_qs(company=company, membership=membership)
        if eff_branch_ids is not None:
            qs = qs.filter(branch_id__in=eff_branch_ids)
        if curr_filter in (Currency.IQD, Currency.USD):
            qs = qs.filter(currency=curr_filter)

        totals_by_currency = {
            "IQD": {"opening": ZERO, "inflows": ZERO, "outflows": ZERO, "balance": ZERO},
            "USD": {"opening": ZERO, "inflows": ZERO, "outflows": ZERO, "balance": ZERO},
        }
        accounts = []
        for acc in qs.order_by("kind", "branch__name", "currency", "code"):
            opening_val = ZERO
            if date_from:
                from datetime import timedelta as _td
                pre_st = CashBankService.build_account_statement(
                    company=company,
                    membership=membership,
                    account=acc,
                    date_from=None,
                    date_to=date_from - _td(days=1),
                )
                opening_val = Decimal(pre_st["total_in"]) - Decimal(pre_st["total_out"])

            st = CashBankService.build_account_statement(
                company=company,
                membership=membership,
                account=acc,
                date_from=date_from,
                date_to=date_to,
            )
            in_val = Decimal(st["total_in"])
            out_val = Decimal(st["total_out"])
            # Exact accounting equation respecting date filter: opening + inflow - outflow = closing
            closing_bal = opening_val + in_val - out_val
            totals_by_currency[acc.currency]["opening"] += opening_val
            totals_by_currency[acc.currency]["inflows"] += in_val
            totals_by_currency[acc.currency]["outflows"] += out_val
            totals_by_currency[acc.currency]["balance"] += closing_bal
            accounts.append(
                {
                    "id": str(acc.id),
                    "code": acc.code,
                    "name": acc.name,
                    "kind": acc.kind,
                    "bank_name": acc.bank_name,
                    "account_number": acc.account_number,
                    "branch_id": str(acc.branch_id),
                    "branch_name": acc.branch.name,
                    "currency": acc.currency,
                    "opening_balance": _q2(opening_val),
                    "period_in": _q2(in_val),
                    "period_out": _q2(out_val),
                    "period_net": _q2(in_val - out_val),
                    "closing_balance": _q2(closing_bal),
                    "current_balance": _q2(closing_bal),
                    "movements_count": len(st.get("lines", [])),
                }
            )

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "currency_filter": curr_filter,
            "totals_by_currency": {
                c: {
                    "opening": _q2(totals_by_currency[c]["opening"]),
                    "inflows": _q2(totals_by_currency[c]["inflows"]),
                    "outflows": _q2(totals_by_currency[c]["outflows"]),
                    "balance": _q2(totals_by_currency[c]["balance"]),
                    "closing": _q2(totals_by_currency[c]["balance"]),
                }
                for c in ("IQD", "USD")
            },
            "accounts": accounts,
        }

    # ------------------------------------------------------------------
    # 7) Debts & Receivables/Payables Report (Aging + Manual Balance Source)
    # ------------------------------------------------------------------
    @staticmethod
    def debts_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        data = ContactService.get_debts_overview(
            company=company, membership=membership, branch_ids=eff_branch_ids
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        # Compute 5 aging buckets & open-invoice vs manual/opening reconciliation
        aging = {
            "not_due": ZERO,
            "d1_30": ZERO,
            "d31_60": ZERO,
            "d61_90": ZERO,
            "d90_plus": ZERO,
        }
        enriched_debts = []
        for item in data.get("debts", []):
            bal = Decimal(str(item.get("balance_iqd") or "0"))
            days = int(item.get("days_overdue") or 0)
            is_ov = bool(item.get("is_overdue"))
            if not is_ov or days <= 0:
                bucket = "not_due"
            elif days <= 30:
                bucket = "d1_30"
            elif days <= 60:
                bucket = "d31_60"
            elif days <= 90:
                bucket = "d61_90"
            else:
                bucket = "d90_plus"
            if bal > ZERO:
                aging[bucket] += bal
            enriched_debts.append({**item, "aging_bucket": bucket})

        # Open invoices remaining vs GL AR/AP reconciliation
        open_sales_qs = SalesInvoice.objects.for_company(company).filter(remaining_amount__gt=ZERO).exclude(
            status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED]
        )
        open_purch_qs = PurchaseInvoice.objects.for_company(company).filter(remaining_amount__gt=ZERO).exclude(
            status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED]
        )
        if eff_branch_ids is not None:
            open_sales_qs = open_sales_qs.filter(branch_id__in=eff_branch_ids)
            open_purch_qs = open_purch_qs.filter(branch_id__in=eff_branch_ids)
        open_ar_inv = ZERO
        for s in open_sales_qs:
            rate = s.exchange_rate if s.currency == Currency.USD else Decimal("1")
            open_ar_inv += (s.remaining_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        open_ap_inv = ZERO
        for p in open_purch_qs:
            rate = p.exchange_rate if p.currency == Currency.USD else Decimal("1")
            open_ap_inv += (p.remaining_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        rec_total = Decimal(str(data["summary"]["receivables_iqd"]))
        pay_total = Decimal(str(data["summary"]["payables_iqd"]))
        manual_ar = rec_total - open_ar_inv
        manual_ap = pay_total - open_ap_inv

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "currency_filter": curr_filter,
            **data,
            "debts": enriched_debts,
            "aging_summary": {k: _q2(v) for k, v in aging.items()},
            "reconciliation": {
                "open_invoices_ar_iqd": _q2(open_ar_inv),
                "manual_or_opening_ar_iqd": _q2(manual_ar),
                "total_ar_iqd": _q2(rec_total),
                "open_invoices_ap_iqd": _q2(open_ap_inv),
                "manual_or_opening_ap_iqd": _q2(manual_ap),
                "total_ap_iqd": _q2(pay_total),
                "note_ar": (
                    f"إجمالي ذمم العملاء ({rec_total:,.0f} د.ع) = متبقي الفواتير المفتوحة ({open_ar_inv:,.0f} د.ع) + أرصدة افتتاحية/قيود يدوية ({manual_ar:,.0f} د.ع)."
                    if manual_ar != ZERO
                    else f"إجمالي ذمم العملاء ({rec_total:,.0f} د.ع) مطابق تماماً لمتبقي الفواتير المفتوحة."
                ),
            },
        }

    # ------------------------------------------------------------------
    # 8) Expenses Report (exact match to Phase 07 Expenses)
    # ------------------------------------------------------------------
    @staticmethod
    def expenses_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_id=None,
        currency: str | None = None,
        expense_category_id=None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        _assert_reports_permission(membership)
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"

        TreasurySetupService.ensure_defaults(company=company)
        all_cats = list(
            ExpenseCategory.objects.for_company(company).filter(is_active=True).order_by("code")
        )

        qs = (
            TreasuryVoucher.objects.for_company(company)
            .filter(
                voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
                status=TreasuryVoucher.Status.POSTED,
            )
            .select_related("branch", "cash_account", "expense_category", "journal_entry")
            .order_by("-voucher_date", "-created_at")
        )
        if eff_branch_ids is not None:
            qs = qs.filter(branch_id__in=eff_branch_ids)
        if date_from:
            qs = qs.filter(voucher_date__gte=date_from)
        if date_to:
            qs = qs.filter(voucher_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            qs = qs.filter(currency=curr_filter)
        if expense_category_id:
            qs = qs.filter(expense_category_id=expense_category_id)

        by_cat: dict[str, dict] = {}
        total_iqd = ZERO
        total_usd = ZERO
        items = []

        for v in qs:
            cid = str(v.expense_category_id) if v.expense_category_id else "UNCAT"
            cname = v.expense_category.name if v.expense_category else "أخرى"
            if cid not in by_cat:
                by_cat[cid] = {"category_id": cid, "category_name": cname, "count": 0, "total_iqd": ZERO, "total_usd": ZERO}
            by_cat[cid]["count"] += 1
            if v.currency == Currency.IQD:
                by_cat[cid]["total_iqd"] += v.amount
                total_iqd += v.amount
            else:
                by_cat[cid]["total_usd"] += v.amount
                total_usd += v.amount

            items.append(
                {
                    "id": str(v.id),
                    "voucher_number": v.voucher_number,
                    "voucher_date": v.voucher_date.isoformat(),
                    "branch_name": v.branch.name,
                    "cash_account_name": v.cash_account.name,
                    "expense_category_id": cid,
                    "expense_category_name": cname,
                    "currency": v.currency,
                    "amount": _q2(v.amount),
                    "description": v.description,
                    "journal_entry_id": str(v.journal_entry_id) if v.journal_entry_id else None,
                    "journal_entry_number": v.journal_entry.entry_number if v.journal_entry_id else None,
                }
            )

        # Include GL-only operating expenses & inventory variance (5103 + 5105)
        # so Expenses Report matches P&L and Trial Balance (5103 + 5105) to the exact fil.
        if not expense_category_id or str(expense_category_id) in ("GL_OTHER", "INVENTORY_VARIANCE"):
            voucher_je_ids = {v.journal_entry_id for v in qs if v.journal_entry_id}
            gl_exp_qs = (
                JournalLine.objects.filter(
                    entry__company=company,
                    entry__status__in=POSTED_STATUSES,
                    account__system_code__in=["EXPENSES", "INVENTORY_VARIANCE"],
                )
                .exclude(entry_id__in=voucher_je_ids)
                .select_related("entry", "entry__branch", "account")
                .order_by("-entry__entry_date", "-entry__created_at")
            )
            if eff_branch_ids is not None:
                gl_exp_qs = gl_exp_qs.filter(entry__branch_id__in=eff_branch_ids)
            if date_from:
                gl_exp_qs = gl_exp_qs.filter(entry__entry_date__gte=date_from)
            if date_to:
                gl_exp_qs = gl_exp_qs.filter(entry__entry_date__lte=date_to)
            if curr_filter in (Currency.IQD, Currency.USD):
                gl_exp_qs = gl_exp_qs.filter(entry__currency=curr_filter)

            for ln in gl_exp_qs:
                net_amt = (ln.debit - ln.credit) if ln.entry.currency == Currency.USD else (ln.debit_iqd - ln.credit_iqd)
                if net_amt == ZERO:
                    continue
                is_var = ln.account.system_code == "INVENTORY_VARIANCE"
                cid = "INVENTORY_VARIANCE" if is_var else "GL_OTHER"
                cname = "عجز/زيادة المخزون (5106)" if is_var else "مصروفات وتسويات أخرى (قيود)"
                if expense_category_id and str(expense_category_id) != cid:
                    continue
                if cid not in by_cat:
                    by_cat[cid] = {"category_id": cid, "category_name": cname, "count": 0, "total_iqd": ZERO, "total_usd": ZERO}
                by_cat[cid]["count"] += 1
                if ln.entry.currency == Currency.USD:
                    by_cat[cid]["total_usd"] += net_amt
                    total_usd += net_amt
                else:
                    by_cat[cid]["total_iqd"] += net_amt
                    total_iqd += net_amt
                items.append(
                    {
                        "id": str(ln.id),
                        "voucher_number": ln.entry.source_reference or ln.entry.entry_number,
                        "voucher_date": ln.entry.entry_date.isoformat(),
                        "branch_name": ln.entry.branch.name,
                        "cash_account_name": "قيد محاسبي (عجز/زيادة مخزون)" if is_var else "قيد محاسبي (تسويات)",
                        "expense_category_id": cid,
                        "expense_category_name": cname,
                        "currency": ln.entry.currency,
                        "amount": _q2(net_amt),
                        "description": ln.description or ln.entry.description,
                        "journal_entry_id": str(ln.entry_id),
                        "journal_entry_number": ln.entry.entry_number,
                    }
                )

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "branch_id": _branch_id_display(eff_branch_ids),
            "currency_filter": curr_filter,
            "categories": [{"id": str(c.id), "code": c.code, "name": c.name} for c in all_cats],
            "by_category": [
                {
                    "category_id": c["category_id"],
                    "category_name": c["category_name"],
                    "count": c["count"],
                    "total_iqd": _q2(c["total_iqd"]),
                    "total_usd": _q2(c["total_usd"]),
                }
                for c in by_cat.values()
            ],
            "totals": {
                "count": len(items),
                "total_iqd": _q2(total_iqd),
                "total_usd": _q2(total_usd),
            },
            "expenses": items,
        }

    # ------------------------------------------------------------------
    # 9) Dashboard Summary (Real Company & Branch Data for Dashboard Pro)
    # ------------------------------------------------------------------
    @staticmethod
    def dashboard_summary(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id=None,
        active_branch=None,
        branch_view_mode: str = "ALL",
    ) -> dict:
        eff_branch_ids = _resolve_branch_ids(
            company=company,
            membership=membership,
            branch_id=branch_id,
            active_branch=active_branch,
            branch_view_mode=branch_view_mode,
        )

        # 1) System account balances (Sales, Sales Allowances, AR, AP) + Sales Chart series
        #    Single source of truth matching Sales Report & P&L Net Sales
        sys_accounts = {
            a.system_code: a
            for a in Account.objects.for_company(company).filter(
                system_code__in=["SALES", "SALES_ALLOWANCES", "AR", "AP"]
            )
        }
        acc_balances = {"SALES": ZERO, "SALES_ALLOWANCES": ZERO, "AR": ZERO, "AP": ZERO}
        acc_balances_usd = {"AR": ZERO, "AP": ZERO}
        sales_gross_iqd = ZERO
        sales_returns_iqd = ZERO
        sales_by_date: dict[str, dict] = {}
        if sys_accounts:
            lines_qs = JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
                account_id__in=[a.id for a in sys_accounts.values()],
            ).select_related("account", "entry")
            if eff_branch_ids is not None:
                lines_qs = lines_qs.filter(entry__branch_id__in=eff_branch_ids)
            for ln in lines_qs:
                code = ln.account.system_code
                if code not in acc_balances:
                    continue
                if ln.account.normal_balance == Account.NormalBalance.CREDIT:
                    delta = ln.credit_iqd - ln.debit_iqd
                    delta_native = ln.credit - ln.debit
                else:
                    delta = ln.debit_iqd - ln.credit_iqd
                    delta_native = ln.debit - ln.credit
                acc_balances[code] += delta
                if code in acc_balances_usd and ln.entry.currency == Currency.USD:
                    acc_balances_usd[code] += delta_native
                if code == "SALES":
                    if ln.entry.entry_type == JournalEntry.EntryType.REVERSAL:
                        sales_gross_iqd += ln.credit_iqd - ln.debit_iqd
                    else:
                        if ln.credit_iqd > ZERO:
                            sales_gross_iqd += ln.credit_iqd
                        if ln.debit_iqd > ZERO:
                            sales_returns_iqd += ln.debit_iqd
                    d_key = ln.entry.entry_date.isoformat()
                    if d_key not in sales_by_date:
                        sales_by_date[d_key] = {
                            "date": d_key,
                            "total_iqd": ZERO,
                            "total_usd": ZERO,
                            "count": 0,
                        }
                    sales_by_date[d_key]["total_iqd"] += delta
                    sales_by_date[d_key]["count"] += 1
                elif code == "SALES_ALLOWANCES":
                    # Attribute allowance to its linked invoice date when available so sales chart
                    # never draws a misleading standalone negative bar on an adjustment-only day.
                    d_key = ln.entry.entry_date.isoformat()
                    if ln.entry.source_module == "ADJUSTMENT_VOUCHER" and ln.entry.source_reference:
                        from apps.contacts.models import AdjustmentVoucher
                        av_inv_date = (
                            AdjustmentVoucher.objects.filter(
                                company=company,
                                voucher_number=ln.entry.source_reference,
                                sales_invoice__isnull=False,
                            )
                            .values_list("sales_invoice__invoice_date", flat=True)
                            .first()
                        )
                        if av_inv_date:
                            d_key = av_inv_date.isoformat()
                    if d_key not in sales_by_date:
                        sales_by_date[d_key] = {
                            "date": d_key,
                            "total_iqd": ZERO,
                            "total_usd": ZERO,
                            "count": 0,
                        }
                    # SALES_ALLOWANCES is a contra-revenue (debit normal): reduces net sales
                    sales_by_date[d_key]["total_iqd"] -= (ln.debit_iqd - ln.credit_iqd)

        # 2) Purchases total from posted / partially returned PurchaseInvoice documents
        pur_qs = PurchaseInvoice.objects.for_company(company).exclude(
            status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED]
        )
        if eff_branch_ids is not None:
            pur_qs = pur_qs.filter(branch_id__in=eff_branch_ids)
        purchases_iqd = ZERO
        purchases_usd = ZERO
        purchases_count = 0
        for pinv in pur_qs:
            purchases_count += 1
            if pinv.currency == Currency.USD:
                purchases_usd += pinv.total_amount
            else:
                purchases_iqd += pinv.total_amount

        # 3) Latest Sales Invoices + Sales Chart (aligned 100% with SALES KPI balance)
        sales_inv_qs = (
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .select_related("branch")
            .order_by("-invoice_date", "-created_at")
        )
        if eff_branch_ids is not None:
            sales_inv_qs = sales_inv_qs.filter(branch_id__in=eff_branch_ids)

        sales_total_usd = ZERO
        sales_count = 0
        latest_invoices = []

        for idx, inv in enumerate(sales_inv_qs):
            sales_count += 1
            d_key = inv.invoice_date.isoformat()
            if inv.currency == Currency.USD:
                sales_total_usd += inv.total_amount

            if idx < 6:
                latest_invoices.append(
                    {
                        "id": str(inv.id),
                        "invoice_number": inv.invoice_number,
                        "invoice_date": d_key,
                        "customer_name": inv.customer_name,
                        "branch_name": inv.branch.name,
                        "currency": inv.currency,
                        "total_amount": _q2(inv.total_amount),
                        "paid_amount": _q2(inv.paid_amount),
                        "remaining_amount": _q2(inv.remaining_amount),
                        "status": inv.status,
                        "is_pos": inv.is_pos,
                    }
                )

        # Net Sales = SALES (credit-debit) - SALES_ALLOWANCES (debit-credit)
        sales_allowances_iqd = acc_balances["SALES_ALLOWANCES"]
        sales_total_iqd = acc_balances["SALES"] - sales_allowances_iqd
        sales_series = [
            {
                "date": item["date"],
                "total_iqd": _q2(item["total_iqd"]),
                "total_usd": _q2(item["total_usd"]),
                "count": item["count"],
            }
            for item in sorted(sales_by_date.values(), key=lambda x: x["date"])[-14:]
            if item["total_iqd"] != ZERO or item["total_usd"] != ZERO
        ]

        # 4) Expenses chart (Treasury EXPENSE vouchers + GL-only EXPENSES 5103 & INVENTORY_VARIANCE 5106)
        #    Single source of truth matching Expenses List, Expenses Report, P&L, and Trial Balance!
        TreasurySetupService.ensure_defaults(company=company)
        exp_qs = (
            TreasuryVoucher.objects.for_company(company)
            .filter(
                voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
                status=TreasuryVoucher.Status.POSTED,
            )
            .select_related("expense_category")
        )
        if eff_branch_ids is not None:
            exp_qs = exp_qs.filter(branch_id__in=eff_branch_ids)

        exp_by_cat: dict[str, dict] = {}
        exp_total_iqd = ZERO
        exp_total_usd = ZERO
        exp_count = 0
        voucher_je_ids = set()
        for v in exp_qs:
            exp_count += 1
            if v.journal_entry_id:
                voucher_je_ids.add(v.journal_entry_id)
            cid = str(v.expense_category_id) if v.expense_category_id else "UNCAT"
            cname = v.expense_category.name if v.expense_category else "أخرى"
            if cid not in exp_by_cat:
                exp_by_cat[cid] = {
                    "category_id": cid,
                    "category_name": cname,
                    "total_iqd": ZERO,
                    "total_usd": ZERO,
                    "count": 0,
                }
            exp_by_cat[cid]["count"] += 1
            if v.currency == Currency.USD:
                exp_by_cat[cid]["total_usd"] += v.amount
                exp_total_usd += v.amount
            else:
                exp_by_cat[cid]["total_iqd"] += v.amount
                exp_total_iqd += v.amount

        gl_exp_qs = (
            JournalLine.objects.filter(
                entry__company=company,
                entry__status__in=POSTED_STATUSES,
                account__system_code__in=["EXPENSES", "INVENTORY_VARIANCE"],
            )
            .exclude(entry_id__in=voucher_je_ids)
            .select_related("entry", "account")
        )
        if eff_branch_ids is not None:
            gl_exp_qs = gl_exp_qs.filter(entry__branch_id__in=eff_branch_ids)
        for ln in gl_exp_qs:
            net_amt = ln.debit_iqd - ln.credit_iqd
            if net_amt == ZERO:
                continue
            is_var = ln.account.system_code == "INVENTORY_VARIANCE"
            cid = "INVENTORY_VARIANCE" if is_var else "GL_OTHER"
            cname = "عجز/زيادة المخزون (5106)" if is_var else "مصروفات وتسويات أخرى (قيود)"
            if cid not in exp_by_cat:
                exp_by_cat[cid] = {
                    "category_id": cid,
                    "category_name": cname,
                    "total_iqd": ZERO,
                    "total_usd": ZERO,
                    "count": 0,
                }
            exp_by_cat[cid]["count"] += 1
            exp_by_cat[cid]["total_iqd"] += net_amt
            exp_total_iqd += net_amt
            exp_count += 1

        expenses_categories = [
            {
                "category_id": c["category_id"],
                "category_name": c["category_name"],
                "total_iqd": _q2(c["total_iqd"]),
                "total_usd": _q2(c["total_usd"]),
                "count": c["count"],
            }
            for c in sorted(
                exp_by_cat.values(),
                key=lambda x: (x["total_iqd"], x["total_usd"]),
                reverse=True,
            )
            if c["total_iqd"] != ZERO or c["total_usd"] != ZERO
        ]

        # 5) Low stock products + canonical Inventory Value — single source of truth
        low_stock_products = []
        total_active_products = 0
        inventory_value_iqd = ZERO
        if membership_has_permission(membership, "inventory.view"):
            inv_data = ProductService.list_products_with_stock(
                company=company,
                membership=membership,
                branch_ids=eff_branch_ids,
            )
            inventory_value_iqd = Decimal(str(inv_data.get("total_inventory_value_iqd", "0")))
            warehouses = inv_data["warehouses"]
            allowed_wh_ids = {w["id"] for w in warehouses}

            for p in inv_data["products"]:
                if not p.get("is_active", True):
                    continue
                total_active_products += 1
                wh_stocks = [
                    ws for ws in p["warehouse_stocks"] if ws["warehouse_id"] in allowed_wh_ids
                ]
                wh_qtys = [Decimal(str(ws["quantity"])) for ws in wh_stocks]
                qty_sum = sum(wh_qtys, ZERO)
                reorder = Decimal(str(p.get("reorder_level", "0")))
                st = InventoryAnalyticsService.evaluate_stock_status(qty_sum, reorder, wh_qtys)
                if st in ("OUT_OF_STOCK", "LOW_STOCK"):
                    low_stock_products.append(
                        {
                            "id": p["id"],
                            "sku": p["code"],
                            "code": p["code"],
                            "name": p["name"],
                            "unit_name": p.get("base_unit_name", ""),
                            "quantity": _q2(qty_sum),
                            "reorder_level": _q2(reorder),
                            "status": st,
                        }
                    )

        # 6) Recent journal entries (latest 5)
        entries_qs = (
            JournalEntry.objects.for_company(company)
            .select_related("branch")
            .prefetch_related("lines")
            .order_by("-entry_date", "-created_at")
        )
        if eff_branch_ids is not None:
            entries_qs = entries_qs.filter(branch_id__in=eff_branch_ids)
        recent_entries = [
            {
                "id": str(e.id),
                "entry_number": e.entry_number,
                "entry_date": e.entry_date.isoformat(),
                "branch_name": e.branch.name,
                "currency": e.currency,
                "total_debit": _q2(sum((ln.debit for ln in e.lines.all()), ZERO)),
                "status": e.status,
                "description": e.description,
            }
            for e in entries_qs[:5]
        ]

        # Align Dashboard AR/AP KPIs 100% with Trial Balance & Customers/Suppliers lists
        ar_kpi_iqd = acc_balances["AR"]
        ap_kpi_iqd = acc_balances["AP"]
        ar_kpi_usd = acc_balances_usd["AR"]
        ap_kpi_usd = acc_balances_usd["AP"]
        if membership_has_permission(membership, "contacts.view"):
            cust_list = ContactService.list_contacts(
                company=company,
                membership=membership,
                contact_type="CUSTOMER",
                branch_ids=eff_branch_ids,
            )
            supp_list = ContactService.list_contacts(
                company=company,
                membership=membership,
                contact_type="SUPPLIER",
                branch_ids=eff_branch_ids,
            )
            ar_kpi_iqd = Decimal(cust_list["summary"]["total_balance_iqd"])
            ap_kpi_iqd = Decimal(supp_list["summary"]["total_balance_iqd"])
            ar_kpi_usd = Decimal(cust_list["summary"]["total_balance_usd"])
            ap_kpi_usd = Decimal(supp_list["summary"]["total_balance_usd"])

        return {
            "branch_id": _branch_id_display(eff_branch_ids),
            "kpis": {
                "sales_iqd": _q2(sales_total_iqd),
                "sales_gross_iqd": _q2(sales_gross_iqd),
                "sales_returns_iqd": _q2(sales_returns_iqd),
                "sales_allowances_iqd": _q2(sales_allowances_iqd),
                "sales_label": sys_accounts["SALES"].name if "SALES" in sys_accounts else None,
                "purchases_iqd": _q2(purchases_iqd),
                "purchases_usd": _q2(purchases_usd),
                "purchases_count": purchases_count,
                "ap_iqd": _q2(ap_kpi_iqd),
                "ap_usd": _q2(ap_kpi_usd),
                "ap_label": sys_accounts["AP"].name if "AP" in sys_accounts else None,
                "ar_iqd": _q2(ar_kpi_iqd),
                "ar_usd": _q2(ar_kpi_usd),
                "ar_label": sys_accounts["AR"].name if "AR" in sys_accounts else None,
                "inventory_value_iqd": _q2(inventory_value_iqd),
            },
            "sales_chart": {
                "total_iqd": _q2(sales_total_iqd),
                "total_usd": _q2(sales_total_usd),
                "count": sales_count,
                "series": sales_series,
            },
            "expenses_chart": {
                "total_iqd": _q2(exp_total_iqd),
                "total_usd": _q2(exp_total_usd),
                "count": exp_count,
                "categories": expenses_categories,
            },
            "latest_invoices": latest_invoices,
            "low_stock": {
                "total_active_products": total_active_products,
                "count": len(low_stock_products),
                "items": low_stock_products[:6],
            },
            "recent_entries": recent_entries,
        }
