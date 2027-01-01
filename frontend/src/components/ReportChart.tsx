import React from 'react';
import { BarChart3 } from 'lucide-react';
import { formatDecimalString } from '../views/accounting/formatters';

export interface ReportChartItem {
  label: string;
  value: number;
  secondaryValue?: number;
  color?: string;
}

interface ReportChartProps {
  title: string;
  items: ReportChartItem[];
  unit?: string;
  secondaryLabel?: string;
  primaryLabel?: string;
}

export const ReportChart: React.FC<ReportChartProps> = ({
  title,
  items,
  unit = '',
  primaryLabel,
  secondaryLabel,
}) => {
  if (!items || items.length === 0) return null;
  const maxVal = Math.max(
    1,
    ...items.map((it) => Math.max(Math.abs(it.value || 0), Math.abs(it.secondaryValue || 0)))
  );

  return (
    <div className="settings-pro-section-card" style={{ marginBottom: 16 }} data-testid="report-chart-card">
      <div className="settings-pro-section-head">
        <h2 className="settings-pro-section-title">
          <BarChart3 size={16} color="#0d9488" /> {title}
        </h2>
        {(primaryLabel || secondaryLabel) && (
          <div style={{ display: 'flex', gap: 10, fontSize: 11.5, fontWeight: 700, flexWrap: 'wrap' }}>
            {primaryLabel && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#059669' }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: '#059669', display: 'inline-block' }} />
                {primaryLabel}
              </span>
            )}
            {secondaryLabel && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#dc2626' }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: '#dc2626', display: 'inline-block' }} />
                {secondaryLabel}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="settings-pro-section-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.slice(0, 10).map((it, idx) => {
          const pct = Math.max(3, Math.round((Math.abs(it.value || 0) / maxVal) * 100));
          const pct2 =
            it.secondaryValue !== undefined
              ? Math.max(3, Math.round((Math.abs(it.secondaryValue || 0) / maxVal) * 100))
              : null;
          const barColor = it.color || (it.value < 0 ? '#dc2626' : '#0d9488');
          return (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, fontSize: 12.5, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, color: '#0b2142', whiteSpace: 'normal', wordBreak: 'break-word', flex: '1 1 160px' }}>
                  {it.label}
                </span>
                <strong dir="ltr" className="ledar-num" style={{ color: '#0b2142', flexShrink: 0 }}>
                  {formatDecimalString(String(it.value ?? 0), true)} {unit}
                  {it.secondaryValue !== undefined && (
                    <span style={{ color: '#dc2626', marginInlineStart: 8 }}>
                      / {formatDecimalString(String(it.secondaryValue ?? 0), true)} {unit}
                    </span>
                  )}
                </strong>
              </div>
              <div style={{ width: '100%', height: 10, borderRadius: 999, background: '#eef2f6', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', borderRadius: 999, background: barColor, transition: 'width 0.3s ease' }} />
              </div>
              {pct2 !== null && (
                <div style={{ width: '100%', height: 7, borderRadius: 999, background: '#fee2e2', overflow: 'hidden' }}>
                  <div style={{ width: `${pct2}%`, height: '100%', borderRadius: 999, background: '#dc2626', transition: 'width 0.3s ease' }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
