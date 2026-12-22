from apps.audit.models import AuditLog


def get_client_ip(request) -> str | None:
    if request is None:
        return None
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    if xff:
        return xff.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


class AuditService:
    @staticmethod
    def log(
        *,
        action: str,
        actor=None,
        company=None,
        branch=None,
        target_type: str = "",
        target_id: str = "",
        metadata: dict | None = None,
        request=None,
    ) -> AuditLog:
        log = AuditLog.objects.create(
            company=company,
            branch=branch,
            actor=actor,
            action=action,
            target_type=target_type,
            target_id=str(target_id) if target_id else "",
            metadata=metadata or {},
            ip_address=get_client_ip(request),
        )
        from apps.audit.notifications import NotificationService
        NotificationService.record_from_audit(log)
        return log

    @staticmethod
    def list_for_company(
        *,
        company,
        limit: int = 200,
        search: str | None = None,
        action: str | None = None,
        date_from=None,
        date_to=None,
    ):
        from django.db.models import Q

        qs = AuditLog.objects.for_company(company).select_related("actor", "branch")
        if action:
            qs = qs.filter(action=action)
        if date_from:
            qs = qs.filter(created_at__date__gte=date_from)
        if date_to:
            qs = qs.filter(created_at__date__lte=date_to)
        if search:
            term = search.strip()
            qs = qs.filter(
                Q(action__icontains=term)
                | Q(target_type__icontains=term)
                | Q(target_id__icontains=term)
                | Q(actor__email__icontains=term)
                | Q(actor__full_name__icontains=term)
            )
        safe_limit = max(1, min(int(limit or 200), 500))
        return qs.order_by("-created_at")[:safe_limit]
