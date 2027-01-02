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
const MAX_REDIRECTS = 4;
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

  // Google Drive: /file/d/<ID>/view or /open?id=<ID>
  if (host === 'drive.google.com') {
    const fileMatch = /^\/file\/d\/([a-zA-Z0-9_-]{10,120})/.exec(input.pathname);
    const idParam = input.searchParams.get('id');
    const fileId = fileMatch?.[1] ?? (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam) ? idParam : null);
    if (fileId) {
      return new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`);
    }
  }

  // Dropbox: force dl=1 for direct download
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    const next = new URL(input.toString());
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

  return input;
}

function extractFilenameFromHeaders(headers: Headers, finalUrl: URL): string {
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
      if (clean) return clean;
    } catch {
      const clean = sanitizeFilenameSegment(lastSegment, '');
      if (clean) return clean;
    }
  }

  return 'remote-brush.bundle';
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

function extractHtmlTitle(htmlBytes: Uint8Array): string | null {
  const snippet = new TextDecoder('utf-8', { fatal: false }).decode(
    htmlBytes.subarray(0, Math.min(htmlBytes.byteLength, 16_384)),
  );
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(snippet);
  if (!match?.[1]) return null;
  const decoded = match[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');
  const clean = sanitizeText(decoded, 120);
  return clean || null;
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

  let currentUrl = normalizeCloudBrushUrl(initialCheck.url);
  let upstreamResponse: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const hopCheck = isSafeRemoteBrushUrl(currentUrl.toString());
    if (!hopCheck.ok) {
      return errorResponse(hopCheck.error, 400);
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
      return errorResponse('Could not reach the brush link. Open the page directly in your browser to download it.', 502);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        return errorResponse('Remote host returned an invalid redirect.', 502);
      }
      if (hop === MAX_REDIRECTS) {
        return errorResponse('Too many redirects while resolving brush link.', 502);
      }
      try {
        currentUrl = normalizeCloudBrushUrl(new URL(location, currentUrl));
      } catch {
        return errorResponse('Invalid redirect URL returned by remote host.', 502);
      }
      continue;
    }

    upstreamResponse = resp;
    break;
  }

  if (!upstreamResponse) {
    return errorResponse('Could not resolve brush download link.', 502);
  }

  const contentType = (upstreamResponse.headers.get('content-type') ?? '').toLowerCase();

  // If the remote server returns a webpage (including login/storefront/403 anti-bot page on a store),
  // surface it cleanly as a webpage link so the user can open and download manually.
  if (!upstreamResponse.ok) {
    if (contentType.includes('text/html') || upstreamResponse.status === 401 || upstreamResponse.status === 403) {
      return jsonResponse(
        {
          kind: 'webpage',
          finalUrl: currentUrl.toString(),
          host: currentUrl.hostname,
          pageTitle: null,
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

  const bounded = await readBoundedBytes(upstreamResponse, MAX_REMOTE_BRUSH_BYTES);
  if (!bounded.ok) {
    return errorResponse(bounded.error, 413);
  }

  if (bounded.bytes.byteLength === 0) {
    return errorResponse('Remote brush file is empty.', 422);
  }

  if (contentType.includes('text/html') || looksLikeHtmlBytes(bounded.bytes)) {
    return jsonResponse(
      {
        kind: 'webpage',
        finalUrl: currentUrl.toString(),
        host: currentUrl.hostname,
        pageTitle: extractHtmlTitle(bounded.bytes),
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  const fileName = extractFilenameFromHeaders(upstreamResponse.headers, currentUrl);
  return new Response(bounded.bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Gurat-Brush-Kind': 'file',
      'X-Gurat-Brush-Filename': fileName,
      'X-Gurat-Brush-Final-Url': currentUrl.toString(),
    },
  });
}
