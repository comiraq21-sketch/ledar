import React from 'react';
import { Construction } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface UnderDevelopmentViewProps {
  sectionKey: string;
  customLabel?: string;
}

export const UnderDevelopmentView: React.FC<UnderDevelopmentViewProps> = ({
  sectionKey,
  customLabel,
}) => {
  const { t } = useI18n();
  const sectionLabel = customLabel ?? t(`nav.${sectionKey}`);

  return (
    <section className="ref-card placeholder-card" data-testid={`placeholder-${sectionKey}`}>
      <div className="placeholder-badge">
        <Construction size={15} />
        <span>{t('underDevelopment.badge')}</span>
      </div>
      <h1 className="card-title" style={{ fontSize: 20 }}>
        {t('underDevelopment.title', { section: sectionLabel })}
      </h1>
      <p className="card-subtitle" style={{ marginTop: 8, lineHeight: 1.7 }}>
        {t('underDevelopment.description')}
      </p>
    </section>
  );
};
