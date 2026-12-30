import { getSessionUser } from '../_lib/auth.ts';
import {
  activateOrExtendCreatorPass,
  createMidtransSnapTransaction,
  createPendingTransaction,
  createStripeCheckoutSession,
} from '../_lib/payments.ts';
import {
  checkRateLimit,
  errorResponse,
  generateUuid,
  getCanonicalAppOrigin,
  isMidtransEnabled,
  isSandboxPaymentsEnabled,
  isStripeEnabled,
  jsonResponse,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import {
  toIsoFromUnixSec,
  type CreatorTierRow,
  type CurrencyCode,
  type PagesContext,
  type PaymentProvider,
} from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const limit = await checkRateLimit(env.DB, `checkout:${user.id}`, 15, 600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many checkout requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    creatorId?: unknown;
    provider?: unknown;
    currency?: unknown;
  }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const creatorId = typeof body.creatorId === 'string' ? body.creatorId.trim() : '';
  const provider = body.provider as PaymentProvider;
  if (!creatorId) return errorResponse('creatorId is required.', 400);
  if (provider !== 'sandbox' && provider !== 'stripe' && provider !== 'midtrans') {
    return errorResponse('Unsupported payment provider.', 400);
  }
  if (creatorId === user.id) {
    return errorResponse('You cannot subscribe to yourself.', 400);
  }

  const creator = await env.DB.prepare(
    `SELECT id, username, display_name FROM users WHERE id = ?`,
  )
    .bind(creatorId)
    .first<{ id: string; username: string; display_name: string }>();
  if (!creator) return errorResponse('Creator not found.', 404);

  const tier = await env.DB.prepare(
    `SELECT id, creator_id, title, description, price_idr, price_usd_cents, is_active, updated_at
     FROM creator_tiers WHERE creator_id = ? AND is_active = 1`,
  )
    .bind(creatorId)
    .first<CreatorTierRow>();
  if (!tier) {
    return errorResponse('This creator does not have an active Creator Pass tier.', 404);
  }

  const requestedCurrency =
    body.currency === 'IDR' || body.currency === 'USD' ? body.currency : undefined;

  let currency: CurrencyCode;
  let amount: number;

  if (provider === 'stripe') {
    if (!isStripeEnabled(env)) {
      return errorResponse('Stripe payments are not configured.', 503);
    }
    if (tier.price_usd_cents <= 0) {
      return errorResponse('USD pricing is not enabled for this creator tier.', 400);
    }
    if (requestedCurrency && requestedCurrency !== 'USD') {
      return errorResponse('Stripe checkout bills in USD.', 400);
    }
    currency = 'USD';
    amount = tier.price_usd_cents;
  } else if (provider === 'midtrans') {
    if (!isMidtransEnabled(env)) {
      return errorResponse('Midtrans payments are not configured.', 503);
    }
    if (tier.price_idr <= 0) {
      return errorResponse('IDR pricing is not enabled for this creator tier.', 400);
    }
    if (requestedCurrency && requestedCurrency !== 'IDR') {
      return errorResponse('Midtrans checkout bills in IDR.', 400);
    }
    currency = 'IDR';
    amount = tier.price_idr;
  } else {
    if (!isSandboxPaymentsEnabled(env)) {
      return errorResponse('Sandbox test payments are disabled.', 403);
    }
    if (requestedCurrency === 'IDR' && tier.price_idr > 0) {
      currency = 'IDR';
      amount = tier.price_idr;
    } else if (requestedCurrency === 'USD' && tier.price_usd_cents > 0) {
      currency = 'USD';
      amount = tier.price_usd_cents;
    } else if (tier.price_idr > 0) {
      currency = 'IDR';
      amount = tier.price_idr;
    } else if (tier.price_usd_cents > 0) {
      currency = 'USD';
      amount = tier.price_usd_cents;
    } else {
      return errorResponse('Creator tier has no valid price configured.', 400);
    }
  }

  const orderId = `gurat_${generateUuid().replace(/-/g, '')}`;
  await createPendingTransaction(env.DB, {
    userId: user.id,
    creatorId,
    tierId: tier.id,
    provider,
    providerOrderId: orderId,
    amount,
    currency,
  });

  if (provider === 'sandbox') {
    const activated = await activateOrExtendCreatorPass(env.DB, {
      userId: user.id,
      creatorId,
      tierId: tier.id,
      provider: 'sandbox',
      providerOrderId: orderId,
      amount,
      currency,
    });
    if (!activated.membershipId || activated.currentPeriodEnd === null) {
      return errorResponse('Could not activate sandbox Creator Pass.', 500);
    }
    return jsonResponse({
      mode: 'sandbox',
      orderId,
      membershipId: activated.membershipId,
      currentPeriodEnd: toIsoFromUnixSec(activated.currentPeriodEnd),
      amount,
      currency,
      status: 'paid',
    });
  }

  const origin = getCanonicalAppOrigin(request, env);
  if (provider === 'stripe') {
    try {
      const session = await createStripeCheckoutSession(env, {
        orderId,
        tierTitle: tier.title,
        unitAmountCents: amount,
        customerEmail: user.email,
        successUrl: `${origin}/?creator=${encodeURIComponent(creator.username)}&payment=success`,
        cancelUrl: `${origin}/?creator=${encodeURIComponent(creator.username)}&payment=cancelled`,
      });
      return jsonResponse({
        mode: 'stripe',
        orderId,
        sessionId: session.id,
        checkoutUrl: session.url,
        amount,
        currency,
      });
    } catch (err) {
      await env.DB.prepare(
        `UPDATE payment_transactions SET status = 'failed' WHERE provider_order_id = ?`,
      )
        .bind(orderId)
        .run();
      return errorResponse(err instanceof Error ? err.message : 'Stripe checkout failed.', 502);
    }
  }

  try {
    const snap = await createMidtransSnapTransaction(env, {
      orderId,
      tierTitle: tier.title,
      grossAmountIdr: amount,
      customerEmail: user.email,
      customerName: user.display_name,
      finishUrl: `${origin}/?creator=${encodeURIComponent(creator.username)}&payment=finish`,
    });
    return jsonResponse({
      mode: 'midtrans',
      orderId,
      snapToken: snap.token,
      redirectUrl: snap.redirectUrl,
      amount,
      currency,
    });
  } catch (err) {
    await env.DB.prepare(
      `UPDATE payment_transactions SET status = 'failed' WHERE provider_order_id = ?`,
    )
      .bind(orderId)
      .run();
    return errorResponse(err instanceof Error ? err.message : 'Midtrans checkout failed.', 502);
  }
}
