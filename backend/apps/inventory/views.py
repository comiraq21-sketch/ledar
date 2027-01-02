from datetime import date
from django.http import HttpResponse
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.core.permissions import (
    require_any_tenant_permission,
    require_tenant_permission,
    resolve_request_branch_ids,
)
from apps.inventory.models import Product, UnitOfMeasure
from apps.inventory.serializers import (
    CategoryCreateSerializer,
    CategorySerializer,
    CategoryUpdateSerializer,
    InventoryDocumentOutputSerializer,
    OpeningStockSerializer,
    ProductCreateSerializer,
    ProductUpdateSerializer,
    StockMovementOutputSerializer,
    StocktakeAdjustmentSerializer,
    TransferSerializer,
    UnitCreateSerializer,
    UnitOfMeasureSerializer,
    UnitUpdateSerializer,
    WarehouseCreateSerializer,
)
from apps.inventory.services import (
    CategoryService,
    InventoryAnalyticsService,
    InventoryMovementService,
    InventorySetupService,
    ProductService,
    UnitService,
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
        units = UnitService.list_units(company=request.tenant_company, membership=request.tenant_membership)
        return Response(UnitOfMeasureSerializer(units, many=True).data)

    def post(self, request):
        s = UnitCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        unit = UnitService.create_unit(
            company=request.tenant_company,
            membership=request.tenant_membership,
            code=s.validated_data["code"],
            name=s.validated_data["name"],
        )
        return Response(UnitOfMeasureSerializer(unit).data, status=status.HTTP_201_CREATED)


class UnitDetailView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def patch(self, request, unit_id):
        s = UnitUpdateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        unit = UnitService.update_unit(
            company=request.tenant_company,
            membership=request.tenant_membership,
            unit_id=unit_id,
            data=s.validated_data,
        )
        return Response(UnitOfMeasureSerializer(unit).data)

    def delete(self, request, unit_id):
        UnitService.delete_unit(
            company=request.tenant_company,
            membership=request.tenant_membership,
            unit_id=unit_id,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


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


class CategoryDetailView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def patch(self, request, category_id):
        s = CategoryUpdateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        cat = CategoryService.update_category(
            company=request.tenant_company,
            membership=request.tenant_membership,
            category_id=category_id,
            data=s.validated_data,
        )
        return Response(CategorySerializer(cat).data)

    def delete(self, request, category_id):
        CategoryService.delete_category(
            company=request.tenant_company,
            membership=request.tenant_membership,
            category_id=category_id,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class WarehouseDetailView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def patch(self, request, warehouse_id):
        from apps.audit.services import AuditService
        from apps.inventory.models import Warehouse

        wh = Warehouse.objects.for_company(request.tenant_company).filter(id=warehouse_id).first()
        if not wh:
            raise ValidationServiceError(code="NOT_FOUND", message="المخزن غير موجود.")
        body = request.data or {}
        if "name" in body and str(body["name"]).strip():
            wh.name = str(body["name"]).strip()
        if "code" in body and str(body["code"]).strip():
            wh.code = str(body["code"]).strip().upper()
        wh.save(update_fields=["name", "code", "updated_at"])
        AuditService.log(
            company=request.tenant_company,
            actor=request.user,
            action="WAREHOUSE_UPDATED",
            target=wh,
            metadata={"code": wh.code, "name": wh.name},
            request=request,
        )
        return Response({"id": str(wh.id), "code": wh.code, "name": wh.name, "branch_id": str(wh.branch_id)})

    def delete(self, request, warehouse_id):
        res = WarehouseService.delete_warehouse(
            company=request.tenant_company,
            membership=request.tenant_membership,
            warehouse_id=warehouse_id,
            actor=request.user,
            request=request,
        )
        return Response(res)


class InventoryDocumentDetailView(APIView):
    permission_classes = [require_tenant_permission("inventory.manage")]

    def delete(self, request, doc_id):
        from django.db import transaction
        from apps.accounting.services import JournalEntryService
        from apps.audit.services import AuditService
        from apps.inventory.models import InventoryDocument, StockMovement

        doc = InventoryDocument.objects.for_company(request.tenant_company).filter(id=doc_id).first()
        if not doc:
            raise ValidationServiceError(code="NOT_FOUND", message="المستند المخزني غير موجود.")
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "عكس مستند مخزني").strip()
        with transaction.atomic():
            if doc.journal_entry_id:
                try:
                    JournalEntryService.reverse_entry(
                        company=request.tenant_company,
                        membership=request.tenant_membership,
                        entry_id=doc.journal_entry_id,
                        description=f"عكس مستند {doc.document_number}: {reason}",
                        actor=request.user,
                        request=request,
                    )
                except Exception:
                    pass
            # Create offsetting stock movements to restore exact warehouse quantities
            orig_moves = list(StockMovement.objects.for_company(request.tenant_company).filter(document=doc))
            for mv in orig_moves:
                StockMovement.objects.create(
                    company=request.tenant_company,
                    document=doc,
                    warehouse=mv.warehouse,
                    product=mv.product,
                    movement_date=mv.movement_date,
                    movement_type=mv.movement_type,
                    quantity_in=mv.quantity_out,
                    quantity_out=mv.quantity_in,
                    unit_cost_iqd=mv.unit_cost_iqd,
                    total_cost_iqd=mv.total_cost_iqd,
                )
            doc.notes = f"[ملغى/معكوس: {reason}] {doc.notes}".strip()
            doc.save(update_fields=["notes", "updated_at"])
            AuditService.log(
                company=request.tenant_company,
                actor=request.user,
                action="INVENTORY_DOCUMENT_REVERSED",
                target=doc,
                metadata={"document_number": doc.document_number, "doc_type": doc.doc_type, "reason": reason},
                request=request,
            )
        return Response({"status": "REVERSED", "document_number": doc.document_number})


class WarehouseListCreateView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        data = WarehouseService.list_warehouses_with_stats(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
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


class ProductNextIdentifiersView(APIView):
    permission_classes = [require_any_tenant_permission("inventory.manage", "inventory.view")]

    def get(self, request):
        data = ProductService.get_next_identifiers(
            company=request.tenant_company,
            membership=request.tenant_membership,
        )
        return Response(data)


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
            branch_ids=resolve_request_branch_ids(request),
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


class ProductImageView(APIView):
    parser_classes = [MultiPartParser, FormParser]

    def get_permissions(self):
        if self.request.method == "GET":
            return [
                require_any_tenant_permission(
                    "inventory.view",
                    "sales.view",
                    "sales.view_quantities_only",
                    "purchases.view",
                )()
            ]
        return [require_tenant_permission("inventory.manage")()]

    def get(self, request, product_id):
        product = (
            Product.objects.for_company(request.tenant_company)
            .filter(id=product_id)
            .only("id", "image_data", "image_content_type", "image_updated_at")
            .first()
        )
        if product is None or not product.image_data:
            raise NotFoundServiceError(code="IMAGE_NOT_FOUND", message="Product image not found.")
        resp = HttpResponse(bytes(product.image_data), content_type=product.image_content_type or "image/webp")
        resp["Cache-Control"] = "private, max-age=3600"
        return resp

    def post(self, request, product_id):
        uploaded = request.FILES.get("image")
        if uploaded is None:
            raise ValidationServiceError(code="IMAGE_REQUIRED", message="Image file is required.")
        raw = uploaded.read()
        product = ProductService.set_product_image(
            company=request.tenant_company,
            membership=request.tenant_membership,
            product_id=product_id,
            raw_bytes=raw,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response({"id": str(product.id), "image_url": product.image_url})

    def delete(self, request, product_id):
        product = ProductService.delete_product_image(
            company=request.tenant_company,
            membership=request.tenant_membership,
            product_id=product_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response({"id": str(product.id), "image_url": product.image_url})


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
    def get_permissions(self):
        if self.request.method == "GET":
            return [require_tenant_permission("inventory.view")()]
        return [require_tenant_permission("inventory.manage")()]

    def get(self, request):
        docs = InventoryMovementService.list_documents(
            company=request.tenant_company,
            membership=request.tenant_membership,
            doc_type="TRANSFER",
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(docs)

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
    def get_permissions(self):
        if self.request.method == "GET":
            return [require_tenant_permission("inventory.view")()]
        return [require_tenant_permission("inventory.approve_adjustment")()]

    def get(self, request):
        docs = InventoryMovementService.list_documents(
            company=request.tenant_company,
            membership=request.tenant_membership,
            doc_type="ADJUSTMENT",
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(docs)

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
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(StockMovementOutputSerializer(moves, many=True).data)


class LowStockAlertsView(APIView):
    permission_classes = [require_tenant_permission("inventory.view")]

    def get(self, request):
        alerts = InventoryAnalyticsService.get_low_stock_alerts(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(alerts)
