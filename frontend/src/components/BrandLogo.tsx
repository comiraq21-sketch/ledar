import React from 'react';
import ledarLogo from '../assets/ledar-logo.jpg';
import { useI18n } from '../i18n/I18nContext';

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'auth-brand-logo' }) => {
  const { t } = useI18n();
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
