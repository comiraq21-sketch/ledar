import io
from django.http import HttpResponse
from django.utils import timezone
from PIL import Image, UnidentifiedImageError
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.exceptions import NotFoundServiceError, ValidationServiceError
from apps.core.permissions import HasActiveTenantContext, require_tenant_permission
from apps.tenants.models import CompanyBackup
from apps.tenants.template_sanitizer import parse_uploaded_template_file
from apps.tenants.serializers import (
    BranchCreateSerializer,
    BranchSerializer,
    BranchUpdateSerializer,
    CompanySerializer,
    CompanyUpdateSerializer,
    ExchangeRateCreateSerializer,
    ExchangeRateSerializer,
)
from apps.tenants.services import BranchService, CompanyService, ExchangeRateService
from apps.tenants.subscription_backup import BackupService, SubscriptionService


class CompanySettingsView(APIView):
    permission_classes = [HasActiveTenantContext]

    def get(self, request):
        return Response(CompanySerializer(request.tenant_company).data)

    def patch(self, request):
        serializer = CompanyUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        company = CompanyService.update_company(
            company=request.tenant_company,
            membership=request.tenant_membership,
            name=d.get("name"),
            phone=d.get("phone"),
            address=d.get("address"),
            tax_number=d.get("tax_number"),
            default_language=d.get("default_language"),
            invoice_footer_note=d.get("invoice_footer_note"),
            print_template=d.get("print_template"),
            print_settings=d.get("print_settings"),
            actor=request.user,
            branch=request.tenant_branch,
            request=request,
        )
        return Response(CompanySerializer(company).data)


class CompanyLogoView(APIView):
    parser_classes = [MultiPartParser, FormParser]

    def get_permissions(self):
        if self.request.method == "GET":
            return [HasActiveTenantContext()]
        return [require_tenant_permission("company.manage")()]

    def get(self, request):
        company = request.tenant_company
        if not company.logo_data:
            raise NotFoundServiceError(code="LOGO_NOT_FOUND", message="Company logo not set.")
        resp = HttpResponse(bytes(company.logo_data), content_type=company.logo_content_type or "image/webp")
        resp["Cache-Control"] = "private, max-age=3600"
        return resp

    def post(self, request):
        upload = request.FILES.get("logo") or request.FILES.get("image")
        if upload is None:
            raise ValidationServiceError(code="MISSING_FILE", message="Logo image file is required.")
        if upload.size > 5 * 1024 * 1024:
            raise ValidationServiceError(code="FILE_TOO_LARGE", message="Logo must be under 5MB.")
        try:
            img = Image.open(upload)
            img.verify()
            upload.seek(0)
            img = Image.open(upload).convert("RGBA")
            img.thumbnail((420, 200), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="WEBP", quality=88)
            raw_bytes = buf.getvalue()
        except (UnidentifiedImageError, OSError) as exc:
            raise ValidationServiceError(code="INVALID_IMAGE", message="Invalid image file (JPG/PNG/WebP only).") from exc

        company = request.tenant_company
        company.logo_data = raw_bytes
        company.logo_content_type = "image/webp"
        company.logo_updated_at = timezone.now()
        company.save(update_fields=["logo_data", "logo_content_type", "logo_updated_at", "updated_at"])
        return Response({"logo_url": company.logo_url, "logo_data_url": company.logo_data_url})

    def delete(self, request):
        company = request.tenant_company
        company.logo_data = None
        company.logo_content_type = ""
        company.logo_updated_at = None
        company.save(update_fields=["logo_data", "logo_content_type", "logo_updated_at", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class CompanyPrintTemplateValidateView(APIView):
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    permission_classes = [require_tenant_permission("company.manage")]

    def post(self, request):
        target = request.data.get("target") or "invoice"
        upload = request.FILES.get("file") or request.FILES.get("template")
        if upload is not None:
            result = parse_uploaded_template_file(
                filename=upload.name,
                raw_bytes=upload.read(),
                target=str(target),
            )
            return Response(result)

        content = request.data.get("content")
        filename = request.data.get("filename") or "template.html"
        if isinstance(content, str):
            result = parse_uploaded_template_file(
                filename=str(filename),
                raw_bytes=content.encode("utf-8"),
                target=str(target),
            )
            return Response(result)

        raise ValidationServiceError(
            code="MISSING_FILE",
            message="Template file (.html, .htm, or .json) is required.",
        )


class ExchangeRateListCreateView(APIView):
    permission_classes = [require_tenant_permission("exchange_rate.view")]

    def get(self, request):
        rates = ExchangeRateService.list_rates(company=request.tenant_company)
        return Response(ExchangeRateSerializer(rates, many=True).data)

    def post(self, request):
        serializer = ExchangeRateCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rate = ExchangeRateService.record_rate(
            company=request.tenant_company,
            membership=request.tenant_membership,
            rate_value=serializer.validated_data["rate"],
            effective_date=serializer.validated_data["effective_date"],
            actor=request.user,
            branch=request.tenant_branch,
            request=request,
        )
        return Response(ExchangeRateSerializer(rate).data, status=status.HTTP_201_CREATED)


class BranchListCreateView(APIView):
    permission_classes = [require_tenant_permission("branch.view")]

    def get(self, request):
        branches = BranchService.list_branches_for_membership(
            company=request.tenant_company,
            membership=request.tenant_membership,
        )
        return Response(BranchSerializer(branches, many=True).data)

    def post(self, request):
        serializer = BranchCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = BranchService.create_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            name=serializer.validated_data["name"],
            code=serializer.validated_data["code"],
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(BranchSerializer(branch).data, status=status.HTTP_201_CREATED)


class BranchDetailView(APIView):
    permission_classes = [require_tenant_permission("branch.view")]

    def get(self, request, branch_id):
        branch = BranchService.get_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=branch_id,
        )
        return Response(BranchSerializer(branch).data)

    def patch(self, request, branch_id):
        serializer = BranchUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = BranchService.update_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=branch_id,
            name=serializer.validated_data.get("name"),
            is_active=serializer.validated_data.get("is_active"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(BranchSerializer(branch).data)

    def delete(self, request, branch_id):
        BranchService.delete_branch(
            company=request.tenant_company,
            membership=request.tenant_membership,
            branch_id=branch_id,
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class SubscriptionOverviewView(APIView):
    permission_classes = [require_tenant_permission("subscription.view")]

    def get(self, request):
        return Response(SubscriptionService.get_overview(company=request.tenant_company))


class SubscriptionRequestCreateView(APIView):
    permission_classes = [HasActiveTenantContext]

    def post(self, request):
        body = request.data or {}
        res = SubscriptionService.submit_request(
            company=request.tenant_company,
            membership=request.tenant_membership,
            requested_plan=body.get("requested_plan", ""),
            billing_cycle=body.get("billing_cycle", "MONTHLY"),
            request_type=body.get("request_type", ""),
            contact_phone=body.get("contact_phone", ""),
            note=body.get("note", ""),
            actor=request.user,
        )
        return Response(res, status=status.HTTP_201_CREATED)


class SubscriptionActivateView(APIView):
    permission_classes = [require_tenant_permission("subscription.manage")]

    def post(self, request):
        body = request.data or {}
        res = SubscriptionService.activate_plan(
            company=request.tenant_company,
            membership=request.tenant_membership,
            plan_code=body.get("plan_code", ""),
            duration_months=int(body.get("duration_months") or 12),
            grace_days=int(body.get("grace_days") if body.get("grace_days") is not None else 7),
            notes=body.get("notes", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class BackupListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == "POST":
            return [require_tenant_permission("backup.manage")()]
        return [require_tenant_permission("backup.view")()]

    def get(self, request):
        return Response(
            BackupService.list_backups_and_security(
                company=request.tenant_company,
                membership=request.tenant_membership,
            )
        )

    def post(self, request):
        body = request.data or {}
        b = BackupService.create_backup(
            company=request.tenant_company,
            membership=request.tenant_membership,
            backup_type=CompanyBackup.BackupType.MANUAL,
            notes=body.get("notes", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(BackupService.serialize_backup(b), status=status.HTTP_201_CREATED)


class BackupDownloadView(APIView):
    permission_classes = [require_tenant_permission("backup.view")]

    def get(self, request, backup_id):
        b = CompanyBackup.objects.for_company(request.tenant_company).filter(id=backup_id).first()
        if b is None:
            raise NotFoundServiceError(code="BACKUP_NOT_FOUND", message="Backup not found.")
        resp = HttpResponse(b.payload_json, content_type="application/json; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="{b.filename}"'
        return resp


class BackupRestoreView(APIView):
    permission_classes = [require_tenant_permission("backup.manage")]

    def post(self, request, backup_id):
        body = request.data or {}
        res = BackupService.restore_backup(
            company=request.tenant_company,
            membership=request.tenant_membership,
            backup_id=backup_id,
            confirm_text=body.get("confirm_text", ""),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)


class BackupScheduleView(APIView):
    permission_classes = [require_tenant_permission("backup.manage")]

    def patch(self, request):
        body = request.data or {}
        res = BackupService.update_schedule(
            company=request.tenant_company,
            membership=request.tenant_membership,
            auto_backup_enabled=bool(body.get("auto_backup_enabled", True)),
            auto_backup_frequency=body.get("auto_backup_frequency", "DAILY"),
            actor=request.user,
            active_branch=request.tenant_branch,
            request=request,
        )
        return Response(res)
