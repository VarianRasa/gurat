import { getSessionUser, toSelfUser } from '../_lib/auth.ts';
import {
  checkRateLimit,
  errorResponse,
  jsonResponse,
  nowSec,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext, UserRow } from '../_lib/types.ts';

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const MIN_DISPLAY_NAME_LEN = 2;
const MAX_DISPLAY_NAME_LEN = 50;
const MAX_BIO_LEN = 280;
const MAX_WEBSITE_URL_LEN = 512;

function stripControlChars(raw: string): string {
  return raw.replace(CONTROL_CHARS_RE, '').trim();
}

function validateWebsiteUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Website URL must be a string.' };
  }
  const trimmed = stripControlChars(raw);
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (trimmed.length > MAX_WEBSITE_URL_LEN) {
    return { ok: false, error: 'Website URL must be 512 characters or fewer.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Website URL must be a valid http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Website URL must use http:// or https:// protocol.' };
  }
  if (parsed.username || parsed.password || !parsed.hostname) {
    return { ok: false, error: 'Website URL is not valid.' };
  }

  return { ok: true, value: parsed.toString() };
}

export async function onRequestPatch({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const limit = await checkRateLimit(env.DB, `creator_profile:${user.id}`, 30, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many profile updates. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    displayName?: unknown;
    bio?: unknown;
    websiteUrl?: unknown;
  }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  let displayName = user.display_name;
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string') {
      return errorResponse('Display name must be a string.', 400);
    }
    const cleaned = stripControlChars(body.displayName);
    if (cleaned.length < MIN_DISPLAY_NAME_LEN || cleaned.length > MAX_DISPLAY_NAME_LEN) {
      return errorResponse(
        `Display name must be between ${MIN_DISPLAY_NAME_LEN} and ${MAX_DISPLAY_NAME_LEN} characters.`,
        400,
      );
    }
    displayName = cleaned;
  }

  let bio = user.bio;
  if (body.bio !== undefined) {
    if (typeof body.bio !== 'string') {
      return errorResponse('Bio must be a string.', 400);
    }
    const cleaned = stripControlChars(body.bio);
    if (cleaned.length > MAX_BIO_LEN) {
      return errorResponse(`Bio must be ${MAX_BIO_LEN} characters or fewer.`, 400);
    }
    bio = cleaned;
  }

  let websiteUrl: string | null;
  if (body.websiteUrl !== undefined) {
    const validated = validateWebsiteUrl(body.websiteUrl);
    if (!validated.ok) {
      return errorResponse(validated.error, 400);
    }
    websiteUrl = validated.value;
  } else {
    const currentRow = await env.DB.prepare(`SELECT website_url FROM users WHERE id = ?`)
      .bind(user.id)
      .first<{ website_url?: string | null }>();
    websiteUrl = currentRow?.website_url ?? user.website_url ?? null;
  }

  const current = nowSec();
  await env.DB.prepare(
    `UPDATE users
     SET display_name = ?, bio = ?, website_url = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(displayName, bio, websiteUrl, current, user.id)
    .run();

  const updated: UserRow = {
    ...user,
    display_name: displayName,
    bio,
    website_url: websiteUrl,
    updated_at: current,
  };

  return jsonResponse(
    {
      user: {
        ...toSelfUser(updated),
        websiteUrl,
      },
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
