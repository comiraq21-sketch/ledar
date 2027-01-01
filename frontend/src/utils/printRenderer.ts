import {
  buildDefaultLedarLogoDataUri,
  buildExternalPreviewDocument,
  buildLtrPhoneSpan,
  escapeHtmlText,
  formatLtrIso,
  inspectTablePlaceholderContext,
  renderExternalTemplate,
} from './externalPrintTemplates';
import {
  AUTO_PRINT_SCRIPT,
  buildMultiPageSafePrintCss,
  PRINT_GOOGLE_FONTS_LINK,
  resolveSafeInternalMarginMm,
  wrapMultiPageSafeShell,
} from './printPageShell';
import {
  DEFAULT_VOUCHER_PRINT_SETTINGS,
  mergeVoucherPrintSettings,
  type VoucherPrintSettingsMap,
} from './voucherPrintTypes';

export type PrintFontFamily = 'arabic' | 'cairo' | 'system' | 'mono';
export type PrintTextAlign = 'start' | 'center' | 'end';
export type PrintPaperSize = 'A4' | 'A5' | 'Letter';

export interface InvoicePrintConfig {
  template: 'A4' | 'THERMAL_80';
  paper_size?: PrintPaperSize;
  primary_color: string;
  accent_color: string;
  background_color?: string;
  font_family?: PrintFontFamily;
  text_align?: PrintTextAlign;
  header_note?: string;
  show_logo: boolean;
  show_company_info: boolean;
  show_tax_number: boolean;
  show_product_image: boolean;
  show_barcode: boolean;
  show_signature: boolean;
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  columns_order: Array<'code' | 'product' | 'qty' | 'price' | 'total'>;
  column_widths?: Partial<Record<'code' | 'product' | 'qty' | 'price' | 'total', number>>;
  footer_note: string;
  language: 'ar' | 'en' | 'ckb';
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface ReportPrintConfig {
  paper_size?: PrintPaperSize;
  primary_color: string;
  accent_color: string;
  background_color?: string;
  font_family?: PrintFontFamily;
  text_align?: PrintTextAlign;
  show_logo: boolean;
  show_header: boolean;
  show_footer: boolean;
  show_page_numbers: boolean;
  show_print_date: boolean;
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  header_note: string;
  footer_note: string;
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface ThermalPrintConfig {
  primary_color: string;
  accent_color?: string;
  background_color?: string;
  font_family?: PrintFontFamily;
  text_align?: PrintTextAlign;
  header_note?: string;
  show_logo: boolean;
  show_company_info: boolean;
  show_tax_number: boolean;
  show_barcode: boolean;
  show_cashier: boolean;
  show_customer: boolean;
  show_payment_method: boolean;
  font_size: 'sm' | 'md' | 'lg';
  footer_note: string;
  language: 'ar' | 'en' | 'ckb';
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface PrintSettingsBundle {
  invoice: InvoicePrintConfig;
  thermal: ThermalPrintConfig;
  report: ReportPrintConfig;
  vouchers?: VoucherPrintSettingsMap;
}

export interface CompanyPrintProfile {
  name: string;
  phone?: string;
  address?: string;
  tax_number?: string;
  logo_url?: string | null;
  logo_data_url?: string | null;
  invoice_footer_note?: string;
  print_template?: 'A4' | 'THERMAL_80';
  print_settings?: Partial<PrintSettingsBundle> | Record<string, unknown>;
}

export interface PrintableInvoiceLine {
  code?: string;
  barcode?: string | null;
  name: string;
  qty: string;
  price: string;
  discount?: string;
  total: string;
}

export interface PrintableInvoiceData {
  invoice_number: string;
  invoice_date: string;
  invoice_time?: string;
  cashier_name?: string;
  payment_method?: string;
  status_label: string;
  customer_name: string;
  branch_name: string;
  warehouse_name?: string;
  currency: string;
  subtotal: string;
  discount: string;
  extra_charges?: string;
  extra_charges_label?: string;
  allowances?: string;
  allowances_label?: string;
  total: string;
  paid: string;
  remaining: string;
  notes?: string;
  lines: PrintableInvoiceLine[];
}

export interface PrintableInvoiceLabels {
  invoiceTitle: string;
  invoiceNumber: string;
  date: string;
  time?: string;
  cashier?: string;
  paymentMethod?: string;
  status: string;
  customer: string;
  branch: string;
  currency: string;
  subtotal: string;
  discount: string;
  extra_charges?: string;
  extra_charges_label?: string;
  allowances?: string;
  allowances_label?: string;
  total: string;
  paid: string;
  remaining: string;
  sellerSig: string;
  receiverSig: string;
  cols: Record<'code' | 'product' | 'qty' | 'price' | 'total', string>;
}

export interface PrintableVoucherThermalData {
  voucher_number: string;
  voucher_type_label: string;
  voucher_date: string;
  voucher_time?: string;
  cashier_name?: string;
  party_name: string;
  cash_account_name: string;
  amount: string;
  currency: string;
  description?: string;
  status_label?: string;
}

export interface PrintableVoucherThermalLabels {
  voucherNumber: string;
  date: string;
  cashier: string;
  party: string;
  cashAccount: string;
  amount: string;
  description: string;
  status: string;
}

export interface PrintableReportSummaryCard {
  label: string;
  value: string;
  unit?: string;
  usdEquivalent?: string;
  icon?: 'coins' | 'wallet' | 'trend' | 'bank' | 'scale' | 'box' | 'users' | 'doc';
  highlighted?: boolean;
  tone?: 'navy' | 'green' | 'red' | 'amber' | 'blue';
}

export interface PrintableReportData {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  exchangeRate?: number;
  currencyLabel?: string;
  formCode?: string;
  statusBadge?: string;
  summaryCards?: PrintableReportSummaryCard[];
  headers: string[];
  rows: (string | number | null | undefined)[][];
  rowKinds?: Array<'normal' | 'section' | 'subtotal' | 'total'>;
  printDate?: string;
  pageLabel?: string;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettingsBundle = {
  invoice: {
    template: 'A4',
    primary_color: '#0b2142',
    accent_color: '#0d9488',
    show_logo: true,
    show_company_info: true,
    show_tax_number: true,
    show_product_image: true,
    show_barcode: true,
    show_signature: true,
    font_size: 'md',
    margin_mm: 14,
    columns_order: ['code', 'product', 'qty', 'price', 'total'],
    footer_note: 'شكراً لتعاملكم معنا — البضاعة المباعة لا ترد إلا خلال 7 أيام وفق الفاتورة الأصلية.',
    language: 'ar',
    external_template_enabled: false,
    external_template_name: '',
    external_template_html: '',
  },
  thermal: {
    primary_color: '#0b2142',
    show_logo: true,
    show_company_info: true,
    show_tax_number: true,
    show_barcode: true,
    show_cashier: true,
    show_customer: true,
    show_payment_method: true,
    font_size: 'md',
    footer_note: 'شكراً لتعاملكم معنا — أهلاً بكم دائماً.',
    language: 'ar',
    external_template_enabled: false,
    external_template_name: '',
    external_template_html: '',
  },
  report: {
    primary_color: '#0b2142',
    accent_color: '#0d9488',
    show_logo: true,
    show_header: true,
    show_footer: true,
    show_page_numbers: true,
    show_print_date: true,
    font_size: 'md',
    margin_mm: 12,
    header_note: '',
    footer_note: 'LEDAR | ليدار — نظام المحاسبة السحابي',
    external_template_enabled: false,
    external_template_name: '',
    external_template_html: '',
  },
  vouchers: DEFAULT_VOUCHER_PRINT_SETTINGS,
};

function stripNullish<T extends object>(obj?: Partial<T> | null): Partial<T> {
  if (!obj || typeof obj !== 'object') return {};
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

const VALID_INVOICE_COLS = new Set(['code', 'product', 'qty', 'price', 'total']);

export function mergePrintSettings(
  company?: CompanyPrintProfile | null,
  override?: Partial<PrintSettingsBundle> | null
): PrintSettingsBundle {
  const companyPs = (company?.print_settings || {}) as Partial<PrintSettingsBundle>;
  const rawInv = stripNullish<InvoicePrintConfig>(companyPs.invoice);
  const rawOvInv = stripNullish<InvoicePrintConfig>(override?.invoice);
  const inv: InvoicePrintConfig = {
    ...DEFAULT_PRINT_SETTINGS.invoice,
    ...(company?.print_template ? { template: company.print_template } : {}),
    ...(company?.invoice_footer_note ? { footer_note: company.invoice_footer_note } : {}),
    ...rawInv,
    ...rawOvInv,
  };
  const candidateCols = Array.isArray(inv.columns_order)
    ? inv.columns_order.filter((c) => VALID_INVOICE_COLS.has(c))
    : [];
  inv.columns_order =
    candidateCols.length > 0 ? candidateCols : [...DEFAULT_PRINT_SETTINGS.invoice.columns_order];
  if (!inv.language) inv.language = 'ar';
  if (!inv.primary_color) inv.primary_color = DEFAULT_PRINT_SETTINGS.invoice.primary_color;
  if (!inv.accent_color) inv.accent_color = DEFAULT_PRINT_SETTINGS.invoice.accent_color;

  const thermal: ThermalPrintConfig = {
    ...DEFAULT_PRINT_SETTINGS.thermal,
    ...stripNullish<ThermalPrintConfig>(companyPs.thermal),
    ...stripNullish<ThermalPrintConfig>(override?.thermal),
  };
  if (!thermal.language) thermal.language = 'ar';
  if (!thermal.primary_color) thermal.primary_color = DEFAULT_PRINT_SETTINGS.thermal.primary_color;

  const rep: ReportPrintConfig = {
    ...DEFAULT_PRINT_SETTINGS.report,
    ...stripNullish<ReportPrintConfig>(companyPs.report),
    ...stripNullish<ReportPrintConfig>(override?.report),
  };
  if (!rep.primary_color) rep.primary_color = DEFAULT_PRINT_SETTINGS.report.primary_color;
  if (!rep.accent_color) rep.accent_color = DEFAULT_PRINT_SETTINGS.report.accent_color;

  const vouchers = mergeVoucherPrintSettings(companyPs.vouchers, override?.vouchers);

  return { invoice: inv, thermal, report: rep, vouchers };
}

export function syncCompanyPrintCache(company?: CompanyPrintProfile | null): void {
  if (!company) return;
  try {
    const bundle = mergePrintSettings(company);
    localStorage.setItem('ledar_print_settings', JSON.stringify(bundle));
    localStorage.setItem(
      'ledar_company_profile',
      JSON.stringify({
        name: company.name || '',
        phone: company.phone || '',
        address: company.address || '',
        tax_number: company.tax_number || '',
        logo_url: company.logo_url || null,
        logo_data_url: company.logo_data_url || null,
        invoice_footer_note: company.invoice_footer_note || '',
        print_template: company.print_template || 'A4',
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getStoredPrintSettings(): PrintSettingsBundle {
  try {
    const raw = localStorage.getItem('ledar_print_settings');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PrintSettingsBundle>;
      return mergePrintSettings(null, parsed);
    }
  } catch {
    // fallback to defaults
  }
  return DEFAULT_PRINT_SETTINGS;
}

export function getStoredCompanyProfile(fallbackName = 'LEDAR | ليدار'): CompanyPrintProfile {
  try {
    const raw = localStorage.getItem('ledar_company_profile');
    if (raw) {
      const parsed = JSON.parse(raw) as CompanyPrintProfile;
      return {
        ...parsed,
        name: parsed.name || fallbackName,
      };
    }
  } catch {
    // fallback
  }
  return { name: fallbackName };
}

export function fontSizePx(sz: 'sm' | 'md' | 'lg'): number {
  return sz === 'sm' ? 11.5 : sz === 'lg' ? 14 : 12.5;
}

export function resolveFontFamilyCss(ff?: PrintFontFamily): string {
  switch (ff) {
    case 'cairo':
      return "'Cairo', 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif";
    case 'system':
      return "system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif";
    case 'mono':
      return "'Courier New', 'IBM Plex Sans Arabic', monospace";
    default:
      return "'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif";
  }
}

export function buildExternalCustomizerCss(opts: {
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  fontFamily: string;
  fontPx: number;
  textAlign: PrintTextAlign;
  marginMm: number;
  showLogo: boolean;
  showSignature?: boolean;
  isThermal?: boolean;
}): string {
  return `
    :root { --ledar-primary: ${opts.primaryColor}; --ledar-accent: ${opts.accentColor}; --ledar-bg: ${opts.bgColor}; }
    html, body {
      background: ${opts.bgColor} !important;
      font-family: ${opts.fontFamily} !important;
      font-size: ${opts.fontPx}px !important;
      text-align: ${opts.textAlign} !important;
    }
    .ledar-pf-body > div:first-of-type,
    .ledar-ext-thermal-shell > div:first-of-type {
      background: ${opts.bgColor} !important;
    }
    h1, h2, .co-name, .ledar-ext-title, .ledar-ext-rep-co { color: ${opts.primaryColor} !important; }
    .hdr, .header, .ledar-ext-hdr, .ledar-ext-rep-hdr { border-color: ${opts.primaryColor} !important; }
    table:not(.ledar-print-frame) th, table:not(.ledar-print-frame) thead th { background: ${opts.primaryColor} !important; color: #ffffff !important; }
    .totals, .summary-grid, .ledar-ext-totals, .ledar-ext-rep-title { border-color: ${opts.accentColor} !important; }
    ${!opts.showLogo ? '.company-logo, .logo, [data-ledar-logo] { display: none !important; }' : ''}
    ${opts.showSignature === false ? '.sigs, .signatures, .sig-row { display: none !important; }' : ''}
  `;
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

export function buildConstrainedLogoHtml(
  company: CompanyPrintProfile,
  primaryColor: string,
  compact = false
): string {
  const src = resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url);
  if (src) {
    const h = compact ? 34 : 44;
    const maxW = compact ? 110 : 140;
    return `<img data-ledar-logo="1" src="${escapeHtmlText(src)}" alt="${escapeHtmlText(
      company.name
    )}" style="height:${h}px;max-height:${h}px;max-width:${maxW}px;width:auto;object-fit:contain;display:block;flex-shrink:0" />`;
  }
  return `<div data-ledar-logo="1" style="display:inline-flex;align-items:center;gap:6px;padding:${compact ? '4px 8px' : '6px 11px'};border-radius:10px;background:${primaryColor};color:#ffffff;font-weight:900;font-size:${
    compact ? 11.5 : 13
  }px;letter-spacing:0.4px;white-space:nowrap;flex-shrink:0"><span>LEDAR</span><span style="color:#e2b75b">| ليدار</span></div>`;
}

/**
 * Generates a crisp inline SVG barcode for 80mm thermal receipts (zero external dependencies).
 */
export function buildThermalBarcodeSvg(code: string): string {
  const clean = (code || 'LEDAR').trim();
  const bars: string[] = [];
  let x = 6;
  // Start guard
  bars.push(`<rect x="${x}" y="2" width="2" height="36" fill="#000"/>`);
  x += 4;
  bars.push(`<rect x="${x}" y="2" width="1" height="36" fill="#000"/>`);
  x += 3;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    for (let bit = 0; bit < 4; bit++) {
      const w = ((ch >> bit) & 1) ? 2.4 : 1.2;
      bars.push(`<rect x="${x.toFixed(1)}" y="2" width="${w}" height="32" fill="#000"/>`);
      x += w + (((ch >> (bit + 1)) & 1) ? 1.8 : 1.1);
    }
  }
  // End guard
  bars.push(`<rect x="${x.toFixed(1)}" y="2" width="1" height="36" fill="#000"/>`);
  x += 3;
  bars.push(`<rect x="${x.toFixed(1)}" y="2" width="2" height="36" fill="#000"/>`);
  const totalW = Math.max(140, Math.ceil(x + 8));
  return `<div style="margin-top:10px;padding-top:8px;border-top:1px dashed #000;text-align:center">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} 40" width="210" height="38" style="max-width:100%;height:38px;display:block;margin:0 auto">${bars.join('')}</svg>
    <div dir="ltr" style="font-family:monospace;font-size:11px;font-weight:700;letter-spacing:1.2px;color:#000;margin-top:3px">${escapeHtmlText(clean)}</div>
  </div>`;
}

/**
 * SINGLE SOURCE OF TRUTH for Sales Invoice rendering (A4 & Thermal 80mm, Built-in & External Template).
 * Used identically by PrintStudioView live preview, PrintInvoiceModal live preview, and actual Print/PDF!
 */
export function renderSalesInvoiceDocument(
  invoice: PrintableInvoiceData,
  company: CompanyPrintProfile,
  cfg: InvoicePrintConfig,
  labels: PrintableInvoiceLabels,
  options: {
    modeOverride?: 'A4' | 'THERMAL_80';
    autoPrint?: boolean;
  } = {}
): string {
  const mode = options.modeOverride || cfg.template || 'A4';
  const isThermal = mode === 'THERMAL_80';
  const dir: 'rtl' | 'ltr' = cfg.language === 'en' ? 'ltr' : 'rtl';
  const px = fontSizePx(cfg.font_size);
  const logoHtml = cfg.show_logo ? buildConstrainedLogoHtml(company, cfg.primary_color, isThermal) : '';
  const todayStr = new Date().toISOString().slice(0, 10);

  // Build canonical rows HTML (never duplicates <thead> when injected inside an existing <table>/<tbody>)
  const buildInvoiceRowsHtml = (includeTaxCol: boolean) =>
    invoice.lines
      .map((ln) => {
        if (includeTaxCol) {
          return `<tr>
            <td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums">${escapeHtmlText(ln.code || '—')}</td>
            <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:700">${escapeHtmlText(ln.name)}</td>
            <td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums">${escapeHtmlText(ln.qty)}</td>
            <td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums">${escapeHtmlText(ln.price)}</td>
            <td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums">0</td>
            <td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:800;font-variant-numeric:tabular-nums">${escapeHtmlText(ln.total)}</td>
          </tr>`;
        }
        return `<tr>${cfg.columns_order
          .map((c) => {
            if (c === 'product') {
              const bc =
                cfg.show_barcode && ln.barcode && ln.barcode !== ln.code && ln.barcode !== ln.name
                  ? `<div style="font-size:10px;color:#64748b;font-family:monospace;margin-top:2px" dir="ltr">${escapeHtmlText(
                      ln.barcode
                    )}</div>`
                  : '';
              return `<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;vertical-align:middle"><div style="font-weight:700">${escapeHtmlText(
                ln.name
              )}</div>${bc}</td>`;
            }
            const val =
              c === 'code'
                ? ln.code || '—'
                : c === 'qty'
                ? ln.qty
                : c === 'price'
                ? ln.price
                : ln.total;
            return `<td dir="ltr" style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:${
              c === 'total' ? 800 : 500
            };font-variant-numeric:tabular-nums">${escapeHtmlText(val)}</td>`;
          })
          .join('')}</tr>`;
      })
      .join('');

  const itemsTableHtml = `<table class="inv-table">
    <thead>
      <tr>
        ${cfg.columns_order
          .map((c) => {
            const w = cfg.column_widths?.[c];
            const widthStyle = w && w > 0 ? `width:${w}%;` : '';
            return `<th style="${widthStyle}background:${cfg.primary_color};color:#ffffff;padding:7px 8px;text-align:start;font-weight:700;white-space:nowrap">${escapeHtmlText(
              labels.cols[c]
            )}</th>`;
          })
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${buildInvoiceRowsHtml(false)}
    </tbody>
  </table>`;

  const resolvedFont = resolveFontFamilyCss(cfg.font_family);
  const resolvedBg = cfg.background_color || '#ffffff';
  const resolvedAlign: PrintTextAlign = cfg.text_align || 'start';
  const resolvedPaper = `${cfg.paper_size || 'A4'} portrait`;

  // If external imported template is enabled, apply ALL customizer controls + smart logo & single-header injection!
  if (cfg.external_template_enabled && cfg.external_template_html?.trim()) {
    const ctx = inspectTablePlaceholderContext(cfg.external_template_html, 'items_table');
    const itemsSlotHtml = ctx.insideTable
      ? buildInvoiceRowsHtml(ctx.headerColCount === 6)
      : itemsTableHtml;
    const hasStatusToken = /\{\{\s*(status|invoice_status|status_label|payment_status|doc_status)\s*\}\}/i.test(
      cfg.external_template_html
    );
    const hasSigToken = /\{\{\s*(signatures|signatures_html)\s*\}\}/i.test(cfg.external_template_html);
    const hasHeaderNoteToken = /\{\{\s*(header_note|header_text)\s*\}\}/i.test(cfg.external_template_html);
    const sigHtml = cfg.show_signature
      ? `<div class="sigs" style="display:flex;justify-content:space-between;gap:20px;margin-top:20px;padding-top:10px;border-top:1px solid #e2e8f0;font-size:${px}px"><span>${escapeHtmlText(
          labels.sellerSig
        )}: ________________</span><span>${escapeHtmlText(labels.receiverSig)}: ________________</span></div>`
      : '';
    const logoRawSrc = cfg.show_logo
      ? resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url) || buildDefaultLedarLogoDataUri(cfg.primary_color)
      : '';
    const effectiveLogoHtml = cfg.show_logo ? logoHtml : '';
    let rendered = renderExternalTemplate(
      cfg.external_template_html,
      {
        company_name: company.name || 'LEDAR | ليدار',
        company_logo: effectiveLogoHtml,
        logo: effectiveLogoHtml,
        brand_logo: effectiveLogoHtml,
        company_phone: cfg.show_company_info ? buildLtrPhoneSpan(company.phone) : '',
        company_address: cfg.show_company_info ? company.address || '' : '',
        company_tax_id: cfg.show_tax_number ? formatLtrIso(company.tax_number || '') : '',
        header_note: cfg.header_note || '',
        header_text: cfg.header_note || '',
        invoice_title: labels.invoiceTitle,
        document_title: labels.invoiceTitle,
        party_label: labels.customer,
        invoice_number: formatLtrIso(invoice.invoice_number),
        invoice_date: formatLtrIso(invoice.invoice_date),
        status: invoice.status_label,
        invoice_status: invoice.status_label,
        status_label: invoice.status_label,
        payment_status: invoice.status_label,
        doc_status: invoice.status_label,
        branch_name: invoice.branch_name,
        customer_name: invoice.customer_name,
        items_table: itemsSlotHtml,
        subtotal: formatLtrIso(invoice.subtotal),
        discount: formatLtrIso(invoice.discount),
        total: formatLtrIso(invoice.total),
        paid: formatLtrIso(invoice.paid),
        remaining: formatLtrIso(invoice.remaining),
        currency: invoice.currency,
        signatures: sigHtml,
        signatures_html: sigHtml,
        barcode_svg: cfg.show_barcode ? buildThermalBarcodeSvg(invoice.invoice_number) : '',
        footer_note: cfg.footer_note || '',
        footer_text: cfg.footer_note || '',
        print_date: formatLtrIso(todayStr),
      },
      ['items_table', 'table_html', 'company_logo', 'logo', 'brand_logo', 'company_phone', 'signatures', 'signatures_html', 'barcode_svg'],
      logoRawSrc
    );
    // Replace hardcoded Sales Invoice title / Customer label when rendering Purchase Invoices or other docs
    if (labels.invoiceTitle && !/مبيع|sales/i.test(labels.invoiceTitle)) {
      const safeTitle = escapeHtmlText(labels.invoiceTitle);
      rendered = rendered.replace(
        /(فاتورة\s+مبيعات(\s+ضريبية)?|فاتورة\s+بيع|فواتير\s+المبيعات|Sales\s+Invoice|Tax\s+Sales\s+Invoice|پسوولەی\s+فرۆشتن)/gi,
        safeTitle
      );
    }
    if (labels.customer && !/عميل|زبون|customer/i.test(labels.customer)) {
      const safeParty = escapeHtmlText(labels.customer);
      rendered = rendered
        .replace(/بيانات\s+العميل/g, `بيانات ${safeParty}`)
        .replace(/اسم\s+العميل/g, `اسم ${safeParty}`)
        .replace(/العميل(\s*[:：])/g, `${safeParty}$1`)
        .replace(/Customer(\s*:)/gi, `${safeParty}$1`);
    }
    if (!hasStatusToken && invoice.status_label) {
      const safeStatus = escapeHtmlText(invoice.status_label);
      rendered = rendered.replace(
        /(مدفوعة جزئياً|مدفوعة جزئيا|مدفوعة بالكامل|مرحّلة|مرحلة|مؤكدة|Partially Paid|Posted|Paid)/gi,
        safeStatus
      );
      if (!rendered.includes(safeStatus)) {
        rendered = `<div class="ledar-invoice-status-strip" style="display:flex;justify-content:flex-end;align-items:center;margin-bottom:6px"><span style="display:inline-block;padding:3px 12px;border-radius:999px;font-size:11.5px;font-weight:800;background:${cfg.primary_color};color:#fff;border:1px solid ${cfg.accent_color}">${escapeHtmlText(
          labels.status
        )}: ${safeStatus}</span></div>${rendered}`;
      }
    }
    if (cfg.header_note && !hasHeaderNoteToken) {
      rendered = `<div style="text-align:center;font-weight:700;color:${cfg.accent_color};padding:6px 10px;border-bottom:1px dashed #cbd5e1;margin-bottom:8px">${escapeHtmlText(
        cfg.header_note
      )}</div>${rendered}`;
    }
    if (cfg.show_signature && !hasSigToken) {
      rendered = `${rendered}${sigHtml}`;
    }
    const customCss = buildExternalCustomizerCss({
      primaryColor: cfg.primary_color,
      accentColor: cfg.accent_color,
      bgColor: resolvedBg,
      fontFamily: resolvedFont,
      fontPx: px + 0.5,
      textAlign: resolvedAlign,
      marginMm: Number(cfg.margin_mm) || 14,
      showLogo: cfg.show_logo,
      showSignature: cfg.show_signature,
    });
    return buildExternalPreviewDocument(
      rendered,
      dir,
      `${labels.invoiceTitle} ${invoice.invoice_number}`,
      cfg.margin_mm,
      Boolean(options.autoPrint),
      customCss,
      resolvedPaper
    );
  }

  // Built-in LEDAR Professional 80mm Thermal Receipt layout
  if (isThermal) {
    const nowTime =
      invoice.invoice_time ||
      new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const thermalPx = Math.max(11, px - 0.5);
    const barcodeHtml = cfg.show_barcode ? buildThermalBarcodeSvg(invoice.invoice_number) : '';
    const thermalBody = `<div class="thermal-roll">
      <div class="t-head">
        ${logoHtml ? `<div style="display:flex;justify-content:center;margin-bottom:5px">${logoHtml}</div>` : ''}
        <div class="t-co">${escapeHtmlText(company.name)}</div>
        ${
          cfg.show_company_info && (company.phone || company.address)
            ? `<div class="t-sub">${escapeHtmlText(
                [company.phone, company.address].filter(Boolean).join(' • ')
              )}</div>`
            : ''
        }
        ${
          cfg.show_tax_number && company.tax_number
            ? `<div class="t-sub" dir="ltr">TAX: ${escapeHtmlText(company.tax_number)}</div>`
            : ''
        }
        ${
          cfg.header_note
            ? `<div class="t-sub" style="font-weight:700;color:${cfg.accent_color};margin-top:3px">${escapeHtmlText(cfg.header_note)}</div>`
            : ''
        }
      </div>

      <div class="t-meta">
        <div class="t-kv"><span>${escapeHtmlText(labels.invoiceNumber)}:</span><strong dir="ltr">${escapeHtmlText(invoice.invoice_number)}</strong></div>
        <div class="t-kv"><span>${escapeHtmlText(labels.date)}:</span><span dir="ltr">${escapeHtmlText(invoice.invoice_date)} ${escapeHtmlText(nowTime)}</span></div>
        ${
          invoice.cashier_name
            ? `<div class="t-kv"><span>${escapeHtmlText(labels.cashier || 'الكاشير')}:</span><span>${escapeHtmlText(invoice.cashier_name)}</span></div>`
            : ''
        }
        <div class="t-kv"><span>${escapeHtmlText(labels.customer)}:</span><span>${escapeHtmlText(invoice.customer_name)}</span></div>
        <div class="t-kv"><span>${escapeHtmlText(labels.branch)}:</span><span>${escapeHtmlText(invoice.branch_name)}</span></div>
        <div class="t-kv"><span>${escapeHtmlText(labels.status)}:</span><strong>${escapeHtmlText(invoice.status_label)}</strong></div>
      </div>

      <div class="t-items">
        ${invoice.lines
          .map(
            (ln) => `<div class="t-item">
              <div class="t-item-name">${escapeHtmlText(ln.name)}</div>
              <div class="t-item-calc">
                <span dir="ltr">${escapeHtmlText(ln.qty)} × ${escapeHtmlText(ln.price)}</span>
                <strong dir="ltr">${escapeHtmlText(ln.total)}</strong>
              </div>
            </div>`
          )
          .join('')}
      </div>

      <div class="t-totals">
        <div class="t-kv"><span>${escapeHtmlText(labels.subtotal)}</span><span dir="ltr">${escapeHtmlText(invoice.subtotal)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div class="t-kv"><span>${escapeHtmlText(labels.discount)}</span><span dir="ltr">${escapeHtmlText(invoice.discount)} ${escapeHtmlText(invoice.currency)}</span></div>
        ${Number(invoice.extra_charges || 0) > 0 ? `<div class="t-kv"><span>${escapeHtmlText(invoice.extra_charges_label || 'مصاريف إضافية')}</span><span dir="ltr">${escapeHtmlText(invoice.extra_charges || '0')} ${escapeHtmlText(invoice.currency)}</span></div>` : ''}
        <div class="t-grand"><span>${escapeHtmlText(labels.total)}</span><span dir="ltr">${escapeHtmlText(invoice.total)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div class="t-kv" style="font-weight:700"><span>${escapeHtmlText(labels.paid)}</span><span dir="ltr">${escapeHtmlText(invoice.paid)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div class="t-kv" style="font-weight:700"><span>${escapeHtmlText(labels.remaining)}</span><span dir="ltr">${escapeHtmlText(invoice.remaining)} ${escapeHtmlText(invoice.currency)}</span></div>
        ${
          invoice.payment_method
            ? `<div class="t-kv"><span>${escapeHtmlText(labels.paymentMethod || 'طريقة الدفع')}:</span><strong>${escapeHtmlText(invoice.payment_method)}</strong></div>`
            : ''
        }
      </div>

      ${barcodeHtml}

      ${
        cfg.footer_note
          ? `<div class="t-foot">${escapeHtmlText(cfg.footer_note)}</div>`
          : ''
      }
      <div class="t-cut-feed"></div>
    </div>`;

    return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(invoice.invoice_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: 80mm auto; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: #ffffff;
    color: #000000;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    font-size: ${thermalPx}px;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .thermal-roll {
    width: 80mm;
    max-width: 100%;
    margin: 0 auto;
    padding: 3.5mm 4mm;
    background: #ffffff;
    color: #000000;
    line-height: 1.45;
  }
  .t-head { text-align: center; border-bottom: 1.5px dashed #000; padding-bottom: 8px; margin-bottom: 8px; }
  .t-co { font-weight: 900; font-size: ${thermalPx + 2.5}px; color: #000; }
  .t-sub { font-size: ${Math.max(10, thermalPx - 1)}px; color: #1e293b; margin-top: 2px; }
  .t-meta { border-bottom: 1px dashed #000; padding-bottom: 7px; margin-bottom: 7px; display: flex; flex-direction: column; gap: 3px; font-size: ${Math.max(10.5, thermalPx - 0.5)}px; }
  .t-kv { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .t-items { border-bottom: 1.5px dashed #000; padding-bottom: 7px; margin-bottom: 7px; display: flex; flex-direction: column; gap: 6px; }
  .t-item { border-bottom: 1px dotted #94a3b8; padding-bottom: 5px; }
  .t-item:last-child { border-bottom: none; padding-bottom: 0; }
  .t-item-name { font-weight: 800; color: #000; word-break: break-word; }
  .t-item-calc { display: flex; justify-content: space-between; align-items: center; margin-top: 2px; font-size: ${Math.max(10.5, thermalPx - 0.5)}px; font-variant-numeric: tabular-nums; }
  .t-totals { display: flex; flex-direction: column; gap: 4px; font-variant-numeric: tabular-nums; }
  .t-grand { display: flex; justify-content: space-between; align-items: center; font-weight: 900; font-size: ${thermalPx + 2}px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 5px 0; margin: 3px 0; }
  .t-foot { margin-top: 9px; border-top: 1px dashed #000; padding-top: 7px; text-align: center; font-size: ${Math.max(10, thermalPx - 1)}px; font-weight: 600; color: #000; }
  .t-cut-feed { height: 3mm; }
</style>
</head>
<body>${thermalBody}${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}</body></html>`;
  }

  // Built-in LEDAR A4 layout — 100% IDENTICAL between Settings Preview and Actual Invoice Print/PDF!
  const safeMarginMm = resolveSafeInternalMarginMm(cfg.margin_mm, 8, 6, 12);
  const a4Px = px + 1;
  const phoneHtml = buildLtrPhoneSpan(company.phone);
  const addrHtml = company.address ? `<span>${escapeHtmlText(company.address)}</span>` : '';
  const companyInfoHtml =
    cfg.show_company_info && (phoneHtml || addrHtml)
      ? `<div class="co-info">${[phoneHtml, addrHtml].filter(Boolean).join(' • ')}</div>`
      : '';
  const branchText = invoice.warehouse_name
    ? `${invoice.branch_name} — ${invoice.warehouse_name}`
    : invoice.branch_name;

  const invoiceSheetHtml = `<div class="sheet">
    <div class="hdr">
      <div class="co-block">
        <div class="co-name">${escapeHtmlText(company.name || 'LEDAR | ليدار')}</div>
        <div style="display:inline-block;margin-top:5px;padding:2px 11px;border-radius:7px;background:${cfg.primary_color};color:#ffffff;font-size:${a4Px - 1}px;font-weight:800">${escapeHtmlText(labels.invoiceTitle)}</div>
        ${companyInfoHtml}
        ${cfg.show_tax_number && company.tax_number ? `<div class="co-tax"><span dir="ltr" style="direction:ltr;unicode-bidi:bidi-override;display:inline-block">TAX: ${escapeHtmlText(company.tax_number)}</span></div>` : ''}
      </div>
      ${logoHtml ? `<div style="flex-shrink:0">${logoHtml}</div>` : ''}
    </div>

    ${
      cfg.header_note
        ? `<div style="text-align:center;font-weight:700;color:${cfg.accent_color};background:#f0fdfa;border:1px dashed ${cfg.accent_color};border-radius:8px;padding:7px 12px;margin-bottom:14px;font-size:${a4Px - 0.5}px">${escapeHtmlText(
            cfg.header_note
          )}</div>`
        : ''
    }

    <div class="meta-bar">
      <div><strong>${escapeHtmlText(labels.invoiceNumber)}:</strong> <span dir="ltr" style="direction:ltr;unicode-bidi:bidi-override;display:inline-block;font-weight:800;color:${cfg.primary_color}">${escapeHtmlText(invoice.invoice_number)}</span></div>
      <div><strong>${escapeHtmlText(labels.date)}:</strong> <span dir="ltr" style="direction:ltr;unicode-bidi:bidi-override;display:inline-block">${escapeHtmlText(invoice.invoice_date)}</span></div>
      <div><strong>${escapeHtmlText(labels.status)}:</strong> <span class="status-pill">${escapeHtmlText(invoice.status_label)}</span></div>
      <div><strong>${escapeHtmlText(labels.customer)}:</strong> ${escapeHtmlText(invoice.customer_name)}</div>
      <div><strong>${escapeHtmlText(labels.branch)}:</strong> ${escapeHtmlText(branchText)}</div>
      <div><strong>${escapeHtmlText(labels.currency)}:</strong> <span dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(invoice.currency)}</span></div>
    </div>

    ${itemsTableHtml}

    <div class="summary-grid">
      <div><span class="sum-lbl">${escapeHtmlText(labels.subtotal)}</span><span class="sum-val"><bdi dir="ltr">${escapeHtmlText(invoice.subtotal)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.discount)}</span><span class="sum-val"><bdi dir="ltr">${escapeHtmlText(invoice.discount)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>
      ${Number(String(invoice.extra_charges || 0).replace(/,/g, '')) > 0 ? `<div><span class="sum-lbl">${escapeHtmlText(invoice.extra_charges_label || 'مصاريف إضافية')}</span><span class="sum-val"><bdi dir="ltr">${escapeHtmlText(invoice.extra_charges || '0')}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>` : ''}
      <div><span class="sum-lbl">${escapeHtmlText(labels.total)}</span><span class="sum-val" style="color:${cfg.primary_color}"><bdi dir="ltr">${escapeHtmlText(invoice.total)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.paid)}</span><span class="sum-val" style="color:#059669"><bdi dir="ltr">${escapeHtmlText(invoice.paid)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>
      ${invoice.allowances ? `<div><span class="sum-lbl">${escapeHtmlText(invoice.allowances_label || 'تخفيضات وسماحات')}</span><span class="sum-val" style="color:#d97706"><bdi dir="ltr">-${escapeHtmlText(invoice.allowances)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>` : ''}
      <div><span class="sum-lbl">${escapeHtmlText(labels.remaining)}</span><span class="sum-val" style="color:#dc2626"><bdi dir="ltr">${escapeHtmlText(invoice.remaining)}</bdi> ${escapeHtmlText(invoice.currency)}</span></div>
    </div>

    ${
      cfg.show_signature
        ? `<div class="sigs">
            <span>${escapeHtmlText(labels.sellerSig)}: ______________________</span>
            <span>${escapeHtmlText(labels.receiverSig)}: ______________________</span>
          </div>`
        : ''
    }

    ${cfg.footer_note ? `<div class="foot">${escapeHtmlText(cfg.footer_note)}</div>` : ''}
  </div>`;

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(labels.invoiceTitle)} ${escapeHtmlText(invoice.invoice_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  ${buildMultiPageSafePrintCss({
    paperSize: resolvedPaper,
    safeTopBottomMm: safeMarginMm,
    safeLeftRightMm: safeMarginMm,
    screenPadY: 18,
    screenPadX: 20,
    screenMaxWidth: '860px',
    bgColor: resolvedBg,
  })}
  html, body {
    font-family: ${resolvedFont};
    color: #0b2142;
    font-size: ${a4Px}px;
    text-align: ${resolvedAlign};
    line-height: 1.5;
  }
  .sheet {
    width: 100%;
    background: ${resolvedBg};
    display: flex;
    flex-direction: column;
  }
  .hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    border-bottom: 3px solid ${cfg.primary_color};
    padding-bottom: 12px;
    margin-bottom: 14px;
    flex-wrap: nowrap;
  }
  .co-block { min-width: 0; flex: 1; }
  .co-name { font-weight: 800; font-size: ${a4Px + 6}px; color: ${cfg.primary_color}; line-height: 1.3; }
  .co-info { font-size: ${a4Px - 1}px; color: #475569; margin-top: 4px; }
  .co-tax { font-size: ${a4Px - 1.5}px; color: #64748b; margin-top: 3px; }
  .meta-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 14px;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 10px;
    padding: 11px 14px;
    margin-bottom: 16px;
    font-size: ${a4Px - 0.5}px;
  }
  @media screen and (max-width: 520px) {
    .meta-bar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .status-pill {
    display: inline-block;
    padding: 2px 9px;
    border-radius: 999px;
    background: ${cfg.accent_color};
    color: #ffffff;
    font-size: ${a4Px - 2}px;
    font-weight: 700;
  }
  table.inv-table { width: 100%; border-collapse: collapse; font-size: ${a4Px - 0.5}px; margin-bottom: 16px; border: 1px solid #cbd5e1; }
  table.inv-table th, table.inv-table td { padding: 8px 10px !important; }
  table.inv-table tbody tr:nth-child(even) td { background: #f8fafc; }
  .summary-grid {
    margin-top: 6px;
    padding: 12px 14px;
    border-radius: 10px;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-inline-start: 5px solid ${cfg.accent_color};
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    gap: 8px;
    font-size: ${a4Px}px;
  }
  @media screen and (max-width: 560px) {
    .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .sum-lbl { color: #64748b; font-size: ${a4Px - 2}px; display: block; margin-bottom: 3px; }
  .sum-val { font-weight: 800; font-variant-numeric: tabular-nums; unicode-bidi: isolate; display: inline-block; }
  .sigs {
    display: flex;
    justify-content: space-between;
    gap: 24px;
    margin-top: 28px;
    padding-top: 12px;
    font-size: ${a4Px - 0.5}px;
    color: #334155;
    font-weight: 600;
  }
  .foot {
    margin-top: 14px;
    border-top: 1.5px dashed #cbd5e1;
    padding-top: 9px;
    text-align: center;
    font-size: ${a4Px - 1.5}px;
    color: #475569;
  }
</style>
</head>
<body>
  ${wrapMultiPageSafeShell(invoiceSheetHtml)}
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}

function buildMonoCardIconSvg(icon: PrintableReportSummaryCard['icon'], strokeColor: string): string {
  const s = strokeColor;
  switch (icon) {
    case 'wallet':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>`;
    case 'trend':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15v3"/><path d="M11 12v6"/><path d="M15 9v9"/><path d="M19 5v13"/><path d="m7 10 4-4 3 3 5-5"/></svg>`;
    case 'bank':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/></svg>`;
    case 'scale':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></svg>`;
    case 'box':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`;
    case 'users':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    case 'doc':
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
    case 'coins':
    default:
      return `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/></svg>`;
  }
}

function buildMonoCompanyEmblemSvg(): string {
  return `<svg width="54" height="54" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M32 6L54 19V45L32 58L10 45V19L32 6Z" stroke="#000000" stroke-width="4"/>
    <path d="M22 42V22H28V36H42V42H22Z" fill="#000000"/>
    <path d="M36 22H44V30H36V22Z" fill="#000000"/>
  </svg>`;
}

function formatDateSlash(iso: string): string {
  const m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
}

/**
 * SINGLE SOURCE OF TRUTH for ALL 13 LEDAR Financial Reports (Print & PDF Preview).
 * Unified Executive Monochrome Black & White A4 Landscape Design:
 * - Company logo + name ONCE ONLY at top-start, centered bold title + diamond ornament, bordered 4-row metadata table
 * - Crisp monochrome KPI summary cards (with primary metric inverted solid black)
 * - Clean grid table with solid black header, section bars, gray subtotals, solid black grand total
 * - ZERO charts, ZERO notes, ZERO signatures, ZERO "internal document" stamps, ZERO duplicate company name!
 */
export function renderReportDocument(
  report: PrintableReportData,
  company: CompanyPrintProfile,
  cfg: ReportPrintConfig,
  options: {
    dir?: 'rtl' | 'ltr';
    autoPrint?: boolean;
  } = {}
): string {
  const dir = options.dir || 'rtl';
  const isRtl = dir === 'rtl';
  const printDateIso = report.printDate || new Date().toISOString().slice(0, 10);
  const printDateDisplay = formatDateSlash(printDateIso);
  const periodDisplay = report.periodLabel || report.subtitle || (isRtl ? `حتى ${printDateDisplay}` : `Up to ${printDateDisplay}`);
  const formCode = report.formCode || 'FR-01';
  const rate = report.exchangeRate && report.exchangeRate > 0 ? report.exchangeRate : 1310;
  const rateFormatted = Math.round(rate).toLocaleString('en-US');
  const currencyMain = report.currencyLabel || (isRtl ? 'دينار عراقي (IQD) / دولار أمريكي (USD)' : 'IQD / USD');
  const rateLine = isRtl ? `سعر الصرف: 1 دولار = ${rateFormatted} دينار عراقي` : `Rate: 1 USD = ${rateFormatted} IQD`;
  const companyDisplayName = company.name || 'LEDAR | ليدار';

  const rawLogoSrc = resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url);
  const logoHtml = rawLogoSrc
    ? `<img src="${escapeHtmlText(rawLogoSrc)}" alt="" style="max-height:54px;max-width:68px;object-fit:contain;filter:grayscale(100%) contrast(1.2);display:block;" />`
    : buildMonoCompanyEmblemSvg();

  // Compute cards (up to 4 clean monochrome KPI cards matching the reference design)
  const cards = (report.summaryCards || []).slice(0, 4);
  const anyExplicitHighlight = cards.some((c) => c.highlighted);
  const summaryGridHtml =
    cards.length > 0
      ? `<div class="kpi-row" style="grid-template-columns:repeat(${cards.length}, minmax(0, 1fr))">
          ${cards
            .map((sc, idx) => {
              const isDark = sc.highlighted || (!anyExplicitHighlight && cards.length >= 3 && idx === 2);
              const stroke = isDark ? '#ffffff' : '#000000';
              const iconSvg = buildMonoCardIconSvg(sc.icon || (['coins', 'wallet', 'trend', 'bank'][idx % 4] as PrintableReportSummaryCard['icon']), stroke);

              // Auto-extract USD equivalent if value looks like an IQD amount and usdEquivalent wasn't explicitly set
              let mainValue = sc.value;
              let mainUnit = sc.unit ?? '';
              let usdEq = sc.usdEquivalent ?? '';
              const iqdMatch = String(sc.value || '').trim().match(/^([+-]?[\d,]+(?:\.\d+)?)\s*(?:د\.ع|IQD)$/i);
              if (iqdMatch) {
                mainValue = iqdMatch[1];
                if (!mainUnit) mainUnit = isRtl ? 'دينار عراقي' : 'IQD';
                if (!usdEq) {
                  const num = Number(mainValue.replace(/,/g, ''));
                  if (Number.isFinite(num)) {
                    const usdVal = Math.round(num / rate);
                    usdEq = `${usdVal.toLocaleString('en-US')} USD`;
                  }
                }
              }

              return `<div class="kpi-card ${isDark ? 'kpi-dark' : ''}">
                <div class="kpi-top">
                  <div class="kpi-icon">${iconSvg}</div>
                  <div class="kpi-main">
                    <div class="kpi-lbl">${escapeHtmlText(sc.label)}</div>
                    <div class="kpi-val" dir="ltr">${escapeHtmlText(mainValue)}</div>
                    ${mainUnit ? `<div class="kpi-unit">${escapeHtmlText(mainUnit)}</div>` : ''}
                  </div>
                </div>
                ${
                  usdEq
                    ? `<div class="kpi-eq">
                        <span class="kpi-eq-lbl">${isRtl ? 'ما يعادل' : 'Equivalent'}</span>
                        <span class="kpi-eq-sep">|</span>
                        <span class="kpi-eq-val" dir="ltr">${escapeHtmlText(usdEq)}</span>
                      </div>`
                    : ''
                }
              </div>`;
            })
            .join('')}
        </div>`
      : '';

  const rowKinds = report.rowKinds || [];
  const reportRowsHtml = report.rows
    .map((r, rIdx) => {
      const kind = rowKinds[rIdx] || 'normal';
      const cls =
        kind === 'total'
          ? 'row-total'
          : kind === 'subtotal'
          ? 'row-subtotal'
          : kind === 'section'
          ? 'row-section'
          : 'row-normal';
      const cellsHtml = r
        .map((c, cIdx) => {
          const text = escapeHtmlText(c);
          const isNumericCell =
            kind !== 'section' &&
            /^[+-]?\(?[\d,]+(?:\.\d+)?\)?(?:\s*(?:USD|IQD|د\.ع|\$|%))?$/i.test(String(c ?? '').trim());
          return `<td class="${isNumericCell ? 'num-td' : 'txt-td'}${kind === 'section' && cIdx === 0 ? ' sec-accent' : ''}"${isNumericCell ? ' dir="ltr"' : ''}>${text}</td>`;
        })
        .join('');
      return `<tr class="${cls}">${cellsHtml}</tr>`;
    })
    .join('');

  const repFont = resolveFontFamilyCss(cfg.font_family);
  const reportSheetHtml = `<div class="sheet">
    <div class="hdr-grid">
      <div class="hdr-company">
        ${logoHtml}
        <div class="hdr-company-name">${escapeHtmlText(companyDisplayName)}</div>
      </div>

      <div class="hdr-center">
        <h1 class="hdr-title">${escapeHtmlText(report.title)}</h1>
        <div class="hdr-ornament">
          <span class="hdr-ornament-line"></span>
          <span class="hdr-ornament-diamond"></span>
          <span class="hdr-ornament-line"></span>
        </div>
        <div class="hdr-subtitle">${escapeHtmlText(isRtl ? 'بيانات مالية موحدة' : 'Unified Financial Statement')}</div>
      </div>

      <div>
        <table class="meta-box">
          <tr>
            <td class="meta-k">${isRtl ? 'اسم التقرير:' : 'Report:'}</td>
            <td class="meta-v">${escapeHtmlText(report.title)}</td>
          </tr>
          <tr>
            <td class="meta-k">${isRtl ? 'الفترة المالية:' : 'Period:'}</td>
            <td class="meta-v">${escapeHtmlText(periodDisplay)}</td>
          </tr>
          <tr>
            <td class="meta-k">${isRtl ? 'تاريخ الإصدار:' : 'Issue Date:'}</td>
            <td class="meta-v" dir="ltr">${escapeHtmlText(printDateDisplay)}</td>
          </tr>
          <tr>
            <td class="meta-k">${isRtl ? 'العملة:' : 'Currency:'}</td>
            <td class="meta-v">
              ${escapeHtmlText(currencyMain)}
              <span class="meta-rate">${escapeHtmlText(rateLine)}</span>
            </td>
          </tr>
        </table>
      </div>
    </div>
    <div class="hdr-subline"></div>

    ${summaryGridHtml}

    <table class="rep-table">
      <thead>
        <tr>
          ${report.headers.map((h) => `<th>${escapeHtmlText(h)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${reportRowsHtml}
      </tbody>
    </table>
  </div>`;

  const reportFooterHtml = `<div class="foot">
      <span>${isRtl ? 'نموذج رقم:' : 'Form:'} ${escapeHtmlText(formCode)}</span>
      <span>${isRtl ? 'تقرير مالي — نموذج موحد' : 'Financial Report — Unified Template'}</span>
      <span dir="ltr">${escapeHtmlText(printDateDisplay)}</span>
    </div>`;

  return `<!doctype html>
<html dir="${dir}" lang="${isRtl ? 'ar' : 'en'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(report.title)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  ${buildMultiPageSafePrintCss({
    paperSize: 'A4 landscape',
    safeTopBottomMm: 8,
    safeLeftRightMm: 9,
    screenPadY: 16,
    screenPadX: 20,
    screenMaxWidth: '1120px',
    bgColor: '#ffffff',
  })}
  html, body {
    color: #000000;
    font-family: ${repFont};
    font-size: 12.5px;
    line-height: 1.45;
  }
  .sheet {
    width: 100%;
    background: #ffffff;
    display: flex;
    flex-direction: column;
  }

  /* 1. TOP 3-COLUMN MONOCHROME HEADER */
  .hdr-grid {
    display: grid;
    grid-template-columns: minmax(210px, 1.1fr) minmax(220px, 1.15fr) minmax(250px, 1.15fr);
    align-items: center;
    gap: 16px;
    padding-bottom: 11px;
    border-bottom: 2.5px solid #000000;
  }
  .hdr-subline {
    height: 3px;
    border-bottom: 1px solid #888888;
    margin-bottom: 13px;
  }
  .hdr-company {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .hdr-company-name {
    font-size: 19px;
    font-weight: 900;
    color: #000000;
    line-height: 1.25;
  }
  .hdr-center {
    text-align: center;
  }
  .hdr-title {
    margin: 0;
    font-size: 26px;
    font-weight: 900;
    color: #000000;
    line-height: 1.2;
  }
  .hdr-ornament {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin: 6px auto 4px;
    max-width: 210px;
  }
  .hdr-ornament-line {
    flex: 1;
    height: 1.5px;
    background: #000000;
  }
  .hdr-ornament-diamond {
    width: 7px;
    height: 7px;
    background: #000000;
    transform: rotate(45deg);
    display: inline-block;
  }
  .hdr-subtitle {
    font-size: 13.5px;
    font-weight: 700;
    color: #222222;
  }
  .meta-box {
    width: 100%;
    border-collapse: collapse;
    border: 1px solid #444444;
    font-size: 11px;
  }
  .meta-box td {
    border: 1px solid #888888;
    padding: 4px 8px;
    vertical-align: middle;
  }
  .meta-box td.meta-k {
    font-weight: 800;
    background: #f5f5f5;
    white-space: nowrap;
    width: 34%;
    text-align: start;
  }
  .meta-box td.meta-v {
    font-weight: 600;
    text-align: center;
    background: #ffffff;
  }
  .meta-rate {
    display: block;
    font-size: 10px;
    color: #222222;
    margin-top: 1px;
  }

  /* 2. MONOCHROME KPI SUMMARY CARDS */
  .kpi-row {
    display: grid;
    gap: 11px;
    margin-bottom: 13px;
  }
  .kpi-card {
    border: 1.5px solid #111111;
    border-radius: 10px;
    padding: 9px 12px 8px;
    background: #ffffff;
    color: #000000;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
  }
  .kpi-card.kpi-dark {
    background: #000000;
    color: #ffffff;
    border-color: #000000;
  }
  .kpi-top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .kpi-icon {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .kpi-main {
    flex: 1;
    text-align: center;
    min-width: 0;
  }
  .kpi-lbl {
    font-size: 12px;
    font-weight: 700;
    margin-bottom: 2px;
  }
  .kpi-val {
    font-size: 19px;
    font-weight: 900;
    font-variant-numeric: tabular-nums;
    line-height: 1.2;
  }
  .kpi-unit {
    font-size: 11px;
    font-weight: 600;
    opacity: 0.85;
  }
  .kpi-eq {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding-top: 5px;
    border-top: 1px solid rgba(128, 128, 128, 0.35);
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .kpi-eq-sep {
    opacity: 0.45;
  }

  /* 3. CLEAN GRID DATA TABLE */
  table.rep-table {
    width: 100%;
    border-collapse: collapse;
    border: 1.5px solid #000000;
    font-size: 12px;
  }
  table.rep-table thead th {
    background: #000000;
    color: #ffffff;
    padding: 8px 10px;
    font-weight: 800;
    text-align: center;
    border: 1px solid #222222;
  }
  table.rep-table tbody td {
    padding: 6.5px 10px;
    border: 1px solid #bdbdbd;
    font-variant-numeric: tabular-nums;
    vertical-align: middle;
  }
  table.rep-table td.num-td {
    text-align: center;
    font-weight: 600;
    white-space: nowrap;
  }
  table.rep-table td.txt-td {
    text-align: start;
  }
  table.rep-table tr.row-section td {
    background: #f3f4f6;
    font-weight: 900;
    font-size: 12.5px;
    color: #000000;
    border-top: 1.2px solid #888888;
  }
  table.rep-table tr.row-section td.sec-accent {
    border-inline-start: 4px solid #000000;
  }
  table.rep-table tr.row-subtotal td {
    background: #eaeaea;
    font-weight: 800;
    color: #000000;
    border-top: 1.3px solid #222222;
    border-bottom: 1.3px solid #222222;
  }
  table.rep-table tr.row-total td {
    background: #000000;
    color: #ffffff;
    font-weight: 900;
    font-size: 13px;
    border-color: #000000;
    padding: 8px 10px;
  }

  /* 4. MINIMAL CLEAN FOOTER (NO SIGNATURES, NO NOTES, NO DUPLICATE COMPANY NAME) */
  .foot {
    border-top: 1.5px solid #222222;
    padding-top: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    font-weight: 700;
    color: #222222;
  }
  @media screen and (max-width: 780px) {
    .hdr-grid { grid-template-columns: 1fr; text-align: center; }
    .hdr-company { justify-content: center; }
    .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
  }
</style>
</head>
<body>
  ${wrapMultiPageSafeShell(reportSheetHtml, reportFooterHtml)}
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}

/**
 * SINGLE SOURCE OF TRUTH for dedicated 80mm Thermal POS & Sales Receipts.
 * Driven strictly by the dedicated ThermalPrintConfig tab (never hijacked by A4 external templates).
 */
export function renderThermalSalesReceiptDocument(
  invoice: PrintableInvoiceData,
  company: CompanyPrintProfile,
  cfg: ThermalPrintConfig,
  labels: PrintableInvoiceLabels,
  options: { autoPrint?: boolean } = {}
): string {
  const dir: 'rtl' | 'ltr' = cfg.language === 'en' ? 'ltr' : 'rtl';
  const thermalPx = Math.max(11, fontSizePx(cfg.font_size) - 0.5);
  const logoHtml = cfg.show_logo ? buildConstrainedLogoHtml(company, cfg.primary_color, true) : '';
  const nowTime =
    invoice.invoice_time ||
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const barcodeHtml = cfg.show_barcode ? buildThermalBarcodeSvg(invoice.invoice_number) : '';

  const itemsListHtml = `<div class="t-items">
    ${invoice.lines
      .map(
        (ln) => `<div class="t-item">
          <div class="t-item-name">${escapeHtmlText(ln.name)}</div>
          <div class="t-item-calc">
            <span dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(ln.qty)} × ${escapeHtmlText(ln.price)}</span>
            <strong dir="ltr" style="unicode-bidi:isolate">${escapeHtmlText(ln.total)}</strong>
          </div>
        </div>`
      )
      .join('')}
  </div>`;

  if (cfg.external_template_enabled && cfg.external_template_html?.trim()) {
    const hasStatusToken = /\{\{\s*(status|invoice_status|status_label|payment_status|doc_status)\s*\}\}/i.test(
      cfg.external_template_html
    );
    const logoRawSrc = cfg.show_logo
      ? resolveAbsoluteLogoUrl(company.logo_data_url || company.logo_url) || buildDefaultLedarLogoDataUri(cfg.primary_color)
      : '';
    const effectiveLogoHtml = cfg.show_logo ? logoHtml : '';
    const tFont = resolveFontFamilyCss(cfg.font_family);
    const tBg = cfg.background_color || '#ffffff';
    const tAlign: PrintTextAlign = cfg.text_align || 'start';
    let rendered = renderExternalTemplate(
      cfg.external_template_html,
      {
        company_name: company.name || 'LEDAR | ليدار',
        company_logo: effectiveLogoHtml,
        logo: effectiveLogoHtml,
        brand_logo: effectiveLogoHtml,
        company_phone: cfg.show_company_info ? buildLtrPhoneSpan(company.phone) : '',
        company_address: cfg.show_company_info ? company.address || '' : '',
        company_tax_id: cfg.show_tax_number ? formatLtrIso(company.tax_number || '') : '',
        header_note: cfg.header_note || '',
        header_text: cfg.header_note || '',
        invoice_title: labels.invoiceTitle,
        document_title: labels.invoiceTitle,
        invoice_number: formatLtrIso(invoice.invoice_number),
        invoice_date: formatLtrIso(`${invoice.invoice_date} ${nowTime}`),
        cashier_name: cfg.show_cashier ? invoice.cashier_name || '' : '',
        customer_name: cfg.show_customer ? invoice.customer_name : '',
        branch_name: invoice.branch_name,
        status: invoice.status_label,
        invoice_status: invoice.status_label,
        status_label: invoice.status_label,
        payment_status: invoice.status_label,
        doc_status: invoice.status_label,
        items_list: itemsListHtml,
        items_table: itemsListHtml,
        subtotal: formatLtrIso(`${invoice.subtotal} ${invoice.currency}`),
        discount: formatLtrIso(`${invoice.discount} ${invoice.currency}`),
        total: formatLtrIso(`${invoice.total} ${invoice.currency}`),
        paid: formatLtrIso(`${invoice.paid} ${invoice.currency}`),
        remaining: formatLtrIso(`${invoice.remaining} ${invoice.currency}`),
        payment_method: cfg.show_payment_method ? invoice.payment_method || '' : '',
        barcode_svg: barcodeHtml,
        footer_note: cfg.footer_note || '',
        footer_text: cfg.footer_note || '',
      },
      ['items_list', 'items_table', 'company_logo', 'logo', 'brand_logo', 'barcode_svg', 'company_phone'],
      logoRawSrc
    );
    if (labels.invoiceTitle && !/مبيع|sales/i.test(labels.invoiceTitle)) {
      const safeTitle = escapeHtmlText(labels.invoiceTitle);
      rendered = rendered.replace(
        /(فاتورة\s+مبيعات(\s+ضريبية)?|فاتورة\s+بيع|فواتير\s+المبيعات|Sales\s+Invoice|پسوولەی\s+فرۆشتن)/gi,
        safeTitle
      );
    }
    if (labels.customer && !/عميل|زبون|customer/i.test(labels.customer)) {
      const safeParty = escapeHtmlText(labels.customer);
      rendered = rendered
        .replace(/العميل(\s*[:：])/g, `${safeParty}$1`)
        .replace(/Customer(\s*:)/gi, `${safeParty}$1`);
    }
    if (!hasStatusToken && invoice.status_label) {
      const safeStatus = escapeHtmlText(invoice.status_label);
      rendered = rendered.replace(
        /(مدفوعة جزئياً|مدفوعة جزئيا|مدفوعة بالكامل|مرحّلة|مرحلة|مؤكدة|Partially Paid|Posted|Paid)/gi,
        safeStatus
      );
      if (!rendered.includes(safeStatus)) {
        rendered = `<div class="ledar-invoice-status-strip" style="display:flex;justify-content:flex-end;align-items:center;margin-bottom:6px"><span style="display:inline-block;padding:3px 12px;border-radius:999px;font-size:11.5px;font-weight:800;background:${cfg.primary_color};color:#fff;border:1px solid ${cfg.accent_color}">${escapeHtmlText(
          labels.status
        )}: ${safeStatus}</span></div>${rendered}`;
      }
    }
    const hasThermalHeaderNoteToken = /\{\{\s*(header_note|header_text)\s*\}\}/i.test(
      cfg.external_template_html
    );
    if (cfg.header_note && !hasThermalHeaderNoteToken) {
      rendered = `<div style="text-align:center;font-weight:700;color:${cfg.accent_color || cfg.primary_color};padding:4px 6px;border-bottom:1px dashed #000;margin-bottom:5px;font-size:${Math.max(10.5, thermalPx - 0.5)}px">${escapeHtmlText(
        cfg.header_note
      )}</div>${rendered}`;
    }
    const tCustomCss = buildExternalCustomizerCss({
      primaryColor: cfg.primary_color,
      accentColor: cfg.accent_color || '#0d9488',
      bgColor: tBg,
      fontFamily: tFont,
      fontPx: thermalPx,
      textAlign: tAlign,
      marginMm: 2,
      showLogo: cfg.show_logo,
      isThermal: true,
    });
    return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(invoice.invoice_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: 80mm auto; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body { margin: 0 !important; padding: 0 !important; width: 100%; background: ${tBg}; color: #000; overflow-x: hidden; font-family: ${tFont}; font-size: ${thermalPx}px; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  .ledar-ext-thermal-shell { width: 80mm; max-width: 100%; margin: 0 auto; padding: 3.5mm 4mm; background: ${tBg}; }
  .t-items { border-bottom: 1.5px dashed #000; padding-bottom: 6px; margin-bottom: 6px; display: flex; flex-direction: column; gap: 6px; }
  .t-item { border-bottom: 1px dotted #94a3b8; padding-bottom: 4px; }
  .t-item:last-child { border-bottom: none; padding-bottom: 0; }
  .t-item-name { font-weight: 800; word-break: break-word; }
  .t-item-calc { display: flex; justify-content: space-between; margin-top: 2px; font-variant-numeric: tabular-nums; }
  ${tCustomCss}
</style>
</head>
<body><div class="ledar-ext-thermal-shell">${rendered}<div style="height:3mm"></div></div>${
      options.autoPrint ? AUTO_PRINT_SCRIPT : ''
    }</body></html>`;
  }

  const phoneHtml = buildLtrPhoneSpan(company.phone);
  const addrHtml = company.address ? `<span>${escapeHtmlText(company.address)}</span>` : '';
  const infoRowHtml =
    cfg.show_company_info && (phoneHtml || addrHtml)
      ? `<div class="t-sub">${[phoneHtml, addrHtml].filter(Boolean).join(' • ')}</div>`
      : '';
  const builtInTFont = resolveFontFamilyCss(cfg.font_family);
  const builtInTBg = cfg.background_color || '#ffffff';
  const builtInTAlign: PrintTextAlign = cfg.text_align || 'start';

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(invoice.invoice_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: 80mm auto; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: ${builtInTBg};
    color: #000000;
    overflow-x: hidden;
    font-family: ${builtInTFont};
    font-size: ${thermalPx}px;
    text-align: ${builtInTAlign};
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .thermal-roll {
    width: 80mm;
    max-width: 100%;
    margin: 0 auto;
    padding: 3.5mm 4mm;
    background: ${builtInTBg};
    color: #000000;
    line-height: 1.45;
  }
  .t-head { text-align: center; border-bottom: 1.5px dashed ${cfg.primary_color}; padding-bottom: 8px; margin-bottom: 8px; }
  .t-co { font-weight: 900; font-size: ${thermalPx + 2.5}px; color: ${cfg.primary_color}; word-break: break-word; }
  .t-sub { font-size: ${Math.max(10, thermalPx - 1)}px; color: #1e293b; margin-top: 2px; word-break: break-word; }
  .t-hdr-note { font-size: ${Math.max(10.5, thermalPx - 0.5)}px; font-weight: 700; color: ${cfg.accent_color || cfg.primary_color}; margin-top: 4px; padding: 3px 6px; border-top: 1px dotted #94a3b8; }
  .t-meta { border-bottom: 1px dashed #000; padding-bottom: 7px; margin-bottom: 7px; display: flex; flex-direction: column; gap: 3px; font-size: ${Math.max(10.5, thermalPx - 0.5)}px; }
  .t-kv { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .t-items { border-bottom: 1.5px dashed #000; padding-bottom: 7px; margin-bottom: 7px; display: flex; flex-direction: column; gap: 6px; }
  .t-item { border-bottom: 1px dotted #94a3b8; padding-bottom: 5px; }
  .t-item:last-child { border-bottom: none; padding-bottom: 0; }
  .t-item-name { font-weight: 800; color: #000; word-break: break-word; }
  .t-item-calc { display: flex; justify-content: space-between; align-items: center; margin-top: 2px; font-size: ${Math.max(10.5, thermalPx - 0.5)}px; font-variant-numeric: tabular-nums; }
  .t-totals { display: flex; flex-direction: column; gap: 4px; font-variant-numeric: tabular-nums; }
  .t-grand { display: flex; justify-content: space-between; align-items: center; font-weight: 900; font-size: ${thermalPx + 2}px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 5px 0; margin: 3px 0; }
  .t-foot { margin-top: 9px; border-top: 1px dashed #000; padding-top: 7px; text-align: center; font-size: ${Math.max(10, thermalPx - 1)}px; font-weight: 600; color: #000; }
  .t-cut-feed { height: 3mm; }
</style>
</head>
<body>
  <div class="thermal-roll">
    <div class="t-head">
      ${logoHtml ? `<div style="display:flex;justify-content:center;margin-bottom:5px">${logoHtml}</div>` : ''}
      <div class="t-co">${escapeHtmlText(company.name)}</div>
      ${infoRowHtml}
      ${cfg.show_tax_number && company.tax_number ? `<div class="t-sub" dir="ltr" style="unicode-bidi:isolate">TAX: ${escapeHtmlText(company.tax_number)}</div>` : ''}
      ${cfg.header_note ? `<div class="t-hdr-note">${escapeHtmlText(cfg.header_note)}</div>` : ''}
    </div>
    <div class="t-meta">
      <div class="t-kv"><span>${escapeHtmlText(labels.invoiceNumber)}:</span><strong dir="ltr">${escapeHtmlText(invoice.invoice_number)}</strong></div>
      <div class="t-kv"><span>${escapeHtmlText(labels.date)}:</span><span dir="ltr">${escapeHtmlText(invoice.invoice_date)} ${escapeHtmlText(nowTime)}</span></div>
      ${cfg.show_cashier && invoice.cashier_name ? `<div class="t-kv"><span>${escapeHtmlText(labels.cashier || 'الكاشير')}:</span><span>${escapeHtmlText(invoice.cashier_name)}</span></div>` : ''}
      ${cfg.show_customer ? `<div class="t-kv"><span>${escapeHtmlText(labels.customer)}:</span><span>${escapeHtmlText(invoice.customer_name)}</span></div>` : ''}
      <div class="t-kv"><span>${escapeHtmlText(labels.branch)}:</span><span>${escapeHtmlText(invoice.branch_name)}</span></div>
      <div class="t-kv"><span>${escapeHtmlText(labels.status)}:</span><strong>${escapeHtmlText(invoice.status_label)}</strong></div>
    </div>
    ${itemsListHtml}
    <div class="t-totals">
      <div class="t-kv"><span>${escapeHtmlText(labels.subtotal)}</span><span dir="ltr">${escapeHtmlText(invoice.subtotal)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div class="t-kv"><span>${escapeHtmlText(labels.discount)}</span><span dir="ltr">${escapeHtmlText(invoice.discount)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div class="t-grand"><span>${escapeHtmlText(labels.total)}</span><span dir="ltr">${escapeHtmlText(invoice.total)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div class="t-kv" style="font-weight:700"><span>${escapeHtmlText(labels.paid)}</span><span dir="ltr">${escapeHtmlText(invoice.paid)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div class="t-kv" style="font-weight:700"><span>${escapeHtmlText(labels.remaining)}</span><span dir="ltr">${escapeHtmlText(invoice.remaining)} ${escapeHtmlText(invoice.currency)}</span></div>
      ${cfg.show_payment_method && invoice.payment_method ? `<div class="t-kv"><span>${escapeHtmlText(labels.paymentMethod || 'طريقة الدفع')}:</span><strong>${escapeHtmlText(invoice.payment_method)}</strong></div>` : ''}
    </div>
    ${barcodeHtml}
    ${cfg.footer_note ? `<div class="t-foot">${escapeHtmlText(cfg.footer_note)}</div>` : ''}
    <div class="t-cut-feed"></div>
  </div>
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}

/**
 * SINGLE SOURCE OF TRUTH for 80mm Thermal Receipt & Payment Vouchers.
 */
export function renderThermalVoucherDocument(
  voucher: PrintableVoucherThermalData,
  company: CompanyPrintProfile,
  cfg: ThermalPrintConfig,
  labels: PrintableVoucherThermalLabels,
  options: { dir?: 'rtl' | 'ltr'; autoPrint?: boolean } = {}
): string {
  const dir = options.dir || (cfg.language === 'en' ? 'ltr' : 'rtl');
  const px = Math.max(11, fontSizePx(cfg.font_size) - 0.5);
  const logoHtml = cfg.show_logo ? buildConstrainedLogoHtml(company, cfg.primary_color, true) : '';
  const nowTime =
    voucher.voucher_time ||
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const barcodeHtml = cfg.show_barcode ? buildThermalBarcodeSvg(voucher.voucher_number) : '';
  const phoneHtml = buildLtrPhoneSpan(company.phone);
  const addrHtml = company.address ? `<span>${escapeHtmlText(company.address)}</span>` : '';
  const infoRowHtml =
    cfg.show_company_info && (phoneHtml || addrHtml)
      ? `<div class="t-sub">${[phoneHtml, addrHtml].filter(Boolean).join(' • ')}</div>`
      : '';

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(voucher.voucher_type_label)} ${escapeHtmlText(voucher.voucher_number)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: 80mm auto; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: #ffffff;
    color: #000000;
    overflow-x: hidden;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    font-size: ${px}px;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .thermal-roll { width: 80mm; max-width: 100%; margin: 0 auto; padding: 3.5mm 4mm; line-height: 1.45; }
  .t-head { text-align: center; border-bottom: 1.5px dashed #000; padding-bottom: 8px; margin-bottom: 8px; }
  .t-co { font-weight: 900; font-size: ${px + 2.5}px; }
  .t-type { font-weight: 800; font-size: ${px + 1}px; margin-top: 3px; }
  .t-sub { font-size: ${Math.max(10, px - 1)}px; color: #1e293b; margin-top: 2px; }
  .t-meta { border-bottom: 1px dashed #000; padding-bottom: 7px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 3px; }
  .t-kv { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .t-amount { text-align: center; border: 1.5px solid #000; border-radius: 6px; padding: 8px; margin: 8px 0; font-weight: 900; font-size: ${px + 3}px; font-variant-numeric: tabular-nums; }
  .t-desc { font-size: ${Math.max(10.5, px - 0.5)}px; padding: 4px 0; }
  .t-foot { margin-top: 9px; border-top: 1px dashed #000; padding-top: 7px; text-align: center; font-size: ${Math.max(10, px - 1)}px; font-weight: 600; }
  .t-cut-feed { height: 3mm; }
</style>
</head>
<body>
  <div class="thermal-roll">
    <div class="t-head">
      ${logoHtml ? `<div style="display:flex;justify-content:center;margin-bottom:5px">${logoHtml}</div>` : ''}
      <div class="t-co">${escapeHtmlText(company.name)}</div>
      <div class="t-type">${escapeHtmlText(voucher.voucher_type_label)}</div>
      ${infoRowHtml}
    </div>
    <div class="t-meta">
      <div class="t-kv"><span>${escapeHtmlText(labels.voucherNumber)}:</span><strong dir="ltr">${escapeHtmlText(voucher.voucher_number)}</strong></div>
      <div class="t-kv"><span>${escapeHtmlText(labels.date)}:</span><span dir="ltr">${escapeHtmlText(voucher.voucher_date)} ${escapeHtmlText(nowTime)}</span></div>
      ${cfg.show_cashier && voucher.cashier_name ? `<div class="t-kv"><span>${escapeHtmlText(labels.cashier)}:</span><span>${escapeHtmlText(voucher.cashier_name)}</span></div>` : ''}
      <div class="t-kv"><span>${escapeHtmlText(labels.party)}:</span><span>${escapeHtmlText(voucher.party_name)}</span></div>
      <div class="t-kv"><span>${escapeHtmlText(labels.cashAccount)}:</span><span>${escapeHtmlText(voucher.cash_account_name)}</span></div>
      ${voucher.status_label ? `<div class="t-kv"><span>${escapeHtmlText(labels.status)}:</span><strong>${escapeHtmlText(voucher.status_label)}</strong></div>` : ''}
    </div>
    <div class="t-amount" dir="ltr">${escapeHtmlText(voucher.amount)} ${escapeHtmlText(voucher.currency)}</div>
    ${voucher.description ? `<div class="t-desc"><strong>${escapeHtmlText(labels.description)}:</strong> ${escapeHtmlText(voucher.description)}</div>` : ''}
    ${barcodeHtml}
    ${cfg.footer_note ? `<div class="t-foot">${escapeHtmlText(cfg.footer_note)}</div>` : ''}
    <div class="t-cut-feed"></div>
  </div>
  ${options.autoPrint ? AUTO_PRINT_SCRIPT : ''}
</body>
</html>`;
}
