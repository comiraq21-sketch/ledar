from django.conf import settings
from django.db import models
from apps.core.models import TenantModel


class Contact(TenantModel):
    class ContactType(models.TextChoices):
        CUSTOMER = "CUSTOMER", "Customer"
        SUPPLIER = "SUPPLIER", "Supplier"

    contact_type = models.CharField(max_length=16, choices=ContactType.choices, db_index=True)
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=200)
    phone = models.CharField(max_length=40, blank=True, default="")
    address = models.CharField(max_length=300, blank=True, default="")
    credit_limit_iqd = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    notes = models.CharField(max_length=500, blank=True, default="")
    is_active = models.BooleanField(default=True, db_index=True)
    opening_journal_entry = models.ForeignKey(
        "accounting.JournalEntry",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="contact_openings",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="created_contacts",
    )

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["company", "code"], name="uq_contact_company_code"),
            models.UniqueConstraint(
                fields=["company", "contact_type", "name"],
                name="uq_contact_company_type_name",
            ),
        ]
        indexes = [
            models.Index(fields=["company", "contact_type", "is_active"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name} ({self.contact_type})"
