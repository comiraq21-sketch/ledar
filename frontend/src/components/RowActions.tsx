import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const positionMenu = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const isRtl = document.documentElement.dir === 'rtl';
    const menuWidth = 224;
    const estimatedHeight = Math.min(visible.length * 42 + 16, 360);

    let left = isRtl ? rect.left : rect.right - menuWidth;
    if (left < 10) left = 10;
    if (left + menuWidth > window.innerWidth - 10) {
      left = Math.max(10, window.innerWidth - menuWidth - 10);
    }

    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openUpward
      ? Math.max(10, rect.top - estimatedHeight - 6)
      : Math.min(window.innerHeight - estimatedHeight - 10, rect.bottom + 6);

    setMenuStyle({
      position: 'fixed',
      top,
      left,
      width: menuWidth,
      maxHeight: Math.min(360, window.innerHeight - 24),
      overflowY: 'auto',
      zIndex: 320,
    });
  }, [visible.length]);

  useEffect(() => {
    if (!open) return;
    positionMenu();
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, positionMenu]);

  if (visible.length === 0) return null;

  return (
    <div
      className="row-actions-wrap"
      onClick={(e) => e.stopPropagation()}
      data-testid={rowTestId ? `row-actions-${rowTestId}` : 'row-actions'}
    >
      <button
        ref={btnRef}
        type="button"
        className={`row-act-trigger ${open ? 'active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Actions"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        data-testid={rowTestId ? `row-actions-trigger-${rowTestId}` : 'row-actions-trigger'}
      >
        <MoreVertical size={16} />
      </button>

      {open && (
        <div
          ref={menuRef}
          className="row-act-menu-floating"
          style={menuStyle}
          role="menu"
          data-testid={rowTestId ? `row-actions-menu-${rowTestId}` : 'row-actions-menu'}
        >
          {visible.map((act) => {
            const tooltip = act.disabled && act.disabledReason ? act.disabledReason : act.label;
            return (
              <button
                key={act.key}
                type="button"
                role="menuitem"
                className={`row-act-menu-item ${act.disabled ? 'is-disabled' : ''}`}
                disabled={act.disabled}
                title={tooltip}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!act.disabled) {
                    setOpen(false);
                    act.onClick();
                  }
                }}
                data-testid={act.testId}
              >
                <span className={`row-act-menu-icon row-act-${act.tone}`}>{act.icon}</span>
                <span className="row-act-menu-text">
                  <span className="row-act-menu-label">{act.label}</span>
                  {act.disabled && act.disabledReason && (
                    <span className="row-act-menu-reason">{act.disabledReason}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
