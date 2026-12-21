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
  const esc = (v: string | number | null | undefined) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const html = `<!doctype html>
<html dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<style>
  body { font-family: 'IBM Plex Sans Arabic', 'Inter', Arial, sans-serif; margin: 24px; color: #0b2142; }
  .hdr { display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #0b2142; padding-bottom:12px; margin-bottom:18px; }
  .brand { font-size:20px; font-weight:800; color:#0b2142; }
  .sub { font-size:13px; color:#475569; margin-top:4px; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th { background:#0b2142; color:#fff; padding:9px 10px; text-align:start; font-weight:700; }
  td { border-bottom:1px solid #e2e8f0; padding:8px 10px; }
  tr:nth-child(even) td { background:#f8fafc; }
  @media print { body { margin: 10mm; } }
</style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">LEDAR | ليدار — ${esc(companyName)}</div>
      <div class="sub">${esc(title)}</div>
    </div>
    <div class="sub" dir="ltr">${new Date().toISOString().slice(0, 10)}</div>
  </div>
  <table>
    <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>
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
