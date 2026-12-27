import React, { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface PrintDocumentModalProps {
  title: string;
  previewHtml: string;
  printHtml?: string;
  mode?: 'A4' | 'A5_LANDSCAPE' | 'THERMAL';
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
    const docHtml = printHtml || previewHtml.replace(
      '</body>',
      '<script>window.onload=function(){window.print();};</script></body>'
    );
    const win = window.open(
      '',
      '_blank',
      mode === 'THERMAL'
        ? 'width=420,height=680'
        : mode === 'A5_LANDSCAPE'
        ? 'width=940,height=640'
        : 'width=980,height=760'
    );
    if (win) {
      win.document.open();
      win.document.write(docHtml);
      win.document.close();
      return;
    }
    window.print();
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
