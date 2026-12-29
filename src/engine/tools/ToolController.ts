import * as THREE from 'three';
import type { CommandHistory } from '../core/CommandHistory';
import type {
  MirrorPlaneConfig,
  ShapeKind,
  StrokeData,
  StrokeMaterialConfig,
  ToolId,
  Vec3,
} from '../core/types';
import type { GuideManager } from '../guides/GuideManager';
import type { StageManager } from '../stage/StageManager';
import { doesVacuumHitStroke, pointToSegmentDistanceSq, splitStrokeByEraser } from './EraseMath';
import {
  createMirroredStroke,
  getMirrorPlaneBasis,
  reflectPointAcrossPlane,
} from './MirrorMath';

export type TransformMode = 'move' | 'rotate' | 'scale';

export interface RestylePatch {
  brushId?: string;
  size?: number;
  materialPatch?: Partial<StrokeMaterialConfig>;
}

export interface ToolControllerHost {
  history: CommandHistory;
  stage: StageManager;
  guides: GuideManager;
  getStrokes(): ReadonlyMap<string, StrokeData>;
  addStroke(stroke: StrokeData): void;
  removeStroke(id: string): void;
  replaceStroke(stroke: StrokeData): void;
}

interface MirrorBasis {
  origin: THREE.Vector3;
  normal: THREE.Vector3;
}

interface TransformEntry {
  before: StrokeData;
  isMirrored: boolean;
}

interface TransformSession {
  entries: TransformEntry[];
  defaultPivot: Vec3;
  mirrorBasis: MirrorBasis | null;
}

interface EraseSession {
  prevSelection: string[];
  before: Map<string, StrokeData>;
  createdIds: Set<string>;
  changed: boolean;
  hadErase: boolean;
  hadVacuum: boolean;
  hadMirror: boolean;
}

const DEFAULT_OFFSET: Vec3 = [0.25, 0, 0.25];
const MIRROR_DEDUPE_EPS_SQ = 1e-18;
const MIRROR_MATCH_EPS_SQ = 1e-6;
const CHANGE_EPS = 1e-9;
const MIN_SCALE_ABS = 1e-4;
const MIN_VEC_LEN_SQ = 1e-12;

function cloneVec3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

function cloneMirror(m: MirrorPlaneConfig): MirrorPlaneConfig {
  return {
    enabled: m.enabled,
    axis: m.axis,
    position: cloneVec3(m.position),
    rotation: cloneVec3(m.rotation),
  };
}

function cloneStroke(stroke: StrokeData): StrokeData {
  return {
    id: stroke.id,
    groupId: stroke.groupId,
    guideId: stroke.guideId,
    brushId: stroke.brushId,
    size: stroke.size,
    material: { ...stroke.material },
    points: stroke.points.map((pt) => ({
      position: cloneVec3(pt.position),
      normal: cloneVec3(pt.normal),
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    })),
  };
}

function translateStroke(stroke: StrokeData, offset: Vec3, newId: string, groupId: string): StrokeData {
  const cloned = cloneStroke(stroke);
  cloned.id = newId;
  cloned.groupId = groupId;
  for (const pt of cloned.points) {
    pt.position[0] += offset[0];
    pt.position[1] += offset[1];
    pt.position[2] += offset[2];
  }
  return cloned;
}

function distSqVec3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function strokeDistanceSq(stroke: StrokeData, point: Vec3): number {
  const pts = stroke.points;
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return distSqVec3(pts[0].position, point);
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = pointToSegmentDistanceSq(point, pts[i].position, pts[i + 1].position);
    if (dSq < best) {
      best = dSq;
    }
  }
  return best;
}

function computeCentroid(strokes: StrokeData[]): Vec3 {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let count = 0;
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      sx += pt.position[0];
      sy += pt.position[1];
      sz += pt.position[2];
      count++;
    }
  }
  if (count === 0) {
    return [0, 0, 0];
  }
  return [sx / count, sy / count, sz / count];
}

function safeScaleFactor(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (Math.abs(value) < MIN_SCALE_ABS) {
    return value < 0 ? -MIN_SCALE_ABS : MIN_SCALE_ABS;
  }
  return value;
}

function reflectPointWithBasis(p: Vec3, origin: THREE.Vector3, normal: THREE.Vector3): Vec3 {
  const dx = p[0] - origin.x;
  const dy = p[1] - origin.y;
  const dz = p[2] - origin.z;
  const twiceDist = 2 * (dx * normal.x + dy * normal.y + dz * normal.z);
  return [
    p[0] - twiceDist * normal.x,
    p[1] - twiceDist * normal.y,
    p[2] - twiceDist * normal.z,
  ];
}

function reflectNormalWithBasis(n: Vec3, normal: THREE.Vector3): Vec3 {
  const twiceDot = 2 * (n[0] * normal.x + n[1] * normal.y + n[2] * normal.z);
  const rx = n[0] - twiceDot * normal.x;
  const ry = n[1] - twiceDot * normal.y;
  const rz = n[2] - twiceDot * normal.z;
  const lenSq = rx * rx + ry * ry + rz * rz;
  if (lenSq > MIN_VEC_LEN_SQ) {
    const invLen = 1 / Math.sqrt(lenSq);
    return [rx * invLen, ry * invLen, rz * invLen];
  }
  return [rx, ry, rz];
}

function applyRawTransformToPoint(
  position: Vec3,
  normal: Vec3,
  mode: TransformMode,
  delta: Vec3,
  pivot: Vec3,
  rotQuat: THREE.Quaternion | null,
): { position: Vec3; normal: Vec3 } {
  if (mode === 'move') {
    return {
      position: [position[0] + delta[0], position[1] + delta[1], position[2] + delta[2]],
      normal: cloneVec3(normal),
    };
  }

  if (mode === 'rotate' && rotQuat) {
    const rel = new THREE.Vector3(
      position[0] - pivot[0],
      position[1] - pivot[1],
      position[2] - pivot[2],
    ).applyQuaternion(rotQuat);
    const nVec = new THREE.Vector3(normal[0], normal[1], normal[2]).applyQuaternion(rotQuat);
    if (nVec.lengthSq() > MIN_VEC_LEN_SQ) {
      nVec.normalize();
    }
    return {
      position: [pivot[0] + rel.x, pivot[1] + rel.y, pivot[2] + rel.z],
      normal: [nVec.x, nVec.y, nVec.z],
    };
  }

  const sx = safeScaleFactor(delta[0]);
  const sy = safeScaleFactor(delta[1]);
  const sz = safeScaleFactor(delta[2]);
  const nx = normal[0] / sx;
  const ny = normal[1] / sy;
  const nz = normal[2] / sz;
  const nLenSq = nx * nx + ny * ny + nz * nz;
  const scaledNormal: Vec3 =
    nLenSq > MIN_VEC_LEN_SQ
      ? [nx / Math.sqrt(nLenSq), ny / Math.sqrt(nLenSq), nz / Math.sqrt(nLenSq)]
      : cloneVec3(normal);

  return {
    position: [
      pivot[0] + (position[0] - pivot[0]) * sx,
      pivot[1] + (position[1] - pivot[1]) * sy,
      pivot[2] + (position[2] - pivot[2]) * sz,
    ],
    normal: scaledNormal,
  };
}

function transformStrokeFromBaseline(
  baseline: StrokeData,
  mode: TransformMode,
  delta: Vec3,
  pivot: Vec3,
  isMirrored: boolean,
  mirrorBasis: MirrorBasis | null,
): StrokeData {
  const rotQuat =
    mode === 'rotate'
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(delta[0], delta[1], delta[2], 'XYZ'))
      : null;

  const out = cloneStroke(baseline);
  for (const pt of out.points) {
    if (!isMirrored || !mirrorBasis) {
      const next = applyRawTransformToPoint(pt.position, pt.normal, mode, delta, pivot, rotQuat);
      pt.position = next.position;
      pt.normal = next.normal;
    } else {
      // Exact Householder conjugation R(T(R(p))) works for any plane axis, offset, or rotation.
      const reflPos = reflectPointWithBasis(pt.position, mirrorBasis.origin, mirrorBasis.normal);
      const reflNorm = reflectNormalWithBasis(pt.normal, mirrorBasis.normal);
      const next = applyRawTransformToPoint(reflPos, reflNorm, mode, delta, pivot, rotQuat);
      pt.position = reflectPointWithBasis(next.position, mirrorBasis.origin, mirrorBasis.normal);
      pt.normal = reflectNormalWithBasis(next.normal, mirrorBasis.normal);
    }
  }
  return out;
}

function hasGeometryChanged(before: StrokeData, after: StrokeData): boolean {
  if (before.points.length !== after.points.length) {
    return true;
  }
  for (let i = 0; i < before.points.length; i++) {
    const bp = before.points[i];
    const ap = after.points[i];
    if (
      Math.abs(bp.position[0] - ap.position[0]) > CHANGE_EPS ||
      Math.abs(bp.position[1] - ap.position[1]) > CHANGE_EPS ||
      Math.abs(bp.position[2] - ap.position[2]) > CHANGE_EPS ||
      Math.abs(bp.normal[0] - ap.normal[0]) > CHANGE_EPS ||
      Math.abs(bp.normal[1] - ap.normal[1]) > CHANGE_EPS ||
      Math.abs(bp.normal[2] - ap.normal[2]) > CHANGE_EPS
    ) {
      return true;
    }
  }
  return false;
}

function strokesGeometryMatch(a: StrokeData, b: StrokeData): boolean {
  if (a.brushId !== b.brushId || a.groupId !== b.groupId || a.points.length !== b.points.length) {
    return false;
  }
  for (let i = 0; i < a.points.length; i++) {
    if (distSqVec3(a.points[i].position, b.points[i].position) > MIRROR_MATCH_EPS_SQ) {
      return false;
    }
  }
  return true;
}

function materialEquals(a: StrokeMaterialConfig, b: StrokeMaterialConfig): boolean {
  return (
    a.color === b.color &&
    a.opacity === b.opacity &&
    a.mode === b.mode &&
    a.pattern === b.pattern &&
    a.patternIntensity === b.patternIntensity &&
    a.patternAngle === b.patternAngle &&
    a.patternContrast === b.patternContrast &&
    a.patternScale === b.patternScale
  );
}

export class ToolController {
  private readonly host: ToolControllerHost;
  private tool: ToolId = 'draw';
  private shapeKind: ShapeKind = 'line';
  private mirror: MirrorPlaneConfig = {
    enabled: false,
    axis: 'x',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
  };
  private selection: string[] = [];
  private clipboard: StrokeData[] = [];
  private transformSession: TransformSession | null = null;
  private eraseSession: EraseSession | null = null;
  private nextIdSeq = 1;

  constructor(host: ToolControllerHost) {
    this.host = host;
  }

  getTool(): ToolId {
    return this.tool;
  }

  setTool(tool: ToolId): void {
    this.commitEraseSession();
    this.transformSession = null;
    this.tool = tool;
  }

  getShapeKind(): ShapeKind {
    return this.shapeKind;
  }

  setShapeKind(kind: ShapeKind): void {
    this.shapeKind = kind;
  }

  getMirror(): MirrorPlaneConfig {
    return cloneMirror(this.mirror);
  }

  setMirror(mirror: MirrorPlaneConfig): void {
    this.mirror = cloneMirror(mirror);
  }

  getSelection(): string[] {
    return [...this.selection];
  }

  setSelection(ids: string[]): void {
    this.transformSession = null;
    const strokes = this.host.getStrokes();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        seen.add(id);
        unique.push(id);
      }
    }
    this.selection = unique;
  }

  clearSelection(): void {
    this.transformSession = null;
    this.selection = [];
  }

  selectGroup(groupId: string): void {
    this.transformSession = null;
    const next: string[] = [];
    for (const stroke of this.host.getStrokes().values()) {
      if (stroke.groupId === groupId && this.isStrokeAccessible(stroke)) {
        next.push(stroke.id);
      }
    }
    this.selection = next;
  }

  selectStrokeAtWorldPoint(point: Vec3, radius: number, additive = false): string | null {
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      if (!additive) {
        this.selection = [];
      }
      return null;
    }

    const rSq = radius * radius;
    let bestId: string | null = null;
    let bestDistSq = rSq;

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;
      const dSq = strokeDistanceSq(stroke, point);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestId = stroke.id;
      }
    }

    if (bestId === null) {
      if (!additive) {
        this.selection = [];
      }
      return null;
    }

    if (additive) {
      if (this.selection.includes(bestId)) {
        this.selection = this.selection.filter((id) => id !== bestId);
      } else {
        this.selection = [...this.selection, bestId];
      }
    } else {
      this.selection = [bestId];
    }
    return bestId;
  }

  selectStrokesInList(ids: string[], additive = false): void {
    this.transformSession = null;
    const strokes = this.host.getStrokes();
    const base = additive ? this.selection.filter((id) => {
      const s = strokes.get(id);
      return s !== undefined && this.isStrokeAccessible(s);
    }) : [];
    const seen = new Set(base);
    for (const id of ids) {
      if (seen.has(id)) continue;
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        seen.add(id);
        base.push(id);
      }
    }
    this.selection = base;
  }

  commitDrawnStroke(stroke: StrokeData): StrokeData[] {
    const reserved = new Set<string>();
    const original = cloneStroke(stroke);
    reserved.add(original.id);
    const created: StrokeData[] = [original];

    if (this.mirror.enabled) {
      const mirrorId = this.allocateId(`${original.id}-mirror`, reserved);
      created.push(createMirroredStroke(original, this.mirror, mirrorId));
    }

    const snapshots = created.map(cloneStroke);
    this.host.history.execute({
      label: snapshots.length > 1 ? 'Draw Stroke (Mirrored)' : 'Draw Stroke',
      execute: () => {
        for (const s of snapshots) {
          this.host.addStroke(cloneStroke(s));
        }
      },
      undo: () => {
        for (let i = snapshots.length - 1; i >= 0; i--) {
          this.host.removeStroke(snapshots[i].id);
        }
      },
    });

    return snapshots.map(cloneStroke);
  }

  beginEraseSession(): void {
    if (this.eraseSession) {
      this.commitEraseSession();
    }
    this.transformSession = null;
    this.eraseSession = {
      prevSelection: [...this.selection],
      before: new Map(),
      createdIds: new Set(),
      changed: false,
      hadErase: false,
      hadVacuum: false,
      hadMirror: this.mirror.enabled,
    };
  }

  commitEraseSession(label?: string): boolean {
    const session = this.eraseSession;
    this.eraseSession = null;
    if (!session || !session.changed) {
      return false;
    }

    const beforeSnapshots = Array.from(session.before.values(), cloneStroke);
    const liveStrokes = this.host.getStrokes();
    const afterSnapshots: StrokeData[] = [];
    const seenAfter = new Set<string>();
    for (const id of session.before.keys()) {
      const live = liveStrokes.get(id);
      if (live) {
        seenAfter.add(id);
        afterSnapshots.push(cloneStroke(live));
      }
    }
    for (const id of session.createdIds) {
      if (seenAfter.has(id)) continue;
      const live = liveStrokes.get(id);
      if (live) {
        seenAfter.add(id);
        afterSnapshots.push(cloneStroke(live));
      }
    }

    const prevSelection = [...session.prevSelection];
    const nextSelection = [...this.selection];
    const baseLabel =
      session.hadErase && session.hadVacuum
        ? 'Erase & Vacuum'
        : session.hadVacuum
          ? 'Vacuum'
          : 'Erase';
    const resolvedLabel = label ?? (session.hadMirror ? `${baseLabel} (Mirrored)` : baseLabel);

    this.host.history.pushExecuted({
      label: resolvedLabel,
      execute: () => {
        for (const s of beforeSnapshots) {
          this.host.removeStroke(s.id);
        }
        for (const s of afterSnapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (const s of afterSnapshots) {
          this.host.removeStroke(s.id);
        }
        for (const s of beforeSnapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  applyEraseAt(worldPos: Vec3, radius: number): boolean {
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      return false;
    }

    const eraserPoints = this.getMirroredQueryPoints(worldPos);
    const reserved = new Set<string>();
    const changes: Array<{ before: StrokeData; after: StrokeData[] }> = [];

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;

      let current: StrokeData[] = [stroke];
      let changed = false;

      // Apply all active eraser points sequentially to the stroke's surviving segments
      // so a stroke straddling the mirror plane is never double-split from its original.
      for (const ep of eraserPoints) {
        const next: StrokeData[] = [];
        for (const seg of current) {
          const result = splitStrokeByEraser(seg, ep, radius, () =>
            this.allocateId(`${stroke.id}-seg`, reserved),
          );
          if (result === null) {
            next.push(seg);
          } else {
            changed = true;
            next.push(...result);
          }
        }
        current = next;
      }

      if (changed) {
        changes.push({
          before: cloneStroke(stroke),
          after: current.map(cloneStroke),
        });
      }
    }

    if (changes.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const survivingIds = new Set<string>();
    const removedIds = new Set<string>();
    for (const change of changes) {
      removedIds.add(change.before.id);
      for (const seg of change.after) {
        survivingIds.add(seg.id);
      }
    }
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id) || survivingIds.has(id));

    if (this.eraseSession) {
      const session = this.eraseSession;
      session.changed = true;
      session.hadErase = true;
      session.hadMirror = session.hadMirror || this.mirror.enabled;
      for (const change of changes) {
        const beforeId = change.before.id;
        if (!session.before.has(beforeId) && !session.createdIds.has(beforeId)) {
          session.before.set(beforeId, cloneStroke(change.before));
        }
        this.host.removeStroke(beforeId);
        session.createdIds.delete(beforeId);
        for (const seg of change.after) {
          this.host.addStroke(cloneStroke(seg));
          if (!session.before.has(seg.id)) {
            session.createdIds.add(seg.id);
          }
        }
      }
      this.selection = [...nextSelection];
      return true;
    }

    this.host.history.execute({
      label: this.mirror.enabled ? 'Erase (Mirrored)' : 'Erase',
      execute: () => {
        for (const change of changes) {
          this.host.removeStroke(change.before.id);
          for (const seg of change.after) {
            this.host.addStroke(cloneStroke(seg));
          }
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (let i = changes.length - 1; i >= 0; i--) {
          const change = changes[i];
          for (const seg of change.after) {
            this.host.removeStroke(seg.id);
          }
          this.host.addStroke(cloneStroke(change.before));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  applyVacuumAt(worldPos: Vec3, radius: number): boolean {
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      return false;
    }

    const cursorPoints = this.getMirroredQueryPoints(worldPos);
    const removed: StrokeData[] = [];

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;
      if (cursorPoints.some((cp) => doesVacuumHitStroke(stroke, cp, radius))) {
        removed.push(cloneStroke(stroke));
      }
    }

    if (removed.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const removedIds = new Set(removed.map((s) => s.id));
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id));

    if (this.eraseSession) {
      const session = this.eraseSession;
      session.changed = true;
      session.hadVacuum = true;
      session.hadMirror = session.hadMirror || this.mirror.enabled;
      for (const s of removed) {
        if (!session.before.has(s.id) && !session.createdIds.has(s.id)) {
          session.before.set(s.id, cloneStroke(s));
        }
        session.createdIds.delete(s.id);
        this.host.removeStroke(s.id);
      }
      this.selection = [...nextSelection];
      return true;
    }

    this.host.history.execute({
      label: this.mirror.enabled ? 'Vacuum (Mirrored)' : 'Vacuum',
      execute: () => {
        for (const s of removed) {
          this.host.removeStroke(s.id);
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (const s of removed) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  copySelected(): number {
    const strokes = this.getAccessibleSelectedStrokes();
    this.clipboard = strokes.map(cloneStroke);
    return this.clipboard.length;
  }

  getClipboardCount(): number {
    return this.clipboard.length;
  }

  clearClipboard(): void {
    this.clipboard = [];
  }

  pasteClipboard(offset: Vec3 = DEFAULT_OFFSET): StrokeData[] {
    if (this.clipboard.length === 0) {
      return [];
    }
    return this.spawnOffsetCopies(this.clipboard, offset, 'Paste Strokes');
  }

  duplicateSelected(offset: Vec3 = DEFAULT_OFFSET): StrokeData[] {
    const selected = this.getAccessibleSelectedStrokes();
    if (selected.length === 0) {
      return [];
    }
    return this.spawnOffsetCopies(selected, offset, 'Duplicate Strokes');
  }

  deleteSelected(): boolean {
    this.transformSession = null;
    const removed = this.getAccessibleSelectedStrokes().map(cloneStroke);
    if (removed.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const removedIds = new Set(removed.map((s) => s.id));
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id));

    this.host.history.execute({
      label: 'Delete Selected',
      execute: () => {
        for (const s of removed) {
          this.host.removeStroke(s.id);
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (const s of removed) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  moveSelectedToGroup(groupId: string): boolean {
    if (!this.host.stage.getGroup(groupId)) {
      return false;
    }
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const stroke of this.getAccessibleSelectedStrokes()) {
      if (stroke.groupId === groupId) continue;
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);
      after.groupId = groupId;
      changes.push({ before, after });
    }
    if (changes.length === 0) {
      return false;
    }

    this.host.history.execute({
      label: 'Move Strokes to Group',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });

    return true;
  }

  restyleSelected(patch: RestylePatch): boolean {
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];

    for (const stroke of this.getAccessibleSelectedStrokes()) {
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);

      if (patch.brushId !== undefined) {
        after.brushId = patch.brushId;
      }
      if (patch.size !== undefined && Number.isFinite(patch.size) && patch.size > 0) {
        after.size = patch.size;
      }
      if (patch.materialPatch) {
        const mp = patch.materialPatch;
        if (mp.color !== undefined) after.material.color = mp.color;
        if (mp.opacity !== undefined && Number.isFinite(mp.opacity)) {
          after.material.opacity = mp.opacity;
        }
        if (mp.mode !== undefined) after.material.mode = mp.mode;
        if (mp.pattern !== undefined) after.material.pattern = mp.pattern;
        if (mp.patternIntensity !== undefined && Number.isFinite(mp.patternIntensity)) {
          after.material.patternIntensity = mp.patternIntensity;
        }
        if (mp.patternAngle !== undefined && Number.isFinite(mp.patternAngle)) {
          after.material.patternAngle = mp.patternAngle;
        }
        if (mp.patternContrast !== undefined && Number.isFinite(mp.patternContrast)) {
          after.material.patternContrast = mp.patternContrast;
        }
        if (mp.patternScale !== undefined && Number.isFinite(mp.patternScale)) {
          after.material.patternScale = mp.patternScale;
        }
      }

      if (
        after.brushId !== before.brushId ||
        after.size !== before.size ||
        !materialEquals(after.material, before.material)
      ) {
        changes.push({ before, after });
      }
    }

    if (changes.length === 0) {
      return false;
    }

    this.host.history.execute({
      label: 'Restyle Selected',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });

    return true;
  }

  beginTransformSession(): void {
    const selected = this.getAccessibleSelectedStrokes();
    const mirrorSnapshot = cloneMirror(this.mirror);
    const mirrorBasis = mirrorSnapshot.enabled ? getMirrorPlaneBasis(mirrorSnapshot) : null;
    const entries: TransformEntry[] = selected.map((s) => ({
      before: cloneStroke(s),
      isMirrored: false,
    }));

    if (mirrorSnapshot.enabled && selected.length > 0) {
      const takenIds = new Set(selected.map((s) => s.id));
      const allStrokes = Array.from(this.host.getStrokes().values());
      for (const source of selected) {
        const probe = createMirroredStroke(source, mirrorSnapshot, '__mirror-probe__');
        for (const candidate of allStrokes) {
          if (takenIds.has(candidate.id)) continue;
          if (!this.isStrokeAccessible(candidate)) continue;
          if (strokesGeometryMatch(probe, candidate)) {
            takenIds.add(candidate.id);
            entries.push({
              before: cloneStroke(candidate),
              isMirrored: true,
            });
            break;
          }
        }
      }
    }

    this.transformSession = {
      entries,
      defaultPivot: computeCentroid(selected),
      mirrorBasis,
    };
  }

  previewTransformSelected(mode: TransformMode, delta: Vec3, pivot?: Vec3): void {
    if (!this.transformSession) {
      this.beginTransformSession();
    }
    const session = this.transformSession;
    if (!session || session.entries.length === 0) {
      return;
    }

    const strokes = this.host.getStrokes();
    const effectivePivot = pivot ? cloneVec3(pivot) : session.defaultPivot;
    for (const entry of session.entries) {
      if (!strokes.has(entry.before.id)) {
        continue;
      }
      const next = transformStrokeFromBaseline(
        entry.before,
        mode,
        delta,
        effectivePivot,
        entry.isMirrored,
        session.mirrorBasis,
      );
      this.host.replaceStroke(next);
    }
  }

  cancelTransformSession(): void {
    const session = this.transformSession;
    this.transformSession = null;
    if (!session || session.entries.length === 0) {
      return;
    }

    const strokes = this.host.getStrokes();
    for (const entry of session.entries) {
      if (strokes.has(entry.before.id)) {
        this.host.replaceStroke(cloneStroke(entry.before));
      }
    }
  }

  commitTransformSession(label = 'Transform Selected'): boolean {
    const session = this.transformSession;
    this.transformSession = null;
    if (!session || session.entries.length === 0) {
      return false;
    }

    const strokes = this.host.getStrokes();
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const entry of session.entries) {
      const current = strokes.get(entry.before.id);
      if (!current) continue;
      if (hasGeometryChanged(entry.before, current)) {
        changes.push({
          before: cloneStroke(entry.before),
          after: cloneStroke(current),
        });
      }
    }

    if (changes.length === 0) {
      return false;
    }

    this.host.history.pushExecuted({
      label,
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });

    return true;
  }

  applyTransformSelected(mode: TransformMode, delta: Vec3, pivot?: Vec3): boolean {
    this.beginTransformSession();
    if (!this.transformSession || this.transformSession.entries.length === 0) {
      this.transformSession = null;
      return false;
    }
    this.previewTransformSelected(mode, delta, pivot);
    return this.commitTransformSession(`Transform (${mode})`);
  }

  private spawnOffsetCopies(sources: StrokeData[], offset: Vec3, label: string): StrokeData[] {
    const reserved = new Set<string>();
    const activeGroupId = this.host.stage.getActiveGroupId();
    const created: StrokeData[] = sources.map((source) => {
      const newId = this.allocateId('stroke', reserved);
      const targetGroupId = this.host.stage.isGroupEditable(source.groupId)
        ? source.groupId
        : activeGroupId;
      return translateStroke(source, offset, newId, targetGroupId);
    });

    const prevSelection = [...this.selection];
    const nextSelection = created.map((s) => s.id);
    const snapshots = created.map(cloneStroke);

    this.host.history.execute({
      label,
      execute: () => {
        for (const s of snapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (let i = snapshots.length - 1; i >= 0; i--) {
          this.host.removeStroke(snapshots[i].id);
        }
        this.selection = [...prevSelection];
      },
    });

    return snapshots.map(cloneStroke);
  }

  private isStrokeAccessible(stroke: StrokeData): boolean {
    return (
      this.host.stage.isGroupEditable(stroke.groupId) &&
      this.host.guides.isStrokeAccessibleUnderIsolation(stroke)
    );
  }

  private getAccessibleSelectedStrokes(): StrokeData[] {
    const strokes = this.host.getStrokes();
    const result: StrokeData[] = [];
    for (const id of this.selection) {
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        result.push(stroke);
      }
    }
    return result;
  }

  private getMirroredQueryPoints(worldPos: Vec3): Vec3[] {
    const primary = cloneVec3(worldPos);
    if (!this.mirror.enabled) {
      return [primary];
    }
    const reflected = reflectPointAcrossPlane(primary, this.mirror);
    if (distSqVec3(primary, reflected) <= MIRROR_DEDUPE_EPS_SQ) {
      return [primary];
    }
    return [primary, reflected];
  }

  private allocateId(prefix: string, reserved: Set<string>): string {
    const existing = this.host.getStrokes();
    let candidate = `${prefix}-${this.nextIdSeq++}`;
    while (existing.has(candidate) || reserved.has(candidate)) {
      candidate = `${prefix}-${this.nextIdSeq++}`;
    }
    reserved.add(candidate);
    return candidate;
  }
}
