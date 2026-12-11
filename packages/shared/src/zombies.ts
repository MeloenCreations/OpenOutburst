import { COLORS } from './constants.js';
import type { BossArchetype, ZombieArchetype } from './types.js';

export interface ZombieDefinition {
  readonly id: ZombieArchetype;
  readonly name: string;
  readonly maxHp: number;
  readonly speed: number;
  readonly radius: number;
  readonly contactDamage: number;
  readonly scorePoints: number;
  readonly xpValue: number;
  readonly color: number;
  readonly accentColor: number;
  /** First Co-op wave where this archetype enters the spawn pool */
  readonly minWave: number;
  readonly spawnWeight: number;
}

export interface BossDefinition {
  readonly id: BossArchetype;
  readonly name: string;
  readonly title: string;
  readonly maxHp: number;
  readonly speed: number;
  readonly radius: number;
  readonly contactDamage: number;
  readonly xpValue: number;
  readonly color: number;
  readonly accentColor: number;
}

export const ZOMBIE_ARCHETYPES: readonly ZombieArchetype[] = [
  'shambler',
  'sprinter',
  'brute',
  'spitter',
  'bloater',
  'mortar_husk',
  'necro_lich',
] as const;

export const BOSS_ARCHETYPES: readonly BossArchetype[] = [
  'broodmother',
  'siege_behemoth',
  'plague_archon',
] as const;

export const ZOMBIE_DEFS: Record<ZombieArchetype, ZombieDefinition> = {
  shambler: {
    id: 'shambler',
    name: 'Shambler',
    maxHp: 46,
    speed: 105,
    radius: 15,
    contactDamage: 12,
    scorePoints: 50,
    xpValue: 12,
    color: 0x3b8c4e,
    accentColor: COLORS.zombieAcidLime,
    minWave: 1,
    spawnWeight: 42,
  },
  sprinter: {
    id: 'sprinter',
    name: 'Sprinter',
    maxHp: 30,
    speed: 195,
    radius: 13,
    contactDamage: 10,
    scorePoints: 75,
    xpValue: 16,
    color: 0x0e7490,
    accentColor: 0x22d3ee,
    minWave: 1,
    spawnWeight: 22,
  },
  brute: {
    id: 'brute',
    name: 'Juggernaut Brute',
    maxHp: 210,
    speed: 82,
    radius: 26,
    contactDamage: 26,
    scorePoints: 200,
    xpValue: 42,
    color: 0x7c2d12,
    accentColor: 0xf97316,
    minWave: 3,
    spawnWeight: 10,
  },
  spitter: {
    id: 'spitter',
    name: 'Acid Spitter',
    maxHp: 56,
    speed: 112,
    radius: 15,
    contactDamage: 10,
    scorePoints: 110,
    xpValue: 24,
    color: 0x3f6212,
    accentColor: COLORS.zombieAcidLime,
    minWave: 2,
    spawnWeight: 18,
  },
  bloater: {
    id: 'bloater',
    name: 'Bloater',
    maxHp: 95,
    speed: 74,
    radius: 22,
    contactDamage: 18,
    scorePoints: 140,
    xpValue: 30,
    color: 0x854d0e,
    accentColor: 0xd9f99d,
    minWave: 2,
    spawnWeight: 14,
  },
  mortar_husk: {
    id: 'mortar_husk',
    name: 'Mortar Husk',
    maxHp: 115,
    speed: 68,
    radius: 21,
    contactDamage: 14,
    scorePoints: 175,
    xpValue: 36,
    color: 0x581c87,
    accentColor: COLORS.zombieNecroViolet,
    minWave: 4,
    spawnWeight: 11,
  },
  necro_lich: {
    id: 'necro_lich',
    name: 'Necro-Lich',
    maxHp: 135,
    speed: 92,
    radius: 18,
    contactDamage: 14,
    scorePoints: 240,
    xpValue: 48,
    color: 0x4c1d95,
    accentColor: 0xe879f9,
    minWave: 4,
    spawnWeight: 9,
  },
};

export const BOSS_DEFS: Record<BossArchetype, BossDefinition> = {
  broodmother: {
    id: 'broodmother',
    name: 'The Broodmother',
    title: 'SWARM MATRIARCH',
    maxHp: 1800,
    speed: 90,
    radius: 46,
    contactDamage: 28,
    xpValue: 260,
    color: 0x166534,
    accentColor: COLORS.zombieAcidLime,
  },
  siege_behemoth: {
    id: 'siege_behemoth',
    name: 'Siege Behemoth',
    title: 'ARMORED JUGGERNAUT',
    maxHp: 2300,
    speed: 84,
    radius: 52,
    contactDamage: 36,
    xpValue: 320,
    color: 0x7c2d12,
    accentColor: 0xf97316,
  },
  plague_archon: {
    id: 'plague_archon',
    name: 'Plague Archon',
    title: 'NECROTIC HARBINGER',
    maxHp: 2050,
    speed: 105,
    radius: 42,
    contactDamage: 26,
    xpValue: 350,
    color: 0x581c87,
    accentColor: COLORS.zombieNecroViolet,
  },
};

export const MINI_BOSS_CANDIDATES: readonly ZombieArchetype[] = [
  'brute',
  'spitter',
  'necro_lich',
] as const;

export const MINI_BOSS_HP_MULTIPLIER = 3.5;
export const MINI_BOSS_RADIUS_MULTIPLIER = 1.35;
export const MINI_BOSS_SCORE_MULTIPLIER = 3.0;

/** Co-op enemy count & boss HP scaling by player count (SPEC §6.1) */
export function getCoopPlayerScale(playerCount: number): number {
  const count = Math.max(1, Math.floor(playerCount));
  return 1 + 0.45 * (count - 1);
}

/** Returns the Boss archetype spawned on wave 5, 10, 15... */
export function getBossForWave(wave: number): BossArchetype {
  const index = Math.max(0, Math.floor(wave / 5) - 1) % BOSS_ARCHETYPES.length;
  return BOSS_ARCHETYPES[index] ?? 'broodmother';
}

export function isBossArchetype(value: unknown): value is BossArchetype {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BOSS_DEFS, value);
}

export function isZombieArchetype(value: unknown): value is ZombieArchetype {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ZOMBIE_DEFS, value);
}
