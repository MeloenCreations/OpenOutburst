import { randomInt } from 'node:crypto';
import {
  FIXED_DT,
  MAX_PLAYERS_PER_ROOM,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TICK_RATE,
  isDifficulty,
  isGameMode,
  isWeaponId,
  normalizeRoomCode,
  sanitizeNickname,
  type ClientMessage,
  type CreateRoomMessage,
  type Difficulty,
  type ErrorCode,
  type GameMode,
  type InputMessage,
  type JoinRoomMessage,
  type LobbyPlayerState,
  type LobbyUpdateMessage,
  type PickUpgradeMessage,
  type RoomPhase,
  type RoomSettings,
  type ServerMessage,
  type WeaponId,
} from '@openoutburst/shared';
import type { LeaderboardDatabase } from '../db/Database.js';
import { GameSimulation } from '../sim/GameSimulation.js';

export interface RoomConnection {
  readonly id: string;
  send(msg: ServerMessage): void;
}

export interface RoomPlayer {
  readonly id: string;
  readonly conn: RoomConnection;
  nickname: string;
  weaponId: WeaponId;
  ready: boolean;
}

export interface Room {
  readonly code: string;
  hostId: string;
  phase: RoomPhase;
  settings: RoomSettings;
  players: RoomPlayer[];
  sim: GameSimulation | null;
  tickTimer: ReturnType<typeof setInterval> | null;
}

export interface RoomManagerOptions {
  seedGenerator?: () => number;
  roomCodeGenerator?: () => string;
  leaderboardDb?: LeaderboardDatabase;
}

function clampBotCount(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(MAX_PLAYERS_PER_ROOM - 1, Math.trunc(raw)));
  return clamped === 0 ? 0 : clamped;
}

function defaultRoomCodeGenerator(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function defaultSeedGenerator(): number {
  return randomInt(1, 0x7fffffff);
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly playerToRoom = new Map<string, string>();
  private readonly seedGenerator: () => number;
  private readonly roomCodeGenerator: () => string;
  private readonly leaderboardDb?: LeaderboardDatabase;

  constructor(options: RoomManagerOptions = {}) {
    this.seedGenerator = options.seedGenerator ?? defaultSeedGenerator;
    this.roomCodeGenerator = options.roomCodeGenerator ?? defaultRoomCodeGenerator;
    this.leaderboardDb = options.leaderboardDb;
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getPlayerCount(): number {
    return this.playerToRoom.size;
  }

  public getRoom(roomCode: string): Room | undefined {
    const normalized = normalizeRoomCode(roomCode);
    return this.rooms.get(normalized);
  }

  public handleMessage(conn: RoomConnection, msg: ClientMessage): void {
    switch (msg.type) {
      case 'ping': {
        const t = typeof msg.t === 'number' && Number.isFinite(msg.t) ? msg.t : Date.now();
        conn.send({
          type: 'pong',
          t,
          serverTime: Date.now(),
        });
        return;
      }
      case 'create_room':
        this.handleCreateRoom(conn, msg);
        return;
      case 'join_room':
        this.handleJoinRoom(conn, msg);
        return;
      case 'lobby_update':
        this.handleLobbyUpdate(conn, msg);
        return;
      case 'start_match': {
        const maybeSeed = (msg as { seed?: unknown }).seed;
        const seedOverride =
          process.env.NODE_ENV !== 'production' &&
          typeof maybeSeed === 'number' &&
          Number.isFinite(maybeSeed)
            ? Math.trunc(maybeSeed)
            : undefined;
        const maybeWave = (msg as { wave?: unknown }).wave;
        const waveOverride =
          process.env.NODE_ENV !== 'production' &&
          typeof maybeWave === 'number' &&
          Number.isFinite(maybeWave)
            ? Math.max(1, Math.min(50, Math.trunc(maybeWave)))
            : undefined;
        const maybeFastSupplyDrop = (msg as { fastSupplyDrop?: unknown }).fastSupplyDrop;
        const fastSupplyDrop =
          process.env.NODE_ENV !== 'production' && maybeFastSupplyDrop === true;
        this.handleStartMatch(conn, seedOverride, waveOverride, fastSupplyDrop);
        return;
      }
      case 'input':
        this.handleInput(conn, msg);
        return;
      case 'rematch':
        this.handleRematch(conn);
        return;
      case 'pick_upgrade':
        this.handlePickUpgrade(conn, msg);
        return;
    }
  }

  public handleDisconnect(connId: string): void {
    const roomCode = this.playerToRoom.get(connId);
    if (roomCode === undefined) {
      return;
    }

    this.playerToRoom.delete(connId);
    const room = this.rooms.get(roomCode);
    if (!room) {
      return;
    }

    const index = room.players.findIndex((p) => p.id === connId);
    if (index !== -1) {
      room.players.splice(index, 1);
    }

    if (room.sim) {
      room.sim.removePlayer(connId);
    }

    if (room.players.length === 0) {
      this.stopRoomTimer(room);
      room.sim = null;
      this.rooms.delete(roomCode);
      return;
    }

    if (room.hostId === connId) {
      const nextHost = room.players[0];
      if (nextHost) {
        room.hostId = nextHost.id;
      }
    }

    if (room.phase === 'lobby') {
      this.broadcastRoomState(room);
    }
  }

  public disposeAll(): void {
    for (const room of this.rooms.values()) {
      this.stopRoomTimer(room);
      room.sim = null;
    }
    this.rooms.clear();
    this.playerToRoom.clear();
  }

  private handleCreateRoom(conn: RoomConnection, msg: CreateRoomMessage): void {
    if (msg.mode !== undefined && !isGameMode(msg.mode)) {
      this.sendError(conn, 'INVALID_MESSAGE', 'Invalid game mode.');
      return;
    }
    if (msg.difficulty !== undefined && !isDifficulty(msg.difficulty)) {
      this.sendError(conn, 'INVALID_MESSAGE', 'Invalid difficulty.');
      return;
    }
    if (msg.weaponId !== undefined && !isWeaponId(msg.weaponId)) {
      this.sendError(conn, 'INVALID_MESSAGE', 'Invalid weaponId.');
      return;
    }

    this.handleDisconnect(conn.id);

    const mode: GameMode = msg.mode ?? 'coop';
    const difficulty: Difficulty = msg.difficulty ?? 'normal';
    const weaponId: WeaponId = msg.weaponId ?? 'pulse_ar';
    const botCount = clampBotCount(msg.botCount);
    const nickname = sanitizeNickname(msg.nickname);

    const code = this.generateUniqueRoomCode();
    const room: Room = {
      code,
      hostId: conn.id,
      phase: 'lobby',
      settings: {
        mode,
        difficulty,
        botCount,
      },
      players: [
        {
          id: conn.id,
          conn,
          nickname,
          weaponId,
          ready: false,
        },
      ],
      sim: null,
      tickTimer: null,
    };

    this.rooms.set(code, room);
    this.playerToRoom.set(conn.id, code);
    this.broadcastRoomState(room);
  }

  private handleJoinRoom(conn: RoomConnection, msg: JoinRoomMessage): void {
    const code = normalizeRoomCode(msg.roomCode);
    if (code.length !== ROOM_CODE_LENGTH) {
      this.sendError(conn, 'ROOM_NOT_FOUND', `Room '${code}' was not found.`);
      return;
    }

    const room = this.rooms.get(code);
    if (!room) {
      this.sendError(conn, 'ROOM_NOT_FOUND', `Room '${code}' was not found.`);
      return;
    }

    const existingCode = this.playerToRoom.get(conn.id);
    if (existingCode === code) {
      if (room.phase === 'lobby') {
        this.broadcastRoomState(room);
      }
      return;
    }

    if (
      room.phase === 'ended' ||
      (room.phase === 'playing' && room.settings.mode !== 'coop')
    ) {
      this.sendError(conn, 'MATCH_IN_PROGRESS', 'Match is already in progress.');
      return;
    }

    if (room.players.length >= MAX_PLAYERS_PER_ROOM) {
      this.sendError(conn, 'ROOM_FULL', 'Room is full.');
      return;
    }

    if (msg.weaponId !== undefined && !isWeaponId(msg.weaponId)) {
      this.sendError(conn, 'INVALID_MESSAGE', 'Invalid weaponId.');
      return;
    }

    if (existingCode !== undefined) {
      this.handleDisconnect(conn.id);
    }

    const weaponId: WeaponId = msg.weaponId ?? 'pulse_ar';
    const nickname = sanitizeNickname(msg.nickname);

    room.players.push({
      id: conn.id,
      conn,
      nickname,
      weaponId,
      ready: false,
    });
    this.playerToRoom.set(conn.id, code);

    if (room.phase === 'lobby') {
      this.broadcastRoomState(room);
      return;
    }

    if (room.phase === 'playing' && room.settings.mode === 'coop' && room.sim) {
      room.sim.addLateJoinPlayer(conn.id, nickname, weaponId);
      const map = room.sim.getMap();
      conn.send({
        type: 'match_start',
        seed: map.seed,
        mode: room.settings.mode,
        difficulty: room.settings.difficulty,
        worldSize: map.worldSize,
        obstacles: [...map.obstacles],
        hazards: [...map.hazards],
        localPlayerId: conn.id,
      });
    }
  }

  private handleLobbyUpdate(conn: RoomConnection, msg: LobbyUpdateMessage): void {
    const context = this.getPlayerRoom(conn);
    if (!context) return;
    const { room, player } = context;

    if (room.phase !== 'lobby') {
      this.sendError(conn, 'MATCH_IN_PROGRESS', 'Cannot update lobby while match is active.');
      return;
    }

    const wantsRoomSettings =
      msg.mode !== undefined ||
      msg.difficulty !== undefined ||
      msg.botCount !== undefined;

    if (wantsRoomSettings && room.hostId !== conn.id) {
      this.sendError(conn, 'NOT_HOST', 'Only the host can change room settings.');
      return;
    }

    if (msg.weaponId !== undefined) {
      if (!isWeaponId(msg.weaponId)) {
        this.sendError(conn, 'INVALID_MESSAGE', 'Invalid weaponId.');
        return;
      }
      player.weaponId = msg.weaponId;
    }

    if (msg.ready !== undefined) {
      if (typeof msg.ready !== 'boolean') {
        this.sendError(conn, 'INVALID_MESSAGE', 'Invalid ready flag.');
        return;
      }
      player.ready = msg.ready;
    }

    if (msg.mode !== undefined) {
      if (!isGameMode(msg.mode)) {
        this.sendError(conn, 'INVALID_MESSAGE', 'Invalid game mode.');
        return;
      }
      room.settings.mode = msg.mode;
    }

    if (msg.difficulty !== undefined) {
      if (!isDifficulty(msg.difficulty)) {
        this.sendError(conn, 'INVALID_MESSAGE', 'Invalid difficulty.');
        return;
      }
      room.settings.difficulty = msg.difficulty;
    }

    if (msg.botCount !== undefined) {
      room.settings.botCount = clampBotCount(msg.botCount);
    }

    this.broadcastRoomState(room);
  }

  private handleStartMatch(
    conn: RoomConnection,
    seedOverride?: number,
    initialWave?: number,
    fastSupplyDrop = false,
  ): void {
    const context = this.getPlayerRoom(conn);
    if (!context) return;
    const { room } = context;

    if (room.hostId !== conn.id) {
      this.sendError(conn, 'NOT_HOST', 'Only the host can start the match.');
      return;
    }

    if (room.phase !== 'lobby') {
      this.sendError(conn, 'MATCH_IN_PROGRESS', 'Match is already in progress.');
      return;
    }

    this.stopRoomTimer(room);

    const seed = seedOverride ?? this.seedGenerator();
    const sim = new GameSimulation({
      seed,
      mode: room.settings.mode,
      difficulty: room.settings.difficulty,
      initialWave,
      supplyDropIntervalSec: fastSupplyDrop ? 4 : undefined,
      onUpgradeOffer: (playerId, offer) => {
        const target = room.players.find((p) => p.id === playerId);
        if (target) {
          target.conn.send(offer);
        }
      },
    });

    for (const p of room.players) {
      sim.addPlayer(p.id, p.nickname, p.weaponId, false);
    }

    if (room.settings.mode === 'br' && room.settings.botCount > 0) {
      sim.addBots(room.settings.botCount);
    }

    room.phase = 'playing';
    room.sim = sim;

    const map = sim.getMap();
    const obstacles = [...map.obstacles];
    const hazards = [...map.hazards];

    for (const p of room.players) {
      p.conn.send({
        type: 'match_start',
        seed: map.seed,
        mode: room.settings.mode,
        difficulty: room.settings.difficulty,
        worldSize: map.worldSize,
        obstacles,
        hazards,
        localPlayerId: p.id,
      });
    }

    room.tickTimer = setInterval(() => {
      this.tickRoom(room);
    }, 1000 / TICK_RATE);
  }

  private handleInput(conn: RoomConnection, msg: InputMessage): void {
    const context = this.getPlayerRoom(conn);
    if (!context) return;
    const { room } = context;

    if (room.phase !== 'playing' || !room.sim) {
      return;
    }

    if (
      typeof msg.seq !== 'number' ||
      !Number.isFinite(msg.seq) ||
      typeof msg.moveX !== 'number' ||
      !Number.isFinite(msg.moveX) ||
      typeof msg.moveY !== 'number' ||
      !Number.isFinite(msg.moveY) ||
      typeof msg.aimAngle !== 'number' ||
      !Number.isFinite(msg.aimAngle) ||
      typeof msg.firing !== 'boolean' ||
      typeof msg.dashPressed !== 'boolean'
    ) {
      this.sendError(conn, 'INVALID_MESSAGE', 'Malformed input frame.');
      return;
    }

    const seq = Math.max(0, Math.trunc(msg.seq));
    const moveX = Math.max(-1, Math.min(1, msg.moveX));
    const moveY = Math.max(-1, Math.min(1, msg.moveY));
    const aimAngle =
      Math.abs(msg.aimAngle) > 1e6
        ? Math.atan2(Math.sin(msg.aimAngle), Math.cos(msg.aimAngle))
        : msg.aimAngle;

    room.sim.queueInput(conn.id, {
      seq,
      moveX,
      moveY,
      aimAngle,
      firing: msg.firing,
      dashPressed: msg.dashPressed,
    });
  }

  private handlePickUpgrade(conn: RoomConnection, msg: PickUpgradeMessage): void {
    const context = this.getPlayerRoom(conn);
    if (!context) return;
    const { room } = context;

    if (room.phase !== 'playing' || !room.sim) {
      this.sendError(conn, 'INVALID_UPGRADE', 'Cannot pick upgrade outside an active match.');
      return;
    }

    if (
      typeof msg.optionIndex !== 'number' ||
      !Number.isInteger(msg.optionIndex) ||
      (msg.optionIndex !== 0 && msg.optionIndex !== 1 && msg.optionIndex !== 2)
    ) {
      this.sendError(conn, 'INVALID_UPGRADE', 'Invalid upgrade option index.');
      return;
    }

    const result = room.sim.pickUpgrade(conn.id, msg.optionIndex);
    if (!result.ok) {
      this.sendError(conn, 'INVALID_UPGRADE', result.error ?? 'Invalid upgrade selection.');
    }
  }

  private handleRematch(conn: RoomConnection): void {
    const context = this.getPlayerRoom(conn);
    if (!context) return;
    const { room } = context;

    if (room.hostId !== conn.id) {
      this.sendError(conn, 'NOT_HOST', 'Only the host can start a rematch.');
      return;
    }

    this.stopRoomTimer(room);
    room.sim = null;
    room.phase = 'lobby';
    for (const p of room.players) {
      p.ready = false;
    }
    this.broadcastRoomState(room);
  }

  private tickRoom(room: Room): void {
    if (!room.sim || room.phase !== 'playing') {
      return;
    }
    room.sim.step(FIXED_DT);
    const now = Date.now();
    for (const p of room.players) {
      p.conn.send(room.sim.buildSnapshot(p.id, now));
    }

    if (room.sim.isMatchOver()) {
      const matchOver = room.sim.getMatchOverMessage();
      room.phase = 'ended';
      this.stopRoomTimer(room);
      if (matchOver) {
        let leaderboardUpdated = matchOver.leaderboardUpdated;
        if (this.leaderboardDb) {
          if (matchOver.mode === 'coop') {
            leaderboardUpdated = this.leaderboardDb.recordCoopMatch(matchOver.summary);
          } else {
            leaderboardUpdated = this.leaderboardDb.recordBrMatch(
              matchOver.summary,
              matchOver.winnerId,
            );
          }
        }
        const payload =
          leaderboardUpdated === matchOver.leaderboardUpdated
            ? matchOver
            : { ...matchOver, leaderboardUpdated };
        for (const p of room.players) {
          p.conn.send(payload);
        }
      }
    }
  }

  private broadcastRoomState(room: Room): void {
    const lobbyPlayers: LobbyPlayerState[] = room.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      weaponId: p.weaponId,
      ready: p.ready,
      isHost: p.id === room.hostId,
      isBot: false,
    }));

    for (const p of room.players) {
      p.conn.send({
        type: 'room_state',
        roomCode: room.code,
        hostId: room.hostId,
        localPlayerId: p.id,
        phase: room.phase,
        settings: { ...room.settings },
        players: lobbyPlayers,
      });
    }
  }

  private getPlayerRoom(
    conn: RoomConnection,
  ): { room: Room; player: RoomPlayer } | null {
    const roomCode = this.playerToRoom.get(conn.id);
    if (roomCode === undefined) {
      this.sendError(conn, 'NOT_IN_ROOM', 'You are not currently in a room.');
      return null;
    }

    const room = this.rooms.get(roomCode);
    if (!room) {
      this.playerToRoom.delete(conn.id);
      this.sendError(conn, 'NOT_IN_ROOM', 'Room no longer exists.');
      return null;
    }

    const player = room.players.find((p) => p.id === conn.id);
    if (!player) {
      this.playerToRoom.delete(conn.id);
      this.sendError(conn, 'NOT_IN_ROOM', 'Player not found in room.');
      return null;
    }

    return { room, player };
  }

  private generateUniqueRoomCode(): string {
    let code = this.roomCodeGenerator();
    let attempts = 0;
    while (this.rooms.has(code) && attempts < 100) {
      code = defaultRoomCodeGenerator();
      attempts += 1;
    }
    return code;
  }

  private stopRoomTimer(room: Room): void {
    if (room.tickTimer !== null) {
      clearInterval(room.tickTimer);
      room.tickTimer = null;
    }
  }

  private sendError(
    conn: RoomConnection,
    code: ErrorCode,
    message: string,
  ): void {
    conn.send({
      type: 'error',
      code,
      message,
    });
  }
}
