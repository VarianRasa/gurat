import {
  getActiveMembershipRow,
  getSessionUser,
  hasActiveCreatorEntitlement,
  toPublicUser,
} from '../_lib/auth.ts';
import {
  getLikedIdSet,
  serializeArtwork,
  serializeBrush,
  type ArtworkJoinedRow,
  type BrushJoinedRow,
} from '../_lib/community.ts';
import {
  errorResponse,
  getParamString,
  isSandboxPaymentsEnabled,
  jsonResponse,
  nowSec,
} from '../_lib/security.ts';
import {
  toIsoFromUnixSec,
  type CreatorTierRow,
  type PagesContext,
  type UserRow,
} from '../_lib/types.ts';

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const username = getParamString(params.username).trim().toLowerCase();
  if (!username) return errorResponse('Username is required.', 400);

  const creator = await env.DB.prepare(
    `SELECT id, username, display_name, email, email_verified,
            password_hash, password_salt, avatar_url, bio, website_url, role,
            created_at, updated_at
     FROM users WHERE LOWER(username) = LOWER(?)`,
  )
    .bind(username)
    .first<UserRow>();

  if (!creator) return errorResponse('Creator not found.', 404);

  const viewer = await getSessionUser(request, env);
  const current = nowSec();
  const sandboxEnabled = isSandboxPaymentsEnabled(env);

  const [tierRow, followerRow, subscriberRow, followCheck, membershipRow, artworksRes, brushesRes] =
    await Promise.all([
      env.DB.prepare(
        `SELECT id, creator_id, title, description, price_idr, price_usd_cents, is_active, updated_at
         FROM creator_tiers WHERE creator_id = ?`,
      )
        .bind(creator.id)
        .first<CreatorTierRow>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM follows WHERE creator_id = ?`)
        .bind(creator.id)
        .first<{ total: number }>(),
      sandboxEnabled
        ? env.DB.prepare(
            `SELECT COUNT(*) AS total FROM memberships
             WHERE creator_id = ? AND status IN ('active', 'cancelled') AND current_period_end > ?`,
          )
            .bind(creator.id, current)
            .first<{ total: number }>()
        : env.DB.prepare(
            `SELECT COUNT(*) AS total FROM memberships
             WHERE creator_id = ? AND provider <> 'sandbox'
               AND status IN ('active', 'cancelled') AND current_period_end > ?`,
          )
            .bind(creator.id, current)
            .first<{ total: number }>(),
      viewer && viewer.id !== creator.id
        ? env.DB.prepare(
            `SELECT follower_id FROM follows WHERE follower_id = ? AND creator_id = ?`,
          )
            .bind(viewer.id, creator.id)
            .first<{ follower_id: string }>()
        : Promise.resolve(null),
      viewer && viewer.id !== creator.id
        ? getActiveMembershipRow(env.DB, env, viewer.id, creator.id, current)
        : Promise.resolve(null),
      env.DB.prepare(
        `SELECT a.id, a.author_id, u.username AS author_username,
                u.display_name AS author_display_name, u.avatar_url AS author_avatar_url,
                a.title, a.description, a.tags_json, a.access_level,
                a.preview_r2_key, a.thumbnail_r2_key, a.project_r2_key,
                a.stroke_count, a.downloads_count, a.likes_count,
                a.created_at, a.updated_at
         FROM community_artworks a
         INNER JOIN users u ON u.id = a.author_id
         WHERE a.author_id = ?
         ORDER BY a.created_at DESC
         LIMIT 50`,
      )
        .bind(creator.id)
        .all<ArtworkJoinedRow>(),
      // Never select brush_json in creator profile payload.
      env.DB.prepare(
        `SELECT b.id, b.author_id, u.username AS author_username,
                u.display_name AS author_display_name, u.avatar_url AS author_avatar_url,
                b.name, b.category, b.description, b.access_level,
                b.preview_r2_key, b.thumbnail_r2_key,
                b.downloads_count, b.likes_count,
                b.created_at, b.updated_at
         FROM community_brushes b
         INNER JOIN users u ON u.id = b.author_id
         WHERE b.author_id = ?
         ORDER BY b.created_at DESC
         LIMIT 50`,
      )
        .bind(creator.id)
        .all<BrushJoinedRow>(),
    ]);

  const hasAccess = await hasActiveCreatorEntitlement(
    env.DB,
    env,
    viewer?.id ?? null,
    creator.id,
    current,
  );

  const [likedArtworks, likedBrushes] = await Promise.all([
    getLikedIdSet(
      env.DB,
      viewer?.id ?? null,
      'artwork',
      artworksRes.results.map((a) => a.id),
    ),
    getLikedIdSet(
      env.DB,
      viewer?.id ?? null,
      'brush',
      brushesRes.results.map((b) => b.id),
    ),
  ]);

  const tier =
    tierRow && (tierRow.is_active === 1 || viewer?.id === creator.id)
      ? {
          id: tierRow.id,
          creatorId: tierRow.creator_id,
          title: tierRow.title,
          description: tierRow.description,
          priceIdr: tierRow.price_idr,
          priceUsdCents: tierRow.price_usd_cents,
          isActive: tierRow.is_active === 1,
          updatedAt: toIsoFromUnixSec(tierRow.updated_at),
        }
      : null;

  return jsonResponse({
    creator: toPublicUser(creator),
    tier,
    followersCount: followerRow?.total ?? 0,
    activeSubscribersCount: subscriberRow?.total ?? 0,
    isFollowing: Boolean(followCheck),
    hasAccess,
    membership: membershipRow
      ? {
          id: membershipRow.id,
          status: membershipRow.status,
          provider: membershipRow.provider,
          currentPeriodEnd: toIsoFromUnixSec(membershipRow.current_period_end),
        }
      : null,
    artworks: artworksRes.results.map((row) =>
      serializeArtwork(row, row.access_level === 'free' || hasAccess, likedArtworks.has(row.id)),
    ),
    brushes: brushesRes.results.map((row) =>
      serializeBrush(row, row.access_level === 'free' || hasAccess, likedBrushes.has(row.id)),
    ),
  });
}
