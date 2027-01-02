import {
  BRUSH_CATEGORIES,
  type BrushCategory,
  type CustomBrushDefinition,
  type GrainTextureId,
} from '../engine/core/types';
import {
  createFallbackCurrencyContext,
  currencyForCountry,
  FALLBACK_USD_RATES,
  type CurrencyContext,
} from './currency';

export type AccessLevel = 'free' | 'subscribers';
export type UserRole = 'user' | 'admin';
export type PaymentProvider = 'sandbox' | 'stripe' | 'midtrans';
export type CurrencyCode = 'IDR' | 'USD';
export type MembershipStatus = 'active' | 'cancelled' | 'expired' | 'pending';
export type CommunityTab = 'artworks' | 'brushes' | 'creator' | 'dashboard';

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

export interface AuthUser extends PublicUser {
  email: string;
  emailVerified: boolean;
}

export interface AuthProvidersInfo {
  email: boolean;
  google: boolean;
  github: boolean;
  payments: {
    stripe: boolean;
    midtrans: boolean;
    sandbox: boolean;
  };
  viewerCountry?: string | null;
  backendReady: boolean;
  storageReady: boolean;
}

export interface CommunityAuthorSummary {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface CreatorTier {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  priceIdr: number;
  priceUsdCents: number;
  isActive: boolean;
  updatedAt: string;
}

export interface CommunityArtwork {
  id: string;
  authorId: string;
  author: CommunityAuthorSummary;
  title: string;
  description: string;
  tags: string[];
  accessLevel: AccessLevel;
  isUnlocked: boolean;
  previewUrl: string | null;
  thumbnailUrl: string | null;
  downloadUrl: string | null;
  strokeCount: number;
  downloadsCount: number;
  likesCount: number;
  likedByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommunityBrush {
  id: string;
  authorId: string;
  author: CommunityAuthorSummary;
  name: string;
  category: string;
  description: string;
  accessLevel: AccessLevel;
  isUnlocked: boolean;
  previewUrl: string | null;
  downloadUrl: string | null;
  downloadsCount: number;
  likesCount: number;
  likedByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorProfileMembership {
  id: string;
  status: MembershipStatus;
  provider: PaymentProvider;
  currentPeriodEnd: string;
}

export interface CreatorProfileResponse {
  creator: PublicUser;
  tier: CreatorTier | null;
  followersCount: number;
  activeSubscribersCount: number;
  isFollowing: boolean;
  hasAccess: boolean;
  membership: CreatorProfileMembership | null;
  artworks: CommunityArtwork[];
  brushes: CommunityBrush[];
}

export interface MembershipItem {
  id: string;
  creatorId: string;
  creator: CommunityAuthorSummary;
  tier: {
    id: string;
    title: string;
    priceIdr: number;
    priceUsdCents: number;
  };
  status: MembershipStatus;
  provider: PaymentProvider;
  isActiveAccess: boolean;
  isSandboxRevoked: boolean;
  currentPeriodEnd: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToggleLikeResponse {
  liked: boolean;
  likesCount: number;
  targetType: 'artwork' | 'brush';
  targetId: string;
}

export interface ToggleFollowResponse {
  following: boolean;
  followersCount: number;
  creatorId: string;
}

export type CheckoutResponse =
  | {
      mode: 'sandbox';
      orderId: string;
      membershipId: string;
      currentPeriodEnd: string;
      amount: number;
      currency: CurrencyCode;
      status: 'paid';
    }
  | {
      mode: 'stripe';
      orderId: string;
      sessionId: string;
      checkoutUrl: string;
      amount: number;
      currency: 'USD';
    }
  | {
      mode: 'midtrans';
      orderId: string;
      snapToken: string;
      redirectUrl: string;
      amount: number;
      currency: 'IDR';
    };

export interface ListArtworksParams {
  q?: string;
  filter?: 'all' | 'free' | 'subscribers' | 'following';
  author?: string;
  limit?: number;
  offset?: number;
}

export interface ListBrushesParams {
  q?: string;
  category?: 'all' | BrushCategory | string;
  filter?: 'all' | 'free' | 'subscribers' | 'following';
  author?: string;
  limit?: number;
  offset?: number;
}

export class CommunityApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code = 'api_error',
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CommunityApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const OFFLINE_PREVIEW_MESSAGE =
  'Community backend is offline in local preview mode. Local 3D sketching and Custom Brushes remain fully available.';

function isHtmlContentType(contentType: string): boolean {
  return /\btext\/html\b/i.test(contentType);
}

function looksLikeHtmlBody(text: string): boolean {
  return /^\s*(<!doctype html|<html[\s>])/i.test(text);
}

function inferErrorCode(status: number, payload: Record<string, unknown> | null): string {
  if (typeof payload?.code === 'string' && payload.code.trim()) {
    return payload.code.trim();
  }
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  return 'api_error';
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = /filename="([^"]+)"/i.exec(header);
  if (match && match[1]) return match[1];
  return fallback;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (init.body !== undefined && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'include',
      headers,
    });
  } catch {
    throw new CommunityApiError(
      'Unable to reach the Community server. Check your connection and try again.',
      0,
      'network_error',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (isHtmlContentType(contentType) || looksLikeHtmlBody(text)) {
    throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
  }

  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (response.status === 404) {
        throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
      }
      if (!response.ok) {
        throw new CommunityApiError(
          `Request failed (${response.status}).`,
          response.status,
          inferErrorCode(response.status, null),
        );
      }
      throw new CommunityApiError(
        OFFLINE_PREVIEW_MESSAGE,
        503,
        'offline_preview',
      );
    }
  } else if (response.status === 404) {
    throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
  }

  if (!response.ok) {
    const obj =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const message =
      typeof obj?.error === 'string' && obj.error.trim().length > 0
        ? obj.error.trim()
        : `Request failed (${response.status}).`;
    throw new CommunityApiError(message, response.status, inferErrorCode(response.status, obj), obj ?? undefined);
  }

  return parsed as T;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const str = String(value).trim();
    if (!str) continue;
    sp.set(key, str);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function isOfflinePreviewError(err: unknown): boolean {
  return err instanceof CommunityApiError && err.code === 'offline_preview';
}

export function formatAuthErrorMessage(code: string): string {
  switch (code) {
    case 'unverified_email_collision':
      return 'An unverified password account already uses this email. Sign in with your password first to keep your account secure.';
    case 'unverified_provider_email':
      return 'Your OAuth provider did not return a verified email address. Please verify your email or use email and password sign-in.';
    case 'oauth_cancelled':
      return 'Sign-in was cancelled. You can try again whenever you are ready.';
    case 'invalid_oauth_state':
      return 'Sign-in session expired. Please try continuing again.';
    case 'oauth_exchange_failed':
    case 'oauth_profile_failed':
      return 'Could not complete sign-in with the provider. Please try again.';
    case 'google_not_configured':
      return 'Google sign-in is not configured on this server yet.';
    case 'github_not_configured':
      return 'GitHub sign-in is not configured on this server yet.';
    default:
      return 'Sign-in could not be completed. Please try again.';
  }
}

export function formatIdr(amount: number): string {
  try {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(Math.max(0, Math.round(amount)));
  } catch {
    return `Rp ${Math.max(0, Math.round(amount)).toLocaleString()}`;
  }
}

export function formatUsdCents(cents: number): string {
  const dollars = Math.max(0, cents) / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: dollars % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(dollars);
  } catch {
    return `$${dollars.toFixed(2)}`;
  }
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function isValidBrushCategory(value: string): value is BrushCategory {
  return (BRUSH_CATEGORIES as readonly string[]).includes(value);
}

// Auth API
export function fetchAuthProviders(): Promise<AuthProvidersInfo> {
  return apiFetch<AuthProvidersInfo>('/api/auth/providers');
}

export async function fetchCurrencyContext(
  countryHint?: string | null,
): Promise<CurrencyContext> {
  try {
    const data = await apiFetch<Partial<CurrencyContext>>('/api/payments/currency');
    const country =
      typeof data.country === 'string' && data.country.length === 2
        ? data.country.toUpperCase()
        : countryHint ?? createFallbackCurrencyContext().country;
    const rates: Record<string, number> =
      data.rates && typeof data.rates === 'object'
        ? { ...FALLBACK_USD_RATES, ...data.rates, USD: 1 }
        : { ...FALLBACK_USD_RATES };
    const currency =
      typeof data.currency === 'string' && rates[data.currency.toUpperCase()]
        ? data.currency.toUpperCase()
        : currencyForCountry(country);
    return {
      country,
      currency,
      base: 'USD',
      rates,
      source: data.source === 'live' ? 'live' : 'fallback',
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
    };
  } catch {
    return createFallbackCurrencyContext(countryHint);
  }
}

export function fetchMe(): Promise<{ user: AuthUser | null }> {
  return apiFetch<{ user: AuthUser | null }>('/api/auth/me');
}

export function registerAccount(input: {
  email: string;
  username: string;
  displayName?: string;
  password: string;
}): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function loginAccount(input: {
  identifier: string;
  password: string;
}): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function logoutAccount(): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/auth/logout', { method: 'POST' });
}

export function updateMyProfile(input: {
  displayName?: string;
  bio?: string;
}): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

// Community Artworks API
export function listCommunityArtworks(
  params: ListArtworksParams = {},
): Promise<{ artworks: CommunityArtwork[]; limit: number; offset: number; hasMore: boolean }> {
  const qs = buildQuery({
    q: params.q,
    filter: params.filter && params.filter !== 'all' ? params.filter : undefined,
    author: params.author,
    limit: params.limit,
    offset: params.offset,
  });
  return apiFetch(`/api/community/artworks${qs}`);
}

export function fetchCommunityArtwork(id: string): Promise<{ artwork: CommunityArtwork }> {
  return apiFetch(`/api/community/artworks/${encodeURIComponent(id)}`);
}

export function publishCommunityArtwork(payload: {
  title: string;
  description?: string;
  tags?: string[];
  accessLevel: AccessLevel;
  projectJson: string;
  thumbnailDataUrl: string;
  previewDataUrl?: string | null;
}): Promise<{ artwork: CommunityArtwork }> {
  return apiFetch('/api/community/artworks', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCommunityArtwork(
  id: string,
  patch: { title?: string; description?: string; accessLevel?: AccessLevel },
): Promise<{ artwork: CommunityArtwork }> {
  return apiFetch(`/api/community/artworks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteCommunityArtwork(id: string): Promise<{ ok: true; id: string }> {
  return apiFetch(`/api/community/artworks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function downloadCommunityArtwork(
  id: string,
): Promise<{ projectJson: string; filename: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/community/artworks/${encodeURIComponent(id)}/download`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new CommunityApiError(
      'Unable to download artwork. Check your connection and try again.',
      0,
      'network_error',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (isHtmlContentType(contentType) || looksLikeHtmlBody(text)) {
    throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
  }
  if (!response.ok) {
    let payload: Record<string, unknown> | null = null;
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (response.status === 404 && !payload) {
      throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
    }
    const msg =
      typeof payload?.error === 'string'
        ? payload.error
        : `Failed to download artwork (${response.status}).`;
    throw new CommunityApiError(msg, response.status, inferErrorCode(response.status, payload), payload ?? undefined);
  }

  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    `artwork-${id.slice(0, 8)}.gurat`,
  );
  return { projectJson: text, filename };
}

// Community Brushes API
export function listCommunityBrushes(
  params: ListBrushesParams = {},
): Promise<{ brushes: CommunityBrush[]; limit: number; offset: number; hasMore: boolean }> {
  const qs = buildQuery({
    q: params.q,
    category: params.category && params.category !== 'all' ? params.category : undefined,
    filter: params.filter && params.filter !== 'all' ? params.filter : undefined,
    author: params.author,
    limit: params.limit,
    offset: params.offset,
  });
  return apiFetch(`/api/community/brushes${qs}`);
}

export function fetchCommunityBrush(id: string): Promise<{ brush: CommunityBrush }> {
  return apiFetch(`/api/community/brushes/${encodeURIComponent(id)}`);
}

export function publishCommunityBrush(payload: {
  name: string;
  category: string;
  description?: string;
  accessLevel: AccessLevel;
  brushJson: string;
  thumbnailDataUrl?: string | null;
  previewDataUrl?: string | null;
}): Promise<{ brush: CommunityBrush }> {
  return apiFetch('/api/community/brushes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCommunityBrush(
  id: string,
  patch: { name?: string; description?: string; accessLevel?: AccessLevel },
): Promise<{ brush: CommunityBrush }> {
  return apiFetch(`/api/community/brushes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteCommunityBrush(id: string): Promise<{ ok: true; id: string }> {
  return apiFetch(`/api/community/brushes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function downloadCommunityBrush(
  id: string,
): Promise<{ brushJson: string; filename: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/community/brushes/${encodeURIComponent(id)}/download`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new CommunityApiError(
      'Unable to download brush. Check your connection and try again.',
      0,
      'network_error',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (isHtmlContentType(contentType) || looksLikeHtmlBody(text)) {
    throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
  }
  if (!response.ok) {
    let payload: Record<string, unknown> | null = null;
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (response.status === 404 && !payload) {
      throw new CommunityApiError(OFFLINE_PREVIEW_MESSAGE, 503, 'offline_preview');
    }
    const msg =
      typeof payload?.error === 'string'
        ? payload.error
        : `Failed to download brush (${response.status}).`;
    throw new CommunityApiError(msg, response.status, inferErrorCode(response.status, payload), payload ?? undefined);
  }

  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    `brush-${id.slice(0, 8)}.guratbrush`,
  );
  return { brushJson: text, filename };
}

// Engagement API
export function toggleCommunityLike(
  targetType: 'artwork' | 'brush',
  targetId: string,
): Promise<ToggleLikeResponse> {
  return apiFetch('/api/community/likes', {
    method: 'POST',
    body: JSON.stringify({ targetType, targetId }),
  });
}

export function toggleCreatorFollow(creatorId: string): Promise<ToggleFollowResponse> {
  return apiFetch('/api/community/follows', {
    method: 'POST',
    body: JSON.stringify({ creatorId }),
  });
}

// Creator & Membership API
export function fetchCreatorProfile(username: string): Promise<CreatorProfileResponse> {
  return apiFetch(`/api/creators/${encodeURIComponent(username)}`);
}

export function upsertMyCreatorTier(payload: {
  title: string;
  description?: string;
  priceIdr: number;
  priceUsdCents: number;
  isActive: boolean;
}): Promise<{ tier: CreatorTier }> {
  return apiFetch('/api/creators/tier', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function createPassCheckout(payload: {
  creatorId: string;
  provider: PaymentProvider;
  currency?: CurrencyCode;
}): Promise<CheckoutResponse> {
  return apiFetch('/api/payments/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listMyMemberships(): Promise<{ memberships: MembershipItem[] }> {
  return apiFetch('/api/payments/memberships');
}

export function cancelMembership(creatorId: string): Promise<{
  ok: true;
  id: string;
  creatorId: string;
  status: 'cancelled';
  currentPeriodEnd: string;
}> {
  return apiFetch('/api/payments/memberships', {
    method: 'POST',
    body: JSON.stringify({ creatorId }),
  });
}

export type ContentReportReason =
  | 'spam'
  | 'copyright'
  | 'inappropriate'
  | 'broken'
  | 'other';

export type Ai3DProvider = 'meshy' | 'tripo';

export interface ManageMembershipRequest {
  action: 'cancel' | 'portal';
  membershipId: string;
}

export interface ManageMembershipResponse {
  ok: boolean;
  action: 'cancel' | 'portal';
  provider: PaymentProvider;
  membershipId?: string;
  creatorId?: string;
  status?: MembershipStatus;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: string | null;
  currentPeriodEnd?: string;
  portalUrl?: string;
  error?: string;
}

export interface UpdateCreatorProfileInput {
  displayName?: string;
  bio?: string;
  websiteUrl?: string | null;
}

export interface ReportCommunityContentInput {
  targetType: 'artwork' | 'brush';
  targetId: string;
  reason: ContentReportReason;
  details?: string;
}

export interface ReportCommunityContentResponse {
  ok: true;
  alreadyReported: boolean;
  reportId?: string;
  status?: string;
  report?: {
    id: string;
    targetType: 'artwork' | 'brush';
    targetId: string;
    reason: ContentReportReason;
    details: string | null;
    status: string;
    createdAt: string;
  };
}

export interface Ai3DProxyStatus {
  configured: boolean;
  providers: Array<{ id: Ai3DProvider; configured: boolean }>;
  maxImageBytes: number;
}

export interface Ai3DProxyJobResponse {
  ok: true;
  provider: Ai3DProvider;
  taskId: string;
  glbUrl?: string;
  status: string;
}

export function manageMembership(
  payload: ManageMembershipRequest,
): Promise<ManageMembershipResponse> {
  return apiFetch<ManageMembershipResponse>('/api/payments/manage', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCreatorProfile(
  input: UpdateCreatorProfileInput,
): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>('/api/creators/profile', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function reportCommunityContent(
  payload: ReportCommunityContentInput,
): Promise<ReportCommunityContentResponse> {
  return apiFetch<ReportCommunityContentResponse>('/api/community/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchAi3DProxyStatus(): Promise<Ai3DProxyStatus> {
  return apiFetch<Ai3DProxyStatus>('/api/ai/image-to-3d');
}

export function submitAi3DProxyJob(payload: {
  provider: Ai3DProvider;
  imageDataUrl: string;
}): Promise<Ai3DProxyJobResponse> {
  return apiFetch<Ai3DProxyJobResponse>('/api/ai/image-to-3d', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Media Helpers
function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode preview image for blurring.'));
    img.src = src;
  });
}

/**
 * Generates a genuine low-res (96px wide) heavily blurred PNG teaser on the client
 * so locked subscriber-only items never expose a crisp thumbnail in public previews.
 */
export async function createBlurredPreviewDataUrl(sourceDataUrl: string): Promise<string> {
  if (typeof document === 'undefined') {
    throw new Error('Could not generate blurred preview outside a browser context.');
  }
  const img = await loadImageElement(sourceDataUrl);
  const srcW = Math.max(1, img.naturalWidth || img.width || 96);
  const srcH = Math.max(1, img.naturalHeight || img.height || 72);
  const targetW = 96;
  const targetH = Math.max(24, Math.min(128, Math.round((srcH / srcW) * targetW)));

  // Step 1: Tiny downscale pass discards fine detail even if ctx.filter is unsupported.
  const tinyCanvas = document.createElement('canvas');
  tinyCanvas.width = 24;
  tinyCanvas.height = Math.max(12, Math.round((targetH / targetW) * 24));
  const tinyCtx = tinyCanvas.getContext('2d');
  if (!tinyCtx) {
    throw new Error('Canvas 2D context is unavailable to generate a blurred teaser.');
  }
  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.drawImage(img, 0, 0, tinyCanvas.width, tinyCanvas.height);

  // Step 2: Upscale to 96px wide with blur filter applied.
  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Canvas 2D context is unavailable to generate a blurred teaser.');
  }
  outCtx.imageSmoothingEnabled = true;
  try {
    outCtx.filter = 'blur(6px)';
  } catch {
    // Fallback relies on the 24px multi-pass downscale/upscale blur below.
  }
  outCtx.drawImage(tinyCanvas, -6, -6, targetW + 12, targetH + 12);
  return outCanvas.toDataURL('image/png');
}

function getPreviewGrainDash(grain: GrainTextureId): number[] | undefined {
  switch (grain) {
    case 'charcoal':
    case 'chalk':
      return [2.5, 2.5];
    case 'pastel':
    case 'sponge':
      return [5, 2.5];
    case 'pencil':
      return [1.6, 1.2];
    case 'hatch':
      return [3.5, 2.5];
    case 'bristle':
    case 'fur':
      return [11, 3];
    default:
      return undefined;
  }
}

export function renderBrushPreviewDataUrl(
  brush: CustomBrushDefinition,
  isDark = false,
): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 300;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;

  ctx.fillStyle = isDark ? '#181b22' : '#f4f5f7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const ink = isDark ? '#f4f5f7' : '#14161a';
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const count = 46;
  const padX = 42;
  const spanX = canvas.width - padX * 2;
  const midY = canvas.height * 0.52;
  const ampY = 66;
  const baseR = Math.max(4, Math.min(26, brush.defaultSize * 200));

  const dash = getPreviewGrainDash(brush.grainTextureId);
  const points: Array<{ x: number; y: number; t: number; pressure: number }> = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    points.push({
      x: padX + spanX * t,
      y: midY - Math.sin(t * Math.PI * 2) * ampY,
      t,
      pressure: 0.25 + 0.75 * Math.sin(t * Math.PI),
    });
  }

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    let taper = 1;
    if (brush.taperStart > 0.001 && pt.t < brush.taperStart) {
      taper = Math.min(taper, Math.sin((pt.t / brush.taperStart) * (Math.PI / 2)));
    }
    if (brush.taperEnd > 0.001 && pt.t > 1 - brush.taperEnd) {
      taper = Math.min(taper, Math.sin(((1 - pt.t) / brush.taperEnd) * (Math.PI / 2)));
    }
    const pSize = brush.pressureSizeInfluence ?? 0.65;
    const pOpacity = brush.pressureOpacityInfluence ?? 0;
    const r = Math.max(1.5, baseR * Math.max(0.12, taper) * (1 - pSize + pSize * pt.pressure));
    ctx.globalAlpha = Math.max(
      0.12,
      Math.min(1, brush.defaultOpacity * (1 - pOpacity + pOpacity * pt.pressure)),
    );

    if (brush.builder === 'scatter') {
      const jitter = (brush.jitterOffset ?? 0.35) * 14;
      const ox = Math.sin(i * 12.9898) * jitter;
      const oy = Math.cos(i * 78.233) * jitter;
      ctx.beginPath();
      ctx.arc(pt.x + ox, pt.y + oy, r * 0.78, 0, Math.PI * 2);
      ctx.fill();
    } else if (i > 0) {
      const prev = points[i - 1];
      ctx.save();
      if (dash && brush.builder === 'textured-ribbon') {
        ctx.setLineDash(dash);
      }
      ctx.lineWidth = r * (brush.builder === 'tube' ? 1.85 : 1.5);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      if (brush.builder === 'tube') {
        ctx.globalAlpha = Math.min(0.32, ctx.globalAlpha * 0.4);
        ctx.strokeStyle = isDark ? '#93c5fd' : '#ffffff';
        ctx.lineWidth = Math.max(1.2, r * 0.45);
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y - r * 0.32);
        ctx.lineTo(pt.x, pt.y - r * 0.32);
        ctx.stroke();
        ctx.strokeStyle = ink;
      }
      ctx.restore();
    }
  }

  ctx.globalAlpha = 1;
  return canvas.toDataURL('image/png');
}
