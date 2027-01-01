import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Eye,
  FileSearch,
  History,
  LayoutGrid,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import { MoneyInput } from '../../components/MoneyInput';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { useAuth } from '../../context/AuthContext';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { exportTableToExcel } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';
import { AIInsightsPanel, type AIInsightsResponse } from './AIInsightsPanel';

import { currencySymbol } from '../../utils/currency';
export type AIMode =
  | 'overview'
  | 'assistant'
  | 'ocr'
  | 'alerts'
  | 'purchase_suggestions'
  | 'anomalies'
  | 'insights';

interface AIAssistantViewProps {
  mode: AIMode;
  onNavigateTab: (tabId: string, label?: string) => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  source?: string;
  period_label?: string;
  report_tab?: string;
  report_label?: string;
  metrics?: Array<{ label: string; value: string }>;
  breakdown?: Array<{ label: string; value: string; target_tab: string; target_label: string }>;
  inline_alerts?: Array<{ severity: string; text: string; target_tab: string; target_label: string }>;
  entity_card?: {
    kind: string;
    title: string;
    subtitle?: string;
    image_url?: string | null;
    actions?: Array<{ label: string; target_tab?: string; target_label?: string; external_url?: string }>;
  } | null;
  follow_ups?: string[];
}

interface ChatConversation {
  id: string;
  title: string;
  updatedAt: string;
  context?: Record<string, unknown>;
  messages: ChatMessage[];
}

function fmtTimeShort(iso?: string | null): string {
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

function normalizeCurrencyText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/\bIQD\b/g, currencySymbol('IQD'))
    .replace(/\bUSD\b/g, currencySymbol('USD'));
}

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({ mode, onNavigateTab }) => {
  const { t, language } = useI18n();
  const { session } = useAuth();
  const companyId = session?.active_company?.id || 'default';

  const [statusLoading, setStatusLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [statusInfo, setStatusInfo] = useState<any>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [canApprove, setCanApprove] = useState(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [overviewData, setOverviewData] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [listData, setListData] = useState<any>(null);
  const [insightsData, setInsightsData] = useState<AIInsightsResponse | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [ocrHistory, setOcrHistory] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Chat state (persisted per company in localStorage)
  const chatStorageKey = `ledar_ai_chats_${companyId}`;
  const [conversations, setConversations] = useState<ChatConversation[]>(() => {
    try {
      const raw = localStorage.getItem(chatStorageKey);
      if (raw) return JSON.parse(raw) as ChatConversation[];
    } catch {
      // ignore
    }
    return [];
  });
  const [activeConvId, setActiveConvId] = useState<string | null>(() => conversations[0]?.id ?? null);
  const [chatSearch, setChatSearch] = useState('');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  // OCR state
  const [ocrSelectedFile, setOcrSelectedFile] = useState<File | null>(null);
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [ocrDraft, setOcrDraft] = useState<any>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrDrag, setOcrDrag] = useState(false);
  const ocrInputRef = useRef<HTMLInputElement | null>(null);

  // Alerts state (acknowledge / dismiss persisted per company)
  const alertsStateKey = `ledar_ai_alerts_state_${companyId}`;
  const [alertStatusMap, setAlertStatusMap] = useState<Record<string, 'ACK' | 'DISMISSED'>>(() => {
    try {
      const raw = localStorage.getItem(alertsStateKey);
      return raw ? (JSON.parse(raw) as Record<string, 'ACK' | 'DISMISSED'>) : {};
    } catch {
      return {};
    }
  });
  const [alertSevFilter, setAlertSevFilter] = useState<'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'>('ALL');
  const [alertCatFilter, setAlertCatFilter] = useState('ALL');
  const [showDismissedAlerts, setShowDismissedAlerts] = useState(false);

  // Purchase Suggestions multi-select state
  const [selectedProdIds, setSelectedProdIds] = useState<Set<string>>(new Set());

  // Anomalies state (dismiss with reason persisted)
  const anomStateKey = `ledar_ai_anom_dismiss_${companyId}`;
  const [dismissedAnoms, setDismissedAnoms] = useState<Record<string, { reason: string; at: string }>>(() => {
    try {
      const raw = localStorage.getItem(anomStateKey);
      return raw ? (JSON.parse(raw) as Record<string, { reason: string; at: string }>) : {};
    } catch {
      return {};
    }
  });
  const [anomSevFilter, setAnomSevFilter] = useState<'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'>('ALL');
  const [anomTypeFilter, setAnomTypeFilter] = useState('ALL');
  const [showDismissedAnoms, setShowDismissedAnoms] = useState(false);
  const [dismissModalAnom, setDismissModalAnom] = useState<{ id: string; title: string } | null>(null);
  const [dismissReason, setDismissReason] = useState('');

  // Persist chats & alert/anomaly states
  useEffect(() => {
    try {
      localStorage.setItem(chatStorageKey, JSON.stringify(conversations.slice(0, 25)));
    } catch {
      // ignore
    }
  }, [conversations, chatStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(alertsStateKey, JSON.stringify(alertStatusMap));
    } catch {
      // ignore
    }
  }, [alertStatusMap, alertsStateKey]);

  useEffect(() => {
    try {
      localStorage.setItem(anomStateKey, JSON.stringify(dismissedAnoms));
    } catch {
      // ignore
    }
  }, [dismissedAnoms, anomStateKey]);

  const loadModeData = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setStatusLoading(true);
      setError(null);
      try {
        const st = await apiRequest<{
          enabled: boolean;
          can_approve_drafts: boolean;
          plan_code: string;
          monthly_usage: number;
          monthly_limit: number;
        }>('/api/v1/ai/status/');
        setStatusInfo(st);
        setAiEnabled(st.enabled);
        setCanApprove(st.can_approve_drafts);
        if (!st.enabled) return;

        if (mode === 'overview') {
          setOverviewData(await apiRequest('/api/v1/ai/overview/'));
        } else if (mode === 'ocr') {
          const hist = await apiRequest<{ drafts: unknown[] }>('/api/v1/ai/ocr-history/').catch(() => ({ drafts: [] }));
          setOcrHistory(hist.drafts ?? []);
        } else if (mode === 'alerts') {
          setListData(await apiRequest('/api/v1/ai/alerts/'));
        } else if (mode === 'purchase_suggestions') {
          setListData(await apiRequest('/api/v1/ai/purchase-suggestions/'));
          setSelectedProdIds(new Set());
        } else if (mode === 'anomalies') {
          setListData(await apiRequest('/api/v1/ai/anomalies/'));
        } else if (mode === 'insights') {
          setInsightsData(await apiRequest<AIInsightsResponse>('/api/v1/ai/insights/'));
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('common.error'));
      } finally {
        setStatusLoading(false);
        setRefreshing(false);
      }
    },
    [mode, t]
  );

  useEffect(() => {
    void loadModeData(false);
  }, [loadModeData, companyId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId]
  );

  const handleAsk = async (qText?: string) => {
    const q = (qText ?? question).trim();
    if (!q || asking) return;
    setQuestion('');
    setAsking(true);
    setError(null);

    const nowIso = new Date().toISOString();
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: q, time: nowIso };
    let targetConvId = activeConvId;
    if (!targetConvId || !conversations.some((c) => c.id === targetConvId)) {
      const fresh: ChatConversation = {
        id: `conv-${Date.now()}`,
        title: q.slice(0, 48),
        updatedAt: nowIso,
        messages: [userMsg],
      };
      targetConvId = fresh.id;
      setConversations((prev) => [fresh, ...prev]);
      setActiveConvId(fresh.id);
    } else {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId ? { ...c, updatedAt: nowIso, messages: [...c.messages, userMsg] } : c
        )
      );
    }

    const currentContext = activeConvId ? conversations.find((c) => c.id === activeConvId)?.context ?? {} : {};
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await apiRequest<any>('/api/v1/ai/ask/', {
        method: 'POST',
        body: { question: q, context: currentContext },
        silentToast: true,
      });
      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        time: res.generated_at || new Date().toISOString(),
        source: res.source,
        period_label: res.period_label,
        report_tab: res.report_tab,
        report_label: res.report_label,
        metrics: res.metrics,
        breakdown: res.breakdown,
        inline_alerts: res.inline_alerts,
        entity_card: res.entity_card,
        follow_ups: res.follow_ups,
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? { ...c, updatedAt: aiMsg.time, context: res.next_context ?? c.context ?? {}, messages: [...c.messages, aiMsg] }
            : c
        )
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setAsking(false);
    }
  };

  const handleSelectOcrFile = (file: File | null) => {
    if (!file) return;
    setOcrSelectedFile(file);
    setOcrPreviewUrl(URL.createObjectURL(file));
    setOcrDraft(null);
    setError(null);
  };

  const handleRunOcrExtract = async () => {
    if (!ocrSelectedFile) return;
    setOcrBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('image', ocrSelectedFile);
      const res = await apiUpload('/api/v1/ai/ocr-invoice/', fd);
      setOcrDraft(res);
      const hist = await apiRequest<{ drafts: unknown[] }>('/api/v1/ai/ocr-history/').catch(() => ({ drafts: [] }));
      setOcrHistory(hist.drafts ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setOcrBusy(false);
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleDecision = async (decision: 'APPROVE_DRAFT' | 'REJECT', sourceKind: string, payload: any) => {
    setOcrBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ status: string; invoice_id?: string; invoice_number?: string }>('/api/v1/ai/draft-decision/', {
        method: 'POST',
        body: { decision, source_kind: sourceKind, payload },
      });
      if (sourceKind === 'INVOICE_OCR') {
        setOcrDraft(null);
        setOcrSelectedFile(null);
        setOcrPreviewUrl(null);
        const hist = await apiRequest<{ drafts: unknown[] }>('/api/v1/ai/ocr-history/').catch(() => ({ drafts: [] }));
        setOcrHistory(hist.drafts ?? []);
      }
      if (decision === 'APPROVE_DRAFT' && res.invoice_id) {
        emitToast({
          kind: 'success',
          title: 'تم حفظ مسودة فاتورة الشراء',
          message: res.invoice_number || '',
          action: {
            label: t('ai.openItem'),
            onClick: () => onNavigateTab(`pinvoice:${res.invoice_id}`, res.invoice_number || ''),
          },
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setOcrBusy(false);
    }
  };

  const handleCreateBatchPurchaseDraft = async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allSuggs: any[] = listData?.suggestions ?? [];
    const chosen = allSuggs.filter((s) => selectedProdIds.has(s.product_id));
    if (chosen.length === 0) return;
    const primarySupplier = chosen[0]?.preferred_supplier || 'مورد مقترح (للمراجعة)';
    await handleDecision('APPROVE_DRAFT', 'PURCHASE_SUGGESTION', {
      supplier_name: primarySupplier,
      lines: chosen.map((s) => ({
        product_id: s.product_id,
        quantity: s.suggested_qty,
        unit_cost: s.unit_cost_iqd,
      })),
    });
    setSelectedProdIds(new Set());
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleReopenOcrDraft = (d: any) => {
    if (d.draft_snapshot) {
      setOcrDraft(d.draft_snapshot);
    } else {
      setOcrDraft({
        status: 'PENDING_HUMAN_REVIEW',
        supplier_name: d.supplier_name || 'مورد جديد (للمراجعة)',
        supplier_invoice_number: d.invoice_number || `OCR-${d.id.slice(0, 6)}`,
        invoice_date: (d.created_at || new Date().toISOString()).slice(0, 10),
        currency: 'IQD',
        lines: [],
        total_amount: d.total || '0.00',
        field_confidence: {},
        review_notice: t('ai.humanInLoopNotice'),
      });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteOcrHistory = async (entryId: string) => {
    setOcrBusy(true);
    try {
      await apiRequest(`/api/v1/ai/ocr-history/${entryId}/`, { method: 'DELETE' });
      setOcrHistory((prev) => prev.filter((item) => item.id !== entryId));
      emitToast({ kind: 'success', title: t('common.deletedSuccess'), message: t('aiPro.ocrDraftDeleted') });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.error'));
    } finally {
      setOcrBusy(false);
    }
  };

  if (statusLoading) {
    return (
      <div className="ref-card ref-card-pad" style={{ textAlign: 'center', padding: 48, color: '#64748b' }}>
        <Sparkles size={26} color="#7c3aed" style={{ marginBottom: 8 }} />
        <div>{t('common.loading')}</div>
      </div>
    );
  }

  if (!aiEnabled) {
    return (
      <div className="ref-card ref-card-pad" style={{ textAlign: 'center', maxWidth: 560, margin: '40px auto', padding: 36 }} data-testid="ai-upgrade-gate">
        <div style={{ width: 64, height: 64, borderRadius: 18, background: 'linear-gradient(135deg, #0b2142 0%, #c99a3b 100%)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
          <Lock size={28} color="#fff" />
        </div>
        <h2 style={{ margin: '0 0 8px', color: '#0b2142', fontWeight: 800 }}>{t('ai.proOnlyTitle')}</h2>
        <p className="card-subtitle" style={{ marginBottom: 20, lineHeight: 1.7 }}>{t('ai.proOnlyDesc')}</p>
        <button type="button" className="btn-ref-teal" onClick={() => onNavigateTab('settings.subscription', t('nav.sub.settings_subscription'))}>
          <Crown size={16} />
          <span>{t('ai.upgradeBtn')}</span>
        </button>
      </div>
    );
  }

  const planName =
    language === 'en'
      ? statusInfo?.plan?.name_en || statusInfo?.plan_code
      : language === 'ckb'
      ? statusInfo?.plan?.name_ckb || statusInfo?.plan_code
      : statusInfo?.plan?.name_ar || statusInfo?.plan_code;
  const lastChecked = overviewData?.last_checked_at || listData?.last_checked_at || insightsData?.last_checked_at;

  const navItems: Array<{ id: AIMode; tab: string; label: string; icon: React.ReactNode }> = [
    { id: 'overview', tab: 'ai.overview', label: t('nav.sub.ai_overview'), icon: <LayoutGrid size={14} /> },
    { id: 'assistant', tab: 'ai.assistant', label: t('nav.sub.ai_assistant'), icon: <MessageSquare size={14} /> },
    { id: 'ocr', tab: 'ai.ocr', label: t('nav.sub.ai_ocr'), icon: <Upload size={14} /> },
    { id: 'alerts', tab: 'ai.alerts', label: t('nav.sub.ai_alerts'), icon: <AlertTriangle size={14} /> },
    { id: 'purchase_suggestions', tab: 'ai.purchase_suggestions', label: t('nav.sub.ai_purchase_suggestions'), icon: <ShoppingBag size={14} /> },
    { id: 'anomalies', tab: 'ai.anomalies', label: t('nav.sub.ai_anomalies'), icon: <ShieldAlert size={14} /> },
    { id: 'insights', tab: 'ai.insights', label: t('nav.sub.ai_insights'), icon: <BarChart3 size={14} /> },
  ];

  const expandedQuickQuestions = [
    t('aiPro.qDebts'),
    t('aiPro.qInventory'),
    t('aiPro.qSalesPnl'),
    t('aiPro.qExpenses'),
    t('aiPro.qTopProductsCustomers'),
    t('aiPro.qOverdueDebts'),
    t('aiPro.qCompareMonth'),
    t('aiPro.qCashBanks'),
  ];

  return (
    <div className="sales-pro-view settings-pro-view" data-testid={`ai-${mode}-view`}>
      {/* Permanent Safety & Plan/Usage Strip */}
      <div
        style={{
          background: 'linear-gradient(90deg, #ecfdf5 0%, #f8fafc 100%)',
          border: '1px solid #a7f3d0',
          borderRadius: 12,
          padding: '9px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          fontSize: 12.5,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#065f46', fontWeight: 700 }}>
          <Sparkles size={15} />
          <span>{t('ai.humanInLoopNotice')}</span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {lastChecked && (
            <span style={{ color: '#475569', display: 'inline-flex', alignItems: 'center', gap: 4 }} dir="ltr">
              <Clock size={13} /> {fmtTimeShort(lastChecked)}
            </span>
          )}
          <button
            type="button"
            className="btn-ref-outline"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => onNavigateTab('settings.subscription', t('nav.sub.settings_subscription'))}
          >
            <Crown size={13} color="#c99a3b" />
            <span>{planName}</span>
            <span dir="ltr" style={{ color: '#64748b' }}>({statusInfo?.monthly_usage ?? 0}/{statusInfo?.monthly_limit ?? 0})</span>
          </button>
          <button
            type="button"
            className="btn-ref-outline"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => onNavigateTab('settings.ai', t('nav.sub.settings_ai'))}
            data-testid="ai-open-settings-btn"
          >
            <Settings size={13} />
            <span>{t('aiPro.settingsShort')}</span>
          </button>
          <button
            type="button"
            className="btn-ref-teal"
            style={{ padding: '4px 12px', fontSize: 12 }}
            disabled={refreshing}
            onClick={() => void loadModeData(true)}
            data-testid="ai-scan-now-btn"
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
            <span>{t('aiPro.scanNow')}</span>
          </button>
        </div>
      </div>

      {/* Persistent AI Suite Sub-Navigation */}
      <div className="settings-print-tabstrip" style={{ gap: 6 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {navItems.map((it) => (
            <button
              key={it.id}
              type="button"
              className={mode === it.id ? 'btn-ref-teal' : 'btn-ref-outline'}
              style={{ padding: '6px 12px', fontSize: 12.5 }}
              onClick={() => onNavigateTab(it.tab, it.label)}
              data-testid={`ai-subnav-${it.id}`}
            >
              {it.icon}
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* ================================================================ */}
      {/* 0) AI OVERVIEW & DAILY SMART SUMMARY                             */}
      {/* ================================================================ */}
      {mode === 'overview' && overviewData && (
        <>
          <div className="sales-pro-hero">
            <div className="sales-pro-hero-start">
              <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
                <Sparkles size={20} />
              </span>
              <div>
                <h1 className="ref-page-title">{t('nav.sub.ai_overview')}</h1>
                <p className="card-subtitle">{t('ai.hubSubtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => onNavigateTab('ai.insights', t('nav.sub.ai_insights'))}
            >
              <BarChart3 size={15} />
              <span>{t('nav.sub.ai_insights')}</span>
            </button>
          </div>

          {/* Daily Smart Summary Card */}
          {overviewData.daily_summary && (
            <div className="settings-pro-section-card" style={{ borderColor: '#c99a3b' }} data-testid="ai-daily-summary">
              <div className="settings-pro-section-head">
                <h2 className="settings-pro-section-title">
                  <Sparkles size={16} color="#c99a3b" /> {t('aiPro.dailySummaryTitle')}
                </h2>
                <span className="pill-badge pill-gold" dir="ltr">{overviewData.daily_summary.date}</span>
              </div>
              <div className="settings-pro-section-body">
                <p style={{ margin: '0 0 12px', fontSize: 14.5, fontWeight: 700, color: '#0b2142', lineHeight: 1.7 }}>
                  {overviewData.daily_summary.summary_text}
                </p>
                <div className="sales-pro-kpi-strip">
                  <div className="sales-pro-kpi">
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><AlertTriangle size={17} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('aiPro.kpiCriticalAlerts')}</span>
                      <span className="sales-pro-kpi-value" dir="ltr">{overviewData.counts.critical_alerts}</span>
                    </div>
                  </div>
                  <div className="sales-pro-kpi">
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><ShoppingBag size={17} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('nav.sub.ai_purchase_suggestions')}</span>
                      <span className="sales-pro-kpi-value" dir="ltr">{overviewData.counts.purchase_suggestions}</span>
                    </div>
                  </div>
                  <div className="sales-pro-kpi">
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><ShieldAlert size={17} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('aiPro.kpiAnomalies')}</span>
                      <span className="sales-pro-kpi-value" dir="ltr">{overviewData.counts.anomalies}</span>
                    </div>
                  </div>
                  <div className="sales-pro-kpi">
                    <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><Upload size={17} /></span>
                    <div className="sales-pro-kpi-meta">
                      <span className="sales-pro-kpi-label">{t('aiPro.kpiPendingOcr')}</span>
                      <span className="sales-pro-kpi-value" dir="ltr">{overviewData.counts.pending_ocr_drafts}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5 Large Executive AI Tool Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
            {[
              {
                key: 'assistant',
                tab: 'ai.assistant',
                title: t('nav.sub.ai_assistant'),
                desc: t('aiPro.toolDescAssistant'),
                count: conversations.length,
                countLabel: t('aiPro.conversationsCount'),
                color: '#7c3aed',
                icon: <MessageSquare size={22} color="#fff" />,
                last: overviewData.last_activity?.assistant,
              },
              {
                key: 'ocr',
                tab: 'ai.ocr',
                title: t('nav.sub.ai_ocr'),
                desc: t('aiPro.toolDescOcr'),
                count: overviewData.counts.pending_ocr_drafts,
                countLabel: t('aiPro.kpiPendingOcr'),
                color: '#0d9488',
                icon: <Upload size={22} color="#fff" />,
                last: overviewData.last_activity?.ocr,
              },
              {
                key: 'alerts',
                tab: 'ai.alerts',
                title: t('nav.sub.ai_alerts'),
                desc: t('aiPro.toolDescAlerts'),
                count: overviewData.counts.total_alerts,
                countLabel: t('aiPro.activeAlertsLabel'),
                color: '#dc2626',
                icon: <AlertTriangle size={22} color="#fff" />,
                last: overviewData.last_activity?.alerts,
              },
              {
                key: 'purchase_suggestions',
                tab: 'ai.purchase_suggestions',
                title: t('nav.sub.ai_purchase_suggestions'),
                desc: t('aiPro.toolDescPurchase'),
                count: overviewData.counts.purchase_suggestions,
                countLabel: t('aiPro.suggestedItemsLabel'),
                color: '#c99a3b',
                icon: <ShoppingBag size={22} color="#fff" />,
                last: overviewData.last_activity?.purchase_suggestions,
              },
              {
                key: 'anomalies',
                tab: 'ai.anomalies',
                title: t('nav.sub.ai_anomalies'),
                desc: t('aiPro.toolDescAnomalies'),
                count: overviewData.counts.anomalies,
                countLabel: t('aiPro.kpiAnomalies'),
                color: '#2563eb',
                icon: <ShieldAlert size={22} color="#fff" />,
                last: overviewData.last_activity?.anomalies,
              },
            ].map((tool) => (
              <div
                key={tool.key}
                className="settings-plan-card"
                style={{ padding: 18, gap: 12 }}
                data-testid={`ai-overview-card-${tool.key}`}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ width: 44, height: 44, borderRadius: 12, background: tool.color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                      {tool.icon}
                    </span>
                    <span className="pill-badge pill-slate" dir="ltr" style={{ fontWeight: 800 }}>
                      {tool.count} {tool.countLabel}
                    </span>
                  </div>
                  <h3 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 800, color: '#0b2142' }}>{tool.title}</h3>
                  <p style={{ margin: 0, fontSize: 13, color: '#475569', lineHeight: 1.6 }}>{tool.desc}</p>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid #eef2f6', gap: 8 }}>
                  <span style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{fmtTimeShort(tool.last)}</span>
                  <button
                    type="button"
                    className="btn-ref-teal"
                    style={{ padding: '6px 14px', fontSize: 12.5 }}
                    onClick={() => onNavigateTab(tool.tab, tool.title)}
                  >
                    <span>{t('notifCenter.openBtn')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ================================================================ */}
      {/* 1) REPORT ASSISTANT — FULL EXECUTIVE CHAT + HISTORY              */}
      {/* ================================================================ */}
      {mode === 'assistant' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 270px), 1fr))', gap: 16, alignItems: 'start' }}>
          {/* Saved Conversations Sidebar */}
          <div className="settings-pro-section-card" style={{ maxWidth: '100%' }}>
            <div className="settings-pro-section-head">
              <h2 className="settings-pro-section-title">
                <History size={15} color="#7c3aed" /> {t('aiPro.chatHistoryTitle')}
              </h2>
              <button
                type="button"
                className="btn-ref-teal"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => setActiveConvId(null)}
                data-testid="ai-new-chat-btn"
              >
                <Plus size={13} /> {t('aiPro.newChat')}
              </button>
            </div>
            <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="topbar-search" style={{ width: '100%' }}>
                <Search size={14} className="topbar-search-icon" />
                <input
                  className="input"
                  style={{ width: '100%', paddingInlineStart: 32 }}
                  placeholder={t('aiPro.searchChatsPlaceholder')}
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 420, overflowY: 'auto' }}>
                {conversations
                  .filter((c) => !chatSearch.trim() || c.title.toLowerCase().includes(chatSearch.trim().toLowerCase()))
                  .map((c) => (
                    <div
                      key={c.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        padding: '9px 11px',
                        borderRadius: 10,
                        cursor: 'pointer',
                        border: `1px solid ${c.id === activeConvId ? '#0d9488' : '#e2e8f0'}`,
                        background: c.id === activeConvId ? '#f0fdfa' : '#ffffff',
                      }}
                      onClick={() => setActiveConvId(c.id)}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: '#0b2142', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {c.title}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{fmtTimeShort(c.updatedAt)}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t('common.delete')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConversations((prev) => prev.filter((x) => x.id !== c.id));
                          if (activeConvId === c.id) setActiveConvId(null);
                        }}
                      >
                        <Trash2 size={14} color="#dc2626" />
                      </button>
                    </div>
                  ))}
                {conversations.length === 0 && (
                  <div className="card-subtitle" style={{ textAlign: 'center', padding: 14 }}>{t('aiPro.noSavedChats')}</div>
                )}
              </div>
            </div>
          </div>

          {/* Main Chat Workspace (spans wider on desktop via grid) */}
          <div className="settings-pro-section-card" style={{ gridColumn: 'span 2', minWidth: 0 }}>
            <div className="settings-pro-section-head">
              <h2 className="settings-pro-section-title">
                <Sparkles size={16} color="#7c3aed" /> {t('ai.assistantTitle')}
              </h2>
              <span className="pill-badge pill-teal">{session?.active_company?.name}</span>
            </div>

            <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Expanded 8 Quick Questions */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                {expandedQuickQuestions.map((qq, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="btn-ref-outline"
                    style={{ fontSize: 12, padding: '8px 10px', justifyContent: 'flex-start', textAlign: 'start', minHeight: 40 }}
                    onClick={() => void handleAsk(qq)}
                    data-testid={`ai-quick-q-${idx + 1}`}
                  >
                    <Sparkles size={13} color="#7c3aed" style={{ flexShrink: 0 }} />
                    <span>{qq}</span>
                  </button>
                ))}
              </div>

              {/* Chat Thread Bubbles */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 220, maxHeight: 520, overflowY: 'auto', padding: '4px 2px' }}>
                {!activeConv || activeConv.messages.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '36px 16px', color: '#64748b' }}>
                    <MessageSquare size={32} color="#94a3b8" style={{ marginBottom: 8 }} />
                    <div style={{ fontWeight: 700, color: '#0b2142', marginBottom: 4 }}>{t('aiPro.chatWelcomeTitle')}</div>
                    <div style={{ fontSize: 13 }}>{t('aiPro.chatWelcomeDesc')}</div>
                  </div>
                ) : (
                  activeConv.messages.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        alignSelf: m.role === 'user' ? 'flex-start' : 'stretch',
                        maxWidth: m.role === 'user' ? '85%' : '100%',
                        padding: '12px 15px',
                        borderRadius: 14,
                        background: m.role === 'user' ? '#0b2142' : '#f8fafc',
                        color: m.role === 'user' ? '#ffffff' : '#0b2142',
                        border: m.role === 'user' ? 'none' : '1px solid #dbe4ef',
                      }}
                      data-testid={m.role === 'assistant' ? 'ai-answer-card' : 'ai-user-bubble'}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 11, opacity: 0.78, flexWrap: 'wrap' }}>
                        <strong>{m.role === 'user' ? session?.user?.full_name || 'أنت' : 'LEDAR AI'}</strong>
                        <span dir="ltr">{fmtTimeShort(m.time)}</span>
                      </div>

                      <div style={{ whiteSpace: 'pre-line', fontSize: 14.5, fontWeight: m.role === 'assistant' ? 700 : 600, lineHeight: 1.7 }} data-testid={m.role === 'assistant' ? 'ai-answer-text' : undefined}>
                        {m.role === 'assistant' ? normalizeCurrencyText(m.text) : m.text}
                      </div>

                      {m.role === 'assistant' && m.entity_card && (
                        <div
                          style={{
                            marginTop: 10,
                            padding: '12px 14px',
                            borderRadius: 12,
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 12,
                            flexWrap: 'wrap',
                          }}
                          data-testid="ai-entity-card"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            {m.entity_card.image_url !== undefined && (
                              <ProductThumbnail src={m.entity_card.image_url} name={m.entity_card.title} size="xs" />
                            )}
                            <div>
                              <div style={{ fontWeight: 800, color: '#0b2142', fontSize: 14 }}>{m.entity_card.title}</div>
                              {m.entity_card.subtitle && (
                                <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>{normalizeCurrencyText(m.entity_card.subtitle)}</div>
                              )}
                            </div>
                          </div>
                          {m.entity_card.actions && m.entity_card.actions.length > 0 && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {m.entity_card.actions.map((act, ai) =>
                                act.external_url ? (
                                  <a
                                    key={ai}
                                    href={act.external_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-ref-outline"
                                    style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none', color: '#059669', borderColor: '#a7f3d0' }}
                                  >
                                    <ExternalLink size={12} /> {act.label}
                                  </a>
                                ) : (
                                  <button
                                    key={ai}
                                    type="button"
                                    className="btn-ref-teal"
                                    style={{ padding: '5px 10px', fontSize: 12 }}
                                    onClick={() => act.target_tab && onNavigateTab(act.target_tab, act.target_label)}
                                  >
                                    <ExternalLink size={12} /> {act.label}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {m.role === 'assistant' && m.inline_alerts && m.inline_alerts.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                          {m.inline_alerts.map((al, ai) => (
                            <div
                              key={ai}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 10,
                                flexWrap: 'wrap',
                                padding: '8px 12px',
                                borderRadius: 10,
                                background: al.severity === 'CRITICAL' ? '#fef2f2' : '#fffbeb',
                                border: `1px solid ${al.severity === 'CRITICAL' ? '#fecaca' : '#fde68a'}`,
                                color: al.severity === 'CRITICAL' ? '#991b1b' : '#92400e',
                                fontSize: 12.5,
                                fontWeight: 700,
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <AlertTriangle size={14} /> {al.text}
                              </span>
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '3px 9px', fontSize: 11.5 }}
                                onClick={() => onNavigateTab(al.target_tab, al.target_label)}
                              >
                                <ExternalLink size={11} /> {al.target_label}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {m.role === 'assistant' && m.metrics && m.metrics.length > 0 && (
                        <div className="sales-pro-kpi-strip" style={{ marginTop: 12 }}>
                          {m.metrics.map((mt, i) => (
                            <div key={i} className="sales-pro-kpi" style={{ padding: '10px 12px' }}>
                              <div className="sales-pro-kpi-meta">
                                <span className="sales-pro-kpi-label">{normalizeCurrencyText(mt.label)}</span>
                                <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 15 }}>{normalizeCurrencyText(mt.value)}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {m.role === 'assistant' && m.breakdown && m.breakdown.length > 0 && (
                        <div className="table-wrap" style={{ marginTop: 10 }}>
                          <table className="navy-table">
                            <tbody>
                              {m.breakdown.slice(0, 8).map((b, i) => (
                                <tr key={i} style={{ cursor: 'pointer' }} onClick={() => onNavigateTab(b.target_tab, b.target_label)}>
                                  <td style={{ fontWeight: 700 }}>{b.label}</td>
                                  <td dir="ltr" className="num-cell" style={{ color: '#0d9488', fontWeight: 800 }}>{b.value}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {m.role === 'assistant' && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10, paddingTop: 8, borderTop: '1px solid #e2e8f0' }}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5, color: '#475569' }}>
                            {m.source && <span className="pill-badge pill-teal">{t('ai.sourceLabel')}: {m.source}</span>}
                            {m.period_label && <span className="pill-badge pill-slate" dir="ltr">{m.period_label}</span>}
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {m.report_tab && (
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '4px 9px', fontSize: 12 }}
                                onClick={() => onNavigateTab(m.report_tab!, m.report_label)}
                                data-testid="ai-open-report-btn"
                              >
                                <ExternalLink size={12} /> {t('ai.openReport')}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-ref-outline"
                              style={{ padding: '4px 9px', fontSize: 12 }}
                              onClick={() => {
                                void navigator.clipboard.writeText(m.text);
                                emitToast({ kind: 'info', title: t('aiPro.copiedAnswer'), message: '' });
                              }}
                            >
                              <Copy size={12} /> {t('aiPro.copyBtn')}
                            </button>
                            {m.breakdown && m.breakdown.length > 0 && (
                              <button
                                type="button"
                                className="btn-ref-outline"
                                style={{ padding: '4px 9px', fontSize: 12 }}
                                onClick={() =>
                                  exportTableToExcel(
                                    'ledar-ai-report.csv',
                                    [t('aiPro.colItem'), t('aiPro.colValue')],
                                    m.breakdown!.map((b) => [b.label, b.value])
                                  )
                                }
                              >
                                <Download size={12} /> CSV
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {m.role === 'assistant' && m.follow_ups && m.follow_ups.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                          {m.follow_ups.map((fq, fi) => (
                            <button
                              key={fi}
                              type="button"
                              className="btn-ref-outline"
                              style={{ fontSize: 11.5, padding: '4px 9px', borderStyle: 'dashed' }}
                              onClick={() => void handleAsk(fq)}
                            >
                              {fq}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Sticky Bottom Chat Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAsk();
                }}
                style={{ display: 'flex', gap: 8, paddingTop: 10, borderTop: '1px solid #e2e8f0' }}
              >
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder={t('ai.askPlaceholder')}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  data-testid="ai-question-input"
                />
                <button type="submit" className="btn-ref-teal" disabled={asking || !question.trim()} data-testid="ai-ask-btn">
                  <Send size={15} />
                  <span>{asking ? t('common.loading') : t('ai.askBtn')}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 2) OCR INVOICE IMAGE READER + CONFIDENCE + HISTORY               */}
      {/* ================================================================ */}
      {mode === 'ocr' && (
        <>
          <div className="sales-pro-hero">
            <div className="sales-pro-hero-start">
              <span className="sales-pro-icon-box" style={{ backgroundColor: '#0d9488' }}>
                <Upload size={20} />
              </span>
              <div>
                <h1 className="ref-page-title">{t('ai.ocrTitle')}</h1>
                <p className="card-subtitle">{t('ai.ocrHint')}</p>
              </div>
            </div>
          </div>

          <div className="settings-pro-section-card">
            <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setOcrDrag(true);
                }}
                onDragLeave={() => setOcrDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOcrDrag(false);
                  handleSelectOcrFile(e.dataTransfer.files?.[0] ?? null);
                }}
                style={{
                  border: `2px dashed ${ocrDrag ? '#0d9488' : '#94a3b8'}`,
                  background: ocrDrag ? '#f0fdfa' : '#f8fafc',
                  borderRadius: 14,
                  padding: '24px 18px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <Upload size={28} color="#0d9488" />
                <strong style={{ color: '#0b2142', fontSize: 15 }}>{t('ai.ocrUpload')}</strong>
                <span className="card-subtitle">{t('aiPro.ocrFormatHint')}</span>
                <input
                  ref={ocrInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => handleSelectOcrFile(e.target.files?.[0] ?? null)}
                  data-testid="ai-ocr-file-input"
                />
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn-ref-outline"
                    onClick={() => ocrInputRef.current?.click()}
                    data-testid="ai-ocr-choose-btn"
                  >
                    <Upload size={15} />
                    <span>{t('aiPro.chooseImageBtn')}</span>
                  </button>
                  {ocrSelectedFile && !ocrDraft && (
                    <button
                      type="button"
                      className="btn-ref-teal"
                      disabled={ocrBusy}
                      onClick={() => void handleRunOcrExtract()}
                      data-testid="ai-ocr-extract-btn"
                    >
                      <Sparkles size={15} />
                      <span>{ocrBusy ? t('common.loading') : t('aiPro.extractNowBtn')}</span>
                    </button>
                  )}
                </div>
              </div>

              {ocrPreviewUrl && !ocrDraft && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 12, borderRadius: 12, border: '1px solid #e2e8f0', background: '#ffffff', flexWrap: 'wrap' }}>
                  <img src={ocrPreviewUrl} alt="Preview" style={{ maxHeight: 160, maxWidth: 220, borderRadius: 10, border: '1px solid #cbd5e1', objectFit: 'contain' }} />
                  <div style={{ flex: 1 }}>
                    <strong style={{ color: '#0b2142' }}>{ocrSelectedFile?.name}</strong>
                    <div className="card-subtitle" style={{ marginTop: 4 }}>{t('aiPro.previewReadyHint')}</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Side-by-Side Review Card with Per-Field Confidence */}
          {ocrDraft && (
            <div className="settings-pro-section-card" data-testid="ai-ocr-draft-card">
              <div className="settings-pro-section-head">
                <h2 className="settings-pro-section-title">
                  <Eye size={16} color="#0d9488" /> {t('ai.ocrDraftTitle')}
                </h2>
                <span className="pill-badge pill-gold">
                  {t(`aiPro.ocrStatuses.${ocrDraft.status}`)}
                </span>
              </div>
              <div className="settings-pro-section-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))', gap: 18 }}>
                {ocrPreviewUrl && (
                  <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 10, background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <img src={ocrPreviewUrl} alt="Invoice" style={{ maxHeight: 340, maxWidth: '100%', objectFit: 'contain', borderRadius: 8 }} />
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p className="card-subtitle" style={{ margin: 0 }}>{ocrDraft.review_notice}</p>
                  <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                    {[
                      { key: 'supplier_name', label: t('reports.col.supplier'), dirVal: undefined },
                      { key: 'supplier_invoice_number', label: t('purchases.invoices.supplierInvoiceNumber'), dirVal: 'ltr' as const },
                      { key: 'invoice_date', label: t('accounting.entry.date'), dirVal: 'ltr' as const },
                    ].map((f) => {
                      const conf = Number(ocrDraft.field_confidence?.[f.key] ?? 0.9);
                      const isLow = conf < 0.8;
                      return (
                        <div key={f.key} className="field" style={{ marginBottom: 0 }}>
                          <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>{f.label}</span>
                            <span className={`pill-badge ${isLow ? 'pill-amber' : 'pill-green'}`} dir="ltr" style={{ fontSize: 10.5 }}>
                              {Math.round(conf * 100)}%
                            </span>
                          </label>
                          <input
                            className="input"
                            dir={f.dirVal}
                            style={isLow ? { borderColor: '#f59e0b', background: '#fffbeb' } : undefined}
                            value={ocrDraft[f.key] || ''}
                            onChange={(e) => setOcrDraft({ ...ocrDraft, [f.key]: e.target.value })}
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="table-wrap" style={{ marginTop: 4 }}>
                    <table className="navy-table">
                      <thead>
                        <tr>
                          <th>{t('reports.col.productName')}</th>
                          <th>{t('reports.col.qtyTotal')}</th>
                          <th>{t('reports.col.avgCost')}</th>
                          <th>{t('aiPro.confidenceCol')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                        {(ocrDraft.lines ?? []).map((ln: any, idx: number) => {
                          const lc = Number(ln.confidence ?? 0.9);
                          return (
                            <tr key={idx} style={lc < 0.8 ? { background: '#fffbeb' } : undefined}>
                              <td style={{ fontWeight: 700 }}>{ln.product_name}</td>
                              <td dir="ltr" className="num-cell">{formatDecimalString(ln.quantity, true)}</td>
                              <td dir="ltr" className="num-cell">
                                <MoneyInput
                                  className="input"
                                  currency="IQD"
                                  style={{ minWidth: 100 }}
                                  value={String(ln.unit_cost)}
                                  onValueChange={(raw) => {
                                    const nextLines = [...ocrDraft.lines];
                                    nextLines[idx] = { ...ln, unit_cost: raw };
                                    setOcrDraft({ ...ocrDraft, lines: nextLines });
                                  }}
                                />
                              </td>
                              <td>
                                <span className={`pill-badge ${lc < 0.8 ? 'pill-amber' : 'pill-green'}`} dir="ltr">
                                  {Math.round(lc * 100)}%
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 8, borderTop: '1px solid #e2e8f0' }}>
                    <strong dir="ltr" style={{ fontSize: 16, color: '#0b2142' }}>
                      {t('reports.col.total')}: {formatDecimalString(ocrDraft.total_amount, true)} {currencySymbol(ocrDraft.currency)}
                    </strong>
                    {canApprove && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={ocrBusy}
                          onClick={() => void handleDecision('REJECT', 'INVOICE_OCR', { reason: 'تجاهل المستخدم المسودة' })}
                          data-testid="ai-ocr-reject-btn"
                        >
                          <XCircle size={15} /> {t('ai.rejectDraft')}
                        </button>
                        <button
                          type="button"
                          className="btn-ref-teal"
                          disabled={ocrBusy}
                          onClick={() => void handleDecision('APPROVE_DRAFT', 'INVOICE_OCR', ocrDraft)}
                          data-testid="ai-ocr-approve-btn"
                        >
                          <CheckCircle2 size={15} /> {t('ai.approveDraft')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Previous OCR Drafts History */}
          <div className="settings-pro-section-card">
            <div className="settings-pro-section-head">
              <h2 className="settings-pro-section-title">
                <History size={16} color="#0b2142" /> {t('aiPro.ocrHistoryTitle')}
              </h2>
              <span className="pill-badge pill-slate" dir="ltr">{ocrHistory.length}</span>
            </div>
            <div className="settings-pro-section-body">
              {ocrHistory.length === 0 ? (
                <div className="card-subtitle" style={{ textAlign: 'center', padding: 18 }}>{t('common.noData')}</div>
              ) : (
                <div className="table-wrap" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th>{t('accounting.entry.date')}</th>
                        <th>{t('reports.col.supplier')}</th>
                        <th>{t('reports.col.total')}</th>
                        <th>{t('accounting.entry.status')}</th>
                        <th>{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ocrHistory.map((d) => (
                        <tr key={d.id}>
                          <td dir="ltr">{fmtTimeShort(d.created_at)}</td>
                          <td style={{ fontWeight: 700 }}>{d.supplier_name || d.filename}</td>
                          <td dir="ltr" className="num-cell">{d.total ? formatDecimalString(d.total, true) : '—'}</td>
                          <td>
                            <span className={`pill-badge ${d.status === 'SAVED' ? 'pill-green' : d.status === 'REJECTED' ? 'pill-red' : 'pill-amber'}`}>
                              {t(`aiPro.ocrStatuses.${d.status}`)}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                              {d.invoice_id ? (
                                <button
                                  type="button"
                                  className="btn-ref-outline"
                                  style={{ padding: '4px 10px', fontSize: 12 }}
                                  onClick={() => onNavigateTab(`pinvoice:${d.invoice_id}`, d.invoice_number || '')}
                                >
                                  <ExternalLink size={12} /> {d.invoice_number || t('aiPro.openDraftBtn')}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn-ref-outline"
                                  style={{ padding: '4px 10px', fontSize: 12 }}
                                  onClick={() => handleReopenOcrDraft(d)}
                                >
                                  <Eye size={12} /> {t('aiPro.reviewDraftBtn')}
                                </button>
                              )}
                              {canApprove && (
                                <button
                                  type="button"
                                  className="btn-ref-outline"
                                  style={{ padding: '4px 10px', fontSize: 12, color: '#dc2626', borderColor: '#fecaca' }}
                                  disabled={ocrBusy}
                                  onClick={() => void handleDeleteOcrHistory(d.id)}
                                  data-testid={`ai-ocr-delete-${d.id}`}
                                >
                                  <Trash2 size={12} /> {t('common.delete')}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ================================================================ */}
      {/* 3) SMART ALERTS — SEVERITY & TYPE FILTERS + ACK/DISMISS          */}
      {/* ================================================================ */}
      {mode === 'alerts' && (() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawAlerts: any[] = listData?.alerts ?? [];
        const visibleAlerts = rawAlerts.filter((a) => {
          const st = alertStatusMap[a.id];
          if (!showDismissedAlerts && st === 'DISMISSED') return false;
          if (alertSevFilter !== 'ALL' && a.severity !== alertSevFilter) return false;
          if (alertCatFilter !== 'ALL' && a.category !== alertCatFilter) return false;
          return true;
        });
        return (
          <>
            <div className="sales-pro-hero">
              <div className="sales-pro-hero-start">
                <span className="sales-pro-icon-box" style={{ backgroundColor: '#dc2626' }}>
                  <AlertTriangle size={20} />
                </span>
                <div>
                  <h1 className="ref-page-title">{t('ai.alertsTitle')}</h1>
                  <p className="card-subtitle">{t('aiPro.toolDescAlerts')}</p>
                </div>
              </div>
              <span className="pill-badge pill-red" dir="ltr">{visibleAlerts.length}</span>
            </div>

            <div className="settings-pro-section-card settings-pro-section-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as const).map((sv) => (
                  <button
                    key={sv}
                    type="button"
                    className={alertSevFilter === sv ? 'btn-ref-teal' : 'btn-ref-outline'}
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => setAlertSevFilter(sv)}
                  >
                    {t(`aiPro.sev.${sv}`)}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="select" style={{ width: 'auto' }} value={alertCatFilter} onChange={(e) => setAlertCatFilter(e.target.value)}>
                  <option value="ALL">{t('common.all')}</option>
                  {Array.from(new Set(rawAlerts.map((a) => a.category))).map((cat) => (
                    <option key={cat} value={cat}>{t(`aiPro.alertCats.${cat}`)}</option>
                  ))}
                </select>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  <input type="checkbox" checked={showDismissedAlerts} onChange={(e) => setShowDismissedAlerts(e.target.checked)} />
                  <span>{t('aiPro.showHistory')}</span>
                </label>
              </div>
            </div>

            {visibleAlerts.length === 0 ? (
              <div className="settings-pro-section-card settings-pro-section-body" style={{ textAlign: 'center', padding: 44 }}>
                <CheckCircle2 size={38} color="#059669" style={{ marginBottom: 10 }} />
                <div style={{ fontWeight: 800, fontSize: 16, color: '#0b2142', marginBottom: 4 }}>{t('ai.noAlerts')}</div>
                <div className="card-subtitle" dir="ltr">{t('aiPro.lastCheckedLabel')}: {fmtTimeShort(lastChecked)}</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))', gap: 14 }}>
                {visibleAlerts.map((a) => {
                  const st = alertStatusMap[a.id];
                  const borderCol = a.severity === 'CRITICAL' ? '#dc2626' : a.severity === 'WARNING' ? '#d97706' : '#2563eb';
                  return (
                    <div
                      key={a.id}
                      className="settings-pro-section-card settings-pro-section-body"
                      style={{ borderInlineStart: `4px solid ${borderCol}`, opacity: st === 'ACK' || st === 'DISMISSED' ? 0.72 : 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}
                      data-testid={`ai-alert-${a.id}`}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <span className={`pill-badge ${a.severity === 'CRITICAL' ? 'pill-red' : a.severity === 'WARNING' ? 'pill-amber' : 'pill-blue'}`}>
                              {t(`aiPro.sev.${a.severity}`)}
                            </span>
                            <span className="pill-badge pill-slate">
                              {t(`aiPro.alertCats.${a.category}`)}
                            </span>
                          </div>
                          <AlertTriangle size={16} color={borderCol} />
                        </div>
                        <div style={{ fontWeight: 800, color: '#0b2142', marginBottom: 6, fontSize: 14.5 }}>{a.title}</div>
                        <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>{a.detail}</div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid #eef2f6' }}>
                        <button
                          type="button"
                          className="btn-ref-teal"
                          style={{ padding: '5px 10px', fontSize: 12 }}
                          onClick={() => onNavigateTab(a.target_tab, a.target_label)}
                        >
                          <ExternalLink size={12} /> {a.action_label || t('ai.openItem')}
                        </button>
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '5px 9px', fontSize: 12 }}
                          onClick={() => setAlertStatusMap((prev) => ({ ...prev, [a.id]: 'ACK' }))}
                        >
                          <Check size={12} color="#059669" /> {t('aiPro.ackBtn')}
                        </button>
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '5px 9px', fontSize: 12, color: '#dc2626' }}
                          onClick={() => setAlertStatusMap((prev) => ({ ...prev, [a.id]: 'DISMISSED' }))}
                        >
                          <X size={12} /> {t('aiPro.dismissBtn')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        );
      })()}

      {/* ================================================================ */}
      {/* 4) PURCHASE SUGGESTIONS — TABLE + MULTI-SELECT BATCH DRAFT       */}
      {/* ================================================================ */}
      {mode === 'purchase_suggestions' && (() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const suggestions: any[] = listData?.suggestions ?? [];
        const thr = listData?.thresholds;
        return (
          <>
            <div className="sales-pro-hero">
              <div className="sales-pro-hero-start">
                <span className="sales-pro-icon-box" style={{ backgroundColor: '#c99a3b' }}>
                  <ShoppingBag size={20} />
                </span>
                <div>
                  <h1 className="ref-page-title">{t('ai.suggestionsTitle')}</h1>
                  {thr && (
                    <p className="card-subtitle">
                      {t('aiPro.coverageDays')}: {thr.purchase_coverage_days} • {t('aiPro.safetyMarginPct')}: {thr.purchase_safety_margin_pct}%
                    </p>
                  )}
                </div>
              </div>
              {canApprove && selectedProdIds.size > 0 && (
                <button
                  type="button"
                  className="btn-ref-teal"
                  disabled={ocrBusy}
                  onClick={() => void handleCreateBatchPurchaseDraft()}
                  data-testid="ai-batch-purchase-draft-btn"
                >
                  <ShoppingBag size={15} />
                  <span>{t('aiPro.createBatchDraft')} ({selectedProdIds.size})</span>
                </button>
              )}
            </div>

            {suggestions.length === 0 ? (
              <div className="settings-pro-section-card settings-pro-section-body" style={{ textAlign: 'center', padding: 44 }}>
                <CheckCircle2 size={38} color="#059669" style={{ marginBottom: 10 }} />
                <div style={{ fontWeight: 800, fontSize: 16, color: '#0b2142', marginBottom: 4 }}>{t('ai.noSuggestions')}</div>
                <div className="card-subtitle" dir="ltr">{t('aiPro.lastCheckedLabel')}: {fmtTimeShort(lastChecked)}</div>
              </div>
            ) : (
              <div className="settings-pro-section-card">
                <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
                  <table className="navy-table">
                    <thead>
                      <tr>
                        <th style={{ width: 38 }}>
                          <input
                            type="checkbox"
                            checked={selectedProdIds.size === suggestions.length && suggestions.length > 0}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedProdIds(new Set(suggestions.map((s) => s.product_id)));
                              else setSelectedProdIds(new Set());
                            }}
                          />
                        </th>
                        <th>{t('reports.col.productName')}</th>
                        <th>{t('purchasesDetail.currentStock')}</th>
                        <th>{t('aiPro.reorderCol')}</th>
                        <th>{t('ai.sold30d')}</th>
                        <th>{t('ai.suggestedQty')}</th>
                        <th>{t('aiPro.lastCostSupplierCol')}</th>
                        <th>{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {suggestions.map((s) => (
                        <tr key={s.product_id}>
                          <td>
                            <input
                              type="checkbox"
                              checked={selectedProdIds.has(s.product_id)}
                              onChange={(e) => {
                                setSelectedProdIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(s.product_id);
                                  else next.delete(s.product_id);
                                  return next;
                                });
                              }}
                            />
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <ProductThumbnail src={s.image_url} name={s.product_name} size="xs" />
                              <div>
                                <div style={{ fontWeight: 800, color: '#0b2142' }}>{s.product_name}</div>
                                <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{s.product_code}</div>
                                <div style={{ fontSize: 11.5, color: '#0f766e', marginTop: 2 }}>{s.reason}</div>
                              </div>
                            </div>
                          </td>
                          <td dir="ltr" className="num-cell" style={{ color: '#dc2626', fontWeight: 800 }}>{formatDecimalString(s.current_qty, true)}</td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(s.reorder_level, true)}</td>
                          <td dir="ltr" className="num-cell">{formatDecimalString(s.sold_last_30d, true)}</td>
                          <td dir="ltr" className="num-cell" style={{ color: '#0d9488', fontWeight: 800 }}>{formatDecimalString(s.suggested_qty, true)}</td>
                          <td>
                            <div dir="ltr" style={{ fontWeight: 700 }}>{formatDecimalString(s.unit_cost_iqd, true)} {t('common.iqdShort')}</div>
                            <div style={{ fontSize: 11.5, color: '#64748b' }}>{s.preferred_supplier}</div>
                          </td>
                          <td>
                            {canApprove && (
                              <button
                                type="button"
                                className="btn-ref-teal"
                                style={{ padding: '5px 10px', fontSize: 12 }}
                                disabled={ocrBusy}
                                onClick={() =>
                                  void handleDecision('APPROVE_DRAFT', 'PURCHASE_SUGGESTION', {
                                    supplier_name: s.preferred_supplier,
                                    lines: [{ product_id: s.product_id, quantity: s.suggested_qty, unit_cost: s.unit_cost_iqd }],
                                  })
                                }
                              >
                                <ShoppingBag size={13} /> {t('ai.createPurchaseDraft')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Purchase Suggestions Cards */}
                <div className="mobile-cards-list">
                  {suggestions.map((s) => (
                    <div key={`mob-${s.product_id}`} className="mobile-data-card">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                        <ProductThumbnail src={s.image_url} name={s.product_name} size="xs" />
                        <div style={{ flex: 1 }}>
                          <strong style={{ color: '#0b2142' }}>{s.product_name}</strong>
                          <div style={{ fontSize: 11.5, color: '#64748b' }}>{s.preferred_supplier}</div>
                        </div>
                      </div>
                      <div style={{ fontSize: 12, color: '#0f766e', marginBottom: 8 }}>{s.reason}</div>
                      <div className="mobile-card-grid">
                        <div><span>{t('purchasesDetail.currentStock')}</span><strong dir="ltr" style={{ color: '#dc2626' }}>{formatDecimalString(s.current_qty, true)}</strong></div>
                        <div><span>{t('ai.suggestedQty')}</span><strong dir="ltr" style={{ color: '#0d9488' }}>{formatDecimalString(s.suggested_qty, true)}</strong></div>
                      </div>
                      {canApprove && (
                        <button
                          type="button"
                          className="btn-ref-teal"
                          style={{ width: '100%', marginTop: 10, justifyContent: 'center' }}
                          disabled={ocrBusy}
                          onClick={() =>
                            void handleDecision('APPROVE_DRAFT', 'PURCHASE_SUGGESTION', {
                              supplier_name: s.preferred_supplier,
                              lines: [{ product_id: s.product_id, quantity: s.suggested_qty, unit_cost: s.unit_cost_iqd }],
                            })
                          }
                        >
                          <ShoppingBag size={14} /> {t('ai.createPurchaseDraft')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        );
      })()}

      {/* ================================================================ */}
      {/* 5) ANOMALY & ERROR DETECTION — 10 CHECKS + MATRIX + HISTORY      */}
      {/* ================================================================ */}
      {mode === 'anomalies' && (() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawAnoms: any[] = listData?.anomalies ?? [];
        const defaultCheckTypes = [
          'DUPLICATE_ENTRY',
          'DUPLICATE_INVOICE',
          'NEGATIVE_AMOUNT',
          'UNBALANCED_ENTRY',
          'UNPOSTED_MISSING_JE',
          'NEGATIVE_STOCK',
          'BELOW_COST_SALE',
          'UNUSUAL_DISCOUNT',
          'DUPLICATE_OPENING',
          'STAGNANT_PRODUCT',
        ];
        const checksSummary: Array<{ type: string; count: number; status: string }> =
          Array.isArray(listData?.checks_summary) && listData.checks_summary.length > 0
            ? listData.checks_summary
            : defaultCheckTypes.map((tp) => {
                const cnt = rawAnoms.filter((a) => a.type === tp).length;
                return { type: tp, count: cnt, status: cnt > 0 ? 'ISSUES' : 'CLEAN' };
              });
        const visibleAnoms = rawAnoms.filter((an) => {
          if (!showDismissedAnoms && dismissedAnoms[an.id]) return false;
          if (anomSevFilter !== 'ALL' && an.severity !== anomSevFilter) return false;
          if (anomTypeFilter !== 'ALL' && an.type !== anomTypeFilter) return false;
          return true;
        });
        const dismissedEntries = Object.entries(dismissedAnoms);
        return (
          <>
            <div className="sales-pro-hero">
              <div className="sales-pro-hero-start">
                <span className="sales-pro-icon-box" style={{ backgroundColor: '#2563eb' }}>
                  <ShieldAlert size={20} />
                </span>
                <div>
                  <h1 className="ref-page-title">{t('ai.anomaliesTitle')}</h1>
                  <p className="card-subtitle">{t('aiPro.toolDescAnomalies')}</p>
                </div>
              </div>
              <span className="pill-badge pill-blue" dir="ltr">{visibleAnoms.length}</span>
            </div>

            {/* Executed Checks Summary Matrix (Always visible even when count = 0) */}
            <div className="settings-pro-section-card" data-testid="ai-anomalies-checks-matrix">
              <div className="settings-pro-section-head">
                <h2 className="settings-pro-section-title">
                  <FileSearch size={16} color="#2563eb" /> {t('aiPro.executedChecksTitle')}
                </h2>
                <span className="pill-badge pill-slate" dir="ltr">
                  {checksSummary.length} {t('aiPro.checksCountLabel')}
                </span>
              </div>
              <div className="settings-pro-section-body">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 10 }}>
                  {checksSummary.map((chk) => {
                    const active = anomTypeFilter === chk.type;
                    const hasIssues = chk.count > 0;
                    return (
                      <button
                        key={chk.type}
                        type="button"
                        onClick={() => setAnomTypeFilter(active ? 'ALL' : chk.type)}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '10px 12px',
                          borderRadius: 10,
                          cursor: 'pointer',
                          textAlign: 'start',
                          border: `1px solid ${active ? '#2563eb' : hasIssues ? '#fecaca' : '#d1fae5'}`,
                          background: active ? '#eff6ff' : hasIssues ? '#fef2f2' : '#f0fdf4',
                          color: '#0b2142',
                        }}
                        data-testid={`ai-check-chip-${chk.type}`}
                      >
                        <span style={{ fontSize: 12.5, fontWeight: 700 }}>{t(`aiPro.anomTypes.${chk.type}`)}</span>
                        <span
                          className={`pill-badge ${hasIssues ? 'pill-red' : 'pill-green'}`}
                          dir="ltr"
                          style={{ fontWeight: 800, minWidth: 28, justifyContent: 'center' }}
                        >
                          {chk.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="settings-pro-section-card settings-pro-section-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as const).map((sv) => (
                  <button
                    key={sv}
                    type="button"
                    className={anomSevFilter === sv ? 'btn-ref-teal' : 'btn-ref-outline'}
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => setAnomSevFilter(sv)}
                  >
                    {t(`aiPro.sev.${sv}`)}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="select" style={{ width: 'auto' }} value={anomTypeFilter} onChange={(e) => setAnomTypeFilter(e.target.value)}>
                  <option value="ALL">{t('common.all')}</option>
                  {checksSummary.map((chk) => (
                    <option key={chk.type} value={chk.type}>
                      {t(`aiPro.anomTypes.${chk.type}`)} ({chk.count})
                    </option>
                  ))}
                </select>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  <input type="checkbox" checked={showDismissedAnoms} onChange={(e) => setShowDismissedAnoms(e.target.checked)} />
                  <span>{t('aiPro.showHistory')}</span>
                </label>
              </div>
            </div>

            {visibleAnoms.length === 0 ? (
              <div className="settings-pro-section-card settings-pro-section-body" style={{ textAlign: 'center', padding: 44 }}>
                <FileSearch size={38} color="#059669" style={{ marginBottom: 10 }} />
                <div style={{ fontWeight: 800, fontSize: 16, color: '#0b2142', marginBottom: 4 }}>{t('ai.noAnomalies')}</div>
                <div className="card-subtitle" dir="ltr">{t('aiPro.lastCheckedLabel')}: {fmtTimeShort(lastChecked)}</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {visibleAnoms.map((an) => {
                  const dis = dismissedAnoms[an.id];
                  const col = an.severity === 'CRITICAL' ? '#dc2626' : an.severity === 'WARNING' ? '#d97706' : '#2563eb';
                  return (
                    <div
                      key={an.id}
                      className="settings-pro-section-card settings-pro-section-body"
                      style={{ borderInlineStart: `4px solid ${col}`, opacity: dis ? 0.68 : 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
                    >
                      <div style={{ flex: '1 1 280px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 5 }}>
                          <span className={`pill-badge ${an.severity === 'CRITICAL' ? 'pill-red' : an.severity === 'WARNING' ? 'pill-amber' : 'pill-blue'}`}>
                            {t(`aiPro.sev.${an.severity}`)}
                          </span>
                          <span className="pill-badge pill-slate">
                            {t(`aiPro.anomTypes.${an.type}`)}
                          </span>
                          <strong style={{ color: '#0b2142', fontSize: 14.5 }}>{an.title}</strong>
                        </div>
                        <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>{an.detail}</div>
                        {an.suggested_fix && (
                          <div style={{ fontSize: 12, color: '#0f766e', marginTop: 4, fontWeight: 600 }}>
                            {t('aiPro.suggestedFixLabel')}: {an.suggested_fix}
                          </div>
                        )}
                        {dis && (
                          <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>
                            {t('aiPro.dismissedReasonLabel')}: {dis.reason}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-ref-teal"
                          style={{ padding: '6px 12px', fontSize: 12.5 }}
                          onClick={() => onNavigateTab(an.target_tab, an.target_label)}
                        >
                          <ExternalLink size={13} /> {t('ai.openItem')}
                        </button>
                        <button
                          type="button"
                          className="btn-ref-outline"
                          style={{ padding: '6px 10px', fontSize: 12.5, color: '#0f766e', borderColor: '#99f6e4' }}
                          onClick={() => {
                            emitToast({
                              kind: 'info',
                              title: t('aiPro.suggestedActionBtn'),
                              message: an.suggested_fix || an.detail,
                            });
                            onNavigateTab(an.target_tab, an.target_label);
                          }}
                        >
                          <Sparkles size={13} /> {t('aiPro.suggestedActionBtn')}
                        </button>
                        {!dis && (
                          <button
                            type="button"
                            className="btn-ref-outline"
                            style={{ padding: '6px 10px', fontSize: 12.5, color: '#dc2626' }}
                            onClick={() => {
                              setDismissModalAnom({ id: an.id, title: an.title });
                              setDismissReason('');
                            }}
                          >
                            <X size={13} /> {t('aiPro.dismissWithReasonBtn')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Visible Scan History & Dismissed Anomalies Section */}
            {showDismissedAnoms && (
              <div className="settings-pro-section-card" data-testid="ai-anomalies-history-section">
                <div className="settings-pro-section-head">
                  <h2 className="settings-pro-section-title">
                    <History size={16} color="#0b2142" /> {t('aiPro.anomHistorySectionTitle')}
                  </h2>
                  <span className="pill-badge pill-slate" dir="ltr">
                    {t('aiPro.lastCheckedLabel')}: {fmtTimeShort(lastChecked)}
                  </span>
                </div>
                <div className="settings-pro-section-body">
                  {dismissedEntries.length === 0 ? (
                    <div className="card-subtitle" style={{ textAlign: 'center', padding: 14 }}>
                      {t('aiPro.noDismissedAnoms')}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {dismissedEntries.map(([id, info]) => {
                        const match = rawAnoms.find((a) => a.id === id);
                        return (
                          <div
                            key={id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              flexWrap: 'wrap',
                              padding: '10px 12px',
                              borderRadius: 10,
                              border: '1px solid #e2e8f0',
                              background: '#f8fafc',
                            }}
                          >
                            <div>
                              <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{match?.title || id}</strong>
                              <div style={{ fontSize: 12, color: '#b45309', marginTop: 2 }}>
                                {t('aiPro.dismissedReasonLabel')}: {info.reason}
                              </div>
                              <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">{fmtTimeShort(info.at)}</div>
                            </div>
                            <button
                              type="button"
                              className="btn-ref-outline"
                              style={{ padding: '4px 10px', fontSize: 12 }}
                              onClick={() => {
                                setDismissedAnoms((prev) => {
                                  const next = { ...prev };
                                  delete next[id];
                                  return next;
                                });
                                emitToast({ kind: 'success', title: t('aiPro.restoredToast'), message: '' });
                              }}
                            >
                              {t('aiPro.restoreBtn')}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        );
      })()}

      {/* ================================================================ */}
      {/* 6) EXECUTIVE INSIGHTS (CASH FORECAST, OVERDUE, PROFITABILITY)    */}
      {/* ================================================================ */}
      {mode === 'insights' && insightsData && (
        <AIInsightsPanel data={insightsData} onNavigateTab={onNavigateTab} />
      )}

      {/* Dismiss Anomaly With Reason Modal */}
      {dismissModalAnom && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setDismissModalAnom(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ledar-modal-header">
              <h3 className="card-title" style={{ margin: 0 }}>{t('aiPro.dismissWithReasonBtn')}</h3>
              <button type="button" className="ledar-modal-close-btn" onClick={() => setDismissModalAnom(null)} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <p className="card-subtitle" style={{ marginBottom: 12 }}>{dismissModalAnom.title}</p>
            <div className="field">
              <label className="field-label">{t('vouchers.reason')} *</label>
              <input
                className="input"
                value={dismissReason}
                onChange={(e) => setDismissReason(e.target.value)}
                autoFocus
                placeholder={t('aiPro.dismissReasonPlaceholder')}
              />
            </div>
            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDismissModalAnom(null)}>{t('common.cancel')}</button>
              <button
                type="button"
                className="btn-ref-teal"
                disabled={!dismissReason.trim()}
                onClick={() => {
                  setDismissedAnoms((prev) => ({
                    ...prev,
                    [dismissModalAnom.id]: { reason: dismissReason.trim(), at: new Date().toISOString() },
                  }));
                  setDismissModalAnom(null);
                  emitToast({ kind: 'info', title: t('aiPro.dismissedToast'), message: '' });
                }}
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
