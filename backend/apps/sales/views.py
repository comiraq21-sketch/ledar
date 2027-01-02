from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import (
    require_any_tenant_permission,
    require_tenant_permission,
    resolve_request_branch_ids,
)
from apps.sales.serializers import (
    CustomerReceiptCreateSerializer,
    CustomerReceiptOutputSerializer,
    QuotationCreateSerializer,
    QuotationOutputSerializer,
    SalesInvoiceCreateSerializer,
    SalesInvoiceOutputSerializer,
    SalesReturnCreateSerializer,
    SalesReturnOutputSerializer,
    invoice_serializer_context,
)
from apps.sales.services import (
    CustomerReceiptService,
    QuotationService,
    SalesCatalogService,
    SalesInvoiceService,
    SalesReturnService,
)


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class SalesCatalogView(APIView):
    permission_classes = [require_tenant_permission("sales.view")]

    def get(self, request):
        data = SalesCatalogService.get_sellable_catalog(
            company=request.tenant_company,
            membership=request.tenant_membership,
            active_branch=request.tenant_branch,
            branch_id=request.query_params.get("branch_id") or None,
            warehouse_id=request.query_params.get("warehouse_id") or None,
            search=request.query_params.get("search") or None,
        )
        return Response(data)


class CustomerLastPricesView(APIView):
    permission_classes = [require_tenant_permission("sales.view")]

    def get(self, request):
        data = SalesCatalogService.get_customer_last_prices(
            company=request.tenant_company,
            membership=request.tenant_membership,
            customer_name=request.query_params.get("customer_name") or "",
        )
        return Response(data)


class SalesInvoiceListCreateView(APIView):
    permission_classes = [require_any_tenant_permission("sales.view", "sales.view_quantities_only")]

    def get(self, request):
        invoices = SalesInvoiceService.list_invoices(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
            status=request.query_params.get("status") or None,
            date_from=_parse_date(request.query_params.get("date_from")),
            date_to=_parse_date(request.query_params.get("date_to")),
            search=request.query_params.get("search") or None,
        )
        return Response(
            SalesInvoiceOutputSerializer(invoices, many=True, context=invoice_serializer_context(request)).data
        )

    def post(self, request):
        s = SalesInvoiceCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        inv = SalesInvoiceService.create_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_date=d["invoice_date"],
            due_date=d.get("due_date"),
            branch_id=d.get("branch_id"),
            warehouse_id=d.get("warehouse_id"),
            customer_name=d.get("customer_name", ""),
            currency=d["currency"],
            exchange_rate=d.get("exchange_rate"),
            price_tier=d["price_tier"],
            payment_mode=d.get("payment_mode", "CASH"),
            cash_account_id=d.get("cash_account_id"),
            discount_amount=d.get("discount_amount", "0"),
            extra_charges=d.get("extra_charges") or [],
            paid_amount=d.get("paid_amount", "0"),
            is_pos=d.get("is_pos", False),
            auto_post=d.get("auto_post", False),
            quotation_id=d.get("quotation_id"),
            notes=d.get("notes", ""),
            internal_notes=d.get("internal_notes", ""),
            sales_rep_name=d.get("sales_rep_name", ""),
            commission_type=d.get("commission_type", "PERCENT"),
            commission_value=d.get("commission_value", "0"),
            delivery_mode=d.get("delivery_mode", "PICKUP"),
            delivery_address=d.get("delivery_address", ""),
            delivery_phone=d.get("delivery_phone", ""),
            save_delivery_to_customer=d.get("save_delivery_to_customer", False),
            override_credit_limit=d.get("override_credit_limit", False),
            approve_discount=d.get("approve_discount", False),
            attachments=d.get("attachments") or [],
            reference_key=d.get("reference_key", ""),
            lines=d["lines"],
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(
            SalesInvoiceOutputSerializer(inv, context=invoice_serializer_context(request, include_party_info=True)).data,
            status=status.HTTP_201_CREATED,
        )


class SalesInvoiceDetailView(APIView):
    permission_classes = [require_any_tenant_permission("sales.view", "sales.view_quantities_only")]

    def get(self, request, invoice_id):
        inv = SalesInvoiceService.get_invoice(
            company=request.tenant_company, membership=request.tenant_membership, invoice_id=invoice_id
        )
        return Response(
            SalesInvoiceOutputSerializer(inv, context=invoice_serializer_context(request, include_party_info=True)).data
        )

    def patch(self, request, invoice_id):
        # Posted invoices are strictly immutable
        inv = SalesInvoiceService.get_invoice(
            company=request.tenant_company, membership=request.tenant_membership, invoice_id=invoice_id
        )
        if inv.status != inv.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_INVOICE_IMMUTABLE",
                message="Posted, returned, or cancelled invoices cannot be modified.",
            )
        raise ValidationServiceError(code="USE_POST_OR_DELETE", message="Draft invoice modification not supported in PATCH.")

    def delete(self, request, invoice_id):
        inv = SalesInvoiceService.get_invoice(
            company=request.tenant_company, membership=request.tenant_membership, invoice_id=invoice_id
        )
        if inv.status == inv.Status.DRAFT:
            SalesInvoiceService.delete_draft_invoice(
                company=request.tenant_company,
                membership=request.tenant_membership,
                invoice_id=invoice_id,
                actor=request.user,
            )
            return Response(status=status.HTTP_204_NO_CONTENT)
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "حذف الفاتورة مع عكس القيد والمخزون").strip()
        cancelled = SalesInvoiceService.cancel_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            reason=reason,
            actor=request.user,
            request=request,
        )
        return Response(
            SalesInvoiceOutputSerializer(cancelled, context=invoice_serializer_context(request, include_party_info=True)).data
        )


class SalesInvoicePostView(APIView):
    permission_classes = [require_tenant_permission("sales.manage")]

    def post(self, request, invoice_id):
        inv = SalesInvoiceService.post_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            actor=request.user,
            request=request,
        )
        return Response(
            SalesInvoiceOutputSerializer(inv, context=invoice_serializer_context(request, include_party_info=True)).data
        )


class SalesInvoiceCancelView(APIView):
    permission_classes = [require_tenant_permission("sales.return_cancel")]

    def post(self, request, invoice_id):
        inv = SalesInvoiceService.cancel_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=invoice_id,
            reason=(request.data or {}).get("reason", ""),
            actor=request.user,
            request=request,
        )
        return Response(
            SalesInvoiceOutputSerializer(inv, context=invoice_serializer_context(request, include_party_info=True)).data
        )


class SalesReturnDetailView(APIView):
    permission_classes = [require_tenant_permission("sales.return_cancel")]

    def delete(self, request, return_id):
        from django.db import transaction
        from apps.accounting.services import JournalEntryService
        from apps.audit.services import AuditService
        from apps.sales.models import SalesReturn

        ret = SalesReturn.objects.for_company(request.tenant_company).filter(id=return_id).first()
        if not ret:
            raise ValidationServiceError(code="NOT_FOUND", message="مرتجع المبيعات غير موجود.")
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "عكس مرتجع مبيعات").strip()
        with transaction.atomic():
            if ret.journal_entry_id:
                try:
                    JournalEntryService.reverse_entry(
                        company=request.tenant_company,
                        membership=request.tenant_membership,
                        entry_id=ret.journal_entry_id,
                        description=f"عكس مرتجع مبيعات {ret.return_number}: {reason}",
                        actor=request.user,
                        request=request,
                    )
                except Exception:
                    pass
            AuditService.log(
                company=request.tenant_company,
                actor=request.user,
                action="SALE_RETURN_REVERSED",
                target=ret,
                metadata={"return_number": ret.return_number, "reason": reason},
                request=request,
            )
            ret.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SalesReturnListCreateView(APIView):
    permission_classes = [require_tenant_permission("sales.view")]

    def get(self, request):
        rets = SalesReturnService.list_returns(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(SalesReturnOutputSerializer(rets, many=True).data)

    def post(self, request):
        s = SalesReturnCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        ret = SalesReturnService.create_return(
            company=request.tenant_company,
            membership=request.tenant_membership,
            invoice_id=d["invoice_id"],
            return_date=d["return_date"],
            settlement_type=d["settlement_type"],
            lines=d["lines"],
            notes=d.get("notes", ""),
            actor=request.user,
            request=request,
        )
        return Response(SalesReturnOutputSerializer(ret).data, status=status.HTTP_201_CREATED)


class QuotationListCreateView(APIView):
    permission_classes = [require_tenant_permission("sales.view")]

    def get(self, request):
        qs = QuotationService.list_quotations(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(QuotationOutputSerializer(qs, many=True).data)

    def post(self, request):
        s = QuotationCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        q = QuotationService.create_quotation(
            company=request.tenant_company,
            membership=request.tenant_membership,
            quotation_date=d["quotation_date"],
            valid_until=d.get("valid_until"),
            branch_id=d.get("branch_id"),
            customer_name=d["customer_name"],
            currency=d["currency"],
            exchange_rate=d.get("exchange_rate"),
            price_tier=d["price_tier"],
            discount_amount=d.get("discount_amount", "0"),
            notes=d.get("notes", ""),
            lines=d["lines"],
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(QuotationOutputSerializer(q).data, status=status.HTTP_201_CREATED)


class QuotationConvertView(APIView):
    permission_classes = [require_tenant_permission("sales.manage")]

    def post(self, request, quotation_id):
        inv = QuotationService.convert_to_invoice(
            company=request.tenant_company,
            membership=request.tenant_membership,
            quotation_id=quotation_id,
            actor=request.user,
            request=request,
        )
        return Response(
            SalesInvoiceOutputSerializer(inv, context=invoice_serializer_context(request)).data,
            status=status.HTTP_201_CREATED,
        )


class CustomerReceiptListCreateView(APIView):
    permission_classes = [require_tenant_permission("sales.view")]

    def get(self, request):
        branch_ids = resolve_request_branch_ids(request)
        rcvs = CustomerReceiptService.list_receipts(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=branch_ids,
        )
        rows = list(CustomerReceiptOutputSerializer(rcvs, many=True).data)
        # Unify totals with Treasury Receipt Vouchers (deduplicated by number & journal_entry_id)
        from decimal import Decimal
        from apps.tenants.models import CompanyMembership
        from apps.treasury.models import TreasuryVoucher

        tv_qs = (
            TreasuryVoucher.objects.for_company(request.tenant_company)
            .filter(voucher_type=TreasuryVoucher.VoucherType.RECEIPT, status=TreasuryVoucher.Status.POSTED)
            .select_related("branch", "contact", "sales_invoice", "journal_entry", "created_by")
        )
        if branch_ids is not None:
            tv_qs = tv_qs.filter(branch_id__in=branch_ids)
        elif request.tenant_membership.branch_scope == CompanyMembership.BranchScope.SINGLE_BRANCH:
            tv_qs = tv_qs.filter(branch_id=request.tenant_membership.assigned_branch_id)
        seen_nums = {r["receipt_number"] for r in rows}
        seen_jes = {str(r["journal_entry_id"]) for r in rows if r.get("journal_entry_id")}
        for tv in tv_qs.order_by("-voucher_date", "-created_at"):
            je_id = str(tv.journal_entry_id) if tv.journal_entry_id else None
            if tv.voucher_number in seen_nums or (je_id and je_id in seen_jes):
                continue
            rows.append(
                {
                    "id": str(tv.id),
                    "receipt_number": tv.voucher_number,
                    "receipt_date": tv.voucher_date.isoformat(),
                    "branch_name": tv.branch.name,
                    "invoice_id": str(tv.sales_invoice_id) if tv.sales_invoice_id else None,
                    "invoice_number": tv.sales_invoice.invoice_number if tv.sales_invoice_id else None,
                    "customer_name": tv.contact.name if tv.contact_id else (tv.description or "سند قبض"),
                    "currency": tv.currency,
                    "exchange_rate": str(tv.exchange_rate),
                    "amount": str(tv.amount.quantize(Decimal("0.01"))),
                    "amount_iqd": str(tv.amount_iqd.quantize(Decimal("0.01"))),
                    "notes": tv.description or "",
                    "journal_entry_id": je_id,
                    "journal_entry_number": tv.journal_entry.entry_number if tv.journal_entry_id else None,
                    "created_by_name": tv.created_by.full_name if tv.created_by_id else "",
                    "source_kind": "TREASURY_RECEIPT",
                }
            )
        rows.sort(key=lambda x: (x["receipt_date"], x["receipt_number"]), reverse=True)
        return Response(rows)

    def post(self, request):
        s = CustomerReceiptCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        rcv = CustomerReceiptService.create_receipt(
            company=request.tenant_company,
            membership=request.tenant_membership,
            receipt_date=d["receipt_date"],
            invoice_id=d.get("invoice_id"),
            branch_id=d.get("branch_id"),
            customer_name=d.get("customer_name", ""),
            currency=d["currency"],
            exchange_rate=d.get("exchange_rate"),
            amount=d["amount"],
            notes=d.get("notes", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(CustomerReceiptOutputSerializer(rcv).data, status=status.HTTP_201_CREATED)
