from django.test import TestCase
from apps.accounts.models import User
from apps.audit.models import Notification
from apps.audit.notifications import NotificationService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency


class NotificationSystemTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(email="owner.notif@test.local", password="Password123456!", full_name="Owner")
        self.cashier = User.objects.create_user(email="cashier.notif@test.local", password="Password123456!", full_name="Cashier")
        self.company = Company.objects.create(name="Notif Co", code="NOTIF-CO", base_currency=Currency.IQD)
        self.other_co = Company.objects.create(name="Other Co", code="OTHER-CO", base_currency=Currency.IQD)
        self.br1 = Branch.objects.create(company=self.company, name="Baghdad", code="BGW")
        self.br2 = Branch.objects.create(company=self.company, name="Basra", code="BSR")
        self.owner_m = CompanyMembership.objects.create(
            user=self.owner, company=self.company, role=CompanyMembership.Role.OWNER,
            branch_scope=CompanyMembership.BranchScope.ALL_BRANCHES,
        )
        self.cashier_m = CompanyMembership.objects.create(
            user=self.cashier, company=self.company, role=CompanyMembership.Role.CASHIER,
            branch_scope=CompanyMembership.BranchScope.SINGLE_BRANCH, assigned_branch=self.br1,
        )

    def test_notifications_isolation_read_and_dismiss(self):
        n_bgw = Notification.objects.create(
            company=self.company, branch=self.br1, category=Notification.Category.INVOICE,
            title="Baghdad Sale", message="INV-1", required_permission="sales.view",
        )
        n_bsr = Notification.objects.create(
            company=self.company, branch=self.br2, category=Notification.Category.INVOICE,
            title="Basra Sale", message="INV-2", required_permission="sales.view",
        )
        n_bk = Notification.objects.create(
            company=self.company, category=Notification.Category.BACKUP,
            title="Backup Done", message="bk.json", required_permission="backup.view",
        )
        Notification.objects.create(
            company=self.other_co, category=Notification.Category.INVOICE,
            title="Other Co Sale", message="INV-X", required_permission="sales.view",
        )

        # Owner sees all 3 in own company (not Other Co)
        res_owner = NotificationService.list_for_user(company=self.company, membership=self.owner_m, user=self.owner)
        self.assertEqual(res_owner["unread_count"], 3)

        # Cashier (BGW only, no backup.view) sees ONLY Baghdad Sale
        res_cashier = NotificationService.list_for_user(company=self.company, membership=self.cashier_m, user=self.cashier)
        self.assertEqual(len(res_cashier["notifications"]), 1)
        self.assertEqual(res_cashier["notifications"][0]["id"], str(n_bgw.id))

        # Mark one read & mark all read & dismiss
        NotificationService.mark_read(company=self.company, membership=self.owner_m, user=self.owner, notification_id=n_bgw.id)
        self.assertEqual(NotificationService.list_for_user(company=self.company, membership=self.owner_m, user=self.owner)["unread_count"], 2)
        NotificationService.mark_all_read(company=self.company, membership=self.owner_m, user=self.owner)
        self.assertEqual(NotificationService.list_for_user(company=self.company, membership=self.owner_m, user=self.owner)["unread_count"], 0)
        NotificationService.dismiss(company=self.company, membership=self.owner_m, user=self.owner, notification_id=n_bsr.id)
        self.assertEqual(len(NotificationService.list_for_user(company=self.company, membership=self.owner_m, user=self.owner)["notifications"]), 2)
        self.assertIsNotNone(n_bk)
