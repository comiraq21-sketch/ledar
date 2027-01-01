from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from apps.accounts.models import User
from apps.accounts.services import UserManagementService
from apps.audit.models import AuditLog, Notification
from apps.audit.services import AuditService
from apps.core.exceptions import PermissionDeniedError, ValidationServiceError
from apps.reports.services import ReportsService
from apps.tenants.models import (
    Branch,
    Company,
    CompanyMembership,
    CompanySubscription,
    Currency,
    SubscriptionAuditEntry,
    SubscriptionRequest,
)
from apps.tenants.platform_service import PlatformSubscriptionService
from apps.tenants.services import BranchService, CompanyService
from apps.tenants.subscription_backup import BackupService, SubscriptionService


class Phase09SettingsSubscriptionBackupTests(TestCase):
    def setUp(self):
        self.platform_owner = User.objects.create_superuser(
            email="platform.test@ledar.iq", password="Password123456!", full_name="Platform Owner"
        )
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
        # Regular company owner CANNOT manually activate a plan (Platform Owner ONLY)
        with self.assertRaises(PermissionDeniedError):
            SubscriptionService.activate_plan(
                company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.BASIC,
                duration_months=12, actor=self.owner, active_branch=self.br1,
            )

        # Platform Owner activates BASIC plan (max 1 branch, 3 users, no AI)
        ov = SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.BASIC,
            duration_months=12, actor=self.platform_owner, active_branch=self.br1,
        )
        self.assertEqual(ov["subscription"]["plan_code"], "BASIC")
        self.assertEqual(ov["usage"]["active_branches"], 1)

        # AI is blocked on BASIC plan
        with self.assertRaises(PermissionDeniedError) as ai_err:
            SubscriptionService.assert_ai_allowed(company=self.company)
        self.assertEqual(ai_err.exception.code, "AI_PLAN_REQUIRED")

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

        # Platform Owner upgrades to PRO -> creating branch succeeds
        SubscriptionService.activate_plan(
            company=self.company, membership=self.owner_m, plan_code=CompanySubscription.PlanCode.PRO,
            duration_months=12, actor=self.platform_owner, active_branch=self.br1,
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

    def test_platform_console_isolation_requests_trial_and_readonly_expired(self):
        client = APIClient()

        # 1) Public 14-day PRO Trial signup creates company with 14-day PRO trial
        r_trial = client.post(
            "/api/v1/auth/register-trial/",
            {
                "company_name": "شركة التجربة الحديثة",
                "full_name": "أحمد علي",
                "email": "trial.owner@example.iq",
                "password": "StrongPassword123!",
                "phone": "07701234567",
            },
            format="json",
        )
        self.assertEqual(r_trial.status_code, 201)
        body = r_trial.json()
        self.assertTrue(body["authenticated"])
        self.assertFalse(body["is_platform_owner"])
        self.assertEqual(body["subscription"]["status"], "TRIAL")
        self.assertEqual(body["subscription"]["plan_code"], "PRO")
        self.assertEqual(body["subscription"]["days_remaining"], 14)

        # 2) Regular company owner is STRICTLY blocked (403) from Platform Console APIs
        self.assertEqual(client.get("/api/v1/platform/companies/").status_code, 403)
        self.assertEqual(client.get("/api/v1/platform/requests/").status_code, 403)
        # Regular company owner cannot manually activate via tenant endpoint
        self.assertEqual(
            client.post("/api/v1/tenants/subscription/activate/", {"plan_code": "ENTERPRISE"}, format="json").status_code,
            403,
        )

        # 3) Customer submits Upgrade/Renewal request -> shows in Platform Console
        r_req = client.post(
            "/api/v1/tenants/subscription/request/",
            {
                "requested_plan": "ENTERPRISE",
                "billing_cycle": "YEARLY",
                "contact_phone": "07701234567",
                "note": "نرغب بالترقية السنوية",
            },
            format="json",
        )
        self.assertEqual(r_req.status_code, 201)
        self.assertEqual(len(r_req.json()["requests"]), 1)
        req_id = r_req.json()["requests"][0]["id"]
        trial_company_id = body["active_company"]["id"]

        # 4) Platform Owner logs in (no tenant membership required) and sees all companies & pending request
        plat_client = APIClient()
        r_login = plat_client.post(
            "/api/v1/auth/login/",
            {"email": "platform.test@ledar.iq", "password": "Password123456!"},
            format="json",
        )
        self.assertEqual(r_login.status_code, 200)
        self.assertTrue(r_login.json()["is_platform_owner"])

        r_list = plat_client.get("/api/v1/platform/companies/")
        self.assertEqual(r_list.status_code, 200)
        self.assertGreaterEqual(r_list.json()["summary"]["total_companies"], 2)
        self.assertEqual(r_list.json()["summary"]["pending_requests_count"], 1)

        # 5) Platform Owner manually activates with payment method, amount, note & auto-approves request
        r_act = plat_client.post(
            f"/api/v1/platform/companies/{trial_company_id}/activate/",
            {
                "plan_code": "ENTERPRISE",
                "billing_cycle": "YEARLY",
                "amount_received": "4000000",
                "currency": "IQD",
                "payment_method": "ZAINCASH",
                "note": "وصل دفع #901",
                "request_id": req_id,
            },
            format="json",
        )
        self.assertEqual(r_act.status_code, 200)
        self.assertEqual(r_act.json()["detail"]["company"]["plan_code"], "ENTERPRISE")
        self.assertEqual(r_act.json()["detail"]["company"]["status"], "ACTIVE")
        self.assertEqual(SubscriptionRequest.objects.get(id=req_id).status, SubscriptionRequest.RequestStatus.APPROVED)
        self.assertTrue(
            SubscriptionAuditEntry.objects.filter(
                company_id=trial_company_id,
                payment_method="ZAINCASH",
                note="وصل دفع #901",
            ).exists()
        )

        # 6) Expired company (past 7-day grace) enters Read-Only mode: GET + Backup + Request allowed, Branch POST blocked!
        sub = CompanySubscription.objects.get(company_id=trial_company_id)
        sub.expires_at = timezone.localdate() - timedelta(days=10)
        sub.grace_days = 7
        sub.save()

        # GET overview triggers expiry notification and reports is_read_only=True
        r_ov = client.get("/api/v1/tenants/subscription/")
        self.assertEqual(r_ov.status_code, 200)
        self.assertEqual(r_ov.json()["subscription"]["status"], "EXPIRED")
        self.assertTrue(r_ov.json()["subscription"]["is_read_only"])
        self.assertTrue(
            Notification.objects.filter(
                company_id=trial_company_id,
                category=Notification.Category.SUBSCRIPTION,
            ).exists()
        )

        # Write to operational endpoint (creating a branch) is BLOCKED in Read-Only mode
        r_branch = client.post(
            "/api/v1/tenants/branches/",
            {"name": "Blocked Branch", "code": "BLK"},
            format="json",
        )
        self.assertEqual(r_branch.status_code, 403)
        self.assertEqual(r_branch.json().get("code"), "SUBSCRIPTION_READ_ONLY")

        # Backup creation & upgrade request remain ALLOWED in Read-Only mode!
        r_bk = client.post("/api/v1/tenants/backups/", {"notes": "Emergency backup"}, format="json")
        self.assertEqual(r_bk.status_code, 201)
        r_req2 = client.post(
            "/api/v1/tenants/subscription/request/",
            {"requested_plan": "PRO", "billing_cycle": "MONTHLY"},
            format="json",
        )
        self.assertEqual(r_req2.status_code, 201)

        # 7) Platform Owner extends & suspends/reactivates
        r_ext = plat_client.post(
            f"/api/v1/platform/companies/{trial_company_id}/extend/",
            {"days": 20, "note": "تمديد استثنائي"},
            format="json",
        )
        self.assertEqual(r_ext.status_code, 200)
        self.assertEqual(r_ext.json()["detail"]["company"]["status"], "ACTIVE")

        r_susp = plat_client.post(
            f"/api/v1/platform/companies/{trial_company_id}/suspend/",
            {"action": "SUSPEND", "note": "إيقاف مؤقت"},
            format="json",
        )
        self.assertEqual(r_susp.status_code, 200)
        self.assertEqual(r_susp.json()["detail"]["company"]["status"], "SUSPENDED")
        self.assertTrue(r_susp.json()["detail"]["company"]["is_read_only"])

    def test_public_contact_social_cms_and_soft_delete_restore(self):
        pub_client = APIClient()
        plat_client = APIClient()
        r_login = plat_client.post(
            "/api/v1/auth/login/",
            {"email": "platform.test@ledar.iq", "password": "Password123456!"},
            format="json",
        )
        self.assertEqual(r_login.status_code, 200)

        # 1) Public contact message arrives in Platform Console & resolves with audit log
        r_contact = pub_client.post(
            "/api/v1/tenants/public/contact/",
            {
                "name": "سالم العراقي",
                "company_name": "شركة دجلة للتجارة",
                "phone": "07709998877",
                "email": "salim@dijla.iq",
                "subject": "استفسار عن باقة الشركات",
                "message": "نرغب بمعرفة تفاصيل الفروع المتعددة.",
            },
            format="json",
        )
        self.assertEqual(r_contact.status_code, 201)
        msg_id = r_contact.json()["id"]

        r_msgs = plat_client.get("/api/v1/platform/contacts/")
        self.assertEqual(r_msgs.status_code, 200)
        self.assertEqual(r_msgs.json()["pending_count"], 1)

        r_res = plat_client.post(
            f"/api/v1/platform/contacts/{msg_id}/handle/",
            {"action": "RESOLVE", "admin_note": "تم التواصل عبر الهاتف"},
            format="json",
        )
        self.assertEqual(r_res.status_code, 200)
        self.assertEqual(r_res.json()["status"], "RESOLVED")
        self.assertTrue(
            SubscriptionAuditEntry.objects.filter(action=SubscriptionAuditEntry.Action.CONTACT_HANDLED).exists()
        )

        # 2) Social links & Landing CMS live sync
        r_set = plat_client.patch(
            "/api/v1/platform/settings/",
            {
                "social_links": {
                    "facebook": "https://facebook.com/ledar.erp",
                    "instagram": "https://instagram.com/ledar.erp",
                    "whatsapp": "+9647701112233",
                },
                "landing_content": {
                    "ar": {"eyebrow": "عنوان اختبار حي مباشر"},
                },
            },
            format="json",
        )
        self.assertEqual(r_set.status_code, 200)
        r_pub = pub_client.get("/api/v1/tenants/public/landing-config/")
        self.assertEqual(r_pub.status_code, 200)
        self.assertEqual(r_pub.json()["social_links"]["facebook"], "https://facebook.com/ledar.erp")
        self.assertEqual(r_pub.json()["landing_content"]["ar"]["eyebrow"], "عنوان اختبار حي مباشر")

        # 3) Soft-deleted company excluded from totals & reports, visible in DELETED filter, and restorable
        self.company.is_active = False
        self.company.name = f"[محذوفة] {self.company.name}"
        self.company.save(update_fields=["is_active", "name", "updated_at"])

        r_active = plat_client.get("/api/v1/platform/companies/")
        self.assertEqual(r_active.json()["summary"]["total_companies"], 0)
        self.assertEqual(r_active.json()["summary"]["deleted_count"], 1)

        r_del = plat_client.get("/api/v1/platform/companies/?status=DELETED")
        self.assertEqual(len(r_del.json()["companies"]), 1)
        self.assertTrue(r_del.json()["companies"][0]["is_deleted"])

        r_restore = plat_client.post(f"/api/v1/platform/companies/{self.company.id}/restore/")
        self.assertEqual(r_restore.status_code, 200)
        self.company.refresh_from_db()
        self.assertTrue(self.company.is_active)
        self.assertFalse(self.company.name.startswith("[محذوفة]"))
        self.assertTrue(
            SubscriptionAuditEntry.objects.filter(action=SubscriptionAuditEntry.Action.CUSTOMER_RESTORED).exists()
        )

        # 4) Email reply & Finish contact strictly dispatch branded HTML emails & notifications
        from django.core import mail

        mail.outbox.clear()
        r_c2 = pub_client.post(
            "/api/v1/tenants/public/contact/",
            {
                "name": "زينب محمد",
                "phone": "07701234567",
                "email": "zainab@example.iq",
                "subject": "طلب اشتراك شهري",
                "message": "أريد شراء نسخة شهرية، هل يمكنكم مساعدتي؟",
            },
            format="json",
        )
        self.assertEqual(r_c2.status_code, 201)
        m2_id = r_c2.json()["id"]

        # Platform notifications bell includes the new contact message
        r_notifs = plat_client.get("/api/v1/platform/notifications/")
        self.assertEqual(r_notifs.status_code, 200)
        self.assertGreaterEqual(r_notifs.json()["unread_count"], 1)

        # Reply via Email dispatches real HTML email & marks REPLIED
        r_rep = plat_client.post(
            f"/api/v1/platform/contacts/{m2_id}/reply/",
            {"channel": "EMAIL", "reply_subject": "رد LEDAR", "reply_body": "أهلاً بك، يسعدنا تفعيل الباقة الشهرية لك."},
            format="json",
        )
        self.assertEqual(r_rep.status_code, 200)
        self.assertEqual(r_rep.json()["status"], "REPLIED")
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("zainab@example.iq", mail.outbox[0].to)

        # Finish without confirm_sent is rejected
        r_fin_no = plat_client.post(
            f"/api/v1/platform/contacts/{m2_id}/finish/",
            {"confirm_sent": False, "send_email": True},
            format="json",
        )
        self.assertEqual(r_fin_no.status_code, 400)

        # Finish with confirm_sent dispatches branded rating email & marks COMPLETED
        r_fin = plat_client.post(
            f"/api/v1/platform/contacts/{m2_id}/finish/",
            {"confirm_sent": True, "send_email": True, "base_url": "https://ledar.51.20.38.180.nip.io"},
            format="json",
        )
        self.assertEqual(r_fin.status_code, 200)
        self.assertEqual(r_fin.json()["status"], "COMPLETED")
        self.assertTrue(r_fin.json()["email_sent"])
        self.assertEqual(len(mail.outbox), 2)
        self.assertIn(f"/?rate={m2_id}#/rate", mail.outbox[1].body)

        # Public customer submits 5-star rating
        r_rate = pub_client.post(
            f"/api/v1/tenants/public/contact/{m2_id}/rate/",
            {"rating": 5, "comment": "خدمة ممتازة وسريعة"},
            format="json",
        )
        self.assertEqual(r_rate.status_code, 200)
        self.assertEqual(r_rate.json()["rating"], 5)



