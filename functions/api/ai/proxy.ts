import {
  readBoundedBodyBytes,
  readBoundedJsonBody,
  redactSecret,
  validateSafeAiProxyUrl,
} from '../_lib/aiGuard.ts';
import {
  checkRateLimit,
  errorResponse,
  getClientIpHash,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models';
const DEFAULT_ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_VERSION_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_PROXY_REQUEST_BYTES = 1536 * 1024;
export const MAX_PROXY_RESPONSE_BYTES = 4 * 1024 * 1024;
export const MAX_PROXY_REQUESTS_PER_WINDOW = 60;
export const PROXY_RATE_LIMIT_WINDOW_SEC = 600;
const MAX_API_KEY_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 30_000;
const responseDecoder = new TextDecoder('utf-8', { fatal: false });

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (env.DB) {
    const ipHash = await getClientIpHash(request);
    const limit = await checkRateLimit(
      env.DB,
      `ai_proxy:${ipHash}`,
      MAX_PROXY_REQUESTS_PER_WINDOW,
      PROXY_RATE_LIMIT_WINDOW_SEC,
    );
    if (!limit.allowed) {
      return errorResponse(
        'Too many AI proxy requests. Please wait before trying again.',
        429,
        undefined,
        { 'Retry-After': String(limit.retryAfterSec) },
      );
    }
  }

  const parsedBody = await readBoundedJsonBody<{
    provider?: unknown;
    action?: unknown;
    targetUrl?: unknown;
    apiKey?: unknown;
    payload?: unknown;
    anthropicVersion?: unknown;
  }>(request, MAX_PROXY_REQUEST_BYTES, 'Proxy payload');

  if (!parsedBody.ok) {
    return errorResponse(parsedBody.error, parsedBody.status);
  }
  const body = parsedBody.data;

  if (body.provider !== 'anthropic' && body.provider !== 'openai-compatible') {
    return errorResponse(
      'Unsupported provider. Choose "anthropic" or "openai-compatible".',
      400,
    );
  }
  const provider = body.provider;
  const action: 'chat' | 'list_models' = body.action === 'list_models' ? 'list_models' : 'chat';

  if (typeof body.apiKey !== 'string') {
    return errorResponse('apiKey is required.', 400);
  }
  const apiKey = body.apiKey.trim();
  if (
    !apiKey ||
    apiKey.length > MAX_API_KEY_LENGTH ||
    /[\r\n]/.test(body.apiKey)
  ) {
    return errorResponse('apiKey is invalid.', 400);
  }

  let serializedPayload: string | undefined;
  let wantsSse = false;
  if (action === 'chat') {
    if (!isPlainObject(body.payload)) {
      return errorResponse('payload must be a JSON object.', 400);
    }
    serializedPayload = JSON.stringify(body.payload);
    wantsSse = body.payload.stream === true;
  }

  let upstreamUrl: string;
  const headers: Record<string, string> = {
    Accept: wantsSse ? 'text/event-stream, application/json' : 'application/json',
  };
  if (action === 'chat') {
    headers['Content-Type'] = 'application/json';
  }

  if (provider === 'anthropic') {
    upstreamUrl = action === 'list_models' ? ANTHROPIC_MODELS_URL : ANTHROPIC_MESSAGES_URL;
    const requestedVersion =
      typeof body.anthropicVersion === 'string' &&
      ANTHROPIC_VERSION_RE.test(body.anthropicVersion.trim())
        ? body.anthropicVersion.trim()
        : DEFAULT_ANTHROPIC_VERSION;
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = requestedVersion;
  } else {
    if (typeof body.targetUrl !== 'string') {
      return errorResponse('targetUrl is required for openai-compatible providers.', 400);
    }
    const validated = validateSafeAiProxyUrl(body.targetUrl);
    if (!validated.ok) {
      return errorResponse(validated.error, 400);
    }
    upstreamUrl = validated.url.toString();
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: action === 'list_models' ? 'GET' : 'POST',
      headers,
      ...(serializedPayload !== undefined ? { body: serializedPayload } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    const message = isTimeout
      ? 'Upstream AI provider timed out.'
      : 'Could not reach upstream AI provider.';
    return errorResponse(redactSecret(message, apiKey), isTimeout ? 504 : 502, { provider });
  }

  const upstreamContentType = upstream.headers.get('content-type') ?? '';
  const isSse =
    wantsSse &&
    upstream.ok &&
    upstreamContentType.toLowerCase().includes('text/event-stream') &&
    upstream.body !== null;

  if (isSse) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const boundedResponse = await readBoundedBodyBytes(upstream, MAX_PROXY_RESPONSE_BYTES);
  if (!boundedResponse.ok) {
    if (boundedResponse.reason === 'too_large') {
      return errorResponse(
        'Upstream AI provider response exceeds the 4 MB size limit.',
        502,
        { provider },
      );
    }
    return errorResponse(
      'Failed while reading upstream AI provider response.',
      502,
      { provider },
    );
  }

  const rawText = responseDecoder.decode(boundedResponse.bytes);
  const safeText = redactSecret(rawText, apiKey);
  const responseContentType = upstreamContentType.toLowerCase().includes('application/json')
    ? 'application/json; charset=utf-8'
    : 'text/plain; charset=utf-8';

  return new Response(safeText, {
    status: upstream.status,
    headers: {
      'Content-Type': responseContentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
