const MUTE_KEY = 'ledar_notif_muted';

export function isNotificationSoundMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setNotificationSoundMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

/**
 * Synthesizes a short, elegant, non-intrusive two-tone glass chime (A5 -> D6, ~240ms)
 * via Web Audio API. Zero external audio assets required; respects user mute preference.
 */
export function playNotificationChime(forcePreview = false): boolean {
  if (!forcePreview && isNotificationSoundMuted()) return false;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    };

    playTone(880, now, 0.14, 0.11);
    playTone(1174.66, now + 0.09, 0.18, 0.09);

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 450);
    return true;
  } catch {
    return false;
  }
}
