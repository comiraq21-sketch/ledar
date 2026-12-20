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
        return AuditLog.objects.create(
            company=company,
            branch=branch,
            actor=actor,
            action=action,
            target_type=target_type,
            target_id=str(target_id) if target_id else "",
            metadata=metadata or {},
            ip_address=get_client_ip(request),
        )

    @staticmethod
    def list_for_company(*, company, limit: int = 100):
        return (
            AuditLog.objects.for_company(company)
            .select_related("actor", "branch")
            .order_by("-created_at")[:limit]
        )
