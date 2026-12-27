import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  ExternalLink,
  FileSearch,
  Lock,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import { ProductThumbnail } from '../../components/ProductThumbnail';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

export type AIMode = 'assistant' | 'ocr' | 'alerts' | 'purchase_suggestions' | 'anomalies';

interface AIAssistantViewProps {
  mode: AIMode;
  onNavigateTab: (tabId: string, label?: string) => void;
}

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({ mode, onNavigateTab }) => {
  const { t } = useI18n();
  const { session } = useAuth();

  const [statusLoading, setStatusLoading] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [canApprove, setCanApprove] = useState(false);

  // Assistant state
  const [question, setQuestion] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [answer, setAnswer] = useState<any>(null);
  const [asking, setAsking] = useState(false);

  // OCR state
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [ocrDraft, setOcrDraft] = useState<any>(null);
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);

  // Alerts / Suggestions / Anomalies
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [listData, setListData] = useState<any>(null);
  const [hubStats, setHubStats] = useState<{ alerts: number; suggestions: number; anomalies: number } | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadStatusAndData = useCallback(async () => {
    setStatusLoading(true);
    try {
      const st = await apiRequest<{ enabled: boolean; can_approve_drafts: boolean }>('/api/v1/ai/status/');
      setAiEnabled(st.enabled);
      setCanApprove(st.can_approve_drafts);
      if (st.enabled) {
        if (mode === 'assistant') {
          const [al, sg, an] = await Promise.all([
            apiRequest<{ alerts: unknown[] }>('/api/v1/ai/alerts/').catch(() => ({ alerts: [] })),
            apiRequest<{ suggestions: unknown[] }>('/api/v1/ai/purchase-suggestions/').catch(() => ({ suggestions: [] })),
            apiRequest<{ anomalies: unknown[] }>('/api/v1/ai/anomalies/').catch(() => ({ anomalies: [] })),
          ]);
          setHubStats({
            alerts: al.alerts?.length ?? 0,
            suggestions: sg.suggestions?.length ?? 0,
            anomalies: an.anomalies?.length ?? 0,
          });
        } else if (mode === 'alerts') {
          setListData(await apiRequest('/api/v1/ai/alerts/'));
        } else if (mode === 'purchase_suggestions') {
          setListData(await apiRequest('/api/v1/ai/purchase-suggestions/'));
        } else if (mode === 'anomalies') {
          setListData(await apiRequest('/api/v1/ai/anomalies/'));
        }
      }
    } catch {
      setAiEnabled(false);
    } finally {
      setStatusLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadStatusAndData();
  }, [loadStatusAndData, session?.active_company?.id]);

  const handleAsk = async (qText?: string) => {
    const q = (qText ?? question).trim();
    if (!q) return;
    setQuestion(q);
    setAsking(true);
    setMsg(null);
    try {
      const res = await apiRequest('/api/v1/ai/ask/', {
        method: 'POST',
        body: { question: q },
      });
      setAnswer(res);
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setAsking(false);
    }
  };

  const handleOcrUpload = async (file: File | null) => {
    if (!file) return;
    setOcrBusy(true);
    setMsg(null);
    setOcrPreviewUrl(URL.createObjectURL(file));
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiUpload('/api/v1/ai/ocr-invoice/', fd);
      setOcrDraft(res);
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setOcrBusy(false);
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleDecision = async (decision: 'APPROVE_DRAFT' | 'REJECT', sourceKind: string, payload: any) => {
    setOcrBusy(true);
    setMsg(null);
    try {
      const res = await apiRequest<{ status: string; invoice_number?: string }>('/api/v1/ai/draft-decision/', {
        method: 'POST',
        body: { decision, source_kind: sourceKind, payload },
      });
      if (decision === 'APPROVE_DRAFT') {
        setMsg({ type: 'success', text: t('ai.draftApproved', { number: res.invoice_number ?? '' }) });
        setOcrDraft(null);
      } else {
        setMsg({ type: 'success', text: t('ai.draftRejected') });
        setOcrDraft(null);
      }
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setOcrBusy(false);
    }
  };

  if (statusLoading) {
    return <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#64748b' }}>{t('common.loading')}</div>;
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

  return (
    <div data-testid={`ai-${mode}-view`}>
      {/* Safety banner */}
      <div
        style={{
          background: '#ecfdf5',
          border: '1px solid #a7f3d0',
          color: '#065f46',
          borderRadius: 12,
          padding: '10px 14px',
          marginBottom: 16,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        <Sparkles size={16} />
        <span>{t('ai.humanInLoopNotice')}</span>
      </div>

      {msg && (
        <div className={`alert ${msg.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {/* 1) REPORT ASSISTANT */}
      {mode === 'assistant' && (
        <>
          <div className="sales-pro-hero">
            <div className="sales-pro-hero-start">
              <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
                <Sparkles size={20} />
              </span>
              <div>
                <h1 className="ref-page-title">{t('ai.assistantTitle')}</h1>
                <p className="card-subtitle" style={{ marginTop: 3 }}>{t('ai.hubSubtitle')}</p>
              </div>
            </div>
            <span className="pill-badge pill-teal">{session?.active_company?.name}</span>
          </div>

          {/* Executive AI Capability Cards */}
          <div className="kpi-grid-4" style={{ marginBottom: 18 }}>
            <button
              type="button"
              className="dash-kpi-card dash-kpi-emerald dash-clickable-card"
              onClick={() => onNavigateTab('ai.ocr', t('nav.sub.ai_ocr'))}
              data-testid="ai-hub-ocr"
            >
              <span className="dash-kpi-circle kpi-icon-green"><Upload size={20} /></span>
              <div className="kpi-label">{t('nav.sub.ai_ocr')}</div>
              <div className="dash-kpi-sub">{t('ai.ocrHint')}</div>
            </button>
            <button
              type="button"
              className="dash-kpi-card dash-kpi-rose dash-clickable-card"
              onClick={() => onNavigateTab('ai.alerts', t('nav.sub.ai_alerts'))}
              data-testid="ai-hub-alerts"
            >
              <span className="dash-kpi-circle kpi-icon-red"><AlertTriangle size={20} /></span>
              <div className="kpi-label">{t('nav.sub.ai_alerts')}</div>
              <div className="kpi-value" dir="ltr">{hubStats ? hubStats.alerts : '…'}</div>
            </button>
            <button
              type="button"
              className="dash-kpi-card dash-kpi-gold dash-clickable-card"
              onClick={() => onNavigateTab('ai.purchase_suggestions', t('nav.sub.ai_purchase_suggestions'))}
              data-testid="ai-hub-suggestions"
            >
              <span className="dash-kpi-circle kpi-icon-gold"><ShoppingBag size={20} /></span>
              <div className="kpi-label">{t('nav.sub.ai_purchase_suggestions')}</div>
              <div className="kpi-value" dir="ltr">{hubStats ? hubStats.suggestions : '…'}</div>
            </button>
            <button
              type="button"
              className="dash-kpi-card dash-kpi-blue dash-clickable-card"
              onClick={() => onNavigateTab('ai.anomalies', t('nav.sub.ai_anomalies'))}
              data-testid="ai-hub-anomalies"
            >
              <span className="dash-kpi-circle kpi-icon-blue"><ShieldAlert size={20} /></span>
              <div className="kpi-label">{t('nav.sub.ai_anomalies')}</div>
              <div className="kpi-value" dir="ltr">{hubStats ? hubStats.anomalies : '…'}</div>
            </button>
          </div>

          <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk();
              }}
              style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}
            >
              <input
                className="input"
                style={{ flex: '1 1 260px' }}
                placeholder={t('ai.askPlaceholder')}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                data-testid="ai-question-input"
              />
              <button type="submit" className="btn-ref-teal" disabled={asking || !question.trim()} data-testid="ai-ask-btn">
                <Send size={15} />
                <span>{t('ai.askBtn')}</span>
              </button>
            </form>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 14 }}>
              {[t('ai.quickQ1'), t('ai.quickQ2'), t('ai.quickQ3'), t('ai.quickQ4')].map((qq, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="btn-ref-outline"
                  style={{ fontSize: 12.5, padding: '10px 12px', justifyContent: 'flex-start', textAlign: 'start', minHeight: 44 }}
                  onClick={() => void handleAsk(qq)}
                  data-testid={`ai-quick-q-${idx + 1}`}
                >
                  <Sparkles size={14} color="#7c3aed" style={{ flexShrink: 0 }} />
                  <span>{qq}</span>
                </button>
              ))}
            </div>
          </div>

          {answer && (
            <div className="ref-card ref-card-pad" data-testid="ai-answer-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <span className="pill-badge pill-teal">{t('ai.sourceLabel')}: {answer.source}</span>
                <button
                  type="button"
                  className="btn-ref-outline"
                  onClick={() => onNavigateTab(answer.report_tab, answer.report_label)}
                  data-testid="ai-open-report-btn"
                >
                  <ExternalLink size={14} />
                  <span>{t('ai.openReport')}: {answer.report_label}</span>
                </button>
              </div>
              <div style={{ whiteSpace: 'pre-line', fontSize: 15, fontWeight: 700, color: '#0b2142', lineHeight: 1.75, marginBottom: 16 }} data-testid="ai-answer-text">
                {answer.answer}
              </div>
              {answer.metrics?.length > 0 && (
                <div className="kpi-grid" style={{ marginBottom: 14 }}>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {answer.metrics.map((m: any, idx: number) => (
                    <div key={idx} className="kpi-card">
                      <div className="kpi-body">
                        <div className="kpi-label">{m.label}</div>
                        <div className="kpi-value" dir="ltr">{m.value}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {answer.breakdown?.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {answer.breakdown.map((b: any, idx: number) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 12px',
                        borderRadius: 10,
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        cursor: 'pointer',
                      }}
                      onClick={() => onNavigateTab(b.target_tab, b.target_label)}
                    >
                      <span style={{ fontWeight: 700, color: '#0b2142' }}>{b.label}</span>
                      <strong dir="ltr" style={{ color: '#0d9488' }}>{b.value}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 2) OCR INVOICE READER */}
      {mode === 'ocr' && (
        <>
          <div className="ref-page-header">
            <div>
              <h1 className="ref-page-title">{t('ai.ocrTitle')}</h1>
              <p className="card-subtitle" style={{ marginTop: 4 }}>{t('ai.ocrHint')}</p>
            </div>
          </div>

          <div className="ref-card ref-card-pad" style={{ marginBottom: 18 }}>
            <label
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: 28,
                border: '2px dashed #0d9488',
                borderRadius: 14,
                background: '#f0fdfa',
                cursor: 'pointer',
              }}
            >
              <Upload size={28} color="#0d9488" />
              <strong style={{ color: '#0b2142' }}>{t('ai.ocrUpload')}</strong>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void handleOcrUpload(e.target.files?.[0] ?? null)}
                data-testid="ai-ocr-file-input"
              />
            </label>
          </div>

          {ocrDraft && (
            <div className="ref-card ref-card-pad" data-testid="ai-ocr-draft-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <h3 style={{ margin: 0, color: '#0b2142', fontWeight: 800 }}>{t('ai.ocrDraftTitle')}</h3>
                <span className="pill-badge pill-gold">{ocrDraft.status}</span>
              </div>
              <p className="card-subtitle" style={{ marginBottom: 14 }}>{ocrDraft.review_notice}</p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 14 }}>
                {ocrPreviewUrl && (
                  <img src={ocrPreviewUrl} alt="Invoice preview" style={{ maxHeight: 140, borderRadius: 10, border: '1px solid #dbe4ef', objectFit: 'contain' }} />
                )}
                <div className="field">
                  <label className="field-label">{t('reports.col.supplier')}</label>
                  <input
                    className="input"
                    value={ocrDraft.supplier_name}
                    onChange={(e) => setOcrDraft({ ...ocrDraft, supplier_name: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label className="field-label">{t('accounting.entry.date')}</label>
                  <input
                    className="input"
                    dir="ltr"
                    value={ocrDraft.invoice_date}
                    onChange={(e) => setOcrDraft({ ...ocrDraft, invoice_date: e.target.value })}
                  />
                </div>
              </div>

              <div className="table-wrap" style={{ marginTop: 0, marginBottom: 14 }}>
                <table className="navy-table">
                  <thead>
                    <tr>
                      <th>{t('reports.col.code')}</th>
                      <th>{t('reports.col.productName')}</th>
                      <th>{t('reports.col.qtyTotal')}</th>
                      <th>{t('reports.col.avgCost')}</th>
                      <th>{t('reports.col.total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(ocrDraft.lines ?? []).map((ln: any, idx: number) => (
                      <tr key={idx}>
                        <td dir="ltr"><span className="pill-doc">{ln.product_code}</span></td>
                        <td style={{ fontWeight: 700 }}>{ln.product_name}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(ln.quantity, true)}</td>
                        <td dir="ltr" className="num-cell">{formatDecimalString(ln.unit_cost, true)}</td>
                        <td dir="ltr" className="num-cell" style={{ fontWeight: 800 }}>{formatDecimalString(ln.line_total, true)} {ocrDraft.currency}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <strong dir="ltr" style={{ fontSize: 16, color: '#0b2142' }}>
                  {t('reports.col.total')}: {formatDecimalString(ocrDraft.total_amount, true)} {ocrDraft.currency}
                </strong>
                {canApprove && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={ocrBusy}
                      onClick={() => void handleDecision('REJECT', 'INVOICE_OCR', { reason: 'Rejected by user' })}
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
          )}
        </>
      )}

      {/* 3) SMART ALERTS */}
      {mode === 'alerts' && (
        <>
          <div className="ref-page-header">
            <h1 className="ref-page-title">{t('ai.alertsTitle')}</h1>
          </div>
          {!listData || listData.alerts.length === 0 ? (
            <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#059669', fontWeight: 700 }}>
              <CheckCircle2 size={24} style={{ marginBottom: 6 }} />
              <div>{t('ai.noAlerts')}</div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 14 }}>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {listData.alerts.map((a: any) => (
                <div
                  key={a.id}
                  className="ref-card ref-card-pad"
                  style={{ cursor: 'pointer', borderInlineStart: `4px solid ${a.severity === 'HIGH' ? '#dc2626' : '#d97706'}` }}
                  onClick={() => onNavigateTab(a.target_tab, a.target_label)}
                  data-testid={`ai-alert-${a.id}`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span className={`pill-badge ${a.severity === 'HIGH' ? 'pill-red' : 'pill-gold'}`}>{a.category}</span>
                    <AlertTriangle size={16} color={a.severity === 'HIGH' ? '#dc2626' : '#d97706'} />
                  </div>
                  <div style={{ fontWeight: 800, color: '#0b2142', marginBottom: 6 }}>{a.title}</div>
                  <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>{a.detail}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* 4) PURCHASE SUGGESTIONS */}
      {mode === 'purchase_suggestions' && (
        <>
          <div className="ref-page-header">
            <h1 className="ref-page-title">{t('ai.suggestionsTitle')}</h1>
          </div>
          {!listData || listData.suggestions.length === 0 ? (
            <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#059669', fontWeight: 700 }}>
              {t('ai.noSuggestions')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {listData.suggestions.map((s: any) => (
                <div key={s.product_id} className="ref-card ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <ProductThumbnail src={s.image_url} name={s.product_name} size="sm" />
                    <div>
                      <div style={{ fontWeight: 800, color: '#0b2142' }}>{s.product_name}</div>
                      <div style={{ fontSize: 12.5, color: '#475569' }} dir="ltr">
                        {s.product_code} • {t('ai.sold30d')}: {formatDecimalString(s.sold_last_30d, true)} • {t('ai.suggestedQty')}: <strong>{formatDecimalString(s.suggested_qty, true)}</strong> • {t('ai.estCost')}: <strong>{formatDecimalString(s.estimated_total_iqd, true)} IQD</strong>
                      </div>
                      {s.reason && (
                        <div style={{ fontSize: 12, color: '#0f766e', marginTop: 4, fontWeight: 600 }}>
                          {s.reason}
                        </div>
                      )}
                    </div>
                  </div>
                  {canApprove && (
                    <button
                      type="button"
                      className="btn-ref-teal"
                      disabled={ocrBusy}
                      onClick={() =>
                        void handleDecision('APPROVE_DRAFT', 'PURCHASE_SUGGESTION', {
                          supplier_name: 'مورد مقترح (للمراجعة)',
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
          )}
        </>
      )}

      {/* 5) ANOMALIES */}
      {mode === 'anomalies' && (
        <>
          <div className="ref-page-header">
            <h1 className="ref-page-title">{t('ai.anomaliesTitle')}</h1>
          </div>
          {!listData || listData.anomalies.length === 0 ? (
            <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#059669', fontWeight: 700 }}>
              <FileSearch size={24} style={{ marginBottom: 6 }} />
              <div>{t('ai.noAnomalies')}</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {listData.anomalies.map((an: any) => (
                <div
                  key={an.id}
                  className="ref-card ref-card-pad"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, cursor: 'pointer' }}
                  onClick={() => onNavigateTab(an.target_tab, an.target_label)}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <ShieldAlert size={16} color={an.severity === 'HIGH' ? '#dc2626' : '#d97706'} />
                      <strong style={{ color: '#0b2142' }}>{an.title}</strong>
                    </div>
                    <div style={{ fontSize: 13, color: '#475569' }}>{an.detail}</div>
                  </div>
                  <span className="btn-ref-outline" style={{ fontSize: 12, padding: '5px 10px' }}>{t('ai.openItem')}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
