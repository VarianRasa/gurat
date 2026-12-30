import { createSession, toSelfUser } from '../_lib/auth.ts';
import {
  checkRateLimit,
  errorResponse,
  generateUuid,
  getClientIpHash,
  hashPassword,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../_lib/security.ts';
import type { PagesContext, UserRow } from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const ipHash = await getClientIpHash(request);
  const limit = await checkRateLimit(env.DB, `register:${ipHash}`, 10, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many registration attempts. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    email?: unknown;
    username?: unknown;
    displayName?: unknown;
    password?: unknown;
  }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const email = validateEmail(body.email);
  if (!email) {
    return errorResponse('Please enter a valid email address.', 400);
  }

  const username = validateUsername(body.username);
  if (!username) {
    return errorResponse(
      'Username must be 3 to 24 characters (lowercase letters, numbers, hyphens, or underscores).',
      400,
    );
  }

  const password = validatePassword(body.password);
  if (!password) {
    return errorResponse('Password must be between 8 and 128 characters.', 400);
  }

  const displayName = sanitizeText(body.displayName ?? username, 60) || username;

  const existing = await env.DB.prepare(
    `SELECT email, username FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`,
  )
    .bind(email, username)
    .first<{ email: string; username: string }>();

  if (existing) {
    if (existing.email.toLowerCase() === email) {
      return errorResponse('An account with that email already exists.', 409);
    }
    return errorResponse('That username is already taken.', 409);
  }

  const { hashHex, saltHex } = await hashPassword(password);
  const id = generateUuid();
  const current = nowSec();

  await env.DB.prepare(
    `INSERT INTO users (
      id, username, display_name, email, email_verified,
      password_hash, password_salt, avatar_url, bio, role,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, 0, ?, ?, NULL, '', 'user', ?, ?)`,
  )
    .bind(id, username, displayName, email, hashHex, saltHex, current, current)
    .run();

  const session = await createSession(env.DB, id, request);
  const row: UserRow = {
    id,
    username,
    display_name: displayName,
    email,
    email_verified: 0,
    password_hash: hashHex,
    password_salt: saltHex,
    avatar_url: null,
    bio: '',
    role: 'user',
    created_at: current,
    updated_at: current,
  };

  return jsonResponse({ user: toSelfUser(row) }, 201, {
    'Set-Cookie': session.cookie,
  });
}
