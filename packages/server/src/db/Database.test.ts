import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TICK_RATE, type MatchSummary } from '@openoutburst/shared';
import { createServerApp, type ServerApp } from '../app.js';
import { LeaderboardDatabase } from './Database.js';

function makeCoopSummary(overrides: Partial<MatchSummary> = {}): MatchSummary {
  return {
    durationSec: 180,
    waveReached: 5,
    teamScore: 2500,
    difficulty: 'normal',
    players: [
      {
        id: 'p1',
        nickname: 'Alice',
        isBot: false,
        placement: 1,
        weaponId: 'pulse_ar',
        evolvedWeaponId: 'ricochet_minigun',
        level: 7,
        zombieKills: 120,
        playerKills: 0,
        damageDealt: 8500,
        revives: 1,
      },
      {
        id: 'p2',
        nickname: 'Bob',
        isBot: false,
        placement: 2,
        weaponId: 'breacher_shotgun',
        level: 6,
        zombieKills: 95,
        playerKills: 0,
        damageDealt: 6200,
        revives: 2,
      },
    ],
    ...overrides,
  };
}

describe('LeaderboardDatabase', () => {
  const openDbs: LeaderboardDatabase[] = [];

  function createMemoryDb(): LeaderboardDatabase {
    const db = new LeaderboardDatabase(':memory:');
    openDbs.push(db);
    return db;
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('auto-creates parent directories for file-backed SQLite databases', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openoutburst-db-'));
    const dbPath = path.join(tempRoot, 'nested', 'dir', 'leaderboard.db');
    try {
      const db = new LeaderboardDatabase(dbPath);
      expect(fs.existsSync(dbPath)).toBe(true);
      db.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('inserts Co-op scores, filters by difficulty, orders by score DESC, and clamps limits', () => {
    const db = createMemoryDb();

    // Bot-only summary is ignored
    const botOnly = makeCoopSummary({
      players: [
        {
          id: 'bot-1',
          nickname: 'Bot',
          isBot: true,
          placement: 1,
          weaponId: 'pulse_ar',
          level: 3,
          zombieKills: 10,
          playerKills: 0,
          damageDealt: 500,
          revives: 0,
        },
      ],
    });
    expect(db.recordCoopMatch(botOnly)).toBe(false);

    expect(
      db.recordCoopMatch(makeCoopSummary({ difficulty: 'normal', teamScore: 1500, waveReached: 4 })),
    ).toBe(true);
    expect(
      db.recordCoopMatch(makeCoopSummary({ difficulty: 'hard', teamScore: 4200, waveReached: 9 })),
    ).toBe(true);
    expect(
      db.recordCoopMatch(
        makeCoopSummary({ difficulty: 'nightmare', teamScore: 9100, waveReached: 14 }),
      ),
    ).toBe(true);
    expect(
      db.recordCoopMatch(makeCoopSummary({ difficulty: 'hard', teamScore: 6800, waveReached: 11 })),
    ).toBe(true);

    const allEntries = db.getCoopLeaderboard({ difficulty: 'all' });
    expect(allEntries).toHaveLength(4);
    expect(allEntries.map((e) => e.score)).toEqual([9100, 6800, 4200, 1500]);
    expect(allEntries[0]?.teamNames).toEqual(['Alice', 'Bob']);
    expect(allEntries[0]?.playerCount).toBe(2);

    const parsedBuilds = JSON.parse(allEntries[0]!.buildsJson) as Array<{
      nickname: string;
      weaponId: string;
      evolvedWeaponId: string | null;
      level: number;
    }>;
    expect(parsedBuilds).toEqual([
      {
        nickname: 'Alice',
        weaponId: 'pulse_ar',
        evolvedWeaponId: 'ricochet_minigun',
        level: 7,
      },
      {
        nickname: 'Bob',
        weaponId: 'breacher_shotgun',
        evolvedWeaponId: null,
        level: 6,
      },
    ]);

    const hardEntries = db.getCoopLeaderboard({ difficulty: 'hard' });
    expect(hardEntries).toHaveLength(2);
    expect(hardEntries.map((e) => e.score)).toEqual([6800, 4200]);

    const nightmareEntries = db.getCoopLeaderboard({ difficulty: 'nightmare' });
    expect(nightmareEntries).toHaveLength(1);
    expect(nightmareEntries[0]?.score).toBe(9100);

    // Limit clamping: minimum 1, custom 2, max 100
    expect(db.getCoopLeaderboard({ limit: 0 })).toHaveLength(1);
    expect(db.getCoopLeaderboard({ limit: -10 })).toHaveLength(1);
    expect(db.getCoopLeaderboard({ limit: 2 })).toHaveLength(2);

    // Insert > 100 entries and verify max limit cap at 100
    for (let i = 0; i < 105; i++) {
      db.recordCoopMatch(makeCoopSummary({ difficulty: 'normal', teamScore: i + 1 }));
    }
    expect(db.getCoopLeaderboard({ limit: 500 })).toHaveLength(100);
  });

  it('upserts BR stats across multiple matches, computes bestPlacement MIN, and excludes bots', () => {
    const db = createMemoryDb();

    const match1: MatchSummary = {
      durationSec: 210,
      difficulty: 'normal',
      players: [
        {
          id: 'h1',
          nickname: 'Viper',
          isBot: false,
          placement: 3,
          weaponId: 'rail_lance',
          level: 5,
          zombieKills: 24,
          playerKills: 2,
          damageDealt: 1800,
          revives: 0,
        },
        {
          id: 'h2',
          nickname: 'Nova',
          isBot: false,
          placement: 1,
          weaponId: 'pulse_ar',
          level: 8,
          zombieKills: 40,
          playerKills: 4,
          damageDealt: 3400,
          revives: 0,
        },
        {
          id: 'bot1',
          nickname: 'Bot-Alpha',
          isBot: true,
          placement: 2,
          weaponId: 'cryo_plasma',
          level: 6,
          zombieKills: 15,
          playerKills: 3,
          damageDealt: 2100,
          revives: 0,
        },
      ],
    };

    expect(db.recordBrMatch(match1, 'h2')).toBe(true);

    const match2: MatchSummary = {
      durationSec: 260,
      difficulty: 'normal',
      players: [
        {
          id: 'h1',
          nickname: 'Viper',
          isBot: false,
          placement: 1,
          weaponId: 'rail_lance',
          level: 9,
          zombieKills: 31,
          playerKills: 5,
          damageDealt: 4100,
          revives: 0,
        },
        {
          id: 'h2',
          nickname: 'Nova',
          isBot: false,
          placement: 4,
          weaponId: 'pulse_ar',
          level: 4,
          zombieKills: 12,
          playerKills: 1,
          damageDealt: 950,
          revives: 0,
        },
      ],
    };

    expect(db.recordBrMatch(match2, 'h1')).toBe(true);

    const entries = db.getBrLeaderboard({ limit: 10 });
    expect(entries).toHaveLength(2);
    expect(entries.some((e) => e.nickname === 'Bot-Alpha')).toBe(false);

    // Both have 1 win; Viper has 7 playerKills vs Nova's 5 playerKills
    expect(entries[0]).toMatchObject({
      nickname: 'Viper',
      wins: 1,
      matchesPlayed: 2,
      playerKills: 7,
      zombieKills: 55,
      bestPlacement: 1,
    });
    expect(entries[1]).toMatchObject({
      nickname: 'Nova',
      wins: 1,
      matchesPlayed: 2,
      playerKills: 5,
      zombieKills: 52,
      bestPlacement: 1,
    });
  });
});

describe('Leaderboard HTTP endpoints', () => {
  let serverApp: ServerApp;
  let baseUrl: string;

  beforeAll(async () => {
    serverApp = createServerApp({ dbPath: ':memory:' });

    serverApp.db.recordCoopMatch(
      makeCoopSummary({ difficulty: 'hard', teamScore: 5400, waveReached: 10 }),
    );
    serverApp.db.recordCoopMatch(
      makeCoopSummary({ difficulty: 'normal', teamScore: 2200, waveReached: 5 }),
    );
    serverApp.db.recordBrMatch(
      {
        durationSec: 195,
        difficulty: 'normal',
        players: [
          {
            id: 'u1',
            nickname: 'Apex',
            isBot: false,
            placement: 1,
            weaponId: 'cryo_plasma',
            level: 7,
            zombieKills: 33,
            playerKills: 6,
            damageDealt: 3900,
            revives: 0,
          },
          {
            id: 'b1',
            nickname: 'Bot-1',
            isBot: true,
            placement: 2,
            weaponId: 'pulse_ar',
            level: 5,
            zombieKills: 10,
            playerKills: 1,
            damageDealt: 800,
            revives: 0,
          },
        ],
      },
      'u1',
    );

    await new Promise<void>((resolve) => {
      serverApp.server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = serverApp.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      serverApp.wss.close(() => {
        serverApp.server.close(() => resolve());
      });
    });
    serverApp.db.close();
  });

  it('GET /health returns ok, rooms, players, and tickRate', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      rooms: number;
      players: number;
      tickRate: number;
    };
    expect(body).toEqual({
      ok: true,
      rooms: 0,
      players: 0,
      tickRate: TICK_RATE,
    });
  });

  it('GET /api/leaderboard/coop filters by difficulty and returns persisted entries', async () => {
    const hardRes = await fetch(`${baseUrl}/api/leaderboard/coop?difficulty=hard&limit=10`);
    expect(hardRes.status).toBe(200);
    const hardBody = (await hardRes.json()) as {
      entries: Array<{ difficulty: string; score: number; waveReached: number }>;
    };
    expect(hardBody.entries).toHaveLength(1);
    expect(hardBody.entries[0]?.difficulty).toBe('hard');
    expect(hardBody.entries[0]?.score).toBe(5400);
    expect(hardBody.entries[0]?.waveReached).toBe(10);

    const allRes = await fetch(`${baseUrl}/api/leaderboard/coop?difficulty=all&limit=10`);
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as {
      entries: Array<{ score: number }>;
    };
    expect(allBody.entries.map((e) => e.score)).toEqual([5400, 2200]);
  });

  it('GET /api/leaderboard/br returns persisted human BR stats', async () => {
    const res = await fetch(`${baseUrl}/api/leaderboard/br?limit=10`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      entries: Array<{
        nickname: string;
        wins: number;
        matchesPlayed: number;
        playerKills: number;
        zombieKills: number;
        bestPlacement: number;
      }>;
    };
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0]).toMatchObject({
      nickname: 'Apex',
      wins: 1,
      matchesPlayed: 1,
      playerKills: 6,
      zombieKills: 33,
      bestPlacement: 1,
    });
  });
});
