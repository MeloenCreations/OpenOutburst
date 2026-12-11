export interface WsRateLimiterOptions {
  /** Maximum token capacity in the bucket (default: 120) */
  capacity?: number;
  /** Token refill rate in tokens per second (default: 90) */
  refillPerSec?: number;
  /** Rate-limit violations allowed before flagging abusive disconnect (default: 40) */
  maxViolations?: number;
  /** Minimum interval between rate-limit warnings in ms (default: 1000) */
  warnIntervalMs?: number;
}

export interface WsRateLimitResult {
  allowed: boolean;
  shouldDisconnect: boolean;
  shouldWarn: boolean;
}

const DEFAULT_CAPACITY = 120;
const DEFAULT_REFILL_PER_SEC = 90;
const DEFAULT_MAX_VIOLATIONS = 40;
const DEFAULT_WARN_INTERVAL_MS = 1000;

/**
 * Lightweight zero-dependency per-connection token-bucket rate limiter for WebSocket frames.
 */
export class WsRateLimiter {
  private readonly capacity: number;
  private readonly refillPerSec: number;
  private readonly maxViolations: number;
  private readonly warnIntervalMs: number;

  private tokens: number;
  private lastRefillMs: number | null = null;
  private lastWarnMs = -Infinity;
  private violations = 0;

  constructor(options: WsRateLimiterOptions = {}) {
    this.capacity =
      typeof options.capacity === 'number' &&
      Number.isFinite(options.capacity) &&
      options.capacity > 0
        ? options.capacity
        : DEFAULT_CAPACITY;
    this.refillPerSec =
      typeof options.refillPerSec === 'number' &&
      Number.isFinite(options.refillPerSec) &&
      options.refillPerSec >= 0
        ? options.refillPerSec
        : DEFAULT_REFILL_PER_SEC;
    this.maxViolations =
      typeof options.maxViolations === 'number' &&
      Number.isFinite(options.maxViolations) &&
      options.maxViolations >= 1
        ? Math.trunc(options.maxViolations)
        : DEFAULT_MAX_VIOLATIONS;
    this.warnIntervalMs =
      typeof options.warnIntervalMs === 'number' &&
      Number.isFinite(options.warnIntervalMs) &&
      options.warnIntervalMs >= 0
        ? options.warnIntervalMs
        : DEFAULT_WARN_INTERVAL_MS;

    this.tokens = this.capacity;
  }

  public consume(nowMs: number = Date.now()): WsRateLimitResult {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();

    if (this.lastRefillMs === null) {
      this.lastRefillMs = now;
    } else if (now > this.lastRefillMs) {
      const elapsedSec = (now - this.lastRefillMs) / 1000;
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSec);
      this.lastRefillMs = now;

      // Gradually forgive prior minor spikes once the bucket recovers to full capacity.
      if (this.tokens >= this.capacity && this.violations > 0) {
        this.violations = 0;
      }
    }

    if (this.tokens >= 1) {
      this.tokens -= 1;
      return {
        allowed: true,
        shouldDisconnect: false,
        shouldWarn: false,
      };
    }

    this.violations += 1;
    const shouldDisconnect = this.violations > this.maxViolations;
    let shouldWarn = false;

    if (!shouldDisconnect && now - this.lastWarnMs >= this.warnIntervalMs) {
      shouldWarn = true;
      this.lastWarnMs = now;
    }

    return {
      allowed: false,
      shouldDisconnect,
      shouldWarn,
    };
  }

  public getViolations(): number {
    return this.violations;
  }

  public getTokens(): number {
    return this.tokens;
  }
}
