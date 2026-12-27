import json
import os
import re
from apps.core.exceptions import ValidationServiceError

MAX_TEMPLATE_BYTES = 250 * 1024  # 250 KB
ALLOWED_EXTENSIONS = {".html", ".htm", ".json"}
VOUCHER_KEYS = (
    "discount_allowance",
    "receipt",
    "payment",
    "currency_exchange",
    "cash_transfer",
)
VALID_TARGETS = {
    "invoice",
    "thermal",
    "report",
    *(f"voucher_{k}" for k in VOUCHER_KEYS),
}

_DANGEROUS_BLOCK_RE = re.compile(
    r"<\s*(script|iframe|object|embed|applet|form|frame|frameset)\b[^>]*>.*?<\s*/\s*\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_DANGEROUS_SELF_CLOSING_RE = re.compile(
    r"<\s*/?\s*(script|iframe|object|embed|applet|form|frame|frameset|meta|base|link)\b[^>]*>",
    re.IGNORECASE | re.DOTALL,
)
_EVENT_HANDLER_RE = re.compile(
    r"""\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""",
    re.IGNORECASE,
)
_JS_URI_RE = re.compile(
    r"""(href|src|action|xlink:href)\s*=\s*(["']?)\s*(?:javascript|vbscript|data\s*:\s*text/html|data\s*:\s*application)[^"'\s>]*\2""",
    re.IGNORECASE,
)
_CSS_DANGEROUS_RE = re.compile(
    r"(?:@import\b[^;]*;?|expression\s*\([^)]*\)|behavior\s*:[^;\"']*;?|-moz-binding\s*:[^;\"']*;?|javascript\s*:)",
    re.IGNORECASE,
)
_HTML_OR_PLACEHOLDER_RE = re.compile(r"(<[a-zA-Z][^>]*>|\{\{\s*[a-zA-Z0-9_]+\s*\}\})")


def sanitize_external_template_html(raw_html: str) -> tuple[str, list[str]]:
    if not isinstance(raw_html, str):
        raise ValidationServiceError(
            code="INVALID_TEMPLATE",
            message="Template content must be valid text.",
        )
    if len(raw_html.encode("utf-8", errors="ignore")) > MAX_TEMPLATE_BYTES:
        raise ValidationServiceError(
            code="TEMPLATE_TOO_LARGE",
            message="Template file exceeds the maximum allowed size (250 KB).",
        )

    warnings: list[str] = []
    cleaned = raw_html

    if _DANGEROUS_BLOCK_RE.search(cleaned):
        cleaned = _DANGEROUS_BLOCK_RE.sub("", cleaned)
        warnings.append("Removed blocked executable tags (<script>, <iframe>, <object>, <form>).")

    if _DANGEROUS_SELF_CLOSING_RE.search(cleaned):
        cleaned = _DANGEROUS_SELF_CLOSING_RE.sub("", cleaned)
        warnings.append("Removed disallowed embedded/meta tags.")

    if _EVENT_HANDLER_RE.search(cleaned):
        cleaned = _EVENT_HANDLER_RE.sub("", cleaned)
        warnings.append("Removed inline JavaScript event handlers (on*).")

    if _JS_URI_RE.search(cleaned):
        cleaned = _JS_URI_RE.sub(r'\1="#"', cleaned)
        warnings.append("Removed unsafe javascript:/data: URLs.")

    if _CSS_DANGEROUS_RE.search(cleaned):
        cleaned = _CSS_DANGEROUS_RE.sub("", cleaned)
        warnings.append("Removed unsafe CSS directives (@import / expression).")

    cleaned = cleaned.strip()
    if not cleaned or not _HTML_OR_PLACEHOLDER_RE.search(cleaned):
        raise ValidationServiceError(
            code="INVALID_TEMPLATE",
            message="Template does not contain valid HTML/CSS markup or LEDAR placeholders after sanitization.",
        )
    return cleaned, warnings


def parse_uploaded_template_file(*, filename: str, raw_bytes: bytes, target: str) -> dict:
    clean_target = (target or "invoice").strip().lower()
    if clean_target not in VALID_TARGETS:
        raise ValidationServiceError(
            code="INVALID_TARGET",
            message="Template target must be 'invoice', 'thermal', 'report', or a valid 'voucher_<type>' key.",
        )

    safe_name = os.path.basename((filename or "").strip())
    ext = os.path.splitext(safe_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValidationServiceError(
            code="INVALID_TEMPLATE_FILE",
            message="Only .html, .htm, or LEDAR .json template files are accepted.",
        )

    if not raw_bytes:
        raise ValidationServiceError(code="EMPTY_TEMPLATE", message="Uploaded template file is empty.")

    if len(raw_bytes) > MAX_TEMPLATE_BYTES:
        raise ValidationServiceError(
            code="TEMPLATE_TOO_LARGE",
            message="Template file exceeds the maximum allowed size (250 KB).",
        )

    if b"\x00" in raw_bytes:
        raise ValidationServiceError(
            code="INVALID_TEMPLATE_ENCODING",
            message="Binary files are not supported. Upload a UTF-8 HTML/CSS or LEDAR JSON template.",
        )

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValidationServiceError(
            code="INVALID_TEMPLATE_ENCODING",
            message="Template file must be valid UTF-8 text.",
        ) from exc

    config_patch = None
    template_name = safe_name
    warnings: list[str] = []

    if ext == ".json":
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValidationServiceError(
                code="INVALID_TEMPLATE_JSON",
                message="Invalid JSON template file.",
            ) from exc
        if not isinstance(payload, dict):
            raise ValidationServiceError(code="INVALID_TEMPLATE_JSON", message="JSON template must be an object.")

        raw_html = payload.get("html") or payload.get("external_template_html")
        if not raw_html and clean_target.startswith("voucher_") and isinstance(payload.get("vouchers"), dict):
            v_key = clean_target[len("voucher_"):]
            target_obj = payload["vouchers"].get(v_key)
            if isinstance(target_obj, dict):
                raw_html = target_obj.get("external_template_html")
                config_patch = {
                    k: v
                    for k, v in target_obj.items()
                    if k not in {"external_template_html", "external_template_enabled", "external_template_name"}
                }
        if not raw_html and isinstance(payload.get(clean_target), dict):
            target_obj = payload[clean_target]
            raw_html = target_obj.get("external_template_html")
            config_patch = {
                k: v
                for k, v in target_obj.items()
                if k not in {"external_template_html", "external_template_enabled", "external_template_name"}
            }
        if payload.get("name"):
            template_name = str(payload["name"])[:120]

        if raw_html:
            clean_html, warnings = sanitize_external_template_html(str(raw_html))
        elif config_patch:
            clean_html = ""
        else:
            raise ValidationServiceError(
                code="INVALID_TEMPLATE_JSON",
                message="JSON template must include 'html' markup or a valid LEDAR design configuration.",
            )
    else:
        clean_html, warnings = sanitize_external_template_html(text)

    return {
        "valid": True,
        "name": template_name[:120],
        "target": clean_target,
        "html": clean_html,
        "warnings": warnings,
        "config_patch": config_patch,
    }


def _sanitize_template_section(sec_val: dict) -> dict:
    sec_copy = dict(sec_val)
    raw_html = sec_copy.get("external_template_html")
    if isinstance(raw_html, str) and raw_html.strip():
        clean_html, _ = sanitize_external_template_html(raw_html)
        sec_copy["external_template_html"] = clean_html
    elif raw_html is not None and not str(raw_html).strip():
        sec_copy["external_template_html"] = ""
        sec_copy["external_template_enabled"] = False
    if "external_template_name" in sec_copy and isinstance(sec_copy["external_template_name"], str):
        sec_copy["external_template_name"] = sec_copy["external_template_name"].strip()[:120]
    return sec_copy


def sanitize_print_settings_payload(print_settings: dict) -> dict:
    """Enforce server-side sanitization on any external template HTML persisted in Company.print_settings."""
    sanitized = dict(print_settings)
    for section in ("invoice", "thermal", "report"):
        sec_val = sanitized.get(section)
        if isinstance(sec_val, dict):
            sanitized[section] = _sanitize_template_section(sec_val)
    vouchers_val = sanitized.get("vouchers")
    if isinstance(vouchers_val, dict):
        clean_vouchers = {}
        for v_key, v_cfg in vouchers_val.items():
            if v_key in VOUCHER_KEYS and isinstance(v_cfg, dict):
                clean_vouchers[v_key] = _sanitize_template_section(v_cfg)
        sanitized["vouchers"] = clean_vouchers
    return sanitized
