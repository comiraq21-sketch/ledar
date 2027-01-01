from django.urls import path
from apps.inventory.views import (
    CategoryDetailView,
    CategoryListCreateView,
    LowStockAlertsView,
    OpeningStockView,
    ProductDetailView,
    ProductImageView,
    ProductListCreateView,
    StockMovementListView,
    StocktakeAdjustmentView,
    TransferView,
    UnitDetailView,
    UnitListView,
    WarehouseDetailView,
    WarehouseListCreateView,
)

urlpatterns = [
    path("units/", UnitListView.as_view(), name="inventory-units"),
    path("units/<uuid:unit_id>/", UnitDetailView.as_view(), name="inventory-unit-detail"),
    path("categories/", CategoryListCreateView.as_view(), name="inventory-categories"),
    path("categories/<uuid:category_id>/", CategoryDetailView.as_view(), name="inventory-category-detail"),
    path("warehouses/", WarehouseListCreateView.as_view(), name="inventory-warehouses"),
    path("warehouses/<uuid:warehouse_id>/", WarehouseDetailView.as_view(), name="inventory-warehouse-detail"),
    path("products/", ProductListCreateView.as_view(), name="inventory-products"),
    path("products/<uuid:product_id>/", ProductDetailView.as_view(), name="inventory-product-detail"),
    path("products/<uuid:product_id>/image/", ProductImageView.as_view(), name="inventory-product-image"),
    path("opening/", OpeningStockView.as_view(), name="inventory-opening"),
    path("transfers/", TransferView.as_view(), name="inventory-transfers"),
    path("adjustments/", StocktakeAdjustmentView.as_view(), name="inventory-adjustments"),
    path("movements/", StockMovementListView.as_view(), name="inventory-movements"),
    path("alerts/", LowStockAlertsView.as_view(), name="inventory-alerts"),
]
