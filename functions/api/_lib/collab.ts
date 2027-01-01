import {
  base64UrlToBytes,
  bytesToBase64Url,
  getCanonicalAppOrigin,
  hmacSha256Bytes,
  nowSec,
  timingSafeEqualBytes,
  utf8ToBytes,
} from './security.ts';
import type { CollabRole, PagesEnv } from './types.ts';

export const COLLAB_ROOM_TTL_SEC = 24 * 60 * 60; // 24 hours
export const COLLAB_TOKEN_TTL_SEC = 12 * 60 * 60; // 12 hours

const ROOM_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

const COLLABORATOR_PALETTE = [
  '#FF6B6B',
  '#4ECDC4',
  '#FFD166',
  '#6C8CFF',
  '#F78C6B',
  '#A78BFA',
  '#34D399',
  '#F472B6',
  '#38BDF8',
  '#FB923C',
  '#2DD4BF',
  '#C084FC',
] as const;

const textDecoder = new TextDecoder();

export interface CollabPeerInfo {
  peerId: string;
  userId: string | null;
  displayName: string;
  username: string | null;
  color: string;
  role: CollabRole;
  isHost: boolean;
}

export interface CollabTokenPayload extends CollabPeerInfo {
  roomId: string;
  iat: number;
  exp: number;
}

export function isValidCollabRoomId(roomId: unknown): roomId is string {
  return typeof roomId === 'string' && ROOM_ID_RE.test(roomId);
}

export function generateCollabRoomId(length = 12): string {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_ID_ALPHABET[bytes[i] % ROOM_ID_ALPHABET.length];
  }
  return out;
}

export function pickCollaboratorColor(seed: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const idx = (hash >>> 0) % COLLABORATOR_PALETTE.length;
  return COLLABORATOR_PALETTE[idx];
}

export function getCollabTokenSecret(env: PagesEnv): string | null {
  const secret = env.COLLAB_TOKEN_SECRET?.trim() ?? '';
  return secret.length >= 16 ? secret : null;
}

export function resolveCollabWsUrl(env: PagesEnv, request: Request): string {
  const configured = env.COLLAB_WORKER_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:') {
        parsed.protocol = 'wss:';
      } else if (parsed.protocol === 'http:') {
        parsed.protocol = 'ws:';
      }
      if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
        throw new Error('Unsupported protocol');
      }
      const trimmedPath = parsed.pathname.replace(/\/+$/, '');
      parsed.pathname = trimmedPath.endsWith('/ws') ? trimmedPath : `${trimmedPath}/ws`;
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString();
    } catch {
      // Fall through to origin-based resolution if env URL is malformed.
    }
  }

  try {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1') {
      return 'ws://127.0.0.1:8787/ws';
    }
  } catch {
    // Ignore invalid request URL.
  }

  const origin = getCanonicalAppOrigin(request, env);
  const parsedOrigin = new URL(origin);
  parsedOrigin.protocol = parsedOrigin.protocol === 'http:' ? 'ws:' : 'wss:';
  parsedOrigin.pathname = '/ws';
  parsedOrigin.search = '';
  parsedOrigin.hash = '';
  return parsedOrigin.toString();
}

export async function signCollabToken(
  payload: CollabTokenPayload,
  secret: string,
): Promise<string> {
  if (!secret) {
    throw new Error('Collaboration token secret is required.');
  }
  const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  const sigBytes = await hmacSha256Bytes(secret, encodedPayload);
  const encodedSig = bytesToBase64Url(sigBytes);
  return `${encodedPayload}.${encodedSig}`;
}

export async function verifyCollabToken(
  token: string,
  secret: string,
  currentSec = nowSec(),
): Promise<CollabTokenPayload | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  const providedSig = base64UrlToBytes(encodedSig);
  if (!providedSig) return null;

  const expectedSig = await hmacSha256Bytes(secret, encodedPayload);
  if (!timingSafeEqualBytes(providedSig, expectedSig)) return null;

  const payloadBytes = base64UrlToBytes(encodedPayload);
  if (!payloadBytes) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const role = obj.role;
  if (role !== 'editor' && role !== 'viewer') return null;

  if (
    !isValidCollabRoomId(obj.roomId) ||
    typeof obj.peerId !== 'string' ||
    obj.peerId.length < 1 ||
    obj.peerId.length > 128 ||
    (obj.userId !== null && (typeof obj.userId !== 'string' || obj.userId.length === 0)) ||
    typeof obj.displayName !== 'string' ||
    obj.displayName.length < 1 ||
    obj.displayName.length > 80 ||
    (obj.username !== null && typeof obj.username !== 'string') ||
    typeof obj.color !== 'string' ||
    obj.color.length < 4 ||
    obj.color.length > 32 ||
    typeof obj.isHost !== 'boolean' ||
    typeof obj.iat !== 'number' ||
    !Number.isFinite(obj.iat) ||
    typeof obj.exp !== 'number' ||
    !Number.isFinite(obj.exp) ||
    obj.exp <= currentSec
  ) {
    return null;
  }

  // Enforce security invariant: unauthenticated guests can never hold editor or host privileges.
  if (role === 'editor' && obj.userId === null) {
    return null;
  }
  if (obj.isHost && (role !== 'editor' || obj.userId === null)) {
    return null;
  }

  return {
    roomId: obj.roomId,
    peerId: obj.peerId,
    userId: obj.userId,
    displayName: obj.displayName,
    username: obj.username,
    color: obj.color,
    role,
    isHost: obj.isHost,
    iat: obj.iat,
    exp: obj.exp,
  };
}
