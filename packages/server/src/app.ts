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

  if (typeof parsed !== 'object' || parsed === null) {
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
  app.use(express.json());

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
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (socket: WebSocket) => {
    const connId = randomUUID();
    const conn: RoomConnection = {
      id: connId,
      send: (message: ServerMessage) => {
        sendWsMessage(socket, message);
      },
    };

    socket.on('message', (data: RawData) => {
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
    });

    socket.on('close', () => {
      roomManager.handleDisconnect(connId);
    });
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
