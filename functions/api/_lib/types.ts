// Zero-dependency Cloudflare Pages Functions types so `tsc --noEmit` strictly checks `functions/`.

export interface D1Meta {
  changes?: number;
  last_row_id?: number;
  duration?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: D1Meta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export interface R2HttpMetadata {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
}

export interface R2PutOptions {
  httpMetadata?: R2HttpMetadata;
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  httpMetadata?: R2HttpMetadata;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream | Blob | null,
    options?: R2PutOptions,
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
}

export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface PagesEnv {
  DB?: D1Database;
  ASSETS_BUCKET?: R2Bucket;
  AI?: WorkersAiBinding;
  APP_ORIGIN?: string;
  OAUTH_STATE_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_CLIENT_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
  ENABLE_SANDBOX_PAYMENTS?: string;
  MESHY_API_KEY?: string;
  TRIPO_API_KEY?: string;
  AI_3D_PROXY_ENDPOINT?: string;
  COLLAB_TOKEN_SECRET?: string;
  COLLAB_WORKER_URL?: string;
  MCP_BRIDGE_SECRET?: string;
  GURAT_FREE_AI_MODEL?: string;
  GURAT_FREE_DAILY_GLOBAL_LIMIT?: string;
  GURAT_FREE_USER_DAILY_LIMIT?: string;
  GURAT_FREE_GUEST_DAILY_LIMIT?: string;
  GURAT_FREE_AI_FALLBACK_URL?: string;
  GURAT_FREE_AI_FALLBACK_KEY?: string;
  GURAT_FREE_AI_FALLBACK_MODEL?: string;
  MAX_HEADLESS_MCP_PROJECT_BYTES?: string;
}

export type PagesParams = Record<string, string | string[]>;

export interface PagesContext<P extends PagesParams = PagesParams> {
  request: Request;
  env: PagesEnv;
  params: P;
  waitUntil?(promise: Promise<unknown>): void;
  next?(): Promise<Response>;
}

export type AccessLevel = 'free' | 'subscribers';
export type UserRole = 'user' | 'admin';
export type OAuthProvider = 'google' | 'github';
export type PaymentProvider = 'sandbox' | 'stripe' | 'midtrans';
export type CurrencyCode = 'IDR' | 'USD';
export type MembershipStatus = 'active' | 'cancelled' | 'expired' | 'pending';
export type TransactionStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type ContentReportTargetType = 'artwork' | 'brush';
export type ContentReportReason = 'spam' | 'copyright' | 'inappropriate' | 'broken' | 'other';
export type ContentReportStatus = 'open' | 'reviewed' | 'resolved' | 'dismissed';
export type Ai3DProvider = 'meshy' | 'tripo';
export type CollabRole = 'editor' | 'viewer';

export interface CollabRoomRow {
  id: string;
  host_user_id: string;
  project_name: string;
  is_active: number;
  created_at: number;
  updated_at: number;
  expires_at: number;
}

export interface UserProjectRow {
  id: string;
  user_id: string;
  name: string;
  schema_version: number;
  stroke_count: number;
  byte_size: number;
  project_r2_key: string;
  thumbnail_r2_key: string | null;
  client_updated_at: number;
  created_at: number;
  updated_at: number;
}

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  email: string;
  email_verified: number;
  password_hash: string | null;
  password_salt: string | null;
  avatar_url: string | null;
  bio: string;
  website_url?: string | null;
  role: UserRole;
  created_at: number;
  updated_at: number;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  websiteUrl?: string | null;
  role: UserRole;
  createdAt: string;
}

export interface SelfUser extends PublicUser {
  email: string;
  emailVerified: boolean;
}

export interface CreatorTierRow {
  id: string;
  creator_id: string;
  title: string;
  description: string;
  price_idr: number;
  price_usd_cents: number;
  is_active: number;
  updated_at: number;
}

export interface PublicCreatorTier {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  priceIdr: number;
  priceUsdCents: number;
  isActive: boolean;
  updatedAt: string;
}

export interface MembershipRow {
  id: string;
  subscriber_id: string;
  creator_id: string;
  tier_id: string;
  status: MembershipStatus;
  provider: PaymentProvider;
  provider_subscription_id: string | null;
  current_period_end: number;
  cancel_at_period_end?: number;
  canceled_at?: string | null;
  created_at: number;
  updated_at: number;
}

export interface ContentReportRow {
  id: string;
  reporter_id: string;
  target_type: ContentReportTargetType;
  target_id: string;
  reason: ContentReportReason;
  details: string | null;
  status: ContentReportStatus;
  created_at: string;
}

export interface PaymentTransactionRow {
  id: string;
  user_id: string;
  creator_id: string;
  tier_id: string;
  provider: PaymentProvider;
  provider_order_id: string;
  provider_payment_intent_id?: string | null;
  amount: number;
  platform_fee_amount: number;
  creator_net_amount: number;
  currency: CurrencyCode;
  status: TransactionStatus;
  created_at: number;
  updated_at: number;
}

export interface CommunityArtworkRow {
  id: string;
  author_id: string;
  title: string;
  description: string;
  tags_json: string;
  access_level: AccessLevel;
  preview_r2_key: string | null;
  thumbnail_r2_key: string;
  project_r2_key: string;
  stroke_count: number;
  downloads_count: number;
  likes_count: number;
  created_at: number;
  updated_at: number;
}

export interface CommunityBrushRow {
  id: string;
  author_id: string;
  name: string;
  category: string;
  description: string;
  access_level: AccessLevel;
  preview_r2_key: string | null;
  thumbnail_r2_key: string | null;
  brush_json: string;
  downloads_count: number;
  likes_count: number;
  created_at: number;
  updated_at: number;
}

export function toIsoFromUnixSec(sec: number): string {
  return new Date(sec * 1000).toISOString();
}
