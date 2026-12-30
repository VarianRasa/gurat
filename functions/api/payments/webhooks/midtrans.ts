import {
  activateOrExtendCreatorPass,
  revokeCreatorPassOnRefund,
  verifyMidtransWebhookSignature,
} from '../../_lib/payments.ts';
import { errorResponse, jsonResponse, nowSec, readJsonBody } from '../../_lib/security.ts';
import type { PagesContext, PaymentTransactionRow } from '../../_lib/types.ts';

interface MidtransNotification {
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_status?: string;
  fraud_status?: string;
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB || !env.MIDTRANS_SERVER_KEY) {
    return errorResponse('Midtrans webhook is not configured.', 503);
  }

  const payload = await readJsonBody<MidtransNotification>(request);
  if (!payload) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const valid = await verifyMidtransWebhookSignature(payload, env.MIDTRANS_SERVER_KEY);
  if (!valid) {
    return errorResponse('Invalid Midtrans signature.', 403);
  }

  const orderId = payload.order_id ?? '';
  const txStatus = (payload.transaction_status ?? '').toLowerCase();
  const fraudStatus = (payload.fraud_status ?? '').toLowerCase();

  const tx = await env.DB.prepare(
    `SELECT id, user_id, creator_id, tier_id, provider, provider_order_id,
            provider_payment_intent_id, amount, platform_fee_amount,
            creator_net_amount, currency, status, created_at, updated_at
     FROM payment_transactions WHERE provider_order_id = ?`,
  )
    .bind(orderId)
    .first<PaymentTransactionRow>();

  if (!tx) {
    return errorResponse('Unknown transaction order.', 404);
  }

  if (
    txStatus === 'settlement' ||
    (txStatus === 'capture' && (!fraudStatus || fraudStatus === 'accept'))
  ) {
    const grossNum = Number(payload.gross_amount);
    if (!Number.isFinite(grossNum) || Math.abs(grossNum - tx.amount) > 0.01) {
      return errorResponse('Amount mismatch.', 400);
    }

    const activated = await activateOrExtendCreatorPass(env.DB, {
      userId: tx.user_id,
      creatorId: tx.creator_id,
      tierId: tx.tier_id,
      provider: 'midtrans',
      providerOrderId: tx.provider_order_id,
      amount: tx.amount,
      currency: tx.currency,
    });
    return jsonResponse({ received: true, ...activated });
  }

  if (txStatus === 'refund' || txStatus === 'partial_refund' || txStatus === 'chargeback') {
    const result = await revokeCreatorPassOnRefund(env.DB, {
      providerOrderId: tx.provider_order_id,
    });
    return jsonResponse({ received: true, ...result });
  }

  if (txStatus === 'deny' || txStatus === 'cancel' || txStatus === 'expire') {
    await env.DB.prepare(
      `UPDATE payment_transactions SET status = 'failed', updated_at = ?
       WHERE provider_order_id = ? AND status = 'pending'`,
    )
      .bind(nowSec(), tx.provider_order_id)
      .run();
    return jsonResponse({ received: true, status: 'failed' });
  }

  return jsonResponse({ received: true, ignored: true });
}
