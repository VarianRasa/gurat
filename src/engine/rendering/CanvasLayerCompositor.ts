import type { CanvasLayerData } from '../core/types';

export type LayerBlendMode = 'normal' | 'multiply' | 'screen';

export interface RgbaSurface {
  width: number;
  height: number;
  /** Row-major RGBA uint8 pixels (0..255) */
  data: Uint8ClampedArray;
}

export interface CompositorLayerInput {
  layer: CanvasLayerData;
  surface: RgbaSurface;
  /** Optional alpha mask (0..255 per pixel; 0 hides, 255 reveals) */
  mask?: Uint8ClampedArray;
}

function blendChannel(base: number, top: number, mode: LayerBlendMode): number {
  if (mode === 'multiply') {
    return base * top;
  }
  if (mode === 'screen') {
    return 1 - (1 - base) * (1 - top);
  }
  return top;
}

/**
 * R2.1: Pure deterministic per-canvas layer compositor supporting:
 * - Normal, Multiply, and Screen blend modes
 * - Non-destructive Stroke Mask (`maskEnabled` + `mask` buffer; disabling reveals original pixels!)
 * - Clipping to layer below (`clipToBelow`: clips alpha to nearest non-clipped base layer)
 * - Alpha Lock helper (`applyAlphaLockPaint` prevents painting outside existing silhouette)
 * - Transparent PNG output (preserves exact RGBA transparency)
 */
export function compositeCanvasLayers(
  width: number,
  height: number,
  layers: ReadonlyArray<CompositorLayerInput>,
): RgbaSurface {
  const out = new Uint8ClampedArray(width * height * 4);
  let lastBaseAlpha: Float32Array | null = null;

  for (const item of layers) {
    const { layer, surface, mask } = item;
    if (!layer.visible || layer.opacity <= 0) continue;
    if (surface.width !== width || surface.height !== height) continue;

    const blend: LayerBlendMode = layer.blendMode ?? 'normal';
    const layerOpacity = Math.max(0, Math.min(1, layer.opacity));
    const useMask: boolean = Boolean(layer.maskEnabled && mask && mask.length >= width * height);
    const useClip: boolean = Boolean(layer.clipToBelow && lastBaseAlpha !== null);

    const currentBaseAlpha: Float32Array | null = useClip ? null : new Float32Array(width * height);

    for (let px = 0; px < width * height; px++) {
      const idx = px * 4;
      let srcA = (surface.data[idx + 3] / 255) * layerOpacity;
      if (useMask && mask) {
        srcA *= mask[px] / 255;
      }
      if (useClip && lastBaseAlpha) {
        srcA *= lastBaseAlpha[px];
      }
      if (currentBaseAlpha) {
        currentBaseAlpha[px] = srcA;
      }
      if (srcA <= 1e-6) continue;

      const sr = surface.data[idx] / 255;
      const sg = surface.data[idx + 1] / 255;
      const sb = surface.data[idx + 2] / 255;

      const dstA = out[idx + 3] / 255;
      const dr = out[idx] / 255;
      const dg = out[idx + 1] / 255;
      const db = out[idx + 2] / 255;

      // Porter-Duff source-over with separable blend mode
      const br = dstA > 1e-6 ? blendChannel(dr, sr, blend) : sr;
      const bg = dstA > 1e-6 ? blendChannel(dg, sg, blend) : sg;
      const bb = dstA > 1e-6 ? blendChannel(db, sb, blend) : sb;

      const outA = srcA + dstA * (1 - srcA);
      if (outA <= 1e-6) continue;

      const blendedR =
        (srcA * (1 - dstA) * sr + srcA * dstA * br + (1 - srcA) * dstA * dr) / outA;
      const blendedG =
        (srcA * (1 - dstA) * sg + srcA * dstA * bg + (1 - srcA) * dstA * dg) / outA;
      const blendedB =
        (srcA * (1 - dstA) * sb + srcA * dstA * bb + (1 - srcA) * dstA * db) / outA;

      out[idx] = Math.round(Math.max(0, Math.min(1, blendedR)) * 255);
      out[idx + 1] = Math.round(Math.max(0, Math.min(1, blendedG)) * 255);
      out[idx + 2] = Math.round(Math.max(0, Math.min(1, blendedB)) * 255);
      out[idx + 3] = Math.round(Math.max(0, Math.min(1, outA)) * 255);
    }

    if (currentBaseAlpha) {
      lastBaseAlpha = currentBaseAlpha;
    }
  }

  return { width, height, data: out };
}

/**
 * R2.1: Applies paint onto a layer surface respecting Alpha Lock (never painting where alpha === 0).
 */
export function applyAlphaLockPaint(
  target: RgbaSurface,
  paintColorRgb: [number, number, number],
  paintOpacity: number,
  alphaLock: boolean,
  region: { x0: number; y0: number; x1: number; y1: number },
): void {
  const x0 = Math.max(0, Math.floor(region.x0));
  const y0 = Math.max(0, Math.floor(region.y0));
  const x1 = Math.min(target.width, Math.ceil(region.x1));
  const y1 = Math.min(target.height, Math.ceil(region.y1));
  const alpha = Math.max(0, Math.min(1, paintOpacity));

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * target.width + x) * 4;
      const existingA = target.data[idx + 3] / 255;
      if (alphaLock && existingA <= 1e-4) {
        continue;
      }
      const nextA = alphaLock ? existingA : alpha + existingA * (1 - alpha);
      target.data[idx] = Math.round(target.data[idx] * (1 - alpha) + paintColorRgb[0] * alpha);
      target.data[idx + 1] = Math.round(target.data[idx + 1] * (1 - alpha) + paintColorRgb[1] * alpha);
      target.data[idx + 2] = Math.round(target.data[idx + 2] * (1 - alpha) + paintColorRgb[2] * alpha);
      target.data[idx + 3] = Math.round(Math.max(0, Math.min(1, nextA)) * 255);
    }
  }
}
