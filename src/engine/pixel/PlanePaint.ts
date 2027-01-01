import * as THREE from 'three';
import { applyTool, clamp, type PaintSample, type PixelTool } from './PixelTools';

const size = 1024;
const tile = 32;
const stride = size / tile;
export type PlaneRecord = { tiles: [number, string][] };

export function validPlanePaint(value: unknown): value is PlaneRecord {
  const doc = value as PlaneRecord;
  if (!doc || !Array.isArray(doc.tiles) || doc.tiles.length > stride * stride) return false;
  let last = -1;
  for (const pair of doc.tiles) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !Number.isInteger(pair[0]) ||
      pair[0] <= last ||
      pair[0] >= stride * stride ||
      typeof pair[1] !== 'string' ||
      pair[1].length !== 5464 ||
      !/^[A-Za-z0-9+/]+==$/.test(pair[1])
    )
      return false;
    last = pair[0];
  }
  return true;
}

function offset(key: number, row: number) {
  return 4 * ((Math.floor(key / stride) * tile + row) * size + (key % stride) * tile);
}

export class PlanePaint {
  private readonly data = new Uint8Array(size * size * 4);
  private readonly tiles = new Map<number, string>();
  private readonly dirty = new Set<number>();
  readonly texture = new THREE.DataTexture(this.data, size, size);
  constructor(record?: PlaneRecord) {
    if (record) {
      if (!validPlanePaint(record)) throw Error('Invalid painted plane');
      for (const [key, encoded] of record.tiles) {
        this.tiles.set(key, encoded);
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        for (let row = 0; row < tile; row++)
          this.data.set(bytes.subarray(row * tile * 4, (row + 1) * tile * 4), offset(key, row));
      }
    }
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }
  save(): PlaneRecord | undefined {
    const bytes = new Uint8Array(tile * tile * 4);
    for (const key of this.dirty) {
      for (let row = 0; row < tile; row++) {
        const i = offset(key, row);
        bytes.set(this.data.subarray(i, i + tile * 4), row * tile * 4);
      }
      if (bytes.some((n) => n !== 0)) this.tiles.set(key, btoa(String.fromCharCode(...bytes)));
      else this.tiles.delete(key);
    }
    this.dirty.clear();
    return this.tiles.size ? { tiles: [...this.tiles].sort(([a], [b]) => a - b) } : undefined;
  }
  read(u: number, v: number): PaintSample {
    const i =
      4 *
      (Math.min(size - 1, Math.floor(clamp(v) * size)) * size +
        Math.min(size - 1, Math.floor(clamp(u) * size)));
    const d = this.data;
    return { color: [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255], alpha: d[i + 3] / 255 };
  }
  dab(
    tool: PixelTool,
    u: number,
    v: number,
    rx: number,
    ry: number,
    strength: number,
    source: PaintSample | undefined,
    alphaLocked: boolean,
    sourceAverage?: PaintSample,
    patch?: { paint: PlanePaint; du: number; dv: number },
  ) {
    if (!(rx > 0 && ry > 0 && strength > 0) || u < 0 || v < 0 || u > 1 || v > 1) return false;
    const touched: { i: number; x: number; y: number; sample: PaintSample; weight: number }[] = [];
    const mean: PaintSample = { color: [0, 0, 0], alpha: 0 };
    for (
      let y = Math.max(0, Math.floor((v - ry) * size));
      y < Math.min(size, (v + ry) * size);
      y++
    ) {
      for (
        let x = Math.max(0, Math.floor((u - rx) * size));
        x < Math.min(size, (u + rx) * size);
        x++
      ) {
        const distance = Math.hypot(((x + 0.5) / size - u) / rx, ((y + 0.5) / size - v) / ry);
        if (distance >= 1) continue;
        const sample = this.read(x / size, y / size);
        if (alphaLocked && !sample.alpha) continue;
        for (let c = 0; c < 3; c++) mean.color[c] += sample.color[c] * sample.alpha;
        mean.alpha += sample.alpha;
        touched.push({
          x,
          y,
          i: 4 * (y * size + x),
          sample,
          weight: strength * Math.min(1, (1 - distance) * 3),
        });
      }
    }
    for (let c = 0; c < 3; c++) mean.color[c] /= mean.alpha || 1;
    mean.alpha /= touched.length || 1;
    if (patch && tool === 'healing') {
      const total: PaintSample = { color: [0, 0, 0], alpha: 0 };
      for (const { x, y } of touched) {
        const src = patch.paint.read((x + 0.5) / size + patch.du, (y + 0.5) / size + patch.dv);
        for (let channel = 0; channel < 3; channel++)
          total.color[channel] += src.color[channel] * src.alpha;
        total.alpha += src.alpha;
      }
      for (let channel = 0; channel < 3; channel++) total.color[channel] /= total.alpha || 1;
      sourceAverage = total;
    }
    let changed = false;
    for (const { i, x, y, sample, weight } of touched) {
      if (patch) {
        const sx = (x + 0.5) / size + patch.du,
          sy = (y + 0.5) / size + patch.dv;
        if (sx < 0 || sx >= 1 || sy < 0 || sy >= 1) continue;
        source = patch.paint.read(sx, sy);
        if (!source.alpha) continue;
      }
      const next = applyTool(tool, sample, {
        source,
        sourceAverage,
        average: mean,
        alphaLocked,
        strength: weight,
      });
      if (tool === 'blur' && !alphaLocked) next.alpha += weight * (mean.alpha - next.alpha);
      if (sample.alpha === 0 && next.alpha > 0 && source) next.color = source.color;
      if (sample.alpha === 0 && next.alpha === 0) continue;
      const bytes = [...next.color, next.alpha].map((c) => Math.round(clamp(c) * 255));
      if (bytes.every((n, j) => this.data[i + j] === n)) continue;
      this.data.set(bytes, i);
      this.dirty.add(Math.floor(y / tile) * stride + Math.floor(x / tile));
      changed = true;
    }
    if (changed) this.texture.needsUpdate = true;
    return changed;
  }
}
