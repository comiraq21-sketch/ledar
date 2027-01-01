from datetime import date
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.accounting.serializers import (
    AccountCreateSerializer,
    AccountUpdateSerializer,
    JournalEntryCreateSerializer,
    JournalEntryOutputSerializer,
    JournalEntryReverseSerializer,
    JournalEntryUpdateSerializer,
)
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.core.exceptions import PermissionDeniedError, ValidationServiceError
from apps.core.permissions import (
    membership_has_permission,
    require_tenant_permission,
    resolve_request_branch_ids,
)


def _parse_optional_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be in YYYY-MM-DD format.") from exc


class AccountListCreateView(APIView):
    permission_classes = [require_tenant_permission("accounting.view")]

    def get(self, request):
        data = ChartOfAccountsService.list_accounts_with_balances(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)

    def post(self, request):
        serializer = AccountCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        acc = ChartOfAccountsService.create_account(
            company=request.tenant_company,
            membership=request.tenant_membership,
            code=d["code"],
            name=d["name"],
            parent_id=d.get("parent_id"),
            account_type=d["account_type"],
            normal_balance=d["normal_balance"],
            is_postable=d.get("is_postable", True),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(
            {
                "id": str(acc.id),
                "code": acc.code,
                "name": acc.name,
                "parent_id": str(acc.parent_id) if acc.parent_id else None,
                "account_type": acc.account_type,
                "normal_balance": acc.normal_balance,
                "is_postable": acc.is_postable,
                "is_active": acc.is_active,
                "is_system": acc.is_system,
                "balance_iqd": "0.00",
            },
            status=status.HTTP_201_CREATED,
        )


class AccountDetailView(APIView):
    permission_classes = [require_tenant_permission("accounting.manage")]

    def patch(self, request, account_id):
        serializer = AccountUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        acc = ChartOfAccountsService.update_account(
            company=request.tenant_company,
            membership=request.tenant_membership,
            account_id=account_id,
            name=d.get("name"),
            code=d.get("code"),
            account_type=d.get("account_type"),
            is_active=d.get("is_active"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(
            {
                "id": str(acc.id),
                "code": acc.code,
                "name": acc.name,
                "account_type": acc.account_type,
                "is_active": acc.is_active,
                "is_system": acc.is_system,
            }
        )

    def delete(self, request, account_id):
        ChartOfAccountsService.delete_account(
            company=request.tenant_company,
            membership=request.tenant_membership,
            account_id=account_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class JournalEntryListCreateView(APIView):
    permission_classes = [require_tenant_permission("accounting.view")]

    def get(self, request):
        entries = JournalEntryService.list_entries(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
            entry_date=_parse_optional_date(request.query_params.get("date")),
            date_from=_parse_optional_date(request.query_params.get("date_from")),
            date_to=_parse_optional_date(request.query_params.get("date_to")),
            entry_type=request.query_params.get("entry_type") or None,
            status=request.query_params.get("status") or None,
            search=request.query_params.get("search") or None,
        )
        return Response(JournalEntryOutputSerializer(entries, many=True).data)

    def post(self, request):
        serializer = JournalEntryCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        entry = JournalEntryService.create_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_date=d["entry_date"],
            branch_id=d.get("branch_id"),
            currency=d["currency"],
            exchange_rate=d.get("exchange_rate"),
            entry_type=d["entry_type"],
            description=d.get("description", ""),
            source_module=d.get("source_module", ""),
            source_reference=d.get("source_reference", ""),
            auto_post=d.get("auto_post", False),
            lines=d["lines"],
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(JournalEntryOutputSerializer(entry).data, status=status.HTTP_201_CREATED)


class JournalEntryDetailView(APIView):
    permission_classes = [require_tenant_permission("accounting.view")]

    def get(self, request, entry_id):
        entry = JournalEntryService.get_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
        )
        return Response(JournalEntryOutputSerializer(entry).data)

    def _handle_update(self, request, entry_id):
        if not membership_has_permission(request.tenant_membership, "accounting.manage"):
            raise PermissionDeniedError(message="Not allowed to modify journal entries.")
        existing = JournalEntryService.get_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
        )
        if existing.status != existing.Status.DRAFT:
            raise ValidationServiceError(
                code="POSTED_ENTRY_IMMUTABLE",
                message="لا يمكن تعديل قيد مرحّل أو معكوس. استخدم القيد العكسي ثم قيداً جديداً موثقاً للتصحيح.",
                status_code=400,
            )
        serializer = JournalEntryUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        entry = JournalEntryService.update_draft_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
            entry_date=d.get("entry_date"),
            currency=d.get("currency"),
            exchange_rate=d.get("exchange_rate"),
            entry_type=d.get("entry_type"),
            description=d.get("description"),
            lines=d.get("lines"),
            actor=request.user,
            request=request,
        )
        return Response(JournalEntryOutputSerializer(entry).data)

    def patch(self, request, entry_id):
        return self._handle_update(request, entry_id)

    def put(self, request, entry_id):
        return self._handle_update(request, entry_id)

    def delete(self, request, entry_id):
        JournalEntryService.delete_draft_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
            actor=request.user,
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class JournalEntryPostView(APIView):
    permission_classes = [require_tenant_permission("accounting.manage")]

    def post(self, request, entry_id):
        entry = JournalEntryService.post_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
            actor=request.user,
            request=request,
        )
        return Response(JournalEntryOutputSerializer(entry).data)


class JournalEntryReverseView(APIView):
    permission_classes = [require_tenant_permission("accounting.manage")]

    def post(self, request, entry_id):
        serializer = JournalEntryReverseSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        reversal = JournalEntryService.reverse_entry(
            company=request.tenant_company,
            membership=request.tenant_membership,
            entry_id=entry_id,
            reversal_date=d.get("reversal_date"),
            description=d.get("description"),
            actor=request.user,
            request=request,
        )
        return Response(JournalEntryOutputSerializer(reversal).data, status=status.HTTP_201_CREATED)


class DailyJournalView(APIView):
    permission_classes = [require_tenant_permission("accounting.view")]

    def get(self, request):
        data = JournalEntryService.get_daily_journal(
            company=request.tenant_company,
            membership=request.tenant_membership,
            target_date=_parse_optional_date(request.query_params.get("date")),
            date_from=_parse_optional_date(request.query_params.get("date_from")),
            date_to=_parse_optional_date(request.query_params.get("date_to")),
            branch_ids=resolve_request_branch_ids(request),
            entry_type=request.query_params.get("entry_type") or None,
            search=request.query_params.get("search") or None,
            all_dates=request.query_params.get("all_dates") in ("1", "true", "True"),
        )
        return Response(data)


class EmployeePartyListView(APIView):
    permission_classes = [require_tenant_permission("accounting.view")]

    def get(self, request):
        data = JournalEntryService.list_employee_parties(
            company=request.tenant_company,
            membership=request.tenant_membership,
        )
        return Response(data)
