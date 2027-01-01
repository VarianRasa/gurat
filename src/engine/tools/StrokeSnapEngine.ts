import * as THREE from 'three';
import type {
  SmartSnapConfig,
  StrokeData,
  StrokePoint,
  StrokeSnapKind,
  Vec3,
} from '../core/types';

export type SnapPointerKind = 'mouse' | 'pen' | 'touch';

export interface ScreenSpaceSnapStroke {
  id: string;
  points: ReadonlyArray<{ position: Vec3 }>;
  /** World transform matrix if the stroke belongs to a 2.5D canvas plane; null for world strokes. */
  canvasMatrixWorld: THREE.Matrix4 | null;
  /** True when the stroke belongs to the currently active 2.5D canvas plane. */
  sameActiveCanvas: boolean;
}

export interface ScreenSpaceSnapQuery {
  /** Pointer coordinates relative to viewport top-left in CSS pixels. */
  pointerX: number;
  pointerY: number;
  viewportWidth: number;
  viewportHeight: number;
  camera: THREE.Camera;
  pointerType: SnapPointerKind;
  config: SmartSnapConfig;
  strokes: ReadonlyArray<ScreenSpaceSnapStroke>;
  /** Optional world-to-local inverse matrix of the active 2.5D canvas. */
  activeCanvasInvMatrix?: THREE.Matrix4 | null;
  /** Optional stroke ID to skip (e.g. currently drawn stroke). */
  excludeStrokeId?: string | null;
  /** Optional override radius in CSS pixels (e.g. for Pick Depth tap). */
  radiusOverridePx?: number;
  /** When true, ignores config.enabled and searches both endpoints and stroke curves. */
  forceSearchAll?: boolean;
  /** Optional minimum screen distance from a starting point (prevents self-gluing immediately on start). */
  ignoreNearScreenPoint?: { x: number; y: number; minDistancePx: number } | null;
}

export interface ScreenSpaceSnapMatch {
  worldPos: Vec3;
  localPos: Vec3;
  screenX: number;
  screenY: number;
  distancePx: number;
  ndcZ: number;
  kind: StrokeSnapKind;
  strokeId: string;
}

// Reusable scratch allocations to keep hover/draw snapping allocation-free per segment.
const _vpMatrix = new THREE.Matrix4();
const _clipA = new THREE.Vector4();
const _clipB = new THREE.Vector4();
const _worldA = new THREE.Vector3();
const _worldB = new THREE.Vector3();
const _snapWorld = new THREE.Vector3();
const _snapLocal = new THREE.Vector3();
const _snapClip = new THREE.Vector4();

const FRONT_DEPTH_TIE_PX = 3.0;
const MIN_CLIP_W = 1e-5;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function sanitizeSmartSnapConfig(
  raw: Partial<SmartSnapConfig>,
  base: SmartSnapConfig,
): SmartSnapConfig {
  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : base.enabled,
    snapToEndpoints:
      raw.snapToEndpoints !== undefined ? Boolean(raw.snapToEndpoints) : base.snapToEndpoints,
    snapToStrokes:
      raw.snapToStrokes !== undefined ? Boolean(raw.snapToStrokes) : base.snapToStrokes,
    autoAnchorDepth:
      raw.autoAnchorDepth !== undefined ? Boolean(raw.autoAnchorDepth) : base.autoAnchorDepth,
    autoConnectEnd:
      raw.autoConnectEnd !== undefined ? Boolean(raw.autoConnectEnd) : base.autoConnectEnd,
    mouseRadiusPx:
      raw.mouseRadiusPx !== undefined
        ? Math.round(clamp(raw.mouseRadiusPx, 6, 40))
        : base.mouseRadiusPx,
    stylusRadiusPx:
      raw.stylusRadiusPx !== undefined
        ? Math.round(clamp(raw.stylusRadiusPx, 6, 44))
        : base.stylusRadiusPx,
    touchRadiusPx:
      raw.touchRadiusPx !== undefined
        ? Math.round(clamp(raw.touchRadiusPx, 10, 56))
        : base.touchRadiusPx,
  };
}

/**
 * Returns the effective screen-space magnetic snap radius in CSS pixels
 * calibrated for touch fingers, stylus nibs, or mouse pointers.
 */
export function getSnapRadiusPxForPointer(
  config: SmartSnapConfig,
  pointerType: SnapPointerKind,
): number {
  if (pointerType === 'touch') {
    return clamp(config.touchRadiusPx, 10, 56);
  }
  if (pointerType === 'pen') {
    return clamp(config.stylusRadiusPx, 6, 44);
  }
  return clamp(config.mouseRadiusPx, 6, 40);
}

function toWorldPos(
  local: Vec3,
  canvasMatrixWorld: THREE.Matrix4 | null,
  out: THREE.Vector3,
): THREE.Vector3 {
  out.set(local[0], local[1], local[2]);
  if (canvasMatrixWorld) {
    out.applyMatrix4(canvasMatrixWorld);
  }
  return out;
}

function projectToClip(world: THREE.Vector3, vpMatrix: THREE.Matrix4, out: THREE.Vector4): boolean {
  out.set(world.x, world.y, world.z, 1).applyMatrix4(vpMatrix);
  if (!Number.isFinite(out.x) || !Number.isFinite(out.y) || !Number.isFinite(out.z) || !Number.isFinite(out.w)) {
    return false;
  }
  return out.w > MIN_CLIP_W;
}

/**
 * Camera-angle and zoom-invariant screen-space 3D magnet snap solver.
 *
 * Evaluates stroke endpoints and polyline segments directly in projected viewport
 * pixel space using perspective-correct homogeneous interpolation, then resolves
 * exact 3D world (and optional active-canvas local) coordinates. Front-most
 * targets win when multiple 3D lines overlap on screen.
 */
export function findScreenSpaceStrokeSnap(
  query: ScreenSpaceSnapQuery,
): ScreenSpaceSnapMatch | null {
  const {
    pointerX,
    pointerY,
    viewportWidth,
    viewportHeight,
    camera,
    pointerType,
    config,
    strokes,
    activeCanvasInvMatrix = null,
    excludeStrokeId = null,
    radiusOverridePx,
    forceSearchAll = false,
    ignoreNearScreenPoint = null,
  } = query;

  if (!forceSearchAll && !config.enabled) return null;
  const searchEndpoints = forceSearchAll || config.snapToEndpoints;
  const searchCurves = forceSearchAll || config.snapToStrokes;
  if (!searchEndpoints && !searchCurves) return null;

  if (viewportWidth <= 0 || viewportHeight <= 0 || strokes.length === 0) return null;

  const radiusPx =
    typeof radiusOverridePx === 'number' && Number.isFinite(radiusOverridePx) && radiusOverridePx > 0
      ? radiusOverridePx
      : getSnapRadiusPxForPointer(config, pointerType);
  const radiusSq = radiusPx * radiusPx;
  const halfW = viewportWidth * 0.5;
  const halfH = viewportHeight * 0.5;

  camera.updateMatrixWorld();
  _vpMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

  let bestScore = Infinity;
  let bestDistPx = Infinity;
  let bestNdcZ = Infinity;
  let bestKind: StrokeSnapKind = 'on-stroke';
  let bestStrokeId = '';
  let bestScreenX = 0;
  let bestScreenY = 0;
  let bestWorldX = 0;
  let bestWorldY = 0;
  let bestWorldZ = 0;
  let bestLocalX = 0;
  let bestLocalY = 0;
  let bestLocalZ = 0;
  let hasBest = false;

  const considerCandidate = (
    worldX: number,
    worldY: number,
    worldZ: number,
    localX: number,
    localY: number,
    localZ: number,
    screenX: number,
    screenY: number,
    ndcZ: number,
    distPx: number,
    kind: StrokeSnapKind,
    strokeId: string,
  ): void => {
    if (ndcZ < -1 || ndcZ > 1) return;
    if (ignoreNearScreenPoint) {
      const ix = screenX - ignoreNearScreenPoint.x;
      const iy = screenY - ignoreNearScreenPoint.y;
      if (ix * ix + iy * iy < ignoreNearScreenPoint.minDistancePx * ignoreNearScreenPoint.minDistancePx) {
        return;
      }
    }

    const tier = kind === 'endpoint' && searchEndpoints ? 0 : 1;
    const score = distPx;

    if (!hasBest) {
      hasBest = true;
      bestScore = score;
      bestDistPx = distPx;
      bestNdcZ = ndcZ;
      bestKind = kind;
      bestStrokeId = strokeId;
      bestScreenX = screenX;
      bestScreenY = screenY;
      bestWorldX = worldX;
      bestWorldY = worldY;
      bestWorldZ = worldZ;
      bestLocalX = localX;
      bestLocalY = localY;
      bestLocalZ = localZ;
      return;
    }

    const bestTier = bestKind === 'endpoint' && searchEndpoints ? 0 : 1;
    // When Snap to Endpoints is active, open endpoints inside the magnet radius take priority
    // over mid-stroke points (unless a different stroke is clearly closer in front of the camera).
    if (tier !== bestTier) {
      const candidateWinsTier =
        tier < bestTier
          ? strokeId === bestStrokeId || ndcZ <= bestNdcZ + 0.01
          : strokeId !== bestStrokeId && ndcZ < bestNdcZ - 0.01;
      if (candidateWinsTier) {
        bestScore = score;
        bestDistPx = distPx;
        bestNdcZ = ndcZ;
        bestKind = kind;
        bestStrokeId = strokeId;
        bestScreenX = screenX;
        bestScreenY = screenY;
        bestWorldX = worldX;
        bestWorldY = worldY;
        bestWorldZ = worldZ;
        bestLocalX = localX;
        bestLocalY = localY;
        bestLocalZ = localZ;
      }
      return;
    }

    // Front-most 3D stroke wins when candidates of the same tier are visually tied on screen.
    const scoreDiff = score - bestScore;
    const isCloserScore = scoreDiff < -FRONT_DEPTH_TIE_PX;
    const isTieFrontWin =
      Math.abs(scoreDiff) <= FRONT_DEPTH_TIE_PX &&
      (ndcZ < bestNdcZ - 1e-4 || (Math.abs(ndcZ - bestNdcZ) <= 1e-4 && score < bestScore));

    if (isCloserScore || isTieFrontWin) {
      bestScore = score;
      bestDistPx = distPx;
      bestNdcZ = ndcZ;
      bestKind = kind;
      bestStrokeId = strokeId;
      bestScreenX = screenX;
      bestScreenY = screenY;
      bestWorldX = worldX;
      bestWorldY = worldY;
      bestWorldZ = worldZ;
      bestLocalX = localX;
      bestLocalY = localY;
      bestLocalZ = localZ;
    }
  };

  for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
    const stroke = strokes[sIdx];
    if (stroke.id === excludeStrokeId) continue;
    const pts = stroke.points;
    const count = pts.length;
    if (count === 0) continue;

    // 1. Check exact endpoints first when endpoint snapping is active (or single-point stroke)
    if (searchEndpoints || count === 1) {
      const endpointIndices = count === 1 ? [0] : [0, count - 1];
      for (let e = 0; e < endpointIndices.length; e++) {
        const pt = pts[endpointIndices[e]].position;
        toWorldPos(pt, stroke.canvasMatrixWorld, _worldA);
        if (!projectToClip(_worldA, _vpMatrix, _clipA)) continue;
        const invW = 1 / _clipA.w;
        const ndcZ = _clipA.z * invW;
        if (ndcZ < -1 || ndcZ > 1) continue;
        const sx = (_clipA.x * invW + 1) * halfW;
        const sy = (1 - _clipA.y * invW) * halfH;
        const dx = sx - pointerX;
        const dy = sy - pointerY;
        const dSq = dx * dx + dy * dy;
        if (dSq > radiusSq) continue;

        let lx = _worldA.x;
        let ly = _worldA.y;
        let lz = _worldA.z;
        if (activeCanvasInvMatrix) {
          if (stroke.sameActiveCanvas) {
            lx = pt[0];
            ly = pt[1];
            lz = pt[2];
          } else {
            _snapLocal.copy(_worldA).applyMatrix4(activeCanvasInvMatrix);
            lx = _snapLocal.x;
            ly = _snapLocal.y;
            lz = _snapLocal.z;
          }
        }

        considerCandidate(
          _worldA.x,
          _worldA.y,
          _worldA.z,
          lx,
          ly,
          lz,
          sx,
          sy,
          ndcZ,
          Math.sqrt(dSq),
          'endpoint',
          stroke.id,
        );
      }
    }

    // 2. Check every segment along the stroke curve in projected screen space
    if (!searchCurves || count < 2) continue;

    // Stride huge high-density strokes slightly only if > 400 pts to preserve 120fps hover
    const step = count > 600 ? 2 : 1;

    toWorldPos(pts[0].position, stroke.canvasMatrixWorld, _worldA);
    let prevValid = projectToClip(_worldA, _vpMatrix, _clipA);
    let prevSx = 0;
    let prevSy = 0;
    let prevW = 1;
    if (prevValid) {
      const invW = 1 / _clipA.w;
      prevSx = (_clipA.x * invW + 1) * halfW;
      prevSy = (1 - _clipA.y * invW) * halfH;
      prevW = _clipA.w;
    }
    let prevPt = pts[0].position;

    for (let i = step; i < count; i += step) {
      const idx = i + step >= count ? count - 1 : i;
      const curPt = pts[idx].position;
      toWorldPos(curPt, stroke.canvasMatrixWorld, _worldB);
      const curValid = projectToClip(_worldB, _vpMatrix, _clipB);
      let curSx = 0;
      let curSy = 0;
      let curW = 1;
      if (curValid) {
        const invW = 1 / _clipB.w;
        curSx = (_clipB.x * invW + 1) * halfW;
        curSy = (1 - _clipB.y * invW) * halfH;
        curW = _clipB.w;
      }

      if (prevValid && curValid) {
        // Fast 2D AABB reject before dot-product projection
        const minX = (prevSx < curSx ? prevSx : curSx) - radiusPx;
        const maxX = (prevSx > curSx ? prevSx : curSx) + radiusPx;
        if (pointerX >= minX && pointerX <= maxX) {
          const minY = (prevSy < curSy ? prevSy : curSy) - radiusPx;
          const maxY = (prevSy > curSy ? prevSy : curSy) + radiusPx;
          if (pointerY >= minY && pointerY <= maxY) {
            const segDx = curSx - prevSx;
            const segDy = curSy - prevSy;
            const segLenSq = segDx * segDx + segDy * segDy;
            let uScreen = 0;
            if (segLenSq > 1e-8) {
              uScreen = ((pointerX - prevSx) * segDx + (pointerY - prevSy) * segDy) / segLenSq;
              if (uScreen < 0) uScreen = 0;
              else if (uScreen > 1) uScreen = 1;
            }

            const projSx = prevSx + segDx * uScreen;
            const projSy = prevSy + segDy * uScreen;
            const dx = projSx - pointerX;
            const dy = projSy - pointerY;
            const dSq = dx * dx + dy * dy;

            if (dSq <= radiusSq) {
              // Perspective-correct interpolation along the 3D segment:
              // uWorld = (uScreen * wA) / ((1 - uScreen) * wB + uScreen * wA)
              const denom = (1 - uScreen) * curW + uScreen * prevW;
              const uWorld =
                denom > MIN_CLIP_W ? clamp((uScreen * prevW) / denom, 0, 1) : uScreen;

              _snapWorld.set(
                _worldA.x + (_worldB.x - _worldA.x) * uWorld,
                _worldA.y + (_worldB.y - _worldA.y) * uWorld,
                _worldA.z + (_worldB.z - _worldA.z) * uWorld,
              );

              if (projectToClip(_snapWorld, _vpMatrix, _snapClip)) {
                const snapNdcZ = _snapClip.z / _snapClip.w;
                let lx = _snapWorld.x;
                let ly = _snapWorld.y;
                let lz = _snapWorld.z;
                if (activeCanvasInvMatrix) {
                  if (stroke.sameActiveCanvas) {
                    lx = prevPt[0] + (curPt[0] - prevPt[0]) * uWorld;
                    ly = prevPt[1] + (curPt[1] - prevPt[1]) * uWorld;
                    lz = prevPt[2] + (curPt[2] - prevPt[2]) * uWorld;
                  } else {
                    _snapLocal.copy(_snapWorld).applyMatrix4(activeCanvasInvMatrix);
                    lx = _snapLocal.x;
                    ly = _snapLocal.y;
                    lz = _snapLocal.z;
                  }
                }

                const isEndpoint =
                  (i === step && uWorld <= 0.02) || (idx === count - 1 && uWorld >= 0.98);
                considerCandidate(
                  _snapWorld.x,
                  _snapWorld.y,
                  _snapWorld.z,
                  lx,
                  ly,
                  lz,
                  projSx,
                  projSy,
                  snapNdcZ,
                  Math.sqrt(dSq),
                  isEndpoint ? 'endpoint' : 'on-stroke',
                  stroke.id,
                );
              }
            }
          }
        }
      }

      _worldA.copy(_worldB);
      _clipA.copy(_clipB);
      prevValid = curValid;
      prevSx = curSx;
      prevSy = curSy;
      prevW = curW;
      prevPt = curPt;
      if (idx === count - 1) break;
    }
  }

  if (!hasBest) return null;

  return {
    worldPos: [bestWorldX, bestWorldY, bestWorldZ],
    localPos: [bestLocalX, bestLocalY, bestLocalZ],
    screenX: bestScreenX,
    screenY: bestScreenY,
    distancePx: bestDistPx,
    ndcZ: bestNdcZ,
    kind: bestKind,
    strokeId: bestStrokeId,
  };
}

/**
 * Smoothly blends the finishing tail of a stroke onto a snapped 3D target point
 * so the stroke joins without a sudden 3D depth kink.
 */
export function applySmoothEndSnapTransition(
  points: StrokePoint[],
  targetPos: Vec3,
  maxBlendPoints = 6,
): boolean {
  const count = points.length;
  if (count < 2) return false;

  const last = points[count - 1].position;
  const dx = targetPos[0] - last[0];
  const dy = targetPos[1] - last[1];
  const dz = targetPos[2] - last[2];
  if (dx * dx + dy * dy + dz * dz < 1e-12) return false;

  // Never move index 0 (preserve anchored start point).
  const blendSpan = Math.min(maxBlendPoints, count - 1);
  const startIdx = count - blendSpan;

  for (let i = startIdx; i < count; i++) {
    const frac = (i - startIdx + 1) / blendSpan;
    const smooth = frac * frac * (3 - 2 * frac);
    const p = points[i].position;
    points[i].position = [
      p[0] + dx * smooth,
      p[1] + dy * smooth,
      p[2] + dz * smooth,
    ];
  }

  // Guarantee exact landing on the snapped target coordinate.
  points[count - 1].position = [targetPos[0], targetPos[1], targetPos[2]];
  return true;
}

/**
 * Extracts a representative 3D anchor point from a stroke (midpoint by index)
 * for Lock Depth / Match Last Stroke.
 */
export function computeStrokeAnchorWorldPoint(
  stroke: StrokeData,
  canvasMatrixWorld?: THREE.Matrix4 | null,
): Vec3 | null {
  if (!stroke.points || stroke.points.length === 0) return null;
  const mid = stroke.points[Math.floor(stroke.points.length / 2)].position;
  _worldA.set(mid[0], mid[1], mid[2]);
  if (canvasMatrixWorld) {
    _worldA.applyMatrix4(canvasMatrixWorld);
  }
  return [_worldA.x, _worldA.y, _worldA.z];
}
