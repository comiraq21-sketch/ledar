import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Crown,
  Globe,
  Landmark,
  LogIn,
  Mail,
  MessageCircle,
  Package,
  Phone,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import type { SessionPayload } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

interface LandingPageProps {
  onOpenLogin: () => void;
}

const FEATURE_ITEMS = [
  { key: 'f1', icon: <BookOpen size={22} />, color: '#0b2142' },
  { key: 'f2', icon: <Receipt size={22} />, color: '#0d9488' },
  { key: 'f3', icon: <Package size={22} />, color: '#2563eb' },
  { key: 'f4', icon: <Landmark size={22} />, color: '#c99a3b' },
  { key: 'f5', icon: <BarChart3 size={22} />, color: '#7c3aed' },
  { key: 'f6', icon: <Sparkles size={22} />, color: '#059669' },
  { key: 'f7', icon: <Globe size={22} />, color: '#0891b2' },
  { key: 'f8', icon: <Building2 size={22} />, color: '#d97706' },
  { key: 'f9', icon: <Smartphone size={22} />, color: '#be185d' },
] as const;

const FAQ_INDICES = [1, 2, 3, 4, 5] as const;

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenLogin }) => {
  const { t, dir, language } = useI18n();
  const { refreshSession } = useAuth();

  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [trialOpen, setTrialOpen] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [liveCfg, setLiveCfg] = useState<any>(null);

  useEffect(() => {
    void apiRequest('/api/v1/tenants/public/landing-config/')
      .then((res) => setLiveCfg(res))
      .catch(() => {});
  }, []);

  const cms = (liveCfg?.landing_content && liveCfg.landing_content[language]) || {};
  const livePhone = liveCfg?.contact_phone || '+964 770 000 0000';
  const liveEmail = liveCfg?.contact_email || 'sales@ledar.iq';

  // Trial registration form
  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [branchName, setBranchName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);

  useEffect(() => {
    if (!trialOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrialOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [trialOpen]);

  const formatPriceNum = (raw: string | number) => {
    const n = Math.round(Number(raw || 0));
    return n.toLocaleString('en-US');
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const livePlansByCode: Record<string, any> = {};
  if (Array.isArray(liveCfg?.plans)) {
    for (const lp of liveCfg.plans) livePlansByCode[lp.code] = lp;
  }

  const pickPlan = (
    code: 'BASIC' | 'PRO' | 'ENTERPRISE',
    fallback: {
      name: string;
      subtitle: string;
      monthlyNum: number;
      yearlyNum: number;
      highlighted: boolean;
      badge: string;
      limits: string[];
      excluded: string[];
    }
  ) => {
    const lp = livePlansByCode[code];
    const mNum = lp ? Number(lp.price_iqd || fallback.monthlyNum) : fallback.monthlyNum;
    const yNum = lp ? Number(lp.yearly_price_iqd || fallback.yearlyNum) : fallback.yearlyNum;
    const langFeats =
      lp && language === 'en'
        ? lp.features_en
        : lp && language === 'ckb'
        ? lp.features_ckb
        : lp?.features_ar;
    return {
      code,
      name: (lp && (language === 'en' ? lp.name_en : language === 'ckb' ? lp.name_ckb : lp.name_ar)) || fallback.name,
      subtitle:
        (lp && (language === 'en' ? lp.subtitle_en : language === 'ckb' ? lp.subtitle_ckb : lp.subtitle_ar)) ||
        fallback.subtitle,
      monthly: formatPriceNum(mNum),
      yearlyOriginal: formatPriceNum(mNum * 12),
      yearly: formatPriceNum(yNum),
      highlighted: fallback.highlighted,
      badge: fallback.badge,
      limits: Array.isArray(langFeats) && langFeats.length > 0 ? langFeats : fallback.limits,
      excluded: lp ? (lp.ai_included ? [] : fallback.excluded) : fallback.excluded,
    };
  };

  const plans = [
    pickPlan('BASIC', {
      name: t('landing.pricing.basicName'),
      subtitle: t('landing.pricing.basicSub'),
      monthlyNum: 50000,
      yearlyNum: 500000,
      highlighted: false,
      badge: '',
      limits: [
        t('landing.pricing.basicL1'),
        t('landing.pricing.basicL2'),
        t('landing.pricing.basicL3'),
        t('landing.pricing.basicL4'),
        t('landing.pricing.basicL5'),
      ],
      excluded: [t('landing.pricing.basicEx1')],
    }),
    pickPlan('PRO', {
      name: t('landing.pricing.proName'),
      subtitle: t('landing.pricing.proSub'),
      monthlyNum: 150000,
      yearlyNum: 1500000,
      highlighted: true,
      badge: t('landing.pricing.proBadge'),
      limits: [
        t('landing.pricing.proL1'),
        t('landing.pricing.proL2'),
        t('landing.pricing.proL3'),
        t('landing.pricing.proL4'),
        t('landing.pricing.proL5'),
      ],
      excluded: [],
    }),
    pickPlan('ENTERPRISE', {
      name: t('landing.pricing.entName'),
      subtitle: t('landing.pricing.entSub'),
      monthlyNum: 400000,
      yearlyNum: 4000000,
      highlighted: false,
      badge: '',
      limits: [
        t('landing.pricing.entL1'),
        t('landing.pricing.entL2'),
        t('landing.pricing.entL3'),
        t('landing.pricing.entL4'),
        t('landing.pricing.entL5'),
      ],
      excluded: [],
    }),
  ];

  const handleTrialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrialError(null);
    setSubmitting(true);
    try {
      await apiRequest<SessionPayload>('/api/v1/auth/register-trial/', {
        method: 'POST',
        body: {
          company_name: companyName.trim(),
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
          branch_name: branchName.trim() || t('landing.trial.defaultBranch'),
        },
      });
      await refreshSession();
    } catch (err) {
      setTrialError(err instanceof ApiError ? err.message : t('landing.trial.errorFallback'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="landing-page" dir={dir} lang={language} data-testid="public-landing-page">
      {/* Top Navbar */}
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <div className="landing-nav-brand">
            <BrandLogo variant="dark" />
          </div>

          <nav className="landing-nav-links" aria-label={t('landing.nav.aria')}>
            <a href="#features">{t('landing.nav.features')}</a>
            <a href="#pricing">{t('landing.nav.pricing')}</a>
            <a href="#faq">{t('landing.nav.faq')}</a>
            <a href="#contact">{t('landing.nav.contact')}</a>
          </nav>

          <div className="landing-nav-actions">
            <LanguageSwitcher />
            <button
              type="button"
              className="landing-btn-outline"
              onClick={onOpenLogin}
              data-testid="landing-login-btn"
            >
              <LogIn size={16} />
              <span>{t('landing.nav.login')}</span>
            </button>
            <button
              type="button"
              className="landing-btn-primary"
              onClick={() => setTrialOpen(true)}
              data-testid="landing-start-trial-btn"
            >
              <span>{t('landing.nav.trialShort')}</span>
              {dir === 'rtl' ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="landing-hero">
        <div className="landing-container landing-hero-grid">
          <div className="landing-hero-content">
            <div className="landing-eyebrow">
              <Crown size={15} />
              <span>{cms.eyebrow || t('landing.hero.eyebrow')}</span>
            </div>
            <h1 className="landing-hero-title">{cms.hero_title || t('landing.hero.title')}</h1>
            <p className="landing-hero-subtitle">{cms.hero_subtitle || t('landing.hero.subtitle')}</p>
            <div className="landing-hero-ctas">
              <button
                type="button"
                className="landing-btn-gold landing-btn-lg"
                onClick={() => setTrialOpen(true)}
                data-testid="landing-hero-trial-btn"
              >
                <Sparkles size={18} />
                <span>{t('landing.hero.startTrial')}</span>
              </button>
              <button
                type="button"
                className="landing-btn-glass landing-btn-lg"
                onClick={onOpenLogin}
                data-testid="landing-hero-login-btn"
              >
                <LogIn size={18} />
                <span>{t('landing.hero.login')}</span>
              </button>
            </div>
            <div className="landing-trust-strip">
              <span><ShieldCheck size={15} /> {t('landing.hero.trust1')}</span>
              <span><Check size={15} /> {t('landing.hero.trust2')}</span>
              <span><Check size={15} /> {t('landing.hero.trust3')}</span>
            </div>
          </div>

          <div className="landing-hero-card">
            <div className="landing-preview-header">
              <span className="landing-dot red" />
              <span className="landing-dot gold" />
              <span className="landing-dot green" />
              <span style={{ marginInlineStart: 'auto', fontSize: 12, color: '#94a3b8', fontWeight: 700 }}>
                LEDAR | ليدار ERP
              </span>
            </div>
            <div className="landing-preview-kpis">
              <div className="landing-preview-kpi">
                <span>{t('landing.hero.kpiSales')}</span>
                <strong dir="ltr">{t('landing.hero.kpiSalesVal')}</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>{t('landing.hero.kpiCash')}</span>
                <strong dir="ltr">{t('landing.hero.kpiCashVal')}</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>{t('landing.hero.kpiInv')}</span>
                <strong dir="ltr">{t('landing.hero.kpiInvVal')}</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>{t('landing.hero.kpiAi')}</span>
                <strong>{t('landing.hero.kpiAiVal')}</strong>
              </div>
            </div>
            <div className="landing-preview-badges">
              <span>{t('landing.hero.badgeLangs')}</span>
              <span>{t('landing.hero.badgeCurr')}</span>
              <span>{t('landing.hero.badgePrint')}</span>
              <span>{t('landing.hero.badgeDevices')}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="landing-section">
        <div className="landing-container">
          <div className="landing-section-head">
            <span className="landing-tag">{t('landing.features.tag')}</span>
            <h2>{t('landing.features.title')}</h2>
            <p>{t('landing.features.subtitle')}</p>
          </div>

          <div className="landing-features-grid">
            {FEATURE_ITEMS.map((f) => (
              <div key={f.key} className="landing-feature-card">
                <div className="landing-feature-icon" style={{ backgroundColor: f.color }}>
                  {f.icon}
                </div>
                <h3>{t(`landing.features.${f.key}Title`)}</h3>
                <p>{t(`landing.features.${f.key}Desc`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="landing-section landing-section-alt">
        <div className="landing-container">
          <div className="landing-section-head">
            <span className="landing-tag">{t('landing.pricing.tag')}</span>
            <h2>{t('landing.pricing.title')}</h2>
            <p>{t('landing.pricing.subtitle')}</p>

            <div className="landing-billing-toggle">
              <button
                type="button"
                className={billingCycle === 'MONTHLY' ? 'active' : ''}
                onClick={() => setBillingCycle('MONTHLY')}
              >
                {t('landing.pricing.monthly')}
              </button>
              <button
                type="button"
                className={billingCycle === 'YEARLY' ? 'active' : ''}
                onClick={() => setBillingCycle('YEARLY')}
              >
                {t('landing.pricing.yearly')}{' '}
                <span className="landing-save-pill">{t('landing.pricing.savePill')}</span>
              </button>
            </div>
          </div>

          <div className="landing-pricing-grid">
            {plans.map((plan) => (
              <div
                key={plan.code}
                className={`landing-plan-card ${plan.highlighted ? 'is-featured' : ''}`}
                data-testid={`landing-plan-${plan.code}`}
              >
                {plan.badge && <div className="landing-plan-badge">{plan.badge}</div>}
                <h3>{plan.name}</h3>
                <p className="landing-plan-sub">{plan.subtitle}</p>
                <div className="landing-plan-price" dir="ltr">
                  {billingCycle === 'YEARLY' && (
                    <span
                      style={{
                        textDecoration: 'line-through',
                        color: '#94a3b8',
                        fontSize: 15,
                        fontWeight: 700,
                      }}
                    >
                      {plan.yearlyOriginal}
                    </span>
                  )}
                  <strong>{billingCycle === 'YEARLY' ? plan.yearly : plan.monthly}</strong>
                  <span>{billingCycle === 'YEARLY' ? t('landing.pricing.perYear') : t('landing.pricing.perMonth')}</span>
                </div>
                <ul className="landing-plan-list">
                  {plan.limits.map((item) => (
                    <li key={item}>
                      <Check size={16} color="#059669" />
                      <span>{item}</span>
                    </li>
                  ))}
                  {plan.excluded.map((item) => (
                    <li key={item} className="is-excluded">
                      <X size={16} color="#94a3b8" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className={plan.highlighted ? 'landing-btn-primary landing-btn-block' : 'landing-btn-outline-dark landing-btn-block'}
                  onClick={() => setTrialOpen(true)}
                >
                  {t('landing.pricing.cta')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="landing-section">
        <div className="landing-container landing-faq-wrap">
          <div className="landing-section-head">
            <span className="landing-tag">{t('landing.faq.tag')}</span>
            <h2>{t('landing.faq.title')}</h2>
          </div>

          <div className="landing-faq-list">
            {FAQ_INDICES.map((n, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={n} className={`landing-faq-item ${isOpen ? 'is-open' : ''}`}>
                  <button
                    type="button"
                    className="landing-faq-q"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                  >
                    <span>{t(`landing.faq.q${n}`)}</span>
                    <ChevronDown size={18} className="landing-faq-chevron" />
                  </button>
                  {isOpen && <div className="landing-faq-a">{t(`landing.faq.a${n}`)}</div>}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Contact & Footer */}
      <section id="contact" className="landing-contact-section">
        <div className="landing-container landing-contact-card">
          <div>
            <h2>{cms.contact_title || t('landing.contact.title')}</h2>
            <p>{cms.contact_subtitle || t('landing.contact.subtitle')}</p>
          </div>
          <div className="landing-contact-items">
            <a href={`tel:${livePhone.replace(/\s+/g, '')}`} className="landing-contact-chip" dir="ltr">
              <Phone size={16} />
              <span>{livePhone}</span>
            </a>
            <a href={`mailto:${liveEmail}`} className="landing-contact-chip" dir="ltr">
              <Mail size={16} />
              <span>{liveEmail}</span>
            </a>
            <button
              type="button"
              className="landing-btn-gold"
              onClick={() => setTrialOpen(true)}
            >
              <MessageCircle size={16} />
              <span>{t('landing.contact.cta')}</span>
            </button>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <BrandLogo variant="dark" />
          <span>© {new Date().getFullYear()} {t('landing.contact.rights')}</span>
        </div>
      </footer>

      {/* 14-Day Trial Signup Modal (Centered via Portal, never clipped) */}
      {trialOpen &&
        createPortal(
          <div
            className="modal-overlay trial-modal-overlay"
            role="dialog"
            aria-modal="true"
            dir={dir}
            lang={language}
            data-testid="trial-register-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) setTrialOpen(false);
            }}
          >
            <div className="trial-modal-card">
              <div className="trial-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span className="trial-modal-icon">
                    <Sparkles size={20} />
                  </span>
                  <div>
                    <h3>{t('landing.trial.title')}</h3>
                    <p>{t('landing.trial.subtitle')}</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="trial-modal-close"
                  onClick={() => setTrialOpen(false)}
                  aria-label={t('landing.trial.close')}
                  data-testid="trial-modal-close-btn"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleTrialSubmit} className="trial-modal-form">
                <div className="trial-modal-body">
                  {trialError && <div className="alert alert-error" style={{ margin: 0 }}>{trialError}</div>}

                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('landing.trial.companyName')}</label>
                    <input
                      className="input"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={t('landing.trial.companyPlaceholder')}
                      required
                      autoFocus
                      data-testid="trial-company-name"
                    />
                  </div>

                  <div className="trial-form-grid-2">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.trial.fullName')}</label>
                      <input
                        className="input"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={t('landing.trial.fullNamePlaceholder')}
                        required
                        data-testid="trial-full-name"
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.trial.phone')}</label>
                      <input
                        className="input"
                        dir="ltr"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0770xxxxxxx"
                        data-testid="trial-phone"
                      />
                    </div>
                  </div>

                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">{t('landing.trial.email')}</label>
                    <input
                      type="email"
                      className="input"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@company.iq"
                      required
                      data-testid="trial-email"
                    />
                  </div>

                  <div className="trial-form-grid-2">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.trial.password')}</label>
                      <input
                        type="password"
                        className="input"
                        dir="ltr"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t('landing.trial.passwordPlaceholder')}
                        minLength={8}
                        required
                        data-testid="trial-password"
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.trial.branchName')}</label>
                      <input
                        className="input"
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        placeholder={t('landing.trial.defaultBranch')}
                      />
                    </div>
                  </div>

                  <div className="trial-modal-guarantee">
                    <ShieldCheck size={15} color="#0d9488" />
                    <span>{t('landing.trial.guarantee')}</span>
                  </div>
                </div>

                <div className="trial-modal-footer">
                  <button type="button" className="btn-ref-outline" onClick={() => setTrialOpen(false)}>
                    {t('landing.trial.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="btn-ref-teal"
                    disabled={submitting}
                    data-testid="trial-submit-btn"
                  >
                    <Sparkles size={15} />
                    <span>{submitting ? t('landing.trial.submitting') : t('landing.trial.submit')}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
