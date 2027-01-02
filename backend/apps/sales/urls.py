from django.urls import path
from apps.contacts.voucher_views import make_discount_voucher_views
from apps.sales.views import (
    CustomerLastPricesView,
    CustomerReceiptListCreateView,
    QuotationConvertView,
    QuotationListCreateView,
    SalesCatalogView,
    SalesInvoiceCancelView,
    SalesInvoiceDetailView,
    SalesInvoiceListCreateView,
    SalesInvoicePostView,
    SalesReturnDetailView,
    SalesReturnListCreateView,
)

(
    SalesDiscountVoucherListCreateView,
    SalesDiscountVoucherPreviewView,
    SalesDiscountVoucherPostView,
    SalesDiscountVoucherCancelView,
) = make_discount_voucher_views("SALES")

urlpatterns = [
    path("catalog/", SalesCatalogView.as_view(), name="sales-catalog"),
    path("customer-last-prices/", CustomerLastPricesView.as_view(), name="sales-customer-last-prices"),
    path("invoices/", SalesInvoiceListCreateView.as_view(), name="sales-invoices"),
    path("invoices/<uuid:invoice_id>/", SalesInvoiceDetailView.as_view(), name="sales-invoice-detail"),
    path("invoices/<uuid:invoice_id>/post/", SalesInvoicePostView.as_view(), name="sales-invoice-post"),
    path("invoices/<uuid:invoice_id>/cancel/", SalesInvoiceCancelView.as_view(), name="sales-invoice-cancel"),
    path("returns/", SalesReturnListCreateView.as_view(), name="sales-returns"),
    path("returns/<uuid:return_id>/", SalesReturnDetailView.as_view(), name="sales-return-detail"),
    path("quotations/", QuotationListCreateView.as_view(), name="sales-quotations"),
    path("quotations/<uuid:quotation_id>/convert/", QuotationConvertView.as_view(), name="sales-quotation-convert"),
    path("receipts/", CustomerReceiptListCreateView.as_view(), name="sales-receipts"),
    path("discount-vouchers/", SalesDiscountVoucherListCreateView.as_view(), name="sales-discount-vouchers"),
    path("discount-vouchers/preview/", SalesDiscountVoucherPreviewView.as_view(), name="sales-discount-vouchers-preview"),
    path("discount-vouchers/<uuid:voucher_id>/post/", SalesDiscountVoucherPostView.as_view(), name="sales-discount-vouchers-post"),
    path("discount-vouchers/<uuid:voucher_id>/cancel/", SalesDiscountVoucherCancelView.as_view(), name="sales-discount-vouchers-cancel"),
]
