import logging
from rest_framework import status
from rest_framework.exceptions import APIException, AuthenticationFailed, NotAuthenticated, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)


class ServiceError(Exception):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "SERVICE_ERROR"

    def __init__(self, code: str = None, message: str = "Request could not be processed.", extra: dict = None, status_code: int = None):
        super().__init__(message)
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code
        self.message = message
        self.extra = extra or {}


class ValidationServiceError(ServiceError):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "VALIDATION_ERROR"


class PermissionDeniedError(ServiceError):
    status_code = status.HTTP_403_FORBIDDEN
    code = "PERMISSION_DENIED"


class NotFoundServiceError(ServiceError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "NOT_FOUND"


class AccountLockedError(ServiceError):
    status_code = status.HTTP_423_LOCKED
    code = "ACCOUNT_LOCKED"


def ledar_exception_handler(exc, context):
    if isinstance(exc, ServiceError):
        payload = {"code": exc.code, "message": exc.message}
        if exc.extra:
            payload["details"] = exc.extra
        return Response(payload, status=exc.status_code)

    response = exception_handler(exc, context)
    if response is not None:
        if isinstance(exc, (NotAuthenticated, AuthenticationFailed)):
            return Response(
                {"code": "AUTHENTICATION_REQUIRED", "message": "Authentication required."},
                status=response.status_code,
            )
        if isinstance(exc, PermissionDenied):
            return Response(
                {"code": "PERMISSION_DENIED", "message": "You do not have permission to perform this action."},
                status=response.status_code,
            )
        if isinstance(exc, ValidationError):
            return Response(
                {"code": "VALIDATION_ERROR", "message": "Invalid input.", "errors": response.data},
                status=response.status_code,
            )
        if isinstance(exc, APIException):
            return Response(
                {"code": "API_ERROR", "message": "Request could not be processed."},
                status=response.status_code,
            )
        return response

    # Never expose internal server, SQL, or traceback details
    logger.exception("Unhandled server exception", exc_info=exc)
    return Response(
        {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred."},
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
