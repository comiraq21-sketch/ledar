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
    ProductService,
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
    def _preview_next_invoice_number(*, company: Company, on_date: date | None = None) -> str:
        d = on_date or timezone.localdate()
        prefix = f"INV-{d.year}-"
        last = (
            SalesInvoice.objects.for_company(company)
            .filter(invoice_number__startswith=prefix)
            .order_by("-invoice_number")
            .values_list("invoice_number", flat=True)
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.split("-")[-1]) + 1
            except (ValueError, IndexError):
                seq = SalesInvoice.objects.for_company(company).filter(invoice_number__startswith=prefix).count() + 1
        return f"{prefix}{seq:04d}"

    @staticmethod
    def get_sellable_catalog(
        *,
        company: Company,
        membership: CompanyMembership,
        active_branch=None,
        branch_id=None,
        warehouse_id=None,
        search: str | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to access sales catalog.")

        branch, wh = _resolve_branch_and_warehouse(
            company=company,
            membership=membership,
            branch_id=branch_id,
            warehouse_id=warehouse_id,
            fallback_branch=active_branch,
        )
        qs = Product.objects.for_company(company).filter(is_active=True).select_related("category", "base_unit", "secondary_unit").prefetch_related("packings")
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
        from apps.treasury.services import CashBankService, TreasurySetupService

        contacts_list = []
        for c in Contact.objects.for_company(company).filter(contact_type=Contact.ContactType.CUSTOMER).order_by("name"):
            bal_iqd, _ = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
            contacts_list.append(
                {
                    "id": str(c.id),
                    "code": c.code,
                    "name": c.name,
                    "phone": c.phone,
                    "address": c.address,
                    "is_active": c.is_active,
                    "credit_limit_iqd": str(c.credit_limit_iqd) if c.credit_limit_iqd is not None else None,
                    "balance_iqd": str(bal_iqd),
                }
            )

        # Warehouses allowed in selected branch
        allowed_whs = list(
            WarehouseService.allowed_warehouses_qs(company=company, membership=membership).filter(branch=branch)
        )
        if not any(w.id == wh.id for w in allowed_whs):
            allowed_whs.insert(0, wh)

        # Cash & Bank accounts allowed for payment card
        TreasurySetupService.ensure_defaults(company=company)
        cash_accounts = [
            {
                "id": str(ca.id),
                "code": ca.code,
                "name": ca.name,
                "kind": ca.kind,
                "currency": ca.currency,
                "branch_id": str(ca.branch_id),
                "is_default": ca.is_default,
            }
            for ca in CashBankService.allowed_accounts_qs(company=company, membership=membership).order_by(
                "-is_default", "kind", "name"
            )
        ]

        # Postable accounts for Extra Charges lines
        ChartOfAccountsService.ensure_default_chart(company=company)
        charge_accounts = [
            {"id": str(a.id), "code": a.code, "name": a.name, "account_type": a.account_type}
            for a in Account.objects.for_company(company)
            .filter(is_postable=True, is_active=True, account_type__in=[Account.AccountType.REVENUE, Account.AccountType.EXPENSE, Account.AccountType.LIABILITY])
            .order_by("code")
        ]

        # Active company users as Sales Reps
        sales_reps = [
            {"id": str(m.user_id), "name": m.user.full_name, "role": m.role}
            for m in CompanyMembership.objects.for_company(company)
            .filter(is_active=True)
            .select_related("user")
            .order_by("user__full_name")
        ]

        is_approver = membership.role in (CompanyMembership.Role.OWNER, CompanyMembership.Role.MANAGER)
        return {
            "next_invoice_number": SalesCatalogService._preview_next_invoice_number(company=company),
            "branch": {"id": str(branch.id), "name": branch.name},
            "warehouse": {"id": str(wh.id), "name": wh.name, "code": wh.code},
            "warehouses": [{"id": str(w.id), "code": w.code, "name": w.name, "branch_id": str(w.branch_id)} for w in allowed_whs],
            "latest_usd_rate": str(latest_rate.rate) if latest_rate else "1310.000000",
            "latest_usd_rate_date": latest_rate.effective_date.isoformat() if latest_rate else timezone.localdate().isoformat(),
            "cash_accounts": cash_accounts,
            "charge_accounts": charge_accounts,
            "sales_reps": sales_reps,
            "max_discount_percent": 100 if is_approver else 10,
            "can_approve_discount": is_approver,
            "can_override_credit_limit": is_approver,
            "customers": contacts_list,
            "products": [
                {
                    "id": str(p.id),
                    "code": p.code,
                    "name": p.name,
                    "barcode": p.barcode,
                    "category_name": p.category.name if p.category else None,
                    "unit_name": p.base_unit.name,
                    "base_unit_id": str(p.base_unit_id),
                    "secondary_unit_id": str(p.secondary_unit_id) if p.secondary_unit_id else None,
                    "secondary_unit_name": p.secondary_unit.name if p.secondary_unit else None,
                    "conversion_factor": str(p.conversion_factor) if p.conversion_factor is not None else None,
                    "retail_price_iqd": str(p.retail_price_iqd),
                    "wholesale_price_iqd": str(p.wholesale_price_iqd),
                    "secondary_retail_price_iqd": str(p.secondary_retail_price_iqd) if p.secondary_retail_price_iqd is not None else None,
                    "packings": ProductService.serialize_packings(p),
                    "retail_price_usd": str(p.retail_price_usd) if p.retail_price_usd is not None else None,
                    "wholesale_price_usd": str(p.wholesale_price_usd) if p.wholesale_price_usd is not None else None,
                    "available_quantity": str(qty_map.get(p.id, ZERO_QTY).quantize(THREE_PLACES)),
                    "image_url": p.image_url,
                }
                for p in products
            ],
        }

    @staticmethod
    def get_customer_last_prices(*, company: Company, membership: CompanyMembership, customer_name: str) -> dict:
        if not membership_has_permission(membership, "sales.view"):
            raise PermissionDeniedError(message="Not allowed to access sales prices.")
        clean = (customer_name or "").strip()
        if not clean:
            return {}
        lines = (
            SalesInvoiceLine.objects.for_company(company)
            .filter(
                invoice__customer_name__iexact=clean,
                invoice__status__in=[
                    SalesInvoice.Status.POSTED,
                    SalesInvoice.Status.PARTIALLY_RETURNED,
                    SalesInvoice.Status.RETURNED,
                ],
            )
            .select_related("invoice")
            .order_by("-invoice__invoice_date", "-invoice__created_at")[:200]
        )
        out: dict[str, dict] = {}
        for ln in lines:
            pid = str(ln.product_id)
            if pid not in out:
                out[pid] = {
                    "unit_price": str(ln.unit_price),
                    "currency": ln.invoice.currency,
                    "invoice_number": ln.invoice.invoice_number,
                    "invoice_date": ln.invoice.invoice_date.isoformat(),
                }
        return out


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
        extra_charges: list[dict] | None = None,
        paid_amount="0",
        due_date: date | None = None,
        payment_mode: str = "CASH",
        cash_account_id=None,
        is_pos: bool = False,
        auto_post: bool = False,
        notes: str = "",
        internal_notes: str = "",
        sales_rep_name: str = "",
        commission_type: str = "PERCENT",
        commission_value="0",
        delivery_mode: str = "PICKUP",
        delivery_address: str = "",
        delivery_phone: str = "",
        save_delivery_to_customer: bool = False,
        override_credit_limit: bool = False,
        approve_discount: bool = False,
        attachments: list[dict] | None = None,
        reference_key: str = "",
        branch_id=None,
        warehouse_id=None,
        quotation: Quotation | None = None,
        quotation_id=None,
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

        # Idempotency guard against accidental double-click submission
        clean_ref = (reference_key or "").strip()[:100]
        if clean_ref:
            dup = SalesInvoice.objects.for_company(company).filter(reference_key=clean_ref).first()
            if dup is not None:
                return SalesInvoiceService.get_invoice(company=company, membership=membership, invoice_id=dup.id)

        # Resolve quotation if passed by ID
        if quotation is None and quotation_id:
            quotation = Quotation.objects.for_company(company).filter(id=quotation_id).first()
            if quotation is None:
                raise NotFoundServiceError(code="QUOTATION_NOT_FOUND", message="عرض السعر غير موجود.")
            if quotation.status != Quotation.Status.OPEN:
                raise ValidationServiceError(
                    code="QUOTATION_ALREADY_CONVERTED",
                    message="عرض السعر هذا محوّل مسبقاً أو ملغي ولا يمكن تحويله مرة ثانية.",
                )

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
            comm_val = to_decimal(commission_value or "0").quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Discount and paid amounts must be Decimal.") from exc

        if inv_discount < ZERO or paid < ZERO or comm_val < ZERO:
            raise ValidationServiceError(code="NEGATIVE_AMOUNT", message="Amounts cannot be negative.")

        if due_date and due_date < invoice_date:
            raise ValidationServiceError(
                code="INVALID_DUE_DATE",
                message="تاريخ الاستحقاق يجب أن يكون في نفس تاريخ الفاتورة أو بعده.",
            )

        # Validate & prepare extra charges (from '+ مصاريف إضافية' button)
        prepared_charges = []
        extra_charges_total = ZERO
        for ch in (extra_charges or []):
            desc = (ch.get("description") or "").strip()
            try:
                ch_amt = validate_positive_decimal(ch.get("amount")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(code="INVALID_EXTRA_CHARGE", message="مبلغ المصروف الإضافي يجب أن يكون أكبر من صفر.") from exc
            acc_obj = None
            if ch.get("account_id"):
                acc_obj = Account.objects.for_company(company).filter(id=ch["account_id"], is_postable=True, is_active=True).first()
                if acc_obj is None:
                    raise ValidationServiceError(code="INVALID_CHARGE_ACCOUNT", message="حساب المصروف الإضافي غير صالح.")
            extra_charges_total += ch_amt
            prepared_charges.append(
                {
                    "description": desc or "مصاريف إضافية",
                    "amount": str(ch_amt),
                    "account_id": str(acc_obj.id) if acc_obj else None,
                    "account_code": acc_obj.code if acc_obj else None,
                    "account_name": acc_obj.name if acc_obj else None,
                }
            )

        # Resolve optional Cash/Bank account
        cash_acc_obj = None
        if cash_account_id:
            from apps.treasury.services import CashBankService
            cash_acc_obj = CashBankService.allowed_accounts_qs(company=company, membership=membership).filter(id=cash_account_id).first()
            if cash_acc_obj is None:
                raise ValidationServiceError(code="INVALID_CASH_ACCOUNT", message="الصندوق أو البنك المختار غير متاح.")

        prepared_lines = []
        subtotal = ZERO
        gross_before_line_disc = ZERO
        total_line_disc = ZERO
        for idx, raw in enumerate(lines, start=1):
            prod = Product.objects.for_company(company).select_related("base_unit", "secondary_unit").filter(id=raw["product_id"], is_active=True).first()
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

            # Resolve Packing / UOM & conversion factor strictly from product's configured packings/units
            from apps.inventory.models import ProductPacking
            from apps.inventory.services import ProductService as _InvProdSvc

            raw_packing_id = str(raw.get("packing_id") or "").strip()
            raw_uom_id = str(raw.get("uom_id") or "").strip()
            uom_obj = prod.base_unit
            uom_label = prod.base_unit.name if prod.base_unit else ""
            conv_factor = Decimal("1.0000")
            if raw_packing_id and not raw_packing_id.startswith("legacy-"):
                pk = ProductPacking.objects.for_company(company).filter(id=raw_packing_id, product=prod, is_active=True).first()
                if pk is None:
                    raise ValidationServiceError(code="INVALID_PACKING", message="تعبئة الكارتون المختارة غير صالحة لهذا المنتج.")
                uom_obj = prod.secondary_unit or prod.base_unit
                conv_factor = pk.conversion_factor
                uom_label = f"{pk.unit_name or 'كارتون'} {_InvProdSvc._format_factor(pk.conversion_factor)}"
            elif (raw_packing_id.startswith("legacy-") or (raw_uom_id and prod.secondary_unit_id and str(prod.secondary_unit_id) == raw_uom_id)):
                if not prod.conversion_factor or prod.conversion_factor <= ZERO:
                    raise ValidationServiceError(code="INVALID_CONVERSION", message="معامل التحويل للوحدة الفرعية غير صالح.")
                uom_obj = prod.secondary_unit or prod.base_unit
                conv_factor = prod.conversion_factor
                uom_label = f"كارتون {_InvProdSvc._format_factor(prod.conversion_factor)}"
            base_qty = (qty * conv_factor).quantize(THREE_PLACES, rounding=ROUND_HALF_UP)

            gross_line = (qty * unit_price).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            line_total = (gross_line - line_disc).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if line_total < ZERO:
                raise ValidationServiceError(code="NEGATIVE_LINE_TOTAL", message="Line discount exceeds line subtotal.")
            gross_before_line_disc += gross_line
            total_line_disc += line_disc
            subtotal += line_total
            prepared_lines.append(
                {
                    "line_order": idx,
                    "product": prod,
                    "uom": uom_obj,
                    "uom_name": uom_label,
                    "conversion_factor": conv_factor,
                    "base_quantity": base_qty,
                    "quantity": qty,
                    "unit_price": unit_price,
                    "line_discount": line_disc,
                    "line_total": line_total,
                }
            )

        net_sales = (subtotal - inv_discount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        total_amount = (net_sales + extra_charges_total).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if total_amount <= ZERO:
            raise ValidationServiceError(code="INVALID_TOTAL", message="Invoice total must be greater than zero.")

        # Discount approval enforcement (> 10% total discount requires OWNER/MANAGER)
        total_all_disc = total_line_disc + inv_discount
        disc_pct = (total_all_disc * Decimal("100") / gross_before_line_disc) if gross_before_line_disc > ZERO else ZERO
        is_approver = membership.role in (CompanyMembership.Role.OWNER, CompanyMembership.Role.MANAGER)
        discount_approval_status = "NOT_REQUIRED"
        discount_approved_by = None
        if disc_pct > Decimal("10.00"):
            if is_approver or approve_discount:
                if not is_approver:
                    raise PermissionDeniedError(
                        code="DISCOUNT_APPROVAL_REQUIRED",
                        message="تجاوز الخصم النسبة المسموحة (10%) ويتطلب موافقة مالك أو مدير قبل الترحيل.",
                    )
                discount_approval_status = "APPROVED"
                discount_approved_by = actor
            else:
                discount_approval_status = "PENDING"
                if auto_post:
                    raise PermissionDeniedError(
                        code="DISCOUNT_APPROVAL_REQUIRED",
                        message="تجاوز الخصم النسبة المسموحة (10%) ويتطلب موافقة مخوّل قبل الترحيل. يمكنك حفظها كمسودة للمراجعة.",
                    )

        if is_pos:
            paid = total_amount
            payment_mode = "CASH"
            auto_post = True

        if paid > total_amount:
            raise ValidationServiceError(code="PAID_EXCEEDS_TOTAL", message="Paid amount cannot exceed invoice total.")

        remaining = (total_amount - paid).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        clean_customer = (customer_name or "").strip() or "عميل نقدي"

        # Compute sales rep commission
        if (sales_rep_name or "").strip() and comm_val > ZERO:
            if commission_type == "AMOUNT":
                commission_amount = comm_val
            else:
                commission_amount = (net_sales * comm_val / Decimal("100")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        else:
            commission_amount = ZERO

        # Phase 06: Server-side enforcement of Customer Credit Limit & Active status on credit sales
        from apps.contacts.models import Contact
        from apps.contacts.services import ContactLedgerService

        cust_contact = (
            Contact.objects.for_company(company)
            .filter(contact_type=Contact.ContactType.CUSTOMER, name__iexact=clean_customer)
            .first()
        )
        if remaining > ZERO and cust_contact is not None:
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
                    if not (override_credit_limit and is_approver):
                        raise ValidationServiceError(
                            code="CREDIT_LIMIT_EXCEEDED",
                            message=(
                                f"Credit sale ({new_credit_iqd} IQD) exceeds customer credit limit "
                                f"({cust_contact.credit_limit_iqd} IQD). Current balance: {cur_bal_iqd} IQD."
                            ),
                        )

        # Optional: persist updated delivery address/phone back to customer profile if user opted in
        if save_delivery_to_customer and delivery_mode == "DELIVERY" and cust_contact is not None:
            upd_fields = []
            if delivery_address.strip():
                cust_contact.address = delivery_address.strip()[:300]
                upd_fields.append("address")
            if delivery_phone.strip() and not cust_contact.phone:
                cust_contact.phone = delivery_phone.strip()[:60]
                upd_fields.append("phone")
            if upd_fields:
                upd_fields.append("updated_at")
                cust_contact.save(update_fields=upd_fields)

        # Sanitize attachments list (max 5 small attachments)
        clean_attachments = []
        for att in (attachments or [])[:5]:
            if isinstance(att, dict) and att.get("name"):
                clean_attachments.append(
                    {
                        "name": str(att.get("name"))[:120],
                        "type": str(att.get("type", ""))[:80],
                        "size": int(att.get("size", 0) or 0),
                        "data_url": str(att.get("data_url", ""))[:350000],
                    }
                )

        prefix = f"{'POS' if is_pos else 'INV'}-{invoice_date.year}-"
        inv_number = _next_seq(model_cls=SalesInvoice, company=company, field_name="invoice_number", prefix=prefix)

        invoice = SalesInvoice.objects.create(
            company=company,
            branch=branch,
            warehouse=wh,
            invoice_number=inv_number,
            invoice_date=invoice_date,
            due_date=due_date if remaining > ZERO else None,
            customer_name=clean_customer,
            currency=currency,
            exchange_rate=rate,
            price_tier=price_tier,
            payment_mode=payment_mode,
            cash_account=cash_acc_obj,
            is_pos=is_pos,
            subtotal=subtotal,
            discount_amount=inv_discount,
            extra_charges_total=extra_charges_total,
            extra_charges_json=prepared_charges,
            total_amount=total_amount,
            paid_amount=paid,
            remaining_amount=remaining,
            sales_rep_name=(sales_rep_name or "").strip()[:150],
            commission_type=commission_type,
            commission_value=comm_val,
            commission_amount=commission_amount,
            delivery_mode=delivery_mode,
            delivery_address=(delivery_address or "").strip()[:300] if delivery_mode == "DELIVERY" else "",
            delivery_phone=(delivery_phone or "").strip()[:60] if delivery_mode == "DELIVERY" else "",
            discount_approval_status=discount_approval_status,
            discount_approved_by=discount_approved_by,
            status=SalesInvoice.Status.DRAFT,
            notes=(notes or "").strip(),
            internal_notes=(internal_notes or "").strip()[:500],
            attachments_json=clean_attachments,
            reference_key=clean_ref,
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
            req_base = line.effective_base_qty
            avail = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=invoice.warehouse_id, product_id=line.product_id
            )
            if req_base > avail:
                raise ValidationServiceError(
                    code="INSUFFICIENT_STOCK",
                    message=f"الرصيد غير كافٍ للصنف {line.product.code} في {invoice.warehouse.name}: المتاح {avail}، المطلوب {req_base}.",
                )
            unit_cost = avg_costs.get(line.product_id, ZERO)
            line.unit_cost_iqd = unit_cost
            line.total_cost_iqd = (req_base * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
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
                    quantity_out=line.effective_base_qty,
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
            cash_gl_id = (
                str(invoice.cash_account.gl_account_id)
                if getattr(invoice, "cash_account_id", None) and invoice.cash_account
                else str(acc_map["CASH"].id)
            )
            rev_lines.append(
                {
                    "account_id": cash_gl_id,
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
        extra_charges_list = invoice.extra_charges_json or []
        extra_total = invoice.extra_charges_total or ZERO
        product_sales_credit = (invoice.total_amount - extra_total).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if product_sales_credit > ZERO:
            rev_lines.append(
                {
                    "account_id": str(acc_map["SALES"].id),
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": invoice.customer_name,
                    "movement_type": JournalLine.MovementType.SALE,
                    "debit": "0.00",
                    "credit": str(product_sales_credit),
                    "description": f"قيمة المبيعات — {invoice.invoice_number}",
                }
            )
        for ch in extra_charges_list:
            ch_amt = to_decimal(ch.get("amount", "0")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if ch_amt <= ZERO:
                continue
            ch_acc_id = str(ch.get("account_id") or acc_map["SALES"].id)
            rev_lines.append(
                {
                    "account_id": ch_acc_id,
                    "party_type": JournalLine.PartyType.CUSTOMER,
                    "party_name": invoice.customer_name,
                    "movement_type": JournalLine.MovementType.SALE,
                    "debit": "0.00",
                    "credit": str(ch_amt),
                    "description": f"مصاريف إضافية ({ch.get('description', '')}) — {invoice.invoice_number}"[:300],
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

        # Auto-generate a numbered CustomerReceipt for the initial payment recorded on the invoice
        # (linked to rev_je so there is NO duplicate GL entry, providing a complete paper trail).
        if invoice.paid_amount > ZERO and not CustomerReceipt.objects.for_company(company).filter(invoice=invoice).exists():
            rate = invoice.exchange_rate if invoice.currency == Currency.USD else Decimal("1")
            paid_iqd = (invoice.paid_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            rcv_num = _next_seq(
                model_cls=CustomerReceipt,
                company=company,
                field_name="receipt_number",
                prefix=f"RCV-{invoice.invoice_date.year}-",
            )
            CustomerReceipt.objects.create(
                company=company,
                branch=invoice.branch,
                receipt_number=rcv_num,
                receipt_date=invoice.invoice_date,
                invoice=invoice,
                customer_name=invoice.customer_name,
                currency=invoice.currency,
                exchange_rate=invoice.exchange_rate,
                amount=invoice.paid_amount,
                amount_iqd=paid_iqd,
                notes=f"سند قبض تلقائي للدفعة النقدية — {invoice.invoice_number}",
                reference_key=f"INV-PAY-{invoice.invoice_number}",
                journal_entry=rev_je,
                created_by=actor,
            )

        # Mark linked quotation as CONVERTED only upon posting so it can never be converted twice
        if invoice.quotation_id and invoice.quotation and invoice.quotation.status == Quotation.Status.OPEN:
            invoice.quotation.status = Quotation.Status.CONVERTED
            invoice.quotation.save(update_fields=["status", "updated_at"])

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
                    quantity_in=line.effective_base_qty,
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
                    quantity_in=(qty * (inv_line.conversion_factor or Decimal("1.0000"))).quantize(THREE_PLACES, rounding=ROUND_HALF_UP),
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
