from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.money import to_decimal, validate_positive_decimal
from apps.core.permissions import membership_has_permission
from apps.inventory.models import InventoryDocument, Product, StockMovement, Warehouse
from apps.inventory.services import (
    InventoryAnalyticsService,
    InventoryMovementService,
    WarehouseService,
)
from apps.sales.models import (
    CustomerReceipt,
    PriceTier,
    Quotation,
    QuotationLine,
    SalesInvoice,
    SalesInvoiceLine,
    SalesReturn,
    SalesReturnLine,
)
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.tenants.services import ExchangeRateService

TWO_PLACES = Decimal("0.01")
THREE_PLACES = Decimal("0.001")
ZERO = Decimal("0.00")
ZERO_QTY = Decimal("0.000")


def _resolve_branch_and_warehouse(
    *,
    company: Company,
    membership: CompanyMembership,
    branch_id=None,
    warehouse_id=None,
    fallback_branch=None,
) -> tuple[Branch, Warehouse]:
    if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
        if branch_id and str(branch_id) != str(membership.assigned_branch_id):
            raise PermissionDeniedError(message="Not allowed to sell from another branch.")
        branch = membership.assigned_branch
        if not branch or not branch.is_active:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Assigned branch is inactive.")
    else:
        target_bid = branch_id or (fallback_branch.id if fallback_branch else None)
        branch = Branch.objects.for_company(company).filter(id=target_bid, is_active=True).first()
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Valid active branch is required.")

    if warehouse_id:
        wh = Warehouse.objects.for_company(company).filter(id=warehouse_id, branch=branch, is_active=True).first()
        if wh is None:
            raise PermissionDeniedError(message="Warehouse does not belong to the selected branch.")
    else:
        wh = WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=branch)
    return branch, wh


def _resolve_rate(*, company: Company, currency: str, raw_rate=None) -> Decimal:
    if currency == Currency.IQD:
        return Decimal("1.000000")
    if raw_rate not in (None, ""):
        try:
            return validate_positive_decimal(raw_rate)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Exchange rate must be positive Decimal.") from exc
    latest = ExchangeRateService.get_latest_rate(company=company)
    if latest is None:
        raise ValidationServiceError(code="EXCHANGE_RATE_REQUIRED", message="Exchange rate is required for USD.")
    return latest.rate


def _next_seq(*, model_cls, company: Company, field_name: str, prefix: str) -> str:
    last = (
        model_cls.objects.select_for_update()
        .for_company(company)
        .filter(**{f"{field_name}__startswith": prefix})
        .order_by(f"-{field_name}")
        .first()
    )
    seq = 1
    if last:
        try:
            seq = int(getattr(last, field_name).split("-")[-1]) + 1
        except ValueError:
            seq = model_cls.objects.for_company(company).filter(**{f"{field_name}__startswith": prefix}).count() + 1
    return f"{prefix}{seq:04d}"


class SalesCatalogService:
    @staticmethod
    def get_sellable_catalog(*, company: Company, membership: CompanyMembership, active_branch=None, search: str | None = None) -> dict:
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to access sales catalog.")

        branch, wh = _resolve_branch_and_warehouse(
            company=company, membership=membership, fallback_branch=active_branch
        )
        qs = Product.objects.for_company(company).filter(is_active=True).select_related("category", "base_unit")
        if search:
            term = search.strip()
            qs = qs.filter(
                Q(code__icontains=term)
                | Q(name__icontains=term)
                | Q(name_en__icontains=term)
                | Q(name_ckb__icontains=term)
                | Q(barcode__icontains=term)
            )
        products = list(qs.order_by("code"))
        agg = (
            StockMovement.objects.for_company(company)
            .filter(warehouse=wh)
            .values("product_id")
            .annotate(q_in=Sum("quantity_in"), q_out=Sum("quantity_out"))
        )
        qty_map = {r["product_id"]: (r["q_in"] or ZERO_QTY) - (r["q_out"] or ZERO_QTY) for r in agg}
        latest_rate = ExchangeRateService.get_latest_rate(company=company)
        from apps.contacts.models import Contact
        from apps.contacts.services import ContactLedgerService
        contacts_list = []
        for c in Contact.objects.for_company(company).filter(contact_type=Contact.ContactType.CUSTOMER).order_by("name"):
            bal_iqd, _ = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
            contacts_list.append(
                {
                    "id": str(c.id),
                    "code": c.code,
                    "name": c.name,
                    "phone": c.phone,
                    "is_active": c.is_active,
                    "credit_limit_iqd": str(c.credit_limit_iqd) if c.credit_limit_iqd is not None else None,
                    "balance_iqd": str(bal_iqd),
                }
            )

        return {
            "branch": {"id": str(branch.id), "name": branch.name},
            "warehouse": {"id": str(wh.id), "name": wh.name, "code": wh.code},
            "latest_usd_rate": str(latest_rate.rate) if latest_rate else "1310.000000",
            "customers": contacts_list,
            "products": [
                {
                    "id": str(p.id),
                    "code": p.code,
                    "name": p.name,
                    "barcode": p.barcode,
                    "category_name": p.category.name if p.category else None,
                    "unit_name": p.base_unit.name,
                    "retail_price_iqd": str(p.retail_price_iqd),
                    "wholesale_price_iqd": str(p.wholesale_price_iqd),
                    "retail_price_usd": str(p.retail_price_usd) if p.retail_price_usd is not None else None,
                    "wholesale_price_usd": str(p.wholesale_price_usd) if p.wholesale_price_usd is not None else None,
                    "available_quantity": str(qty_map.get(p.id, ZERO_QTY).quantize(THREE_PLACES)),
                    "image_url": p.image_url,
                }
                for p in products
            ],
        }


class SalesInvoiceService:
    @staticmethod
    def _base_qs(*, company: Company, membership: CompanyMembership):
        qs = (
            SalesInvoice.objects.for_company(company)
            .select_related(
                "branch",
                "warehouse",
                "journal_entry",
                "cogs_journal_entry",
                "inventory_document",
                "quotation",
                "created_by",
                "posted_by",
            )
            .prefetch_related("lines__product", "returns", "receipts")
        )
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return qs

    @staticmethod
    def list_invoices(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id=None,
        branch_ids: set | None = None,
        status: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        search: str | None = None,
    ):
        if not (
            membership_has_permission(membership, "sales.view")
            or membership_has_permission(membership, "sales.view_quantities_only")
        ):
            raise PermissionDeniedError(message="Not allowed to view sales invoices.")
        qs = SalesInvoiceService._base_qs(company=company, membership=membership)
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif branch_id and membership.branch_scope == CompanyMembership.BranchScope.ALL_BRANCHES:
            qs = qs.filter(branch_id=branch_id)
        if status:
            qs = qs.filter(status=status)
        if date_from:
            qs = qs.filter(invoice_date__gte=date_from)
        if date_to:
            qs = qs.filter(invoice_date__lte=date_to)
        if search:
            term = search.strip()
            qs = qs.filter(Q(invoice_number__icontains=term) | Q(customer_name__icontains=term))
        return qs.order_by("-invoice_date", "-created_at")

    @staticmethod
    def get_invoice(*, company: Company, membership: CompanyMembership, invoice_id) -> SalesInvoice:
        if not (
            membership_has_permission(membership, "sales.view")
            or membership_has_permission(membership, "sales.view_quantities_only")
        ):
            raise PermissionDeniedError(message="Not allowed to view sales invoices.")
        inv = SalesInvoiceService._base_qs(company=company, membership=membership).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="INVOICE_NOT_FOUND", message="Sales invoice not found.")
        return inv

    @staticmethod
    @transaction.atomic
    def create_invoice(
        *,
        company: Company,
        membership: CompanyMembership,
        invoice_date: date,
        customer_name: str,
        currency: str,
        exchange_rate=None,
        price_tier: str = PriceTier.RETAIL,
        discount_amount="0",
        paid_amount="0",
        is_pos: bool = False,
        auto_post: bool = False,
        notes: str = "",
        reference_key: str = "",
        branch_id=None,
        warehouse_id=None,
        quotation: Quotation | None = None,
        lines: list[dict],
        actor,
        active_branch=None,
        request=None,
    ) -> SalesInvoice:
        if not membership_has_permission(membership, "sales.manage"):
            raise PermissionDeniedError(message="Not allowed to create sales invoices.")
        if is_pos and not membership_has_permission(membership, "sales.pos"):
            raise PermissionDeniedError(message="Not allowed to use POS.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one invoice line is required.")

        branch, wh = _resolve_branch_and_warehouse(
            company=company,
            membership=membership,
            branch_id=branch_id,
            warehouse_id=warehouse_id,
            fallback_branch=active_branch,
        )
        rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)

        try:
            inv_discount = to_decimal(discount_amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            paid = to_decimal(paid_amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Discount and paid amounts must be Decimal.") from exc

        if inv_discount < ZERO or paid < ZERO:
            raise ValidationServiceError(code="NEGATIVE_AMOUNT", message="Amounts cannot be negative.")

        prepared_lines = []
        subtotal = ZERO
        for idx, raw in enumerate(lines, start=1):
            prod = Product.objects.for_company(company).filter(id=raw["product_id"], is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message="Active product not found.")
            try:
                qty = validate_positive_decimal(raw["quantity"]).quantize(THREE_PLACES)
                unit_price = to_decimal(raw["unit_price"]).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                line_disc = to_decimal(raw.get("line_discount", "0")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Line values must be valid Decimals.") from exc

            if unit_price < ZERO or line_disc < ZERO:
                raise ValidationServiceError(code="NEGATIVE_AMOUNT", message="Price and discount cannot be negative.")
            line_total = (qty * unit_price - line_disc).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if line_total < ZERO:
                raise ValidationServiceError(code="NEGATIVE_LINE_TOTAL", message="Line discount exceeds line subtotal.")
            subtotal += line_total
            prepared_lines.append(
                {
                    "line_order": idx,
                    "product": prod,
                    "quantity": qty,
                    "unit_price": unit_price,
                    "line_discount": line_disc,
                    "line_total": line_total,
                }
            )

        total_amount = (subtotal - inv_discount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if total_amount <= ZERO:
            raise ValidationServiceError(code="INVALID_TOTAL", message="Invoice total must be greater than zero.")

        if is_pos:
            paid = total_amount
            auto_post = True

        if paid > total_amount:
            raise ValidationServiceError(code="PAID_EXCEEDS_TOTAL", message="Paid amount cannot exceed invoice total.")

        remaining = (total_amount - paid).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        clean_customer = (customer_name or "").strip() or "عميل نقدي"

        # Phase 06: Server-side enforcement of Customer Credit Limit & Active status on credit sales
        if remaining > ZERO:
            from apps.contacts.models import Contact
            from apps.contacts.services import ContactLedgerService

            cust_contact = (
                Contact.objects.for_company(company)
                .filter(contact_type=Contact.ContactType.CUSTOMER, name__iexact=clean_customer)
                .first()
            )
            if cust_contact is not None:
                if not cust_contact.is_active:
                    raise ValidationServiceError(
                        code="CUSTOMER_INACTIVE",
                        message=f"Cannot sell on credit to inactive customer '{cust_contact.name}'.",
                    )
                if cust_contact.credit_limit_iqd is not None:
                    cur_bal_iqd, _ = ContactLedgerService.get_contact_balance(
                        company=company, membership=membership, contact=cust_contact
                    )
                    new_credit_iqd = (remaining * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                    if cur_bal_iqd + new_credit_iqd > cust_contact.credit_limit_iqd:
                        raise ValidationServiceError(
                            code="CREDIT_LIMIT_EXCEEDED",
                            message=(
                                f"Credit sale ({new_credit_iqd} IQD) exceeds customer credit limit "
                                f"({cust_contact.credit_limit_iqd} IQD). Current balance: {cur_bal_iqd} IQD."
                            ),
                        )
        prefix = f"{'POS' if is_pos else 'INV'}-{invoice_date.year}-"
        inv_number = _next_seq(model_cls=SalesInvoice, company=company, field_name="invoice_number", prefix=prefix)

        invoice = SalesInvoice.objects.create(
            company=company,
            branch=branch,
            warehouse=wh,
            invoice_number=inv_number,
            invoice_date=invoice_date,
            customer_name=clean_customer,
            currency=currency,
            exchange_rate=rate,
            price_tier=price_tier,
            is_pos=is_pos,
            subtotal=subtotal,
            discount_amount=inv_discount,
            total_amount=total_amount,
            paid_amount=paid,
            remaining_amount=remaining,
            status=SalesInvoice.Status.DRAFT,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            quotation=quotation,
            created_by=actor,
        )
        SalesInvoiceLine.objects.bulk_create(
            [SalesInvoiceLine(company=company, invoice=invoice, **ld) for ld in prepared_lines]
        )

        AuditService.log(
            action=AuditLog.Action.SALE_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="SalesInvoice",
            target_id=invoice.id,
            metadata={"invoice_number": invoice.invoice_number, "total": str(invoice.total_amount), "is_pos": is_pos},
            request=request,
        )

        if auto_post:
            return SalesInvoiceService.post_invoice(
                company=company, membership=membership, invoice_id=invoice.id, actor=actor, request=request
            )
        return SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice.id)

    @staticmethod
    @transaction.atomic
    def post_invoice(*, company: Company, membership: CompanyMembership, invoice_id, actor, request=None) -> SalesInvoice:
        if not membership_has_permission(membership, "sales.manage"):
            raise PermissionDeniedError(message="Not allowed to post sales invoices.")

        invoice = SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice_id)
        if invoice.status != SalesInvoice.Status.DRAFT:
            raise ValidationServiceError(code="INVOICE_NOT_DRAFT", message="Only draft invoices can be posted.")

        db_lines = list(invoice.lines.select_related("product").all())
        if not db_lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="Invoice has no lines.")

        # 1. Server-side stock check in sale branch warehouse (strictly forbid overselling!)
        avg_costs = InventoryAnalyticsService.compute_weighted_average_costs(company=company)
        total_cogs_iqd = ZERO
        for line in db_lines:
            avail = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=invoice.warehouse_id, product_id=line.product_id
            )
            if line.quantity > avail:
                raise ValidationServiceError(
                    code="INSUFFICIENT_STOCK",
                    message=f"Insufficient stock for {line.product.code} in {invoice.warehouse.name}: available {avail}, requested {line.quantity}.",
                )
            unit_cost = avg_costs.get(line.product_id, ZERO)
            line.unit_cost_iqd = unit_cost
            line.total_cost_iqd = (line.quantity * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_cogs_iqd += line.total_cost_iqd

        SalesInvoiceLine.objects.bulk_update(db_lines, ["unit_cost_iqd", "total_cost_iqd"])

        # 2. Deduct stock via InventoryDocument + StockMovement (SALE_OUT)
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.SALE, doc_date=invoice.invoice_date
        )
        now = timezone.now()
        inv_doc = InventoryDocument.objects.create(
            company=company,
            branch=invoice.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.SALE,
            doc_date=invoice.invoice_date,
            warehouse=invoice.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=f"صرف مبيعات للفاتورة {invoice.invoice_number}",
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=inv_doc,
                    branch=invoice.branch,
                    warehouse=invoice.warehouse,
                    product=line.product,
                    movement_type=StockMovement.MovementType.SALE_OUT,
                    movement_date=invoice.invoice_date,
                    quantity_in=ZERO_QTY,
                    quantity_out=line.quantity,
                    unit_cost_iqd=line.unit_cost_iqd,
                    total_cost_iqd=line.total_cost_iqd,
                    created_by=actor,
                )
                for line in db_lines
            ]
        )

        # 3. Generate automatic balanced Journal Entry (Revenue + COGS)
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        acc_map = {a.system_code: a for a in Account.objects.for_company(company).filter(system_code__isnull=False)}

        rev_lines = []
        if invoice.paid_amount > ZERO:
            rev_lines.append(
                {
                    "account_id": str(acc_map["CASH"].id),
                    "movement_type": JournalLine.MovementType.RECEIPT,
                    "debit": str(invoice.paid_amount),
                    "credit": "0.00",
                    "description": f"دفعة نقدية — {invoice.invoice_number}",
                }
            )
        if invoice.remaining_amount > ZERO:
            rev_lines.append(
                {
                    "account_id": str(acc_map["AR"].id),
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": invoice.customer_name,
                    "movement_type": JournalLine.MovementType.SALE,
                    "debit": str(invoice.remaining_amount),
                    "credit": "0.00",
                    "description": f"المتبقي على العميل — {invoice.invoice_number}",
                }
            )
        rev_lines.append(
            {
                "account_id": str(acc_map["SALES"].id),
                "party_type": JournalLine.PartyType.CUSTOMER,
                "party_name": invoice.customer_name,
                "movement_type": JournalLine.MovementType.SALE,
                "debit": "0.00",
                "credit": str(invoice.total_amount),
                "description": f"قيمة المبيعات — {invoice.invoice_number}",
            }
        )

        # If invoice is in IQD, combine Revenue + COGS cleanly in one balanced entry (matches LEDAR reference!)
        # If invoice is in USD, post Revenue JE in USD (with IQD eq) and COGS JE in IQD!
        cogs_je = None
        if invoice.currency == Currency.IQD and total_cogs_iqd > ZERO:
            rev_lines.append(
                {
                    "account_id": str(acc_map["COGS"].id),
                    "movement_type": JournalLine.MovementType.SALE,
                    "debit": str(total_cogs_iqd),
                    "credit": "0.00",
                    "description": f"تكلفة المبيعات — {invoice.invoice_number}",
                }
            )
            rev_lines.append(
                {
                    "account_id": str(acc_map["INVENTORY"].id),
                    "movement_type": JournalLine.MovementType.SALE,
                    "debit": "0.00",
                    "credit": str(total_cogs_iqd),
                    "description": f"إخراج مخزون — {invoice.invoice_number}",
                }
            )

        rev_je = JournalEntryService.create_system_entry(
            company=company,
            branch=invoice.branch,
            entry_date=invoice.invoice_date,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=invoice.notes or f"فاتورة مبيعات {invoice.invoice_number} — {invoice.customer_name}",
            source_module="SALES_INVOICE",
            source_reference=invoice.invoice_number,
            currency=invoice.currency,
            exchange_rate=invoice.exchange_rate,
            lines=rev_lines,
            actor=actor,
            request=request,
        )

        if invoice.currency != Currency.IQD and total_cogs_iqd > ZERO:
            cogs_je = JournalEntryService.create_system_entry(
                company=company,
                branch=invoice.branch,
                entry_date=invoice.invoice_date,
                entry_type=JournalEntry.EntryType.MANUAL,
                description=f"تكلفة بضاعة مباعة للفاتورة {invoice.invoice_number}",
                source_module="SALES_COGS",
                source_reference=invoice.invoice_number,
                currency=Currency.IQD,
                exchange_rate=Decimal("1.000000"),
                lines=[
                    {
                        "account_id": str(acc_map["COGS"].id),
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": str(total_cogs_iqd),
                        "credit": "0.00",
                        "description": f"تكلفة المبيعات — {invoice.invoice_number}",
                    },
                    {
                        "account_id": str(acc_map["INVENTORY"].id),
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "0.00",
                        "credit": str(total_cogs_iqd),
                        "description": f"إخراج مخزون — {invoice.invoice_number}",
                    },
                ],
                actor=actor,
                request=request,
            )

        inv_doc.journal_entry = rev_je
        inv_doc.save(update_fields=["journal_entry", "updated_at"])

        invoice.status = SalesInvoice.Status.POSTED
        invoice.journal_entry = rev_je
        invoice.cogs_journal_entry = cogs_je
        invoice.inventory_document = inv_doc
        invoice.posted_by = actor
        invoice.posted_at = now
        invoice.save(
            update_fields=[
                "status",
                "journal_entry",
                "cogs_journal_entry",
                "inventory_document",
                "posted_by",
                "posted_at",
                "updated_at",
            ]
        )

        AuditService.log(
            action=AuditLog.Action.SALE_POSTED,
            actor=actor,
            company=company,
            branch=invoice.branch,
            target_type="SalesInvoice",
            target_id=invoice.id,
            metadata={"invoice_number": invoice.invoice_number, "journal_entry": rev_je.entry_number},
            request=request,
        )
        return SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice.id)

    @staticmethod
    @transaction.atomic
    def delete_draft_invoice(*, company: Company, membership: CompanyMembership, invoice_id, actor) -> None:
        if not membership_has_permission(membership, "sales.manage"):
            raise PermissionDeniedError(message="Not allowed to delete invoices.")
        invoice = SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice_id)
        if invoice.status != SalesInvoice.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_INVOICE_IMMUTABLE",
                message="Posted, returned, or cancelled invoices cannot be deleted.",
            )
        invoice.delete()

    @staticmethod
    @transaction.atomic
    def cancel_invoice(*, company: Company, membership: CompanyMembership, invoice_id, reason: str = "", actor, request=None) -> SalesInvoice:
        if not membership_has_permission(membership, "sales.return_cancel"):
            raise PermissionDeniedError(message="Not allowed to cancel posted invoices.")
        invoice = SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice_id)
        if invoice.status != SalesInvoice.Status.POSTED:
            raise ValidationServiceError(code="ONLY_POSTED_CAN_BE_CANCELLED", message="Only posted invoices without returns can be cancelled.")
        if invoice.returns.exists() or invoice.receipts.exists():
            raise ValidationServiceError(code="INVOICE_HAS_DEPENDENCIES", message="Cannot cancel an invoice that already has returns or receipts.")

        # 1. Reverse accounting entry(ies)
        if invoice.journal_entry and invoice.journal_entry.status == JournalEntry.Status.POSTED:
            JournalEntryService.reverse_entry(
                company=company,
                membership=membership,
                entry_id=invoice.journal_entry_id,
                description=f"عكس إلغاء فاتورة {invoice.invoice_number}",
                actor=actor,
                request=request,
            )
        if invoice.cogs_journal_entry and invoice.cogs_journal_entry.status == JournalEntry.Status.POSTED:
            JournalEntryService.reverse_entry(
                company=company,
                membership=membership,
                entry_id=invoice.cogs_journal_entry_id,
                description=f"عكس تكلفة إلغاء فاتورة {invoice.invoice_number}",
                actor=actor,
                request=request,
            )

        # 2. Return stock to original branch warehouse
        today = timezone.localdate()
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.SALE_CANCEL, doc_date=today
        )
        now = timezone.now()
        cancel_doc = InventoryDocument.objects.create(
            company=company,
            branch=invoice.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.SALE_CANCEL,
            doc_date=today,
            warehouse=invoice.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=f"إرجاع مخزون لإلغاء فاتورة {invoice.invoice_number}",
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=cancel_doc,
                    branch=invoice.branch,
                    warehouse=invoice.warehouse,
                    product=line.product,
                    movement_type=StockMovement.MovementType.SALE_CANCEL_IN,
                    movement_date=today,
                    quantity_in=line.quantity,
                    quantity_out=ZERO_QTY,
                    unit_cost_iqd=line.unit_cost_iqd,
                    total_cost_iqd=line.total_cost_iqd,
                    created_by=actor,
                )
                for line in invoice.lines.all()
            ]
        )

        invoice.status = SalesInvoice.Status.CANCELLED
        invoice.remaining_amount = ZERO
        invoice.save(update_fields=["status", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.SALE_CANCELLED,
            actor=actor,
            company=company,
            branch=invoice.branch,
            target_type="SalesInvoice",
            target_id=invoice.id,
            metadata={"invoice_number": invoice.invoice_number},
            request=request,
        )
        return SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice.id)


class SalesReturnService:
    @staticmethod
    def list_returns(*, company: Company, membership: CompanyMembership, branch_ids: set | None = None):
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to view sales returns.")
        qs = SalesReturn.objects.for_company(company).select_related(
            "invoice", "branch", "warehouse", "journal_entry", "created_by"
        ).prefetch_related("lines__product")
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return qs.order_by("-return_date", "-created_at")

    @staticmethod
    @transaction.atomic
    def create_return(
        *,
        company: Company,
        membership: CompanyMembership,
        invoice_id,
        return_date: date,
        settlement_type: str,
        lines: list[dict],
        notes: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> SalesReturn:
        if not membership_has_permission(membership, "sales.return_cancel"):
            raise PermissionDeniedError(message="Not allowed to create sales returns.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one return line is required.")

        invoice = SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice_id)
        if invoice.status not in (SalesInvoice.Status.POSTED, SalesInvoice.Status.PARTIALLY_RETURNED):
            raise ValidationServiceError(code="INVALID_INVOICE_STATUS", message="Returns are only allowed on posted invoices.")

        inv_lines_map = {str(l.id): l for l in invoice.lines.select_related("product").all()}
        prev_returned = {
            str(r["invoice_line_id"]): (r["q"] or ZERO_QTY)
            for r in SalesReturnLine.objects.for_company(company)
            .filter(invoice_line__invoice=invoice)
            .values("invoice_line_id")
            .annotate(q=Sum("quantity"))
        }

        prepared = []
        total_return_amount = ZERO
        total_return_cost_iqd = ZERO
        for raw in lines:
            inv_line = inv_lines_map.get(str(raw["invoice_line_id"]))
            if inv_line is None:
                raise ValidationServiceError(code="INVALID_INVOICE_LINE", message="Invoice line not found on this invoice.")
            try:
                qty = validate_positive_decimal(raw["quantity"]).quantize(THREE_PLACES)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Return quantity must be positive Decimal.") from exc

            already = prev_returned.get(str(inv_line.id), ZERO_QTY)
            max_returnable = (inv_line.quantity - already).quantize(THREE_PLACES)
            if qty > max_returnable:
                raise ValidationServiceError(
                    code="RETURN_EXCEEDS_SOLD",
                    message=f"Return quantity ({qty}) exceeds returnable quantity ({max_returnable}).",
                )

            line_amount = (qty * inv_line.unit_price).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            line_cost_iqd = (qty * inv_line.unit_cost_iqd).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_return_amount += line_amount
            total_return_cost_iqd += line_cost_iqd
            prepared.append((inv_line, qty, line_amount, line_cost_iqd))

        if settlement_type == SalesReturn.SettlementType.AR_CREDIT and total_return_amount > invoice.remaining_amount:
            raise ValidationServiceError(
                code="CREDIT_EXCEEDS_REMAINING",
                message="AR credit settlement cannot exceed the remaining unpaid balance on this invoice.",
            )

        ret_num = _next_seq(model_cls=SalesReturn, company=company, field_name="return_number", prefix=f"RET-{return_date.year}-")
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.SALE_RETURN, doc_date=return_date
        )
        now = timezone.now()

        # 1. Return stock to original invoice warehouse
        ret_doc = InventoryDocument.objects.create(
            company=company,
            branch=invoice.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.SALE_RETURN,
            doc_date=return_date,
            warehouse=invoice.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=notes or f"مرتجع مبيعات {ret_num} من {invoice.invoice_number}",
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=ret_doc,
                    branch=invoice.branch,
                    warehouse=invoice.warehouse,
                    product=inv_line.product,
                    movement_type=StockMovement.MovementType.SALE_RETURN_IN,
                    movement_date=return_date,
                    quantity_in=qty,
                    quantity_out=ZERO_QTY,
                    unit_cost_iqd=inv_line.unit_cost_iqd,
                    total_cost_iqd=line_cost_iqd,
                    created_by=actor,
                )
                for inv_line, qty, _, line_cost_iqd in prepared
            ]
        )

        # 2. Generate balanced reversing JE for Revenue + COGS
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        acc_map = {a.system_code: a for a in Account.objects.for_company(company).filter(system_code__isnull=False)}

        je_lines = [
            {
                "account_id": str(acc_map["SALES"].id),
                "party_type": JournalLine.PartyType.CUSTOMER,
                "party_name": invoice.customer_name,
                "movement_type": JournalLine.MovementType.REVERSAL,
                "debit": str(total_return_amount),
                "credit": "0.00",
                "description": f"مرتجع مبيعات {ret_num} — {invoice.invoice_number}",
            }
        ]
        if settlement_type == SalesReturn.SettlementType.CASH:
            je_lines.append(
                {
                    "account_id": str(acc_map["CASH"].id),
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": "0.00",
                    "credit": str(total_return_amount),
                    "description": f"رد نقدي للمرتجع {ret_num}",
                }
            )
        else:
            je_lines.append(
                {
                    "account_id": str(acc_map["AR"].id),
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": invoice.customer_name,
                    "movement_type": JournalLine.MovementType.REVERSAL,
                    "debit": "0.00",
                    "credit": str(total_return_amount),
                    "description": f"خصم من ذمة العميل للمرتجع {ret_num}",
                }
            )

        cogs_je = None
        if invoice.currency == Currency.IQD and total_return_cost_iqd > ZERO:
            je_lines.append(
                {
                    "account_id": str(acc_map["INVENTORY"].id),
                    "movement_type": JournalLine.MovementType.REVERSAL,
                    "debit": str(total_return_cost_iqd),
                    "credit": "0.00",
                    "description": f"إرجاع مخزون للمرتجع {ret_num}",
                }
            )
            je_lines.append(
                {
                    "account_id": str(acc_map["COGS"].id),
                    "movement_type": JournalLine.MovementType.REVERSAL,
                    "debit": "0.00",
                    "credit": str(total_return_cost_iqd),
                    "description": f"عكس تكلفة للمرتجع {ret_num}",
                }
            )

        ret_je = JournalEntryService.create_system_entry(
            company=company,
            branch=invoice.branch,
            entry_date=return_date,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=notes or f"مرتجع مبيعات {ret_num} من الفاتورة {invoice.invoice_number}",
            source_module="SALES_RETURN",
            source_reference=ret_num,
            currency=invoice.currency,
            exchange_rate=invoice.exchange_rate,
            lines=je_lines,
            actor=actor,
            request=request,
        )

        if invoice.currency != Currency.IQD and total_return_cost_iqd > ZERO:
            cogs_je = JournalEntryService.create_system_entry(
                company=company,
                branch=invoice.branch,
                entry_date=return_date,
                entry_type=JournalEntry.EntryType.MANUAL,
                description=f"عكس تكلفة مرتجع {ret_num}",
                source_module="SALES_RETURN_COGS",
                source_reference=ret_num,
                lines=[
                    {"account_id": str(acc_map["INVENTORY"].id), "movement_type": JournalLine.MovementType.REVERSAL, "debit": str(total_return_cost_iqd), "credit": "0.00"},
                    {"account_id": str(acc_map["COGS"].id), "movement_type": JournalLine.MovementType.REVERSAL, "debit": "0.00", "credit": str(total_return_cost_iqd)},
                ],
                actor=actor,
                request=request,
            )

        ret_doc.journal_entry = ret_je
        ret_doc.save(update_fields=["journal_entry", "updated_at"])

        sales_ret = SalesReturn.objects.create(
            company=company,
            branch=invoice.branch,
            warehouse=invoice.warehouse,
            return_number=ret_num,
            return_date=return_date,
            invoice=invoice,
            settlement_type=settlement_type,
            total_amount=total_return_amount,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=ret_je,
            cogs_journal_entry=cogs_je,
            inventory_document=ret_doc,
            created_by=actor,
        )
        SalesReturnLine.objects.bulk_create(
            [
                SalesReturnLine(
                    company=company,
                    sales_return=sales_ret,
                    invoice_line=inv_line,
                    product=inv_line.product,
                    quantity=qty,
                    unit_price=inv_line.unit_price,
                    line_total=line_amount,
                    unit_cost_iqd=inv_line.unit_cost_iqd,
                    total_cost_iqd=line_cost_iqd,
                )
                for inv_line, qty, line_amount, line_cost_iqd in prepared
            ]
        )

        if settlement_type == SalesReturn.SettlementType.AR_CREDIT:
            invoice.remaining_amount = (invoice.remaining_amount - total_return_amount).quantize(TWO_PLACES)

        # Update invoice status (PARTIALLY_RETURNED vs RETURNED)
        total_sold_qty = sum((l.quantity for l in invoice.lines.all()), ZERO_QTY)
        total_ret_qty = (
            SalesReturnLine.objects.for_company(company)
            .filter(invoice_line__invoice=invoice)
            .aggregate(q=Sum("quantity"))["q"]
            or ZERO_QTY
        )
        invoice.status = (
            SalesInvoice.Status.RETURNED
            if total_ret_qty >= total_sold_qty
            else SalesInvoice.Status.PARTIALLY_RETURNED
        )
        invoice.save(update_fields=["status", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.SALE_RETURN_POSTED,
            actor=actor,
            company=company,
            branch=invoice.branch,
            target_type="SalesReturn",
            target_id=sales_ret.id,
            metadata={"return_number": ret_num, "invoice_number": invoice.invoice_number, "total": str(total_return_amount)},
            request=request,
        )
        return sales_ret


class QuotationService:
    @staticmethod
    def list_quotations(*, company: Company, membership: CompanyMembership, branch_ids: set | None = None):
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to view quotations.")
        qs = Quotation.objects.for_company(company).select_related("branch", "created_by", "converted_invoice").prefetch_related("lines__product")
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return qs.order_by("-quotation_date", "-created_at")

    @staticmethod
    @transaction.atomic
    def create_quotation(
        *,
        company: Company,
        membership: CompanyMembership,
        quotation_date: date,
        valid_until: date | None,
        customer_name: str,
        currency: str,
        exchange_rate=None,
        price_tier: str,
        discount_amount="0",
        notes: str = "",
        branch_id=None,
        lines: list[dict],
        actor,
        active_branch=None,
        request=None,
    ) -> Quotation:
        if not membership_has_permission(membership, "sales.manage"):
            raise PermissionDeniedError(message="Not allowed to create quotations.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one quotation line is required.")
        branch, _ = _resolve_branch_and_warehouse(
            company=company, membership=membership, branch_id=branch_id, fallback_branch=active_branch
        )
        rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)
        disc = to_decimal(discount_amount).quantize(TWO_PLACES)

        subtotal = ZERO
        prepared = []
        for idx, raw in enumerate(lines, start=1):
            prod = Product.objects.for_company(company).filter(id=raw["product_id"], is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message="Active product not found.")
            qty = validate_positive_decimal(raw["quantity"]).quantize(THREE_PLACES)
            unit_price = to_decimal(raw["unit_price"]).quantize(TWO_PLACES)
            line_disc = to_decimal(raw.get("line_discount", "0")).quantize(TWO_PLACES)
            line_total = (qty * unit_price - line_disc).quantize(TWO_PLACES)
            subtotal += line_total
            prepared.append(
                {"line_order": idx, "product": prod, "quantity": qty, "unit_price": unit_price, "line_discount": line_disc, "line_total": line_total}
            )
        total = (subtotal - disc).quantize(TWO_PLACES)
        if total <= ZERO:
            raise ValidationServiceError(code="INVALID_TOTAL", message="Quotation total must be positive.")

        q_num = _next_seq(model_cls=Quotation, company=company, field_name="quotation_number", prefix=f"QUO-{quotation_date.year}-")
        q = Quotation.objects.create(
            company=company,
            branch=branch,
            quotation_number=q_num,
            quotation_date=quotation_date,
            valid_until=valid_until,
            customer_name=(customer_name or "").strip() or "عميل",
            currency=currency,
            exchange_rate=rate,
            price_tier=price_tier,
            subtotal=subtotal,
            discount_amount=disc,
            total_amount=total,
            status=Quotation.Status.OPEN,
            notes=(notes or "").strip(),
            created_by=actor,
        )
        QuotationLine.objects.bulk_create([QuotationLine(company=company, quotation=q, **ld) for ld in prepared])
        AuditService.log(
            action=AuditLog.Action.QUOTATION_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="Quotation",
            target_id=q.id,
            metadata={"quotation_number": q.quotation_number, "total": str(q.total_amount)},
            request=request,
        )
        return q

    @staticmethod
    @transaction.atomic
    def convert_to_invoice(*, company: Company, membership: CompanyMembership, quotation_id, actor, request=None) -> SalesInvoice:
        if not membership_has_permission(membership, "sales.manage"):
            raise PermissionDeniedError(message="Not allowed to convert quotations.")
        qs = Quotation.objects.for_company(company).prefetch_related("lines__product")
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        q = qs.filter(id=quotation_id).first()
        if q is None:
            raise NotFoundServiceError(code="QUOTATION_NOT_FOUND", message="Quotation not found.")
        if q.status != Quotation.Status.OPEN:
            raise ValidationServiceError(code="QUOTATION_ALREADY_PROCESSED", message="Quotation is already converted or cancelled.")

        inv = SalesInvoiceService.create_invoice(
            company=company,
            membership=membership,
            invoice_date=timezone.localdate(),
            customer_name=q.customer_name,
            currency=q.currency,
            exchange_rate=str(q.exchange_rate),
            price_tier=q.price_tier,
            discount_amount=str(q.discount_amount),
            paid_amount="0.00",
            is_pos=False,
            auto_post=False,
            notes=f"محوّلة من عرض السعر {q.quotation_number}",
            branch_id=q.branch_id,
            quotation=q,
            lines=[
                {
                    "product_id": str(l.product_id),
                    "quantity": str(l.quantity),
                    "unit_price": str(l.unit_price),
                    "line_discount": str(l.line_discount),
                }
                for l in q.lines.all()
            ],
            actor=actor,
            active_branch=q.branch,
            request=request,
        )
        q.status = Quotation.Status.CONVERTED
        q.save(update_fields=["status", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.QUOTATION_CONVERTED,
            actor=actor,
            company=company,
            branch=q.branch,
            target_type="Quotation",
            target_id=q.id,
            metadata={"quotation_number": q.quotation_number, "invoice_number": inv.invoice_number},
            request=request,
        )
        return inv


class CustomerReceiptService:
    @staticmethod
    def list_receipts(*, company: Company, membership: CompanyMembership, branch_ids: set | None = None):
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to view customer receipts.")
        qs = CustomerReceipt.objects.for_company(company).select_related("branch", "invoice", "journal_entry", "created_by")
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return qs.order_by("-receipt_date", "-created_at")

    @staticmethod
    @transaction.atomic
    def create_receipt(
        *,
        company: Company,
        membership: CompanyMembership,
        receipt_date: date,
        amount,
        invoice_id=None,
        customer_name: str = "",
        currency: str = Currency.IQD,
        exchange_rate=None,
        notes: str = "",
        reference_key: str = "",
        branch_id=None,
        actor,
        active_branch=None,
        request=None,
    ) -> CustomerReceipt:
        if not membership_has_permission(membership, "sales.receipt"):
            raise PermissionDeniedError(message="Not allowed to record customer receipts.")
        try:
            dec_amount = validate_positive_decimal(amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Receipt amount must be positive Decimal.") from exc

        invoice = None
        if invoice_id:
            invoice = SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=invoice_id)
            if invoice.status not in (SalesInvoice.Status.POSTED, SalesInvoice.Status.PARTIALLY_RETURNED):
                raise ValidationServiceError(code="INVALID_INVOICE", message="Receipts can only be applied to posted invoices.")
            if dec_amount > invoice.remaining_amount:
                raise ValidationServiceError(
                    code="RECEIPT_EXCEEDS_REMAINING",
                    message=f"Receipt amount ({dec_amount}) exceeds remaining invoice balance ({invoice.remaining_amount}).",
                )
            branch = invoice.branch
            currency = invoice.currency
            rate = invoice.exchange_rate
            customer_name = invoice.customer_name
        else:
            branch, _ = _resolve_branch_and_warehouse(
                company=company, membership=membership, branch_id=branch_id, fallback_branch=active_branch
            )
            rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)
            customer_name = (customer_name or "").strip()
            if not customer_name:
                raise ValidationServiceError(code="CUSTOMER_REQUIRED", message="Customer name is required.")

        amount_iqd = (dec_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        rcv_num = _next_seq(model_cls=CustomerReceipt, company=company, field_name="receipt_number", prefix=f"RCV-{receipt_date.year}-")

        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        acc_map = {a.system_code: a for a in Account.objects.for_company(company).filter(system_code__isnull=False)}
        je = JournalEntryService.create_system_entry(
            company=company,
            branch=branch,
            entry_date=receipt_date,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=notes or f"سند قبض {rcv_num} — {customer_name}",
            source_module="CUSTOMER_RECEIPT",
            source_reference=rcv_num,
            currency=currency,
            exchange_rate=rate,
            lines=[
                {
                    "account_id": str(acc_map["CASH"].id),
                    "movement_type": JournalLine.MovementType.RECEIPT,
                    "debit": str(dec_amount),
                    "credit": "0.00",
                    "description": f"قبض نقدي — {rcv_num}",
                },
                {
                    "account_id": str(acc_map["AR"].id),
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": customer_name,
                    "movement_type": JournalLine.MovementType.RECEIPT,
                    "debit": "0.00",
                    "credit": str(dec_amount),
                    "description": f"تسديد ذمة — {rcv_num}",
                },
            ],
            actor=actor,
            request=request,
        )

        receipt = CustomerReceipt.objects.create(
            company=company,
            branch=branch,
            receipt_number=rcv_num,
            receipt_date=receipt_date,
            invoice=invoice,
            customer_name=customer_name,
            currency=currency,
            exchange_rate=rate,
            amount=dec_amount,
            amount_iqd=amount_iqd,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=je,
            created_by=actor,
        )

        if invoice:
            invoice.paid_amount = (invoice.paid_amount + dec_amount).quantize(TWO_PLACES)
            invoice.remaining_amount = (invoice.remaining_amount - dec_amount).quantize(TWO_PLACES)
            invoice.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.CUSTOMER_RECEIPT_POSTED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="CustomerReceipt",
            target_id=receipt.id,
            metadata={"receipt_number": rcv_num, "amount": str(dec_amount), "invoice": invoice.invoice_number if invoice else None},
            request=request,
        )
        return receipt
