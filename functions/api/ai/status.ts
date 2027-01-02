import { getFreeAiQuotaStatus } from '../_lib/aiGuard.ts';
import { getSessionUser } from '../_lib/auth.ts';
import { getClientIpHash, jsonResponse } from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const user = await getSessionUser(request, env);
  const ipHash = await getClientIpHash(request);
  const status = await getFreeAiQuotaStatus(env.DB, env, {
    userId: user?.id,
    ipHash,
  });

  return jsonResponse(status, 200, { 'Cache-Control': 'private, no-store' });
}
