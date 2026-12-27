import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export interface ConfirmActionConfig {
  title: string;
  targetName: string;
  impact: string;
  confirmLabel: string;
  tone?: 'danger' | 'warning';
  requireReason?: boolean;
  showReason?: boolean;
  onConfirm: (reason: string) => Promise<void> | void;
}

interface ConfirmActionDialogProps {
  config: ConfirmActionConfig | null;
  onClose: () => void;
}

export const ConfirmActionDialog: React.FC<ConfirmActionDialogProps> = ({ config, onClose }) => {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReason('');
    setBusy(false);
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [config, busy, onClose]);

  if (!config) return null;

  const isDanger = (config.tone ?? 'danger') === 'danger';
  const canConfirm = !busy && (!config.requireReason || reason.trim().length >= 3);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    try {
      await config.onConfirm(reason.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      data-testid="confirm-action-dialog"
      onClick={() => !busy && onClose()}
    >
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="ledar-modal-header" style={{ paddingBottom: 10, borderBottom: '1px solid #eef2f6' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              className={`kpi-icon-box ${isDanger ? 'kpi-icon-red' : 'kpi-icon-amber'}`}
              style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0 }}
            >
              <AlertTriangle size={20} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 className="card-title" style={{ margin: 0 }}>{config.title}</h3>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0b2142', marginTop: 2, wordBreak: 'break-word' }}>
                {config.targetName}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="ledar-modal-close-btn"
            disabled={busy}
            onClick={onClose}
            aria-label={t('common.close')}
            data-testid="confirm-action-close-btn"
          >
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: 13.5, color: '#475569', lineHeight: 1.6 }}>
          {config.impact}
        </p>

        {(config.showReason || config.requireReason) && (
          <div className="field" style={{ marginBottom: 14 }}>
            <label className="field-label">
              {t('tableActions.reasonLabel')} {config.requireReason ? '*' : ''}
            </label>
            <input
              className="input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('tableActions.reasonPlaceholder')}
              data-testid="confirm-action-reason"
            />
          </div>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onClose}
            data-testid="confirm-action-cancel-btn"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn"
            style={{
              background: isDanger ? '#dc2626' : '#d97706',
              color: '#ffffff',
              border: 'none',
            }}
            disabled={!canConfirm}
            onClick={() => void handleConfirm()}
            data-testid="confirm-action-submit-btn"
          >
            {config.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
