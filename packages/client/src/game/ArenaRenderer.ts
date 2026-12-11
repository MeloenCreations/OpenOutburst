import { Application, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js';
import {
  BOSS_DEFS,
  COLORS,
  COOP_REVIVE_RADIUS,
  MAX_SUB_WEAPON_LEVEL,
  PLAYER_HITBOX_RADIUS,
  PLAYER_VISUAL_RADIUS,
  SPATIAL_CELL_SIZE,
  STARTER_WEAPONS,
  SUPPLY_DROP_CAPTURE_RADIUS,
  SUPPLY_DROP_TELEGRAPH_SEC,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
  ZOMBIE_DEFS,
  clamp,
  isBossArchetype,
  isZombieArchetype,
  type BossArchetype,
  type DamageEventStyle,
  type EvolvedWeaponId,
  type HazardKind,
  type MapHazard,
  type MapObstacle,
  type PlayerLifeState,
  type ProjectileFaction,
  type RectObstacle,
  type SimEvent,
  type SnapshotPickup,
  type SnapshotSupplyDrop,
  type SnapshotXpOrb,
  type StormState,
  type SubWeaponId,
  type Vec2,
  type WeaponId,
  type ZombieArchetype,
} from '@openoutburst/shared';
import {
  BOSS_ATLAS_BASE_RADIUS,
  ZOMBIE_ATLAS_BASE_RADIUS,
  createSpriteAtlas,
  type SpriteAtlas,
  type SurvivorTextureKey,
} from './SpriteAtlas';

export interface RenderPlayerState {
  id: string;
  nickname: string;
  x: number;
  y: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  lifeState: PlayerLifeState;
  weaponId: WeaponId;
  evolvedWeaponId?: EvolvedWeaponId;
  dashing: boolean;
  isLocal: boolean;
  isEnemy?: boolean;
  reviveProgress?: number;
  bleedoutRemainingSec?: number;
  subWeapons?: readonly { id: SubWeaponId; level: number }[];
}

export interface RenderZombieState {
  id: number;
  archetype: ZombieArchetype | BossArchetype;
  isBoss: boolean;
  isMiniBoss: boolean;
  bossPhase?: 1 | 2;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  slowed: boolean;
}

export interface RenderBulletState {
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
  isEnemyPvp: boolean;
  isRail?: boolean;
}

export interface RenderFrameState {
  activeMatch: boolean;
  localPlayerId: string | null;
  players: readonly RenderPlayerState[];
  zombies: readonly RenderZombieState[];
  bullets: readonly RenderBulletState[];
  xpOrbs?: readonly SnapshotXpOrb[];
  pickups?: readonly SnapshotPickup[];
  tempHazards?: readonly MapHazard[];
  supplyDrops?: readonly SnapshotSupplyDrop[];
  storm?: StormState;
  cameraTarget?: Vec2 | null;
  mouseWorld: Vec2 | null;
  showReticle: boolean;
}

interface PooledPlayerRig {
  container: Container;
  shadowGraphic: Graphics;
  reviveZoneRing: Graphics;
  reviveProgressArc: Graphics;
  shieldHalo: Graphics;
  subWeaponGroup: Container;
  sawblades: Graphics[];
  droneGraphic: Graphics;
  hullGroup: Container;
  dashAura: Graphics;
  evolvedCrestGraphic: Graphics;
  bodySprite: Sprite;
  bodyFlashSprite: Sprite;
  weaponSprite: Sprite;
  hitboxDot: Graphics;
  hudGroup: Container;
  nameText: Text;
  hpBarBg: Graphics;
  hpBarFill: Graphics;
  shieldBarFill: Graphics;
  lastWeaponId: WeaponId | null;
  lastEvolvedWeaponId: EvolvedWeaponId | null;
  lastBodyColor: number;
  lastRigVariant: SurvivorTextureKey | null;
  lastNickname: string;
  lastReviveProgress: number;
}

interface PooledXpOrb {
  container: Container;
  halo: Graphics;
  gem: Graphics;
  core: Graphics;
}

interface PooledPickup {
  container: Container;
  halo: Graphics;
  medkitGraphic: Graphics;
  orbGraphic: Graphics;
}

interface PooledZombieRig {
  container: Container;
  shadowGraphic: Graphics;
  auraGraphic: Graphics;
  secondaryAuraGraphic: Graphics;
  chillRing: Graphics;
  hullGroup: Container;
  bodySprite: Sprite;
  bodyFlashSprite: Sprite;
  hpGroup: Container;
  hpBarBg: Graphics;
  hpBarFill: Graphics;
  lastArchetype: ZombieArchetype | BossArchetype | null;
  lastIsBoss: boolean;
  lastIsMiniBoss: boolean;
  lastBossPhase: 1 | 2;
  lastRadius: number;
}

interface PooledBullet {
  container: Container;
  roundHalo: Sprite;
  roundRim: Graphics;
  roundBody: Graphics;
  roundCore: Graphics;
  railHalo: Sprite;
  railBody: Graphics;
  railCore: Graphics;
  inUse: boolean;
}

interface PooledTempHazard {
  container: Container;
  glow: Graphics;
  core: Graphics;
  bubbles: Graphics;
  lastKind: HazardKind | null;
}

interface PooledSupplyDrop {
  container: Container;
  beaconRing: Graphics;
  countdownRing: Graphics;
  crosshair: Graphics;
  captureArc: Graphics;
  crateGraphic: Graphics;
  claimGlow: Graphics;
  lastState: SnapshotSupplyDrop['state'] | null;
  lastTone: 'amber' | 'cyan' | 'crimson' | null;
  lastProgress: number;
  claimAgeSec: number;
}

interface PooledChainLightning {
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
}

interface ActiveTelegraph {
  shape: 'line' | 'circle' | 'beam' | 'blink';
  x: number;
  y: number;
  tx: number;
  ty: number;
  radius: number;
  angle: number;
  sweepRad: number;
  length: number;
  durationSec: number;
  elapsedSec: number;
}

interface PooledAfterimage {
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
  startScale: number;
}

interface PooledMuzzleFlash {
  container: Container;
  halo: Sprite;
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
}

interface PooledExplosionFlash {
  sprite: Sprite;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
  startScale: number;
  endScale: number;
}

interface PooledSpark {
  graphic: Graphics;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageSec: number;
  lifetimeSec: number;
}

interface PooledShellCasing {
  graphic: Graphics;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  vr: number;
  ageSec: number;
  lifetimeSec: number;
}

interface PooledDecal {
  sprite: Sprite;
  active: boolean;
  ageSec: number;
  baseAlpha: number;
}

interface PooledFloatingText {
  text: Text;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ageSec: number;
  lifetimeSec: number;
  baseScale: number;
  peakScale: number;
}

interface PooledEdgeIndicator {
  container: Container;
  chevron: Graphics;
  label: Text;
  lastColor: number;
  lastLabel: string;
}

interface PooledShockwave {
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
  targetScale: number;
}

const MAX_AIM_LOOKAHEAD_PX = 55;
const CAMERA_FOLLOW_SPEED = 12;
const BULLET_BASE_RADIUS = 10;
const RAIL_BASE_HALF_LENGTH = 15;
const RAIL_BASE_HALF_WIDTH = 3.5;
const TEMP_HAZARD_BASE_RADIUS = 60;
const SHOCKWAVE_BASE_RADIUS = 42;
const MAX_ACTIVE_TELEGRAPHS = 64;
const SAWBLADE_ORBIT_RADIUS = 74;
const DRONE_ORBIT_RADIUS = 46;
const MAX_POOLED_SAWBLADES = Math.max(8, 2 + MAX_SUB_WEAPON_LEVEL);
const XP_ORB_HIGH_VALUE_THRESHOLD = 30;

const MAX_DECALS = 250;
const DECAL_HOLD_SEC = 14;
const DECAL_FADE_SEC = 6;
const MAX_SHELL_CASINGS = 80;
const MAX_FLOATING_TEXTS = 90;
const MAX_EDGE_INDICATORS = 12;
const MAX_EXPLOSION_FLASHES = 24;
const MAX_SCREEN_SHAKE_PX = 14;
const WEAPON_MOUNT_X = 4;
const WEAPON_MOUNT_Y = 5;
const EDGE_VIEW_MARGIN_PX = 28;
const EDGE_INSET_PX = 46;
const MINIMAP_EXCLUSION_W = 210;
const MINIMAP_EXCLUSION_H = 215;

const NAMEPLATE_STYLE = new TextStyle({
  fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
  fontSize: 12,
  fontWeight: '600',
  fill: 0xe2e8f0,
  dropShadow: {
    color: 0x04060a,
    alpha: 0.85,
    blur: 2,
    distance: 1,
  },
});

const EDGE_INDICATOR_STYLE = new TextStyle({
  fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 10,
  fontWeight: '700',
  fill: 0xf8fafc,
  stroke: {
    color: 0x05080f,
    width: 2.5,
    join: 'round',
  },
});

function createDamageStyle(fill: number, fontSize: number): TextStyle {
  return new TextStyle({
    fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize,
    fontWeight: '700',
    fill,
    stroke: {
      color: 0x05080f,
      width: 3,
      join: 'round',
    },
    dropShadow: {
      color: 0x020408,
      alpha: 0.9,
      blur: 2,
      distance: 1,
    },
  });
}

const DAMAGE_NUMBER_STYLES: Record<DamageEventStyle, TextStyle> = {
  normal: createDamageStyle(0xe2f4ff, 13),
  crit: createDamageStyle(0xfbbf24, 17),
  burn: createDamageStyle(0xfb923c, 13),
  pvp: createDamageStyle(0xff2a6d, 15),
  heal: createDamageStyle(0x34d399, 14),
};

export class ArenaRenderer {
  private app: Application | null = null;
  private host: HTMLElement | null = null;
  private atlas: SpriteAtlas | null = null;

  private readonly worldContainer = new Container();
  private readonly floorLayer = new Container();
  private readonly hazardLayer = new Container();
  private readonly decalLayer = new Container();
  private readonly tempHazardLayer = new Container();
  private readonly obstacleLayer = new Container();
  private readonly telegraphLayer = new Container();
  private readonly supplyDropLayer = new Container();
  private readonly xpLayer = new Container();
  private readonly pickupLayer = new Container();
  private readonly afterimageLayer = new Container();
  private readonly entityLayer = new Container();
  private readonly bulletLayer = new Container();
  private readonly fxLayer = new Container();
  private readonly stormLayer = new Container();
  private readonly floatingTextLayer = new Container();
  private readonly uiWorldLayer = new Container();
  private readonly edgeIndicatorLayer = new Container();

  private worldSize = WORLD_SIZE;
  private zoom = 1;
  private camX = WORLD_SIZE * 0.5;
  private camY = WORLD_SIZE * 0.5;
  private cameraSnapped = false;
  private previewTimeSec = 0;
  private animTimeSec = 0;
  private shakeIntensity = 0;
  private shakeOffsetX = 0;
  private shakeOffsetY = 0;

  private readonly activePlayerRigs = new Map<string, PooledPlayerRig>();
  private readonly freePlayerRigs: PooledPlayerRig[] = [];
  private readonly dashTrailCooldowns = new Map<string, number>();
  private readonly weaponRecoilOffsets = new Map<string, number>();
  private readonly hitFlashTimers = new Map<string | number, number>();

  private readonly activeZombieRigs = new Map<number, PooledZombieRig>();
  private readonly freeZombieRigs: PooledZombieRig[] = [];

  private readonly bulletPool: PooledBullet[] = [];
  private readonly xpOrbPool: PooledXpOrb[] = [];
  private readonly pickupPool: PooledPickup[] = [];
  private readonly tempHazardPool: PooledTempHazard[] = [];
  private readonly supplyDropPool: PooledSupplyDrop[] = [];
  private readonly telegraphPool: Graphics[] = [];
  private readonly activeTelegraphs: ActiveTelegraph[] = [];

  private readonly afterimagePool: PooledAfterimage[] = [];
  private readonly muzzleFlashPool: PooledMuzzleFlash[] = [];
  private readonly explosionFlashPool: PooledExplosionFlash[] = [];
  private readonly sparkPool: PooledSpark[] = [];
  private readonly shellCasingPool: PooledShellCasing[] = [];
  private readonly shockwavePool: PooledShockwave[] = [];
  private readonly chainLightningPool: PooledChainLightning[] = [];
  private readonly decalPool: PooledDecal[] = [];
  private decalHead = 0;
  private readonly floatingTextPool: PooledFloatingText[] = [];
  private readonly edgeIndicatorPool: PooledEdgeIndicator[] = [];

  private readonly stormFogGraphic = new Graphics();
  private readonly stormRingGraphic = new Graphics();
  private readonly stormNextRingGraphic = new Graphics();
  private lastStormKey = '';

  private readonly reticle = new Graphics();
  private tickCallback: ((dt: number) => void) | null = null;
  private tickerBound = false;

  public async init(host: HTMLElement): Promise<void> {
    if (this.app) {
      return;
    }
    this.host = host;

    const app = new Application();
    await app.init({
      resizeTo: window,
      background: COLORS.arenaFloor,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });

    this.app = app;
    host.replaceChildren(app.canvas);
    this.atlas = createSpriteAtlas();

    this.stormLayer.addChild(
      this.stormFogGraphic,
      this.stormRingGraphic,
      this.stormNextRingGraphic,
    );
    this.stormLayer.visible = false;

    this.worldContainer.addChild(
      this.floorLayer,
      this.hazardLayer,
      this.decalLayer,
      this.tempHazardLayer,
      this.obstacleLayer,
      this.telegraphLayer,
      this.supplyDropLayer,
      this.xpLayer,
      this.pickupLayer,
      this.afterimageLayer,
      this.entityLayer,
      this.bulletLayer,
      this.fxLayer,
      this.stormLayer,
      this.floatingTextLayer,
      this.uiWorldLayer,
    );
    app.stage.addChild(this.worldContainer, this.edgeIndicatorLayer);

    this.prewarmPools();
    this.buildReticle();

    app.ticker.add(this.handleTicker);
    this.tickerBound = true;
  }

  public setTickCallback(cb: ((dt: number) => void) | null): void {
    this.tickCallback = cb;
  }

  public get canvas(): HTMLCanvasElement {
    if (!this.app) {
      throw new Error('ArenaRenderer.init() must be called before accessing canvas');
    }
    return this.app.canvas;
  }

  public loadMap(map: {
    worldSize: number;
    obstacles: readonly MapObstacle[];
    hazards: readonly MapHazard[];
  }): void {
    this.worldSize = map.worldSize;
    this.cameraSnapped = false;

    this.clearLayerChildren(this.floorLayer);
    this.clearLayerChildren(this.hazardLayer);
    this.resetDecals();
    this.clearLayerChildren(this.obstacleLayer);

    this.drawArenaFloor(this.floorLayer, map.worldSize);
    this.drawHazards(this.hazardLayer, map.hazards);
    this.drawObstacles(this.obstacleLayer, map.obstacles);

    this.camX = map.worldSize * 0.5;
    this.camY = map.worldSize * 0.5;
    this.applyCameraTransform();
  }

  public clearDynamicEntities(): void {
    for (const [id, rig] of this.activePlayerRigs) {
      rig.container.visible = false;
      this.freePlayerRigs.push(rig);
      this.activePlayerRigs.delete(id);
    }
    this.dashTrailCooldowns.clear();
    this.weaponRecoilOffsets.clear();
    this.hitFlashTimers.clear();
    this.shakeIntensity = 0;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;

    for (const [id, rig] of this.activeZombieRigs) {
      rig.container.visible = false;
      this.freeZombieRigs.push(rig);
      this.activeZombieRigs.delete(id);
    }

    for (const bullet of this.bulletPool) {
      bullet.inUse = false;
      bullet.container.visible = false;
    }

    for (const orb of this.xpOrbPool) {
      orb.container.visible = false;
    }

    for (const pickup of this.pickupPool) {
      pickup.container.visible = false;
    }

    this.stormLayer.visible = false;
    this.lastStormKey = '';

    for (const hazard of this.tempHazardPool) {
      hazard.container.visible = false;
    }

    for (const drop of this.supplyDropPool) {
      drop.container.visible = false;
      drop.lastState = null;
      drop.lastTone = null;
      drop.lastProgress = -1;
      drop.claimAgeSec = 0;
    }

    this.activeTelegraphs.length = 0;
    for (const tg of this.telegraphPool) {
      tg.visible = false;
    }

    for (const afterimage of this.afterimagePool) {
      afterimage.active = false;
      afterimage.graphic.visible = false;
    }

    for (const flash of this.muzzleFlashPool) {
      flash.active = false;
      flash.container.visible = false;
    }

    for (const flash of this.explosionFlashPool) {
      flash.active = false;
      flash.sprite.visible = false;
    }

    for (const spark of this.sparkPool) {
      spark.active = false;
      spark.graphic.visible = false;
    }

    for (const shell of this.shellCasingPool) {
      shell.active = false;
      shell.graphic.visible = false;
    }

    for (const wave of this.shockwavePool) {
      wave.active = false;
      wave.graphic.visible = false;
    }

    for (const bolt of this.chainLightningPool) {
      bolt.active = false;
      bolt.graphic.visible = false;
    }

    this.resetDecals();

    for (const ft of this.floatingTextPool) {
      ft.active = false;
      ft.text.visible = false;
    }

    for (const ind of this.edgeIndicatorPool) {
      ind.container.visible = false;
    }

    this.reticle.visible = false;
  }

  public addTelegraph(ev: Extract<SimEvent, { kind: 'bossTelegraph' }>): void {
    if (this.activeTelegraphs.length >= MAX_ACTIVE_TELEGRAPHS) {
      this.activeTelegraphs.shift();
    }

    const angle = ev.angle ?? 0;
    const length = ev.length ?? (ev.shape === 'beam' ? 650 : 280);
    this.activeTelegraphs.push({
      shape: ev.shape,
      x: ev.x,
      y: ev.y,
      tx: ev.tx ?? ev.x + Math.cos(angle) * length,
      ty: ev.ty ?? ev.y + Math.sin(angle) * length,
      radius: ev.radius ?? 44,
      angle,
      sweepRad: ev.sweepRad ?? 0,
      length,
      durationSec: Math.max(0.05, ev.durationSec),
      elapsedSec: 0,
    });
  }

  public renderFrame(state: RenderFrameState, dt: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    this.animTimeSec += safeDt;

    if (!state.activeMatch) {
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
      this.stormLayer.visible = false;
      this.updatePreviewCamera(safeDt);
      this.reticle.visible = false;
      this.hideEdgeIndicators();
      this.stepFx(safeDt);
      return;
    }

    if (this.shakeIntensity > 0.05) {
      const ang = Math.random() * Math.PI * 2;
      const mag = (0.45 + Math.random() * 0.55) * this.shakeIntensity;
      this.shakeOffsetX = Math.cos(ang) * mag;
      this.shakeOffsetY = Math.sin(ang) * mag;
    } else {
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }

    let localPlayer: RenderPlayerState | null = null;
    for (const p of state.players) {
      if (p.id === state.localPlayerId || p.isLocal) {
        localPlayer = p;
        break;
      }
    }

    const focusTarget: Vec2 | null =
      state.cameraTarget ?? (localPlayer ? { x: localPlayer.x, y: localPlayer.y } : null);
    const lookMouse =
      !state.cameraTarget && localPlayer && localPlayer.lifeState === 'alive'
        ? state.mouseWorld
        : null;

    if (focusTarget) {
      this.updateFollowCamera(focusTarget, lookMouse, safeDt);
    } else {
      this.applyCameraTransform();
    }

    this.syncTempHazards(state.tempHazards ?? []);
    this.stepAndDrawTelegraphs(safeDt);
    this.syncSupplyDrops(state.supplyDrops ?? [], safeDt);
    this.syncXpOrbs(state.xpOrbs ?? []);
    this.syncPickups(state.pickups ?? []);
    this.syncZombies(state.zombies);
    this.syncPlayers(state.players, safeDt);
    this.syncBullets(state.bullets);
    this.stepFx(safeDt);
    this.syncStorm(state.storm);
    this.syncEdgeIndicators(state);

    if (state.showReticle && state.mouseWorld) {
      this.reticle.visible = true;
      this.reticle.position.set(state.mouseWorld.x, state.mouseWorld.y);
    } else {
      this.reticle.visible = false;
    }
  }

  public triggerWeaponRecoil(playerId: string, kickPx = 6): void {
    const current = this.weaponRecoilOffsets.get(playerId) ?? 0;
    this.weaponRecoilOffsets.set(playerId, clamp(current + Math.max(0, kickPx), 0, 12));
  }

  public triggerHitFlash(targetId: string | number, durationSec = 0.08): void {
    const existing = this.hitFlashTimers.get(targetId) ?? 0;
    this.hitFlashTimers.set(targetId, Math.max(existing, Math.max(0.01, durationSec)));
  }

  public addScreenShake(intensity: number): void {
    if (intensity <= 0) {
      return;
    }
    this.shakeIntensity = clamp(this.shakeIntensity + intensity, 0, MAX_SCREEN_SHAKE_PX);
  }

  public spawnShellCasing(
    x: number,
    y: number,
    aimAngle: number,
    color: number = COLORS.playerAmber,
  ): void {
    const shell = this.acquireShellCasing();
    if (!shell) {
      return;
    }
    const ejectAngle = aimAngle + Math.PI * 0.5 + (Math.random() - 0.5) * 0.55;
    const speed = 95 + Math.random() * 85;
    shell.active = true;
    shell.x = x;
    shell.y = y;
    shell.vx = Math.cos(ejectAngle) * speed;
    shell.vy = Math.sin(ejectAngle) * speed;
    shell.vr = (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 14);
    shell.ageSec = 0;
    shell.lifetimeSec = 0.52 + Math.random() * 0.08;
    shell.graphic.visible = true;
    shell.graphic.position.set(x, y);
    shell.graphic.rotation = Math.random() * Math.PI * 2;
    shell.graphic.tint = color;
    shell.graphic.alpha = 0.92;
  }

  public spawnDecal(
    kind: 'ichor' | 'scorch' | 'blood',
    x: number,
    y: number,
    scale = 1,
    tint?: number,
  ): void {
    if (!this.atlas || this.decalPool.length === 0) {
      return;
    }
    const slot = this.decalPool[this.decalHead];
    if (!slot) {
      return;
    }
    this.decalHead = (this.decalHead + 1) % MAX_DECALS;

    let tex: Texture;
    if (kind === 'scorch') {
      tex = this.atlas.decals.scorch;
    } else if (kind === 'blood') {
      tex = this.atlas.decals.blood;
    } else {
      const variants = this.atlas.decals.ichor;
      tex = variants[Math.floor(Math.random() * variants.length)] ?? variants[0] ?? Texture.EMPTY;
    }

    const baseAlpha = kind === 'scorch' ? 0.85 : kind === 'blood' ? 0.72 : 0.78;
    slot.active = true;
    slot.ageSec = 0;
    slot.baseAlpha = baseAlpha;
    slot.sprite.texture = tex;
    slot.sprite.visible = true;
    slot.sprite.position.set(x, y);
    slot.sprite.rotation = Math.random() * Math.PI * 2;
    slot.sprite.scale.set(Math.max(0.25, scale));
    slot.sprite.tint = tint ?? 0xffffff;
    slot.sprite.alpha = baseAlpha;

    if (this.decalLayer.children.length > 1) {
      this.decalLayer.setChildIndex(slot.sprite, this.decalLayer.children.length - 1);
    }
  }

  public spawnDamageNumber(
    x: number,
    y: number,
    amount: number,
    style: DamageEventStyle,
  ): void {
    const slot = this.acquireFloatingText();
    if (!slot) {
      return;
    }
    const rounded = Math.max(1, Math.round(amount));
    const label =
      style === 'crit'
        ? `${rounded}!`
        : style === 'heal'
          ? `+${rounded}`
          : `${rounded}`;

    const startScale = style === 'crit' ? 1.38 : 1.2;
    const baseScale = style === 'crit' ? 1.06 : 1.0;

    slot.active = true;
    slot.ageSec = 0;
    slot.lifetimeSec = 0.72;
    slot.x = x + (Math.random() - 0.5) * 14;
    slot.y = y - 10 + (Math.random() - 0.5) * 8;
    slot.vx = (Math.random() - 0.5) * 28;
    slot.vy = style === 'crit' ? -56 : -44;
    slot.baseScale = baseScale;
    slot.peakScale = startScale;

    slot.text.style = DAMAGE_NUMBER_STYLES[style];
    slot.text.text = label;
    slot.text.visible = true;
    slot.text.position.set(slot.x, slot.y);
    slot.text.scale.set(startScale);
    slot.text.alpha = 1;
  }

  public spawnMuzzleFlash(x: number, y: number, angle: number, color: number): void {
    const flash = this.acquireMuzzleFlash();
    if (!flash) {
      return;
    }
    flash.active = true;
    flash.ageSec = 0;
    flash.lifetimeSec = 0.065;
    flash.container.visible = true;
    flash.container.position.set(x, y);
    flash.container.rotation = angle;
    flash.container.alpha = 0.96;
    flash.container.scale.set(1.0);
    flash.graphic.tint = color;
    flash.halo.tint = color;
  }

  public spawnHitSpark(x: number, y: number, color: number): void {
    const count = 6;
    for (let i = 0; i < count; i++) {
      const spark = this.acquireSpark();
      if (!spark) {
        break;
      }
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 130 + Math.random() * 190;
      spark.active = true;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.ageSec = 0;
      spark.lifetimeSec = 0.16 + Math.random() * 0.1;
      spark.graphic.visible = true;
      spark.graphic.position.set(x, y);
      spark.graphic.rotation = angle;
      spark.graphic.tint = color;
      spark.graphic.alpha = 1;
      spark.graphic.scale.set(0.85 + Math.random() * 0.55);
    }
  }

  public spawnExplosion(x: number, y: number, radius: number, color: number): void {
    const safeRadius = Math.max(24, radius);
    this.spawnExplosionFlash(x, y, safeRadius, color);

    const wave = this.acquireShockwave();
    if (wave) {
      wave.active = true;
      wave.ageSec = 0;
      wave.lifetimeSec = 0.28;
      wave.targetScale = safeRadius / SHOCKWAVE_BASE_RADIUS;
      wave.graphic.visible = true;
      wave.graphic.position.set(x, y);
      wave.graphic.tint = color;
      wave.graphic.alpha = 0.95;
      wave.graphic.scale.set(wave.targetScale * 0.22);
    }

    const sparkCount = clamp(Math.round(safeRadius / 5), 14, 24);
    for (let i = 0; i < sparkCount; i++) {
      const spark = this.acquireSpark();
      if (!spark) {
        break;
      }
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.35;
      const speed = 170 + Math.random() * (safeRadius * 2.4);
      spark.active = true;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.ageSec = 0;
      spark.lifetimeSec = 0.22 + Math.random() * 0.16;
      spark.graphic.visible = true;
      spark.graphic.position.set(x, y);
      spark.graphic.rotation = angle;
      spark.graphic.tint = i % 3 === 0 ? 0xffffff : color;
      spark.graphic.alpha = 1;
      spark.graphic.scale.set(1.1 + Math.random() * 0.8);
    }
  }

  public spawnPulseNova(x: number, y: number, radius: number, color: number): void {
    const safeRadius = Math.max(40, radius);
    this.spawnExplosionFlash(x, y, safeRadius * 0.85, color);

    const outerWave = this.acquireShockwave();
    if (outerWave) {
      outerWave.active = true;
      outerWave.ageSec = 0;
      outerWave.lifetimeSec = 0.34;
      outerWave.targetScale = safeRadius / SHOCKWAVE_BASE_RADIUS;
      outerWave.graphic.visible = true;
      outerWave.graphic.position.set(x, y);
      outerWave.graphic.tint = color;
      outerWave.graphic.alpha = 0.96;
      outerWave.graphic.scale.set(outerWave.targetScale * 0.18);
    }

    const innerWave = this.acquireShockwave();
    if (innerWave) {
      innerWave.active = true;
      innerWave.ageSec = 0;
      innerWave.lifetimeSec = 0.24;
      innerWave.targetScale = (safeRadius * 0.72) / SHOCKWAVE_BASE_RADIUS;
      innerWave.graphic.visible = true;
      innerWave.graphic.position.set(x, y);
      innerWave.graphic.tint = 0xe0f2fe;
      innerWave.graphic.alpha = 0.85;
      innerWave.graphic.scale.set(innerWave.targetScale * 0.22);
    }

    const sparkCount = clamp(Math.round(safeRadius / 9), 12, 22);
    for (let i = 0; i < sparkCount; i++) {
      const spark = this.acquireSpark();
      if (!spark) {
        break;
      }
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.25;
      const speed = 210 + Math.random() * (safeRadius * 1.9);
      spark.active = true;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.ageSec = 0;
      spark.lifetimeSec = 0.2 + Math.random() * 0.14;
      spark.graphic.visible = true;
      spark.graphic.position.set(x, y);
      spark.graphic.rotation = angle;
      spark.graphic.tint = i % 2 === 0 ? color : 0xe0f2fe;
      spark.graphic.alpha = 1;
      spark.graphic.scale.set(1.0 + Math.random() * 0.65);
    }
  }

  public spawnLevelUpBurst(x: number, y: number): void {
    this.spawnExplosionFlash(x, y, 86, COLORS.playerAmber);

    const goldRing = this.acquireShockwave();
    if (goldRing) {
      goldRing.active = true;
      goldRing.ageSec = 0;
      goldRing.lifetimeSec = 0.42;
      goldRing.targetScale = 112 / SHOCKWAVE_BASE_RADIUS;
      goldRing.graphic.visible = true;
      goldRing.graphic.position.set(x, y);
      goldRing.graphic.tint = COLORS.playerAmber;
      goldRing.graphic.alpha = 0.96;
      goldRing.graphic.scale.set(goldRing.targetScale * 0.2);
    }

    const cyanRing = this.acquireShockwave();
    if (cyanRing) {
      cyanRing.active = true;
      cyanRing.ageSec = 0;
      cyanRing.lifetimeSec = 0.3;
      cyanRing.targetScale = 74 / SHOCKWAVE_BASE_RADIUS;
      cyanRing.graphic.visible = true;
      cyanRing.graphic.position.set(x, y);
      cyanRing.graphic.tint = COLORS.playerCyan;
      cyanRing.graphic.alpha = 0.9;
      cyanRing.graphic.scale.set(cyanRing.targetScale * 0.22);
    }

    const sparkCount = 20;
    for (let i = 0; i < sparkCount; i++) {
      const spark = this.acquireSpark();
      if (!spark) {
        break;
      }
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.2;
      const speed = 175 + Math.random() * 215;
      spark.active = true;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.ageSec = 0;
      spark.lifetimeSec = 0.28 + Math.random() * 0.16;
      spark.graphic.visible = true;
      spark.graphic.position.set(x, y);
      spark.graphic.rotation = angle;
      spark.graphic.tint =
        i % 3 === 0 ? COLORS.playerAmber : i % 3 === 1 ? COLORS.playerCyan : 0xffffff;
      spark.graphic.alpha = 1;
      spark.graphic.scale.set(1.15 + Math.random() * 0.7);
    }
  }

  public spawnChainLightning(points: ReadonlyArray<{ x: number; y: number }>): void {
    if (points.length < 2) {
      return;
    }

    const bolt = this.acquireChainLightning();
    const g = bolt.graphic;
    g.clear();

    const jaggedPts: number[] = [];
    const first = points[0];
    if (!first) {
      return;
    }
    jaggedPts.push(first.x, first.y);

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b) {
        continue;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) {
        jaggedPts.push(b.x, b.y);
        continue;
      }

      const nx = -dy / dist;
      const ny = dx / dist;
      const subSegs = clamp(Math.round(dist / 36), 2, 5);
      const maxJitter = clamp(dist * 0.09, 5, 14);

      for (let s = 1; s < subSegs; s++) {
        const t = s / subSegs;
        const offset = (Math.random() - 0.5) * 2 * maxJitter;
        jaggedPts.push(a.x + dx * t + nx * offset, a.y + dy * t + ny * offset);
      }
      jaggedPts.push(b.x, b.y);
    }

    if (jaggedPts.length < 4) {
      return;
    }

    this.tracePolyline(g, jaggedPts);
    g.stroke({ color: COLORS.playerElectric, width: 10, alpha: 0.34 });

    this.tracePolyline(g, jaggedPts);
    g.stroke({ color: 0x38bdf8, width: 4.5, alpha: 0.88 });

    this.tracePolyline(g, jaggedPts);
    g.stroke({ color: 0xffffff, width: 2, alpha: 0.98 });

    for (const pt of points) {
      g.circle(pt.x, pt.y, 7).fill({ color: COLORS.playerElectric, alpha: 0.45 });
      g.circle(pt.x, pt.y, 3).fill({ color: 0xffffff, alpha: 0.96 });
    }

    bolt.active = true;
    bolt.ageSec = 0;
    bolt.lifetimeSec = 0.28;
    g.visible = true;
    g.alpha = 1;
  }

  public spawnSupplyDropClaimBurst(x: number, y: number): void {
    this.spawnExplosionFlash(x, y, SUPPLY_DROP_CAPTURE_RADIUS, COLORS.playerAmber);

    const ring = this.acquireShockwave();
    if (ring) {
      ring.active = true;
      ring.ageSec = 0;
      ring.lifetimeSec = 0.42;
      ring.targetScale = (SUPPLY_DROP_CAPTURE_RADIUS * 1.15) / SHOCKWAVE_BASE_RADIUS;
      ring.graphic.visible = true;
      ring.graphic.position.set(x, y);
      ring.graphic.tint = COLORS.playerAmber;
      ring.graphic.alpha = 0.96;
      ring.graphic.scale.set(ring.targetScale * 0.24);
    }

    const sparkCount = 18;
    for (let i = 0; i < sparkCount; i++) {
      const spark = this.acquireSpark();
      if (!spark) {
        break;
      }
      const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.25;
      const speed = 160 + Math.random() * 200;
      spark.active = true;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.ageSec = 0;
      spark.lifetimeSec = 0.26 + Math.random() * 0.14;
      spark.graphic.visible = true;
      spark.graphic.position.set(x, y);
      spark.graphic.rotation = angle;
      spark.graphic.tint = i % 2 === 0 ? COLORS.playerAmber : 0xfef08a;
      spark.graphic.alpha = 1;
      spark.graphic.scale.set(1.1 + Math.random() * 0.6);
    }
  }

  public screenToWorld(clientX: number, clientY: number): Vec2 {
    if (!this.app) {
      return { x: this.camX, y: this.camY };
    }
    const rect = this.app.canvas.getBoundingClientRect();
    const scaleX = this.worldContainer.scale.x || 1;
    const scaleY = this.worldContainer.scale.y || 1;
    return {
      x: (clientX - rect.left - this.worldContainer.x) / scaleX,
      y: (clientY - rect.top - this.worldContainer.y) / scaleY,
    };
  }

  public destroy(): void {
    if (this.app && this.tickerBound) {
      this.app.ticker.remove(this.handleTicker);
      this.tickerBound = false;
    }
    this.tickCallback = null;
    this.clearDynamicEntities();
    if (this.app) {
      this.app.destroy(true, { children: true });
      this.app = null;
    }
    if (this.atlas) {
      this.atlas.destroy();
      this.atlas = null;
    }
    if (this.host) {
      this.host.replaceChildren();
      this.host = null;
    }
  }

  private readonly handleTicker = (): void => {
    if (!this.app) {
      return;
    }
    const dt = Math.min(0.1, this.app.ticker.deltaMS / 1000);
    if (this.tickCallback) {
      this.tickCallback(dt);
    } else {
      this.renderFrame(
        {
          activeMatch: false,
          localPlayerId: null,
          players: [],
          zombies: [],
          bullets: [],
          mouseWorld: null,
          showReticle: false,
        },
        dt,
      );
    }
  };

  private updatePreviewCamera(dt: number): void {
    if (!this.app) {
      return;
    }
    this.previewTimeSec += dt;
    const center = this.worldSize * 0.5;
    const orbitR = Math.min(340, this.worldSize * 0.14);
    this.camX = center + Math.cos(this.previewTimeSec * 0.18) * orbitR;
    this.camY = center + Math.sin(this.previewTimeSec * 0.13) * orbitR;

    const minDim = Math.min(this.app.screen.width, this.app.screen.height);
    this.zoom = clamp(minDim / 1150, 0.58, 0.92);
    this.applyCameraTransform();
  }

  private updateFollowCamera(
    focusPos: Vec2,
    mouseWorld: Vec2 | null,
    dt: number,
  ): void {
    if (!this.app) {
      return;
    }
    const minDim = Math.min(this.app.screen.width, this.app.screen.height);
    this.zoom = clamp(minDim / 920, 0.78, 1.15);

    let offsetX = 0;
    let offsetY = 0;
    if (mouseWorld) {
      const dx = mouseWorld.x - focusPos.x;
      const dy = mouseWorld.y - focusPos.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        const lookDist = Math.min(MAX_AIM_LOOKAHEAD_PX, dist * 0.14);
        offsetX = (dx / dist) * lookDist;
        offsetY = (dy / dist) * lookDist;
      }
    }

    const halfViewW = (this.app.screen.width * 0.5) / this.zoom;
    const halfViewH = (this.app.screen.height * 0.5) / this.zoom;
    const margin = 120;

    let targetX = focusPos.x + offsetX;
    let targetY = focusPos.y + offsetY;

    if (this.worldSize + margin * 2 > halfViewW * 2) {
      targetX = clamp(targetX, halfViewW - margin, this.worldSize - halfViewW + margin);
    } else {
      targetX = this.worldSize * 0.5;
    }

    if (this.worldSize + margin * 2 > halfViewH * 2) {
      targetY = clamp(targetY, halfViewH - margin, this.worldSize - halfViewH + margin);
    } else {
      targetY = this.worldSize * 0.5;
    }

    if (!this.cameraSnapped) {
      this.camX = targetX;
      this.camY = targetY;
      this.cameraSnapped = true;
    } else {
      const alpha = 1 - Math.exp(-CAMERA_FOLLOW_SPEED * dt);
      this.camX += (targetX - this.camX) * alpha;
      this.camY += (targetY - this.camY) * alpha;
    }

    this.applyCameraTransform();
  }

  private applyCameraTransform(): void {
    if (!this.app) {
      return;
    }
    const viewW = this.app.screen.width;
    const viewH = this.app.screen.height;
    this.worldContainer.scale.set(this.zoom);
    this.worldContainer.position.set(
      viewW * 0.5 - (this.camX + this.shakeOffsetX) * this.zoom,
      viewH * 0.5 - (this.camY + this.shakeOffsetY) * this.zoom,
    );
  }

  private syncTempHazards(tempHazards: readonly MapHazard[]): void {
    let idx = 0;
    for (const h of tempHazards) {
      let pooled = this.tempHazardPool[idx];
      if (!pooled) {
        pooled = this.createPooledTempHazard();
        this.tempHazardPool.push(pooled);
      }
      idx++;

      if (pooled.lastKind !== h.kind) {
        this.redrawTempHazardGeometry(pooled, h.kind);
        pooled.lastKind = h.kind;
      }

      const pulse = 1 + 0.045 * Math.sin(this.animTimeSec * 5.5 + h.id * 1.1);
      const baseScale = Math.max(0.2, h.r / TEMP_HAZARD_BASE_RADIUS);
      pooled.container.visible = true;
      pooled.container.position.set(h.x, h.y);
      pooled.container.scale.set(baseScale * pulse);

      if (h.kind === 'burn_pool') {
        pooled.glow.alpha = 0.72 + 0.28 * Math.sin(this.animTimeSec * 9.5 + h.id);
        pooled.bubbles.alpha = 0.65 + 0.35 * Math.sin(this.animTimeSec * 14 + h.id * 1.7);
        pooled.bubbles.rotation = this.animTimeSec * 0.45 + h.id;
      } else {
        pooled.glow.alpha = 0.68 + 0.32 * Math.sin(this.animTimeSec * 6.2 + h.id);
        pooled.bubbles.alpha = 1;
        pooled.bubbles.rotation = 0;
      }
    }

    for (let i = idx; i < this.tempHazardPool.length; i++) {
      const pooled = this.tempHazardPool[i];
      if (pooled && pooled.container.visible) {
        pooled.container.visible = false;
      }
    }
  }

  public syncSupplyDrops(drops: readonly SnapshotSupplyDrop[], dt = 0): void {
    let idx = 0;
    for (const drop of drops) {
      let pooled = this.supplyDropPool[idx];
      if (!pooled) {
        pooled = this.createPooledSupplyDrop();
        this.supplyDropPool.push(pooled);
      }
      idx++;

      pooled.container.visible = true;
      pooled.container.position.set(drop.x, drop.y);

      if (drop.state === 'incoming') {
        pooled.claimAgeSec = 0;
        const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 7 + drop.id);
        if (pooled.lastState !== 'incoming' || pooled.lastTone !== 'amber') {
          pooled.beaconRing.clear();
          pooled.beaconRing
            .circle(0, 0, SUPPLY_DROP_CAPTURE_RADIUS)
            .fill({ color: COLORS.playerAmber, alpha: 0.08 })
            .stroke({ color: COLORS.playerAmber, width: 2.5, alpha: 0.92 })
            .circle(0, 0, SUPPLY_DROP_CAPTURE_RADIUS * 0.72)
            .stroke({ color: 0xfef08a, width: 1.4, alpha: 0.48 });
          pooled.lastState = 'incoming';
          pooled.lastTone = 'amber';
          pooled.lastProgress = -1;
        }

        pooled.beaconRing.visible = true;
        pooled.beaconRing.alpha = 0.65 + 0.35 * pulse;
        pooled.beaconRing.scale.set(1 + 0.025 * pulse);

        pooled.crosshair.visible = true;
        pooled.crosshair.rotation = this.animTimeSec * 1.45;

        const ratio = clamp(drop.countdownSec / Math.max(0.1, SUPPLY_DROP_TELEGRAPH_SEC), 0, 1);
        const shrunkR = Math.max(6, SUPPLY_DROP_CAPTURE_RADIUS * ratio);
        pooled.countdownRing.visible = true;
        pooled.countdownRing.clear();
        pooled.countdownRing
          .circle(0, 0, shrunkR)
          .stroke({ color: 0xfef08a, width: 2.4, alpha: 0.92 });

        pooled.captureArc.visible = false;
        pooled.crateGraphic.visible = false;
        pooled.claimGlow.visible = false;
      } else if (drop.state === 'landed') {
        pooled.claimAgeSec = 0;
        const tone: 'amber' | 'cyan' | 'crimson' = drop.contested
          ? 'crimson'
          : drop.capturingPlayerId
            ? 'cyan'
            : 'amber';

        if (pooled.lastState !== 'landed' || pooled.lastTone !== tone) {
          const ringColor =
            tone === 'crimson'
              ? COLORS.enemyPvpCrimson
              : tone === 'cyan'
                ? COLORS.playerCyan
                : COLORS.playerAmber;
          pooled.beaconRing.clear();
          pooled.beaconRing
            .circle(0, 0, SUPPLY_DROP_CAPTURE_RADIUS)
            .fill({ color: ringColor, alpha: tone === 'crimson' ? 0.14 : 0.08 })
            .stroke({ color: ringColor, width: 2.6, alpha: 0.88 });
          pooled.lastState = 'landed';
          pooled.lastTone = tone;
          pooled.lastProgress = -1;
        }

        pooled.beaconRing.visible = true;
        if (tone === 'crimson') {
          const contestedPulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 12);
          pooled.beaconRing.alpha = 0.6 + 0.4 * contestedPulse;
          pooled.beaconRing.scale.set(1 + 0.03 * contestedPulse);
        } else {
          pooled.beaconRing.alpha = 0.85 + 0.15 * Math.sin(this.animTimeSec * 5);
          pooled.beaconRing.scale.set(1);
        }

        pooled.crosshair.visible = false;
        pooled.countdownRing.visible = false;
        pooled.claimGlow.visible = false;
        pooled.crateGraphic.visible = true;

        const progress = clamp(drop.captureProgress, 0, 1);
        if (progress > 0.005) {
          pooled.captureArc.visible = true;
          if (Math.abs(progress - pooled.lastProgress) > 0.004) {
            const arcR = SUPPLY_DROP_CAPTURE_RADIUS;
            const startAng = -Math.PI * 0.5;
            const endAng = startAng + Math.PI * 2 * progress;
            const arcColor = drop.contested ? COLORS.enemyPvpCrimson : COLORS.playerCyan;
            pooled.captureArc.clear();
            pooled.captureArc
              .moveTo(Math.cos(startAng) * arcR, Math.sin(startAng) * arcR)
              .arc(0, 0, arcR, startAng, endAng)
              .stroke({ color: arcColor, width: 5.5, alpha: 0.98 });
            pooled.lastProgress = progress;
          }
        } else {
          pooled.captureArc.visible = false;
          pooled.lastProgress = -1;
        }
      } else {
        if (pooled.lastState !== 'claimed') {
          pooled.claimAgeSec = 0;
          pooled.lastState = 'claimed';
          pooled.lastTone = 'amber';
          pooled.lastProgress = -1;
        }
        pooled.claimAgeSec += dt;
        const fadeT = clamp(1 - pooled.claimAgeSec / 0.5, 0, 1);
        pooled.beaconRing.visible = false;
        pooled.countdownRing.visible = false;
        pooled.crosshair.visible = false;
        pooled.captureArc.visible = false;
        pooled.crateGraphic.visible = false;
        if (fadeT > 0) {
          pooled.claimGlow.visible = true;
          pooled.claimGlow.alpha = fadeT;
          pooled.claimGlow.scale.set(0.75 + (1 - fadeT) * 0.75);
        } else {
          pooled.claimGlow.visible = false;
        }
      }
    }

    for (let i = idx; i < this.supplyDropPool.length; i++) {
      const pooled = this.supplyDropPool[i];
      if (pooled && pooled.container.visible) {
        pooled.container.visible = false;
        pooled.lastState = null;
        pooled.lastTone = null;
        pooled.lastProgress = -1;
        pooled.claimAgeSec = 0;
      }
    }
  }

  private syncXpOrbs(orbs: readonly SnapshotXpOrb[]): void {
    let idx = 0;
    for (const orb of orbs) {
      let pooled = this.xpOrbPool[idx];
      if (!pooled) {
        pooled = this.createPooledXpOrb();
        this.xpOrbPool.push(pooled);
      }
      idx++;

      const isHighValue = orb.value >= XP_ORB_HIGH_VALUE_THRESHOLD;
      const phase = this.animTimeSec * 4.6 + orb.id * 0.73;
      const bobY = Math.sin(phase) * 2.4;
      const pulse = 1 + 0.1 * Math.sin(phase * 1.35);
      const baseScale = isHighValue ? 1.34 : 0.96;

      pooled.container.visible = true;
      pooled.container.position.set(orb.x, orb.y + bobY);
      pooled.container.scale.set(baseScale * pulse);
      pooled.halo.alpha = 0.42 + 0.18 * Math.sin(phase * 1.35);

      if (isHighValue) {
        pooled.halo.tint = 0xfbbf24;
        pooled.gem.tint = 0xfde047;
        pooled.core.tint = 0xffffff;
      } else {
        pooled.halo.tint = 0x22d3ee;
        pooled.gem.tint = 0x34d399;
        pooled.core.tint = 0xecfeff;
      }
    }

    for (let i = idx; i < this.xpOrbPool.length; i++) {
      const pooled = this.xpOrbPool[i];
      if (pooled && pooled.container.visible) {
        pooled.container.visible = false;
      }
    }
  }

  public syncPickups(pickups: readonly SnapshotPickup[]): void {
    let idx = 0;
    for (const pickup of pickups) {
      let pooled = this.pickupPool[idx];
      if (!pooled) {
        pooled = this.createPooledPickup();
        this.pickupPool.push(pooled);
      }
      idx++;

      const phase = this.animTimeSec * 4.2 + pickup.id * 0.85;
      const bobY = Math.sin(phase) * 2.6;
      pooled.container.visible = true;
      pooled.container.position.set(pickup.x, pickup.y + bobY);

      if (pickup.kind === 'medkit') {
        const pulse = 1 + 0.08 * Math.sin(phase * 1.4);
        pooled.container.scale.set(pulse);
        pooled.medkitGraphic.visible = true;
        pooled.orbGraphic.visible = false;
        pooled.halo.tint = 0x22c55e;
        pooled.halo.alpha = 0.36 + 0.22 * Math.sin(phase * 1.4);
        pooled.halo.scale.set(1.0 + 0.14 * Math.sin(phase * 1.4));
      } else {
        const pulse = 1 + 0.1 * Math.sin(phase * 1.5);
        const shimmer = 0.5 + 0.5 * Math.sin(this.animTimeSec * 6.0 + pickup.id);
        pooled.container.scale.set(pulse);
        pooled.medkitGraphic.visible = false;
        pooled.orbGraphic.visible = true;
        pooled.orbGraphic.rotation = this.animTimeSec * 2.4 + pickup.id * 0.6;
        pooled.halo.tint = shimmer > 0.5 ? 0xfbbf24 : 0xc084fc;
        pooled.halo.alpha = 0.44 + 0.26 * shimmer;
        pooled.halo.scale.set(1.12 + 0.18 * shimmer);
      }
    }

    for (let i = idx; i < this.pickupPool.length; i++) {
      const pooled = this.pickupPool[i];
      if (pooled && pooled.container.visible) {
        pooled.container.visible = false;
      }
    }
  }

  private syncStorm(storm?: StormState): void {
    if (!storm) {
      this.stormLayer.visible = false;
      return;
    }

    this.stormLayer.visible = true;
    const cx = storm.currentX;
    const cy = storm.currentY;
    const r = Math.max(0, storm.currentRadius);
    const nx = storm.nextX;
    const ny = storm.nextY;
    const nr = Math.max(0, storm.nextRadius);

    const key = `${cx.toFixed(1)},${cy.toFixed(1)},${r.toFixed(1)},${nx.toFixed(1)},${ny.toFixed(1)},${nr.toFixed(1)},${this.worldSize}`;
    if (key !== this.lastStormKey) {
      this.lastStormKey = key;

      const offsetDist = Math.max(
        Math.abs(cx - this.worldSize * 0.5),
        Math.abs(cy - this.worldSize * 0.5),
      );
      const margin = Math.max(
        600,
        Math.ceil(r + offsetDist - this.worldSize * 0.5 + 300),
      );

      this.stormFogGraphic.clear();
      if (r <= 1) {
        this.stormFogGraphic
          .rect(-margin, -margin, this.worldSize + margin * 2, this.worldSize + margin * 2)
          .fill({ color: 0x0b2e16, alpha: 0.42 });
      } else {
        this.stormFogGraphic
          .rect(-margin, -margin, this.worldSize + margin * 2, this.worldSize + margin * 2)
          .circle(cx, cy, r)
          .cut()
          .fill({ color: 0x0b2e16, alpha: 0.42 });
      }

      this.stormRingGraphic.clear();
      if (r > 1) {
        this.stormRingGraphic
          .circle(cx, cy, r)
          .stroke({ color: COLORS.stormRing, width: 14, alpha: 0.24 })
          .circle(cx, cy, r)
          .stroke({ color: COLORS.stormRing, width: 6, alpha: 0.58 })
          .circle(cx, cy, r)
          .stroke({ color: 0x4ade80, width: 2.5, alpha: 0.96 });
      }

      this.stormNextRingGraphic.clear();
      if (nr > 0) {
        const segments = 48;
        const step = (Math.PI * 2) / segments;
        const dashArc = step * 0.54;
        for (let i = 0; i < segments; i++) {
          const startA = i * step;
          const endA = startA + dashArc;
          this.stormNextRingGraphic
            .moveTo(nx + Math.cos(startA) * nr, ny + Math.sin(startA) * nr)
            .arc(nx, ny, nr, startA, endA);
        }
        this.stormNextRingGraphic.stroke({ color: 0xf8fafc, width: 2, alpha: 0.78 });
      }
    }

    this.stormRingGraphic.alpha = storm.shrinking
      ? 0.78 + 0.22 * Math.sin(this.animTimeSec * 6.5)
      : 0.88 + 0.12 * Math.sin(this.animTimeSec * 3.0);
  }

  private stepAndDrawTelegraphs(dt: number): void {
    for (let i = this.activeTelegraphs.length - 1; i >= 0; i--) {
      const t = this.activeTelegraphs[i];
      if (!t) {
        continue;
      }
      t.elapsedSec += dt;
      if (t.elapsedSec >= t.durationSec) {
        this.activeTelegraphs.splice(i, 1);
      }
    }

    let poolIdx = 0;
    for (const tg of this.activeTelegraphs) {
      let gfx = this.telegraphPool[poolIdx];
      if (!gfx) {
        gfx = new Graphics();
        this.telegraphLayer.addChild(gfx);
        this.telegraphPool.push(gfx);
      }
      poolIdx++;

      const progress = clamp(tg.elapsedSec / tg.durationSec, 0, 1);
      gfx.visible = true;
      gfx.clear();

      if (tg.shape === 'line') {
        const dx = tg.tx - tg.x;
        const dy = tg.ty - tg.y;
        const dist = Math.max(12, Math.hypot(dx, dy));
        const angle = Math.atan2(dy, dx);
        const halfW = clamp(tg.radius, 16, 68);

        gfx.position.set(tg.x, tg.y);
        gfx.rotation = angle;

        // Glowing red corridor + advancing charge fill
        gfx
          .rect(0, -halfW, dist, halfW * 2)
          .fill({ color: COLORS.telegraphRed, alpha: 0.14 });
        gfx
          .rect(0, -halfW, dist * progress, halfW * 2)
          .fill({ color: COLORS.telegraphRed, alpha: 0.28 });

        // Dashed corridor rails + center dash guide
        for (let seg = 0; seg < dist; seg += 24) {
          const endSeg = Math.min(dist, seg + 14);
          gfx.moveTo(seg, -halfW).lineTo(endSeg, -halfW);
          gfx.moveTo(seg, halfW).lineTo(endSeg, halfW);
          gfx.moveTo(seg, 0).lineTo(endSeg, 0);
        }
        gfx.stroke({ color: COLORS.telegraphRed, width: 2, alpha: 0.88 });

        // Leading charge front + end cap
        gfx
          .moveTo(dist * progress, -halfW)
          .lineTo(dist * progress, halfW)
          .stroke({ color: 0xfca5a5, width: 2.5, alpha: 0.95 })
          .moveTo(dist, -halfW)
          .lineTo(dist, halfW)
          .stroke({ color: COLORS.telegraphRed, width: 2.2, alpha: 0.92 });
      } else if (tg.shape === 'circle') {
        const r = Math.max(10, tg.radius);
        gfx.position.set(tg.x, tg.y);
        gfx.rotation = 0;

        gfx
          .circle(0, 0, r)
          .fill({ color: COLORS.telegraphRed, alpha: 0.11 })
          .stroke({ color: COLORS.telegraphRed, width: 2.5, alpha: 0.92 });

        const innerR = Math.max(2, r * progress);
        gfx
          .circle(0, 0, innerR)
          .fill({ color: COLORS.telegraphRed, alpha: 0.22 + 0.28 * progress })
          .stroke({ color: 0xfca5a5, width: 1.5, alpha: 0.88 });

        const tickIn = Math.max(4, r - 8);
        gfx
          .moveTo(-r, 0)
          .lineTo(-tickIn, 0)
          .moveTo(tickIn, 0)
          .lineTo(r, 0)
          .moveTo(0, -r)
          .lineTo(0, -tickIn)
          .moveTo(0, tickIn)
          .lineTo(0, r)
          .stroke({ color: 0xfca5a5, width: 1.75, alpha: 0.8 });
      } else if (tg.shape === 'blink') {
        const r = Math.max(10, tg.radius);
        const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 14);
        gfx.position.set(tg.x, tg.y);
        gfx.rotation = this.animTimeSec * 2.0;

        gfx
          .circle(0, 0, r)
          .fill({ color: COLORS.zombieNecroViolet, alpha: 0.12 + 0.12 * pulse })
          .stroke({
            color: COLORS.zombieNecroViolet,
            width: 2.5,
            alpha: 0.65 + 0.35 * pulse,
          });

        const innerR = Math.max(4, r * (1 - progress * 0.65));
        gfx
          .circle(0, 0, innerR)
          .stroke({ color: 0xf0abfc, width: 2, alpha: 0.92 });

        const tickOut = r + 5;
        const tickIn = Math.max(3, r - 5);
        gfx
          .moveTo(-tickOut, 0)
          .lineTo(-tickIn, 0)
          .moveTo(tickIn, 0)
          .lineTo(tickOut, 0)
          .moveTo(0, -tickOut)
          .lineTo(0, -tickIn)
          .moveTo(0, tickIn)
          .lineTo(0, tickOut)
          .stroke({ color: 0xf5d0fe, width: 2, alpha: 0.9 });
      } else {
        // 'beam': warning lock-on targeting laser (sweepRad === 0) or blazing sweeping plasma beam
        const len = Math.max(48, tg.length);
        gfx.position.set(tg.x, tg.y);

        if (Math.abs(tg.sweepRad) > 0.001) {
          gfx.rotation = 0;
          const curAngle = tg.angle + tg.sweepRad * progress;
          const endX = Math.cos(curAngle) * len;
          const endY = Math.sin(curAngle) * len;

          const sectorStart = Math.min(tg.angle, tg.angle + tg.sweepRad);
          const sectorEnd = Math.max(tg.angle, tg.angle + tg.sweepRad);
          gfx
            .moveTo(0, 0)
            .lineTo(Math.cos(sectorStart) * len, Math.sin(sectorStart) * len)
            .arc(0, 0, len, sectorStart, sectorEnd)
            .lineTo(0, 0)
            .fill({ color: COLORS.zombieNecroViolet, alpha: 0.08 });

          const flicker = 0.88 + 0.12 * Math.sin(this.animTimeSec * 28);
          gfx
            .moveTo(0, 0)
            .lineTo(endX, endY)
            .stroke({ color: COLORS.zombieNecroViolet, width: 24, alpha: 0.36 * flicker })
            .moveTo(0, 0)
            .lineTo(endX, endY)
            .stroke({ color: 0xe879f9, width: 12, alpha: 0.86 * flicker })
            .moveTo(0, 0)
            .lineTo(endX, endY)
            .stroke({ color: 0xffffff, width: 5, alpha: 0.98 });

          gfx
            .circle(0, 0, 16)
            .fill({ color: COLORS.zombieNecroViolet, alpha: 0.45 })
            .circle(0, 0, 7)
            .fill({ color: 0xffffff, alpha: 0.95 })
            .circle(endX, endY, 10)
            .fill({ color: 0xe879f9, alpha: 0.7 });
        } else {
          const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 20);
          const intensity = 0.3 + 0.7 * progress;
          gfx.rotation = tg.angle;

          gfx
            .moveTo(0, 0)
            .lineTo(len, 0)
            .stroke({
              color: COLORS.zombieNecroViolet,
              width: 12 + 8 * progress,
              alpha: (0.12 + 0.16 * pulse) * intensity,
            })
            .moveTo(0, 0)
            .lineTo(len, 0)
            .stroke({
              color: COLORS.telegraphRed,
              width: 4 + 4 * progress,
              alpha: (0.4 + 0.35 * pulse) * intensity,
            })
            .moveTo(0, 0)
            .lineTo(len, 0)
            .stroke({
              color: 0xfca5a5,
              width: 1.8,
              alpha: 0.55 + 0.45 * progress,
            })
            .circle(0, 0, 12 - 5 * progress)
            .stroke({
              color: COLORS.telegraphRed,
              width: 2,
              alpha: (0.5 + 0.4 * pulse) * intensity,
            });
        }
      }
    }

    for (let i = poolIdx; i < this.telegraphPool.length; i++) {
      const gfx = this.telegraphPool[i];
      if (gfx && gfx.visible) {
        gfx.visible = false;
      }
    }
  }

  private syncZombies(zombies: readonly RenderZombieState[]): void {
    const seenIds = new Set<number>();

    for (const z of zombies) {
      seenIds.add(z.id);
      let rig = this.activeZombieRigs.get(z.id);
      if (!rig) {
        rig = this.acquireZombieRig();
        this.activeZombieRigs.set(z.id, rig);
      }

      rig.container.visible = true;
      rig.container.position.set(z.x, z.y);
      rig.hullGroup.rotation = z.angle;

      const bossPhase = z.bossPhase ?? 1;

      if (
        rig.lastArchetype !== z.archetype ||
        rig.lastIsBoss !== z.isBoss ||
        rig.lastIsMiniBoss !== z.isMiniBoss ||
        rig.lastBossPhase !== bossPhase ||
        Math.abs(rig.lastRadius - z.radius) > 0.25
      ) {
        this.redrawZombieRigGeometry(rig, z);
        rig.lastArchetype = z.archetype;
        rig.lastIsBoss = z.isBoss;
        rig.lastIsMiniBoss = z.isMiniBoss;
        rig.lastBossPhase = bossPhase;
        rig.lastRadius = z.radius;
      }

      if (z.isBoss) {
        if (z.archetype === 'broodmother') {
          const pulse = 1 + 0.035 * Math.sin(this.animTimeSec * 4.5 + z.id);
          rig.hullGroup.scale.set(pulse);
          rig.hullGroup.position.y = 0;
        } else if (z.archetype === 'plague_archon') {
          rig.hullGroup.scale.set(1);
          rig.hullGroup.position.y = Math.sin(this.animTimeSec * 3.5 + z.id) * 4;
        } else {
          rig.hullGroup.scale.set(1);
          rig.hullGroup.position.y = 0;
        }

        const spinMult = bossPhase === 2 ? 1.85 : 1;
        rig.auraGraphic.rotation = this.animTimeSec * 0.85 * spinMult;
        rig.secondaryAuraGraphic.rotation = -this.animTimeSec * 1.25 * spinMult;

        if (bossPhase === 2) {
          const ragePulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * 9.5 + z.id);
          rig.auraGraphic.alpha = 0.78 + 0.22 * ragePulse;
          rig.auraGraphic.scale.set(1 + 0.06 * ragePulse);
          rig.secondaryAuraGraphic.alpha = 0.72 + 0.28 * (1 - ragePulse);
          rig.secondaryAuraGraphic.scale.set(1 + 0.04 * (1 - ragePulse));
        } else {
          rig.auraGraphic.alpha = 0.76 + 0.24 * Math.sin(this.animTimeSec * 5 + z.id);
          rig.auraGraphic.scale.set(1);
          rig.secondaryAuraGraphic.alpha = 0.75 + 0.2 * Math.cos(this.animTimeSec * 4.2 + z.id);
          rig.secondaryAuraGraphic.scale.set(1);
        }
      } else if (z.archetype === 'bloater') {
        const pulse = 1 + 0.08 * Math.sin(this.animTimeSec * 7 + z.id * 0.7);
        rig.hullGroup.scale.set(pulse);
        rig.hullGroup.position.y = 0;
      } else if (z.archetype === 'necro_lich') {
        rig.hullGroup.scale.set(1);
        rig.hullGroup.position.y = Math.sin(this.animTimeSec * 4.5 + z.id) * 3.5;
      } else {
        rig.hullGroup.scale.set(1);
        rig.hullGroup.position.y = 0;
      }

      if (!z.isBoss && z.isMiniBoss) {
        rig.auraGraphic.rotation = 0;
        rig.auraGraphic.scale.set(1);
        rig.auraGraphic.alpha = 0.8 + 0.2 * Math.sin(this.animTimeSec * 4 + z.id);
        rig.secondaryAuraGraphic.visible = false;
      } else if (!z.isBoss) {
        rig.auraGraphic.rotation = 0;
        rig.auraGraphic.scale.set(1);
        rig.secondaryAuraGraphic.visible = false;
      }

      rig.chillRing.visible = z.slowed;
      const isFlashing = (this.hitFlashTimers.get(z.id) ?? 0) > 0;
      rig.bodySprite.tint = isFlashing ? 0xffffff : z.slowed ? 0x7dd3fc : 0xffffff;
      rig.bodyFlashSprite.visible = isFlashing;

      const showHp = z.maxHp > 0 && z.hp < z.maxHp;
      rig.hpGroup.visible = showHp;
      if (showHp) {
        const ratio = clamp(z.hp / z.maxHp, 0, 1);
        rig.hpBarFill.scale.x = ratio;
      }
    }

    for (const [id, rig] of this.activeZombieRigs) {
      if (!seenIds.has(id)) {
        rig.container.visible = false;
        rig.bodyFlashSprite.visible = false;
        this.freeZombieRigs.push(rig);
        this.activeZombieRigs.delete(id);
      }
    }
  }

  private syncPlayers(players: readonly RenderPlayerState[], dt: number): void {
    const seenIds = new Set<string>();

    for (const player of players) {
      seenIds.add(player.id);
      let rig = this.activePlayerRigs.get(player.id);
      if (!rig) {
        rig = this.acquirePlayerRig();
        this.activePlayerRigs.set(player.id, rig);
      }

      if (player.lifeState === 'spectating') {
        rig.container.visible = false;
        this.dashTrailCooldowns.delete(player.id);
        continue;
      }

      rig.container.visible = true;
      rig.container.position.set(player.x, player.y);
      rig.hullGroup.rotation = player.aimAngle;

      const weaponColor = STARTER_WEAPONS[player.weaponId].base.color;
      const isEnemy = player.isEnemy === true;
      const isDowned = player.lifeState === 'downed';
      const isAlive = player.lifeState === 'alive';
      const bodyColor = isEnemy ? COLORS.enemyPvpCrimson : weaponColor;
      const evolvedId = player.evolvedWeaponId ?? null;
      const rigVariant: SurvivorTextureKey = isDowned
        ? 'downed'
        : isEnemy
          ? 'enemy'
          : player.isLocal
            ? 'local'
            : 'ally';

      if (
        rig.lastWeaponId !== player.weaponId ||
        rig.lastEvolvedWeaponId !== evolvedId ||
        rig.lastBodyColor !== bodyColor ||
        rig.lastRigVariant !== rigVariant
      ) {
        this.redrawPlayerRigGeometry(
          rig,
          player.weaponId,
          evolvedId,
          bodyColor,
          rigVariant,
        );
        rig.lastWeaponId = player.weaponId;
        rig.lastEvolvedWeaponId = evolvedId;
        rig.lastBodyColor = bodyColor;
        rig.lastRigVariant = rigVariant;
      }

      if (rig.lastNickname !== player.nickname) {
        rig.nameText.text = player.nickname;
        rig.lastNickname = player.nickname;
      }
      rig.nameText.tint = isEnemy ? 0xfda4af : 0xffffff;

      let recoil = this.weaponRecoilOffsets.get(player.id) ?? 0;
      if (recoil > 0) {
        recoil *= Math.exp(-24 * dt);
        if (recoil < 0.05) {
          this.weaponRecoilOffsets.delete(player.id);
          recoil = 0;
        } else {
          this.weaponRecoilOffsets.set(player.id, recoil);
        }
      }
      rig.weaponSprite.position.set(WEAPON_MOUNT_X - recoil, WEAPON_MOUNT_Y);

      const isFlashing = (this.hitFlashTimers.get(player.id) ?? 0) > 0;
      rig.bodyFlashSprite.visible = isFlashing;

      rig.dashAura.visible = !isDowned && player.dashing;
      rig.hitboxDot.visible = player.isLocal && isAlive;

      const showShieldHalo = !isDowned && player.shield > 0;
      rig.shieldHalo.visible = showShieldHalo;
      if (showShieldHalo) {
        rig.shieldHalo.alpha = 0.78 + 0.22 * Math.sin(this.animTimeSec * 5.5);
      }

      this.syncPlayerSubWeapons(rig, player, isAlive);

      if (isDowned) {
        rig.container.alpha = 0.76;
        rig.reviveZoneRing.visible = true;
        rig.reviveZoneRing.alpha = 0.55 + 0.35 * Math.sin(this.animTimeSec * 6.5);

        const reviveProgress = clamp(player.reviveProgress ?? 0, 0, 1);
        if (reviveProgress > 0) {
          rig.reviveProgressArc.visible = true;
          if (Math.abs(reviveProgress - rig.lastReviveProgress) > 0.005) {
            const arcR = PLAYER_VISUAL_RADIUS + 10;
            const startAng = -Math.PI * 0.5;
            const endAng = startAng + Math.PI * 2 * reviveProgress;
            rig.reviveProgressArc.clear();
            rig.reviveProgressArc
              .moveTo(Math.cos(startAng) * arcR, Math.sin(startAng) * arcR)
              .arc(0, 0, arcR, startAng, endAng)
              .stroke({ color: COLORS.playerCyan, width: 4.5, alpha: 0.98 });
            rig.lastReviveProgress = reviveProgress;
          }
        } else {
          rig.reviveProgressArc.visible = false;
          rig.lastReviveProgress = -1;
        }
      } else {
        rig.container.alpha = player.dashing ? 0.92 : 1.0;
        rig.reviveZoneRing.visible = false;
        rig.reviveProgressArc.visible = false;
        rig.lastReviveProgress = -1;
      }

      const showHud = !player.isLocal;
      rig.hudGroup.visible = showHud;
      if (showHud) {
        const hpRatio = player.maxHp > 0 ? clamp(player.hp / player.maxHp, 0, 1) : 0;
        const shieldRatio = player.maxHp > 0 ? clamp(player.shield / player.maxHp, 0, 1) : 0;
        rig.hpBarFill.scale.x = hpRatio;
        rig.hpBarFill.tint = isDowned
          ? COLORS.telegraphRed
          : player.isEnemy
            ? COLORS.enemyPvpCrimson
            : 0x22c55e;
        rig.shieldBarFill.visible = !isDowned && shieldRatio > 0;
        rig.shieldBarFill.scale.x = shieldRatio;
      }

      if (player.dashing && player.lifeState === 'alive') {
        const cd = (this.dashTrailCooldowns.get(player.id) ?? 0) - dt;
        if (cd <= 0) {
          this.spawnAfterimage(player.x, player.y, bodyColor);
          this.dashTrailCooldowns.set(player.id, 0.028);
        } else {
          this.dashTrailCooldowns.set(player.id, cd);
        }
      } else {
        this.dashTrailCooldowns.delete(player.id);
      }
    }

    for (const [id, rig] of this.activePlayerRigs) {
      if (!seenIds.has(id)) {
        rig.container.visible = false;
        rig.bodyFlashSprite.visible = false;
        this.freePlayerRigs.push(rig);
        this.activePlayerRigs.delete(id);
        this.dashTrailCooldowns.delete(id);
      }
    }
  }

  private syncBullets(bullets: readonly RenderBulletState[]): void {
    for (const pooled of this.bulletPool) {
      pooled.inUse = false;
    }

    let poolIdx = 0;
    for (const bullet of bullets) {
      let pooled = this.bulletPool[poolIdx];
      if (!pooled) {
        pooled = this.createPooledBullet();
        this.bulletPool.push(pooled);
      }
      poolIdx++;

      pooled.inUse = true;
      pooled.container.visible = true;
      pooled.container.position.set(bullet.x, bullet.y);
      pooled.container.rotation = Math.atan2(bullet.vy, bullet.vx);

      const isEnemyBullet =
        bullet.faction === 'zombie' || bullet.faction === 'boss' || bullet.isEnemyPvp;

      let color = bullet.color;
      if (bullet.isEnemyPvp) {
        color = COLORS.enemyPvpCrimson;
      } else if (bullet.faction === 'zombie' && color === 0) {
        color = COLORS.zombieAcidLime;
      } else if (bullet.faction === 'boss' && color === 0) {
        color = COLORS.zombieNecroViolet;
      }

      const speed = Math.hypot(bullet.vx, bullet.vy);
      const isRail =
        bullet.isRail === true ||
        (bullet.faction === 'player' &&
          !bullet.isEnemyPvp &&
          bullet.piercing &&
          speed >= 1350 &&
          bullet.color === COLORS.playerElectric);

      if (isRail) {
        pooled.roundHalo.visible = false;
        pooled.roundRim.visible = false;
        pooled.roundBody.visible = false;
        pooled.roundCore.visible = false;
        pooled.railHalo.visible = true;
        pooled.railBody.visible = true;
        pooled.railCore.visible = true;

        const scale = Math.max(0.7, bullet.radius / 6);
        pooled.railHalo.scale.set(scale * 1.15, scale * 0.44);
        pooled.railHalo.alpha = 0.72;
        pooled.railBody.scale.set(scale);
        pooled.railCore.scale.set(scale);
        pooled.railHalo.tint = color;
        pooled.railBody.tint = color;
      } else {
        pooled.railHalo.visible = false;
        pooled.railBody.visible = false;
        pooled.railCore.visible = false;
        pooled.roundHalo.visible = true;
        pooled.roundBody.visible = true;
        pooled.roundCore.visible = true;

        const scale = Math.max(0.38, bullet.radius / BULLET_BASE_RADIUS);
        pooled.roundBody.scale.set(scale);
        pooled.roundBody.tint = color;
        pooled.roundHalo.tint = color;

        if (isEnemyBullet) {
          pooled.roundHalo.scale.set(scale * 0.92);
          pooled.roundHalo.alpha = 0.72;
          pooled.roundRim.visible = true;
          pooled.roundRim.scale.set(scale);
          pooled.roundRim.tint = color;
          pooled.roundCore.scale.set(scale * 1.15);
        } else {
          pooled.roundHalo.scale.set(scale * 0.78);
          pooled.roundHalo.alpha = 0.56;
          pooled.roundRim.visible = false;
          pooled.roundCore.scale.set(scale);
        }
      }
    }

    for (let i = poolIdx; i < this.bulletPool.length; i++) {
      const pooled = this.bulletPool[i];
      if (pooled && pooled.container.visible) {
        pooled.container.visible = false;
      }
    }
  }

  private stepFx(dt: number): void {
    for (const [id, rem] of this.hitFlashTimers) {
      const next = rem - dt;
      if (next <= 0) {
        this.hitFlashTimers.delete(id);
      } else {
        this.hitFlashTimers.set(id, next);
      }
    }

    if (this.shakeIntensity > 0) {
      this.shakeIntensity *= Math.exp(-15 * dt);
      if (this.shakeIntensity < 0.1) {
        this.shakeIntensity = 0;
      }
    }

    for (const ghost of this.afterimagePool) {
      if (!ghost.active) {
        continue;
      }
      ghost.ageSec += dt;
      if (ghost.ageSec >= ghost.lifetimeSec) {
        ghost.active = false;
        ghost.graphic.visible = false;
        continue;
      }
      const t = 1 - ghost.ageSec / ghost.lifetimeSec;
      ghost.graphic.alpha = 0.45 * t * t;
      ghost.graphic.scale.set(ghost.startScale * (0.72 + 0.28 * t));
    }

    for (const flash of this.muzzleFlashPool) {
      if (!flash.active) {
        continue;
      }
      flash.ageSec += dt;
      if (flash.ageSec >= flash.lifetimeSec) {
        flash.active = false;
        flash.container.visible = false;
        continue;
      }
      const t = 1 - flash.ageSec / flash.lifetimeSec;
      flash.container.alpha = t;
      flash.container.scale.set(0.65 + 0.55 * t);
    }

    for (const flash of this.explosionFlashPool) {
      if (!flash.active) {
        continue;
      }
      flash.ageSec += dt;
      if (flash.ageSec >= flash.lifetimeSec) {
        flash.active = false;
        flash.sprite.visible = false;
        continue;
      }
      const p = flash.ageSec / flash.lifetimeSec;
      const eased = 1 - (1 - p) * (1 - p);
      flash.sprite.scale.set(
        flash.startScale + (flash.endScale - flash.startScale) * eased,
      );
      flash.sprite.alpha = (1 - p) * (1 - p) * 0.92;
    }

    const drag = Math.exp(-7.5 * dt);
    for (const spark of this.sparkPool) {
      if (!spark.active) {
        continue;
      }
      spark.ageSec += dt;
      if (spark.ageSec >= spark.lifetimeSec) {
        spark.active = false;
        spark.graphic.visible = false;
        continue;
      }
      spark.vx *= drag;
      spark.vy *= drag;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      const t = 1 - spark.ageSec / spark.lifetimeSec;
      spark.graphic.position.set(spark.x, spark.y);
      spark.graphic.alpha = t;
    }

    const shellDrag = Math.exp(-5.8 * dt);
    for (const shell of this.shellCasingPool) {
      if (!shell.active) {
        continue;
      }
      shell.ageSec += dt;
      if (shell.ageSec >= shell.lifetimeSec) {
        shell.active = false;
        shell.graphic.visible = false;
        continue;
      }
      shell.vx *= shellDrag;
      shell.vy *= shellDrag;
      shell.x += shell.vx * dt;
      shell.y += shell.vy * dt;
      shell.graphic.position.set(shell.x, shell.y);
      shell.graphic.rotation += shell.vr * dt;
      const p = shell.ageSec / shell.lifetimeSec;
      shell.graphic.alpha = p > 0.6 ? clamp((1 - p) / 0.4, 0, 1) * 0.92 : 0.92;
    }

    for (const wave of this.shockwavePool) {
      if (!wave.active) {
        continue;
      }
      wave.ageSec += dt;
      if (wave.ageSec >= wave.lifetimeSec) {
        wave.active = false;
        wave.graphic.visible = false;
        continue;
      }
      const p = wave.ageSec / wave.lifetimeSec;
      const eased = 1 - (1 - p) * (1 - p);
      wave.graphic.scale.set(wave.targetScale * (0.22 + 0.78 * eased));
      wave.graphic.alpha = (1 - p) * 0.92;
    }

    for (const bolt of this.chainLightningPool) {
      if (!bolt.active) {
        continue;
      }
      bolt.ageSec += dt;
      if (bolt.ageSec >= bolt.lifetimeSec) {
        bolt.active = false;
        bolt.graphic.visible = false;
        continue;
      }
      const t = 1 - bolt.ageSec / bolt.lifetimeSec;
      const flicker = 0.82 + 0.18 * Math.sin(this.animTimeSec * 48 + bolt.ageSec * 30);
      bolt.graphic.alpha = t * flicker;
    }

    for (const decal of this.decalPool) {
      if (!decal.active) {
        continue;
      }
      decal.ageSec += dt;
      if (decal.ageSec >= DECAL_HOLD_SEC + DECAL_FADE_SEC) {
        decal.active = false;
        decal.sprite.visible = false;
        continue;
      }
      if (decal.ageSec > DECAL_HOLD_SEC) {
        const fadeT = 1 - (decal.ageSec - DECAL_HOLD_SEC) / DECAL_FADE_SEC;
        decal.sprite.alpha = decal.baseAlpha * clamp(fadeT, 0, 1);
      }
    }

    for (const ft of this.floatingTextPool) {
      if (!ft.active) {
        continue;
      }
      ft.ageSec += dt;
      if (ft.ageSec >= ft.lifetimeSec) {
        ft.active = false;
        ft.text.visible = false;
        continue;
      }
      const p = ft.ageSec / ft.lifetimeSec;
      ft.x += ft.vx * dt;
      ft.y += ft.vy * dt;
      ft.vy *= Math.exp(-2.4 * dt);
      ft.text.position.set(ft.x, ft.y);

      const popT = clamp(ft.ageSec / 0.14, 0, 1);
      const scale = ft.peakScale + (ft.baseScale - ft.peakScale) * popT;
      ft.text.scale.set(scale);
      ft.text.alpha = p > 0.58 ? clamp((1 - p) / 0.42, 0, 1) : 1;
    }
  }

  private spawnAfterimage(x: number, y: number, color: number): void {
    const ghost = this.acquireAfterimage();
    if (!ghost) {
      return;
    }
    ghost.active = true;
    ghost.ageSec = 0;
    ghost.lifetimeSec = 0.22;
    ghost.startScale = 1;
    ghost.graphic.visible = true;
    ghost.graphic.position.set(x, y);
    ghost.graphic.tint = color;
    ghost.graphic.alpha = 0.45;
    ghost.graphic.scale.set(1);
  }

  private prewarmPools(): void {
    const haloTex = this.atlas?.glowHalo ?? Texture.EMPTY;

    for (let i = 0; i < MAX_DECALS; i++) {
      const sprite = new Sprite(Texture.EMPTY);
      sprite.anchor.set(0.5, 0.5);
      sprite.visible = false;
      this.decalLayer.addChild(sprite);
      this.decalPool.push({
        sprite,
        active: false,
        ageSec: 0,
        baseAlpha: 0.78,
      });
    }

    for (let i = 0; i < 96; i++) {
      this.bulletPool.push(this.createPooledBullet());
    }

    for (let i = 0; i < 64; i++) {
      this.xpOrbPool.push(this.createPooledXpOrb());
    }

    for (let i = 0; i < 24; i++) {
      this.pickupPool.push(this.createPooledPickup());
    }

    for (let i = 0; i < 16; i++) {
      this.tempHazardPool.push(this.createPooledTempHazard());
    }

    for (let i = 0; i < 4; i++) {
      this.supplyDropPool.push(this.createPooledSupplyDrop());
    }

    for (let i = 0; i < 16; i++) {
      const tg = new Graphics();
      tg.visible = false;
      this.telegraphLayer.addChild(tg);
      this.telegraphPool.push(tg);
    }

    for (let i = 0; i < 48; i++) {
      const rig = this.createZombieRig();
      rig.container.visible = false;
      this.freeZombieRigs.push(rig);
    }

    for (let i = 0; i < 64; i++) {
      const g = new Graphics();
      g.circle(0, 0, PLAYER_VISUAL_RADIUS * 0.95).fill({ color: 0xffffff, alpha: 0.9 });
      g.blendMode = 'add';
      g.visible = false;
      this.afterimageLayer.addChild(g);
      this.afterimagePool.push({
        graphic: g,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.22,
        startScale: 1,
      });
    }

    for (let i = 0; i < 36; i++) {
      const container = new Container();
      container.visible = false;

      const halo = new Sprite(haloTex);
      halo.anchor.set(0.5, 0.5);
      halo.position.set(6, 0);
      halo.scale.set(0.62);
      halo.alpha = 0.72;
      halo.blendMode = 'add';

      const g = new Graphics();
      g.ellipse(8, 0, 12, 6).fill({ color: 0xffffff, alpha: 0.75 });
      g.ellipse(5, 0, 7, 3).fill({ color: 0xffffff, alpha: 1 });
      g.blendMode = 'add';

      container.addChild(halo, g);
      this.fxLayer.addChild(container);
      this.muzzleFlashPool.push({
        container,
        halo,
        graphic: g,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.065,
      });
    }

    for (let i = 0; i < MAX_EXPLOSION_FLASHES; i++) {
      const sprite = new Sprite(haloTex);
      sprite.anchor.set(0.5, 0.5);
      sprite.blendMode = 'add';
      sprite.visible = false;
      this.fxLayer.addChild(sprite);
      this.explosionFlashPool.push({
        sprite,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.18,
        startScale: 1,
        endScale: 2,
      });
    }

    for (let i = 0; i < MAX_SHELL_CASINGS; i++) {
      const g = new Graphics();
      g.roundRect(-2.4, -1.1, 4.8, 2.2, 0.6).fill({ color: 0xffffff, alpha: 0.96 });
      g.visible = false;
      this.fxLayer.addChild(g);
      this.shellCasingPool.push({
        graphic: g,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        vr: 0,
        ageSec: 0,
        lifetimeSec: 0.55,
      });
    }

    for (let i = 0; i < 200; i++) {
      const g = new Graphics();
      g.roundRect(-5, -1.5, 10, 3, 1.5).fill({ color: 0xffffff, alpha: 1 });
      g.blendMode = 'add';
      g.visible = false;
      this.fxLayer.addChild(g);
      this.sparkPool.push({
        graphic: g,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ageSec: 0,
        lifetimeSec: 0.2,
      });
    }

    for (let i = 0; i < 32; i++) {
      const g = new Graphics();
      g.circle(0, 0, SHOCKWAVE_BASE_RADIUS)
        .fill({ color: 0xffffff, alpha: 0.22 })
        .stroke({ color: 0xffffff, width: 4, alpha: 0.95 });
      g.blendMode = 'add';
      g.visible = false;
      this.fxLayer.addChild(g);
      this.shockwavePool.push({
        graphic: g,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.28,
        targetScale: 1,
      });
    }

    for (let i = 0; i < 24; i++) {
      const g = new Graphics();
      g.blendMode = 'add';
      g.visible = false;
      this.fxLayer.addChild(g);
      this.chainLightningPool.push({
        graphic: g,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.28,
      });
    }

    for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
      const text = new Text({
        text: '',
        style: DAMAGE_NUMBER_STYLES.normal,
        resolution: 2,
      });
      text.anchor.set(0.5, 0.5);
      text.visible = false;
      this.floatingTextLayer.addChild(text);
      this.floatingTextPool.push({
        text,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ageSec: 0,
        lifetimeSec: 0.72,
        baseScale: 1,
        peakScale: 1.2,
      });
    }

    for (let i = 0; i < MAX_EDGE_INDICATORS; i++) {
      const container = new Container();
      container.visible = false;

      const chevron = new Graphics();
      const label = new Text({
        text: '',
        style: EDGE_INDICATOR_STYLE,
        resolution: 2,
      });
      label.anchor.set(0.5, 0.5);

      container.addChild(chevron, label);
      this.edgeIndicatorLayer.addChild(container);
      this.edgeIndicatorPool.push({
        container,
        chevron,
        label,
        lastColor: -1,
        lastLabel: '',
      });
    }
  }

  private createPooledXpOrb(): PooledXpOrb {
    const container = new Container();
    container.visible = false;

    const halo = new Graphics();
    halo.circle(0, 0, 11).fill({ color: 0xffffff, alpha: 0.48 });
    halo.blendMode = 'add';

    const gem = new Graphics();
    gem
      .poly([0, -7.5, 5.5, 0, 0, 7.5, -5.5, 0], true)
      .fill({ color: 0xffffff, alpha: 0.96 })
      .stroke({ color: 0xffffff, width: 1.2, alpha: 0.9 });

    const core = new Graphics();
    core.poly([0, -4, 2.8, 0, 0, 4, -2.8, 0], true).fill({ color: 0xffffff, alpha: 0.96 });

    container.addChild(halo, gem, core);
    this.xpLayer.addChild(container);

    return { container, halo, gem, core };
  }

  private createPooledPickup(): PooledPickup {
    const container = new Container();
    container.visible = false;

    const halo = new Graphics();
    halo.circle(0, 0, 21).fill({ color: 0xffffff, alpha: 0.48 });
    halo.blendMode = 'add';

    const medkitGraphic = new Graphics();
    medkitGraphic
      .roundRect(-12, -9, 26, 22, 4)
      .fill({ color: 0x04060a, alpha: 0.55 })
      .roundRect(-13, -11, 26, 22, 4)
      .fill({ color: 0x0b2419 })
      .stroke({ color: 0x4ade80, width: 2.2, alpha: 0.96 })
      .roundRect(-10, -8, 20, 16, 2.5)
      .stroke({ color: 0x22c55e, width: 1, alpha: 0.45 })
      .rect(-6, -2.2, 12, 4.4)
      .rect(-2.2, -6, 4.4, 12)
      .fill({ color: 0xffffff, alpha: 0.98 });
    medkitGraphic.visible = false;

    const orbPts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const rad = i % 2 === 0 ? 12.5 : 8.8;
      orbPts.push(Math.cos(a) * rad, Math.sin(a) * rad);
    }

    const orbGraphic = new Graphics();
    orbGraphic
      .poly(orbPts, true)
      .fill({ color: 0x7c3aed, alpha: 0.96 })
      .stroke({ color: 0xfbbf24, width: 2.2, alpha: 0.98 })
      .poly([0, -7.2, 7.2, 0, 0, 7.2, -7.2, 0], true)
      .fill({ color: 0xfbbf24, alpha: 0.95 })
      .stroke({ color: 0xfef08a, width: 1.2, alpha: 0.95 })
      .circle(0, 0, 3)
      .fill({ color: 0xffffff, alpha: 0.98 });
    orbGraphic.visible = false;

    container.addChild(halo, medkitGraphic, orbGraphic);
    this.pickupLayer.addChild(container);

    return { container, halo, medkitGraphic, orbGraphic };
  }

  private createPooledTempHazard(): PooledTempHazard {
    const container = new Container();
    container.visible = false;

    const glow = new Graphics();
    glow.blendMode = 'add';
    const core = new Graphics();
    const bubbles = new Graphics();

    container.addChild(glow, core, bubbles);
    this.tempHazardLayer.addChild(container);

    return { container, glow, core, bubbles, lastKind: null };
  }

  private redrawTempHazardGeometry(pooled: PooledTempHazard, kind: HazardKind): void {
    pooled.glow.clear();
    pooled.core.clear();
    pooled.bubbles.clear();

    if (kind === 'burn_pool') {
      pooled.glow.circle(0, 0, TEMP_HAZARD_BASE_RADIUS * 1.24).fill({
        color: 0xf97316,
        alpha: 0.28,
      });

      pooled.core
        .circle(0, 0, TEMP_HAZARD_BASE_RADIUS)
        .fill({ color: 0xf97316, alpha: 0.36 })
        .stroke({ color: 0xfbbf24, width: 2.8, alpha: 0.92 })
        .circle(0, 0, TEMP_HAZARD_BASE_RADIUS * 0.62)
        .fill({ color: 0xfbbf24, alpha: 0.16 });

      pooled.bubbles
        .circle(-TEMP_HAZARD_BASE_RADIUS * 0.32, -TEMP_HAZARD_BASE_RADIUS * 0.2, 7)
        .circle(TEMP_HAZARD_BASE_RADIUS * 0.28, TEMP_HAZARD_BASE_RADIUS * 0.18, 5.5)
        .circle(TEMP_HAZARD_BASE_RADIUS * 0.06, -TEMP_HAZARD_BASE_RADIUS * 0.38, 4)
        .circle(-TEMP_HAZARD_BASE_RADIUS * 0.12, TEMP_HAZARD_BASE_RADIUS * 0.34, 4.5)
        .fill({ color: 0xfbbf24, alpha: 0.72 })
        .circle(-TEMP_HAZARD_BASE_RADIUS * 0.32, -TEMP_HAZARD_BASE_RADIUS * 0.2, 3.2)
        .circle(TEMP_HAZARD_BASE_RADIUS * 0.28, TEMP_HAZARD_BASE_RADIUS * 0.18, 2.5)
        .circle(TEMP_HAZARD_BASE_RADIUS * 0.06, -TEMP_HAZARD_BASE_RADIUS * 0.38, 2)
        .fill({ color: 0xfef08a, alpha: 0.95 });
      pooled.bubbles.blendMode = 'add';
      return;
    }

    pooled.glow.circle(0, 0, TEMP_HAZARD_BASE_RADIUS * 1.2).fill({
      color: COLORS.hazardToxic,
      alpha: 0.2,
    });

    pooled.core
      .circle(0, 0, TEMP_HAZARD_BASE_RADIUS)
      .fill({ color: COLORS.hazardToxic, alpha: 0.34 })
      .stroke({ color: COLORS.zombieAcidLime, width: 2.5, alpha: 0.85 });

    pooled.bubbles
      .circle(-TEMP_HAZARD_BASE_RADIUS * 0.3, -TEMP_HAZARD_BASE_RADIUS * 0.22, 8)
      .circle(TEMP_HAZARD_BASE_RADIUS * 0.26, TEMP_HAZARD_BASE_RADIUS * 0.16, 6)
      .circle(TEMP_HAZARD_BASE_RADIUS * 0.08, -TEMP_HAZARD_BASE_RADIUS * 0.36, 4.5)
      .fill({ color: 0x86efac, alpha: 0.55 });
    pooled.bubbles.blendMode = 'normal';
  }

  private createPooledSupplyDrop(): PooledSupplyDrop {
    const container = new Container();
    container.visible = false;

    const beaconRing = new Graphics();
    const countdownRing = new Graphics();

    const crosshair = new Graphics();
    crosshair
      .circle(0, 0, 10)
      .stroke({ color: COLORS.playerAmber, width: 2, alpha: 0.92 })
      .moveTo(-36, 0)
      .lineTo(-14, 0)
      .moveTo(14, 0)
      .lineTo(36, 0)
      .moveTo(0, -36)
      .lineTo(0, -14)
      .moveTo(0, 14)
      .lineTo(0, 36)
      .stroke({ color: 0xfef08a, width: 2.2, alpha: 0.92 });
    crosshair.visible = false;

    const captureArc = new Graphics();
    captureArc.visible = false;

    const crateGraphic = new Graphics();
    crateGraphic
      .roundRect(-15, -13, 34, 30, 5)
      .fill({ color: 0x04060a, alpha: 0.55 })
      .circle(0, 0, 26)
      .fill({ color: COLORS.playerAmber, alpha: 0.16 })
      .roundRect(-16, -16, 32, 32, 5)
      .fill({ color: 0x162032 })
      .stroke({ color: COLORS.playerAmber, width: 2.5, alpha: 0.96 })
      .roundRect(-9, -9, 18, 18, 3)
      .fill({ color: 0x0f172a })
      .stroke({ color: COLORS.playerCyan, width: 1.6, alpha: 0.92 })
      .circle(0, 0, 4.5)
      .fill({ color: COLORS.playerCyan, alpha: 0.96 })
      .circle(0, 0, 2)
      .fill({ color: 0xffffff, alpha: 0.98 });
    crateGraphic.visible = false;

    const claimGlow = new Graphics();
    claimGlow
      .circle(0, 0, SUPPLY_DROP_CAPTURE_RADIUS)
      .fill({ color: COLORS.playerAmber, alpha: 0.24 })
      .stroke({ color: 0xfef08a, width: 3.5, alpha: 0.95 });
    claimGlow.blendMode = 'add';
    claimGlow.visible = false;

    container.addChild(
      beaconRing,
      countdownRing,
      crosshair,
      captureArc,
      crateGraphic,
      claimGlow,
    );
    this.supplyDropLayer.addChild(container);

    return {
      container,
      beaconRing,
      countdownRing,
      crosshair,
      captureArc,
      crateGraphic,
      claimGlow,
      lastState: null,
      lastTone: null,
      lastProgress: -1,
      claimAgeSec: 0,
    };
  }

  private createPooledBullet(): PooledBullet {
    const container = new Container();
    container.visible = false;
    const haloTex = this.atlas?.glowHalo ?? Texture.EMPTY;

    const roundHalo = new Sprite(haloTex);
    roundHalo.anchor.set(0.5, 0.5);
    roundHalo.blendMode = 'add';

    const roundRim = new Graphics();
    roundRim.circle(0, 0, BULLET_BASE_RADIUS * 1.24).stroke({
      color: 0xffffff,
      width: 2.2,
      alpha: 0.95,
    });
    roundRim.visible = false;

    const roundBody = new Graphics();
    roundBody.circle(0, 0, BULLET_BASE_RADIUS * 1.12).fill({ color: 0xffffff, alpha: 0.96 });

    const roundCore = new Graphics();
    roundCore.circle(0, 0, BULLET_BASE_RADIUS * 0.58).fill({ color: 0xffffff, alpha: 1 });

    const railHalo = new Sprite(haloTex);
    railHalo.anchor.set(0.5, 0.5);
    railHalo.blendMode = 'add';

    const railBody = new Graphics();
    railBody
      .roundRect(
        -RAIL_BASE_HALF_LENGTH,
        -RAIL_BASE_HALF_WIDTH,
        RAIL_BASE_HALF_LENGTH * 2,
        RAIL_BASE_HALF_WIDTH * 2,
        RAIL_BASE_HALF_WIDTH,
      )
      .fill({ color: 0xffffff, alpha: 0.98 });

    const railCore = new Graphics();
    railCore
      .roundRect(
        -RAIL_BASE_HALF_LENGTH * 0.85,
        -RAIL_BASE_HALF_WIDTH * 0.45,
        RAIL_BASE_HALF_LENGTH * 1.7,
        RAIL_BASE_HALF_WIDTH * 0.9,
        RAIL_BASE_HALF_WIDTH * 0.45,
      )
      .fill({ color: 0xffffff, alpha: 1 });

    container.addChild(roundHalo, roundRim, roundBody, roundCore, railHalo, railBody, railCore);
    this.bulletLayer.addChild(container);

    return {
      container,
      roundHalo,
      roundRim,
      roundBody,
      roundCore,
      railHalo,
      railBody,
      railCore,
      inUse: false,
    };
  }

  private acquireZombieRig(): PooledZombieRig {
    const reused = this.freeZombieRigs.pop();
    if (reused) {
      return reused;
    }
    return this.createZombieRig();
  }

  private createZombieRig(): PooledZombieRig {
    const container = new Container();
    const shadowGraphic = new Graphics();
    const auraGraphic = new Graphics();
    const secondaryAuraGraphic = new Graphics();
    secondaryAuraGraphic.visible = false;
    const chillRing = new Graphics();
    const hullGroup = new Container();
    const bodySprite = new Sprite(Texture.EMPTY);
    bodySprite.anchor.set(0.5, 0.5);

    const bodyFlashSprite = new Sprite(Texture.EMPTY);
    bodyFlashSprite.anchor.set(0.5, 0.5);
    bodyFlashSprite.blendMode = 'add';
    bodyFlashSprite.tint = 0xffffff;
    bodyFlashSprite.alpha = 0.95;
    bodyFlashSprite.visible = false;

    hullGroup.addChild(bodySprite, bodyFlashSprite);

    const hpGroup = new Container();
    hpGroup.visible = false;
    const hpBarBg = new Graphics();
    const hpBarFill = new Graphics();
    hpGroup.addChild(hpBarBg, hpBarFill);

    container.addChild(
      shadowGraphic,
      auraGraphic,
      secondaryAuraGraphic,
      chillRing,
      hullGroup,
      hpGroup,
    );
    this.entityLayer.addChild(container);

    return {
      container,
      shadowGraphic,
      auraGraphic,
      secondaryAuraGraphic,
      chillRing,
      hullGroup,
      bodySprite,
      bodyFlashSprite,
      hpGroup,
      hpBarBg,
      hpBarFill,
      lastArchetype: null,
      lastIsBoss: false,
      lastIsMiniBoss: false,
      lastBossPhase: 1,
      lastRadius: -1,
    };
  }

  private redrawZombieRigGeometry(rig: PooledZombieRig, z: RenderZombieState): void {
    const r = Math.max(8, z.radius);
    let accentColor: number = ZOMBIE_DEFS.shambler.accentColor;

    if (z.isBoss && isBossArchetype(z.archetype)) {
      accentColor = BOSS_DEFS[z.archetype].accentColor;
    } else if (isZombieArchetype(z.archetype)) {
      accentColor = ZOMBIE_DEFS[z.archetype].accentColor;
    }

    rig.shadowGraphic.clear();
    rig.shadowGraphic.circle(2, 4, r).fill({ color: 0x04060a, alpha: 0.48 });

    rig.chillRing.clear();
    rig.chillRing
      .circle(0, 0, r + 4)
      .fill({ color: COLORS.playerCyan, alpha: 0.1 })
      .stroke({ color: COLORS.playerCyan, width: 2, alpha: 0.9 });

    rig.auraGraphic.clear();
    rig.secondaryAuraGraphic.clear();
    rig.secondaryAuraGraphic.visible = false;

    if (z.isBoss) {
      const isPhase2 = z.bossPhase === 2;
      rig.auraGraphic.visible = true;

      if (isPhase2) {
        rig.auraGraphic
          .circle(0, 0, r + 14)
          .fill({ color: COLORS.enemyPvpCrimson, alpha: 0.16 })
          .stroke({ color: COLORS.enemyPvpCrimson, width: 3.2, alpha: 0.96 })
          .circle(0, 0, r + 21)
          .stroke({ color: COLORS.zombieNecroViolet, width: 2, alpha: 0.72 });

        for (let i = 0; i < 8; i++) {
          const a = (Math.PI * 2 * i) / 8;
          const inR = r + 14;
          const outR = r + 24;
          rig.auraGraphic
            .moveTo(Math.cos(a) * inR, Math.sin(a) * inR)
            .lineTo(Math.cos(a) * outR, Math.sin(a) * outR);
        }
        rig.auraGraphic.stroke({ color: COLORS.enemyPvpCrimson, width: 2.4, alpha: 0.9 });

        rig.secondaryAuraGraphic.visible = true;
        rig.secondaryAuraGraphic
          .circle(0, 0, r + 9)
          .stroke({ color: 0xf0abfc, width: 2.2, alpha: 0.85 });
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI * 2 * i) / 4;
          rig.secondaryAuraGraphic.circle(Math.cos(a) * (r + 9), Math.sin(a) * (r + 9), 3.2);
        }
        rig.secondaryAuraGraphic.fill({ color: COLORS.enemyPvpCrimson, alpha: 0.95 });
      } else if (z.archetype === 'plague_archon') {
        rig.auraGraphic
          .circle(0, 0, r + 14)
          .fill({ color: accentColor, alpha: 0.08 })
          .stroke({ color: accentColor, width: 2.2, alpha: 0.85 });
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI * 2 * i) / 6;
          rig.auraGraphic.circle(Math.cos(a) * (r + 14), Math.sin(a) * (r + 14), 2.8);
        }
        rig.auraGraphic.fill({ color: 0xf0abfc, alpha: 0.95 });

        rig.secondaryAuraGraphic.visible = true;
        const innerHaloPts: number[] = [];
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI * 2 * i) / 4;
          innerHaloPts.push(Math.cos(a) * (r + 8), Math.sin(a) * (r + 8));
        }
        rig.secondaryAuraGraphic
          .poly(innerHaloPts, true)
          .stroke({ color: 0xe879f9, width: 2, alpha: 0.88 })
          .circle(0, 0, r + 6)
          .stroke({ color: accentColor, width: 1.5, alpha: 0.65 });
      } else if (z.archetype === 'broodmother') {
        rig.auraGraphic
          .circle(0, 0, r + 10)
          .fill({ color: accentColor, alpha: 0.08 })
          .stroke({ color: accentColor, width: 2.4, alpha: 0.86 });
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI * 2 * i) / 6;
          rig.auraGraphic.circle(Math.cos(a) * (r + 10), Math.sin(a) * (r + 10), 3);
        }
        rig.auraGraphic.fill({ color: 0xd9f99d, alpha: 0.92 });
      } else {
        rig.auraGraphic
          .circle(0, 0, r + 8)
          .fill({ color: accentColor, alpha: 0.08 })
          .stroke({ color: accentColor, width: 2.6, alpha: 0.88 })
          .circle(0, 0, r + 14)
          .stroke({ color: accentColor, width: 1.6, alpha: 0.45 });
      }
    } else if (z.isMiniBoss) {
      rig.auraGraphic.visible = true;
      const crownR = r + 6;
      rig.auraGraphic
        .circle(0, 0, crownR)
        .stroke({ color: COLORS.playerAmber, width: 2.2, alpha: 0.92 });
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6;
        rig.auraGraphic.circle(Math.cos(a) * crownR, Math.sin(a) * crownR, 2.5);
      }
      rig.auraGraphic.fill({ color: COLORS.playerAmber, alpha: 0.95 });
    } else {
      rig.auraGraphic.visible = false;
    }

    if (this.atlas) {
      let tex: Texture;
      let spriteScale: number;
      if (z.isBoss && isBossArchetype(z.archetype)) {
        const bossSet = this.atlas.bosses[z.archetype];
        tex = z.bossPhase === 2 ? bossSet.phase2 : bossSet.phase1;
        spriteScale = r / BOSS_ATLAS_BASE_RADIUS;
      } else {
        const arch = isZombieArchetype(z.archetype) ? z.archetype : 'shambler';
        tex = this.atlas.zombies[arch];
        spriteScale = r / ZOMBIE_ATLAS_BASE_RADIUS;
      }
      rig.bodySprite.texture = tex;
      rig.bodySprite.scale.set(spriteScale);
      rig.bodyFlashSprite.texture = tex;
      rig.bodyFlashSprite.scale.set(spriteScale);
    }

    // Mini HP bar above zombie
    const barW = clamp(Math.round(r * 2.2), 28, 84);
    const barH = z.isBoss ? 7 : 5;
    rig.hpGroup.position.set(0, -r - (z.isBoss ? 18 : 11));

    rig.hpBarBg.clear();
    rig.hpBarBg
      .roundRect(-barW * 0.5, 0, barW, barH, 2)
      .fill({ color: 0x090d14, alpha: 0.9 })
      .stroke({ color: 0x334155, width: 1, alpha: 0.9 });

    rig.hpBarFill.clear();
    rig.hpBarFill.rect(0, 0, barW - 2, barH - 2).fill({
      color: z.isBoss ? accentColor : z.isMiniBoss ? COLORS.playerAmber : 0xef4444,
    });
    rig.hpBarFill.position.set(-barW * 0.5 + 1, 1);
  }

  private acquirePlayerRig(): PooledPlayerRig {
    const reused = this.freePlayerRigs.pop();
    if (reused) {
      return reused;
    }

    const container = new Container();

    const shadowGraphic = new Graphics();
    shadowGraphic.circle(2, 3, PLAYER_VISUAL_RADIUS).fill({ color: 0x04060a, alpha: 0.45 });

    const reviveZoneRing = new Graphics();
    reviveZoneRing
      .circle(0, 0, COOP_REVIVE_RADIUS)
      .fill({ color: COLORS.enemyPvpCrimson, alpha: 0.08 })
      .stroke({ color: COLORS.telegraphRed, width: 2.2, alpha: 0.88 })
      .circle(0, 0, PLAYER_VISUAL_RADIUS + 6)
      .stroke({ color: COLORS.enemyPvpCrimson, width: 1.8, alpha: 0.75 });
    reviveZoneRing.visible = false;

    const reviveProgressArc = new Graphics();
    reviveProgressArc.visible = false;

    const shieldHalo = new Graphics();
    shieldHalo
      .circle(0, 0, PLAYER_VISUAL_RADIUS + 4.5)
      .fill({ color: 0x38bdf8, alpha: 0.1 })
      .stroke({ color: 0x38bdf8, width: 2.2, alpha: 0.88 });
    shieldHalo.blendMode = 'add';
    shieldHalo.visible = false;

    const subWeaponGroup = new Container();
    const sawblades: Graphics[] = [];
    for (let i = 0; i < MAX_POOLED_SAWBLADES; i++) {
      const blade = this.createSawbladeGraphic();
      blade.visible = false;
      subWeaponGroup.addChild(blade);
      sawblades.push(blade);
    }

    const droneGraphic = this.createDroneGraphic();
    droneGraphic.visible = false;
    subWeaponGroup.addChild(droneGraphic);

    const hullGroup = new Container();
    const dashAura = new Graphics();
    dashAura
      .circle(0, 0, PLAYER_VISUAL_RADIUS + 7)
      .fill({ color: 0x38bdf8, alpha: 0.16 })
      .stroke({ color: 0x7dd3fc, width: 2.5, alpha: 0.85 });
    dashAura.blendMode = 'add';
    dashAura.visible = false;

    const evolvedCrestGraphic = new Graphics();
    const crestR = PLAYER_VISUAL_RADIUS + 3.4;
    evolvedCrestGraphic
      .circle(0, 0, PLAYER_VISUAL_RADIUS + 1.8)
      .stroke({ color: COLORS.playerAmber, width: 1.2, alpha: 0.44 })
      .moveTo(Math.cos(Math.PI * 0.36) * crestR, Math.sin(Math.PI * 0.36) * crestR)
      .arc(0, 0, crestR, Math.PI * 0.36, Math.PI * 0.85)
      .moveTo(Math.cos(-Math.PI * 0.85) * crestR, Math.sin(-Math.PI * 0.85) * crestR)
      .arc(0, 0, crestR, -Math.PI * 0.85, -Math.PI * 0.36)
      .stroke({ color: COLORS.playerAmber, width: 2, alpha: 0.9 })
      .poly(
        [
          -PLAYER_VISUAL_RADIUS - 5,
          0,
          -PLAYER_VISUAL_RADIUS - 0.5,
          -4,
          -PLAYER_VISUAL_RADIUS - 0.5,
          4,
        ],
        true,
      )
      .fill({ color: COLORS.playerAmber, alpha: 0.92 });
    evolvedCrestGraphic.visible = false;

    const bodySprite = new Sprite(Texture.EMPTY);
    bodySprite.anchor.set(0.5, 0.5);

    const bodyFlashSprite = new Sprite(Texture.EMPTY);
    bodyFlashSprite.anchor.set(0.5, 0.5);
    bodyFlashSprite.blendMode = 'add';
    bodyFlashSprite.tint = 0xffffff;
    bodyFlashSprite.alpha = 0.95;
    bodyFlashSprite.visible = false;

    const weaponSprite = new Sprite(Texture.EMPTY);
    weaponSprite.anchor.set(0.18, 0.5);
    weaponSprite.position.set(WEAPON_MOUNT_X, WEAPON_MOUNT_Y);

    const hitboxDot = new Graphics();
    hitboxDot
      .circle(0, 0, PLAYER_HITBOX_RADIUS)
      .stroke({ color: 0xffffff, width: 1.25, alpha: 0.28 })
      .circle(0, 0, 2.6)
      .fill({ color: 0xffffff, alpha: 0.92 });
    hitboxDot.visible = false;

    hullGroup.addChild(dashAura, evolvedCrestGraphic, bodySprite, bodyFlashSprite, weaponSprite);

    const hudGroup = new Container();
    hudGroup.position.set(0, -PLAYER_VISUAL_RADIUS - 10);

    const nameText = new Text({ text: '', style: NAMEPLATE_STYLE });
    nameText.anchor.set(0.5, 1);
    nameText.position.set(0, -6);

    const barW = 42;
    const barH = 5;
    const hpBarBg = new Graphics();
    hpBarBg
      .roundRect(-barW * 0.5, -4, barW, barH, 2)
      .fill({ color: 0x090d14, alpha: 0.88 })
      .stroke({ color: 0x334155, width: 1, alpha: 0.9 });

    const hpBarFill = new Graphics();
    hpBarFill.rect(0, 0, barW - 2, barH - 2).fill({ color: 0xffffff });
    hpBarFill.position.set(-barW * 0.5 + 1, -3);

    const shieldBarFill = new Graphics();
    shieldBarFill.rect(0, 0, barW - 2, 2).fill({ color: 0x38bdf8 });
    shieldBarFill.position.set(-barW * 0.5 + 1, -4);
    shieldBarFill.visible = false;

    hudGroup.addChild(nameText, hpBarBg, hpBarFill, shieldBarFill);
    container.addChild(
      shadowGraphic,
      reviveZoneRing,
      reviveProgressArc,
      shieldHalo,
      subWeaponGroup,
      hullGroup,
      hitboxDot,
      hudGroup,
    );
    this.entityLayer.addChild(container);

    return {
      container,
      shadowGraphic,
      reviveZoneRing,
      reviveProgressArc,
      shieldHalo,
      subWeaponGroup,
      sawblades,
      droneGraphic,
      hullGroup,
      dashAura,
      evolvedCrestGraphic,
      bodySprite,
      bodyFlashSprite,
      weaponSprite,
      hitboxDot,
      hudGroup,
      nameText,
      hpBarBg,
      hpBarFill,
      shieldBarFill,
      lastWeaponId: null,
      lastEvolvedWeaponId: null,
      lastBodyColor: -1,
      lastRigVariant: null,
      lastNickname: '',
      lastReviveProgress: -1,
    };
  }

  private createSawbladeGraphic(): Graphics {
    const blade = new Graphics();
    blade.circle(0, 0, 12.5).fill({ color: 0x38bdf8, alpha: 0.2 });

    const teeth = 6;
    const pts: number[] = [];
    for (let i = 0; i < teeth * 2; i++) {
      const a = (Math.PI * i) / teeth;
      const rad = i % 2 === 0 ? 10.5 : 6.2;
      pts.push(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    blade
      .poly(pts, true)
      .fill({ color: 0x38bdf8, alpha: 0.92 })
      .stroke({ color: 0xe0f2fe, width: 1.4, alpha: 0.98 });
    blade.circle(0, 0, 3.2).fill({ color: 0xffffff, alpha: 0.98 });
    return blade;
  }

  private createDroneGraphic(): Graphics {
    const drone = new Graphics();
    drone.circle(0, 0, 12).fill({ color: 0x60a5fa, alpha: 0.24 });
    drone
      .poly([9, 0, 0, 7, -7, 0, 0, -7], true)
      .fill({ color: 0x1e3a8a, alpha: 0.96 })
      .stroke({ color: 0x60a5fa, width: 2, alpha: 0.98 });
    drone.rect(5, -1.5, 7, 3).fill({ color: 0x38bdf8, alpha: 0.96 });
    drone.circle(0, 0, 3.2).fill({ color: 0xe0f2fe, alpha: 0.98 });
    return drone;
  }

  private syncPlayerSubWeapons(
    rig: PooledPlayerRig,
    player: RenderPlayerState,
    isAlive: boolean,
  ): void {
    const subWeapons = isAlive ? (player.subWeapons ?? []) : [];
    let sawLevel = 0;
    let hasDrone = false;

    for (const sub of subWeapons) {
      if (sub.id === 'orbiting_sawblades' && sub.level > 0) {
        sawLevel = Math.max(sawLevel, sub.level);
      } else if (sub.id === 'auto_turret_drone' && sub.level > 0) {
        hasDrone = true;
      }
    }

    const bladeCount =
      sawLevel > 0 ? Math.min(rig.sawblades.length, 2 + sawLevel) : 0;
    const orbitBase = this.animTimeSec * 3.4;

    for (let i = 0; i < rig.sawblades.length; i++) {
      const blade = rig.sawblades[i];
      if (!blade) {
        continue;
      }
      if (i < bladeCount) {
        const angle = orbitBase + (Math.PI * 2 * i) / bladeCount;
        blade.visible = true;
        blade.position.set(
          Math.cos(angle) * SAWBLADE_ORBIT_RADIUS,
          Math.sin(angle) * SAWBLADE_ORBIT_RADIUS,
        );
        blade.rotation = this.animTimeSec * 12 + i;
      } else {
        blade.visible = false;
      }
    }

    if (hasDrone) {
      const droneOrbitAngle = -this.animTimeSec * 2.1 + 0.8;
      const hoverBob = Math.sin(this.animTimeSec * 6.0) * 2.5;
      rig.droneGraphic.visible = true;
      rig.droneGraphic.position.set(
        Math.cos(droneOrbitAngle) * DRONE_ORBIT_RADIUS,
        Math.sin(droneOrbitAngle) * DRONE_ORBIT_RADIUS + hoverBob,
      );
      rig.droneGraphic.rotation = player.aimAngle;
    } else {
      rig.droneGraphic.visible = false;
    }
  }

  private redrawPlayerRigGeometry(
    rig: PooledPlayerRig,
    weaponId: WeaponId,
    evolvedWeaponId: EvolvedWeaponId | null,
    bodyColor: number,
    rigVariant: SurvivorTextureKey,
  ): void {
    if (this.atlas) {
      const bodyTex = this.atlas.survivors[rigVariant];
      rig.bodySprite.texture = bodyTex;
      rig.bodyFlashSprite.texture = bodyTex;

      const weaponKey: WeaponId | EvolvedWeaponId = evolvedWeaponId ?? weaponId;
      rig.weaponSprite.texture = this.atlas.weapons[weaponKey];
    }

    rig.evolvedCrestGraphic.visible = evolvedWeaponId !== null;
    rig.dashAura.tint = bodyColor;
  }

  private resetDecals(): void {
    for (const decal of this.decalPool) {
      decal.active = false;
      decal.ageSec = 0;
      decal.sprite.visible = false;
    }
    this.decalHead = 0;
  }

  private spawnExplosionFlash(
    x: number,
    y: number,
    radius: number,
    color: number,
  ): void {
    const flash = this.acquireExplosionFlash();
    if (!flash) {
      return;
    }
    const targetScale = Math.max(0.75, radius / 22);
    flash.active = true;
    flash.ageSec = 0;
    flash.lifetimeSec = 0.2;
    flash.startScale = targetScale * 0.38;
    flash.endScale = targetScale * 1.15;
    flash.sprite.visible = true;
    flash.sprite.position.set(x, y);
    flash.sprite.tint = color;
    flash.sprite.alpha = 0.92;
    flash.sprite.scale.set(flash.startScale);
  }

  private hideEdgeIndicators(): void {
    for (const ind of this.edgeIndicatorPool) {
      if (ind.container.visible) {
        ind.container.visible = false;
      }
    }
  }

  private syncEdgeIndicators(state: RenderFrameState): void {
    if (!this.app || this.edgeIndicatorPool.length === 0) {
      return;
    }

    const viewW = this.app.screen.width;
    const viewH = this.app.screen.height;
    if (viewW < 120 || viewH < 120) {
      this.hideEdgeIndicators();
      return;
    }

    const scale = this.worldContainer.scale.x || 1;
    const offsetX = this.worldContainer.x;
    const offsetY = this.worldContainer.y;
    const cx = viewW * 0.5;
    const cy = viewH * 0.5;
    const minX = EDGE_INSET_PX;
    const maxX = Math.max(EDGE_INSET_PX, viewW - EDGE_INSET_PX);
    const minY = EDGE_INSET_PX;
    const maxY = Math.max(EDGE_INSET_PX, viewH - EDGE_INSET_PX);
    const mmLeft = viewW - MINIMAP_EXCLUSION_W - 26;
    const mmBottom = MINIMAP_EXCLUSION_H + 26;

    let idx = 0;

    const placeIndicator = (
      wx: number,
      wy: number,
      textLabel: string,
      color: number,
      pulseSpeed: number,
    ): void => {
      if (idx >= this.edgeIndicatorPool.length) {
        return;
      }
      const sx = offsetX + wx * scale;
      const sy = offsetY + wy * scale;

      if (
        sx >= -EDGE_VIEW_MARGIN_PX &&
        sx <= viewW + EDGE_VIEW_MARGIN_PX &&
        sy >= -EDGE_VIEW_MARGIN_PX &&
        sy <= viewH + EDGE_VIEW_MARGIN_PX
      ) {
        return;
      }

      const dx = sx - cx;
      const dy = sy - cy;
      if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
        return;
      }

      let tMin = Number.POSITIVE_INFINITY;
      if (dx > 0.001) {
        tMin = Math.min(tMin, (maxX - cx) / dx);
      } else if (dx < -0.001) {
        tMin = Math.min(tMin, (minX - cx) / dx);
      }
      if (dy > 0.001) {
        tMin = Math.min(tMin, (maxY - cy) / dy);
      } else if (dy < -0.001) {
        tMin = Math.min(tMin, (minY - cy) / dy);
      }
      if (!Number.isFinite(tMin) || tMin <= 0) {
        return;
      }

      let ix = clamp(cx + dx * tMin, minX, maxX);
      let iy = clamp(cy + dy * tMin, minY, maxY);

      if (ix > mmLeft && iy < mmBottom) {
        const pushLeftDist = ix - mmLeft;
        const pushDownDist = mmBottom - iy;
        if (pushLeftDist <= pushDownDist && mmLeft >= minX) {
          ix = mmLeft;
        } else {
          iy = Math.min(maxY, mmBottom);
        }
      }

      const ind = this.edgeIndicatorPool[idx];
      if (!ind) {
        return;
      }
      idx++;

      const angle = Math.atan2(sy - iy, sx - ix);
      const pulse = 0.5 + 0.5 * Math.sin(this.animTimeSec * pulseSpeed + idx);

      if (ind.lastColor !== color) {
        ind.chevron.clear();
        ind.chevron
          .poly([12, 0, -6, -9, -2, 0, -6, 9], true)
          .fill({ color, alpha: 0.95 })
          .stroke({ color: 0xffffff, width: 1.4, alpha: 0.92 })
          .poly([1, 0, -10, -6, -7, 0, -10, 6], true)
          .fill({ color, alpha: 0.55 });
        ind.lastColor = color;
      }

      if (ind.lastLabel !== textLabel) {
        ind.label.text = textLabel;
        ind.lastLabel = textLabel;
      }

      ind.container.visible = true;
      ind.container.position.set(ix, iy);
      ind.container.alpha = 0.72 + 0.28 * pulse;
      ind.container.scale.set(0.95 + 0.1 * pulse);
      ind.chevron.rotation = angle;
      ind.label.tint = color;
      ind.label.position.set(
        clamp(-Math.cos(angle) * 21, -24, 24),
        clamp(-Math.sin(angle) * 21, -20, 20),
      );
    };

    // Priority 1: Downed teammates in Co-op
    for (const p of state.players) {
      if (!p.isLocal && !p.isEnemy && p.lifeState === 'downed') {
        placeIndicator(p.x, p.y, 'REVIVE', 0xfb7185, 8.5);
      }
    }

    // Priority 2: Active Bosses
    for (const z of state.zombies) {
      if (z.isBoss) {
        const bossColor =
          z.bossPhase === 2
            ? COLORS.enemyPvpCrimson
            : z.archetype === 'plague_archon'
              ? COLORS.zombieNecroViolet
              : COLORS.telegraphRed;
        placeIndicator(z.x, z.y, 'BOSS', bossColor, 6.2);
      }
    }

    // Priority 3: Active Supply Drops
    for (const drop of state.supplyDrops ?? []) {
      if (drop.state === 'incoming' || drop.state === 'landed') {
        const dropColor =
          drop.state === 'landed' && drop.capturingPlayerId
            ? COLORS.playerCyan
            : COLORS.playerAmber;
        placeIndicator(drop.x, drop.y, 'DROP', dropColor, 5.2);
      }
    }

    for (let i = idx; i < this.edgeIndicatorPool.length; i++) {
      const ind = this.edgeIndicatorPool[i];
      if (ind && ind.container.visible) {
        ind.container.visible = false;
      }
    }
  }

  private acquireExplosionFlash(): PooledExplosionFlash | null {
    let oldest = this.explosionFlashPool[0] ?? null;
    for (const item of this.explosionFlashPool) {
      if (!item.active) {
        return item;
      }
      if (oldest && item.ageSec > oldest.ageSec) {
        oldest = item;
      }
    }
    return oldest;
  }

  private acquireShellCasing(): PooledShellCasing | null {
    let oldest = this.shellCasingPool[0] ?? null;
    for (const item of this.shellCasingPool) {
      if (!item.active) {
        return item;
      }
      if (oldest && item.ageSec > oldest.ageSec) {
        oldest = item;
      }
    }
    return oldest;
  }

  private acquireFloatingText(): PooledFloatingText | null {
    let oldest = this.floatingTextPool[0] ?? null;
    for (const item of this.floatingTextPool) {
      if (!item.active) {
        return item;
      }
      if (oldest && item.ageSec > oldest.ageSec) {
        oldest = item;
      }
    }
    return oldest;
  }

  private acquireAfterimage(): PooledAfterimage | null {
    for (const item of this.afterimagePool) {
      if (!item.active) {
        return item;
      }
    }
    return null;
  }

  private acquireMuzzleFlash(): PooledMuzzleFlash | null {
    for (const item of this.muzzleFlashPool) {
      if (!item.active) {
        return item;
      }
    }
    return null;
  }

  private acquireSpark(): PooledSpark | null {
    for (const item of this.sparkPool) {
      if (!item.active) {
        return item;
      }
    }
    return null;
  }

  private acquireShockwave(): PooledShockwave | null {
    for (const item of this.shockwavePool) {
      if (!item.active) {
        return item;
      }
    }
    return null;
  }

  private acquireChainLightning(): PooledChainLightning {
    let oldest = this.chainLightningPool[0];
    for (const item of this.chainLightningPool) {
      if (!item.active) {
        return item;
      }
      if (oldest && item.ageSec > oldest.ageSec) {
        oldest = item;
      }
    }
    if (oldest) {
      return oldest;
    }
    const g = new Graphics();
    g.blendMode = 'add';
    g.visible = false;
    this.fxLayer.addChild(g);
    const created: PooledChainLightning = {
      graphic: g,
      active: false,
      ageSec: 0,
      lifetimeSec: 0.28,
    };
    this.chainLightningPool.push(created);
    return created;
  }

  private tracePolyline(g: Graphics, pts: readonly number[]): void {
    const x0 = pts[0];
    const y0 = pts[1];
    if (x0 === undefined || y0 === undefined) {
      return;
    }
    g.moveTo(x0, y0);
    for (let i = 2; i < pts.length; i += 2) {
      const px = pts[i];
      const py = pts[i + 1];
      if (px !== undefined && py !== undefined) {
        g.lineTo(px, py);
      }
    }
  }

  private buildReticle(): void {
    this.reticle.clear();
    this.reticle
      .circle(0, 0, 10)
      .stroke({ color: COLORS.playerCyan, width: 1.75, alpha: 0.9 })
      .moveTo(-16, 0)
      .lineTo(-6, 0)
      .moveTo(6, 0)
      .lineTo(16, 0)
      .moveTo(0, -16)
      .lineTo(0, -6)
      .moveTo(0, 6)
      .lineTo(0, 16)
      .stroke({ color: COLORS.playerCyan, width: 1.75, alpha: 0.9 })
      .circle(0, 0, 2)
      .fill({ color: 0xffffff, alpha: 0.95 });
    this.reticle.visible = false;
    this.uiWorldLayer.addChild(this.reticle);
  }

  private clearLayerChildren(layer: Container): void {
    const removed = layer.removeChildren();
    for (const child of removed) {
      child.destroy();
    }
  }

  private drawArenaFloor(layer: Container, worldSize: number): void {
    const floor = new Graphics();
    floor.rect(0, 0, worldSize, worldSize).fill({ color: COLORS.arenaFloor });
    layer.addChild(floor);

    const minorGrid = new Graphics();
    for (let pos = SPATIAL_CELL_SIZE; pos < worldSize; pos += SPATIAL_CELL_SIZE) {
      minorGrid.moveTo(pos, 0).lineTo(pos, worldSize);
      minorGrid.moveTo(0, pos).lineTo(worldSize, pos);
    }
    minorGrid.stroke({ color: COLORS.arenaGrid, width: 1, alpha: 0.75 });
    layer.addChild(minorGrid);

    const majorStep = SPATIAL_CELL_SIZE * 4;
    const majorGrid = new Graphics();
    for (let pos = majorStep; pos < worldSize; pos += majorStep) {
      majorGrid.moveTo(pos, 0).lineTo(pos, worldSize);
      majorGrid.moveTo(0, pos).lineTo(worldSize, pos);
    }
    majorGrid.stroke({ color: COLORS.arenaGrid, width: 2, alpha: 1 });
    layer.addChild(majorGrid);

    const edgeGuide = new Graphics();
    edgeGuide
      .rect(
        WORLD_EDGE_PADDING,
        WORLD_EDGE_PADDING,
        worldSize - WORLD_EDGE_PADDING * 2,
        worldSize - WORLD_EDGE_PADDING * 2,
      )
      .stroke({ color: COLORS.obstacleEdge, width: 1, alpha: 0.3 });
    layer.addChild(edgeGuide);

    const outerGlow = new Graphics();
    outerGlow
      .rect(-14, -14, worldSize + 28, worldSize + 28)
      .stroke({ color: COLORS.telegraphRed, width: 20, alpha: 0.14 });
    layer.addChild(outerGlow);

    const perimeter = new Graphics();
    perimeter
      .rect(0, 0, worldSize, worldSize)
      .stroke({ color: COLORS.telegraphRed, width: 5, alpha: 0.88 });
    layer.addChild(perimeter);
  }

  private drawHazards(layer: Container, hazards: readonly MapHazard[]): void {
    const toxicPuddles = hazards.filter((h) => h.kind === 'toxic_puddle');
    const bioSludges = hazards.filter((h) => h.kind === 'bio_sludge');

    if (bioSludges.length > 0) {
      const sludgeGlow = new Graphics();
      const sludgeCore = new Graphics();
      const sludgeDetails = new Graphics();

      for (const h of bioSludges) {
        sludgeGlow.circle(h.x, h.y, h.r * 1.09);
        sludgeCore.circle(h.x, h.y, h.r);
        sludgeDetails.circle(h.x - h.r * 0.24, h.y - h.r * 0.18, h.r * 0.34);
        sludgeDetails.circle(h.x + h.r * 0.28, h.y + h.r * 0.2, h.r * 0.24);
      }

      sludgeGlow.fill({ color: COLORS.hazardSludge, alpha: 0.22 });
      sludgeCore
        .fill({ color: COLORS.hazardSludge, alpha: 0.45 })
        .stroke({ color: 0xa1743a, width: 2, alpha: 0.72 });
      sludgeDetails.fill({ color: 0x4a3316, alpha: 0.5 });
      layer.addChild(sludgeGlow, sludgeCore, sludgeDetails);
    }

    if (toxicPuddles.length > 0) {
      const toxicGlow = new Graphics();
      const toxicCore = new Graphics();
      const toxicBubbles = new Graphics();

      for (const h of toxicPuddles) {
        toxicGlow.circle(h.x, h.y, h.r * 1.15);
        toxicCore.circle(h.x, h.y, h.r);
        toxicBubbles.circle(h.x - h.r * 0.3, h.y - h.r * 0.22, Math.max(4, h.r * 0.14));
        toxicBubbles.circle(h.x + h.r * 0.26, h.y + h.r * 0.16, Math.max(3, h.r * 0.1));
        toxicBubbles.circle(h.x + h.r * 0.08, h.y - h.r * 0.36, Math.max(2.5, h.r * 0.08));
      }

      toxicGlow.fill({ color: COLORS.hazardToxic, alpha: 0.14 });
      toxicCore
        .fill({ color: COLORS.hazardToxic, alpha: 0.26 })
        .stroke({ color: COLORS.hazardToxic, width: 2, alpha: 0.8 });
      toxicBubbles.fill({ color: 0x86efac, alpha: 0.48 });
      layer.addChild(toxicGlow, toxicCore, toxicBubbles);
    }
  }

  private drawObstacles(layer: Container, obstacles: readonly MapObstacle[]): void {
    const shadows = new Graphics();
    const bodies = new Graphics();
    const bevels = new Graphics();
    const carCabins = new Graphics();

    let hasCars = false;
    for (const obs of obstacles) {
      if (obs.shape === 'circle') {
        shadows.circle(obs.x + 6, obs.y + 8, obs.r);
        bodies.circle(obs.x, obs.y, obs.r);
        bevels.circle(obs.x, obs.y, Math.max(4, obs.r * 0.62));
        continue;
      }

      const rectObs: RectObstacle = obs;
      const cornerRadius = rectObs.kind === 'car' ? 8 : 3;
      shadows.roundRect(rectObs.x + 6, rectObs.y + 8, rectObs.w, rectObs.h, cornerRadius);
      bodies.roundRect(rectObs.x, rectObs.y, rectObs.w, rectObs.h, cornerRadius);

      const inset = rectObs.kind === 'car' ? 7 : 5;
      if (rectObs.w > inset * 2 && rectObs.h > inset * 2) {
        bevels.roundRect(
          rectObs.x + inset,
          rectObs.y + inset,
          rectObs.w - inset * 2,
          rectObs.h - inset * 2,
          Math.max(2, cornerRadius - 2),
        );
      }

      if (rectObs.kind === 'car') {
        hasCars = true;
        const horizontal = rectObs.w >= rectObs.h;
        const cabinX = horizontal ? rectObs.x + rectObs.w * 0.24 : rectObs.x + rectObs.w * 0.16;
        const cabinY = horizontal ? rectObs.y + rectObs.h * 0.16 : rectObs.y + rectObs.h * 0.24;
        const cabinW = horizontal ? rectObs.w * 0.5 : rectObs.w * 0.68;
        const cabinH = horizontal ? rectObs.h * 0.68 : rectObs.h * 0.5;
        carCabins.roundRect(cabinX, cabinY, cabinW, cabinH, 4);
      }
    }

    if (obstacles.length > 0) {
      shadows.fill({ color: 0x04060a, alpha: 0.58 });
      bodies
        .fill({ color: COLORS.obstacleFill })
        .stroke({ color: COLORS.obstacleEdge, width: 2.5 });
      bevels.stroke({ color: 0x4d5e78, width: 1, alpha: 0.55 });
      layer.addChild(shadows, bodies, bevels);
    } else {
      shadows.destroy();
      bodies.destroy();
      bevels.destroy();
    }

    if (hasCars) {
      carCabins
        .fill({ color: 0x151c28, alpha: 0.85 })
        .stroke({ color: 0x4b5d78, width: 1.5, alpha: 0.8 });
      layer.addChild(carCabins);
    } else {
      carCabins.destroy();
    }
  }
}
