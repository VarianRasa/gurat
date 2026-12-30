import { getSessionUser, toSelfUser } from '../_lib/auth.ts';
import {
  errorResponse,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext, UserRow } from '../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const user = await getSessionUser(request, env);
  return jsonResponse({ user: user ? toSelfUser(user) : null }, 200, {
    'Cache-Control': 'private, no-store',
  });
}

export async function onRequestPatch({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const body = await readJsonBody<{ displayName?: unknown; bio?: unknown }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const displayName =
    body.displayName !== undefined
      ? sanitizeText(body.displayName, 60)
      : user.display_name;
  if (displayName.length < 1) {
    return errorResponse('Display name cannot be empty.', 400);
  }
  const bio = body.bio !== undefined ? sanitizeText(body.bio, 500) : user.bio;
  const current = nowSec();

  await env.DB.prepare(
    `UPDATE users SET display_name = ?, bio = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(displayName, bio, current, user.id)
    .run();

  const updated: UserRow = {
    ...user,
    display_name: displayName,
    bio,
    updated_at: current,
  };

  return jsonResponse({ user: toSelfUser(updated) }, 200, {
    'Cache-Control': 'private, no-store',
  });
}
