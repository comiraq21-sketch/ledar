import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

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
  buttonVariant?: 'icon' | 'pill';
}

export const RowActions: React.FC<RowActionsProps> = ({ actions, rowTestId, buttonVariant = 'icon' }) => {
  const { t } = useI18n();
  const visible = actions.filter((a) => !a.hidden);
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({
    position: 'fixed',
    visibility: 'hidden',
    top: 0,
    left: 0,
    zIndex: 400,
  });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const positionMenu = useCallback(() => {
    const btn = btnRef.current;
    const menu = menuRef.current;
    if (!btn || !menu) return;

    const rect = btn.getBoundingClientRect();
    const isRtl = window.getComputedStyle(btn).direction === 'rtl';
    const menuWidth = menu.offsetWidth || 224;
    const naturalHeight = menu.scrollHeight || visible.length * 42 + 12;
    const maxAllowedHeight = Math.max(160, window.innerHeight - 16);
    const menuHeight = Math.min(naturalHeight, maxAllowedHeight);
    const needsScroll = naturalHeight > maxAllowedHeight;

    // Anchor horizontally directly to the clicked button edge
    let left = isRtl ? rect.left : rect.right - menuWidth;
    if (left + menuWidth > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuWidth - 8);
    }
    if (left < 8) {
      left = 8;
    }

    // Anchor vertically right below the button, or flip upward if insufficient space below
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    let top: number;
    if (spaceBelow >= menuHeight) {
      top = rect.bottom + 4;
    } else if (spaceAbove >= menuHeight) {
      top = rect.top - menuHeight - 4;
    } else if (spaceBelow >= spaceAbove) {
      top = Math.min(window.innerHeight - menuHeight - 8, rect.bottom + 4);
    } else {
      top = Math.max(8, rect.top - menuHeight - 4);
    }

    setMenuStyle({
      position: 'fixed',
      top: Math.round(top),
      left: Math.round(left),
      minWidth: 216,
      maxWidth: 'calc(100vw - 16px)',
      maxHeight: maxAllowedHeight,
      overflowY: needsScroll ? 'auto' : 'visible',
      visibility: 'visible',
      zIndex: 400,
    });
  }, [visible.length]);

  useLayoutEffect(() => {
    if (!open) return;
    positionMenu();
  }, [open, positionMenu]);

  useEffect(() => {
    if (!open) return;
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
  }, [open]);

  if (visible.length === 0) return null;

  const menuDir = btnRef.current ? window.getComputedStyle(btnRef.current).direction : undefined;
  const isMobileSheet = typeof window !== 'undefined' && window.innerWidth < 768;

  return (
    <div
      className="row-actions-wrap"
      onClick={(e) => e.stopPropagation()}
      data-testid={rowTestId ? `row-actions-${rowTestId}` : 'row-actions'}
    >
      <button
        ref={btnRef}
        type="button"
        className={buttonVariant === 'pill' ? 'btn-ref-outline' : `row-act-trigger ${open ? 'active' : ''}`}
        style={
          buttonVariant === 'pill'
            ? {
                minHeight: 38,
                padding: '6px 14px',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 13,
                background: '#f8fafc',
                borderColor: '#cbd5e1',
                color: '#0b2142',
                whiteSpace: 'nowrap',
              }
            : undefined
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('tableActions.column')}
        title={t('tableActions.column')}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        data-testid={rowTestId ? `row-actions-trigger-${rowTestId}` : 'row-actions-trigger'}
      >
        <MoreVertical size={16} />
        {buttonVariant === 'pill' && <span>{t('tableActions.column')}</span>}
      </button>

      {open &&
        createPortal(
          isMobileSheet ? (
            <div
              className="modal-backdrop row-act-sheet-backdrop"
              style={{ alignItems: 'flex-end', padding: 0, zIndex: 1300 }}
              onClick={() => setOpen(false)}
              dir={menuDir}
            >
              <div
                ref={menuRef}
                className="row-act-bottom-sheet"
                role="menu"
                onClick={(e) => e.stopPropagation()}
                data-testid={rowTestId ? `row-actions-menu-${rowTestId}` : 'row-actions-menu'}
              >
                <div className="ledar-modal-header" style={{ marginBottom: 8 }}>
                  <strong style={{ fontSize: 15, color: '#0b2142' }}>{t('tableActions.column')}</strong>
                  <button
                    type="button"
                    className="ledar-modal-close-btn"
                    onClick={() => setOpen(false)}
                    aria-label={t('common.close')}
                  >
                    <X size={16} />
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {visible.map((act) => {
                    const tooltip = act.disabled && act.disabledReason ? act.disabledReason : act.label;
                    return (
                      <button
                        key={act.key}
                        type="button"
                        role="menuitem"
                        className={`row-act-menu-item ${act.disabled ? 'is-disabled' : ''}`}
                        style={{ minHeight: 44, padding: '10px 12px', fontSize: 14 }}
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
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              className="row-act-menu-floating"
              style={menuStyle}
              dir={menuDir}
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
          ),
          document.body
        )}
    </div>
  );
};
