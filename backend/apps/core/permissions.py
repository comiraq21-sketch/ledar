from rest_framework.permissions import BasePermission


# Structured granular permission catalog for UI matrix & backend validation.
# Actions: view, create, edit, delete, print, export, approve, post, cancel
PERMISSION_MATRIX_SECTIONS = [
    {
        "key": "dashboard",
        "module_permission": "module.dashboard",
        "actions": {
            "view": "module.dashboard",
        },
    },
    {
        "key": "sales",
        "module_permission": "module.sales",
        "actions": {
            "view": "sales.view",
            "create": "sales.manage",
            "edit": "sales.edit",
            "delete": "sales.delete",
            "print": "sales.print",
            "export": "sales.export",
            "approve": "sales.pos",
            "post": "sales.receipt",
            "cancel": "sales.return_cancel",
        },
        "extra": ["sales.view_prices", "sales.view_quantities_only"],
    },
    {
        "key": "sales_vouchers",
        "module_permission": "module.sales",
        "actions": {
            "view": "sales.discount_voucher_view",
            "create": "sales.discount_voucher_create",
            "print": "sales.discount_voucher_print",
            "export": "sales.discount_voucher_export",
            "post": "sales.discount_voucher_post",
            "cancel": "sales.discount_voucher_cancel",
        },
    },
    {
        "key": "purchases",
        "module_permission": "module.purchases",
        "actions": {
            "view": "purchases.view",
            "create": "purchases.manage",
            "edit": "purchases.edit",
            "delete": "purchases.delete",
            "print": "purchases.print",
            "export": "purchases.export",
            "approve": "purchases.return",
            "post": "purchases.payment",
            "cancel": "purchases.cancel",
        },
    },
    {
        "key": "purchases_vouchers",
        "module_permission": "module.purchases",
        "actions": {
            "view": "purchases.discount_voucher_view",
            "create": "purchases.discount_voucher_create",
            "print": "purchases.discount_voucher_print",
            "export": "purchases.discount_voucher_export",
            "post": "purchases.discount_voucher_post",
            "cancel": "purchases.discount_voucher_cancel",
        },
    },
    {
        "key": "inventory",
        "module_permission": "module.inventory",
        "actions": {
            "view": "inventory.view",
            "create": "inventory.manage",
            "edit": "inventory.edit",
            "delete": "inventory.delete",
            "print": "inventory.print",
            "export": "inventory.export",
            "approve": "inventory.approve_adjustment",
        },
    },
    {
        "key": "contacts",
        "module_permission": "module.contacts",
        "actions": {
            "view": "contacts.view",
            "create": "contacts.manage",
            "edit": "contacts.edit",
            "delete": "contacts.delete",
            "print": "contacts.print",
            "export": "contacts.export",
            "approve": "contacts.opening_balance",
            "post": "contacts.import",
            "cancel": "contacts.import_rollback",
        },
    },
    {
        "key": "treasury",
        "module_permission": "module.cash_banks",
        "actions": {
            "view": "treasury.view",
            "create": "treasury.manage",
            "print": "treasury.print",
            "export": "treasury.export",
            "post": "treasury.receipt",
            "cancel": "treasury.cancel",
        },
    },
    {
        "key": "accounting",
        "module_permission": "module.accounts",
        "actions": {
            "view": "accounting.view",
            "create": "accounting.manage",
            "edit": "accounting.edit",
            "delete": "accounting.delete",
            "print": "accounting.print",
            "export": "accounting.export",
            "post": "accounting.post",
            "cancel": "accounting.cancel",
        },
    },
    {
        "key": "reports",
        "module_permission": "module.reports",
        "actions": {
            "view": "reports.view",
            "print": "reports.print",
            "export": "reports.export",
        },
    },
    {
        "key": "ai",
        "module_permission": "module.ai",
        "actions": {
            "view": "ai.view",
            "create": "ai.manage",
        },
    },
    {
        "key": "settings",
        "module_permission": "module.settings",
        "actions": {
            "view": "company.view",
            "edit": "company.manage",
            "approve": "user.manage",
            "export": "backup.manage",
        },
        "extra": [
            "exchange_rate.view",
            "exchange_rate.manage",
            "branch.view",
            "branch.manage",
            "user.view",
            "subscription.view",
            "subscription.manage",
            "backup.view",
            "audit.view",
        ],
    },
]

# Legacy-to-granular implication map: if a user has legacy `.manage` and no explicit
# granular override, or when toggling in the UI, keep consistent.
ALL_PERMISSION_KEYS: set[str] = set()
for _sec in PERMISSION_MATRIX_SECTIONS:
    ALL_PERMISSION_KEYS.add(_sec["module_permission"])
    ALL_PERMISSION_KEYS.update(_sec["actions"].values())
    ALL_PERMISSION_KEYS.update(_sec.get("extra", []))

# Exact 78 displayable human-readable permission keys shown in PermissionMatrixEditor
# (ensures Roles list counter and Matrix selected counter ALWAYS match 100%)
DISPLAYABLE_PERMISSION_KEYS: set[str] = {
    "module.dashboard",
    "sales.view",
    "sales.manage",
    "sales.edit",
    "sales.delete",
    "sales.pos",
    "sales.receipt",
    "sales.return_cancel",
    "sales.print",
    "sales.export",
    "sales.view_prices",
    "sales.discount_voucher_view",
    "sales.discount_voucher_create",
    "sales.discount_voucher_post",
    "sales.discount_voucher_cancel",
    "sales.discount_voucher_print",
    "purchases.view",
    "purchases.manage",
    "purchases.edit",
    "purchases.delete",
    "purchases.return",
    "purchases.payment",
    "purchases.cancel",
    "purchases.print",
    "purchases.export",
    "purchases.discount_voucher_view",
    "purchases.discount_voucher_create",
    "purchases.discount_voucher_post",
    "purchases.discount_voucher_cancel",
    "purchases.discount_voucher_print",
    "inventory.view",
    "inventory.manage",
    "inventory.edit",
    "inventory.delete",
    "inventory.approve_adjustment",
    "inventory.print",
    "inventory.export",
    "contacts.view",
    "contacts.manage",
    "contacts.edit",
    "contacts.delete",
    "contacts.opening_balance",
    "contacts.import",
    "contacts.import_rollback",
    "contacts.print",
    "contacts.export",
    "treasury.view",
    "treasury.manage",
    "treasury.receipt",
    "treasury.cancel",
    "treasury.print",
    "treasury.export",
    "accounting.view",
    "accounting.manage",
    "accounting.edit",
    "accounting.delete",
    "accounting.post",
    "accounting.cancel",
    "accounting.print",
    "accounting.export",
    "reports.view",
    "reports.print",
    "reports.export",
    "company.view",
    "company.manage",
    "branch.view",
    "branch.manage",
    "exchange_rate.view",
    "exchange_rate.manage",
    "user.view",
    "user.manage",
    "subscription.view",
    "subscription.manage",
    "backup.view",
    "backup.manage",
    "audit.view",
    "ai.view",
    "ai.manage",
}


_OWNER_PERMISSIONS = set(ALL_PERMISSION_KEYS) - {"sales.view_quantities_only"}

_MANAGER_PERMISSIONS = _OWNER_PERMISSIONS - {
    "company.manage",
    "user.manage",
    "subscription.manage",
    "backup.manage",
}

_ACCOUNTANT_PERMISSIONS = {
    "company.view",
    "exchange_rate.view",
    "exchange_rate.manage",
    "branch.view",
    "audit.view",
    "accounting.view",
    "accounting.manage",
    "accounting.edit",
    "accounting.print",
    "accounting.export",
    "accounting.post",
    "accounting.cancel",
    "inventory.view",
    "inventory.print",
    "inventory.export",
    "inventory.approve_adjustment",
    "sales.view",
    "sales.print",
    "sales.export",
    "sales.return_cancel",
    "sales.view_prices",
    "sales.discount_voucher_view",
    "sales.discount_voucher_create",
    "sales.discount_voucher_post",
    "sales.discount_voucher_cancel",
    "sales.discount_voucher_print",
    "sales.discount_voucher_export",
    "purchases.view",
    "purchases.print",
    "purchases.export",
    "purchases.return",
    "purchases.cancel",
    "purchases.payment",
    "purchases.discount_voucher_view",
    "purchases.discount_voucher_create",
    "purchases.discount_voucher_post",
    "purchases.discount_voucher_cancel",
    "purchases.discount_voucher_print",
    "purchases.discount_voucher_export",
    "contacts.view",
    "contacts.manage",
    "contacts.edit",
    "contacts.print",
    "contacts.export",
    "contacts.opening_balance",
    "contacts.import",
    "contacts.import_rollback",
    "treasury.view",
    "treasury.manage",
    "treasury.print",
    "treasury.export",
    "treasury.receipt",
    "treasury.cancel",
    "reports.view",
    "reports.print",
    "reports.export",
    "ai.view",
    "ai.manage",
    "module.dashboard",
    "module.sales",
    "module.purchases",
    "module.inventory",
    "module.contacts",
    "module.accounts",
    "module.cash_banks",
    "module.reports",
    "module.ai",
    "module.settings",
}

_CASHIER_PERMISSIONS = {
    "company.view",
    "exchange_rate.view",
    "branch.view",
    "sales.view",
    "sales.manage",
    "sales.pos",
    "sales.receipt",
    "sales.print",
    "sales.view_prices",
    "sales.discount_voucher_view",
    "contacts.view",
    "treasury.view",
    "treasury.receipt",
    "treasury.print",
    "module.dashboard",
    "module.sales",
    "module.contacts",
    "module.cash_banks",
}

_EMPLOYEE_PERMISSIONS = {
    "company.view",
    "branch.view",
    "sales.view",
    "sales.manage",
    "sales.print",
    "sales.view_prices",
    "sales.discount_voucher_view",
    "purchases.view",
    "purchases.print",
    "inventory.view",
    "inventory.print",
    "contacts.view",
    "contacts.manage",
    "module.dashboard",
    "module.sales",
    "module.purchases",
    "module.inventory",
    "module.contacts",
}

_WAREHOUSE_KEEPER_PERMISSIONS = {
    "company.view",
    "branch.view",
    "inventory.view",
    "inventory.manage",
    "inventory.edit",
    "inventory.print",
    "inventory.export",
    "inventory.approve_adjustment",
    "sales.view_quantities_only",
    "purchases.view",
    "purchases.manage",
    "purchases.return",
    "purchases.print",
    "contacts.view",
    "module.dashboard",
    "module.sales",
    "module.purchases",
    "module.inventory",
    "module.contacts",
}

_VIEWER_PERMISSIONS = {
    "company.view",
    "exchange_rate.view",
    "branch.view",
    "accounting.view",
    "inventory.view",
    "sales.view",
    "sales.view_prices",
    "sales.discount_voucher_view",
    "purchases.view",
    "purchases.discount_voucher_view",
    "contacts.view",
    "treasury.view",
    "reports.view",
    "module.dashboard",
    "module.sales",
    "module.purchases",
    "module.inventory",
    "module.contacts",
    "module.accounts",
    "module.cash_banks",
    "module.reports",
}


# Role -> default template permission keys
ROLE_PERMISSIONS = {
    "OWNER": _OWNER_PERMISSIONS,
    "MANAGER": _MANAGER_PERMISSIONS,
    "ACCOUNTANT": _ACCOUNTANT_PERMISSIONS,
    "CASHIER": _CASHIER_PERMISSIONS,
    "EMPLOYEE": _EMPLOYEE_PERMISSIONS,
    "WAREHOUSE_KEEPER": _WAREHOUSE_KEEPER_PERMISSIONS,
    "VIEWER": _VIEWER_PERMISSIONS,
}


def get_role_permissions(role: str) -> set[str]:
    return set(ROLE_PERMISSIONS.get(role, set()))


def _derive_module_permissions(perms: set[str]) -> set[str]:
    """Ensure module.* permissions stay consistent with granted section actions."""
    out = set(perms)
    for sec in PERMISSION_MATRIX_SECTIONS:
        sec_keys = set(sec["actions"].values()) | set(sec.get("extra", []))
        if out & sec_keys:
            out.add(sec["module_permission"])
    return out


SYSTEM_ROLE_DEFAULT_NAMES = {
    "OWNER": "مالك الشركة",
    "MANAGER": "مدير",
    "ACCOUNTANT": "محاسب",
    "CASHIER": "كاشير",
    "EMPLOYEE": "موظف",
    "WAREHOUSE_KEEPER": "أمين مخزن",
    "VIEWER": "مشاهد فقط",
}


def get_effective_permissions(membership) -> set[str]:
    """Return effective permissions for a CompanyMembership.

    - Inactive or missing membership -> empty set
    - OWNER -> always full permissions (cannot be locked out)
    - Non-OWNER with custom_permissions list -> exact customized override
    - Non-OWNER with custom_role FK -> live permissions from CompanyRole
    - Non-OWNER with system role code -> live permissions from CompanyRole(company, code) if seeded, else ROLE_PERMISSIONS
    """
    if membership is None or not getattr(membership, "is_active", False):
        return set()
    if membership.role == "OWNER":
        return set(_OWNER_PERMISSIONS)
    if getattr(membership, "custom_role_id", None):
        cr = membership.custom_role
        if cr and cr.code == "OWNER":
            return set(_OWNER_PERMISSIONS)
    custom = getattr(membership, "custom_permissions", None)
    if custom is not None:
        clean = {p for p in custom if p in ALL_PERMISSION_KEYS}
        return _derive_module_permissions(clean)
    if getattr(membership, "custom_role_id", None):
        cr = membership.custom_role
        if cr is not None:
            clean = {p for p in (cr.permissions or []) if p in ALL_PERMISSION_KEYS}
            return _derive_module_permissions(clean)
    # Check DB-backed editable system role for this company
    from apps.tenants.models import CompanyRole
    db_role = CompanyRole.objects.filter(
        company_id=membership.company_id,
        code=membership.role,
    ).only("permissions", "is_locked").first()
    if db_role is not None:
        if db_role.is_locked:
            return set(_OWNER_PERMISSIONS)
        clean = {p for p in (db_role.permissions or []) if p in ALL_PERMISSION_KEYS}
        return _derive_module_permissions(clean)
    return get_role_permissions(membership.role)


def membership_has_permission(membership, perm_key: str) -> bool:
    if membership is None or not getattr(membership, "is_active", False):
        return False
    return perm_key in get_effective_permissions(membership)


def get_allowed_branch_ids(company, membership) -> set | None:
    """Return set of allowed branch UUIDs, or None if all company branches are allowed."""
    if membership is None or not getattr(membership, "is_active", False):
        return set()
    if membership.role == "OWNER":
        return None
    explicit_ids = list(membership.allowed_branches.values_list("id", flat=True))
    if explicit_ids:
        return set(explicit_ids)
    if membership.branch_scope == "SINGLE_BRANCH":
        return {membership.assigned_branch_id} if membership.assigned_branch_id else set()
    return None


def resolve_effective_branch_ids(
    *,
    company,
    membership,
    explicit_branch_id=None,
    active_branch=None,
    branch_view_mode: str = "ALL",
) -> set | None:
    """Resolve the exact branch UUID set to filter queries by (None = all company branches).

    Enforces:
    - Company isolation (a branch from another company is NEVER matched)
    - User branch scope (SINGLE_BRANCH / allowed_branches M2M can NEVER widen)
    - Explicit 'ALL' mode vs specific active branch selected by user
    """
    from apps.tenants.models import Branch

    allowed = get_allowed_branch_ids(company, membership)

    raw = str(explicit_branch_id).strip() if explicit_branch_id is not None else ""
    if raw:
        if raw.upper() == "ALL":
            return set(allowed) if allowed is not None else None
        qs = Branch.objects.for_company(company).filter(id=raw)
        if allowed is not None:
            qs = qs.filter(id__in=allowed)
        b = qs.only("id").first()
        return {b.id} if b is not None else set()

    if branch_view_mode == "SINGLE" and active_branch is not None:
        if active_branch.company_id == company.id and (allowed is None or active_branch.id in allowed):
            return {active_branch.id}
    return set(allowed) if allowed is not None else None


def resolve_request_branch_ids(request, explicit_branch_id=None) -> set | None:
    """Convenience wrapper for DRF APIViews."""
    raw = explicit_branch_id if explicit_branch_id is not None else request.query_params.get("branch_id")
    return resolve_effective_branch_ids(
        company=request.tenant_company,
        membership=request.tenant_membership,
        explicit_branch_id=raw,
        active_branch=getattr(request, "tenant_branch", None),
        branch_view_mode=getattr(request, "tenant_branch_view_mode", "SINGLE"),
    )


def get_allowed_warehouse_ids(company, membership) -> set | None:
    """Return set of explicitly allowed warehouse UUIDs, or None if all warehouses in allowed branches are allowed."""
    if membership is None or not getattr(membership, "is_active", False):
        return set()
    if membership.role == "OWNER":
        return None
    explicit_ids = list(membership.allowed_warehouses.values_list("id", flat=True))
    if explicit_ids:
        return set(explicit_ids)
    return None


def get_allowed_cash_account_ids(company, membership) -> set | None:
    """Return set of explicitly allowed CashBankAccount UUIDs, or None if all accounts in allowed branches are allowed."""
    if membership is None or not getattr(membership, "is_active", False):
        return set()
    if membership.role == "OWNER":
        return None
    explicit_ids = list(membership.allowed_cash_accounts.values_list("id", flat=True))
    if explicit_ids:
        return set(explicit_ids)
    return None


READ_ONLY_ALLOWED_WRITE_PREFIXES = (
    "/api/v1/auth/",
    "/api/v1/tenants/subscription/request/",
    "/api/v1/tenants/backups/",
    "/api/v1/audit/notifications/",
    "/api/v1/platform/",
)


class IsPlatformOwner(BasePermission):
    """Strictly grants access ONLY to the LEDAR Platform Owner (is_superuser)."""

    message = "هذا القسم مخصص لمالك المنصة فقط."

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and getattr(request.user, "is_superuser", False)
        )


class HasActiveTenantContext(BasePermission):
    def has_permission(self, request, view):
        has_ctx = bool(
            request.user
            and request.user.is_authenticated
            and getattr(request, "tenant_company", None) is not None
            and getattr(request, "tenant_membership", None) is not None
        )
        if not has_ctx:
            return False

        # Enforce subscription Read-Only mode for EXPIRED or SUSPENDED companies on write methods
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            path = getattr(request, "path", "") or ""
            if not any(path.startswith(prefix) for prefix in READ_ONLY_ALLOWED_WRITE_PREFIXES):
                from apps.core.exceptions import PermissionDeniedError
                from apps.tenants.subscription_backup import SubscriptionService

                is_ro, _st, ro_msg = SubscriptionService.get_read_only_state(
                    company=request.tenant_company
                )
                if is_ro:
                    raise PermissionDeniedError(
                        code="SUBSCRIPTION_READ_ONLY",
                        message=ro_msg,
                    )
        return True


def require_tenant_permission(perm_key: str):
    class _TenantPermission(HasActiveTenantContext):
        def has_permission(self, request, view):
            if not super().has_permission(request, view):
                return False
            return membership_has_permission(request.tenant_membership, perm_key)

    return _TenantPermission


def require_any_tenant_permission(*perm_keys: str):
    class _AnyTenantPermission(HasActiveTenantContext):
        def has_permission(self, request, view):
            if not super().has_permission(request, view):
                return False
            return any(membership_has_permission(request.tenant_membership, k) for k in perm_keys)

    return _AnyTenantPermission
