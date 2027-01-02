import {
  createDefaultMaterial,
  type FillPolygonData,
  type MaterialMode,
  type StrokeData,
  type Vec3,
} from '../core/types';
import { buildStrokePointsWithTaper } from './geometryHelpers';

export interface Procedural3DContext {
  groupId: string;
  brushId: string;
  opacity: number;
  makeId: (prefix: string) => string;
}

export interface Procedural3DOutput {
  fills: FillPolygonData[];
  strokes: StrokeData[];
  createdIds: string[];
  summary: string;
}

export interface ExtrudeShapeArgs {
  kind?: 'rectangle' | 'circle' | 'polygon' | 'star' | 'custom';
  position?: Vec3;
  normal?: Vec3;
  height: number;
  width?: number;
  depth?: number;
  radius?: number;
  topScale?: number;
  sides?: number;
  points2d?: Array<[number, number]>;
  color?: string;
  sideColor?: string;
  strokeColor?: string;
  outlineEdges?: boolean;
  strokeSize?: number;
  rotationY?: number;
  mode?: MaterialMode;
}

export interface AddHouseArgs {
  position?: Vec3;
  width?: number;
  depth?: number;
  wallHeight?: number;
  roofHeight?: number;
  roofStyle?: 'gable' | 'hip' | 'flat' | 'pagoda';
  wallColor?: string;
  roofColor?: string;
  trimColor?: string;
  windowColor?: string;
  doorColor?: string;
  rotationY?: number;
  includeChimney?: boolean;
  includePorch?: boolean;
}

export interface AddMountainRangeArgs {
  position?: Vec3;
  width?: number;
  depth?: number;
  maxHeight?: number;
  peakCount?: number;
  style?: 'alpine' | 'rolling' | 'volcanic' | 'canyon';
  baseColor?: string;
  shadowColor?: string;
  snowColor?: string;
  snowLine?: number;
  includeGround?: boolean;
  groundColor?: string;
  seed?: number;
}

export interface AddTreeArgs {
  position?: Vec3;
  height?: number;
  radius?: number;
  style?: 'pine' | 'oak' | 'cherry' | 'palm';
  trunkColor?: string;
  foliageColor?: string;
}

const EPS = 1e-7;
const SUN_DIR: Vec3 = normalize([0.52, 0.78, 0.35], [0, 1, 0]);

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < EPS) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function buildBasis(normal: Vec3, rotationRad = 0): { u: Vec3; v: Vec3; n: Vec3 } {
  const n = normalize(normal, [0, 1, 0]);
  const seed: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const rawU = normalize(cross(seed, n), Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  const rawV = normalize(cross(n, rawU), [0, 0, 1]);
  if (Math.abs(rotationRad) < EPS) {
    return { u: rawU, v: rawV, n };
  }
  const c = Math.cos(rotationRad);
  const s = Math.sin(rotationRad);
  const u: Vec3 = add(scale(rawU, c), scale(rawV, s));
  const v: Vec3 = add(scale(rawU, -s), scale(rawV, c));
  return { u, v, n };
}

function rotateYPoint(local: Vec3, origin: Vec3, angleRad: number): Vec3 {
  if (Math.abs(angleRad) < EPS) {
    return add(origin, local);
  }
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [
    origin[0] + local[0] * c + local[2] * s,
    origin[1] + local[1],
    origin[2] - local[0] * s + local[2] * c,
  ];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : 'cbd5e1';
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toHexRgb(r: number, g: number, b: number): string {
  const fmt = (c: number) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0');
  return `#${fmt(r)}${fmt(g)}${fmt(b)}`;
}

function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return toHexRgb(r * factor, g * factor, b * factor);
}

function mixHex(hexA: string, hexB: string, t: number): string {
  const k = clamp(t, 0, 1);
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  return toHexRgb(
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  );
}

function computeDirectionalFactor(normal: Vec3): number {
  const ndotl = dot(normalize(normal, [0, 1, 0]), SUN_DIR);
  return clamp(0.74 + Math.max(0, ndotl) * 0.28 + Math.min(0, ndotl) * 0.14, 0.58, 1.05);
}

function seededRand(seed: number): () => number {
  let state = (Math.floor(seed) || 42) >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

class SceneBuilder {
  readonly fills: FillPolygonData[] = [];
  readonly strokes: StrokeData[] = [];
  readonly createdIds: string[] = [];
  private readonly ctx: Procedural3DContext;

  constructor(ctx: Procedural3DContext) {
    this.ctx = ctx;
  }

  addFace(
    vertices: Vec3[],
    color: string,
    opts?: {
      mode?: MaterialMode;
      opacity?: number;
      directionalShade?: boolean;
      expectedOutward?: Vec3;
      offsetAlongNormal?: number;
    },
  ): void {
    if (vertices.length < 3) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const v of vertices) {
      cx += v[0];
      cy += v[1];
      cz += v[2];
    }
    const origin: Vec3 = [cx / vertices.length, cy / vertices.length, cz / vertices.length];

    // Newell's method for robust polygon normal
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i];
      const b = vertices[(i + 1) % vertices.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const nLen = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(nLen) || nLen < 1e-6) return;
    let normal: Vec3 = [nx / nLen, ny / nLen, nz / nLen];
    let orderedVerts = vertices;
    if (opts?.expectedOutward && dot(normal, opts.expectedOutward) < 0) {
      normal = [-normal[0], -normal[1], -normal[2]];
      orderedVerts = [...vertices].reverse();
    }

    const shiftedOrigin =
      opts?.offsetAlongNormal && Math.abs(opts.offsetAlongNormal) > 0
        ? add(origin, scale(normal, opts.offsetAlongNormal))
        : origin;

    const edge0 = sub(orderedVerts[1], orderedVerts[0]);
    const tangent = normalize(
      sub(edge0, scale(normal, dot(edge0, normal))),
      Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0],
    );
    const bitangent = normalize(cross(normal, tangent), [0, 0, 1]);

    const contour: Array<[number, number]> = orderedVerts.map((v) => {
      const rel = sub(v, origin);
      return [dot(rel, tangent), dot(rel, bitangent)];
    });

    const finalColor =
      opts?.directionalShade === false
        ? color
        : shadeHex(color, computeDirectionalFactor(normal));

    const id = this.ctx.makeId('fill');
    this.fills.push({
      id,
      groupId: this.ctx.groupId,
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: shiftedOrigin,
      planeNormal: normal,
      planeTangent: tangent,
      contour,
      material: {
        ...createDefaultMaterial(),
        color: finalColor,
        opacity: opts?.opacity ?? this.ctx.opacity,
        mode: opts?.mode ?? 'shaded',
      },
    });
    this.createdIds.push(id);
  }

  addLine(
    points: Vec3[],
    color: string,
    size = 0.025,
    opts?: { normal?: Vec3; mode?: MaterialMode; opacity?: number },
  ): void {
    if (points.length < 2) return;
    const id = this.ctx.makeId('stroke');
    this.strokes.push({
      id,
      groupId: this.ctx.groupId,
      guideId: null,
      brushId: this.ctx.brushId,
      dimensionMode: '3d',
      size: clamp(size, 0.005, 0.5),
      material: {
        ...createDefaultMaterial(),
        color,
        opacity: opts?.opacity ?? this.ctx.opacity,
        mode: opts?.mode ?? 'shaded',
      },
      points: buildStrokePointsWithTaper(points, {
        normal: opts?.normal ?? [0, 1, 0],
        basePressure: 0.9,
        taperStart: 0,
        taperEnd: 0,
      }),
    });
    this.createdIds.push(id);
  }

  addBox(
    centerBase: Vec3,
    w: number,
    h: number,
    d: number,
    opts: {
      color: string;
      sideColor?: string;
      strokeColor?: string;
      outlineEdges?: boolean;
      strokeSize?: number;
      rotationY?: number;
      mode?: MaterialMode;
      topScale?: number;
    },
  ): void {
    const halfW = w * 0.5;
    const halfD = d * 0.5;
    const ts = clamp(opts.topScale ?? 1, 0, 3);
    const rot = opts.rotationY ?? 0;
    const toWorld = (lx: number, ly: number, lz: number): Vec3 =>
      rotateYPoint([lx, ly, lz], centerBase, rot);

    const b: Vec3[] = [
      toWorld(-halfW, 0, halfD),
      toWorld(halfW, 0, halfD),
      toWorld(halfW, 0, -halfD),
      toWorld(-halfW, 0, -halfD),
    ];
    const t: Vec3[] = [
      toWorld(-halfW * ts, h, halfD * ts),
      toWorld(halfW * ts, h, halfD * ts),
      toWorld(halfW * ts, h, -halfD * ts),
      toWorld(-halfW * ts, h, -halfD * ts),
    ];

    const sideCol = opts.sideColor ?? opts.color;
    const mode = opts.mode ?? 'shaded';

    // Bottom face
    this.addFace([b[0], b[3], b[2], b[1]], sideCol, { mode, expectedOutward: [0, -1, 0] });
    // Top face
    if (ts > 0.01) {
      this.addFace([t[0], t[1], t[2], t[3]], opts.color, { mode, expectedOutward: [0, 1, 0] });
    }
    // 4 Side faces
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      const midBottom = scale(add(b[i], b[next]), 0.5);
      const outward = sub(midBottom, centerBase);
      if (ts > 0.01) {
        this.addFace([b[i], b[next], t[next], t[i]], sideCol, { mode, expectedOutward: outward });
      } else {
        this.addFace([b[i], b[next], t[0]], sideCol, { mode, expectedOutward: outward });
      }
    }

    if (opts.outlineEdges !== false && opts.strokeColor) {
      const sz = opts.strokeSize ?? 0.022;
      this.addLine([b[0], b[1], b[2], b[3], b[0]], opts.strokeColor, sz);
      if (ts > 0.01) {
        this.addLine([t[0], t[1], t[2], t[3], t[0]], opts.strokeColor, sz);
        for (let i = 0; i < 4; i++) {
          this.addLine([b[i], t[i]], opts.strokeColor, sz);
        }
      } else {
        for (let i = 0; i < 4; i++) {
          this.addLine([b[i], t[0]], opts.strokeColor, sz);
        }
      }
    }
  }
}

function generateBaseContour2D(args: ExtrudeShapeArgs): Array<[number, number]> {
  const kind = args.kind ?? 'rectangle';
  if (kind === 'custom' && Array.isArray(args.points2d) && args.points2d.length >= 3) {
    return args.points2d.slice(0, 32).map(([u, v]) => [u, v]);
  }
  if (kind === 'rectangle') {
    const hw = clamp(args.width ?? 1.2, 0.02, 40) * 0.5;
    const hd = clamp(args.depth ?? args.width ?? 1.2, 0.02, 40) * 0.5;
    return [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
  }
  const r = clamp(args.radius ?? 0.6, 0.02, 30);
  if (kind === 'star') {
    const pts = clamp(Math.round(args.sides ?? 5), 3, 16);
    const inner = r * 0.45;
    const out: Array<[number, number]> = [];
    for (let i = 0; i < pts * 2; i++) {
      const a = (i / (pts * 2)) * Math.PI * 2;
      const rad = i % 2 === 0 ? r : inner;
      out.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    return out;
  }
  const sides =
    kind === 'circle'
      ? clamp(Math.round(args.sides ?? 12), 6, 24)
      : clamp(Math.round(args.sides ?? 6), 3, 24);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

export function buildExtrudedShape3D(
  args: ExtrudeShapeArgs,
  ctx: Procedural3DContext,
): Procedural3DOutput {
  const builder = new SceneBuilder(ctx);
  const origin: Vec3 = args.position ?? [0, 0, 0];
  const height = clamp(args.height, 0.02, 30);
  const topScale = clamp(args.topScale ?? 1, 0, 3);
  const color = args.color ?? '#cbd5e1';
  const sideColor = args.sideColor ?? color;
  const strokeColor = args.strokeColor ?? shadeHex(color, 0.42);
  const strokeSize = clamp(args.strokeSize ?? 0.022, 0.005, 0.4);
  const mode: MaterialMode = args.mode ?? 'shaded';
  const outlineEdges = args.outlineEdges !== false;

  const contour2d = generateBaseContour2D(args);
  const { u, v, n } = buildBasis(args.normal ?? [0, 1, 0], args.rotationY ?? 0);
  const topCenter = add(origin, scale(n, height));

  const bottomRing: Vec3[] = contour2d.map(([cu, cv]) =>
    add(add(origin, scale(u, cu)), scale(v, cv)),
  );
  const topRing: Vec3[] = contour2d.map(([cu, cv]) =>
    add(add(topCenter, scale(u, cu * topScale)), scale(v, cv * topScale)),
  );

  // Bottom cap
  builder.addFace(bottomRing, sideColor, {
    mode,
    expectedOutward: scale(n, -1),
  });

  // Top cap
  if (topScale > 0.01) {
    builder.addFace(topRing, color, {
      mode,
      expectedOutward: n,
    });
  }

  // Side walls
  const count = contour2d.length;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const mid = scale(add(bottomRing[i], bottomRing[next]), 0.5);
    const outward = sub(mid, origin);
    if (topScale > 0.01) {
      builder.addFace(
        [bottomRing[i], bottomRing[next], topRing[next], topRing[i]],
        sideColor,
        { mode, expectedOutward: outward },
      );
    } else {
      builder.addFace([bottomRing[i], bottomRing[next], topCenter], sideColor, {
        mode,
        expectedOutward: outward,
      });
    }
  }

  // Clean structural edge lines (keep curved cylinders clean by stroking only rims + 4 cardinal ribs)
  if (outlineEdges) {
    builder.addLine([...bottomRing, bottomRing[0]], strokeColor, strokeSize, { normal: n, mode });
    if (topScale > 0.01) {
      builder.addLine([...topRing, topRing[0]], strokeColor, strokeSize, { normal: n, mode });
    }
    const stride = count <= 8 ? 1 : Math.max(1, Math.floor(count / 4));
    for (let i = 0; i < count; i += stride) {
      builder.addLine([bottomRing[i], topScale > 0.01 ? topRing[i] : topCenter], strokeColor, strokeSize, {
        normal: n,
        mode,
      });
    }
  }

  return {
    fills: builder.fills,
    strokes: builder.strokes,
    createdIds: builder.createdIds,
    summary: `Built 3D extruded ${args.kind ?? 'rectangle'} (${height.toFixed(2)}u tall, ${builder.fills.length} faces).`,
  };
}

export function buildHouse3D(
  args: AddHouseArgs,
  ctx: Procedural3DContext,
): Procedural3DOutput {
  const builder = new SceneBuilder(ctx);
  const origin: Vec3 = args.position ?? [0, 0, 0];
  const w = clamp(args.width ?? 3.6, 1, 20);
  const d = clamp(args.depth ?? 3.0, 1, 20);
  const wh = clamp(args.wallHeight ?? 2.2, 1, 12);
  const rh = clamp(args.roofHeight ?? 1.35, 0.3, 8);
  const style = args.roofStyle ?? 'gable';
  const wallColor = args.wallColor ?? '#f2e8d9';
  const roofColor = args.roofColor ?? '#a64632';
  const trimColor = args.trimColor ?? '#3b2f2f';
  const windowColor = args.windowColor ?? '#7dd3fc';
  const doorColor = args.doorColor ?? '#7c4a2d';
  const rot = args.rotationY ?? 0;
  const includeChimney = args.includeChimney !== false;
  const includePorch = args.includePorch !== false;

  const toW = (lx: number, ly: number, lz: number): Vec3 => rotateYPoint([lx, ly, lz], origin, rot);
  const hw = w * 0.5;
  const hd = d * 0.5;
  const baseH = 0.16;

  // 1. Stone foundation plinth
  builder.addBox(origin, w + 0.34, baseH, d + (includePorch ? 0.95 : 0.34), {
    color: '#94a3b8',
    sideColor: '#64748b',
    strokeColor: trimColor,
    strokeSize: 0.024,
    rotationY: rot,
  });

  // 2. Main 3D house body (4 shaded walls)
  const wallBase = toW(0, baseH, 0);
  builder.addBox(wallBase, w, wh, d, {
    color: wallColor,
    sideColor: wallColor,
    strokeColor: trimColor,
    strokeSize: 0.026,
    rotationY: rot,
  });

  // 3. True 3D Roof
  const eaveY = baseH + wh;
  const overhang = 0.28;
  const rw = hw + overhang;
  const rd = hd + overhang;
  const ridgeY = eaveY + rh;

  if (style === 'flat') {
    builder.addBox(toW(0, eaveY, 0), w + overhang * 2, 0.22, d + overhang * 2, {
      color: roofColor,
      sideColor: shadeHex(roofColor, 0.82),
      strokeColor: trimColor,
      strokeSize: 0.026,
      rotationY: rot,
    });
  } else if (style === 'hip') {
    const ridgeHalfX = Math.max(0.2, hw * 0.45);
    const fl = toW(-rw, eaveY, rd);
    const fr = toW(rw, eaveY, rd);
    const br = toW(rw, eaveY, -rd);
    const bl = toW(-rw, eaveY, -rd);
    const rl = toW(-ridgeHalfX, ridgeY, 0);
    const rr = toW(ridgeHalfX, ridgeY, 0);

    builder.addFace([fl, fr, rr, rl], roofColor, { expectedOutward: toW(0, 1, 1) });
    builder.addFace([br, bl, rl, rr], roofColor, { expectedOutward: toW(0, 1, -1) });
    builder.addFace([bl, fl, rl], roofColor, { expectedOutward: toW(-1, 1, 0) });
    builder.addFace([fr, br, rr], roofColor, { expectedOutward: toW(1, 1, 0) });
    builder.addLine([fl, fr, br, bl, fl], trimColor, 0.03);
    builder.addLine([rl, rr], trimColor, 0.032);
    builder.addLine([fl, rl], trimColor, 0.024);
    builder.addLine([fr, rr], trimColor, 0.024);
    builder.addLine([bl, rl], trimColor, 0.024);
    builder.addLine([br, rr], trimColor, 0.024);
  } else if (style === 'pagoda') {
    // Lower flared tier + upper tier
    builder.addBox(toW(0, eaveY, 0), w + 0.75, rh * 0.48, d + 0.75, {
      color: roofColor,
      sideColor: roofColor,
      strokeColor: trimColor,
      strokeSize: 0.026,
      rotationY: rot,
      topScale: 0.62,
    });
    builder.addBox(toW(0, eaveY + rh * 0.46, 0), w * 0.68, rh * 0.56, d * 0.68, {
      color: roofColor,
      sideColor: shadeHex(roofColor, 0.9),
      strokeColor: trimColor,
      strokeSize: 0.026,
      rotationY: rot,
      topScale: 0.08,
    });
  } else {
    // Classic gable roof: 2 sloped roof panels + 2 triangular gable walls
    const fl = toW(-rw, eaveY - 0.06, rd);
    const fr = toW(rw, eaveY - 0.06, rd);
    const br = toW(rw, eaveY - 0.06, -rd);
    const bl = toW(-rw, eaveY - 0.06, -rd);
    const rl = toW(-rw, ridgeY, 0);
    const rr = toW(rw, ridgeY, 0);

    // Gable wall triangles flush with side walls (x = +/-hw)
    const gLeft0 = toW(-hw, eaveY, hd);
    const gLeft1 = toW(-hw, eaveY, -hd);
    const gLeftPeak = toW(-hw, ridgeY - 0.02, 0);
    const gRight0 = toW(hw, eaveY, -hd);
    const gRight1 = toW(hw, eaveY, hd);
    const gRightPeak = toW(hw, ridgeY - 0.02, 0);

    builder.addFace([gLeft0, gLeft1, gLeftPeak], wallColor, { expectedOutward: sub(toW(-1, 0, 0), origin) });
    builder.addFace([gRight0, gRight1, gRightPeak], wallColor, { expectedOutward: sub(toW(1, 0, 0), origin) });

    // Front and back sloped roof faces
    const frontOut = sub(toW(0, 1, 1), origin);
    const backOut = sub(toW(0, 1, -1), origin);
    builder.addFace([fl, fr, rr, rl], roofColor, { expectedOutward: frontOut });
    builder.addFace([br, bl, rl, rr], roofColor, { expectedOutward: backOut });

    // Crisp roof edge strokes
    builder.addLine([fl, fr, rr, rl, fl], trimColor, 0.03);
    builder.addLine([bl, br, rr, rl, bl], trimColor, 0.03);
  }

  // 4. Front door (+Z face, offset +0.035 to avoid z-fighting)
  const frontNormal = sub(toW(0, 0, 1), origin);
  const doorW = Math.min(0.85, w * 0.25);
  const doorH = Math.min(1.55, wh * 0.72);
  const doorZ = hd + 0.035;
  const d0 = toW(-doorW * 0.5, baseH, doorZ);
  const d1 = toW(doorW * 0.5, baseH, doorZ);
  const d2 = toW(doorW * 0.5, baseH + doorH, doorZ);
  const d3 = toW(-doorW * 0.5, baseH + doorH, doorZ);
  builder.addFace([d0, d1, d2, d3], doorColor, { expectedOutward: frontNormal });
  builder.addLine([d0, d1, d2, d3, d0], trimColor, 0.025);

  // 5. Front & side windows with mullions
  const winW = Math.min(0.68, w * 0.2);
  const winH = Math.min(0.7, wh * 0.34);
  const winY = baseH + wh * 0.45;
  const addFrontWindow = (cx: number) => {
    const wz = hd + 0.035;
    const p0 = toW(cx - winW * 0.5, winY, wz);
    const p1 = toW(cx + winW * 0.5, winY, wz);
    const p2 = toW(cx + winW * 0.5, winY + winH, wz);
    const p3 = toW(cx - winW * 0.5, winY + winH, wz);
    builder.addFace([p0, p1, p2, p3], windowColor, { mode: 'shadeless', directionalShade: false, expectedOutward: frontNormal });
    builder.addLine([p0, p1, p2, p3, p0], trimColor, 0.022);
    builder.addLine([toW(cx, winY, wz + 0.01), toW(cx, winY + winH, wz + 0.01)], trimColor, 0.016);
    builder.addLine(
      [toW(cx - winW * 0.5, winY + winH * 0.5, wz + 0.01), toW(cx + winW * 0.5, winY + winH * 0.5, wz + 0.01)],
      trimColor,
      0.016,
    );
  };
  if (w >= 2.6) {
    addFrontWindow(-w * 0.3);
    addFrontWindow(w * 0.3);
  }

  // Right side glazing (+X face)
  const rightNormal = sub(toW(1, 0, 0), origin);
  const sideX = hw + 0.035;
  const sw0 = toW(sideX, winY, -winW * 0.5);
  const sw1 = toW(sideX, winY, winW * 0.5);
  const sw2 = toW(sideX, winY + winH, winW * 0.5);
  const sw3 = toW(sideX, winY + winH, -winW * 0.5);
  builder.addFace([sw0, sw1, sw2, sw3], windowColor, { mode: 'shadeless', directionalShade: false, expectedOutward: rightNormal });
  builder.addLine([sw0, sw1, sw2, sw3, sw0], trimColor, 0.022);
  builder.addLine([toW(sideX + 0.01, winY, 0), toW(sideX + 0.01, winY + winH, 0)], trimColor, 0.016);

  // 6. Optional 3D Chimney
  if (includeChimney) {
    const chimX = hw * 0.45;
    const chimZ = -hd * 0.32;
    const chimY = eaveY + rh * 0.25;
    const chimH = rh * 0.95 + 0.35;
    builder.addBox(toW(chimX, chimY, chimZ), 0.44, chimH, 0.44, {
      color: '#7c2d12',
      sideColor: '#9a3412',
      strokeColor: trimColor,
      strokeSize: 0.022,
      rotationY: rot,
    });
  }

  // 7. Optional Front Porch Awning & 2 Posts
  if (includePorch) {
    const porchW = Math.min(w * 0.55, doorW + 0.9);
    const porchD = 0.68;
    const porchZ = hd + porchD * 0.5;
    const porchY = baseH + doorH + 0.12;
    builder.addBox(toW(0, porchY, porchZ), porchW, 0.1, porchD, {
      color: roofColor,
      sideColor: shadeHex(roofColor, 0.8),
      strokeColor: trimColor,
      strokeSize: 0.02,
      rotationY: rot,
    });
    for (const sx of [-porchW * 0.42, porchW * 0.42]) {
      builder.addBox(toW(sx, baseH, hd + porchD - 0.08), 0.09, doorH + 0.12, 0.09, {
        color: trimColor,
        sideColor: trimColor,
        outlineEdges: false,
        rotationY: rot,
      });
    }
  }

  return {
    fills: builder.fills,
    strokes: builder.strokes,
    createdIds: builder.createdIds,
    summary: `Built 3D ${style} house (${w.toFixed(1)}x${(wh + rh).toFixed(1)}x${d.toFixed(1)}u, ${builder.fills.length} faces).`,
  };
}

export function buildMountainRange3D(
  args: AddMountainRangeArgs,
  ctx: Procedural3DContext,
): Procedural3DOutput {
  const builder = new SceneBuilder(ctx);
  const origin: Vec3 = args.position ?? [0, 0, -2];
  const width = clamp(args.width ?? 12, 2, 40);
  const depth = clamp(args.depth ?? 6, 1.5, 30);
  const maxHeight = clamp(args.maxHeight ?? 4.8, 0.8, 20);
  const peakCount = clamp(Math.round(args.peakCount ?? 4), 1, 9);
  const style = args.style ?? 'alpine';
  const baseColor = args.baseColor ?? (style === 'canyon' ? '#b45309' : style === 'volcanic' ? '#3f3f46' : '#4b6370');
  const shadowColor = args.shadowColor ?? shadeHex(baseColor, 0.65);
  const snowColor = args.snowColor ?? (style === 'volcanic' ? '#ea580c' : '#f8fafc');
  const snowLine = clamp(args.snowLine ?? (style === 'canyon' ? 1.0 : 0.62), 0.25, 1.0);
  const includeGround = args.includeGround !== false;
  const groundColor = args.groundColor ?? (style === 'canyon' ? '#c28b5b' : '#4d7c4f');
  const rand = seededRand(args.seed ?? 42);

  // Optional valley floor
  if (includeGround) {
    const gw = width * 1.18;
    const gd = depth * 1.35;
    const g0: Vec3 = [origin[0] - gw * 0.5, origin[1], origin[2] + gd * 0.5];
    const g1: Vec3 = [origin[0] + gw * 0.5, origin[1], origin[2] + gd * 0.5];
    const g2: Vec3 = [origin[0] + gw * 0.5, origin[1], origin[2] - gd * 0.5];
    const g3: Vec3 = [origin[0] - gw * 0.5, origin[1], origin[2] - gd * 0.5];
    builder.addFace([g0, g1, g2, g3], groundColor, { expectedOutward: [0, 1, 0] });
  }

  // Generate staggered 3D mountain peaks across X and Z
  const facets = style === 'rolling' ? 7 : 6;
  const ridgeColor = shadeHex(baseColor, 0.45);

  for (let p = 0; p < peakCount; p++) {
    const frac = peakCount === 1 ? 0.5 : p / (peakCount - 1);
    const centerBias = 1 - Math.abs(frac - 0.5) * 1.15;
    const px = origin[0] + (frac - 0.5) * (width * 0.78) + (rand() - 0.5) * (width / (peakCount * 3));
    const pz = origin[2] + ((p % 2 === 0 ? -0.22 : 0.22) + (rand() - 0.5) * 0.25) * depth;
    const peakH = maxHeight * clamp(0.58 + centerBias * 0.42 + (rand() - 0.5) * 0.16, 0.45, 1.05);
    const baseRadiusX = clamp((width / Math.max(2, peakCount * 0.72)) * (0.8 + rand() * 0.35), 1.0, width * 0.55);
    const baseRadiusZ = clamp(depth * (0.38 + rand() * 0.22), 0.9, depth * 0.65);

    const summit: Vec3 = [px + (rand() - 0.5) * 0.3, origin[1] + peakH, pz + (rand() - 0.5) * 0.3];
    const ring: Vec3[] = [];
    for (let i = 0; i < facets; i++) {
      const a = (i / facets) * Math.PI * 2 + (p * 0.45);
      const jitter = 0.82 + rand() * 0.34;
      ring.push([
        px + Math.cos(a) * baseRadiusX * jitter,
        origin[1],
        pz + Math.sin(a) * baseRadiusZ * jitter,
      ]);
    }

    const isFlatTop = style === 'canyon' || style === 'volcanic';
    const topRatio = style === 'canyon' ? 0.38 : style === 'volcanic' ? 0.22 : 0;
    const topRing: Vec3[] = isFlatTop
      ? ring.map((v) => [
          summit[0] + (v[0] - summit[0]) * topRatio,
          summit[1],
          summit[2] + (v[2] - summit[2]) * topRatio,
        ])
      : [];

    for (let i = 0; i < facets; i++) {
      const next = (i + 1) % facets;
      const v0 = ring[i];
      const v1 = ring[next];
      const midBase = scale(add(v0, v1), 0.5);
      const outward = normalize(sub(midBase, [px, origin[1], pz]), [0, 0, 1]);
      const sunDot = dot(outward, SUN_DIR);
      const facetColor = mixHex(shadowColor, baseColor, clamp(sunDot * 0.65 + 0.55, 0, 1));

      if (isFlatTop) {
        builder.addFace([v0, v1, topRing[next], topRing[i]], facetColor, {
          expectedOutward: outward,
        });
        builder.addLine([v0, topRing[i]], ridgeColor, 0.025);
      } else {
        builder.addFace([v0, v1, summit], facetColor, {
          expectedOutward: outward,
        });
        builder.addLine([v0, summit], ridgeColor, 0.025);

        // Snow cap triangle above snowLine (offset outward slightly so zero z-fighting)
        if (snowLine < 0.98) {
          const tCap = 1 - snowLine;
          const s0: Vec3 = [
            summit[0] + (v0[0] - summit[0]) * tCap,
            summit[1] + (v0[1] - summit[1]) * tCap,
            summit[2] + (v0[2] - summit[2]) * tCap,
          ];
          const s1: Vec3 = [
            summit[0] + (v1[0] - summit[0]) * tCap,
            summit[1] + (v1[1] - summit[1]) * tCap,
            summit[2] + (v1[2] - summit[2]) * tCap,
          ];
          const capCol = mixHex(shadeHex(snowColor, 0.82), snowColor, clamp(sunDot * 0.6 + 0.55, 0, 1));
          builder.addFace([s0, s1, summit], capCol, {
            expectedOutward: outward,
            offsetAlongNormal: 0.02,
          });
        }
      }
    }

    if (isFlatTop && topRing.length >= 3) {
      builder.addFace(topRing, style === 'volcanic' ? snowColor : shadeHex(baseColor, 1.08), {
        expectedOutward: [0, 1, 0],
        mode: style === 'volcanic' ? 'glow' : 'shaded',
      });
    }
  }

  return {
    fills: builder.fills,
    strokes: builder.strokes,
    createdIds: builder.createdIds,
    summary: `Built 3D ${style} mountain range (${peakCount} peak(s), max height ${maxHeight.toFixed(1)}u, ${builder.fills.length} faces).`,
  };
}

export function buildTree3D(
  args: AddTreeArgs,
  ctx: Procedural3DContext,
): Procedural3DOutput {
  const origin: Vec3 = args.position ?? [0, 0, 0];
  const height = clamp(args.height ?? 2.6, 0.6, 15);
  const radius = clamp(args.radius ?? height * 0.34, 0.25, 6);
  const style = args.style ?? 'pine';
  const trunkColor = args.trunkColor ?? '#6d4c41';
  const foliageColor =
    args.foliageColor ??
    (style === 'cherry' ? '#f472b6' : style === 'palm' ? '#4d7c0f' : style === 'oak' ? '#388e3c' : '#2e7d32');

  const fills: FillPolygonData[] = [];
  const strokes: StrokeData[] = [];
  const createdIds: string[] = [];

  const append = (part: Procedural3DOutput) => {
    fills.push(...part.fills);
    strokes.push(...part.strokes);
    createdIds.push(...part.createdIds);
  };

  const trunkH = style === 'pine' ? height * 0.34 : style === 'palm' ? height * 0.72 : height * 0.48;
  const trunkR = Math.max(0.06, radius * 0.16);
  append(
    buildExtrudedShape3D(
      {
        kind: 'polygon',
        sides: 6,
        position: origin,
        radius: trunkR,
        height: trunkH,
        topScale: 0.72,
        color: trunkColor,
        strokeColor: shadeHex(trunkColor, 0.5),
        strokeSize: 0.018,
      },
      ctx,
    ),
  );

  if (style === 'pine') {
    const tiers = 3;
    const crownBaseY = origin[1] + trunkH * 0.78;
    const crownSpan = height - trunkH * 0.78;
    for (let i = 0; i < tiers; i++) {
      const f = i / tiers;
      const tierY = crownBaseY + f * crownSpan * 0.62;
      const tierH = crownSpan * (0.48 - f * 0.06);
      const tierR = radius * (1 - f * 0.28);
      append(
        buildExtrudedShape3D(
          {
            kind: 'polygon',
            sides: 6,
            position: [origin[0], tierY, origin[2]],
            radius: tierR,
            height: tierH,
            topScale: 0.04,
            rotationY: i * 0.52,
            color: shadeHex(foliageColor, 0.92 + f * 0.12),
            strokeColor: shadeHex(foliageColor, 0.48),
            strokeSize: 0.018,
          },
          ctx,
        ),
      );
    }
  } else {
    // Oak / Cherry / Palm layered faceted crown
    const crownY = origin[1] + trunkH * 0.85;
    const crownH = Math.max(0.45, height - trunkH * 0.85);
    append(
      buildExtrudedShape3D(
        {
          kind: 'polygon',
          sides: 7,
          position: [origin[0], crownY, origin[2]],
          radius: radius * 0.95,
          height: crownH * 0.55,
          topScale: 1.08,
          color: foliageColor,
          strokeColor: shadeHex(foliageColor, 0.5),
          strokeSize: 0.018,
        },
        ctx,
      ),
    );
    append(
      buildExtrudedShape3D(
        {
          kind: 'polygon',
          sides: 7,
          position: [origin[0], crownY + crownH * 0.52, origin[2]],
          radius: radius * 1.0,
          height: crownH * 0.48,
          topScale: 0.35,
          rotationY: 0.45,
          color: shadeHex(foliageColor, 1.08),
          strokeColor: shadeHex(foliageColor, 0.5),
          strokeSize: 0.018,
        },
        ctx,
      ),
    );
  }

  return {
    fills,
    strokes,
    createdIds,
    summary: `Built 3D ${style} tree (${height.toFixed(1)}u tall, ${fills.length} faces).`,
  };
}
