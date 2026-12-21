from decimal import Decimal
from django.conf import settings
from django.db import models
from apps.core.models import TenantModel
from apps.tenants.models import Branch, Currency


class CashBankAccount(TenantModel):
    class AccountKind(models.TextChoices):
        CASHBOX = "CASHBOX", "Cashbox"
        BANK = "BANK", "Bank Account"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="cash_bank_accounts", db_index=True)
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=16, choices=AccountKind.choices, db_index=True)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD, db_index=True)
    bank_name = models.CharField(max_length=150, blank=True, default="")
    account_number = models.CharField(max_length=80, blank=True, default="")
    gl_account = models.ForeignKey(
        "accounting.Account",
        on_delete=models.PROTECT,
        related_name="treasury_accounts",
    )
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["kind", "branch__created_at", "currency", "name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_treasury_acc_company_code"),
        ]

    def __str__(self):
        return f"{self.code} - {self.name} ({self.currency})"


class ExpenseCategory(TenantModel):
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=150)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_exp_cat_company_code"),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class TreasuryVoucher(TenantModel):
    class VoucherType(models.TextChoices):
        RECEIPT = "RECEIPT", "Receipt Voucher"
        PAYMENT = "PAYMENT", "Payment Voucher"
        EXPENSE = "EXPENSE", "Expense Voucher"
        TRANSFER = "TRANSFER", "Transfer Voucher"

    class Status(models.TextChoices):
        POSTED = "POSTED", "Posted"
        CANCELLED = "CANCELLED", "Cancelled"

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="treasury_vouchers", db_index=True)
    voucher_number = models.CharField(max_length=40)
    voucher_type = models.CharField(max_length=16, choices=VoucherType.choices, db_index=True)
    voucher_date = models.DateField(db_index=True)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.IQD)
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=Decimal("1.000000"))
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    amount_iqd = models.DecimalField(max_digits=18, decimal_places=2)

    cash_account = models.ForeignKey(
        CashBankAccount,
        on_delete=models.PROTECT,
        related_name="primary_vouchers",
    )
    destination_cash_account = models.ForeignKey(
        CashBankAccount,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="incoming_transfers",
    )
    contact = models.ForeignKey(
        "contacts.Contact",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="treasury_vouchers",
    )
    sales_invoice = models.ForeignKey(
        "sales.SalesInvoice",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="treasury_vouchers",
    )
    purchase_invoice = models.ForeignKey(
        "purchases.PurchaseInvoice",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="treasury_vouchers",
    )
    counter_account = models.ForeignKey(
        "accounting.Account",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="treasury_counter_vouchers",
    )
    expense_category = models.ForeignKey(
        ExpenseCategory,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="vouchers",
    )

    description = models.CharField(max_length=500, blank=True, default="")
    reference_key = models.CharField(max_length=100, blank=True, default="")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.POSTED, db_index=True)
    journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="treasury_vouchers",
    )
    reversal_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="reversed_treasury_vouchers",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_treasury_vouchers")
    cancelled_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="cancelled_treasury_vouchers")
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ["-voucher_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["company", "voucher_number"], name="uq_treasury_voucher_company_number"),
        ]
        indexes = [
            models.Index(fields=["company", "voucher_type", "voucher_date"]),
            models.Index(fields=["company", "branch", "voucher_date"]),
        ]

    def __str__(self):
        return f"{self.voucher_number} ({self.voucher_type})"
