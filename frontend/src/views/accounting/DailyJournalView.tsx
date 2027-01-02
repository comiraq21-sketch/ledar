import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileSpreadsheet,
  Landmark,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
  Search,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { DailyJournalResponse, JournalEntryTypeCode } from '../../api/types';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { PrintDocumentModal } from '../../components/PrintDocumentModal';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildFormattedReportHtml } from '../../utils/tableExport';
import { formatDecimalString } from './formatters';

interface DailyJournalViewProps {
  onOpenEntry: (entryId: string) => void;
  onNewEntry: () => void;
}

export const DailyJournalView: React.FC<DailyJournalViewProps> = ({
  onOpenEntry,
  onNewEntry,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('accounting.manage');

  // Empty initially so backend auto-resolves the latest date that has journal entries
  const [selectedDate, setSelectedDate] = useState('');
  const [allDates, setAllDates] = useState(false);
  const [branchFilter, setBranchFilter] = useState(() =>
    session?.branch_view_mode === 'ALL' ? 'ALL' : (session?.active_branch?.id ?? '')
  );
  const [entryTypeFilter, setEntryTypeFilter] = useState<'' | JournalEntryTypeCode>('');
  const [search, setSearch] = useState('');
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  const [data, setData] = useState<DailyJournalResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDaily = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedDate) params.set('date', selectedDate);
      else if (allDates) params.set('all_dates', '1');
      if (branchFilter) params.set('branch_id', branchFilter);
      if (entryTypeFilter) params.set('entry_type', entryTypeFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<DailyJournalResponse>(
        `/api/v1/accounting/daily-journal/?${params.toString()}`
      );
      setData(res);
      if (!selectedDate && !allDates && !search.trim() && res.date) {
        setSelectedDate(res.date);
      }
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, allDates, branchFilter, entryTypeFilter, search]);

  const handleClearFilters = () => {
    setSelectedDate('');
    setAllDates(true);
    setEntryTypeFilter('');
    setSearch('');
  };

  const handleOpenPrint = () => {
    if (!data) return;
    const headers = [
      t('accounting.daily.colEntry'),
      t('accounting.entry.branch'),
      t('accounting.daily.colAccount'),
      t('accounting.daily.colDescription'),
      t('accounting.daily.colDebit'),
      t('accounting.daily.colCredit'),
    ];
    const rows = (data.movements ?? []).map((m) => {
      const isUsd = m.currency === 'USD';
      const dr = isUsd ? Number(m.debit_usd) : Number(m.debit_iqd);
      const cr = isUsd ? Number(m.credit_usd) : Number(m.credit_iqd);
      const fmt = (v: number) =>
        v === 0
          ? '—'
          : isUsd
          ? `$${formatDecimalString(String(v), true)}`
          : `${formatDecimalString(String(v), true)} ${t('common.iqdShort')}`;
      return [
        m.entry_number,
        m.branch_name,
        `${m.account_code} — ${m.account_name}`,
        m.description || '—',
        fmt(dr),
        fmt(cr),
      ];
    });
    const ttls = data.totals;
    const summaryCards: Array<{ label: string; value: string; tone?: 'navy' | 'green' | 'red' | 'amber' | 'blue' }> = [
      { label: `${t('accounting.daily.totalDebitToday')} (${t('common.iqdShort')})`, value: `${formatDecimalString(ttls?.iqd_debit, true)} ${t('common.iqdShort')}`, tone: 'green' },
      { label: `${t('accounting.daily.totalCreditToday')} (${t('common.iqdShort')})`, value: `${formatDecimalString(ttls?.iqd_credit, true)} ${t('common.iqdShort')}`, tone: 'red' },
    ];
    if (Number(ttls?.usd_debit || 0) > 0 || Number(ttls?.usd_credit || 0) > 0) {
      summaryCards.push(
        { label: `${t('accounting.daily.totalDebitToday')} ($)`, value: `$${formatDecimalString(ttls?.usd_debit, true)}`, tone: 'blue' },
        { label: `${t('accounting.daily.totalCreditToday')} ($)`, value: `$${formatDecimalString(ttls?.usd_credit, true)}`, tone: 'amber' }
      );
    }
    summaryCards.push({
      label: t('accounting.daily.cashBalance'),
      value: `${formatDecimalString(ttls?.cash_balance_iqd, true)} ${t('common.iqdShort')}`,
      tone: 'navy',
    });
    const html = buildFormattedReportHtml(
      `${t('accounting.daily.title')} — ${data.date || selectedDate}`,
      session?.active_company?.name ?? t('brand.name'),
      headers,
      rows,
      dir,
      {
        subtitle: `${t('accounting.daily.entriesToday')}: ${data.entries_count} • ${t('accounting.daily.movementsCount', { count: data.movements_count })}`,
        summaryCards,
      }
    );
    setPrintHtml(html);
  };

  useEffect(() => {
    void loadDaily();
  }, [loadDaily, session?.active_company?.id, session?.active_branch?.id]);

  const availableBranches = session?.available_branches ?? [];
  const canFilterBranch = session?.branch_scope === 'ALL_BRANCHES' && availableBranches.length > 1;
  const totals = data?.totals;
  const pagination = useListPagination(data?.movements ?? [], 25);

  return (
    <div data-testid="daily-journal-view">
      {/* Header Row matching Reference Image 2 */}
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('accounting.daily.title')}</h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
            <span className="pill-badge" style={{ backgroundColor: '#ffffff', color: '#0b2142', border: '1px solid #cbd5e1' }}>
              <MapPin size={14} color="#0d9488" />
              {canFilterBranch ? (
                <select
                  className="branch-select"
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  style={{ color: '#0b2142', fontWeight: 700 }}
                >
                  <option value="ALL">{t('common.allBranches')}</option>
                  {availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span>{session?.active_branch?.name}</span>
              )}
            </span>

            <DateField
              value={selectedDate}
              onChange={(val) => {
                setSelectedDate(val);
                setAllDates(!val);
              }}
              testId="daily-date-input"
              style={{ minWidth: 165 }}
            />

            <button
              type="button"
              className="btn-ref-outline"
              onClick={handleClearFilters}
              data-testid="daily-clear-filters-btn"
            >
              <RotateCcw size={14} />
              <span>{t('accounting.daily.clearFilters')}</span>
            </button>
          </div>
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
              data-testid="daily-search-input"
            />
          </div>

          <button
            type="button"
            className="btn-ref-outline"
            disabled={loading || !data}
            onClick={handleOpenPrint}
            data-testid="daily-journal-print-btn"
          >
            <Printer size={15} />
            <span>{t('common.print')}</span>
          </button>

          {canManage && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={onNewEntry}
              data-testid="daily-new-entry-btn"
            >
              <Plus size={16} />
              <span>{t('accounting.daily.newManualEntry')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 White Rounded KPI Summary Cards matching Reference Image 2 (IQD and USD strictly separate) */}
      <div className="kpi-grid-4">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.daily.totalDebitToday')}</div>
            <div className="kpi-value" dir="ltr" data-testid="daily-iqd-debit">
              {formatDecimalString(totals?.iqd_debit, true)} {t('common.iqdShort')}
            </div>
            <div className="kpi-sub-pill" dir="ltr" data-testid="daily-usd-debit">
              {t('accounting.daily.andUsd', {
                amount: formatDecimalString(totals?.usd_debit, true),
              })}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green">
            <ArrowDownLeft size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.daily.totalCreditToday')}</div>
            <div className="kpi-value" dir="ltr" data-testid="daily-iqd-credit">
              {formatDecimalString(totals?.iqd_credit, true)} {t('common.iqdShort')}
            </div>
            <div className="kpi-sub-pill" dir="ltr" data-testid="daily-usd-credit">
              {t('accounting.daily.andUsd', {
                amount: formatDecimalString(totals?.usd_credit, true),
              })}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-red">
            <ArrowUpRight size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.daily.entriesToday')}</div>
            <div className="kpi-value" style={{ color: '#0f9d8f' }}>
              {data?.entries_count ?? 0}
            </div>
            <div className="kpi-sub-pill">
              {t('accounting.daily.movementsCount', { count: data?.movements_count ?? 0 })}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue">
            <TrendingUp size={22} />
          </span>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('accounting.daily.cashBalance')}</div>
            <div className="kpi-value" dir="ltr" data-testid="daily-cash-balance">
              {formatDecimalString(totals?.cash_balance_iqd, true)} {t('common.iqdShort')}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy">
            <Landmark size={22} />
          </span>
        </div>
      </div>

      {/* Movements Table Card matching Reference Image 2 */}
      <div className="ref-card">
        <div
          style={{
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 className="card-title" style={{ margin: 0, fontSize: 18 }}>
                {t('accounting.daily.movementsTitle')}
              </h2>
              <span className="pill-badge pill-blue">
                {t('accounting.daily.movementsCount', { count: data?.movements_count ?? 0 })}
              </span>
            </div>
            <p className="card-subtitle" style={{ marginTop: 3 }}>
              {t('accounting.daily.subtitle')}
            </p>
          </div>

          <div className="filter-chip-group">
            {(['', 'MANUAL', 'OPENING', 'REVERSAL'] as const).map((tp) => (
              <button
                key={tp || 'ALL'}
                type="button"
                className={`filter-chip ${entryTypeFilter === tp ? 'active' : ''}`}
                onClick={() => setEntryTypeFilter(tp)}
              >
                {tp ? t(`accounting.entry.types.${tp}`) : t('common.all')}
              </button>
            ))}
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 0 }}>
          <table className="daily-table">
            <thead>
              <tr>
                <th>{t('accounting.daily.time')}</th>
                <th>{t('accounting.entry.number')}</th>
                <th>{t('accounting.entry.movementType')}</th>
                <th>{t('accounting.entry.account')}</th>
                <th>{t('accounting.entry.party')}</th>
                <th>{t('accounting.entry.description')}</th>
                <th>{t('accounting.entry.debitIqd')}</th>
                <th>{t('accounting.entry.creditIqd')}</th>
                <th>{t('accounting.entry.debitUsd')}</th>
                <th>{t('accounting.entry.creditUsd')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : !data || data.movements.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: 32, color: '#64748b' }}>
                    {t('accounting.daily.noMovements')}
                  </td>
                </tr>
              ) : (
                pagination.pagedItems.map((m) => {
                  const pillCls =
                    m.movement_type === 'RECEIPT'
                      ? 'pill-green'
                      : m.movement_type === 'PAYMENT' || m.movement_type === 'REVERSAL'
                      ? 'pill-red'
                      : m.movement_type === 'OPENING'
                      ? 'pill-amber'
                      : 'pill-blue';
                  return (
                    <tr
                      key={m.id}
                      className="clickable-row"
                      onClick={() => onOpenEntry(m.entry_id)}
                      data-testid={`movement-row-${m.entry_number}`}
                    >
                      <td dir="ltr" style={{ color: '#475569', fontWeight: 600 }}>
                        {m.time}
                      </td>
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {m.entry_number}
                        </span>
                      </td>
                      <td>
                        <span className={`pill-badge ${pillCls}`}>
                          {t(`accounting.entry.movements.${m.movement_type}`)}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, color: '#0b2142' }}>
                          <Wallet size={14} color="#0f9d8f" />
                          <span>{m.account_name}</span>
                        </div>
                      </td>
                      <td>{m.party_name || '—'}</td>
                      <td>{m.description || '—'}</td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.debit_iqd)}
                      </td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.credit_iqd)}
                      </td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.debit_usd)}
                      </td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(m.credit_usd)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="daily-journal" />

        {/* Bottom Separate IQD & USD Summary Footer matching Reference Image 2 */}
        <div className="daily-summary-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <FileSpreadsheet size={18} color="#0f9d8f" />
            <div>
              <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                {t('accounting.daily.iqdTotals')}
              </div>
              <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 15 }} dir="ltr">
                {t('accounting.entry.debit')}: {formatDecimalString(totals?.iqd_debit, true)} |{' '}
                {t('accounting.entry.credit')}: {formatDecimalString(totals?.iqd_credit, true)} {t('common.iqd')}
              </div>
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
              {t('accounting.daily.usdTotals')}
            </div>
            <div style={{ fontWeight: 800, color: '#0f766e', fontSize: 15 }} dir="ltr">
              {t('accounting.entry.debit')}: {formatDecimalString(totals?.usd_debit, true)} |{' '}
              {t('accounting.entry.credit')}: {formatDecimalString(totals?.usd_credit, true)} USD
            </div>
          </div>
        </div>
      </div>

      {printHtml && (
        <PrintDocumentModal
          title={`${t('accounting.daily.title')} — ${data?.date || selectedDate}`}
          previewHtml={printHtml}
          mode="A4"
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
};
