import React from 'react';
import { Globe } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import type { LanguageCode } from '../i18n/types';

const LANGUAGES: LanguageCode[] = ['ar', 'en', 'ckb'];

const MOBILE_SHORT_LABELS: Record<LanguageCode, string> = {
  ar: 'عربي',
  en: 'EN',
  ckb: 'کوردی',
};

interface LanguageSwitcherProps {
  compact?: boolean;
  mobileShort?: boolean;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({ compact = true, mobileShort = false }) => {
  const { language, t } = useI18n();
  const { changeLanguage } = useAuth();

  if (compact) {
    return (
      <div className="lang-select-wrap">
        <Globe size={14} color="#0b2142" style={{ flexShrink: 0 }} />
        <select
          className="lang-select"
          aria-label={t('languages.label')}
          value={language}
          onChange={(e) => void changeLanguage(e.target.value as LanguageCode)}
          data-testid="lang-select"
        >
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {mobileShort ? MOBILE_SHORT_LABELS[code] : t(`languages.${code}`)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="lang-switcher" role="group" aria-label={t('languages.label')}>
      {LANGUAGES.map((code) => (
        <button
          key={code}
          type="button"
          className={`lang-btn ${language === code ? 'active' : ''}`}
          onClick={() => void changeLanguage(code)}
          data-testid={`lang-${code}`}
        >
          {t(`languages.${code}`)}
        </button>
      ))}
    </div>
  );
};
