import csv
import io
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from django.db import transaction
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import Contact, ContactImportBatch, ContactImportBatchItem
from apps.contacts.services import ContactService
from apps.core.exceptions import (
    NotFoundServiceError,
    PermissionDeniedError,
    ValidationServiceError,
)
from apps.core.permissions import get_allowed_branch_ids, membership_has_permission
from apps.tenants.models import Branch, Company, CompanyMembership, Currency
from apps.tenants.services import ExchangeRateService


ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


def _norm_str(val) -> str:
    if val is None:
        return ""
    return str(val).strip()


def _norm_phone(val: str) -> str:
    return "".join(ch for ch in (val or "") if ch.isdigit() or ch == "+")


def _parse_decimal_val(raw) -> Decimal | None:
    s = _norm_str(raw).replace(",", "").replace(" ", "")
    if not s:
        return ZERO
    try:
        d = Decimal(s)
        if not d.is_finite():
            return None
        return d.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        return None


def _parse_currency(raw: str) -> str | None:
    s = _norm_str(raw).upper()
    if not s:
        return Currency.IQD
    if s in ("IQD", "دينار", "د.ع", "دينار عراقي", "DINAR"):
        return Currency.IQD
    if s in ("USD", "دولار", "$", "دولار أمريكي", "DOLLAR"):
        return Currency.USD
    return None


def _parse_direction(raw: str, contact_type: str) -> str | None:
    """Return 'DEBIT' (عليه) or 'CREDIT' (له) or None if invalid."""
    s = _norm_str(raw).lower()
    if not s:
        # Default natural direction: Customer -> عليه (DEBIT), Supplier -> له (CREDIT)
        return "DEBIT" if contact_type == Contact.ContactType.CUSTOMER else "CREDIT"
    if s in ("عليه", "مدين", "debit", "dr", "receivable", "قەرزدار"):
        return "DEBIT"
    if s in ("له", "دائن", "credit", "cr", "payable", "خاوەن ماف"):
        return "CREDIT"
    return None


HEADER_ALIASES = {
    "name": {"name", "الاسم", "اسم العميل", "اسم المورد", "العميل", "المورد", "ناو"},
    "phone": {"phone", "الهاتف", "رقم الهاتف", "موبايل", "تلفون", "مۆبایل", "ژمارەی مۆبایل"},
    "address": {"address", "العنوان", "ناونیشان"},
    "opening_balance": {"opening_balance", "balance", "الرصيد الافتتاحي", "الرصيد", "باڵانسی سەرەتایی"},
    "direction": {"direction", "balance_direction", "اتجاه الرصيد", "الاتجاه", "ئاراستەی باڵانس"},
    "currency": {"currency", "العملة", "دراو"},
    "branch": {"branch", "الفرع", "لق"},
    "notes": {"notes", "note", "ملاحظة", "ملاحظات", "تێبینی"},
}


def _map_headers(raw_headers: list[str]) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for idx, h in enumerate(raw_headers):
        norm = _norm_str(h).lower().replace("_", " ").strip()
        norm_u = _norm_str(h).lower().strip()
        for canonical, aliases in HEADER_ALIASES.items():
            if norm in aliases or norm_u in aliases:
                if canonical not in mapping:
                    mapping[canonical] = idx
                break
    return mapping


def _ensure_opening_balance_account(company: Company) -> Account:
    """Return Equity account '3103' (حساب الأرصدة الافتتاحية) or create it under Equity (3000)."""
    ChartOfAccountsService.ensure_default_chart(company=company)
    acc = Account.objects.for_company(company).filter(system_code="OPENING_BALANCES").first()
    if acc:
        return acc
    acc = Account.objects.for_company(company).filter(code="3103").first()
    if acc:
        return acc
    equity_parent = Account.objects.for_company(company).filter(code="3000").first()
    if equity_parent is None:
        return Account.objects.for_company(company).get(system_code="CAPITAL")
    return Account.objects.create(
        company=company,
        code="3103",
        name="حساب الأرصدة الافتتاحية",
        parent=equity_parent,
        account_type=Account.AccountType.EQUITY,
        normal_balance=Account.NormalBalance.CREDIT,
        is_postable=True,
        is_active=True,
        is_system=True,
        system_code="OPENING_BALANCES",
    )


def _next_batch_number(company: Company, on_date: date) -> str:
    prefix = f"IMP-{on_date.year}-"
    existing = (
        ContactImportBatch.objects.select_for_update()
        .for_company(company)
        .filter(batch_number__startswith=prefix)
        .order_by("-batch_number")
        .values_list("batch_number", flat=True)
        .first()
    )
    seq = 1
    if existing:
        try:
            seq = int(existing.split("-")[-1]) + 1
        except (ValueError, IndexError):
            seq = 1
    return f"{prefix}{seq:04d}"


class ContactImportService:
    @staticmethod
    def generate_template(*, contact_type: str, fmt: str = "xlsx") -> tuple[bytes, str, str]:
        if contact_type not in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            raise ValidationServiceError(code="INVALID_CONTACT_TYPE", message="نوع الطرف يجب أن يكون عميل أو مورد.")

        is_customer = contact_type == Contact.ContactType.CUSTOMER
        headers = [
            "الاسم",
            "الهاتف",
            "العنوان",
            "الرصيد الافتتاحي",
            "اتجاه الرصيد",
            "العملة",
            "الفرع",
            "ملاحظة",
        ]
        sample_rows = (
            [
                ["شركة النور للتجارة", "07701234567", "بغداد - الكرادة", "250000", "عليه", "دينار", "", "رصيد من النظام السابق"],
                ["مكتبة السلام", "07809876543", "بغداد - المنصور", "150", "له", "دولار", "", "دفعة مقدمة للعميل"],
            ]
            if is_customer
            else [
                ["مورد الخليج للجملة", "07711112222", "بغداد - الشورجة", "500000", "له", "دينار", "", "رصيد مورد سابق"],
                ["شركة الرافدين للاستيراد", "07822223333", "البصرة", "300", "عليه", "دولار", "", "دفعة مقدمة للمورد"],
            ]
        )

        if fmt == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(headers)
            for r in sample_rows:
                writer.writerow(r)
            raw = ("\ufeff" + buf.getvalue()).encode("utf-8")
            fname = f"ledar_{'customers' if is_customer else 'suppliers'}_import_template.csv"
            return raw, "text/csv; charset=utf-8", fname

        import openpyxl
        from openpyxl.styles import Font, PatternFill

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "بيانات الاستيراد"
        ws.sheet_view.rightToLeft = True
        ws.append(headers)
        header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
        header_font = Font(color="FFFFFF", bold=True)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = 22
        for r in sample_rows:
            ws.append(r)

        guide = wb.create_sheet(title="شرح الأعمدة")
        guide.sheet_view.rightToLeft = True
        guide.append(["العمود", "إلزامي؟", "الشرح والقيم المقبولة"])
        guide_rows = [
            ["الاسم", "نعم", "اسم العميل أو المورد (يُستخدم مع الهاتف لكشف التكرار)."],
            ["الهاتف", "لا", "رقم الهاتف (اختياري، يُستخدم أيضاً لكشف التكرار)."],
            ["العنوان", "لا", "عنوان العميل أو المورد."],
            ["الرصيد الافتتاحي", "لا", "مبلغ موجب (أو 0 إذا لا يوجد رصيد افتتاحي)."],
            [
                "اتجاه الرصيد",
                "لا",
                "للعميل: 'عليه' (مدين لنا) أو 'له' (رصيد دائن للعميل). للمورد: 'له' (دائن علينا) أو 'عليه' (دفعة مقدمة لنا).",
            ],
            ["العملة", "لا", "دينار (IQD) أو دولار (USD). الافتراضي: دينار."],
            ["الفرع", "لا", "اسم الفرع أو رمزه (يُترك فارغاً لاستخدام الفرع النشط)."],
            ["ملاحظة", "لا", "أي ملاحظة إضافية تُحفظ مع البطاقة والقيد."],
        ]
        for gr in guide_rows:
            guide.append(gr)
        guide.column_dimensions["A"].width = 20
        guide.column_dimensions["B"].width = 12
        guide.column_dimensions["C"].width = 65

        out = io.BytesIO()
        wb.save(out)
        fname = f"ledar_{'customers' if is_customer else 'suppliers'}_import_template.xlsx"
        return (
            out.getvalue(),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            fname,
        )

    @staticmethod
    def _read_uploaded_rows(uploaded_file) -> list[list[str]]:
        name = (getattr(uploaded_file, "name", "") or "").lower()
        raw_bytes = uploaded_file.read()
        if not raw_bytes:
            raise ValidationServiceError(code="EMPTY_FILE", message="الملف المرفوع فارغ.")

        if name.endswith(".xlsx"):
            import openpyxl

            try:
                wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True, read_only=True)
            except Exception as exc:
                raise ValidationServiceError(code="INVALID_XLSX", message="تعذر قراءة ملف Excel (.xlsx).") from exc
            ws = wb.active
            rows = []
            for row in ws.iter_rows(values_only=True):
                vals = [_norm_str(v) for v in row]
                if any(vals):
                    rows.append(vals)
            wb.close()
            return rows

        # Default: CSV (UTF-8 / UTF-8-BOM / cp1256)
        text = None
        for enc in ("utf-8-sig", "utf-8", "cp1256", "latin-1"):
            try:
                text = raw_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            raise ValidationServiceError(code="INVALID_ENCODING", message="تعذر قراءة ترميز ملف CSV.")
        reader = csv.reader(io.StringIO(text))
        rows = []
        for row in reader:
            vals = [_norm_str(v) for v in row]
            if any(vals):
                rows.append(vals)
        return rows

    @staticmethod
    def preview_import(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_type: str,
        uploaded_file,
        opening_date: date,
        active_branch: Branch | None = None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.import"):
            raise PermissionDeniedError(message="ليست لديك صلاحية استيراد العملاء أو الموردين.")
        if contact_type not in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            raise ValidationServiceError(code="INVALID_CONTACT_TYPE", message="نوع الطرف غير صالح.")

        raw_rows = ContactImportService._read_uploaded_rows(uploaded_file)
        if len(raw_rows) < 2:
            raise ValidationServiceError(
                code="NO_DATA_ROWS",
                message="الملف لا يحتوي على صفوف بيانات تحت صف العناوين.",
            )

        header_map = _map_headers(raw_rows[0])
        if "name" not in header_map:
            raise ValidationServiceError(
                code="MISSING_NAME_COLUMN",
                message="لم يتم العثور على عمود 'الاسم' في الصف الأول من الملف. يرجى استخدام القالب النموذجي.",
            )

        allowed_branch_ids = get_allowed_branch_ids(company, membership)
        branches_qs = Branch.objects.for_company(company).filter(is_active=True)
        if allowed_branch_ids is not None:
            branches_qs = branches_qs.filter(id__in=allowed_branch_ids)
        branches = list(branches_qs)
        branch_by_key: dict[str, Branch] = {}
        for b in branches:
            branch_by_key[b.code.strip().lower()] = b
            branch_by_key[b.name.strip().lower()] = b

        default_branch = active_branch if (active_branch and active_branch in branches) else (branches[0] if branches else None)

        existing_contacts = list(
            Contact.objects.for_company(company).filter(contact_type=contact_type)
        )
        existing_by_name = {c.name.strip().lower(): c for c in existing_contacts}
        existing_by_phone = {
            _norm_phone(c.phone): c for c in existing_contacts if _norm_phone(c.phone)
        }

        seen_names_in_file: dict[str, int] = {}
        seen_phones_in_file: dict[str, int] = {}

        preview_rows: list[dict] = []
        totals = {
            "IQD": {"debit": ZERO, "credit": ZERO},
            "USD": {"debit": ZERO, "credit": ZERO},
        }
        ready_count = 0
        duplicate_count = 0
        error_count = 0

        def _cell(row: list[str], key: str) -> str:
            idx = header_map.get(key)
            if idx is None or idx >= len(row):
                return ""
            return _norm_str(row[idx])

        for row_idx, r in enumerate(raw_rows[1:], start=2):
            name = _cell(r, "name")
            phone = _cell(r, "phone")
            address = _cell(r, "address")
            bal_raw = _cell(r, "opening_balance")
            dir_raw = _cell(r, "direction")
            curr_raw = _cell(r, "currency")
            branch_raw = _cell(r, "branch")
            notes = _cell(r, "notes")

            errors: list[str] = []
            if not name:
                errors.append("الاسم مطلوب.")

            bal = _parse_decimal_val(bal_raw)
            if bal is None or bal < ZERO:
                errors.append("الرصيد الافتتاحي يجب أن يكون رقماً غير سالب.")
                bal = ZERO

            direction = _parse_direction(dir_raw, contact_type)
            if direction is None:
                errors.append("اتجاه الرصيد غير صالح (استخدم: عليه أو له).")
                direction = "DEBIT" if contact_type == Contact.ContactType.CUSTOMER else "CREDIT"

            curr = _parse_currency(curr_raw)
            if curr is None:
                errors.append("العملة غير صالحة (استخدم: دينار/IQD أو دولار/USD).")
                curr = Currency.IQD

            resolved_branch = default_branch
            if branch_raw:
                resolved_branch = branch_by_key.get(branch_raw.strip().lower())
                if resolved_branch is None:
                    errors.append(f"الفرع '{branch_raw}' غير موجود أو غير مسموح لك بالوصول إليه.")

            status_val = "READY"
            duplicate_source = None
            duplicate_reason = ""
            existing_match = None

            if errors:
                status_val = "ERROR"
                error_count += 1
            else:
                name_key = name.lower()
                phone_key = _norm_phone(phone)

                if name_key in seen_names_in_file:
                    status_val = "DUPLICATE"
                    duplicate_source = "FILE"
                    duplicate_reason = f"الاسم مكرر داخل الملف (الصف {seen_names_in_file[name_key]})."
                elif phone_key and phone_key in seen_phones_in_file:
                    status_val = "DUPLICATE"
                    duplicate_source = "FILE"
                    duplicate_reason = f"رقم الهاتف مكرر داخل الملف (الصف {seen_phones_in_file[phone_key]})."
                elif name_key in existing_by_name:
                    existing_match = existing_by_name[name_key]
                    status_val = "DUPLICATE"
                    duplicate_source = "SYSTEM"
                    duplicate_reason = f"موجود مسبقاً بالنظام بالاسم ({existing_match.code})."
                elif phone_key and phone_key in existing_by_phone:
                    existing_match = existing_by_phone[phone_key]
                    status_val = "DUPLICATE"
                    duplicate_source = "SYSTEM"
                    duplicate_reason = f"موجود مسبقاً بالنظام بنفس رقم الهاتف ({existing_match.code} - {existing_match.name})."

                seen_names_in_file.setdefault(name_key, row_idx)
                if phone_key:
                    seen_phones_in_file.setdefault(phone_key, row_idx)

                if status_val == "DUPLICATE":
                    duplicate_count += 1
                else:
                    ready_count += 1
                    if bal > ZERO:
                        if direction == "DEBIT":
                            totals[curr]["debit"] += bal
                        else:
                            totals[curr]["credit"] += bal

            preview_rows.append(
                {
                    "row_number": row_idx,
                    "name": name,
                    "phone": phone,
                    "address": address,
                    "opening_balance": _q2(bal),
                    "direction": direction,
                    "currency": curr,
                    "branch_id": str(resolved_branch.id) if resolved_branch else None,
                    "branch_name": resolved_branch.name if resolved_branch else "",
                    "notes": notes,
                    "status": status_val,
                    "error_reason": " ".join(errors) if errors else duplicate_reason,
                    "duplicate_source": duplicate_source,
                    "existing_contact_id": str(existing_match.id) if existing_match else None,
                    "existing_contact_code": existing_match.code if existing_match else None,
                    "existing_contact_name": existing_match.name if existing_match else None,
                    "duplicate_action": "SKIP" if status_val == "DUPLICATE" else None,
                }
            )

        return {
            "contact_type": contact_type,
            "opening_date": opening_date.isoformat(),
            "filename": getattr(uploaded_file, "name", "import.xlsx"),
            "summary": {
                "total_rows": len(preview_rows),
                "ready_count": ready_count,
                "duplicate_count": duplicate_count,
                "error_count": error_count,
                "totals_by_currency": {
                    c: {
                        "debit": _q2(totals[c]["debit"]),
                        "credit": _q2(totals[c]["credit"]),
                        "net": _q2(totals[c]["debit"] - totals[c]["credit"]),
                    }
                    for c in ("IQD", "USD")
                },
            },
            "rows": preview_rows,
        }

    @staticmethod
    @transaction.atomic
    def commit_import(
        *,
        company: Company,
        membership: CompanyMembership,
        contact_type: str,
        opening_date: date,
        filename: str,
        rows: list[dict],
        allow_skip_errors: bool = True,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.import"):
            raise PermissionDeniedError(message="ليست لديك صلاحية اعتماد استيراد العملاء أو الموردين.")
        if contact_type not in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            raise ValidationServiceError(code="INVALID_CONTACT_TYPE", message="نوع الطرف غير صالح.")
        if not rows:
            raise ValidationServiceError(code="EMPTY_ROWS", message="لا توجد صفوف لاعتمادها.")

        error_rows = [r for r in rows if r.get("status") == "ERROR"]
        if error_rows and not allow_skip_errors:
            raise ValidationServiceError(
                code="ERRORS_PRESENT",
                message="توجد صفوف بها أخطاء. يرجى تصحيحها أو اختيار اعتماد الصفوف السليمة فقط.",
            )

        if active_branch is None:
            allowed_ids = get_allowed_branch_ids(company, membership)
            b_qs = Branch.objects.for_company(company).filter(is_active=True)
            if allowed_ids is not None:
                b_qs = b_qs.filter(id__in=allowed_ids)
            active_branch = b_qs.order_by("created_at").first()
        if active_branch is None:
            raise ValidationServiceError(code="NO_ACTIVE_BRANCH", message="لا يوجد فرع نشط لتسجيل القيد الافتتاحي.")

        ChartOfAccountsService.ensure_default_chart(company=company)
        party_acc = Account.objects.for_company(company).get(
            system_code="AR" if contact_type == Contact.ContactType.CUSTOMER else "AP",
        )
        opening_equity_acc = _ensure_opening_balance_account(company)

        latest_fx = ExchangeRateService.get_latest_rate(company=company)
        usd_rate = latest_fx.rate if latest_fx else Decimal("1500.000000")

        batch_num = _next_batch_number(company, opening_date)
        batch = ContactImportBatch.objects.create(
            company=company,
            batch_number=batch_num,
            contact_type=contact_type,
            opening_date=opening_date,
            filename=(filename or "")[:255],
            status=ContactImportBatch.Status.COMMITTED,
            total_rows=len(rows),
            created_by=actor,
        )

        je_lines_by_curr: dict[str, list[dict]] = {"IQD": [], "USD": []}
        totals = {
            "IQD": {"debit": ZERO, "credit": ZERO},
            "USD": {"debit": ZERO, "credit": ZERO},
        }
        created_contacts: list[Contact] = []
        created_count = 0
        updated_count = 0
        skipped_count = 0
        error_count = 0
        report_skipped: list[dict] = []
        report_errors: list[dict] = []

        party_type = (
            JournalLine.PartyType.CUSTOMER
            if contact_type == Contact.ContactType.CUSTOMER
            else JournalLine.PartyType.SUPPLIER
        )

        for r in rows:
            row_num = int(r.get("row_number") or 0)
            r_status = r.get("status")
            name = _norm_str(r.get("name"))
            phone = _norm_str(r.get("phone"))
            address = _norm_str(r.get("address"))
            notes = _norm_str(r.get("notes"))
            bal = _parse_decimal_val(r.get("opening_balance")) or ZERO
            direction = r.get("direction") or ("DEBIT" if contact_type == Contact.ContactType.CUSTOMER else "CREDIT")
            curr = r.get("currency") if r.get("currency") in (Currency.IQD, Currency.USD) else Currency.IQD

            if r_status == "ERROR":
                error_count += 1
                reason = _norm_str(r.get("error_reason")) or "بيانات غير صالحة"
                report_errors.append({"row_number": row_num, "name": name, "reason": reason})
                ContactImportBatchItem.objects.create(
                    company=company,
                    batch=batch,
                    row_number=row_num,
                    action=ContactImportBatchItem.Action.ERROR,
                    contact_name=name[:200],
                    opening_balance=bal,
                    direction=direction,
                    currency=curr,
                    reason=reason[:300],
                )
                continue

            if r_status == "DUPLICATE":
                dup_action = (r.get("duplicate_action") or "SKIP").upper()
                existing_id = r.get("existing_contact_id")
                if dup_action == "UPDATE" and existing_id:
                    existing = Contact.objects.for_company(company).filter(id=existing_id).first()
                    if existing:
                        # Update metadata ONLY — NEVER duplicate opening balance
                        if phone:
                            existing.phone = phone[:40]
                        if address:
                            existing.address = address[:300]
                        if notes:
                            existing.notes = notes[:500]
                        existing.save(update_fields=["phone", "address", "notes", "updated_at"])
                        updated_count += 1
                        ContactImportBatchItem.objects.create(
                            company=company,
                            batch=batch,
                            row_number=row_num,
                            action=ContactImportBatchItem.Action.UPDATED,
                            contact=existing,
                            contact_name=existing.name,
                            opening_balance=ZERO,
                            direction=direction,
                            currency=curr,
                            reason="تم تحديث البيانات دون مضاعفة الرصيد.",
                        )
                        continue
                skipped_count += 1
                reason = _norm_str(r.get("error_reason")) or "مكرر — تم التخطي"
                report_skipped.append({"row_number": row_num, "name": name, "reason": reason})
                ContactImportBatchItem.objects.create(
                    company=company,
                    batch=batch,
                    row_number=row_num,
                    action=ContactImportBatchItem.Action.SKIPPED,
                    contact_name=name[:200],
                    opening_balance=bal,
                    direction=direction,
                    currency=curr,
                    reason=reason[:300],
                )
                continue

            # READY row -> create contact
            # Double-check uniqueness against DB in case of race condition
            if Contact.objects.for_company(company).filter(contact_type=contact_type, name__iexact=name).exists():
                skipped_count += 1
                reason = "موجود مسبقاً بالنظام (تم التخطي عند الاعتماد)."
                report_skipped.append({"row_number": row_num, "name": name, "reason": reason})
                ContactImportBatchItem.objects.create(
                    company=company,
                    batch=batch,
                    row_number=row_num,
                    action=ContactImportBatchItem.Action.SKIPPED,
                    contact_name=name[:200],
                    opening_balance=bal,
                    direction=direction,
                    currency=curr,
                    reason=reason,
                )
                continue

            created_dict = ContactService.create_contact(
                company=company,
                membership=membership,
                contact_type=contact_type,
                name=name,
                phone=phone,
                address=address,
                notes=notes,
                actor=actor,
                active_branch=active_branch,
                request=request,
            )
            contact_obj = Contact.objects.get(id=created_dict["id"])
            created_contacts.append(contact_obj)
            created_count += 1

            ContactImportBatchItem.objects.create(
                company=company,
                batch=batch,
                row_number=row_num,
                action=ContactImportBatchItem.Action.CREATED,
                contact=contact_obj,
                contact_name=contact_obj.name,
                opening_balance=bal,
                direction=direction,
                currency=curr,
            )

            if bal > ZERO:
                if direction == "DEBIT":
                    totals[curr]["debit"] += bal
                    je_lines_by_curr[curr].append(
                        {
                            "account_id": party_acc.id,
                            "party_type": party_type,
                            "party_name": contact_obj.name,
                            "movement_type": JournalLine.MovementType.OPENING,
                            "debit": bal,
                            "credit": ZERO,
                            "description": f"رصيد افتتاحي استيراد {batch_num} — {contact_obj.name} ({notes})"[:300],
                        }
                    )
                else:
                    totals[curr]["credit"] += bal
                    je_lines_by_curr[curr].append(
                        {
                            "account_id": party_acc.id,
                            "party_type": party_type,
                            "party_name": contact_obj.name,
                            "movement_type": JournalLine.MovementType.OPENING,
                            "debit": ZERO,
                            "credit": bal,
                            "description": f"رصيد افتتاحي استيراد {batch_num} — {contact_obj.name} ({notes})"[:300],
                        }
                    )

        if created_count == 0 and updated_count == 0:
            raise ValidationServiceError(
                code="NOTHING_TO_COMMIT",
                message="لم يتم إنشاء أو تحديث أي صف. تحقق من البيانات أو خيارات المكررات.",
            )

        # Create ONE balanced opening journal entry per currency used
        type_label = "العملاء" if contact_type == Contact.ContactType.CUSTOMER else "الموردين"
        je_iqd = None
        je_usd = None

        for curr in ("IQD", "USD"):
            party_lines = je_lines_by_curr[curr]
            if not party_lines:
                continue
            sum_dr = totals[curr]["debit"]
            sum_cr = totals[curr]["credit"]
            net = sum_dr - sum_cr
            if net > ZERO:
                party_lines.append(
                    {
                        "account_id": opening_equity_acc.id,
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": ZERO,
                        "credit": net,
                        "description": f"مقابل أرصدة افتتاحية استيراد {type_label} ({batch_num})",
                    }
                )
            elif net < ZERO:
                party_lines.append(
                    {
                        "account_id": opening_equity_acc.id,
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": abs(net),
                        "credit": ZERO,
                        "description": f"مقابل أرصدة افتتاحية استيراد {type_label} ({batch_num})",
                    }
                )

            fx = Decimal("1.000000") if curr == Currency.IQD else usd_rate
            je = JournalEntryService.create_system_entry(
                company=company,
                branch=active_branch,
                entry_date=opening_date,
                currency=curr,
                exchange_rate=fx,
                entry_type=JournalEntry.EntryType.OPENING,
                description=f"قيد أرصدة افتتاحية — استيراد {type_label} ({batch_num})",
                source_module="CONTACT_OPENING",
                source_reference=batch_num,
                lines=party_lines,
                actor=actor,
                request=request,
            )
            if curr == Currency.IQD:
                je_iqd = je
            else:
                je_usd = je

        # Link opening_journal_entry on newly created contacts that had balances
        for item in batch.items.filter(action=ContactImportBatchItem.Action.CREATED, opening_balance__gt=ZERO).select_related("contact"):
            if item.contact:
                item.contact.opening_journal_entry = je_iqd if item.currency == Currency.IQD else je_usd
                item.contact.save(update_fields=["opening_journal_entry", "updated_at"])

        batch.created_count = created_count
        batch.updated_count = updated_count
        batch.skipped_count = skipped_count
        batch.error_count = error_count
        batch.total_debit_iqd = totals["IQD"]["debit"]
        batch.total_credit_iqd = totals["IQD"]["credit"]
        batch.total_debit_usd = totals["USD"]["debit"]
        batch.total_credit_usd = totals["USD"]["credit"]
        batch.journal_entry_iqd = je_iqd
        batch.journal_entry_usd = je_usd
        batch.report_json = {
            "skipped": report_skipped,
            "errors": report_errors,
        }
        batch.save()

        AuditService.log(
            action=AuditLog.Action.CONTACTS_IMPORTED,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="ContactImportBatch",
            target_id=batch.id,
            metadata={
                "batch_number": batch.batch_number,
                "contact_type": contact_type,
                "created_count": created_count,
                "updated_count": updated_count,
                "skipped_count": skipped_count,
                "error_count": error_count,
                "total_debit_iqd": _q2(batch.total_debit_iqd),
                "total_credit_iqd": _q2(batch.total_credit_iqd),
                "total_debit_usd": _q2(batch.total_debit_usd),
                "total_credit_usd": _q2(batch.total_credit_usd),
                "journal_entry_iqd": je_iqd.entry_number if je_iqd else None,
                "journal_entry_usd": je_usd.entry_number if je_usd else None,
            },
            request=request,
        )

        return ContactImportService._serialize_batch(batch)

    @staticmethod
    def list_batches(*, company: Company, membership: CompanyMembership, contact_type: str | None = None) -> list[dict]:
        if not membership_has_permission(membership, "contacts.view"):
            raise PermissionDeniedError(message="ليست لديك صلاحية عرض سجل الاستيراد.")
        qs = (
            ContactImportBatch.objects.for_company(company)
            .select_related("created_by", "rolled_back_by", "journal_entry_iqd", "journal_entry_usd")
            .order_by("-created_at")
        )
        if contact_type in (Contact.ContactType.CUSTOMER, Contact.ContactType.SUPPLIER):
            qs = qs.filter(contact_type=contact_type)
        return [ContactImportService._serialize_batch(b) for b in qs[:50]]

    @staticmethod
    @transaction.atomic
    def rollback_batch(
        *,
        company: Company,
        membership: CompanyMembership,
        batch_id,
        reason: str,
        actor,
        active_branch: Branch | None = None,
        request=None,
    ) -> dict:
        if not membership_has_permission(membership, "contacts.import_rollback"):
            raise PermissionDeniedError(message="ليست لديك صلاحية التراجع عن دفعات الاستيراد.")

        batch = (
            ContactImportBatch.objects.select_for_update(of=("self",))
            .for_company(company)
            .select_related("journal_entry_iqd", "journal_entry_usd")
            .filter(id=batch_id)
            .first()
        )
        if batch is None:
            raise NotFoundServiceError(code="BATCH_NOT_FOUND", message="دفعة الاستيراد غير موجودة.")
        if batch.status == ContactImportBatch.Status.ROLLED_BACK:
            raise ValidationServiceError(code="ALREADY_ROLLED_BACK", message="تم التراجع عن هذه الدفعة مسبقاً.")

        clean_reason = (reason or "").strip() or f"تراجع عن دفعة الاستيراد {batch.batch_number}"

        # 1) Reverse opening journal entries
        reversed_entries = []
        for je in (batch.journal_entry_iqd, batch.journal_entry_usd):
            if je and je.status == JournalEntry.Status.POSTED:
                rev = JournalEntryService.reverse_entry(
                    company=company,
                    membership=membership,
                    entry_id=je.id,
                    reversal_date=date.today(),
                    description=clean_reason,
                    actor=actor,
                    request=request,
                )
                reversed_entries.append(rev.entry_number)

        # 2) Delete ONLY contacts that were CREATED by this batch (never touch pre-existing/updated contacts)
        created_items = list(
            batch.items.filter(action=ContactImportBatchItem.Action.CREATED)
            .select_related("contact")
        )
        deleted_contacts_count = 0
        for item in created_items:
            c = item.contact
            if c is None:
                continue
            # Clear PROTECT FK before deleting
            if c.opening_journal_entry_id is not None:
                c.opening_journal_entry = None
                c.save(update_fields=["opening_journal_entry", "updated_at"])
            item.contact = None
            item.save(update_fields=["contact", "updated_at"])
            c.delete()
            deleted_contacts_count += 1

        batch.status = ContactImportBatch.Status.ROLLED_BACK
        batch.rolled_back_by = actor
        batch.rolled_back_at = timezone.now()
        batch.rollback_reason = clean_reason[:300]
        batch.save(update_fields=["status", "rolled_back_by", "rolled_back_at", "rollback_reason", "updated_at"])

        AuditService.log(
            action=AuditLog.Action.CONTACTS_IMPORT_ROLLED_BACK,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="ContactImportBatch",
            target_id=batch.id,
            metadata={
                "batch_number": batch.batch_number,
                "deleted_contacts_count": deleted_contacts_count,
                "reversed_entries": reversed_entries,
                "reason": clean_reason,
            },
            request=request,
        )

        return ContactImportService._serialize_batch(batch)

    @staticmethod
    def _serialize_batch(b: ContactImportBatch) -> dict:
        return {
            "id": str(b.id),
            "batch_number": b.batch_number,
            "contact_type": b.contact_type,
            "opening_date": b.opening_date.isoformat(),
            "filename": b.filename,
            "status": b.status,
            "total_rows": b.total_rows,
            "created_count": b.created_count,
            "updated_count": b.updated_count,
            "skipped_count": b.skipped_count,
            "error_count": b.error_count,
            "total_debit_iqd": _q2(b.total_debit_iqd),
            "total_credit_iqd": _q2(b.total_credit_iqd),
            "total_debit_usd": _q2(b.total_debit_usd),
            "total_credit_usd": _q2(b.total_credit_usd),
            "journal_entry_iqd_id": str(b.journal_entry_iqd_id) if b.journal_entry_iqd_id else None,
            "journal_entry_iqd_number": b.journal_entry_iqd.entry_number if b.journal_entry_iqd else None,
            "journal_entry_usd_id": str(b.journal_entry_usd_id) if b.journal_entry_usd_id else None,
            "journal_entry_usd_number": b.journal_entry_usd.entry_number if b.journal_entry_usd else None,
            "report": b.report_json or {},
            "created_by_name": b.created_by.full_name if b.created_by else None,
            "created_at": b.created_at.isoformat(),
            "rolled_back_by_name": b.rolled_back_by.full_name if b.rolled_back_by else None,
            "rolled_back_at": b.rolled_back_at.isoformat() if b.rolled_back_at else None,
            "rollback_reason": b.rollback_reason,
        }
