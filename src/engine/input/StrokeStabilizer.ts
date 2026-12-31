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
   * Generates a smooth catch-up tail from the stabilizer's lagging filtered position
   * to the exact pointer-up release position so fast strokes never terminate short.
   */
  flushToEndpoint(targetX: number, targetY: number, maxSteps = 5): Array<{ x: number; y: number }> {
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) {
      return [];
    }
    if (!this.initialized) {
      return [{ x: targetX, y: targetY }];
    }

    const startX = this.lastFilteredX;
    const startY = this.lastFilteredY;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dist = Math.hypot(dx, dy);

    this.lastRawX = targetX;
    this.lastRawY = targetY;
    this.lastFilteredX = targetX;
    this.lastFilteredY = targetY;

    if (dist < 0.35) {
      return [];
    }
    if (this.level === 0 || dist < 3) {
      return [{ x: targetX, y: targetY }];
    }

    const steps = Math.max(
      2,
      Math.min(Math.max(2, Math.round(maxSteps)), Math.ceil(dist / 10)),
    );

    // Project a gentle tangent control point along the filtered velocity so fast arcs
    // finish smoothly without kinks or overshoot.
    let ctrlX = startX + dx * 0.5;
    let ctrlY = startY + dy * 0.5;
    const velMag = Math.hypot(this.lastDx, this.lastDy);
    if (velMag > 1e-3) {
      const vx = this.lastDx / velMag;
      const vy = this.lastDy / velMag;
      const forwardAlign = (vx * dx + vy * dy) / dist;
      if (forwardAlign > 0.15) {
        const handleLen = Math.min(dist * 0.42, dist * 0.5 * forwardAlign);
        ctrlX = startX + vx * handleLen;
        ctrlY = startY + vy * handleLen;
      }
    }

    const out: Array<{ x: number; y: number }> = [];
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const inv = 1 - u;
      const x = inv * inv * startX + 2 * inv * u * ctrlX + u * u * targetX;
      const y = inv * inv * startY + 2 * inv * u * ctrlY + u * u * targetY;
      out.push({ x, y });
    }
    return out;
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
