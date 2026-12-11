import {
  COLORS,
  FIXED_DT,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_DASH_DURATION_SEC,
  WORLD_SIZE,
  clamp,
  getWeaponProfile,
  normalize,
  stepPlayerMovement,
  type DamageEventStyle,
  type Difficulty,
  type GameMode,
  type InputMessage,
  type MapHazard,
  type MapObstacle,
  type MatchStartMessage,
  type PlayerMoveState,
  type SnapshotMessage,
  type SnapshotPlayer,
  type Vec2,
} from '@openoutburst/shared';
import type { HudUI } from '../ui/HudUI';
import type { NetworkClient } from '../net/NetworkClient';
import {
  ArenaRenderer,
  type RenderBulletState,
  type RenderPlayerState,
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
const RECONCILE_SNAP_THRESHOLD_PX = 80;
const RECONCILE_BLEND_TAU_SEC = 0.032; // ~95% blended out within ~100ms
const MAX_BULLET_EXTRAP_SEC = 0.12;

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

export class GameClient {
  private readonly renderer: ArenaRenderer;
  private readonly network: NetworkClient;
  private readonly hud: HudUI;

  private activeMatch = false;
  private localPlayerId = '';
  private mode: GameMode = 'coop';
  private difficulty: Difficulty = 'normal';
  private worldSize = WORLD_SIZE;
  private obstacles: readonly MapObstacle[] = [];
  private hazards: readonly MapHazard[] = [];

  private latencyMs = 0;
  private hasAuthoritativeSpawn = false;
  private latestLocalSnapshot: SnapshotPlayer | null = null;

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

  constructor(renderer: ArenaRenderer, network: NetworkClient, hud: HudUI) {
    this.renderer = renderer;
    this.network = network;
    this.hud = hud;
    this.renderer.setTickCallback((dt) => this.onFrame(dt));
  }

  public startMatch(
    msg: MatchStartMessage,
    meta: { roomCode: string; isHost: boolean },
  ): void {
    this.localPlayerId = msg.localPlayerId;
    this.mode = msg.mode;
    this.difficulty = msg.difficulty;
    this.worldSize = msg.worldSize;
    this.obstacles = msg.obstacles;
    this.hazards = msg.hazards;

    this.hasAuthoritativeSpawn = false;
    this.latestLocalSnapshot = null;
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

    this.activeMatch = true;
    this.attachInputListeners();

    this.hud.show({
      roomCode: meta.roomCode,
      mode: this.mode,
      difficulty: this.difficulty,
      isHost: meta.isHost,
    });
  }

  public stopMatch(): void {
    this.activeMatch = false;
    this.hasAuthoritativeSpawn = false;
    this.latestLocalSnapshot = null;
    this.pendingInputs = [];
    this.snapshotBuffer = [];
    this.pressedKeys.clear();
    this.firing = false;
    this.dashLatched = false;
    this.renderer.clearDynamicEntities();
    this.hud.hide();
  }

  public setLatency(ms: number): void {
    this.latencyMs = Math.max(0, Math.round(ms));
  }

  public setHost(isHost: boolean): void {
    this.hud.setHost(isHost);
  }

  public onSnapshot(snapshot: SnapshotMessage): void {
    if (!this.activeMatch) {
      return;
    }

    const receivedAt = performance.now();
    this.snapshotBuffer.push({ snapshot, receivedAt });
    if (this.snapshotBuffer.length > SNAPSHOT_BUFFER_SIZE) {
      this.snapshotBuffer.shift();
    }

    let authPlayer: SnapshotPlayer | null = null;
    for (const p of snapshot.players) {
      if (p.id === this.localPlayerId) {
        authPlayer = p;
        break;
      }
    }

    if (authPlayer) {
      this.latestLocalSnapshot = authPlayer;
      this.hud.update(authPlayer, {
        playerCount: snapshot.players.length,
        pingMs: this.latencyMs,
        graceRemainingSec: snapshot.graceRemainingSec,
      });
      this.reconcileLocalPlayer(authPlayer, snapshot.lastSeq);
    }

    for (const ev of snapshot.events) {
      if (ev.kind === 'hit') {
        this.renderer.spawnHitSpark(ev.x, ev.y, getHitSparkColor(ev.style));
      } else if (ev.kind === 'explosion') {
        this.renderer.spawnHitSpark(ev.x, ev.y, ev.color);
      }
    }
  }

  private reconcileLocalPlayer(authPlayer: SnapshotPlayer, lastSeq: number): void {
    this.pendingInputs = this.pendingInputs.filter((item) => item.seq > lastSeq);

    const maxDashCd = authPlayer.dashMaxCooldownSec || PLAYER_DASH_COOLDOWN_SEC;
    const inferredDashRemaining = authPlayer.dashing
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
      speedMultiplier: 1.0,
      dashMaxCooldownSec: maxDashCd,
    };

    if (authPlayer.lifeState === 'alive') {
      for (const pending of this.pendingInputs) {
        stepPlayerMovement(
          reconciled,
          {
            moveX: pending.input.moveX,
            moveY: pending.input.moveY,
            aimAngle: pending.input.aimAngle,
            dashPressed: pending.input.dashPressed,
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

    if (!this.hasAuthoritativeSpawn || authPlayer.lifeState !== 'alive') {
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
          bullets: [],
          mouseWorld: null,
          showReticle: false,
        },
        dt,
      );
      return;
    }

    const safeDt = Math.max(0, Math.min(0.1, dt));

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

    const localRenderPos = this.getLocalRenderPosition();
    this.updateAimFromMouse(localRenderPos);

    // Client-side immediate muzzle flash feedback synced to weapon fireRate
    this.muzzleFlashCooldownSec = Math.max(0, this.muzzleFlashCooldownSec - safeDt);
    if (
      this.firing &&
      this.latestLocalSnapshot &&
      this.latestLocalSnapshot.lifeState === 'alive' &&
      this.muzzleFlashCooldownSec <= 0
    ) {
      const profile = getWeaponProfile(
        this.latestLocalSnapshot.weaponId,
        this.latestLocalSnapshot.weaponLevel,
        Boolean(this.latestLocalSnapshot.evolvedWeaponId),
      );
      const muzzleX = localRenderPos.x + Math.cos(this.aimAngle) * 26;
      const muzzleY = localRenderPos.y + Math.sin(this.aimAngle) * 26;
      this.renderer.spawnMuzzleFlash(muzzleX, muzzleY, this.aimAngle, profile.color);
      this.muzzleFlashCooldownSec = 1 / Math.max(0.1, profile.fireRate);
    }

    const renderPlayers = this.buildRenderPlayers(localRenderPos);
    const renderBullets = this.buildRenderBullets();

    this.renderer.renderFrame(
      {
        activeMatch: true,
        localPlayerId: this.localPlayerId,
        players: renderPlayers,
        bullets: renderBullets,
        mouseWorld: this.lastWorldMouse,
        showReticle: this.lastWorldMouse !== null,
      },
      safeDt,
    );
  }

  private stepAndSendInput(): void {
    const move = this.readMoveVector();
    const isAlive = this.latestLocalSnapshot?.lifeState === 'alive';
    const dashPressed = isAlive ? this.dashLatched : false;
    this.dashLatched = false;

    const seq = this.nextSeq++;
    const inputMsg: InputMessage = {
      type: 'input',
      seq,
      moveX: isAlive ? move.x : 0,
      moveY: isAlive ? move.y : 0,
      aimAngle: this.aimAngle,
      firing: isAlive ? this.firing : false,
      dashPressed,
    };

    this.network.send(inputMsg);

    if (isAlive) {
      this.prevPredictedPos = {
        x: this.predictedState.x,
        y: this.predictedState.y,
      };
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

  private buildRenderPlayers(localPos: Vec2): RenderPlayerState[] {
    const result: RenderPlayerState[] = [];

    if (this.latestLocalSnapshot) {
      const local = this.latestLocalSnapshot;
      result.push({
        id: local.id,
        nickname: local.nickname,
        x: localPos.x,
        y: localPos.y,
        aimAngle: local.lifeState === 'alive' ? this.aimAngle : local.aimAngle,
        hp: local.hp,
        maxHp: local.maxHp,
        shield: local.shield,
        lifeState: local.lifeState,
        weaponId: local.weaponId,
        dashing: this.predictedState.dashTimeRemainingSec > 0 || local.dashing,
        isLocal: true,
        isEnemy: false,
      });
    }

    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (!latestEntry) {
      return result;
    }

    const renderTime = performance.now() - INTERP_DELAY_MS;
    let older: BufferedSnapshot | null = null;
    let newer: BufferedSnapshot | null = null;

    for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
      const a = this.snapshotBuffer[i];
      const b = this.snapshotBuffer[i + 1];
      if (a && b && a.receivedAt <= renderTime && renderTime <= b.receivedAt) {
        older = a;
        newer = b;
        break;
      }
    }

    if (older && newer) {
      const span = Math.max(1, newer.receivedAt - older.receivedAt);
      const t = clamp((renderTime - older.receivedAt) / span, 0, 1);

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

        if (p0 && Math.hypot(p1.x - p0.x, p1.y - p0.y) < 260) {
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
          dashing: p1.dashing,
          isLocal: false,
          isEnemy: this.mode === 'br',
        });
      }
      return result;
    }

    const fallbackSnap =
      renderTime < (this.snapshotBuffer[0]?.receivedAt ?? 0)
        ? this.snapshotBuffer[0]?.snapshot
        : latestEntry.snapshot;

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
          dashing: p.dashing,
          isLocal: false,
          isEnemy: this.mode === 'br',
        });
      }
    }

    return result;
  }

  private buildRenderBullets(): RenderBulletState[] {
    const latestEntry = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (!latestEntry) {
      return [];
    }

    const dtSinceSnapshot = clamp(
      (performance.now() - latestEntry.receivedAt) / 1000,
      0,
      MAX_BULLET_EXTRAP_SEC,
    );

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
    if (!this.activeMatch) {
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

    this.pressedKeys.add(event.code);

    if (
      !event.repeat &&
      (event.code === 'Space' || event.code === 'ShiftLeft' || event.code === 'ShiftRight')
    ) {
      event.preventDefault();
      this.dashLatched = true;
      if (
        this.hasAuthoritativeSpawn &&
        this.latestLocalSnapshot?.lifeState === 'alive' &&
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
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    this.lastClientMouse = { x: event.clientX, y: event.clientY };
    if (this.activeMatch) {
      this.updateAimFromMouse();
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.activeMatch) {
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
  };
}
