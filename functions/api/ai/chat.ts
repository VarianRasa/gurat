import {
  consumeFreeAiQuota,
  inferFreeAiModelSupportsReasoning,
  inferFreeAiModelSupportsVision,
  isFallbackConfigured,
  readBoundedJsonBody,
  redactSecret,
  resolveAllowedFreeAiModel,
  validateSafeAiProxyUrl,
} from '../_lib/aiGuard.ts';
import { getSessionUser } from '../_lib/auth.ts';
import {
  errorResponse,
  getClientIpHash,
  jsonResponse,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const MAX_CHAT_PAYLOAD_BYTES = 1536 * 1024;
const MAX_CHAT_MESSAGES = 60;
const MAX_CHAT_TOOLS = 40;
const DEFAULT_MAX_TOKENS = 2048;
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

function extractAllowedToolNames(tools: unknown[] | undefined): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(tools)) return names;
  for (const entry of tools) {
    if (!isPlainObject(entry)) continue;
    const fn = isPlainObject(entry.function) ? entry.function : null;
    const rawName = fn ? fn.name : entry.name;
    if (typeof rawName === 'string' && rawName.trim()) {
      names.add(rawName.trim());
    }
  }
  return names;
}

function convertPythonLiteralsToJson(src: string): string {
  let out = '';
  let i = 0;
  let inQuote: '"' | "'" | null = null;
  while (i < src.length) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '\\' && i + 1 < src.length) {
        const next = src[i + 1];
        if (inQuote === "'" && next === "'") {
          out += "'";
        } else {
          out += ch + next;
        }
        i += 2;
        continue;
      }
      if (ch === inQuote) {
        out += '"';
        inQuote = null;
        i++;
        continue;
      }
      if (inQuote === "'" && ch === '"') {
        out += '\\"';
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      out += '"';
      i++;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'True') out += 'true';
      else if (word === 'False') out += 'false';
      else if (word === 'None') out += 'null';
      else out += word;
      i = j;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function parseLooseValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(convertPythonLiteralsToJson(trimmed));
    } catch {
      return trimmed;
    }
  }
}

function splitTopLevelCommas(src: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let inQuote: '"' | "'" | null = null;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '(') {
      depthParen++;
    } else if (ch === ')') {
      depthParen = Math.max(0, depthParen - 1);
    } else if (ch === '[') {
      depthBracket++;
    } else if (ch === ']') {
      depthBracket = Math.max(0, depthBracket - 1);
    } else if (ch === '{') {
      depthBrace++;
    } else if (ch === '}') {
      depthBrace = Math.max(0, depthBrace - 1);
    } else if (ch === ',' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      parts.push(src.slice(start, i));
      start = i + 1;
    }
  }
  if (start < src.length) {
    parts.push(src.slice(start));
  }
  return parts;
}

function findMatchingDelimiter(src: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let inQuote: '"' | "'" | null = null;
  for (let i = openIndex; i < src.length; i++) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '\\') {
        i++;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parsePythonicArgs(argsText: string): Record<string, unknown> {
  const trimmed = argsText.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const parsed = parseLooseValue(trimmed);
    if (isPlainObject(parsed)) return parsed;
  }
  const out: Record<string, unknown> = {};
  for (const part of splitTopLevelCommas(trimmed)) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const valRaw = part.slice(eqIdx + 1);
    out[key] = parseLooseValue(valRaw);
  }
  return out;
}

function extractToolCallsFromText(
  text: string,
  allowedNames?: Set<string>,
): { toolCalls: NormalizedToolCall[]; cleanedText: string } {
  if (!text || !allowedNames || allowedNames.size === 0) {
    return { toolCalls: [], cleanedText: text };
  }

  // 1. Try JSON object/array tool call payload (bare or inside fenced code blocks)
  const strippedFence = text
    .replace(/```(?:json|python|tool_call)?\s*([\s\S]*?)```/gi, '$1')
    .trim();
  if (strippedFence.startsWith('{') || strippedFence.startsWith('[')) {
    const parsed = parseLooseValue(strippedFence);
    const items = Array.isArray(parsed) ? parsed : isPlainObject(parsed) ? [parsed] : [];
    const jsonCalls: NormalizedToolCall[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!isPlainObject(item)) continue;
      const fn = isPlainObject(item.function) ? item.function : null;
      const rawName = fn?.name ?? item.name ?? item.tool;
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (!name || !allowedNames.has(name)) continue;
      const rawArgs = fn?.arguments ?? item.arguments ?? item.parameters ?? item.args ?? {};
      jsonCalls.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `text_call_${i + 1}`,
        name,
        arguments: parseArgumentsObject(rawArgs),
      });
    }
    if (jsonCalls.length > 0) {
      return { toolCalls: jsonCalls, cleanedText: '' };
    }
  }

  // 2. Parse Meta Llama 4 Pythonic tool calls: [tool_a(k=v), tool_b(k=v)] or tool_a(k=v)
  const foundCalls: NormalizedToolCall[] = [];
  const callRe = /\b([a-z][a-z0-9_]*)\s*\(/g;
  let match: RegExpExecArray | null;
  let cursor = 0;
  while ((match = callRe.exec(text)) !== null) {
    if (match.index < cursor) continue;
    const name = match[1];
    if (!allowedNames.has(name)) continue;
    const openParenIdx = match.index + match[0].length - 1;
    const closeParenIdx = findMatchingDelimiter(text, openParenIdx, '(', ')');
    if (closeParenIdx < 0) continue;
    const argsSrc = text.slice(openParenIdx + 1, closeParenIdx);
    const args = parsePythonicArgs(argsSrc);
    foundCalls.push({
      id: `llama_call_${foundCalls.length + 1}`,
      name,
      arguments: args,
    });
    cursor = closeParenIdx + 1;
    callRe.lastIndex = cursor;
  }

  if (foundCalls.length > 0) {
    return { toolCalls: foundCalls, cleanedText: '' };
  }

  return { toolCalls: [], cleanedText: text };
}

function normalizeAiResult(raw: unknown, allowedToolNames?: Set<string>): NormalizedAiResult {
  if (typeof raw === 'string') {
    const extracted = extractToolCallsFromText(raw, allowedToolNames);
    return { text: extracted.cleanedText, toolCalls: extracted.toolCalls };
  }
  if (!isPlainObject(raw)) {
    return { text: '', toolCalls: [] };
  }

  const usage = isPlainObject(raw.usage) ? raw.usage : undefined;

  if (Array.isArray(raw.choices) && raw.choices.length > 0 && isPlainObject(raw.choices[0])) {
    const choice = raw.choices[0];
    const message = isPlainObject(choice.message) ? choice.message : null;
    let text =
      typeof message?.content === 'string'
        ? message.content
        : typeof choice.text === 'string'
          ? choice.text
          : '';
    let toolCalls = normalizeToolCallList(message?.tool_calls ?? raw.tool_calls);
    if (toolCalls.length === 0 && text) {
      const extracted = extractToolCallsFromText(text, allowedToolNames);
      if (extracted.toolCalls.length > 0) {
        toolCalls = extracted.toolCalls;
        text = extracted.cleanedText;
      }
    }
    return { text, toolCalls, ...(usage ? { usage } : {}) };
  }

  let text =
    typeof raw.response === 'string'
      ? raw.response
      : raw.response !== undefined && raw.response !== null
        ? JSON.stringify(raw.response)
        : '';
  let toolCalls = normalizeToolCallList(raw.tool_calls);
  if (toolCalls.length === 0 && text) {
    const extracted = extractToolCallsFromText(text, allowedToolNames);
    if (extracted.toolCalls.length > 0) {
      toolCalls = extracted.toolCalls;
      text = extracted.cleanedText;
    }
  }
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

function flattenMultimodalContentToString(parts: unknown[]): string {
  const texts: string[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      if (part.trim()) texts.push(part);
      continue;
    }
    if (!isPlainObject(part)) continue;
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      texts.push(part.text);
    }
  }
  return texts.join('\n');
}

function sanitizeMultimodalParts(parts: unknown[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      out.push({ type: 'text', text: part });
      continue;
    }
    if (!isPlainObject(part)) continue;
    if (part.type === 'text' && typeof part.text === 'string') {
      out.push({ type: 'text', text: part.text });
      continue;
    }
    if (part.type === 'image_url') {
      const img = part.image_url;
      const url =
        typeof img === 'string'
          ? img
          : isPlainObject(img) && typeof img.url === 'string'
            ? img.url
            : '';
      if (url) {
        out.push({ type: 'image_url', image_url: { url } });
      }
    }
  }
  return out;
}

function sanitizeToolCallsForWorkersAi(rawCalls: unknown): Array<Record<string, unknown>> | undefined {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined;
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const entry = rawCalls[i];
    if (!isPlainObject(entry)) continue;
    const fn = isPlainObject(entry.function) ? entry.function : null;
    const name = typeof (fn ? fn.name : entry.name) === 'string' ? String(fn ? fn.name : entry.name).trim() : '';
    if (!name) continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `call_${i + 1}`;
    const rawArgs = fn ? fn.arguments : entry.arguments;
    const argsStr =
      typeof rawArgs === 'string'
        ? rawArgs
        : rawArgs !== undefined && rawArgs !== null
          ? JSON.stringify(rawArgs)
          : '{}';
    out.push({
      id,
      type: 'function',
      function: {
        name,
        arguments: argsStr,
      },
    });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeMessagesForWorkersAi(
  messages: Record<string, unknown>[],
  supportsVision: boolean,
): Record<string, unknown>[] {
  return messages.map((msg) => {
    const role = typeof msg.role === 'string' ? msg.role : 'user';
    const rawContent = msg.content;
    let content: string | Array<Record<string, unknown>>;

    if (typeof rawContent === 'string') {
      content = rawContent;
    } else if (Array.isArray(rawContent)) {
      if (supportsVision && role === 'user') {
        const parts = sanitizeMultimodalParts(rawContent);
        content = parts.length > 0 ? parts : '';
      } else {
        content = flattenMultimodalContentToString(rawContent);
      }
    } else {
      // Workers AI rejects `content: null` on assistant tool_calls messages (error 5006).
      content = '';
    }

    const sanitized: Record<string, unknown> = {
      role,
      content,
    };

    if (role === 'assistant') {
      const toolCalls = sanitizeToolCallsForWorkersAi(msg.tool_calls);
      if (toolCalls) {
        sanitized.tool_calls = toolCalls;
      }
    } else if (role === 'tool') {
      if (typeof msg.tool_call_id === 'string' && msg.tool_call_id.trim()) {
        sanitized.tool_call_id = msg.tool_call_id;
      }
      if (typeof msg.name === 'string' && msg.name.trim()) {
        sanitized.name = msg.name;
      }
    }

    return sanitized;
  });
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

  const parsedBody = await readBoundedJsonBody<{
    messages?: unknown;
    tools?: unknown;
    tool_choice?: unknown;
    toolChoice?: unknown;
    max_tokens?: unknown;
    maxTokens?: unknown;
    temperature?: unknown;
    stream?: unknown;
    model?: unknown;
    reasoning_effort?: unknown;
  }>(request, MAX_CHAT_PAYLOAD_BYTES, 'Chat payload');

  if (!parsedBody.ok) {
    return errorResponse(parsedBody.error, parsedBody.status);
  }
  const body = parsedBody.data;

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
    : resolveAllowedFreeAiModel(env, body.model);
  const rawEffort = typeof body.reasoning_effort === 'string' ? body.reasoning_effort.trim().toLowerCase() : '';
  const reasoningEffort =
    rawEffort === 'low' || rawEffort === 'medium' || rawEffort === 'high' ? rawEffort : undefined;

  let normalized: NormalizedAiResult;
  const allowedToolNames = extractAllowedToolNames(tools);
  try {
    if (!shouldUseFallback && env.AI) {
      const supportsVision = inferFreeAiModelSupportsVision(model);
      const aiInput: Record<string, unknown> = {
        messages: sanitizeMessagesForWorkersAi(messages, supportsVision),
        max_tokens: maxTokens,
        temperature,
      };
      if (reasoningEffort && inferFreeAiModelSupportsReasoning(model)) {
        aiInput.reasoning_effort = reasoningEffort;
      }
      if (tools && tools.length > 0) {
        aiInput.tools = tools;
      }
      if (toolChoice !== undefined) {
        aiInput.tool_choice = toolChoice;
      }
      const rawOutput = await env.AI.run(model, aiInput);
      normalized = normalizeAiResult(rawOutput, allowedToolNames);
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
      normalized = normalizeAiResult(parsed, allowedToolNames);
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
