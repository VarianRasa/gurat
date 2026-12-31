import type {
  MeasurementConfig,
  MeasurementUnit,
  Vec3,
} from '../core/types';

export const MIN_CALIBRATION_WORLD_DIST = 1e-4;

export function createDefaultMeasurementConfig(): MeasurementConfig {
  return {
    calibrated: false,
    metersPerWorldUnit: 1,
    displayUnit: 'm',
    referenceOrigin: [0, 0, 0],
  };
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

export function worldDistance3D(a: Vec3, b: Vec3): number {
  if (!isFiniteVec3(a) || !isFiniteVec3(b)) return 0;
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

export type CalibrationResult =
  | { ok: true; config: MeasurementConfig; worldDistance: number }
  | { ok: false; error: string };

/**
 * Calibrates a project's global physical scale from two 3D/planar points and a known real length in meters.
 * Rejects zero/invalid distances and unrectified perspective photographs.
 */
export function calibrateFromTwoPoints(
  p1: Vec3,
  p2: Vec3,
  realMeters: number,
  displayUnit: MeasurementUnit = 'm',
  opts?: { isPerspectiveUnrectified?: boolean },
): CalibrationResult {
  if (opts?.isPerspectiveUnrectified) {
    return {
      ok: false,
      error:
        'Cannot calibrate physical scale directly from an unrectified perspective photograph. Use an orthographic plan/elevation or rectify the image first.',
    };
  }
  if (!isFiniteVec3(p1) || !isFiniteVec3(p2)) {
    return { ok: false, error: 'Calibration points must be valid finite coordinates.' };
  }
  if (!Number.isFinite(realMeters) || realMeters <= 0) {
    return { ok: false, error: 'Real-world distance must be a positive number greater than zero.' };
  }
  const worldDist = worldDistance3D(p1, p2);
  if (worldDist < MIN_CALIBRATION_WORLD_DIST) {
    return {
      ok: false,
      error: 'The two calibration points are too close together. Pick two distinct points.',
    };
  }

  const metersPerWorldUnit = realMeters / worldDist;
  return {
    ok: true,
    worldDistance: worldDist,
    config: {
      calibrated: true,
      metersPerWorldUnit,
      displayUnit,
      referenceOrigin: [p1[0], p1[1], p1[2]],
    },
  };
}

export function checkCalibrationWithSecondDistance(
  config: MeasurementConfig,
  p1: Vec3,
  p2: Vec3,
  expectedMeters: number,
): {
  ok: boolean;
  measuredMeters: number;
  errorMeters: number;
  errorPct: number;
} {
  if (!config.calibrated || !Number.isFinite(expectedMeters) || expectedMeters <= 0) {
    return { ok: false, measuredMeters: 0, errorMeters: 0, errorPct: 100 };
  }
  const measuredMeters = measureWorldDistanceMeters(p1, p2, config);
  const errorMeters = Math.abs(measuredMeters - expectedMeters);
  const errorPct = (errorMeters / expectedMeters) * 100;
  return {
    ok: errorPct <= 2.5,
    measuredMeters,
    errorMeters,
    errorPct,
  };
}

export function measureWorldDistanceMeters(
  a: Vec3,
  b: Vec3,
  config: MeasurementConfig,
): number {
  const worldDist = worldDistance3D(a, b);
  return worldDist * config.metersPerWorldUnit;
}

export function metersToUnitValue(meters: number, unit: MeasurementUnit): number {
  if (unit === 'mm') return meters * 1000;
  if (unit === 'cm') return meters * 100;
  return meters;
}

export function unitValueToMeters(value: number, unit: MeasurementUnit): number {
  if (unit === 'mm') return value / 1000;
  if (unit === 'cm') return value / 100;
  return value;
}

export function formatLength(
  meters: number,
  unit: MeasurementUnit,
  extraPrecision = false,
): string {
  if (!Number.isFinite(meters)) return '0';
  const val = metersToUnitValue(meters, unit);
  if (unit === 'mm') {
    const decimals = extraPrecision ? 1 : 0;
    return `${trimZeros(val, decimals)} mm`;
  }
  if (unit === 'cm') {
    const decimals = extraPrecision ? 2 : 1;
    return `${trimZeros(val, decimals)} cm`;
  }
  const decimals = extraPrecision ? 3 : 2;
  return `${trimZeros(val, decimals)} m`;
}

function trimZeros(val: number, decimals: number): string {
  const fixed = val.toFixed(decimals);
  return decimals > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
}

export interface ChainedDimensionSummary {
  segmentMeters: number[];
  segmentLabels: string[];
  totalMeters: number;
  totalLabel: string;
  hasRoundingMismatch: boolean;
  highPrecisionSegmentLabels: string[];
  highPrecisionTotalLabel: string;
}

/**
 * R1.6a: Computes chained/running segment lengths and full-precision total BEFORE rounding.
 * Detects when rounded segment labels do not sum to the rounded total and offers extra precision.
 */
export function measureChainedDimensions(
  points: ReadonlyArray<Vec3>,
  config: MeasurementConfig,
): ChainedDimensionSummary {
  const segmentMeters: number[] = [];
  let totalMeters = 0;
  for (let i = 1; i < points.length; i++) {
    const seg = measureWorldDistanceMeters(points[i - 1], points[i], config);
    segmentMeters.push(seg);
    totalMeters += seg;
  }

  const unit = config.displayUnit;
  const standardDecimals = unit === 'mm' ? 0 : unit === 'cm' ? 0 : 2;
  const factor = Math.pow(10, standardDecimals);

  const roundedSegUnitValues = segmentMeters.map(
    (m) => Math.round(metersToUnitValue(m, unit) * factor) / factor,
  );
  const roundedSumUnit = roundedSegUnitValues.reduce((acc, v) => acc + v, 0);
  const roundedTotalUnit =
    Math.round(metersToUnitValue(totalMeters, unit) * factor) / factor;

  const hasRoundingMismatch =
    segmentMeters.length > 1 && Math.abs(roundedSumUnit - roundedTotalUnit) > 1e-6;

  const segmentLabels = roundedSegUnitValues.map(
    (v) => `${trimZeros(v, standardDecimals)} ${unit}`,
  );
  const totalLabel = `${trimZeros(roundedTotalUnit, standardDecimals)} ${unit}`;

  const highPrecisionSegmentLabels = segmentMeters.map((m) => formatLength(m, unit, true));
  const highPrecisionTotalLabel = formatLength(totalMeters, unit, true);

  return {
    segmentMeters,
    segmentLabels,
    totalMeters,
    totalLabel,
    hasRoundingMismatch,
    highPrecisionSegmentLabels,
    highPrecisionTotalLabel,
  };
}

export function polygonArea2D(ring: ReadonlyArray<[number, number]>): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

export interface NetAreaResult {
  grossWorldArea: number;
  holesWorldArea: number;
  netWorldArea: number;
  netSquareMeters: number | null;
  formatted: string | null;
}

/**
 * R1.7: Computes net physical area = (|outerArea| - sum(|holeArea|)) * metersPerWorldUnit^2.
 * Uncalibrated documents return null squareMeters so fictitious meters are never shown.
 */
export function computeNetArea(
  outerContour2D: ReadonlyArray<[number, number]>,
  holes2D: ReadonlyArray<ReadonlyArray<[number, number]>> | undefined,
  config: MeasurementConfig | undefined,
): NetAreaResult {
  const grossWorldArea = polygonArea2D(outerContour2D);
  let holesWorldArea = 0;
  if (holes2D) {
    for (const h of holes2D) {
      holesWorldArea += polygonArea2D(h);
    }
  }
  const netWorldArea = Math.max(0, grossWorldArea - holesWorldArea);

  if (!config || !config.calibrated) {
    return {
      grossWorldArea,
      holesWorldArea,
      netWorldArea,
      netSquareMeters: null,
      formatted: null,
    };
  }

  const m2 = netWorldArea * config.metersPerWorldUnit * config.metersPerWorldUnit;
  return {
    grossWorldArea,
    holesWorldArea,
    netWorldArea,
    netSquareMeters: m2,
    formatted: formatArea(m2, config.displayUnit),
  };
}

export function formatArea(squareMeters: number, unit: MeasurementUnit): string {
  if (!Number.isFinite(squareMeters)) return '0 m²';
  if (unit === 'mm') {
    const mm2 = Math.round(squareMeters * 1_000_000);
    return `${mm2.toLocaleString('en-US')} mm²`;
  }
  if (unit === 'cm') {
    const cm2 = Math.round(squareMeters * 10_000);
    return `${cm2.toLocaleString('en-US')} cm²`;
  }
  return `${trimZeros(squareMeters, 2)} m²`;
}

/**
 * Projects a constrained endpoint along a direction (or orthogonal H/V axis) to an exact real length in meters.
 */
export function computeExactLengthEndpoint(
  start: Vec3,
  cursor: Vec3,
  exactLengthMeters: number,
  config: MeasurementConfig,
  orthoLock = false,
): Vec3 {
  let dx = cursor[0] - start[0];
  let dy = cursor[1] - start[1];
  let dz = cursor[2] - start[2];

  if (orthoLock) {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const az = Math.abs(dz);
    if (ax >= ay && ax >= az) {
      dy = 0;
      dz = 0;
    } else if (ay >= ax && ay >= az) {
      dx = 0;
      dz = 0;
    } else {
      dx = 0;
      dy = 0;
    }
  }

  const len = Math.hypot(dx, dy, dz);
  const targetWorldLen =
    config.calibrated && config.metersPerWorldUnit > 0
      ? exactLengthMeters / config.metersPerWorldUnit
      : exactLengthMeters;

  if (len < 1e-6) {
    return [start[0] + targetWorldLen, start[1], start[2]];
  }
  const s = targetWorldLen / len;
  return [start[0] + dx * s, start[1] + dy * s, start[2] + dz * s];
}

/**
 * Snaps a 3D point to nearest endpoint or segment midpoint within worldTolerance.
 */
export function snapToEndpointOrMidpoint(
  pt: Vec3,
  segments: ReadonlyArray<[Vec3, Vec3]>,
  worldTolerance = 0.25,
): { snapped: Vec3; kind: 'none' | 'endpoint' | 'midpoint' } {
  let bestDist = worldTolerance;
  let bestPt: Vec3 = pt;
  let bestKind: 'none' | 'endpoint' | 'midpoint' = 'none';

  for (const [a, b] of segments) {
    const da = worldDistance3D(pt, a);
    if (da < bestDist) {
      bestDist = da;
      bestPt = [a[0], a[1], a[2]];
      bestKind = 'endpoint';
    }
    const db = worldDistance3D(pt, b);
    if (db < bestDist) {
      bestDist = db;
      bestPt = [b[0], b[1], b[2]];
      bestKind = 'endpoint';
    }
    const mid: Vec3 = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const dm = worldDistance3D(pt, mid);
    if (dm < bestDist) {
      bestDist = dm;
      bestPt = mid;
      bestKind = 'midpoint';
    }
  }

  return { snapped: bestPt, kind: bestKind };
}
