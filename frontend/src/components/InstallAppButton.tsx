import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

// Module-level store so beforeinstallprompt fired during the 5.5s splash screen is NEVER missed
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalInstalled = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return Boolean(mq || iosStandalone);
}

if (typeof window !== 'undefined') {
  globalInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    globalInstalled = false;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    globalDeferredPrompt = null;
    globalInstalled = true;
    notifyListeners();
  });

  window.matchMedia?.('(display-mode: standalone)')?.addEventListener?.('change', (ev) => {
    if (ev.matches) {
      globalDeferredPrompt = null;
      globalInstalled = true;
      notifyListeners();
    }
  });
}

export function usePwaInstall() {
  const [canInstall, setCanInstall] = useState<boolean>(
    () => Boolean(globalDeferredPrompt) && !globalInstalled && !detectStandalone()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => globalInstalled || detectStandalone());
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const sync = () => {
      const standalone = detectStandalone();
      setIsInstalled(globalInstalled || standalone);
      setCanInstall(Boolean(globalDeferredPrompt) && !globalInstalled && !standalone);
    };
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const triggerInstall = async () => {
    const promptEvt = globalDeferredPrompt;
    if (!promptEvt || installing) return;
    setInstalling(true);
    try {
      await promptEvt.prompt();
      const choice = await promptEvt.userChoice;
      if (choice.outcome === 'accepted') {
        globalDeferredPrompt = null;
        globalInstalled = true;
        notifyListeners();
      }
    } catch {
      // user dismissed or browser declined
    } finally {
      setInstalling(false);
    }
  };

  return { canInstall, isInstalled, installing, triggerInstall };
}

export const InstallAppButton: React.FC = () => {
  const { t } = useI18n();
  const { canInstall, installing, triggerInstall } = usePwaInstall();

  if (!canInstall) return null;

  return (
    <button
      type="button"
      className="pwa-install-btn"
      onClick={() => void triggerInstall()}
      disabled={installing}
      title={t('pwa.installTooltip')}
      aria-label={t('pwa.installApp')}
      data-testid="pwa-install-btn"
    >
      <Download size={15} />
      <span className="pwa-install-btn-label">{t('pwa.installApp')}</span>
    </button>
  );
};
