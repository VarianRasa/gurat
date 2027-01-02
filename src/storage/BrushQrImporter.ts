export interface DetectedBrushLink {
  url: string;
  label: string;
}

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
      detectedLinks?: DetectedBrushLink[];
      offlinePreview?: boolean;
    }
  | {
      kind: 'error';
      error: string;
      aborted?: boolean;
    };

export type DocumentExtractionResult =
  | {
      kind: 'embedded-brush';
      fileName: string;
      jsonText: string;
    }
  | {
      kind: 'links';
      links: DetectedBrushLink[];
      sourceName: string;
    }
  | {
      kind: 'empty';
      message: string;
    };

const MAX_QR_SCAN_DIM = 2200;

const DIRECT_BRUSH_EXTENSIONS = new Set([
  '.guratbrush',
  '.kpp',
  '.bundle',
  '.brushset',
  '.brush',
  '.sut',
  '.abr',
  '.gbr',
  '.myb',
  '.zip',
]);

const DOCUMENT_EXTENSIONS = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.html',
  '.htm',
  '.url',
  '.webloc',
  '.json',
]);

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.svg',
  '.avif',
]);

function getLowerExtension(fileName: string): string {
  const clean = fileName.replace(/^.*[/\\]/, '').toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

export function isDirectBrushFile(file: { name: string; type?: string }): boolean {
  return DIRECT_BRUSH_EXTENSIONS.has(getLowerExtension(file.name));
}

export function isDocumentFile(file: { name: string; type?: string }): boolean {
  const ext = getLowerExtension(file.name);
  if (DOCUMENT_EXTENSIONS.has(ext)) return true;
  const mime = (file.type ?? '').toLowerCase();
  return (
    mime === 'application/pdf' ||
    mime === 'application/json' ||
    mime === 'text/plain' ||
    mime === 'text/html' ||
    mime === 'text/markdown'
  );
}

export function isImageFile(file: { name: string; type?: string }): boolean {
  const mime = (file.type ?? '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return IMAGE_EXTENSIONS.has(getLowerExtension(file.name));
}

type JsQrFn = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' },
) => { data: string } | null;

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

let cachedJsQr: JsQrFn | null = null;
let cachedBarcodeDetector: NativeBarcodeDetector | false | null = null;

function getNativeBarcodeDetector(): NativeBarcodeDetector | null {
  if (cachedBarcodeDetector !== null) {
    return cachedBarcodeDetector === false ? null : cachedBarcodeDetector;
  }
  const ctor = (globalThis as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => NativeBarcodeDetector;
  }).BarcodeDetector;
  if (typeof ctor !== 'function') {
    cachedBarcodeDetector = false;
    return null;
  }
  try {
    cachedBarcodeDetector = new ctor({ formats: ['qr_code'] });
    return cachedBarcodeDetector;
  } catch {
    cachedBarcodeDetector = false;
    return null;
  }
}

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

/**
 * Produces a high-contrast binarized RGBA copy using Otsu's threshold so
 * tinted, low-contrast, or JPEG-noisy brush sheet QR codes decode cleanly.
 */
function binarizeRgba(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const pixelCount = width * height;
  const gray = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; p < pixelCount; i += 4, p++) {
    const lum = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    gray[p] = lum;
    hist[lum] += 1;
  }

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = pixelCount - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }

  const out = new Uint8ClampedArray(pixelCount * 4);
  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const v = gray[p] > threshold ? 255 : 0;
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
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
 * Scans the full canvas (native BarcodeDetector fast path + jsQR), then falls back to
 * corner quadrants, tighter corner crops, and Otsu high-contrast binarization so QR codes
 * tucked into dense brush preview sheets decode reliably.
 */
export async function decodeQrFromCanvas(
  canvas: HTMLCanvasElement,
  options?: { fastOnly?: boolean },
): Promise<string | null> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) {
    return null;
  }

  // Native hardware-accelerated QR detector when available (Chrome/Edge/Android)
  const nativeDetector = getNativeBarcodeDetector();
  if (nativeDetector) {
    try {
      const codes = await nativeDetector.detect(canvas);
      const hit = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim().length > 0);
      if (hit?.rawValue) {
        return hit.rawValue.trim();
      }
    } catch {
      // Fall back cleanly to jsQR
    }
  }

  const w = canvas.width;
  const h = canvas.height;
  const full = ctx.getImageData(0, 0, w, h);
  const fullHit = await decodeQrFromRgba(full.data, full.width, full.height);
  if (fullHit) return fullHit;

  if (options?.fastOnly) {
    const centerW = Math.ceil(w * 0.65);
    const centerH = Math.ceil(h * 0.65);
    const cx = Math.floor((w - centerW) / 2);
    const cy = Math.floor((h - centerH) / 2);
    const centerSlice = ctx.getImageData(cx, cy, centerW, centerH);
    const centerHit = await decodeQrFromRgba(centerSlice.data, centerSlice.width, centerSlice.height);
    if (centerHit) return centerHit;
    return null;
  }

  if (w >= 160 && h >= 160) {
    const halfW = Math.ceil(w * 0.56);
    const halfH = Math.ceil(h * 0.56);
    const tightW = Math.ceil(w * 0.44);
    const tightH = Math.ceil(h * 0.44);
    const regions: Array<[number, number, number, number]> = [
      [0, h - halfH, halfW, halfH], // bottom-left (common on brush preview sheets)
      [w - halfW, h - halfH, halfW, halfH], // bottom-right
      [0, 0, halfW, halfH], // top-left
      [w - halfW, 0, halfW, halfH], // top-right
      [Math.floor((w - halfW) / 2), Math.floor((h - halfH) / 2), halfW, halfH], // center
      [0, h - tightH, tightW, tightH], // tight bottom-left
      [w - tightW, h - tightH, tightW, tightH], // tight bottom-right
      [Math.floor((w - tightW) / 2), h - tightH, tightW, tightH], // bottom-center
    ];

    for (const [rx, ry, rw, rh] of regions) {
      const sx = Math.max(0, Math.min(w - 1, rx));
      const sy = Math.max(0, Math.min(h - 1, ry));
      const sw = Math.max(1, Math.min(w - sx, rw));
      const sh = Math.max(1, Math.min(h - sy, rh));
      const slice = ctx.getImageData(sx, sy, sw, sh);
      const hit = await decodeQrFromRgba(slice.data, slice.width, slice.height);
      if (hit) return hit;

      const bin = binarizeRgba(slice.data, slice.width, slice.height);
      const binHit = await decodeQrFromRgba(bin, slice.width, slice.height);
      if (binHit) return binHit;
    }
  }

  // Final high-contrast pass over the full canvas
  const fullBin = binarizeRgba(full.data, full.width, full.height);
  return await decodeQrFromRgba(fullBin, full.width, full.height);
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
    // Paint solid white backdrop first so transparent PNG/SVG QR codes keep contrast
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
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

function normalizeCandidateUrl(rawCandidate: string): { url: string; host: string } | null {
  let candidate = rawCandidate.trim().replace(/[)>.,;:'"!]+$/, '');
  if (!candidate) return null;

  if (/^http:\/\//i.test(candidate)) {
    candidate = `https://${candidate.slice(7)}`;
  } else if (
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(candidate)
  ) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' && parsed.hostname.includes('.')) {
      return {
        url: parsed.toString(),
        host: parsed.hostname,
      };
    }
  } catch {
    return null;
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

  const directUrl = normalizeCandidateUrl(trimmed);
  if (directUrl) {
    return {
      kind: 'url',
      raw: trimmed,
      url: directUrl.url,
      host: directUrl.host,
    };
  }

  // Fallback: extract an explicit URL embedded inside pasted notes or instructions
  const inlineMatch = /(https?:\/\/[^\s<>"')]+)/i.exec(trimmed);
  if (inlineMatch?.[1]) {
    const extracted = normalizeCandidateUrl(inlineMatch[1]);
    if (extracted) {
      return {
        kind: 'url',
        raw: trimmed,
        url: extracted.url,
        host: extracted.host,
      };
    }
  }

  return { kind: 'text', raw: trimmed };
}

function scoreBrushLinkPriority(urlStr: string): number {
  const lower = urlStr.toLowerCase();
  if (/\.(guratbrush|kpp|bundle|brushset|brush|sut|abr|gbr|myb|zip)(\?|#|$)/i.test(lower)) {
    return 100;
  }
  if (
    lower.includes('drive.google.com') ||
    lower.includes('drive.usercontent.google.com') ||
    lower.includes('dropbox.com') ||
    lower.includes('raw.githubusercontent.com') ||
    lower.includes('github.com') ||
    lower.includes('mediafire.com') ||
    lower.includes('gumroad.com') ||
    lower.includes('ko-fi.com') ||
    lower.includes('patreon.com') ||
    lower.includes('onedrive.live.com') ||
    lower.includes('1drv.ms')
  ) {
    return 80;
  }
  // Deprioritize boilerplate PDF/XML schema URLs
  if (
    lower.includes('w3.org/') ||
    lower.includes('adobe.com/xap') ||
    lower.includes('purl.org/') ||
    lower.includes('schemas.openxmlformats.org') ||
    lower.includes('ns.adobe.com')
  ) {
    return -100;
  }
  return 10;
}

/**
 * Extracts embedded brush JSON or download links from a document
 * (.pdf receipt, .txt notes, .html page, .url/.webloc shortcut, or .json).
 */
export async function extractBrushFromDocument(
  file: { name: string; type?: string; arrayBuffer(): Promise<ArrayBuffer> },
): Promise<DocumentExtractionResult> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const rawText = new TextDecoder('latin1').decode(bytes);
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

  const embedded = tryExtractEmbeddedBrushJson(utf8Text);
  if (embedded) {
    return {
      kind: 'embedded-brush',
      fileName: file.name.toLowerCase().endsWith('.myb') ? file.name : embedded.fileName,
      jsonText: embedded.jsonText,
    };
  }

  const candidateUrls: string[] = [];

  // PDF Link Annotations: /URI (https://...)
  const pdfUriRe = /\/URI\s*\(([^)\r\n]+)\)/g;
  let pdfMatch: RegExpExecArray | null;
  while ((pdfMatch = pdfUriRe.exec(rawText)) !== null) {
    const unescaped = pdfMatch[1].replace(/\\([()\\])/g, '$1');
    candidateUrls.push(unescaped);
  }

  // Windows .url shortcut: URL=https://...
  const iniUrlRe = /^URL\s*=\s*(.+)$/gim;
  let iniMatch: RegExpExecArray | null;
  while ((iniMatch = iniUrlRe.exec(utf8Text)) !== null) {
    candidateUrls.push(iniMatch[1].trim());
  }

  // Generic https:// or http:// links across text/HTML/webloc/PDF content
  const urlRe = /https?:\/\/[^\s<>"')\]\\]+/gi;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = urlRe.exec(utf8Text)) !== null) {
    candidateUrls.push(urlMatch[0]);
  }

  const ranked: Array<{ url: string; label: string; score: number }> = [];
  const seen = new Set<string>();

  for (const rawCandidate of candidateUrls) {
    const normalized = normalizeCandidateUrl(rawCandidate);
    if (!normalized) continue;
    const score = scoreBrushLinkPriority(normalized.url);
    if (score < 0) continue;
    if (seen.has(normalized.url)) continue;
    seen.add(normalized.url);

    let label = normalized.host;
    try {
      const parsed = new URL(normalized.url);
      const lastSeg = parsed.pathname.split('/').filter(Boolean).pop();
      label = lastSeg ? `${parsed.hostname} / ${decodeURIComponent(lastSeg)}` : parsed.hostname;
    } catch {
      label = normalized.host;
    }
    ranked.push({
      url: normalized.url,
      label: label.slice(0, 80),
      score,
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  const topLinks = ranked.slice(0, 8).map(({ url, label }) => ({ url, label }));

  if (topLinks.length === 0) {
    return {
      kind: 'empty',
      message: `No brush download links or brush data found in "${file.name}". If the link is inside a scanned PDF image, take a screenshot of the QR code and upload it here.`,
    };
  }

  return {
    kind: 'links',
    links: topLinks,
    sourceName: file.name,
  };
}

export function createFileFromEmbeddedBrush(fileName: string, jsonText: string): File {
  return new File([jsonText], fileName, { type: 'application/json' });
}

export async function fetchBrushFromRemoteUrl(
  url: string,
  signal?: AbortSignal,
): Promise<RemoteBrushFetchResult> {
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
      signal,
    });
  } catch (err) {
    if ((err instanceof DOMException && err.name === 'AbortError') || signal?.aborted) {
      return { kind: 'error', error: 'Download cancelled.', aborted: true };
    }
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
    const fileName = response.headers.get('x-gurat-brush-filename') || 'remote-brush';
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
      detectedLinks: [],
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
        detectedLinks?: DetectedBrushLink[];
        error?: string;
      };
      if (response.ok && data.kind === 'webpage' && data.finalUrl) {
        return {
          kind: 'webpage',
          finalUrl: data.finalUrl,
          host: data.host || host,
          pageTitle: data.pageTitle ?? null,
          detectedLinks: Array.isArray(data.detectedLinks) ? data.detectedLinks : [],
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
