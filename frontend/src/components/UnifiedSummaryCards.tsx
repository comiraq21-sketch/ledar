import React from 'react';

export interface UnifiedKpiCardItem {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  tone?: 'navy' | 'teal' | 'emerald' | 'green' | 'amber' | 'red' | 'blue';
  valueColor?: string;
}

const TONE_BG: Record<NonNullable<UnifiedKpiCardItem['tone']>, string> = {
  navy: '#0b2142',
  teal: '#0d9488',
  emerald: '#059669',
  green: '#059669',
  amber: '#d97706',
  red: '#dc2626',
  blue: '#2563eb',
};

export const UnifiedSummaryCards: React.FC<{
  cards?: UnifiedKpiCardItem[];
  items?: UnifiedKpiCardItem[];
  testId?: string;
  testIdPrefix?: string;
  style?: React.CSSProperties;
}> = ({ cards, items, testId, testIdPrefix, style }) => {
  const list = cards ?? items ?? [];
  if (!list.length) return null;
  const resolvedTestId = testId || (testIdPrefix ? `${testIdPrefix}-kpi-strip` : 'unified-kpi-strip');
  return (
    <div className="sales-pro-kpi-strip" style={{ marginBottom: 16, ...style }} data-testid={resolvedTestId}>
      {list.map((c, idx) => (
        <div key={idx} className="sales-pro-kpi">
          <span
            className="sales-pro-kpi-icon"
            style={{ backgroundColor: TONE_BG[c.tone || 'navy'] }}
          >
            {c.icon}
          </span>
          <div className="sales-pro-kpi-meta">
            <span className="sales-pro-kpi-label">{c.label}</span>
            <span
              className="sales-pro-kpi-value"
              dir="ltr"
              style={c.valueColor ? { color: c.valueColor } : undefined}
            >
              {c.value}
            </span>
            {c.sub && (
              <span style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{c.sub}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
