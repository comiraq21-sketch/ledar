import re


def next_short_code(*, model_cls, company, field_name: str, prefix: str, lock: bool = True) -> str:
    """
    Generate a canonical LEDAR short code: 2 uppercase English letters + 4 digits (e.g. SI0001, PI0002, JE0001).
    No year, no dashes.
    """
    clean_prefix = re.sub(r"[^A-Za-z]", "", (prefix or "ID")).upper()[:2].ljust(2, "X")
    qs = model_cls.objects
    if lock:
        qs = qs.select_for_update(of=("self",))
    if hasattr(qs, "for_company"):
        qs = qs.for_company(company)
    else:
        qs = qs.filter(company=company)
    existing_vals = list(qs.values_list(field_name, flat=True))
    existing_set = {(v or "").strip().upper() for v in existing_vals}
    pattern = re.compile(rf"^{re.escape(clean_prefix)}(\d+)$")
    max_num = 0
    for val in existing_set:
        m = pattern.match(val)
        if m:
            n = int(m.group(1))
            if n > max_num:
                max_num = n
    nxt = max_num + 1
    while True:
        candidate = f"{clean_prefix}{nxt:04d}"
        if candidate not in existing_set:
            return candidate
        nxt += 1
