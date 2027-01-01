import { createSession, toSelfUser } from '../_lib/auth.ts';
import {
  checkRateLimit,
  errorResponse,
  getClientIpHash,
  jsonResponse,
  readJsonBody,
  validateCsrfOrigin,
  verifyPassword,
} from '../_lib/security.ts';
import type { PagesContext, UserRow } from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const ipHash = await getClientIpHash(request);
  const limit = await checkRateLimit(env.DB, `login:${ipHash}`, 15, 300);
  if (!limit.allowed) {
    return errorResponse(
      'Too many sign-in attempts. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{ identifier?: unknown; email?: unknown; password?: unknown }>(
    request,
  );
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const rawIdentifier = typeof body.identifier === 'string' ? body.identifier : body.email;
  const identifier = typeof rawIdentifier === 'string' ? rawIdentifier.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!identifier || !password || password.length > 128) {
    return errorResponse('Invalid email or password.', 401);
  }

  const user = await env.DB.prepare(
    `SELECT id, username, display_name, email, email_verified,
            password_hash, password_salt, avatar_url, bio, website_url, role,
            created_at, updated_at
     FROM users
     WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`,
  )
    .bind(identifier, identifier)
    .first<UserRow>();

  if (!user || !user.password_hash || !user.password_salt) {
    return errorResponse('Invalid email or password.', 401);
  }

  const valid = await verifyPassword(password, user.password_salt, user.password_hash);
  if (!valid) {
    return errorResponse('Invalid email or password.', 401);
  }

  const session = await createSession(env.DB, user.id, request);
  return jsonResponse({ user: toSelfUser(user) }, 200, {
    'Set-Cookie': session.cookie,
  });
}
