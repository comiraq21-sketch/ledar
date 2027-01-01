import React, { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

interface SplashLoaderProps {
  ready: boolean;
  onComplete: () => void;
}

export const SplashLoader: React.FC<SplashLoaderProps> = ({ ready, onComplete }) => {
  const { t, dir, language } = useI18n();
  const [progress, setProgress] = useState(18);
  const [exiting, setExiting] = useState(false);

  // Smoothly advance toward 88% while actual loading is in progress
  useEffect(() => {
    if (ready) return;
    const id = window.setInterval(() => {
      setProgress((prev) => (prev < 88 ? Math.min(88, prev + Math.max(2, Math.round((88 - prev) * 0.22))) : prev));
    }, 65);
    return () => window.clearInterval(id);
  }, [ready]);

  // Complete immediately with a crisp fade once actual loading finishes (zero artificial delay)
  useEffect(() => {
    if (!ready) return;
    setProgress(100);
    const fadeTimer = window.setTimeout(() => setExiting(true), 120);
    const doneTimer = window.setTimeout(() => onComplete(), 340);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [ready, onComplete]);

  const systemSubtitle =
    language === 'en'
      ? 'LEDAR Integrated Accounting System'
      : language === 'ckb'
      ? 'لیدار سیستەمی ژمێریاری تەواو'
      : 'ليدار نظام المحاسبة المتكامل';

  const loadingHint =
    language === 'en'
      ? 'Preparing your workspace...'
      : language === 'ckb'
      ? 'ئامادەکردنی سیستەم...'
      : 'جارٍ تجهيز النظام...';

  return (
    <div
      className={`ledar-splash-v2 ${exiting ? 'is-exiting' : ''}`}
      dir={dir}
      lang={language}
      role="status"
      aria-live="polite"
      data-testid="ledar-splash-loader"
    >
      <div className="ledar-splash-v2-aura ledar-splash-v2-aura-1" aria-hidden="true" />
      <div className="ledar-splash-v2-aura ledar-splash-v2-aura-2" aria-hidden="true" />
      <div className="ledar-splash-v2-mesh" aria-hidden="true" />

      <div className="ledar-splash-v2-core">
        <div className="ledar-splash-v2-emblem-shell">
          <div className="ledar-splash-v2-ring" aria-hidden="true" />
          <div className="ledar-splash-v2-logo-inner">
            <BrandLogo variant="dark" />
          </div>
        </div>

        <h1 className="ledar-splash-v2-title">{systemSubtitle}</h1>
        <p className="ledar-splash-v2-sub">{t('landing.hero.trustBarShort')}</p>

        <div className="ledar-splash-v2-bar-wrap">
          <div
            className="ledar-splash-v2-track"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            data-testid="splash-progress-bar"
          >
            <div className="ledar-splash-v2-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="ledar-splash-v2-meta">
            <span>{loadingHint}</span>
            <span dir="ltr" data-testid="splash-progress-percent">{progress}%</span>
          </div>
        </div>
      </div>
    </div>
  );
};
