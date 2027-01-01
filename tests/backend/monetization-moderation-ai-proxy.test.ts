// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nowSec, sha512Hex } from '../../functions/api/_lib/security.ts';
import type {
  ContentReportRow,
  D1Database,
  D1PreparedStatement,
  D1Result,
  PagesEnv,
} from '../../functions/api/_lib/types.ts';
import {
  MAX_AI_3D_IMAGE_BYTES,
  onRequestGet as aiImageTo3dGet,
  onRequestPost as aiImageTo3dPost,
} from '../../functions/api/ai/image-to-3d.ts';
import { onRequestGet as meGet } from '../../functions/api/auth/me.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import { onRequestPost as artworksCreatePost } from '../../functions/api/community/artworks/index.ts';
import { onRequestPost as brushesCreatePost } from '../../functions/api/community/brushes/index.ts';
import { onRequestPost as reportsPost } from '../../functions/api/community/reports.ts';
import { onRequestGet as creatorProfileGet } from '../../functions/api/creators/[username].ts';
import { onRequestPatch as creatorProfilePatch } from '../../functions/api/creators/profile.ts';
import { onRequestPut as creatorTierPut } from '../../functions/api/creators/tier.ts';
import { onRequestPost as checkoutPost } from '../../functions/api/payments/checkout.ts';
import { onRequestPost as managePost } from '../../functions/api/payments/manage.ts';
import { onRequestPost as midtransWebhookPost } from '../../functions/api/payments/webhooks/midtrans.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
  type MockD1Database,
} from './_helpers/mockEnv.ts';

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
    id: 'ink-pen-1',
    name: 'Studio Ink Pen',
    category: 'ink',
    builder: 'ribbon',
    grainTextureId: 'smooth',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.05,
    defaultOpacity: 1,
    taperStart: 0.1,
    taperEnd: 0.1,
  },
});

class ExtendedMockD1 implements D1Database {
  readonly base: MockD1Database;
  readonly contentReports: ContentReportRow[] = [];

  constructor(base: MockD1Database) {
    this.base = base;
  }

  private ok<T = Record<string, unknown>>(results: T[] = [], changes = 0): D1Result<T> {
    return { results, success: true, meta: { changes } };
  }

  private tryHandle<T = Record<string, unknown>>(
    rawSql: string,
    args: unknown[],
  ): D1Result<T> | null {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('UPDATE memberships SET status = \'cancelled\', cancel_at_period_end = 1')) {
      const [canceledAt, updatedAt, id, subscriberId] = args as [string, number, string, string];
      const row = this.base.memberships.find(
        (m) => m.id === id && m.subscriber_id === subscriberId,
      );
      if (!row) return this.ok([], 0);
      row.status = 'cancelled';
      row.cancel_at_period_end = 1;
      row.canceled_at = canceledAt;
      row.updated_at = updatedAt;
      return this.ok([], 1);
    }

    if (sql.startsWith('UPDATE users SET display_name = ?, bio = ?, website_url = ?, updated_at = ? WHERE id = ?')) {
      const [displayName, bio, websiteUrl, updatedAt, id] = args as [
        string,
        string,
        string | null,
        number,
        string,
      ];
      const user = this.base.users.find((u) => u.id === id);
      if (!user) return this.ok([], 0);
      user.display_name = displayName;
      user.bio = bio;
      user.website_url = websiteUrl;
      user.updated_at = updatedAt;
      return this.ok([], 1);
    }

    if (sql.startsWith('SELECT id, status, created_at FROM content_reports WHERE reporter_id = ? AND target_type = ? AND target_id = ?')) {
      const [reporterId, targetType, targetId] = args as [string, 'artwork' | 'brush', string];
      const found = this.contentReports.find(
        (r) =>
          r.reporter_id === reporterId &&
          r.target_type === targetType &&
          r.target_id === targetId,
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith('INSERT INTO content_reports')) {
      const [id, reporter_id, target_type, target_id, reason, details, created_at] = args as [
        string,
        string,
        'artwork' | 'brush',
        string,
        ContentReportRow['reason'],
        string | null,
        string,
      ];
      const dup = this.contentReports.find(
        (r) =>
          r.reporter_id === reporter_id &&
          r.target_type === target_type &&
          r.target_id === target_id,
      );
      if (dup) {
        throw new Error('UNIQUE constraint failed: content_reports.reporter_id');
      }
      this.contentReports.push({
        id,
        reporter_id,
        target_type,
        target_id,
        reason,
        details,
        status: 'open',
        created_at,
      });
      return this.ok([], 1);
    }

    return null;
  }

  prepare(query: string): D1PreparedStatement {
    const self = this;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const handled = self.tryHandle<T>(query, values);
        if (handled !== null) {
          const row = handled.results[0] ?? null;
          if (row === null) return null;
          if (column !== undefined) {
            return ((row as Record<string, unknown>)[column] ?? null) as T | null;
          }
          return row;
        }
        return self.base.prepare(query).bind(...values).first<T>(column);
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const handled = self.tryHandle<T>(query, values);
        if (handled !== null) return handled;
        return self.base.prepare(query).bind(...values).all<T>();
      },
      async run(): Promise<D1Result> {
        const handled = self.tryHandle(query, values);
        if (handled !== null) return handled;
        return self.base.prepare(query).bind(...values).run();
      },
    });
    return makeStatement([]);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const stmt of statements) {
      out.push((await stmt.all<T>()) as D1Result<T>);
    }
    return out;
  }
}

function createExtendedTestEnv(overrides: Partial<PagesEnv> = {}) {
  const { env, db, bucket } = createTestEnv(overrides);
  const extDb = new ExtendedMockD1(db);
  return {
    env: { ...env, DB: extDb },
    db,
    extDb,
    bucket,
  };
}

async function registerUser(
  env: PagesEnv,
  username: string,
): Promise<{ id: string; cookie: string }> {
  const resp = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email: `${username}@example.com`,
      username,
      displayName: `${username} Artist`,
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(resp.status).toBe(201);
  const data = (await resp.json()) as { user: { id: string } };
  return { id: data.user.id, cookie: extractCookiePair(resp, 'gurat_session') };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Midtrans Snap Checkout & SHA-512 Webhook Verification', () => {
  it('creates Midtrans Snap checkout, rejects tampered SHA-512 webhook with 403, and activates membership on valid signature', async () => {
    const { env, db } = createExtendedTestEnv({ ENABLE_SANDBOX_PAYMENTS: 'false' });
    const creator = await registerUser(env, 'midtrans_creator');
    const fan = await registerUser(env, 'midtrans_fan');

    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        {
          title: 'Indonesia Studio Pass',
          description: 'QRIS and GoPay monthly access',
          priceIdr: 55000,
          priceUsdCents: 0,
          isActive: true,
        },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    expect(tierResp.status).toBe(200);

    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          token: 'snap-token-abc123',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-token-abc123',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const checkoutResp = await checkoutPost({
      request: makeJsonRequest(
        '/api/payments/checkout',
        'POST',
        { creatorId: creator.id, provider: 'midtrans', currency: 'IDR' },
        { cookie: fan.cookie },
      ),
      env,
      params: {},
    });
    expect(checkoutResp.status).toBe(200);
    const checkoutData = (await checkoutResp.json()) as {
      mode: string;
      orderId: string;
      snapToken: string;
      redirectUrl: string;
      amount: number;
      currency: string;
    };
    expect(checkoutData.mode).toBe('midtrans');
    expect(checkoutData.snapToken).toBe('snap-token-abc123');
    expect(checkoutData.currency).toBe('IDR');
    expect(checkoutData.amount).toBe(55000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const orderId = checkoutData.orderId;
    const statusCode = '200';
    const grossAmount = '55000.00';

    // Tampered SHA-512 signature MUST be rejected with 403
    const badWebhookResp = await midtransWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/midtrans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: statusCode,
          gross_amount: grossAmount,
          signature_key: '0'.repeat(128),
          transaction_status: 'settlement',
        }),
      }),
      env,
      params: {},
    });
    expect(badWebhookResp.status).toBe(403);
    expect(db.memberships).toHaveLength(0);

    // Valid SHA-512 signature activates membership
    const validSig = await sha512Hex(
      `${orderId}${statusCode}${grossAmount}${env.MIDTRANS_SERVER_KEY!}`,
    );
    const goodWebhookResp = await midtransWebhookPost({
      request: new Request('https://gurat.pages.dev/api/payments/webhooks/midtrans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: statusCode,
          gross_amount: grossAmount,
          signature_key: validSig,
          transaction_status: 'settlement',
        }),
      }),
      env,
      params: {},
    });
    expect(goodWebhookResp.status).toBe(200);
    const goodJson = (await goodWebhookResp.json()) as { received: boolean; activated: boolean };
    expect(goodJson.received).toBe(true);
    expect(goodJson.activated).toBe(true);
    expect(db.memberships).toHaveLength(1);
    expect(db.memberships[0].status).toBe('active');
    expect(db.memberships[0].provider).toBe('midtrans');
    expect(db.memberships[0].subscriber_id).toBe(fan.id);
  });
});

describe('Subscription Management (/api/payments/manage)', () => {
  it('blocks unauthenticated and cross-user IDOR attempts, and supports cancel & portal across providers', async () => {
    const { env, db } = createExtendedTestEnv();
    const creator = await registerUser(env, 'sub_creator');
    const owner = await registerUser(env, 'sub_owner');
    const attacker = await registerUser(env, 'sub_attacker');

    const tierResp = await creatorTierPut({
      request: makeJsonRequest(
        '/api/creators/tier',
        'PUT',
        { title: 'Creator Pass', description: 'Perks', priceIdr: 49000, priceUsdCents: 500, isActive: true },
        { cookie: creator.cookie },
      ),
      env,
      params: {},
    });
    const tierId = ((await tierResp.json()) as { tier: { id: string } }).tier.id;

    // Unauthenticated -> 401
    const unauth = await managePost({
      request: makeJsonRequest('/api/payments/manage', 'POST', {
        action: 'cancel',
        membershipId: 'mem-1',
      }),
      env,
      params: {},
    });
    expect(unauth.status).toBe(401);

    const periodEnd = nowSec() + 86400 * 25;
    db.memberships.push(
      {
        id: 'mem-sandbox-1',
        subscriber_id: owner.id,
        creator_id: creator.id,
        tier_id: tierId,
        status: 'active',
        provider: 'sandbox',
        provider_subscription_id: 'gurat_sb_001',
        current_period_end: periodEnd,
        created_at: nowSec(),
        updated_at: nowSec(),
      },
      {
        id: 'mem-midtrans-1',
        subscriber_id: owner.id,
        creator_id: creator.id,
        tier_id: tierId,
        status: 'active',
        provider: 'midtrans',
        provider_subscription_id: 'gurat_mt_001',
        current_period_end: periodEnd,
        created_at: nowSec(),
        updated_at: nowSec(),
      },
      {
        id: 'mem-stripe-1',
        subscriber_id: owner.id,
        creator_id: creator.id,
        tier_id: tierId,
        status: 'active',
        provider: 'stripe',
        provider_subscription_id: 'sub_test_stripe_999',
        current_period_end: periodEnd,
        created_at: nowSec(),
        updated_at: nowSec(),
      },
    );

    // IDOR attempt by attacker MUST be rejected with 404 and leave membership untouched
    const idorCancel = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'cancel', membershipId: 'mem-sandbox-1' },
        { cookie: attacker.cookie },
      ),
      env,
      params: {},
    });
    expect(idorCancel.status).toBe(404);
    expect(db.memberships[0].status).toBe('active');

    // Sandbox cancel updates D1 cleanly
    const sandboxCancel = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'cancel', membershipId: 'mem-sandbox-1' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(sandboxCancel.status).toBe(200);
    const sandboxCancelJson = (await sandboxCancel.json()) as {
      ok: boolean;
      status: string;
      cancelAtPeriodEnd: boolean;
      canceledAt: string;
    };
    expect(sandboxCancelJson.ok).toBe(true);
    expect(sandboxCancelJson.status).toBe('cancelled');
    expect(sandboxCancelJson.cancelAtPeriodEnd).toBe(true);
    expect(sandboxCancelJson.canceledAt).toBeTruthy();
    expect(db.memberships[0].cancel_at_period_end).toBe(1);
    expect(db.memberships[0].current_period_end).toBe(periodEnd);

    // Re-subscribing to the same creator reactivates pass and resets cancel_at_period_end / canceled_at
    const resubResp = await checkoutPost({
      request: makeJsonRequest(
        '/api/payments/checkout',
        'POST',
        { creatorId: creator.id, provider: 'sandbox', currency: 'IDR' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(resubResp.status).toBe(200);
    expect(db.memberships[0].status).toBe('active');
    expect(db.memberships[0].cancel_at_period_end).toBe(0);
    expect(db.memberships[0].canceled_at).toBeNull();

    // Midtrans portal returns honest structured response { ok: false, error }
    const midtransPortal = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'portal', membershipId: 'mem-midtrans-1' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(midtransPortal.status).toBe(200);
    const midtransPortalJson = (await midtransPortal.json()) as { ok: boolean; error: string };
    expect(midtransPortalJson.ok).toBe(false);
    expect(midtransPortalJson.error.toLowerCase()).toContain('midtrans');

    // Midtrans cancel updates D1 cleanly
    const midtransCancel = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'cancel', membershipId: 'mem-midtrans-1' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(midtransCancel.status).toBe(200);
    expect(db.memberships[1].status).toBe('cancelled');
    expect(db.memberships[1].cancel_at_period_end).toBe(1);

    // Stripe portal + Stripe cancel invoke Stripe API properly
    const stripeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.stripe.com/v1/subscriptions/sub_test_stripe_999' && init?.method === 'GET') {
        return new Response(
          JSON.stringify({ id: 'sub_test_stripe_999', customer: 'cus_test_789' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.stripe.com/v1/billing_portal/sessions' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'bps_test_1', url: 'https://billing.stripe.com/p/session/test_1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.stripe.com/v1/subscriptions/sub_test_stripe_999' && init?.method === 'POST') {
        expect(String(init.body)).toContain('cancel_at_period_end=true');
        return new Response(
          JSON.stringify({ id: 'sub_test_stripe_999', status: 'active', cancel_at_period_end: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected Stripe fetch: ${init?.method} ${url}`);
    });
    vi.stubGlobal('fetch', stripeFetch);

    const stripePortal = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'portal', membershipId: 'mem-stripe-1' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(stripePortal.status).toBe(200);
    const stripePortalJson = (await stripePortal.json()) as { ok: boolean; portalUrl: string };
    expect(stripePortalJson.ok).toBe(true);
    expect(stripePortalJson.portalUrl).toBe('https://billing.stripe.com/p/session/test_1');

    const stripeCancel = await managePost({
      request: makeJsonRequest(
        '/api/payments/manage',
        'POST',
        { action: 'cancel', membershipId: 'mem-stripe-1' },
        { cookie: owner.cookie },
      ),
      env,
      params: {},
    });
    expect(stripeCancel.status).toBe(200);
    expect(db.memberships[2].status).toBe('cancelled');
    expect(db.memberships[2].cancel_at_period_end).toBe(1);
    expect(stripeFetch).toHaveBeenCalledTimes(3);
  });
});

describe('Creator Profile Editor (/api/creators/profile)', () => {
  it('validates displayName, bio, and websiteUrl strictly and blocks javascript:/data: XSS URLs', async () => {
    const { env, db } = createExtendedTestEnv();
    const user = await registerUser(env, 'profile_artist');

    // Unauthenticated -> 401
    const unauth = await creatorProfilePatch({
      request: makeJsonRequest('/api/creators/profile', 'PATCH', {
        displayName: 'New Name',
      }),
      env,
      params: {},
    });
    expect(unauth.status).toBe(401);

    // Valid update with https:// websiteUrl
    const okResp = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        {
          displayName: 'Nadia Sculptor',
          bio: '3D character artist working in Gurat.',
          websiteUrl: 'https://nadia.art/portfolio',
        },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(okResp.status).toBe(200);
    const okData = (await okResp.json()) as { user: Record<string, unknown> };
    expect(okData.user.displayName).toBe('Nadia Sculptor');
    expect(okData.user.bio).toBe('3D character artist working in Gurat.');
    expect(okData.user.websiteUrl).toBe('https://nadia.art/portfolio');
    expect(okData.user.password_hash).toBeUndefined();
    expect(okData.user.password_salt).toBeUndefined();
    expect(db.users[0].website_url).toBe('https://nadia.art/portfolio');

    // GET /api/auth/me and GET /api/creators/:username both return persisted websiteUrl
    const meResp = await meGet({
      request: makeJsonRequest('/api/auth/me', 'GET', undefined, { cookie: user.cookie }),
      env,
      params: {},
    });
    expect(meResp.status).toBe(200);
    const meJson = (await meResp.json()) as { user: { websiteUrl: string | null } };
    expect(meJson.user.websiteUrl).toBe('https://nadia.art/portfolio');

    const publicCreatorResp = await creatorProfileGet({
      request: makeJsonRequest('/api/creators/profile_artist', 'GET'),
      env,
      params: { username: 'profile_artist' },
    });
    expect(publicCreatorResp.status).toBe(200);
    const publicCreatorJson = (await publicCreatorResp.json()) as {
      creator: { websiteUrl: string | null };
    };
    expect(publicCreatorJson.creator.websiteUrl).toBe('https://nadia.art/portfolio');

    // Reject javascript: XSS URL
    const xssJs = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { websiteUrl: 'javascript:alert(document.cookie)' },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(xssJs.status).toBe(400);

    // Reject data: URL
    const xssData = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { websiteUrl: 'data:text/html,<script>alert(1)</script>' },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(xssData.status).toBe(400);

    // Reject empty or too-short displayName
    const emptyName = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { displayName: '   ' },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(emptyName.status).toBe(400);

    const shortName = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { displayName: 'A' },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(shortName.status).toBe(400);

    // Reject overly long bio (> 280 chars)
    const longBio = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { bio: 'x'.repeat(281) },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(longBio.status).toBe(400);

    // Clearing websiteUrl with empty string works cleanly
    const clearUrl = await creatorProfilePatch({
      request: makeJsonRequest(
        '/api/creators/profile',
        'PATCH',
        { websiteUrl: '' },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(clearUrl.status).toBe(200);
    const cleared = (await clearUrl.json()) as { user: { websiteUrl: string | null } };
    expect(cleared.user.websiteUrl).toBeNull();
  });
});

describe('Content Moderation Reports (/api/community/reports)', () => {
  it('handles valid reports, duplicate prevention, invalid reasons, missing targets, and unauthenticated 401', async () => {
    const { env, extDb } = createExtendedTestEnv();
    const author = await registerUser(env, 'rep_author');
    const reporter = await registerUser(env, 'rep_user');

    // Create an artwork and a brush to report
    const artResp = await artworksCreatePost({
      request: makeJsonRequest(
        '/api/community/artworks',
        'POST',
        {
          title: 'Reported Sketch',
          accessLevel: 'free',
          projectJson: SAMPLE_PROJECT_JSON,
          thumbnailDataUrl: TINY_PNG,
        },
        { cookie: author.cookie },
      ),
      env,
      params: {},
    });
    expect(artResp.status).toBe(201);
    const artworkId = ((await artResp.json()) as { artwork: { id: string } }).artwork.id;

    const brushResp = await brushesCreatePost({
      request: makeJsonRequest(
        '/api/community/brushes',
        'POST',
        {
          name: 'Reported Brush',
          category: 'ink',
          accessLevel: 'free',
          brushJson: SAMPLE_BRUSH_JSON,
          thumbnailDataUrl: TINY_PNG,
        },
        { cookie: author.cookie },
      ),
      env,
      params: {},
    });
    expect(brushResp.status).toBe(201);
    const brushId = ((await brushResp.json()) as { brush: { id: string } }).brush.id;

    // Unauthenticated -> 401
    const unauth = await reportsPost({
      request: makeJsonRequest('/api/community/reports', 'POST', {
        targetType: 'artwork',
        targetId: artworkId,
        reason: 'spam',
      }),
      env,
      params: {},
    });
    expect(unauth.status).toBe(401);

    // Invalid reason -> 400
    const badReason = await reportsPost({
      request: makeJsonRequest(
        '/api/community/reports',
        'POST',
        {
          targetType: 'artwork',
          targetId: artworkId,
          reason: 'totally_invalid_reason',
        },
        { cookie: reporter.cookie },
      ),
      env,
      params: {},
    });
    expect(badReason.status).toBe(400);

    // Missing target -> 404
    const missingTarget = await reportsPost({
      request: makeJsonRequest(
        '/api/community/reports',
        'POST',
        {
          targetType: 'artwork',
          targetId: 'does-not-exist',
          reason: 'spam',
        },
        { cookie: reporter.cookie },
      ),
      env,
      params: {},
    });
    expect(missingTarget.status).toBe(404);

    // Valid report on artwork -> 201
    const validArtReport = await reportsPost({
      request: makeJsonRequest(
        '/api/community/reports',
        'POST',
        {
          targetType: 'artwork',
          targetId: artworkId,
          reason: 'copyright',
          details: 'Uploaded without artist permission.',
        },
        { cookie: reporter.cookie },
      ),
      env,
      params: {},
    });
    expect(validArtReport.status).toBe(201);
    const artReportJson = (await validArtReport.json()) as {
      ok: boolean;
      alreadyReported: boolean;
      report: { id: string; status: string; reason: string };
    };
    expect(artReportJson.ok).toBe(true);
    expect(artReportJson.alreadyReported).toBe(false);
    expect(artReportJson.report.status).toBe('open');
    expect(extDb.contentReports).toHaveLength(1);

    // Duplicate report from same user -> cleanly reports alreadyReported without duplicating row
    const dupReport = await reportsPost({
      request: makeJsonRequest(
        '/api/community/reports',
        'POST',
        {
          targetType: 'artwork',
          targetId: artworkId,
          reason: 'spam',
        },
        { cookie: reporter.cookie },
      ),
      env,
      params: {},
    });
    expect(dupReport.status).toBe(200);
    const dupJson = (await dupReport.json()) as { ok: boolean; alreadyReported: boolean };
    expect(dupJson.ok).toBe(true);
    expect(dupJson.alreadyReported).toBe(true);
    expect(extDb.contentReports).toHaveLength(1);

    // Valid report on brush -> 201
    const validBrushReport = await reportsPost({
      request: makeJsonRequest(
        '/api/community/reports',
        'POST',
        {
          targetType: 'brush',
          targetId: brushId,
          reason: 'broken',
        },
        { cookie: reporter.cookie },
      ),
      env,
      params: {},
    });
    expect(validBrushReport.status).toBe(201);
    expect(extDb.contentReports).toHaveLength(2);
  });
});

describe('Secure AI Image-to-3D Proxy (/api/ai/image-to-3d)', () => {
  it('reports configuration status without leaking keys, validates auth/MIME, returns 503 when unconfigured, and proxies upstream when configured', async () => {
    const { env } = createExtendedTestEnv();
    const user = await registerUser(env, 'ai_artist');

    // GET unconfigured
    const statusUnconf = await aiImageTo3dGet({
      request: makeJsonRequest('/api/ai/image-to-3d', 'GET'),
      env,
      params: {},
    });
    expect(statusUnconf.status).toBe(200);
    const statusUnconfJson = (await statusUnconf.json()) as {
      configured: boolean;
      providers: Array<{ id: string; configured: boolean }>;
      maxImageBytes: number;
    };
    expect(statusUnconfJson).toEqual({
      configured: false,
      providers: [
        { id: 'meshy', configured: false },
        { id: 'tripo', configured: false },
      ],
      maxImageBytes: MAX_AI_3D_IMAGE_BYTES,
    });

    // GET configured NEVER leaks server secret key
    const configuredEnv: PagesEnv = {
      ...env,
      MESHY_API_KEY: 'msy_live_super_secret_do_not_leak',
      TRIPO_API_KEY: 'tsk_live_super_secret_do_not_leak',
    };
    const statusConf = await aiImageTo3dGet({
      request: makeJsonRequest('/api/ai/image-to-3d', 'GET'),
      env: configuredEnv,
      params: {},
    });
    expect(statusConf.status).toBe(200);
    const rawConfText = await statusConf.text();
    expect(rawConfText).not.toContain('msy_live_super_secret');
    expect(rawConfText).not.toContain('tsk_live_super_secret');
    const statusConfJson = JSON.parse(rawConfText) as {
      configured: boolean;
      providers: Array<{ id: string; configured: boolean }>;
    };
    expect(statusConfJson.configured).toBe(true);
    expect(statusConfJson.providers).toEqual([
      { id: 'meshy', configured: true },
      { id: 'tripo', configured: true },
    ]);

    // POST unauthenticated -> 401
    const unauth = await aiImageTo3dPost({
      request: makeJsonRequest('/api/ai/image-to-3d', 'POST', {
        provider: 'meshy',
        imageDataUrl: TINY_PNG,
      }),
      env: configuredEnv,
      params: {},
    });
    expect(unauth.status).toBe(401);

    // POST invalid MIME (SVG / text) -> 400
    const badMime = await aiImageTo3dPost({
      request: makeJsonRequest(
        '/api/ai/image-to-3d',
        'POST',
        {
          provider: 'meshy',
          imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        },
        { cookie: user.cookie },
      ),
      env: configuredEnv,
      params: {},
    });
    expect(badMime.status).toBe(400);

    // POST unconfigured provider -> 503 with helpful fallback guidance
    const unconfPost = await aiImageTo3dPost({
      request: makeJsonRequest(
        '/api/ai/image-to-3d',
        'POST',
        {
          provider: 'meshy',
          imageDataUrl: TINY_PNG,
        },
        { cookie: user.cookie },
      ),
      env,
      params: {},
    });
    expect(unconfPost.status).toBe(503);
    const unconfPostJson = (await unconfPost.json()) as { error: string };
    expect(unconfPostJson.error).toContain('Local 3D Relief');

    // POST configured Meshy & Tripo forward server-side Bearer header and return sanitized job info
    const aiFetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === 'https://api.meshy.ai/openapi/v1/image-to-3d') {
        expect(headers.get('Authorization')).toBe('Bearer msy_live_super_secret_do_not_leak');
        return new Response(
          JSON.stringify({
            result: 'meshy-task-001',
            status: 'PENDING',
            model_urls: { glb: 'https://assets.meshy.ai/models/meshy-task-001.glb' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.tripo3d.ai/v2/openapi/task') {
        expect(headers.get('Authorization')).toBe('Bearer tsk_live_super_secret_do_not_leak');
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: 'tripo-task-002',
              status: 'queued',
              output: { model: 'https://cdn.tripo3d.ai/tripo-task-002.glb' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected AI proxy URL: ${url}`);
    });
    vi.stubGlobal('fetch', aiFetchMock);

    const meshyResp = await aiImageTo3dPost({
      request: makeJsonRequest(
        '/api/ai/image-to-3d',
        'POST',
        { provider: 'meshy', imageDataUrl: TINY_PNG },
        { cookie: user.cookie },
      ),
      env: configuredEnv,
      params: {},
    });
    expect(meshyResp.status).toBe(200);
    expect(await meshyResp.json()).toEqual({
      ok: true,
      provider: 'meshy',
      taskId: 'meshy-task-001',
      glbUrl: 'https://assets.meshy.ai/models/meshy-task-001.glb',
      status: 'PENDING',
    });

    const tripoResp = await aiImageTo3dPost({
      request: makeJsonRequest(
        '/api/ai/image-to-3d',
        'POST',
        { provider: 'tripo', imageDataUrl: TINY_PNG },
        { cookie: user.cookie },
      ),
      env: configuredEnv,
      params: {},
    });
    expect(tripoResp.status).toBe(200);
    expect(await tripoResp.json()).toEqual({
      ok: true,
      provider: 'tripo',
      taskId: 'tripo-task-002',
      glbUrl: 'https://cdn.tripo3d.ai/tripo-task-002.glb',
      status: 'queued',
    });
    expect(aiFetchMock).toHaveBeenCalledTimes(2);
  });
});
