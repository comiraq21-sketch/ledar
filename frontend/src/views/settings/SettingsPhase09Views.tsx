import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Crown,
  Database,
  Download,
  FileText,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, apiUpload } from '../../api/client';
import type { AuditLogItem } from '../../api/types';
import { BrandLogo } from '../../components/BrandLogo';
import { DateField } from '../../components/DateField';
import { ListPagination, useListPagination } from '../../components/ListPagination';
import { TableToolbarActions } from '../../components/TableToolbarActions';
import { UnifiedSummaryCards } from '../../components/UnifiedSummaryCards';
import { usePwaInstall } from '../../components/InstallAppButton';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/I18nContext';
import { syncCompanyPrintCache } from '../../utils/printRenderer';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

interface CompanyProfileData {
  id: string;
  name: string;
  code: string;
  phone: string;
  address: string;
  tax_number: string;
  default_language: 'ar' | 'en' | 'ckb';
  invoice_footer_note: string;
  print_template: 'A4' | 'THERMAL_80';
  logo_url: string | null;
  logo_data_url?: string | null;
  base_currency: string;
  secondary_currency: string;
}

export const CompanyProfilePrintView: React.FC<{ mode: 'profile' | 'print' }> = ({ mode }) => {
  const { t } = useI18n();
  const { hasPermission, refreshSession } = useAuth();
  const canManage = hasPermission('company.manage');

  const [data, setData] = useState<CompanyProfileData | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [taxNumber, setTaxNumber] = useState('');
  const [defaultLang, setDefaultLang] = useState<'ar' | 'en' | 'ckb'>('ar');
  const [printTemplate, setPrintTemplate] = useState<'A4' | 'THERMAL_80'>('A4');
  const [footerNote, setFooterNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const { canInstall: canInstallPwa, isInstalled: isPwaInstalled, installing: pwaInstalling, triggerInstall: triggerPwaInstall } = usePwaInstall();
  const [showPwaHint, setShowPwaHint] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<CompanyProfileData>('/api/v1/tenants/company/');
      setData(res);
      setName(res.name || '');
      setPhone(res.phone || '');
      setAddress(res.address || '');
      setTaxNumber(res.tax_number || '');
      setDefaultLang(res.default_language || 'ar');
      setPrintTemplate(res.print_template || 'A4');
      setFooterNote(res.invoice_footer_note || '');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiRequest<CompanyProfileData>('/api/v1/tenants/company/', {
        method: 'PATCH',
        body: {
          name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
          tax_number: taxNumber.trim(),
          default_language: defaultLang,
          print_template: printTemplate,
          invoice_footer_note: footerNote.trim(),
        },
      });
      setData(res);
      syncCompanyPrintCache(res);
      await refreshSession();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = async (file: File | null) => {
    if (!file || !canManage) return;
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      await apiUpload('/api/v1/tenants/company/logo/', fd);
      const fresh = await apiRequest<CompanyProfileData>('/api/v1/tenants/company/');
      setData(fresh);
      syncCompanyPrintCache(fresh);
      await refreshSession();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const handleRemoveLogo = async () => {
    if (!canManage) return;
    try {
      await apiRequest('/api/v1/tenants/company/logo/', { method: 'DELETE' });
      const fresh = await apiRequest<CompanyProfileData>('/api/v1/tenants/company/');
      setData(fresh);
      syncCompanyPrintCache(fresh);
      await refreshSession();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch {
      // ignore
    }
  };

  return (
    <div className="sales-pro-view settings-pro-view" data-testid={mode === 'profile' ? 'settings-company-profile-view' : 'settings-print-view'}>
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#0b2142' }}>
            <Building2 size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">
              {mode === 'profile' ? t('settingsP9.companyProfile') : t('settingsP9.printSettingsTitle')}
            </h1>
            <p className="card-subtitle" dir="ltr">{data?.code || 'LEDAR'}</p>
          </div>
        </div>
        {data?.code && <span className="pill-badge pill-gold" dir="ltr">{data.code}</span>}
      </div>

      {msg && msg.type === 'error' && (
        <div className="alert alert-error">
          {msg.text}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: mode === 'print' ? 'repeat(auto-fit, minmax(320px, 1fr))' : '1fr', gap: 18 }}>
        <form className="settings-pro-section-card settings-pro-section-body" onSubmit={handleSave}>
          {mode === 'profile' ? (
            <>
              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                <div className="field">
                  <label className="field-label">{t('settingsP9.companyName')} *</label>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} required />
                </div>
                <div className="field">
                  <label className="field-label">{t('settingsP9.phone')}</label>
                  <input className="input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={!canManage} />
                </div>
                <div className="field">
                  <label className="field-label">{t('settingsP9.taxNumber')}</label>
                  <input className="input" dir="ltr" value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} disabled={!canManage} />
                </div>
                <div className="field">
                  <label className="field-label">{t('settingsP9.defaultLanguage')}</label>
                  <select className="select" value={defaultLang} onChange={(e) => setDefaultLang(e.target.value as 'ar' | 'en' | 'ckb')} disabled={!canManage}>
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                    <option value="ckb">کوردی (سۆرانی)</option>
                  </select>
                </div>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label className="field-label">{t('settingsP9.address')}</label>
                <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} disabled={!canManage} />
              </div>

              <div className="field" style={{ marginTop: 14 }}>
                <label className="field-label">{t('settingsP9.companyLogo')}</label>
                <div
                  onDragOver={(e) => { if (canManage) e.preventDefault(); }}
                  onDrop={(e) => {
                    if (!canManage) return;
                    e.preventDefault();
                    void handleLogoUpload(e.dataTransfer.files?.[0] ?? null);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    flexWrap: 'wrap',
                    padding: 12,
                    borderRadius: 12,
                    border: '1.5px dashed #cbd5e1',
                    background: '#f8fafc',
                  }}
                  data-testid="company-logo-dropzone"
                >
                  <div style={{ width: 132, height: 64, borderRadius: 10, border: '1px solid #dbe4ef', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', overflow: 'hidden', padding: 6 }}>
                    {data?.logo_data_url || data?.logo_url ? (
                      <img
                        src={data.logo_data_url || data.logo_url || ''}
                        alt={name}
                        style={{ maxHeight: 50, maxWidth: 118, objectFit: 'contain' }}
                        data-testid="company-logo-preview"
                      />
                    ) : (
                      <Building2 size={24} color="#64748b" />
                    )}
                  </div>
                  {canManage && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <label className="btn-ref-outline" style={{ cursor: 'pointer' }}>
                        <Upload size={15} />
                        <span>{t('settingsP9.uploadLogo')}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          data-testid="company-logo-input"
                          onChange={(e) => void handleLogoUpload(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      {(data?.logo_data_url || data?.logo_url) && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleRemoveLogo()}
                          data-testid="company-logo-remove-btn"
                        >
                          <Trash2 size={14} /> {t('settingsP9.removeLogo')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label className="field-label">{t('settingsP9.printTemplate')}</label>
                <select className="select" value={printTemplate} onChange={(e) => setPrintTemplate(e.target.value as 'A4' | 'THERMAL_80')} disabled={!canManage}>
                  <option value="A4">{t('settingsP9.templateA4')}</option>
                  <option value="THERMAL_80">{t('settingsP9.templateThermal')}</option>
                </select>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label className="field-label">{t('settingsP9.footerNote')}</label>
                <textarea className="input" rows={3} value={footerNote} onChange={(e) => setFooterNote(e.target.value)} disabled={!canManage} />
              </div>
            </>
          )}

          {canManage && (
            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="save-company-p9-btn">
                <CheckCircle2 size={15} />
                <span>{t('settingsP9.saveChanges')}</span>
              </button>
            </div>
          )}
        </form>

        {mode === 'profile' && (
          <div
            className="ref-card ref-card-pad"
            style={{ display: 'flex', flexDirection: 'column', gap: 10, alignSelf: 'start' }}
            data-testid="settings-pwa-install-card"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 className="card-title" style={{ margin: 0, fontSize: 15.5, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Download size={16} color="#0b2142" />
                  <span>{t('pwa.desktopCardTitle')}</span>
                </h2>
                <p className="card-subtitle" style={{ marginTop: 4 }}>{t('pwa.desktopCardSubtitle')}</p>
              </div>
              <button
                type="button"
                className={isPwaInstalled ? 'btn btn-secondary' : 'btn-ref-teal'}
                disabled={isPwaInstalled || pwaInstalling}
                onClick={() => {
                  if (canInstallPwa) {
                    void triggerPwaInstall();
                  } else if (!isPwaInstalled) {
                    setShowPwaHint((prev) => !prev);
                  }
                }}
                data-testid="settings-install-pwa-btn"
              >
                {isPwaInstalled ? <CheckCircle2 size={15} /> : <Download size={15} />}
                <span>{isPwaInstalled ? t('pwa.installedBadge') : t('pwa.installApp')}</span>
              </button>
            </div>
            {showPwaHint && !isPwaInstalled && (
              <div className="alert alert-gold" style={{ margin: 0, fontSize: 13 }} data-testid="settings-pwa-install-hint">
                {t('pwa.manualInstallHint')}
              </div>
            )}
          </div>
        )}

        {mode === 'print' && (
          <div className="ref-card ref-card-pad" data-testid="print-preview-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontWeight: 700, color: '#0b2142' }}>
              <Printer size={16} color="#0d9488" />
              <span>{t('settingsP9.printPreview')} ({printTemplate === 'A4' ? 'A4' : '80mm'})</span>
            </div>
            <div
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: 12,
                padding: printTemplate === 'THERMAL_80' ? 14 : 20,
                maxWidth: printTemplate === 'THERMAL_80' ? 300 : '100%',
                margin: '0 auto',
                background: '#ffffff',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #0b2142', paddingBottom: 10, marginBottom: 12 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, color: '#0b2142' }}>{name || t('brand.name')}</div>
                  {phone && <div style={{ fontSize: 11.5, color: '#475569' }} dir="ltr">{phone}</div>}
                  {address && <div style={{ fontSize: 11.5, color: '#475569' }}>{address}</div>}
                  {taxNumber && <div style={{ fontSize: 11, color: '#64748b' }} dir="ltr">TAX: {taxNumber}</div>}
                </div>
                {data?.logo_url ? (
                  <img src={data.logo_url} alt={name} style={{ maxHeight: 40, maxWidth: 90, objectFit: 'contain' }} />
                ) : (
                  <BrandLogo className="sidebar-logo" />
                )}
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 12 }}>
                <div>INV-2026-0001 • 2026-12-22</div>
                <div style={{ fontWeight: 700, color: '#0b2142', marginTop: 4 }}>1,200,000 {t('common.iqdShort')}</div>
              </div>
              <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 8, fontSize: 11.5, color: '#475569', textAlign: 'center' }}>
                {footerNote || 'LEDAR | ليدار'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// Subscription & Plans View (Read-Only for Customer + Upgrade/Renewal Request)
// =========================================================================
export const SubscriptionView: React.FC = () => {
  const { t, language } = useI18n();
  const { session } = useAuth();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Upgrade / Renewal Request modal state
  const [reqOpen, setReqOpen] = useState(false);
  const [reqPlan, setReqPlan] = useState<'BASIC' | 'PRO' | 'ENTERPRISE'>('PRO');
  const [reqCycle, setReqCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [reqPhone, setReqPhone] = useState('');
  const [reqNote, setReqNote] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest('/api/v1/tenants/subscription/');
      setData(res);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openRequestModal = (planCode: 'BASIC' | 'PRO' | 'ENTERPRISE') => {
    setReqPlan(planCode);
    setReqCycle('MONTHLY');
    setReqPhone(session?.active_company?.phone || '');
    setReqNote('');
    setMsg(null);
    setReqOpen(true);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiRequest('/api/v1/tenants/subscription/request/', {
        method: 'POST',
        body: {
          requested_plan: reqPlan,
          billing_cycle: reqCycle,
          contact_phone: reqPhone.trim(),
          note: reqNote.trim(),
        },
      });
      setData(res);
      setReqOpen(false);
      setMsg({
        type: 'success',
        text: 'تم إرسال طلب الترقية / التجديد إلى إدارة منصة LEDAR بنجاح، وسيتم التواصل معك لتأكيد التفعيل.',
      });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const sub = data?.subscription;
  const usage = data?.usage;
  const plans = data?.plans ?? [];
  const requests = data?.requests ?? [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getPlanName = (p: any) => (language === 'en' ? p.name_en : language === 'ckb' ? p.name_ckb : p.name_ar);

  const statusLabels: Record<string, { label: string; cls: string }> = {
    ACTIVE: { label: 'فعال', cls: 'pill-green' },
    TRIAL: { label: 'تجربة 14 يوماً', cls: 'pill-blue' },
    GRACE: { label: 'فترة سماح (7 أيام)', cls: 'pill-gold' },
    EXPIRED: { label: 'منتهي — وضع القراءة فقط', cls: 'pill-red' },
    SUSPENDED: { label: 'موقوف مؤقتاً', cls: 'pill-red' },
  };
  const stMeta = sub ? statusLabels[sub.status] || { label: sub.status, cls: 'pill-gray' } : null;

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="settings-subscription-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#c99a3b' }}>
            <Crown size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('settingsP9.subscriptionTitle')}</h1>
            <p className="card-subtitle">عرض باقتك الحالية وحدود الاستخدام وإرسال طلبات الترقية أو التجديد لإدارة المنصة</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {stMeta && <span className={`pill-badge ${stMeta.cls}`} data-testid="sub-status-badge">{stMeta.label}</span>}
          {sub && <span className="pill-badge pill-gold">{getPlanName(sub.plan)}</span>}
          {sub && (
            <button
              type="button"
              className="btn-ref-teal"
              onClick={() => openRequestModal(sub.plan_code)}
              data-testid="open-upgrade-request-btn"
            >
              <Crown size={15} />
              <span>طلب ترقية / تجديد</span>
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className={msg.type === 'error' ? 'alert alert-error' : 'alert alert-success'} data-testid="sub-request-feedback">
          {msg.text}
        </div>
      )}

      {sub?.is_read_only && (
        <div className="alert alert-error" data-testid="sub-readonly-notice">
          <strong>النظام في وضع القراءة فقط:</strong> يمكنك المشاهدة والطباعة والتصدير والنسخ الاحتياطي، ولإضافة عمليات جديدة يرجى إرسال طلب تجديد الاشتراك أعلاه.
        </div>
      )}

      {sub && usage && (
        <div className="sales-pro-kpi-strip">
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#c99a3b' }}><Crown size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('settingsP9.currentPlan')}</span>
              <span className="sales-pro-kpi-value" style={{ fontSize: 16 }} data-testid="sub-current-plan">{getPlanName(sub.plan)}</span>
              <span className="card-subtitle" style={{ fontSize: 11 }}>
                الذكاء الاصطناعي: {usage.ai_level === 'ADVANCED' ? 'متقدم' : usage.ai_included ? 'مفعّل' : 'غير مشمول'}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: sub.is_read_only ? '#dc2626' : sub.expiring_soon ? '#d97706' : '#059669' }}><CheckCircle2 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('settingsP9.expiresAt')}</span>
              <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 16 }} data-testid="sub-expires-at">{sub.expires_at}</span>
              <span className="card-subtitle" style={{ fontSize: 11 }}>
                {sub.days_remaining >= 0
                  ? `${t('settingsP9.daysRemaining')}: ${sub.days_remaining} ${t('settingsP9.days')}`
                  : sub.in_grace_period
                  ? `فترة سماح: متبقي ${sub.grace_days_left} يوم`
                  : `منتهي منذ ${Math.abs(sub.days_remaining)} يوم`}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><Building2 size={18} /></span>
            <div className="sales-pro-kpi-meta" style={{ flex: 1 }}>
              <span className="sales-pro-kpi-label">{t('settingsP9.branchesUsage')}</span>
              <span className="sales-pro-kpi-value" dir="ltr">{usage.active_branches} / {usage.max_branches}</span>
              <div className="settings-usage-bar">
                <div className="settings-usage-bar-fill" style={{ width: `${Math.min(100, Math.round((usage.active_branches / Math.max(1, usage.max_branches)) * 100))}%` }} />
              </div>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><ShieldCheck size={18} /></span>
            <div className="sales-pro-kpi-meta" style={{ flex: 1 }}>
              <span className="sales-pro-kpi-label">{t('settingsP9.usersUsage')}</span>
              <span className="sales-pro-kpi-value" dir="ltr">{usage.active_users} / {usage.max_users}</span>
              <div className="settings-usage-bar">
                <div className="settings-usage-bar-fill" style={{ width: `${Math.min(100, Math.round((usage.active_users / Math.max(1, usage.max_users)) * 100))}%` }} />
              </div>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        {plans.map((p: any) => {
          const isCurrent = sub?.plan_code === p.code;
          return (
            <div
              key={p.code}
              className={`settings-plan-card ${isCurrent ? 'active' : ''}`}
              data-testid={`plan-card-${p.code}`}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0b2142' }}>{getPlanName(p)}</h3>
                  {isCurrent && <span className="pill-badge pill-green">{t('settingsP9.activePlanBadge')}</span>}
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#0d9488', marginBottom: 4 }} dir="ltr">
                  {formatDecimalString(p.price_iqd, true)} <span style={{ fontSize: 12, color: '#64748b' }}>د.ع / شهرياً</span>
                </div>
                {p.yearly_price_iqd && (
                  <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 12 }} dir="ltr">
                    أو {formatDecimalString(p.yearly_price_iqd, true)} د.ع / سنوياً
                  </div>
                )}
                <ul style={{ margin: 0, paddingInlineStart: 18, color: '#334155', fontSize: 13.5, lineHeight: 1.8 }}>
                  <li>{t('settingsP9.maxBranches', { n: p.max_branches })}</li>
                  <li>{t('settingsP9.maxUsers', { n: p.max_users })}</li>
                  <li
                    style={{
                      fontWeight: 700,
                      color: p.ai_included ? '#059669' : '#94a3b8',
                    }}
                    data-testid={`plan-ai-feature-${p.code}`}
                  >
                    {p.ai_level === 'ADVANCED'
                      ? '✓ ذكاء اصطناعي متقدم'
                      : p.ai_included
                      ? `✓ ${t('settingsP9.aiIncluded')}`
                      : `✕ ${t('settingsP9.aiExcluded')}`}
                  </li>
                </ul>
              </div>
              <button
                type="button"
                className={isCurrent ? 'btn-ref-outline' : 'btn-ref-teal'}
                disabled={busy}
                onClick={() => openRequestModal(p.code)}
                data-testid={`request-plan-${p.code}`}
              >
                {isCurrent ? 'طلب تجديد هذه الباقة' : 'طلب الترقية لهذه الباقة'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Submitted Upgrade / Renewal Requests History */}
      {requests.length > 0 && (
        <div className="ref-card" style={{ marginTop: 18 }} data-testid="customer-sub-requests-list">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
            <h2 className="card-title" style={{ margin: 0 }}>طلبات الترقية والتجديد المرسلة</h2>
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>النوع</th>
                  <th>الباقة المطلوبة</th>
                  <th>الدورة</th>
                  <th>الحالة</th>
                  <th>ملاحظة الإدارة</th>
                </tr>
              </thead>
              <tbody>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {requests.map((r: any) => (
                  <tr key={r.id}>
                    <td>{r.request_type === 'RENEW' ? 'تجديد' : 'ترقية'}</td>
                    <td><strong>{r.requested_plan_name_ar}</strong></td>
                    <td>{r.billing_cycle === 'YEARLY' ? 'سنوي' : 'شهري'}</td>
                    <td>
                      <span
                        className={`pill-badge ${
                          r.status === 'APPROVED' ? 'pill-green' : r.status === 'REJECTED' ? 'pill-red' : 'pill-gold'
                        }`}
                      >
                        {r.status === 'APPROVED' ? 'تم التفعيل' : r.status === 'REJECTED' ? 'مرفوض' : 'قيد المراجعة'}
                      </span>
                    </td>
                    <td>{r.admin_note || r.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Upgrade / Renewal Request Modal */}
      {reqOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="customer-upgrade-request-modal">
          <div className="modal-card" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0b2142' }}>
                طلب ترقية / تجديد الاشتراك
              </h3>
              <button type="button" className="icon-btn" onClick={() => setReqOpen(false)} aria-label="إغلاق">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitRequest} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">الباقة المطلوبة *</label>
                <select
                  className="select"
                  value={reqPlan}
                  onChange={(e) => setReqPlan(e.target.value as 'BASIC' | 'PRO' | 'ENTERPRISE')}
                  data-testid="req-plan-select"
                >
                  <option value="BASIC">الباقة الأساسية — 50,000 د.ع / شهرياً</option>
                  <option value="PRO">الباقة الاحترافية — 150,000 د.ع / شهرياً</option>
                  <option value="ENTERPRISE">باقة الشركات — 400,000 د.ع / شهرياً</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">دورة الاشتراك *</label>
                <select
                  className="select"
                  value={reqCycle}
                  onChange={(e) => setReqCycle(e.target.value as 'MONTHLY' | 'YEARLY')}
                  data-testid="req-cycle-select"
                >
                  <option value="MONTHLY">شهري</option>
                  <option value="YEARLY">سنوي (توفير شهرين)</option>
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">رقم الهاتف للتواصل</label>
                <input
                  className="input"
                  dir="ltr"
                  value={reqPhone}
                  onChange={(e) => setReqPhone(e.target.value)}
                  placeholder="0770xxxxxxx"
                  data-testid="req-phone-input"
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">ملاحظة إضافية</label>
                <textarea
                  className="input"
                  rows={2}
                  value={reqNote}
                  onChange={(e) => setReqNote(e.target.value)}
                  placeholder="مثال: نرغب بالتفعيل السنوي والدفع عبر زين كاش..."
                  data-testid="req-note-input"
                />
              </div>
              {data?.manual_payment_instructions && (
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: '10px 12px',
                    fontSize: 12.5,
                    color: '#334155',
                    lineHeight: 1.7,
                  }}
                >
                  <strong style={{ color: '#0b2142', display: 'block', marginBottom: 4 }}>طرق الدفع اليدوية المعتمدة:</strong>
                  {data.manual_payment_instructions.zaincash && <div>• {data.manual_payment_instructions.zaincash}</div>}
                  {data.manual_payment_instructions.mastercard && <div>• {data.manual_payment_instructions.mastercard}</div>}
                  {data.manual_payment_instructions.bank_transfer && <div>• {data.manual_payment_instructions.bank_transfer}</div>}
                  {data.manual_payment_instructions.cash && <div>• {data.manual_payment_instructions.cash}</div>}
                </div>
              )}
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setReqOpen(false)}>إلغاء</button>
                <button type="submit" className="btn-ref-teal" disabled={busy} data-testid="req-submit-btn">
                  <CheckCircle2 size={15} /> إرسال الطلب لإدارة المنصة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// Backup & Security View
// =========================================================================
export const BackupSecurityView: React.FC = () => {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('backup.manage');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<{ id: string; filename: string } | null>(null);
  const [confirmText, setConfirmText] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await apiRequest('/api/v1/tenants/backups/'));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (!canManage) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiRequest('/api/v1/tenants/backups/', { method: 'POST', body: { notes } });
      setNotes('');
      await load();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleToggle = async (enabled: boolean, freq: string) => {
    if (!canManage) return;
    try {
      await apiRequest('/api/v1/tenants/backups/schedule/', {
        method: 'PATCH',
        body: { auto_backup_enabled: enabled, auto_backup_frequency: freq },
      });
      await load();
    } catch {
      // ignore
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget || !canManage) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiRequest(`/api/v1/tenants/backups/${restoreTarget.id}/restore/`, {
        method: 'POST',
        body: { confirm_text: confirmText },
      });
      setRestoreTarget(null);
      setConfirmText('');
      await load();
      setMsg({ type: 'success', text: t('settingsP9.savedSuccess') });
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setBusy(false);
    }
  };

  const backups = data?.backups ?? [];
  const loginLogs = data?.login_logs ?? [];
  const schedule = data?.schedule;

  return (
    <div className="sales-pro-view settings-pro-view" data-testid="settings-backup-view">
      <div className="sales-pro-hero">
        <div className="sales-pro-hero-start">
          <span className="sales-pro-icon-box" style={{ backgroundColor: '#059669' }}>
            <Database size={20} />
          </span>
          <div>
            <h1 className="ref-page-title">{t('settingsP9.backupTitle')}</h1>
            <p className="card-subtitle">{t('settingsP9.scheduleTitle')}</p>
          </div>
        </div>
        {canManage && (
          <div className="ref-toolbar">
            <input
              className="input"
              style={{ width: 210, backgroundColor: '#ffffff' }}
              placeholder={t('settingsP9.backupNotes')}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <button type="button" className="btn-ref-teal" disabled={busy} onClick={() => void handleCreate()} data-testid="create-backup-btn">
              <Database size={15} />
              <span>{t('settingsP9.createBackup')}</span>
            </button>
          </div>
        )}
      </div>

      <div className="sales-pro-kpi-strip">
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><Database size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settingsP9.backupTitle')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{backups.length}</span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: schedule?.auto_backup_enabled ? '#059669' : '#64748b' }}><ShieldCheck size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settingsP9.autoBackup')}</span>
            <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>
              {schedule?.auto_backup_enabled ? (schedule.auto_backup_frequency === 'WEEKLY' ? t('settingsP9.weekly') : t('settingsP9.daily')) : t('settings.branchesSection.inactive')}
            </span>
          </div>
        </div>
        <div className="sales-pro-kpi">
          <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><CheckCircle2 size={18} /></span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{t('settingsP9.loginSecurityTitle')}</span>
            <span className="sales-pro-kpi-value" dir="ltr">{loginLogs.length}</span>
          </div>
        </div>
      </div>

      {msg && msg.type === 'error' && <div className="alert alert-error">{msg.text}</div>}

      {schedule && (
        <div className="settings-pro-section-card settings-pro-section-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ fontWeight: 700, color: '#0b2142' }}>{t('settingsP9.scheduleTitle')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: canManage ? 'pointer' : 'default' }}>
              <input
                type="checkbox"
                checked={Boolean(schedule.auto_backup_enabled)}
                disabled={!canManage}
                onChange={(e) => void handleScheduleToggle(e.target.checked, schedule.auto_backup_frequency)}
              />
              <span>{t('settingsP9.autoBackup')}</span>
            </label>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={schedule.auto_backup_frequency}
              disabled={!canManage}
              onChange={(e) => void handleScheduleToggle(schedule.auto_backup_enabled, e.target.value)}
            >
              <option value="DAILY">{t('settingsP9.daily')}</option>
              <option value="WEEKLY">{t('settingsP9.weekly')}</option>
            </select>
          </div>
        </div>
      )}

      <div className="ref-card" style={{ marginBottom: 20 }}>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('settingsP9.filename')}</th>
                <th>{t('settingsP9.backupType')}</th>
                <th>{t('settingsP9.size')}</th>
                <th>{t('accounting.entry.date')}</th>
                <th>{t('treasury.description')}</th>
                <th>{t('tableActions.column')}</th>
              </tr>
            </thead>
            <tbody>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {backups.map((b: any) => (
                <tr key={b.id} data-testid={`backup-row-${b.id}`}>
                  <td dir="ltr" style={{ fontWeight: 700 }}>{b.filename}</td>
                  <td><span className="pill-badge pill-teal">{b.backup_type}</span></td>
                  <td dir="ltr" className="num-cell">{(b.size_bytes / 1024).toFixed(1)} KB</td>
                  <td dir="ltr">{b.created_at.slice(0, 19).replace('T', ' ')}</td>
                  <td>{b.notes || '—'}</td>
                  <td>
                    <div style={{ display: 'inline-flex', gap: 8 }}>
                      <a
                        className="btn-ref-outline"
                        style={{ padding: '4px 10px', fontSize: 12, textDecoration: 'none' }}
                        href={`/api/v1/tenants/backups/${b.id}/download/`}
                        download={b.filename}
                        data-testid={`download-backup-${b.id}`}
                      >
                        <Download size={13} /> {t('settingsP9.download')}
                      </a>
                      {canManage && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => { setRestoreTarget({ id: b.id, filename: b.filename }); setConfirmText(''); }}
                        >
                          <RotateCcw size={13} /> {t('settingsP9.restore')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards-list">
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          {backups.map((b: any) => (
            <div key={b.id} className="mobile-data-card">
              <div style={{ fontWeight: 700, fontSize: 13, wordBreak: 'break-all', marginBottom: 6 }} dir="ltr">{b.filename}</div>
              <div className="mobile-card-grid">
                <div><span>{t('settingsP9.size')}</span><strong dir="ltr">{(b.size_bytes / 1024).toFixed(1)} KB</strong></div>
                <div>
                  <a className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12, textDecoration: 'none' }} href={`/api/v1/tenants/backups/${b.id}/download/`} download={b.filename}>
                    <Download size={13} /> {t('settingsP9.download')}
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Login Security Log */}
      <div className="ref-card ref-card-pad">
        <h3 className="card-title" style={{ marginBottom: 12 }}>{t('settingsP9.loginSecurityTitle')}</h3>
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.entry.date')}</th>
                <th>{t('settingsP9.auditAction')}</th>
                <th>{t('settingsP9.auditActor')}</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {loginLogs.map((l: any) => {
                const actKey = `audit.actions.${String(l.action || '').toUpperCase()}`;
                const actLabel = t(actKey) !== actKey ? t(actKey) : l.action;
                return (
                  <tr key={l.id}>
                    <td dir="ltr">{l.created_at.slice(0, 19).replace('T', ' ')}</td>
                    <td>
                      <span className={`pill-badge ${l.action === 'LOGIN_SUCCESS' ? 'pill-green' : 'pill-red'}`}>
                        {actLabel}
                      </span>
                    </td>
                    <td dir="ltr">{l.actor_email || '—'}</td>
                    <td dir="ltr">{l.ip_address || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards-list">
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          {loginLogs.map((l: any) => {
            const actKey = `audit.actions.${String(l.action || '').toUpperCase()}`;
            const actLabel = t(actKey) !== actKey ? t(actKey) : l.action;
            return (
              <div key={l.id} className="mobile-data-card">
                <div className="mobile-card-top">
                  <span className={`pill-badge ${l.action === 'LOGIN_SUCCESS' ? 'pill-green' : 'pill-red'}`}>
                    {actLabel}
                  </span>
                  <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b' }}>
                    {l.created_at.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
                <div className="mobile-card-grid">
                  <div>
                    <span>{t('settingsP9.auditActor')}</span>
                    <strong dir="ltr" style={{ wordBreak: 'break-all' }}>{l.actor_email || '—'}</strong>
                  </div>
                  <div>
                    <span>IP</span>
                    <strong dir="ltr">{l.ip_address || '—'}</strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {restoreTarget && (
        <div className="modal-backdrop" onClick={() => setRestoreTarget(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 className="card-title" style={{ margin: 0 }}>{t('settingsP9.restoreConfirmTitle')}</h3>
              <button type="button" className="topbar-mini-btn" onClick={() => setRestoreTarget(null)} aria-label={t('common.cancel')}>
                <X size={16} />
              </button>
            </div>
            <p className="card-subtitle" style={{ marginBottom: 12 }}>{t('settingsP9.restoreConfirmDesc')}</p>
            <input className="input" dir="ltr" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="RESTORE" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setRestoreTarget(null)}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-danger" disabled={busy || confirmText.trim().toUpperCase() !== 'RESTORE'} onClick={() => void handleRestore()}>
                {t('settingsP9.restore')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// Immutable Audit Log View (Search, Filter, Export) — 100% Localized
// =========================================================================
const AUDIT_FILTER_ACTIONS = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'SALE_CREATED',
  'SALE_POSTED',
  'SALE_CANCELLED',
  'SALE_RETURN_POSTED',
  'PURCHASE_POSTED',
  'PURCHASE_RETURN_POSTED',
  'JOURNAL_CREATED',
  'JOURNAL_POSTED',
  'JOURNAL_REVERSED',
  'VOUCHER_POSTED',
  'EXPENSE_POSTED',
  'DISCOUNT_VOUCHER_POSTED',
  'DISCOUNT_VOUCHER_CANCELLED',
  'CONTACTS_IMPORTED',
  'CONTACTS_IMPORT_ROLLED_BACK',
  'STOCK_TRANSFER_POSTED',
  'STOCK_ADJUSTMENT_POSTED',
  'PERMISSIONS_UPDATED',
  'ROLE_CREATED',
  'ROLE_UPDATED',
  'MEMBERSHIP_UPDATED',
  'EXCHANGE_RATE_UPDATED',
  'SUBSCRIPTION_UPDATED',
  'BACKUP_CREATED',
];

export const AuditLogEnhancedView: React.FC = () => {
  const { t, dir } = useI18n();
  const { session } = useAuth();
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const pagination = useListPagination(logs, 25);
  const distinctActors = new Set(logs.map((l) => l.actor_email).filter(Boolean)).size;
  const distinctActions = new Set(logs.map((l) => l.action).filter(Boolean)).size;

  const translateAction = useCallback(
    (action: string) => {
      const normalized = String(action || '').trim().toUpperCase().replace(/\./g, '_');
      const key = `audit.actions.${normalized}`;
      const res = t(key);
      if (res && res !== key) return res;
      return t('audit.actions.OTHER');
    },
    [t]
  );

  const formatTargetDisplay = useCallback(
    (log: AuditLogItem) => {
      const rawType = String(log.target_type || '').trim();
      const typeKey = rawType ? `audit.targets.${rawType}` : '';
      const translatedType = typeKey ? t(typeKey) : '';
      const typeLabel =
        translatedType && translatedType !== typeKey
          ? translatedType
          : rawType
          ? t('audit.targets.Record')
          : '—';

      const meta = (log.metadata && typeof log.metadata === 'object' ? log.metadata : {}) as Record<
        string,
        unknown
      >;
      const readableRef =
        meta.invoice_number ||
        meta.entry_number ||
        meta.reversal_entry_number ||
        meta.voucher_number ||
        meta.document_number ||
        meta.quotation_number ||
        meta.batch_number ||
        meta.role_name ||
        meta.code ||
        meta.name ||
        meta.email ||
        '';
      if (readableRef) {
        return `${typeLabel} — ${String(readableRef)}`;
      }
      return typeLabel;
    },
    [t]
  );

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ limit: '250' });
    if (search.trim()) qs.set('search', search.trim());
    if (actionFilter) qs.set('action', actionFilter);
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    try {
      setLogs(await apiRequest<AuditLogItem[]>(`/api/v1/audit/logs/?${qs.toString()}`));
    } catch {
      setLogs([]);
    }
  }, [search, actionFilter, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load, session?.active_company?.id]);

  const handleExport = (out: 'excel' | 'print') => {
    const headers = [t('accounting.entry.date'), t('settingsP9.auditAction'), t('settingsP9.auditActor'), t('settingsP9.auditTarget')];
    const rows = logs.map((l) => [
      l.created_at.slice(0, 19).replace('T', ' '),
      translateAction(l.action),
      l.actor_email ?? '—',
      formatTargetDisplay(l),
    ]);
    if (out === 'excel') exportTableToExcel('ledar-audit-log.csv', headers, rows);
    else printTableReport(t('settingsP9.auditTitle'), session?.active_company?.name ?? t('brand.name'), headers, rows, dir);
  };

  return (
    <div data-testid="settings-audit-enhanced-view">
      <div className="ref-page-header">
        <div>
          <h1 className="ref-page-title">{t('settingsP9.auditTitle')}</h1>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('settingsP9.immutableNote')}</p>
        </div>
        <div className="ref-toolbar">
          <input className="input" style={{ width: 200 }} placeholder={t('settingsP9.auditSearch')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <DateField value={dateFrom} onChange={setDateFrom} placeholder={t('ai.dateFrom')} testId="audit-date-from" />
          <DateField value={dateTo} onChange={setDateTo} placeholder={t('ai.dateTo')} testId="audit-date-to" />
          <select className="select" style={{ width: 'auto' }} value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
            <option value="">{t('settingsP9.allActions')}</option>
            {AUDIT_FILTER_ACTIONS.map((act) => (
              <option key={act} value={act}>
                {translateAction(act)}
              </option>
            ))}
          </select>
          <TableToolbarActions onExportExcel={() => handleExport('excel')} onPrintPdf={() => handleExport('print')} testIdPrefix="audit" />
        </div>
      </div>

      <UnifiedSummaryCards
        testIdPrefix="audit-log"
        items={[
          { label: t('kpiExtra.recordsCount'), value: String(logs.length), tone: 'navy', icon: <FileText size={20} /> },
          { label: t('settingsP9.auditActor'), value: String(distinctActors), tone: 'blue', icon: <ShieldCheck size={20} /> },
          { label: t('settingsP9.auditAction'), value: String(distinctActions), tone: 'green', icon: <CheckCircle2 size={20} /> },
        ]}
      />

      <div className="ref-card">
        <div className="table-wrap desktop-table-only" style={{ marginTop: 0 }}>
          <table className="navy-table">
            <thead>
              <tr>
                <th>{t('accounting.entry.date')}</th>
                <th>{t('settingsP9.auditAction')}</th>
                <th>{t('settingsP9.auditActor')}</th>
                <th>{t('settingsP9.auditTarget')}</th>
              </tr>
            </thead>
            <tbody>
              {pagination.pagedItems.map((l) => (
                <tr key={l.id}>
                  <td dir="ltr">{l.created_at.slice(0, 19).replace('T', ' ')}</td>
                  <td><span className="pill-badge pill-teal">{translateAction(l.action)}</span></td>
                  <td dir="ltr">{l.actor_email ?? '—'}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <FileText size={13} color="#64748b" />
                      <span>{formatTargetDisplay(l)}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-cards-list">
          {pagination.pagedItems.map((l) => (
            <div key={l.id} className="mobile-data-card">
              <div className="mobile-card-top">
                <span className="pill-badge pill-teal">{translateAction(l.action)}</span>
                <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b' }}>{l.created_at.slice(0, 16).replace('T', ' ')}</span>
              </div>
              <div style={{ fontSize: 12.5, color: '#0b2142', fontWeight: 600 }} dir="ltr">{l.actor_email ?? '—'}</div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>{formatTargetDisplay(l)}</div>
            </div>
          ))}
        </div>
        <ListPagination {...pagination.paginationProps} testIdPrefix="audit-log" />
      </div>
    </div>
  );
};
