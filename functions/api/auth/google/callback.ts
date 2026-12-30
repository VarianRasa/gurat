import { createSession, resolveOrCreateOAuthUser } from '../../_lib/auth.ts';
import {
  buildClearOAuthStateCookie,
  getCanonicalAppOrigin,
  getOAuthSigningSecret,
  isGoogleOAuthEnabled,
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

  if (!isGoogleOAuthEnabled(env) || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) {
    return redirectWithError(origin, 'google_not_configured', clearStateCookie);
  }
  const signingSecret = getOAuthSigningSecret(env, 'google');
  if (!signingSecret) {
    return redirectWithError(origin, 'google_not_configured', clearStateCookie);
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
    'google',
    state,
  );
  if (!code || !verifiedState) {
    return redirectWithError(origin, 'invalid_oauth_state', clearStateCookie);
  }

  const redirectUri = `${origin}/api/auth/google/callback`;
  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifiedState.codeVerifier,
      grant_type: 'authorization_code',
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

  const profileResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!profileResp.ok) {
    return redirectWithError(origin, 'oauth_profile_failed', clearStateCookie);
  }

  const profile = (await profileResp.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!profile.sub || !profile.email) {
    return redirectWithError(origin, 'oauth_profile_failed', clearStateCookie);
  }

  const resolved = await resolveOrCreateOAuthUser({
    db: env.DB,
    provider: 'google',
    providerUserId: profile.sub,
    email: profile.email,
    emailVerified: profile.email_verified === true,
    displayName: profile.name ?? profile.email.split('@')[0] ?? 'Artist',
    avatarUrl: profile.picture ?? null,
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
