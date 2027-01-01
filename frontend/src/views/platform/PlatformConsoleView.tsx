import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  BellRing,
  Building2,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Crown,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { BrandLogo } from '../../components/BrandLogo';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { MoneyInput } from '../../components/MoneyInput';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { currencySymbol } from '../../utils/currency';
import { exportTableToExcel } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';
import {
  PlatformPlansSection,
  PlatformReportsSection,
  PlatformSettingsSection,
} from './PlatformSettingsAndReports';

type PlatformSectionId =
  | 'dashboard'
  | 'customers'
  | 'subscriptions'
  | 'requests'
  | 'notifications'
  | 'plans'
  | 'settings'
  | 'audit'
  | 'reports';

interface PlatformCompanyRow {
  id: string;
  name: string;
  code: string;
  phone: string;
  owner_name: string;
  owner_email: string;
  plan_code: string;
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
  is_active?: boolean;
  is_deleted?: boolean;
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
  requested_plan: string;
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

interface PlatformContactItem {
  id: string;
  name: string;
  company_name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  status: 'PENDING' | 'REPLIED' | 'COMPLETED' | 'RESOLVED' | 'REJECTED';
  replied_at: string | null;
  reply_channel: string;
  reply_subject: string;
  reply_body: string;
  completed_at: string | null;
  rating: number | null;
  rating_comment: string;
  rated_at: string | null;
  handled_by_email: string | null;
  handled_at: string | null;
  admin_note: string;
  ip_address: string;
  created_at: string;
}

interface PlatformNotificationItem {
  id: string;
  category:
    | 'NEW_CONTACT'
    | 'EXPIRING_SOON'
    | 'EXPIRED'
    | 'NEW_TRIAL'
    | 'SUBSCRIPTION_REQUEST'
    | 'NEW_COMPANY'
    | 'PAYMENT_ACTIVATION'
    | 'FAILED_ADMIN_LOGIN';
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER';
  title: string;
  message: string;
  target_section: PlatformSectionId;
  target_subtab: string;
  company_id: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

interface PlatformAuditItem {
  id: string;
  company_id: string | null;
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
  ip_address: string;
  note: string;
  created_at: string;
}

interface PlatformDashboardPayload {
  summary: {
    total_companies: number;
    active_count: number;
    trial_count: number;
    grace_count: number;
    expired_count: number;
    suspended_count: number;
    deleted_count?: number;
    paid_active_count?: number;
    complimentary_active_count?: number;
    pending_requests_count: number;
    pending_contacts_count?: number;
    monthly_recurring_iqd: string;
    yearly_recurring_iqd: string;
    collected_total_iqd: string;
  };
  revenue_chart: { month: string; revenue_iqd: string; activations: number }[];
  recent_customers: PlatformCompanyRow[];
  expiring_soon: PlatformCompanyRow[];
  pending_requests: PlatformRequestItem[];
  recent_audits: PlatformAuditItem[];
}

const SIDEBAR_META: { id: PlatformSectionId; icon: React.ReactNode; color: string }[] = [
  { id: 'dashboard', icon: <LayoutDashboard size={17} />, color: '#0d9488' },
  { id: 'customers', icon: <Users size={17} />, color: '#2563eb' },
  { id: 'subscriptions', icon: <CreditCard size={17} />, color: '#c99a3b' },
  { id: 'requests', icon: <BellRing size={17} />, color: '#d97706' },
  { id: 'notifications', icon: <Bell size={17} />, color: '#0284c7' },
  { id: 'plans', icon: <Layers size={17} />, color: '#7c3aed' },
  { id: 'settings', icon: <Settings size={17} />, color: '#0891b2' },
  { id: 'audit', icon: <FileCheck2 size={17} />, color: '#475569' },
  { id: 'reports', icon: <BarChart3 size={17} />, color: '#059669' },
];

const STATUS_CLS: Record<string, string> = {
  ACTIVE: 'pill-green',
  TRIAL: 'pill-blue',
  GRACE: 'pill-gold',
  EXPIRED: 'pill-red',
  SUSPENDED: 'pill-red',
  DELETED: 'pill-gray',
  PENDING: 'pill-gold',
  REPLIED: 'pill-blue',
  COMPLETED: 'pill-green',
  APPROVED: 'pill-green',
  RESOLVED: 'pill-green',
  REJECTED: 'pill-red',
};

function buildWhatsappReplyUrl(phone: string, text: string): string | null {
  let digits = (phone || '').replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = `964${digits.slice(1)}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function getPasswordStrength(pw: string): { score: number; color: string; labelKey: string } {
  if (!pw) return { score: 0, color: '#cbd5e1', labelKey: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  if (score <= 1) return { score: 1, color: '#dc2626', labelKey: 'platform.password.weak' };
  if (score <= 2) return { score: 2, color: '#d97706', labelKey: 'platform.password.medium' };
  return { score: 4, color: '#059669', labelKey: 'platform.password.strong' };
}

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

function addDaysFromBase(baseIso: string | null | undefined, days: number, isTrial: boolean): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let base = today;
  if (baseIso && !isTrial) {
    const parsed = new Date(baseIso);
    if (!Number.isNaN(parsed.getTime()) && parsed > today) {
      base = parsed;
    }
  }
  const out = new Date(base);
  out.setDate(out.getDate() + days);
  return out.toISOString().slice(0, 10);
}

export const PlatformConsoleView: React.FC = () => {
  const { t, dir, language } = useI18n();
  const { session, logout } = useAuth();

  const [activeSection, setActiveSection] = useState<PlatformSectionId>(() => {
    try {
      const saved = sessionStorage.getItem('ledar_platform_section') as PlatformSectionId | null;
      if (saved && ['dashboard', 'customers', 'subscriptions', 'requests', 'notifications', 'plans', 'settings', 'audit', 'reports'].includes(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'dashboard';
  });
  const [openTabs, setOpenTabs] = useState<PlatformSectionId[]>(() => {
    try {
      const saved = sessionStorage.getItem('ledar_platform_section') as PlatformSectionId | null;
      if (saved && saved !== 'dashboard' && ['customers', 'subscriptions', 'requests', 'notifications', 'plans', 'settings', 'audit', 'reports'].includes(saved)) {
        return ['dashboard', saved];
      }
    } catch {
      // ignore
    }
    return ['dashboard'];
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const [dash, setDash] = useState<PlatformDashboardPayload | null>(null);
  const [allCompanies, setAllCompanies] = useState<PlatformCompanyRow[]>([]);
  const [deletedCompanies, setDeletedCompanies] = useState<PlatformCompanyRow[]>([]);
  const [requests, setRequests] = useState<PlatformRequestItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [contactMessages, setContactMessages] = useState<PlatformContactItem[]>([]);
  const [pendingContactsCount, setPendingContactsCount] = useState(0);
  const [requestsSubTab, setRequestsSubTab] = useState<'subscriptions' | 'contacts'>(() => {
    try {
      return sessionStorage.getItem('ledar_platform_req_subtab') === 'contacts' ? 'contacts' : 'subscriptions';
    } catch {
      return 'subscriptions';
    }
  });
  const [contactStatusFilter, setContactStatusFilter] = useState('ALL');
  const [notifications, setNotifications] = useState<PlatformNotificationItem[]>([]);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifCatFilter, setNotifCatFilter] = useState('ALL');
  const [notifReadFilter, setNotifReadFilter] = useState<'ALL' | 'UNREAD' | 'READ'>('ALL');
  const notifWrapRef = useRef<HTMLDivElement | null>(null);
  const [auditEntries, setAuditEntries] = useState<PlatformAuditItem[]>([]);

  // Independent search & filter state per section!
  const [custSearch, setCustSearch] = useState('');
  const [custStatus, setCustStatus] = useState('ALL');
  const [custPlan, setCustPlan] = useState('ALL');
  const [custPage, setCustPage] = useState(1);

  const [subSearch, setSubSearch] = useState('');
  const [subStatus, setSubStatus] = useState('ALL');
  const [subPlan, setSubPlan] = useState('ALL');
  const [subExpiry, setSubExpiry] = useState('ALL');

  const [reqStatusFilter, setReqStatusFilter] = useState('ALL');

  const [auditSearch, setAuditSearch] = useState('');
  const [auditAction, setAuditAction] = useState('ALL');

  // Modals: Activate/Renew
  const [activateTarget, setActivateTarget] = useState<{
    company: { id: string; name: string; code: string; plan_code: string; expires_at?: string; is_trial?: boolean } | null;
    requestId?: string;
  } | null>(null);
  const [actSelectedCompanyId, setActSelectedCompanyId] = useState('');
  const [actPlan, setActPlan] = useState('PRO');
  const [actCycle, setActCycle] = useState<'MONTHLY' | 'YEARLY' | 'CUSTOM'>('MONTHLY');
  const [actMonths, setActMonths] = useState('1');
  const [actAmount, setActAmount] = useState('150000');
  const [actCurrency, setActCurrency] = useState<'IQD' | 'USD'>('IQD');
  const [actMethod, setActMethod] = useState('CASH');
  const [actNote, setActNote] = useState('');
  const [actConfirmFree, setActConfirmFree] = useState(false);

  // Modal: Add Customer
  const [addCustOpen, setAddCustOpen] = useState(false);
  const [ncCompany, setNcCompany] = useState('');
  const [ncOwner, setNcOwner] = useState('');
  const [ncEmail, setNcEmail] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncPassword, setNcPassword] = useState('');
  const [ncConfirmPassword, setNcConfirmPassword] = useState('');
  const [ncShowPass, setNcShowPass] = useState(false);
  const [ncConfirmFree, setNcConfirmFree] = useState(false);
  const [ncPlan, setNcPlan] = useState('PRO');
  const [ncCycle, setNcCycle] = useState<'TRIAL' | 'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [ncAmount, setNcAmount] = useState('150000');
  const [ncMethod, setNcMethod] = useState('CASH');
  const [ncNote, setNcNote] = useState('');

  // Modal: Edit Customer
  const [editCustTarget, setEditCustTarget] = useState<PlatformCompanyRow | null>(null);
  const [ecCompany, setEcCompany] = useState('');
  const [ecOwner, setEcOwner] = useState('');
  const [ecEmail, setEcEmail] = useState('');
  const [ecPhone, setEcPhone] = useState('');

  // Modal: Delete Customer
  const [deleteCustTarget, setDeleteCustTarget] = useState<PlatformCompanyRow | null>(null);
  const [deleteConfirmCode, setDeleteConfirmCode] = useState('');

  // Modals: Extend / Suspend / Reject / Detail
  const [extendTarget, setExtendTarget] = useState<PlatformCompanyRow | null>(null);
  const [extendDays, setExtendDays] = useState('14');
  const [extendNote, setExtendNote] = useState('');
  const [suspendTarget, setSuspendTarget] = useState<PlatformCompanyRow | null>(null);
  const [suspendNote, setSuspendNote] = useState('');
  const [rejectTarget, setRejectTarget] = useState<PlatformRequestItem | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [replyEmailTarget, setReplyEmailTarget] = useState<PlatformContactItem | null>(null);
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [whatsappConfirmTarget, setWhatsappConfirmTarget] = useState<{ msg: PlatformContactItem; greeting: string } | null>(null);
  const [finishTarget, setFinishTarget] = useState<PlatformContactItem | null>(null);
  const [finishSendEmail, setFinishSendEmail] = useState(true);
  const [detailData, setDetailData] = useState<{
    company: PlatformCompanyRow;
    audit_entries: PlatformAuditItem[];
    requests: PlatformRequestItem[];
  } | null>(null);

  const [busy, setBusy] = useState(false);

  const navigateSection = (id: PlatformSectionId) => {
    setActiveSection(id);
    setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setMobileMenuOpen(false);
    try {
      sessionStorage.setItem('ledar_platform_section', id);
    } catch {
      // ignore
    }
  };

  const switchRequestsSubTab = (sub: 'subscriptions' | 'contacts') => {
    setRequestsSubTab(sub);
    try {
      sessionStorage.setItem('ledar_platform_req_subtab', sub);
    } catch {
      // ignore
    }
  };

  const closeTab = (id: PlatformSectionId) => {
    if (id === 'dashboard') return;
    setOpenTabs((prev) => {
      const next = prev.filter((x) => x !== id);
      if (activeSection === id) setActiveSection(next[next.length - 1] || 'dashboard');
      return next;
    });
  };

  const handleToggleSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      setMobileMenuOpen((v) => !v);
    } else {
      setSidebarCollapsed((v) => !v);
    }
  };

  const loadAudit = useCallback(async () => {
    const params = new URLSearchParams();
    if (auditSearch.trim()) params.set('search', auditSearch.trim());
    if (auditAction !== 'ALL') params.set('action', auditAction);
    const aRes = await apiRequest<{ entries: PlatformAuditItem[] }>(`/api/v1/platform/audit/?${params.toString()}`);
    setAuditEntries(aRes.entries);
  }, [auditSearch, auditAction]);

  const loadRequests = useCallback(async () => {
    const q = reqStatusFilter !== 'ALL' ? `?status=${reqStatusFilter}` : '';
    const cq = contactStatusFilter !== 'ALL' ? `?status=${contactStatusFilter}` : '';
    const [rRes, mRes] = await Promise.all([
      apiRequest<{ pending_count: number; requests: PlatformRequestItem[] }>(`/api/v1/platform/requests/${q}`),
      apiRequest<{ pending_count: number; messages: PlatformContactItem[] }>(`/api/v1/platform/contacts/${cq}`),
    ]);
    setPendingCount(rRes.pending_count);
    setRequests(rRes.requests);
    setPendingContactsCount(mRes.pending_count);
    setContactMessages(mRes.messages);
  }, [reqStatusFilter, contactStatusFilter]);

  const loadNotifications = useCallback(async () => {
    try {
      const nRes = await apiRequest<{ unread_count: number; notifications: PlatformNotificationItem[] }>(
        '/api/v1/platform/notifications/'
      );
      setUnreadNotifs(nRes.unread_count || 0);
      setNotifications(nRes.notifications || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!notifOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(ev.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [notifOpen]);

  const handleClickNotification = async (n: PlatformNotificationItem) => {
    if (!n.is_read) {
      try {
        await apiRequest(`/api/v1/platform/notifications/${n.id}/read/`, { method: 'POST', silentToast: true });
        setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
        setUnreadNotifs((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    setNotifOpen(false);
    const sec: PlatformSectionId = n.target_section || 'dashboard';
    navigateSection(sec);
    if (sec === 'requests') {
      switchRequestsSubTab(n.target_subtab === 'contacts' ? 'contacts' : 'subscriptions');
    }
  };

  const handleMarkAllNotifsRead = async () => {
    try {
      await apiRequest('/api/v1/platform/notifications/read-all/', { method: 'POST', silentToast: true });
      setNotifications((prev) => prev.map((x) => ({ ...x, is_read: true })));
      setUnreadNotifs(0);
    } catch {
      // ignore
    }
  };

  const handleClearAllNotifs = async () => {
    try {
      await apiRequest('/api/v1/platform/notifications/clear/', { method: 'DELETE', silentToast: true });
      setNotifications([]);
      setUnreadNotifs(0);
    } catch {
      // ignore
    }
  };

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        apiRequest<PlatformDashboardPayload>('/api/v1/platform/dashboard/'),
        apiRequest<{ companies: PlatformCompanyRow[] }>('/api/v1/platform/companies/'),
        apiRequest<{ companies: PlatformCompanyRow[] }>('/api/v1/platform/companies/?status=DELETED'),
        loadRequests(),
        loadAudit(),
        loadNotifications(),
      ]);
      if (results[0].status === 'fulfilled') {
        setDash(results[0].value);
        setPendingCount(results[0].value.summary.pending_requests_count);
        setPendingContactsCount(results[0].value.summary.pending_contacts_count || 0);
      }
      if (results[1].status === 'fulfilled') setAllCompanies(results[1].value.companies);
      if (results[2].status === 'fulfilled') setDeletedCompanies(results[2].value.companies);
    } catch (err) {
      emitToast({
        kind: 'error',
        title: t('common.error'),
        message: err instanceof ApiError ? err.message : t('common.error'),
      });
    } finally {
      setLoading(false);
    }
  }, [loadRequests, loadAudit, loadNotifications, t]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Filtered Customers + Pagination (10 per page)
  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    const source = custStatus === 'DELETED' ? deletedCompanies : allCompanies;
    return source.filter((c) => {
      if (custStatus !== 'ALL' && custStatus !== 'DELETED' && c.status !== custStatus) return false;
      if (custPlan !== 'ALL' && c.plan_code !== custPlan) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.owner_name || '').toLowerCase().includes(q) ||
        (c.owner_email || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
      );
    });
  }, [allCompanies, deletedCompanies, custSearch, custStatus, custPlan]);

  const PAGE_SIZE = 10;
  const totalCustPages = Math.max(1, Math.ceil(filteredCustomers.length / PAGE_SIZE));
  const pagedCustomers = filteredCustomers.slice((custPage - 1) * PAGE_SIZE, custPage * PAGE_SIZE);

  // Filtered Subscriptions (completely independent search!)
  const filteredSubs = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return allCompanies.filter((c) => {
      if (subStatus !== 'ALL' && c.status !== subStatus) return false;
      if (subPlan !== 'ALL' && c.plan_code !== subPlan) return false;
      if (subExpiry === 'EXPIRING_7' && !(c.days_remaining >= 0 && c.days_remaining <= 7)) return false;
      if (subExpiry === 'EXPIRING_30' && !(c.days_remaining >= 0 && c.days_remaining <= 30)) return false;
      if (subExpiry === 'EXPIRED' && !(c.days_remaining < 0)) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q);
    });
  }, [allCompanies, subSearch, subStatus, subPlan, subExpiry]);

  const getPlanPrice = (planCode: string, cycle: string) => {
    if (cycle === 'TRIAL') return '0';
    if (planCode === 'BASIC') return cycle === 'YEARLY' ? '500000' : '50000';
    if (planCode === 'ENTERPRISE') return cycle === 'YEARLY' ? '4000000' : '400000';
    return cycle === 'YEARLY' ? '1500000' : '150000';
  };

  const openActivateModal = (
    company: { id: string; name: string; code: string; plan_code: string; expires_at?: string; is_trial?: boolean } | null,
    prefillPlan?: string,
    prefillCycle: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
    requestId?: string
  ) => {
    const p = prefillPlan || company?.plan_code || 'PRO';
    setActivateTarget({ company, requestId });
    setActSelectedCompanyId(company?.id || allCompanies[0]?.id || '');
    setActPlan(p);
    setActCycle(prefillCycle);
    setActMonths(prefillCycle === 'YEARLY' ? '12' : '1');
    setActAmount(getPlanPrice(p, prefillCycle));
    setActCurrency('IQD');
    setActMethod('CASH');
    setActNote('');
    setActConfirmFree(false);
  };

  const activeCompanyForModal = useMemo(() => {
    if (activateTarget?.company) return activateTarget.company;
    return allCompanies.find((c) => c.id === actSelectedCompanyId) || null;
  }, [activateTarget, allCompanies, actSelectedCompanyId]);

  const calculatedExpiryPreview = useMemo(() => {
    const days = actCycle === 'YEARLY' ? 365 : Math.max(1, parseInt(actMonths || '1', 10) || 1) * 30;
    return addDaysFromBase(activeCompanyForModal?.expires_at, days, Boolean(activeCompanyForModal?.is_trial));
  }, [actCycle, actMonths, activeCompanyForModal]);

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = activateTarget?.company?.id || actSelectedCompanyId;
    if (!targetId) return;
    if (Number(actAmount || 0) === 0 && !actConfirmFree) {
      emitToast({ kind: 'warning', title: t('platform.customers.freeWarningTitle'), message: t('platform.customers.freeWarningDesc') });
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${targetId}/activate/`, {
        method: 'POST',
        silentToast: true,
        body: {
          plan_code: actPlan,
          billing_cycle: actCycle,
          duration_months: actCycle === 'YEARLY' ? 12 : actCycle === 'MONTHLY' ? 1 : Number(actMonths || 1),
          amount_received: actAmount || '0',
          currency: actCurrency,
          payment_method: actMethod,
          note: actNote.trim(),
          request_id: activateTarget?.requestId,
        },
      });
      emitToast({
        kind: 'success',
        title: t('platform.actions.ACTIVATE'),
        message: `${activeCompanyForModal?.name || ''} — ${calculatedExpiryPreview}`,
      });
      setActivateTarget(null);
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ncPassword !== ncConfirmPassword) {
      emitToast({ kind: 'error', title: t('common.error'), message: t('platform.password.mismatch') });
      return;
    }
    const isZeroPaid = ncCycle !== 'TRIAL' && Number(ncAmount || 0) === 0;
    if (isZeroPaid && !ncConfirmFree) {
      emitToast({ kind: 'warning', title: t('platform.customers.freeWarningTitle'), message: t('platform.customers.freeWarningDesc') });
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/v1/platform/customers/', {
        method: 'POST',
        silentToast: true,
        body: {
          company_name: ncCompany.trim(),
          owner_name: ncOwner.trim(),
          email: ncEmail.trim(),
          phone: ncPhone.trim(),
          password: ncPassword,
          plan_code: ncPlan,
          billing_cycle: ncCycle,
          duration_months: ncCycle === 'YEARLY' ? 12 : 1,
          amount_received: ncCycle === 'TRIAL' ? '0' : ncAmount || '0',
          currency: 'IQD',
          payment_method: ncCycle === 'TRIAL' ? 'NONE' : ncMethod,
          note: ncNote.trim(),
        },
      });
      emitToast({ kind: 'success', title: t('platform.actions.CUSTOMER_CREATED'), message: `${ncOwner.trim()} — ${ncCompany.trim()}` });
      setAddCustOpen(false);
      setNcCompany('');
      setNcOwner('');
      setNcEmail('');
      setNcPhone('');
      setNcPassword('');
      setNcConfirmPassword('');
      setNcConfirmFree(false);
      setNcNote('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreCustomer = async (c: PlatformCompanyRow) => {
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${c.id}/restore/`, {
        method: 'POST',
        silentToast: true,
      });
      emitToast({ kind: 'success', title: t('platform.actions.CUSTOMER_RESTORED'), message: c.name.replace('[محذوفة] ', '') });
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleContactAction = async (msg: PlatformContactItem, action: 'RESOLVE' | 'REJECT') => {
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/contacts/${msg.id}/handle/`, {
        method: 'POST',
        silentToast: true,
        body: { action },
      });
      emitToast({
        kind: 'success',
        title: action === 'RESOLVE' ? t('platform.contacts.resolvedToast') : t('platform.contacts.rejectedToast'),
        message: msg.name,
      });
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteContact = async (msgId: string) => {
    try {
      await apiRequest(`/api/v1/platform/contacts/${msgId}/`, { method: 'DELETE', silentToast: true });
      emitToast({ kind: 'delete', title: t('platform.requests.delete'), message: '' });
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const handleWhatsappReply = (m: PlatformContactItem) => {
    const snippet = m.message.length > 220 ? `${m.message.slice(0, 220)}…` : m.message;
    const greeting = t('platform.contacts.whatsappGreeting', { name: m.name, message: snippet });
    const waUrl = buildWhatsappReplyUrl(m.phone, greeting);
    if (!waUrl) {
      emitToast({ kind: 'warning', title: t('common.error'), message: t('platform.contacts.noPhone') });
      return;
    }
    window.open(waUrl, '_blank', 'noopener,noreferrer');
    // Do NOT auto-mark as REPLIED until owner explicitly confirms sending!
    setWhatsappConfirmTarget({ msg: m, greeting });
  };

  const confirmWhatsappSent = async () => {
    if (!whatsappConfirmTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/contacts/${whatsappConfirmTarget.msg.id}/reply/`, {
        method: 'POST',
        silentToast: true,
        body: { channel: 'WHATSAPP', reply_body: whatsappConfirmTarget.greeting },
      });
      emitToast({
        kind: 'success',
        title: t('platform.contacts.repliedToast'),
        message: `${whatsappConfirmTarget.msg.name} (WhatsApp)`,
      });
      setWhatsappConfirmTarget(null);
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const openFinishModal = (m: PlatformContactItem) => {
    setFinishTarget(m);
    setFinishSendEmail(Boolean(m.email));
  };

  const handleConfirmFinishContact = async () => {
    if (!finishTarget) return;
    setBusy(true);
    try {
      const res = await apiRequest<PlatformContactItem & { rating_url?: string; email_sent?: boolean }>(
        `/api/v1/platform/contacts/${finishTarget.id}/finish/`,
        {
          method: 'POST',
          silentToast: true,
          body: {
            base_url: typeof window !== 'undefined' ? window.location.origin : '',
            send_email: finishSendEmail && Boolean(finishTarget.email),
            confirm_sent: true,
          },
        }
      );
      emitToast({
        kind: 'success',
        title: t('platform.contacts.finishedToast'),
        message: `${finishTarget.name}${res.email_sent ? ' • ' + t('platform.contacts.emailSentNote') : ''}`,
      });
      setFinishTarget(null);
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const openEmailReplyModal = (m: PlatformContactItem) => {
    setReplyEmailTarget(m);
    setReplySubject(
      m.subject
        ? `${t('platform.contacts.rePrefix')} ${m.subject}`
        : `${t('platform.contacts.rePrefix')} LEDAR | ليدار`
    );
    setReplyBody('');
  };

  const handleSendEmailReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyEmailTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/contacts/${replyEmailTarget.id}/reply/`, {
        method: 'POST',
        silentToast: true,
        body: {
          channel: 'EMAIL',
          reply_subject: replySubject.trim(),
          reply_body: replyBody.trim(),
        },
      });
      emitToast({
        kind: 'success',
        title: t('platform.contacts.repliedToast'),
        message: `${replyEmailTarget.name} (${replyEmailTarget.email})`,
      });
      setReplyEmailTarget(null);
      setReplyBody('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleEditCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCustTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${editCustTarget.id}/`, {
        method: 'PATCH',
        silentToast: true,
        body: {
          company_name: ecCompany.trim(),
          owner_name: ecOwner.trim(),
          owner_email: ecEmail.trim(),
          phone: ecPhone.trim(),
        },
      });
      emitToast({ kind: 'success', title: t('platform.actions.CUSTOMER_UPDATED'), message: ecCompany.trim() });
      setEditCustTarget(null);
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteCustTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${deleteCustTarget.id}/`, {
        method: 'DELETE',
        silentToast: true,
        body: { confirm_code: deleteConfirmCode.trim() },
      });
      emitToast({ kind: 'delete', title: t('platform.actions.CUSTOMER_DELETED'), message: deleteCustTarget.name });
      setDeleteCustTarget(null);
      setDeleteConfirmCode('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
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
        silentToast: true,
        body: { days: Number(extendDays || 7), note: extendNote.trim() },
      });
      emitToast({ kind: 'success', title: t('platform.actions.EXTEND'), message: `${extendTarget.name} (+${extendDays})` });
      setExtendTarget(null);
      setExtendNote('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleSuspendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    const isSusp = suspendTarget.status === 'SUSPENDED';
    setBusy(true);
    try {
      await apiRequest(`/api/v1/platform/companies/${suspendTarget.id}/suspend/`, {
        method: 'POST',
        silentToast: true,
        body: { action: isSusp ? 'REACTIVATE' : 'SUSPEND', note: suspendNote.trim() },
      });
      emitToast({
        kind: 'success',
        title: isSusp ? t('platform.actions.REACTIVATE') : t('platform.actions.SUSPEND'),
        message: suspendTarget.name,
      });
      setSuspendTarget(null);
      setSuspendNote('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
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
        silentToast: true,
        body: { admin_note: rejectNote.trim() },
      });
      emitToast({ kind: 'success', title: t('platform.actions.REQUEST_REJECTED'), message: rejectTarget.company_name });
      setRejectTarget(null);
      setRejectNote('');
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRequest = async (reqId: string) => {
    try {
      await apiRequest(`/api/v1/platform/requests/${reqId}/`, { method: 'DELETE', silentToast: true });
      emitToast({ kind: 'delete', title: t('platform.requests.delete'), message: '' });
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const handleArchiveFinishedRequests = async () => {
    try {
      const res = await apiRequest<{ archived_count: number }>('/api/v1/platform/requests/archive-finished/', {
        method: 'POST',
        silentToast: true,
      });
      emitToast({ kind: 'success', title: t('platform.requests.archiveFinished'), message: `${res.archived_count}` });
      await refreshAll();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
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
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const getPlanDisplayName = (p: { name_ar?: string; name_en?: string; name_ckb?: string; code?: string }) =>
    (language === 'en' ? p.name_en : language === 'ckb' ? p.name_ckb : p.name_ar) || p.code || '';

  const exportCustomersExcel = () => {
    exportTableToExcel(
      'ledar-platform-customers',
      ['العميل', 'الشركة', 'الرمز', 'البريد', 'الهاتف', 'الباقة', 'الحالة', 'تاريخ الانتهاء', 'الفروع', 'المستخدمون'],
      filteredCustomers.map((c) => [
        c.owner_name,
        c.name,
        c.code,
        c.owner_email,
        c.phone,
        getPlanDisplayName(c.plan),
        t(`platform.status.${c.status}`),
        c.expires_at,
        `${c.active_branches}/${c.max_branches}`,
        `${c.active_users}/${c.max_users}`,
      ])
    );
  };

  const exportAuditExcel = () => {
    exportTableToExcel(
      'ledar-platform-audit-log',
      ['التاريخ', 'الشركة', 'العملية', 'المنفّذ', 'الباقة', 'المبلغ', 'طريقة الدفع', 'IP', 'ملاحظة'],
      auditEntries.map((a) => [
        formatDateTimeShort(a.created_at),
        a.company_name,
        t(`platform.actions.${a.action}`),
        a.actor_name || a.actor_email || '',
        a.new_plan_name_ar,
        a.amount_received,
        t(`platform.paymentMethods.${a.payment_method}`),
        a.ip_address || '',
        a.note,
      ])
    );
  };

  const dashChartMax = Math.max(1, ...(dash?.revenue_chart || []).map((x) => Number(x.revenue_iqd || 0)));

  return (
    <div
      className={`platform-app-layout ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}
      dir={dir}
      lang={language}
      data-testid="platform-console-view"
    >
      {mobileMenuOpen && (
        <div className="platform-sidebar-backdrop" onClick={() => setMobileMenuOpen(false)} />
      )}

      {/* Collapsible Executive Platform Sidebar */}
      <aside className={`platform-sidebar ${mobileMenuOpen ? 'is-open' : ''}`} data-testid="platform-sidebar">
        <div className="platform-sidebar-head">
          <div className="platform-sidebar-logo-wrap">
            <BrandLogo variant="dark" />
          </div>
          <div className="platform-owner-pill">
            <Crown size={13} color="#c99a3b" />
            <span>{t('platform.ownerBadge')}</span>
          </div>
        </div>

        <nav className="platform-sidebar-nav" aria-label={t('platform.consoleTitle')}>
          {SIDEBAR_META.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`platform-nav-item ${isActive ? 'active' : ''}`}
                onClick={() => navigateSection(item.id)}
                data-testid={`platform-nav-${item.id}`}
              >
                <span className="platform-nav-icon" style={{ backgroundColor: isActive ? item.color : 'rgba(255,255,255,0.08)' }}>
                  {item.icon}
                </span>
                <span className="platform-nav-label">{t(`platform.nav.${item.id}`)}</span>
                {item.id === 'requests' && (pendingCount + pendingContactsCount) > 0 && (
                  <span className="platform-tab-badge" style={{ marginInlineStart: 'auto' }}>{pendingCount + pendingContactsCount}</span>
                )}
                {item.id === 'notifications' && unreadNotifs > 0 && (
                  <span className="platform-tab-badge" style={{ marginInlineStart: 'auto', background: '#dc2626' }}>{unreadNotifs}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="platform-sidebar-foot">
          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#ffffff' }}>
            {session?.user?.full_name || t('platform.ownerDefaultName')}
          </div>
          <div style={{ fontSize: 11.5, color: '#94a3b8' }} dir="ltr">{session?.user?.email}</div>
          <button
            type="button"
            className="landing-btn-outline"
            style={{ width: '100%', justifyContent: 'center', marginTop: 10 }}
            onClick={() => void logout()}
            data-testid="platform-logout-btn"
          >
            <LogOut size={15} />
            <span>{t('platform.logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="platform-workspace">
        <header className="platform-workspace-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className="btn-ref-outline platform-menu-toggle-btn"
              onClick={handleToggleSidebar}
              aria-label={t('platform.toggleSidebar')}
              title={t('platform.toggleSidebar')}
              data-testid="platform-sidebar-toggle-btn"
            >
              <Menu size={18} color="#0b2142" />
            </button>
            <div>
              <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{t('platform.consoleTitle')}</div>
              <h1 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: '#0b2142' }}>
                {t(`platform.nav.${activeSection}`)}
              </h1>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* Platform Notifications Bell & Dropdown */}
            <div ref={notifWrapRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn-ref-outline"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) void loadNotifications();
                }}
                aria-label={t('platform.notifications.title')}
                title={t('platform.notifications.title')}
                data-testid="platform-notifications-bell"
                style={{ position: 'relative', padding: '7px 10px' }}
              >
                <Bell size={17} color="#0b2142" />
                <span
                  data-testid="platform-notifications-badge"
                  style={{
                    position: 'absolute',
                    top: -5,
                    insetInlineEnd: -5,
                    minWidth: 19,
                    height: 19,
                    padding: '0 5px',
                    borderRadius: 999,
                    background: unreadNotifs > 0 ? '#dc2626' : '#64748b',
                    color: '#ffffff',
                    fontSize: 11,
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '2px solid #ffffff',
                  }}
                >
                  {unreadNotifs > 99 ? '99+' : unreadNotifs}
                </span>
              </button>

              {notifOpen && (
                <div
                  data-testid="platform-notifications-dropdown"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    insetInlineEnd: 0,
                    width: 'min(390px, calc(100vw - 24px))',
                    background: '#ffffff',
                    borderRadius: 14,
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 18px 48px rgba(11, 33, 66, 0.22)',
                    zIndex: 1200,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      background: '#0b2142',
                      color: '#ffffff',
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <BellRing size={16} color="#c99a3b" />
                      <strong style={{ fontSize: 14 }}>{t('platform.notifications.title')}</strong>
                      <span className="pill-badge pill-gold" style={{ fontSize: 11 }}>
                        {t('platform.notifications.unreadCount', { count: unreadNotifs })}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {unreadNotifs > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllNotifsRead()}
                          title={t('platform.notifications.markAllRead')}
                          data-testid="platform-notifs-mark-all-read"
                          style={{
                            background: 'rgba(255,255,255,0.12)',
                            border: 'none',
                            color: '#ffffff',
                            borderRadius: 8,
                            padding: '4px 8px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <CheckCheck size={13} /> {t('platform.notifications.markAllRead')}
                        </button>
                      )}
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleClearAllNotifs()}
                          title={t('platform.notifications.clearAll')}
                          data-testid="platform-notifs-clear-all"
                          style={{
                            background: 'rgba(220, 38, 38, 0.25)',
                            border: 'none',
                            color: '#fecaca',
                            borderRadius: 8,
                            padding: '4px 7px',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Trash2 size={13} /> {t('platform.notifications.clearAll')}
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ maxHeight: 400, overflowY: 'auto' }}>
                    {notifications.length === 0 ? (
                      <div style={{ padding: 28, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                        {t('platform.notifications.empty')}
                      </div>
                    ) : (
                      notifications.map((n) => {
                        const iconBg =
                          n.severity === 'DANGER'
                            ? '#fee2e2'
                            : n.severity === 'WARNING'
                            ? '#fef3c7'
                            : n.severity === 'SUCCESS'
                            ? '#d1fae5'
                            : '#e0f2fe';
                        const iconColor =
                          n.severity === 'DANGER'
                            ? '#dc2626'
                            : n.severity === 'WARNING'
                            ? '#d97706'
                            : n.severity === 'SUCCESS'
                            ? '#059669'
                            : '#0369a1';
                        const catIcon =
                          n.category === 'NEW_CONTACT' ? <Mail size={15} /> :
                          n.category === 'FAILED_ADMIN_LOGIN' ? <ShieldAlert size={15} /> :
                          n.category === 'PAYMENT_ACTIVATION' ? <CreditCard size={15} /> :
                          n.category === 'EXPIRING_SOON' || n.category === 'EXPIRED' ? <AlertTriangle size={15} /> :
                          n.category === 'SUBSCRIPTION_REQUEST' ? <BellRing size={15} /> :
                          <Building2 size={15} />;

                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => void handleClickNotification(n)}
                            data-testid={`platform-notif-item-${n.category}`}
                            style={{
                              width: '100%',
                              textAlign: 'start',
                              background: n.is_read ? '#ffffff' : '#f0f9ff',
                              border: 'none',
                              borderBottom: '1px solid #f1f5f9',
                              padding: '11px 14px',
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 10,
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 9,
                                background: iconBg,
                                color: iconColor,
                                display: 'grid',
                                placeItems: 'center',
                                flexShrink: 0,
                                marginTop: 2,
                              }}
                            >
                              {catIcon}
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                <strong style={{ fontSize: 12.5, color: '#0b2142' }}>{n.title}</strong>
                                <span
                                  className={`pill-badge ${n.is_read ? 'pill-gray' : 'pill-blue'}`}
                                  style={{ fontSize: 10, padding: '2px 7px', flexShrink: 0 }}
                                >
                                  {n.is_read ? t('platform.notifications.readBadge') : t('platform.notifications.unreadBadge')}
                                </span>
                              </div>
                              <div style={{ fontSize: 12, color: '#475569', marginTop: 2, lineHeight: 1.5 }}>{n.message}</div>
                              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }} dir="ltr">
                                {formatDateTimeShort(n.created_at)}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div style={{ padding: '10px 14px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', textAlign: 'center' }}>
                    <button
                      type="button"
                      className="btn-ref-teal"
                      style={{ width: '100%', justifyContent: 'center', padding: '7px 12px', fontSize: 12.5 }}
                      onClick={() => {
                        setNotifOpen(false);
                        navigateSection('notifications');
                      }}
                      data-testid="open-full-notifications-center-btn"
                    >
                      <Bell size={14} /> {t('platform.notifications.openCenter')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button type="button" className="btn-ref-outline" onClick={() => void refreshAll()} disabled={loading}>
              <RefreshCw size={14} />
              <span>{t('platform.refresh')}</span>
            </button>
            <LanguageSwitcher />
          </div>
        </header>

        {/* Open Tabs Bar */}
        <div className="platform-open-tabs">
          {openTabs.map((tid) => (
            <div
              key={tid}
              className={`platform-open-tab ${activeSection === tid ? 'active' : ''}`}
              onClick={() => setActiveSection(tid)}
            >
              <span>{t(`platform.nav.${tid}`)}</span>
              {tid !== 'dashboard' && (
                <button
                  type="button"
                  className="platform-open-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tid);
                  }}
                  aria-label={t('platform.common.close')}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Main Content */}
        <main className="platform-content-body">
          {(pendingCount + pendingContactsCount) > 0 && activeSection !== 'requests' && (
            <div className="platform-pending-alert" data-testid="platform-pending-requests-alert">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <BellRing size={19} color="#b45309" />
                <strong>{t('platform.pendingBanner', { count: pendingCount + pendingContactsCount })}</strong>
              </div>
              <button type="button" className="btn-ref-teal" onClick={() => navigateSection('requests')}>
                {t('platform.reviewRequests')} ({pendingCount + pendingContactsCount})
              </button>
            </div>
          )}

          {/* SECTION 1: EXECUTIVE DASHBOARD */}
          {activeSection === 'dashboard' && dash && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="platform-dashboard-section">
              <div className="platform-dash-hero">
                <div>
                  <div className="platform-dash-hero-eyebrow">
                    <Crown size={14} color="#c99a3b" />
                    <span>{t('platform.dash.eyebrow')}</span>
                  </div>
                  <h2>{t('platform.dash.welcome', { name: session?.user?.full_name || t('platform.ownerDefaultName') })}</h2>
                  <p>{t('platform.dash.subtitle')}</p>
                </div>
                <div className="platform-dash-hero-actions">
                  <button type="button" className="landing-btn-gold" onClick={() => setAddCustOpen(true)}>
                    <UserPlus size={15} /> {t('platform.customers.addCustomer')}
                  </button>
                  <button type="button" className="landing-btn-outline" onClick={() => navigateSection('plans')}>
                    <Layers size={15} /> {t('platform.nav.plans')}
                  </button>
                </div>
              </div>

              <div className="platform-kpi-grid-6">
                <div className="platform-kpi-card" style={{ borderTopColor: '#0b2142' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Building2 size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.totalCompanies')}</span>
                    <span className="sales-pro-kpi-value" data-testid="kpi-total-companies">{dash.summary.total_companies}</span>
                  </div>
                </div>
                <div className="platform-kpi-card" style={{ borderTopColor: '#059669' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><CheckCircle2 size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.activeCompanies')}</span>
                    <span className="sales-pro-kpi-value">{dash.summary.active_count}</span>
                    {(dash.summary.complimentary_active_count ?? 0) > 0 && (
                      <span style={{ fontSize: 11, color: '#64748b', fontWeight: 700 }} data-testid="kpi-complimentary-note">
                        {t('platform.dash.complimentaryNote', {
                          paid: dash.summary.paid_active_count ?? 0,
                          free: dash.summary.complimentary_active_count ?? 0,
                        })}
                      </span>
                    )}
                  </div>
                </div>
                <div className="platform-kpi-card" style={{ borderTopColor: '#2563eb' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><Clock size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.trialCompanies')}</span>
                    <span className="sales-pro-kpi-value">{dash.summary.trial_count}</span>
                  </div>
                </div>
                <div className="platform-kpi-card" style={{ borderTopColor: '#dc2626' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><ShieldAlert size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.expiredSuspended')}</span>
                    <span className="sales-pro-kpi-value">{dash.summary.expired_count + dash.summary.suspended_count}</span>
                  </div>
                </div>
                <div className="platform-kpi-card" style={{ borderTopColor: '#0d9488' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><CreditCard size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.monthlyRevenue')}</span>
                    <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 16 }}>
                      {formatDecimalString(dash.summary.monthly_recurring_iqd, true)} {currencySymbol('IQD')}
                    </span>
                  </div>
                </div>
                <div className="platform-kpi-card" style={{ borderTopColor: '#c99a3b' }}>
                  <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><Crown size={18} /></span>
                  <div className="sales-pro-kpi-meta">
                    <span className="sales-pro-kpi-label">{t('platform.dash.yearlyRevenue')}</span>
                    <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 16 }}>
                      {formatDecimalString(dash.summary.collected_total_iqd, true)} {currencySymbol('IQD')}
                    </span>
                    <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                      {t('platform.dash.collectedOnlyHint')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Revenue & Activations Chart */}
              {(dash.revenue_chart || []).length > 0 && (
                <div className="ref-card ref-card-pad">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h3 className="card-title" style={{ margin: 0 }}>{t('platform.dash.revenueChartTitle')}</h3>
                    <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => navigateSection('reports')}>
                      {t('platform.nav.reports')}
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, height: 160, paddingTop: 18 }}>
                    {dash.revenue_chart.map((bar) => {
                      const val = Number(bar.revenue_iqd || 0);
                      const pct = Math.max(10, Math.round((val / dashChartMax) * 100));
                      return (
                        <div key={bar.month} style={{ flex: '1 1 70px', maxWidth: 110, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, height: '100%', justifyContent: 'flex-end' }}>
                          <span dir="ltr" style={{ fontSize: 11, fontWeight: 800, color: '#0b2142' }}>
                            {formatDecimalString(bar.revenue_iqd, true)}
                          </span>
                          <div
                            style={{
                              width: '100%',
                              maxWidth: 44,
                              height: `${pct}%`,
                              borderRadius: '8px 8px 0 0',
                              background: 'linear-gradient(180deg, #0d9488 0%, #0b2142 100%)',
                            }}
                          />
                          <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{bar.month}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
                {/* Recent Operations -> opens AUDIT */}
                <div className="ref-card">
                  <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--ledar-border)' }}>
                    <h3 className="card-title" style={{ margin: 0 }}>{t('platform.dash.recentOps')}</h3>
                    <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => navigateSection('audit')} data-testid="dash-recent-ops-all-btn">
                      {t('platform.dash.viewAll')}
                    </button>
                  </div>
                  <div className="ref-card-pad">
                    {dash.recent_audits.length === 0 ? (
                      <div style={{ color: '#64748b', fontSize: 13 }}>{t('platform.dash.noOps')}</div>
                    ) : (
                      dash.recent_audits.slice(0, 6).map((a) => (
                        <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f1f5f9', gap: 8 }}>
                          <div>
                            <strong style={{ fontSize: 13, color: '#0b2142' }}>{a.company_name}</strong>
                            <div style={{ fontSize: 11.5, color: '#64748b' }}>{t(`platform.actions.${a.action}`)} • {a.new_plan_name_ar}</div>
                          </div>
                          <span dir="ltr" style={{ fontSize: 12, fontWeight: 700, color: '#059669' }}>
                            {Number(a.amount_received) > 0 ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)}` : a.new_expires_at || '—'}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Newest Customers */}
                <div className="ref-card">
                  <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--ledar-border)' }}>
                    <h3 className="card-title" style={{ margin: 0 }}>{t('platform.dash.recentCustomers')}</h3>
                    <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => navigateSection('customers')}>
                      {t('platform.dash.viewAll')}
                    </button>
                  </div>
                  <div className="ref-card-pad">
                    {(dash.recent_customers || []).slice(0, 6).map((c) => (
                      <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f1f5f9', gap: 8 }}>
                        <div>
                          <strong style={{ fontSize: 13, color: '#0b2142' }}>{c.owner_name || c.name}</strong>
                          <div style={{ fontSize: 11.5, color: '#64748b' }}>{c.name} • {getPlanDisplayName(c.plan)}</div>
                        </div>
                        <span className={`pill-badge ${STATUS_CLS[c.status] || 'pill-gray'}`}>{t(`platform.status.${c.status}`)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Expiring Soon */}
                <div className="ref-card">
                  <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--ledar-border)' }}>
                    <h3 className="card-title" style={{ margin: 0 }}>
                      <AlertTriangle size={15} color="#d97706" style={{ verticalAlign: 'middle', marginInlineEnd: 6 }} />
                      {t('platform.dash.expiringSoon')} ({dash.expiring_soon.length})
                    </h3>
                    <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => navigateSection('subscriptions')}>
                      {t('platform.dash.viewAll')}
                    </button>
                  </div>
                  <div className="ref-card-pad">
                    {dash.expiring_soon.length === 0 ? (
                      <div style={{ color: '#64748b', fontSize: 13 }}>{t('platform.dash.noExpiring')}</div>
                    ) : (
                      dash.expiring_soon.map((c) => (
                        <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                          <div>
                            <strong style={{ color: '#0b2142', fontSize: 13 }}>{c.name}</strong>
                            <div style={{ fontSize: 11.5, color: '#64748b' }}>{c.expires_at} ({c.days_remaining} {t('platform.common.days')})</div>
                          </div>
                          <button type="button" className="btn-ref-teal" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => openActivateModal(c)}>
                            {t('platform.subscriptions.activateRenew')}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 2: CUSTOMERS MANAGEMENT */}
          {activeSection === 'customers' && (
            <div className="ref-card" data-testid="platform-customers-section">
              <div className="ref-card-pad" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ledar-border)' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: '1 1 320px' }}>
                  <div style={{ position: 'relative', flex: '1 1 200px' }}>
                    <Search size={15} style={{ position: 'absolute', insetInlineStart: 12, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
                    <input
                      className="input"
                      style={{ paddingInlineStart: 36 }}
                      value={custSearch}
                      onChange={(e) => { setCustSearch(e.target.value); setCustPage(1); }}
                      placeholder={t('platform.customers.searchPlaceholder')}
                      data-testid="customers-search-input"
                    />
                  </div>
                  <select className="select" style={{ width: 165 }} value={custStatus} onChange={(e) => { setCustStatus(e.target.value); setCustPage(1); }} data-testid="customers-status-filter">
                    <option value="ALL">{t('platform.common.allStatuses')}</option>
                    <option value="ACTIVE">{t('platform.status.ACTIVE')}</option>
                    <option value="TRIAL">{t('platform.status.TRIAL')}</option>
                    <option value="GRACE">{t('platform.status.GRACE')}</option>
                    <option value="EXPIRED">{t('platform.status.EXPIRED')}</option>
                    <option value="SUSPENDED">{t('platform.status.SUSPENDED')}</option>
                    <option value="DELETED">{t('platform.status.DELETED')} ({deletedCompanies.length})</option>
                  </select>
                  <select className="select" style={{ width: 145 }} value={custPlan} onChange={(e) => { setCustPlan(e.target.value); setCustPage(1); }}>
                    <option value="ALL">{t('platform.common.allPlans')}</option>
                    <option value="BASIC">BASIC</option>
                    <option value="PRO">PRO</option>
                    <option value="ENTERPRISE">ENTERPRISE</option>
                  </select>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-ref-outline" onClick={exportCustomersExcel}>
                    <Download size={14} /> {t('platform.customers.exportExcel')}
                  </button>
                  <button type="button" className="btn-ref-teal" onClick={() => setAddCustOpen(true)} data-testid="add-customer-btn">
                    <UserPlus size={15} /> {t('platform.customers.addCustomer')}
                  </button>
                </div>
              </div>

              <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                <table className="navy-table" data-testid="platform-customers-table">
                  <thead>
                    <tr>
                      <th>{t('platform.customers.colOwnerCompany')}</th>
                      <th>{t('platform.customers.colContact')}</th>
                      <th>{t('platform.customers.colPlanStatus')}</th>
                      <th>{t('platform.customers.colDates')}</th>
                      <th>{t('platform.customers.colUsage')}</th>
                      <th>{t('platform.customers.colLastLogin')}</th>
                      <th>{t('platform.customers.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedCustomers.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <div style={{ fontWeight: 800, color: '#0b2142' }}>{c.owner_name || '—'}</div>
                          <div style={{ fontSize: 12.5, color: '#0d9488', fontWeight: 700 }}>{c.name}</div>
                          <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{c.code}</div>
                        </td>
                        <td dir="ltr" style={{ fontSize: 12 }}>
                          <div>{c.owner_email || '—'}</div>
                          <div style={{ color: '#64748b' }}>{c.phone || '—'}</div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                            <span className="pill-badge pill-gold">{getPlanDisplayName(c.plan)}</span>
                            <span className={`pill-badge ${STATUS_CLS[c.status] || 'pill-gray'}`}>{t(`platform.status.${c.status}`)}</span>
                          </div>
                        </td>
                        <td dir="ltr" style={{ fontSize: 12 }}>
                          <div>{c.starts_at}</div>
                          <div style={{ fontWeight: 700 }}>{c.expires_at}</div>
                        </td>
                        <td dir="ltr" style={{ fontSize: 12, fontWeight: 700 }}>
                          <div>{c.active_branches}/{c.max_branches} {t('platform.common.branches')}</div>
                          <div>{c.active_users}/{c.max_users} {t('platform.common.users')}</div>
                        </td>
                        <td dir="ltr" style={{ fontSize: 11.5, color: '#475569' }}>{formatDateTimeShort(c.last_login_at)}</td>
                        <td>
                          {c.is_deleted ? (
                            <button
                              type="button"
                              className="btn-ref-teal"
                              style={{ padding: '5px 11px', fontSize: 12 }}
                              disabled={busy}
                              onClick={() => void handleRestoreCustomer(c)}
                              data-testid={`restore-customer-btn-${c.code}`}
                            >
                              <RotateCcw size={13} /> {t('platform.customers.restoreBtn')}
                            </button>
                          ) : (
                            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                              <button type="button" className="btn-ref-outline" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => void openCompanyDetail(c.id)} title={t('platform.customers.cardBtn')}>
                                <Eye size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '4px 8px', fontSize: 12 }}
                                onClick={() => {
                                  setEditCustTarget(c);
                                  setEcCompany(c.name);
                                  setEcOwner(c.owner_name);
                                  setEcEmail(c.owner_email);
                                  setEcPhone(c.phone);
                                }}
                                title={t('platform.customers.editBtn')}
                              >
                                <Edit3 size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '4px 8px', fontSize: 12, color: c.status === 'SUSPENDED' ? '#059669' : '#d97706' }}
                                onClick={() => setSuspendTarget(c)}
                                title={c.status === 'SUSPENDED' ? t('platform.customers.reactivateBtn') : t('platform.customers.suspendBtn')}
                              >
                                {c.status === 'SUSPENDED' ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
                              </button>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '4px 8px', fontSize: 12, color: '#dc2626' }}
                                onClick={() => { setDeleteCustTarget(c); setDeleteConfirmCode(''); }}
                                title={t('platform.customers.deleteBtn')}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-cards-list" style={{ padding: 12 }}>
                {pagedCustomers.map((c) => (
                  <div key={`mcust-${c.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <strong style={{ color: '#0b2142' }}>{c.owner_name || '—'}</strong>
                        <div style={{ fontSize: 13, color: '#0d9488', fontWeight: 700 }}>{c.name}</div>
                      </div>
                      <span className={`pill-badge ${STATUS_CLS[c.status] || 'pill-gray'}`}>{t(`platform.status.${c.status}`)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: '#475569' }} dir="ltr">{c.owner_email} • {c.phone || '—'}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.is_deleted ? (
                        <button type="button" className="btn-ref-teal" style={{ flex: 1 }} disabled={busy} onClick={() => void handleRestoreCustomer(c)}>
                          <RotateCcw size={13} /> {t('platform.customers.restoreBtn')}
                        </button>
                      ) : (
                        <>
                          <button type="button" className="btn-ref-outline" style={{ flex: 1 }} onClick={() => void openCompanyDetail(c.id)}>{t('platform.customers.cardBtn')}</button>
                          <button type="button" className="btn-ref-outline" onClick={() => { setEditCustTarget(c); setEcCompany(c.name); setEcOwner(c.owner_name); setEcEmail(c.owner_email); setEcPhone(c.phone); }}>
                            {t('platform.customers.editBtn')}
                          </button>
                          <button type="button" className="btn-ref-outline" style={{ color: '#dc2626' }} onClick={() => { setDeleteCustTarget(c); setDeleteConfirmCode(''); }}>
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {totalCustPages > 1 && (
                <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--ledar-border)' }}>
                  <span style={{ fontSize: 12.5, color: '#64748b' }}>
                    {t('platform.common.page')} {custPage} {t('platform.common.of')} {totalCustPages}
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn-ref-outline" disabled={custPage <= 1} onClick={() => setCustPage((p) => Math.max(1, p - 1))}>{t('platform.common.prev')}</button>
                    <button type="button" className="btn-ref-outline" disabled={custPage >= totalCustPages} onClick={() => setCustPage((p) => Math.min(totalCustPages, p + 1))}>{t('platform.common.next')}</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SECTION 3: SUBSCRIPTIONS MANAGEMENT */}
          {activeSection === 'subscriptions' && (
            <div className="ref-card" data-testid="platform-subscriptions-section">
              <div className="ref-card-pad" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ledar-border)' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: '1 1 320px' }}>
                  <div style={{ position: 'relative', flex: '1 1 200px' }}>
                    <Search size={15} style={{ position: 'absolute', insetInlineStart: 12, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
                    <input
                      className="input"
                      style={{ paddingInlineStart: 36 }}
                      value={subSearch}
                      onChange={(e) => setSubSearch(e.target.value)}
                      placeholder={t('platform.subscriptions.searchPlaceholder')}
                      data-testid="subscriptions-search-input"
                    />
                  </div>
                  <select className="select" style={{ width: 135 }} value={subStatus} onChange={(e) => setSubStatus(e.target.value)}>
                    <option value="ALL">{t('platform.common.allStatuses')}</option>
                    <option value="ACTIVE">{t('platform.status.ACTIVE')}</option>
                    <option value="TRIAL">{t('platform.status.TRIAL')}</option>
                    <option value="GRACE">{t('platform.status.GRACE')}</option>
                    <option value="EXPIRED">{t('platform.status.EXPIRED')}</option>
                    <option value="SUSPENDED">{t('platform.status.SUSPENDED')}</option>
                  </select>
                  <select className="select" style={{ width: 135 }} value={subPlan} onChange={(e) => setSubPlan(e.target.value)}>
                    <option value="ALL">{t('platform.common.allPlans')}</option>
                    <option value="BASIC">BASIC</option>
                    <option value="PRO">PRO</option>
                    <option value="ENTERPRISE">ENTERPRISE</option>
                  </select>
                  <select className="select" style={{ width: 155 }} value={subExpiry} onChange={(e) => setSubExpiry(e.target.value)}>
                    <option value="ALL">{t('platform.common.allExpiry')}</option>
                    <option value="EXPIRING_7">{t('platform.common.expiring7')}</option>
                    <option value="EXPIRING_30">{t('platform.common.expiring30')}</option>
                    <option value="EXPIRED">{t('platform.common.expiredOnly')}</option>
                  </select>
                </div>

                <button type="button" className="btn-ref-teal" onClick={() => openActivateModal(null)} data-testid="add-subscription-btn">
                  <Plus size={15} /> {t('platform.subscriptions.addSubscription')}
                </button>
              </div>

              <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                <table className="navy-table" data-testid="platform-companies-table">
                  <thead>
                    <tr>
                      <th>{t('platform.audit.colCompany')}</th>
                      <th>{t('platform.customers.colPlanStatus')}</th>
                      <th>{t('platform.customers.colDates')}</th>
                      <th>{t('platform.customers.colRemaining')}</th>
                      <th>{t('platform.customers.colUsage')}</th>
                      <th style={{ width: 250 }}>{t('platform.customers.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSubs.map((c) => (
                      <tr key={c.id} data-testid={`platform-company-row-${c.code}`}>
                        <td>
                          <div style={{ fontWeight: 800, color: '#0b2142' }}>{c.name}</div>
                          <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{c.code}</div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <span className="pill-badge pill-gold">{getPlanDisplayName(c.plan)}</span>
                            <span className={`pill-badge ${STATUS_CLS[c.status] || 'pill-gray'}`}>{t(`platform.status.${c.status}`)}</span>
                          </div>
                        </td>
                        <td dir="ltr" style={{ fontSize: 12 }}>
                          <div>{c.starts_at}</div>
                          <div style={{ fontWeight: 700 }}>{c.expires_at}</div>
                        </td>
                        <td>
                          <strong style={{ color: c.days_remaining < 0 ? '#dc2626' : c.days_remaining <= 7 ? '#d97706' : '#059669' }}>
                            {c.days_remaining} {t('platform.common.days')}
                          </strong>
                        </td>
                        <td dir="ltr" style={{ fontSize: 12, fontWeight: 700 }}>
                          {c.active_branches}/{c.max_branches} • {c.active_users}/{c.max_users}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn-ref-teal" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => openActivateModal(c)} data-testid={`platform-activate-btn-${c.code}`}>
                              <Crown size={13} /> {t('platform.subscriptions.activateRenew')}
                            </button>
                            <button type="button" className="btn-ref-outline" style={{ padding: '5px 8px', fontSize: 12 }} onClick={() => { setExtendTarget(c); setExtendDays('14'); }} title={t('platform.subscriptions.extendDays')}>
                              <PlusCircle size={13} />
                            </button>
                            <button type="button" className="btn-ref-outline" style={{ padding: '5px 8px', fontSize: 12, color: c.status === 'SUSPENDED' ? '#059669' : '#dc2626' }} onClick={() => setSuspendTarget(c)}>
                              {c.status === 'SUSPENDED' ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-cards-list" style={{ padding: 12 }}>
                {filteredSubs.map((c) => (
                  <div key={`msub-${c.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{c.name}</strong>
                      <span className={`pill-badge ${STATUS_CLS[c.status] || 'pill-gray'}`}>{t(`platform.status.${c.status}`)}</span>
                    </div>
                    <div style={{ fontSize: 12.5 }}>{getPlanDisplayName(c.plan)} • <span dir="ltr">{c.expires_at}</span></div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn-ref-teal" style={{ flex: 1 }} onClick={() => openActivateModal(c)}>{t('platform.subscriptions.activateRenew')}</button>
                      <button type="button" className="btn-ref-outline" onClick={() => setExtendTarget(c)}>{t('platform.subscriptions.extendDays')}</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECTION 4: REQUESTS & PUBLIC CONTACT MESSAGES */}
          {activeSection === 'requests' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="platform-requests-section">
              <div className="platform-tabs">
                <button
                  type="button"
                  className={`platform-tab-btn ${requestsSubTab === 'subscriptions' ? 'active' : ''}`}
                  onClick={() => switchRequestsSubTab('subscriptions')}
                  data-testid="requests-subtab-subscriptions"
                >
                  <BellRing size={15} /> {t('platform.requests.title')}
                  {pendingCount > 0 && <span className="platform-tab-badge">{pendingCount}</span>}
                </button>
                <button
                  type="button"
                  className={`platform-tab-btn ${requestsSubTab === 'contacts' ? 'active' : ''}`}
                  onClick={() => switchRequestsSubTab('contacts')}
                  data-testid="requests-subtab-contacts"
                >
                  <Mail size={15} /> {t('platform.contacts.tabTitle')}
                  {pendingContactsCount > 0 && <span className="platform-tab-badge">{pendingContactsCount}</span>}
                </button>
              </div>

              {requestsSubTab === 'subscriptions' ? (
              <div className="ref-card">
                <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--ledar-border)' }}>
                  <h2 className="card-title" style={{ margin: 0 }}>{t('platform.requests.title')}</h2>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <select className="select" style={{ width: 155 }} value={reqStatusFilter} onChange={(e) => setReqStatusFilter(e.target.value)}>
                      <option value="ALL">{t('platform.common.allStatuses')}</option>
                      <option value="PENDING">{t('platform.status.PENDING')}</option>
                      <option value="APPROVED">{t('platform.status.APPROVED')}</option>
                      <option value="REJECTED">{t('platform.status.REJECTED')}</option>
                    </select>
                    <button type="button" className="btn-ref-outline" onClick={() => void handleArchiveFinishedRequests()}>
                      <Archive size={14} /> {t('platform.requests.archiveFinished')}
                    </button>
                  </div>
                </div>
                <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                  <table className="navy-table" data-testid="platform-requests-table">
                    <thead>
                      <tr>
                        <th>{t('platform.audit.colDate')}</th>
                        <th>{t('platform.audit.colCompany')}</th>
                        <th>{t('platform.audit.colPlan')}</th>
                        <th>{t('platform.audit.colNote')}</th>
                        <th>{t('platform.customers.colPlanStatus')}</th>
                        <th>{t('platform.customers.colActions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>{t('platform.requests.empty')}</td></tr>
                      ) : (
                        requests.map((r) => (
                          <tr key={r.id}>
                            <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(r.created_at)}</td>
                            <td>
                              <strong>{r.company_name}</strong>
                              <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{r.company_code} • {r.contact_phone || '—'}</div>
                            </td>
                            <td>
                              <span className="pill-badge pill-gold">{r.requested_plan_name_ar}</span>{' '}
                              <span style={{ fontSize: 12, color: '#64748b' }}>({r.billing_cycle})</span>
                            </td>
                            <td style={{ fontSize: 12, color: '#475569' }}>{r.note || r.admin_note || '—'}</td>
                            <td><span className={`pill-badge ${STATUS_CLS[r.status] || 'pill-gray'}`}>{t(`platform.status.${r.status}`)}</span></td>
                            <td>
                              {r.status === 'PENDING' ? (
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn-ref-teal"
                                    style={{ padding: '5px 10px', fontSize: 12 }}
                                    onClick={() => {
                                      const comp = allCompanies.find((x) => x.id === r.company_id);
                                      openActivateModal(
                                        {
                                          id: r.company_id,
                                          name: r.company_name,
                                          code: r.company_code,
                                          plan_code: r.requested_plan,
                                          expires_at: comp?.expires_at,
                                          is_trial: comp?.is_trial,
                                        },
                                        r.requested_plan,
                                        r.billing_cycle,
                                        r.id
                                      );
                                    }}
                                  >
                                    <CheckCircle2 size={13} /> {t('platform.requests.approveActivate')}
                                  </button>
                                  <button type="button" className="btn-ref-outline" style={{ padding: '5px 8px', fontSize: 12, color: '#dc2626' }} onClick={() => setRejectTarget(r)}>
                                    <XCircle size={13} /> {t('platform.requests.reject')}
                                  </button>
                                </div>
                              ) : (
                                <button type="button" className="btn-ref-outline" style={{ padding: '4px 8px', fontSize: 12, color: '#dc2626' }} onClick={() => void handleDeleteRequest(r.id)}>
                                  <Trash2 size={13} /> {t('platform.requests.delete')}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              ) : (
              <div className="ref-card" data-testid="platform-contacts-card">
                <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--ledar-border)' }}>
                  <h2 className="card-title" style={{ margin: 0 }}>{t('platform.contacts.tabTitle')}</h2>
                  <select className="select" style={{ width: 155 }} value={contactStatusFilter} onChange={(e) => setContactStatusFilter(e.target.value)}>
                    <option value="ALL">{t('platform.common.allStatuses')}</option>
                    <option value="PENDING">{t('platform.status.PENDING')}</option>
                    <option value="REPLIED">{t('platform.status.REPLIED')}</option>
                    <option value="COMPLETED">{t('platform.status.COMPLETED')}</option>
                    <option value="RESOLVED">{t('platform.status.RESOLVED')}</option>
                    <option value="REJECTED">{t('platform.status.REJECTED')}</option>
                  </select>
                </div>
                <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                  <table className="navy-table" data-testid="platform-contacts-table">
                    <thead>
                      <tr>
                        <th>{t('platform.audit.colDate')}</th>
                        <th>{t('platform.contacts.colSender')}</th>
                        <th>{t('platform.customers.colContact')}</th>
                        <th>{t('platform.contacts.colMessage')}</th>
                        <th>{t('platform.customers.colPlanStatus')}</th>
                        <th>{t('platform.customers.colActions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contactMessages.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>{t('platform.contacts.empty')}</td></tr>
                      ) : (
                        contactMessages.map((m) => (
                          <tr key={m.id}>
                            <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(m.created_at)}</td>
                            <td>
                              <strong>{m.name}</strong>
                              {m.company_name && <div style={{ fontSize: 11.5, color: '#0d9488', fontWeight: 700 }}>{m.company_name}</div>}
                            </td>
                            <td dir="ltr" style={{ fontSize: 12 }}>
                              <div>{m.phone || '—'}</div>
                              <div style={{ color: '#64748b' }}>{m.email || '—'}</div>
                            </td>
                            <td style={{ fontSize: 12.5, maxWidth: 320 }}>
                              {m.subject && <div style={{ fontWeight: 800, color: '#0b2142', marginBottom: 2 }}>{m.subject}</div>}
                              <div style={{ color: '#475569', whiteSpace: 'pre-wrap' }}>{m.message}</div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
                                <span className={`pill-badge ${STATUS_CLS[m.status] || 'pill-gray'}`}>
                                  {t(`platform.status.${m.status}`)}
                                </span>
                                {m.replied_at && (
                                  <span style={{ fontSize: 11, color: '#475569' }} dir="ltr">
                                    {m.reply_channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'} • {formatDateTimeShort(m.replied_at)}
                                  </span>
                                )}
                                {m.rating && (
                                  <span style={{ fontSize: 11.5, color: '#b45309', fontWeight: 800 }}>
                                    {'★'.repeat(m.rating)} ({m.rating}/5)
                                  </span>
                                )}
                              </div>
                            </td>
                            <td>
                              {m.status === 'COMPLETED' ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start' }} data-testid={`contact-completed-only-${m.id}`}>
                                  <span className="pill-badge pill-green">
                                    <CheckCircle2 size={12} style={{ verticalAlign: 'middle', marginInlineEnd: 4 }} />
                                    {t('platform.status.COMPLETED')}
                                  </span>
                                  {m.completed_at && (
                                    <span style={{ fontSize: 11, color: '#64748b' }} dir="ltr">
                                      {formatDateTimeShort(m.completed_at)}
                                    </span>
                                  )}
                                </div>
                              ) : (
                              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                                {m.phone && (
                                  <button
                                    type="button"
                                    className="btn-ref-teal"
                                    style={{ padding: '5px 9px', fontSize: 12, background: '#10b981', borderColor: '#10b981' }}
                                    onClick={() => handleWhatsappReply(m)}
                                    data-testid={`contact-whatsapp-reply-btn-${m.id}`}
                                  >
                                    <MessageCircle size={13} /> {t('platform.contacts.whatsappReplyBtn')}
                                  </button>
                                )}
                                {m.email && (
                                  <button
                                    type="button"
                                    className="btn-ref-teal"
                                    style={{ padding: '5px 9px', fontSize: 12, background: '#0b2142', borderColor: '#0b2142' }}
                                    onClick={() => openEmailReplyModal(m)}
                                    data-testid={`contact-email-reply-btn-${m.id}`}
                                  >
                                    <Mail size={13} /> {t('platform.contacts.emailReplyBtn')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn-ref-teal"
                                  style={{ padding: '5px 9px', fontSize: 12, background: '#c99a3b', borderColor: '#c99a3b', color: '#0b2142' }}
                                  disabled={busy}
                                  onClick={() => openFinishModal(m)}
                                  data-testid={`contact-finish-btn-${m.id}`}
                                >
                                  <CheckCircle2 size={13} /> {t('platform.contacts.finishBtn')}
                                </button>
                                {m.status === 'PENDING' && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn-ref-outline"
                                      style={{ padding: '5px 8px', fontSize: 12, color: '#059669' }}
                                      disabled={busy}
                                      onClick={() => void handleContactAction(m, 'RESOLVE')}
                                      title={t('platform.contacts.resolveBtn')}
                                    >
                                      <CheckCircle2 size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-ref-outline"
                                      style={{ padding: '5px 8px', fontSize: 12, color: '#d97706' }}
                                      disabled={busy}
                                      onClick={() => void handleContactAction(m, 'REJECT')}
                                      title={t('platform.requests.reject')}
                                    >
                                      <XCircle size={13} />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  className="btn-ref-outline"
                                  style={{ padding: '4px 8px', fontSize: 12, color: '#dc2626' }}
                                  onClick={() => void handleDeleteContact(m.id)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="mobile-cards-list" style={{ padding: 12 }}>
                  {contactMessages.map((m) => (
                    <div key={`mmsg-${m.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>{m.name}</strong>
                        <span className={`pill-badge ${STATUS_CLS[m.status] || 'pill-gray'}`}>{t(`platform.status.${m.status}`)}</span>
                      </div>
                      <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">{m.phone || '—'} • {m.email || '—'}</div>
                      <div style={{ fontSize: 12.5, color: '#334155' }}>{m.message}</div>
                      {m.replied_at && (
                        <div style={{ fontSize: 11.5, color: '#0369a1', fontWeight: 700 }} dir="ltr">
                          {t('platform.status.REPLIED')} ({m.reply_channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'}) • {formatDateTimeShort(m.replied_at)}
                        </div>
                      )}
                      {m.status === 'COMPLETED' ? (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span className="pill-badge pill-green">{t('platform.status.COMPLETED')}</span>
                          {m.completed_at && <span style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{formatDateTimeShort(m.completed_at)}</span>}
                        </div>
                      ) : (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {m.phone && (
                          <button type="button" className="btn-ref-teal" style={{ flex: 1, background: '#10b981', borderColor: '#10b981' }} onClick={() => handleWhatsappReply(m)}>
                            <MessageCircle size={13} /> {t('platform.contacts.whatsappReplyBtn')}
                          </button>
                        )}
                        {m.email && (
                          <button type="button" className="btn-ref-teal" style={{ flex: 1, background: '#0b2142', borderColor: '#0b2142' }} onClick={() => openEmailReplyModal(m)}>
                            <Mail size={13} /> {t('platform.contacts.emailReplyBtn')}
                          </button>
                        )}
                        <button type="button" className="btn-ref-teal" style={{ flex: 1, background: '#c99a3b', borderColor: '#c99a3b', color: '#0b2142' }} disabled={busy} onClick={() => openFinishModal(m)}>
                          <CheckCircle2 size={13} /> {t('platform.contacts.finishBtn')}
                        </button>
                      </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              )}
            </div>
          )}

          {/* SECTION 4B: FULL PLATFORM NOTIFICATIONS CENTER */}
          {activeSection === 'notifications' && (() => {
            const filteredNotifs = notifications.filter((n) => {
              if (notifCatFilter !== 'ALL' && n.category !== notifCatFilter) return false;
              if (notifReadFilter === 'UNREAD' && n.is_read) return false;
              if (notifReadFilter === 'READ' && !n.is_read) return false;
              return true;
            });
            const readCount = notifications.length - unreadNotifs;
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-notifications-center">
                <div className="platform-kpi-grid-6" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
                  <div className="platform-kpi-card" style={{ borderTopColor: '#0b2142' }}>
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Bell size={18} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('platform.notifications.totalLabel')}</span>
                      <span className="sales-pro-kpi-value">{notifications.length}</span>
                    </div>
                  </div>
                  <div className="platform-kpi-card" style={{ borderTopColor: '#dc2626' }}>
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><BellRing size={18} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('platform.notifications.unreadBadge')}</span>
                      <span className="sales-pro-kpi-value" style={{ color: '#dc2626' }}>{unreadNotifs}</span>
                    </div>
                  </div>
                  <div className="platform-kpi-card" style={{ borderTopColor: '#059669' }}>
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><CheckCheck size={18} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('platform.notifications.readBadge')}</span>
                      <span className="sales-pro-kpi-value" style={{ color: '#059669' }}>{readCount}</span>
                    </div>
                  </div>
                </div>

                <div className="ref-card">
                  <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--ledar-border)' }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <select className="select" style={{ width: 200 }} value={notifCatFilter} onChange={(e) => setNotifCatFilter(e.target.value)}>
                        <option value="ALL">{t('platform.notifications.allCategories')}</option>
                        <option value="NEW_CONTACT">{t('platform.notifications.cat.NEW_CONTACT')}</option>
                        <option value="EXPIRING_SOON">{t('platform.notifications.cat.EXPIRING_SOON')}</option>
                        <option value="EXPIRED">{t('platform.notifications.cat.EXPIRED')}</option>
                        <option value="NEW_TRIAL">{t('platform.notifications.cat.NEW_TRIAL')}</option>
                        <option value="SUBSCRIPTION_REQUEST">{t('platform.notifications.cat.SUBSCRIPTION_REQUEST')}</option>
                        <option value="SUBSCRIPTION_CANCELLED">{t('platform.notifications.cat.SUBSCRIPTION_CANCELLED')}</option>
                        <option value="NEW_COMPANY">{t('platform.notifications.cat.NEW_COMPANY')}</option>
                        <option value="PAYMENT_ACTIVATION">{t('platform.notifications.cat.PAYMENT_ACTIVATION')}</option>
                        <option value="FAILED_ADMIN_LOGIN">{t('platform.notifications.cat.FAILED_ADMIN_LOGIN')}</option>
                      </select>
                      <select className="select" style={{ width: 150 }} value={notifReadFilter} onChange={(e) => setNotifReadFilter(e.target.value as 'ALL' | 'UNREAD' | 'READ')}>
                        <option value="ALL">{t('platform.common.allStatuses')}</option>
                        <option value="UNREAD">{t('platform.notifications.unreadBadge')}</option>
                        <option value="READ">{t('platform.notifications.readBadge')}</option>
                      </select>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="btn-ref-teal" disabled={unreadNotifs === 0} onClick={() => void handleMarkAllNotifsRead()}>
                        <CheckCheck size={14} /> {t('platform.notifications.markAllRead')}
                      </button>
                      <button type="button" className="btn-ref-outline" style={{ color: '#dc2626' }} disabled={notifications.length === 0} onClick={() => void handleClearAllNotifs()}>
                        <Trash2 size={14} /> {t('platform.notifications.clearAll')}
                      </button>
                    </div>
                  </div>

                  <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                    <table className="navy-table" data-testid="platform-notifications-table">
                      <thead>
                        <tr>
                          <th>{t('platform.audit.colDate')}</th>
                          <th>{t('platform.notifications.colType')}</th>
                          <th>{t('platform.notifications.colDetails')}</th>
                          <th>{t('platform.customers.colPlanStatus')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredNotifs.length === 0 ? (
                          <tr><td colSpan={4} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>{t('platform.notifications.empty')}</td></tr>
                        ) : (
                          filteredNotifs.map((n) => (
                            <tr
                              key={n.id}
                              style={{ cursor: 'pointer', background: n.is_read ? '#ffffff' : '#f0f9ff' }}
                              onClick={() => void handleClickNotification(n)}
                            >
                              <td dir="ltr" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatDateTimeShort(n.created_at)}</td>
                              <td>
                                <span className={`pill-badge ${n.severity === 'DANGER' ? 'pill-red' : n.severity === 'WARNING' ? 'pill-gold' : n.severity === 'SUCCESS' ? 'pill-green' : 'pill-blue'}`}>
                                  {t(`platform.notifications.cat.${n.category}`)}
                                </span>
                              </td>
                              <td>
                                <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 13 }}>{n.title}</div>
                                <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>{n.message}</div>
                              </td>
                              <td>
                                <span className={`pill-badge ${n.is_read ? 'pill-gray' : 'pill-blue'}`}>
                                  {n.is_read ? t('platform.notifications.readBadge') : t('platform.notifications.unreadBadge')}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="mobile-cards-list" style={{ padding: 12 }}>
                    {filteredNotifs.map((n) => (
                      <div
                        key={`mnotif-${n.id}`}
                        className="mobile-data-card"
                        style={{ background: n.is_read ? '#ffffff' : '#f0f9ff', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 6 }}
                        onClick={() => void handleClickNotification(n)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 13, color: '#0b2142' }}>{n.title}</strong>
                          <span className={`pill-badge ${n.is_read ? 'pill-gray' : 'pill-blue'}`}>
                            {n.is_read ? t('platform.notifications.readBadge') : t('platform.notifications.unreadBadge')}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: '#475569' }}>{n.message}</div>
                        <div style={{ fontSize: 11, color: '#94a3b8' }} dir="ltr">{formatDateTimeShort(n.created_at)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* SECTION 5: PLANS MANAGEMENT */}
          {activeSection === 'plans' && <PlatformPlansSection />}

          {/* SECTION 6: PLATFORM SETTINGS */}
          {activeSection === 'settings' && <PlatformSettingsSection />}

          {/* SECTION 7: PLATFORM AUDIT LOG */}
          {activeSection === 'audit' && (
            <div className="ref-card" data-testid="platform-audit-section">
              <div className="ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid var(--ledar-border)' }}>
                <h2 className="card-title" style={{ margin: 0 }}>{t('platform.audit.title')}</h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    className="input"
                    style={{ width: 220 }}
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder={t('platform.audit.searchPlaceholder')}
                  />
                  <select className="select" style={{ width: 165 }} value={auditAction} onChange={(e) => setAuditAction(e.target.value)}>
                    <option value="ALL">{t('platform.audit.allActions')}</option>
                    {Object.keys({
                      ACTIVATE: 1, UPGRADE: 1, RENEW: 1, EXTEND: 1, SUSPEND: 1, REACTIVATE: 1,
                      CUSTOMER_CREATED: 1, CUSTOMER_UPDATED: 1, CUSTOMER_DELETED: 1, CUSTOMER_RESTORED: 1,
                      PLAN_CREATED: 1, PLAN_UPDATED: 1, SETTINGS_UPDATED: 1, REQUEST_REJECTED: 1, CONTACT_HANDLED: 1,
                    }).map((ak) => (
                      <option key={ak} value={ak}>{t(`platform.actions.${ak}`)}</option>
                    ))}
                  </select>
                  <button type="button" className="btn-ref-outline" onClick={exportAuditExcel}>
                    <Download size={14} /> {t('platform.audit.exportExcel')}
                  </button>
                </div>
              </div>
              <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                <table className="navy-table" data-testid="platform-audit-table">
                  <thead>
                    <tr>
                      <th>{t('platform.audit.colDate')}</th>
                      <th>{t('platform.audit.colCompany')}</th>
                      <th>{t('platform.audit.colAction')}</th>
                      <th>{t('platform.audit.colActor')}</th>
                      <th>{t('platform.audit.colPlan')}</th>
                      <th>{t('platform.audit.colAmount')}</th>
                      <th>{t('platform.audit.colIp')}</th>
                      <th>{t('platform.audit.colNote')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditEntries.length === 0 ? (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>{t('platform.dash.noOps')}</td></tr>
                    ) : (
                      auditEntries.map((a) => (
                        <tr key={a.id}>
                          <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(a.created_at)}</td>
                          <td><strong>{a.company_name}</strong></td>
                          <td><span className="pill-badge pill-blue">{t(`platform.actions.${a.action}`)}</span></td>
                          <td style={{ fontSize: 12 }}>{a.actor_name || a.actor_email || '—'}</td>
                          <td style={{ fontSize: 12 }}>
                            {a.new_plan_name_ar || '—'}
                            {a.new_expires_at ? ` (${a.new_expires_at})` : ''}
                          </td>
                          <td dir="ltr" style={{ fontSize: 12, fontWeight: 700 }}>
                            {Number(a.amount_received) > 0
                              ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)} (${t(`platform.paymentMethods.${a.payment_method}`)})`
                              : '—'}
                          </td>
                          <td dir="ltr" style={{ fontSize: 11.5, color: '#64748b' }}>{a.ip_address || '—'}</td>
                          <td style={{ fontSize: 12, color: '#475569' }}>{a.note || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mobile-cards-list" style={{ padding: 12 }}>
                {auditEntries.map((a) => (
                  <div key={`maud-${a.id}`} className="mobile-data-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{a.company_name}</strong>
                      <span className="pill-badge pill-blue">{t(`platform.actions.${a.action}`)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                      {formatDateTimeShort(a.created_at)} • {a.actor_email} • {a.ip_address || '—'}
                    </div>
                    {a.note && <div style={{ fontSize: 12, color: '#475569' }}>{a.note}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECTION 8: REPORTS */}
          {activeSection === 'reports' && <PlatformReportsSection />}
        </main>
      </div>

      {/* MODAL: ADD NEW CUSTOMER */}
      {addCustOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="add-customer-modal">
          <div className="modal-card" style={{ maxWidth: 600 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 900, color: '#0b2142' }}>{t('platform.customers.addCustomer')}</h3>
              <button type="button" className="icon-btn" onClick={() => setAddCustOpen(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleCreateCustomer} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">اسم العميل (المالك) *</label>
                  <input className="input" value={ncOwner} onChange={(e) => setNcOwner(e.target.value)} required data-testid="nc-owner-input" />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">اسم الشركة *</label>
                  <input className="input" value={ncCompany} onChange={(e) => setNcCompany(e.target.value)} required data-testid="nc-company-input" />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">البريد الإلكتروني *</label>
                  <input type="email" className="input" dir="ltr" value={ncEmail} onChange={(e) => setNcEmail(e.target.value)} required data-testid="nc-email-input" />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الهاتف / واتساب</label>
                  <input className="input" dir="ltr" value={ncPhone} onChange={(e) => setNcPhone(e.target.value)} placeholder="0770xxxxxxx" data-testid="nc-phone-input" />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">كلمة المرور الأولية *</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={ncShowPass ? 'text' : 'password'}
                      className="input"
                      dir="ltr"
                      style={{ paddingInlineEnd: 36 }}
                      value={ncPassword}
                      onChange={(e) => setNcPassword(e.target.value)}
                      minLength={8}
                      required
                      data-testid="nc-password-input"
                    />
                    <button
                      type="button"
                      onClick={() => setNcShowPass((v) => !v)}
                      style={{ position: 'absolute', insetInlineEnd: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
                    >
                      {ncShowPass ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {ncPassword && (() => {
                    const st = getPasswordStrength(ncPassword);
                    return (
                      <div style={{ marginTop: 5, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 5, borderRadius: 99, background: '#e2e8f0', overflow: 'hidden' }}>
                          <div style={{ width: `${(st.score / 4) * 100}%`, height: '100%', background: st.color, transition: 'width 0.2s' }} />
                        </div>
                        <span style={{ fontSize: 11, fontWeight: 800, color: st.color }}>{t(st.labelKey)}</span>
                      </div>
                    );
                  })()}
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.password.confirmLabel')} *</label>
                  <input
                    type={ncShowPass ? 'text' : 'password'}
                    className="input"
                    dir="ltr"
                    value={ncConfirmPassword}
                    onChange={(e) => setNcConfirmPassword(e.target.value)}
                    minLength={8}
                    required
                    data-testid="nc-confirm-password-input"
                  />
                  {ncConfirmPassword && ncPassword !== ncConfirmPassword && (
                    <div style={{ fontSize: 11.5, color: '#dc2626', fontWeight: 700, marginTop: 4 }}>
                      {t('platform.password.mismatch')}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الباقة *</label>
                  <select
                    className="select"
                    value={ncPlan}
                    onChange={(e) => {
                      setNcPlan(e.target.value);
                      setNcAmount(getPlanPrice(e.target.value, ncCycle));
                    }}
                  >
                    <option value="BASIC">الباقة الأساسية (50,000 د.ع)</option>
                    <option value="PRO">الباقة الاحترافية (150,000 د.ع)</option>
                    <option value="ENTERPRISE">باقة الشركات (400,000 د.ع)</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">مدة الاشتراك *</label>
                  <select
                    className="select"
                    value={ncCycle}
                    onChange={(e) => {
                      const next = e.target.value as 'TRIAL' | 'MONTHLY' | 'YEARLY';
                      setNcCycle(next);
                      setNcAmount(getPlanPrice(ncPlan, next));
                    }}
                  >
                    <option value="TRIAL">تجربة مجانية 14 يوماً</option>
                    <option value="MONTHLY">شهري (1 شهر)</option>
                    <option value="YEARLY">سنوي (12 شهراً)</option>
                  </select>
                </div>
              </div>

              {ncCycle !== 'TRIAL' && (
                <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">المبلغ المستلم (د.ع)</label>
                    <MoneyInput
                      className="input"
                      currency="IQD"
                      value={ncAmount}
                      onValueChange={(raw) => {
                        setNcAmount(raw);
                        if (Number(raw || 0) > 0) setNcConfirmFree(false);
                      }}
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">طريقة الدفع اليدوية</label>
                    <select className="select" value={ncMethod} onChange={(e) => setNcMethod(e.target.value)}>
                      <option value="CASH">{t('platform.paymentMethods.CASH')}</option>
                      <option value="ZAINCASH">{t('platform.paymentMethods.ZAINCASH')}</option>
                      <option value="MASTERCARD">{t('platform.paymentMethods.MASTERCARD')}</option>
                      <option value="BANK_TRANSFER">{t('platform.paymentMethods.BANK_TRANSFER')}</option>
                      <option value="OTHER">{t('platform.paymentMethods.OTHER')}</option>
                    </select>
                  </div>
                </div>
                {Number(ncAmount || 0) === 0 && (
                  <div
                    data-testid="nc-free-activation-warning"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: '#fffbeb',
                      border: '1px solid #fcd34d',
                      color: '#92400e',
                      fontSize: 12.5,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800 }}>
                      <AlertTriangle size={15} color="#d97706" />
                      <span>{t('platform.customers.freeWarningTitle')}</span>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 700 }}>
                      <input
                        type="checkbox"
                        checked={ncConfirmFree}
                        onChange={(e) => setNcConfirmFree(e.target.checked)}
                        data-testid="nc-confirm-free-checkbox"
                      />
                      <span>{t('platform.customers.freeWarningConfirm')}</span>
                    </label>
                  </div>
                )}
                </>
              )}

              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظات</label>
                <input className="input" value={ncNote} onChange={(e) => setNcNote(e.target.value)} />
              </div>

              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setAddCustOpen(false)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy} data-testid="nc-submit-btn">
                  <CheckCircle2 size={15} /> {t('platform.common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT CUSTOMER */}
      {editCustTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('platform.customers.editBtn')} — {editCustTarget.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setEditCustTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleEditCustomer} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">اسم الشركة *</label>
                <input className="input" value={ecCompany} onChange={(e) => setEcCompany(e.target.value)} required />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">اسم العميل (المالك) *</label>
                <input className="input" value={ecOwner} onChange={(e) => setEcOwner(e.target.value)} required />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">البريد الإلكتروني</label>
                <input type="email" className="input" dir="ltr" value={ecEmail} onChange={(e) => setEcEmail(e.target.value)} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">الهاتف</label>
                <input className="input" dir="ltr" value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setEditCustTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>{t('platform.common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DELETE CUSTOMER WITH EXPLICIT CONFIRMATION */}
      {deleteCustTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#dc2626' }}>{t('platform.customers.deleteBtn')} — {deleteCustTarget.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setDeleteCustTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleDeleteCustomer} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="alert alert-error" style={{ margin: 0, fontSize: 13 }}>
                تحذير صريح: إذا كانت الشركة تحتوي على فواتير أو قيود أو منتجات، يرجى كتابة رمز الشركة (<strong dir="ltr">{deleteCustTarget.code}</strong>) للتأكيد.
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">اكتب رمز الشركة للتأكيد ({deleteCustTarget.code})</label>
                <input className="input" dir="ltr" value={deleteConfirmCode} onChange={(e) => setDeleteConfirmCode(e.target.value)} placeholder={deleteCustTarget.code} />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setDeleteCustTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" style={{ background: '#dc2626' }} disabled={busy}>{t('platform.customers.deleteBtn')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ACTIVATE / RENEW SUBSCRIPTION */}
      {activateTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="platform-activate-modal">
          <div className="modal-card" style={{ maxWidth: 540 }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0b2142' }}>{t('platform.subscriptions.activateRenew')}</h3>
                {activeCompanyForModal && <div style={{ fontSize: 12.5, color: '#64748b' }}>{activeCompanyForModal.name} ({activeCompanyForModal.code})</div>}
              </div>
              <button type="button" className="icon-btn" onClick={() => setActivateTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleActivateSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {!activateTarget.company && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الشركة *</label>
                  <select className="select" value={actSelectedCompanyId} onChange={(e) => setActSelectedCompanyId(e.target.value)}>
                    {allCompanies.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الباقة *</label>
                  <select
                    className="select"
                    value={actPlan}
                    onChange={(e) => {
                      setActPlan(e.target.value);
                      setActAmount(getPlanPrice(e.target.value, actCycle));
                    }}
                  >
                    <option value="BASIC">الباقة الأساسية (50,000 د.ع)</option>
                    <option value="PRO">الباقة الاحترافية (150,000 د.ع)</option>
                    <option value="ENTERPRISE">باقة الشركات (400,000 د.ع)</option>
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
                      setActAmount(getPlanPrice(actPlan, next));
                    }}
                  >
                    <option value="MONTHLY">شهري (+30 يوم)</option>
                    <option value="YEARLY">سنوي (+365 يوم)</option>
                    <option value="CUSTOM">مدة مخصصة</option>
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
                <span>
                  {activeCompanyForModal?.expires_at && !activeCompanyForModal.is_trial
                    ? `التمديد من (${activeCompanyForModal.expires_at}) ← `
                    : ''}
                  تاريخ الانتهاء الجديد: <strong dir="ltr">{calculatedExpiryPreview}</strong>
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">المبلغ المستلم</label>
                  <MoneyInput
                    className="input"
                    currency={actCurrency}
                    value={actAmount}
                    onValueChange={(raw) => {
                      setActAmount(raw);
                      if (Number(raw || 0) > 0) setActConfirmFree(false);
                    }}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">العملة</label>
                  <select className="select" value={actCurrency} onChange={(e) => setActCurrency(e.target.value as 'IQD' | 'USD')}>
                    <option value="IQD">د.ع</option>
                    <option value="USD">$</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">طريقة الدفع</label>
                  <select className="select" value={actMethod} onChange={(e) => setActMethod(e.target.value)}>
                    <option value="CASH">{t('platform.paymentMethods.CASH')}</option>
                    <option value="ZAINCASH">{t('platform.paymentMethods.ZAINCASH')}</option>
                    <option value="MASTERCARD">{t('platform.paymentMethods.MASTERCARD')}</option>
                    <option value="BANK_TRANSFER">{t('platform.paymentMethods.BANK_TRANSFER')}</option>
                    <option value="OTHER">{t('platform.paymentMethods.OTHER')}</option>
                  </select>
                </div>
              </div>
              {Number(actAmount || 0) === 0 && (
                <div
                  data-testid="act-free-activation-warning"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: '#fffbeb',
                    border: '1px solid #fcd34d',
                    color: '#92400e',
                    fontSize: 12.5,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800 }}>
                    <AlertTriangle size={15} color="#d97706" />
                    <span>{t('platform.customers.freeWarningTitle')}</span>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 700 }}>
                    <input
                      type="checkbox"
                      checked={actConfirmFree}
                      onChange={(e) => setActConfirmFree(e.target.checked)}
                      data-testid="act-confirm-free-checkbox"
                    />
                    <span>{t('platform.customers.freeWarningConfirm')}</span>
                  </label>
                </div>
              )}
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة التدقيق</label>
                <textarea className="input" rows={2} value={actNote} onChange={(e) => setActNote(e.target.value)} />
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setActivateTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy} data-testid="act-confirm-btn">
                  <CheckCircle2 size={15} /> {t('platform.common.confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EXTEND / SUSPEND / REJECT / DETAIL MODALS */}
      {extendTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('platform.subscriptions.extendDays')} — {extendTarget.name}</h3>
              <button type="button" className="icon-btn" onClick={() => setExtendTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleExtendSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                {['7', '14', '30'].map((d) => (
                  <button key={d} type="button" className={extendDays === d ? 'btn-ref-teal' : 'btn-ref-outline'} onClick={() => setExtendDays(d)}>+{d}</button>
                ))}
              </div>
              <input type="number" min={1} max={365} className="input" value={extendDays} onChange={(e) => setExtendDays(e.target.value)} required />
              <input className="input" value={extendNote} onChange={(e) => setExtendNote(e.target.value)} placeholder={t('platform.audit.colNote')} />
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setExtendTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>{t('platform.common.confirm')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {suspendTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                {suspendTarget.status === 'SUSPENDED' ? t('platform.actions.REACTIVATE') : t('platform.actions.SUSPEND')}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setSuspendTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSuspendSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input className="input" value={suspendNote} onChange={(e) => setSuspendNote(e.target.value)} placeholder={t('platform.audit.colNote')} />
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setSuspendTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>{t('platform.common.confirm')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {finishTarget && (() => {
        const ratingUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/?rate=${finishTarget.id}#/rate`;
        const waFinishText = t('platform.contacts.whatsappFinishText', { name: finishTarget.name, ratingUrl });
        const waUrl = finishTarget.phone ? buildWhatsappReplyUrl(finishTarget.phone, waFinishText) : null;
        return (
          <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="contact-finish-confirm-modal">
            <div className="modal-card" style={{ maxWidth: 520 }}>
              <div className="modal-header">
                <div>
                  <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 900, color: '#0b2142' }}>
                    {t('platform.contacts.finishModalTitle')}
                  </h3>
                  <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                    {finishTarget.name} • {finishTarget.phone || finishTarget.email}
                  </div>
                </div>
                <button type="button" className="icon-btn" onClick={() => setFinishTarget(null)}><X size={18} /></button>
              </div>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.7 }}>
                  {t('platform.contacts.finishModalDesc')}
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12 }} dir="ltr">
                  <strong>Rating URL:</strong> {ratingUrl}
                </div>
                {waUrl && (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-ref-teal"
                    style={{ background: '#10b981', borderColor: '#10b981', justifyContent: 'center', textDecoration: 'none' }}
                    data-testid="finish-open-whatsapp-btn"
                  >
                    <MessageCircle size={15} /> {t('platform.contacts.finishOpenWaBtn')}
                  </a>
                )}
                {finishTarget.email && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={finishSendEmail}
                      onChange={(e) => setFinishSendEmail(e.target.checked)}
                      data-testid="finish-send-email-checkbox"
                    />
                    <span>{t('platform.contacts.finishSendEmailLabel', { email: finishTarget.email })}</span>
                  </label>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn-ref-outline" onClick={() => setFinishTarget(null)}>
                  {t('platform.common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn-ref-teal"
                  disabled={busy}
                  onClick={() => void handleConfirmFinishContact()}
                  data-testid="finish-confirm-complete-btn"
                >
                  <CheckCircle2 size={15} /> {t('platform.contacts.finishConfirmBtn')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {whatsappConfirmTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="whatsapp-sent-confirm-modal">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 900, color: '#0b2142' }}>
                {t('platform.contacts.confirmWaTitle')}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setWhatsappConfirmTarget(null)}><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.7 }}>
              {t('platform.contacts.confirmWaDesc', { name: whatsappConfirmTarget.msg.name })}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-ref-outline" onClick={() => setWhatsappConfirmTarget(null)}>
                {t('platform.contacts.confirmWaNo')}
              </button>
              <button type="button" className="btn-ref-teal" disabled={busy} onClick={() => void confirmWhatsappSent()} data-testid="whatsapp-confirm-sent-btn">
                <CheckCircle2 size={15} /> {t('platform.contacts.confirmWaYes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {replyEmailTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="contact-email-reply-modal">
          <div className="modal-card" style={{ maxWidth: 560 }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 900, color: '#0b2142' }}>
                  {t('platform.contacts.emailModalTitle')}
                </h3>
                <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                  {replyEmailTarget.name} • {replyEmailTarget.email}
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setReplyEmailTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSendEmailReply} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('platform.contacts.replySubjectLabel')} *</label>
                <input
                  className="input"
                  value={replySubject}
                  onChange={(e) => setReplySubject(e.target.value)}
                  required
                  data-testid="contact-reply-subject-input"
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('platform.contacts.replyBodyLabel')} *</label>
                <textarea
                  className="input"
                  rows={4}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={t('platform.contacts.replyBodyPlaceholder')}
                  required
                  autoFocus
                  data-testid="contact-reply-body-input"
                />
              </div>
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderInlineStart: '3px solid #c99a3b',
                  fontSize: 12.5,
                  color: '#475569',
                }}
              >
                <div style={{ fontWeight: 800, color: '#0b2142', marginBottom: 4 }}>
                  {t('platform.contacts.originalMessageLabel')} ({formatDateTimeShort(replyEmailTarget.created_at)})
                </div>
                <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{replyEmailTarget.message}</div>
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setReplyEmailTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy} data-testid="contact-reply-send-btn">
                  <Send size={14} /> {t('platform.contacts.sendReplyBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {rejectTarget && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('platform.requests.reject')} — {rejectTarget.company_name}</h3>
              <button type="button" className="icon-btn" onClick={() => setRejectTarget(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleRejectSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <textarea className="input" rows={3} value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} required placeholder={t('platform.audit.colNote')} />
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setRejectTarget(null)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={busy}>{t('platform.common.confirm')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailData && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="platform-company-detail-modal">
          <div className="modal-card" style={{ maxWidth: 780 }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0b2142' }}>
                  {detailData.company.owner_name || '—'} — {detailData.company.name}
                </h3>
                <div style={{ fontSize: 12, color: '#64748b' }} dir="ltr">
                  {detailData.company.code} • {detailData.company.owner_email} • {detailData.company.phone || '—'}
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setDetailData(null)}><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>{t('platform.customers.colPlanStatus')}</div>
                  <strong>{getPlanDisplayName(detailData.company.plan)}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>{t('platform.customers.colDates')}</div>
                  <strong dir="ltr">{detailData.company.expires_at}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>{t('platform.common.branches')}</div>
                  <strong dir="ltr">{detailData.company.active_branches}/{detailData.company.max_branches}</strong>
                </div>
                <div className="ref-card ref-card-pad" style={{ padding: 12 }}>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>{t('platform.common.users')}</div>
                  <strong dir="ltr">{detailData.company.active_users}/{detailData.company.max_users}</strong>
                </div>
              </div>

              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 800, color: '#0b2142' }}>
                  <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginInlineEnd: 6 }} />
                  {t('platform.nav.audit')} ({detailData.audit_entries.length})
                </h4>
                <div className="table-wrap" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th>{t('platform.audit.colDate')}</th>
                        <th>{t('platform.audit.colAction')}</th>
                        <th>{t('platform.audit.colPlan')}</th>
                        <th>{t('platform.audit.colAmount')}</th>
                        <th>{t('platform.audit.colActor')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailData.audit_entries.map((a) => (
                        <tr key={a.id}>
                          <td dir="ltr" style={{ fontSize: 12 }}>{formatDateTimeShort(a.created_at)}</td>
                          <td>{t(`platform.actions.${a.action}`)}</td>
                          <td>{a.new_plan_name_ar}</td>
                          <td dir="ltr">{Number(a.amount_received) > 0 ? `${formatDecimalString(a.amount_received, true)} ${currencySymbol(a.currency)}` : '—'}</td>
                          <td>{a.actor_email || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-ref-outline" onClick={() => setDetailData(null)}>{t('platform.common.close')}</button>
              <button
                type="button"
                className="btn-ref-teal"
                onClick={() => {
                  const target = detailData.company;
                  setDetailData(null);
                  openActivateModal(target);
                }}
              >
                <Crown size={15} /> {t('platform.subscriptions.activateRenew')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
