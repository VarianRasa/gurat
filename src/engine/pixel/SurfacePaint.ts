import {
  applyTool,
  clamp,
  type BrushContext,
  type PaintSample,
  type PixelTool,
} from './PixelTools';

type UV = [number, number];
export interface SurfaceHit {
  objectId: string;
  segment: string;
  sample: number;
  distance: number;
  depth: number;
  uv: UV;
  target: PaintSample;
  hidden?: boolean;
  locked?: boolean;
  alphaLocked?: boolean;
  selected?: boolean;
  mask?: number;
}
export interface Dab extends BrushContext {
  radius: number;
  tool: PixelTool;
  volume?: boolean;
  selectedOnly?: boolean;
}
export interface TileDelta {
  tile: [string, string, number, number];
  index: number;
  before: PaintSample;
  after: PaintSample;
}

export function sampleUV(
  vertices: [UV, UV, UV],
  weights: [number, number, number],
  tube: boolean,
): UV {
  const sides = vertices.map((v) => v[1]);
  const wrap = tube && Math.max(...sides) - Math.min(...sides) > 0.5;
  let u = 0,
    v = 0;
  vertices.forEach(([x, y], i) => {
    u += x * weights[i];
    v += (wrap && y < 0.5 ? y + 1 : y) * weights[i];
  });
  return [u, tube ? v % 1 : v];
}

/** The sample id groups hits along the same screen ray. Locked objects still occlude. */
export function paint(dab: Dab, hits: SurfaceHit[]): TileDelta[] {
  const front = new Map<number, number>();
  if (!dab.volume)
    for (const h of hits) {
      if (!h.hidden) front.set(h.sample, Math.min(front.get(h.sample) ?? Infinity, h.depth));
    }
  const changes: TileDelta[] = [];
  for (const h of hits) {
    if (
      h.hidden ||
      h.locked ||
      (dab.selectedOnly && !h.selected) ||
      (!dab.volume && h.depth !== front.get(h.sample)) ||
      !(h.distance < dab.radius)
    )
      continue;
    const strength = clamp(
      (dab.strength ?? 1) * clamp(h.mask ?? 1) * (1 - h.distance / dab.radius),
    );
    if (!(strength > 0)) continue;
    const after = applyTool(dab.tool, h.target, {
      ...dab,
      strength,
      alphaLocked: h.alphaLocked || dab.alphaLocked,
    });
    if (after.alpha === h.target.alpha && after.color.every((c, i) => c === h.target.color[i]))
      continue;
    const x = Math.floor(clamp(h.uv[0]) * 1023),
      y = Math.floor(clamp(h.uv[1]) * 255);
    changes.push({
      tile: [h.objectId, h.segment, x >> 4, y >> 4],
      index: (y % 16) * 16 + (x % 16),
      before: h.target,
      after,
    });
  }
  return changes;
}
