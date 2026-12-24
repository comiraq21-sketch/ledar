from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.services import ChartOfAccountsService
from apps.inventory.models import Category, Product, UnitOfMeasure
from apps.inventory.services import InventoryMovementService, InventorySetupService, WarehouseService
from apps.tenants.models import Branch, Company, CompanyMembership


class LedarSalesPhase04TestSuite(TestCase):
    def setUp(self):
        self.password = "SalesTest#2026!"

        # Company A
        self.company_a = Company.objects.create(name="TEST Sales A", code="SAL-A")
        self.branch_bgw = Branch.objects.create(company=self.company_a, name="TEST Baghdad", code="BGW")
        self.branch_bsr = Branch.objects.create(company=self.company_a, name="TEST Basra", code="BSR")
        ChartOfAccountsService.ensure_default_chart(company=self.company_a)
        InventorySetupService.ensure_defaults(company=self.company_a)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company_a, branch=self.branch_bgw)
        self.wh_bsr = WarehouseService.ensure_default_warehouse_for_branch(company=self.company_a, branch=self.branch_bsr)

        # Company B
        self.company_b = Company.objects.create(name="TEST Sales B", code="SAL-B")
        self.branch_b = Branch.objects.create(company=self.company_b, name="TEST Erbil", code="EBL")
        ChartOfAccountsService.ensure_default_chart(company=self.company_b)
        InventorySetupService.ensure_defaults(company=self.company_b)

        def make_user(email, role, company, scope, branch=None):
            u = User.objects.create_user(email=email, password=self.password, full_name=email)
            m = CompanyMembership.objects.create(
                company=company, user=u, role=role, branch_scope=scope, assigned_branch=branch
            )
            return u, m

        self.owner_a, self.owner_m = make_user("owner@sal.test", CompanyMembership.Role.OWNER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.cashier_bgw, _ = make_user("cashier@sal.test", CompanyMembership.Role.CASHIER, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bgw)
        self.wh_keeper, _ = make_user("wh@sal.test", CompanyMembership.Role.WAREHOUSE_KEEPER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.viewer_a, _ = make_user("viewer@sal.test", CompanyMembership.Role.VIEWER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.owner_b, _ = make_user("owner@salb.test", CompanyMembership.Role.OWNER, self.company_b, CompanyMembership.BranchScope.ALL_BRANCHES)

        pcs = UnitOfMeasure.objects.for_company(self.company_a).get(code="PCS")
        cat = Category.objects.create(company=self.company_a, code="APPL", name="TEST Appliances")
        self.fridge = Product.objects.create(
            company=self.company_a, code="FR-14", name="TEST Fridge", category=cat, base_unit=pcs,
            retail_price_iqd=Decimal("850000.00"), wholesale_price_iqd=Decimal("800000.00"), reorder_level=Decimal("5.000"),
        )
        self.tv = Product.objects.create(
            company=self.company_a, code="TV-43", name="TEST TV", category=cat, base_unit=pcs,
            retail_price_iqd=Decimal("180000.00"), wholesale_price_iqd=Decimal("165000.00"), reorder_level=Decimal("10.000"),
        )

        # Seed starting stock matching end of Phase 03: BGW Fridge=17, TV=28; BSR Fridge=10, TV=0
        today = date.today()
        InventoryMovementService.post_opening_stock(
            company=self.company_a, membership=self.owner_m, warehouse_id=self.wh_bgw.id, doc_date=today,
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "17", "unit_cost_iqd": "700000"},
                {"product_id": str(self.tv.id), "quantity": "28", "unit_cost_iqd": "140000"},
            ],
            actor=self.owner_a,
        )
        InventoryMovementService.post_opening_stock(
            company=self.company_a, membership=self.owner_m, warehouse_id=self.wh_bsr.id, doc_date=today,
            lines=[{"product_id": str(self.fridge.id), "quantity": "10", "unit_cost_iqd": "700000"}],
            actor=self.owner_a,
        )
        self.client = APIClient()

    def _login(self, email):
        self.client.post("/api/v1/auth/logout/")
        res = self.client.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)

    def test_ac1_ac2_ac3_sales_flow_stock_and_accounting_math(self):
        self._login("owner@sal.test")
        today = date.today().isoformat()

        # 1. Invoice #1: Fridge x1 @ 850k + TV x2 @ 180k = 1,210k - 10k disc = 1,200k; Paid 800k, Remaining 400k
        r_inv = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today,
                "branch_id": str(self.branch_bgw.id),
                "warehouse_id": str(self.wh_bgw.id),
                "customer_name": "TEST - أسواق الرافدين",
                "currency": "IQD",
                "price_tier": "RETAIL",
                "discount_amount": "10000",
                "paid_amount": "800000",
                "auto_post": True,
                "lines": [
                    {"product_id": str(self.fridge.id), "quantity": "1", "unit_price": "850000"},
                    {"product_id": str(self.tv.id), "quantity": "2", "unit_price": "180000"},
                ],
            },
            format="json",
        )
        self.assertEqual(r_inv.status_code, 201)
        inv1 = r_inv.data
        self.assertEqual(Decimal(inv1["total_amount"]), Decimal("1200000.00"))
        self.assertEqual(Decimal(inv1["remaining_amount"]), Decimal("400000.00"))

        # AC #2: Verify Invoice #1 JE lines exact
        je1 = self.client.get(f"/api/v1/accounting/entries/{inv1['journal_entry_id']}/").data
        self.assertEqual(Decimal(je1["total_debit_iqd"]), Decimal("2180000.00"))
        self.assertEqual(Decimal(je1["total_credit_iqd"]), Decimal("2180000.00"))
        by_code_je1 = {l["account_code"]: (Decimal(l["debit_iqd"]), Decimal(l["credit_iqd"])) for l in je1["lines"]}
        self.assertEqual(by_code_je1["1101"], (Decimal("800000.00"), Decimal("0.00")))   # Cash
        self.assertEqual(by_code_je1["1103"], (Decimal("400000.00"), Decimal("0.00")))   # AR
        self.assertEqual(by_code_je1["4101"], (Decimal("0.00"), Decimal("1200000.00")))  # Sales
        self.assertEqual(by_code_je1["5102"], (Decimal("980000.00"), Decimal("0.00")))   # COGS
        self.assertEqual(by_code_je1["1104"], (Decimal("0.00"), Decimal("980000.00")))   # Inventory

        # 2. POS Sale: TV x1 @ 180k cash
        r_pos = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today,
                "branch_id": str(self.branch_bgw.id),
                "warehouse_id": str(self.wh_bgw.id),
                "currency": "IQD",
                "is_pos": True,
                "lines": [{"product_id": str(self.tv.id), "quantity": "1", "unit_price": "180000"}],
            },
            format="json",
        )
        self.assertEqual(r_pos.status_code, 201)

        # 3. Return TV x1 from Invoice #1 (Cash settlement)
        tv_line_id = [l["id"] for l in inv1["lines"] if l["product_code"] == "TV-43"][0]
        r_ret = self.client.post(
            "/api/v1/sales/returns/",
            {
                "invoice_id": inv1["id"],
                "return_date": today,
                "settlement_type": "CASH",
                "lines": [{"invoice_line_id": tv_line_id, "quantity": "1"}],
            },
            format="json",
        )
        self.assertEqual(r_ret.status_code, 201)

        # 4. Customer Receipt 150,000 on Invoice #1
        r_rcv = self.client.post(
            "/api/v1/sales/receipts/",
            {"receipt_date": today, "invoice_id": inv1["id"], "amount": "150000"},
            format="json",
        )
        self.assertEqual(r_rcv.status_code, 201)

        # AC #1: Verify Baghdad stock: Fridge=16, TV=26; Basra unchanged (Fridge=10, TV=0)
        prods = {p["code"]: p for p in self.client.get("/api/v1/inventory/products/?branch_id=ALL").data["products"]}
        fr_wh = {w["warehouse_id"]: Decimal(w["quantity"]) for w in prods["FR-14"]["warehouse_stocks"]}
        tv_wh = {w["warehouse_id"]: Decimal(w["quantity"]) for w in prods["TV-43"]["warehouse_stocks"]}
        self.assertEqual(fr_wh[str(self.wh_bgw.id)], Decimal("16.000"))
        self.assertEqual(fr_wh[str(self.wh_bsr.id)], Decimal("10.000"))
        self.assertEqual(tv_wh[str(self.wh_bgw.id)], Decimal("26.000"))
        self.assertEqual(tv_wh[str(self.wh_bsr.id)], Decimal("0.000"))

        # AC #3: Verify Net Sales = 1,200,000 & Remaining AR = 250,000
        accounts = {a["system_code"]: Decimal(a["balance_iqd"]) for a in self.client.get("/api/v1/accounting/accounts/").data if a["system_code"]}
        self.assertEqual(accounts["SALES"], Decimal("1200000.00"))
        self.assertEqual(accounts["AR"], Decimal("250000.00"))

        inv1_after = self.client.get(f"/api/v1/sales/invoices/{inv1['id']}/").data
        self.assertEqual(Decimal(inv1_after["remaining_amount"]), Decimal("250000.00"))
        self.assertEqual(inv1_after["status"], "PARTIALLY_RETURNED")

    def test_ac4_ac5_validations_immutability_rbac_and_isolation(self):
        self._login("owner@sal.test")
        today = date.today().isoformat()

        # Overselling rejected (20 > 17 available)
        r_over = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today, "branch_id": str(self.branch_bgw.id), "currency": "IQD", "auto_post": True,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "20", "unit_price": "850000"}],
            },
            format="json",
        )
        self.assertEqual(r_over.status_code, 400)
        self.assertEqual(r_over.data["code"], "INSUFFICIENT_STOCK")

        # Create valid posted invoice (Fridge x1 @ 850k, paid 500k, remaining 350k)
        inv = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today, "branch_id": str(self.branch_bgw.id), "currency": "IQD",
                "customer_name": "TEST Customer", "paid_amount": "500000", "auto_post": True,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "1", "unit_price": "850000"}],
            },
            format="json",
        ).data

        # Posted invoice immutable
        self.assertEqual(self.client.patch(f"/api/v1/sales/invoices/{inv['id']}/", {}, format="json").status_code, 400)
        self.assertEqual(self.client.delete(f"/api/v1/sales/invoices/{inv['id']}/").status_code, 400)

        # Receipt > remaining rejected (400k > 350k)
        self.assertEqual(
            self.client.post("/api/v1/sales/receipts/", {"receipt_date": today, "invoice_id": inv["id"], "amount": "400000"}, format="json").status_code,
            400,
        )

        # Return > sold rejected (2 > 1)
        self.assertEqual(
            self.client.post(
                "/api/v1/sales/returns/",
                {"invoice_id": inv["id"], "return_date": today, "settlement_type": "CASH", "lines": [{"invoice_line_id": inv["lines"][0]["id"], "quantity": "2"}]},
                format="json",
            ).status_code,
            400,
        )

        # Warehouse keeper sees quantities ONLY (NO prices or totals!)
        self._login("wh@sal.test")
        wh_inv = self.client.get(f"/api/v1/sales/invoices/{inv['id']}/").data
        self.assertNotIn("total_amount", wh_inv)
        self.assertNotIn("unit_price", wh_inv["lines"][0])
        self.assertIn("quantity", wh_inv["lines"][0])

        # Cashier blocked from accounting & cannot sell from Basra branch
        self._login("cashier@sal.test")
        self.assertEqual(self.client.get("/api/v1/accounting/entries/").status_code, 403)
        r_wrong_br = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today, "branch_id": str(self.branch_bsr.id), "currency": "IQD", "auto_post": True,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "1", "unit_price": "850000"}],
            },
            format="json",
        )
        self.assertEqual(r_wrong_br.status_code, 403)

        # Viewer read-only
        self._login("viewer@sal.test")
        self.assertEqual(self.client.get("/api/v1/sales/invoices/").status_code, 200)
        self.assertEqual(
            self.client.post("/api/v1/sales/receipts/", {"receipt_date": today, "invoice_id": inv["id"], "amount": "100"}, format="json").status_code,
            403,
        )

        # Company B isolated
        self._login("owner@salb.test")
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/").data), 0)
        self.assertEqual(self.client.get(f"/api/v1/sales/invoices/{inv['id']}/").status_code, 404)

    def test_detailed_invoice_extra_charges_quotation_conversion_idempotency_and_last_prices(self):
        self._login("owner@sal.test")
        today = date.today().isoformat()

        # 1. Create an OPEN quotation (must deduct zero stock)
        r_q = self.client.post(
            "/api/v1/sales/quotations/",
            {
                "quotation_date": today,
                "branch_id": str(self.branch_bgw.id),
                "customer_name": "TEST - عميل تفصيلي",
                "currency": "IQD",
                "price_tier": "RETAIL",
                "discount_amount": "0",
                "lines": [{"product_id": str(self.tv.id), "quantity": "2", "unit_price": "180000"}],
            },
            format="json",
        )
        self.assertEqual(r_q.status_code, 201)
        q_id = r_q.data["id"]

        # 2. Fetch catalog -> verify next_invoice_number, charge_accounts, cash_accounts
        cat = self.client.get("/api/v1/sales/catalog/").data
        self.assertTrue(cat["next_invoice_number"].startswith("INV-"))
        self.assertTrue(len(cat["charge_accounts"]) > 0)
        charge_acc_id = cat["charge_accounts"][0]["id"]

        # 3. Post detailed invoice linked to quotation + extra charge (15,000) + partial payment + due_date + idempotency key
        payload = {
            "invoice_date": today,
            "due_date": today,
            "branch_id": str(self.branch_bgw.id),
            "warehouse_id": str(self.wh_bgw.id),
            "customer_name": "TEST - عميل تفصيلي",
            "currency": "IQD",
            "price_tier": "RETAIL",
            "payment_mode": "PARTIAL",
            "paid_amount": "100000.00",
            "discount_amount": "0",
            "extra_charges": [{"description": "تغليف ونقل", "amount": "15000.00", "account_id": charge_acc_id}],
            "quotation_id": q_id,
            "sales_rep_name": "مندوب فحص",
            "commission_type": "PERCENT",
            "commission_value": "5",
            "delivery_mode": "DELIVERY",
            "delivery_address": "بغداد - الكرادة",
            "delivery_phone": "07701234567",
            "notes": "ملاحظة مطبوعة",
            "internal_notes": "ملاحظة داخلية",
            "reference_key": "IDEMP-TEST-001",
            "auto_post": True,
            "lines": [{"product_id": str(self.tv.id), "quantity": "2", "unit_price": "180000"}],
        }
        r1 = self.client.post("/api/v1/sales/invoices/", payload, format="json")
        self.assertEqual(r1.status_code, 201)
        # 2*180,000 + 15,000 extra charge = 375,000; paid 100,000 -> remaining 275,000
        self.assertEqual(Decimal(r1.data["total_amount"]), Decimal("375000.00"))
        self.assertEqual(Decimal(r1.data["extra_charges_total"]), Decimal("15000.00"))
        self.assertEqual(Decimal(r1.data["remaining_amount"]), Decimal("275000.00"))
        self.assertEqual(Decimal(r1.data["commission_amount"]), Decimal("18000.00"))
        self.assertEqual(r1.data["status"], "POSTED")

        # 4. Duplicate submit with same reference_key returns same invoice (no double post!)
        r_dup = self.client.post("/api/v1/sales/invoices/", payload, format="json")
        self.assertEqual(r_dup.status_code, 201)
        self.assertEqual(r_dup.data["id"], r1.data["id"])

        # 5. Quotation is now CONVERTED and cannot be converted a second time!
        payload2 = {**payload, "reference_key": "IDEMP-TEST-002"}
        r_again = self.client.post("/api/v1/sales/invoices/", payload2, format="json")
        self.assertEqual(r_again.status_code, 400)
        self.assertEqual(r_again.data["code"], "QUOTATION_ALREADY_CONVERTED")

        # 6. Customer last prices endpoint returns 180,000.00 for TV
        lp = self.client.get("/api/v1/sales/customer-last-prices/?customer_name=TEST%20-%20%D8%B9%D9%85%D9%8A%D9%84%20%D8%AA%D9%81%D8%B5%D9%8A%D9%84%D9%8A").data
        self.assertEqual(Decimal(lp[str(self.tv.id)]["unit_price"]), Decimal("180000.00"))

