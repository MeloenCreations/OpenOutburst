import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_NICKNAME_LENGTH,
  MAX_PLAYERS_PER_ROOM,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TICK_RATE,
  generateMap,
  type ErrorMessage,
  type MatchStartMessage,
  type RoomStateMessage,
  type ServerMessage,
  type SnapshotMessage,
} from '@openoutburst/shared';
import { RoomManager, type RoomConnection } from './RoomManager.js';

interface MockConnection extends RoomConnection {
  readonly messages: ServerMessage[];
  lastOfType<T extends ServerMessage['type']>(
    type: T,
  ): Extract<ServerMessage, { type: T }> | undefined;
  allOfType<T extends ServerMessage['type']>(
    type: T,
  ): Array<Extract<ServerMessage, { type: T }>>;
}

function createMockConnection(id: string): MockConnection {
  const messages: ServerMessage[] = [];
  return {
    id,
    messages,
    send(msg: ServerMessage) {
      messages.push(msg);
    },
    lastOfType<T extends ServerMessage['type']>(type: T) {
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg && msg.type === type) {
          return msg as Extract<ServerMessage, { type: T }>;
        }
      }
      return undefined;
    },
    allOfType<T extends ServerMessage['type']>(type: T) {
      return messages.filter((m) => m.type === type) as Array<
        Extract<ServerMessage, { type: T }>
      >;
    },
  };
}

describe('RoomManager', () => {
  const managers: RoomManager[] = [];

  function createManager(seed = 4242): RoomManager {
    const mgr = new RoomManager({ seedGenerator: () => seed });
    managers.push(mgr);
    return mgr;
  }

  afterEach(() => {
    vi.useRealTimers();
    for (const mgr of managers) {
      mgr.disposeAll();
    }
    managers.length = 0;
  });

  it('creates a room with a valid 5-char code, assigns host, and sanitizes nickname', () => {
    const mgr = createManager();
    const host = createMockConnection('c1');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: '  <script>LongNicknameExceedingLimit</script>  ',
      mode: 'coop',
      difficulty: 'hard',
      botCount: 0,
      weaponId: 'pulse_ar',
    });

    expect(mgr.getRoomCount()).toBe(1);
    expect(mgr.getPlayerCount()).toBe(1);

    const state = host.lastOfType('room_state') as RoomStateMessage;
    expect(state).toBeDefined();
    expect(state.roomCode).toHaveLength(ROOM_CODE_LENGTH);
    for (const ch of state.roomCode) {
      expect(ROOM_CODE_ALPHABET.includes(ch)).toBe(true);
    }
    expect(state.hostId).toBe('c1');
    expect(state.localPlayerId).toBe('c1');
    expect(state.phase).toBe('lobby');
    expect(state.settings).toEqual({ mode: 'coop', difficulty: 'hard', botCount: 0 });
    expect(state.players).toHaveLength(1);
    expect(state.players[0]!.isHost).toBe(true);
    expect(state.players[0]!.nickname.length).toBeLessThanOrEqual(MAX_NICKNAME_LENGTH);
    expect(state.players[0]!.nickname).not.toContain('<');
    expect(state.players[0]!.nickname).not.toContain('>');
  });

  it('joins by case-insensitive code, rejects unknown rooms, and enforces 12-player room capacity', () => {
    const mgr = createManager();
    const host = createMockConnection('p0');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'br',
      difficulty: 'normal',
      botCount: 4,
      weaponId: 'breacher_shotgun',
    });

    const roomCode = host.lastOfType('room_state')!.roomCode;

    // Unknown room
    const outsider = createMockConnection('bad');
    mgr.handleMessage(outsider, {
      type: 'join_room',
      roomCode: 'ZZZZZ',
      nickname: 'Lost',
      weaponId: 'pulse_ar',
    });
    expect((outsider.lastOfType('error') as ErrorMessage).code).toBe('ROOM_NOT_FOUND');

    // Join using lowercase + whitespace/dashes
    const joiner = createMockConnection('p1');
    mgr.handleMessage(joiner, {
      type: 'join_room',
      roomCode: ` ${roomCode.toLowerCase()} `,
      nickname: 'Buddy',
      weaponId: 'rail_lance',
    });
    expect(joiner.lastOfType('room_state')!.players).toHaveLength(2);
    expect(joiner.lastOfType('room_state')!.localPlayerId).toBe('p1');

    // Fill remaining 10 slots up to MAX_PLAYERS_PER_ROOM (12)
    for (let i = 2; i < MAX_PLAYERS_PER_ROOM; i++) {
      const c = createMockConnection(`p${i}`);
      mgr.handleMessage(c, {
        type: 'join_room',
        roomCode,
        nickname: `Player${i}`,
        weaponId: 'cryo_plasma',
      });
    }
    expect(mgr.getPlayerCount()).toBe(MAX_PLAYERS_PER_ROOM);

    // 13th player rejected with ROOM_FULL
    const extra = createMockConnection('p12');
    mgr.handleMessage(extra, {
      type: 'join_room',
      roomCode,
      nickname: 'Overflow',
      weaponId: 'pulse_ar',
    });
    expect((extra.lastOfType('error') as ErrorMessage).code).toBe('ROOM_FULL');
    expect(mgr.getPlayerCount()).toBe(MAX_PLAYERS_PER_ROOM);
  });

  it('allows player weapon/ready updates and enforces host-only room settings (NOT_HOST)', () => {
    const mgr = createManager();
    const host = createMockConnection('host');
    const guest = createMockConnection('guest');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const roomCode = host.lastOfType('room_state')!.roomCode;

    mgr.handleMessage(guest, {
      type: 'join_room',
      roomCode,
      nickname: 'Guest',
      weaponId: 'pulse_ar',
    });

    // Guest updates own weapon & ready
    mgr.handleMessage(guest, {
      type: 'lobby_update',
      weaponId: 'cryo_plasma',
      ready: true,
    });
    let state = host.lastOfType('room_state')!;
    const guestState = state.players.find((p) => p.id === 'guest')!;
    expect(guestState.weaponId).toBe('cryo_plasma');
    expect(guestState.ready).toBe(true);

    // Guest tries to change room settings -> NOT_HOST
    mgr.handleMessage(guest, {
      type: 'lobby_update',
      mode: 'br',
      difficulty: 'nightmare',
    });
    expect((guest.lastOfType('error') as ErrorMessage).code).toBe('NOT_HOST');
    expect(host.lastOfType('room_state')!.settings.mode).toBe('coop');

    // Host updates room settings
    mgr.handleMessage(host, {
      type: 'lobby_update',
      mode: 'br',
      difficulty: 'nightmare',
      botCount: 6,
    });
    state = guest.lastOfType('room_state')!;
    expect(state.settings).toEqual({
      mode: 'br',
      difficulty: 'nightmare',
      botCount: 6,
    });
  });

  it('migrates host on disconnect and destroys room when last player disconnects', () => {
    const mgr = createManager();
    const host = createMockConnection('host');
    const guest = createMockConnection('guest');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const roomCode = host.lastOfType('room_state')!.roomCode;

    mgr.handleMessage(guest, {
      type: 'join_room',
      roomCode,
      nickname: 'Guest',
      weaponId: 'rail_lance',
    });

    mgr.handleDisconnect('host');
    expect(mgr.getRoomCount()).toBe(1);
    expect(mgr.getPlayerCount()).toBe(1);

    const updated = guest.lastOfType('room_state')!;
    expect(updated.hostId).toBe('guest');
    expect(updated.players).toHaveLength(1);
    expect(updated.players[0]!.isHost).toBe(true);

    mgr.handleDisconnect('guest');
    expect(mgr.getRoomCount()).toBe(0);
    expect(mgr.getPlayerCount()).toBe(0);
    expect(mgr.getRoom(roomCode)).toBeUndefined();
  });

  it('starts match with deterministic map, allows Co-op late joiners as spectators, streams 30Hz snapshots, and resets on rematch', () => {
    vi.useFakeTimers();
    const mgr = createManager(9876);
    const host = createMockConnection('host');
    const guest = createMockConnection('guest');
    const late = createMockConnection('late');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Host',
      mode: 'coop',
      difficulty: 'hard',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const roomCode = host.lastOfType('room_state')!.roomCode;

    mgr.handleMessage(guest, {
      type: 'join_room',
      roomCode,
      nickname: 'Guest',
      weaponId: 'breacher_shotgun',
    });
    mgr.handleMessage(guest, { type: 'lobby_update', ready: true });

    // Non-host cannot start match
    mgr.handleMessage(guest, { type: 'start_match' });
    expect((guest.lastOfType('error') as ErrorMessage).code).toBe('NOT_HOST');

    // Host starts match
    mgr.handleMessage(host, { type: 'start_match' });

    const expectedMap = generateMap(9876);
    const hostStart = host.lastOfType('match_start') as MatchStartMessage;
    const guestStart = guest.lastOfType('match_start') as MatchStartMessage;

    expect(hostStart).toBeDefined();
    expect(hostStart.seed).toBe(9876);
    expect(hostStart.localPlayerId).toBe('host');
    expect(hostStart.obstacles).toEqual(expectedMap.obstacles);
    expect(hostStart.hazards).toEqual(expectedMap.hazards);
    expect(guestStart.localPlayerId).toBe('guest');

    // Co-op late joiner receives match_start immediately and joins as spectator
    mgr.handleMessage(late, {
      type: 'join_room',
      roomCode,
      nickname: 'Late',
      weaponId: 'pulse_ar',
    });
    const lateStart = late.lastOfType('match_start') as MatchStartMessage;
    expect(lateStart).toBeDefined();
    expect(lateStart.localPlayerId).toBe('late');
    expect(late.lastOfType('error')).toBeUndefined();

    // Queue input & advance fake timers for 2 ticks
    mgr.handleMessage(host, {
      type: 'input',
      seq: 7,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
      dashPressed: false,
    });

    vi.advanceTimersByTime(Math.ceil((1000 / TICK_RATE) * 2) + 5);

    const hostSnaps = host.allOfType('snapshot') as SnapshotMessage[];
    expect(hostSnaps.length).toBeGreaterThanOrEqual(2);
    const latestSnap = hostSnaps[hostSnaps.length - 1]!;
    expect(latestSnap.lastSeq).toBe(7);
    expect(latestSnap.players).toHaveLength(3);
    expect(latestSnap.players.find((p) => p.id === 'late')!.lifeState).toBe('spectating');

    // Non-host cannot trigger rematch
    mgr.handleMessage(guest, { type: 'rematch' });
    expect((guest.lastOfType('error') as ErrorMessage).code).toBe('NOT_HOST');

    // Host triggers rematch -> stops interval, returns to lobby, resets ready flags
    mgr.handleMessage(host, { type: 'rematch' });
    const lobbyAfter = guest.lastOfType('room_state')!;
    expect(lobbyAfter.phase).toBe('lobby');
    expect(lobbyAfter.players.every((p) => p.ready === false)).toBe(true);

    const snapCountAfterRematch = host.allOfType('snapshot').length;
    vi.advanceTimersByTime(200);
    expect(host.allOfType('snapshot').length).toBe(snapCountAfterRematch);
  });

  it('blocks late joiners in Battle Royale and broadcasts match_over + allows rematch from ended phase', () => {
    vi.useFakeTimers();
    const mgr = createManager(5555);
    const brHost = createMockConnection('brHost');
    const brLate = createMockConnection('brLate');

    mgr.handleMessage(brHost, {
      type: 'create_room',
      nickname: 'BRHost',
      mode: 'br',
      difficulty: 'normal',
      botCount: 2,
      weaponId: 'pulse_ar',
    });
    const brCode = brHost.lastOfType('room_state')!.roomCode;
    mgr.handleMessage(brHost, { type: 'start_match' });

    mgr.handleMessage(brLate, {
      type: 'join_room',
      roomCode: brCode,
      nickname: 'BRLate',
      weaponId: 'pulse_ar',
    });
    expect((brLate.lastOfType('error') as ErrorMessage).code).toBe('MATCH_IN_PROGRESS');

    // Co-op full team wipe broadcasts match_over and transitions room to ended
    const coopHost = createMockConnection('coopHost');
    mgr.handleMessage(coopHost, {
      type: 'create_room',
      nickname: 'CoopHost',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const coopCode = coopHost.lastOfType('room_state')!.roomCode;
    mgr.handleMessage(coopHost, { type: 'start_match' });

    const room = mgr.getRoom(coopCode)!;
    const player = room.sim!.getPlayer('coopHost')!;
    player.hp = 1;
    // Spawn a zombie right on top of the solo player so next tick downs them -> team wipe
    room.sim!.spawnZombie('shambler', player.x, player.y);

    vi.advanceTimersByTime(Math.ceil(1000 / TICK_RATE) + 5);

    expect(room.phase).toBe('ended');
    const matchOver = coopHost.lastOfType('match_over');
    expect(matchOver).toBeDefined();
    expect(matchOver!.mode).toBe('coop');
    expect(matchOver!.victory).toBe(false);

    // Late joiner rejected once match has ended
    const afterEnd = createMockConnection('afterEnd');
    mgr.handleMessage(afterEnd, {
      type: 'join_room',
      roomCode: coopCode,
      nickname: 'TooLate',
      weaponId: 'pulse_ar',
    });
    expect((afterEnd.lastOfType('error') as ErrorMessage).code).toBe('MATCH_IN_PROGRESS');

    // Host can trigger rematch from ended phase
    mgr.handleMessage(coopHost, { type: 'rematch' });
    expect(room.phase).toBe('lobby');
    expect(coopHost.lastOfType('room_state')!.phase).toBe('lobby');
  });

  it('clears match tick interval cleanly when last player disconnects mid-match', () => {
    vi.useFakeTimers();
    const mgr = createManager(1111);
    const host = createMockConnection('host');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Solo',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    mgr.handleMessage(host, { type: 'start_match' });

    vi.advanceTimersByTime(100);
    const countBefore = host.allOfType('snapshot').length;
    expect(countBefore).toBeGreaterThan(0);

    mgr.handleDisconnect('host');
    expect(mgr.getRoomCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(500);
    expect(host.allOfType('snapshot').length).toBe(countBefore);
  });

  it('responds to ping with pong', () => {
    const mgr = createManager();
    const conn = createMockConnection('c1');
    mgr.handleMessage(conn, { type: 'ping', t: 12345 });
    const pong = conn.lastOfType('pong');
    expect(pong).toBeDefined();
    expect(pong!.t).toBe(12345);
    expect(typeof pong!.serverTime).toBe('number');
  });

  it('sanitizes XSS/HTML payloads in nicknames and clamps botCount to 0..11', () => {
    const mgr = createManager();
    const host = createMockConnection('xss-host');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: '<script>alert(1)</script>"\'`&\u0000\u001f',
      mode: 'br',
      difficulty: 'normal',
      botCount: 99,
      weaponId: 'pulse_ar',
    });

    const state = host.lastOfType('room_state')!;
    const nick = state.players[0]!.nickname;
    expect(nick).not.toContain('<');
    expect(nick).not.toContain('>');
    expect(nick).not.toContain('"');
    expect(nick).not.toContain("'");
    expect(nick).not.toContain('`');
    expect(nick).not.toContain('&');
    expect(nick).not.toContain('<script>');
    expect(nick.length).toBeLessThanOrEqual(MAX_NICKNAME_LENGTH);
    expect(state.settings.botCount).toBe(11);

    mgr.handleMessage(host, {
      type: 'lobby_update',
      botCount: -5,
    });
    expect(host.lastOfType('room_state')!.settings.botCount).toBe(0);

    mgr.handleMessage(host, {
      type: 'lobby_update',
      botCount: Number.NaN,
    });
    expect(host.lastOfType('room_state')!.settings.botCount).toBe(0);
  });

  it('rejects malformed input frames and invalid upgrade indices without poisoning simulation state', () => {
    const mgr = createManager(777);
    const host = createMockConnection('h1');

    mgr.handleMessage(host, {
      type: 'create_room',
      nickname: 'Validator',
      mode: 'coop',
      difficulty: 'normal',
      botCount: 0,
      weaponId: 'pulse_ar',
    });
    const code = host.lastOfType('room_state')!.roomCode;
    mgr.handleMessage(host, { type: 'start_match' });
    const room = mgr.getRoom(code)!;
    const sim = room.sim!;
    const player = sim.getPlayer('h1')!;

    // Malformed NaN / Infinity / non-numeric input
    mgr.handleMessage(host, {
      type: 'input',
      seq: Number.NaN,
      moveX: Number.POSITIVE_INFINITY,
      moveY: Number.NaN,
      aimAngle: Number.NaN,
      firing: 'true' as unknown as boolean,
      dashPressed: 1 as unknown as boolean,
    });
    expect((host.lastOfType('error') as ErrorMessage).code).toBe('INVALID_MESSAGE');

    // Out-of-range finite moveX/moveY should clamp safely to [-1, 1]
    mgr.handleMessage(host, {
      type: 'input',
      seq: 2.9,
      moveX: 50,
      moveY: -50,
      aimAngle: 0.5,
      firing: false,
      dashPressed: false,
    });
    sim.step(1 / TICK_RATE);

    expect(Number.isFinite(player.x)).toBe(true);
    expect(Number.isFinite(player.y)).toBe(true);
    expect(Number.isFinite(player.aimAngle)).toBe(true);
    expect(player.lastProcessedSeq).toBe(2);

    // Grant an upgrade offer, then test invalid optionIndex values
    sim.grantXp('h1', 100);
    for (const badIdx of [-1, 3, 0.5, Number.NaN, '0'] as unknown[]) {
      mgr.handleMessage(host, {
        type: 'pick_upgrade',
        optionIndex: badIdx as 0 | 1 | 2,
      });
      expect((host.lastOfType('error') as ErrorMessage).code).toBe('INVALID_UPGRADE');
    }
    expect(player.upgradeQueue).toHaveLength(1);
  });
});
