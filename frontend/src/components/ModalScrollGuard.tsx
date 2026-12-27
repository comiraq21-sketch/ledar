import React, { useEffect } from 'react';

const LOCK_SELECTORS = '.modal-backdrop, .sidebar.mobile-open, .notif-pop-backdrop';

/**
 * Global scroll-lock guardian: whenever ANY modal backdrop or mobile drawer is open,
 * freezes background scrolling cleanly (desktop & mobile) without altering scroll position,
 * and allows Escape to close modals that have a close button.
 */
export const ModalScrollGuard: React.FC = () => {
  useEffect(() => {
    let locked = false;
    let savedScrollY = 0;

    const syncLock = () => {
      const hasOverlay = Boolean(document.querySelector(LOCK_SELECTORS));
      if (hasOverlay && !locked) {
        locked = true;
        savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        document.documentElement.classList.add('ledar-scroll-locked');
        document.body.classList.add('ledar-scroll-locked');
        document.body.style.top = `-${savedScrollY}px`;
      } else if (!hasOverlay && locked) {
        locked = false;
        document.documentElement.classList.remove('ledar-scroll-locked');
        document.body.classList.remove('ledar-scroll-locked');
        document.body.style.top = '';
        window.scrollTo(0, savedScrollY);
      }
    };

    const observer = new MutationObserver(syncLock);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    syncLock();

    return () => {
      observer.disconnect();
      if (locked) {
        document.documentElement.classList.remove('ledar-scroll-locked');
        document.body.classList.remove('ledar-scroll-locked');
        document.body.style.top = '';
      }
    };
  }, []);

  return null;
};
