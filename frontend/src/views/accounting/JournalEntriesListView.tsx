import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { JournalEntryItem, JournalEntryStatusCode, JournalEntryTypeCode } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from './formatters';

interface JournalEntriesListViewProps {
  onOpenEntry: (entryId: string) => void;
  onNewEntry: () => void;
}

export const JournalEntriesListView: React.FC<JournalEntriesListViewProps> = ({
  onOpenEntry,
  onNewEntry,
}) => {
  const { t } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  const [entries, setEntries] = useState<JournalEntryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'' | JournalEntryStatusCode>('');
  const [typeFilter, setTypeFilter] = useState<'' | JournalEntryTypeCode>('');
  const [search, setSearch] = useState('');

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
              style={{ width: 220, backgroundColor: '#ffffff' }}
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

          {canManage && (
            <button type="button" className="btn-ref-teal" onClick={onNewEntry}>
              <Plus size={16} />
              <span>{t('accounting.subnav.newEntry')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="ref-card">
        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.entry.number')}</th>
                <th>{t('accounting.entry.date')}</th>
                <th>{t('accounting.entry.branch')}</th>
                <th>{t('accounting.entry.entryType')}</th>
                <th>{t('accounting.entry.currency')}</th>
                <th>{t('accounting.entry.totals')}</th>
                <th>{t('accounting.entry.status')}</th>
                <th>{t('accounting.entry.description')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('accounting.entry.empty')}
                  </td>
                </tr>
              ) : (
                entries.map((e) => {
                  const statusCls =
                    e.status === 'POSTED'
                      ? 'pill-green'
                      : e.status === 'REVERSED'
                      ? 'pill-red'
                      : 'pill-amber';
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
                      <td dir="ltr">{e.entry_date}</td>
                      <td>{e.branch_name}</td>
                      <td>{t(`accounting.entry.types.${e.entry_type}`)}</td>
                      <td dir="ltr">{e.currency}</td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(e.total_debit, true)} {e.currency}
                      </td>
                      <td>
                        <span className={`pill-badge ${statusCls}`}>
                          {t(`accounting.entry.statuses.${e.status}`)}
                        </span>
                      </td>
                      <td>{e.description || '—'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
