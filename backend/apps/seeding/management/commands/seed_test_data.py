import os
from datetime import date
from decimal import Decimal
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency, ExchangeRate


class Command(BaseCommand):
    help = (
        "Seed idempotent TEST company, branches (Baghdad, Basra), exchange rate, "
        "and one user per role. Password must be provided via LEDAR_TEST_SEED_PASSWORD."
    )

    @transaction.atomic
    def handle(self, *args, **options):
        seed_password = os.getenv("LEDAR_TEST_SEED_PASSWORD", "").strip()
        if len(seed_password) < 12:
            raise CommandError(
                "LEDAR_TEST_SEED_PASSWORD environment variable is required and must be at least 12 characters."
            )

        company, company_created = Company.objects.get_or_create(
            code="TEST-LEDAR",
            defaults={
                "name": "TEST - شركة ليدار التجريبية",
                "base_currency": Currency.IQD,
                "secondary_currency": Currency.USD,
                "is_active": True,
            },
        )
        if company_created:
            AuditService.log(
                action=AuditLog.Action.COMPANY_CREATED,
                company=company,
                target_type="Company",
                target_id=company.id,
                metadata={"seed": "TEST", "name": company.name, "code": company.code},
            )

        baghdad, bgw_created = Branch.objects.get_or_create(
            company=company,
            code="TEST-BGW",
            defaults={"name": "TEST - فرع بغداد", "is_active": True},
        )
        if bgw_created:
            AuditService.log(
                action=AuditLog.Action.BRANCH_CREATED,
                company=company,
                branch=baghdad,
                target_type="Branch",
                target_id=baghdad.id,
                metadata={"seed": "TEST", "name": baghdad.name, "code": baghdad.code},
            )

        basra, bsr_created = Branch.objects.get_or_create(
            company=company,
            code="TEST-BSR",
            defaults={"name": "TEST - فرع البصرة", "is_active": True},
        )
        if bsr_created:
            AuditService.log(
                action=AuditLog.Action.BRANCH_CREATED,
                company=company,
                branch=basra,
                target_type="Branch",
                target_id=basra.id,
                metadata={"seed": "TEST", "name": basra.name, "code": basra.code},
            )

        users_spec = [
            {
                "email": "owner.test@ledar.local",
                "full_name": "TEST - مالك الشركة",
                "role": CompanyMembership.Role.OWNER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "manager.test@ledar.local",
                "full_name": "TEST - مدير",
                "role": CompanyMembership.Role.MANAGER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "accountant.test@ledar.local",
                "full_name": "TEST - محاسب",
                "role": CompanyMembership.Role.ACCOUNTANT,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.EN,
            },
            {
                "email": "cashier.test@ledar.local",
                "full_name": "TEST - كاشير بغداد",
                "role": CompanyMembership.Role.CASHIER,
                "branch_scope": CompanyMembership.BranchScope.SINGLE_BRANCH,
                "assigned_branch": baghdad,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "warehouse.test@ledar.local",
                "full_name": "TEST - أمين مخزن البصرة",
                "role": CompanyMembership.Role.WAREHOUSE_KEEPER,
                "branch_scope": CompanyMembership.BranchScope.SINGLE_BRANCH,
                "assigned_branch": basra,
                "preferred_language": User.Language.CKB,
            },
            {
                "email": "viewer.test@ledar.local",
                "full_name": "TEST - مشاهد فقط",
                "role": CompanyMembership.Role.VIEWER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
        ]

        owner_user = None
        for spec in users_spec:
            user, _ = User.objects.get_or_create(
                email=spec["email"],
                defaults={
                    "full_name": spec["full_name"],
                    "preferred_language": spec["preferred_language"],
                    "is_active": True,
                },
            )
            # Always sync password from LEDAR_TEST_SEED_PASSWORD and clear any lockout state
            user.set_password(seed_password)
            user.failed_login_attempts = 0
            user.locked_until = None
            user.save(update_fields=["password", "failed_login_attempts", "locked_until", "updated_at"])

            if spec["role"] == CompanyMembership.Role.OWNER:
                owner_user = user

            membership, m_created = CompanyMembership.objects.get_or_create(
                company=company,
                user=user,
                defaults={
                    "role": spec["role"],
                    "branch_scope": spec["branch_scope"],
                    "assigned_branch": spec["assigned_branch"],
                    "is_active": True,
                },
            )
            if m_created:
                AuditService.log(
                    action=AuditLog.Action.MEMBERSHIP_CREATED,
                    actor=owner_user,
                    company=company,
                    branch=spec["assigned_branch"] or baghdad,
                    target_type="CompanyMembership",
                    target_id=membership.id,
                    metadata={
                        "seed": "TEST",
                        "user_email": user.email,
                        "role": membership.role,
                        "branch_scope": membership.branch_scope,
                    },
                )

        if not ExchangeRate.objects.for_company(company).exists():
            rate = ExchangeRate.objects.create(
                company=company,
                from_currency=Currency.USD,
                to_currency=Currency.IQD,
                rate=Decimal("1310.000000"),
                effective_date=date.today(),
                created_by=owner_user,
            )
            AuditService.log(
                action=AuditLog.Action.EXCHANGE_RATE_UPDATED,
                actor=owner_user,
                company=company,
                branch=baghdad,
                target_type="ExchangeRate",
                target_id=rate.id,
                metadata={
                    "seed": "TEST",
                    "rate": str(rate.rate),
                    "effective_date": rate.effective_date.isoformat(),
                },
            )

        # Phase 02: Default Chart of Accounts + 3 balanced posted TEST entries
        ChartOfAccountsService.ensure_default_chart(company=company, actor=owner_user)
        owner_membership = CompanyMembership.objects.get(company=company, user=owner_user)
        acc_by_sys = {
            a.system_code: a
            for a in Account.objects.for_company(company).filter(system_code__isnull=False)
        }
        today = date.today()

        seed_entries = [
            {
                "source_reference": "TEST-SEED-JE-1",
                "entry_type": JournalEntry.EntryType.MANUAL,
                "currency": Currency.IQD,
                "exchange_rate": "1",
                "description": "TEST - قيد بيع نقدي وآجل لأسواق الرافدين",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.RECEIPT,
                        "debit": "1500000.00",
                        "credit": "0.00",
                        "description": "TEST - دفعة نقدية",
                    },
                    {
                        "account_id": str(acc_by_sys["AR"].id),
                        "party_type": JournalLine.PartyType.CUSTOMER,
                        "party_name": "TEST - أسواق الرافدين",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "700000.00",
                        "credit": "0.00",
                        "description": "TEST - المتبقي على العميل",
                    },
                    {
                        "account_id": str(acc_by_sys["SALES"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "0.00",
                        "credit": "2200000.00",
                        "description": "TEST - قيمة المبيعات",
                    },
                ],
            },
            {
                "source_reference": "TEST-SEED-JE-2",
                "entry_type": JournalEntry.EntryType.MANUAL,
                "currency": Currency.USD,
                "exchange_rate": "1310.000000",
                "description": "TEST - مبيعات نقدية بالدولار بسعر صرف 1310",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.RECEIPT,
                        "debit": "100.00",
                        "credit": "0.00",
                        "description": "TEST - قبض بالدولار",
                    },
                    {
                        "account_id": str(acc_by_sys["SALES"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "0.00",
                        "credit": "100.00",
                        "description": "TEST - مبيعات بالدولار",
                    },
                ],
            },
            {
                "source_reference": "TEST-SEED-JE-3",
                "entry_type": JournalEntry.EntryType.OPENING,
                "currency": Currency.IQD,
                "exchange_rate": "1",
                "description": "TEST - قيد افتتاحي لرأس المال",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": "10000000.00",
                        "credit": "0.00",
                        "description": "TEST - رصيد الصندوق الافتتاحي",
                    },
                    {
                        "account_id": str(acc_by_sys["CAPITAL"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": "0.00",
                        "credit": "10000000.00",
                        "description": "TEST - رأس المال الافتتاحي",
                    },
                ],
            },
        ]

        for spec in seed_entries:
            if JournalEntry.objects.for_company(company).filter(source_reference=spec["source_reference"]).exists():
                continue
            JournalEntryService.create_entry(
                company=company,
                membership=owner_membership,
                entry_date=today,
                branch_id=baghdad.id,
                currency=spec["currency"],
                exchange_rate=spec["exchange_rate"],
                entry_type=spec["entry_type"],
                description=spec["description"],
                source_module="TEST_SEED",
                source_reference=spec["source_reference"],
                auto_post=True,
                lines=spec["lines"],
                actor=owner_user,
                active_branch=baghdad,
            )

        self.stdout.write(self.style.SUCCESS("LEDAR TEST seed data is ready."))
