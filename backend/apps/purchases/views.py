from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import require_tenant_permission, resolve_request_branch_ids
from apps.purchases.models import PurchaseReturn
from apps.purchases.services import (
    PurchaseCatalogService,
    PurchaseInvoiceService,
    PurchaseReturnService,
    SupplierPaymentService,
)
from apps.tenants.models import Currency


def _parse_date(raw: str | None) -> date:
    if not raw:
        return date.today()
    try:
        return date.fromisoformat(str(raw))
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class PurchaseCatalogView(APIView):
    permission_classes = [require_tenant_permission("purchases.view")]

    def get(self, request):
        data = PurchaseCatalogService.get_catalog(
            company=request.tenant_company,
            membership=request.tenant_membership,
            active_branch=request.tenant_branch,
            branch_id=request.query_params.get("branch_id"),
            warehouse_id=request.query_params.get("warehouse_id"),
            search=request.query_params.get("search"),
        )
        return Response(data)


class PurchaseSupplierLastPricesView(APIView):
    permission_classes = [require_tenant_permission("purchases.view")]

    def get(self, request):
        data = PurchaseCatalogService.get_supplier_last_prices(
            company=request.tenant_company,
            membership=request.tenant_membership,
            supplier_name=request.query_params.get("supplier_name", ""),
        )
        return Response(data)


class PurchaseInvoiceListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("purchases.manage")()]
        return [require_tenant_permission("purchases.view")()]

    def get(self, request):
        data = PurchaseInvoiceService.list_invoices(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
            status=request.query_params.get("status"),
            search=request.query_params.get("search"),
            date_from=request.query_params.get("date_from"),
            date_to=request.query_params.get("date_to"),
        )
        return Response(data)

    def post(self, request):
        body = request.data or {}
        raw_due = body.get("due_date")
        inv = PurchaseInvoiceService.create_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_date=_parse_date(body.get("invoice_date")),
            due_date=_parse_date(raw_due) if raw_due else None,
            supplier_name=body.get("supplier_name", ""),
            supplier_invoice_number=body.get("supplier_invoice_number", ""),
            lines=body.get("lines") or [],
            branch_id=body.get("branch_id"),
            warehouse_id=body.get("warehouse_id"),
            currency=body.get("currency", Currency.IQD),
            exchange_rate=body.get("exchange_rate"),
            payment_mode=body.get("payment_mode"),
            cash_account_id=body.get("cash_account_id"),
            discount_amount=body.get("discount_amount", "0.00"),
            extra_charges=body.get("extra_charges") or [],
            paid_amount=body.get("paid_amount", "0.00"),
            auto_post=bool(body.get("auto_post", True)),
            notes=body.get("notes", ""),
            internal_notes=body.get("internal_notes", ""),
            attachments=body.get("attachments") or [],
            reference_key=body.get("reference_key", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        detail = PurchaseInvoiceService.get_invoice_detail(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=inv.id,
        )
        return Response(detail, status=status.HTTP_201_CREATED)


class PurchaseInvoiceDetailView(APIView):
    def get_permissions(self):
        if self.request.method in ("PUT", "PATCH", "DELETE"):
            return [require_tenant_permission("purchases.manage")()]
        return [require_tenant_permission("purchases.view")()]

    def get(self, request, invoice_id):
        detail = PurchaseInvoiceService.get_invoice_detail(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
        )
        return Response(detail)

    def put(self, request, invoice_id):
        raise ValidationServiceError(
            code="POSTED_INVOICE_IMMUTABLE",
            message="Purchase invoices cannot be edited directly once posted; cancel or create a return instead.",
        )

    def patch(self, request, invoice_id):
        raise ValidationServiceError(
            code="POSTED_INVOICE_IMMUTABLE",
            message="Purchase invoices cannot be edited directly once posted; cancel or create a return instead.",
        )

    def delete(self, request, invoice_id):
        detail = PurchaseInvoiceService.get_invoice_detail(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
        )
        if detail.get("status") == "DRAFT":
            PurchaseInvoiceService.delete_or_reject_invoice(
                company=request.tenant_company,
                membership=request.tenant_membership,
                invoice_id=invoice_id,
            )
            return Response(status=status.HTTP_204_NO_CONTENT)
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "حذف فاتورة الشراء مع عكس القيد والمخزون").strip()
        inv = PurchaseInvoiceService.cancel_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            reason=reason,
            actor=request.user,
            request=request,
        )
        return Response(
            PurchaseInvoiceService.get_invoice_detail(
                company=request.tenant_company,
                membership=request.tenant_membership,
                invoice_id=inv.id,
            )
        )


class PurchaseInvoicePostView(APIView):
    permission_classes = [require_tenant_permission("purchases.manage")]

    def post(self, request, invoice_id):
        inv = PurchaseInvoiceService.post_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            actor=request.user,
            request=request,
        )
        detail = PurchaseInvoiceService.get_invoice_detail(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=inv.id,
        )
        return Response(detail)


class PurchaseInvoiceCancelView(APIView):
    permission_classes = [require_tenant_permission("purchases.cancel")]

    def post(self, request, invoice_id):
        inv = PurchaseInvoiceService.cancel_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            reason=(request.data or {}).get("reason", ""),
            actor=request.user,
            request=request,
        )
        detail = PurchaseInvoiceService.get_invoice_detail(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=inv.id,
        )
        return Response(detail)


class PurchaseReturnDetailView(APIView):
    permission_classes = [require_tenant_permission("purchases.return")]

    def delete(self, request, return_id):
        from django.db import transaction
        from apps.accounting.services import JournalEntryService
        from apps.audit.services import AuditService
        from apps.purchases.models import PurchaseReturn

        ret = PurchaseReturn.objects.for_company(request.tenant_company).filter(id=return_id).first()
        if not ret:
            raise ValidationServiceError(code="NOT_FOUND", message="مرتجع المشتريات غير موجود.")
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "عكس مرتجع مشتريات").strip()
        with transaction.atomic():
            if ret.journal_entry_id:
                try:
                    JournalEntryService.reverse_entry(
                        company=request.tenant_company,
                        membership=request.tenant_membership,
                        entry_id=ret.journal_entry_id,
                        description=f"عكس مرتجع مشتريات {ret.return_number}: {reason}",
                        actor=request.user,
                        request=request,
                    )
                except Exception:
                    pass
            AuditService.log(
                company=request.tenant_company,
                actor=request.user,
                action="PURCHASE_RETURN_REVERSED",
                target=ret,
                metadata={"return_number": ret.return_number, "reason": reason},
                request=request,
            )
            ret.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class PurchaseReturnListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("purchases.return")()]
        return [require_tenant_permission("purchases.view")()]

    def get(self, request):
        items = PurchaseReturnService.list_returns(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response({"returns": items})

    def post(self, request):
        body = request.data or {}
        pret = PurchaseReturnService.create_return(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=body.get("invoice_id"),
            return_date=_parse_date(body.get("return_date")),
            lines=body.get("lines") or [],
            settlement_type=body.get("settlement_type", PurchaseReturn.SettlementType.CASH),
            notes=body.get("notes", ""),
            actor=request.user,
            request=request,
        )
        return Response(
            {
                "id": str(pret.id),
                "return_number": pret.return_number,
                "return_date": pret.return_date.isoformat(),
                "invoice_id": str(pret.invoice_id),
                "settlement_type": pret.settlement_type,
                "total_amount": str(pret.total_amount),
                "journal_entry_number": pret.journal_entry.entry_number if pret.journal_entry else None,
            },
            status=status.HTTP_201_CREATED,
        )


class SupplierPaymentListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("purchases.payment")()]
        return [require_tenant_permission("purchases.view")()]

    def get(self, request):
        items = SupplierPaymentService.list_payments(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response({"payments": items})

    def post(self, request):
        body = request.data or {}
        pay = SupplierPaymentService.create_payment(
            company=request.tenant_company,
            membership=request.tenant_membership,
            payment_date=_parse_date(body.get("payment_date")),
            amount=body.get("amount"),
            invoice_id=body.get("invoice_id"),
            supplier_name=body.get("supplier_name", ""),
            branch_id=body.get("branch_id"),
            currency=body.get("currency", Currency.IQD),
            exchange_rate=body.get("exchange_rate"),
            notes=body.get("notes", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(
            {
                "id": str(pay.id),
                "payment_number": pay.payment_number,
                "payment_date": pay.payment_date.isoformat(),
                "invoice_id": str(pay.invoice_id) if pay.invoice_id else None,
                "supplier_name": pay.supplier_name,
                "amount": str(pay.amount),
                "currency": pay.currency,
                "journal_entry_number": pay.journal_entry.entry_number if pay.journal_entry else None,
            },
            status=status.HTTP_201_CREATED,
        )
