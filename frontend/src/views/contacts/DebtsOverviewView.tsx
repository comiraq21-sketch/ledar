import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink, FileText, Printer, TrendingDown, TrendingUp } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { DebtsOverviewResponse } from '../../api/types';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface DebtsOverviewViewProps {
  onOpenStatement: (contactId: string, contactName: string) => void;
  onOpenDocument?: (linkType: 'invoice' | 'pinvoice' | 'entry', docId: string, docNumber: string) => void;
}

export const DebtsOverviewView: React.FC<DebtsOverviewViewProps> = ({
  onOpenStatement,
  onOpenDocument,
}) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const [data, setData] = useState<DebtsOverviewResponse | null>(null);
  const [partyFilter, setPartyFilter] = useState<'ALL' | 'CUSTOMER' | 'SUPPLIER'>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDebts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiRequest<DebtsOverviewResponse>('/api/v1/contacts/debts/'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDebts();
  }, [loadDebts, session?.active_company?.id, session?.active_branch?.id]);

  const rows = useMemo(() => {
    const list = data?.debts ?? [];
    if (partyFilter === 'ALL') return list;
    return list.filter((r) => r.contact_type === partyFilter);
  }, [data, partyFilter]);
  const pagination = useListPagination(rows, 25);

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('contacts.debts.partyType'),
      t('contacts.name'),
      t('contacts.balanceIqd'),
      t('contacts.balanceUsd'),
      t('contacts.debts.oldestDoc'),
      t('contacts.debts.dueDate'),
      t('contacts.status'),
    ];
    const body = rows.map((r) => [
      r.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier'),
      r.name,
      r.balance_iqd,
      r.balance_usd,
      r.oldest_doc_number ?? '',
      r.due_date,
      r.is_overdue ? t('contacts.debts.overdue', { days: r.days_overdue }) : t('contacts.debts.onTime'),
    ]);
    if (mode === 'excel') exportTableToExcel('ledar-debts.csv', headers, body);
    else printTableReport(t('contacts.debts.title'), session?.active_company?.name ?? t('brand.name'), headers, body, dir);
  };

  return (
    <div data-testid="contacts-debts-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('contacts.debts.title')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{session?.active_company?.name}</p>
        </div>
        <div className="ref-toolbar">
          <select
            className="select"
            style={{ width: 'auto' }}
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value as 'ALL' | 'CUSTOMER' | 'SUPPLIER')}
          >
            <option value="ALL">{t('contacts.debts.allParties')}</option>
            <option value="CUSTOMER">{t('contacts.debts.customersOnly')}</option>
            <option value="SUPPLIER">{t('contacts.debts.suppliersOnly')}</option>
          </select>
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="debts"
          />
        </div>
      </div>

      {/* Separated IQD & USD KPI Cards */}
      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.debts.receivables')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#0d9488' }} data-testid="debts-receivables-iqd">
              {formatDecimalString(data?.summary.receivables_iqd ?? '0', true)} {t('common.iqdShort')}
            </div>
            <div className="kpi-sub-pill" dir="ltr">
              ${formatDecimalString(data?.summary.receivables_usd ?? '0', true)} USD
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green"><TrendingUp size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.debts.payables')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }} data-testid="debts-payables-iqd">
              {formatDecimalString(data?.summary.payables_iqd ?? '0', true)} {t('common.iqdShort')}
            </div>
            <div className="kpi-sub-pill" dir="ltr">
              ${formatDecimalString(data?.summary.payables_usd ?? '0', true)} USD
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-red"><TrendingDown size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('contacts.debts.overdueCount')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: (data?.summary.overdue_count ?? 0) > 0 ? '#dc2626' : '#059669' }}>
              {data?.summary.overdue_count ?? 0}
            </div>
          </div>
          <span className={`kpi-icon-box ${(data?.summary.overdue_count ?? 0) > 0 ? 'kpi-icon-red' : 'kpi-icon-green'}`}>
            <AlertTriangle size={20} />
          </span>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {/* Debts Table sorted by oldest invoice */}
      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th className="col-hide-sm">{t('contacts.debts.partyType')}</th>
                <th>{t('contacts.name')}</th>
                <th>{t('contacts.balanceIqd')}</th>
                <th className="col-hide-sm">{t('contacts.debts.oldestDoc')}</th>
                <th className="col-hide-sm">{t('contacts.debts.dueDate')}</th>
                <th className="col-hide-sm">{t('contacts.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24 }}>{t('common.loading')}</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('common.noData')}</td></tr>
              ) : (
                pagination.pagedItems.map((r) => (
                  <tr
                    key={r.contact_id}
                    className="clickable-row"
                    onClick={() => onOpenStatement(r.contact_id, r.name)}
                    data-testid={`debt-row-${r.code}`}
                  >
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${r.contact_type === 'CUSTOMER' ? 'pill-green' : 'pill-amber'}`}>
                        {r.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier')}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: '#0b2142' }}>{r.name}</div>
                      {r.phone && <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{r.phone}</div>}
                    </td>
                    <td
                      dir="ltr"
                      className="num-cell"
                      style={{ fontWeight: 800, color: r.contact_type === 'CUSTOMER' ? '#0d9488' : '#dc2626' }}
                    >
                      {formatDecimalString(r.balance_iqd, true)} {t('common.iqdShort')}
                      {Number(r.balance_usd) > 0 && (
                        <div style={{ fontSize: 11.5, color: '#2563eb' }}>${formatDecimalString(r.balance_usd, true)}</div>
                      )}
                    </td>
                    <td dir="ltr" className="col-hide-sm">
                      {r.oldest_doc_number ? <span className="pill-doc">{r.oldest_doc_number}</span> : '—'}
                    </td>
                    <td dir="ltr" className="col-hide-sm">{r.due_date}</td>
                    <td className="col-hide-sm">
                      <span className={`pill-badge ${r.is_overdue ? 'pill-red' : 'pill-green'}`}>
                        {r.is_overdue ? t('contacts.debts.overdue', { days: r.days_overdue }) : t('contacts.debts.onTime')}
                      </span>
                    </td>
                    <td className="col-actions">
                      <RowActions
                        rowTestId={r.code}
                        actions={[
                          {
                            key: 'statement',
                            label: t('contacts.viewStatement'),
                            icon: <FileText size={14} />,
                            tone: 'navy',
                            onClick: () => onOpenStatement(r.contact_id, r.name),
                          },
                          {
                            key: 'oldest',
                            label: t('contacts.statement.openDoc'),
                            icon: <ExternalLink size={14} />,
                            tone: 'teal',
                            hidden: !r.oldest_doc_id,
                            onClick: () =>
                              r.oldest_doc_id &&
                              onOpenDocument?.(r.link_type, r.oldest_doc_id, r.oldest_doc_number ?? r.code),
                          },
                          {
                            key: 'print',
                            label: t('tableActions.printPdf'),
                            icon: <Printer size={14} />,
                            tone: 'blue',
                            onClick: () => handleExport('print'),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="contacts-debts" />
      </div>
    </div>
  );
};
