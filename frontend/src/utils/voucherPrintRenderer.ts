import { amountToArabicWords } from './arabicAmountWords';
import {
  buildLtrPhoneSpan,
  escapeHtmlText,
  formatLtrIso,
  renderExternalTemplate,
  type TemplatePlaceholderDef,
} from './externalPrintTemplates';
import {
  AUTO_PRINT_SCRIPT,
  PRINT_GOOGLE_FONTS_LINK,
  resolveSafeInternalMarginMm,
} from './printPageShell';
import {
  type CompanyPrintProfile,
  fontSizePx,
  getStoredCompanyProfile,
  getStoredPrintSettings,
  resolveFontFamilyCss,
} from './printRenderer';
import {
  DEFAULT_VOUCHER_PRINT_SETTINGS,
  mergeVoucherPrintSettings,
  VOUCHER_DESIGN_KEYS,
  type VoucherDesignKey,
  type VoucherDesignPreset,
  type VoucherPrintConfig,
  type VoucherPrintSettingsMap,
} from './voucherPrintTypes';

export {
  DEFAULT_VOUCHER_PRINT_SETTINGS,
  mergeVoucherPrintSettings,
  VOUCHER_DESIGN_KEYS,
  type VoucherDesignKey,
  type VoucherDesignPreset,
  type VoucherPrintConfig,
  type VoucherPrintSettingsMap,
};

export interface PrintableVoucherData {
  voucher_number: string;
  voucher_date: string;
  branch_name?: string;
  party_name?: string;
  invoice_number?: string;
  payment_method?: string;
  cashbox_name?: string;
  transfer_reference?: string;
  voucher_type?: string;
  exchange_party?: string;
  from_cashbox?: string;
  to_cashbox?: string;
  from_currency?: string;
  to_currency?: string;
  received_amount?: string;
  exchange_rate?: string;
  exchange_difference?: string;
  transfer_method?: string;
  amount: string;
  currency: string;
  amount_in_words?: string;
  description?: string;
  footer_note?: string;
}

/**
 * All 27 documented voucher template variables — displayed in the Voucher Designs tab
 * and replaced cleanly in Live Preview, Real Print, and PDF.
 */
export const VOUCHER_TEMPLATE_VARS: TemplatePlaceholderDef[] = [
  { token: '{{company_name}}', ar: 'اسم الشركة', en: 'Company Name', ckb: 'ناوی کۆمپانیا' },
  { token: '{{company_logo}}', ar: 'شعار الشركة', en: 'Company Logo', ckb: 'لۆگۆی کۆمپانیا' },
  { token: '{{company_phone}}', ar: 'هاتف الشركة', en: 'Company Phone', ckb: 'مۆبایلی کۆمپانیا' },
  { token: '{{company_address}}', ar: 'عنوان الشركة', en: 'Company Address', ckb: 'ناونیشانی کۆمپانیا' },
  { token: '{{voucher_number}}', ar: 'رقم السند', en: 'Voucher Number', ckb: 'ژمارەی سەنەد' },
  { token: '{{voucher_date}}', ar: 'تاريخ السند', en: 'Voucher Date', ckb: 'بەرواری سەنەد' },
  { token: '{{branch_name}}', ar: 'اسم الفرع', en: 'Branch Name', ckb: 'ناوی لق' },
  { token: '{{party_name}}', ar: 'اسم الطرف', en: 'Party Name', ckb: 'ناوی لایەن' },
  { token: '{{invoice_number}}', ar: 'رقم الفاتورة المرتبطة', en: 'Linked Invoice No.', ckb: 'ژمارەی پسوولە' },
  { token: '{{payment_method}}', ar: 'طريقة الدفع', en: 'Payment Method', ckb: 'شێوازی پارەدان' },
  { token: '{{cashbox_name}}', ar: 'الصندوق أو البنك', en: 'Cashbox / Bank', ckb: 'سندوق یان بانک' },
  { token: '{{transfer_reference}}', ar: 'مرجع التحويل', en: 'Transfer Reference', ckb: 'سەرچاوەی گواستنەوە' },
  { token: '{{voucher_type}}', ar: 'نوع السند', en: 'Voucher Type', ckb: 'جۆری سەنەد' },
  { token: '{{exchange_party}}', ar: 'جهة التصريف', en: 'Exchange Party', ckb: 'لایەنی گۆڕینەوە' },
  { token: '{{from_cashbox}}', ar: 'من صندوق / بنك', en: 'From Cashbox / Bank', ckb: 'لە سندوق / بانک' },
  { token: '{{to_cashbox}}', ar: 'إلى صندوق / بنك', en: 'To Cashbox / Bank', ckb: 'بۆ سندوق / بانک' },
  { token: '{{from_currency}}', ar: 'العملة المحوّل منها', en: 'From Currency', ckb: 'دراوی سەرچاوە' },
  { token: '{{to_currency}}', ar: 'العملة المحوّل إليها', en: 'To Currency', ckb: 'دراوی وەرگیراو' },
  { token: '{{received_amount}}', ar: 'المبلغ المستلم', en: 'Received Amount', ckb: 'بڕی وەرگیراو' },
  { token: '{{exchange_rate}}', ar: 'سعر الصرف', en: 'Exchange Rate', ckb: 'نرخی گۆڕینەوە' },
  { token: '{{exchange_difference}}', ar: 'فرق الصرف', en: 'Exchange Difference', ckb: 'جیاوازی گۆڕینەوە' },
  { token: '{{transfer_method}}', ar: 'طريقة التحويل', en: 'Transfer Method', ckb: 'شێوازی گواستنەوە' },
  { token: '{{amount}}', ar: 'المبلغ رقماً', en: 'Amount (Numeric)', ckb: 'بڕ بە ژمارە' },
  { token: '{{currency}}', ar: 'العملة', en: 'Currency', ckb: 'دراو' },
  { token: '{{amount_in_words}}', ar: 'المبلغ كتابةً', en: 'Amount in Words', ckb: 'بڕ بە نووسین' },
  { token: '{{description}}', ar: 'البيان', en: 'Description', ckb: 'ڕوونکردنەوە' },
  { token: '{{footer_note}}', ar: 'الملاحظة السفلية', en: 'Footer Note', ckb: 'تێبینی خوارەوە' },
];

const DEFAULT_TITLES: Record<VoucherDesignKey, string> = {
  discount_allowance: 'سند خصم وسماح',
  receipt: 'سند قبض',
  payment: 'سند صرف',
  currency_exchange: 'سند تصريف عملة',
  cash_transfer: 'سند تحويل صناديق',
};

const DEFAULT_EN_SUBTITLES: Record<VoucherDesignKey, string> = {
  discount_allowance: 'DISCOUNT & ALLOWANCE',
  receipt: 'RECEIPT VOUCHER',
  payment: 'PAYMENT VOUCHER',
  currency_exchange: 'CURRENCY EXCHANGE',
  cash_transfer: 'FUND TRANSFER VOUCHER',
};

function formatDateWithSlashes(raw: string): string {
  const m = (raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]} / ${m[2]} / ${m[1]}`;
  return (raw || '').trim() || '/   /';
}

function stripTrailingFaqat(words: string): string {
  return (words || '')
    .trim()
    .replace(/\s*فقط(?:\s+لا\s+غير)?\s*$/u, '')
    .trim();
}

function formatCurrencyFullAr(currency: string): string {
  const clean = (currency || 'IQD').trim().toUpperCase();
  if (clean === 'IQD') return 'دينار عراقي';
  if (clean === 'USD') return 'دولار أمريكي';
  return currency;
}

function buildMonoVoucherLogoSvg(): string {
  return `<svg width="50" height="50" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M32 6L54 19V45L32 58L10 45V19L32 6Z" stroke="#000000" stroke-width="3.6"/>
    <path d="M22 42V22H28V36H42V42H22Z" fill="#000000"/>
    <path d="M36 22H44V30H36V22Z" fill="#000000"/>
  </svg>`;
}

function formatCurrencyShort(currency: string): string {
  const clean = (currency || 'IQD').trim().toUpperCase();
  if (clean === 'IQD') return 'د.ع';
  if (clean === 'USD') return '$';
  return currency;
}

function formatNumericWithCommas(raw: string | number | null | undefined): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const cleaned = s.replace(/,/g, '');
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return s;
  const hasDecimals = Math.abs(n - Math.trunc(n)) > 1e-6;
  return n.toLocaleString('en-US', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

function resolveAbsoluteLogoUrl(rawSrc: string | null | undefined): string | null {
  if (!rawSrc) return null;
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (/^(data:|blob:|https?:\/\/)/i.test(trimmed)) return trimmed;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
  }
  return trimmed;
}

function buildGoldVoucherLogoHtml(company: CompanyPrintProfile, goldColor: string, textColor: string): string {
  const src = resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url);
  if (src) {
    return `<img data-ledar-logo="1" src="${escapeHtmlText(src)}" alt="${escapeHtmlText(
      company.name
    )}" style="height:44px;max-height:44px;max-width:140px;width:auto;object-fit:contain;display:block;flex-shrink:0" />`;
  }
  return `<div data-ledar-logo="1" style="display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:6px;border:1.25px solid ${goldColor};background:#ffffff;color:${textColor};font-weight:800;font-size:13px;letter-spacing:0.4px;white-space:nowrap;flex-shrink:0"><span>LEDAR</span><span style="color:${goldColor}">|</span><span>ليدار</span></div>`;
}

function buildGoldFallbackLogoUri(goldColor: string, textColor: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="44" viewBox="0 0 140 44"><rect x="1" y="1" width="138" height="42" rx="6" fill="#ffffff" stroke="${goldColor}" stroke-width="1.5"/><text x="70" y="27" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="15" fill="${textColor}">LEDAR <tspan fill="${goldColor}">|</tspan> ليدار</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Sample data for live preview inside the «تصاميم السندات» tab.
 */
export function buildSampleVoucherData(key: VoucherDesignKey): PrintableVoucherData {
  switch (key) {
    case 'discount_allowance':
      return {
        voucher_number: 'SA-2026-0001',
        voucher_date: '2026-12-27',
        branch_name: 'فرع بغداد',
        voucher_type: 'سند سماح مبيعات',
        party_name: 'أسواق الرافدين',
        invoice_number: 'INV-2026-0001',
        amount: '25,000',
        currency: 'IQD',
        description: 'سماح تجاري متفق عليه على فاتورة المبيعات',
      };
    case 'receipt':
      return {
        voucher_number: 'RV-2026-0001',
        voucher_date: '2026-12-27',
        branch_name: 'فرع بغداد',
        voucher_type: 'سند قبض',
        party_name: 'أسواق الرافدين',
        cashbox_name: 'صندوق فرع بغداد — دينار',
        payment_method: 'نقدي',
        invoice_number: 'INV-2026-0001',
        amount: '1,250,000',
        currency: 'IQD',
        description: 'دفعة من حساب فاتورة المبيعات رقم INV-2026-0001',
      };
    case 'payment':
      return {
        voucher_number: 'PV-2026-0001',
        voucher_date: '2026-12-27',
        branch_name: 'فرع بغداد',
        voucher_type: 'سند صرف',
        party_name: 'شركة دجلة للتوريدات',
        cashbox_name: 'صندوق فرع بغداد — دينار',
        payment_method: 'نقدي',
        invoice_number: 'PINV-2026-0001',
        amount: '1,000,000',
        currency: 'IQD',
        description: 'دفعة مسددة عن فاتورة المشتريات رقم PINV-2026-0001',
      };
    case 'currency_exchange':
      return {
        voucher_number: 'EX-2026-0001',
        voucher_date: '2026-12-27',
        branch_name: 'فرع بغداد',
        voucher_type: 'سند تصريف عملة',
        exchange_party: 'شركة النخيل للصرافة',
        party_name: 'شركة النخيل للصرافة',
        from_cashbox: 'صندوق فرع بغداد — دولار',
        to_cashbox: 'صندوق فرع بغداد — دينار',
        from_currency: 'USD',
        to_currency: 'IQD',
        amount: '1,000',
        currency: 'USD',
        exchange_rate: '1,310',
        received_amount: '1,310,000',
        exchange_difference: '',
        description: 'تصريف مبلغ 1,000 دولار إلى الدينار العراقي',
      };
    case 'cash_transfer':
      return {
        voucher_number: 'TR-2026-0001',
        voucher_date: '2026-12-27',
        branch_name: 'فرع بغداد',
        voucher_type: 'سند تحويل بين الصناديق والبنوك',
        from_cashbox: 'صندوق فرع بغداد — دينار',
        to_cashbox: 'المصرف التجاري العراقي — دينار',
        transfer_method: 'إيداع مصرفي مباشر',
        transfer_reference: 'REF-88412',
        amount: '2,500,000',
        currency: 'IQD',
        description: 'تغذية الحساب المصرفي من الصندوق الرئيسي',
      };
  }
}

function buildVoucherTokenValues(
  key: VoucherDesignKey,
  data: PrintableVoucherData,
  company: CompanyPrintProfile,
  cfg: VoucherPrintConfig
): { values: Record<string, string>; logoRawSrc: string } {
  const gold = cfg.accent_color || '#c99a3b';
  const ink = cfg.text_color || '#111827';
  const amountFormatted = formatNumericWithCommas(data.amount);
  const currencyDisplay = formatCurrencyShort(data.currency);
  const words =
    (data.amount_in_words || '').trim() ||
    amountToArabicWords(data.amount, data.currency);
  const logoRawSrc = cfg.show_logo
    ? resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url) ||
      buildGoldFallbackLogoUri(gold, ink)
    : '';
  const logoHtml = cfg.show_logo ? buildGoldVoucherLogoHtml(company, gold, ink) : '';
  const voucherTitle = (data.voucher_type || '').trim() || DEFAULT_TITLES[key];

  const values: Record<string, string> = {
    company_name: (company.name || 'LEDAR | ليدار').trim(),
    company_logo: logoHtml,
    company_phone: buildLtrPhoneSpan(company.phone),
    company_address: (company.address || '').trim(),
    voucher_number: formatLtrIso(data.voucher_number),
    voucher_date: formatLtrIso(data.voucher_date),
    branch_name: (data.branch_name || '').trim(),
    party_name: (data.party_name || '').trim(),
    invoice_number: formatLtrIso(data.invoice_number),
    payment_method: (data.payment_method || '').trim(),
    cashbox_name: (data.cashbox_name || '').trim(),
    transfer_reference: formatLtrIso(data.transfer_reference),
    voucher_type: voucherTitle,
    exchange_party: (data.exchange_party || data.party_name || '').trim(),
    from_cashbox: (data.from_cashbox || '').trim(),
    to_cashbox: (data.to_cashbox || '').trim(),
    from_currency: (data.from_currency || '').trim(),
    to_currency: (data.to_currency || '').trim(),
    received_amount: formatNumericWithCommas(data.received_amount),
    exchange_rate: formatNumericWithCommas(data.exchange_rate),
    exchange_difference: formatNumericWithCommas(data.exchange_difference),
    transfer_method: (data.transfer_method || '').trim(),
    amount: amountFormatted,
    currency: currencyDisplay,
    amount_in_words: words,
    description: (data.description || '').trim(),
    footer_note: (data.footer_note ?? cfg.footer_note ?? '').trim(),
  };

  return { values, logoRawSrc };
}

/**
 * SINGLE SOURCE OF TRUTH for rendering all 5 A5 Landscape Vouchers.
 * Pure white background, crisp black ink, light gray borders, ZERO black fills,
 * ZERO notes box, company name ONCE ONLY with logo, auto-arranged system data.
 * Used identically by «تصاميم السندات» live preview, PrintDocumentModal, and Real Print / PDF!
 */
export function renderVoucherDocument(
  key: VoucherDesignKey,
  data: PrintableVoucherData,
  company: CompanyPrintProfile,
  cfg: VoucherPrintConfig,
  options: { dir?: 'rtl' | 'ltr'; autoPrint?: boolean } = {}
): string {
  const dir = options.dir || 'rtl';
  const gold = cfg.accent_color || '#c99a3b';
  const ink = cfg.text_color || '#111827';
  const bg = cfg.background_color || '#ffffff';
  const marginMm = Number(cfg.margin_mm) || 8;
  const basePx = fontSizePx(cfg.font_size || 'md');
  const fontCss = resolveFontFamilyCss(cfg.font_family || 'arabic');
  const { values, logoRawSrc } = buildVoucherTokenValues(key, data, company, cfg);
  const voucherTitle = values.voucher_type || DEFAULT_TITLES[key];
  const originBase =
    typeof window !== 'undefined' && window.location?.origin
      ? `<base href="${escapeHtmlText(window.location.origin)}/" />`
      : '';

  // External Imported HTML Template — ALL customizer controls (colors, margins, logo, font, footer) apply!
  if (cfg.external_template_enabled && cfg.external_template_html?.trim()) {
    const rendered = renderExternalTemplate(
      cfg.external_template_html,
      values,
      ['company_logo', 'company_phone'],
      logoRawSrc
    );
    const hasFooterToken = /\{\{\s*footer_note\s*\}\}/i.test(cfg.external_template_html);
    const extraFooter =
      !hasFooterToken && values.footer_note
        ? `<div style="margin-top:8px;padding-top:5px;border-top:1px solid ${gold};text-align:center;font-size:${basePx - 2}px;color:${ink};opacity:0.85">${escapeHtmlText(
            values.footer_note
          )}</div>`
        : '';

    const safeExtMm = resolveSafeInternalMarginMm(marginMm, 7, 5, 11);
    return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
${originBase}
<title>${escapeHtmlText(voucherTitle)} — ${escapeHtmlText(data.voucher_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: A5 landscape; margin: 0 !important; }
  :root { --ledar-gold: ${gold}; --ledar-accent: ${gold}; --ledar-text: ${ink}; --ledar-bg: ${bg}; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: ${bg} !important;
    color: ${ink} !important;
    font-family: ${fontCss} !important;
    font-size: ${basePx}px !important;
    font-variant-numeric: tabular-nums;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .ledar-ext-voucher-wrap {
    width: 100%;
    min-height: 136mm;
    padding: ${safeExtMm}mm ${safeExtMm + 1}mm;
    background: ${bg};
  }
  @media print {
    html, body {
      width: 210mm !important;
      height: 148mm !important;
      overflow: hidden !important;
    }
    .ledar-ext-voucher-wrap {
      width: 210mm !important;
      height: 148mm !important;
      min-height: 0 !important;
      padding: ${safeExtMm}mm ${safeExtMm + 1}mm !important;
    }
  }
  img[data-ledar-logo="1"] {
    max-height: 44px !important;
    max-width: 145px !important;
    width: auto !important;
    height: auto !important;
    object-fit: contain !important;
    display: block !important;
  }
  ${!cfg.show_logo ? '.company-logo, .logo, [data-ledar-logo] { display: none !important; }' : ''}
</style>
</head>
<body>
  <div class="ledar-ext-voucher-wrap">
    ${rendered}
    ${extraFooter}
  </div>
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
  }

  // Unified Monochrome A5 Landscape Voucher Design (White, Crisp Black Ink, Light Borders, ZERO Black Fills, ZERO Notes)
  const rawLogoSrc = cfg.show_logo ? resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url) : null;
  const monoLogoHtml = rawLogoSrc
    ? `<img data-ledar-logo="1" src="${escapeHtmlText(rawLogoSrc)}" alt="" style="height:48px;max-height:48px;max-width:64px;object-fit:contain;filter:grayscale(100%) contrast(1.2);display:block;flex-shrink:0;" />`
    : cfg.show_logo
    ? buildMonoVoucherLogoSvg()
    : '';

  const enSub = DEFAULT_EN_SUBTITLES[key];
  const curUpper = (data.currency || 'IQD').trim().toUpperCase();
  const fromCurUpper = (data.from_currency || '').trim().toUpperCase();
  const toCurUpper = (data.to_currency || '').trim().toUpperCase();
  const isIqdChecked =
    key === 'currency_exchange'
      ? fromCurUpper === 'IQD' || toCurUpper === 'IQD' || curUpper === 'IQD'
      : curUpper === 'IQD';
  const isUsdChecked =
    key === 'currency_exchange'
      ? fromCurUpper === 'USD' || toCurUpper === 'USD' || curUpper === 'USD'
      : curUpper === 'USD';

  // Arrange system fields cleanly per voucher type matching the reference structure
  let partyLabel = 'قبضنا من السيد / السيدة :';
  let partyValue = values.party_name;
  let entityLabel = 'الجهة :';
  let entityValue = data.invoice_number
    ? `${data.branch_name ? `${data.branch_name} — ` : ''}${data.invoice_number}`
    : values.branch_name;

  let cashboxLabel = 'الصندوق :';
  let cashboxValue = [values.cashbox_name, values.payment_method ? `(${values.payment_method})` : '']
    .filter(Boolean)
    .join(' ');
  let cashboxRightLabel = '';
  let cashboxRightValue = '';

  let amountMainText = `${values.amount} ${formatCurrencyFullAr(data.currency)}`;
  let amountBoxNum = values.amount;
  let amountBoxCurr = values.currency;
  let wordsText = stripTrailingFaqat(values.amount_in_words);
  let partySplitEven = false;
  let cashboxSplitEven = false;

  if (key === 'payment') {
    partyLabel = 'صرفنا إلى السيد / السيدة :';
    partyValue = values.party_name;
    entityLabel = 'الجهة :';
    entityValue = data.invoice_number
      ? `${data.branch_name ? `${data.branch_name} — ` : ''}${data.invoice_number}`
      : values.branch_name;
  } else if (key === 'discount_allowance') {
    partyLabel = 'اسم العميل / المورد :';
    partyValue = values.party_name;
    entityLabel = 'الجهة / الفاتورة :';
    entityValue = data.invoice_number || values.branch_name;
    cashboxLabel = 'نوع السند :';
    cashboxValue = voucherTitle;
    cashboxRightLabel = 'الفرع :';
    cashboxRightValue = values.branch_name;
  } else if (key === 'currency_exchange') {
    partyLabel = 'جهة التصريف / الصراف :';
    partyValue = values.exchange_party || values.party_name;
    entityLabel = 'سعر الصرف :';
    entityValue = values.exchange_rate ? `1 دولار = ${values.exchange_rate} دينار` : values.branch_name;
    cashboxLabel = 'من صندوق :';
    cashboxValue = [values.from_cashbox, fromCurUpper ? `(${formatCurrencyFullAr(fromCurUpper)})` : '']
      .filter(Boolean)
      .join(' ');
    cashboxRightLabel = 'إلى صندوق :';
    cashboxRightValue = [values.to_cashbox, toCurUpper ? `(${formatCurrencyFullAr(toCurUpper)})` : '']
      .filter(Boolean)
      .join(' ');
    cashboxSplitEven = true;
    if (values.received_amount) {
      const toCurrShort = formatCurrencyShort(data.to_currency || 'IQD');
      amountMainText = `${values.amount} ${formatCurrencyFullAr(data.currency)}  ←  المقابل المستلم: ${values.received_amount} ${toCurrShort}`;
      amountBoxNum = values.received_amount;
      amountBoxCurr = toCurrShort;
      wordsText = stripTrailingFaqat(amountToArabicWords(data.received_amount, data.to_currency || 'IQD'));
    }
  } else if (key === 'cash_transfer') {
    partyLabel = 'من صندوق / بنك :';
    partyValue = values.from_cashbox;
    entityLabel = 'إلى صندوق / بنك :';
    entityValue = values.to_cashbox;
    partySplitEven = true;
    cashboxLabel = 'طريقة / مرجع التحويل :';
    cashboxValue = [values.transfer_method, values.transfer_reference].filter(Boolean).join(' — ');
    cashboxRightLabel = 'الجهة / الفرع :';
    cashboxRightValue = values.branch_name;
  }

  const titleFontPx =
    voucherTitle.length > 22 ? 16 : voucherTitle.length > 15 ? 19 : voucherTitle.length > 10 ? 22 : 25;
  const sig1 = (cfg.sig_1 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_1).trim();
  const sig2 = (cfg.sig_2 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_2).trim();
  const sig3 = (cfg.sig_3 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_3).trim();
  const formattedDate = formatDateWithSlashes(data.voucher_date);
  const companyCity = (company.address || '').trim();

  const isBoldPreset = cfg.preset === 'bordered_gold';
  const isMinimalPreset = cfg.preset === 'minimal_gold';
  const vAccent = (cfg.accent_color || '#222222').trim();
  const vText = (cfg.text_color || '#000000').trim();
  const vBg = (cfg.background_color || '#ffffff').trim();
  const vSafeMm = resolveSafeInternalMarginMm(cfg.margin_mm, 6.5, 4, 14);
  const vBasePx = fontSizePx(cfg.font_size || 'md');
  const vTitleScale = cfg.font_size === 'lg' ? 2 : cfg.font_size === 'sm' ? -2 : 0;
  const vFooterNote = (values.footer_note || '').trim();

  return `<!doctype html>
<html dir="${dir}" lang="ar">
<head>
<meta charset="utf-8" />
${originBase}
<title>${escapeHtmlText(voucherTitle)} — ${escapeHtmlText(data.voucher_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: A5 landscape; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: ${vBg};
    color: ${vText};
    font-family: ${fontCss};
    font-size: ${vBasePx}px;
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .v-page {
    width: 100%;
    max-width: 820px;
    margin: 0 auto;
    padding: ${Math.max(8, Math.round(vSafeMm * 1.8))}px ${Math.max(10, Math.round(vSafeMm * 2.1))}px;
    background: ${vBg};
  }
  .v-outer {
    border: ${isBoldPreset ? '2.4px' : isMinimalPreset ? '1px' : '1.3px'} solid ${vAccent};
    border-radius: 10px;
    padding: ${isMinimalPreset ? '0' : '3px'};
    background: ${vBg};
  }
  .v-inner {
    border: ${isMinimalPreset ? 'none' : `0.75px solid ${vAccent}`};
    border-radius: 7px;
    padding: 11px 15px 9px;
    min-height: 468px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 7px;
    background: ${vBg};
  }

  /* HEADER (3 COLUMNS) */
  .v-hdr {
    display: grid;
    grid-template-columns: minmax(185px, 1.15fr) minmax(205px, 1.15fr) minmax(175px, 0.9fr);
    align-items: center;
    gap: 12px;
    margin-bottom: 4px;
  }
  .v-co {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-inline-end: 10px;
    border-inline-end: 1px solid #d4d4d4;
  }
  .v-co-txt {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-width: 0;
  }
  .v-co-name {
    font-size: 18px;
    font-weight: 900;
    color: #000000;
    line-height: 1.25;
  }
  .v-co-addr {
    font-size: 10.5px;
    color: #444444;
    margin-top: 3px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .v-co-addr::before,
  .v-co-addr::after {
    content: '';
    display: inline-block;
    width: 16px;
    height: 1px;
    background: #aaaaaa;
  }

  /* CENTER TITLE PILL WITH EMBEDDED ENGLISH SUBTITLE */
  .v-title-wrap {
    display: flex;
    justify-content: center;
  }
  .v-title-pill {
    position: relative;
    border: 1.2px solid ${vAccent};
    border-radius: 13px;
    padding: 6px 20px 12px;
    text-align: center;
    background: ${vBg};
    min-width: 195px;
    max-width: 100%;
  }
  .v-title-ar {
    font-size: ${titleFontPx + vTitleScale}px;
    font-weight: 900;
    color: ${vText};
    line-height: 1.25;
    white-space: nowrap;
  }
  .v-title-en {
    position: absolute;
    bottom: -7px;
    left: 50%;
    transform: translateX(-50%);
    background: ${vBg};
    padding: 0 8px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 1.3px;
    color: ${vAccent};
    white-space: nowrap;
  }

  /* NUMBER & DATE BOX */
  .v-num-box {
    border: 1.1px solid ${vAccent};
    border-radius: 9px;
    overflow: hidden;
    background: ${vBg};
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
  }
  .v-num-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 10px;
    font-size: 12px;
  }
  .v-num-row + .v-num-row {
    border-top: 0.9px solid #999999;
  }
  .v-num-lbl {
    font-weight: 800;
    color: #000000;
    white-space: nowrap;
  }
  .v-num-val {
    flex: 1;
    text-align: center;
    font-weight: 800;
    color: #000000;
    border-bottom: 1px dotted #999999;
    padding-bottom: 1px;
    font-size: 12px;
  }

  /* ROUNDED FIELD STRIPS */
  .v-strips {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .v-strip {
    border: 0.9px solid #c5c5c5;
    border-radius: 6px;
    padding: 6px 12px;
    background: #ffffff;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 33px;
  }
  .v-strip-lbl {
    font-size: 13px;
    font-weight: 800;
    color: #000000;
    white-space: nowrap;
  }
  .v-strip-val {
    flex: 1;
    border-bottom: 1px dotted #999999;
    padding: 0 6px 2px;
    font-size: 13px;
    font-weight: 700;
    color: #000000;
    min-height: 20px;
  }
  .v-strip-split {
    display: grid;
    grid-template-columns: 1.35fr 0.85fr;
    gap: 12px;
    align-items: center;
    width: 100%;
  }
  .v-strip-split.v-split-even {
    grid-template-columns: 1fr 1fr;
  }
  .v-split-part {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .v-split-part + .v-split-part {
    border-inline-start: 1px solid #c5c5c5;
    padding-inline-start: 12px;
  }

  /* CURRENCY CHECKBOXES */
  .v-curr-opts {
    display: flex;
    align-items: center;
    gap: 28px;
    margin-inline-start: 14px;
  }
  .v-curr-opt {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
    font-weight: 700;
    color: #000000;
  }
  .v-chk {
    width: 15px;
    height: 15px;
    border: 1.1px solid #333333;
    border-radius: 2px;
    background: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 900;
    line-height: 1;
  }

  /* AMOUNT ROW WITH FRAMED "رقماً" BOX */
  .v-amt-strip {
    display: flex;
    align-items: center;
    gap: 12px;
    border: 0.9px solid #c5c5c5;
    border-radius: 6px;
    padding: 11px 12px 7px;
    background: #ffffff;
  }
  .v-amt-box {
    position: relative;
    border: 1.1px solid #555555;
    border-radius: 6px;
    background: #ffffff;
    min-width: 150px;
    padding: 6px 10px 4px;
    text-align: center;
    flex-shrink: 0;
  }
  .v-amt-box-lbl {
    position: absolute;
    top: -8px;
    left: 50%;
    transform: translateX(-50%);
    background: #ffffff;
    padding: 0 6px;
    font-size: 10.5px;
    font-weight: 800;
    color: #222222;
    white-space: nowrap;
  }
  .v-amt-box-val {
    font-size: 14px;
    font-weight: 900;
    color: #000000;
    white-space: nowrap;
  }

  /* REASON / DESCRIPTION 2-LINE STRIP */
  .v-desc-strip {
    border: 0.9px solid #c5c5c5;
    border-radius: 6px;
    padding: 7px 12px 9px;
    background: #ffffff;
    min-height: 54px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .v-desc-top {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .v-desc-line2 {
    border-bottom: 1px dotted #999999;
    min-height: 14px;
  }

  /* 3 SIGNATURES ROW */
  .v-sigs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-items: end;
    padding-top: 14px;
    margin-top: 4px;
    text-align: center;
  }
  .v-sig-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
  }
  .v-sig-col + .v-sig-col {
    border-inline-start: 1px solid #d4d4d4;
  }
  .v-sig-line {
    width: 78%;
    border-bottom: 1px dotted #777777;
    height: 14px;
  }
  .v-sig-lbl {
    font-size: 13px;
    font-weight: 800;
    color: #000000;
  }

  @media print {
    html, body {
      width: 210mm !important;
      height: 148mm !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow: hidden !important;
      background: ${vBg} !important;
    }
    .v-page {
      width: 210mm !important;
      height: 148mm !important;
      max-width: none !important;
      margin: 0 !important;
      padding: ${vSafeMm}mm ${vSafeMm + 1.5}mm !important;
      background: ${vBg} !important;
    }
    .v-outer {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
    }
    .v-inner {
      width: 100%;
      flex: 1;
      height: 100%;
      min-height: 0 !important;
      padding: 10px 14px 8px;
    }
  }
</style>
</head>
<body>
  <div class="v-page">
    <div class="v-outer">
      <div class="v-inner">
        <div>
          <!-- TOP 3-COLUMN HEADER -->
          <div class="v-hdr">
            <div class="v-co">
              ${monoLogoHtml}
              <div class="v-co-txt">
                <div class="v-co-name">${escapeHtmlText(values.company_name)}</div>
                ${companyCity ? `<div class="v-co-addr">${escapeHtmlText(companyCity)}</div>` : ''}
              </div>
            </div>

            <div class="v-title-wrap">
              <div class="v-title-pill">
                <div class="v-title-ar">${escapeHtmlText(voucherTitle)}</div>
                <div class="v-title-en" dir="ltr">${escapeHtmlText(enSub)}</div>
              </div>
            </div>

            <div class="v-num-box">
              <div class="v-num-row">
                <span class="v-num-lbl">رقم السند :</span>
                <span class="v-num-val" dir="ltr"># ${escapeHtmlText(data.voucher_number)}</span>
              </div>
              <div class="v-num-row">
                <span class="v-num-lbl">التاريخ :</span>
                <span class="v-num-val" dir="ltr">${escapeHtmlText(formattedDate)}</span>
              </div>
            </div>
          </div>

          <!-- STRUCTURED FIELD STRIPS -->
          <div class="v-strips" style="margin-top:8px;">
            <!-- 1. Currency Checkboxes -->
            <div class="v-strip">
              <span class="v-strip-lbl">العملة :</span>
              <div class="v-curr-opts">
                <span class="v-curr-opt">
                  <span class="v-chk">${isIqdChecked ? '✓' : ''}</span>
                  <span>دينار عراقي</span>
                </span>
                <span class="v-curr-opt">
                  <span class="v-chk">${isUsdChecked ? '✓' : ''}</span>
                  <span>دولار</span>
                </span>
              </div>
            </div>

            <!-- 2. Party & Entity -->
            <div class="v-strip">
              <div class="v-strip-split${partySplitEven ? ' v-split-even' : ''}">
                <div class="v-split-part">
                  <span class="v-strip-lbl">${escapeHtmlText(partyLabel)}</span>
                  <span class="v-strip-val">${escapeHtmlText(partyValue)}</span>
                </div>
                <div class="v-split-part">
                  <span class="v-strip-lbl">${escapeHtmlText(entityLabel)}</span>
                  <span class="v-strip-val" dir="auto">${escapeHtmlText(entityValue)}</span>
                </div>
              </div>
            </div>

            <!-- 3. Cashbox / Account -->
            <div class="v-strip">
              ${
                cashboxRightLabel
                  ? `<div class="v-strip-split${cashboxSplitEven ? ' v-split-even' : ''}">
                      <div class="v-split-part">
                        <span class="v-strip-lbl">${escapeHtmlText(cashboxLabel)}</span>
                        <span class="v-strip-val">${escapeHtmlText(cashboxValue)}</span>
                      </div>
                      <div class="v-split-part">
                        <span class="v-strip-lbl">${escapeHtmlText(cashboxRightLabel)}</span>
                        <span class="v-strip-val">${escapeHtmlText(cashboxRightValue)}</span>
                      </div>
                    </div>`
                  : `<span class="v-strip-lbl">${escapeHtmlText(cashboxLabel)}</span>
                     <span class="v-strip-val">${escapeHtmlText(cashboxValue)}</span>`
              }
            </div>

            <!-- 4. Amount + Framed "رقماً" Box -->
            <div class="v-amt-strip">
              <span class="v-strip-lbl">المبلغ :</span>
              <span class="v-strip-val" dir="auto">${escapeHtmlText(amountMainText)}</span>
              <div class="v-amt-box">
                <span class="v-amt-box-lbl">رقماً</span>
                <div class="v-amt-box-val"><bdi dir="ltr">${escapeHtmlText(amountBoxNum)}</bdi> <span>${escapeHtmlText(amountBoxCurr)}</span></div>
              </div>
            </div>

            <!-- 5. Amount in Words ... فقط -->
            <div class="v-strip">
              <span class="v-strip-lbl">مبلغ كتابة :</span>
              <span class="v-strip-val">${escapeHtmlText(wordsText)}</span>
              <span class="v-strip-lbl" style="margin-inline-start:6px;">فقط</span>
            </div>

            <!-- 6. Reason / Description (وذلك عن) — NO Notes box! -->
            <div class="v-desc-strip">
              <div class="v-desc-top">
                <span class="v-strip-lbl">وذلك عن :</span>
                <span class="v-strip-val">${escapeHtmlText(values.description)}</span>
              </div>
              <div class="v-desc-line2"></div>
            </div>
          </div>
        </div>

        <!-- 3 SIGNATURES ROW -->
        <div class="v-sigs">
          <div class="v-sig-col">
            <span class="v-sig-line"></span>
            <span class="v-sig-lbl">${escapeHtmlText(sig1)}</span>
          </div>
          <div class="v-sig-col">
            <span class="v-sig-line"></span>
            <span class="v-sig-lbl">${escapeHtmlText(sig2)}</span>
          </div>
          <div class="v-sig-col">
            <span class="v-sig-line"></span>
            <span class="v-sig-lbl">${escapeHtmlText(sig3)}</span>
          </div>
        </div>
        ${vFooterNote ? `<div style="text-align:center;font-size:${Math.max(10, vBasePx - 2)}px;color:${vText};opacity:0.85;border-top:0.8px solid ${vAccent};padding-top:4px;margin-top:2px;">${escapeHtmlText(vFooterNote)}</div>` : ''}
      </div>
    </div>
  </div>
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}

/**
 * Convenience helper for ALL screens across LEDAR:
 * produces identical { preview, print } HTML documents directly from the user's chosen design
 * in the «تصاميم السندات» tab and uploaded company profile.
 */
export function buildVoucherPrintDocs(
  key: VoucherDesignKey,
  data: PrintableVoucherData,
  fallbackCompanyName: string,
  dir: 'rtl' | 'ltr' = 'rtl'
): { preview: string; print: string } {
  const company = getStoredCompanyProfile(fallbackCompanyName);
  const bundle = getStoredPrintSettings();
  const cfg = bundle.vouchers?.[key] ?? DEFAULT_VOUCHER_PRINT_SETTINGS[key];
  const mergedCompany = { ...company, name: company.name || fallbackCompanyName };
  return {
    preview: renderVoucherDocument(key, data, mergedCompany, cfg, { dir, autoPrint: false }),
    print: renderVoucherDocument(key, data, mergedCompany, cfg, { dir, autoPrint: true }),
  };
}

/**
 * Generates and downloads a clean A5 landscape starter HTML template for any of the 5 vouchers.
 */
export function downloadSampleVoucherTemplate(key: VoucherDesignKey): void {
  const extraRows =
    key === 'currency_exchange'
      ? `<div><strong>جهة التصريف:</strong> {{exchange_party}}</div>
    <div><strong>سعر الصرف:</strong> <span dir="ltr">{{exchange_rate}}</span></div>
    <div><strong>من:</strong> {{from_cashbox}} ({{from_currency}})</div>
    <div><strong>إلى:</strong> {{to_cashbox}} ({{to_currency}})</div>
    <div><strong>المبلغ المستلم:</strong> <span dir="ltr">{{received_amount}} {{to_currency}}</span></div>`
      : key === 'cash_transfer'
      ? `<div><strong>من صندوق / بنك:</strong> {{from_cashbox}}</div>
    <div><strong>إلى صندوق / بنك:</strong> {{to_cashbox}}</div>
    <div><strong>طريقة التحويل:</strong> {{transfer_method}}</div>
    <div><strong>مرجع التحويل:</strong> <span dir="ltr">{{transfer_reference}}</span></div>`
      : key === 'discount_allowance'
      ? `<div><strong>الطرف:</strong> {{party_name}}</div>
    <div><strong>نوع السند:</strong> {{voucher_type}}</div>
    <div><strong>الفاتورة المرتبطة:</strong> <span dir="ltr">{{invoice_number}}</span></div>
    <div><strong>الفرع:</strong> {{branch_name}}</div>`
      : `<div><strong>الطرف:</strong> {{party_name}}</div>
    <div><strong>الصندوق / البنك:</strong> {{cashbox_name}}</div>
    <div><strong>طريقة الدفع:</strong> {{payment_method}}</div>
    <div><strong>الفاتورة المرتبطة:</strong> <span dir="ltr">{{invoice_number}}</span></div>`;

  const html = `<!doctype html>
<style>
  .ledar-a5-v { background: #ffffff; color: #000000; border: 1.3px solid #222222; border-radius: 10px; padding: 14px 18px; font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; }
  .ledar-a5-hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #c5c5c5; padding-bottom: 8px; margin-bottom: 10px; }
  .ledar-a5-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; margin-bottom: 10px; }
  .ledar-a5-grid > div { border: 0.9px solid #c5c5c5; border-radius: 6px; padding: 6px 10px; }
  .ledar-a5-amt { border: 1px solid #555555; border-radius: 6px; padding: 9px 14px; display: flex; justify-content: space-between; gap: 12px; align-items: center; margin: 10px 0; }
  .ledar-a5-sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; text-align: center; margin-top: 20px; }
  .ledar-a5-sigs span { display: block; border-bottom: 1px dotted #777777; margin-bottom: 6px; height: 18px; }
</style>
<div class="ledar-a5-v">
  <div class="ledar-a5-hdr">
    <div style="display:flex;align-items:center;gap:10px">
      <div>{{company_logo}}</div>
      <div>
        <div style="font-size:17px;font-weight:900">{{company_name}}</div>
        <div style="font-size:11px;color:#444444">{{company_address}}</div>
      </div>
    </div>
    <div style="border:1.1px solid #333333;border-radius:12px;padding:4px 18px;font-size:18px;font-weight:900">{{voucher_type}}</div>
    <div style="border:1px solid #333333;border-radius:8px;padding:5px 10px;font-size:12px">
      <div><strong>رقم السند:</strong> <span dir="ltr"># {{voucher_number}}</span></div>
      <div><strong>التاريخ:</strong> <span dir="ltr">{{voucher_date}}</span></div>
    </div>
  </div>
  <div class="ledar-a5-grid">
    ${extraRows}
  </div>
  <div class="ledar-a5-amt">
    <strong style="font-size:16px" dir="ltr">{{amount}} {{currency}}</strong>
    <span><strong>مبلغ كتابة:</strong> {{amount_in_words}}</span>
  </div>
  <div style="border:0.9px solid #c5c5c5;border-radius:6px;padding:7px 10px"><strong>وذلك عن:</strong> {{description}}</div>
  <div class="ledar-a5-sigs">
    <div><span></span><strong>توقيع المستلم</strong></div>
    <div><span></span><strong>توقيع أمين الصندوق</strong></div>
    <div><span></span><strong>توقيع المحاسب</strong></div>
  </div>
</div>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ledar-voucher-${key}-a5-sample.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
