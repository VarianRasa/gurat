import type { StrokeData, StrokePoint, Vec3 } from '../core/types';

const MIN_LEN_SQ = 1e-12;
let fallbackSplitSeq = 0;

function pointDistanceSq(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function clonePoint(pt: StrokePoint): StrokePoint {
  return {
    position: [pt.position[0], pt.position[1], pt.position[2]],
    normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
    pressure: pt.pressure,
    tilt: [pt.tilt[0], pt.tilt[1]],
    t: pt.t,
  };
}

function renormalizeArcLengthT(points: StrokePoint[]): void {
  const count = points.length;
  if (count === 0) return;
  if (count === 1) {
    points[0].t = 0;
    return;
  }

  const cumulative = new Array<number>(count);
  cumulative[0] = 0;
  let total = 0;

  for (let i = 1; i < count; i++) {
    const segLen = Math.sqrt(pointDistanceSq(points[i - 1].position, points[i].position));
    total += segLen;
    cumulative[i] = total;
  }

  if (total > 1e-12) {
    for (let i = 0; i < count; i++) {
      points[i].t = cumulative[i] / total;
    }
  } else {
    const denom = count - 1;
    for (let i = 0; i < count; i++) {
      points[i].t = i / denom;
    }
  }
  points[0].t = 0;
  points[count - 1].t = 1;
}

export function pointToSegmentDistanceSq(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq <= MIN_LEN_SQ) {
    return pointDistanceSq(p, a);
  }

  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const apz = p[2] - a[2];
  const rawT = (apx * abx + apy * aby + apz * abz) / abLenSq;
  const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;

  const cx = a[0] + abx * t;
  const cy = a[1] + aby * t;
  const cz = a[2] + abz * t;
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  const dz = p[2] - cz;
  return dx * dx + dy * dy + dz * dz;
}

export function splitStrokeByEraser(
  stroke: StrokeData,
  eraserWorldPos: Vec3,
  radius: number,
  idFactory?: () => string,
): StrokeData[] | null {
  if (!Number.isFinite(radius) || radius < 0) {
    return null;
  }
  const pts = stroke.points;
  const count = pts.length;
  if (count === 0) {
    return null;
  }

  const rSq = radius * radius;
  const runs: StrokePoint[][] = [];
  let currentRun: StrokePoint[] = [];
  let touched = false;

  const flushRun = (): void => {
    if (currentRun.length >= 2) {
      runs.push(currentRun);
    }
    currentRun = [];
  };

  for (let i = 0; i < count; i++) {
    const pt = pts[i];
    if (pointDistanceSq(pt.position, eraserWorldPos) <= rSq) {
      touched = true;
      flushRun();
      continue;
    }

    currentRun.push(clonePoint(pt));

    // Also break across coarse segments whose interior passes within the eraser radius.
    if (i + 1 < count && pointToSegmentDistanceSq(eraserWorldPos, pt.position, pts[i + 1].position) <= rSq) {
      touched = true;
      flushRun();
    }
  }
  flushRun();

  if (!touched) {
    return null;
  }

  if (runs.length === 0) {
    return [];
  }

  return runs.map((run, index) => {
    renormalizeArcLengthT(run);
    const id =
      index === 0
        ? stroke.id
        : idFactory
          ? idFactory()
          : `${stroke.id}-split-${++fallbackSplitSeq}`;
    return {
      id,
      groupId: stroke.groupId,
      guideId: stroke.guideId,
      ...(stroke.canvasId !== undefined ? { canvasId: stroke.canvasId } : {}),
      ...(stroke.canvasLayerId !== undefined ? { canvasLayerId: stroke.canvasLayerId } : {}),
      ...(stroke.frameIndex !== undefined ? { frameIndex: stroke.frameIndex } : {}),
      brushId: stroke.brushId,
      ...(stroke.dimensionMode !== undefined ? { dimensionMode: stroke.dimensionMode } : {}),
      size: stroke.size,
      material: { ...stroke.material },
      points: run,
    };
  });
}

export function doesVacuumHitStroke(
  stroke: StrokeData,
  cursorWorldPos: Vec3,
  radius: number,
): boolean {
  if (!Number.isFinite(radius) || radius < 0) {
    return false;
  }
  const pts = stroke.points;
  if (pts.length === 0) {
    return false;
  }
  const rSq = radius * radius;
  if (pts.length === 1) {
    return pointDistanceSq(cursorWorldPos, pts[0].position) <= rSq;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDistanceSq(cursorWorldPos, pts[i].position, pts[i + 1].position) <= rSq) {
      return true;
    }
  }
  return false;
}
