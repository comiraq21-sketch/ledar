import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BookOpen,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { StockMovementItem, WarehouseStatsItem } from '../../api/types';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface MovementsViewProps {
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
}

const MOVEMENT_TYPE_KEYS = [
  'OPENING_IN',
  'PURCHASE_IN',
  'PURCHASE_RETURN_OUT',
  'SALE_OUT',
  'SALE_RETURN_IN',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
] as const;

export const MovementsView: React.FC<MovementsViewProps> = ({ onOpenJournalEntry }) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const [movements, setMovements] = useState<StockMovementItem[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseStatsItem[]>([]);
  const [search, setSearch] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minCost, setMinCost] = useState('');
  const [maxCost, setMaxCost] = useState('');
  const [advOpen, setAdvOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (warehouseFilter) params.set('warehouse_id', warehouseFilter);
      if (typeFilter) params.set('movement_type', typeFilter);
      if (dateFrom) params.set('date_from', dateFrom);
      if (dateTo) params.set('date_to', dateTo);
      const [moves, whs] = await Promise.all([
        apiRequest<StockMovementItem[]>(`/api/v1/inventory/movements/?${params.toString()}`),
        apiRequest<WarehouseStatsItem[]>('/api/v1/inventory/warehouses/'),
      ]);
      setMovements(moves);
      setWarehouses(whs);
    } catch {
      setMovements([]);
    } finally {
      setLoading(false);
    }
  }, [warehouseFilter, typeFilter, dateFrom, dateTo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeAdvCount = useMemo(() => {
    let c = 0;
    if (warehouseFilter) c++;
    if (typeFilter) c++;
    if (directionFilter !== 'ALL') c++;
    if (dateFrom) c++;
    if (dateTo) c++;
    if (minCost.trim()) c++;
    if (maxCost.trim()) c++;
    return c;
  }, [warehouseFilter, typeFilter, directionFilter, dateFrom, dateTo, minCost, maxCost]);

  const applyDatePreset = (preset: 'today' | 'week' | 'month' | 'year') => {
    const now = new Date();
    const to = now.toISOString().slice(0, 10);
    const start = new Date(now);
    if (preset === 'week') start.setDate(now.getDate() - 7);
    else if (preset === 'month') start.setDate(1);
    else if (preset === 'year') start.setMonth(0, 1);
    setDateFrom(start.toISOString().slice(0, 10));
    setDateTo(to);
  };

  const resetAdvanced = () => {
    setWarehouseFilter('');
    setTypeFilter('');
    setDirectionFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setMinCost('');
    setMaxCost('');
  };

  const displayedMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minVal = minCost.trim() ? Number(minCost) : null;
    const maxVal = maxCost.trim() ? Number(maxCost) : null;
    return movements.filter((m) => {
      if (q) {
        const hay = `${m.document_number} ${m.product_name} ${m.product_code} ${m.warehouse_name} ${m.journal_entry_number ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (directionFilter === 'IN' && Number(m.quantity_in) <= 0) return false;
      if (directionFilter === 'OUT' && Number(m.quantity_out) <= 0) return false;
      const cost = Number(m.total_cost_iqd || 0);
      if (minVal !== null && !Number.isNaN(minVal) && cost < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && cost > maxVal) return false;
      return true;
    });
  }, [movements, search, directionFilter, minCost, maxCost]);

  const kpiStats = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    let totalCost = 0;
    for (const m of displayedMovements) {
      totalIn += Number(m.quantity_in || 0);
      totalOut += Number(m.quantity_out || 0);
      totalCost += Number(m.total_cost_iqd || 0);
    }
    return { count: displayedMovements.length, totalIn, totalOut, totalCost };
  }, [displayedMovements]);
  const pagination = useListPagination(displayedMovements, 25);

  const getTypeLabel = (code: string) => {
    const key = `inventory.movements.types.${code}`;
    const translated = t(key);
    return translated === key ? code : translated;
  };

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('inventory.movements.docNumber'),
      t('inventory.movements.date'),
      t('inventory.movements.type'),
      t('inventory.movements.warehouse'),
      t('inventory.movements.product'),
      t('inventory.movements.qtyIn'),
      t('inventory.movements.qtyOut'),
      t('inventory.movements.unitCost'),
      t('inventory.movements.totalCost'),
      t('inventory.movements.journalEntry'),
    ];
    const rows = displayedMovements.map((m) => [
      m.document_number,
      m.movement_date,
      getTypeLabel(m.movement_type),
      m.warehouse_name,
      m.product_name,
      m.quantity_in,
      m.quantity_out,
      m.unit_cost_iqd,
      m.total_cost_iqd,
      m.journal_entry_number ?? '',
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-stock-movements.csv', headers, rows);
    } else {
      printTableReport(t('inventory.movements.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  return (
    <div className="sales-pro-view" data-testid="inventory-movements-view">
      {/* Executive Hero Header */}
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#2563eb' }}>
            <Activity size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('inventory.movements.title')}</h1>
            <p className="card-subtitle">{session?.active_company?.name}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('inventory.movements.searchPlaceholder')}
              style={{ width: 200, backgroundColor: '#ffffff' }}
              data-testid="movements-search-input"
            />
          </div>
          <button
            type="button"
            className={`adv-search-btn ${advOpen || activeAdvCount > 0 ? 'active' : ''}`}
            onClick={() => setAdvOpen((v) => !v)}
            data-testid="movements-adv-search-btn"
          >
            <SlidersHorizontal size={15} />
            <span>{t('advSearch.button')}</span>
            {activeAdvCount > 0 && <span className="adv-search-badge">{activeAdvCount}</span>}
          </button>
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="movements"
          />
        </div>
      </div>

      {/* Collapsible Advanced Search Panel */}
      {advOpen && (
        <div className="adv-search-panel" data-testid="movements-adv-search-panel">
          <div className="adv-search-header">
            <span className="adv-search-title">
              <SlidersHorizontal size={16} /> {t('advSearch.title')}
            </span>
            <div className="adv-presets-row">
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('today')}>{t('advSearch.today')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('week')}>{t('advSearch.thisWeek')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('month')}>{t('advSearch.thisMonth')}</button>
              <button type="button" className="adv-preset-chip" onClick={() => applyDatePreset('year')}>{t('advSearch.thisYear')}</button>
              <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={resetAdvanced}>
                <RotateCcw size={13} /> {t('advSearch.reset')}
              </button>
            </div>
          </div>
          <div className="adv-search-grid">
            <div className="field">
              <label className="field-label">{t('inventory.movements.warehouse')}</label>
              <select className="select" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}>
                <option value="">{t('inventory.allWarehouses')}</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.movements.type')}</label>
              <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">{t('common.all')}</option>
                {MOVEMENT_TYPE_KEYS.map((k) => (
                  <option key={k} value={k}>{getTypeLabel(k)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('inventory.movements.direction')}</label>
              <select className="select" value={directionFilter} onChange={(e) => setDirectionFilter(e.target.value as 'ALL' | 'IN' | 'OUT')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="IN">{t('inventory.movements.qtyIn')}</option>
                <option value="OUT">{t('inventory.movements.qtyOut')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('purchases.common.dateFrom')}</label>
              <input type="date" className="input" dir="ltr" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">{t('purchases.common.dateTo')}</label>
              <input type="date" className="input" dir="ltr" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.minAmount')}</label>
              <input type="number" className="input" dir="ltr" value={minCost} onChange={(e) => setMinCost(e.target.value)} placeholder="0" />
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.maxAmount')}</label>
              <input type="number" className="input" dir="ltr" value={maxCost} onChange={(e) => setMaxCost(e.target.value)} placeholder="∞" />
            </div>
          </div>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="kpi-grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.movements.kpiCount')}</div>
            <div className="kpi-value" dir="ltr">{kpiStats.count}</div>
          </div>
          <span className="kpi-icon-box kpi-icon-navy"><Activity size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.movements.qtyIn')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#059669' }}>
              +{formatDecimalString(kpiStats.totalIn.toFixed(3), true)}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-green"><ArrowDownLeft size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.movements.qtyOut')}</div>
            <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }}>
              -{formatDecimalString(kpiStats.totalOut.toFixed(3), true)}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-red"><ArrowUpRight size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">{t('inventory.movements.totalCost')}</div>
            <div className="kpi-value" dir="ltr">
              {formatDecimalString(kpiStats.totalCost.toFixed(2), true)} {t('common.iqdShort')}
            </div>
          </div>
          <span className="kpi-icon-box kpi-icon-blue"><Banknote size={20} /></span>
        </div>
      </div>

      {/* Fixed & Properly Aligned Movements Table */}
      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0, overflowX: 'auto' }}>
          <table className="navy-table" style={{ minWidth: 960, tableLayout: 'auto' }}>
            <thead>
              <tr>
                <th style={{ whiteSpace: 'nowrap' }}>{t('inventory.movements.docNumber')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.date')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.type')}</th>
                <th style={{ whiteSpace: 'nowrap' }}>{t('inventory.movements.warehouse')}</th>
                <th style={{ minWidth: 160 }}>{t('inventory.movements.product')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.qtyIn')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.qtyOut')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.unitCost')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.totalCost')}</th>
                <th style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>{t('inventory.movements.journalEntry')}</th>
                <th className="col-actions" style={{ whiteSpace: 'nowrap' }}>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : displayedMovements.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('inventory.movements.empty')}
                  </td>
                </tr>
              ) : (
                pagination.pagedItems.map((m) => {
                  const isIn = Number(m.quantity_in) > 0;
                  const badgeCls = isIn
                    ? 'pill-green'
                    : m.movement_type === 'TRANSFER_OUT'
                    ? 'pill-blue'
                    : 'pill-red';
                  return (
                    <tr key={m.id} data-testid={`movement-row-${m.document_number}`}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span className="pill-doc" dir="ltr">
                          {m.document_number}
                        </span>
                      </td>
                      <td dir="ltr" style={{ whiteSpace: 'nowrap', textAlign: 'center', color: '#475569', fontSize: 13 }}>
                        {m.movement_date}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                        <span className={`pill-badge ${badgeCls}`}>
                          {getTypeLabel(m.movement_type)}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>{m.warehouse_name}</td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0b2142', lineHeight: 1.3 }}>{m.product_name}</div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{m.product_code}</div>
                      </td>
                      <td
                        dir="ltr"
                        style={{
                          whiteSpace: 'nowrap',
                          textAlign: 'center',
                          fontWeight: isIn ? 700 : 500,
                          color: isIn ? '#059669' : '#94a3b8',
                        }}
                      >
                        {formatDecimalString(m.quantity_in, true)}
                      </td>
                      <td
                        dir="ltr"
                        style={{
                          whiteSpace: 'nowrap',
                          textAlign: 'center',
                          fontWeight: !isIn ? 700 : 500,
                          color: !isIn ? '#dc2626' : '#94a3b8',
                        }}
                      >
                        {formatDecimalString(m.quantity_out, true)}
                      </td>
                      <td dir="ltr" style={{ whiteSpace: 'nowrap', textAlign: 'center', fontWeight: 600 }}>
                        {formatDecimalString(m.unit_cost_iqd, true)}
                      </td>
                      <td dir="ltr" style={{ whiteSpace: 'nowrap', textAlign: 'center', fontWeight: 700, color: '#0b2142' }}>
                        {formatDecimalString(m.total_cost_iqd, true)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                        {m.journal_entry_number && m.journal_entry_id ? (
                          <button
                            type="button"
                            className="pill-badge pill-green"
                            style={{ border: 'none', cursor: 'pointer' }}
                            dir="ltr"
                            onClick={() => onOpenJournalEntry?.(m.journal_entry_id!, m.journal_entry_number!)}
                          >
                            {m.journal_entry_number}
                          </button>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>—</span>
                        )}
                      </td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={m.document_number}
                          actions={[
                            {
                              key: 'je',
                              label: t('tableActions.openJournal'),
                              icon: <BookOpen size={14} />,
                              tone: 'teal',
                              hidden: !m.journal_entry_id,
                              onClick: () =>
                                m.journal_entry_id &&
                                onOpenJournalEntry?.(m.journal_entry_id, m.journal_entry_number ?? undefined),
                            },
                            {
                              key: 'print',
                              label: t('tableActions.printPdf'),
                              icon: <Printer size={14} />,
                              tone: 'blue',
                              onClick: () =>
                                printTableReport(
                                  `${t('inventory.movements.title')} ${m.document_number}`,
                                  session?.active_company?.name ?? t('brand.name'),
                                  [
                                    t('inventory.movements.docNumber'),
                                    t('inventory.movements.date'),
                                    t('inventory.movements.warehouse'),
                                    t('inventory.movements.product'),
                                    t('inventory.movements.qtyIn'),
                                    t('inventory.movements.qtyOut'),
                                    t('inventory.movements.totalCost'),
                                  ],
                                  [[m.document_number, m.movement_date, m.warehouse_name, m.product_name, m.quantity_in, m.quantity_out, m.total_cost_iqd]],
                                  dir
                                ),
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

        {/* Dedicated Mobile Cards */}
        <div className="mobile-cards-list" data-testid="mobile-movements-cards">
          {loading ? (
            <div className="mobile-empty">{t('common.loading')}</div>
          ) : displayedMovements.length === 0 ? (
            <div className="mobile-empty">{t('inventory.movements.empty')}</div>
          ) : (
            pagination.pagedItems.map((m) => {
              const isIn = Number(m.quantity_in) > 0;
              const badgeCls = isIn
                ? 'pill-green'
                : m.movement_type === 'TRANSFER_OUT'
                ? 'pill-blue'
                : 'pill-red';
              return (
                <div key={m.id} className="mobile-data-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 14 }}>{m.product_name}</div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                        <span className="pill-doc" dir="ltr">{m.document_number}</span>
                        <span className={`pill-badge ${badgeCls}`}>{getTypeLabel(m.movement_type)}</span>
                      </div>
                    </div>
                    <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{m.movement_date}</span>
                  </div>
                  <div className="mobile-card-grid">
                    <div>
                      <span>{t('inventory.movements.warehouse')}</span>
                      <strong>{m.warehouse_name}</strong>
                    </div>
                    <div>
                      <span>{isIn ? t('inventory.movements.qtyIn') : t('inventory.movements.qtyOut')}</span>
                      <strong dir="ltr" style={{ color: isIn ? '#059669' : '#dc2626' }}>
                        {isIn ? `+${formatDecimalString(m.quantity_in, true)}` : `-${formatDecimalString(m.quantity_out, true)}`}
                      </strong>
                    </div>
                    <div>
                      <span>{t('inventory.movements.totalCost')}</span>
                      <strong dir="ltr">{formatDecimalString(m.total_cost_iqd, true)} {t('common.iqdShort')}</strong>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="inventory-movements" />
      </div>
    </div>
  );
};
