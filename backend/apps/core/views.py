from django.conf import settings
from django.http import JsonResponse
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthCheckView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response(
            {
                "status": "ok",
                "app": settings.APP_NAME,
                "version": settings.APP_VERSION,
                "build_date": settings.BUILD_DATE,
            }
        )


def custom_404_view(request, exception=None):
    return JsonResponse(
        {"code": "NOT_FOUND", "message": "Resource not found."},
        status=404,
    )


def custom_500_view(request):
    return JsonResponse(
        {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred."},
        status=500,
    )
