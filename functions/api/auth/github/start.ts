import {
  bytesToBase64Url,
  errorResponse,
  generateOpaqueToken,
  getCanonicalAppOrigin,
  getOAuthSigningSecret,
  isGithubOAuthEnabled,
  isSecureRequest,
  nowSec,
  OAUTH_STATE_TTL_SEC,
  sha256Bytes,
  signOAuthStateCookie,
} from '../../_lib/security.ts';
import type { PagesContext } from '../../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!isGithubOAuthEnabled(env) || !env.GITHUB_CLIENT_ID || !env.DB) {
    return errorResponse('GitHub sign-in is not configured.', 503);
  }
  const signingSecret = getOAuthSigningSecret(env, 'github');
  if (!signingSecret) {
    return errorResponse('GitHub sign-in is not configured.', 503);
  }

  const state = generateOpaqueToken(32);
  const codeVerifier = generateOpaqueToken(48);
  const codeChallenge = bytesToBase64Url(await sha256Bytes(codeVerifier));
  const origin = getCanonicalAppOrigin(request, env);
  const redirectUri = `${origin}/api/auth/github/callback`;

  const stateCookie = await signOAuthStateCookie(
    {
      state,
      codeVerifier,
      provider: 'github',
      exp: nowSec() + OAUTH_STATE_TTL_SEC,
    },
    signingSecret,
    isSecureRequest(request),
  );

  const authUrl = new URL('https://github.com/login/oauth/authorize');
  authUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', 'read:user user:email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': stateCookie,
      'Cache-Control': 'no-store',
    },
  });
}
