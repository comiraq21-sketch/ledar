from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.core.money import to_decimal, validate_positive_decimal
from apps.tenants.models import Branch, Company, CompanyMembership, ExchangeRate


class LedarFoundationTestSuite(TestCase):
    def setUp(self):
        self.password = "StrongPass#2026"

        # Company A
        self.company_a = Company.objects.create(name="TEST Company A", code="TEST-A")
        self.branch_a1 = Branch.objects.create(company=self.company_a, name="TEST Baghdad", code="BGW")
        self.branch_a2 = Branch.objects.create(company=self.company_a, name="TEST Basra", code="BSR")

        # Company B (isolated tenant)
        self.company_b = Company.objects.create(name="TEST Company B", code="TEST-B")
        self.branch_b1 = Branch.objects.create(company=self.company_b, name="TEST Erbil", code="EBL")

        # Users in Company A
        self.owner_a = User.objects.create_user(
            email="owner.a@test.local",
            password=self.password,
            full_name="TEST Owner A",
            preferred_language="ar",
        )
        CompanyMembership.objects.create(
            company=self.company_a,
            user=self.owner_a,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

        self.cashier_a = User.objects.create_user(
            email="cashier.a@test.local",
            password=self.password,
            full_name="TEST Cashier A",
            preferred_language="ar",
        )
        CompanyMembership.objects.create(
            company=self.company_a,
            user=self.cashier_a,
            role=CompanyMembership.Role.CASHIER,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH,
            assigned_branch=self.branch_a1,
        )

        self.viewer_a = User.objects.create_user(
            email="viewer.a@test.local",
            password=self.password,
            full_name="TEST Viewer A",
            preferred_language="en",
        )
        CompanyMembership.objects.create(
            company=self.company_a,
            user=self.viewer_a,
            role=CompanyMembership.Role.VIEWER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

        # User in Company B
        self.owner_b = User.objects.create_user(
            email="owner.b@test.local",
            password=self.password,
            full_name="TEST Owner B",
            preferred_language="ckb",
        )
        self.membership_b = CompanyMembership.objects.create(
            company=self.company_b,
            user=self.owner_b,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        ExchangeRate.objects.create(
            company=self.company_b,
            rate=Decimal("1400.000000"),
            effective_date=date(2026, 12, 20),
            created_by=self.owner_b,
        )

        # Multi-company user
        self.multi_user = User.objects.create_user(
            email="multi@test.local",
            password=self.password,
            full_name="TEST Multi User",
            preferred_language="ar",
        )
        CompanyMembership.objects.create(
            company=self.company_a,
            user=self.multi_user,
            role=CompanyMembership.Role.ACCOUNTANT,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        CompanyMembership.objects.create(
            company=self.company_b,
            user=self.multi_user,
            role=CompanyMembership.Role.VIEWER,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH,
            assigned_branch=self.branch_b1,
        )

        self.client = APIClient()

    def _login(self, email, password=None, remember_me=False):
        return self.client.post(
            "/api/v1/auth/login/",
            {"email": email, "password": password or self.password, "remember_me": remember_me},
            format="json",
        )

    def test_ac1_strict_multi_tenant_isolation(self):
        res = self._login("owner.a@test.local")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["active_company"]["code"], "TEST-A")

        # Cannot access Company B branch by direct UUID
        res_branch = self.client.get(f"/api/v1/tenants/branches/{self.branch_b1.id}/")
        self.assertEqual(res_branch.status_code, 404)

        # Cannot modify Company B branch
        res_patch_branch = self.client.patch(
            f"/api/v1/tenants/branches/{self.branch_b1.id}/",
            {"name": "Hacked"},
            format="json",
        )
        self.assertEqual(res_patch_branch.status_code, 404)

        # Cannot switch to Company B
        res_switch_co = self.client.post(
            "/api/v1/auth/select-company/",
            {"company_id": str(self.company_b.id)},
            format="json",
        )
        self.assertEqual(res_switch_co.status_code, 403)

        # Cannot switch to Company B branch
        res_switch_br = self.client.post(
            "/api/v1/auth/switch-branch/",
            {"branch_id": str(self.branch_b1.id)},
            format="json",
        )
        self.assertEqual(res_switch_br.status_code, 403)

        # Cannot see Company B exchange rates
        res_rates = self.client.get("/api/v1/tenants/exchange-rates/")
        self.assertEqual(res_rates.status_code, 200)
        self.assertEqual(len(res_rates.data), 0)

        # Cannot see or modify Company B users
        res_users = self.client.get("/api/v1/auth/users/")
        self.assertEqual(res_users.status_code, 200)
        emails = {u["email"] for u in res_users.data}
        self.assertNotIn("owner.b@test.local", emails)

        res_mod_user = self.client.patch(
            f"/api/v1/auth/users/{self.membership_b.id}/",
            {"role": "VIEWER"},
            format="json",
        )
        self.assertEqual(res_mod_user.status_code, 404)

    def test_multi_company_login_selection(self):
        res = self._login("multi@test.local")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data["requires_company_selection"])
        self.assertIsNone(res.data["active_company"])
        self.assertEqual(len(res.data["available_companies"]), 2)

        # Before selecting a company, tenant endpoints are blocked
        res_branches = self.client.get("/api/v1/tenants/branches/")
        self.assertEqual(res_branches.status_code, 403)

        # Select Company B
        res_select = self.client.post(
            "/api/v1/auth/select-company/",
            {"company_id": str(self.company_b.id)},
            format="json",
        )
        self.assertEqual(res_select.status_code, 200)
        self.assertFalse(res_select.data["requires_company_selection"])
        self.assertEqual(res_select.data["active_company"]["code"], "TEST-B")
        self.assertEqual(res_select.data["active_branch"]["code"], "EBL")
        self.assertEqual(res_select.data["role"], "VIEWER")

    def test_ac4_branch_switching_and_role_permissions(self):
        # Owner with ALL_BRANCHES can switch between Baghdad and Basra
        res = self._login("owner.a@test.local")
        self.assertEqual(res.status_code, 200)
        res_switch = self.client.post(
            "/api/v1/auth/switch-branch/",
            {"branch_id": str(self.branch_a2.id)},
            format="json",
        )
        self.assertEqual(res_switch.status_code, 200)
        self.assertEqual(res_switch.data["active_branch"]["code"], "BSR")

        # Verify session reflects Basra
        res_session = self.client.get("/api/v1/auth/session/")
        self.assertEqual(res_session.data["active_branch"]["code"], "BSR")
        self.client.post("/api/v1/auth/logout/")

        # Cashier with SINGLE_BRANCH (Baghdad) cannot switch to Basra
        res_cashier = self._login("cashier.a@test.local")
        self.assertEqual(res_cashier.status_code, 200)
        self.assertEqual(res_cashier.data["active_branch"]["code"], "BGW")
        res_denied = self.client.post(
            "/api/v1/auth/switch-branch/",
            {"branch_id": str(self.branch_a2.id)},
            format="json",
        )
        self.assertEqual(res_denied.status_code, 403)

        # Cashier cannot update company or create branch or update exchange rate
        self.assertEqual(
            self.client.patch("/api/v1/tenants/company/", {"name": "X"}, format="json").status_code,
            403,
        )
        self.assertEqual(
            self.client.post("/api/v1/tenants/branches/", {"name": "X", "code": "X"}, format="json").status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/tenants/exchange-rates/",
                {"rate": "1320.00", "effective_date": "2026-12-20"},
                format="json",
            ).status_code,
            403,
        )
        self.client.post("/api/v1/auth/logout/")

        # Viewer cannot mutate anything
        self._login("viewer.a@test.local")
        self.assertEqual(
            self.client.patch("/api/v1/tenants/company/", {"name": "Y"}, format="json").status_code,
            403,
        )
        self.assertEqual(
            self.client.post("/api/v1/tenants/branches/", {"name": "Y", "code": "Y"}, format="json").status_code,
            403,
        )
        self.assertEqual(self.client.get("/api/v1/audit/logs/").status_code, 403)

    def test_ac5_login_lockout_and_audit_logging(self):
        # 4 failed attempts -> 400 INVALID_CREDENTIALS
        for i in range(4):
            res = self._login("owner.a@test.local", password="WrongPassword!")
            self.assertEqual(res.status_code, 400)
            self.assertEqual(res.data["code"], "INVALID_CREDENTIALS")

        # 5th failed attempt -> 423 ACCOUNT_LOCKED
        res5 = self._login("owner.a@test.local", password="WrongPassword!")
        self.assertEqual(res5.status_code, 423)
        self.assertEqual(res5.data["code"], "ACCOUNT_LOCKED")
        self.assertGreater(res5.data["details"]["remaining_seconds"], 0)

        # 6th attempt even with CORRECT password -> still 423 ACCOUNT_LOCKED
        res6 = self._login("owner.a@test.local", password=self.password)
        self.assertEqual(res6.status_code, 423)
        self.assertEqual(res6.data["code"], "ACCOUNT_LOCKED")

        # Audit logs recorded
        self.assertTrue(AuditLog.objects.filter(action=AuditLog.Action.LOGIN_FAILED, actor=self.owner_a).exists())
        self.assertTrue(AuditLog.objects.filter(action=AuditLog.Action.LOGIN_LOCKED, actor=self.owner_a).exists())

    def test_decimal_only_enforcement(self):
        with self.assertRaises(ValueError):
            to_decimal(1310.5)
        self.assertEqual(validate_positive_decimal("1310.250000"), Decimal("1310.250000"))

        self._login("owner.a@test.local")
        # Float in JSON is rejected
        res_float = self.client.post(
            "/api/v1/tenants/exchange-rates/",
            {"rate": 1315.5, "effective_date": "2026-12-20"},
            format="json",
        )
        self.assertEqual(res_float.status_code, 400)

        # Decimal string is accepted and preserved exactly
        res_dec = self.client.post(
            "/api/v1/tenants/exchange-rates/",
            {"rate": "1315.250000", "effective_date": "2026-12-20"},
            format="json",
        )
        self.assertEqual(res_dec.status_code, 201)
        self.assertEqual(res_dec.data["rate"], "1315.250000")

    def test_language_preference_persistence(self):
        self._login("owner.a@test.local")
        res = self.client.patch("/api/v1/auth/language/", {"language": "ckb"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["preferred_language"], "ckb")

        res_session = self.client.get("/api/v1/auth/session/")
        self.assertEqual(res_session.data["user"]["preferred_language"], "ckb")

    def test_ac6_no_internal_details_in_404(self):
        res = self.client.get("/api/v1/does-not-exist/")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json()["code"], "NOT_FOUND")
        self.assertNotIn("Traceback", res.content.decode("utf-8"))
