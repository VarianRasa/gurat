import {
  loadReferenceModelFile,
  parseObjToReferenceMesh,
  type LoadedReferenceMesh,
} from '../engine/guides/ReferenceLoader';

export type Ai3DProviderId =
  | 'local-relief'
  | 'custom-endpoint'
  | 'stability-sf3d'
  | 'huggingface-endpoint';

export interface Ai3DProviderSpec {
  id: Ai3DProviderId;
  name: string;
  badge: string;
  isExternal: boolean;
  requiresEndpointUrl: boolean;
  requiresApiKey: boolean;
  defaultEndpointUrl?: string;
  licenseSummary: string;
  costSummary: string;
  privacySummary: string;
  qualityNote: string;
  payloadSummary: string;
  corsNote?: string;
}

export const AI_3D_PROVIDERS: readonly Ai3DProviderSpec[] = [
  {
    id: 'local-relief',
    name: 'Local Depth Relief (Offline, Non-AI)',
    badge: 'Offline',
    isExternal: false,
    requiresEndpointUrl: false,
    requiresApiKey: false,
    licenseSummary: 'Built into Gurat (no external weights or third-party terms).',
    costSummary: 'Free ($0). Runs locally in your browser.',
    privacySummary: '100% local. Zero bytes leave your device.',
    qualityNote:
      'Deterministic 2.5D heightfield relief from image luminance/alpha, NOT full 360-degree AI reconstruction. Best for emblems, masks, bas-reliefs, and front-view tracing guides.',
    payloadSummary: 'Nothing is transmitted over the network.',
  },
  {
    id: 'custom-endpoint',
    name: 'Self-Hosted Open-Weight AI Endpoint',
    badge: 'Open Weights',
    isExternal: true,
    requiresEndpointUrl: true,
    requiresApiKey: false,
    licenseSummary:
      'Depends on your hosted model (e.g., TripoSR MIT, TRELLIS MIT, Hunyuan3D-2 / Stability SF3D community/commercial terms).',
    costSummary: 'Your own GPU or server compute only (no Gurat fee).',
    privacySummary:
      'Sends ONLY the selected reference image to the endpoint URL you specify. Gurat sketch/project data is never sent.',
    qualityNote:
      'Full 3D mesh quality depends on the model behind your endpoint (returns GLB, GLTF, or OBJ).',
    payloadSummary: 'POST multipart/form-data containing 1 field: image (the uploaded reference image).',
    corsNote:
      'Your server must allow browser CORS (Access-Control-Allow-Origin) and return a binary .glb/.obj or JSON { glbBase64 } / { objText }.',
  },
  {
    id: 'stability-sf3d',
    name: 'Stability AI Stable Fast 3D',
    badge: 'Cloud API',
    isExternal: true,
    requiresEndpointUrl: false,
    requiresApiKey: true,
    defaultEndpointUrl: 'https://api.stability.ai/v2beta/3d/stable-fast-3d',
    licenseSummary:
      'Stability AI API Terms / Community License (review commercial thresholds with Stability AI).',
    costSummary: 'Paid per generation (~$0.04-$0.10 / model via your own Stability API credits).',
    privacySummary:
      'Sends ONLY the selected reference image and your API key (kept in memory only, never saved) to Stability AI or your optional proxy URL. Gurat projects are never sent.',
    qualityNote:
      'Fast single-image 3D GLB reconstruction; back-side geometry is inferred by the model and may need cleanup.',
    payloadSummary: 'POST multipart/form-data with image (uploaded reference image only) and texture_resolution=512.',
    corsNote:
      'Direct browser requests to api.stability.ai may be blocked by CORS depending on browser/network policy; supply your own proxy URL if blocked.',
  },
  {
    id: 'huggingface-endpoint',
    name: 'Hugging Face Dedicated Endpoint',
    badge: 'Cloud GPU',
    isExternal: true,
    requiresEndpointUrl: true,
    requiresApiKey: false,
    licenseSummary:
      'Follows the specific open-weight model hosted on your endpoint (e.g., TRELLIS / TripoSR / SF3D).',
    costSummary: 'Billed by your Hugging Face Inference Endpoint GPU hours (no Gurat fee).',
    privacySummary:
      'Sends ONLY the selected reference image to your configured Hugging Face endpoint URL. Gurat projects are never sent.',
    qualityNote:
      'Quality depends on the deployed 3D model and GPU tier; endpoint must return binary GLB/OBJ or JSON { glbBase64 }.',
    payloadSummary: 'POST binary image body (or multipart image) to your configured endpoint URL.',
    corsNote: 'Requires CORS enabled on your endpoint or a same-origin proxy.',
  },
];

export function getAi3DProvider(id: Ai3DProviderId): Ai3DProviderSpec {
  return AI_3D_PROVIDERS.find((p) => p.id === id) ?? AI_3D_PROVIDERS[0];
}

export interface LocalReliefOptions {
  /** Grid resolution along the longer image axis (16..96). Default 48. */
  resolution?: number;
  /** Peak relief height in normalized 3.0-unit guide space (0.1..1.4). Default 0.55. */
  depth?: number;
  /** Invert bright/dark height mapping. Default false (brighter = raised). */
  invert?: boolean;
  /** Mirror relief onto the back side to form a closed shell. Default true. */
  doubleSided?: boolean;
  /** Mask out near-transparent pixels (alpha < 24). Default true. */
  respectAlpha?: boolean;
}

export interface ExternalAi3DRequest {
  providerId: Exclude<Ai3DProviderId, 'local-relief'>;
  imageFile: File;
  endpointUrl?: string;
  apiKey?: string;
  consentConfirmed: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface GeneratedGuidePreview {
  mesh: LoadedReferenceMesh;
  providerId: Ai3DProviderId;
  providerName: string;
  vertexCount: number;
  triangleCount: number;
  isAiGenerated: boolean;
  notes: string[];
}

export function validateExternalEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Provider endpoint URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Endpoint URL is not a valid URL.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error(
      'Endpoint URL must use https:// (or http://localhost / http://127.0.0.1 for self-hosted local models).',
    );
  }
  return parsed.toString();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function stripExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name || 'Reference';
}

/**
 * Pure deterministic local depth-relief generator (offline, non-AI).
 * Converts RGBA pixel data into a normalized 3D mesh (3.0-unit max bound)
 * suitable for tracing and Guide Lock without any network transfer.
 */
export function buildLocalReliefMeshFromRgba(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  name: string,
  options: LocalReliefOptions = {},
): LoadedReferenceMesh {
  if (srcWidth < 2 || srcHeight < 2 || rgba.length < srcWidth * srcHeight * 4) {
    throw new Error('Reference image dimensions are too small to generate a relief guide.');
  }

  const maxRes = Math.round(clamp(options.resolution ?? 48, 12, 96));
  const depthScale = clamp(options.depth ?? 0.55, 0.1, 1.4);
  const invert = Boolean(options.invert);
  const doubleSided = options.doubleSided ?? true;
  const respectAlpha = options.respectAlpha ?? true;

  const aspect = srcWidth / srcHeight;
  const cols = aspect >= 1 ? maxRes : Math.max(12, Math.round(maxRes * aspect));
  const rows = aspect >= 1 ? Math.max(12, Math.round(maxRes / aspect)) : maxRes;

  const heights = new Float32Array(cols * rows);
  const mask = new Uint8Array(cols * rows);
  let opaqueCount = 0;

  for (let r = 0; r < rows; r++) {
    const sy = Math.min(srcHeight - 1, Math.floor((r / (rows - 1)) * (srcHeight - 1)));
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(srcWidth - 1, Math.floor((c / (cols - 1)) * (srcWidth - 1)));
      const pIdx = (sy * srcWidth + sx) * 4;
      const red = rgba[pIdx] / 255;
      const green = rgba[pIdx + 1] / 255;
      const blue = rgba[pIdx + 2] / 255;
      const alpha = rgba[pIdx + 3] / 255;

      const idx = r * cols + c;
      const visible = !respectAlpha || alpha >= 0.1;
      mask[idx] = visible ? 1 : 0;
      if (!visible) {
        heights[idx] = 0;
        continue;
      }
      opaqueCount++;
      const lum = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      heights[idx] = (invert ? 1 - lum : lum) * alpha;
    }
  }

  if (opaqueCount < 4) {
    throw new Error('Reference image has too few visible pixels to build a relief guide.');
  }

  // Two gentle box-smoothing passes so guide surfaces stay smooth for drawing strokes.
  const smooth = new Float32Array(heights.length);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? heights : smooth;
    const dst = pass === 0 ? smooth : heights;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (!mask[idx]) {
          dst[idx] = 0;
          continue;
        }
        let sum = 0;
        let w = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const nc = c + dc;
            if (nc < 0 || nc >= cols) continue;
            const nIdx = nr * cols + nc;
            if (!mask[nIdx]) continue;
            const weight = dr === 0 && dc === 0 ? 4 : 1;
            sum += src[nIdx] * weight;
            w += weight;
          }
        }
        dst[idx] = w > 0 ? sum / w : src[idx];
      }
    }
  }

  // Normalize height contrast to [0, 1] inside the visible silhouette.
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    if (!mask[i]) continue;
    if (heights[i] < minH) minH = heights[i];
    if (heights[i] > maxH) maxH = heights[i];
  }
  const spanH = maxH - minH;
  for (let i = 0; i < heights.length; i++) {
    if (!mask[i]) continue;
    heights[i] = spanH > 1e-4 ? (heights[i] - minH) / spanH : 0.35;
  }

  const width3D = aspect >= 1 ? 3.0 : 3.0 * aspect;
  const height3D = aspect >= 1 ? 3.0 / aspect : 3.0;
  const positions: number[] = [];
  const indices: number[] = [];

  const frontIndex = new Int32Array(cols * rows).fill(-1);
  const backIndex = new Int32Array(cols * rows).fill(-1);

  for (let r = 0; r < rows; r++) {
    const v = 0.5 - r / (rows - 1); // +Y up
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (!mask[idx]) continue;
      const u = c / (cols - 1) - 0.5;
      const x = u * width3D;
      const y = v * height3D;
      const z = (heights[idx] + 0.08) * depthScale * 0.5;
      frontIndex[idx] = positions.length / 3;
      positions.push(x, y, z);
    }
  }

  if (doubleSided) {
    for (let r = 0; r < rows; r++) {
      const v = 0.5 - r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (!mask[idx]) continue;
        const u = c / (cols - 1) - 0.5;
        const x = u * width3D;
        const y = v * height3D;
        const z = -((heights[idx] + 0.08) * depthScale * 0.5);
        backIndex[idx] = positions.length / 3;
        positions.push(x, y, z);
      }
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i00 = r * cols + c;
      const i10 = i00 + 1;
      const i01 = i00 + cols;
      const i11 = i01 + 1;

      const f00 = frontIndex[i00];
      const f10 = frontIndex[i10];
      const f01 = frontIndex[i01];
      const f11 = frontIndex[i11];
      if (f00 >= 0 && f10 >= 0 && f01 >= 0 && f11 >= 0) {
        indices.push(f00, f01, f10);
        indices.push(f10, f01, f11);
      }

      if (doubleSided) {
        const b00 = backIndex[i00];
        const b10 = backIndex[i10];
        const b01 = backIndex[i01];
        const b11 = backIndex[i11];
        if (b00 >= 0 && b10 >= 0 && b01 >= 0 && b11 >= 0) {
          indices.push(b00, b10, b01);
          indices.push(b10, b11, b01);
        }
      }
    }
  }

  if (indices.length < 3) {
    throw new Error('Could not triangulate relief mesh from reference image.');
  }

  return {
    name: `${stripExt(name)} Relief`,
    positions,
    indices,
  };
}

/**
 * Loads an image File onto an offscreen canvas and generates a local non-AI 2.5D relief mesh.
 */
export async function generateLocalReliefGuideFromFile(
  file: File,
  options: LocalReliefOptions = {},
): Promise<GeneratedGuidePreview> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read image "${file.name}".`));
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`Image "${file.name}" produced invalid data.`));
    };
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onerror = () => reject(new Error(`Failed to decode image "${file.name}".`));
    el.onload = () => resolve(el);
    el.src = dataUrl;
  });

  const maxSample = 192;
  const scale = Math.min(1, maxSample / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(8, Math.round(img.naturalWidth * scale));
  const h = Math.max(8, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable to analyze reference image.');
  }
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const mesh = buildLocalReliefMeshFromRgba(imageData.data, w, h, file.name, options);

  return {
    mesh,
    providerId: 'local-relief',
    providerName: getAi3DProvider('local-relief').name,
    vertexCount: mesh.positions.length / 3,
    triangleCount: mesh.indices.length / 3,
    isAiGenerated: false,
    notes: [
      'Generated 100% locally using luminance/alpha depth relief (non-AI).',
      'Inspect the 3D preview below before applying it as a blue drawing guide.',
    ],
  };
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Calls a user-configured external AI Image-to-3D endpoint after explicit consent.
 * Sends ONLY the selected reference image; never reads or transmits any Gurat sketch data.
 * Never fakes success: surfaces real HTTP, CORS, auth, and parsing errors.
 */
export async function generateExternalAi3DGuide(
  req: ExternalAi3DRequest,
): Promise<GeneratedGuidePreview> {
  if (!req.consentConfirmed) {
    throw new Error(
      'Explicit consent is required before uploading your reference image to an external provider.',
    );
  }

  const spec = getAi3DProvider(req.providerId);
  const rawUrl = req.endpointUrl?.trim() || spec.defaultEndpointUrl || '';
  const url = validateExternalEndpointUrl(rawUrl);

  const apiKey = req.apiKey?.trim() ?? '';
  if (spec.requiresApiKey && !apiKey) {
    throw new Error(`${spec.name} requires your own API key (never stored by Gurat).`);
  }

  const fetchFn = req.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const headers = new Headers();
  if (apiKey) {
    headers.set('Authorization', `Bearer ${apiKey}`);
  }
  headers.set('Accept', 'model/gltf-binary, application/octet-stream, application/json, text/plain');

  let body: BodyInit;
  if (req.providerId === 'huggingface-endpoint') {
    headers.set('Content-Type', req.imageFile.type || 'application/octet-stream');
    body = req.imageFile;
  } else {
    const form = new FormData();
    form.append('image', req.imageFile, req.imageFile.name);
    if (req.providerId === 'stability-sf3d') {
      form.append('texture_resolution', '512');
    }
    body = form;
  }

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers,
      body,
      signal: req.signal,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Network or CORS error calling ${spec.name} (${url}): ${detail}. If the provider blocks direct browser requests, configure a CORS-enabled proxy or self-hosted endpoint.`,
    );
  }

  if (!res.ok) {
    let serverMsg = '';
    try {
      serverMsg = (await res.text()).slice(0, 240).trim();
    } catch {
      // ignore body read errors
    }
    throw new Error(
      `${spec.name} returned HTTP ${res.status}${serverMsg ? `: ${serverMsg}` : ''}.`,
    );
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const baseName = `${stripExt(req.imageFile.name)} AI 3D`;
  let mesh: LoadedReferenceMesh;

  if (contentType.includes('application/json')) {
    const json = (await res.json()) as Record<string, unknown>;
    if (typeof json.glbBase64 === 'string' && json.glbBase64.trim().length > 0) {
      const bytes = decodeBase64ToUint8Array(json.glbBase64);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const glbFile = new File([copy.buffer], `${baseName}.glb`, { type: 'model/gltf-binary' });
      mesh = await loadReferenceModelFile(glbFile);
    } else if (typeof json.objText === 'string' && json.objText.trim().length > 0) {
      mesh = parseObjToReferenceMesh(json.objText, baseName);
    } else if (typeof json.glbUrl === 'string' && json.glbUrl.trim().length > 0) {
      const meshUrl = validateExternalEndpointUrl(json.glbUrl);
      const meshRes = await fetchFn(meshUrl, { signal: req.signal });
      if (!meshRes.ok) {
        throw new Error(`Failed to download generated 3D mesh (HTTP ${meshRes.status}).`);
      }
      const meshBuf = await meshRes.arrayBuffer();
      const glbFile = new File([meshBuf], `${baseName}.glb`, { type: 'model/gltf-binary' });
      mesh = await loadReferenceModelFile(glbFile);
    } else {
      throw new Error(
        `Provider returned JSON without a supported 3D payload (expected binary GLB/OBJ or JSON { glbBase64 | objText | glbUrl }).`,
      );
    }
  } else {
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error(`${spec.name} returned an empty 3D response.`);
    }
    const bytes = new Uint8Array(buf);
    const isGlb =
      bytes.length >= 4 &&
      bytes[0] === 0x67 &&
      bytes[1] === 0x6c &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x46;

    if (isGlb || contentType.includes('gltf')) {
      const glbFile = new File([buf], `${baseName}.glb`, { type: 'model/gltf-binary' });
      mesh = await loadReferenceModelFile(glbFile);
    } else {
      const text = new TextDecoder().decode(bytes);
      mesh = parseObjToReferenceMesh(text, baseName);
    }
  }

  return {
    mesh,
    providerId: req.providerId,
    providerName: spec.name,
    vertexCount: mesh.positions.length / 3,
    triangleCount: mesh.indices.length / 3,
    isAiGenerated: true,
    notes: [
      `Generated by ${spec.name}. Review geometry before adding it as a blue 3D drawing guide.`,
    ],
  };
}
