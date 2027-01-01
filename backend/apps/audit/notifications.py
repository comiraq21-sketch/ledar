from apps.audit.models import AuditLog, Notification
from apps.core.exceptions import NotFoundServiceError
from apps.core.permissions import membership_has_permission
from apps.tenants.models import Company, CompanyMembership


class NotificationService:
    ACTION_MAP = {
        AuditLog.Action.SALE_POSTED: (
            Notification.Category.INVOICE,
            Notification.Severity.SUCCESS,
            "فاتورة مبيعات جديدة",
            "sales.invoices",
            "فواتير المبيعات",
            "sales.view",
        ),
        AuditLog.Action.PURCHASE_POSTED: (
            Notification.Category.INVOICE,
            Notification.Severity.INFO,
            "فاتورة مشتريات جديدة",
            "purchases.invoices",
            "فواتير المشتريات",
            "purchases.view",
        ),
        AuditLog.Action.VOUCHER_POSTED: (
            Notification.Category.PAYMENT,
            Notification.Severity.SUCCESS,
            "سند قبض / صرف جديد",
            "cash_banks.safes",
            "الصناديق",
            "treasury.view",
        ),
        AuditLog.Action.CUSTOMER_RECEIPT_POSTED: (
            Notification.Category.PAYMENT,
            Notification.Severity.SUCCESS,
            "مقبوض جديد من عميل",
            "cash_banks.receipt_vouchers",
            "سندات القبض",
            "treasury.view",
        ),
        AuditLog.Action.SUPPLIER_PAYMENT_POSTED: (
            Notification.Category.PAYMENT,
            Notification.Severity.INFO,
            "دفعة جديدة لمورد",
            "cash_banks.payment_vouchers",
            "سندات الصرف",
            "treasury.view",
        ),
        AuditLog.Action.BACKUP_CREATED: (
            Notification.Category.BACKUP,
            Notification.Severity.SUCCESS,
            "اكتملت النسخة الاحتياطية",
            "settings.backup_security",
            "النسخ الاحتياطي والأمان",
            "backup.view",
        ),
        AuditLog.Action.SUBSCRIPTION_UPDATED: (
            Notification.Category.SUBSCRIPTION,
            Notification.Severity.INFO,
            "تم تحديث اشتراك الشركة",
            "settings.subscription",
            "الاشتراك والباقات",
            "subscription.view",
        ),
        AuditLog.Action.AI_INVOICE_OCR: (
            Notification.Category.AI_ALERT,
            Notification.Severity.INFO,
            "مسودة فاتورة مقروءة بالذكاء الاصطناعي",
            "ai.ocr",
            "قراءة صورة فاتورة",
            "ai.view",
        ),
        AuditLog.Action.LOGIN_SUCCESS: (
            Notification.Category.LOGIN,
            Notification.Severity.INFO,
            "تسجيل دخول مستخدم",
            "settings.backup_security",
            "النسخ الاحتياطي والأمان",
            "audit.view",
        ),
    }

    @staticmethod
    def record_from_audit(log: AuditLog) -> None:
        if not log.company_id:
            return
        cfg = NotificationService.ACTION_MAP.get(log.action)
        if not cfg:
            return
        category, severity, title, target_tab, target_label, req_perm = cfg
        meta = log.metadata if isinstance(log.metadata, dict) else {}
        detail_parts = []
        if log.actor:
            detail_parts.append(log.actor.full_name or log.actor.email)
        for key in ("invoice_number", "voucher_number", "filename", "new_plan"):
            if meta.get(key):
                detail_parts.append(str(meta[key]))
        if meta.get("amount"):
            detail_parts.append(f"{meta['amount']} {meta.get('currency', '')}".strip())
        msg = " • ".join(detail_parts) if detail_parts else title
        try:
            Notification.objects.create(
                company_id=log.company_id,
                branch_id=log.branch_id,
                category=category,
                severity=severity,
                title=title,
                message=msg[:490],
                target_tab=target_tab,
                target_label=target_label,
                required_permission=req_perm,
            )
        except Exception:
            # Never break primary business transaction if notification write fails
            pass

    @staticmethod
    def _ensure_initial_notifications(*, company: Company) -> None:
        if Notification.objects.for_company(company).exists():
            return
        # Bootstrap real notifications from existing company records (zero fake numbers)
        from apps.sales.models import SalesInvoice
        from apps.tenants.models import CompanyBackup
        from apps.treasury.models import TreasuryVoucher

        latest_inv = SalesInvoice.objects.for_company(company).order_by("-created_at").first()
        if latest_inv:
            Notification.objects.create(
                company=company,
                branch=latest_inv.branch,
                category=Notification.Category.INVOICE,
                severity=Notification.Severity.SUCCESS,
                title="فاتورة مبيعات مرحّلة",
                message=f"{latest_inv.invoice_number} • {latest_inv.customer_name} • {latest_inv.total_amount:,.0f} {latest_inv.currency}",
                target_tab=f"sales_invoice:{latest_inv.id}",
                target_label=latest_inv.invoice_number,
                required_permission="sales.view",
            )
        latest_v = TreasuryVoucher.objects.for_company(company).order_by("-created_at").first()
        if latest_v:
            Notification.objects.create(
                company=company,
                branch=latest_v.branch,
                category=Notification.Category.PAYMENT,
                severity=Notification.Severity.INFO,
                title="سند مالي مرحّل",
                message=f"{latest_v.voucher_number} • {latest_v.amount:,.0f} {latest_v.currency}",
                target_tab="cash_banks.payment_vouchers" if latest_v.voucher_type == "PAYMENT" else "cash_banks.receipt_vouchers",
                target_label=latest_v.voucher_number,
                required_permission="treasury.view",
            )
        latest_bk = CompanyBackup.objects.for_company(company).order_by("-created_at").first()
        if latest_bk:
            Notification.objects.create(
                company=company,
                category=Notification.Category.BACKUP,
                severity=Notification.Severity.SUCCESS,
                title="اكتملت النسخة الاحتياطية",
                message=f"{latest_bk.filename} ({latest_bk.size_bytes / 1024:.1f} KB)",
                target_tab="settings.backup_security",
                target_label="النسخ الاحتياطي والأمان",
                required_permission="backup.view",
            )
        Notification.objects.create(
            company=company,
            category=Notification.Category.AI_ALERT,
            severity=Notification.Severity.INFO,
            title="الذكاء الاصطناعي جاهز على الباقة الاحترافية",
            message="يمكنك سؤال مساعد التقارير أو قراءة صور الفواتير ومراجعة التنبيهات الذكية.",
            target_tab="ai.assistant",
            target_label="مساعد التقارير",
            required_permission="ai.view",
        )

    @staticmethod
    def _visible_qs(*, company: Company, membership: CompanyMembership):
        qs = Notification.objects.for_company(company)
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            from django.db.models import Q
            qs = qs.filter(Q(branch_id=membership.assigned_branch_id) | Q(branch__isnull=True))
        return qs.order_by("-created_at")

    @staticmethod
    def list_for_user(*, company: Company, membership: CompanyMembership, user, limit: int = 30) -> dict:
        NotificationService._ensure_initial_notifications(company=company)
        try:
            from apps.tenants.subscription_backup import SubscriptionService
            SubscriptionService.sync_expiry_notifications(company=company)
        except Exception:
            pass
        uid = str(user.id)
        items = []
        unread_count = 0
        for n in NotificationService._visible_qs(company=company, membership=membership)[: limit * 2]:
            if n.required_permission and not membership_has_permission(membership, n.required_permission):
                continue
            dismissed = n.dismissed_by_ids or []
            if uid in dismissed:
                continue
            is_read = uid in (n.read_by_ids or [])
            if not is_read:
                unread_count += 1
            if len(items) < limit:
                items.append(
                    {
                        "id": str(n.id),
                        "category": n.category,
                        "severity": n.severity,
                        "title": n.title,
                        "message": n.message,
                        "target_tab": n.target_tab,
                        "target_label": n.target_label,
                        "is_read": is_read,
                        "created_at": n.created_at.isoformat(),
                    }
                )
        return {"unread_count": unread_count, "notifications": items}

    @staticmethod
    def mark_read(*, company: Company, membership: CompanyMembership, user, notification_id) -> dict:
        n = NotificationService._visible_qs(company=company, membership=membership).filter(id=notification_id).first()
        if n is None:
            raise NotFoundServiceError(code="NOTIFICATION_NOT_FOUND", message="Notification not found.")
        uid = str(user.id)
        ids = list(n.read_by_ids or [])
        if uid not in ids:
            ids.append(uid)
            n.read_by_ids = ids
            n.save(update_fields=["read_by_ids"])
        return {"id": str(n.id), "is_read": True}

    @staticmethod
    def mark_all_read(*, company: Company, membership: CompanyMembership, user) -> dict:
        uid = str(user.id)
        updated = 0
        for n in NotificationService._visible_qs(company=company, membership=membership)[:100]:
            ids = list(n.read_by_ids or [])
            if uid not in ids:
                ids.append(uid)
                n.read_by_ids = ids
                n.save(update_fields=["read_by_ids"])
                updated += 1
        return {"updated": updated}

    @staticmethod
    def dismiss(*, company: Company, membership: CompanyMembership, user, notification_id) -> None:
        n = NotificationService._visible_qs(company=company, membership=membership).filter(id=notification_id).first()
        if n is None:
            raise NotFoundServiceError(code="NOTIFICATION_NOT_FOUND", message="Notification not found.")
        uid = str(user.id)
        ids = list(n.dismissed_by_ids or [])
        if uid not in ids:
            ids.append(uid)
            n.dismissed_by_ids = ids
            n.save(update_fields=["dismissed_by_ids"])
