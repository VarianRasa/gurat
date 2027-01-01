import * as THREE from 'three';
import {traceRows, type PaintLayout} from '../pixel/PaintLayout';
import type { HullStyle, MoldingProfile, StrokeData, StrokePoint } from '../core/types';
import { getBrushPreset, type BrushPreset, type TubeProfile } from './BrushPresets';
import { resolveBrushPresetForDimension } from './BrushDimension';
import {
  computeParallelTransportFrames,
  isClosedStrokeLoop,
  resampleStrokePoints,
  type TransportFrame,
} from './ParallelTransport';

const SURFACE_BIAS = 0.002;
const MAX_SCATTER_STAMPS = 4000;
const MAX_BRAID_SAMPLES_PREVIEW = 180;
const MAX_BRAID_SAMPLES_COMMITTED = 320;
const MAX_HARMONY_CHORDS = 280;
const DISC_SEGMENTS = 12;
const CAP_RINGS = 3;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const WHITE_RGB: readonly [number, number, number] = [1, 1, 1];

interface ColorSampler {
  readonly active: boolean;
  sample(t: number, jitterSeed?: number): readonly [number, number, number];
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function signedHashUnit(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1;
}

function createColorSampler(stroke: StrokeData, preset: BrushPreset): ColorSampler {
  const endHexRaw =
    typeof stroke.material.gradientEndColor === 'string' && stroke.material.gradientEndColor.trim()
      ? stroke.material.gradientEndColor.trim()
      : typeof preset.gradientEndColor === 'string' && preset.gradientEndColor.trim()
        ? preset.gradientEndColor.trim()
        : undefined;
  const hasGradient = Boolean(endHexRaw && HEX_COLOR_RE.test(endHexRaw));
  const hueJitter = clampRange(preset.hueJitter ?? 0, 0, 0.5);
  const satJitter = clampRange(preset.saturationJitter ?? 0, 0, 0.5);
  const lightJitter = clampRange(preset.lightnessJitter ?? 0, 0, 0.4);
  const hasJitter = hueJitter > 1e-5 || satJitter > 1e-5 || lightJitter > 1e-5;

  if (!hasGradient && !hasJitter) {
    return { active: false, sample: () => WHITE_RGB };
  }

  const startColor = new THREE.Color(
    HEX_COLOR_RE.test(stroke.material.color) ? stroke.material.color : '#1e293b',
  );
  const endColor = hasGradient ? new THREE.Color(endHexRaw!) : null;
  const work = new THREE.Color();
  const baseSeed = hashStringFNV1a(stroke.id || 'gurat-color-seed');
  const hsl = { h: 0, s: 0, l: 0 };

  return {
    active: true,
    sample(t: number, jitterSeed = 0): readonly [number, number, number] {
      const clampedT = clampRange(t, 0, 1);
      work.copy(startColor);
      if (endColor) {
        work.lerp(endColor, clampedT);
      }
      if (hasJitter) {
        const s0 = (baseSeed + Math.imul(jitterSeed + 1, 73856093)) >>> 0;
        const dH = hueJitter > 1e-5 ? signedHashUnit(s0) * hueJitter : 0;
        const dS = satJitter > 1e-5 ? signedHashUnit(s0 ^ 0x27d4eb2d) * satJitter : 0;
        const dL = lightJitter > 1e-5 ? signedHashUnit(s0 ^ 0x165667b1) * lightJitter : 0;
        work.getHSL(hsl);
        const h = ((hsl.h + dH) % 1 + 1) % 1;
        const s = clampRange(hsl.s + dS, 0, 1);
        const l = clampRange(hsl.l + dL, 0.02, 0.98);
        work.setHSL(h, s, l);
      }
      return [
        Number.isFinite(work.r) ? Math.max(0, work.r) : 1,
        Number.isFinite(work.g) ? Math.max(0, work.g) : 1,
        Number.isFinite(work.b) ? Math.max(0, work.b) : 1,
      ];
    },
  };
}

export function hasBrushColorDynamics(
  material: StrokeData['material'],
  preset: BrushPreset,
): boolean {
  const endHexRaw =
    typeof material.gradientEndColor === 'string' && material.gradientEndColor.trim()
      ? material.gradientEndColor.trim()
      : typeof preset.gradientEndColor === 'string' && preset.gradientEndColor.trim()
        ? preset.gradientEndColor.trim()
        : undefined;
  if (endHexRaw && HEX_COLOR_RE.test(endHexRaw)) return true;
  if ((preset.hueJitter ?? 0) > 1e-5) return true;
  if ((preset.saturationJitter ?? 0) > 1e-5) return true;
  if ((preset.lightnessJitter ?? 0) > 1e-5) return true;
  return false;
}

interface GeometrySink {
  vertexCount: number;
  indexCount: number;
  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    opacity?: number,
    r?: number,
    g?: number,
    b?: number,
  ): number;
  pushTriangle(a: number, b: number, c: number): void;
}

class GrowableGeometrySink implements GeometrySink {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  opacities: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  vertexCount = 0;
  indexCount = 0;
  resized = false;

  constructor(initialMaxVertices = 256, initialMaxIndices = 768) {
    const vCap = Math.max(16, initialMaxVertices);
    const iCap = Math.max(24, initialMaxIndices);
    this.positions = new Float32Array(vCap * 3);
    this.normals = new Float32Array(vCap * 3);
    this.uvs = new Float32Array(vCap * 2);
    this.opacities = new Float32Array(vCap);
    this.colors = new Float32Array(vCap * 3);
    this.colors.fill(1);
    this.indices = new Uint32Array(iCap);
  }

  reset(): void {
    this.vertexCount = 0;
    this.indexCount = 0;
    this.resized = false;
  }

  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    opacity = 1,
    r = 1,
    g = 1,
    b = 1,
  ): number {
    const idx = this.vertexCount;
    if (idx * 3 + 3 > this.positions.length) {
      this.growVertices(Math.max(idx + 1, (this.positions.length / 3) * 2));
    }
    const p3 = idx * 3;
    const p2 = idx * 2;
    this.positions[p3] = px;
    this.positions[p3 + 1] = py;
    this.positions[p3 + 2] = pz;
    this.normals[p3] = nx;
    this.normals[p3 + 1] = ny;
    this.normals[p3 + 2] = nz;
    this.uvs[p2] = u;
    this.uvs[p2 + 1] = v;
    this.opacities[idx] = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
    this.colors[p3] = Number.isFinite(r) ? Math.max(0, r) : 1;
    this.colors[p3 + 1] = Number.isFinite(g) ? Math.max(0, g) : 1;
    this.colors[p3 + 2] = Number.isFinite(b) ? Math.max(0, b) : 1;
    this.vertexCount = idx + 1;
    return idx;
  }

  pushTriangle(a: number, b: number, c: number): void {
    const idx = this.indexCount;
    if (idx + 3 > this.indices.length) {
      this.growIndices(Math.max(idx + 3, this.indices.length * 2));
    }
    this.indices[idx] = a;
    this.indices[idx + 1] = b;
    this.indices[idx + 2] = c;
    this.indexCount = idx + 3;
  }

  private growVertices(newCapacity: number): void {
    const nextPos = new Float32Array(newCapacity * 3);
    nextPos.set(this.positions);
    this.positions = nextPos;

    const nextNorm = new Float32Array(newCapacity * 3);
    nextNorm.set(this.normals);
    this.normals = nextNorm;

    const nextUv = new Float32Array(newCapacity * 2);
    nextUv.set(this.uvs);
    this.uvs = nextUv;

    const nextOpacity = new Float32Array(newCapacity);
    nextOpacity.set(this.opacities);
    this.opacities = nextOpacity;

    const nextColors = new Float32Array(newCapacity * 3);
    nextColors.fill(1);
    nextColors.set(this.colors);
    this.colors = nextColors;

    this.resized = true;
  }

  private growIndices(newCapacity: number): void {
    const nextIndices = new Uint32Array(newCapacity);
    nextIndices.set(this.indices);
    this.indices = nextIndices;
    this.resized = true;
  }
}

function computePointOpacity(
  pressure: number,
  t: number,
  influence: number,
  applyEdgeFade: boolean,
): number {
  const inf = Number.isFinite(influence) ? Math.max(0, Math.min(1, influence)) : 0;
  if (inf <= 1e-5) return 1;
  const clampedP = Number.isFinite(pressure) ? Math.max(0.15, Math.min(1, pressure)) : 1;
  const pressureAlpha = 1 + (clampedP - 1) * inf;
  if (!applyEdgeFade) return pressureAlpha;
  const edgeFade = Math.min(1, Math.max(0, t) / 0.06) * Math.min(1, Math.max(0, 1 - t) / 0.06);
  const edgeFactor = 1 - inf * 0.3 * (1 - edgeFade);
  return Math.max(0.05, Math.min(1, pressureAlpha * edgeFactor));
}

function hashStringFNV1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function safeUnitNormal(vec: [number, number, number], fallback: THREE.Vector3): THREE.Vector3 {
  const out = new THREE.Vector3(
    Number.isFinite(vec[0]) ? vec[0] : 0,
    Number.isFinite(vec[1]) ? vec[1] : 1,
    Number.isFinite(vec[2]) ? vec[2] : 0,
  );
  if (out.lengthSq() < 1e-10) {
    return fallback.clone();
  }
  return out.normalize();
}

function resolveGuideNormals(
  resampled: StrokePoint[],
  frames: TransportFrame[],
): THREE.Vector3[] {
  if (resampled.length === frames.length) {
    return frames.map((frame, i) => safeUnitNormal(resampled[i].normal, frame.normal));
  }
  return frames.map((frame) => frame.normal.clone());
}

function emitDabDisc(
  sink: GeometrySink,
  frame: TransportFrame,
  guideNormal: THREE.Vector3,
  radiusScale = 1,
  opacity = 1,
  rgb: readonly [number, number, number] = WHITE_RGB,
): void {
  const r = Math.max(1e-4, frame.radius * radiusScale);
  const n = guideNormal;
  const uAxis = frame.tangent.clone().addScaledVector(n, -frame.tangent.dot(n));
  if (uAxis.lengthSq() < 1e-8) {
    const ref = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    uAxis.crossVectors(ref, n);
  }
  uAxis.normalize();
  const vAxis = new THREE.Vector3().crossVectors(uAxis, n).normalize();

  const cx = frame.position.x + n.x * SURFACE_BIAS;
  const cy = frame.position.y + n.y * SURFACE_BIAS;
  const cz = frame.position.z + n.z * SURFACE_BIAS;

  const centerIdx = sink.pushVertex(cx, cy, cz, n.x, n.y, n.z, 0.5, 0.5, opacity, rgb[0], rgb[1], rgb[2]);
  const ringIndices: number[] = [];
  for (let s = 0; s <= DISC_SEGMENTS; s++) {
    const theta = (s / DISC_SEGMENTS) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const px = cx + (uAxis.x * ct + vAxis.x * st) * r;
    const py = cy + (uAxis.y * ct + vAxis.y * st) * r;
    const pz = cz + (uAxis.z * ct + vAxis.z * st) * r;
    ringIndices.push(
      sink.pushVertex(px, py, pz, n.x, n.y, n.z, 0.5 + 0.5 * ct, 0.5 + 0.5 * st, opacity, rgb[0], rgb[1], rgb[2]),
    );
  }

  // (uAxis x vAxis) = -n, so (center, next, curr) winds CCW facing +n
  for (let s = 0; s < DISC_SEGMENTS; s++) {
    sink.pushTriangle(centerIdx, ringIndices[s + 1], ringIndices[s]);
  }
}

function emitUvSphereDab(
  sink: GeometrySink,
  frame: TransportFrame,
  radialSegments: number,
  opacity = 1,
  rgb: readonly [number, number, number] = WHITE_RGB,
): void {
  const segs = Math.max(6, radialSegments);
  const rings = Math.max(4, Math.floor(segs / 2));
  const r = Math.max(1e-4, frame.radius);
  const { position: c, tangent: t, normal: n, binormal: b } = frame;

  const rowStride = segs + 1;
  const baseIdx = sink.vertexCount;

  for (let j = 0; j <= rings; j++) {
    const v = j / rings;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const nx = t.x * sinPhi * cosT + b.x * sinPhi * sinT - n.x * cosPhi;
      const ny = t.y * sinPhi * cosT + b.y * sinPhi * sinT - n.y * cosPhi;
      const nz = t.z * sinPhi * cosT + b.z * sinPhi * sinT - n.z * cosPhi;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const ux = nx / nLen;
      const uy = ny / nLen;
      const uz = nz / nLen;

      sink.pushVertex(c.x + ux * r, c.y + uy * r, c.z + uz * r, ux, uy, uz, u, v, opacity, rgb[0], rgb[1], rgb[2]);
    }
  }

  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = baseIdx + j * rowStride + i;
      const d = a + 1;
      const e = a + rowStride;
      const f = e + 1;
      // (e - a) x (d - a) = n x b = +t (outward)
      sink.pushTriangle(a, e, d);
      sink.pushTriangle(d, e, f);
    }
  }
}

function computeNibWidthScale(
  tangent: THREE.Vector3,
  guideNormal: THREE.Vector3,
  nibAngle: number | undefined,
): number {
  if (nibAngle === undefined) {
    return 1;
  }
  const nibAxis = new THREE.Vector3(Math.cos(nibAngle), Math.sin(nibAngle), 0);
  const projected = nibAxis.addScaledVector(guideNormal, -nibAxis.dot(guideNormal));
  if (projected.lengthSq() < 1e-6) {
    return 1;
  }
  projected.normalize();
  const cross = new THREE.Vector3().crossVectors(tangent, projected);
  const alignment = Math.abs(cross.dot(guideNormal));
  return 0.28 + 0.72 * Math.min(1, alignment);
}

function emitRibbonHalfCap(
  sink: GeometrySink,
  frame: TransportFrame,
  guideNormal: THREE.Vector3,
  sideDir: THREE.Vector3,
  radius: number,
  uCoord: number,
  uvScale: number,
  directionSign: -1 | 1,
  opacity = 1,
  rgb: readonly [number, number, number] = WHITE_RGB,
): void {
  const n = guideNormal;
  const cx = frame.position.x + n.x * SURFACE_BIAS;
  const cy = frame.position.y + n.y * SURFACE_BIAS;
  const cz = frame.position.z + n.z * SURFACE_BIAS;
  const centerIdx = sink.pushVertex(cx, cy, cz, n.x, n.y, n.z, uCoord, 0.5, opacity, rgb[0], rgb[1], rgb[2]);

  const capSegs = 5;
  const ring: number[] = [];
  for (let s = 0; s <= capSegs; s++) {
    const angle = (s / capSegs) * Math.PI;
    const cs = Math.cos(angle);
    const sn = Math.sin(angle);
    const px =
      cx + sideDir.x * cs * radius + frame.tangent.x * sn * radius * directionSign;
    const py =
      cy + sideDir.y * cs * radius + frame.tangent.y * sn * radius * directionSign;
    const pz =
      cz + sideDir.z * cs * radius + frame.tangent.z * sn * radius * directionSign;
    const capU = uCoord + (directionSign * sn * radius) / uvScale;
    const vCoord = 0.5 + 0.5 * cs;
    ring.push(sink.pushVertex(px, py, pz, n.x, n.y, n.z, capU, vCoord, opacity, rgb[0], rgb[1], rgb[2]));
  }

  for (let s = 0; s < capSegs; s++) {
    if (directionSign > 0) {
      // sideDir x tangent = +guideNormal, so (center, ring[s], ring[s+1]) winds CCW facing +n
      sink.pushTriangle(centerIdx, ring[s], ring[s + 1]);
    } else {
      // (-tangent) x sideDir = +guideNormal, so (center, ring[s+1], ring[s]) winds CCW facing +n
      sink.pushTriangle(centerIdx, ring[s + 1], ring[s]);
    }
  }
}

function buildRibbon(
  sink: GeometrySink,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  widthColumns: 2 | 3,
  uvTileMultiplier: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  if (frames.length === 1) {
    const op = computePointOpacity(frames[0].pressure, 0.5, opacityInfluence, false);
    const rgb = colorSampler.sample(0.5, 0);
    emitDabDisc(sink, frames[0], guideNormals[0], 1, op, rgb);
    return;
  }

  const uvScale = Math.max(baseRadius * uvTileMultiplier, 1e-4);
  const sides: THREE.Vector3[] = new Array(frames.length);
  const widths: number[] = new Array(frames.length);
  const prevSide = new THREE.Vector3();

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const n = guideNormals[i];
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) {
      if (i > 0) {
        side.copy(prevSide).addScaledVector(f.tangent, -prevSide.dot(f.tangent));
      }
      if (side.lengthSq() < 1e-8) {
        side.copy(f.binormal);
      }
    }
    side.normalize();
    sides[i] = side;
    prevSide.copy(side);

    const nibScale = computeNibWidthScale(f.tangent, n, preset.nibAngle);
    widths[i] = Math.max(1e-4, baseRadius * 0.08, f.radius * nibScale);
  }

  if (isClosed && frames.length >= 2) {
    const lastIdx = frames.length - 1;
    sides[lastIdx].copy(sides[0]);
    widths[lastIdx] = widths[0];
    guideNormals[lastIdx].copy(guideNormals[0]);
  }

  const rowStride = widthColumns;
  const startVertex = sink.vertexCount;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const n = guideNormals[i];
    const side = sides[i];
    const w = widths[i];
    const u = f.arcLength / uvScale;
    const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
    const rgb = colorSampler.sample(f.t, i);
    const bx = f.position.x + n.x * SURFACE_BIAS;
    const by = f.position.y + n.y * SURFACE_BIAS;
    const bz = f.position.z + n.z * SURFACE_BIAS;

    for (let col = 0; col < widthColumns; col++) {
      const v = col / (widthColumns - 1);
      const offset = (v * 2 - 1) * w;
      sink.pushVertex(
        bx + side.x * offset,
        by + side.y * offset,
        bz + side.z * offset,
        n.x,
        n.y,
        n.z,
        u,
        v,
        op,
        rgb[0],
        rgb[1],
        rgb[2],
      );
    }
  }

  for (let i = 0; i < frames.length - 1; i++) {
    const r0 = startVertex + i * rowStride;
    const r1 = r0 + rowStride;
    for (let col = 0; col < widthColumns - 1; col++) {
      const a = r0 + col;
      const b = a + 1;
      const c = r1 + col;
      const d = c + 1;
      // (b - a) x (c - a) = side x tangent = +guideNormal
      sink.pushTriangle(a, b, c);
      sink.pushTriangle(b, d, c);
    }
  }

  // Add subtle rounded caps to prevent harsh rectangular stroke ends on open strokes
  if (!isClosed) {
    const startOp = computePointOpacity(frames[0].pressure, frames[0].t, opacityInfluence, true);
    const startRgb = colorSampler.sample(frames[0].t, 0);
    emitRibbonHalfCap(sink, frames[0], guideNormals[0], sides[0], widths[0], 0, uvScale, -1, startOp, startRgb);
    const last = frames.length - 1;
    const endOp = computePointOpacity(frames[last].pressure, frames[last].t, opacityInfluence, true);
    const endRgb = colorSampler.sample(frames[last].t, last);
    emitRibbonHalfCap(
      sink,
      frames[last],
      guideNormals[last],
      sides[last],
      widths[last],
      frames[last].arcLength / uvScale,
      uvScale,
      1,
      endOp,
      endRgb,
    );
  }
}

function evalTubeProfilePoint(profile: TubeProfile, theta: number): [number, number] {
  const ct = Math.cos(theta);
  const st = Math.sin(theta);

  if (profile === 'oval') {
    return [ct, st * 0.52];
  }

  if (profile === 'square-bevel') {
    const exp = 0.55;
    return [Math.sign(ct) * Math.pow(Math.abs(ct), exp), Math.sign(st) * Math.pow(Math.abs(st), exp)];
  }

  if (profile === 'triangle') {
    const twoPi = Math.PI * 2;
    const normT = (((theta % twoPi) + twoPi) % twoPi) / twoPi;
    const sector = Math.min(2, Math.floor(normT * 3));
    const f = normT * 3 - sector;
    const a0 = sector * (twoPi / 3);
    const a1 = (sector + 1) * (twoPi / 3);
    const tx = Math.cos(a0) + (Math.cos(a1) - Math.cos(a0)) * f;
    const ty = Math.sin(a0) + (Math.sin(a1) - Math.sin(a0)) * f;
    return [tx * 0.88 + ct * 0.12, ty * 0.88 + st * 0.12];
  }

  if (profile === 'star') {
    const r = 0.72 + 0.28 * Math.cos(theta * 5);
    return [ct * r, st * r];
  }

  if (profile === 'flat-extrude') {
    const exp = 0.44;
    return [
      Math.sign(ct) * Math.pow(Math.abs(ct), exp),
      Math.sign(st) * Math.pow(Math.abs(st), exp) * 0.28,
    ];
  }

  return [ct, st];
}

function sampleTubeProfile(
  profile: TubeProfile,
  theta: number,
): { rx: number; ry: number; nx: number; ny: number } {
  const ct = Math.cos(theta);
  const st = Math.sin(theta);

  if (profile === 'oval') {
    const ryScale = 0.52;
    const rx = ct;
    const ry = st * ryScale;
    const nx = ct;
    const ny = st / ryScale;
    const len = Math.hypot(nx, ny) || 1;
    return { rx, ry, nx: nx / len, ny: ny / len };
  }

  if (profile === 'square-bevel') {
    const exp = 0.55;
    const rx = Math.sign(ct) * Math.pow(Math.abs(ct), exp);
    const ry = Math.sign(st) * Math.pow(Math.abs(st), exp);
    const p = 2 / exp;
    const nx = Math.sign(rx) * Math.pow(Math.abs(rx), p - 1);
    const ny = Math.sign(ry) * Math.pow(Math.abs(ry), p - 1);
    const len = Math.hypot(nx, ny) || 1;
    return { rx, ry, nx: nx / len, ny: ny / len };
  }

  if (profile === 'triangle' || profile === 'star' || profile === 'flat-extrude') {
    const eps = 1e-3;
    const [rx, ry] = evalTubeProfilePoint(profile, theta);
    const [x0, y0] = evalTubeProfilePoint(profile, theta - eps);
    const [x1, y1] = evalTubeProfilePoint(profile, theta + eps);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    return { rx, ry, nx: dy / len, ny: -dx / len };
  }

  return { rx: ct, ry: st, nx: ct, ny: st };
}

function emitTubeRing(
  sink: GeometrySink,
  frame: TransportFrame,
  profile: TubeProfile,
  sides: number,
  radialScale: number,
  axialOffset: number,
  axialNormalWeight: number,
  uCoord: number,
  opacity = 1,
  rgb: readonly [number, number, number] = WHITE_RGB,
): number {
  const startIdx = sink.vertexCount;
  const cx = frame.position.x + frame.tangent.x * axialOffset;
  const cy = frame.position.y + frame.tangent.y * axialOffset;
  const cz = frame.position.z + frame.tangent.z * axialOffset;
  const r = frame.radius * radialScale;
  const radialNormalWeight = Math.sqrt(Math.max(0, 1 - axialNormalWeight * axialNormalWeight));

  for (let s = 0; s <= sides; s++) {
    const v = s / sides;
    const theta = v * Math.PI * 2;
    const sample = sampleTubeProfile(profile, theta);

    const px = cx + (frame.normal.x * sample.rx + frame.binormal.x * sample.ry) * r;
    const py = cy + (frame.normal.y * sample.rx + frame.binormal.y * sample.ry) * r;
    const pz = cz + (frame.normal.z * sample.rx + frame.binormal.z * sample.ry) * r;

    const rnx = frame.normal.x * sample.nx + frame.binormal.x * sample.ny;
    const rny = frame.normal.y * sample.nx + frame.binormal.y * sample.ny;
    const rnz = frame.normal.z * sample.nx + frame.binormal.z * sample.ny;

    let nx = rnx * radialNormalWeight + frame.tangent.x * axialNormalWeight;
    let ny = rny * radialNormalWeight + frame.tangent.y * axialNormalWeight;
    let nz = rnz * radialNormalWeight + frame.tangent.z * axialNormalWeight;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    sink.pushVertex(px, py, pz, nx, ny, nz, uCoord, v, opacity, rgb[0], rgb[1], rgb[2]);
  }

  return startIdx;
}

function stitchTubeRings(sink: GeometrySink, ringA: number, ringB: number, sides: number): void {
  for (let s = 0; s < sides; s++) {
    const a0 = ringA + s;
    const a1 = a0 + 1;
    const b0 = ringB + s;
    const b1 = b0 + 1;
    // (a1 - a0) x (b0 - a0) = (dP/dtheta) x tangent = outward normal
    sink.pushTriangle(a0, a1, b0);
    sink.pushTriangle(a1, b1, b0);
  }
}

function buildTube(
  sink: GeometrySink,
  frames: TransportFrame[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  const sides = Math.max(4, Math.round(preset.tubeSides ?? 10));
  const profile: TubeProfile = preset.tubeProfile ?? 'round';
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;

  if (frames.length === 1) {
    const op = computePointOpacity(frames[0].pressure, 0.5, opacityInfluence, false);
    const rgb = colorSampler.sample(0.5, 0);
    emitUvSphereDab(sink, frames[0], sides, op, rgb);
    return;
  }

  const totalLength = frames[frames.length - 1].arcLength;
  const uvScale = Math.max(baseRadius * Math.PI * 2, 1e-4);

  let prevRing = -1;
  if (!isClosed) {
    // Start hemisphere dome cap (pole -> ring0)
    const first = frames[0];
    const firstOp = computePointOpacity(first.pressure, first.t, opacityInfluence, true);
    const firstRgb = colorSampler.sample(first.t, 0);
    const startCapLen = Math.min(first.radius * 0.85, totalLength * 0.25);
    const startPoleIdx = sink.pushVertex(
      first.position.x - first.tangent.x * startCapLen,
      first.position.y - first.tangent.y * startCapLen,
      first.position.z - first.tangent.z * startCapLen,
      -first.tangent.x,
      -first.tangent.y,
      -first.tangent.z,
      0,
      0.5,
      firstOp,
      firstRgb[0],
      firstRgb[1],
      firstRgb[2],
    );

    for (let k = 1; k < CAP_RINGS; k++) {
      const alpha = (k / CAP_RINGS) * (Math.PI * 0.5);
      const ring = emitTubeRing(
        sink,
        first,
        profile,
        sides,
        Math.sin(alpha),
        -Math.cos(alpha) * startCapLen,
        -Math.cos(alpha),
        0,
        firstOp,
        firstRgb,
      );
      if (k === 1) {
        for (let s = 0; s < sides; s++) {
          sink.pushTriangle(startPoleIdx, ring + s + 1, ring + s);
        }
      } else {
        stitchTubeRings(sink, prevRing, ring, sides);
      }
      prevRing = ring;
    }
  }

  // Body rings along parallel-transport frames (include taper slope dR/ds in outward normals)
  const lastIdx = frames.length - 1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const u = f.arcLength / uvScale;
    const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
    const rgb = colorSampler.sample(f.t, i);
    let ds: number;
    let dR: number;
    if (isClosed && frames.length >= 3 && (i === 0 || i === lastIdx)) {
      const prevF = frames[lastIdx - 1];
      const nextF = frames[1];
      ds = (frames[lastIdx].arcLength - prevF.arcLength) + nextF.arcLength;
      dR = nextF.radius - prevF.radius;
    } else {
      const prevF = frames[Math.max(0, i - 1)];
      const nextF = frames[Math.min(lastIdx, i + 1)];
      ds = nextF.arcLength - prevF.arcLength;
      dR = nextF.radius - prevF.radius;
    }
    const slope = ds > 1e-8 ? dR / ds : 0;
    const bodyAxialWeight = -slope / Math.hypot(1, slope);

    const ring = emitTubeRing(sink, f, profile, sides, 1, 0, bodyAxialWeight, u, op, rgb);
    if (prevRing >= 0) {
      stitchTubeRings(sink, prevRing, ring, sides);
    }
    prevRing = ring;
  }

  if (!isClosed) {
    // End hemisphere dome cap (lastRing -> pole)
    const last = frames[lastIdx];
    const lastOp = computePointOpacity(last.pressure, last.t, opacityInfluence, true);
    const lastRgb = colorSampler.sample(last.t, lastIdx);
    const endU = last.arcLength / uvScale;
    const endCapLen = Math.min(last.radius * 0.85, totalLength * 0.25);
    for (let k = CAP_RINGS - 1; k >= 1; k--) {
      const alpha = (k / CAP_RINGS) * (Math.PI * 0.5);
      const ring = emitTubeRing(
        sink,
        last,
        profile,
        sides,
        Math.sin(alpha),
        Math.cos(alpha) * endCapLen,
        Math.cos(alpha),
        endU,
        lastOp,
        lastRgb,
      );
      stitchTubeRings(sink, prevRing, ring, sides);
      prevRing = ring;
    }

    const endPoleIdx = sink.pushVertex(
      last.position.x + last.tangent.x * endCapLen,
      last.position.y + last.tangent.y * endCapLen,
      last.position.z + last.tangent.z * endCapLen,
      last.tangent.x,
      last.tangent.y,
      last.tangent.z,
      endU,
      0.5,
      lastOp,
      lastRgb[0],
      lastRgb[1],
      lastRgb[2],
    );
    for (let s = 0; s < sides; s++) {
      sink.pushTriangle(prevRing + s, prevRing + s + 1, endPoleIdx);
    }
  }
}

function emitScatterStamp(
  sink: GeometrySink,
  center: THREE.Vector3,
  tangent: THREE.Vector3,
  guideNormal: THREE.Vector3,
  radius: number,
  angle: number,
  tiltX: number,
  tiltY: number,
  biasOffset: number,
  opacity = 1,
  rgb: readonly [number, number, number] = WHITE_RGB,
  aspectY = 1,
): void {
  const n = guideNormal.clone().normalize();
  const baseU = tangent.clone().addScaledVector(n, -tangent.dot(n));
  if (baseU.lengthSq() < 1e-8) {
    const ref = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    baseU.crossVectors(ref, n);
  }
  baseU.normalize();
  const baseV = new THREE.Vector3().crossVectors(n, baseU).normalize();

  // In-plane rotation around guideNormal
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  let uAxis = baseU.clone().multiplyScalar(ca).addScaledVector(baseV, sa);
  let vAxis = baseV.clone().multiplyScalar(ca).addScaledVector(baseU, -sa);
  let stampN = n.clone();

  // Optional 3D tilt for foliage/organic stamps
  if (tiltX !== 0 || tiltY !== 0) {
    const tiltQuat = new THREE.Quaternion();
    const tiltAxis = uAxis.clone().multiplyScalar(tiltX).addScaledVector(vAxis, tiltY);
    const tiltAngle = tiltAxis.length();
    if (tiltAngle > 1e-6) {
      tiltQuat.setFromAxisAngle(tiltAxis.divideScalar(tiltAngle), tiltAngle);
      uAxis.applyQuaternion(tiltQuat).normalize();
      vAxis.applyQuaternion(tiltQuat).normalize();
      stampN.crossVectors(uAxis, vAxis).normalize();
    }
  }

  const cx = center.x + n.x * biasOffset;
  const cy = center.y + n.y * biasOffset;
  const cz = center.z + n.z * biasOffset;
  const rx = radius;
  const ry = radius * aspectY;

  // (uAxis x vAxis) = +stampN
  const i0 = sink.pushVertex(
    cx - uAxis.x * rx - vAxis.x * ry,
    cy - uAxis.y * rx - vAxis.y * ry,
    cz - uAxis.z * rx - vAxis.z * ry,
    stampN.x,
    stampN.y,
    stampN.z,
    0,
    0,
    opacity,
    rgb[0],
    rgb[1],
    rgb[2],
  );
  const i1 = sink.pushVertex(
    cx + uAxis.x * rx - vAxis.x * ry,
    cy + uAxis.y * rx - vAxis.y * ry,
    cz + uAxis.z * rx - vAxis.z * ry,
    stampN.x,
    stampN.y,
    stampN.z,
    1,
    0,
    opacity,
    rgb[0],
    rgb[1],
    rgb[2],
  );
  const i2 = sink.pushVertex(
    cx + uAxis.x * rx + vAxis.x * ry,
    cy + uAxis.y * rx + vAxis.y * ry,
    cz + uAxis.z * rx + vAxis.z * ry,
    stampN.x,
    stampN.y,
    stampN.z,
    1,
    1,
    opacity,
    rgb[0],
    rgb[1],
    rgb[2],
  );
  const i3 = sink.pushVertex(
    cx - uAxis.x * rx + vAxis.x * ry,
    cy - uAxis.y * rx + vAxis.y * ry,
    cz - uAxis.z * rx + vAxis.z * ry,
    stampN.x,
    stampN.y,
    stampN.z,
    0,
    1,
    opacity,
    rgb[0],
    rgb[1],
    rgb[2],
  );

  sink.pushTriangle(i0, i1, i2);
  sink.pushTriangle(i0, i2, i3);
}

function buildScatter(
  sink: GeometrySink,
  strokeId: string,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  flattenStamps = false,
): void {
  const seed = hashStringFNV1a(strokeId || 'gurat-default-scatter');
  const rng = createMulberry32(seed);
  const jitterScale = Math.max(0, preset.jitterScale ?? 0.25);
  const jitterRotation = Math.max(0, preset.jitterRotation ?? 0);
  const jitterOffset = Math.max(0, preset.jitterOffset ?? 0);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  const isSpray = preset.grainTextureId === 'spray';
  const isFoliage = preset.grainTextureId === 'leaf' || preset.grainTextureId === 'petal';

  const emitAtSample = (
    pos: THREE.Vector3,
    tangent: THREE.Vector3,
    guideN: THREE.Vector3,
    radius: number,
    stampIndex: number,
    opacity: number,
    t: number,
  ): void => {
    const side = new THREE.Vector3().crossVectors(tangent, guideN);
    if (side.lengthSq() < 1e-8) {
      const ref =
        Math.abs(guideN.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      side.crossVectors(ref, guideN);
    }
    side.normalize();

    const offsetSide = (rng() * 2 - 1) * jitterOffset * radius;
    const offsetFwd = (rng() * 2 - 1) * jitterOffset * 0.35 * radius;
    const scaleFactor = Math.max(0.25, 1 + (rng() * 2 - 1) * jitterScale);
    const angle = (rng() * 2 - 1) * jitterRotation;
    const tiltX = !flattenStamps && isFoliage ? (rng() * 2 - 1) * 0.32 : 0;
    const tiltY = !flattenStamps && isFoliage ? (rng() * 2 - 1) * 0.32 : 0;

    const stampPos = pos
      .clone()
      .addScaledVector(side, offsetSide)
      .addScaledVector(tangent, offsetFwd);
    const bias = SURFACE_BIAS + (stampIndex % 7) * 0.00025;
    const rgb = colorSampler.sample(t, stampIndex);

    emitScatterStamp(
      sink,
      stampPos,
      tangent,
      guideN,
      Math.max(1e-4, radius * scaleFactor),
      angle,
      tiltX,
      tiltY,
      bias,
      opacity,
      rgb,
    );
  };

  if (frames.length === 1) {
    const f = frames[0];
    const n = guideNormals[0];
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    const tapCount = isSpray ? 4 : 1;
    for (let k = 0; k < tapCount; k++) {
      emitAtSample(f.position, f.tangent, n, f.radius * (isSpray ? 0.85 : 1.05), k, op, 0.5);
    }
    return;
  }

  const totalLength = frames[frames.length - 1].arcLength;
  const step = Math.max(baseRadius * (preset.spacing ?? 0.75), 1e-3);
  const subCount = isSpray ? 2 : 1;

  let stampIndex = 0;
  let frameCursor = 0;
  const interpPos = new THREE.Vector3();
  const interpTan = new THREE.Vector3();
  const interpNorm = new THREE.Vector3();

  for (let dist = 0; dist <= totalLength + 1e-6 && stampIndex < MAX_SCATTER_STAMPS; dist += step) {
    const clampedDist = Math.min(dist, totalLength);
    while (
      frameCursor < frames.length - 2 &&
      frames[frameCursor + 1].arcLength < clampedDist
    ) {
      frameCursor++;
    }

    const f0 = frames[frameCursor];
    const f1 = frames[frameCursor + 1];
    const span = f1.arcLength - f0.arcLength;
    const localU = span > 1e-8 ? Math.max(0, Math.min(1, (clampedDist - f0.arcLength) / span)) : 0;

    interpPos.lerpVectors(f0.position, f1.position, localU);
    interpTan.lerpVectors(f0.tangent, f1.tangent, localU);
    if (interpTan.lengthSq() < 1e-10) {
      interpTan.copy(f0.tangent);
    } else {
      interpTan.normalize();
    }

    interpNorm.lerpVectors(guideNormals[frameCursor], guideNormals[frameCursor + 1], localU);
    if (interpNorm.lengthSq() < 1e-10) {
      interpNorm.copy(guideNormals[frameCursor]);
    } else {
      interpNorm.normalize();
    }

    const r = f0.radius + (f1.radius - f0.radius) * localU;
    const interpPressure = f0.pressure + (f1.pressure - f0.pressure) * localU;
    const interpT = f0.t + (f1.t - f0.t) * localU;
    const op = computePointOpacity(interpPressure, interpT, opacityInfluence, true);
    for (let k = 0; k < subCount && stampIndex < MAX_SCATTER_STAMPS; k++) {
      emitAtSample(interpPos, interpTan, interpNorm, r, stampIndex, op, interpT);
      stampIndex++;
    }
  }
}

function buildMultiBristle(
  sink: GeometrySink,
  strokeId: string,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isClosed = false,
  volumetric = false,
): void {
  const count = Math.round(clampRange(preset.bristleCount ?? 5, 2, 12));
  const spread = clampRange(preset.bristleSpread ?? 1.2, 0.2, 2.5);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  const rng = createMulberry32(hashStringFNV1a(strokeId || 'gurat-multi-bristle'));

  if (frames.length === 1) {
    const f = frames[0];
    const n = guideNormals[0];
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    side.normalize();
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    for (let b = 0; b < count; b++) {
      const frac = count > 1 ? b / (count - 1) - 0.5 : 0;
      const offset = frac * spread * Math.max(baseRadius, f.radius) * 1.4;
      const localFrame: TransportFrame = {
        ...f,
        position: f.position.clone().addScaledVector(side, offset),
        radius: Math.max(1e-4, f.radius * (0.28 + 0.14 * rng())),
      };
      if (volumetric) {
        emitUvSphereDab(sink, localFrame, 6, op, colorSampler.sample(0.5, b));
      } else {
        emitDabDisc(sink, localFrame, n, 1, op, colorSampler.sample(0.5, b));
      }
    }
    return;
  }

  const sides: THREE.Vector3[] = new Array(frames.length);
  const baseWidths: number[] = new Array(frames.length);
  const prevSide = new THREE.Vector3();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const n = guideNormals[i];
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) {
      if (i > 0) side.copy(prevSide).addScaledVector(f.tangent, -prevSide.dot(f.tangent));
      if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    }
    side.normalize();
    sides[i] = side;
    prevSide.copy(side);
    const nibScale = computeNibWidthScale(f.tangent, n, preset.nibAngle);
    baseWidths[i] = Math.max(1e-4, baseRadius * 0.08, f.radius * nibScale);
  }

  if (isClosed && frames.length >= 2) {
    const lastIdx = frames.length - 1;
    sides[lastIdx].copy(sides[0]);
    baseWidths[lastIdx] = baseWidths[0];
    guideNormals[lastIdx].copy(guideNormals[0]);
  }

  const uvScale = Math.max(baseRadius * 3.0, 1e-4);
  const widthFactorBase = Math.max(0.14, (spread * 0.65) / count);

  for (let b = 0; b < count; b++) {
    const frac = count > 1 ? b / (count - 1) - 0.5 : 0;
    const laneShift = frac * spread + (rng() - 0.5) * (spread / count) * 0.35;
    const hairWidthScale = widthFactorBase * (0.65 + 0.6 * rng());
    const uPhase = rng() * 2.5;
    const lift = SURFACE_BIAS + (b % 4) * 0.00025;

    if (volumetric) {
      const subSides = 4;
      let prevRing = -1;
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        const n = guideNormals[i];
        const side = sides[i];
        const w = baseWidths[i];
        const centerOff = laneShift * w * 1.15;
        const hairR = Math.max(1e-4, w * hairWidthScale * 1.15);
        const u = f.arcLength / uvScale + uPhase;
        const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
        const rgb = colorSampler.sample(f.t, b * 131 + i);
        const hairPos = new THREE.Vector3(
          f.position.x + side.x * centerOff + n.x * lift,
          f.position.y + side.y * centerOff + n.y * lift,
          f.position.z + side.z * centerOff + n.z * lift,
        );
        const hairFrame: TransportFrame = {
          ...f,
          position: hairPos,
          radius: hairR,
        };
        const ring = emitTubeRing(sink, hairFrame, 'round', subSides, 1, 0, 0, u, op, rgb);
        if (i === 0 && !isClosed) {
          const startPole = sink.pushVertex(
            hairPos.x - f.tangent.x * hairR * 0.5,
            hairPos.y - f.tangent.y * hairR * 0.5,
            hairPos.z - f.tangent.z * hairR * 0.5,
            -f.tangent.x,
            -f.tangent.y,
            -f.tangent.z,
            u,
            0.5,
            op,
            rgb[0],
            rgb[1],
            rgb[2],
          );
          for (let s = 0; s < subSides; s++) {
            sink.pushTriangle(startPole, ring + s + 1, ring + s);
          }
        }
        if (prevRing >= 0) {
          stitchTubeRings(sink, prevRing, ring, subSides);
        }
        if (i === frames.length - 1 && !isClosed) {
          const endPole = sink.pushVertex(
            hairPos.x + f.tangent.x * hairR * 0.5,
            hairPos.y + f.tangent.y * hairR * 0.5,
            hairPos.z + f.tangent.z * hairR * 0.5,
            f.tangent.x,
            f.tangent.y,
            f.tangent.z,
            u,
            0.5,
            op,
            rgb[0],
            rgb[1],
            rgb[2],
          );
          for (let s = 0; s < subSides; s++) {
            sink.pushTriangle(ring + s, ring + s + 1, endPole);
          }
        }
        prevRing = ring;
      }
      continue;
    }

    const startV = sink.vertexCount;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const n = guideNormals[i];
      const side = sides[i];
      const w = baseWidths[i];
      const centerOff = laneShift * w * 1.15;
      const hairW = Math.max(1e-4, w * hairWidthScale);
      const u = f.arcLength / uvScale + uPhase;
      const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
      const rgb = colorSampler.sample(f.t, b * 131 + i);
      const cx = f.position.x + side.x * centerOff + n.x * lift;
      const cy = f.position.y + side.y * centerOff + n.y * lift;
      const cz = f.position.z + side.z * centerOff + n.z * lift;

      sink.pushVertex(
        cx - side.x * hairW,
        cy - side.y * hairW,
        cz - side.z * hairW,
        n.x,
        n.y,
        n.z,
        u,
        0,
        op,
        rgb[0],
        rgb[1],
        rgb[2],
      );
      sink.pushVertex(
        cx + side.x * hairW,
        cy + side.y * hairW,
        cz + side.z * hairW,
        n.x,
        n.y,
        n.z,
        u,
        1,
        op,
        rgb[0],
        rgb[1],
        rgb[2],
      );
    }

    for (let i = 0; i < frames.length - 1; i++) {
      const a = startV + i * 2;
      const c = a + 2;
      sink.pushTriangle(a, a + 1, c);
      sink.pushTriangle(a + 1, c + 1, c);
    }
  }
}

function emitBevelSlab(
  sink: GeometrySink,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  sides: THREE.Vector3[],
  widths: number[],
  bevelDepth: number,
  uvScale: number,
  opacityInfluence: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  // 8-segment chamfered cross-section with flat-panel normals for sharp 3D beveled reflections.
  const panelCount = 8;
  const profilePts: Array<[number, number]> = [
    [-0.82, 1.0],
    [0.82, 1.0],
    [1.0, 0.42],
    [1.0, -0.42],
    [0.82, -1.0],
    [-0.82, -1.0],
    [-1.0, -0.42],
    [-1.0, 0.42],
  ];

  // For each panel p: emits two vertices (a, b) per frame with exact outward normal (dP x tangent).
  for (let p = 0; p < panelCount; p++) {
    const [ax, ay] = profilePts[p];
    const [bx, by] = profilePts[(p + 1) % panelCount];
    const startV = sink.vertexCount;
    const v0 = p / panelCount;
    const v1 = (p + 1) / panelCount;

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const n = guideNormals[i];
      const side = sides[i];
      const w = widths[i];
      const h = Math.max(1e-4, w * bevelDepth * 0.55);
      const u = f.arcLength / uvScale;
      const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
      const rgb = colorSampler.sample(f.t, i);

      const dpx = side.x * ((bx - ax) * w) + n.x * ((by - ay) * h);
      const dpy = side.y * ((bx - ax) * w) + n.y * ((by - ay) * h);
      const dpz = side.z * ((bx - ax) * w) + n.z * ((by - ay) * h);
      // (dP x tangent) points outward along every panel around the perimeter
      let nx = dpy * f.tangent.z - dpz * f.tangent.y;
      let ny = dpz * f.tangent.x - dpx * f.tangent.z;
      let nz = dpx * f.tangent.y - dpy * f.tangent.x;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      sink.pushVertex(
        f.position.x + side.x * (ax * w) + n.x * (ay * h),
        f.position.y + side.y * (ax * w) + n.y * (ay * h),
        f.position.z + side.z * (ax * w) + n.z * (ay * h),
        nx,
        ny,
        nz,
        u,
        v0,
        op,
        rgb[0],
        rgb[1],
        rgb[2],
      );
      sink.pushVertex(
        f.position.x + side.x * (bx * w) + n.x * (by * h),
        f.position.y + side.y * (bx * w) + n.y * (by * h),
        f.position.z + side.z * (bx * w) + n.z * (by * h),
        nx,
        ny,
        nz,
        u,
        v1,
        op,
        rgb[0],
        rgb[1],
        rgb[2],
      );
    }

    for (let i = 0; i < frames.length - 1; i++) {
      const r0 = startV + i * 2;
      const r1 = r0 + 2;
      sink.pushTriangle(r0, r0 + 1, r1);
      sink.pushTriangle(r0 + 1, r1 + 1, r1);
    }
  }

  // Flat start and end caps to keep the 3D ribbon watertight
  const emitCap = (frameIdx: number, sign: -1 | 1): void => {
    const f = frames[frameIdx];
    const n = guideNormals[frameIdx];
    const side = sides[frameIdx];
    const w = widths[frameIdx];
    const h = Math.max(1e-4, w * bevelDepth * 0.55);
    const op = computePointOpacity(f.pressure, f.t, opacityInfluence, true);
    const rgb = colorSampler.sample(f.t, frameIdx);
    const u = f.arcLength / uvScale;
    const cnX = f.tangent.x * sign;
    const cnY = f.tangent.y * sign;
    const cnZ = f.tangent.z * sign;
    const cIdx = sink.pushVertex(
      f.position.x,
      f.position.y,
      f.position.z,
      cnX,
      cnY,
      cnZ,
      u,
      0.5,
      op,
      rgb[0],
      rgb[1],
      rgb[2],
    );
    const ring: number[] = [];
    for (let p = 0; p < panelCount; p++) {
      const [px, py] = profilePts[p];
      ring.push(
        sink.pushVertex(
          f.position.x + side.x * (px * w) + n.x * (py * h),
          f.position.y + side.y * (px * w) + n.y * (py * h),
          f.position.z + side.z * (px * w) + n.z * (py * h),
          cnX,
          cnY,
          cnZ,
          u,
          p / panelCount,
          op,
          rgb[0],
          rgb[1],
          rgb[2],
        ),
      );
    }
    for (let p = 0; p < panelCount; p++) {
      const next = (p + 1) % panelCount;
      // Start cap (-tangent): (n x side) = +tangent, so ring[next] -> ring[p] faces -tangent
      if (sign < 0) {
        sink.pushTriangle(cIdx, ring[next], ring[p]);
      } else {
        sink.pushTriangle(cIdx, ring[p], ring[next]);
      }
    }
  };

  if (!isClosed) {
    emitCap(0, -1);
    emitCap(frames.length - 1, 1);
  }
}

function buildBevelRibbon(
  sink: GeometrySink,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  const bevelDepth = clampRange(preset.bevelDepth ?? 0.34, 0.08, 0.8);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  const uvScale = Math.max(baseRadius * 3.2, 1e-4);

  if (frames.length === 1) {
    const f = frames[0];
    const n = guideNormals[0];
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    side.normalize();
    const halfLen = Math.max(1e-4, f.radius * 0.7);
    const fStart: TransportFrame = {
      ...f,
      position: f.position.clone().addScaledVector(f.tangent, -halfLen),
      arcLength: 0,
      t: 0,
    };
    const fEnd: TransportFrame = {
      ...f,
      position: f.position.clone().addScaledVector(f.tangent, halfLen),
      arcLength: halfLen * 2,
      t: 1,
    };
    emitBevelSlab(sink, [fStart, fEnd], [n, n], [side, side], [f.radius, f.radius], bevelDepth, uvScale, 0, colorSampler);
    return;
  }

  const sides: THREE.Vector3[] = new Array(frames.length);
  const widths: number[] = new Array(frames.length);
  const prevSide = new THREE.Vector3();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const n = guideNormals[i];
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) {
      if (i > 0) side.copy(prevSide).addScaledVector(f.tangent, -prevSide.dot(f.tangent));
      if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    }
    side.normalize();
    sides[i] = side;
    prevSide.copy(side);
    const nibScale = computeNibWidthScale(f.tangent, n, preset.nibAngle);
    widths[i] = Math.max(1e-4, baseRadius * 0.12, f.radius * nibScale);
  }

  if (isClosed && frames.length >= 2) {
    const lastIdx = frames.length - 1;
    sides[lastIdx].copy(sides[0]);
    widths[lastIdx] = widths[0];
    guideNormals[lastIdx].copy(guideNormals[0]);
  }

  emitBevelSlab(sink, frames, guideNormals, sides, widths, bevelDepth, uvScale, opacityInfluence, colorSampler, isClosed);
}

function buildChainStamp(
  sink: GeometrySink,
  strokeId: string,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  flattenLinks = false,
): void {
  const rng = createMulberry32(hashStringFNV1a(strokeId || 'gurat-chain-stamp'));
  const chainRepeat = clampRange(preset.chainRepeat ?? 0.9, 0.3, 3.0);
  const jitterScale = Math.max(0, preset.jitterScale ?? 0.05);
  const jitterOffset = Math.max(0, preset.jitterOffset ?? 0);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;

  const emitLink = (
    pos: THREE.Vector3,
    tan: THREE.Vector3,
    guideN: THREE.Vector3,
    radius: number,
    linkIdx: number,
    opacity: number,
    t: number,
  ): void => {
    const side = new THREE.Vector3().crossVectors(tan, guideN);
    if (side.lengthSq() < 1e-8) {
      const ref = Math.abs(guideN.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      side.crossVectors(ref, guideN);
    }
    side.normalize();
    const orthoN = new THREE.Vector3().crossVectors(side, tan).normalize();

    const scale = Math.max(0.35, 1 + (rng() * 2 - 1) * jitterScale);
    const offsetSide = (rng() * 2 - 1) * jitterOffset * radius * 0.3;
    const center = pos.clone().addScaledVector(side, offsetSide);
    const rgb = colorSampler.sample(t, linkIdx);
    // Alternate link plane by 90 degrees in 3D mode, or stay strictly flat on the surface in 2D mode
    const linkNormal = flattenLinks || linkIdx % 2 === 0 ? orthoN : side;
    const linkBias = flattenLinks ? SURFACE_BIAS + (linkIdx % 5) * 0.0002 : 0;
    emitScatterStamp(
      sink,
      center,
      tan,
      linkNormal,
      Math.max(1e-4, radius * scale * 1.05),
      0,
      0,
      0,
      linkBias,
      opacity,
      rgb,
      0.72,
    );
  };

  if (frames.length === 1) {
    const f = frames[0];
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    emitLink(f.position, f.tangent, guideNormals[0], f.radius, 0, op, 0.5);
    emitLink(f.position, f.tangent, guideNormals[0], f.radius, 1, op, 0.5);
    return;
  }

  const totalLength = frames[frames.length - 1].arcLength;
  const step = Math.max(baseRadius * chainRepeat * 1.45, 1e-3);
  let frameCursor = 0;
  let linkIdx = 0;
  const interpPos = new THREE.Vector3();
  const interpTan = new THREE.Vector3();
  const interpNorm = new THREE.Vector3();

  for (let dist = 0; dist <= totalLength + 1e-6 && linkIdx < MAX_SCATTER_STAMPS; dist += step) {
    const clampedDist = Math.min(dist, totalLength);
    while (frameCursor < frames.length - 2 && frames[frameCursor + 1].arcLength < clampedDist) {
      frameCursor++;
    }
    const f0 = frames[frameCursor];
    const f1 = frames[frameCursor + 1];
    const span = f1.arcLength - f0.arcLength;
    const localU = span > 1e-8 ? Math.max(0, Math.min(1, (clampedDist - f0.arcLength) / span)) : 0;
    interpPos.lerpVectors(f0.position, f1.position, localU);
    interpTan.lerpVectors(f0.tangent, f1.tangent, localU);
    if (interpTan.lengthSq() < 1e-10) interpTan.copy(f0.tangent);
    else interpTan.normalize();
    interpNorm.lerpVectors(guideNormals[frameCursor], guideNormals[frameCursor + 1], localU);
    if (interpNorm.lengthSq() < 1e-10) interpNorm.copy(guideNormals[frameCursor]);
    else interpNorm.normalize();
    const r = f0.radius + (f1.radius - f0.radius) * localU;
    const interpPressure = f0.pressure + (f1.pressure - f0.pressure) * localU;
    const interpT = f0.t + (f1.t - f0.t) * localU;
    const op = computePointOpacity(interpPressure, interpT, opacityInfluence, true);
    emitLink(interpPos, interpTan, interpNorm, r, linkIdx, op, interpT);
    linkIdx++;
  }
}

function buildVolumetricCluster(
  sink: GeometrySink,
  strokeId: string,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
): void {
  const rng = createMulberry32(hashStringFNV1a(strokeId || 'gurat-volumetric-cluster'));
  const puffs = Math.round(clampRange(preset.clusterPuffs ?? 4, 2, 8));
  const jitterScale = Math.max(0, preset.jitterScale ?? 0.35);
  const jitterOffset = Math.max(0, preset.jitterOffset ?? 0.55);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;

  let cardIndex = 0;
  const emitClusterAt = (
    pos: THREE.Vector3,
    tan: THREE.Vector3,
    guideN: THREE.Vector3,
    radius: number,
    opacity: number,
    t: number,
  ): void => {
    const side = new THREE.Vector3().crossVectors(tan, guideN);
    if (side.lengthSq() < 1e-8) {
      const ref = Math.abs(guideN.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      side.crossVectors(ref, guideN);
    }
    side.normalize();
    const orthoN = new THREE.Vector3().crossVectors(side, tan).normalize();

    for (let p = 0; p < puffs && cardIndex < MAX_SCATTER_STAMPS; p++) {
      const offS = (rng() * 2 - 1) * jitterOffset * radius * 0.85;
      const offN = (rng() * 2 - 1) * jitterOffset * radius * 0.55;
      const offT = (rng() * 2 - 1) * jitterOffset * radius * 0.45;
      const center = pos
        .clone()
        .addScaledVector(side, offS)
        .addScaledVector(orthoN, offN)
        .addScaledVector(tan, offT);

      const mode = p % 3;
      const planeNormal = mode === 0 ? orthoN : mode === 1 ? side : tan;
      const planeTan = mode === 2 ? side : tan;
      const scale = Math.max(0.3, 1 + (rng() * 2 - 1) * jitterScale);
      const angle = (rng() * 2 - 1) * Math.PI;
      const tiltX = (rng() * 2 - 1) * 0.45;
      const tiltY = (rng() * 2 - 1) * 0.45;
      const rgb = colorSampler.sample(t, cardIndex);

      emitScatterStamp(
        sink,
        center,
        planeTan,
        planeNormal,
        Math.max(1e-4, radius * scale),
        angle,
        tiltX,
        tiltY,
        0,
        opacity,
        rgb,
      );
      cardIndex++;
    }
  };

  if (frames.length === 1) {
    const f = frames[0];
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    emitClusterAt(f.position, f.tangent, guideNormals[0], f.radius, op, 0.5);
    return;
  }

  const totalLength = frames[frames.length - 1].arcLength;
  const step = Math.max(baseRadius * (preset.spacing ?? 0.85), 1e-3);
  let frameCursor = 0;
  const interpPos = new THREE.Vector3();
  const interpTan = new THREE.Vector3();
  const interpNorm = new THREE.Vector3();

  for (let dist = 0; dist <= totalLength + 1e-6 && cardIndex < MAX_SCATTER_STAMPS; dist += step) {
    const clampedDist = Math.min(dist, totalLength);
    while (frameCursor < frames.length - 2 && frames[frameCursor + 1].arcLength < clampedDist) {
      frameCursor++;
    }
    const f0 = frames[frameCursor];
    const f1 = frames[frameCursor + 1];
    const span = f1.arcLength - f0.arcLength;
    const localU = span > 1e-8 ? Math.max(0, Math.min(1, (clampedDist - f0.arcLength) / span)) : 0;
    interpPos.lerpVectors(f0.position, f1.position, localU);
    interpTan.lerpVectors(f0.tangent, f1.tangent, localU);
    if (interpTan.lengthSq() < 1e-10) interpTan.copy(f0.tangent);
    else interpTan.normalize();
    interpNorm.lerpVectors(guideNormals[frameCursor], guideNormals[frameCursor + 1], localU);
    if (interpNorm.lengthSq() < 1e-10) interpNorm.copy(guideNormals[frameCursor]);
    else interpNorm.normalize();
    const r = f0.radius + (f1.radius - f0.radius) * localU;
    const interpPressure = f0.pressure + (f1.pressure - f0.pressure) * localU;
    const interpT = f0.t + (f1.t - f0.t) * localU;
    const op = computePointOpacity(interpPressure, interpT, opacityInfluence, true);
    emitClusterAt(interpPos, interpTan, interpNorm, r, op, interpT);
  }
}

function getHullProfile(style: HullStyle): { pts: Array<[number, number]>; smooth: boolean } {
  switch (style) {
    case 'diamond':
      return {
        pts: [
          [0, 1.15],
          [1.0, 0],
          [0, -1.15],
          [-1.0, 0],
        ],
        smooth: false,
      };
    case 'smooth': {
      const pts: Array<[number, number]> = [];
      const sides = 8;
      for (let i = 0; i < sides; i++) {
        // CW in (side, n) space so (dP x tangent) points strictly outward
        const theta = (Math.PI / 2) - (i / sides) * Math.PI * 2;
        pts.push([Math.cos(theta), Math.sin(theta) * 0.88]);
      }
      return { pts, smooth: true };
    }
    case 'ribbon-hull':
      return {
        pts: [
          [-1.0, 0.56],
          [0.0, -0.14],
          [1.0, 0.56],
          [1.0, 0.14],
          [0.0, -0.68],
          [-1.0, 0.14],
        ],
        smooth: false,
      };
    case 'faceted':
    default:
      return {
        pts: [
          [-0.52, 0.92],
          [0.52, 0.92],
          [1.0, 0.0],
          [0.52, -0.92],
          [-0.52, -0.92],
          [-1.0, 0.0],
        ],
        smooth: false,
      };
  }
}

function getMoldingProfile(profile: MoldingProfile): Array<[number, number]> {
  switch (profile) {
    case 'i-beam':
      return [
        [-0.95, 1.0],
        [0.95, 1.0],
        [0.95, 0.62],
        [0.28, 0.62],
        [0.28, -0.62],
        [0.95, -0.62],
        [0.95, -1.0],
        [-0.95, -1.0],
        [-0.95, -0.62],
        [-0.28, -0.62],
        [-0.28, 0.62],
        [-0.95, 0.62],
      ];
    case 'arch':
      return [
        [-1.0, 0.1],
        [-0.82, 0.68],
        [-0.4, 0.98],
        [0.0, 1.08],
        [0.4, 0.98],
        [0.82, 0.68],
        [1.0, 0.1],
        [1.0, -0.6],
        [0.58, -0.6],
        [0.44, 0.1],
        [0.0, 0.35],
        [-0.44, 0.1],
        [-0.58, -0.6],
        [-1.0, -0.6],
      ];
    case 'pipe-flange':
      return [
        [-0.45, 0.85],
        [0.45, 0.85],
        [0.72, 0.42],
        [1.05, 0.42],
        [1.05, -0.42],
        [0.72, -0.42],
        [0.45, -0.85],
        [-0.45, -0.85],
        [-0.72, -0.42],
        [-1.05, -0.42],
        [-1.05, 0.42],
        [-0.72, 0.42],
      ];
    case 'stair-step':
      return [
        [-1.0, 1.0],
        [-0.3, 1.0],
        [-0.3, 0.35],
        [0.35, 0.35],
        [0.35, -0.3],
        [1.0, -0.3],
        [1.0, -1.0],
        [-1.0, -1.0],
      ];
    case 'chevron':
      return [
        [-1.0, 0.4],
        [0.0, 1.0],
        [1.0, 0.4],
        [1.0, -0.22],
        [0.0, 0.38],
        [-1.0, -0.22],
      ];
    case 'cornice':
    default:
      return [
        [-1.0, 1.0],
        [1.0, 1.0],
        [1.0, 0.56],
        [0.58, 0.48],
        [0.38, 0.1],
        [0.0, -0.18],
        [-0.18, -0.58],
        [-0.55, -0.64],
        [-0.55, -1.0],
        [-1.0, -1.0],
      ];
  }
}

function emitProfileCap(
  sink: GeometrySink,
  frame: TransportFrame,
  side: THREE.Vector3,
  up: THREE.Vector3,
  w: number,
  h: number,
  profilePts: Array<[number, number]>,
  capTris: number[][],
  sign: -1 | 1,
  u: number,
  op: number,
  rgb: readonly [number, number, number],
): void {
  const cnX = frame.tangent.x * sign;
  const cnY = frame.tangent.y * sign;
  const cnZ = frame.tangent.z * sign;
  const baseIdx = sink.vertexCount;
  const count = profilePts.length;
  for (let p = 0; p < count; p++) {
    const [px, py] = profilePts[p];
    sink.pushVertex(
      frame.position.x + side.x * (px * w) + up.x * (py * h),
      frame.position.y + side.y * (px * w) + up.y * (py * h),
      frame.position.z + side.z * (px * w) + up.z * (py * h),
      cnX,
      cnY,
      cnZ,
      u,
      p / count,
      op,
      rgb[0],
      rgb[1],
      rgb[2],
    );
  }

  for (const tri of capTris) {
    const [i0, i1, i2] = tri;
    const [ax, ay] = profilePts[i0];
    const [bx, by] = profilePts[i1];
    const [cx, cy] = profilePts[i2];
    // (side x up) = -tangent in left-handed (side, up, tangent) frame
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const wantsPositiveArea = sign < 0;
    if ((area2 >= 0) === wantsPositiveArea) {
      sink.pushTriangle(baseIdx + i0, baseIdx + i1, baseIdx + i2);
    } else {
      sink.pushTriangle(baseIdx + i0, baseIdx + i2, baseIdx + i1);
    }
  }
}

const MOLDING_CAP_CACHE = new Map<string, number[][]>();

function getCapTriangles(profileKey: string, profilePts: Array<[number, number]>): number[][] {
  const cached = MOLDING_CAP_CACHE.get(profileKey);
  if (cached) return cached;
  const contour2D = profilePts.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(contour2D, []);
  MOLDING_CAP_CACHE.set(profileKey, tris);
  return tris;
}

function emitClosedProfileHull(
  sink: GeometrySink,
  frames: TransportFrame[],
  sides: THREE.Vector3[],
  ups: THREE.Vector3[],
  widths: number[],
  depthScale: number,
  profilePts: Array<[number, number]>,
  profileKey: string,
  uvScale: number,
  opacityInfluence: number,
  colorSampler: ColorSampler,
  smoothNormals: boolean,
  isClosed = false,
): void {
  const panelCount = profilePts.length;
  if (panelCount < 3 || frames.length < 2) return;

  if (smoothNormals) {
    const rowStride = panelCount + 1;
    const startV = sink.vertexCount;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const up = ups[i];
      const side = sides[i];
      const w = widths[i];
      const h = Math.max(1e-4, w * depthScale);
      const u = f.arcLength / uvScale;
      const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
      const rgb = colorSampler.sample(f.t, i);
      for (let p = 0; p <= panelCount; p++) {
        const [ax, ay] = profilePts[p % panelCount];
        const [prevX, prevY] = profilePts[(p - 1 + panelCount) % panelCount];
        const [nextX, nextY] = profilePts[(p + 1) % panelCount];
        const dpx = side.x * ((nextX - prevX) * w) + up.x * ((nextY - prevY) * h);
        const dpy = side.y * ((nextX - prevX) * w) + up.y * ((nextY - prevY) * h);
        const dpz = side.z * ((nextX - prevX) * w) + up.z * ((nextY - prevY) * h);
        let nx = dpy * f.tangent.z - dpz * f.tangent.y;
        let ny = dpz * f.tangent.x - dpx * f.tangent.z;
        let nz = dpx * f.tangent.y - dpy * f.tangent.x;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
        sink.pushVertex(
          f.position.x + side.x * (ax * w) + up.x * (ay * h),
          f.position.y + side.y * (ax * w) + up.y * (ay * h),
          f.position.z + side.z * (ax * w) + up.z * (ay * h),
          nx,
          ny,
          nz,
          u,
          p / panelCount,
          op,
          rgb[0],
          rgb[1],
          rgb[2],
        );
      }
    }
    for (let i = 0; i < frames.length - 1; i++) {
      const r0 = startV + i * rowStride;
      const r1 = r0 + rowStride;
      for (let p = 0; p < panelCount; p++) {
        const a = r0 + p;
        const b = a + 1;
        const c = r1 + p;
        const d = c + 1;
        sink.pushTriangle(a, b, c);
        sink.pushTriangle(b, d, c);
      }
    }
  } else {
    for (let p = 0; p < panelCount; p++) {
      const [ax, ay] = profilePts[p];
      const [bx, by] = profilePts[(p + 1) % panelCount];
      const startV = sink.vertexCount;
      const v0 = p / panelCount;
      const v1 = (p + 1) / panelCount;

      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        const up = ups[i];
        const side = sides[i];
        const w = widths[i];
        const h = Math.max(1e-4, w * depthScale);
        const u = f.arcLength / uvScale;
        const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
        const rgb = colorSampler.sample(f.t, i);

        const dpx = side.x * ((bx - ax) * w) + up.x * ((by - ay) * h);
        const dpy = side.y * ((bx - ax) * w) + up.y * ((by - ay) * h);
        const dpz = side.z * ((bx - ax) * w) + up.z * ((by - ay) * h);
        let nx = dpy * f.tangent.z - dpz * f.tangent.y;
        let ny = dpz * f.tangent.x - dpx * f.tangent.z;
        let nz = dpx * f.tangent.y - dpy * f.tangent.x;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        sink.pushVertex(
          f.position.x + side.x * (ax * w) + up.x * (ay * h),
          f.position.y + side.y * (ax * w) + up.y * (ay * h),
          f.position.z + side.z * (ax * w) + up.z * (ay * h),
          nx,
          ny,
          nz,
          u,
          v0,
          op,
          rgb[0],
          rgb[1],
          rgb[2],
        );
        sink.pushVertex(
          f.position.x + side.x * (bx * w) + up.x * (by * h),
          f.position.y + side.y * (bx * w) + up.y * (by * h),
          f.position.z + side.z * (bx * w) + up.z * (by * h),
          nx,
          ny,
          nz,
          u,
          v1,
          op,
          rgb[0],
          rgb[1],
          rgb[2],
        );
      }

      for (let i = 0; i < frames.length - 1; i++) {
        const r0 = startV + i * 2;
        const r1 = r0 + 2;
        sink.pushTriangle(r0, r0 + 1, r1);
        sink.pushTriangle(r0 + 1, r1 + 1, r1);
      }
    }
  }

  if (!isClosed) {
    const capTris = getCapTriangles(profileKey, profilePts);

    const first = frames[0];
    const firstOp = computePointOpacity(first.pressure, first.t, opacityInfluence, true);
    const firstRgb = colorSampler.sample(first.t, 0);
    emitProfileCap(
      sink,
      first,
      sides[0],
      ups[0],
      widths[0],
      Math.max(1e-4, widths[0] * depthScale),
      profilePts,
      capTris,
      -1,
      first.arcLength / uvScale,
      firstOp,
      firstRgb,
    );

    const lastIdx = frames.length - 1;
    const last = frames[lastIdx];
    const lastOp = computePointOpacity(last.pressure, last.t, opacityInfluence, true);
    const lastRgb = colorSampler.sample(last.t, lastIdx);
    emitProfileCap(
      sink,
      last,
      sides[lastIdx],
      ups[lastIdx],
      widths[lastIdx],
      Math.max(1e-4, widths[lastIdx] * depthScale),
      profilePts,
      capTris,
      1,
      last.arcLength / uvScale,
      lastOp,
      lastRgb,
    );
  }
}

function buildHullSculpt(
  sink: GeometrySink,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  const style: HullStyle = preset.hullStyle ?? 'faceted';
  const { pts: profilePts, smooth } = getHullProfile(style);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  const uvScale = Math.max(baseRadius * 3.0, 1e-4);
  const depthScale = style === 'ribbon-hull' ? 0.65 : 1.0;

  let activeFrames = frames;
  let sides: THREE.Vector3[];
  let ups: THREE.Vector3[];
  let widths: number[];

  if (frames.length === 1) {
    const f = frames[0];
    const up = guideNormals[0];
    const side = new THREE.Vector3().crossVectors(f.tangent, up);
    if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    side.normalize();
    const halfLen = Math.max(1e-4, f.radius * 0.85);
    activeFrames = [
      { ...f, position: f.position.clone().addScaledVector(f.tangent, -halfLen), arcLength: 0, t: 0 },
      { ...f, position: f.position.clone().addScaledVector(f.tangent, halfLen), arcLength: halfLen * 2, t: 1 },
    ];
    sides = [side, side];
    ups = [up, up];
    widths = [f.radius, f.radius];
  } else {
    sides = new Array(frames.length);
    ups = new Array(frames.length);
    widths = new Array(frames.length);
    const prevSide = new THREE.Vector3();
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const up = guideNormals[i];
      const side = new THREE.Vector3().crossVectors(f.tangent, up);
      if (side.lengthSq() < 1e-8) {
        if (i > 0) side.copy(prevSide).addScaledVector(f.tangent, -prevSide.dot(f.tangent));
        if (side.lengthSq() < 1e-8) side.copy(f.binormal);
      }
      side.normalize();
      sides[i] = side;
      ups[i] = up;
      prevSide.copy(side);
      widths[i] = Math.max(1e-4, baseRadius * 0.14, f.radius);
    }
  }

  if (isClosed && activeFrames.length >= 2) {
    const lastIdx = activeFrames.length - 1;
    sides[lastIdx].copy(sides[0]);
    ups[lastIdx].copy(ups[0]);
    widths[lastIdx] = widths[0];
  }

  emitClosedProfileHull(
    sink,
    activeFrames,
    sides,
    ups,
    widths,
    depthScale,
    profilePts,
    `hull:${style}`,
    uvScale,
    opacityInfluence,
    colorSampler,
    smooth,
    isClosed && frames.length > 1,
  );
}

function buildArchitecturalExtrude(
  sink: GeometrySink,
  frames: TransportFrame[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isClosed = false,
): void {
  const profile: MoldingProfile = preset.moldingProfile ?? 'cornice';
  const profilePts = getMoldingProfile(profile);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;
  const uvScale = Math.max(baseRadius * 3.0, 1e-4);

  let activeFrames = frames;
  if (frames.length === 1) {
    const f = frames[0];
    const halfLen = Math.max(1e-4, f.radius * 1.1);
    activeFrames = [
      { ...f, position: f.position.clone().addScaledVector(f.tangent, -halfLen), arcLength: 0, t: 0 },
      { ...f, position: f.position.clone().addScaledVector(f.tangent, halfLen), arcLength: halfLen * 2, t: 1 },
    ];
  }

  // Use Bishop frame (binormal as side, normal as up) so moldings never twist awkwardly
  const sides = activeFrames.map((f) => new THREE.Vector3().crossVectors(f.tangent, f.normal).normalize());
  const ups = activeFrames.map((f) => f.normal.clone().normalize());
  const widths = activeFrames.map((f) => Math.max(1e-4, baseRadius * 0.16, f.radius * 1.05));

  if (isClosed && activeFrames.length >= 2) {
    const lastIdx = activeFrames.length - 1;
    sides[lastIdx].copy(sides[0]);
    ups[lastIdx].copy(ups[0]);
    widths[lastIdx] = widths[0];
  }

  emitClosedProfileHull(
    sink,
    activeFrames,
    sides,
    ups,
    widths,
    1.0,
    profilePts,
    `molding:${profile}`,
    uvScale,
    opacityInfluence,
    colorSampler,
    false,
    isClosed && frames.length > 1,
  );
}

function downsampleFrames(frames: TransportFrame[], maxCount: number): TransportFrame[] {
  if (frames.length <= maxCount) return frames;
  const out: TransportFrame[] = new Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.round((i / (maxCount - 1)) * (frames.length - 1));
    out[i] = frames[idx];
  }
  return out;
}

function resampleBraidFrames(
  frames: TransportFrame[],
  twistRate: number,
  maxSamples: number,
): TransportFrame[] {
  if (frames.length < 2) return frames;
  const totalLength = frames[frames.length - 1].arcLength;
  const desiredCount = Math.ceil(Math.max(frames.length, totalLength * twistRate * 12));
  const targetCount = Math.min(maxSamples, Math.max(frames.length, desiredCount));
  if (targetCount <= frames.length) {
    return downsampleFrames(frames, maxSamples);
  }

  const out: TransportFrame[] = new Array(targetCount);
  let cursor = 0;
  for (let i = 0; i < targetCount; i++) {
    const targetDist = (i / (targetCount - 1)) * totalLength;
    while (cursor < frames.length - 2 && frames[cursor + 1].arcLength < targetDist) {
      cursor++;
    }
    const f0 = frames[cursor];
    const f1 = frames[cursor + 1];
    const span = f1.arcLength - f0.arcLength;
    const u = span > 1e-8 ? Math.max(0, Math.min(1, (targetDist - f0.arcLength) / span)) : 0;

    const position = new THREE.Vector3().lerpVectors(f0.position, f1.position, u);
    const tangent = new THREE.Vector3().lerpVectors(f0.tangent, f1.tangent, u);
    if (tangent.lengthSq() < 1e-10) tangent.copy(f0.tangent);
    else tangent.normalize();
    const normal = new THREE.Vector3().lerpVectors(f0.normal, f1.normal, u);
    normal.addScaledVector(tangent, -normal.dot(tangent));
    if (normal.lengthSq() < 1e-10) normal.copy(f0.normal);
    else normal.normalize();
    const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();

    out[i] = {
      position,
      tangent,
      normal,
      binormal,
      radius: f0.radius + (f1.radius - f0.radius) * u,
      pressure: f0.pressure + (f1.pressure - f0.pressure) * u,
      arcLength: targetDist,
      t: f0.t + (f1.t - f0.t) * u,
    };
  }
  return out;
}

function buildTwistedBraid(
  sink: GeometrySink,
  frames: TransportFrame[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
  isPreview: boolean,
  isClosed = false,
): void {
  const strands = Math.round(clampRange(preset.braidStrands ?? 3, 2, 4));
  const rawTwist = clampRange(preset.braidTwistRate ?? 2.2, 0.5, 6.0);
  // Keep thick ropes from self-pinching on tight helical bends (thin ropes run at full twistRate)
  const twistRate = Math.min(rawTwist, 0.42 / Math.max(baseRadius, 0.05));
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;

  if (frames.length === 1) {
    const f = frames[0];
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    const orbit = f.radius * 0.48;
    const subR = Math.max(1e-4, f.radius * 0.48);
    for (let s = 0; s < strands; s++) {
      const ang = (s / strands) * Math.PI * 2;
      const offset = f.normal
        .clone()
        .multiplyScalar(Math.cos(ang) * orbit)
        .addScaledVector(f.binormal, Math.sin(ang) * orbit);
      emitUvSphereDab(
        sink,
        { ...f, position: f.position.clone().add(offset), radius: subR },
        6,
        op,
        colorSampler.sample(0.5, s),
      );
    }
    return;
  }

  const maxSamples = isPreview ? MAX_BRAID_SAMPLES_PREVIEW : MAX_BRAID_SAMPLES_COMMITTED;
  const sampled = resampleBraidFrames(frames, twistRate, maxSamples);
  const totalLen = sampled[sampled.length - 1].arcLength;
  const effectiveTwistRate =
    isClosed && totalLen > 1e-4
      ? Math.max(1, Math.round(totalLen * twistRate * strands)) / (strands * totalLen)
      : twistRate;
  const strandSides = 6;
  const subRadiusFactor = strands === 2 ? 0.52 : strands === 3 ? 0.44 : 0.38;
  const orbitFactor = strands === 2 ? 0.48 : 0.56;
  const uvScale = Math.max(baseRadius * Math.PI * 2, 1e-4);

  const localPositions: THREE.Vector3[] = new Array(sampled.length);
  const localNormals: THREE.Vector3[] = new Array(sampled.length);
  const localBinormals: THREE.Vector3[] = new Array(sampled.length);
  const localTangents: THREE.Vector3[] = new Array(sampled.length);

  for (let s = 0; s < strands; s++) {
    const sPhase = (s / strands) * Math.PI * 2;
    for (let i = 0; i < sampled.length; i++) {
      const f = sampled[i];
      const angle = sPhase + f.arcLength * effectiveTwistRate * Math.PI * 2;
      const orbitR = Math.max(1e-4, f.radius * orbitFactor);
      localPositions[i] = f.position
        .clone()
        .addScaledVector(f.normal, Math.cos(angle) * orbitR)
        .addScaledVector(f.binormal, Math.sin(angle) * orbitR);
    }

    for (let i = 0; i < sampled.length; i++) {
      const f = sampled[i];
      const prevP = localPositions[Math.max(0, i - 1)];
      const nextP = localPositions[Math.min(sampled.length - 1, i + 1)];
      const tan = nextP.clone().sub(prevP);
      if (tan.lengthSq() < 1e-10) tan.copy(f.tangent);
      else tan.normalize();
      localTangents[i] = tan;

      // Parallel-transport sub-strand normal to eliminate helical frame flips
      const seedN = i === 0 ? f.normal : localNormals[i - 1];
      const n = seedN.clone().addScaledVector(tan, -seedN.dot(tan));
      if (n.lengthSq() < 1e-8) {
        const ref = Math.abs(tan.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
        n.crossVectors(ref, tan);
      }
      n.normalize();
      localNormals[i] = n;
      localBinormals[i] = new THREE.Vector3().crossVectors(tan, n).normalize();
    }

    let prevRing = -1;
    for (let i = 0; i < sampled.length; i++) {
      const f = sampled[i];
      const subFrame: TransportFrame = {
        ...f,
        position: localPositions[i],
        tangent: localTangents[i],
        normal: localNormals[i],
        binormal: localBinormals[i],
        radius: Math.max(1e-4, f.radius * subRadiusFactor),
      };
      const op = computePointOpacity(f.pressure, f.t, opacityInfluence, !isClosed);
      const rgb = colorSampler.sample(f.t, s * 197 + i);
      const u = f.arcLength / uvScale;
      const ring = emitTubeRing(sink, subFrame, 'round', strandSides, 1, 0, 0, u, op, rgb);
      if (i > 0) {
        stitchTubeRings(sink, prevRing, ring, strandSides);
      }
      prevRing = ring;
    }

    if (isClosed) {
      continue;
    }

    // Close start and end caps for each sub-tube strand with dedicated axial normals
    const first = sampled[0];
    const firstOp = computePointOpacity(first.pressure, first.t, opacityInfluence, true);
    const firstRgb = colorSampler.sample(first.t, s * 197);
    const firstRadius = Math.max(1e-4, first.radius * subRadiusFactor);
    const startTan = localTangents[0];
    const startNorm = localNormals[0];
    const startBinorm = localBinormals[0];
    const startPos = localPositions[0];
    const startPole = sink.pushVertex(
      startPos.x,
      startPos.y,
      startPos.z,
      -startTan.x,
      -startTan.y,
      -startTan.z,
      0,
      0.5,
      firstOp,
      firstRgb[0],
      firstRgb[1],
      firstRgb[2],
    );
    const startCapRing = sink.vertexCount;
    for (let k = 0; k <= strandSides; k++) {
      const v = k / strandSides;
      const theta = v * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      sink.pushVertex(
        startPos.x + (startNorm.x * ct + startBinorm.x * st) * firstRadius,
        startPos.y + (startNorm.y * ct + startBinorm.y * st) * firstRadius,
        startPos.z + (startNorm.z * ct + startBinorm.z * st) * firstRadius,
        -startTan.x,
        -startTan.y,
        -startTan.z,
        0,
        v,
        firstOp,
        firstRgb[0],
        firstRgb[1],
        firstRgb[2],
      );
    }
    for (let k = 0; k < strandSides; k++) {
      sink.pushTriangle(startPole, startCapRing + k + 1, startCapRing + k);
    }

    const lastIdx = sampled.length - 1;
    const last = sampled[lastIdx];
    const lastOp = computePointOpacity(last.pressure, last.t, opacityInfluence, true);
    const lastRgb = colorSampler.sample(last.t, s * 197 + lastIdx);
    const lastRadius = Math.max(1e-4, last.radius * subRadiusFactor);
    const endTan = localTangents[lastIdx];
    const endNorm = localNormals[lastIdx];
    const endBinorm = localBinormals[lastIdx];
    const endPos = localPositions[lastIdx];
    const endU = last.arcLength / uvScale;
    const endPole = sink.pushVertex(
      endPos.x,
      endPos.y,
      endPos.z,
      endTan.x,
      endTan.y,
      endTan.z,
      endU,
      0.5,
      lastOp,
      lastRgb[0],
      lastRgb[1],
      lastRgb[2],
    );
    const endCapRing = sink.vertexCount;
    for (let k = 0; k <= strandSides; k++) {
      const v = k / strandSides;
      const theta = v * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      sink.pushVertex(
        endPos.x + (endNorm.x * ct + endBinorm.x * st) * lastRadius,
        endPos.y + (endNorm.y * ct + endBinorm.y * st) * lastRadius,
        endPos.z + (endNorm.z * ct + endBinorm.z * st) * lastRadius,
        endTan.x,
        endTan.y,
        endTan.z,
        endU,
        v,
        lastOp,
        lastRgb[0],
        lastRgb[1],
        lastRgb[2],
      );
    }
    for (let k = 0; k < strandSides; k++) {
      sink.pushTriangle(endCapRing + k, endCapRing + k + 1, endPole);
    }
  }
}

function emitChordFilament(
  sink: GeometrySink,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  guideN: THREE.Vector3,
  halfWidth: number,
  opacity: number,
  rgb0: readonly [number, number, number],
  rgb1: readonly [number, number, number],
  uSpan: number,
): void {
  const dir = p1.clone().sub(p0);
  const len = dir.length();
  if (len < 1e-5) return;
  dir.divideScalar(len);
  const n = guideN.clone().normalize();
  const side = new THREE.Vector3().crossVectors(dir, n);
  if (side.lengthSq() < 1e-8) {
    const ref = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    side.crossVectors(ref, n);
  }
  side.normalize();
  const lift = SURFACE_BIAS * 1.25;

  const i0 = sink.pushVertex(
    p0.x - side.x * halfWidth + n.x * lift,
    p0.y - side.y * halfWidth + n.y * lift,
    p0.z - side.z * halfWidth + n.z * lift,
    n.x,
    n.y,
    n.z,
    0,
    0,
    opacity,
    rgb0[0],
    rgb0[1],
    rgb0[2],
  );
  const i1 = sink.pushVertex(
    p0.x + side.x * halfWidth + n.x * lift,
    p0.y + side.y * halfWidth + n.y * lift,
    p0.z + side.z * halfWidth + n.z * lift,
    n.x,
    n.y,
    n.z,
    0,
    1,
    opacity,
    rgb0[0],
    rgb0[1],
    rgb0[2],
  );
  const i2 = sink.pushVertex(
    p1.x - side.x * halfWidth + n.x * lift,
    p1.y - side.y * halfWidth + n.y * lift,
    p1.z - side.z * halfWidth + n.z * lift,
    n.x,
    n.y,
    n.z,
    uSpan,
    0,
    opacity,
    rgb1[0],
    rgb1[1],
    rgb1[2],
  );
  const i3 = sink.pushVertex(
    p1.x + side.x * halfWidth + n.x * lift,
    p1.y + side.y * halfWidth + n.y * lift,
    p1.z + side.z * halfWidth + n.z * lift,
    n.x,
    n.y,
    n.z,
    uSpan,
    1,
    opacity,
    rgb1[0],
    rgb1[1],
    rgb1[2],
  );

  sink.pushTriangle(i0, i1, i2);
  sink.pushTriangle(i1, i3, i2);
}

function buildHarmonyWeb(
  sink: GeometrySink,
  strokeId: string,
  frames: TransportFrame[],
  guideNormals: THREE.Vector3[],
  preset: BrushPreset,
  baseRadius: number,
  colorSampler: ColorSampler,
): void {
  const rng = createMulberry32(hashStringFNV1a(strokeId || 'gurat-harmony-web'));
  const webDensity = clampRange(preset.webDensity ?? 0.55, 0.1, 1.0);
  const webReach = clampRange(preset.webReach ?? 0.65, 0.1, 1.2);
  const opacityInfluence = preset.pressureOpacityInfluence ?? 0;

  // 1. Sleek core stroke ribbon so the primary drawn curve always reads clearly
  buildRibbon(sink, frames, guideNormals, preset, baseRadius * 0.62, 2, 3.5, colorSampler);

  if (frames.length === 1) {
    const f = frames[0];
    const n = guideNormals[0];
    const op = computePointOpacity(f.pressure, 0.5, opacityInfluence, false);
    const spokeCount = Math.max(4, Math.round(4 + webDensity * 8));
    const reach = Math.max(baseRadius * 1.4, f.radius * (1.2 + webReach));
    const side = new THREE.Vector3().crossVectors(f.tangent, n);
    if (side.lengthSq() < 1e-8) side.copy(f.binormal);
    side.normalize();
    const ortho = new THREE.Vector3().crossVectors(n, side).normalize();
    for (let s = 0; s < spokeCount; s++) {
      const a0 = (s / spokeCount) * Math.PI * 2;
      const a1 = a0 + 0.55 + rng() * 0.9;
      const p0 = f.position
        .clone()
        .addScaledVector(side, Math.cos(a0) * reach * 0.65)
        .addScaledVector(ortho, Math.sin(a0) * reach * 0.65);
      const p1 = f.position
        .clone()
        .addScaledVector(side, Math.cos(a1) * reach)
        .addScaledVector(ortho, Math.sin(a1) * reach);
      emitChordFilament(
        sink,
        p0,
        p1,
        n,
        Math.max(1e-4, baseRadius * 0.06),
        op * 0.55,
        colorSampler.sample(0.3, s),
        colorSampler.sample(0.7, s + 1),
        1,
      );
    }
    return;
  }

  // 2. Organic chordal cross-web filaments linking non-adjacent curve points within reach
  const reachDist = Math.max(baseRadius * 3.5, baseRadius * 14 * webReach);
  const reachSq = reachDist * reachDist;
  const maxChords = Math.max(16, Math.round(MAX_HARMONY_CHORDS * webDensity));
  const uvScale = Math.max(baseRadius * 3.0, 1e-4);
  let emitted = 0;

  // First pass: true cross-proximity chords between distant non-adjacent samples (loops, S-curves)
  const sampleStride = Math.max(1, Math.floor(frames.length / 44));
  for (let i = 0; i < frames.length && emitted < maxChords; i += sampleStride) {
    const fi = frames[i];
    for (let j = i + 3; j < frames.length && emitted < maxChords; j += sampleStride) {
      const fj = frames[j];
      const dx = fj.position.x - fi.position.x;
      const dy = fj.position.y - fi.position.y;
      const dz = fj.position.z - fi.position.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > reachSq || dSq < 1e-6) continue;
      if (rng() > webDensity * 0.85) continue;

      const dist = Math.sqrt(dSq);
      const proximity = 1 - dist / reachDist;
      const avgN = guideNormals[i].clone().add(guideNormals[j]);
      if (avgN.lengthSq() < 1e-8) avgN.copy(guideNormals[i]);
      else avgN.normalize();
      const baseOp = computePointOpacity(
        (fi.pressure + fj.pressure) * 0.5,
        (fi.t + fj.t) * 0.5,
        opacityInfluence,
        true,
      );
      const halfW = Math.max(1e-4, baseRadius * (0.04 + 0.05 * rng()));
      emitChordFilament(
        sink,
        fi.position,
        fj.position,
        avgN,
        halfW,
        baseOp * (0.28 + 0.42 * proximity),
        colorSampler.sample(fi.t, i),
        colorSampler.sample(fj.t, j),
        Math.max(0.5, dist / uvScale),
      );
      emitted++;
    }
  }

  // Second pass: subtle organic Harmony shortcut chords so even straight strokes show rich sketch webbing
  const shortcutTarget = Math.min(maxChords, emitted + Math.max(12, Math.round(36 * webDensity)));
  for (let k = 0; k < shortcutTarget * 2 && emitted < shortcutTarget; k++) {
    const i = Math.floor(rng() * Math.max(1, frames.length - 3));
    const maxSkip = Math.min(frames.length - 1 - i, Math.max(4, Math.round(6 + webReach * 12)));
    const skip = Math.max(2, Math.min(maxSkip, 2 + Math.floor(rng() * maxSkip)));
    const j = Math.min(frames.length - 1, i + skip);
    const fi = frames[i];
    const fj = frames[j];
    const sideI = new THREE.Vector3().crossVectors(fi.tangent, guideNormals[i]);
    if (sideI.lengthSq() < 1e-8) sideI.copy(fi.binormal);
    else sideI.normalize();
    const sideJ = new THREE.Vector3().crossVectors(fj.tangent, guideNormals[j]);
    if (sideJ.lengthSq() < 1e-8) sideJ.copy(fj.binormal);
    else sideJ.normalize();
    const offsetScale = baseRadius * (0.55 + webReach * 1.15);
    const p0 = fi.position.clone().addScaledVector(sideI, (rng() * 2 - 1) * offsetScale);
    const p1 = fj.position.clone().addScaledVector(sideJ, (rng() * 2 - 1) * offsetScale);
    const dist = p0.distanceTo(p1);
    const avgN = guideNormals[i].clone().add(guideNormals[j]);
    if (avgN.lengthSq() < 1e-8) avgN.copy(guideNormals[i]);
    else avgN.normalize();
    const baseOp = computePointOpacity(
      (fi.pressure + fj.pressure) * 0.5,
      (fi.t + fj.t) * 0.5,
      opacityInfluence,
      true,
    );
    emitChordFilament(
      sink,
      p0,
      p1,
      avgN,
      Math.max(1e-4, baseRadius * (0.04 + 0.045 * rng())),
      baseOp * (0.3 + 0.35 * rng()),
      colorSampler.sample(fi.t, i + k),
      colorSampler.sample(fj.t, j + k),
      Math.max(0.5, dist / uvScale),
    );
    emitted++;
  }
}

function populateSink(
  sink: GeometrySink,
  stroke: StrokeData,
  preset?: BrushPreset,
  isPreview = false,
  layout?: PaintLayout,
): boolean {
  if (stroke.points.length === 0) {
    return false;
  }

  const basePreset = preset ?? getBrushPreset(stroke.brushId);
  const {
    preset: resolvedPreset,
    isFlatOverride,
    isVolumetricOverride,
  } = resolveBrushPresetForDimension(basePreset, stroke.dimensionMode);
  const baseRadius = Math.max(
    1e-4,
    Number.isFinite(stroke.size) ? Math.abs(stroke.size) : resolvedPreset.defaultSize,
  );
  const subdivisions =
    resolvedPreset.builder === 'tube' ||
    resolvedPreset.builder === 'bevel-ribbon' ||
    resolvedPreset.builder === 'hull-sculpt' ||
    resolvedPreset.builder === 'architectural-extrude' ||
    resolvedPreset.builder === 'twisted-braid'
      ? 4
      : 3;
  const resampled = resampleStrokePoints(stroke.points, subdivisions);
  const frames = computeParallelTransportFrames(
    resampled,
    baseRadius,
    resolvedPreset.taperStart,
    resolvedPreset.taperEnd,
    resolvedPreset.pressureSizeInfluence ?? 0.65,
    resolvedPreset.pressureCurve ?? 1.0,
    resolvedPreset.tiltSizeInfluence ?? 0,
  );
  if (frames.length === 0) {
    return false;
  }

  const guideNormals = resolveGuideNormals(resampled, frames);
  const colorSampler = createColorSampler(stroke, resolvedPreset);
  if (layout) {
    const trace = traceRows(stroke.points,layout);
    const sample = colorSampler.sample;
    colorSampler.sample = (t, seed) => {
      trace(sink.vertexCount,t);
      return sample(t,seed);
    };
  }
  const closed = isClosedStrokeLoop(resampled);

  switch (resolvedPreset.builder) {
    case 'ribbon':
      buildRibbon(sink, frames, guideNormals, resolvedPreset, baseRadius, 2, 4, colorSampler, closed);
      break;
    case 'textured-ribbon':
      buildRibbon(
        sink,
        frames,
        guideNormals,
        resolvedPreset,
        baseRadius * 1.12,
        3,
        3.5,
        colorSampler,
        closed,
      );
      break;
    case 'tube':
      buildTube(sink, frames, resolvedPreset, baseRadius, colorSampler, closed);
      break;
    case 'scatter':
      buildScatter(
        sink,
        stroke.id,
        frames,
        guideNormals,
        resolvedPreset,
        baseRadius,
        colorSampler,
        isFlatOverride,
      );
      break;
    case 'multi-bristle':
      buildMultiBristle(
        sink,
        stroke.id,
        frames,
        guideNormals,
        resolvedPreset,
        baseRadius,
        colorSampler,
        closed,
        isVolumetricOverride,
      );
      break;
    case 'bevel-ribbon':
      buildBevelRibbon(sink, frames, guideNormals, resolvedPreset, baseRadius, colorSampler, closed);
      break;
    case 'chain-stamp':
      buildChainStamp(
        sink,
        stroke.id,
        frames,
        guideNormals,
        resolvedPreset,
        baseRadius,
        colorSampler,
        isFlatOverride,
      );
      break;
    case 'volumetric-cluster':
      buildVolumetricCluster(sink, stroke.id, frames, guideNormals, resolvedPreset, baseRadius, colorSampler);
      break;
    case 'hull-sculpt':
      buildHullSculpt(sink, frames, guideNormals, resolvedPreset, baseRadius, colorSampler, closed);
      break;
    case 'twisted-braid':
      buildTwistedBraid(sink, frames, resolvedPreset, baseRadius, colorSampler, isPreview, closed);
      break;
    case 'harmony-web':
      buildHarmonyWeb(sink, stroke.id, frames, guideNormals, resolvedPreset, baseRadius, colorSampler);
      break;
    case 'architectural-extrude':
      buildArchitecturalExtrude(sink, frames, resolvedPreset, baseRadius, colorSampler, closed);
      break;
  }

  return colorSampler.active;
}

function computeActiveBounds(
  positions: Float32Array,
  vertexCount: number,
  targetBox: THREE.Box3,
  targetSphere: THREE.Sphere,
): void {
  if (vertexCount === 0) {
    targetBox.makeEmpty();
    targetSphere.center.set(0, 0, 0);
    targetSphere.radius = 0;
    return;
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const x = positions[o];
    const y = positions[o + 1];
    const z = positions[o + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  targetBox.min.set(minX, minY, minZ);
  targetBox.max.set(maxX, maxY, maxZ);
  targetBox.getBoundingSphere(targetSphere);
}

export function buildStrokeGeometry(
  stroke: StrokeData,
  preset?: BrushPreset,
): THREE.BufferGeometry {
  const sink = new GrowableGeometrySink(256, 768);
  const layout: PaintLayout | undefined = stroke.points[0]?.vectorAnchor ? {anchors:[], rows:[]} : undefined;
  const hasColorDynamics = populateSink(sink, stroke, preset, false, layout);

  const vCount = sink.vertexCount;
  const iCount = sink.indexCount;
  const geometry = new THREE.BufferGeometry();

  const positions = sink.positions.slice(0, vCount * 3);
  const normals = sink.normals.slice(0, vCount * 3);
  const uvs = sink.uvs.slice(0, vCount * 2);
  const opacities = sink.opacities.slice(0, vCount);
  const colors = sink.colors.slice(0, vCount * 3);
  const indices =
    vCount <= 65535
      ? Uint16Array.from(sink.indices.subarray(0, iCount))
      : sink.indices.slice(0, iCount);

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.userData.guratHasPointColor = hasColorDynamics;
  if (layout?.rows.length && layout.rows.at(-1)![0] < vCount) geometry.userData.paintLayout = layout;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return geometry;
}

export class DynamicStrokeBuffer {
  readonly geometry: THREE.BufferGeometry;
  private readonly sink: GrowableGeometrySink;
  private positionAttr: THREE.BufferAttribute;
  private normalAttr: THREE.BufferAttribute;
  private uvAttr: THREE.BufferAttribute;
  private opacityAttr: THREE.BufferAttribute;
  private colorAttr: THREE.BufferAttribute;
  private indexAttr: THREE.BufferAttribute;
  private readonly boundsBox = new THREE.Box3();
  private readonly boundsSphere = new THREE.Sphere();

  constructor(initialMaxVertices = 4096, initialMaxIndices = 12288) {
    this.sink = new GrowableGeometrySink(initialMaxVertices, initialMaxIndices);
    this.geometry = new THREE.BufferGeometry();

    this.positionAttr = new THREE.BufferAttribute(this.sink.positions, 3);
    this.normalAttr = new THREE.BufferAttribute(this.sink.normals, 3);
    this.uvAttr = new THREE.BufferAttribute(this.sink.uvs, 2);
    this.opacityAttr = new THREE.BufferAttribute(this.sink.opacities, 1);
    this.colorAttr = new THREE.BufferAttribute(this.sink.colors, 3);
    this.indexAttr = new THREE.BufferAttribute(this.sink.indices, 1);

    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.normalAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr.setUsage(THREE.DynamicDrawUsage);
    this.opacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.indexAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.positionAttr);
    this.geometry.setAttribute('normal', this.normalAttr);
    this.geometry.setAttribute('uv', this.uvAttr);
    this.geometry.setAttribute('aOpacity', this.opacityAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setIndex(this.indexAttr);
    this.geometry.setDrawRange(0, 0);
    this.geometry.userData.guratHasPointColor = false;
    this.geometry.boundingBox = this.boundsBox;
    this.geometry.boundingSphere = this.boundsSphere;
  }

  update(stroke: StrokeData, preset?: BrushPreset): void {
    this.sink.reset();
    const hasColorDynamics = populateSink(this.sink, stroke, preset, true);
    this.geometry.userData.guratHasPointColor = hasColorDynamics;

    const vCount = this.sink.vertexCount;
    const iCount = this.sink.indexCount;

    if (this.sink.resized) {
      if (this.positionAttr.array !== this.sink.positions) {
        this.positionAttr = new THREE.BufferAttribute(this.sink.positions, 3);
        this.normalAttr = new THREE.BufferAttribute(this.sink.normals, 3);
        this.uvAttr = new THREE.BufferAttribute(this.sink.uvs, 2);
        this.opacityAttr = new THREE.BufferAttribute(this.sink.opacities, 1);
        this.colorAttr = new THREE.BufferAttribute(this.sink.colors, 3);
        this.positionAttr.setUsage(THREE.DynamicDrawUsage);
        this.normalAttr.setUsage(THREE.DynamicDrawUsage);
        this.uvAttr.setUsage(THREE.DynamicDrawUsage);
        this.opacityAttr.setUsage(THREE.DynamicDrawUsage);
        this.colorAttr.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setAttribute('position', this.positionAttr);
        this.geometry.setAttribute('normal', this.normalAttr);
        this.geometry.setAttribute('uv', this.uvAttr);
        this.geometry.setAttribute('aOpacity', this.opacityAttr);
        this.geometry.setAttribute('aColor', this.colorAttr);
      }
      if (this.indexAttr.array !== this.sink.indices) {
        this.indexAttr = new THREE.BufferAttribute(this.sink.indices, 1);
        this.indexAttr.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setIndex(this.indexAttr);
      }
    }

    if (vCount > 0) {
      this.positionAttr.clearUpdateRanges();
      this.positionAttr.addUpdateRange(0, vCount * 3);
      this.positionAttr.needsUpdate = true;

      this.normalAttr.clearUpdateRanges();
      this.normalAttr.addUpdateRange(0, vCount * 3);
      this.normalAttr.needsUpdate = true;

      this.uvAttr.clearUpdateRanges();
      this.uvAttr.addUpdateRange(0, vCount * 2);
      this.uvAttr.needsUpdate = true;

      this.opacityAttr.clearUpdateRanges();
      this.opacityAttr.addUpdateRange(0, vCount);
      this.opacityAttr.needsUpdate = true;

      this.colorAttr.clearUpdateRanges();
      this.colorAttr.addUpdateRange(0, vCount * 3);
      this.colorAttr.needsUpdate = true;
    }

    if (iCount > 0) {
      this.indexAttr.clearUpdateRanges();
      this.indexAttr.addUpdateRange(0, iCount);
      this.indexAttr.needsUpdate = true;
    }

    this.geometry.setDrawRange(0, iCount);
    computeActiveBounds(this.sink.positions, vCount, this.boundsBox, this.boundsSphere);
  }

  reset(): void {
    this.sink.reset();
    this.geometry.userData.guratHasPointColor = false;
    this.geometry.setDrawRange(0, 0);
    this.boundsBox.makeEmpty();
    this.boundsSphere.center.set(0, 0, 0);
    this.boundsSphere.radius = 0;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
