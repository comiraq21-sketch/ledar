import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Lock,
  Save,
  Settings,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { MoneyInput } from '../../components/MoneyInput';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';

interface AISettingsData {
  enabled_tools: {
    assistant: boolean;
    ocr: boolean;
    alerts: boolean;
    purchase_suggestions: boolean;
    anomalies: boolean;
    insights: boolean;
  };
  default_reorder_level: number;
  purchase_coverage_days: number;
  purchase_safety_margin_pct: number;
  low_cash_threshold_iqd: number;
  old_draft_days: number;
  backup_stale_days: number;
  unusual_discount_pct: number;
  response_language: 'ar' | 'en' | 'ckb';
}

interface AISettingsApiResponse {
  enabled: boolean;
  plan_code: string;
  plan?: { name_ar?: string; name_en?: string; name_ckb?: string };
  subscription_status: string;
  monthly_usage: number;
  monthly_limit: number;
  can_manage_settings: boolean;
  settings: AISettingsData;
}

interface AISettingsViewProps {
  onNavigateTab?: (tabId: string, label?: string) => void;
}

export const AISettingsView: React.FC<AISettingsViewProps> = ({ onNavigateTab }) => {
  const { t, language } = useI18n();
  const { session } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [meta, setMeta] = useState<AISettingsApiResponse | null>(null);
  const [cfg, setCfg] = useState<AISettingsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AISettingsApiResponse>('/api/v1/ai/settings/');
      setMeta(res);
      setCfg(res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load, session?.active_company?.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || !meta?.can_manage_settings) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<AISettingsApiResponse>('/api/v1/ai/settings/', {
        method: 'PATCH',
        body: cfg,
      });
      setMeta(res);
      setCfg(res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="ref-card ref-card-pad" style={{ textAlign: 'center', color: '#64748b' }}>{t('common.loading')}</div>;
  }

  if (!meta || !cfg) {
    return <div className="alert alert-error">{error || t('common.error')}</div>;
  }

  const planName =
    language === 'en'
      ? meta.plan?.name_en || meta.plan_code
      : language === 'ckb'
      ? meta.plan?.name_ckb || meta.plan_code
      : meta.plan?.name_ar || meta.plan_code;
  const usagePct =
    meta.monthly_limit > 0
      ? Math.min(100, Math.round((meta.monthly_usage / meta.monthly_limit) * 100))
      : 0;

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="ai-settings-view">
      {/* Executive Hero */}
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#7c3aed' }}>
            <Sparkles size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('aiPro.settingsTitle')}</h1>
            <p className="card-subtitle">{t('aiPro.settingsSubtitle')}</p>
          </div>
        </div>
        <div className="ref-toolbar">
          <button
            type="button"
            className="btn-ref-outline"
            onClick={() => onNavigateTab?.('settings.subscription', t('nav.sub.settings_subscription'))}
          >
            <Crown size={15} color="#c99a3b" />
            <span>{planName}</span>
          </button>
          {meta.enabled && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => onNavigateTab?.('ai.overview', t('nav.sub.ai_overview'))}
            >
              <Sparkles size={15} />
              <span>{t('nav.sub.ai_overview')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Plan & Usage Card */}
      <div className="settings-pro-section-card">
        <div className="settings-pro-section-head">
          <h2 className="settings-pro-section-title">
            <Crown size={16} color="#c99a3b" /> {t('aiPro.planUsageTitle')}
          </h2>
          <span className={`pill-badge ${meta.enabled ? 'pill-green' : 'pill-red'}`}>
            {meta.enabled ? t('aiPro.planActive') : t('aiPro.planUpgradeNeeded')}
          </span>
        </div>
        <div className="settings-pro-section-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 260px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 700, color: '#0b2142' }}>
              <span>{t('aiPro.monthlyUsageLabel')}</span>
              <span dir="ltr">{meta.monthly_usage} / {meta.monthly_limit}</span>
            </div>
            <div className="settings-usage-bar" style={{ height: 8, marginTop: 8 }}>
              <div className="settings-usage-bar-fill" style={{ width: `${usagePct}%` }} />
            </div>
            <p className="card-subtitle" style={{ marginTop: 6 }}>{t('ai.humanInLoopNotice')}</p>
          </div>
          {!meta.enabled && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => onNavigateTab?.('settings.subscription', t('nav.sub.settings_subscription'))}
            >
              <Lock size={15} />
              <span>{t('ai.upgradeBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Enable/Disable Tools Card */}
        <div className="settings-pro-section-card">
          <div className="settings-pro-section-head">
            <h2 className="settings-pro-section-title">
              <Settings size={16} color="#0d9488" /> {t('aiPro.toolsToggleTitle')}
            </h2>
          </div>
          <div className="settings-pro-section-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {(
              [
                ['assistant', t('nav.sub.ai_assistant')],
                ['ocr', t('nav.sub.ai_ocr')],
                ['alerts', t('nav.sub.ai_alerts')],
                ['purchase_suggestions', t('nav.sub.ai_purchase_suggestions')],
                ['anomalies', t('nav.sub.ai_anomalies')],
                ['insights', t('nav.sub.ai_insights')],
              ] as const
            ).map(([k, lbl]) => (
              <label
                key={k}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: `1.5px solid ${cfg.enabled_tools[k] ? '#0d9488' : '#e2e8f0'}`,
                  background: cfg.enabled_tools[k] ? '#f0fdfa' : '#f8fafc',
                  cursor: meta.can_manage_settings ? 'pointer' : 'default',
                  fontWeight: 700,
                  color: '#0b2142',
                }}
              >
                <span>{lbl}</span>
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enabled_tools[k])}
                  disabled={!meta.can_manage_settings}
                  onChange={(e) =>
                    setCfg({
                      ...cfg,
                      enabled_tools: { ...cfg.enabled_tools, [k]: e.target.checked },
                    })
                  }
                  data-testid={`ai-toggle-${k}`}
                />
              </label>
            ))}
          </div>
        </div>

        {/* Thresholds & Parameters Card */}
        <div className="settings-pro-section-card">
          <div className="settings-pro-section-head">
            <h2 className="settings-pro-section-title">
              <SlidersHorizontal size={16} color="#c99a3b" /> {t('aiPro.thresholdsTitle')}
            </h2>
          </div>
          <div className="settings-pro-section-body form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.defaultReorderLevel')}</label>
              <input
                type="number"
                min={0}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.default_reorder_level}
                onChange={(e) => setCfg({ ...cfg, default_reorder_level: Number(e.target.value) || 0 })}
                data-testid="ai-setting-reorder"
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.coverageDays')}</label>
              <input
                type="number"
                min={7}
                max={365}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.purchase_coverage_days}
                onChange={(e) => setCfg({ ...cfg, purchase_coverage_days: Number(e.target.value) || 30 })}
                data-testid="ai-setting-coverage"
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.safetyMarginPct')}</label>
              <input
                type="number"
                min={0}
                max={200}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.purchase_safety_margin_pct}
                onChange={(e) => setCfg({ ...cfg, purchase_safety_margin_pct: Number(e.target.value) || 0 })}
                data-testid="ai-setting-safety"
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.lowCashThreshold')}</label>
              <MoneyInput
                className="input"
                currency="IQD"
                disabled={!meta.can_manage_settings}
                value={String(cfg.low_cash_threshold_iqd)}
                onValueChange={(raw) => setCfg({ ...cfg, low_cash_threshold_iqd: Number(raw) || 0 })}
                data-testid="ai-setting-lowcash"
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.oldDraftDays')}</label>
              <input
                type="number"
                min={1}
                max={365}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.old_draft_days}
                onChange={(e) => setCfg({ ...cfg, old_draft_days: Number(e.target.value) || 7 })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.backupStaleDays')}</label>
              <input
                type="number"
                min={1}
                max={365}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.backup_stale_days}
                onChange={(e) => setCfg({ ...cfg, backup_stale_days: Number(e.target.value) || 7 })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.unusualDiscountPct')}</label>
              <input
                type="number"
                min={1}
                max={100}
                className="input"
                dir="ltr"
                disabled={!meta.can_manage_settings}
                value={cfg.unusual_discount_pct}
                onChange={(e) => setCfg({ ...cfg, unusual_discount_pct: Number(e.target.value) || 25 })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('aiPro.responseLanguage')}</label>
              <select
                className="select"
                disabled={!meta.can_manage_settings}
                value={cfg.response_language}
                onChange={(e) => setCfg({ ...cfg, response_language: e.target.value as 'ar' | 'en' | 'ckb' })}
              >
                <option value="ar">العربية</option>
                <option value="en">English</option>
                <option value="ckb">کوردی (سۆرانی)</option>
              </select>
            </div>
          </div>
        </div>

        {meta.can_manage_settings && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="save-ai-settings-btn">
              {saving ? <CheckCircle2 size={15} /> : <Save size={15} />}
              <span>{t('settingsP9.saveChanges')}</span>
            </button>
          </div>
        )}
      </form>
    </div>
  );
};
