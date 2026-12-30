import * as THREE from 'three';
import {
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  SAFE_CUSTOM_TIP_DATA_URL,
  type GrainTextureId,
} from '../core/types';

export type { GrainTextureId } from '../core/types';

const STAMP_TEXTURES: ReadonlySet<GrainTextureId> = new Set<GrainTextureId>([
  'leaf',
  'spray',
  'dot',
]);

const GRAIN_SEEDS: Readonly<Record<GrainTextureId, number>> = {
  solid: 101,
  pencil: 202,
  charcoal: 303,
  gouache: 404,
  watercolor: 505,
  bristle: 606,
  leaf: 707,
  spray: 808,
  dot: 909,
  pastel: 1013,
  chalk: 1117,
  'ink-wash': 1223,
  sponge: 1327,
  hatch: 1433,
  fur: 1543,
  cloud: 1657,
};

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / denom);
  return t * t * (3 - 2 * t);
}

function hash2DPeriodic(
  ix: number,
  iy: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const px = ((ix % periodX) + periodX) % periodX;
  const py = periodY > 0 ? ((iy % periodY) + periodY) % periodY : iy;
  let h = Math.imul(px, 374761393) ^ Math.imul(py, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(
  u: number,
  v: number,
  freqX: number,
  freqY: number,
  seed: number,
  wrapY = false,
): number {
  const x = u * freqX;
  const y = v * freqY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const periodX = Math.max(1, Math.round(freqX));
  const periodY = wrapY ? Math.max(1, Math.round(freqY)) : 0;

  const n00 = hash2DPeriodic(x0, y0, periodX, periodY, seed);
  const n10 = hash2DPeriodic(x0 + 1, y0, periodX, periodY, seed);
  const n01 = hash2DPeriodic(x0, y0 + 1, periodX, periodY, seed);
  const n11 = hash2DPeriodic(x0 + 1, y0 + 1, periodX, periodY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves: number,
  seed: number,
  wrapY = false,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;

  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicValueNoise(u, v, fx, fy, seed + o * 97, wrapY);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }

  return norm > 0 ? sum / norm : 0;
}

function writeAlphaPixel(data: Uint8Array, index: number, alpha: number): void {
  const o = index * 4;
  // Pure white RGB prevents dark bilinear fringes on alpha-masked and cutout edges
  data[o] = 255;
  data[o + 1] = 255;
  data[o + 2] = 255;
  data[o + 3] = Math.round(clamp01(alpha) * 255);
}

function fillSolid(data: Uint8Array, size: number): void {
  const count = size * size;
  for (let i = 0; i < count; i++) {
    writeAlphaPixel(data, i, 1);
  }
}

function fillPencil(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const band = smoothstep(0.02, 0.24, edgeDist);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const tooth = periodicFbm(u, v, 10, 18, 3, seed);
      const streak = periodicValueNoise(u, v, 4, 28, seed + 41);
      const micro = rng();
      const raw = tooth * 0.58 + streak * 0.28 + micro * 0.14;
      const grain = smoothstep(0.24, 0.72, raw);
      const alpha = band * (0.18 + 0.82 * grain) * 0.92;
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillCharcoal(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const edgeNoise = periodicFbm(u, v, 6, 8, 3, seed + 17);
      const raggedBand = smoothstep(0.08 + edgeNoise * 0.16, 0.28 + edgeNoise * 0.12, edgeDist);
      const coarse = periodicFbm(u, v, 8, 12, 3, seed + 59);
      const specks = rng();
      const crumble = smoothstep(0.26, 0.66, coarse * 0.78 + specks * 0.22);
      const alpha = raggedBand * (0.12 + 0.88 * crumble);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillGouache(data: Uint8Array, size: number, seed: number): void {
  // Seamlessly tileable in both U and V so wrapped tubes (impasto-oil) have no slit,
  // with subtle neutral paint-tooth RGB modulation and high opaque alpha (>= 0.92).
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const body = periodicFbm(u, v, 4, 12, 3, seed + 37, true);
      const ridge = periodicValueNoise(u, v, 3, 24, seed + 71, true);
      const tooth = smoothstep(0.18, 0.82, body * 0.62 + ridge * 0.38);
      const lum = Math.round((0.84 + 0.16 * tooth) * 255);
      const alpha = Math.round((0.92 + 0.08 * tooth) * 255);
      const o = (y * size + x) * 4;
      data[o] = lum;
      data[o + 1] = lum;
      data[o + 2] = lum;
      data[o + 3] = alpha;
    }
  }
}

function fillWatercolor(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = (periodicFbm(u, v, 4, 4, 3, seed + 19) - 0.5) * 0.14;
      const d = edgeDist + warp;
      const softFade = smoothstep(0.02, 0.26, d);
      const bloomRim =
        smoothstep(0.06, 0.18, d) * (1 - smoothstep(0.18, 0.34, d)) * 0.26;
      const wash = periodicFbm(u, v, 4, 6, 3, seed + 83);
      const body = 0.42 + 0.42 * wash + bloomRim;
      writeAlphaPixel(data, y * size + x, softFade * Math.min(0.95, body));
    }
  }
}

function fillBristle(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const strandCount = 16;
  const strandWeights = new Float32Array(strandCount);
  const strandPhases = new Float32Array(strandCount);
  for (let s = 0; s < strandCount; s++) {
    strandWeights[s] = 0.45 + 0.55 * rng();
    strandPhases[s] = rng() * Math.PI * 2;
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const outerFade = smoothstep(0.03, 0.17, edgeDist);
    const strandPos = v * strandCount;
    const strandIdx = Math.min(strandCount - 1, Math.floor(strandPos));
    const localF = strandPos - Math.floor(strandPos);
    const profile = 1 - Math.abs(localF * 2 - 1);
    const hair = smoothstep(0.16, 0.72, profile) * strandWeights[strandIdx];
    const phase = strandPhases[strandIdx];

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const drag = periodicFbm(u, v, 3, 18, 3, seed + 29);
      const skipWave = 0.65 + 0.35 * Math.sin(u * Math.PI * 2 * 2 + phase);
      const alpha = outerFade * hair * smoothstep(0.22, 0.74, drag * 0.78 + skipWave * 0.22);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillLeaf(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const wobblePhase = rng() * Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      // Tapered lanceolate silhouette spanning u in [0.12, 0.88] with clean border padding
      const t = (u - 0.12) / 0.76;
      if (t <= 0 || t >= 1) {
        writeAlphaPixel(data, y * size + x, 0);
        continue;
      }

      const curve = Math.sin(t * Math.PI) * 0.025;
      const widthBase = Math.sin(t * Math.PI) * Math.pow(1 - t * 0.42, 0.62) * 0.28;
      const serration = 1 + 0.055 * Math.sin(t * Math.PI * 10 + wobblePhase);
      const halfWidth = Math.max(0.001, widthBase * serration);
      const dy = Math.abs(v - (0.5 + curve));

      const edge = 1 - smoothstep(halfWidth - 0.022, halfWidth + 0.014, dy);
      const midrib = 1 - smoothstep(0.0, 0.022, dy);
      const veinCoord = Math.abs(Math.sin((t - dy * 1.4) * Math.PI * 7));
      const veins = (1 - smoothstep(0.0, 0.16, veinCoord)) * 0.12;
      const texture = 0.88 + 0.12 * periodicValueNoise(u, v, 8, 8, seed + 5);

      const alpha = edge * Math.min(1, 0.84 * texture + midrib * 0.18 + veins);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillSpray(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const alphaBuffer = new Float32Array(size * size);

  // Subtle central aerosol mist well inside stamp border
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dist = Math.hypot(dx, dy);
      alphaBuffer[y * size + x] = (1 - smoothstep(0.04, 0.34, dist)) * 0.24;
    }
  }

  const dropletCount = 96;
  const maxCenterDist = 0.37;
  for (let i = 0; i < dropletCount; i++) {
    const angle = rng() * Math.PI * 2;
    const radial = Math.pow(rng(), 0.72) * maxCenterDist;
    const cx = 0.5 + Math.cos(angle) * radial;
    const cy = 0.5 + Math.sin(angle) * radial;
    const r = (0.008 + Math.pow(rng(), 2.2) * 0.042) * (1 - 0.35 * (radial / maxCenterDist));
    const clampedR = Math.min(r, 0.44 - radial);
    if (clampedR <= 0.004) continue;

    const strength = 0.5 + 0.5 * rng();
    const minX = Math.max(1, Math.floor((cx - clampedR) * size));
    const maxX = Math.min(size - 2, Math.ceil((cx + clampedR) * size));
    const minY = Math.max(1, Math.floor((cy - clampedR) * size));
    const maxY = Math.min(size - 2, Math.ceil((cy + clampedR) * size));

    for (let y = minY; y <= maxY; y++) {
      const py = (y + 0.5) / size;
      for (let x = minX; x <= maxX; x++) {
        const px = (x + 0.5) / size;
        const d = Math.hypot(px - cx, py - cy);
        if (d < clampedR) {
          const drop = (1 - smoothstep(clampedR * 0.52, clampedR, d)) * strength;
          const idx = y * size + x;
          alphaBuffer[idx] = Math.max(alphaBuffer[idx], drop);
        }
      }
    }
  }

  // Enforce clean transparent border for ClampToEdgeWrapping
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const isBorder = x === 0 || x === size - 1 || y === 0 || y === size - 1;
      const a = isBorder ? 0 : alphaBuffer[y * size + x];
      writeAlphaPixel(data, y * size + x, a);
    }
  }
}

function fillDot(data: Uint8Array, size: number): void {
  // Generous transparent padding around a centered circular dot so dotted-stipple (spacing 1.35) never clips
  const innerRadius = 0.25;
  const outerRadius = 0.31;

  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dist = Math.hypot(dx, dy);
      const alpha = 1 - smoothstep(innerRadius, outerRadius, dist);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillPastel(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const band = smoothstep(0.03, 0.22, edgeDist);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const velvet = periodicFbm(u, v, 6, 10, 3, seed + 11, true);
      const fibers = periodicValueNoise(u, v, 5, 32, seed + 53, true);
      const powder = rng();
      const grain = smoothstep(0.2, 0.78, velvet * 0.55 + fibers * 0.25 + powder * 0.2);
      const alpha = band * (0.28 + 0.68 * grain);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillChalk(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const chip = periodicFbm(u, v, 10, 14, 3, seed + 13, true);
      const edgeNoise = (chip - 0.5) * 0.16;
      const band = smoothstep(0.05 + edgeNoise, 0.19 + edgeNoise, edgeDist);
      const coarse = periodicFbm(u, v, 16, 20, 3, seed + 61, true);
      const dust = rng();
      const grit = smoothstep(0.38, 0.72, coarse * 0.72 + dust * 0.28);
      const alpha = band * (0.04 + 0.94 * grit);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillInkWash(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const billow = periodicFbm(u, v, 3, 5, 4, seed + 23, true);
      const warp = (billow - 0.5) * 0.18;
      const d = edgeDist + warp;
      const fade = smoothstep(0.01, 0.2, d);
      const darkRim = smoothstep(0.04, 0.15, d) * (1 - smoothstep(0.15, 0.29, d)) * 0.34;
      const mottle = periodicFbm(u, v, 7, 9, 3, seed + 89, true);
      const alpha = fade * Math.min(0.96, 0.34 + 0.44 * mottle + darkRim);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillSponge(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const poreCount = 46;
  const pores: Array<{ u: number; v: number; r: number; depth: number }> = [];
  for (let i = 0; i < poreCount; i++) {
    pores.push({
      u: rng(),
      v: rng(),
      r: 0.04 + rng() * 0.085,
      depth: 0.55 + rng() * 0.45,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const bodyNoise = periodicFbm(u, v, 6, 6, 3, seed + 31, true);
      let density = 0.72 + 0.28 * bodyNoise;

      for (let p = 0; p < pores.length; p++) {
        const pore = pores[p];
        let du = Math.abs(u - pore.u);
        let dv = Math.abs(v - pore.v);
        if (du > 0.5) du = 1 - du;
        if (dv > 0.5) dv = 1 - dv;
        const dist = Math.hypot(du, dv);
        if (dist < pore.r) {
          const cavity = 1 - smoothstep(pore.r * 0.35, pore.r, dist);
          density -= cavity * pore.depth * 0.88;
        }
      }

      const alpha = smoothstep(0.14, 0.62, density);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillHatch(data: Uint8Array, size: number, seed: number): void {
  const lineFreq = 10;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const outerFade = smoothstep(0.02, 0.14, edgeDist);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wobble = (periodicValueNoise(u, v, 4, 8, seed + 47, true) - 0.5) * 0.18;
      const phase = (u + v + wobble) * lineFreq;
      const distToLine = Math.abs((phase - Math.floor(phase)) - 0.5);
      const stroke = 1 - smoothstep(0.11, 0.2, distToLine);
      const inkBreak = 0.7 + 0.3 * periodicFbm(u, v, 8, 12, 2, seed + 79, true);
      writeAlphaPixel(data, y * size + x, outerFade * stroke * inkBreak);
    }
  }
}

function fillFur(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const strandCount = 28;
  const weights = new Float32Array(strandCount);
  const drifts = new Float32Array(strandCount);
  for (let s = 0; s < strandCount; s++) {
    weights[s] = 0.5 + 0.5 * rng();
    drifts[s] = (rng() - 0.5) * 0.35;
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const envelope = smoothstep(0.02, 0.24, edgeDist);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wave = Math.sin(u * Math.PI * 2) * 0.035;
      const shiftedV = v + wave;
      const strandPos = ((shiftedV % 1) + 1) % 1 * strandCount;
      const idx = Math.min(strandCount - 1, Math.floor(strandPos));
      const local = strandPos - Math.floor(strandPos);
      const taper = 0.55 + 0.45 * Math.sin((u + drifts[idx]) * Math.PI * 2);
      const ridge = 1 - Math.abs(local * 2 - 1);
      const hair = smoothstep(0.28, 0.85, ridge) * weights[idx] * Math.max(0.25, taper);
      const softUndercoat = 0.16 * periodicFbm(u, v, 6, 16, 2, seed + 97, true);
      writeAlphaPixel(data, y * size + x, envelope * Math.min(1, hair + softUndercoat));
    }
  }
}

function fillCloud(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  // Horizontally tileable cumulus cloud band across u in [0, 1) with gentle feathering at v = 0 and v = 1
  const lobes: Array<{ cu: number; cv: number; ru: number; rv: number; weight: number }> = [
    { cu: 0.18, cv: 0.5, ru: 0.28, rv: 0.34, weight: 0.9 },
    { cu: 0.5, cv: 0.46, ru: 0.28, rv: 0.36, weight: 0.96 },
    { cu: 0.82, cv: 0.53, ru: 0.28, rv: 0.34, weight: 0.88 },
  ];
  for (let i = 0; i < 9; i++) {
    lobes.push({
      cu: rng(),
      cv: 0.32 + rng() * 0.36,
      ru: 0.16 + rng() * 0.14,
      rv: 0.2 + rng() * 0.14,
      weight: 0.62 + rng() * 0.36,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let puff = 0;
      for (let i = 0; i < lobes.length; i++) {
        const lobe = lobes[i];
        let du = Math.abs(u - lobe.cu);
        if (du > 0.5) du = 1 - du;
        const dv = v - lobe.cv;
        const d = Math.hypot(du / lobe.ru, dv / lobe.rv);
        if (d < 1) {
          const val = (1 - smoothstep(0.0, 1.0, d)) * lobe.weight;
          puff = Math.max(puff, val);
        }
      }
      const billow = periodicFbm(u, v, 4, 4, 4, seed + 131, false);
      const wisp = periodicFbm(u, v, 8, 6, 3, seed + 193, false);
      const edgeWarp = (billow - 0.5) * 0.1;
      const edgeFade = smoothstep(0.02, 0.24, edgeDist + edgeWarp);
      const density = 0.4 + 0.35 * puff + 0.24 * (billow * 0.65 + wisp * 0.35);
      const alpha = edgeFade * Math.min(0.98, Math.max(0.35, density));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

export function isValidCustomTipDataUrl(dataUrl: string): boolean {
  return (
    typeof dataUrl === 'string' &&
    dataUrl.length > 0 &&
    dataUrl.length <= MAX_CUSTOM_TIP_DATA_URL_LENGTH &&
    SAFE_CUSTOM_TIP_DATA_URL.test(dataUrl)
  );
}

export class BrushTextureFactory {
  private readonly size: number;
  private readonly cache = new Map<GrainTextureId, THREE.DataTexture>();
  private readonly customTipCache = new Map<string, THREE.Texture>();

  constructor(size = 128) {
    this.size = Number.isFinite(size) ? Math.max(16, Math.floor(size)) : 128;
  }

  getTexture(id: GrainTextureId): THREE.DataTexture {
    const cached = this.cache.get(id);
    if (cached) {
      return cached;
    }

    const size = this.size;
    const data = new Uint8Array(size * size * 4);
    const seed = GRAIN_SEEDS[id] ?? 101;

    switch (id) {
      case 'solid':
        fillSolid(data, size);
        break;
      case 'pencil':
        fillPencil(data, size, seed);
        break;
      case 'charcoal':
        fillCharcoal(data, size, seed);
        break;
      case 'gouache':
        fillGouache(data, size, seed);
        break;
      case 'watercolor':
        fillWatercolor(data, size, seed);
        break;
      case 'bristle':
        fillBristle(data, size, seed);
        break;
      case 'leaf':
        fillLeaf(data, size, seed);
        break;
      case 'spray':
        fillSpray(data, size, seed);
        break;
      case 'dot':
        fillDot(data, size);
        break;
      case 'pastel':
        fillPastel(data, size, seed);
        break;
      case 'chalk':
        fillChalk(data, size, seed);
        break;
      case 'ink-wash':
        fillInkWash(data, size, seed);
        break;
      case 'sponge':
        fillSponge(data, size, seed);
        break;
      case 'hatch':
        fillHatch(data, size, seed);
        break;
      case 'fur':
        fillFur(data, size, seed);
        break;
      case 'cloud':
        fillCloud(data, size, seed);
        break;
    }

    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    const wrap = STAMP_TEXTURES.has(id) ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    texture.wrapS = wrap;
    texture.wrapT = wrap;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;

    this.cache.set(id, texture);
    return texture;
  }

  getCustomTipTexture(dataUrl: string): THREE.Texture | null {
    if (!isValidCustomTipDataUrl(dataUrl)) {
      return null;
    }
    const cached = this.customTipCache.get(dataUrl);
    if (cached) {
      return cached;
    }

    const texture = new THREE.Texture();
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;

    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (this.customTipCache.get(dataUrl) !== texture) return;
        texture.image = img;
        texture.needsUpdate = true;
      };
      img.onerror = () => {
        if (this.customTipCache.get(dataUrl) === texture) {
          this.customTipCache.delete(dataUrl);
          texture.dispose();
        }
      };
      img.src = dataUrl;
    }

    this.customTipCache.set(dataUrl, texture);
    return texture;
  }

  dispose(): void {
    for (const texture of this.cache.values()) {
      texture.dispose();
    }
    this.cache.clear();
    for (const texture of this.customTipCache.values()) {
      texture.dispose();
    }
    this.customTipCache.clear();
  }
}
