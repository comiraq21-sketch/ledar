from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import require_tenant_permission
from apps.inventory.models import UnitOfMeasure
from apps.inventory.serializers import (
    CategoryCreateSerializer,
    CategorySerializer,
    InventoryDocumentOutputSerializer,
    OpeningStockSerializer,
    ProductCreateSerializer,
    ProductUpdateSerializer,
    StockMovementOutputSerializer,
    StocktakeAdjustmentSerializer,
    TransferSerializer,
    UnitOfMeasureSerializer,
    WarehouseCreateSerializer,
)
from apps.inventory.services import (
    CategoryService,
    InventoryAnalyticsService,
    InventoryMovementService,
    InventorySetupService,
    ProductService,
    WarehouseService,
)


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class UnitListView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        InventorySetupService.ensure_defaults(company=request.tenant_company)
        units = UnitOfMeasure.objects.for_company(request.tenant_company).filter(is_active=True)
        return Response(UnitOfMeasureSerializer(units, many=True).data)


class CategoryListCreateView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        cats = CategoryService.list_categories(
            company=request.tenant_company, membership=request.tenant_membership
        )
        return Response(CategorySerializer(cats, many=True).data)

    def post(self, request):
        s = CategoryCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        cat = CategoryService.create_category(
            company=request.tenant_company,
            membership=request.tenant_membership,
            code=s.validated_data["code"],
            name=s.validated_data["name"],
        )
        return Response(CategorySerializer(cat).data, status=status.HTTP_201_CREATED)


class WarehouseListCreateView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        data = WarehouseService.list_warehouses_with_stats(
            company=request.tenant_company, membership=request.tenant_membership
        )
        return Response(data)

    def post(self, request):
        s = WarehouseCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        wh = WarehouseService.create_warehouse(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=d["branch_id"],
            code=d["code"],
            name=d["name"],
            actor=request.user,
            request=request,
        )
        return Response(
            {"id": str(wh.id), "code": wh.code, "name": wh.name, "branch_id": str(wh.branch_id)},
            status=status.HTTP_201_CREATED,
        )


class ProductListCreateView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        raw_active = request.query_params.get("is_active")
        is_active = None if raw_active in (None, "") else raw_active.lower() == "true"
        data = ProductService.list_products_with_stock(
            company=request.tenant_company,
            membership=request.tenant_membership,
            search=request.query_params.get("search") or None,
            category_id=request.query_params.get("category_id") or None,
            warehouse_id=request.query_params.get("warehouse_id") or None,
            is_active=is_active,
        )
        return Response(data)

    def post(self, request):
        s = ProductCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        product = ProductService.create_product(
            company=request.tenant_company,
            membership=request.tenant_membership,
            data=s.validated_data,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(
            {"id": str(product.id), "code": product.code, "name": product.name},
            status=status.HTTP_201_CREATED,
        )


class ProductDetailView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def patch(self, request, product_id):
        s = ProductUpdateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        product = ProductService.update_product(
            company=request.tenant_company,
            membership=request.tenant_membership,
            product_id=product_id,
            data=s.validated_data,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response({"id": str(product.id), "code": product.code, "name": product.name, "is_active": product.is_active})

    def delete(self, request, product_id):
        ProductService.delete_product(
            company=request.tenant_company,
            membership=request.tenant_membership,
            product_id=product_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class OpeningStockView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def post(self, request):
        s = OpeningStockSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        doc = InventoryMovementService.post_opening_stock(
            company=request.tenant_company,
            membership=request.tenant_membership,
            warehouse_id=d["warehouse_id"],
            doc_date=d["doc_date"],
            lines=d["lines"],
            notes=d.get("notes", ""),
            actor=request.user,
            request=request,
        )
        return Response(InventoryDocumentOutputSerializer(doc).data, status=status.HTTP_201_CREATED)


class TransferView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def post(self, request):
        s = TransferSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        doc = InventoryMovementService.post_transfer(
            company=request.tenant_company,
            membership=request.tenant_membership,
            source_warehouse_id=d["source_warehouse_id"],
            destination_warehouse_id=d["destination_warehouse_id"],
            doc_date=d["doc_date"],
            lines=d["lines"],
            notes=d.get("notes", ""),
            actor=request.user,
            request=request,
        )
        return Response(InventoryDocumentOutputSerializer(doc).data, status=status.HTTP_201_CREATED)


class StocktakeAdjustmentView(APIView):
    permission_classes = [require_tenant_permission("inventory.approve_adjustment")]

    def post(self, request):
        s = StocktakeAdjustmentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        doc = InventoryMovementService.post_stocktake_adjustment(
            company=request.tenant_company,
            membership=request.tenant_membership,
            warehouse_id=d["warehouse_id"],
            doc_date=d["doc_date"],
            lines=d["lines"],
            notes=d.get("notes", ""),
            actor=request.user,
            request=request,
        )
        return Response(InventoryDocumentOutputSerializer(doc).data, status=status.HTTP_201_CREATED)


class StockMovementListView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        moves = InventoryMovementService.list_movements(
            company=request.tenant_company,
            membership=request.tenant_membership,
            product_id=request.query_params.get("product_id") or None,
            warehouse_id=request.query_params.get("warehouse_id") or None,
            movement_type=request.query_params.get("movement_type") or None,
            date_from=_parse_date(request.query_params.get("date_from")),
            date_to=_parse_date(request.query_params.get("date_to")),
        )
        return Response(StockMovementOutputSerializer(moves, many=True).data)


class LowStockAlertsView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        alerts = InventoryAnalyticsService.get_low_stock_alerts(
            company=request.tenant_company, membership=request.tenant_membership
        )
        return Response(alerts)
