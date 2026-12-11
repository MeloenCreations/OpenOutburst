export interface Vec2 {
  x: number;
  y: number;
}

export interface Circle {
  x: number;
  y: number;
  r: number;
}

/**
 * Axis-aligned bounding box defined by top-left corner (x, y) and dimensions (w, h).
 */
export interface AABB {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type GameMode = 'coop' | 'br';
export type Difficulty = 'normal' | 'hard' | 'nightmare';
export type RoomPhase = 'lobby' | 'playing' | 'ended';

export type WeaponId =
  | 'pulse_ar'
  | 'breacher_shotgun'
  | 'rail_lance'
  | 'cryo_plasma';

export type EvolvedWeaponId =
  | 'ricochet_minigun'
  | 'hellfire_dragons_breath'
  | 'storm_chain_railgun'
  | 'bio_nova_projector';

export type ZombieArchetype =
  | 'shambler'
  | 'sprinter'
  | 'brute'
  | 'spitter'
  | 'bloater'
  | 'mortar_husk'
  | 'necro_lich';

export type BossArchetype =
  | 'broodmother'
  | 'siege_behemoth'
  | 'plague_archon';

export type UpgradeRarity = 'common' | 'rare' | 'epic' | 'legendary';

export type UpgradeCategory =
  | 'weapon_tier'
  | 'weapon_evolution'
  | 'modifier'
  | 'sub_weapon'
  | 'survival';

export type SubWeaponId =
  | 'orbiting_sawblades'
  | 'auto_turret_drone'
  | 'pulse_nova'
  | 'toxic_mortar_pod';

export type PlayerLifeState = 'alive' | 'downed' | 'spectating';
export type ProjectileFaction = 'player' | 'zombie' | 'boss';

export type ObstacleKind = 'pillar' | 'car' | 'barricade';

export interface CircleObstacle {
  readonly id: number;
  readonly kind: 'pillar';
  readonly shape: 'circle';
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly groupId?: number;
}

export interface RectObstacle {
  readonly id: number;
  readonly kind: ObstacleKind;
  readonly shape: 'rect';
  /** Top-left X coordinate in world pixels */
  readonly x: number;
  /** Top-left Y coordinate in world pixels */
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Shared groupId links the two arms of an L-shaped barricade so gap checks treat them as one structure */
  readonly groupId?: number;
}

export type MapObstacle = CircleObstacle | RectObstacle;

export type HazardKind = 'toxic_puddle' | 'bio_sludge' | 'burn_pool';

export interface MapHazard {
  readonly id: number;
  readonly kind: HazardKind;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface GeneratedMap {
  readonly seed: number;
  readonly worldSize: number;
  readonly obstacles: readonly MapObstacle[];
  readonly hazards: readonly MapHazard[];
  readonly coopSpawnCenter: Vec2;
  readonly brSpawns: readonly Vec2[];
}

export interface CoopLeaderboardEntry {
  readonly id: number;
  readonly teamNames: string[];
  readonly playerCount: number;
  readonly difficulty: Difficulty;
  readonly score: number;
  readonly waveReached: number;
  readonly durationSec: number;
  readonly buildsJson: string;
  readonly createdAt: string;
}

export interface BrLeaderboardEntry {
  readonly nickname: string;
  readonly wins: number;
  readonly matchesPlayed: number;
  readonly playerKills: number;
  readonly zombieKills: number;
  readonly bestPlacement: number;
  readonly updatedAt: string;
}
