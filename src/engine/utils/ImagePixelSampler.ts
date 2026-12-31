import * as THREE from 'three';

export const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/i;
export const MAX_REFERENCE_IMAGE_DATA_URL_LENGTH = 8 * 1024 * 1024;
export const ALLOWED_REFERENCE_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
export const ALLOWED_REFERENCE_IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
export const MAX_REFERENCE_IMAGE_FILE_BYTES = 10 * 1024 * 1024;

export interface ImageValidationResult {
  ok: true;
}

export interface ImageValidationError {
  ok: false;
  error: string;
}

export function validateImageDataUrl(
  value: unknown,
): ImageValidationResult | ImageValidationError {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, error: 'Image data is empty.' };
  }
  if (value.length > MAX_REFERENCE_IMAGE_DATA_URL_LENGTH) {
    return {
      ok: false,
      error: 'Image data exceeds the 8 MB embedded limit. Try a smaller PNG, JPG, or WebP.',
    };
  }
  if (!SAFE_IMAGE_DATA_URL_RE.test(value)) {
    return {
      ok: false,
      error: 'Unsupported image format. Please use a valid PNG, JPG, or WebP image.',
    };
  }
  return { ok: true };
}

export function validateReferenceImageFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
): ImageValidationResult | ImageValidationError {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { ok: false, error: 'The selected image file is empty.' };
  }
  if (file.size > MAX_REFERENCE_IMAGE_FILE_BYTES) {
    return {
      ok: false,
      error: 'Image file is too large (max 10 MB). Please resize or compress it first.',
    };
  }
  const hasValidMime = Boolean(file.type && ALLOWED_REFERENCE_IMAGE_MIME.has(file.type.toLowerCase()));
  const hasValidExt = ALLOWED_REFERENCE_IMAGE_EXT.test(file.name || '');
  if (!hasValidMime && !hasValidExt) {
    return {
      ok: false,
      error: `Unsupported image file "${file.name}". Only PNG, JPG, and WebP images are supported.`,
    };
  }
  return { ok: true };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return `#${cr.toString(16).padStart(2, '0')}${cg.toString(16).padStart(2, '0')}${cb.toString(16).padStart(2, '0')}`;
}

interface CachedPixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const pixelBufferCache = new Map<string, CachedPixelBuffer>();
const MAX_PIXEL_CACHE_ENTRIES = 24;

function cachePixelBuffer(key: string, buffer: CachedPixelBuffer): void {
  if (pixelBufferCache.size >= MAX_PIXEL_CACHE_ENTRIES) {
    const oldest = pixelBufferCache.keys().next().value;
    if (oldest !== undefined) pixelBufferCache.delete(oldest);
  }
  pixelBufferCache.set(key, buffer);
}

/**
 * Extracts a cached RGBA pixel buffer from an HTMLImageElement or HTMLCanvasElement.
 */
function extractPixelsFromDrawable(
  cacheKey: string,
  drawable: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
): CachedPixelBuffer | null {
  const existing = pixelBufferCache.get(cacheKey);
  if (existing && existing.width === width && existing.height === height) {
    return existing;
  }
  if (typeof document === 'undefined' || width <= 0 || height <= 0) {
    return null;
  }
  // Cap sampling canvas dimension at 1024px to stay instant on 4K reference photos.
  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));

  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(drawable, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const entry: CachedPixelBuffer = { width: w, height: h, data: imageData.data };
    cachePixelBuffer(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

/**
 * Samples a hex color from a Three.js Texture at UV coordinates (u in [0,1], v in [0,1] bottom-to-top).
 * Works synchronously for loaded HTMLImageElement, HTMLCanvasElement, ImageData, and THREE.DataTexture.
 */
export function sampleHexFromTextureAtUv(
  texture: THREE.Texture | null | undefined,
  u: number,
  v: number,
  cacheKey?: string,
  repeatWrap = false,
): string | null {
  if (!texture || !Number.isFinite(u) || !Number.isFinite(v)) {
    return null;
  }
  const wrappedU = repeatWrap ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const wrappedV = repeatWrap ? ((v % 1) + 1) % 1 : Math.max(0, Math.min(1, v));

  // Case 1: THREE.DataTexture (also covers deterministic unit test fixtures)
  const img = texture.image as
    | { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray; naturalWidth?: number; naturalHeight?: number; src?: string }
    | undefined;
  if (!img) return null;

  if (img.data && (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray)) {
    const width = img.width ?? 0;
    const height = img.height ?? 0;
    if (width <= 0 || height <= 0 || img.data.length < width * height * 4) {
      return null;
    }
    const px = Math.min(width - 1, Math.max(0, Math.floor(wrappedU * width)));
    const py = texture.flipY
      ? Math.min(height - 1, Math.max(0, Math.floor((1 - wrappedV) * height)))
      : Math.min(height - 1, Math.max(0, Math.floor(wrappedV * height)));
    const idx = (py * width + px) * 4;
    if (img.data[idx + 3] === 0) return null;
    return rgbToHex(img.data[idx], img.data[idx + 1], img.data[idx + 2]);
  }

  // Case 2: HTMLImageElement or HTMLCanvasElement
  const width = img.naturalWidth ?? img.width ?? 0;
  const height = img.naturalHeight ?? img.height ?? 0;
  if (width <= 0 || height <= 0) return null;

  const key = cacheKey ?? img.src ?? `tex-${texture.uuid}`;
  const pixels = extractPixelsFromDrawable(
    key,
    img as HTMLImageElement | HTMLCanvasElement,
    width,
    height,
  );
  if (!pixels) return null;

  const px = Math.min(pixels.width - 1, Math.max(0, Math.floor(wrappedU * pixels.width)));
  // Three.js UV v=1 is top of image, canvas y=0 is top of image
  const py = Math.min(pixels.height - 1, Math.max(0, Math.floor((1 - wrappedV) * pixels.height)));
  const idx = (py * pixels.width + px) * 4;
  if (pixels.data[idx + 3] === 0) return null;
  return rgbToHex(pixels.data[idx], pixels.data[idx + 1], pixels.data[idx + 2]);
}

/**
 * Samples a hex color from a validated image DataURL at normalized top-left coordinates (nx, ny in [0, 1]).
 * Used when clicking directly on a 2D thumbnail in the Reference Board tray.
 */
export async function sampleHexFromImageDataUrl(
  dataUrl: string,
  nx: number,
  ny: number,
): Promise<string | null> {
  if (!validateImageDataUrl(dataUrl).ok) return null;
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;

  const clampedX = Math.max(0, Math.min(1, nx));
  const clampedY = Math.max(0, Math.min(1, ny));

  const cached = pixelBufferCache.get(dataUrl);
  if (cached) {
    const px = Math.min(cached.width - 1, Math.max(0, Math.floor(clampedX * cached.width)));
    const py = Math.min(cached.height - 1, Math.max(0, Math.floor(clampedY * cached.height)));
    const idx = (py * cached.width + px) * 4;
    if (cached.data[idx + 3] === 0) return null;
    return rgbToHex(cached.data[idx], cached.data[idx + 1], cached.data[idx + 2]);
  }

  if (typeof Image === 'undefined') return null;

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const pixels = extractPixelsFromDrawable(
        dataUrl,
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
      );
      if (!pixels) {
        resolve(null);
        return;
      }
      const px = Math.min(pixels.width - 1, Math.max(0, Math.floor(clampedX * pixels.width)));
      const py = Math.min(pixels.height - 1, Math.max(0, Math.floor(clampedY * pixels.height)));
      const idx = (py * pixels.width + px) * 4;
      if (pixels.data[idx + 3] === 0) {
        resolve(null);
        return;
      }
      resolve(rgbToHex(pixels.data[idx], pixels.data[idx + 1], pixels.data[idx + 2]));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Computes transformed UV coordinates for a fill polygon vertex in local 2D plane space.
 */
export function computeFillTextureUv(
  u: number,
  v: number,
  bounds: { minU: number; maxU: number; minV: number; maxV: number },
  config: {
    fit: 'tile' | 'stretch';
    scale: number;
    rotation: number;
    offset: [number, number];
  },
): [number, number] {
  const safeScale = Number.isFinite(config.scale) ? Math.max(0.1, Math.min(10, config.scale)) : 1;
  const safeRot = Number.isFinite(config.rotation) ? config.rotation : 0;
  const offU = Number.isFinite(config.offset[0]) ? config.offset[0] : 0;
  const offV = Number.isFinite(config.offset[1]) ? config.offset[1] : 0;

  const centerU = (bounds.minU + bounds.maxU) * 0.5;
  const centerV = (bounds.minV + bounds.maxV) * 0.5;
  const spanU = Math.max(1e-4, bounds.maxU - bounds.minU);
  const spanV = Math.max(1e-4, bounds.maxV - bounds.minV);

  // Local centered coordinate
  let lx = config.fit === 'stretch' ? (u - centerU) / spanU : (u - centerU) * 0.5;
  let ly = config.fit === 'stretch' ? (v - centerV) / spanV : (v - centerV) * 0.5;

  // Rotate around center
  const cos = Math.cos(-safeRot);
  const sin = Math.sin(-safeRot);
  const rx = lx * cos - ly * sin;
  const ry = lx * sin + ly * cos;

  // Scale (larger scale = bigger texture features -> smaller UV span)
  const su = rx / safeScale + 0.5 + offU;
  const sv = ry / safeScale + 0.5 + offV;
  return [su, sv];
}

export function clearPixelSamplerCache(): void {
  pixelBufferCache.clear();
}
