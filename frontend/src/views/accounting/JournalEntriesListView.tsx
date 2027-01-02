import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Copy, Eye, FileText, Pencil, Plus, Printer, RotateCcw, Search, Trash2 } from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { JournalEntryItem, JournalEntryStatusCode, JournalEntryTypeCode } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from './formatters';

import { currencySymbol } from '../../utils/currency';
interface JournalEntriesListViewProps {
  onOpenEntry: (entryId: string) => void;
  onNewEntry: () => void;
}

export const JournalEntriesListView: React.FC<JournalEntriesListViewProps> = ({
  onOpenEntry,
  onNewEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [entries, setEntries] = useState<JournalEntryItem[]>([]);
  const pagination = useListPagination(entries, 25);
  const jeSummary = useMemo(() => {
    const posted = entries.filter((e) => e.status === 'POSTED').length;
    const drafts = entries.filter((e) => e.status === 'DRAFT').length;
    const totalDebitIqd = entries
      .filter((e) => e.status === 'POSTED' && e.currency === 'IQD')
      .reduce((s, e) => s + (Number(e.total_debit) || 0), 0);
    return { posted, drafts, totalDebitIqd };
  }, [entries]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'' | JournalEntryStatusCode>('');
  const [typeFilter, setTypeFilter] = useState<'' | JournalEntryTypeCode>('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (typeFilter) params.set('entry_type', typeFilter);
      if (search.trim()) params.set('search', search.trim());
      const list = await apiRequest<JournalEntryItem[]>(
        `/api/v1/accounting/entries/?${params.toString()}`
      );
      setEntries(list);
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, typeFilter, search]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, session?.active_company?.id, session?.active_branch?.id]);

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('accounting.entry.number'),
      t('accounting.entry.date'),
      t('accounting.entry.branch'),
      t('accounting.entry.entryType'),
      t('accounting.entry.currency'),
      t('accounting.entry.totals'),
      t('accounting.entry.status'),
      t('accounting.entry.description'),
    ];
    const rows = entries.map((e) => [
      e.entry_number,
      e.entry_date,
      e.branch_name,
      t(`accounting.entry.types.${e.entry_type}`),
      e.currency,
      `${e.total_debit} ${currencySymbol(e.currency)}`,
      t(`accounting.entry.statuses.${e.status}`),
      e.description || '',
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-journal-entries.csv', headers, rows);
    } else {
      printTableReport(t('accounting.entry.listTitle'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  const handleDuplicate = async (entry: JournalEntryItem) => {
    setError(null);
    try {
      const detail = await apiRequest<JournalEntryItem>(`/api/v1/accounting/entries/${entry.id}/`);
      const created = await apiRequest<JournalEntryItem>('/api/v1/accounting/entries/', {
        method: 'POST',
        body: {
          entry_date: new Date().toISOString().slice(0, 10),
          branch_id: detail.branch_id,
          currency: detail.currency,
          exchange_rate: detail.exchange_rate,
          entry_type: 'MANUAL',
          description: `${detail.entry_number} (نسخة)`,
          auto_post: false,
          lines: (detail.lines ?? []).map((l) => ({
            account_id: l.account_id,
            party_type: l.party_type,
            party_name: l.party_name,
            movement_type: l.movement_type,
            debit: l.debit,
            credit: l.credit,
            description: l.description,
          })),
        },
      });
      await loadEntries();
      onOpenEntry(created.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  return (
    <div data-testid="journal-entries-list-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('accounting.entry.listTitle')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('accounting.entry.listSubtitle')}
          </p>
        </div>

        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('accounting.daily.searchPlaceholder')}
              style={{ width: 200, backgroundColor: '#ffffff' }}
            />
          </div>

          <select
            className="select"
            style={{ width: 'auto' }}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as '' | JournalEntryTypeCode)}
          >
            <option value="">{t('common.all')}</option>
            <option value="MANUAL">{t('accounting.entry.types.MANUAL')}</option>
            <option value="OPENING">{t('accounting.entry.types.OPENING')}</option>
            <option value="REVERSAL">{t('accounting.entry.types.REVERSAL')}</option>
          </select>

          <select
            className="select"
            style={{ width: 'auto' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as '' | JournalEntryStatusCode)}
          >
            <option value="">{t('common.all')}</option>
            <option value="DRAFT">{t('accounting.entry.statuses.DRAFT')}</option>
            <option value="POSTED">{t('accounting.entry.statuses.POSTED')}</option>
            <option value="REVERSED">{t('accounting.entry.statuses.REVERSED')}</option>
          </select>

          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="journal-entries"
          />

          {canManage && (
            <button type="button" className="btn-ref-teal" onClick={onNewEntry}>
              <Plus size={16} />
              <span>{t('accounting.subnav.newEntry')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <UnifiedSummaryCards
        testId="journal-entries-kpi-strip"
        cards={[
          { label: t('kpiExtra.totalCount'), value: entries.length, icon: <BookOpen size={18} />, tone: 'navy' },
          { label: t('kpiExtra.postedCount'), value: jeSummary.posted, icon: <CheckCircle2 size={18} />, tone: 'emerald', valueColor: '#059669' },
          { label: t('kpiExtra.draftCount'), value: jeSummary.drafts, icon: <FileText size={18} />, tone: 'amber', valueColor: '#d97706' },
          {
            label: t('accounting.entry.totals'),
            value: `${formatDecimalString(String(jeSummary.totalDebitIqd), true)} ${t('common.iqdShort')}`,
            icon: <Printer size={18} />,
            tone: 'teal',
          },
        ]}
      />

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.entry.number')}</th>
                <th className="col-hide-sm">{t('accounting.entry.date')}</th>
                <th className="col-hide-md">{t('accounting.entry.branch')}</th>
                <th className="col-hide-sm">{t('accounting.entry.entryType')}</th>
                <th className="col-hide-md">{t('accounting.entry.currency')}</th>
                <th>{t('accounting.entry.totals')}</th>
                <th>{t('accounting.entry.status')}</th>
                <th className="col-hide-sm">{t('accounting.entry.description')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('accounting.entry.empty')}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((e) => {
                  const statusCls =
                    e.status === 'POSTED'
                      ? 'pill-green'
                      : e.status === 'REVERSED'
                      ? 'pill-red'
                      : 'pill-amber';
                  const isDraft = e.status === 'DRAFT';
                  return (
                    <tr
                      key={e.id}
                      className="clickable-row"
                      onClick={() => onOpenEntry(e.id)}
                      data-testid={`entry-list-row-${e.entry_number}`}
                    >
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {e.entry_number}
                        </span>
                      </td>
                      <td dir="ltr" className="col-hide-sm">{e.entry_date}</td>
                      <td className="col-hide-md">{e.branch_name}</td>
                      <td className="col-hide-sm">{t(`accounting.entry.types.${e.entry_type}`)}</td>
                      <td dir="ltr" className="col-hide-md">{currencySymbol(e.currency)}</td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(e.total_debit, true)} {currencySymbol(e.currency)}
                      </td>
                      <td>
                        <span className={`pill-badge ${statusCls}`}>
                          {t(`accounting.entry.statuses.${e.status}`)}
                        </span>
                      </td>
                      <td className="col-hide-sm">{e.description || '—'}</td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={e.entry_number}
                          actions={[
                            {
                              key: 'view',
                              label: t('tableActions.view'),
                              icon: <Eye size={14} />,
                              tone: 'navy',
                              onClick: () => onOpenEntry(e.id),
                            },
                            {
                              key: 'print',
                              label: t('tableActions.printPdf'),
                              icon: <Printer size={14} />,
                              tone: 'blue',
                              onClick: () =>
                                printTableReport(
                                  `${t('accounting.entry.title')} ${e.entry_number}`,
                                  session?.active_company?.name ?? t('brand.name'),
                                  [t('accounting.entry.date'), t('accounting.entry.branch'), t('accounting.entry.totals'), t('accounting.entry.description')],
                                  [[e.entry_date, e.branch_name, `${e.total_debit} ${currencySymbol(e.currency)}`, e.description || '']],
                                  dir
                                ),
                            },
                            {
                              key: 'reverse',
                              label: t('tableActions.reverse'),
                              icon: <RotateCcw size={14} />,
                              tone: 'amber',
                              hidden: !canManage || e.status !== 'POSTED',
                              onClick: () =>
                                setConfirmCfg({
                                  title: t('tableActions.confirmReverseTitle'),
                                  targetName: e.entry_number,
                                  impact: t('tableActions.impactReverseEntry'),
                                  confirmLabel: t('tableActions.reverse'),
                                  tone: 'warning',
                                  showReason: true,
                                  onConfirm: async (reason) => {
                                    setError(null);
                                    try {
                                      const rev = await apiRequest<JournalEntryItem>(
                                        `/api/v1/accounting/entries/${e.id}/reverse/`,
                                        { method: 'POST', body: { description: reason || undefined } }
                                      );
                                      await loadEntries();
                                      onOpenEntry(rev.id);
                                    } catch (err) {
                                      setError(err instanceof ApiError ? err.message : t('common.error'));
                                    }
                                  },
                                }),
                              testId: `reverse-entry-${e.entry_number}`,
                            },
                            {
                              key: 'duplicate',
                              label: t('tableActions.duplicate'),
                              icon: <Copy size={14} />,
                              tone: 'teal',
                              hidden: !canManage,
                              onClick: () => void handleDuplicate(e),
                            },
                            {
                              key: 'edit',
                              label: t('tableActions.edit'),
                              icon: <Pencil size={14} />,
                              tone: 'blue',
                              hidden: !canManage || e.status === 'REVERSED',
                              onClick: () => onOpenEntry(e.id),
                            },
                            {
                              key: 'delete',
                              label: t('tableActions.delete'),
                              icon: <Trash2 size={14} />,
                              tone: 'red',
                              hidden: !canManage || e.status === 'REVERSED',
                              onClick: () =>
                                setConfirmCfg({
                                  title: t('tableActions.confirmDeleteTitle'),
                                  targetName: e.entry_number,
                                  impact: isDraft ? t('tableActions.impactDeleteDraft') : t('tableActions.impactReverseEntry'),
                                  confirmLabel: t('tableActions.delete'),
                                  tone: 'danger',
                                  requireReason: !isDraft,
                                  showReason: true,
                                  onConfirm: async (reason) => {
                                    setError(null);
                                    try {
                                      if (isDraft) {
                                        await apiRequest(`/api/v1/accounting/entries/${e.id}/`, { method: 'DELETE' });
                                      } else {
                                        await apiRequest(`/api/v1/accounting/entries/${e.id}/reverse/`, {
                                          method: 'POST',
                                          body: { description: reason || 'حذف القيد مع عكس الأثر' },
                                        });
                                      }
                                      await loadEntries();
                                    } catch (err) {
                                      setError(err instanceof ApiError ? err.message : t('common.error'));
                                    }
                                  },
                                }),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <ListPagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          totalItems={pagination.totalItems}
          totalPages={pagination.totalPages}
          startIndex={pagination.startIndex}
          endIndex={pagination.endIndex}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          testId="journal-entries-pagination"
        />
      </div>

      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
