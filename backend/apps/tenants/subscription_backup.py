import json
from datetime import date, timedelta
from django.db import transaction
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import Contact
from apps.core.exceptions import NotFoundServiceError, PermissionDeniedError, ValidationServiceError
from apps.core.permissions import membership_has_permission
from apps.inventory.models import Product, Warehouse
from apps.purchases.models import PurchaseInvoice
from apps.sales.models import SalesInvoice
from apps.tenants.models import (
    Branch,
    Company,
    CompanyBackup,
    CompanyMembership,
    CompanySubscription,
    ExchangeRate,
)
from apps.treasury.models import CashBankAccount, TreasuryVoucher

PLANS_CATALOG = [
    {
        "code": CompanySubscription.PlanCode.BASIC,
        "name_ar": "الباقة الأساسية",
        "name_en": "Basic Plan",
        "name_ckb": "پاکێجی بنەڕەتی",
        "price_iqd": "50000.00",
        "max_branches": 1,
        "max_users": 3,
        "ai_included": False,
        "features": ["branch_1", "users_3", "accounting", "inventory", "sales_pos", "reports_basic"],
    },
    {
        "code": CompanySubscription.PlanCode.PRO,
        "name_ar": "الباقة الاحترافية",
        "name_en": "Professional Plan",
        "name_ckb": "پاکێجی پرۆفیشناڵ",
        "price_iqd": "150000.00",
        "max_branches": 5,
        "max_users": 15,
        "ai_included": True,
        "features": ["branches_5", "users_15", "all_modules", "full_reports", "backups", "audit_log", "ai_assistant"],
    },
    {
        "code": CompanySubscription.PlanCode.ENTERPRISE,
        "name_ar": "باقة الشركات",
        "name_en": "Enterprise Plan",
        "name_ckb": "پاکێجی کۆمپانیاکان",
        "price_iqd": "400000.00",
        "max_branches": 50,
        "max_users": 200,
        "ai_included": True,
        "features": ["branches_50", "users_200", "all_modules", "priority_support", "daily_backups", "audit_log", "ai_assistant"],
    },
]

PLANS_BY_CODE = {p["code"]: p for p in PLANS_CATALOG}


class SubscriptionService:
    @staticmethod
    def ensure_subscription(*, company: Company, default_plan: str = CompanySubscription.PlanCode.PRO) -> CompanySubscription:
        sub = CompanySubscription.objects.filter(company=company).first()
        if sub is None:
            today = timezone.localdate()
            sub = CompanySubscription.objects.create(
                company=company,
                plan_code=default_plan,
                status=CompanySubscription.Status.ACTIVE,
                starts_at=today,
                expires_at=today + timedelta(days=365),
                grace_days=7,
            )
        return sub

    @staticmethod
    def _effective_status(sub: CompanySubscription) -> tuple[str, int, date, bool]:
        today = timezone.localdate()
        days_remaining = (sub.expires_at - today).days
        grace_until = sub.expires_at + timedelta(days=sub.grace_days)
        if days_remaining >= 0:
            return CompanySubscription.Status.ACTIVE, days_remaining, grace_until, days_remaining <= 14
        if today <= grace_until:
            return CompanySubscription.Status.GRACE, days_remaining, grace_until, True
        return CompanySubscription.Status.EXPIRED, days_remaining, grace_until, True

    @staticmethod
    def get_overview(*, company: Company) -> dict:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = PLANS_BY_CODE.get(sub.plan_code, PLANS_BY_CODE[CompanySubscription.PlanCode.PRO])
        eff_status, days_remaining, grace_until, expiring_soon = SubscriptionService._effective_status(sub)
        if eff_status != sub.status:
            sub.status = eff_status
            sub.save(update_fields=["status", "updated_at"])

        active_branches = Branch.objects.for_company(company).filter(is_active=True).count()
        active_users = CompanyMembership.objects.for_company(company).filter(is_active=True).count()

        return {
            "subscription": {
                "plan_code": sub.plan_code,
                "plan": plan,
                "status": eff_status,
                "starts_at": sub.starts_at.isoformat(),
                "expires_at": sub.expires_at.isoformat(),
                "grace_days": sub.grace_days,
                "grace_until": grace_until.isoformat(),
                "days_remaining": days_remaining,
                "expiring_soon": expiring_soon,
                "in_grace_period": eff_status == CompanySubscription.Status.GRACE,
                "notes": sub.notes,
            },
            "usage": {
                "active_branches": active_branches,
                "max_branches": plan["max_branches"],
                "active_users": active_users,
                "max_users": plan["max_users"],
            },
            "plans": PLANS_CATALOG,
        }

    @staticmethod
    def assert_within_branch_limit(*, company: Company) -> None:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = PLANS_BY_CODE.get(sub.plan_code, PLANS_BY_CODE[CompanySubscription.PlanCode.PRO])
        active_branches = Branch.objects.for_company(company).filter(is_active=True).count()
        if active_branches >= plan["max_branches"]:
            raise ValidationServiceError(
                code="PLAN_LIMIT_EXCEEDED",
                message=f"Branch limit reached for plan {plan['name_ar']} (max {plan['max_branches']} branches).",
            )

    @staticmethod
    def assert_within_user_limit(*, company: Company) -> None:
        sub = SubscriptionService.ensure_subscription(company=company)
        plan = PLANS_BY_CODE.get(sub.plan_code, PLANS_BY_CODE[CompanySubscription.PlanCode.PRO])
        active_users = CompanyMembership.objects.for_company(company).filter(is_active=True).count()
        if active_users >= plan["max_users"]:
            raise ValidationServiceError(
                code="PLAN_LIMIT_EXCEEDED",
                message=f"User limit reached for plan {plan['name_ar']} (max {plan['max_users']} users).",
            )

    @staticmethod
    @transaction.atomic
    def activate_plan(
        *,
        company: Company,
        membership: CompanyMembership,
        plan_code: str,
        duration_months: int = 12,
        grace_days: int = 7,
        notes: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "subscription.manage"):
            raise PermissionDeniedError(message="Only the company owner can manage subscriptions.")
        if plan_code not in PLANS_BY_CODE:
            raise ValidationServiceError(code="INVALID_PLAN", message="Invalid subscription plan.")
        if duration_months < 1 or duration_months > 60:
            raise ValidationServiceError(code="INVALID_DURATION", message="Duration must be between 1 and 60 months.")

        sub = SubscriptionService.ensure_subscription(company=company)
        old_plan = sub.plan_code
        today = timezone.localdate()
        sub.plan_code = plan_code
        sub.status = CompanySubscription.Status.ACTIVE
        sub.starts_at = today
        sub.expires_at = today + timedelta(days=30 * duration_months)
        sub.grace_days = max(0, min(int(grace_days), 60))
        sub.notes = (notes or "").strip()
        sub.activated_by = actor
        sub.save()

        AuditService.log(
            action=AuditLog.Action.SUBSCRIPTION_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanySubscription",
            target_id=sub.id,
            metadata={
                "old_plan": old_plan,
                "new_plan": plan_code,
                "expires_at": sub.expires_at.isoformat(),
                "duration_months": duration_months,
            },
            request=request,
        )
        return SubscriptionService.get_overview(company=company)


class BackupService:
    @staticmethod
    def _build_snapshot_payload(*, company: Company) -> tuple[dict, dict]:
        branches = list(
            Branch.objects.for_company(company).values("id", "name", "code", "is_active")
        )
        accounts = list(
            Account.objects.for_company(company).values("id", "code", "name", "account_type", "normal_balance", "is_active")
        )
        products = list(
            Product.objects.for_company(company).values("id", "code", "name", "retail_price_iqd", "wholesale_price_iqd", "is_active")
        )
        contacts = list(
            Contact.objects.for_company(company).values("id", "code", "name", "contact_type", "phone", "credit_limit_iqd", "is_active")
        )
        cash_accounts = list(
            CashBankAccount.objects.for_company(company).values("id", "code", "name", "kind", "currency", "is_active")
        )
        counts = {
            "branches": len(branches),
            "accounts": len(accounts),
            "products": len(products),
            "contacts": len(contacts),
            "warehouses": Warehouse.objects.for_company(company).count(),
            "sales_invoices": SalesInvoice.objects.for_company(company).count(),
            "purchase_invoices": PurchaseInvoice.objects.for_company(company).count(),
            "journal_entries": JournalEntry.objects.for_company(company).count(),
            "treasury_vouchers": TreasuryVoucher.objects.for_company(company).count(),
            "exchange_rates": ExchangeRate.objects.for_company(company).count(),
        }
        payload = {
            "system": "LEDAR | ليدار",
            "exported_at": timezone.now().isoformat(),
            "company": {
                "id": str(company.id),
                "code": company.code,
                "name": company.name,
                "phone": company.phone,
                "address": company.address,
                "tax_number": company.tax_number,
                "default_language": company.default_language,
                "invoice_footer_note": company.invoice_footer_note,
                "print_template": company.print_template,
                "base_currency": company.base_currency,
                "secondary_currency": company.secondary_currency,
            },
            "record_counts": counts,
            "branches": branches,
            "accounts": accounts,
            "products": products,
            "contacts": contacts,
            "cash_accounts": cash_accounts,
        }
        return payload, counts

    @staticmethod
    def serialize_backup(b: CompanyBackup) -> dict:
        return {
            "id": str(b.id),
            "filename": b.filename,
            "backup_type": b.backup_type,
            "size_bytes": b.size_bytes,
            "record_counts": b.record_counts,
            "notes": b.notes,
            "created_by_email": b.created_by.email if b.created_by else None,
            "created_at": b.created_at.isoformat(),
        }

    @staticmethod
    def list_backups_and_security(*, company: Company, membership: CompanyMembership) -> dict:
        if not membership_has_permission(membership, "backup.view"):
            raise PermissionDeniedError(message="Not allowed to view backups and security.")
        backups = CompanyBackup.objects.for_company(company).select_related("created_by")[:50]
        login_events = (
            AuditLog.objects.for_company(company)
            .filter(action__in=[AuditLog.Action.LOGIN_SUCCESS, AuditLog.Action.LOGIN_FAILED, AuditLog.Action.LOGIN_LOCKED])
            .select_related("actor")
            .order_by("-created_at")[:40]
        )
        return {
            "schedule": {
                "auto_backup_enabled": company.auto_backup_enabled,
                "auto_backup_frequency": company.auto_backup_frequency,
            },
            "backups": [BackupService.serialize_backup(b) for b in backups],
            "login_logs": [
                {
                    "id": str(ev.id),
                    "action": ev.action,
                    "actor_email": ev.actor.email if ev.actor else (ev.metadata.get("email") if isinstance(ev.metadata, dict) else None),
                    "ip_address": ev.ip_address,
                    "created_at": ev.created_at.isoformat(),
                }
                for ev in login_events
            ],
        }

    @staticmethod
    @transaction.atomic
    def create_backup(
        *,
        company: Company,
        membership: CompanyMembership,
        backup_type: str = CompanyBackup.BackupType.MANUAL,
        notes: str = "",
        actor=None,
        active_branch=None,
        request=None,
    ) -> CompanyBackup:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can create backups.")
        payload, counts = BackupService._build_snapshot_payload(company=company)
        raw_json = json.dumps(payload, ensure_ascii=False, default=str, indent=2)
        ts = timezone.now().strftime("%Y%m%d-%H%M%S")
        filename = f"ledar-{company.code.lower()}-backup-{ts}.json"
        b = CompanyBackup.objects.create(
            company=company,
            filename=filename,
            backup_type=backup_type,
            size_bytes=len(raw_json.encode("utf-8")),
            record_counts=counts,
            payload_json=raw_json,
            notes=(notes or "").strip(),
            created_by=actor,
        )
        AuditService.log(
            action=AuditLog.Action.BACKUP_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyBackup",
            target_id=b.id,
            metadata={"filename": b.filename, "size_bytes": b.size_bytes, "backup_type": backup_type},
            request=request,
        )
        return b

    @staticmethod
    @transaction.atomic
    def restore_backup(
        *,
        company: Company,
        membership: CompanyMembership,
        backup_id,
        confirm_text: str,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can restore backups.")
        if (confirm_text or "").strip().upper() != "RESTORE":
            raise ValidationServiceError(code="CONFIRMATION_REQUIRED", message="Type RESTORE to confirm.")
        target = CompanyBackup.objects.for_company(company).filter(id=backup_id).first()
        if target is None:
            raise NotFoundServiceError(code="BACKUP_NOT_FOUND", message="Backup not found.")

        # Always create a pre-restore safety backup first
        safety = BackupService.create_backup(
            company=company,
            membership=membership,
            backup_type=CompanyBackup.BackupType.MANUAL,
            notes=f"Pre-restore safety backup before {target.filename}",
            actor=actor,
            active_branch=active_branch,
            request=request,
        )

        parsed = json.loads(target.payload_json)
        comp_data = parsed.get("company") or {}
        if comp_data.get("name"):
            company.name = comp_data["name"]
            company.phone = comp_data.get("phone", company.phone)
            company.address = comp_data.get("address", company.address)
            company.tax_number = comp_data.get("tax_number", company.tax_number)
            company.invoice_footer_note = comp_data.get("invoice_footer_note", company.invoice_footer_note)
            company.print_template = comp_data.get("print_template", company.print_template)
            company.save(update_fields=["name", "phone", "address", "tax_number", "invoice_footer_note", "print_template", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.BACKUP_RESTORED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyBackup",
            target_id=target.id,
            metadata={"restored_filename": target.filename, "safety_backup_id": str(safety.id)},
            request=request,
        )
        return {"restored": target.filename, "safety_backup": BackupService.serialize_backup(safety)}

    @staticmethod
    @transaction.atomic
    def update_schedule(
        *,
        company: Company,
        membership: CompanyMembership,
        auto_backup_enabled: bool,
        auto_backup_frequency: str,
        actor,
        active_branch=None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "backup.manage"):
            raise PermissionDeniedError(message="Only the company owner can update backup schedule.")
        freq = (auto_backup_frequency or "DAILY").upper()
        if freq not in ("DAILY", "WEEKLY"):
            freq = "DAILY"
        company.auto_backup_enabled = bool(auto_backup_enabled)
        company.auto_backup_frequency = freq
        company.save(update_fields=["auto_backup_enabled", "auto_backup_frequency", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.COMPANY_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Company",
            target_id=company.id,
            metadata={"auto_backup_enabled": company.auto_backup_enabled, "auto_backup_frequency": company.auto_backup_frequency},
            request=request,
        )
        return {"auto_backup_enabled": company.auto_backup_enabled, "auto_backup_frequency": company.auto_backup_frequency}
