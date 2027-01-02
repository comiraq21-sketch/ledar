import React, { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AUTO_PRINT_SCRIPT, printHtmlDocument } from '../utils/printPageShell';

interface PrintDocumentModalProps {
  title: string;
  previewHtml: string;
  printHtml?: string;
  mode?: 'A4' | 'A5_LANDSCAPE' | 'THERMAL';
  onModeChange?: (next: 'A4' | 'THERMAL') => void;
  onClose: () => void;
}

/**
 * Single unified Print / PDF Preview modal used across all LEDAR screens:
 * guarantees preview, Print, and Save as PDF render the exact same HTML document!
 */
export const PrintDocumentModal: React.FC<PrintDocumentModalProps> = ({
  title,
  previewHtml,
  printHtml,
  mode = 'A4',
  onModeChange,
  onClose,
}) => {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handlePrintNow = () => {
    const docHtml = printHtml || previewHtml.replace('</body>', `${AUTO_PRINT_SCRIPT}</body>`);
    const feats =
      mode === 'THERMAL'
        ? 'width=420,height=680'
        : mode === 'A5_LANDSCAPE'
        ? 'width=940,height=640'
        : 'width=1040,height=760';
    printHtmlDocument(docHtml, feats);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="unified-print-modal"
    >
      <div
        className={`ledar-modal-shell ${
          mode === 'THERMAL'
            ? 'ledar-modal-thermal'
            : mode === 'A5_LANDSCAPE'
            ? 'ledar-modal-print-a5-landscape'
            : 'ledar-modal-print-a4'
        }`}
      >
        <div className="ledar-modal-header">
          <div className="ledar-modal-title-wrap">
            <span className="ledar-modal-icon">
              <Printer size={18} />
            </span>
            <div>
              <h3 className="ledar-modal-title">{title}</h3>
              <p className="ledar-modal-sub">
                {mode === 'THERMAL'
                  ? '80mm Thermal'
                  : mode === 'A5_LANDSCAPE'
                  ? t('printStudio.a5LandscapePdf')
                  : 'A4 / PDF'}
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {onModeChange && (mode === 'A4' || mode === 'THERMAL') && (
              <div style={{ display: 'inline-flex', border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden' }}>
                <button
                  type="button"
                  className={mode === 'A4' ? 'btn-ref-teal' : 'btn-ref-outline'}
                  style={{ border: 'none', borderRadius: 0, padding: '6px 12px', fontSize: 12.5 }}
                  onClick={() => onModeChange('A4')}
                >
                  A4
                </button>
                <button
                  type="button"
                  className={mode === 'THERMAL' ? 'btn-ref-teal' : 'btn-ref-outline'}
                  style={{ border: 'none', borderRadius: 0, padding: '6px 12px', fontSize: 12.5 }}
                  onClick={() => onModeChange('THERMAL')}
                >
                  80mm
                </button>
              </div>
            )}
            <button
              type="button"
              className="btn-ref-teal"
              onClick={handlePrintNow}
              data-testid="unified-print-confirm-btn"
            >
              <Printer size={15} />
              <span>{t('common.print')}</span>
            </button>
            <button
              type="button"
              className="ledar-modal-close-btn"
              onClick={onClose}
              aria-label={t('common.close')}
              data-testid="unified-print-close-btn"
            >
              <X size={17} />
            </button>
          </div>
        </div>
        <div className="ledar-modal-body" style={{ padding: 12, background: '#eef2f6' }}>
          <iframe
            title={title}
            srcDoc={previewHtml}
            style={{
              width: '100%',
              height: mode === 'THERMAL' ? '560px' : mode === 'A5_LANDSCAPE' ? 'min(540px, 68vh)' : '74vh',
              border: '1px solid #cbd5e1',
              borderRadius: 10,
              background: '#ffffff',
              display: 'block',
            }}
            data-testid="unified-print-iframe"
          />
        </div>
      </div>
    </div>
  );
};
