import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Copy,
  Eye,
  MessageCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { SalesInvoiceItem } from '../../api/types';
import { ConfirmActionDialog, type ConfirmActionConfig } from '../../components/ConfirmActionDialog';
import { DateField } from '../../components/DateField';
import { DocumentStatusFilter } from '../../components/DocumentStatusFilter';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { MoneyInput } from '../../components/MoneyInput';
import { RowActions } from '../../components/RowActions';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';
import { PrintInvoiceModal } from './PrintInvoiceModal';

import { currencySymbol } from '../../utils/currency';
interface SalesInvoicesListViewProps {
  onOpenInvoice: (invoiceId: string, invoiceNumber: string) => void;
  onNewInvoice: () => void;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
  onGoReturns?: () => void;
}

export const SalesInvoicesListView: React.FC<SalesInvoicesListViewProps> = ({
  onOpenInvoice,
  onNewInvoice,
  onOpenJournalEntry,
  onGoReturns,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canManage = hasPermission('sales.manage');
  const canViewPrices = hasPermission('sales.view_prices');
  const canCancel = hasPermission('sales.return_cancel');

  const [invoices, setInvoices] = useState<SalesInvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [advOpen, setAdvOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | 'IQD' | 'USD'>('ALL');
  const [posFilter, setPosFilter] = useState<'ALL' | 'POS' | 'STANDARD'>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmCfg, setConfirmCfg] = useState<ConfirmActionConfig | null>(null);
  const [printTarget, setPrintTarget] = useState<{ invoice: SalesInvoiceItem; mode: 'A4' | 'THERMAL' } | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter && statusFilter !== 'ACTIVE' && statusFilter !== 'ALL') {
        params.set('status', statusFilter);
      }
      if (dateFrom) params.set('date_from', dateFrom);
      if (dateTo) params.set('date_to', dateTo);
      setInvoices(await apiRequest<SalesInvoiceItem[]>(`/api/v1/sales/invoices/?${params.toString()}`));
    } catch {
      setInvoices([]);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, dateFrom, dateTo]);

  const applyDatePreset = (preset: 'today' | 'week' | 'month' | 'year') => {
    const today = new Date();
    const toStr = today.toISOString().slice(0, 10);
    const from = new Date(today);
    if (preset === 'week') from.setDate(today.getDate() - 7);
    else if (preset === 'month') from.setDate(1);
    else if (preset === 'year') { from.setMonth(0); from.setDate(1); }
    setDateFrom(from.toISOString().slice(0, 10));
    setDateTo(toStr);
  };

  const resetAdvanced = () => {
    setDateFrom('');
    setDateTo('');
    setStatusFilter('ACTIVE');
    setCurrencyFilter('ALL');
    setPosFilter('ALL');
    setPaymentFilter('ALL');
    setMinAmount('');
    setMaxAmount('');
  };

  const activeAdvCount = [
    dateFrom,
    dateTo,
    statusFilter && statusFilter !== 'ACTIVE' ? statusFilter : '',
    currencyFilter !== 'ALL' ? currencyFilter : '',
    posFilter !== 'ALL' ? posFilter : '',
    paymentFilter !== 'ALL' ? paymentFilter : '',
    minAmount,
    maxAmount,
  ].filter(Boolean).length;

  const cancelledCount = useMemo(
    () => invoices.filter((inv) => inv.status === 'CANCELLED').length,
    [invoices]
  );

  useDataSync(() => {
    void loadInvoices();
  });

  const displayedInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (statusFilter === 'ACTIVE' && inv.status === 'CANCELLED') return false;
      if (currencyFilter !== 'ALL' && inv.currency !== currencyFilter) return false;
      if (posFilter === 'POS' && !inv.is_pos) return false;
      if (posFilter === 'STANDARD' && inv.is_pos) return false;
      const rem = Number(inv.remaining_amount ?? 0);
      if (paymentFilter === 'PAID' && rem > 0) return false;
      if (paymentFilter === 'UNPAID' && rem <= 0) return false;
      const tot = Number(inv.total_amount ?? 0);
      if (minAmount !== '' && tot < Number(minAmount)) return false;
      if (maxAmount !== '' && tot > Number(maxAmount)) return false;
      return true;
    });
  }, [invoices, statusFilter, currencyFilter, posFilter, paymentFilter, minAmount, maxAmount]);

  const pagination = useListPagination(displayedInvoices, 25);

  const salesKpi = useMemo(() => {
    const activeIqd = displayedInvoices.filter(
      (i) => i.currency === 'IQD' && i.status !== 'CANCELLED' && i.status !== 'DRAFT'
    );
    const gross = activeIqd.reduce((acc, i) => acc + (Number(i.total_amount) || 0), 0);
    const retAndAllow = activeIqd.reduce(
      (acc, i) => acc + (Number(i.returned_amount) || 0) + (Number(i.allowance_amount) || 0),
      0
    );
    const net = Math.max(0, gross - retAndAllow);
    const paid = activeIqd.reduce((acc, i) => acc + (Number(i.paid_amount) || 0), 0);
    const remaining = Math.max(0, net - paid);
    return { gross, retAndAllow, net, paid, remaining };
  }, [displayedInvoices]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices, session?.active_company?.id, session?.active_branch?.id]);

  const handleExport = (mode: 'excel' | 'print') => {
    const headers = [
      t('sales.invoices.number'),
      t('sales.invoices.date'),
      t('sales.invoices.customer'),
      t('sales.invoices.branch'),
      ...(canViewPrices ? [t('sales.invoices.total'), t('sales.invoices.returned'), t('sales.invoices.paid'), t('sales.invoices.remaining')] : []),
      t('accounting.entry.status'),
    ];
    const rows = displayedInvoices.map((inv) => [
      inv.invoice_number,
      inv.invoice_date,
      inv.customer_name,
      inv.branch_name,
      ...(canViewPrices
        ? [
            `${inv.total_amount ?? '0'} ${currencySymbol(inv.currency)}`,
            `${inv.returned_amount ?? '0'} ${currencySymbol(inv.currency)}`,
            `${inv.paid_amount ?? '0'} ${currencySymbol(inv.currency)}`,
            `${inv.remaining_amount ?? '0'} ${currencySymbol(inv.currency)}`,
          ]
        : []),
      t(`sales.invoices.statuses.${inv.status}`),
    ]);
    if (mode === 'excel') {
      exportTableToExcel('ledar-sales-invoices.csv', headers, rows);
    } else {
      printTableReport(t('sales.invoices.title'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
    }
  };

  const handleDuplicate = async (inv: SalesInvoiceItem) => {
    setError(null);
    try {
      const detail = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${inv.id}/`);
      const created = await apiRequest<SalesInvoiceItem>('/api/v1/sales/invoices/', {
        method: 'POST',
        body: {
          invoice_date: new Date().toISOString().slice(0, 10),
          customer_name: detail.customer_name,
          currency: detail.currency,
          exchange_rate: detail.exchange_rate,
          price_tier: detail.price_tier,
          discount_amount: detail.discount_amount ?? '0',
          paid_amount: '0',
          auto_post: false,
          notes: `${detail.invoice_number} (نسخة)`,
          lines: detail.lines.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity,
            unit_price: l.unit_price ?? '0',
            line_discount: l.line_discount ?? '0',
          })),
        },
      });
      await loadInvoices();
      onOpenInvoice(created.id, created.invoice_number);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const openPrint = async (inv: SalesInvoiceItem, mode: 'A4' | 'THERMAL') => {
    try {
      const detail = await apiRequest<SalesInvoiceItem>(`/api/v1/sales/invoices/${inv.id}/`);
      setPrintTarget({ invoice: detail, mode });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    }
  };

  const shareWhatsApp = (inv: SalesInvoiceItem) => {
    const msg = t('sales.invoices.whatsappText', {
      number: inv.invoice_number,
      company: session?.active_company?.name ?? t('brand.name'),
      total: formatDecimalString(inv.total_amount, true),
      remaining: formatDecimalString(inv.remaining_amount, true),
      currency: inv.currency,
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="sales-pro-view" data-testid="sales-invoices-list-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#2563eb' }}>
            <Receipt size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('sales.invoices.title')}</h1>
            <p className="card-subtitle">{t('sales.invoices.subtitle')}</p>
          </div>
        </div>

        <div className="ref-toolbar">
          <div className="topbar-search">
            <Search size={15} className="topbar-search-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.quickSearch')}
              style={{ width: 190, backgroundColor: '#ffffff' }}
            />
          </div>

          <DocumentStatusFilter
            value={statusFilter}
            onChange={setStatusFilter}
            cancelledCount={cancelledCount}
            testIdPrefix="sales-invoices"
            extraOptions={[
              { value: 'DRAFT', label: t('sales.invoices.statuses.DRAFT') },
              { value: 'POSTED', label: t('sales.invoices.statuses.POSTED') },
              { value: 'PARTIALLY_RETURNED', label: t('sales.invoices.statuses.PARTIALLY_RETURNED') },
              { value: 'RETURNED', label: t('sales.invoices.statuses.RETURNED') },
            ]}
          />

          <button
            type="button"
            className={`adv-search-btn ${advOpen || activeAdvCount > 0 ? 'active' : ''}`}
            onClick={() => setAdvOpen((v) => !v)}
            data-testid="sales-invoices-adv-search-btn"
          >
            <SlidersHorizontal size={15} />
            <span>{t('advSearch.button')}</span>
            {activeAdvCount > 0 && <span className="adv-search-badge">{activeAdvCount}</span>}
          </button>

          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix="sales-invoices"
          />

          {canManage && (() => {
            let draftTime = '';
            try {
              const raw = localStorage.getItem(`ledar_nsi_draft_${session?.active_company?.id ?? 'default'}`);
              if (raw) {
                const parsed = JSON.parse(raw);
                const hasContent =
                  parsed &&
                  ((Array.isArray(parsed.lines) && parsed.lines.some((l: { product_id?: string }) => l.product_id)) ||
                    Boolean(parsed.customerName && String(parsed.customerName).trim()));
                if (hasContent) draftTime = String(parsed.savedAt || '');
              }
            } catch {
              // ignore
            }
            return (
              <>
                {draftTime && (
                  <button
                    type="button"
                    className="btn-ref-outline"
                    style={{ background: '#fffbeb', borderColor: '#f59e0b', color: '#b45309' }}
                    onClick={() => {
                      try {
                        sessionStorage.setItem('ledar_resume_sales_draft', '1');
                      } catch {
                        // ignore
                      }
                      onNewInvoice();
                    }}
                    data-testid="sales-resume-draft-btn"
                  >
                    <RotateCcw size={15} />
                    <span>{t('salesDetail.resumeDraftBtn', { time: draftTime })}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ref-teal"
                  onClick={() => {
                    try {
                      sessionStorage.removeItem('ledar_resume_sales_draft');
                    } catch {
                      // ignore
                    }
                    window.dispatchEvent(new CustomEvent('ledar:blank-sales-invoice'));
                    onNewInvoice();
                  }}
                  data-testid="sales-new-blank-invoice-btn"
                >
                  <Plus size={16} />
                  <span>{t('salesDetail.newBlankInvoice')}</span>
                </button>
              </>
            );
          })()}
        </div>
      </div>

      {advOpen && (
        <div className="adv-search-panel" data-testid="sales-invoices-adv-search-panel">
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
              <label className="field-label">{t('ai.dateFrom')}</label>
              <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('ai.dateFrom')} />
            </div>
            <div className="field">
              <label className="field-label">{t('ai.dateTo')}</label>
              <DateField value={dateTo} onChange={setDateTo} placeholder={t('ai.dateTo')} />
            </div>
            <div className="field">
              <label className="field-label">{t('accounting.entry.currency')}</label>
              <select className="select" value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | 'IQD' | 'USD')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="IQD">{t('common.iqdShort')}</option>
                <option value="USD">$</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.invoiceType')}</label>
              <select className="select" value={posFilter} onChange={(e) => setPosFilter(e.target.value as 'ALL' | 'POS' | 'STANDARD')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="STANDARD">{t('advSearch.standardInvoice')}</option>
                <option value="POS">{t('advSearch.posInvoice')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.paymentState')}</label>
              <select className="select" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value as 'ALL' | 'PAID' | 'UNPAID')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="PAID">{t('advSearch.fullyPaid')}</option>
                <option value="UNPAID">{t('advSearch.hasRemaining')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.minAmount')}</label>
              <MoneyInput className="input" currency="IQD" value={minAmount} onValueChange={setMinAmount} placeholder="0" />
            </div>
            <div className="field">
              <label className="field-label">{t('advSearch.maxAmount')}</label>
              <MoneyInput className="input" currency="IQD" value={maxAmount} onValueChange={setMaxAmount} placeholder="∞" />
            </div>
          </div>
        </div>
      )}

      {canViewPrices && (
        <div className="sales-pro-kpi-strip" data-testid="sales-invoices-kpi-strip">
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}>
              <Receipt size={18} />
            </span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('sales.invoices.title')}</span>
              <span className="sales-pro-kpi-value" dir="ltr">{displayedInvoices.length}</span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}>
              <BookOpen size={18} />
            </span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('kpiExtra.netAfterReturns')}</span>
              <span className="sales-pro-kpi-value" dir="ltr">
                {formatDecimalString(String(salesKpi.net), true)} {t('common.iqdShort')}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#d97706' }}>
              <RotateCcw size={18} />
            </span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('kpiExtra.returnsAndAllowances')}</span>
              <span className="sales-pro-kpi-value" style={{ color: '#d97706' }} dir="ltr">
                {formatDecimalString(String(salesKpi.retAndAllow), true)} {t('common.iqdShort')}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}>
              <Printer size={18} />
            </span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('sales.invoices.paid')}</span>
              <span className="sales-pro-kpi-value" style={{ color: '#059669' }} dir="ltr">
                {formatDecimalString(String(salesKpi.paid), true)} {t('common.iqdShort')}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}>
              <RotateCcw size={18} />
            </span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('sales.invoices.remaining')}</span>
              <span className="sales-pro-kpi-value" style={{ color: '#dc2626' }} dir="ltr">
                {formatDecimalString(String(salesKpi.remaining), true)} {t('common.iqdShort')}
              </span>
            </div>
          </div>
        </div>
      )}

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('sales.invoices.number')}</th>
                <th className="col-hide-sm">{t('sales.invoices.date')}</th>
                <th>{t('sales.invoices.customer')}</th>
                <th className="col-hide-md">{t('sales.invoices.branch')}</th>
                {canViewPrices && (
                  <>
                    <th>{t('sales.invoices.total')}</th>
                    <th className="col-hide-sm">{t('sales.invoices.returned')}</th>
                    <th className="col-hide-sm">{t('sales.invoices.paid')}</th>
                    <th className="col-hide-sm">{t('sales.invoices.remaining')}</th>
                  </>
                )}
                <th className="col-hide-sm">{t('accounting.entry.status')}</th>
                <th className="col-actions">{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={canViewPrices ? 10 : 6} style={{ textAlign: 'center', padding: 28 }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : displayedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={canViewPrices ? 10 : 6} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    {t('sales.invoices.empty')}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((inv) => {
                  const cls =
                    inv.status === 'POSTED'
                      ? 'pill-green'
                      : inv.status === 'DRAFT'
                      ? 'pill-amber'
                      : inv.status === 'PARTIALLY_RETURNED'
                      ? 'pill-blue'
                      : 'pill-red';
                  return (
                    <tr
                      key={inv.id}
                      className="clickable-row"
                      onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                      data-testid={`invoice-row-${inv.invoice_number}`}
                    >
                      <td><span className="pill-doc" dir="ltr">{inv.invoice_number}</span></td>
                      <td dir="ltr" className="col-hide-sm">{inv.invoice_date}</td>
                      <td style={{ fontWeight: 700, color: '#0b2142' }}>{inv.customer_name}</td>
                      <td className="col-hide-md">{inv.branch_name}</td>
                      {canViewPrices && (
                        <>
                          <td dir="ltr" className="num-cell">{formatDecimalString(inv.total_amount, true)} {inv.currency === 'USD' ? '$' : t('common.iqdShort')}</td>
                          <td dir="ltr" className="num-cell col-hide-sm" style={{ color: Number(inv.returned_amount ?? 0) > 0 ? '#d97706' : '#94a3b8', fontWeight: Number(inv.returned_amount ?? 0) > 0 ? 700 : 400 }}>
                            {Number(inv.returned_amount ?? 0) > 0 ? formatDecimalString(inv.returned_amount, true) : '—'}
                            {Number(inv.allowance_amount ?? 0) > 0 && (
                              <div style={{ fontSize: 10.5, color: '#7c3aed', fontWeight: 700 }}>
                                {t('reports.salesAllowances')}: {formatDecimalString(inv.allowance_amount, true)}
                              </div>
                            )}
                          </td>
                          <td dir="ltr" className="num-cell col-hide-sm" style={{ color: '#059669' }}>{formatDecimalString(inv.paid_amount, true)}</td>
                          <td dir="ltr" className="num-cell col-hide-sm" style={{ color: '#dc2626' }}>{formatDecimalString(inv.remaining_amount, true)}</td>
                        </>
                      )}
                      <td className="col-hide-sm"><span className={`pill-badge ${cls}`}>{t(`sales.invoices.statuses.${inv.status}`)}</span></td>
                      <td className="col-actions">
                        <RowActions
                          rowTestId={inv.invoice_number}
                          actions={[
                            {
                              key: 'view',
                              label: t('tableActions.view'),
                              icon: <Eye size={14} />,
                              tone: 'navy',
                              onClick: () => onOpenInvoice(inv.id, inv.invoice_number),
                            },
                            {
                              key: 'postDraft',
                              label: t('accounting.entry.postEntry'),
                              icon: <CheckCircle2 size={14} />,
                              tone: 'green',
                              hidden: !canManage || inv.status !== 'DRAFT',
                              onClick: async () => {
                                await apiRequest(`/api/v1/sales/invoices/${inv.id}/post/`, { method: 'POST' });
                                await loadInvoices();
                              },
                            },
                            {
                              key: 'printA4',
                              label: t('tableActions.printA4'),
                              icon: <Printer size={14} />,
                              tone: 'blue',
                              hidden: !canViewPrices,
                              onClick: () => void openPrint(inv, 'A4'),
                            },
                            {
                              key: 'thermal',
                              label: t('tableActions.printThermal'),
                              icon: <Receipt size={14} />,
                              tone: 'purple',
                              hidden: !canViewPrices,
                              onClick: () => void openPrint(inv, 'THERMAL'),
                            },
                            {
                              key: 'whatsapp',
                              label: t('tableActions.whatsapp'),
                              icon: <MessageCircle size={14} />,
                              tone: 'green',
                              hidden: !canViewPrices,
                              onClick: () => shareWhatsApp(inv),
                            },
                            {
                              key: 'je',
                              label: t('tableActions.openJournal'),
                              icon: <BookOpen size={14} />,
                              tone: 'teal',
                              hidden: !inv.journal_entry_id,
                              onClick: () =>
                                inv.journal_entry_id &&
                                onOpenJournalEntry?.(inv.journal_entry_id, inv.journal_entry_number ?? undefined),
                            },
                            {
                              key: 'return',
                              label: t('tableActions.createReturn'),
                              icon: <RotateCcw size={14} />,
                              tone: 'amber',
                              hidden: !canCancel || (inv.status !== 'POSTED' && inv.status !== 'PARTIALLY_RETURNED'),
                              onClick: () => {
                                try {
                                  sessionStorage.setItem('ledar_pending_return_invoice_id', inv.id);
                                } catch {
                                  // ignore
                                }
                                onGoReturns?.();
                              },
                            },
                            {
                              key: 'duplicate',
                              label: t('tableActions.duplicate'),
                              icon: <Copy size={14} />,
                              tone: 'teal',
                              hidden: !canManage,
                              onClick: () => void handleDuplicate(inv),
                            },
                            {
                              key: 'cancel',
                              label: t('tableActions.cancel'),
                              icon: <XCircle size={14} />,
                              tone: 'red',
                              hidden: !canCancel || inv.status !== 'POSTED',
                              onClick: () =>
                                setConfirmCfg({
                                  title: t('tableActions.confirmCancelTitle'),
                                  targetName: `${inv.invoice_number} — ${inv.customer_name}`,
                                  impact: t('tableActions.impactCancelInvoice'),
                                  confirmLabel: t('tableActions.cancel'),
                                  tone: 'danger',
                                  requireReason: true,
                                  onConfirm: async (reason) => {
                                    setError(null);
                                    try {
                                      await apiRequest(`/api/v1/sales/invoices/${inv.id}/cancel/`, {
                                        method: 'POST',
                                        body: { reason },
                                      });
                                      await loadInvoices();
                                    } catch (err) {
                                      setError(err instanceof ApiError ? err.message : t('common.error'));
                                    }
                                  },
                                }),
                              testId: `cancel-sales-inv-${inv.invoice_number}`,
                            },
                            {
                              key: 'delete',
                              label: t('tableActions.delete'),
                              icon: <Trash2 size={14} />,
                              tone: 'red',
                              hidden: !canManage || inv.status !== 'DRAFT',
                              onClick: () =>
                                setConfirmCfg({
                                  title: t('tableActions.confirmDeleteTitle'),
                                  targetName: inv.invoice_number,
                                  impact: t('tableActions.impactDeleteDraft'),
                                  confirmLabel: t('tableActions.delete'),
                                  tone: 'danger',
                                  showReason: true,
                                  onConfirm: async () => {
                                    setError(null);
                                    try {
                                      await apiRequest(`/api/v1/sales/invoices/${inv.id}/`, { method: 'DELETE' });
                                      await loadInvoices();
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

        {/* Dedicated Mobile Sales Invoice Cards */}
        <div className="mobile-cards-list" data-testid="mobile-sales-cards">
          {loading ? (
            <div className="mobile-empty">{t('common.loading')}</div>
          ) : invoices.length === 0 ? (
            <div className="mobile-empty">{t('sales.invoices.empty')}</div>
          ) : (
            pagination.pageItems.map((inv) => {
              const cls =
                inv.status === 'POSTED'
                  ? 'pill-green'
                  : inv.status === 'CANCELLED'
                  ? 'pill-red'
                  : 'pill-amber';
              return (
                <div
                  key={inv.id}
                  className="mobile-data-card"
                  onClick={() => onOpenInvoice(inv.id, inv.invoice_number)}
                  data-testid={`mobile-sales-card-${inv.invoice_number}`}
                >
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{inv.invoice_number}</span>
                    <span className={`pill-badge ${cls}`}>{t(`sales.invoices.statuses.${inv.status}`)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong style={{ color: '#0b2142', fontSize: 14 }}>{inv.customer_name}</strong>
                    <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{inv.invoice_date}</span>
                  </div>
                  {canViewPrices && (
                    <div className="mobile-card-grid">
                      <div>
                        <span>{t('sales.invoices.total')}</span>
                        <strong dir="ltr">{formatDecimalString(inv.total_amount, true)} {inv.currency === 'USD' ? '$' : t('common.iqdShort')}</strong>
                      </div>
                      <div>
                        <span>{t('sales.invoices.paid')}</span>
                        <strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(inv.paid_amount, true)}</strong>
                      </div>
                      <div>
                        <span>{t('sales.invoices.remaining')}</span>
                        <strong dir="ltr" style={{ color: Number(inv.remaining_amount) > 0 ? '#dc2626' : '#059669' }}>
                          {formatDecimalString(inv.remaining_amount, true)}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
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
          testId="sales-invoices-pagination"
        />
      </div>

      {printTarget && (
        <PrintInvoiceModal
          invoice={printTarget.invoice}
          mode={printTarget.mode}
          onClose={() => setPrintTarget(null)}
        />
      )}
      <ConfirmActionDialog config={confirmCfg} onClose={() => setConfirmCfg(null)} />
    </div>
  );
};
