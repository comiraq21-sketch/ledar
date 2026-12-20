import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface UnsavedChangesModalProps {
  tabLabel: string;
  onCancel: () => void;
  onDiscard: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  tabLabel,
  onCancel,
  onDiscard,
}) => {
  const { t } = useI18n();

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="unsaved-modal">
      <div className="modal-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <AlertTriangle size={22} color="var(--ledar-gold)" />
          <h2 className="card-title" style={{ margin: 0 }}>
            {t('tabs.unsavedTitle')}
          </h2>
        </div>
        <p className="card-subtitle" style={{ lineHeight: 1.6 }}>
          {t('tabs.unsavedMessage', { tab: tabLabel })}
        </p>
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            data-testid="unsaved-keep"
          >
            {t('tabs.keepEditing')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={onDiscard}
            data-testid="unsaved-discard"
          >
            {t('tabs.discardAndClose')}
          </button>
        </div>
      </div>
    </div>
  );
};
