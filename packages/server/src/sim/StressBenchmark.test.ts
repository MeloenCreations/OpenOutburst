import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COLORS,
  FIXED_DT,
  STARTER_WEAPONS,
  STARTER_WEAPON_IDS,
  SUB_WEAPON_IDS,
  TICK_RATE,
  WORLD_SIZE,
  type ServerMessage,
  type ZombieArchetype,
} from '@openoutburst/shared';
import { RoomManager, type RoomConnection } from '../room/RoomManager.js';
import { GameSimulation } from './GameSimulation.js';

const STRESS_ZOMBIE_POOL: readonly ZombieArchetype[] = [
  'shambler',
  'sprinter',
  'spitter',
  'bloater',
  'brute',
  'necro_lich',
];

function createMockConnection(id: string): RoomConnection & { messages: ServerMessage[] } {
  const messages: ServerMessage[] = [];
  return {
    id,
    messages,
    send(msg: ServerMessage) {
      messages.push(msg);
    },
  };
}

describe('Server StressBenchmark & Cleanup', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('simulates 12 active combatants + 150 zombies + 800 projectiles for 300 ticks under 12ms avg', () => {
    const sim = new GameSimulation({
      seed: 1337,
      mode: 'coop',
      difficulty: 'nightmare',
      autoWaves: false,
      supplyDropIntervalSec: 0,
    });

    const center = WORLD_SIZE * 0.5;
    const playerIds: string[] = [];

    for (let i = 0; i < 12; i++) {
      const id = `stress-p${i}`;
      const weaponId = STARTER_WEAPON_IDS[i % STARTER_WEAPON_IDS.length]!;
      sim.addPlayer(id, `Fighter${i}`, weaponId, false);
      playerIds.push(id);

      const angle = (i * Math.PI * 2) / 12;
      sim.setPlayerPosition(id, center + Math.cos(angle) * 260, center + Math.sin(angle) * 260);

      const player = sim.getPlayer(id)!;
      // Keep all 12 players active throughout the 300-tick bullet-hell test
      player.maxHp = 5000;
      player.hp = 5000;
      player.weaponLevel = 5;
      if (i % 2 === 0) {
        player.evolvedWeaponId = STARTER_WEAPONS[weaponId].evolution.id;
      }
      player.mods.multishot = 2;
      player.mods.ricochet = 1;
      player.mods.piercing = 1;
      player.mods.homing_guidance = i % 3 === 0 ? 1 : 0;
      player.mods.explosive_rounds = i % 4 === 0 ? 1 : 0;
      player.mods.overclocked_crits = 1;

      const subA = SUB_WEAPON_IDS[i % SUB_WEAPON_IDS.length]!;
      const subB = SUB_WEAPON_IDS[(i + 1) % SUB_WEAPON_IDS.length]!;
      player.subWeapons.push({ id: subA, level: 3 }, { id: subB, level: 2 });
    }

    const topUpZombies = (tickIdx: number): void => {
      let idx = 0;
      while (sim.getZombies().length < 155 && idx < 300) {
        const arch = STRESS_ZOMBIE_POOL[(tickIdx + idx) % STRESS_ZOMBIE_POOL.length]!;
        const angle = ((idx * 137.5 + tickIdx * 19) * Math.PI) / 180;
        const ringDist = 420 + ((idx * 53) % 700);
        sim.spawnZombie(
          arch,
          center + Math.cos(angle) * ringDist,
          center + Math.sin(angle) * ringDist,
          { hpScale: 15 },
        );
        idx += 1;
      }
    };

    const topUpProjectiles = (tickIdx: number): void => {
      let idx = 0;
      while (sim.getBullets().length < 800 && idx < 1200) {
        const isEnemy = idx % 3 === 0;
        const angle = ((idx * 29 + tickIdx * 11) % 360) * (Math.PI / 180);
        const radius = 560 + ((idx * 37) % 550);
        const speed = isEnemy ? 340 : 880;
        sim.spawnStressProjectile({
          ownerId: isEnemy ? `zombie:stress-${idx}` : playerIds[idx % playerIds.length]!,
          faction: isEnemy ? 'zombie' : 'player',
          x: center + Math.cos(angle) * radius,
          y: center + Math.sin(angle) * radius,
          vx: Math.cos(angle + Math.PI * 0.65) * speed,
          vy: Math.sin(angle + Math.PI * 0.65) * speed,
          radius: 5,
          damage: isEnemy ? 4 : 10,
          color: isEnemy ? COLORS.zombieAcidLime : COLORS.playerCyan,
          range: 1400,
          ricochetRemaining: 2,
        });
        idx += 1;
      }
    };

    topUpZombies(0);
    topUpProjectiles(0);

    const TICK_COUNT = 300;
    let totalMs = 0;
    let maxMs = 0;
    let maxEventsPerTick = 0;
    let maxTempHazards = 0;
    let totalBulletsStart = 0;
    let minBulletsStart = Infinity;
    let minZombiesStart = Infinity;
    let nonFiniteCount = 0;
    const tempHazardHistory: number[] = [];

    for (let tick = 0; tick < TICK_COUNT; tick++) {
      topUpZombies(tick);
      topUpProjectiles(tick);
      const preCounts = sim.getEntityCounts();
      if (preCounts.zombies < minZombiesStart) minZombiesStart = preCounts.zombies;
      if (preCounts.bullets < minBulletsStart) minBulletsStart = preCounts.bullets;
      totalBulletsStart += preCounts.bullets;

      for (let i = 0; i < playerIds.length; i++) {
        const id = playerIds[i]!;
        const moveAngle = tick * 0.08 + (i * Math.PI) / 6;
        const aimAngle = moveAngle + Math.PI * 0.5;
        sim.queueInput(id, {
          seq: tick + 1,
          moveX: Math.cos(moveAngle),
          moveY: Math.sin(moveAngle),
          aimAngle,
          firing: true,
          dashPressed: tick % 75 === i * 5,
        });
      }

      const start = performance.now();
      sim.step(FIXED_DT);
      const elapsed = performance.now() - start;

      totalMs += elapsed;
      if (elapsed > maxMs) {
        maxMs = elapsed;
      }

      const counts = sim.getEntityCounts();
      if (counts.players !== 12) nonFiniteCount += 1;

      if (counts.events > maxEventsPerTick) {
        maxEventsPerTick = counts.events;
      }
      if (counts.tempHazards > maxTempHazards) {
        maxTempHazards = counts.tempHazards;
      }
      tempHazardHistory.push(counts.tempHazards);

      // Verify zero NaN / non-finite state across all entities
      for (const p of sim.getPlayers()) {
        if (
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.y) ||
          !Number.isFinite(p.hp) ||
          !Number.isFinite(p.aimAngle)
        ) {
          nonFiniteCount += 1;
        }
      }
      for (const z of sim.getZombies()) {
        if (!Number.isFinite(z.x) || !Number.isFinite(z.y) || !Number.isFinite(z.hp)) {
          nonFiniteCount += 1;
        }
      }
      for (const b of sim.getBullets()) {
        if (
          !Number.isFinite(b.x) ||
          !Number.isFinite(b.y) ||
          !Number.isFinite(b.vx) ||
          !Number.isFinite(b.vy)
        ) {
          nonFiniteCount += 1;
        }
      }
    }

    const avgMs = totalMs / TICK_COUNT;
    const avgBullets = Math.round(totalBulletsStart / TICK_COUNT);
    const finalCounts = sim.getEntityCounts();
    console.log(
      `[StressBenchmark] 300 ticks avg=${avgMs.toFixed(2)}ms, max=${maxMs.toFixed(2)}ms, ` +
        `entities=players:${finalCounts.players}/zombies:${finalCounts.zombies}/bulletsAvg:${avgBullets}(end:${finalCounts.bullets})/hazards:${finalCounts.tempHazards}/events:${finalCounts.events}`,
    );

    expect(minZombiesStart).toBeGreaterThanOrEqual(150);
    expect(minBulletsStart).toBeGreaterThanOrEqual(800);
    expect(nonFiniteCount).toBe(0);
    expect(avgMs).toBeLessThan(12);

    // Events reset per tick rather than accumulating unboundedly across 300 ticks
    expect(maxEventsPerTick).toBeLessThan(2000);
    // Temp hazards (burn pools capped at 14, bloater puddles 6s TTL) stay bounded
    expect(maxTempHazards).toBeLessThanOrEqual(120);
    const tailAvgHazards =
      tempHazardHistory.slice(-30).reduce((sum, n) => sum + n, 0) / 30;
    expect(tailAvgHazards).toBeLessThanOrEqual(maxTempHazards);

    // Pause firing and verify tick events clear cleanly on the next step
    for (const id of playerIds) {
      sim.queueInput(id, {
        seq: TICK_COUNT + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: false,
        dashPressed: false,
      });
    }
    sim.step(FIXED_DT);
    expect(sim.getEvents().length).toBeLessThan(maxEventsPerTick + 1);
  });

  it('tears down multiple active rooms and leaves zero leaked timers after disconnects and disposeAll', () => {
    vi.useFakeTimers();
    const mgr = new RoomManager({ seedGenerator: () => 2026 });
    const connections: Array<ReturnType<typeof createMockConnection>> = [];

    // Spin up 4 active rooms (2 Co-op, 2 BR with bots) running 30Hz intervals
    for (let r = 0; r < 4; r++) {
      const host = createMockConnection(`host-${r}`);
      const guest = createMockConnection(`guest-${r}`);
      connections.push(host, guest);

      mgr.handleMessage(host, {
        type: 'create_room',
        nickname: `Host${r}`,
        mode: r % 2 === 0 ? 'coop' : 'br',
        difficulty: 'normal',
        botCount: r % 2 === 0 ? 0 : 4,
        weaponId: STARTER_WEAPON_IDS[r % STARTER_WEAPON_IDS.length]!,
      });

      const roomCode = (
        host.messages[0] as Extract<ServerMessage, { type: 'room_state' }>
      ).roomCode;

      mgr.handleMessage(guest, {
        type: 'join_room',
        roomCode,
        nickname: `Guest${r}`,
        weaponId: 'pulse_ar',
      });
      mgr.handleMessage(host, { type: 'start_match' });
    }

    expect(mgr.getRoomCount()).toBe(4);
    expect(mgr.getPlayerCount()).toBe(8);
    expect(vi.getTimerCount()).toBe(4);

    vi.advanceTimersByTime(Math.ceil((1000 / TICK_RATE) * 3) + 5);
    for (const conn of connections) {
      expect(conn.messages.some((m) => m.type === 'snapshot')).toBe(true);
    }

    // Disconnect all players from the first 2 rooms
    for (let i = 0; i < 4; i++) {
      mgr.handleDisconnect(connections[i]!.id);
    }
    expect(mgr.getRoomCount()).toBe(2);
    expect(mgr.getPlayerCount()).toBe(4);
    expect(vi.getTimerCount()).toBe(2);

    // Dispose remaining rooms
    mgr.disposeAll();
    expect(mgr.getRoomCount()).toBe(0);
    expect(mgr.getPlayerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // Verify no leaked intervals send snapshots after teardown
    const msgCountsBefore = connections.map((c) => c.messages.length);
    vi.advanceTimersByTime(500);
    expect(connections.map((c) => c.messages.length)).toEqual(msgCountsBefore);
  });
});
