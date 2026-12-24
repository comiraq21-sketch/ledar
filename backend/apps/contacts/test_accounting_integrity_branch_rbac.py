from datetime import date
from decimal import Decimal
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.accounts.models import User
from apps.accounts.role_service import RoleService
from apps.contacts.import_service import ContactImportService
from apps.contacts.models import AdjustmentVoucher, Contact
from apps.contacts.services import ContactService
from apps.contacts.voucher_service import AdjustmentVoucherService
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import DISPLAYABLE_PERMISSION_KEYS, ROLE_PERMISSIONS
from apps.inventory.models import Product, UnitOfMeasure
from apps.inventory.services import InventoryMovementService, InventorySetupService, WarehouseService
from apps.purchases.services import PurchaseInvoiceService, SupplierPaymentService
from apps.reports.services import ReportsService
from apps.sales.models import PriceTier
from apps.sales.services import CustomerReceiptService, SalesInvoiceService
from apps.tenants.models import Branch, Company, CompanyMembership, CompanyRole, Currency, ExchangeRate


class AccountingIntegrityBranchAndRbacTests(TestCase):
    def setUp(self):
        self.password = "IntegrityTest#2026!"
        self.company = Company.objects.create(name="TEST Integrity Co", code="INT-A", base_currency=Currency.IQD)
        self.baghdad = Branch.objects.create(company=self.company, name="TEST Baghdad", code="BGW")
        self.basra = Branch.objects.create(company=self.company, name="TEST Basra", code="BSR")
        ChartOfAccountsService.ensure_default_chart(company=self.company)
        InventorySetupService.ensure_defaults(company=self.company)
        self.wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.baghdad)
        self.wh_bsr = WarehouseService.ensure_default_warehouse_for_branch(company=self.company, branch=self.basra)
        ExchangeRate.objects.create(company=self.company, rate=Decimal("1310.000000"), effective_date=date.today())

        self.owner = User.objects.create_user(email="owner@int.test", password=self.password, full_name="Owner Int")
        self.owner_m = CompanyMembership.objects.create(
            user=self.owner,
            company=self.company,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.bsr_user = User.objects.create_user(email="bsr@int.test", password=self.password, full_name="Basra User")
        self.bsr_m = CompanyMembership.objects.create(
            user=self.bsr_user,
            company=self.company,
            role=CompanyMembership.Role.ACCOUNTANT,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH,
            assigned_branch=self.basra,
        )

        # Second company for strict tenant isolation check
        self.company_b = Company.objects.create(name="Other Co B", code="INT-B", base_currency=Currency.IQD)
        self.br_b = Branch.objects.create(company=self.company_b, name="Erbil B", code="EBL")
        self.owner_b = User.objects.create_user(email="ownerb@int.test", password=self.password, full_name="Owner B")
        CompanyMembership.objects.create(
            user=self.owner_b,
            company=self.company_b,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

        self.unit = UnitOfMeasure.objects.for_company(self.company).first()
        self.prod = Product.objects.create(
            company=self.company,
            code="P-01",
            name="Test TV",
            base_unit=self.unit,
            retail_price_iqd=Decimal("200000.00"),
            wholesale_price_iqd=Decimal("180000.00"),
            reorder_level=Decimal("5.000"),
        )
        InventoryMovementService.post_opening_stock(
            company=self.company,
            membership=self.owner_m,
            warehouse_id=self.wh_bgw.id,
            doc_date=date.today(),
            lines=[{"product_id": str(self.prod.id), "quantity": "20", "unit_cost_iqd": "100000.00"}],
            actor=self.owner,
        )
        self.acc = {
            a.system_code: a
            for a in Account.objects.for_company(self.company).filter(system_code__isnull=False)
        }
        self.client = APIClient()

    def _login(self, email):
        self.client.post("/api/v1/auth/logout/")
        res = self.client.post("/api/v1/auth/login/", {"email": email, "password": self.password}, format="json")
        self.assertEqual(res.status_code, 200)
        return res.data

    def test_trial_balance_parity_with_reversals_import_rollback_and_manual_ar_je(self):
        today = date.today()
        cust = Contact.objects.create(
            company=self.company, contact_type=Contact.ContactType.CUSTOMER, code="CUS-0001", name="أسواق الرافدين"
        )
        supp = Contact.objects.create(
            company=self.company, contact_type=Contact.ContactType.SUPPLIER, code="SUP-0001", name="شركة المورد"
        )

        # 1. Manual JE touching AR (mirrors JE-2026-0001) + another manual JE that is REVERSED (mirrors JE-2026-0025/0026)
        JournalEntryService.create_entry(
            company=self.company,
            membership=self.owner_m,
            entry_date=today,
            currency=Currency.IQD,
            entry_type=JournalEntry.EntryType.MANUAL,
            description="قيد بيع يدوي موثق",
            lines=[
                {"account_id": str(self.acc["AR"].id), "party_type": "CUSTOMER", "party_name": cust.name, "debit": "700000.00", "credit": "0.00"},
                {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "700000.00"},
            ],
            branch_id=self.baghdad.id,
            auto_post=True,
            actor=self.owner,
            active_branch=self.baghdad,
        )
        je_to_rev = JournalEntryService.create_entry(
            company=self.company,
            membership=self.owner_m,
            entry_date=today,
            currency=Currency.IQD,
            entry_type=JournalEntry.EntryType.MANUAL,
            description="قيد معكوس",
            lines=[
                {"account_id": str(self.acc["AR"].id), "party_type": "CUSTOMER", "party_name": cust.name, "debit": "45000.00", "credit": "0.00"},
                {"account_id": str(self.acc["CASH"].id), "debit": "0.00", "credit": "45000.00"},
            ],
            branch_id=self.baghdad.id,
            auto_post=True,
            actor=self.owner,
            active_branch=self.baghdad,
        )
        JournalEntryService.reverse_entry(
            company=self.company, membership=self.owner_m, entry_id=je_to_rev.id, actor=self.owner
        )

        # 2. Operational Sales Invoice (400,000 remaining) + Receipt (150,000) + Allowance (1,000)
        inv = SalesInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_m,
            invoice_date=today,
            customer_name=cust.name,
            currency=Currency.IQD,
            price_tier=PriceTier.RETAIL,
            paid_amount="200000.00",
            auto_post=True,
            branch_id=self.baghdad.id,
            warehouse_id=self.wh_bgw.id,
            lines=[{"product_id": str(self.prod.id), "quantity": "3", "unit_price": "200000.00"}],
            actor=self.owner,
            active_branch=self.baghdad,
        )
        CustomerReceiptService.create_receipt(
            company=self.company,
            membership=self.owner_m,
            receipt_date=today,
            invoice_id=inv.id,
            amount="150000.00",
            actor=self.owner,
            active_branch=self.baghdad,
        )
        AdjustmentVoucherService.create_voucher(
            company=self.company,
            membership=self.owner_m,
            voucher_kind=AdjustmentVoucher.VoucherKind.SALES_ALLOWANCE,
            invoice_id=inv.id,
            voucher_date=today,
            reason="سماح فحص",
            amount="1000.00",
            post_now=True,
            actor=self.owner,
            active_branch=self.baghdad,
        )

        # 3. Operational Purchase Invoice (3,000,000 remaining) + Payment (1,000,000) + Purchase Allowance (1,000)
        pinv = PurchaseInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_m,
            invoice_date=today,
            supplier_name=supp.name,
            currency=Currency.IQD,
            paid_amount="1000000.00",
            auto_post=True,
            branch_id=self.baghdad.id,
            warehouse_id=self.wh_bgw.id,
            lines=[{"product_id": str(self.prod.id), "quantity": "20", "unit_cost": "200000.00"}],
            actor=self.owner,
            active_branch=self.baghdad,
        )
        SupplierPaymentService.create_payment(
            company=self.company,
            membership=self.owner_m,
            payment_date=today,
            invoice_id=pinv.id,
            amount="1000000.00",
            actor=self.owner,
            active_branch=self.baghdad,
        )
        AdjustmentVoucherService.create_voucher(
            company=self.company,
            membership=self.owner_m,
            voucher_kind=AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE,
            invoice_id=pinv.id,
            voucher_date=today,
            reason="سماح مشتريات",
            amount="1000.00",
            post_now=True,
            actor=self.owner,
            active_branch=self.baghdad,
        )

        # 4. Import batch of suppliers (IQD + USD) then ROLLBACK -> must leave ZERO residual in Trial Balance!
        batch = ContactImportService.commit_import(
            company=self.company,
            membership=self.owner_m,
            contact_type=Contact.ContactType.SUPPLIER,
            opening_date=today,
            filename="test-supp.csv",
            rows=[
                {"row_number": 2, "name": "مورد مستورد IQD", "phone": "07701", "address": "", "opening_balance": "500000.00", "balance_direction": "CREDIT", "currency": "IQD", "branch_name": "", "notes": "", "duplicate_action": "CREATE"},
                {"row_number": 3, "name": "مورد مستورد USD", "phone": "07702", "address": "", "opening_balance": "300.00", "balance_direction": "CREDIT", "currency": "USD", "branch_name": "", "notes": "", "duplicate_action": "CREATE"},
            ],
            actor=self.owner,
            active_branch=self.baghdad,
        )
        ContactImportService.rollback_batch(
            company=self.company,
            membership=self.owner_m,
            batch_id=batch["id"],
            reason="تراجع فحص",
            actor=self.owner,
            active_branch=self.baghdad,
        )

        # 5. Assert 100% parity across Trial Balance, Contacts List, and Dashboard!
        tb = ReportsService.trial_balance(company=self.company, membership=self.owner_m)
        self.assertTrue(tb["totals"]["is_balanced"])
        self.assertEqual(Decimal(tb["totals"]["difference"]), Decimal("0.00"))
        tb_by_code = {r["code"]: r for r in tb["rows"]}

        cust_list = ContactService.list_contacts(company=self.company, membership=self.owner_m, contact_type="CUSTOMER")
        supp_list = ContactService.list_contacts(company=self.company, membership=self.owner_m, contact_type="SUPPLIER")
        dash = ReportsService.dashboard_summary(company=self.company, membership=self.owner_m)

        expected_ar = Decimal("949000.00")   # 700,000 manual + 400,000 inv - 150,000 rcv - 1,000 allow
        expected_ap = Decimal("1999000.00")  # 3,000,000 pinv - 1,000,000 pay - 1,000 allow

        self.assertEqual(Decimal(tb_by_code["1103"]["balance_debit"]), expected_ar)
        self.assertEqual(Decimal(cust_list["summary"]["total_balance_iqd"]), expected_ar)
        self.assertEqual(Decimal(dash["kpis"]["ar_iqd"]), expected_ar)

        self.assertEqual(Decimal(tb_by_code["2101"]["balance_credit"]), expected_ap)
        self.assertEqual(Decimal(supp_list["summary"]["total_balance_iqd"]), expected_ap)
        self.assertEqual(Decimal(dash["kpis"]["ap_iqd"]), expected_ap)

        # Opening balance equity account (3103) must be 0.00 after rollback!
        self.assertEqual(Decimal(tb_by_code["3103"]["net_balance"]), Decimal("0.00"))

        # Manual JE touching AR/AP without party_name MUST be rejected
        with self.assertRaises(ValidationServiceError) as ctx:
            JournalEntryService.create_entry(
                company=self.company,
                membership=self.owner_m,
                entry_date=today,
                currency=Currency.IQD,
                entry_type=JournalEntry.EntryType.MANUAL,
                description="قيد بدون عميل",
                lines=[
                    {"account_id": str(self.acc["AR"].id), "debit": "1000.00", "credit": "0.00"},
                    {"account_id": str(self.acc["SALES"].id), "debit": "0.00", "credit": "1000.00"},
                ],
                branch_id=self.baghdad.id,
                auto_post=True,
                actor=self.owner,
                active_branch=self.baghdad,
            )
        self.assertEqual(ctx.exception.code, "PARTY_REQUIRED_FOR_CONTROL_ACCOUNT")

    def test_posted_journal_entry_strict_immutability_api_and_orm(self):
        self._login("owner@int.test")
        today = date.today().isoformat()
        res = self.client.post(
            "/api/v1/accounting/entries/",
            {
                "entry_date": today,
                "branch_id": str(self.baghdad.id),
                "currency": "IQD",
                "entry_type": "MANUAL",
                "description": "Immutable posted JE",
                "auto_post": True,
                "lines": [
                    {"account_id": str(self.acc["CASH"].id), "debit": "50000.00", "credit": "0.00"},
                    {"account_id": str(self.acc["CAPITAL"].id), "debit": "0.00", "credit": "50000.00"},
                ],
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        eid = res.data["id"]

        # API PATCH, PUT, DELETE must all fail with 400 POSTED_ENTRY_IMMUTABLE
        for method in ("patch", "put"):
            r = getattr(self.client, method)(f"/api/v1/accounting/entries/{eid}/", {"description": "Tampered"}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertEqual(r.data["code"], "POSTED_ENTRY_IMMUTABLE")

        r_del = self.client.delete(f"/api/v1/accounting/entries/{eid}/")
        self.assertEqual(r_del.status_code, 400)
        self.assertEqual(r_del.data["code"], "POSTED_ENTRY_IMMUTABLE")

        # ORM-level mutation of JournalEntry or JournalLine must also be blocked!
        je = JournalEntry.objects.get(id=eid)
        je.description = "Direct ORM tamper"
        with self.assertRaises(ValidationServiceError) as ctx:
            je.save()
        self.assertEqual(ctx.exception.code, "POSTED_ENTRY_IMMUTABLE")

        ln = je.lines.first()
        ln.debit = Decimal("99999.00")
        with self.assertRaises(ValidationServiceError) as ctx2:
            ln.save()
        self.assertEqual(ctx2.exception.code, "POSTED_ENTRY_IMMUTABLE")

        with self.assertRaises(ValidationServiceError) as ctx3:
            ln.delete()
        self.assertEqual(ctx3.exception.code, "POSTED_ENTRY_IMMUTABLE")

        # Reversal endpoint still works cleanly
        r_rev = self.client.post(f"/api/v1/accounting/entries/{eid}/reverse/", {}, format="json")
        self.assertEqual(r_rev.status_code, 201)

    def test_branch_filtering_and_explicit_all_branches_option(self):
        today = date.today()
        # Create one invoice in Baghdad ONLY (0 invoices in Basra)
        SalesInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_m,
            invoice_date=today,
            customer_name="عميل بغداد",
            currency=Currency.IQD,
            price_tier=PriceTier.RETAIL,
            paid_amount="200000.00",
            auto_post=True,
            branch_id=self.baghdad.id,
            warehouse_id=self.wh_bgw.id,
            lines=[{"product_id": str(self.prod.id), "quantity": "1", "unit_price": "200000.00"}],
            actor=self.owner,
            active_branch=self.baghdad,
        )

        # Owner logs in -> default active branch is Baghdad (SINGLE mode)
        sess = self._login("owner@int.test")
        self.assertEqual(sess["active_branch"]["id"], str(self.baghdad.id))
        self.assertEqual(sess["branch_view_mode"], "SINGLE")
        self.assertTrue(sess["can_view_all_branches"])
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/").data), 1)

        # Switch topbar branch to Basra -> Baghdad invoice MUST NOT appear!
        sw_bsr = self.client.post("/api/v1/auth/switch-branch/", {"branch_id": str(self.basra.id)}, format="json")
        self.assertEqual(sw_bsr.status_code, 200)
        self.assertEqual(sw_bsr.data["branch_view_mode"], "SINGLE")
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/").data), 0)
        self.assertEqual(len(self.client.get("/api/v1/accounting/entries/").data), 0)

        # Switch topbar explicitly to ALL -> Baghdad invoice appears!
        sw_all = self.client.post("/api/v1/auth/switch-branch/", {"branch_id": "ALL"}, format="json")
        self.assertEqual(sw_all.status_code, 200)
        self.assertEqual(sw_all.data["branch_view_mode"], "ALL")
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/").data), 1)

        # Single-branch Basra user CANNOT switch to ALL or query Baghdad
        self._login("bsr@int.test")
        sw_forbid = self.client.post("/api/v1/auth/switch-branch/", {"branch_id": "ALL"}, format="json")
        self.assertEqual(sw_forbid.status_code, 403)
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/?branch_id=ALL").data), 0)
        self.assertEqual(len(self.client.get(f"/api/v1/sales/invoices/?branch_id={self.baghdad.id}").data), 0)

        # Company B Owner NEVER sees Company A even with ?branch_id=ALL
        self._login("ownerb@int.test")
        self.assertEqual(len(self.client.get("/api/v1/sales/invoices/?branch_id=ALL").data), 0)

    def test_role_seed_never_mutates_existing_roles_and_viewer_logic(self):
        # Seed roles once
        RoleService.ensure_default_roles(company=self.company)
        viewer_role = CompanyRole.objects.get(company=self.company, code="VIEWER")
        cashier_role = CompanyRole.objects.get(company=self.company, code="CASHIER")

        # Default Viewer has pure read-only keys (<= Cashier, 0 write/delete/post keys)
        viewer_disp = set(viewer_role.permissions) & DISPLAYABLE_PERMISSION_KEYS
        cashier_disp = set(cashier_role.permissions) & DISPLAYABLE_PERMISSION_KEYS
        self.assertLessEqual(len(viewer_disp), len(cashier_disp))
        for forbidden_suffix in (".manage", ".edit", ".delete", ".post", ".cancel", ".pos", ".receipt", ".payment"):
            self.assertFalse(any(p.endswith(forbidden_suffix) for p in viewer_disp))

        # Customize Manager role -> re-running ensure_default_roles MUST NOT overwrite it!
        mgr_role = CompanyRole.objects.get(company=self.company, code="MANAGER")
        custom_perms = ["module.dashboard", "sales.view", "reports.view"]
        mgr_role.permissions = custom_perms
        mgr_role.save(update_fields=["permissions", "updated_at"])

        RoleService.ensure_default_roles(company=self.company)
        mgr_role.refresh_from_db()
        self.assertEqual(mgr_role.permissions, custom_perms)
