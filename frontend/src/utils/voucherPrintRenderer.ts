import { amountToArabicWords } from './arabicAmountWords';
import {
  buildLtrPhoneSpan,
  escapeHtmlText,
  formatLtrIso,
  renderExternalTemplate,
  type TemplatePlaceholderDef,
} from './externalPrintTemplates';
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
  cash_transfer: 'سند تحويل بين الصناديق والبنوك',
};

function formatCurrencyShort(currency: string): string {
  const clean = (currency || 'IQD').trim().toUpperCase();
  if (clean === 'IQD') return 'د.ع';
  if (clean === 'USD') return 'دولار';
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

function buildFieldRow(label: string, value: string, ltr = false): string {
  const clean = (value || '').trim();
  if (!clean) return '';
  return `<div class="v-field">
    <span class="v-field-lbl">${escapeHtmlText(label)}</span>
    <span class="v-field-val"${ltr ? ' dir="ltr" style="unicode-bidi:isolate"' : ''}>${escapeHtmlText(clean)}</span>
  </div>`;
}

/**
 * SINGLE SOURCE OF TRUTH for rendering all 5 A5 Landscape Vouchers.
 * Pure white background, black text, thin gold lines, ZERO blue borders,
 * real company logo, automatic Arabic amount in words, 3 signatures, minimal crisp layout.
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

    return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
${originBase}
<title>${escapeHtmlText(voucherTitle)} — ${escapeHtmlText(data.voucher_number)}</title>
<style>
  @page { size: A5 landscape; margin: ${marginMm}mm; }
  :root { --ledar-gold: ${gold}; --ledar-accent: ${gold}; --ledar-text: ${ink}; --ledar-bg: ${bg}; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    background: ${bg} !important;
    color: ${ink} !important;
    font-family: ${fontCss} !important;
    font-size: ${basePx}px !important;
    font-variant-numeric: tabular-nums;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .ledar-ext-voucher-wrap {
    width: 100%;
    min-height: ${options.autoPrint ? 'auto' : '132mm'};
    padding: ${options.autoPrint ? '0' : `${marginMm}mm`};
    background: ${bg};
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
  ${options.autoPrint ? '<script>window.onload=function(){window.print();};</script>' : ''}
</body>
</html>`;
  }

  // Build crisp minimal details tailored to each of the 5 voucher types (NO before/after balances!)
  const detailCells: string[] = [];
  if (key === 'discount_allowance') {
    detailCells.push(buildFieldRow('الطرف', data.party_name || ''));
    detailCells.push(buildFieldRow('نوع السند', voucherTitle));
    detailCells.push(buildFieldRow('الفاتورة المرتبطة', data.invoice_number || '', true));
    detailCells.push(buildFieldRow('الفرع', data.branch_name || ''));
  } else if (key === 'receipt') {
    detailCells.push(buildFieldRow('استلمنا من', data.party_name || ''));
    detailCells.push(buildFieldRow('الصندوق / البنك', data.cashbox_name || ''));
    detailCells.push(buildFieldRow('طريقة الدفع', data.payment_method || ''));
    detailCells.push(buildFieldRow('الفاتورة المرتبطة', data.invoice_number || '', true));
  } else if (key === 'payment') {
    detailCells.push(buildFieldRow('صرفنا إلى', data.party_name || ''));
    detailCells.push(buildFieldRow('الصندوق / البنك', data.cashbox_name || ''));
    detailCells.push(buildFieldRow('طريقة الدفع', data.payment_method || ''));
    detailCells.push(buildFieldRow('الفاتورة المرتبطة', data.invoice_number || '', true));
  } else if (key === 'currency_exchange') {
    detailCells.push(buildFieldRow('جهة التصريف', data.exchange_party || data.party_name || ''));
    detailCells.push(
      buildFieldRow(
        'سعر الصرف',
        values.exchange_rate ? `${values.exchange_rate}` : '',
        true
      )
    );
    detailCells.push(
      buildFieldRow(
        'من صندوق / عملة',
        [data.from_cashbox, data.from_currency ? `(${formatCurrencyShort(data.from_currency)})` : '']
          .filter(Boolean)
          .join(' ')
      )
    );
    detailCells.push(
      buildFieldRow(
        'إلى صندوق / عملة',
        [data.to_cashbox, data.to_currency ? `(${formatCurrencyShort(data.to_currency)})` : '']
          .filter(Boolean)
          .join(' ')
      )
    );
    if (values.received_amount) {
      detailCells.push(
        buildFieldRow(
          'المبلغ المستلم',
          `${values.received_amount} ${formatCurrencyShort(data.to_currency || 'IQD')}`,
          true
        )
      );
    }
    if (values.exchange_difference && Number(String(data.exchange_difference).replace(/,/g, '')) !== 0) {
      detailCells.push(buildFieldRow('فرق الصرف', values.exchange_difference, true));
    }
  } else if (key === 'cash_transfer') {
    detailCells.push(buildFieldRow('من صندوق / بنك', data.from_cashbox || ''));
    detailCells.push(buildFieldRow('إلى صندوق / بنك', data.to_cashbox || ''));
    detailCells.push(buildFieldRow('طريقة التحويل', data.transfer_method || ''));
    detailCells.push(buildFieldRow('مرجع التحويل', data.transfer_reference || '', true));
  }

  const nonEmptyCells = detailCells.filter(Boolean);
  const preset = cfg.preset || 'classic_gold';
  const outerBorderCss =
    preset === 'bordered_gold'
      ? `border: 1.5px solid ${gold}; outline: 1px solid ${gold}; outline-offset: -4px; padding: 13px 16px;`
      : preset === 'minimal_gold'
      ? `border-top: 2px solid ${gold}; border-bottom: 2px solid ${gold}; padding: 12px 10px;`
      : `border: 1.25px solid ${gold}; padding: 12px 15px;`;

  const amountBoxBorderCss =
    preset === 'minimal_gold'
      ? `border-top: 1px solid ${gold}; border-bottom: 1px solid ${gold}; background: #ffffff;`
      : `border: 1.25px solid ${gold}; border-radius: 6px; background: #ffffff;`;

  const phoneHtml = buildLtrPhoneSpan(company.phone);
  const addrHtml = (company.address || '').trim() ? `<span>${escapeHtmlText(company.address)}</span>` : '';
  const contactLine = [phoneHtml, addrHtml].filter(Boolean).join(' • ');

  const sig1 = (cfg.sig_1 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_1).trim();
  const sig2 = (cfg.sig_2 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_2).trim();
  const sig3 = (cfg.sig_3 || DEFAULT_VOUCHER_PRINT_SETTINGS[key].sig_3).trim();

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
${originBase}
<title>${escapeHtmlText(voucherTitle)} — ${escapeHtmlText(data.voucher_number)}</title>
<style>
  @page { size: A5 landscape; margin: ${marginMm}mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    background: ${bg};
    color: ${ink};
    font-family: ${fontCss};
    font-size: ${basePx}px;
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .v-page {
    width: 100%;
    padding: ${options.autoPrint ? '0' : `${Math.max(8, marginMm)}px`};
    background: ${bg};
  }
  .v-sheet {
    width: 100%;
    min-height: ${options.autoPrint ? `calc(148mm - ${marginMm * 2}mm)` : '468px'};
    background: ${bg};
    color: ${ink};
    ${outerBorderCss}
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
  }
  .v-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 8px;
    border-bottom: 1.25px solid ${gold};
  }
  .v-company { min-width: 0; flex: 1; }
  .v-co-name { font-size: ${basePx + 4}px; font-weight: 800; color: ${ink}; line-height: 1.25; }
  .v-co-meta { font-size: ${basePx - 2}px; color: ${ink}; opacity: 0.78; margin-top: 2px; }
  .v-logo { flex-shrink: 0; }
  .v-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 7px;
    border-bottom: 1px solid ${gold};
    flex-wrap: wrap;
  }
  .v-title {
    font-size: ${basePx + 4.5}px;
    font-weight: 800;
    color: ${ink};
    padding: 2px 12px;
    border-inline-start: 3px solid ${gold};
    border-inline-end: 3px solid ${gold};
  }
  .v-meta-group {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    font-size: ${basePx - 0.5}px;
  }
  .v-meta-item { display: inline-flex; align-items: baseline; gap: 5px; }
  .v-meta-lbl { opacity: 0.72; font-weight: 600; }
  .v-meta-val { font-weight: 800; color: ${ink}; }
  .v-details-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px 18px;
    padding: 4px 2px;
  }
  .v-field {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding-bottom: 5px;
    border-bottom: 0.85px solid ${gold};
    min-width: 0;
  }
  .v-field-lbl {
    font-size: ${basePx - 1}px;
    font-weight: 700;
    color: ${ink};
    opacity: 0.72;
    white-space: nowrap;
  }
  .v-field-val {
    font-size: ${basePx}px;
    font-weight: 700;
    color: ${ink};
    min-width: 0;
    word-break: break-word;
  }
  .v-desc-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 2px 6px;
    border-bottom: 0.85px solid ${gold};
  }
  .v-amount-box {
    ${amountBoxBorderCss}
    padding: 9px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }
  .v-amount-num-wrap {
    display: inline-flex;
    align-items: baseline;
    gap: 8px;
    padding-inline-end: 14px;
    border-inline-end: 1.25px solid ${gold};
    white-space: nowrap;
  }
  .v-amount-lbl { font-size: ${basePx - 1}px; font-weight: 700; opacity: 0.75; }
  .v-amount-num { font-size: ${basePx + 6}px; font-weight: 900; color: ${ink}; letter-spacing: 0.2px; }
  .v-amount-words {
    flex: 1;
    min-width: 180px;
    font-size: ${basePx}px;
    font-weight: 700;
    color: ${ink};
  }
  .v-sigs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 20px;
    padding-top: 14px;
    margin-top: auto;
    text-align: center;
  }
  .v-sig-col { display: flex; flex-direction: column; align-items: center; gap: 18px; }
  .v-sig-lbl { font-size: ${basePx - 1}px; font-weight: 700; color: ${ink}; }
  .v-sig-line { width: 85%; border-bottom: 1px solid ${gold}; }
  .v-footer {
    border-top: 0.85px solid ${gold};
    padding-top: 5px;
    text-align: center;
    font-size: ${basePx - 2}px;
    color: ${ink};
    opacity: 0.78;
  }
  @media print {
    .v-page { padding: 0; }
    .v-sheet { min-height: calc(148mm - ${marginMm * 2}mm); }
  }
</style>
</head>
<body>
  <div class="v-page">
    <div class="v-sheet">
      <div>
        <div class="v-header">
          <div class="v-company">
            <div class="v-co-name">${escapeHtmlText(values.company_name)}</div>
            ${contactLine ? `<div class="v-co-meta">${contactLine}</div>` : ''}
          </div>
          ${cfg.show_logo ? `<div class="v-logo">${values.company_logo}</div>` : ''}
        </div>

        <div class="v-title-row" style="margin-top:8px">
          <div class="v-title">${escapeHtmlText(voucherTitle)}</div>
          <div class="v-meta-group">
            ${
              data.voucher_number
                ? `<div class="v-meta-item"><span class="v-meta-lbl">الرقم:</span><span class="v-meta-val" dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(
                    data.voucher_number
                  )}</span></div>`
                : ''
            }
            ${
              data.voucher_date
                ? `<div class="v-meta-item"><span class="v-meta-lbl">التاريخ:</span><span class="v-meta-val" dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(
                    data.voucher_date
                  )}</span></div>`
                : ''
            }
            ${
              data.branch_name && key !== 'discount_allowance'
                ? `<div class="v-meta-item"><span class="v-meta-lbl">الفرع:</span><span class="v-meta-val">${escapeHtmlText(
                    data.branch_name
                  )}</span></div>`
                : ''
            }
          </div>
        </div>

        ${
          nonEmptyCells.length > 0
            ? `<div class="v-details-grid" style="margin-top:8px">${nonEmptyCells.join('')}</div>`
            : ''
        }

        ${
          values.description
            ? `<div class="v-desc-row" style="margin-top:4px"><span class="v-field-lbl">البيان:</span><span class="v-field-val">${escapeHtmlText(
                values.description
              )}</span></div>`
            : ''
        }

        <div class="v-amount-box" style="margin-top:10px">
          <div class="v-amount-num-wrap">
            <span class="v-amount-lbl">المبلغ:</span>
            <span class="v-amount-num" dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(
              values.amount
            )} ${escapeHtmlText(values.currency)}</span>
          </div>
          ${
            values.amount_in_words
              ? `<div class="v-amount-words"><span class="v-amount-lbl" style="margin-inline-end:6px">فقط:</span>${escapeHtmlText(
                  values.amount_in_words
                )}</div>`
              : ''
          }
        </div>
      </div>

      <div>
        <div class="v-sigs">
          <div class="v-sig-col"><span class="v-sig-lbl">${escapeHtmlText(sig1)}</span><span class="v-sig-line"></span></div>
          <div class="v-sig-col"><span class="v-sig-lbl">${escapeHtmlText(sig2)}</span><span class="v-sig-line"></span></div>
          <div class="v-sig-col"><span class="v-sig-lbl">${escapeHtmlText(sig3)}</span><span class="v-sig-line"></span></div>
        </div>
        ${values.footer_note ? `<div class="v-footer" style="margin-top:10px">${escapeHtmlText(values.footer_note)}</div>` : ''}
      </div>
    </div>
  </div>
  ${options.autoPrint ? '<script>window.onload=function(){window.print();};</script>' : ''}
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
  .ledar-a5-v { background: var(--ledar-bg, #ffffff); color: var(--ledar-text, #111827); border: 1.5px solid var(--ledar-gold, #c99a3b); padding: 14px 18px; font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; }
  .ledar-a5-hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.25px solid var(--ledar-gold, #c99a3b); padding-bottom: 8px; margin-bottom: 10px; }
  .ledar-a5-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; margin-bottom: 10px; }
  .ledar-a5-grid > div { border-bottom: 1px solid var(--ledar-gold, #c99a3b); padding-bottom: 4px; }
  .ledar-a5-amt { border: 1.25px solid var(--ledar-gold, #c99a3b); border-radius: 6px; padding: 9px 14px; display: flex; justify-content: space-between; gap: 12px; align-items: center; margin: 10px 0; }
  .ledar-a5-sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; text-align: center; margin-top: 20px; }
  .ledar-a5-sigs span { display: block; border-bottom: 1px solid var(--ledar-gold, #c99a3b); margin-top: 22px; }
</style>
<div class="ledar-a5-v">
  <div class="ledar-a5-hdr">
    <div>
      <div style="font-size:17px;font-weight:800">{{company_name}}</div>
      <div style="font-size:11.5px">{{company_phone}} • {{company_address}}</div>
    </div>
    <div>{{company_logo}}</div>
  </div>
  <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--ledar-gold,#c99a3b);padding-bottom:6px;margin-bottom:10px">
    <strong style="font-size:16px">{{voucher_type}}</strong>
    <div><strong>الرقم:</strong> <span dir="ltr">{{voucher_number}}</span> &nbsp;|&nbsp; <strong>التاريخ:</strong> <span dir="ltr">{{voucher_date}}</span></div>
  </div>
  <div class="ledar-a5-grid">
    ${extraRows}
  </div>
  <div style="border-bottom:1px solid var(--ledar-gold,#c99a3b);padding-bottom:5px"><strong>البيان:</strong> {{description}}</div>
  <div class="ledar-a5-amt">
    <strong style="font-size:18px" dir="ltr">{{amount}} {{currency}}</strong>
    <span><strong>المبلغ كتابة:</strong> {{amount_in_words}}</span>
  </div>
  <div class="ledar-a5-sigs">
    <div>المحاسب<span></span></div>
    <div>أمين الصندوق<span></span></div>
    <div>التوقيع<span></span></div>
  </div>
  <div style="margin-top:10px;border-top:1px solid var(--ledar-gold,#c99a3b);padding-top:5px;text-align:center;font-size:11px">{{footer_note}}</div>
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
