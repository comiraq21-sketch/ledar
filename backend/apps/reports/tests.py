from datetime import date
from decimal import Decimal
from django.test import TestCase
from apps.accounting.models import Account, JournalEntry
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.accounts.models import User
from apps.core.exceptions import PermissionDeniedError
from apps.reports.services import ReportsService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.treasury.models import CashBankAccount, ExpenseCategory, TreasuryVoucher
from apps.treasury.services import TreasurySetupService, TreasuryVoucherService


class ReportsPhase08Tests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(email="owner.rep@test.local", password="Password123456!", full_name="Owner")
        self.cashier = User.objects.create_user(email="cashier.rep@test.local", password="Password123456!", full_name="Cashier")
        self.company = Company.objects.create(name="Rep Co", code="REP-CO", base_currency=Currency.IQD)
        self.br_bgw = Branch.objects.create(company=self.company, name="Baghdad", code="BGW")
        self.br_bsr = Branch.objects.create(company=self.company, name="Basra", code="BSR")
        self.owner_m = CompanyMembership.objects.create(
            user=self.owner,
            company=self.company,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.cashier_m = CompanyMembership.objects.create(
            user=self.cashier,
            company=self.company,
            role=CompanyMembership.Role.CASHIER,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH,
            assigned_branch=self.br_bgw,
        )
        ChartOfAccountsService.ensure_default_chart(company=self.company, actor=self.owner)
        TreasurySetupService.ensure_defaults(company=self.company, actor=self.owner)

        cash_acc = Account.objects.for_company(self.company).get(system_code="CASH")
        cap_acc = Account.objects.for_company(self.company).get(system_code="CAPITAL")
        JournalEntryService.create_system_entry(
            company=self.company,
            branch=self.br_bgw,
            entry_date=date(2026, 12, 20),
            currency=Currency.IQD,
            exchange_rate=Decimal("1.000000"),
            entry_type=JournalEntry.EntryType.OPENING,
            description="Opening capital",
            source_module="TEST_OPENING",
            source_reference="REP-OPN-1",
            lines=[
                {"account_id": cash_acc.id, "debit": Decimal("1000000.00"), "credit": Decimal("0.00")},
                {"account_id": cap_acc.id, "debit": Decimal("0.00"), "credit": Decimal("1000000.00")},
            ],
            actor=self.owner,
        )
        bgw_safe = CashBankAccount.objects.for_company(self.company).get(
            branch=self.br_bgw, kind=CashBankAccount.AccountKind.CASHBOX, currency=Currency.IQD, is_default=True
        )
        rent = ExpenseCategory.objects.for_company(self.company).get(code="RENT")
        TreasuryVoucherService.create_voucher(
            company=self.company,
            membership=self.owner_m,
            voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
            voucher_date=date(2026, 12, 21),
            cash_account_id=bgw_safe.id,
            amount="100000.00",
            expense_category_id=rent.id,
            description="Rent Dec",
            actor=self.owner,
        )

    def test_trial_balance_pnl_expenses_empty_period_and_rbac(self):
        tb = ReportsService.trial_balance(company=self.company, membership=self.owner_m)
        self.assertTrue(tb["totals"]["is_balanced"])
        self.assertEqual(tb["totals"]["difference"], "0.00")
        self.assertEqual(tb["totals"]["total_debit"], "1100000.00")
        self.assertEqual(tb["totals"]["total_credit"], "1100000.00")

        pnl = ReportsService.profit_loss(company=self.company, membership=self.owner_m)
        self.assertEqual(pnl["total_expenses"], "100000.00")
        self.assertEqual(pnl["net_profit"], "-100000.00")

        exp = ReportsService.expenses_report(company=self.company, membership=self.owner_m)
        self.assertEqual(exp["totals"]["total_iqd"], "100000.00")
        self.assertEqual(len(exp["categories"]), 5)

        cb = ReportsService.cash_banks_report(company=self.company, membership=self.owner_m)
        self.assertEqual(cb["totals_by_currency"]["IQD"]["balance"], "900000.00")

        debts = ReportsService.debts_report(company=self.company, membership=self.owner_m)
        self.assertIn("summary", debts)

        inv = ReportsService.inventory_report(company=self.company, membership=self.owner_m)
        self.assertIn("totals", inv)

        sales = ReportsService.sales_report(company=self.company, membership=self.owner_m)
        self.assertIn("totals_by_currency", sales)

        purch = ReportsService.purchases_report(company=self.company, membership=self.owner_m)
        self.assertIn("totals_by_currency", purch)

        # Empty period returns zero without error
        tb_empty = ReportsService.trial_balance(
            company=self.company, membership=self.owner_m, date_from=date(2020, 1, 1), date_to=date(2020, 1, 31)
        )
        self.assertEqual(tb_empty["totals"]["total_debit"], "0.00")
        self.assertTrue(tb_empty["totals"]["is_balanced"])

        # Cashier forbidden from viewing reports
        with self.assertRaises(PermissionDeniedError):
            ReportsService.trial_balance(company=self.company, membership=self.cashier_m)
