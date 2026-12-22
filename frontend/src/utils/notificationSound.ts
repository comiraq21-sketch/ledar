const MUTE_KEY = 'ledar_notif_muted';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let unlockBound = false;
let pendingChime = false;
let cachedWavUrl: string | null = null;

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
    if (muted) {
      pendingChime = false;
    }
  } catch {
    // ignore storage errors
  }
}

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Generates a tiny in-memory PCM WAV data URL of an elegant two-tone chime
 * as a universal fallback for browsers/mobile devices when Web Audio is suspended.
 */
function getFallbackChimeWavUrl(): string {
  if (cachedWavUrl) return cachedWavUrl;
  const sampleRate = 22050;
  const durationSec = 0.34;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let s = 0;
    // Note 1: A5 (880Hz) + harmonic E6 (1318.5Hz)
    if (t < 0.18) {
      const env1 = Math.min(1, t / 0.012) * Math.exp(-t * 14);
      s += env1 * (0.65 * Math.sin(2 * Math.PI * 880 * t) + 0.35 * Math.sin(2 * Math.PI * 1318.5 * t));
    }
    // Note 2: D6 (1174.66Hz) + harmonic A6 (1760Hz)
    if (t >= 0.09) {
      const t2 = t - 0.09;
      const env2 = Math.min(1, t2 / 0.012) * Math.exp(-t2 * 11);
      s += env2 * (0.7 * Math.sin(2 * Math.PI * 1174.66 * t2) + 0.3 * Math.sin(2 * Math.PI * 1760 * t2));
    }
    const clamped = Math.max(-1, Math.min(1, s * 0.42));
    view.setInt16(44 + i * 2, Math.floor(clamped * 32767), true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedWavUrl = URL.createObjectURL(blob);
  return cachedWavUrl;
}

/**
 * Unlocks Web Audio on the user's first interaction (pointerdown/keydown/touchstart/click)
 * so asynchronous incoming notification chimes are never silently blocked by autoplay policy.
 */
export function initNotificationAudioUnlock(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        audioUnlocked = true;
        if (pendingChime && !isNotificationSoundMuted()) {
          pendingChime = false;
          void playNotificationChime(false);
        }
      }).catch(() => undefined);
    } else if (ctx && ctx.state === 'running') {
      audioUnlocked = true;
      if (pendingChime && !isNotificationSoundMuted()) {
        pendingChime = false;
        void playNotificationChime(false);
      }
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('click', unlock, { passive: true });
}

export function isAudioUnlocked(): boolean {
  return audioUnlocked || sharedAudioCtx?.state === 'running';
}

/**
 * Plays a crisp, pleasant two-tone glass chime (~320ms).
 * - Respects user's mute preference unless forcePreview=true (used by "Test Sound" button).
 * - Uses unlocked singleton Web Audio API with HTML5 WAV fallback.
 */
export async function playNotificationChime(forcePreview = false): Promise<boolean> {
  if (!forcePreview && isNotificationSoundMuted()) {
    return false;
  }

  // Primary: Web Audio API singleton (cleanest, zero latency)
  const ctx = getAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state === 'running') {
        audioUnlocked = true;
        const now = ctx.currentTime;

        const playNote = (freq: number, harmonic: number, start: number, duration: number, peak: number) => {
          const osc1 = ctx.createOscillator();
          const osc2 = ctx.createOscillator();
          const gain = ctx.createGain();
          osc1.type = 'sine';
          osc2.type = 'triangle';
          osc1.frequency.setValueAtTime(freq, start);
          osc2.frequency.setValueAtTime(harmonic, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.linearRampToValueAtTime(peak, start + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(ctx.destination);
          osc1.start(start);
          osc2.start(start);
          osc1.stop(start + duration + 0.02);
          osc2.stop(start + duration + 0.02);
        };

        playNote(880, 1318.5, now, 0.17, 0.22);
        playNote(1174.66, 1760, now + 0.095, 0.24, 0.24);
        return true;
      }
    } catch {
      // fall through to HTMLAudio fallback
    }
  }

  // Secondary fallback: HTML5 Audio element with synthesized WAV chime
  try {
    const audio = new Audio(getFallbackChimeWavUrl());
    audio.volume = 0.7;
    await audio.play();
    audioUnlocked = true;
    return true;
  } catch {
    if (!forcePreview && !isNotificationSoundMuted()) {
      // Browser blocked autoplay before first user gesture; play once on first interaction
      pendingChime = true;
    }
    return false;
  }
}
