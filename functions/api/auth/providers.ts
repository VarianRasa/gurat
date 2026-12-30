import {
  isGithubOAuthEnabled,
  isGoogleOAuthEnabled,
  isMidtransEnabled,
  isSandboxPaymentsEnabled,
  isStripeEnabled,
  jsonResponse,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  return jsonResponse({
    email: true,
    google: isGoogleOAuthEnabled(env),
    github: isGithubOAuthEnabled(env),
    payments: {
      stripe: isStripeEnabled(env),
      midtrans: isMidtransEnabled(env),
      sandbox: isSandboxPaymentsEnabled(env),
    },
    backendReady: Boolean(env.DB),
    storageReady: Boolean(env.ASSETS_BUCKET),
  });
}
