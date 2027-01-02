import { nowSec } from './security.ts';
import type { D1Database, PagesEnv } from './types.ts';

export const DEFAULT_FREE_AI_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const DEFAULT_DAILY_GLOBAL_LIMIT = 200;
export const DEFAULT_USER_DAILY_LIMIT = 30;
export const DEFAULT_GUEST_DAILY_LIMIT = 10;

export interface FreeAiModelDescriptor {
  id: string;
  label: string;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  reasoningLevels: Array<'off' | 'low' | 'medium' | 'high'>;
}

export const FREE_AI_AVAILABLE_MODELS: readonly FreeAiModelDescriptor[] = Object.freeze([
  {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    label: 'Llama 4 Scout 17B (Vision + 3D Tools)',
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    label: 'Mistral Small 3.1 24B (Vision + 3D Tools)',
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B Fast (3D Tools)',
    supportsVision: false,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/qwen/qwq-32b',
    label: 'QwQ 32B (Reasoning + 3D Tools)',
    supportsVision: false,
    supportsTools: true,
    supportsReasoning: true,
    reasoningLevels: ['off', 'low', 'medium', 'high'],
  },
]);

const FREE_AI_VISION_MODEL_RE =
  /(?:llama-4|llama-3\.2-\d+b-vision|mistral-small-3\.1|gemma-3|llava|qwen2\.?5?-vl|pixtral|vision|multimodal)/i;

const FREE_AI_REASONING_MODEL_RE = /(?:qwq|deepseek-r1|qwen3|thinking|reasoner)/i;

export function inferFreeAiModelSupportsVision(model: string): boolean {
  return FREE_AI_VISION_MODEL_RE.test(model);
}

export function inferFreeAiModelSupportsReasoning(model: string): boolean {
  return FREE_AI_REASONING_MODEL_RE.test(model);
}

export function resolveAllowedFreeAiModel(env: PagesEnv, requestedModel?: unknown): string {
  const defaultModel = resolveFreeAiModel(env);
  if (typeof requestedModel !== 'string') return defaultModel;
  const trimmed = requestedModel.trim();
  if (!trimmed) return defaultModel;
  if (trimmed === defaultModel) return trimmed;
  if (FREE_AI_AVAILABLE_MODELS.some((m) => m.id === trimmed)) {
    return trimmed;
  }
  return defaultModel;
}

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
const bodyTextDecoder = new TextDecoder('utf-8', { fatal: false });

export type BoundedBodyResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; reason: 'too_large' | 'read_error' };

export type BoundedJsonResult<T = Record<string, unknown>> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 413; error: string };

export async function readBoundedBodyBytes(
  source: {
    headers: Headers;
    body: ReadableStream<Uint8Array> | null;
    arrayBuffer(): Promise<ArrayBuffer>;
  },
  maxBytes: number,
): Promise<BoundedBodyResult> {
  const contentLengthHeader = source.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (source.body) {
        await source.body.cancel().catch(() => {});
      }
      return { ok: false, reason: 'too_large' };
    }
  }

  if (!source.body) {
    let buf: ArrayBuffer;
    try {
      buf = await source.arrayBuffer();
    } catch {
      return { ok: false, reason: 'read_error' };
    }
    if (buf.byteLength > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
    return { ok: true, bytes: new Uint8Array(buf) };
  }

  const reader = source.body.getReader();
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
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: 'read_error' };
  }

  const merged = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

export async function readBoundedJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes: number,
  label = 'Request payload',
): Promise<BoundedJsonResult<T>> {
  const bounded = await readBoundedBodyBytes(request, maxBytes);
  if (!bounded.ok) {
    if (bounded.reason === 'too_large') {
      const kb = Math.round(maxBytes / 1024);
      return {
        ok: false,
        status: 413,
        error: `${label} exceeds the ${kb} KB limit.`,
      };
    }
    return { ok: false, status: 400, error: 'Failed to read request body.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyTextDecoder.decode(bounded.bytes));
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'Invalid JSON payload.' };
  }
  return { ok: true, data: parsed as T };
}

export type QuotaScope = 'global' | 'user' | 'guest';

export interface FreeAiActor {
  userId?: string;
  ipHash: string;
}

export interface FreeAiQuotaStatus {
  freeTierAvailable: boolean;
  model: string;
  supportsVision: boolean;
  availableModels: FreeAiModelDescriptor[];
  remainingToday: number;
  dailyLimit: number;
  resetAt: string;
  globalRemainingToday: number;
  globalDailyLimit: number;
  fallbackConfigured: boolean;
}

export interface ConsumeQuotaResult {
  allowed: boolean;
  unavailable?: boolean;
  scope: QuotaScope;
  useFallback: boolean;
  remainingToday: number;
  dailyLimit: number;
  globalRemainingToday: number;
  globalDailyLimit: number;
  resetAt: string;
  ttlSec: number;
}

export function getUtcDateKey(nowSecValue?: number): {
  dateKey: string;
  resetAtIso: string;
  ttlSec: number;
} {
  const sec = nowSecValue ?? nowSec();
  const d = new Date(sec * 1000);
  const dateKey = d.toISOString().slice(0, 10);
  const nextMidnightMs = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    0,
    0,
    0,
  );
  const resetAtIso = new Date(nextMidnightMs).toISOString();
  const ttlSec = Math.max(1, Math.ceil(nextMidnightMs / 1000) - sec);
  return { dateKey, resetAtIso, ttlSec };
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

export function resolveFreeAiModel(env: PagesEnv): string {
  const configured = env.GURAT_FREE_AI_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_FREE_AI_MODEL;
}

export function resolveFreeAiLimits(env: PagesEnv): {
  globalDailyLimit: number;
  userDailyLimit: number;
  guestDailyLimit: number;
} {
  return {
    globalDailyLimit: parseNonNegativeInt(
      env.GURAT_FREE_DAILY_GLOBAL_LIMIT,
      DEFAULT_DAILY_GLOBAL_LIMIT,
    ),
    userDailyLimit: parseNonNegativeInt(
      env.GURAT_FREE_USER_DAILY_LIMIT,
      DEFAULT_USER_DAILY_LIMIT,
    ),
    guestDailyLimit: parseNonNegativeInt(
      env.GURAT_FREE_GUEST_DAILY_LIMIT,
      DEFAULT_GUEST_DAILY_LIMIT,
    ),
  };
}

export function validateSafeAiProxyUrl(
  raw: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, error: 'Enter a valid HTTPS AI endpoint URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only HTTPS AI endpoint URLs are allowed.' };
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

export function isFallbackConfigured(env: PagesEnv): boolean {
  const url = env.GURAT_FREE_AI_FALLBACK_URL?.trim() ?? '';
  const key = env.GURAT_FREE_AI_FALLBACK_KEY?.trim() ?? '';
  const model = env.GURAT_FREE_AI_FALLBACK_MODEL?.trim() ?? '';
  if (!url || !key || !model) return false;
  return validateSafeAiProxyUrl(url).ok;
}

export function redactSecret(text: string, secret: string): string {
  if (!text || !secret) return text;
  let result = text.split(secret).join('[REDACTED]');
  const trimmed = secret.trim();
  if (trimmed && trimmed !== secret) {
    result = result.split(trimmed).join('[REDACTED]');
  }
  if (trimmed.length >= 6) {
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed) {
      result = result.split(encoded).join('[REDACTED]');
    }
  }
  return result;
}

async function readDailyCount(
  db: D1Database,
  key: string,
  currentSec: number,
): Promise<number> {
  const row = await db
    .prepare(`SELECT count, expires_at FROM rate_limits WHERE key = ?`)
    .bind(key)
    .first<{ count: number; expires_at: number }>();
  if (!row || row.expires_at <= currentSec) return 0;
  return Math.max(0, row.count);
}

async function incrementDailyCounter(
  db: D1Database,
  key: string,
  maxRequests: number,
  ttlSec: number,
  currentSec: number,
): Promise<{ allowed: boolean; count: number }> {
  const newExpiresAt = currentSec + ttlSec;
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
  return { allowed: count <= maxRequests, count };
}

async function decrementDailyCounterBestEffort(db: D1Database, key: string): Promise<void> {
  await db
    .prepare(`UPDATE rate_limits SET count = MAX(0, count - 1) WHERE key = ?`)
    .bind(key)
    .run()
    .catch(() => {});
}

function buildDailyKeys(actor: FreeAiActor, dateKey: string): {
  globalKey: string;
  actorKey: string;
  actorScope: 'user' | 'guest';
} {
  const actorScope: 'user' | 'guest' = actor.userId ? 'user' : 'guest';
  const actorKey = actor.userId
    ? `ai_user:${actor.userId}:${dateKey}`
    : `ai_guest:${actor.ipHash}:${dateKey}`;
  return {
    globalKey: `ai_global:${dateKey}`,
    actorKey,
    actorScope,
  };
}

export async function getFreeAiQuotaStatus(
  db: D1Database | undefined,
  env: PagesEnv,
  actor: FreeAiActor,
  nowSecValue?: number,
): Promise<FreeAiQuotaStatus> {
  const currentSec = nowSecValue ?? nowSec();
  const { dateKey, resetAtIso } = getUtcDateKey(currentSec);
  const { globalDailyLimit, userDailyLimit, guestDailyLimit } = resolveFreeAiLimits(env);
  const dailyLimit = actor.userId ? userDailyLimit : guestDailyLimit;
  const fallbackConfigured = isFallbackConfigured(env);
  const model = resolveFreeAiModel(env);
  const supportsVision = inferFreeAiModelSupportsVision(model);
  const availableModels: FreeAiModelDescriptor[] = FREE_AI_AVAILABLE_MODELS.some((m) => m.id === model)
    ? [...FREE_AI_AVAILABLE_MODELS]
    : [
        {
          id: model,
          label: model,
          supportsVision,
          supportsTools: true,
          supportsReasoning: inferFreeAiModelSupportsReasoning(model),
          reasoningLevels: inferFreeAiModelSupportsReasoning(model)
            ? ['off', 'low', 'medium', 'high']
            : ['off'],
        },
        ...FREE_AI_AVAILABLE_MODELS,
      ];
  const hasEngine = Boolean(env.AI || fallbackConfigured);

  if (!db) {
    return {
      freeTierAvailable: false,
      model,
      supportsVision,
      availableModels,
      remainingToday: 0,
      dailyLimit,
      resetAt: resetAtIso,
      globalRemainingToday: 0,
      globalDailyLimit,
      fallbackConfigured,
    };
  }

  const { globalKey, actorKey } = buildDailyKeys(actor, dateKey);
  const [globalUsed, actorUsed] = await Promise.all([
    readDailyCount(db, globalKey, currentSec),
    readDailyCount(db, actorKey, currentSec),
  ]);

  const globalRemainingToday = Math.max(0, globalDailyLimit - globalUsed);
  const remainingToday = Math.max(0, dailyLimit - actorUsed);

  return {
    freeTierAvailable: hasEngine,
    model,
    supportsVision,
    availableModels,
    remainingToday,
    dailyLimit,
    resetAt: resetAtIso,
    globalRemainingToday,
    globalDailyLimit,
    fallbackConfigured,
  };
}

export async function consumeFreeAiQuota(
  db: D1Database | undefined,
  env: PagesEnv,
  actor: FreeAiActor,
  nowSecValue?: number,
): Promise<ConsumeQuotaResult> {
  const currentSec = nowSecValue ?? nowSec();
  const { dateKey, resetAtIso, ttlSec } = getUtcDateKey(currentSec);
  const { globalDailyLimit, userDailyLimit, guestDailyLimit } = resolveFreeAiLimits(env);
  const dailyLimit = actor.userId ? userDailyLimit : guestDailyLimit;
  const fallbackConfigured = isFallbackConfigured(env);
  const { globalKey, actorKey, actorScope } = buildDailyKeys(actor, dateKey);

  if (!db) {
    return {
      allowed: false,
      unavailable: true,
      scope: 'global',
      useFallback: false,
      remainingToday: 0,
      dailyLimit,
      globalRemainingToday: 0,
      globalDailyLimit,
      resetAt: resetAtIso,
      ttlSec,
    };
  }

  const [actorUsed, globalUsed] = await Promise.all([
    readDailyCount(db, actorKey, currentSec),
    readDailyCount(db, globalKey, currentSec),
  ]);

  if (dailyLimit <= 0 || actorUsed >= dailyLimit) {
    return {
      allowed: false,
      scope: actorScope,
      useFallback: false,
      remainingToday: 0,
      dailyLimit,
      globalRemainingToday: Math.max(0, globalDailyLimit - globalUsed),
      globalDailyLimit,
      resetAt: resetAtIso,
      ttlSec,
    };
  }

  if (globalDailyLimit <= 0 || globalUsed >= globalDailyLimit) {
    if (!fallbackConfigured) {
      return {
        allowed: false,
        scope: 'global',
        useFallback: false,
        remainingToday: Math.max(0, dailyLimit - actorUsed),
        dailyLimit,
        globalRemainingToday: 0,
        globalDailyLimit,
        resetAt: resetAtIso,
        ttlSec,
      };
    }

    const actorRes = await incrementDailyCounter(db, actorKey, dailyLimit, ttlSec, currentSec);
    if (!actorRes.allowed) {
      return {
        allowed: false,
        scope: actorScope,
        useFallback: false,
        remainingToday: 0,
        dailyLimit,
        globalRemainingToday: 0,
        globalDailyLimit,
        resetAt: resetAtIso,
        ttlSec,
      };
    }

    return {
      allowed: true,
      scope: 'global',
      useFallback: true,
      remainingToday: Math.max(0, dailyLimit - actorRes.count),
      dailyLimit,
      globalRemainingToday: 0,
      globalDailyLimit,
      resetAt: resetAtIso,
      ttlSec,
    };
  }

  const actorRes = await incrementDailyCounter(db, actorKey, dailyLimit, ttlSec, currentSec);
  if (!actorRes.allowed) {
    return {
      allowed: false,
      scope: actorScope,
      useFallback: false,
      remainingToday: 0,
      dailyLimit,
      globalRemainingToday: Math.max(0, globalDailyLimit - globalUsed),
      globalDailyLimit,
      resetAt: resetAtIso,
      ttlSec,
    };
  }

  const globalRes = await incrementDailyCounter(db, globalKey, globalDailyLimit, ttlSec, currentSec);
  if (!globalRes.allowed) {
    if (fallbackConfigured) {
      return {
        allowed: true,
        scope: 'global',
        useFallback: true,
        remainingToday: Math.max(0, dailyLimit - actorRes.count),
        dailyLimit,
        globalRemainingToday: 0,
        globalDailyLimit,
        resetAt: resetAtIso,
        ttlSec,
      };
    }

    await decrementDailyCounterBestEffort(db, actorKey);
    return {
      allowed: false,
      scope: 'global',
      useFallback: false,
      remainingToday: Math.max(0, dailyLimit - Math.max(0, actorRes.count - 1)),
      dailyLimit,
      globalRemainingToday: 0,
      globalDailyLimit,
      resetAt: resetAtIso,
      ttlSec,
    };
  }

  return {
    allowed: true,
    scope: actorScope,
    useFallback: false,
    remainingToday: Math.max(0, dailyLimit - actorRes.count),
    dailyLimit,
    globalRemainingToday: Math.max(0, globalDailyLimit - globalRes.count),
    globalDailyLimit,
    resetAt: resetAtIso,
    ttlSec,
  };
}
