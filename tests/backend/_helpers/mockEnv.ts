import type {
  CommunityArtworkRow,
  CommunityBrushRow,
  CreatorTierRow,
  D1Database,
  D1PreparedStatement,
  D1Result,
  MembershipRow,
  PagesEnv,
  PaymentTransactionRow,
  R2Bucket,
  R2HttpMetadata,
  R2ObjectBody,
  R2PutOptions,
  UserRow,
  WorkersAiBinding,
} from '../../../functions/api/_lib/types.ts';

interface SessionRow {
  token_hash: string;
  user_id: string;
  expires_at: number;
  created_at: number;
  ip_hash: string;
  user_agent: string;
}

interface OAuthAccountRow {
  id: string;
  user_id: string;
  provider: 'google' | 'github';
  provider_user_id: string;
  created_at: number;
}

interface RateLimitRow {
  key: string;
  count: number;
  window_start: number;
  expires_at: number;
}

interface FollowRow {
  follower_id: string;
  creator_id: string;
  created_at: number;
}

interface LikeRow {
  user_id: string;
  target_type: 'artwork' | 'brush';
  target_id: string;
  created_at: number;
}

interface McpOAuthClientRecord {
  id: string;
  client_name: string;
  redirect_uris_json: string;
  grant_types_json: string;
  token_endpoint_auth_method: string;
  client_uri: string | null;
  created_at: number;
  updated_at: number;
}

interface McpOAuthCodeRecord {
  code_hash: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  scopes_json: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string | null;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

interface McpOAuthTokenRecord {
  token_hash: string;
  token_type: 'access' | 'refresh';
  family_id: string;
  client_id: string;
  user_id: string;
  scopes_json: string;
  resource: string | null;
  expires_at: number;
  revoked_at: number | null;
  rotated_at: number | null;
  last_used_at: number | null;
  created_at: number;
}

interface McpApiKeyRecord {
  id: string;
  user_id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  scopes_json: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

interface StoredObject {
  bytes: Uint8Array;
  httpMetadata?: R2HttpMetadata;
}

export class MockR2Bucket implements R2Bucket {
  readonly objects = new Map<string, StoredObject>();

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    const copy = new Uint8Array(entry.bytes.byteLength);
    copy.set(entry.bytes);
    return {
      key,
      size: copy.byteLength,
      httpMetadata: entry.httpMetadata,
      async arrayBuffer(): Promise<ArrayBuffer> {
        return copy.buffer;
      },
      async text(): Promise<string> {
        return new TextDecoder().decode(copy);
      },
    };
  }

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream | Blob | null,
    options?: R2PutOptions,
  ): Promise<void> {
    let bytes: Uint8Array;
    if (value === null) {
      bytes = new Uint8Array(0);
    } else if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0));
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    } else {
      throw new Error('Unsupported mock R2 put payload type');
    }
    this.objects.set(key, { bytes, httpMetadata: options?.httpMetadata });
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.objects.delete(k);
    }
  }
}

export class MockWorkersAi implements WorkersAiBinding {
  readonly calls: Array<{ model: string; input: Record<string, unknown> }> = [];
  private readonly handler?: (
    model: string,
    input: Record<string, unknown>,
  ) => Promise<unknown> | unknown;

  constructor(
    handler?: (model: string, input: Record<string, unknown>) => Promise<unknown> | unknown,
  ) {
    this.handler = handler;
  }

  async run(model: string, input: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ model, input });
    if (this.handler) {
      return await this.handler(model, input);
    }
    return { response: 'Mock AI response', tool_calls: [] };
  }
}

export class MockD1Database implements D1Database {
  users: UserRow[] = [];
  oauthAccounts: OAuthAccountRow[] = [];
  sessions: SessionRow[] = [];
  rateLimits = new Map<string, RateLimitRow>();
  creatorTiers: CreatorTierRow[] = [];
  follows: FollowRow[] = [];
  memberships: MembershipRow[] = [];
  paymentTransactions: PaymentTransactionRow[] = [];
  artworks: CommunityArtworkRow[] = [];
  brushes: CommunityBrushRow[] = [];
  likes: LikeRow[] = [];
  mcpOauthClients: McpOAuthClientRecord[] = [];
  mcpOauthCodes: McpOAuthCodeRecord[] = [];
  mcpOauthTokens: McpOAuthTokenRecord[] = [];
  mcpApiKeys: McpApiKeyRecord[] = [];

  prepare(query: string): D1PreparedStatement {
    const db = this;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const res = await db.execute<T>(query, values);
        const row = res.results[0] ?? null;
        if (row === null) return null;
        if (column !== undefined) {
          return ((row as Record<string, unknown>)[column] ?? null) as T | null;
        }
        return row;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return db.execute<T>(query, values);
      },
      async run(): Promise<D1Result> {
        return db.execute(query, values);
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

  private ok<T = Record<string, unknown>>(results: T[] = [], changes = 0): D1Result<T> {
    return { results, success: true, meta: { changes } };
  }

  private likeMatch(haystack: string, pattern: string): boolean {
    const needle = pattern.replace(/^%|%$/g, '').toLowerCase();
    return haystack.toLowerCase().includes(needle);
  }

  private async execute<T = Record<string, unknown>>(
    rawSql: string,
    args: unknown[],
  ): Promise<D1Result<T>> {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    // --- rate_limits ---
    if (sql.startsWith('SELECT count, expires_at FROM rate_limits WHERE key = ?')) {
      const [key] = args as [string];
      const existing = this.rateLimits.get(key);
      return this.ok(
        existing
          ? [{ count: existing.count, expires_at: existing.expires_at } as unknown as T]
          : [],
      );
    }

    if (sql.startsWith('UPDATE rate_limits SET count = MAX(0, count - 1) WHERE key = ?')) {
      const [key] = args as [string];
      const existing = this.rateLimits.get(key);
      if (existing) {
        existing.count = Math.max(0, existing.count - 1);
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('INSERT INTO rate_limits')) {
      const [key, currentSec, newExpiresAt] = args as [string, number, number];
      const existing = this.rateLimits.get(key);
      let row: RateLimitRow;
      if (!existing || existing.expires_at <= currentSec) {
        row = { key, count: 1, window_start: currentSec, expires_at: newExpiresAt };
      } else {
        row = {
          key,
          count: existing.count + 1,
          window_start: existing.window_start,
          expires_at: existing.expires_at,
        };
      }
      this.rateLimits.set(key, row);
      return this.ok([row as unknown as T], 1);
    }

    // --- users ---
    if (sql.startsWith('INSERT INTO users')) {
      const isOAuth = sql.includes('email_verified, password_hash, password_salt, avatar_url, bio, role, created_at, updated_at) VALUES (?, ?, ?, ?, 1, NULL, NULL');
      if (isOAuth) {
        const [id, username, display_name, email, avatar_url, created_at, updated_at] = args as [
          string,
          string,
          string,
          string,
          string | null,
          number,
          number,
        ];
        this.users.push({
          id,
          username,
          display_name,
          email,
          email_verified: 1,
          password_hash: null,
          password_salt: null,
          avatar_url,
          bio: '',
          role: 'user',
          created_at,
          updated_at,
        });
      } else {
        const [id, username, display_name, email, password_hash, password_salt, created_at, updated_at] =
          args as [string, string, string, string, string, string, number, number];
        this.users.push({
          id,
          username,
          display_name,
          email,
          email_verified: 0,
          password_hash,
          password_salt,
          avatar_url: null,
          bio: '',
          role: 'user',
          created_at,
          updated_at,
        });
      }
      return this.ok([], 1);
    }

    if (sql.startsWith('UPDATE users SET display_name = ?, bio = ?, updated_at = ? WHERE id = ?')) {
      const [display_name, bio, updated_at, id] = args as [string, string, number, string];
      const user = this.users.find((u) => u.id === id);
      if (user) {
        user.display_name = display_name;
        user.bio = bio;
        user.updated_at = updated_at;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.includes('FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)')) {
      const [a, b] = args as [string, string];
      const found = this.users.find(
        (u) => u.email.toLowerCase() === a.toLowerCase() || u.username.toLowerCase() === b.toLowerCase(),
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM users WHERE LOWER(email) = LOWER(?)')) {
      const [email] = args as [string];
      const found = this.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM users WHERE LOWER(username) = LOWER(?)')) {
      const [username] = args as [string];
      const found = this.users.find((u) => u.username.toLowerCase() === username.toLowerCase());
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM users WHERE id = ?')) {
      const [id] = args as [string];
      const found = this.users.find((u) => u.id === id);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    // --- sessions ---
    if (sql.startsWith('INSERT INTO sessions')) {
      const [token_hash, user_id, expires_at, created_at, ip_hash, user_agent] = args as [
        string,
        string,
        number,
        number,
        string,
        string,
      ];
      this.sessions.push({ token_hash, user_id, expires_at, created_at, ip_hash, user_agent });
      return this.ok([], 1);
    }

    if (sql.includes('FROM sessions s INNER JOIN users u ON u.id = s.user_id')) {
      const [tokenHash, currentSec] = args as [string, number];
      const session = this.sessions.find((s) => s.token_hash === tokenHash && s.expires_at > currentSec);
      if (!session) return this.ok([]);
      const user = this.users.find((u) => u.id === session.user_id);
      return this.ok(user ? [{ ...user } as unknown as T] : []);
    }

    if (sql.startsWith('DELETE FROM sessions WHERE token_hash = ?')) {
      const [tokenHash] = args as [string];
      const before = this.sessions.length;
      this.sessions = this.sessions.filter((s) => s.token_hash !== tokenHash);
      return this.ok([], before - this.sessions.length);
    }

    // --- oauth_accounts ---
    if (sql.includes('FROM oauth_accounts oa INNER JOIN users u ON u.id = oa.user_id')) {
      const [provider, providerUserId] = args as ['google' | 'github', string];
      const oa = this.oauthAccounts.find(
        (o) => o.provider === provider && o.provider_user_id === providerUserId,
      );
      if (!oa) return this.ok([]);
      const user = this.users.find((u) => u.id === oa.user_id);
      return this.ok(user ? [{ ...user } as unknown as T] : []);
    }

    if (sql.startsWith('INSERT INTO oauth_accounts')) {
      const [id, user_id, provider, provider_user_id, created_at] = args as [
        string,
        string,
        'google' | 'github',
        string,
        number,
      ];
      this.oauthAccounts.push({ id, user_id, provider, provider_user_id, created_at });
      return this.ok([], 1);
    }

    // --- creator_tiers ---
    if (sql.startsWith('INSERT INTO creator_tiers')) {
      const [id, creator_id, title, description, price_idr, price_usd_cents, is_active, updated_at] =
        args as [string, string, string, string, number, number, number, number];
      this.creatorTiers.push({
        id,
        creator_id,
        title,
        description,
        price_idr,
        price_usd_cents,
        is_active,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.startsWith('UPDATE creator_tiers')) {
      const [title, description, price_idr, price_usd_cents, is_active, updated_at, creator_id] =
        args as [string, string, number, number, number, number, string];
      const tier = this.creatorTiers.find((t) => t.creator_id === creator_id);
      if (tier) {
        Object.assign(tier, { title, description, price_idr, price_usd_cents, is_active, updated_at });
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.includes('FROM creator_tiers WHERE creator_id = ?')) {
      const [creatorId] = args as [string];
      const requireActive = sql.includes('AND is_active = 1');
      const tier = this.creatorTiers.find(
        (t) => t.creator_id === creatorId && (!requireActive || t.is_active === 1),
      );
      return this.ok(tier ? [{ ...tier } as unknown as T] : []);
    }

    // --- follows ---
    if (sql.startsWith('SELECT COUNT(*) AS total FROM follows WHERE creator_id = ?')) {
      const [creatorId] = args as [string];
      const total = this.follows.filter((f) => f.creator_id === creatorId).length;
      return this.ok([{ total } as unknown as T]);
    }

    if (sql.startsWith('SELECT follower_id FROM follows WHERE follower_id = ? AND creator_id = ?')) {
      const [followerId, creatorId] = args as [string, string];
      const found = this.follows.find(
        (f) => f.follower_id === followerId && f.creator_id === creatorId,
      );
      return this.ok(found ? [{ follower_id: found.follower_id } as unknown as T] : []);
    }

    if (sql.startsWith('INSERT INTO follows')) {
      const [follower_id, creator_id, created_at] = args as [string, string, number];
      this.follows.push({ follower_id, creator_id, created_at });
      return this.ok([], 1);
    }

    if (sql.startsWith('DELETE FROM follows WHERE follower_id = ? AND creator_id = ?')) {
      const [follower_id, creator_id] = args as [string, string];
      const before = this.follows.length;
      this.follows = this.follows.filter(
        (f) => !(f.follower_id === follower_id && f.creator_id === creator_id),
      );
      return this.ok([], before - this.follows.length);
    }

    // --- memberships ---
    if (sql.startsWith('SELECT COUNT(*) AS total FROM memberships')) {
      const [creatorId, currentSec] = args as [string, number];
      const excludeSandbox = sql.includes("provider <> 'sandbox'");
      const total = this.memberships.filter(
        (m) =>
          m.creator_id === creatorId &&
          (!excludeSandbox || m.provider !== 'sandbox') &&
          (m.status === 'active' || m.status === 'cancelled') &&
          m.current_period_end > currentSec,
      ).length;
      return this.ok([{ total } as unknown as T]);
    }

    if (sql.includes('FROM memberships m INNER JOIN users u ON u.id = m.creator_id')) {
      const [subscriberId] = args as [string];
      const rows = this.memberships
        .filter((m) => m.subscriber_id === subscriberId)
        .sort((a, b) => b.current_period_end - a.current_period_end)
        .map((m) => {
          const creator = this.users.find((u) => u.id === m.creator_id)!;
          const tier = this.creatorTiers.find((t) => t.id === m.tier_id)!;
          return {
            id: m.id,
            subscriber_id: m.subscriber_id,
            creator_id: m.creator_id,
            creator_username: creator.username,
            creator_display_name: creator.display_name,
            creator_avatar_url: creator.avatar_url,
            tier_id: m.tier_id,
            tier_title: tier.title,
            price_idr: tier.price_idr,
            price_usd_cents: tier.price_usd_cents,
            status: m.status,
            provider: m.provider,
            current_period_end: m.current_period_end,
            created_at: m.created_at,
            updated_at: m.updated_at,
          };
        });
      return this.ok(rows as unknown as T[]);
    }

    if (sql.includes('FROM memberships WHERE subscriber_id = ? AND creator_id = ? AND status IN')) {
      const [subscriberId, creatorId, currentSec] = args as [string, string, number];
      const found = this.memberships.find(
        (m) =>
          m.subscriber_id === subscriberId &&
          m.creator_id === creatorId &&
          (m.status === 'active' || m.status === 'cancelled') &&
          m.current_period_end > currentSec,
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM memberships WHERE subscriber_id = ? AND creator_id = ?')) {
      const [subscriberId, creatorId] = args as [string, string];
      const found = this.memberships.find(
        (m) => m.subscriber_id === subscriberId && m.creator_id === creatorId,
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM memberships WHERE id = ? AND subscriber_id = ?')) {
      const [id, subscriberId] = args as [string, string];
      const found = this.memberships.find((m) => m.id === id && m.subscriber_id === subscriberId);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM memberships WHERE creator_id = ? AND subscriber_id = ?')) {
      const [creatorId, subscriberId] = args as [string, string];
      const found = this.memberships.find(
        (m) => m.creator_id === creatorId && m.subscriber_id === subscriberId,
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith('INSERT INTO memberships')) {
      const [
        id,
        subscriber_id,
        creator_id,
        tier_id,
        provider,
        provider_subscription_id,
        current_period_end,
        created_at,
        updated_at,
      ] = args as [string, string, string, string, MembershipRow['provider'], string, number, number, number];
      this.memberships.push({
        id,
        subscriber_id,
        creator_id,
        tier_id,
        status: 'active',
        provider,
        provider_subscription_id,
        current_period_end,
        created_at,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.startsWith('UPDATE memberships SET tier_id = ?')) {
      const [tier_id, provider, provider_subscription_id, current_period_end, updated_at, subscriber_id, creator_id] =
        args as [string, MembershipRow['provider'], string, number, number, string, string];
      const m = this.memberships.find(
        (row) => row.subscriber_id === subscriber_id && row.creator_id === creator_id,
      );
      if (m) {
        Object.assign(m, {
          tier_id,
          status: 'active',
          provider,
          provider_subscription_id,
          current_period_end,
          ...(sql.includes('cancel_at_period_end = 0')
            ? { cancel_at_period_end: 0, canceled_at: null }
            : {}),
          updated_at,
        });
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith("UPDATE memberships SET status = 'expired'")) {
      const [current_period_end, updated_at, subscriber_id, creator_id] = args as [
        number,
        number,
        string,
        string,
      ];
      const m = this.memberships.find(
        (row) => row.subscriber_id === subscriber_id && row.creator_id === creator_id,
      );
      if (m) {
        m.status = 'expired';
        m.current_period_end = current_period_end;
        m.updated_at = updated_at;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith("UPDATE memberships SET status = 'cancelled'")) {
      const [updated_at, id] = args as [number, string];
      const m = this.memberships.find((row) => row.id === id);
      if (m) {
        m.status = 'cancelled';
        m.updated_at = updated_at;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    // --- payment_transactions ---
    if (sql.startsWith('INSERT INTO payment_transactions')) {
      const isPaid = sql.includes("'paid'");
      const hasPaymentIntent = sql.includes('provider_payment_intent_id');
      if (hasPaymentIntent) {
        const [
          id,
          user_id,
          creator_id,
          tier_id,
          provider,
          provider_order_id,
          provider_payment_intent_id,
          amount,
          platform_fee_amount,
          creator_net_amount,
          currency,
          created_at,
          updated_at,
        ] = args as [
          string,
          string,
          string,
          string,
          PaymentTransactionRow['provider'],
          string,
          string | null,
          number,
          number,
          number,
          PaymentTransactionRow['currency'],
          number,
          number,
        ];
        this.paymentTransactions.push({
          id,
          user_id,
          creator_id,
          tier_id,
          provider,
          provider_order_id,
          provider_payment_intent_id,
          amount,
          platform_fee_amount,
          creator_net_amount,
          currency,
          status: isPaid ? 'paid' : 'pending',
          created_at,
          updated_at,
        });
        return this.ok([], 1);
      }
      const [
        id,
        user_id,
        creator_id,
        tier_id,
        provider,
        provider_order_id,
        amount,
        platform_fee_amount,
        creator_net_amount,
        currency,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        string,
        PaymentTransactionRow['provider'],
        string,
        number,
        number,
        number,
        PaymentTransactionRow['currency'],
        number,
        number,
      ];
      this.paymentTransactions.push({
        id,
        user_id,
        creator_id,
        tier_id,
        provider,
        provider_order_id,
        provider_payment_intent_id: null,
        amount,
        platform_fee_amount,
        creator_net_amount,
        currency,
        status: isPaid ? 'paid' : 'pending',
        created_at,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM payment_transactions WHERE provider_order_id = ? OR (provider_payment_intent_id IS NOT NULL AND provider_payment_intent_id = ?)')) {
      const [orderId, paymentIntentId] = args as [string, string | null];
      const found = this.paymentTransactions.find(
        (t) =>
          (orderId.length > 0 && t.provider_order_id === orderId) ||
          (paymentIntentId !== null &&
            paymentIntentId !== undefined &&
            t.provider_payment_intent_id !== null &&
            t.provider_payment_intent_id !== undefined &&
            t.provider_payment_intent_id === paymentIntentId),
      );
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.includes('FROM payment_transactions WHERE provider_order_id = ?')) {
      const [orderId] = args as [string];
      const found = this.paymentTransactions.find((t) => t.provider_order_id === orderId);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith("UPDATE payment_transactions SET status = 'paid'")) {
      if (sql.includes('provider_payment_intent_id = COALESCE')) {
        const [paymentIntentId, updated_at, orderId] = args as [string | null, number, string];
        const requirePending = sql.includes("status = 'pending'");
        const tx = this.paymentTransactions.find(
          (t) => t.provider_order_id === orderId && (!requirePending || t.status === 'pending'),
        );
        if (tx) {
          tx.status = 'paid';
          if (paymentIntentId !== null && paymentIntentId !== undefined) {
            tx.provider_payment_intent_id = paymentIntentId;
          }
          tx.updated_at = updated_at;
          return this.ok([], 1);
        }
        return this.ok([], 0);
      }
      const [updated_at, orderId] = args as [number, string];
      const requirePending = sql.includes("status = 'pending'");
      const tx = this.paymentTransactions.find(
        (t) => t.provider_order_id === orderId && (!requirePending || t.status === 'pending'),
      );
      if (tx) {
        tx.status = 'paid';
        tx.updated_at = updated_at;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith("UPDATE payment_transactions SET status = 'refunded'")) {
      const [updated_at, id] = args as [number, string];
      const tx = this.paymentTransactions.find((t) => t.id === id);
      if (tx) {
        tx.status = 'refunded';
        tx.updated_at = updated_at;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith("UPDATE payment_transactions SET status = 'failed'")) {
      if (args.length === 2) {
        const [updated_at, orderId] = args as [number, string];
        const tx = this.paymentTransactions.find(
          (t) => t.provider_order_id === orderId && t.status === 'pending',
        );
        if (tx) {
          tx.status = 'failed';
          tx.updated_at = updated_at;
          return this.ok([], 1);
        }
      } else {
        const [orderId] = args as [string];
        const tx = this.paymentTransactions.find((t) => t.provider_order_id === orderId);
        if (tx) {
          tx.status = 'failed';
          return this.ok([], 1);
        }
      }
      return this.ok([], 0);
    }

    // --- community_artworks ---
    if (sql.startsWith('SELECT COUNT(*) AS total FROM community_artworks WHERE author_id = ?')) {
      const [authorId] = args as [string];
      return this.ok([{ total: this.artworks.filter((a) => a.author_id === authorId).length } as unknown as T]);
    }

    if (sql.startsWith('INSERT INTO community_artworks')) {
      const [
        id,
        author_id,
        title,
        description,
        tags_json,
        access_level,
        preview_r2_key,
        thumbnail_r2_key,
        project_r2_key,
        stroke_count,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        string,
        string,
        CommunityArtworkRow['access_level'],
        string | null,
        string,
        string,
        number,
        number,
        number,
      ];
      this.artworks.push({
        id,
        author_id,
        title,
        description,
        tags_json,
        access_level,
        preview_r2_key,
        thumbnail_r2_key,
        project_r2_key,
        stroke_count,
        downloads_count: 0,
        likes_count: 0,
        created_at,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM community_artworks a INNER JOIN users u ON u.id = a.author_id')) {
      let rows = this.artworks.map((a) => {
        const u = this.users.find((usr) => usr.id === a.author_id)!;
        return {
          ...a,
          author_username: u.username,
          author_display_name: u.display_name,
          author_avatar_url: u.avatar_url,
        };
      });
      let idx = 0;
      if (sql.includes('WHERE a.id = ?')) {
        const id = args[idx++] as string;
        rows = rows.filter((r) => r.id === id);
        return this.ok(rows as unknown as T[]);
      }
      if (sql.includes('WHERE a.author_id = ?')) {
        const authorId = args[idx++] as string;
        rows = rows.filter((r) => r.author_id === authorId);
        rows.sort((a, b) => b.created_at - a.created_at);
        return this.ok(rows.slice(0, 50) as unknown as T[]);
      }
      if (sql.includes('a.title LIKE ?')) {
        const like = args[idx++] as string;
        idx += 3;
        rows = rows.filter(
          (r) =>
            this.likeMatch(r.title, like) ||
            this.likeMatch(r.description, like) ||
            this.likeMatch(r.tags_json, like) ||
            this.likeMatch(r.author_username, like),
        );
      }
      if (sql.includes("a.access_level = 'free'")) {
        rows = rows.filter((r) => r.access_level === 'free');
      } else if (sql.includes("a.access_level = 'subscribers'")) {
        rows = rows.filter((r) => r.access_level === 'subscribers');
      } else if (sql.includes('FROM follows f WHERE f.follower_id = ?')) {
        const viewerId = args[idx++] as string;
        rows = rows.filter((r) =>
          this.follows.some((f) => f.follower_id === viewerId && f.creator_id === r.author_id),
        );
      }
      if (sql.includes('LOWER(u.username) = ?')) {
        const author = args[idx++] as string;
        rows = rows.filter((r) => r.author_username.toLowerCase() === author.toLowerCase());
      }
      rows.sort((a, b) => b.created_at - a.created_at);
      if (sql.includes('LIMIT ? OFFSET ?')) {
        const limit = args[idx++] as number;
        const offset = args[idx++] as number;
        rows = rows.slice(offset, offset + limit);
      }
      return this.ok(rows as unknown as T[]);
    }

    if (sql.startsWith('SELECT ') && sql.includes('FROM community_artworks WHERE id = ?')) {
      const [id] = args as [string];
      const found = this.artworks.find((a) => a.id === id);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith('UPDATE community_artworks SET title = ?')) {
      const [title, description, access_level, preview_r2_key, updated_at, id] = args as [
        string,
        string,
        CommunityArtworkRow['access_level'],
        string | null,
        number,
        string,
      ];
      const a = this.artworks.find((row) => row.id === id);
      if (a) {
        Object.assign(a, { title, description, access_level, preview_r2_key, updated_at });
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('UPDATE community_artworks SET downloads_count = downloads_count + 1 WHERE id = ?')) {
      const [id] = args as [string];
      const a = this.artworks.find((row) => row.id === id);
      if (a) a.downloads_count += 1;
      return this.ok([], a ? 1 : 0);
    }

    if (sql.startsWith('UPDATE community_artworks SET likes_count = ? WHERE id = ?')) {
      const [likes_count, id] = args as [number, string];
      const a = this.artworks.find((row) => row.id === id);
      if (a) a.likes_count = likes_count;
      return this.ok([], a ? 1 : 0);
    }

    if (sql.startsWith('DELETE FROM community_artworks WHERE id = ?')) {
      const [id] = args as [string];
      const before = this.artworks.length;
      this.artworks = this.artworks.filter((a) => a.id !== id);
      return this.ok([], before - this.artworks.length);
    }

    // --- community_brushes ---
    if (sql.startsWith('SELECT COUNT(*) AS total FROM community_brushes WHERE author_id = ?')) {
      const [authorId] = args as [string];
      return this.ok([{ total: this.brushes.filter((b) => b.author_id === authorId).length } as unknown as T]);
    }

    if (sql.startsWith('INSERT INTO community_brushes')) {
      const [
        id,
        author_id,
        name,
        category,
        description,
        access_level,
        preview_r2_key,
        thumbnail_r2_key,
        brush_json,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        string,
        string,
        CommunityBrushRow['access_level'],
        string | null,
        string | null,
        string,
        number,
        number,
      ];
      this.brushes.push({
        id,
        author_id,
        name,
        category,
        description,
        access_level,
        preview_r2_key,
        thumbnail_r2_key,
        brush_json,
        downloads_count: 0,
        likes_count: 0,
        created_at,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM community_brushes b INNER JOIN users u ON u.id = b.author_id')) {
      // Intentionally omit brush_json just like the SQL projection!
      let rows = this.brushes.map((b) => {
        const u = this.users.find((usr) => usr.id === b.author_id)!;
        const { brush_json: _omit, ...rest } = b;
        void _omit;
        return {
          ...rest,
          author_username: u.username,
          author_display_name: u.display_name,
          author_avatar_url: u.avatar_url,
        };
      });
      let idx = 0;
      if (sql.includes('WHERE b.id = ?')) {
        const id = args[idx++] as string;
        rows = rows.filter((r) => r.id === id);
        return this.ok(rows as unknown as T[]);
      }
      if (sql.includes('WHERE b.author_id = ?')) {
        const authorId = args[idx++] as string;
        rows = rows.filter((r) => r.author_id === authorId);
        rows.sort((a, b) => b.created_at - a.created_at);
        return this.ok(rows.slice(0, 50) as unknown as T[]);
      }
      if (sql.includes('b.name LIKE ?')) {
        const like = args[idx++] as string;
        idx += 2;
        rows = rows.filter(
          (r) =>
            this.likeMatch(r.name, like) ||
            this.likeMatch(r.description, like) ||
            this.likeMatch(r.author_username, like),
        );
      }
      if (sql.includes('b.category = ?')) {
        const category = args[idx++] as string;
        rows = rows.filter((r) => r.category === category);
      }
      if (sql.includes("b.access_level = 'free'")) {
        rows = rows.filter((r) => r.access_level === 'free');
      } else if (sql.includes("b.access_level = 'subscribers'")) {
        rows = rows.filter((r) => r.access_level === 'subscribers');
      } else if (sql.includes('FROM follows f WHERE f.follower_id = ?')) {
        const viewerId = args[idx++] as string;
        rows = rows.filter((r) =>
          this.follows.some((f) => f.follower_id === viewerId && f.creator_id === r.author_id),
        );
      }
      if (sql.includes('LOWER(u.username) = ?')) {
        const author = args[idx++] as string;
        rows = rows.filter((r) => r.author_username.toLowerCase() === author.toLowerCase());
      }
      rows.sort((a, b) => b.created_at - a.created_at);
      if (sql.includes('LIMIT ? OFFSET ?')) {
        const limit = args[idx++] as number;
        const offset = args[idx++] as number;
        rows = rows.slice(offset, offset + limit);
      }
      return this.ok(rows as unknown as T[]);
    }

    if (sql.startsWith('SELECT ') && sql.includes('FROM community_brushes WHERE id = ?')) {
      const [id] = args as [string];
      const found = this.brushes.find((b) => b.id === id);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith('UPDATE community_brushes SET name = ?')) {
      const [name, description, access_level, preview_r2_key, updated_at, id] = args as [
        string,
        string,
        CommunityBrushRow['access_level'],
        string | null,
        number,
        string,
      ];
      const b = this.brushes.find((row) => row.id === id);
      if (b) {
        Object.assign(b, { name, description, access_level, preview_r2_key, updated_at });
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('UPDATE community_brushes SET downloads_count = downloads_count + 1 WHERE id = ?')) {
      const [id] = args as [string];
      const b = this.brushes.find((row) => row.id === id);
      if (b) b.downloads_count += 1;
      return this.ok([], b ? 1 : 0);
    }

    if (sql.startsWith('UPDATE community_brushes SET likes_count = ? WHERE id = ?')) {
      const [likes_count, id] = args as [number, string];
      const b = this.brushes.find((row) => row.id === id);
      if (b) b.likes_count = likes_count;
      return this.ok([], b ? 1 : 0);
    }

    if (sql.startsWith('DELETE FROM community_brushes WHERE id = ?')) {
      const [id] = args as [string];
      const before = this.brushes.length;
      this.brushes = this.brushes.filter((b) => b.id !== id);
      return this.ok([], before - this.brushes.length);
    }

    // --- community_likes ---
    if (sql.startsWith('SELECT target_id FROM community_likes')) {
      const [userId, targetType, ...targetIds] = args as [string, 'artwork' | 'brush', ...string[]];
      const idSet = new Set(targetIds);
      const rows = this.likes
        .filter((l) => l.user_id === userId && l.target_type === targetType && idSet.has(l.target_id))
        .map((l) => ({ target_id: l.target_id }));
      return this.ok(rows as unknown as T[]);
    }

    if (sql.startsWith('SELECT user_id FROM community_likes')) {
      const [userId, targetType, targetId] = args as [string, 'artwork' | 'brush', string];
      const found = this.likes.find(
        (l) => l.user_id === userId && l.target_type === targetType && l.target_id === targetId,
      );
      return this.ok(found ? [{ user_id: found.user_id } as unknown as T] : []);
    }

    if (sql.startsWith('SELECT COUNT(*) AS total FROM community_likes')) {
      const [targetType, targetId] = args as ['artwork' | 'brush', string];
      const total = this.likes.filter(
        (l) => l.target_type === targetType && l.target_id === targetId,
      ).length;
      return this.ok([{ total } as unknown as T]);
    }

    if (sql.startsWith('INSERT INTO community_likes')) {
      const [user_id, target_type, target_id, created_at] = args as [
        string,
        'artwork' | 'brush',
        string,
        number,
      ];
      this.likes.push({ user_id, target_type, target_id, created_at });
      return this.ok([], 1);
    }

    if (sql.startsWith('DELETE FROM community_likes WHERE user_id = ? AND target_type = ? AND target_id = ?')) {
      const [user_id, target_type, target_id] = args as [string, 'artwork' | 'brush', string];
      const before = this.likes.length;
      this.likes = this.likes.filter(
        (l) => !(l.user_id === user_id && l.target_type === target_type && l.target_id === target_id),
      );
      return this.ok([], before - this.likes.length);
    }

    if (sql.startsWith('DELETE FROM community_likes WHERE target_type = ? AND target_id = ?')) {
      const [target_type, target_id] = args as ['artwork' | 'brush', string];
      const before = this.likes.length;
      this.likes = this.likes.filter(
        (l) => !(l.target_type === target_type && l.target_id === target_id),
      );
      return this.ok([], before - this.likes.length);
    }

    if (sql.startsWith("DELETE FROM community_likes WHERE target_type = 'artwork' AND target_id = ?")) {
      const [target_id] = args as [string];
      const before = this.likes.length;
      this.likes = this.likes.filter(
        (l) => !(l.target_type === 'artwork' && l.target_id === target_id),
      );
      return this.ok([], before - this.likes.length);
    }

    if (sql.startsWith("DELETE FROM community_likes WHERE target_type = 'brush' AND target_id = ?")) {
      const [target_id] = args as [string];
      const before = this.likes.length;
      this.likes = this.likes.filter(
        (l) => !(l.target_type === 'brush' && l.target_id === target_id),
      );
      return this.ok([], before - this.likes.length);
    }

    // --- mcp_oauth_clients ---
    if (sql.startsWith('INSERT INTO mcp_oauth_clients')) {
      const [id, client_name, redirect_uris_json, grant_types_json, client_uri, created_at, updated_at] =
        args as [string, string, string, string, string | null, number, number];
      this.mcpOauthClients.push({
        id,
        client_name,
        redirect_uris_json,
        grant_types_json,
        token_endpoint_auth_method: 'none',
        client_uri,
        created_at,
        updated_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM mcp_oauth_clients WHERE id = ?')) {
      const [id] = args as [string];
      const found = this.mcpOauthClients.find((c) => c.id === id);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    // --- mcp_oauth_codes ---
    if (sql.startsWith('INSERT INTO mcp_oauth_codes')) {
      const [
        code_hash,
        client_id,
        user_id,
        redirect_uri,
        scopes_json,
        code_challenge,
        code_challenge_method,
        resource,
        expires_at,
        created_at,
      ] = args as [string, string, string, string, string, string, string, string | null, number, number];
      this.mcpOauthCodes.push({
        code_hash,
        client_id,
        user_id,
        redirect_uri,
        scopes_json,
        code_challenge,
        code_challenge_method,
        resource,
        expires_at,
        used_at: null,
        created_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM mcp_oauth_codes WHERE code_hash = ?')) {
      const [codeHash] = args as [string];
      const found = this.mcpOauthCodes.find((c) => c.code_hash === codeHash);
      return this.ok(found ? [{ ...found } as unknown as T] : []);
    }

    if (sql.startsWith('UPDATE mcp_oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?')) {
      const [usedAt, codeHash, currentSec] = args as [number, string, number];
      const found = this.mcpOauthCodes.find(
        (c) => c.code_hash === codeHash && c.used_at === null && c.expires_at > currentSec,
      );
      if (found) {
        found.used_at = usedAt;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('UPDATE mcp_oauth_codes SET used_at = COALESCE(used_at, ?) WHERE user_id = ? AND client_id = ? AND used_at IS NULL')) {
      const [usedAt, userId, clientId] = args as [number, string, string];
      let changes = 0;
      for (const code of this.mcpOauthCodes) {
        if (code.user_id === userId && code.client_id === clientId && code.used_at === null) {
          code.used_at = usedAt;
          changes += 1;
        }
      }
      return this.ok([], changes);
    }

    // --- mcp_oauth_tokens ---
    if (sql.startsWith('INSERT INTO mcp_oauth_tokens') && sql.includes('WHERE NOT EXISTS')) {
      const tokenType: 'access' | 'refresh' = sql.includes("'refresh'") ? 'refresh' : 'access';
      const [
        token_hash,
        family_id,
        client_id,
        user_id,
        scopes_json,
        resource,
        expires_at,
        created_at,
        check_family_id,
      ] = args as [string, string, string, string, string, string | null, number, number, string];
      const familyCompromisedOrRevoked = this.mcpOauthTokens.some(
        (t) =>
          t.family_id === check_family_id &&
          t.revoked_at !== null &&
          t.rotated_at === null,
      );
      if (familyCompromisedOrRevoked) {
        return this.ok([], 0);
      }
      this.mcpOauthTokens.push({
        token_hash,
        token_type: tokenType,
        family_id,
        client_id,
        user_id,
        scopes_json,
        resource,
        expires_at,
        revoked_at: null,
        rotated_at: null,
        last_used_at: null,
        created_at,
      });
      return this.ok([], 1);
    }

    if (sql.startsWith('INSERT INTO mcp_oauth_tokens')) {
      const tokenType: 'access' | 'refresh' = sql.includes("'refresh'") ? 'refresh' : 'access';
      const [token_hash, family_id, client_id, user_id, scopes_json, resource, expires_at, created_at] =
        args as [string, string, string, string, string, string | null, number, number];
      this.mcpOauthTokens.push({
        token_hash,
        token_type: tokenType,
        family_id,
        client_id,
        user_id,
        scopes_json,
        resource,
        expires_at,
        revoked_at: null,
        rotated_at: null,
        last_used_at: null,
        created_at,
      });
      return this.ok([], 1);
    }

    if (sql.includes('SELECT COUNT(DISTINCT client_id) AS cnt FROM mcp_oauth_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?')) {
      const [userId, currentSec] = args as [string, number];
      const clients = new Set(
        this.mcpOauthTokens
          .filter((t) => t.user_id === userId && t.revoked_at === null && t.expires_at > currentSec)
          .map((t) => t.client_id),
      );
      return this.ok([{ cnt: clients.size } as unknown as T]);
    }

    if (sql.includes('FROM mcp_oauth_tokens t INNER JOIN users u ON u.id = t.user_id')) {
      const [tokenHash, currentSec] = args as [string, number];
      const tok = this.mcpOauthTokens.find(
        (t) =>
          t.token_hash === tokenHash &&
          t.token_type === 'access' &&
          t.revoked_at === null &&
          t.expires_at > currentSec,
      );
      if (!tok) return this.ok([]);
      const user = this.users.find((u) => u.id === tok.user_id);
      if (!user) return this.ok([]);
      const client = this.mcpOauthClients.find((c) => c.id === tok.client_id);
      return this.ok([
        {
          ...tok,
          username: user.username,
          display_name: user.display_name,
          client_name: client?.client_name ?? null,
        } as unknown as T,
      ]);
    }

    if (sql.includes("FROM mcp_oauth_tokens WHERE token_hash = ? AND token_type = 'refresh'")) {
      const [tokenHash] = args as [string];
      const tok = this.mcpOauthTokens.find(
        (t) => t.token_hash === tokenHash && t.token_type === 'refresh',
      );
      return this.ok(tok ? [{ ...tok } as unknown as T] : []);
    }

    if (sql.includes('FROM mcp_oauth_tokens WHERE token_hash = ?')) {
      const [tokenHash] = args as [string];
      const tok = this.mcpOauthTokens.find((t) => t.token_hash === tokenHash);
      return this.ok(tok ? [{ ...tok } as unknown as T] : []);
    }

    if (sql.includes('FROM mcp_oauth_tokens t LEFT JOIN mcp_oauth_clients c ON c.id = t.client_id WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.expires_at > ?')) {
      const [userId, currentSec] = args as [string, number];
      const rows = this.mcpOauthTokens
        .filter((t) => t.user_id === userId && t.revoked_at === null && t.expires_at > currentSec)
        .sort((a, b) => b.created_at - a.created_at)
        .map((t) => {
          const client = this.mcpOauthClients.find((c) => c.id === t.client_id);
          return {
            client_id: t.client_id,
            client_name: client?.client_name ?? null,
            scopes_json: t.scopes_json,
            created_at: t.created_at,
            last_used_at: t.last_used_at,
          };
        });
      return this.ok(rows as unknown as T[]);
    }

    if (sql.startsWith('UPDATE mcp_oauth_tokens SET last_used_at = ? WHERE token_hash = ?')) {
      const [lastUsedAt, tokenHash] = args as [number, string];
      const tok = this.mcpOauthTokens.find((t) => t.token_hash === tokenHash);
      if (tok) {
        tok.last_used_at = lastUsedAt;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith("UPDATE mcp_oauth_tokens SET revoked_at = ?, rotated_at = ? WHERE token_hash = ? AND token_type = 'refresh' AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at > ?")) {
      const [revokedAt, rotatedAt, tokenHash, currentSec] = args as [number, number, string, number];
      const tok = this.mcpOauthTokens.find(
        (t) =>
          t.token_hash === tokenHash &&
          t.token_type === 'refresh' &&
          t.revoked_at === null &&
          t.rotated_at === null &&
          t.expires_at > currentSec,
      );
      if (tok) {
        tok.revoked_at = revokedAt;
        tok.rotated_at = rotatedAt;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL WHERE family_id = ?')) {
      const [revokedAt, familyId] = args as [number, string];
      let changes = 0;
      for (const tok of this.mcpOauthTokens) {
        if (tok.family_id === familyId) {
          if (tok.revoked_at === null) tok.revoked_at = revokedAt;
          tok.rotated_at = null;
          changes += 1;
        }
      }
      return this.ok([], changes);
    }

    if (sql.startsWith('UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL WHERE user_id = ? AND family_id = ?')) {
      const [revokedAt, userId, familyId] = args as [number, string, string];
      let changes = 0;
      for (const tok of this.mcpOauthTokens) {
        if (tok.user_id === userId && tok.family_id === familyId) {
          if (tok.revoked_at === null) tok.revoked_at = revokedAt;
          tok.rotated_at = null;
          changes += 1;
        }
      }
      return this.ok([], changes);
    }

    if (sql.startsWith('UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL WHERE user_id = ? AND client_id = ?')) {
      const [revokedAt, userId, clientId] = args as [number, string, string];
      let changes = 0;
      for (const tok of this.mcpOauthTokens) {
        if (tok.user_id === userId && tok.client_id === clientId) {
          if (tok.revoked_at === null) tok.revoked_at = revokedAt;
          tok.rotated_at = null;
          changes += 1;
        }
      }
      return this.ok([], changes);
    }

    if (sql.startsWith('UPDATE mcp_oauth_tokens SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL WHERE user_id = ? AND (family_id = ? OR client_id = ?)')) {
      const [revokedAt, userId, familyId, clientId] = args as [number, string, string, string];
      let changes = 0;
      for (const tok of this.mcpOauthTokens) {
        if (
          tok.user_id === userId &&
          (tok.family_id === familyId || tok.client_id === clientId)
        ) {
          if (tok.revoked_at === null) tok.revoked_at = revokedAt;
          tok.rotated_at = null;
          changes += 1;
        }
      }
      return this.ok([], changes);
    }

    // --- mcp_api_keys ---
    if (sql.includes('SELECT COUNT(*) AS cnt FROM mcp_api_keys WHERE user_id = ? AND revoked_at IS NULL')) {
      const [userId] = args as [string];
      const cnt = this.mcpApiKeys.filter((k) => k.user_id === userId && k.revoked_at === null).length;
      return this.ok([{ cnt } as unknown as T]);
    }

    if (sql.startsWith('INSERT INTO mcp_api_keys')) {
      const [id, user_id, name, key_hash, key_prefix, scopes_json, created_at] = args as [
        string,
        string,
        string,
        string,
        string,
        string,
        number,
      ];
      this.mcpApiKeys.push({
        id,
        user_id,
        name,
        key_hash,
        key_prefix,
        scopes_json,
        created_at,
        last_used_at: null,
        revoked_at: null,
      });
      return this.ok([], 1);
    }

    if (sql.includes('FROM mcp_api_keys WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC')) {
      const [userId] = args as [string];
      const rows = this.mcpApiKeys
        .filter((k) => k.user_id === userId && k.revoked_at === null)
        .sort((a, b) => b.created_at - a.created_at)
        .map(({ id, name, key_prefix, scopes_json, created_at, last_used_at }) => ({
          id,
          name,
          key_prefix,
          scopes_json,
          created_at,
          last_used_at,
        }));
      return this.ok(rows as unknown as T[]);
    }

    if (sql.includes('FROM mcp_api_keys k INNER JOIN users u ON u.id = k.user_id WHERE k.key_hash = ? AND k.revoked_at IS NULL')) {
      const [keyHash] = args as [string];
      const key = this.mcpApiKeys.find((k) => k.key_hash === keyHash && k.revoked_at === null);
      if (!key) return this.ok([]);
      const user = this.users.find((u) => u.id === key.user_id);
      if (!user) return this.ok([]);
      return this.ok([
        {
          id: key.id,
          user_id: key.user_id,
          scopes_json: key.scopes_json,
          username: user.username,
          display_name: user.display_name,
        } as unknown as T,
      ]);
    }

    if (sql.startsWith('UPDATE mcp_api_keys SET last_used_at = ? WHERE id = ?')) {
      const [lastUsedAt, id] = args as [number, string];
      const key = this.mcpApiKeys.find((k) => k.id === id);
      if (key) {
        key.last_used_at = lastUsedAt;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    if (sql.startsWith('UPDATE mcp_api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')) {
      const [revokedAt, id, userId] = args as [number, string, string];
      const key = this.mcpApiKeys.find(
        (k) => k.id === id && k.user_id === userId && k.revoked_at === null,
      );
      if (key) {
        key.revoked_at = revokedAt;
        return this.ok([], 1);
      }
      return this.ok([], 0);
    }

    throw new Error(`Unhandled mock SQL query: ${sql}`);
  }
}

export function createTestEnv(overrides: Partial<PagesEnv> = {}): {
  env: PagesEnv;
  db: MockD1Database;
  bucket: MockR2Bucket;
  ai: MockWorkersAi;
} {
  const db = new MockD1Database();
  const bucket = new MockR2Bucket();
  const ai = new MockWorkersAi();
  const env: PagesEnv = {
    DB: db,
    ASSETS_BUCKET: bucket,
    AI: ai,
    APP_ORIGIN: 'https://gurat.pages.dev',
    ENABLE_SANDBOX_PAYMENTS: 'true',
    OAUTH_STATE_SECRET: 'test-oauth-signing-secret-32bytes!',
    STRIPE_SECRET_KEY: 'sk_test_mock_key',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_stripe_secret',
    MIDTRANS_SERVER_KEY: 'SB-Mid-server-test-key',
    ...overrides,
  };
  return { env, db, bucket, ai };
}

export function extractCookiePair(response: Response, name: string): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [response.headers.get('Set-Cookie') ?? ''];
  for (const c of cookies) {
    const first = c.split(';')[0]?.trim();
    if (first?.startsWith(`${name}=`)) return first;
  }
  return '';
}

export function makeJsonRequest(
  path: string,
  method: string,
  body?: unknown,
  options: { cookie?: string; origin?: string; ip?: string; headers?: Record<string, string> } = {},
): Request {
  const url = path.startsWith('http') ? path : `https://gurat.pages.dev${path}`;
  const headers = new Headers(options.headers);
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.cookie) {
    headers.set('Cookie', options.cookie);
  }
  if (options.origin !== undefined) {
    headers.set('Origin', options.origin);
  } else if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Origin', 'https://gurat.pages.dev');
  }
  if (options.ip) {
    headers.set('CF-Connecting-IP', options.ip);
  }
  return new Request(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}
