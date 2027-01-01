import { getSessionUser } from '../_lib/auth.ts';
import {
  cancelStripeSubscription,
  createStripeBillingPortalSession,
  fetchStripeSubscriptionCustomerId,
} from '../_lib/payments.ts';
import {
  checkRateLimit,
  errorResponse,
  getCanonicalAppOrigin,
  jsonResponse,
  nowSec,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import {
  toIsoFromUnixSec,
  type MembershipRow,
  type PagesContext,
} from '../_lib/types.ts';

type ManageAction = 'cancel' | 'portal';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const limit = await checkRateLimit(env.DB, `payments_manage:${user.id}`, 20, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many subscription management requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{ action?: unknown; membershipId?: unknown }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const action = body.action;
  if (action !== 'cancel' && action !== 'portal') {
    return errorResponse('Unsupported action. Expected "cancel" or "portal".', 400);
  }
  const typedAction: ManageAction = action;

  const membershipId = typeof body.membershipId === 'string' ? body.membershipId.trim() : '';
  if (!membershipId || membershipId.length > 128) {
    return errorResponse('Valid membershipId is required.', 400);
  }

  // Strictly scope lookup by both membership ID and authenticated subscriber ID to prevent IDOR.
  const membership = await env.DB.prepare(
    `SELECT id, subscriber_id, creator_id, tier_id, status, provider,
            provider_subscription_id, current_period_end, cancel_at_period_end,
            canceled_at, created_at, updated_at
     FROM memberships
     WHERE id = ? AND subscriber_id = ?`,
  )
    .bind(membershipId, user.id)
    .first<MembershipRow>();

  if (!membership) {
    return errorResponse('Membership not found.', 404);
  }

  if (typedAction === 'cancel') {
    if (membership.status === 'expired') {
      return jsonResponse(
        {
          ok: true,
          action: 'cancel',
          membershipId: membership.id,
          creatorId: membership.creator_id,
          provider: membership.provider,
          status: 'expired',
          cancelAtPeriodEnd: true,
          canceledAt: membership.canceled_at ?? null,
          currentPeriodEnd: toIsoFromUnixSec(membership.current_period_end),
        },
        200,
        { 'Cache-Control': 'private, no-store' },
      );
    }

    if (
      membership.provider === 'stripe' &&
      membership.provider_subscription_id &&
      membership.provider_subscription_id.startsWith('sub_') &&
      env.STRIPE_SECRET_KEY
    ) {
      try {
        await cancelStripeSubscription(env, membership.provider_subscription_id);
      } catch {
        return errorResponse(
          'Could not reach Stripe to cancel subscription. Please try again later.',
          502,
        );
      }
    }

    const current = nowSec();
    const canceledAtIso = toIsoFromUnixSec(current);

    await env.DB.prepare(
      `UPDATE memberships
       SET status = 'cancelled',
           cancel_at_period_end = 1,
           canceled_at = ?,
           updated_at = ?
       WHERE id = ? AND subscriber_id = ?`,
    )
      .bind(canceledAtIso, current, membership.id, user.id)
      .run();

    return jsonResponse(
      {
        ok: true,
        action: 'cancel',
        membershipId: membership.id,
        creatorId: membership.creator_id,
        provider: membership.provider,
        status: 'cancelled',
        cancelAtPeriodEnd: true,
        canceledAt: canceledAtIso,
        currentPeriodEnd: toIsoFromUnixSec(membership.current_period_end),
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  // action === 'portal'
  if (membership.provider !== 'stripe') {
    return jsonResponse(
      {
        ok: false,
        action: 'portal',
        provider: membership.provider,
        error:
          'External billing portal is only available for Stripe subscriptions. Midtrans and Sandbox passes are managed directly in Gurat.',
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  if (!env.STRIPE_SECRET_KEY) {
    return jsonResponse(
      {
        ok: false,
        action: 'portal',
        provider: 'stripe',
        error: 'Stripe billing portal is not configured on this server.',
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  let stripeCustomerId: string | null = null;
  const providerSubId = membership.provider_subscription_id?.trim() ?? '';
  if (providerSubId.startsWith('cus_')) {
    stripeCustomerId = providerSubId;
  } else if (providerSubId.startsWith('sub_')) {
    stripeCustomerId = await fetchStripeSubscriptionCustomerId(env, providerSubId);
  }

  if (!stripeCustomerId) {
    return jsonResponse(
      {
        ok: false,
        action: 'portal',
        provider: 'stripe',
        error:
          'No Stripe billing customer is linked to this pass. You can cancel directly in Gurat.',
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  const returnUrl = `${getCanonicalAppOrigin(request, env)}/?community=dashboard`;
  try {
    const session = await createStripeBillingPortalSession(env, stripeCustomerId, returnUrl);
    return jsonResponse(
      {
        ok: true,
        action: 'portal',
        provider: 'stripe',
        portalUrl: session.url,
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  } catch {
    return errorResponse(
      'Could not create Stripe billing portal session. Please try again later.',
      502,
    );
  }
}
