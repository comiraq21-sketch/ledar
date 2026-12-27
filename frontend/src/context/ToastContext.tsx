import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { playNotificationChime } from '../utils/notificationSound';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastPayload {
  kind: ToastKind;
  title?: string;
  message: string;
  durationMs?: number;
  silent?: boolean;
}

interface ToastRecord extends ToastPayload {
  id: number;
}

type ToastListener = (toast: ToastPayload) => void;
const toastListeners = new Set<ToastListener>();
let nextToastSeq = 1;
let lastToastSig = '';
let lastToastAt = 0;

export function emitToast(payload: ToastPayload): void {
  const now = Date.now();
  const sig = `${payload.kind}:${payload.message}`;
  // Deduplicate identical toasts fired within 600ms (e.g. API + View both firing)
  if (sig === lastToastSig && now - lastToastAt < 600) return;
  lastToastSig = sig;
  lastToastAt = now;
  toastListeners.forEach((fn) => fn(payload));
}

export const ToastViewport: React.FC = () => {
  const [items, setItems] = useState<ToastRecord[]>([]);

  useEffect(() => {
    const timers = new Map<number, number>();
    const onToast: ToastListener = (payload) => {
      const id = nextToastSeq++;
      const duration = payload.durationMs ?? (payload.kind === 'error' ? 5000 : 3500);
      setItems((prev) => [...prev.slice(-3), { ...payload, id }]);
      if (!payload.silent) {
        void playNotificationChime(false);
      }
      const tid = window.setTimeout(() => {
        timers.delete(id);
        setItems((prev) => prev.filter((it) => it.id !== id));
      }, duration);
      timers.set(id, tid);
    };
    toastListeners.add(onToast);
    return () => {
      toastListeners.delete(onToast);
      timers.forEach((tid) => window.clearTimeout(tid));
      timers.clear();
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="ledar-toast-stack" role="status" aria-live="polite" data-testid="global-toast-stack">
      {items.map((item) => {
        const Icon =
          item.kind === 'success'
            ? CheckCircle2
            : item.kind === 'error'
            ? AlertCircle
            : item.kind === 'warning'
            ? AlertTriangle
            : Info;
        return (
          <div
            key={item.id}
            className={`ledar-toast ledar-toast-${item.kind}`}
            data-testid={`global-toast-${item.kind}`}
          >
            <span className="ledar-toast-icon" aria-hidden="true">
              <Icon size={18} />
            </span>
            <div className="ledar-toast-body">
              {item.title && <div className="ledar-toast-title">{item.title}</div>}
              <div className="ledar-toast-msg">{item.message}</div>
            </div>
            <button
              type="button"
              className="ledar-toast-close"
              onClick={() => setItems((prev) => prev.filter((it) => it.id !== item.id))}
              aria-label="إغلاق"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
