import {
  buildClearSessionCookie,
  buildSessionCookie,
  generateOpaqueToken,
  generateUuid,
  getClientIpHash,
  isSandboxPaymentsEnabled,
  isSecureRequest,
  nowSec,
  parseCookies,
  sanitizeAvatarUrl,
  sanitizeText,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SEC,
  sha256Hex,
  slugifyUsername,
} from './security.ts';
import {
  toIsoFromUnixSec,
  type D1Database,
  type MembershipRow,
  type OAuthProvider,
  type PagesEnv,
  type PublicUser,
  type SelfUser,
  type UserRow,
} from './types.ts';

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    websiteUrl: row.website_url ?? null,
    role: row.role,
    createdAt: toIsoFromUnixSec(row.created_at),
  };
}

export function toSelfUser(row: UserRow): SelfUser {
  return {
    ...toPublicUser(row),
    email: row.email,
    emailVerified: row.email_verified === 1,
  };
}

export async function createSession(
  db: D1Database,
  userId: string,
  request: Request,
): Promise<{ token: string; cookie: string; expiresAt: number }> {
  const token = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(token);
  const current = nowSec();
  const expiresAt = current + SESSION_TTL_SEC;
  const ipHash = await getClientIpHash(request);
  const userAgent = sanitizeText(request.headers.get('User-Agent') ?? '', 256);

  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ip_hash, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, userId, expiresAt, current, ipHash, userAgent)
    .run();

  return {
    token,
    cookie: buildSessionCookie(token, SESSION_TTL_SEC, isSecureRequest(request)),
    expiresAt,
  };
}

export async function getSessionUser(
  request: Request,
  env: PagesEnv,
): Promise<UserRow | null> {
  if (!env.DB) return null;
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || token.length < 20) return null;

  const tokenHash = await sha256Hex(token);
  const current = nowSec();
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.email, u.email_verified,
            u.password_hash, u.password_salt, u.avatar_url, u.bio, u.website_url, u.role,
            u.created_at, u.updated_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, current)
    .first<UserRow>();

  return row ?? null;
}

export async function deleteSession(
  db: D1Database,
  request: Request,
): Promise<string> {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (token) {
    const tokenHash = await sha256Hex(token);
    await db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  return buildClearSessionCookie(isSecureRequest(request));
}

export type ResolveOAuthUserResult =
  | { ok: true; user: UserRow; created: boolean }
  | { ok: false; reason: 'unverified_provider_email' | 'unverified_email_collision' };

async function pickUniqueUsername(db: D1Database, seed: string): Promise<string> {
  const base = slugifyUsername(seed);
  const existing = await db
    .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`)
    .bind(base)
    .first<{ id: string }>();
  if (!existing) return base;

  for (let i = 0; i < 12; i++) {
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    const taken = await db
      .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`)
      .bind(candidate)
      .first<{ id: string }>();
    if (!taken) return candidate;
  }
  return `artist-${generateUuid().slice(0, 8)}`;
}

export async function resolveOrCreateOAuthUser(input: {
  db: D1Database;
  provider: OAuthProvider;
  providerUserId: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatarUrl?: string | null;
}): Promise<ResolveOAuthUserResult> {
  const { db, provider, providerUserId, emailVerified } = input;
  const email = input.email.trim().toLowerCase();

  // 1. Existing explicit OAuth link always wins
  const linked = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.email, u.email_verified,
              u.password_hash, u.password_salt, u.avatar_url, u.bio, u.website_url, u.role,
              u.created_at, u.updated_at
       FROM oauth_accounts oa
       INNER JOIN users u ON u.id = oa.user_id
       WHERE oa.provider = ? AND oa.provider_user_id = ?`,
    )
    .bind(provider, providerUserId)
    .first<UserRow>();
  if (linked) {
    return { ok: true, user: linked, created: false };
  }

  if (!emailVerified || !email) {
    return { ok: false, reason: 'unverified_provider_email' };
  }

  // 2. Check existing user by email - NEVER auto-link to an unverified password account!
  const existingByEmail = await db
    .prepare(
      `SELECT id, username, display_name, email, email_verified,
              password_hash, password_salt, avatar_url, bio, website_url, role,
              created_at, updated_at
       FROM users
       WHERE LOWER(email) = LOWER(?)`,
    )
    .bind(email)
    .first<UserRow>();

  const current = nowSec();
  if (existingByEmail) {
    if (existingByEmail.email_verified !== 1) {
      return { ok: false, reason: 'unverified_email_collision' };
    }
    await db
      .prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(generateUuid(), existingByEmail.id, provider, providerUserId, current)
      .run();
    return { ok: true, user: existingByEmail, created: false };
  }

  // 3. Create new verified user and OAuth link
  const userId = generateUuid();
  const displayName = sanitizeText(input.displayName || email.split('@')[0] || 'Artist', 60) || 'Artist';
  const username = await pickUniqueUsername(db, displayName || email.split('@')[0] || 'artist');
  const avatarUrl = sanitizeAvatarUrl(input.avatarUrl ?? null);

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, username, display_name, email, email_verified, password_hash, password_salt, avatar_url, bio, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, NULL, NULL, ?, '', 'user', ?, ?)`,
      )
      .bind(userId, username, displayName, email, avatarUrl, current, current),
    db
      .prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(generateUuid(), userId, provider, providerUserId, current),
  ]);

  const createdUser = await db
    .prepare(
      `SELECT id, username, display_name, email, email_verified,
              password_hash, password_salt, avatar_url, bio, website_url, role,
              created_at, updated_at
       FROM users WHERE id = ?`,
    )
    .bind(userId)
    .first<UserRow>();

  return {
    ok: true,
    user: createdUser ?? {
      id: userId,
      username,
      display_name: displayName,
      email,
      email_verified: 1,
      password_hash: null,
      password_salt: null,
      avatar_url: avatarUrl,
      bio: '',
      website_url: null,
      role: 'user',
      created_at: current,
      updated_at: current,
    },
    created: true,
  };
}

export async function getActiveMembershipRow(
  db: D1Database,
  env: PagesEnv,
  viewerId: string,
  authorId: string,
  currentSec = nowSec(),
): Promise<MembershipRow | null> {
  const row = await db
    .prepare(
      `SELECT id, subscriber_id, creator_id, tier_id, status, provider,
              provider_subscription_id, current_period_end, created_at, updated_at
       FROM memberships
       WHERE subscriber_id = ? AND creator_id = ?
         AND status IN ('active', 'cancelled')
         AND current_period_end > ?`,
    )
    .bind(viewerId, authorId, currentSec)
    .first<MembershipRow>();

  if (!row) return null;
  // Approved 2A cutover policy: disabling ENABLE_SANDBOX_PAYMENTS immediately revokes sandbox passes.
  if (row.provider === 'sandbox' && !isSandboxPaymentsEnabled(env)) {
    return null;
  }
  return row;
}

export async function hasActiveCreatorEntitlement(
  db: D1Database,
  env: PagesEnv,
  viewerId: string | null,
  authorId: string,
  currentSec = nowSec(),
): Promise<boolean> {
  if (!viewerId) return false;
  if (viewerId === authorId) return true;
  const row = await getActiveMembershipRow(db, env, viewerId, authorId, currentSec);
  return row !== null;
}
