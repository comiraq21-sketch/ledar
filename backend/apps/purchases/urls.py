from django.urls import path
from apps.contacts.voucher_views import make_discount_voucher_views
from apps.purchases.views import (
    PurchaseCatalogView,
    PurchaseInvoiceCancelView,
    PurchaseInvoiceDetailView,
    PurchaseInvoiceListCreateView,
    PurchaseInvoicePostView,
    PurchaseReturnDetailView,
    PurchaseReturnListCreateView,
    PurchaseSupplierLastPricesView,
    SupplierPaymentListCreateView,
)

(
    PurchaseDiscountVoucherListCreateView,
    PurchaseDiscountVoucherPreviewView,
    PurchaseDiscountVoucherPostView,
    PurchaseDiscountVoucherCancelView,
) = make_discount_voucher_views("PURCHASES")

urlpatterns = [
    path("catalog/", PurchaseCatalogView.as_view(), name="purchases-catalog"),
    path("supplier-last-prices/", PurchaseSupplierLastPricesView.as_view(), name="purchases-supplier-last-prices"),
    path("invoices/", PurchaseInvoiceListCreateView.as_view(), name="purchases-invoices"),
    path("invoices/<uuid:invoice_id>/", PurchaseInvoiceDetailView.as_view(), name="purchases-invoice-detail"),
    path("invoices/<uuid:invoice_id>/post/", PurchaseInvoicePostView.as_view(), name="purchases-invoice-post"),
    path("invoices/<uuid:invoice_id>/cancel/", PurchaseInvoiceCancelView.as_view(), name="purchases-invoice-cancel"),
    path("returns/", PurchaseReturnListCreateView.as_view(), name="purchases-returns"),
    path("returns/<uuid:return_id>/", PurchaseReturnDetailView.as_view(), name="purchases-return-detail"),
    path("payments/", SupplierPaymentListCreateView.as_view(), name="purchases-payments"),
    path("discount-vouchers/", PurchaseDiscountVoucherListCreateView.as_view(), name="purchases-discount-vouchers"),
    path("discount-vouchers/preview/", PurchaseDiscountVoucherPreviewView.as_view(), name="purchases-discount-vouchers-preview"),
    path("discount-vouchers/<uuid:voucher_id>/post/", PurchaseDiscountVoucherPostView.as_view(), name="purchases-discount-vouchers-post"),
    path("discount-vouchers/<uuid:voucher_id>/cancel/", PurchaseDiscountVoucherCancelView.as_view(), name="purchases-discount-vouchers-cancel"),
]
