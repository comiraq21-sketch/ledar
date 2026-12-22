import {
  buildExternalPreviewDocument,
  renderExternalTemplate,
} from './externalPrintTemplates';

export function exportTableToExcel(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): void {
  const escapeCell = (val: string | number | null | undefined): string => {
    const s = val == null ? '' : String(val);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ];
  // UTF-8 BOM ensures Arabic & Kurdish open cleanly in Microsoft Excel
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function printTableReport(
  title: string,
  companyName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  dir: 'rtl' | 'ltr' = 'rtl'
): void {
  const win = window.open('', '_blank', 'width=980,height=720');
  if (!win) return;
  let rep = {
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
    footer_note: 'LEDAR | ليدار',
    external_template_enabled: false,
    external_template_html: '',
    external_template_name: '',
  };
  try {
    const raw = localStorage.getItem('ledar_print_settings');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.report) rep = { ...rep, ...parsed.report };
    }
  } catch {
    // use defaults
  }
  const fontPx = rep.font_size === 'sm' ? 11.5 : rep.font_size === 'lg' ? 14 : 12.5;
  const esc = (v: string | number | null | undefined) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const tableHtml = `<table>
    <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>`;

  if (rep.external_template_enabled && rep.external_template_html?.trim()) {
    const logoHtml = `<div style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;background:${rep.primary_color};color:#fff;font-weight:900;font-size:13px">LEDAR <span style="color:#e2b75b">| ليدار</span></div>`;
    const rendered = renderExternalTemplate(rep.external_template_html, {
      company_name: companyName,
      company_logo: rep.show_logo ? logoHtml : '',
      company_phone: '',
      company_address: '',
      report_title: title,
      header_note: rep.header_note || '',
      print_date: new Date().toISOString().slice(0, 10),
      table_html: tableHtml,
      footer_note: rep.footer_note || 'LEDAR | ليدار',
      page_number: '1 / 1',
    });
    const extDoc = buildExternalPreviewDocument(rendered, dir, title, Number(rep.margin_mm) || 12, true);
    win.document.open();
    win.document.write(extDoc);
    win.document.close();
    return;
  }
  const html = `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<style>
  @page { margin: ${Number(rep.margin_mm) || 12}mm; }
  body { font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; margin: 18px; color: #0b2142; font-size: ${fontPx}px; }
  .hdr { display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid ${rep.primary_color}; padding-bottom:12px; margin-bottom:16px; }
  .brand { font-size:${fontPx + 6}px; font-weight:800; color:${rep.primary_color}; }
  .sub { font-size:${fontPx}px; color:${rep.accent_color}; font-weight:700; margin-top:4px; }
  table { width:100%; border-collapse:collapse; font-size:${fontPx - 0.5}px; }
  th { background:${rep.primary_color}; color:#fff; padding:9px 10px; text-align:start; font-weight:700; }
  td { border-bottom:1px solid #e2e8f0; padding:8px 10px; }
  tr:nth-child(even) td { background:#f8fafc; }
  .foot { margin-top:18px; border-top:1px dashed #cbd5e1; padding-top:8px; display:flex; justify-content:space-between; color:#475569; font-size:${fontPx - 1}px; }
</style>
</head>
<body>
  ${rep.show_header ? `<div class="hdr">
    <div>
      <div class="brand">${rep.show_logo ? 'LEDAR | ليدار — ' : ''}${esc(companyName)}</div>
      <div class="sub">${esc(title)}</div>
      ${rep.header_note ? `<div style="font-size:11.5px;color:#64748b;margin-top:2px">${esc(rep.header_note)}</div>` : ''}
    </div>
    ${rep.show_print_date ? `<div style="font-size:12px;color:#64748b" dir="ltr">${new Date().toISOString().slice(0, 10)}</div>` : ''}
  </div>` : ''}
  <table>
    <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>
  ${rep.show_footer ? `<div class="foot"><span>${esc(rep.footer_note)}</span>${rep.show_page_numbers ? '<span>1 / 1</span>' : ''}</div>` : ''}
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
}

export function printBarcodeLabel(
  product: { code: string; name: string; barcode?: string | null; retail_price_iqd: string },
  companyName: string,
  currencyLabel: string
): void {
  const win = window.open('', '_blank', 'width=420,height=320');
  if (!win) return;
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const codeText = product.barcode || product.code;
  const priceText = Number(product.retail_price_iqd || 0).toLocaleString('en-US');
  const html = `<!doctype html>
<html dir="rtl">
<head>
<meta charset="utf-8" />
<title>${esc(product.code)}</title>
<style>
  @page { size: 58mm 38mm; margin: 2mm; }
  body { font-family: 'IBM Plex Sans Arabic', Arial, sans-serif; margin: 8px; text-align: center; color: #0b2142; }
  .box { border: 1.5px solid #0b2142; border-radius: 8px; padding: 10px; max-width: 240px; margin: auto; }
  .co { font-size: 10px; color: #475569; margin-bottom: 4px; }
  .name { font-size: 13px; font-weight: 800; margin-bottom: 6px; }
  .bars { font-family: monospace; letter-spacing: 2px; font-size: 15px; font-weight: 700; padding: 6px 4px; background: #f1f5f9; border-radius: 4px; direction: ltr; }
  .price { margin-top: 8px; font-size: 16px; font-weight: 800; color: #0d9488; direction: ltr; }
</style>
</head>
<body>
  <div class="box">
    <div class="co">${esc(companyName)}</div>
    <div class="name">${esc(product.name)}</div>
    <div class="bars">|||| ${esc(codeText)} ||||</div>
    <div class="price">${priceText} ${esc(currencyLabel)}</div>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
}
