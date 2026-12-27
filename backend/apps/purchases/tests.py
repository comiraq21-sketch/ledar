from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry
from apps.inventory.models import Category, Product, UnitOfMeasure
from apps.inventory.services import (
    InventoryAnalyticsService,
    InventoryMovementService,
    InventorySetupService,
    ProductService,
    WarehouseService,
)
from apps.purchases.models import PurchaseInvoice, PurchaseReturn
from apps.purchases.services import (
    PurchaseInvoiceService,
    PurchaseReturnService,
    SupplierPaymentService,
)
from apps.sales.models import PriceTier, SalesReturn
from apps.sales.services import SalesInvoiceService, SalesReturnService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency


class PurchasesModuleTests(TestCase):
    def setUp(self):
        self.password = "LedarTestPass!2026"
        self.company = Company.objects.create(code="PUR-CO", name="Purchase Test Co")
        self.other_company = Company.objects.create(code="OTHER-CO", name="Other Co")
        self.baghdad = Branch.objects.create(company=self.company, code="BGW", name="Baghdad")
        self.basra = Branch.objects.create(company=self.company, code="BSR", name="Basra")
        self.other_branch = Branch.objects.create(company=self.other_company, code="OB", name="Other Branch")

        self.owner = User.objects.create_user(email="owner@pur.test", password=self.password, full_name="Owner")
        self.cashier = User.objects.create_user(email="cashier@pur.test", password=self.password, full_name="Cashier")
        self.viewer = User.objects.create_user(email="viewer@pur.test", password=self.password, full_name="Viewer")
        self.keeper_bsr = User.objects.create_user(email="keeper@pur.test", password=self.password, full_name="Keeper Basra")
        self.accountant = User.objects.create_user(email="acc@pur.test", password=self.password, full_name="Accountant")
        self.other_owner = User.objects.create_user(email="other@pur.test", password=self.password, full_name="Other Owner")

        self.owner_m = CompanyMembership.objects.create(company=self.company, user=self.owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.company, user=self.cashier, role=CompanyMembership.Role.CASHIER, branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH, assigned_branch=self.baghdad)
        CompanyMembership.objects.create(company=self.company, user=self.viewer, role=CompanyMembership.Role.VIEWER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.company, user=self.keeper_bsr, role=CompanyMembership.Role.WAREHOUSE_KEEPER, branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH, assigned_branch=self.basra)
        CompanyMembership.objects.create(company=self.company, user=self.accountant, role=CompanyMembership.Role.ACCOUNTANT, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.other_company, user=self.other_owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)

        InventorySetupService.ensure_defaults(company=self.company)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.baghdad)
        self.wh_bsr = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.basra)
        pcs = UnitOfMeasure.objects.for_company(self.company).get(code="PCS")
        cat = Category.objects.create(company=self.company, code="APPL", name="Appliances")

        self.fridge = Product.objects.create(
            company=self.company, code="FR-14", name="Fridge", category=cat, base_unit=pcs,
            retail_price_iqd=Decimal("850000.00"), wholesale_price_iqd=Decimal("800000.00"), reorder_level=Decimal("5.000"),
        )
        self.tv = Product.objects.create(
            company=self.company, code="TV-43", name="TV", category=cat, base_unit=pcs,
            retail_price_iqd=Decimal("180000.00"), wholesale_price_iqd=Decimal("165000.00"), reorder_level=Decimal("10.000"),
        )

        # Reproduce exact state at end of Phase 04:
        # Baghdad: Fridge 16, TV 26; Basra: Fridge 10; Valuation = 21,840,000
        InventoryMovementService.post_opening_stock(
            company=self.company, membership=self.owner_m, warehouse_id=self.wh_bgw.id, doc_date=date.today(),
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "16", "unit_cost_iqd": "700000.00"},
                {"product_id": str(self.tv.id), "quantity": "26", "unit_cost_iqd": "140000.00"},
            ],
            actor=self.owner,
        )
        InventoryMovementService.post_opening_stock(
            company=self.company, membership=self.owner_m, warehouse_id=self.wh_bsr.id, doc_date=date.today(),
            lines=[{"product_id": str(self.fridge.id), "quantity": "10", "unit_cost_iqd": "700000.00"}],
            actor=self.owner,
        )

    def _login(self, email):
        c = APIClient()
        res = c.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)
        return c

    def test_phase05_exact_math_valuation_and_accounting(self):
        # 1. Purchase invoice Baghdad: Fridge x5 @ 720,000 + TV x10 @ 145,000 = 5,050,000, paid 2,050,000, rem 3,000,000
        pinv = PurchaseInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_m,
            invoice_date=date.today(),
            branch_id=self.baghdad.id,
            warehouse_id=self.wh_bgw.id,
            supplier_name="TEST - شركة الرافدين للتجارة",
            currency=Currency.IQD,
            paid_amount="2050000.00",
            auto_post=True,
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "5", "unit_cost": "720000.00"},
                {"product_id": str(self.tv.id), "quantity": "10", "unit_cost": "145000.00"},
            ],
            actor=self.owner,
            active_branch=self.baghdad,
        )
        self.assertEqual(pinv.total_amount, Decimal("5050000.00"))
        self.assertEqual(pinv.remaining_amount, Decimal("3000000.00"))
        self.assertIsNotNone(pinv.journal_entry)
        self.assertEqual(pinv.journal_entry.status, JournalEntry.Status.POSTED)

        # Verify balanced purchase JE lines
        je_lines = list(pinv.journal_entry.lines.select_related("account"))
        self.assertEqual(sum(l.debit_iqd for l in je_lines), Decimal("5050000.00"))
        self.assertEqual(sum(l.credit_iqd for l in je_lines), Decimal("5050000.00"))

        # 2. Purchase return: TV x2 @ 145,000 = 290,000 CASH (must NOT reduce remaining_amount)
        tv_line = pinv.lines.get(product=self.tv)
        pret = PurchaseReturnService.create_return(
            company=self.company,
            membership=self.owner_m,
            invoice_id=pinv.id,
            return_date=date.today(),
            settlement_type=PurchaseReturn.SettlementType.CASH,
            lines=[{"invoice_line_id": str(tv_line.id), "quantity": "2"}],
            actor=self.owner,
        )
        self.assertEqual(pret.total_amount, Decimal("290000.00"))
        pinv.refresh_from_db()
        self.assertEqual(pinv.remaining_amount, Decimal("3000000.00"))

        # 3. Supplier payment: 1,000,000 CASH -> remaining becomes 2,000,000
        pay = SupplierPaymentService.create_payment(
            company=self.company,
            membership=self.owner_m,
            payment_date=date.today(),
            invoice_id=pinv.id,
            amount="1000000.00",
            actor=self.owner,
            active_branch=self.baghdad,
        )
        self.assertEqual(pay.amount, Decimal("1000000.00"))
        pinv.refresh_from_db()
        self.assertEqual(pinv.remaining_amount, Decimal("2000000.00"))

        # Verify quantities: Baghdad Fridge=21, TV=34; Basra Fridge=10
        self.assertEqual(InventoryAnalyticsService.get_warehouse_product_qty(company=self.company, warehouse_id=self.wh_bgw.id, product_id=self.fridge.id), Decimal("21.000"))
        self.assertEqual(InventoryAnalyticsService.get_warehouse_product_qty(company=self.company, warehouse_id=self.wh_bgw.id, product_id=self.tv.id), Decimal("34.000"))
        self.assertEqual(InventoryAnalyticsService.get_warehouse_product_qty(company=self.company, warehouse_id=self.wh_bsr.id, product_id=self.fridge.id), Decimal("10.000"))

        # Verify total inventory valuation = 26,600,000.00 AND updated average costs
        prod_data = ProductService.list_products_with_stock(company=self.company, membership=self.owner_m)
        self.assertEqual(Decimal(prod_data["total_inventory_value_iqd"]), Decimal("26600000.00"))
        by_code = {p["code"]: p for p in prod_data["products"]}
        self.assertGreater(Decimal(by_code["FR-14"]["average_cost_iqd"]), Decimal("700000.00"))
        self.assertGreater(Decimal(by_code["TV-43"]["average_cost_iqd"]), Decimal("140000.00"))

    def test_guards_permissions_and_isolation(self):
        owner_client = self._login("owner@pur.test")
        res = owner_client.post(
            "/api/v1/purchases/invoices/",
            {
                "supplier_name": "TEST Supplier",
                "branch_id": str(self.baghdad.id),
                "warehouse_id": str(self.wh_bgw.id),
                "paid_amount": "0.00",
                "lines": [{"product_id": str(self.tv.id), "quantity": "5", "unit_cost": "145000.00"}],
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        inv_id = res.data["id"]
        line_id = res.data["lines"][0]["id"]

        # Posted invoice cannot be edited or deleted
        self.assertEqual(owner_client.put(f"/api/v1/purchases/invoices/{inv_id}/", {}, format="json").status_code, 400)
        self.assertEqual(owner_client.delete(f"/api/v1/purchases/invoices/{inv_id}/").status_code, 400)

        # Return > purchased rejected
        r_over = owner_client.post(
            "/api/v1/purchases/returns/",
            {"invoice_id": inv_id, "settlement_type": "CASH", "lines": [{"invoice_line_id": line_id, "quantity": "6"}]},
            format="json",
        )
        self.assertEqual(r_over.status_code, 400)

        # Payment > remaining rejected
        p_over = owner_client.post(
            "/api/v1/purchases/payments/",
            {"invoice_id": inv_id, "amount": "9999999.00"},
            format="json",
        )
        self.assertEqual(p_over.status_code, 400)

        # Cashier forbidden from Purchases API
        cashier_client = self._login("cashier@pur.test")
        self.assertEqual(cashier_client.get("/api/v1/purchases/invoices/").status_code, 403)
        self.assertEqual(cashier_client.get("/api/v1/purchases/catalog/").status_code, 403)

        # Viewer read-only
        viewer_client = self._login("viewer@pur.test")
        self.assertEqual(viewer_client.get("/api/v1/purchases/invoices/").status_code, 200)
        self.assertEqual(viewer_client.post("/api/v1/purchases/invoices/", {}, format="json").status_code, 403)

        # Single-branch Warehouse Keeper (Basra) cannot purchase for Baghdad or cancel invoice
        keeper_client = self._login("keeper@pur.test")
        self.assertEqual(
            keeper_client.post(
                "/api/v1/purchases/invoices/",
                {
                    "supplier_name": "X",
                    "branch_id": str(self.baghdad.id),
                    "lines": [{"product_id": str(self.tv.id), "quantity": "1", "unit_cost": "140000"}],
                },
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(keeper_client.post(f"/api/v1/purchases/invoices/{inv_id}/cancel/").status_code, 403)

        # Cross-company isolation
        other_client = self._login("other@pur.test")
        self.assertEqual(other_client.get(f"/api/v1/purchases/invoices/{inv_id}/").status_code, 404)

    def test_executive_purchase_invoice_extra_charges_due_date_last_prices_and_rbac(self):
        owner_client = self._login("owner@pur.test")

        # 1. Catalog exposes next_invoice_number, warehouses, cash_accounts, charge_accounts, capability flags
        cat = owner_client.get(f"/api/v1/purchases/catalog/?branch_id={self.baghdad.id}")
        self.assertEqual(cat.status_code, 200)
        self.assertTrue(cat.data["next_invoice_number"].startswith("PINV-"))
        self.assertGreaterEqual(len(cat.data["warehouses"]), 1)
        self.assertGreaterEqual(len(cat.data["cash_accounts"]), 1)
        self.assertGreaterEqual(len(cat.data["charge_accounts"]), 1)
        self.assertTrue(cat.data["can_edit_price"])
        self.assertTrue(cat.data["can_credit_purchase"])

        # 2. CREDIT without due_date rejected with 400 DUE_DATE_REQUIRED
        r_no_due = owner_client.post(
            "/api/v1/purchases/invoices/",
            {
                "supplier_name": "شركة دجلة للتوريد",
                "branch_id": str(self.baghdad.id),
                "warehouse_id": str(self.wh_bgw.id),
                "payment_mode": "CREDIT",
                "paid_amount": "0",
                "auto_post": True,
                "lines": [{"product_id": str(self.tv.id), "quantity": "2", "unit_cost": "150000"}],
            },
            format="json",
        )
        self.assertEqual(r_no_due.status_code, 400)
        self.assertEqual(r_no_due.data["code"], "DUE_DATE_REQUIRED")

        # 3. Create & Post purchase invoice with extra charges, due date, partial payment & reference_key
        charge_acc_id = cat.data["charge_accounts"][0]["id"]
        cash_acc_id = cat.data["cash_accounts"][0]["id"]
        ref_key = "PINV-IDEMP-001"
        payload = {
            "supplier_name": "شركة دجلة للتوريد",
            "supplier_invoice_number": "SUP-8899",
            "branch_id": str(self.baghdad.id),
            "warehouse_id": str(self.wh_bgw.id),
            "payment_mode": "PARTIAL",
            "due_date": "2026-12-31",
            "cash_account_id": cash_acc_id,
            "paid_amount": "120000",
            "extra_charges": [{"description": "شحن بري", "amount": "20000", "account_id": charge_acc_id}],
            "notes": "ملاحظة مطبوعة",
            "internal_notes": "ملاحظة داخلية لا تطبع",
            "reference_key": ref_key,
            "auto_post": True,
            "lines": [{"product_id": str(self.tv.id), "quantity": "2", "unit_cost": "150000"}],
        }
        r_ok = owner_client.post("/api/v1/purchases/invoices/", payload, format="json")
        self.assertEqual(r_ok.status_code, 201)
        self.assertEqual(Decimal(r_ok.data["subtotal"]), Decimal("300000.00"))
        self.assertEqual(Decimal(r_ok.data["extra_charges_total"]), Decimal("20000.00"))
        self.assertEqual(Decimal(r_ok.data["total_amount"]), Decimal("320000.00"))
        self.assertEqual(Decimal(r_ok.data["paid_amount"]), Decimal("120000.00"))
        self.assertEqual(Decimal(r_ok.data["remaining_amount"]), Decimal("200000.00"))
        self.assertEqual(r_ok.data["due_date"], "2026-12-31")
        self.assertEqual(r_ok.data["payment_mode"], "PARTIAL")

        # Balanced GL entry check
        je = JournalEntry.objects.get(id=r_ok.data["journal_entry_id"])
        je_lines = list(je.lines.all())
        self.assertEqual(sum(l.debit_iqd for l in je_lines), Decimal("320000.00"))
        self.assertEqual(sum(l.credit_iqd for l in je_lines), Decimal("320000.00"))

        # 4. Duplicate reference_key returns existing invoice (no double post!)
        r_dup = owner_client.post("/api/v1/purchases/invoices/", payload, format="json")
        self.assertEqual(r_dup.status_code, 201)
        self.assertEqual(r_dup.data["id"], r_ok.data["id"])

        # 5. Supplier last prices endpoint returns 150,000 for TV
        lp = owner_client.get("/api/v1/purchases/supplier-last-prices/?supplier_name=شركة دجلة للتوريد")
        self.assertEqual(lp.status_code, 200)
        self.assertEqual(Decimal(lp.data[str(self.tv.id)]["unit_cost"]), Decimal("150000.00"))

        # 6. RBAC: custom user with purchases.manage ONLY (no purchases.edit, no purchases.payment) cannot discount or buy on credit
        buyer = User.objects.create_user(email="buyer@pur.test", password=self.password, full_name="Restricted Buyer")
        CompanyMembership.objects.create(
            company=self.company,
            user=buyer,
            role=CompanyMembership.Role.EMPLOYEE,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH,
            assigned_branch=self.baghdad,
            custom_permissions=["module.purchases", "purchases.view", "purchases.manage"],
        )
        buyer_client = self._login("buyer@pur.test")
        b_cat = buyer_client.get("/api/v1/purchases/catalog/")
        self.assertFalse(b_cat.data["can_edit_price"])
        self.assertFalse(b_cat.data["can_credit_purchase"])

        # Blocked from applying discount without purchases.edit
        r_disc_block = buyer_client.post(
            "/api/v1/purchases/invoices/",
            {
                "supplier_name": "شركة دجلة للتوريد",
                "payment_mode": "CASH",
                "paid_amount": "135000",
                "discount_amount": "5000",
                "lines": [{"product_id": str(self.tv.id), "quantity": "1", "unit_cost": "140000"}],
            },
            format="json",
        )
        self.assertEqual(r_disc_block.status_code, 403)

        # Blocked from credit purchase without purchases.payment
        r_cred_block = buyer_client.post(
            "/api/v1/purchases/invoices/",
            {
                "supplier_name": "شركة دجلة للتوريد",
                "payment_mode": "CREDIT",
                "due_date": "2026-12-31",
                "paid_amount": "0",
                "lines": [{"product_id": str(self.tv.id), "quantity": "1", "unit_cost": "150000"}],
            },
            format="json",
        )
        self.assertEqual(r_cred_block.status_code, 403)
