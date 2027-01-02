import {
  checkRateLimit,
  errorResponse,
  getClientIpHash,
  jsonResponse,
  readJsonBody,
  sanitizeFilenameSegment,
  sanitizeText,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export const MAX_REMOTE_BRUSH_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_REDIRECTS = 6;
const FETCH_TIMEOUT_MS = 18_000;

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

const KNOWN_BRUSH_EXT_RE =
  /\.(guratbrush|kpp|bundle|brushset|brush|sut|abr|gbr|myb|zip|png|json)$/i;

export interface DetectedBrushLink {
  url: string;
  label: string;
}

export function isSafeRemoteBrushUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, error: 'Enter a valid HTTPS brush URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only HTTPS brush download links are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Only standard HTTPS port (443) is allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || !host.includes('.')) {
    return { ok: false, error: 'URL must target a public internet domain.' };
  }
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.home.arpa') ||
    IPV4_RE.test(host) ||
    host.includes(':') ||
    host.startsWith('[')
  ) {
    return { ok: false, error: 'Private, loopback, or IP-literal hosts are not allowed.' };
  }

  return { ok: true, url: parsed };
}

/**
 * Rewrites common public cloud-share URLs into direct download links when possible.
 */
export function normalizeCloudBrushUrl(input: URL): URL {
  const host = input.hostname.toLowerCase();

  // Google Drive: /file/d/<ID>/view, /open?id=<ID>, or /uc?id=<ID>
  if (host === 'drive.google.com') {
    const fileMatch = /^\/file\/d\/([a-zA-Z0-9_-]{10,120})/.exec(input.pathname);
    const idParam = input.searchParams.get('id');
    const fileId =
      fileMatch?.[1] ?? (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam) ? idParam : null);
    if (fileId) {
      return new URL(
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
      );
    }
  }

  // Dropbox: force dl=1 for direct download while preserving share tokens (rlkey, st)
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    const next = new URL(input.toString());
    next.searchParams.delete('raw');
    next.searchParams.set('dl', '1');
    return next;
  }

  // GitHub file blob -> raw.githubusercontent.com
  if (host === 'github.com') {
    const blobMatch = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(input.pathname);
    if (blobMatch) {
      return new URL(
        `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`,
      );
    }
  }

  // OneDrive public share link
  if (host === 'onedrive.live.com' && !input.searchParams.has('download')) {
    const next = new URL(input.toString());
    next.searchParams.set('download', '1');
    return next;
  }

  return input;
}

function sniffFallbackFilename(bytes: Uint8Array): string {
  // SQLite 3 (Clip Studio .sut)
  if (
    bytes.length >= 16 &&
    bytes[0] === 0x53 &&
    bytes[1] === 0x51 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x69 &&
    bytes[4] === 0x74 &&
    bytes[5] === 0x65
  ) {
    return 'remote-brush.sut';
  }
  // ZIP archive (.bundle, .brushset, .brush, or generic brush .zip)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    return 'remote-brush.zip';
  }
  // PNG (.kpp or PNG brush tip)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'remote-brush.png';
  }
  // GIMP .gbr
  if (
    bytes.length >= 24 &&
    bytes[20] === 0x47 &&
    bytes[21] === 0x49 &&
    bytes[22] === 0x4d &&
    bytes[23] === 0x50
  ) {
    return 'remote-brush.gbr';
  }
  // JSON (.guratbrush or MyPaint .myb)
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.length, 32)))
    .trimStart();
  if (head.startsWith('{')) {
    return 'remote-brush.guratbrush';
  }
  // Photoshop .abr
  if (bytes.length >= 8) {
    const ver = (bytes[0] << 8) | bytes[1];
    if (ver === 1 || ver === 2 || ver === 6 || ver === 10) {
      return 'remote-brush.abr';
    }
  }
  return 'remote-brush';
}

function extractFilenameFromHeaders(headers: Headers, finalUrl: URL, bytes: Uint8Array): string {
  const cd = headers.get('content-disposition') ?? '';
  const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(cd);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      const clean = sanitizeFilenameSegment(decoded, '');
      if (clean) return clean;
    } catch {
      // fall through
    }
  }
  const plainMatch = /filename="?([^";\r\n]+)"?/i.exec(cd);
  if (plainMatch?.[1]) {
    const clean = sanitizeFilenameSegment(plainMatch[1].trim(), '');
    if (clean) return clean;
  }

  const lastSegment = finalUrl.pathname.split('/').filter(Boolean).pop() ?? '';
  if (lastSegment) {
    try {
      const clean = sanitizeFilenameSegment(decodeURIComponent(lastSegment), '');
      if (clean && KNOWN_BRUSH_EXT_RE.test(clean)) return clean;
    } catch {
      const clean = sanitizeFilenameSegment(lastSegment, '');
      if (clean && KNOWN_BRUSH_EXT_RE.test(clean)) return clean;
    }
  }

  return sniffFallbackFilename(bytes);
}

function looksLikeHtmlBytes(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.byteLength, 512)))
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.includes('<title>')
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');
}

function extractHtmlTitle(htmlBytes: Uint8Array): string | null {
  const snippet = new TextDecoder('utf-8', { fatal: false }).decode(
    htmlBytes.subarray(0, Math.min(htmlBytes.byteLength, 16_384)),
  );
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(snippet);
  if (!match?.[1]) return null;
  const clean = sanitizeText(decodeHtmlEntities(match[1]), 120);
  return clean || null;
}

/**
 * Parses Google Drive's virus-scan warning HTML form so large public brush packs
 * download directly without forcing a manual confirmation click.
 */
function extractGoogleDriveConfirmUrl(htmlBytes: Uint8Array, baseUrl: URL): URL | null {
  const host = baseUrl.hostname.toLowerCase();
  if (host !== 'drive.google.com' && host !== 'drive.usercontent.google.com') {
    return null;
  }
  const html = new TextDecoder('utf-8', { fatal: false }).decode(
    htmlBytes.subarray(0, Math.min(htmlBytes.byteLength, 65_536)),
  );
  const formMatch =
    /<form[^>]+id=["']download-form["'][^>]+action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i.exec(
      html,
    ) ??
    /<form[^>]+action=["'](https:\/\/drive\.usercontent\.google\.com\/download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i.exec(
      html,
    );
  if (!formMatch) return null;

  let actionUrl: URL;
  try {
    actionUrl = new URL(decodeHtmlEntities(formMatch[1]), baseUrl);
  } catch {
    return null;
  }
  const formBody = formMatch[2];
  const inputRe = /<input[^>]+type=["']hidden["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = inputRe.exec(formBody)) !== null) {
    const tag = m[0];
    const nameMatch = /name=["']([^"']+)["']/i.exec(tag);
    const valueMatch = /value=["']([^"']*)["']/i.exec(tag);
    if (nameMatch?.[1]) {
      actionUrl.searchParams.set(
        decodeHtmlEntities(nameMatch[1]),
        decodeHtmlEntities(valueMatch?.[1] ?? ''),
      );
    }
  }
  if (!actionUrl.searchParams.has('confirm')) {
    actionUrl.searchParams.set('confirm', 't');
  }
  return actionUrl;
}

function isLikelyBrushDownloadUrl(candidate: URL): boolean {
  const pathLower = candidate.pathname.toLowerCase();
  if (/\.(guratbrush|kpp|bundle|brushset|brush|sut|abr|gbr|myb|zip)$/i.test(pathLower)) {
    return true;
  }
  const host = candidate.hostname.toLowerCase();
  if (host === 'drive.google.com' && (/^\/file\/d\//.test(pathLower) || pathLower === '/uc' || pathLower === '/open')) {
    return true;
  }
  if (host === 'drive.usercontent.google.com' && pathLower === '/download') {
    return true;
  }
  if ((host === 'dropbox.com' || host === 'www.dropbox.com') && (/^\/s\//.test(pathLower) || /^\/scl\/fi\//.test(pathLower))) {
    return true;
  }
  if (host === 'raw.githubusercontent.com') {
    return true;
  }
  if (host === 'github.com' && /\/releases\/download\//.test(pathLower)) {
    return true;
  }
  return false;
}

/**
 * Extracts safe direct brush download links from an HTML landing/resource page
 * (for example Linktree, GitHub releases, Carrd, or artist blogs).
 */
export function extractBrushLinksFromHtml(
  htmlBytes: Uint8Array,
  baseUrl: URL,
): DetectedBrushLink[] {
  const html = new TextDecoder('utf-8', { fatal: false }).decode(
    htmlBytes.subarray(0, Math.min(htmlBytes.byteLength, 131_072)),
  );
  const anchorRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const results: DetectedBrushLink[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = anchorRe.exec(html)) !== null && results.length < 6) {
    const rawHref = decodeHtmlEntities(match[1]).trim();
    if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    const safe = isSafeRemoteBrushUrl(resolved.toString());
    if (!safe.ok || !isLikelyBrushDownloadUrl(safe.url)) {
      continue;
    }
    const canonical = safe.url.toString();
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const strippedText = match[2].replace(/<[^>]+>/g, ' ');
    const textLabel = sanitizeText(decodeHtmlEntities(strippedText), 72);
    const fallbackSeg = safe.url.pathname.split('/').filter(Boolean).pop() ?? safe.url.hostname;
    const label = textLabel || sanitizeText(fallbackSeg, 72) || safe.url.hostname;
    results.push({ url: canonical, label });
  }

  return results;
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; error: string }> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, error: 'Remote brush file exceeds the 25 MB maximum size limit.' };
    }
  }

  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      return { ok: false, error: 'Remote brush file exceeds the 25 MB maximum size limit.' };
    }
    return { ok: true, bytes: new Uint8Array(buf) };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: 'Remote brush file exceeds the 25 MB maximum size limit.' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, error: 'Failed while downloading remote brush file.' };
  }

  const merged = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

async function followSafeRedirects(
  startUrl: URL,
): Promise<{ ok: true; response: Response; finalUrl: URL } | { ok: false; error: string; status: number }> {
  let currentUrl = normalizeCloudBrushUrl(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const hopCheck = isSafeRemoteBrushUrl(currentUrl.toString());
    if (!hopCheck.ok) {
      return { ok: false, error: hopCheck.error, status: 400 };
    }

    let resp: Response;
    try {
      resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: '*/*',
          'User-Agent': 'GuratStudioBrushImporter/1.0 (+https://gurat.pages.dev)',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      return {
        ok: false,
        error: 'Could not reach the brush link. Open the page directly in your browser to download it.',
        status: 502,
      };
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        return { ok: false, error: 'Remote host returned an invalid redirect.', status: 502 };
      }
      if (hop === MAX_REDIRECTS) {
        return { ok: false, error: 'Too many redirects while resolving brush link.', status: 502 };
      }
      try {
        currentUrl = normalizeCloudBrushUrl(new URL(location, currentUrl));
      } catch {
        return { ok: false, error: 'Invalid redirect URL returned by remote host.', status: 502 };
      }
      continue;
    }

    return { ok: true, response: resp, finalUrl: currentUrl };
  }

  return { ok: false, error: 'Could not resolve brush download link.', status: 502 };
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (env.DB) {
    const ipHash = await getClientIpHash(request);
    const limit = await checkRateLimit(env.DB, `brush_fetch_url:${ipHash}`, 20, 600);
    if (!limit.allowed) {
      return errorResponse(
        'Too many brush download requests. Please wait a few minutes and try again.',
        429,
        undefined,
        { 'Retry-After': String(limit.retryAfterSec) },
      );
    }
  }

  const body = await readJsonBody<{ url?: unknown }>(request);
  if (!body || typeof body.url !== 'string') {
    return errorResponse('A valid HTTPS url is required.', 400);
  }

  const initialCheck = isSafeRemoteBrushUrl(body.url);
  if (!initialCheck.ok) {
    return errorResponse(initialCheck.error, 400);
  }

  let resolved = await followSafeRedirects(initialCheck.url);
  if (!resolved.ok) {
    return errorResponse(resolved.error, resolved.status);
  }

  let upstreamResponse = resolved.response;
  let finalUrl = resolved.finalUrl;
  let contentType = (upstreamResponse.headers.get('content-type') ?? '').toLowerCase();

  // If the remote server returns a webpage (including login/storefront/403 anti-bot page on a store),
  // surface it cleanly as a webpage link so the user can open and download manually.
  if (!upstreamResponse.ok) {
    if (contentType.includes('text/html') || upstreamResponse.status === 401 || upstreamResponse.status === 403) {
      return jsonResponse(
        {
          kind: 'webpage',
          finalUrl: finalUrl.toString(),
          host: finalUrl.hostname,
          pageTitle: null,
          detectedLinks: [],
        },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }
    return errorResponse(
      `Remote server responded with HTTP ${upstreamResponse.status}. Open the link in your browser to download manually.`,
      502,
    );
  }

  let bounded = await readBoundedBytes(upstreamResponse, MAX_REMOTE_BRUSH_BYTES);
  if (!bounded.ok) {
    return errorResponse(bounded.error, 413);
  }

  if (bounded.bytes.byteLength === 0) {
    return errorResponse('Remote brush file is empty.', 422);
  }

  if (contentType.includes('text/html') || looksLikeHtmlBytes(bounded.bytes)) {
    // Handle Google Drive virus-scan interstitial automatically when possible
    const driveConfirmUrl = extractGoogleDriveConfirmUrl(bounded.bytes, finalUrl);
    if (driveConfirmUrl) {
      const confirmed = await followSafeRedirects(driveConfirmUrl);
      if (confirmed.ok && confirmed.response.ok) {
        const confirmedBytes = await readBoundedBytes(confirmed.response, MAX_REMOTE_BRUSH_BYTES);
        const confirmedType = (confirmed.response.headers.get('content-type') ?? '').toLowerCase();
        if (
          confirmedBytes.ok &&
          confirmedBytes.bytes.byteLength > 0 &&
          !confirmedType.includes('text/html') &&
          !looksLikeHtmlBytes(confirmedBytes.bytes)
        ) {
          upstreamResponse = confirmed.response;
          finalUrl = confirmed.finalUrl;
          contentType = confirmedType;
          bounded = confirmedBytes;
        }
      }
    }
  }

  if (contentType.includes('text/html') || looksLikeHtmlBytes(bounded.bytes)) {
    return jsonResponse(
      {
        kind: 'webpage',
        finalUrl: finalUrl.toString(),
        host: finalUrl.hostname,
        pageTitle: extractHtmlTitle(bounded.bytes),
        detectedLinks: extractBrushLinksFromHtml(bounded.bytes, finalUrl),
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  const fileName = extractFilenameFromHeaders(upstreamResponse.headers, finalUrl, bounded.bytes);
  return new Response(bounded.bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Gurat-Brush-Kind': 'file',
      'X-Gurat-Brush-Filename': fileName,
      'X-Gurat-Brush-Final-Url': finalUrl.toString(),
    },
  });
}
