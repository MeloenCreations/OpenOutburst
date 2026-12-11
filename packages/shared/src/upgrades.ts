import type {
  SubWeaponId,
  UpgradeCategory,
  UpgradeRarity,
} from './types.js';

export type ModifierUpgradeId =
  | 'multishot'
  | 'ricochet'
  | 'piercing'
  | 'explosive_rounds'
  | 'homing_guidance'
  | 'split_shot'
  | 'overclocked_crits';

export type SurvivalUpgradeId =
  | 'stim_pack'
  | 'adrenaline_boots'
  | 'phase_thrusters'
  | 'graviton_magnet'
  | 'nano_shield';

export type UpgradeId =
  | 'weapon_tier'
  | 'weapon_evolution'
  | ModifierUpgradeId
  | SubWeaponId
  | SurvivalUpgradeId;

export interface UpgradeDefinition {
  readonly id: UpgradeId;
  readonly category: UpgradeCategory;
  readonly rarity: UpgradeRarity;
  readonly title: string;
  readonly shortTag: string;
  readonly description: string;
  readonly statDelta: string;
  readonly icon: string;
  readonly maxStacks: number;
  readonly weight: number;
}

export const MAX_SUB_WEAPON_SLOTS = 3;
export const MAX_SUB_WEAPON_LEVEL = 4;
export const MAX_PRIMARY_WEAPON_LEVEL = 5;

export const MODIFIER_UPGRADE_IDS: readonly ModifierUpgradeId[] = [
  'multishot',
  'ricochet',
  'piercing',
  'explosive_rounds',
  'homing_guidance',
  'split_shot',
  'overclocked_crits',
] as const;

export const SUB_WEAPON_IDS: readonly SubWeaponId[] = [
  'orbiting_sawblades',
  'auto_turret_drone',
  'pulse_nova',
  'toxic_mortar_pod',
] as const;

export const SURVIVAL_UPGRADE_IDS: readonly SurvivalUpgradeId[] = [
  'stim_pack',
  'adrenaline_boots',
  'phase_thrusters',
  'graviton_magnet',
  'nano_shield',
] as const;

export const UPGRADE_DEFS: Record<UpgradeId, UpgradeDefinition> = {
  weapon_tier: {
    id: 'weapon_tier',
    category: 'weapon_tier',
    rarity: 'rare',
    title: 'Primary Weapon Tier',
    shortTag: 'WPN',
    description: 'Upgrade your primary weapon for higher damage, fire rate, and velocity.',
    statDelta: '+1 Weapon Lv',
    icon: 'W+',
    maxStacks: 4, // Lv 1 -> Lv 5
    weight: 28,
  },
  weapon_evolution: {
    id: 'weapon_evolution',
    category: 'weapon_evolution',
    rarity: 'legendary',
    title: 'Weapon Evolution',
    shortTag: 'EVO',
    description: 'Evolve your primary weapon into its ultimate bullet-hell form.',
    statDelta: 'EVOLVE WEAPON',
    icon: 'EV',
    maxStacks: 1,
    weight: 45,
  },

  // Bullet-Hell Modifiers (SPEC §7.3)
  multishot: {
    id: 'multishot',
    category: 'modifier',
    rarity: 'epic',
    title: 'Multishot',
    shortTag: 'MS',
    description: 'Fires an extra projectile per shot in a tight tactical fan.',
    statDelta: '+1 Projectile',
    icon: 'MS',
    maxStacks: 4,
    weight: 14,
  },
  ricochet: {
    id: 'ricochet',
    category: 'modifier',
    rarity: 'rare',
    title: 'Ricochet',
    shortTag: 'RIC',
    description: 'Projectiles bounce off solid walls and obstacles.',
    statDelta: '+1 Wall Bounce',
    icon: 'RC',
    maxStacks: 4,
    weight: 16,
  },
  piercing: {
    id: 'piercing',
    category: 'modifier',
    rarity: 'rare',
    title: 'Piercing Rounds',
    shortTag: 'PRC',
    description: 'Projectiles punch through additional enemies.',
    statDelta: '+1 Pierce',
    icon: 'PR',
    maxStacks: 4,
    weight: 16,
  },
  explosive_rounds: {
    id: 'explosive_rounds',
    category: 'modifier',
    rarity: 'epic',
    title: 'Explosive Rounds',
    shortTag: 'EXP',
    description: 'Impacts detonate in an AoE blast dealing splash damage.',
    statDelta: '+35% AoE Splash',
    icon: 'EX',
    maxStacks: 4,
    weight: 13,
  },
  homing_guidance: {
    id: 'homing_guidance',
    category: 'modifier',
    rarity: 'epic',
    title: 'Homing Guidance',
    shortTag: 'HOM',
    description: 'Projectiles curve smoothly toward the nearest threat.',
    statDelta: '+Homing Steer',
    icon: 'HM',
    maxStacks: 3,
    weight: 13,
  },
  split_shot: {
    id: 'split_shot',
    category: 'modifier',
    rarity: 'epic',
    title: 'Split-Shot',
    shortTag: 'SPL',
    description: 'First impact splits into 2 mini-shards at +/-35 deg.',
    statDelta: '2x Split Shards',
    icon: 'SP',
    maxStacks: 3,
    weight: 13,
  },
  overclocked_crits: {
    id: 'overclocked_crits',
    category: 'modifier',
    rarity: 'rare',
    title: 'Overclocked Crits',
    shortTag: 'CRT',
    description: 'Boosts critical hit chance and critical damage multiplier.',
    statDelta: '+15% Crit · +40% Dmg',
    icon: 'CR',
    maxStacks: 4,
    weight: 16,
  },

  // Auto-Firing Sub-Weapons (Max 3 slots, Lv 1-4 each)
  orbiting_sawblades: {
    id: 'orbiting_sawblades',
    category: 'sub_weapon',
    rarity: 'rare',
    title: 'Orbiting Sawblades',
    shortTag: 'SAW',
    description: 'Spinning neon blades orbit you and shred nearby swarms.',
    statDelta: '+Sawblades & Dmg',
    icon: 'SW',
    maxStacks: MAX_SUB_WEAPON_LEVEL,
    weight: 17,
  },
  auto_turret_drone: {
    id: 'auto_turret_drone',
    category: 'sub_weapon',
    rarity: 'rare',
    title: 'Auto-Turret Drone',
    shortTag: 'DRN',
    description: 'Companion drone auto-fires rapid bursts at the closest enemy.',
    statDelta: '+Drone Fire Rate',
    icon: 'DR',
    maxStacks: MAX_SUB_WEAPON_LEVEL,
    weight: 17,
  },
  pulse_nova: {
    id: 'pulse_nova',
    category: 'sub_weapon',
    rarity: 'epic',
    title: 'Pulse Nova',
    shortTag: 'NVA',
    description: 'Periodic electric shockwave knocks back foes and clears enemy bullets.',
    statDelta: '+Nova Radius & Cd',
    icon: 'NV',
    maxStacks: MAX_SUB_WEAPON_LEVEL,
    weight: 14,
  },
  toxic_mortar_pod: {
    id: 'toxic_mortar_pod',
    category: 'sub_weapon',
    rarity: 'epic',
    title: 'Toxic Mortar Pod',
    shortTag: 'MTR',
    description: 'Lobs acid shells onto dense enemy clusters for heavy AoE damage.',
    statDelta: '+Mortar Blast & Cd',
    icon: 'MT',
    maxStacks: MAX_SUB_WEAPON_LEVEL,
    weight: 14,
  },

  // Survival & Utility (SPEC §7.3)
  stim_pack: {
    id: 'stim_pack',
    category: 'survival',
    rarity: 'common',
    title: 'Stim Pack',
    shortTag: 'HP',
    description: 'Reinforces vitality and immediately patches combat wounds.',
    statDelta: '+25 Max HP · Heal 35%',
    icon: 'HP',
    maxStacks: 6,
    weight: 20,
  },
  adrenaline_boots: {
    id: 'adrenaline_boots',
    category: 'survival',
    rarity: 'common',
    title: 'Adrenaline Boots',
    shortTag: 'SPD',
    description: 'Servos increase sprint speed for sharper bullet-hell weaving.',
    statDelta: '+12% Move Speed',
    icon: 'MV',
    maxStacks: 5,
    weight: 19,
  },
  phase_thrusters: {
    id: 'phase_thrusters',
    category: 'survival',
    rarity: 'rare',
    title: 'Phase Thrusters',
    shortTag: 'DSH',
    description: 'Shorter dash recharge and extended phase burst distance.',
    statDelta: '-20% Dash Cd · +15% Dist',
    icon: 'DS',
    maxStacks: 4,
    weight: 16,
  },
  graviton_magnet: {
    id: 'graviton_magnet',
    category: 'survival',
    rarity: 'common',
    title: 'Graviton Magnet',
    shortTag: 'MAG',
    description: 'Pulls nearby XP gems into your suit from much farther away.',
    statDelta: '+45% Pickup Radius',
    icon: 'MG',
    maxStacks: 4,
    weight: 18,
  },
  nano_shield: {
    id: 'nano_shield',
    category: 'survival',
    rarity: 'rare',
    title: 'Nano-Shield',
    shortTag: 'SHD',
    description: 'Regenerating overshield recharges after 5s without taking damage.',
    statDelta: '+20 Overshield',
    icon: 'SH',
    maxStacks: 5,
    weight: 17,
  },
};

export const RARITY_COLORS: Record<UpgradeRarity, number> = {
  common: 0x94a3b8,
  rare: 0x38bdf8,
  epic: 0xc084fc,
  legendary: 0xfbbf24,
};

/**
 * XP required to advance from `level` to `level + 1`.
 * Tuned for snappy 5-10 minute sessions (Lv 1->2 is 45 XP, scaling smoothly).
 */
export function getXpToNextLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return Math.round(45 * Math.pow(1.24, safeLevel - 1) + (safeLevel - 1) * 16);
}

export function isSubWeaponId(value: unknown): value is SubWeaponId {
  return (
    value === 'orbiting_sawblades' ||
    value === 'auto_turret_drone' ||
    value === 'pulse_nova' ||
    value === 'toxic_mortar_pod'
  );
}

export function isUpgradeId(value: unknown): value is UpgradeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(UPGRADE_DEFS, value);
}
