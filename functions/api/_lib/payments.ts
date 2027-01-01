import {
  generateUuid,
  hexToBytes,
  hmacSha256Bytes,
  nowSec,
  sha512Hex,
  timingSafeEqualBytes,
  timingSafeEqualStrings,
} from './security.ts';
import type {
  CurrencyCode,
  D1Database,
  PagesEnv,
  PaymentProvider,
  PaymentTransactionRow,
} from './types.ts';

export const PLATFORM_FEE_BPS = 500; // 5% ledger split
export const THIRTY_DAYS_SEC = 30 * 24 * 60 * 60;
export const STRIPE_WEBHOOK_TOLERANCE_SEC = 300; // 5 minutes

export function calculatePlatformFee(amount: number): {
  amount: number;
  platformFeeAmount: number;
  creatorNetAmount: number;
} {
  const safeAmount = Math.max(0, Math.round(amount));
  const platformFeeAmount = Math.round((safeAmount * PLATFORM_FEE_BPS) / 10_000);
  return {
    amount: safeAmount,
    platformFeeAmount,
    creatorNetAmount: safeAmount - platformFeeAmount,
  };
}

export async function createPendingTransaction(
  db: D1Database,
  input: {
    userId: string;
    creatorId: string;
    tierId: string;
    provider: PaymentProvider;
    providerOrderId: string;
    providerPaymentIntentId?: string | null;
    amount: number;
    currency: CurrencyCode;
  },
): Promise<PaymentTransactionRow> {
  const fee = calculatePlatformFee(input.amount);
  const id = generateUuid();
  const current = nowSec();
  const paymentIntentId = input.providerPaymentIntentId ?? null;
  await db
    .prepare(
      `INSERT INTO payment_transactions (
        id, user_id, creator_id, tier_id, provider, provider_order_id,
        provider_payment_intent_id, amount, platform_fee_amount, creator_net_amount,
        currency, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(
      id,
      input.userId,
      input.creatorId,
      input.tierId,
      input.provider,
      input.providerOrderId,
      paymentIntentId,
      fee.amount,
      fee.platformFeeAmount,
      fee.creatorNetAmount,
      input.currency,
      current,
      current,
    )
    .run();

  return {
    id,
    user_id: input.userId,
    creator_id: input.creatorId,
    tier_id: input.tierId,
    provider: input.provider,
    provider_order_id: input.providerOrderId,
    provider_payment_intent_id: paymentIntentId,
    amount: fee.amount,
    platform_fee_amount: fee.platformFeeAmount,
    creator_net_amount: fee.creatorNetAmount,
    currency: input.currency,
    status: 'pending',
    created_at: current,
    updated_at: current,
  };
}

export async function activateOrExtendCreatorPass(
  db: D1Database,
  input: {
    userId: string;
    creatorId: string;
    tierId: string;
    provider: PaymentProvider;
    providerOrderId: string;
    providerPaymentIntentId?: string | null;
    amount: number;
    currency: CurrencyCode;
    currentSec?: number;
  },
): Promise<{
  membershipId: string | null;
  currentPeriodEnd: number | null;
  activated: boolean;
  alreadyPaid?: boolean;
  rejectedStatus?: string;
  alreadyProcessed: boolean;
}> {
  const current = input.currentSec ?? nowSec();
  const paymentIntentId = input.providerPaymentIntentId ?? null;

  // Atomic conditional status transition prevents TOCTOU double-extension and refunded-order reactivation.
  const updateResult = await db
    .prepare(
      `UPDATE payment_transactions
       SET status = 'paid',
           provider_payment_intent_id = COALESCE(?, provider_payment_intent_id),
           updated_at = ?
       WHERE provider_order_id = ? AND status = 'pending'`,
    )
    .bind(paymentIntentId, current, input.providerOrderId)
    .run();

  if ((updateResult.meta?.changes ?? 0) !== 1) {
    const existingTx = await db
      .prepare(
        `SELECT id, status FROM payment_transactions WHERE provider_order_id = ?`,
      )
      .bind(input.providerOrderId)
      .first<{ id: string; status: string }>();

    if (existingTx) {
      if (existingTx.status === 'paid') {
        const existingMembership = await db
          .prepare(
            `SELECT id, current_period_end, status FROM memberships WHERE subscriber_id = ? AND creator_id = ?`,
          )
          .bind(input.userId, input.creatorId)
          .first<{ id: string; current_period_end: number; status: string }>();
        return {
          membershipId: existingMembership?.id ?? null,
          currentPeriodEnd: existingMembership?.current_period_end ?? null,
          activated: false,
          alreadyPaid: true,
          alreadyProcessed: true,
        };
      }
      return {
        membershipId: null,
        currentPeriodEnd: null,
        activated: false,
        rejectedStatus: existingTx.status,
        alreadyProcessed: false,
      };
    }

    const fee = calculatePlatformFee(input.amount);
    await db
      .prepare(
        `INSERT INTO payment_transactions (
          id, user_id, creator_id, tier_id, provider, provider_order_id,
          provider_payment_intent_id, amount, platform_fee_amount, creator_net_amount,
          currency, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?)`,
      )
      .bind(
        generateUuid(),
        input.userId,
        input.creatorId,
        input.tierId,
        input.provider,
        input.providerOrderId,
        paymentIntentId,
        fee.amount,
        fee.platformFeeAmount,
        fee.creatorNetAmount,
        input.currency,
        current,
        current,
      )
      .run();
  }

  const existingMembership = await db
    .prepare(
      `SELECT id, current_period_end, status FROM memberships WHERE subscriber_id = ? AND creator_id = ?`,
    )
    .bind(input.userId, input.creatorId)
    .first<{ id: string; current_period_end: number; status: string }>();

  const basePeriodEnd = Math.max(existingMembership?.current_period_end ?? 0, current);
  const newPeriodEnd = basePeriodEnd + THIRTY_DAYS_SEC;
  const membershipId = existingMembership?.id ?? generateUuid();

  if (existingMembership) {
    await db
      .prepare(
        `UPDATE memberships
         SET tier_id = ?, status = 'active', provider = ?, provider_subscription_id = ?,
             current_period_end = ?, cancel_at_period_end = 0, canceled_at = NULL, updated_at = ?
         WHERE subscriber_id = ? AND creator_id = ?`,
      )
      .bind(
        input.tierId,
        input.provider,
        input.providerOrderId,
        newPeriodEnd,
        current,
        input.userId,
        input.creatorId,
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO memberships (
          id, subscriber_id, creator_id, tier_id, status, provider,
          provider_subscription_id, current_period_end, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      )
      .bind(
        membershipId,
        input.userId,
        input.creatorId,
        input.tierId,
        input.provider,
        input.providerOrderId,
        newPeriodEnd,
        current,
        current,
      )
      .run();
  }

  return {
    membershipId,
    currentPeriodEnd: newPeriodEnd,
    activated: true,
    alreadyProcessed: false,
  };
}

export async function revokeCreatorPassOnRefund(
  db: D1Database,
  identifier: {
    providerOrderId?: string | null;
    providerPaymentIntentId?: string | null;
  },
  currentSec = nowSec(),
): Promise<{ revoked: boolean }> {
  const orderId = identifier.providerOrderId?.trim() || null;
  const paymentIntentId = identifier.providerPaymentIntentId?.trim() || null;
  if (!orderId && !paymentIntentId) {
    return { revoked: false };
  }

  const tx = await db
    .prepare(
      `SELECT id, user_id, creator_id, status FROM payment_transactions
       WHERE provider_order_id = ? OR (provider_payment_intent_id IS NOT NULL AND provider_payment_intent_id = ?)`,
    )
    .bind(orderId ?? '', paymentIntentId)
    .first<{ id: string; user_id: string; creator_id: string; status: string }>();

  if (!tx) return { revoked: false };

  await db
    .prepare(
      `UPDATE payment_transactions SET status = 'refunded', updated_at = ? WHERE id = ?`,
    )
    .bind(currentSec, tx.id)
    .run();

  await db
    .prepare(
      `UPDATE memberships
       SET status = 'expired', current_period_end = ?, updated_at = ?
       WHERE subscriber_id = ? AND creator_id = ?`,
    )
    .bind(currentSec, currentSec, tx.user_id, tx.creator_id)
    .run();

  return { revoked: true };
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  sigHeader: string | null,
  secret: string,
  currentSec = nowSec(),
): Promise<boolean> {
  if (!sigHeader || !secret) return false;

  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of sigHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 't') timestampStr = val;
    else if (key === 'v1' && val) v1Signatures.push(val);
  }

  if (!timestampStr || !/^\d+$/.test(timestampStr) || v1Signatures.length === 0) {
    return false;
  }

  const timestamp = Number(timestampStr);
  if (!Number.isSafeInteger(timestamp) || Math.abs(currentSec - timestamp) > STRIPE_WEBHOOK_TOLERANCE_SEC) {
    return false;
  }

  const expected = await hmacSha256Bytes(secret, `${timestampStr}.${rawBody}`);
  for (const sigHex of v1Signatures) {
    const provided = hexToBytes(sigHex);
    if (provided && timingSafeEqualBytes(provided, expected)) {
      return true;
    }
  }
  return false;
}

export async function verifyMidtransWebhookSignature(
  payload: {
    order_id?: string;
    status_code?: string;
    gross_amount?: string;
    signature_key?: string;
  },
  serverKey: string,
): Promise<boolean> {
  if (
    !serverKey ||
    typeof payload.order_id !== 'string' ||
    typeof payload.status_code !== 'string' ||
    typeof payload.gross_amount !== 'string' ||
    typeof payload.signature_key !== 'string'
  ) {
    return false;
  }
  const expectedHex = await sha512Hex(
    `${payload.order_id}${payload.status_code}${payload.gross_amount}${serverKey}`,
  );
  return timingSafeEqualStrings(expectedHex.toLowerCase(), payload.signature_key.toLowerCase());
}

export async function createStripeCheckoutSession(
  env: PagesEnv,
  input: {
    orderId: string;
    tierTitle: string;
    unitAmountCents: number;
    customerEmail: string;
    successUrl: string;
    cancelUrl: string;
  },
): Promise<{ id: string; url: string }> {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error('Stripe is not configured.');
  }

  const body = new URLSearchParams({
    mode: 'payment',
    client_reference_id: input.orderId,
    customer_email: input.customerEmail,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(Math.round(input.unitAmountCents)),
    'line_items[0][price_data][product_data][name]': `${input.tierTitle} (30-Day Creator Pass)`,
    'metadata[order_id]': input.orderId,
    'payment_intent_data[metadata][order_id]': input.orderId,
  });

  const resp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Stripe checkout error (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as { id?: string; url?: string };
  if (!data.id || !data.url) {
    throw new Error('Stripe checkout response missing session URL.');
  }
  return { id: data.id, url: data.url };
}

export async function createMidtransSnapTransaction(
  env: PagesEnv,
  input: {
    orderId: string;
    tierTitle: string;
    grossAmountIdr: number;
    customerEmail: string;
    customerName: string;
    finishUrl: string;
  },
): Promise<{ token: string; redirectUrl: string }> {
  if (!env.MIDTRANS_SERVER_KEY) {
    throw new Error('Midtrans is not configured.');
  }

  const isProd = env.MIDTRANS_IS_PRODUCTION === 'true';
  const endpoint = isProd
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
  const auth = btoa(`${env.MIDTRANS_SERVER_KEY}:`);

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      transaction_details: {
        order_id: input.orderId,
        gross_amount: Math.round(input.grossAmountIdr),
      },
      item_details: [
        {
          id: input.orderId.slice(0, 50),
          price: Math.round(input.grossAmountIdr),
          quantity: 1,
          name: `${input.tierTitle} (30-Day Pass)`.slice(0, 50),
        },
      ],
      customer_details: {
        first_name: input.customerName.slice(0, 50),
        email: input.customerEmail,
      },
      callbacks: {
        finish: input.finishUrl,
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Midtrans Snap error (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as { token?: string; redirect_url?: string };
  if (!data.token || !data.redirect_url) {
    throw new Error('Midtrans Snap response missing redirect URL.');
  }
  return { token: data.token, redirectUrl: data.redirect_url };
}

const SAFE_STRIPE_ID_RE = /^[a-zA-Z0-9_]{3,128}$/;

export async function cancelStripeSubscription(
  env: PagesEnv,
  subscriptionId: string,
): Promise<{ id: string; status: string; cancelAtPeriodEnd: boolean }> {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error('Stripe is not configured.');
  }
  const cleanId = subscriptionId.trim();
  if (!SAFE_STRIPE_ID_RE.test(cleanId)) {
    throw new Error('Invalid Stripe subscription identifier.');
  }

  const body = new URLSearchParams({
    cancel_at_period_end: 'true',
  });

  const resp = await fetch(
    `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(cleanId)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Stripe subscription cancel error (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as {
    id?: string;
    status?: string;
    cancel_at_period_end?: boolean;
  };
  return {
    id: data.id ?? cleanId,
    status: data.status ?? 'active',
    cancelAtPeriodEnd: Boolean(data.cancel_at_period_end ?? true),
  };
}

export async function fetchStripeSubscriptionCustomerId(
  env: PagesEnv,
  subscriptionId: string,
): Promise<string | null> {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error('Stripe is not configured.');
  }
  const cleanId = subscriptionId.trim();
  if (!SAFE_STRIPE_ID_RE.test(cleanId)) {
    return null;
  }

  const resp = await fetch(
    `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(cleanId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      },
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!resp.ok) {
    return null;
  }

  const data = (await resp.json()) as {
    customer?: string | { id?: string } | null;
  };
  if (typeof data.customer === 'string' && SAFE_STRIPE_ID_RE.test(data.customer)) {
    return data.customer;
  }
  if (
    data.customer &&
    typeof data.customer === 'object' &&
    typeof data.customer.id === 'string' &&
    SAFE_STRIPE_ID_RE.test(data.customer.id)
  ) {
    return data.customer.id;
  }
  return null;
}

export async function createStripeBillingPortalSession(
  env: PagesEnv,
  customerId: string,
  returnUrl: string,
): Promise<{ id: string; url: string }> {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error('Stripe is not configured.');
  }
  const cleanCustomerId = customerId.trim();
  if (!SAFE_STRIPE_ID_RE.test(cleanCustomerId)) {
    throw new Error('Invalid Stripe customer identifier.');
  }

  const body = new URLSearchParams({
    customer: cleanCustomerId,
    return_url: returnUrl,
  });

  const resp = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Stripe billing portal error (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as { id?: string; url?: string };
  if (!data.url) {
    throw new Error('Stripe billing portal response missing URL.');
  }
  return { id: data.id ?? '', url: data.url };
}
