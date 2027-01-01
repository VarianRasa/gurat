import { getSessionUser } from '../_lib/auth.ts';
import {
  checkRateLimit,
  decodeBase64DataUrlToBytes,
  errorResponse,
  jsonResponse,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { Ai3DProvider, PagesContext, PagesEnv } from '../_lib/types.ts';

export const MAX_AI_3D_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MiB decoded

const STRICT_AI_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/i;
const MESHY_IMAGE_TO_3D_URL = 'https://api.meshy.ai/openapi/v1/image-to-3d';
const TRIPO_TASK_URL = 'https://api.tripo3d.ai/v2/openapi/task';
const UPSTREAM_TIMEOUT_MS = 30_000;

function hasKey(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function sanitizeSafeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function resolveUpstreamEndpoint(provider: Ai3DProvider, env: PagesEnv): string {
  const custom = sanitizeSafeHttpsUrl(env.AI_3D_PROXY_ENDPOINT);
  if (custom) return custom;
  return provider === 'meshy' ? MESHY_IMAGE_TO_3D_URL : TRIPO_TASK_URL;
}

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  const meshyConfigured = hasKey(env.MESHY_API_KEY);
  const tripoConfigured = hasKey(env.TRIPO_API_KEY);

  return jsonResponse(
    {
      configured: meshyConfigured || tripoConfigured,
      providers: [
        { id: 'meshy' as const, configured: meshyConfigured },
        { id: 'tripo' as const, configured: tripoConfigured },
      ],
      maxImageBytes: MAX_AI_3D_IMAGE_BYTES,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const limit = await checkRateLimit(env.DB, `ai_image_to_3d:${user.id}`, 8, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many AI Image-to-3D requests. Please wait before trying again.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{ provider?: unknown; imageDataUrl?: unknown }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  if (body.provider !== 'meshy' && body.provider !== 'tripo') {
    return errorResponse('Unsupported AI 3D provider. Choose "meshy" or "tripo".', 400);
  }
  const provider: Ai3DProvider = body.provider;

  if (typeof body.imageDataUrl !== 'string') {
    return errorResponse('imageDataUrl is required.', 400);
  }
  const trimmedDataUrl = body.imageDataUrl.trim();
  const match = STRICT_AI_IMAGE_DATA_URL_RE.exec(trimmedDataUrl);
  if (!match) {
    return errorResponse(
      'imageDataUrl must be a base64-encoded PNG, JPEG, or WebP data URL.',
      400,
    );
  }

  const decoded = decodeBase64DataUrlToBytes(trimmedDataUrl, MAX_AI_3D_IMAGE_BYTES);
  if (!decoded) {
    return errorResponse(
      'imageDataUrl is invalid or exceeds the 4 MiB decoded image size limit.',
      400,
    );
  }

  const apiKey =
    provider === 'meshy' ? env.MESHY_API_KEY?.trim() : env.TRIPO_API_KEY?.trim();

  if (!apiKey) {
    return errorResponse(
      `Server-side ${provider === 'meshy' ? 'Meshy' : 'Tripo'} Image-to-3D proxy is not configured. You can use the free Local 3D Relief generator or provide your own API key.`,
      503,
      { code: 'provider_not_configured', provider },
    );
  }

  const endpoint = resolveUpstreamEndpoint(provider, env);
  const base64Data = match[2];
  const upstreamPayload =
    provider === 'meshy'
      ? {
          image_url: trimmedDataUrl,
          enable_pbr: true,
        }
      : {
          type: 'image_to_model',
          file: {
            type: decoded.ext,
            data: base64Data,
          },
        };

  let upstreamResp: Response;
  try {
    upstreamResp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(upstreamPayload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return errorResponse(
      isTimeout
        ? 'AI Image-to-3D provider timed out.'
        : 'Could not reach AI Image-to-3D provider.',
      isTimeout ? 504 : 502,
      { provider },
    );
  }

  if (!upstreamResp.ok) {
    return errorResponse(
      'Upstream AI Image-to-3D provider returned an error.',
      502,
      { provider, upstreamStatus: upstreamResp.status },
    );
  }

  let data: Record<string, unknown>;
  try {
    const parsed: unknown = await upstreamResp.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return errorResponse('Invalid response from AI Image-to-3D provider.', 502, { provider });
    }
    data = parsed as Record<string, unknown>;
  } catch {
    return errorResponse('Invalid JSON response from AI Image-to-3D provider.', 502, { provider });
  }

  const nestedData =
    typeof data.data === 'object' && data.data !== null && !Array.isArray(data.data)
      ? (data.data as Record<string, unknown>)
      : null;

  const rawTaskId =
    provider === 'meshy'
      ? (data.result ?? data.task_id ?? data.id)
      : (nestedData?.task_id ?? data.task_id ?? data.id ?? data.result);

  const taskId = typeof rawTaskId === 'string' ? rawTaskId.trim() : '';
  if (!taskId) {
    return errorResponse('AI Image-to-3D provider response did not include a task ID.', 502, {
      provider,
    });
  }

  const modelUrls =
    typeof data.model_urls === 'object' && data.model_urls !== null && !Array.isArray(data.model_urls)
      ? (data.model_urls as Record<string, unknown>)
      : null;
  const tripoOutput =
    nestedData &&
    typeof nestedData.output === 'object' &&
    nestedData.output !== null &&
    !Array.isArray(nestedData.output)
      ? (nestedData.output as Record<string, unknown>)
      : null;

  const glbUrl = sanitizeSafeHttpsUrl(
    provider === 'meshy'
      ? (modelUrls?.glb ?? data.glb_url ?? data.glbUrl)
      : (tripoOutput?.model ?? tripoOutput?.pbr_model ?? data.glb_url ?? data.glbUrl),
  );

  const rawStatus =
    provider === 'meshy'
      ? data.status
      : (nestedData?.status ?? data.status);
  const status =
    typeof rawStatus === 'string' && rawStatus.trim().length > 0
      ? rawStatus.trim()
      : 'PENDING';

  return jsonResponse(
    {
      ok: true,
      provider,
      taskId,
      ...(glbUrl ? { glbUrl } : {}),
      status,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
