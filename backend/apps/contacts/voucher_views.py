from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.contacts.voucher_service import AdjustmentVoucherService
from apps.core.exceptions import ValidationServiceError
from apps.core.permissions import require_tenant_permission, resolve_request_branch_ids


def _parse_date(raw: str | None, fallback: date | None = None) -> date | None:
    if not raw:
        return fallback
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="التاريخ يجب أن يكون بصيغة YYYY-MM-DD.") from exc


def make_discount_voucher_views(domain: str):
    """Return (ListCreateView, PreviewView, PostView, CancelView) for SALES or PURCHASES."""
    prefix = "sales" if domain == "SALES" else "purchases"

    class DiscountVoucherListCreateView(APIView):
        def get_permissions(self):
            if self.request.method == "POST":
                return [require_tenant_permission(f"{prefix}.discount_voucher_create")()]
            return [require_tenant_permission(f"{prefix}.discount_voucher_view")()]

        def get(self, request):
            data = AdjustmentVoucherService.list_vouchers(
                company=request.tenant_company,
                membership=request.tenant_membership,
                domain=domain,
                voucher_kind=request.query_params.get("voucher_kind"),
                status_filter=request.query_params.get("status"),
                search=request.query_params.get("search"),
                branch_ids=resolve_request_branch_ids(request),
            )
            return Response(data)

        def post(self, request):
            body = request.data or {}
            data = AdjustmentVoucherService.create_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_kind=body.get("voucher_kind", ""),
                invoice_id=body.get("invoice_id"),
                voucher_date=_parse_date(body.get("voucher_date"), fallback=date.today()),
                reason=body.get("reason", ""),
                amount=body.get("amount"),
                percentage=body.get("percentage"),
                branch_id=body.get("branch_id"),
                notes=body.get("notes", ""),
                post_now=bool(body.get("post_now", False)),
                actor=request.user,
                active_branch=request.tenant_branch,
                request=request,
            )
            return Response(data, status=status.HTTP_201_CREATED)

    class DiscountVoucherPreviewView(APIView):
        permission_classes = [require_tenant_permission(f"{prefix}.discount_voucher_view")]

        def post(self, request):
            body = request.data or {}
            data = AdjustmentVoucherService.preview_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_kind=body.get("voucher_kind", ""),
                invoice_id=body.get("invoice_id"),
                amount=body.get("amount"),
                percentage=body.get("percentage"),
                reason=body.get("reason", ""),
            )
            return Response(data)

    class DiscountVoucherPostView(APIView):
        permission_classes = [require_tenant_permission(f"{prefix}.discount_voucher_post")]

        def post(self, request, voucher_id):
            data = AdjustmentVoucherService.post_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_id=voucher_id,
                actor=request.user,
                active_branch=request.tenant_branch,
                request=request,
            )
            return Response(data)

    class DiscountVoucherCancelView(APIView):
        permission_classes = [require_tenant_permission(f"{prefix}.discount_voucher_cancel")]

        def post(self, request, voucher_id):
            body = request.data or {}
            data = AdjustmentVoucherService.cancel_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_id=voucher_id,
                reason=body.get("reason", ""),
                actor=request.user,
                active_branch=request.tenant_branch,
                request=request,
            )
            return Response(data)

    return (
        DiscountVoucherListCreateView,
        DiscountVoucherPreviewView,
        DiscountVoucherPostView,
        DiscountVoucherCancelView,
    )
