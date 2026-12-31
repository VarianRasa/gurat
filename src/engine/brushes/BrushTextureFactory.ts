import * as THREE from 'three';
import {
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  SAFE_CUSTOM_TIP_DATA_URL,
  type GrainTextureId,
} from '../core/types';
import { validateImageDataUrl } from '../utils/ImagePixelSampler';

export type { GrainTextureId } from '../core/types';

const STAMP_TEXTURES: ReadonlySet<GrainTextureId> = new Set<GrainTextureId>([
  'leaf',
  'spray',
  'dot',
  'petal',
  'bubble',
  'sparkle',
  'constellation',
  'snowflake',
]);

export function isStampGrainTexture(id: GrainTextureId): boolean {
  return STAMP_TEXTURES.has(id);
}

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
  crosshatch: 1759,
  sumi: 1861,
  'oil-bristle': 1973,
  'palette-knife': 2081,
  'felt-tip': 2179,
  airbrush: 2287,
  conte: 2393,
  crayon: 2477,
  woodcut: 2591,
  halftone: 2699,
  linen: 2797,
  bark: 2903,
  grass: 3001,
  petal: 3109,
  bubble: 3209,
  sparkle: 3313,
  chain: 3413,
  stitch: 3527,
  scale: 3631,
  lace: 3733,
  brick: 3847,
  foam: 3947,
  smoke: 4057,
  glitch: 4159,
  'fire-wisps': 4271,
  'lightning-arc': 4391,
  'plasma-veil': 4507,
  caustics: 4621,
  terrazzo: 4733,
  herringbone: 4861,
  woodgrain: 4973,
  'marble-vein': 5087,
  concrete: 5209,
  'metal-brush': 5323,
  'knitted-wool': 5441,
  'denim-weave': 5557,
  'carbon-fiber': 5669,
  'mosaic-tile': 5783,
  'circuit-trace': 5897,
  constellation: 6011,
  snowflake: 6133,
  'feather-barb': 6247,
  'sumi-dry': 6361,
  'mypaint-charcoal': 6481,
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

function fillCrosshatch(data: Uint8Array, size: number, seed: number): void {
  const freqA = 9;
  const freqB = 9;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const outerFade = smoothstep(0.02, 0.14, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wobble = (periodicValueNoise(u, v, 4, 8, seed + 17, true) - 0.5) * 0.16;
      const p1 = (u + v + wobble) * freqA;
      const p2 = (u - v + 2 + wobble * 0.8) * freqB;
      const d1 = Math.abs(p1 - Math.floor(p1) - 0.5);
      const d2 = Math.abs(p2 - Math.floor(p2) - 0.5);
      const s1 = 1 - smoothstep(0.11, 0.21, d1);
      const s2 = (1 - smoothstep(0.1, 0.2, d2)) * 0.82;
      const tooth = 0.28 + 0.72 * periodicFbm(u, v, 8, 12, 2, seed + 43, true);
      const alpha = outerFade * Math.max(0.24, Math.max(s1, s2)) * tooth;
      writeAlphaPixel(data, y * size + x, Math.min(0.98, alpha));
    }
  }
}

function fillSumi(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const fibers = new Float32Array(22);
  for (let i = 0; i < fibers.length; i++) fibers[i] = 0.45 + 0.55 * rng();
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    const fIdx = Math.min(fibers.length - 1, Math.floor(v * fibers.length));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = (periodicFbm(u, v, 3, 6, 3, seed + 13, false) - 0.5) * 0.12;
      const edge = smoothstep(0.02, 0.22, edgeDist + warp);
      const dryBreak = periodicFbm(u, v, 4, 18, 3, seed + 57, false);
      const inkPool = 0.46 + 0.42 * periodicFbm(u, v, 3, 5, 3, seed + 91, false);
      const alpha = edge * Math.min(1, inkPool * (0.62 + 0.38 * fibers[fIdx] * dryBreak));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillOilBristle(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const count = 20;
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = 0.55 + 0.45 * rng();
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.02, 0.14, Math.min(v, 1 - v));
    const sp = v * count;
    const idx = Math.min(count - 1, Math.floor(sp));
    const local = sp - Math.floor(sp);
    const ridge = 1 - Math.abs(local * 2 - 1);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const drag = periodicFbm(u, v, 3, 14, 3, seed + 31, true);
      const body = 0.42 + 0.58 * smoothstep(0.08, 0.72, ridge) * heights[idx];
      const alpha = edge * Math.min(1, body * (0.72 + 0.28 * drag));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillPaletteKnife(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.01, 0.08, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const scrape = periodicValueNoise(u, v, 2, 34, seed + 19, true);
      const band = periodicFbm(u, v, 3, 10, 3, seed + 67, true);
      const chatter = Math.sin(u * Math.PI * 2 * 6 + band * 4) * 0.5 + 0.5;
      const thickness = 0.62 + 0.28 * scrape + 0.16 * chatter * band;
      writeAlphaPixel(data, y * size + x, edge * Math.min(1, thickness));
    }
  }
}

function fillFeltTip(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.03, 0.16, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const micro = rng();
      const bleed = periodicFbm(u, v, 6, 12, 2, seed + 29, true);
      const core = 0.78 + 0.18 * bleed + 0.04 * micro;
      writeAlphaPixel(data, y * size + x, edge * Math.min(0.98, core));
    }
  }
}

function fillAirbrush(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const dy = ((y + 0.5) / size - 0.5) * 2;
    const gauss = Math.exp(-dy * dy * 2.9);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const mist = periodicFbm(u, (y + 0.5) / size, 6, 6, 2, seed + 41, false);
      const speck = 0.88 + 0.12 * rng();
      const alpha = gauss * (0.72 + 0.28 * mist) * speck;
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillConte(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.04, 0.2, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const weave = periodicFbm(u + v * 0.2, v, 14, 18, 3, seed + 23, true);
      const wax = smoothstep(0.28, 0.74, weave * 0.82 + rng() * 0.18);
      writeAlphaPixel(data, y * size + x, edge * (0.26 + 0.72 * wax));
    }
  }
}

function fillCrayon(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.05, 0.22, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const tooth = periodicFbm(u, v, 18, 22, 3, seed + 37, true);
      const streak = periodicValueNoise(u, v, 4, 24, seed + 73, true);
      const chunk = smoothstep(0.32, 0.64, tooth * 0.65 + streak * 0.2 + rng() * 0.15);
      writeAlphaPixel(data, y * size + x, edge * (0.2 + 0.78 * chunk));
    }
  }
}

function fillWoodcut(data: Uint8Array, size: number, seed: number): void {
  const grooves = 12;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.02, 0.12, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const jitter = (periodicValueNoise(u, v, 6, 8, seed + 11, true) - 0.5) * 0.25;
      const phase = (v * grooves + jitter + Math.sin(u * Math.PI * 2 * 2) * 0.2);
      const bar = smoothstep(0.18, 0.34, Math.abs(phase - Math.floor(phase) - 0.5));
      const cut = periodicFbm(u, v, 10, 4, 2, seed + 53, true);
      writeAlphaPixel(data, y * size + x, edge * (0.24 + 0.74 * bar * (0.65 + 0.35 * cut)));
    }
  }
}

function fillHalftone(data: Uint8Array, size: number, seed: number): void {
  const cells = 8;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const row = Math.floor(v * cells);
      const su = u * cells + (row % 2 === 1 ? 0.5 : 0);
      const sv = v * cells;
      const fu = su - Math.floor(su) - 0.5;
      const fv = sv - Math.floor(sv) - 0.5;
      const d = Math.hypot(fu, fv);
      const mod = 0.27 + 0.08 * periodicValueNoise(u, v, 4, 4, seed + 7, true);
      const dot = 1 - smoothstep(mod - 0.06, mod + 0.04, d);
      writeAlphaPixel(data, y * size + x, 0.16 + 0.84 * dot);
    }
  }
}

function fillLinen(data: Uint8Array, size: number, seed: number): void {
  const threads = 16;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const warp = Math.abs(Math.sin(u * Math.PI * threads));
      const weft = Math.abs(Math.sin(v * Math.PI * threads));
      const checker = ((Math.floor(u * threads) + Math.floor(v * threads)) & 1) === 0;
      const weave = checker ? warp * 0.85 + weft * 0.35 : weft * 0.85 + warp * 0.35;
      const tooth = 0.8 + 0.2 * periodicValueNoise(u, v, 8, 8, seed + 19, true);
      writeAlphaPixel(data, y * size + x, (0.34 + 0.62 * Math.min(1, weave)) * tooth);
    }
  }
}

function fillBark(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ridge = periodicFbm(u, v, 4, 16, 4, seed + 13, true);
      const fissure = Math.abs(Math.sin((v * 8 + ridge * 2.1) * Math.PI));
      const crust = smoothstep(0.18, 0.72, fissure * 0.65 + ridge * 0.5);
      writeAlphaPixel(data, y * size + x, 0.34 + 0.64 * crust);
    }
  }
}

function fillGrass(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const blades = 24;
  const lens = new Float32Array(blades);
  const leans = new Float32Array(blades);
  for (let i = 0; i < blades; i++) {
    lens[i] = 0.55 + 0.45 * rng();
    leans[i] = (rng() - 0.5) * 0.25;
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.02, 0.16, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shiftedV = ((v + Math.sin(u * Math.PI * 2 * 2) * 0.04) % 1 + 1) % 1;
      const pos = shiftedV * blades;
      const idx = Math.min(blades - 1, Math.floor(pos));
      const f = pos - Math.floor(pos);
      const center = 0.5 + leans[idx] * Math.sin(u * Math.PI * 2);
      const blade = 1 - smoothstep(0.18, 0.46, Math.abs(f - center));
      const tuft = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 3 + idx * 0.9);
      const alpha = edge * Math.max(0.22, blade * lens[idx] * (0.55 + 0.45 * tuft));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillPetal(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const t = (u - 0.12) / 0.76;
      if (t <= 0 || t >= 1) {
        writeAlphaPixel(data, y * size + x, 0);
        continue;
      }
      const notch = t > 0.78 ? Math.sin(((t - 0.78) / 0.22) * Math.PI) * 0.06 : 0;
      const hw = Math.pow(Math.sin(t * Math.PI), 0.78) * (0.14 + 0.22 * t);
      const dy = Math.abs(v - 0.5);
      const edge = 1 - smoothstep(hw - 0.03, hw + 0.02, dy);
      const tipCut = 1 - smoothstep(0.92 - notch, 1.0 - notch * 0.5, t);
      const vein = 0.85 + 0.15 * periodicValueNoise(u, v, 8, 12, seed + 17);
      writeAlphaPixel(data, y * size + x, edge * tipCut * vein);
    }
  }
}

function fillBubble(data: Uint8Array, size: number): void {
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dist = Math.hypot(dx, dy);
      const outer = 1 - smoothstep(0.36, 0.41, dist);
      const innerBody = (1 - smoothstep(0.0, 0.37, dist)) * 0.28;
      const rim = smoothstep(0.29, 0.36, dist) * outer * 0.92;
      const specD = Math.hypot(dx + 0.13, dy + 0.14);
      const spec = (1 - smoothstep(0.04, 0.11, specD)) * 0.88;
      writeAlphaPixel(data, y * size + x, outer * Math.min(1, Math.max(innerBody + rim, spec)));
    }
  }
}

function fillSparkle(data: Uint8Array, size: number): void {
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dist = Math.hypot(dx, dy);
      const border = 1 - smoothstep(0.39, 0.45, dist);
      const mainRay = Math.exp(-Math.abs(dx) * 26) * Math.exp(-Math.abs(dy) * 5.2);
      const crossRay = Math.exp(-Math.abs(dy) * 26) * Math.exp(-Math.abs(dx) * 5.2);
      const diagA = (dx + dy) * 0.7071;
      const diagB = (dx - dy) * 0.7071;
      const secRay =
        (Math.exp(-Math.abs(diagA) * 34) * Math.exp(-Math.abs(diagB) * 10) +
          Math.exp(-Math.abs(diagB) * 34) * Math.exp(-Math.abs(diagA) * 10)) *
        0.48;
      const core = Math.exp(-dist * dist * 55);
      writeAlphaPixel(data, y * size + x, border * Math.min(1, core + mainRay + crossRay + secRay));
    }
  }
}

function fillChain(data: Uint8Array, size: number, seed: number): void {
  const links = 3;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lu = ((u * links) % 1) - 0.5;
      const ringD = Math.abs(Math.hypot(lu * 1.15, v * 1.95) - 0.42);
      const oval = 1 - smoothstep(0.11, 0.17, ringD);
      const bar = (1 - smoothstep(0.06, 0.11, Math.abs(v))) * smoothstep(0.14, 0.25, Math.abs(lu));
      const patina = 0.85 + 0.15 * periodicValueNoise(u, y / size, 6, 8, seed + 5, true);
      writeAlphaPixel(data, y * size + x, Math.max(0.16, Math.max(oval, bar)) * patina);
    }
  }
}

function fillStitch(data: Uint8Array, size: number, seed: number): void {
  const stitches = 4;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size - 0.5;
    const absV = Math.abs(v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lu = (u * stitches) % 1;
      const dash = (1 - smoothstep(0.16, 0.24, absV)) * (1 - smoothstep(0.56, 0.68, lu));
      const seamLine = (1 - smoothstep(0.03, 0.08, absV)) * 0.32;
      const twist = 0.88 + 0.12 * periodicValueNoise(u, y / size, 12, 8, seed + 29, true);
      writeAlphaPixel(data, y * size + x, Math.max(dash, seamLine) * twist);
    }
  }
}

function fillScale(data: Uint8Array, size: number, seed: number): void {
  const cols = 4;
  const rows = 4;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const su = u * cols + (row % 2 === 1 ? 0.5 : 0);
      const fu = su - Math.floor(su) - 0.5;
      const fv = (v * rows - row) - 0.12;
      const d = Math.hypot(fu * 1.1, fv * 1.05);
      const rim = smoothstep(0.42, 0.52, d) * (1 - smoothstep(0.52, 0.62, d));
      const body = 0.42 + 0.48 * (1 - smoothstep(0.0, 0.56, d));
      const gleam = 0.88 + 0.12 * periodicValueNoise(u, v, 8, 8, seed + 13, true);
      writeAlphaPixel(data, y * size + x, Math.min(1, (body + rim * 0.28) * gleam));
    }
  }
}

function fillLace(data: Uint8Array, size: number, seed: number): void {
  const scallops = 4;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lu = ((u * scallops) % 1) - 0.5;
      const dEdge = Math.hypot(lu, v - 0.5);
      const eyelet = smoothstep(0.14, 0.2, dEdge);
      const outer = 1 - smoothstep(0.36, 0.44, Math.abs(v - 0.5) - Math.cos(lu * Math.PI * 2) * 0.08);
      const ring = 1 - smoothstep(0.04, 0.09, Math.abs(dEdge - 0.26));
      const mesh = 0.26 + 0.35 * Math.abs(Math.sin(u * Math.PI * 20) * Math.sin(v * Math.PI * 16));
      const tex = 0.85 + 0.15 * periodicValueNoise(u, v, 10, 10, seed + 47, true);
      const tulleFloor = 0.14;
      writeAlphaPixel(
        data,
        y * size + x,
        outer * Math.min(1, Math.max(tulleFloor, Math.max(mesh * eyelet, ring) * tex)),
      );
    }
  }
}

function fillBrick(data: Uint8Array, size: number, seed: number): void {
  const cols = 3;
  const rows = 4;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const r = Math.floor(v * rows);
    const fv = v * rows - r;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const su = u * cols + (r % 2 === 1 ? 0.5 : 0);
      const fu = su - Math.floor(su);
      const mortarX = smoothstep(0.04, 0.1, Math.min(fu, 1 - fu));
      const mortarY = smoothstep(0.05, 0.12, Math.min(fv, 1 - fv));
      const brick = mortarX * mortarY;
      const grain = 0.82 + 0.18 * periodicFbm(u, v, 12, 12, 2, seed + 19, true);
      writeAlphaPixel(data, y * size + x, (0.28 + 0.72 * brick) * grain);
    }
  }
}

function fillFoam(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const cells: Array<{ u: number; v: number; r: number }> = [];
  for (let i = 0; i < 42; i++) {
    cells.push({ u: rng(), v: rng(), r: 0.05 + rng() * 0.11 });
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let alpha = 0.88;
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        let du = Math.abs(u - c.u);
        let dv = Math.abs(v - c.v);
        if (du > 0.5) du = 1 - du;
        if (dv > 0.5) dv = 1 - dv;
        const d = Math.hypot(du, dv);
        if (d < c.r) {
          const hollow = 1 - smoothstep(c.r * 0.55, c.r, d);
          alpha -= hollow * 0.62;
        }
      }
      const shimmer = 0.86 + 0.14 * periodicFbm(u, v, 8, 8, 2, seed + 71, true);
      writeAlphaPixel(data, y * size + x, Math.max(0.2, Math.min(1, alpha * shimmer)));
    }
  }
}

function fillSmoke(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edgeDist = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w1 = periodicFbm(u, v, 3, 4, 4, seed + 17, false);
      const w2 = periodicFbm(u + w1 * 0.28, v + (w1 - 0.5) * 0.22, 5, 6, 3, seed + 61, false);
      const edge = smoothstep(0.02, 0.26, edgeDist + (w1 - 0.5) * 0.14);
      const density = 0.36 + 0.58 * w2;
      writeAlphaPixel(data, y * size + x, edge * Math.min(0.95, density));
    }
  }
}

function fillGlitch(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const bands = 16;
  const bandStrength = new Float32Array(bands);
  const bandShift = new Float32Array(bands);
  for (let i = 0; i < bands; i++) {
    bandStrength[i] = 0.4 + 0.6 * rng();
    bandShift[i] = rng();
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const bIdx = Math.min(bands - 1, Math.floor(v * bands));
    const scanline = (y & 1) === 0 ? 1 : 0.62;
    for (let x = 0; x < size; x++) {
      const u = (x / size + bandShift[bIdx]) % 1;
      const block = periodicValueNoise(u, v, 8, bands, seed + 23, true);
      const bar = smoothstep(0.24, 0.6, block);
      const alpha = (0.3 + 0.7 * bar) * bandStrength[bIdx] * scanline;
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillFireWisps(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.02, 0.22, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = periodicFbm(u, v, 4, 6, 3, seed + 17, false);
      const tongue = periodicFbm(u + warp * 0.24, v + (warp - 0.5) * 0.18, 6, 8, 3, seed + 53, false);
      const core = Math.exp(-Math.pow((v - 0.5) * 2.2, 2));
      const alpha = edge * Math.min(1, 0.28 + 0.42 * core + 0.55 * tongue);
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillLightningArc(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const zig1 = (periodicValueNoise(u, 0.2, 14, 2, seed + 11, false) - 0.5) * 0.34;
      const zig2 = (periodicValueNoise(u, 0.7, 22, 2, seed + 37, false) - 0.5) * 0.22;
      const d1 = Math.abs(v - (0.5 + zig1));
      const d2 = Math.abs(v - (0.5 + zig1 * 0.45 + zig2));
      const mainBolt = Math.exp(-d1 * 18);
      const branch = Math.exp(-d2 * 24) * 0.65;
      const halo = Math.exp(-d1 * 5.2) * 0.42;
      const alpha = Math.max(0.24 * smoothstep(0.02, 0.25, Math.min(v, 1 - v)), Math.min(1, mainBolt + branch + halo));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillPlasmaVeil(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const env = smoothstep(0.02, 0.2, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wA = Math.sin(u * Math.PI * 2 * 3 + v * Math.PI * 4);
      const wB = Math.cos(u * Math.PI * 2 * 5 - v * Math.PI * 6 + 0.9);
      const n = periodicFbm(u, v, 5, 5, 3, seed + 29, true);
      const veil = 0.5 + 0.5 * Math.sin((wA + wB) * 1.4 + n * 4.5);
      writeAlphaPixel(data, y * size + x, env * (0.3 + 0.68 * veil));
    }
  }
}

function fillCaustics(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warpA = periodicFbm(u, v, 4, 4, 3, seed + 13, true);
      const warpB = periodicFbm(u + 0.3, v + 0.2, 5, 5, 2, seed + 71, true);
      const c1 = 1 - Math.abs(Math.sin((u * 3 + warpA * 1.6) * Math.PI * 2));
      const c2 = 1 - Math.abs(Math.sin((v * 3 + warpB * 1.6) * Math.PI * 2));
      const ridge = Math.pow(Math.max(0.001, c1 * 0.5 + c2 * 0.5), 2.2);
      writeAlphaPixel(data, y * size + x, 0.32 + 0.68 * ridge);
    }
  }
}

function fillTerrazzo(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const chips: Array<{ cu: number; cv: number; r: number; angle: number; shade: number; aspect: number }> = [];
  for (let i = 0; i < 42; i++) {
    chips.push({
      cu: rng(),
      cv: rng(),
      r: 0.045 + rng() * 0.075,
      angle: rng() * Math.PI * 2,
      shade: 0.55 + rng() * 0.45,
      aspect: 0.55 + rng() * 0.75,
    });
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const baseMatrix = 0.36 + 0.1 * periodicValueNoise(u, v, 14, 14, seed + 7, true);
      let alpha = baseMatrix;
      for (let i = 0; i < chips.length; i++) {
        const c = chips[i];
        let du = u - c.cu;
        let dv = v - c.cv;
        if (du > 0.5) du -= 1;
        if (du < -0.5) du += 1;
        if (Math.abs(du) >= c.r) continue;
        if (dv > 0.5) dv -= 1;
        if (dv < -0.5) dv += 1;
        if (Math.abs(dv) >= c.r) continue;
        const ca = Math.cos(c.angle);
        const sa = Math.sin(c.angle);
        const lx = Math.abs(ca * du - sa * dv);
        const ly = Math.abs((sa * du + ca * dv) * c.aspect);
        const poly = Math.max(lx * 0.9 + ly * 0.5, ly);
        if (poly < c.r) {
          alpha = Math.max(alpha, c.shade * (1 - smoothstep(c.r * 0.78, c.r, poly) * 0.45));
        }
      }
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillHerringbone(data: Uint8Array, size: number, seed: number): void {
  const freq = 8;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const col = Math.floor(u * freq);
      const fu = u * freq - col;
      const zigzag = col % 2 === 0 ? fu : 1 - fu;
      const t = (v * freq + zigzag * 0.95) % 1;
      const seamV = smoothstep(0.05, 0.13, Math.min(t, 1 - t));
      const seamU = smoothstep(0.04, 0.12, Math.min(fu, 1 - fu));
      const plank = seamU * seamV;
      const grain = 0.8 + 0.2 * periodicValueNoise(u, v, 16, 10, seed + 19, true);
      writeAlphaPixel(data, y * size + x, (0.3 + 0.7 * plank) * grain);
    }
  }
}

function fillWoodgrain(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = periodicFbm(u, v, 3, 6, 3, seed + 17, true) * 1.85;
      const rings = Math.sin((v * 10 + warp) * Math.PI * 2) * 0.5 + 0.5;
      const fibers = periodicValueNoise(u, v, 4, 36, seed + 61, true);
      const alpha = 0.42 + 0.42 * smoothstep(0.12, 0.86, rings) + 0.16 * fibers;
      writeAlphaPixel(data, y * size + x, Math.min(1, alpha));
    }
  }
}

function fillMarbleVein(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const turb = periodicFbm(u, v, 4, 4, 4, seed + 23, true);
      const vein = Math.abs(Math.sin((u * 2 + v * 3 + turb * 2.6) * Math.PI));
      const sharp = Math.pow(Math.max(0.001, 1 - vein), 4.0);
      const alpha = 0.62 + 0.36 * sharp + 0.08 * turb;
      writeAlphaPixel(data, y * size + x, Math.min(1, alpha));
    }
  }
}

function fillConcrete(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const trowel = periodicFbm(u, v, 5, 5, 4, seed + 11, true);
      const pit = rng() > 0.96 ? -0.34 : 0;
      const grit = (rng() - 0.5) * 0.12;
      const alpha = 0.66 + 0.28 * trowel + pit + grit;
      writeAlphaPixel(data, y * size + x, Math.max(0.28, Math.min(1, alpha)));
    }
  }
}

function fillMetalBrush(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBias[y] = 0.72 + 0.28 * rng();
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const streak = periodicValueNoise(u, v, 2, 48, seed + 41, true);
      const sheen = 0.85 + 0.15 * Math.sin(u * Math.PI * 2 + v * 2.0);
      writeAlphaPixel(data, y * size + x, Math.min(1, (0.58 + 0.4 * streak) * rowBias[y] * sheen));
    }
  }
}

function fillKnittedWool(data: Uint8Array, size: number, seed: number): void {
  const cols = 6;
  const rows = 6;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const cu = (u * cols) % 1 - 0.5;
      const rv = (v * rows) % 1;
      const vShift = Math.abs(cu) * 1.1;
      const loop = Math.abs(((rv + vShift) % 1) - 0.5);
      const yarn = 1 - smoothstep(0.18, 0.42, loop);
      const fuzz = 0.82 + 0.18 * periodicFbm(u, v, 18, 18, 2, seed + 31, true);
      writeAlphaPixel(data, y * size + x, (0.28 + 0.72 * yarn) * fuzz);
    }
  }
}

function fillDenimWeave(data: Uint8Array, size: number, seed: number): void {
  const freq = 20;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const twill = ((Math.floor(u * freq) + Math.floor(v * freq)) % 3) === 0 ? 1.0 : 0.45;
      const thread = 0.7 + 0.3 * Math.sin(u * Math.PI * freq * 2);
      const slub = 0.82 + 0.18 * periodicValueNoise(u, v, 6, 16, seed + 47, true);
      writeAlphaPixel(data, y * size + x, Math.min(1, (0.38 + 0.6 * twill * thread) * slub));
    }
  }
}

function fillCarbonFiber(data: Uint8Array, size: number, seed: number): void {
  const tiles = 8;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const ry = Math.floor(v * tiles);
    const fv = v * tiles - ry;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const rx = Math.floor(u * tiles);
      const fu = u * tiles - rx;
      const diag = ((rx + ry) & 1) === 0;
      const shine = diag ? Math.sin(fu * Math.PI) : Math.sin(fv * Math.PI);
      const bevel = smoothstep(0.06, 0.22, Math.min(fu, 1 - fu, fv, 1 - fv));
      const micro = 0.92 + 0.08 * periodicValueNoise(u, v, 16, 16, seed + 5, true);
      writeAlphaPixel(data, y * size + x, (0.28 + 0.72 * shine * bevel) * micro);
    }
  }
}

function fillMosaicTile(data: Uint8Array, size: number, seed: number): void {
  const tiles = 5;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const ry = Math.floor(v * tiles);
    const fv = v * tiles - ry;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const rx = Math.floor(u * tiles);
      const fu = u * tiles - rx;
      const groutX = smoothstep(0.06, 0.14, Math.min(fu, 1 - fu));
      const groutY = smoothstep(0.06, 0.14, Math.min(fv, 1 - fv));
      const tileTone = 0.65 + 0.35 * hash2DPeriodic(rx, ry, tiles, tiles, seed + 17);
      writeAlphaPixel(data, y * size + x, 0.26 + 0.74 * groutX * groutY * tileTone);
    }
  }
}

function fillCircuitTrace(data: Uint8Array, size: number, seed: number): void {
  const cells = 6;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const cy = Math.floor(v * cells);
    const fv = v * cells - cy;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const cx = Math.floor(u * cells);
      const fu = u * cells - cx;
      const h = hash2DPeriodic(cx, cy, cells, cells, seed + 31);
      const traceH = (1 - smoothstep(0.08, 0.15, Math.abs(fv - 0.5))) * (h > 0.25 ? 1 : 0.3);
      const traceV = (1 - smoothstep(0.08, 0.15, Math.abs(fu - 0.5))) * (h > 0.5 ? 1 : 0);
      const padD = Math.hypot(fu - 0.5, fv - 0.5);
      const pad = (1 - smoothstep(0.18, 0.26, padD)) * smoothstep(0.07, 0.12, padD) * (h > 0.35 ? 1 : 0);
      const alpha = Math.max(0.26, Math.min(1, 0.26 + 0.74 * Math.max(traceH, traceV, pad)));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillConstellation(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const stars: Array<{ x: number; y: number; r: number }> = [
    { x: 0.22, y: 0.3, r: 0.055 },
    { x: 0.42, y: 0.22, r: 0.042 },
    { x: 0.62, y: 0.46, r: 0.06 },
    { x: 0.78, y: 0.28, r: 0.046 },
    { x: 0.36, y: 0.72, r: 0.048 },
    { x: 0.68, y: 0.76, r: 0.038 },
  ];
  for (let i = 0; i < stars.length; i++) {
    stars[i].x += (rng() - 0.5) * 0.04;
    stars[i].y += (rng() - 0.5) * 0.04;
  }
  const links: Array<[number, number]> = [
    [0, 1],
    [1, 2],
    [2, 3],
    [0, 4],
    [4, 2],
    [2, 5],
  ];

  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size;
      const border = x === 0 || x === size - 1 || y === 0 || y === size - 1;
      if (border) {
        writeAlphaPixel(data, y * size + x, 0);
        continue;
      }
      let alpha = 0;
      for (const [aIdx, bIdx] of links) {
        const a = stars[aIdx];
        const b = stars[bIdx];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const lenSq = abx * abx + aby * aby || 1;
        const t = clamp01(((px - a.x) * abx + (py - a.y) * aby) / lenSq);
        const dist = Math.hypot(px - (a.x + abx * t), py - (a.y + aby * t));
        alpha = Math.max(alpha, (1 - smoothstep(0.004, 0.016, dist)) * 0.65);
      }
      for (const s of stars) {
        const dx = px - s.x;
        const dy = py - s.y;
        const d = Math.hypot(dx, dy);
        const core = 1 - smoothstep(s.r * 0.25, s.r, d);
        const flare =
          (Math.exp(-Math.abs(dx) * 52) * Math.exp(-Math.abs(dy) * 14) +
            Math.exp(-Math.abs(dy) * 52) * Math.exp(-Math.abs(dx) * 14)) *
          0.75;
        alpha = Math.max(alpha, Math.min(1, core + flare));
      }
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillSnowflake(data: Uint8Array, size: number): void {
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const border = x === 0 || x === size - 1 || y === 0 || y === size - 1;
      if (border) {
        writeAlphaPixel(data, y * size + x, 0);
        continue;
      }
      const dist = Math.hypot(dx, dy);
      if (dist > 0.42) {
        writeAlphaPixel(data, y * size + x, 0);
        continue;
      }
      const angle = Math.atan2(dy, dx);
      const sector = Math.PI / 3;
      const folded = Math.abs((((angle + Math.PI * 2) % sector) - sector * 0.5));
      const rx = Math.cos(folded) * dist;
      const ry = Math.sin(folded) * dist;
      const arm = (1 - smoothstep(0.015, 0.032, ry)) * (1 - smoothstep(0.32, 0.4, rx));
      const b1 =
        (1 - smoothstep(0.012, 0.026, Math.abs(ry - (rx - 0.14) * 0.85))) *
        smoothstep(0.13, 0.15, rx) *
        (1 - smoothstep(0.24, 0.28, rx));
      const b2 =
        (1 - smoothstep(0.011, 0.024, Math.abs(ry - (rx - 0.24) * 0.85))) *
        smoothstep(0.23, 0.25, rx) *
        (1 - smoothstep(0.32, 0.36, rx));
      const core = 1 - smoothstep(0.05, 0.085, dist);
      writeAlphaPixel(data, y * size + x, Math.min(1, Math.max(core, arm, b1, b2)));
    }
  }
}

function fillFeatherBarb(data: Uint8Array, size: number, seed: number): void {
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const distCenter = Math.abs(v - 0.5);
    const edge = smoothstep(0.02, 0.16, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shaft = 1 - smoothstep(0.015, 0.045, distCenter);
      const barbPhase = (u * 10 - distCenter * 7.5) + (periodicValueNoise(u, v, 8, 8, seed + 13, false) - 0.5) * 0.15;
      const barb = 1 - smoothstep(0.14, 0.36, Math.abs(barbPhase - Math.floor(barbPhase) - 0.5));
      const alpha = Math.max(shaft, edge * (0.28 + 0.7 * barb));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillSumiDry(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  const trackCount = 24;
  const trackKeep = new Float32Array(trackCount);
  for (let i = 0; i < trackCount; i++) {
    trackKeep[i] = 0.28 + 0.72 * rng();
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.02, 0.18, Math.min(v, 1 - v));
    const tIdx = Math.min(trackCount - 1, Math.floor(v * trackCount));
    const spine = Math.exp(-Math.pow((v - 0.5) * 3.8, 2)) * 0.48;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const breakN = periodicFbm(u, v, 5, 22, 3, seed + 43, false);
      const flyingWhite = smoothstep(0.28, 0.68, breakN * trackKeep[tIdx]);
      const alpha = edge * Math.min(1, Math.max(spine + 0.18, flyingWhite * 0.95));
      writeAlphaPixel(data, y * size + x, alpha);
    }
  }
}

function fillMypaintCharcoal(data: Uint8Array, size: number, seed: number): void {
  const rng = createMulberry32(seed);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const edge = smoothstep(0.04, 0.22, Math.min(v, 1 - v));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const paper = periodicFbm(u, v, 14, 14, 3, seed + 19, true);
      const smudge = periodicFbm(u, v, 4, 8, 3, seed + 59, true);
      const speck = rng();
      const body = smoothstep(0.24, 0.68, paper * 0.54 + smudge * 0.32 + speck * 0.14);
      writeAlphaPixel(data, y * size + x, edge * (0.24 + 0.74 * body));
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
      case 'crosshatch':
        fillCrosshatch(data, size, seed);
        break;
      case 'sumi':
        fillSumi(data, size, seed);
        break;
      case 'oil-bristle':
        fillOilBristle(data, size, seed);
        break;
      case 'palette-knife':
        fillPaletteKnife(data, size, seed);
        break;
      case 'felt-tip':
        fillFeltTip(data, size, seed);
        break;
      case 'airbrush':
        fillAirbrush(data, size, seed);
        break;
      case 'conte':
        fillConte(data, size, seed);
        break;
      case 'crayon':
        fillCrayon(data, size, seed);
        break;
      case 'woodcut':
        fillWoodcut(data, size, seed);
        break;
      case 'halftone':
        fillHalftone(data, size, seed);
        break;
      case 'linen':
        fillLinen(data, size, seed);
        break;
      case 'bark':
        fillBark(data, size, seed);
        break;
      case 'grass':
        fillGrass(data, size, seed);
        break;
      case 'petal':
        fillPetal(data, size, seed);
        break;
      case 'bubble':
        fillBubble(data, size);
        break;
      case 'sparkle':
        fillSparkle(data, size);
        break;
      case 'chain':
        fillChain(data, size, seed);
        break;
      case 'stitch':
        fillStitch(data, size, seed);
        break;
      case 'scale':
        fillScale(data, size, seed);
        break;
      case 'lace':
        fillLace(data, size, seed);
        break;
      case 'brick':
        fillBrick(data, size, seed);
        break;
      case 'foam':
        fillFoam(data, size, seed);
        break;
      case 'smoke':
        fillSmoke(data, size, seed);
        break;
      case 'glitch':
        fillGlitch(data, size, seed);
        break;
      case 'fire-wisps':
        fillFireWisps(data, size, seed);
        break;
      case 'lightning-arc':
        fillLightningArc(data, size, seed);
        break;
      case 'plasma-veil':
        fillPlasmaVeil(data, size, seed);
        break;
      case 'caustics':
        fillCaustics(data, size, seed);
        break;
      case 'terrazzo':
        fillTerrazzo(data, size, seed);
        break;
      case 'herringbone':
        fillHerringbone(data, size, seed);
        break;
      case 'woodgrain':
        fillWoodgrain(data, size, seed);
        break;
      case 'marble-vein':
        fillMarbleVein(data, size, seed);
        break;
      case 'concrete':
        fillConcrete(data, size, seed);
        break;
      case 'metal-brush':
        fillMetalBrush(data, size, seed);
        break;
      case 'knitted-wool':
        fillKnittedWool(data, size, seed);
        break;
      case 'denim-weave':
        fillDenimWeave(data, size, seed);
        break;
      case 'carbon-fiber':
        fillCarbonFiber(data, size, seed);
        break;
      case 'mosaic-tile':
        fillMosaicTile(data, size, seed);
        break;
      case 'circuit-trace':
        fillCircuitTrace(data, size, seed);
        break;
      case 'constellation':
        fillConstellation(data, size, seed);
        break;
      case 'snowflake':
        fillSnowflake(data, size);
        break;
      case 'feather-barb':
        fillFeatherBarb(data, size, seed);
        break;
      case 'sumi-dry':
        fillSumiDry(data, size, seed);
        break;
      case 'mypaint-charcoal':
        fillMypaintCharcoal(data, size, seed);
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

  getCustomTipTexture(dataUrl: string, repeatWrap = false): THREE.Texture | null {
    if (!isValidCustomTipDataUrl(dataUrl)) {
      return null;
    }
    const cacheKey = `${repeatWrap ? 'r' : 'c'}:${dataUrl}`;
    const cached = this.customTipCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const texture = new THREE.Texture();
    const wrap = repeatWrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.wrapS = wrap;
    texture.wrapT = wrap;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;

    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (this.customTipCache.get(cacheKey) !== texture) return;
        texture.image = img;
        texture.needsUpdate = true;
      };
      img.onerror = () => {
        if (this.customTipCache.get(cacheKey) === texture) {
          this.customTipCache.delete(cacheKey);
          texture.dispose();
        }
      };
      img.src = dataUrl;
    }

    this.customTipCache.set(cacheKey, texture);
    return texture;
  }

  /**
   * Loads and caches a safe PNG/JPG/WebP image DataURL for 3D fill surface textures.
   */
  getFillImageTexture(dataUrl: string, repeatWrap = true): THREE.Texture | null {
    if (!validateImageDataUrl(dataUrl).ok) {
      return null;
    }
    const cacheKey = `fill:${repeatWrap ? 'r' : 'c'}:${dataUrl}`;
    const cached = this.customTipCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const texture = new THREE.Texture();
    const wrap = repeatWrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.wrapS = wrap;
    texture.wrapT = wrap;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;

    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (this.customTipCache.get(cacheKey) !== texture) return;
        texture.image = img;
        texture.needsUpdate = true;
      };
      img.onerror = () => {
        if (this.customTipCache.get(cacheKey) === texture) {
          this.customTipCache.delete(cacheKey);
          texture.dispose();
        }
      };
      img.src = dataUrl;
      if (img.complete && img.naturalWidth > 0) {
        texture.image = img;
        texture.needsUpdate = true;
      }
    }

    this.customTipCache.set(cacheKey, texture);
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
