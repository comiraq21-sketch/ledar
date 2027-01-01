import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Landmark,
  Layers,
  LayoutDashboard,
  Menu,
  Package,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { apiRequest } from '../api/client';
import { syncCompanyPrintCache, type CompanyPrintProfile } from '../utils/printRenderer';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';
import { InstallAppButton } from './InstallAppButton';
import { TopbarControls } from './TopbarControls';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import { DashboardView } from '../views/DashboardView';
import { UnderDevelopmentView } from '../views/UnderDevelopmentView';
import { BranchesSettingsView } from '../views/settings/BranchesSettingsView';
import { LanguagesCurrenciesView } from '../views/settings/LanguagesCurrenciesView';
import { RolesPermissionsView } from '../views/settings/RolesPermissionsView';
import { UsersSettingsView } from '../views/settings/UsersSettingsView';
import { ChartOfAccountsView } from '../views/accounting/ChartOfAccountsView';
import { DailyJournalView } from '../views/accounting/DailyJournalView';
import { JournalEntriesListView } from '../views/accounting/JournalEntriesListView';
import { JournalEntryDetailView } from '../views/accounting/JournalEntryDetailView';
import { NewJournalEntryView } from '../views/accounting/NewJournalEntryView';
import { ProductsMainView } from '../views/inventory/ProductsMainView';
import { TransferStockView } from '../views/inventory/TransferStockView';
import { StocktakeView } from '../views/inventory/StocktakeView';
import { MovementsView } from '../views/inventory/MovementsView';
import {
  CategoriesSubView,
  LowStockAlertsSubView,
  WarehousesSubView,
} from '../views/inventory/WarehousesCategoriesAlertsViews';
import { SalesInvoicesListView } from '../views/sales/SalesInvoicesListView';
import { NewSalesInvoiceView } from '../views/sales/NewSalesInvoiceView';
import { SalesInvoiceDetailView } from '../views/sales/SalesInvoiceDetailView';
import { PurchaseInvoicesListView } from '../views/purchases/PurchaseInvoicesListView';
import { NewPurchaseInvoiceView } from '../views/purchases/NewPurchaseInvoiceView';
import { PurchaseInvoiceDetailView } from '../views/purchases/PurchaseInvoiceDetailView';
import { PurchaseReturnsView, SupplierPaymentsView } from '../views/purchases/PurchasesSubViews';
import { ContactsListView } from '../views/contacts/ContactsListView';
import { ContactsImportView } from '../views/contacts/ContactsImportView';
import { DiscountVouchersView } from '../views/contacts/DiscountVouchersView';
import { ContactCardView } from '../views/contacts/ContactCardView';
import { AccountStatementView } from '../views/contacts/AccountStatementView';
import { DebtsOverviewView } from '../views/contacts/DebtsOverviewView';
import { CashBanksView } from '../views/treasury/CashBanksView';
import { CurrencyExchangeView } from '../views/treasury/CurrencyExchangeView';
import { TreasuryVouchersView } from '../views/treasury/TreasuryVouchersView';
import { ReportsView } from '../views/reports/ReportsView';
import { AIAssistantView } from '../views/ai/AIAssistantView';
import { AISettingsView } from '../views/ai/AISettingsView';
import {
  AuditLogEnhancedView,
  BackupSecurityView,
  CompanyProfilePrintView,
  SubscriptionView,
} from '../views/settings/SettingsPhase09Views';
import { PrintStudioView } from '../views/settings/PrintStudioView';
import { NotificationCenterView } from '../views/settings/NotificationCenterView';
import { PosCashierView } from '../views/sales/PosCashierView';
import {
  CustomerReceiptsView,
  QuotationsView,
  SalesReturnsView,
} from '../views/sales/SalesSubViews';

export type ModuleKey =
  | 'dashboard'
  | 'sales'
  | 'purchases'
  | 'inventory'
  | 'contacts'
  | 'cash_banks'
  | 'accounts'
  | 'reports'
  | 'ai'
  | 'settings';

interface SubNavItem {
  id: string;
  labelKey: string;
  permission?: string;
}

interface NavSection {
  key: ModuleKey;
  permission: string;
  icon: React.ReactNode;
  iconBg: string;
  children?: SubNavItem[];
}

interface OpenTab {
  id: string;
  parentModule: ModuleKey;
  labelKey?: string;
  customLabel?: string;
}

const NAV_SECTIONS: NavSection[] = [
  { key: 'dashboard', permission: 'module.dashboard', icon: <LayoutDashboard size={15} />, iconBg: '#0d9488' },
  {
    key: 'sales',
    permission: 'module.sales',
    icon: <ShoppingCart size={15} />,
    iconBg: '#2563eb',
    children: [
      { id: 'sales.invoices', labelKey: 'nav.sub.sales_invoices' },
      { id: 'sales.new_invoice', labelKey: 'nav.sub.sales_new_invoice', permission: 'sales.manage' },
      { id: 'sales.pos', labelKey: 'nav.sub.sales_pos', permission: 'sales.pos' },
      { id: 'sales.returns', labelKey: 'nav.sub.sales_returns', permission: 'sales.view' },
      { id: 'sales.quotes', labelKey: 'nav.sub.sales_quotes', permission: 'sales.view' },
      { id: 'sales.receipts', labelKey: 'nav.sub.sales_receipts', permission: 'sales.view' },
      { id: 'sales.discount_vouchers', labelKey: 'nav.sub.sales_discount_vouchers', permission: 'sales.discount_voucher_view' },
      { id: 'sales.reports', labelKey: 'nav.sub.sales_reports', permission: 'sales.view' },
    ],
  },
  {
    key: 'purchases',
    permission: 'module.purchases',
    icon: <ShoppingBag size={15} />,
    iconBg: '#d97706',
    children: [
      { id: 'purchases.invoices', labelKey: 'nav.sub.purchases_invoices', permission: 'purchases.view' },
      { id: 'purchases.new_invoice', labelKey: 'nav.sub.purchases_new_invoice', permission: 'purchases.manage' },
      { id: 'purchases.returns', labelKey: 'nav.sub.purchases_returns', permission: 'purchases.view' },
      { id: 'purchases.payments', labelKey: 'nav.sub.purchases_payments', permission: 'purchases.view' },
      { id: 'purchases.discount_vouchers', labelKey: 'nav.sub.purchases_discount_vouchers', permission: 'purchases.discount_voucher_view' },
      { id: 'purchases.reports', labelKey: 'nav.sub.purchases_reports', permission: 'purchases.view' },
    ],
  },
  {
    key: 'inventory',
    permission: 'module.inventory',
    icon: <Package size={15} />,
    iconBg: '#7c3aed',
    children: [
      { id: 'inventory.products', labelKey: 'inventory.subnav.products' },
      { id: 'inventory.warehouses', labelKey: 'inventory.subnav.warehouses' },
      { id: 'inventory.transfer', labelKey: 'inventory.subnav.transfer', permission: 'inventory.manage' },
      { id: 'inventory.stocktake', labelKey: 'inventory.subnav.stocktake' },
      { id: 'inventory.movements', labelKey: 'inventory.subnav.movements' },
      { id: 'inventory.categories', labelKey: 'inventory.subnav.categories' },
      { id: 'inventory.alerts', labelKey: 'inventory.subnav.alerts' },
    ],
  },
  {
    key: 'contacts',
    permission: 'module.contacts',
    icon: <Users size={15} />,
    iconBg: '#0891b2',
    children: [
      { id: 'contacts.customers', labelKey: 'nav.sub.contacts_customers' },
      { id: 'contacts.suppliers', labelKey: 'nav.sub.contacts_suppliers' },
      { id: 'contacts.import_customers', labelKey: 'nav.sub.contacts_import_customers', permission: 'contacts.import' },
      { id: 'contacts.import_suppliers', labelKey: 'nav.sub.contacts_import_suppliers', permission: 'contacts.import' },
      { id: 'contacts.statements', labelKey: 'nav.sub.contacts_statements' },
      { id: 'contacts.debts', labelKey: 'nav.sub.contacts_debts' },
    ],
  },
  {
    key: 'cash_banks',
    permission: 'module.cash_banks',
    icon: <Landmark size={15} />,
    iconBg: '#059669',
    children: [
      { id: 'cash_banks.safes', labelKey: 'nav.sub.cash_safes' },
      { id: 'cash_banks.banks', labelKey: 'nav.sub.cash_banks' },
      { id: 'cash_banks.receipt_vouchers', labelKey: 'nav.sub.cash_receipt_vouchers' },
      { id: 'cash_banks.payment_vouchers', labelKey: 'nav.sub.cash_payment_vouchers' },
      { id: 'cash_banks.fx', labelKey: 'nav.sub.cash_fx' },
      { id: 'cash_banks.transfers', labelKey: 'nav.sub.cash_transfers' },
      { id: 'cash_banks.expenses', labelKey: 'nav.sub.cash_expenses' },
    ],
  },
  {
    key: 'accounts',
    permission: 'module.accounts',
    icon: <BookOpen size={15} />,
    iconBg: '#0f766e',
    children: [
      { id: 'accounts.chart', labelKey: 'accounting.subnav.chart' },
      { id: 'accounts.entries', labelKey: 'accounting.subnav.entries' },
      { id: 'accounts.new_entry', labelKey: 'accounting.subnav.newEntry', permission: 'accounting.manage' },
      { id: 'accounts.daily_journal', labelKey: 'accounting.subnav.dailyJournal' },
    ],
  },
  {
    key: 'reports',
    permission: 'module.reports',
    icon: <BarChart3 size={15} />,
    iconBg: '#c99a3b',
    children: [
      { id: 'reports.trial_balance', labelKey: 'nav.sub.reports_trial_balance', permission: 'reports.view' },
      { id: 'reports.pnl', labelKey: 'nav.sub.reports_pnl', permission: 'reports.view' },
      { id: 'reports.balance_sheet', labelKey: 'nav.sub.reports_balance_sheet', permission: 'reports.view' },
      { id: 'reports.sales', labelKey: 'nav.sub.reports_sales', permission: 'reports.view' },
      { id: 'reports.purchases', labelKey: 'nav.sub.reports_purchases', permission: 'reports.view' },
      { id: 'reports.inventory', labelKey: 'nav.sub.reports_inventory', permission: 'reports.view' },
      { id: 'reports.cash_banks', labelKey: 'nav.sub.reports_cash_banks', permission: 'reports.view' },
      { id: 'reports.debts', labelKey: 'nav.sub.reports_debts', permission: 'reports.view' },
      { id: 'reports.expenses', labelKey: 'nav.sub.reports_expenses', permission: 'reports.view' },
      { id: 'reports.item_movement', labelKey: 'nav.sub.reports_item_movement', permission: 'reports.view' },
      { id: 'reports.sales_breakdown', labelKey: 'nav.sub.reports_sales_breakdown', permission: 'reports.view' },
      { id: 'reports.purchases_by_supplier', labelKey: 'nav.sub.reports_purchases_by_supplier', permission: 'reports.view' },
      { id: 'reports.cash_flow', labelKey: 'nav.sub.reports_cash_flow', permission: 'reports.view' },
    ],
  },
  {
    key: 'ai',
    permission: 'module.ai',
    icon: <Sparkles size={15} />,
    iconBg: '#7c3aed',
    children: [
      { id: 'ai.overview', labelKey: 'nav.sub.ai_overview', permission: 'ai.view' },
      { id: 'ai.assistant', labelKey: 'nav.sub.ai_assistant', permission: 'ai.view' },
      { id: 'ai.ocr', labelKey: 'nav.sub.ai_ocr', permission: 'ai.view' },
      { id: 'ai.alerts', labelKey: 'nav.sub.ai_alerts', permission: 'ai.view' },
      { id: 'ai.purchase_suggestions', labelKey: 'nav.sub.ai_purchase_suggestions', permission: 'ai.view' },
      { id: 'ai.anomalies', labelKey: 'nav.sub.ai_anomalies', permission: 'ai.view' },
      { id: 'ai.insights', labelKey: 'nav.sub.ai_insights', permission: 'ai.view' },
    ],
  },
  {
    key: 'settings',
    permission: 'module.settings',
    icon: <Settings size={15} />,
    iconBg: '#475569',
    children: [
      { id: 'settings.company', labelKey: 'nav.sub.settings_company' },
      { id: 'settings.branches', labelKey: 'nav.sub.settings_branches', permission: 'branch.view' },
      { id: 'settings.users', labelKey: 'nav.sub.settings_users', permission: 'user.view' },
      { id: 'settings.roles', labelKey: 'nav.sub.settings_roles', permission: 'user.view' },
      { id: 'settings.languages_currencies', labelKey: 'nav.sub.settings_languages_currencies' },
      { id: 'settings.invoices_print', labelKey: 'nav.sub.settings_invoices_print' },
      { id: 'settings.notifications', labelKey: 'nav.sub.settings_notifications' },
      { id: 'settings.ai', labelKey: 'nav.sub.settings_ai' },
      { id: 'settings.subscription', labelKey: 'nav.sub.settings_subscription', permission: 'subscription.view' },
      { id: 'settings.backup_security', labelKey: 'nav.sub.settings_backup_security', permission: 'backup.view' },
      { id: 'settings.audit', labelKey: 'nav.sub.settings_audit', permission: 'audit.view' },
    ],
  },
];

function formatMobileBranchLabel(name?: string | null): string {
  const raw = (name ?? '').trim();
  if (!raw) return '';
  const stripped = raw.replace(/^TEST\s*[-–—]\s*/i, '').trim();
  return stripped || raw;
}

function getInitials(name: string): string {
  const clean = name.replace(/^TEST\s*-\s*/i, '').trim();
  if (!clean) return 'L';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const AppShell: React.FC = () => {
  const { t, dir } = useI18n();
  const { session, hasPermission, switchBranch, selectCompany } = useAuth();

  const [isMobile, setIsMobile] = useState<boolean>(() => window.innerWidth < 768);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(
    () => localStorage.getItem('ledar_sidebar_collapsed') === 'true'
  );

  const toggleSidebar = useCallback(() => {
    if (isMobile) {
      setMobileMenuOpen((prev) => !prev);
    } else {
      setDesktopCollapsed((prev) => {
        const next = !prev;
        localStorage.setItem('ledar_sidebar_collapsed', String(next));
        return next;
      });
    }
  }, [isMobile]);

  // Expanded sidebar submenus
  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>({});

  // Sync live company logo & print settings cache whenever active company changes
  useEffect(() => {
    const cid = session?.active_company?.id;
    if (!cid) return;
    let alive = true;
    apiRequest<CompanyPrintProfile>('/api/v1/tenants/company/')
      .then((res) => {
        if (alive && res) syncCompanyPrintCache(res);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      alive = false;
    };
  }, [session?.active_company?.id]);

  // Independent internal tabs (each sub-item opens its own tab, max 15 open tabs!)
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([
    { id: 'dashboard', parentModule: 'dashboard', labelKey: 'nav.dashboard' },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('dashboard');
  const [dirtyTabs, setDirtyTabs] = useState<Record<string, boolean>>({});
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [tabsMenuOpen, setTabsMenuOpen] = useState(false);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const tabsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('.tab-item.active');
    if (activeEl) {
      activeEl.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeTabId, openTabs.length]);

  useEffect(() => {
    if (!tabsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tabsMenuRef.current && !tabsMenuRef.current.contains(e.target as Node)) {
        setTabsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [tabsMenuOpen]);

  const scrollTabs = useCallback(
    (direction: 'prev' | 'next') => {
      const el = tabsScrollRef.current;
      if (!el) return;
      const step = 240;
      const signed =
        dir === 'rtl'
          ? direction === 'next'
            ? -step
            : step
          : direction === 'next'
          ? step
          : -step;
      el.scrollBy({ left: signed, behavior: 'smooth' });
    },
    [dir]
  );

  const closeOtherTabs = useCallback(() => {
    setDirtyTabs((prev) => {
      const next: Record<string, boolean> = {};
      if (prev[activeTabId]) next[activeTabId] = true;
      return next;
    });
    setOpenTabs((prev) => prev.filter((item) => item.id === 'dashboard' || item.id === activeTabId));
    setTabsMenuOpen(false);
  }, [activeTabId]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const visibleSections = useMemo(
    () =>
      NAV_SECTIONS.filter((sec) => hasPermission(sec.permission)).map((sec) => ({
        ...sec,
        children: sec.children?.filter((ch) => !ch.permission || hasPermission(ch.permission)),
      })),
    [hasPermission]
  );

  const canonicalizeTabId = useCallback((rawId: string): string => {
    if (rawId.startsWith('sales_invoice:')) return `invoice:${rawId.slice('sales_invoice:'.length)}`;
    if (rawId.startsWith('purchase_invoice:')) return `pinvoice:${rawId.slice('purchase_invoice:'.length)}`;
    if (rawId === 'sales.reports') return 'reports.sales';
    if (rawId === 'purchases.reports') return 'reports.purchases';
    if (rawId === 'contacts.debts') return 'reports.debts';
    return rawId;
  }, []);

  const openTab = useCallback((tab: OpenTab) => {
    const canonId = canonicalizeTabId(tab.id);
    const normalizedTab: OpenTab = { ...tab, id: canonId };
    setOpenTabs((prev) => {
      if (prev.some((item) => item.id === canonId)) return prev;
      const MAX_TABS = 10;
      if (prev.length < MAX_TABS) return [...prev, normalizedTab];
      // Evict oldest non-dashboard non-active non-dirty tab to prevent accumulation
      const evictIdx = prev.findIndex(
        (item) => item.id !== 'dashboard' && item.id !== activeTabId && !dirtyTabs[item.id]
      );
      if (evictIdx >= 0) {
        const trimmed = [...prev.slice(0, evictIdx), ...prev.slice(evictIdx + 1)];
        return [...trimmed, normalizedTab];
      }
      return [...prev, normalizedTab];
    });
    setActiveTabId(canonId);
    setMobileMenuOpen(false);
    try {
      if (canonId === 'sales.new_invoice' && sessionStorage.getItem('ledar_resume_sales_draft') !== '1') {
        window.dispatchEvent(new CustomEvent('ledar:blank-sales-invoice'));
      } else if (canonId === 'purchases.new_invoice' && sessionStorage.getItem('ledar_resume_purchase_draft') !== '1') {
        window.dispatchEvent(new CustomEvent('ledar:blank-purchase-invoice'));
      }
    } catch {
      // ignore
    }
  }, [activeTabId, canonicalizeTabId, dirtyTabs]);

  const openEntryDetailTab = useCallback(
    (entryId: string, label?: string) => {
      openTab({
        id: `entry:${entryId}`,
        parentModule: 'accounts',
        customLabel: label || t('accounting.entry.title'),
      });
    },
    [openTab, t]
  );

  const performCloseTab = useCallback(
    (tabId: string) => {
      setDirtyTabs((prev) => {
        const next = { ...prev };
        delete next[tabId];
        return next;
      });
      setOpenTabs((prev) => {
        const next = prev.filter((item) => item.id !== tabId);
        if (next.length === 0) {
          setActiveTabId('dashboard');
          return [{ id: 'dashboard', parentModule: 'dashboard', labelKey: 'nav.dashboard' }];
        }
        if (activeTabId === tabId) {
          const closedIdx = prev.findIndex((item) => item.id === tabId);
          const fallback = next[Math.max(0, closedIdx - 1)] ?? next[0];
          setActiveTabId(fallback.id);
        }
        return next;
      });
    },
    [activeTabId]
  );

  const requestCloseTab = useCallback(
    (tabId: string) => {
      if (dirtyTabs[tabId]) {
        setPendingCloseTabId(tabId);
        return;
      }
      performCloseTab(tabId);
    },
    [dirtyTabs, performCloseTab]
  );

  const setTabDirty = useCallback((tabId: string, dirty: boolean) => {
    setDirtyTabs((prev) => {
      if (Boolean(prev[tabId]) === dirty) return prev;
      return { ...prev, [tabId]: dirty };
    });
  }, []);

  const getTabLabel = useCallback(
    (tab: OpenTab) => (tab.labelKey ? t(tab.labelKey) : tab.customLabel ?? tab.id),
    [t]
  );

  const activeTabObj = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? openTabs[0],
    [openTabs, activeTabId]
  );

  const pendingCloseTabObj = useMemo(
    () => (pendingCloseTabId ? openTabs.find((tab) => tab.id === pendingCloseTabId) ?? null : null),
    [openTabs, pendingCloseTabId]
  );

  const availableBranches = session?.available_branches ?? [];
  const availableCompanies = session?.available_companies ?? [];
  const canSwitchBranch = availableBranches.length > 1 && session?.branch_scope !== 'SINGLE_BRANCH';
  const canViewAllBranches = Boolean(session?.can_view_all_branches ?? canSwitchBranch);
  const branchViewMode = session?.branch_view_mode ?? 'SINGLE';
  const branchContextKey = `${session?.active_company?.id ?? ''}:${branchViewMode}:${session?.active_branch?.id ?? ''}`;
  const canSwitchCompany = availableCompanies.length > 1;
  const userName = session?.user?.full_name ?? '';
  const initials = getInitials(userName);

  const renderTabContent = (tab: OpenTab) => {
    const id = tab.id;

    if (id === 'dashboard') {
      return (
        <DashboardView
          onOpenAccounts={() =>
            openTab({
              id: 'accounts.daily_journal',
              parentModule: 'accounts',
              labelKey: 'accounting.subnav.dailyJournal',
            })
          }
          onNavigateTab={(targetId, parentModule, labelKey, customLabel) =>
            openTab({
              id: targetId,
              parentModule: parentModule as ModuleKey,
              labelKey,
              customLabel,
            })
          }
        />
      );
    }

    // Accounting views
    if (id === 'accounts.chart') {
      return (
        <ChartOfAccountsView
          onOpenDailyJournal={() =>
            openTab({
              id: 'accounts.daily_journal',
              parentModule: 'accounts',
              labelKey: 'accounting.subnav.dailyJournal',
            })
          }
        />
      );
    }
    if (id === 'accounts.daily_journal') {
      return (
        <DailyJournalView
          onOpenEntry={(entryId) => openEntryDetailTab(entryId)}
          onNewEntry={() =>
            openTab({
              id: 'accounts.new_entry',
              parentModule: 'accounts',
              labelKey: 'accounting.subnav.newEntry',
            })
          }
        />
      );
    }
    if (id === 'accounts.entries') {
      return (
        <JournalEntriesListView
          onOpenEntry={(entryId) => openEntryDetailTab(entryId)}
          onNewEntry={() =>
            openTab({
              id: 'accounts.new_entry',
              parentModule: 'accounts',
              labelKey: 'accounting.subnav.newEntry',
            })
          }
        />
      );
    }
    if (id === 'accounts.new_entry') {
      return (
        <NewJournalEntryView
          onCreated={(entry) => {
            setTabDirty(id, false);
            openEntryDetailTab(entry.id, entry.entry_number);
          }}
          onDirtyChange={(dirty) => setTabDirty(id, dirty)}
        />
      );
    }
    if (id.startsWith('entry:')) {
      const entryId = id.slice('entry:'.length);
      return (
        <JournalEntryDetailView
          entryId={entryId}
          onBack={() => performCloseTab(id)}
          onOpenEntry={(otherId) => openEntryDetailTab(otherId)}
        />
      );
    }

    // Inventory views
    if (id === 'inventory.products') {
      return (
        <ProductsMainView
          onGoTransfer={() =>
            openTab({
              id: 'inventory.transfer',
              parentModule: 'inventory',
              labelKey: 'inventory.subnav.transfer',
            })
          }
          onGoAlerts={() =>
            openTab({
              id: 'inventory.alerts',
              parentModule: 'inventory',
              labelKey: 'inventory.subnav.alerts',
            })
          }
        />
      );
    }
    if (id === 'inventory.warehouses') return <WarehousesSubView />;
    if (id === 'inventory.transfer') return <TransferStockView />;
    if (id === 'inventory.stocktake') return <StocktakeView />;
    if (id === 'inventory.movements') {
      return <MovementsView onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'inventory.categories') return <CategoriesSubView />;
    if (id === 'inventory.alerts') return <LowStockAlertsSubView />;

    // Sales views
    if (id === 'sales.invoices') {
      return (
        <SalesInvoicesListView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `invoice:${invId}`, parentModule: 'sales', customLabel: invNum })
          }
          onNewInvoice={() =>
            openTab({ id: 'sales.new_invoice', parentModule: 'sales', labelKey: 'nav.sub.sales_new_invoice' })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
          onGoReturns={() =>
            openTab({ id: 'sales.returns', parentModule: 'sales', labelKey: 'nav.sub.sales_returns' })
          }
        />
      );
    }
    if (id === 'sales.new_invoice') {
      return (
        <NewSalesInvoiceView
          onCreated={(inv) => {
            setTabDirty(id, false);
            openTab({ id: `invoice:${inv.id}`, parentModule: 'sales', customLabel: inv.invoice_number });
          }}
          onCancel={() => requestCloseTab(id)}
          onDirtyChange={(d) => setTabDirty(id, d)}
        />
      );
    }
    if (id === 'sales.pos') return <PosCashierView />;
    if (id === 'sales.returns') {
      return (
        <SalesReturnsView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `invoice:${invId}`, parentModule: 'sales', customLabel: invNum })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id === 'sales.quotes') {
      return (
        <QuotationsView
          onConverted={(inv) =>
            openTab({ id: `invoice:${inv.id}`, parentModule: 'sales', customLabel: inv.invoice_number })
          }
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `invoice:${invId}`, parentModule: 'sales', customLabel: invNum })
          }
        />
      );
    }
    if (id === 'sales.receipts') {
      return (
        <CustomerReceiptsView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `invoice:${invId}`, parentModule: 'sales', customLabel: invNum })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id.startsWith('invoice:') || id.startsWith('sales_invoice:')) {
      const invId = id.startsWith('sales_invoice:') ? id.slice('sales_invoice:'.length) : id.slice('invoice:'.length);
      return (
        <SalesInvoiceDetailView
          invoiceId={invId}
          onBack={() => performCloseTab(id)}
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }

    // Purchases views
    if (id === 'purchases.invoices') {
      return (
        <PurchaseInvoicesListView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `pinvoice:${invId}`, parentModule: 'purchases', customLabel: invNum })
          }
          onNewInvoice={() =>
            openTab({ id: 'purchases.new_invoice', parentModule: 'purchases', labelKey: 'nav.sub.purchases_new_invoice' })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
          onGoReturns={() =>
            openTab({ id: 'purchases.returns', parentModule: 'purchases', labelKey: 'nav.sub.purchases_returns' })
          }
        />
      );
    }
    if (id === 'purchases.new_invoice') {
      return (
        <NewPurchaseInvoiceView
          onCreated={(inv) => {
            setTabDirty(id, false);
            openTab({ id: `pinvoice:${inv.id}`, parentModule: 'purchases', customLabel: inv.invoice_number });
          }}
          onCancel={() => requestCloseTab(id)}
          onDirtyChange={(d) => setTabDirty(id, d)}
        />
      );
    }
    if (id === 'purchases.returns') {
      return (
        <PurchaseReturnsView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `pinvoice:${invId}`, parentModule: 'purchases', customLabel: invNum })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id === 'purchases.payments') {
      return (
        <SupplierPaymentsView
          onOpenInvoice={(invId, invNum) =>
            openTab({ id: `pinvoice:${invId}`, parentModule: 'purchases', customLabel: invNum })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id.startsWith('pinvoice:') || id.startsWith('purchase_invoice:')) {
      const invId = id.startsWith('purchase_invoice:') ? id.slice('purchase_invoice:'.length) : id.slice('pinvoice:'.length);
      return (
        <PurchaseInvoiceDetailView
          invoiceId={invId}
          onBack={() => performCloseTab(id)}
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }

    // Contacts views (Phase 06)
    const openContactDocument = (linkType: 'invoice' | 'pinvoice' | 'entry', docId: string, docNum: string) => {
      if (linkType === 'invoice') {
        openTab({ id: `invoice:${docId}`, parentModule: 'sales', customLabel: docNum });
      } else if (linkType === 'pinvoice') {
        openTab({ id: `pinvoice:${docId}`, parentModule: 'purchases', customLabel: docNum });
      } else {
        openEntryDetailTab(docId, docNum);
      }
    };
    if (id === 'contacts.customers') {
      return (
        <ContactsListView
          contactType="CUSTOMER"
          onOpenCard={(cid, cname) =>
            openTab({ id: `contact:${cid}`, parentModule: 'contacts', customLabel: cname })
          }
          onOpenStatement={(cid, cname) =>
            openTab({ id: `statement:${cid}`, parentModule: 'contacts', customLabel: `${t('contacts.viewStatement')} — ${cname}` })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id === 'contacts.suppliers') {
      return (
        <ContactsListView
          contactType="SUPPLIER"
          onOpenCard={(cid, cname) =>
            openTab({ id: `contact:${cid}`, parentModule: 'contacts', customLabel: cname })
          }
          onOpenStatement={(cid, cname) =>
            openTab({ id: `statement:${cid}`, parentModule: 'contacts', customLabel: `${t('contacts.viewStatement')} — ${cname}` })
          }
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id.startsWith('contact:')) {
      const cid = id.slice('contact:'.length);
      return (
        <ContactCardView
          contactId={cid}
          onBack={() => performCloseTab(id)}
          onOpenStatement={(cId, cname) =>
            openTab({ id: `statement:${cId}`, parentModule: 'contacts', customLabel: `${t('contacts.viewStatement')} — ${cname}` })
          }
          onOpenDocument={openContactDocument}
        />
      );
    }
    if (id === 'contacts.statements') {
      return <AccountStatementView onOpenDocument={openContactDocument} />;
    }
    if (id.startsWith('statement:')) {
      const cid = id.slice('statement:'.length);
      return <AccountStatementView initialContactId={cid} onOpenDocument={openContactDocument} />;
    }
    if (id === 'sales.discount_vouchers') {
      return (
        <DiscountVouchersView
          key="sales-discount-vouchers"
          domain="SALES"
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
          onOpenInvoice={(invId, label) => openTab({ id: `invoice:${invId}`, parentModule: 'sales', customLabel: label ?? t('sales.invoiceDetail') })}
        />
      );
    }
    if (id === 'purchases.discount_vouchers') {
      return (
        <DiscountVouchersView
          key="purchases-discount-vouchers"
          domain="PURCHASES"
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
          onOpenInvoice={(pinvId, label) => openTab({ id: `pinvoice:${pinvId}`, parentModule: 'purchases', customLabel: label ?? t('purchases.invoiceDetail') })}
        />
      );
    }
    if (id === 'contacts.import_customers') {
      return (
        <ContactsImportView
          key="import-customers"
          contactType="CUSTOMER"
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id === 'contacts.import_suppliers') {
      return (
        <ContactsImportView
          key="import-suppliers"
          contactType="SUPPLIER"
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
        />
      );
    }
    if (id === 'contacts.debts') {
      return (
        <DebtsOverviewView
          onOpenStatement={(cid, cname) =>
            openTab({ id: `statement:${cid}`, parentModule: 'contacts', customLabel: `${t('contacts.viewStatement')} — ${cname}` })
          }
          onOpenDocument={openContactDocument}
        />
      );
    }

    // Cash & Banks views (Phase 07)
    if (id === 'cash_banks.safes') {
      return <CashBanksView key="safes" kind="CASHBOX" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.banks') {
      return <CashBanksView key="banks" kind="BANK" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.receipt_vouchers') {
      return <TreasuryVouchersView key="receipt" mode="RECEIPT" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.payment_vouchers') {
      return <TreasuryVouchersView key="payment" mode="PAYMENT" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.fx') {
      return <CurrencyExchangeView key="fx" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.transfers') {
      return <CashBanksView key="transfers" kind="CASHBOX" initialAction="TRANSFER" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }
    if (id === 'cash_banks.expenses') {
      return <TreasuryVouchersView key="expense" mode="EXPENSE" onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)} />;
    }

    // Reports views (Phase 08 + 4 Extra Reports)
    const reportMap: Record<
      string,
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
      | 'cash_flow'
    > = {
      'reports.trial_balance': 'trial_balance',
      'reports.pnl': 'pnl',
      'reports.balance_sheet': 'balance_sheet',
      'reports.sales': 'sales',
      'sales.reports': 'sales',
      'reports.purchases': 'purchases',
      'purchases.reports': 'purchases',
      'reports.inventory': 'inventory',
      'reports.cash_banks': 'cash_banks',
      'reports.debts': 'debts',
      'reports.expenses': 'expenses',
      'reports.item_movement': 'item_movement',
      'reports.sales_breakdown': 'sales_breakdown',
      'reports.purchases_by_supplier': 'purchases_by_supplier',
      'reports.cash_flow': 'cash_flow',
    };
    if (reportMap[id]) {
      return (
        <ReportsView
          key={id}
          kind={reportMap[id]}
          onOpenJournalEntry={(jeId, label) => openEntryDetailTab(jeId, label)}
          onOpenSalesInvoice={(invId, label) => openTab({ id: `sales_invoice:${invId}`, parentModule: 'sales', customLabel: label ?? t('sales.invoiceDetail') })}
          onOpenPurchaseInvoice={(pinvId, label) => openTab({ id: `purchase_invoice:${pinvId}`, parentModule: 'purchases', customLabel: label ?? t('purchases.invoiceDetail') })}
          onOpenContactCard={(cid, cname) => openTab({ id: `contact:${cid}`, parentModule: 'contacts', customLabel: cname })}
        />
      );
    }

    // AI Assistant views (Phase 10 — PRO/Enterprise only)
    const aiMap: Record<string, 'overview' | 'assistant' | 'ocr' | 'alerts' | 'purchase_suggestions' | 'anomalies' | 'insights'> = {
      'ai.overview': 'overview',
      'ai.assistant': 'assistant',
      'ai.ocr': 'ocr',
      'ai.alerts': 'alerts',
      'ai.purchase_suggestions': 'purchase_suggestions',
      'ai.anomalies': 'anomalies',
      'ai.insights': 'insights',
    };
    if (aiMap[id]) {
      return (
        <AIAssistantView
          key={id}
          mode={aiMap[id]}
          onNavigateTab={(targetId, customLbl) => {
            const parentMod = (targetId.split('.')[0] as ModuleKey) || 'reports';
            openTab({
              id: targetId,
              parentModule: targetId.startsWith('contact:') ? 'contacts' : targetId.startsWith('entry:') ? 'accounts' : parentMod,
              customLabel: customLbl,
            });
          }}
        />
      );
    }

    // Settings views — every sidebar item opens its own standalone screen (no combined subtabs)
    if (id === 'settings.company') {
      return <CompanyProfilePrintView key="profile" mode="profile" />;
    }
    if (id === 'settings.invoices_print') {
      return <PrintStudioView key="print-studio" />;
    }
    if (id === 'settings.notifications') {
      return (
        <NotificationCenterView
          key="notifications-center"
          onNavigateTab={(targetId, customLbl) => {
            openTab({
              id: targetId,
              parentModule: (targetId.split('.')[0] || 'dashboard') as ModuleKey,
              labelKey: customLbl ? '' : targetId,
              customLabel: customLbl,
            });
          }}
        />
      );
    }
    if (id === 'settings.languages_currencies') {
      return <LanguagesCurrenciesView key="lang-curr" />;
    }
    if (id === 'settings.branches') {
      return <BranchesSettingsView key="branches" />;
    }
    if (id === 'settings.users') {
      return <UsersSettingsView key="users" />;
    }
    if (id === 'settings.roles') {
      return <RolesPermissionsView key="roles" />;
    }
    if (id === 'settings.ai') {
      return (
        <AISettingsView
          key="settings-ai"
          onNavigateTab={(targetId, customLbl) => {
            openTab({
              id: targetId,
              parentModule: (targetId.split('.')[0] || 'dashboard') as ModuleKey,
              labelKey: customLbl ? '' : targetId,
              customLabel: customLbl,
            });
          }}
        />
      );
    }
    if (id === 'settings.subscription') {
      return <SubscriptionView key="subscription" />;
    }
    if (id === 'settings.backup_security') {
      return <BackupSecurityView key="backup" />;
    }
    if (id === 'settings.audit') {
      return <AuditLogEnhancedView key="audit" />;
    }

    // All unimplemented sub-items open clean Under Development page
    return <UnderDevelopmentView sectionKey={id} customLabel={getTabLabel(tab)} />;
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? 'mobile-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      <aside
        className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''} ${desktopCollapsed ? 'desktop-collapsed' : ''}`}
        aria-label={t('nav.menu')}
        data-testid="app-sidebar"
      >
        <div className="sidebar-brand">
          <BrandLogo variant={desktopCollapsed && !isMobile ? 'icon' : 'dark'} />
          {isMobile && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: '#ffffff' }}
              onClick={() => setMobileMenuOpen(false)}
              aria-label={t('nav.closeMenu')}
            >
              <X size={18} />
            </button>
          )}
        </div>

        <div className="sidebar-company-card">
          <span className="sidebar-company-icon">
            <Building2 size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: '#ffffff',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {session?.active_company?.name}
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: '#cbd5e1',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {branchViewMode === 'ALL' ? t('reports.allBranches') : session?.active_branch?.name}
            </div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {visibleSections.map((sec) => {
            const hasChildren = Boolean(sec.children && sec.children.length > 0);
            const isParentActive = activeTabObj?.parentModule === sec.key;
            const isExpanded = Boolean(expandedMenus[sec.key]);

            return (
              <div key={sec.key}>
                <button
                  type="button"
                  className={`nav-item ${isParentActive ? 'active' : ''}`}
                  onClick={() => {
                    if (desktopCollapsed && !isMobile) {
                      setDesktopCollapsed(false);
                      localStorage.setItem('ledar_sidebar_collapsed', 'false');
                    }
                    if (hasChildren) {
                      setExpandedMenus((prev) => ({ [sec.key]: !prev[sec.key] }));
                    } else {
                      openTab({ id: sec.key, parentModule: sec.key, labelKey: `nav.${sec.key}` });
                    }
                  }}
                  aria-expanded={hasChildren ? isExpanded : undefined}
                  title={t(`nav.${sec.key}`)}
                  data-testid={`nav-${sec.key}`}
                >
                  <span className="nav-item-label">
                    <span className="nav-icon-square" style={{ backgroundColor: sec.iconBg }}>
                      {sec.icon}
                    </span>
                    <span className="nav-item-text">{t(`nav.${sec.key}`)}</span>
                  </span>
                  <span className="nav-item-chevron">
                    {hasChildren ? (
                      isExpanded ? (
                        <ChevronDown size={16} />
                      ) : dir === 'rtl' ? (
                        <ChevronLeft size={16} />
                      ) : (
                        <ChevronRight size={16} />
                      )
                    ) : isParentActive ? (
                      dir === 'rtl' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />
                    ) : null}
                  </span>
                </button>

                {hasChildren && isExpanded && (
                  <div className="sidebar-submenu" data-testid={`submenu-${sec.key}`}>
                    {sec.children!.map((sub) => {
                      const isSubActive = activeTabId === canonicalizeTabId(sub.id);
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          className={`sidebar-subitem ${isSubActive ? 'active' : ''}`}
                          onClick={() =>
                            openTab({
                              id: sub.id,
                              parentModule: sec.key,
                              labelKey: sub.labelKey,
                            })
                          }
                          data-testid={`subnav-${sub.id}`}
                        >
                          <span className="sidebar-subdot" />
                          <span>{t(sub.labelKey)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-version-box">
            <div style={{ fontWeight: 700, color: '#ffffff' }}>
              {t('common.version')} {session?.app_version ?? '1.0.4-sidebar-clean'}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
              {session?.build_date ?? '2026-12-22'}
            </div>
          </div>
        </div>
      </aside>

      <div className="shell-main">
        <header className="topbar" data-testid="app-topbar">
          <div className="topbar-start">
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={toggleSidebar}
              aria-label={t('sales.toggleSidebar')}
              title={t('sales.toggleSidebar')}
              data-testid="sidebar-toggle-btn"
            >
              <Menu size={19} />
            </button>

            <div className="breadcrumb-bar" style={{ whiteSpace: 'nowrap' }}>
              <span>{t(`nav.${activeTabObj.parentModule}`)}</span>
              {activeTabObj.id !== activeTabObj.parentModule && (
                <>
                  <span>/</span>
                  <strong>{getTabLabel(activeTabObj)}</strong>
                </>
              )}
            </div>

            {canSwitchCompany && (
              <div className="context-pill" style={{ padding: '4px 8px' }}>
                <Building2 size={13} color="#0b2142" />
                <select
                  className="branch-select"
                  aria-label={t('topbar.switchCompany')}
                  value={session?.active_company?.id ?? ''}
                  onChange={(e) => void selectCompany(e.target.value)}
                >
                  {availableCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="context-pill" style={{ padding: '4px 10px', whiteSpace: 'nowrap' }}>
              <span className="context-label">{t('topbar.branch')}:</span>
              {canSwitchBranch ? (
                <select
                  className="branch-select"
                  aria-label={t('topbar.switchBranch')}
                  value={branchViewMode === 'ALL' ? 'ALL' : (session?.active_branch?.id ?? '')}
                  onChange={(e) => void switchBranch(e.target.value)}
                  data-testid="branch-switcher"
                >
                  {canViewAllBranches && (
                    <option value="ALL">{t('reports.allBranches')}</option>
                  )}
                  {availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {isMobile ? formatMobileBranchLabel(b.name) : b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className="context-value"
                  title={t('topbar.singleBranchNotice')}
                  data-testid="topbar-branch-static"
                >
                  {isMobile
                    ? formatMobileBranchLabel(session?.active_branch?.name)
                    : session?.active_branch?.name}
                </span>
              )}
            </div>
          </div>

          <div className="topbar-end">
            <div className="topbar-search">
              <Search size={14} className="topbar-search-icon" />
              <input
                type="text"
                placeholder={t('common.quickSearch')}
                aria-label={t('common.quickSearch')}
                style={{ width: 148 }}
              />
            </div>

            <InstallAppButton />

            <LanguageSwitcher compact mobileShort={isMobile} />

            <TopbarControls
              initials={initials}
              userName={userName}
              onNavigateTab={(targetId, customLbl) => {
                const parentMod = (targetId.split('.')[0] as ModuleKey) || 'dashboard';
                openTab({
                  id: targetId,
                  parentModule: targetId.startsWith('sales_invoice:')
                    ? 'sales'
                    : targetId.startsWith('contact:')
                    ? 'contacts'
                    : targetId.startsWith('entry:')
                    ? 'accounts'
                    : parentMod,
                  customLabel: customLbl,
                });
              }}
            />
          </div>
        </header>

        {/* Desktop-only internal Tabs bar (smooth scroll + arrows + open tabs menu + close others) */}
        {!isMobile && (
          <div className="tabs-bar-shell" data-testid="desktop-tabs-bar">
            <button
              type="button"
              className="tabs-nav-btn"
              onClick={() => scrollTabs('prev')}
              aria-label={t('tabs.scrollPrev')}
              title={t('tabs.scrollPrev')}
              data-testid="tabs-scroll-prev"
            >
              {dir === 'rtl' ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>

            <div className="tabs-bar" role="tablist" ref={tabsScrollRef}>
              {openTabs.map((tab) => {
                const isActive = activeTabId === tab.id;
                const isTabDirty = Boolean(dirtyTabs[tab.id]);
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    aria-selected={isActive}
                    className={`tab-item ${isActive ? 'active' : ''}`}
                    onClick={() => setActiveTabId(tab.id)}
                    onAuxClick={(e) => {
                      if (e.button === 1 && tab.id !== 'dashboard') {
                        e.preventDefault();
                        requestCloseTab(tab.id);
                      }
                    }}
                    data-testid={`tab-${tab.id}`}
                  >
                    <span>{getTabLabel(tab)}</span>
                    {isTabDirty && (
                      <span
                        className="tab-dirty-dot"
                        title={t('tabs.unsavedIndicator')}
                        aria-label={t('tabs.unsavedIndicator')}
                      />
                    )}
                    {tab.id !== 'dashboard' && (
                      <button
                        type="button"
                        className="tab-close"
                        aria-label={t('tabs.close')}
                        data-testid={`close-tab-${tab.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          requestCloseTab(tab.id);
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="tabs-nav-btn"
              onClick={() => scrollTabs('next')}
              aria-label={t('tabs.scrollNext')}
              title={t('tabs.scrollNext')}
              data-testid="tabs-scroll-next"
            >
              {dir === 'rtl' ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
            </button>

            <div className="tabs-menu-wrap" ref={tabsMenuRef}>
              <button
                type="button"
                className={`tabs-menu-trigger ${tabsMenuOpen ? 'active' : ''}`}
                onClick={() => setTabsMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={tabsMenuOpen}
                title={t('tabs.openTabsMenu')}
                data-testid="tabs-menu-trigger"
              >
                <Layers size={14} />
                <span className="tabs-count-pill">{openTabs.length}</span>
                <ChevronDown size={13} />
              </button>

              {tabsMenuOpen && (
                <div className="tabs-menu-popover" role="menu" data-testid="tabs-menu-popover">
                  <div className="tabs-menu-head">
                    <span>{t('tabs.openTabsTitle', { count: openTabs.length })}</span>
                    {openTabs.length > 1 && (
                      <button
                        type="button"
                        className="tabs-close-others-btn"
                        onClick={closeOtherTabs}
                        data-testid="tabs-close-others"
                      >
                        {t('tabs.closeOthers')}
                      </button>
                    )}
                  </div>
                  <div className="tabs-menu-list">
                    {openTabs.map((tab) => {
                      const isActive = activeTabId === tab.id;
                      return (
                        <div
                          key={tab.id}
                          className={`tabs-menu-item ${isActive ? 'active' : ''}`}
                          onClick={() => {
                            setActiveTabId(tab.id);
                            setTabsMenuOpen(false);
                          }}
                        >
                          <span className="tabs-menu-item-label">{getTabLabel(tab)}</span>
                          {tab.id !== 'dashboard' && (
                            <button
                              type="button"
                              className="tab-close"
                              aria-label={t('tabs.close')}
                              onClick={(e) => {
                                e.stopPropagation();
                                requestCloseTab(tab.id);
                              }}
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <main className="content-area">
          {(() => {
            const sub = session?.subscription;
            if (!sub) return null;
            const openSubTab = () =>
              openTab({
                id: 'settings.subscription',
                parentModule: 'settings',
                labelKey: 'nav.sub.subscription',
              });
            if (sub.status === 'EXPIRED') {
              return (
                <div className="sub-status-banner sub-banner-danger" role="alert" data-testid="subscription-readonly-banner">
                  <div className="sub-banner-text">
                    <strong>الاشتراك منتهٍ — وضع القراءة فقط:</strong>{' '}
                    انتهى اشتراكك وفترة السماح (7 أيام). بياناتك محفوظة بالكامل ويمكنك المشاهدة والطباعة والتصدير والنسخ الاحتياطي، بينما إضافة العمليات الجديدة متوقفة حتى التجديد.
                  </div>
                  <button type="button" className="btn-ref-teal" style={{ flexShrink: 0 }} onClick={openSubTab}>
                    طلب تجديد الاشتراك
                  </button>
                </div>
              );
            }
            if (sub.status === 'SUSPENDED') {
              return (
                <div className="sub-status-banner sub-banner-danger" role="alert" data-testid="subscription-suspended-banner">
                  <div className="sub-banner-text">
                    <strong>الاشتراك موقوف مؤقتاً — وضع القراءة فقط:</strong>{' '}
                    {sub.suspended_reason || 'يرجى التواصل مع إدارة المنصة لإعادة التفعيل.'}
                  </div>
                  <button type="button" className="btn-ref-outline" style={{ flexShrink: 0 }} onClick={openSubTab}>
                    تفاصيل الاشتراك
                  </button>
                </div>
              );
            }
            if (sub.status === 'GRACE') {
              return (
                <div className="sub-status-banner sub-banner-warning" role="alert" data-testid="subscription-grace-banner">
                  <div className="sub-banner-text">
                    <strong>انتهى الاشتراك — فترة السماح (7 أيام):</strong>{' '}
                    متبقي {sub.grace_days_left} يوم قبل التحول إلى وضع القراءة فقط. يرجى طلب التجديد الآن.
                  </div>
                  <button type="button" className="btn-ref-teal" style={{ flexShrink: 0 }} onClick={openSubTab}>
                    طلب تجديد
                  </button>
                </div>
              );
            }
            if (sub.expiring_soon) {
              return (
                <div className="sub-status-banner sub-banner-amber" role="status" data-testid="subscription-expiring-banner">
                  <div className="sub-banner-text">
                    <strong>تنبيه قرب انتهاء الاشتراك:</strong>{' '}
                    متبقي {sub.days_remaining} يوم على انتهاء {sub.plan_name_ar} ({sub.expires_at}).
                  </div>
                  <button type="button" className="btn-ref-outline" style={{ flexShrink: 0 }} onClick={openSubTab}>
                    طلب ترقية / تجديد
                  </button>
                </div>
              );
            }
            if (sub.is_trial && sub.status === 'TRIAL') {
              return (
                <div className="sub-status-banner sub-banner-trial" role="status" data-testid="subscription-trial-banner">
                  <div className="sub-banner-text">
                    <strong>فترة تجريبية مجانية (14 يوماً على الباقة الاحترافية):</strong>{' '}
                    متبقي {sub.days_remaining} يوم (تنتهي في {sub.expires_at}).
                  </div>
                  <button type="button" className="btn-ref-outline" style={{ flexShrink: 0 }} onClick={openSubTab}>
                    عرض الباقات وطلب التفعيل
                  </button>
                </div>
              );
            }
            return null;
          })()}
          {isMobile ? (
            <div key={branchContextKey}>{renderTabContent(activeTabObj)}</div>
          ) : (
            openTabs.map((tab) => (
              <div
                key={`${tab.id}:${branchContextKey}`}
                style={{ display: tab.id === activeTabId ? 'block' : 'none' }}
              >
                {renderTabContent(tab)}
              </div>
            ))
          )}
        </main>

        {/* Dedicated Mobile Bottom Navigation Bar */}
        {isMobile && (
          <nav className="mobile-bottom-nav" aria-label={t('nav.menu')} data-testid="mobile-bottom-nav">
            <button
              type="button"
              className={`mbn-item ${activeTabId === 'dashboard' ? 'active' : ''}`}
              onClick={() => openTab({ id: 'dashboard', parentModule: 'dashboard', labelKey: 'nav.dashboard' })}
              data-testid="mbn-dashboard"
            >
              <LayoutDashboard size={20} />
              <span>{t('mobile.home')}</span>
            </button>
            {hasPermission('module.sales') && (
              <button
                type="button"
                className={`mbn-item ${activeTabId === 'sales.invoices' ? 'active' : ''}`}
                onClick={() => openTab({ id: 'sales.invoices', parentModule: 'sales', labelKey: 'nav.sub.sales_invoices' })}
                data-testid="mbn-sales"
              >
                <ShoppingCart size={20} />
                <span>{t('mobile.sales')}</span>
              </button>
            )}
            {hasPermission('sales.pos') && (
              <button
                type="button"
                className={`mbn-item ${activeTabId === 'sales.pos' ? 'active' : ''}`}
                onClick={() => openTab({ id: 'sales.pos', parentModule: 'sales', labelKey: 'nav.sub.sales_pos' })}
                data-testid="mbn-pos"
              >
                <ShoppingBag size={20} />
                <span>{t('mobile.pos')}</span>
              </button>
            )}
            {hasPermission('module.inventory') && (
              <button
                type="button"
                className={`mbn-item ${activeTabId === 'inventory.products' ? 'active' : ''}`}
                onClick={() => openTab({ id: 'inventory.products', parentModule: 'inventory', labelKey: 'inventory.subnav.products' })}
                data-testid="mbn-inventory"
              >
                <Package size={20} />
                <span>{t('mobile.inventory')}</span>
              </button>
            )}
            <button
              type="button"
              className={`mbn-item ${mobileMenuOpen ? 'active' : ''}`}
              onClick={() => setMobileMenuOpen((v) => !v)}
              data-testid="mbn-more"
            >
              <Menu size={20} />
              <span>{t('mobile.more')}</span>
            </button>
          </nav>
        )}
      </div>

      {pendingCloseTabObj && (
        <UnsavedChangesModal
          tabLabel={getTabLabel(pendingCloseTabObj)}
          onCancel={() => setPendingCloseTabId(null)}
          onDiscard={() => {
            const target = pendingCloseTabObj.id;
            try {
              const compId = session?.active_company?.id ?? 'default';
              if (target === 'purchases.new_invoice') {
                localStorage.removeItem(`ledar_npi_draft_${compId}`);
                sessionStorage.removeItem('ledar_resume_purchase_draft');
              } else if (target === 'sales.new_invoice') {
                localStorage.removeItem(`ledar_nsi_draft_${compId}`);
                sessionStorage.removeItem('ledar_resume_sales_draft');
              }
            } catch {
              // ignore
            }
            setPendingCloseTabId(null);
            performCloseTab(target);
          }}
        />
      )}
    </div>
  );
};
