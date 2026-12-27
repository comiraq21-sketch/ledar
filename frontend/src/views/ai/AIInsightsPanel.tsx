import React from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  MessageCircle,
  Package,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { formatDecimalString } from '../accounting/formatters';

export interface AIInsightsResponse {
  last_checked_at: string;
  cash_forecast: {
    current_cash_iqd: string;
    expected_inflow_30d_iqd: string;
    expected_outflow_30d_iqd: string;
    projected_end_balance_iqd: string;
    weeks: Array<{
      label: string;
      range: string;
      inflow_iqd: string;
      outflow_iqd: string;
      projected_balance_iqd: string;
    }>;
  };
  overdue_followup: Array<{
    contact_id: string;
    name: string;
    phone: string;
    balance_iqd: string;
    days_overdue: number;
    is_overdue: boolean;
    oldest_doc_number: string;
  }>;
  profitability: {
    top_products: Array<{
      product_id: string;
      product_code: string;
      product_name: string;
      qty_sold: string;
      revenue_iqd: string;
      profit_iqd: string;
      margin_pct: string;
    }>;
    low_products: Array<{
      product_id: string;
      product_code: string;
      product_name: string;
      qty_sold: string;
      revenue_iqd: string;
      profit_iqd: string;
      margin_pct: string;
    }>;
    top_customers: Array<{
      customer_name: string;
      revenue_iqd: string;
    }>;
    stagnant_products: Array<{
      product_id: string;
      product_code: string;
      product_name: string;
      quantity: string;
      value_iqd: string;
    }>;
  };
}

interface AIInsightsPanelProps {
  data: AIInsightsResponse;
  onNavigateTab: (tabId: string, label?: string) => void;
}

export const AIInsightsPanel: React.FC<AIInsightsPanelProps> = ({ data, onNavigateTab }) => {
  const { t } = useI18n();
  const { session } = useAuth();
  const cf = data.cash_forecast;
  const maxBar = Math.max(
    1,
    ...cf.weeks.flatMap((w) => [
      Math.abs(Number(w.inflow_iqd || 0)),
      Math.abs(Number(w.outflow_iqd || 0)),
      Math.abs(Number(w.projected_balance_iqd || 0)),
    ])
  );

  const shareDebtWhatsApp = (d: AIInsightsResponse['overdue_followup'][number]) => {
    const cleanPhone = (d.phone || '').replace(/[^\d]/g, '');
    const companyName = session?.active_company?.name ?? 'LEDAR';
    const msg = [
      `السلام عليكم ${d.name}،`,
      `تذكير لطيف من ${companyName} بخصوص الرصيد المستحق بقيمة ${formatDecimalString(d.balance_iqd, true)} د.ع${d.oldest_doc_number ? ` (مرجع ${d.oldest_doc_number})` : ''}.`,
      `نرجو التواصل لتسوية الدفعة، شاكرين تعاونكم.`,
    ].join('\n');
    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} data-testid="ai-insights-panel">
      {/* 1) 30-Day Cash Flow Forecast */}
      <div className="settings-pro-section-card">
        <div className="settings-pro-section-head">
          <h2 className="settings-pro-section-title">
            <Wallet size={16} color="#0d9488" /> {t('aiPro.cashForecastTitle')}
          </h2>
          <span className="pill-badge pill-teal">{t('aiPro.next30Days')}</span>
        </div>
        <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sales-pro-kpi-strip">
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Wallet size={17} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('aiPro.currentCash')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(cf.current_cash_iqd, true)} {t('common.iqdShort')}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><ArrowUpRight size={17} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('aiPro.expectedInflow')}</span>
                <span className="sales-pro-kpi-value" dir="ltr" style={{ color: '#059669' }}>+{formatDecimalString(cf.expected_inflow_30d_iqd, true)}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><ArrowDownRight size={17} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('aiPro.expectedOutflow')}</span>
                <span className="sales-pro-kpi-value" dir="ltr" style={{ color: '#dc2626' }}>-{formatDecimalString(cf.expected_outflow_30d_iqd, true)}</span>
              </div>
            </div>
            <div className="sales-pro-kpi">
              <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><TrendingUp size={17} /></span>
              <div className="sales-pro-kpi-meta">
                <span className="sales-pro-kpi-label">{t('aiPro.projectedBalance')}</span>
                <span className="sales-pro-kpi-value" dir="ltr">{formatDecimalString(cf.projected_end_balance_iqd, true)} {t('common.iqdShort')}</span>
              </div>
            </div>
          </div>

          {/* 4-Week Visual Forecast Chart */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            {cf.weeks.map((w, idx) => {
              const inPct = Math.round((Math.abs(Number(w.inflow_iqd || 0)) / maxBar) * 100);
              const outPct = Math.round((Math.abs(Number(w.outflow_iqd || 0)) / maxBar) * 100);
              return (
                <div key={idx} style={{ padding: 12, borderRadius: 12, border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: '#0b2142', fontSize: 13 }}>
                    <span>{w.label}</span>
                    <span dir="ltr" style={{ fontSize: 11, color: '#64748b' }}>{w.range}</span>
                  </div>
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669' }}>
                        <span>{t('aiPro.inflowShort')}</span>
                        <strong dir="ltr">{formatDecimalString(w.inflow_iqd, true)}</strong>
                      </div>
                      <div className="settings-usage-bar"><div className="settings-usage-bar-fill" style={{ width: `${inPct}%`, background: '#059669' }} /></div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626' }}>
                        <span>{t('aiPro.outflowShort')}</span>
                        <strong dir="ltr">{formatDecimalString(w.outflow_iqd, true)}</strong>
                      </div>
                      <div className="settings-usage-bar"><div className="settings-usage-bar-fill" style={{ width: `${outPct}%`, background: '#dc2626' }} /></div>
                    </div>
                    <div style={{ paddingTop: 6, borderTop: '1px dashed #cbd5e1', display: 'flex', justifyContent: 'space-between', color: '#0b2142', fontWeight: 700 }}>
                      <span>{t('aiPro.endBalShort')}</span>
                      <span dir="ltr">{formatDecimalString(w.projected_balance_iqd, true)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2) Overdue Debt Follow-up with Manual WhatsApp */}
      <div className="settings-pro-section-card">
        <div className="settings-pro-section-head">
          <h2 className="settings-pro-section-title">
            <AlertTriangle size={16} color="#dc2626" /> {t('aiPro.overdueFollowupTitle')}
          </h2>
          <span className="pill-badge pill-red" dir="ltr">{data.overdue_followup.length}</span>
        </div>
        <div className="settings-pro-section-body">
          {data.overdue_followup.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 18, color: '#059669', fontWeight: 700 }}>
              {t('aiPro.noOverdueDebts')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.overdue_followup.map((d) => (
                <div
                  key={d.contact_id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexWrap: 'wrap',
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: `1px solid ${d.is_overdue ? '#fecaca' : '#e2e8f0'}`,
                    background: d.is_overdue ? '#fef2f2' : '#f8fafc',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 800, color: '#0b2142', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>{d.name}</span>
                      {d.is_overdue && (
                        <span className="pill-badge pill-red">{d.days_overdue} {t('settingsP9.days')}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: '#475569', marginTop: 3 }} dir="ltr">
                      <strong>{formatDecimalString(d.balance_iqd, true)} {t('common.iqdShort')}</strong>
                      {d.oldest_doc_number ? ` • ${d.oldest_doc_number}` : ''}
                      {d.phone ? ` • ${d.phone}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-ref-outline"
                      style={{ color: '#059669', borderColor: '#10b981', padding: '6px 12px', fontSize: 12.5 }}
                      onClick={() => shareDebtWhatsApp(d)}
                      data-testid={`ai-debt-wa-${d.contact_id}`}
                    >
                      <MessageCircle size={14} />
                      <span>{t('sales.invoices.whatsapp')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ref-outline"
                      style={{ padding: '6px 12px', fontSize: 12.5 }}
                      onClick={() => onNavigateTab(`contact:${d.contact_id}`, d.name)}
                    >
                      <span>{t('contacts.statement.title')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3) Profitability & Stagnant Stock */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))', gap: 16 }}>
        <div className="settings-pro-section-card">
          <div className="settings-pro-section-head">
            <h2 className="settings-pro-section-title">
              <BarChart3 size={16} color="#059669" /> {t('aiPro.topProfitableProducts')}
            </h2>
          </div>
          <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.profitability.top_products.length === 0 ? (
              <div className="card-subtitle">{t('common.noData')}</div>
            ) : (
              data.profitability.top_products.map((p) => (
                <div key={p.product_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{p.product_name}</div>
                    <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{p.product_code} • {formatDecimalString(p.qty_sold, true)}</div>
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <div dir="ltr" style={{ fontWeight: 800, color: '#059669', fontSize: 13 }}>{formatDecimalString(p.profit_iqd, true)} {t('common.iqdShort')}</div>
                    <span className="pill-badge pill-green" dir="ltr" style={{ fontSize: 10.5 }}>{p.margin_pct}%</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="settings-pro-section-card">
          <div className="settings-pro-section-head">
            <h2 className="settings-pro-section-title">
              <Users size={16} color="#2563eb" /> {t('aiPro.topCustomersTitle')}
            </h2>
          </div>
          <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.profitability.top_customers.length === 0 ? (
              <div className="card-subtitle">{t('common.noData')}</div>
            ) : (
              data.profitability.top_customers.map((c, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <strong style={{ color: '#0b2142', fontSize: 13.5 }}>{idx + 1}. {c.customer_name}</strong>
                  <strong dir="ltr" style={{ color: '#0d9488', fontSize: 13.5 }}>{formatDecimalString(c.revenue_iqd, true)} {t('common.iqdShort')}</strong>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="settings-pro-section-card">
          <div className="settings-pro-section-head">
            <h2 className="settings-pro-section-title">
              <Package size={16} color="#d97706" /> {t('aiPro.stagnantProductsTitle')}
            </h2>
            <span className="pill-badge pill-amber" dir="ltr">{data.profitability.stagnant_products.length}</span>
          </div>
          <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.profitability.stagnant_products.length === 0 ? (
              <div className="card-subtitle" style={{ color: '#059669' }}>{t('aiPro.noStagnantProducts')}</div>
            ) : (
              data.profitability.stagnant_products.map((p) => (
                <div key={p.product_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a' }}>
                  <div>
                    <div style={{ fontWeight: 700, color: '#0b2142', fontSize: 13.5 }}>{p.product_name}</div>
                    <div style={{ fontSize: 11.5, color: '#64748b' }} dir="ltr">{p.product_code} • {formatDecimalString(p.quantity, true)}</div>
                  </div>
                  <strong dir="ltr" style={{ color: '#b45309', fontSize: 13 }}>{formatDecimalString(p.value_iqd, true)} {t('common.iqdShort')}</strong>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
