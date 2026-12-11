import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMessage } from '@openoutburst/shared';
import { createServerApp, type ServerApp } from '../app.js';
import { WsRateLimiter } from './WsRateLimiter.js';

describe('WsRateLimiter', () => {
  it('allows sustained 30Hz-40Hz gameplay traffic without throttling', () => {
    const limiter = new WsRateLimiter();
    let t = 1000;

    // 40 messages/sec (25ms interval) for 10 seconds = 400 messages
    for (let i = 0; i < 400; i++) {
      const res = limiter.consume(t);
      expect(res).toEqual({
        allowed: true,
        shouldDisconnect: false,
        shouldWarn: false,
      });
      t += 25;
    }
    expect(limiter.getViolations()).toBe(0);
  });

  it('rejects burst spam above capacity and throttles warnings to at most once per second', () => {
    const limiter = new WsRateLimiter({
      capacity: 120,
      refillPerSec: 90,
      maxViolations: 40,
      warnIntervalMs: 1000,
    });

    // Drain initial capacity of 120 tokens at t=1000
    for (let i = 0; i < 120; i++) {
      expect(limiter.consume(1000).allowed).toBe(true);
    }

    // First violation at t=1000 should warn once
    const v1 = limiter.consume(1000);
    expect(v1).toEqual({
      allowed: false,
      shouldDisconnect: false,
      shouldWarn: true,
    });

    // Next 10 violations 1ms apart (0.09 tokens/ms < 1 token) should NOT emit warnings
    for (let i = 0; i < 10; i++) {
      const v = limiter.consume(1001 + i);
      expect(v.allowed).toBe(false);
      expect(v.shouldDisconnect).toBe(false);
      expect(v.shouldWarn).toBe(false);
    }

    // At t=2000 (>= 1000ms after t=1000), warning can fire again (note: 800ms elapsed since t=1200 refilled 72 tokens)
    const afterCooldown = new WsRateLimiter({
      capacity: 10,
      refillPerSec: 0,
      maxViolations: 40,
      warnIntervalMs: 1000,
    });
    for (let i = 0; i < 10; i++) {
      expect(afterCooldown.consume(1000).allowed).toBe(true);
    }
    expect(afterCooldown.consume(1000).shouldWarn).toBe(true);
    expect(afterCooldown.consume(1500).shouldWarn).toBe(false);
    expect(afterCooldown.consume(2000).shouldWarn).toBe(true);
  });

  it('flags shouldDisconnect when sustained flooding exceeds maxViolations', () => {
    const limiter = new WsRateLimiter({
      capacity: 120,
      refillPerSec: 90,
      maxViolations: 40,
    });

    // Consume all 120 burst tokens
    for (let i = 0; i < 120; i++) {
      expect(limiter.consume(5000).allowed).toBe(true);
    }

    // First 40 violations drop frames without disconnecting
    for (let i = 1; i <= 40; i++) {
      const res = limiter.consume(5000);
      expect(res.allowed).toBe(false);
      expect(res.shouldDisconnect).toBe(false);
    }

    // 41st violation exceeds maxViolations (40) -> disconnect
    const fatal = limiter.consume(5000);
    expect(fatal.allowed).toBe(false);
    expect(fatal.shouldDisconnect).toBe(true);
  });

  it('refills tokens over time, forgives violations after full recovery, and ignores clock skew', () => {
    const limiter = new WsRateLimiter({
      capacity: 20,
      refillPerSec: 20,
      maxViolations: 5,
    });

    for (let i = 0; i < 20; i++) {
      expect(limiter.consume(1000).allowed).toBe(true);
    }
    // 2 violations
    expect(limiter.consume(1000).allowed).toBe(false);
    expect(limiter.consume(1000).allowed).toBe(false);
    expect(limiter.getViolations()).toBe(2);

    // Clock going backwards should not add/subtract tokens abnormally
    expect(limiter.consume(900).allowed).toBe(false);
    expect(Number.isFinite(limiter.getTokens())).toBe(true);

    // Wait 1 full second -> refills all 20 tokens and resets violations
    const recovered = limiter.consume(2000);
    expect(recovered.allowed).toBe(true);
    expect(limiter.getViolations()).toBe(0);
  });
});

describe('ServerApp HTTP & WebSocket hardening', () => {
  let serverApp: ServerApp | null = null;

  afterEach(async () => {
    if (serverApp) {
      const target = serverApp;
      serverApp = null;
      await new Promise<void>((resolve) => {
        target.wss.close(() => {
          target.server.close(() => resolve());
        });
      });
      target.db.close();
    }
  });

  it('sets security headers, enforces 16kb JSON limit, and rate-limits/disconnects WS flooders', async () => {
    serverApp = createServerApp({ dbPath: ':memory:' });
    await new Promise<void>((resolve) => {
      serverApp!.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = serverApp.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(healthRes.headers.get('referrer-policy')).toBe('no-referrer');

    // Oversized JSON body (>16kb) is rejected
    const oversizedRes = await fetch(`${baseUrl}/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(32 * 1024) }),
    });
    expect(oversizedRes.status).toBe(413);

    // WS rate-limit flood disconnects with close code 1008 after warning once
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
    const received: ServerMessage[] = [];
    const closedPromise = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.on('close', (code, reason) => {
        resolve({ code, reason: reason.toString('utf8') });
      });
    });

    ws.on('message', (raw) => {
      received.push(JSON.parse(raw.toString('utf8')) as ServerMessage);
    });

    await new Promise<void>((resolve) => {
      ws.on('open', () => resolve());
    });

    const pingFrame = JSON.stringify({ type: 'ping', t: 1 });
    for (let i = 0; i < 180; i++) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(pingFrame);
      }
    }

    const closeInfo = await closedPromise;
    expect(closeInfo.code).toBe(1008);
    const rateErrors = received.filter(
      (m): m is Extract<ServerMessage, { type: 'error' }> =>
        m.type === 'error' && m.code === 'RATE_LIMITED',
    );
    expect(rateErrors.length).toBeGreaterThanOrEqual(1);
    expect(rateErrors.length).toBeLessThanOrEqual(2);
  });
});
