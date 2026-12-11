import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DamageEventStyle, WeaponId } from '@openoutburst/shared';
import {
  AUDIO_MUTED_STORAGE_KEY,
  AUDIO_VOLUME_STORAGE_KEY,
  AudioEngine,
  DEFAULT_AUDIO_VOLUME,
} from './AudioEngine.js';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('AudioEngine', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('initializes with default volume (0.55) and unmuted state', () => {
    const engine = new AudioEngine({ storage: null });
    expect(engine.getVolume()).toBe(DEFAULT_AUDIO_VOLUME);
    expect(engine.getVolume()).toBe(0.55);
    expect(engine.isMuted()).toBe(false);
    engine.destroy();
  });

  it('clamps volume to [0, 1] and toggles muted state', () => {
    const storage = createMemoryStorage();
    const engine = new AudioEngine({ storage });

    engine.setVolume(-0.4);
    expect(engine.getVolume()).toBe(0);

    engine.setVolume(1.85);
    expect(engine.getVolume()).toBe(1);

    engine.setVolume(Number.NaN);
    expect(engine.getVolume()).toBe(1);

    expect(engine.toggleMuted()).toBe(true);
    expect(engine.isMuted()).toBe(true);

    expect(engine.toggleMuted()).toBe(false);
    expect(engine.isMuted()).toBe(false);

    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);

    engine.destroy();
  });

  it('persists and restores volume and muted state using Storage', () => {
    const storage = createMemoryStorage({
      [AUDIO_VOLUME_STORAGE_KEY]: '0.82',
      [AUDIO_MUTED_STORAGE_KEY]: '1',
    });

    const restored = new AudioEngine({ storage });
    expect(restored.getVolume()).toBeCloseTo(0.82, 3);
    expect(restored.isMuted()).toBe(true);

    restored.setVolume(0.35);
    restored.setMuted(false);
    expect(storage.getItem(AUDIO_VOLUME_STORAGE_KEY)).toBe('0.350');
    expect(storage.getItem(AUDIO_MUTED_STORAGE_KEY)).toBe('0');
    restored.destroy();

    // Also verify reading from globalThis.localStorage when no storage option is passed.
    vi.stubGlobal('localStorage', storage);
    const fromGlobal = new AudioEngine();
    expect(fromGlobal.getVolume()).toBeCloseTo(0.35, 3);
    expect(fromGlobal.isMuted()).toBe(false);

    fromGlobal.setVolume(1.5);
    fromGlobal.setMuted(true);
    expect(storage.getItem(AUDIO_VOLUME_STORAGE_KEY)).toBe('1.000');
    expect(storage.getItem(AUDIO_MUTED_STORAGE_KEY)).toBe('1');
    fromGlobal.destroy();
  });

  it('notifies onChange listeners and supports unsubscribe cleanup', () => {
    const engine = new AudioEngine({ storage: createMemoryStorage() });
    const events: Array<{ volume: number; muted: boolean }> = [];

    const unsubscribe = engine.onChange((state) => {
      events.push(state);
    });

    engine.setVolume(0.75);
    engine.setMuted(true);
    engine.toggleMuted();

    expect(events).toEqual([
      { volume: 0.75, muted: false },
      { volume: 0.75, muted: true },
      { volume: 0.75, muted: false },
    ]);

    unsubscribe();
    engine.setVolume(0.2);
    expect(events).toHaveLength(3);

    engine.destroy();
  });

  it('safely no-ops all SFX playback methods in headless Node without AudioContext', () => {
    const engine = new AudioEngine({ storage: null });
    const weapons: WeaponId[] = [
      'pulse_ar',
      'breacher_shotgun',
      'rail_lance',
      'cryo_plasma',
    ];
    const hitStyles: DamageEventStyle[] = ['normal', 'crit', 'burn', 'pvp', 'heal'];
    const supplyPhases: Array<'announced' | 'landed' | 'claimed'> = [
      'announced',
      'landed',
      'claimed',
    ];

    expect(() => {
      engine.attachUnlockListeners();
      engine.unlock();

      for (const weapon of weapons) {
        engine.playShot(weapon, false);
        engine.playShot(weapon, true);
      }

      for (const style of hitStyles) {
        engine.playHit(style);
      }

      engine.playZombieKill(false);
      engine.playZombieKill(true);
      engine.playExplosion(110);
      engine.playDash();
      engine.playLevelUp();
      engine.playUpgradePick();

      for (const phase of supplyPhases) {
        engine.playSupplyDrop(phase);
      }

      engine.playBossSiren();
      engine.playGraceEnd();
      engine.playDownedHeartbeat();
      engine.playRevive();
      engine.playPlayerHurt();
      engine.playPulseNova();
      engine.playEvolution();
      engine.playTestTone();
      engine.destroy();
    }).not.toThrow();
  });
});
