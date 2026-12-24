import uuid
from django.db import IntegrityError, transaction
from django.db.models import Q
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.permissions import (
    ALL_PERMISSION_KEYS,
    DISPLAYABLE_PERMISSION_KEYS,
    ROLE_PERMISSIONS,
    SYSTEM_ROLE_DEFAULT_NAMES,
    get_effective_permissions,
    membership_has_permission,
)
from apps.tenants.models import Branch, Company, CompanyMembership, CompanyRole


def assert_actor_can_grant_permissions(actor_membership: CompanyMembership, target_permissions: set[str]) -> None:
    """No user can grant permissions wider than their own effective permissions."""
    if actor_membership.role == CompanyMembership.Role.OWNER:
        return
    actor_perms = get_effective_permissions(actor_membership)
    excess = sorted(target_permissions - actor_perms)
    if excess:
        raise PermissionDeniedError(
            code="PRIVILEGE_ESCALATION_DENIED",
            message="لا يمكنك منح صلاحيات أوسع من صلاحياتك الحالية.",
        )


class RoleService:
    @staticmethod
    def ensure_default_roles(*, company: Company) -> list[CompanyRole]:
        """Lazily seed the 7 built-in roles for a company with their exact current permissions."""
        existing = {
            r.code: r
            for r in CompanyRole.objects.for_company(company)
        }
        ordered_codes = [
            "OWNER",
            "MANAGER",
            "ACCOUNTANT",
            "CASHIER",
            "EMPLOYEE",
            "WAREHOUSE_KEEPER",
            "VIEWER",
        ]
        for code in ordered_codes:
            if code not in existing:
                obj = CompanyRole.objects.create(
                    company=company,
                    code=code,
                    name=SYSTEM_ROLE_DEFAULT_NAMES.get(code, code),
                    is_system=True,
                    is_locked=(code == "OWNER"),
                    permissions=sorted(ROLE_PERMISSIONS.get(code, set())),
                )
                existing[code] = obj
        return list(CompanyRole.objects.for_company(company).order_by("created_at"))

    @staticmethod
    def _users_count_for_role(company: Company, role: CompanyRole) -> int:
        if role.is_system:
            return CompanyMembership.objects.for_company(company).filter(
                Q(custom_role=role) | (Q(custom_role__isnull=True) & Q(role=role.code))
            ).count()
        return CompanyMembership.objects.for_company(company).filter(custom_role=role).count()

    @staticmethod
    def _serialize(company: Company, role: CompanyRole) -> dict:
        raw_perms = set(ROLE_PERMISSIONS["OWNER"]) if role.is_locked else (set(role.permissions or []) & ALL_PERMISSION_KEYS)
        display_perms = sorted(raw_perms & DISPLAYABLE_PERMISSION_KEYS)
        return {
            "id": str(role.id),
            "code": role.code,
            "name": role.name,
            "is_system": role.is_system,
            "is_locked": role.is_locked,
            "permissions": display_perms,
            "permissions_count": len(display_perms),
            "users_count": RoleService._users_count_for_role(company, role),
            "created_at": role.created_at.isoformat(),
        }

    @staticmethod
    def list_roles(*, company: Company, actor_membership: CompanyMembership) -> list[dict]:
        if not membership_has_permission(actor_membership, "user.view"):
            raise PermissionDeniedError(message="ليست لديك صلاحية عرض الأدوار والصلاحيات.")
        roles = RoleService.ensure_default_roles(company=company)
        return [RoleService._serialize(company, r) for r in roles]

    @staticmethod
    @transaction.atomic
    def create_role(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        name: str,
        permissions: list[str] | None = None,
        copy_from_role_id=None,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية إنشاء أدوار جديدة.")
        RoleService.ensure_default_roles(company=company)

        clean_name = (name or "").strip()
        if not clean_name:
            raise ValidationServiceError(code="ROLE_NAME_REQUIRED", message="اسم الدور مطلوب.")

        if copy_from_role_id:
            src = CompanyRole.objects.for_company(company).filter(id=copy_from_role_id).first()
            if src is None:
                raise NotFoundServiceError(code="ROLE_NOT_FOUND", message="الدور المصدر غير موجود.")
            perm_set = set(ROLE_PERMISSIONS["OWNER"]) if src.is_locked else (set(src.permissions or []) & ALL_PERMISSION_KEYS)
        else:
            raw_perms = permissions or []
            invalid = [p for p in raw_perms if p not in ALL_PERMISSION_KEYS]
            if invalid:
                raise ValidationServiceError(code="INVALID_PERMISSIONS", message="توجد مفاتيح صلاحيات غير صالحة.")
            perm_set = set(raw_perms)

        assert_actor_can_grant_permissions(actor_membership, perm_set)

        code = f"CUSTOM_{uuid.uuid4().hex[:10].upper()}"
        try:
            role = CompanyRole.objects.create(
                company=company,
                code=code,
                name=clean_name[:120],
                is_system=False,
                is_locked=False,
                permissions=sorted(perm_set),
                created_by=actor,
            )
        except IntegrityError as exc:
            raise ValidationServiceError(code="DUPLICATE_ROLE_NAME", message="يوجد دور بنفس هذا الاسم مسبقاً.") from exc

        AuditService.log(
            action=AuditLog.Action.ROLE_CREATED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyRole",
            target_id=role.id,
            metadata={
                "role_name": role.name,
                "role_code": role.code,
                "permissions_count": len(perm_set),
                "copied_from_role_id": str(copy_from_role_id) if copy_from_role_id else None,
            },
            request=request,
        )
        return RoleService._serialize(company, role)

    @staticmethod
    @transaction.atomic
    def update_role(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        role_id,
        name: str | None = None,
        permissions: list[str] | None = None,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية تعديل الأدوار والصلاحيات.")
        RoleService.ensure_default_roles(company=company)

        role = CompanyRole.objects.for_company(company).filter(id=role_id).first()
        if role is None:
            raise NotFoundServiceError(code="ROLE_NOT_FOUND", message="الدور غير موجود.")
        if role.is_locked or role.code == "OWNER":
            raise ValidationServiceError(
                code="OWNER_ROLE_LOCKED",
                message="دور مالك الشركة مقفل ولا يمكن تعديله أو إنقاص صلاحياته.",
            )

        changes = {}
        if name is not None:
            clean_name = name.strip()
            if not clean_name:
                raise ValidationServiceError(code="ROLE_NAME_REQUIRED", message="اسم الدور مطلوب.")
            if clean_name != role.name:
                changes["name"] = {"from": role.name, "to": clean_name}
                role.name = clean_name[:120]

        if permissions is not None:
            invalid = [p for p in permissions if p not in ALL_PERMISSION_KEYS]
            if invalid:
                raise ValidationServiceError(code="INVALID_PERMISSIONS", message="توجد مفاتيح صلاحيات غير صالحة.")
            new_set = set(permissions)
            assert_actor_can_grant_permissions(actor_membership, new_set)
            old_set = set(role.permissions or []) & ALL_PERMISSION_KEYS
            added = sorted(new_set - old_set)
            removed = sorted(old_set - new_set)
            if added or removed:
                changes["permissions_added"] = added
                changes["permissions_removed"] = removed
            role.permissions = sorted(new_set)

        if changes:
            try:
                role.save(update_fields=["name", "permissions", "updated_at"])
            except IntegrityError as exc:
                raise ValidationServiceError(code="DUPLICATE_ROLE_NAME", message="يوجد دور بنفس هذا الاسم مسبقاً.") from exc

            AuditService.log(
                action=AuditLog.Action.ROLE_UPDATED,
                actor=actor,
                company=company,
                branch=active_branch,
                target_type="CompanyRole",
                target_id=role.id,
                metadata={"role_name": role.name, "role_code": role.code, **changes},
                request=request,
            )

        return RoleService._serialize(company, role)

    @staticmethod
    @transaction.atomic
    def delete_role(
        *,
        company: Company,
        actor_membership: CompanyMembership,
        role_id,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(actor_membership, "user.manage"):
            raise PermissionDeniedError(message="ليست لديك صلاحية حذف الأدوار.")
        RoleService.ensure_default_roles(company=company)

        role = CompanyRole.objects.for_company(company).filter(id=role_id).first()
        if role is None:
            raise NotFoundServiceError(code="ROLE_NOT_FOUND", message="الدور غير موجود.")
        if role.is_locked or role.code == "OWNER":
            raise ValidationServiceError(
                code="OWNER_ROLE_LOCKED",
                message="دور مالك الشركة مقفل ولا يمكن حذفه.",
            )

        count = RoleService._users_count_for_role(company, role)
        if count > 0:
            raise ValidationServiceError(
                code="ROLE_IN_USE",
                message=f"لا يمكن حذف هذا الدور لأنه مسند حالياً إلى {count} مستخدم.",
                extra={"users_count": count},
            )

        role_name = role.name
        role_code = role.code
        rid = role.id
        role.delete()

        AuditService.log(
            action=AuditLog.Action.ROLE_DELETED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="CompanyRole",
            target_id=rid,
            metadata={"role_name": role_name, "role_code": role_code},
            request=request,
        )
        return {"deleted": True, "id": str(rid)}
