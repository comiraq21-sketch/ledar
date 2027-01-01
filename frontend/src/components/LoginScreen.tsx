import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

interface LoginScreenProps {
  onBackToHome?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onBackToHome }) => {
  const { t, dir } = useI18n();
  const { login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const isPlatformAdminRoute =
    typeof window !== 'undefined' &&
    (window.location.pathname || '').toLowerCase().startsWith('/platform-admin');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password, rememberMe);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'ACCOUNT_LOCKED') {
          const seconds = Number(err.details?.remaining_seconds ?? 900);
          const minutes = Math.max(1, Math.ceil(seconds / 60));
          setErrorText(t('login.errors.ACCOUNT_LOCKED', { minutes }));
        } else if (err.code === 'INVALID_CREDENTIALS') {
          setErrorText(t('login.errors.INVALID_CREDENTIALS'));
        } else if (err.code === 'NO_ACTIVE_COMPANY') {
          setErrorText(t('login.errors.NO_ACTIVE_COMPANY'));
        } else if (err.code === 'NETWORK_ERROR') {
          setErrorText(t('login.errors.NETWORK_ERROR'));
        } else {
          setErrorText(t('login.errors.GENERIC'));
        }
      } else {
        setErrorText(t('login.errors.GENERIC'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-split-page" data-testid="login-screen">
      {/* Dark Navy Brand Hero Panel (matches Login reference) */}
      <section className="login-hero-panel">
        <div className="login-hero-top">
          <BrandLogo variant="dark" />
        </div>

        <div className="login-hero-body">
          <h2 className="login-hero-title">{t('login.heroTitle')}</h2>
          <div className="login-hero-accent-line" />
          <p className="login-hero-subtitle">{t('login.heroSubtitle')}</p>

          <div className="login-features-grid">
            <div className="login-feature-card">
              <span className="login-feature-icon">
                <CheckCircle2 size={20} />
              </span>
              <div className="login-feature-title">{t('login.feature1Title')}</div>
              <div className="login-feature-desc">{t('login.feature1Desc')}</div>
            </div>

            <div className="login-feature-card">
              <span className="login-feature-icon">
                <Building2 size={20} />
              </span>
              <div className="login-feature-title">{t('login.feature2Title')}</div>
              <div className="login-feature-desc">{t('login.feature2Desc')}</div>
            </div>

            <div className="login-feature-card">
              <span className="login-feature-icon">
                <Globe size={20} />
              </span>
              <div className="login-feature-title">{t('login.feature3Title')}</div>
              <div className="login-feature-desc">{t('login.feature3Desc')}</div>
            </div>
          </div>
        </div>

        <div className="login-hero-footer">
          <span>
            <Smartphone size={14} /> {t('login.trustDevices')}
          </span>
          <span>
            <Cloud size={14} /> {t('login.trustBackup')}
          </span>
          <span>
            <ShieldCheck size={14} /> {t('login.trustSsl')}
          </span>
        </div>
      </section>

      {/* Clean White Form Panel (matches Login reference) */}
      <section className="login-form-panel">
        <header className="login-form-topbar">
          <div className="login-mobile-logo">
            <BrandLogo className="sidebar-logo" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {onBackToHome && (
              <button
                type="button"
                className="btn-ref-outline"
                style={{ padding: '5px 10px', fontSize: 12.5 }}
                onClick={onBackToHome}
                data-testid="login-back-home-btn"
              >
                {dir === 'rtl' ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}
                <span>الرئيسية</span>
              </button>
            )}
            <LanguageSwitcher compact />
          </div>
        </header>

        <div className="login-form-center">
          <div className="login-form-box">
            <div className="login-heading-wrap">
              {isPlatformAdminRoute && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 12px',
                    borderRadius: 999,
                    background: '#0b2142',
                    color: '#f3d286',
                    border: '1px solid #c99a3b',
                    fontSize: 12,
                    fontWeight: 800,
                    marginBottom: 10,
                  }}
                  data-testid="platform-admin-login-badge"
                >
                  <ShieldCheck size={14} />
                  <span>بوابة مالك منصة LEDAR — دخول خاص</span>
                </div>
              )}
              <h1 className="login-heading">
                {isPlatformAdminRoute ? 'دخول مالك المنصة' : t('login.title')}
              </h1>
              <div className="login-gold-underline" />
              <p className="login-subheading">
                {isPlatformAdminRoute
                  ? 'لوحة إدارة الشركات والاشتراكات والتفعيل اليدوي — مخصصة لمالك المنصة فقط'
                  : t('login.subtitle')}
              </p>
            </div>

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {errorText && (
                <div className="alert alert-error" role="alert" data-testid="login-error">
                  {errorText}
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="login-email">
                  {t('login.email')}
                </label>
                <div className="input-icon-wrap">
                  <Mail size={17} className="input-leading-icon" />
                  <input
                    id="login-email"
                    type="email"
                    className="input input-with-leading"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('login.emailPlaceholder')}
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="login-password">
                  {t('login.password')}
                </label>
                <div className="password-wrap input-icon-wrap">
                  <Lock size={17} className="input-leading-icon" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    className="input input-with-leading"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('login.passwordPlaceholder')}
                    dir="ltr"
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                    title={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <span>{t('login.rememberMe')}</span>
              </label>

              <button
                type="submit"
                className="btn-login-emerald"
                disabled={submitting || !email.trim() || !password}
                data-testid="login-submit"
              >
                <span>{submitting ? t('login.submitting') : t('login.submit')}</span>
                {dir === 'rtl' ? <ArrowLeft size={18} /> : <ArrowRight size={18} />}
              </button>
            </form>
          </div>
        </div>

        <footer className="login-form-footer">
          <div className="login-ssl-badge">
            <ShieldCheck size={15} color="#0d9488" />
            <span>{t('login.trustSsl')}</span>
          </div>
          <div className="login-copyright">{t('login.copyright')}</div>
        </footer>
      </section>
    </div>
  );
};
