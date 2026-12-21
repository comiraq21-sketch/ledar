from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry
from apps.accounting.services import ChartOfAccountsService
from apps.audit.models import AuditLog
from apps.tenants.models import Branch, Company, CompanyMembership


class LedarAccountingPhase02TestSuite(TestCase):
    def setUp(self):
        self.password = "AccountingTest#2026!"

        # Company A
        self.company_a = Company.objects.create(name="TEST Company A", code="ACC-A")
        self.branch_bgw = Branch.objects.create(company=self.company_a, name="TEST Baghdad", code="BGW")
        self.branch_bsr = Branch.objects.create(company=self.company_a, name="TEST Basra", code="BSR")
        ChartOfAccountsService.ensure_default_chart(company=self.company_a)

        # Company B
        self.company_b = Company.objects.create(name="TEST Company B", code="ACC-B")
        self.branch_b = Branch.objects.create(company=self.company_b, name="TEST Erbil", code="EBL")
        ChartOfAccountsService.ensure_default_chart(company=self.company_b)

        def make_user(email, role, company, scope, branch=None):
            u = User.objects.create_user(email=email, password=self.password, full_name=email)
            CompanyMembership.objects.create(
                company=company,
                user=u,
                role=role,
                branch_scope=scope,
                assigned_branch=branch,
            )
            return u

        self.owner_a = make_user("owner@a.test", CompanyMembership.Role.OWNER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.accountant_bsr = make_user("acc.bsr@a.test", CompanyMembership.Role.ACCOUNTANT, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bsr)
        self.cashier_a = make_user("cashier@a.test", CompanyMembership.Role.CASHIER, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bgw)
        self.warehouse_a = make_user("warehouse@a.test", CompanyMembership.Role.WAREHOUSE_KEEPER, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bsr)
        self.viewer_a = make_user("viewer@a.test", CompanyMembership.Role.VIEWER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.owner_b = make_user("owner@b.test", CompanyMembership.Role.OWNER, self.company_b, CompanyMembership.BranchScope.ALL_BRANCHES)

        self.acc = {
            a.system_code: a
            for a in Account.objects.for_company(self.company_a).filter(system_code__isnull=False)
        }
        self.client = APIClient()

    def _login(self, email):
        self.client.post("/api/v1/auth/logout/")
        res = self.client.post(
            "/api/v1/auth/login/",
            {"email": email, "password": self.password},
            format="json",
        )
        self.assertEqual(res.status_code, 200)

    def _create_three_test_entries(self):
        today = date.today().isoformat()
        # 1. Manual IQD
        r1 = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "branch_id": str(self.branch_bgw.id),
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "TEST - Sale IQD",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": "1500000.00", "credit": "0.00", "movement_type": "RECEIPT"},
                    {"account_id": str(self.acc["AR"].id), "party_type": "CUSTOMER", "party_name": "TEST - أسواق الرافدين", "debit": "700000.00", "credit": "0.00", "movement_type": "SALE"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "2200000.00", "movement_type": "SALE"},
                ],
            },
            format="json",
        )
        self.assertEqual(r1.status_code, 201)

        # 2. Manual USD @ 1310
        r2 = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "branch_id": str(self.branch_bgw.id),
                "currency": "USD",
                "exchange_rate": "1310.000000",
                "entry_type": "MANUAL",
                "description": "TEST - Sale USD",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": "100.00", "credit": "0.00", "movement_type": "RECEIPT"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "100.00", "movement_type": "SALE"},
                ],
            },
            format="json",
        )
        self.assertEqual(r2.status_code, 201)

        # 3. Opening IQD
        r3 = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "branch_id": str(self.branch_bgw.id),
                "currency": "IQD",
                "entry_type": "OPENING",
                "description": "TEST - Opening Capital",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": "10000000.00", "credit": "0.00", "movement_type": "OPENING"},
                    {"account_id": str(self.acc["CAPITAL"].id), "debit": "0.00", "credit": "10000000.00", "movement_type": "OPENING"},
                ],
            },
            format="json",
        )
        self.assertEqual(r3.status_code, 201)
        return r1.data, r2.data, r3.data

    def test_ac1_balances_and_ac5_daily_journal_currency_separation(self):
        self._login("owner@a.test")
        self._create_three_test_entries()

        # AC #1: Verify exact Chart of Accounts balances in IQD equivalent
        res = self.client.get("/api/v1/accounting/accounts/")
        self.assertEqual(res.status_code, 200)
        by_sys = {a["system_code"]: a for a in res.data if a["system_code"]}
        self.assertEqual(Decimal(by_sys["CASH"]["balance_iqd"]), Decimal("11631000.00"))
        self.assertEqual(Decimal(by_sys["AR"]["balance_iqd"]), Decimal("700000.00"))
        self.assertEqual(Decimal(by_sys["SALES"]["balance_iqd"]), Decimal("2331000.00"))
        self.assertEqual(Decimal(by_sys["CAPITAL"]["balance_iqd"]), Decimal("10000000.00"))

        # AC #5: Daily journal keeps IQD and USD separate
        today = date.today().isoformat()
        dj = self.client.get(f"/api/v1/accounting/daily-journal/?date={today}")
        self.assertEqual(dj.status_code, 200)
        self.assertEqual(dj.data["entries_count"], 3)
        self.assertEqual(dj.data["movements_count"], 7)
        self.assertEqual(Decimal(dj.data["totals"]["iqd_debit"]), Decimal("12200000.00"))
        self.assertEqual(Decimal(dj.data["totals"]["iqd_credit"]), Decimal("12200000.00"))
        self.assertEqual(Decimal(dj.data["totals"]["usd_debit"]), Decimal("100.00"))
        self.assertEqual(Decimal(dj.data["totals"]["usd_credit"]), Decimal("100.00"))
        self.assertEqual(Decimal(dj.data["totals"]["cash_balance_iqd"]), Decimal("11631000.00"))

    def test_ac2_reject_unbalanced_group_inactive_and_float(self):
        self._login("owner@a.test")
        today = date.today().isoformat()

        # Unbalanced entry rejected on post
        res_unbal = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "Unbalanced",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": "1000.00", "credit": "0.00"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "900.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(res_unbal.status_code, 400)
        self.assertEqual(res_unbal.data["code"], "ENTRY_UNBALANCED")

        # Posting to group/summary account (1100 CURRENT_ASSETS) rejected
        res_group = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "Group account",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CURRENT_ASSETS"].id), "debit": "1000.00", "credit": "0.00"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "1000.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(res_group.status_code, 400)
        self.assertEqual(res_group.data["code"], "ACCOUNT_NOT_POSTABLE")

        # Create & deactivate a custom account -> posting rejected
        created = self.client.post(
            "/api/v1/accounting/accounts/",
            {
                "code": "5199",
                "name": "TEST Temp Expense",
                "parent_id": str(self.acc["EXPENSE_ROOT"].id),
                "account_type": "EXPENSE",
                "normal_balance": "DEBIT",
                "is_postable": True,
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201)
        temp_id = created.data["id"]
        self.client.patch(f"/api/v1/accounting/accounts/{temp_id}/", {"is_active": False}, format="json")

        res_inactive = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "Inactive account",
                "auto_post": True,
                "lines": [
                    {"account_id": temp_id, "debit": "1000.00", "credit": "0.00"},
                    {"account_id": str(self.acc["CASH"].id), "debit": "0.00", "credit": "1000.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(res_inactive.status_code, 400)
        self.assertEqual(res_inactive.data["code"], "ACCOUNT_INACTIVE")

        # Float rejected
        res_float = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "Float test",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": 100.5, "credit": "0.00"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "100.50"},
                ],
            },
            format="json",
        )
        self.assertEqual(res_float.status_code, 400)

    def test_ac3_immutable_posted_entry_and_single_reversal(self):
        self._login("owner@a.test")
        e1, _, _ = self._create_three_test_entries()
        eid = e1["id"]

        # Posted entry cannot be edited or deleted
        self.assertEqual(
            self.client.patch(f"/api/v1/accounting/entries/{eid}/", {"description": "Tamper"}, format="json").status_code,
            400,
        )
        self.assertEqual(self.client.delete(f"/api/v1/accounting/entries/{eid}/").status_code, 400)

        # System account cannot be deleted or have code changed
        self.assertEqual(self.client.delete(f"/api/v1/accounting/accounts/{self.acc['CASH'].id}/").status_code, 400)
        self.assertEqual(
            self.client.patch(f"/api/v1/accounting/accounts/{self.acc['CASH'].id}/", {"code": "9999"}, format="json").status_code,
            400,
        )

        # Reverse e1 -> balances return to pre-e1 values (Cash = 10,131,000, AR = 0, Sales = 131,000)
        rev = self.client.post(f"/api/v1/accounting/entries/{eid}/reverse/", {}, format="json")
        self.assertEqual(rev.status_code, 201)
        self.assertEqual(rev.data["entry_type"], "REVERSAL")
        self.assertEqual(rev.data["status"], "POSTED")

        # Original is now REVERSED and cannot be reversed a second time
        orig_after = self.client.get(f"/api/v1/accounting/entries/{eid}/")
        self.assertEqual(orig_after.data["status"], "REVERSED")
        rev2 = self.client.post(f"/api/v1/accounting/entries/{eid}/reverse/", {}, format="json")
        self.assertEqual(rev2.status_code, 400)
        self.assertEqual(rev2.data["code"], "ALREADY_REVERSED")

        # Verify balances restored to pre-e1 state
        accounts = self.client.get("/api/v1/accounting/accounts/").data
        by_sys = {a["system_code"]: a for a in accounts if a["system_code"]}
        self.assertEqual(Decimal(by_sys["CASH"]["balance_iqd"]), Decimal("10131000.00"))
        self.assertEqual(Decimal(by_sys["AR"]["balance_iqd"]), Decimal("0.00"))
        self.assertEqual(Decimal(by_sys["SALES"]["balance_iqd"]), Decimal("131000.00"))

        # Audit log recorded creation, posting, and reversal
        self.assertTrue(AuditLog.objects.filter(company=self.company_a, action=AuditLog.Action.JOURNAL_POSTED).exists())
        self.assertTrue(AuditLog.objects.filter(company=self.company_a, action=AuditLog.Action.JOURNAL_REVERSED).exists())

    def test_ac4_rbac_branch_scope_and_tenant_isolation(self):
        self._login("owner@a.test")
        e1, _, _ = self._create_three_test_entries()
        eid = e1["id"]

        # Cashier & Warehouse Keeper completely blocked from accounting API
        for email in ("cashier@a.test", "warehouse@a.test"):
            self._login(email)
            self.assertEqual(self.client.get("/api/v1/accounting/accounts/").status_code, 403)
            self.assertEqual(self.client.get("/api/v1/accounting/entries/").status_code, 403)
            self.assertEqual(self.client.get("/api/v1/accounting/daily-journal/").status_code, 403)

        # Viewer can read but cannot write
        self._login("viewer@a.test")
        self.assertEqual(self.client.get("/api/v1/accounting/accounts/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/accounting/entries/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/accounting/daily-journal/").status_code, 200)
        self.assertEqual(self.client.post(f"/api/v1/accounting/entries/{eid}/reverse/", {}, format="json").status_code, 403)

        # Single-branch Accountant (Basra) cannot see or reverse Baghdad entry
        self._login("acc.bsr@a.test")
        self.assertEqual(len(self.client.get("/api/v1/accounting/entries/").data), 0)
        self.assertEqual(self.client.get(f"/api/v1/accounting/entries/{eid}/").status_code, 404)
        self.assertEqual(self.client.post(f"/api/v1/accounting/entries/{eid}/reverse/", {}, format="json").status_code, 404)

        # Company B Owner cannot see Company A entries or accounts
        self._login("owner@b.test")
        self.assertEqual(len(self.client.get("/api/v1/accounting/entries/").data), 0)
        self.assertEqual(self.client.get(f"/api/v1/accounting/entries/{eid}/").status_code, 404)
