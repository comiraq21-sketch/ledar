from decimal import Decimal
from django.conf import settings
from django.db import models
from apps.core.models import TenantModel
from apps.tenants.models import Branch, Currency


class Account(TenantModel):
    class AccountType(models.TextChoices):
        ASSET = "ASSET", "Asset"
        LIABILITY = "LIABILITY", "Liability"
        EQUITY = "EQUITY", "Equity"
        REVENUE = "REVENUE", "Revenue"
        EXPENSE = "EXPENSE", "Expense"

    class NormalBalance(models.TextChoices):
        DEBIT = "DEBIT", "Debit"
        CREDIT = "CREDIT", "Credit"

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=200)
    parent = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="children",
    )
    account_type = models.CharField(max_length=20, choices=AccountType.choices, db_index=True)
    normal_balance = models.CharField(max_length=10, choices=NormalBalance.choices)
    is_postable = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)
    system_code = models.CharField(max_length=40, null=True, blank=True)

    class Meta:
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_account_company_code"),
            models.UniqueConstraint(
                fields=["company", "system_code"],
                condition=models.Q(system_code__isnull=False),
                name="uq_account_company_system_code",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "code"]),
            models.Index(fields=["company", "account_type"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class JournalEntry(TenantModel):
    class EntryType(models.TextChoices):
        MANUAL = "MANUAL", "Manual"
        OPENING = "OPENING", "Opening"
        REVERSAL = "REVERSAL", "Reversal"

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"
        REVERSED = "REVERSED", "Reversed"

    branch = models.ForeignKey(
        Branch,
        on_delete=models.PROTECT,
        related_name="journal_entries",
        db_index=True,
    )
    entry_number = models.CharField(max_length=40)
    entry_date = models.DateField(db_index=True)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(
        max_digits=18,
        decimal_places=6,
        default=Decimal("1.000000"),
    )
    entry_type = models.CharField(
        max_length=20,
        choices=EntryType.choices,
        default=EntryType.MANUAL,
        db_index=True,
    )
    description = models.CharField(max_length=500, blank=True, default="")
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.DRAFT,
        db_index=True,
    )
    # Supports future automatic journal entries from operational modules
    source_module = models.CharField(max_length=50, blank=True, default="")
    source_reference = models.CharField(max_length=100, blank=True, default="")

    reversed_entry = models.OneToOneField(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="reversal_entry",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_journal_entries",
    )
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="posted_journal_entries",
    )
    posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-entry_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["company", "entry_number"],
                name="uq_journal_entry_company_number",
            )
        ]
        indexes = [
            models.Index(fields=["company", "entry_date", "status"]),
            models.Index(fields=["company", "branch", "entry_date"]),
        ]

    def __str__(self):
        return f"{self.entry_number} ({self.status})"

    def save(self, *args, **kwargs):
        if not self._state.adding and self.pk:
            from apps.core.exceptions import ValidationServiceError

            existing = (
                JournalEntry.objects.filter(pk=self.pk)
                .values(
                    "status",
                    "branch_id",
                    "entry_number",
                    "entry_date",
                    "currency",
                    "exchange_rate",
                    "entry_type",
                    "description",
                    "source_module",
                    "source_reference",
                    "reversed_entry_id",
                )
                .first()
            )
            if existing and existing["status"] in (self.Status.POSTED, self.Status.REVERSED):
                immutable_fields = (
                    "branch_id",
                    "entry_number",
                    "entry_date",
                    "currency",
                    "exchange_rate",
                    "entry_type",
                    "description",
                    "source_module",
                    "source_reference",
                    "reversed_entry_id",
                )
                mutated = any(getattr(self, f) != existing[f] for f in immutable_fields)
                allowed_reversal_transition = (
                    existing["status"] == self.Status.POSTED
                    and self.status == self.Status.REVERSED
                    and not mutated
                )
                if not allowed_reversal_transition:
                    raise ValidationServiceError(
                        code="POSTED_ENTRY_IMMUTABLE",
                        message="لا يمكن تعديل قيد مرحّل أو معكوس. استخدم القيد العكسي ثم قيداً جديداً موثقاً للتصحيح.",
                        status_code=400,
                    )
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.status != self.Status.DRAFT:
            from apps.core.exceptions import ValidationServiceError

            raise ValidationServiceError(
                code="POSTED_ENTRY_IMMUTABLE",
                message="لا يمكن حذف قيد مرحّل أو معكوس. استخدم القيد العكسي بدلاً من الحذف.",
                status_code=400,
            )
        return super().delete(*args, **kwargs)


class JournalLine(TenantModel):
    class PartyType(models.TextChoices):
        NONE = "NONE", "None"
        CUSTOMER = "CUSTOMER", "Customer"
        SUPPLIER = "SUPPLIER", "Supplier"
        EMPLOYEE = "EMPLOYEE", "Employee"
        OTHER = "OTHER", "Other"

    class MovementType(models.TextChoices):
        GENERAL = "GENERAL", "General"
        RECEIPT = "RECEIPT", "Receipt"
        PAYMENT = "PAYMENT", "Payment"
        SALE = "SALE", "Sale"
        PURCHASE = "PURCHASE", "Purchase"
        OPENING = "OPENING", "Opening"
        ADJUSTMENT = "ADJUSTMENT", "Adjustment"
        REVERSAL = "REVERSAL", "Reversal"

    entry = models.ForeignKey(
        JournalEntry,
        on_delete=models.CASCADE,
        related_name="lines",
    )
    line_order = models.PositiveSmallIntegerField(default=1)
    account = models.ForeignKey(
        Account,
        on_delete=models.PROTECT,
        related_name="journal_lines",
    )
    party_type = models.CharField(
        max_length=20,
        choices=PartyType.choices,
        default=PartyType.NONE,
    )
    party_name = models.CharField(max_length=200, blank=True, default="")
    movement_type = models.CharField(
        max_length=20,
        choices=MovementType.choices,
        default=MovementType.GENERAL,
    )
    debit = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    credit = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    debit_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    credit_iqd = models.DecimalField(max_digits=18, decimal_places=2, default=Decimal("0.00"))
    description = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["line_order", "created_at"]
        indexes = [
            models.Index(fields=["company", "account"]),
            models.Index(fields=["company", "entry"]),
        ]

    def __str__(self):
        return f"{self.entry.entry_number} #{self.line_order} {self.account.code}"

    def _assert_entry_mutable(self):
        from apps.core.exceptions import ValidationServiceError

        entry_status = (
            JournalEntry.objects.filter(pk=self.entry_id)
            .values_list("status", flat=True)
            .first()
        )
        if entry_status in (JournalEntry.Status.POSTED, JournalEntry.Status.REVERSED):
            raise ValidationServiceError(
                code="POSTED_ENTRY_IMMUTABLE",
                message="لا يمكن تعديل أو إضافة أو حذف سطور قيد مرحّل أو معكوس.",
                status_code=400,
            )

    def save(self, *args, **kwargs):
        self._assert_entry_mutable()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        self._assert_entry_mutable()
        return super().delete(*args, **kwargs)
