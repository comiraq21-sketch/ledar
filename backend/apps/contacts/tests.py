from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import JournalEntry
from apps.contacts.models import Contact
from apps.contacts.services import ContactLedgerService, ContactService
from apps.inventory.models import Category, Product, UnitOfMeasure
from apps.inventory.services import InventoryMovementService, InventorySetupService, WarehouseService
from apps.purchases.models import PurchaseReturn
from apps.purchases.services import PurchaseInvoiceService, PurchaseReturnService, SupplierPaymentService
from apps.sales.models import PriceTier, SalesReturn
from apps.sales.services import CustomerReceiptService, SalesInvoiceService, SalesReturnService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency


class ContactsPhase06Tests(TestCase):
    def setUp(self):
        self.password = "LedarTestPass!2026"
        self.company = Company.objects.create(code="CNT-CO", name="Contacts Test Co")
        self.other_company = Company.objects.create(code="CNT-OTHER", name="Other Co")
        self.baghdad = Branch.objects.create(company=self.company, code="BGW", name="Baghdad")
        self.other_branch = Branch.objects.create(company=self.other_company, code="OB", name="Other Branch")

        self.owner = User.objects.create_user(email="owner@cnt.test", password=self.password, full_name="Owner")
        self.cashier = User.objects.create_user(email="cashier@cnt.test", password=self.password, full_name="Cashier")
        self.viewer = User.objects.create_user(email="viewer@cnt.test", password=self.password, full_name="Viewer")
        self.other_owner = User.objects.create_user(email="other@cnt.test", password=self.password, full_name="Other Owner")

        self.owner_m = CompanyMembership.objects.create(company=self.company, user=self.owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.company, user=self.cashier, role=CompanyMembership.Role.CASHIER, branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH, assigned_branch=self.baghdad)
        CompanyMembership.objects.create(company=self.company, user=self.viewer, role=CompanyMembership.Role.VIEWER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.other_company, user=self.other_owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)

        InventorySetupService.ensure_defaults(company=self.company)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.baghdad)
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
        InventoryMovementService.post_opening_stock(
            company=self.company, membership=self.owner_m, warehouse_id=self.wh_bgw.id, doc_date=date.today(),
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "20", "unit_cost_iqd": "700000.00"},
                {"product_id": str(self.tv.id), "quantity": "30", "unit_cost_iqd": "140000.00"},
            ],
            actor=self.owner,
        )

    def _login(self, email):
        c = APIClient()
        res = c.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)
        return c

    def test_balances_statements_opening_and_debts(self):
        today = date.today()
        # Sales: 1,200,000 total, 800,000 paid, 180,000 cash return, 150,000 receipt -> 250,000 balance
        inv1 = SalesInvoiceService.create_invoice(
            company=self.company, membership=self.owner_m, invoice_date=today, branch_id=self.baghdad.id, warehouse_id=self.wh_bgw.id,
            customer_name="TEST - أسواق الرافدين", currency=Currency.IQD, price_tier=PriceTier.RETAIL,
            discount_amount="10000.00", paid_amount="800000.00", auto_post=True,
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "1", "unit_price": "850000.00"},
                {"product_id": str(self.tv.id), "quantity": "2", "unit_price": "180000.00"},
            ],
            actor=self.owner, active_branch=self.baghdad,
        )
        tv_line = inv1.lines.get(product=self.tv)
        SalesReturnService.create_return(
            company=self.company, membership=self.owner_m, invoice_id=inv1.id, return_date=today,
            settlement_type=SalesReturn.SettlementType.CASH, lines=[{"invoice_line_id": str(tv_line.id), "quantity": "1"}],
            actor=self.owner,
        )
        CustomerReceiptService.create_receipt(
            company=self.company, membership=self.owner_m, receipt_date=today, invoice_id=inv1.id,
            amount="150000.00", actor=self.owner, active_branch=self.baghdad,
        )

        # Purchases: 5,050,000 total, 2,050,000 paid, 290,000 cash return, 1,000,000 payment -> 2,000,000 balance
        pinv1 = PurchaseInvoiceService.create_invoice(
            company=self.company, membership=self.owner_m, invoice_date=today, branch_id=self.baghdad.id, warehouse_id=self.wh_bgw.id,
            supplier_name="TEST - شركة الرافدين للتجارة", currency=Currency.IQD, paid_amount="2050000.00", auto_post=True,
            lines=[
                {"product_id": str(self.fridge.id), "quantity": "5", "unit_cost": "720000.00"},
                {"product_id": str(self.tv.id), "quantity": "10", "unit_cost": "145000.00"},
            ],
            actor=self.owner, active_branch=self.baghdad,
        )
        ptv_line = pinv1.lines.get(product=self.tv)
        PurchaseReturnService.create_return(
            company=self.company, membership=self.owner_m, invoice_id=pinv1.id, return_date=today,
            settlement_type=PurchaseReturn.SettlementType.CASH, lines=[{"invoice_line_id": str(ptv_line.id), "quantity": "2"}],
            actor=self.owner,
        )
        SupplierPaymentService.create_payment(
            company=self.company, membership=self.owner_m, payment_date=today, invoice_id=pinv1.id,
            amount="1000000.00", actor=self.owner, active_branch=self.baghdad,
        )

        # Create contacts + opening balance customer
        cust = Contact.objects.create(company=self.company, contact_type=Contact.ContactType.CUSTOMER, code="CUS-0001", name="TEST - أسواق الرافدين", credit_limit_iqd=Decimal("500000.00"))
        supp = Contact.objects.create(company=self.company, contact_type=Contact.ContactType.SUPPLIER, code="SUP-0001", name="TEST - شركة الرافدين للتجارة")
        open_cust = Contact.objects.create(company=self.company, contact_type=Contact.ContactType.CUSTOMER, code="CUS-0002", name="TEST - محلات دجلة")
        ContactService.post_opening_balance(
            company=self.company, membership=self.owner_m, contact_id=open_cust.id,
            amount="100000.00", entry_date=today, currency=Currency.IQD, actor=self.owner, active_branch=self.baghdad,
        )

        # Verify statements & exact balances
        cust_st = ContactLedgerService.build_statement(company=self.company, membership=self.owner_m, contact=cust)
        self.assertEqual(Decimal(cust_st["closing_balance_iqd"]), Decimal("250000.00"))
        self.assertEqual(len(cust_st["lines"]), 4)  # invoice, initial cash, cash return, receipt

        supp_st = ContactLedgerService.build_statement(company=self.company, membership=self.owner_m, contact=supp)
        self.assertEqual(Decimal(supp_st["closing_balance_iqd"]), Decimal("2000000.00"))

        open_st = ContactLedgerService.build_statement(company=self.company, membership=self.owner_m, contact=open_cust)
        self.assertEqual(Decimal(open_st["closing_balance_iqd"]), Decimal("100000.00"))
        open_cust.refresh_from_db()
        self.assertEqual(open_cust.opening_journal_entry.status, JournalEntry.Status.POSTED)

        # Debts overview
        debts = ContactService.get_debts_overview(company=self.company, membership=self.owner_m)
        self.assertEqual(Decimal(debts["summary"]["receivables_iqd"]), Decimal("350000.00"))
        self.assertEqual(Decimal(debts["summary"]["payables_iqd"]), Decimal("2000000.00"))

    def test_credit_limit_inactive_customer_and_permissions(self):
        owner_client = self._login("owner@cnt.test")
        # Customer with credit limit 200,000
        r_c = owner_client.post(
            "/api/v1/contacts/",
            {"contact_type": "CUSTOMER", "name": "Limited Customer", "credit_limit_iqd": "200000.00"},
            format="json",
        )
        self.assertEqual(r_c.status_code, 201)
        cid = r_c.data["id"]

        # Credit sale of 850,000 exceeds 200,000 limit -> 400 CREDIT_LIMIT_EXCEEDED
        r_over = owner_client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": date.today().isoformat(),
                "customer_name": "Limited Customer",
                "paid_amount": "0.00",
                "auto_post": True,
                "lines": [{"product_id": str(self.fridge.id), "quantity": "1", "unit_price": "850000.00"}],
            },
            format="json",
        )
        self.assertEqual(r_over.status_code, 400)
        self.assertEqual(r_over.data["code"], "CREDIT_LIMIT_EXCEEDED")

        # Deactivate customer -> credit sale rejected (400 CUSTOMER_INACTIVE)
        owner_client.patch(f"/api/v1/contacts/{cid}/", {"is_active": False}, format="json")
        r_inact = owner_client.post(
            "/api/v1/sales/invoices/",
            {
                "invoice_date": date.today().isoformat(),
                "customer_name": "Limited Customer",
                "paid_amount": "0.00",
                "auto_post": True,
                "lines": [{"product_id": str(self.tv.id), "quantity": "1", "unit_price": "180000.00"}],
            },
            format="json",
        )
        self.assertEqual(r_inact.status_code, 400)
        self.assertEqual(r_inact.data["code"], "CUSTOMER_INACTIVE")

        # Cashier & Viewer read-only (cannot create contact or post opening balance)
        cashier_client = self._login("cashier@cnt.test")
        self.assertEqual(cashier_client.get("/api/v1/contacts/").status_code, 200)
        self.assertEqual(cashier_client.post("/api/v1/contacts/", {"contact_type": "CUSTOMER", "name": "X"}, format="json").status_code, 403)
        self.assertEqual(cashier_client.post(f"/api/v1/contacts/{cid}/opening-balance/", {"amount": "50000"}, format="json").status_code, 403)

        # Cross-company isolation
        other_client = self._login("other@cnt.test")
        self.assertEqual(other_client.get(f"/api/v1/contacts/{cid}/statement/").status_code, 404)
