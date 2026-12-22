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
