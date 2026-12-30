import {
  activateOrExtendCreatorPass,
  revokeCreatorPassOnRefund,
  verifyStripeWebhookSignature,
} from '../../_lib/payments.ts';
import { errorResponse, jsonResponse } from '../../_lib/security.ts';
import type { PagesContext, PaymentTransactionRow } from '../../_lib/types.ts';

interface StripeEvent {
  type?: string;
  data?: {
    object?: {
      id?: string;
      client_reference_id?: string | null;
      amount_total?: number | null;
      currency?: string | null;
      metadata?: Record<string, string | undefined>;
    };
  };
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB || !env.STRIPE_WEBHOOK_SECRET) {
    return errorResponse('Stripe webhook is not configured.', 503);
  }

  const rawBody = await request.text();
  const sigHeader = request.headers.get('Stripe-Signature');
  const valid = await verifyStripeWebhookSignature(
    rawBody,
    sigHeader,
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!valid) {
    return errorResponse('Invalid Stripe signature.', 400);
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const obj = event.data?.object;
  const orderId = obj?.metadata?.order_id || obj?.client_reference_id || obj?.id || '';
  if (!orderId) {
    return jsonResponse({ received: true, ignored: true });
  }

  if (event.type === 'checkout.session.completed') {
    const tx = await env.DB.prepare(
      `SELECT id, user_id, creator_id, tier_id, provider, provider_order_id,
              amount, platform_fee_amount, creator_net_amount, currency, status,
              created_at, updated_at
       FROM payment_transactions WHERE provider_order_id = ?`,
    )
      .bind(orderId)
      .first<PaymentTransactionRow>();

    if (!tx) {
      return errorResponse('Unknown transaction order.', 404);
    }

    if (
      typeof obj?.amount_total === 'number' &&
      Math.round(obj.amount_total) !== tx.amount
    ) {
      return errorResponse('Amount mismatch.', 400);
    }

    const activated = await activateOrExtendCreatorPass(env.DB, {
      userId: tx.user_id,
      creatorId: tx.creator_id,
      tierId: tx.tier_id,
      provider: 'stripe',
      providerOrderId: tx.provider_order_id,
      amount: tx.amount,
      currency: tx.currency,
    });

    return jsonResponse({ received: true, ...activated });
  }

  if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
    const result = await revokeCreatorPassOnRefund(env.DB, orderId);
    return jsonResponse({ received: true, ...result });
  }

  return jsonResponse({ received: true, ignored: true });
}
