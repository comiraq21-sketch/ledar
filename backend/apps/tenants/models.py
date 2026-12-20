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


class CompanyMembership(TenantModel):
    class Role(models.TextChoices):
        OWNER = "OWNER", "Owner"
        MANAGER = "MANAGER", "Manager"
        ACCOUNTANT = "ACCOUNTANT", "Accountant"
        CASHIER = "CASHIER", "Cashier"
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
