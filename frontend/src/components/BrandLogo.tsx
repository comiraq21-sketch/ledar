import React from 'react';
import ledarLogo from '../assets/ledar-logo.jpg';
import { useI18n } from '../i18n/I18nContext';

interface BrandLogoProps {
  className?: string;
  variant?: 'light' | 'dark' | 'icon';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = 'auth-brand-logo',
  variant = 'light',
}) => {
  const { t } = useI18n();

  if (variant === 'icon') {
    return (
      <svg
        width="38"
        height="38"
        viewBox="0 0 74 70"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={t('brand.name')}
      >
        <path d="M8 15L22 7V58H42L35 67H8V15Z" fill="#18497E" />
        <path d="M26 11L39 4V42L26 53V11Z" fill="#0F9D8F" />
        <path d="M43 17L55 21V36L43 46V17Z" fill="#14B8A6" />
        <path d="M20 46L33 58L66 26L56 26L33 47L26 40L20 46Z" fill="#14B8A6" />
        <path d="M44 58H64L57 67H37L44 58Z" fill="#D4A64A" />
      </svg>
    );
  }

  if (variant === 'dark') {
    return (
      <div className="sidebar-brand-lockup" dir="ltr" aria-label={t('brand.name')}>
        <svg
          width="178"
          height="50"
          viewBox="0 0 240 70"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          direction="ltr"
          role="img"
          aria-label={t('brand.name')}
        >
          {/* LEDAR L + Ledger Columns + Checkmark + Gold Accent */}
          <path d="M8 15L22 7V58H42L35 67H8V15Z" fill="#18497E" />
          <path d="M26 11L39 4V42L26 53V11Z" fill="#0F9D8F" />
          <path d="M43 17L55 21V36L43 46V17Z" fill="#14B8A6" />
          <path
            d="M20 46L33 58L66 26L56 26L33 47L26 40L20 46Z"
            fill="#14B8A6"
          />
          <path d="M44 58H64L57 67H37L44 58Z" fill="#D4A64A" />

          {/* LEDAR Wordmark */}
          <text
            x="78"
            y="38"
            textAnchor="start"
            direction="ltr"
            fill="#FFFFFF"
            fontFamily="Inter, system-ui, sans-serif"
            fontSize="30"
            fontWeight="800"
            letterSpacing="2"
          >
            LEDAR
          </text>
          {/* Gold crossbar accent on A */}
          <rect x="163" y="29" width="14" height="4.5" rx="1" fill="#D4A64A" />

          {/* Arabic wordmark ليدار with teal and gold lines */}
          <line x1="80" y1="55" x2="108" y2="55" stroke="#14B8A6" strokeWidth="2.5" strokeLinecap="round" />
          <text
            x="146"
            y="60"
            textAnchor="middle"
            direction="rtl"
            fill="#F1F5F9"
            fontFamily="'IBM Plex Sans Arabic', sans-serif"
            fontSize="20"
            fontWeight="700"
          >
            ليدار
          </text>
          <line x1="184" y1="55" x2="212" y2="55" stroke="#D4A64A" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={ledarLogo}
      alt={t('brand.name')}
      className={className}
      decoding="sync"
      loading="eager"
    />
  );
};
