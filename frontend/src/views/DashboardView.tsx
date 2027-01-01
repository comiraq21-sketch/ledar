import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Coins,
  FileText,
  MapPin,
  Package,
  PieChart,
  Plus,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { useDataSync } from '../utils/dataSync';
import { formatDecimalString } from './accounting/formatters';

import { currencySymbol } from '../utils/currency';
interface DashboardViewProps {
  onOpenAccounts?: () => void;
  onNavigateTab?: (
    tabId: string,
    parentModule: string,
    labelKey?: string,
    customLabel?: string
  ) => void;
}

interface DashboardSummary {
  branch_id: string | null;
  kpis: {
    sales_iqd: string;
    sales_label: string | null;
    purchases_iqd: string;
    purchases_usd: string;
    purchases_count: number;
    ap_iqd: string;
    ap_usd?: string;
    ap_label: string | null;
    ar_iqd: string;
    ar_usd?: string;
    ar_label: string | null;
  };
  sales_chart: {
    total_iqd: string;
    total_usd: string;
    count: number;
    series: Array<{
      date: string;
      total_iqd: string;
      total_usd: string;
      count: number;
    }>;
  };
  expenses_chart: {
    total_iqd: string;
    total_usd: string;
    count: number;
    categories: Array<{
      category_id: string;
      category_name: string;
      total_iqd: string;
      total_usd: string;
      count: number;
    }>;
  };
  latest_invoices: Array<{
    id: string;
    invoice_number: string;
    invoice_date: string;
    customer_name: string;
    branch_name: string;
    currency: string;
    total_amount: string;
    paid_amount: string;
    remaining_amount: string;
    status: string;
    is_pos: boolean;
  }>;
  low_stock: {
    total_active_products: number;
    count: number;
    items: Array<{
      id: string;
      sku: string;
      name: string;
      unit_name: string;
      quantity: string;
      reorder_level: string;
      status: 'OUT_OF_STOCK' | 'LOW_STOCK';
    }>;
  };
  recent_entries: Array<{
    id: string;
    entry_number: string;
    entry_date: string;
    branch_name: string;
    currency: string;
    total_debit: string;
    status: string;
    description: string;
  }>;
}

const EXPENSE_PALETTE = ['#0d9488', '#0b2142', '#d97706', '#2563eb', '#e11d48', '#7c3aed', '#0891b2'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatCompactAxis(val: number): string {
  return Math.round(val).toLocaleString('en-US');
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenAccounts,
  onNavigateTab,
}) => {
  const { t, dir } = useI18n();
  const { session, hasPermission } = useAuth();
  const canViewAccounting = hasPermission('accounting.view');
  const canManageSales = hasPermission('sales.manage');
  const canManageAccounting = hasPermission('accounting.manage');

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());

  // Live animated clock updating every 1 second
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const [refreshTick, setRefreshTick] = useState(0);
  useDataSync(() => setRefreshTick((n) => n + 1));

  // Load real company & branch dashboard summary — respects active branch / explicit All Branches mode
  useEffect(() => {
    let active = true;
    apiRequest<DashboardSummary>('/api/v1/reports/dashboard/')
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch(() => {
        // Keep last stable summary on transient hiccup
      });
    return () => {
      active = false;
    };
  }, [session?.active_company?.id, session?.branch_scope, session?.branch_view_mode, session?.active_branch?.id, refreshTick]);

  const userName = session?.user?.full_name ?? '';
  const companyName = session?.active_company?.name ?? '';
  const branchName =
    session?.branch_view_mode === 'ALL'
      ? t('reports.allBranches')
      : (session?.active_branch?.name ?? '');
  const roleKey = session?.role ? `roles.${session.role}` : '';
  const scopeKey = session?.branch_scope ? `scopes.${session.branch_scope}` : '';
  const baseCurrency = session?.active_company?.base_currency ?? 'IQD';

  const liveTimeStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const liveDateStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const weekdayLabel = t(`dashboard.weekdays.${now.getDay()}`);

  const NavArrow = dir === 'rtl' ? ArrowUpLeft : ArrowUpRight;

  const goTab = (tabId: string, parentModule: string, labelKey?: string, customLabel?: string) => {
    if (onNavigateTab) {
      onNavigateTab(tabId, parentModule, labelKey, customLabel);
    } else if (tabId.startsWith('accounts.') && onOpenAccounts) {
      onOpenAccounts();
    }
  };

  // Sales chart computed metrics
  const salesChartData = useMemo(() => {
    const series = (summary?.sales_chart.series ?? []).filter((s) => (Number(s.total_iqd) || 0) > 0);
    const values = series.map((s) => Math.max(0, Number(s.total_iqd) || 0));
    const maxVal = Math.max(...values, 1);
    return { series, maxVal };
  }, [summary]);

  // Expenses donut computed segments
  const expensesDonut = useMemo(() => {
    const cats = summary?.expenses_chart.categories ?? [];
    const total = cats.reduce((acc, c) => acc + (Number(c.total_iqd) || 0), 0);
    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const segments = cats.map((c, idx) => {
      const val = Number(c.total_iqd) || 0;
      const pct = total > 0 ? val / total : 0;
      const dash = pct * circumference;
      const seg = {
        ...c,
        val,
        pct: Math.round(pct * 100),
        color: EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length],
        dasharray: `${dash} ${Math.max(0, circumference - dash)}`,
        dashoffset: -offset,
      };
      offset += dash;
      return seg;
    });
    return { total, radius, circumference, segments };
  }, [summary]);

  const invoiceStatusClass = (status: string) => {
    if (status === 'PAID' || status === 'POSTED') return 'pill-green';
    if (status === 'PARTIALLY_PAID' || status === 'PARTIALLY_RETURNED') return 'pill-amber';
    if (status === 'CANCELLED' || status === 'RETURNED') return 'pill-red';
    return 'pill-blue';
  };

  return (
    <div className="dash-pro-root" data-testid="dashboard-view">
      {/* Executive Header with Live Animated Clock + Date + Weekday */}
      <div className="dash-pro-header">
        <div className="dash-pro-header-title">
          <h1 className="ref-page-title" style={{ margin: 0 }}>
            {t('dashboard.welcome', { name: userName })}
          </h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            {t('dashboard.subtitle')}
          </p>
        </div>

        <div className="dash-pro-header-actions">
          <div className="dash-clock-card" data-testid="dashboard-live-clock" aria-live="polite">
            <div className="dash-clock-time-group">
              <span className="dash-live-dot" aria-hidden="true" />
              <Clock size={15} className="dash-clock-icon" />
              <span className="dash-clock-time" dir="ltr" data-testid="dashboard-clock-time">
                {liveTimeStr}
              </span>
            </div>
            <span className="dash-clock-sep" aria-hidden="true" />
            <div className="dash-clock-date-group">
              <Calendar size={14} className="dash-clock-cal-icon" />
              <span className="dash-clock-weekday" data-testid="dashboard-clock-weekday">
                {weekdayLabel}
              </span>
              <span className="dash-clock-date" dir="ltr" data-testid="dashboard-clock-date">
                {liveDateStr}
              </span>
            </div>
          </div>

          {canManageSales ? (
            <button
              type="button"
              className="btn-ref-teal dash-cta-btn"
              onClick={() => goTab('sales.new_invoice', 'sales', 'nav.sub.sales_new_invoice')}
              data-testid="dashboard-new-invoice-btn"
            >
              <Plus size={16} />
              <span>{t('nav.sub.sales_new_invoice')}</span>
            </button>
          ) : (
            canManageAccounting &&
            onOpenAccounts && (
              <button
                type="button"
                className="btn-ref-teal dash-cta-btn"
                onClick={onOpenAccounts}
              >
                <Plus size={16} />
                <span>{t('accounting.daily.newManualEntry')}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* 4 Clickable Executive KPI Cards: Sales, Purchases, Suppliers Payable, Customers Receivable */}
      {canViewAccounting ? (
        <div className="kpi-grid-4 dash-pro-kpi-grid">
          <button
            type="button"
            className="dash-kpi-card dash-kpi-emerald dash-clickable-card"
            onClick={() => goTab('sales.invoices', 'sales', 'nav.sub.sales_invoices')}
            data-testid="kpi-card-sales"
          >
            <span className="dash-card-corner-arrow" aria-hidden="true">
              <NavArrow size={15} />
            </span>
            <span className="dash-kpi-circle kpi-icon-green">
              <TrendingUp size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.kpiSales')}</div>
            <div className="kpi-value" dir="ltr">
              {summary ? `${formatDecimalString(summary.kpis.sales_iqd, true)} ${t('common.iqdShort')}` : '…'}
            </div>
            <div className="dash-kpi-sub">
              {summary ? t('dashboard.invoicesCount', { count: summary.sales_chart.count }) : '…'}
            </div>
          </button>

          <button
            type="button"
            className="dash-kpi-card dash-kpi-gold dash-clickable-card"
            onClick={() => goTab('purchases.invoices', 'purchases', 'nav.sub.purchases_invoices')}
            data-testid="kpi-card-purchases"
          >
            <span className="dash-card-corner-arrow" aria-hidden="true">
              <NavArrow size={15} />
            </span>
            <span className="dash-kpi-circle kpi-icon-gold">
              <ShoppingBag size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.kpiPurchases')}</div>
            <div className="kpi-value" dir="ltr">
              {summary ? `${formatDecimalString(summary.kpis.purchases_iqd, true)} ${t('common.iqdShort')}` : '…'}
            </div>
            <div className="dash-kpi-sub">
              {summary ? t('dashboard.invoicesCount', { count: summary.kpis.purchases_count }) : '…'}
            </div>
          </button>

          <button
            type="button"
            className="dash-kpi-card dash-kpi-blue dash-clickable-card"
            onClick={() => goTab('contacts.suppliers', 'contacts', 'nav.sub.contacts_suppliers')}
            data-testid="kpi-card-suppliers-ap"
          >
            <span className="dash-card-corner-arrow" aria-hidden="true">
              <NavArrow size={15} />
            </span>
            <span className="dash-kpi-circle kpi-icon-blue">
              <Truck size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.kpiSuppliersPayable')}</div>
            <div className="kpi-value" dir="ltr">
              {summary ? `${formatDecimalString(summary.kpis.ap_iqd, true)} ${t('common.iqdShort')}` : '…'}
            </div>
            <div className="dash-kpi-sub">{t('dashboard.openScreen')}</div>
          </button>

          <button
            type="button"
            className="dash-kpi-card dash-kpi-rose dash-clickable-card"
            onClick={() => goTab('contacts.customers', 'contacts', 'nav.sub.contacts_customers')}
            data-testid="kpi-card-customers-ar"
          >
            <span className="dash-card-corner-arrow" aria-hidden="true">
              <NavArrow size={15} />
            </span>
            <span className="dash-kpi-circle kpi-icon-red">
              <Users size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.kpiCustomersReceivable')}</div>
            <div className="kpi-value" dir="ltr">
              {summary ? `${formatDecimalString(summary.kpis.ar_iqd, true)} ${t('common.iqdShort')}` : '…'}
            </div>
            <div className="dash-kpi-sub">{t('dashboard.openScreen')}</div>
          </button>
        </div>
      ) : (
        <div className="kpi-grid-4 dash-pro-kpi-grid">
          <div className="dash-kpi-card dash-kpi-blue">
            <span className="dash-kpi-circle kpi-icon-navy">
              <Building2 size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.currentCompany')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-company">
              {companyName}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-emerald">
            <span className="dash-kpi-circle kpi-icon-green">
              <MapPin size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.currentBranch')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }} data-testid="dashboard-branch">
              {branchName}
            </div>
          </div>

          <div className="dash-kpi-card dash-kpi-gold">
            <span className="dash-kpi-circle kpi-icon-gold">
              <ShieldCheck size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.yourRole')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {roleKey ? t(roleKey) : '—'}
            </div>
            {scopeKey && <div className="kpi-sub-pill">{t(scopeKey)}</div>}
          </div>

          <div className="dash-kpi-card dash-kpi-rose">
            <span className="dash-kpi-circle kpi-icon-blue">
              <Coins size={22} />
            </span>
            <div className="kpi-label">{t('dashboard.baseCurrency')}</div>
            <div className="kpi-value" style={{ fontSize: 17 }}>
              {baseCurrency === 'USD' ? '$' : t('common.iqdShort')}
            </div>
          </div>
        </div>
      )}

      {/* Charts Row: Real Sales Chart + Real Expenses Breakdown Donut (Both Clickable) */}
      <div className="dash-charts-grid">
        {/* Sales Chart Card */}
        <div
          className="ref-card dash-chart-card dash-clickable-surface"
          role="button"
          tabIndex={0}
          onClick={() => goTab('reports.sales', 'reports', 'nav.sub.reports_sales')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              goTab('reports.sales', 'reports', 'nav.sub.reports_sales');
            }
          }}
          data-testid="dashboard-sales-chart-card"
        >
          <div className="dash-widget-head">
            <div className="dash-widget-head-start">
              <span className="dash-widget-icon" style={{ backgroundColor: '#0d9488' }}>
                <BarChart3 size={16} />
              </span>
              <div>
                <h2 className="dash-widget-title">{t('dashboard.salesChartTitle')}</h2>
                <p className="dash-widget-sub">{t('dashboard.salesChartSubtitle')}</p>
              </div>
            </div>
            <div className="dash-widget-head-end">
              <span className="pill-badge pill-green" dir="ltr">
                {formatDecimalString(summary?.sales_chart.total_iqd, true)} {t('common.iqdShort')}
              </span>
              <NavArrow size={15} className="dash-link-arrow" />
            </div>
          </div>

          <div className="dash-chart-body">
            {salesChartData.series.length === 0 ? (
              <div className="dash-empty-box">
                <BarChart3 size={28} color="#94a3b8" />
                <span>{t('dashboard.noSalesYet')}</span>
              </div>
            ) : (
              <div className="dash-svg-wrap" dir="ltr">
                <svg
                  viewBox="0 0 540 210"
                  className="dash-sales-svg"
                  role="img"
                  aria-label={t('dashboard.salesChartTitle')}
                >
                  <defs>
                    <linearGradient id="ledarSalesBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0d9488" />
                      <stop offset="100%" stopColor="#0b2142" />
                    </linearGradient>
                    <linearGradient id="ledarSalesArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0d9488" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#0d9488" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {/* Horizontal gridlines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                    const y = 170 - ratio * 135;
                    const labelVal = salesChartData.maxVal * ratio;
                    return (
                      <g key={ratio}>
                        <line x1="74" y1={y} x2="524" y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
                        <text x="68" y={y + 4} textAnchor="end" fontSize="9.5" fill="#64748b">
                          {formatCompactAxis(labelVal)}
                        </text>
                      </g>
                    );
                  })}
                  {/* Bars & Points */}
                  {(() => {
                    const count = salesChartData.series.length;
                    const plotW = 436;
                    const startX = 82;
                    const step = plotW / Math.max(count, 1);
                    const barW = Math.min(54, Math.max(22, step * 0.44));
                    const points: Array<{ x: number; y: number }> = [];
                    const bars = salesChartData.series.map((pt, i) => {
                      const val = Math.max(0, Number(pt.total_iqd) || 0);
                      const h = Math.max(10, (val / salesChartData.maxVal) * 135);
                      const cx = startX + step * i + step / 2;
                      const y = 170 - h;
                      points.push({ x: cx, y });
                      return (
                        <g key={pt.date}>
                          <rect
                            x={cx - barW / 2}
                            y={y}
                            width={barW}
                            height={h}
                            rx="6"
                            fill="url(#ledarSalesBar)"
                          />
                          <text x={cx} y={y - 7} textAnchor="middle" fontSize="10" fontWeight="700" fill="#0b2142">
                            {formatCompactAxis(val)}
                          </text>
                          <text x={cx} y="192" textAnchor="middle" fontSize="10" fill="#475569">
                            {pt.date.slice(5)}
                          </text>
                        </g>
                      );
                    });

                    const polyPoints = points.map((p) => `${p.x},${p.y}`).join(' ');
                    const areaPath =
                      points.length > 1
                        ? `M ${points[0].x},170 L ${points.map((p) => `${p.x},${p.y}`).join(' L ')} L ${
                            points[points.length - 1].x
                          },170 Z`
                        : '';

                    return (
                      <>
                        {areaPath && <path d={areaPath} fill="url(#ledarSalesArea)" />}
                        {bars}
                        {points.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#e2b75b"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={polyPoints}
                          />
                        )}
                        {points.map((p, idx) => (
                          <circle key={idx} cx={p.x} cy={p.y} r="4" fill="#ffffff" stroke="#e2b75b" strokeWidth="2.5" />
                        ))}
                      </>
                    );
                  })()}
                </svg>
              </div>
            )}
          </div>
        </div>

        {/* Expenses Donut Chart Card */}
        <div
          className="ref-card dash-chart-card dash-clickable-surface"
          role="button"
          tabIndex={0}
          onClick={() => goTab('cash_banks.expenses', 'cash_banks', 'nav.sub.cash_expenses')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              goTab('cash_banks.expenses', 'cash_banks', 'nav.sub.cash_expenses');
            }
          }}
          data-testid="dashboard-expenses-chart-card"
        >
          <div className="dash-widget-head">
            <div className="dash-widget-head-start">
              <span className="dash-widget-icon" style={{ backgroundColor: '#c99a3b' }}>
                <PieChart size={16} />
              </span>
              <div>
                <h2 className="dash-widget-title">{t('dashboard.expensesChartTitle')}</h2>
                <p className="dash-widget-sub">{t('dashboard.expensesChartSubtitle')}</p>
              </div>
            </div>
            <div className="dash-widget-head-end">
              <span className="pill-badge pill-amber" dir="ltr">
                {formatDecimalString(summary?.expenses_chart.total_iqd, true)} {t('common.iqdShort')}
              </span>
              <NavArrow size={15} className="dash-link-arrow" />
            </div>
          </div>

          <div className="dash-chart-body">
            {expensesDonut.segments.length === 0 ? (
              <div className="dash-empty-box">
                <PieChart size={28} color="#94a3b8" />
                <span>{t('dashboard.noExpensesYet')}</span>
              </div>
            ) : (
              <div className="dash-donut-layout">
                <div className="dash-donut-ring">
                  <svg viewBox="0 0 150 150" width="144" height="144" role="img" aria-label={t('dashboard.expensesChartTitle')}>
                    <circle cx="75" cy="75" r={expensesDonut.radius} fill="none" stroke="#eef2f6" strokeWidth="18" />
                    {expensesDonut.segments.map((seg) => (
                      <circle
                        key={seg.category_id}
                        cx="75"
                        cy="75"
                        r={expensesDonut.radius}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="18"
                        strokeDasharray={seg.dasharray}
                        strokeDashoffset={seg.dashoffset}
                        transform="rotate(-90 75 75)"
                      />
                    ))}
                  </svg>
                  <div className="dash-donut-center">
                    <span className="dash-donut-center-label">{t('dashboard.totalExpenses')}</span>
                    <span className="dash-donut-center-val" dir="ltr">
                      {formatCompactAxis(expensesDonut.total)}
                    </span>
                    <span className="dash-donut-center-unit">{t('common.iqdShort')}</span>
                  </div>
                </div>

                <div className="dash-donut-legend">
                  {expensesDonut.segments.slice(0, 6).map((seg) => (
                    <div key={seg.category_id} className="dash-legend-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 5 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span className="dash-legend-name">
                          <span className="dash-legend-dot" style={{ backgroundColor: seg.color }} />
                          <span>{seg.category_name}</span>
                        </span>
                        <span className="dash-legend-val" dir="ltr">
                          <strong>{seg.pct}%</strong> · {formatDecimalString(seg.total_iqd, true)} {t('common.iqdShort')}
                        </span>
                      </div>
                      <div style={{ height: 6, borderRadius: 99, background: '#eef2f6', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.max(4, seg.pct)}%`, height: '100%', background: seg.color, borderRadius: 99 }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Operational Widgets Row: Latest Invoices + Low Stock Products */}
      <div className="dash-widgets-grid">
        {/* Latest Invoices Card */}
        <div className="ref-card dash-widget-card" data-testid="dashboard-latest-invoices-card">
          <div
            className="dash-widget-head dash-clickable-head"
            role="button"
            tabIndex={0}
            onClick={() => goTab('sales.invoices', 'sales', 'nav.sub.sales_invoices')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                goTab('sales.invoices', 'sales', 'nav.sub.sales_invoices');
              }
            }}
          >
            <div className="dash-widget-head-start">
              <span className="dash-widget-icon" style={{ backgroundColor: '#2563eb' }}>
                <FileText size={16} />
              </span>
              <div>
                <h2 className="dash-widget-title">{t('dashboard.latestInvoicesTitle')}</h2>
                <p className="dash-widget-sub">{t('dashboard.latestInvoicesSubtitle')}</p>
              </div>
            </div>
            <span className="dash-view-all-link">
              {t('dashboard.viewAll')}
              <NavArrow size={14} />
            </span>
          </div>

          <div className="dash-widget-list">
            {!summary || summary.latest_invoices.length === 0 ? (
              <div className="dash-empty-box" style={{ minHeight: 130 }}>
                <FileText size={24} color="#94a3b8" />
                <span>{t('dashboard.noInvoicesYet')}</span>
              </div>
            ) : (
              summary.latest_invoices.map((inv) => (
                <button
                  key={inv.id}
                  type="button"
                  className="dash-list-row"
                  onClick={() => goTab(`sales_invoice:${inv.id}`, 'sales', undefined, inv.invoice_number)}
                  data-testid={`dashboard-invoice-row-${inv.invoice_number}`}
                >
                  <div className="dash-list-row-main">
                    <span className="pill-doc" dir="ltr">
                      {inv.invoice_number}
                    </span>
                    <div className="dash-list-row-meta">
                      <span className="dash-list-row-title">{inv.customer_name}</span>
                      <span className="dash-list-row-sub" dir="ltr">
                        {inv.invoice_date}
                      </span>
                    </div>
                  </div>
                  <div className="dash-list-row-end">
                    <span className="dash-list-amount" dir="ltr">
                      {formatDecimalString(inv.total_amount, true)}{' '}
                      {inv.currency === 'USD' ? '$' : t('common.iqdShort')}
                    </span>
                    <span className={`pill-badge ${invoiceStatusClass(inv.status)}`}>
                      {t(`sales.invoices.statuses.${inv.status}`)}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Low Stock Products Card */}
        <div
          className="ref-card dash-widget-card dash-clickable-surface"
          role="button"
          tabIndex={0}
          onClick={() => goTab('inventory.alerts', 'inventory', 'inventory.subnav.alerts')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              goTab('inventory.alerts', 'inventory', 'inventory.subnav.alerts');
            }
          }}
          data-testid="dashboard-low-stock-card"
        >
          <div className="dash-widget-head">
            <div className="dash-widget-head-start">
              <span
                className="dash-widget-icon"
                style={{ backgroundColor: (summary?.low_stock.count ?? 0) > 0 ? '#dc2626' : '#059669' }}
              >
                {(summary?.low_stock.count ?? 0) > 0 ? <AlertTriangle size={16} /> : <Package size={16} />}
              </span>
              <div>
                <h2 className="dash-widget-title">{t('dashboard.lowStockTitle')}</h2>
                <p className="dash-widget-sub">{t('dashboard.lowStockSubtitle')}</p>
              </div>
            </div>
            <div className="dash-widget-head-end">
              <span
                className={`pill-badge ${(summary?.low_stock.count ?? 0) > 0 ? 'pill-red' : 'pill-green'}`}
                data-testid="dashboard-low-stock-badge"
              >
                {(summary?.low_stock.count ?? 0) > 0
                  ? t('dashboard.lowStockCount', { count: summary?.low_stock.count ?? 0 })
                  : t('dashboard.noLowStock')}
              </span>
              <NavArrow size={15} className="dash-link-arrow" />
            </div>
          </div>

          <div className="dash-widget-list">
            {!summary || summary.low_stock.items.length === 0 ? (
              <div className="dash-healthy-stock-box" data-testid="dashboard-low-stock-empty">
                <CheckCircle2 size={30} color="#059669" />
                <div className="dash-healthy-title">{t('dashboard.noLowStock')}</div>
              </div>
            ) : (
              summary.low_stock.items.map((item) => (
                <div key={item.id} className="dash-list-row dash-list-row-static">
                  <div className="dash-list-row-main">
                    <span className="pill-doc" dir="ltr">
                      {item.sku}
                    </span>
                    <div className="dash-list-row-meta">
                      <span className="dash-list-row-title">{item.name}</span>
                      <span className="dash-list-row-sub">
                        {t('dashboard.reorderLevel')}: <strong dir="ltr">{formatDecimalString(item.reorder_level, false)}</strong>
                      </span>
                    </div>
                  </div>
                  <div className="dash-list-row-end">
                    <span className="dash-list-amount" dir="ltr">
                      {formatDecimalString(item.quantity, false)} {item.unit_name}
                    </span>
                    <span
                      className={`pill-badge ${item.status === 'OUT_OF_STOCK' ? 'pill-red' : 'pill-amber'}`}
                    >
                      {item.status === 'OUT_OF_STOCK'
                        ? t('dashboard.outOfStock')
                        : t('dashboard.lowStock')}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Posted Journal Entries Card (Cohesive Dashboard Pro Design) */}
      {canViewAccounting && (
        <div className="ref-card dash-widget-card" data-testid="dashboard-recent-entries-card">
          <div
            className="dash-widget-head dash-clickable-head"
            role="button"
            tabIndex={0}
            onClick={() => goTab('accounts.daily_journal', 'accounts', 'accounting.subnav.dailyJournal')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                goTab('accounts.daily_journal', 'accounts', 'accounting.subnav.dailyJournal');
              }
            }}
          >
            <div className="dash-widget-head-start">
              <span className="dash-widget-icon" style={{ backgroundColor: '#0b2142' }}>
                <BookOpen size={16} />
              </span>
              <div>
                <h2 className="dash-widget-title">{t('accounting.entry.listTitle')}</h2>
                <p className="dash-widget-sub">{t('accounting.entry.listSubtitle')}</p>
              </div>
            </div>
            <div className="dash-widget-head-end">
              <span className="dash-view-all-link">
                {t('dashboard.viewAll')}
                <NavArrow size={14} />
              </span>
            </div>
          </div>

          <div className="table-wrap dash-entries-desktop-table" style={{ marginTop: 0 }}>
            <table className="daily-table">
              <thead>
                <tr>
                  <th>{t('accounting.entry.number')}</th>
                  <th>{t('accounting.entry.date')}</th>
                  <th>{t('accounting.entry.branch')}</th>
                  <th>{t('accounting.entry.totals')}</th>
                  <th>{t('accounting.entry.status')}</th>
                  <th>{t('accounting.entry.description')}</th>
                </tr>
              </thead>
              <tbody>
                {!summary || summary.recent_entries.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
                      {t('accounting.entry.empty')}
                    </td>
                  </tr>
                ) : (
                  summary.recent_entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="clickable-row"
                      onClick={() => goTab('accounts.daily_journal', 'accounts', 'accounting.subnav.dailyJournal')}
                    >
                      <td>
                        <span className="pill-doc" dir="ltr">
                          {entry.entry_number}
                        </span>
                      </td>
                      <td dir="ltr">{entry.entry_date}</td>
                      <td>{entry.branch_name}</td>
                      <td dir="ltr" className="num-cell">
                        {formatDecimalString(entry.total_debit, true)} {currencySymbol(entry.currency)}
                      </td>
                      <td>
                        <span
                          className={`pill-badge ${
                            entry.status === 'POSTED'
                              ? 'pill-green'
                              : entry.status === 'REVERSED'
                              ? 'pill-red'
                              : 'pill-amber'
                          }`}
                        >
                          {t(`accounting.entry.statuses.${entry.status}`)}
                        </span>
                      </td>
                      <td>{entry.description || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards for Recent Journal Entries (zero horizontal scroll) */}
          <div className="dash-entries-mobile-list">
            {!summary || summary.recent_entries.length === 0 ? (
              <div className="dash-empty-box" style={{ minHeight: 110 }}>
                <span>{t('accounting.entry.empty')}</span>
              </div>
            ) : (
              summary.recent_entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="dash-list-row"
                  onClick={() => goTab('accounts.daily_journal', 'accounts', 'accounting.subnav.dailyJournal')}
                >
                  <div className="dash-list-row-main">
                    <span className="pill-doc" dir="ltr">
                      {entry.entry_number}
                    </span>
                    <div className="dash-list-row-meta">
                      <span className="dash-list-row-title">{entry.description || entry.branch_name}</span>
                      <span className="dash-list-row-sub" dir="ltr">
                        {entry.entry_date} · {entry.branch_name}
                      </span>
                    </div>
                  </div>
                  <div className="dash-list-row-end">
                    <span className="dash-list-amount" dir="ltr">
                      {formatDecimalString(entry.total_debit, true)} {currencySymbol(entry.currency)}
                    </span>
                    <span
                      className={`pill-badge ${
                        entry.status === 'POSTED'
                          ? 'pill-green'
                          : entry.status === 'REVERSED'
                          ? 'pill-red'
                          : 'pill-amber'
                      }`}
                    >
                      {t(`accounting.entry.statuses.${entry.status}`)}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
