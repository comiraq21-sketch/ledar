import { emitToast } from '../context/ToastContext';
import { buildXlsxBlob, type XlsxReportMeta, type XlsxRowKind } from './xlsxBuilder';
import { AUTO_PRINT_SCRIPT, PRINT_GOOGLE_FONTS_LINK, printHtmlDocument } from './printPageShell';
import {
  getStoredCompanyProfile,
  getStoredPrintSettings,
  type PrintableReportSummaryCard,
  renderReportDocument,
} from './printRenderer';

export interface PrintReportOptions {
  subtitle?: string;
  periodLabel?: string;
  exchangeRate?: number;
  currencyLabel?: string;
  formCode?: string;
  statusBadge?: string;
  summaryCards?: PrintableReportSummaryCard[];
  rowKinds?: XlsxRowKind[];
}

export function exportTableToExcel(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  meta?: XlsxReportMeta
): void {
  const baseName = filename.replace(/\.(csv|xlsx)$/i, '');
  const finalName = `${baseName}.xlsx`;
  const blob = buildXlsxBlob(meta?.title || 'LEDAR', headers, rows, meta);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  emitToast({
    kind: 'success',
    title: 'تم تصدير ملف Excel بنجاح',
    message: finalName,
  });
}

function formatPrintAmount(rawNum: string): string {
  const cleaned = rawNum.replace(/,/g, '').trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return rawNum;
  const hasRealDecimals = Math.abs(num - Math.trunc(num)) > 1e-9;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: hasRealDecimals ? 2 : 0,
    maximumFractionDigits: hasRealDecimals ? 2 : 0,
  });
}

function formatPrintCell(val: string | number | null | undefined, dir: 'rtl' | 'ltr'): string | number | null | undefined {
  if (val == null) return val;
  const s = String(val).trim();
  if (!s) return s;

  // Match "1000000.00 IQD" or "1,000,000.00 IQD" or "-500.00 USD"
  const m = s.match(/^([+-]?)\s*([\d,]+(?:\.\d+)?)\s*(IQD|USD|د\.ع|\$)$/i);
  if (m) {
    const sign = m[1] || '';
    const formatted = formatPrintAmount(m[2]);
    const curr = m[3].toUpperCase();
    if (curr === 'USD' || curr === '$') {
      return `${sign}$${formatted}`;
    }
    return dir === 'rtl' ? `${sign}${formatted} د.ع` : `${sign}${formatted} IQD`;
  }

  // Pure decimal string like "1000000.00" (leave document numbers / dates untouched)
  if (/^[+-]?\d+\.\d{2}$/.test(s)) {
    return formatPrintAmount(s);
  }
  return val;
}

export function buildFormattedReportHtml(
  title: string,
  companyName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  dir: 'rtl' | 'ltr' = 'rtl',
  options: PrintReportOptions & { autoPrint?: boolean } = {}
): string {
  const repCfg = getStoredPrintSettings().report;
  const company = getStoredCompanyProfile(companyName);
  const formattedRows = rows.map((row) => row.map((cell) => formatPrintCell(cell, dir)));
  return renderReportDocument(
    {
      title,
      subtitle: options.subtitle,
      periodLabel: options.periodLabel,
      exchangeRate: options.exchangeRate,
      currencyLabel: options.currencyLabel,
      formCode: options.formCode,
      statusBadge: options.statusBadge,
      summaryCards: options.summaryCards,
      headers,
      rows: formattedRows,
      rowKinds: options.rowKinds,
      printDate: new Date().toISOString().slice(0, 10),
      pageLabel: dir === 'rtl' ? 'صفحة 1 من 1' : 'Page 1 of 1',
    },
    { ...company, name: companyName || company.name },
    repCfg,
    { dir, autoPrint: Boolean(options.autoPrint) }
  );
}

export function printTableReport(
  title: string,
  companyName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  dir: 'rtl' | 'ltr' = 'rtl',
  options: PrintReportOptions = {}
): void {
  const html = buildFormattedReportHtml(title, companyName, headers, rows, dir, {
    ...options,
    autoPrint: true,
  });
  printHtmlDocument(html, 'width=1160,height=780');
}

export function exportTableToPdf(
  title: string,
  companyName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  dir: 'rtl' | 'ltr' = 'rtl',
  options: PrintReportOptions = {}
): void {
  const html = buildFormattedReportHtml(title, companyName, headers, rows, dir, {
    ...options,
    autoPrint: false,
  });
  // Open live A4 Landscape preview window for instant Save-as-PDF AND download standalone HTML
  const win = window.open('', '_blank', 'width=1160,height=780');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  }
  const safeName = `${title.replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`;
  const blob = new Blob(['\uFEFF' + html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  emitToast({
    kind: 'success',
    title: 'تم تجهيز التقرير للطباعة / PDF بنجاح',
    message: title,
  });
}

export function printBarcodeLabel(
  product: { code: string; name: string; barcode?: string | null; retail_price_iqd: string },
  companyName: string,
  currencyLabel: string
): void {
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const codeText = product.barcode || product.code;
  const priceText = Number(product.retail_price_iqd || 0).toLocaleString('en-US');
  const html = `<!doctype html>
<html dir="rtl">
<head>
<meta charset="utf-8" />
<title>${esc(product.code)}</title>
${PRINT_GOOGLE_FONTS_LINK}
<style>
  @page { size: 58mm 38mm; margin: 0 !important; }
  * { box-sizing: border-box; }
  html, body {
    width: 58mm;
    height: 38mm;
    margin: 0 !important;
    padding: 2.5mm !important;
    overflow: hidden;
    background: #ffffff;
    font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif;
    text-align: center;
    color: #0b2142;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .box { border: 1.2px solid #0b2142; border-radius: 5px; padding: 3px 5px; width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 2px; }
  .co { font-size: 8.5px; color: #475569; }
  .name { font-size: 10.5px; font-weight: 800; line-height: 1.2; }
  .bars { font-family: monospace; letter-spacing: 1.5px; font-size: 11px; font-weight: 700; padding: 2px 4px; background: #f1f5f9; border-radius: 3px; direction: ltr; }
  .price { font-size: 12px; font-weight: 800; color: #0d9488; direction: ltr; }
</style>
</head>
<body>
  <div class="box">
    <div class="co">${esc(companyName)}</div>
    <div class="name">${esc(product.name)}</div>
    <div class="bars">|||| ${esc(codeText)} ||||</div>
    <div class="price">${priceText} ${esc(currencyLabel)}</div>
  </div>
  ${AUTO_PRINT_SCRIPT}
</body>
</html>`;
  printHtmlDocument(html, 'width=420,height=320');
}
