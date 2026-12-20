import React, { useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

export const LoginScreen: React.FC = () => {
  const { t } = useI18n();
  const { login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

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
    <div className="auth-page">
      <header className="auth-header">
        <div style={{ fontWeight: 700, color: 'var(--ledar-navy)', fontSize: 15 }}>
          {t('brand.name')}
        </div>
        <LanguageSwitcher />
      </header>

      <main className="auth-main">
        <section className="auth-card" aria-label={t('login.title')}>
          <div className="auth-brand">
            <BrandLogo className="auth-brand-logo" />
            <p className="auth-brand-subtitle">{t('brand.subtitle')}</p>
          </div>

          <h1 className="auth-title">{t('login.title')}</h1>
          <p className="auth-subtitle">{t('login.subtitle')}</p>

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
              <input
                id="login-email"
                type="email"
                className="input"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('login.emailPlaceholder')}
                dir="ltr"
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="login-password">
                {t('login.password')}
              </label>
              <div className="password-wrap">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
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
              className="btn btn-primary"
              disabled={submitting || !email.trim() || !password}
              data-testid="login-submit"
            >
              <Lock size={16} />
              <span>{submitting ? t('login.submitting') : t('login.submit')}</span>
            </button>
          </form>
        </section>
      </main>
    </div>
  );
};
