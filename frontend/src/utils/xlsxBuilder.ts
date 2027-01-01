/**
 * Pure TypeScript zero-dependency OpenXML (.xlsx) executive report workbook generator.
 * Produces genuine styled .xlsx ZIP archives compatible with Microsoft Excel, LibreOffice, and Google Sheets:
 * - Monochrome Black & White executive layout matching LEDAR unified A4 Landscape reports
 * - Company name (once), black report title banner, period/date/currency metadata row, KPI strip
 * - Solid black table header, bordered cells, section/subtotal/grand-total styling, auto-fitted column widths
 * - Zero charts, zero signature blocks, zero notes
 */

export type XlsxRowKind = 'normal' | 'section' | 'subtotal' | 'total';

export interface XlsxSummaryCard {
  label: string;
  value: string;
  unit?: string;
  usdEquivalent?: string;
  highlighted?: boolean;
}

export interface XlsxReportMeta {
  companyName?: string;
  title?: string;
  subtitle?: string;
  periodLabel?: string;
  printDate?: string;
  currencyLabel?: string;
  exchangeRate?: number;
  formCode?: string;
  summaryCards?: XlsxSummaryCard[];
  rowKinds?: XlsxRowKind[];
  dir?: 'rtl' | 'ltr';
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function xmlEscape(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildZipStore(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = encoder.encode(f.name);
    const dataBytes = encoder.encode(f.content);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function tryParsePureNumber(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  // Only convert formatted monetary/quantity numbers (never codes like "1101" or dates "2026-12-21")
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  if (/^[+-]?\d+\.\d{1,4}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Style indices in styles.xml:
 * 0: Default body cell (bordered, regular 11pt black)
 * 1: Table header / Grand Total (solid black #000000, bold white 11pt, centered)
 * 2: Company Name banner (bold 16pt black, white fill, centered)
 * 3: Report Title banner (bold 14pt white, solid black #000000 fill, centered)
 * 4: Meta bar (regular 10pt black, light gray #F2F2F2 fill, bordered, centered)
 * 5: Section header row (bold 11pt black, #F3F4F6 fill, bordered)
 * 6: Subtotal row (bold 11pt black, #EBEBEB fill, medium top/bottom black border)
 * 7: KPI card normal (bold 10.5pt black, white fill, medium black border, wrapped, centered)
 * 8: KPI card highlighted (bold 10.5pt white, solid black #000000 fill, wrapped, centered)
 * 9: Numeric body cell (#,##0.00 or #,##0, bordered, regular 11pt black, right-aligned)
 * 10: Numeric subtotal cell (bold 11pt black, #EBEBEB fill, medium borders, #,##0)
 * 11: Numeric grand total cell (bold 11pt white, #000000 fill, #,##0)
 */
export function buildXlsxBlob(
  sheetName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
  meta?: XlsxReportMeta
): Blob {
  const safeSheet = (sheetName || 'LEDAR').replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'LEDAR';
  const colCount = Math.max(1, headers.length);
  const lastCol = colLetter(colCount - 1);
  const isRtl = (meta?.dir ?? 'rtl') === 'rtl';

  const colWidths = headers.map((h, ci) => {
    let maxLen = String(h || '').length + 3;
    for (const r of rows) {
      const len = String(r[ci] ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    return Math.min(46, Math.max(14, maxLen + 5));
  });

  const colsXml = `<cols>${colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const merges: string[] = [];
  const rowXmlParts: string[] = [];
  let rNum = 1;

  const pushMergedBannerRow = (text: string, styleIdx: number, height: number) => {
    const cells: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const ref = `${colLetter(c)}${rNum}`;
      if (c === 0) {
        cells.push(`<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${xmlEscape(text)}</t></is></c>`);
      } else {
        cells.push(`<c r="${ref}" s="${styleIdx}"/>`);
      }
    }
    if (colCount > 1) {
      merges.push(`<mergeCell ref="A${rNum}:${lastCol}${rNum}"/>`);
    }
    rowXmlParts.push(`<row r="${rNum}" ht="${height}" customHeight="1">${cells.join('')}</row>`);
    rNum++;
  };

  if (meta && (meta.companyName || meta.title)) {
    // Row 1: Company Name (ONCE ONLY)
    if (meta.companyName) {
      pushMergedBannerRow(meta.companyName, 2, 30);
    }
    // Row 2: Solid Black Report Title Banner
    const titleLine = meta.subtitle ? `${meta.title || safeSheet} — ${meta.subtitle}` : meta.title || safeSheet;
    pushMergedBannerRow(titleLine, 3, 28);

    // Row 3: Metadata bar (Period | Print Date | Currency & Exchange Rate | Form Code)
    const metaParts: string[] = [];
    if (meta.periodLabel) metaParts.push(`الفترة المالية: ${meta.periodLabel}`);
    if (meta.printDate) metaParts.push(`تاريخ السحب: ${meta.printDate}`);
    const currText = meta.currencyLabel || 'دينار عراقي (IQD) / دولار أمريكي (USD)';
    const rateSuffix =
      meta.exchangeRate && meta.exchangeRate > 0
        ? ` — سعر الصرف: 1 دولار = ${Math.round(meta.exchangeRate).toLocaleString('en-US')} دينار عراقي`
        : '';
    metaParts.push(`العملة: ${currText}${rateSuffix}`);
    if (meta.formCode) metaParts.push(`نموذج رقم: ${meta.formCode}`);
    pushMergedBannerRow(metaParts.join('   |   '), 4, 22);

    // Row 4: Optional KPI Summary Cards strip (no charts!)
    if (meta.summaryCards && meta.summaryCards.length > 0) {
      const cards = meta.summaryCards.slice(0, colCount);
      const cells: string[] = [];
      for (let c = 0; c < colCount; c++) {
        const ref = `${colLetter(c)}${rNum}`;
        const card = cards[c];
        if (card) {
          const kStyle = card.highlighted ? 8 : 7;
          const unitStr = card.unit ? ` ${card.unit}` : '';
          const eqStr = card.usdEquivalent ? `\nما يعادل: ${card.usdEquivalent}` : '';
          const txt = `${card.label}\n${card.value}${unitStr}${eqStr}`;
          cells.push(`<c r="${ref}" t="inlineStr" s="${kStyle}"><is><t>${xmlEscape(txt)}</t></is></c>`);
        } else {
          cells.push(`<c r="${ref}" s="4"/>`);
        }
      }
      rowXmlParts.push(`<row r="${rNum}" ht="44" customHeight="1">${cells.join('')}</row>`);
      rNum++;
    }

    // Clean spacer row
    rowXmlParts.push(`<row r="${rNum}" ht="8" customHeight="1"/>`);
    rNum++;
  }

  // Table Header Row (Solid Black #000000 + White Bold Text)
  const headerCells = headers
    .map((h, cIdx) => {
      const ref = `${colLetter(cIdx)}${rNum}`;
      return `<c r="${ref}" t="inlineStr" s="1"><is><t>${xmlEscape(String(h ?? ''))}</t></is></c>`;
    })
    .join('');
  rowXmlParts.push(`<row r="${rNum}" ht="26" customHeight="1">${headerCells}</row>`);
  rNum++;

  // Table Data Rows
  const rowKinds = meta?.rowKinds || [];
  rows.forEach((row, idx) => {
    const kind: XlsxRowKind = rowKinds[idx] || 'normal';
    const isTotal = kind === 'total';
    const isSubtotal = kind === 'subtotal';
    const isSection = kind === 'section';
    const rowHt = isTotal ? 25 : isSection ? 23 : 21;

    const cells = headers
      .map((_, cIdx) => {
        const ref = `${colLetter(cIdx)}${rNum}`;
        const raw = row[cIdx];
        const parsedNum = isSection ? null : tryParsePureNumber(raw);

        if (parsedNum !== null) {
          const nStyle = isTotal ? 11 : isSubtotal ? 10 : 9;
          return `<c r="${ref}" s="${nStyle}"><v>${parsedNum}</v></c>`;
        }
        const tStyle = isTotal ? 1 : isSubtotal ? 6 : isSection ? 5 : 0;
        const txt = raw == null ? '' : String(raw);
        return `<c r="${ref}" t="inlineStr" s="${tStyle}"><is><t>${xmlEscape(txt)}</t></is></c>`;
      })
      .join('');
    rowXmlParts.push(`<row r="${rNum}" ht="${rowHt}" customHeight="1">${cells}</row>`);
    rNum++;
  });

  const mergesXml = merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '';

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView workbookViewId="0" rightToLeft="${isRtl ? '1' : '0'}"/></sheetViews>` +
    colsXml +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    mergesXml +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="6">` +
    `<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font>` + // 0: regular 11 black
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` + // 1: bold 11 white
    `<font><b/><sz val="16"/><color rgb="FF000000"/><name val="Calibri"/></font>` + // 2: bold 16 black
    `<font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` + // 3: bold 14 white
    `<font><sz val="10"/><color rgb="FF111111"/><name val="Calibri"/></font>` + // 4: regular 10 dark
    `<font><b/><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font>` + // 5: bold 11 black
    `</fonts>` +
    `<fills count="6">` +
    `<fill><patternFill patternType="none"/></fill>` + // 0
    `<fill><patternFill patternType="gray125"/></fill>` + // 1
    `<fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor indexed="64"/></patternFill></fill>` + // 2: solid black
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>` + // 3: meta light gray
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill>` + // 4: section gray
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEBEBEB"/><bgColor indexed="64"/></patternFill></fill>` + // 5: subtotal gray
    `</fills>` +
    `<borders count="4">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` + // 0: none
    `<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>` + // 1: thin grid
    `<border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="medium"><color rgb="FF000000"/></top><bottom style="medium"><color rgb="FF000000"/></bottom><diagonal/></border>` + // 2: subtotal top/bottom black
    `<border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border>` + // 3: black card box
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="12">` +
    // 0: body text
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    // 1: table header / grand total text (black fill, white bold)
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    // 2: company name banner
    `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
    // 3: black report title banner
    `<xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
    // 4: meta strip
    `<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    // 5: section header
    `<xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 6: subtotal text
    `<xf numFmtId="0" fontId="5" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 7: KPI normal card
    `<xf numFmtId="0" fontId="5" fillId="0" borderId="3" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    // 8: KPI highlighted card (black)
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    // 9: numeric body
    `<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
    // 10: numeric subtotal
    `<xf numFmtId="3" fontId="5" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
    // 11: numeric grand total
    `<xf numFmtId="3" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
    `</cellXfs>` +
    `</styleSheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${xmlEscape(safeSheet)}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  return buildZipStore([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
}
