import { describe, expect, it } from 'vitest';
import {
  BIO_SLUDGE_SPEED_MULTIPLIER,
  FIXED_DT,
  PLAYER_BASE_SPEED,
  PLAYER_DASH_COOLDOWN_SEC,
  PLAYER_DASH_SPEED_MULTIPLIER,
  PLAYER_VISUAL_RADIUS,
} from '../constants.js';
import type { MapHazard, MapObstacle } from '../types.js';
import { stepPlayerMovement, type PlayerMoveState } from './playerMovement.js';

function makeState(x = 500, y = 500): PlayerMoveState {
  return {
    x,
    y,
    dashTimeRemainingSec: 0,
    dashCooldownSec: 0,
    dashDirX: 1,
    dashDirY: 0,
    slowFactor: 1,
    slowTimerSec: 0,
  };
}

describe('stepPlayerMovement', () => {
  it('moves with normalized 8-directional speed and clamps to world bounds', () => {
    const state = makeState(500, 500);
    stepPlayerMovement(state, { moveX: 1, moveY: 1, aimAngle: 0, dashPressed: false }, FIXED_DT, [], []);
    const moved = Math.hypot(state.x - 500, state.y - 500);
    expect(moved).toBeCloseTo(PLAYER_BASE_SPEED * FIXED_DT, 4);

    const edgeState = makeState(5, 5);
    stepPlayerMovement(edgeState, { moveX: -1, moveY: -1, aimAngle: 0, dashPressed: false }, FIXED_DT, [], []);
    expect(edgeState.x).toBe(PLAYER_VISUAL_RADIUS);
    expect(edgeState.y).toBe(PLAYER_VISUAL_RADIUS);
  });

  it('dashes at dash speed, ignores bio-sludge slow during dash, and enforces cooldown', () => {
    const sludge: MapHazard[] = [{ id: 1, kind: 'bio_sludge', x: 500, y: 500, r: 100 }];

    const walking = makeState(500, 500);
    const walkRes = stepPlayerMovement(
      walking,
      { moveX: 1, moveY: 0, aimAngle: 0, dashPressed: false },
      FIXED_DT,
      [],
      sludge,
    );
    expect(walkRes.inBioSludge).toBe(true);
    expect(walking.x - 500).toBeCloseTo(PLAYER_BASE_SPEED * BIO_SLUDGE_SPEED_MULTIPLIER * FIXED_DT, 4);

    const dashing = makeState(500, 500);
    const dashRes = stepPlayerMovement(
      dashing,
      { moveX: 1, moveY: 0, aimAngle: 0, dashPressed: true },
      FIXED_DT,
      [],
      sludge,
    );
    expect(dashRes.startedDash).toBe(true);
    expect(dashing.dashCooldownSec).toBeCloseTo(PLAYER_DASH_COOLDOWN_SEC, 4);
    expect(dashing.x - 500).toBeCloseTo(PLAYER_BASE_SPEED * PLAYER_DASH_SPEED_MULTIPLIER * FIXED_DT, 4);

    // Pressing dash again immediately should not restart dash while on cooldown
    const secondDash = stepPlayerMovement(
      dashing,
      { moveX: 1, moveY: 0, aimAngle: 0, dashPressed: true },
      FIXED_DT,
      [],
      sludge,
    );
    expect(secondDash.startedDash).toBe(false);
  });

  it('prevents overlapping solid obstacles and slides cleanly', () => {
    const obstacles: MapObstacle[] = [
      { id: 1, kind: 'barricade', shape: 'rect', x: 520, y: 450, w: 40, h: 100 },
    ];
    const state = makeState(500, 500);
    stepPlayerMovement(state, { moveX: 1, moveY: 1, aimAngle: 0, dashPressed: false }, FIXED_DT, obstacles, []);
    expect(state.x).toBeLessThanOrEqual(520 - PLAYER_VISUAL_RADIUS + 1e-4);
    expect(state.y).toBeGreaterThan(500);
  });
});
