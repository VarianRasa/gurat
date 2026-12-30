import { getSessionUser } from '../_lib/auth.ts';
import {
  errorResponse,
  isSandboxPaymentsEnabled,
  jsonResponse,
  nowSec,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import {
  toIsoFromUnixSec,
  type MembershipStatus,
  type PagesContext,
  type PaymentProvider,
} from '../_lib/types.ts';

interface JoinedMembershipRow {
  id: string;
  subscriber_id: string;
  creator_id: string;
  creator_username: string;
  creator_display_name: string;
  creator_avatar_url: string | null;
  tier_id: string;
  tier_title: string;
  price_idr: number;
  price_usd_cents: number;
  status: MembershipStatus;
  provider: PaymentProvider;
  current_period_end: number;
  created_at: number;
  updated_at: number;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const res = await env.DB.prepare(
    `SELECT m.id, m.subscriber_id, m.creator_id,
            u.username AS creator_username, u.display_name AS creator_display_name,
            u.avatar_url AS creator_avatar_url,
            m.tier_id, t.title AS tier_title, t.price_idr, t.price_usd_cents,
            m.status, m.provider, m.current_period_end, m.created_at, m.updated_at
     FROM memberships m
     INNER JOIN users u ON u.id = m.creator_id
     INNER JOIN creator_tiers t ON t.id = m.tier_id
     WHERE m.subscriber_id = ?
     ORDER BY m.current_period_end DESC`,
  )
    .bind(user.id)
    .all<JoinedMembershipRow>();

  const current = nowSec();
  const sandboxEnabled = isSandboxPaymentsEnabled(env);

  const memberships = res.results.map((row) => {
    const isSandboxRevoked = row.provider === 'sandbox' && !sandboxEnabled;
    const isActiveAccess =
      !isSandboxRevoked &&
      (row.status === 'active' || row.status === 'cancelled') &&
      row.current_period_end > current;

    return {
      id: row.id,
      creatorId: row.creator_id,
      creator: {
        id: row.creator_id,
        username: row.creator_username,
        displayName: row.creator_display_name,
        avatarUrl: row.creator_avatar_url,
      },
      tier: {
        id: row.tier_id,
        title: row.tier_title,
        priceIdr: row.price_idr,
        priceUsdCents: row.price_usd_cents,
      },
      status: row.status,
      provider: row.provider,
      isActiveAccess,
      isSandboxRevoked,
      currentPeriodEnd: toIsoFromUnixSec(row.current_period_end),
      createdAt: toIsoFromUnixSec(row.created_at),
      updatedAt: toIsoFromUnixSec(row.updated_at),
    };
  });

  return jsonResponse({ memberships }, 200, { 'Cache-Control': 'private, no-store' });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const body = await readJsonBody<{ creatorId?: unknown; membershipId?: unknown }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const creatorId = typeof body.creatorId === 'string' ? body.creatorId.trim() : '';
  const membershipId = typeof body.membershipId === 'string' ? body.membershipId.trim() : '';
  if (!creatorId && !membershipId) {
    return errorResponse('creatorId or membershipId is required.', 400);
  }

  const row = membershipId
    ? await env.DB.prepare(
        `SELECT id, subscriber_id, creator_id, status, current_period_end
         FROM memberships WHERE id = ? AND subscriber_id = ?`,
      )
        .bind(membershipId, user.id)
        .first<{
          id: string;
          subscriber_id: string;
          creator_id: string;
          status: MembershipStatus;
          current_period_end: number;
        }>()
    : await env.DB.prepare(
        `SELECT id, subscriber_id, creator_id, status, current_period_end
         FROM memberships WHERE creator_id = ? AND subscriber_id = ?`,
      )
        .bind(creatorId, user.id)
        .first<{
          id: string;
          subscriber_id: string;
          creator_id: string;
          status: MembershipStatus;
          current_period_end: number;
        }>();

  if (!row) return errorResponse('Membership not found.', 404);

  // Preserve current_period_end so cancelling keeps access until the 30-day pass expires.
  const current = nowSec();
  await env.DB.prepare(
    `UPDATE memberships SET status = 'cancelled', updated_at = ? WHERE id = ?`,
  )
    .bind(current, row.id)
    .run();

  return jsonResponse({
    ok: true,
    id: row.id,
    creatorId: row.creator_id,
    status: 'cancelled',
    currentPeriodEnd: toIsoFromUnixSec(row.current_period_end),
  });
}
