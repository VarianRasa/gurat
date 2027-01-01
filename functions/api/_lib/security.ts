import type { D1Database, OAuthProvider, PagesEnv } from './types.ts';

export const SESSION_COOKIE_NAME = 'gurat_session';
export const OAUTH_STATE_COOKIE_NAME = 'gurat_oauth_state';
export const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
export const OAUTH_STATE_TTL_SEC = 10 * 60; // 10 minutes
export const PBKDF2_ITERATIONS = 100_000;
export const PBKDF2_KEY_BYTES = 32;
export const PASSWORD_SALT_BYTES = 16;

export const MAX_ARTWORK_PROJECT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_CLOUD_PROJECT_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_CLOUD_PROJECTS_PER_USER = 100;
export const MAX_BRUSH_JSON_BYTES = 512 * 1024; // 512 KB
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_ARTWORKS_PER_USER = 50;
export const MAX_BRUSHES_PER_USER = 50;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-z0-9_-]{3,24}$/;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function generateUuid(): string {
  return crypto.randomUUID();
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const buf = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buf);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const buf = new ArrayBuffer(binary.length);
    const out = new Uint8Array(buf);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function utf8ToBytes(input: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(input);
  const buf = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buf);
  out.set(encoded);
  return out;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  return timingSafeEqualBytes(utf8ToBytes(a), utf8ToBytes(b));
}

export function generateOpaqueToken(bytes = 32): string {
  const buf = new Uint8Array(new ArrayBuffer(bytes));
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

export async function sha256Bytes(input: string | Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const data = typeof input === 'string' ? utf8ToBytes(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string): Promise<string> {
  return bytesToHex(await sha256Bytes(input));
}

export async function sha512Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-512', utf8ToBytes(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Bytes(
  secret: string,
  message: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8ToBytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, utf8ToBytes(message));
  return new Uint8Array(sig);
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  return bytesToHex(await hmacSha256Bytes(secret, message));
}

export async function hashPassword(password: string): Promise<{ hashHex: string; saltHex: string }> {
  const salt = new Uint8Array(new ArrayBuffer(PASSWORD_SALT_BYTES));
  crypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(password, salt);
  return { hashHex, saltHex: bytesToHex(salt) };
}

async function derivePbkdf2Hex(password: string, salt: Uint8Array<ArrayBuffer>): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    utf8ToBytes(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    PBKDF2_KEY_BYTES * 8,
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function verifyPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string,
): Promise<boolean> {
  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHashHex);
  if (!salt || !expected || expected.length !== PBKDF2_KEY_BYTES) {
    return false;
  }
  const actualHex = await derivePbkdf2Hex(password, salt);
  const actual = hexToBytes(actualHex);
  if (!actual) return false;
  return timingSafeEqualBytes(actual, expected);
}

export function isSecureRequest(request: Request): boolean {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie');
  if (!header) return {};
  const result: Record<string, string> = {};
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function buildCookie(
  name: string,
  value: string,
  options: { maxAgeSec: number; isSecure: boolean; sameSite?: 'Lax' | 'Strict' },
): string {
  const sameSite = options.sameSite ?? 'Lax';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSec))}`,
  ];
  if (options.isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildSessionCookie(
  token: string,
  maxAgeSec = SESSION_TTL_SEC,
  isSecure = true,
): string {
  return buildCookie(SESSION_COOKIE_NAME, token, { maxAgeSec, isSecure, sameSite: 'Lax' });
}

export function buildClearSessionCookie(isSecure = true): string {
  return buildCookie(SESSION_COOKIE_NAME, '', { maxAgeSec: 0, isSecure, sameSite: 'Lax' });
}

function safeOrigin(raw: string | undefined): string | null {
  if (!raw || raw === 'null') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getAllowedOrigins(request: Request, env: PagesEnv): Set<string> {
  const allowed = new Set<string>();
  const reqOrigin = safeOrigin(request.url);
  if (reqOrigin) allowed.add(reqOrigin);
  const envOrigin = safeOrigin(env.APP_ORIGIN);
  if (envOrigin) allowed.add(envOrigin);
  return allowed;
}

export function getCanonicalAppOrigin(request: Request, env: PagesEnv): string {
  const envOrigin = safeOrigin(env.APP_ORIGIN);
  if (envOrigin) return envOrigin;
  const reqOrigin = safeOrigin(request.url);
  return reqOrigin ?? 'https://gurat.pages.dev';
}

export function validateCsrfOrigin(request: Request, env: PagesEnv): Response | null {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return null;
  }

  const allowed = getAllowedOrigins(request, env);
  const originHeader = request.headers.get('Origin');
  if (originHeader !== null) {
    const parsedOrigin = safeOrigin(originHeader);
    if (!parsedOrigin || !allowed.has(parsedOrigin)) {
      return errorResponse('Cross-origin request rejected', 403);
    }
    return null;
  }

  const refererHeader = request.headers.get('Referer');
  if (refererHeader !== null) {
    const parsedReferer = safeOrigin(refererHeader);
    if (!parsedReferer || !allowed.has(parsedReferer)) {
      return errorResponse('Cross-origin request rejected', 403);
    }
    return null;
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && fetchSite !== 'same-origin') {
    return errorResponse('Cross-origin request rejected', 403);
  }

  return null;
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export async function getClientIpHash(request: Request): Promise<string> {
  return (await sha256Hex(getClientIp(request))).slice(0, 32);
}

export async function checkRateLimit(
  db: D1Database,
  key: string,
  maxRequests: number,
  windowSec: number,
  currentSec = nowSec(),
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const newExpiresAt = currentSec + windowSec;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_start, expires_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.window_start END,
         expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END
       RETURNING count, window_start, expires_at`,
    )
    .bind(
      key,
      currentSec,
      newExpiresAt,
      currentSec,
      currentSec,
      currentSec,
      currentSec,
      newExpiresAt,
    )
    .first<{ count: number; window_start: number; expires_at: number }>();

  const count = row?.count ?? 1;
  const expiresAt = row?.expires_at ?? newExpiresAt;
  const retryAfterSec = Math.max(1, expiresAt - currentSec);
  return {
    allowed: count <= maxRequests,
    retryAfterSec,
  };
}

export function getOAuthSigningSecret(env: PagesEnv, provider: OAuthProvider): string | null {
  const candidate =
    env.OAUTH_STATE_SECRET ||
    (provider === 'google' ? env.GOOGLE_CLIENT_SECRET : env.GITHUB_CLIENT_SECRET) ||
    '';
  return candidate.length >= 16 ? candidate : null;
}

export interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  provider: OAuthProvider;
  exp: number;
}

export async function signOAuthStateCookie(
  payload: OAuthStatePayload,
  secret: string,
  isSecure: boolean,
): Promise<string> {
  const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  const sig = bytesToBase64Url(await hmacSha256Bytes(secret, encodedPayload));
  return buildCookie(OAUTH_STATE_COOKIE_NAME, `${encodedPayload}.${sig}`, {
    maxAgeSec: OAUTH_STATE_TTL_SEC,
    isSecure,
    sameSite: 'Lax',
  });
}

export function buildClearOAuthStateCookie(isSecure: boolean): string {
  return buildCookie(OAUTH_STATE_COOKIE_NAME, '', { maxAgeSec: 0, isSecure, sameSite: 'Lax' });
}

export async function verifyOAuthStateCookie(
  cookieValue: string | undefined,
  secret: string,
  expectedProvider: OAuthProvider,
  expectedState: string,
  currentSec = nowSec(),
): Promise<OAuthStatePayload | null> {
  if (!cookieValue || !expectedState) return null;
  const parts = cookieValue.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  const providedSig = base64UrlToBytes(encodedSig);
  if (!providedSig) return null;

  const expectedSig = await hmacSha256Bytes(secret, encodedPayload);
  if (!timingSafeEqualBytes(providedSig, expectedSig)) return null;

  const payloadBytes = base64UrlToBytes(encodedPayload);
  if (!payloadBytes) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (
    obj.provider !== expectedProvider ||
    typeof obj.state !== 'string' ||
    typeof obj.codeVerifier !== 'string' ||
    obj.codeVerifier.length < 32 ||
    typeof obj.exp !== 'number' ||
    obj.exp <= currentSec
  ) {
    return null;
  }

  if (!timingSafeEqualStrings(obj.state, expectedState)) {
    return null;
  }

  return {
    state: obj.state,
    codeVerifier: obj.codeVerifier,
    provider: expectedProvider,
    exp: obj.exp,
  };
}

export function validateEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function validateUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const username = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) return null;
  return username;
}

export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < 8 || raw.length > 128) return null;
  return raw;
}

export function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

export function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function slugifyUsername(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return cleaned.length >= 3 ? cleaned : 'artist';
}

export function sanitizeFilenameSegment(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

export interface DecodedImage {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
  ext: 'png' | 'jpg' | 'webp';
}

export function validateSafeImageDataUrl(raw: unknown, maxBytes = MAX_IMAGE_BYTES): boolean {
  return decodeBase64DataUrlToBytes(raw, maxBytes) !== null;
}

export function decodeBase64DataUrlToBytes(
  raw: unknown,
  maxBytes = MAX_IMAGE_BYTES,
): DecodedImage | null {
  if (typeof raw !== 'string') return null;
  const match = IMAGE_DATA_URL_RE.exec(raw.trim());
  if (!match) return null;
  const rawSubtype = match[1].toLowerCase();
  const base64 = match[2];
  // Quick upper-bound check before decoding
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes === 0 || estimatedBytes > maxBytes + 4) return null;

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  if (binary.length === 0 || binary.length > maxBytes) return null;

  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const contentType: DecodedImage['contentType'] =
    rawSubtype === 'png' ? 'image/png' : rawSubtype === 'webp' ? 'image/webp' : 'image/jpeg';
  const ext: DecodedImage['ext'] =
    contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';

  return { bytes, contentType, ext };
}

export function utf8ByteLength(input: string): number {
  return textEncoder.encode(input).byteLength;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string | string[]>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (Array.isArray(value)) {
        for (const v of value) headers.append(key, v);
      } else {
        headers.set(key, value);
      }
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(
  message: string,
  status: number,
  extra?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse({ error: message, ...extra }, status, extraHeaders);
}

export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
): Promise<T | null> {
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function getParamString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export function isSandboxPaymentsEnabled(env: PagesEnv): boolean {
  return env.ENABLE_SANDBOX_PAYMENTS === 'true';
}

export function isGoogleOAuthEnabled(env: PagesEnv): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET &&
      getOAuthSigningSecret(env, 'google'),
  );
}

export function isGithubOAuthEnabled(env: PagesEnv): boolean {
  return Boolean(
    env.GITHUB_CLIENT_ID &&
      env.GITHUB_CLIENT_SECRET &&
      getOAuthSigningSecret(env, 'github'),
  );
}

export function isStripeEnabled(env: PagesEnv): boolean {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
}

export function isMidtransEnabled(env: PagesEnv): boolean {
  return Boolean(env.MIDTRANS_SERVER_KEY);
}
