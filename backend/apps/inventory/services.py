from datetime import date
import random
import re
from decimal import Decimal, ROUND_HALF_UP
from django.db import IntegrityError, transaction
from django.db.models import Case, DecimalField, F, Q, Sum, Value, When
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
from apps.inventory.models import (
    Category,
    InventoryDocument,
    Product,
    ProductPacking,
    StockMovement,
    UnitOfMeasure,
    Warehouse,
)
from apps.tenants.models import Branch, Company, CompanyMembership

TWO_PLACES = Decimal("0.01")
THREE_PLACES = Decimal("0.001")
ZERO = Decimal("0.00")
ZERO_QTY = Decimal("0.000")

DEFAULT_UOMS = [
    ("PCS", "قطعة"),
    ("BOX", "كارتون"),
    ("KG", "كيلو"),
    ("L", "لتر"),
    ("M", "متر"),
    ("PACK", "علبة"),
]


class InventorySetupService:
    @staticmethod
    @transaction.atomic
    def ensure_defaults(*, company: Company) -> None:
        for code, name in DEFAULT_UOMS:
            UnitOfMeasure.objects.get_or_create(
                company=company,
                code=code,
                defaults={"name": name, "is_active": True},
            )
        for branch in Branch.objects.for_company(company).filter(is_active=True):
            WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=branch)


class CategoryService:
    @staticmethod
    def list_categories(*, company: Company, membership: CompanyMembership):
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view categories.")
        return Category.objects.for_company(company).order_by("name")

    @staticmethod
    @transaction.atomic
    def create_category(*, company: Company, membership: CompanyMembership, code: str, name: str) -> Category:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage categories.")
        clean_code = (code or "").strip().upper()
        clean_name = (name or "").strip()
        if not clean_code or not clean_name:
            raise ValidationServiceError(code="INVALID_CATEGORY", message="Category code and name are required.")
        try:
            return Category.objects.create(company=company, code=clean_code, name=clean_name, is_active=True)
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_CATEGORY_CODE", message="رمز التصنيف مستخدم مسبقاً.") from exc

    @staticmethod
    @transaction.atomic
    def update_category(*, company: Company, membership: CompanyMembership, category_id, data: dict) -> Category:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage categories.")
        cat = Category.objects.for_company(company).filter(id=category_id).first()
        if cat is None:
            raise NotFoundServiceError(code="CATEGORY_NOT_FOUND", message="التصنيف غير موجود.")
        if "code" in data and (data["code"] or "").strip():
            cat.code = data["code"].strip().upper()
        if "name" in data and (data["name"] or "").strip():
            cat.name = data["name"].strip()
        if "is_active" in data:
            cat.is_active = bool(data["is_active"])
        try:
            cat.save()
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_CATEGORY_CODE", message="رمز التصنيف مستخدم مسبقاً.") from exc
        return cat

    @staticmethod
    @transaction.atomic
    def delete_category(*, company: Company, membership: CompanyMembership, category_id) -> None:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage categories.")
        cat = Category.objects.for_company(company).filter(id=category_id).first()
        if cat is None:
            raise NotFoundServiceError(code="CATEGORY_NOT_FOUND", message="التصنيف غير موجود.")
        linked_count = Product.objects.for_company(company).filter(category=cat).count()
        if linked_count > 0:
            raise ValidationServiceError(
                code="CATEGORY_IN_USE",
                message=f"لا يمكن حذف التصنيف لارتباطه بـ {linked_count} منتج. قم بتعديل تصنيف تلك المنتجات أولاً.",
            )
        cat.delete()


class UnitService:
    @staticmethod
    def list_units(*, company: Company, membership: CompanyMembership):
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view units.")
        InventorySetupService.ensure_defaults(company=company)
        return UnitOfMeasure.objects.for_company(company).filter(is_active=True).order_by("name")

    @staticmethod
    @transaction.atomic
    def create_unit(*, company: Company, membership: CompanyMembership, code: str, name: str) -> UnitOfMeasure:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage units.")
        clean_code = (code or "").strip().upper()
        clean_name = (name or "").strip()
        if not clean_code or not clean_name:
            raise ValidationServiceError(code="INVALID_UNIT", message="رمز الوحدة واسمها مطلوبان.")
        try:
            return UnitOfMeasure.objects.create(company=company, code=clean_code, name=clean_name, is_active=True)
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_UNIT_CODE", message="رمز الوحدة مستخدم مسبقاً.") from exc

    @staticmethod
    @transaction.atomic
    def update_unit(*, company: Company, membership: CompanyMembership, unit_id, data: dict) -> UnitOfMeasure:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage units.")
        unit = UnitOfMeasure.objects.for_company(company).filter(id=unit_id).first()
        if unit is None:
            raise NotFoundServiceError(code="UNIT_NOT_FOUND", message="الوحدة غير موجودة.")
        if "code" in data and (data["code"] or "").strip():
            unit.code = data["code"].strip().upper()
        if "name" in data and (data["name"] or "").strip():
            unit.name = data["name"].strip()
        if "is_active" in data:
            unit.is_active = bool(data["is_active"])
        try:
            unit.save()
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_UNIT_CODE", message="رمز الوحدة مستخدم مسبقاً.") from exc
        return unit

    @staticmethod
    @transaction.atomic
    def delete_unit(*, company: Company, membership: CompanyMembership, unit_id) -> None:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage units.")
        unit = UnitOfMeasure.objects.for_company(company).filter(id=unit_id).first()
        if unit is None:
            raise NotFoundServiceError(code="UNIT_NOT_FOUND", message="الوحدة غير موجودة.")
        linked_count = Product.objects.for_company(company).filter(Q(base_unit=unit) | Q(secondary_unit=unit)).count()
        if linked_count > 0:
            raise ValidationServiceError(
                code="UNIT_IN_USE",
                message=f"لا يمكن حذف الوحدة لارتباطها بـ {linked_count} منتج. قم بتغيير وحدة تلك المنتجات أولاً.",
            )
        unit.delete()


class WarehouseService:
    @staticmethod
    def ensure_default_warehouse_for_branch(*, company: Company, branch: Branch) -> Warehouse:
        existing = Warehouse.objects.for_company(company).filter(branch=branch, is_default=True).first()
        if existing:
            return existing
        used_codes = {
            (c or "").strip()
            for c in Warehouse.objects.for_company(company).values_list("code", flat=True)
        }
        nxt = 1001
        while f"{nxt:04d}" in used_codes:
            nxt += 1
        code = f"{nxt:04d}"
        wh, _ = Warehouse.objects.get_or_create(
            company=company,
            code=code,
            defaults={
                "branch": branch,
                "name": f"مخزن {branch.name}",
                "is_default": True,
                "is_active": True,
            },
        )
        return wh

    @staticmethod
    def allowed_warehouses_qs(*, company: Company, membership: CompanyMembership):
        from apps.core.permissions import get_allowed_branch_ids, get_allowed_warehouse_ids

        qs = Warehouse.objects.for_company(company).select_related("branch").filter(is_active=True)
        allowed_branches = get_allowed_branch_ids(company, membership)
        if allowed_branches is not None:
            qs = qs.filter(branch_id__in=allowed_branches)
        allowed_whs = get_allowed_warehouse_ids(company, membership)
        if allowed_whs is not None:
            qs = qs.filter(id__in=allowed_whs)
        return qs.order_by("branch__created_at", "name")

    @staticmethod
    @transaction.atomic
    def delete_warehouse(
        *, company: Company, membership: CompanyMembership, warehouse_id, actor=None, request=None
    ) -> dict:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية حذف أو تعطيل المخازن.")
        wh = Warehouse.objects.for_company(company).filter(id=warehouse_id).first()
        if wh is None:
            raise NotFoundServiceError(code="WAREHOUSE_NOT_FOUND", message="المخزن غير موجود.")
        if wh.is_default:
            raise ValidationServiceError(code="CANNOT_DELETE_DEFAULT_WAREHOUSE", message="لا يمكن حذف المخزن الافتراضي للفرع.")
        has_movements = StockMovement.objects.for_company(company).filter(warehouse=wh).exists()
        has_docs = InventoryDocument.objects.for_company(company).filter(Q(warehouse=wh) | Q(destination_warehouse=wh)).exists()
        if has_movements or has_docs:
            raise ValidationServiceError(
                code="WAREHOUSE_IN_USE",
                message="لا يمكن حذف هذا المخزن لوجود حركات مخزنية أو أرصدة مسجلة عليه.",
            )
        wh_name = wh.name
        wh.delete()
        AuditService.log(
            action=AuditLog.Action.INVENTORY_ADJUSTMENT,
            actor=actor,
            company=company,
            branch=wh.branch,
            target_type="Warehouse",
            metadata={"deleted_warehouse": wh_name},
            request=request,
        )
        return {"deleted": True, "name": wh_name}

    @staticmethod
    def list_warehouses_with_stats(
        *, company: Company, membership: CompanyMembership, branch_ids: set | None = None
    ) -> list[dict]:
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view warehouses.")
        InventorySetupService.ensure_defaults(company=company)
        qs = WarehouseService.allowed_warehouses_qs(company=company, membership=membership)
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        warehouses = list(qs)
        wh_ids = [w.id for w in warehouses]

        # Compute net quantity & exact movement cost value per warehouse from StockMovement (matches GL 1104)
        agg = (
            StockMovement.objects.for_company(company)
            .filter(warehouse_id__in=wh_ids)
            .values("warehouse_id", "product_id")
            .annotate(
                q_in=Sum("quantity_in"),
                q_out=Sum("quantity_out"),
                v_in=Sum(
                    Case(
                        When(quantity_in__gt=ZERO_QTY, then=F("total_cost_iqd")),
                        default=Value(ZERO),
                        output_field=DecimalField(max_digits=18, decimal_places=2),
                    )
                ),
                v_out=Sum(
                    Case(
                        When(quantity_out__gt=ZERO_QTY, then=F("total_cost_iqd")),
                        default=Value(ZERO),
                        output_field=DecimalField(max_digits=18, decimal_places=2),
                    )
                ),
            )
        )
        qty_by_wh: dict = {}
        val_by_wh: dict = {}
        sku_by_wh: dict = {}
        for row in agg:
            net = (row["q_in"] or ZERO_QTY) - (row["q_out"] or ZERO_QTY)
            net_val = (row["v_in"] or ZERO) - (row["v_out"] or ZERO)
            wid = row["warehouse_id"]
            qty_by_wh[wid] = qty_by_wh.get(wid, ZERO_QTY) + net
            val_by_wh[wid] = val_by_wh.get(wid, ZERO) + net_val
            if net > ZERO_QTY:
                sku_by_wh[wid] = sku_by_wh.get(wid, 0) + 1

        return [
            {
                "id": str(w.id),
                "code": w.code,
                "name": w.name,
                "branch_id": str(w.branch_id),
                "branch_name": w.branch.name,
                "is_default": w.is_default,
                "is_active": w.is_active,
                "total_quantity": str(qty_by_wh.get(w.id, ZERO_QTY).quantize(THREE_PLACES)),
                "products_count": sku_by_wh.get(w.id, 0),
                "total_value_iqd": str(val_by_wh.get(w.id, ZERO).quantize(TWO_PLACES)),
            }
            for w in warehouses
        ]

    @staticmethod
    @transaction.atomic
    def create_warehouse(
        *,
        company: Company,
        membership: CompanyMembership,
        branch_id,
        code: str,
        name: str,
        actor,
        request=None,
    ) -> Warehouse:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to create warehouses.")
        if (
            membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH
            and str(branch_id) != str(membership.assigned_branch_id)
        ):
            raise PermissionDeniedError(message="Not allowed to create a warehouse in another branch.")
        branch = Branch.objects.for_company(company).filter(id=branch_id, is_active=True).first()
        if branch is None:
            raise ValidationServiceError(code="INVALID_BRANCH", message="Branch not found in this company.")

        clean_code = (code or "").strip().upper()
        clean_name = (name or "").strip()
        if not clean_code or not clean_name:
            raise ValidationServiceError(code="INVALID_WAREHOUSE", message="Warehouse code and name are required.")
        try:
            wh = Warehouse.objects.create(
                company=company,
                branch=branch,
                code=clean_code,
                name=clean_name,
                is_default=False,
                is_active=True,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_WAREHOUSE_CODE", message="Warehouse code already exists.") from exc

        AuditService.log(
            action=AuditLog.Action.WAREHOUSE_CREATED,
            actor=actor,
            company=company,
            branch=branch,
            target_type="Warehouse",
            target_id=wh.id,
            metadata={"code": wh.code, "name": wh.name},
            request=request,
        )
        return wh


class InventoryAnalyticsService:
    @staticmethod
    def compute_exact_weighted_average_costs(*, company: Company) -> dict:
        """Exact unrounded weighted average cost per product derived from net stock value / net stock qty."""
        movements = (
            StockMovement.objects.for_company(company)
            .values("product_id", "quantity_in", "quantity_out", "total_cost_iqd", "unit_cost_iqd", "movement_type")
            .order_by("created_at")
        )
        qty_by_prod: dict = {}
        val_by_prod: dict = {}
        last_in_cost: dict = {}
        for m in movements:
            pid = m["product_id"]
            qin = m["quantity_in"] or ZERO_QTY
            qout = m["quantity_out"] or ZERO_QTY
            tcost = m["total_cost_iqd"] or ZERO
            qty_by_prod[pid] = qty_by_prod.get(pid, ZERO_QTY) + qin - qout
            if qin > ZERO_QTY:
                val_by_prod[pid] = val_by_prod.get(pid, ZERO) + tcost
                if m["movement_type"] in (
                    StockMovement.MovementType.PURCHASE_IN,
                    StockMovement.MovementType.OPENING_IN,
                    StockMovement.MovementType.ADJUSTMENT_IN,
                ):
                    last_in_cost[pid] = m["unit_cost_iqd"] or ZERO
            if qout > ZERO_QTY:
                val_by_prod[pid] = val_by_prod.get(pid, ZERO) - tcost

        costs = {}
        for pid, net_qty in qty_by_prod.items():
            net_val = val_by_prod.get(pid, ZERO)
            if net_qty > ZERO_QTY and net_val >= ZERO:
                costs[pid] = net_val / net_qty
            elif pid in last_in_cost:
                costs[pid] = last_in_cost[pid]
        return costs

    @staticmethod
    def compute_weighted_average_costs(*, company: Company) -> dict:
        """Weighted average cost per product rounded to 2 decimal places for display and unit costing."""
        exact = InventoryAnalyticsService.compute_exact_weighted_average_costs(company=company)
        return {
            pid: cost.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            for pid, cost in exact.items()
        }

    @staticmethod
    def compute_last_purchase_costs(*, company: Company) -> dict:
        """Last purchase unit cost (IQD) per product, falling back to weighted average cost."""
        avg_costs = InventoryAnalyticsService.compute_weighted_average_costs(company=company)
        result = dict(avg_costs)
        qs = (
            StockMovement.objects.for_company(company)
            .filter(movement_type=StockMovement.MovementType.PURCHASE_IN, quantity_in__gt=ZERO_QTY)
            .order_by("movement_date", "created_at")
            .values("product_id", "unit_cost_iqd")
        )
        for row in qs:
            result[row["product_id"]] = (row["unit_cost_iqd"] or ZERO).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        return result

    @staticmethod
    def get_warehouse_product_qty(*, company: Company, warehouse_id, product_id) -> Decimal:
        agg = (
            StockMovement.objects.for_company(company)
            .filter(warehouse_id=warehouse_id, product_id=product_id)
            .aggregate(q_in=Sum("quantity_in"), q_out=Sum("quantity_out"))
        )
        return ((agg["q_in"] or ZERO_QTY) - (agg["q_out"] or ZERO_QTY)).quantize(THREE_PLACES)

    @staticmethod
    def evaluate_stock_status(
        total_qty: Decimal,
        reorder_level: Decimal,
        warehouse_qtys: list[Decimal] | None = None,
    ) -> str:
        """Single source of truth for product stock status across Dashboard, Products, Alerts & Reports."""
        if total_qty <= ZERO_QTY:
            return "OUT_OF_STOCK"
        if reorder_level > ZERO_QTY and total_qty <= reorder_level:
            return "LOW_STOCK"
        return "IN_STOCK"

    @staticmethod
    def get_low_stock_alerts(
        *, company: Company, membership: CompanyMembership, branch_ids: set | None = None
    ) -> list[dict]:
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view stock alerts.")
        wh_qs = WarehouseService.allowed_warehouses_qs(company=company, membership=membership)
        if branch_ids is not None:
            wh_qs = wh_qs.filter(branch_id__in=branch_ids)
        warehouses = list(wh_qs)
        wh_map = {w.id: w for w in warehouses}
        products = list(
            Product.objects.for_company(company)
            .filter(is_active=True)
            .select_related("category", "base_unit")
            .order_by("code")
        )
        agg = (
            StockMovement.objects.for_company(company)
            .filter(warehouse_id__in=wh_map.keys())
            .values("warehouse_id", "product_id")
            .annotate(q_in=Sum("quantity_in"), q_out=Sum("quantity_out"))
        )
        qty_map = {
            (row["warehouse_id"], row["product_id"]): (row["q_in"] or ZERO_QTY) - (row["q_out"] or ZERO_QTY)
            for row in agg
        }

        alerts = []
        for prod in products:
            assigned_whs = [wh for wh in warehouses if (wh.id, prod.id) in qty_map]
            wh_qtys = [qty_map.get((wh.id, prod.id), ZERO_QTY) for wh in assigned_whs]
            total_qty = sum(wh_qtys, ZERO_QTY)
            emitted_any = False
            for wh, qty in zip(assigned_whs, wh_qtys):
                if (prod.reorder_level > ZERO_QTY and qty <= prod.reorder_level) or (total_qty <= ZERO_QTY and qty <= ZERO_QTY):
                    emitted_any = True
                    alerts.append(
                        {
                            "product_id": str(prod.id),
                            "product_code": prod.code,
                            "product_name": prod.name,
                            "category_name": prod.category.name if prod.category else None,
                            "unit_name": prod.base_unit.name,
                            "warehouse_id": str(wh.id),
                            "warehouse_name": wh.name,
                            "branch_name": wh.branch.name,
                            "quantity": str(qty.quantize(THREE_PLACES)),
                            "reorder_level": str(prod.reorder_level.quantize(THREE_PLACES)),
                            "severity": "OUT_OF_STOCK" if qty <= ZERO_QTY else "LOW_STOCK",
                        }
                    )
            if not emitted_any and total_qty <= ZERO_QTY and warehouses and not assigned_whs:
                if prod.reorder_level > ZERO_QTY:
                    wh = warehouses[0]
                    alerts.append(
                        {
                            "product_id": str(prod.id),
                            "product_code": prod.code,
                            "product_name": prod.name,
                            "category_name": prod.category.name if prod.category else None,
                            "unit_name": prod.base_unit.name,
                            "warehouse_id": str(wh.id),
                            "warehouse_name": wh.name,
                            "branch_name": wh.branch.name,
                            "quantity": "0.000",
                            "reorder_level": str(prod.reorder_level.quantize(THREE_PLACES)),
                            "severity": "OUT_OF_STOCK",
                        }
                    )
        return alerts


class ProductService:
    @staticmethod
    def _ean13_check_digit(twelve_digits: str) -> str:
        total = 0
        for idx, ch in enumerate(twelve_digits):
            d = int(ch)
            total += d if idx % 2 == 0 else d * 3
        return str((10 - (total % 10)) % 10)

    @staticmethod
    def generate_next_code(*, company: Company) -> str:
        existing = {
            (c or "").strip().upper()
            for c in Product.objects.for_company(company).values_list("code", flat=True)
        }
        max_num = 1000
        for c in existing:
            if re.match(r"^\d{4}$", c):
                n = int(c)
                if n > max_num:
                    max_num = n
        nxt = max_num + 1
        while True:
            candidate = f"{nxt:04d}"
            if candidate not in existing:
                return candidate
            nxt += 1

    @staticmethod
    def generate_unique_barcode(*, company: Company) -> str:
        existing = {
            (b or "").strip()
            for b in Product.objects.for_company(company).exclude(barcode__isnull=True).values_list("barcode", flat=True)
            if (b or "").strip()
        }
        for _ in range(100):
            body = f"200{random.randint(100000000, 999999999)}"
            candidate = body + ProductService._ean13_check_digit(body)
            if candidate not in existing:
                return candidate
        # Deterministic fallback
        seq = Product.objects.for_company(company).count() + 1
        while True:
            body = f"200{seq:09d}"[-12:]
            candidate = body + ProductService._ean13_check_digit(body)
            if candidate not in existing:
                return candidate
            seq += 1

    @staticmethod
    def get_next_identifiers(*, company: Company, membership: CompanyMembership) -> dict:
        if not (
            membership_has_permission(membership, "inventory.manage")
            or membership_has_permission(membership, "inventory.view")
        ):
            raise PermissionDeniedError(message="Not allowed to access product identifiers.")
        return {
            "code": ProductService.generate_next_code(company=company),
            "barcode": ProductService.generate_unique_barcode(company=company),
        }

    @staticmethod
    def _format_factor(val: Decimal) -> str:
        norm = val.normalize()
        txt = format(norm, "f")
        if "." in txt:
            txt = txt.rstrip("0").rstrip(".")
        return txt

    @staticmethod
    def serialize_packings(product: Product) -> list[dict]:
        rows = [pk for pk in product.packings.all() if pk.is_active]
        out = []
        for pk in rows:
            f_str = ProductService._format_factor(pk.conversion_factor)
            out.append(
                {
                    "id": str(pk.id),
                    "unit_name": pk.unit_name or "كارتون",
                    "label": f"{pk.unit_name or 'كارتون'} {f_str}",
                    "conversion_factor": f_str,
                    "retail_price_iqd": str(pk.retail_price_iqd.quantize(TWO_PLACES)),
                    "purchase_price_iqd": str(pk.purchase_price_iqd.quantize(TWO_PLACES)),
                }
            )
        if not out and product.secondary_unit_id and product.conversion_factor:
            f_str = ProductService._format_factor(product.conversion_factor)
            r_price = (
                product.secondary_retail_price_iqd
                if product.secondary_retail_price_iqd is not None
                else (product.retail_price_iqd * product.conversion_factor)
            )
            p_price = (
                product.secondary_purchase_price_iqd
                if product.secondary_purchase_price_iqd is not None
                else (product.wholesale_price_iqd * product.conversion_factor)
            )
            out.append(
                {
                    "id": f"legacy-{product.id}",
                    "unit_name": "كارتون",
                    "label": f"كارتون {f_str}",
                    "conversion_factor": f_str,
                    "retail_price_iqd": str(r_price.quantize(TWO_PLACES)),
                    "purchase_price_iqd": str(p_price.quantize(TWO_PLACES)),
                }
            )
        return out

    @staticmethod
    def _sync_product_packings(*, company: Company, product: Product, packings_data: list[dict]) -> None:
        cleaned = []
        seen_factors: set[Decimal] = set()
        for item in packings_data:
            try:
                factor = validate_positive_decimal(item.get("conversion_factor"))
            except ValueError as exc:
                raise ValidationServiceError(
                    code="INVALID_CONVERSION",
                    message="عدد الوحدات الأساسية بالكارتون يجب أن يكون رقماً موجباً.",
                ) from exc
            if factor in seen_factors:
                raise ValidationServiceError(
                    code="DUPLICATE_PACKING_FACTOR",
                    message="لا يمكن تكرار نفس عدد الوحدات في أكثر من تعبئة لنفس المنتج.",
                )
            seen_factors.add(factor)
            try:
                r_raw = item.get("retail_price_iqd")
                p_raw = item.get("purchase_price_iqd")
                r_price = (
                    to_decimal(r_raw).quantize(TWO_PLACES)
                    if r_raw not in (None, "")
                    else (product.retail_price_iqd * factor).quantize(TWO_PLACES)
                )
                p_price = (
                    to_decimal(p_raw).quantize(TWO_PLACES)
                    if p_raw not in (None, "")
                    else (product.wholesale_price_iqd * factor).quantize(TWO_PLACES)
                )
            except ValueError as exc:
                raise ValidationServiceError(code="INVALID_PRICE", message="أسعار الكارتون يجب أن تكون أرقاماً صالحة.") from exc
            if r_price < ZERO or p_price < ZERO:
                raise ValidationServiceError(code="NEGATIVE_VALUE", message="أسعار الكارتون لا يمكن أن تكون سالبة.")
            cleaned.append((factor, r_price, p_price))

        # Replace packings cleanly
        ProductPacking.objects.for_company(company).filter(product=product).delete()
        created_rows = []
        for factor, r_price, p_price in cleaned:
            created_rows.append(
                ProductPacking.objects.create(
                    company=company,
                    product=product,
                    unit_name="كارتون",
                    conversion_factor=factor,
                    retail_price_iqd=r_price,
                    purchase_price_iqd=p_price,
                    is_active=True,
                )
            )

        # Keep legacy Product secondary fields synced to first packing (or cleared if none)
        if created_rows:
            box_unit = (
                UnitOfMeasure.objects.for_company(company).filter(code__iexact="BOX").first()
                or UnitOfMeasure.objects.for_company(company).filter(name__icontains="كارتون").first()
                or UnitOfMeasure.objects.create(company=company, code="BOX", name="كارتون")
            )
            first = created_rows[0]
            product.secondary_unit = box_unit
            product.conversion_factor = first.conversion_factor
            product.secondary_retail_price_iqd = first.retail_price_iqd
            product.secondary_purchase_price_iqd = first.purchase_price_iqd
        else:
            product.secondary_unit = None
            product.conversion_factor = None
            product.secondary_retail_price_iqd = None
            product.secondary_purchase_price_iqd = None
        product.save(
            update_fields=[
                "secondary_unit",
                "conversion_factor",
                "secondary_retail_price_iqd",
                "secondary_purchase_price_iqd",
                "updated_at",
            ]
        )

    @staticmethod
    def list_products_with_stock(
        *,
        company: Company,
        membership: CompanyMembership,
        search: str | None = None,
        category_id=None,
        warehouse_id=None,
        is_active: bool | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view products.")

        InventorySetupService.ensure_defaults(company=company)
        wh_qs = WarehouseService.allowed_warehouses_qs(company=company, membership=membership)
        if branch_ids is not None:
            wh_qs = wh_qs.filter(branch_id__in=branch_ids)
        warehouses = list(wh_qs)
        if warehouse_id:
            warehouses = [w for w in warehouses if str(w.id) == str(warehouse_id)]
        wh_ids = [w.id for w in warehouses]

        qs = Product.objects.for_company(company).select_related("category", "base_unit", "secondary_unit").prefetch_related("packings")
        if category_id:
            qs = qs.filter(category_id=category_id)
        if is_active is not None:
            qs = qs.filter(is_active=is_active)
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
        exact_costs = InventoryAnalyticsService.compute_exact_weighted_average_costs(company=company)
        avg_costs = {pid: c.quantize(TWO_PLACES, rounding=ROUND_HALF_UP) for pid, c in exact_costs.items()}
        last_purchase_costs = InventoryAnalyticsService.compute_last_purchase_costs(company=company)

        agg = (
            StockMovement.objects.for_company(company)
            .filter(warehouse_id__in=wh_ids)
            .values("product_id", "warehouse_id")
            .annotate(
                q_in=Sum("quantity_in"),
                q_out=Sum("quantity_out"),
                v_in=Sum(
                    Case(
                        When(quantity_in__gt=ZERO_QTY, then=F("total_cost_iqd")),
                        default=Value(ZERO),
                        output_field=DecimalField(max_digits=18, decimal_places=2),
                    )
                ),
                v_out=Sum(
                    Case(
                        When(quantity_out__gt=ZERO_QTY, then=F("total_cost_iqd")),
                        default=Value(ZERO),
                        output_field=DecimalField(max_digits=18, decimal_places=2),
                    )
                ),
            )
        )
        stock_map: dict = {}
        val_map: dict = {}
        for row in agg:
            net = (row["q_in"] or ZERO_QTY) - (row["q_out"] or ZERO_QTY)
            net_val = (row["v_in"] or ZERO) - (row["v_out"] or ZERO)
            stock_map[(row["product_id"], row["warehouse_id"])] = net
            val_map[(row["product_id"], row["warehouse_id"])] = net_val

        total_inventory_value = ZERO
        items = []
        for p in products:
            wh_stocks = []
            total_qty = ZERO_QTY
            stock_value = ZERO
            has_low = False
            for w in warehouses:
                q = stock_map.get((p.id, w.id), ZERO_QTY)
                total_qty += q
                stock_value += val_map.get((p.id, w.id), ZERO)
                if p.reorder_level > ZERO_QTY and q <= p.reorder_level:
                    has_low = True
                wh_stocks.append(
                    {
                        "warehouse_id": str(w.id),
                        "warehouse_code": w.code,
                        "warehouse_name": w.name,
                        "quantity": str(q.quantize(THREE_PLACES)),
                    }
                )

            avg_cost = avg_costs.get(p.id, ZERO)
            stock_value = stock_value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_inventory_value += stock_value

            stock_status = InventoryAnalyticsService.evaluate_stock_status(
                total_qty,
                p.reorder_level,
                [Decimal(str(ws["quantity"])) for ws in wh_stocks],
            )

            items.append(
                {
                    "id": str(p.id),
                    "code": p.code,
                    "name": p.name,
                    "name_en": p.name_en,
                    "name_ckb": p.name_ckb,
                    "barcode": p.barcode,
                    "category_id": str(p.category_id) if p.category_id else None,
                    "category_name": p.category.name if p.category else None,
                    "base_unit_id": str(p.base_unit_id),
                    "base_unit_name": p.base_unit.name,
                    "secondary_unit_id": str(p.secondary_unit_id) if p.secondary_unit_id else None,
                    "secondary_unit_name": p.secondary_unit.name if p.secondary_unit else None,
                    "conversion_factor": str(p.conversion_factor) if p.conversion_factor is not None else None,
                    "retail_price_iqd": str(p.retail_price_iqd),
                    "wholesale_price_iqd": str(p.wholesale_price_iqd),
                    "secondary_retail_price_iqd": str(p.secondary_retail_price_iqd) if p.secondary_retail_price_iqd is not None else None,
                    "secondary_purchase_price_iqd": str(p.secondary_purchase_price_iqd) if p.secondary_purchase_price_iqd is not None else None,
                    "packings": ProductService.serialize_packings(p),
                    "retail_price_usd": str(p.retail_price_usd) if p.retail_price_usd is not None else None,
                    "wholesale_price_usd": str(p.wholesale_price_usd) if p.wholesale_price_usd is not None else None,
                    "reorder_level": str(p.reorder_level),
                    "track_expiry": p.track_expiry,
                    "track_serial": p.track_serial,
                    "image_url": p.image_url,
                    "is_active": p.is_active,
                    "average_cost_iqd": str(avg_cost),
                    "last_purchase_cost_iqd": str(last_purchase_costs.get(p.id, avg_cost)),
                    "total_quantity": str(total_qty.quantize(THREE_PLACES)),
                    "total_value_iqd": str(stock_value),
                    "stock_status": stock_status,
                    "warehouse_stocks": wh_stocks,
                }
            )

        return {
            "warehouses": [{"id": str(w.id), "code": w.code, "name": w.name, "branch_name": w.branch.name} for w in warehouses],
            "total_inventory_value_iqd": str(total_inventory_value.quantize(TWO_PLACES)),
            "products": items,
        }

    @staticmethod
    @transaction.atomic
    def create_product(
        *,
        company: Company,
        membership: CompanyMembership,
        data: dict,
        actor,
        active_branch=None,
        request=None,
    ) -> Product:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to manage products.")
        InventorySetupService.ensure_defaults(company=company)

        code = (data.get("code") or "").strip().upper()
        if not code:
            code = ProductService.generate_next_code(company=company)
        name = (data.get("name") or "").strip()
        if not name:
            raise ValidationServiceError(code="INVALID_PRODUCT", message="اسم المنتج مطلوب.")
        if Product.objects.for_company(company).filter(code__iexact=code).exists():
            raise ValidationServiceError(
                code="DUPLICATE_PRODUCT_CODE",
                message="رمز المنتج مستخدم بالفعل لمنتج آخر. يرجى تغييره أو إعادة التوليد.",
            )

        base_unit = UnitOfMeasure.objects.for_company(company).filter(id=data.get("base_unit_id")).first()
        if base_unit is None:
            raise ValidationServiceError(code="INVALID_UOM", message="Valid base unit is required.")

        category = None
        if data.get("category_id"):
            category = Category.objects.for_company(company).filter(id=data["category_id"]).first()
            if category is None:
                raise ValidationServiceError(code="INVALID_CATEGORY", message="Category not found in this company.")

        secondary_unit = None
        conversion_factor = None
        if data.get("secondary_unit_id"):
            secondary_unit = UnitOfMeasure.objects.for_company(company).filter(id=data["secondary_unit_id"]).first()
            if secondary_unit is None:
                raise ValidationServiceError(code="INVALID_UOM", message="Secondary unit not found.")
            try:
                conversion_factor = validate_positive_decimal(data.get("conversion_factor"))
            except ValueError as exc:
                raise ValidationServiceError(code="INVALID_CONVERSION", message="Conversion factor must be positive Decimal.") from exc

        try:
            retail_iqd = to_decimal(data.get("retail_price_iqd", "0")).quantize(TWO_PLACES)
            wholesale_iqd = to_decimal(data.get("wholesale_price_iqd", "0")).quantize(TWO_PLACES)
            sec_retail_iqd = (
                to_decimal(data["secondary_retail_price_iqd"]).quantize(TWO_PLACES)
                if secondary_unit and data.get("secondary_retail_price_iqd") not in (None, "")
                else None
            )
            sec_purch_iqd = (
                to_decimal(data["secondary_purchase_price_iqd"]).quantize(TWO_PLACES)
                if secondary_unit and data.get("secondary_purchase_price_iqd") not in (None, "")
                else None
            )
            reorder = to_decimal(data.get("reorder_level", "0")).quantize(THREE_PLACES)
            retail_usd = to_decimal(data["retail_price_usd"]).quantize(TWO_PLACES) if data.get("retail_price_usd") not in (None, "") else None
            wholesale_usd = to_decimal(data["wholesale_price_usd"]).quantize(TWO_PLACES) if data.get("wholesale_price_usd") not in (None, "") else None
        except ValueError as exc:
            raise ValidationServiceError(code=str(exc), message="Prices and quantities must be valid Decimal values.") from exc

        if retail_iqd < ZERO or wholesale_iqd < ZERO or reorder < ZERO_QTY:
            raise ValidationServiceError(code="NEGATIVE_VALUE", message="Prices and reorder level cannot be negative.")

        barcode = (data.get("barcode") or "").strip()
        if not barcode:
            barcode = ProductService.generate_unique_barcode(company=company)
        elif Product.objects.for_company(company).filter(barcode=barcode).exists():
            raise ValidationServiceError(
                code="DUPLICATE_PRODUCT_BARCODE",
                message="الباركود مستخدم بالفعل لمنتج آخر. يرجى تغييره أو إعادة التوليد.",
            )
        try:
            product = Product.objects.create(
                company=company,
                code=code,
                name=name,
                name_en=(data.get("name_en") or "").strip(),
                name_ckb=(data.get("name_ckb") or "").strip(),
                category=category,
                barcode=barcode,
                base_unit=base_unit,
                secondary_unit=secondary_unit,
                conversion_factor=conversion_factor,
                retail_price_iqd=retail_iqd,
                wholesale_price_iqd=wholesale_iqd,
                secondary_retail_price_iqd=sec_retail_iqd,
                secondary_purchase_price_iqd=sec_purch_iqd,
                retail_price_usd=retail_usd,
                wholesale_price_usd=wholesale_usd,
                reorder_level=reorder,
                track_expiry=bool(data.get("track_expiry", False)),
                track_serial=bool(data.get("track_serial", False)),
                is_active=True,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_PRODUCT", message="Product code or barcode already exists.") from exc

        if "packings" in data and data["packings"] is not None:
            ProductService._sync_product_packings(company=company, product=product, packings_data=data["packings"])

        AuditService.log(
            action=AuditLog.Action.PRODUCT_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Product",
            target_id=product.id,
            metadata={"code": product.code, "name": product.name},
            request=request,
        )
        return product

    @staticmethod
    @transaction.atomic
    def update_product(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id,
        data: dict,
        actor,
        active_branch=None,
        request=None,
    ) -> Product:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to update products.")
        product = Product.objects.for_company(company).filter(id=product_id).first()
        if product is None:
            raise NotFoundServiceError(code="PRODUCT_NOT_FOUND", message="Product not found.")

        deactivated = False
        if "name" in data and data["name"].strip():
            product.name = data["name"].strip()
        if "name_en" in data:
            product.name_en = (data["name_en"] or "").strip()
        if "name_ckb" in data:
            product.name_ckb = (data["name_ckb"] or "").strip()
        if "category_id" in data:
            cid = data["category_id"]
            if cid is None:
                product.category = None
            else:
                cat = Category.objects.for_company(company).filter(id=cid).first()
                if cat is None:
                    raise ValidationServiceError(code="CATEGORY_NOT_FOUND", message="التصنيف غير موجود.")
                product.category = cat
        if "base_unit_id" in data and data["base_unit_id"]:
            u = UnitOfMeasure.objects.for_company(company).filter(id=data["base_unit_id"]).first()
            if u is None:
                raise ValidationServiceError(code="UNIT_NOT_FOUND", message="الوحدة الأساسية غير موجودة.")
            product.base_unit = u
        if "barcode" in data:
            new_barcode = (data["barcode"] or "").strip() or None
            if new_barcode and Product.objects.for_company(company).exclude(id=product.id).filter(barcode=new_barcode).exists():
                raise ValidationServiceError(
                    code="DUPLICATE_PRODUCT_BARCODE",
                    message="الباركود مستخدم بالفعل لمنتج آخر. يرجى تغييره أو إعادة التوليد.",
                )
            product.barcode = new_barcode
        if "retail_price_iqd" in data:
            product.retail_price_iqd = to_decimal(data["retail_price_iqd"]).quantize(TWO_PLACES)
        if "wholesale_price_iqd" in data:
            product.wholesale_price_iqd = to_decimal(data["wholesale_price_iqd"]).quantize(TWO_PLACES)
        if "secondary_unit_id" in data:
            if data["secondary_unit_id"]:
                su = UnitOfMeasure.objects.for_company(company).filter(id=data["secondary_unit_id"]).first()
                if su is None:
                    raise ValidationServiceError(code="INVALID_UOM", message="Secondary unit not found.")
                product.secondary_unit = su
            else:
                product.secondary_unit = None
                product.conversion_factor = None
                product.secondary_retail_price_iqd = None
                product.secondary_purchase_price_iqd = None
        if "conversion_factor" in data and product.secondary_unit_id:
            raw_cf = str(data["conversion_factor"] or "").strip()
            product.conversion_factor = validate_positive_decimal(raw_cf).quantize(Decimal("0.0001")) if raw_cf else None
        if "secondary_retail_price_iqd" in data and product.secondary_unit_id:
            raw_sr = str(data["secondary_retail_price_iqd"] or "").strip()
            product.secondary_retail_price_iqd = to_decimal(raw_sr).quantize(TWO_PLACES) if raw_sr else None
        if "secondary_purchase_price_iqd" in data and product.secondary_unit_id:
            raw_sp = str(data["secondary_purchase_price_iqd"] or "").strip()
            product.secondary_purchase_price_iqd = to_decimal(raw_sp).quantize(TWO_PLACES) if raw_sp else None
        if "retail_price_usd" in data:
            raw_usd = (data["retail_price_usd"] or "").strip()
            product.retail_price_usd = to_decimal(raw_usd).quantize(TWO_PLACES) if raw_usd else None
        if "reorder_level" in data:
            product.reorder_level = to_decimal(data["reorder_level"]).quantize(THREE_PLACES)
        if "track_expiry" in data:
            product.track_expiry = bool(data["track_expiry"])
        if "track_serial" in data:
            product.track_serial = bool(data["track_serial"])
        if "is_active" in data and data["is_active"] != product.is_active:
            product.is_active = bool(data["is_active"])
            if not product.is_active:
                deactivated = True

        product.save()
        if "packings" in data and data["packings"] is not None:
            ProductService._sync_product_packings(company=company, product=product, packings_data=data["packings"])
        AuditService.log(
            action=AuditLog.Action.PRODUCT_DEACTIVATED if deactivated else AuditLog.Action.PRODUCT_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Product",
            target_id=product.id,
            metadata={"code": product.code, "is_active": product.is_active},
            request=request,
        )
        return product

    @staticmethod
    @transaction.atomic
    def delete_product(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id,
        actor,
        active_branch=None,
        request=None,
    ) -> None:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to delete products.")
        product = Product.objects.for_company(company).filter(id=product_id).first()
        if product is None:
            raise NotFoundServiceError(code="PRODUCT_NOT_FOUND", message="Product not found.")
        if StockMovement.objects.for_company(company).filter(product=product).exists():
            raise ValidationServiceError(
                code="PRODUCT_USED_IN_MOVEMENT",
                message="Products used in stock movements cannot be deleted; deactivate instead.",
            )
        pid, code = product.id, product.code
        product.delete()
        AuditService.log(
            action=AuditLog.Action.PRODUCT_DEACTIVATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Product",
            target_id=pid,
            metadata={"deleted": True, "code": code},
            request=request,
        )

    @staticmethod
    def _process_image_bytes(raw_bytes: bytes) -> tuple[bytes, str]:
        from io import BytesIO
        from PIL import Image, ImageOps, UnidentifiedImageError

        max_bytes = 8 * 1024 * 1024  # 8 MB raw limit
        if not raw_bytes or len(raw_bytes) > max_bytes:
            raise ValidationServiceError(
                code="INVALID_IMAGE_SIZE",
                message="Image file must be non-empty and under 8 MB.",
            )
        try:
            with Image.open(BytesIO(raw_bytes)) as img:
                fmt = (img.format or "").upper()
                if fmt not in ("JPEG", "JPG", "PNG", "WEBP"):
                    raise ValidationServiceError(
                        code="INVALID_IMAGE_FORMAT",
                        message="Only JPG, PNG, and WebP images are supported.",
                    )
                img = ImageOps.exif_transpose(img)
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
                img.thumbnail((600, 600), Image.Resampling.LANCZOS)
                out = BytesIO()
                img.save(out, format="WEBP", quality=82, method=4)
                return out.getvalue(), "image/webp"
        except ValidationServiceError:
            raise
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise ValidationServiceError(
                code="INVALID_IMAGE_FILE",
                message="Uploaded file is not a valid JPG, PNG, or WebP image.",
            ) from exc

    @staticmethod
    @transaction.atomic
    def set_product_image(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id,
        raw_bytes: bytes,
        actor,
        active_branch=None,
        request=None,
    ) -> Product:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to update product images.")
        product = Product.objects.for_company(company).filter(id=product_id).first()
        if product is None:
            raise NotFoundServiceError(code="PRODUCT_NOT_FOUND", message="Product not found.")
        processed, ctype = ProductService._process_image_bytes(raw_bytes)
        product.image_data = processed
        product.image_content_type = ctype
        product.image_updated_at = timezone.now()
        product.save(update_fields=["image_data", "image_content_type", "image_updated_at", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.PRODUCT_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Product",
            target_id=product.id,
            metadata={"code": product.code, "image_updated": True, "size_bytes": len(processed)},
            request=request,
        )
        return product

    @staticmethod
    @transaction.atomic
    def delete_product_image(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id,
        actor,
        active_branch=None,
        request=None,
    ) -> Product:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to update product images.")
        product = Product.objects.for_company(company).filter(id=product_id).first()
        if product is None:
            raise NotFoundServiceError(code="PRODUCT_NOT_FOUND", message="Product not found.")
        product.image_data = None
        product.image_content_type = ""
        product.image_updated_at = None
        product.save(update_fields=["image_data", "image_content_type", "image_updated_at", "updated_at"])
        AuditService.log(
            action=AuditLog.Action.PRODUCT_UPDATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="Product",
            target_id=product.id,
            metadata={"code": product.code, "image_deleted": True},
            request=request,
        )
        return product


class InventoryMovementService:
    @staticmethod
    def _next_doc_number(*, company: Company, doc_type: str, doc_date: date) -> str:
        prefix_map = {
            InventoryDocument.DocType.OPENING: "OPN",
            InventoryDocument.DocType.TRANSFER: "TRF",
            InventoryDocument.DocType.ADJUSTMENT: "ADJ",
            InventoryDocument.DocType.SALE: "SAL",
            InventoryDocument.DocType.SALE_RETURN: "SRT",
            InventoryDocument.DocType.SALE_CANCEL: "SCL",
            InventoryDocument.DocType.PURCHASE: "PUR",
            InventoryDocument.DocType.PURCHASE_RETURN: "PRT",
            InventoryDocument.DocType.PURCHASE_CANCEL: "PCL",
        }
        prefix = f"{prefix_map[doc_type]}-{doc_date.year}-"
        last = (
            InventoryDocument.objects.select_for_update()
            .for_company(company)
            .filter(document_number__startswith=prefix)
            .order_by("-document_number")
            .first()
        )
        seq = 1
        if last:
            try:
                seq = int(last.document_number.split("-")[-1]) + 1
            except ValueError:
                seq = InventoryDocument.objects.for_company(company).filter(document_number__startswith=prefix).count() + 1
        return f"{prefix}{seq:04d}"

    @staticmethod
    def _get_allowed_warehouse(*, company: Company, membership: CompanyMembership, warehouse_id) -> Warehouse:
        wh = Warehouse.objects.for_company(company).select_related("branch").filter(id=warehouse_id, is_active=True).first()
        if wh is None:
            raise NotFoundServiceError(code="WAREHOUSE_NOT_FOUND", message="Warehouse not found.")
        if (
            membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH
            and wh.branch_id != membership.assigned_branch_id
        ):
            raise PermissionDeniedError(message="Not allowed to access a warehouse outside your branch.")
        return wh

    @staticmethod
    @transaction.atomic
    def post_opening_stock(
        *,
        company: Company,
        membership: CompanyMembership,
        warehouse_id,
        doc_date: date,
        lines: list[dict],
        notes: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> InventoryDocument:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to post opening stock.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one product line is required.")

        wh = InventoryMovementService._get_allowed_warehouse(
            company=company, membership=membership, warehouse_id=warehouse_id
        )
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        inv_acc = Account.objects.for_company(company).get(system_code="INVENTORY")
        cap_acc = Account.objects.for_company(company).get(system_code="CAPITAL")

        prepared = []
        total_value = ZERO
        for raw in lines:
            prod = Product.objects.for_company(company).filter(id=raw["product_id"], is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message="Active product not found.")
            try:
                qty = validate_positive_decimal(raw["quantity"]).quantize(THREE_PLACES)
                unit_cost = validate_positive_decimal(raw["unit_cost_iqd"]).quantize(TWO_PLACES)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Quantity and unit cost must be positive Decimals.") from exc
            line_total = (qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_value += line_total
            prepared.append((prod, qty, unit_cost, line_total, raw.get("expiry_date"), (raw.get("serial_number") or "").strip()))

        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.OPENING, doc_date=doc_date
        )
        je = JournalEntryService.create_system_entry(
            company=company,
            branch=wh.branch,
            entry_date=doc_date,
            entry_type=JournalEntry.EntryType.OPENING,
            description=notes or f"إدخال مخزني افتتاحي — {wh.name} ({doc_num})",
            source_module="INVENTORY_OPENING",
            source_reference=doc_num,
            lines=[
                {
                    "account_id": str(inv_acc.id),
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": str(total_value),
                    "credit": "0.00",
                    "description": f"{doc_num} — {wh.name}",
                },
                {
                    "account_id": str(cap_acc.id),
                    "movement_type": JournalLine.MovementType.OPENING,
                    "debit": "0.00",
                    "credit": str(total_value),
                    "description": f"{doc_num} — {wh.name}",
                },
            ],
            actor=actor,
            request=request,
        )

        now = timezone.now()
        doc = InventoryDocument.objects.create(
            company=company,
            branch=wh.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.OPENING,
            doc_date=doc_date,
            warehouse=wh,
            status=InventoryDocument.Status.POSTED,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=je,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )
        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=doc,
                    branch=wh.branch,
                    warehouse=wh,
                    product=prod,
                    movement_type=StockMovement.MovementType.OPENING_IN,
                    movement_date=doc_date,
                    quantity_in=qty,
                    quantity_out=ZERO_QTY,
                    unit_cost_iqd=unit_cost,
                    total_cost_iqd=line_total,
                    expiry_date=exp,
                    serial_number=ser,
                    created_by=actor,
                )
                for prod, qty, unit_cost, line_total, exp, ser in prepared
            ]
        )
        AuditService.log(
            action=AuditLog.Action.STOCK_OPENING_POSTED,
            actor=actor,
            company=company,
            branch=wh.branch,
            target_type="InventoryDocument",
            target_id=doc.id,
            metadata={"document_number": doc.document_number, "total_value_iqd": str(total_value), "journal_entry": je.entry_number},
            request=request,
        )
        return doc

    @staticmethod
    @transaction.atomic
    def post_transfer(
        *,
        company: Company,
        membership: CompanyMembership,
        source_warehouse_id,
        destination_warehouse_id,
        doc_date: date,
        lines: list[dict],
        notes: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> InventoryDocument:
        if not membership_has_permission(membership, "inventory.manage"):
            raise PermissionDeniedError(message="Not allowed to transfer stock.")
        if str(source_warehouse_id) == str(destination_warehouse_id):
            raise ValidationServiceError(code="SAME_WAREHOUSE", message="Source and destination warehouses must be different.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one product line is required.")

        src_wh = InventoryMovementService._get_allowed_warehouse(
            company=company, membership=membership, warehouse_id=source_warehouse_id
        )
        dst_wh = InventoryMovementService._get_allowed_warehouse(
            company=company, membership=membership, warehouse_id=destination_warehouse_id
        )

        avg_costs = InventoryAnalyticsService.compute_weighted_average_costs(company=company)
        prepared = []
        for raw in lines:
            prod = Product.objects.for_company(company).filter(id=raw["product_id"], is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message="Active product not found.")
            try:
                qty = validate_positive_decimal(raw["quantity"]).quantize(THREE_PLACES)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Transfer quantity must be a positive Decimal.") from exc

            available = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=src_wh.id, product_id=prod.id
            )
            if qty > available:
                raise ValidationServiceError(
                    code="INSUFFICIENT_STOCK",
                    message=f"Insufficient stock for {prod.code} in {src_wh.name}: available {available}, requested {qty}.",
                )
            unit_cost = avg_costs.get(prod.id, ZERO)
            line_total = (qty * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            prepared.append((prod, qty, unit_cost, line_total))

        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.TRANSFER, doc_date=doc_date
        )
        now = timezone.now()
        total_transfer_value = sum((lt for _, _, _, lt in prepared), ZERO).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)

        # Inter-branch transfers post balanced branch-to-branch GL entries so each branch's GL 1104 matches its stock
        src_je = None
        if src_wh.branch_id != dst_wh.branch_id and total_transfer_value > ZERO:
            ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
            inv_acc = Account.objects.for_company(company).get(system_code="INVENTORY")
            parent_ca = Account.objects.for_company(company).filter(system_code="CURRENT_ASSETS").first()
            ib_acc, _ = Account.objects.get_or_create(
                company=company,
                system_code="INTERBRANCH_TRANSFER",
                defaults={
                    "code": "1199",
                    "name": "تحويلات مخزنية بين الفروع",
                    "parent": parent_ca,
                    "account_type": Account.AccountType.ASSET,
                    "normal_balance": Account.NormalBalance.DEBIT,
                    "is_postable": True,
                    "is_active": True,
                    "is_system": True,
                },
            )
            src_je = JournalEntryService.create_system_entry(
                company=company,
                branch=src_wh.branch,
                entry_date=doc_date,
                currency="IQD",
                entry_type=JournalEntry.EntryType.MANUAL,
                description=f"تحويل مخزني صادر إلى {dst_wh.branch.name} — {doc_num}",
                source_module="INVENTORY",
                source_reference=doc_num,
                lines=[
                    {
                        "account_id": str(ib_acc.id),
                        "movement_type": JournalLine.MovementType.ADJUSTMENT,
                        "debit": str(total_transfer_value),
                        "credit": "0.00",
                        "description": f"{doc_num} — صادر إلى {dst_wh.name}",
                    },
                    {
                        "account_id": str(inv_acc.id),
                        "movement_type": JournalLine.MovementType.ADJUSTMENT,
                        "debit": "0.00",
                        "credit": str(total_transfer_value),
                        "description": f"{doc_num} — خروج من {src_wh.name}",
                    },
                ],
                actor=actor,
                request=request,
            )
            JournalEntryService.create_system_entry(
                company=company,
                branch=dst_wh.branch,
                entry_date=doc_date,
                currency="IQD",
                entry_type=JournalEntry.EntryType.MANUAL,
                description=f"تحويل مخزني وارد من {src_wh.branch.name} — {doc_num}",
                source_module="INVENTORY",
                source_reference=doc_num,
                lines=[
                    {
                        "account_id": str(inv_acc.id),
                        "movement_type": JournalLine.MovementType.ADJUSTMENT,
                        "debit": str(total_transfer_value),
                        "credit": "0.00",
                        "description": f"{doc_num} — دخول إلى {dst_wh.name}",
                    },
                    {
                        "account_id": str(ib_acc.id),
                        "movement_type": JournalLine.MovementType.ADJUSTMENT,
                        "debit": "0.00",
                        "credit": str(total_transfer_value),
                        "description": f"{doc_num} — وارد من {src_wh.name}",
                    },
                ],
                actor=actor,
                request=request,
            )

        doc = InventoryDocument.objects.create(
            company=company,
            branch=src_wh.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.TRANSFER,
            doc_date=doc_date,
            warehouse=src_wh,
            destination_warehouse=dst_wh,
            status=InventoryDocument.Status.POSTED,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=src_je,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )

        movements = []
        for prod, qty, unit_cost, line_total in prepared:
            movements.append(
                StockMovement(
                    company=company,
                    document=doc,
                    branch=src_wh.branch,
                    warehouse=src_wh,
                    product=prod,
                    movement_type=StockMovement.MovementType.TRANSFER_OUT,
                    movement_date=doc_date,
                    quantity_in=ZERO_QTY,
                    quantity_out=qty,
                    unit_cost_iqd=unit_cost,
                    total_cost_iqd=line_total,
                    created_by=actor,
                )
            )
            movements.append(
                StockMovement(
                    company=company,
                    document=doc,
                    branch=dst_wh.branch,
                    warehouse=dst_wh,
                    product=prod,
                    movement_type=StockMovement.MovementType.TRANSFER_IN,
                    movement_date=doc_date,
                    quantity_in=qty,
                    quantity_out=ZERO_QTY,
                    unit_cost_iqd=unit_cost,
                    total_cost_iqd=line_total,
                    created_by=actor,
                )
            )
        StockMovement.objects.bulk_create(movements)

        AuditService.log(
            action=AuditLog.Action.STOCK_TRANSFER_POSTED,
            actor=actor,
            company=company,
            branch=src_wh.branch,
            target_type="InventoryDocument",
            target_id=doc.id,
            metadata={"document_number": doc.document_number, "from": src_wh.code, "to": dst_wh.code},
            request=request,
        )
        return doc

    @staticmethod
    @transaction.atomic
    def post_stocktake_adjustment(
        *,
        company: Company,
        membership: CompanyMembership,
        warehouse_id,
        doc_date: date,
        lines: list[dict],
        notes: str = "",
        reference_key: str = "",
        actor,
        request=None,
    ) -> InventoryDocument:
        if not membership_has_permission(membership, "inventory.approve_adjustment"):
            raise PermissionDeniedError(message="Not allowed to approve stocktake adjustments.")
        if not lines:
            raise ValidationServiceError(code="EMPTY_LINES", message="At least one stocktake line is required.")

        wh = InventoryMovementService._get_allowed_warehouse(
            company=company, membership=membership, warehouse_id=warehouse_id
        )
        avg_costs = InventoryAnalyticsService.compute_weighted_average_costs(company=company)
        ChartOfAccountsService.ensure_default_chart(company=company, actor=actor)
        inv_acc = Account.objects.for_company(company).get(system_code="INVENTORY")
        exp_root = Account.objects.for_company(company).filter(system_code="EXPENSE_ROOT").first()
        exp_acc, _ = Account.objects.get_or_create(
            company=company,
            system_code="INVENTORY_VARIANCE",
            defaults={
                "code": "5106",
                "name": "عجز/زيادة المخزون",
                "parent": exp_root,
                "account_type": Account.AccountType.EXPENSE,
                "normal_balance": Account.NormalBalance.DEBIT,
                "is_postable": True,
                "is_active": True,
                "is_system": True,
            },
        )

        diffs = []
        total_shortage = ZERO
        total_surplus = ZERO

        for raw in lines:
            prod = Product.objects.for_company(company).filter(id=raw["product_id"], is_active=True).first()
            if prod is None:
                raise ValidationServiceError(code="PRODUCT_NOT_FOUND", message="Active product not found.")
            try:
                actual_qty = to_decimal(raw["actual_quantity"]).quantize(THREE_PLACES)
            except ValueError as exc:
                raise ValidationServiceError(code=str(exc), message="Actual quantity must be a valid Decimal.") from exc
            if actual_qty < ZERO_QTY:
                raise ValidationServiceError(code="NEGATIVE_QUANTITY", message="Actual quantity cannot be negative.")

            book_qty = InventoryAnalyticsService.get_warehouse_product_qty(
                company=company, warehouse_id=wh.id, product_id=prod.id
            )
            diff = (actual_qty - book_qty).quantize(THREE_PLACES)
            if diff == ZERO_QTY:
                continue

            unit_cost = avg_costs.get(prod.id, ZERO)
            abs_val = (abs(diff) * unit_cost).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if diff < ZERO_QTY:
                total_shortage += abs_val
            else:
                total_surplus += abs_val
            diffs.append((prod, diff, unit_cost, abs_val))

        if not diffs:
            raise ValidationServiceError(code="NO_DIFFERENCE", message="No stocktake differences to adjust.")

        doc_num = InventoryMovementService._next_doc_number(
            company=company, doc_type=InventoryDocument.DocType.ADJUSTMENT, doc_date=doc_date
        )

        je_lines = []
        if total_shortage > ZERO:
            je_lines.append(
                {
                    "account_id": str(exp_acc.id),
                    "movement_type": JournalLine.MovementType.ADJUSTMENT,
                    "debit": str(total_shortage),
                    "credit": "0.00",
                    "description": f"عجز جرد {doc_num} — {wh.name}",
                }
            )
            je_lines.append(
                {
                    "account_id": str(inv_acc.id),
                    "movement_type": JournalLine.MovementType.ADJUSTMENT,
                    "debit": "0.00",
                    "credit": str(total_shortage),
                    "description": f"عجز جرد {doc_num} — {wh.name}",
                }
            )
        if total_surplus > ZERO:
            je_lines.append(
                {
                    "account_id": str(inv_acc.id),
                    "movement_type": JournalLine.MovementType.ADJUSTMENT,
                    "debit": str(total_surplus),
                    "credit": "0.00",
                    "description": f"زيادة جرد {doc_num} — {wh.name}",
                }
            )
            je_lines.append(
                {
                    "account_id": str(exp_acc.id),
                    "movement_type": JournalLine.MovementType.ADJUSTMENT,
                    "debit": "0.00",
                    "credit": str(total_surplus),
                    "description": f"زيادة جرد {doc_num} — {wh.name}",
                }
            )

        je = None
        if je_lines:
            je = JournalEntryService.create_system_entry(
                company=company,
                branch=wh.branch,
                entry_date=doc_date,
                entry_type=JournalEntry.EntryType.MANUAL,
                description=notes or f"تسوية جرد مخزني — {wh.name} ({doc_num})",
                source_module="INVENTORY_ADJUSTMENT",
                source_reference=doc_num,
                lines=je_lines,
                actor=actor,
                request=request,
            )

        now = timezone.now()
        doc = InventoryDocument.objects.create(
            company=company,
            branch=wh.branch,
            document_number=doc_num,
            doc_type=InventoryDocument.DocType.ADJUSTMENT,
            doc_date=doc_date,
            warehouse=wh,
            status=InventoryDocument.Status.POSTED,
            notes=(notes or "").strip(),
            reference_key=(reference_key or "").strip(),
            journal_entry=je,
            created_by=actor,
            approved_by=actor,
            approved_at=now,
        )

        StockMovement.objects.bulk_create(
            [
                StockMovement(
                    company=company,
                    document=doc,
                    branch=wh.branch,
                    warehouse=wh,
                    product=prod,
                    movement_type=(
                        StockMovement.MovementType.ADJUSTMENT_OUT
                        if diff < ZERO_QTY
                        else StockMovement.MovementType.ADJUSTMENT_IN
                    ),
                    movement_date=doc_date,
                    quantity_in=diff if diff > ZERO_QTY else ZERO_QTY,
                    quantity_out=abs(diff) if diff < ZERO_QTY else ZERO_QTY,
                    unit_cost_iqd=unit_cost,
                    total_cost_iqd=abs_val,
                    created_by=actor,
                )
                for prod, diff, unit_cost, abs_val in diffs
            ]
        )

        AuditService.log(
            action=AuditLog.Action.STOCK_ADJUSTMENT_POSTED,
            actor=actor,
            company=company,
            branch=wh.branch,
            target_type="InventoryDocument",
            target_id=doc.id,
            metadata={
                "document_number": doc.document_number,
                "shortage_iqd": str(total_shortage),
                "surplus_iqd": str(total_surplus),
                "journal_entry": je.entry_number if je else None,
            },
            request=request,
        )
        return doc

    @staticmethod
    def list_movements(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id=None,
        warehouse_id=None,
        movement_type: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_ids: set | None = None,
    ):
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view stock movements.")
        qs = (
            StockMovement.objects.for_company(company)
            .select_related("document", "document__journal_entry", "warehouse", "branch", "product", "created_by")
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        if membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(branch_id=membership.assigned_branch_id)
        if product_id:
            qs = qs.filter(product_id=product_id)
        if warehouse_id:
            qs = qs.filter(warehouse_id=warehouse_id)
        if movement_type:
            qs = qs.filter(movement_type=movement_type)
        if date_from:
            qs = qs.filter(movement_date__gte=date_from)
        if date_to:
            qs = qs.filter(movement_date__lte=date_to)
        return qs.order_by("-movement_date", "-created_at")[:200]

    @staticmethod
    def list_documents(
        *,
        company: Company,
        membership: CompanyMembership,
        doc_type: str,
        branch_ids: set | None = None,
    ) -> list[dict]:
        if not membership_has_permission(membership, "inventory.view"):
            raise PermissionDeniedError(message="Not allowed to view inventory documents.")
        qs = (
            InventoryDocument.objects.for_company(company)
            .filter(doc_type=doc_type)
            .select_related("branch", "warehouse", "destination_warehouse", "journal_entry", "created_by")
            .prefetch_related("movements__product")
            .order_by("-doc_date", "-created_at")
        )
        if branch_ids is not None:
            qs = qs.filter(
                Q(branch_id__in=branch_ids)
                | Q(destination_warehouse__branch_id__in=branch_ids)
            )
        elif membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            qs = qs.filter(
                Q(branch_id=membership.assigned_branch_id)
                | Q(destination_warehouse__branch_id=membership.assigned_branch_id)
            )

        out = []
        for doc in qs[:100]:
            moves = list(doc.movements.all())
            # For transfers, list TRANSFER_OUT legs once per product; for adjustments, list all diffs
            if doc_type == InventoryDocument.DocType.TRANSFER:
                display_moves = [m for m in moves if m.movement_type == StockMovement.MovementType.TRANSFER_OUT]
            else:
                display_moves = moves
            total_val = ZERO
            lines = []
            for m in display_moves:
                is_in = (m.quantity_in or ZERO_QTY) > ZERO_QTY
                qty = m.quantity_in if is_in else m.quantity_out
                signed_qty = qty if is_in else -qty
                cost = (m.total_cost_iqd or ZERO).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                if doc_type == InventoryDocument.DocType.ADJUSTMENT:
                    total_val += cost if is_in else -cost
                else:
                    total_val += cost
                lines.append(
                    {
                        "id": str(m.id),
                        "product_id": str(m.product_id),
                        "product_code": m.product.code,
                        "product_name": m.product.name,
                        "quantity": str((signed_qty if doc_type == InventoryDocument.DocType.ADJUSTMENT else qty).quantize(THREE_PLACES)),
                        "unit_cost_iqd": str((m.unit_cost_iqd or ZERO).quantize(TWO_PLACES)),
                        "total_cost_iqd": str(cost),
                        "direction": "IN" if is_in else "OUT",
                    }
                )
            out.append(
                {
                    "id": str(doc.id),
                    "document_number": doc.document_number,
                    "doc_type": doc.doc_type,
                    "doc_date": doc.doc_date.isoformat(),
                    "status": doc.status,
                    "branch_name": doc.branch.name,
                    "warehouse_id": str(doc.warehouse_id),
                    "warehouse_name": doc.warehouse.name,
                    "destination_warehouse_id": str(doc.destination_warehouse_id) if doc.destination_warehouse_id else None,
                    "destination_warehouse_name": doc.destination_warehouse.name if doc.destination_warehouse else None,
                    "notes": doc.notes,
                    "journal_entry_id": str(doc.journal_entry_id) if doc.journal_entry_id else None,
                    "journal_entry_number": doc.journal_entry.entry_number if doc.journal_entry else None,
                    "created_by_name": doc.created_by.full_name if doc.created_by else "",
                    "total_value_iqd": str(total_val.quantize(TWO_PLACES)),
                    "lines": lines,
                }
            )
        return out
