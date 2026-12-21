import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import { DashboardView } from '../views/DashboardView';
import { UnderDevelopmentView } from '../views/UnderDevelopmentView';
import { SettingsView } from '../views/SettingsView';
import { AccountingView } from '../views/accounting/AccountingView';
import { InventoryView } from '../views/inventory/InventoryView';

export type ModuleKey =
  | 'dashboard'
  | 'sales'
  | 'purchases'
  | 'inventory'
  | 'contacts'
  | 'cash_banks'
  | 'accounts'
  | 'reports'
  | 'settings';

interface NavSection {
  key: ModuleKey;
  permission: string;
  icon: React.ReactNode;
  iconBg: string;
}

const NAV_SECTIONS: NavSection[] = [
  { key: 'dashboard', permission: 'module.dashboard', icon: <LayoutDashboard size={15} />, iconBg: '#0d9488' },
  { key: 'sales', permission: 'module.sales', icon: <ShoppingCart size={15} />, iconBg: '#2563eb' },
  { key: 'purchases', permission: 'module.purchases', icon: <ShoppingBag size={15} />, iconBg: '#d97706' },
  { key: 'inventory', permission: 'module.inventory', icon: <Package size={15} />, iconBg: '#7c3aed' },
  { key: 'contacts', permission: 'module.contacts', icon: <Users size={15} />, iconBg: '#0891b2' },
  { key: 'cash_banks', permission: 'module.cash_banks', icon: <Landmark size={15} />, iconBg: '#059669' },
  { key: 'accounts', permission: 'module.accounts', icon: <BookOpen size={15} />, iconBg: '#0f766e' },
  { key: 'reports', permission: 'module.reports', icon: <BarChart3 size={15} />, iconBg: '#c99a3b' },
  { key: 'settings', permission: 'module.settings', icon: <Settings size={15} />, iconBg: '#475569' },
];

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
  const { session, hasPermission, switchBranch, selectCompany, logout } = useAuth();

  const [isMobile, setIsMobile] = useState<boolean>(() => window.innerWidth < 768);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Desktop internal tabs state
  const [openTabs, setOpenTabs] = useState<ModuleKey[]>(['dashboard']);
  const [activeTab, setActiveTab] = useState<ModuleKey>('dashboard');
  const [dirtyTabs, setDirtyTabs] = useState<Record<string, boolean>>({});
  const [pendingCloseTab, setPendingCloseTab] = useState<ModuleKey | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const visibleSections = NAV_SECTIONS.filter((sec) => hasPermission(sec.permission));

  const openModule = useCallback((key: ModuleKey) => {
    setOpenTabs((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setActiveTab(key);
    setMobileMenuOpen(false);
  }, []);

  const performCloseTab = useCallback(
    (key: ModuleKey) => {
      setDirtyTabs((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setOpenTabs((prev) => {
        const next = prev.filter((item) => item !== key);
        if (next.length === 0) {
          setActiveTab('dashboard');
          return ['dashboard'];
        }
        if (activeTab === key) {
          const closedIdx = prev.indexOf(key);
          const fallback = next[Math.max(0, closedIdx - 1)] ?? next[0];
          setActiveTab(fallback);
        }
        return next;
      });
    },
    [activeTab]
  );

  const requestCloseTab = useCallback(
    (key: ModuleKey) => {
      if (dirtyTabs[key]) {
        setPendingCloseTab(key);
        return;
      }
      performCloseTab(key);
    },
    [dirtyTabs, performCloseTab]
  );

  const makeDirtyHandler = useCallback(
    (tabKey: ModuleKey) => (dirty: boolean) => {
      setDirtyTabs((prev) => {
        if (Boolean(prev[tabKey]) === dirty) return prev;
        return { ...prev, [tabKey]: dirty };
      });
    },
    []
  );

  const handleSettingsDirtyChange = useCallback(makeDirtyHandler('settings'), [makeDirtyHandler]);
  const handleAccountsDirtyChange = useCallback(makeDirtyHandler('accounts'), [makeDirtyHandler]);

  const availableBranches = session?.available_branches ?? [];
  const availableCompanies = session?.available_companies ?? [];
  const canSwitchBranch = availableBranches.length > 1 && session?.branch_scope === 'ALL_BRANCHES';
  const canSwitchCompany = availableCompanies.length > 1;
  const userName = session?.user?.full_name ?? '';
  const initials = getInitials(userName);

  const renderView = (key: ModuleKey) => {
    if (key === 'dashboard') {
      return <DashboardView onOpenAccounts={() => openModule('accounts')} />;
    }
    if (key === 'inventory') {
      if (!hasPermission('module.inventory')) {
        return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
      }
      return <InventoryView />;
    }
    if (key === 'accounts') {
      if (!hasPermission('module.accounts')) {
        return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
      }
      return <AccountingView onDirtyChange={handleAccountsDirtyChange} />;
    }
    if (key === 'settings') {
      if (!hasPermission('module.settings')) {
        return <div className="ref-card ref-card-pad alert alert-error">{t('common.accessDenied')}</div>;
      }
      return <SettingsView onDirtyChange={handleSettingsDirtyChange} />;
    }
    return <UnderDevelopmentView sectionKey={key} />;
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? 'mobile-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`} aria-label={t('nav.menu')}>
        <div className="sidebar-brand">
          <BrandLogo variant="dark" />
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

        {/* Company & Branch Card inside Dark Navy Sidebar (matches Dashboard reference) */}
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
              {session?.active_branch?.name}
            </div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {visibleSections.map((sec) => {
            const isActive = activeTab === sec.key;
            return (
              <button
                key={sec.key}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => openModule(sec.key)}
                data-testid={`nav-${sec.key}`}
              >
                <span className="nav-item-label">
                  <span className="nav-icon-square" style={{ backgroundColor: sec.iconBg }}>
                    {sec.icon}
                  </span>
                  <span>{t(`nav.${sec.key}`)}</span>
                </span>
                {isActive && (dir === 'rtl' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />)}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-version-box">
            <div style={{ fontWeight: 700, color: '#ffffff' }}>
              {t('common.version')} {session?.app_version ?? '0.2.0-accounting'}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
              {session?.build_date ?? '2026-12-21'}
            </div>
          </div>

          <div className="sidebar-user-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span className="avatar-circle">{initials}</span>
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
                  {userName}
                </div>
                {session?.role && (
                  <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                    {t(`roles.${session.role}`)}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              className="icon-btn"
              style={{ color: '#cbd5e1' }}
              onClick={() => void logout()}
              title={t('topbar.logout')}
              aria-label={t('topbar.logout')}
              data-testid="logout-btn"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      <div className="shell-main">
        <header className="topbar" data-testid="app-topbar">
          <div className="topbar-start">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('nav.menu')}
              data-testid="mobile-menu-btn"
            >
              <Menu size={20} />
            </button>

            <div className="breadcrumb-bar" style={{ whiteSpace: 'nowrap' }}>
              <span>{t('nav.dashboard')}</span>
              <span>/</span>
              <strong>{t(`nav.${activeTab}`)}</strong>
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
                  value={session?.active_branch?.id ?? ''}
                  onChange={(e) => void switchBranch(e.target.value)}
                  data-testid="branch-switcher"
                >
                  {availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className="context-value"
                  title={t('topbar.singleBranchNotice')}
                  data-testid="topbar-branch-static"
                >
                  {session?.active_branch?.name}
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

            <LanguageSwitcher compact />

            <button type="button" className="icon-btn" aria-label="Notifications">
              <Bell size={17} />
              <span className="notif-dot" />
            </button>

            <button type="button" className="icon-btn" aria-label="Help">
              <HelpCircle size={17} />
            </button>

            <div
              className="user-chip"
              style={{
                backgroundColor: '#ffffff',
                border: '1px solid #d7e0ea',
                padding: '4px 8px',
                whiteSpace: 'nowrap',
              }}
            >
              <span className="avatar-circle avatar-circle-navy" style={{ width: 26, height: 26, fontSize: 11 }}>
                {initials}
              </span>
              <span
                style={{
                  fontWeight: 700,
                  color: '#0b2142',
                  fontSize: 12.5,
                  maxWidth: 130,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {userName}
              </span>
            </div>
          </div>
        </header>

        {/* Desktop-only internal Tabs bar (hidden & unrendered on mobile < 768px) */}
        {!isMobile && (
          <div className="tabs-bar" role="tablist" data-testid="desktop-tabs-bar">
            {openTabs.map((tabKey) => {
              const isActive = activeTab === tabKey;
              const isTabDirty = Boolean(dirtyTabs[tabKey]);
              return (
                <div
                  key={tabKey}
                  role="tab"
                  aria-selected={isActive}
                  className={`tab-item ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveTab(tabKey)}
                  data-testid={`tab-${tabKey}`}
                >
                  <span>{t(`nav.${tabKey}`)}</span>
                  {isTabDirty && (
                    <span
                      className="tab-dirty-dot"
                      title={t('tabs.unsavedIndicator')}
                      aria-label={t('tabs.unsavedIndicator')}
                    />
                  )}
                  {tabKey !== 'dashboard' && (
                    <button
                      type="button"
                      className="tab-close"
                      aria-label={t('tabs.close')}
                      data-testid={`close-tab-${tabKey}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        requestCloseTab(tabKey);
                      }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <main className="content-area">
          {isMobile
            ? renderView(activeTab)
            : openTabs.map((tabKey) => (
                <div
                  key={tabKey}
                  style={{ display: tabKey === activeTab ? 'block' : 'none' }}
                >
                  {renderView(tabKey)}
                </div>
              ))}
        </main>
      </div>

      {pendingCloseTab && (
        <UnsavedChangesModal
          tabLabel={t(`nav.${pendingCloseTab}`)}
          onCancel={() => setPendingCloseTab(null)}
          onDiscard={() => {
            const target = pendingCloseTab;
            setPendingCloseTab(null);
            performCloseTab(target);
          }}
        />
      )}
    </div>
  );
};
