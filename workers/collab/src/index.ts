// Cloudflare Durable Objects real-time collaboration worker for Gurat.
// Zero external imports so this module deploys directly on Workers and runs in Vitest.

export type CollabRole = 'editor' | 'viewer';

export const STUDIO_PROTOCOL_VERSION = 2;
export const MIN_STUDIO_PROTOCOL_VERSION = 2;
export const STUDIO_DOCUMENT_VERSION = 5;
export const MAX_ROOM_ASSET_BYTES = 6 * 1024 * 1024; // 6 MiB

export type StudioOperationKind =
  | 'stroke:upsert'
  | 'stroke:delete'
  | 'fill:upsert'
  | 'fill:delete'
  | 'vector:path'
  | 'pixel:tile'
  | 'comic:page'
  | 'variation:patch'
  | 'scene:patch'
  | 'asset:ref'
  | 'preview';

export interface StudioAssetRef {
  assetId: string;
  roomId: string;
  mimeType: string;
  byteLength: number;
  sha256?: string;
}

export interface StudioOperation {
  opId: string;
  roomId: string;
  peerId: string;
  role: CollabRole;
  protocolVersion: number;
  documentVersion: number;
  kind: StudioOperationKind;
  targetId: string;
  baseRevision: number;
  payload: unknown;
  preview?: boolean;
  assetRefs?: StudioAssetRef[];
  createdAt?: number;
}

export interface ConflictCopy {
  copyId: string;
  opId: string;
  targetId: string;
  kind: StudioOperationKind;
  localPayload: unknown;
  serverRevision: number;
  serverPayload?: unknown;
  createdAt: number;
}

export interface ApplyResult {
  ok: boolean;
  status: 'applied' | 'preview' | 'denied' | 'upgrade_required' | 'conflict' | 'invalid';
  code?:
    | 'READ_ONLY'
    | 'UPGRADE_REQUIRED'
    | 'REVISION_CONFLICT'
    | 'INVALID_OP'
    | 'ASSET_ACCESS_DENIED'
    | 'ASSET_NOT_FOUND';
  message?: string;
  opId: string;
  targetId: string;
  revision: number;
  seq: number;
  deduplicated?: boolean;
  serverPayload?: unknown;
  conflictCopy?: ConflictCopy;
}

export interface RoomAssetPutInput {
  assetId: string;
  mimeType: string;
  dataBase64: string;
  sha256?: string;
}

export interface RoomAssetResult {
  ok: boolean;
  code?: 'READ_ONLY' | 'INVALID_ASSET' | 'ASSET_ACCESS_DENIED' | 'ASSET_NOT_FOUND' | 'PAYLOAD_TOO_LARGE';
  message?: string;
  assetRef?: StudioAssetRef;
  dataBase64?: string;
}

const VALID_STUDIO_OP_KINDS = new Set<StudioOperationKind>([
  'stroke:upsert',
  'stroke:delete',
  'fill:upsert',
  'fill:delete',
  'vector:path',
  'pixel:tile',
  'comic:page',
  'variation:patch',
  'scene:patch',
  'asset:ref',
  'preview',
]);

const ASSET_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

interface StoredRoomAsset {
  assetRef: StudioAssetRef;
  dataBase64: string;
}

export interface CollabPeerAttachment {
  peerId: string;
  userId: string | null;
  displayName: string;
  username: string | null;
  color: string;
  role: CollabRole;
  isHost: boolean;
  voiceJoined?: boolean;
  voiceMuted?: boolean;
  protocolVersion?: number;
  documentVersion?: number;
}

export type CollabVoiceSignalType = 'offer' | 'answer' | 'ice';

export interface CollabVoiceIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface CollabTokenPayload extends CollabPeerAttachment {
  roomId: string;
  iat: number;
  exp: number;
}

export interface CollabCameraState {
  target: [number, number, number];
  azimuth: number;
  polar: number;
  distance: number;
  fov: number;
}

export interface CollabCursorPayload {
  position: [number, number, number];
  color: string;
  tool: string;
  isDrawing: boolean;
  camera?: CollabCameraState;
  cameraProjection?: 'perspective' | 'orthographic';
}

export interface CollabChatMessage {
  id: string;
  peerId: string;
  displayName: string;
  color: string;
  role: CollabRole;
  text: string;
  createdAt: number;
}

export interface SqlStorageCursorLike<T = Record<string, unknown>> {
  toArray(): T[];
}

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlStorageCursorLike<T>;
}

export interface DurableObjectStorageLike {
  sql: SqlStorageLike;
}

export interface HibernationWebSocket {
  send(message: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  acceptWebSocket(ws: HibernationWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): HibernationWebSocket[];
}

export interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface CollabWorkerEnv {
  COLLAB_ROOMS: DurableObjectNamespaceLike;
  COLLAB_TOKEN_SECRET?: string;
}

interface RoomStateRow {
  seq: number;
  snapshot_json: string | null;
}

interface RoomChatRow {
  id: string;
  peer_id: string;
  display_name: string;
  color: string;
  role: CollabRole;
  text: string;
  created_at: number;
}

const MAX_WS_MESSAGE_BYTES = 8 * 1024 * 1024; // 8 MiB
const MAX_VOICE_SIGNAL_BYTES = 64 * 1024; // 64 KiB
const MAX_CHAT_HISTORY = 80;
const MAX_CHAT_TEXT_LEN = 400;
const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Upgrade',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function utf8ToBytes(input: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(input);
  const buf = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buf);
  out.set(encoded);
  return out;
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(input)) return null;
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const buf = new ArrayBuffer(binary.length);
    const out = new Uint8Array(buf);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  return timingSafeEqualBytes(utf8ToBytes(a), utf8ToBytes(b));
}

async function hmacSha256Bytes(
  secret: string,
  message: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8ToBytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, utf8ToBytes(message));
  return new Uint8Array(sig);
}

export async function verifyCollabWorkerToken(
  token: string,
  secret: string,
  expectedRoomId: string,
  currentSec = Math.floor(Date.now() / 1000),
): Promise<CollabTokenPayload | null> {
  if (!token || !secret || !ROOM_ID_RE.test(expectedRoomId)) return null;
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
    typeof obj.roomId !== 'string' ||
    !ROOM_ID_RE.test(obj.roomId) ||
    !timingSafeEqualStrings(obj.roomId, expectedRoomId) ||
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function toFiniteVec3Tuple(value: unknown): [number, number, number] | null {
  if (Array.isArray(value)) {
    if (value.length === 3 && value.every((v) => isFiniteNumber(v))) {
      return [value[0], value[1], value[2]];
    }
    return null;
  }
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;
    if (isFiniteNumber(obj.x) && isFiniteNumber(obj.y) && isFiniteNumber(obj.z)) {
      return [obj.x, obj.y, obj.z];
    }
  }
  return null;
}

function sanitizeCursorPayload(
  msg: Record<string, unknown>,
  fallbackColor = '#38bdf8',
): CollabCursorPayload | null {
  const source: Record<string, unknown> =
    typeof msg.cursor === 'object' && msg.cursor !== null && !Array.isArray(msg.cursor)
      ? (msg.cursor as Record<string, unknown>)
      : msg;

  let position =
    toFiniteVec3Tuple(source.position) ?? toFiniteVec3Tuple(source.point);
  if (!position && isFiniteNumber(source.x) && isFiniteNumber(source.y) && isFiniteNumber(source.z)) {
    position = [source.x, source.y, source.z];
  }
  if (!position) return null;

  const color =
    typeof source.color === 'string' && source.color.length >= 1 && source.color.length <= 32
      ? source.color
      : fallbackColor;

  const tool =
    typeof source.tool === 'string' && source.tool.length >= 1 && source.tool.length <= 32
      ? source.tool
      : 'draw';

  const isDrawing =
    typeof source.isDrawing === 'boolean'
      ? source.isDrawing
      : typeof source.drawing === 'boolean'
        ? source.drawing
        : false;

  const out: CollabCursorPayload = {
    position,
    color,
    tool,
    isDrawing,
  };

  if (typeof source.camera === 'object' && source.camera !== null && !Array.isArray(source.camera)) {
    const cam = source.camera as Record<string, unknown>;
    const target = toFiniteVec3Tuple(cam.target);
    if (
      target &&
      isFiniteNumber(cam.azimuth) &&
      isFiniteNumber(cam.polar) &&
      isFiniteNumber(cam.distance) &&
      isFiniteNumber(cam.fov)
    ) {
      out.camera = {
        target,
        azimuth: cam.azimuth,
        polar: cam.polar,
        distance: cam.distance,
        fov: cam.fov,
      };
    }
  }

  if (
    source.cameraProjection === 'perspective' ||
    source.cameraProjection === 'orthographic'
  ) {
    out.cameraProjection = source.cameraProjection;
  }

  return out;
}

function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
  if (cleaned.length < 1 || cleaned.length > MAX_CHAT_TEXT_LEN) return null;
  return cleaned;
}

function isVoiceSignalType(value: unknown): value is CollabVoiceSignalType {
  return value === 'offer' || value === 'answer' || value === 'ice';
}

function sanitizeVoiceCandidate(value: unknown): CollabVoiceIceCandidate | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.candidate !== 'string') return null;
  const out: CollabVoiceIceCandidate = {
    candidate: obj.candidate,
  };
  if (obj.sdpMid !== undefined) {
    if (obj.sdpMid !== null && typeof obj.sdpMid !== 'string') return null;
    out.sdpMid = obj.sdpMid;
  }
  if (obj.sdpMLineIndex !== undefined) {
    if (obj.sdpMLineIndex !== null && !isFiniteNumber(obj.sdpMLineIndex)) return null;
    out.sdpMLineIndex = obj.sdpMLineIndex;
  }
  return out;
}

function normalizePeerVoiceFields(peer: CollabPeerAttachment): CollabPeerAttachment {
  return {
    peerId: peer.peerId,
    userId: peer.userId,
    displayName: peer.displayName,
    username: peer.username,
    color: peer.color,
    role: peer.role,
    isHost: peer.isHost,
    voiceJoined: Boolean(peer.voiceJoined),
    voiceMuted: peer.voiceMuted ?? true,
    ...(peer.protocolVersion !== undefined ? { protocolVersion: peer.protocolVersion } : {}),
    ...(peer.documentVersion !== undefined ? { documentVersion: peer.documentVersion } : {}),
  };
}

function isPeerAttachment(value: unknown): value is CollabPeerAttachment {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.peerId === 'string' &&
    obj.peerId.length > 0 &&
    (obj.userId === null || typeof obj.userId === 'string') &&
    typeof obj.displayName === 'string' &&
    (obj.username === null || typeof obj.username === 'string') &&
    typeof obj.color === 'string' &&
    (obj.role === 'editor' || obj.role === 'viewer') &&
    typeof obj.isHost === 'boolean' &&
    (obj.voiceJoined === undefined || typeof obj.voiceJoined === 'boolean') &&
    (obj.voiceMuted === undefined || typeof obj.voiceMuted === 'boolean')
  );
}

function buildWebSocketUpgradeResponse(client: HibernationWebSocket): Response {
  try {
    return new Response(null, {
      status: 101,
      webSocket: client,
    } as ResponseInit);
  } catch {
    // Fallback for Node/Vitest where standard Fetch Response rejects status 101.
    return {
      status: 101,
      ok: false,
      headers: new Headers(),
      webSocket: client,
    } as unknown as Response;
  }
}

export class GuratCollabRoom {
  private schemaInitialized = false;
  private studioSchemaInitialized = false;
  private seq: number | null = null;
  private roomId: string;
  private roomDocumentVersion = STUDIO_DOCUMENT_VERSION;
  private readonly departedSockets = new WeakSet<HibernationWebSocket>();
  private readonly targetRevisions = new Map<string, number>();
  private readonly targetPayloads = new Map<string, unknown>();
  private readonly appliedOps = new Map<string, ApplyResult>();
  private readonly roomAssets = new Map<string, StoredRoomAsset>();

  constructor(
    private readonly state: DurableObjectStateLike,
    private readonly env: CollabWorkerEnv,
    roomId = '',
  ) {
    this.roomId = roomId;
  }

  private ensureStudioSchema(): void {
    if (this.studioSchemaInitialized) return;
    this.studioSchemaInitialized = true;
    try {
      this.state.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS room_studio_ops (
          op_id TEXT PRIMARY KEY,
          target_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          seq INTEGER NOT NULL,
          result_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`,
      );
      this.state.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS room_private_assets (
          asset_id TEXT PRIMARY KEY,
          room_id TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          byte_length INTEGER NOT NULL,
          sha256 TEXT,
          data_base64 TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`,
      );
    } catch {
      // Minimal test SQL stubs may only support base room tables; in-memory maps remain active.
    }
  }

  private tryPersistStudioOp(op: StudioOperation, result: ApplyResult): void {
    this.ensureStudioSchema();
    try {
      this.state.storage.sql.exec(
        `INSERT INTO room_studio_ops (op_id, target_id, revision, seq, result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(op_id) DO NOTHING`,
        op.opId,
        op.targetId,
        result.revision,
        result.seq,
        JSON.stringify(result),
        Date.now(),
      );
    } catch {
      // Safe fallback for minimal SQL mocks.
    }
  }

  private tryReadPersistedStudioOp(opId: string): ApplyResult | null {
    this.ensureStudioSchema();
    try {
      const rows = this.state.storage.sql
        .exec<{ result_json: string }>(
          `SELECT result_json FROM room_studio_ops WHERE op_id = ?`,
          opId,
        )
        .toArray();
      if (rows[0]?.result_json) {
        return JSON.parse(rows[0].result_json) as ApplyResult;
      }
    } catch {
      // Safe fallback for minimal SQL mocks.
    }
    return null;
  }

  putRoomAsset(
    requestRoomId: string,
    role: CollabRole,
    input: RoomAssetPutInput,
  ): RoomAssetResult {
    if (role !== 'editor') {
      return {
        ok: false,
        code: 'READ_ONLY',
        message: 'Viewer role cannot upload room assets.',
      };
    }
    const effectiveRoomId = this.roomId || requestRoomId;
    if (!effectiveRoomId || requestRoomId !== effectiveRoomId) {
      return {
        ok: false,
        code: 'ASSET_ACCESS_DENIED',
        message: 'Asset upload does not match active room scope.',
      };
    }
    if (!this.roomId) {
      this.roomId = effectiveRoomId;
    }
    if (
      !input ||
      typeof input.assetId !== 'string' ||
      !ASSET_ID_RE.test(input.assetId) ||
      typeof input.mimeType !== 'string' ||
      input.mimeType.length < 3 ||
      input.mimeType.length > 128 ||
      typeof input.dataBase64 !== 'string' ||
      input.dataBase64.length === 0
    ) {
      return {
        ok: false,
        code: 'INVALID_ASSET',
        message: 'Invalid room asset payload.',
      };
    }
    const byteLength = Math.floor((input.dataBase64.replace(/=+$/, '').length * 3) / 4);
    if (byteLength > MAX_ROOM_ASSET_BYTES) {
      return {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Room asset exceeds maximum size limit.',
      };
    }

    const assetRef: StudioAssetRef = {
      assetId: input.assetId,
      roomId: effectiveRoomId,
      mimeType: input.mimeType,
      byteLength,
      ...(input.sha256 ? { sha256: input.sha256 } : {}),
    };
    this.roomAssets.set(input.assetId, {
      assetRef,
      dataBase64: input.dataBase64,
    });
    this.ensureStudioSchema();
    try {
      this.state.storage.sql.exec(
        `INSERT INTO room_private_assets (asset_id, room_id, mime_type, byte_length, sha256, data_base64, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(asset_id) DO UPDATE SET
           mime_type = excluded.mime_type,
           byte_length = excluded.byte_length,
           sha256 = excluded.sha256,
           data_base64 = excluded.data_base64`,
        assetRef.assetId,
        assetRef.roomId,
        assetRef.mimeType,
        assetRef.byteLength,
        assetRef.sha256 ?? null,
        input.dataBase64,
        Date.now(),
      );
    } catch {
      // Safe fallback for minimal SQL mocks.
    }
    return { ok: true, assetRef };
  }

  getRoomAsset(requestRoomId: string, assetId: string): RoomAssetResult {
    if (!this.roomId || requestRoomId !== this.roomId) {
      return {
        ok: false,
        code: 'ASSET_ACCESS_DENIED',
        message: 'Room asset access denied outside its owning room.',
      };
    }
    const stored = this.roomAssets.get(assetId);
    if (!stored) {
      return {
        ok: false,
        code: 'ASSET_NOT_FOUND',
        message: `Room asset ${assetId} not found.`,
      };
    }
    return {
      ok: true,
      assetRef: { ...stored.assetRef },
      dataBase64: stored.dataBase64,
    };
  }

  applyStudioOperation(op: StudioOperation): ApplyResult {
    const currentSeq = this.seq ?? 0;
    if (
      !op ||
      typeof op !== 'object' ||
      typeof op.opId !== 'string' ||
      op.opId.trim().length === 0 ||
      op.opId.length > 128 ||
      typeof op.targetId !== 'string' ||
      op.targetId.trim().length === 0 ||
      op.targetId.length > 256 ||
      !VALID_STUDIO_OP_KINDS.has(op.kind) ||
      !Number.isSafeInteger(op.baseRevision) ||
      op.baseRevision < 0
    ) {
      return {
        ok: false,
        status: 'invalid',
        code: 'INVALID_OP',
        message: 'Malformed studio operation.',
        opId: typeof op?.opId === 'string' ? op.opId : '',
        targetId: typeof op?.targetId === 'string' ? op.targetId : '',
        revision: 0,
        seq: currentSeq,
      };
    }

    const currentRev = this.targetRevisions.get(op.targetId) ?? 0;

    if (op.role !== 'editor') {
      return {
        ok: false,
        status: 'denied',
        code: 'READ_ONLY',
        message: 'Sign in with an editor account to modify this document.',
        opId: op.opId,
        targetId: op.targetId,
        revision: currentRev,
        seq: currentSeq,
      };
    }

    if (
      !Number.isSafeInteger(op.protocolVersion) ||
      op.protocolVersion < MIN_STUDIO_PROTOCOL_VERSION ||
      !Number.isSafeInteger(op.documentVersion) ||
      op.documentVersion < this.roomDocumentVersion
    ) {
      return {
        ok: false,
        status: 'upgrade_required',
        code: 'UPGRADE_REQUIRED',
        message: 'Update Gurat to the latest version before editing this document.',
        opId: op.opId,
        targetId: op.targetId,
        revision: currentRev,
        seq: currentSeq,
      };
    }

    const effectiveRoomId = this.roomId || op.roomId;
    if (this.roomId && op.roomId && op.roomId !== this.roomId) {
      return {
        ok: false,
        status: 'denied',
        code: 'ASSET_ACCESS_DENIED',
        message: 'Operation room scope mismatch.',
        opId: op.opId,
        targetId: op.targetId,
        revision: currentRev,
        seq: currentSeq,
      };
    }
    if (!this.roomId && op.roomId) {
      this.roomId = op.roomId;
    }

    // Ephemeral preview relay: zero revision bump, zero SQLite writes.
    if (op.preview === true || op.kind === 'preview') {
      return {
        ok: true,
        status: 'preview',
        opId: op.opId,
        targetId: op.targetId,
        revision: currentRev,
        seq: currentSeq,
        deduplicated: false,
      };
    }

    // Validate room-scoped private asset references before committing.
    if (Array.isArray(op.assetRefs) && op.assetRefs.length > 0) {
      for (const ref of op.assetRefs) {
        if (!ref || typeof ref.assetId !== 'string' || ref.roomId !== effectiveRoomId) {
          return {
            ok: false,
            status: 'denied',
            code: 'ASSET_ACCESS_DENIED',
            message: 'Referenced asset does not belong to this private room.',
            opId: op.opId,
            targetId: op.targetId,
            revision: currentRev,
            seq: currentSeq,
          };
        }
        if (!this.roomAssets.has(ref.assetId)) {
          return {
            ok: false,
            status: 'invalid',
            code: 'ASSET_NOT_FOUND',
            message: `Referenced room asset ${ref.assetId} was not uploaded.`,
            opId: op.opId,
            targetId: op.targetId,
            revision: currentRev,
            seq: currentSeq,
          };
        }
      }
    }

    // Deduplicate retried operations (e.g. after reconnect) by opId.
    const existing = this.appliedOps.get(op.opId) ?? this.tryReadPersistedStudioOp(op.opId);
    if (existing) {
      this.appliedOps.set(op.opId, existing);
      return {
        ...existing,
        deduplicated: true,
      };
    }

    // Optimistic concurrency check: preserve local conflict copy without overwriting server state.
    if (op.baseRevision !== currentRev) {
      const serverPayload = this.targetPayloads.has(op.targetId)
        ? structuredClone(this.targetPayloads.get(op.targetId))
        : undefined;
      const conflictCopy: ConflictCopy = {
        copyId: `conflict-${op.opId}`,
        opId: op.opId,
        targetId: op.targetId,
        kind: op.kind,
        localPayload: structuredClone(op.payload),
        serverRevision: currentRev,
        ...(serverPayload !== undefined ? { serverPayload } : {}),
        createdAt: Date.now(),
      };
      return {
        ok: false,
        status: 'conflict',
        code: 'REVISION_CONFLICT',
        message: 'Target changed on another editor. Your copy was kept for re-apply after sync.',
        opId: op.opId,
        targetId: op.targetId,
        revision: currentRev,
        seq: currentSeq,
        ...(serverPayload !== undefined ? { serverPayload } : {}),
        conflictCopy,
      };
    }

    const nextRevision = currentRev + 1;
    const nextSeq = this.nextSeq();
    this.targetRevisions.set(op.targetId, nextRevision);
    this.targetPayloads.set(op.targetId, structuredClone(op.payload));

    const applied: ApplyResult = {
      ok: true,
      status: 'applied',
      opId: op.opId,
      targetId: op.targetId,
      revision: nextRevision,
      seq: nextSeq,
      deduplicated: false,
    };
    this.appliedOps.set(op.opId, applied);
    if (this.appliedOps.size > 4000) {
      const oldestKey = this.appliedOps.keys().next().value;
      if (oldestKey !== undefined) this.appliedOps.delete(oldestKey);
    }
    this.tryPersistStudioOp(op, applied);
    return applied;
  }

  private ensureSchema(): void {
    if (this.schemaInitialized) return;
    this.state.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        seq INTEGER NOT NULL,
        snapshot_json TEXT,
        updated_at INTEGER NOT NULL
      )`,
    );
    this.state.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS room_chat (
        id TEXT PRIMARY KEY,
        peer_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        color TEXT NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    this.schemaInitialized = true;
  }

  private readRoomState(): { seq: number; snapshotJson: string | null } {
    this.ensureSchema();
    const rows = this.state.storage.sql
      .exec<RoomStateRow>(`SELECT seq, snapshot_json FROM room_state WHERE id = ?`, 1)
      .toArray();
    const row = rows[0];
    const storedSeq = row ? row.seq : 0;
    if (this.seq === null || storedSeq > this.seq) {
      this.seq = storedSeq;
    }
    return {
      seq: this.seq,
      snapshotJson: row?.snapshot_json ?? null,
    };
  }

  private readChatHistory(): CollabChatMessage[] {
    this.ensureSchema();
    const rows = this.state.storage.sql
      .exec<RoomChatRow>(
        `SELECT id, peer_id, display_name, color, role, text, created_at
         FROM room_chat
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
        MAX_CHAT_HISTORY,
      )
      .toArray();
    rows.reverse();
    return rows.map((row) => ({
      id: row.id,
      peerId: row.peer_id,
      displayName: row.display_name,
      color: row.color,
      role: row.role,
      text: row.text,
      createdAt: row.created_at,
    }));
  }

  private nextSeq(): number {
    if (this.seq === null) {
      this.readRoomState();
    }
    this.seq = (this.seq ?? 0) + 1;
    return this.seq;
  }

  private sendJson(ws: HibernationWebSocket, payload: unknown): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket may have already closed.
    }
  }

  private broadcast(payload: unknown, exclude?: HibernationWebSocket): void {
    const serialized = JSON.stringify(payload);
    const sockets = this.state.getWebSockets();
    for (const socket of sockets) {
      if (exclude && socket === exclude) continue;
      try {
        socket.send(serialized);
      } catch {
        // Ignore broken sockets; close/error handler cleans up peer presence.
      }
    }
  }

  private readPeer(ws: HibernationWebSocket): CollabPeerAttachment | null {
    try {
      const attachment = ws.deserializeAttachment();
      return isPeerAttachment(attachment) ? normalizePeerVoiceFields(attachment) : null;
    } catch {
      return null;
    }
  }

  private getConnectedPeers(exclude?: HibernationWebSocket): CollabPeerAttachment[] {
    const peers: CollabPeerAttachment[] = [];
    for (const socket of this.state.getWebSockets()) {
      if (exclude && socket === exclude) continue;
      const peer = this.readPeer(socket);
      if (peer) peers.push(peer);
    }
    return peers;
  }

  private handleDisconnect(ws: HibernationWebSocket): void {
    if (this.departedSockets.has(ws)) return;
    this.departedSockets.add(ws);
    const peer = this.readPeer(ws);
    if (peer) {
      this.broadcast({ type: 'peer:leave', peerId: peer.peerId }, ws);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'gurat-collab' }, 200);
    }

    if (request.method !== 'GET' || url.pathname !== '/ws') {
      return jsonResponse({ error: 'Not found.' }, 404);
    }

    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'Expected WebSocket upgrade.' }, 426);
    }

    const secret = this.env.COLLAB_TOKEN_SECRET?.trim() ?? '';
    if (secret.length < 16) {
      return jsonResponse({ error: 'Collaboration service is not configured.' }, 503);
    }

    const roomId = url.searchParams.get('room')?.trim() ?? '';
    const token = url.searchParams.get('token')?.trim() ?? '';
    if (!ROOM_ID_RE.test(roomId)) {
      return jsonResponse({ error: 'Invalid room ID.' }, 400);
    }

    const verified = await verifyCollabWorkerToken(token, secret, roomId);
    if (!verified) {
      return jsonResponse({ error: 'Invalid or expired collaboration token.' }, 401);
    }

    const WebSocketPairCtor = (
      globalThis as unknown as {
        WebSocketPair?: new () => { 0: HibernationWebSocket; 1: HibernationWebSocket };
      }
    ).WebSocketPair;
    if (!WebSocketPairCtor) {
      return jsonResponse({ error: 'WebSocketPair is not available in this runtime.' }, 500);
    }

    const { seq, snapshotJson } = this.readRoomState();
    const chatHistory = this.readChatHistory();
    const existingPeers = this.getConnectedPeers();
    this.roomId = roomId;

    const rawProto = Number(url.searchParams.get('protocol'));
    const rawDocVer = Number(url.searchParams.get('docVersion'));
    const clientProtocolVersion =
      Number.isSafeInteger(rawProto) && rawProto > 0 ? rawProto : STUDIO_PROTOCOL_VERSION;
    const clientDocumentVersion =
      Number.isSafeInteger(rawDocVer) && rawDocVer > 0 ? rawDocVer : this.roomDocumentVersion;

    const pair = new WebSocketPairCtor();
    const client = pair[0];
    const server = pair[1];

    const peer: CollabPeerAttachment = {
      peerId: verified.peerId,
      userId: verified.userId,
      displayName: verified.displayName,
      username: verified.username,
      color: verified.color,
      role: verified.role,
      isHost: verified.isHost,
      voiceJoined: false,
      voiceMuted: true,
      protocolVersion: clientProtocolVersion,
      documentVersion: clientDocumentVersion,
    };

    this.state.acceptWebSocket(server);
    server.serializeAttachment(peer);

    this.sendJson(server, {
      type: 'room:welcome',
      roomId,
      self: peer,
      peers: existingPeers,
      seq,
      snapshotJson,
      chatHistory,
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: this.roomDocumentVersion,
      revisions: Object.fromEntries(this.targetRevisions.entries()),
    });

    this.broadcast({ type: 'peer:join', peer }, server);

    return buildWebSocketUpgradeResponse(client);
  }

  async webSocketMessage(ws: HibernationWebSocket, message: string | ArrayBuffer): Promise<void> {
    let rawText: string;
    if (typeof message === 'string') {
      if (textEncoder.encode(message).byteLength > MAX_WS_MESSAGE_BYTES) {
        this.sendJson(ws, {
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Message exceeds 8 MiB limit.',
        });
        return;
      }
      rawText = message;
    } else if (message instanceof ArrayBuffer) {
      if (message.byteLength > MAX_WS_MESSAGE_BYTES) {
        this.sendJson(ws, {
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Message exceeds 8 MiB limit.',
        });
        return;
      }
      rawText = textDecoder.decode(message);
    } else {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      this.sendJson(ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Malformed JSON payload.',
      });
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.sendJson(ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Message payload must be a JSON object.',
      });
      return;
    }

    const peer = this.readPeer(ws);
    if (!peer) {
      try {
        ws.close(1008, 'Missing peer session metadata.');
      } catch {
        // Ignore close errors.
      }
      return;
    }

    const msg = parsed as Record<string, unknown>;
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'ping') {
      this.sendJson(ws, {
        type: 'pong',
        ts: isFiniteNumber(msg.ts) ? msg.ts : Date.now(),
        serverTs: Date.now(),
      });
      return;
    }

    if (type === 'cursor') {
      const cursor = sanitizeCursorPayload(msg, peer.color);
      if (!cursor) return;
      this.broadcast(
        {
          type: 'cursor',
          peerId: peer.peerId,
          cursor,
        },
        ws,
      );
      return;
    }

    if (type === 'stroke:live' || type === 'stroke:live-delta') {
      if (peer.role !== 'editor') {
        this.sendJson(ws, {
          type: 'error',
          code: 'READ_ONLY',
          message: 'Sign in with a Gurat account to draw.',
        });
        return;
      }
      this.broadcast(
        {
          ...msg,
          type,
          peerId: peer.peerId,
        },
        ws,
      );
      return;
    }

    if (type === 'studio:op') {
      const rawOp = (msg.op && typeof msg.op === 'object' ? msg.op : msg) as Record<string, unknown>;
      const op: StudioOperation = {
        opId: typeof rawOp.opId === 'string' ? rawOp.opId : '',
        roomId: this.roomId || (typeof rawOp.roomId === 'string' ? rawOp.roomId : ''),
        peerId: peer.peerId,
        role: peer.role,
        protocolVersion:
          typeof rawOp.protocolVersion === 'number'
            ? rawOp.protocolVersion
            : (peer.protocolVersion ?? STUDIO_PROTOCOL_VERSION),
        documentVersion:
          typeof rawOp.documentVersion === 'number'
            ? rawOp.documentVersion
            : (peer.documentVersion ?? this.roomDocumentVersion),
        kind: rawOp.kind as StudioOperationKind,
        targetId: typeof rawOp.targetId === 'string' ? rawOp.targetId : '',
        baseRevision: typeof rawOp.baseRevision === 'number' ? rawOp.baseRevision : -1,
        payload: rawOp.payload,
        preview: rawOp.preview === true,
        ...(Array.isArray(rawOp.assetRefs)
          ? { assetRefs: rawOp.assetRefs as StudioAssetRef[] }
          : {}),
      };
      const result = this.applyStudioOperation(op);
      if (result.status === 'preview') {
        this.broadcast({ type: 'studio:preview', peerId: peer.peerId, op }, ws);
        return;
      }
      if (result.status === 'applied') {
        this.sendJson(ws, { type: 'studio:ack', result });
        if (!result.deduplicated) {
          this.broadcast(
            {
              type: 'studio:op',
              peerId: peer.peerId,
              seq: result.seq,
              revision: result.revision,
              op,
            },
            ws,
          );
        }
        return;
      }
      if (result.status === 'conflict') {
        this.sendJson(ws, { type: 'studio:conflict', result });
        return;
      }
      this.sendJson(ws, {
        type: 'error',
        code: result.code ?? 'INVALID_OP',
        message: result.message ?? 'Studio operation rejected.',
      });
      return;
    }

    if (type === 'asset:put') {
      const putResult = this.putRoomAsset(this.roomId, peer.role, {
        assetId: typeof msg.assetId === 'string' ? msg.assetId : '',
        mimeType: typeof msg.mimeType === 'string' ? msg.mimeType : '',
        dataBase64: typeof msg.dataBase64 === 'string' ? msg.dataBase64 : '',
        ...(typeof msg.sha256 === 'string' ? { sha256: msg.sha256 } : {}),
      });
      if (!putResult.ok || !putResult.assetRef) {
        this.sendJson(ws, {
          type: 'error',
          code: putResult.code ?? 'INVALID_ASSET',
          message: putResult.message ?? 'Asset upload failed.',
        });
        return;
      }
      this.sendJson(ws, { type: 'asset:ack', assetRef: putResult.assetRef });
      return;
    }

    if (type === 'asset:get') {
      const reqRoomId = typeof msg.roomId === 'string' ? msg.roomId : '';
      const assetId = typeof msg.assetId === 'string' ? msg.assetId : '';
      const getResult = this.getRoomAsset(reqRoomId, assetId);
      if (!getResult.ok || !getResult.assetRef || getResult.dataBase64 === undefined) {
        this.sendJson(ws, {
          type: 'error',
          code: getResult.code ?? 'ASSET_NOT_FOUND',
          message: getResult.message ?? 'Asset not found.',
        });
        return;
      }
      this.sendJson(ws, {
        type: 'asset:data',
        assetRef: getResult.assetRef,
        dataBase64: getResult.dataBase64,
      });
      return;
    }

    if (
      type === 'stroke:upsert' ||
      type === 'stroke:delete' ||
      type === 'fill:upsert' ||
      type === 'fill:delete' ||
      type === 'scene:patch'
    ) {
      if (peer.role !== 'editor') {
        this.sendJson(ws, {
          type: 'error',
          code: 'READ_ONLY',
          message: 'Sign in with a Gurat account to draw.',
        });
        return;
      }
      if (
        (peer.protocolVersion ?? STUDIO_PROTOCOL_VERSION) < MIN_STUDIO_PROTOCOL_VERSION ||
        (peer.documentVersion ?? this.roomDocumentVersion) < this.roomDocumentVersion
      ) {
        this.sendJson(ws, {
          type: 'error',
          code: 'UPGRADE_REQUIRED',
          message: 'Update Gurat to the latest version before editing this document.',
        });
        return;
      }
      const seq = this.nextSeq();
      this.broadcast(
        {
          ...msg,
          type,
          peerId: peer.peerId,
          seq,
        },
        ws,
      );
      return;
    }

    if (type === 'sync:snapshot') {
      if (peer.role !== 'editor') {
        this.sendJson(ws, {
          type: 'error',
          code: 'READ_ONLY',
          message: 'Sign in with a Gurat account to draw.',
        });
        return;
      }

      let snapshotJson: string | null = null;
      if (typeof msg.snapshotJson === 'string') {
        snapshotJson = msg.snapshotJson;
      } else if (msg.snapshot !== undefined && msg.snapshot !== null) {
        try {
          snapshotJson = JSON.stringify(msg.snapshot);
        } catch {
          snapshotJson = null;
        }
      }

      if (!snapshotJson || textEncoder.encode(snapshotJson).byteLength > MAX_WS_MESSAGE_BYTES) {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_SNAPSHOT',
          message: 'Snapshot must be valid JSON up to 8 MiB.',
        });
        return;
      }

      try {
        JSON.parse(snapshotJson);
      } catch {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_SNAPSHOT',
          message: 'Snapshot must be valid JSON.',
        });
        return;
      }

      this.ensureSchema();
      const prevState = this.readRoomState();
      const shouldBroadcastSnapshot = prevState.snapshotJson === null || msg.broadcast === true;
      const seq = this.nextSeq();
      const nowMs = Date.now();
      this.state.storage.sql.exec(
        `INSERT INTO room_state (id, seq, snapshot_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           seq = excluded.seq,
           snapshot_json = excluded.snapshot_json,
           updated_at = excluded.updated_at`,
        1,
        seq,
        snapshotJson,
        nowMs,
      );

      this.sendJson(ws, {
        type: 'sync:ack',
        seq,
      });

      if (shouldBroadcastSnapshot) {
        this.broadcast(
          {
            type: 'sync:snapshot',
            peerId: peer.peerId,
            seq,
            snapshotJson,
          },
          ws,
        );
      }
      return;
    }

    if (type === 'chat:send') {
      const text = sanitizeChatText(msg.text);
      if (!text) {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_CHAT',
          message: 'Chat message must be 1 to 400 characters.',
        });
        return;
      }

      this.ensureSchema();
      const chatMessage: CollabChatMessage = {
        id: crypto.randomUUID(),
        peerId: peer.peerId,
        displayName: peer.displayName,
        color: peer.color,
        role: peer.role,
        text,
        createdAt: Date.now(),
      };

      this.state.storage.sql.exec(
        `INSERT INTO room_chat (id, peer_id, display_name, color, role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        chatMessage.id,
        chatMessage.peerId,
        chatMessage.displayName,
        chatMessage.color,
        chatMessage.role,
        chatMessage.text,
        chatMessage.createdAt,
      );

      this.state.storage.sql.exec(
        `DELETE FROM room_chat
         WHERE id NOT IN (
           SELECT id FROM room_chat ORDER BY created_at DESC, rowid DESC LIMIT ?
         )`,
        MAX_CHAT_HISTORY,
      );

      this.broadcast({
        type: 'chat:msg',
        message: chatMessage,
      });
      return;
    }

    if (type === 'voice:join') {
      const updatedPeer: CollabPeerAttachment = {
        ...peer,
        voiceJoined: true,
        voiceMuted: Boolean(msg.muted),
      };
      ws.serializeAttachment(updatedPeer);
      this.broadcast({
        type: 'voice:state',
        peerId: updatedPeer.peerId,
        joined: true,
        muted: Boolean(updatedPeer.voiceMuted),
      });
      return;
    }

    if (type === 'voice:leave') {
      const updatedPeer: CollabPeerAttachment = {
        ...peer,
        voiceJoined: false,
        voiceMuted: true,
      };
      ws.serializeAttachment(updatedPeer);
      this.broadcast({
        type: 'voice:state',
        peerId: updatedPeer.peerId,
        joined: false,
        muted: true,
      });
      return;
    }

    if (type === 'voice:mute') {
      if (peer.voiceJoined !== true) {
        return;
      }
      const updatedPeer: CollabPeerAttachment = {
        ...peer,
        voiceJoined: true,
        voiceMuted: Boolean(msg.muted),
      };
      ws.serializeAttachment(updatedPeer);
      this.broadcast({
        type: 'voice:state',
        peerId: updatedPeer.peerId,
        joined: true,
        muted: Boolean(updatedPeer.voiceMuted),
      });
      return;
    }

    if (type === 'voice:signal') {
      if (textEncoder.encode(rawText).byteLength > MAX_VOICE_SIGNAL_BYTES) {
        this.sendJson(ws, {
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Voice signal payload exceeds 64 KiB limit.',
        });
        return;
      }

      const targetPeerId = typeof msg.targetPeerId === 'string' ? msg.targetPeerId.trim() : '';
      if (!targetPeerId || targetPeerId.length > 128 || !isVoiceSignalType(msg.signalType)) {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_VOICE_SIGNAL',
          message: 'Voice signal requires valid targetPeerId and signalType.',
        });
        return;
      }

      if (msg.sdp !== undefined && typeof msg.sdp !== 'string') {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_VOICE_SIGNAL',
          message: 'Voice signal sdp must be a string.',
        });
        return;
      }

      const candidate = sanitizeVoiceCandidate(msg.candidate);
      if (candidate === null) {
        this.sendJson(ws, {
          type: 'error',
          code: 'INVALID_VOICE_SIGNAL',
          message: 'Voice signal candidate is malformed.',
        });
        return;
      }

      if (targetPeerId === peer.peerId) {
        return;
      }

      let targetSocket: HibernationWebSocket | null = null;
      for (const socket of this.state.getWebSockets()) {
        if (socket === ws) continue;
        const candidatePeer = this.readPeer(socket);
        if (candidatePeer && candidatePeer.peerId === targetPeerId) {
          if (candidatePeer.voiceJoined === true) {
            targetSocket = socket;
          }
          break;
        }
      }

      if (!targetSocket) {
        return;
      }

      const outgoing: {
        type: 'voice:signal';
        fromPeerId: string;
        signalType: CollabVoiceSignalType;
        sdp?: string;
        candidate?: CollabVoiceIceCandidate;
      } = {
        type: 'voice:signal',
        fromPeerId: peer.peerId,
        signalType: msg.signalType,
      };
      if (typeof msg.sdp === 'string') {
        outgoing.sdp = msg.sdp;
      }
      if (candidate !== undefined) {
        outgoing.candidate = candidate;
      }

      const serializedOutgoing = JSON.stringify(outgoing);
      if (textEncoder.encode(serializedOutgoing).byteLength > MAX_VOICE_SIGNAL_BYTES) {
        this.sendJson(ws, {
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Voice signal payload exceeds 64 KiB limit.',
        });
        return;
      }

      try {
        targetSocket.send(serializedOutgoing);
      } catch {
        // Target socket may have already closed.
      }
      return;
    }

    if (type === 'room:close') {
      if (!peer.isHost) {
        this.sendJson(ws, {
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only the room host can end the session.',
        });
        return;
      }

      const reason = 'Host ended the session.';
      this.broadcast({
        type: 'room:closed',
        reason,
      });

      const sockets = this.state.getWebSockets();
      for (const socket of sockets) {
        this.departedSockets.add(socket);
        try {
          socket.close(1000, reason);
        } catch {
          // Ignore close errors.
        }
      }
      return;
    }

    this.sendJson(ws, {
      type: 'error',
      code: 'UNKNOWN_TYPE',
      message: 'Unsupported collaboration message type.',
    });
  }

  async webSocketClose(ws: HibernationWebSocket): Promise<void> {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws: HibernationWebSocket): Promise<void> {
    this.handleDisconnect(ws);
    try {
      ws.close(1011, 'WebSocket error.');
    } catch {
      // Ignore close errors.
    }
  }
}

export default {
  async fetch(request: Request, env: CollabWorkerEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'gurat-collab' }, 200);
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      const roomId = url.searchParams.get('room')?.trim() ?? '';
      if (!ROOM_ID_RE.test(roomId)) {
        return jsonResponse({ error: 'Invalid or missing room parameter.' }, 400);
      }

      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return jsonResponse({ error: 'Expected WebSocket upgrade.' }, 426);
      }

      const id = env.COLLAB_ROOMS.idFromName(roomId);
      const stub = env.COLLAB_ROOMS.get(id);
      return stub.fetch(request);
    }

    return jsonResponse({ error: 'Not found.' }, 404);
  },
};
