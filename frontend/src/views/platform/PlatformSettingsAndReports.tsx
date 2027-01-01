import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../api/client';
import { DateField } from '../../components/DateField';
import {
  DEFAULT_LEGAL_PAGES_CMS,
  type LegalPageCmsEntry,
  type LegalPageSlug,
} from '../../components/LandingLegalPages';
import { MoneyInput } from '../../components/MoneyInput';
import { emitToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n/I18nContext';
import { currencySymbol } from '../../utils/currency';
import { exportTableToExcel, printTableReport } from '../../utils/tableExport';
import { formatDecimalString } from '../accounting/formatters';

export interface PlatformPlanRecord {
  code: string;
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
  is_active?: boolean;
  features_ar: string[];
  features_en: string[];
  features_ckb: string[];
}

// =========================================================================
// Section 5: Plans Management (Full CRUD, Feature List Editor, Confirm Save)
// =========================================================================
export const PlatformPlansSection: React.FC = () => {
  const { t, language } = useI18n();
  const [plans, setPlans] = useState<PlatformPlanRecord[]>([]);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PlatformPlanRecord>>({});
  const [newFeatInputs, setNewFeatInputs] = useState<Record<string, string>>({});
  const [confirmSaveCode, setConfirmSaveCode] = useState<string | null>(null);

  // Add New Plan modal
  const [addOpen, setAddOpen] = useState(false);
  const [npCode, setNpCode] = useState('');
  const [npNameAr, setNpNameAr] = useState('');
  const [npNameEn, setNpNameEn] = useState('');
  const [npMonthly, setNpMonthly] = useState('250000');
  const [npYearly, setNpYearly] = useState('2500000');
  const [npBranches, setNpBranches] = useState('10');
  const [npUsers, setNpUsers] = useState('40');
  const [npAi, setNpAi] = useState<'NONE' | 'STANDARD' | 'ADVANCED'>('STANDARD');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const res = await apiRequest<{ plans: PlatformPlanRecord[] }>('/api/v1/platform/plans/');
    setPlans(res.plans);
    const map: Record<string, PlatformPlanRecord> = {};
    for (const p of res.plans) map[p.code] = { ...p, features_ar: [...(p.features_ar || [])] };
    setDrafts(map);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (code: string, patch: Partial<PlatformPlanRecord>) => {
    setDrafts((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }));
  };

  const addFeatureToDraft = (code: string) => {
    const text = (newFeatInputs[code] || '').trim();
    if (!text) return;
    const cur = drafts[code]?.features_ar || [];
    updateDraft(code, { features_ar: [...cur, text] });
    setNewFeatInputs((prev) => ({ ...prev, [code]: '' }));
  };

  const removeFeatureFromDraft = (code: string, idx: number) => {
    const cur = drafts[code]?.features_ar || [];
    updateDraft(code, { features_ar: cur.filter((_, i) => i !== idx) });
  };

  const executeSave = async (code: string) => {
    const d = drafts[code];
    if (!d) return;
    setSavingCode(code);
    setConfirmSaveCode(null);
    try {
      await apiRequest(`/api/v1/platform/plans/${code}/`, {
        method: 'PATCH',
        silentToast: true,
        body: {
          name_ar: d.name_ar,
          name_en: d.name_en,
          name_ckb: d.name_ckb,
          monthly_price_iqd: d.price_iqd,
          yearly_price_iqd: d.yearly_price_iqd,
          max_branches: Number(d.max_branches),
          max_users: Number(d.max_users),
          ai_level: d.ai_level,
          is_active: d.is_active !== false,
          features_ar: d.features_ar,
        },
      });
      emitToast({
        kind: 'success',
        title: t('platform.plans.savePlan'),
        message: `${d.name_ar} — ${formatDecimalString(d.price_iqd, true)} ${currencySymbol('IQD')}`,
      });
      await load();
    } catch (err) {
      emitToast({
        kind: 'error',
        title: t('common.error'),
        message: err instanceof ApiError ? err.message : t('common.error'),
      });
    } finally {
      setSavingCode(null);
    }
  };

  const toggleActive = async (p: PlatformPlanRecord) => {
    try {
      await apiRequest(`/api/v1/platform/plans/${p.code}/`, {
        method: 'PATCH',
        silentToast: true,
        body: { is_active: p.is_active === false },
      });
      emitToast({
        kind: 'success',
        title: p.is_active === false ? t('platform.plans.enablePlan') : t('platform.plans.disablePlan'),
        message: p.name_ar,
      });
      await load();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const deletePlan = async (p: PlatformPlanRecord) => {
    try {
      await apiRequest(`/api/v1/platform/plans/${p.code}/`, { method: 'DELETE', silentToast: true });
      emitToast({ kind: 'delete', title: t('platform.plans.deletePlan'), message: p.name_ar });
      await load();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiRequest('/api/v1/platform/plans/', {
        method: 'POST',
        silentToast: true,
        body: {
          code: npCode.trim().toUpperCase(),
          name_ar: npNameAr.trim(),
          name_en: npNameEn.trim() || npNameAr.trim(),
          monthly_price_iqd: npMonthly,
          yearly_price_iqd: npYearly,
          max_branches: Number(npBranches || 1),
          max_users: Number(npUsers || 3),
          ai_level: npAi,
        },
      });
      emitToast({ kind: 'success', title: t('platform.plans.addPlan'), message: npNameAr.trim() });
      setAddOpen(false);
      setNpCode('');
      setNpNameAr('');
      setNpNameEn('');
      await load();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setCreating(false);
    }
  };

  const getPlanLabel = (p: PlatformPlanRecord) =>
    language === 'en' ? p.name_en : language === 'ckb' ? p.name_ckb : p.name_ar;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-plans-section">
      <div className="ref-card ref-card-pad" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>{t('platform.plans.title')}</h2>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('platform.plans.subtitle')}</p>
        </div>
        <button type="button" className="btn-ref-teal" onClick={() => setAddOpen(true)} data-testid="add-new-plan-btn">
          <Plus size={15} /> {t('platform.plans.addPlan')}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        {plans.map((p) => {
          const d = drafts[p.code] || p;
          const isCore = p.code === 'BASIC' || p.code === 'PRO' || p.code === 'ENTERPRISE';
          return (
            <div
              key={p.code}
              className="ref-card ref-card-pad"
              style={{ display: 'flex', flexDirection: 'column', gap: 12, opacity: p.is_active === false ? 0.68 : 1 }}
              data-testid={`platform-plan-editor-${p.code}`}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Crown size={17} color="#c99a3b" />
                  <strong style={{ fontSize: 16, color: '#0b2142' }}>{getPlanLabel(d)}</strong>
                </div>
                <span className="pill-badge pill-green" dir="ltr" style={{ fontWeight: 800 }}>
                  {formatDecimalString(d.price_iqd, true)} {currencySymbol('IQD')}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.monthlyPrice')}</label>
                  <MoneyInput
                    className="input"
                    currency="IQD"
                    value={d.price_iqd}
                    onValueChange={(raw) => updateDraft(p.code, { price_iqd: raw })}
                    data-testid={`plan-monthly-input-${p.code}`}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.yearlyPrice')}</label>
                  <MoneyInput
                    className="input"
                    currency="IQD"
                    value={d.yearly_price_iqd}
                    onValueChange={(raw) => updateDraft(p.code, { yearly_price_iqd: raw })}
                    data-testid={`plan-yearly-input-${p.code}`}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.maxBranches')}</label>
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
                  <label className="field-label">{t('platform.plans.maxUsers')}</label>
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
                <label className="field-label">{t('platform.plans.aiLevel')}</label>
                <select
                  className="select"
                  value={d.ai_level}
                  onChange={(e) => updateDraft(p.code, { ai_level: e.target.value as 'NONE' | 'STANDARD' | 'ADVANCED' })}
                >
                  <option value="NONE">بدون ذكاء اصطناعي / No AI</option>
                  <option value="STANDARD">ذكاء اصطناعي قياسي / Standard AI</option>
                  <option value="ADVANCED">ذكاء اصطناعي متقدم / Advanced AI</option>
                </select>
              </div>

              {/* Interactive Features List Editor */}
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">{t('platform.plans.features')}</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
                  {(d.features_ar || []).map((feat, idx) => (
                    <div
                      key={`${p.code}-f-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '5px 10px',
                        borderRadius: 8,
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        fontSize: 12.5,
                      }}
                    >
                      <span>{feat}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => removeFeatureFromDraft(p.code, idx)}
                        aria-label="حذف"
                      >
                        <X size={13} color="#dc2626" />
                      </button>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    value={newFeatInputs[p.code] || ''}
                    onChange={(e) => setNewFeatInputs((prev) => ({ ...prev, [p.code]: e.target.value }))}
                    placeholder={t('platform.plans.addFeature')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addFeatureToDraft(p.code);
                      }
                    }}
                  />
                  <button type="button" className="btn-ref-outline" onClick={() => addFeatureToDraft(p.code)}>
                    <Plus size={14} />
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn-ref-teal"
                  style={{ flex: 1 }}
                  disabled={savingCode === p.code}
                  onClick={() => setConfirmSaveCode(p.code)}
                  data-testid={`save-plan-${p.code}`}
                >
                  <Save size={15} />
                  <span>{t('platform.plans.savePlan')}</span>
                </button>
                <button
                  type="button"
                  className="btn-ref-outline"
                  onClick={() => void toggleActive(p)}
                  title={p.is_active === false ? t('platform.plans.enablePlan') : t('platform.plans.disablePlan')}
                >
                  {p.is_active === false ? <PlayCircle size={15} color="#059669" /> : <PauseCircle size={15} color="#d97706" />}
                </button>
                {!isCore && (
                  <button type="button" className="btn-ref-outline" onClick={() => void deletePlan(p)}>
                    <Trash2 size={15} color="#dc2626" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Confirm Before Save Modal */}
      {confirmSaveCode && drafts[confirmSaveCode] && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('platform.common.confirm')}</h3>
              <button type="button" className="icon-btn" onClick={() => setConfirmSaveCode(null)}><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.7 }}>
              هل تريد حفظ تعديلات باقة <strong>{drafts[confirmSaveCode].name_ar}</strong> بسعر شهري{' '}
              <strong dir="ltr">{formatDecimalString(drafts[confirmSaveCode].price_iqd, true)} {currencySymbol('IQD')}</strong>{' '}
              وسنوي <strong dir="ltr">{formatDecimalString(drafts[confirmSaveCode].yearly_price_iqd, true)} {currencySymbol('IQD')}</strong>؟
              ستنعكس التعديلات فوراً على صفحة الهبوط وشاشة الزبون.
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-ref-outline" onClick={() => setConfirmSaveCode(null)}>{t('platform.common.cancel')}</button>
              <button type="button" className="btn-ref-teal" onClick={() => void executeSave(confirmSaveCode)}>
                <CheckCircle2 size={15} /> {t('platform.common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Plan Modal */}
      {addOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ maxWidth: 500 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('platform.plans.addPlan')}</h3>
              <button type="button" className="icon-btn" onClick={() => setAddOpen(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleCreatePlan} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الرمز (Code) *</label>
                  <input className="input" dir="ltr" value={npCode} onChange={(e) => setNpCode(e.target.value)} placeholder="GOLD" required />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">الاسم بالعربية *</label>
                  <input className="input" value={npNameAr} onChange={(e) => setNpNameAr(e.target.value)} placeholder="الباقة الذهبية" required />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">Name (English)</label>
                  <input className="input" dir="ltr" value={npNameEn} onChange={(e) => setNpNameEn(e.target.value)} placeholder="Gold Plan" />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.aiLevel')}</label>
                  <select className="select" value={npAi} onChange={(e) => setNpAi(e.target.value as 'NONE' | 'STANDARD' | 'ADVANCED')}>
                    <option value="NONE">No AI</option>
                    <option value="STANDARD">Standard AI</option>
                    <option value="ADVANCED">Advanced AI</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.monthlyPrice')}</label>
                  <MoneyInput className="input" currency="IQD" value={npMonthly} onValueChange={setNpMonthly} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.yearlyPrice')}</label>
                  <MoneyInput className="input" currency="IQD" value={npYearly} onValueChange={setNpYearly} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.maxBranches')}</label>
                  <input type="number" min={1} className="input" dir="ltr" value={npBranches} onChange={(e) => setNpBranches(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">{t('platform.plans.maxUsers')}</label>
                  <input type="number" min={1} className="input" dir="ltr" value={npUsers} onChange={(e) => setNpUsers(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                <button type="button" className="btn-ref-outline" onClick={() => setAddOpen(false)}>{t('platform.common.cancel')}</button>
                <button type="submit" className="btn-ref-teal" disabled={creating}>{t('platform.common.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// Section 6: Full Platform Settings + 3-Language Pre-Filled CMS + Admins
// =========================================================================
interface PlatformAdminItem {
  id: string;
  email: string;
  full_name: string;
  platform_role?: 'SUPER_OWNER' | 'PLATFORM_MANAGER' | 'PLATFORM_SUPPORT';
  is_active: boolean;
  last_login: string | null;
  created_at: string;
}

const ADMIN_ROLE_LABELS: Record<string, string> = {
  SUPER_OWNER: 'مالك منصة رئيسي',
  PLATFORM_MANAGER: 'مدير اشتراكات',
  PLATFORM_SUPPORT: 'دعم فني',
};

function mergeNonEmpty(defaults: Record<string, string>, saved?: Record<string, string>): Record<string, string> {
  const out = { ...defaults };
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved)) {
      if (typeof v === 'string' && v.trim() !== '') {
        out[k] = v;
      }
    }
  }
  return out;
}

const DEFAULT_LANDING_CMS: Record<'ar' | 'en' | 'ckb', Record<string, string>> = {
  ar: {
    eyebrow: 'نظام محاسبة عراقي متكامل بالاشتراك',
    title_line1: 'حسابات شركتك',
    title_gold: 'مضبوطة',
    title_line2: 'من أول فاتورة',
    title_teal: 'لآخر تقرير',
    subtitle: 'ليدار يجمع المبيعات والمشتريات والمخزون والقيود والتقارير بمكان واحد، بالدينار والدولار، وبواجهة عربية سهلة تشتغل على الحاسبة والهاتف.',
    cta_primary: 'ابدأ تجربة 14 يوماً مجاناً',
    cta_secondary: 'شوف الباقات والأسعار',
    faq1_q: 'شلون أدفع قيمة الاشتراك؟',
    faq1_a: 'تطلب الترقية أو التجديد من داخل حسابك، تدفع بالطريقة المتفق عليها، ويُفعّل اشتراكك من إدارة ليدار وتظهر باقتك وتاريخ انتهائها بحسابك.',
    faq2_q: 'شنو يصير من ينتهي اشتراكي؟',
    faq2_a: 'ما ينقفل النظام بوجهك: تكدر تشوف بياناتك وتطبع وتصدّر وتأخذ نسخة احتياطية، بس إضافة عمليات جديدة تتوقف لحد ما تجدد.',
    faq3_q: 'بياناتي بأمان؟',
    faq3_a: 'بيانات كل شركة معزولة تماماً عن باقي الشركات، مع نسخ احتياطي دوري وصلاحيات تحدد منو يشوف شنو.',
    faq4_q: 'أكدر أشتغل من الهاتف؟',
    faq4_a: 'إي، ليدار يشتغل على الحاسبة والهاتف بتصميم خاص لكل واحد، وتكدر تثبته كتطبيق على سطح المكتب.',
  },
  en: {
    eyebrow: 'Integrated Cloud Accounting ERP by Subscription',
    title_line1: 'Your company accounts',
    title_gold: 'accurate',
    title_line2: 'from first invoice',
    title_teal: 'to final report',
    subtitle: 'LEDAR brings sales, purchases, inventory, journal entries, and reports into one workspace, in IQD & USD, on desktop and mobile.',
    cta_primary: 'Start 14-Day Free Trial',
    cta_secondary: 'View Plans & Pricing',
    faq1_q: 'How do I pay for my subscription?',
    faq1_a: 'Submit an upgrade or renewal request inside your account, pay via the agreed manual method, and our team activates your plan immediately.',
    faq2_q: 'What happens when my subscription expires?',
    faq2_a: 'Your data is never locked: you can still view records, print, export reports, and download backups—only creating new transactions pauses until renewal.',
    faq3_q: 'Is my company data secure?',
    faq3_a: 'Every company is strictly isolated from others, protected by automated backups and granular role-based permissions.',
    faq4_q: 'Can I work from my phone?',
    faq4_a: 'Yes, LEDAR is tailored for both desktop and mobile screens, and can be installed as a standalone desktop app.',
  },
  ckb: {
    eyebrow: 'سیستەمی ژمێریاری عێراقی تەواو بە بەشداریکردن',
    title_line1: 'ژمێریاری کۆمپانیاکەت',
    title_gold: 'ڕێکوپێکە',
    title_line2: 'لە یەکەم پسوولەوە',
    title_teal: 'تا دوایین ڕاپۆرت',
    subtitle: 'لیدار فرۆشتن، کڕین، کۆگا، تۆمارەکان و ڕاپۆرتەکان لە یەک شوێندا کۆدەکاتەوە، بە دینار و دۆلار، لەسەر کۆمپیوتەر و مۆبایل.',
    cta_primary: 'تاقیکردنەوەی ١٤ ڕۆژ بەخۆڕایی دەستپێبکە',
    cta_secondary: 'پاکێج و نرخەکان ببینە',
    faq1_q: 'چۆن نرخی بەشداریکردن بدەم؟',
    faq1_a: 'لەناو هەژمارەکەتەوە داوای بەرزکردنەوە یان نوێکردنەوە دەکەیت، بە شێوازی ڕێککەوتوو پارە دەدەیت و بەشداریکردنەکەت ڕاستەوخۆ چالاک دەکرێت.',
    faq2_q: 'چی ڕوودەدات کاتێک بەشداریکردنم تەواو دەبێت؟',
    faq2_a: 'سیستەمەکە داناخرێت: دەتوانیت داتاکانت ببینیت و چاپ بکەیت و کۆپی یەدەگ وەربگریت، تەنها زیادکردنی کرداری نوێ دەوەستێت تا نوێی دەکەیتەوە.',
    faq3_q: 'ئایا داتاکانم پارێزراون؟',
    faq3_a: 'داتای هەر کۆمپانیایەک بە تەواوی جیاکراوەتەوە لەگەڵ کۆپی یەدەگی بەردەوام و دەسەڵاتی ورد بۆ هەر بەکارهێنەرێک.',
    faq4_q: 'دەتوانم لەسەر مۆبایل کار بکەم؟',
    faq4_a: 'بەڵێ، لیدار بە دیزاینی تایبەت لەسەر کۆمپیوتەر و مۆبایل کار دەکات و دەتوانیت وەک ئەپ دایبمەزرێنیت.',
  },
};

const LEGAL_PAGE_SLUGS: LegalPageSlug[] = ['about', 'contact', 'privacy', 'terms', 'refund'];

function mergeLegalPages(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  saved?: Record<string, any>
): Record<LegalPageSlug, Record<'ar' | 'en' | 'ckb', LegalPageCmsEntry>> {
  const out = {} as Record<LegalPageSlug, Record<'ar' | 'en' | 'ckb', LegalPageCmsEntry>>;
  for (const slug of LEGAL_PAGE_SLUGS) {
    out[slug] = {
      ar: mergeNonEmpty(DEFAULT_LEGAL_PAGES_CMS[slug].ar as unknown as Record<string, string>, saved?.[slug]?.ar) as unknown as LegalPageCmsEntry,
      en: mergeNonEmpty(DEFAULT_LEGAL_PAGES_CMS[slug].en as unknown as Record<string, string>, saved?.[slug]?.en) as unknown as LegalPageCmsEntry,
      ckb: mergeNonEmpty(DEFAULT_LEGAL_PAGES_CMS[slug].ckb as unknown as Record<string, string>, saved?.[slug]?.ckb) as unknown as LegalPageCmsEntry,
    };
  }
  return out;
}

function getAdminPasswordStrength(pw: string): { score: number; color: string; labelKey: string } {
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

export const PlatformSettingsSection: React.FC = () => {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'general' | 'landing' | 'legal' | 'admins'>('general');
  const [saving, setSaving] = useState(false);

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
  const [socFacebook, setSocFacebook] = useState('');
  const [socInstagram, setSocInstagram] = useState('');
  const [socTelegram, setSocTelegram] = useState('');
  const [socWhatsapp, setSocWhatsapp] = useState('');
  const [socX, setSocX] = useState('');
  const [socLinkedin, setSocLinkedin] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpHasPass, setSmtpHasPass] = useState(false);
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpTls, setSmtpTls] = useState(true);
  const [smtpSsl, setSmtpSsl] = useState(false);
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [testingSmtp, setTestingSmtp] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [systemHealth, setSystemHealth] = useState<any>(null);

  const [cmsLang, setCmsLang] = useState<'ar' | 'en' | 'ckb'>('ar');
  const [legalSlug, setLegalSlug] = useState<LegalPageSlug>('about');
  const [legalLang, setLegalLang] = useState<'ar' | 'en' | 'ckb'>('ar');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [landingContent, setLandingContent] = useState<Record<string, any>>({});

  const [admins, setAdmins] = useState<PlatformAdminItem[]>([]);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [newAdminConfirmPass, setNewAdminConfirmPass] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'SUPER_OWNER' | 'PLATFORM_MANAGER' | 'PLATFORM_SUPPORT'>('SUPER_OWNER');
  const [showPass, setShowPass] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);

  // Edit Admin modal
  const [editAdmin, setEditAdmin] = useState<PlatformAdminItem | null>(null);
  const [eaName, setEaName] = useState('');
  const [eaRole, setEaRole] = useState<'SUPER_OWNER' | 'PLATFORM_MANAGER' | 'PLATFORM_SUPPORT'>('SUPER_OWNER');
  const [eaPass, setEaPass] = useState('');
  const [eaConfirmPass, setEaConfirmPass] = useState('');
  const [eaShowPass, setEaShowPass] = useState(false);
  const [eaActive, setEaActive] = useState(true);
  const [savingAdmin, setSavingAdmin] = useState(false);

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
    const sl = res.social_links || {};
    setSocFacebook(sl.facebook || '');
    setSocInstagram(sl.instagram || '');
    setSocTelegram(sl.telegram || '');
    setSocWhatsapp(sl.whatsapp || '');
    setSocX(sl.x || '');
    setSocLinkedin(sl.linkedin || '');
    const smtp = res.smtp_settings || {};
    setSmtpHost(smtp.host || '');
    setSmtpPort(String(smtp.port ?? 587));
    setSmtpUser(smtp.username || '');
    setSmtpPass('');
    setSmtpHasPass(Boolean(smtp.has_password));
    setSmtpFrom(smtp.from_email || '');
    setSmtpTls(smtp.use_tls !== false);
    setSmtpSsl(Boolean(smtp.use_ssl));
    const rawLc = res.landing_content || {};
    setLandingContent({
      ar: mergeNonEmpty(DEFAULT_LANDING_CMS.ar, rawLc.ar),
      en: mergeNonEmpty(DEFAULT_LANDING_CMS.en, rawLc.en),
      ckb: mergeNonEmpty(DEFAULT_LANDING_CMS.ckb, rawLc.ckb),
      legal_pages: mergeLegalPages(rawLc.legal_pages),
    });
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

  const currentCms = landingContent[cmsLang] || DEFAULT_LANDING_CMS[cmsLang];
  const patchCms = (patch: Record<string, string>) => {
    setLandingContent((prev) => ({
      ...prev,
      [cmsLang]: { ...(prev[cmsLang] || DEFAULT_LANDING_CMS[cmsLang]), ...patch },
    }));
  };

  const currentLegalPages = (landingContent.legal_pages || mergeLegalPages()) as Record<
    LegalPageSlug,
    Record<'ar' | 'en' | 'ckb', LegalPageCmsEntry>
  >;
  const currentLegalEntry = currentLegalPages[legalSlug]?.[legalLang] || DEFAULT_LEGAL_PAGES_CMS[legalSlug][legalLang];
  const patchLegalEntry = (patch: Partial<LegalPageCmsEntry>) => {
    setLandingContent((prev) => {
      const lp = prev.legal_pages || mergeLegalPages();
      return {
        ...prev,
        legal_pages: {
          ...lp,
          [legalSlug]: {
            ...(lp[legalSlug] || DEFAULT_LEGAL_PAGES_CMS[legalSlug]),
            [legalLang]: {
              ...(lp[legalSlug]?.[legalLang] || DEFAULT_LEGAL_PAGES_CMS[legalSlug][legalLang]),
              ...patch,
            },
          },
        },
      };
    });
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
        silentToast: true,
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
          social_links: {
            facebook: socFacebook.trim(),
            instagram: socInstagram.trim(),
            telegram: socTelegram.trim(),
            whatsapp: socWhatsapp.trim(),
            x: socX.trim(),
            linkedin: socLinkedin.trim(),
          },
          smtp_settings: {
            host: smtpHost.trim(),
            port: Number(smtpPort || 587),
            username: smtpUser.trim(),
            password: smtpPass.trim(),
            from_email: smtpFrom.trim(),
            use_tls: smtpTls,
            use_ssl: smtpSsl,
          },
          landing_content: landingContent,
        },
      });
      emitToast({ kind: 'success', title: t('platform.settings.saveSettings'), message: platformName.trim() });
      await loadSettings();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newAdminPass !== newAdminConfirmPass) {
      emitToast({ kind: 'error', title: t('common.error'), message: t('platform.password.mismatch') });
      return;
    }
    setCreatingAdmin(true);
    try {
      await apiRequest('/api/v1/platform/admins/', {
        method: 'POST',
        silentToast: true,
        body: {
          full_name: newAdminName.trim(),
          email: newAdminEmail.trim(),
          password: newAdminPass,
          platform_role: newAdminRole,
        },
      });
      emitToast({ kind: 'success', title: 'تم إنشاء حساب مالك منصة', message: newAdminEmail.trim() });
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPass('');
      setNewAdminConfirmPass('');
      setNewAdminRole('SUPER_OWNER');
      await loadAdmins();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setCreatingAdmin(false);
    }
  };

  const handleSaveEditAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAdmin) return;
    if (eaPass.trim() && eaPass !== eaConfirmPass) {
      emitToast({ kind: 'error', title: t('common.error'), message: t('platform.password.mismatch') });
      return;
    }
    setSavingAdmin(true);
    try {
      await apiRequest(`/api/v1/platform/admins/${editAdmin.id}/`, {
        method: 'PATCH',
        silentToast: true,
        body: {
          full_name: eaName.trim(),
          platform_role: eaRole,
          is_active: eaActive,
          new_password: eaPass.trim() || undefined,
        },
      });
      emitToast({ kind: 'success', title: 'تم تحديث حساب مالك المنصة', message: editAdmin.email });
      setEditAdmin(null);
      setEaPass('');
      setEaConfirmPass('');
      await loadAdmins();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    } finally {
      setSavingAdmin(false);
    }
  };

  const toggleAdminActive = async (a: PlatformAdminItem) => {
    try {
      await apiRequest(`/api/v1/platform/admins/${a.id}/`, {
        method: 'PATCH',
        silentToast: true,
        body: { is_active: !a.is_active },
      });
      emitToast({ kind: 'success', title: a.is_active ? 'تم تعطيل الحساب' : 'تم تفعيل الحساب', message: a.email });
      await loadAdmins();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  const deleteAdmin = async (a: PlatformAdminItem) => {
    try {
      await apiRequest(`/api/v1/platform/admins/${a.id}/`, { method: 'DELETE', silentToast: true });
      emitToast({ kind: 'delete', title: 'تم حذف حساب المشرف', message: a.email });
      await loadAdmins();
    } catch (err) {
      emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-settings-section">
      <div className="platform-tabs">
        <button type="button" className={`platform-tab-btn ${subTab === 'general' ? 'active' : ''}`} onClick={() => setSubTab('general')}>
          <Settings size={15} /> {t('platform.settings.tabGeneral')}
        </button>
        <button type="button" className={`platform-tab-btn ${subTab === 'landing' ? 'active' : ''}`} onClick={() => setSubTab('landing')} data-testid="platform-settings-landing-tab">
          <Globe size={15} /> {t('platform.settings.tabLanding')}
        </button>
        <button type="button" className={`platform-tab-btn ${subTab === 'legal' ? 'active' : ''}`} onClick={() => setSubTab('legal')} data-testid="platform-settings-legal-tab">
          <FileText size={15} /> {t('platform.settings.tabLegalPages')}
        </button>
        <button type="button" className={`platform-tab-btn ${subTab === 'admins' ? 'active' : ''}`} onClick={() => setSubTab('admins')}>
          <Users size={15} /> {t('platform.settings.tabAdmins')}
        </button>
      </div>

      {subTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h3 className="card-title" style={{ margin: 0 }}>{t('platform.settings.tabGeneral')}</h3>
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
              <label className="field-label">بريد المبيعات</label>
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
              <label className="field-label">فترة السماح (أيام)</label>
              <input type="number" min={0} max={60} className="input" dir="ltr" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">أيام تنبيه الانتهاء</label>
              <input className="input" dir="ltr" value={alertDays} onChange={(e) => setAlertDays(e.target.value)} />
            </div>
          </div>

          <h4 style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 800, color: '#0b2142' }}>طرق الدفع اليدوية (تظهر للزبون عند طلب الترقية/التجديد)</h4>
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
              <label className="field-label">تحويل بنكي</label>
              <input className="input" value={payBank} onChange={(e) => setPayBank(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الدفع النقدي</label>
              <input className="input" value={payCash} onChange={(e) => setPayCash(e.target.value)} />
            </div>
          </div>

          <h4 style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 800, color: '#0b2142' }}>روابط التواصل الاجتماعي (تظهر في تذييل صفحة الهبوط وصفحة اتصل بنا)</h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Facebook</label>
              <input className="input" dir="ltr" value={socFacebook} onChange={(e) => setSocFacebook(e.target.value)} placeholder="https://facebook.com/ledar" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Instagram</label>
              <input className="input" dir="ltr" value={socInstagram} onChange={(e) => setSocInstagram(e.target.value)} placeholder="https://instagram.com/ledar" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Telegram</label>
              <input className="input" dir="ltr" value={socTelegram} onChange={(e) => setSocTelegram(e.target.value)} placeholder="https://t.me/ledar" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">WhatsApp (رابط أو رقم)</label>
              <input className="input" dir="ltr" value={socWhatsapp} onChange={(e) => setSocWhatsapp(e.target.value)} placeholder="+9647700000000" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">X (Twitter)</label>
              <input className="input" dir="ltr" value={socX} onChange={(e) => setSocX(e.target.value)} placeholder="https://x.com/ledar" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">LinkedIn</label>
              <input className="input" dir="ltr" value={socLinkedin} onChange={(e) => setSocLinkedin(e.target.value)} placeholder="https://linkedin.com/company/ledar" />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#0b2142' }}>
              إعدادات البريد الإلكتروني (SMTP) — لإرسال الردود وإنهاء التواصل للعملاء
            </h4>
            <span className={`pill-badge ${smtpHost.trim() ? 'pill-green' : 'pill-gold'}`} data-testid="smtp-status-badge">
              {smtpHost.trim() ? 'SMTP مضبوط وجاهز للإرسال ✓' : 'غير مضبوط — أدخل بيانات SMTP لتفعيل الإرسال'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: '#64748b', fontWeight: 700 }}>تعبئة سريعة:</span>
            {[
              { name: 'Gmail', host: 'smtp.gmail.com', port: '587', tls: true, ssl: false },
              { name: 'Zoho', host: 'smtp.zoho.com', port: '587', tls: true, ssl: false },
              { name: 'Brevo', host: 'smtp-relay.brevo.com', port: '587', tls: true, ssl: false },
              { name: 'Resend', host: 'smtp.resend.com', port: '587', tls: true, ssl: false },
              { name: 'Outlook', host: 'smtp.office365.com', port: '587', tls: true, ssl: false },
            ].map((pr) => (
              <button
                key={pr.name}
                type="button"
                className="btn-ref-outline"
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                onClick={() => {
                  setSmtpHost(pr.host);
                  setSmtpPort(pr.port);
                  setSmtpTls(pr.tls);
                  setSmtpSsl(pr.ssl);
                }}
              >
                {pr.name}
              </button>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">SMTP Host</label>
              <input className="input" dir="ltr" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.gmail.com" data-testid="smtp-host-input" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Port</label>
              <input type="number" className="input" dir="ltr" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="587" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">اسم المستخدم (Username / Email)</label>
              <input className="input" dir="ltr" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} placeholder="support@ledar.iq" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">كلمة مرور التطبيق (App Password)</label>
              <input type="password" className="input" dir="ltr" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} placeholder={smtpHasPass ? '•••••••• (محفوظة)' : 'App Password'} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">البريد المرسل (From Email)</label>
              <input className="input" dir="ltr" value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} placeholder="LEDAR | ليدار <support@ledar.iq>" />
            </div>
            <div className="field" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: 14, paddingTop: 22 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
                <input type="checkbox" checked={smtpTls} onChange={(e) => { setSmtpTls(e.target.checked); if (e.target.checked) setSmtpSsl(false); }} />
                TLS (587)
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700 }}>
                <input type="checkbox" checked={smtpSsl} onChange={(e) => { setSmtpSsl(e.target.checked); if (e.target.checked) setSmtpTls(false); }} />
                SSL (465)
              </label>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 10, borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
            <input
              type="email"
              className="input"
              dir="ltr"
              style={{ flex: '1 1 220px', maxWidth: 320 }}
              value={smtpTestEmail}
              onChange={(e) => setSmtpTestEmail(e.target.value)}
              placeholder="بريد لاختبار الإرسال (مثال: you@gmail.com)"
            />
            <button
              type="button"
              className="btn-ref-outline"
              disabled={testingSmtp}
              onClick={async () => {
                setTestingSmtp(true);
                try {
                  await apiRequest('/api/v1/platform/settings/test-email/', {
                    method: 'POST',
                    silentToast: true,
                    body: {
                      to_email: smtpTestEmail.trim(),
                      smtp_settings: {
                        host: smtpHost.trim(),
                        port: Number(smtpPort || 587),
                        username: smtpUser.trim(),
                        password: smtpPass.trim(),
                        from_email: smtpFrom.trim(),
                        use_tls: smtpTls,
                        use_ssl: smtpSsl,
                      },
                    },
                  });
                  emitToast({ kind: 'success', title: 'تم إرسال بريد الاختبار بنجاح!', message: smtpTestEmail.trim() || 'تحقق من صندوق الوارد' });
                } catch (err) {
                  emitToast({ kind: 'error', title: t('common.error'), message: err instanceof ApiError ? err.message : t('common.error') });
                } finally {
                  setTestingSmtp(false);
                }
              }}
              data-testid="smtp-test-send-btn"
            >
              اختبار إرسال إيميل
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn-ref-outline" onClick={() => void loadSettings()}>
              <RotateCcw size={14} /> {t('platform.settings.resetChanges')}
            </button>
            <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="save-platform-settings-btn">
              <Save size={15} /> {t('platform.settings.saveSettings')}
            </button>
          </div>
        </form>
      )}

      {subTab === 'landing' && (
        <form onSubmit={handleSaveSettings} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <h3 className="card-title" style={{ margin: 0 }}>{t('platform.settings.tabLanding')}</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {(['ar', 'en', 'ckb'] as const).map((lc) => (
                <button key={lc} type="button" className={cmsLang === lc ? 'btn-ref-teal' : 'btn-ref-outline'} onClick={() => setCmsLang(lc)}>
                  {lc === 'ar' ? 'العربية' : lc === 'en' ? 'English' : 'کوردی سۆرانی'}
                </button>
              ))}
              <a href="/?preview-landing=1" target="_blank" rel="noreferrer" className="btn-ref-outline" style={{ textDecoration: 'none' }} data-testid="preview-landing-link">
                <ExternalLink size={14} /> {t('platform.settings.previewLanding')}
              </a>
            </div>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">الشريط التمهيدي ({cmsLang.toUpperCase()})</label>
            <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.eyebrow || ''} onChange={(e) => patchCms({ eyebrow: e.target.value })} data-testid="cms-eyebrow-input" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">العنوان الرئيسي — السطر الأول ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.title_line1 || ''} onChange={(e) => patchCms({ title_line1: e.target.value })} data-testid="cms-title-line1-input" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الكلمة الذهبية ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.title_gold || ''} onChange={(e) => patchCms({ title_gold: e.target.value })} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">العنوان الرئيسي — السطر الثاني ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.title_line2 || ''} onChange={(e) => patchCms({ title_line2: e.target.value })} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الكلمة التركوازية ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.title_teal || ''} onChange={(e) => patchCms({ title_teal: e.target.value })} />
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">الوصف التعريفي ({cmsLang.toUpperCase()})</label>
            <textarea className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} rows={3} value={currentCms.subtitle || ''} onChange={(e) => patchCms({ subtitle: e.target.value })} data-testid="cms-subtitle-input" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">زر البدء الرئيسي CTA ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.cta_primary || ''} onChange={(e) => patchCms({ cta_primary: e.target.value })} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">زر الباقات الثانوي CTA ({cmsLang.toUpperCase()})</label>
              <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms.cta_secondary || ''} onChange={(e) => patchCms({ cta_secondary: e.target.value })} />
            </div>
          </div>

          <h4 style={{ margin: '6px 0 0', fontSize: 14, fontWeight: 800, color: '#0b2142' }}>
            الأسئلة الشائعة ({cmsLang.toUpperCase()})
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {[1, 2, 3, 4].map((n) => (
              <div key={`cms-faq-${n}`} style={{ padding: 12, borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">سؤال {n}</label>
                  <input className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} value={currentCms[`faq${n}_q`] || ''} onChange={(e) => patchCms({ [`faq${n}_q`]: e.target.value })} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="field-label">إجابة {n}</label>
                  <textarea className="input" dir={cmsLang === 'en' ? 'ltr' : 'rtl'} rows={2} value={currentCms[`faq${n}_a`] || ''} onChange={(e) => patchCms({ [`faq${n}_a`]: e.target.value })} />
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn-ref-outline" onClick={() => void loadSettings()}>
              <RotateCcw size={14} /> {t('platform.settings.resetChanges')}
            </button>
            <button type="submit" className="btn-ref-teal" disabled={saving}>
              <Save size={15} /> {t('platform.settings.saveSettings')}
            </button>
          </div>
        </form>
      )}

      {subTab === 'legal' && (
        <form onSubmit={handleSaveSettings} className="ref-card ref-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="platform-legal-cms-form">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <h3 className="card-title" style={{ margin: 0 }}>{t('platform.settings.tabLegalPages')}</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {(['ar', 'en', 'ckb'] as const).map((lc) => (
                <button key={lc} type="button" className={legalLang === lc ? 'btn-ref-teal' : 'btn-ref-outline'} onClick={() => setLegalLang(lc)} data-testid={`legal-cms-lang-${lc}`}>
                  {lc === 'ar' ? 'العربية' : lc === 'en' ? 'English' : 'کوردی سۆرانی'}
                </button>
              ))}
              <a
                href={`/?preview-landing=1#/${legalSlug}`}
                target="_blank"
                rel="noreferrer"
                className="btn-ref-outline"
                style={{ textDecoration: 'none' }}
                data-testid="preview-legal-page-link"
              >
                <ExternalLink size={14} /> {t('platform.settings.previewPage')}
              </a>
            </div>
          </div>

          {/* 5 Legal & Contact Page Sub-Tabs */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingBottom: 10, borderBottom: '1px solid var(--ledar-border)' }}>
            {LEGAL_PAGE_SLUGS.map((slug) => (
              <button
                key={slug}
                type="button"
                className={legalSlug === slug ? 'btn-ref-teal' : 'btn-ref-outline'}
                style={{ padding: '6px 12px', fontSize: 13 }}
                onClick={() => setLegalSlug(slug)}
                data-testid={`legal-cms-tab-${slug}`}
              >
                {t(`landing.legal.nav_${slug}`)}
              </button>
            ))}
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('platform.settings.legalPageTitle')} ({legalLang.toUpperCase()})</label>
            <input
              className="input"
              dir={legalLang === 'en' ? 'ltr' : 'rtl'}
              value={currentLegalEntry.title || ''}
              onChange={(e) => patchLegalEntry({ title: e.target.value })}
              data-testid="legal-cms-title-input"
            />
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('platform.settings.legalPageSubtitle')} ({legalLang.toUpperCase()})</label>
            <input
              className="input"
              dir={legalLang === 'en' ? 'ltr' : 'rtl'}
              value={currentLegalEntry.subtitle || ''}
              onChange={(e) => patchLegalEntry({ subtitle: e.target.value })}
              data-testid="legal-cms-subtitle-input"
            />
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">{t('platform.settings.legalPageBody')} ({legalLang.toUpperCase()})</label>
            <textarea
              className="input"
              dir={legalLang === 'en' ? 'ltr' : 'rtl'}
              rows={11}
              value={currentLegalEntry.body || ''}
              onChange={(e) => patchLegalEntry({ body: e.target.value })}
              data-testid="legal-cms-body-input"
              style={{ lineHeight: 1.75 }}
            />
            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 4 }}>
              {t('platform.settings.legalBodyHint')}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn-ref-outline" onClick={() => void loadSettings()}>
              <RotateCcw size={14} /> {t('platform.common.cancel')}
            </button>
            <button type="submit" className="btn-ref-teal" disabled={saving} data-testid="save-legal-cms-btn">
              <Save size={15} /> {t('platform.settings.saveSettings')}
            </button>
          </div>
        </form>
      )}

      {subTab === 'admins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {systemHealth && (
            <div className="platform-kpi-grid-6" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              <div className="platform-kpi-card" style={{ borderTopColor: '#059669' }}>
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><Activity size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">حالة النظام</span>
                  <span className="sales-pro-kpi-value" style={{ fontSize: 15 }}>سليم ومستقر</span>
                  <span className="card-subtitle" dir="ltr">{systemHealth.app_version}</span>
                </div>
              </div>
              <div className="platform-kpi-card" style={{ borderTopColor: '#0b2142' }}>
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><ShieldCheck size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">النسخ الاحتياطية</span>
                  <span className="sales-pro-kpi-value">{systemHealth.total_backups}</span>
                </div>
              </div>
              <div className="platform-kpi-card" style={{ borderTopColor: '#2563eb' }}>
                <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#2563eb' }}><Users size={18} /></span>
                <div className="sales-pro-kpi-meta">
                  <span className="sales-pro-kpi-label">إجمالي المستخدمين</span>
                  <span className="sales-pro-kpi-value">{systemHealth.total_users}</span>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateAdmin} className="ref-card ref-card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الاسم الكامل *</label>
              <input className="input" value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} required placeholder="مشرف منصة" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">البريد الإلكتروني *</label>
              <input type="email" className="input" dir="ltr" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} required placeholder="admin2@ledar.iq" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">كلمة المرور *</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  dir="ltr"
                  style={{ paddingInlineEnd: 36 }}
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  required
                  minLength={8}
                  data-testid="new-admin-password-input"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  style={{ position: 'absolute', insetInlineEnd: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
                  aria-label="إظهار كلمة المرور"
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {newAdminPass && (() => {
                const st = getAdminPasswordStrength(newAdminPass);
                return (
                  <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div style={{ flex: 1, height: 4, borderRadius: 99, background: '#e2e8f0', overflow: 'hidden' }}>
                      <div style={{ width: `${(st.score / 4) * 100}%`, height: '100%', background: st.color }} />
                    </div>
                    <span style={{ fontSize: 10.5, fontWeight: 800, color: st.color }}>{t(st.labelKey)}</span>
                  </div>
                );
              })()}
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">{t('platform.password.confirmLabel')} *</label>
              <input
                type={showPass ? 'text' : 'password'}
                className="input"
                dir="ltr"
                value={newAdminConfirmPass}
                onChange={(e) => setNewAdminConfirmPass(e.target.value)}
                required
                minLength={8}
                data-testid="new-admin-confirm-password-input"
              />
              {newAdminConfirmPass && newAdminPass !== newAdminConfirmPass && (
                <div style={{ fontSize: 11, color: '#dc2626', fontWeight: 700, marginTop: 3 }}>
                  {t('platform.password.mismatch')}
                </div>
              )}
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">الدور *</label>
              <select className="select" value={newAdminRole} onChange={(e) => setNewAdminRole(e.target.value as 'SUPER_OWNER' | 'PLATFORM_MANAGER' | 'PLATFORM_SUPPORT')}>
                <option value="SUPER_OWNER">مالك منصة رئيسي</option>
                <option value="PLATFORM_MANAGER">مدير اشتراكات</option>
                <option value="PLATFORM_SUPPORT">دعم فني</option>
              </select>
            </div>
            <button type="submit" className="btn-ref-teal" disabled={creatingAdmin}>
              <UserPlus size={15} /> إضافة مالك منصة
            </button>
          </form>

          <div className="ref-card">
            <div className="table-wrap" style={{ marginTop: 0 }}>
              <table className="navy-table">
                <thead>
                  <tr><th>الاسم</th><th>البريد الإلكتروني</th><th>الدور</th><th>الحالة</th><th>إجراءات</th></tr>
                </thead>
                <tbody>
                  {admins.map((a) => (
                    <tr key={a.id}>
                      <td><strong>{a.full_name}</strong></td>
                      <td dir="ltr">{a.email}</td>
                      <td>
                        <span className="pill-badge pill-gold">
                          {ADMIN_ROLE_LABELS[a.platform_role || 'SUPER_OWNER'] || 'مالك منصة رئيسي'}
                        </span>
                      </td>
                      <td><span className={`pill-badge ${a.is_active ? 'pill-green' : 'pill-red'}`}>{a.is_active ? 'نشط' : 'معطّل'}</span></td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn-ref-outline"
                            style={{ padding: '4px 8px', fontSize: 12 }}
                            onClick={() => {
                              setEditAdmin(a);
                              setEaName(a.full_name);
                              setEaRole(a.platform_role || 'SUPER_OWNER');
                              setEaActive(a.is_active);
                              setEaPass('');
                            }}
                            title="تعديل"
                            data-testid={`edit-admin-btn-${a.email}`}
                          >
                            <Edit3 size={13} /> تعديل
                          </button>
                          <button type="button" className="btn-ref-outline" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => void toggleAdminActive(a)}>
                            {a.is_active ? 'تعطيل' : 'تفعيل'}
                          </button>
                          <button type="button" className="btn-ref-outline" style={{ padding: '4px 8px', fontSize: 12, color: '#dc2626' }} onClick={() => void deleteAdmin(a)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {editAdmin && (
            <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="edit-platform-admin-modal">
              <div className="modal-card" style={{ maxWidth: 460 }}>
                <div className="modal-header">
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>تعديل حساب مالك المنصة</h3>
                  <button type="button" className="icon-btn" onClick={() => setEditAdmin(null)}><X size={18} /></button>
                </div>
                <form onSubmit={handleSaveEditAdmin} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">الاسم الكامل *</label>
                    <input className="input" value={eaName} onChange={(e) => setEaName(e.target.value)} required />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">الدور *</label>
                    <select className="select" value={eaRole} onChange={(e) => setEaRole(e.target.value as 'SUPER_OWNER' | 'PLATFORM_MANAGER' | 'PLATFORM_SUPPORT')}>
                      <option value="SUPER_OWNER">مالك منصة رئيسي</option>
                      <option value="PLATFORM_MANAGER">مدير اشتراكات</option>
                      <option value="PLATFORM_SUPPORT">دعم فني</option>
                    </select>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">كلمة مرور جديدة (اختياري)</label>
                    <div style={{ position: 'relative' }}>
                      <input
                        type={eaShowPass ? 'text' : 'password'}
                        className="input"
                        dir="ltr"
                        style={{ paddingInlineEnd: 36 }}
                        value={eaPass}
                        onChange={(e) => setEaPass(e.target.value)}
                        placeholder="اتركه فارغاً للإبقاء على الحالية"
                      />
                      <button
                        type="button"
                        onClick={() => setEaShowPass((v) => !v)}
                        style={{ position: 'absolute', insetInlineEnd: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
                      >
                        {eaShowPass ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                  {eaPass.trim() !== '' && (
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('platform.password.confirmLabel')} *</label>
                      <input
                        type={eaShowPass ? 'text' : 'password'}
                        className="input"
                        dir="ltr"
                        value={eaConfirmPass}
                        onChange={(e) => setEaConfirmPass(e.target.value)}
                        required
                      />
                      {eaConfirmPass && eaPass !== eaConfirmPass && (
                        <div style={{ fontSize: 11, color: '#dc2626', fontWeight: 700, marginTop: 3 }}>
                          {t('platform.password.mismatch')}
                        </div>
                      )}
                    </div>
                  )}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700 }}>
                    <input type="checkbox" checked={eaActive} onChange={(e) => setEaActive(e.target.checked)} />
                    <span>الحساب نشط</span>
                  </label>
                  <div className="modal-footer" style={{ paddingInline: 0, paddingBottom: 0 }}>
                    <button type="button" className="btn-ref-outline" onClick={() => setEditAdmin(null)}>{t('platform.common.cancel')}</button>
                    <button type="submit" className="btn-ref-teal" disabled={savingAdmin}>{t('platform.common.save')}</button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// =========================================================================
// Section 8: Platform Reports (Date Filter + Chart + Excel & PDF Export)
// =========================================================================
export const PlatformReportsSection: React.FC = () => {
  const { t } = useI18n();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    const res = await apiRequest(`/api/v1/platform/reports/?${params.toString()}`);
    setData(res);
  }, [dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  const rowsByMonth = data?.revenue_by_month || [];
  const rowsByPlan = data?.revenue_by_plan || [];
  const maxRev = Math.max(
    1,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...rowsByMonth.map((r: any) => Number(r.revenue_iqd || 0))
  );

  const handleExportExcel = () => {
    if (!data) return;
    exportTableToExcel(
      'ledar-platform-revenue-report',
      ['الشهر', 'عدد التفعيلات', 'شركات جديدة', 'الإيرادات المحصّلة (د.ع)'],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rowsByMonth.map((r: any) => [r.month, r.activations, r.new_companies, r.revenue_iqd])
    );
  };

  const handleExportPdf = () => {
    if (!data) return;
    printTableReport(
      t('platform.reports.title'),
      'LEDAR | ليدار',
      ['الشهر', 'عدد التفعيلات', 'شركات جديدة', 'الإيرادات المحصّلة (د.ع)'],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rowsByMonth.map((r: any) => [
        r.month,
        r.activations,
        r.new_companies,
        `${formatDecimalString(r.revenue_iqd, true)} ${currencySymbol('IQD')}`,
      ]),
      'rtl',
      {
        subtitle: dateFrom || dateTo ? `${dateFrom || '—'} → ${dateTo || '—'}` : 'كل الفترات',
      }
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-testid="platform-reports-section">
      <div className="ref-card ref-card-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>{t('platform.reports.title')}</h2>
          <p className="card-subtitle" style={{ marginTop: 4 }}>{t('platform.reports.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ marginBottom: 0, width: 150 }}>
            <label className="field-label">{t('platform.reports.fromDate')}</label>
            <DateField value={dateFrom} onChange={setDateFrom} />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 150 }}>
            <label className="field-label">{t('platform.reports.toDate')}</label>
            <DateField value={dateTo} onChange={setDateTo} />
          </div>
          <button type="button" className="btn-ref-teal" onClick={handleExportExcel}>
            <Download size={15} /> {t('platform.reports.exportExcel')}
          </button>
          <button type="button" className="btn-ref-outline" onClick={handleExportPdf}>
            <Printer size={15} /> {t('platform.reports.exportPdf')}
          </button>
        </div>
      </div>

      {data?.totals && (
        <div className="platform-kpi-grid-6" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div className="platform-kpi-card" style={{ borderTopColor: '#059669' }}>
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#059669' }}><BarChart3 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('platform.dash.yearlyRevenue')}</span>
              <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 16 }}>
                {formatDecimalString(data.totals.total_revenue_iqd, true)} {currencySymbol('IQD')}
              </span>
            </div>
          </div>
          <div className="platform-kpi-card" style={{ borderTopColor: '#0d9488' }}>
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0d9488' }}><BarChart3 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('platform.dash.monthlyRevenue')}</span>
              <span className="sales-pro-kpi-value" dir="ltr" style={{ fontSize: 16 }}>
                {formatDecimalString(data.totals.monthly_collected_iqd, true)} {currencySymbol('IQD')}
              </span>
            </div>
          </div>
          <div className="platform-kpi-card" style={{ borderTopColor: '#0b2142' }}>
            <span className="sales-pro-kpi-icon" style={{ backgroundColor: '#0b2142' }}><CheckCircle2 size={18} /></span>
            <div className="sales-pro-kpi-meta">
              <span className="sales-pro-kpi-label">{t('platform.dash.totalCompanies')}</span>
              <span className="sales-pro-kpi-value">{data.totals.total_companies}</span>
              {(data.totals.complimentary_active_count ?? 0) > 0 && (
                <span style={{ fontSize: 11, color: '#64748b', fontWeight: 700 }} data-testid="reports-complimentary-note">
                  {t('platform.dash.complimentaryNote', {
                    paid: data.totals.paid_active_count ?? 0,
                    free: data.totals.complimentary_active_count ?? 0,
                  })}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Visual Revenue Bar Chart */}
      {rowsByMonth.length > 0 && (
        <div className="ref-card ref-card-pad">
          <h3 className="card-title" style={{ margin: '0 0 14px' }}>{t('platform.dash.revenueChartTitle')}</h3>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, height: 180, paddingTop: 20, overflowX: 'auto' }}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {rowsByMonth.map((r: any) => {
              const val = Number(r.revenue_iqd || 0);
              const pct = Math.max(8, Math.round((val / maxRev) * 100));
              return (
                <div key={r.month} style={{ flex: '1 1 80px', maxWidth: 120, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, height: '100%', justifyContent: 'flex-end' }}>
                  <span dir="ltr" style={{ fontSize: 11, fontWeight: 800, color: '#0b2142' }}>
                    {formatDecimalString(r.revenue_iqd, true)}
                  </span>
                  <div
                    style={{
                      width: '100%',
                      maxWidth: 48,
                      height: `${pct}%`,
                      borderRadius: '8px 8px 0 0',
                      background: 'linear-gradient(180deg, #0d9488 0%, #0b2142 100%)',
                    }}
                  />
                  <span dir="ltr" style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{r.month}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div className="ref-card">
          <div className="ref-card-pad" style={{ borderBottom: '1px solid var(--ledar-border)' }}>
            <h3 className="card-title" style={{ margin: 0 }}>{t('platform.reports.byMonth')}</h3>
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr><th>الشهر</th><th>التفعيلات</th><th>شركات جديدة</th><th>الإيرادات</th></tr>
              </thead>
              <tbody>
                {rowsByMonth.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>لا توجد بيانات.</td></tr>
                ) : (
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  rowsByMonth.map((r: any) => (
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
            <h3 className="card-title" style={{ margin: 0 }}>{t('platform.reports.byPlan')}</h3>
          </div>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="navy-table">
              <thead>
                <tr><th>الباقة</th><th>العمليات</th><th>الإيرادات</th></tr>
              </thead>
              <tbody>
                {rowsByPlan.length === 0 ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>لا توجد بيانات.</td></tr>
                ) : (
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  rowsByPlan.map((r: any) => (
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
