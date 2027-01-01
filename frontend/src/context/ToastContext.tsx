import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Info, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { playNotificationChime } from '../utils/notificationSound';

export type ToastKind = 'success' | 'delete' | 'warning' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastPayload {
  kind: ToastKind;
  title?: string;
  message: string;
  durationMs?: number;
  silent?: boolean;
  action?: ToastAction;
}

interface ToastRecord extends ToastPayload {
  id: number;
  createdAt: number;
}

type ToastListener = (toast: ToastPayload) => void;
const toastListeners = new Set<ToastListener>();
let nextToastSeq = 1;
let lastEmitKind = '';
let lastEmitAt = 0;

function defaultTitleForKind(kind: ToastKind): string {
  switch (kind) {
    case 'delete':
      return 'تم الحذف بنجاح';
    case 'warning':
      return 'تنبيه';
    case 'error':
      return 'تعذّر إتمام العملية';
    case 'info':
      return 'معلومة';
    default:
      return 'تم الحفظ بنجاح';
  }
}

export function emitToast(payload: ToastPayload): void {
  const now = Date.now();
  const normKind = payload.kind;
  // Deduplicate rapid duplicate emissions (e.g. API interceptor + view callback within 850ms)
  // Prefer keeping the richer payload by replacing the active modal cleanly rather than stacking!
  const isDuplicateBurst = normKind === lastEmitKind && now - lastEmitAt < 850;
  lastEmitKind = normKind;
  lastEmitAt = now;
  toastListeners.forEach((fn) => fn({ ...payload, _replaceBurst: isDuplicateBurst } as ToastPayload));
}

export const ToastViewport: React.FC = () => {
  const { language, dir } = useI18n();
  const [queue, setQueue] = useState<ToastRecord[]>([]);
  const [paused, setPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(100);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const okBtnRef = useRef<HTMLButtonElement | null>(null);
  const remainingRef = useRef<number>(3000);
  const totalRef = useRef<number>(3000);
  const lastTickRef = useRef<number>(0);

  const active = queue[0] ?? null;

  const dismissCurrent = useCallback(() => {
    setQueue((prev) => {
      const next = prev.slice(1);
      if (next.length === 0) {
        const el = previousFocusRef.current;
        previousFocusRef.current = null;
        if (el && typeof el.focus === 'function') {
          requestAnimationFrame(() => {
            try {
              el.focus({ preventScroll: true });
            } catch {
              // ignore detached element
            }
          });
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onToast: ToastListener = (rawPayload) => {
      const replaceBurst = Boolean((rawPayload as ToastPayload & { _replaceBurst?: boolean })._replaceBurst);
      const payload: ToastPayload = {
        kind: rawPayload.kind,
        title: rawPayload.title,
        message: rawPayload.message,
        durationMs: rawPayload.durationMs,
        silent: rawPayload.silent,
        action: rawPayload.action,
      };
      const record: ToastRecord = {
        ...payload,
        id: nextToastSeq++,
        createdAt: Date.now(),
      };
      setQueue((prev) => {
        if (prev.length === 0 && typeof document !== 'undefined') {
          const ae = document.activeElement;
          if (ae instanceof HTMLElement && !ae.closest('[data-testid="feedback-modal"]')) {
            previousFocusRef.current = ae;
          }
        }
        if (replaceBurst && prev.length > 0) {
          // Merge/upgrade active modal instead of showing two modals for the same action
          const cur = prev[0];
          const merged: ToastRecord = {
            ...cur,
            title: payload.title || cur.title,
            message: payload.message || cur.message,
            action: payload.action || cur.action,
            durationMs: payload.durationMs ?? cur.durationMs,
          };
          return [merged, ...prev.slice(1)];
        }
        return [...prev.slice(-4), record];
      });
      if (!replaceBurst && !payload.silent) {
        void playNotificationChime(false);
      }
    };
    toastListeners.add(onToast);
    return () => {
      toastListeners.delete(onToast);
    };
  }, []);

  // Auto-dismiss countdown with smooth pause-on-hover progress bar (3s default for non-error)
  useEffect(() => {
    if (!active) return;
    setPaused(false);
    // Errors remain open until user acknowledges via OK / Escape / backdrop so user can read the reason
    if (active.kind === 'error' && active.durationMs === undefined) {
      setProgressPct(0);
      return;
    }
    const dur = active.durationMs ?? 3000;
    totalRef.current = dur;
    remainingRef.current = dur;
    setProgressPct(100);
    lastTickRef.current = performance.now();
  }, [active?.id, active?.kind, active?.durationMs]);

  useEffect(() => {
    if (!active) return;
    if (active.kind === 'error' && active.durationMs === undefined) return;
    if (paused) return;

    lastTickRef.current = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = now - lastTickRef.current;
      lastTickRef.current = now;
      remainingRef.current = Math.max(0, remainingRef.current - dt);
      const pct = totalRef.current > 0 ? (remainingRef.current / totalRef.current) * 100 : 0;
      setProgressPct(pct);
      if (remainingRef.current <= 0) {
        dismissCurrent();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [active, paused, dismissCurrent]);

  // Escape key closes the feedback modal
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, dismissCurrent]);

  if (!active) return null;

  const title = (active.title || '').trim() || defaultTitleForKind(active.kind);
  const normalizeCmp = (s: string) => s.trim().replace(/[.!،؟:…\s]+$/g, '').trim();
  const detailText =
    active.message && normalizeCmp(active.message) !== normalizeCmp(title)
      ? active.message.trim()
      : '';
  const showProgress = active.kind !== 'error' || active.durationMs !== undefined;

  const okLabel = language === 'en' ? 'OK' : language === 'ckb' ? 'باشە' : 'حسناً';
  const closeLabel = language === 'en' ? 'Close' : language === 'ckb' ? 'داخستن' : 'إغلاق';

  return (
    <div
      className="modal-backdrop ledar-feedback-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ledar-feedback-title"
      dir={dir}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissCurrent();
      }}
      data-testid="feedback-modal"
      data-kind={active.kind}
    >
      <div
        key={active.id}
        className={`ledar-feedback-card ledar-feedback-${active.kind}`}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={() => setPaused(false)}
        data-testid={`global-toast-${active.kind}`}
      >
        <button
          type="button"
          className="ledar-feedback-close"
          onClick={dismissCurrent}
          aria-label={closeLabel}
          data-testid="feedback-modal-close"
        >
          <X size={17} />
        </button>

        {/* Animated Circular Status Icon */}
        <div className={`ledar-feedback-icon-ring ledar-feedback-ring-${active.kind}`} aria-hidden="true">
          {active.kind === 'success' && (
            <svg className="ledar-feedback-svg" viewBox="0 0 52 52">
              <circle className="ledar-feedback-circle" cx="26" cy="26" r="23" fill="none" />
              <path className="ledar-feedback-check" fill="none" d="M15 27.2l7.2 7.2L37.5 19" />
            </svg>
          )}
          {active.kind === 'delete' && (
            <div className="ledar-feedback-delete-badge">
              <Trash2 size={30} strokeWidth={2.2} />
              <span className="ledar-feedback-delete-check">
                <Check size={12} strokeWidth={3} />
              </span>
            </div>
          )}
          {active.kind === 'warning' && <AlertTriangle size={34} strokeWidth={2.2} />}
          {active.kind === 'error' && (
            <svg className="ledar-feedback-svg" viewBox="0 0 52 52">
              <circle className="ledar-feedback-circle" cx="26" cy="26" r="23" fill="none" />
              <path className="ledar-feedback-cross" fill="none" d="M18 18L34 34M34 18L18 34" />
            </svg>
          )}
          {active.kind === 'info' && <Info size={34} strokeWidth={2.2} />}
        </div>

        <h3 id="ledar-feedback-title" className="ledar-feedback-title" data-testid="feedback-modal-title">
          {title}
        </h3>

        {detailText && (
          <p className="ledar-feedback-detail" data-testid="feedback-modal-detail">
            {detailText}
          </p>
        )}

        <div className="ledar-feedback-actions">
          {active.action && (
            <button
              type="button"
              className="btn-ref-outline ledar-feedback-action-btn"
              onClick={() => {
                const fn = active.action?.onClick;
                dismissCurrent();
                fn?.();
              }}
              data-testid="feedback-modal-secondary-action"
            >
              {active.action.label}
            </button>
          )}
          <button
            ref={okBtnRef}
            type="button"
            className={`ledar-feedback-ok-btn ledar-feedback-ok-${active.kind}`}
            onClick={dismissCurrent}
            data-testid="feedback-modal-ok"
          >
            {okLabel}
          </button>
        </div>

        {showProgress && (
          <div className="ledar-feedback-progress-track" aria-hidden="true">
            <div
              className={`ledar-feedback-progress-bar ledar-feedback-bar-${active.kind}`}
              style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
              data-testid="feedback-modal-progress"
            />
          </div>
        )}
      </div>
    </div>
  );
};
