import React from 'react';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface TableToolbarActionsProps {
  onExportExcel: () => void;
  onPrintPdf: () => void;
  testIdPrefix?: string;
  disabled?: boolean;
}

export const TableToolbarActions: React.FC<TableToolbarActionsProps> = ({
  onExportExcel,
  onPrintPdf,
  testIdPrefix = 'table',
  disabled = false,
}) => {
  const { t } = useI18n();
  return (
    <div className="table-export-toolbar" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <button
        type="button"
        className="btn-ref-outline"
        disabled={disabled}
        onClick={onExportExcel}
        title={t('tableActions.exportExcel')}
        data-testid={`${testIdPrefix}-export-excel-btn`}
        style={{ color: '#059669', borderColor: '#a7f3d0', background: '#ecfdf5' }}
      >
        <FileSpreadsheet size={15} />
        <span>{t('tableActions.exportExcel')}</span>
      </button>
      <button
        type="button"
        className="btn-ref-outline"
        disabled={disabled}
        onClick={onPrintPdf}
        title={t('tableActions.printPdf')}
        data-testid={`${testIdPrefix}-print-pdf-btn`}
        style={{ color: '#0b2142', borderColor: '#cbd5e1', background: '#f8fafc' }}
      >
        <Printer size={15} />
        <span>{t('tableActions.printPdf')}</span>
      </button>
    </div>
  );
};
