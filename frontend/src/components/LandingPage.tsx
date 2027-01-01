import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Box,
  Check,
  FileText,
  Menu,
  Scale,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import type { SessionPayload } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import {
  FloatingLandingWidgets,
  LandingLegalPages,
  SocialIconsBar,
  type LegalPageSlug,
  type PublicLandingConfig,
} from './LandingLegalPages';
import { LanguageSwitcher } from './LanguageSwitcher';

interface LandingPageProps {
  onOpenLogin: () => void;
}

const FEATURE_CARDS = [
  { key: 'f1', icon: <FileText size={20} />, bg: '#e6f7f2', color: '#0f9d8a' },
  { key: 'f2', icon: <Box size={20} />, bg: '#e8eef7', color: '#0b264a' },
  { key: 'f3', icon: <Scale size={20} />, bg: '#fbf3df', color: '#c4902b' },
  { key: 'f4', icon: <BarChart3 size={20} />, bg: '#e8eef7', color: '#0b264a' },
  { key: 'f5', icon: <Users size={20} />, bg: '#e6f7f2', color: '#0f9d8a' },
  { key: 'f6', icon: <Sparkles size={20} />, bg: '#fbf3df', color: '#c4902b' },
] as const;

const CHART_BARS = [
  { pct: 76, color: '#0f9d8a' },
  { pct: 64, color: '#0b264a' },
  { pct: 50, color: '#0f9d8a' },
  { pct: 86, color: '#d4a23e' },
  { pct: 44, color: '#0b264a' },
  { pct: 58, color: '#0f9d8a' },
  { pct: 38, color: '#0f9d8a' },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenLogin }) => {
  const { t, dir, language } = useI18n();
  const { refreshSession } = useAuth();

  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [selectedPlanCode, setSelectedPlanCode] = useState<'BASIC' | 'PRO' | 'ENTERPRISE'>('PRO');
  const [activeLegalPage, setActiveLegalPage] = useState<LegalPageSlug | null>(() => {
    if (typeof window === 'undefined') return null;
    const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
    if (h === 'privacy' || h === 'terms' || h === 'refund' || h === 'contact' || h === 'about') {
      return h as LegalPageSlug;
    }
    return null;
  });

  // Live DB config from Platform Console
  const [liveCfg, setLiveCfg] = useState<PublicLandingConfig | null>(null);

  // Trial registration form
  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [branchName, setBranchName] = useState('');
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);

  // Public Service Rating (?rate=<message_id>)
  const [rateMsgId, setRateMsgId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    return sp.get('rate');
  });
  const [rateStars, setRateStars] = useState(5);
  const [rateComment, setRateComment] = useState('');
  const [rateSending, setRateSending] = useState(false);
  const [rateDone, setRateDone] = useState(false);
  const [rateErr, setRateErr] = useState<string | null>(null);

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rateMsgId) return;
    setRateErr(null);
    setRateSending(true);
    try {
      await apiRequest(`/api/v1/tenants/public/contact/${rateMsgId}/rate/`, {
        method: 'POST',
        silentToast: true,
        body: { rating: rateStars, comment: rateComment.trim() },
      });
      setRateDone(true);
    } catch (err) {
      setRateErr(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setRateSending(false);
    }
  };

  const navigateLegal = (slug: LegalPageSlug | null) => {
    setActiveLegalPage(slug);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      if (slug) {
        window.history.replaceState(null, '', `#/${slug}`);
      } else if (window.location.hash.startsWith('#/')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    void apiRequest<PublicLandingConfig>('/api/v1/tenants/public/landing-config/')
      .then((res) => setLiveCfg(res))
      .catch(() => {});
  }, []);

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

  const openTrialWithPlan = (planCode: 'BASIC' | 'PRO' | 'ENTERPRISE' = 'PRO') => {
    setSelectedPlanCode(planCode);
    setTrialError(null);
    setMobileMenuOpen(false);
    setTrialOpen(true);
  };

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const formatNum = (raw: string | number) => Math.round(Number(raw || 0)).toLocaleString('en-US');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const livePlansByCode: Record<string, any> = {};
  if (Array.isArray(liveCfg?.plans)) {
    for (const lp of liveCfg.plans) livePlansByCode[lp.code] = lp;
  }

  const pickPlanPrice = (code: 'BASIC' | 'PRO' | 'ENTERPRISE', defM: number, defY: number) => {
    const lp = livePlansByCode[code];
    const m = lp ? Number(lp.price_iqd || defM) : defM;
    const y = lp ? Number(lp.yearly_price_iqd || defY) : defY;
    return {
      monthly: formatNum(m),
      yearly: formatNum(y),
      yearlyOrig: formatNum(m * 12),
    };
  };

  const pricingPlans = [
    {
      code: 'BASIC' as const,
      name: t('landing.pricing.basicName'),
      sub: t('landing.pricing.basicSub'),
      featured: false,
      prices: pickPlanPrice('BASIC', 50000, 500000),
      bullets: [
        t('landing.pricing.basicL1'),
        t('landing.pricing.basicL2'),
        t('landing.pricing.basicL3'),
        t('landing.pricing.basicL4'),
      ],
    },
    {
      code: 'PRO' as const,
      name: t('landing.pricing.proName'),
      sub: t('landing.pricing.proSub'),
      featured: true,
      prices: pickPlanPrice('PRO', 150000, 1500000),
      bullets: [
        t('landing.pricing.proL1'),
        t('landing.pricing.proL2'),
        t('landing.pricing.proL3'),
        t('landing.pricing.proL4'),
        t('landing.pricing.proL5'),
      ],
    },
    {
      code: 'ENTERPRISE' as const,
      name: t('landing.pricing.entName'),
      sub: t('landing.pricing.entSub'),
      featured: false,
      prices: pickPlanPrice('ENTERPRISE', 400000, 4000000),
      bullets: [
        t('landing.pricing.entL1'),
        t('landing.pricing.entL2'),
        t('landing.pricing.entL3'),
        t('landing.pricing.entL4'),
      ],
    },
  ];

  const selectedPlanName =
    pricingPlans.find((p) => p.code === selectedPlanCode)?.name || t('landing.pricing.proName');

  // Live CMS overlay from Platform Console Settings (3 languages)
  const cmsLangBlock = (liveCfg?.landing_content?.[language] || {}) as Record<string, string>;
  const cms = (field: string, fallbackKey: string): string => {
    const v = cmsLangBlock[field];
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : t(fallbackKey);
  };

  // Compute exact dynamic yearly discount % from live plans
  const proLive = livePlansByCode.PRO;
  const proM = proLive ? Number(proLive.price_iqd || 150000) : 150000;
  const proY = proLive ? Number(proLive.yearly_price_iqd || 1500000) : 1500000;
  const computedYearlySavePct = proM > 0 && proY < proM * 12 ? Math.round((1 - proY / (proM * 12)) * 100) : 0;

  const handleTrialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrialError(null);
    if (!acceptedLegal) {
      setTrialError(t('landing.trial.mustAcceptLegal'));
      return;
    }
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
          preferred_plan: selectedPlanCode,
        },
      });
      await refreshSession();
    } catch (err) {
      setTrialError(err instanceof ApiError ? err.message : t('landing.trial.errorFallback'));
    } finally {
      setSubmitting(false);
    }
  };

  if (activeLegalPage) {
    return (
      <LandingLegalPages
        page={activeLegalPage}
        liveCfg={liveCfg}
        onNavigate={navigateLegal}
        onStartTrial={() => {
          navigateLegal(null);
          openTrialWithPlan('PRO');
        }}
      />
    );
  }

  return (
    <div className="lp-root" dir={dir} lang={language} data-testid="public-landing-page">
      {/* 1. CLEAN WHITE STICKY TOP NAVBAR */}
      <header className="lp-navbar">
        <div className="lp-container lp-navbar-inner">
          <div className="lp-nav-brand">
            <BrandLogo variant="light" />
          </div>

          <nav className="lp-nav-links" aria-label={t('landing.nav.aria')}>
            <a href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>
              {t('landing.nav.features')}
            </a>
            <a href="#how-it-works" onClick={(e) => { e.preventDefault(); scrollToSection('how-it-works'); }}>
              {t('landing.nav.howItWorks')}
            </a>
            <a href="#pricing" onClick={(e) => { e.preventDefault(); scrollToSection('pricing'); }}>
              {t('landing.nav.pricing')}
            </a>
            <a href="#faq" onClick={(e) => { e.preventDefault(); scrollToSection('faq'); }}>
              {t('landing.nav.faq')}
            </a>
          </nav>

          <div className="lp-nav-actions">
            <LanguageSwitcher compact />
            <button
              type="button"
              className="lp-btn-soft"
              onClick={onOpenLogin}
              data-testid="landing-login-btn"
            >
              {t('landing.nav.login')}
            </button>
            <button
              type="button"
              className="lp-btn-teal"
              onClick={() => openTrialWithPlan('PRO')}
              data-testid="landing-start-trial-btn"
            >
              {t('landing.nav.startTrial')}
            </button>
          </div>

          {/* Mobile Controls */}
          <div className="lp-mobile-controls">
            <LanguageSwitcher compact mobileShort />
            <button
              type="button"
              className="lp-mobile-burger"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={t('landing.nav.aria')}
              data-testid="landing-mobile-menu-btn"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Menu */}
        {mobileMenuOpen && (
          <div className="lp-mobile-drawer">
            <a href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>
              {t('landing.nav.features')}
            </a>
            <a href="#how-it-works" onClick={(e) => { e.preventDefault(); scrollToSection('how-it-works'); }}>
              {t('landing.nav.howItWorks')}
            </a>
            <a href="#pricing" onClick={(e) => { e.preventDefault(); scrollToSection('pricing'); }}>
              {t('landing.nav.pricing')}
            </a>
            <a href="#faq" onClick={(e) => { e.preventDefault(); scrollToSection('faq'); }}>
              {t('landing.nav.faq')}
            </a>
            <div className="lp-mobile-drawer-actions">
              <button type="button" className="lp-btn-soft" style={{ width: '100%' }} onClick={onOpenLogin}>
                {t('landing.nav.login')}
              </button>
              <button type="button" className="lp-btn-teal" style={{ width: '100%' }} onClick={() => openTrialWithPlan('PRO')}>
                {t('landing.nav.startTrial')}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* 2. DEEP NAVY HERO SECTION + FLOATING LEDAR DASHBOARD PREVIEW */}
      <section className="lp-hero">
        <div className="lp-container lp-hero-grid">
          {/* Hero Copy Column */}
          <div className="lp-hero-copy">
            <div className="lp-hero-pill" data-testid="landing-hero-eyebrow">
              <span className="lp-hero-pill-dot" />
              <span>{cms('eyebrow', 'landing.hero.eyebrow')}</span>
            </div>

            <h1 className="lp-hero-h1" data-testid="landing-hero-title">
              {cms('title_line1', 'landing.hero.titleLine1')}{' '}
              <span className="lp-text-gold">{cms('title_gold', 'landing.hero.titleGold')}</span>
              <br />
              {cms('title_line2', 'landing.hero.titleLine2')}{' '}
              <span className="lp-text-teal">{cms('title_teal', 'landing.hero.titleTeal')}</span>
            </h1>

            <p className="lp-hero-desc" data-testid="landing-hero-subtitle">{cms('subtitle', 'landing.hero.subtitle')}</p>

            <div className="lp-hero-btns">
              <button
                type="button"
                className="lp-btn-teal lp-btn-lg"
                onClick={() => openTrialWithPlan('PRO')}
                data-testid="landing-hero-trial-btn"
              >
                {cms('cta_primary', 'landing.hero.startTrial')}
              </button>
              <button
                type="button"
                className="lp-btn-ghost lp-btn-lg"
                onClick={() => scrollToSection('pricing')}
                data-testid="landing-hero-pricing-btn"
              >
                {cms('cta_secondary', 'landing.hero.seePricing')}
              </button>
            </div>

            <div className="lp-hero-checks">
              <span><Check size={15} className="lp-check-teal" /> {t('landing.hero.trust1')}</span>
              <span><Check size={15} className="lp-check-teal" /> {t('landing.hero.trust2')}</span>
              <span><Check size={15} className="lp-check-teal" /> {t('landing.hero.trust3')}</span>
            </div>
          </div>

          {/* Hero Dashboard Mockup Card */}
          <div className="lp-hero-mock" aria-hidden="true">
            <div className="lp-mock-topbar">
              <div className="lp-mock-dots">
                <span className="dot-red" />
                <span className="dot-amber" />
                <span className="dot-green" />
              </div>
              <span className="lp-mock-title">{t('landing.hero.mockTitle')}</span>
              <span className="lp-mock-live">{t('landing.hero.mockLive')}</span>
            </div>

            <div className="lp-mock-body">
              <div className="lp-mock-sidebar">
                <div className="lp-mock-nav active">{t('landing.hero.mockMenuHome')}</div>
                <div className="lp-mock-nav">{t('landing.hero.mockMenuSales')}</div>
                <div className="lp-mock-nav">{t('landing.hero.mockMenuPurchases')}</div>
                <div className="lp-mock-nav">{t('landing.hero.mockMenuInventory')}</div>
                <div className="lp-mock-nav">{t('landing.hero.mockMenuAccounts')}</div>
                <div className="lp-mock-nav">{t('landing.hero.mockMenuReports')}</div>
              </div>

              <div className="lp-mock-main">
                <div className="lp-mock-kpis">
                  <div className="lp-mock-kpi">
                    <span className="lp-mock-kpi-lbl">{t('landing.hero.mockKpiInv')}</span>
                    <strong dir="ltr">24,600,000</strong>
                    <span className="lp-mock-kpi-unit">{t('landing.hero.mockCurrency')}</span>
                  </div>
                  <div className="lp-mock-kpi">
                    <span className="lp-mock-kpi-lbl">{t('landing.hero.mockKpiAr')}</span>
                    <strong dir="ltr">552,000</strong>
                    <span className="lp-mock-kpi-unit">{t('landing.hero.mockCurrency')}</span>
                  </div>
                  <div className="lp-mock-kpi">
                    <span className="lp-mock-kpi-lbl">{t('landing.hero.mockKpiToday')}</span>
                    <strong dir="ltr">1,850,000</strong>
                    <span className="lp-mock-kpi-growth">{t('landing.hero.mockCurrency')} {t('landing.hero.mockKpiGrowth')}</span>
                  </div>
                </div>

                <div className="lp-mock-chart-box">
                  <div className="lp-mock-chart-title">{t('landing.hero.mockChartTitle')}</div>
                  <div className="lp-mock-bars">
                    {CHART_BARS.map((b, i) => (
                      <div key={i} className="lp-mock-bar-col">
                        <div
                          className="lp-mock-bar"
                          style={{ height: `${b.pct}%`, backgroundColor: b.color }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. WHITE CAPABILITIES STRIP */}
      <section className="lp-strip">
        <div className="lp-container lp-strip-inner">
          <span>{t('landing.strip.currencies')}</span>
          <span>{t('landing.strip.languages')}</span>
          <span>{t('landing.strip.devices')}</span>
          <span>{t('landing.strip.backups')}</span>
        </div>
      </section>

      {/* 4. FEATURES SECTION (6 CARDS IN 3x2 GRID) */}
      <section id="features" className="lp-section">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-eyebrow">{t('landing.features.tag')}</span>
            <h2 className="lp-sec-title">{t('landing.features.title')}</h2>
            <p className="lp-sec-sub">{t('landing.features.subtitle')}</p>
          </div>

          <div className="lp-features-grid">
            {FEATURE_CARDS.map((f) => (
              <div key={f.key} className="lp-feature-card">
                <div className="lp-feature-icon" style={{ backgroundColor: f.bg, color: f.color }}>
                  {f.icon}
                </div>
                <h3>{t(`landing.features.${f.key}Title`)}</h3>
                <p>{t(`landing.features.${f.key}Desc`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. HOW IT WORKS (3 NAVY CARDS) */}
      <section id="how-it-works" className="lp-section lp-section-tight">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-eyebrow">{t('landing.steps.tag')}</span>
            <h2 className="lp-sec-title">{t('landing.steps.title')}</h2>
          </div>

          <div className="lp-steps-grid">
            {[
              { num: '01', tk: 's1Title', dk: 's1Desc' },
              { num: '02', tk: 's2Title', dk: 's2Desc' },
              { num: '03', tk: 's3Title', dk: 's3Desc' },
            ].map((s) => (
              <div key={s.num} className="lp-step-card">
                <div className="lp-step-num" dir="ltr">{s.num}</div>
                <h3>{t(`landing.steps.${s.tk}`)}</h3>
                <p>{t(`landing.steps.${s.dk}`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. PRICING SECTION (50,000 / 150,000 / 400,000 IQD) */}
      <section id="pricing" className="lp-section">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-eyebrow">{t('landing.pricing.tag')}</span>
            <h2 className="lp-sec-title">{t('landing.pricing.title')}</h2>
            <p className="lp-sec-sub">{t('landing.pricing.subtitle')}</p>

            <div className="lp-billing-switch" role="group">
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
                {computedYearlySavePct > 0 && (
                  <span className="lp-save-badge">
                    {t('landing.pricing.saveDynamic', { pct: computedYearlySavePct })}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="lp-pricing-grid">
            {pricingPlans.map((plan) => (
              <div
                key={plan.code}
                className={`lp-plan-card ${plan.featured ? 'is-featured' : ''}`}
                data-testid={`landing-plan-${plan.code}`}
              >
                {plan.featured && (
                  <div className="lp-plan-popular-badge">{t('landing.pricing.mostPopular')}</div>
                )}

                <h3 className="lp-plan-name">{plan.name}</h3>
                <p className="lp-plan-sub">{plan.sub}</p>

                <div className="lp-plan-price-row">
                  {billingCycle === 'YEARLY' && (
                    <span className="lp-plan-orig" dir="ltr">{plan.prices.yearlyOrig}</span>
                  )}
                  <strong className="lp-plan-amount" dir="ltr">
                    {billingCycle === 'YEARLY' ? plan.prices.yearly : plan.prices.monthly}
                  </strong>
                  <span className="lp-plan-unit">
                    {billingCycle === 'YEARLY' ? t('landing.pricing.perYear') : t('landing.pricing.perMonth')}
                  </span>
                </div>

                <ul className="lp-plan-bullets">
                  {plan.bullets.map((b) => (
                    <li key={b}>
                      <Check size={16} className="lp-check-teal" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  className={plan.featured ? 'lp-btn-teal lp-btn-full' : 'lp-btn-soft lp-btn-full'}
                  onClick={() => openTrialWithPlan(plan.code)}
                  data-testid={`landing-plan-cta-${plan.code}`}
                >
                  {t('landing.pricing.cta')}
                </button>
              </div>
            ))}
          </div>

          <p className="lp-pricing-footnote">{t('landing.pricing.footnote')}</p>
        </div>
      </section>

      {/* 7. FAQ SECTION (2x2 GRID OF 4 WHITE CARDS) */}
      <section id="faq" className="lp-section lp-section-tight">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-eyebrow">{t('landing.faq.tag')}</span>
            <h2 className="lp-sec-title">{t('landing.faq.title')}</h2>
          </div>

          <div className="lp-faq-grid">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="lp-faq-card">
                <h3>{cms(`faq${n}_q`, `landing.faq.q${n}`)}</h3>
                <p>{cms(`faq${n}_a`, `landing.faq.a${n}`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 8. BOTTOM GRADIENT CTA BANNER */}
      <section className="lp-section lp-cta-section">
        <div className="lp-container">
          <div className="lp-cta-banner">
            <h2>{t('landing.ctaBanner.title')}</h2>
            <p>{t('landing.ctaBanner.subtitle')}</p>
            <button
              type="button"
              className="lp-btn-white"
              onClick={() => openTrialWithPlan('PRO')}
              data-testid="landing-bottom-trial-btn"
            >
              {t('landing.ctaBanner.button')}
            </button>
          </div>
        </div>
      </section>

      {/* 9. DARK NAVY FOOTER */}
      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-brand">
            <div className="lp-footer-logo-box">
              <BrandLogo variant="light" />
            </div>
            <div>
              <div className="lp-footer-title">{t('landing.footer.brandTitle')}</div>
              <div className="lp-footer-sub">{t('landing.footer.brandSub')}</div>
            </div>
          </div>

          <div className="lp-footer-links" style={{ flexWrap: 'wrap', gap: '10px 18px' }} data-testid="landing-footer-links">
            <button type="button" className="lp-footer-login-link" onClick={() => navigateLegal('about')} data-testid="footer-link-about">
              {t('landing.legal.nav_about')}
            </button>
            <button type="button" className="lp-footer-login-link" onClick={() => navigateLegal('contact')} data-testid="footer-link-contact">
              {t('landing.legal.nav_contact')}
            </button>
            <button type="button" className="lp-footer-login-link" onClick={() => navigateLegal('privacy')} data-testid="footer-link-privacy">
              {t('landing.legal.nav_privacy')}
            </button>
            <button type="button" className="lp-footer-login-link" onClick={() => navigateLegal('terms')} data-testid="footer-link-terms">
              {t('landing.legal.nav_terms')}
            </button>
            <button type="button" className="lp-footer-login-link" onClick={() => navigateLegal('refund')} data-testid="footer-link-refund">
              {t('landing.legal.nav_refund')}
            </button>
          </div>
        </div>

        <div className="lp-container" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
            {liveCfg?.contact_email || 'sales@ledar.iq'} • <span dir="ltr">{liveCfg?.contact_phone || '+964 770 000 0000'}</span>
          </div>
          <SocialIconsBar
            socialLinks={liveCfg?.social_links}
            whatsappNumber={liveCfg?.whatsapp_number}
            theme="dark"
            testId="landing-footer-socials"
            onFallbackContact={() => navigateLegal('contact')}
          />
        </div>
      </footer>

      <FloatingLandingWidgets
        backToTopLabel={t('landing.legal.backToTop')}
      />

      {/* Public Service Rating Modal (?rate=<message_id>) */}
      {rateMsgId &&
        createPortal(
          <div
            className="modal-overlay trial-modal-overlay"
            role="dialog"
            aria-modal="true"
            dir={dir}
            lang={language}
            data-testid="public-service-rating-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) setRateMsgId(null);
            }}
          >
            <div className="trial-modal-card" style={{ maxWidth: 460 }}>
              <div className="trial-modal-head">
                <div>
                  <h3 style={{ margin: 0 }}>{t('landing.legal.rateTitle')}</h3>
                  <p style={{ margin: '4px 0 0' }}>{t('landing.legal.rateSubtitle')}</p>
                </div>
                <button type="button" className="trial-modal-close" onClick={() => setRateMsgId(null)}>
                  <X size={18} />
                </button>
              </div>
              <div className="trial-modal-body" style={{ padding: 20 }}>
                {rateDone ? (
                  <div style={{ textAlign: 'center', padding: '16px 8px', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
                    <div style={{ fontSize: 36, color: '#c99a3b' }}>{'★'.repeat(rateStars)}</div>
                    <strong style={{ fontSize: 16, color: '#0b2142' }}>{t('landing.legal.rateThanksTitle')}</strong>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#475569' }}>{t('landing.legal.rateThanksDesc')}</p>
                    <button type="button" className="lp-btn-teal" onClick={() => setRateMsgId(null)}>
                      {t('landing.legal.backHome')}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitRating} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {rateErr && <div className="alert alert-error" style={{ margin: 0 }}>{rateErr}</div>}
                    <div style={{ display: 'flex', justifyContent: 'center', gap: 10, fontSize: 34 }}>
                      {[1, 2, 3, 4, 5].map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setRateStars(st)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: st <= rateStars ? '#c99a3b' : '#cbd5e1',
                            fontSize: 36,
                            padding: 2,
                          }}
                          aria-label={`${st} / 5`}
                        >
                          ★
                        </button>
                      ))}
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.legal.rateCommentLabel')}</label>
                      <textarea
                        className="input"
                        rows={3}
                        value={rateComment}
                        onChange={(e) => setRateComment(e.target.value)}
                        placeholder={t('landing.legal.rateCommentPlaceholder')}
                      />
                    </div>
                    <button type="submit" className="lp-btn-teal" style={{ width: '100%', justifyContent: 'center' }} disabled={rateSending}>
                      {rateSending ? t('landing.trial.submitting') : t('landing.legal.rateSubmitBtn')}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 14-DAY TRIAL SIGNUP MODAL (Centered via Portal, never clipped) */}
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

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: 10,
                      background: '#f0fdfa',
                      border: '1px solid #99f6e4',
                      fontSize: 12.5,
                      color: '#0f766e',
                      fontWeight: 700,
                    }}
                    data-testid="trial-selected-plan-banner"
                  >
                    <span>{t('landing.trial.selectedPlanBadge')}</span>
                    <span className="pill-badge pill-gold" style={{ fontWeight: 800 }}>
                      {selectedPlanName}
                    </span>
                  </div>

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

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 9,
                      fontSize: 12.5,
                      color: '#334155',
                      lineHeight: 1.6,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={acceptedLegal}
                      onChange={(e) => setAcceptedLegal(e.target.checked)}
                      required
                      style={{ marginTop: 3 }}
                      data-testid="trial-legal-checkbox"
                    />
                    <span>
                      {t('landing.trial.agreePrefix')}{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setTrialOpen(false);
                          navigateLegal('privacy');
                        }}
                        style={{ background: 'none', border: 'none', padding: 0, color: '#0f9d8a', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
                      >
                        {t('landing.legal.nav_privacy')}
                      </button>{' '}
                      {t('landing.trial.agreeAnd')}{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setTrialOpen(false);
                          navigateLegal('terms');
                        }}
                        style={{ background: 'none', border: 'none', padding: 0, color: '#0f9d8a', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
                      >
                        {t('landing.legal.nav_terms')}
                      </button>
                    </span>
                  </label>

                  <div className="trial-modal-guarantee">
                    <ShieldCheck size={15} color="#0f9d8a" />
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
