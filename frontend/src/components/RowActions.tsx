import React, { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';

export type ActionTone = 'navy' | 'teal' | 'blue' | 'amber' | 'green' | 'red' | 'purple' | 'gray';

export interface RowActionItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  tone: ActionTone;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
  hidden?: boolean;
  primary?: boolean;
  testId?: string;
}

interface RowActionsProps {
  actions: RowActionItem[];
  rowTestId?: string;
}

export const RowActions: React.FC<RowActionsProps> = ({ actions, rowTestId }) => {
  const visible = actions.filter((a) => !a.hidden);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  if (visible.length === 0) return null;

  const inlineActions = isMobile ? visible.slice(0, 2) : visible;
  const overflowActions = isMobile ? visible.slice(2) : [];

  return (
    <div
      ref={wrapRef}
      className="row-actions-wrap"
      onClick={(e) => e.stopPropagation()}
      data-testid={rowTestId ? `row-actions-${rowTestId}` : 'row-actions'}
    >
      {inlineActions.map((act) => {
        const tooltip = act.disabled && act.disabledReason ? act.disabledReason : act.label;
        return (
          <button
            key={act.key}
            type="button"
            className={`row-act-btn row-act-${act.tone}`}
            title={tooltip}
            aria-label={tooltip}
            disabled={act.disabled}
            onClick={(e) => {
              e.stopPropagation();
              if (!act.disabled) act.onClick();
            }}
            data-testid={act.testId}
          >
            {act.icon}
          </button>
        );
      })}

      {overflowActions.length > 0 && (
        <div style={{ position: 'relative', display: 'inline-flex' }}>
          <button
            type="button"
            className="row-act-btn row-act-gray"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((o) => !o);
            }}
            aria-label="More actions"
            data-testid={rowTestId ? `row-actions-more-${rowTestId}` : 'row-actions-more'}
          >
            <MoreVertical size={14} />
          </button>
          {menuOpen && (
            <div className="row-act-menu" role="menu">
              {overflowActions.map((act) => {
                const tooltip = act.disabled && act.disabledReason ? act.disabledReason : act.label;
                return (
                  <button
                    key={act.key}
                    type="button"
                    role="menuitem"
                    className={`row-act-menu-item row-act-text-${act.tone}`}
                    disabled={act.disabled}
                    title={tooltip}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!act.disabled) {
                        setMenuOpen(false);
                        act.onClick();
                      }
                    }}
                    data-testid={act.testId}
                  >
                    {act.icon}
                    <span>{act.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
