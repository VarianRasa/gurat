import * as THREE from 'three';
import type { FillPolygonData, StrokeData, Vec3 } from '../core/types';
import { computePlaneBasis, projectWorldPointsToPlane2D, sanitizeContour2D } from './FillGeometryBuilder';

export interface PlanarStroke2D {
  id: string;
  points: Array<[number, number]>;
  strokeWidth: number;
}

export type RegionFillFailureReason =
  | 'no-strokes'
  | 'open-region'
  | 'outside-closed'
  | 'non-planar'
  | 'degenerate';

export type PlanarRegionFillResult =
  | {
      ok: true;
      contour: Array<[number, number]>;
      holes: Array<Array<[number, number]>>;
      area: number;
      centroid: [number, number];
    }
  | {
      ok: false;
      reason: RegionFillFailureReason;
      openEndpoints?: Array<[number, number]>;
      closedFaceCount?: number;
    };

export interface CandidateFillPlane {
  origin: Vec3;
  normal: Vec3;
  tangent: Vec3;
  guideId: string | null;
  source: 'canvas' | 'guide' | 'stroke-hit' | 'stroke-plane';
  priority: number;
}

export interface SolvePlanarRegionOptions {
  gapTolerance?: number;
  allowBoundaryProbe?: boolean;
}

interface Seg2D {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  strokeIdx: number;
}

interface HalfEdge {
  id: number;
  from: number;
  to: number;
  twin: number;
  angle: number;
  visited: boolean;
}

interface ExtractedFace {
  ring: Array<[number, number]>;
  area: number;
  signedArea: number;
  componentId: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  samplePoint: [number, number];
}

const EPS = 1e-9;
const MIN_FACE_AREA = 1e-5;
const MAX_SEGMENTS = 650;

function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function signedArea2D(ring: ReadonlyArray<[number, number]>): number {
  const n = ring.length;
  if (n < 3) return 0;
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let sum = 0;
  for (let i = 1; i < n - 1; i++) {
    sum += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i][1] - y0) * (ring[i + 1][0] - x0);
  }
  return sum * 0.5;
}

function computeBBox2D(ring: ReadonlyArray<[number, number]>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function pointInBBox(
  px: number,
  py: number,
  bbox: { minX: number; minY: number; maxX: number; maxY: number },
  pad = 0,
): boolean {
  return (
    px >= bbox.minX - pad &&
    px <= bbox.maxX + pad &&
    py >= bbox.minY - pad &&
    py <= bbox.maxY + pad
  );
}

export function isPointInPolygon2D(
  px: number,
  py: number,
  ring: ReadonlyArray<[number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function computePolygonCentroid(ring: ReadonlyArray<[number, number]>): [number, number] {
  const n = ring.length;
  if (n === 0) return [0, 0];
  if (n < 3) {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of ring) {
      sx += x;
      sy += y;
    }
    return [sx / n, sy / n];
  }
  const x0 = ring[0][0];
  const y0 = ring[0][1];
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const ax = ring[i][0] - x0;
    const ay = ring[i][1] - y0;
    const bx = ring[(i + 1) % n][0] - x0;
    const by = ring[(i + 1) % n][1] - y0;
    const cross = ax * by - bx * ay;
    area2 += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  if (Math.abs(area2) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of ring) {
      sx += x;
      sy += y;
    }
    return [sx / n, sy / n];
  }
  return [x0 + cx / (3 * area2), y0 + cy / (3 * area2)];
}

/**
 * Finds a point guaranteed to lie strictly inside a simple polygon (works for concave polygons too).
 */
function findInteriorPoint2D(ring: ReadonlyArray<[number, number]>): [number, number] {
  const centroid = computePolygonCentroid(ring);
  if (isPointInPolygon2D(centroid[0], centroid[1], ring)) {
    return centroid;
  }
  const bbox = computeBBox2D(ring);
  const w = bbox.maxX - bbox.minX;
  const h = bbox.maxY - bbox.minY;
  // Horizontal scanline through mid-Y (and a few offsets) intersecting polygon edges
  const yFractions = [0.5, 0.35, 0.65, 0.22, 0.78];
  for (const yf of yFractions) {
    const y = bbox.minY + h * yf;
    const xs: number[] = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j];
      const [x2, y2] = ring[i];
      if ((y1 > y) !== (y2 > y)) {
        const x = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
        if (Number.isFinite(x)) xs.push(x);
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const mx = (xs[k] + xs[k + 1]) * 0.5;
      if (xs[k + 1] - xs[k] > w * 1e-4 && isPointInPolygon2D(mx, y, ring)) {
        return [mx, y];
      }
    }
  }
  return centroid;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { distSq: number; projX: number; projY: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-14) {
    const ex = px - ax;
    const ey = py - ay;
    return { distSq: ex * ex + ey * ey, projX: ax, projY: ay, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + dx * t;
  const projY = ay + dy * t;
  const ex = px - projX;
  const ey = py - projY;
  return { distSq: ex * ex + ey * ey, projX, projY, t };
}

function simplifyRDP(
  points: ReadonlyArray<[number, number]>,
  epsilon: number,
): Array<[number, number]> {
  const n = points.length;
  if (n <= 2 || epsilon <= 0) return points.map(([x, y]) => [x, y]);
  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const [ax, ay] = points[start];
    const [bx, by] = points[end];
    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const { distSq } = pointToSegmentDistSq(points[i][0], points[i][1], ax, ay, bx, by);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }
    if (maxDistSq > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push([points[i][0], points[i][1]]);
  }
  return out;
}

function dedupeConsecutive2D(
  points: ReadonlyArray<[number, number]>,
  minDist: number,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const minDistSq = minDist * minDist;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const dx = x - prev[0];
      const dy = y - prev[1];
      if (dx * dx + dy * dy <= minDistSq) continue;
    }
    out.push([x, y]);
  }
  return out;
}

/**
 * Solves a 2D planar region fill from coplanar 2D stroke polylines around a click point.
 *
 * Handles:
 * - Single closed loops (Circle, Ellipse, freehand loops with small start-end gaps)
 * - Multi-stroke closed boundaries (e.g. 4 separate Line strokes on a Cube wall)
 * - Corner overshoots, T-junctions, and X-crossings
 * - Open interior detail lines (doorknobs, decorative hatches) automatically ignored from boundaries
 * - Interior closed subdivisions (doors touching the wall, floating windows as polygon holes)
 */
export function solvePlanarRegionFill(
  polylines: readonly PlanarStroke2D[],
  click2D: readonly [number, number],
  options: SolvePlanarRegionOptions = {},
): PlanarRegionFillResult {
  if (polylines.length === 0) {
    return { ok: false, reason: 'no-strokes' };
  }

  // 1. Clean polylines & measure overall extent / stroke scale
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let strokeWidthSum = 0;
  let strokeWidthCount = 0;

  const cleanedRaw: Array<{
    pts: Array<[number, number]>;
    closed: boolean;
    strokeWidth: number;
  }> = [];

  for (const pl of polylines) {
    const pts = dedupeConsecutive2D(pl.points, 1e-4);
    if (pts.length < 2) continue;
    const sw = Number.isFinite(pl.strokeWidth) && pl.strokeWidth > 0 ? pl.strokeWidth : 0.04;
    strokeWidthSum += sw;
    strokeWidthCount++;

    const first = pts[0];
    const last = pts[pts.length - 1];
    const isClosed = pts.length >= 4 && dist2D(first[0], first[1], last[0], last[1]) <= 2e-3;
    if (isClosed) {
      // Snap last exactly onto first for clean simplification
      pts[pts.length - 1] = [first[0], first[1]];
    }

    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }

    cleanedRaw.push({ pts, closed: isClosed, strokeWidth: sw });
  }

  if (cleanedRaw.length === 0) {
    return { ok: false, reason: 'no-strokes' };
  }

  const diag = Math.max(1e-3, Math.hypot(maxX - minX, maxY - minY));
  const avgWidth = strokeWidthCount > 0 ? strokeWidthSum / strokeWidthCount : 0.04;
  const rdpEps = Math.max(0.0005, Math.min(0.008, diag * 0.002));
  const gapTol =
    options.gapTolerance !== undefined && Number.isFinite(options.gapTolerance)
      ? Math.max(0, options.gapTolerance)
      : Math.max(0.04, Math.min(0.24, Math.max(avgWidth * 2.5, diag * 0.035)));
  const vertexEps = Math.max(1e-3, Math.min(0.008, diag * 0.0012));

  // 2. Simplify polylines and build initial segments + track open endpoints
  const segments: Seg2D[] = [];
  const openEndpoints: Array<{
    x: number;
    y: number;
    strokeIdx: number;
    isStart: boolean;
    pointCount: number;
  }> = [];

  for (let sIdx = 0; sIdx < cleanedRaw.length; sIdx++) {
    const item = cleanedRaw[sIdx];
    let pts: Array<[number, number]>;
    if (item.closed) {
      // Preserve closed loops without collapsing them to 2 points
      const openRing = item.pts.slice(0, -1);
      const half = Math.floor(openRing.length / 2);
      const partA = simplifyRDP(openRing.slice(0, half + 1), rdpEps);
      const partB = simplifyRDP([...openRing.slice(half), openRing[0]], rdpEps);
      pts = [...partA, ...partB.slice(1)];
      if (pts.length < 4) pts = item.pts;
    } else {
      pts = simplifyRDP(item.pts, rdpEps);
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      if (dist2D(ax, ay, bx, by) > 1e-5) {
        segments.push({ ax, ay, bx, by, strokeIdx: sIdx });
      }
    }

    if (!item.closed && pts.length >= 2) {
      openEndpoints.push({
        x: pts[0][0],
        y: pts[0][1],
        strokeIdx: sIdx,
        isStart: true,
        pointCount: pts.length,
      });
      openEndpoints.push({
        x: pts[pts.length - 1][0],
        y: pts[pts.length - 1][1],
        strokeIdx: sIdx,
        isStart: false,
        pointCount: pts.length,
      });
    }
  }

  if (segments.length === 0) {
    return { ok: false, reason: 'no-strokes' };
  }

  // Cap segment complexity defensively on very dense scenes
  if (segments.length > MAX_SEGMENTS) {
    // Re-simplify more aggressively if a stroke has huge vertex density
    const coarseEps = Math.max(rdpEps * 4, diag * 0.01);
    segments.length = 0;
    for (let sIdx = 0; sIdx < cleanedRaw.length; sIdx++) {
      const item = cleanedRaw[sIdx];
      const pts = item.closed
        ? [
            ...simplifyRDP(item.pts.slice(0, Math.floor(item.pts.length / 2) + 1), coarseEps),
            ...simplifyRDP(item.pts.slice(Math.floor(item.pts.length / 2)), coarseEps).slice(1),
          ]
        : simplifyRDP(item.pts, coarseEps);
      for (let i = 0; i < pts.length - 1; i++) {
        if (dist2D(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) > 1e-5) {
          segments.push({
            ax: pts[i][0],
            ay: pts[i][1],
            bx: pts[i + 1][0],
            by: pts[i + 1][1],
            strokeIdx: sIdx,
          });
        }
      }
    }
  }

  // 3. Smart Gap Closing: connect small human drawing gaps between endpoints or near-T-junctions
  if (gapTol > 0 && openEndpoints.length > 0) {
    const gapTolSq = gapTol * gapTol;
    const baseSegCount = segments.length;
    const bridgedEndpoint = new Uint8Array(openEndpoints.length);

    for (let i = 0; i < openEndpoints.length; i++) {
      const ep = openEndpoints[i];
      // Check if endpoint already touches another stroke's segment within vertexEps
      let alreadyTouching = false;
      for (let s = 0; s < baseSegCount; s++) {
        const seg = segments[s];
        if (seg.strokeIdx === ep.strokeIdx) continue;
        const { distSq } = pointToSegmentDistSq(ep.x, ep.y, seg.ax, seg.ay, seg.bx, seg.by);
        if (distSq <= vertexEps * vertexEps) {
          alreadyTouching = true;
          break;
        }
      }
      if (alreadyTouching) {
        bridgedEndpoint[i] = 1;
        continue;
      }

      // First try matching another open endpoint within gapTol
      let bestIdx = -1;
      let bestDistSq = gapTolSq;
      for (let j = 0; j < openEndpoints.length; j++) {
        if (i === j) continue;
        const other = openEndpoints[j];
        // For same stroke, only close if it has >= 3 points (a near-closed loop, never a straight line!)
        if (other.strokeIdx === ep.strokeIdx && ep.pointCount < 3) continue;
        const dx = other.x - ep.x;
        const dy = other.y - ep.y;
        const dSq = dx * dx + dy * dy;
        if (dSq > vertexEps * vertexEps && dSq <= bestDistSq) {
          bestDistSq = dSq;
          bestIdx = j;
        }
      }

      if (bestIdx !== -1) {
        const other = openEndpoints[bestIdx];
        segments.push({
          ax: ep.x,
          ay: ep.y,
          bx: other.x,
          by: other.y,
          strokeIdx: -1,
        });
        bridgedEndpoint[i] = 1;
        bridgedEndpoint[bestIdx] = 1;
        continue;
      }

      // Otherwise check near-T-junction onto any other stroke's segment within gapTol
      let bestSegDistSq = gapTolSq;
      let bestProjX = 0;
      let bestProjY = 0;
      let foundT = false;
      for (let s = 0; s < baseSegCount; s++) {
        const seg = segments[s];
        if (seg.strokeIdx === ep.strokeIdx) continue;
        const hit = pointToSegmentDistSq(ep.x, ep.y, seg.ax, seg.ay, seg.bx, seg.by);
        if (hit.distSq > vertexEps * vertexEps && hit.distSq <= bestSegDistSq) {
          bestSegDistSq = hit.distSq;
          bestProjX = hit.projX;
          bestProjY = hit.projY;
          foundT = true;
        }
      }
      if (foundT) {
        segments.push({
          ax: ep.x,
          ay: ep.y,
          bx: bestProjX,
          by: bestProjY,
          strokeIdx: -1,
        });
        bridgedEndpoint[i] = 1;
      }
    }
  }

  // 4. Split all segments at mutual intersections (proper crossings, T-junctions, collinear overlaps)
  const segCount = segments.length;
  const splitParams: number[][] = Array.from({ length: segCount }, () => [0, 1]);
  const segBBoxes = segments.map((s) => ({
    minX: Math.min(s.ax, s.bx),
    minY: Math.min(s.ay, s.by),
    maxX: Math.max(s.ax, s.bx),
    maxY: Math.max(s.ay, s.by),
  }));
  const tEps = 1e-6;
  const hitTol = vertexEps;
  const hitTolSq = hitTol * hitTol;

  for (let i = 0; i < segCount; i++) {
    const s1 = segments[i];
    const b1 = segBBoxes[i];
    const dx1 = s1.bx - s1.ax;
    const dy1 = s1.by - s1.ay;
    const len1Sq = dx1 * dx1 + dy1 * dy1;
    if (len1Sq <= 1e-14) continue;

    for (let j = i + 1; j < segCount; j++) {
      const b2 = segBBoxes[j];
      if (
        b1.maxX + hitTol < b2.minX ||
        b2.maxX + hitTol < b1.minX ||
        b1.maxY + hitTol < b2.minY ||
        b2.maxY + hitTol < b1.minY
      ) {
        continue;
      }
      const s2 = segments[j];
      const dx2 = s2.bx - s2.ax;
      const dy2 = s2.by - s2.ay;
      const len2Sq = dx2 * dx2 + dy2 * dy2;
      if (len2Sq <= 1e-14) continue;

      const denom = dx1 * dy2 - dy1 * dx2;
      const rx = s2.ax - s1.ax;
      const ry = s2.ay - s1.ay;

      if (Math.abs(denom) > EPS * Math.sqrt(len1Sq * len2Sq)) {
        const t = (rx * dy2 - ry * dx2) / denom;
        const u = (rx * dy1 - ry * dx1) / denom;
        const padT = hitTol / Math.sqrt(len1Sq);
        const padU = hitTol / Math.sqrt(len2Sq);
        if (t >= -padT && t <= 1 + padT && u >= -padU && u <= 1 + padU) {
          const ct = Math.max(0, Math.min(1, t));
          const cu = Math.max(0, Math.min(1, u));
          if (ct > tEps && ct < 1 - tEps) splitParams[i].push(ct);
          if (cu > tEps && cu < 1 - tEps) splitParams[j].push(cu);
        }
      } else {
        // Near-parallel / collinear: project endpoints onto each other if within hitTol
        const checks: Array<[number, number, Seg2D, number, number]> = [
          [s2.ax, s2.ay, s1, i, len1Sq],
          [s2.bx, s2.by, s1, i, len1Sq],
          [s1.ax, s1.ay, s2, j, len2Sq],
          [s1.bx, s1.by, s2, j, len2Sq],
        ];
        for (const [px, py, seg, idx] of checks) {
          const hit = pointToSegmentDistSq(px, py, seg.ax, seg.ay, seg.bx, seg.by);
          if (hit.distSq <= hitTolSq && hit.t > tEps && hit.t < 1 - tEps) {
            splitParams[idx].push(hit.t);
          }
        }
      }
    }
  }

  // 5. Merge vertices within vertexEps using spatial lookup and build deduplicated graph
  const vx: number[] = [];
  const vy: number[] = [];
  const cellSize = vertexEps * 2;
  const grid = new Map<string, number[]>();

  const getOrAddVertex = (x: number, y: number): number => {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    let bestId = -1;
    let bestDistSq = vertexEps * vertexEps;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const vid = bucket[k];
          const ex = vx[vid] - x;
          const ey = vy[vid] - y;
          const dSq = ex * ex + ey * ey;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestId = vid;
          }
        }
      }
    }
    if (bestId !== -1) return bestId;
    const id = vx.length;
    vx.push(x);
    vy.push(y);
    const key = `${gx},${gy}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(id);
    return id;
  };

  const edgeSet = new Set<string>();
  const undirectedEdges: Array<[number, number]> = [];
  const addEdge = (u: number, v: number) => {
    if (u === v) return;
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const key = `${a}:${b}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    undirectedEdges.push([a, b]);
  };

  for (let i = 0; i < segCount; i++) {
    const seg = segments[i];
    const ts = splitParams[i];
    ts.sort((a, b) => a - b);
    let prevT = ts[0];
    let prevV = getOrAddVertex(
      seg.ax + (seg.bx - seg.ax) * prevT,
      seg.ay + (seg.by - seg.ay) * prevT,
    );
    for (let k = 1; k < ts.length; k++) {
      const currT = ts[k];
      if (currT - prevT <= 1e-6) continue;
      const currV = getOrAddVertex(
        seg.ax + (seg.bx - seg.ax) * currT,
        seg.ay + (seg.by - seg.ay) * currT,
      );
      addEdge(prevV, currV);
      prevT = currT;
      prevV = currV;
    }
  }

  // 6. Iteratively prune dangling degree <= 1 edges (open strokes & corner overshoots)
  const vertexCount = vx.length;
  const adj: Array<Set<number>> = Array.from({ length: vertexCount }, () => new Set<number>());
  for (const [u, v] of undirectedEdges) {
    adj[u].add(v);
    adj[v].add(u);
  }

  const danglingEndpoints: Array<[number, number]> = [];
  const queue: number[] = [];
  for (let v = 0; v < vertexCount; v++) {
    if (adj[v].size === 1) {
      danglingEndpoints.push([vx[v], vy[v]]);
      queue.push(v);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const v = queue[head++];
    if (adj[v].size !== 1) continue;
    const [nb] = adj[v];
    adj[v].delete(nb);
    adj[nb].delete(v);
    if (adj[nb].size === 1) {
      queue.push(nb);
    }
  }

  // Collect surviving cycle edges
  const cycleEdges: Array<[number, number]> = [];
  for (let u = 0; u < vertexCount; u++) {
    for (const v of adj[u]) {
      if (u < v) cycleEdges.push([u, v]);
    }
  }

  if (cycleEdges.length < 3) {
    return {
      ok: false,
      reason: 'open-region',
      openEndpoints: danglingEndpoints.slice(0, 8),
      closedFaceCount: 0,
    };
  }

  // 7. Compute connected components of the cycle graph
  const componentOfVertex = new Int32Array(vertexCount).fill(-1);
  let componentCount = 0;
  for (let v = 0; v < vertexCount; v++) {
    if (adj[v].size === 0 || componentOfVertex[v] !== -1) continue;
    const cid = componentCount++;
    const bfs = [v];
    componentOfVertex[v] = cid;
    let bh = 0;
    while (bh < bfs.length) {
      const cur = bfs[bh++];
      for (const nb of adj[cur]) {
        if (componentOfVertex[nb] === -1) {
          componentOfVertex[nb] = cid;
          bfs.push(nb);
        }
      }
    }
  }

  // 8. Build Half-Edges (DCEL) and walk all faces
  const halfEdges: HalfEdge[] = [];
  const outgoing: number[][] = Array.from({ length: vertexCount }, () => []);

  for (const [u, v] of cycleEdges) {
    const e0 = halfEdges.length;
    const e1 = e0 + 1;
    halfEdges.push(
      {
        id: e0,
        from: u,
        to: v,
        twin: e1,
        angle: Math.atan2(vy[v] - vy[u], vx[v] - vx[u]),
        visited: false,
      },
      {
        id: e1,
        from: v,
        to: u,
        twin: e0,
        angle: Math.atan2(vy[u] - vy[v], vx[u] - vx[v]),
        visited: false,
      },
    );
    outgoing[u].push(e0);
    outgoing[v].push(e1);
  }

  const outIndexOfEdge = new Int32Array(halfEdges.length);
  for (let v = 0; v < vertexCount; v++) {
    const list = outgoing[v];
    if (list.length === 0) continue;
    list.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);
    for (let i = 0; i < list.length; i++) {
      outIndexOfEdge[list[i]] = i;
    }
  }

  const boundedFaces: ExtractedFace[] = [];
  const outerFaceByComponent = new Map<number, ExtractedFace>();

  for (let i = 0; i < halfEdges.length; i++) {
    if (halfEdges[i].visited) continue;
    const ring: Array<[number, number]> = [];
    let curr = i;
    let steps = 0;
    const maxSteps = halfEdges.length + 2;
    let closedLoop = false;

    while (steps < maxSteps) {
      const he = halfEdges[curr];
      if (he.visited) {
        closedLoop = curr === i;
        break;
      }
      he.visited = true;
      ring.push([vx[he.from], vy[he.from]]);

      const v = he.to;
      const list = outgoing[v];
      const deg = list.length;
      if (deg === 0) break;
      const twinPos = outIndexOfEdge[he.twin];
      // Immediately clockwise from twin = interior minimal CCW face
      const nextPos = (twinPos - 1 + deg) % deg;
      curr = list[nextPos];
      steps++;
    }

    if (!closedLoop || ring.length < 3) continue;
    const sanitized = sanitizeContour2D(ring, 1e-5);
    if (sanitized.length < 3) continue;
    const sArea = signedArea2D(sanitized);
    const absArea = Math.abs(sArea);
    if (!Number.isFinite(absArea) || absArea <= MIN_FACE_AREA) continue;

    const cid = componentOfVertex[halfEdges[i].from];
    const bbox = computeBBox2D(sanitized);

    if (sArea > 0) {
      boundedFaces.push({
        ring: sanitized,
        area: absArea,
        signedArea: sArea,
        componentId: cid,
        bbox,
        samplePoint: findInteriorPoint2D(sanitized),
      });
    } else {
      // Negative signed area = unbounded outer perimeter of this connected component (CW)
      const prevOuter = outerFaceByComponent.get(cid);
      if (!prevOuter || absArea > prevOuter.area) {
        const ccwCopy = sanitized.slice().reverse();
        outerFaceByComponent.set(cid, {
          ring: sanitized, // already CW (ideal for hole)
          area: absArea,
          signedArea: sArea,
          componentId: cid,
          bbox,
          samplePoint: findInteriorPoint2D(ccwCopy),
        });
      }
    }
  }

  if (boundedFaces.length === 0) {
    return {
      ok: false,
      reason: 'open-region',
      openEndpoints: danglingEndpoints.slice(0, 8),
      closedFaceCount: 0,
    };
  }

  // 9. Find tightest (smallest-area) bounded face containing click2D
  const findEnclosingFace = (px: number, py: number): ExtractedFace | null => {
    let best: ExtractedFace | null = null;
    for (let i = 0; i < boundedFaces.length; i++) {
      const f = boundedFaces[i];
      if (!pointInBBox(px, py, f.bbox, 1e-6)) continue;
      if (isPointInPolygon2D(px, py, f.ring)) {
        if (!best || f.area < best.area) {
          best = f;
        }
      }
    }
    return best;
  };

  let target = findEnclosingFace(click2D[0], click2D[1]);

  // If user clicked directly on the outline/stroke itself (e.g. Circle line), probe tiny inward offsets
  if (!target && options.allowBoundaryProbe) {
    const probeRadii = [
      Math.max(0.015, Math.min(0.14, avgWidth * 0.85)),
      Math.max(0.04, Math.min(0.28, avgWidth * 1.65)),
    ];
    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.707, 0.707],
      [-0.707, 0.707],
      [0.707, -0.707],
      [-0.707, -0.707],
    ];
    let bestProbe: ExtractedFace | null = null;
    for (const probeDist of probeRadii) {
      for (const [dx, dy] of dirs) {
        const hit = findEnclosingFace(click2D[0] + dx * probeDist, click2D[1] + dy * probeDist);
        if (hit && (!bestProbe || hit.area < bestProbe.area)) {
          bestProbe = hit;
        }
      }
      if (bestProbe) break;
    }
    target = bestProbe;
  }

  if (!target) {
    return {
      ok: false,
      reason: 'outside-closed',
      closedFaceCount: boundedFaces.length,
    };
  }

  // 10. Detect disconnected interior components (floating windows/doors/islands) as polygon holes
  const candidateHoles: ExtractedFace[] = [];
  for (const [cid, outerFace] of outerFaceByComponent.entries()) {
    if (cid === target.componentId) continue;
    if (outerFace.area >= target.area - MIN_FACE_AREA) continue;
    if (!pointInBBox(outerFace.samplePoint[0], outerFace.samplePoint[1], target.bbox)) continue;
    if (isPointInPolygon2D(outerFace.samplePoint[0], outerFace.samplePoint[1], target.ring)) {
      candidateHoles.push(outerFace);
    }
  }

  // Keep only top-level holes directly inside target (not nested inside another hole)
  const holes: Array<Array<[number, number]>> = [];
  for (let i = 0; i < candidateHoles.length; i++) {
    const h = candidateHoles[i];
    let nested = false;
    for (let j = 0; j < candidateHoles.length; j++) {
      if (i === j) continue;
      const other = candidateHoles[j];
      if (other.area <= h.area) continue;
      if (
        pointInBBox(h.samplePoint[0], h.samplePoint[1], other.bbox) &&
        isPointInPolygon2D(h.samplePoint[0], h.samplePoint[1], other.ring)
      ) {
        nested = true;
        break;
      }
    }
    if (!nested) {
      // Ensure hole ring is CW
      const holeRing = signedArea2D(h.ring) > 0 ? h.ring.slice().reverse() : h.ring.slice();
      holes.push(holeRing);
    }
  }

  return {
    ok: true,
    contour: target.ring,
    holes,
    area: target.area,
    centroid: computePolygonCentroid(target.ring),
  };
}

/**
 * Fits a 3D plane from a stroke using Newell's method (robust for closed & curved strokes),
 * falling back to the stroke's average surface normal when points are nearly collinear.
 */
export function fitPlaneFromStroke(
  stroke: StrokeData,
): { origin: Vec3; normal: Vec3; tangent: Vec3 } | null {
  const pts = stroke.points;
  if (pts.length < 2) return null;

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < pts.length; i++) {
    cx += pts[i].position[0];
    cy += pts[i].position[1];
    cz += pts[i].position[2];
  }
  const invN = 1 / pts.length;
  const origin: Vec3 = [cx * invN, cy * invN, cz * invN];

  // Newell's normal for polygons / non-collinear loops
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i].position;
    const b = pts[(i + 1) % pts.length].position;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }

  const lenSq = nx * nx + ny * ny + nz * nz;
  let normal: Vec3;
  if (lenSq > 1e-8) {
    const invLen = 1 / Math.sqrt(lenSq);
    normal = [nx * invLen, ny * invLen, nz * invLen];
  } else {
    // Fallback to average stored point normal (e.g. straight Line strokes)
    let anX = 0;
    let anY = 0;
    let anZ = 0;
    for (let i = 0; i < pts.length; i++) {
      anX += pts[i].normal[0];
      anY += pts[i].normal[1];
      anZ += pts[i].normal[2];
    }
    const aLenSq = anX * anX + anY * anY + anZ * anZ;
    if (aLenSq <= 1e-10) return null;
    const invALen = 1 / Math.sqrt(aLenSq);
    normal = [anX * invALen, anY * invALen, anZ * invALen];
  }

  const basis = computePlaneBasis(normal);
  return {
    origin,
    normal: [basis.normal.x, basis.normal.y, basis.normal.z],
    tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
  };
}

/**
 * Checks whether a 3D world stroke lies coplanar with a plane (within planeTolerance).
 */
export function isStrokeCoplanarWithPlane(
  stroke: StrokeData,
  origin: Vec3,
  normal: Vec3,
  planeTolerance: number,
): boolean {
  const pts = stroke.points;
  if (pts.length < 2) return false;
  const [ox, oy, oz] = origin;
  const [nx, ny, nz] = normal;

  // Both endpoints must lie within tolerance of the plane
  const first = pts[0].position;
  const last = pts[pts.length - 1].position;
  const dFirst = Math.abs((first[0] - ox) * nx + (first[1] - oy) * ny + (first[2] - oz) * nz);
  const dLast = Math.abs((last[0] - ox) * nx + (last[1] - oy) * ny + (last[2] - oz) * nz);
  if (dFirst > planeTolerance || dLast > planeTolerance) return false;

  let insideCount = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i].position;
    const d = Math.abs((p[0] - ox) * nx + (p[1] - oy) * ny + (p[2] - oz) * nz);
    if (d <= planeTolerance) insideCount++;
  }
  return insideCount / pts.length >= 0.88;
}

/**
 * Deduplicates and extracts candidate 3D planes from visible world strokes
 * (handles curved loops like Circles AND pairs of non-parallel straight Lines with no active guide).
 */
export function extractCandidatePlanesFromStrokes(
  strokes: readonly StrokeData[],
  maxPlanes = 24,
): CandidateFillPlane[] {
  const planes: CandidateFillPlane[] = [];

  const pushUniquePlane = (
    origin: Vec3,
    normal: Vec3,
    guideId: string | null,
    priority: number,
  ) => {
    if (planes.length >= maxPlanes) return;
    const basis = computePlaneBasis(normal);
    const nx = basis.normal.x;
    const ny = basis.normal.y;
    const nz = basis.normal.z;
    const d = origin[0] * nx + origin[1] * ny + origin[2] * nz;

    for (let i = 0; i < planes.length; i++) {
      const existing = planes[i];
      const dot =
        existing.normal[0] * nx + existing.normal[1] * ny + existing.normal[2] * nz;
      if (Math.abs(dot) > 0.96) {
        const sign = dot >= 0 ? 1 : -1;
        const existingD =
          existing.origin[0] * existing.normal[0] +
          existing.origin[1] * existing.normal[1] +
          existing.origin[2] * existing.normal[2];
        if (Math.abs(existingD - d * sign) < 0.08) {
          return;
        }
      }
    }

    planes.push({
      origin,
      normal: [nx, ny, nz],
      tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
      guideId,
      source: 'stroke-plane',
      priority,
    });
  };

  // 1. Direct stroke-fitted planes (Circles, Ellipses, freehand loops, stored-normal lines)
  const lineReps: Array<{
    stroke: StrokeData;
    start: THREE.Vector3;
    end: THREE.Vector3;
    dir: THREE.Vector3;
  }> = [];

  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (s.points.length < 2) continue;
    const fitted = fitPlaneFromStroke(s);
    if (fitted) {
      pushUniquePlane(fitted.origin, fitted.normal, s.guideId, 1);
    }

    const start = new THREE.Vector3(...s.points[0].position);
    const end = new THREE.Vector3(...s.points[s.points.length - 1].position);
    const dir = new THREE.Vector3().subVectors(end, start);
    if (dir.lengthSq() > 1e-6) {
      dir.normalize();
      lineReps.push({ stroke: s, start, end, dir });
    }
  }

  // 2. Pairwise planes spanned by nearby non-parallel open lines (e.g. 4 Lines drawn freely in 3D)
  const cross = new THREE.Vector3();
  const limit = Math.min(lineReps.length, 40);
  for (let i = 0; i < limit && planes.length < maxPlanes; i++) {
    const a = lineReps[i];
    for (let j = i + 1; j < limit && planes.length < maxPlanes; j++) {
      const b = lineReps[j];
      cross.crossVectors(a.dir, b.dir);
      if (cross.lengthSq() < 0.04) continue; // nearly parallel
      // Check if endpoints are reasonably close (within 0.6 units) to avoid random distant pairings
      const minEndDist = Math.min(
        a.start.distanceTo(b.start),
        a.start.distanceTo(b.end),
        a.end.distanceTo(b.start),
        a.end.distanceTo(b.end),
      );
      if (minEndDist > 0.6) continue;
      cross.normalize();
      pushUniquePlane(
        [a.start.x, a.start.y, a.start.z],
        [cross.x, cross.y, cross.z],
        a.stroke.guideId ?? b.stroke.guideId,
        2,
      );
    }
  }

  return planes;
}

/**
 * Projects coplanar 3D strokes onto a plane as 2D polylines ready for `solvePlanarRegionFill`.
 */
export function projectStrokesToPlanar2D(
  strokes: readonly StrokeData[],
  origin: Vec3,
  normal: Vec3,
  tangent: Vec3,
  planeTolerance: number,
  skipCoplanarCheck = false,
): PlanarStroke2D[] {
  const out: PlanarStroke2D[] = [];
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (s.points.length < 2) continue;
    if (!skipCoplanarCheck && !isStrokeCoplanarWithPlane(s, origin, normal, planeTolerance)) {
      continue;
    }
    const worldPts = s.points.map((pt) => pt.position);
    const projected = projectWorldPointsToPlane2D(worldPts, origin, normal, tangent);
    // Preserve raw projected polyline (including exact closing vertex if closed)
    const basis = computePlaneBasis(normal, tangent);
    const raw2D: Array<[number, number]> = [];
    for (let k = 0; k < worldPts.length; k++) {
      const wp = worldPts[k];
      const dx = wp[0] - origin[0];
      const dy = wp[1] - origin[1];
      const dz = wp[2] - origin[2];
      const u = dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z;
      const v = dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z;
      if (Number.isFinite(u) && Number.isFinite(v)) {
        raw2D.push([u, v]);
      }
    }
    if (raw2D.length >= 2 || projected.contour.length >= 2) {
      out.push({
        id: s.id,
        points: raw2D.length >= 2 ? raw2D : projected.contour,
        strokeWidth: s.size,
      });
    }
  }
  return out;
}

/**
 * Checks whether an existing FillPolygonData covers practically the exact same planar region
 * so repeated single-click fills recolor cleanly instead of stacking duplicate meshes.
 */
export function isEquivalentFillRegion(
  existing: FillPolygonData,
  origin: Vec3,
  normal: Vec3,
  tangent: Vec3,
  contour: ReadonlyArray<[number, number]>,
  holeCount: number,
  area: number,
  centroid: readonly [number, number],
): boolean {
  if ((existing.holes?.length ?? 0) !== holeCount) return false;
  const dot =
    existing.planeNormal[0] * normal[0] +
    existing.planeNormal[1] * normal[1] +
    existing.planeNormal[2] * normal[2];
  if (Math.abs(dot) < 0.96) return false;

  const existingArea = Math.abs(signedArea2D(existing.contour));
  if (existingArea <= MIN_FACE_AREA) return false;
  const areaDiff = Math.abs(existingArea - area) / Math.max(existingArea, area);
  if (areaDiff > 0.08) return false;

  // Map new centroid into world space and compare against existing fill centroid in world space
  const newBasis = computePlaneBasis(normal, tangent);
  const newCx =
    origin[0] + newBasis.tangent.x * centroid[0] + newBasis.bitangent.x * centroid[1];
  const newCy =
    origin[1] + newBasis.tangent.y * centroid[0] + newBasis.bitangent.y * centroid[1];
  const newCz =
    origin[2] + newBasis.tangent.z * centroid[0] + newBasis.bitangent.z * centroid[1];

  const exCentroid = computePolygonCentroid(existing.contour);
  const exBasis = computePlaneBasis(existing.planeNormal, existing.planeTangent);
  const exCx =
    existing.planeOrigin[0] +
    exBasis.tangent.x * exCentroid[0] +
    exBasis.bitangent.x * exCentroid[1];
  const exCy =
    existing.planeOrigin[1] +
    exBasis.tangent.y * exCentroid[0] +
    exBasis.bitangent.y * exCentroid[1];
  const exCz =
    existing.planeOrigin[2] +
    exBasis.tangent.z * exCentroid[0] +
    exBasis.bitangent.z * exCentroid[1];

  const dist = Math.hypot(newCx - exCx, newCy - exCy, newCz - exCz);
  const charLen = Math.sqrt(Math.max(area, existingArea));
  if (dist > Math.max(0.08, charLen * 0.12)) return false;

  return contour.length >= 3;
}
