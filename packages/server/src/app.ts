import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  TICK_RATE,
  generateMap,
  isClientMessageType,
  isDifficulty,
  type ClientMessage,
  type Difficulty,
  type ServerMessage,
} from '@openoutburst/shared';
import { LeaderboardDatabase } from './db/Database.js';
import { RoomManager, type RoomConnection } from './room/RoomManager.js';
import { WsRateLimiter } from './security/WsRateLimiter.js';

export interface ServerAppOptions {
  dbPath?: string;
}

export interface ServerApp {
  app: Express;
  server: Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  db: LeaderboardDatabase;
}

const DEFAULT_PREVIEW_SEED = 1337;
const MAX_WS_PAYLOAD_BYTES = 16 * 1024;

function sendWsMessage(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function parseClientMessage(raw: RawData): ClientMessage | null {
  let text: string;
  if (typeof raw === 'string') {
    text = raw;
  } else if (Buffer.isBuffer(raw)) {
    text = raw.toString('utf8');
  } else if (Array.isArray(raw)) {
    text = Buffer.concat(raw).toString('utf8');
  } else {
    text = Buffer.from(raw).toString('utf8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const candidate = parsed as { type?: unknown };
  if (!isClientMessageType(candidate.type)) {
    return null;
  }

  return parsed as ClientMessage;
}

export function createServerApp(options: ServerAppOptions = {}): ServerApp {
  const app = express();
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'",
    );
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const dbPath = options.dbPath ?? process.env.DB_PATH ?? './data/openoutburst.db';
  const db = new LeaderboardDatabase(dbPath);
  const roomManager = new RoomManager({ leaderboardDb: db });

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      rooms: roomManager.getRoomCount(),
      players: roomManager.getPlayerCount(),
      tickRate: TICK_RATE,
    });
  });

  app.get('/api/map-preview', (req: Request, res: Response) => {
    const rawSeed = typeof req.query.seed === 'string' ? Number(req.query.seed) : DEFAULT_PREVIEW_SEED;
    const seed = Number.isFinite(rawSeed) ? Math.trunc(rawSeed) : DEFAULT_PREVIEW_SEED;
    const map = generateMap(seed);
    res.status(200).json(map);
  });

  app.get('/api/leaderboard/coop', (req: Request, res: Response) => {
    const rawDifficulty =
      typeof req.query.difficulty === 'string' ? req.query.difficulty : 'all';
    const difficulty: 'all' | Difficulty =
      rawDifficulty === 'all' || isDifficulty(rawDifficulty) ? rawDifficulty : 'all';
    const rawLimit =
      typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const entries = db.getCoopLeaderboard({ difficulty, limit: rawLimit });
    res.status(200).json({ entries });
  });

  app.get('/api/leaderboard/br', (req: Request, res: Response) => {
    const rawLimit =
      typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const entries = db.getBrLeaderboard({ limit: rawLimit });
    res.status(200).json({ entries });
  });

  if (process.env.NODE_ENV === 'production') {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const clientDistDir = path.resolve(currentDir, '../../client/dist');

    if (fs.existsSync(clientDistDir)) {
      app.use(express.static(clientDistDir));
      app.use((req: Request, res: Response, next: NextFunction) => {
        if (
          req.method !== 'GET' ||
          req.path.startsWith('/api/') ||
          req.path === '/health' ||
          req.path === '/ws'
        ) {
          next();
          return;
        }
        res.sendFile(path.join(clientDistDir, 'index.html'));
      });
    }
  }

  const server = createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  wss.on('connection', (socket: WebSocket) => {
    const connId = randomUUID();
    const rateLimiter = new WsRateLimiter();
    let cleanedUp = false;
    const conn: RoomConnection = {
      id: connId,
      send: (message: ServerMessage) => {
        sendWsMessage(socket, message);
      },
    };

    const cleanup = (): void => {
      if (cleanedUp) return;
      cleanedUp = true;
      socket.off('message', onMessage);
      socket.off('close', onClose);
      socket.off('error', onError);
      roomManager.handleDisconnect(connId);
    };

    const onMessage = (data: RawData): void => {
      if (cleanedUp) return;

      const limit = rateLimiter.consume();
      if (!limit.allowed) {
        if (limit.shouldWarn) {
          conn.send({
            type: 'error',
            code: 'RATE_LIMITED',
            message: 'Too many messages. Slow down.',
          });
        }
        if (limit.shouldDisconnect) {
          socket.off('message', onMessage);
          socket.close(1008, 'Rate limit exceeded');
        }
        return;
      }

      const msg = parseClientMessage(data);
      if (!msg) {
        conn.send({
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Malformed or unknown client message.',
        });
        return;
      }

      roomManager.handleMessage(conn, msg);
    };

    const onClose = (): void => {
      cleanup();
    };

    const onError = (): void => {
      cleanup();
    };

    socket.on('message', onMessage);
    socket.on('close', onClose);
    socket.on('error', onError);
  });

  wss.on('close', () => {
    roomManager.disposeAll();
    db.close();
  });

  server.on('close', () => {
    roomManager.disposeAll();
    db.close();
  });

  return { app, server, wss, roomManager, db };
}
