import base64
from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from apps.core.models import TenantModel, TimeStampedModel


class Currency(models.TextChoices):
    IQD = "IQD", "Iraqi Dinar"
    USD = "USD", "US Dollar"


class Company(TimeStampedModel):
    name = models.CharField(max_length=200)
    code = models.CharField(max_length=50, unique=True)
    phone = models.CharField(max_length=50, blank=True, default="")
    address = models.TextField(blank=True, default="")
    tax_number = models.CharField(max_length=80, blank=True, default="")
    default_language = models.CharField(max_length=10, default="ar")
    invoice_footer_note = models.TextField(blank=True, default="")
    print_template = models.CharField(max_length=20, default="A4")
    print_settings = models.JSONField(default=dict, blank=True)
    logo_data = models.BinaryField(null=True, blank=True)
    logo_content_type = models.CharField(max_length=50, blank=True, default="")
    logo_updated_at = models.DateTimeField(null=True, blank=True)
    auto_backup_enabled = models.BooleanField(default=True)
    auto_backup_frequency = models.CharField(max_length=20, default="DAILY")
    base_currency = models.CharField(
        max_length=3,
        choices=Currency.choices,
        default=Currency.IQD,
    )
    secondary_currency = models.CharField(
        max_length=3,
        choices=Currency.choices,
        default=Currency.USD,
    )
    is_active = models.BooleanField(default=True)

    @property
    def logo_url(self) -> str | None:
        if not self.logo_data:
            return None
        ts = int(self.logo_updated_at.timestamp()) if self.logo_updated_at else 1
        return f"/api/v1/tenants/company/logo/?v={ts}"

    @property
    def logo_data_url(self) -> str | None:
        if not self.logo_data:
            return None
        ctype = self.logo_content_type or "image/webp"
        b64 = base64.b64encode(bytes(self.logo_data)).decode("ascii")
        return f"data:{ctype};base64,{b64}"

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "companies"

    def __str__(self):
        return self.name


class Branch(TenantModel):
    name = models.CharField(max_length=150)
    code = models.CharField(max_length=50)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "code"],
                name="uq_branch_company_code",
            )
        ]

    def __str__(self):
        return f"{self.company.code} - {self.name}"


class CompanyRole(TenantModel):
    """Per-company editable role with granular permission list. OWNER is locked."""

    code = models.CharField(max_length=50)
    name = models.CharField(max_length=120)
    is_system = models.BooleanField(default=False)
    is_locked = models.BooleanField(default=False)
    permissions = models.JSONField(default=list)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_company_roles",
    )

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "code"],
                name="uq_company_role_code",
            ),
            models.UniqueConstraint(
                fields=["company", "name"],
                name="uq_company_role_name",
            ),
        ]

    def __str__(self):
        return f"{self.company.code} - {self.name} ({self.code})"


class CompanyMembership(TenantModel):
    class Role(models.TextChoices):
        OWNER = "OWNER", "Owner"
        MANAGER = "MANAGER", "Manager"
        ACCOUNTANT = "ACCOUNTANT", "Accountant"
        CASHIER = "CASHIER", "Cashier"
        EMPLOYEE = "EMPLOYEE", "Employee"
        WAREHOUSE_KEEPER = "WAREHOUSE_KEEPER", "Warehouse Keeper"
        VIEWER = "VIEWER", "Viewer"

    class BranchScope(models.TextChoices):
        ALL_BRANCHES = "ALL_BRANCHES", "All Branches"
        SINGLE_BRANCH = "SINGLE_BRANCH", "Single Branch"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="memberships",
    )
    role = models.CharField(max_length=30, choices=Role.choices)
    custom_role = models.ForeignKey(
        CompanyRole,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="memberships",
    )
    branch_scope = models.CharField(
        max_length=20,
        choices=BranchScope.choices,
        default=BranchScope.SINGLE_BRANCH,
    )
    assigned_branch = models.ForeignKey(
        Branch,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="assigned_memberships",
    )
    custom_permissions = models.JSONField(default=None, null=True, blank=True)
    allowed_branches = models.ManyToManyField(
        Branch,
        blank=True,
        related_name="scoped_memberships",
    )
    allowed_warehouses = models.ManyToManyField(
        "inventory.Warehouse",
        blank=True,
        related_name="scoped_memberships",
    )
    allowed_cash_accounts = models.ManyToManyField(
        "treasury.CashBankAccount",
        blank=True,
        related_name="scoped_memberships",
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "user"],
                name="uq_membership_company_user",
            )
        ]

    def clean(self):
        if self.branch_scope == self.BranchScope.SINGLE_BRANCH:
            if not self.assigned_branch_id:
                raise ValidationError("SINGLE_BRANCH requires an assigned branch.")
            if self.assigned_branch.company_id != self.company_id:
                raise ValidationError("Assigned branch must belong to the same company.")
        elif self.assigned_branch_id and self.assigned_branch.company_id != self.company_id:
            raise ValidationError("Assigned branch must belong to the same company.")

    def __str__(self):
        return f"{self.user.email} @ {self.company.code} ({self.role})"


class ExchangeRate(TenantModel):
    from_currency = models.CharField(
        max_length=3,
        choices=Currency.choices,
        default=Currency.USD,
    )
    to_currency = models.CharField(
        max_length=3,
        choices=Currency.choices,
        default=Currency.IQD,
    )
    # Always Decimal — float is strictly forbidden
    rate = models.DecimalField(max_digits=18, decimal_places=6)
    effective_date = models.DateField(db_index=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_exchange_rates",
    )

    class Meta:
        ordering = ["-effective_date", "-created_at"]
        indexes = [
            models.Index(fields=["company", "-effective_date", "-created_at"]),
        ]

    def __str__(self):
        return f"{self.from_currency}/{self.to_currency} = {self.rate} ({self.effective_date})"


class CompanySubscription(TimeStampedModel):
    class PlanCode(models.TextChoices):
        BASIC = "BASIC", "الأساسية"
        PRO = "PRO", "الاحترافية"
        ENTERPRISE = "ENTERPRISE", "الشركات"

    class Status(models.TextChoices):
        TRIAL = "TRIAL", "تجربة"
        ACTIVE = "ACTIVE", "فعال"
        GRACE = "GRACE", "فترة سماح"
        EXPIRED = "EXPIRED", "منتهي"
        SUSPENDED = "SUSPENDED", "موقوف"

    class BillingCycle(models.TextChoices):
        TRIAL = "TRIAL", "تجربة 14 يوماً"
        MONTHLY = "MONTHLY", "شهري"
        YEARLY = "YEARLY", "سنوي"
        CUSTOM = "CUSTOM", "مخصص"

    company = models.OneToOneField(
        Company,
        on_delete=models.CASCADE,
        related_name="subscription",
    )
    plan_code = models.CharField(max_length=20, choices=PlanCode.choices, default=PlanCode.PRO)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    billing_cycle = models.CharField(
        max_length=20,
        choices=BillingCycle.choices,
        default=BillingCycle.YEARLY,
    )
    is_trial = models.BooleanField(default=False)
    starts_at = models.DateField()
    expires_at = models.DateField()
    grace_days = models.PositiveIntegerField(default=7)
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspended_reason = models.CharField(max_length=255, blank=True, default="")
    last_notified_milestone = models.IntegerField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    activated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="activated_subscriptions",
    )

    def __str__(self):
        return f"{self.company.code} - {self.plan_code} ({self.expires_at})"


class SubscriptionAuditEntry(TimeStampedModel):
    class Action(models.TextChoices):
        TRIAL_START = "TRIAL_START", "بدء تجربة 14 يوماً"
        ACTIVATE = "ACTIVATE", "تفعيل"
        UPGRADE = "UPGRADE", "ترقية"
        RENEW = "RENEW", "تجديد"
        EXTEND = "EXTEND", "تمديد أيام"
        SUSPEND = "SUSPEND", "إيقاف"
        REACTIVATE = "REACTIVATE", "إعادة تفعيل"
        CUSTOMER_CREATED = "CUSTOMER_CREATED", "إضافة عميل"
        CUSTOMER_UPDATED = "CUSTOMER_UPDATED", "تعديل عميل"
        CUSTOMER_DELETED = "CUSTOMER_DELETED", "حذف عميل"
        CUSTOMER_RESTORED = "CUSTOMER_RESTORED", "استرجاع عميل"
        PLAN_CREATED = "PLAN_CREATED", "إضافة باقة"
        PLAN_UPDATED = "PLAN_UPDATED", "تعديل باقة"
        PLAN_DELETED = "PLAN_DELETED", "حذف باقة"
        SETTINGS_UPDATED = "SETTINGS_UPDATED", "تحديث إعدادات المنصة"
        REQUEST_REJECTED = "REQUEST_REJECTED", "رفض طلب"
        CONTACT_HANDLED = "CONTACT_HANDLED", "معالجة رسالة تواصل"

    class PaymentMethod(models.TextChoices):
        NONE = "NONE", "بدون دفع"
        CASH = "CASH", "نقداً"
        ZAINCASH = "ZAINCASH", "زين كاش"
        MASTERCARD = "MASTERCARD", "ماستر كارد / كي كارد"
        BANK_TRANSFER = "BANK_TRANSFER", "تحويل بنكي"
        OTHER = "OTHER", "أخرى"

    company = models.ForeignKey(
        Company,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="subscription_audit_entries",
    )
    company_name_snapshot = models.CharField(max_length=200, blank=True, default="")
    subscription = models.ForeignKey(
        CompanySubscription,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_entries",
    )
    action = models.CharField(max_length=30, choices=Action.choices)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="platform_subscription_actions",
    )
    old_plan = models.CharField(max_length=20, blank=True, default="")
    new_plan = models.CharField(max_length=20, blank=True, default="")
    old_status = models.CharField(max_length=20, blank=True, default="")
    new_status = models.CharField(max_length=20, blank=True, default="")
    billing_cycle = models.CharField(max_length=20, blank=True, default="")
    duration_months = models.PositiveIntegerField(default=0)
    extended_days = models.PositiveIntegerField(default=0)
    old_expires_at = models.DateField(null=True, blank=True)
    new_expires_at = models.DateField(null=True, blank=True)
    amount_received = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    payment_method = models.CharField(
        max_length=20,
        choices=PaymentMethod.choices,
        default=PaymentMethod.NONE,
    )
    ip_address = models.CharField(max_length=64, blank=True, default="")
    note = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.company.code} - {self.action} ({self.new_plan})"


class SubscriptionRequest(TimeStampedModel):
    class RequestType(models.TextChoices):
        UPGRADE = "UPGRADE", "ترقية الباقة"
        RENEW = "RENEW", "تجديد الاشتراك"

    class RequestStatus(models.TextChoices):
        PENDING = "PENDING", "قيد المراجعة"
        APPROVED = "APPROVED", "تمت الموافقة والتفعيل"
        REJECTED = "REJECTED", "مرفوض"

    company = models.ForeignKey(
        Company,
        on_delete=models.CASCADE,
        related_name="subscription_requests",
    )
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="submitted_subscription_requests",
    )
    request_type = models.CharField(max_length=20, choices=RequestType.choices, default=RequestType.UPGRADE)
    current_plan = models.CharField(max_length=20, blank=True, default="")
    requested_plan = models.CharField(max_length=20, choices=CompanySubscription.PlanCode.choices)
    billing_cycle = models.CharField(
        max_length=20,
        choices=CompanySubscription.BillingCycle.choices,
        default=CompanySubscription.BillingCycle.MONTHLY,
    )
    contact_phone = models.CharField(max_length=50, blank=True, default="")
    note = models.TextField(blank=True, default="")
    status = models.CharField(max_length=20, choices=RequestStatus.choices, default=RequestStatus.PENDING)
    handled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="handled_subscription_requests",
    )
    handled_at = models.DateTimeField(null=True, blank=True)
    admin_note = models.TextField(blank=True, default="")

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.company.code} -> {self.requested_plan} ({self.status})"


class PlatformPlan(TimeStampedModel):
    """Editable subscription plan managed from the Platform Owner Console."""

    code = models.CharField(max_length=32, unique=True)
    name_ar = models.CharField(max_length=120)
    name_en = models.CharField(max_length=120)
    name_ckb = models.CharField(max_length=120)
    subtitle_ar = models.CharField(max_length=240, blank=True, default="")
    subtitle_en = models.CharField(max_length=240, blank=True, default="")
    subtitle_ckb = models.CharField(max_length=240, blank=True, default="")
    monthly_price_iqd = models.DecimalField(max_digits=18, decimal_places=2)
    yearly_price_iqd = models.DecimalField(max_digits=18, decimal_places=2)
    max_branches = models.PositiveIntegerField(default=1)
    max_users = models.PositiveIntegerField(default=3)
    ai_included = models.BooleanField(default=False)
    ai_level = models.CharField(max_length=20, default="NONE")
    features_ar = models.JSONField(default=list, blank=True)
    features_en = models.JSONField(default=list, blank=True)
    features_ckb = models.JSONField(default=list, blank=True)
    is_featured = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveSmallIntegerField(default=1)

    class Meta:
        ordering = ["sort_order", "code"]

    def __str__(self):
        return f"{self.code} ({self.monthly_price_iqd} IQD)"


class PlatformSettings(TimeStampedModel):
    """Singleton platform-wide & public landing page configuration."""

    singleton_key = models.CharField(max_length=32, unique=True, default="default")
    platform_name = models.CharField(max_length=120, default="LEDAR | ليدار")
    contact_phone = models.CharField(max_length=60, default="+964 770 000 0000")
    contact_email = models.EmailField(default="sales@ledar.iq")
    whatsapp_number = models.CharField(max_length=60, default="+9647700000000")
    manual_payment_instructions = models.JSONField(default=dict, blank=True)
    trial_days = models.PositiveSmallIntegerField(default=14)
    grace_days = models.PositiveSmallIntegerField(default=7)
    expiry_alert_days = models.JSONField(default=list, blank=True)
    enabled_languages = models.JSONField(default=list, blank=True)
    landing_content = models.JSONField(default=dict, blank=True)
    social_links = models.JSONField(default=dict, blank=True)
    smtp_settings = models.JSONField(default=dict, blank=True)

    def __str__(self):
        return self.platform_name


class PlatformContactMessage(TimeStampedModel):
    """Public contact / inquiry messages submitted from the Landing / Contact Us page."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "قيد المراجعة"
        REPLIED = "REPLIED", "تم الرد"
        COMPLETED = "COMPLETED", "منتهية"
        RESOLVED = "RESOLVED", "تمت المعالجة"
        REJECTED = "REJECTED", "مرفوض / مؤرشف"

    name = models.CharField(max_length=150)
    company_name = models.CharField(max_length=200, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    subject = models.CharField(max_length=200, blank=True, default="")
    message = models.TextField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    replied_at = models.DateTimeField(null=True, blank=True)
    reply_channel = models.CharField(max_length=20, blank=True, default="")
    reply_subject = models.CharField(max_length=255, blank=True, default="")
    reply_body = models.TextField(blank=True, default="")
    completed_at = models.DateTimeField(null=True, blank=True)
    rating = models.PositiveSmallIntegerField(null=True, blank=True)
    rating_comment = models.TextField(blank=True, default="")
    rated_at = models.DateTimeField(null=True, blank=True)
    handled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="handled_platform_contacts",
    )
    handled_at = models.DateTimeField(null=True, blank=True)
    admin_note = models.TextField(blank=True, default="")
    ip_address = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.name} ({self.status})"


class PlatformNotification(TimeStampedModel):
    """Notification center events for the Platform Owner Console."""

    class Category(models.TextChoices):
        NEW_CONTACT = "NEW_CONTACT", "رسالة تواصل جديدة"
        EXPIRING_SOON = "EXPIRING_SOON", "اشتراك قارب على الانتهاء"
        EXPIRED = "EXPIRED", "اشتراك منتهي"
        NEW_TRIAL = "NEW_TRIAL", "طلب نسخة تجريبية"
        SUBSCRIPTION_REQUEST = "SUBSCRIPTION_REQUEST", "طلب تجديد / ترقية اشتراك"
        SUBSCRIPTION_CANCELLED = "SUBSCRIPTION_CANCELLED", "إيقاف / إلغاء اشتراك"
        NEW_COMPANY = "NEW_COMPANY", "شركة جديدة سجلت"
        PAYMENT_ACTIVATION = "PAYMENT_ACTIVATION", "دفعة / تفعيل اشتراك"
        FAILED_ADMIN_LOGIN = "FAILED_ADMIN_LOGIN", "محاولة دخول فاشلة للوحة المنصة"

    class Severity(models.TextChoices):
        INFO = "INFO", "معلومة"
        SUCCESS = "SUCCESS", "نجاح"
        WARNING = "WARNING", "تحذير"
        DANGER = "DANGER", "أمان / خطر"

    category = models.CharField(max_length=32, choices=Category.choices)
    severity = models.CharField(max_length=16, choices=Severity.choices, default=Severity.INFO)
    title = models.CharField(max_length=200)
    message = models.CharField(max_length=500)
    target_section = models.CharField(max_length=40, default="dashboard")
    target_subtab = models.CharField(max_length=40, blank=True, default="")
    company = models.ForeignKey(
        Company,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="platform_notifications",
    )
    dedup_key = models.CharField(max_length=140, blank=True, default="", db_index=True)
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"[{self.category}] {self.title}"


class CompanyBackup(TenantModel):
    class BackupType(models.TextChoices):
        MANUAL = "MANUAL", "يدوي"
        SCHEDULED = "SCHEDULED", "مجدول"

    filename = models.CharField(max_length=200)
    backup_type = models.CharField(max_length=20, choices=BackupType.choices, default=BackupType.MANUAL)
    size_bytes = models.PositiveIntegerField(default=0)
    record_counts = models.JSONField(default=dict, blank=True)
    payload_json = models.TextField()
    notes = models.CharField(max_length=255, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_backups",
    )

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.company.code} - {self.filename}"
