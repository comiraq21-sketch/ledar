import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Landmark,
  Package,
  RotateCcw,
  Scale,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import type { ExpenseCategoryItem } from '../../api/types';
import { DateField } from '../../components/DateField';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { ReportChart } from '../../components/ReportChart';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { useDataSync } from '../../utils/dataSync';
import type { PrintableReportSummaryCard } from '../../utils/printRenderer';
import { exportTableToExcel, exportTableToPdf, printTableReport } from '../../utils/tableExport';
import type { XlsxRowKind } from '../../utils/xlsxBuilder';
import { formatDecimalString } from '../accounting/formatters';

import { currencySymbol } from '../../utils/currency';
export type ReportKind =
  | 'trial_balance'
  | 'pnl'
  | 'balance_sheet'
  | 'sales'
  | 'purchases'
  | 'inventory'
  | 'cash_banks'
  | 'debts'
  | 'expenses'
  | 'item_movement'
  | 'sales_breakdown'
  | 'purchases_by_supplier'
  | 'cash_flow';

interface ReportsViewProps {
  kind: ReportKind;
  onOpenJournalEntry?: (entryId: string, label?: string) => void;
  onOpenSalesInvoice?: (invoiceId: string, label?: string) => void;
  onOpenPurchaseInvoice?: (invoiceId: string, label?: string) => void;
  onOpenContactCard?: (contactId: string, label?: string) => void;
}

interface AccountMovementsResp {
  account: { id: string; code: string; name: string; account_type: string; normal_balance: string };
  currency: string;
  total_debit: string;
  total_credit: string;
  closing_balance: string;
  movements: Array<{
    id: string;
    entry_id: string;
    entry_number: string;
    entry_date: string;
    branch_name: string;
    currency: string;
    party_name: string;
    description: string;
    debit: string;
    credit: string;
    running_balance: string;
  }>;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  kind,
  onOpenJournalEntry,
  onOpenSalesInvoice,
  onOpenPurchaseInvoice,
  onOpenContactCard,
}) => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const branches = session?.available_branches ?? [];
  const isSingleBranch = session?.branch_scope === 'SINGLE_BRANCH';

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchId, setBranchId] = useState(() =>
    session?.branch_view_mode === 'ALL' ? 'ALL' : (session?.active_branch?.id ?? '')
  );
  const [currency, setCurrency] = useState<'ALL' | 'IQD' | 'USD'>('ALL');
  const [partyFilter, setPartyFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [catFilter, setCatFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [salesAdvOpen, setSalesAdvOpen] = useState(false);
  const [salesPosFilter, setSalesPosFilter] = useState<'ALL' | 'POS' | 'STANDARD'>('ALL');
  const [salesPayFilter, setSalesPayFilter] = useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exchangeRate, setExchangeRate] = useState<number>(1310);

  useEffect(() => {
    void apiRequest<{ latest_exchange_rate?: { rate?: string } }>('/api/v1/tenants/company/')
      .then((res) => {
        const r = Number(res?.latest_exchange_rate?.rate || 0);
        if (Number.isFinite(r) && r > 0) setExchangeRate(r);
      })
      .catch(() => {});
  }, [session?.active_company?.id]);

  // Drill-down modal/panel for account movements
  const [accMovements, setAccMovements] = useState<AccountMovementsResp | null>(null);
  const [accMovLoading, setAccMovLoading] = useState(false);

  const endpointMap: Record<ReportKind, string> = {
    trial_balance: '/api/v1/reports/trial-balance/',
    pnl: '/api/v1/reports/profit-loss/',
    balance_sheet: '/api/v1/reports/balance-sheet/',
    sales: '/api/v1/reports/sales/',
    purchases: '/api/v1/reports/purchases/',
    inventory: '/api/v1/reports/inventory/',
    cash_banks: '/api/v1/reports/cash-banks/',
    debts: '/api/v1/reports/debts/',
    expenses: '/api/v1/reports/expenses/',
    item_movement: '/api/v1/reports/item-movement/',
    sales_breakdown: '/api/v1/reports/sales-breakdown/',
    purchases_by_supplier: '/api/v1/reports/purchases-by-supplier/',
    cash_flow: '/api/v1/reports/cash-flow/',
  };

  const titleMap: Record<ReportKind, string> = {
    trial_balance: t('reports.trialBalanceTitle'),
    pnl: t('reports.pnlTitle'),
    balance_sheet: t('reports.balanceSheetTitle'),
    sales: t('reports.salesTitle'),
    purchases: t('reports.purchasesTitle'),
    inventory: t('reports.inventoryTitle'),
    cash_banks: t('reports.cashBanksTitle'),
    debts: t('reports.debtsTitle'),
    expenses: t('reports.expensesTitle'),
    item_movement: t('nav.sub.reports_item_movement'),
    sales_breakdown: t('nav.sub.reports_sales_breakdown'),
    purchases_by_supplier: t('nav.sub.reports_purchases_by_supplier'),
    cash_flow: t('nav.sub.reports_cash_flow'),
  };

  const applyDatePreset = (preset: 'today' | 'week' | 'month' | 'last_month' | 'year' | 'all') => {
    const now = new Date();
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'today') {
      const s = fmt(now);
      setDateFrom(s);
      setDateTo(s);
      return;
    }
    if (preset === 'week') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      setDateFrom(fmt(start));
      setDateTo(fmt(now));
      return;
    }
    if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setDateFrom(fmt(start));
      setDateTo(fmt(now));
      return;
    }
    if (preset === 'last_month') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      setDateFrom(fmt(start));
      setDateTo(fmt(end));
      return;
    }
    const yStart = new Date(now.getFullYear(), 0, 1);
    setDateFrom(fmt(yStart));
    setDateTo(fmt(now));
  };

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (branchId) qs.set('branch_id', branchId);
      if (currency !== 'ALL') qs.set('currency', currency);
      if (kind === 'sales' && partyFilter.trim()) qs.set('customer_name', partyFilter.trim());
      if (kind === 'purchases' && partyFilter.trim()) qs.set('supplier_name', partyFilter.trim());
      if (kind === 'inventory' && lowStockOnly) qs.set('low_stock_only', 'true');
      if (kind === 'expenses' && catFilter) qs.set('expense_category_id', catFilter);
      if (kind === 'item_movement' && productFilter) qs.set('product_id', productFilter);
      const qStr = qs.toString();
      const res = await apiRequest<unknown>(`${endpointMap[kind]}${qStr ? `?${qStr}` : ''}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [kind, dateFrom, dateTo, branchId, currency, partyFilter, lowStockOnly, catFilter, productFilter, t]);

  useEffect(() => {
    void loadReport();
  }, [loadReport, session?.active_company?.id]);

  useDataSync(() => {
    void loadReport();
  });

  const openAccountMovements = async (accountId: string | null | undefined) => {
    if (!accountId) return;
    setAccMovLoading(true);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (branchId) qs.set('branch_id', branchId);
      if (currency !== 'ALL') qs.set('currency', currency);
      const res = await apiRequest<AccountMovementsResp>(
        `/api/v1/reports/account-movements/${accountId}/${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      setAccMovements(res);
    } catch {
      // ignore
    } finally {
      setAccMovLoading(false);
    }
  };

  const handleExport = (out: 'excel' | 'print' | 'pdf') => {
    if (!data) return;
    const companyName = session?.active_company?.name ?? t('brand.name');
    const title = titleMap[kind];
    const rate = exchangeRate > 0 ? exchangeRate : 1310;
    const todayIso = new Date().toISOString().slice(0, 10);
    const fmtSlash = (iso: string) => {
      const m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
    };
    const periodLabel =
      dateFrom || dateTo
        ? dir === 'rtl'
          ? `من ${dateFrom ? fmtSlash(dateFrom) : 'البداية'} إلى ${fmtSlash(dateTo || todayIso)}`
          : `From ${dateFrom ? fmtSlash(dateFrom) : 'Start'} to ${fmtSlash(dateTo || todayIso)}`
        : dir === 'rtl'
        ? `كل الفترات حتى ${fmtSlash(todayIso)}`
        : `All Periods up to ${fmtSlash(todayIso)}`;

    const fmtIqd = (v: string | number | null | undefined) => formatDecimalString(String(v ?? '0'), true);
    const toUsdStr = (iqdRaw: string | number | null | undefined) => {
      const n = Number(String(iqdRaw ?? '0').replace(/,/g, ''));
      if (!Number.isFinite(n)) return '0 USD';
      return `${Math.round(n / rate).toLocaleString('en-US')} USD`;
    };
    const iqdCard = (
      label: string,
      iqdRaw: string | number | null | undefined,
      icon: PrintableReportSummaryCard['icon'],
      highlighted = false
    ): PrintableReportSummaryCard => ({
      label,
      value: fmtIqd(iqdRaw),
      unit: dir === 'rtl' ? 'دينار عراقي' : 'IQD',
      usdEquivalent: toUsdStr(iqdRaw),
      icon,
      highlighted,
    });
    const countCard = (
      label: string,
      val: string | number,
      icon: PrintableReportSummaryCard['icon'],
      highlighted = false
    ): PrintableReportSummaryCard => ({
      label,
      value: String(val),
      icon,
      highlighted,
    });

    const formCodeMap: Record<ReportKind, string> = {
      trial_balance: 'FR-01',
      pnl: 'FR-02',
      balance_sheet: 'FR-03',
      sales: 'FR-04',
      purchases: 'FR-05',
      inventory: 'FR-06',
      cash_banks: 'FR-07',
      debts: 'FR-08',
      expenses: 'FR-09',
      item_movement: 'FR-10',
      sales_breakdown: 'FR-11',
      purchases_by_supplier: 'FR-12',
      cash_flow: 'FR-13',
    };

    let headers: string[] = [];
    let rows: string[][] = [];
    let rowKinds: XlsxRowKind[] = [];
    let summaryCards: PrintableReportSummaryCard[] = [];

    if (kind === 'trial_balance') {
      headers = [
        'ت',
        t('accounting.chart.code'),
        t('accounting.chart.name'),
        t('reports.debitTotal'),
        t('reports.creditTotal'),
        t('reports.balanceDebit'),
        t('reports.balanceCredit'),
      ];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.rows ?? []).forEach((r: any, idx: number) => {
        rows.push([
          String(idx + 1),
          r.code,
          r.name,
          Number(r.debit) > 0 ? fmtIqd(r.debit) : '0',
          Number(r.credit) > 0 ? fmtIqd(r.credit) : '0',
          Number(r.balance_debit) > 0 ? fmtIqd(r.balance_debit) : '0',
          Number(r.balance_credit) > 0 ? fmtIqd(r.balance_credit) : '0',
        ]);
        rowKinds.push('normal');
      });
      rows.push([
        '',
        '',
        t('reports.col.total'),
        fmtIqd(data.totals?.total_debit),
        fmtIqd(data.totals?.total_credit),
        fmtIqd(data.totals?.total_balance_debit),
        fmtIqd(data.totals?.total_balance_credit),
      ]);
      rowKinds.push('total');
      summaryCards = [
        iqdCard(t('reports.debitTotal'), data.totals?.total_debit, 'coins'),
        iqdCard(t('reports.creditTotal'), data.totals?.total_credit, 'wallet'),
        iqdCard(t('reports.balanceDebit'), data.totals?.total_balance_debit, 'scale', true),
        iqdCard(
          `${t('reports.difference')} (${data.totals?.is_balanced ? t('reports.balanced') : t('reports.unbalanced')})`,
          data.totals?.difference,
          'bank'
        ),
      ];
    } else if (kind === 'pnl') {
      headers = ['ت', t('accounting.entry.description'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'];
      let seq = 1;
      const pushRow = (desc: string, val: string | number | null | undefined, rk: XlsxRowKind = 'normal', numbered = true) => {
        rows.push([rk === 'normal' && numbered ? String(seq++) : '', desc, fmtIqd(val), toUsdStr(val)]);
        rowKinds.push(rk);
      };
      const pushSec = (label: string) => {
        rows.push(['', label, '', '']);
        rowKinds.push('section');
      };
      pushSec(dir === 'rtl' ? 'الإيرادات' : 'Revenues');
      pushRow(t('reports.grossSales'), data.gross_sales);
      pushRow(t('reports.salesReturns'), -Math.abs(Number(data.sales_returns ?? 0)));
      if (Number(data.sales_allowances ?? 0) !== 0) {
        pushRow(t('reports.salesAllowances'), -Math.abs(Number(data.sales_allowances ?? 0)));
      }
      if (Number(data.other_revenue ?? 0) !== 0) {
        pushRow(t('reports.otherRevenue') || 'إيرادات أخرى', data.other_revenue);
      }
      pushRow(t('reports.netSales'), data.net_sales, 'subtotal', false);

      pushSec(dir === 'rtl' ? 'التكاليف والمصروفات' : 'Costs & Expenses');
      pushRow(t('reports.cogs'), data.cogs);
      if (Number(data.purchase_allowances ?? 0) !== 0) {
        pushRow(t('reports.purchaseAllowances'), -Math.abs(Number(data.purchase_allowances ?? 0)));
      }
      pushRow(t('reports.grossProfit'), data.gross_profit, 'subtotal', false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.expense_breakdown ?? []).forEach((e: any) => {
        pushRow(e.category_name, e.amount);
      });
      pushRow(t('reports.operatingExpenses'), data.total_expenses, 'subtotal', false);
      pushRow(t('reports.netProfit'), data.net_profit, 'total', false);

      summaryCards = [
        iqdCard(t('reports.netSales'), data.net_sales, 'coins'),
        iqdCard(t('reports.operatingExpenses'), data.total_expenses, 'wallet'),
        iqdCard(t('reports.netProfit'), data.net_profit, 'trend', true),
        iqdCard(t('reports.grossProfit'), data.gross_profit, 'bank'),
      ];
    } else if (kind === 'balance_sheet') {
      headers = ['ت', t('accounting.chart.code'), t('accounting.chart.name'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'];
      let seq = 1;
      rows.push(['', '', t('reports.bsAssets'), '', '']);
      rowKinds.push('section');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.assets ?? []).forEach((a: any) => {
        rows.push([String(seq++), a.code, a.name, fmtIqd(a.balance), toUsdStr(a.balance)]);
        rowKinds.push('normal');
      });
      rows.push(['', '', t('reports.bsTotalAssets'), fmtIqd(data.totals?.total_assets), toUsdStr(data.totals?.total_assets)]);
      rowKinds.push('subtotal');

      rows.push(['', '', t('reports.bsLiabilities'), '', '']);
      rowKinds.push('section');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.liabilities ?? []).forEach((l: any) => {
        rows.push([String(seq++), l.code, l.name, fmtIqd(l.balance), toUsdStr(l.balance)]);
        rowKinds.push('normal');
      });
      rows.push(['', '', t('reports.bsTotalLiabilities'), fmtIqd(data.totals?.total_liabilities), toUsdStr(data.totals?.total_liabilities)]);
      rowKinds.push('subtotal');

      rows.push(['', '', t('reports.bsEquity'), '', '']);
      rowKinds.push('section');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.equity ?? []).forEach((e: any) => {
        rows.push([String(seq++), e.code, e.name, fmtIqd(e.balance), toUsdStr(e.balance)]);
        rowKinds.push('normal');
      });
      rows.push([String(seq++), 'P&L', t('reports.bsCurrentNetProfit'), fmtIqd(data.current_net_profit), toUsdStr(data.current_net_profit)]);
      rowKinds.push('normal');
      rows.push(['', '', t('reports.bsTotalEquity'), fmtIqd(data.totals?.total_equity), toUsdStr(data.totals?.total_equity)]);
      rowKinds.push('subtotal');

      rows.push(['', '', t('reports.bsTotalLiabEquity'), fmtIqd(data.totals?.total_liabilities_and_equity), toUsdStr(data.totals?.total_liabilities_and_equity)]);
      rowKinds.push('total');

      summaryCards = [
        iqdCard(t('reports.bsTotalAssets'), data.totals?.total_assets, 'bank'),
        iqdCard(t('reports.bsTotalLiabilities'), data.totals?.total_liabilities, 'wallet'),
        iqdCard(t('reports.bsTotalEquity'), data.totals?.total_equity, 'scale', true),
        iqdCard(t('reports.bsCurrentNetProfit'), data.current_net_profit, 'trend'),
      ];
    } else if (kind === 'sales') {
      headers = ['ت', t('reports.col.invoiceNumber'), t('accounting.entry.date'), t('accounting.entry.branch'), t('reports.col.customer'), t('reports.col.invoiceTotal'), t('reports.col.paid'), t('sales.remaining')];
      let sumTot = 0, sumPaid = 0, sumRem = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.invoices ?? []).forEach((i: any, idx: number) => {
        sumTot += Number(i.total_amount ?? 0);
        sumPaid += Number(i.paid_amount ?? 0);
        sumRem += Number(i.remaining_amount ?? 0);
        rows.push([String(idx + 1), i.invoice_number, i.invoice_date, i.branch_name, i.customer_name, fmtIqd(i.total_amount), fmtIqd(i.paid_amount), fmtIqd(i.remaining_amount)]);
        rowKinds.push('normal');
      });
      const tIqd = data.totals_by_currency?.IQD;
      rows.push(['', '', '', '', t('reports.col.total'), fmtIqd(tIqd?.gross ?? sumTot), fmtIqd(tIqd?.paid ?? sumPaid), fmtIqd(tIqd?.remaining ?? sumRem)]);
      rowKinds.push('total');
      summaryCards = [
        iqdCard(t('reports.grossInvoices'), tIqd?.gross ?? sumTot, 'coins'),
        iqdCard(t('reports.returns'), Number(tIqd?.returns ?? 0) + Number(tIqd?.allowances ?? 0), 'wallet'),
        iqdCard(t('reports.net'), tIqd?.net ?? sumTot, 'trend', true),
        iqdCard(t('sales.remaining'), tIqd?.remaining ?? sumRem, 'bank'),
      ];
    } else if (kind === 'purchases') {
      headers = ['ت', t('reports.col.invoiceNumber'), t('accounting.entry.date'), t('accounting.entry.branch'), t('reports.col.supplier'), t('reports.col.invoiceTotal'), t('reports.paid'), t('sales.remaining')];
      let sumTot = 0, sumPaid = 0, sumRem = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.invoices ?? []).forEach((i: any, idx: number) => {
        sumTot += Number(i.total_amount ?? 0);
        sumPaid += Number(i.paid_amount ?? 0);
        sumRem += Number(i.remaining_amount ?? 0);
        rows.push([String(idx + 1), i.invoice_number, i.invoice_date, i.branch_name, i.supplier_name, fmtIqd(i.total_amount), fmtIqd(i.paid_amount), fmtIqd(i.remaining_amount)]);
        rowKinds.push('normal');
      });
      const pIqd = data.totals_by_currency?.IQD;
      rows.push(['', '', '', '', t('reports.col.total'), fmtIqd(pIqd?.gross ?? sumTot), fmtIqd(pIqd?.paid ?? sumPaid), fmtIqd(pIqd?.remaining ?? sumRem)]);
      rowKinds.push('total');
      summaryCards = [
        iqdCard(t('reports.grossInvoices'), pIqd?.gross ?? sumTot, 'coins'),
        iqdCard(t('reports.returns'), Number(pIqd?.returns ?? 0) + Number(pIqd?.allowances ?? 0), 'wallet'),
        iqdCard(t('reports.net'), pIqd?.net ?? sumTot, 'trend', true),
        iqdCard(t('sales.remaining'), pIqd?.remaining ?? sumRem, 'bank'),
      ];
    } else if (kind === 'inventory') {
      headers = ['ت', t('reports.col.code'), t('reports.col.productName'), t('reports.col.qtyTotal'), t('reports.col.avgCost'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)', t('accounting.entry.status')];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.products ?? []).forEach((p: any, idx: number) => {
        rows.push([String(idx + 1), p.code, p.name, fmtIqd(p.total_quantity), fmtIqd(p.average_cost_iqd), fmtIqd(p.total_value_iqd), toUsdStr(p.total_value_iqd), t(`inventory.statuses.${p.stock_status}`)]);
        rowKinds.push('normal');
      });
      rows.push(['', '', t('reports.col.total'), fmtIqd(data.totals?.total_quantity), '', fmtIqd(data.totals?.total_value_iqd), toUsdStr(data.totals?.total_value_iqd), '']);
      rowKinds.push('total');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lowCnt = (data.products ?? []).filter((p: any) => p.stock_status !== 'IN_STOCK').length;
      summaryCards = [
        countCard(t('inventory.totalProducts'), data.totals?.product_count ?? 0, 'box'),
        countCard(t('reports.col.qtyTotal'), fmtIqd(data.totals?.total_quantity), 'doc'),
        iqdCard(t('reports.totalValue'), data.totals?.total_value_iqd, 'bank', true),
        countCard(t('inventory.statuses.LOW_STOCK'), lowCnt, 'scale'),
      ];
    } else if (kind === 'cash_banks') {
      headers = ['ت', t('accounting.chart.code'), t('treasury.cashAccount'), t('accounting.entry.branch'), t('accounting.entry.currency'), t('reports.openingBalance'), t('reports.periodIn'), t('reports.periodOut'), t('reports.closingBalance')];
      let sumOpen = 0, sumIn = 0, sumOut = 0, sumClose = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.accounts ?? []).forEach((a: any, idx: number) => {
        const mult = a.currency === 'USD' ? rate : 1;
        sumOpen += Number(a.opening_balance ?? 0) * mult;
        sumIn += Number(a.period_in ?? 0) * mult;
        sumOut += Number(a.period_out ?? 0) * mult;
        sumClose += Number(a.closing_balance ?? a.current_balance ?? 0) * mult;
        rows.push([
          String(idx + 1),
          a.code,
          a.name,
          a.branch_name,
          a.currency,
          fmtIqd(a.opening_balance ?? 0),
          fmtIqd(a.period_in ?? 0),
          fmtIqd(a.period_out ?? 0),
          fmtIqd(a.closing_balance ?? a.current_balance ?? 0),
        ]);
        rowKinds.push('normal');
      });
      rows.push(['', '', t('reports.col.total'), '', 'IQD', fmtIqd(sumOpen), fmtIqd(sumIn), fmtIqd(sumOut), fmtIqd(sumClose)]);
      rowKinds.push('total');
      summaryCards = [
        iqdCard(t('reports.openingBalance'), sumOpen, 'wallet'),
        iqdCard(t('reports.periodIn'), sumIn, 'coins'),
        iqdCard(t('reports.closingBalance'), sumClose, 'bank', true),
        iqdCard(t('reports.periodOut'), sumOut, 'trend'),
      ];
    } else if (kind === 'debts') {
      headers = ['ت', t('contacts.code'), t('contacts.name'), t('contacts.debts.partyType'), t('contacts.debts.oldestDoc'), t('contacts.debts.dueDate'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'];
      const list = data.debts ?? data.items ?? [];
      let custSum = 0, suppSum = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      list.forEach((d: any, idx: number) => {
        const b = Number(d.balance_iqd ?? 0);
        if (d.contact_type === 'CUSTOMER') custSum += b;
        else suppSum += b;
        rows.push([String(idx + 1), d.code, d.name, d.contact_type === 'CUSTOMER' ? t('contacts.customer') : t('contacts.supplier'), d.oldest_doc_number ?? '—', d.due_date ?? '—', fmtIqd(b), toUsdStr(b)]);
        rowKinds.push('normal');
      });
      const netDebts = custSum - suppSum;
      rows.push(['', '', t('reports.col.total'), `${list.length}`, '', '', fmtIqd(custSum + suppSum), toUsdStr(custSum + suppSum)]);
      rowKinds.push('total');
      summaryCards = [
        iqdCard(t('contacts.customer'), custSum, 'users'),
        iqdCard(t('contacts.supplier'), suppSum, 'wallet'),
        iqdCard(t('reports.net'), netDebts, 'scale', true),
        countCard(t('reports.invoicesCount'), list.length, 'doc'),
      ];
    } else if (kind === 'expenses') {
      headers = ['ت', t('treasury.voucherNumber'), t('treasury.voucherDate'), t('treasury.expenseCategory'), t('treasury.cashAccount'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)', t('treasury.description')];
      const list = data.expenses ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      list.forEach((e: any, idx: number) => {
        const iqdVal = e.currency === 'USD' ? Number(e.amount ?? 0) * rate : Number(e.amount ?? 0);
        rows.push([String(idx + 1), e.voucher_number, e.voucher_date, e.expense_category_name, e.cash_account_name, fmtIqd(iqdVal), toUsdStr(iqdVal), e.description || '—']);
        rowKinds.push('normal');
      });
      const totExp = Number(data.totals?.total_iqd ?? 0);
      rows.push(['', '', '', '', t('reports.col.total'), fmtIqd(totExp), toUsdStr(totExp), '']);
      rowKinds.push('total');
      const avgExp = list.length > 0 ? totExp / list.length : 0;
      summaryCards = [
        countCard(t('reports.invoicesCount') || 'عدد السندات', list.length, 'doc'),
        countCard(t('treasury.expenseCategory'), (data.by_category ?? []).length, 'box'),
        iqdCard(t('reports.operatingExpenses'), totExp, 'wallet', true),
        iqdCard(dir === 'rtl' ? 'متوسط السند' : 'Avg Voucher', avgExp, 'coins'),
      ];
    } else if (kind === 'item_movement') {
      headers = ['ت', t('accounting.entry.date'), t('reports.col.productName'), t('inventory.warehouse'), t('accounting.entry.number'), t('reports.periodIn'), t('reports.periodOut'), t('contacts.statement.runningBalance')];
      const list = data.movements ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      list.forEach((m: any, idx: number) => {
        rows.push([String(idx + 1), m.movement_date, m.product_name, m.warehouse_name, m.document_number, fmtIqd(m.quantity_in), fmtIqd(m.quantity_out), fmtIqd(m.running_qty)]);
        rowKinds.push('normal');
      });
      rows.push(['', '', '', '', t('reports.col.total'), fmtIqd(data.totals?.total_in_qty), fmtIqd(data.totals?.total_out_qty), fmtIqd(data.totals?.net_qty)]);
      rowKinds.push('total');
      summaryCards = [
        countCard(dir === 'rtl' ? 'عدد الحركات' : 'Movements', list.length, 'doc'),
        countCard(t('reports.periodIn'), fmtIqd(data.totals?.total_in_qty), 'box'),
        countCard(t('reports.net'), fmtIqd(data.totals?.net_qty), 'trend', true),
        countCard(t('reports.periodOut'), fmtIqd(data.totals?.total_out_qty), 'scale'),
      ];
    } else if (kind === 'sales_breakdown') {
      headers = ['ت', t('accounting.entry.description'), t('reports.col.qtyTotal'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'];
      let seq = 1;
      const addGroup = (groupTitle: string, arr: unknown[], isProd: boolean) => {
        rows.push(['', groupTitle, '', '', '']);
        rowKinds.push('section');
        let gSum = 0;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        arr.forEach((r: any) => {
          gSum += Number(r.total_iqd ?? 0);
          rows.push([String(seq++), r.name, isProd ? fmtIqd(r.qty) : String(r.count ?? 0), fmtIqd(r.total_iqd), toUsdStr(r.total_iqd)]);
          rowKinds.push('normal');
        });
        rows.push(['', `${t('reports.col.total')} — ${groupTitle}`, '', fmtIqd(gSum), toUsdStr(gSum)]);
        rowKinds.push('subtotal');
      };
      addGroup(t('reports.byProduct'), data.by_product ?? [], true);
      addGroup(t('reports.byCustomer'), data.by_customer ?? [], false);
      if ((data.by_rep ?? []).length > 0) {
        addGroup(t('reports.byRep'), data.by_rep ?? [], false);
      }
      const totSales = Number(data.totals?.total_sales_iqd ?? 0);
      rows.push(['', t('reports.grossSales'), '', fmtIqd(totSales), toUsdStr(totSales)]);
      rowKinds.push('total');
      summaryCards = [
        countCard(t('inventory.totalProducts'), data.totals?.products_count ?? (data.by_product ?? []).length, 'box'),
        countCard(t('reports.byCustomer'), (data.by_customer ?? []).length, 'users'),
        iqdCard(t('reports.grossSales'), totSales, 'trend', true),
        countCard(t('reports.byRep'), (data.by_rep ?? []).length, 'doc'),
      ];
    } else if (kind === 'purchases_by_supplier') {
      headers = ['ت', t('reports.col.supplier'), t('reports.invoicesCount'), t('reports.grossInvoices'), t('reports.paid'), t('sales.remaining'), 'دولار أمريكي (USD)'];
      const list = data.suppliers ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      list.forEach((s: any, idx: number) => {
        rows.push([String(idx + 1), s.supplier_name, String(s.count), fmtIqd(s.gross_iqd), fmtIqd(s.paid_iqd), fmtIqd(s.remaining_iqd), toUsdStr(s.gross_iqd)]);
        rowKinds.push('normal');
      });
      const totGross = Number(data.totals?.gross_iqd ?? 0);
      const totPaid = Number(data.totals?.paid_iqd ?? 0);
      const totRem = Number(data.totals?.remaining_iqd ?? 0);
      rows.push(['', t('reports.col.total'), String(list.length), fmtIqd(totGross), fmtIqd(totPaid), fmtIqd(totRem), toUsdStr(totGross)]);
      rowKinds.push('total');
      summaryCards = [
        countCard(t('contacts.supplier'), list.length, 'users'),
        iqdCard(t('reports.paid'), totPaid, 'wallet'),
        iqdCard(t('reports.grossInvoices'), totGross, 'coins', true),
        iqdCard(t('sales.remaining'), totRem, 'bank'),
      ];
    } else if (kind === 'cash_flow') {
      headers = ['ت', t('accounting.entry.description'), 'دينار عراقي (IQD)', 'دولار أمريكي (USD)'];
      const cats = data.categories ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inflows = cats.filter((c: any) => c.direction === 'IN');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const outflows = cats.filter((c: any) => c.direction !== 'IN');
      let seq = 1;

      rows.push(['', t('reports.periodIn'), '', '']);
      rowKinds.push('section');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      inflows.forEach((c: any) => {
        rows.push([String(seq++), c.label, fmtIqd(c.amount_iqd), toUsdStr(c.amount_iqd)]);
        rowKinds.push('normal');
      });
      rows.push(['', t('reports.periodIn'), fmtIqd(data.totals?.inflows_iqd), toUsdStr(data.totals?.inflows_iqd)]);
      rowKinds.push('subtotal');

      rows.push(['', t('reports.periodOut'), '', '']);
      rowKinds.push('section');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      outflows.forEach((c: any) => {
        rows.push([String(seq++), c.label, fmtIqd(c.amount_iqd), toUsdStr(c.amount_iqd)]);
        rowKinds.push('normal');
      });
      rows.push(['', t('reports.periodOut'), fmtIqd(data.totals?.outflows_iqd), toUsdStr(data.totals?.outflows_iqd)]);
      rowKinds.push('subtotal');

      const netFlow = Number(data.totals?.inflows_iqd ?? 0) - Number(data.totals?.outflows_iqd ?? 0);
      rows.push(['', t('reports.closingBalance'), fmtIqd(data.totals?.closing_iqd), toUsdStr(data.totals?.closing_iqd)]);
      rowKinds.push('total');

      summaryCards = [
        iqdCard(t('reports.periodIn'), data.totals?.inflows_iqd, 'coins'),
        iqdCard(t('reports.periodOut'), data.totals?.outflows_iqd, 'wallet'),
        iqdCard(t('reports.closingBalance'), data.totals?.closing_iqd, 'bank', true),
        iqdCard(t('reports.net'), netFlow, 'trend'),
      ];
    }

    const commonOpts = {
      periodLabel,
      exchangeRate: rate,
      formCode: formCodeMap[kind],
      summaryCards,
      rowKinds,
    };

    if (out === 'excel') {
      exportTableToExcel(`ledar-report-${kind}.xlsx`, headers, rows, {
        companyName,
        title,
        subtitle: dir === 'rtl' ? 'بيانات مالية موحدة' : 'Unified Financial Report',
        periodLabel,
        printDate: fmtSlash(todayIso),
        exchangeRate: rate,
        formCode: formCodeMap[kind],
        summaryCards,
        rowKinds,
        dir,
      });
    } else if (out === 'pdf') {
      exportTableToPdf(title, companyName, headers, rows, dir, commonOpts);
    } else {
      printTableReport(title, companyName, headers, rows, dir, commonOpts);
    }
  };

  return (
    <div className="sales-pro-view" data-testid={`report-${kind}-view`}>
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: kind === 'sales' ? '#c99a3b' : '#0b2142' }}>
            <Scale size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{titleMap[kind]}</h1>
            <p className="card-subtitle">
              {session?.active_company?.name}
              {(kind === 'trial_balance' || kind === 'pnl') && ` • ${t('reports.clickRowDetail')}`}
            </p>
          </div>
        </div>
        <div className="ref-toolbar">
          <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('ai.dateFrom')} testId="report-date-from" />
          <DateField value={dateTo} onChange={setDateTo} placeholder={t('ai.dateTo')} testId="report-date-to" />
          {kind === 'item_movement' && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 160 }}
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
            >
              <option value="">{t('common.all')}</option>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(data?.products ?? []).map((p: any) => (
                <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
              ))}
            </select>
          )}
          {!isSingleBranch && (
            <select className="select" style={{ width: 'auto', minWidth: 130 }} value={branchId} onChange={(e) => setBranchId(e.target.value)} data-testid="report-branch-filter">
              <option value="ALL">{t('reports.allBranches')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          {kind !== 'inventory' && (
            <select className="select" style={{ width: 'auto', minWidth: 120 }} value={currency} onChange={(e) => setCurrency(e.target.value as 'ALL' | 'IQD' | 'USD')} data-testid="report-currency-filter">
              <option value="ALL">{t('reports.allCurrencies')}</option>
              <option value="IQD">{t('common.iqdShort')}</option>
              <option value="USD">$</option>
            </select>
          )}
          {(kind === 'sales' || kind === 'purchases') && (
            <input
              className="input"
              style={{ width: 170 }}
              placeholder={kind === 'sales' ? t('reports.customerPlaceholder') : t('reports.supplierPlaceholder')}
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
            />
          )}
          {kind === 'inventory' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              <input type="checkbox" checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} />
              <span>{t('reports.lowStockOnly')}</span>
            </label>
          )}
          {kind === 'expenses' && (
            <select
              className="select"
              style={{ width: 'auto', minWidth: 140 }}
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              data-testid="report-expense-cat-filter"
            >
              <option value="">{t('common.all')}</option>
              {(data?.categories ?? []).map((c: ExpenseCategoryItem) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
          {(kind === 'sales' || kind === 'purchases') && (
            <button
              type="button"
              className={`adv-search-btn ${
                salesAdvOpen ||
                Boolean(dateFrom || dateTo || branchId || currency !== 'ALL' || partyFilter || salesPosFilter !== 'ALL' || salesPayFilter !== 'ALL')
                  ? 'active'
                  : ''
              }`}
              onClick={() => setSalesAdvOpen((v) => !v)}
              data-testid={`${kind}-report-adv-search-btn`}
            >
              <SlidersHorizontal size={15} />
              <span>{t('advSearch.button')}</span>
              {[dateFrom, dateTo, branchId, currency !== 'ALL' ? currency : '', partyFilter, salesPosFilter !== 'ALL' ? salesPosFilter : '', salesPayFilter !== 'ALL' ? salesPayFilter : ''].filter(Boolean).length > 0 && (
                <span className="adv-search-badge">
                  {[dateFrom, dateTo, branchId, currency !== 'ALL' ? currency : '', partyFilter, salesPosFilter !== 'ALL' ? salesPosFilter : '', salesPayFilter !== 'ALL' ? salesPayFilter : ''].filter(Boolean).length}
                </span>
              )}
            </button>
          )}
          <TableToolbarActions
            onExportExcel={() => handleExport('excel')}
            onPrintPdf={() => handleExport('print')}
            testIdPrefix={`report-${kind}`}
          />
          <button
            type="button"
            className="btn-ref-outline"
            style={{ padding: '7px 11px', fontSize: 12.5 }}
            onClick={() => handleExport('pdf')}
            data-testid={`report-${kind}-download-pdf`}
          >
            PDF
          </button>
        </div>
      </div>

      {/* Unified Quick Date Presets Strip across ALL reports */}
      <div className="report-preset-strip" style={{ marginBottom: 14 }} data-testid="report-date-presets">
        {(
          [
            ['all', t('reports.presetAll')],
            ['today', t('advSearch.today')],
            ['week', t('advSearch.week')],
            ['month', t('advSearch.month')],
            ['last_month', t('reports.presetLastMonth')],
            ['year', t('advSearch.year')],
          ] as const
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            className={`report-preset-btn ${k === 'all' && !dateFrom && !dateTo ? 'active' : ''}`}
            onClick={() => applyDatePreset(k)}
          >
            {lbl}
          </button>
        ))}
      </div>

      {(kind === 'sales' || kind === 'purchases') && salesAdvOpen && (
        <div className="adv-search-panel" data-testid={`${kind}-report-adv-search-panel`}>
          <div className="adv-search-header">
            <span className="adv-search-title">
              <SlidersHorizontal size={16} /> {t('advSearch.title')}
            </span>
            <div className="adv-presets-row">
              {(['today', 'week', 'month', 'year'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="adv-preset-chip"
                  onClick={() => {
                    const today = new Date();
                    const toStr = today.toISOString().slice(0, 10);
                    const from = new Date(today);
                    if (preset === 'week') from.setDate(today.getDate() - 7);
                    else if (preset === 'month') from.setDate(1);
                    else if (preset === 'year') { from.setMonth(0); from.setDate(1); }
                    setDateFrom(from.toISOString().slice(0, 10));
                    setDateTo(toStr);
                  }}
                >
                  {t(`advSearch.${preset === 'week' ? 'thisWeek' : preset === 'month' ? 'thisMonth' : preset === 'year' ? 'thisYear' : 'today'}`)}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 12, padding: '4px 10px' }}
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setBranchId('');
                  setCurrency('ALL');
                  setPartyFilter('');
                  setSalesPosFilter('ALL');
                  setSalesPayFilter('ALL');
                }}
              >
                <RotateCcw size={13} /> {t('advSearch.reset')}
              </button>
            </div>
          </div>
          <div className="adv-search-grid">
            {kind === 'sales' && (
              <div className="field">
                <label className="field-label">{t('advSearch.invoiceType')}</label>
                <select className="select" value={salesPosFilter} onChange={(e) => setSalesPosFilter(e.target.value as 'ALL' | 'POS' | 'STANDARD')}>
                  <option value="ALL">{t('common.all')}</option>
                  <option value="STANDARD">{t('advSearch.standardInvoice')}</option>
                  <option value="POS">{t('advSearch.posInvoice')}</option>
                </select>
              </div>
            )}
            <div className="field">
              <label className="field-label">{t('advSearch.paymentState')}</label>
              <select className="select" value={salesPayFilter} onChange={(e) => setSalesPayFilter(e.target.value as 'ALL' | 'PAID' | 'UNPAID')}>
                <option value="ALL">{t('common.all')}</option>
                <option value="PAID">{t('advSearch.fullyPaid')}</option>
                <option value="UNPAID">{t('advSearch.hasRemaining')}</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {loading && !data && <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#64748b' }}>{t('common.loading')}</div>}

      {/* 1) TRIAL BALANCE */}
      {kind === 'trial_balance' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#2563eb' }}><Scale size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.debitTotal')}</div>
                <div className="kpi-value" dir="ltr" data-testid="tb-total-debit">{formatDecimalString(data.totals.total_debit, true)} {data.currency === 'USD' ? '$' : t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#0d9488' }}><Scale size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.creditTotal')}</div>
                <div className="kpi-value" dir="ltr" data-testid="tb-total-credit">{formatDecimalString(data.totals.total_credit, true)} {data.currency === 'USD' ? '$' : t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: data.totals.is_balanced ? '#059669' : '#dc2626' }}>
                <CheckCircle2 size={20} color="#fff" />
              </div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.difference')}</div>
                <div className="kpi-value" dir="ltr" style={{ color: data.totals.is_balanced ? '#059669' : '#dc2626' }} data-testid="tb-balance-status">
                  {formatDecimalString(data.totals.difference, true)} ({data.totals.is_balanced ? t('reports.balanced') : t('reports.unbalanced')})
                </div>
              </div>
            </div>
          </div>

          {data.accounting_model_note && (
            <div className="alert alert-gold" style={{ marginBottom: 14, fontSize: 13 }}>
              {data.accounting_model_note}
            </div>
          )}

          <ReportChart
            title={t('reports.trialBalanceTitle')}
            unit={data.currency === 'USD' ? '$' : t('common.iqdShort')}
            items={[
              { label: t('reports.debitTotal'), value: Number(data.totals?.total_debit ?? 0), color: '#2563eb' },
              { label: t('reports.creditTotal'), value: Number(data.totals?.total_credit ?? 0), color: '#0d9488' },
            ]}
          />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('accounting.chart.code')}</th>
                    <th>{t('accounting.chart.name')}</th>
                    <th>{t('reports.debitTotal')}</th>
                    <th>{t('reports.creditTotal')}</th>
                    <th>{t('reports.balanceDebit')}</th>
                    <th>{t('reports.balanceCredit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                  ) : (
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    data.rows.map((r: any) => (
                      <tr key={r.account_id} style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(r.account_id)}>
                        <td dir="ltr"><span className="pill-doc">{r.code}</span></td>
                        <td style={{ fontWeight: 700, color: '#0b2142' }}>{r.name}</td>
                        <td dir="ltr" className="num-cell">{Number(r.debit) > 0 ? formatDecimalString(r.debit, true) : '—'}</td>
                        <td dir="ltr" className="num-cell">{Number(r.credit) > 0 ? formatDecimalString(r.credit, true) : '—'}</td>
                        <td dir="ltr" className="num-cell" style={{ color: '#059669', fontWeight: 700 }}>{Number(r.balance_debit) > 0 ? formatDecimalString(r.balance_debit, true) : '—'}</td>
                        <td dir="ltr" className="num-cell" style={{ color: '#b45309', fontWeight: 700 }}>{Number(r.balance_credit) > 0 ? formatDecimalString(r.balance_credit, true) : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f1f5f9', fontWeight: 800 }}>
                    <td colSpan={2}>{t('reports.col.total')}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_debit, true)}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_credit, true)}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(data.totals.total_balance_debit, true)}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#b45309' }}>{formatDecimalString(data.totals.total_balance_credit, true)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {/* Mobile cards */}
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.rows.length === 0 ? <div className="mobile-empty">{t('reports.emptyPeriod')}</div> : data.rows.map((r: any) => (
                <div key={r.account_id} className="mobile-data-card" onClick={() => void openAccountMovements(r.account_id)}>
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{r.code}</span>
                    <strong>{r.name}</strong>
                  </div>
                  <div className="mobile-card-grid">
                    <div><span>{t('reports.debitTotal')}</span><strong dir="ltr">{formatDecimalString(r.debit, true)}</strong></div>
                    <div><span>{t('reports.creditTotal')}</span><strong dir="ltr">{formatDecimalString(r.credit, true)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* 2) PROFIT & LOSS */}
      {kind === 'pnl' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><TrendingUp size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.netSales')}</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.net_sales, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#2563eb' }}><Scale size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.grossProfit')}</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.gross_profit, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#dc2626' }}><ArrowUpRight size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.operatingExpenses')}</div>
                <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(data.total_expenses, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: Number(data.net_profit) >= 0 ? '#0d9488' : '#dc2626' }}><CheckCircle2 size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.netProfit')}</div>
                <div className="kpi-value" dir="ltr" style={{ color: Number(data.net_profit) >= 0 ? '#059669' : '#dc2626' }} data-testid="pnl-net-profit">
                  {formatDecimalString(data.net_profit, true)} {currencySymbol(data.currency)}
                </div>
              </div>
            </div>
          </div>

          <div className="ref-card">
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('accounting.entry.description')}</th>
                    <th>{t('treasury.amount')} ({currencySymbol(data.currency)})</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(data.sales_account_id)}>
                    <td style={{ fontWeight: 700 }}>{t('reports.grossSales')}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669', fontWeight: 700 }}>{formatDecimalString(data.gross_sales, true)}</td>
                  </tr>
                  <tr style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(data.sales_account_id)}>
                    <td>{t('reports.salesReturns')}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>({formatDecimalString(data.sales_returns, true)})</td>
                  </tr>
                  {Number(data.sales_allowances ?? 0) !== 0 && (
                    <tr>
                      <td>{t('reports.salesAllowances')}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>({formatDecimalString(data.sales_allowances, true)})</td>
                    </tr>
                  )}
                  <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                    <td>{t('reports.netSales')}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.net_sales, true)}</td>
                  </tr>
                  <tr style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(data.cogs_account_id)}>
                    <td>{t('reports.cogs')}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>({formatDecimalString(data.cogs, true)})</td>
                  </tr>
                  {Number(data.purchase_allowances ?? 0) !== 0 && (
                    <tr style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(data.purchase_allowances_account_id)}>
                      <td>{t('reports.purchaseAllowances')}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>+{formatDecimalString(data.purchase_allowances, true)}</td>
                    </tr>
                  )}
                  <tr style={{ background: '#ecfdf5', fontWeight: 800 }}>
                    <td>{t('reports.grossProfit')}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(data.gross_profit, true)}</td>
                  </tr>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(data.expense_breakdown ?? []).map((eb: any) => (
                    <tr key={eb.category_id} style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(eb.account_id)}>
                      <td style={{ paddingInlineStart: 28 }}>• {eb.category_name}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>({formatDecimalString(eb.amount, true)})</td>
                    </tr>
                  ))}
                  <tr style={{ cursor: 'pointer', fontWeight: 700 }} onClick={() => void openAccountMovements(data.expenses_account_id)}>
                    <td>{t('reports.operatingExpenses')}</td>
                    <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>({formatDecimalString(data.total_expenses, true)})</td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr style={{ background: '#0b2142', color: '#fff', fontWeight: 800 }}>
                    <td>{t('reports.netProfit')}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.net_profit, true)} {currencySymbol(data.currency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
          <div style={{ marginTop: 16 }}>
            <ReportChart
              title={t('reports.pnlTitle')}
              unit={data.currency === 'USD' ? '$' : t('common.iqdShort')}
              items={[
                { label: t('reports.grossSales'), value: Number(data.gross_sales ?? 0), color: '#2563eb' },
                { label: t('reports.netSales'), value: Number(data.net_sales ?? 0), color: '#0d9488' },
                { label: t('reports.cogs'), value: Number(data.cogs ?? 0), color: '#d97706' },
                { label: t('reports.grossProfit'), value: Number(data.gross_profit ?? 0), color: '#059669' },
                { label: t('reports.operatingExpenses'), value: Number(data.total_expenses ?? 0), color: '#dc2626' },
                { label: t('reports.netProfit'), value: Number(data.net_profit ?? 0), color: Number(data.net_profit ?? 0) >= 0 ? '#059669' : '#dc2626' },
              ]}
            />
          </div>
        </>
      )}

      {/* 2B) BALANCE SHEET (Statement of Financial Position / قائمة المركز المالي) */}
      {kind === 'balance_sheet' && data && data.totals && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="balance-sheet-report">
          <div
            className="alert"
            style={{
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              background: data.totals.is_balanced ? '#ecfdf5' : '#fef2f2',
              borderColor: data.totals.is_balanced ? '#6ee7b7' : '#fca5a5',
              color: data.totals.is_balanced ? '#065f46' : '#991b1b',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}>
              {data.totals.is_balanced ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
              <span>
                {data.totals.is_balanced ? t('reports.bsBalancedMsg') : t('reports.bsUnbalancedMsg')}
              </span>
            </div>
            <span dir="ltr" style={{ fontWeight: 800, fontSize: 13 }}>
              {formatDecimalString(data.totals.total_assets, true)} = {formatDecimalString(data.totals.total_liabilities, true)} + {formatDecimalString(data.totals.total_equity, true)} {currencySymbol(data.currency)}
            </span>
          </div>

          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#0b2142' }}><Landmark size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.bsTotalAssets')}</div>
                <div className="kpi-value" dir="ltr" data-testid="bs-total-assets">{formatDecimalString(data.totals.total_assets, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#d97706' }}><ArrowUpRight size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.bsTotalLiabilities')}</div>
                <div className="kpi-value" dir="ltr" data-testid="bs-total-liabilities">{formatDecimalString(data.totals.total_liabilities, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><Scale size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.bsTotalEquity')}</div>
                <div className="kpi-value" dir="ltr" data-testid="bs-total-equity">{formatDecimalString(data.totals.total_equity, true)} {currencySymbol(data.currency)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: data.totals.is_balanced ? '#0d9488' : '#dc2626' }}><CheckCircle2 size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.difference')}</div>
                <div className="kpi-value" dir="ltr" style={{ color: data.totals.is_balanced ? '#059669' : '#dc2626' }}>
                  {formatDecimalString(data.totals.difference, true)} {currencySymbol(data.currency)}
                </div>
              </div>
            </div>
          </div>

          <ReportChart
            title={t('reports.balanceSheetTitle')}
            unit={data.currency === 'USD' ? '$' : t('common.iqdShort')}
            items={[
              { label: t('reports.bsAssets'), value: Number(data.totals.total_assets || 0), color: '#0b2142' },
              { label: t('reports.bsLiabilities'), value: Number(data.totals.total_liabilities || 0), color: '#d97706' },
              { label: t('reports.bsEquity'), value: Number(data.totals.total_equity || 0), color: '#059669' },
            ]}
          />

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
            {/* Assets Table */}
            <div className="ref-card">
              <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
                <h3 className="card-title" style={{ margin: 0 }}>{t('reports.bsAssets')}</h3>
              </div>
              <div className="table-wrap" style={{ marginTop: 0 }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('accounting.chart.code')}</th>
                      <th>{t('accounting.chart.name')}</th>
                      <th>{t('treasury.amount')} ({currencySymbol(data.currency)})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.assets ?? []).length === 0 ? (
                      <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                    ) : (
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      (data.assets ?? []).map((a: any) => (
                        <tr key={a.account_id} style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(a.account_id)}>
                          <td dir="ltr"><span className="pill-doc">{a.code}</span></td>
                          <td style={{ fontWeight: 700, color: '#0b2142' }}>{a.name}</td>
                          <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(a.balance, true)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#0b2142', color: '#fff', fontWeight: 800 }}>
                      <td colSpan={2}>{t('reports.bsTotalAssets')}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_assets, true)} {currencySymbol(data.currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Liabilities & Equity Table */}
            <div className="ref-card">
              <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
                <h3 className="card-title" style={{ margin: 0 }}>{t('reports.bsLiabilitiesAndEquity')}</h3>
              </div>
              <div className="table-wrap" style={{ marginTop: 0 }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('accounting.chart.code')}</th>
                      <th>{t('accounting.chart.name')}</th>
                      <th>{t('treasury.amount')} ({currencySymbol(data.currency)})</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ background: '#fef3c7', fontWeight: 800 }}>
                      <td colSpan={3} style={{ color: '#92400e' }}>{t('reports.bsLiabilities')}</td>
                    </tr>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(data.liabilities ?? []).map((l: any) => (
                      <tr key={l.account_id} style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(l.account_id)}>
                        <td dir="ltr"><span className="pill-doc">{l.code}</span></td>
                        <td style={{ fontWeight: 700, color: '#0b2142' }}>{l.name}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(l.balance, true)}</td>
                      </tr>
                    ))}
                    <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                      <td colSpan={2}>{t('reports.bsTotalLiabilities')}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_liabilities, true)}</td>
                    </tr>

                    <tr style={{ background: '#d1fae5', fontWeight: 800 }}>
                      <td colSpan={3} style={{ color: '#065f46' }}>{t('reports.bsEquity')}</td>
                    </tr>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(data.equity ?? []).map((e: any) => (
                      <tr key={e.account_id} style={{ cursor: 'pointer' }} onClick={() => void openAccountMovements(e.account_id)}>
                        <td dir="ltr"><span className="pill-doc">{e.code}</span></td>
                        <td style={{ fontWeight: 700, color: '#0b2142' }}>{e.name}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(e.balance, true)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td dir="ltr"><span className="pill-doc">P&amp;L</span></td>
                      <td style={{ fontWeight: 700, color: Number(data.current_net_profit) >= 0 ? '#059669' : '#dc2626' }}>
                        {t('reports.bsCurrentNetProfit')}
                      </td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 700, color: Number(data.current_net_profit) >= 0 ? '#059669' : '#dc2626' }}>
                        {formatDecimalString(data.current_net_profit, true)}
                      </td>
                    </tr>
                    <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                      <td colSpan={2}>{t('reports.bsTotalEquity')}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_equity, true)}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#0b2142', color: '#fff', fontWeight: 800 }}>
                      <td colSpan={2}>{t('reports.bsTotalLiabEquity')}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_liabilities_and_equity, true)} {currencySymbol(data.currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3) SALES REPORT & 4) PURCHASES REPORT */}
      {(kind === 'sales' || kind === 'purchases') && data && (() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const filteredInvoices = (data.invoices ?? []).filter((inv: any) => {
          if (kind === 'sales') {
            if (salesPosFilter === 'POS' && !inv.is_pos) return false;
            if (salesPosFilter === 'STANDARD' && inv.is_pos) return false;
          }
          const rem = Number(inv.remaining_amount ?? 0);
          if (salesPayFilter === 'PAID' && rem > 0) return false;
          if (salesPayFilter === 'UNPAID' && rem <= 0) return false;
          return true;
        });
        const byMonthMap: Record<string, number> = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const inv of filteredInvoices) {
          const mk = String(inv.invoice_date || '').slice(0, 7) || '—';
          byMonthMap[mk] = (byMonthMap[mk] || 0) + Number(inv.total_amount || 0);
        }
        const chartItems = Object.entries(byMonthMap)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([label, value]) => ({ label, value, color: kind === 'sales' ? '#0d9488' : '#2563eb' }));
        return (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#2563eb' }}><TrendingUp size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.grossInvoices')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals_by_currency.IQD.gross, true)} {t('common.iqdShort')}</div>
                {Number(data.totals_by_currency.USD.gross) > 0 && <div className="card-subtitle" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.gross, true)} USD</div>}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#d97706' }}><ArrowUpRight size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.returns')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals_by_currency.IQD.returns, true)} {t('common.iqdShort')}</div>
                {Number(data.totals_by_currency.USD.returns) > 0 && <div className="card-subtitle" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.returns, true)} USD</div>}
                {data.returns_definition && <div className="card-subtitle" style={{ fontSize: 11 }}>{data.returns_definition}</div>}
              </div>
            </div>
            <div className="kpi-card" data-testid={`${kind}-report-allowances-kpi`}>
              <div className="kpi-icon" style={{ background: '#c99a3b' }}><Scale size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.discountsAllowances')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals_by_currency.IQD.allowances ?? '0', true)} {t('common.iqdShort')}</div>
                {Number(data.totals_by_currency.USD.allowances ?? 0) > 0 && <div className="card-subtitle" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.allowances, true)} USD</div>}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><CheckCircle2 size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.netAmount')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals_by_currency.IQD.net, true)} {t('common.iqdShort')}</div>
                {Number(data.totals_by_currency.USD.net) > 0 && <div className="card-subtitle" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.net, true)} USD</div>}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#dc2626' }}><AlertTriangle size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.remaining')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(data.totals_by_currency.IQD.remaining, true)} {t('common.iqdShort')}</div>
                {Number(data.totals_by_currency.USD.remaining) > 0 && <div className="card-subtitle" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.remaining, true)} USD</div>}
              </div>
            </div>
          </div>

          <ReportChart title={titleMap[kind]} items={chartItems} unit={t('common.iqdShort')} />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('reports.col.invoiceNumber')}</th>
                    <th>{t('accounting.entry.date')}</th>
                    <th>{t('accounting.entry.branch')}</th>
                    <th>{kind === 'sales' ? t('reports.col.customer') : t('reports.col.supplier')}</th>
                    <th>{t('reports.col.invoiceTotal')}</th>
                    <th>{kind === 'sales' ? t('reports.collected') : t('reports.paid')}</th>
                    <th>{t('reports.remaining')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                  ) : (
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    filteredInvoices.map((inv: any) => (
                      <tr
                        key={inv.id}
                        style={{ cursor: 'pointer' }}
                        onClick={() =>
                          kind === 'sales'
                            ? onOpenSalesInvoice?.(inv.id, inv.invoice_number)
                            : onOpenPurchaseInvoice?.(inv.id, inv.invoice_number)
                        }
                      >
                        <td><span className="pill-doc" dir="ltr">{inv.invoice_number}</span></td>
                        <td dir="ltr">{inv.invoice_date}</td>
                        <td>{inv.branch_name}</td>
                        <td style={{ fontWeight: 700 }}>{kind === 'sales' ? inv.customer_name : inv.supplier_name}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(inv.total_amount, true)} {currencySymbol(inv.currency)}</td>
                        <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(inv.paid_amount, true)}</td>
                        <td dir="ltr" className="num-cell" style={{ color: Number(inv.remaining_amount) > 0 ? '#dc2626' : '#059669', fontWeight: 700 }}>{formatDecimalString(inv.remaining_amount, true)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredInvoices.length > 0 && (
                  <tfoot>
                    <tr style={{ background: '#f1f5f9', fontWeight: 800 }}>
                      <td colSpan={4}>{t('reports.col.total')} ({filteredInvoices.length})</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(data.totals_by_currency.IQD.gross, true)} {t('common.iqdShort')}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(data.totals_by_currency.IQD.collected ?? data.totals_by_currency.IQD.paid ?? '0', true)}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>{formatDecimalString(data.totals_by_currency.IQD.remaining, true)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {filteredInvoices.length === 0 ? <div className="mobile-empty">{t('reports.emptyPeriod')}</div> : filteredInvoices.map((inv: any) => (
                <div
                  key={inv.id}
                  className="mobile-data-card"
                  onClick={() =>
                    kind === 'sales'
                      ? onOpenSalesInvoice?.(inv.id, inv.invoice_number)
                      : onOpenPurchaseInvoice?.(inv.id, inv.invoice_number)
                  }
                >
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{inv.invoice_number}</span>
                    <span dir="ltr" style={{ fontSize: 12, color: '#64748b' }}>{inv.invoice_date}</span>
                  </div>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>{kind === 'sales' ? inv.customer_name : inv.supplier_name}</div>
                  <div className="mobile-card-grid">
                    <div><span>{t('reports.col.invoiceTotal')}</span><strong dir="ltr">{formatDecimalString(inv.total_amount, true)} {currencySymbol(inv.currency)}</strong></div>
                    <div><span>{t('reports.remaining')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(inv.remaining_amount, true)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
        );
      })()}

      {/* 5) INVENTORY REPORT */}
      {kind === 'inventory' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#7c3aed' }}><Package size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.totalValue')}</div>
                <div className="kpi-value" dir="ltr" data-testid="inv-report-total-val">{formatDecimalString(data.totals.total_value_iqd, true)} {t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#0d9488' }}><Package size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.col.qtyTotal')}</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals.total_quantity, true)}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: data.totals.low_stock_count > 0 ? '#d97706' : '#059669' }}><AlertTriangle size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('inventory.subnav.alerts')}</div>
                <div className="kpi-value" dir="ltr">{data.totals.low_stock_count}</div>
              </div>
            </div>
          </div>

          {/* Per-Warehouse Value Breakdown + Inventory Value Chart */}
          {Array.isArray(data.by_warehouse) && data.by_warehouse.length > 0 && (
            <div className="aging-buckets-grid" style={{ marginBottom: 14 }}>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.by_warehouse.map((wh: any) => (
                <div key={wh.warehouse_id} className="aging-bucket-card">
                  <span style={{ fontSize: 11.5, color: '#475569', fontWeight: 700 }}>{wh.warehouse_name}</span>
                  <strong dir="ltr" style={{ fontSize: 15, color: '#0b2142' }}>
                    {formatDecimalString(wh.total_value_iqd, true)} {t('common.iqdShort')}
                  </strong>
                  <span style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{formatDecimalString(wh.total_quantity, true)}</span>
                </div>
              ))}
            </div>
          )}
          <ReportChart
            title={t('reports.totalValue')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.products ?? []).slice(0, 8).map((p: any) => ({
              label: p.name,
              value: Number(p.total_value_iqd ?? 0),
              color: '#7c3aed',
            }))}
          />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th style={{ width: 64 }}>{t('reports.col.image')}</th>
                    <th>{t('reports.col.code')}</th>
                    <th>{t('reports.col.productName')}</th>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(data.warehouses ?? []).map((w: any) => <th key={w.id}>{w.name}</th>)}
                    <th>{t('reports.col.qtyTotal')}</th>
                    <th>{t('aiPro.reorderCol')}</th>
                    <th>{t('reports.col.avgCost')}</th>
                    <th>{t('reports.totalValue')}</th>
                    <th>{t('accounting.entry.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.products.length === 0 ? (
                    <tr><td colSpan={8 + (data.warehouses?.length ?? 0)} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                  ) : (
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    data.products.map((p: any) => (
                      <tr key={p.id}>
                        <td><ProductThumbnail src={p.image_url} name={p.name} size="sm" /></td>
                        <td><span className="pill-doc" dir="ltr">{p.code}</span></td>
                        <td style={{ fontWeight: 700, color: '#0b2142' }}>{p.name}</td>
                        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                        {(data.warehouses ?? []).map((w: any) => {
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          const ws = (p.warehouse_stocks ?? []).find((s: any) => s.warehouse_id === w.id);
                          return <td key={w.id} dir="ltr" className="num-cell">{formatDecimalString(ws?.quantity ?? '0', true)}</td>;
                        })}
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 800 }}>{formatDecimalString(p.total_quantity, true)}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(p.reorder_level ?? '0', true)}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(p.average_cost_iqd, true)}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#0b2142' }}>{formatDecimalString(p.total_value_iqd, true)}</td>
                        <td>
                          <span className={`pill-badge ${p.stock_status === 'IN_STOCK' ? 'pill-green' : p.stock_status === 'LOW_STOCK' ? 'pill-gold' : 'pill-red'}`}>
                            {t(`inventory.statuses.${p.stock_status}`)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f1f5f9', fontWeight: 800 }}>
                    <td colSpan={3 + (data.warehouses?.length ?? 0)}>{t('reports.col.total')}</td>
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_quantity, true)}</td>
                    <td />
                    <td />
                    <td dir="ltr" className="num-cell">{formatDecimalString(data.totals.total_value_iqd, true)} {t('common.iqdShort')}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.products.map((p: any) => (
                <div key={p.id} className="mobile-data-card">
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
                    <ProductThumbnail src={p.image_url} name={p.name} size="sm" />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: '#0b2142' }}>{p.name}</div>
                      <span className="pill-doc" dir="ltr">{p.code}</span>
                    </div>
                    <span className={`pill-badge ${p.stock_status === 'IN_STOCK' ? 'pill-green' : p.stock_status === 'LOW_STOCK' ? 'pill-gold' : 'pill-red'}`}>
                      {t(`inventory.statuses.${p.stock_status}`)}
                    </span>
                  </div>
                  <div className="mobile-card-grid">
                    <div><span>{t('reports.col.qtyTotal')}</span><strong dir="ltr">{formatDecimalString(p.total_quantity, true)}</strong></div>
                    <div><span>{t('reports.totalValue')}</span><strong dir="ltr">{formatDecimalString(p.total_value_iqd, true)} {t('common.iqdShort')}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* 6) CASH & BANKS REPORT */}
      {kind === 'cash_banks' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><Landmark size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.currentBalance')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.totals_by_currency.IQD.balance, true)} {t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#2563eb' }}><Landmark size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.currentBalance')} ($)</div>
                <div className="kpi-value" dir="ltr">${formatDecimalString(data.totals_by_currency.USD.balance, true)} USD</div>
              </div>
            </div>
          </div>

          {data.accounting_model_note && (
            <div className="alert alert-gold" style={{ marginBottom: 14, fontSize: 13 }}>
              {data.accounting_model_note}
            </div>
          )}

          <ReportChart
            title={t('reports.cashBanksInOutChart')}
            primaryLabel={t('reports.periodIn')}
            secondaryLabel={t('reports.periodOut')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.accounts ?? []).map((a: any) => ({
              label: `${a.name} (${currencySymbol(a.currency)})`,
              value: Number(a.period_in ?? 0),
              secondaryValue: Number(a.period_out ?? 0),
              color: '#059669',
            }))}
          />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('accounting.chart.code')}</th>
                    <th>{t('treasury.cashAccount')}</th>
                    <th>{t('accounting.entry.branch')}</th>
                    <th>{t('accounting.entry.currency')}</th>
                    <th>{t('reports.openingBalance')}</th>
                    <th>{t('reports.periodIn')}</th>
                    <th>{t('reports.periodOut')}</th>
                    <th>{t('reports.closingBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {data.accounts.map((a: any) => (
                    <tr key={a.id}>
                      <td><span className="pill-doc" dir="ltr">{a.code}</span></td>
                      <td style={{ fontWeight: 700 }}>{a.name}</td>
                      <td>{a.branch_name}</td>
                      <td dir="ltr">{currencySymbol(a.currency)}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(a.opening_balance ?? '0', true)}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(a.period_in, true)}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>{formatDecimalString(a.period_out, true)}</td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 800 }}>{formatDecimalString(a.closing_balance ?? a.current_balance, true)} {currencySymbol(a.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.accounts.map((a: any) => (
                <div key={a.id} className="mobile-data-card">
                  <div className="mobile-card-top"><strong>{a.name}</strong><span className="pill-doc" dir="ltr">{currencySymbol(a.currency)}</span></div>
                  <div className="mobile-card-grid">
                    <div><span>{t('reports.periodIn')}</span><strong dir="ltr" style={{ color: '#059669' }}>{formatDecimalString(a.period_in, true)}</strong></div>
                    <div><span>{t('reports.periodOut')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(a.period_out, true)}</strong></div>
                    <div><span>{t('reports.currentBalance')}</span><strong dir="ltr">{formatDecimalString(a.current_balance, true)} {currencySymbol(a.currency)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* 7) DEBTS REPORT */}
      {kind === 'debts' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#059669' }}><ArrowDownLeft size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contacts.debts.receivables')}</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.summary.receivables_iqd, true)} {t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#dc2626' }}><ArrowUpRight size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contacts.debts.payables')}</div>
                <div className="kpi-value" dir="ltr">{formatDecimalString(data.summary.payables_iqd, true)} {t('common.iqdShort')}</div>
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#d97706' }}><AlertTriangle size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('contacts.debts.overdueCount')}</div>
                <div className="kpi-value" dir="ltr">{data.summary.overdue_count}</div>
              </div>
            </div>
          </div>

          {/* Debt Aging Buckets (5 buckets) */}
          {data.aging_summary && (
            <div className="aging-buckets-grid" style={{ marginBottom: 14 }} data-testid="debts-aging-strip">
              {[
                { key: 'not_due', label: t('reports.aging.notDue'), cls: '' },
                { key: 'd1_30', label: t('reports.aging.d1_30'), cls: 'warn' },
                { key: 'd31_60', label: t('reports.aging.d31_60'), cls: 'warn' },
                { key: 'd61_90', label: t('reports.aging.d61_90'), cls: 'overdue' },
                { key: 'd90_plus', label: t('reports.aging.d90Plus'), cls: 'overdue' },
              ].map((b) => (
                <div key={b.key} className={`aging-bucket-card ${b.cls}`}>
                  <span style={{ fontSize: 11.5, color: '#475569', fontWeight: 700 }}>{b.label}</span>
                  <strong dir="ltr" style={{ fontSize: 15, color: '#0b2142' }}>
                    {formatDecimalString(data.aging_summary[b.key] ?? '0', true)} {t('common.iqdShort')}
                  </strong>
                </div>
              ))}
            </div>
          )}

          {/* Transparent Reconciliation Note (Invoices vs Opening/Manual Entries) */}
          {data.reconciliation?.note_ar && (
            <div className="alert alert-gold" style={{ marginBottom: 14, fontSize: 13 }}>
              {data.reconciliation.note_ar}
            </div>
          )}

          {data.aging_summary && (
            <ReportChart
              title={t('reports.debtsTitle')}
              unit={t('common.iqdShort')}
              items={[
                { label: t('reports.aging.notDue'), value: Number(data.aging_summary.not_due ?? 0), color: '#0d9488' },
                { label: t('reports.aging.d1_30'), value: Number(data.aging_summary.d1_30 ?? 0), color: '#d97706' },
                { label: t('reports.aging.d31_60'), value: Number(data.aging_summary.d31_60 ?? 0), color: '#ea580c' },
                { label: t('reports.aging.d61_90'), value: Number(data.aging_summary.d61_90 ?? 0), color: '#dc2626' },
                { label: t('reports.aging.d90Plus'), value: Number(data.aging_summary.d90_plus ?? 0), color: '#991b1b' },
              ]}
            />
          )}

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('contacts.code')}</th>
                    <th>{t('contacts.name')}</th>
                    <th>{t('contacts.debts.partyType')}</th>
                    <th>{t('contacts.debts.oldestDoc')}</th>
                    <th>{t('contacts.debts.dueDate')}</th>
                    <th>{t('reports.currentBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(data.debts ?? data.items ?? []).map((d: any) => {
                    const cid = d.contact_id ?? d.id;
                    return (
                    <tr key={cid} style={{ cursor: 'pointer' }} onClick={() => onOpenContactCard?.(cid, d.name)}>
                      <td><span className="pill-doc" dir="ltr">{d.code}</span></td>
                      <td style={{ fontWeight: 700 }}>{d.name}</td>
                      <td>
                        <span className={`pill-badge ${d.contact_type === 'CUSTOMER' ? 'pill-teal' : 'pill-gold'}`}>
                          {d.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier')}
                        </span>
                      </td>
                      <td>
                        {d.oldest_doc_id && d.oldest_doc_number ? (
                          <button
                            type="button"
                            className="pill-doc"
                            dir="ltr"
                            style={{ cursor: 'pointer', border: 'none' }}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              const num = String(d.oldest_doc_number).toUpperCase();
                              if (num.startsWith('INV-') || num.startsWith('POS-')) {
                                onOpenSalesInvoice?.(d.oldest_doc_id, d.oldest_doc_number);
                              } else if (num.startsWith('PINV-')) {
                                onOpenPurchaseInvoice?.(d.oldest_doc_id, d.oldest_doc_number);
                              } else {
                                onOpenJournalEntry?.(d.oldest_doc_id, d.oldest_doc_number);
                              }
                            }}
                          >
                            {d.oldest_doc_number}
                          </button>
                        ) : (
                          <span dir="ltr">{d.oldest_doc_number ?? '—'}</span>
                        )}
                      </td>
                      <td dir="ltr">{d.due_date ?? '—'}</td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: d.contact_type === 'CUSTOMER' ? '#059669' : '#dc2626' }}>
                        {formatDecimalString(d.balance_iqd, true)} {t('common.iqdShort')}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(data.debts ?? data.items ?? []).map((d: any) => {
                const cid = d.contact_id ?? d.id;
                return (
                <div key={cid} className="mobile-data-card" onClick={() => onOpenContactCard?.(cid, d.name)}>
                  <div className="mobile-card-top">
                    <strong>{d.name}</strong>
                    <span className={`pill-badge ${d.contact_type === 'CUSTOMER' ? 'pill-teal' : 'pill-gold'}`}>
                      {d.contact_type === 'CUSTOMER' ? t('contacts.debts.customer') : t('contacts.debts.supplier')}
                    </span>
                  </div>
                  <div className="mobile-card-grid">
                    <div><span>{t('contacts.debts.oldestDoc')}</span><strong dir="ltr">{d.oldest_doc_number ?? '—'}</strong></div>
                    <div><span>{t('reports.currentBalance')}</span><strong dir="ltr">{formatDecimalString(d.balance_iqd, true)} {t('common.iqdShort')}</strong></div>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* 8) EXPENSES REPORT */}
      {kind === 'expenses' && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: 18 }}>
            <div className="kpi-card">
              <div className="kpi-icon" style={{ background: '#dc2626' }}><ArrowUpRight size={20} color="#fff" /></div>
              <div className="kpi-body">
                <div className="kpi-label">{t('reports.operatingExpenses')} ({t('common.iqdShort')})</div>
                <div className="kpi-value" dir="ltr" data-testid="exp-report-total-iqd">{formatDecimalString(data.totals.total_iqd, true)} {t('common.iqdShort')}</div>
              </div>
            </div>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(data.by_category ?? []).map((cat: any) => (
              <div key={cat.category_id} className="kpi-card">
                <div className="kpi-icon" style={{ background: '#d97706' }}><BookOpen size={18} color="#fff" /></div>
                <div className="kpi-body">
                  <div className="kpi-label">{cat.category_name} ({cat.count})</div>
                  <div className="kpi-value" dir="ltr">{formatDecimalString(cat.total_iqd, true)} {t('common.iqdShort')}</div>
                </div>
              </div>
            ))}
          </div>

          <ReportChart
            title={t('reports.expensesTitle')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.by_category ?? []).map((c: any) => ({
              label: c.category_name,
              value: Number(c.total_iqd ?? 0),
              color: '#dc2626',
            }))}
          />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('treasury.voucherNumber')}</th>
                    <th>{t('treasury.voucherDate')}</th>
                    <th>{t('accounting.entry.branch')}</th>
                    <th>{t('treasury.expenseCategory')}</th>
                    <th>{t('treasury.cashAccount')}</th>
                    <th>{t('treasury.amount')}</th>
                    <th>{t('treasury.description')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.expenses.length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                  ) : (
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    data.expenses.map((e: any) => (
                      <tr key={e.id} style={{ cursor: e.journal_entry_id ? 'pointer' : 'default' }} onClick={() => e.journal_entry_id && onOpenJournalEntry?.(e.journal_entry_id, e.journal_entry_number)}>
                        <td><span className="pill-doc" dir="ltr">{e.voucher_number}</span></td>
                        <td dir="ltr">{e.voucher_date}</td>
                        <td>{e.branch_name}</td>
                        <td><span className="pill-badge pill-gold">{e.expense_category_name}</span></td>
                        <td>{e.cash_account_name}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#dc2626' }}>{formatDecimalString(e.amount, true)} {currencySymbol(e.currency)}</td>
                        <td>{e.description || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.expenses.length === 0 ? <div className="mobile-empty">{t('reports.emptyPeriod')}</div> : data.expenses.map((e: any) => (
                <div key={e.id} className="mobile-data-card" onClick={() => e.journal_entry_id && onOpenJournalEntry?.(e.journal_entry_id, e.journal_entry_number)}>
                  <div className="mobile-card-top">
                    <span className="pill-doc" dir="ltr">{e.voucher_number}</span>
                    <span className="pill-badge pill-gold">{e.expense_category_name}</span>
                  </div>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{e.description || e.cash_account_name}</div>
                  <div className="mobile-card-grid">
                    <div><span>{t('treasury.voucherDate')}</span><strong dir="ltr">{e.voucher_date}</strong></div>
                    <div><span>{t('treasury.amount')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(e.amount, true)} {currencySymbol(e.currency)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* 9) ITEM MOVEMENT REPORT */}
      {kind === 'item_movement' && data && (() => {
        const byProd: Record<string, { inQty: number; outQty: number }> = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const m of data.movements ?? []) {
          const k = m.product_name || '—';
          if (!byProd[k]) byProd[k] = { inQty: 0, outQty: 0 };
          byProd[k].inQty += Number(m.quantity_in ?? 0);
          byProd[k].outQty += Number(m.quantity_out ?? 0);
        }
        const mvChartItems = Object.entries(byProd).map(([label, v]) => ({
          label,
          value: v.inQty,
          secondaryValue: v.outQty,
          color: '#059669',
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const openMovementDoc = (m: any) => {
          if (!m.target_id || !m.target_type) return;
          if (m.target_type === 'sales_invoice') onOpenSalesInvoice?.(m.target_id, m.document_number);
          else if (m.target_type === 'purchase_invoice') onOpenPurchaseInvoice?.(m.target_id, m.document_number);
          else if (m.target_type === 'journal_entry') onOpenJournalEntry?.(m.target_id, m.document_number);
        };
        return (
        <>
          <div className="sales-pro-kpi-strip" style={{ marginBottom: 16 }}>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><ArrowDownLeft size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.periodIn')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.total_in_qty ?? '0', true)}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><ArrowUpRight size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.periodOut')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.total_out_qty ?? '0', true)}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Package size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.net')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.net_qty ?? '0', true)}</span>
              </div>
            </div>
          </div>

          <ReportChart
            title={t('nav.sub.reports_item_movement')}
            primaryLabel={t('reports.periodIn')}
            secondaryLabel={t('reports.periodOut')}
            items={mvChartItems}
          />

          <div className="ref-card">
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('accounting.entry.date')}</th>
                    <th>{t('reports.col.productName')}</th>
                    <th>{t('inventory.warehouse')}</th>
                    <th>{t('accounting.entry.number')}</th>
                    <th>{t('reports.periodIn')}</th>
                    <th>{t('reports.periodOut')}</th>
                    <th>{t('contacts.statement.runningBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(data.movements ?? []).map((m: any) => (
                    <tr
                      key={m.id}
                      style={{ cursor: m.target_id ? 'pointer' : 'default' }}
                      onClick={() => openMovementDoc(m)}
                    >
                      <td dir="ltr">{m.movement_date}</td>
                      <td style={{ fontWeight: 700 }}>{m.product_name}</td>
                      <td>{m.warehouse_name}</td>
                      <td><span className="pill-doc" dir="ltr">{m.document_number}</span></td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{Number(m.quantity_in) > 0 ? formatDecimalString(m.quantity_in, true) : '—'}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>{Number(m.quantity_out) > 0 ? formatDecimalString(m.quantity_out, true) : '—'}</td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 800 }}>{formatDecimalString(m.running_qty, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {(data.movements ?? []).map((m: any) => (
                <div key={m.id} className="mobile-data-card" onClick={() => openMovementDoc(m)}>
                  <div className="mobile-card-top"><strong>{m.product_name}</strong><span className="pill-doc" dir="ltr">{m.document_number}</span></div>
                  <div className="mobile-card-grid">
                    <div><span>{t('accounting.entry.date')}</span><strong dir="ltr">{m.movement_date}</strong></div>
                    <div><span>{t('contacts.statement.runningBalance')}</span><strong dir="ltr">{formatDecimalString(m.running_qty, true)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
        );
      })()}

      {/* 10) SALES BREAKDOWN (BY PRODUCT / CUSTOMER / REP) */}
      {kind === 'sales_breakdown' && data && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sales-pro-kpi-strip">
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><TrendingUp size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.grossSales')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.total_sales_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Package size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('inventory.totalProducts')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{data.totals?.products_count ?? 0}</span>
              </div>
            </div>
          </div>
          <ReportChart
            title={t('reports.byProduct')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.by_product ?? []).slice(0, 8).map((r: any) => ({
              label: r.name,
              value: Number(r.total_iqd ?? 0),
              color: '#0d9488',
            }))}
          />
          <ReportChart
            title={t('reports.byCustomer')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.by_customer ?? []).slice(0, 8).map((r: any) => ({
              label: r.name,
              value: Number(r.total_iqd ?? 0),
              color: '#2563eb',
            }))}
          />
          <ReportChart
            title={t('reports.byRep')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.by_rep ?? []).slice(0, 8).map((r: any) => ({
              label: r.name,
              value: Number(r.total_iqd ?? 0),
              color: '#c99a3b',
            }))}
          />
          {[
            { title: t('reports.byProduct'), rows: data.by_product ?? [], isProd: true },
            { title: t('reports.byCustomer'), rows: data.by_customer ?? [], isProd: false },
            { title: t('reports.byRep'), rows: data.by_rep ?? [], isProd: false },
          ].map((sec, si) => (
            <div key={si} className="settings-pro-section-card">
              <div className="settings-pro-section-head">
                <h2 className="settings-pro-section-title">{sec.title}</h2>
                <span className="pill-badge pill-slate" dir="ltr">{sec.rows.length}</span>
              </div>
              <div className="table-wrap" style={{ marginTop: 0 }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('accounting.entry.description')}</th>
                      <th>{sec.isProd ? t('reports.col.qtyTotal') : t('reports.invoicesCount')}</th>
                      <th>{t('reports.col.total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {sec.rows.map((r: any, ri: number) => (
                      <tr key={ri}>
                        <td style={{ fontWeight: 700 }}>{r.name}</td>
                        <td dir="ltr" className="num-cell">{sec.isProd ? formatDecimalString(r.qty, true) : r.count}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: '#0d9488' }}>{formatDecimalString(r.total_iqd, true)} {t('common.iqdShort')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 11) PURCHASES BY SUPPLIER */}
      {kind === 'purchases_by_supplier' && data && (
        <>
          <div className="sales-pro-kpi-strip" style={{ marginBottom: 16 }}>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><TrendingUp size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.grossInvoices')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.gross_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><ArrowUpRight size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('sales.remaining')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.remaining_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
          </div>
          <ReportChart
            title={t('nav.sub.reports_purchases_by_supplier')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.suppliers ?? []).slice(0, 8).map((s: any) => ({
              label: s.supplier_name,
              value: Number(s.gross_iqd ?? 0),
              color: '#c99a3b',
            }))}
          />
          <div className="ref-card">
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('reports.col.supplier')}</th>
                    <th>{t('reports.invoicesCount')}</th>
                    <th>{t('reports.grossInvoices')}</th>
                    <th>{t('reports.paid')}</th>
                    <th>{t('sales.remaining')}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(data.suppliers ?? []).map((s: any, i: number) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 700 }}>{s.supplier_name}</td>
                      <td dir="ltr" className="num-cell">{s.count}</td>
                      <td dir="ltr" className="num-cell">{formatDecimalString(s.gross_iqd, true)} {t('common.iqdShort')}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{formatDecimalString(s.paid_iqd, true)} {t('common.iqdShort')}</td>
                      <td dir="ltr" className="num-cell" style={{ color: '#dc2626', fontWeight: 800 }}>{formatDecimalString(s.remaining_iqd, true)} {t('common.iqdShort')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* 12) CASH FLOW REPORT */}
      {kind === 'cash_flow' && data && (
        <>
          <div className="sales-pro-kpi-strip" style={{ marginBottom: 16 }}>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Landmark size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.openingBalance')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.opening_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><ArrowDownLeft size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.periodIn')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.inflows_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><ArrowUpRight size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.periodOut')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.outflows_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><CheckCircle2 size={18} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('reports.closingBalance')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(data.totals?.closing_iqd ?? '0', true)} {t('common.iqdShort')}</span>
              </div>
            </div>
          </div>
          <ReportChart
            title={t('nav.sub.reports_cash_flow')}
            unit={t('common.iqdShort')}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            items={(data.categories ?? []).map((c: any) => ({
              label: c.label,
              value: Number(c.amount_iqd ?? 0),
              color: c.direction === 'IN' ? '#059669' : '#dc2626',
            }))}
          />
          <div className="ref-card">
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>{t('accounting.entry.description')}</th>
                    <th>{t('treasury.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {(data.categories ?? []).map((c: any, idx: number) => (
                    <tr key={idx}>
                      <td style={{ fontWeight: 700 }}>{c.label}</td>
                      <td dir="ltr" className="num-cell" style={{ fontWeight: 800, color: c.direction === 'IN' ? '#059669' : '#dc2626' }}>
                        {c.direction === 'IN' ? '+' : '-'}{formatDecimalString(c.amount_iqd, true)} {t('common.iqdShort')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Account Movements Drill-Down Modal */}
      {(accMovements || accMovLoading) && (
        <div className="modal-backdrop" onClick={() => setAccMovements(null)}>
          <div className="modal-card" style={{ maxWidth: 880 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                {t('reports.accountMovements')}: {accMovements ? `${accMovements.account.code} — ${accMovements.account.name}` : '...'}
              </h3>
              <button type="button" className="btn-icon" onClick={() => setAccMovements(null)}><X size={18} /></button>
            </div>
            {accMovLoading || !accMovements ? (
              <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>{t('common.loading')}</div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 0, maxHeight: '60vh', overflowY: 'auto' }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('accounting.entry.date')}</th>
                      <th>{t('reports.col.entryNumber')}</th>
                      <th>{t('accounting.entry.description')}</th>
                      <th>{t('reports.debitTotal')}</th>
                      <th>{t('reports.creditTotal')}</th>
                      <th>{t('contacts.statement.runningBalance')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accMovements.movements.length === 0 ? (
                      <tr><td colSpan={6} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>{t('reports.emptyPeriod')}</td></tr>
                    ) : (
                      accMovements.movements.map((m) => (
                        <tr key={m.id} style={{ cursor: 'pointer' }} onClick={() => { setAccMovements(null); onOpenJournalEntry?.(m.entry_id, m.entry_number); }}>
                          <td dir="ltr">{m.entry_date}</td>
                          <td><span className="pill-doc" dir="ltr">{m.entry_number}</span></td>
                          <td>{m.description || m.party_name || '—'}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#059669' }}>{Number(m.debit) > 0 ? formatDecimalString(m.debit, true) : '—'}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#dc2626' }}>{Number(m.credit) > 0 ? formatDecimalString(m.credit, true) : '—'}</td>
                          <td dir="ltr" className="num-cell" style={{ fontWeight: 700 }}>{formatDecimalString(m.running_balance, true)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
