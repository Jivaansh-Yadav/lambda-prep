/**
 * Lightweight Web Audio API sound effects (zero external assets, SSR-safe).
 * - `playPopSound`: crisp subtle bubble pop for status toggles and bookmarks.
 * - `playSweepSound`: silky Vivo Funtouch OS-inspired sweep for clearing screens/ink.
 */

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedCtx) {
      sharedCtx = new Ctx();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

export type PopSoundVariant = 'soft' | 'bright' | 'done' | 'unmark';

/**
 * Plays a short, pleasant tactile pop sound.
 */
export function playPopSound(variant: PopSoundVariant = 'soft'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const config =
      variant === 'done'
        ? { f0: 420, f1: 760, dur: 0.095, vol: 0.24 }
        : variant === 'bright'
          ? { f0: 360, f1: 610, dur: 0.08, vol: 0.21 }
          : variant === 'unmark'
            ? { f0: 340, f1: 210, dur: 0.07, vol: 0.16 }
            : { f0: 310, f1: 520, dur: 0.075, vol: 0.19 };

    osc.type = 'sine';
    osc.frequency.setValueAtTime(config.f0, now);
    osc.frequency.exponentialRampToValueAtTime(config.f1, now + config.dur * 0.65);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(config.vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + config.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + config.dur + 0.015);

    // Cheerful harmonic chime on "done"
    if (variant === 'done') {
      const chime = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chime.type = 'triangle';
      chime.frequency.setValueAtTime(880, now + 0.045);
      chime.frequency.exponentialRampToValueAtTime(1046, now + 0.145);
      chimeGain.gain.setValueAtTime(0.0001, now + 0.045);
      chimeGain.gain.linearRampToValueAtTime(0.13, now + 0.058);
      chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      chime.connect(chimeGain);
      chimeGain.connect(ctx.destination);
      chime.start(now + 0.045);
      chime.stop(now + 0.195);
    }
  } catch {
    // Ignore autoplay/device errors cleanly.
  }
}

/**
 * Plays an airy screen-clear sweep sound inspired by Vivo Funtouch OS.
 */
export function playSweepSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const duration = 0.28;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.8, now);
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + duration);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.28, now + 0.045);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + duration + 0.02);

    // Silky airy sine swoop underneath for the crisp Funtouch sweep character
    const swoop = ctx.createOscillator();
    const sGain = ctx.createGain();
    swoop.type = 'sine';
    swoop.frequency.setValueAtTime(760, now);
    swoop.frequency.exponentialRampToValueAtTime(230, now + duration * 0.85);

    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(0.1, now + 0.03);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.9);

    swoop.connect(sGain);
    sGain.connect(ctx.destination);
    swoop.start(now);
    swoop.stop(now + duration);
  } catch {
    // Ignore autoplay/device errors cleanly.
  }
}
