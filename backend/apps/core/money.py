from decimal import Decimal, InvalidOperation


def to_decimal(value) -> Decimal:
    """Convert a string, int, or Decimal to Decimal. Explicitly forbids float."""
    if isinstance(value, float):
        raise ValueError("FLOAT_FORBIDDEN")
    if isinstance(value, Decimal):
        return value
    if isinstance(value, (int, str)):
        try:
            d = Decimal(str(value).strip())
        except InvalidOperation as exc:
            raise ValueError("INVALID_DECIMAL") from exc
        if d.is_nan() or d.is_infinite():
            raise ValueError("INVALID_DECIMAL")
        return d
    raise ValueError("INVALID_DECIMAL")


def validate_positive_decimal(value) -> Decimal:
    d = to_decimal(value)
    if d <= Decimal("0"):
        raise ValueError("MUST_BE_POSITIVE")
    return d
