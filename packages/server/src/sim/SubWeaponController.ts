import {
  COLORS,
  SpatialHashGrid,
  clamp,
  distSq,
  normalize,
  type SimEvent,
  type SpatialItem,
  type SubWeaponId,
} from '@openoutburst/shared';
import type { SimZombie } from './ZombieController.js';

export interface PendingFriendlyMortar {
  ownerId: string;
  x: number;
  y: number;
  radius: number;
  damage: number;
  remainingSec: number;
}

export interface SubWeaponRuntimeState {
  sawbladeAngle: number;
  sawbladeHitCooldowns: Map<string | number, number>;
  droneAngle: number;
  droneCooldownSec: number;
  pulseNovaCooldownSec: number;
  mortarCooldownSec: number;
}

export interface SubWeaponPlayerTarget extends SpatialItem {
  readonly id: string;
  x: number;
  y: number;
  lifeState: 'alive' | 'downed' | 'spectating';
  dashTimeRemainingSec: number;
  invulnTimerSec: number;
}

export interface SubWeaponOwner extends SubWeaponPlayerTarget {
  subWeapons: Array<{ id: SubWeaponId; level: number }>;
  subWeaponState: SubWeaponRuntimeState;
}

export interface SubWeaponStepContext<
  TPlayer extends SubWeaponPlayerTarget = SubWeaponPlayerTarget,
> {
  readonly worldSize: number;
  readonly pvpEnabled: boolean;
  readonly zombieGrid: SpatialHashGrid<SimZombie>;
  readonly playerGrid: SpatialHashGrid<TPlayer>;
  damageZombie(
    zombie: SimZombie,
    amount: number,
    ownerId: string,
    knockbackPx?: number,
    kbDirX?: number,
    kbDirY?: number,
  ): void;
  damageEnemyPlayer(
    target: TPlayer,
    amount: number,
    ownerId: string,
    knockbackPx?: number,
    kbDirX?: number,
    kbDirY?: number,
  ): void;
  spawnProjectile(spec: {
    ownerId: string;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    damage: number;
    color: number;
    range: number;
  }): void;
  clearEnemyBulletsInRadius(x: number, y: number, radius: number): void;
  spawnFriendlyMortar(mortar: PendingFriendlyMortar): void;
  emitEvent(event: SimEvent): void;
}

const SAWBLADE_ORBIT_RADIUS = 74;
const SAWBLADE_HIT_RADIUS = 18;
const SAWBLADE_HIT_COOLDOWN_SEC = 0.35;

const DRONE_ORBIT_RADIUS = 46;
const DRONE_ORBIT_SPEED = 2.4;
const DRONE_TARGET_RANGE = 440;
const DRONE_PROJECTILE_SPEED = 960;
const DRONE_PROJECTILE_RADIUS = 5;
const DRONE_PROJECTILE_RANGE = 520;

const PULSE_NOVA_KNOCKBACK_PX = 75;

const MORTAR_RANGE = 520;
const MORTAR_FUSE_SEC = 0.65;
const MORTAR_CLUSTER_SAMPLE_LIMIT = 32;

const zombieQueryScratch: SimZombie[] = [];
const zombieNeighborScratch: SimZombie[] = [];

export function createSubWeaponRuntimeState(): SubWeaponRuntimeState {
  return {
    sawbladeAngle: 0,
    sawbladeHitCooldowns: new Map<string | number, number>(),
    droneAngle: 0,
    droneCooldownSec: 0,
    pulseNovaCooldownSec: 0,
    mortarCooldownSec: 0,
  };
}

export function stepPlayerSubWeapons<TPlayer extends SubWeaponPlayerTarget>(
  player: SubWeaponOwner,
  dt: number,
  ctx: SubWeaponStepContext<TPlayer>,
): void {
  if (player.lifeState !== 'alive' || player.subWeapons.length === 0) {
    return;
  }

  const state = player.subWeaponState;
  const playerScratch: TPlayer[] = [];

  for (const [key, cd] of state.sawbladeHitCooldowns) {
    const next = cd - dt;
    if (next <= 0) {
      state.sawbladeHitCooldowns.delete(key);
    } else {
      state.sawbladeHitCooldowns.set(key, next);
    }
  }

  for (const sub of player.subWeapons) {
    const level = Math.max(1, sub.level);
    switch (sub.id) {
      case 'orbiting_sawblades':
        stepSawblades(player, state, level, dt, ctx, playerScratch);
        break;
      case 'auto_turret_drone':
        stepAutoTurretDrone(player, state, level, dt, ctx);
        break;
      case 'pulse_nova':
        stepPulseNova(player, state, level, dt, ctx, playerScratch);
        break;
      case 'toxic_mortar_pod':
        stepToxicMortarPod(player, state, level, dt, ctx);
        break;
    }
  }
}

function stepSawblades<TPlayer extends SubWeaponPlayerTarget>(
  player: SubWeaponOwner,
  state: SubWeaponRuntimeState,
  level: number,
  dt: number,
  ctx: SubWeaponStepContext<TPlayer>,
  playerScratch: TPlayer[],
): void {
  const count = 2 + level;
  const angularSpeed = 3.4 + 0.35 * (level - 1);
  const damage = 16 + 7 * (level - 1);

  state.sawbladeAngle = (state.sawbladeAngle + angularSpeed * dt) % (Math.PI * 2);

  for (let i = 0; i < count; i++) {
    const angle = state.sawbladeAngle + (i * Math.PI * 2) / count;
    const bx = player.x + Math.cos(angle) * SAWBLADE_ORBIT_RADIUS;
    const by = player.y + Math.sin(angle) * SAWBLADE_ORBIT_RADIUS;

    const zombies = ctx.zombieGrid.queryCircle(bx, by, SAWBLADE_HIT_RADIUS, zombieQueryScratch);
    for (const zombie of zombies) {
      if (zombie.hp <= 0) continue;
      if (state.sawbladeHitCooldowns.has(zombie.id)) continue;

      state.sawbladeHitCooldowns.set(zombie.id, SAWBLADE_HIT_COOLDOWN_SEC);
      ctx.damageZombie(zombie, damage, player.id);
    }

    if (ctx.pvpEnabled) {
      const enemies = ctx.playerGrid.queryCircle(bx, by, SAWBLADE_HIT_RADIUS, playerScratch);
      for (const target of enemies) {
        if (target.id === player.id || target.lifeState !== 'alive') continue;
        if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) continue;
        const pKey = `p:${target.id}`;
        if (state.sawbladeHitCooldowns.has(pKey)) continue;

        state.sawbladeHitCooldowns.set(pKey, SAWBLADE_HIT_COOLDOWN_SEC);
        ctx.damageEnemyPlayer(target, damage, player.id);
      }
    }
  }
}

function stepAutoTurretDrone<TPlayer extends SubWeaponPlayerTarget>(
  player: SubWeaponOwner,
  state: SubWeaponRuntimeState,
  level: number,
  dt: number,
  ctx: SubWeaponStepContext<TPlayer>,
): void {
  state.droneAngle = (state.droneAngle + DRONE_ORBIT_SPEED * dt) % (Math.PI * 2);
  state.droneCooldownSec = Math.max(0, state.droneCooldownSec - dt);
  if (state.droneCooldownSec > 0) {
    return;
  }

  const dx = player.x + Math.cos(state.droneAngle) * DRONE_ORBIT_RADIUS;
  const dy = player.y + Math.sin(state.droneAngle) * DRONE_ORBIT_RADIUS;

  const nearestZombie = ctx.zombieGrid.queryNearest(
    dx,
    dy,
    DRONE_TARGET_RANGE,
    (z) => z.hp > 0,
  );

  let targetX: number | null = nearestZombie ? nearestZombie.x : null;
  let targetY: number | null = nearestZombie ? nearestZombie.y : null;
  let bestDistSq = nearestZombie ? distSq(dx, dy, nearestZombie.x, nearestZombie.y) : Infinity;

  if (ctx.pvpEnabled) {
    const nearestPlayer = ctx.playerGrid.queryNearest(
      dx,
      dy,
      DRONE_TARGET_RANGE,
      (p) => p.id !== player.id && p.lifeState === 'alive',
    );
    if (nearestPlayer) {
      const pDistSq = distSq(dx, dy, nearestPlayer.x, nearestPlayer.y);
      if (pDistSq < bestDistSq) {
        targetX = nearestPlayer.x;
        targetY = nearestPlayer.y;
      }
    }
  }

  if (targetX === null || targetY === null) {
    return;
  }

  state.droneCooldownSec = 0.95 - 0.16 * (level - 1);
  const burstCount = 1 + Math.floor(level / 2);
  const damage = 14 + 5 * (level - 1);
  const baseAngle = Math.atan2(targetY - dy, targetX - dx);
  const totalSpread = burstCount > 1 ? 0.04 * (burstCount - 1) : 0;
  const stepRad = burstCount > 1 ? totalSpread / (burstCount - 1) : 0;
  const startAngle = baseAngle - totalSpread * 0.5;

  for (let i = 0; i < burstCount; i++) {
    const a = burstCount === 1 ? baseAngle : startAngle + i * stepRad;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.spawnProjectile({
      ownerId: player.id,
      x: dx,
      y: dy,
      vx: cos * DRONE_PROJECTILE_SPEED,
      vy: sin * DRONE_PROJECTILE_SPEED,
      radius: DRONE_PROJECTILE_RADIUS,
      damage,
      color: COLORS.playerCyan,
      range: DRONE_PROJECTILE_RANGE,
    });
  }
}

function stepPulseNova<TPlayer extends SubWeaponPlayerTarget>(
  player: SubWeaponOwner,
  state: SubWeaponRuntimeState,
  level: number,
  dt: number,
  ctx: SubWeaponStepContext<TPlayer>,
  playerScratch: TPlayer[],
): void {
  state.pulseNovaCooldownSec = Math.max(0, state.pulseNovaCooldownSec - dt);
  if (state.pulseNovaCooldownSec > 0) {
    return;
  }

  state.pulseNovaCooldownSec = 4.5 - 0.55 * (level - 1);
  const radius = 145 + 20 * (level - 1);
  const damage = 24 + 10 * (level - 1);

  ctx.clearEnemyBulletsInRadius(player.x, player.y, radius);

  const zombies = ctx.zombieGrid.queryCircle(player.x, player.y, radius, zombieQueryScratch);
  for (const zombie of zombies) {
    if (zombie.hp <= 0) continue;
    const rawDir = normalize(zombie.x - player.x, zombie.y - player.y);
    const dirX = rawDir.x === 0 && rawDir.y === 0 ? 1 : rawDir.x;
    const dirY = rawDir.x === 0 && rawDir.y === 0 ? 0 : rawDir.y;
    ctx.damageZombie(zombie, damage, player.id, PULSE_NOVA_KNOCKBACK_PX, dirX, dirY);
  }

  if (ctx.pvpEnabled) {
    const enemies = ctx.playerGrid.queryCircle(player.x, player.y, radius, playerScratch);
    for (const target of enemies) {
      if (target.id === player.id || target.lifeState !== 'alive') continue;
      if (target.dashTimeRemainingSec > 0 || target.invulnTimerSec > 0) continue;
      const rawDir = normalize(target.x - player.x, target.y - player.y);
      const dirX = rawDir.x === 0 && rawDir.y === 0 ? 1 : rawDir.x;
      const dirY = rawDir.x === 0 && rawDir.y === 0 ? 0 : rawDir.y;
      ctx.damageEnemyPlayer(target, damage, player.id, PULSE_NOVA_KNOCKBACK_PX, dirX, dirY);
    }
  }

  ctx.emitEvent({
    kind: 'pulseNova',
    x: Math.round(player.x),
    y: Math.round(player.y),
    radius,
    color: COLORS.playerElectric,
  });
}

function stepToxicMortarPod<TPlayer extends SubWeaponPlayerTarget>(
  player: SubWeaponOwner,
  state: SubWeaponRuntimeState,
  level: number,
  dt: number,
  ctx: SubWeaponStepContext<TPlayer>,
): void {
  state.mortarCooldownSec = Math.max(0, state.mortarCooldownSec - dt);
  if (state.mortarCooldownSec > 0) {
    return;
  }

  const mortarRadius = 76 + 10 * (level - 1);
  const damage = 36 + 14 * (level - 1);
  const rangeSq = MORTAR_RANGE * MORTAR_RANGE;

  const candidates = ctx.zombieGrid.queryCircle(player.x, player.y, MORTAR_RANGE, zombieQueryScratch);
  let bestTarget: { x: number; y: number } | null = null;
  let bestClusterCount = -1;
  let bestDistSq = Infinity;

  const limit = Math.min(candidates.length, MORTAR_CLUSTER_SAMPLE_LIMIT);
  for (let i = 0; i < limit; i++) {
    const z = candidates[i];
    if (!z || z.hp <= 0) continue;
    const dSq = distSq(player.x, player.y, z.x, z.y);
    if (dSq > rangeSq) continue;

    const neighbors = ctx.zombieGrid.queryCircle(z.x, z.y, mortarRadius, zombieNeighborScratch);
    let aliveNeighbors = 0;
    for (const n of neighbors) {
      if (n.hp > 0) {
        aliveNeighbors += 1;
      }
    }

    if (
      aliveNeighbors > bestClusterCount ||
      (aliveNeighbors === bestClusterCount && dSq < bestDistSq)
    ) {
      bestClusterCount = aliveNeighbors;
      bestDistSq = dSq;
      bestTarget = { x: z.x, y: z.y };
    }
  }

  if (bestTarget === null && ctx.pvpEnabled) {
    const nearestPlayer = ctx.playerGrid.queryNearest(
      player.x,
      player.y,
      MORTAR_RANGE,
      (p) => p.id !== player.id && p.lifeState === 'alive',
    );
    if (nearestPlayer) {
      bestTarget = { x: nearestPlayer.x, y: nearestPlayer.y };
    }
  }

  if (bestTarget === null) {
    return;
  }

  state.mortarCooldownSec = 4.2 - 0.45 * (level - 1);
  const tx = clamp(bestTarget.x, mortarRadius, Math.max(mortarRadius, ctx.worldSize - mortarRadius));
  const ty = clamp(bestTarget.y, mortarRadius, Math.max(mortarRadius, ctx.worldSize - mortarRadius));

  ctx.spawnFriendlyMortar({
    ownerId: player.id,
    x: tx,
    y: ty,
    radius: mortarRadius,
    damage,
    remainingSec: MORTAR_FUSE_SEC,
  });
}
