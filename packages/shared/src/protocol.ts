import type {
  BossArchetype,
  Difficulty,
  EvolvedWeaponId,
  GameMode,
  MapHazard,
  MapObstacle,
  PlayerLifeState,
  ProjectileFaction,
  RoomPhase,
  SubWeaponId,
  UpgradeCategory,
  UpgradeRarity,
  WeaponId,
  ZombieArchetype,
} from './types.js';

// ---------------------------------------------------------------------------
// Room & Lobby DTOs
// ---------------------------------------------------------------------------

export interface RoomSettings {
  mode: GameMode;
  difficulty: Difficulty;
  botCount: number;
}

export interface LobbyPlayerState {
  id: string;
  nickname: string;
  weaponId: WeaponId;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
}

// ---------------------------------------------------------------------------
// Snapshot & Simulation DTOs
// ---------------------------------------------------------------------------

export interface StormState {
  phase: number;
  currentX: number;
  currentY: number;
  currentRadius: number;
  nextX: number;
  nextY: number;
  nextRadius: number;
  shrinking: boolean;
  phaseTimeRemainingSec: number;
  dps: number;
}

export interface WaveState {
  wave: number;
  inBreather: boolean;
  breatherRemainingSec: number;
  zombiesRemaining: number;
  bossName?: string;
  bossArchetype?: BossArchetype;
  bossHp?: number;
  bossMaxHp?: number;
  bossPhase?: 1 | 2;
}

export interface ScoreState {
  teamScore: number;
  comboMultiplier: number;
  comboTimerSec: number;
}

export interface SnapshotPlayer {
  id: string;
  nickname: string;
  isBot: boolean;
  x: number;
  y: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield?: number;
  lifeState: PlayerLifeState;
  weaponId: WeaponId;
  weaponLevel: number;
  evolvedWeaponId?: EvolvedWeaponId;
  level: number;
  xp: number;
  xpToNext: number;
  dashCooldownSec: number;
  dashMaxCooldownSec: number;
  dashing: boolean;
  speedMultiplier?: number;
  dashDistanceMultiplier?: number;
  bleedoutRemainingSec?: number;
  reviveProgress?: number; // 0..1
  kills: number;
  playerKills: number;
  subWeapons: Array<{ id: SubWeaponId; level: number }>;
  mods?: Record<string, number>;
}

export interface SnapshotZombie {
  id: number;
  archetype: ZombieArchetype | BossArchetype;
  isBoss: boolean;
  isMiniBoss: boolean;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  slowed: boolean;
}

export interface SnapshotBullet {
  id: number;
  ownerId: string;
  faction: ProjectileFaction;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: number;
  piercing: boolean;
}

export interface SnapshotXpOrb {
  id: number;
  x: number;
  y: number;
  value: number;
}

export type PickupKind = 'medkit' | 'upgrade_orb';

export interface SnapshotPickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
}

export interface SnapshotSupplyDrop {
  id: number;
  x: number;
  y: number;
  state: 'incoming' | 'landed' | 'claimed';
  countdownSec: number;
  captureProgress: number; // 0..1
  capturingPlayerId?: string;
  contested: boolean;
}

// ---------------------------------------------------------------------------
// Transient Tick Events
// ---------------------------------------------------------------------------

export type DamageEventStyle = 'normal' | 'crit' | 'burn' | 'pvp' | 'heal';

export type SimEvent =
  | {
      kind: 'hit';
      x: number;
      y: number;
      amount: number;
      style: DamageEventStyle;
      targetId: string | number;
    }
  | {
      kind: 'kill';
      x: number;
      y: number;
      victimId: string | number;
      victimName?: string;
      killerId: string;
      killerName?: string;
      isPlayerKill: boolean;
    }
  | {
      kind: 'explosion';
      x: number;
      y: number;
      radius: number;
      color: number;
    }
  | {
      kind: 'levelUp';
      playerId: string;
      level: number;
    }
  | {
      kind: 'supplyDrop';
      phase: 'announced' | 'landed' | 'claimed';
      x: number;
      y: number;
      claimedBy?: string;
    }
  | {
      kind: 'revive';
      revivedPlayerId: string;
      reviverPlayerId: string;
    }
  | {
      kind: 'bossTelegraph';
      shape: 'line' | 'circle' | 'beam' | 'blink';
      x: number;
      y: number;
      tx?: number;
      ty?: number;
      radius?: number;
      angle?: number;
      sweepRad?: number;
      length?: number;
      durationSec: number;
    }
  | {
      kind: 'chainLightning';
      points: Array<{ x: number; y: number }>;
    }
  | {
      kind: 'pulseNova';
      x: number;
      y: number;
      radius: number;
      color: number;
    };

// ---------------------------------------------------------------------------
// Upgrade Offers & Match Summary
// ---------------------------------------------------------------------------

export interface UpgradeCard {
  id: string;
  category: UpgradeCategory;
  rarity: UpgradeRarity;
  title: string;
  description: string;
  statDelta: string;
  icon: string;
}

export interface PlayerMatchSummary {
  id: string;
  nickname: string;
  isBot: boolean;
  placement: number;
  weaponId: WeaponId;
  evolvedWeaponId?: EvolvedWeaponId;
  level: number;
  zombieKills: number;
  playerKills: number;
  damageDealt: number;
  revives: number;
}

export interface MatchSummary {
  durationSec: number;
  waveReached?: number;
  teamScore?: number;
  difficulty: Difficulty;
  players: PlayerMatchSummary[];
}

export type ErrorCode =
  | 'INVALID_MESSAGE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'MATCH_IN_PROGRESS'
  | 'NOT_HOST'
  | 'NOT_IN_ROOM'
  | 'INVALID_UPGRADE'
  | 'RATE_LIMITED';

// ---------------------------------------------------------------------------
// Client -> Server Messages (SPEC §3.3)
// ---------------------------------------------------------------------------

export interface CreateRoomMessage {
  type: 'create_room';
  nickname: string;
  mode: GameMode;
  difficulty: Difficulty;
  botCount: number;
  weaponId: WeaponId;
}

export interface JoinRoomMessage {
  type: 'join_room';
  roomCode: string;
  nickname: string;
  weaponId: WeaponId;
}

export interface LobbyUpdateMessage {
  type: 'lobby_update';
  weaponId?: WeaponId;
  ready?: boolean;
  mode?: GameMode;
  difficulty?: Difficulty;
  botCount?: number;
}

export interface StartMatchMessage {
  type: 'start_match';
}

export interface InputMessage {
  type: 'input';
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  dashPressed: boolean;
}

export interface PickUpgradeMessage {
  type: 'pick_upgrade';
  optionIndex: 0 | 1 | 2;
}

export interface RematchMessage {
  type: 'rematch';
}

export interface PingMessage {
  type: 'ping';
  t: number;
}

export type ClientMessage =
  | CreateRoomMessage
  | JoinRoomMessage
  | LobbyUpdateMessage
  | StartMatchMessage
  | InputMessage
  | PickUpgradeMessage
  | RematchMessage
  | PingMessage;

// ---------------------------------------------------------------------------
// Server -> Client Messages (SPEC §3.3)
// ---------------------------------------------------------------------------

export interface RoomStateMessage {
  type: 'room_state';
  roomCode: string;
  hostId: string;
  localPlayerId: string;
  phase: RoomPhase;
  settings: RoomSettings;
  players: LobbyPlayerState[];
}

export interface MatchStartMessage {
  type: 'match_start';
  seed: number;
  mode: GameMode;
  difficulty: Difficulty;
  worldSize: number;
  obstacles: MapObstacle[];
  hazards: MapHazard[];
  localPlayerId: string;
}

export interface SnapshotMessage {
  type: 'snapshot';
  tick: number;
  serverTime: number;
  lastSeq: number;
  storm?: StormState;
  wave?: WaveState;
  score?: ScoreState;
  graceRemainingSec?: number;
  players: SnapshotPlayer[];
  zombies: SnapshotZombie[];
  bullets: SnapshotBullet[];
  xpOrbs: SnapshotXpOrb[];
  pickups: SnapshotPickup[];
  supplyDrops: SnapshotSupplyDrop[];
  tempHazards?: MapHazard[];
  events: SimEvent[];
}

export interface UpgradeOfferMessage {
  type: 'upgrade_offer';
  queueCount: number;
  choices: [UpgradeCard, UpgradeCard, UpgradeCard];
}

export interface MatchOverMessage {
  type: 'match_over';
  mode: GameMode;
  victory: boolean;
  winnerId?: string;
  summary: MatchSummary;
  leaderboardUpdated: boolean;
}

export interface PongMessage {
  type: 'pong';
  t: number;
  serverTime: number;
}

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
  message: string;
}

export type ServerMessage =
  | RoomStateMessage
  | MatchStartMessage
  | SnapshotMessage
  | UpgradeOfferMessage
  | MatchOverMessage
  | PongMessage
  | ErrorMessage;

const CLIENT_MESSAGE_TYPES = new Set<ClientMessage['type']>([
  'create_room',
  'join_room',
  'lobby_update',
  'start_match',
  'input',
  'pick_upgrade',
  'rematch',
  'ping',
]);

export function isClientMessageType(value: unknown): value is ClientMessage['type'] {
  return typeof value === 'string' && CLIENT_MESSAGE_TYPES.has(value as ClientMessage['type']);
}
