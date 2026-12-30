import {
  bytesToBase64Url,
  errorResponse,
  generateOpaqueToken,
  getCanonicalAppOrigin,
  getOAuthSigningSecret,
  isGoogleOAuthEnabled,
  isSecureRequest,
  nowSec,
  OAUTH_STATE_TTL_SEC,
  sha256Bytes,
  signOAuthStateCookie,
} from '../../_lib/security.ts';
import type { PagesContext } from '../../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!isGoogleOAuthEnabled(env) || !env.GOOGLE_CLIENT_ID || !env.DB) {
    return errorResponse('Google sign-in is not configured.', 503);
  }
  const signingSecret = getOAuthSigningSecret(env, 'google');
  if (!signingSecret) {
    return errorResponse('Google sign-in is not configured.', 503);
  }

  const state = generateOpaqueToken(32);
  const codeVerifier = generateOpaqueToken(48);
  const codeChallenge = bytesToBase64Url(await sha256Bytes(codeVerifier));
  const origin = getCanonicalAppOrigin(request, env);
  const redirectUri = `${origin}/api/auth/google/callback`;

  const stateCookie = await signOAuthStateCookie(
    {
      state,
      codeVerifier,
      provider: 'google',
      exp: nowSec() + OAUTH_STATE_TTL_SEC,
    },
    signingSecret,
    isSecureRequest(request),
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': stateCookie,
      'Cache-Control': 'no-store',
    },
  });
}
