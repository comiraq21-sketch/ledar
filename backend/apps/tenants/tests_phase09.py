from django.test import TestCase
from apps.accounts.models import User
from apps.accounts.services import UserManagementService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import PermissionDeniedError, ValidationServiceError
from apps.reports.services import ReportsService
from apps.tenants.models import Branch, Company, CompanyMembership, CompanySubscription, Currency
from apps.tenants.services import BranchService, CompanyService
from apps.tenants.subscription_backup import BackupService, SubscriptionService


class Phase09SettingsSubscriptionBackupTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(email="owner.p9@test.local", password="Password123456!", full_name="Owner P9")
        self.manager = User.objects.create_user(email="mgr.p9@test.local", password="Password123456!", full_name="Manager P9")
        self.viewer = User.objects.create_user(email="viewer.p9@test.local", password="Password123456!", full_name="Viewer P9")
        self.company = Company.objects.create(name="P9 Co", code="P9-CO", base_currency=Currency.IQD)
        self.br1 = Branch.objects.create(company=self.company, name="Baghdad", code="BGW")
        self.owner_m = CompanyMembership.objects.create(
            user=self.owner, company=self.company, role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.mgr_m = CompanyMembership.objects.create(
            user=self.manager, company=self.company, role=CompanyMembership.Role.MANAGER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.viewer_m = CompanyMembership.objects.create(
            user=self.viewer, company=self.company, role=CompanyMembership.Role.VIEWER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )

    def test_subscription_limits_owner_only_and_backup_restore_and_audit(self):
        # Owner activates BASIC plan (max 1 branch, 3 users)
        ov = SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.BASIC,
            duration_months=12, actor=self.owner, active_branch=self.br1,
        )
        self.assertEqual(ov["subscription"]["plan_code"], "BASIC")
        self.assertEqual(ov["usage"]["active_branches"], 1)

        # Manager cannot manage subscription
        with self.assertRaises(PermissionDeniedError):
            SubscriptionService.activate_plan(
                company=self.company, membership=self.mgr_m, plan_code=CompanySubscription.PlanCode.PRO,
                duration_months=12, actor=self.manager, active_branch=self.br1,
            )

        # Creating a 2nd branch exceeds BASIC limit (max 1)
        with self.assertRaises(ValidationServiceError) as ctx:
            BranchService.create_branch(
                company=self.company, membership=self.owner_m, name="Basra", code="BSR", actor=self.owner
            )
        self.assertEqual(ctx.exception.code, "PLAN_LIMIT_EXCEEDED")

        # Creating a 4th user exceeds BASIC limit (max 3; owner+mgr+viewer=3)
        with self.assertRaises(ValidationServiceError) as ctx2:
            UserManagementService.create_company_user(
                company=self.company, actor_membership=self.owner_m, email="extra@test.local",
                full_name="Extra", password="Password123456!", role=CompanyMembership.Role.VIEWER,
                branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES, actor=self.owner,
            )
        self.assertEqual(ctx2.exception.code, "PLAN_LIMIT_EXCEEDED")

        # Upgrade to PRO -> creating branch & viewer succeeds
        SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.PRO,
            duration_months=12, actor=self.owner, active_branch=self.br1,
        )
        br2 = BranchService.create_branch(
            company=self.company, membership=self.owner_m, name="Basra", code="BSR", actor=self.owner
        )
        self.assertEqual(br2.code, "BSR")

        # Viewer can read reports, cannot update company or create backups
        tb = ReportsService.trial_balance(company=self.company, membership=self.viewer_m)
        self.assertTrue(tb["totals"]["is_balanced"])
        with self.assertRaises(PermissionDeniedError):
            CompanyService.update_company(company=self.company, membership=self.viewer_m, name="Hack", actor=self.viewer)
        with self.assertRaises(PermissionDeniedError):
            BackupService.create_backup(company=self.company, membership=self.viewer_m, actor=self.viewer)

        # Owner creates backup, updates company, restores with confirmation -> creates pre-restore safety backup
        b1 = BackupService.create_backup(company=self.company, membership=self.owner_m, notes="Initial", actor=self.owner)
        self.assertGreater(b1.size_bytes, 50)
        CompanyService.update_company(company=self.company, membership=self.owner_m, name="Changed Name", actor=self.owner)
        res = BackupService.restore_backup(
            company=self.company, membership=self.owner_m, backup_id=b1.id, confirm_text="RESTORE", actor=self.owner
        )
        self.company.refresh_from_db()
        self.assertEqual(self.company.name, "P9 Co")
        self.assertIn("safety_backup", res)

        # Audit log contains SUBSCRIPTION_UPDATED, BACKUP_CREATED, BACKUP_RESTORED
        logs = list(AuditService.list_for_company(company=self.company, limit=50))
        actions = {l.action for l in logs}
        self.assertIn(AuditLog.Action.SUBSCRIPTION_UPDATED, actions)
        self.assertIn(AuditLog.Action.BACKUP_CREATED, actions)
        self.assertIn(AuditLog.Action.BACKUP_RESTORED, actions)

    def test_external_print_template_sanitization_validation_and_tenant_isolation(self):
        from apps.tenants.template_sanitizer import parse_uploaded_template_file

        # 1) Malicious HTML is sanitized: <script>, <iframe>, onerror=, javascript: removed
        dirty_html = (
            '<div class="inv" onclick="alert(1)"><h1>{{company_name}}</h1>'
            '<script>alert("xss")</script>'
            '<iframe src="https://evil.test"></iframe>'
            '<a href="javascript:alert(2)">link</a>'
            '<div>{{items_table}}</div></div>'
        )
        parsed = parse_uploaded_template_file(
            filename="custom-invoice.html",
            raw_bytes=dirty_html.encode("utf-8"),
            target="invoice",
        )
        self.assertTrue(parsed["valid"])
        self.assertNotIn("<script", parsed["html"].lower())
        self.assertNotIn("<iframe", parsed["html"].lower())
        self.assertNotIn("onclick=", parsed["html"].lower())
        self.assertNotIn("javascript:", parsed["html"].lower())
        self.assertIn("{{company_name}}", parsed["html"])
        self.assertIn("{{items_table}}", parsed["html"])
        self.assertGreaterEqual(len(parsed["warnings"]), 1)

        # 2) Invalid file extension rejected
        with self.assertRaises(ValidationServiceError) as bad_ext:
            parse_uploaded_template_file(filename="malware.exe", raw_bytes=b"<div>ok</div>", target="invoice")
        self.assertEqual(bad_ext.exception.code, "INVALID_TEMPLATE_FILE")

        # 3) Binary / non-UTF8 rejected
        with self.assertRaises(ValidationServiceError) as bad_bin:
            parse_uploaded_template_file(filename="bad.html", raw_bytes=b"\x00\xff\xfe", target="report")
        self.assertEqual(bad_bin.exception.code, "INVALID_TEMPLATE_ENCODING")

        # 4) Pure script-only file rejected after sanitization
        with self.assertRaises(ValidationServiceError) as pure_js:
            parse_uploaded_template_file(filename="onlyjs.html", raw_bytes=b"<script>evil()</script>", target="invoice")
        self.assertEqual(pure_js.exception.code, "INVALID_TEMPLATE")

        # 5) Saving via CompanyService enforces sanitization & strict tenant isolation
        CompanyService.update_company(
            company=self.company,
            membership=self.owner_m,
            print_settings={
                "invoice": {
                    "external_template_enabled": True,
                    "external_template_name": "custom-invoice.html",
                    "external_template_html": dirty_html,
                }
            },
            actor=self.owner,
        )
        self.company.refresh_from_db()
        saved_html = self.company.print_settings["invoice"]["external_template_html"]
        self.assertNotIn("<script", saved_html.lower())
        self.assertIn("{{company_name}}", saved_html)

        other_company = Company.objects.create(name="Other Co", code="OTH-CO", base_currency=Currency.IQD)
        self.assertEqual(other_company.print_settings, {})

        # 6) Thermal 80mm target validation & sanitization works independently
        parsed_thermal = parse_uploaded_template_file(
            filename="pos-80mm.html",
            raw_bytes=b'<div>{{company_name}}<script>bad()</script>{{items_table}}</div>',
            target="thermal",
        )
        self.assertTrue(parsed_thermal["valid"])
        self.assertEqual(parsed_thermal["target"], "thermal")
        self.assertNotIn("<script", parsed_thermal["html"].lower())

        # 7) All 3 print tabs (invoice, thermal, report) persist independently with header_note & external templates
        CompanyService.update_company(
            company=self.company,
            membership=self.owner_m,
            print_settings={
                "invoice": {"header_note": "Inv Header", "language": None, "columns_order": None},
                "thermal": {"header_note": "Thermal Header", "primary_color": "#0b2142"},
                "report": {"header_note": "Report Header", "show_header": True},
            },
            actor=self.owner,
        )
        self.company.refresh_from_db()
        self.assertEqual(self.company.print_settings["invoice"]["header_note"], "Inv Header")
        self.assertEqual(self.company.print_settings["thermal"]["header_note"], "Thermal Header")
        self.assertEqual(self.company.print_settings["report"]["header_note"], "Report Header")

        # 8) Voucher Designs tab (5 voucher types) validation & server-side sanitization
        for v_key in ("discount_allowance", "receipt", "payment", "currency_exchange", "cash_transfer"):
            parsed_v = parse_uploaded_template_file(
                filename=f"{v_key}.html",
                raw_bytes=b'<div>{{company_name}} {{voucher_number}} {{amount_in_words}}<script>evil()</script></div>',
                target=f"voucher_{v_key}",
            )
            self.assertTrue(parsed_v["valid"])
            self.assertEqual(parsed_v["target"], f"voucher_{v_key}")
            self.assertNotIn("<script", parsed_v["html"].lower())
            self.assertIn("{{amount_in_words}}", parsed_v["html"])

        CompanyService.update_company(
            company=self.company,
            membership=self.owner_m,
            print_settings={
                "vouchers": {
                    "receipt": {
                        "preset": "classic_gold",
                        "accent_color": "#c99a3b",
                        "external_template_enabled": True,
                        "external_template_name": "receipt-custom.html",
                        "external_template_html": '<div onclick="x()">{{voucher_number}}<script>bad()</script></div>',
                    },
                    "currency_exchange": {
                        "preset": "bordered_gold",
                        "footer_note": "Exchange note",
                    },
                }
            },
            actor=self.owner,
        )
        self.company.refresh_from_db()
        saved_v_html = self.company.print_settings["vouchers"]["receipt"]["external_template_html"]
        self.assertNotIn("<script", saved_v_html.lower())
        self.assertNotIn("onclick", saved_v_html.lower())
        self.assertEqual(self.company.print_settings["vouchers"]["currency_exchange"]["footer_note"], "Exchange note")
        # Ensure existing invoice/thermal/report settings remain untouched
        self.assertEqual(self.company.print_settings["invoice"]["header_note"], "Inv Header")
