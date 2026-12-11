import { COLORS } from './constants.js';
import type { EvolvedWeaponId, WeaponId } from './types.js';

export interface WeaponProfile {
  readonly damage: number;
  /** Shots fired per second */
  readonly fireRate: number;
  /** Projectiles spawned per shot */
  readonly pellets: number;
  /** Total cone spread in radians */
  readonly spreadRad: number;
  /** Projectile travel speed in px/s */
  readonly projectileSpeed: number;
  /** Maximum travel distance in px */
  readonly range: number;
  /** Projectile collision radius in px */
  readonly projectileRadius: number;
  /** Extra enemies pierced beyond the first hit */
  readonly pierce: number;
  /** Wall bounces */
  readonly ricochet: number;
  /** Knockback impulse in px/s */
  readonly knockback: number;
  /** Movement speed multiplier applied to hit targets (1 = none, 0.75 = 25% slow) */
  readonly slowFactor: number;
  /** Slow duration in seconds (0 = none) */
  readonly slowDurationSec: number;
  /** Projectile tint color (hex) */
  readonly color: number;
}

export interface WeaponEvolutionDefinition {
  readonly id: EvolvedWeaponId;
  readonly name: string;
  readonly summary: string;
  readonly profile: WeaponProfile;
  /** Special evolution traits */
  readonly chainLightningTargets?: number;
  readonly burnPoolDps?: number;
  readonly novaRingBullets?: number;
}

export interface StarterWeaponDefinition {
  readonly id: WeaponId;
  readonly name: string;
  readonly playstyle: string;
  readonly description: string;
  readonly base: WeaponProfile;
  /** Per-level multipliers applied for levels 2..5 */
  readonly perLevel: {
    readonly damageMultiplier: number;
    readonly fireRateMultiplier: number;
    readonly projectileSpeedMultiplier: number;
    readonly bonusPelletsAtLv4?: number;
    readonly bonusPierceAtLv3?: number;
  };
  readonly evolution: WeaponEvolutionDefinition;
}

export const STARTER_WEAPON_IDS: readonly WeaponId[] = [
  'pulse_ar',
  'breacher_shotgun',
  'rail_lance',
  'cryo_plasma',
] as const;

export const STARTER_WEAPONS: Record<WeaponId, StarterWeaponDefinition> = {
  pulse_ar: {
    id: 'pulse_ar',
    name: 'Pulse AR',
    playstyle: 'Balanced rapid-fire rifle',
    description: 'Fast accurate cyan bolts with steady, reliable DPS.',
    base: {
      damage: 18,
      fireRate: 7.5,
      pellets: 1,
      spreadRad: 0.06,
      projectileSpeed: 980,
      range: 760,
      projectileRadius: 5,
      pierce: 0,
      ricochet: 0,
      knockback: 70,
      slowFactor: 1.0,
      slowDurationSec: 0,
      color: COLORS.playerCyan,
    },
    perLevel: {
      damageMultiplier: 0.16,
      fireRateMultiplier: 0.1,
      projectileSpeedMultiplier: 0.05,
    },
    evolution: {
      id: 'ricochet_minigun',
      name: 'Ricochet Minigun',
      summary: 'Dual-barrel hyper-fire plasma stream with +2 wall bounces.',
      profile: {
        damage: 24,
        fireRate: 15.0,
        pellets: 2,
        spreadRad: 0.14,
        projectileSpeed: 1120,
        range: 920,
        projectileRadius: 5,
        pierce: 0,
        ricochet: 2,
        knockback: 85,
        slowFactor: 1.0,
        slowDurationSec: 0,
        color: COLORS.playerCyan,
      },
    },
  },

  breacher_shotgun: {
    id: 'breacher_shotgun',
    name: 'Breacher Shotgun',
    playstyle: 'Close-range burst spread',
    description: '6-pellet amber cone with heavy knockback.',
    base: {
      damage: 14,
      fireRate: 1.45,
      pellets: 6,
      spreadRad: 0.42,
      projectileSpeed: 820,
      range: 420,
      projectileRadius: 5,
      pierce: 0,
      ricochet: 0,
      knockback: 210,
      slowFactor: 1.0,
      slowDurationSec: 0,
      color: COLORS.playerAmber,
    },
    perLevel: {
      damageMultiplier: 0.15,
      fireRateMultiplier: 0.09,
      projectileSpeedMultiplier: 0.04,
      bonusPelletsAtLv4: 2,
    },
    evolution: {
      id: 'hellfire_dragons_breath',
      name: "Hellfire Dragon's Breath",
      summary: '10-pellet wide incendiary fan applying burning DoT pools.',
      profile: {
        damage: 20,
        fireRate: 2.1,
        pellets: 10,
        spreadRad: 0.62,
        projectileSpeed: 880,
        range: 520,
        projectileRadius: 6,
        pierce: 1,
        ricochet: 0,
        knockback: 250,
        slowFactor: 1.0,
        slowDurationSec: 0,
        color: COLORS.playerAmber,
      },
      burnPoolDps: 28,
    },
  },

  rail_lance: {
    id: 'rail_lance',
    name: 'Rail Lance',
    playstyle: 'High-velocity precision pierce',
    description: 'High-damage piercing electric beam with slower rate of fire.',
    base: {
      damage: 62,
      fireRate: 1.15,
      pellets: 1,
      spreadRad: 0.01,
      projectileSpeed: 1550,
      range: 1050,
      projectileRadius: 6,
      pierce: 3,
      ricochet: 0,
      knockback: 140,
      slowFactor: 1.0,
      slowDurationSec: 0,
      color: COLORS.playerElectric,
    },
    perLevel: {
      damageMultiplier: 0.2,
      fireRateMultiplier: 0.08,
      projectileSpeedMultiplier: 0.05,
      bonusPierceAtLv3: 2,
    },
    evolution: {
      id: 'storm_chain_railgun',
      name: 'Storm-Chain Railgun',
      summary: 'Massive piercing lance that arcs chain-lightning to 4 nearby enemies.',
      profile: {
        damage: 115,
        fireRate: 1.65,
        pellets: 1,
        spreadRad: 0.005,
        projectileSpeed: 1750,
        range: 1250,
        projectileRadius: 8,
        pierce: 6,
        ricochet: 0,
        knockback: 180,
        slowFactor: 1.0,
        slowDurationSec: 0,
        color: COLORS.playerElectric,
      },
      chainLightningTargets: 4,
    },
  },

  cryo_plasma: {
    id: 'cryo_plasma',
    name: 'Cryo-Plasma Thrower',
    playstyle: 'Area control & crowd slow',
    description: 'Short-mid plasma stream that chills and slows enemies by 25%.',
    base: {
      damage: 13,
      fireRate: 9.0,
      pellets: 1,
      spreadRad: 0.22,
      projectileSpeed: 620,
      range: 430,
      projectileRadius: 9,
      pierce: 1,
      ricochet: 0,
      knockback: 45,
      slowFactor: 0.75, // 25% slow
      slowDurationSec: 2.0,
      color: COLORS.playerCyan,
    },
    perLevel: {
      damageMultiplier: 0.16,
      fireRateMultiplier: 0.09,
      projectileSpeedMultiplier: 0.05,
      bonusPierceAtLv3: 1,
    },
    evolution: {
      id: 'bio_nova_projector',
      name: 'Bio-Nova Projector',
      summary: 'Dense cryo-plasma orbs that slow and detonate into mini bullet rings on hit.',
      profile: {
        damage: 38,
        fireRate: 7.0,
        pellets: 1,
        spreadRad: 0.16,
        projectileSpeed: 720,
        range: 560,
        projectileRadius: 12,
        pierce: 2,
        ricochet: 0,
        knockback: 80,
        slowFactor: 0.65,
        slowDurationSec: 2.5,
        color: COLORS.playerCyan,
      },
      novaRingBullets: 6,
    },
  },
};

export function isWeaponId(value: unknown): value is WeaponId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STARTER_WEAPONS, value);
}

/**
 * Computes effective WeaponProfile for a given starter weapon at level 1..5,
 * or returns its evolved profile when `evolved` is true.
 */
export function getWeaponProfile(
  weaponId: WeaponId,
  level: number,
  evolved = false,
): WeaponProfile {
  const def = STARTER_WEAPONS[weaponId];
  if (evolved) {
    return { ...def.evolution.profile };
  }

  const clampedLevel = Math.max(1, Math.min(5, Math.floor(level)));
  const extraLevels = clampedLevel - 1;
  const { base, perLevel } = def;

  return {
    damage: Math.round(base.damage * (1 + perLevel.damageMultiplier * extraLevels)),
    fireRate: Number((base.fireRate * (1 + perLevel.fireRateMultiplier * extraLevels)).toFixed(2)),
    pellets:
      base.pellets + (clampedLevel >= 4 && perLevel.bonusPelletsAtLv4 ? perLevel.bonusPelletsAtLv4 : 0),
    spreadRad: base.spreadRad,
    projectileSpeed: Math.round(
      base.projectileSpeed * (1 + perLevel.projectileSpeedMultiplier * extraLevels),
    ),
    range: base.range,
    projectileRadius: base.projectileRadius,
    pierce:
      base.pierce + (clampedLevel >= 3 && perLevel.bonusPierceAtLv3 ? perLevel.bonusPierceAtLv3 : 0),
    ricochet: base.ricochet,
    knockback: base.knockback,
    slowFactor: base.slowFactor,
    slowDurationSec: base.slowDurationSec,
    color: base.color,
  };
}
