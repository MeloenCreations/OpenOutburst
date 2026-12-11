import type {
  ClientMessage,
  ErrorMessage,
  MatchOverMessage,
  MatchStartMessage,
  RoomStateMessage,
  ServerMessage,
  SnapshotMessage,
  UpgradeOfferMessage,
} from '@openoutburst/shared';

export interface NetworkEvents {
  onOpen?: () => void;
  onClose?: () => void;
  onRoomState?: (msg: RoomStateMessage) => void;
  onMatchStart?: (msg: MatchStartMessage) => void;
  onSnapshot?: (msg: SnapshotMessage) => void;
  onUpgradeOffer?: (msg: UpgradeOfferMessage) => void;
  onMatchOver?: (msg: MatchOverMessage) => void;
  onError?: (msg: ErrorMessage) => void;
  onLatency?: (ms: number) => void;
}

const PING_INTERVAL_MS = 3000;
const BASE_RECONNECT_DELAY_MS = 600;
const MAX_RECONNECT_DELAY_MS = 5000;

export class NetworkClient {
  private readonly events: NetworkEvents;
  private ws: WebSocket | null = null;
  private shouldReconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;

  constructor(events: NetworkEvents) {
    this.events = events;
  }

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  connect(): void {
    this.shouldReconnect = true;
    if (
      this.ws !== null &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.clearReconnectTimer();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) {
        return;
      }
      this.reconnectAttempt = 0;
      this.startPingLoop();
      this.send({ type: 'ping', t: performance.now() });
      this.events.onOpen?.();
    });

    socket.addEventListener('message', (event) => {
      if (this.ws !== socket || typeof event.data !== 'string') {
        return;
      }
      this.handleRawMessage(event.data);
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      this.stopPingLoop();
      this.events.onClose?.();
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    });
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.stopPingLoop();

    if (this.ws !== null) {
      const socket = this.ws;
      this.ws = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close();
      }
      this.events.onClose?.();
    }
  }

  send(msg: ClientMessage): boolean {
    if (this.ws === null || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  private handleRawMessage(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
      return;
    }

    const msg = parsed as ServerMessage;
    switch (msg.type) {
      case 'pong': {
        const rtt = Math.max(0, performance.now() - msg.t);
        this.events.onLatency?.(Math.round(rtt));
        break;
      }
      case 'room_state':
        this.events.onRoomState?.(msg);
        break;
      case 'match_start':
        this.events.onMatchStart?.(msg);
        break;
      case 'snapshot':
        this.events.onSnapshot?.(msg);
        break;
      case 'upgrade_offer':
        this.events.onUpgradeOffer?.(msg);
        break;
      case 'match_over':
        this.events.onMatchOver?.(msg);
        break;
      case 'error':
        this.events.onError?.(msg);
        break;
      default:
        break;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.isConnected) {
        this.send({ type: 'ping', t: performance.now() });
      }
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delayMs = Math.min(
      MAX_RECONNECT_DELAY_MS,
      Math.round(BASE_RECONNECT_DELAY_MS * Math.pow(1.5, this.reconnectAttempt)),
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect) {
        this.connect();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
