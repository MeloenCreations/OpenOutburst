import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  isDifficulty,
  type BrLeaderboardEntry,
  type CoopLeaderboardEntry,
  type Difficulty,
  type MatchSummary,
  type PlayerMatchSummary,
} from '@openoutburst/shared';

interface CoopScoreRow {
  id: number;
  team_names: string;
  player_count: number;
  difficulty: string;
  score: number;
  wave_reached: number;
  duration_sec: number;
  builds_json: string;
  created_at: string;
}

interface BrStatsRow {
  nickname: string;
  wins: number;
  matches_played: number;
  player_kills: number;
  zombie_kills: number;
  best_placement: number;
  updated_at: string;
}

const DEFAULT_LIMIT = 25;
const MIN_LIMIT = 1;
const MAX_LIMIT = 100;

function clampLimit(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }
  return Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, Math.trunc(raw)));
}

function parseTeamNames(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export class LeaderboardDatabase {
  private readonly db: Database.Database;
  private readonly insertCoopStmt: Database.Statement<
    [string, number, Difficulty, number, number, number, string]
  >;
  private readonly upsertBrStmt: Database.Statement<
    [string, number, number, number, number]
  >;
  private readonly selectCoopAllStmt: Database.Statement<[number], CoopScoreRow>;
  private readonly selectCoopByDiffStmt: Database.Statement<
    [Difficulty, number],
    CoopScoreRow
  >;
  private readonly selectBrStmt: Database.Statement<[number], BrStatsRow>;
  private readonly upsertBrTransaction: (
    players: PlayerMatchSummary[],
    winnerId?: string,
  ) => void;

  constructor(dbPath: string = process.env.DB_PATH ?? './data/openoutburst.db') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS coop_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        team_names TEXT NOT NULL,
        player_count INTEGER NOT NULL,
        difficulty TEXT NOT NULL,
        score INTEGER NOT NULL,
        wave_reached INTEGER NOT NULL,
        duration_sec INTEGER NOT NULL,
        builds_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_coop_scores_diff_score
        ON coop_scores (difficulty, score DESC);

      CREATE TABLE IF NOT EXISTS br_stats (
        nickname TEXT PRIMARY KEY,
        wins INTEGER NOT NULL DEFAULT 0,
        matches_played INTEGER NOT NULL DEFAULT 0,
        player_kills INTEGER NOT NULL DEFAULT 0,
        zombie_kills INTEGER NOT NULL DEFAULT 0,
        best_placement INTEGER NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_br_stats_wins_kills
        ON br_stats (wins DESC, player_kills DESC, best_placement ASC);
    `);

    this.insertCoopStmt = this.db.prepare<
      [string, number, Difficulty, number, number, number, string]
    >(`
      INSERT INTO coop_scores (
        team_names,
        player_count,
        difficulty,
        score,
        wave_reached,
        duration_sec,
        builds_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    this.upsertBrStmt = this.db.prepare<[string, number, number, number, number]>(`
      INSERT INTO br_stats (
        nickname,
        wins,
        matches_played,
        player_kills,
        zombie_kills,
        best_placement,
        updated_at
      ) VALUES (?, ?, 1, ?, ?, ?, datetime('now'))
      ON CONFLICT(nickname) DO UPDATE SET
        wins = wins + excluded.wins,
        matches_played = matches_played + 1,
        player_kills = player_kills + excluded.player_kills,
        zombie_kills = zombie_kills + excluded.zombie_kills,
        best_placement = MIN(best_placement, excluded.best_placement),
        updated_at = datetime('now')
    `);

    this.selectCoopAllStmt = this.db.prepare<[number], CoopScoreRow>(`
      SELECT
        id,
        team_names,
        player_count,
        difficulty,
        score,
        wave_reached,
        duration_sec,
        builds_json,
        created_at
      FROM coop_scores
      ORDER BY score DESC, wave_reached DESC, id ASC
      LIMIT ?
    `);

    this.selectCoopByDiffStmt = this.db.prepare<[Difficulty, number], CoopScoreRow>(`
      SELECT
        id,
        team_names,
        player_count,
        difficulty,
        score,
        wave_reached,
        duration_sec,
        builds_json,
        created_at
      FROM coop_scores
      WHERE difficulty = ?
      ORDER BY score DESC, wave_reached DESC, id ASC
      LIMIT ?
    `);

    this.selectBrStmt = this.db.prepare<[number], BrStatsRow>(`
      SELECT
        nickname,
        wins,
        matches_played,
        player_kills,
        zombie_kills,
        best_placement,
        updated_at
      FROM br_stats
      ORDER BY wins DESC, player_kills DESC, best_placement ASC, zombie_kills DESC
      LIMIT ?
    `);

    this.upsertBrTransaction = this.db.transaction(
      (players: PlayerMatchSummary[], winnerId?: string) => {
        for (const player of players) {
          const winsDelta = winnerId !== undefined && player.id === winnerId ? 1 : 0;
          const playerKills = Math.max(0, Math.trunc(player.playerKills));
          const zombieKills = Math.max(0, Math.trunc(player.zombieKills));
          const placement = Math.max(1, Math.trunc(player.placement));
          this.upsertBrStmt.run(
            player.nickname,
            winsDelta,
            playerKills,
            zombieKills,
            placement,
          );
        }
      },
    );
  }

  public recordCoopMatch(summary: MatchSummary): boolean {
    const humanPlayers = summary.players.filter((p) => !p.isBot);
    if (humanPlayers.length === 0) {
      return false;
    }

    const teamNames = JSON.stringify(humanPlayers.map((p) => p.nickname));
    const difficulty: Difficulty = isDifficulty(summary.difficulty)
      ? summary.difficulty
      : 'normal';
    const score = Math.max(0, Math.round(summary.teamScore ?? 0));
    const waveReached = Math.max(1, Math.trunc(summary.waveReached ?? 1));
    const durationSec = Math.max(0, Math.round(summary.durationSec));
    const buildsJson = JSON.stringify(
      humanPlayers.map((p) => ({
        nickname: p.nickname,
        weaponId: p.weaponId,
        evolvedWeaponId: p.evolvedWeaponId ?? null,
        level: p.level,
      })),
    );

    this.insertCoopStmt.run(
      teamNames,
      humanPlayers.length,
      difficulty,
      score,
      waveReached,
      durationSec,
      buildsJson,
    );
    return true;
  }

  public recordBrMatch(summary: MatchSummary, winnerId?: string): boolean {
    const humanPlayers = summary.players.filter((p) => !p.isBot);
    if (humanPlayers.length === 0) {
      return false;
    }

    this.upsertBrTransaction(humanPlayers, winnerId);
    return true;
  }

  public getCoopLeaderboard(options?: {
    difficulty?: 'all' | Difficulty;
    limit?: number;
  }): CoopLeaderboardEntry[] {
    const limit = clampLimit(options?.limit);
    const difficulty = options?.difficulty;

    const rows =
      difficulty !== undefined && difficulty !== 'all' && isDifficulty(difficulty)
        ? this.selectCoopByDiffStmt.all(difficulty, limit)
        : this.selectCoopAllStmt.all(limit);

    return rows.map((row) => ({
      id: row.id,
      teamNames: parseTeamNames(row.team_names),
      playerCount: row.player_count,
      difficulty: isDifficulty(row.difficulty) ? row.difficulty : 'normal',
      score: row.score,
      waveReached: row.wave_reached,
      durationSec: row.duration_sec,
      buildsJson: row.builds_json,
      createdAt: row.created_at,
    }));
  }

  public getBrLeaderboard(options?: { limit?: number }): BrLeaderboardEntry[] {
    const limit = clampLimit(options?.limit);
    const rows = this.selectBrStmt.all(limit);

    return rows.map((row) => ({
      nickname: row.nickname,
      wins: row.wins,
      matchesPlayed: row.matches_played,
      playerKills: row.player_kills,
      zombieKills: row.zombie_kills,
      bestPlacement: row.best_placement,
      updatedAt: row.updated_at,
    }));
  }

  public close(): void {
    if (this.db.open) {
      this.db.close();
    }
  }
}
