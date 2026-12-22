from rest_framework.permissions import BasePermission


# Role -> allowed permission keys
ROLE_PERMISSIONS = {
    "OWNER": {
        "company.view",
        "company.manage",
        "exchange_rate.view",
        "exchange_rate.manage",
        "branch.view",
        "branch.manage",
        "user.view",
        "user.manage",
        "subscription.view",
        "subscription.manage",
        "backup.view",
        "backup.manage",
        "audit.view",
        "accounting.view",
        "accounting.manage",
        "inventory.view",
        "inventory.manage",
        "inventory.approve_adjustment",
        "sales.view",
        "sales.manage",
        "sales.pos",
        "sales.return_cancel",
        "sales.receipt",
        "sales.view_prices",
        "purchases.view",
        "purchases.manage",
        "purchases.return",
        "purchases.cancel",
        "purchases.payment",
        "contacts.view",
        "contacts.manage",
        "contacts.opening_balance",
        "treasury.view",
        "treasury.manage",
        "treasury.receipt",
        "treasury.cancel",
        "reports.view",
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
    },
    "MANAGER": {
        "company.view",
        "exchange_rate.view",
        "exchange_rate.manage",
        "branch.view",
        "branch.manage",
        "user.view",
        "subscription.view",
        "backup.view",
        "audit.view",
        "accounting.view",
        "accounting.manage",
        "inventory.view",
        "inventory.manage",
        "inventory.approve_adjustment",
        "sales.view",
        "sales.manage",
        "sales.pos",
        "sales.return_cancel",
        "sales.receipt",
        "sales.view_prices",
        "purchases.view",
        "purchases.manage",
        "purchases.return",
        "purchases.cancel",
        "purchases.payment",
        "contacts.view",
        "contacts.manage",
        "contacts.opening_balance",
        "treasury.view",
        "treasury.manage",
        "treasury.receipt",
        "treasury.cancel",
        "reports.view",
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
    },
    "ACCOUNTANT": {
        "company.view",
        "exchange_rate.view",
        "exchange_rate.manage",
        "branch.view",
        "audit.view",
        "accounting.view",
        "accounting.manage",
        "inventory.view",
        "inventory.approve_adjustment",
        "sales.view",
        "sales.return_cancel",
        "sales.view_prices",
        "purchases.view",
        "purchases.return",
        "purchases.cancel",
        "purchases.payment",
        "contacts.view",
        "contacts.manage",
        "contacts.opening_balance",
        "treasury.view",
        "treasury.manage",
        "treasury.receipt",
        "treasury.cancel",
        "reports.view",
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
    },
    "CASHIER": {
        "company.view",
        "exchange_rate.view",
        "branch.view",
        "sales.view",
        "sales.manage",
        "sales.pos",
        "sales.receipt",
        "sales.view_prices",
        "contacts.view",
        "treasury.view",
        "treasury.receipt",
        "module.dashboard",
        "module.sales",
        "module.contacts",
        "module.cash_banks",
    },
    "WAREHOUSE_KEEPER": {
        "company.view",
        "branch.view",
        "inventory.view",
        "inventory.manage",
        "inventory.approve_adjustment",
        "sales.view_quantities_only",
        "purchases.view",
        "purchases.manage",
        "purchases.return",
        "contacts.view",
        "module.dashboard",
        "module.sales",
        "module.purchases",
        "module.inventory",
        "module.contacts",
    },
    "VIEWER": {
        "company.view",
        "exchange_rate.view",
        "branch.view",
        "accounting.view",
        "inventory.view",
        "sales.view",
        "sales.view_prices",
        "purchases.view",
        "contacts.view",
        "treasury.view",
        "reports.view",
        "ai.view",
        "module.dashboard",
        "module.sales",
        "module.purchases",
        "module.inventory",
        "module.contacts",
        "module.accounts",
        "module.cash_banks",
        "module.reports",
        "module.ai",
    },
}


def get_role_permissions(role: str) -> set[str]:
    return set(ROLE_PERMISSIONS.get(role, set()))


def membership_has_permission(membership, perm_key: str) -> bool:
    if membership is None or not membership.is_active:
        return False
    return perm_key in ROLE_PERMISSIONS.get(membership.role, set())


class HasActiveTenantContext(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and getattr(request, "tenant_company", None) is not None
            and getattr(request, "tenant_membership", None) is not None
        )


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
