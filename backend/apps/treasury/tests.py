from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.contacts.models import Contact
from apps.contacts.services import ContactLedgerService
from apps.inventory.models import Category, Product, UnitOfMeasure
from apps.inventory.services import InventoryMovementService, InventorySetupService, WarehouseService
from apps.sales.models import PriceTier
from apps.sales.services import SalesInvoiceService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.treasury.models import CashBankAccount, ExpenseCategory, TreasuryVoucher
from apps.treasury.services import CashBankService, TreasurySetupService, TreasuryVoucherService


class TreasuryPhase07Tests(TestCase):
    def setUp(self):
        self.password = "LedarTestPass!2026"
        self.company = Company.objects.create(code="TR-CO", name="Treasury Test Co")
        self.other_company = Company.objects.create(code="TR-OTHER", name="Other Co")
        self.baghdad = Branch.objects.create(company=self.company, code="BGW", name="Baghdad")
        self.basra = Branch.objects.create(company=self.company, code="BSR", name="Basra")
        Branch.objects.create(company=self.other_company, code="OB", name="Other Branch")

        self.owner = User.objects.create_user(email="owner@tr.test", password=self.password, full_name="Owner")
        self.keeper = User.objects.create_user(email="keeper@tr.test", password=self.password, full_name="Keeper")
        self.viewer = User.objects.create_user(email="viewer@tr.test", password=self.password, full_name="Viewer")
        self.other_owner = User.objects.create_user(email="other@tr.test", password=self.password, full_name="Other Owner")

        self.owner_m = CompanyMembership.objects.create(company=self.company, user=self.owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.company, user=self.keeper, role=CompanyMembership.Role.WAREHOUSE_KEEPER, branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH, assigned_branch=self.basra)
        CompanyMembership.objects.create(company=self.company, user=self.viewer, role=CompanyMembership.Role.VIEWER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)
        CompanyMembership.objects.create(company=self.other_company, user=self.other_owner, role=CompanyMembership.Role.OWNER, branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES)

        ChartOfAccountsService.ensure_default_chart(company=self.company, actor=self.owner)
        TreasurySetupService.ensure_defaults(company=self.company, actor=self.owner)
        InventorySetupService.ensure_defaults(company=self.company)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.baghdad)

        # Fund Baghdad cashbox with 1,000,000 IQD opening cash
        cash_acc = Account.objects.for_company(self.company).get(system_code="CASH")
        cap_acc = Account.objects.for_company(self.company).get(system_code="CAPITAL")
        JournalEntryService.create_system_entry(
            company=self.company, branch=self.baghdad, entry_date=date.today(),
            entry_type=JournalEntry.EntryType.OPENING, description="Opening cash",
            source_module="TEST_OPENING", source_reference="TEST-OPN-CASH",
            lines=[
                {"account_id": str(cash_acc.id), "movement_type": JournalLine.MovementType.OPENING, "debit": "1000000.00", "credit": "0.00"},
                {"account_id": str(cap_acc.id), "movement_type": JournalLine.MovementType.OPENING, "debit": "0.00", "credit": "1000000.00"},
            ],
            actor=self.owner,
        )

        self.bgw_cash = CashBankAccount.objects.for_company(self.company).get(
            branch=self.baghdad, kind=CashBankAccount.AccountKind.CASHBOX, currency=Currency.IQD, is_default=True
        )
        b_res = CashBankService.create_bank_or_cash_account(
            company=self.company, membership=self.owner_m, kind=CashBankAccount.AccountKind.BANK,
            name="Test Bank", bank_name="Rasheed", account_number="12345", currency=Currency.IQD,
            branch_id=self.baghdad.id, actor=self.owner, active_branch=self.baghdad,
        )
        self.bank = CashBankAccount.objects.get(id=b_res["id"])

    def _login(self, email):
        c = APIClient()
        res = c.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)
        return c

    def test_receipt_expense_transfer_and_balances(self):
        today = date.today()
        pcs = UnitOfMeasure.objects.for_company(self.company).get(code="PCS")
        cat = Category.objects.create(company=self.company, code="APPL", name="Appliances")
        tv = Product.objects.create(company=self.company, code="TV", name="TV", category=cat, base_unit=pcs, retail_price_iqd=Decimal("250000.00"), wholesale_price_iqd=Decimal("200000.00"))
        InventoryMovementService.post_opening_stock(
            company=self.company, membership=self.owner_m, warehouse_id=self.wh_bgw.id, doc_date=today,
            lines=[{"product_id": str(tv.id), "quantity": "5", "unit_cost_iqd": "140000.00"}], actor=self.owner,
        )
        cust = Contact.objects.create(company=self.company, contact_type=Contact.ContactType.CUSTOMER, code="CUS-1", name="Test Cust")
        inv = SalesInvoiceService.create_invoice(
            company=self.company, membership=self.owner_m, invoice_date=today, branch_id=self.baghdad.id, warehouse_id=self.wh_bgw.id,
            customer_name="Test Cust", currency=Currency.IQD, price_tier=PriceTier.RETAIL, paid_amount="0.00", auto_post=True,
            lines=[{"product_id": str(tv.id), "quantity": "1", "unit_price": "250000.00"}], actor=self.owner, active_branch=self.baghdad,
        )

        # 1. Receipt 50,000 linked to invoice -> customer balance 200,000, cashbox 1,050,000
        rv = TreasuryVoucherService.create_voucher(
            company=self.company, membership=self.owner_m, voucher_type=TreasuryVoucher.VoucherType.RECEIPT,
            voucher_date=today, cash_account_id=self.bgw_cash.id, amount="50000.00",
            contact_id=cust.id, sales_invoice_id=inv.id, description="Receipt 50k", actor=self.owner,
        )
        bal_iqd, _ = ContactLedgerService.get_contact_balance(company=self.company, membership=self.owner_m, contact=cust)
        self.assertEqual(bal_iqd, Decimal("200000.00"))
        self.assertEqual(CashBankService.get_account_balance(company=self.company, membership=self.owner_m, account=self.bgw_cash), Decimal("1050000.00"))

        # 2. Expense Rent 100,000 -> cashbox 950,000
        rent = ExpenseCategory.objects.for_company(self.company).get(code="RENT")
        TreasuryVoucherService.create_voucher(
            company=self.company, membership=self.owner_m, voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
            voucher_date=today, cash_account_id=self.bgw_cash.id, amount="100000.00",
            expense_category_id=rent.id, description="Rent 100k", actor=self.owner,
        )
        self.assertEqual(CashBankService.get_account_balance(company=self.company, membership=self.owner_m, account=self.bgw_cash), Decimal("950000.00"))

        # 3. Transfer 200,000 from cashbox to bank -> cashbox 750,000, bank 200,000
        TreasuryVoucherService.create_voucher(
            company=self.company, membership=self.owner_m, voucher_type=TreasuryVoucher.VoucherType.TRANSFER,
            voucher_date=today, cash_account_id=self.bgw_cash.id, destination_cash_account_id=self.bank.id,
            amount="200000.00", description="Transfer 200k", actor=self.owner,
        )
        self.assertEqual(CashBankService.get_account_balance(company=self.company, membership=self.owner_m, account=self.bgw_cash), Decimal("750000.00"))
        self.assertEqual(CashBankService.get_account_balance(company=self.company, membership=self.owner_m, account=self.bank), Decimal("200000.00"))

        # 4. Cancel receipt with reversal -> restores customer balance to 250,000
        TreasuryVoucherService.cancel_voucher(
            company=self.company, membership=self.owner_m, voucher_id=rv["id"], reason="Test cancel", actor=self.owner,
        )
        bal_after, _ = ContactLedgerService.get_contact_balance(company=self.company, membership=self.owner_m, contact=cust)
        self.assertEqual(bal_after, Decimal("250000.00"))

    def test_insufficient_balance_supplier_credit_limit_immutability_and_rbac(self):
        owner_client = self._login("owner@tr.test")
        # Payment exceeding cashbox balance (1,000,000) -> 400 INSUFFICIENT_TREASURY_BALANCE
        r_over = owner_client.post(
            "/api/v1/treasury/vouchers/",
            {"voucher_type": "EXPENSE", "cash_account_id": str(self.bgw_cash.id), "amount": "9999999.00"},
            format="json",
        )
        self.assertEqual(r_over.status_code, 400)
        self.assertEqual(r_over.data["code"], "INSUFFICIENT_TREASURY_BALANCE")

        # Posted voucher cannot be edited or deleted directly
        r_ok = owner_client.post(
            "/api/v1/treasury/vouchers/",
            {"voucher_type": "EXPENSE", "cash_account_id": str(self.bgw_cash.id), "amount": "10000.00", "description": "Coffee"},
            format="json",
        )
        self.assertEqual(r_ok.status_code, 201)
        vid = r_ok.data["id"]
        self.assertEqual(owner_client.patch(f"/api/v1/treasury/vouchers/{vid}/", {}, format="json").status_code, 400)
        self.assertEqual(owner_client.delete(f"/api/v1/treasury/vouchers/{vid}/").status_code, 400)

        # Supplier credit limit guard on credit purchase
        pcs = UnitOfMeasure.objects.for_company(self.company).get(code="PCS")
        tv = Product.objects.create(company=self.company, code="TV2", name="TV2", base_unit=pcs)
        Contact.objects.create(company=self.company, contact_type=Contact.ContactType.SUPPLIER, code="SUP-L", name="Limited Supp", credit_limit_iqd=Decimal("100000.00"))
        r_sup = owner_client.post(
            "/api/v1/purchases/invoices/",
            {
                "supplier_name": "Limited Supp",
                "paid_amount": "0.00",
                "lines": [{"product_id": str(tv.id), "quantity": "2", "unit_cost": "100000.00"}],
            },
            format="json",
        )
        self.assertEqual(r_sup.status_code, 400)
        self.assertEqual(r_sup.data["code"], "CREDIT_LIMIT_EXCEEDED")

        # Warehouse keeper forbidden from treasury (403); viewer read-only (403 on POST)
        keeper_client = self._login("keeper@tr.test")
        self.assertEqual(keeper_client.get("/api/v1/treasury/accounts/").status_code, 403)
        viewer_client = self._login("viewer@tr.test")
        self.assertEqual(viewer_client.get("/api/v1/treasury/accounts/").status_code, 200)
        self.assertEqual(viewer_client.post("/api/v1/treasury/vouchers/", {}, format="json").status_code, 403)

        # Cross-company isolation
        other_client = self._login("other@tr.test")
        self.assertEqual(other_client.get(f"/api/v1/treasury/accounts/{self.bgw_cash.id}/statement/").status_code, 404)
