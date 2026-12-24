import io
from datetime import date
from decimal import Decimal
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounting.models import JournalEntry
from apps.accounting.services import ChartOfAccountsService
from apps.audit.models import AuditLog
from apps.contacts.models import AdjustmentVoucher, Contact, ContactImportBatch
from apps.inventory.models import Category, InventoryDocument, Product, StockMovement, UnitOfMeasure, Warehouse
from apps.purchases.services import PurchaseInvoiceService
from apps.reports.services import ReportsService
from apps.sales.services import SalesInvoiceService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency


class ImportVouchersRbacAndConsistencyTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(
            name="شركة ليدار للفحص",
            code="LEDAR-TEST",
            base_currency=Currency.IQD,
            secondary_currency=Currency.USD,
        )
        self.branch1 = Branch.objects.create(company=self.company, name="الفرع الرئيسي", code="MAIN")
        self.branch2 = Branch.objects.create(company=self.company, name="فرع الكرادة", code="KRD")
        ChartOfAccountsService.ensure_default_chart(company=self.company)

        self.owner = User.objects.create_user(
            email="owner@ledar.test",
            password="OwnerPassword123!",
            full_name="المالك الرئيسي",
        )
        self.owner_mem = CompanyMembership.objects.create(
            company=self.company,
            user=self.owner,
            role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

        self.limited_user = User.objects.create_user(
            email="limited@ledar.test",
            password="LimitedPassword123!",
            full_name="مستخدم محدود",
        )
        self.limited_mem = CompanyMembership.objects.create(
            company=self.company,
            user=self.limited_user,
            role=CompanyMembership.Role.VIEWER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

        self.client = APIClient()
        self._login(self.client, "owner@ledar.test", "OwnerPassword123!")

        self.limited_client = APIClient()
        self._login(self.limited_client, "limited@ledar.test", "LimitedPassword123!")

    def _login(self, client: APIClient, email: str, password: str):
        resp = client.post("/api/v1/auth/login/", {"email": email, "password": password}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)

    def test_contacts_import_preview_commit_statement_and_rollback(self):
        # 1) Template download (xlsx & csv)
        r_xlsx = self.client.get("/api/v1/contacts/import/template/?contact_type=CUSTOMER&file_format=xlsx")
        self.assertEqual(r_xlsx.status_code, 200)
        self.assertIn("spreadsheetml", r_xlsx["Content-Type"])

        # 2) Pre-existing customer to test duplicate detection & UPDATE without duplicating balance
        existing = Contact.objects.create(
            company=self.company,
            contact_type=Contact.ContactType.CUSTOMER,
            code="CUS-0001",
            name="عميل قديم",
            phone="07700001111",
            created_by=self.owner,
        )

        # 3) Build CSV with: 2 ready (عليه + له), 1 duplicate in system, 1 invalid error row
        csv_content = (
            "الاسم,الهاتف,العنوان,الرصيد الافتتاحي,اتجاه الرصيد,العملة,الفرع,ملاحظة\n"
            "عميل مستورد 1,07711112222,بغداد,250000,عليه,دينار,,رصيد افتتاحي\n"
            "عميل مستورد 2,07722223333,البصرة,50000,له,دينار,,دفعة مقدمة\n"
            "عميل قديم,07700001111,عنوان محدث,999999,عليه,دينار,,تحديث بيانات فقط\n"
            ",07799998888,بلا اسم,-50,عليه,دينار,,خطأ\n"
        ).encode("utf-8-sig")

        f = SimpleUploadedFile("customers.csv", csv_content, content_type="text/csv")
        prev = self.client.post(
            "/api/v1/contacts/import/preview/",
            {"contact_type": "CUSTOMER", "opening_date": "2026-12-24", "file": f},
            format="multipart",
        )
        self.assertEqual(prev.status_code, 200, prev.content)
        pdata = prev.json()
        self.assertEqual(pdata["summary"]["ready_count"], 2)
        self.assertEqual(pdata["summary"]["duplicate_count"], 1)
        self.assertEqual(pdata["summary"]["error_count"], 1)
        self.assertEqual(pdata["summary"]["totals_by_currency"]["IQD"]["debit"], "250000.00")
        self.assertEqual(pdata["summary"]["totals_by_currency"]["IQD"]["credit"], "50000.00")

        # Mark duplicate row to UPDATE metadata only
        rows = pdata["rows"]
        for r in rows:
            if r["status"] == "DUPLICATE":
                r["duplicate_action"] = "UPDATE"

        # 4) Limited user cannot commit import
        r_forbid = self.limited_client.post(
            "/api/v1/contacts/import/commit/",
            {
                "contact_type": "CUSTOMER",
                "opening_date": "2026-12-24",
                "filename": "customers.csv",
                "rows": rows,
                "allow_skip_errors": True,
            },
            format="json",
        )
        self.assertEqual(r_forbid.status_code, 403)

        # 5) Owner commits batch
        commit = self.client.post(
            "/api/v1/contacts/import/commit/",
            {
                "contact_type": "CUSTOMER",
                "opening_date": "2026-12-24",
                "filename": "customers.csv",
                "rows": rows,
                "allow_skip_errors": True,
            },
            format="json",
        )
        self.assertEqual(commit.status_code, 201, commit.content)
        batch = commit.json()
        self.assertEqual(batch["created_count"], 2)
        self.assertEqual(batch["updated_count"], 1)
        self.assertEqual(batch["error_count"], 1)
        self.assertIsNotNone(batch["journal_entry_iqd_id"])

        # Verify updated contact got new address WITHOUT balance duplication
        existing.refresh_from_db()
        self.assertEqual(existing.address, "عنوان محدث")
        st_existing = self.client.get(f"/api/v1/contacts/{existing.id}/statement/").json()
        self.assertEqual(st_existing["closing_balance_iqd"], "0.00")

        # Verify imported customer 1 statement shows 250,000.00 from Day 1
        c1 = Contact.objects.get(company=self.company, name="عميل مستورد 1")
        st1 = self.client.get(f"/api/v1/contacts/{c1.id}/statement/").json()
        self.assertEqual(st1["closing_balance_iqd"], "250000.00")

        # Verify imported customer 2 statement shows -50,000.00 (له)
        c2 = Contact.objects.get(company=self.company, name="عميل مستورد 2")
        st2 = self.client.get(f"/api/v1/contacts/{c2.id}/statement/").json()
        self.assertEqual(st2["closing_balance_iqd"], "-50000.00")

        # 6) Rollback batch -> reverses JE, deletes ONLY imported contacts, preserves existing
        rb = self.client.post(
            f"/api/v1/contacts/import/batches/{batch['id']}/rollback/",
            {"reason": "اختبار التراجع"},
            format="json",
        )
        self.assertEqual(rb.status_code, 200, rb.content)
        self.assertEqual(rb.json()["status"], "ROLLED_BACK")
        self.assertFalse(Contact.objects.filter(company=self.company, name="عميل مستورد 1").exists())
        self.assertFalse(Contact.objects.filter(company=self.company, name="عميل مستورد 2").exists())
        self.assertTrue(Contact.objects.filter(id=existing.id).exists())
        je = JournalEntry.objects.get(id=batch["journal_entry_iqd_id"])
        self.assertEqual(je.status, JournalEntry.Status.REVERSED)

    def test_discount_and_allowance_vouchers_lifecycle(self):
        # Setup warehouse, product, stock, customer & posted sales invoice
        wh = Warehouse.objects.create(company=self.company, branch=self.branch1, code="WH1", name="المخزن الرئيسي", is_default=True)
        unit = UnitOfMeasure.objects.create(company=self.company, code="PCS", name="قطعة")
        cat = Category.objects.create(company=self.company, code="GEN", name="عام")
        prod = Product.objects.create(
            company=self.company,
            code="P-001",
            name="صنف فحص",
            category=cat,
            base_unit=unit,
            retail_price_iqd=Decimal("100000.00"),
            reorder_level=Decimal("5.000"),
        )
        # Seed stock via InventoryDocument + StockMovement
        doc = InventoryDocument.objects.create(
            company=self.company,
            branch=self.branch1,
            doc_type=InventoryDocument.DocType.OPENING,
            document_number="OPN-2026-0001",
            doc_date=date(2026, 12, 1),
            warehouse=wh,
            created_by=self.owner,
        )
        StockMovement.objects.create(
            company=self.company,
            branch=self.branch1,
            warehouse=wh,
            document=doc,
            product=prod,
            movement_type=StockMovement.MovementType.OPENING_IN,
            movement_date=date(2026, 12, 1),
            quantity_in=Decimal("20.000"),
            quantity_out=Decimal("0.000"),
            unit_cost_iqd=Decimal("50000.00"),
            total_cost_iqd=Decimal("1000000.00"),
            created_by=self.owner,
        )
        cust = Contact.objects.create(
            company=self.company,
            contact_type=Contact.ContactType.CUSTOMER,
            code="CUS-0100",
            name="عميل السماح",
            created_by=self.owner,
        )
        inv = SalesInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_mem,
            branch_id=self.branch1.id,
            warehouse_id=wh.id,
            invoice_date=date(2026, 12, 24),
            customer_name=cust.name,
            currency=Currency.IQD,
            lines=[{"product_id": prod.id, "quantity": Decimal("2"), "unit_price": Decimal("100000.00")}],
            paid_amount=Decimal("50000.00"),
            actor=self.owner,
        )
        inv = SalesInvoiceService.post_invoice(
            company=self.company, membership=self.owner_mem, invoice_id=inv.id, actor=self.owner
        )
        # Total = 200,000, Paid = 50,000, Remaining = 150,000
        self.assertEqual(inv.remaining_amount, Decimal("150000.00"))

        # 1) Exceeding remaining amount must fail with clear 400 error (never 500)
        bad = self.client.post(
            "/api/v1/sales/discount-vouchers/",
            {
                "voucher_kind": "SALES_ALLOWANCE",
                "invoice_id": str(inv.id),
                "amount": "200000.00",
                "reason": "سماح زائد",
                "post_now": True,
            },
            format="json",
        )
        self.assertEqual(bad.status_code, 400)
        self.assertIn("يتجاوز المتبقي", str(bad.json()))

        # 2) Preview JE & balance impact before posting
        prev = self.client.post(
            "/api/v1/sales/discount-vouchers/preview/",
            {
                "voucher_kind": "SALES_ALLOWANCE",
                "invoice_id": str(inv.id),
                "percentage": "10",
                "reason": "سماح تجاري 10%",
            },
            format="json",
        )
        self.assertEqual(prev.status_code, 200, prev.content)
        self.assertEqual(prev.json()["amount"], "20000.00")
        self.assertEqual(prev.json()["invoice_remaining_after"], "130000.00")
        self.assertEqual(len(prev.json()["journal_lines"]), 2)

        # 3) Create & post SALES_ALLOWANCE of 20,000 IQD
        created = self.client.post(
            "/api/v1/sales/discount-vouchers/",
            {
                "voucher_kind": "SALES_ALLOWANCE",
                "invoice_id": str(inv.id),
                "amount": "20000.00",
                "reason": "سماح تجاري بعد الفاتورة",
                "post_now": True,
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.content)
        v = created.json()
        self.assertEqual(v["status"], "POSTED")
        self.assertIsNotNone(v["journal_entry_id"])

        inv.refresh_from_db()
        self.assertEqual(inv.remaining_amount, Decimal("130000.00"))

        # Statement reflects 150,000 - 20,000 = 130,000
        st = self.client.get(f"/api/v1/contacts/{cust.id}/statement/").json()
        self.assertEqual(st["closing_balance_iqd"], "130000.00")

        # 4) Cancel with reversal (mandatory reason)
        no_reason = self.client.post(f"/api/v1/sales/discount-vouchers/{v['id']}/cancel/", {}, format="json")
        self.assertEqual(no_reason.status_code, 400)

        cancelled = self.client.post(
            f"/api/v1/sales/discount-vouchers/{v['id']}/cancel/",
            {"reason": "إدخال بالخطأ"},
            format="json",
        )
        self.assertEqual(cancelled.status_code, 200, cancelled.content)
        self.assertEqual(cancelled.json()["status"], "CANCELLED")
        self.assertIsNotNone(cancelled.json()["reversal_journal_entry_id"])
        inv.refresh_from_db()
        self.assertEqual(inv.remaining_amount, Decimal("150000.00"))

    def test_granular_permissions_immediate_enforcement_and_last_owner_protection(self):
        # 1) Last owner cannot be deactivated or demoted
        r_demote = self.client.patch(
            f"/api/v1/auth/users/{self.owner_mem.id}/",
            {"role": "MANAGER"},
            format="json",
        )
        self.assertEqual(r_demote.status_code, 400)
        self.assertIn("LAST_OWNER_PROTECTED", str(r_demote.json()))

        # 2) Limited user initially has contacts.view -> 200
        self.assertEqual(self.limited_client.get("/api/v1/contacts/").status_code, 200)

        # 3) Owner revokes contacts.view from limited_user -> immediate 403 WITHOUT re-login
        r_upd = self.client.put(
            f"/api/v1/auth/users/{self.limited_mem.id}/permissions/",
            {
                "permissions": ["module.dashboard"],
                "allowed_branch_ids": [str(self.branch1.id)],
            },
            format="json",
        )
        self.assertEqual(r_upd.status_code, 200, r_upd.content)
        self.assertEqual(self.limited_client.get("/api/v1/contacts/").status_code, 403)
        self.assertTrue(
            AuditLog.objects.filter(company=self.company, action=AuditLog.Action.PERMISSIONS_UPDATED).exists()
        )

        # Session immediately reflects new permissions & scoped branches
        sess = self.limited_client.get("/api/v1/auth/session/").json()
        self.assertNotIn("contacts.view", sess["permissions"])
        self.assertEqual(len(sess["available_branches"]), 1)
        self.assertEqual(sess["available_branches"][0]["id"], str(self.branch1.id))

    def test_low_stock_single_source_of_truth_and_trial_balance_5101_note(self):
        wh = Warehouse.objects.create(company=self.company, branch=self.branch1, code="WH-LS", name="مخزن فحص", is_default=True)
        unit = UnitOfMeasure.objects.create(company=self.company, code="BOX", name="علبة")
        prod = Product.objects.create(
            company=self.company,
            code="LOW-001",
            name="منتج منخفض",
            base_unit=unit,
            reorder_level=Decimal("10.000"),
        )
        doc_ls = InventoryDocument.objects.create(
            company=self.company,
            branch=self.branch1,
            doc_type=InventoryDocument.DocType.OPENING,
            document_number="OPN-2026-0002",
            doc_date=date(2026, 12, 1),
            warehouse=wh,
            created_by=self.owner,
        )
        StockMovement.objects.create(
            company=self.company,
            branch=self.branch1,
            warehouse=wh,
            document=doc_ls,
            product=prod,
            movement_type=StockMovement.MovementType.OPENING_IN,
            movement_date=date(2026, 12, 1),
            quantity_in=Decimal("3.000"),
            quantity_out=Decimal("0.000"),
            unit_cost_iqd=Decimal("1000.00"),
            total_cost_iqd=Decimal("3000.00"),
            created_by=self.owner,
        )

        dash = ReportsService.dashboard_summary(company=self.company, membership=self.owner_mem)
        low_item = next((x for x in dash["low_stock"]["items"] if x["code"] == "LOW-001"), None)
        self.assertIsNotNone(low_item)
        self.assertEqual(low_item["status"], "LOW_STOCK")

        tb = ReportsService.trial_balance(company=self.company, membership=self.owner_mem)
        self.assertEqual(tb["accounting_model"], "PERPETUAL_INVENTORY")
        self.assertIn("5101", tb["accounting_model_note"])

    def test_supplier_import_rollback_partially_returned_vouchers_and_dashboard_parity(self):
        # 1) Supplier import + rollback
        sup_csv = (
            "الاسم,الهاتف,العنوان,الرصيد الافتتاحي,اتجاه الرصيد,العملة,الفرع,ملاحظة\n"
            "مورد استيراد 1,07733334444,بغداد,400000,له,دينار,,رصيد افتتاحي\n"
        ).encode("utf-8-sig")
        f = SimpleUploadedFile("suppliers.csv", sup_csv, content_type="text/csv")
        prev = self.client.post(
            "/api/v1/contacts/import/preview/",
            {"contact_type": "SUPPLIER", "opening_date": "2026-12-24", "file": f},
            format="multipart",
        )
        self.assertEqual(prev.status_code, 200, prev.content)
        commit = self.client.post(
            "/api/v1/contacts/import/commit/",
            {
                "contact_type": "SUPPLIER",
                "opening_date": "2026-12-24",
                "filename": "suppliers.csv",
                "rows": prev.json()["rows"],
                "allow_skip_errors": True,
            },
            format="json",
        )
        self.assertEqual(commit.status_code, 201, commit.content)
        batch = commit.json()

        # Dashboard AP must match Suppliers list total exactly
        dash_after_imp = ReportsService.dashboard_summary(company=self.company, membership=self.owner_mem)
        supp_list = self.client.get("/api/v1/contacts/?contact_type=SUPPLIER").json()
        self.assertEqual(dash_after_imp["kpis"]["ap_iqd"], supp_list["summary"]["total_balance_iqd"])
        self.assertEqual(dash_after_imp["kpis"]["ap_iqd"], "400000.00")

        # Rollback supplier batch -> returns AP to 0.00
        rb = self.client.post(
            f"/api/v1/contacts/import/batches/{batch['id']}/rollback/",
            {"reason": "تراجع موردين"},
            format="json",
        )
        self.assertEqual(rb.status_code, 200, rb.content)
        dash_after_rb = ReportsService.dashboard_summary(company=self.company, membership=self.owner_mem)
        self.assertEqual(dash_after_rb["kpis"]["ap_iqd"], "0.00")

        # 2) Purchase allowance on a PARTIALLY_RETURNED purchase invoice
        wh = Warehouse.objects.create(company=self.company, branch=self.branch1, code="WH-PR", name="مخزن شراء", is_default=True)
        unit = UnitOfMeasure.objects.create(company=self.company, code="PCS2", name="قطعة")
        prod = Product.objects.create(company=self.company, code="P-PR", name="صنف شراء", base_unit=unit)
        sup = Contact.objects.create(
            company=self.company,
            contact_type=Contact.ContactType.SUPPLIER,
            code="SUP-0200",
            name="مورد السماح",
            created_by=self.owner,
        )
        pinv = PurchaseInvoiceService.create_invoice(
            company=self.company,
            membership=self.owner_mem,
            invoice_date=date(2026, 12, 24),
            supplier_name=sup.name,
            lines=[{"product_id": prod.id, "quantity": Decimal("4"), "unit_cost": Decimal("50000.00")}],
            branch_id=self.branch1.id,
            warehouse_id=wh.id,
            paid_amount=Decimal("0.00"),
            auto_post=True,
            actor=self.owner,
        )
        # Mark invoice PARTIALLY_RETURNED with remaining 150,000
        pinv.status = pinv.Status.PARTIALLY_RETURNED
        pinv.remaining_amount = Decimal("150000.00")
        pinv.save(update_fields=["status", "remaining_amount"])

        pv = self.client.post(
            "/api/v1/purchases/discount-vouchers/",
            {
                "voucher_kind": "PURCHASE_ALLOWANCE",
                "invoice_id": str(pinv.id),
                "amount": "25000.00",
                "reason": "سماح مشتريات على فاتورة مرتجعة جزئياً",
                "post_now": True,
            },
            format="json",
        )
        self.assertEqual(pv.status_code, 201, pv.content)
        self.assertEqual(pv.json()["status"], "POSTED")
        pinv.refresh_from_db()
        self.assertEqual(pinv.remaining_amount, Decimal("125000.00"))

        # Verify exact accounting direction of PURCHASE_ALLOWANCE: Dr AP (2101) / Cr 5105
        je_p = JournalEntry.objects.get(id=pv.json()["journal_entry_id"])
        lines_p = list(je_p.lines.select_related("account").all())
        ap_line = next(l for l in lines_p if l.account.system_code == "AP")
        self.assertEqual(ap_line.debit, Decimal("25000.00"))
        self.assertEqual(ap_line.credit, Decimal("0.00"))

        # Verify adjustment_vouchers appears on purchase invoice detail
        p_detail = self.client.get(f"/api/v1/purchases/invoices/{pinv.id}/").json()
        self.assertEqual(len(p_detail["adjustment_vouchers"]), 1)
        self.assertEqual(p_detail["adjustment_vouchers"][0]["voucher_number"], pv.json()["voucher_number"])

    def test_custom_roles_crud_immediate_effect_delete_guard_and_user_creation_override(self):
        # 1) List default 7 seeded roles
        r_list = self.client.get("/api/v1/auth/roles/")
        self.assertEqual(r_list.status_code, 200)
        roles = r_list.json()
        self.assertGreaterEqual(len(roles), 7)
        owner_role = next(r for r in roles if r["code"] == "OWNER")
        self.assertTrue(owner_role["is_locked"])

        # OWNER role cannot be edited or deleted
        self.assertEqual(
            self.client.patch(f"/api/v1/auth/roles/{owner_role['id']}/", {"name": "New"}, format="json").status_code,
            400,
        )
        self.assertEqual(self.client.delete(f"/api/v1/auth/roles/{owner_role['id']}/").status_code, 400)

        # 2) Create a custom role with ONLY dashboard + sales.view (NO contacts.view)
        r_create = self.client.post(
            "/api/v1/auth/roles/",
            {"name": "مندوب مبيعات تجريبي", "permissions": ["module.dashboard", "sales.view"]},
            format="json",
        )
        self.assertEqual(r_create.status_code, 201, r_create.content)
        custom_role = r_create.json()

        # 3) Create user assigned to this custom role
        r_user = self.client.post(
            "/api/v1/auth/users/",
            {
                "email": "rep@ledar.test",
                "full_name": "مندوب تجريبي",
                "password": "RepPassword123!",
                "custom_role_id": custom_role["id"],
                "branch_scope": "ALL_BRANCHES",
            },
            format="json",
        )
        self.assertEqual(r_user.status_code, 201, r_user.content)
        rep_mem = r_user.json()
        self.assertFalse(rep_mem["is_customized"])

        # Deleting role while assigned to 1 user must fail with ROLE_IN_USE
        r_del_fail = self.client.delete(f"/api/v1/auth/roles/{custom_role['id']}/")
        self.assertEqual(r_del_fail.status_code, 400)
        self.assertIn("ROLE_IN_USE", str(r_del_fail.json()))

        # 4) Login as rep -> contacts.view is DENIED (403)
        rep_client = APIClient()
        self._login(rep_client, "rep@ledar.test", "RepPassword123!")
        self.assertEqual(rep_client.get("/api/v1/contacts/").status_code, 403)

        # 5) Owner adds contacts.view to the ROLE -> rep IMMEDIATELY gets 200 WITHOUT re-login!
        r_upd = self.client.patch(
            f"/api/v1/auth/roles/{custom_role['id']}/",
            {"permissions": ["module.dashboard", "sales.view", "contacts.view"]},
            format="json",
        )
        self.assertEqual(r_upd.status_code, 200, r_upd.content)
        self.assertEqual(rep_client.get("/api/v1/contacts/").status_code, 200)

        # 6) Duplicate role works
        r_dup = self.client.post(
            f"/api/v1/auth/roles/{custom_role['id']}/duplicate/",
            {"name": "نسخة مندوب مبيعات"},
            format="json",
        )
        self.assertEqual(r_dup.status_code, 201, r_dup.content)
        dup_role = r_dup.json()
        # Unassigned duplicate role can be deleted cleanly
        self.assertEqual(self.client.delete(f"/api/v1/auth/roles/{dup_role['id']}/").status_code, 200)

        # 7) Custom override at user creation + reset to role permissions
        r_user2 = self.client.post(
            "/api/v1/auth/users/",
            {
                "email": "customrep@ledar.test",
                "full_name": "مندوب مخصص",
                "password": "RepPassword123!",
                "custom_role_id": custom_role["id"],
                "branch_scope": "ALL_BRANCHES",
                "custom_permissions": ["module.dashboard"],
            },
            format="json",
        )
        self.assertEqual(r_user2.status_code, 201, r_user2.content)
        self.assertTrue(r_user2.json()["is_customized"])
        r_reset = self.client.put(
            f"/api/v1/auth/users/{r_user2.json()['id']}/permissions/",
            {"reset_to_role": True},
            format="json",
        )
        self.assertEqual(r_reset.status_code, 200)
        self.assertFalse(r_reset.json()["is_customized"])
