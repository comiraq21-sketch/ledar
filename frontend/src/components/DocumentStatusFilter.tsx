import React from 'react';
import { Ban } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export interface StatusOption {
  value: string;
  label: string;
}

interface DocumentStatusFilterProps {
  value: string;
  onChange: (next: string) => void;
  cancelledCount: number;
  extraOptions?: StatusOption[];
  testIdPrefix?: string;
}

export function matchesDocumentStatusFilter(
  rawStatus: string | undefined | null,
  filterValue: string
): boolean {
  const st = (rawStatus || 'POSTED').toUpperCase();
  if (!filterValue || filterValue === 'ACTIVE') return st !== 'CANCELLED';
  if (filterValue === 'ALL') return true;
  return st === filterValue.toUpperCase();
}

export const DocumentStatusFilter: React.FC<DocumentStatusFilterProps> = ({
  value,
  onChange,
  cancelledCount,
  extraOptions,
  testIdPrefix = 'doc',
}) => {
  const { t } = useI18n();
  const isCancelledSelected = value === 'CANCELLED';

  const options: StatusOption[] = extraOptions ?? [
    { value: 'DRAFT', label: t('sales.invoices.statuses.DRAFT') },
    { value: 'POSTED', label: t('sales.invoices.statuses.POSTED') },
  ];

  return (
    <div className="doc-status-filter" data-testid={`${testIdPrefix}-status-filter-wrap`}>
      <select
        className="select doc-status-select"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t('accounting.entry.status')}
        data-testid={`${testIdPrefix}-status-filter`}
      >
        <option value="ACTIVE">{t('sales.invoices.filterActive')}</option>
        <option value="ALL">{t('common.all')}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
        <option value="CANCELLED">
          {t('sales.invoices.statuses.CANCELLED')} ({cancelledCount})
        </option>
      </select>

      <button
        type="button"
        className={`doc-status-cancelled-btn ${
          isCancelledSelected ? 'active' : cancelledCount > 0 ? 'has-items' : ''
        }`}
        onClick={() => onChange(isCancelledSelected ? 'ACTIVE' : 'CANCELLED')}
        aria-pressed={isCancelledSelected}
        data-testid={`${testIdPrefix}-cancelled-pill`}
      >
        <Ban size={13} />
        <span>{t('sales.invoices.statuses.CANCELLED')}</span>
        <span className="doc-status-cancelled-count" dir="ltr">
          {cancelledCount}
        </span>
      </button>
    </div>
  );
};
