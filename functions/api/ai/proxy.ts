import { redactSecret, validateSafeAiProxyUrl } from '../_lib/aiGuard.ts';
import {
  errorResponse,
  readJsonBody,
  utf8ByteLength,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_VERSION_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PROXY_PAYLOAD_BYTES = 512 * 1024;
const MAX_API_KEY_LENGTH = 512;
const UPSTREAM_TIMEOUT_MS = 30_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  const body = await readJsonBody<{
    provider?: unknown;
    targetUrl?: unknown;
    apiKey?: unknown;
    payload?: unknown;
    anthropicVersion?: unknown;
  }>(request);

  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (body.provider !== 'anthropic' && body.provider !== 'openai-compatible') {
    return errorResponse(
      'Unsupported provider. Choose "anthropic" or "openai-compatible".',
      400,
    );
  }
  const provider = body.provider;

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

  if (!isPlainObject(body.payload)) {
    return errorResponse('payload must be a JSON object.', 400);
  }

  const serializedPayload = JSON.stringify(body.payload);
  if (utf8ByteLength(serializedPayload) > MAX_PROXY_PAYLOAD_BYTES) {
    return errorResponse('Proxy payload exceeds the 512 KB limit.', 413);
  }

  let upstreamUrl: string;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: body.payload.stream === true ? 'text/event-stream, application/json' : 'application/json',
  };

  if (provider === 'anthropic') {
    upstreamUrl = ANTHROPIC_MESSAGES_URL;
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
      method: 'POST',
      headers,
      body: serializedPayload,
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
    body.payload.stream === true &&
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

  const rawText = await upstream.text().catch(() => '');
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
