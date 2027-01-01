import { useEffect, useRef } from 'react';

const EVENT_NAME = 'ledar:data-changed';

export function emitDataChanged(sourcePath = ''): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { sourcePath, at: Date.now() } }));
}

export function useDataSync(onSync: () => void, enabled = true): void {
  const cbRef = useRef(onSync);
  cbRef.current = onSync;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let timer: number | null = null;
    const handler = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        cbRef.current();
      }, 180);
    };
    window.addEventListener(EVENT_NAME, handler);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener(EVENT_NAME, handler);
    };
  }, [enabled]);
}
