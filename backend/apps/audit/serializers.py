from rest_framework import serializers
from apps.audit.models import AuditLog


class AuditLogSerializer(serializers.ModelSerializer):
    actor_email = serializers.SerializerMethodField()
    actor_name = serializers.SerializerMethodField()
    branch_name = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "action",
            "actor_email",
            "actor_name",
            "branch_name",
            "target_type",
            "target_id",
            "metadata",
            "ip_address",
            "created_at",
        ]

    def get_actor_email(self, obj):
        return obj.actor.email if obj.actor else None

    def get_actor_name(self, obj):
        return obj.actor.full_name if obj.actor else None

    def get_branch_name(self, obj):
        return obj.branch.name if obj.branch else None
