import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Crown,
  Download,
  Globe,
  Plus,
  Save,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { MoneyInput } from '../../components/MoneyInput';
import { emitToast } from '../../context/ToastContext';
import { currencySymbol } from '../../utils/currency';
import { exportTableToExcel } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

export interface PlatformPlanRecord {
  code: 'BASIC' | 'PRO' | 'ENTERPRISE';
  name_ar: string;
  name_en: string;
  name_ckb: string;
  subtitle_ar: string;
  subtitle_en: string;
  subtitle_ckb: string;
  price_iqd: string;
  yearly_price_iqd: string;
  max_branches: number;
  max_users: number;
  ai_included: boolean;
  ai_level: 'NONE' | 'STANDARD' | 'ADVANCED';
  features_ar: string[];
  features_en: string[];
  features_ckb: string[];
}

// =========================================================================
// Section 5: Plans Management (Editable prices, limits, AI, features)
// =========================================================================
export const PlatformPlansSection: React.FC = () => {
  const [plans, setPlans] = useState<PlatformPlanRecord[]>([]);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PlatformPlanRecord>>({});

  const load = useCallback(async () => {
    const res = await apiRequest<{ plans: PlatformPlanRecord[] }>('/api/v1/platform/plans/');
    setPlans(res.plans);
    const map: Record<string, PlatformPlanRecord> = {};
    for (const p of res.plans) map[p.code] = { ...p };
    setDrafts(map);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (code: string, patch: Partial<PlatformPlanRecord>) => {
    setDrafts((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }));
  };

  const handleSave = async (code: string) => {
    const d = drafts[code];
    if (!d) return;
    setSavingCode(code);
    try {
      await apiRequest(`/api/v1/platform/plans/${code}/`, {
        method: 'PATCH',
        body: {
          name_ar: d.name_ar,
          name_en: d.name_en,
          name_ckb: d.name_ckb,
          monthly_price_iqd: d.price_iqd,
          yearly_price_iqd: d.yearly_price_iqd,
          max_branches: Number(d.max_branches),
          max_users: Number(d.max_users),
          ai_level: d.ai_level,
          features_ar: d.features_ar,
        },
      });
      emitToast({
        kind: 'success',
        title: 'تم تحديث الباقة بنجاح',
        message: `${d.name_ar} — التغييرات انعكست فوراً على صفحة الهبوط وشاشة الزبون.`,
      });
      await load();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر حفظ الباقة',
        message: err instanceof ApiError ? err.message : 'حدث خطأ أثناء الحفظ',
      });
    } finally {
      setSavingCode(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-plans-section">
      <div className="ref-card ref-card-pad" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>إدارة الباقات والأسعار والحدود</h2>
          <p className="card-subtitle" style={{ marginTop: 4 }}>
            أي تعديل هنا ينعكس فوراً على صفحة الهبوط العامة، شاشة الاشتراك عند الزبون، وحدود الـ API الفعلية.
          </p>
        </div>
        <span className="pill-badge pill-gold">الأسعار الحالية: 50,000 / 150,000 / 400,000 د.ع</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 16 }}>
        {plans.map((p) => {
          const d = drafts[p.code] || p;
          return (
            <div key={p.code} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid={`platform-plan-editor-${p.code}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Crown size={17} color="#c99a3b" />
                  <strong style={{ fontSize: 16, color: '#0b2142' }}>{d.name_ar}</strong>
                </div>
                <span className="pill-badge pill-green" dir="ltr" style={{ fontWeight: 800 }}>
                  {formatDecimalString(d.price_iqd, true)} {currencySymbol('IQD')} / شهرياً
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">السعر الشهري (د.ع)</label>
                  <MoneyInput
                    className="input"
                    currency="IQD"
                    value={d.price_iqd}
                    onValueChange={(raw) => updateDraft(p.code, { price_iqd: raw })}
                    data-testid={`plan-monthly-input-${p.code}`}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">السعر السنوي (د.ع)</label>
                  <MoneyInput
                    className="input"
                    currency="IQD"
                    value={d.yearly_price_iqd}
                    onValueChange={(raw) => updateDraft(p.code, { yearly_price_iqd: raw })}
                    data-testid={`plan-yearly-input-${p.code}`}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">حد الفروع</label>
                  <input
                    type="number"
                    min={1}
                    className="input"
                    dir="ltr"
                    value={d.max_branches}
                    onChange={(e) => updateDraft(p.code, { max_branches: Number(e.target.value) })}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">حد المستخدمين</label>
                  <input
                    type="number"
                    min={1}
                    className="input"
                    dir="ltr"
                    value={d.max_users}
                    onChange={(e) => updateDraft(p.code, { max_users: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">مستوى الذكاء الاصطناعي</label>
                <select
                  className="select"
                  value={d.ai_level}
                  onChange={(e) => updateDraft(p.code, { ai_level: e.target.value as 'NONE' | 'STANDARD' | 'ADVANCED' })}
                >
                  <option value="NONE">بدون ذكاء اصطناعي</option>
                  <option value="STANDARD">ذكاء اصطناعي قياسي (AI)</option>
                  <option value="ADVANCED">ذكاء اصطناعي متقدم (Advanced AI)</option>
                </select>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">المميزات المعروضة (سطر لكل ميزة)</label>
                <textarea
                  className="input"
                  rows={4}
                  value={(d.features_ar || []).join('\n')}
                  onChange={(e) =>
                    updateDraft(p.code, {
                      features_ar: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                />
              </div>

              <button
                type="button"
                className="btn-ref-teal"
                disabled={savingCode === p.code}
                onClick={() => void handleSave(p.code)}
                data-testid={`save-plan-${p.code}`}
              >
                <Save size={15} />
                <span>{savingCode === p.code ? 'جارٍ الحفظ...' : 'حفظ تعديلات الباقة'}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// =========================================================================
// Section 6: Full Platform Settings + Landing Page CMS + Platform Admins
// =========================================================================
interface PlatformAdminItem {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
}

export const PlatformSettingsSection: React.FC = () => {
  const [subTab, setSubTab] = useState<'general' | 'landing' | 'admins'>('general');
  const [saving, setSaving] = useState(false);

  // General settings
  const [platformName, setPlatformName] = useState('LEDAR | ليدار');
  const [contactPhone, setContactPhone] = useState('+964 770 000 0000');
  const [contactEmail, setContactEmail] = useState('sales@ledar.iq');
  const [whatsappNumber, setWhatsappNumber] = useState('+9647700000000');
  const [trialDays, setTrialDays] = useState('14');
  const [graceDays, setGraceDays] = useState('7');
  const [alertDays, setAlertDays] = useState('7, 3, 1');
  const [enabledLangs, setEnabledLangs] = useState<string[]>(['ar', 'en', 'ckb']);
  const [payZaincash, setPayZaincash] = useState('');
  const [payMastercard, setPayMastercard] = useState('');
  const [payBank, setPayBank] = useState('');
  const [payCash, setPayCash] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [systemHealth, setSystemHealth] = useState<any>(null);

  // Landing CMS per language
  const [cmsLang, setCmsLang] = useState<'ar' | 'en' | 'ckb'>('ar');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [landingContent, setLandingContent] = useState<Record<string, any>>({});

  // Platform Admins
  const [admins, setAdmins] = useState<PlatformAdminItem[]>([]);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [creatingAdmin, setCreatingAdmin] = useState(false);

  const loadSettings = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await apiRequest<any>('/api/v1/platform/settings/');
    setPlatformName(res.platform_name || 'LEDAR | ليدار');
    setContactPhone(res.contact_phone || '');
    setContactEmail(res.contact_email || '');
    setWhatsappNumber(res.whatsapp_number || '');
    setTrialDays(String(res.trial_days ?? 14));
    setGraceDays(String(res.grace_days ?? 7));
    setAlertDays((res.expiry_alert_days || [7, 3, 1]).join(', '));
    setEnabledLangs(res.enabled_languages || ['ar', 'en', 'ckb']);
    const pm = res.manual_payment_instructions || {};
    setPayZaincash(pm.zaincash || '');
    setPayMastercard(pm.mastercard || '');
    setPayBank(pm.bank_transfer || '');
    setPayCash(pm.cash || '');
    setLandingContent(res.landing_content || {});
    setSystemHealth(res.system_health || null);
  }, []);

  const loadAdmins = useCallback(async () => {
    const res = await apiRequest<{ admins: PlatformAdminItem[] }>('/api/v1/platform/admins/');
    setAdmins(res.admins);
  }, []);

  useEffect(() => {
    void loadSettings();
    void loadAdmins();
  }, [loadSettings, loadAdmins]);

  const currentCms = landingContent[cmsLang] || {};
  const patchCms = (patch: Record<string, string>) => {
    setLandingContent((prev) => ({
      ...prev,
      [cmsLang]: { ...(prev[cmsLang] || {}), ...patch },
    }));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedAlerts = alertDays
        .split(',')
        .map((x) => parseInt(x.trim(), 10))
        .filter((n) => !Number.isNaN(n) && n > 0);
      await apiRequest('/api/v1/platform/settings/', {
        method: 'PATCH',
        body: {
          platform_name: platformName.trim(),
          contact_phone: contactPhone.trim(),
          contact_email: contactEmail.trim(),
          whatsapp_number: whatsappNumber.trim(),
          trial_days: Number(trialDays || 14),
          grace_days: Number(graceDays || 7),
          expiry_alert_days: parsedAlerts.length ? parsedAlerts : [7, 3, 1],
          enabled_languages: enabledLangs,
          manual_payment_instructions: {
            zaincash: payZaincash.trim(),
            mastercard: payMastercard.trim(),
            bank_transfer: payBank.trim(),
            cash: payCash.trim(),
          },
          landing_content: landingContent,
        },
      });
      emitToast({
        kind: 'success',
        title: 'تم حفظ إعدادات المنصة',
        message: 'انعكست الإعدادات ومحتوى صفحة الهبوط مباشرةً على النظام.',
      });
      await loadSettings();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر الحفظ',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingAdmin(true);
    try {
      await apiRequest('/api/v1/platform/admins/', {
        method: 'POST',
        body: {
          full_name: newAdminName.trim(),
          email: newAdminEmail.trim(),
          password: newAdminPass,
        },
      });
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPass('');
      emitToast({ kind: 'success', title: 'تم إنشاء حساب مشرف منصة', message: newAdminEmail });
      await loadAdmins();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر إنشاء الحساب',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    } finally {
      setCreatingAdmin(false);
    }
  };

  const toggleAdminActive = async (a: PlatformAdminItem) => {
    try {
      await apiRequest(`/api/v1/platform/admins/${a.id}/`, {
        method: 'PATCH',
        body: { is_active: !a.is_active },
      });
      emitToast({
        kind: 'success',
        title: a.is_active ? 'تم تعطيل الحساب' : 'تم تفعيل الحساب',
        message: a.email,
      });
      await loadAdmins();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: 'تعذّر التحديث',
        message: err instanceof ApiError ? err.message : 'حدث خطأ',
      });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-settings-section">
      <div className="platform-tabs">
        <button type="button" className={`platform-tab-btn ${subTab === 'general' ? 'active' : ''}`} onClick={() => setSubTab('general')}>
          <Settings size={15} /> الإعدادات العامة والدفع والمدد
        </button>
        <button type="button" className={`platform-tab-btn ${subTab === 'landing' ? 'active' : ''}`} onClick={() => setSubTab('landing')} data-testid="platform-settings-landing-tab">
          <Globe size={15} /> إعدادات صفحة الهبوط (3 لغات)
        </button>
        <button type="button" className={`platform-tab-btn ${subTab === 'admins' ? 'active' : ''}`} onClick={() => setSubTab('admins')}>
          <Users size={15} /> حسابات مالك المنصة وحالة النظام
        </button>
      </div>

      {subTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h3 className="card-title" style={{ margin: 0 }}>هوية المنصة، التواصل، والمدد</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">اسم المنصة</label>
              <input className="input" value={platformName} onChange={(e) => setPlatformName(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">هاتف التواصل</label>
              <input className="input" dir="ltr" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">بريد المبيعات والتواصل</label>
              <input className="input" dir="ltr" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">رقم واتساب</label>
              <input className="input" dir="ltr" value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">مدة التجربة المجانية (أيام)</label>
              <input type="number" min={1} max={90} className="input" dir="ltr" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">فترة السماح بعد الانتهاء (أيام)</label>
              <input type="number" min={0} max={60} className="input" dir="ltr" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">أيام إشعارات قرب الانتهاء</label>
              <input className="input" dir="ltr" value={alertDays} onChange={(e) => setAlertDays(e.target.value)} placeholder="7, 3, 1" />
            </div>
          </div>

          <h4 style={{ margin: '6px 0 0', fontSize: 14.5, fontWeight: 800, color: '#0b2142' }}>بيانات الدفع اليدوي</h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">زين كاش</label>
              <input className="input" value={payZaincash} onChange={(e) => setPayZaincash(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">ماستر كارد / كي كارد</label>
              <input className="input" value={payMastercard} onChange={(e) => setPayMastercard(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">التحويل البنكي</label>
              <input className="input" value={payBank} onChange={(e) => setPayBank(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الدفع النقدي</label>
              <input className="input" value={payCash} onChange={(e) => setPayCash(e.target.value)} />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="save-platform-settings-btn">
              <Save size={15} /> {saving ? 'جارٍ الحفظ...' : 'حفظ إعدادات المنصة'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'landing' && (
        <form onSubmit={handleSaveSettings} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 className="card-title" style={{ margin: 0 }}>تخصيص محتوى صفحة الهبوط العامة (بلا برمجة)</h3>
              <p className="card-subtitle" style={{ marginTop: 4 }}>
                اترك أي حقل فارغاً لاستخدام النص الافتراضي المعتمد، أو اكتب نصك المخصص لينعكس فوراً على صفحة الهبوط.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['ar', 'en', 'ckb'] as const).map((lc) => (
                <button
                  key={lc}
                  type="button"
                  className={cmsLang === lc ? 'btn-ref-teal' : 'btn-ref-outline'}
                  onClick={() => setCmsLang(lc)}
                >
                  {lc === 'ar' ? 'العربية' : lc === 'en' ? 'English' : 'کوردی'}
                </button>
              ))}
            </div>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">الشريط التمهيدي أعلى العنوان ({cmsLang.toUpperCase()})</label>
            <input
              className="input"
              value={currentCms.eyebrow || ''}
              onChange={(e) => patchCms({ eyebrow: e.target.value })}
              placeholder="نظام المحاسبة وإدارة الأعمال المتكامل — LEDAR | ليدار"
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">العنوان الرئيسي لصفحة الهبوط ({cmsLang.toUpperCase()})</label>
            <input
              className="input"
              value={currentCms.hero_title || ''}
              onChange={(e) => patchCms({ hero_title: e.target.value })}
              placeholder="أدِر شركتك، فواتيرك، مخزونك، ومحاسبتك بدقة متكاملة من مكان واحد"
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">الشرح التعريفي تحت العنوان ({cmsLang.toUpperCase()})</label>
            <textarea
              className="input"
              rows={3}
              value={currentCms.hero_subtitle || ''}
              onChange={(e) => patchCms({ hero_subtitle: e.target.value })}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">عنوان قسم التواصل ({cmsLang.toUpperCase()})</label>
              <input
                className="input"
                value={currentCms.contact_title || ''}
                onChange={(e) => patchCms({ contact_title: e.target.value })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">وصف قسم التواصل ({cmsLang.toUpperCase()})</label>
              <input
                className="input"
                value={currentCms.contact_subtitle || ''}
                onChange={(e) => patchCms({ contact_subtitle: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn-ref-teal" disabled={saving}>
              <Save size={15} /> {saving ? 'جارٍ الحفظ...' : 'حفظ ونشر على صفحة الهبوط'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'admins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {systemHealth && (
            <div className="sales-pro-kpi-strip">
              <div className="sales-pro-kpi">
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><Activity size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">حالة النظام</span>
                  <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>سليم ومستقر</span>
                  <span className="card-subtitle" dir="ltr">{systemHealth.app_version}</span>
                </div>
              </div>
              <div className="sales-pro-kpi">
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><ShieldCheck size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">النسخ الاحتياطية المخزنة</span>
                  <span className="sales-pro-kpi-value">{systemHealth.total_backups}</span>
                </div>
              </div>
              <div className="sales-pro-kpi">
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><Users size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">إجمالي مستخدمي المنصة</span>
                  <span className="sales-pro-kpi-value">{systemHealth.total_users}</span>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateAdmin} className="ref-card ref-card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الاسم الكامل</label>
              <input className="input" value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} required placeholder="مشرف منصة جديد" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">البريد الإلكتروني</label>
              <input type="email" className="input" dir="ltr" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} required placeholder="admin2@ledar.iq" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">كلمة المرور</label>
              <input type="password" className="input" dir="ltr" value={newAdminPass} onChange={(e) => setNewAdminPass(e.target.value)} required minLength={8} placeholder="8 أحرف على الأقل" />
            </div>
            <button type="submit" className="btn-ref-teal" disabled={creatingAdmin}>
              <UserPlus size={15} /> إضافة حساب مالك منصة
            </button>
          </form>

          <div className="ref-card">
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr>
                    <th>الاسم</th>
                    <th>البريد الإلكتروني</th>
                    <th>الحالة</th>
                    <th>إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {admins.map((a) => (
                    <tr key={a.id}>
                      <td><strong>{a.full_name}</strong></td>
                      <td dir="ltr">{a.email}</td>
                      <td>
                        <span className={`pill-badge ${a.is_active ? 'pill-green' : 'pill-red'}`}>
                          {a.is_active ? 'نشط' : 'معطّل'}
                        </span>
                      </td>
                      <td>
                        <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => void toggleAdminActive(a)}>
                          {a.is_active ? 'تعطيل' : 'تفعيل'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// Section 8: Platform Reports (Revenue by Month & Plan + Export)
// =========================================================================
export const PlatformReportsSection: React.FC = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    void apiRequest('/api/v1/platform/reports/').then(setData).catch(() => {});
  }, []);

  const handleExport = () => {
    if (!data) return;
    exportTableToExcel(
      'ledar-platform-revenue-report',
      ['الشهر', 'عدد التفعيلات', 'شركات جديدة', 'الإيرادات (د.ع)'],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data.revenue_by_month || []).map((r: any) => [
        r.month,
        r.activations,
        r.new_companies,
        r.revenue_iqd,
      ])
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-reports-section">
      <div className="ref-card ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>تقارير المنصة وإيرادات الاشتراكات</h2>
          <p className="card-subtitle" style={{ marginTop: 4 }}>تحليل الإيرادات حسب الشهر والباقة مع تصدير Excel مباشر</p>
        </div>
        <button type="button" className="btn-ref-teal" onClick={handleExport}>
          <Download size={15} /> تصدير Excel
        </button>
      </div>

      {data?.totals && (
        <div className="sales-pro-kpi-strip">
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><BarChart3 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">إجمالي إيرادات الاشتراكات المحصّلة</span>
              <span className="sales-pro-kpi-value" dir="ltr">
                {formatDecimalString(data.totals.total_revenue_iqd, true)} {currencySymbol('IQD')}
              </span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><CheckCircle2 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">إجمالي الشركات</span>
              <span className="sales-pro-kpi-value">{data.totals.total_companies}</span>
            </div>
          </div>
          <div className="sales-pro-kpi">
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#dc2626' }}><Plus size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">شركات منتهية / موقوفة</span>
              <span className="sales-pro-kpi-value">{data.totals.expired_or_suspended}</span>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div className="ref-card">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
            <h3 className="card-title" style={{ margin: 0 }}>الإيرادات حسب الشهر</h3>
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>الشهر</th>
                  <th>التفعيلات</th>
                  <th>شركات جديدة</th>
                  <th>الإيرادات</th>
                </tr>
              </thead>
              <tbody>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(data?.revenue_by_month || []).length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>لا توجد بيانات بعد.</td></tr>
                ) : (
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (data?.revenue_by_month || []).map((r: any) => (
                    <tr key={r.month}>
                      <td dir="ltr"><strong>{r.month}</strong></td>
                      <td>{r.activations}</td>
                      <td>{r.new_companies}</td>
                      <td dir="ltr" style={{ fontWeight: 800, color: '#059669' }}>
                        {formatDecimalString(r.revenue_iqd, true)} {currencySymbol('IQD')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ref-card">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
            <h3 className="card-title" style={{ margin: 0 }}>الإيرادات حسب الباقة</h3>
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr>
                  <th>الباقة</th>
                  <th>عدد العمليات</th>
                  <th>الإيرادات</th>
                </tr>
              </thead>
              <tbody>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {(data?.revenue_by_plan || []).length === 0 ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>لا توجد بيانات بعد.</td></tr>
                ) : (
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (data?.revenue_by_plan || []).map((r: any) => (
                    <tr key={r.plan_code}>
                      <td><strong>{r.plan_name_ar}</strong></td>
                      <td>{r.count}</td>
                      <td dir="ltr" style={{ fontWeight: 800, color: '#0b2142' }}>
                        {formatDecimalString(r.revenue_iqd, true)} {currencySymbol('IQD')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
