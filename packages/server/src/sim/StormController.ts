import { clamp, distSq, type Prng, type StormState } from '@openoutburst/shared';

export interface StormPhaseSpec {
  readonly phase: number;
  readonly waitSec: number;
  readonly shrinkSec: number;
  readonly targetRadius: number;
  readonly dps: number;
}

export const BR_STORM_PHASES: readonly StormPhaseSpec[] = [
  { phase: 1, waitSec: 25, shrinkSec: 35, targetRadius: 1150, dps: 5 },
  { phase: 2, waitSec: 20, shrinkSec: 35, targetRadius: 720, dps: 10 },
  { phase: 3, waitSec: 18, shrinkSec: 35, targetRadius: 380, dps: 18 },
  { phase: 4, waitSec: 15, shrinkSec: 32, targetRadius: 140, dps: 24 },
  { phase: 5, waitSec: 12, shrinkSec: 35, targetRadius: 0, dps: 30 },
] as const;

export class StormController {
  private readonly phases: readonly StormPhaseSpec[];
  private readonly finalX: number;
  private readonly finalY: number;

  private phaseIndex = 0;
  private phase = 1;
  private dps = 5;

  private currentX: number;
  private currentY: number;
  private currentRadius: number;

  private startX: number;
  private startY: number;
  private startRadius: number;

  private nextX: number;
  private nextY: number;
  private nextRadius: number;

  private shrinking = false;
  private phaseTimerRemainingSec = 0;
  private completed = false;

  constructor(
    worldSize: number,
    prng: Prng,
    phases: readonly StormPhaseSpec[] = BR_STORM_PHASES,
  ) {
    this.phases = phases.length > 0 ? phases : BR_STORM_PHASES;

    const halfWorld = worldSize * 0.5;
    const initialRadius = Math.round(worldSize * 0.72);
    this.currentX = halfWorld;
    this.currentY = halfWorld;
    this.currentRadius = initialRadius;
    this.startX = halfWorld;
    this.startY = halfWorld;
    this.startRadius = initialRadius;
    this.nextX = halfWorld;
    this.nextY = halfWorld;
    this.nextRadius = initialRadius;

    this.finalX = prng.range(worldSize * 0.22, worldSize * 0.78);
    this.finalY = prng.range(worldSize * 0.22, worldSize * 0.78);

    this.enterPhase(0);
  }

  public step(dt: number): { phaseChanged: boolean; shrinkStarted: boolean } {
    if (this.completed || dt <= 0) {
      return { phaseChanged: false, shrinkStarted: false };
    }

    let phaseChanged = false;
    let shrinkStarted = false;
    let remainingDt = dt;
    let guard = 0;

    while (remainingDt > 1e-9 && !this.completed && guard < 32) {
      guard += 1;
      const spec = this.phases[this.phaseIndex];
      if (!spec) {
        this.completed = true;
        this.shrinking = false;
        this.phaseTimerRemainingSec = 0;
        break;
      }

      if (!this.shrinking) {
        if (this.phaseTimerRemainingSec - remainingDt > 1e-9) {
          this.phaseTimerRemainingSec -= remainingDt;
          remainingDt = 0;
        } else {
          remainingDt = Math.max(0, remainingDt - this.phaseTimerRemainingSec);
          this.shrinking = true;
          shrinkStarted = true;
          this.phaseTimerRemainingSec = Math.max(0, spec.shrinkSec);
          if (this.phaseTimerRemainingSec <= 1e-9) {
            this.finishCurrentShrink();
            if (this.advancePhase()) {
              phaseChanged = true;
            }
          }
        }
      } else {
        if (this.phaseTimerRemainingSec - remainingDt > 1e-9) {
          this.phaseTimerRemainingSec -= remainingDt;
          remainingDt = 0;
          const shrinkDuration = Math.max(1e-6, spec.shrinkSec);
          const t = clamp(1 - this.phaseTimerRemainingSec / shrinkDuration, 0, 1);
          this.currentX = this.startX + (this.nextX - this.startX) * t;
          this.currentY = this.startY + (this.nextY - this.startY) * t;
          this.currentRadius = this.startRadius + (this.nextRadius - this.startRadius) * t;
        } else {
          remainingDt = Math.max(0, remainingDt - this.phaseTimerRemainingSec);
          this.finishCurrentShrink();
          if (this.advancePhase()) {
            phaseChanged = true;
          }
        }
      }
    }

    return { phaseChanged, shrinkStarted };
  }

  public isOutsideStorm(x: number, y: number): boolean {
    return distSq(x, y, this.currentX, this.currentY) > this.currentRadius * this.currentRadius;
  }

  public getDps(): number {
    return this.dps;
  }

  public getPhase(): number {
    return this.phase;
  }

  public isShrinking(): boolean {
    return this.shrinking;
  }

  public isCompleted(): boolean {
    return this.completed;
  }

  public getCurrentCircle(): { x: number; y: number; radius: number } {
    return {
      x: this.currentX,
      y: this.currentY,
      radius: this.currentRadius,
    };
  }

  public getNextCircle(): { x: number; y: number; radius: number } {
    return {
      x: this.nextX,
      y: this.nextY,
      radius: this.nextRadius,
    };
  }

  public getFinalCenter(): { x: number; y: number } {
    return {
      x: this.finalX,
      y: this.finalY,
    };
  }

  public getState(): StormState {
    return {
      phase: this.phase,
      currentX: Math.round(this.currentX),
      currentY: Math.round(this.currentY),
      currentRadius: Math.round(this.currentRadius),
      nextX: Math.round(this.nextX),
      nextY: Math.round(this.nextY),
      nextRadius: Math.round(this.nextRadius),
      shrinking: this.shrinking,
      phaseTimeRemainingSec: Number(Math.max(0, this.phaseTimerRemainingSec).toFixed(1)),
      dps: this.dps,
    };
  }

  private finishCurrentShrink(): void {
    this.currentX = this.nextX;
    this.currentY = this.nextY;
    this.currentRadius = this.nextRadius;
  }

  private advancePhase(): boolean {
    if (this.phaseIndex + 1 < this.phases.length) {
      this.enterPhase(this.phaseIndex + 1);
      return true;
    }
    this.completed = true;
    this.shrinking = false;
    this.phaseTimerRemainingSec = 0;
    return false;
  }

  private enterPhase(index: number): void {
    const spec = this.phases[index];
    if (!spec) {
      this.completed = true;
      this.shrinking = false;
      this.phaseTimerRemainingSec = 0;
      return;
    }

    this.phaseIndex = index;
    this.phase = spec.phase;
    this.dps = spec.dps;
    this.startX = this.currentX;
    this.startY = this.currentY;
    this.startRadius = this.currentRadius;

    this.nextRadius = clamp(spec.targetRadius, 0, this.startRadius);

    const remainingPhases = Math.max(1, this.phases.length - index);
    const progressFrac = remainingPhases === 1 ? 1 : Math.max(0.4, 1 / remainingPhases);
    const dx = this.finalX - this.startX;
    const dy = this.finalY - this.startY;
    const desiredDx = dx * progressFrac;
    const desiredDy = dy * progressFrac;
    const desiredDist = Math.hypot(desiredDx, desiredDy);

    const maxShift = Math.max(0, this.startRadius - this.nextRadius);
    const safeMaxShift = maxShift > 0 && this.nextRadius > 0 ? maxShift * 0.999 : maxShift;

    if (desiredDist > safeMaxShift && desiredDist > 0) {
      const scale = safeMaxShift / desiredDist;
      this.nextX = this.startX + desiredDx * scale;
      this.nextY = this.startY + desiredDy * scale;
    } else {
      this.nextX = this.startX + desiredDx;
      this.nextY = this.startY + desiredDy;
    }

    this.shrinking = false;
    this.phaseTimerRemainingSec = Math.max(0, spec.waitSec);
  }
}
