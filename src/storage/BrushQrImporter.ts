export type QrPayloadClassification =
  | {
      kind: 'url';
      raw: string;
      url: string;
      host: string;
    }
  | {
      kind: 'embedded-brush';
      raw: string;
      fileName: string;
      jsonText: string;
    }
  | {
      kind: 'text';
      raw: string;
    };

export type RemoteBrushFetchResult =
  | {
      kind: 'file';
      file: File;
      finalUrl: string;
    }
  | {
      kind: 'webpage';
      finalUrl: string;
      host: string;
      pageTitle: string | null;
      offlinePreview?: boolean;
    }
  | {
      kind: 'error';
      error: string;
    };

const MAX_QR_SCAN_DIM = 1600;

type JsQrFn = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' },
) => { data: string } | null;

let cachedJsQr: JsQrFn | null = null;

async function loadJsQr(): Promise<JsQrFn> {
  if (cachedJsQr) return cachedJsQr;
  const mod = (await import('jsqr')) as unknown as {
    default?: JsQrFn | { default?: JsQrFn };
  };
  const fn =
    typeof mod.default === 'function'
      ? mod.default
      : typeof mod.default === 'object' && mod.default && typeof mod.default.default === 'function'
        ? mod.default.default
        : null;
  if (!fn) {
    throw new Error('QR decoder module could not be loaded.');
  }
  cachedJsQr = fn;
  return fn;
}

export async function decodeQrFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<string | null> {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null;
  }
  const jsQR = await loadJsQr();
  const result = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  const text = result?.data?.trim();
  return text ? text : null;
}

/**
 * Scans the full canvas first, then falls back to corner quadrants and center crops
 * so QR codes tucked into the corner of dense brush showcase sheets still decode cleanly.
 */
export async function decodeQrFromCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) {
    return null;
  }

  const w = canvas.width;
  const h = canvas.height;
  const full = ctx.getImageData(0, 0, w, h);
  const fullHit = await decodeQrFromRgba(full.data, full.width, full.height);
  if (fullHit) return fullHit;

  if (w < 160 || h < 160) return null;

  const halfW = Math.ceil(w * 0.56);
  const halfH = Math.ceil(h * 0.56);
  const regions: Array<[number, number, number, number]> = [
    [0, h - halfH, halfW, halfH], // bottom-left (common on brush preview sheets)
    [w - halfW, h - halfH, halfW, halfH], // bottom-right
    [0, 0, halfW, halfH], // top-left
    [w - halfW, 0, halfW, halfH], // top-right
    [Math.floor((w - halfW) / 2), Math.floor((h - halfH) / 2), halfW, halfH], // center
  ];

  for (const [rx, ry, rw, rh] of regions) {
    const sx = Math.max(0, Math.min(w - 1, rx));
    const sy = Math.max(0, Math.min(h - 1, ry));
    const sw = Math.max(1, Math.min(w - sx, rw));
    const sh = Math.max(1, Math.min(h - sy, rh));
    const slice = ctx.getImageData(sx, sy, sw, sh);
    const hit = await decodeQrFromRgba(slice.data, slice.width, slice.height);
    if (hit) return hit;
  }

  return null;
}

export async function decodeQrFromImageFile(file: Blob): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      throw new Error('Image dimensions could not be read.');
    }

    const scale = Math.min(1, MAX_QR_SCAN_DIM / Math.max(natW, natH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable in this browser.');
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await decodeQrFromCanvas(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function tryExtractEmbeddedBrushJson(raw: string): { fileName: string; jsonText: string } | null {
  const trimmed = raw.trim();

  // Direct JSON brush payload (.guratbrush or MyPaint .myb)
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        const isGurat =
          parsed.format === 'gurat-brush' ||
          typeof parsed.brush === 'object' ||
          (typeof parsed.name === 'string' && typeof parsed.builder === 'string');
        const isMyPaint =
          typeof parsed.settings === 'object' &&
          parsed.settings !== null &&
          !Array.isArray(parsed.settings);
        if (isGurat || isMyPaint) {
          return {
            fileName: isMyPaint ? 'qr-mypaint-brush.myb' : 'qr-brush.guratbrush',
            jsonText: trimmed,
          };
        }
      }
    } catch {
      return null;
    }
  }

  // guratbrush:// or guratbrush: base64-encoded JSON payload
  if (/^guratbrush:/i.test(trimmed)) {
    const encoded = trimmed.replace(/^guratbrush:(\/\/)?/i, '').trim();
    try {
      const decoded = encoded.startsWith('{') ? encoded : atob(encoded);
      const parsed = JSON.parse(decoded) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        return {
          fileName: 'qr-brush.guratbrush',
          jsonText: decoded,
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function classifyQrPayload(rawText: string): QrPayloadClassification {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { kind: 'text', raw: '' };
  }

  const embedded = tryExtractEmbeddedBrushJson(trimmed);
  if (embedded) {
    return {
      kind: 'embedded-brush',
      raw: trimmed,
      fileName: embedded.fileName,
      jsonText: embedded.jsonText,
    };
  }

  // Allow https:// (or upgrade explicit www. links cleanly to https://)
  const candidate = /^www\.[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(trimmed)
    ? `https://${trimmed}`
    : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' && parsed.hostname.includes('.')) {
      return {
        kind: 'url',
        raw: trimmed,
        url: parsed.toString(),
        host: parsed.hostname,
      };
    }
  } catch {
    // Fall through to plain text
  }

  return { kind: 'text', raw: trimmed };
}

export function createFileFromEmbeddedBrush(fileName: string, jsonText: string): File {
  return new File([jsonText], fileName, { type: 'application/json' });
}

export async function fetchBrushFromRemoteUrl(url: string): Promise<RemoteBrushFetchResult> {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return { kind: 'error', error: 'Enter a valid HTTPS brush link.' };
  }

  let response: Response;
  try {
    response = await fetch('/api/brushes/fetch-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, application/octet-stream',
      },
      body: JSON.stringify({ url }),
    });
  } catch {
    return {
      kind: 'error',
      error: 'Network error while fetching the brush link. Check your connection or open the link directly.',
    };
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const brushKindHeader = response.headers.get('x-gurat-brush-kind');

  // Direct brush binary downloaded cleanly by our proxy
  if (response.ok && brushKindHeader === 'file') {
    const buf = await response.arrayBuffer();
    const fileName = response.headers.get('x-gurat-brush-filename') || 'downloaded-brush.bundle';
    const finalUrl = response.headers.get('x-gurat-brush-final-url') || url;
    const file = new File([buf], fileName, { type: 'application/octet-stream' });
    return { kind: 'file', file, finalUrl };
  }

  // Static preview (no Cloudflare Pages Functions backend running): fall back cleanly to open link
  if (contentType.includes('text/html')) {
    return {
      kind: 'webpage',
      finalUrl: url,
      host,
      pageTitle: null,
      offlinePreview: true,
    };
  }

  if (contentType.includes('application/json')) {
    try {
      const data = (await response.json()) as {
        kind?: string;
        finalUrl?: string;
        host?: string;
        pageTitle?: string | null;
        error?: string;
      };
      if (response.ok && data.kind === 'webpage' && data.finalUrl) {
        return {
          kind: 'webpage',
          finalUrl: data.finalUrl,
          host: data.host || host,
          pageTitle: data.pageTitle ?? null,
        };
      }
      if (!response.ok) {
        return {
          kind: 'error',
          error: data.error || `Could not download brush file (HTTP ${response.status}).`,
        };
      }
    } catch {
      return { kind: 'error', error: 'Unexpected response from brush download service.' };
    }
  }

  return {
    kind: 'error',
    error: `Could not download brush file (HTTP ${response.status}).`,
  };
}
