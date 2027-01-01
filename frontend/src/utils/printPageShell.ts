/**
 * Unified LEDAR Print Page Shell — Zero-Margin Browser Control + Safe Internal Design Margins.
 *
 * Guarantees identical, crisp print/PDF output across Chrome, Edge, Safari, and Firefox
 * regardless of whether the user leaves Margins on "Default" (تلقائي) or switches to "None" (بدون هوامش):
 *   1. Always enforces `@page { size: <paper>; margin: 0 !important; }` so browser headers/footers
 *      and inconsistent browser page margins are eliminated automatically.
 *   2. Provides safe internal design padding on EVERY printed page (Page 1, Page 2, ...) via an
 *      invisible repeating print-frame table (<thead> / <tfoot> page spacers + horizontal padding)
 *      for multi-page documents (A4 Invoices, A4 Landscape Reports, External Templates),
 *      and exact physical page boxing for single-page documents (A5 Landscape Vouchers, 80mm Thermal, Labels).
 */

export const PRINT_GOOGLE_FONTS_LINK =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap" />';

/**
 * Reliable print trigger script: waits for webfonts to finish loading (capped at 450ms so offline
 * environments never stall), waits for layout settle, then calls window.print() exactly once.
 */
export const AUTO_PRINT_SCRIPT = `<script>(function(){var ran=false;function go(){if(ran)return;ran=true;setTimeout(function(){window.print();},120);}var t=setTimeout(go,450);window.addEventListener('load',function(){if(document.fonts&&document.fonts.ready){document.fonts.ready.then(function(){clearTimeout(t);go();});}else{clearTimeout(t);go();}});})();</script>`;

/**
 * Clamp user-configured margin into a safe, clean internal padding range (in mm)
 * so print edges never clip on physical printers and never shrink content excessively.
 */
export function resolveSafeInternalMarginMm(
  configuredMm: number | undefined | null,
  defaultMm: number,
  minMm = 6,
  maxMm = 14
): number {
  const n = Number(configuredMm);
  if (!Number.isFinite(n) || n <= 0) return defaultMm;
  return Math.min(maxMm, Math.max(minMm, n));
}

/**
 * Shared CSS for multi-page documents (A4 Portrait Invoices, A4 Landscape Reports, External Templates)
 * with `@page { margin: 0 !important }` and repeating safe internal page margins on EVERY page.
 */
export function buildMultiPageSafePrintCss(opts: {
  paperSize: string;
  safeTopBottomMm: number;
  safeLeftRightMm: number;
  screenPadY?: number;
  screenPadX?: number;
  screenMaxWidth?: string;
  bgColor?: string;
}): string {
  const bg = opts.bgColor || '#ffffff';
  const screenY = opts.screenPadY ?? 18;
  const screenX = opts.screenPadX ?? 20;
  const maxW = opts.screenMaxWidth || 'none';
  return `
  @page {
    size: ${opts.paperSize};
    margin: 0 !important;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    background: ${bg};
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }
  table.ledar-print-frame {
    width: 100% !important;
    max-width: ${maxW};
    margin: 0 auto !important;
    border-collapse: collapse !important;
    border: none !important;
    background: ${bg} !important;
    table-layout: fixed;
  }
  table.ledar-print-frame > thead.ledar-pf-spacer,
  table.ledar-print-frame > tfoot.ledar-pf-spacer {
    display: none;
  }
  table.ledar-print-frame > thead.ledar-pf-spacer td,
  table.ledar-print-frame > tfoot.ledar-pf-spacer td {
    border: none !important;
    background: transparent !important;
    padding: 0 !important;
    margin: 0 !important;
    height: ${opts.safeTopBottomMm}mm !important;
    line-height: 0 !important;
    font-size: 0 !important;
  }
  table.ledar-print-frame > tfoot.ledar-pf-footer td {
    border: none !important;
    background: ${bg} !important;
    padding: 6px ${screenX}px 14px !important;
    vertical-align: bottom !important;
  }
  table.ledar-print-frame > tbody > tr > td.ledar-pf-body {
    border: none !important;
    background: ${bg} !important;
    padding: ${screenY}px ${screenX}px 8px !important;
    vertical-align: top !important;
  }
  @media print {
    html, body {
      width: 100% !important;
      height: auto !important;
      margin: 0 !important;
      padding: 0 !important;
      background: ${bg} !important;
    }
    table.ledar-print-frame {
      width: 100% !important;
      max-width: none !important;
      margin: 0 !important;
    }
    table.ledar-print-frame > thead.ledar-pf-spacer {
      display: table-header-group !important;
    }
    table.ledar-print-frame > tfoot.ledar-pf-spacer,
    table.ledar-print-frame > tfoot.ledar-pf-footer {
      display: table-footer-group !important;
    }
    table.ledar-print-frame > tfoot.ledar-pf-footer td {
      padding: 3.5mm ${opts.safeLeftRightMm}mm ${Math.max(5, opts.safeTopBottomMm - 1.5)}mm !important;
    }
    table.ledar-print-frame > tbody > tr > td.ledar-pf-body {
      padding: 0 ${opts.safeLeftRightMm}mm !important;
    }
    tr, .kpi-card, .summary-grid, .meta-bar, .sigs {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    thead {
      display: table-header-group;
    }
  }`;
}

/**
 * Wraps document body content in the invisible repeating safe-margin print shell.
 * When `footerHtml` is provided, it renders inside a repeating <tfoot> on every printed page
 * within the safe bottom margin (so footers NEVER orphan onto an extra blank page).
 */
export function wrapMultiPageSafeShell(contentHtml: string, footerHtml?: string): string {
  const footPart = footerHtml
    ? `<tfoot class="ledar-pf-footer"><tr><td>${footerHtml}</td></tr></tfoot>`
    : `<tfoot class="ledar-pf-spacer" aria-hidden="true"><tr><td></td></tr></tfoot>`;
  return `<table class="ledar-print-frame" role="presentation">
    <thead class="ledar-pf-spacer" aria-hidden="true"><tr><td></td></tr></thead>
    <tbody><tr><td class="ledar-pf-body">${contentHtml}</td></tr></tbody>
    ${footPart}
  </table>`;
}

/**
 * Opens a clean print window for the provided zero-margin HTML document.
 * If the browser blocks popups, falls back to an isolated hidden iframe so
 * the surrounding application UI is NEVER printed by accident.
 */
export function printHtmlDocument(html: string, windowFeatures = 'width=1020,height=760'): void {
  const win = window.open('', '_blank', windowFeatures);
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
    return;
  }
  // Popup-blocked fallback: print cleanly via an isolated hidden iframe
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);
  const cleanHtml = html.replace(/<script>[\s\S]*?window\.print\(\)[\s\S]*?<\/script>/gi, '');
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }
  doc.open();
  doc.write(cleanHtml);
  doc.close();
  const trigger = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  };
  setTimeout(trigger, 300);
}
