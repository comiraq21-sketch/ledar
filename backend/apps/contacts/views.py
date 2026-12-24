from datetime import date
from django.http import HttpResponse
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.contacts.import_service import ContactImportService
from apps.contacts.models import Contact
from apps.contacts.services import ContactLedgerService, ContactService
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.core.permissions import require_tenant_permission, resolve_request_branch_ids
from apps.tenants.models import Currency


def _parse_date(raw: str | None, fallback: date | None = None) -> date | None:
    if not raw:
        return fallback
    try:
        return date.fromisoformat(str(raw).strip())
    except ValueError as exc:
        raise ValidationServiceError(code="INVALID_DATE", message="Date must be YYYY-MM-DD.") from exc


class ContactListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("contacts.manage")()]
        return [require_tenant_permission("contacts.view")()]

    def get(self, request):
        raw_active = request.query_params.get("is_active")
        is_active = None if raw_active in (None, "") else raw_active.lower() == "true"
        data = ContactService.list_contacts(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_type=request.query_params.get("contact_type"),
            search=request.query_params.get("search"),
            is_active=is_active,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)

    def post(self, request):
        body = request.data or {}
        created = ContactService.create_contact(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_type=body.get("contact_type", Contact.ContactType.CUSTOMER),
            name=body.get("name", ""),
            phone=body.get("phone", ""),
            address=body.get("address", ""),
            credit_limit_iqd=body.get("credit_limit_iqd"),
            notes=body.get("notes", ""),
            code=body.get("code", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(created, status=status.HTTP_201_CREATED)


class ContactDetailView(APIView):
    def get_permissions(self):
        if self.request.method in ("PATCH", "PUT"):
            return [require_tenant_permission("contacts.manage")()]
        return [require_tenant_permission("contacts.view")()]

    def get(self, request, contact_id):
        c = Contact.objects.for_company(request.tenant_company).select_related("opening_journal_entry").filter(id=contact_id).first()
        if c is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="Contact not found.")
        bal_iqd, bal_usd = ContactLedgerService.get_contact_balance(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact=c,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(ContactService._serialize(c, bal_iqd, bal_usd))

    def patch(self, request, contact_id):
        updated = ContactService.update_contact(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_id=contact_id,
            data=request.data or {},
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(updated)


class ContactStatementView(APIView):
    permission_classes = [require_tenant_permission("contacts.view")]

    def get(self, request, contact_id):
        c = Contact.objects.for_company(request.tenant_company).filter(id=contact_id).first()
        if c is None:
            raise NotFoundServiceError(code="CONTACT_NOT_FOUND", message="Contact not found.")
        data = ContactLedgerService.build_statement(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact=c,
            date_from=_parse_date(request.query_params.get("date_from")),
            date_to=_parse_date(request.query_params.get("date_to")),
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)


class ContactOpeningBalanceView(APIView):
    permission_classes = [require_tenant_permission("contacts.opening_balance")]

    def post(self, request, contact_id):
        body = request.data or {}
        res = ContactService.post_opening_balance(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_id=contact_id,
            amount=body.get("amount"),
            entry_date=_parse_date(body.get("entry_date"), fallback=date.today()),
            currency=body.get("currency", Currency.IQD),
            exchange_rate=body.get("exchange_rate"),
            notes=body.get("notes", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class DebtsOverviewView(APIView):
    permission_classes = [require_tenant_permission("contacts.view")]

    def get(self, request):
        data = ContactService.get_debts_overview(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_ids=resolve_request_branch_ids(request),
        )
        return Response(data)


class ContactImportTemplateView(APIView):
    permission_classes = [require_tenant_permission("contacts.import")]

    def get(self, request):
        contact_type = request.query_params.get("contact_type", Contact.ContactType.CUSTOMER)
        fmt = (request.query_params.get("file_format") or "xlsx").lower()
        content, content_type, filename = ContactImportService.generate_template(
            contact_type=contact_type,
            fmt=fmt,
        )
        resp = HttpResponse(content, content_type=content_type)
        resp["Content-Disposition"] = f'attachment; filename="{filename}"'
        return resp


class ContactImportPreviewView(APIView):
    permission_classes = [require_tenant_permission("contacts.import")]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        uploaded = request.FILES.get("file")
        if uploaded is None:
            raise ValidationServiceError(code="FILE_REQUIRED", message="يرجى اختيار ملف Excel أو CSV.")
        contact_type = request.data.get("contact_type", Contact.ContactType.CUSTOMER)
        opening_date = _parse_date(request.data.get("opening_date"), fallback=date.today())
        data = ContactImportService.preview_import(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_type=contact_type,
            uploaded_file=uploaded,
            opening_date=opening_date,
            active_branch=request.tenant_branch,
        )
        return Response(data)


class ContactImportCommitView(APIView):
    permission_classes = [require_tenant_permission("contacts.import")]
    parser_classes = [JSONParser]

    def post(self, request):
        body = request.data or {}
        contact_type = body.get("contact_type", Contact.ContactType.CUSTOMER)
        opening_date = _parse_date(body.get("opening_date"), fallback=date.today())
        data = ContactImportService.commit_import(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_type=contact_type,
            opening_date=opening_date,
            filename=body.get("filename", ""),
            rows=body.get("rows") or [],
            allow_skip_errors=bool(body.get("allow_skip_errors", True)),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(data, status=status.HTTP_201_CREATED)


class ContactImportBatchListView(APIView):
    permission_classes = [require_tenant_permission("contacts.view")]

    def get(self, request):
        data = ContactImportService.list_batches(
            company=request.tenant_company,
            membership=request.tenant_membership,
            contact_type=request.query_params.get("contact_type"),
        )
        return Response(data)


class ContactImportBatchRollbackView(APIView):
    permission_classes = [require_tenant_permission("contacts.import_rollback")]

    def post(self, request, batch_id):
        body = request.data or {}
        data = ContactImportService.rollback_batch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            batch_id=batch_id,
            reason=body.get("reason", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(data)
