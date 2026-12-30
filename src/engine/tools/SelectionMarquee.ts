import * as THREE from 'three';

export type SelectMarqueeMode = 'lasso' | 'box';

export interface SelectionMarqueeOverlay {
  mode: SelectMarqueeMode;
  points: Array<[number, number]>;
}

export interface ScreenBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const _proj = new THREE.Vector3();

export function computeScreenBox(points: ReadonlyArray<[number, number]>): ScreenBox | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  return {
    minX: Math.min(first[0], last[0]),
    minY: Math.min(first[1], last[1]),
    maxX: Math.max(first[0], last[0]),
    maxY: Math.max(first[1], last[1]),
  };
}

export function isPointInScreenBox(px: number, py: number, box: ScreenBox): boolean {
  return px >= box.minX && px <= box.maxX && py >= box.minY && py <= box.maxY;
}

export function isPointInScreenPolygon(
  px: number,
  py: number,
  polygon: ReadonlyArray<[number, number]>,
): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersects =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function orientation(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const val = (by - ay) * (cx - bx) - (bx - ax) * (cy - by);
  if (Math.abs(val) < 1e-9) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number,
): boolean {
  return (
    px <= Math.max(ax, bx) + 1e-9 &&
    px >= Math.min(ax, bx) - 1e-9 &&
    py <= Math.max(ay, by) + 1e-9 &&
    py >= Math.min(ay, by) - 1e-9
  );
}

export function segmentsIntersect2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const o1 = orientation(ax, ay, bx, by, cx, cy);
  const o2 = orientation(ax, ay, bx, by, dx, dy);
  const o3 = orientation(cx, cy, dx, dy, ax, ay);
  const o4 = orientation(cx, cy, dx, dy, bx, by);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

export function segmentIntersectsScreenBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  box: ScreenBox,
): boolean {
  if (isPointInScreenBox(ax, ay, box) || isPointInScreenBox(bx, by, box)) {
    return true;
  }
  if (
    Math.max(ax, bx) < box.minX ||
    Math.min(ax, bx) > box.maxX ||
    Math.max(ay, by) < box.minY ||
    Math.min(ay, by) > box.maxY
  ) {
    return false;
  }
  return (
    segmentsIntersect2D(ax, ay, bx, by, box.minX, box.minY, box.maxX, box.minY) ||
    segmentsIntersect2D(ax, ay, bx, by, box.maxX, box.minY, box.maxX, box.maxY) ||
    segmentsIntersect2D(ax, ay, bx, by, box.maxX, box.maxY, box.minX, box.maxY) ||
    segmentsIntersect2D(ax, ay, bx, by, box.minX, box.maxY, box.minX, box.minY)
  );
}

export function segmentIntersectsScreenPolygon(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  polygon: ReadonlyArray<[number, number]>,
): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  if (isPointInScreenPolygon(ax, ay, polygon) || isPointInScreenPolygon(bx, by, polygon)) {
    return true;
  }
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (
      segmentsIntersect2D(
        ax,
        ay,
        bx,
        by,
        polygon[j][0],
        polygon[j][1],
        polygon[i][0],
        polygon[i][1],
      )
    ) {
      return true;
    }
  }
  return false;
}

export function projectWorldPointToViewport(
  worldPoint: THREE.Vector3,
  camera: THREE.Camera,
  viewportWidth: number,
  viewportHeight: number,
): [number, number] | null {
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;
  _proj.copy(worldPoint).project(camera);
  if (
    !Number.isFinite(_proj.x) ||
    !Number.isFinite(_proj.y) ||
    !Number.isFinite(_proj.z) ||
    _proj.z < -1 ||
    _proj.z > 1
  ) {
    return null;
  }
  return [
    (_proj.x * 0.5 + 0.5) * viewportWidth,
    (-_proj.y * 0.5 + 0.5) * viewportHeight,
  ];
}

export function isWorldPolylineInMarquee(
  worldPoints: ReadonlyArray<THREE.Vector3>,
  mode: SelectMarqueeMode,
  marqueePoints: ReadonlyArray<[number, number]>,
  camera: THREE.Camera,
  viewportWidth: number,
  viewportHeight: number,
  closed = false,
): boolean {
  if (worldPoints.length === 0) return false;

  const box = mode === 'box' ? computeScreenBox(marqueePoints) : null;
  if (mode === 'box' && !box) return false;
  if (mode === 'lasso' && marqueePoints.length < 3) return false;

  const projected: Array<[number, number] | null> = worldPoints.map((pt) =>
    projectWorldPointToViewport(pt, camera, viewportWidth, viewportHeight),
  );

  for (let i = 0; i < projected.length; i++) {
    const p = projected[i];
    if (!p) continue;
    if (box) {
      if (isPointInScreenBox(p[0], p[1], box)) return true;
    } else if (isPointInScreenPolygon(p[0], p[1], marqueePoints)) {
      return true;
    }
  }

  const segCount = closed ? projected.length : projected.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = projected[i];
    const b = projected[(i + 1) % projected.length];
    if (!a || !b) continue;
    if (box) {
      if (segmentIntersectsScreenBox(a[0], a[1], b[0], b[1], box)) return true;
    } else if (segmentIntersectsScreenPolygon(a[0], a[1], b[0], b[1], marqueePoints)) {
      return true;
    }
  }

  if (closed) {
    // Also select a large closed fill if the marquee center falls inside its projected contour.
    const validProjected = projected.filter((p): p is [number, number] => p !== null);
    if (validProjected.length >= 3) {
      let cx = 0;
      let cy = 0;
      if (box) {
        cx = (box.minX + box.maxX) * 0.5;
        cy = (box.minY + box.maxY) * 0.5;
      } else {
        for (const [mx, my] of marqueePoints) {
          cx += mx;
          cy += my;
        }
        cx /= marqueePoints.length;
        cy /= marqueePoints.length;
      }
      if (isPointInScreenPolygon(cx, cy, validProjected)) {
        return true;
      }
    }
  }

  return false;
}
