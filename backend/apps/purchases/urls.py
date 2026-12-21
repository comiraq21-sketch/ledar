from django.urls import path
from apps.purchases.views import (
    PurchaseCatalogView,
    PurchaseInvoiceCancelView,
    PurchaseInvoiceDetailView,
    PurchaseInvoiceListCreateView,
    PurchaseInvoicePostView,
    PurchaseReturnListCreateView,
    SupplierPaymentListCreateView,
)

urlpatterns = [
    path("catalog/", PurchaseCatalogView.as_view(), name="purchases-catalog"),
    path("invoices/", PurchaseInvoiceListCreateView.as_view(), name="purchases-invoices"),
    path("invoices/<uuid:invoice_id>/", PurchaseInvoiceDetailView.as_view(), name="purchases-invoice-detail"),
    path("invoices/<uuid:invoice_id>/post/", PurchaseInvoicePostView.as_view(), name="purchases-invoice-post"),
    path("invoices/<uuid:invoice_id>/cancel/", PurchaseInvoiceCancelView.as_view(), name="purchases-invoice-cancel"),
    path("returns/", PurchaseReturnListCreateView.as_view(), name="purchases-returns"),
    path("payments/", SupplierPaymentListCreateView.as_view(), name="purchases-payments"),
]
