import uuid
from django.conf import settings
from django.db import models
from apps.core.models import TenantManager


class AuditLog(models.Model):
    class Action(models.TextChoices):
        LOGIN_SUCCESS = "LOGIN_SUCCESS", "Login Success"
        LOGIN_FAILED = "LOGIN_FAILED", "Login Failed"
        LOGIN_LOCKED = "LOGIN_LOCKED", "Login Locked"
        LOGOUT = "LOGOUT", "Logout"
        COMPANY_CREATED = "COMPANY_CREATED", "Company Created"
        COMPANY_UPDATED = "COMPANY_UPDATED", "Company Updated"
        EXCHANGE_RATE_UPDATED = "EXCHANGE_RATE_UPDATED", "Exchange Rate Updated"
        BRANCH_CREATED = "BRANCH_CREATED", "Branch Created"
        BRANCH_UPDATED = "BRANCH_UPDATED", "Branch Updated"
        USER_CREATED = "USER_CREATED", "User Created"
        USER_UPDATED = "USER_UPDATED", "User Updated"
        MEMBERSHIP_CREATED = "MEMBERSHIP_CREATED", "Membership Created"
        MEMBERSHIP_UPDATED = "MEMBERSHIP_UPDATED", "Membership Updated"
        COMPANY_SWITCHED = "COMPANY_SWITCHED", "Company Switched"
        BRANCH_SWITCHED = "BRANCH_SWITCHED", "Branch Switched"
        ACCOUNT_CREATED = "ACCOUNT_CREATED", "Account Created"
        ACCOUNT_UPDATED = "ACCOUNT_UPDATED", "Account Updated"
        ACCOUNT_DEACTIVATED = "ACCOUNT_DEACTIVATED", "Account Deactivated"
        JOURNAL_CREATED = "JOURNAL_CREATED", "Journal Entry Created"
        JOURNAL_UPDATED = "JOURNAL_UPDATED", "Journal Entry Updated"
        JOURNAL_DELETED = "JOURNAL_DELETED", "Journal Entry Deleted"
        JOURNAL_POSTED = "JOURNAL_POSTED", "Journal Entry Posted"
        JOURNAL_REVERSED = "JOURNAL_REVERSED", "Journal Entry Reversed"
        PRODUCT_CREATED = "PRODUCT_CREATED", "Product Created"
        PRODUCT_UPDATED = "PRODUCT_UPDATED", "Product Updated"
        PRODUCT_DEACTIVATED = "PRODUCT_DEACTIVATED", "Product Deactivated"
        WAREHOUSE_CREATED = "WAREHOUSE_CREATED", "Warehouse Created"
        STOCK_OPENING_POSTED = "STOCK_OPENING_POSTED", "Stock Opening Posted"
        STOCK_TRANSFER_POSTED = "STOCK_TRANSFER_POSTED", "Stock Transfer Posted"
        STOCK_ADJUSTMENT_POSTED = "STOCK_ADJUSTMENT_POSTED", "Stock Adjustment Posted"
        SALE_CREATED = "SALE_CREATED", "Sales Invoice Created"
        SALE_POSTED = "SALE_POSTED", "Sales Invoice Posted"
        SALE_CANCELLED = "SALE_CANCELLED", "Sales Invoice Cancelled"
        SALE_RETURN_POSTED = "SALE_RETURN_POSTED", "Sales Return Posted"
        QUOTATION_CREATED = "QUOTATION_CREATED", "Quotation Created"
        QUOTATION_CONVERTED = "QUOTATION_CONVERTED", "Quotation Converted"
        CUSTOMER_RECEIPT_POSTED = "CUSTOMER_RECEIPT_POSTED", "Customer Receipt Posted"
        PURCHASE_CREATED = "PURCHASE_CREATED", "Purchase Invoice Created"
        PURCHASE_POSTED = "PURCHASE_POSTED", "Purchase Invoice Posted"
        PURCHASE_CANCELLED = "PURCHASE_CANCELLED", "Purchase Invoice Cancelled"
        PURCHASE_RETURN_POSTED = "PURCHASE_RETURN_POSTED", "Purchase Return Posted"
        SUPPLIER_PAYMENT_POSTED = "SUPPLIER_PAYMENT_POSTED", "Supplier Payment Posted"
        CONTACT_CREATED = "CONTACT_CREATED", "Contact Created"
        CONTACT_UPDATED = "CONTACT_UPDATED", "Contact Updated"
        CONTACT_DEACTIVATED = "CONTACT_DEACTIVATED", "Contact Deactivated"
        CONTACT_OPENING_POSTED = "CONTACT_OPENING_POSTED", "Contact Opening Balance Posted"
        CASH_ACCOUNT_CREATED = "CASH_ACCOUNT_CREATED", "Cash/Bank Account Created"
        VOUCHER_POSTED = "VOUCHER_POSTED", "Treasury Voucher Posted"
        VOUCHER_CANCELLED = "VOUCHER_CANCELLED", "Treasury Voucher Cancelled"
        EXPENSE_POSTED = "EXPENSE_POSTED", "Expense Posted"
        TRANSFER_POSTED = "TRANSFER_POSTED", "Treasury Transfer Posted"
        USER_PASSWORD_RESET = "USER_PASSWORD_RESET", "User Password Reset"
        SUBSCRIPTION_UPDATED = "SUBSCRIPTION_UPDATED", "Subscription Updated"
        BACKUP_CREATED = "BACKUP_CREATED", "Backup Created"
        BACKUP_RESTORED = "BACKUP_RESTORED", "Backup Restored"
        BRANCH_DELETED = "BRANCH_DELETED", "Branch Deleted"
        AI_QUERY = "AI_QUERY", "AI Report Assistant Query"
        AI_INVOICE_OCR = "AI_INVOICE_OCR", "AI Invoice OCR Draft"
        AI_SUGGESTION_APPROVED = "AI_SUGGESTION_APPROVED", "AI Suggestion Approved"
        AI_SUGGESTION_REJECTED = "AI_SUGGESTION_REJECTED", "AI Suggestion Rejected"
        PERMISSIONS_UPDATED = "PERMISSIONS_UPDATED", "Permissions Updated"
        CONTACTS_IMPORTED = "CONTACTS_IMPORTED", "Contacts Imported"
        CONTACTS_IMPORT_ROLLED_BACK = "CONTACTS_IMPORT_ROLLED_BACK", "Contacts Import Rolled Back"
        DISCOUNT_VOUCHER_CREATED = "DISCOUNT_VOUCHER_CREATED", "Discount/Allowance Voucher Created"
        DISCOUNT_VOUCHER_POSTED = "DISCOUNT_VOUCHER_POSTED", "Discount/Allowance Voucher Posted"
        DISCOUNT_VOUCHER_CANCELLED = "DISCOUNT_VOUCHER_CANCELLED", "Discount/Allowance Voucher Cancelled"
        ROLE_CREATED = "ROLE_CREATED", "Role Created"
        ROLE_UPDATED = "ROLE_UPDATED", "Role Updated"
        ROLE_DELETED = "ROLE_DELETED", "Role Deleted"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    company = models.ForeignKey(
        "tenants.Company",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="audit_logs",
        db_index=True,
    )
    branch = models.ForeignKey(
        "tenants.Branch",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    action = models.CharField(max_length=40, choices=Action.choices, db_index=True)
    target_type = models.CharField(max_length=64, blank=True, default="")
    target_id = models.CharField(max_length=64, blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    objects = TenantManager()

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["company", "-created_at"]),
            models.Index(fields=["company", "action", "-created_at"]),
        ]

    def __str__(self):
        return f"{self.action} ({self.created_at})"


class Notification(models.Model):
    class Category(models.TextChoices):
        INVOICE = "INVOICE", "Invoice"
        PAYMENT = "PAYMENT", "Payment"
        LOW_STOCK = "LOW_STOCK", "Low Stock"
        OVERDUE = "OVERDUE", "Overdue"
        SUBSCRIPTION = "SUBSCRIPTION", "Subscription"
        BACKUP = "BACKUP", "Backup"
        AI_ALERT = "AI_ALERT", "AI Alert"
        LOGIN = "LOGIN", "Login"
        SYSTEM = "SYSTEM", "System"

    class Severity(models.TextChoices):
        INFO = "INFO", "Info"
        SUCCESS = "SUCCESS", "Success"
        WARNING = "WARNING", "Warning"
        DANGER = "DANGER", "Danger"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    company = models.ForeignKey(
        "tenants.Company",
        on_delete=models.CASCADE,
        related_name="notifications",
        db_index=True,
    )
    branch = models.ForeignKey(
        "tenants.Branch",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="notifications",
    )
    category = models.CharField(max_length=24, choices=Category.choices, default=Category.SYSTEM, db_index=True)
    severity = models.CharField(max_length=16, choices=Severity.choices, default=Severity.INFO)
    title = models.CharField(max_length=200)
    message = models.CharField(max_length=500, blank=True, default="")
    target_tab = models.CharField(max_length=120, blank=True, default="")
    target_label = models.CharField(max_length=120, blank=True, default="")
    required_permission = models.CharField(max_length=64, blank=True, default="")
    read_by_ids = models.JSONField(default=list, blank=True)
    dismissed_by_ids = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    objects = TenantManager()

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["company", "-created_at"]),
        ]

    def __str__(self):
        return f"[{self.category}] {self.title}"
