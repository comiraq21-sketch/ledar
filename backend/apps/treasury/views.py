from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.core.permissions import (
    require_any_tenant_permission,
    require_tenant_permission,
    resolve_request_branch_ids,
)
from apps.treasury.models import CashBankAccount, ExpenseCategory, TreasuryVoucher
from apps.treasury.services import CashBankService, TreasurySetupService, TreasuryVoucherService


def _parse_date(raw: str | None, fallback: date | None = None) -> date | None:
    if not raw:
        return fallback
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class CashBankAccountListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("treasury.manage")()]
        return [require_tenant_permission("treasury.view")()]

    def get(self, request):
        data = CashBankService.list_accounts(
            company=request.tenant_company,
            membership=request.tenant_membership,
            kind=request.query_params.get("kind"),
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)

    def post(self, request):
        body = request.data or {}
        created = CashBankService.create_bank_or_cash_account(
            company=request.tenant_company,
            membership=request.tenant_membership,
            kind=body.get("kind", CashBankAccount.AccountKind.BANK),
            name=body.get("name", ""),
            currency=body.get("currency", "IQD"),
            branch_id=body.get("branch_id"),
            bank_name=body.get("bank_name", ""),
            account_number=body.get("account_number", ""),
            code=body.get("code", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(created, status=status.HTTP_201_CREATED)


class CashBankAccountStatementView(APIView):
    permission_classes = [require_tenant_permission("treasury.view")]

    def get(self, request, account_id):
        acc = CashBankService.allowed_accounts_qs(
            company=request.tenant_company, membership=request.tenant_membership
        ).filter(id=account_id).first()
        if acc is None:
            raise NotFoundServiceError(code="CASH_ACCOUNT_NOT_FOUND", message="Cash/Bank account not found.")
        data = CashBankService.build_account_statement(
            company=request.tenant_company,
            membership=request.tenant_membership,
            account=acc,
            date_from=_parse_date(request.query_params.get("date_from")),
            date_to=_parse_date(request.query_params.get("date_to")),
        )
        return Response(data)


class ExpenseCategoryListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("treasury.manage")()]
        return [require_tenant_permission("treasury.view")()]

    def get(self, request):
        TreasurySetupService.ensure_defaults(company=request.tenant_company)
        cats = ExpenseCategory.objects.for_company(request.tenant_company).filter(is_active=True).order_by("code")
        return Response([{"id": str(c.id), "code": c.code, "name": c.name} for c in cats])

    def post(self, request):
        body = request.data or {}
        code = (body.get("code") or "").strip().upper()
        name = (body.get("name") or "").strip()
        if not code or not name:
            raise ValidationServiceError(code="INVALID_CATEGORY", message="Code and name are required.")
        cat = ExpenseCategory.objects.create(company=request.tenant_company, code=code, name=name, is_active=True)
        return Response({"id": str(cat.id), "code": cat.code, "name": cat.name}, status=status.HTTP_201_CREATED)


class TreasuryVoucherListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_any_tenant_permission("treasury.manage", "treasury.receipt")()]
        return [require_tenant_permission("treasury.view")()]

    def get(self, request):
        data = TreasuryVoucherService.list_vouchers(
            company=request.tenant_company,
            membership=request.tenant_membership,
            voucher_type=request.query_params.get("voucher_type"),
            expense_category_id=request.query_params.get("expense_category_id"),
            date_from=request.query_params.get("date_from"),
            date_to=request.query_params.get("date_to"),
            search=request.query_params.get("search"),
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)

    def post(self, request):
        body = request.data or {}
        created = TreasuryVoucherService.create_voucher(
            company=request.tenant_company,
            membership=request.tenant_membership,
            voucher_type=body.get("voucher_type", TreasuryVoucher.VoucherType.RECEIPT),
            voucher_date=_parse_date(body.get("voucher_date"), fallback=date.today()),
            cash_account_id=body.get("cash_account_id"),
            amount=body.get("amount"),
            destination_cash_account_id=body.get("destination_cash_account_id"),
            contact_id=body.get("contact_id"),
            sales_invoice_id=body.get("sales_invoice_id"),
            purchase_invoice_id=body.get("purchase_invoice_id"),
            counter_account_id=body.get("counter_account_id"),
            expense_category_id=body.get("expense_category_id"),
            exchange_rate=body.get("exchange_rate"),
            description=body.get("description", ""),
            actor=request.user,
            request=request,
        )
        return Response(created, status=status.HTTP_201_CREATED)


class CashBankAccountDetailView(APIView):
    permission_classes = [require_tenant_permission("treasury.manage")]

    def patch(self, request, account_id):
        from apps.audit.services import AuditService

        acc = CashBankAccount.objects.for_company(request.tenant_company).filter(id=account_id).first()
        if not acc:
            raise ValidationServiceError(code="NOT_FOUND", message="الصندوق أو البنك غير موجود.")
        body = request.data or {}
        if "name" in body and str(body["name"]).strip():
            acc.name = str(body["name"]).strip()
        if "bank_name" in body:
            acc.bank_name = str(body["bank_name"] or "").strip()
        if "account_number" in body:
            acc.account_number = str(body["account_number"] or "").strip()
        acc.save(update_fields=["name", "bank_name", "account_number", "updated_at"])
        AuditService.log(
            company=request.tenant_company,
            actor=request.user,
            action="CASH_ACCOUNT_UPDATED",
            target=acc,
            metadata={"code": acc.code, "name": acc.name},
            request=request,
        )
        return Response({"id": str(acc.id), "code": acc.code, "name": acc.name, "bank_name": acc.bank_name, "account_number": acc.account_number})

    def delete(self, request, account_id):
        from apps.audit.services import AuditService

        acc = CashBankAccount.objects.for_company(request.tenant_company).filter(id=account_id).first()
        if not acc:
            raise ValidationServiceError(code="NOT_FOUND", message="الصندوق أو البنك غير موجود.")
        if acc.is_default:
            raise ValidationServiceError(code="DEFAULT_PROTECTED", message="لا يمكن حذف الصندوق الافتراضي للفرع.")
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "").strip()
        acc.is_active = False
        acc.save(update_fields=["is_active", "updated_at"])
        AuditService.log(
            company=request.tenant_company,
            actor=request.user,
            action="CASH_ACCOUNT_DELETED",
            target=acc,
            metadata={"code": acc.code, "name": acc.name, "reason": reason},
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class TreasuryVoucherDetailView(APIView):
    def get_permissions(self):
        if self.request.method == "DELETE":
            return [require_tenant_permission("treasury.cancel")()]
        if self.request.method in ("PUT", "PATCH"):
            return [require_tenant_permission("treasury.manage")()]
        return [require_tenant_permission("treasury.view")()]

    def patch(self, request, voucher_id):
        from django.db import transaction

        body = request.data or {}
        with transaction.atomic():
            TreasuryVoucherService.cancel_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_id=voucher_id,
                reason=body.get("reason") or "تعديل السند (عكس القيد القديم وإصدار قيد جديد)",
                actor=request.user,
                request=request,
            )
            created = TreasuryVoucherService.create_voucher(
                company=request.tenant_company,
                membership=request.tenant_membership,
                voucher_type=body.get("voucher_type", TreasuryVoucher.VoucherType.RECEIPT),
                voucher_date=_parse_date(body.get("voucher_date"), fallback=date.today()),
                cash_account_id=body.get("cash_account_id"),
                amount=body.get("amount"),
                destination_cash_account_id=body.get("destination_cash_account_id"),
                contact_id=body.get("contact_id"),
                sales_invoice_id=body.get("sales_invoice_id"),
                purchase_invoice_id=body.get("purchase_invoice_id"),
                counter_account_id=body.get("counter_account_id"),
                expense_category_id=body.get("expense_category_id"),
                exchange_rate=body.get("exchange_rate"),
                description=body.get("description", ""),
                actor=request.user,
                request=request,
            )
        return Response(created)

    def put(self, request, voucher_id):
        return self.patch(request, voucher_id)

    def delete(self, request, voucher_id):
        reason = ((request.data or {}).get("reason") or request.query_params.get("reason") or "حذف السند مع عكس القيد").strip()
        res = TreasuryVoucherService.cancel_voucher(
            company=request.tenant_company,
            membership=request.tenant_membership,
            voucher_id=voucher_id,
            reason=reason,
            actor=request.user,
            request=request,
        )
        return Response(res)


class TreasuryVoucherCancelView(APIView):
    permission_classes = [require_tenant_permission("treasury.cancel")]

    def post(self, request, voucher_id):
        body = request.data or {}
        res = TreasuryVoucherService.cancel_voucher(
            company=request.tenant_company,
            membership=request.tenant_membership,
            voucher_id=voucher_id,
            reason=body.get("reason", ""),
            actor=request.user,
            request=request,
        )
        return Response(res)



class CurrencyExchangeListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("treasury.manage")()]
        return [require_tenant_permission("treasury.view")()]

    def get(self, request):
        return Response(
            TreasuryVoucherService.list_fx_exchanges(
                company=request.tenant_company,
                membership=request.tenant_membership,
                branch_ids=resolve_request_branch_ids(request),
            )
        )

    def post(self, request):
        body = request.data or {}
        created = TreasuryVoucherService.create_fx_exchange(
            company=request.tenant_company,
            membership=request.tenant_membership,
            voucher_date=_parse_date(body.get("voucher_date"), fallback=date.today()),
            source_cash_account_id=body.get("source_cash_account_id"),
            destination_cash_account_id=body.get("destination_cash_account_id"),
            source_amount=body.get("source_amount"),
            exchange_rate=body.get("exchange_rate"),
            destination_amount=body.get("destination_amount"),
            exchange_bureau=body.get("exchange_bureau", ""),
            description=body.get("description", ""),
            actor=request.user,
            request=request,
        )
        return Response(created, status=status.HTTP_201_CREATED)
