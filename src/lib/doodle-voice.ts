import type { DoodleId } from '@/lib/footer-doodles';
import { isDoodleAudioMuted, isTabUnfocused } from '@/lib/doodle-prefs';

const BASE_PITCH: Record<DoodleId, number> = {
  pencil: 640,
  eraser: 560,
  trophy: 720,
  ruler: 510,
};

/**
 * Lightweight Web Audio synthesizer for playful cartoon sounds:
 * - Plumpy bouncy cartoon footsteps
 * - Rapid gibberish cursing bursts during fights ($@#%!)
 * - Dramatic, authoritative layered Fliky "GRR!" growl (not a single flat buzz!)
 * - Trampoline boing, ramp whoosh, toy blaster pew, pretend-death bonk, and header laser zap!
 */
export class DoodleVoiceEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private currentVolume = 0;
  private lastChirpAt = 0;
  private lastFootstepAt = 0;
  private disposed = false;
  private detachFocusListeners: (() => void) | null = null;

  constructor() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const muteIfUnfocused = () => {
      if (isDoodleAudioMuted()) {
        this.stopAll();
      }
    };
    const onBlur = () => {
      this.stopAll();
    };
    const onFocus = () => {
      if (!isDoodleAudioMuted() && this.ctx?.state === 'suspended' && this.currentVolume > 0.01) {
        void this.ctx.resume().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', muteIfUnfocused);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onBlur);
    window.addEventListener('focus', onFocus);
    this.detachFocusListeners = () => {
      document.removeEventListener('visibilitychange', muteIfUnfocused);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }

  unlock(): void {
    if (this.disposed || typeof window === 'undefined') return;
    if (isDoodleAudioMuted()) return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        this.ctx = new AudioCtor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0;
        this.masterGain.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  /** Smoothly ramps master volume (0 = fully muted, 1 = full proximity volume). */
  setVolume(target: number): void {
    if (isDoodleAudioMuted()) {
      this.stopAll();
      return;
    }
    const clamped = Math.max(0, Math.min(1, target));
    this.currentVolume = clamped;
    if (!this.ctx || !this.masterGain) return;
    if (clamped > 0.01 && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    const gainValue = clamped * 0.22;
    this.masterGain.gain.setTargetAtTime(gainValue, now, clamped < 0.02 ? 0.06 : 0.06);
  }

  /** Immediately silences all doodle sounds (used when scrolled above footer or tab loses focus). */
  stopAll(): void {
    this.currentVolume = 0;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0, now);
    if (isTabUnfocused() && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  /** Forces an audible burst (for mobile taps, Fliky laser, or dramatic grr). */
  private ensureAudibleBurst(minGain = 0.22): number | null {
    if (isDoodleAudioMuted()) return null;
    if (this.disposed || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return null;
    const targetGain = Math.max(this.currentVolume * 0.22, minGain * 0.22);
    if (targetGain > this.masterGain.gain.value) {
      this.masterGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.02);
    }
    return this.ctx.currentTime;
  }

  /** Plumpy, rubbery cartoony footstep ("bloop-plop!"). */
  playFootstep(id: DoodleId): void {
    if (isDoodleAudioMuted()) return;
    if (this.disposed || this.currentVolume < 0.05) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastFootstepAt < 95) return;
    this.lastFootstepAt = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const base = BASE_PITCH[id] * 0.34;
    const jitter = 0.9 + Math.random() * 0.22;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(base * 1.38 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.62 * jitter, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(base * 0.92 * jitter, now + 0.085);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.45, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Emits cute gibberish chirp — OR rapid comic cursing babble during wild fights! */
  maybeChirp(
    id: DoodleId,
    mode: 'calm' | 'happy' | 'wild' | 'sleepy' | 'scolded' | 'dead',
    force = false,
  ): void {
    if (isDoodleAudioMuted()) return;
    if (this.disposed) return;
    if (!force && this.currentVolume < 0.04) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    const nowMs = performance.now();
    const minInterval =
      mode === 'wild' ? 190 : mode === 'happy' ? 220 : mode === 'sleepy' ? 950 : 340;
    if (!force && nowMs - this.lastChirpAt < minInterval) return;
    this.lastChirpAt = nowMs;

    if (force) this.ensureAudibleBurst(0.85);
    const now = this.ctx.currentTime;
    const base = BASE_PITCH[id];

    // Funny rapid multi-syllable cursing gibberish for fights!
    if (mode === 'wild') {
      const syllables = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < syllables; i += 1) {
        const t = now + i * 0.068;
        const osc = this.ctx.createOscillator();
        const mod = this.ctx.createOscillator();
        const modGain = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();
        const env = this.ctx.createGain();

        const f0 = base * (0.95 + Math.random() * 0.55);
        const f1 = f0 * (Math.random() < 0.5 ? 1.55 : 0.68);
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(Math.max(180, f1), t + 0.056);

        mod.type = 'square';
        mod.frequency.value = 34 + Math.random() * 18;
        modGain.gain.value = 65;
        mod.connect(modGain);
        modGain.connect(osc.frequency);

        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(980 + Math.random() * 900, t);
        filter.Q.value = 2.8;

        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.72, t + 0.01);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.062);

        osc.connect(filter);
        filter.connect(env);
        env.connect(this.masterGain);
        osc.start(t);
        mod.start(t);
        osc.stop(t + 0.07);
        mod.stop(t + 0.07);
      }
      return;
    }

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const randShift = 0.9 + Math.random() * 0.28;
    const startFreq =
      mode === 'sleepy'
        ? base * 0.58 * randShift
        : mode === 'scolded'
          ? base * 0.72 * randShift
          : mode === 'dead'
            ? base * 0.9 * randShift
            : base * randShift;
    const endFreq =
      mode === 'happy'
        ? startFreq * 1.42
        : mode === 'sleepy'
          ? startFreq * 0.76
          : mode === 'dead'
            ? startFreq * 0.42
            : startFreq * (Math.random() < 0.5 ? 1.24 : 0.84);
    const dur = mode === 'sleepy' ? 0.22 : mode === 'dead' ? 0.26 : 0.11;

    osc.type = mode === 'dead' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(120, endFreq), now + dur);

    const peak = mode === 'sleepy' ? 0.35 : 0.72;
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /** Bouncy springy trampoline BOING! */
  playBoing(): void {
    if (this.disposed || this.currentVolume < 0.04 || isDoodleAudioMuted()) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    const env = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.34);

    lfo.type = 'sine';
    lfo.frequency.value = 18;
    lfoGain.gain.value = 38;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.75, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.38);
    lfo.stop(now + 0.38);
  }

  /** Zippy skate ramp whoosh! */
  playRampWhoosh(): void {
    if (this.disposed || this.currentVolume < 0.04 || isDoodleAudioMuted()) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(300, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.2);
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.45, now + 0.03);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  /** Playful foam toy blaster "pew-pew!" */
  playToyPew(): void {
    if (this.disposed || this.currentVolume < 0.04 || isDoodleAudioMuted()) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.11);
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.48, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /** Comedic cartoon dizzy tumble sound when hit by foam dart! */
  playPretendDie(): void {
    if (this.disposed || this.currentVolume < 0.04 || isDoodleAudioMuted()) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.26);
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.58, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  /**
   * Dramatic, authoritative cartoon boss growl for Fliky!
   * Layered low chord + snarling formant-filtered roar + subtle echo tail + warning sting.
   */
  playFlikyGrr(dramatic = false): void {
    const now = this.ensureAudibleBurst(dramatic ? 0.95 : 0.78);
    if (now === null || !this.ctx || !this.masterGain) return;

    const dur = dramatic ? 0.76 : 0.58;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(dramatic ? 620 : 560, now);
    filter.frequency.linearRampToValueAtTime(340, now + dur);
    filter.Q.value = 1.6;

    const growlBus = this.ctx.createGain();
    growlBus.gain.setValueAtTime(0.001, now);
    growlBus.gain.linearRampToValueAtTime(dramatic ? 1.15 : 0.92, now + 0.055);
    growlBus.gain.setValueAtTime(dramatic ? 1.0 : 0.82, now + dur * 0.65);
    growlBus.gain.exponentialRampToValueAtTime(0.001, now + dur);

    // Subtle dramatic echo feedback
    const delay = this.ctx.createDelay();
    delay.delayTime.value = 0.085;
    const echoGain = this.ctx.createGain();
    echoGain.gain.value = 0.28;

    filter.connect(growlBus);
    growlBus.connect(this.masterGain);
    growlBus.connect(delay);
    delay.connect(echoGain);
    echoGain.connect(this.masterGain);

    // Layered dual detuned sawtooth roar + sub punch
    const freqs = dramatic ? [118, 176.5, 59] : [132, 198, 66];
    const snarl = this.ctx.createOscillator();
    const snarlGain = this.ctx.createGain();
    snarl.type = 'triangle';
    snarl.frequency.value = dramatic ? 34 : 30;
    snarlGain.gain.value = dramatic ? 32 : 24;
    snarl.connect(snarlGain);

    const oscs: OscillatorNode[] = [snarl];
    for (let i = 0; i < freqs.length; i += 1) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 2 ? 'sine' : 'sawtooth';
      const base = freqs[i]!;
      osc.frequency.setValueAtTime(base * 1.18, now);
      osc.frequency.exponentialRampToValueAtTime(base * 0.78, now + dur);
      if (i < 2) snarlGain.connect(osc.frequency);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + dur + 0.05);
      oscs.push(osc);
    }
    snarl.start(now);
    snarl.stop(now + dur + 0.05);

    // Authoritative sharp "!" sting right at the start of the growl
    const sting = this.ctx.createOscillator();
    const stingEnv = this.ctx.createGain();
    sting.type = 'triangle';
    sting.frequency.setValueAtTime(dramatic ? 420 : 380, now);
    sting.frequency.exponentialRampToValueAtTime(220, now + 0.14);
    stingEnv.gain.setValueAtTime(0.001, now);
    stingEnv.gain.linearRampToValueAtTime(0.45, now + 0.012);
    stingEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    sting.connect(stingEnv);
    stingEnv.connect(this.masterGain);
    sting.start(now);
    sting.stop(now + 0.18);
  }

  /** Dramatic sci-fi eye-laser beam charge + ZAP + sizzle! */
  playLaserZap(): void {
    const now = this.ensureAudibleBurst(0.85);
    if (now === null || !this.ctx || !this.masterGain) return;

    // Laser beam pitch sweep
    const beam = this.ctx.createOscillator();
    const beamEnv = this.ctx.createGain();
    beam.type = 'sawtooth';
    beam.frequency.setValueAtTime(1950, now);
    beam.frequency.exponentialRampToValueAtTime(185, now + 0.34);

    beamEnv.gain.setValueAtTime(0.001, now);
    beamEnv.gain.linearRampToValueAtTime(0.85, now + 0.015);
    beamEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, now);
    lp.frequency.exponentialRampToValueAtTime(600, now + 0.36);

    beam.connect(lp);
    lp.connect(beamEnv);
    beamEnv.connect(this.masterGain);
    beam.start(now);
    beam.stop(now + 0.4);

    // Quick scorch sizzle noise tail
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.25);
    const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const nEnv = this.ctx.createGain();
    nEnv.gain.setValueAtTime(0.32, now + 0.14);
    nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    noise.connect(hp);
    hp.connect(nEnv);
    nEnv.connect(this.masterGain);
    noise.start(now + 0.14);
    noise.stop(now + 0.44);
  }

  /** Magical cartoon smoke poof + sparkly rising chime when a prop appears! */
  playPropPoof(): void {
    if (this.disposed || this.currentVolume < 0.04 || isDoodleAudioMuted()) return;
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Soft filtered puff noise
    const bufLen = Math.floor(this.ctx.sampleRate * 0.16);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufLen, 1.8);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + 0.16);
    const nEnv = this.ctx.createGain();
    nEnv.gain.setValueAtTime(0.45, now);
    nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    noise.connect(lp);
    lp.connect(nEnv);
    nEnv.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.18);

    // Sparkly rising chime notes
    const notes = [587.3, 880, 1174.6];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.32, t + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  /** Cheeky high-pitched cartoon giggle ("tee-hee-hee!") when dodging Fliky's laser! */
  playDoodleLaugh(id: DoodleId): void {
    const now = this.ensureAudibleBurst(0.75);
    if (now === null || !this.ctx || !this.masterGain) return;
    const base = BASE_PITCH[id] * 1.15;
    for (let i = 0; i < 4; i += 1) {
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      const pitch = base * (1 + i * 0.09);
      osc.frequency.setValueAtTime(pitch * 0.9, t);
      osc.frequency.exponentialRampToValueAtTime(pitch * 1.24, t + 0.05);
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.55, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.075);
    }
  }

  /** Crisp discrete blaster laser SHOT (pew-bzzt!) instead of a continuous beam. */
  playLaserShot(): void {
    this.playLaserZap();
  }

  dispose(): void {
    this.disposed = true;
    this.currentVolume = 0;
    this.detachFocusListeners?.();
    this.detachFocusListeners = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
