import {
  AUTO_PRINT_SCRIPT,
  buildMultiPageSafePrintCss,
  PRINT_GOOGLE_FONTS_LINK,
  resolveSafeInternalMarginMm,
  wrapMultiPageSafeShell,
} from './printPageShell';

export interface TemplatePlaceholderDef {
  token: string;
  ar: string;
  en: string;
  ckb: string;
}

export const INVOICE_TEMPLATE_VARS: TemplatePlaceholderDef[] = [
  { token: '{{company_name}}', ar: 'اسم الشركة', en: 'Company Name', ckb: 'ناوی کۆمپانیا' },
  { token: '{{company_logo}}', ar: 'شعار الشركة', en: 'Company Logo', ckb: 'لۆگۆی کۆمپانیا' },
  { token: '{{company_phone}}', ar: 'هاتف الشركة', en: 'Company Phone', ckb: 'مۆبایلی کۆمپانیا' },
  { token: '{{company_address}}', ar: 'عنوان الشركة', en: 'Company Address', ckb: 'ناونیشانی کۆمپانیا' },
  { token: '{{company_tax_id}}', ar: 'الرقم الضريبي', en: 'Tax Number', ckb: 'ژمارەی باج' },
  { token: '{{invoice_number}}', ar: 'رقم الفاتورة', en: 'Invoice Number', ckb: 'ژمارەی پسوولە' },
  { token: '{{invoice_date}}', ar: 'تاريخ الفاتورة', en: 'Invoice Date', ckb: 'بەرواری پسوولە' },
  { token: '{{status}}', ar: 'حالة الفاتورة', en: 'Invoice Status', ckb: 'دۆخی پسوولە' },
  { token: '{{branch_name}}', ar: 'اسم الفرع', en: 'Branch Name', ckb: 'ناوی لق' },
  { token: '{{customer_name}}', ar: 'اسم العميل', en: 'Customer Name', ckb: 'ناوی کڕیار' },
  { token: '{{items_table}}', ar: 'جدول البنود الكامل', en: 'Items Table HTML', ckb: 'خشتەی بابەتەکان' },
  { token: '{{subtotal}}', ar: 'المجموع الفرعي', en: 'Subtotal', ckb: 'کۆی لاوەکی' },
  { token: '{{discount}}', ar: 'الخصم', en: 'Discount', ckb: 'داشکاندن' },
  { token: '{{total}}', ar: 'الإجمالي النهائي', en: 'Grand Total', ckb: 'کۆی گشتی' },
  { token: '{{paid}}', ar: 'المدفوع', en: 'Paid Amount', ckb: 'دراو' },
  { token: '{{remaining}}', ar: 'المتبقي', en: 'Remaining', ckb: 'ماوە' },
  { token: '{{currency}}', ar: 'العملة', en: 'Currency', ckb: 'دراو' },
  { token: '{{footer_note}}', ar: 'ملاحظة أسفل الفاتورة', en: 'Footer Note', ckb: 'تێبینی خوارەوە' },
  { token: '{{print_date}}', ar: 'تاريخ الطباعة', en: 'Print Date', ckb: 'بەرواری چاپکردن' },
];

export const THERMAL_TEMPLATE_VARS: TemplatePlaceholderDef[] = [
  { token: '{{company_name}}', ar: 'اسم الشركة', en: 'Company Name', ckb: 'ناوی کۆمپانیا' },
  { token: '{{company_logo}}', ar: 'شعار الشركة', en: 'Company Logo', ckb: 'لۆگۆی کۆمپانیا' },
  { token: '{{company_phone}}', ar: 'هاتف الشركة', en: 'Company Phone', ckb: 'مۆبایلی کۆمپانیا' },
  { token: '{{company_address}}', ar: 'عنوان الشركة', en: 'Company Address', ckb: 'ناونیشانی کۆمپانیا' },
  { token: '{{company_tax_id}}', ar: 'الرقم الضريبي', en: 'Tax Number', ckb: 'ژمارەی باج' },
  { token: '{{invoice_number}}', ar: 'رقم الفاتورة', en: 'Invoice Number', ckb: 'ژمارەی پسوولە' },
  { token: '{{invoice_date}}', ar: 'التاريخ والوقت', en: 'Date & Time', ckb: 'بەروار و کات' },
  { token: '{{cashier_name}}', ar: 'اسم الكاشير', en: 'Cashier Name', ckb: 'ناوی کاشێر' },
  { token: '{{customer_name}}', ar: 'اسم العميل', en: 'Customer Name', ckb: 'ناوی کڕیار' },
  { token: '{{branch_name}}', ar: 'الفرع', en: 'Branch', ckb: 'لق' },
  { token: '{{status}}', ar: 'حالة الفاتورة', en: 'Status', ckb: 'دۆخ' },
  { token: '{{items_list}}', ar: 'قائمة البنود (سطرين لكل بند)', en: 'Items List (2-line)', ckb: 'لیستی بابەتەکان' },
  { token: '{{subtotal}}', ar: 'المجموع الفرعي', en: 'Subtotal', ckb: 'کۆی لاوەکی' },
  { token: '{{discount}}', ar: 'الخصم', en: 'Discount', ckb: 'داشکاندن' },
  { token: '{{total}}', ar: 'الإجمالي النهائي', en: 'Grand Total', ckb: 'کۆی گشتی' },
  { token: '{{paid}}', ar: 'المدفوع', en: 'Paid', ckb: 'دراو' },
  { token: '{{remaining}}', ar: 'المتبقي', en: 'Remaining', ckb: 'ماوە' },
  { token: '{{payment_method}}', ar: 'طريقة الدفع', en: 'Payment Method', ckb: 'شێوازی پارەدان' },
  { token: '{{barcode_svg}}', ar: 'باركود رقم الفاتورة', en: 'Invoice Barcode SVG', ckb: 'بارکۆدی پسوولە' },
  { token: '{{footer_note}}', ar: 'ملاحظة الشكر', en: 'Thank-You Note', ckb: 'تێبینی سوپاس' },
];

export const SAMPLE_THERMAL_EXTERNAL_HTML = `<!doctype html>
<style>
  .ledar-pos-80 { width: 76mm; max-width: 100%; margin: 0 auto; font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; color: #000; font-size: 12px; line-height: 1.45; padding: 6px; }
  .ledar-pos-hdr { text-align: center; border-bottom: 1.5px dashed #000; padding-bottom: 8px; margin-bottom: 8px; }
  .ledar-pos-kv { display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; }
  .ledar-pos-tot { border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 5px 0; margin: 5px 0; font-weight: 900; font-size: 14px; display: flex; justify-content: space-between; }
  .ledar-pos-foot { text-align: center; border-top: 1px dashed #000; margin-top: 8px; padding-top: 6px; font-size: 11px; }
</style>
<div class="ledar-pos-80">
  <div class="ledar-pos-hdr">
    <div style="display:flex;justify-content:center;margin-bottom:5px">{{company_logo}}</div>
    <div style="font-weight:900;font-size:14.5px">{{company_name}}</div>
    <div style="font-size:11px"><span dir="ltr" style="unicode-bidi:isolate">{{company_phone}}</span> • {{company_address}}</div>
    <div style="font-size:11px;font-weight:700;margin-top:3px">{{header_note}}</div>
  </div>
  <div style="border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px">
    <div class="ledar-pos-kv"><span>رقم الفاتورة:</span><strong dir="ltr">{{invoice_number}}</strong></div>
    <div class="ledar-pos-kv"><span>التاريخ:</span><span dir="ltr">{{invoice_date}}</span></div>
    <div class="ledar-pos-kv"><span>الكاشير:</span><span>{{cashier_name}}</span></div>
    <div class="ledar-pos-kv"><span>العميل:</span><span>{{customer_name}}</span></div>
  </div>
  {{items_list}}
  <div class="ledar-pos-tot"><span>الإجمالي</span><span dir="ltr">{{total}}</span></div>
  <div class="ledar-pos-kv"><span>المدفوع:</span><strong dir="ltr">{{paid}}</strong></div>
  <div class="ledar-pos-kv"><span>المتبقي:</span><strong dir="ltr">{{remaining}}</strong></div>
  <div class="ledar-pos-kv"><span>طريقة الدفع:</span><strong>{{payment_method}}</strong></div>
  {{barcode_svg}}
  <div class="ledar-pos-foot">{{footer_note}}</div>
</div>`;

export const REPORT_TEMPLATE_VARS: TemplatePlaceholderDef[] = [
  { token: '{{company_name}}', ar: 'اسم الشركة', en: 'Company Name', ckb: 'ناوی کۆمپانیا' },
  { token: '{{company_logo}}', ar: 'شعار الشركة', en: 'Company Logo', ckb: 'لۆگۆی کۆمپانیا' },
  { token: '{{company_phone}}', ar: 'هاتف الشركة', en: 'Company Phone', ckb: 'مۆبایلی کۆمپانیا' },
  { token: '{{company_address}}', ar: 'عنوان الشركة', en: 'Company Address', ckb: 'ناونیشانی کۆمپانیا' },
  { token: '{{report_title}}', ar: 'عنوان التقرير / السند', en: 'Report / Voucher Title', ckb: 'ناونیشانی ڕاپۆرت / بەڵگەنامە' },
  { token: '{{header_note}}', ar: 'ملاحظة الترويسة', en: 'Header Note', ckb: 'تێبینی سەرەوە' },
  { token: '{{print_date}}', ar: 'تاريخ الطباعة', en: 'Print Date', ckb: 'بەرواری چاپکردن' },
  { token: '{{table_html}}', ar: 'جدول بيانات التقرير', en: 'Report Data Table HTML', ckb: 'خشتەی داتای ڕاپۆرت' },
  { token: '{{footer_note}}', ar: 'نص التذييل', en: 'Footer Note', ckb: 'دەقی خوارەوە' },
  { token: '{{page_number}}', ar: 'رقم الصفحة', en: 'Page Number', ckb: 'ژمارەی لاپەڕە' },
];

export const SAMPLE_INVOICE_EXTERNAL_HTML = `<!doctype html>
<style>
  .ledar-ext-inv { font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; color: #0b2142; padding: 18px; background: #fff; }
  .ledar-ext-hdr { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 3px solid #0b2142; padding-bottom: 12px; margin-bottom: 14px; }
  .ledar-ext-title { font-size: 20px; font-weight: 800; color: #0b2142; margin: 0; }
  .ledar-ext-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 10px; padding: 10px 14px; margin-bottom: 14px; font-size: 12.5px; }
  .ledar-ext-inv table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12.5px; }
  .ledar-ext-inv th { background: #0b2142; color: #ffffff; padding: 8px 10px; text-align: start; font-weight: 700; }
  .ledar-ext-inv td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; }
  .ledar-ext-totals { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; background: #f8fafc; border-inline-start: 4px solid #c99a3b; border-radius: 8px; padding: 12px; font-size: 13px; }
  .ledar-ext-foot { margin-top: 16px; border-top: 1px dashed #cbd5e1; padding-top: 10px; text-align: center; font-size: 11.5px; color: #475569; }
</style>
<div class="ledar-ext-inv">
  <div class="ledar-ext-hdr">
    <div>
      <h1 class="ledar-ext-title">{{company_name}}</h1>
      <div style="font-size:12px;color:#475569;margin-top:4px">{{company_phone}} • {{company_address}}</div>
      <div style="font-size:11px;color:#64748b">TAX: {{company_tax_id}}</div>
      <div style="font-size:12px;font-weight:700;color:#0d9488;margin-top:4px">{{header_note}}</div>
    </div>
    <div>{{company_logo}}</div>
  </div>
  <div class="ledar-ext-meta">
    <div><strong>رقم الفاتورة:</strong> <span dir="ltr">{{invoice_number}}</span></div>
    <div><strong>التاريخ:</strong> <span dir="ltr">{{invoice_date}}</span></div>
    <div><strong>العميل:</strong> {{customer_name}}</div>
    <div><strong>الفرع:</strong> {{branch_name}}</div>
  </div>
  {{items_table}}
  <div class="ledar-ext-totals">
    <div><div style="color:#64748b;font-size:11px">الإجمالي</div><strong dir="ltr">{{total}} {{currency}}</strong></div>
    <div><div style="color:#64748b;font-size:11px">المدفوع</div><strong style="color:#059669" dir="ltr">{{paid}} {{currency}}</strong></div>
    <div><div style="color:#64748b;font-size:11px">المتبقي</div><strong style="color:#dc2626" dir="ltr">{{remaining}} {{currency}}</strong></div>
  </div>
  <div class="ledar-ext-foot">{{footer_note}} — {{print_date}}</div>
</div>`;

export const SAMPLE_REPORT_EXTERNAL_HTML = `<!doctype html>
<style>
  .ledar-ext-rep { font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; color: #0b2142; padding: 18px; background: #fff; }
  .ledar-ext-rep-hdr { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 3px solid #0d9488; padding-bottom: 12px; margin-bottom: 14px; }
  .ledar-ext-rep-co { font-size: 18px; font-weight: 800; color: #0b2142; }
  .ledar-ext-rep-title { font-size: 14px; font-weight: 700; color: #0d9488; margin-top: 4px; }
  .ledar-ext-rep table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .ledar-ext-rep th { background: #0b2142; color: #fff; padding: 8px 10px; text-align: start; }
  .ledar-ext-rep td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; }
  .ledar-ext-rep tr:nth-child(even) td { background: #f8fafc; }
  .ledar-ext-rep-foot { margin-top: 16px; border-top: 1px dashed #cbd5e1; padding-top: 8px; display: flex; justify-content: space-between; font-size: 11.5px; color: #475569; }
</style>
<div class="ledar-ext-rep">
  <div class="ledar-ext-rep-hdr">
    <div>
      <div class="ledar-ext-rep-co">{{company_name}}</div>
      <div class="ledar-ext-rep-title">{{report_title}}</div>
      <div style="font-size:11.5px;color:#64748b;margin-top:2px">{{header_note}}</div>
    </div>
    <div style="text-align:end">
      <div>{{company_logo}}</div>
      <div style="font-size:11px;color:#64748b;margin-top:4px" dir="ltr">{{print_date}}</div>
    </div>
  </div>
  {{table_html}}
  <div class="ledar-ext-rep-foot">
    <span>{{footer_note}}</span>
    <span>{{page_number}}</span>
  </div>
</div>`;

export function escapeHtmlText(v: string | number | null | undefined): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeTemplateHtmlClient(rawHtml: string): string {
  return (rawHtml || '')
    .replace(/<\s*(script|iframe|object|embed|applet|form|frame|frameset)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|iframe|object|embed|applet|form|frame|frameset|meta|base|link)\b[^>]*>/gi, '')
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action|xlink:href)\s*=\s*(["']?)\s*(?:javascript|vbscript|data\s*:\s*text\/html|data\s*:\s*application)[^"'\s>]*\2/gi, '$1="#"')
    .replace(/(?:@import\b[^;]*;?|expression\s*\([^)]*\)|behavior\s*:[^;"']*;?|-moz-binding\s*:[^;"']*;?)/gi, '');
}

/**
 * Detects whether a placeholder token (e.g. {{items_table}} or {{table_html}})
 * sits inside an already-opened <table> or <tbody> in an external template.
 * Returns { insideTable, headerColCount } so we never emit a nested <table> or duplicate <thead>!
 */
export function inspectTablePlaceholderContext(
  templateHtml: string,
  tokenName: string
): { insideTable: boolean; headerColCount: number } {
  const re = new RegExp(`\\{\\{\\s*${tokenName}\\s*\\}\\}`, 'i');
  const match = re.exec(templateHtml);
  if (!match) return { insideTable: false, headerColCount: 0 };

  const before = templateHtml.slice(0, match.index);
  const lastTableOpen = before.toLowerCase().lastIndexOf('<table');
  const lastTableClose = before.toLowerCase().lastIndexOf('</table');
  const insideTable = lastTableOpen > lastTableClose;
  if (!insideTable) return { insideTable: false, headerColCount: 0 };

  const tableChunk = before.slice(lastTableOpen);
  const theadMatch = tableChunk.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i);
  const headerSource = theadMatch ? theadMatch[1] : tableChunk;
  const thMatches = headerSource.match(/<th\b[^>]*>/gi);
  return {
    insideTable: true,
    headerColCount: thMatches ? thMatches.length : 0,
  };
}

export function formatLtrIso(value: string | number | null | undefined): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  return `\u2066${s}\u2069`;
}

export function buildLtrPhoneSpan(phone: string | null | undefined): string {
  const s = String(phone ?? '').trim();
  if (!s) return '';
  return `<span dir="ltr" style="direction:ltr;unicode-bidi:bidi-override;display:inline-block;white-space:nowrap">${escapeHtmlText(s)}</span>`;
}

export function buildDefaultLedarLogoDataUri(primaryColor = '#0b2142'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="44" viewBox="0 0 140 44"><rect width="140" height="44" rx="10" fill="${primaryColor}"/><text x="70" y="28" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="16" fill="#ffffff">LEDAR <tspan fill="#e2b75b">| ليدار</tspan></text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function renderExternalTemplate(
  templateHtml: string,
  values: Record<string, string>,
  rawHtmlKeys: string[] = ['items_table', 'table_html', 'company_logo', 'logo', 'brand_logo', 'company_phone', 'signatures', 'barcode_svg'],
  logoRawSrc?: string
): string {
  let safeTemplate = sanitizeTemplateHtmlClient(templateHtml);

  // Handle attribute form: <img ... src="{{company_logo}}" ...> or src="{{logo}}"
  safeTemplate = safeTemplate.replace(
    /<img\b([^>]*?)\bsrc\s*=\s*(["'])\s*\{\{\s*(?:company_logo|company_logo_url|logo|brand_logo)\s*\}\}\s*\2([^>]*)>/gi,
    (_m, before: string, q: string, after: string) => {
      if (!logoRawSrc) return '';
      const hasStyle = /\bstyle\s*=/i.test(before) || /\bstyle\s*=/i.test(after);
      const extraStyle = hasStyle ? '' : ' style="max-height:48px;max-width:150px;width:auto;height:auto;object-fit:contain;display:block"';
      return `<img data-ledar-logo="1"${before}src=${q}${escapeHtmlText(logoRawSrc)}${q}${after}${extraStyle}>`;
    }
  );

  // Replace generic placeholder letter-badge logos (e.g. red "A" div/svg) in imported templates with the real company logo
  if (logoRawSrc && values.company_logo) {
    safeTemplate = safeTemplate.replace(
      /<div\b[^>]*class=["'][^"']*\blogo\b[^"']*["'][^>]*>\s*[A-Z]\s*<\/div>/gi,
      values.company_logo
    );
    // If the imported template contains a hardcoded inline <svg> logo badge with single letter "A"
    safeTemplate = safeTemplate.replace(
      /<svg\b[^>]*>[\s\S]*?<text\b[^>]*>\s*A\s*<\/text>[\s\S]*?<\/svg>/gi,
      values.company_logo
    );
  }

  const rawSet = new Set(rawHtmlKeys);
  return safeTemplate.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (key === 'company_logo_url') return escapeHtmlText(logoRawSrc || '');
    const val = values[key] ?? '';
    return rawSet.has(key) ? val : escapeHtmlText(val);
  });
}

export function buildExternalPreviewDocument(
  renderedBody: string,
  dir: 'rtl' | 'ltr',
  title: string,
  marginMm = 8,
  autoPrint = false,
  customCss = '',
  paperSize = 'A4 portrait'
): string {
  const originBase =
    typeof window !== 'undefined' && window.location?.origin
      ? `<base href="${escapeHtmlText(window.location.origin)}/" />`
      : '';
  const isThermal = /80mm/i.test(paperSize);
  const safeMm = resolveSafeInternalMarginMm(marginMm, 8, 6, 12);
  const pageShellCss = isThermal
    ? `@page { size: ${paperSize}; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: #ffffff;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    color: #0b2142;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .ledar-ext-thermal-shell { width: 80mm; max-width: 100%; margin: 0 auto; padding: 3.5mm 4mm; }`
    : `${buildMultiPageSafePrintCss({
        paperSize,
        safeTopBottomMm: safeMm,
        safeLeftRightMm: safeMm,
        screenPadY: 16,
        screenPadX: 18,
      })}
  html, body {
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    color: #0b2142;
  }`;

  const bodyWrapped = isThermal
    ? `<div class="ledar-ext-thermal-shell">${renderedBody}</div>`
    : wrapMultiPageSafeShell(renderedBody);

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
${originBase}
<title>${escapeHtmlText(title)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  ${pageShellCss}
  img { max-width: 100%; height: auto; }
  img[data-ledar-logo="1"] {
    max-height: 48px !important;
    max-width: 150px !important;
    width: auto !important;
    height: auto !important;
    object-fit: contain !important;
    display: block !important;
  }
</style>
</head>
<body>
${bodyWrapped}
${customCss ? `<style id="ledar-customizer-overrides">${customCss}</style>` : ''}
${autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}

export function downloadSampleTemplate(target: 'invoice' | 'thermal' | 'report'): void {
  const content =
    target === 'invoice'
      ? SAMPLE_INVOICE_EXTERNAL_HTML
      : target === 'thermal'
      ? SAMPLE_THERMAL_EXTERNAL_HTML
      : SAMPLE_REPORT_EXTERNAL_HTML;
  const filename =
    target === 'invoice'
      ? 'ledar-invoice-template-sample.html'
      : target === 'thermal'
      ? 'ledar-thermal-80mm-template-sample.html'
      : 'ledar-report-template-sample.html';
  const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
