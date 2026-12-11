import type { DamageEventStyle, WeaponId } from '@openoutburst/shared';

export const AUDIO_VOLUME_STORAGE_KEY = 'openoutburst_audio_volume';
export const AUDIO_MUTED_STORAGE_KEY = 'openoutburst_audio_muted';
export const DEFAULT_AUDIO_VOLUME = 0.55;

export interface AudioState {
  volume: number;
  muted: boolean;
}

export type AudioChangeListener = (state: AudioState) => void;

export interface AudioEngineOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

type AudioContextConstructor = typeof AudioContext;

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_AUDIO_VOLUME;
  }
  return Math.min(1, Math.max(0, value));
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function resolveDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted/headless environments.
  }
  return null;
}

function resolveAudioContextCtor(): AudioContextConstructor | null {
  try {
    const scope = globalThis as unknown as {
      AudioContext?: AudioContextConstructor;
      webkitAudioContext?: AudioContextConstructor;
    };
    return scope.AudioContext ?? scope.webkitAudioContext ?? null;
  } catch {
    return null;
  }
}

export class AudioEngine {
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  private readonly listeners = new Set<AudioChangeListener>();
  private readonly lastPlayedAt = new Map<string, number>();

  private volume: number;
  private muted: boolean;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private unlockListenersAttached = false;
  private destroyed = false;

  private readonly handleUserGesture = (): void => {
    this.unlock();
    this.detachUnlockListeners();
  };

  constructor(options?: AudioEngineOptions) {
    this.storage = options && 'storage' in options ? (options.storage ?? null) : resolveDefaultStorage();
    this.volume = this.loadPersistedVolume();
    this.muted = this.loadPersistedMuted();
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) {
      return;
    }
    const clamped = clampVolume(volume);
    if (clamped === this.volume) {
      return;
    }
    this.volume = clamped;
    this.persistVolume(clamped);
    this.syncMasterGain();
    this.emitChange();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    const next = Boolean(muted);
    if (next === this.muted) {
      return;
    }
    this.muted = next;
    this.persistMuted(next);
    this.syncMasterGain();
    this.emitChange();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  onChange(listener: AudioChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  attachUnlockListeners(): void {
    if (this.destroyed || this.unlockListenersAttached || typeof window === 'undefined') {
      return;
    }
    this.unlockListenersAttached = true;
    window.addEventListener('pointerdown', this.handleUserGesture, { once: true, passive: true });
    window.addEventListener('keydown', this.handleUserGesture, { once: true, passive: true });
  }

  unlock(): void {
    if (this.destroyed) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    if (ctx.state === 'suspended') {
      try {
        void ctx.resume().catch(() => {
          // Ignore autoplay rejection until next gesture.
        });
      } catch {
        // Ignore resume errors.
      }
    }
  }

  playShot(weaponId: WeaponId, evolved = false): void {
    if (!this.canPlay(`shot:${weaponId}`, 24)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    switch (weaponId) {
      case 'pulse_ar': {
        if (evolved) {
          // Ricochet Minigun: faster metallic high-energy bark + bright click
          this.playTone(ctx, out, {
            type: 'sawtooth',
            freqStart: this.jitter(340, 0.08),
            freqEnd: this.jitter(130, 0.06),
            duration: 0.07,
            gain: 0.14,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'triangle',
            freqStart: this.jitter(1250, 0.09),
            freqEnd: 460,
            duration: 0.025,
            gain: 0.1,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'bandpass',
            freqStart: this.jitter(3200, 0.12),
            q: 2.2,
            duration: 0.032,
            gain: 0.11,
            startTime: t,
          });
        } else {
          // Pulse AR: tight punchy triangle+square snap + short filtered noise pop
          this.playTone(ctx, out, {
            type: 'triangle',
            freqStart: this.jitter(260, 0.07),
            freqEnd: this.jitter(95, 0.05),
            duration: 0.075,
            gain: 0.17,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'square',
            freqStart: this.jitter(220, 0.07),
            freqEnd: 88,
            duration: 0.05,
            gain: 0.07,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'bandpass',
            freqStart: this.jitter(2200, 0.1),
            q: 1.6,
            duration: 0.035,
            gain: 0.09,
            startTime: t,
          });
        }
        break;
      }

      case 'breacher_shotgun': {
        if (evolved) {
          // Hellfire Dragon's Breath: deeper sub-boom + roaring low-pass flame whoosh
          this.playTone(ctx, out, {
            type: 'sine',
            freqStart: this.jitter(115, 0.06),
            freqEnd: 30,
            duration: 0.22,
            gain: 0.3,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'sawtooth',
            freqStart: this.jitter(165, 0.07),
            freqEnd: 44,
            duration: 0.14,
            gain: 0.14,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'lowpass',
            freqStart: this.jitter(2400, 0.1),
            freqEnd: 380,
            q: 0.9,
            duration: 0.26,
            gain: 0.24,
            startTime: t,
          });
        } else {
          // Breacher Shotgun: heavy low-end punch + wide bandpass noise blast
          this.playTone(ctx, out, {
            type: 'sine',
            freqStart: this.jitter(130, 0.06),
            freqEnd: 38,
            duration: 0.16,
            gain: 0.26,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'triangle',
            freqStart: this.jitter(190, 0.08),
            freqEnd: 52,
            duration: 0.1,
            gain: 0.14,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'bandpass',
            freqStart: this.jitter(1400, 0.1),
            freqEnd: 520,
            q: 0.7,
            duration: 0.15,
            gain: 0.22,
            startTime: t,
          });
        }
        break;
      }

      case 'rail_lance': {
        if (evolved) {
          // Storm-Chain Railgun: layered electric thunder crack + harmonic buzz
          this.playTone(ctx, out, {
            type: 'sawtooth',
            freqStart: this.jitter(1280, 0.06),
            freqEnd: 210,
            duration: 0.2,
            gain: 0.2,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'square',
            freqStart: this.jitter(640, 0.06),
            freqEnd: 92,
            duration: 0.24,
            gain: 0.11,
            startTime: t + 0.01,
          });
          this.playTone(ctx, out, {
            type: 'sine',
            freqStart: 120,
            freqEnd: 36,
            duration: 0.26,
            gain: 0.22,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'highpass',
            freqStart: 2400,
            q: 1.2,
            duration: 0.16,
            gain: 0.18,
            startTime: t,
          });
        } else {
          // Rail Lance: crisp high-voltage crack + high-pass snap
          this.playTone(ctx, out, {
            type: 'sawtooth',
            freqStart: this.jitter(980, 0.06),
            freqEnd: 240,
            duration: 0.15,
            gain: 0.19,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'highpass',
            freqStart: this.jitter(2800, 0.08),
            q: 1.4,
            duration: 0.075,
            gain: 0.16,
            startTime: t,
          });
        }
        break;
      }

      case 'cryo_plasma': {
        if (evolved) {
          // Bio-Nova Projector: resonant pulsing cryo-chord burst
          const root = this.jitter(360, 0.05);
          this.playTone(ctx, out, {
            type: 'sine',
            freqStart: root,
            freqEnd: root * 0.72,
            duration: 0.16,
            gain: 0.15,
            startTime: t,
          });
          this.playTone(ctx, out, {
            type: 'triangle',
            freqStart: root * 1.5,
            freqEnd: root * 1.12,
            duration: 0.15,
            gain: 0.1,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'bandpass',
            freqStart: 1900,
            freqEnd: 850,
            q: 3.5,
            duration: 0.14,
            gain: 0.12,
            startTime: t,
          });
        } else {
          // Cryo-Plasma Thrower: bubbly FM/bandpass sizzle sweep
          this.playFmTone(ctx, out, {
            carrierStart: this.jitter(480, 0.08),
            carrierEnd: this.jitter(260, 0.08),
            modFreq: this.jitter(46, 0.15),
            modDepth: 110,
            duration: 0.11,
            gain: 0.14,
            startTime: t,
          });
          this.playNoise(ctx, out, {
            filterType: 'bandpass',
            freqStart: this.jitter(2600, 0.12),
            freqEnd: 1100,
            q: 4.0,
            duration: 0.09,
            gain: 0.09,
            startTime: t,
          });
        }
        break;
      }
    }
  }

  playHit(style: DamageEventStyle): void {
    if (!this.canPlay(`hit:${style}`, 35)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    switch (style) {
      case 'normal':
        this.playTone(ctx, out, {
          type: 'sine',
          freqStart: this.jitter(155, 0.12),
          freqEnd: 65,
          duration: 0.055,
          gain: 0.11,
          startTime: t,
        });
        this.playNoise(ctx, out, {
          filterType: 'lowpass',
          freqStart: 950,
          q: 1.0,
          duration: 0.04,
          gain: 0.07,
          startTime: t,
        });
        break;

      case 'crit':
        this.playTone(ctx, out, {
          type: 'triangle',
          freqStart: this.jitter(1320, 0.08),
          freqEnd: 740,
          duration: 0.07,
          gain: 0.13,
          startTime: t,
        });
        this.playTone(ctx, out, {
          type: 'sine',
          freqStart: this.jitter(2200, 0.08),
          freqEnd: 1480,
          duration: 0.06,
          gain: 0.08,
          startTime: t,
        });
        break;

      case 'burn':
        this.playNoise(ctx, out, {
          filterType: 'bandpass',
          freqStart: this.jitter(3600, 0.15),
          q: 2.8,
          duration: 0.055,
          gain: 0.07,
          startTime: t,
        });
        break;

      case 'pvp':
        this.playTone(ctx, out, {
          type: 'square',
          freqStart: this.jitter(1680, 0.06),
          freqEnd: 920,
          duration: 0.04,
          gain: 0.11,
          startTime: t,
        });
        break;

      case 'heal':
        this.playTone(ctx, out, {
          type: 'sine',
          freqStart: 587.33,
          freqEnd: 880,
          duration: 0.14,
          gain: 0.1,
          startTime: t,
        });
        break;
    }
  }

  playZombieKill(isBloater = false): void {
    if (!this.canPlay('zombie_kill', 45)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    if (isBloater) {
      this.playTone(ctx, out, {
        type: 'sine',
        freqStart: this.jitter(130, 0.08),
        freqEnd: 34,
        duration: 0.28,
        gain: 0.25,
        startTime: t,
      });
      this.playNoise(ctx, out, {
        filterType: 'bandpass',
        freqStart: 920,
        freqEnd: 260,
        q: 2.2,
        duration: 0.22,
        gain: 0.2,
        startTime: t,
      });
    } else {
      this.playTone(ctx, out, {
        type: 'triangle',
        freqStart: this.jitter(220, 0.12),
        freqEnd: 72,
        duration: 0.085,
        gain: 0.13,
        startTime: t,
      });
      this.playNoise(ctx, out, {
        filterType: 'bandpass',
        freqStart: this.jitter(1200, 0.15),
        freqEnd: 420,
        q: 1.8,
        duration: 0.075,
        gain: 0.11,
        startTime: t,
      });
    }
  }

  playExplosion(radius = 80): void {
    if (!this.canPlay('explosion', 65)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;
    const scale = Math.min(1.4, Math.max(0.75, radius / 90));

    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: this.jitter(110, 0.07),
      freqEnd: 26,
      duration: 0.34 * scale,
      gain: 0.28 * Math.min(1.15, scale),
      startTime: t,
    });
    this.playNoise(ctx, out, {
      filterType: 'lowpass',
      freqStart: 1600,
      freqEnd: 180,
      q: 0.8,
      duration: 0.36 * scale,
      gain: 0.24 * Math.min(1.15, scale),
      startTime: t,
    });
  }

  playDash(): void {
    if (!this.canPlay('dash', 90)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    this.playNoise(ctx, out, {
      filterType: 'highpass',
      freqStart: 900,
      freqEnd: 3200,
      q: 1.1,
      duration: 0.16,
      gain: 0.15,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: this.jitter(280, 0.05),
      freqEnd: 780,
      duration: 0.15,
      gain: 0.12,
      startTime: t,
    });
  }

  playLevelUp(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;
    // C5 -> E5 -> G5 -> B5
    const notes = [523.25, 659.25, 783.99, 987.77];
    notes.forEach((freq, idx) => {
      const start = t + idx * 0.065;
      this.playTone(ctx, out, {
        type: 'triangle',
        freqStart: freq,
        freqEnd: freq,
        duration: idx === notes.length - 1 ? 0.26 : 0.12,
        gain: 0.14,
        startTime: start,
      });
      this.playTone(ctx, out, {
        type: 'sine',
        freqStart: freq * 2,
        freqEnd: freq * 2,
        duration: 0.1,
        gain: 0.05,
        startTime: start,
      });
    });
  }

  playUpgradePick(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    // Tactile mechanical click + short pleasant confirmation tone
    this.playNoise(ctx, out, {
      filterType: 'highpass',
      freqStart: 2400,
      q: 1.6,
      duration: 0.022,
      gain: 0.1,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'triangle',
      freqStart: 587.33,
      freqEnd: 587.33,
      duration: 0.075,
      gain: 0.13,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: 880,
      freqEnd: 880,
      duration: 0.14,
      gain: 0.14,
      startTime: t + 0.05,
    });
  }

  playSupplyDrop(phase: 'announced' | 'landed' | 'claimed'): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    switch (phase) {
      case 'announced':
        for (let i = 0; i < 2; i += 1) {
          const start = t + i * 0.22;
          this.playTone(ctx, out, {
            type: 'sawtooth',
            freqStart: 440,
            freqEnd: 554.37,
            duration: 0.16,
            gain: 0.12,
            startTime: start,
          });
          this.playTone(ctx, out, {
            type: 'sine',
            freqStart: 880,
            freqEnd: 880,
            duration: 0.16,
            gain: 0.08,
            startTime: start,
          });
        }
        break;

      case 'landed':
        this.playTone(ctx, out, {
          type: 'sine',
          freqStart: 120,
          freqEnd: 32,
          duration: 0.34,
          gain: 0.28,
          startTime: t,
        });
        this.playTone(ctx, out, {
          type: 'square',
          freqStart: 240,
          freqEnd: 85,
          duration: 0.16,
          gain: 0.1,
          startTime: t,
        });
        this.playNoise(ctx, out, {
          filterType: 'bandpass',
          freqStart: 900,
          freqEnd: 220,
          q: 1.5,
          duration: 0.24,
          gain: 0.2,
          startTime: t,
        });
        break;

      case 'claimed':
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
          this.playTone(ctx, out, {
            type: 'triangle',
            freqStart: freq,
            freqEnd: freq,
            duration: 0.32,
            gain: 0.11,
            startTime: t + idx * 0.04,
          });
        });
        break;
    }
  }

  playBossSiren(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';

    oscA.frequency.setValueAtTime(190, t);
    oscA.frequency.linearRampToValueAtTime(420, t + 0.55);
    oscA.frequency.linearRampToValueAtTime(175, t + 1.15);

    oscB.frequency.setValueAtTime(194, t);
    oscB.frequency.linearRampToValueAtTime(428, t + 0.55);
    oscB.frequency.linearRampToValueAtTime(179, t + 1.15);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, t);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.12);
    gain.gain.setValueAtTime(0.14, t + 0.85);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    oscA.start(t);
    oscB.start(t);
    oscA.stop(t + 1.22);
    oscB.stop(t + 1.22);
  }

  playGraceEnd(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    for (let i = 0; i < 2; i += 1) {
      const start = t + i * 0.24;
      this.playTone(ctx, out, {
        type: 'sawtooth',
        freqStart: 293.66,
        freqEnd: 277.18,
        duration: 0.18,
        gain: 0.14,
        startTime: start,
      });
      this.playTone(ctx, out, {
        type: 'square',
        freqStart: 440,
        freqEnd: 415.3,
        duration: 0.18,
        gain: 0.08,
        startTime: start,
      });
    }
  }

  playDownedHeartbeat(): void {
    if (!this.canPlay('downed_heartbeat', 900)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: 58,
      freqEnd: 40,
      duration: 0.12,
      gain: 0.22,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: 55,
      freqEnd: 38,
      duration: 0.14,
      gain: 0.18,
      startTime: t + 0.16,
    });
  }

  playRevive(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    const notes = [440, 554.37, 659.25];
    notes.forEach((freq, idx) => {
      this.playTone(ctx, out, {
        type: 'sine',
        freqStart: freq,
        freqEnd: freq,
        duration: idx === notes.length - 1 ? 0.28 : 0.14,
        gain: 0.14,
        startTime: t + idx * 0.08,
      });
    });
  }

  playPlayerHurt(): void {
    if (!this.canPlay('player_hurt', 120)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: this.jitter(140, 0.08),
      freqEnd: 42,
      duration: 0.14,
      gain: 0.22,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'sawtooth',
      freqStart: 195,
      freqEnd: 110,
      duration: 0.09,
      gain: 0.09,
      startTime: t,
    });
  }

  playPulseNova(): void {
    if (!this.canPlay('pulse_nova', 120)) {
      return;
    }
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    this.playTone(ctx, out, {
      type: 'sawtooth',
      freqStart: this.jitter(620, 0.06),
      freqEnd: 120,
      duration: 0.24,
      gain: 0.15,
      startTime: t,
    });
    this.playTone(ctx, out, {
      type: 'sine',
      freqStart: 180,
      freqEnd: 720,
      duration: 0.22,
      gain: 0.11,
      startTime: t,
    });
  }

  playEvolution(): void {
    const audio = this.getReadyAudio();
    if (!audio) {
      return;
    }
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    fanfare.forEach((freq, idx) => {
      const start = t + idx * 0.075;
      const isLast = idx === fanfare.length - 1;
      this.playTone(ctx, out, {
        type: 'sawtooth',
        freqStart: freq,
        freqEnd: freq,
        duration: isLast ? 0.42 : 0.15,
        gain: 0.11,
        startTime: start,
      });
      this.playTone(ctx, out, {
        type: 'triangle',
        freqStart: freq * 0.5,
        freqEnd: freq * 0.5,
        duration: isLast ? 0.44 : 0.16,
        gain: 0.12,
        startTime: start,
      });
    });
  }

  playTestTone(): void {
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) {
      return;
    }
    if (ctx.state === 'running') {
      this.playUpgradePick();
      return;
    }
    if (ctx.state === 'suspended') {
      try {
        void ctx
          .resume()
          .then(() => {
            if (!this.destroyed && this.ctx?.state === 'running') {
              this.playUpgradePick();
            }
          })
          .catch(() => {
            // Ignore resume rejections.
          });
      } catch {
        // Ignore resume errors.
      }
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.detachUnlockListeners();
    this.listeners.clear();
    this.lastPlayedAt.clear();

    if (this.ctx) {
      const current = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
      try {
        if (current.state !== 'closed') {
          void current.close().catch(() => {
            // Ignore close errors.
          });
        }
      } catch {
        // Ignore close errors.
      }
    }
  }

  private detachUnlockListeners(): void {
    if (!this.unlockListenersAttached || typeof window === 'undefined') {
      return;
    }
    this.unlockListenersAttached = false;
    window.removeEventListener('pointerdown', this.handleUserGesture);
    window.removeEventListener('keydown', this.handleUserGesture);
  }

  private canPlay(key: string, minGapMs: number): boolean {
    const now = nowMs();
    const prev = this.lastPlayedAt.get(key);
    if (prev !== undefined && now - prev < minGapMs) {
      return false;
    }
    this.lastPlayedAt.set(key, now);
    return true;
  }

  private jitter(base: number, pct: number): number {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  private getReadyAudio(): { ctx: AudioContext; out: GainNode } | null {
    if (this.destroyed || this.muted || this.volume <= 0) {
      return null;
    }
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      return null;
    }
    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();

      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      masterGain.gain.value = this.muted ? 0 : this.volume;
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      return ctx;
    } catch {
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
      return null;
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = Math.max(8000, Math.floor(ctx.sampleRate || 44100));
    const buffer = ctx.createBuffer(1, sampleRate, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private syncMasterGain(): void {
    if (!this.masterGain || !this.ctx || this.ctx.state === 'closed') {
      return;
    }
    const target = this.muted ? 0 : this.volume;
    try {
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    } catch {
      this.masterGain.gain.value = target;
    }
  }

  private playTone(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      type: OscillatorType;
      freqStart: number;
      freqEnd: number;
      duration: number;
      gain: number;
      startTime: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const endTime = opts.startTime + Math.max(0.01, opts.duration);

    osc.type = opts.type;
    osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), opts.startTime);
    if (opts.freqEnd !== opts.freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), endTime);
    }

    env.gain.setValueAtTime(0.0001, opts.startTime);
    env.gain.linearRampToValueAtTime(Math.max(0.001, opts.gain), opts.startTime + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);

    osc.connect(env);
    env.connect(out);
    osc.start(opts.startTime);
    osc.stop(endTime + 0.01);
  }

  private playFmTone(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      carrierStart: number;
      carrierEnd: number;
      modFreq: number;
      modDepth: number;
      duration: number;
      gain: number;
      startTime: number;
    },
  ): void {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();
    const endTime = opts.startTime + Math.max(0.01, opts.duration);

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(Math.max(20, opts.carrierStart), opts.startTime);
    carrier.frequency.exponentialRampToValueAtTime(Math.max(20, opts.carrierEnd), endTime);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(Math.max(1, opts.modFreq), opts.startTime);
    modGain.gain.setValueAtTime(opts.modDepth, opts.startTime);

    env.gain.setValueAtTime(0.0001, opts.startTime);
    env.gain.linearRampToValueAtTime(Math.max(0.001, opts.gain), opts.startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(out);

    mod.start(opts.startTime);
    carrier.start(opts.startTime);
    mod.stop(endTime + 0.01);
    carrier.stop(endTime + 0.01);
  }

  private playNoise(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q: number;
      duration: number;
      gain: number;
      startTime: number;
    },
  ): void {
    if (!this.noiseBuffer) {
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.Q.setValueAtTime(opts.q, opts.startTime);
    const endTime = opts.startTime + Math.max(0.01, opts.duration);
    filter.frequency.setValueAtTime(Math.max(40, opts.freqStart), opts.startTime);
    if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.freqEnd), endTime);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, opts.startTime);
    env.gain.linearRampToValueAtTime(Math.max(0.001, opts.gain), opts.startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);

    src.connect(filter);
    filter.connect(env);
    env.connect(out);
    src.start(opts.startTime);
    src.stop(endTime + 0.01);
  }

  private loadPersistedVolume(): number {
    if (!this.storage) {
      return DEFAULT_AUDIO_VOLUME;
    }
    try {
      const raw = this.storage.getItem(AUDIO_VOLUME_STORAGE_KEY);
      if (raw === null || raw.trim().length === 0) {
        return DEFAULT_AUDIO_VOLUME;
      }
      const parsed = Number(raw);
      return clampVolume(parsed);
    } catch {
      return DEFAULT_AUDIO_VOLUME;
    }
  }

  private loadPersistedMuted(): boolean {
    if (!this.storage) {
      return false;
    }
    try {
      return this.storage.getItem(AUDIO_MUTED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private persistVolume(volume: number): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(AUDIO_VOLUME_STORAGE_KEY, volume.toFixed(3));
    } catch {
      // Ignore storage quota/security errors.
    }
  }

  private persistMuted(muted: boolean): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(AUDIO_MUTED_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore storage quota/security errors.
    }
  }

  private emitChange(): void {
    const state: AudioState = {
      volume: this.volume,
      muted: this.muted,
    };
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
