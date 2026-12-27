import difflib
import re
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.db.models import Count, Q, Sum
from django.utils import timezone
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.audit.models import AuditLog
from apps.audit.services import AuditService
from apps.contacts.models import AdjustmentVoucher, Contact
from apps.contacts.services import ContactService
from apps.inventory.models import Product, Warehouse
from apps.inventory.services import ProductService
from apps.purchases.models import PurchaseInvoice, PurchaseReturn, SupplierPayment
from apps.reports.services import ReportsService
from apps.sales.models import CustomerReceipt, Quotation, SalesInvoice, SalesInvoiceLine, SalesReturn
from apps.tenants.models import Branch, Company, CompanyMembership, CompanyRole, Currency
from apps.treasury.models import CashBankAccount, TreasuryVoucher

ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")

ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
TASHKEEL_RE = re.compile(r"[\u064B-\u065F\u0670\u0640]")
PUNCT_RE = re.compile(r"[^\w\s\-/:\.]", re.UNICODE)

DOC_PREFIX_RE = re.compile(
    r"\b((?:INV|POS|PINV|RET|PRET|QUO|RCV|PAY|RV|PV|EXP|SA|SD|PA|PD|FX|TRF|JE|ADJ|TRF)-\d{4}-\d+)\b",
    re.IGNORECASE,
)


AR_STATUS_MAP = {
    "DRAFT": "مسودة",
    "POSTED": "مرحّلة",
    "PARTIALLY_PAID": "مدفوعة جزئياً",
    "PAID": "مدفوعة بالكامل",
    "PARTIALLY_RETURNED": "مرتجعة جزئياً",
    "RETURNED": "مرتجعة بالكامل",
    "CANCELLED": "ملغاة",
    "APPROVED": "معتمدة",
    "CONVERTED": "محوّلة لفاتورة",
    "SENT": "مرسلة",
    "REJECTED": "مرفوضة",
    "OPEN": "مفتوحة",
    "CLOSED": "مغلقة",
}

AR_VOUCHER_TYPE_MAP = {
    "RECEIPT": "سند قبض",
    "PAYMENT": "سند صرف",
    "EXPENSE": "سند مصروف",
    "TRANSFER": "تحويل خزينة",
}


def _ar_status(code: str | None) -> str:
    if not code:
        return "—"
    return AR_STATUS_MAP.get(str(code).strip().upper(), str(code))


def _ar_voucher_type(vtype: str | None) -> str:
    if not vtype:
        return "سند"
    return AR_VOUCHER_TYPE_MAP.get(str(vtype).strip().upper(), str(vtype))


def normalize_ar(text: str) -> str:
    if not text:
        return ""
    s = text.translate(ARABIC_DIGITS).strip().lower()
    s = TASHKEEL_RE.sub("", s)
    s = s.replace("—", " ").replace("–", " ").replace("-", " ")
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ٱ", "ا")
    s = s.replace("ة", "ه").replace("ى", "ي").replace("ئ", "ي").replace("ؤ", "و")
    s = s.replace("ک", "ك").replace("ی", "ي")
    s = re.sub(r"\s+", " ", s)
    return s


def _tokens(text: str) -> list[str]:
    cleaned = PUNCT_RE.sub(" ", normalize_ar(text))
    return [t for t in cleaned.split() if t]


def _has_any_keyword(norm_q: str, toks: list[str], keywords: list[str], fuzzy: bool = True) -> bool:
    for kw in keywords:
        nkw = normalize_ar(kw)
        if not nkw:
            continue
        if " " in nkw:
            if nkw in norm_q:
                return True
        else:
            if nkw in norm_q:
                return True
            if fuzzy and len(nkw) >= 4:
                for tk in toks:
                    if len(tk) >= 4 and abs(len(tk) - len(nkw)) <= 2:
                        if difflib.SequenceMatcher(None, tk, nkw).ratio() >= 0.80:
                            return True
    return False


def _fmt_iqd(val) -> str:
    d = Decimal(str(val or "0"))
    return f"{d:,.0f} د.ع"


def _fmt_num(val) -> str:
    d = Decimal(str(val or "0"))
    return f"{d:,.0f}"


def _clean_phone_wa(phone: str) -> str:
    digits = re.sub(r"\D", "", (phone or "").translate(ARABIC_DIGITS))
    if not digits:
        return ""
    if digits.startswith("07") and len(digits) == 11:
        return "964" + digits[1:]
    return digits


def extract_date_range(raw_q: str, explicit_from: date | None, explicit_to: date | None):
    today = timezone.localdate()
    if explicit_from or explicit_to:
        lbl = f"{explicit_from or 'البداية'} ← {explicit_to or today}"
        return explicit_from, explicit_to, lbl, True

    nq = normalize_ar(raw_q)

    # Explicit range: من YYYY-MM-DD الى YYYY-MM-DD
    m_range = re.search(
        r"(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s*(?:الي|الى|حتي|حتى|to|-)\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2})",
        nq,
    )
    if m_range:
        try:
            d1 = date.fromisoformat(m_range.group(1).replace("/", "-"))
            d2 = date.fromisoformat(m_range.group(2).replace("/", "-"))
            return d1, d2, f"من {d1.isoformat()} إلى {d2.isoformat()}", True
        except ValueError:
            pass

    if any(k in nq for k in ("اليوم", "هاليوم", "today")):
        return today, today, f"اليوم ({today.isoformat()})", True
    if any(k in nq for k in ("امس", "البارحه", "البارحة", "yesterday")):
        y = today - timedelta(days=1)
        return y, y, f"أمس ({y.isoformat()})", True
    if any(k in nq for k in ("هذا الاسبوع", "هالاسبوع", "الاسبوع الحالي", "this week")):
        ws = today - timedelta(days=today.weekday())
        return ws, today, f"هذا الأسبوع ({ws.isoformat()} ← {today.isoformat()})", True
    if any(k in nq for k in ("اخر 7 ايام", "اخر اسبوع", "last 7 days")):
        d1 = today - timedelta(days=6)
        return d1, today, f"آخر 7 أيام ({d1.isoformat()} ← {today.isoformat()})", True
    if any(k in nq for k in ("اخر 30 يوم", "اخر ثلاثين", "last 30 days")):
        d1 = today - timedelta(days=29)
        return d1, today, f"آخر 30 يوماً ({d1.isoformat()} ← {today.isoformat()})", True
    if any(k in nq for k in ("الشهر الماضي", "الشهر السابق", "الشهر الفائت", "الشهر الي فات", "الشهر اللي فات", "last month")):
        first_cur = today.replace(day=1)
        prev_end = first_cur - timedelta(days=1)
        prev_start = prev_end.replace(day=1)
        return prev_start, prev_end, f"الشهر الماضي ({prev_start.isoformat()} ← {prev_end.isoformat()})", True
    if any(k in nq for k in ("هذا الشهر", "هالشهر", "الشهر الحالي", "الشهر هذا", "this month")):
        first_cur = today.replace(day=1)
        return first_cur, today, f"هذا الشهر ({first_cur.isoformat()} ← {today.isoformat()})", True

    m_year = re.search(r"(?:سنه|عام|year)?\s*(202\d)\b", nq)
    if m_year:
        yr = int(m_year.group(1))
        return date(yr, 1, 1), date(yr, 12, 31), f"سنة {yr}", True

    return None, None, "كامل الفترة المسجلة", False


DEFAULT_SUGGESTIONS = [
    "كم إجمالي ذمم العملاء والموردين؟",
    "كم مبيعات هذا الشهر؟",
    "ما قيمة المخزون والأصناف المنخفضة؟",
    "كم رصيد الصناديق والبنوك الآن؟",
    "قارن مبيعات هذا الشهر بالشهر الماضي",
    "ملخص الأرباح والخسائر والمصروفات",
]


class SmartReportAssistant:
    """
    Zero-cost local NLU + Universal Entity Search + Conversation Context Memory for LEDAR.
    100% live accounting numbers, zero external API calls, strictly human-in-the-loop.
    """

    @classmethod
    def answer(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        question: str,
        date_from: date | None = None,
        date_to: date | None = None,
        context: dict | None = None,
        actor=None,
        active_branch=None,
        request=None,
    ) -> dict:
        try:
            return cls._answer_inner(
                company=company,
                membership=membership,
                question=question,
                date_from=date_from,
                date_to=date_to,
                context=context,
                actor=actor,
                active_branch=active_branch,
                request=request,
            )
        except Exception:
            safe_q = (question or "").strip()
            return cls._finalize(
                company=company,
                actor=actor,
                active_branch=active_branch,
                request=request,
                question=safe_q,
                result={
                    "answer": "عذراً، واجهت مشكلة مؤقتة أثناء قراءة هذه البيانات. يمكنك إعادة المحاولة أو اختيار أحد الاستعلامات المقترحة أدناه.",
                    "source": "مساعد التقارير الذكي — LEDAR",
                    "period_label": "محاولة مجددة",
                    "report_tab": "",
                    "report_label": "",
                    "metrics": [],
                    "breakdown": [],
                    "inline_alerts": [],
                    "entity_card": None,
                    "follow_ups": DEFAULT_SUGGESTIONS[:4],
                    "next_context": dict(context or {}) if isinstance(context, dict) else {},
                },
            )

    @classmethod
    def _answer_inner(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        question: str,
        date_from: date | None = None,
        date_to: date | None = None,
        context: dict | None = None,
        actor=None,
        active_branch=None,
        request=None,
    ) -> dict:
        from apps.ai_assistant.services import AIAssistantService

        raw_q = (question or "").strip()
        if not raw_q:
            raw_q = "ساعدني"

        nq = normalize_ar(raw_q)
        toks = _tokens(raw_q)
        ctx = dict(context or {}) if isinstance(context, dict) else {}

        eff_from, eff_to, period_label, date_explicit = extract_date_range(raw_q, date_from, date_to)

        # ------------------------------------------------------------------
        # 1) Social / Conversational (Greetings, Wellbeing, Thanks, Help)
        # ------------------------------------------------------------------
        social_resp = cls._check_social(raw_q, nq, toks, ctx)
        if social_resp is not None:
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=social_resp,
            )

        # ------------------------------------------------------------------
        # 1b) Out-of-domain guard (weather, sports, news, cooking, etc.)
        # ------------------------------------------------------------------
        ood_resp = cls._check_out_of_domain(nq, toks, ctx)
        if ood_resp is not None:
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=ood_resp,
            )

        # ------------------------------------------------------------------
        # 2) Action Request Guard (Never auto-post, auto-pay, or auto-delete)
        # ------------------------------------------------------------------
        action_resp = cls._check_action_guard(nq, toks, ctx)
        if action_resp is not None:
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=action_resp,
            )

        # ------------------------------------------------------------------
        # 3) Context Follow-ups ("ومنو أكبر واحد؟", "وشكد متبقيه؟", "قارنه بالشهر الماضي")
        # ------------------------------------------------------------------
        followup_resp = cls._check_context_followup(
            company=company, membership=membership, raw_q=raw_q, nq=nq, toks=toks,
            ctx=ctx, eff_from=eff_from, eff_to=eff_to, period_label=period_label,
        )
        if followup_resp is not None:
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=followup_resp,
            )

        # ------------------------------------------------------------------
        # 4) Exact Document Number Lookup (INV-..., PINV-..., RCV-..., JE-..., etc.)
        # ------------------------------------------------------------------
        m_doc = DOC_PREFIX_RE.search(raw_q.translate(ARABIC_DIGITS))
        if m_doc:
            doc_resp = cls._lookup_document_by_number(
                company=company, membership=membership, doc_num=m_doc.group(1).upper(), ctx=ctx,
            )
            if doc_resp is not None:
                return cls._finalize(
                    company=company, actor=actor, active_branch=active_branch, request=request,
                    question=raw_q, result=doc_resp,
                )

        # ------------------------------------------------------------------
        # 5) Comparison Queries (Month vs Month, Branch vs Branch, Product vs Product)
        # ------------------------------------------------------------------
        if _has_any_keyword(nq, toks, ["قارن", "مقارنه", "مقابل", "فرق بين", "compare", "vs"]):
            comp_resp = cls._handle_comparison(
                company=company, membership=membership, raw_q=raw_q, nq=nq, toks=toks, ctx=ctx,
            )
            if comp_resp is not None:
                return cls._finalize(
                    company=company, actor=actor, active_branch=active_branch, request=request,
                    question=raw_q, result=comp_resp,
                )

        # ------------------------------------------------------------------
        # 6) Financial Intents (Single or Compound: e.g. "المبيعات والمصروفات هذا الشهر")
        # ------------------------------------------------------------------
        intents = cls._detect_intents(nq, toks)

        # Check if user is asking about a specific named entity alongside/instead of generic intent
        # e.g., "كم رصيد أسواق الرافدين؟" or "تفاصيل منتج ..." or "عميل ..."
        entity_resp = cls._search_entity_by_name(
            company=company,
            membership=membership,
            raw_q=raw_q,
            nq=nq,
            toks=toks,
            intents=intents,
            eff_from=eff_from,
            eff_to=eff_to,
            period_label=period_label,
            ctx=ctx,
        )
        if entity_resp is not None:
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=entity_resp,
            )

        # Compound intents (2+ financial topics in one sentence)
        if len(intents) >= 2:
            comp_intent_resp = cls._handle_compound_intents(
                company=company, membership=membership, intents=intents[:3],
                eff_from=eff_from, eff_to=eff_to, period_label=period_label, ctx=ctx,
            )
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=comp_intent_resp,
            )

        # Single financial intent
        if len(intents) == 1:
            single_resp = cls._handle_single_intent(
                company=company, membership=membership, intent=intents[0],
                eff_from=eff_from, eff_to=eff_to, period_label=period_label,
                date_explicit=date_explicit, ctx=ctx,
                ai_service=AIAssistantService, nq=nq,
            )
            return cls._finalize(
                company=company, actor=actor, active_branch=active_branch, request=request,
                question=raw_q, result=single_resp,
            )

        # ------------------------------------------------------------------
        # 7) Polite Unknown Fallback (NEVER return random numbers!)
        # ------------------------------------------------------------------
        fallback = {
            "answer": (
                "عذراً، لم أفهم سؤالك بدقة. لا أخترع أرقاماً عشوائية — "
                "يمكنك سؤالي عن المبيعات، المشتريات، ذمم العملاء والموردين، المخزون، الصناديق والبنوك، "
                "المصروفات، الأرباح والخسائر، أو البحث مباشرة باسم أي عميل أو مورد أو منتج أو رقم فاتورة."
            ),
            "source": "مساعد التقارير الذكي — LEDAR",
            "period_label": period_label,
            "report_tab": "",
            "report_label": "",
            "metrics": [],
            "breakdown": [],
            "inline_alerts": [],
            "entity_card": None,
            "follow_ups": DEFAULT_SUGGESTIONS[:5],
            "next_context": ctx,
        }
        return cls._finalize(
            company=company, actor=actor, active_branch=active_branch, request=request,
            question=raw_q, result=fallback,
        )

    # ------------------------------------------------------------------
    # Social / Conversational Matcher
    # ------------------------------------------------------------------
    @staticmethod
    def _check_social(raw_q: str, nq: str, toks: list[str], ctx: dict) -> dict | None:
        # Only trigger pure social if query is short and has no financial/entity keywords
        is_short = len(toks) <= 6
        if not is_short:
            return None

        greetings = ["مرحبا", "مرحبا بك", "هلا", "هلاو", "اهلا", "اهلين", "السلام عليكم", "سلام عليكم", "صباح الخير", "مساء الخير", "hello", "hi", "hey"]
        wellbeing = ["شلونك", "شلونكم", "شخبارك", "اخبارك", "كيف حالك", "كيفك", "شكو ماكو", "طمني عنك"]
        thanks = ["شكرا", "مشكور", "عاشت ايدك", "عاشت ايديك", "يسلمو", "تسلم", "ما قصرت", "ممتاز", "احسنت", "بارك الله", "thanks", "thank you"]
        identity = ["منو انت", "من انت", "شنو تكدر تسوي", "شتكدر تسوي", "شنو تسوي", "ماذا تستطيع", "ساعدني", "مساعده", "help", "who are you"]

        if _has_any_keyword(nq, toks, identity, fuzzy=False):
            return {
                "answer": (
                    "أنا مساعد التقارير الذكي داخل نظام LEDAR | ليدار. أقرأ بيانات شركتك الحقيقية لحظياً (دون أي ترحيل أو دفع أو حذف تلقائي) ويمكنني مساعدتك في:\n"
                    "• المبيعات والمشتريات والأرباح والخسائر والمصروفات وميزان المراجعة.\n"
                    "• ذمم العملاء والموردين والديون المتأخرة وأرصدة الصناديق والبنوك.\n"
                    "• قيمة المخزون والأصناف المنخفضة والمقارنات بين الفترات والفروع والمنتجات.\n"
                    "• البحث الفوري باسم أي عميل أو مورد أو منتج أو رقم فاتورة أو سند أو حساب."
                ),
                "source": "مساعد التقارير الذكي — LEDAR",
                "period_label": "جاهز للخدمة",
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": DEFAULT_SUGGESTIONS[:5],
                "next_context": ctx,
            }

        if _has_any_keyword(nq, toks, wellbeing, fuzzy=False):
            return {
                "answer": "الحمد لله بخير وعافية! جاهز أجاوبك فوراً بأرقام شركتك الحقيقية من النظام. شنو تحب تستعلم عنه اليوم؟",
                "source": "مساعد التقارير الذكي — LEDAR",
                "period_label": "محادثة فورية",
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": DEFAULT_SUGGESTIONS[:4],
                "next_context": ctx,
            }

        if _has_any_keyword(nq, toks, thanks, fuzzy=False):
            return {
                "answer": "العفو، بالخدمة دائماً! إذا تحتاج أي رقم إضافي أو بحث عن عميل أو فاتورة أو مقارنة فترات أنا حاضر.",
                "source": "مساعد التقارير الذكي — LEDAR",
                "period_label": "محادثة فورية",
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": DEFAULT_SUGGESTIONS[:4],
                "next_context": ctx,
            }

        if _has_any_keyword(nq, toks, greetings, fuzzy=False):
            prefix = "وعليكم السلام ورحمة الله وبركاته!" if "سلام" in nq else (
                "صباح النور والبركة!" if "صباح" in nq else (
                    "مساء النور!" if "مساء" in nq else "أهلاً ومرحباً بك!"
                )
            )
            return {
                "answer": f"{prefix} أنا مساعد التقارير الذكي في LEDAR. اسألني عن المبيعات أو الذمم أو المخزون أو الصندوق، أو اكتب اسم أي عميل أو منتج أو رقم فاتورة لأعرض لك تفاصيله فوراً.",
                "source": "مساعد التقارير الذكي — LEDAR",
                "period_label": "محادثة فورية",
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": DEFAULT_SUGGESTIONS[:5],
                "next_context": ctx,
            }
        return None

    # ------------------------------------------------------------------
    # Out-of-Domain Guard (Weather, Sports, News, Cooking, etc.)
    # ------------------------------------------------------------------
    @staticmethod
    def _check_out_of_domain(nq: str, toks: list[str], ctx: dict) -> dict | None:
        ood_keywords = [
            "طقس", "الجو", "مطر", "حراره", "درجه الحراره", "غيم", "رياح", "عاصفه", "weather",
            "مباراه", "كره قدم", "الدوري", "المنتخب", "فريق", "هدف", "كاس العالم", "football",
            "اخبار", "سياسه", "انتخابات", "رئيس", "حكومه", "فيلم", "مسلسل", "اغنيه", "نكته",
            "شعر", "قصيده", "طبخ", "وصفه", "مطعم", "اكله", "برياني", "دولمه",
        ]
        if _has_any_keyword(nq, toks, ood_keywords, fuzzy=False):
            return {
                "answer": (
                    "عذراً، أنا مساعد مخصص لبيانات نظام LEDAR المحاسبي والتجاري لشركتك فقط، "
                    "ولا أستطيع الإجابة عن أسئلة خارج النظام (مثل الطقس أو الأخبار أو الرياضة). "
                    "يمكنك سؤالي عن المبيعات، الذمم، المخزون، الصناديق، أو البحث عن أي عميل أو فاتورة:"
                ),
                "source": "مساعد التقارير الذكي — LEDAR",
                "period_label": "خارج نطاق النظام",
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": DEFAULT_SUGGESTIONS[:5],
                "next_context": ctx,
            }
        return None

    # ------------------------------------------------------------------
    # Human-in-the-loop Action Guard
    # ------------------------------------------------------------------
    @staticmethod
    def _check_action_guard(nq: str, toks: list[str], ctx: dict) -> dict | None:
        action_verbs = ["رحل", "ترحيل", "احذف", "حذف", "امسح", "ادفع", "سدد", "سجل دفعه", "الغي فاتوره", "الغاء فاتوره"]
        if _has_any_keyword(nq, toks, action_verbs, fuzzy=False):
            target_tab = "sales.invoices"
            target_label = "فواتير المبيعات"
            if any(k in nq for k in ("مورد", "شراء", "مشتريات", "سدد", "ادفع")):
                target_tab = "purchases.payments"
                target_label = "مدفوعات الموردين"
            elif any(k in nq for k in ("قيد", "يوميه")):
                target_tab = "accounts.entries"
                target_label = "القيود اليومية"
            elif any(k in nq for k in ("قبض", "عميل")):
                target_tab = "sales.receipts"
                target_label = "مقبوضات العملاء"
            return {
                "answer": (
                    "لا أستطيع تنفيذ الترحيل أو الدفع أو الحذف تلقائياً من المحادثة حفاظاً على سلامة حساباتك (الذكاء الاصطناعي يقترح فقط). "
                    f"يمكنك فتح شاشة «{target_label}» مباشرة لتنفيذ الإجراء بموافقتك الصريحة."
                ),
                "source": "سياسة الأمان المحاسبي — LEDAR",
                "period_label": "يتطلب موافقة بشرية",
                "report_tab": target_tab,
                "report_label": target_label,
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": ["كم إجمالي ذمم العملاء والموردين؟", "كم رصيد الصناديق والبنوك الآن؟"],
                "next_context": ctx,
            }
        return None

    # ------------------------------------------------------------------
    # Context Follow-up Resolver
    # ------------------------------------------------------------------
    @classmethod
    def _check_context_followup(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        raw_q: str,
        nq: str,
        toks: list[str],
        ctx: dict,
        eff_from: date | None,
        eff_to: date | None,
        period_label: str,
    ) -> dict | None:
        if not ctx:
            return None

        # 1) "ومنو أكبر واحد؟" / "اكبر واحد" / "اعلى واحد" after debts or sales
        if _has_any_keyword(nq, toks, ["اكبر واحد", "منو اكبر", "من اكبر", "اعلي واحد", "اكثر واحد", "اول واحد"], fuzzy=False):
            scope = ctx.get("last_contact_scope")
            if scope == "CUSTOMER":
                top_cid = ctx.get("last_top_customer_id") or ctx.get("last_top_contact_id")
            elif scope == "SUPPLIER":
                top_cid = ctx.get("last_top_supplier_id") or ctx.get("last_top_contact_id")
            else:
                top_cid = ctx.get("last_top_contact_id")
            if top_cid:
                contact = Contact.objects.for_company(company).filter(id=top_cid).first()
                if contact:
                    role_lbl = "عميل" if contact.contact_type == Contact.ContactType.CUSTOMER else "مورد"
                    return cls._build_contact_card_response(
                        company=company, membership=membership, contact=contact,
                        period_label=ctx.get("last_period_label") or period_label, ctx=ctx,
                        lead_prefix=f"أكبر {role_lbl} بناءً على استعلامك السابق هو «{contact.name}»: ",
                    )

        # 2) "وشكد متبقيه؟" / "كم رصيده؟" / "كم عليه؟" / "تفاصيله" / "فواتيره" referring to last entity
        pronoun_followups = ["متبقيه", "رصيده", "عليه", "اله", "تفاصيله", "فواتيره", "مخزونه", "مبيعاته", "حسابه", "وشكد", "كم له"]
        if len(toks) <= 5 and _has_any_keyword(nq, toks, pronoun_followups, fuzzy=False):
            etype = ctx.get("last_entity_type")
            eid = ctx.get("last_entity_id")
            if etype in ("CUSTOMER", "SUPPLIER") and eid:
                contact = Contact.objects.for_company(company).filter(id=eid).first()
                if contact:
                    return cls._build_contact_card_response(
                        company=company, membership=membership, contact=contact,
                        period_label=period_label, ctx=ctx,
                    )
            if etype == "PRODUCT" and eid:
                prod = Product.objects.for_company(company).filter(id=eid).first()
                if prod:
                    return cls._build_product_card_response(
                        company=company, membership=membership, product=prod,
                        period_label=period_label, ctx=ctx,
                    )

        # 3) "قارنه بالشهر الماضي" / "قارنها بالشهر السابق"
        if _has_any_keyword(nq, toks, ["قارنه", "قارنها", "مقارنه بالشهر", "بالشهر الماضي", "بالشهر السابق"], fuzzy=False) and len(toks) <= 5:
            return cls._compare_months(company=company, membership=membership, ctx=ctx)

        return None

    # ------------------------------------------------------------------
    # Intent Detector (Arabic + Iraqi Synonyms + Typo Tolerant)
    # ------------------------------------------------------------------
    @staticmethod
    def _detect_intents(nq: str, toks: list[str]) -> list[str]:
        intent_map = [
            ("overdue", ["متاخر", "متاخره", "استحقاق", "تجاوز الاستحقاق", "overdue"]),
            ("top", ["افضل منتج", "اكثر مبيع", "اكبر عميل", "افضل عميل", "احسن منتج", "top product", "top customer"]),
            ("debts", ["ذمم", "ديون", "مديون", "متبقي", "عليهم", "الهم", "لهم", "علينا", "العملاء", "الموردين", "كشف حساب", "debt", "receivable", "payable"]),
            ("inventory", ["مخزون", "بضاعه", "موجود", "اصناف", "منتجات", "نقص", "منخفضه", "اعاده الطلب", "inventory", "stock"]),
            ("expenses", ["مصروف", "مصاريف", "مصروفات", "صرفت", "صرفيات", "نفقات", "ايجار", "رواتب", "expense"]),
            ("cash", ["صندوق", "صناديق", "بنك", "بنوك", "كاش", "نقد", "سيوله", "خزينه", "cash", "bank"]),
            ("pnl", ["ربح", "ارباح", "ربحت", "خساره", "خسرت", "خسائر", "صافي", "دخل", "profit", "loss", "pnl"]),
            ("trial_balance", ["ميزان", "مراجعه", "متوازن", "مدين", "دائن", "trial balance"]),
            ("purchases", ["مشتريات", "شراء", "اشتريت", "شريت", "purchase"]),
            ("sales", ["مبيعات", "بيع", "بعت", "فواتير البيع", "وارد", "ايراد", "ايرادات", "sales", "revenue"]),
        ]
        found = []
        for code, kws in intent_map:
            if _has_any_keyword(nq, toks, kws, fuzzy=True):
                found.append(code)
        # Avoid double-counting "overdue" with "debts"
        if "overdue" in found and "debts" in found:
            found.remove("debts")
        return found

    # ------------------------------------------------------------------
    # Single Intent Handler
    # ------------------------------------------------------------------
    @classmethod
    def _handle_single_intent(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        intent: str,
        eff_from: date | None,
        eff_to: date | None,
        period_label: str,
        date_explicit: bool,
        ctx: dict,
        ai_service,
        nq: str = "",
    ) -> dict:
        inline_alerts = []
        next_ctx = {
            **ctx,
            "last_topic": intent,
            "last_date_from": eff_from.isoformat() if eff_from else None,
            "last_date_to": eff_to.isoformat() if eff_to else None,
            "last_period_label": period_label,
        }

        if intent == "overdue":
            d = ContactService.get_debts_overview(company=company, membership=membership)
            overdue_list = [x for x in d.get("debts", []) if x.get("is_overdue")]
            total_ov = sum((Decimal(str(x["balance_iqd"])) for x in overdue_list), ZERO)
            breakdown = []
            for x in overdue_list[:10]:
                cid = str(x.get("contact_id") or x.get("id"))
                breakdown.append({
                    "label": f"{x['name']} (متأخر {x.get('days_overdue', 0)} يوم)",
                    "value": _fmt_iqd(x["balance_iqd"]),
                    "target_tab": f"contact:{cid}",
                    "target_label": x["name"],
                })
            if overdue_list:
                top_c = overdue_list[0]
                next_ctx["last_top_contact_id"] = str(top_c.get("contact_id") or top_c.get("id"))
                next_ctx["last_top_contact_name"] = top_c["name"]
                inline_alerts.append({
                    "severity": "CRITICAL",
                    "text": f"يوجد {len(overdue_list)} دين متأخر بإجمالي {_fmt_iqd(total_ov)} يتطلب متابعة تحصيل.",
                    "target_tab": "ai.insights",
                    "target_label": "التحليلات وتوقع السيولة",
                })
            ans = (
                f"يوجد حالياً {len(overdue_list)} عميل بذمم متأخرة عن تاريخ الاستحقاق بإجمالي {_fmt_iqd(total_ov)}."
                if overdue_list
                else "لا توجد ديون متأخرة عن تاريخ الاستحقاق حالياً."
            )
            return {
                "answer": ans,
                "source": "تقرير الديون والذمم المتأخرة",
                "period_label": period_label,
                "report_tab": "reports.debts",
                "report_label": "تقرير الديون",
                "metrics": [
                    {"label": "عدد الديون المتأخرة", "value": str(len(overdue_list))},
                    {"label": "إجمالي المتأخر (د.ع)", "value": f"{total_ov:,.0f} IQD"},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["ومنو أكبر واحد؟", "كم إجمالي ذمم العملاء والموردين؟", "كم رصيد الصناديق والبنوك الآن؟"],
                "next_context": next_ctx,
            }

        if intent == "debts":
            d = ContactService.get_debts_overview(company=company, membership=membership)
            all_debts = sorted(
                d.get("debts", []),
                key=lambda x: Decimal(str(x.get("balance_iqd") or "0")),
                reverse=True,
            )
            cust_debts = [x for x in all_debts if x["contact_type"] == "CUSTOMER"]
            sup_debts = [x for x in all_debts if x["contact_type"] == "SUPPLIER"]

            ask_cust = any(k in nq for k in ("عميل", "عملاء", "عليهم", "لنا", "زبون", "زبائن"))
            ask_sup = any(k in nq for k in ("مورد", "موردين", "علينا", "الهم", "لهم"))
            if ask_cust and not ask_sup:
                scope = "CUSTOMER"
                debts_list = cust_debts
            elif ask_sup and not ask_cust:
                scope = "SUPPLIER"
                debts_list = sup_debts
            else:
                scope = "ALL"
                debts_list = all_debts

            breakdown = []
            overdue_cnt = 0
            for item in debts_list[:12]:
                role_lbl = "عميل" if item["contact_type"] == "CUSTOMER" else "مورد"
                cid = str(item.get("contact_id") or item.get("id"))
                if item.get("is_overdue"):
                    overdue_cnt += 1
                breakdown.append({
                    "label": f"{item['name']} ({role_lbl})",
                    "value": _fmt_iqd(item["balance_iqd"]),
                    "target_tab": f"contact:{cid}",
                    "target_label": item["name"],
                })
            next_ctx["last_contact_scope"] = scope
            if cust_debts:
                next_ctx["last_top_customer_id"] = str(cust_debts[0].get("contact_id") or cust_debts[0].get("id"))
                next_ctx["last_top_customer_name"] = cust_debts[0]["name"]
            if sup_debts:
                next_ctx["last_top_supplier_id"] = str(sup_debts[0].get("contact_id") or sup_debts[0].get("id"))
                next_ctx["last_top_supplier_name"] = sup_debts[0]["name"]
            if debts_list:
                top_c = debts_list[0]
                next_ctx["last_top_contact_id"] = str(top_c.get("contact_id") or top_c.get("id"))
                next_ctx["last_top_contact_name"] = top_c["name"]
            if overdue_cnt > 0:
                inline_alerts.append({
                    "severity": "WARNING",
                    "text": f"تنبيه: يوجد {overdue_cnt} طرف لديه ديون متأخرة عن تاريخ الاستحقاق.",
                    "target_tab": "reports.debts",
                    "target_label": "تقرير الديون",
                })
            rec_iqd = Decimal(str(d["summary"]["receivables_iqd"]))
            pay_iqd = Decimal(str(d["summary"]["payables_iqd"]))
            if scope == "CUSTOMER":
                ans_txt = f"إجمالي ذمم العملاء (المستحقة لنا عليهم): {_fmt_iqd(rec_iqd)} عبر {len(cust_debts)} عميل."
            elif scope == "SUPPLIER":
                ans_txt = f"إجمالي ذمم الموردين (المستحقة علينا لهم): {_fmt_iqd(pay_iqd)} عبر {len(sup_debts)} مورد."
            else:
                ans_txt = f"إجمالي ذمم العملاء (لنا): {_fmt_iqd(rec_iqd)}، وإجمالي ذمم الموردين (علينا): {_fmt_iqd(pay_iqd)}."
            return {
                "answer": ans_txt,
                "source": "تقرير الديون وكشوفات الحساب",
                "period_label": period_label,
                "report_tab": "reports.debts",
                "report_label": "تقرير الديون",
                "metrics": [
                    {"label": "ذمم العملاء (لنا)", "value": f"{rec_iqd:,.0f} IQD"},
                    {"label": "ذمم الموردين (علينا)", "value": f"{pay_iqd:,.0f} IQD"},
                    {"label": "عدد الأطراف المعروضة", "value": str(len(debts_list))},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["ومنو أكبر واحد؟", "ما هي الديون المتأخرة؟", "كم رصيد الصناديق والبنوك الآن؟"],
                "next_context": next_ctx,
            }

        if intent == "inventory":
            state = ai_service._get_canonical_inventory_state(company=company, membership=membership)
            breakdown = [
                {
                    "label": f"{p['name']} ({p['code']})",
                    "value": f"{_fmt_num(p['total_quantity'])} | {_fmt_iqd(p['total_value_iqd'])}",
                    "target_tab": "inventory.products",
                    "target_label": p["name"],
                }
                for p in state["products"][:12]
            ]
            if state["low_stock_count"] > 0:
                inline_alerts.append({
                    "severity": "WARNING",
                    "text": f"تنبيه مخزون: يوجد {state['low_stock_count']} صنف دون أو عند حد إعادة الطلب.",
                    "target_tab": "ai.purchase_suggestions",
                    "target_label": "اقتراحات الشراء",
                })
            return {
                "answer": (
                    f"إجمالي قيمة المخزون الحالية {_fmt_iqd(state['total_value_iqd'])} "
                    f"بكمية كلية {_fmt_num(state['total_quantity'])} وحدة، "
                    f"ويوجد {state['low_stock_count']} صنف دون حد إعادة الطلب."
                ),
                "source": "تقرير المخزون الموحّد (نفس مصدر التنبيهات واقتراحات الشراء)",
                "period_label": period_label,
                "report_tab": "reports.inventory",
                "report_label": "تقرير المخزون",
                "metrics": [
                    {"label": "قيمة المخزون (د.ع)", "value": f"{Decimal(state['total_value_iqd']):,.0f} IQD"},
                    {"label": "إجمالي الكمية", "value": _fmt_num(state["total_quantity"])},
                    {"label": "أصناف دون حد الطلب", "value": str(state["low_stock_count"])},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["أفضل المنتجات وأكبر العملاء", "ملخص المبيعات والأرباح", "كم إجمالي ذمم الموردين؟"],
                "next_context": next_ctx,
            }

        if intent == "expenses":
            exp = ReportsService.expenses_report(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
            tot_iqd = Decimal(str(exp["totals"]["total_iqd"]))
            tot_usd = Decimal(str(exp["totals"]["total_usd"]))
            breakdown = [
                {
                    "label": f"{cat['category_name']} ({cat['count']})",
                    "value": _fmt_iqd(cat["total_iqd"]),
                    "target_tab": "reports.expenses",
                    "target_label": cat["category_name"],
                }
                for cat in exp["by_category"]
            ]
            return {
                "answer": f"إجمالي المصروفات ({period_label}) هو {_fmt_iqd(tot_iqd)} (و ${tot_usd:,.0f} USD) عبر {exp['totals']['count']} سند.",
                "source": "تقرير المصروفات والقيود المرحّلة",
                "period_label": period_label,
                "report_tab": "reports.expenses",
                "report_label": "تقرير المصروفات",
                "metrics": [
                    {"label": "إجمالي المصروفات (د.ع)", "value": f"{tot_iqd:,.0f} IQD"},
                    {"label": "إجمالي المصروفات (دولار)", "value": f"{tot_usd:,.0f} USD"},
                    {"label": "عدد السندات", "value": str(exp["totals"]["count"])},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["ملخص الأرباح والخسائر", "كم رصيد الصناديق والبنوك الآن؟", "كم مبيعات هذا الشهر؟"],
                "next_context": next_ctx,
            }

        if intent == "cash":
            cb = ReportsService.cash_banks_report(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
            iqd_bal = Decimal(str(cb["totals_by_currency"]["IQD"]["balance"]))
            usd_bal = Decimal(str(cb["totals_by_currency"]["USD"]["balance"]))
            breakdown = [
                {
                    "label": acc["name"],
                    "value": f"{Decimal(acc['current_balance']):,.0f} {acc['currency']}",
                    "target_tab": "cash_banks.safes" if acc["kind"] == "CASHBOX" else "cash_banks.banks",
                    "target_label": acc["name"],
                }
                for acc in cb["accounts"]
            ]
            return {
                "answer": f"إجمالي أرصدة الصناديق والبنوك الحالية: {_fmt_iqd(iqd_bal)} و ${usd_bal:,.0f} USD.",
                "source": "تقرير الصناديق والبنوك",
                "period_label": period_label,
                "report_tab": "reports.cash_banks",
                "report_label": "تقرير الصناديق والبنوك",
                "metrics": [
                    {"label": "النقد والبنوك (د.ع)", "value": f"{iqd_bal:,.0f} IQD"},
                    {"label": "النقد والبنوك (دولار)", "value": f"{usd_bal:,.0f} USD"},
                    {"label": "عدد الحسابات", "value": str(len(cb["accounts"]))},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["كم إجمالي ذمم العملاء والموردين؟", "كم إجمالي المصروفات؟", "قارن مبيعات هذا الشهر بالشهر الماضي"],
                "next_context": next_ctx,
            }

        if intent == "pnl":
            pnl = ReportsService.profit_loss(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
            ns = Decimal(str(pnl["net_sales"]))
            gp = Decimal(str(pnl["gross_profit"]))
            te = Decimal(str(pnl["total_expenses"]))
            np_val = Decimal(str(pnl["net_profit"]))
            return {
                "answer": (
                    f"نتيجة الأرباح والخسائر ({period_label}): صافي المبيعات {_fmt_iqd(ns)}، "
                    f"مجمل الربح {_fmt_iqd(gp)}، المصروفات {_fmt_iqd(te)}، "
                    f"وصافي {'الربح' if np_val >= ZERO else 'الخسارة'} {_fmt_iqd(np_val)}."
                ),
                "source": "قائمة الأرباح والخسائر (القيود المرحّلة)",
                "period_label": period_label,
                "report_tab": "reports.pnl",
                "report_label": "قائمة الأرباح والخسائر",
                "metrics": [
                    {"label": "صافي المبيعات", "value": f"{ns:,.0f} {pnl['currency']}"},
                    {"label": "مجمل الربح", "value": f"{gp:,.0f} {pnl['currency']}"},
                    {"label": "المصروفات", "value": f"{te:,.0f} {pnl['currency']}"},
                    {"label": "صافي الربح / الخسارة", "value": f"{np_val:,.0f} {pnl['currency']}"},
                ],
                "breakdown": [],
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["ما هي تفاصيل المصروفات؟", "قارن مبيعات هذا الشهر بالشهر الماضي", "أفضل المنتجات وأكبر العملاء"],
                "next_context": next_ctx,
            }

        if intent == "trial_balance":
            tb = ReportsService.trial_balance(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
            dr = Decimal(str(tb["totals"]["total_debit"]))
            cr = Decimal(str(tb["totals"]["total_credit"]))
            return {
                "answer": f"ميزان المراجعة {'متوازن تماماً' if tb['totals']['is_balanced'] else 'غير متوازن'}: مجموع المدين = {dr:,.0f} {tb['currency']} ومجموع الدائن = {cr:,.0f} {tb['currency']}.",
                "source": "ميزان المراجعة",
                "period_label": period_label,
                "report_tab": "reports.trial_balance",
                "report_label": "ميزان المراجعة",
                "metrics": [
                    {"label": "مجموع المدين", "value": f"{dr:,.0f} {tb['currency']}"},
                    {"label": "مجموع الدائن", "value": f"{cr:,.0f} {tb['currency']}"},
                    {"label": "الفرق", "value": str(tb["totals"]["difference"])},
                ],
                "breakdown": [],
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["ملخص الأرباح والخسائر", "كم قيمة المخزون؟"],
                "next_context": next_ctx,
            }

        if intent == "purchases":
            pr = ReportsService.purchases_report(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
            iqd = pr["totals_by_currency"]["IQD"]
            return {
                "answer": (
                    f"المشتريات ({period_label}): الإجمالي {_fmt_iqd(iqd['gross'])}، "
                    f"المرتجعات {_fmt_iqd(iqd['returns'])}، الصافي {_fmt_iqd(iqd['net'])}، "
                    f"والمتبقي للموردين {_fmt_iqd(iqd['remaining'])}."
                ),
                "source": "تقرير المشتريات",
                "period_label": period_label,
                "report_tab": "reports.purchases",
                "report_label": "تقرير المشتريات",
                "metrics": [
                    {"label": "إجمالي المشتريات", "value": f"{Decimal(iqd['gross']):,.0f} IQD"},
                    {"label": "صافي المشتريات", "value": f"{Decimal(iqd['net']):,.0f} IQD"},
                    {"label": "المتبقي للموردين", "value": f"{Decimal(iqd['remaining']):,.0f} IQD"},
                ],
                "breakdown": [],
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["كم إجمالي ذمم الموردين؟", "كم قيمة المخزون؟"],
                "next_context": next_ctx,
            }

        if intent == "top":
            ins = ai_service.get_insights(company=company, membership=membership)
            top_p = ins["profitability"]["top_products"][:5]
            top_c = ins["profitability"]["top_customers"][:5]
            breakdown = [
                {"label": f"منتج: {p['product_name']}", "value": _fmt_iqd(p["revenue_iqd"]), "target_tab": "inventory.products", "target_label": p["product_name"]}
                for p in top_p
            ] + [
                {"label": f"عميل: {c['customer_name']}", "value": _fmt_iqd(c["revenue_iqd"]), "target_tab": "contacts.customers", "target_label": c["customer_name"]}
                for c in top_c
            ]
            best_p = top_p[0]["product_name"] if top_p else "لا يوجد"
            best_c = top_c[0]["customer_name"] if top_c else "لا يوجد"
            return {
                "answer": f"أفضل منتج مبيعاً وربحية هو «{best_p}»، وأكبر عميل من حيث حجم المبيعات هو «{best_c}».",
                "source": "تحليلات المبيعات والربحية",
                "period_label": period_label,
                "report_tab": "ai.insights",
                "report_label": "التحليلات وتوقع السيولة",
                "metrics": [
                    {"label": "أفضل منتج", "value": best_p},
                    {"label": "أكبر عميل", "value": best_c},
                ],
                "breakdown": breakdown,
                "inline_alerts": inline_alerts,
                "entity_card": None,
                "follow_ups": ["قارن مبيعات هذا الشهر بالشهر الماضي", "ملخص الأرباح والخسائر"],
                "next_context": next_ctx,
            }

        # Default: sales
        sr = ReportsService.sales_report(company=company, membership=membership, date_from=eff_from, date_to=eff_to)
        iqd = sr["totals_by_currency"]["IQD"]
        return {
            "answer": (
                f"المبيعات ({period_label}): الإجمالي {_fmt_iqd(iqd['gross'])}، "
                f"المرتجعات {_fmt_iqd(iqd['returns'])}، الصافي {_fmt_iqd(iqd['net'])}، "
                f"المقبوض {_fmt_iqd(iqd['collected'])}، والمتبقي {_fmt_iqd(iqd['remaining'])}."
            ),
            "source": "تقرير المبيعات (الفواتير والمرتجعات المرحّلة)",
            "period_label": period_label,
            "report_tab": "reports.sales",
            "report_label": "تقرير المبيعات",
            "metrics": [
                {"label": "إجمالي المبيعات", "value": f"{Decimal(iqd['gross']):,.0f} IQD"},
                {"label": "المرتجعات", "value": f"{Decimal(iqd['returns']):,.0f} IQD"},
                {"label": "صافي المبيعات", "value": f"{Decimal(iqd['net']):,.0f} IQD"},
                {"label": "المتبقي على العملاء", "value": f"{Decimal(iqd['remaining']):,.0f} IQD"},
            ],
            "breakdown": [],
            "inline_alerts": inline_alerts,
            "entity_card": None,
            "follow_ups": ["قارن مبيعات هذا الشهر بالشهر الماضي", "أفضل المنتجات وأكبر العملاء", "ملخص الأرباح والخسائر"],
            "next_context": next_ctx,
        }

    # ------------------------------------------------------------------
    # Compound Intents ("المبيعات والمصروفات هذا الشهر")
    # ------------------------------------------------------------------
    @classmethod
    def _handle_compound_intents(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        intents: list[str],
        eff_from: date | None,
        eff_to: date | None,
        period_label: str,
        ctx: dict,
    ) -> dict:
        from apps.ai_assistant.services import AIAssistantService

        parts = []
        metrics = []
        breakdown = []
        inline_alerts = []
        first_tab = ""
        first_label = ""

        for it in intents:
            sub = cls._handle_single_intent(
                company=company, membership=membership, intent=it,
                eff_from=eff_from, eff_to=eff_to, period_label=period_label,
                date_explicit=bool(eff_from or eff_to), ctx=ctx, ai_service=AIAssistantService,
            )
            parts.append(f"• {sub['answer']}")
            metrics.extend(sub["metrics"][:2])
            breakdown.extend(sub["breakdown"][:4])
            inline_alerts.extend(sub["inline_alerts"])
            if not first_tab and sub["report_tab"]:
                first_tab = sub["report_tab"]
                first_label = sub["report_label"]

        return {
            "answer": f"ملخص مركّب ({period_label}):\n" + "\n".join(parts),
            "source": "التقارير المالية الموحّدة — LEDAR",
            "period_label": period_label,
            "report_tab": first_tab,
            "report_label": first_label,
            "metrics": metrics[:6],
            "breakdown": breakdown[:10],
            "inline_alerts": inline_alerts[:3],
            "entity_card": None,
            "follow_ups": ["ملخص الأرباح والخسائر", "كم رصيد الصناديق والبنوك الآن؟", "قارن مبيعات هذا الشهر بالشهر الماضي"],
            "next_context": {**ctx, "last_topic": intents[0], "last_period_label": period_label},
        }

    # ------------------------------------------------------------------
    # Comparisons (Month vs Month, Branch vs Branch, Product vs Product)
    # ------------------------------------------------------------------
    @classmethod
    def _handle_comparison(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        raw_q: str,
        nq: str,
        toks: list[str],
        ctx: dict,
    ) -> dict | None:
        # 1) Branch vs Branch
        branches = list(Branch.objects.for_company(company).filter(is_active=True))
        matched_branches = [b for b in branches if normalize_ar(b.name) in nq or any(tk in normalize_ar(b.name) for tk in toks if len(tk) >= 3)]
        if len(matched_branches) >= 2 or ("فرع" in nq and len(branches) >= 2):
            target_branches = matched_branches[:2] if len(matched_branches) >= 2 else branches[:2]
            metrics = []
            breakdown = []
            parts = []
            for b in target_branches:
                s_agg = (
                    SalesInvoice.objects.for_company(company)
                    .filter(branch=b)
                    .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
                    .aggregate(tot=Sum("total_amount"), cnt=Count("id"))
                )
                s_tot = s_agg["tot"] or ZERO
                s_cnt = s_agg["cnt"] or 0
                metrics.append({"label": f"مبيعات {b.name}", "value": f"{s_tot:,.0f} IQD ({s_cnt})"})
                breakdown.append({
                    "label": f"{b.name} — {s_cnt} فاتورة مبيعات",
                    "value": _fmt_iqd(s_tot),
                    "target_tab": "reports.sales",
                    "target_label": b.name,
                })
                parts.append(f"{b.name}: {_fmt_iqd(s_tot)} ({s_cnt} فاتورة)")
            return {
                "answer": "مقارنة الفروع في المبيعات: " + " مقابل ".join(parts) + ".",
                "source": "تقرير المبيعات حسب الفرع",
                "period_label": "كامل الفترة المسجلة",
                "report_tab": "reports.sales",
                "report_label": "تقرير المبيعات",
                "metrics": metrics,
                "breakdown": breakdown,
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": ["قارن مبيعات هذا الشهر بالشهر الماضي", "كم إجمالي ذمم العملاء والموردين؟"],
                "next_context": {**ctx, "last_topic": "branch_compare"},
            }

        # 2) Product vs Product
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        matched_prods = [p for p in inv["products"] if normalize_ar(p["name"]) in nq or normalize_ar(p["code"]) in nq]
        if len(matched_prods) >= 2:
            p1, p2 = matched_prods[0], matched_prods[1]
            return {
                "answer": (
                    f"مقارنة بين «{p1['name']}» و«{p2['name']}»: "
                    f"رصيد {p1['name']} هو {_fmt_num(p1['total_quantity'])} بقيمة {_fmt_iqd(p1['total_value_iqd'])}، "
                    f"مقابل رصيد {p2['name']} البالغ {_fmt_num(p2['total_quantity'])} بقيمة {_fmt_iqd(p2['total_value_iqd'])}."
                ),
                "source": "تقرير المخزون والمنتجات",
                "period_label": "الرصيد الحالي",
                "report_tab": "inventory.products",
                "report_label": "المنتجات والمخزون",
                "metrics": [
                    {"label": f"رصيد {p1['name']}", "value": f"{_fmt_num(p1['total_quantity'])} | {_fmt_iqd(p1['total_value_iqd'])}"},
                    {"label": f"رصيد {p2['name']}", "value": f"{_fmt_num(p2['total_quantity'])} | {_fmt_iqd(p2['total_value_iqd'])}"},
                ],
                "breakdown": [
                    {"label": f"{p1['name']} (سعر البيع)", "value": _fmt_iqd(p1.get("retail_price_iqd")), "target_tab": "inventory.products", "target_label": p1["name"]},
                    {"label": f"{p2['name']} (سعر البيع)", "value": _fmt_iqd(p2.get("retail_price_iqd")), "target_tab": "inventory.products", "target_label": p2["name"]},
                ],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": ["كم قيمة المخزون والأصناف المنخفضة؟", "أفضل المنتجات وأكبر العملاء"],
                "next_context": {**ctx, "last_topic": "product_compare"},
            }

        # 3) Month vs Previous Month (default comparison)
        return cls._compare_months(company=company, membership=membership, ctx=ctx)

    @staticmethod
    def _compare_months(*, company: Company, membership: CompanyMembership, ctx: dict) -> dict:
        today = timezone.localdate()
        cur_start = today.replace(day=1)
        prev_end = cur_start - timedelta(days=1)
        prev_start = prev_end.replace(day=1)

        sr_cur = ReportsService.sales_report(company=company, membership=membership, date_from=cur_start, date_to=today)
        sr_prev = ReportsService.sales_report(company=company, membership=membership, date_from=prev_start, date_to=prev_end)
        cur_net = Decimal(str(sr_cur["totals_by_currency"]["IQD"]["net"]))
        prev_net = Decimal(str(sr_prev["totals_by_currency"]["IQD"]["net"]))
        diff = cur_net - prev_net
        pct = ((diff / prev_net) * Decimal("100")).quantize(Decimal("0.1")) if prev_net > ZERO else ZERO

        exp_cur = ReportsService.expenses_report(company=company, membership=membership, date_from=cur_start, date_to=today)
        exp_prev = ReportsService.expenses_report(company=company, membership=membership, date_from=prev_start, date_to=prev_end)
        ec = Decimal(str(exp_cur["totals"]["total_iqd"]))
        ep = Decimal(str(exp_prev["totals"]["total_iqd"]))

        trend = "ارتفاع" if diff > ZERO else ("انخفاض" if diff < ZERO else "استقرار")
        return {
            "answer": (
                f"مقارنة هذا الشهر ({cur_start.strftime('%Y-%m')}) بالشهر الماضي ({prev_start.strftime('%Y-%m')}): "
                f"صافي مبيعات هذا الشهر {_fmt_iqd(cur_net)} مقابل {_fmt_iqd(prev_net)} الشهر الماضي "
                f"({trend} بمقدار {_fmt_iqd(abs(diff))}" + (f" أي {pct:+.1f}%" if prev_net > ZERO else "") + "). "
                f"أما المصروفات فبلغت {_fmt_iqd(ec)} مقابل {_fmt_iqd(ep)}."
            ),
            "source": "تقرير المبيعات والمصروفات (مقارنة شهرية)",
            "period_label": f"{prev_start.strftime('%Y-%m')} مقابل {cur_start.strftime('%Y-%m')}",
            "report_tab": "reports.sales",
            "report_label": "تقرير المبيعات",
            "metrics": [
                {"label": "مبيعات هذا الشهر", "value": f"{cur_net:,.0f} IQD"},
                {"label": "مبيعات الشهر الماضي", "value": f"{prev_net:,.0f} IQD"},
                {"label": "الفرق في المبيعات", "value": f"{diff:+,.0f} IQD"},
                {"label": "مصروفات هذا الشهر", "value": f"{ec:,.0f} IQD"},
            ],
            "breakdown": [
                {"label": f"مبيعات {cur_start.strftime('%Y-%m')}", "value": _fmt_iqd(cur_net), "target_tab": "reports.sales", "target_label": "تقرير المبيعات"},
                {"label": f"مبيعات {prev_start.strftime('%Y-%m')}", "value": _fmt_iqd(prev_net), "target_tab": "reports.sales", "target_label": "تقرير المبيعات"},
                {"label": f"مصروفات {cur_start.strftime('%Y-%m')}", "value": _fmt_iqd(ec), "target_tab": "reports.expenses", "target_label": "تقرير المصروفات"},
                {"label": f"مصروفات {prev_start.strftime('%Y-%m')}", "value": _fmt_iqd(ep), "target_tab": "reports.expenses", "target_label": "تقرير المصروفات"},
            ],
            "inline_alerts": [],
            "entity_card": None,
            "follow_ups": ["ملخص الأرباح والخسائر", "أفضل المنتجات وأكبر العملاء", "كم رصيد الصناديق والبنوك الآن؟"],
            "next_context": {**ctx, "last_topic": "month_compare"},
        }

    # ------------------------------------------------------------------
    # Universal Document Number Lookup
    # ------------------------------------------------------------------
    @staticmethod
    def _lookup_document_by_number(*, company: Company, membership: CompanyMembership, doc_num: str, ctx: dict) -> dict | None:
        # 1) Sales Invoice / POS
        sinv = SalesInvoice.objects.for_company(company).filter(invoice_number__iexact=doc_num).prefetch_related("lines__product").first()
        if sinv:
            lines_bd = [
                {"label": f"{ln.product.name} × {_fmt_num(ln.quantity)}", "value": f"{ln.line_total:,.0f} {sinv.currency}", "target_tab": f"invoice:{sinv.id}", "target_label": sinv.invoice_number}
                for ln in sinv.lines.all()
            ]
            return {
                "answer": f"فاتورة المبيعات {sinv.invoice_number} للعميل «{sinv.customer_name}» بتاريخ {sinv.invoice_date}: الإجمالي {sinv.total_amount:,.0f} {sinv.currency}، المدفوع {sinv.paid_amount:,.0f}، والمتبقي {sinv.remaining_amount:,.0f}.",
                "source": f"فاتورة مبيعات — {sinv.invoice_number}",
                "period_label": sinv.invoice_date.isoformat(),
                "report_tab": f"invoice:{sinv.id}",
                "report_label": sinv.invoice_number,
                "metrics": [
                    {"label": "الإجمالي", "value": f"{sinv.total_amount:,.0f} {sinv.currency}"},
                    {"label": "المدفوع", "value": f"{sinv.paid_amount:,.0f} {sinv.currency}"},
                    {"label": "المتبقي", "value": f"{sinv.remaining_amount:,.0f} {sinv.currency}"},
                    {"label": "الحالة", "value": _ar_status(sinv.status)},
                ],
                "breakdown": lines_bd,
                "inline_alerts": [],
                "entity_card": {
                    "kind": "SALES_INVOICE",
                    "title": f"{sinv.invoice_number} — {sinv.customer_name}",
                    "subtitle": f"التاريخ: {sinv.invoice_date.isoformat()} • الحالة: {_ar_status(sinv.status)}",
                    "actions": [
                        {"label": "فتح الفاتورة والطباعة", "target_tab": f"invoice:{sinv.id}", "target_label": sinv.invoice_number},
                    ],
                },
                "follow_ups": [f"كشف حساب {sinv.customer_name}", "كم إجمالي المبيعات؟"],
                "next_context": {**ctx, "last_topic": "invoice", "last_entity_type": "SALES_INVOICE", "last_entity_id": str(sinv.id), "last_entity_name": sinv.invoice_number},
            }

        # 2) Purchase Invoice
        pinv = PurchaseInvoice.objects.for_company(company).filter(invoice_number__iexact=doc_num).prefetch_related("lines__product").first()
        if pinv:
            lines_bd = [
                {"label": f"{ln.product.name} × {_fmt_num(ln.quantity)}", "value": f"{ln.line_total:,.0f} {pinv.currency}", "target_tab": f"pinvoice:{pinv.id}", "target_label": pinv.invoice_number}
                for ln in pinv.lines.all()
            ]
            return {
                "answer": f"فاتورة المشتريات {pinv.invoice_number} من المورد «{pinv.supplier_name}» بتاريخ {pinv.invoice_date}: الإجمالي {pinv.total_amount:,.0f} {pinv.currency}، المدفوع {pinv.paid_amount:,.0f}، والمتبقي {pinv.remaining_amount:,.0f}.",
                "source": f"فاتورة مشتريات — {pinv.invoice_number}",
                "period_label": pinv.invoice_date.isoformat(),
                "report_tab": f"pinvoice:{pinv.id}",
                "report_label": pinv.invoice_number,
                "metrics": [
                    {"label": "الإجمالي", "value": f"{pinv.total_amount:,.0f} {pinv.currency}"},
                    {"label": "المدفوع", "value": f"{pinv.paid_amount:,.0f} {pinv.currency}"},
                    {"label": "المتبقي", "value": f"{pinv.remaining_amount:,.0f} {pinv.currency}"},
                    {"label": "الحالة", "value": _ar_status(pinv.status)},
                ],
                "breakdown": lines_bd,
                "inline_alerts": [],
                "entity_card": {
                    "kind": "PURCHASE_INVOICE",
                    "title": f"{pinv.invoice_number} — {pinv.supplier_name}",
                    "subtitle": f"التاريخ: {pinv.invoice_date.isoformat()} • الحالة: {_ar_status(pinv.status)}",
                    "actions": [
                        {"label": "فتح الفاتورة والطباعة", "target_tab": f"pinvoice:{pinv.id}", "target_label": pinv.invoice_number},
                    ],
                },
                "follow_ups": [f"تفاصيل المورد {pinv.supplier_name}", "كم إجمالي المشتريات؟"],
                "next_context": {**ctx, "last_topic": "pinvoice", "last_entity_type": "PURCHASE_INVOICE", "last_entity_id": str(pinv.id), "last_entity_name": pinv.invoice_number},
            }

        # 3) Sales Return / Purchase Return / Quotation
        sret = SalesReturn.objects.for_company(company).filter(return_number__iexact=doc_num).first()
        if sret:
            st_ar = _ar_status(sret.status)
            return {
                "answer": f"مرتجع المبيعات {sret.return_number} بتاريخ {sret.return_date} بمبلغ {sret.total_amount:,.0f} {sret.currency} (الحالة: {st_ar}).",
                "source": f"مرتجع مبيعات — {sret.return_number}",
                "period_label": sret.return_date.isoformat(),
                "report_tab": "sales.returns",
                "report_label": "مرتجع المبيعات",
                "metrics": [{"label": "مبلغ المرتجع", "value": f"{sret.total_amount:,.0f} {sret.currency}"}, {"label": "الحالة", "value": st_ar}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "RETURN", "title": sret.return_number, "subtitle": sret.reason or "مرتجع مبيعات", "actions": [{"label": "فتح مرتجعات المبيعات", "target_tab": "sales.returns", "target_label": "مرتجع المبيعات"}]},
                "follow_ups": ["كم إجمالي المبيعات؟"],
                "next_context": ctx,
            }

        pret = PurchaseReturn.objects.for_company(company).filter(return_number__iexact=doc_num).first()
        if pret:
            st_ar = _ar_status(pret.status)
            return {
                "answer": f"مرتجع المشتريات {pret.return_number} بتاريخ {pret.return_date} بمبلغ {pret.total_amount:,.0f} {pret.currency} (الحالة: {st_ar}).",
                "source": f"مرتجع مشتريات — {pret.return_number}",
                "period_label": pret.return_date.isoformat(),
                "report_tab": "purchases.returns",
                "report_label": "مرتجع المشتريات",
                "metrics": [{"label": "مبلغ المرتجع", "value": f"{pret.total_amount:,.0f} {pret.currency}"}, {"label": "الحالة", "value": st_ar}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "RETURN", "title": pret.return_number, "subtitle": pret.reason or "مرتجع مشتريات", "actions": [{"label": "فتح مرتجعات المشتريات", "target_tab": "purchases.returns", "target_label": "مرتجع المشتريات"}]},
                "follow_ups": ["كم إجمالي المشتريات؟"],
                "next_context": ctx,
            }

        quo = Quotation.objects.for_company(company).filter(quotation_number__iexact=doc_num).first()
        if quo:
            st_ar = _ar_status(quo.status)
            return {
                "answer": f"عرض السعر {quo.quotation_number} للعميل «{quo.customer_name}» بتاريخ {quo.quotation_date} بمبلغ {quo.total_amount:,.0f} {quo.currency} (الحالة: {st_ar}).",
                "source": f"عرض سعر — {quo.quotation_number}",
                "period_label": quo.quotation_date.isoformat(),
                "report_tab": "sales.quotations",
                "report_label": "عروض الأسعار",
                "metrics": [{"label": "الإجمالي", "value": f"{quo.total_amount:,.0f} {quo.currency}"}, {"label": "الحالة", "value": st_ar}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "QUOTATION", "title": f"{quo.quotation_number} — {quo.customer_name}", "subtitle": f"التاريخ: {quo.quotation_date}", "actions": [{"label": "فتح عروض الأسعار", "target_tab": "sales.quotations", "target_label": "عروض الأسعار"}]},
                "follow_ups": ["كم إجمالي المبيعات؟"],
                "next_context": ctx,
            }

        # 4) Vouchers: CustomerReceipt, SupplierPayment, TreasuryVoucher, AdjustmentVoucher
        rc = CustomerReceipt.objects.for_company(company).filter(receipt_number__iexact=doc_num).select_related("invoice").first()
        if rc:
            inv_ref = f" (مرتبط بالفاتورة {rc.invoice.invoice_number})" if rc.invoice else ""
            return {
                "answer": f"سند قبض العميل {rc.receipt_number} بتاريخ {rc.receipt_date} من «{rc.customer_name}» بمبلغ {rc.amount:,.0f} {rc.currency}{inv_ref}.",
                "source": f"مقبوضات العملاء — {rc.receipt_number}",
                "period_label": rc.receipt_date.isoformat(),
                "report_tab": "sales.receipts",
                "report_label": "مقبوضات العملاء",
                "metrics": [{"label": "المبلغ", "value": f"{rc.amount:,.0f} {rc.currency}"}, {"label": "الحالة", "value": "مرحّل"}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "VOUCHER", "title": f"{rc.receipt_number} — {rc.customer_name}", "subtitle": rc.notes or "سند قبض عميل", "actions": [{"label": "فتح مقبوضات العملاء", "target_tab": "sales.receipts", "target_label": "مقبوضات العملاء"}]},
                "follow_ups": ["كم رصيد الصناديق والبنوك الآن؟"],
                "next_context": ctx,
            }

        sp = SupplierPayment.objects.for_company(company).filter(payment_number__iexact=doc_num).select_related("invoice").first()
        if sp:
            inv_ref = f" (مرتبط بالفاتورة {sp.invoice.invoice_number})" if sp.invoice else ""
            return {
                "answer": f"سند دفع المورد {sp.payment_number} بتاريخ {sp.payment_date} إلى «{sp.supplier_name}» بمبلغ {sp.amount:,.0f} {sp.currency}{inv_ref}.",
                "source": f"مدفوعات الموردين — {sp.payment_number}",
                "period_label": sp.payment_date.isoformat(),
                "report_tab": "purchases.payments",
                "report_label": "مدفوعات الموردين",
                "metrics": [{"label": "المبلغ", "value": f"{sp.amount:,.0f} {sp.currency}"}, {"label": "الحالة", "value": "مرحّل"}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "VOUCHER", "title": f"{sp.payment_number} — {sp.supplier_name}", "subtitle": sp.notes or "سند دفع مورد", "actions": [{"label": "فتح مدفوعات الموردين", "target_tab": "purchases.payments", "target_label": "مدفوعات الموردين"}]},
                "follow_ups": ["كم إجمالي ذمم الموردين؟"],
                "next_context": ctx,
            }

        tv = TreasuryVoucher.objects.for_company(company).filter(voucher_number__iexact=doc_num).select_related("cash_account").first()
        if tv:
            vt_ar = _ar_voucher_type(tv.voucher_type)
            st_ar = _ar_status(tv.status)
            return {
                "answer": f"{vt_ar} {tv.voucher_number} بتاريخ {tv.voucher_date} بمبلغ {tv.amount:,.0f} {tv.currency} في {tv.cash_account.name if tv.cash_account else '—'} ({st_ar}).",
                "source": f"سند خزينة — {tv.voucher_number}",
                "period_label": tv.voucher_date.isoformat(),
                "report_tab": "cash_banks.receipts" if tv.voucher_type == TreasuryVoucher.VoucherType.RECEIPT else "cash_banks.payments",
                "report_label": "سندات الخزينة",
                "metrics": [{"label": "المبلغ", "value": f"{tv.amount:,.0f} {tv.currency}"}, {"label": "الحالة", "value": st_ar}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "VOUCHER", "title": f"{tv.voucher_number} — {vt_ar}", "subtitle": tv.notes or (tv.cash_account.name if tv.cash_account else ""), "actions": [{"label": "فتح الخزينة", "target_tab": "cash_banks.safes", "target_label": "الصناديق"}]},
                "follow_ups": ["كم رصيد الصناديق والبنوك الآن؟"],
                "next_context": ctx,
            }

        av = AdjustmentVoucher.objects.for_company(company).filter(voucher_number__iexact=doc_num).select_related("contact").first()
        if av:
            tab = "sales.discount_vouchers" if av.side == AdjustmentVoucher.Side.SALES else "purchases.discount_vouchers"
            st_ar = _ar_status(av.status)
            return {
                "answer": f"سند الخصم/السماح {av.voucher_number} للطرف «{av.contact.name}» بتاريخ {av.voucher_date} بمبلغ {av.amount:,.0f} {av.currency} (الحالة: {st_ar}).",
                "source": f"سند خصم وسماح — {av.voucher_number}",
                "period_label": av.voucher_date.isoformat(),
                "report_tab": tab,
                "report_label": "سندات الخصم والسماح",
                "metrics": [{"label": "المبلغ", "value": f"{av.amount:,.0f} {av.currency}"}, {"label": "الحالة", "value": st_ar}],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": {"kind": "VOUCHER", "title": f"{av.voucher_number} — {av.contact.name}", "subtitle": av.notes or "", "actions": [{"label": "فتح سندات الخصم والسماح", "target_tab": tab, "target_label": "سندات الخصم والسماح"}]},
                "follow_ups": [f"كشف حساب {av.contact.name}"],
                "next_context": ctx,
            }

        # 5) Journal Entry
        je = JournalEntry.objects.for_company(company).filter(entry_number__iexact=doc_num).prefetch_related("lines__account").first()
        if je:
            dr = sum((l.debit_iqd for l in je.lines.all()), ZERO)
            cr = sum((l.credit_iqd for l in je.lines.all()), ZERO)
            lines_bd = [
                {"label": f"{l.account.code} {l.account.name}", "value": f"مدين {l.debit_iqd:,.0f} / دائن {l.credit_iqd:,.0f}", "target_tab": f"entry:{je.id}", "target_label": je.entry_number}
                for l in je.lines.all()
            ]
            return {
                "answer": f"القيد المحاسبي {je.entry_number} بتاريخ {je.entry_date}: {je.description or '—'} (مدين {_fmt_iqd(dr)} / دائن {_fmt_iqd(cr)}).",
                "source": f"دفتر اليومية — {je.entry_number}",
                "period_label": je.entry_date.isoformat(),
                "report_tab": f"entry:{je.id}",
                "report_label": je.entry_number,
                "metrics": [{"label": "مجموع المدين", "value": f"{dr:,.0f} IQD"}, {"label": "مجموع الدائن", "value": f"{cr:,.0f} IQD"}],
                "breakdown": lines_bd,
                "inline_alerts": [],
                "entity_card": {"kind": "JOURNAL_ENTRY", "title": je.entry_number, "subtitle": je.description or "", "actions": [{"label": "فتح القيد المحاسبي", "target_tab": f"entry:{je.id}", "target_label": je.entry_number}]},
                "follow_ups": ["ميزان المراجعة"],
                "next_context": ctx,
            }

        return None

    # ------------------------------------------------------------------
    # Universal Entity Search by Name (Contacts, Products, Safes, Branches, Accounts, Users)
    # ------------------------------------------------------------------
    @classmethod
    def _search_entity_by_name(
        cls,
        *,
        company: Company,
        membership: CompanyMembership,
        raw_q: str,
        nq: str,
        toks: list[str],
        intents: list[str],
        eff_from: date | None,
        eff_to: date | None,
        period_label: str,
        ctx: dict,
    ) -> dict | None:
        # Strip common question words to isolate candidate entity name
        stop_words = {
            "كم", "شكد", "وشكد", "ما", "منو", "من", "هل", "عن", "في", "على", "الي", "الى", "هو", "هي",
            "رصيد", "ذمه", "ذمم", "ديون", "متبقي", "تفاصيل", "معلومات", "بيانات", "كشف", "حساب", "فواتير",
            "عميل", "العميل", "مورد", "المورد", "منتج", "المنتج", "صنف", "الصنف", "صندوق", "بنك", "فرع", "مخزن",
            "مستخدم", "دور", "مبيعات", "مشتريات", "مخزون", "اريني", "اعرض", "ابحث", "بحث", "عطني", "انطيني", "شنو",
            "هذا", "الشهر", "اليوم", "امس", "سنه", "السابق", "الماضي", "الحالي", "كامل", "الفتره", "الكل", "اجمالي",
        }
        meaningful_toks = [t for t in toks if t not in stop_words and len(t) >= 2]
        if not meaningful_toks:
            return None
        query_phrase = " ".join(meaningful_toks)

        def _score_name(candidate: str) -> float:
            nc = normalize_ar(candidate)
            if not nc:
                return 0.0
            if nc in nq or (len(query_phrase) >= 4 and query_phrase in nc):
                return 0.98
            # Require majority of meaningful query tokens to match so random city words ("طقس بغداد باجر") never false-match!
            c_toks = [t for t in _tokens(nc) if t not in ("test", "-")]
            if not c_toks:
                return 0.0
            hits = sum(
                1 for qt in meaningful_toks
                if any(qt == ct or (len(qt) >= 3 and (qt in ct or ct in qt)) or (len(qt) >= 4 and difflib.SequenceMatcher(None, qt, ct).ratio() >= 0.80) for ct in c_toks)
            )
            coverage = hits / max(len(meaningful_toks), 1)
            if coverage >= 0.65:
                return 0.78 + 0.19 * coverage
            return difflib.SequenceMatcher(None, query_phrase, nc).ratio()

        matches = []

        # 1) Contacts (Customers & Suppliers)
        contacts = list(Contact.objects.for_company(company).filter(is_active=True)[:250])
        for c in contacts:
            sc = max(_score_name(c.name), 0.99 if (c.phone and normalize_ar(c.phone) in nq) else 0.0)
            if sc >= 0.74:
                matches.append((sc, "CONTACT", c, c.name))

        # 2) Products
        products = list(Product.objects.for_company(company).filter(is_active=True)[:250])
        for p in products:
            sc = max(
                _score_name(p.name),
                0.99 if (p.code and normalize_ar(p.code) in nq) else 0.0,
                0.99 if (p.barcode and normalize_ar(p.barcode) in nq) else 0.0,
            )
            if sc >= 0.74:
                matches.append((sc, "PRODUCT", p, p.name))

        # 3) Cash/Bank Accounts
        for acc in CashBankAccount.objects.for_company(company).filter(is_active=True)[:50]:
            sc = _score_name(acc.name)
            if sc >= 0.78:
                matches.append((sc, "CASHBANK", acc, acc.name))

        # 4) Branches & Warehouses
        for br in Branch.objects.for_company(company).filter(is_active=True)[:30]:
            sc = _score_name(br.name)
            if sc >= 0.78:
                matches.append((sc, "BRANCH", br, br.name))
        for wh in Warehouse.objects.for_company(company).filter(is_active=True)[:30]:
            sc = _score_name(wh.name)
            if sc >= 0.78:
                matches.append((sc, "WAREHOUSE", wh, wh.name))

        # 5) Chart of Accounts (only if code digits or explicit "حساب")
        if "حساب" in nq or re.search(r"\b\d{4}\b", nq):
            for coa in Account.objects.for_company(company).filter(is_active=True)[:200]:
                sc = max(_score_name(coa.name), 0.99 if coa.code in nq else 0.0)
                if sc >= 0.80:
                    matches.append((sc, "ACCOUNT", coa, f"{coa.code} — {coa.name}"))

        # 6) Users & Roles (only if explicitly asked about user/role)
        if any(k in nq for k in ("مستخدم", "موظف", "دور", "صلاحيات", "user", "role")):
            for m in CompanyMembership.objects.filter(company=company).select_related("user", "custom_role")[:50]:
                uname = m.user.full_name or m.user.email
                sc = _score_name(uname)
                if sc >= 0.75:
                    matches.append((sc, "USER", m, uname))
            for r in CompanyRole.objects.for_company(company)[:30]:
                sc = _score_name(r.name_ar or r.name_en or "")
                if sc >= 0.75:
                    matches.append((sc, "ROLE", r, r.name_ar or r.name_en))

        if not matches:
            # If user explicitly asked for a customer/supplier/product by name that doesn't exist, suggest closest names
            explicit_entity_ask = any(k in nq for k in ("عميل", "مورد", "منتج", "صنف", "صندوق", "حساب", "مستخدم"))
            if explicit_entity_ask and not intents:
                closest = [c.name for c in contacts[:4]] + [p.name for p in products[:3]]
                return {
                    "answer": f"لم أجد عنصراً مطابقاً لـ «{query_phrase}» في بيانات الشركة. هل تقصد أحد الأسماء التالية؟",
                    "source": "البحث الذكي في بيانات الشركة",
                    "period_label": period_label,
                    "report_tab": "",
                    "report_label": "",
                    "metrics": [],
                    "breakdown": [],
                    "inline_alerts": [],
                    "entity_card": None,
                    "follow_ups": [f"تفاصيل {nm}" for nm in closest[:5]],
                    "next_context": ctx,
                }
            return None

        matches.sort(key=lambda x: x[0], reverse=True)
        top_score = matches[0][0]
        close_matches = [m for m in matches if top_score - m[0] <= 0.05][:5]

        # Disambiguation if multiple distinct entities tie closely
        if len(close_matches) > 1 and top_score < 0.96:
            return {
                "answer": f"وجدت {len(close_matches)} نتائج مطابقة لـ «{query_phrase}». اختر العنصر المطلوب لعرض تفاصيله الكاملة:",
                "source": "البحث الذكي في بيانات الشركة",
                "period_label": period_label,
                "report_tab": "",
                "report_label": "",
                "metrics": [],
                "breakdown": [],
                "inline_alerts": [],
                "entity_card": None,
                "follow_ups": [f"تفاصيل {m[3]}" for m in close_matches],
                "next_context": ctx,
            }

        _, kind, obj, _ = matches[0]
        if kind == "CONTACT":
            return cls._build_contact_card_response(
                company=company, membership=membership, contact=obj, period_label=period_label, ctx=ctx,
            )
        if kind == "PRODUCT":
            return cls._build_product_card_response(
                company=company, membership=membership, product=obj, period_label=period_label, ctx=ctx,
            )
        if kind == "CASHBANK":
            return cls._build_cashbank_card_response(
                company=company, membership=membership, account=obj, period_label=period_label, ctx=ctx,
            )
        if kind == "BRANCH":
            return cls._build_branch_card_response(
                company=company, membership=membership, branch=obj, eff_from=eff_from, eff_to=eff_to, period_label=period_label, ctx=ctx,
            )
        if kind == "WAREHOUSE":
            return cls._build_warehouse_card_response(
                company=company, membership=membership, warehouse=obj, period_label=period_label, ctx=ctx,
            )
        if kind == "ACCOUNT":
            return cls._build_account_card_response(
                company=company, membership=membership, account=obj, period_label=period_label, ctx=ctx,
            )
        if kind == "USER":
            return cls._build_user_card_response(company=company, member=obj, ctx=ctx)
        if kind == "ROLE":
            return cls._build_role_card_response(role=obj, ctx=ctx)
        return None

    # ------------------------------------------------------------------
    # Entity Detail Card Builders
    # ------------------------------------------------------------------
    @staticmethod
    def _build_contact_card_response(
        *, company: Company, membership: CompanyMembership, contact: Contact, period_label: str, ctx: dict, lead_prefix: str = "",
    ) -> dict:
        is_cust = contact.contact_type == Contact.ContactType.CUSTOMER
        role_ar = "العميل" if is_cust else "المورد"
        debts = ContactService.get_debts_overview(company=company, membership=membership)
        d_row = next((x for x in debts.get("debts", []) if str(x.get("contact_id") or x.get("id")) == str(contact.id)), None)
        bal_iqd = Decimal(str(d_row["balance_iqd"])) if d_row else ZERO
        is_overdue = bool(d_row.get("is_overdue")) if d_row else False
        days_overdue = int(d_row.get("days_overdue") or 0) if d_row else 0

        breakdown = []
        if is_cust:
            invs = list(
                SalesInvoice.objects.for_company(company)
                .filter(customer_name__iexact=contact.name)
                .exclude(status=SalesInvoice.Status.CANCELLED)
                .order_by("-invoice_date")[:5]
            )
            for inv in invs:
                breakdown.append({
                    "label": f"فاتورة {inv.invoice_number} ({inv.invoice_date}) — {_ar_status(inv.status)}",
                    "value": f"الإجمالي {inv.total_amount:,.0f} • المتبقي {inv.remaining_amount:,.0f} {inv.currency}",
                    "target_tab": f"invoice:{inv.id}",
                    "target_label": inv.invoice_number,
                })
            recs = list(
                CustomerReceipt.objects.for_company(company)
                .filter(customer_name__iexact=contact.name)
                .order_by("-receipt_date", "-created_at")[:4]
            )
            for r in recs:
                breakdown.append({
                    "label": f"سند قبض {r.receipt_number} ({r.receipt_date})",
                    "value": f"{r.amount:,.0f} {r.currency}",
                    "target_tab": "sales.receipts",
                    "target_label": r.receipt_number,
                })
        else:
            pinvs = list(
                PurchaseInvoice.objects.for_company(company)
                .filter(supplier_name__iexact=contact.name)
                .exclude(status=PurchaseInvoice.Status.CANCELLED)
                .order_by("-invoice_date")[:5]
            )
            for inv in pinvs:
                breakdown.append({
                    "label": f"فاتورة شراء {inv.invoice_number} ({inv.invoice_date}) — {_ar_status(inv.status)}",
                    "value": f"الإجمالي {inv.total_amount:,.0f} • المتبقي {inv.remaining_amount:,.0f} {inv.currency}",
                    "target_tab": f"pinvoice:{inv.id}",
                    "target_label": inv.invoice_number,
                })
            pays = list(
                SupplierPayment.objects.for_company(company)
                .filter(supplier_name__iexact=contact.name)
                .order_by("-payment_date", "-created_at")[:4]
            )
            for p in pays:
                breakdown.append({
                    "label": f"سند دفع {p.payment_number} ({p.payment_date})",
                    "value": f"{p.amount:,.0f} {p.currency}",
                    "target_tab": "purchases.payments",
                    "target_label": p.payment_number,
                })

        inline_alerts = []
        if is_overdue:
            inline_alerts.append({
                "severity": "CRITICAL",
                "text": f"تنبيه: لدى «{contact.name}» دين متأخر منذ {days_overdue} يوماً.",
                "target_tab": f"contact:{contact.id}",
                "target_label": contact.name,
            })

        wa_phone = _clean_phone_wa(contact.phone)
        actions = [
            {"label": "فتح كشف الحساب والبطاقة", "target_tab": f"contact:{contact.id}", "target_label": contact.name},
        ]
        if wa_phone:
            actions.append({
                "label": "مشاركة عبر واتساب",
                "external_url": f"https://wa.me/{wa_phone}?text=السلام%20عليكم%20{contact.name}%20—%20الرصيد%20المتبقي%20{_fmt_iqd(bal_iqd)}",
            })

        credit_lim = getattr(contact, "credit_limit_iqd", None) or ZERO
        metrics = [
            {"label": "الرصيد المتبقي (د.ع)", "value": f"{bal_iqd:,.0f} IQD"},
            {"label": "الهاتف", "value": contact.phone or "—"},
            {"label": "العنوان", "value": contact.address or "—"},
        ]
        if is_cust and credit_lim > ZERO:
            metrics.append({"label": "حد الائتمان", "value": f"{credit_lim:,.0f} IQD"})

        return {
            "answer": (
                f"{lead_prefix}بيانات {role_ar} «{contact.name}»: الرصيد المتبقي الحالي {_fmt_iqd(bal_iqd)}"
                + (f" (متأخر {days_overdue} يوماً)" if is_overdue else "")
                + f"، الهاتف: {contact.phone or 'غير مسجل'}."
            ),
            "source": f"بطاقة {role_ar} وكشف الحساب",
            "period_label": period_label,
            "report_tab": f"contact:{contact.id}",
            "report_label": contact.name,
            "metrics": metrics,
            "breakdown": breakdown,
            "inline_alerts": inline_alerts,
            "entity_card": {
                "kind": contact.contact_type,
                "title": f"{role_ar}: {contact.name}",
                "subtitle": f"الهاتف: {contact.phone or '—'} • العنوان: {contact.address or '—'}",
                "actions": actions,
            },
            "follow_ups": ["قارنه بالشهر الماضي", "كم إجمالي ذمم العملاء والموردين؟", "ما هي الديون المتأخرة؟"],
            "next_context": {
                **ctx,
                "last_topic": "contact",
                "last_entity_type": contact.contact_type,
                "last_entity_id": str(contact.id),
                "last_entity_name": contact.name,
            },
        }

    @staticmethod
    def _build_product_card_response(
        *, company: Company, membership: CompanyMembership, product: Product, period_label: str, ctx: dict,
    ) -> dict:
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        p_row = next((x for x in inv["products"] if x["id"] == str(product.id)), None)
        qty = Decimal(str(p_row["total_quantity"])) if p_row else ZERO
        val = Decimal(str(p_row["total_value_iqd"])) if p_row else ZERO
        reorder = Decimal(str(p_row.get("reorder_level") or "0")) if p_row else ZERO

        breakdown = []
        if p_row:
            for ws in p_row.get("warehouse_stocks", []):
                breakdown.append({
                    "label": f"مخزن: {ws.get('warehouse_name', '—')}",
                    "value": f"{_fmt_num(ws.get('quantity', 0))} وحدة",
                    "target_tab": "inventory.products",
                    "target_label": product.name,
                })

        inline_alerts = []
        if qty <= ZERO or (reorder > ZERO and qty <= reorder):
            inline_alerts.append({
                "severity": "WARNING",
                "text": f"تنبيه مخزون: رصيد «{product.name}» ({qty:,.0f}) عند أو دون حد إعادة الطلب ({reorder:,.0f}).",
                "target_tab": "ai.purchase_suggestions",
                "target_label": "اقتراحات الشراء",
            })

        return {
            "answer": (
                f"المنتج «{product.name}» (كود: {product.code}): الرصيد المتوفر {_fmt_num(qty)} وحدة "
                f"بقيمة {_fmt_iqd(val)}، سعر البيع المفرد {_fmt_iqd(product.retail_price_iqd)}، "
                f"وحد إعادة الطلب {_fmt_num(reorder)}."
            ),
            "source": "بطاقة المنتج وأرصدة المخازن",
            "period_label": period_label,
            "report_tab": "inventory.products",
            "report_label": "المنتجات والمخزون",
            "metrics": [
                {"label": "الرصيد الكلي", "value": _fmt_num(qty)},
                {"label": "قيمة المخزون", "value": f"{val:,.0f} IQD"},
                {"label": "سعر البيع", "value": f"{(product.retail_price_iqd or ZERO):,.0f} IQD"},
                {"label": "حد إعادة الطلب", "value": _fmt_num(reorder)},
            ],
            "breakdown": breakdown,
            "inline_alerts": inline_alerts,
            "entity_card": {
                "kind": "PRODUCT",
                "title": f"{product.name} ({product.code})",
                "subtitle": f"الباركود: {product.barcode or '—'} • متوسط التكلفة: {_fmt_iqd(p_row.get('average_cost_iqd') if p_row else 0)}",
                "image_url": p_row.get("image_url") if p_row else None,
                "actions": [{"label": "فتح شاشة المنتجات", "target_tab": "inventory.products", "target_label": product.name}],
            },
            "follow_ups": ["كم قيمة المخزون والأصناف المنخفضة؟", "أفضل المنتجات وأكبر العملاء"],
            "next_context": {
                **ctx,
                "last_topic": "product",
                "last_entity_type": "PRODUCT",
                "last_entity_id": str(product.id),
                "last_entity_name": product.name,
            },
        }

    @staticmethod
    def _build_cashbank_card_response(
        *, company: Company, membership: CompanyMembership, account: CashBankAccount, period_label: str, ctx: dict,
    ) -> dict:
        cb = ReportsService.cash_banks_report(company=company, membership=membership)
        acc_row = next((x for x in cb.get("accounts", []) if str(x["id"]) == str(account.id)), None)
        bal = Decimal(str(acc_row["current_balance"])) if acc_row else ZERO
        tab = "cash_banks.safes" if account.kind == CashBankAccount.AccountKind.CASHBOX else "cash_banks.banks"
        recent = list(
            TreasuryVoucher.objects.for_company(company)
            .filter(
                Q(cash_account=account) | Q(destination_cash_account=account),
                status=TreasuryVoucher.Status.POSTED,
            )
            .order_by("-voucher_date", "-created_at")[:5]
        )
        breakdown = [
            {
                "label": f"{v.voucher_number} ({_ar_voucher_type(v.voucher_type)}) — {v.voucher_date}",
                "value": f"{v.amount:,.0f} {v.currency}",
                "target_tab": tab,
                "target_label": account.name,
            }
            for v in recent
        ]
        return {
            "answer": f"رصيد «{account.name}» الحالي هو {bal:,.0f} {account.currency}.",
            "source": "تقرير الصناديق والبنوك",
            "period_label": period_label,
            "report_tab": tab,
            "report_label": account.name,
            "metrics": [{"label": "الرصيد الحالي", "value": f"{bal:,.0f} {account.currency}"}],
            "breakdown": breakdown,
            "inline_alerts": [],
            "entity_card": {
                "kind": "CASHBANK",
                "title": account.name,
                "subtitle": f"العملة: {account.currency}",
                "actions": [{"label": "فتح كشف الصندوق / البنك", "target_tab": tab, "target_label": account.name}],
            },
            "follow_ups": ["كم رصيد الصناديق والبنوك الآن؟", "كم إجمالي المصروفات؟"],
            "next_context": ctx,
        }

    @staticmethod
    def _build_branch_card_response(
        *, company: Company, membership: CompanyMembership, branch: Branch, eff_from: date | None, eff_to: date | None, period_label: str, ctx: dict,
    ) -> dict:
        qs = SalesInvoice.objects.for_company(company).filter(branch=branch).exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
        if eff_from:
            qs = qs.filter(invoice_date__gte=eff_from)
        if eff_to:
            qs = qs.filter(invoice_date__lte=eff_to)
        agg = qs.aggregate(tot=Sum("total_amount"), rem=Sum("remaining_amount"), cnt=Count("id"))
        return {
            "answer": f"ملخص فرع «{branch.name}» ({period_label}): {agg['cnt'] or 0} فاتورة مبيعات بإجمالي {_fmt_iqd(agg['tot'])} ومتبقي {_fmt_iqd(agg['rem'])}.",
            "source": f"تقرير فرع {branch.name}",
            "period_label": period_label,
            "report_tab": "reports.sales",
            "report_label": "تقرير المبيعات",
            "metrics": [
                {"label": "فواتير المبيعات", "value": str(agg["cnt"] or 0)},
                {"label": "إجمالي المبيعات", "value": f"{(agg['tot'] or ZERO):,.0f} IQD"},
                {"label": "المتبقي", "value": f"{(agg['rem'] or ZERO):,.0f} IQD"},
            ],
            "breakdown": [],
            "inline_alerts": [],
            "entity_card": {
                "kind": "BRANCH",
                "title": f"فرع: {branch.name}",
                "subtitle": branch.address or "",
                "actions": [{"label": "فتح فواتير المبيعات", "target_tab": "sales.invoices", "target_label": branch.name}],
            },
            "follow_ups": ["قارن الفروع", "كم قيمة المخزون؟"],
            "next_context": ctx,
        }

    @staticmethod
    def _build_warehouse_card_response(
        *, company: Company, membership: CompanyMembership, warehouse: Warehouse, period_label: str, ctx: dict,
    ) -> dict:
        inv = ProductService.list_products_with_stock(company=company, membership=membership)
        items_in_wh = []
        tot_qty = ZERO
        for p in inv["products"]:
            for ws in p.get("warehouse_stocks", []):
                if str(ws.get("warehouse_id")) == str(warehouse.id):
                    q = Decimal(str(ws.get("quantity") or "0"))
                    if q != ZERO:
                        tot_qty += q
                        items_in_wh.append({"label": p["name"], "value": f"{q:,.0f} وحدة", "target_tab": "inventory.warehouses", "target_label": warehouse.name})
        return {
            "answer": f"مخزن «{warehouse.name}» يحتوي حالياً على {len(items_in_wh)} صنف بإجمالي كمية {_fmt_num(tot_qty)} وحدة.",
            "source": f"جرد مخزن {warehouse.name}",
            "period_label": period_label,
            "report_tab": "inventory.warehouses",
            "report_label": "المخازن",
            "metrics": [{"label": "عدد الأصناف", "value": str(len(items_in_wh))}, {"label": "إجمالي الكمية", "value": _fmt_num(tot_qty)}],
            "breakdown": items_in_wh[:8],
            "inline_alerts": [],
            "entity_card": {"kind": "WAREHOUSE", "title": warehouse.name, "subtitle": "", "actions": [{"label": "فتح المخازن", "target_tab": "inventory.warehouses", "target_label": warehouse.name}]},
            "follow_ups": ["كم قيمة المخزون والأصناف المنخفضة؟"],
            "next_context": ctx,
        }

    @staticmethod
    def _build_account_card_response(
        *, company: Company, membership: CompanyMembership, account: Account, period_label: str, ctx: dict,
    ) -> dict:
        lines = JournalLine.objects.filter(
            journal_entry__company=company,
            journal_entry__status=JournalEntry.Status.POSTED,
            account=account,
        ).select_related("journal_entry").order_by("-journal_entry__entry_date")
        agg = lines.aggregate(dr=Sum("debit_iqd"), cr=Sum("credit_iqd"))
        dr = agg["dr"] or ZERO
        cr = agg["cr"] or ZERO
        bal = dr - cr
        breakdown = [
            {"label": f"{l.journal_entry.entry_number} ({l.journal_entry.entry_date})", "value": f"مدين {l.debit_iqd:,.0f} / دائن {l.credit_iqd:,.0f}", "target_tab": f"entry:{l.journal_entry_id}", "target_label": l.journal_entry.entry_number}
            for l in lines[:6]
        ]
        return {
            "answer": f"الحساب المحاسبي {account.code} — «{account.name}»: إجمالي المدين {_fmt_iqd(dr)}، إجمالي الدائن {_fmt_iqd(cr)}، والرصيد الصافي {_fmt_iqd(bal)}.",
            "source": f"دليل الحسابات — {account.code}",
            "period_label": period_label,
            "report_tab": "accounts.chart",
            "report_label": "دليل الحسابات",
            "metrics": [{"label": "المدين", "value": f"{dr:,.0f} IQD"}, {"label": "الدائن", "value": f"{cr:,.0f} IQD"}, {"label": "الصافي", "value": f"{bal:,.0f} IQD"}],
            "breakdown": breakdown,
            "inline_alerts": [],
            "entity_card": {"kind": "ACCOUNT", "title": f"{account.code} — {account.name}", "subtitle": account.get_account_type_display(), "actions": [{"label": "فتح دليل الحسابات", "target_tab": "accounts.chart", "target_label": "دليل الحسابات"}]},
            "follow_ups": ["ميزان المراجعة"],
            "next_context": ctx,
        }

    @staticmethod
    def _build_user_card_response(*, company: Company, member: CompanyMembership, ctx: dict) -> dict:
        last_log = AuditLog.objects.for_company(company).filter(actor=member.user).order_by("-created_at").first()
        role_name = member.custom_role.name_ar if member.custom_role else member.get_role_display()
        return {
            "answer": f"المستخدم «{member.user.full_name}» ({member.user.email}): الدور «{role_name}»، نطاق الفروع: {member.get_branch_scope_display()}، وآخر نشاط مسجل: {last_log.created_at.strftime('%Y-%m-%d %H:%M') if last_log else 'لا يوجد'}.",
            "source": "إدارة المستخدمين وسجل التدقيق",
            "period_label": "الحالة الحالية",
            "report_tab": "settings.users",
            "report_label": "المستخدمون",
            "metrics": [{"label": "الدور", "value": role_name}, {"label": "الحالة", "value": "نشط" if member.is_active else "معطّل"}],
            "breakdown": [],
            "inline_alerts": [],
            "entity_card": {"kind": "USER", "title": member.user.full_name, "subtitle": member.user.email, "actions": [{"label": "فتح إدارة المستخدمين", "target_tab": "settings.users", "target_label": "المستخدمون"}]},
            "follow_ups": ["كم إجمالي المبيعات؟"],
            "next_context": ctx,
        }

    @staticmethod
    def _build_role_card_response(*, role: CompanyRole, ctx: dict) -> dict:
        perms = role.permissions if isinstance(role.permissions, list) else []
        return {
            "answer": f"الدور الوظيفي «{role.name_ar or role.name_en}» يحتوي على {len(perms)} صلاحية مفعّلة في النظام.",
            "source": "الأدوار والصلاحيات",
            "period_label": "الحالة الحالية",
            "report_tab": "settings.roles",
            "report_label": "الأدوار والصلاحيات",
            "metrics": [{"label": "عدد الصلاحيات", "value": str(len(perms))}],
            "breakdown": [],
            "inline_alerts": [],
            "entity_card": {"kind": "ROLE", "title": role.name_ar or role.name_en, "subtitle": f"{len(perms)} صلاحية", "actions": [{"label": "فتح الأدوار والصلاحيات", "target_tab": "settings.roles", "target_label": "الأدوار والصلاحيات"}]},
            "follow_ups": ["كم إجمالي المبيعات؟"],
            "next_context": ctx,
        }

    # ------------------------------------------------------------------
    # Audit & Standard Response Packaging
    # ------------------------------------------------------------------
    @staticmethod
    def _finalize(*, company: Company, actor, active_branch, request, question: str, result: dict) -> dict:
        AuditService.log(
            action=AuditLog.Action.AI_QUERY,
            actor=actor,
            company=company,
            branch=active_branch,
            target_type="AIReportAssistant",
            metadata={"question": question[:200], "report_tab": result.get("report_tab", "")},
            request=request,
        )
        return {
            "question": question,
            "answer": result["answer"],
            "source": result.get("source", ""),
            "period_label": result.get("period_label", ""),
            "report_tab": result.get("report_tab", ""),
            "report_label": result.get("report_label", ""),
            "metrics": result.get("metrics", []),
            "breakdown": result.get("breakdown", []),
            "inline_alerts": result.get("inline_alerts", []),
            "entity_card": result.get("entity_card"),
            "follow_ups": result.get("follow_ups", []),
            "next_context": result.get("next_context", {}),
            "generated_at": timezone.now().isoformat(),
        }
