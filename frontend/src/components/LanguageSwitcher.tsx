import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import type { LanguageCode } from '../i18n/types';

const LANGUAGES: LanguageCode[] = ['ar', 'en', 'ckb'];

export const LanguageSwitcher: React.FC = () => {
  const { language, t } = useI18n();
  const { changeLanguage } = useAuth();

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
