import { applyTool, clamp, type PaintSample, type PixelTool } from './PixelTools';

export const PLANE_PAINT_SIZE = 1024;
export const PLANE_TILE_SIZE = 32;
export const MAX_PIXEL_DABS_TOTAL_PIXELS = 250_000;
const PLANE_TILE_STRIDE = PLANE_PAINT_SIZE / PLANE_TILE_SIZE;
const PLANE_TILE_COUNT = PLANE_TILE_STRIDE * PLANE_TILE_STRIDE;
const PLANE_TILE_BYTES = PLANE_TILE_SIZE * PLANE_TILE_SIZE * 4;
const PLANE_TILE_BASE64_LEN = 5464;
const PLANE_TILE_BASE64_RE = /^[A-Za-z0-9+/]+==$/;

export type PlaneRecord = { tiles: [number, string][] };

export interface HeadlessPixelDab {
  tool?: PixelTool;
  u: number;
  v: number;
  rx: number;
  ry?: number;
  strength?: number;
  source?: PaintSample;
  alphaLocked?: boolean;
  average?: PaintSample;
  sourceAverage?: PaintSample;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_DECODE[B64_CHARS.charCodeAt(i)] = i;
}

function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out +=
      B64_CHARS[(n >>> 18) & 63] +
      B64_CHARS[(n >>> 12) & 63] +
      (i + 1 < len ? B64_CHARS[(n >>> 6) & 63] : '=') +
      (i + 2 < len ? B64_CHARS[n & 63] : '=');
  }
  return out;
}

function decodeBase64Tile(encoded: string): Uint8Array {
  const out = new Uint8Array(PLANE_TILE_BYTES);
  let outIdx = 0;
  for (let i = 0; i < encoded.length; i += 4) {
    const c0 = B64_DECODE[encoded.charCodeAt(i)];
    const c1 = B64_DECODE[encoded.charCodeAt(i + 1)];
    const eq2 = encoded.charCodeAt(i + 2) === 61;
    const eq3 = encoded.charCodeAt(i + 3) === 61;
    const c2 = eq2 ? 0 : B64_DECODE[encoded.charCodeAt(i + 2)];
    const c3 = eq3 ? 0 : B64_DECODE[encoded.charCodeAt(i + 3)];
    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < PLANE_TILE_BYTES) out[outIdx++] = (n >>> 16) & 255;
    if (!eq2 && outIdx < PLANE_TILE_BYTES) out[outIdx++] = (n >>> 8) & 255;
    if (!eq3 && outIdx < PLANE_TILE_BYTES) out[outIdx++] = n & 255;
  }
  return out;
}

export function validPlanePaint(value: unknown): value is PlaneRecord {
  const rec = value as PlaneRecord;
  if (!rec || !Array.isArray(rec.tiles) || rec.tiles.length > PLANE_TILE_COUNT) return false;
  let last = -1;
  for (const pair of rec.tiles) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !Number.isInteger(pair[0]) ||
      pair[0] <= last ||
      pair[0] >= PLANE_TILE_COUNT ||
      typeof pair[1] !== 'string' ||
      pair[1].length !== PLANE_TILE_BASE64_LEN ||
      !PLANE_TILE_BASE64_RE.test(pair[1])
    ) {
      return false;
    }
    last = pair[0];
  }
  return true;
}

function tileKeyForPixel(x: number, y: number): number {
  return (y >> 5) * PLANE_TILE_STRIDE + (x >> 5);
}

function pixelIndexInTile(x: number, y: number): number {
  return (((y & 31) << 5) | (x & 31)) << 2;
}

function readSparsePixel(tiles: Map<number, Uint8Array>, x: number, y: number): PaintSample {
  const tile = tiles.get(tileKeyForPixel(x, y));
  if (!tile) return { color: [0, 0, 0], alpha: 0 };
  const idx = pixelIndexInTile(x, y);
  return {
    color: [tile[idx] / 255, tile[idx + 1] / 255, tile[idx + 2] / 255],
    alpha: tile[idx + 3] / 255,
  };
}

/** Applies pixel dabs onto a sparse 1024x1024 PlaneRecord using 32x32 tiles without Three.js or DOM. */
export function paintDabsOnPlaneRecord(
  record: PlaneRecord | undefined,
  dabs: HeadlessPixelDab[],
): PlaneRecord {
  if (record !== undefined && !validPlanePaint(record)) {
    throw new Error('Invalid painted plane');
  }

  const encodedTiles = new Map<number, string>();
  const decodedTiles = new Map<number, Uint8Array>();
  const dirtyKeys = new Set<number>();

  if (record) {
    for (const [key, encoded] of record.tiles) {
      encodedTiles.set(key, encoded);
    }
  }

  const ensureTile = (key: number): Uint8Array => {
    let tile = decodedTiles.get(key);
    if (!tile) {
      const existing = encodedTiles.get(key);
      tile = existing ? decodeBase64Tile(existing) : new Uint8Array(PLANE_TILE_BYTES);
      decodedTiles.set(key, tile);
    }
    return tile;
  };

  const prepared: Array<{
    dab: HeadlessPixelDab;
    tool: PixelTool;
    u: number;
    v: number;
    rx: number;
    ry: number;
    strength: number;
    alphaLocked: boolean;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    lastX: number;
    lastY: number;
  }> = [];

  let totalTouchedPixels = 0;
  for (const dab of dabs) {
    const tool: PixelTool = dab.tool ?? 'replace';
    const u = dab.u;
    const v = dab.v;
    const rx = dab.rx;
    const ry = dab.ry ?? rx;
    const strength = dab.strength ?? 1;
    const alphaLocked = Boolean(dab.alphaLocked);

    if (
      !Number.isFinite(u) ||
      !Number.isFinite(v) ||
      !Number.isFinite(rx) ||
      !Number.isFinite(ry) ||
      !Number.isFinite(strength) ||
      !(rx > 0 && ry > 0 && strength > 0) ||
      u < 0 ||
      v < 0 ||
      u > 1 ||
      v > 1
    ) {
      continue;
    }

    const minY = Math.max(0, Math.floor((v - ry) * PLANE_PAINT_SIZE));
    const maxY = Math.min(PLANE_PAINT_SIZE, (v + ry) * PLANE_PAINT_SIZE);
    const minX = Math.max(0, Math.floor((u - rx) * PLANE_PAINT_SIZE));
    const maxX = Math.min(PLANE_PAINT_SIZE, (u + rx) * PLANE_PAINT_SIZE);
    if (minX >= maxX || minY >= maxY) continue;

    const lastX = Math.min(PLANE_PAINT_SIZE - 1, Math.ceil(maxX) - 1);
    const lastY = Math.min(PLANE_PAINT_SIZE - 1, Math.ceil(maxY) - 1);
    totalTouchedPixels += (lastX - minX + 1) * (lastY - minY + 1);
    if (totalTouchedPixels > MAX_PIXEL_DABS_TOTAL_PIXELS) {
      throw new Error(
        `Pixel dab area exceeds budget of ${MAX_PIXEL_DABS_TOTAL_PIXELS} pixels`,
      );
    }

    prepared.push({
      dab,
      tool,
      u,
      v,
      rx,
      ry,
      strength,
      alphaLocked,
      minX,
      maxX,
      minY,
      maxY,
      lastX,
      lastY,
    });
  }

  for (const item of prepared) {
    const { dab, tool, u, v, rx, ry, strength, alphaLocked, minX, maxX, minY, maxY, lastX, lastY } =
      item;

    const tileMinY = minY >> 5;
    const tileMaxY = lastY >> 5;
    const tileMinX = minX >> 5;
    const tileMaxX = lastX >> 5;
    for (let ty = tileMinY; ty <= tileMaxY; ty++) {
      for (let tx = tileMinX; tx <= tileMaxX; tx++) {
        const key = ty * PLANE_TILE_STRIDE + tx;
        if (encodedTiles.has(key) && !decodedTiles.has(key)) {
          ensureTile(key);
        }
      }
    }

    const touched: {
      key: number;
      idx: number;
      sample: PaintSample;
      weight: number;
    }[] = [];
    const mean: PaintSample = { color: [0, 0, 0], alpha: 0 };

    for (let y = minY; y < maxY; y++) {
      const dy = ((y + 0.5) / PLANE_PAINT_SIZE - v) / ry;
      for (let x = minX; x < maxX; x++) {
        const dx = ((x + 0.5) / PLANE_PAINT_SIZE - u) / rx;
        const distance = Math.hypot(dx, dy);
        if (distance >= 1) continue;
        const sample = readSparsePixel(decodedTiles, x, y);
        if (alphaLocked && !sample.alpha) continue;
        for (let c = 0; c < 3; c++) mean.color[c] += sample.color[c] * sample.alpha;
        mean.alpha += sample.alpha;
        touched.push({
          key: tileKeyForPixel(x, y),
          idx: pixelIndexInTile(x, y),
          sample,
          weight: strength * Math.min(1, (1 - distance) * 3),
        });
      }
    }

    for (let c = 0; c < 3; c++) mean.color[c] /= mean.alpha || 1;
    mean.alpha /= touched.length || 1;

    for (const { key, idx, sample, weight } of touched) {
      const next = applyTool(tool, sample, {
        source: dab.source,
        sourceAverage: dab.sourceAverage,
        average: dab.average ?? mean,
        alphaLocked,
        strength: weight,
      });
      if (tool === 'blur' && !alphaLocked) next.alpha += weight * (mean.alpha - next.alpha);
      if (sample.alpha === 0 && next.alpha > 0 && dab.source) next.color = dab.source.color;
      if (sample.alpha === 0 && next.alpha === 0) continue;
      const b0 = Math.round(clamp(next.color[0]) * 255);
      const b1 = Math.round(clamp(next.color[1]) * 255);
      const b2 = Math.round(clamp(next.color[2]) * 255);
      const b3 = Math.round(clamp(next.alpha) * 255);
      const tile = ensureTile(key);
      if (tile[idx] === b0 && tile[idx + 1] === b1 && tile[idx + 2] === b2 && tile[idx + 3] === b3) {
        continue;
      }
      tile[idx] = b0;
      tile[idx + 1] = b1;
      tile[idx + 2] = b2;
      tile[idx + 3] = b3;
      dirtyKeys.add(key);
    }
  }

  for (const key of dirtyKeys) {
    const tile = decodedTiles.get(key)!;
    if (tile.some((n) => n !== 0)) {
      encodedTiles.set(key, encodeBase64(tile));
    } else {
      encodedTiles.delete(key);
    }
  }

  return { tiles: [...encodedTiles.entries()].sort(([a], [b]) => a - b) };
}
