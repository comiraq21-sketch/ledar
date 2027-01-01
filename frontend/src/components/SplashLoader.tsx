import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

interface SplashLoaderProps {
  ready: boolean;
  onComplete: () => void;
}

const MIN_DISPLAY_MS = 1050;

export const SplashLoader: React.FC<SplashLoaderProps> = ({ ready, onComplete }) => {
  const { t, dir, language } = useI18n();
  const [progress, setProgress] = useState(10);
  const [exiting, setExiting] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);
  const mountTimeRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : Date.now());
  const finishedRef = useRef(false);

  // Guarantee at least 1 full second visible so logo & smooth animation are clearly seen
  useEffect(() => {
    const timer = window.setTimeout(() => setMinElapsed(true), MIN_DISPLAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Smoothly animate progress across the 1-second window while waiting for ready + minElapsed
  useEffect(() => {
    if (ready && minElapsed) return;
    const id = window.setInterval(() => {
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - mountTimeRef.current;
      const timeTarget = Math.min(90, Math.round(10 + (elapsed / MIN_DISPLAY_MS) * 80));
      setProgress((prev) => Math.max(prev, timeTarget));
    }, 45);
    return () => window.clearInterval(id);
  }, [ready, minElapsed]);

  // Once BOTH actual loading is ready AND at least 1 second has elapsed, glide to 100% and fade out smoothly
  useEffect(() => {
    if (!ready || !minElapsed || finishedRef.current) return;
    finishedRef.current = true;
    setProgress(100);
    const fadeTimer = window.setTimeout(() => setExiting(true), 140);
    const doneTimer = window.setTimeout(() => onComplete(), 380);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [ready, minElapsed, onComplete]);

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
