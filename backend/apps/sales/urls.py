from django.urls import path
from apps.sales.views import (
    CustomerReceiptListCreateView,
    QuotationConvertView,
    QuotationListCreateView,
    SalesCatalogView,
    SalesInvoiceCancelView,
    SalesInvoiceDetailView,
    SalesInvoiceListCreateView,
    SalesInvoicePostView,
    SalesReturnListCreateView,
)

urlpatterns = [
    path("catalog/", SalesCatalogView.as_view(), name="sales-catalog"),
    path("invoices/", SalesInvoiceListCreateView.as_view(), name="sales-invoices"),
    path("invoices/<uuid:invoice_id>/", SalesInvoiceDetailView.as_view(), name="sales-invoice-detail"),
    path("invoices/<uuid:invoice_id>/post/", SalesInvoicePostView.as_view(), name="sales-invoice-post"),
    path("invoices/<uuid:invoice_id>/cancel/", SalesInvoiceCancelView.as_view(), name="sales-invoice-cancel"),
    path("returns/", SalesReturnListCreateView.as_view(), name="sales-returns"),
    path("quotations/", QuotationListCreateView.as_view(), name="sales-quotations"),
    path("quotations/<uuid:quotation_id>/convert/", QuotationConvertView.as_view(), name="sales-quotation-convert"),
    path("receipts/", CustomerReceiptListCreateView.as_view(), name="sales-receipts"),
]
