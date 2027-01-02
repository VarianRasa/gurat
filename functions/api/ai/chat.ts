import {
  consumeFreeAiQuota,
  isFallbackConfigured,
  redactSecret,
  resolveFreeAiModel,
  validateSafeAiProxyUrl,
} from '../_lib/aiGuard.ts';
import { getSessionUser } from '../_lib/auth.ts';
import {
  errorResponse,
  getClientIpHash,
  jsonResponse,
  readJsonBody,
  utf8ByteLength,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const MAX_CHAT_PAYLOAD_BYTES = 256 * 1024;
const MAX_CHAT_MESSAGES = 60;
const MAX_CHAT_TOOLS = 40;
const DEFAULT_MAX_TOKENS = 1024;
const MAX_ALLOWED_TOKENS = 4096;
const UPSTREAM_TIMEOUT_MS = 30_000;
const VALID_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

export interface NormalizedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface NormalizedAiResult {
  text: string;
  toolCalls: NormalizedToolCall[];
  usage?: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseArgumentsObject(raw: unknown): Record<string, unknown> {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function normalizeToolCallList(rawCalls: unknown): NormalizedToolCall[] {
  if (!Array.isArray(rawCalls)) return [];
  const out: NormalizedToolCall[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const entry = rawCalls[i];
    if (!isPlainObject(entry)) continue;

    const fn = isPlainObject(entry.function) ? entry.function : null;
    const rawName = fn ? fn.name : entry.name;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name) continue;

    const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
    const id = rawId || `call_${i + 1}`;
    const args = parseArgumentsObject(fn ? fn.arguments : entry.arguments);
    out.push({ id, name, arguments: args });
  }
  return out;
}

function normalizeAiResult(raw: unknown): NormalizedAiResult {
  if (typeof raw === 'string') {
    return { text: raw, toolCalls: [] };
  }
  if (!isPlainObject(raw)) {
    return { text: '', toolCalls: [] };
  }

  const usage = isPlainObject(raw.usage) ? raw.usage : undefined;

  if (Array.isArray(raw.choices) && raw.choices.length > 0 && isPlainObject(raw.choices[0])) {
    const choice = raw.choices[0];
    const message = isPlainObject(choice.message) ? choice.message : null;
    const text =
      typeof message?.content === 'string'
        ? message.content
        : typeof choice.text === 'string'
          ? choice.text
          : '';
    const toolCalls = normalizeToolCallList(message?.tool_calls ?? raw.tool_calls);
    return { text, toolCalls, ...(usage ? { usage } : {}) };
  }

  const text =
    typeof raw.response === 'string'
      ? raw.response
      : raw.response !== undefined && raw.response !== null
        ? JSON.stringify(raw.response)
        : '';
  const toolCalls = normalizeToolCallList(raw.tool_calls);
  return { text, toolCalls, ...(usage ? { usage } : {}) };
}

function formatSseEvent(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function buildSseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(evt));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function validateMessages(raw: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CHAT_MESSAGES) {
    return null;
  }
  const out: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) return null;
    if (typeof item.role !== 'string' || !VALID_ROLES.has(item.role)) return null;
    const content = item.content;
    const validContent =
      typeof content === 'string' || content === null || Array.isArray(content);
    if (!validContent) return null;
    out.push(item);
  }
  return out;
}

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Free AI service database is not configured.', 503, {
      code: 'FREE_AI_UNAVAILABLE',
    });
  }

  const hasWorkersAi = Boolean(env.AI);
  const hasFallback = isFallbackConfigured(env);
  if (!hasWorkersAi && !hasFallback) {
    return errorResponse(
      'Free Gurat AI is not configured on this deployment. Add your own API key in AI settings to continue.',
      503,
      { code: 'FREE_AI_UNAVAILABLE' },
    );
  }

  const body = await readJsonBody<{
    messages?: unknown;
    tools?: unknown;
    tool_choice?: unknown;
    toolChoice?: unknown;
    max_tokens?: unknown;
    maxTokens?: unknown;
    temperature?: unknown;
    stream?: unknown;
  }>(request);

  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (utf8ByteLength(JSON.stringify(body)) > MAX_CHAT_PAYLOAD_BYTES) {
    return errorResponse('Chat payload exceeds the 256 KB limit.', 413);
  }

  const messages = validateMessages(body.messages);
  if (!messages) {
    return errorResponse(
      `messages must be a non-empty array of up to ${MAX_CHAT_MESSAGES} valid chat messages.`,
      400,
    );
  }

  let tools: unknown[] | undefined;
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools) || body.tools.length > MAX_CHAT_TOOLS) {
      return errorResponse(
        `tools must be an array of at most ${MAX_CHAT_TOOLS} definitions.`,
        400,
      );
    }
    tools = body.tools;
  }

  const maxTokens = Math.round(
    clampNumber(body.max_tokens ?? body.maxTokens, 1, MAX_ALLOWED_TOKENS, DEFAULT_MAX_TOKENS),
  );
  const temperature = clampNumber(body.temperature, 0, 2, 0.2);
  const toolChoice = body.tool_choice ?? body.toolChoice;
  const acceptHeader = (request.headers.get('Accept') ?? '').toLowerCase();
  const wantsStream = body.stream === true || acceptHeader.includes('text/event-stream');

  const user = await getSessionUser(request, env);
  const ipHash = await getClientIpHash(request);
  const quota = await consumeFreeAiQuota(env.DB, env, {
    userId: user?.id,
    ipHash,
  });

  if (!quota.allowed) {
    if (quota.unavailable) {
      return errorResponse('Free AI service is temporarily unavailable.', 503, {
        code: 'FREE_AI_UNAVAILABLE',
      });
    }
    const message =
      quota.scope === 'global'
        ? 'Daily free Gurat AI capacity has been reached. Try again after the daily reset or configure your own API key.'
        : 'You have reached your daily free Gurat AI limit. Try again after the daily reset or configure your own API key.';
    return errorResponse(
      message,
      429,
      {
        code: 'FREE_QUOTA_EXCEEDED',
        resetAt: quota.resetAt,
        scope: quota.scope,
      },
      { 'Retry-After': String(quota.ttlSec) },
    );
  }

  const shouldUseFallback = quota.useFallback || !env.AI;
  const provider: 'workers-ai' | 'fallback' = shouldUseFallback ? 'fallback' : 'workers-ai';
  const model = shouldUseFallback
    ? env.GURAT_FREE_AI_FALLBACK_MODEL!.trim()
    : resolveFreeAiModel(env);

  let normalized: NormalizedAiResult;
  try {
    if (!shouldUseFallback && env.AI) {
      const aiInput: Record<string, unknown> = {
        messages,
        max_tokens: maxTokens,
        temperature,
      };
      if (tools && tools.length > 0) {
        aiInput.tools = tools;
      }
      if (toolChoice !== undefined) {
        aiInput.tool_choice = toolChoice;
      }
      const rawOutput = await env.AI.run(model, aiInput);
      normalized = normalizeAiResult(rawOutput);
    } else {
      const fallbackUrlRaw = env.GURAT_FREE_AI_FALLBACK_URL?.trim() ?? '';
      const fallbackKey = env.GURAT_FREE_AI_FALLBACK_KEY?.trim() ?? '';
      const safeUrl = validateSafeAiProxyUrl(fallbackUrlRaw);
      if (!safeUrl.ok || !fallbackKey) {
        throw new Error('Fallback AI endpoint is not configured safely.');
      }

      const fallbackPayload: Record<string, unknown> = {
        model,
        messages,
        max_tokens: maxTokens,
        temperature,
        stream: false,
      };
      if (tools && tools.length > 0) {
        fallbackPayload.tools = tools;
      }
      if (toolChoice !== undefined) {
        fallbackPayload.tool_choice = toolChoice;
      }

      const upstream = await fetch(safeUrl.url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${fallbackKey}`,
        },
        body: JSON.stringify(fallbackPayload),
        redirect: 'error',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        throw new Error(`Fallback AI provider returned HTTP ${upstream.status}.`);
      }

      const parsed: unknown = await upstream.json();
      normalized = normalizeAiResult(parsed);
    }
  } catch (err) {
    const fallbackKey = env.GURAT_FREE_AI_FALLBACK_KEY?.trim() ?? '';
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    const baseMessage = isTimeout
      ? 'Free Gurat AI request timed out. Please try again.'
      : err instanceof Error
        ? redactSecret(err.message, fallbackKey)
        : 'Free Gurat AI request failed.';
    const safeError = shouldUseFallback
      ? 'Fallback AI provider failed to complete the request.'
      : redactSecret(baseMessage, fallbackKey);

    if (wantsStream) {
      return buildSseResponse([
        formatSseEvent({ type: 'error', error: safeError }),
      ]);
    }
    return errorResponse(safeError, isTimeout ? 504 : 502, { provider });
  }

  if (wantsStream) {
    const events: string[] = [];
    if (normalized.text) {
      events.push(
        formatSseEvent({
          type: 'text',
          delta: normalized.text,
          text: normalized.text,
        }),
      );
    }
    if (normalized.toolCalls.length > 0) {
      events.push(
        formatSseEvent({
          type: 'tool_calls',
          toolCalls: normalized.toolCalls,
        }),
      );
    }
    events.push(
      formatSseEvent({
        type: 'done',
        model,
        provider,
        ...(normalized.usage ? { usage: normalized.usage } : {}),
        remainingToday: quota.remainingToday,
        dailyLimit: quota.dailyLimit,
        resetAt: quota.resetAt,
      }),
    );
    return buildSseResponse(events);
  }

  return jsonResponse(
    {
      ok: true,
      model,
      provider,
      text: normalized.text,
      toolCalls: normalized.toolCalls,
      ...(normalized.usage ? { usage: normalized.usage } : {}),
      remainingToday: quota.remainingToday,
      dailyLimit: quota.dailyLimit,
      resetAt: quota.resetAt,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
