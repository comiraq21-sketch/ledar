import {
  buildExternalPreviewDocument,
  escapeHtmlText,
  inspectTablePlaceholderContext,
  renderExternalTemplate,
} from './externalPrintTemplates';

export interface InvoicePrintConfig {
  template: 'A4' | 'THERMAL_80';
  primary_color: string;
  accent_color: string;
  show_logo: boolean;
  show_company_info: boolean;
  show_tax_number: boolean;
  show_product_image: boolean;
  show_barcode: boolean;
  show_signature: boolean;
  font_size: 'sm' | 'md' | 'lg';
  margin_mm: number;
  columns_order: Array<'code' | 'product' | 'qty' | 'price' | 'total'>;
  footer_note: string;
  language: 'ar' | 'en' | 'ckb';
  external_template_enabled?: boolean;
  external_template_name?: string;
  external_template_html?: string;
}

export interface ReportPrintConfig {
  primary_color: string;
  accent_color: string;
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

export interface PrintSettingsBundle {
  invoice: InvoicePrintConfig;
  report: ReportPrintConfig;
}

export interface CompanyPrintProfile {
  name: string;
  phone?: string;
  address?: string;
  tax_number?: string;
  logo_url?: string | null;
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
  status_label: string;
  customer_name: string;
  branch_name: string;
  warehouse_name?: string;
  currency: string;
  subtotal: string;
  discount: string;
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
  status: string;
  customer: string;
  branch: string;
  currency: string;
  subtotal: string;
  discount: string;
  total: string;
  paid: string;
  remaining: string;
  sellerSig: string;
  receiverSig: string;
  cols: Record<'code' | 'product' | 'qty' | 'price' | 'total', string>;
}

export interface PrintableReportData {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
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
    show_barcode: false,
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
};

export function mergePrintSettings(
  company?: CompanyPrintProfile | null,
  override?: Partial<PrintSettingsBundle> | null
): PrintSettingsBundle {
  const companyPs = (company?.print_settings || {}) as Partial<PrintSettingsBundle>;
  const inv: InvoicePrintConfig = {
    ...DEFAULT_PRINT_SETTINGS.invoice,
    ...(company?.print_template ? { template: company.print_template } : {}),
    ...(company?.invoice_footer_note ? { footer_note: company.invoice_footer_note } : {}),
    ...(companyPs.invoice || {}),
    ...(override?.invoice || {}),
  };
  const rep: ReportPrintConfig = {
    ...DEFAULT_PRINT_SETTINGS.report,
    ...(companyPs.report || {}),
    ...(override?.report || {}),
  };
  return { invoice: inv, report: rep };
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

export function buildConstrainedLogoHtml(
  company: CompanyPrintProfile,
  primaryColor: string,
  compact = false
): string {
  if (company.logo_url) {
    const h = compact ? 30 : 38;
    const maxW = compact ? 96 : 115;
    return `<img src="${escapeHtmlText(company.logo_url)}" alt="${escapeHtmlText(
      company.name
    )}" style="height:${h}px;max-height:${h}px;max-width:${maxW}px;width:auto;object-fit:contain;display:block;flex-shrink:0" />`;
  }
  return `<div style="display:inline-flex;align-items:center;gap:6px;padding:${compact ? '4px 8px' : '6px 11px'};border-radius:10px;background:${primaryColor};color:#ffffff;font-weight:900;font-size:${
    compact ? 11.5 : 13
  }px;letter-spacing:0.4px;white-space:nowrap;flex-shrink:0"><span>LEDAR</span><span style="color:#e2b75b">| ليدار</span></div>`;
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
              const thumb = cfg.show_product_image
                ? `<span style="width:22px;height:22px;border-radius:5px;background:#e2e8f0;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;color:${cfg.primary_color};flex-shrink:0">P</span>`
                : '';
              const bc =
                cfg.show_barcode && (ln.barcode || ln.code)
                  ? `<div style="font-size:10px;color:#64748b;font-family:monospace" dir="ltr">|||| ${escapeHtmlText(
                      ln.barcode || ln.code
                    )}</div>`
                  : '';
              return `<td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;vertical-align:middle"><div style="display:flex;align-items:center;gap:6px">${thumb}<div><div style="font-weight:700">${escapeHtmlText(
                ln.name
              )}</div>${bc}</div></div></td>`;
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

  const itemsTableHtml = `<table>
    <thead>
      <tr>
        ${cfg.columns_order
          .map(
            (c) =>
              `<th style="background:${cfg.primary_color};color:#ffffff;padding:7px 8px;text-align:start;font-weight:700;white-space:nowrap">${escapeHtmlText(
                labels.cols[c]
              )}</th>`
          )
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${buildInvoiceRowsHtml(false)}
    </tbody>
  </table>`;

  // If external imported template is enabled, render it directly with smart single-header table injection!
  if (cfg.external_template_enabled && cfg.external_template_html?.trim()) {
    const ctx = inspectTablePlaceholderContext(cfg.external_template_html, 'items_table');
    const itemsSlotHtml = ctx.insideTable
      ? buildInvoiceRowsHtml(ctx.headerColCount === 6)
      : itemsTableHtml;
    const rendered = renderExternalTemplate(cfg.external_template_html, {
      company_name: company.name || 'LEDAR | ليدار',
      company_logo: logoHtml,
      company_phone: company.phone || '',
      company_address: company.address || '',
      company_tax_id: company.tax_number || '',
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      status: invoice.status_label,
      branch_name: invoice.branch_name,
      customer_name: invoice.customer_name,
      items_table: itemsSlotHtml,
      subtotal: invoice.subtotal,
      discount: invoice.discount,
      total: invoice.total,
      paid: invoice.paid,
      remaining: invoice.remaining,
      currency: invoice.currency,
      footer_note: cfg.footer_note || '',
      print_date: todayStr,
    });
    return buildExternalPreviewDocument(
      rendered,
      dir,
      `${labels.invoiceTitle} ${invoice.invoice_number}`,
      cfg.margin_mm,
      Boolean(options.autoPrint)
    );
  }

  // Built-in LEDAR Thermal 80mm layout
  if (isThermal) {
    const thermalBody = `<div style="max-width:302px;margin:0 auto;padding:12px;font-family:'IBM Plex Sans Arabic','Inter',Arial,sans-serif;font-size:${Math.max(
      10.5,
      px - 1
    )}px;color:#0b2142;background:#ffffff">
      <div style="text-align:center;border-bottom:2px dashed ${cfg.primary_color};padding-bottom:10px;margin-bottom:10px">
        ${logoHtml ? `<div style="display:flex;justify-content:center;margin-bottom:6px">${logoHtml}</div>` : ''}
        <div style="font-weight:800;font-size:${px + 2.5}px;color:${cfg.primary_color}">${escapeHtmlText(company.name)}</div>
        ${
          cfg.show_company_info && (company.phone || company.address)
            ? `<div style="font-size:10.5px;color:#475569;margin-top:2px">${escapeHtmlText(
                [company.phone, company.address].filter(Boolean).join(' • ')
              )}</div>`
            : ''
        }
        ${
          cfg.show_tax_number && company.tax_number
            ? `<div style="font-size:10px;color:#64748b" dir="ltr">TAX: ${escapeHtmlText(company.tax_number)}</div>`
            : ''
        }
      </div>
      <div style="background:#f8fafc;border-radius:6px;padding:7px 8px;margin-bottom:8px;font-size:11px;display:flex;flex-direction:column;gap:3px">
        <div style="display:flex;justify-content:space-between"><strong>${escapeHtmlText(labels.invoiceNumber)}:</strong><span dir="ltr" style="font-weight:700">${escapeHtmlText(invoice.invoice_number)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>${escapeHtmlText(labels.date)}:</strong><span dir="ltr">${escapeHtmlText(invoice.invoice_date)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>${escapeHtmlText(labels.status)}:</strong><span>${escapeHtmlText(invoice.status_label)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>${escapeHtmlText(labels.customer)}:</strong><span>${escapeHtmlText(invoice.customer_name)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>${escapeHtmlText(labels.branch)}:</strong><span>${escapeHtmlText(invoice.branch_name)}</span></div>
      </div>
      <div style="border-top:1px dashed #64748b;border-bottom:1px dashed #64748b;padding:6px 0;margin-bottom:8px">
        ${invoice.lines
          .map(
            (ln) =>
              `<div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:5px;font-size:11.5px"><div><strong>${escapeHtmlText(
                ln.name
              )}</strong><div style="font-size:10px;color:#64748b" dir="ltr">${escapeHtmlText(ln.qty)} × ${escapeHtmlText(
                ln.price
              )}</div></div><strong dir="ltr" style="white-space:nowrap">${escapeHtmlText(ln.total)}</strong></div>`
          )
          .join('')}
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;font-size:12px">
        <div style="display:flex;justify-content:space-between"><span>${escapeHtmlText(labels.subtotal)}</span><span dir="ltr">${escapeHtmlText(invoice.subtotal)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div style="display:flex;justify-content:space-between"><span>${escapeHtmlText(labels.discount)}</span><span dir="ltr">${escapeHtmlText(invoice.discount)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13.5px;border-top:1.5px solid ${cfg.accent_color};padding-top:5px;margin-top:2px"><span>${escapeHtmlText(labels.total)}</span><span dir="ltr">${escapeHtmlText(invoice.total)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div style="display:flex;justify-content:space-between;color:#059669;font-weight:700"><span>${escapeHtmlText(labels.paid)}</span><span dir="ltr">${escapeHtmlText(invoice.paid)} ${escapeHtmlText(invoice.currency)}</span></div>
        <div style="display:flex;justify-content:space-between;color:#dc2626;font-weight:700"><span>${escapeHtmlText(labels.remaining)}</span><span dir="ltr">${escapeHtmlText(invoice.remaining)} ${escapeHtmlText(invoice.currency)}</span></div>
      </div>
      ${
        cfg.footer_note
          ? `<div style="margin-top:10px;border-top:1px dashed #cbd5e1;padding-top:7px;text-align:center;font-size:10.5px;color:#475569">${escapeHtmlText(
              cfg.footer_note
            )}</div>`
          : ''
      }
    </div>`;
    return `<!doctype html><html dir="${dir}"><head><meta charset="utf-8" /><title>${escapeHtmlText(
      invoice.invoice_number
    )}</title><style>@page{size:80mm auto;margin:3mm;}html,body{margin:0;padding:0;background:#fff;}</style></head><body>${thermalBody}${
      options.autoPrint ? '<script>window.onload=function(){window.print();};</script>' : ''
    }</body></html>`;
  }

  // Built-in LEDAR A4 layout — IDENTICAL between Settings Preview and Actual Invoice Print/PDF!
  const companyInfoLine = [company.phone, company.address].filter(Boolean).join(' • ');
  const branchText = invoice.warehouse_name
    ? `${invoice.branch_name} — ${invoice.warehouse_name}`
    : invoice.branch_name;

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(labels.invoiceTitle)} ${escapeHtmlText(invoice.invoice_number)}</title>
<style>
  @page { size: A4; margin: ${Number(cfg.margin_mm) || 14}mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    color: #0b2142;
    font-size: ${px}px;
  }
  .sheet {
    padding: ${options.autoPrint ? '4px' : `${Math.max(14, (Number(cfg.margin_mm) || 14) + 4)}px`};
    background: #ffffff;
    max-width: 100%;
  }
  .hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    border-bottom: 2.5px solid ${cfg.primary_color};
    padding-bottom: 12px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .co-block { min-width: 0; flex: 1; }
  .co-name { font-weight: 800; font-size: ${px + 4.5}px; color: ${cfg.primary_color}; line-height: 1.3; }
  .co-info { font-size: 11.5px; color: #475569; margin-top: 3px; }
  .co-tax { font-size: 11px; color: #64748b; margin-top: 2px; }
  .meta-bar {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
    gap: 8px 14px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 9px;
    padding: 10px 12px;
    margin-bottom: 14px;
    font-size: ${px - 0.5}px;
  }
  .status-pill {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    background: ${cfg.accent_color};
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
  }
  table { width: 100%; border-collapse: collapse; font-size: ${px - 0.5}px; margin-bottom: 14px; border: 1px solid #e2e8f0; }
  tr:nth-child(even) td { background: #f8fafc; }
  .summary-grid {
    margin-top: 12px;
    padding: 11px 14px;
    border-radius: 9px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-inline-start: 4px solid ${cfg.accent_color};
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 10px;
    font-size: ${px}px;
  }
  .sum-lbl { color: #64748b; font-size: 11px; display: block; margin-bottom: 2px; }
  .sum-val { font-weight: 800; font-variant-numeric: tabular-nums; }
  .sigs {
    display: flex;
    justify-content: space-between;
    gap: 20px;
    margin-top: 26px;
    padding-top: 10px;
    font-size: 12px;
    color: #475569;
  }
  .foot {
    margin-top: 16px;
    border-top: 1px dashed #cbd5e1;
    padding-top: 9px;
    text-align: center;
    font-size: 11.5px;
    color: #475569;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div class="co-block">
        <div class="co-name">${escapeHtmlText(company.name || 'LEDAR | ليدار')}</div>
        ${cfg.show_company_info && companyInfoLine ? `<div class="co-info">${escapeHtmlText(companyInfoLine)}</div>` : ''}
        ${cfg.show_tax_number && company.tax_number ? `<div class="co-tax" dir="ltr">TAX: ${escapeHtmlText(company.tax_number)}</div>` : ''}
      </div>
      ${logoHtml ? `<div style="flex-shrink:0">${logoHtml}</div>` : ''}
    </div>

    <div class="meta-bar">
      <div><strong>${escapeHtmlText(labels.invoiceNumber)}:</strong> <span dir="ltr" style="font-weight:800;color:${cfg.primary_color}">${escapeHtmlText(invoice.invoice_number)}</span></div>
      <div><strong>${escapeHtmlText(labels.date)}:</strong> <span dir="ltr">${escapeHtmlText(invoice.invoice_date)}</span></div>
      <div><strong>${escapeHtmlText(labels.status)}:</strong> <span class="status-pill">${escapeHtmlText(invoice.status_label)}</span></div>
      <div><strong>${escapeHtmlText(labels.customer)}:</strong> ${escapeHtmlText(invoice.customer_name)}</div>
      <div><strong>${escapeHtmlText(labels.branch)}:</strong> ${escapeHtmlText(branchText)}</div>
      <div><strong>${escapeHtmlText(labels.currency)}:</strong> <span dir="ltr">${escapeHtmlText(invoice.currency)}</span></div>
    </div>

    ${itemsTableHtml}

    <div class="summary-grid">
      <div><span class="sum-lbl">${escapeHtmlText(labels.subtotal)}</span><span class="sum-val" dir="ltr">${escapeHtmlText(invoice.subtotal)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.discount)}</span><span class="sum-val" dir="ltr">${escapeHtmlText(invoice.discount)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.total)}</span><span class="sum-val" style="color:${cfg.primary_color}" dir="ltr">${escapeHtmlText(invoice.total)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.paid)}</span><span class="sum-val" style="color:#059669" dir="ltr">${escapeHtmlText(invoice.paid)} ${escapeHtmlText(invoice.currency)}</span></div>
      <div><span class="sum-lbl">${escapeHtmlText(labels.remaining)}</span><span class="sum-val" style="color:#dc2626" dir="ltr">${escapeHtmlText(invoice.remaining)} ${escapeHtmlText(invoice.currency)}</span></div>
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
  </div>
  ${options.autoPrint ? '<script>window.onload=function(){window.print();};</script>' : ''}
</body>
</html>`;
}

/**
 * SINGLE SOURCE OF TRUTH for Reports, Statements & Vouchers rendering (Built-in & External Template).
 * Used identically by PrintStudioView live preview and printTableReport across the entire app!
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
  const px = fontSizePx(cfg.font_size);
  const printDate = report.printDate || new Date().toISOString().slice(0, 10);
  const pageLabel = report.pageLabel || '1 / 1';
  const logoHtml = cfg.show_logo ? buildConstrainedLogoHtml(company, cfg.primary_color, false) : '';

  const reportRowsHtml = report.rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (c) =>
              `<td style="border-bottom:1px solid #e2e8f0;padding:7px 10px;font-variant-numeric:tabular-nums">${escapeHtmlText(
                c
              )}</td>`
          )
          .join('')}</tr>`
    )
    .join('');

  const tableHtml = `<table>
    <thead>
      <tr>
        ${report.headers
          .map(
            (h) =>
              `<th style="background:${cfg.primary_color};color:#ffffff;padding:8px 10px;text-align:start;font-weight:700">${escapeHtmlText(
                h
              )}</th>`
          )
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${reportRowsHtml}
    </tbody>
  </table>`;

  if (cfg.external_template_enabled && cfg.external_template_html?.trim()) {
    const repCtx = inspectTablePlaceholderContext(cfg.external_template_html, 'table_html');
    const rendered = renderExternalTemplate(cfg.external_template_html, {
      company_name: company.name || 'LEDAR | ليدار',
      company_logo: logoHtml,
      company_phone: company.phone || '',
      company_address: company.address || '',
      report_title: report.title,
      header_note: cfg.header_note || report.subtitle || '',
      print_date: printDate,
      table_html: repCtx.insideTable ? reportRowsHtml : tableHtml,
      footer_note: cfg.footer_note || 'LEDAR | ليدار',
      page_number: pageLabel,
    });
    return buildExternalPreviewDocument(
      rendered,
      dir,
      report.title,
      cfg.margin_mm,
      Boolean(options.autoPrint)
    );
  }

  const companyInfoLine = [company.phone, company.address].filter(Boolean).join(' • ');

  return `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlText(report.title)}</title>
<style>
  @page { size: A4; margin: ${Number(cfg.margin_mm) || 12}mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    color: #0b2142;
    font-size: ${px}px;
  }
  .sheet {
    padding: ${options.autoPrint ? '4px' : `${Math.max(14, (Number(cfg.margin_mm) || 12) + 4)}px`};
    background: #ffffff;
  }
  .hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    border-bottom: 2.5px solid ${cfg.primary_color};
    padding-bottom: 10px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .co-name { font-weight: 800; font-size: ${px + 4}px; color: ${cfg.primary_color}; }
  .rep-title { font-weight: 700; font-size: ${px + 1}px; color: ${cfg.accent_color}; margin-top: 3px; }
  .rep-note { font-size: 11px; color: #64748b; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: ${px - 0.5}px; border: 1px solid #e2e8f0; }
  tr:nth-child(even) td { background: #f8fafc; }
  .foot {
    margin-top: 16px;
    border-top: 1px dashed #cbd5e1;
    padding-top: 8px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: #475569;
  }
</style>
</head>
<body>
  <div class="sheet">
    ${
      cfg.show_header
        ? `<div class="hdr">
            <div style="min-width:0;flex:1">
              <div class="co-name">${escapeHtmlText(company.name || 'LEDAR | ليدار')}</div>
              <div class="rep-title">${escapeHtmlText(report.title)}</div>
              ${companyInfoLine ? `<div class="rep-note">${escapeHtmlText(companyInfoLine)}</div>` : ''}
              ${cfg.header_note ? `<div class="rep-note">${escapeHtmlText(cfg.header_note)}</div>` : ''}
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
              ${logoHtml}
              ${cfg.show_print_date ? `<span style="font-size:11px;color:#64748b" dir="ltr">${escapeHtmlText(printDate)}</span>` : ''}
            </div>
          </div>`
        : ''
    }
    ${tableHtml}
    ${
      cfg.show_footer
        ? `<div class="foot">
            <span>${escapeHtmlText(cfg.footer_note)}</span>
            ${cfg.show_page_numbers ? `<span>${escapeHtmlText(pageLabel)}</span>` : ''}
          </div>`
        : ''
    }
  </div>
  ${options.autoPrint ? '<script>window.onload=function(){window.print();};</script>' : ''}
</body>
</html>`;
}
