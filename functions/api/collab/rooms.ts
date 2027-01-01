import { getSessionUser } from '../_lib/auth.ts';
import {
  COLLAB_ROOM_TTL_SEC,
  COLLAB_TOKEN_TTL_SEC,
  generateCollabRoomId,
  getCollabTokenSecret,
  isValidCollabRoomId,
  pickCollaboratorColor,
  resolveCollabWsUrl,
  signCollabToken,
  type CollabPeerInfo,
} from '../_lib/collab.ts';
import {
  checkRateLimit,
  errorResponse,
  generateUuid,
  getCanonicalAppOrigin,
  jsonResponse,
  nowSec,
  sanitizeText,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { CollabRoomRow, PagesContext } from '../_lib/types.ts';

async function readOptionalJsonObject(
  request: Request,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> {
  const raw = await request.text();
  if (raw.trim().length === 0) {
    return { ok: true, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const secret = getCollabTokenSecret(env);
  if (!secret) {
    return errorResponse('Collaboration service is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Sign in with a Gurat account to host a collaboration session.', 401);
  }

  const limit = await checkRateLimit(env.DB, `collab_room_create:${user.id}`, 20, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many collaboration rooms created. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const parsed = await readOptionalJsonObject(request);
  if (!parsed.ok) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const projectName = sanitizeText(parsed.value.projectName, 120) || 'Untitled 3D Scene';
  const roomId = generateCollabRoomId();
  const current = nowSec();
  const expiresAt = current + COLLAB_ROOM_TTL_SEC;

  await env.DB.prepare(
    `INSERT INTO collab_rooms (id, host_user_id, project_name, is_active, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, 1, ?, ?, ?)`,
  )
    .bind(roomId, user.id, projectName, current, current, expiresAt)
    .run();

  const peer: CollabPeerInfo = {
    peerId: generateUuid(),
    userId: user.id,
    displayName: user.display_name,
    username: user.username,
    color: pickCollaboratorColor(user.id),
    role: 'editor',
    isHost: true,
  };

  const token = await signCollabToken(
    {
      ...peer,
      roomId,
      iat: current,
      exp: current + COLLAB_TOKEN_TTL_SEC,
    },
    secret,
  );

  const origin = getCanonicalAppOrigin(request, env);
  const encodedRoom = encodeURIComponent(roomId);
  const shareUrl = `${origin}/?collab=${encodedRoom}`;
  const viewerUrl = `${origin}/?collab=${encodedRoom}&mode=view`;
  const wsUrl = resolveCollabWsUrl(env, request);

  return jsonResponse(
    {
      roomId,
      projectName,
      shareUrl,
      viewerUrl,
      wsUrl,
      token,
      peer,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}

export async function onRequestDelete({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const url = new URL(request.url);
  let roomId = url.searchParams.get('roomId')?.trim() || url.searchParams.get('id')?.trim() || '';
  if (!roomId) {
    const parsed = await readOptionalJsonObject(request);
    if (!parsed.ok) {
      return errorResponse('Invalid JSON payload.', 400);
    }
    if (typeof parsed.value.roomId === 'string') {
      roomId = parsed.value.roomId.trim();
    }
  }

  if (!isValidCollabRoomId(roomId)) {
    return errorResponse('A valid roomId is required.', 400);
  }

  const existing = await env.DB.prepare(
    `SELECT id, host_user_id, project_name, is_active, created_at, updated_at, expires_at
     FROM collab_rooms
     WHERE id = ?`,
  )
    .bind(roomId)
    .first<CollabRoomRow>();

  if (!existing) {
    return errorResponse('Collaboration room not found.', 404);
  }

  if (existing.host_user_id !== user.id) {
    return errorResponse('Only the room host can end this collaboration session.', 403);
  }

  const current = nowSec();
  await env.DB.prepare(
    `UPDATE collab_rooms
     SET is_active = 0, updated_at = ?
     WHERE id = ? AND host_user_id = ?`,
  )
    .bind(current, roomId, user.id)
    .run();

  return jsonResponse({ ok: true, roomId }, 200, {
    'Cache-Control': 'private, no-store',
  });
}
