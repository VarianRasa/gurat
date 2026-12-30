// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveOrCreateOAuthUser } from '../../functions/api/_lib/auth.ts';
import {
  checkRateLimit,
  hashPassword,
  OAUTH_STATE_COOKIE_NAME,
  signOAuthStateCookie,
  timingSafeEqualBytes,
  verifyOAuthStateCookie,
  verifyPassword,
} from '../../functions/api/_lib/security.ts';
import { onRequestPost as loginPost } from '../../functions/api/auth/login.ts';
import { onRequestPost as logoutPost } from '../../functions/api/auth/logout.ts';
import { onRequestGet as meGet, onRequestPatch as mePatch } from '../../functions/api/auth/me.ts';
import { onRequestGet as providersGet } from '../../functions/api/auth/providers.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import { createTestEnv, extractCookiePair, makeJsonRequest } from './_helpers/mockEnv.ts';

describe('Backend Auth & Security', () => {
  it('hashes and verifies passwords with PBKDF2-SHA256 and timing-safe comparison', async () => {
    const { hashHex, saltHex } = await hashPassword('CorrectHorseBattery99');
    expect(hashHex).toMatch(/^[0-9a-f]{64}$/);
    expect(saltHex).toMatch(/^[0-9a-f]{32}$/);

    const ok = await verifyPassword('CorrectHorseBattery99', saltHex, hashHex);
    const bad = await verifyPassword('WrongPassword123', saltHex, hashHex);
    expect(ok).toBe(true);
    expect(bad).toBe(false);

    // Distinct salts for identical passwords
    const second = await hashPassword('CorrectHorseBattery99');
    expect(second.saltHex).not.toBe(saltHex);
    expect(second.hashHex).not.toBe(hashHex);

    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('registers with HttpOnly Secure session cookie, reads /me, updates profile, logs out, and invalidates session', async () => {
    const { env, db } = createTestEnv();

    const regResp = await registerPost({
      request: makeJsonRequest('/api/auth/register', 'POST', {
        email: 'Alice@Example.com',
        username: 'alice_3d',
        displayName: 'Alice Artist',
        password: 'super-secure-password',
      }),
      env,
      params: {},
    });
    expect(regResp.status).toBe(201);
    const setCookie = regResp.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');

    const sessionCookie = extractCookiePair(regResp, 'gurat_session');
    expect(sessionCookie.length).toBeGreaterThan(30);

    // Session token stored ONLY as SHA-256 hash in D1, never raw
    const rawToken = sessionCookie.split('=')[1];
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0].token_hash).not.toBe(rawToken);
    expect(db.sessions[0].token_hash).toMatch(/^[0-9a-f]{64}$/);

    const regData = (await regResp.json()) as { user: Record<string, unknown> };
    expect(regData.user.username).toBe('alice_3d');
    expect(regData.user.email).toBe('alice@example.com');
    expect(regData.user.emailVerified).toBe(false);
    expect(regData.user.password_hash).toBeUndefined();
    expect(regData.user.password_salt).toBeUndefined();

    // /api/auth/me returns authenticated user
    const meResp = await meGet({
      request: makeJsonRequest('/api/auth/me', 'GET', undefined, { cookie: sessionCookie }),
      env,
      params: {},
    });
    expect(meResp.status).toBe(200);
    const meData = (await meResp.json()) as { user: { username: string } | null };
    expect(meData.user?.username).toBe('alice_3d');

    // PATCH /api/auth/me updates display name & bio
    const patchResp = await mePatch({
      request: makeJsonRequest(
        '/api/auth/me',
        'PATCH',
        { displayName: 'Alice Studio', bio: '3D illustrator' },
        { cookie: sessionCookie },
      ),
      env,
      params: {},
    });
    expect(patchResp.status).toBe(200);
    const patchData = (await patchResp.json()) as { user: { displayName: string; bio: string } };
    expect(patchData.user.displayName).toBe('Alice Studio');
    expect(patchData.user.bio).toBe('3D illustrator');

    // Logout deletes session and expires cookie
    const logoutResp = await logoutPost({
      request: makeJsonRequest('/api/auth/logout', 'POST', {}, { cookie: sessionCookie }),
      env,
      params: {},
    });
    expect(logoutResp.status).toBe(200);
    expect(db.sessions).toHaveLength(0);
    expect(logoutResp.headers.get('Set-Cookie')).toContain('Max-Age=0');

    // Old session cookie no longer resolves
    const meAfter = await meGet({
      request: makeJsonRequest('/api/auth/me', 'GET', undefined, { cookie: sessionCookie }),
      env,
      params: {},
    });
    const meAfterData = (await meAfter.json()) as { user: unknown };
    expect(meAfterData.user).toBeNull();

    // Wrong password returns generic error
    const badLogin = await loginPost({
      request: makeJsonRequest('/api/auth/login', 'POST', {
        email: 'alice@example.com',
        password: 'wrong-password',
      }),
      env,
      params: {},
    });
    expect(badLogin.status).toBe(401);
    const badLoginJson = (await badLogin.json()) as { error: string };
    expect(badLoginJson.error).toBe('Invalid email or password.');

    // Correct login works
    const goodLogin = await loginPost({
      request: makeJsonRequest('/api/auth/login', 'POST', {
        identifier: 'alice_3d',
        password: 'super-secure-password',
      }),
      env,
      params: {},
    });
    expect(goodLogin.status).toBe(200);
  });

  it('rejects cross-origin and null-origin POST requests with 403 CSRF protection', async () => {
    const { env } = createTestEnv();

    const evilOrigin = await registerPost({
      request: makeJsonRequest(
        '/api/auth/register',
        'POST',
        { email: 'x@example.com', username: 'evil_user', password: 'password123' },
        { origin: 'https://evil.example' },
      ),
      env,
      params: {},
    });
    expect(evilOrigin.status).toBe(403);

    const nullOrigin = await loginPost({
      request: makeJsonRequest(
        '/api/auth/login',
        'POST',
        { email: 'x@example.com', password: 'password123' },
        { origin: 'null' },
      ),
      env,
      params: {},
    });
    expect(nullOrigin.status).toBe(403);

    const evilReferer = await logoutPost({
      request: new Request('https://gurat.pages.dev/api/auth/logout', {
        method: 'POST',
        headers: { Referer: 'https://attacker.site/csrf' },
      }),
      env,
      params: {},
    });
    expect(evilReferer.status).toBe(403);
  });

  it('enforces D1 sliding-window rate limiting with 429 and Retry-After', async () => {
    const { env, db } = createTestEnv();

    for (let i = 0; i < 3; i++) {
      const check = await checkRateLimit(db, 'test:ip1', 3, 60, 1000);
      expect(check.allowed).toBe(true);
    }
    const blocked = await checkRateLimit(db, 'test:ip1', 3, 60, 1010);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(50);

    // Resets cleanly after window expires
    const reset = await checkRateLimit(db, 'test:ip1', 3, 60, 1061);
    expect(reset.allowed).toBe(true);

    // Endpoint-level login rate limit returns 429 after 15 attempts
    let lastResp: Response | null = null;
    for (let i = 0; i < 16; i++) {
      lastResp = await loginPost({
        request: makeJsonRequest(
          '/api/auth/login',
          'POST',
          { email: 'nobody@example.com', password: 'wrongpassword' },
          { ip: '203.0.113.7' },
        ),
        env,
        params: {},
      });
    }
    expect(lastResp?.status).toBe(429);
    expect(Number(lastResp?.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('signs and verifies OAuth PKCE state cookies and rejects tamper, wrong provider, or expiry', async () => {
    const secret = 'super-strong-signing-secret-123456';
    const verifier = 'a'.repeat(64);
    const cookieHeader = await signOAuthStateCookie(
      { state: 'state-xyz', codeVerifier: verifier, provider: 'google', exp: 2000 },
      secret,
      true,
    );
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('Secure');
    expect(cookieHeader).toContain('SameSite=Lax');

    const rawValue = cookieHeader.split(';')[0].slice(`${OAUTH_STATE_COOKIE_NAME}=`.length);
    const decoded = decodeURIComponent(rawValue);

    const valid = await verifyOAuthStateCookie(decoded, secret, 'google', 'state-xyz', 1500);
    expect(valid?.codeVerifier).toBe(verifier);

    // Wrong state
    expect(await verifyOAuthStateCookie(decoded, secret, 'google', 'wrong-state', 1500)).toBeNull();
    // Wrong provider
    expect(await verifyOAuthStateCookie(decoded, secret, 'github', 'state-xyz', 1500)).toBeNull();
    // Expired
    expect(await verifyOAuthStateCookie(decoded, secret, 'google', 'state-xyz', 2001)).toBeNull();
    // Tampered payload
    const [p, sig] = decoded.split('.');
    expect(await verifyOAuthStateCookie(`${p}a.${sig}`, secret, 'google', 'state-xyz', 1500)).toBeNull();
    // Wrong secret
    expect(await verifyOAuthStateCookie(decoded, 'other-secret-value-123456789', 'google', 'state-xyz', 1500)).toBeNull();
  });

  it('defends against pre-account-takeover when OAuth email matches an unverified password account', async () => {
    const { env, db } = createTestEnv();

    // Attacker pre-registers victim@example.com with password (email_verified = 0)
    const regResp = await registerPost({
      request: makeJsonRequest('/api/auth/register', 'POST', {
        email: 'victim@example.com',
        username: 'victim_acct',
        password: 'attacker-password-1',
      }),
      env,
      params: {},
    });
    expect(regResp.status).toBe(201);
    expect(db.users[0].email_verified).toBe(0);

    // Victim signs in via verified Google OAuth -> MUST REFUSE auto-linking!
    const refused = await resolveOrCreateOAuthUser({
      db,
      provider: 'google',
      providerUserId: 'google-sub-999',
      email: 'victim@example.com',
      emailVerified: true,
      displayName: 'Real Victim',
    });
    expect(refused).toEqual({ ok: false, reason: 'unverified_email_collision' });
    expect(db.oauthAccounts).toHaveLength(0);

    // Verified email user links cleanly
    db.users[0].email_verified = 1;
    const linked = await resolveOrCreateOAuthUser({
      db,
      provider: 'google',
      providerUserId: 'google-sub-999',
      email: 'victim@example.com',
      emailVerified: true,
      displayName: 'Real Victim',
    });
    expect(linked.ok).toBe(true);
    expect(db.oauthAccounts).toHaveLength(1);

    // Unverified provider email refused
    const unverifiedProvider = await resolveOrCreateOAuthUser({
      db,
      provider: 'github',
      providerUserId: 'gh-777',
      email: 'fresh@example.com',
      emailVerified: false,
      displayName: 'Fresh User',
    });
    expect(unverifiedProvider).toEqual({ ok: false, reason: 'unverified_provider_email' });

    // Providers endpoint reflects configured flags without leaking secrets
    const provResp = await providersGet({
      request: new Request('https://gurat.pages.dev/api/auth/providers'),
      env,
      params: {},
    });
    const prov = (await provResp.json()) as Record<string, unknown>;
    expect(prov.email).toBe(true);
    expect(prov.google).toBe(false);
    expect(prov.github).toBe(false);
    expect(prov.backendReady).toBe(true);
  });
});
