from apps.tenants.models import Branch, CompanyMembership


class TenantContextMiddleware:
    """Resolves and validates active company & branch from session on every request."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.tenant_company = None
        request.tenant_branch = None
        request.tenant_membership = None
        request.tenant_branch_view_mode = "SINGLE"

        user = getattr(request, "user", None)
        if user and user.is_authenticated:
            company_id = request.session.get("active_company_id")
            branch_id = request.session.get("active_branch_id")

            if company_id:
                membership = (
                    CompanyMembership.objects.select_related("company", "assigned_branch", "custom_role")
                    .filter(
                        user=user,
                        company_id=company_id,
                        is_active=True,
                        company__is_active=True,
                    )
                    .first()
                )
                if membership:
                    request.tenant_membership = membership
                    request.tenant_company = membership.company

                    from apps.core.permissions import get_allowed_branch_ids

                    allowed_branch_ids = get_allowed_branch_ids(membership.company, membership)
                    branch = None
                    if allowed_branch_ids is not None:
                        if branch_id:
                            branch = Branch.objects.filter(
                                id=branch_id,
                                company=membership.company,
                                is_active=True,
                            ).filter(id__in=allowed_branch_ids).first()
                        if branch is None:
                            branch = (
                                Branch.objects.filter(
                                    company=membership.company,
                                    is_active=True,
                                    id__in=allowed_branch_ids,
                                )
                                .order_by("created_at")
                                .first()
                            )
                        if branch:
                            request.session["active_branch_id"] = str(branch.id)
                    else:
                        if branch_id:
                            branch = Branch.objects.filter(
                                id=branch_id,
                                company=membership.company,
                                is_active=True,
                            ).first()
                        if branch is None:
                            branch = (
                                Branch.objects.filter(
                                    company=membership.company,
                                    is_active=True,
                                )
                                .order_by("created_at")
                                .first()
                            )
                            if branch:
                                request.session["active_branch_id"] = str(branch.id)
                    request.tenant_branch = branch
                    raw_view_mode = request.session.get("branch_view_mode", "SINGLE")
                    can_all = (
                        allowed_branch_ids is None
                        or len(allowed_branch_ids) > 1
                    ) and membership.branch_scope != CompanyMembership.BranchScope.SINGLE_BRANCH
                    request.tenant_branch_view_mode = "ALL" if (can_all and raw_view_mode == "ALL") else "SINGLE"
                else:
                    # Revoked or invalid company in session: clear immediately
                    request.session.pop("active_company_id", None)
                    request.session.pop("active_branch_id", None)
                    request.session.pop("branch_view_mode", None)

        return self.get_response(request)
