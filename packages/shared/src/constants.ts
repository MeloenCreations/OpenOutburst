import type { Difficulty } from './types.js';

export const WORLD_SIZE = 3000;
export const TICK_RATE = 30;
export const FIXED_DT = 1 / TICK_RATE;
export const SPATIAL_CELL_SIZE = 128;

export const MAX_PLAYERS_PER_ROOM = 12;
export const ROOM_CODE_LENGTH = 5;
export const MAX_NICKNAME_LENGTH = 20;

// Player geometry & movement (forgiving bullet-hell hitbox < visual radius)
export const PLAYER_VISUAL_RADIUS = 18;
export const PLAYER_HITBOX_RADIUS = 12;
export const PLAYER_BASE_HP = 100;
export const PLAYER_BASE_SPEED = 240;
export const PLAYER_DASH_DURATION_SEC = 0.22;
export const PLAYER_DASH_COOLDOWN_SEC = 2.2;
export const PLAYER_DASH_SPEED_MULTIPLIER = 2.65;
export const PLAYER_BASE_PICKUP_RADIUS = 90;

// Map generation & clearance invariants
export const MIN_OBSTACLE_GAP = 140;
export const MIN_SPAWN_CLEARANCE = 180;
export const WORLD_EDGE_PADDING = 140;
export const BR_SPAWN_COUNT = 12;
export const BR_SPAWN_RING_RADIUS = 1180;

// Ground hazard gameplay effects
export const TOXIC_PUDDLE_DPS = 10;
export const BIO_SLUDGE_SPEED_MULTIPLIER = 0.65; // 35% movement slow unless dashing

// Game mode rules
export const COOP_WAVE_BREATHER_SEC = 8;
export const COOP_BLEEDOUT_SEC = 20;
export const COOP_REVIVE_RADIUS = 75;
export const COOP_REVIVE_DURATION_SEC = 3.0;
export const COOP_REVIVE_HP_RATIO = 0.5;
export const COOP_RESPAWN_HP_RATIO = 0.75;
export const COOP_COMBO_DECAY_SEC = 4.0;

export const BR_PVP_GRACE_SEC = 20;
export const BR_MEDKIT_HEAL_RATIO = 0.45;
export const PICKUP_COLLECT_RADIUS = 44;
export const SUPPLY_DROP_TELEGRAPH_SEC = 8;
export const SUPPLY_DROP_CAPTURE_SEC = 3;
export const SUPPLY_DROP_CAPTURE_RADIUS = 85;

// Difficulty presets (SPEC §8.3)
export interface DifficultyModifiers {
  readonly id: Difficulty;
  readonly label: string;
  readonly zombieHpMultiplier: number;
  readonly zombieSpeedMultiplier: number;
  readonly enemyProjectileMultiplier: number;
  readonly coopScoreMultiplier: number;
}

export const DIFFICULTY_PRESETS: Record<Difficulty, DifficultyModifiers> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    zombieHpMultiplier: 1.0,
    zombieSpeedMultiplier: 1.0,
    enemyProjectileMultiplier: 1.0,
    coopScoreMultiplier: 1.0,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    zombieHpMultiplier: 1.35,
    zombieSpeedMultiplier: 1.15,
    enemyProjectileMultiplier: 1.25,
    coopScoreMultiplier: 1.3,
  },
  nightmare: {
    id: 'nightmare',
    label: 'Nightmare',
    zombieHpMultiplier: 1.75,
    zombieSpeedMultiplier: 1.25,
    enemyProjectileMultiplier: 1.5,
    coopScoreMultiplier: 1.65,
  },
};

// Dark Biohazard Neon-Tactical color palette (SPEC §9.1)
export const COLORS = {
  arenaFloor: 0x0d1117,
  arenaGrid: 0x1b2330,
  obstacleFill: 0x242d3d,
  obstacleEdge: 0x3b485e,
  hazardToxic: 0x22c55e,
  hazardSludge: 0x78562b,
  playerCyan: 0x38bdf8,
  playerAmber: 0xfbbf24,
  playerElectric: 0x60a5fa,
  enemyPvpCrimson: 0xff2a6d,
  zombieAcidLime: 0x4ade80,
  zombieNecroViolet: 0xc084fc,
  stormRing: 0x22c55e,
  telegraphRed: 0xef4444,
} as const;
