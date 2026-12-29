const MIN_DT_SEC = 1 / 1000;
const MAX_DT_SEC = 0.5;
const DERIVATIVE_CUTOFF_HZ = 1.0;
const VELOCITY_PRESSURE_SCALE = 600;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function smoothingFactor(cutoffHz: number, dtSec: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 - Math.exp(-dtSec / tau);
}

/**
 * 2D pointer stabilization using a frame-rate-independent One-Euro filter
 * whose cutoff and velocity slope decrease monotonically with level in [0, 1].
 */
export class StrokeStabilizer {
  private level = 0;
  private initialized = false;
  private lastTimeMs = 0;
  private lastRawX = 0;
  private lastRawY = 0;
  private lastFilteredX = 0;
  private lastFilteredY = 0;
  private lastDx = 0;
  private lastDy = 0;

  constructor(level = 0) {
    this.setLevel(level);
  }

  setLevel(level: number): void {
    this.level = Number.isFinite(level) ? clamp(level, 0, 1) : 0;
  }

  getLevel(): number {
    return this.level;
  }

  reset(): void {
    this.initialized = false;
    this.lastTimeMs = 0;
    this.lastRawX = 0;
    this.lastRawY = 0;
    this.lastFilteredX = 0;
    this.lastFilteredY = 0;
    this.lastDx = 0;
    this.lastDy = 0;
  }

  filter2D(x: number, y: number, timestampMs: number): { x: number; y: number } {
    if (!this.initialized || this.level === 0) {
      this.initialized = true;
      this.lastTimeMs = timestampMs;
      this.lastRawX = x;
      this.lastRawY = y;
      this.lastFilteredX = x;
      this.lastFilteredY = y;
      this.lastDx = 0;
      this.lastDy = 0;
      return { x, y };
    }

    const rawDtSec = (timestampMs - this.lastTimeMs) / 1000;
    const dtSec =
      Number.isFinite(rawDtSec) && rawDtSec > 0
        ? clamp(rawDtSec, MIN_DT_SEC, MAX_DT_SEC)
        : 1 / 120;

    // One-Euro adaptive low-pass filter
    const dx = (x - this.lastRawX) / dtSec;
    const dy = (y - this.lastRawY) / dtSec;
    const alphaD = smoothingFactor(DERIVATIVE_CUTOFF_HZ, dtSec);
    const edx = this.lastDx + alphaD * (dx - this.lastDx);
    const edy = this.lastDy + alphaD * (dy - this.lastDy);
    const speed = Math.hypot(edx, edy);

    const minCutoffHz = 6.0 * Math.pow(0.08, this.level);
    const beta = 0.008 * Math.pow(0.15, this.level);
    const cutoffHz = minCutoffHz + beta * speed;
    const alpha = smoothingFactor(cutoffHz, dtSec);

    const outX = this.lastFilteredX + alpha * (x - this.lastFilteredX);
    const outY = this.lastFilteredY + alpha * (y - this.lastFilteredY);

    this.lastTimeMs = timestampMs;
    this.lastRawX = x;
    this.lastRawY = y;
    this.lastFilteredX = outX;
    this.lastFilteredY = outY;
    this.lastDx = edx;
    this.lastDy = edy;

    return { x: outX, y: outY };
  }

  /**
   * Maps pointer speed (px/s) onto an inverse pressure curve clamped to
   * [minPressure, maxPressure]: slower strokes produce heavier pressure.
   */
  computeVelocityPressure(
    speedPxPerSec: number,
    minPressure = 0.2,
    maxPressure = 1.0,
  ): number {
    const lo = Math.min(minPressure, maxPressure);
    const hi = Math.max(minPressure, maxPressure);
    const speed = Number.isFinite(speedPxPerSec) ? Math.max(0, speedPxPerSec) : 0;
    const t = 1 / (1 + speed / VELOCITY_PRESSURE_SCALE);
    return clamp(lo + (hi - lo) * t, lo, hi);
  }
}
