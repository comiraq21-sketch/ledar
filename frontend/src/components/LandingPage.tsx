import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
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

const FEATURES = [
  {
    icon: <BookOpen size={22} />,
    color: '#0b2142',
    title: 'محاسبة متكاملة',
    desc: 'دليل حسابات شجري، قيود يومية، دفتر يومية، ميزان مراجعة، أرباح وخسائر، وربط آلي بكل مستند.',
  },
  {
    icon: <Receipt size={22} />,
    color: '#0d9488',
    title: 'فواتير ومبيعات ومشتريات',
    desc: 'فواتير بيع وشراء احترافية، كاشير POS سريع، مرتجعات، عروض أسعار، وطباعة A4 وحرارية 80mm.',
  },
  {
    icon: <Package size={22} />,
    color: '#2563eb',
    title: 'مخزون وكارتون ووحدات متعددة',
    desc: 'إدارة مخازن متعددة، تعبئة كارتون وقطعة بأسعار منفصلة، جرد وتسوية فروقات، وتحويلات بين المخازن.',
  },
  {
    icon: <Landmark size={22} />,
    color: '#c99a3b',
    title: 'صندوق وبنوك وسندات',
    desc: 'صناديق وبنوك متعددة، سندات قبض وصرف وتحويل وتصريف عملة، وكشوفات حركة دقيقة.',
  },
  {
    icon: <BarChart3 size={22} />,
    color: '#7c3aed',
    title: 'تقارير ورسوم بيانية',
    desc: 'كشوف حسابات العملاء والموردين، أعمار الديون، تقارير الأرباح والمخزون، وتصدير Excel وPDF.',
  },
  {
    icon: <Sparkles size={22} />,
    color: '#059669',
    title: 'ذكاء اصطناعي مدمج',
    desc: 'مساعد تقارير فوري، قراءة صور الفواتير، تنبيهات ذكية، كشف الأخطاء، واقتراحات شراء ذكية.',
  },
  {
    icon: <Globe size={22} />,
    color: '#0891b2',
    title: 'عربي وإنكليزي وكردي',
    desc: 'واجهة كاملة باللغة العربية والإنكليزية والكردية السورانية مع تبديل فوري واتجاه RTL/LTR.',
  },
  {
    icon: <Building2 size={22} />,
    color: '#d97706',
    title: 'دينار عراقي ودولار أمريكي',
    desc: 'تعدد العملات (د.ع / $) مع سعر صرف مؤرخ، معالجة الفروقات، وعرض موحد للمجاميع.',
  },
  {
    icon: <Smartphone size={22} />,
    color: '#be185d',
    title: 'هاتف وحاسوب وتطبيق سطح مكتب',
    desc: 'تصميم مستقل وسريع للهاتف والكمبيوتر، وإمكانية التثبيت كتطبيق مستقل على سطح المكتب.',
  },
];

const PLANS = [
  {
    code: 'BASIC',
    name: 'الباقة الأساسية',
    subtitle: 'مثالية للمتاجر والمشاريع الصغيرة',
    monthly: '50,000',
    yearly: '500,000',
    highlighted: false,
    limits: [
      'فرع واحد (1 فرع)',
      'حتى 3 مستخدمين',
      'المحاسبة والمبيعات والمشتريات والمخزون',
      'الصندوق والبنوك والتقارير الأساسية',
      'طباعة A4 وحرارية ونسخ احتياطي',
    ],
    excluded: ['بدون الذكاء الاصطناعي'],
  },
  {
    code: 'PRO',
    name: 'الباقة الاحترافية',
    subtitle: 'الأكثر اختياراً للشركات النامية',
    monthly: '150,000',
    yearly: '1,500,000',
    highlighted: true,
    badge: 'الأكثر طلباً — تجربة 14 يوماً',
    limits: [
      'حتى 5 فروع',
      'حتى 15 مستخدماً بصلاحيات مخصصة',
      'جميع الأقسام والتقارير الكاملة وسجل التدقيق',
      'الذكاء الاصطناعي (مساعد التقارير + قراءة الفواتير + التنبيهات)',
      'نسخ احتياطي دوري وتصدير Excel وPDF',
    ],
    excluded: [],
  },
  {
    code: 'ENTERPRISE',
    name: 'باقة الشركات',
    subtitle: 'للمؤسسات والشركات متعددة الفروع',
    monthly: '400,000',
    yearly: '4,000,000',
    highlighted: false,
    limits: [
      'حتى 50 فرعاً',
      'حتى 200 مستخدم بصلاحيات متقدمة',
      'ذكاء اصطناعي متقدم بحدود استخدام عالية',
      'نسخ احتياطي يومي وأولوية في الدعم الفني',
      'عزل كامل للبيانات وسجل تدقيق شامل',
    ],
    excluded: [],
  },
];

const FAQS = [
  {
    q: 'كيف أبدأ التجربة المجانية لمدة 14 يوماً؟',
    a: 'اضغط على زر «بدء تجربة 14 يوماً مجاناً»، أدخل اسم شركتك وبياناتك، وسيتم إنشاء حسابك فوراً على الباقة الاحترافية لمدة 14 يوماً بكامل المميزات دون الحاجة لبطاقة بنكية.',
  },
  {
    q: 'ماذا يحدث بعد انتهاء الاشتراك؟ هل تُحذف بياناتي؟',
    a: 'لا تُحذف بياناتك أبداً. بعد انتهاء الاشتراك تحصل على فترة سماح 7 أيام، ثم يتحول النظام إلى وضع «القراءة فقط» حيث يمكنك المشاهدة والطباعة والتصدير والنسخ الاحتياطي في أي وقت حتى تقوم بالتجديد.',
  },
  {
    q: 'كيف يتم تفعيل الاشتراك أو ترقية الباقة؟',
    a: 'من داخل النظام، افتح شاشة «الاشتراك والباقات» واضغط «طلب ترقية / تجديد» لتحديد الباقة والمدة (شهري أو سنوي)، وسيتواصل معك فريق LEDAR لتأكيد الدفع وتفعيل اشتراكك فوراً.',
  },
  {
    q: 'هل يدعم النظام الدينار العراقي والدولار واللغات الثلاث؟',
    a: 'نعم، يدعم LEDAR الدينار العراقي (د.ع) والدولار الأمريكي ($) بأسعار صرف مؤرخة، كما يدعم اللغات العربية والإنكليزية والكردية السورانية بالكامل.',
  },
  {
    q: 'هل يمكنني استخدام LEDAR من الهاتف والكمبيوتر معاً؟',
    a: 'بكل تأكيد. النظام يعمل من المتصفح على الكمبيوتر والهاتف بتصميم مستقل لكل جهاز، مع إمكانية تثبيته كتطبيق سطح مكتب باسم LEDAR.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenLogin }) => {
  const { dir } = useI18n();
  const { refreshSession } = useAuth();

  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [trialOpen, setTrialOpen] = useState(false);

  // Trial registration form
  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [branchName, setBranchName] = useState('الفرع الرئيسي');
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
          branch_name: branchName.trim() || 'الفرع الرئيسي',
        },
      });
      await refreshSession();
    } catch (err) {
      setTrialError(err instanceof ApiError ? err.message : 'تعذّر إنشاء الحساب التجريبي. يرجى التحقق من البيانات.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="landing-page" dir={dir} data-testid="public-landing-page">
      {/* Top Navbar */}
      <header className="landing-nav">
        <div className="landing-container landing-nav-inner">
          <div className="landing-nav-brand">
            <BrandLogo variant="dark" />
          </div>

          <nav className="landing-nav-links" aria-label="التنقل الرئيسي">
            <a href="#features">المميزات</a>
            <a href="#pricing">الباقات والأسعار</a>
            <a href="#faq">الأسئلة الشائعة</a>
            <a href="#contact">تواصل معنا</a>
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
              <span>تسجيل الدخول</span>
            </button>
            <button
              type="button"
              className="landing-btn-primary"
              onClick={() => setTrialOpen(true)}
              data-testid="landing-start-trial-btn"
            >
              <span>تجربة 14 يوماً</span>
              <ArrowLeft size={16} />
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
              <span>نظام المحاسبة وإدارة الأعمال المتكامل — LEDAR | ليدار</span>
            </div>
            <h1 className="landing-hero-title">
              أدِر شركتك، فواتيرك، مخزونك، ومحاسبتك بدقة متكاملة من مكان واحد
            </h1>
            <p className="landing-hero-subtitle">
              نظام سحابي عربي احترافي مصمم للشركات والمتاجر: محاسبة مزدوجة القيد، مبيعات وكاشير POS، مشتريات ومخزون بالكارتون، صناديق وبنوك، تقارير فورية، وذكاء اصطناعي مدمج — يعمل بسلاسة على الكمبيوتر والهاتف.
            </p>
            <div className="landing-hero-ctas">
              <button
                type="button"
                className="landing-btn-gold landing-btn-lg"
                onClick={() => setTrialOpen(true)}
                data-testid="landing-hero-trial-btn"
              >
                <Sparkles size={18} />
                <span>بدء تجربة 14 يوماً مجاناً</span>
              </button>
              <button
                type="button"
                className="landing-btn-glass landing-btn-lg"
                onClick={onOpenLogin}
                data-testid="landing-hero-login-btn"
              >
                <LogIn size={18} />
                <span>تسجيل الدخول</span>
              </button>
            </div>
            <div className="landing-trust-strip">
              <span><ShieldCheck size={15} /> تجربة 14 يوماً على الباقة الاحترافية</span>
              <span><Check size={15} /> بدون بطاقة بنكية</span>
              <span><Check size={15} /> حفظ دائم للبيانات</span>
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
                <span>صافي المبيعات</span>
                <strong dir="ltr">24,850,000 د.ع</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>النقد والبنوك</span>
                <strong dir="ltr">18,400,000 د.ع</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>قيمة المخزون</span>
                <strong dir="ltr">92,400,000 د.ع</strong>
              </div>
              <div className="landing-preview-kpi">
                <span>ذكاء اصطناعي</span>
                <strong>نشط ومتكامل</strong>
              </div>
            </div>
            <div className="landing-preview-badges">
              <span>عربي / English / کوردی</span>
              <span>د.ع &amp; $</span>
              <span>A4 + 80mm</span>
              <span>كمبيوتر + هاتف</span>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="landing-section">
        <div className="landing-container">
          <div className="landing-section-head">
            <span className="landing-tag">مميزات LEDAR | ليدار</span>
            <h2>كل ما تحتاجه لإدارة أعمالك بنظام واحد مترابط</h2>
            <p>
              من أول فاتورة بيع حتى ميزان المراجعة وتقرير الأرباح والخسائر، كل عملية تُرحّل محاسبياً ومخزنياً بدقة فورية.
            </p>
          </div>

          <div className="landing-features-grid">
            {FEATURES.map((f) => (
              <div key={f.title} className="landing-feature-card">
                <div className="landing-feature-icon" style={{ backgroundColor: f.color }}>
                  {f.icon}
                </div>
                <h3>{f.title}</h3>
                <p>{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="landing-section landing-section-alt">
        <div className="landing-container">
          <div className="landing-section-head">
            <span className="landing-tag">الباقات والأسعار</span>
            <h2>خطط مرنة تناسب حجم شركتك</h2>
            <p>ابدأ بتجربة مجانية 14 يوماً على الباقة الاحترافية، ثم اختر الباقة المناسبة لفروعك وفريقك.</p>

            <div className="landing-billing-toggle">
              <button
                type="button"
                className={billingCycle === 'MONTHLY' ? 'active' : ''}
                onClick={() => setBillingCycle('MONTHLY')}
              >
                اشتراك شهري
              </button>
              <button
                type="button"
                className={billingCycle === 'YEARLY' ? 'active' : ''}
                onClick={() => setBillingCycle('YEARLY')}
              >
                اشتراك سنوي <span className="landing-save-pill">وفّر شهرين</span>
              </button>
            </div>
          </div>

          <div className="landing-pricing-grid">
            {PLANS.map((plan) => (
              <div
                key={plan.code}
                className={`landing-plan-card ${plan.highlighted ? 'is-featured' : ''}`}
                data-testid={`landing-plan-${plan.code}`}
              >
                {plan.badge && <div className="landing-plan-badge">{plan.badge}</div>}
                <h3>{plan.name}</h3>
                <p className="landing-plan-sub">{plan.subtitle}</p>
                <div className="landing-plan-price" dir="ltr">
                  <strong>{billingCycle === 'YEARLY' ? plan.yearly : plan.monthly}</strong>
                  <span>{billingCycle === 'YEARLY' ? 'د.ع / سنوياً' : 'د.ع / شهرياً'}</span>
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
                  بدء تجربة 14 يوماً مجاناً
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
            <span className="landing-tag">الأسئلة الشائعة</span>
            <h2>إجابات واضحة قبل أن تبدأ</h2>
          </div>

          <div className="landing-faq-list">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className={`landing-faq-item ${isOpen ? 'is-open' : ''}`}>
                  <button
                    type="button"
                    className="landing-faq-q"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                  >
                    <span>{item.q}</span>
                    <ChevronDown size={18} className="landing-faq-chevron" />
                  </button>
                  {isOpen && <div className="landing-faq-a">{item.a}</div>}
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
            <h2>هل لديك استفسار أو تحتاج عرضاً مخصصاً لشركتك؟</h2>
            <p>فريق LEDAR جاهز لمساعدتك في اختيار الباقة المناسبة وتهيئة شركتك بسرعة وأمان.</p>
          </div>
          <div className="landing-contact-items">
            <a href="tel:+9647700000000" className="landing-contact-chip" dir="ltr">
              <Phone size={16} />
              <span>+964 770 000 0000</span>
            </a>
            <a href="mailto:sales@ledar.iq" className="landing-contact-chip" dir="ltr">
              <Mail size={16} />
              <span>sales@ledar.iq</span>
            </a>
            <button
              type="button"
              className="landing-btn-gold"
              onClick={() => setTrialOpen(true)}
            >
              <MessageCircle size={16} />
              <span>ابدأ تجربتك الآن</span>
            </button>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <BrandLogo variant="dark" />
          <span>© {new Date().getFullYear()} LEDAR | ليدار — جميع الحقوق محفوظة</span>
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
                    <h3>بدء تجربة 14 يوماً مجاناً</h3>
                    <p>تفعيل فوري على الباقة الاحترافية — 5 فروع، 15 مستخدماً، وذكاء اصطناعي كامل</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="trial-modal-close"
                  onClick={() => setTrialOpen(false)}
                  aria-label="إغلاق"
                  data-testid="trial-modal-close-btn"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleTrialSubmit} className="trial-modal-form">
                <div className="trial-modal-body">
                  {trialError && <div className="alert alert-error" style={{ margin: 0 }}>{trialError}</div>}

                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="field-label">اسم الشركة *</label>
                    <input
                      className="input"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="مثال: شركة النور للتجارة العامة"
                      required
                      autoFocus
                      data-testid="trial-company-name"
                    />
                  </div>

                  <div className="trial-form-grid-2">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">الاسم الكامل للمالك *</label>
                      <input
                        className="input"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="الاسم الكامل"
                        required
                        data-testid="trial-full-name"
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">رقم الهاتف</label>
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
                    <label className="field-label">البريد الإلكتروني *</label>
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
                      <label className="field-label">كلمة المرور *</label>
                      <input
                        type="password"
                        className="input"
                        dir="ltr"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="8 أحرف على الأقل"
                        minLength={8}
                        required
                        data-testid="trial-password"
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">اسم الفرع الرئيسي</label>
                      <input
                        className="input"
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        placeholder="الفرع الرئيسي"
                      />
                    </div>
                  </div>

                  <div className="trial-modal-guarantee">
                    <ShieldCheck size={15} color="#0d9488" />
                    <span>بدون بطاقة بنكية • فترة سماح 7 أيام بعد الانتهاء • بياناتك محفوظة دائماً</span>
                  </div>
                </div>

                <div className="trial-modal-footer">
                  <button type="button" className="btn-ref-outline" onClick={() => setTrialOpen(false)}>
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="btn-ref-teal"
                    disabled={submitting}
                    data-testid="trial-submit-btn"
                  >
                    <Sparkles size={15} />
                    <span>{submitting ? 'جارٍ إنشاء الشركة...' : 'إنشاء الشركة وبدء التجربة'}</span>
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
