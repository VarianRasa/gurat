import type { CollabPeer } from '../engine/collab/CollabProtocol';

export interface CreateCollabRoomResponse {
  roomId: string;
  projectName: string;
  shareUrl: string;
  viewerUrl: string;
  wsUrl: string;
  token: string;
  peer: CollabPeer;
}

export interface JoinCollabRoomInput {
  roomId: string;
  requestedMode?: 'edit' | 'view';
  guestName?: string;
}

export interface JoinCollabRoomResponse {
  roomId: string;
  projectName: string;
  wsUrl: string;
  token: string;
  requiresLoginToEdit: boolean;
  peer: CollabPeer;
  shareUrl?: string;
  viewerUrl?: string;
}

export class CollabApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code = 'collab_api_error',
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CollabApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const OFFLINE_COLLAB_MESSAGE =
  'Real-time collaboration server is unavailable in local preview mode.';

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
  return 'collab_api_error';
}

async function collabFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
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
    throw new CollabApiError(
      'Unable to reach the collaboration server. Check your connection and try again.',
      0,
      'network_error',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (isHtmlContentType(contentType) || looksLikeHtmlBody(text)) {
    throw new CollabApiError(OFFLINE_COLLAB_MESSAGE, 503, 'offline_preview');
  }

  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (response.status === 404) {
        throw new CollabApiError(OFFLINE_COLLAB_MESSAGE, 503, 'offline_preview');
      }
      if (!response.ok) {
        throw new CollabApiError(
          `Collaboration request failed (${response.status}).`,
          response.status,
          inferErrorCode(response.status, null),
        );
      }
      throw new CollabApiError(OFFLINE_COLLAB_MESSAGE, 503, 'offline_preview');
    }
  } else if (response.status === 404) {
    throw new CollabApiError(OFFLINE_COLLAB_MESSAGE, 503, 'offline_preview');
  }

  if (!response.ok) {
    const obj =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const message =
      typeof obj?.error === 'string' && obj.error.trim().length > 0
        ? obj.error.trim()
        : `Collaboration request failed (${response.status}).`;
    throw new CollabApiError(
      message,
      response.status,
      inferErrorCode(response.status, obj),
      obj ?? undefined,
    );
  }

  return parsed as T;
}

export async function createCollabRoom(
  projectName: string,
): Promise<CreateCollabRoomResponse> {
  return collabFetch<CreateCollabRoomResponse>('/api/collab/rooms', {
    method: 'POST',
    body: JSON.stringify({ projectName }),
  });
}

export async function closeCollabRoom(roomId: string): Promise<void> {
  const encodedId = encodeURIComponent(roomId);
  await collabFetch<{ ok?: boolean }>(`/api/collab/rooms?roomId=${encodedId}`, {
    method: 'DELETE',
    body: JSON.stringify({ roomId }),
  });
}

export async function requestCollabJoinToken(
  input: JoinCollabRoomInput,
): Promise<JoinCollabRoomResponse> {
  return collabFetch<JoinCollabRoomResponse>('/api/collab/token', {
    method: 'POST',
    body: JSON.stringify({
      roomId: input.roomId,
      requestedMode: input.requestedMode,
      guestName: input.guestName,
    }),
  });
}
