import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import {
  COLORS,
  PLAYER_HITBOX_RADIUS,
  PLAYER_VISUAL_RADIUS,
  SPATIAL_CELL_SIZE,
  STARTER_WEAPONS,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
  clamp,
  type MapHazard,
  type MapObstacle,
  type PlayerLifeState,
  type ProjectileFaction,
  type RectObstacle,
  type Vec2,
  type WeaponId,
} from '@openoutburst/shared';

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
  dashing: boolean;
  isLocal: boolean;
  isEnemy?: boolean;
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
  bullets: readonly RenderBulletState[];
  mouseWorld: Vec2 | null;
  showReticle: boolean;
}

interface PooledPlayerRig {
  container: Container;
  hullGroup: Container;
  dashAura: Graphics;
  bodyGraphic: Graphics;
  weaponGraphic: Graphics;
  hitboxDot: Graphics;
  hudGroup: Container;
  nameText: Text;
  hpBarBg: Graphics;
  hpBarFill: Graphics;
  shieldBarFill: Graphics;
  lastWeaponId: WeaponId | null;
  lastBodyColor: number;
  lastIsLocal: boolean;
  lastNickname: string;
}

interface PooledBullet {
  container: Container;
  roundHalo: Graphics;
  roundBody: Graphics;
  roundCore: Graphics;
  railHalo: Graphics;
  railBody: Graphics;
  railCore: Graphics;
  inUse: boolean;
}

interface PooledAfterimage {
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
  startScale: number;
}

interface PooledMuzzleFlash {
  graphic: Graphics;
  active: boolean;
  ageSec: number;
  lifetimeSec: number;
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

const MAX_AIM_LOOKAHEAD_PX = 55;
const CAMERA_FOLLOW_SPEED = 12;
const BULLET_BASE_RADIUS = 10;
const RAIL_BASE_HALF_LENGTH = 15;
const RAIL_BASE_HALF_WIDTH = 3.5;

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

export class ArenaRenderer {
  private app: Application | null = null;
  private host: HTMLElement | null = null;

  private readonly worldContainer = new Container();
  private readonly floorLayer = new Container();
  private readonly hazardLayer = new Container();
  private readonly decalLayer = new Container();
  private readonly obstacleLayer = new Container();
  private readonly afterimageLayer = new Container();
  private readonly entityLayer = new Container();
  private readonly bulletLayer = new Container();
  private readonly fxLayer = new Container();
  private readonly uiWorldLayer = new Container();

  private worldSize = WORLD_SIZE;
  private zoom = 1;
  private camX = WORLD_SIZE * 0.5;
  private camY = WORLD_SIZE * 0.5;
  private cameraSnapped = false;
  private previewTimeSec = 0;

  private readonly activePlayerRigs = new Map<string, PooledPlayerRig>();
  private readonly freePlayerRigs: PooledPlayerRig[] = [];
  private readonly dashTrailCooldowns = new Map<string, number>();

  private readonly bulletPool: PooledBullet[] = [];
  private readonly afterimagePool: PooledAfterimage[] = [];
  private readonly muzzleFlashPool: PooledMuzzleFlash[] = [];
  private readonly sparkPool: PooledSpark[] = [];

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

    this.worldContainer.addChild(
      this.floorLayer,
      this.hazardLayer,
      this.decalLayer,
      this.obstacleLayer,
      this.afterimageLayer,
      this.entityLayer,
      this.bulletLayer,
      this.fxLayer,
      this.uiWorldLayer,
    );
    app.stage.addChild(this.worldContainer);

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
    this.clearLayerChildren(this.decalLayer);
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

    for (const bullet of this.bulletPool) {
      bullet.inUse = false;
      bullet.container.visible = false;
    }

    for (const afterimage of this.afterimagePool) {
      afterimage.active = false;
      afterimage.graphic.visible = false;
    }

    for (const flash of this.muzzleFlashPool) {
      flash.active = false;
      flash.graphic.visible = false;
    }

    for (const spark of this.sparkPool) {
      spark.active = false;
      spark.graphic.visible = false;
    }

    this.reticle.visible = false;
  }

  public renderFrame(state: RenderFrameState, dt: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));

    if (!state.activeMatch) {
      this.updatePreviewCamera(safeDt);
      this.reticle.visible = false;
      this.stepFx(safeDt);
      return;
    }

    let localPlayer: RenderPlayerState | null = null;
    for (const p of state.players) {
      if (p.id === state.localPlayerId || p.isLocal) {
        localPlayer = p;
        break;
      }
    }

    if (localPlayer) {
      this.updateFollowCamera(localPlayer, state.mouseWorld, safeDt);
    } else {
      this.applyCameraTransform();
    }

    this.syncPlayers(state.players, safeDt);
    this.syncBullets(state.bullets);
    this.stepFx(safeDt);

    if (state.showReticle && state.mouseWorld) {
      this.reticle.visible = true;
      this.reticle.position.set(state.mouseWorld.x, state.mouseWorld.y);
    } else {
      this.reticle.visible = false;
    }
  }

  public spawnMuzzleFlash(x: number, y: number, angle: number, color: number): void {
    const flash = this.acquireMuzzleFlash();
    if (!flash) {
      return;
    }
    flash.active = true;
    flash.ageSec = 0;
    flash.lifetimeSec = 0.065;
    flash.graphic.visible = true;
    flash.graphic.position.set(x, y);
    flash.graphic.rotation = angle;
    flash.graphic.tint = color;
    flash.graphic.alpha = 0.95;
    flash.graphic.scale.set(1.0);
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
    player: RenderPlayerState,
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
      const dx = mouseWorld.x - player.x;
      const dy = mouseWorld.y - player.y;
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

    let targetX = player.x + offsetX;
    let targetY = player.y + offsetY;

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
      viewW * 0.5 - this.camX * this.zoom,
      viewH * 0.5 - this.camY * this.zoom,
    );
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

      rig.container.visible = true;
      rig.container.position.set(player.x, player.y);
      rig.hullGroup.rotation = player.aimAngle;

      const weaponColor = STARTER_WEAPONS[player.weaponId].base.color;
      const bodyColor = player.isEnemy ? COLORS.enemyPvpCrimson : weaponColor;

      if (
        rig.lastWeaponId !== player.weaponId ||
        rig.lastBodyColor !== bodyColor ||
        rig.lastIsLocal !== player.isLocal
      ) {
        this.redrawPlayerRigGeometry(rig, player.weaponId, bodyColor, player.isLocal);
        rig.lastWeaponId = player.weaponId;
        rig.lastBodyColor = bodyColor;
        rig.lastIsLocal = player.isLocal;
      }

      if (rig.lastNickname !== player.nickname) {
        rig.nameText.text = player.nickname;
        rig.lastNickname = player.nickname;
      }

      rig.dashAura.visible = player.dashing;
      rig.hitboxDot.visible = player.isLocal && player.lifeState === 'alive';

      if (player.lifeState === 'spectating') {
        rig.container.alpha = 0.22;
      } else if (player.lifeState === 'downed') {
        rig.container.alpha = 0.52;
      } else {
        rig.container.alpha = player.dashing ? 0.92 : 1.0;
      }

      const showHud = !player.isLocal && player.lifeState !== 'spectating';
      rig.hudGroup.visible = showHud;
      if (showHud) {
        const hpRatio = player.maxHp > 0 ? clamp(player.hp / player.maxHp, 0, 1) : 0;
        const shieldRatio = player.maxHp > 0 ? clamp(player.shield / player.maxHp, 0, 1) : 0;
        rig.hpBarFill.scale.x = hpRatio;
        rig.hpBarFill.tint = player.isEnemy ? COLORS.enemyPvpCrimson : 0x22c55e;
        rig.shieldBarFill.visible = shieldRatio > 0;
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

      const color = bullet.isEnemyPvp ? COLORS.enemyPvpCrimson : bullet.color;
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
        pooled.roundBody.visible = false;
        pooled.roundCore.visible = false;
        pooled.railHalo.visible = true;
        pooled.railBody.visible = true;
        pooled.railCore.visible = true;

        const scale = Math.max(0.7, bullet.radius / 6);
        pooled.railHalo.scale.set(scale);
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

        const scale = Math.max(0.35, bullet.radius / BULLET_BASE_RADIUS);
        pooled.roundHalo.scale.set(scale);
        pooled.roundBody.scale.set(scale);
        pooled.roundCore.scale.set(scale);
        pooled.roundHalo.tint = color;
        pooled.roundBody.tint = color;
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
        flash.graphic.visible = false;
        continue;
      }
      const t = 1 - flash.ageSec / flash.lifetimeSec;
      flash.graphic.alpha = t;
      flash.graphic.scale.set(0.65 + 0.55 * t);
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
    for (let i = 0; i < 64; i++) {
      this.bulletPool.push(this.createPooledBullet());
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
      const g = new Graphics();
      g.ellipse(8, 0, 12, 6).fill({ color: 0xffffff, alpha: 0.75 });
      g.ellipse(5, 0, 7, 3).fill({ color: 0xffffff, alpha: 1 });
      g.blendMode = 'add';
      g.visible = false;
      this.fxLayer.addChild(g);
      this.muzzleFlashPool.push({
        graphic: g,
        active: false,
        ageSec: 0,
        lifetimeSec: 0.065,
      });
    }

    for (let i = 0; i < 120; i++) {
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
  }

  private createPooledBullet(): PooledBullet {
    const container = new Container();
    container.visible = false;

    const roundHalo = new Graphics();
    roundHalo.circle(0, 0, BULLET_BASE_RADIUS * 2.1).fill({ color: 0xffffff, alpha: 0.28 });
    roundHalo.blendMode = 'add';

    const roundBody = new Graphics();
    roundBody.circle(0, 0, BULLET_BASE_RADIUS * 1.12).fill({ color: 0xffffff, alpha: 0.95 });

    const roundCore = new Graphics();
    roundCore.circle(0, 0, BULLET_BASE_RADIUS * 0.56).fill({ color: 0xffffff, alpha: 1 });

    const railHalo = new Graphics();
    railHalo
      .roundRect(
        -RAIL_BASE_HALF_LENGTH * 1.35,
        -RAIL_BASE_HALF_WIDTH * 1.9,
        RAIL_BASE_HALF_LENGTH * 2.7,
        RAIL_BASE_HALF_WIDTH * 3.8,
        RAIL_BASE_HALF_WIDTH * 1.8,
      )
      .fill({ color: 0xffffff, alpha: 0.34 });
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

    container.addChild(roundHalo, roundBody, roundCore, railHalo, railBody, railCore);
    this.bulletLayer.addChild(container);

    return {
      container,
      roundHalo,
      roundBody,
      roundCore,
      railHalo,
      railBody,
      railCore,
      inUse: false,
    };
  }

  private acquirePlayerRig(): PooledPlayerRig {
    const reused = this.freePlayerRigs.pop();
    if (reused) {
      return reused;
    }

    const container = new Container();
    const hullGroup = new Container();
    const dashAura = new Graphics();
    dashAura
      .circle(0, 0, PLAYER_VISUAL_RADIUS + 7)
      .fill({ color: 0x38bdf8, alpha: 0.16 })
      .stroke({ color: 0x7dd3fc, width: 2.5, alpha: 0.85 });
    dashAura.blendMode = 'add';
    dashAura.visible = false;

    const bodyGraphic = new Graphics();
    const weaponGraphic = new Graphics();

    const hitboxDot = new Graphics();
    hitboxDot
      .circle(0, 0, PLAYER_HITBOX_RADIUS)
      .stroke({ color: 0xffffff, width: 1.25, alpha: 0.28 })
      .circle(0, 0, 2.6)
      .fill({ color: 0xffffff, alpha: 0.92 });
    hitboxDot.visible = false;

    hullGroup.addChild(dashAura, bodyGraphic, weaponGraphic);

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
    container.addChild(hullGroup, hitboxDot, hudGroup);
    this.entityLayer.addChild(container);

    return {
      container,
      hullGroup,
      dashAura,
      bodyGraphic,
      weaponGraphic,
      hitboxDot,
      hudGroup,
      nameText,
      hpBarBg,
      hpBarFill,
      shieldBarFill,
      lastWeaponId: null,
      lastBodyColor: -1,
      lastIsLocal: false,
      lastNickname: '',
    };
  }

  private redrawPlayerRigGeometry(
    rig: PooledPlayerRig,
    weaponId: WeaponId,
    bodyColor: number,
    isLocal: boolean,
  ): void {
    rig.bodyGraphic.clear();
    rig.bodyGraphic
      .circle(2, 3, PLAYER_VISUAL_RADIUS)
      .fill({ color: 0x04060a, alpha: 0.45 })
      .circle(0, 0, PLAYER_VISUAL_RADIUS)
      .fill({ color: 0x162032 })
      .stroke({ color: bodyColor, width: isLocal ? 2.8 : 2.2, alpha: 0.95 })
      .arc(0, 0, PLAYER_VISUAL_RADIUS - 5, -0.65, 0.65)
      .stroke({ color: 0xe2e8f0, width: 3, alpha: 0.9 });

    rig.dashAura.tint = bodyColor;

    const barrelColor = STARTER_WEAPONS[weaponId].base.color;
    rig.weaponGraphic.clear();
    if (weaponId === 'breacher_shotgun') {
      rig.weaponGraphic
        .roundRect(8, -5, 16, 10, 2)
        .fill({ color: 0x1e293b })
        .stroke({ color: barrelColor, width: 1.5 })
        .rect(20, -3.5, 6, 7)
        .fill({ color: barrelColor });
    } else if (weaponId === 'rail_lance') {
      rig.weaponGraphic
        .roundRect(6, -3.5, 24, 7, 2)
        .fill({ color: 0x0f172a })
        .stroke({ color: barrelColor, width: 1.6 })
        .rect(14, -1.5, 18, 3)
        .fill({ color: barrelColor });
    } else if (weaponId === 'cryo_plasma') {
      rig.weaponGraphic
        .roundRect(7, -5.5, 17, 11, 4)
        .fill({ color: 0x0f172a })
        .stroke({ color: barrelColor, width: 1.6 })
        .circle(23, 0, 3.5)
        .fill({ color: barrelColor });
    } else {
      rig.weaponGraphic
        .roundRect(8, -3.5, 20, 7, 2)
        .fill({ color: 0x1e293b })
        .stroke({ color: barrelColor, width: 1.5 })
        .rect(22, -2, 7, 4)
        .fill({ color: barrelColor });
    }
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
