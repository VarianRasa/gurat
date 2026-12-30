import { createSession, resolveOrCreateOAuthUser } from '../../_lib/auth.ts';
import {
  buildClearOAuthStateCookie,
  getCanonicalAppOrigin,
  getOAuthSigningSecret,
  isGithubOAuthEnabled,
  isSecureRequest,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  verifyOAuthStateCookie,
} from '../../_lib/security.ts';
import type { PagesContext } from '../../_lib/types.ts';

function redirectWithError(origin: string, code: string, clearStateCookie: string): Response {
  const url = new URL(origin);
  url.searchParams.set('auth_error', code);
  return new Response(null, {
    status: 302,
    headers: {
      Location: url.toString(),
      'Set-Cookie': clearStateCookie,
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const origin = getCanonicalAppOrigin(request, env);
  const isSecure = isSecureRequest(request);
  const clearStateCookie = buildClearOAuthStateCookie(isSecure);

  if (!isGithubOAuthEnabled(env) || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.DB) {
    return redirectWithError(origin, 'github_not_configured', clearStateCookie);
  }
  const signingSecret = getOAuthSigningSecret(env, 'github');
  if (!signingSecret) {
    return redirectWithError(origin, 'github_not_configured', clearStateCookie);
  }

  const reqUrl = new URL(request.url);
  if (reqUrl.searchParams.get('error')) {
    return redirectWithError(origin, 'oauth_cancelled', clearStateCookie);
  }

  const code = reqUrl.searchParams.get('code') ?? '';
  const state = reqUrl.searchParams.get('state') ?? '';
  const cookies = parseCookies(request);
  const verifiedState = await verifyOAuthStateCookie(
    cookies[OAUTH_STATE_COOKIE_NAME],
    signingSecret,
    'github',
    state,
  );
  if (!code || !verifiedState) {
    return redirectWithError(origin, 'invalid_oauth_state', clearStateCookie);
  }

  const redirectUri = `${origin}/api/auth/github/callback`;
  const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': 'Gurat-Studio',
    },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      code_verifier: verifiedState.codeVerifier,
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenResp.ok) {
    return redirectWithError(origin, 'oauth_exchange_failed', clearStateCookie);
  }

  const tokenData = (await tokenResp.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return redirectWithError(origin, 'oauth_exchange_failed', clearStateCookie);
  }

  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Gurat-Studio',
  };

  const [userResp, emailsResp] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
  ]);

  if (!userResp.ok || !emailsResp.ok) {
    return redirectWithError(origin, 'oauth_profile_failed', clearStateCookie);
  }

  const profile = (await userResp.json()) as {
    id?: number | string;
    login?: string;
    name?: string | null;
    avatar_url?: string | null;
  };
  const emails = (await emailsResp.json()) as Array<{
    email?: string;
    primary?: boolean;
    verified?: boolean;
  }>;

  if (!profile.id || !Array.isArray(emails)) {
    return redirectWithError(origin, 'oauth_profile_failed', clearStateCookie);
  }

  const primaryVerified =
    emails.find((e) => e.primary && e.verified && typeof e.email === 'string') ??
    emails.find((e) => e.verified && typeof e.email === 'string');

  if (!primaryVerified?.email) {
    return redirectWithError(origin, 'unverified_provider_email', clearStateCookie);
  }

  const resolved = await resolveOrCreateOAuthUser({
    db: env.DB,
    provider: 'github',
    providerUserId: String(profile.id),
    email: primaryVerified.email,
    emailVerified: true,
    displayName: profile.name || profile.login || 'Artist',
    avatarUrl: profile.avatar_url ?? null,
  });

  if (!resolved.ok) {
    return redirectWithError(origin, resolved.reason, clearStateCookie);
  }

  const session = await createSession(env.DB, resolved.user.id, request);
  const headers = new Headers({
    Location: `${origin}/?auth=ok`,
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', clearStateCookie);
  headers.append('Set-Cookie', session.cookie);
  return new Response(null, { status: 302, headers });
}
