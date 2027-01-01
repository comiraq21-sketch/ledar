from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry
from apps.accounting.services import ChartOfAccountsService
from apps.inventory.models import Category, Product, UnitOfMeasure
from apps.inventory.services import InventorySetupService, WarehouseService
from apps.tenants.models import Branch, Company, CompanyMembership


class LedarInventoryPhase03TestSuite(TestCase):
    def setUp(self):
        self.password = "InventoryTest#2026!"

        # Company A
        self.company_a = Company.objects.create(name="TEST Inv A", code="INV-A")
        self.branch_bgw = Branch.objects.create(company=self.company_a, name="TEST Baghdad", code="BGW")
        self.branch_bsr = Branch.objects.create(company=self.company_a, name="TEST Basra", code="BSR")
        ChartOfAccountsService.ensure_default_chart(company=self.company_a)
        InventorySetupService.ensure_defaults(company=self.company_a)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company_a, branch=self.branch_bgw)
        self.wh_bsr = WarehouseService.ensure_default_warehouse_for_branch(company=self.company_a, branch=self.branch_bsr)

        # Company B
        self.company_b = Company.objects.create(name="TEST Inv B", code="INV-B")
        self.branch_b = Branch.objects.create(company=self.company_b, name="TEST Erbil", code="EBL")
        ChartOfAccountsService.ensure_default_chart(company=self.company_b)
        InventorySetupService.ensure_defaults(company=self.company_b)

        def make_user(email, role, company, scope, branch=None):
            u = User.objects.create_user(email=email, password=self.password, full_name=email)
            CompanyMembership.objects.create(
                company=company, user=u, role=role, branch_scope=scope, assigned_branch=branch
            )
            return u

        self.owner_a = make_user("owner@inv.test", CompanyMembership.Role.OWNER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.accountant_a = make_user("acc@inv.test", CompanyMembership.Role.ACCOUNTANT, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.wh_bsr_user = make_user("wh.bsr@inv.test", CompanyMembership.Role.WAREHOUSE_KEEPER, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bsr)
        self.cashier_a = make_user("cashier@inv.test", CompanyMembership.Role.CASHIER, self.company_a, CompanyMembership.BranchScope.SINGLE_BRANCH, self.branch_bgw)
        self.viewer_a = make_user("viewer@inv.test", CompanyMembership.Role.VIEWER, self.company_a, CompanyMembership.BranchScope.ALL_BRANCHES)
        self.owner_b = make_user("owner@invb.test", CompanyMembership.Role.OWNER, self.company_b, CompanyMembership.BranchScope.ALL_BRANCHES)

        self.pcs = UnitOfMeasure.objects.for_company(self.company_a).get(code="PCS")
        self.cat = Category.objects.create(company=self.company_a, code="APPL", name="TEST Appliances")
        self.fridge = Product.objects.create(
            company=self.company_a,
            code="FR-14",
            name="TEST Samsung Fridge",
            category=self.cat,
            base_unit=self.pcs,
            retail_price_iqd=Decimal("850000.00"),
            wholesale_price_iqd=Decimal("800000.00"),
            reorder_level=Decimal("5.000"),
        )
        self.tv = Product.objects.create(
            company=self.company_a,
            code="TV-43",
            name="TEST TCL TV",
            category=self.cat,
            base_unit=self.pcs,
            retail_price_iqd=Decimal("180000.00"),
            wholesale_price_iqd=Decimal("165000.00"),
            reorder_level=Decimal("10.000"),
        )
        self.client = APIClient()

    def _login(self, email):
        self.client.post("/api/v1/auth/logout/")
        res = self.client.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)

    def _run_test_scenario(self):
        today = date.today().isoformat()
        # 1. Opening Baghdad: 20 fridges @ 700,000 + 30 TVs @ 140,000
        r_opn1 = self.client.post(
            "/api/v1/inventory/opening/",
            {
                "warehouse_id": str(self.wh_bgw.id),
                "doc_date": today,
                "lines": [
                    {"product_id": str(self.fridge.id), "quantity": "20", "unit_cost_iqd": "700000"},
                    {"product_id": str(self.tv.id), "quantity": "30", "unit_cost_iqd": "140000"},
                ],
            },
            format="json",
        )
        self.assertEqual(r_opn1.status_code, 201)
        self.assertIsNotNone(r_opn1.data["journal_entry_number"])

        # 2. Opening Basra: 7 fridges @ 700,000
        r_opn2 = self.client.post(
            "/api/v1/inventory/opening/",
            {
                "warehouse_id": str(self.wh_bsr.id),
                "doc_date": today,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "7", "unit_cost_iqd": "700000"}],
            },
            format="json",
        )
        self.assertEqual(r_opn2.status_code, 201)

        # 3. Transfer 3 fridges from Baghdad to Basra (posts balanced inter-branch GL 1104 <-> 1199)
        r_trf = self.client.post(
            "/api/v1/inventory/transfers/",
            {
                "source_warehouse_id": str(self.wh_bgw.id),
                "destination_warehouse_id": str(self.wh_bsr.id),
                "doc_date": today,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "3"}],
            },
            format="json",
        )
        self.assertEqual(r_trf.status_code, 201)
        self.assertIsNotNone(r_trf.data["journal_entry_id"])

        # 4. Stocktake Baghdad: TV actual 28 (shortage 2 @ 140,000 = 280,000)
        r_adj = self.client.post(
            "/api/v1/inventory/adjustments/",
            {
                "warehouse_id": str(self.wh_bgw.id),
                "doc_date": today,
                "lines": [{"product_id": str(self.tv.id), "actual_quantity": "28"}],
            },
            format="json",
        )
        self.assertEqual(r_adj.status_code, 201)
        self.assertIsNotNone(r_adj.data["journal_entry_number"])

    def test_ac1_ac2_ac3_ac5_quantities_valuation_auto_entries_and_alerts(self):
        self._login("owner@inv.test")
        self._run_test_scenario()

        # AC #1 & #2: Exact quantities & valuation (explicit ALL branches view for cross-branch assertions)
        res = self.client.get("/api/v1/inventory/products/?branch_id=ALL")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(Decimal(res.data["total_inventory_value_iqd"]), Decimal("22820000.00"))

        by_code = {p["code"]: p for p in res.data["products"]}
        fr = by_code["FR-14"]
        tv = by_code["TV-43"]

        fr_wh = {w["warehouse_id"]: Decimal(w["quantity"]) for w in fr["warehouse_stocks"]}
        self.assertEqual(fr_wh[str(self.wh_bgw.id)], Decimal("17.000"))
        self.assertEqual(fr_wh[str(self.wh_bsr.id)], Decimal("10.000"))
        self.assertEqual(Decimal(fr["total_quantity"]), Decimal("27.000"))
        self.assertEqual(Decimal(fr["total_value_iqd"]), Decimal("18900000.00"))

        tv_wh = {w["warehouse_id"]: Decimal(w["quantity"]) for w in tv["warehouse_stocks"]}
        self.assertEqual(tv_wh[str(self.wh_bgw.id)], Decimal("28.000"))
        self.assertEqual(tv_wh[str(self.wh_bsr.id)], Decimal("0.000"))
        self.assertEqual(Decimal(tv["total_quantity"]), Decimal("28.000"))
        self.assertEqual(Decimal(tv["total_value_iqd"]), Decimal("3920000.00"))

        # AC #3: Auto JEs balanced & posted (2 openings + 2 inter-branch transfer legs + 1 adjustment = 5 entries)
        entries = self.client.get("/api/v1/accounting/entries/?branch_id=ALL").data
        self.assertEqual(len(entries), 5)
        accounts = {a["system_code"]: Decimal(a["balance_iqd"]) for a in self.client.get("/api/v1/accounting/accounts/?branch_id=ALL").data if a["system_code"]}
        # Inventory = 18,200,000 + 4,900,000 - 280,000 = 22,820,000; Inter-branch clearing nets to 0
        self.assertEqual(accounts["INVENTORY"], Decimal("22820000.00"))
        self.assertEqual(accounts.get("INTERBRANCH_TRANSFER", Decimal("0.00")), Decimal("0.00"))
        self.assertEqual(accounts["CAPITAL"], Decimal("23100000.00"))
        self.assertEqual(accounts["INVENTORY_VARIANCE"], Decimal("280000.00"))
        self.assertEqual(accounts["EXPENSES"], Decimal("0.00"))
        self.assertEqual(accounts["SALES"], Decimal("0.00"))

        # AC #5: Empty warehouse without assigned product movements does NOT generate false low-stock alerts
        alerts = self.client.get("/api/v1/inventory/alerts/?branch_id=ALL").data
        self.assertFalse(any(a["product_code"] == "TV-43" and a["warehouse_id"] == str(self.wh_bsr.id) for a in alerts))

        # 1.0.52: Transfer history, Stocktake history, and Daily Journal auto-default date
        trf_list = self.client.get("/api/v1/inventory/transfers/?branch_id=ALL")
        self.assertEqual(trf_list.status_code, 200)
        self.assertEqual(len(trf_list.data), 1)
        self.assertEqual(trf_list.data[0]["doc_type"], "TRANSFER")

        adj_list = self.client.get("/api/v1/inventory/adjustments/?branch_id=ALL")
        self.assertEqual(adj_list.status_code, 200)
        self.assertEqual(len(adj_list.data), 1)
        self.assertEqual(adj_list.data[0]["doc_type"], "ADJUSTMENT")

        dj = self.client.get("/api/v1/accounting/daily-journal/?branch_id=ALL")
        self.assertEqual(dj.status_code, 200)
        self.assertTrue(dj.data["totals"]["iqd_balanced"])
        self.assertGreaterEqual(dj.data["entries_count"], 5)

    def test_ac4_validations_rbac_branch_and_tenant_isolation(self):
        self._login("owner@inv.test")
        self._run_test_scenario()
        today = date.today().isoformat()

        # Transfer > available (18 > 17) rejected
        r_over = self.client.post(
            "/api/v1/inventory/transfers/",
            {
                "source_warehouse_id": str(self.wh_bgw.id),
                "destination_warehouse_id": str(self.wh_bsr.id),
                "doc_date": today,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "18"}],
            },
            format="json",
        )
        self.assertEqual(r_over.status_code, 400)
        self.assertEqual(r_over.data["code"], "INSUFFICIENT_STOCK")

        # Delete used product rejected
        r_del = self.client.delete(f"/api/v1/inventory/products/{self.fridge.id}/")
        self.assertEqual(r_del.status_code, 400)
        self.assertEqual(r_del.data["code"], "PRODUCT_USED_IN_MOVEMENT")

        # Cashier blocked from inventory API
        self._login("cashier@inv.test")
        self.assertEqual(self.client.get("/api/v1/inventory/products/").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/inventory/warehouses/").status_code, 403)

        # Viewer read-only
        self._login("viewer@inv.test")
        self.assertEqual(self.client.get("/api/v1/inventory/products/").status_code, 200)
        self.assertEqual(
            self.client.post("/api/v1/inventory/categories/", {"code": "X", "name": "X"}, format="json").status_code,
            403,
        )

        # Accountant can read & approve stocktake, CANNOT create product/transfer
        self._login("acc@inv.test")
        self.assertEqual(self.client.get("/api/v1/inventory/products/").status_code, 200)
        self.assertEqual(
            self.client.post("/api/v1/inventory/categories/", {"code": "Y", "name": "Y"}, format="json").status_code,
            403,
        )

        # Single-branch Basra warehouse keeper cannot touch Baghdad warehouse
        self._login("wh.bsr@inv.test")
        whs = self.client.get("/api/v1/inventory/warehouses/").data
        self.assertEqual(len(whs), 1)
        self.assertEqual(whs[0]["id"], str(self.wh_bsr.id))
        r_cross_branch = self.client.post(
            "/api/v1/inventory/opening/",
            {
                "warehouse_id": str(self.wh_bgw.id),
                "doc_date": today,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "1", "unit_cost_iqd": "700000"}],
            },
            format="json",
        )
        self.assertEqual(r_cross_branch.status_code, 403)

        # Company B completely isolated
        self._login("owner@invb.test")
        self.assertEqual(len(self.client.get("/api/v1/inventory/products/").data["products"]), 0)
        self.assertEqual(self.client.delete(f"/api/v1/inventory/products/{self.fridge.id}/").status_code, 404)

    def test_product_image_upload_validation_and_tenant_isolation(self):
        from io import BytesIO
        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        self._login("owner@inv.test")

        # 1. Invalid file rejected
        bad_file = SimpleUploadedFile("notes.txt", b"not an image", content_type="text/plain")
        r_bad = self.client.post(f"/api/v1/inventory/products/{self.fridge.id}/image/", {"image": bad_file}, format="multipart")
        self.assertEqual(r_bad.status_code, 400)

        # 2. Valid PNG uploaded -> auto-compressed to WebP & returned
        buf = BytesIO()
        Image.new("RGB", (900, 900), color=(11, 33, 66)).save(buf, format="PNG")
        good_file = SimpleUploadedFile("fridge.png", buf.getvalue(), content_type="image/png")
        r_ok = self.client.post(f"/api/v1/inventory/products/{self.fridge.id}/image/", {"image": good_file}, format="multipart")
        self.assertEqual(r_ok.status_code, 200)
        self.assertTrue(r_ok.data["image_url"].startswith(f"/api/v1/inventory/products/{self.fridge.id}/image/"))

        # 3. GET returns image/webp
        r_get = self.client.get(f"/api/v1/inventory/products/{self.fridge.id}/image/")
        self.assertEqual(r_get.status_code, 200)
        self.assertEqual(r_get["Content-Type"], "image/webp")

        # 4. Cashier can view product image (for POS) but cannot upload/delete
        self._login("cashier@inv.test")
        self.assertEqual(self.client.get(f"/api/v1/inventory/products/{self.fridge.id}/image/").status_code, 200)
        self.assertEqual(self.client.delete(f"/api/v1/inventory/products/{self.fridge.id}/image/").status_code, 403)

        # 5. Company B cannot access Company A's product image (404 tenant isolation)
        self._login("owner@invb.test")
        self.assertEqual(self.client.get(f"/api/v1/inventory/products/{self.fridge.id}/image/").status_code, 404)

        # 6. Owner deletes image -> 404 on subsequent GET
        self._login("owner@inv.test")
        r_del = self.client.delete(f"/api/v1/inventory/products/{self.fridge.id}/image/")
        self.assertEqual(r_del.status_code, 200)
        self.assertIsNone(r_del.data["image_url"])
        self.assertEqual(self.client.get(f"/api/v1/inventory/products/{self.fridge.id}/image/").status_code, 404)

    def test_multi_carton_packings_autogen_and_stock_movements(self):
        """Acceptance test: auto-code/barcode, duplicate guard, packings 12 & 24,
        buy 2x carton24 (+48), sell 1x carton12 (-12 -> 36), sell 5x piece (-5 -> 31).
        """
        self._login("owner@inv.test")
        today = date.today().isoformat()

        # 1. Auto-generated sequential code and valid EAN-13 barcode
        r_ids = self.client.get("/api/v1/inventory/products/next-identifiers/")
        self.assertEqual(r_ids.status_code, 200)
        gen_code = r_ids.data["code"]
        gen_barcode = r_ids.data["barcode"]
        self.assertTrue(gen_code.startswith("PRD-"))
        self.assertEqual(len(gen_barcode), 13)
        self.assertTrue(gen_barcode.isdigit())

        # 2. Create product with base unit piece and packings 12 & 24
        r_prod = self.client.post(
            "/api/v1/inventory/products/",
            {
                "code": gen_code,
                "barcode": gen_barcode,
                "name": "TEST Water Bottle",
                "base_unit_id": str(self.pcs.id),
                "retail_price_iqd": "1000",
                "wholesale_price_iqd": "800",
                "packings": [
                    {"conversion_factor": "12", "retail_price_iqd": "11000", "purchase_price_iqd": "9000"},
                    {"conversion_factor": "24", "retail_price_iqd": "21000", "purchase_price_iqd": "17000"},
                ],
            },
            format="json",
        )
        self.assertEqual(r_prod.status_code, 201)
        prod_id = r_prod.data["id"]

        # 3. Duplicate code or barcode must be rejected
        r_dup_code = self.client.post(
            "/api/v1/inventory/products/",
            {"code": gen_code, "name": "Dup Code", "base_unit_id": str(self.pcs.id)},
            format="json",
        )
        self.assertEqual(r_dup_code.status_code, 400)
        r_dup_bc = self.client.post(
            "/api/v1/inventory/products/",
            {"code": "PRD-9999", "barcode": gen_barcode, "name": "Dup Barcode", "base_unit_id": str(self.pcs.id)},
            format="json",
        )
        self.assertEqual(r_dup_bc.status_code, 400)

        # Fetch packings from products list
        r_list = self.client.get("/api/v1/inventory/products/?branch_id=ALL")
        prod_row = next(p for p in r_list.data["products"] if p["id"] == prod_id)
        self.assertEqual(len(prod_row["packings"]), 2)
        pk12 = next(pk for pk in prod_row["packings"] if pk["conversion_factor"] == "12")
        pk24 = next(pk for pk in prod_row["packings"] if pk["conversion_factor"] == "24")
        self.assertEqual(pk12["label"], "كارتون 12")
        self.assertEqual(pk24["label"], "كارتون 24")

        # 4. Purchase 2 x carton 24 -> stock increases by 48 pieces
        r_pinv = self.client.post(
            "/api/v1/purchases/invoices/",
            {
                "invoice_date": today,
                "due_date": today,
                "branch_id": str(self.branch_bgw.id),
                "warehouse_id": str(self.wh_bgw.id),
                "supplier_name": "TEST Supplier",
                "currency": "IQD",
                "payment_mode": "CREDIT",
                "paid_amount": "0",
                "auto_post": True,
                "lines": [
                    {
                        "product_id": prod_id,
                        "packing_id": pk24["id"],
                        "quantity": "2",
                        "unit_cost": "17000",
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(r_pinv.status_code, 201, msg=r_pinv.data)
        self.assertEqual(r_pinv.data["lines"][0]["uom_name"], "كارتون 24")
        self.assertEqual(Decimal(r_pinv.data["lines"][0]["base_quantity"]), Decimal("48.000"))

        r_after_buy = self.client.get("/api/v1/inventory/products/?branch_id=ALL")
        p_after_buy = next(p for p in r_after_buy.data["products"] if p["id"] == prod_id)
        self.assertEqual(Decimal(p_after_buy["total_quantity"]), Decimal("48.000"))

        # 5. Sell 1 x carton 12 -> stock decreases by 12 (remaining 36)
        r_sinv1 = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today,
                "branch_id": str(self.branch_bgw.id),
                "warehouse_id": str(self.wh_bgw.id),
                "customer_name": "TEST Customer",
                "currency": "IQD",
                "payment_mode": "CASH",
                "paid_amount": "11000",
                "auto_post": True,
                "lines": [
                    {
                        "product_id": prod_id,
                        "packing_id": pk12["id"],
                        "quantity": "1",
                        "unit_price": "11000",
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(r_sinv1.status_code, 201)
        self.assertEqual(r_sinv1.data["lines"][0]["uom_name"], "كارتون 12")
        self.assertEqual(Decimal(r_sinv1.data["lines"][0]["base_quantity"]), Decimal("12.000"))

        # 6. Sell 5 x piece -> stock decreases by 5 (remaining 31)
        r_sinv2 = self.client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": today,
                "branch_id": str(self.branch_bgw.id),
                "warehouse_id": str(self.wh_bgw.id),
                "customer_name": "TEST Customer",
                "currency": "IQD",
                "payment_mode": "CASH",
                "paid_amount": "5000",
                "auto_post": True,
                "lines": [
                    {
                        "product_id": prod_id,
                        "packing_id": None,
                        "quantity": "5",
                        "unit_price": "1000",
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(r_sinv2.status_code, 201)
        self.assertEqual(Decimal(r_sinv2.data["lines"][0]["base_quantity"]), Decimal("5.000"))

        r_final = self.client.get("/api/v1/inventory/products/?branch_id=ALL")
        p_final = next(p for p in r_final.data["products"] if p["id"] == prod_id)
        self.assertEqual(Decimal(p_final["total_quantity"]), Decimal("31.000"))
