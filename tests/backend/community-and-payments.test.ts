// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  hmacSha256Hex,
  nowSec,
  sha512Hex,
} from '../../functions/api/_lib/security.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import {
  onRequestDelete as artworkDelete,
  onRequestGet as artworkDetailGet,
  onRequestPatch as artworkPatch,
} from '../../functions/api/community/artworks/[id]/index.ts';
import { onRequestGet as artworkDownloadGet } from '../../functions/api/community/artworks/[id]/download.ts';
import { onRequestGet as artworkPreviewGet } from '../../functions/api/community/artworks/[id]/preview.ts';
import { onRequestGet as artworkThumbnailGet } from '../../functions/api/community/artworks/[id]/thumbnail.ts';
import {
  onRequestGet as artworksListGet,
  onRequestPost as artworksCreatePost,
} from '../../functions/api/community/artworks/index.ts';
import { onRequestGet as brushDownloadGet } from '../../functions/api/community/brushes/[id]/download.ts';
import {
  onRequestDelete as brushDelete,
  onRequestGet as brushDetailGet,
  onRequestPatch as brushPatch,
} from '../../functions/api/community/brushes/[id]/index.ts';
import { onRequestGet as brushPreviewGet } from '../../functions/api/community/brushes/[id]/preview.ts';
import {
  onRequestGet as brushesListGet,
  onRequestPost as brushesCreatePost,
} from '../../functions/api/community/brushes/index.ts';
import { onRequestPost as followsPost } from '../../functions/api/community/follows.ts';
import { onRequestPost as likesPost } from '../../functions/api/community/likes.ts';
import { onRequestGet as creatorProfileGet } from '../../functions/api/creators/[username].ts';
import { onRequestPut as creatorTierPut } from '../../functions/api/creators/tier.ts';
import { onRequestPost as checkoutPost } from '../../functions/api/payments/checkout.ts';
import {
  onRequestGet as membershipsGet,
  onRequestPost as membershipsCancelPost,
} from '../../functions/api/payments/memberships.ts';
import { onRequestPost as midtransWebhookPost } from '../../functions/api/payments/webhooks/midtrans.ts';
import { onRequestPost as stripeWebhookPost } from '../../functions/api/payments/webhooks/stripe.ts';
import { createTestEnv, extractCookiePair, makeJsonRequest } from './_helpers/mockEnv.ts';

// Valid 1x1 PNG base64 data URL
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const SAMPLE_PROJECT_JSON = JSON.stringify({
  version: 3,
  strokes: [{ id: 's1', points: [] }],
});

const SAMPLE_BRUSH_JSON = JSON.stringify({
  schemaVersion: 1,
  app: 'gurat-brush',
  brush: {
    id: 'secret-impasto',
    name: 'Secret Impasto',
    category: 'paint',
    builder: 'textured-ribbon',
    grainTextureId: 'gouache',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.08,
    defaultOpacity: 0.95,
    taperStart: 0.1,
    taperEnd: 0.15,
  },
});

async function registerUser(
  env: ReturnType<typeof createTestEnv>['env'],
  username: string,
): Promise<{ id: string; cookie: string }> {
  const resp = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email: `${username}@example.com`,
      username,
      displayName: username.toUpperCase(),
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(resp.status).toBe(201);
  const data = (await resp.json()) as { user: { id: string } };
  return { id: data.user.id, cookie: extractCookiePair(resp, 'gurat_session') };
}

describe('Community Gating, Creator Passes & Payment Webhooks', () => {
  it('enforces server-side gating for subscriber-only artworks & brushes, sandbox 2A cutover, and R2 cleanup', async () => {
    const { env, db, bucket } = createTestEnv();
    const creator = await registerUser(env, 'creator_one');
    const fan = await registerUser(env, 'fan_user');

    // Creator sets up 30-Day Creator Pass tier (both IDR and USD)
    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        {
          title: 'Studio Pass',
          description: 'Unlock all 3D sketches & custom brushes',
          priceIdr: 49000,
          priceUsdCents: 500,
          isActive: true,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(tierResp.status).toBe(200);

    // Publish free artwork & subscriber-only artwork (with teaser preview)
    const freeArtResp = await artworksCreatePost({
      request: makeJsonRequest(
        '/api/community/artworks',
        'POST',
        {
          title: 'Free Cube Sketch',
          description: 'Open for all',
          tags: ['cube', '3d'],
          accessLevel: 'free',
          projectJson: SAMPLE_PROJECT_JSON,
          thumbnailDataUrl: TINY_PNG,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(freeArtResp.status).toBe(201);
    const freeArt = ((await freeArtResp.json()) as { artwork: { id: string } }).artwork;

    const lockedArtResp = await artworksCreatePost({
      request: makeJsonRequest(
        '/api/community/artworks',
        'POST',
        {
          title: 'Subscriber Dragon Sculpt',
          description: 'Exclusive',
          tags: ['dragon'],
          accessLevel: 'subscribers',
          projectJson: SAMPLE_PROJECT_JSON,
          thumbnailDataUrl: TINY_PNG,
          previewDataUrl: TINY_PNG,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(lockedArtResp.status).toBe(201);
    const lockedArt = ((await lockedArtResp.json()) as { artwork: { id: string } }).artwork;

    // Publish subscriber-only brush
    const lockedBrushResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'Secret Impasto',
          category: 'paint',
          description: 'Exclusive brush',
          accessLevel: 'subscribers',
          brushJson: SAMPLE_BRUSH_JSON,
          thumbnailDataUrl: TINY_PNG,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(lockedBrushResp.status).toBe(201);
    const lockedBrush = ((await lockedBrushResp.json()) as { brush: { id: string } }).brush;

    // Unentitled fan listing MUST hide thumbnailUrl, downloadUrl, project_r2_key, and brush_json
    const listArtResp = await artworksListGet({
      request: makeJsonRequest('/api/community/artworks', 'GET', undefined, { cookie: fan.cookie }),
      env,
      params: {},
    });
    const listArtJson = (await listArtResp.json()) as {
      artworks: Array<Record<string, unknown>>;
    };
    const listedLockedArt = listArtJson.artworks.find((a) => a.id === lockedArt.id)!;
    const listedFreeArt = listArtJson.artworks.find((a) => a.id === freeArt.id)!;
    expect(listedFreeArt.isUnlocked).toBe(true);
    expect(listedFreeArt.downloadUrl).toBe(`/api/community/artworks/${freeArt.id}/download`);
    expect(listedLockedArt.isUnlocked).toBe(false);
    expect(listedLockedArt.previewUrl).toBe(`/api/community/artworks/${lockedArt.id}/preview`);
    expect(listedLockedArt.thumbnailUrl).toBeNull();
    expect(listedLockedArt.downloadUrl).toBeNull();
    expect(listedLockedArt.project_r2_key).toBeUndefined();

    // Unentitled brush listing & detail MUST NEVER expose brush_json or downloadUrl
    const listBrushResp = await brushesListGet({
      request: makeJsonRequest('/api/community/brushes', 'GET', undefined, { cookie: fan.cookie }),
      env,
      params: {},
    });
    const listBrushJson = (await listBrushResp.json()) as {
      brushes: Array<Record<string, unknown>>;
    };
    const listedBrush = listBrushJson.brushes.find((b) => b.id === lockedBrush.id)!;
    expect(listedBrush.isUnlocked).toBe(false);
    expect(listedBrush.downloadUrl).toBeNull();
    expect(listedBrush.brushJson).toBeUndefined();
    expect(listedBrush.brush_json).toBeUndefined();
    // Subscriber brush without separate previewDataUrl MUST NOT expose full thumbnail as previewUrl
    expect(listedBrush.previewUrl).toBeNull();

    const brushDetailResp = await brushDetailGet({
      request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}`, 'GET', undefined, {
        cookie: fan.cookie,
      }),
      env,
      params: { id: lockedBrush.id },
    });
    const brushDetailJson = (await brushDetailResp.json()) as { brush: Record<string, unknown> };
    expect(brushDetailJson.brush.brush_json).toBeUndefined();
    expect(brushDetailJson.brush.brushJson).toBeUndefined();

    // Teaser preview is public (200), but full thumbnail & downloads return 403 for unentitled fan!
    expect(
      (
        await artworkPreviewGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/preview`, 'GET'),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await artworkThumbnailGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/thumbnail`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await artworkDownloadGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/download`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await brushDownloadGet({
          request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}/download`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env,
          params: { id: lockedBrush.id },
        })
      ).status,
    ).toBe(403);

    // Author can ALWAYS download their own subscriber-only artwork & brush
    expect(
      (
        await artworkDownloadGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/download`, 'GET', undefined, {
            cookie: creator.cookie,
          }),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await brushDownloadGet({
          request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}/download`, 'GET', undefined, {
            cookie: creator.cookie,
          }),
          env,
          params: { id: lockedBrush.id },
        })
      ).status,
    ).toBe(200);

    // Sandbox 30-Day Creator Pass checkout unlocks everything for fan!
    const checkoutResp = await checkoutPost({
      request: makeJsonRequest(
        '/api/payments/checkout',
        'POST',
        { creatorId: creator.id, provider: 'sandbox', currency: 'IDR' },
        { cookie: fan.cookie },
      ),
      env,
      params: {},
    });
    expect(checkoutResp.status).toBe(200);
    const checkoutData = (await checkoutResp.json()) as { mode: string; status: string; amount: number };
    expect(checkoutData.mode).toBe('sandbox');
    expect(checkoutData.status).toBe('paid');
    expect(checkoutData.amount).toBe(49000);

    // Platform fee ledger split (5% of 49000 = 2450)
    expect(db.paymentTransactions[0].platform_fee_amount).toBe(2450);
    expect(db.paymentTransactions[0].creator_net_amount).toBe(46550);

    // Now fan gets 200 on full thumbnail & both downloads!
    expect(
      (
        await artworkThumbnailGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/thumbnail`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(200);
    const artDl = await artworkDownloadGet({
      request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/download`, 'GET', undefined, {
        cookie: fan.cookie,
      }),
      env,
      params: { id: lockedArt.id },
    });
    expect(artDl.status).toBe(200);
    expect(artDl.headers.get('Cache-Control')).toBe('private, no-store');

    const brushDl = await brushDownloadGet({
      request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}/download`, 'GET', undefined, {
        cookie: fan.cookie,
      }),
      env,
      params: { id: lockedBrush.id },
    });
    expect(brushDl.status).toBe(200);
    expect(await brushDl.text()).toContain('Secret Impasto');

    // Cancelling preserves access until current_period_end
    const cancelResp = await membershipsCancelPost({
      request: makeJsonRequest(
        '/api/payments/memberships',
        'POST',
        { creatorId: creator.id },
        { cookie: fan.cookie },
      ),
      env,
      params: {},
    });
    expect(cancelResp.status).toBe(200);
    expect(
      (
        await brushDownloadGet({
          request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}/download`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env,
          params: { id: lockedBrush.id },
        })
      ).status,
    ).toBe(200);

    // Approved 2A Cutover Policy: flipping ENABLE_SANDBOX_PAYMENTS='false' IMMEDIATELY revokes sandbox access!
    const liveEnv = { ...env, ENABLE_SANDBOX_PAYMENTS: 'false' };
    expect(
      (
        await artworkThumbnailGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}/thumbnail`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env: liveEnv,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await brushDownloadGet({
          request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}/download`, 'GET', undefined, {
            cookie: fan.cookie,
          }),
          env: liveEnv,
          params: { id: lockedBrush.id },
        })
      ).status,
    ).toBe(403);

    const membershipsResp = await membershipsGet({
      request: makeJsonRequest('/api/payments/memberships', 'GET', undefined, { cookie: fan.cookie }),
      env: liveEnv,
      params: {},
    });
    const mJson = (await membershipsResp.json()) as {
      memberships: Array<{ isActiveAccess: boolean; isSandboxRevoked: boolean }>;
    };
    expect(mJson.memberships[0].isActiveAccess).toBe(false);
    expect(mJson.memberships[0].isSandboxRevoked).toBe(true);

    // Follow toggle (blocks self-follow) & Like toggle
    const selfFollow = await followsPost({
      request: makeJsonRequest('/api/community/follows', 'POST', { creatorId: creator.id }, { cookie: creator.cookie }),
      env,
      params: {},
    });
    expect(selfFollow.status).toBe(400);

    const followOn = await followsPost({
      request: makeJsonRequest('/api/community/follows', 'POST', { creatorId: creator.id }, { cookie: fan.cookie }),
      env,
      params: {},
    });
    expect((await followOn.json()) as { following: boolean; followersCount: number }).toMatchObject({
      following: true,
      followersCount: 1,
    });

    const likeOn = await likesPost({
      request: makeJsonRequest(
        '/api/community/likes',
        'POST',
        { targetType: 'artwork', targetId: freeArt.id },
        { cookie: fan.cookie },
      ),
      env,
      params: {},
    });
    expect((await likeOn.json()) as { liked: boolean; likesCount: number }).toMatchObject({
      liked: true,
      likesCount: 1,
    });

    // Creator profile aggregates follower count & gates artworks/brushes
    const profResp = await creatorProfileGet({
      request: makeJsonRequest('/api/creators/creator_one', 'GET', undefined, { cookie: fan.cookie }),
      env: liveEnv,
      params: { username: 'creator_one' },
    });
    const prof = (await profResp.json()) as { followersCount: number; hasAccess: boolean; isFollowing: boolean };
    expect(prof.followersCount).toBe(1);
    expect(prof.isFollowing).toBe(true);
    expect(prof.hasAccess).toBe(false);

    // DELETE artwork & brush cleans up R2 objects!
    const preDeleteKeys = Array.from(bucket.objects.keys());
    expect(preDeleteKeys.some((k) => k.startsWith(`artworks/${lockedArt.id}/`))).toBe(true);
    expect(preDeleteKeys.some((k) => k.startsWith(`brushes/${lockedBrush.id}/`))).toBe(true);

    const delArt = await artworkDelete({
      request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}`, 'DELETE', undefined, {
        cookie: creator.cookie,
      }),
      env,
      params: { id: lockedArt.id },
    });
    expect(delArt.status).toBe(200);
    expect(
      (
        await artworkDetailGet({
          request: makeJsonRequest(`/api/community/artworks/${lockedArt.id}`, 'GET'),
          env,
          params: { id: lockedArt.id },
        })
      ).status,
    ).toBe(404);
    expect(Array.from(bucket.objects.keys()).some((k) => k.startsWith(`artworks/${lockedArt.id}/`))).toBe(false);

    const delBrush = await brushDelete({
      request: makeJsonRequest(`/api/community/brushes/${lockedBrush.id}`, 'DELETE', undefined, {
        cookie: creator.cookie,
      }),
      env,
      params: { id: lockedBrush.id },
    });
    expect(delBrush.status).toBe(200);
    expect(Array.from(bucket.objects.keys()).some((k) => k.startsWith(`brushes/${lockedBrush.id}/`))).toBe(false);
  });

  it('verifies Stripe HMAC-SHA256 webhooks (activates pass, rejects tamper, revokes on refund)', async () => {
    const { env, db } = createTestEnv({ ENABLE_SANDBOX_PAYMENTS: 'false' });
    const creator = await registerUser(env, 'stripe_creator');
    const buyer = await registerUser(env, 'stripe_buyer');

    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        { title: 'USD Pass', description: 'Pro access', priceIdr: 0, priceUsdCents: 800, isActive: true },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    const tierId = ((await tierResp.json()) as { tier: { id: string } }).tier.id;

    // Seed pending Stripe transaction
    const orderId = 'gurat_stripe_order_001';
    db.paymentTransactions.push({
      id: 'tx-stripe-1',
      user_id: buyer.id,
      creator_id: creator.id,
      tier_id: tierId,
      provider: 'stripe',
      provider_order_id: orderId,
      amount: 800,
      platform_fee_amount: 40,
      creator_net_amount: 760,
      currency: 'USD',
      status: 'pending',
      created_at: nowSec(),
      updated_at: nowSec(),
    });

    const completedBody = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_123',
          client_reference_id: orderId,
          payment_status: 'paid',
          payment_intent: 'pi_test_123',
          amount_total: 800,
          currency: 'usd',
          metadata: { order_id: orderId },
        },
      },
    });
    const ts = String(nowSec());
    const validSig = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET!, `${ts}.${completedBody}`);

    // Tampered signature -> 400
    const badResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${'0'.repeat(64)}`,
        },
        body: completedBody,
      }),
      env,
      params: {},
    });
    expect(badResp.status).toBe(400);
    expect(db.memberships).toHaveLength(0);

    // Valid signature -> activates 30-day membership!
    const okResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${validSig}`,
        },
        body: completedBody,
      }),
      env,
      params: {},
    });
    expect(okResp.status).toBe(200);
    expect(db.memberships).toHaveLength(1);
    expect(db.memberships[0].status).toBe('active');
    expect(db.memberships[0].provider).toBe('stripe');
    const firstEnd = db.memberships[0].current_period_end;

    // Replay delivery is idempotent (does not double-extend)
    const replayResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${validSig}`,
        },
        body: completedBody,
      }),
      env,
      params: {},
    });
    expect(replayResp.status).toBe(200);
    expect(db.memberships[0].current_period_end).toBe(firstEnd);

    // Refund webhook revokes membership immediately!
    const refundBody = JSON.stringify({
      type: 'charge.refunded',
      data: { object: { payment_intent: 'pi_test_123' } },
    });
    const refundSig = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET!, `${ts}.${refundBody}`);
    const refundResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${refundSig}`,
        },
        body: refundBody,
      }),
      env,
      params: {},
    });
    expect(refundResp.status).toBe(200);
    expect(db.paymentTransactions[0].status).toBe('refunded');
    expect(db.memberships[0].status).toBe('expired');

    // Replay of checkout.session.completed AFTER refund MUST NOT reactivate membership!
    const replayAfterRefund = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${validSig}`,
        },
        body: completedBody,
      }),
      env,
      params: {},
    });
    expect(replayAfterRefund.status).toBe(200);
    const replayAfterRefundJson = (await replayAfterRefund.json()) as {
      activated: boolean;
      rejectedStatus?: string;
    };
    expect(replayAfterRefundJson.activated).toBe(false);
    expect(replayAfterRefundJson.rejectedStatus).toBe('refunded');
    expect(db.memberships[0].status).toBe('expired');
    expect(db.paymentTransactions[0].status).toBe('refunded');
  });

  it('rejects Stripe checkout.session.completed with missing amount_total, wrong currency, or unpaid status, and matches dispute by payment_intent only', async () => {
    const { env, db } = createTestEnv({ ENABLE_SANDBOX_PAYMENTS: 'false' });
    const creator = await registerUser(env, 'strict_stripe_creator');
    const buyer = await registerUser(env, 'strict_stripe_buyer');

    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        { title: 'Strict USD', description: 'Strict checks', priceIdr: 0, priceUsdCents: 900, isActive: true },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    const tierId = ((await tierResp.json()) as { tier: { id: string } }).tier.id;

    const orderId = 'gurat_stripe_strict_001';
    db.paymentTransactions.push({
      id: 'tx-strict-1',
      user_id: buyer.id,
      creator_id: creator.id,
      tier_id: tierId,
      provider: 'stripe',
      provider_order_id: orderId,
      provider_payment_intent_id: null,
      amount: 900,
      platform_fee_amount: 45,
      creator_net_amount: 855,
      currency: 'USD',
      status: 'pending',
      created_at: nowSec(),
      updated_at: nowSec(),
    });

    const ts = String(nowSec());
    const sign = async (body: string) =>
      `t=${ts},v1=${await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET!, `${ts}.${body}`)}`;

    const badCases = [
      { id: 'cs_1', payment_status: 'unpaid', amount_total: 900, currency: 'usd', metadata: { order_id: orderId } },
      { id: 'cs_2', payment_status: 'paid', currency: 'usd', metadata: { order_id: orderId } },
      { id: 'cs_3', payment_status: 'paid', amount_total: 900, currency: 'eur', metadata: { order_id: orderId } },
      { id: 'cs_4', payment_status: 'paid', amount_total: 500, currency: 'usd', metadata: { order_id: orderId } },
    ];

    for (const badObj of badCases) {
      const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: badObj } });
      const resp = await stripeWebhookPost({
        request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Stripe-Signature': await sign(body) },
          body,
        }),
        env,
        params: {},
      });
      expect(resp.status).toBe(400);
    }
    expect(db.memberships).toHaveLength(0);

    // Valid completion with object-form payment_intent persists provider_payment_intent_id
    const goodBody = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_good',
          payment_status: 'paid',
          payment_intent: { id: 'pi_dispute_999' },
          amount_total: 900,
          currency: 'usd',
          metadata: { order_id: orderId },
        },
      },
    });
    const okResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': await sign(goodBody) },
        body: goodBody,
      }),
      env,
      params: {},
    });
    expect(okResp.status).toBe(200);
    expect(db.paymentTransactions[0].provider_payment_intent_id).toBe('pi_dispute_999');
    expect(db.memberships[0].status).toBe('active');

    // Dispute with ONLY payment_intent (no metadata.order_id) revokes membership immediately
    const disputeBody = JSON.stringify({
      type: 'charge.dispute.created',
      data: { object: { payment_intent: 'pi_dispute_999' } },
    });
    const disputeResp = await stripeWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': await sign(disputeBody) },
        body: disputeBody,
      }),
      env,
      params: {},
    });
    expect(disputeResp.status).toBe(200);
    expect(db.paymentTransactions[0].status).toBe('refunded');
    expect(db.memberships[0].status).toBe('expired');
  });

  it('clears preview_r2_key and deletes unblurred preview on free -> subscribers PATCH, prevents Midtrans post-refund reactivation, and blocks locked/unsafe brush publishes', async () => {
    const { env, db, bucket } = createTestEnv();
    const creator = await registerUser(env, 'patch_creator');

    // Free artwork published WITH a distinct previewDataUrl
    const artResp = await artworksCreatePost({
      request: makeJsonRequest(
        '/api/community/artworks',
        'POST',
        {
          title: 'Crisp Public Art',
          accessLevel: 'free',
          projectJson: SAMPLE_PROJECT_JSON,
          thumbnailDataUrl: TINY_PNG,
          previewDataUrl: TINY_PNG,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(artResp.status).toBe(201);
    const artId = ((await artResp.json()) as { artwork: { id: string } }).artwork.id;
    const oldArtPreviewKey = db.artworks.find((a) => a.id === artId)!.preview_r2_key!;
    expect(bucket.objects.has(oldArtPreviewKey)).toBe(true);

    // Free -> Subscribers PATCH clears preview_r2_key and deletes old crisp preview from R2
    const patchArtResp = await artworkPatch({
      request: makeJsonRequest(
        `/api/community/artworks/${artId}`,
        'PATCH',
        { accessLevel: 'subscribers' },
        { cookie: creator.cookie },
      ),
      env,
      params: { id: artId },
    });
    expect(patchArtResp.status).toBe(200);
    expect(db.artworks.find((a) => a.id === artId)!.preview_r2_key).toBeNull();
    expect(bucket.objects.has(oldArtPreviewKey)).toBe(false);
    expect(
      (
        await artworkPreviewGet({
          request: makeJsonRequest(`/api/community/artworks/${artId}/preview`, 'GET'),
          env,
          params: { id: artId },
        })
      ).status,
    ).toBe(404);

    // Same guarantee for free -> subscribers brush PATCH
    const brushResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'Crisp Public Brush',
          category: 'paint',
          accessLevel: 'free',
          brushJson: SAMPLE_BRUSH_JSON,
          thumbnailDataUrl: TINY_PNG,
          previewDataUrl: TINY_PNG,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(brushResp.status).toBe(201);
    const brushId = ((await brushResp.json()) as { brush: { id: string } }).brush.id;
    const oldBrushPreviewKey = db.brushes.find((b) => b.id === brushId)!.preview_r2_key!;
    expect(bucket.objects.has(oldBrushPreviewKey)).toBe(true);

    const patchBrushResp = await brushPatch({
      request: makeJsonRequest(
        `/api/community/brushes/${brushId}`,
        'PATCH',
        { accessLevel: 'subscribers' },
        { cookie: creator.cookie },
      ),
      env,
      params: { id: brushId },
    });
    expect(patchBrushResp.status).toBe(200);
    expect(db.brushes.find((b) => b.id === brushId)!.preview_r2_key).toBeNull();
    expect(bucket.objects.has(oldBrushPreviewKey)).toBe(false);
    expect(
      (
        await brushPreviewGet({
          request: makeJsonRequest(`/api/community/brushes/${brushId}/preview`, 'GET'),
          env,
          params: { id: brushId },
        })
      ).status,
    ).toBe(404);

    // POST /api/community/brushes rejects lockedSource: true with 403
    const lockedSourceResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'Stolen Brush',
          category: 'paint',
          accessLevel: 'free',
          brushJson: JSON.stringify({
            schemaVersion: 1,
            app: 'gurat-brush',
            brush: {
              id: 'stolen-1',
              name: 'Stolen Brush',
              category: 'paint',
              lockedSource: true,
            },
          }),
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(lockedSourceResp.status).toBe(403);

    // POST /api/community/brushes rejects unsafe and oversized customTipDataUrl with 400
    const svgTipResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'SVG Tip Brush',
          category: 'paint',
          accessLevel: 'free',
          brushJson: JSON.stringify({
            schemaVersion: 1,
            app: 'gurat-brush',
            brush: {
              id: 'svg-1',
              name: 'SVG Tip Brush',
              category: 'paint',
              customTipDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            },
          }),
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(svgTipResp.status).toBe(400);

    const oversizedTipResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'Huge Tip Brush',
          category: 'paint',
          accessLevel: 'free',
          brushJson: JSON.stringify({
            schemaVersion: 1,
            app: 'gurat-brush',
            brush: {
              id: 'huge-1',
              name: 'Huge Tip Brush',
              category: 'paint',
              customTipDataUrl: `data:image/png;base64,${'A'.repeat(360_000)}`,
            },
          }),
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(oversizedTipResp.status).toBe(400);
  });

  it('verifies Midtrans SHA-512 webhooks (activates pass, rejects tamper with 403, revokes on refund)', async () => {
    const { env, db } = createTestEnv({ ENABLE_SANDBOX_PAYMENTS: 'false' });
    const creator = await registerUser(env, 'midtrans_creator');
    const buyer = await registerUser(env, 'midtrans_buyer');

    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        { title: 'IDR Pass', description: 'QRIS access', priceIdr: 75000, priceUsdCents: 0, isActive: true },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    const tierId = ((await tierResp.json()) as { tier: { id: string } }).tier.id;

    const orderId = 'gurat_midtrans_order_001';
    db.paymentTransactions.push({
      id: 'tx-mid-1',
      user_id: buyer.id,
      creator_id: creator.id,
      tier_id: tierId,
      provider: 'midtrans',
      provider_order_id: orderId,
      amount: 75000,
      platform_fee_amount: 3750,
      creator_net_amount: 71250,
      currency: 'IDR',
      status: 'pending',
      created_at: nowSec(),
      updated_at: nowSec(),
    });

    const grossAmount = '75000.00';
    const statusCode = '200';
    const validSig = await sha512Hex(`${orderId}${statusCode}${grossAmount}${env.MIDTRANS_SERVER_KEY!}`);

    // Tampered signature -> 403
    const badResp = await midtransWebhookPost({
      request: makeJsonRequest('/api/payments/webhooks/midtrans', 'POST', {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: 'deadbeef',
        transaction_status: 'settlement',
      }),
      env,
      params: {},
    });
    expect(badResp.status).toBe(403);
    expect(db.memberships).toHaveLength(0);

    // Valid settlement -> activates 30-day membership!
    const okResp = await midtransWebhookPost({
      request: makeJsonRequest('/api/payments/webhooks/midtrans', 'POST', {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: validSig,
        transaction_status: 'settlement',
      }),
      env,
      params: {},
    });
    expect(okResp.status).toBe(200);
    expect(db.memberships).toHaveLength(1);
    expect(db.memberships[0].status).toBe('active');
    expect(db.memberships[0].provider).toBe('midtrans');
    const firstEnd = db.memberships[0].current_period_end;

    // Duplicate settlement does NOT double-extend +30 days
    const dupResp = await midtransWebhookPost({
      request: makeJsonRequest('/api/payments/webhooks/midtrans', 'POST', {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: validSig,
        transaction_status: 'settlement',
      }),
      env,
      params: {},
    });
    expect(dupResp.status).toBe(200);
    expect(db.memberships[0].current_period_end).toBe(firstEnd);

    // Refund -> revokes immediately!
    const refundResp = await midtransWebhookPost({
      request: makeJsonRequest('/api/payments/webhooks/midtrans', 'POST', {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: validSig,
        transaction_status: 'refund',
      }),
      env,
      params: {},
    });
    expect(refundResp.status).toBe(200);
    expect(db.paymentTransactions[0].status).toBe('refunded');
    expect(db.memberships[0].status).toBe('expired');

    // Replaying settlement after refund MUST NOT reactivate membership!
    const replayAfterRefund = await midtransWebhookPost({
      request: makeJsonRequest('/api/payments/webhooks/midtrans', 'POST', {
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: validSig,
        transaction_status: 'settlement',
      }),
      env,
      params: {},
    });
    expect(replayAfterRefund.status).toBe(200);
    expect(db.paymentTransactions[0].status).toBe('refunded');
    expect(db.memberships[0].status).toBe('expired');
  });
});
