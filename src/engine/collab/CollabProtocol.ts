import type {
  CameraProjection,
  CameraState,
  CanvasPlaneData,
  EnvironmentConfig,
  FillPolygonData,
  GroupData,
  GuideData,
  StrokeData,
  StrokePoint,
  Vec3,
} from '../core/types';

export type CollabRole = 'editor' | 'viewer';

export const STUDIO_PROTOCOL_VERSION = 2;
export const MIN_STUDIO_PROTOCOL_VERSION = 2;
export const STUDIO_DOCUMENT_VERSION = 5;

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

export type CollabConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface CollabPeer {
  peerId: string;
  userId: string | null;
  displayName: string;
  username: string | null;
  color: string;
  role: CollabRole;
  isHost: boolean;
  voiceJoined?: boolean;
  voiceMuted?: boolean;
}

export type CollabVoiceSignalType = 'offer' | 'answer' | 'ice';

export interface CollabVoiceSignalPayload {
  targetPeerId: string;
  signalType: CollabVoiceSignalType;
  sdp?: string;
  candidate?: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
  };
}

export interface CollabVoiceIncomingSignal {
  fromPeerId: string;
  signalType: CollabVoiceSignalType;
  sdp?: string;
  candidate?: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
  };
}

export interface CollabVoicePeerAudioState {
  peerId: string;
  joined: boolean;
  remoteMuted: boolean;
  localMuted: boolean;
  volume: number;
  speaking: boolean;
  level: number;
  connected: boolean;
}

export interface CollabVoiceStateSnapshot {
  joined: boolean;
  connecting: boolean;
  selfMuted: boolean;
  selfVolume: number;
  masterVolume: number;
  deafened: boolean;
  selfSpeaking: boolean;
  selfLevel: number;
  peers: Record<string, CollabVoicePeerAudioState>;
  error: string | null;
}

export function createDefaultVoiceState(): CollabVoiceStateSnapshot {
  return {
    joined: false,
    connecting: false,
    selfMuted: false,
    selfVolume: 1,
    masterVolume: 1,
    deafened: false,
    selfSpeaking: false,
    selfLevel: 0,
    peers: {},
    error: null,
  };
}

export interface CollabCursorPayload {
  position: Vec3;
  color: string;
  tool: string;
  isDrawing: boolean;
  camera?: CameraState;
  cameraProjection?: CameraProjection;
}

export interface CollabPeerPresence extends CollabPeer {
  cursor: CollabCursorPayload | null;
  lastSeenAt: number;
}

export interface CollabProjectedBadge {
  peerId: string;
  displayName: string;
  color: string;
  role: CollabRole;
  x: number;
  y: number;
  visible: boolean;
  isDrawing: boolean;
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

export interface CollabScenePatch {
  groups?: GroupData[];
  canvases?: CanvasPlaneData[];
  guides?: GuideData[];
  environment?: EnvironmentConfig;
  activeGroupId?: string;
}

export type CollabClientMessage =
  | { type: 'ping'; ts: number }
  | { type: 'cursor'; cursor: CollabCursorPayload }
  | { type: 'stroke:live'; stroke: StrokeData | null }
  | { type: 'stroke:live-delta'; strokeId: string; points: StrokePoint[] }
  | { type: 'stroke:upsert'; stroke: StrokeData }
  | { type: 'stroke:delete'; strokeId: string }
  | { type: 'fill:upsert'; fill: FillPolygonData }
  | { type: 'fill:delete'; fillId: string }
  | { type: 'scene:patch'; patch: CollabScenePatch }
  | { type: 'studio:op'; op: StudioOperation }
  | { type: 'asset:put'; assetId: string; mimeType: string; dataBase64: string; sha256?: string }
  | { type: 'asset:get'; roomId: string; assetId: string }
  | { type: 'sync:snapshot'; snapshotJson: string; broadcast?: boolean }
  | { type: 'chat:send'; text: string }
  | { type: 'voice:join'; muted?: boolean }
  | { type: 'voice:leave' }
  | { type: 'voice:mute'; muted: boolean }
  | {
      type: 'voice:signal';
      targetPeerId: string;
      signalType: CollabVoiceSignalType;
      sdp?: string;
      candidate?: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
      };
    }
  | { type: 'room:close' };

export type CollabServerMessage =
  | {
      type: 'room:welcome';
      roomId: string;
      self: CollabPeer;
      peers: CollabPeer[];
      seq: number;
      snapshotJson: string | null;
      chatHistory: CollabChatMessage[];
      protocolVersion?: number;
      documentVersion?: number;
      revisions?: Record<string, number>;
    }
  | { type: 'peer:join'; peer: CollabPeer }
  | { type: 'peer:leave'; peerId: string }
  | { type: 'cursor'; peerId: string; cursor: CollabCursorPayload }
  | { type: 'stroke:live'; peerId: string; stroke: StrokeData | null }
  | { type: 'stroke:live-delta'; peerId: string; strokeId: string; points: StrokePoint[] }
  | { type: 'stroke:upsert'; peerId: string; seq: number; stroke: StrokeData }
  | { type: 'stroke:delete'; peerId: string; seq: number; strokeId: string }
  | { type: 'fill:upsert'; peerId: string; seq: number; fill: FillPolygonData }
  | { type: 'fill:delete'; peerId: string; seq: number; fillId: string }
  | { type: 'scene:patch'; peerId: string; seq: number; patch: CollabScenePatch }
  | { type: 'studio:op'; peerId: string; seq: number; revision: number; op: StudioOperation }
  | { type: 'studio:preview'; peerId: string; op: StudioOperation }
  | { type: 'studio:ack'; result: ApplyResult }
  | { type: 'studio:conflict'; result: ApplyResult }
  | { type: 'asset:ack'; assetRef: StudioAssetRef }
  | { type: 'asset:data'; assetRef: StudioAssetRef; dataBase64: string }
  | { type: 'sync:ack'; seq: number }
  | { type: 'sync:snapshot'; peerId: string; seq: number; snapshotJson: string }
  | { type: 'chat:msg'; message: CollabChatMessage }
  | { type: 'voice:state'; peerId: string; joined: boolean; muted: boolean }
  | {
      type: 'voice:signal';
      fromPeerId: string;
      signalType: CollabVoiceSignalType;
      sdp?: string;
      candidate?: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
      };
    }
  | { type: 'pong'; ts: number; serverTs: number }
  | { type: 'room:closed'; reason: string }
  | { type: 'error'; code: string; message: string };

export interface CollabStateSnapshot {
  status: CollabConnectionStatus;
  roomId: string | null;
  projectName: string | null;
  shareUrl: string | null;
  viewerUrl: string | null;
  self: CollabPeer | null;
  peers: CollabPeerPresence[];
  followingPeerId: string | null;
  rttMs: number | null;
  chatMessages: CollabChatMessage[];
  unreadChatCount: number;
  requiresLoginToEdit: boolean;
  upgradeRequired?: boolean;
  error: string | null;
}

export interface ParsedCollabInvite {
  roomId: string;
  mode: 'edit' | 'view';
}

const VALID_ROOM_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

export function createDefaultCollabState(): CollabStateSnapshot {
  return {
    status: 'disconnected',
    roomId: null,
    projectName: null,
    shareUrl: null,
    viewerUrl: null,
    self: null,
    peers: [],
    followingPeerId: null,
    rttMs: null,
    chatMessages: [],
    unreadChatCount: 0,
    requiresLoginToEdit: false,
    error: null,
  };
}

function normalizeInviteMode(rawMode: string | null): 'edit' | 'view' {
  const normalized = (rawMode ?? '').trim().toLowerCase();
  return normalized === 'view' || normalized === 'viewer' ? 'view' : 'edit';
}

/**
 * Parses either a raw room ID (e.g. "a1b2c3d4e5") or a full share URL
 * (e.g. "https://gurat.pages.dev/?collab=a1b2c3d4e5&mode=view").
 */
export function parseCollabInviteInput(input: string): ParsedCollabInvite | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Raw room ID without URL delimiters or whitespace
  if (VALID_ROOM_ID_RE.test(trimmed)) {
    return { roomId: trimmed, mode: 'edit' };
  }

  // Reject inputs with whitespace inside a URL or query
  if (/\s/.test(trimmed)) {
    return null;
  }

  const looksLikeUrlOrQuery =
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('?') ||
    trimmed.includes('collab=') ||
    trimmed.includes('/');

  if (!looksLikeUrlOrQuery) {
    return null;
  }

  let candidateUrl: URL;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      candidateUrl = new URL(trimmed);
    } else if (trimmed.startsWith('?')) {
      candidateUrl = new URL(`https://gurat.local/${trimmed}`);
    } else if (trimmed.startsWith('collab=')) {
      candidateUrl = new URL(`https://gurat.local/?${trimmed}`);
    } else {
      candidateUrl = new URL(`https://${trimmed}`);
    }
  } catch {
    return null;
  }

  let roomId = candidateUrl.searchParams.get('collab')?.trim() ?? '';
  let rawMode = candidateUrl.searchParams.get('mode');

  // Also support hash query params like #?collab=...&mode=view
  if (!roomId && candidateUrl.hash.includes('collab=')) {
    const hashQueryIndex = candidateUrl.hash.indexOf('?');
    const hashQuery =
      hashQueryIndex >= 0
        ? candidateUrl.hash.slice(hashQueryIndex + 1)
        : candidateUrl.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashQuery);
    roomId = hashParams.get('collab')?.trim() ?? '';
    rawMode = hashParams.get('mode') ?? rawMode;
  }

  if (!VALID_ROOM_ID_RE.test(roomId)) {
    return null;
  }

  return {
    roomId,
    mode: normalizeInviteMode(rawMode),
  };
}
