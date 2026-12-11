import {
  COLORS,
  SPATIAL_CELL_SIZE,
  type BossArchetype,
  type MapHazard,
  type MapObstacle,
  type PlayerLifeState,
  type SnapshotSupplyDrop,
  type StormState,
  type ZombieArchetype,
} from '@openoutburst/shared';

export interface MinimapPlayer {
  id: string;
  x: number;
  y: number;
  aimAngle: number;
  lifeState: PlayerLifeState;
  isEnemy?: boolean;
}

export interface MinimapZombie {
  x: number;
  y: number;
  archetype: ZombieArchetype | BossArchetype;
  isBoss: boolean;
  isMiniBoss: boolean;
}

export interface MinimapMapData {
  worldSize: number;
  obstacles: readonly MapObstacle[];
  hazards: readonly MapHazard[];
}

export interface MinimapRenderState {
  players: readonly MinimapPlayer[];
  zombies: readonly MinimapZombie[];
  localPlayerId: string;
  supplyDrops?: readonly SnapshotSupplyDrop[];
  storm?: StormState;
}

const MINIMAP_CSS_SIZE = 172;

function toCssHex(color: number, alpha = 1): string {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staticCanvas: HTMLCanvasElement;
  private readonly staticCtx: CanvasRenderingContext2D;

  private worldSize = 3000;
  private dpr = 1;

  constructor(host: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hud-minimap-canvas';
    this.canvas.style.width = `${MINIMAP_CSS_SIZE}px`;
    this.canvas.style.height = `${MINIMAP_CSS_SIZE}px`;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D context for Minimap canvas');
    }
    this.ctx = ctx;

    this.staticCanvas = document.createElement('canvas');
    const staticCtx = this.staticCanvas.getContext('2d');
    if (!staticCtx) {
      throw new Error('Failed to acquire 2D context for Minimap offscreen canvas');
    }
    this.staticCtx = staticCtx;

    this.syncCanvasResolution();
    this.paintEmptyFloor();
    host.appendChild(this.canvas);
  }

  public loadMap(map: MinimapMapData): void {
    this.worldSize = Math.max(1, map.worldSize);
    this.syncCanvasResolution();

    const sctx = this.staticCtx;
    const size = MINIMAP_CSS_SIZE;
    const scale = size / this.worldSize;

    sctx.save();
    sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Arena floor
    sctx.fillStyle = toCssHex(COLORS.arenaFloor);
    sctx.fillRect(0, 0, size, size);

    // Subtle tactical grid aligned with major world grid
    const majorStepWorld = SPATIAL_CELL_SIZE * 4;
    sctx.strokeStyle = toCssHex(COLORS.arenaGrid, 0.72);
    sctx.lineWidth = 1;
    sctx.beginPath();
    for (let pos = majorStepWorld; pos < this.worldSize; pos += majorStepWorld) {
      const p = pos * scale;
      sctx.moveTo(p, 0);
      sctx.lineTo(p, size);
      sctx.moveTo(0, p);
      sctx.lineTo(size, p);
    }
    sctx.stroke();

    // Hazards (bio sludge & toxic puddles)
    for (const hazard of map.hazards) {
      const hx = hazard.x * scale;
      const hy = hazard.y * scale;
      const hr = Math.max(1.5, hazard.r * scale);
      sctx.beginPath();
      sctx.arc(hx, hy, hr, 0, Math.PI * 2);
      if (hazard.kind === 'bio_sludge') {
        sctx.fillStyle = toCssHex(COLORS.hazardSludge, 0.48);
        sctx.fill();
      } else {
        sctx.fillStyle = toCssHex(COLORS.hazardToxic, 0.28);
        sctx.fill();
        sctx.strokeStyle = toCssHex(COLORS.hazardToxic, 0.65);
        sctx.lineWidth = 0.75;
        sctx.stroke();
      }
    }

    // Solid obstacles
    sctx.fillStyle = toCssHex(COLORS.obstacleFill);
    sctx.strokeStyle = toCssHex(COLORS.obstacleEdge, 0.9);
    sctx.lineWidth = 1;

    for (const obs of map.obstacles) {
      if (obs.shape === 'circle') {
        sctx.beginPath();
        sctx.arc(obs.x * scale, obs.y * scale, Math.max(1.5, obs.r * scale), 0, Math.PI * 2);
        sctx.fill();
        sctx.stroke();
      } else {
        const ox = obs.x * scale;
        const oy = obs.y * scale;
        const ow = Math.max(1.5, obs.w * scale);
        const oh = Math.max(1.5, obs.h * scale);
        sctx.fillRect(ox, oy, ow, oh);
        sctx.strokeRect(ox, oy, ow, oh);
      }
    }

    sctx.restore();
  }

  public render(state: MinimapRenderState): void {
    const ctx = this.ctx;
    const size = MINIMAP_CSS_SIZE;
    const scale = size / this.worldSize;
    const nowSec = performance.now() * 0.001;

    // 1:1 backing-store blit of static arena map
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticCanvas, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Subtle tactical radar frame & corner brackets
    ctx.strokeStyle = toCssHex(COLORS.obstacleEdge, 0.85);
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, size - 1, size - 1);

    const tick = 9;
    ctx.strokeStyle = toCssHex(COLORS.playerCyan, 0.65);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(1, tick);
    ctx.lineTo(1, 1);
    ctx.lineTo(tick, 1);
    ctx.moveTo(size - tick, 1);
    ctx.lineTo(size - 1, 1);
    ctx.lineTo(size - 1, tick);
    ctx.moveTo(1, size - tick);
    ctx.lineTo(1, size - 1);
    ctx.lineTo(tick, size - 1);
    ctx.moveTo(size - tick, size - 1);
    ctx.lineTo(size - 1, size - 1);
    ctx.lineTo(size - 1, size - tick);
    ctx.stroke();

    // Pass 0.5: Shrinking Toxic Storm Ring & Next Safe Zone
    if (state.storm) {
      const scx = state.storm.currentX * scale;
      const scy = state.storm.currentY * scale;
      const scr = Math.max(0, state.storm.currentRadius * scale);

      // Translucent toxic fog outside current safe zone using even-odd fill rule
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, size, size);
      if (scr > 0.5) {
        ctx.moveTo(scx + scr, scy);
        ctx.arc(scx, scy, scr, 0, Math.PI * 2);
      }
      ctx.fillStyle = 'rgba(11, 46, 22, 0.45)';
      ctx.fill('evenodd');
      ctx.restore();

      // Solid glowing #4ade80 current storm boundary
      if (scr > 0.5) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(scx, scy, scr, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.36)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      // Dashed white next safe circle
      if (state.storm.nextRadius > 0) {
        const snx = state.storm.nextX * scale;
        const sny = state.storm.nextY * scale;
        const snr = Math.max(0.5, state.storm.nextRadius * scale);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(snx, sny, snr, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.82)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pass 1: Regular zombies (2px dots)
    for (const z of state.zombies) {
      if (z.isBoss || z.isMiniBoss) {
        continue;
      }
      const zx = z.x * scale;
      const zy = z.y * scale;
      const isViolet = z.archetype === 'mortar_husk' || z.archetype === 'necro_lich';
      ctx.fillStyle = isViolet
        ? toCssHex(COLORS.zombieNecroViolet, 0.78)
        : toCssHex(COLORS.zombieAcidLime, 0.72);
      ctx.beginPath();
      ctx.arc(zx, zy, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pass 2: Mini-Bosses (5px amber/gold diamond markers)
    for (const z of state.zombies) {
      if (!z.isMiniBoss || z.isBoss) {
        continue;
      }
      const zx = z.x * scale;
      const zy = z.y * scale;
      const r = 5;
      ctx.beginPath();
      ctx.moveTo(zx, zy - r);
      ctx.lineTo(zx + r, zy);
      ctx.lineTo(zx, zy + r);
      ctx.lineTo(zx - r, zy);
      ctx.closePath();
      ctx.fillStyle = toCssHex(COLORS.playerAmber, 0.96);
      ctx.fill();
      ctx.strokeStyle = '#0d1117';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Pass 3: Bosses (pulsing crimson/magenta outer halo ring + bold 7px star/diamond marker)
    for (const z of state.zombies) {
      if (!z.isBoss) {
        continue;
      }
      const zx = z.x * scale;
      const zy = z.y * scale;
      const pulse = 0.5 + 0.5 * Math.sin(nowSec * 6.5);
      const haloR = 10 + pulse * 4;

      ctx.beginPath();
      ctx.arc(zx, zy, haloR, 0, Math.PI * 2);
      ctx.fillStyle = toCssHex(COLORS.enemyPvpCrimson, 0.16 + 0.12 * pulse);
      ctx.fill();
      ctx.strokeStyle =
        pulse > 0.5
          ? toCssHex(COLORS.enemyPvpCrimson, 0.85)
          : toCssHex(COLORS.zombieNecroViolet, 0.85);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Bold 4-point star/diamond marker (7px)
      const outerR = 7;
      const innerR = 3.2;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * i) / 4 - Math.PI * 0.5;
        const rad = i % 2 === 0 ? outerR : innerR;
        const px = zx + Math.cos(ang) * rad;
        const py = zy + Math.sin(ang) * rad;
        if (i === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.closePath();
      ctx.fillStyle = toCssHex(COLORS.enemyPvpCrimson);
      ctx.fill();
      ctx.strokeStyle = '#f5d0fe';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Pass 3.5: Contested Supply Drops (pulsing amber/gold beacon rings + square crate icons)
    if (state.supplyDrops) {
      for (const drop of state.supplyDrops) {
        if (drop.state === 'claimed') {
          continue;
        }
        const sx = drop.x * scale;
        const sy = drop.y * scale;
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 6.0 + drop.id);
        const ringR = (drop.state === 'incoming' ? 6.5 : 5.5) + pulse * 3.5;

        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
        ctx.fillStyle = drop.contested
          ? toCssHex(COLORS.enemyPvpCrimson, 0.16 + 0.1 * pulse)
          : toCssHex(COLORS.playerAmber, 0.14 + 0.1 * pulse);
        ctx.fill();
        ctx.strokeStyle = drop.contested
          ? toCssHex(COLORS.enemyPvpCrimson, 0.9)
          : toCssHex(COLORS.playerAmber, 0.72 + 0.28 * pulse);
        ctx.lineWidth = 1.4;
        ctx.stroke();

        const half = drop.state === 'landed' ? 3.2 : 2.5;
        ctx.fillStyle =
          drop.state === 'landed'
            ? toCssHex(COLORS.playerAmber)
            : toCssHex(COLORS.playerAmber, 0.72);
        ctx.fillRect(sx - half, sy - half, half * 2, half * 2);
        ctx.strokeStyle = '#0d1117';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - half, sy - half, half * 2, half * 2);

        if (drop.state === 'landed' && drop.capturingPlayerId) {
          ctx.fillStyle = drop.contested
            ? toCssHex(COLORS.enemyPvpCrimson)
            : toCssHex(COLORS.playerCyan);
          ctx.fillRect(sx - 1.2, sy - 1.2, 2.4, 2.4);
        }
      }
    }

    // Pass 4: Teammates (3.5px electric blue dots; pulsing red distress ring when downed)
    let localPlayer: MinimapPlayer | null = null;
    for (const p of state.players) {
      if (p.id === state.localPlayerId) {
        localPlayer = p;
        continue;
      }
      if (p.isEnemy || p.lifeState === 'spectating') {
        continue;
      }
      const px = p.x * scale;
      const py = p.y * scale;

      if (p.lifeState === 'downed') {
        const distressPulse = 0.5 + 0.5 * Math.sin(nowSec * 8);
        ctx.beginPath();
        ctx.arc(px, py, 6.5 + distressPulse * 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = toCssHex(COLORS.telegraphRed, 0.65 + 0.35 * distressPulse);
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fillStyle =
        p.lifeState === 'downed'
          ? toCssHex(COLORS.telegraphRed)
          : toCssHex(COLORS.playerElectric);
      ctx.fill();
      ctx.strokeStyle = '#0d1117';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Pass 4.5: Enemy BR players (crimson #ff2a6d dots when visible in snapshot)
    for (const p of state.players) {
      if (p.id === state.localPlayerId || !p.isEnemy || p.lifeState === 'spectating') {
        continue;
      }
      const ex = p.x * scale;
      const ey = p.y * scale;

      ctx.beginPath();
      ctx.arc(ex, ey, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ff2a6d';
      ctx.fill();
      ctx.strokeStyle = '#0d1117';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Pass 5: Local player (4.5px bright cyan dot + aim tick)
    if (localPlayer && localPlayer.lifeState !== 'spectating') {
      const lx = localPlayer.x * scale;
      const ly = localPlayer.y * scale;

      if (localPlayer.lifeState === 'downed') {
        const distressPulse = 0.5 + 0.5 * Math.sin(nowSec * 8);
        ctx.beginPath();
        ctx.arc(lx, ly, 7 + distressPulse * 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = toCssHex(COLORS.telegraphRed, 0.7 + 0.3 * distressPulse);
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      // Aim direction tick
      const tickLen = 9.5;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(
        lx + Math.cos(localPlayer.aimAngle) * tickLen,
        ly + Math.sin(localPlayer.aimAngle) * tickLen,
      );
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Local player cyan marker
      ctx.beginPath();
      ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = toCssHex(COLORS.playerCyan);
      ctx.fill();
      ctx.strokeStyle = '#0d1117';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(lx, ly, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    ctx.restore();
  }

  private syncCanvasResolution(): void {
    const nextDpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const backing = Math.round(MINIMAP_CSS_SIZE * nextDpr);
    if (this.dpr !== nextDpr || this.canvas.width !== backing || this.staticCanvas.width !== backing) {
      this.dpr = nextDpr;
      this.canvas.width = backing;
      this.canvas.height = backing;
      this.staticCanvas.width = backing;
      this.staticCanvas.height = backing;
    }
  }

  private paintEmptyFloor(): void {
    const sctx = this.staticCtx;
    sctx.save();
    sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    sctx.fillStyle = toCssHex(COLORS.arenaFloor);
    sctx.fillRect(0, 0, MINIMAP_CSS_SIZE, MINIMAP_CSS_SIZE);
    sctx.restore();
  }
}
