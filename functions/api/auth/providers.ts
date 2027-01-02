import {
  isGithubOAuthEnabled,
  isGoogleOAuthEnabled,
  isMidtransEnabled,
  isSandboxPaymentsEnabled,
  isStripeEnabled,
  jsonResponse,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const cfCountry = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  const headerCountry = request.headers.get('CF-IPCountry');
  const rawCountry = typeof cfCountry === 'string' ? cfCountry : headerCountry;
  const viewerCountry =
    rawCountry && /^[A-Z]{2}$/i.test(rawCountry.trim()) && !/^(XX|T1)$/i.test(rawCountry.trim())
      ? rawCountry.trim().toUpperCase()
      : null;

  return jsonResponse(
    {
      email: true,
      google: isGoogleOAuthEnabled(env),
      github: isGithubOAuthEnabled(env),
      payments: {
        stripe: isStripeEnabled(env),
        midtrans: isMidtransEnabled(env),
        sandbox: isSandboxPaymentsEnabled(env),
      },
      viewerCountry,
      backendReady: Boolean(env.DB),
      storageReady: Boolean(env.ASSETS_BUCKET),
    },
    200,
    { Vary: 'CF-IPCountry' },
  );
}
