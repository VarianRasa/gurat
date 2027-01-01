import { getSessionUser } from '../_lib/auth.ts';
import {
  COLLAB_TOKEN_TTL_SEC,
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
  getClientIpHash,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { CollabRoomRow, PagesContext } from '../_lib/types.ts';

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

  const ipHash = await getClientIpHash(request);
  const limit = await checkRateLimit(env.DB, `collab_join:${ipHash}`, 60, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many join requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    roomId?: unknown;
    requestedMode?: unknown;
    guestName?: unknown;
  }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
  if (!isValidCollabRoomId(roomId)) {
    return errorResponse('A valid roomId is required.', 400);
  }

  let requestedMode: 'edit' | 'view' = 'edit';
  if (body.requestedMode !== undefined) {
    if (body.requestedMode !== 'edit' && body.requestedMode !== 'view') {
      return errorResponse('requestedMode must be "edit" or "view".', 400);
    }
    requestedMode = body.requestedMode;
  }

  const current = nowSec();
  const room = await env.DB.prepare(
    `SELECT id, host_user_id, project_name, is_active, created_at, updated_at, expires_at
     FROM collab_rooms
     WHERE id = ? AND is_active = 1 AND expires_at > ?`,
  )
    .bind(roomId, current)
    .first<CollabRoomRow>();

  if (!room) {
    return errorResponse('Collaboration room not found or has expired.', 404);
  }

  const user = await getSessionUser(request, env);
  const peerId = generateUuid();

  let peer: CollabPeerInfo;
  if (user && requestedMode !== 'view') {
    peer = {
      peerId,
      userId: user.id,
      displayName: user.display_name,
      username: user.username,
      color: pickCollaboratorColor(user.id),
      role: 'editor',
      isHost: user.id === room.host_user_id,
    };
  } else if (user) {
    peer = {
      peerId,
      userId: user.id,
      displayName: user.display_name,
      username: user.username,
      color: pickCollaboratorColor(user.id),
      role: 'viewer',
      isHost: false,
    };
  } else {
    const guestName =
      sanitizeText(body.guestName, 40) || `Guest ${peerId.slice(0, 4).toUpperCase()}`;
    peer = {
      peerId,
      userId: null,
      displayName: guestName,
      username: null,
      color: pickCollaboratorColor(peerId),
      role: 'viewer',
      isHost: false,
    };
  }

  const requiresLoginToEdit = !user && requestedMode !== 'view';
  const tokenExp = Math.min(room.expires_at, current + COLLAB_TOKEN_TTL_SEC);
  const token = await signCollabToken(
    {
      ...peer,
      roomId: room.id,
      iat: current,
      exp: tokenExp,
    },
    secret,
  );

  const wsUrl = resolveCollabWsUrl(env, request);

  return jsonResponse(
    {
      roomId: room.id,
      projectName: room.project_name,
      wsUrl,
      token,
      requiresLoginToEdit,
      peer,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
