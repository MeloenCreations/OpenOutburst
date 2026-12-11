import {
  COLORS,
  FIXED_DT,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_DASH_DURATION_SEC,
  STARTER_WEAPONS,
  SUPPLY_DROP_TELEGRAPH_SEC,
  WORLD_SIZE,
  clamp,
  getWeaponProfile,
  normalize,
  stepPlayerMovement,
  type BossArchetype,
  type DamageEventStyle,
  type Difficulty,
  type EvolvedWeaponId,
  type GameMode,
  type InputMessage,
  type MapHazard,
  type MapObstacle,
  type MatchStartMessage,
  type PlayerMoveState,
  type SnapshotMessage,
  type SnapshotPlayer,
  type SnapshotZombie,
  type StormState,
  type Vec2,
  type WaveState,
  type ZombieArchetype,
} from '@openoutburst/shared';
import type { AudioEngine } from '../audio/AudioEngine';
import type { HudUI } from '../ui/HudUI';
import type { ScoreboardOverlay } from '../ui/ScoreboardOverlay';
import type { NetworkClient } from '../net/NetworkClient';
import {
  ArenaRenderer,
  type RenderBulletState,
  type RenderPlayerState,
  type RenderZombieState,
} from './ArenaRenderer';

interface BufferedSnapshot {
  snapshot: SnapshotMessage;
  receivedAt: number;
}

interface PendingInput {
  seq: number;
  input: InputMessage;
}

const SNAPSHOT_BUFFER_SIZE = 8;
const INTERP_DELAY_MS = 80;
const REMOTE_PLAYER_TELEPORT_THRESHOLD_PX = 260;
const ZOMBIE_TELEPORT_THRESHOLD_PX = 220;
const RECONCILE_SNAP_THRESHOLD_PX = 80;
const RECONCILE_BLEND_TAU_SEC = 0.032; // ~95% blended out within ~100ms
const MAX_BULLET_EXTRAP_SEC = 0.12;
const DOWNED_CRAWL_SPEED_MULTIPLIER = 0.32;

function lerpAngle(a: number, b: number, t: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * t;
}

function getHitSparkColor(style: DamageEventStyle): number {
  switch (style) {
    case 'pvp':
      return COLORS.enemyPvpCrimson;
    case 'crit':
      return COLORS.playerAmber;
    case 'burn':
      return 0xf97316;
    case 'heal':
      return 0x22c55e;
    case 'normal':
    default:
      return COLORS.playerCyan;
  }
}

export interface GameClientCallbacks {
  onPickUpgrade?: (optionIndex: 0 | 1 | 2) => void;
  audio?: AudioEngine;
  scoreboard?: ScoreboardOverlay;
}

export class GameClient {
  private readonly renderer: ArenaRenderer;
  private readonly network: NetworkClient;
  private readonly hud: HudUI;
  private readonly callbacks: GameClientCallbacks;
  private readonly audio?: AudioEngine;
  private readonly scoreboard?: ScoreboardOverlay;

  private activeMatch = false;
  private matchEnded = false;
  private hasPendingUpgradeOffer = false;
  private roomCode = '';
  private localPlayerId = '';
  private mode: GameMode = 'coop';
  private difficulty: Difficulty = 'normal';
  private worldSize = WORLD_SIZE;
  private obstacles: readonly MapObstacle[] = [];
  private hazards: readonly MapHazard[] = [];

  private latencyMs = 0;
  private hasAuthoritativeSpawn = false;
  private latestLocalSnapshot: SnapshotPlayer | null = null;
  private lastLocalEvolvedWeaponId: EvolvedWeaponId | null = null;
  private latestWave: WaveState | null = null;
  private latestStorm: StormState | undefined = undefined;
  private lastBossName: string | undefined = undefined;
  private prevGraceRemainingSec = 0;
  private downedHeartbeatTimerSec = 0;
  private lastSnapshotPlayers: readonly SnapshotPlayer[] = [];
  private lastZombieArchetypes = new Map<number, ZombieArchetype | BossArchetype>();
  private minimapTimerSec = 0;

  private predictedState: PlayerMoveState = this.createEmptyMoveState();
  private prevPredictedPos: Vec2 = { x: WORLD_SIZE * 0.5, y: WORLD_SIZE * 0.5 };
  private visualOffset: Vec2 = { x: 0, y: 0 };

  private nextSeq = 1;
  private pendingInputs: PendingInput[] = [];
  private snapshotBuffer: BufferedSnapshot[] = [];
  private inputAccumulator = 0;

  private readonly pressedKeys = new Set<string>();
  private firing = false;
  private dashLatched = false;
  private aimAngle = 0;
  private lastClientMouse: Vec2 | null = null;
  private lastWorldMouse: Vec2 | null = null;
  private muzzleFlashCooldownSec = 0;

  private listenersAttached = false;

  constructor(
    renderer: ArenaRenderer,
    network: NetworkClient,
    hud: HudUI,
    callbacks?: GameClientCallbacks,
  ) {
    this.renderer = renderer;
    this.network = network;
    this.hud = hud;
    this.callbacks = callbacks ?? {};
    this.audio = callbacks?.audio;
    this.scoreboard = callbacks?.scoreboard;
    this.renderer.setTickCallback((dt) => this.onFrame(dt));
  }

  public isInMatch(): boolean {
    return this.activeMatch;
  }

  public startMatch(
    msg: MatchStartMessage,
    meta: { roomCode: string; isHost: boolean },
  ): void {
    this.roomCode = meta.roomCode;
    this.localPlayerId = msg.localPlayerId;
    this.mode = msg.mode;
    this.difficulty = msg.difficulty;
    this.worldSize = msg.worldSize;
    this.obstacles = msg.obstacles;
    this.hazards = msg.hazards;

    this.hasAuthoritativeSpawn = false;
    this.latestLocalSnapshot = null;
    this.lastLocalEvolvedWeaponId = null;
    this.latestWave = null;
    this.latestStorm = undefined;
    this.lastBossName = undefined;
    this.prevGraceRemainingSec = 0;
    this.downedHeartbeatTimerSec = 0;
    this.lastSnapshotPlayers = [];
    this.lastZombieArchetypes.clear();
    this.scoreboard?.hide();
    this.minimapTimerSec = 0.05;
    this.predictedState = this.createEmptyMoveState();
    this.prevPredictedPos = { x: msg.worldSize * 0.5, y: msg.worldSize * 0.5 };
    this.visualOffset = { x: 0, y: 0 };

    this.nextSeq = 1;
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.inputAccumulator = 0;
    this.muzzleFlashCooldownSec = 0;

    this.pressedKeys.clear();
    this.firing = false;
    this.dashLatched = false;

    this.renderer.clearDynamicEntities();
    this.renderer.loadMap({
      worldSize: msg.worldSize,
      obstacles: msg.obstacles,
      hazards: msg.hazards,
    });
    this.hud.loadMinimap({
      worldSize: msg.worldSize,
      obstacles: msg.obstacles,
      hazards: msg.hazards,
    });

    this.matchEnded = false;
    this.hasPendingUpgradeOffer = false;
    this.activeMatch = true;
    this.attachInputListeners();

    this.hud.show({
      roomCode: meta.roomCode,
      mode: this.mode,
      difficulty: this.difficulty,
      isHost: meta.isHost,
    });
  }

  public freezeForMatchOver(): void {
    this.matchEnded = true;
    this.hasPendingUpgradeOffer = false;
    this.pressedKeys.clear();
    this.firing = false;
    this.dashLatched = false;
    this.pendingInputs = [];
    this.scoreboard?.hide();
  }

  public stopMatch(): void {
    this.activeMatch = false;
    this.matchEnded = false;
    this.hasPendingUpgradeOffer = false;
    this.hasAuthoritativeSpawn = false;
    this.latestLocalSnapshot = null;
    this.lastLocalEvolvedWeaponId = null;
    this.latestWave = null;
    this.latestStorm = undefined;
    this.lastBossName = undefined;
    this.prevGraceRemainingSec = 0;
    this.downedHeartbeatTimerSec = 0;
    this.lastSnapshotPlayers = [];
    this.lastZombieArchetypes.clear();
    this.minimapTimerSec = 0;
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.pressedKeys.clear();
    this.firing = false;
    this.dashLatched = false;
    this.scoreboard?.hide();
    this.renderer.clearDynamicEntities();
    this.hud.hide();
  }

  public setLatency(ms: number): void {
    this.latencyMs = Math.max(0, Math.round(ms));
  }

  public setHost(isHost: boolean): void {
    this.hud.setHost(isHost);
  }

  public setUpgradeOfferActive(active: boolean): void {
    this.hasPendingUpgradeOffer = active;
  }

  public onSnapshot(snapshot: SnapshotMessage): void {
    if (!this.activeMatch || this.matchEnded) {
      return;
    }

    const receivedAt = performance.now();
    this.snapshotBuffer.push({ snapshot, receivedAt });
    if (this.snapshotBuffer.length > SNAPSHOT_BUFFER_SIZE) {
      this.snapshotBuffer.shift();
    }

    this.latestWave = snapshot.wave ?? null;
    this.latestStorm = snapshot.storm;
    this.lastSnapshotPlayers = snapshot.players;

    // Detect Boss spawn for siren + camera shake
    const currentBossName = snapshot.wave?.bossName;
    if (currentBossName && currentBossName !== this.lastBossName) {
      this.audio?.playBossSiren();
      this.renderer.addScreenShake(5.5);
    }
    this.lastBossName = currentBossName;

    // Detect PvP Grace Period expiration
    const currentGrace = snapshot.graceRemainingSec ?? 0;
    if (this.prevGraceRemainingSec > 0 && currentGrace <= 0) {
      this.audio?.playGraceEnd();
      this.renderer.addScreenShake(4.0);
    }
    this.prevGraceRemainingSec = currentGrace;

    let authPlayer: SnapshotPlayer | null = null;
    let aliveCount = 0;
    for (const p of snapshot.players) {
      if (p.lifeState !== 'spectating') {
        aliveCount++;
      }
      if (p.id === this.localPlayerId) {
        authPlayer = p;
      }
    }

    if (authPlayer) {
      const nextEvolved = authPlayer.evolvedWeaponId ?? null;
      if (nextEvolved !== null && nextEvolved !== this.lastLocalEvolvedWeaponId) {
        const evoName = STARTER_WEAPONS[authPlayer.weaponId].evolution.name;
        this.hud.showEventBanner(`WEAPON EVOLVED // ${evoName.toUpperCase()}`, 'gold');
        this.audio?.playEvolution();
        this.renderer.addScreenShake(4.5);
      }
      this.lastLocalEvolvedWeaponId = nextEvolved;

      let inStorm = false;
      if (snapshot.storm && authPlayer.lifeState === 'alive') {
        const dist = Math.hypot(
          authPlayer.x - snapshot.storm.currentX,
          authPlayer.y - snapshot.storm.currentY,
        );
        inStorm = dist > snapshot.storm.currentRadius;
      }

      this.latestLocalSnapshot = authPlayer;
      this.hud.update(authPlayer, {
        playerCount: snapshot.players.length,
        pingMs: this.latencyMs,
        graceRemainingSec: snapshot.graceRemainingSec,
        wave: snapshot.wave,
        score: snapshot.score,
        storm: snapshot.storm,
        aliveCount,
        totalPlayers: snapshot.players.length,
        inStorm,
      });
      this.reconcileLocalPlayer(authPlayer, snapshot.lastSeq);
    }

    if (this.scoreboard?.isVisible()) {
      this.scoreboard.update(snapshot.players, this.localPlayerId, this.mode, this.roomCode);
    }

    const localPos = this.getLocalRenderPosition();
    const shakeAttenuation = (x: number, y: number, maxRange = 900): number => {
      const dist = Math.hypot(x - localPos.x, y - localPos.y);
      return clamp(1 - dist / maxRange, 0, 1);
    };

    for (const ev of snapshot.events) {
      if (ev.kind === 'hit') {
        this.renderer.spawnHitSpark(ev.x, ev.y, getHitSparkColor(ev.style));
        this.renderer.spawnDamageNumber(ev.x, ev.y, ev.amount, ev.style);
        this.renderer.triggerHitFlash(ev.targetId);
        const isLocalTarget = String(ev.targetId) === this.localPlayerId;
        if (isLocalTarget && ev.style !== 'heal') {
          this.renderer.addScreenShake(clamp(ev.amount * 0.22, 2.5, 6.5));
          this.audio?.playPlayerHurt();
        } else if (shakeAttenuation(ev.x, ev.y, 1100) > 0.05) {
          this.audio?.playHit(ev.style);
        }
      } else if (ev.kind === 'kill') {
        if (ev.isPlayerKill) {
          this.renderer.spawnDecal('blood', ev.x, ev.y, 1.2);
          if (shakeAttenuation(ev.x, ev.y, 1200) > 0.05) {
            this.audio?.playZombieKill(false);
          }
          const killerName =
            ev.killerName ??
            snapshot.players.find((p) => p.id === ev.killerId)?.nickname ??
            (ev.killerId.toLowerCase().includes('storm') ? 'TOXIC STORM' : 'RIVAL');
          const victimName =
            ev.victimName ??
            snapshot.players.find((p) => p.id === String(ev.victimId))?.nickname ??
            'SURVIVOR';
          const isLocalInvolved =
            ev.killerId === this.localPlayerId || String(ev.victimId) === this.localPlayerId;
          this.hud.pushKillfeed(killerName, victimName, isLocalInvolved);
        } else {
          const prevArchetype = this.lastZombieArchetypes.get(Number(ev.victimId));
          const isBloater = prevArchetype === 'bloater';
          const isBossKill =
            prevArchetype === 'broodmother' ||
            prevArchetype === 'siege_behemoth' ||
            prevArchetype === 'plague_archon';
          this.renderer.spawnDecal(
            'ichor',
            ev.x,
            ev.y,
            isBossKill ? 1.85 : isBloater ? 1.35 : 0.92,
          );
          if (isBossKill) {
            this.renderer.addScreenShake(10);
          }
          if (shakeAttenuation(ev.x, ev.y, 1100) > 0.05) {
            this.audio?.playZombieKill(isBloater);
          }
        }
      } else if (ev.kind === 'explosion') {
        this.renderer.spawnExplosion(ev.x, ev.y, ev.radius, ev.color);
        this.renderer.spawnDecal('scorch', ev.x, ev.y, clamp(ev.radius / 82, 0.72, 1.85));
        const atten = shakeAttenuation(ev.x, ev.y, 1050);
        if (atten > 0.05) {
          this.renderer.addScreenShake(clamp((ev.radius / 18) * atten, 1.5, 9.5));
          this.audio?.playExplosion(ev.radius);
        }
      } else if (ev.kind === 'bossTelegraph') {
        this.renderer.addTelegraph(ev);
      } else if (ev.kind === 'pulseNova') {
        this.renderer.spawnPulseNova(ev.x, ev.y, ev.radius, ev.color);
        const atten = shakeAttenuation(ev.x, ev.y, 900);
        if (atten > 0.1) {
          this.renderer.addScreenShake(2.8 * atten);
          this.audio?.playPulseNova();
        }
      } else if (ev.kind === 'chainLightning') {
        this.renderer.spawnChainLightning(ev.points);
      } else if (ev.kind === 'revive') {
        this.audio?.playRevive();
      } else if (ev.kind === 'supplyDrop') {
        this.audio?.playSupplyDrop(ev.phase);
        if (ev.phase === 'announced') {
          const incomingDrop = snapshot.supplyDrops.find((d) => d.state === 'incoming');
          const sec = incomingDrop
            ? Math.max(1, Math.ceil(incomingDrop.countdownSec))
            : SUPPLY_DROP_TELEGRAPH_SEC;
          this.hud.showEventBanner(`SUPPLY DROP INCOMING (${sec}s)`, 'amber');
        } else if (ev.phase === 'landed') {
          this.hud.showEventBanner('SUPPLY DROP LANDED — CAPTURE ZONE ACTIVE', 'cyan');
          this.renderer.spawnDecal('scorch', ev.x, ev.y, 1.35);
          const atten = shakeAttenuation(ev.x, ev.y, 1400);
          if (atten > 0.05) {
            this.renderer.addScreenShake(7.5 * atten);
          }
        } else if (ev.phase === 'claimed') {
          const claimer = ev.claimedBy
            ? snapshot.players.find((p) => p.id === ev.claimedBy)
            : undefined;
          const label = claimer
            ? `SUPPLY DROP CLAIMED — ${claimer.nickname.toUpperCase()}`
            : 'SUPPLY DROP CLAIMED';
          this.hud.showEventBanner(label, 'gold');
          this.renderer.spawnSupplyDropClaimBurst(ev.x, ev.y);
        }
      } else if (ev.kind === 'levelUp') {
        const target =
          ev.playerId === this.localPlayerId
            ? this.getLocalRenderPosition()
            : snapshot.players.find((p) => p.id === ev.playerId);
        if (target) {
          this.renderer.spawnLevelUpBurst(target.x, target.y);
        }
        if (ev.playerId === this.localPlayerId) {
          this.audio?.playLevelUp();
        }
      }
    }

    // Track current zombie archetypes for death splat sizing on the next tick
    this.lastZombieArchetypes.clear();
    for (const z of snapshot.zombies) {
      this.lastZombieArchetypes.set(z.id, z.archetype);
    }
  }

  private reconcileLocalPlayer(authPlayer: SnapshotPlayer, lastSeq: number): void {
    this.pendingInputs = this.pendingInputs.filter((item) => item.seq > lastSeq);

    const isAlive = authPlayer.lifeState === 'alive';
    const canMove = isAlive || authPlayer.lifeState === 'downed';
    const maxDashCd = authPlayer.dashMaxCooldownSec || PLAYER_DASH_COOLDOWN_SEC;
    const inferredDashRemaining =
      isAlive && authPlayer.dashing
        ? clamp(
            PLAYER_DASH_DURATION_SEC - FIXED_DT - (maxDashCd - authPlayer.dashCooldownSec),
            0,
            PLAYER_DASH_DURATION_SEC,
          )
        : 0;

    const hasPrevDashDir =
      this.predictedState.dashDirX !== 0 || this.predictedState.dashDirY !== 0;

    const reconciled: PlayerMoveState = {
      x: authPlayer.x,
      y: authPlayer.y,
      dashTimeRemainingSec: inferredDashRemaining,
      dashCooldownSec: authPlayer.dashCooldownSec,
      dashDirX: hasPrevDashDir ? this.predictedState.dashDirX : Math.cos(authPlayer.aimAngle),
      dashDirY: hasPrevDashDir ? this.predictedState.dashDirY : Math.sin(authPlayer.aimAngle),
      slowFactor: 1.0,
      slowTimerSec: 0,
      speedMultiplier:
        authPlayer.lifeState === 'downed'
          ? DOWNED_CRAWL_SPEED_MULTIPLIER
          : (authPlayer.speedMultiplier ?? 1.0),
      dashDistanceMultiplier: authPlayer.dashDistanceMultiplier ?? 1.0,
      dashMaxCooldownSec: maxDashCd,
    };

    if (canMove) {
      for (const pending of this.pendingInputs) {
        stepPlayerMovement(
          reconciled,
          {
            moveX: pending.input.moveX,
            moveY: pending.input.moveY,
            aimAngle: pending.input.aimAngle,
            dashPressed: isAlive ? pending.input.dashPressed : false,
          },
          FIXED_DT,
          this.obstacles,
          this.hazards,
          this.worldSize,
        );
      }
    }

    const alpha = clamp(this.inputAccumulator / FIXED_DT, 0, 1);
    const curBaseX =
      this.prevPredictedPos.x + (this.predictedState.x - this.prevPredictedPos.x) * alpha;
    const curBaseY =
      this.prevPredictedPos.y + (this.predictedState.y - this.prevPredictedPos.y) * alpha;
    const prevVisualX = curBaseX + this.visualOffset.x;
    const prevVisualY = curBaseY + this.visualOffset.y;

    if (!this.hasAuthoritativeSpawn || authPlayer.lifeState === 'spectating') {
      this.hasAuthoritativeSpawn = true;
      this.predictedState = reconciled;
      this.prevPredictedPos = { x: reconciled.x, y: reconciled.y };
      this.visualOffset = { x: 0, y: 0 };
      return;
    }

    const errorDist = Math.hypot(prevVisualX - reconciled.x, prevVisualY - reconciled.y);
    if (errorDist > RECONCILE_SNAP_THRESHOLD_PX) {
      this.predictedState = reconciled;
      this.prevPredictedPos = { x: reconciled.x, y: reconciled.y };
      this.visualOffset = { x: 0, y: 0 };
      return;
    }

    const dx = reconciled.x - this.predictedState.x;
    const dy = reconciled.y - this.predictedState.y;
    this.predictedState = reconciled;
    this.prevPredictedPos.x += dx;
    this.prevPredictedPos.y += dy;

    const newBaseX =
      this.prevPredictedPos.x + (this.predictedState.x - this.prevPredictedPos.x) * alpha;
    const newBaseY =
      this.prevPredictedPos.y + (this.predictedState.y - this.prevPredictedPos.y) * alpha;
    this.visualOffset.x = prevVisualX - newBaseX;
    this.visualOffset.y = prevVisualY - newBaseY;
  }

  private onFrame(dt: number): void {
    if (!this.activeMatch) {
      this.renderer.renderFrame(
        {
          activeMatch: false,
          localPlayerId: null,
          players: [],
          zombies: [],
          bullets: [],
          xpOrbs: [],
          pickups: [],
          tempHazards: [],
          supplyDrops: [],
          mouseWorld: null,
          showReticle: false,
        },
        dt,
      );
      return;
    }

    const safeDt = Math.max(0, Math.min(0.1, dt));

    if (!this.matchEnded) {
      // Smoothly decay reconciliation offset over ~100ms
      const blendDecay = Math.exp(-safeDt / RECONCILE_BLEND_TAU_SEC);
      this.visualOffset.x *= blendDecay;
      this.visualOffset.y *= blendDecay;
      if (Math.abs(this.visualOffset.x) < 0.05) this.visualOffset.x = 0;
      if (Math.abs(this.visualOffset.y) < 0.05) this.visualOffset.y = 0;

      // Update mouse world position & aim angle before stepping inputs
      this.updateAimFromMouse();

      // Fixed 30Hz input send + local prediction step
      if (this.hasAuthoritativeSpawn) {
        this.inputAccumulator += safeDt;
        let steps = 0;
        while (this.inputAccumulator >= FIXED_DT && steps < 4) {
          this.inputAccumulator -= FIXED_DT;
          steps++;
          this.stepAndSendInput();
        }
        if (this.inputAccumulator >= FIXED_DT) {
          this.inputAccumulator = 0;
        }
      }
    }

    const localRenderPos = this.getLocalRenderPosition();
    if (!this.matchEnded) {
      this.updateAimFromMouse(localRenderPos);

      // Client-side immediate muzzle flash, recoil, shell casing & gunshot SFX synced to weapon fireRate
      this.muzzleFlashCooldownSec = Math.max(0, this.muzzleFlashCooldownSec - safeDt);
      if (
        this.firing &&
        this.latestLocalSnapshot &&
        this.latestLocalSnapshot.lifeState === 'alive' &&
        this.muzzleFlashCooldownSec <= 0
      ) {
        const isEvolved = Boolean(this.latestLocalSnapshot.evolvedWeaponId);
        const profile = getWeaponProfile(
          this.latestLocalSnapshot.weaponId,
          this.latestLocalSnapshot.weaponLevel,
          isEvolved,
        );
        const muzzleX = localRenderPos.x + Math.cos(this.aimAngle) * 26;
        const muzzleY = localRenderPos.y + Math.sin(this.aimAngle) * 26;
        this.renderer.spawnMuzzleFlash(muzzleX, muzzleY, this.aimAngle, profile.color);

        const kickPx =
          this.latestLocalSnapshot.weaponId === 'breacher_shotgun'
            ? 8
            : this.latestLocalSnapshot.weaponId === 'rail_lance'
              ? 7
              : this.latestLocalSnapshot.weaponId === 'cryo_plasma'
                ? 3.5
                : 5;
        this.renderer.triggerWeaponRecoil(this.localPlayerId, kickPx);

        if (this.latestLocalSnapshot.weaponId !== 'cryo_plasma') {
          const breechX = localRenderPos.x + Math.cos(this.aimAngle) * 12;
          const breechY = localRenderPos.y + Math.sin(this.aimAngle) * 12;
          this.renderer.spawnShellCasing(
            breechX,
            breechY,
            this.aimAngle,
            isEvolved ? profile.color : COLORS.playerAmber,
          );
        }

        this.audio?.playShot(this.latestLocalSnapshot.weaponId, isEvolved);
        this.muzzleFlashCooldownSec = 1 / Math.max(0.1, profile.fireRate);
      }

      // Downed heartbeat audio cue in Co-op
      if (this.latestLocalSnapshot?.lifeState === 'downed') {
        this.downedHeartbeatTimerSec -= safeDt;
        if (this.downedHeartbeatTimerSec <= 0) {
          this.audio?.playDownedHeartbeat();
          this.downedHeartbeatTimerSec = 1.05;
        }
      } else {
        this.downedHeartbeatTimerSec = 0;
      }
    }

    const renderPlayers = this.buildRenderPlayers(localRenderPos);
    const renderZombies = this.buildRenderZombies();
    const renderBullets = this.buildRenderBullets();
    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    const xpOrbs = latestEntry?.snapshot.xpOrbs ?? [];
    const pickups = latestEntry?.snapshot.pickups ?? [];
    const tempHazards = latestEntry?.snapshot.tempHazards ?? [];
    const supplyDrops = latestEntry?.snapshot.supplyDrops ?? [];
    const storm = latestEntry?.snapshot.storm ?? this.latestStorm;

    this.minimapTimerSec += safeDt;
    if (this.minimapTimerSec >= 0.05) {
      this.minimapTimerSec = 0;
      this.hud.updateMinimap(renderPlayers, renderZombies, this.localPlayerId, supplyDrops, storm);
    }

    let cameraTarget: Vec2 | null = null;
    if (this.latestLocalSnapshot?.lifeState === 'spectating') {
      const aliveTarget = renderPlayers.find(
        (p) => !p.isLocal && p.lifeState === 'alive',
      );
      const downedTarget =
        aliveTarget ?? renderPlayers.find((p) => !p.isLocal && p.lifeState === 'downed');
      if (downedTarget) {
        cameraTarget = { x: downedTarget.x, y: downedTarget.y };
      }
    }

    this.renderer.renderFrame(
      {
        activeMatch: true,
        localPlayerId: this.localPlayerId,
        players: renderPlayers,
        zombies: renderZombies,
        bullets: renderBullets,
        xpOrbs,
        pickups,
        tempHazards,
        supplyDrops,
        storm,
        cameraTarget,
        mouseWorld: this.lastWorldMouse,
        showReticle:
          !this.matchEnded &&
          this.lastWorldMouse !== null &&
          this.latestLocalSnapshot?.lifeState === 'alive',
      },
      this.matchEnded ? 0 : safeDt,
    );
  }

  private stepAndSendInput(): void {
    const move = this.readMoveVector();
    const lifeState = this.latestLocalSnapshot?.lifeState;
    const isAlive = lifeState === 'alive';
    const canMove = lifeState === 'alive' || lifeState === 'downed';
    const dashPressed = isAlive ? this.dashLatched : false;
    this.dashLatched = false;

    const seq = this.nextSeq++;
    const inputMsg: InputMessage = {
      type: 'input',
      seq,
      moveX: canMove ? move.x : 0,
      moveY: canMove ? move.y : 0,
      aimAngle: this.aimAngle,
      firing: isAlive ? this.firing : false,
      dashPressed,
    };

    this.network.send(inputMsg);

    if (canMove) {
      this.prevPredictedPos = {
        x: this.predictedState.x,
        y: this.predictedState.y,
      };
      this.predictedState.speedMultiplier =
        lifeState === 'downed'
          ? DOWNED_CRAWL_SPEED_MULTIPLIER
          : (this.latestLocalSnapshot?.speedMultiplier ?? 1.0);
      this.predictedState.dashDistanceMultiplier =
        this.latestLocalSnapshot?.dashDistanceMultiplier ?? 1.0;
      this.predictedState.dashMaxCooldownSec =
        this.latestLocalSnapshot?.dashMaxCooldownSec || PLAYER_DASH_COOLDOWN_SEC;
      if (!isAlive) {
        this.predictedState.dashTimeRemainingSec = 0;
      }
      const prevDashTime = this.predictedState.dashTimeRemainingSec;
      stepPlayerMovement(
        this.predictedState,
        {
          moveX: inputMsg.moveX,
          moveY: inputMsg.moveY,
          aimAngle: inputMsg.aimAngle,
          dashPressed: inputMsg.dashPressed,
        },
        FIXED_DT,
        this.obstacles,
        this.hazards,
        this.worldSize,
      );
      if (prevDashTime <= 0 && this.predictedState.dashTimeRemainingSec > 0) {
        this.audio?.playDash();
      }
      this.pendingInputs.push({ seq, input: inputMsg });
      if (this.pendingInputs.length > 90) {
        this.pendingInputs.shift();
      }
    }
  }

  private getLocalRenderPosition(): Vec2 {
    if (!this.hasAuthoritativeSpawn) {
      return { x: this.worldSize * 0.5, y: this.worldSize * 0.5 };
    }
    const alpha = clamp(this.inputAccumulator / FIXED_DT, 0, 1);
    const x =
      this.prevPredictedPos.x +
      (this.predictedState.x - this.prevPredictedPos.x) * alpha +
      this.visualOffset.x;
    const y =
      this.prevPredictedPos.y +
      (this.predictedState.y - this.prevPredictedPos.y) * alpha +
      this.visualOffset.y;
    return { x, y };
  }

  private getInterpolationPair(): {
    older: BufferedSnapshot | null;
    newer: BufferedSnapshot | null;
    t: number;
    fallbackSnap: SnapshotMessage | null;
  } {
    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (!latestEntry) {
      return { older: null, newer: null, t: 0, fallbackSnap: null };
    }

    const renderTime = performance.now() - INTERP_DELAY_MS;
    for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
      const a = this.snapshotBuffer[i];
      const b = this.snapshotBuffer[i + 1];
      if (a && b && a.receivedAt <= renderTime && renderTime <= b.receivedAt) {
        const span = Math.max(1, b.receivedAt - a.receivedAt);
        const t = clamp((renderTime - a.receivedAt) / span, 0, 1);
        return { older: a, newer: b, t, fallbackSnap: null };
      }
    }

    const fallbackSnap =
      renderTime < (this.snapshotBuffer[0]?.receivedAt ?? 0)
        ? (this.snapshotBuffer[0]?.snapshot ?? null)
        : latestEntry.snapshot;
    return { older: null, newer: null, t: 0, fallbackSnap };
  }

  private buildRenderPlayers(localPos: Vec2): RenderPlayerState[] {
    const result: RenderPlayerState[] = [];

    if (this.latestLocalSnapshot) {
      const local = this.latestLocalSnapshot;
      result.push({
        id: local.id,
        nickname: local.nickname,
        x: localPos.x,
        y: localPos.y,
        aimAngle:
          local.lifeState === 'alive' || local.lifeState === 'downed'
            ? this.aimAngle
            : local.aimAngle,
        hp: local.hp,
        maxHp: local.maxHp,
        shield: local.shield,
        lifeState: local.lifeState,
        weaponId: local.weaponId,
        evolvedWeaponId: local.evolvedWeaponId,
        dashing:
          local.lifeState === 'alive' &&
          (this.predictedState.dashTimeRemainingSec > 0 || local.dashing),
        isLocal: true,
        isEnemy: false,
        reviveProgress: local.reviveProgress,
        bleedoutRemainingSec: local.bleedoutRemainingSec,
        subWeapons: local.subWeapons,
      });
    }

    const { older, newer, t, fallbackSnap } = this.getInterpolationPair();

    if (older && newer) {
      const olderById = new Map<string, SnapshotPlayer>();
      for (const p of older.snapshot.players) {
        olderById.set(p.id, p);
      }

      for (const p1 of newer.snapshot.players) {
        if (p1.id === this.localPlayerId) {
          continue;
        }
        const p0 = olderById.get(p1.id);
        let x = p1.x;
        let y = p1.y;
        let aim = p1.aimAngle;

        if (
          p0 &&
          Math.hypot(p1.x - p0.x, p1.y - p0.y) < REMOTE_PLAYER_TELEPORT_THRESHOLD_PX
        ) {
          x = p0.x + (p1.x - p0.x) * t;
          y = p0.y + (p1.y - p0.y) * t;
          aim = lerpAngle(p0.aimAngle, p1.aimAngle, t);
        }

        result.push({
          id: p1.id,
          nickname: p1.nickname,
          x,
          y,
          aimAngle: aim,
          hp: p1.hp,
          maxHp: p1.maxHp,
          shield: p1.shield,
          lifeState: p1.lifeState,
          weaponId: p1.weaponId,
          evolvedWeaponId: p1.evolvedWeaponId,
          dashing: p1.dashing,
          isLocal: false,
          isEnemy: this.mode === 'br',
          reviveProgress: p1.reviveProgress,
          bleedoutRemainingSec: p1.bleedoutRemainingSec,
          subWeapons: p1.subWeapons,
        });
      }
      return result;
    }

    if (fallbackSnap) {
      for (const p of fallbackSnap.players) {
        if (p.id === this.localPlayerId) {
          continue;
        }
        result.push({
          id: p.id,
          nickname: p.nickname,
          x: p.x,
          y: p.y,
          aimAngle: p.aimAngle,
          hp: p.hp,
          maxHp: p.maxHp,
          shield: p.shield,
          lifeState: p.lifeState,
          weaponId: p.weaponId,
          evolvedWeaponId: p.evolvedWeaponId,
          dashing: p.dashing,
          isLocal: false,
          isEnemy: this.mode === 'br',
          reviveProgress: p.reviveProgress,
          bleedoutRemainingSec: p.bleedoutRemainingSec,
          subWeapons: p.subWeapons,
        });
      }
    }

    return result;
  }

  private buildRenderZombies(): RenderZombieState[] {
    const { older, newer, t, fallbackSnap } = this.getInterpolationPair();

    if (older && newer) {
      const olderById = new Map<number, SnapshotZombie>();
      for (const z of older.snapshot.zombies) {
        olderById.set(z.id, z);
      }

      const out: RenderZombieState[] = [];
      for (const z1 of newer.snapshot.zombies) {
        const z0 = olderById.get(z1.id);
        let x = z1.x;
        let y = z1.y;
        let angle = z1.angle;

        if (z0 && Math.hypot(z1.x - z0.x, z1.y - z0.y) < ZOMBIE_TELEPORT_THRESHOLD_PX) {
          x = z0.x + (z1.x - z0.x) * t;
          y = z0.y + (z1.y - z0.y) * t;
          angle = lerpAngle(z0.angle, z1.angle, t);
        }

        out.push({
          id: z1.id,
          archetype: z1.archetype,
          isBoss: z1.isBoss,
          isMiniBoss: z1.isMiniBoss,
          bossPhase: z1.isBoss ? this.latestWave?.bossPhase : undefined,
          x,
          y,
          angle,
          hp: z1.hp,
          maxHp: z1.maxHp,
          radius: z1.radius,
          slowed: z1.slowed,
        });
      }
      return out;
    }

    if (fallbackSnap) {
      return fallbackSnap.zombies.map((z) => ({
        id: z.id,
        archetype: z.archetype,
        isBoss: z.isBoss,
        isMiniBoss: z.isMiniBoss,
        bossPhase: z.isBoss ? this.latestWave?.bossPhase : undefined,
        x: z.x,
        y: z.y,
        angle: z.angle,
        hp: z.hp,
        maxHp: z.maxHp,
        radius: z.radius,
        slowed: z.slowed,
      }));
    }

    return [];
  }

  private buildRenderBullets(): RenderBulletState[] {
    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (!latestEntry) {
      return [];
    }

    const dtSinceSnapshot = this.matchEnded
      ? 0
      : clamp((performance.now() - latestEntry.receivedAt) / 1000, 0, MAX_BULLET_EXTRAP_SEC);

    const out: RenderBulletState[] = [];
    for (const b of latestEntry.snapshot.bullets) {
      const isEnemyPvp =
        this.mode === 'br' && b.faction === 'player' && b.ownerId !== this.localPlayerId;
      out.push({
        id: b.id,
        ownerId: b.ownerId,
        faction: b.faction,
        x: b.x + b.vx * dtSinceSnapshot,
        y: b.y + b.vy * dtSinceSnapshot,
        vx: b.vx,
        vy: b.vy,
        radius: b.radius,
        color: b.color,
        piercing: b.piercing,
        isEnemyPvp,
      });
    }
    return out;
  }

  private updateAimFromMouse(playerPos?: Vec2): void {
    if (!this.lastClientMouse) {
      return;
    }
    const worldPos = this.renderer.screenToWorld(
      this.lastClientMouse.x,
      this.lastClientMouse.y,
    );
    this.lastWorldMouse = worldPos;
    const origin = playerPos ?? this.getLocalRenderPosition();
    this.aimAngle = Math.atan2(worldPos.y - origin.y, worldPos.x - origin.x);
  }

  private readMoveVector(): Vec2 {
    let x = 0;
    let y = 0;
    if (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft')) x -= 1;
    if (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight')) x += 1;
    if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) y -= 1;
    if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) y += 1;
    return normalize(x, y);
  }

  private createEmptyMoveState(): PlayerMoveState {
    return {
      x: this.worldSize * 0.5,
      y: this.worldSize * 0.5,
      dashTimeRemainingSec: 0,
      dashCooldownSec: 0,
      dashDirX: 1,
      dashDirY: 0,
      slowFactor: 1.0,
      slowTimerSec: 0,
      speedMultiplier: 1.0,
      dashDistanceMultiplier: 1.0,
      dashMaxCooldownSec: PLAYER_DASH_COOLDOWN_SEC,
    };
  }

  private attachInputListeners(): void {
    if (this.listenersAttached) {
      return;
    }
    this.listenersAttached = true;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    this.renderer.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('blur', this.handleBlur);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.activeMatch || this.matchEnded) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT')
    ) {
      return;
    }

    if (event.code === 'Tab') {
      event.preventDefault();
      if (this.scoreboard && !this.scoreboard.isVisible()) {
        this.scoreboard.update(
          this.lastSnapshotPlayers,
          this.localPlayerId,
          this.mode,
          this.roomCode,
        );
        this.scoreboard.show();
      }
      return;
    }

    if (!event.repeat && this.hasPendingUpgradeOffer) {
      if (event.code === 'Digit1') {
        this.callbacks.onPickUpgrade?.(0);
      } else if (event.code === 'Digit2') {
        this.callbacks.onPickUpgrade?.(1);
      } else if (event.code === 'Digit3') {
        this.callbacks.onPickUpgrade?.(2);
      }
    }

    this.pressedKeys.add(event.code);

    if (
      !event.repeat &&
      (event.code === 'Space' || event.code === 'ShiftLeft' || event.code === 'ShiftRight')
    ) {
      event.preventDefault();
      if (this.latestLocalSnapshot?.lifeState !== 'alive') {
        return;
      }
      this.dashLatched = true;
      if (
        this.hasAuthoritativeSpawn &&
        this.predictedState.dashCooldownSec <= 0 &&
        this.predictedState.dashTimeRemainingSec <= 0
      ) {
        // Apply immediately by triggering the next 30Hz step without waiting up to 33ms
        this.inputAccumulator = FIXED_DT;
      }
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(event.code);
    if (event.code === 'Tab') {
      this.scoreboard?.hide();
    }
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    this.lastClientMouse = { x: event.clientX, y: event.clientY };
    if (this.activeMatch && !this.matchEnded) {
      this.updateAimFromMouse();
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.activeMatch || this.matchEnded) {
      return;
    }
    this.lastClientMouse = { x: event.clientX, y: event.clientY };
    this.updateAimFromMouse();
    if (event.button === 0) {
      this.firing = true;
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.button === 0) {
      this.firing = false;
    }
  };

  private readonly handleBlur = (): void => {
    this.pressedKeys.clear();
    this.firing = false;
    this.dashLatched = false;
    this.scoreboard?.hide();
  };
}
