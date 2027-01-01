import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  FileCheck2,
  LogOut,
  PauseCircle,
  PlayCircle,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { BrandLogo } from '../../components/BrandLogo';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { currencySymbol } from '../../utils/currency';
import { formatDecimalString } from '../accounting/formatters';

interface PlatformCompanyRow {
  id: string;
  name: string;
  code: string;
  phone: string;
  owner_name: string;
  owner_email: string;
  plan_code: 'BASIC' | 'PRO' | 'ENTERPRISE';
  plan: {
    code: string;
    name_ar: string;
    name_en: string;
    name_ckb: string;
    price_iqd: string;
    yearly_price_iqd: string;
    max_branches: number;
    max_users: number;
    ai_included: boolean;
    ai_level: string;
  };
  status: 'TRIAL' | 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'SUSPENDED';
  billing_cycle: string;
  is_trial: boolean;
  is_read_only: boolean;
  starts_at: string;
  expires_at: string;
  grace_days: number;
  grace_until: string;
  days_remaining: number;
  expiring_soon: boolean;
  suspended_reason: string;
  notes: string;
  active_branches: number;
  max_branches: number;
  active_users: number;
  max_users: number;
  last_login_at: string | null;
  pending_requests_count: number;
  created_at: string;
}

interface PlatformRequestItem {
  id: string;
  company_id: string;
  company_name: string;
  company_code: string;
  requested_by_email: string | null;
  requested_by_name: string | null;
  request_type: 'UPGRADE' | 'RENEW';
  current_plan: string;
  current_plan_name_ar: string;
  requested_plan: 'BASIC' | 'PRO' | 'ENTERPRISE';
  requested_plan_name_ar: string;
  billing_cycle: 'MONTHLY' | 'YEARLY';
  contact_phone: string;
  note: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  handled_by_email: string | null;
  handled_at: string | null;
  admin_note: string;
  created_at: string;
}

interface PlatformAuditItem {
  id: string;
  company_id: string;
  company_name: string;
  company_code: string;
  action: string;
  actor_email: string | null;
  actor_name: string | null;
  old_plan: string;
  old_plan_name_ar: string;
  new_plan: string;
  new_plan_name_ar: string;
  old_status: string;
  new_status: string;
  billing_cycle: string;
  duration_months: number;
  extended_days: number;
  old_expires_at: string | null;
  new_expires_at: string | null;
  amount_received: string;
  currency: 'IQD' | 'USD';
  payment_method: string;
  note: string;
  created_at: string;
}

interface PlatformSummary {
  total_companies: number;
  active_count: number;
  trial_count: number;
  grace_count: number;
  expired_count: number;
  suspended_count: number;
  pending_requests_count: number;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: 'فعال', cls: 'pill-green' },
  TRIAL: { label: 'تجربة', cls: 'pill-blue' },
  GRACE: { label: 'فترة سماح', cls: 'pill-gold' },
  EXPIRED: { label: 'منتهي', cls: 'pill-red' },
  SUSPENDED: { label: 'موقوف', cls: 'pill-red' },
};

const ACTION_LABELS: Record<string, string> = {
  TRIAL_START: 'بدء تجربة 14 يوماً',
  ACTIVATE: 'تفعيل يدوي',
  UPGRADE: 'ترقية باقة',
  RENEW: 'تجديد اشتراك',
  EXTEND: 'تمديد أيام',
  SUSPEND: 'إيقاف اشتراك',
  REACTIVATE: 'إعادة تفعيل',
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  NONE: 'بدون دفع',
  CASH: 'نقداً',
  ZAINCASH: 'زين كاش',
  MASTERCARD: 'ماستر كارد / كي كارد',
  BANK_TRANSFER: 'تحويل بنكي',
  OTHER: 'أخرى',
};

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export const PlatformConsoleView: React.FC = () => {
  const { dir } = useI18n();
  const { session, logout } = useAuth();

  const [tab, setTab] = useState<'companies' | 'requests' | 'audit'>('companies');
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<PlatformSummary | null>(null);
  const [companies, setCompanies] = useState<PlatformCompanyRow[]>([]);
  const [requests, setRequests] = useState<PlatformRequestItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [auditEntries, setAuditEntries] = useState<PlatformAuditItem[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [planFilter, setPlanFilter] = useState('ALL');
  const [expiryFilter, setExpiryFilter] = useState('ALL');
  const [reqStatusFilter, setReqStatusFilter] = useState('ALL');

  // Modals
  const [activateTarget, setActivateTarget] = useState<{
    company: { id: string; name: string; code: string; plan_code: 'BASIC' | 'PRO' | 'ENTERPRISE' };
    requestId?: string;
    initialCycle?: 'MONTHLY' | 'YEARLY';
  } | null>(null);
  const [actPlan, setActPlan] = useState<'BASIC' | 'PRO' | 'ENTERPRISE'>('PRO');
  const [actCycle, setActCycle] = useState<'MONTHLY' | 'YEARLY' | 'CUSTOM'>('MONTHLY');
  const [actMonths, setActMonths] = useState('1');
  const [actAmount, setActAmount] = useState('150000');
  const [actCurrency, setActCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [actMethod, setActMethod] = useState('CASH');
  const [actNote, setActNote] = useState('');

  const [extendTarget, setExtendTarget] = useState<PlatformCompanyRow | null>(null);
  const [extendDays, setExtendDays] = useState('14');
  const [extendNote, setExtendNote] = useState('');

  const [suspendTarget, setSuspendTarget] = useState<PlatformCompanyRow | null>(null);
  const [suspendNote, setSuspendNote] = useState('');

  const [detailData, setDetailData] = useState<{
    company: PlatformCompanyRow;
    audit_entries: PlatformAuditItem[];
    requests: PlatformRequestItem[];
  } | null>(null);

  const [rejectTarget, setRejectTarget] = useState<PlatformRequestItem | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const [busy, setBusy] = useState(false);

  const loadCompanies = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (planFilter !== 'ALL') params.set('plan', planFilter);
    if (expiryFilter !== 'ALL') params.set('expiry', expiryFilter);
    const res = await apiRequest<{ summary: PlatformSummary; companies: PlatformCompanyRow[] }>(
      `/api/v1/platform/companies/?${params.toString()}`
    );
    setSummary(res.summary);
    setCompanies(res.companies);
    setPendingCount(res.summary.pending_requests_count);
  }, [search, statusFilter, planFilter, expiryFilter]);

  const loadRequests = useCallback(async () => {
    const q = reqStatusFilter !== 'ALL' ? `?status=${reqStatusFilter}` : '';
    const res = await apiRequest<{ pending_count: number; requests: PlatformRequestItem[] }>(
      `/api/v1/platform/requests/${q}`
    );
    setPendingCount(res.pending_count);
    setRequests(res.requests);
  }, [reqStatusFilter]);

  const loadAudit = useCallback(async () => {
    const res = await apiRequest<{ entries: PlatformAuditItem[] }>('/api/v1/platform/audit/');
    setAuditEntries(res.entries);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([loadCompanies(), loadRequests(), loadAudit()]);
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر تحميل بيانات المنصة',
        message: err instanceof ApiError ? err.message : 'حدث خطأ غير متوقع',
      });
    } finally {
      setLoading(false);
    }
  }, [loadCompanies, loadRequests, loadAudit]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const openActivateModal = (
    company: { id: string; name: string; code: string; plan_code: 'BASIC' | 'PRO' | 'ENTERPRISE' },
    prefillPlan?: 'BASIC' | 'PRO' | 'ENTERPRISE',
    prefillCycle: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
    requestId?: string
  ) => {
    const p = prefillPlan || company.plan_code || 'PRO';
    setActivateTarget({ company, requestId, initialCycle: prefillCycle });
    setActPlan(p);
    setActCycle(prefillCycle);
    setActMonths(prefillCycle === 'YEARLY' ? '12' : '1');
    const defaultPrice =
      p === 'BASIC'
        ? prefillCycle === 'YEARLY' ? '500000' : '50000'
        : p === 'ENTERPRISE'
        ? prefillCycle === 'YEARLY' ? '4000000' : '400000'
        : prefillCycle === 'YEARLY' ? '1500000' : '150000';
    setActAmount(defaultPrice);
    setActCurrency('IQD');
    setActMethod('CASH');
    setActNote('');
  };

  const calculatedExpiryPreview = useMemo(() => {
    if (actCycle === 'YEARLY') return addDaysIso(365);
    const m = Math.max(1, parseInt(actMonths || '1', 10) || 1);
    return addDaysIso(m * 30);
  }, [actCycle, actMonths]);

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activateTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${activateTarget.company.id}/activate/`, {
        method: 'POST',
        body: {
          plan_code: actPlan,
          billing_cycle: actCycle,
          duration_months: actCycle === 'YEARLY' ? 12 : actCycle === 'MONTHLY' ? 1 : Number(actMonths || 1),
          amount_received: actAmount || '0',
          currency: actCurrency,
          payment_method: actMethod,
          note: actNote.trim(),
          request_id: activateTarget.requestId,
        },
      });
      emitToast({
        kind: 'success',
        title: 'تم تفعيل الاشتراك بنجاح',
        message: `${activateTarget.company.name} — ينتهي في ${calculatedExpiryPreview}`,
      });
      setActivateTarget(null);
      await refreshAll();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر التفعيل',
        message: err instanceof ApiError ? err.message : 'حدث خطأ أثناء التفعيل',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${extendTarget.id}/extend/`, {
        method: 'POST',
        body: { days: Number(extendDays || 7), note: extendNote.trim() },
      });
      emitToast({
        kind: 'success',
        title: 'تم تمديد الاشتراك بنجاح',
        message: `${extendTarget.name} (+${extendDays} يوم)`,
      });
      setExtendTarget(null);
      setExtendNote('');
      await refreshAll();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر التمديد',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSuspendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    const isCurrentlySuspended = suspendTarget.status === 'SUSPENDED';
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${suspendTarget.id}/suspend/`, {
        method: 'POST',
        body: {
          action: isCurrentlySuspended ? 'REACTIVATE' : 'SUSPEND',
          note: suspendNote.trim(),
        },
      });
      emitToast({
        kind: 'success',
        title: isCurrentlySuspended ? 'تمت إعادة تفعيل الشركة' : 'تم إيقاف اشتراك الشركة',
        message: suspendTarget.name,
      });
      setSuspendTarget(null);
      setSuspendNote('');
      await refreshAll();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر تنفيذ الإجراء',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/requests/${rejectTarget.id}/reject/`, {
        method: 'POST',
        body: { admin_note: rejectNote.trim() },
      });
      emitToast({
        kind: 'success',
        title: 'تم رفض الطلب',
        message: rejectTarget.company_name,
      });
      setRejectTarget(null);
      setRejectNote('');
      await refreshAll();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر رفض الطلب',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    } finally {
      setBusy(false);
    }
  };

  const openCompanyDetail = async (companyId: string) => {
    try {
      const res = await apiRequest<{
        company: PlatformCompanyRow;
        audit_entries: PlatformAuditItem[];
        requests: PlatformRequestItem[];
      }>(`/api/v1/platform/companies/${companyId}/`);
      setDetailData(res);
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر فتح بطاقة الشركة',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    }
  };

  return (
    <div className="platform-console-shell" dir={dir} data-testid="platform-console-view">
      {/* Dedicated Platform Owner Top Header */}
      <header className="platform-topbar">
        <div className="platform-topbar-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <BrandLogo variant="dark" />
            <span className="pill-badge pill-gold" style={{ fontWeight: 800 }}>
              <Crown size={13} /> لوحة اشتراكات المنصة
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="landing-btn-outline" onClick={() => void refreshAll()} disabled={loading}>
              <RefreshCw size={15} />
              <span>تحديث</span>
            </button>
            <LanguageSwitcher />
            <span style={{ fontSize: 13, color: '#cbd5e1', fontWeight: 600 }}>
              {session?.user?.full_name || session?.user?.email}
            </span>
            <button
              type="button"
              className="landing-btn-outline"
              onClick={() => void logout()}
              data-testid="platform-logout-btn"
            >
              <LogOut size={15} />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="platform-main">
        {/* Pending Requests Alert Banner */}
        {pendingCount > 0 && (
          <div className="platform-pending-alert" data-testid="platform-pending-requests-alert">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BellRing size={19} color="#b45309" />
              <strong>
                يوجد {pendingCount} طلب ترقية/تجديد بانتظار المراجعة والتفعيل اليدوي
              </strong>
            </div>
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => setTab('requests')}
              data-testid="platform-jump-requests-btn"
            >
              مراجعة الطلبات ({pendingCount})
            </button>
          </div>
        )}

        {/* Executive KPI Strip */}
        {summary && (
          <div className="sales-pro-kpi-strip" style={{ marginBottom: 18 }}>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}>
                <Building2 size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">إجمالي الشركات</span>
                <span className="sales-pro-kpi-value" data-testid="kpi-total-companies">{summary.total_companies}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}>
                <CheckCircle2 size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">فعال</span>
                <span className="sales-pro-kpi-value">{summary.active_count}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}>
                <Clock size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">تجربة 14 يوماً</span>
                <span className="sales-pro-kpi-value">{summary.trial_count}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#d97706' }}>
                <AlertTriangle size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">فترة سماح</span>
                <span className="sales-pro-kpi-value">{summary.grace_count}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}>
                <ShieldAlert size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">منتهي / موقوف</span>
                <span className="sales-pro-kpi-value">{summary.expired_count + summary.suspended_count}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}>
                <BellRing size={18} />
              </span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">طلبات معلقة</span>
                <span className="sales-pro-kpi-value" data-testid="kpi-pending-requests">{summary.pending_requests_count}</span>
              </div>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="platform-tabs" role="tablist">
          <button
            type="button"
            className={`platform-tab-btn ${tab === 'companies' ? 'active' : ''}`}
            onClick={() => setTab('companies')}
            data-testid="platform-tab-companies"
          >
            <Building2 size={16} />
            <span>الشركات والاشتراكات</span>
          </button>
          <button
            type="button"
            className={`platform-tab-btn ${tab === 'requests' ? 'active' : ''}`}
            onClick={() => setTab('requests')}
            data-testid="platform-tab-requests"
          >
            <BellRing size={16} />
            <span>طلبات الترقية والتجديد</span>
            {pendingCount > 0 && <span className="platform-tab-badge">{pendingCount}</span>}
          </button>
          <button
            type="button"
            className={`platform-tab-btn ${tab === 'audit' ? 'active' : ''}`}
            onClick={() => setTab('audit')}
            data-testid="platform-tab-audit"
          >
            <FileCheck2 size={16} />
            <span>سجل التفعيلات والتدقيق</span>
          </button>
        </div>

        {/* TAB 1: COMPANIES */}
        {tab === 'companies' && (
          <div className="ref-card">
            <div className="ref-card-pad" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid var(--ledar-border)' }}>
              <div style={{ position: 'relative', flex: '1 1 220px' }}>
                <Search size={15} style={{ position: 'absolute', insetInlineStart: 12, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
                <input
                  className="input"
                  style={{ paddingInlineStart: 36 }}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث باسم الشركة أو الرمز أو الهاتف..."
                  data-testid="platform-search-input"
                />
              </div>
              <select className="select" style={{ width: 155 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} data-testid="platform-status-filter">
                <option value="ALL">كل الحالات</option>
                <option value="ACTIVE">فعال</option>
                <option value="TRIAL">تجربة</option>
                <option value="GRACE">فترة سماح</option>
                <option value="EXPIRED">منتهي</option>
                <option value="SUSPENDED">موقوف</option>
              </select>
              <select className="select" style={{ width: 165 }} value={planFilter} onChange={(e) => setPlanFilter(e.target.value)} data-testid="platform-plan-filter">
                <option value="ALL">كل الباقات</option>
                <option value="BASIC">الباقة الأساسية</option>
                <option value="PRO">الباقة الاحترافية</option>
                <option value="ENTERPRISE">باقة الشركات</option>
              </select>
              <select className="select" style={{ width: 175 }} value={expiryFilter} onChange={(e) => setExpiryFilter(e.target.value)} data-testid="platform-expiry-filter">
                <option value="ALL">كل تواريخ الانتهاء</option>
                <option value="EXPIRING_7">تنتهي خلال 7 أيام</option>
                <option value="EXPIRING_30">تنتهي خلال 30 يوماً</option>
                <option value="EXPIRED">منتهية الصلاحية</option>
              </select>
            </div>

            {/* Desktop Table */}
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table" data-testid="platform-companies-table">
                <thead>
                  <tr>
                    <th>الشركة</th>
                    <th>الباقة</th>
                    <th>البدء / الانتهاء</th>
                    <th>الأيام المتبقية</th>
                    <th>الحالة</th>
                    <th>الفروع / المستخدمون</th>
                    <th>آخر دخول</th>
                    <th style={{ width: 250 }}>إجراءات التفعيل</th>
                  </tr>
                </thead>
                <tbody>
                  {companies.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                        لا توجد شركات مطابقة للفلتر الحالي.
                      </td>
                    </tr>
                  ) : (
                    companies.map((c) => {
                      const sm = STATUS_META[c.status] || { label: c.status, cls: 'pill-gray' };
                      return (
                        <tr key={c.id} data-testid={`platform-company-row-${c.code}`}>
                          <td>
                            <div style={{ fontWeight: 800, color: '#0b2142' }}>{c.name}</div>
                            <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">
                              {c.code} {c.owner_email ? `• ${c.owner_email}` : ''}
                            </div>
                          </td>
                          <td>
                            <span className="pill-badge pill-gold">{c.plan.name_ar}</span>
                          </td>
                          <td dir="ltr" style={{ fontSize: 12.5 }}>
                            <div>{c.starts_at}</div>
                            <div style={{ fontWeight: 700, color: '#0b2142' }}>{c.expires_at}</div>
                          </td>
                          <td>
                            <span
                              style={{
                                fontWeight: 800,
                                color: c.days_remaining < 0 ? '#dc2626' : c.days_remaining <= 7 ? '#d97706' : '#059669',
                              }}
                            >
                              {c.days_remaining >= 0 ? `${c.days_remaining} يوم` : `منتهي منذ ${Math.abs(c.days_remaining)} يوم`}
                            </span>
                          </td>
                          <td>
                            <span className={`pill-badge ${sm.cls}`}>{sm.label}</span>
                          </td>
                          <td dir="ltr" style={{ fontSize: 12.5, fontWeight: 700 }}>
                            <div>فروع: {c.active_branches} / {c.max_branches}</div>
                            <div>مستخدمون: {c.active_users} / {c.max_users}</div>
                          </td>
                          <td dir="ltr" style={{ fontSize: 12, color: '#475569' }}>
                            {formatDateTimeShort(c.last_login_at)}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn-ref-teal"
                                style={{ padding: '5px 10px', fontSize: 12 }}
                                onClick={() => openActivateModal(c)}
                                data-testid={`platform-activate-btn-${c.code}`}
                              >
                                <Crown size={13} /> تفعيل / ترقية
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '5px 8px', fontSize: 12 }}
                                onClick={() => { setExtendTarget(c); setExtendDays('14'); }}
                                title="تمديد أيام"
                              >
                                <PlusCircle size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '5px 8px', fontSize: 12, color: c.status === 'SUSPENDED' ? '#059669' : '#dc2626' }}
                                onClick={() => setSuspendTarget(c)}
                                title={c.status === 'SUSPENDED' ? 'إعادة تفعيل' : 'إيقاف'}
                              >
                                {c.status === 'SUSPENDED' ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '5px 8px', fontSize: 12 }}
                                onClick={() => void openCompanyDetail(c.id)}
                                title="بطاقة الشركة والسجل"
                              >
                                <Eye size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="mobile-cards-list" style={{ padding: 12 }}>
              {companies.map((c) => {
                const sm = STATUS_META[c.status] || { label: c.status, cls: 'pill-gray' };
                return (
                  <div key={`mob-${c.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 14.5 }}>{c.name}</div>
                        <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">{c.code}</div>
                      </div>
                      <span className={`pill-badge ${sm.cls}`}>{sm.label}</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12.5 }}>
                      <div><strong>الباقة:</strong> {c.plan.name_ar}</div>
                      <div><strong>الانتهاء:</strong> <span dir="ltr">{c.expires_at}</span></div>
                      <div><strong>الفروع:</strong> <span dir="ltr">{c.active_branches}/{c.max_branches}</span></div>
                      <div><strong>المستخدمون:</strong> <span dir="ltr">{c.active_users}/{c.max_users}</span></div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="btn-ref-teal" style={{ flex: 1 }} onClick={() => openActivateModal(c)}>
                        تفعيل / ترقية
                      </button>
                      <button type="button" className="btn-ref-outline" onClick={() => setExtendTarget(c)}>
                        تمديد
                      </button>
                      <button type="button" className="btn-ref-outline" onClick={() => void openCompanyDetail(c.id)}>
                        بطاقة
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: REQUESTS */}
        {tab === 'requests' && (
          <div className="ref-card">
            <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--ledar-border)' }}>
              <h2 className="card-title" style={{ margin: 0 }}>طلبات الترقية والتجديد من الشركات</h2>
              <select className="select" style={{ width: 170 }} value={reqStatusFilter} onChange={(e) => setReqStatusFilter(e.target.value)}>
                <option value="ALL">كل الطلبات</option>
                <option value="PENDING">قيد المراجعة</option>
                <option value="APPROVED">تمت الموافقة</option>
                <option value="REJECTED">مرفوضة</option>
              </select>
            </div>
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table" data-testid="platform-requests-table">
                <thead>
                  <tr>
                    <th>التاريخ</th>
                    <th>الشركة</th>
                    <th>النوع</th>
                    <th>الباقة المطلوبة</th>
                    <th>الدورة</th>
                    <th>الهاتف / الملاحظة</th>
                    <th>الحالة</th>
                    <th>إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                        لا توجد طلبات حالياً.
                      </td>
                    </tr>
                  ) : (
                    requests.map((r) => (
                      <tr key={r.id} data-testid={`platform-req-row-${r.id}`}>
                        <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(r.created_at)}</td>
                        <td>
                          <div style={{ fontWeight: 800, color: '#0b2142' }}>{r.company_name}</div>
                          <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{r.company_code}</div>
                        </td>
                        <td>{r.request_type === 'RENEW' ? 'تجديد' : 'ترقية'}</td>
                        <td>
                          <span className="pill-badge pill-gold">{r.requested_plan_name_ar}</span>
                        </td>
                        <td>{r.billing_cycle === 'YEARLY' ? 'سنوي' : 'شهري'}</td>
                        <td>
                          <div dir="ltr" style={{ fontSize: 12 }}>{r.contact_phone || '—'}</div>
                          {r.note && <div style={{ fontSize: 12, color: '#475569' }}>{r.note}</div>}
                        </td>
                        <td>
                          <span
                            className={`pill-badge ${
                              r.status === 'APPROVED' ? 'pill-green' : r.status === 'REJECTED' ? 'pill-red' : 'pill-gold'
                            }`}
                          >
                            {r.status === 'APPROVED' ? 'تم التفعيل' : r.status === 'REJECTED' ? 'مرفوض' : 'قيد المراجعة'}
                          </span>
                        </td>
                        <td>
                          {r.status === 'PENDING' ? (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="btn-ref-teal"
                                style={{ padding: '5px 10px', fontSize: 12 }}
                                onClick={() =>
                                  openActivateModal(
                                    { id: r.company_id, name: r.company_name, code: r.company_code, plan_code: r.requested_plan },
                                    r.requested_plan,
                                    r.billing_cycle,
                                    r.id
                                  )
                                }
                                data-testid={`approve-req-btn-${r.id}`}
                              >
                                <CheckCircle2 size={13} /> اعتماد وتفعيل
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '5px 8px', fontSize: 12, color: '#dc2626' }}
                                onClick={() => setRejectTarget(r)}
                              >
                                <XCircle size={13} /> رفض
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: '#64748b' }}>{r.handled_by_email || '—'}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list" style={{ padding: 12 }}>
              {requests.map((r) => (
                <div key={`mreq-${r.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{r.company_name}</strong>
                    <span className={`pill-badge ${r.status === 'APPROVED' ? 'pill-green' : r.status === 'REJECTED' ? 'pill-red' : 'pill-gold'}`}>
                      {r.status === 'APPROVED' ? 'تم التفعيل' : r.status === 'REJECTED' ? 'مرفوض' : 'قيد المراجعة'}
                    </span>
                  </div>
                  <div style={{ fontSize: 13 }}>
                    {r.request_type === 'RENEW' ? 'تجديد' : 'ترقية'} ← <strong>{r.requested_plan_name_ar}</strong> ({r.billing_cycle === 'YEARLY' ? 'سنوي' : 'شهري'})
                  </div>
                  {r.note && <div style={{ fontSize: 12, color: '#475569' }}>{r.note}</div>}
                  {r.status === 'PENDING' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn-ref-teal"
                        style={{ flex: 1 }}
                        onClick={() =>
                          openActivateModal(
                            { id: r.company_id, name: r.company_name, code: r.company_code, plan_code: r.requested_plan },
                            r.requested_plan,
                            r.billing_cycle,
                            r.id
                          )
                        }
                      >
                        اعتماد وتفعيل
                      </button>
                      <button type="button" className="btn-ref-outline" onClick={() => setRejectTarget(r)}>
                        رفض
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: AUDIT LOG */}
        {tab === 'audit' && (
          <div className="ref-card">
            <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
              <h2 className="card-title" style={{ margin: 0 }}>سجل التدقيق الكامل لعمليات الاشتراك</h2>
            </div>
            <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
              <table className="navy-table" data-testid="platform-audit-table">
                <thead>
                  <tr>
                    <th>التاريخ</th>
                    <th>الشركة</th>
                    <th>العملية</th>
                    <th>المنفّذ</th>
                    <th>الباقة والمدة</th>
                    <th>تاريخ الانتهاء الجديد</th>
                    <th>المبلغ المستلم</th>
                    <th>طريقة الدفع</th>
                    <th>ملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEntries.length === 0 ? (
                    <tr>
                      <td colSpan={9} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                        لا توجد عمليات مسجلة بعد.
                      </td>
                    </tr>
                  ) : (
                    auditEntries.map((a) => (
                      <tr key={a.id}>
                        <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(a.created_at)}</td>
                        <td>
                          <strong>{a.company_name}</strong>
                          <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{a.company_code}</div>
                        </td>
                        <td><span className="pill-badge pill-blue">{ACTION_LABELS[a.action] || a.action}</span></td>
                        <td style={{ fontSize: 12.5 }}>{a.actor_name || a.actor_email || '—'}</td>
                        <td>
                          {a.new_plan_name_ar}
                          {a.duration_months > 0 && ` (${a.duration_months} شهر)`}
                          {a.extended_days > 0 && ` (+${a.extended_days} يوم)`}
                        </td>
                        <td dir="ltr" style={{ fontWeight: 700 }}>{a.new_expires_at || '—'}</td>
                        <td dir="ltr" style={{ fontWeight: 700 }}>
                          {Number(a.amount_received) > 0
                            ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)}`
                            : '—'}
                        </td>
                        <td>{PAYMENT_METHOD_LABELS[a.payment_method] || a.payment_method}</td>
                        <td style={{ fontSize: 12, color: '#475569' }}>{a.note || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards-list" style={{ padding: 12 }} data-testid="platform-audit-mobile-list">
              {auditEntries.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 20, color: '#64748b', fontSize: 13 }}>
                  لا توجد عمليات مسجلة بعد.
                </div>
              ) : (
                auditEntries.map((a) => (
                  <div key={`maud-${a.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ color: '#0b2142', fontSize: 14 }}>{a.company_name}</strong>
                      <span className="pill-badge pill-blue">{ACTION_LABELS[a.action] || a.action}</span>
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                      {formatDateTimeShort(a.created_at)} • {a.actor_name || a.actor_email || '—'}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 12.5 }}>
                      <div>
                        <strong>الباقة:</strong> {a.new_plan_name_ar}
                        {a.duration_months > 0 ? ` (${a.duration_months} شهر)` : ''}
                        {a.extended_days > 0 ? ` (+${a.extended_days} يوم)` : ''}
                      </div>
                      <div><strong>الانتهاء:</strong> <span dir="ltr">{a.new_expires_at || '—'}</span></div>
                      <div>
                        <strong>المبلغ:</strong>{' '}
                        <span dir="ltr">
                          {Number(a.amount_received) > 0
                            ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)}`
                            : '—'}
                        </span>
                      </div>
                      <div><strong>الدفع:</strong> {PAYMENT_METHOD_LABELS[a.payment_method] || a.payment_method}</div>
                    </div>
                    {a.note && <div style={{ fontSize: 12, color: '#475569' }}>{a.note}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>

      {/* MODAL 1: MANUAL ACTIVATE / UPGRADE / RENEW */}
      {activateTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="platform-activate-modal">
          <div className="modal-card" style={{ maxWidth: 540 }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0b2142' }}>
                  تفعيل / ترقية / تجديد اشتراك
                </h3>
                <div style={{ fontSize: 12.5, color: '#64748b' }}>
                  {activateTarget.company.name} ({activateTarget.company.code})
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setActivateTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleActivateSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الباقة *</label>
                  <select
                    className="select"
                    value={actPlan}
                    onChange={(e) => setActPlan(e.target.value as 'BASIC' | 'PRO' | 'ENTERPRISE')}
                    data-testid="act-plan-select"
                  >
                    <option value="BASIC">الباقة الأساسية (1 فرع / 3 مستخدمين / بلا AI)</option>
                    <option value="PRO">الباقة الاحترافية (5 فروع / 15 مستخدماً / مع AI)</option>
                    <option value="ENTERPRISE">باقة الشركات (50 فرعاً / 200 مستخدم / AI متقدم)</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">المدة *</label>
                  <select
                    className="select"
                    value={actCycle}
                    onChange={(e) => {
                      const next = e.target.value as 'MONTHLY' | 'YEARLY' | 'CUSTOM';
                      setActCycle(next);
                      if (next === 'MONTHLY') setActMonths('1');
                      if (next === 'YEARLY') setActMonths('12');
                    }}
                    data-testid="act-cycle-select"
                  >
                    <option value="MONTHLY">شهري (1 شهر)</option>
                    <option value="YEARLY">سنوي (12 شهراً)</option>
                    <option value="CUSTOM">مدة مخصصة بالأشهر</option>
                  </select>
                </div>
              </div>

              {actCycle === 'CUSTOM' && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">عدد الأشهر</label>
                  <input type="number" min={1} max={60} className="input" value={actMonths} onChange={(e) => setActMonths(e.target.value)} />
                </div>
              )}

              <div className="alert" style={{ background: '#f0fdfa', borderColor: '#99f6e4', color: '#0f766e', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <CalendarClock size={16} />
                <span>تاريخ الانتهاء المحسوب: <strong dir="ltr">{calculatedExpiryPreview}</strong></span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">المبلغ المستلم</label>
                  <input type="number" min={0} step="any" className="input" dir="ltr" value={actAmount} onChange={(e) => setActAmount(e.target.value)} data-testid="act-amount-input" />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">العملة</label>
                  <select className="select" value={actCurrency} onChange={(e) => setActCurrency(e.target.value as 'IQD' | 'USD')}>
                    <option value="IQD">د.ع</option>
                    <option value="USD">$</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">طريقة الدفع اليدوية</label>
                  <select className="select" value={actMethod} onChange={(e) => setActMethod(e.target.value)} data-testid="act-method-select">
                    <option value="CASH">نقداً</option>
                    <option value="ZAINCASH">زين كاش</option>
                    <option value="MASTERCARD">ماستر كارد / كي كارد</option>
                    <option value="BANK_TRANSFER">تحويل بنكي</option>
                    <option value="OTHER">أخرى</option>
                  </select>
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة التدقيق</label>
                <textarea className="input" rows={2} value={actNote} onChange={(e) => setActNote(e.target.value)} placeholder="رقم وصل الدفع أو ملاحظة..." data-testid="act-note-input" />
              </div>

              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setActivateTarget(null)}>إلغاء</button>
                <button type="submit" className="btn-ref-teal" disabled={busy} data-testid="act-confirm-btn">
                  <CheckCircle2 size={15} /> تأكيد التفعيل وتوثيق السجل
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EXTEND DAYS */}
      {extendTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>تمديد أيام — {extendTarget.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setExtendTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleExtendSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                {['7', '14', '30'].map((d) => (
                  <button key={d} type="button" className={extendDays === d ? 'btn-ref-teal' : 'btn-ref-outline'} onClick={() => setExtendDays(d)}>
                    +{d} يوم
                  </button>
                ))}
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">عدد الأيام</label>
                <input type="number" min={1} max={365} className="input" value={extendDays} onChange={(e) => setExtendDays(e.target.value)} required />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة</label>
                <input className="input" value={extendNote} onChange={(e) => setExtendNote(e.target.value)} placeholder="سبب التمديد..." />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setExtendTarget(null)}>إلغاء</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>تأكيد التمديد</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: SUSPEND / REACTIVATE */}
      {suspendTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                {suspendTarget.status === 'SUSPENDED' ? 'إعادة تفعيل الاشتراك' : 'إيقاف اشتراك الشركة'}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setSuspendTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSuspendSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13.5, color: '#334155' }}>
                {suspendTarget.status === 'SUSPENDED'
                  ? `سيتم إعادة تفعيل شركة «${suspendTarget.name}» وفق تاريخ انتهاء اشتراكها الحالي.`
                  : `سيتم تحويل شركة «${suspendTarget.name}» إلى وضع الإيقاف (القراءة فقط) دون حذف أي بيانات.`}
              </p>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة / السبب</label>
                <input className="input" value={suspendNote} onChange={(e) => setSuspendNote(e.target.value)} placeholder="السبب..." />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setSuspendTarget(null)}>إلغاء</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>تأكيد</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: REJECT REQUEST */}
      {rejectTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>رفض طلب — {rejectTarget.company_name}</h3>
              <button type="button" className="icon-btn" onClick={() => setRejectTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleRejectSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة للعميل</label>
                <textarea className="input" rows={3} value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="سبب الرفض أو تعليمات التواصل..." />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setRejectTarget(null)}>إلغاء</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>تأكيد الرفض</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: COMPANY DETAIL CARD */}
      {detailData && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="platform-company-detail-modal">
          <div className="modal-card" style={{ maxWidth: 760 }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0b2142' }}>
                  بطاقة الشركة — {detailData.company.name}
                </h3>
                <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                  {detailData.company.code} • {detailData.company.owner_email}
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setDetailData(null)}><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>الباقة الحالية</div>
                  <strong style={{ color: '#0b2142' }}>{detailData.company.plan.name_ar}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>تاريخ الانتهاء</div>
                  <strong dir="ltr">{detailData.company.expires_at}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>الفروع</div>
                  <strong dir="ltr">{detailData.company.active_branches} / {detailData.company.max_branches}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>المستخدمون</div>
                  <strong dir="ltr">{detailData.company.active_users} / {detailData.company.max_users}</strong>
                </div>
              </div>

              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 800, color: '#0b2142' }}>
                  <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginInlineEnd: 6 }} />
                  سجل التفعيلات والتعديلات ({detailData.audit_entries.length})
                </h4>
                {detailData.audit_entries.length === 0 ? (
                  <p style={{ fontSize: 13, color: '#64748b' }}>لا توجد عمليات مسجلة لهذه الشركة.</p>
                ) : (
                  <div className="table-wrap" style={{ marginTop: 0 }}>
                    <table className="navy-table">
                      <thead>
                        <tr>
                          <th>التاريخ</th>
                          <th>الإجراء</th>
                          <th>الباقة</th>
                          <th>المبلغ</th>
                          <th>الدفع</th>
                          <th>المنفّذ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.audit_entries.map((a) => (
                          <tr key={a.id}>
                            <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(a.created_at)}</td>
                            <td>{ACTION_LABELS[a.action] || a.action}</td>
                            <td>{a.new_plan_name_ar}</td>
                            <td dir="ltr">
                              {Number(a.amount_received) > 0
                                ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)}`
                                : '—'}
                            </td>
                            <td>{PAYMENT_METHOD_LABELS[a.payment_method] || a.payment_method}</td>
                            <td>{a.actor_email || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-ref-outline" onClick={() => setDetailData(null)}>إغلاق</button>
              <button
                type="button"
                className="btn-ref-teal"
                onClick={() => {
                  const target = detailData.company;
                  setDetailData(null);
                  openActivateModal(target);
                }}
              >
                <Crown size={15} /> تفعيل / ترقية
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
