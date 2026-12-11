import { Texture } from 'pixi.js';
import {
  BOSS_DEFS,
  COLORS,
  ZOMBIE_DEFS,
  type BossArchetype,
  type EvolvedWeaponId,
  type WeaponId,
  type ZombieArchetype,
} from '@openoutburst/shared';

export type SurvivorTextureKey = 'local' | 'ally' | 'enemy' | 'downed';

export interface SpriteAtlas {
  survivors: Record<SurvivorTextureKey, Texture>;
  weapons: Record<WeaponId | EvolvedWeaponId, Texture>;
  zombies: Record<ZombieArchetype, Texture>;
  bosses: Record<BossArchetype, { phase1: Texture; phase2: Texture }>;
  decals: {
    ichor: Texture[];
    scorch: Texture;
    blood: Texture;
  };
  glowHalo: Texture;
  destroy: () => void;
}

const DPI = 2;
const ZOMBIE_TEX_SIZE = 96;
export const ZOMBIE_ATLAS_BASE_RADIUS = 32;
const BOSS_TEX_SIZE = 160;
export const BOSS_ATLAS_BASE_RADIUS = 52;
const SURVIVOR_TEX_SIZE = 56;
const WEAPON_TEX_W = 54;
const WEAPON_TEX_H = 26;
const DECAL_TEX_SIZE = 72;
const GLOW_HALO_SIZE = 64;

function hex(color: number, alpha = 1): string {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  if (alpha >= 0.999) {
    return `rgb(${r}, ${g}, ${b})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function makeCanvas(
  logicalW: number,
  logicalH: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(logicalW * DPI);
  canvas.height = Math.ceil(logicalH * DPI);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for SpriteAtlas');
  }
  ctx.scale(DPI, DPI);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  return { canvas, ctx };
}

function bakeCanvas(
  logicalW: number,
  logicalH: number,
  registry: Texture[],
  draw: (ctx: CanvasRenderingContext2D) => void,
): Texture {
  const { canvas, ctx } = makeCanvas(logicalW, logicalH);
  draw(ctx);
  const texture = Texture.from({ resource: canvas, resolution: DPI }, true);
  registry.push(texture);
  return texture;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function polyPath(ctx: CanvasRenderingContext2D, pts: readonly number[]): void {
  if (pts.length < 4) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(pts[0] ?? 0, pts[1] ?? 0);
  for (let i = 2; i < pts.length; i += 2) {
    ctx.lineTo(pts[i] ?? 0, pts[i + 1] ?? 0);
  }
  ctx.closePath();
}

function drawSurvivorTexture(
  ctx: CanvasRenderingContext2D,
  variant: SurvivorTextureKey,
): void {
  const c = SURVIVOR_TEX_SIZE * 0.5;
  ctx.save();
  ctx.translate(c, c);

  const trimColor =
    variant === 'local'
      ? COLORS.playerCyan
      : variant === 'ally'
        ? COLORS.playerElectric
        : variant === 'enemy'
          ? COLORS.enemyPvpCrimson
          : 0xfb7185;

  const hullDark = variant === 'enemy' ? 0x1e0e16 : variant === 'downed' ? 0x1f141a : 0x0f172a;
  const hullMid = variant === 'enemy' ? 0x381524 : variant === 'downed' ? 0x2d1a22 : 0x1e293b;
  const visorCore =
    variant === 'downed' ? 0xfda4af : variant === 'enemy' ? 0xffe4e6 : 0xe0f2fe;

  // Soft ambient tactical silhouette rim
  const rimGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, 22);
  rimGrad.addColorStop(0, hex(trimColor, variant === 'downed' ? 0.14 : 0.24));
  rimGrad.addColorStop(1, hex(trimColor, 0));
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fill();

  // Tactical backpack / power rig (-X)
  roundRectPath(ctx, -17.5, -9, 9, 18, 3);
  ctx.fillStyle = hex(hullDark);
  ctx.fill();
  ctx.strokeStyle = hex(0x475569, 0.9);
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Backpack power strip
  roundRectPath(ctx, -15.5, -5.5, 2.5, 11, 1.2);
  ctx.fillStyle = hex(trimColor, variant === 'downed' ? 0.55 : 0.95);
  ctx.fill();

  // Forward tactical forearms reaching toward weapon grip (+X, slight right offset)
  ctx.fillStyle = hex(hullMid);
  ctx.strokeStyle = hex(0x334155);
  ctx.lineWidth = 1.1;
  roundRectPath(ctx, 2, -10.5, 11.5, 4.8, 2.2);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 3, 5.2, 12, 5.2, 2.2);
  ctx.fill();
  ctx.stroke();

  // Armored chest & torso chassis
  const torsoGrad = ctx.createLinearGradient(-10, -13, 10, 13);
  torsoGrad.addColorStop(0, hex(hullMid));
  torsoGrad.addColorStop(1, hex(hullDark));
  roundRectPath(ctx, -11, -12.5, 20, 25, 8);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = hex(trimColor, variant === 'downed' ? 0.65 : 0.92);
  ctx.lineWidth = variant === 'local' ? 1.8 : 1.5;
  ctx.stroke();

  // Articulated shoulder pads (left & right)
  for (const sy of [-15.5, 7.5]) {
    roundRectPath(ctx, -7, sy, 13.5, 8, 3.2);
    ctx.fillStyle = hex(hullMid);
    ctx.fill();
    ctx.strokeStyle = hex(0x475569);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Neon trim bar on shoulder pad
    const barY = sy < 0 ? sy + 1.5 : sy + 4.3;
    roundRectPath(ctx, -4.5, barY, 8.5, 2.1, 1);
    ctx.fillStyle = hex(trimColor, variant === 'downed' ? 0.65 : 0.98);
    ctx.fill();
  }

  // Helmet dome
  const helmGrad = ctx.createRadialGradient(2.5, -2, 1.5, 1, 0, 11.5);
  helmGrad.addColorStop(0, hex(0x475569));
  helmGrad.addColorStop(0.55, hex(hullMid));
  helmGrad.addColorStop(1, hex(hullDark));
  ctx.beginPath();
  ctx.arc(1.2, 0, 10.2, 0, Math.PI * 2);
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.strokeStyle = hex(0x64748b, 0.92);
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Helmet crown ridge line
  ctx.beginPath();
  ctx.moveTo(-6.5, 0);
  ctx.lineTo(4, 0);
  ctx.strokeStyle = hex(0x94a3b8, 0.55);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Glowing tactical visor slit facing +X
  ctx.save();
  ctx.shadowColor = hex(trimColor, 0.95);
  ctx.shadowBlur = variant === 'downed' ? 3 : 7;
  ctx.beginPath();
  ctx.arc(2.4, 0, 8.2, -0.78, 0.78);
  ctx.strokeStyle = hex(trimColor, variant === 'downed' ? 0.65 : 0.98);
  ctx.lineWidth = 3.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(2.6, 0, 8.2, -0.58, 0.58);
  ctx.strokeStyle = hex(visorCore, variant === 'downed' ? 0.55 : 0.98);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // Downed fracture/warning spark over helmet
  if (variant === 'downed') {
    ctx.beginPath();
    ctx.moveTo(-3, -4);
    ctx.lineTo(3, 4);
    ctx.moveTo(3, -4);
    ctx.lineTo(-3, 4);
    ctx.strokeStyle = hex(0xfb7185, 0.9);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.restore();
}

function drawWeaponTexture(
  ctx: CanvasRenderingContext2D,
  id: WeaponId | EvolvedWeaponId,
): void {
  const cy = WEAPON_TEX_H * 0.5;
  ctx.save();
  ctx.translate(0, cy);

  switch (id) {
    case 'pulse_ar': {
      // Tactical bullpup carbine with cyan barrel rail
      roundRectPath(ctx, 2, -3.6, 26, 7.2, 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // Stock butt & grip
      roundRectPath(ctx, 1, -4.4, 7, 8.8, 1.8);
      ctx.fillStyle = '#0f172a';
      ctx.fill();

      // Upper shroud + cyan energy rail
      roundRectPath(ctx, 13, -3, 21, 6, 1.5);
      ctx.fillStyle = '#334155';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerCyan, 0.92);
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Extended barrel + muzzle brake
      roundRectPath(ctx, 33, -1.8, 11, 3.6, 1);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      roundRectPath(ctx, 41, -2.5, 4.5, 5, 1);
      ctx.fillStyle = hex(COLORS.playerCyan);
      ctx.fill();

      // Glowing magazine cell
      roundRectPath(ctx, 17, -1.4, 10, 2.8, 1);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      break;
    }

    case 'breacher_shotgun': {
      // Heavy pump-action tactical shotgun with amber breach accent
      roundRectPath(ctx, 2, -4.5, 25, 9, 2.2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // Heavy pump forend + twin tubes
      roundRectPath(ctx, 21, -4, 14, 8, 1.5);
      ctx.fillStyle = '#334155';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber, 0.92);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Flared choke muzzle
      polyPath(ctx, [34, -4.2, 41, -5.2, 41, 5.2, 34, 4.2]);
      ctx.fillStyle = hex(COLORS.playerAmber);
      ctx.fill();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Breech indicator
      roundRectPath(ctx, 11, -2.1, 7, 4.2, 1);
      ctx.fillStyle = hex(COLORS.playerAmber, 0.95);
      ctx.fill();
      break;
    }

    case 'rail_lance': {
      // Sleek long precision railgun with twin parallel accelerator rails
      roundRectPath(ctx, 2, -3.8, 22, 7.6, 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Twin magnetic rails extending to x=50
      roundRectPath(ctx, 19, -4.4, 30, 2.5, 1);
      ctx.fillStyle = '#1e3a8a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerElectric, 0.95);
      ctx.lineWidth = 1;
      ctx.stroke();

      roundRectPath(ctx, 19, 1.9, 30, 2.5, 1);
      ctx.fillStyle = '#1e3a8a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerElectric, 0.95);
      ctx.lineWidth = 1;
      ctx.stroke();

      // Glowing accelerator plasma beam core
      ctx.save();
      ctx.shadowColor = hex(COLORS.playerElectric, 0.95);
      ctx.shadowBlur = 5;
      roundRectPath(ctx, 15, -1.2, 33, 2.4, 1);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'cryo_plasma': {
      // Compact bulbous plasma projector with side cryo canisters
      roundRectPath(ctx, 3, -5, 22, 10, 3.5);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // Side cryo canisters
      for (const cyOffset of [-6.8, 3.4]) {
        roundRectPath(ctx, 12, cyOffset, 12, 3.4, 1.5);
        ctx.fillStyle = '#22d3ee';
        ctx.fill();
        ctx.strokeStyle = '#cffafe';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // Emitter nozzle & glowing cryo bulb
      roundRectPath(ctx, 24, -4, 11, 8, 2.5);
      ctx.fillStyle = '#164e63';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerCyan);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.save();
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(36, 0, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(36, 0, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = '#ecfeff';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'ricochet_minigun': {
      // Beefy evolved dual/triple rotary minigun with glowing amber drum & cyan barrels
      roundRectPath(ctx, 2, -6.5, 21, 13, 3);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber, 0.96);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Overdrive drum feed
      roundRectPath(ctx, 10, -8.5, 9, 17, 3);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Triple rotary barrels
      for (const by of [-4.4, -1.2, 2.0]) {
        roundRectPath(ctx, 22, by, 25, 2.4, 1);
        ctx.fillStyle = '#334155';
        ctx.fill();
        ctx.strokeStyle = hex(COLORS.playerCyan, 0.95);
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // Barrel clamp collar + glowing muzzle tips
      roundRectPath(ctx, 32, -5.6, 3.5, 11.2, 1);
      ctx.fillStyle = hex(COLORS.playerAmber);
      ctx.fill();
      ctx.save();
      ctx.shadowColor = hex(COLORS.playerCyan, 0.95);
      ctx.shadowBlur = 5;
      roundRectPath(ctx, 44, -5, 4, 10, 1);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'hellfire_dragons_breath': {
      // Heavy armored incendiary shotgun with perforated flame shroud & dragon maw
      roundRectPath(ctx, 2, -6.2, 22, 12.4, 2.8);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber, 0.96);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Magma heat-shroud
      roundRectPath(ctx, 21, -5.8, 17, 11.6, 2);
      ctx.fillStyle = '#431407';
      ctx.fill();
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Perforated glowing vents
      for (let vx = 23; vx <= 34; vx += 4) {
        roundRectPath(ctx, vx, -3.5, 2.4, 7, 0.8);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
      }

      // Flared dragon-maw muzzle
      ctx.save();
      ctx.shadowColor = '#f97316';
      ctx.shadowBlur = 6;
      polyPath(ctx, [37, -5.8, 46, -8.5, 46, 8.5, 37, 5.8]);
      ctx.fillStyle = '#f97316';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'storm_chain_railgun': {
      // Long heavy Tesla coil railgun with amber/electric-blue arc fins
      roundRectPath(ctx, 2, -5.2, 23, 10.4, 2.5);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber, 0.95);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Side Tesla induction fins
      for (const fx of [18, 26, 34]) {
        roundRectPath(ctx, fx, -7.2, 3.6, 14.4, 1);
        ctx.fillStyle = hex(COLORS.playerAmber, 0.95);
        ctx.fill();
      }

      // Heavy upper & lower accelerator rails
      roundRectPath(ctx, 18, -5.4, 32, 3, 1.2);
      ctx.fillStyle = '#1e3a8a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerElectric);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      roundRectPath(ctx, 18, 2.4, 32, 3, 1.2);
      ctx.fillStyle = '#1e3a8a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerElectric);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Blazing core arc
      ctx.save();
      ctx.shadowColor = hex(COLORS.playerElectric, 0.98);
      ctx.shadowBlur = 7;
      roundRectPath(ctx, 15, -1.6, 36, 3.2, 1.2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'bio_nova_projector': {
      // Heavy cryo-nova cannon with glowing twin canisters & front orb chamber
      roundRectPath(ctx, 2, -6.8, 23, 13.6, 4);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber, 0.96);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Twin high-pressure canisters
      for (const cyOffset of [-8.8, 4.8]) {
        roundRectPath(ctx, 11, cyOffset, 16, 4, 1.8);
        ctx.fillStyle = hex(COLORS.playerCyan);
        ctx.fill();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Protective emitter prongs
      roundRectPath(ctx, 25, -7, 15, 2.6, 1);
      roundRectPath(ctx, 25, 4.4, 15, 2.6, 1);
      ctx.fillStyle = '#334155';
      ctx.fill();
      ctx.strokeStyle = hex(COLORS.playerAmber);
      ctx.lineWidth = 1;
      ctx.stroke();

      // Glowing Nova core orb
      ctx.save();
      ctx.shadowColor = hex(COLORS.playerCyan, 0.95);
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(38, 0, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = hex(COLORS.playerCyan, 0.95);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(38, 0, 3.1, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
      break;
    }
  }

  ctx.restore();
}

function drawZombieTexture(
  ctx: CanvasRenderingContext2D,
  archetype: ZombieArchetype,
): void {
  const c = ZOMBIE_TEX_SIZE * 0.5;
  const r = ZOMBIE_ATLAS_BASE_RADIUS;
  const def = ZOMBIE_DEFS[archetype];
  const fillColor = def.color;
  const accentColor = def.accentColor;

  ctx.save();
  ctx.translate(c, c);

  // Subtle ambient rim glow
  const aura = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.25);
  aura.addColorStop(0, hex(accentColor, 0.22));
  aura.addColorStop(1, hex(accentColor, 0));
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
  ctx.fill();

  switch (archetype) {
    case 'sprinter': {
      // Lean forward-lunging cyan-streaked blade-limb silhouette
      // Swept-back razor forelimbs
      polyPath(ctx, [
        r * 0.2,
        -r * 0.5,
        r * 1.15,
        -r * 0.56,
        r * 0.55,
        -r * 0.16,
      ]);
      ctx.fillStyle = hex(0x083344);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.95);
      ctx.lineWidth = 2;
      ctx.stroke();

      polyPath(ctx, [
        r * 0.2,
        r * 0.5,
        r * 1.15,
        r * 0.56,
        r * 0.55,
        r * 0.16,
      ]);
      ctx.fill();
      ctx.stroke();

      // Main aerodynamic dart torso
      polyPath(ctx, [
        r * 1.18,
        0,
        -r * 0.65,
        -r * 0.84,
        -r * 0.28,
        0,
        -r * 0.65,
        r * 0.84,
      ]);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.98);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Glowing cyan spine streaks
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.95);
      ctx.shadowBlur = 6;
      polyPath(ctx, [
        r * 0.78,
        0,
        -r * 0.35,
        -r * 0.36,
        -r * 0.12,
        0,
        -r * 0.35,
        r * 0.36,
      ]);
      ctx.fillStyle = hex(accentColor, 0.88);
      ctx.fill();
      ctx.restore();

      // Piercing eyes
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.arc(r * 0.56, -r * 0.15, 2.4, 0, Math.PI * 2);
      ctx.arc(r * 0.56, r * 0.15, 2.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'brute': {
      // Heavy armored octagonal juggernaut with orange/amber shoulder plates & glowing vents
      const pts: number[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8 + Math.PI / 8;
        pts.push(Math.cos(a) * r, Math.sin(a) * r);
      }
      polyPath(ctx, pts);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.95);
      ctx.lineWidth = 3;
      ctx.stroke();

      // Heavy iron shoulder plates
      for (const sy of [-r * 0.94, r * 0.56]) {
        roundRectPath(ctx, -r * 0.48, sy, r * 0.82, r * 0.38, 4);
        ctx.fillStyle = '#431407';
        ctx.fill();
        ctx.strokeStyle = hex(accentColor, 0.92);
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Forward ramming faceplate (+X)
      polyPath(ctx, [
        r * 0.48,
        -r * 0.52,
        r * 0.98,
        -r * 0.28,
        r * 0.98,
        r * 0.28,
        r * 0.48,
        r * 0.52,
      ]);
      ctx.fillStyle = '#292524';
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.92);
      ctx.lineWidth = 2;
      ctx.stroke();

      // Glowing reactor core & vents
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.95);
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(-r * 0.04, 0, r * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = hex(accentColor, 0.95);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(r * 0.04, 0, r * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = '#fef08a';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'spitter': {
      // Hunched acid-sac silhouette with bright lime glowing mouth/glands
      ctx.beginPath();
      ctx.ellipse(r * 0.12, 0, r * 0.86, r * 0.74, 0, 0, Math.PI * 2);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.92);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Swollen dorsal acid sac
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.85);
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.arc(-r * 0.34, 0, r * 0.54, 0, Math.PI * 2);
      ctx.fillStyle = hex(accentColor, 0.9);
      ctx.fill();
      ctx.strokeStyle = '#1a2e05';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-r * 0.34, 0, r * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = '#d9f99d';
      ctx.fill();
      ctx.restore();

      // Glowing acid mouth (+X) & eyes
      ctx.beginPath();
      ctx.arc(r * 0.82, 0, r * 0.24, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.fillStyle = '#bef264';
      ctx.fill();

      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(r * 0.65, -r * 0.26, 2.8, 0, Math.PI * 2);
      ctx.arc(r * 0.65, r * 0.26, 2.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'bloater': {
      // Swollen pulsing yellow-green pustule orb with glowing bio-cracks
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.95);
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Bio-cracks radiating from center
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6 + 0.3;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
      }
      ctx.strokeStyle = hex(accentColor, 0.72);
      ctx.lineWidth = 2;
      ctx.stroke();

      // Raised toxic pustules
      const pustules: Array<[number, number, number]> = [
        [-r * 0.32, -r * 0.32, r * 0.32],
        [r * 0.28, r * 0.3, r * 0.28],
        [-r * 0.2, r * 0.38, r * 0.22],
        [r * 0.32, -r * 0.26, r * 0.2],
      ];
      for (const [px, py, pr] of pustules) {
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fillStyle = '#a3e635';
        ctx.fill();
        ctx.strokeStyle = '#365314';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Volatile core glow
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.95);
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = hex(accentColor, 0.95);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'mortar_husk': {
      // Bulky purple-backed dorsal artillery mortar silhouette with glowing violet tube
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6;
        pts.push(Math.cos(a) * r, Math.sin(a) * r);
      }
      polyPath(ctx, pts);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.95);
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Reinforced fore-legs
      roundRectPath(ctx, r * 0.35, -r * 0.76, r * 0.56, r * 0.28, 3);
      roundRectPath(ctx, r * 0.35, r * 0.48, r * 0.56, r * 0.28, 3);
      ctx.fillStyle = '#3b0764';
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.88);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Dorsal artillery mortar tube housing
      ctx.beginPath();
      ctx.arc(-r * 0.12, 0, r * 0.56, 0, Math.PI * 2);
      ctx.fillStyle = '#2e1065';
      ctx.fill();
      ctx.strokeStyle = hex(accentColor);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Glowing violet mortar bore
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.95);
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(-r * 0.12, 0, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = '#e9d5ff';
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'necro_lich': {
      // Floating crystalline violet diamond/robed caster with rune halo
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
      ctx.strokeStyle = hex(accentColor, 0.48);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Outer crystalline diamond body
      polyPath(ctx, [r * 1.15, 0, 0, r * 0.9, -r * 1.15, 0, 0, -r * 0.9]);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.98);
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Inner rune diamond
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.95);
      ctx.shadowBlur = 7;
      polyPath(ctx, [r * 0.56, 0, 0, r * 0.44, -r * 0.56, 0, 0, -r * 0.44]);
      ctx.fillStyle = '#f0abfc';
      ctx.fill();
      ctx.restore();

      // Piercing casting eyes (+X)
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(r * 0.44, -r * 0.14, 2.5, 0, Math.PI * 2);
      ctx.arc(r * 0.44, r * 0.14, 2.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'shambler':
    default: {
      // Jagged toxic-green hunched silhouette with clawed reach, glowing bio-veins & eyes
      // Forward reaching zombie arms (+X)
      roundRectPath(ctx, r * 0.15, -r * 0.78, r * 0.88, r * 0.26, 3);
      roundRectPath(ctx, r * 0.15, r * 0.52, r * 0.88, r * 0.26, 3);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.9);
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Jagged bio-organic torso
      const pts: number[] = [];
      const spikes = 12;
      for (let i = 0; i < spikes; i++) {
        const a = (Math.PI * 2 * i) / spikes;
        const rad = r * (i % 2 === 0 ? 1.02 : 0.8);
        pts.push(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      polyPath(ctx, pts);
      ctx.fillStyle = hex(fillColor);
      ctx.fill();
      ctx.strokeStyle = hex(accentColor, 0.95);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Glowing bio-veins & nodules
      ctx.save();
      ctx.shadowColor = hex(accentColor, 0.9);
      ctx.shadowBlur = 5;
      ctx.fillStyle = hex(accentColor, 0.92);
      for (const [nx, ny, nr] of [
        [-r * 0.25, -r * 0.28, r * 0.2],
        [-r * 0.22, r * 0.3, r * 0.17],
        [r * 0.12, -r * 0.04, r * 0.16],
      ] as const) {
        ctx.beginPath();
        ctx.arc(nx, ny, nr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Eyes
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(r * 0.56, -r * 0.22, 2.7, 0, Math.PI * 2);
      ctx.arc(r * 0.56, r * 0.22, 2.7, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}

function drawBossTexture(
  ctx: CanvasRenderingContext2D,
  archetype: BossArchetype,
  phase: 1 | 2,
): void {
  const c = BOSS_TEX_SIZE * 0.5;
  const r = BOSS_ATLAS_BASE_RADIUS;
  const def = BOSS_DEFS[archetype];
  const isPhase2 = phase === 2;
  const energyColor = isPhase2 ? COLORS.enemyPvpCrimson : def.accentColor;

  ctx.save();
  ctx.translate(c, c);

  // Subtle boss rim glow
  const glow = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r * 1.32);
  glow.addColorStop(0, hex(energyColor, isPhase2 ? 0.35 : 0.22));
  glow.addColorStop(1, hex(energyColor, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.32, 0, Math.PI * 2);
  ctx.fill();

  if (archetype === 'siege_behemoth') {
    // Heavy dark-iron octagonal chassis
    const outerPts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + Math.PI / 8;
      outerPts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    polyPath(ctx, outerPts);
    ctx.fillStyle = isPhase2 ? '#29151d' : '#1f2937';
    ctx.fill();
    ctx.strokeStyle = isPhase2 ? hex(COLORS.enemyPvpCrimson, 0.98) : '#64748b';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Inner armored plating
    const innerPts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + Math.PI / 8;
      innerPts.push(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72);
    }
    polyPath(ctx, innerPts);
    ctx.fillStyle = '#111827';
    ctx.fill();
    ctx.strokeStyle = hex(energyColor, 0.9);
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Twin flank molten vents
    for (const vy of [-r * 0.74, r * 0.46]) {
      roundRectPath(ctx, -r * 0.56, vy, r * 0.58, r * 0.28, 4);
      ctx.fillStyle = '#431407';
      ctx.fill();
      ctx.strokeStyle = hex(energyColor, 0.96);
      ctx.lineWidth = 2;
      ctx.stroke();

      roundRectPath(ctx, -r * 0.46, vy + r * 0.08, r * 0.4, r * 0.12, 2);
      ctx.fillStyle = isPhase2 ? '#fda4af' : '#fef08a';
      ctx.fill();
    }

    // Front battering shields (+X)
    for (const sign of [-1, 1]) {
      polyPath(ctx, [
        r * 0.52,
        sign * r * 0.76,
        r * 1.08,
        sign * r * 0.46,
        r * 1.1,
        sign * r * 0.08,
        r * 0.56,
        sign * r * 0.16,
      ]);
      ctx.fillStyle = '#334155';
      ctx.fill();
      ctx.strokeStyle = hex(energyColor, 0.98);
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }

    // Phase 2 overcharged magma cracks
    if (isPhase2) {
      ctx.save();
      ctx.shadowColor = hex(COLORS.enemyPvpCrimson, 0.95);
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(-r * 0.7, -r * 0.25);
      ctx.lineTo(-r * 0.2, -r * 0.1);
      ctx.lineTo(r * 0.35, -r * 0.45);
      ctx.moveTo(-r * 0.65, r * 0.32);
      ctx.lineTo(-r * 0.15, r * 0.12);
      ctx.lineTo(r * 0.4, r * 0.42);
      ctx.strokeStyle = '#ff2a6d';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();
    }

    // Reactor core
    ctx.save();
    ctx.shadowColor = hex(energyColor, 0.98);
    ctx.shadowBlur = isPhase2 ? 12 : 8;
    ctx.beginPath();
    ctx.arc(-r * 0.04, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = hex(energyColor, 0.96);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-r * 0.04, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = isPhase2 ? '#ffffff' : '#fef08a';
    ctx.fill();
    ctx.restore();
  } else if (archetype === 'plague_archon') {
    // 8-point arcane star hull
    const starPts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const rad = i % 2 === 0 ? r * 1.15 : r * 0.62;
      starPts.push(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    polyPath(ctx, starPts);
    ctx.fillStyle = isPhase2 ? '#4a044e' : hex(def.color);
    ctx.fill();
    ctx.strokeStyle = hex(energyColor, 0.98);
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Inner rotated diamond mantle
    polyPath(ctx, [r * 0.68, 0, 0, r * 0.56, -r * 0.68, 0, 0, -r * 0.56]);
    ctx.fillStyle = '#2e1065';
    ctx.fill();
    ctx.strokeStyle = isPhase2 ? '#ff2a6d' : '#e879f9';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Phase 2 void-crimson cracks
    if (isPhase2) {
      ctx.save();
      ctx.shadowColor = '#ff2a6d';
      ctx.shadowBlur = 9;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI * 2 * i) / 4 + Math.PI * 0.25;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
      }
      ctx.strokeStyle = '#ff2a6d';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    // Core jewel
    ctx.save();
    ctx.shadowColor = hex(isPhase2 ? COLORS.enemyPvpCrimson : 0xe879f9, 0.98);
    ctx.shadowBlur = isPhase2 ? 12 : 9;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = isPhase2 ? '#ff2a6d' : '#e879f9';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = '#f5d0fe';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.07, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  } else {
    // broodmother: chitinous swarm matriarch with forward mandibles & 6 spore bulbs
    for (const sign of [-1, 1]) {
      polyPath(ctx, [
        r * 0.68,
        sign * r * 0.35,
        r * 1.18,
        sign * r * 0.16,
        r * 0.82,
        sign * r * 0.08,
      ]);
      ctx.fillStyle = '#052e16';
      ctx.fill();
      ctx.strokeStyle = hex(energyColor, 0.95);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    const pts: number[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (Math.PI * 2 * i) / 12;
      const rad = i % 2 === 0 ? r * 1.04 : r * 0.86;
      pts.push(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    polyPath(ctx, pts);
    ctx.fillStyle = isPhase2 ? '#2b1320' : hex(def.color);
    ctx.fill();
    ctx.strokeStyle = hex(energyColor, 0.98);
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Inner carapace
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.64, 0, Math.PI * 2);
    ctx.fillStyle = isPhase2 ? '#3f1224' : '#14532d';
    ctx.fill();
    ctx.strokeStyle = hex(isPhase2 ? COLORS.enemyPvpCrimson : 0x22c55e, 0.72);
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // 6 spore bulbs
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      const bx = Math.cos(a) * r * 0.76;
      const by = Math.sin(a) * r * 0.76;
      ctx.beginPath();
      ctx.arc(bx, by, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = hex(energyColor, 0.95);
      ctx.fill();
      ctx.strokeStyle = '#052e16';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(bx, by, r * 0.09, 0, Math.PI * 2);
      ctx.fillStyle = isPhase2 ? '#fda4af' : '#d9f99d';
      ctx.fill();
    }

    // Phase 2 energy fissures
    if (isPhase2) {
      ctx.save();
      ctx.shadowColor = '#ff2a6d';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6 + 0.25;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68);
      }
      ctx.strokeStyle = '#ff2a6d';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();
    }

    // Acid / rage core
    ctx.save();
    ctx.shadowColor = hex(energyColor, 0.98);
    ctx.shadowBlur = isPhase2 ? 12 : 9;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = isPhase2 ? '#ff2a6d' : '#22c55e';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = isPhase2 ? '#fda4af' : '#d9f99d';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

function drawIchorDecal(
  ctx: CanvasRenderingContext2D,
  variant: 0 | 1 | 2,
): void {
  const c = DECAL_TEX_SIZE * 0.5;
  ctx.save();
  ctx.translate(c, c);

  const isViolet = variant === 2;
  const mainColor = isViolet ? 0xc084fc : variant === 1 ? 0x22c55e : 0x4ade80;
  const coreColor = isViolet ? 0xf5d0fe : 0xd9f99d;

  const blobs: ReadonlyArray<[number, number, number]> =
    variant === 0
      ? [
          [0, 0, 14],
          [-11, -7, 8],
          [12, 6, 9],
          [-6, 13, 6.5],
          [16, -9, 5],
          [-18, 4, 4.2],
          [4, -17, 4.5],
        ]
      : variant === 1
        ? [
            [-2, 1, 13],
            [11, -6, 9.5],
            [-13, -10, 6.5],
            [9, 14, 7],
            [-17, 8, 5],
            [20, 2, 3.8],
            [-3, -18, 4],
          ]
        : [
            [1, -1, 13.5],
            [-12, 5, 9],
            [10, -11, 7.5],
            [13, 11, 6],
            [-15, -9, 5],
            [-4, 18, 4.5],
            [20, -4, 3.8],
          ];

  for (const [bx, by, br] of blobs) {
    const grad = ctx.createRadialGradient(bx, by, br * 0.1, bx, by, br);
    grad.addColorStop(0, hex(coreColor, 0.72));
    grad.addColorStop(0.55, hex(mainColor, 0.62));
    grad.addColorStop(1, hex(mainColor, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawScorchDecal(ctx: CanvasRenderingContext2D): void {
  const c = DECAL_TEX_SIZE * 0.5;
  ctx.save();
  ctx.translate(c, c);

  // Outer charcoal blast scorch
  const outer = ctx.createRadialGradient(0, 0, 4, 0, 0, 32);
  outer.addColorStop(0, 'rgba(6, 8, 12, 0.92)');
  outer.addColorStop(0.52, 'rgba(15, 18, 24, 0.78)');
  outer.addColorStop(0.76, 'rgba(249, 115, 22, 0.28)');
  outer.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.arc(0, 0, 32, 0, Math.PI * 2);
  ctx.fill();

  // Radial blast rays
  ctx.strokeStyle = 'rgba(8, 10, 14, 0.72)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * 2 * i) / 10 + (i % 2) * 0.14;
    const len = 18 + (i % 3) * 4;
    ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
  }
  ctx.stroke();

  // Subtle glowing ember rim
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.34)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
}

function drawBloodDecal(ctx: CanvasRenderingContext2D): void {
  const c = DECAL_TEX_SIZE * 0.5;
  ctx.save();
  ctx.translate(c, c);

  const droplets: ReadonlyArray<[number, number, number]> = [
    [0, 0, 11],
    [-9, -5, 6.5],
    [10, 4, 7],
    [-5, 11, 5],
    [13, -8, 3.6],
    [-14, 6, 3.4],
  ];
  for (const [bx, by, br] of droplets) {
    const grad = ctx.createRadialGradient(bx, by, br * 0.15, bx, by, br);
    grad.addColorStop(0, 'rgba(159, 18, 57, 0.78)');
    grad.addColorStop(0.65, 'rgba(136, 19, 55, 0.56)');
    grad.addColorStop(1, 'rgba(136, 19, 55, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawGlowHaloTexture(ctx: CanvasRenderingContext2D): void {
  const c = GLOW_HALO_SIZE * 0.5;
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.65)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, GLOW_HALO_SIZE, GLOW_HALO_SIZE);
}

export function createSpriteAtlas(): SpriteAtlas {
  const allTextures: Texture[] = [];

  const survivors: Record<SurvivorTextureKey, Texture> = {
    local: bakeCanvas(SURVIVOR_TEX_SIZE, SURVIVOR_TEX_SIZE, allTextures, (ctx) =>
      drawSurvivorTexture(ctx, 'local'),
    ),
    ally: bakeCanvas(SURVIVOR_TEX_SIZE, SURVIVOR_TEX_SIZE, allTextures, (ctx) =>
      drawSurvivorTexture(ctx, 'ally'),
    ),
    enemy: bakeCanvas(SURVIVOR_TEX_SIZE, SURVIVOR_TEX_SIZE, allTextures, (ctx) =>
      drawSurvivorTexture(ctx, 'enemy'),
    ),
    downed: bakeCanvas(SURVIVOR_TEX_SIZE, SURVIVOR_TEX_SIZE, allTextures, (ctx) =>
      drawSurvivorTexture(ctx, 'downed'),
    ),
  };

  const weapons: Record<WeaponId | EvolvedWeaponId, Texture> = {
    pulse_ar: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'pulse_ar'),
    ),
    breacher_shotgun: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'breacher_shotgun'),
    ),
    rail_lance: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'rail_lance'),
    ),
    cryo_plasma: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'cryo_plasma'),
    ),
    ricochet_minigun: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'ricochet_minigun'),
    ),
    hellfire_dragons_breath: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'hellfire_dragons_breath'),
    ),
    storm_chain_railgun: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'storm_chain_railgun'),
    ),
    bio_nova_projector: bakeCanvas(WEAPON_TEX_W, WEAPON_TEX_H, allTextures, (ctx) =>
      drawWeaponTexture(ctx, 'bio_nova_projector'),
    ),
  };

  const zombies: Record<ZombieArchetype, Texture> = {
    shambler: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'shambler'),
    ),
    sprinter: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'sprinter'),
    ),
    brute: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'brute'),
    ),
    spitter: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'spitter'),
    ),
    bloater: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'bloater'),
    ),
    mortar_husk: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'mortar_husk'),
    ),
    necro_lich: bakeCanvas(ZOMBIE_TEX_SIZE, ZOMBIE_TEX_SIZE, allTextures, (ctx) =>
      drawZombieTexture(ctx, 'necro_lich'),
    ),
  };

  const bosses: Record<BossArchetype, { phase1: Texture; phase2: Texture }> = {
    broodmother: {
      phase1: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'broodmother', 1),
      ),
      phase2: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'broodmother', 2),
      ),
    },
    siege_behemoth: {
      phase1: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'siege_behemoth', 1),
      ),
      phase2: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'siege_behemoth', 2),
      ),
    },
    plague_archon: {
      phase1: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'plague_archon', 1),
      ),
      phase2: bakeCanvas(BOSS_TEX_SIZE, BOSS_TEX_SIZE, allTextures, (ctx) =>
        drawBossTexture(ctx, 'plague_archon', 2),
      ),
    },
  };

  const decals = {
    ichor: [
      bakeCanvas(DECAL_TEX_SIZE, DECAL_TEX_SIZE, allTextures, (ctx) =>
        drawIchorDecal(ctx, 0),
      ),
      bakeCanvas(DECAL_TEX_SIZE, DECAL_TEX_SIZE, allTextures, (ctx) =>
        drawIchorDecal(ctx, 1),
      ),
      bakeCanvas(DECAL_TEX_SIZE, DECAL_TEX_SIZE, allTextures, (ctx) =>
        drawIchorDecal(ctx, 2),
      ),
    ],
    scorch: bakeCanvas(DECAL_TEX_SIZE, DECAL_TEX_SIZE, allTextures, (ctx) =>
      drawScorchDecal(ctx),
    ),
    blood: bakeCanvas(DECAL_TEX_SIZE, DECAL_TEX_SIZE, allTextures, (ctx) =>
      drawBloodDecal(ctx),
    ),
  };

  const glowHalo = bakeCanvas(GLOW_HALO_SIZE, GLOW_HALO_SIZE, allTextures, (ctx) =>
    drawGlowHaloTexture(ctx),
  );

  return {
    survivors,
    weapons,
    zombies,
    bosses,
    decals,
    glowHalo,
    destroy: () => {
      for (const tex of allTextures) {
        if (!tex.destroyed) {
          tex.destroy(true);
        }
      }
      allTextures.length = 0;
    },
  };
}
