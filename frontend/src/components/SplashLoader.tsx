import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

interface SplashLoaderProps {
  durationMs?: number;
  onComplete: () => void;
}

export const SplashLoader: React.FC<SplashLoaderProps> = ({
  durationMs = 7000,
  onComplete,
}) => {
  const { t, dir } = useI18n();
  const [progress, setProgress] = useState(0);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let exitTimer = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const ratio = Math.min(1, elapsed / durationMs);
      const pct = Math.min(100, Math.round(ratio * 100));
      setProgress(pct);

      if (ratio < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setExiting(true);
        exitTimer = window.setTimeout(() => {
          onComplete();
        }, 280);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(exitTimer);
    };
  }, [durationMs, onComplete]);

  const stageText =
    progress < 35
      ? t('splash.stage1')
      : progress < 70
      ? t('splash.stage2')
      : progress < 100
      ? t('splash.stage3')
      : t('splash.stageReady');

  return (
    <div
      className={`ledar-splash-screen ${exiting ? 'ledar-splash-exit' : ''}`}
      dir={dir}
      role="status"
      aria-live="polite"
      data-testid="ledar-splash-loader"
    >
      <div className="ledar-splash-orb ledar-splash-orb-teal" aria-hidden="true" />
      <div className="ledar-splash-orb ledar-splash-orb-gold" aria-hidden="true" />
      <div className="ledar-splash-grid" aria-hidden="true" />

      <div className="ledar-splash-card">
        <div className="ledar-splash-logo-wrap">
          <div className="ledar-splash-logo-glow" aria-hidden="true" />
          <BrandLogo variant="dark" />
        </div>

        <h1 className="ledar-splash-title">{t('brand.name')}</h1>
        <p className="ledar-splash-tagline">{t('splash.tagline')}</p>

        <div className="ledar-splash-progress-block">
          <div className="ledar-splash-progress-meta">
            <span className="ledar-splash-stage" data-testid="splash-stage-text">
              {stageText}
            </span>
            <span
              className="ledar-splash-percent"
              dir="ltr"
              data-testid="splash-progress-percent"
            >
              {progress}%
            </span>
          </div>

          <div
            className="ledar-splash-track"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            data-testid="splash-progress-bar"
          >
            <div
              className="ledar-splash-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="ledar-splash-footer">
          <ShieldCheck size={14} color="#14b8a6" />
          <span>{t('splash.footer')}</span>
        </div>
      </div>
    </div>
  );
};
