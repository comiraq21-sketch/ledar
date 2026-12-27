import io
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from PIL import Image
from apps.accounts.models import User
from apps.ai_assistant.services import AIAssistantService
from apps.audit.models import AuditLog
from apps.core.exceptions import PermissionDeniedError
from apps.purchases.models import PurchaseInvoice
from apps.tenants.models import Branch, Company, CompanyMembership, CompanySubscription, Currency
from apps.tenants.subscription_backup import SubscriptionService


class Phase10AIAssistantTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(email="owner.ai@test.local", password="Password123456!", full_name="Owner AI")
        self.viewer = User.objects.create_user(email="viewer.ai@test.local", password="Password123456!", full_name="Viewer AI")
        self.company = Company.objects.create(name="AI Co", code="AI-CO", base_currency=Currency.IQD)
        self.br1 = Branch.objects.create(company=self.company, name="Baghdad", code="BGW")
        self.owner_m = CompanyMembership.objects.create(
            user=self.owner, company=self.company, role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.viewer_m = CompanyMembership.objects.create(
            user=self.viewer, company=self.company, role=CompanyMembership.Role.VIEWER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

    def test_plan_gating_basic_blocked_and_pro_allowed_human_in_loop(self):
        # BASIC plan must be rejected by API
        SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.BASIC,
            duration_months=12, actor=self.owner, active_branch=self.br1,
        )
        with self.assertRaises(PermissionDeniedError) as ctx:
            AIAssistantService.ask_report_assistant(
                company=self.company, membership=self.owner_m, question="ما هي الديون؟", actor=self.owner
            )
        self.assertEqual(ctx.exception.code, "PLAN_UPGRADE_REQUIRED")

        # Upgrade to PRO -> AI works
        SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.PRO,
            duration_months=12, actor=self.owner, active_branch=self.br1,
        )
        ans = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="ما هو متبقي العميل والمورد؟", actor=self.owner
        )
        self.assertEqual(ans["report_tab"], "reports.debts")
        self.assertIn("metrics", ans)

        # OCR image -> returns draft ONLY, creates ZERO PurchaseInvoices before human approval
        buf = io.BytesIO()
        Image.new("RGB", (200, 120), color=(240, 240, 240)).save(buf, format="PNG")
        upload = SimpleUploadedFile("test_inv.png", buf.getvalue(), content_type="image/png")
        draft = AIAssistantService.read_invoice_image_to_draft(
            company=self.company, membership=self.owner_m, upload=upload, actor=self.owner, active_branch=self.br1
        )
        self.assertFalse(draft["auto_saved"])
        self.assertEqual(PurchaseInvoice.objects.for_company(self.company).count(), 0)

        # Alerts, purchase suggestions, anomalies all return structured data without error
        self.assertIn("alerts", AIAssistantService.get_smart_alerts(company=self.company, membership=self.owner_m))
        self.assertIn("suggestions", AIAssistantService.get_purchase_suggestions(company=self.company, membership=self.owner_m))
        self.assertIn("anomalies", AIAssistantService.get_anomalies(company=self.company, membership=self.owner_m))

        # Audit log recorded AI_QUERY and AI_INVOICE_OCR
        actions = set(AuditLog.objects.for_company(self.company).values_list("action", flat=True))
        self.assertIn(AuditLog.Action.AI_QUERY, actions)
        self.assertIn(AuditLog.Action.AI_INVOICE_OCR, actions)

    def test_low_stock_alert_and_suggestion_only_when_qty_at_or_below_reorder(self):
        from datetime import date
        from decimal import Decimal
        from apps.inventory.models import InventoryDocument, Product, StockMovement, UnitOfMeasure, Warehouse
        from apps.inventory.services import InventorySetupService

        SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.PRO,
            duration_months=12, actor=self.owner, active_branch=self.br1,
        )
        InventorySetupService.ensure_defaults(company=self.company)
        unit = UnitOfMeasure.objects.for_company(self.company).first()
        wh = Warehouse.objects.for_company(self.company).first()
        doc = InventoryDocument.objects.create(
            company=self.company, branch=self.br1, document_number="TEST-OPN-AI-1",
            doc_type=InventoryDocument.DocType.OPENING, doc_date=date.today(),
            warehouse=wh, created_by=self.owner,
        )

        # Product A: qty 154, reorder 10 -> must produce ZERO alert and ZERO purchase suggestion
        p_ok = Product.objects.create(
            company=self.company, code="OK-154", name="Plentiful Product",
            base_unit=unit, retail_price_iqd=Decimal("50000.00"), wholesale_price_iqd=Decimal("40000.00"),
            reorder_level=Decimal("10.000"), is_active=True,
        )
        StockMovement.objects.create(
            company=self.company, branch=self.br1, document=doc, warehouse=wh, product=p_ok,
            movement_type=StockMovement.MovementType.OPENING_IN, movement_date=date.today(),
            quantity_in=Decimal("154.000"), quantity_out=Decimal("0.000"),
            unit_cost_iqd=Decimal("30000.00"), created_by=self.owner,
        )
        alerts_1 = AIAssistantService.get_smart_alerts(company=self.company, membership=self.owner_m)
        sugg_1 = AIAssistantService.get_purchase_suggestions(company=self.company, membership=self.owner_m)
        self.assertEqual(alerts_1["count"], 0)
        self.assertEqual(sugg_1["count"], 0)

        # Product B: qty 4, reorder 10 -> must produce 1 alert and 1 purchase suggestion with reason & cost
        p_low = Product.objects.create(
            company=self.company, code="LOW-4", name="Low Stock Product",
            base_unit=unit, retail_price_iqd=Decimal("20000.00"), wholesale_price_iqd=Decimal("15000.00"),
            reorder_level=Decimal("10.000"), is_active=True,
        )
        StockMovement.objects.create(
            company=self.company, branch=self.br1, document=doc, warehouse=wh, product=p_low,
            movement_type=StockMovement.MovementType.PURCHASE_IN, movement_date=date.today(),
            quantity_in=Decimal("4.000"), quantity_out=Decimal("0.000"),
            unit_cost_iqd=Decimal("12000.00"), created_by=self.owner,
        )
        alerts_2 = AIAssistantService.get_smart_alerts(company=self.company, membership=self.owner_m)
        sugg_2 = AIAssistantService.get_purchase_suggestions(company=self.company, membership=self.owner_m)
        self.assertEqual(alerts_2["count"], 1)
        self.assertEqual(sugg_2["count"], 1)
        self.assertEqual(sugg_2["suggestions"][0]["product_code"], "LOW-4")
        self.assertEqual(sugg_2["suggestions"][0]["suggested_qty"], "6.00")
        self.assertEqual(sugg_2["suggestions"][0]["estimated_total_iqd"], "72000.00")
        self.assertTrue(len(sugg_2["suggestions"][0]["reason"]) > 10)

        # Verify sensible default_reorder_level (> 0) and anomalies checks_summary completeness
        ai_cfg = AIAssistantService.get_ai_settings(company=self.company)
        self.assertEqual(ai_cfg["default_reorder_level"], 5)
        anom_res = AIAssistantService.get_anomalies(company=self.company, membership=self.owner_m)
        self.assertEqual(len(anom_res["checks_summary"]), 10)

        # Single source of truth check: Report Assistant, Smart Alerts, Purchase Suggestions, and Overview ALL agree!
        inv_ans = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="كم قيمة المخزون وما المنتجات الناقصة؟", actor=self.owner
        )
        self.assertIn("1 صنف دون حد إعادة الطلب", inv_ans["answer"])
        ov = AIAssistantService.get_overview(company=self.company, membership=self.owner_m)
        self.assertEqual(ov["counts"]["purchase_suggestions"], 1)
        self.assertEqual(ov["counts"]["total_alerts"], alerts_2["count"])

        # OCR history deletion removes entry cleanly without touching audit trail
        AIAssistantService.approve_or_reject_draft(
            company=self.company,
            membership=self.owner_m,
            decision="REJECT",
            source_kind="INVOICE_OCR",
            payload={"reason": "test reject"},
            actor=self.owner,
            active_branch=self.br1,
        )
        hist_before = AIAssistantService.get_ocr_history(company=self.company, membership=self.owner_m)["drafts"]
        self.assertTrue(len(hist_before) >= 1)
        del_id = hist_before[0]["id"]
        AIAssistantService.delete_ocr_history_entry(
            company=self.company,
            membership=self.owner_m,
            entry_id=del_id,
            actor=self.owner,
            active_branch=self.br1,
        )
        hist_after_ids = [d["id"] for d in AIAssistantService.get_ocr_history(company=self.company, membership=self.owner_m)["drafts"]]
        self.assertNotIn(del_id, hist_after_ids)

        # Settings update & server-side tool disable enforcement
        AIAssistantService.update_ai_settings(
            company=self.company,
            membership=self.owner_m,
            payload={"enabled_tools": {"anomalies": False}, "purchase_coverage_days": 45},
            actor=self.owner,
            active_branch=self.br1,
        )
        with self.assertRaises(PermissionDeniedError) as ctx_dis:
            AIAssistantService.get_anomalies(company=self.company, membership=self.owner_m)
        self.assertEqual(ctx_dis.exception.code, "AI_TOOL_DISABLED")

        # Insights endpoint returns forecast, overdue followup, and profitability cleanly
        ins = AIAssistantService.get_insights(company=self.company, membership=self.owner_m)
        self.assertEqual(len(ins["cash_forecast"]["weeks"]), 4)
        self.assertIn("profitability", ins)

    def test_smart_local_nlu_social_context_entity_and_fallback(self):
        # 1) Social greeting & Iraqi wellbeing
        g1 = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="مرحبا", actor=self.owner
        )
        self.assertIn("أهلاً", g1["answer"])
        self.assertEqual(g1["metrics"], [])
        self.assertTrue(len(g1["follow_ups"]) >= 3)

        g2 = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="شلونك", actor=self.owner
        )
        self.assertIn("الحمد لله", g2["answer"])
        self.assertEqual(g2["metrics"], [])

        # 2) Unknown question -> polite fallback, ZERO random numbers
        unk = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="طماطة خضرة بالسوق اليوم؟", actor=self.owner
        )
        self.assertIn("لم أفهم", unk["answer"])
        self.assertEqual(unk["metrics"], [])

        # 3) Action request guard -> human-in-the-loop
        act = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="احذف الفاتورة الآن", actor=self.owner
        )
        self.assertIn("لا أستطيع", act["answer"])

        # 4) Iraqi synonym for debts + context follow-up + entity search
        from apps.contacts.models import Contact
        cust = Contact.objects.create(
            company=self.company,
            contact_type=Contact.ContactType.CUSTOMER,
            name="أسواق الرافدين",
            phone="07701234567",
            is_active=True,
        )
        ent = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="كم رصيد أسواق الرافدين؟", actor=self.owner
        )
        self.assertIn("أسواق الرافدين", ent["answer"])
        self.assertIsNotNone(ent["entity_card"])
        self.assertEqual(ent["next_context"]["last_entity_id"], str(cust.id))

        # Pronoun follow-up using returned context
        fup = AIAssistantService.ask_report_assistant(
            company=self.company,
            membership=self.owner_m,
            question="وشكد متبقيه؟",
            context=ent["next_context"],
            actor=self.owner,
        )
        self.assertIn("أسواق الرافدين", fup["answer"])

        # 5) Compound query & Month comparison
        cmp_q = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="المبيعات والمصروفات هذا الشهر", actor=self.owner
        )
        self.assertIn("ملخص مركّب", cmp_q["answer"])

        m_cmp = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="قارن مبيعات هذا الشهر بالشهر الماضي", actor=self.owner
        )
        self.assertIn("مقارنة هذا الشهر", m_cmp["answer"])

        # 6) Exact cashbox name lookup works cleanly without error
        from apps.treasury.models import CashBankAccount
        from apps.accounting.models import Account
        cash_acc = Account.objects.for_company(self.company).filter(code="1101").first()
        cb = CashBankAccount.objects.create(
            company=self.company,
            branch=self.br1,
            code="CASH-BGD-IQD",
            name="صندوق TEST - فرع بغداد — دينار",
            kind=CashBankAccount.AccountKind.CASHBOX,
            currency="IQD",
            gl_account=cash_acc,
            is_active=True,
        )
        cb_res = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="صندوق TEST - فرع بغداد — دينار", actor=self.owner
        )
        self.assertIn(cb.name, cb_res["answer"])
        self.assertIsNotNone(cb_res["entity_card"])

        # 7) Out-of-domain query with city name ("طقس بغداد باجر") never matches Baghdad branch/safe
        ood = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="طقس بغداد باجر", actor=self.owner
        )
        self.assertIn("خارج النظام", ood["answer"])
        self.assertIsNone(ood["entity_card"])
        self.assertEqual(ood["metrics"], [])

        # 8) Customer-scoped debts follow-up picks largest customer, not supplier
        d_cust = AIAssistantService.ask_report_assistant(
            company=self.company, membership=self.owner_m, question="شكد الديون اللي عليهم العملاء؟", actor=self.owner
        )
        self.assertEqual(d_cust["next_context"].get("last_contact_scope"), "CUSTOMER")

        # 9) Arabic invoice status mapping
        from apps.ai_assistant.nlu_assistant import _ar_status
        self.assertEqual(_ar_status("PARTIALLY_RETURNED"), "مرتجعة جزئياً")
