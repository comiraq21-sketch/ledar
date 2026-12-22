from django.urls import path
from apps.audit.views import (
    AuditLogListView,
    NotificationDeleteView,
    NotificationListView,
    NotificationMarkAllReadView,
    NotificationMarkReadView,
)

urlpatterns = [
    path("logs/", AuditLogListView.as_view(), name="audit-log-list"),
    path("notifications/", NotificationListView.as_view(), name="notifications-list"),
    path("notifications/read-all/", NotificationMarkAllReadView.as_view(), name="notifications-read-all"),
    path("notifications/<uuid:notification_id>/read/", NotificationMarkReadView.as_view(), name="notifications-mark-read"),
    path("notifications/<uuid:notification_id>/", NotificationDeleteView.as_view(), name="notifications-delete"),
]
