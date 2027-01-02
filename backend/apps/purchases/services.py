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
from apps.inventory.models import InventoryDocument, Product, ProductPacking, StockMovement, Warehouse
from apps.inventory.services import (
    InventoryAnalyticsService,
    InventoryMovementService,
    ProductService,
    WarehouseService,
)
from apps.purchases.models import (
    PurchaseInvoice,
    PurchaseInvoiceLine,
    PurchaseReturn,
    PurchaseReturnLine,
    SupplierPayment,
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
            raise PermissionDeniedError(message="Not allowed to purchase for another branch.")
        branch = membership.assigned_branch
        if not branch or not branch.is_active:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Assigned branch is inactive.")
    else:
        allowed_branch_ids = set(membership.allowed_branches.values_list("id", flat=True))
        target_bid = branch_id or (fallback_branch.id if fallback_branch else None)
        branch = Branch.objects.for_company(company).filter(id=target_bid, is_active=True).first()
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Valid active branch is required.")
        if allowed_branch_ids and branch.id not in allowed_branch_ids:
            raise PermissionDeniedError(message="Not allowed to purchase for this branch.")

    allowed_wh_ids = set(membership.allowed_warehouses.values_list("id", flat=True))
    if warehouse_id:
        wh = Warehouse.objects.for_company(company).filter(id=warehouse_id, branch=branch, is_active=True).first()
        if wh is None:
            raise PermissionDeniedError(message="Warehouse does not belong to the selected branch.")
        if allowed_wh_ids and wh.id not in allowed_wh_ids:
            raise PermissionDeniedError(message="Not allowed to purchase into this warehouse.")
    else:
        wh = WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=branch)
        if allowed_wh_ids and wh.id not in allowed_wh_ids:
            fallback_wh = Warehouse.objects.for_company(company).filter(id__in=allowed_wh_ids, branch=branch, is_active=True).first()
            if fallback_wh:
                wh = fallback_wh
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
        model_cls.objects.select_for_update(of=("self",))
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


class PurchaseCatalogService:
    @staticmethod
    def _preview_next_invoice_number(*, company: Company) -> str:
        year = timezone.localdate().year
        prefix = f"PINV-{year}-"
        last = (
            PurchaseInvoice.objects.for_company(company)
            .filter(invoice_number__startswith=prefix)
            .order_by("-invoice_number")
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.invoice_number.split("-")[-1]) + 1
            except ValueError:
                seq = PurchaseInvoice.objects.for_company(company).filter(invoice_number__startswith=prefix).count() + 1
        return f"{prefix}{seq:04d}"

    @staticmethod
    def get_catalog(
        *,
        company: Company,
        membership: CompanyMembership,
        active_branch=None,
        branch_id=None,
        warehouse_id=None,
        search: str | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to access purchases catalog.")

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
        avg_costs = InventoryAnalyticsService.compute_weighted_average_costs(company=company)
        last_costs = InventoryAnalyticsService.compute_last_purchase_costs(company=company)
        latest_rate = ExchangeRateService.get_latest_rate(company=company)

        inv_suppliers = list(
            PurchaseInvoice.objects.for_company(company)
            .exclude(supplier_name="")
            .values_list("supplier_name", flat=True)
            .distinct()
        )
        pay_suppliers = list(
            SupplierPayment.objects.for_company(company)
            .exclude(supplier_name="")
            .values_list("supplier_name", flat=True)
            .distinct()
        )
        suppliers = sorted(set(inv_suppliers + pay_suppliers))
        from apps.contacts.models import Contact
        from apps.contacts.services import ContactLedgerService
        from apps.treasury.services import CashBankService, TreasurySetupService

        supplier_contacts = []
        for c in Contact.objects.for_company(company).filter(contact_type=Contact.ContactType.SUPPLIER).order_by("name"):
            bal_iqd, _ = ContactLedgerService.get_contact_balance(company=company, membership=membership, contact=c)
            if c.name not in suppliers:
                suppliers.append(c.name)
            supplier_contacts.append(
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
        suppliers = sorted(set(suppliers))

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

        # Postable accounts for Extra Purchase Charges lines (Expenses, Inventory/Cost, Assets)
        ChartOfAccountsService.ensure_default_chart(company=company)
        charge_accounts = [
            {"id": str(a.id), "code": a.code, "name": a.name, "account_type": a.account_type}
            for a in Account.objects.for_company(company)
            .filter(
                is_postable=True,
                is_active=True,
                account_type__in=[Account.AccountType.EXPENSE, Account.AccountType.ASSET],
            )
            .order_by("code")
        ]

        is_admin_role = membership.role in (CompanyMembership.Role.OWNER, CompanyMembership.Role.MANAGER)
        can_edit_price = is_admin_role or membership_has_permission(membership, "purchases.edit")
        can_apply_discount = can_edit_price
        can_credit_purchase = is_admin_role or membership_has_permission(membership, "purchases.payment")

        return {
            "next_invoice_number": PurchaseCatalogService._preview_next_invoice_number(company=company),
            "branch": {"id": str(branch.id), "name": branch.name},
            "warehouse": {"id": str(wh.id), "name": wh.name, "code": wh.code},
            "warehouses": [
                {"id": str(w.id), "code": w.code, "name": w.name, "branch_id": str(w.branch_id)}
                for w in allowed_whs
            ],
            "latest_usd_rate": str(latest_rate.rate) if latest_rate else "1310.000000",
            "latest_usd_rate_date": latest_rate.effective_date.isoformat() if latest_rate else timezone.localdate().isoformat(),
            "cash_accounts": cash_accounts,
            "charge_accounts": charge_accounts,
            "can_edit_price": can_edit_price,
            "can_apply_discount": can_apply_discount,
            "can_credit_purchase": can_credit_purchase,
            "suppliers": suppliers,
            "supplier_contacts": supplier_contacts,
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
                    "available_quantity": str(qty_map.get(p.id, ZERO_QTY).quantize(THREE_PLACES)),
                    "average_cost_iqd": str(avg_costs.get(p.id, ZERO)),
                    "last_purchase_cost_iqd": str(last_costs.get(p.id, avg_costs.get(p.id, ZERO))),
                    "secondary_purchase_price_iqd": str(p.secondary_purchase_price_iqd) if p.secondary_purchase_price_iqd is not None else None,
                    "packings": ProductService.serialize_packings(p),
                    "image_url": p.image_url,
                }
                for p in products
            ],
        }

    @staticmethod
    def get_supplier_last_prices(*, company: Company, membership: CompanyMembership, supplier_name: str) -> dict:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to access purchase prices.")
        clean = (supplier_name or "").strip()
        if not clean:
            return {}
        lines = (
            PurchaseInvoiceLine.objects.for_company(company)
            .filter(
                invoice__supplier_name__iexact=clean,
                invoice__status__in=[
                    PurchaseInvoice.Status.POSTED,
                    PurchaseInvoice.Status.PARTIALLY_RETURNED,
                    PurchaseInvoice.Status.RETURNED,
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
                    "unit_cost": str(ln.unit_cost),
                    "currency": ln.invoice.currency,
                    "invoice_number": ln.invoice.invoice_number,
                    "invoice_date": ln.invoice.invoice_date.isoformat(),
                }
        return out


class PurchaseInvoiceService:
    @staticmethod
    def _base_qs(*, company: Company, membership: CompanyMembership):
        qs = (
            PurchaseInvoice.objects.for_company(company)
            .select_related(
                "branch",
                "warehouse",
                "cash_account",
                "journal_entry",
                "inventory_document",
                "created_by",
                "posted_by",
            )
            .prefetch_related("lines__product__base_unit")
        )
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return qs

    @staticmethod
    def _serialize_summary(inv: PurchaseInvoice) -> dict:
        return {
            "id": str(inv.id),
            "invoice_number": inv.invoice_number,
            "supplier_invoice_number": inv.supplier_invoice_number,
            "invoice_date": inv.invoice_date.isoformat(),
            "due_date": inv.due_date.isoformat() if inv.due_date else None,
            "branch_id": str(inv.branch_id),
            "branch_name": inv.branch.name,
            "warehouse_id": str(inv.warehouse_id),
            "warehouse_name": inv.warehouse.name,
            "supplier_name": inv.supplier_name,
            "currency": inv.currency,
            "exchange_rate": str(inv.exchange_rate),
            "payment_mode": inv.payment_mode,
            "cash_account_id": str(inv.cash_account_id) if inv.cash_account_id else None,
            "cash_account_name": inv.cash_account.name if inv.cash_account_id and inv.cash_account else None,
            "subtotal": str(inv.subtotal),
            "discount_amount": str(inv.discount_amount),
            "extra_charges_total": str(inv.extra_charges_total),
            "extra_charges_json": inv.extra_charges_json or [],
            "total_amount": str(inv.total_amount),
            "paid_amount": str(inv.paid_amount),
            "remaining_amount": str(inv.remaining_amount),
            "status": inv.status,
            "notes": inv.notes,
            "internal_notes": inv.internal_notes,
            "attachments_json": inv.attachments_json or [],
            "journal_entry_id": str(inv.journal_entry_id) if inv.journal_entry_id else None,
            "journal_entry_number": inv.journal_entry.entry_number if inv.journal_entry else None,
            "inventory_document_number": inv.inventory_document.document_number if inv.inventory_document else None,
            "created_by_name": inv.created_by.full_name,
            "posted_by_name": inv.posted_by.full_name if inv.posted_by else None,
            "posted_at": inv.posted_at.isoformat() if inv.posted_at else None,
            "lines_count": inv.lines.count(),
        }

    @staticmethod
    def list_invoices(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id=None,
        branch_ids: set | None = None,
        status: str | None = None,
        search: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to view purchase invoices.")

        qs = PurchaseInvoiceService._base_qs(company=company, membership=membership)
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
            qs = qs.filter(
                Q(invoice_number__icontains=term)
                | Q(supplier_invoice_number__icontains=term)
                | Q(supplier_name__icontains=term)
                | Q(notes__icontains=term)
            )

        invoices = list(qs.order_by("-invoice_date", "-created_at"))
        inv_ids = [inv.id for inv in invoices]
        ret_by_inv: dict = {}
        if inv_ids:
            for r in (
                PurchaseReturn.objects.for_company(company)
                .filter(invoice_id__in=inv_ids)
                .values("invoice_id")
                .annotate(s=Sum("total_amount"))
            ):
                ret_by_inv[r["invoice_id"]] = r["s"] or ZERO

        from apps.contacts.models import AdjustmentVoucher
        allow_by_inv: dict = {}
        if inv_ids:
            for a in (
                AdjustmentVoucher.objects.for_company(company)
                .filter(
                    purchase_invoice_id__in=inv_ids,
                    status=AdjustmentVoucher.Status.POSTED,
                    voucher_kind=AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE,
                )
                .values("purchase_invoice_id")
                .annotate(s=Sum("amount"))
            ):
                allow_by_inv[a["purchase_invoice_id"]] = a["s"] or ZERO

        total_iqd = ZERO
        returns_iqd = ZERO
        allowances_iqd = ZERO
        paid_iqd = ZERO
        total_usd = ZERO
        serialized_invoices = []
        for inv in invoices:
            ret_amt = ret_by_inv.get(inv.id, ZERO)
            allow_amt = allow_by_inv.get(inv.id, ZERO)
            row = PurchaseInvoiceService._serialize_summary(inv)
            row["returned_amount"] = str(ret_amt.quantize(TWO_PLACES))
            row["allowance_amount"] = str(allow_amt.quantize(TWO_PLACES))
            serialized_invoices.append(row)
            if inv.status in (PurchaseInvoice.Status.CANCELLED, PurchaseInvoice.Status.DRAFT):
                continue
            if inv.currency == Currency.USD:
                total_usd += inv.total_amount
            rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
            total_iqd += (inv.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            returns_iqd += (ret_amt * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            allowances_iqd += (allow_amt * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            paid_iqd += (inv.paid_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        net_iqd = total_iqd - returns_iqd - allowances_iqd
        remaining_iqd = max(ZERO, net_iqd - paid_iqd)

        return {
            "summary": {
                "count": len(invoices),
                "total_iqd": str(total_iqd.quantize(TWO_PLACES)),
                "returns_iqd": str(returns_iqd.quantize(TWO_PLACES)),
                "allowances_iqd": str(allowances_iqd.quantize(TWO_PLACES)),
                "net_iqd": str(net_iqd.quantize(TWO_PLACES)),
                "paid_iqd": str(paid_iqd.quantize(TWO_PLACES)),
                "remaining_iqd": str(remaining_iqd.quantize(TWO_PLACES)),
                "total_usd": str(total_usd.quantize(TWO_PLACES)),
            },
            "invoices": serialized_invoices,
        }

    @staticmethod
    def get_invoice_detail(*, company: Company, membership: CompanyMembership, invoice_id) -> dict:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to view purchase invoices.")

        inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")

        ret_agg = (
            PurchaseReturnLine.objects.for_company(company)
            .filter(invoice_line__invoice=inv)
            .values("invoice_line_id")
            .annotate(ret_qty=Sum("quantity"))
        )
        ret_map = {r["invoice_line_id"]: r["ret_qty"] or ZERO_QTY for r in ret_agg}

        lines_data = []
        for ln in inv.lines.all():
            returned_qty = ret_map.get(ln.id, ZERO_QTY)
            returnable_qty = max(ZERO_QTY, ln.quantity - returned_qty)
            avail_wh = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=inv.warehouse_id, product_id=ln.product_id
            )
            lines_data.append(
                {
                    "id": str(ln.id),
                    "line_order": ln.line_order,
                    "product_id": str(ln.product_id),
                    "product_code": ln.product.code,
                    "product_name": ln.product.name,
                    "product_image_url": ln.product.image_url,
                    "unit_name": ln.uom_name or ln.product.base_unit.name,
                    "uom_name": ln.uom_name or ln.product.base_unit.name,
                    "conversion_factor": str(ln.conversion_factor),
                    "base_quantity": str(ln.base_quantity),
                    "quantity": str(ln.quantity),
                    "returned_quantity": str(returned_qty.quantize(THREE_PLACES)),
                    "returnable_quantity": str(returnable_qty.quantize(THREE_PLACES)),
                    "available_in_warehouse": str(avail_wh.quantize(THREE_PLACES)),
                    "unit_cost": str(ln.unit_cost),
                    "line_discount": str(ln.line_discount),
                    "line_total": str(ln.line_total),
                    "unit_cost_iqd": str(ln.unit_cost_iqd),
                    "total_cost_iqd": str(ln.total_cost_iqd),
                }
            )

        movements = []
        if inv.inventory_document_id:
            for mv in StockMovement.objects.for_company(company).filter(document_id=inv.inventory_document_id).select_related("product", "warehouse"):
                movements.append(
                    {
                        "id": str(mv.id),
                        "movement_type": mv.movement_type,
                        "product_code": mv.product.code,
                        "product_name": mv.product.name,
                        "warehouse_name": mv.warehouse.name,
                        "quantity_in": str(mv.quantity_in),
                        "quantity_out": str(mv.quantity_out),
                        "unit_cost_iqd": str(mv.unit_cost_iqd),
                        "total_cost_iqd": str(mv.total_cost_iqd),
                    }
                )

        returns_list = [
            {
                "id": str(r.id),
                "return_number": r.return_number,
                "return_date": r.return_date.isoformat(),
                "settlement_type": r.settlement_type,
                "total_amount": str(r.total_amount),
                "journal_entry_number": r.journal_entry.entry_number if r.journal_entry else None,
            }
            for r in inv.returns.select_related("journal_entry").all()
        ]
        from apps.treasury.models import TreasuryVoucher
        payments_list = [
            {
                "id": str(p.id),
                "source": "SUPPLIER_PAYMENT",
                "payment_number": p.payment_number,
                "payment_date": p.payment_date.isoformat(),
                "amount": str(p.amount),
                "currency": p.currency,
                "cash_account_name": inv.cash_account.name if inv.cash_account_id and inv.cash_account else "الصندوق الرئيسي",
                "status": "POSTED",
                "notes": p.notes or "",
                "journal_entry_id": str(p.journal_entry_id) if p.journal_entry_id else None,
                "journal_entry_number": p.journal_entry.entry_number if p.journal_entry else None,
            }
            for p in inv.payments.select_related("journal_entry").order_by("payment_date", "created_at")
        ]
        for tv in (
            TreasuryVoucher.objects.filter(
                company_id=inv.company_id,
                voucher_type=TreasuryVoucher.VoucherType.PAYMENT,
                purchase_invoice=inv,
            )
            .select_related("cash_account", "journal_entry")
            .order_by("voucher_date", "created_at")
        ):
            payments_list.append(
                {
                    "id": str(tv.id),
                    "source": "TREASURY_PAYMENT",
                    "payment_number": tv.voucher_number,
                    "payment_date": tv.voucher_date.isoformat(),
                    "amount": str(tv.amount),
                    "currency": tv.currency,
                    "cash_account_name": tv.cash_account.name if tv.cash_account else "الصندوق",
                    "status": tv.status,
                    "notes": tv.description or "",
                    "journal_entry_id": str(tv.journal_entry_id) if tv.journal_entry_id else None,
                    "journal_entry_number": tv.journal_entry.entry_number if tv.journal_entry else None,
                }
            )

        cancellation_info = None
        if inv.status == PurchaseInvoice.Status.CANCELLED:
            log = (
                AuditLog.objects.filter(
                    company_id=inv.company_id,
                    action=AuditLog.Action.PURCHASE_CANCELLED,
                )
                .filter(
                    Q(target_id=str(inv.id))
                    | Q(target_id=inv.invoice_number)
                    | Q(metadata__invoice_number=inv.invoice_number)
                )
                .select_related("actor")
                .order_by("-created_at")
                .first()
            )
            rev = getattr(inv.journal_entry, "reversal_entry", None) if inv.journal_entry_id else None
            meta = log.metadata if log and isinstance(log.metadata, dict) else {}
            cancellation_info = {
                "cancelled_by": log.actor.full_name if log and log.actor else (inv.created_by.full_name if inv.created_by else "—"),
                "cancelled_at": log.created_at.strftime("%Y-%m-%d %H:%M") if log else inv.updated_at.strftime("%Y-%m-%d %H:%M"),
                "reason": meta.get("reason") or inv.notes or "",
                "reversal_entry_id": str(rev.id) if rev else None,
                "reversal_entry_number": rev.entry_number if rev else None,
            }

        from apps.contacts.models import AdjustmentVoucher
        adj_vouchers_list = [
            {
                "id": str(v.id),
                "voucher_number": v.voucher_number,
                "voucher_kind": v.voucher_kind,
                "voucher_date": v.voucher_date.isoformat(),
                "amount": str(v.amount),
                "currency": v.currency,
                "balance_direction": "-" if v.voucher_kind == AdjustmentVoucher.VoucherKind.PURCHASE_ALLOWANCE else "+",
                "reason": v.reason,
                "journal_entry_id": str(v.journal_entry_id) if v.journal_entry_id else None,
                "journal_entry_number": v.journal_entry.entry_number if v.journal_entry else None,
            }
            for v in AdjustmentVoucher.objects.filter(
                purchase_invoice=inv,
                status=AdjustmentVoucher.Status.POSTED,
            ).select_related("journal_entry").order_by("voucher_date", "created_at")
        ]

        from apps.contacts.models import Contact
        from apps.contacts.services import ContactLedgerService

        is_posted = inv.status in (
            PurchaseInvoice.Status.POSTED,
            PurchaseInvoice.Status.PARTIALLY_RETURNED,
            PurchaseInvoice.Status.RETURNED,
        )
        party_snap = ContactLedgerService.get_invoice_party_snapshot(
            company=company,
            membership=membership,
            contact_type=Contact.ContactType.SUPPLIER,
            party_name=inv.supplier_name,
            currency=inv.currency,
            invoice_remaining_amount=inv.remaining_amount,
            is_posted=is_posted,
        )

        data = PurchaseInvoiceService._serialize_summary(inv)
        data["supplier_phone"] = party_snap["phone"]
        data["supplier_address"] = party_snap["address"]
        data["supplier_previous_balance"] = party_snap["previous_balance"]
        data["supplier_current_balance"] = party_snap["current_balance"]
        data["adjustment_vouchers"] = adj_vouchers_list
        data["cancellation_info"] = cancellation_info
        data["lines"] = lines_data
        data["movements"] = movements
        data["returns"] = returns_list
        data["payments"] = payments_list
        return data

    @staticmethod
    @transaction.atomic
    def create_invoice(
        *,
        company: Company,
        membership: CompanyMembership,
        invoice_date: date,
        supplier_name: str,
        lines: list[dict],
        branch_id=None,
        warehouse_id=None,
        supplier_invoice_number: str = "",
        currency: str = Currency.IQD,
        exchange_rate=None,
        due_date: date | None = None,
        payment_mode: str | None = None,
        cash_account_id=None,
        discount_amount="0.00",
        extra_charges: list[dict] | None = None,
        paid_amount="0.00",
        auto_post: bool = True,
        notes: str = "",
        internal_notes: str = "",
        attachments: list[dict] | None = None,
        reference_key: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> PurchaseInvoice:
        if not membership_has_permission(membership, "purchases.manage"):
            raise PermissionDeniedError(message="Not allowed to create purchase invoices.")

        clean_ref = (reference_key or "").strip()
        if clean_ref:
            existing = PurchaseInvoice.objects.for_company(company).filter(reference_key=clean_ref).first()
            if existing is not None:
                return existing

        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one product line is required.")
        clean_supplier = (supplier_name or "").strip()
        if not clean_supplier:
            raise ValidationServiceError(code="SUPPLIER_REQUIRED", message="Supplier name is required.")
        if currency not in (Currency.IQD, Currency.USD):
            raise ValidationServiceError(code="INVALID_CURRENCY", message="Currency must be IQD or USD.")

        branch, wh = _resolve_branch_and_warehouse(
            company=company,
            membership=membership,
            branch_id=branch_id,
            warehouse_id=warehouse_id,
            fallback_branch=active_branch,
        )
        rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)

        try:
            inv_discount = to_decimal(discount_amount or "0").quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            paid = to_decimal(paid_amount or "0").quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Discount and paid amounts must be Decimal.") from exc

        if inv_discount < ZERO or paid < ZERO:
            raise ValidationServiceError(code="NEGATIVE_AMOUNT", message="Discount and paid amounts cannot be negative.")

        is_admin_role = membership.role in (CompanyMembership.Role.OWNER, CompanyMembership.Role.MANAGER)
        can_edit_price = is_admin_role or membership_has_permission(membership, "purchases.edit")
        can_credit_purchase = is_admin_role or membership_has_permission(membership, "purchases.payment")
        last_costs_iqd = InventoryAnalyticsService.compute_last_purchase_costs(company=company) if not can_edit_price else {}

        prepared_lines = []
        subtotal = ZERO
        total_line_discounts = ZERO
        for idx, raw in enumerate(lines, start=1):
            prod = Product.objects.for_company(company).filter(id=raw.get("product_id"), is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message=f"Active product not found on line {idx}.")
            try:
                qty = validate_positive_decimal(raw.get("quantity")).quantize(THREE_PLACES)
                unit_cost = validate_positive_decimal(raw.get("unit_cost")).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                l_disc = to_decimal(raw.get("line_discount", "0") or "0").quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message=f"Invalid numeric value on line {idx}.") from exc

            if not can_edit_price:
                ref_cost_iqd = last_costs_iqd.get(prod.id, ZERO)
                if ref_cost_iqd > ZERO:
                    expected_cost = (ref_cost_iqd / rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP) if currency == Currency.USD else ref_cost_iqd.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                    if abs(unit_cost - expected_cost) > Decimal("0.05"):
                        raise PermissionDeniedError(message="ليست لديك صلاحية تعديل سعر الشراء.")

            if l_disc < ZERO:
                raise ValidationServiceError(code="NEGATIVE_DISCOUNT", message=f"Line discount cannot be negative on line {idx}.")
            gross = (qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if l_disc > gross:
                raise ValidationServiceError(code="DISCOUNT_EXCEEDS_LINE", message=f"Line discount exceeds line total on line {idx}.")
            l_total = (gross - l_disc).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            subtotal += l_total
            total_line_discounts += l_disc
            # Resolve Packing / UOM & conversion factor strictly from product's configured packings/units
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
                uom_label = f"{pk.unit_name or 'كارتون'} {ProductService._format_factor(pk.conversion_factor)}"
            elif raw_packing_id.startswith("legacy-") or (raw_uom_id and prod.secondary_unit_id and str(prod.secondary_unit_id) == raw_uom_id):
                if not prod.conversion_factor or prod.conversion_factor <= ZERO:
                    raise ValidationServiceError(code="INVALID_CONVERSION", message="معامل التحويل للوحدة الفرعية غير صالح.")
                uom_obj = prod.secondary_unit or prod.base_unit
                conv_factor = prod.conversion_factor
                uom_label = f"كارتون {ProductService._format_factor(prod.conversion_factor)}"
            base_qty = (qty * conv_factor).quantize(THREE_PLACES, rounding=ROUND_HALF_UP)
            prepared_lines.append((idx, prod, qty, unit_cost, l_disc, l_total, uom_obj, uom_label, conv_factor, base_qty))

        if (inv_discount > ZERO or total_line_discounts > ZERO) and not can_edit_price:
            raise PermissionDeniedError(message="ليست لديك صلاحية تطبيق خصم على فاتورة المشتريات.")

        if inv_discount > subtotal:
            raise ValidationServiceError(code="DISCOUNT_EXCEEDS_SUBTOTAL", message="Invoice discount exceeds subtotal.")

        # Validate extra purchase charges (freight, customs, handling, etc.)
        prepared_charges: list[dict] = []
        extra_charges_total = ZERO
        for ch in (extra_charges or []):
            if not isinstance(ch, dict):
                continue
            raw_amt = ch.get("amount")
            if raw_amt in (None, "", "0", "0.00"):
                continue
            try:
                ch_amt = validate_positive_decimal(raw_amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            except ValueError as exc:
                raise ValidationServiceError(code="INVALID_EXTRA_CHARGE", message="مبلغ المصروف الإضافي يجب أن يكون موجباً.") from exc
            ch_acc_id = ch.get("account_id")
            ch_acc_name = ""
            if ch_acc_id:
                acc_obj = Account.objects.for_company(company).filter(id=ch_acc_id, is_postable=True, is_active=True).first()
                if acc_obj is None:
                    raise ValidationServiceError(code="INVALID_CHARGE_ACCOUNT", message="حساب المصروف الإضافي غير صالح.")
                ch_acc_id = str(acc_obj.id)
                ch_acc_name = f"{acc_obj.code} — {acc_obj.name}"
            else:
                ch_acc_id = None
            prepared_charges.append(
                {
                    "description": str(ch.get("description") or "مصاريف إضافية").strip()[:200],
                    "amount": str(ch_amt),
                    "account_id": ch_acc_id,
                    "account_name": ch_acc_name,
                }
            )
            extra_charges_total += ch_amt

        net_goods_amount = (subtotal - inv_discount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        total_amount = (net_goods_amount + extra_charges_total).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        if total_amount <= ZERO:
            raise ValidationServiceError(code="INVALID_TOTAL", message="Invoice total must be greater than zero.")
        if paid > total_amount:
            raise ValidationServiceError(code="PAID_EXCEEDS_TOTAL", message="Paid amount cannot exceed invoice total.")
        remaining = (total_amount - paid).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        explicit_mode = (payment_mode or "").strip().upper()
        if explicit_mode in ("CASH", "CREDIT", "PARTIAL"):
            resolved_mode = explicit_mode
        else:
            resolved_mode = "CASH" if remaining == ZERO else ("CREDIT" if paid == ZERO else "PARTIAL")

        if resolved_mode == "CASH":
            due_date = None
        elif explicit_mode in ("CREDIT", "PARTIAL") and auto_post and due_date is None:
            raise ValidationServiceError(
                code="DUE_DATE_REQUIRED",
                message="تاريخ الاستحقاق مطلوب عند الشراء الآجل أو الدفع الجزئي.",
            )

        if remaining > ZERO and not can_credit_purchase:
            raise PermissionDeniedError(message="ليست لديك صلاحية الشراء الآجل أو الدفع الجزئي.")

        # Resolve cash/bank account if provided
        cash_acc_obj = None
        if cash_account_id and paid > ZERO:
            from apps.treasury.services import CashBankService
            cash_acc_obj = CashBankService.allowed_accounts_qs(company=company, membership=membership).filter(id=cash_account_id).first()
            if cash_acc_obj is None:
                raise PermissionDeniedError(message="الصندوق أو الحساب البنكي المختار غير مسموح به.")

        # Phase 06 fix: Enforce Supplier Credit Limit & Active status on credit purchases
        if remaining > ZERO:
            from apps.contacts.models import Contact
            from apps.contacts.services import ContactLedgerService

            supp_contact = (
                Contact.objects.for_company(company)
                .filter(contact_type=Contact.ContactType.SUPPLIER, name__iexact=clean_supplier)
                .first()
            )
            if supp_contact is not None:
                if not supp_contact.is_active:
                    raise ValidationServiceError(
                        code="SUPPLIER_INACTIVE",
                        message=f"Cannot purchase on credit from inactive supplier '{supp_contact.name}'.",
                    )
                if supp_contact.credit_limit_iqd is not None:
                    cur_bal_iqd, _ = ContactLedgerService.get_contact_balance(
                        company=company, membership=membership, contact=supp_contact
                    )
                    new_credit_iqd = (remaining * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                    if cur_bal_iqd + new_credit_iqd > supp_contact.credit_limit_iqd:
                        raise ValidationServiceError(
                            code="CREDIT_LIMIT_EXCEEDED",
                            message=(
                                f"Credit purchase ({new_credit_iqd} IQD) exceeds supplier credit limit "
                                f"({supp_contact.credit_limit_iqd} IQD). Current balance: {cur_bal_iqd} IQD."
                            ),
                        )

        # Clean attachments (cap at 5 items)
        clean_attachments = []
        for att in (attachments or [])[:5]:
            if isinstance(att, dict) and att.get("name"):
                clean_attachments.append(
                    {
                        "name": str(att.get("name"))[:180],
                        "type": str(att.get("type") or "")[:80],
                        "size": int(att.get("size") or 0),
                        "data_url": str(att.get("data_url") or "")[:400000],
                    }
                )

        inv_number = _next_seq(
            model_cls=PurchaseInvoice,
            company=company,
            field_name="invoice_number",
            prefix=f"PINV-{invoice_date.year}-",
        )
        inv = PurchaseInvoice.objects.create(
            company=company,
            branch=branch,
            warehouse=wh,
            invoice_number=inv_number,
            supplier_invoice_number=(supplier_invoice_number or "").strip(),
            invoice_date=invoice_date,
            due_date=due_date,
            supplier_name=clean_supplier,
            currency=currency,
            exchange_rate=rate,
            payment_mode=resolved_mode,
            cash_account=cash_acc_obj,
            subtotal=subtotal,
            discount_amount=inv_discount,
            extra_charges_total=extra_charges_total,
            extra_charges_json=prepared_charges,
            total_amount=total_amount,
            paid_amount=paid,
            remaining_amount=remaining,
            status=PurchaseInvoice.Status.DRAFT,
            notes=(notes or "").strip(),
            internal_notes=(internal_notes or "").strip(),
            attachments_json=clean_attachments,
            reference_key=clean_ref,
            created_by=actor,
        )

        # Compute IQD landed goods cost per line (distributing invoice discount proportionally if any)
        goods_iqd_target = (net_goods_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        accumulated_iqd = ZERO
        line_objs = []
        for i, (idx, prod, qty, unit_cost, l_disc, l_total, uom_obj, uom_label, conv_factor, base_qty) in enumerate(prepared_lines):
            if i == len(prepared_lines) - 1:
                line_total_iqd = (goods_iqd_target - accumulated_iqd).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            else:
                share = (l_total / subtotal) if subtotal > ZERO else ZERO
                net_line_curr = l_total - (inv_discount * share)
                line_total_iqd = (net_line_curr * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                accumulated_iqd += line_total_iqd
            u_cost_iqd = (line_total_iqd / base_qty).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            line_objs.append(
                PurchaseInvoiceLine(
                    company=company,
                    invoice=inv,
                    line_order=idx,
                    product=prod,
                    uom=uom_obj,
                    uom_name=uom_label,
                    conversion_factor=conv_factor,
                    base_quantity=base_qty,
                    quantity=qty,
                    unit_cost=unit_cost,
                    line_discount=l_disc,
                    line_total=l_total,
                    unit_cost_iqd=u_cost_iqd,
                    total_cost_iqd=line_total_iqd,
                )
            )
        PurchaseInvoiceLine.objects.bulk_create(line_objs)

        AuditService.log(
            action=AuditLog.Action.PURCHASE_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="PurchaseInvoice",
            target_id=inv.id,
            metadata={"invoice_number": inv.invoice_number, "supplier": inv.supplier_name, "total": str(inv.total_amount)},
            request=request,
        )

        if auto_post:
            inv = PurchaseInvoiceService._post_invoice_locked(inv=inv, actor=actor, request=request)
        return inv

    @staticmethod
    def _post_invoice_locked(*, inv: PurchaseInvoice, actor, request=None) -> PurchaseInvoice:
        if inv.status != PurchaseInvoice.Status.DRAFT:
            raise ValidationServiceError(code="INVALID_STATUS", message="Only draft purchase invoices can be posted.")

        company = inv.company
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        inv_acc = Account.objects.for_company(company).get(system_code="INVENTORY")
        default_cash_acc = Account.objects.for_company(company).get(system_code="CASH")
        cash_acc = (
            inv.cash_account.gl_account
            if inv.cash_account_id and inv.cash_account and inv.cash_account.gl_account_id
            else default_cash_acc
        )
        ap_acc = Account.objects.for_company(company).get(system_code="AP")
        default_exp_acc = Account.objects.for_company(company).filter(system_code="EXPENSES").first() or inv_acc

        lines = list(inv.lines.select_related("product").all())
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="Cannot post an invoice without lines.")

        # 1. Create InventoryDocument + PURCHASE_IN movements
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.PURCHASE, doc_date=inv.invoice_date
        )
        now = timezone.now()
        inv_doc = InventoryDocument.objects.create(
            company=company,
            branch=inv.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.PURCHASE,
            doc_date=inv.invoice_date,
            warehouse=inv.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=f"فاتورة شراء {inv.invoice_number} — {inv.supplier_name}",
            reference_key=inv.invoice_number,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=inv_doc,
                    branch=inv.branch,
                    warehouse=inv.warehouse,
                    product=ln.product,
                    movement_type=StockMovement.MovementType.PURCHASE_IN,
                    movement_date=inv.invoice_date,
                    quantity_in=ln.effective_base_qty,
                    quantity_out=ZERO_QTY,
                    unit_cost_iqd=ln.unit_cost_iqd,
                    total_cost_iqd=ln.total_cost_iqd,
                    created_by=actor,
                )
                for ln in lines
            ]
        )

        # 2. Create balanced Journal Entry:
        #    Debit Inventory (net goods), Debit Extra Charge accounts (if any),
        #    Credit Cash/Bank (paid), Credit AP 2101 (remaining)
        extra_total = inv.extra_charges_total or ZERO
        goods_debit = (inv.total_amount - extra_total).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        je_lines = [
            {
                "account_id": str(inv_acc.id),
                "party_type": JournalLine.PartyType.NONE,
                "party_name": "",
                "movement_type": JournalLine.MovementType.PURCHASE,
                "debit": str(goods_debit),
                "credit": "0.00",
                "description": f"إدخال مخزون فاتورة شراء {inv.invoice_number}",
            }
        ]
        for ch in (inv.extra_charges_json or []):
            ch_amt = to_decimal(ch.get("amount") or "0").quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if ch_amt <= ZERO:
                continue
            ch_acc_id = ch.get("account_id") or str(default_exp_acc.id)
            je_lines.append(
                {
                    "account_id": str(ch_acc_id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.PURCHASE,
                    "debit": str(ch_amt),
                    "credit": "0.00",
                    "description": f"{ch.get('description') or 'مصاريف إضافية'} — {inv.invoice_number}",
                }
            )
        if inv.paid_amount > ZERO:
            je_lines.append(
                {
                    "account_id": str(cash_acc.id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": "0.00",
                    "credit": str(inv.paid_amount),
                    "description": f"دفعة نقدية فاتورة شراء {inv.invoice_number}",
                }
            )
        if inv.remaining_amount > ZERO:
            je_lines.append(
                {
                    "account_id": str(ap_acc.id),
                    "party_type": JournalLine.PartyType.SUPPLIER,
                    "party_name": inv.supplier_name,
                    "movement_type": JournalLine.MovementType.PURCHASE,
                    "debit": "0.00",
                    "credit": str(inv.remaining_amount),
                    "description": f"ذمة مورد فاتورة شراء {inv.invoice_number}",
                }
            )

        je = JournalEntryService.create_system_entry(
            company=company,
            branch=inv.branch,
            entry_date=inv.invoice_date,
            currency=inv.currency,
            exchange_rate=inv.exchange_rate,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=inv.notes or f"فاتورة شراء {inv.invoice_number} — {inv.supplier_name}",
            source_module="PURCHASE_INVOICE",
            source_reference=inv.invoice_number,
            lines=je_lines,
            actor=actor,
            request=request,
        )
        inv_doc.journal_entry = je
        inv_doc.save(update_fields=["journal_entry", "updated_at"])

        inv.status = PurchaseInvoice.Status.POSTED
        inv.journal_entry = je
        inv.inventory_document = inv_doc
        inv.posted_by = actor
        inv.posted_at = now
        inv.save(update_fields=["status", "journal_entry", "inventory_document", "posted_by", "posted_at", "updated_at"])

        # Auto-generate a numbered SupplierPayment for the initial payment recorded on the purchase invoice
        # (linked to je so there is NO duplicate GL entry, providing a complete paper trail).
        if inv.paid_amount > ZERO and not SupplierPayment.objects.for_company(company).filter(invoice=inv).exists():
            rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
            paid_iqd = (inv.paid_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            pay_num = _next_seq(
                model_cls=SupplierPayment,
                company=company,
                field_name="payment_number",
                prefix=f"PAY-{inv.invoice_date.year}-",
            )
            SupplierPayment.objects.create(
                company=company,
                branch=inv.branch,
                payment_number=pay_num,
                payment_date=inv.invoice_date,
                invoice=inv,
                supplier_name=inv.supplier_name,
                currency=inv.currency,
                exchange_rate=inv.exchange_rate,
                amount=inv.paid_amount,
                amount_iqd=paid_iqd,
                notes=f"سند صرف تلقائي للدفعة النقدية — {inv.invoice_number}",
                reference_key=f"PINV-PAY-{inv.invoice_number}",
                journal_entry=je,
                created_by=actor,
            )

        AuditService.log(
            action=AuditLog.Action.PURCHASE_POSTED,
            actor=actor,
            company=company,
            branch=inv.branch,
            target_type="PurchaseInvoice",
            target_id=inv.id,
            metadata={
                "invoice_number": inv.invoice_number,
                "journal_entry": je.entry_number,
                "inventory_document": inv_doc.document_number,
                "total": str(inv.total_amount),
            },
            request=request,
        )
        return inv

    @staticmethod
    @transaction.atomic
    def post_invoice(*, company: Company, membership: CompanyMembership, invoice_id, actor, request=None) -> PurchaseInvoice:
        if not membership_has_permission(membership, "purchases.manage"):
            raise PermissionDeniedError(message="Not allowed to post purchase invoices.")
        inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).select_for_update(of=("self",)).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")
        return PurchaseInvoiceService._post_invoice_locked(inv=inv, actor=actor, request=request)

    @staticmethod
    @transaction.atomic
    def delete_or_reject_invoice(*, company: Company, membership: CompanyMembership, invoice_id) -> None:
        if not membership_has_permission(membership, "purchases.manage"):
            raise PermissionDeniedError(message="Not allowed to delete purchase invoices.")
        inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")
        if inv.status != PurchaseInvoice.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_INVOICE_IMMUTABLE",
                message="Posted purchase invoices cannot be modified or deleted; cancel or create a purchase return instead.",
            )
        inv.delete()

    @staticmethod
    @transaction.atomic
    def cancel_invoice(*, company: Company, membership: CompanyMembership, invoice_id, reason: str = "", actor, request=None) -> PurchaseInvoice:
        if not membership_has_permission(membership, "purchases.cancel"):
            raise PermissionDeniedError(message="Not allowed to cancel purchase invoices.")
        inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).select_for_update(of=("self",)).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")
        if inv.status != PurchaseInvoice.Status.POSTED:
            raise ValidationServiceError(code="CANNOT_CANCEL", message="Only posted purchase invoices without returns can be cancelled.")
        if inv.returns.exists() or inv.payments.exists():
            raise ValidationServiceError(
                code="HAS_RELATED_DOCS",
                message="Cannot cancel a purchase invoice that already has returns or payments.",
            )

        lines = list(inv.lines.select_related("product").all())
        # Verify stock is still available in warehouse before cancelling
        for ln in lines:
            avail = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=inv.warehouse_id, product_id=ln.product_id
            )
            if ln.quantity > avail:
                raise ValidationServiceError(
                    code="INSUFFICIENT_STOCK_FOR_CANCEL",
                    message=f"Cannot cancel purchase invoice: stock for {ln.product.code} is {avail}, required {ln.quantity}.",
                )

        # Reverse journal entry
        if inv.journal_entry_id and inv.journal_entry.status == JournalEntry.Status.POSTED:
            JournalEntryService.reverse_entry(
                company=company,
                membership=membership,
                entry_id=inv.journal_entry_id,
                reversal_date=date.today(),
                description=f"إلغاء فاتورة شراء {inv.invoice_number}",
                actor=actor,
                active_branch=inv.branch,
                request=request,
            )

        # Remove purchased stock from warehouse
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.PURCHASE_CANCEL, doc_date=date.today()
        )
        now = timezone.now()
        cancel_doc = InventoryDocument.objects.create(
            company=company,
            branch=inv.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.PURCHASE_CANCEL,
            doc_date=date.today(),
            warehouse=inv.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=f"إلغاء فاتورة شراء {inv.invoice_number}",
            reference_key=inv.invoice_number,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=cancel_doc,
                    branch=inv.branch,
                    warehouse=inv.warehouse,
                    product=ln.product,
                    movement_type=StockMovement.MovementType.PURCHASE_CANCEL_OUT,
                    movement_date=date.today(),
                    quantity_in=ZERO_QTY,
                    quantity_out=ln.effective_base_qty,
                    unit_cost_iqd=ln.unit_cost_iqd,
                    total_cost_iqd=ln.total_cost_iqd,
                    created_by=actor,
                )
                for ln in lines
            ]
        )

        inv.status = PurchaseInvoice.Status.CANCELLED
        inv.remaining_amount = ZERO
        inv.save(update_fields=["status", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.PURCHASE_CANCELLED,
            actor=actor,
            company=company,
            branch=inv.branch,
            target_type="PurchaseInvoice",
            target_id=inv.id,
            metadata={"invoice_number": inv.invoice_number, "cancel_doc": cancel_doc.document_number, "reason": (reason or "").strip()},
            request=request,
        )
        return inv


class PurchaseReturnService:
    @staticmethod
    def list_returns(*, company: Company, membership: CompanyMembership, branch_ids: set | None = None) -> list[dict]:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to view purchase returns.")
        qs = PurchaseReturn.objects.for_company(company).select_related("branch", "warehouse", "invoice", "journal_entry", "created_by")
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        return [
            {
                "id": str(r.id),
                "return_number": r.return_number,
                "return_date": r.return_date.isoformat(),
                "invoice_id": str(r.invoice_id),
                "invoice_number": r.invoice.invoice_number,
                "supplier_name": r.invoice.supplier_name,
                "currency": r.invoice.currency,
                "branch_name": r.branch.name,
                "warehouse_name": r.warehouse.name,
                "settlement_type": r.settlement_type,
                "total_amount": str(r.total_amount),
                "notes": r.notes,
                "journal_entry_id": str(r.journal_entry_id) if r.journal_entry_id else None,
                "journal_entry_number": r.journal_entry.entry_number if r.journal_entry else None,
                "created_by_name": r.created_by.full_name,
            }
            for r in qs.order_by("-return_date", "-created_at")
        ]

    @staticmethod
    @transaction.atomic
    def create_return(
        *,
        company: Company,
        membership: CompanyMembership,
        invoice_id,
        return_date: date,
        lines: list[dict],
        settlement_type: str = PurchaseReturn.SettlementType.CASH,
        notes: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> PurchaseReturn:
        if not membership_has_permission(membership, "purchases.return"):
            raise PermissionDeniedError(message="Not allowed to create purchase returns.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one return line is required.")
        if settlement_type not in (PurchaseReturn.SettlementType.CASH, PurchaseReturn.SettlementType.AP_DEBIT):
            raise ValidationServiceError(code="INVALID_SETTLEMENT", message="Invalid settlement type.")

        inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).select_for_update(of=("self",)).filter(id=invoice_id).first()
        if inv is None:
            raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")
        if inv.status not in (PurchaseInvoice.Status.POSTED, PurchaseInvoice.Status.PARTIALLY_RETURNED):
            raise ValidationServiceError(code="INVALID_INVOICE_STATUS", message="Returns are only allowed on posted purchase invoices.")

        inv_lines_by_id = {str(ln.id): ln for ln in inv.lines.select_related("product").all()}
        inv_lines_by_prod = {str(ln.product_id): ln for ln in inv.lines.select_related("product").all()}

        ret_agg = (
            PurchaseReturnLine.objects.for_company(company)
            .filter(invoice_line__invoice=inv)
            .values("invoice_line_id")
            .annotate(ret_qty=Sum("quantity"))
        )
        prev_ret_map = {str(r["invoice_line_id"]): r["ret_qty"] or ZERO_QTY for r in ret_agg}

        prepared = []
        total_return = ZERO
        total_return_iqd = ZERO
        seen_line_ids = set()

        for idx, raw in enumerate(lines, start=1):
            il_id = str(raw.get("invoice_line_id") or "")
            prod_id = str(raw.get("product_id") or "")
            inv_ln = inv_lines_by_id.get(il_id) or inv_lines_by_prod.get(prod_id)
            if inv_ln is None:
                raise ValidationServiceError(code="INVALID_LINE", message=f"Line {idx} does not belong to this purchase invoice.")
            if str(inv_ln.id) in seen_line_ids:
                raise ValidationServiceError(code="DUPLICATE_LINE", message=f"Duplicate product on return line {idx}.")
            seen_line_ids.add(str(inv_ln.id))

            try:
                qty = validate_positive_decimal(raw.get("quantity")).quantize(THREE_PLACES)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message=f"Return quantity must be positive on line {idx}.") from exc

            already_ret = prev_ret_map.get(str(inv_ln.id), ZERO_QTY)
            max_returnable = inv_ln.quantity - already_ret
            if qty > max_returnable:
                raise ValidationServiceError(
                    code="RETURN_EXCEEDS_PURCHASED",
                    message=f"Return quantity ({qty}) exceeds returnable quantity ({max_returnable}) for {inv_ln.product.code}.",
                )

            avail = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=inv.warehouse_id, product_id=inv_ln.product_id
            )
            if qty > avail:
                raise ValidationServiceError(
                    code="RETURN_EXCEEDS_STOCK",
                    message=f"Return quantity ({qty}) exceeds available warehouse stock ({avail}) for {inv_ln.product.code}.",
                )

            net_unit_curr = (inv_ln.line_total / inv_ln.quantity).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            l_total = (qty * net_unit_curr).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            u_cost_iqd = inv_ln.unit_cost_iqd
            l_cost_iqd = (qty * u_cost_iqd).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_return += l_total
            total_return_iqd += l_cost_iqd
            prepared.append((inv_ln, qty, net_unit_curr, l_total, u_cost_iqd, l_cost_iqd))

        if settlement_type == PurchaseReturn.SettlementType.AP_DEBIT and total_return > inv.remaining_amount:
            raise ValidationServiceError(
                code="RETURN_EXCEEDS_REMAINING",
                message="AP deduction return exceeds remaining payable on the invoice.",
            )

        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        inv_acc = Account.objects.for_company(company).get(system_code="INVENTORY")
        cash_acc = Account.objects.for_company(company).get(system_code="CASH")
        ap_acc = Account.objects.for_company(company).get(system_code="AP")

        ret_number = _next_seq(
            model_cls=PurchaseReturn,
            company=company,
            field_name="return_number",
            prefix=f"PRET-{return_date.year}-",
        )
        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.PURCHASE_RETURN, doc_date=return_date
        )
        now = timezone.now()
        inv_doc = InventoryDocument.objects.create(
            company=company,
            branch=inv.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.PURCHASE_RETURN,
            doc_date=return_date,
            warehouse=inv.warehouse,
            status=InventoryDocument.Status.POSTED,
            notes=f"مرتجع مشتريات {ret_number} للفاتورة {inv.invoice_number}",
            reference_key=ret_number,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=inv_doc,
                    branch=inv.branch,
                    warehouse=inv.warehouse,
                    product=inv_ln.product,
                    movement_type=StockMovement.MovementType.PURCHASE_RETURN_OUT,
                    movement_date=return_date,
                    quantity_in=ZERO_QTY,
                    quantity_out=(qty * (inv_ln.conversion_factor or Decimal("1.0000"))).quantize(THREE_PLACES, rounding=ROUND_HALF_UP),
                    unit_cost_iqd=u_cost_iqd,
                    total_cost_iqd=l_cost_iqd,
                    created_by=actor,
                )
                for inv_ln, qty, _, _, u_cost_iqd, l_cost_iqd in prepared
            ]
        )

        debit_line = (
            {
                "account_id": str(cash_acc.id),
                "party_type": JournalLine.PartyType.NONE,
                "party_name": "",
                "movement_type": JournalLine.MovementType.RECEIPT,
                "debit": str(total_return),
                "credit": "0.00",
                "description": f"استرداد نقدي لمرتجع مشتريات {ret_number}",
            }
            if settlement_type == PurchaseReturn.SettlementType.CASH
            else {
                "account_id": str(ap_acc.id),
                "party_type": JournalLine.PartyType.SUPPLIER,
                "party_name": inv.supplier_name,
                "movement_type": JournalLine.MovementType.PURCHASE,
                "debit": str(total_return),
                "credit": "0.00",
                "description": f"خصم من ذمة المورد لمرتجع مشتريات {ret_number}",
            }
        )
        je = JournalEntryService.create_system_entry(
            company=company,
            branch=inv.branch,
            entry_date=return_date,
            currency=inv.currency,
            exchange_rate=inv.exchange_rate,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=notes or f"مرتجع مشتريات {ret_number} — {inv.invoice_number}",
            source_module="PURCHASE_RETURN",
            source_reference=ret_number,
            lines=[
                debit_line,
                {
                    "account_id": str(inv_acc.id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.PURCHASE,
                    "debit": "0.00",
                    "credit": str(total_return),
                    "description": f"إخراج مخزون مرتجع مشتريات {ret_number}",
                },
            ],
            actor=actor,
            request=request,
        )
        inv_doc.journal_entry = je
        inv_doc.save(update_fields=["journal_entry", "updated_at"])

        pret = PurchaseReturn.objects.create(
            company=company,
            branch=inv.branch,
            warehouse=inv.warehouse,
            return_number=ret_number,
            return_date=return_date,
            invoice=inv,
            settlement_type=settlement_type,
            total_amount=total_return,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=je,
            inventory_document=inv_doc,
            created_by=actor,
        )
        PurchaseReturnLine.objects.bulk_create(
            [
                PurchaseReturnLine(
                    company=company,
                    purchase_return=pret,
                    invoice_line=inv_ln,
                    product=inv_ln.product,
                    quantity=qty,
                    unit_cost=net_unit_curr,
                    line_total=l_total,
                    unit_cost_iqd=u_cost_iqd,
                    total_cost_iqd=l_cost_iqd,
                )
                for inv_ln, qty, net_unit_curr, l_total, u_cost_iqd, l_cost_iqd in prepared
            ]
        )

        # Update invoice status & remaining_amount (CASH refund does NOT change remaining payable)
        if settlement_type == PurchaseReturn.SettlementType.AP_DEBIT:
            inv.remaining_amount = (inv.remaining_amount - total_return).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        all_returned = True
        for ln in inv.lines.all():
            new_ret = prev_ret_map.get(str(ln.id), ZERO_QTY)
            for p_ln, p_qty, *_ in prepared:
                if p_ln.id == ln.id:
                    new_ret += p_qty
            if new_ret < ln.quantity:
                all_returned = False
                break
        inv.status = PurchaseInvoice.Status.RETURNED if all_returned else PurchaseInvoice.Status.PARTIALLY_RETURNED
        inv.save(update_fields=["status", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.PURCHASE_RETURN_POSTED,
            actor=actor,
            company=company,
            branch=inv.branch,
            target_type="PurchaseReturn",
            target_id=pret.id,
            metadata={
                "return_number": pret.return_number,
                "invoice_number": inv.invoice_number,
                "settlement_type": settlement_type,
                "total_amount": str(total_return),
            },
            request=request,
        )
        return pret


class SupplierPaymentService:
    @staticmethod
    def list_payments(*, company: Company, membership: CompanyMembership, branch_ids: set | None = None) -> list[dict]:
        if not membership_has_permission(membership, "purchases.view"):
            raise PermissionDeniedError(message="Not allowed to view supplier payments.")
        qs = SupplierPayment.objects.for_company(company).select_related("branch", "invoice", "journal_entry", "created_by")
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        rows = [
            {
                "id": str(p.id),
                "payment_number": p.payment_number,
                "payment_date": p.payment_date.isoformat(),
                "branch_name": p.branch.name,
                "invoice_id": str(p.invoice_id) if p.invoice_id else None,
                "invoice_number": p.invoice.invoice_number if p.invoice else None,
                "supplier_name": p.supplier_name,
                "currency": p.currency,
                "exchange_rate": str(p.exchange_rate),
                "amount": str(p.amount),
                "amount_iqd": str(p.amount_iqd),
                "notes": p.notes,
                "journal_entry_id": str(p.journal_entry_id) if p.journal_entry_id else None,
                "journal_entry_number": p.journal_entry.entry_number if p.journal_entry else None,
                "created_by_name": p.created_by.full_name,
                "source_kind": "SUPPLIER_PAYMENT",
            }
            for p in qs.order_by("-payment_date", "-created_at")
        ]

        # Unify totals with Treasury Payment Vouchers (deduplicated by number & journal_entry_id)
        from apps.treasury.models import TreasuryVoucher
        tv_qs = (
            TreasuryVoucher.objects.for_company(company)
            .filter(voucher_type=TreasuryVoucher.VoucherType.PAYMENT, status=TreasuryVoucher.Status.POSTED)
            .select_related("branch", "contact", "purchase_invoice", "journal_entry", "created_by")
        )
        if branch_ids is not None:
            tv_qs = tv_qs.filter(branch_id__in=branch_ids)
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            tv_qs = tv_qs.filter(branch_id=membership.assigned_branch_id)
        seen_nums = {r["payment_number"] for r in rows}
        seen_jes = {r["journal_entry_id"] for r in rows if r["journal_entry_id"]}
        for tv in tv_qs.order_by("-voucher_date", "-created_at"):
            je_id = str(tv.journal_entry_id) if tv.journal_entry_id else None
            if tv.voucher_number in seen_nums or (je_id and je_id in seen_jes):
                continue
            rows.append(
                {
                    "id": str(tv.id),
                    "payment_number": tv.voucher_number,
                    "payment_date": tv.voucher_date.isoformat(),
                    "branch_name": tv.branch.name,
                    "invoice_id": str(tv.purchase_invoice_id) if tv.purchase_invoice_id else None,
                    "invoice_number": tv.purchase_invoice.invoice_number if tv.purchase_invoice_id else None,
                    "supplier_name": tv.contact.name if tv.contact_id else (tv.description or "سند صرف"),
                    "currency": tv.currency,
                    "exchange_rate": str(tv.exchange_rate),
                    "amount": str(tv.amount.quantize(TWO_PLACES)),
                    "amount_iqd": str(tv.amount_iqd.quantize(TWO_PLACES)),
                    "notes": tv.description or "",
                    "journal_entry_id": je_id,
                    "journal_entry_number": tv.journal_entry.entry_number if tv.journal_entry_id else None,
                    "created_by_name": tv.created_by.full_name if tv.created_by_id else "",
                    "source_kind": "TREASURY_PAYMENT",
                }
            )
        rows.sort(key=lambda x: (x["payment_date"], x["payment_number"]), reverse=True)
        return rows

    @staticmethod
    @transaction.atomic
    def create_payment(
        *,
        company: Company,
        membership: CompanyMembership,
        payment_date: date,
        amount,
        invoice_id=None,
        supplier_name: str = "",
        branch_id=None,
        currency: str = Currency.IQD,
        exchange_rate=None,
        notes: str = "",
        reference_key: str = "",
        actor,
        active_branch=None,
        request=None,
    ) -> SupplierPayment:
        if not membership_has_permission(membership, "purchases.payment"):
            raise PermissionDeniedError(message="Not allowed to record supplier payments.")
        try:
            amt = validate_positive_decimal(amount).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Payment amount must be a positive Decimal.") from exc

        inv = None
        if invoice_id:
            inv = PurchaseInvoiceService._base_qs(company=company, membership=membership).select_for_update(of=("self",)).filter(id=invoice_id).first()
            if inv is None:
                raise NotFoundServiceError(code="PURCHASE_INVOICE_NOT_FOUND", message="Purchase invoice not found.")
            if inv.status not in (
                PurchaseInvoice.Status.POSTED,
                PurchaseInvoice.Status.PARTIALLY_RETURNED,
                PurchaseInvoice.Status.RETURNED,
            ):
                raise ValidationServiceError(code="INVALID_INVOICE_STATUS", message="Payments are only allowed on posted purchase invoices.")
            if amt > inv.remaining_amount:
                raise ValidationServiceError(
                    code="PAYMENT_EXCEEDS_REMAINING",
                    message=f"Payment amount ({amt}) exceeds remaining payable ({inv.remaining_amount}).",
                )
            branch = inv.branch
            clean_supplier = inv.supplier_name
            currency = inv.currency
            rate = inv.exchange_rate
        else:
            clean_supplier = (supplier_name or "").strip()
            if not clean_supplier:
                raise ValidationServiceError(code="SUPPLIER_REQUIRED", message="Supplier name or purchase invoice is required.")
            branch, _ = _resolve_branch_and_warehouse(
                company=company, membership=membership, branch_id=branch_id, fallback_branch=active_branch
            )
            rate = _resolve_rate(company=company, currency=currency, raw_rate=exchange_rate)

        amt_iqd = (amt * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        ap_acc = Account.objects.for_company(company).get(system_code="AP")
        cash_acc = Account.objects.for_company(company).get(system_code="CASH")

        pay_number = _next_seq(
            model_cls=SupplierPayment,
            company=company,
            field_name="payment_number",
            prefix=f"PAY-{payment_date.year}-",
        )
        je = JournalEntryService.create_system_entry(
            company=company,
            branch=branch,
            entry_date=payment_date,
            currency=currency,
            exchange_rate=rate,
            entry_type=JournalEntry.EntryType.MANUAL,
            description=notes or f"سند دفع مورد {pay_number} — {clean_supplier}",
            source_module="SUPPLIER_PAYMENT",
            source_reference=pay_number,
            lines=[
                {
                    "account_id": str(ap_acc.id),
                    "party_type": JournalLine.PartyType.SUPPLIER,
                    "party_name": clean_supplier,
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": str(amt),
                    "credit": "0.00",
                    "description": f"سداد ذمة مورد {pay_number}",
                },
                {
                    "account_id": str(cash_acc.id),
                    "party_type": JournalLine.PartyType.NONE,
                    "party_name": "",
                    "movement_type": JournalLine.MovementType.PAYMENT,
                    "debit": "0.00",
                    "credit": str(amt),
                    "description": f"دفع نقدي للمورد {clean_supplier}",
                },
            ],
            actor=actor,
            request=request,
        )

        payment = SupplierPayment.objects.create(
            company=company,
            branch=branch,
            payment_number=pay_number,
            payment_date=payment_date,
            invoice=inv,
            supplier_name=clean_supplier,
            currency=currency,
            exchange_rate=rate,
            amount=amt,
            amount_iqd=amt_iqd,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=je,
            created_by=actor,
        )

        if inv is not None:
            inv.paid_amount = (inv.paid_amount + amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            inv.remaining_amount = (inv.remaining_amount - amt).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            inv.save(update_fields=["paid_amount", "remaining_amount", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.SUPPLIER_PAYMENT_POSTED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="SupplierPayment",
            target_id=payment.id,
            metadata={
                "payment_number": payment.payment_number,
                "supplier_name": clean_supplier,
                "invoice_number": inv.invoice_number if inv else None,
                "amount": str(amt),
            },
            request=request,
        )
        return payment
