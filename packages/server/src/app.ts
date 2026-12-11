import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  TICK_RATE,
  generateMap,
  isClientMessageType,
  type ClientMessage,
  type ServerMessage,
} from '@openoutburst/shared';

export interface ServerApp {
  app: Express;
  server: Server;
  wss: WebSocketServer;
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

export function createServerApp(): ServerApp {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      rooms: 0,
      players: 0,
      tickRate: TICK_RATE,
    });
  });

  app.get('/api/map-preview', (req: Request, res: Response) => {
    const rawSeed = typeof req.query.seed === 'string' ? Number(req.query.seed) : DEFAULT_PREVIEW_SEED;
    const seed = Number.isFinite(rawSeed) ? Math.trunc(rawSeed) : DEFAULT_PREVIEW_SEED;
    const map = generateMap(seed);
    res.status(200).json(map);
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
    socket.on('message', (data: RawData) => {
      const msg = parseClientMessage(data);
      if (!msg) {
        sendWsMessage(socket, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Malformed or unknown client message.',
        });
        return;
      }

      if (msg.type === 'ping') {
        const t = typeof msg.t === 'number' && Number.isFinite(msg.t) ? msg.t : Date.now();
        sendWsMessage(socket, {
          type: 'pong',
          t,
          serverTime: Date.now(),
        });
        return;
      }

      sendWsMessage(socket, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: `Message type '${msg.type}' is not enabled in Milestone 1.1.`,
      });
    });
  });

  return { app, server, wss };
}
