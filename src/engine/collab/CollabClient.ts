import type {
  CameraProjection,
  CameraState,
  FillPolygonData,
  StrokeData,
  StrokePoint,
} from '../core/types';
import {
  STUDIO_DOCUMENT_VERSION,
  STUDIO_PROTOCOL_VERSION,
  createDefaultCollabState,
  type ApplyResult,
  type CollabChatMessage,
  type CollabClientMessage,
  type CollabCursorPayload,
  type CollabPeer,
  type CollabPeerPresence,
  type CollabScenePatch,
  type CollabServerMessage,
  type CollabStateSnapshot,
  type CollabVoiceIncomingSignal,
  type CollabVoiceSignalPayload,
  type ConflictCopy,
  type StudioAssetRef,
  type StudioOperation,
  type StudioOperationKind,
} from './CollabProtocol';

const WS_OPEN = 1;
const DEFAULT_PING_INTERVAL_MS = 4000;
const DEFAULT_CURSOR_THROTTLE_MS = 16;
const DEFAULT_LIVE_STROKE_THROTTLE_MS = 16;
const DEFAULT_SNAPSHOT_DEBOUNCE_MS = 1500;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 800;
const MAX_CHAT_HISTORY = 200;

export interface CollabWebSocketLike {
  readonly readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface CollabClientHandlers {
  onStateChange(state: CollabStateSnapshot): void;
  onWelcomeSnapshot(snapshotJson: string): void;
  onRemoteLiveStroke(peerId: string, stroke: StrokeData | null): void;
  onRemoteLiveStrokeDelta?(peerId: string, strokeId: string, points: StrokePoint[]): void;
  onRemoteStrokeUpsert(stroke: StrokeData): void;
  onRemoteStrokeDelete(strokeId: string): void;
  onRemoteFillUpsert(fill: FillPolygonData): void;
  onRemoteFillDelete(fillId: string): void;
  onRemoteScenePatch(patch: CollabScenePatch): void;
  onRemoteCursor?(peerId: string, cursor: CollabCursorPayload, peer: CollabPeerPresence): void;
  onFollowCamera(camera: CameraState, projection?: CameraProjection): void;
  onRemoteVoiceState?(peerId: string, joined: boolean, muted: boolean): void;
  onRemoteVoiceSignal?(signal: CollabVoiceIncomingSignal): void;
  onRemoteStudioOp?(op: StudioOperation, revision: number, seq: number): void;
  onRemoteStudioPreview?(peerId: string, op: StudioOperation): void;
  onStudioAck?(result: ApplyResult): void;
  onStudioConflict?(conflictCopy: ConflictCopy, result: ApplyResult): void;
  onRoomAssetData?(assetRef: StudioAssetRef, dataBase64: string): void;
  onChatMessage?(message: CollabChatMessage, isFromSelf: boolean): void;
  onRoomClosed?(reason: string, wasHost: boolean): void;
  onPeerLeft?(peerId: string): void;
  onNotice?(message: string): void;
  getLocalSnapshotJson?(): string | null;
}

export interface StudioOperationInput {
  opId?: string;
  kind: StudioOperationKind;
  targetId: string;
  payload: unknown;
  baseRevision?: number;
  preview?: boolean;
  assetRefs?: StudioAssetRef[];
}

export interface CollabClientOptions {
  webSocketFactory?: (url: string) => CollabWebSocketLike;
  pingIntervalMs?: number;
  initialPingDelayMs?: number | null;
  cursorThrottleMs?: number;
  liveStrokeThrottleMs?: number;
  snapshotSyncDebounceMs?: number;
  maxReconnectAttempts?: number;
  reconnectBaseDelayMs?: number;
  now?: () => number;
  wallClock?: () => number;
}

export interface CollabConnectParams {
  roomId: string;
  projectName: string | null;
  shareUrl: string | null;
  viewerUrl: string | null;
  wsUrl: string;
  token: string;
  self: CollabPeer;
  requiresLoginToEdit: boolean;
  isInitialHost?: boolean;
  initialSnapshotJson?: string | null;
}

export class CollabClient {
  private readonly handlers: CollabClientHandlers;
  private readonly webSocketFactory: (url: string) => CollabWebSocketLike;
  private readonly pingIntervalMs: number;
  private readonly initialPingDelayMs: number | null;
  private readonly cursorThrottleMs: number;
  private readonly liveStrokeThrottleMs: number;
  private readonly snapshotSyncDebounceMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly now: () => number;
  private readonly wallClock: () => number;

  private state: CollabStateSnapshot = createDefaultCollabState();
  private ws: CollabWebSocketLike | null = null;
  private connectParams: CollabConnectParams | null = null;
  private deliberateDisconnect = false;
  private roomClosedByServer = false;
  private authRejected = false;
  private reconnectAttempt = 0;
  private initialSnapshotUploaded = false;
  private hasAppliedWelcomeSnapshot = false;

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private initialPingTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotSyncTimer: ReturnType<typeof setTimeout> | null = null;

  private cursorTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCursorSentAt = -Infinity;
  private lastSentCursorDrawing: boolean | null = null;
  private pendingCursor: CollabCursorPayload | null = null;

  private liveStrokeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLiveStrokeSentAt = -Infinity;
  private pendingLiveStroke: StrokeData | null = null;
  private liveStrokeSentId: string | null = null;
  private liveStrokeSentPointCount = 0;

  private readonly pendingPings = new Map<number, number>();
  private pingCounter = 0;
  private readonly targetRevisions = new Map<string, number>();
  private readonly inFlightOps = new Map<string, StudioOperation>();
  private readonly conflictCopies = new Map<string, ConflictCopy>();
  private roomDocumentVersion = STUDIO_DOCUMENT_VERSION;
  private upgradeRequired = false;

  constructor(handlers: CollabClientHandlers, options: CollabClientOptions = {}) {
    this.handlers = handlers;
    this.webSocketFactory =
      options.webSocketFactory ?? ((url: string) => new WebSocket(url) as unknown as CollabWebSocketLike);
    this.pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    this.initialPingDelayMs = options.initialPingDelayMs ?? null;
    this.cursorThrottleMs = options.cursorThrottleMs ?? DEFAULT_CURSOR_THROTTLE_MS;
    this.liveStrokeThrottleMs = options.liveStrokeThrottleMs ?? DEFAULT_LIVE_STROKE_THROTTLE_MS;
    this.snapshotSyncDebounceMs =
      options.snapshotSyncDebounceMs ?? DEFAULT_SNAPSHOT_DEBOUNCE_MS;
    this.maxReconnectAttempts =
      options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
    this.reconnectBaseDelayMs =
      options.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
    this.now = options.now ?? (() => performance.now());
    this.wallClock = options.wallClock ?? (() => Date.now());
  }

  getState(): CollabStateSnapshot {
    return {
      ...this.state,
      self: this.state.self ? { ...this.state.self } : null,
      peers: this.state.peers.map((peer) => ({
        ...peer,
        cursor: peer.cursor ? { ...peer.cursor } : null,
      })),
      chatMessages: this.state.chatMessages.map((msg) => ({ ...msg })),
    };
  }

  connect(params: CollabConnectParams): void {
    this.teardownSocketOnly();
    this.clearAllTimers();
    this.clearPendingThrottles();
    this.pendingPings.clear();

    this.connectParams = { ...params };
    this.deliberateDisconnect = false;
    this.roomClosedByServer = false;
    this.authRejected = false;
    this.reconnectAttempt = 0;
    this.initialSnapshotUploaded = false;
    this.hasAppliedWelcomeSnapshot = false;

    this.state = {
      status: 'connecting',
      roomId: params.roomId,
      projectName: params.projectName,
      shareUrl: params.shareUrl,
      viewerUrl: params.viewerUrl,
      self: { ...params.self },
      peers: [],
      followingPeerId: null,
      rttMs: null,
      chatMessages: [],
      unreadChatCount: 0,
      requiresLoginToEdit: params.requiresLoginToEdit,
      error: null,
    };
    this.emitState();

    this.openSocket();
  }

  disconnect(): void {
    this.deliberateDisconnect = true;
    const prevPeers = this.state.peers;

    this.clearAllTimers();
    this.clearPendingThrottles();
    this.pendingPings.clear();
    this.teardownSocketOnly(1000, 'Client disconnected');

    for (const peer of prevPeers) {
      this.handlers.onRemoteLiveStroke(peer.peerId, null);
    }

    this.connectParams = null;
    this.hasAppliedWelcomeSnapshot = false;
    this.targetRevisions.clear();
    this.inFlightOps.clear();
    this.conflictCopies.clear();
    this.upgradeRequired = false;
    this.state = createDefaultCollabState();
    this.emitState();
  }

  getTargetRevision(targetId: string): number {
    return this.targetRevisions.get(targetId) ?? 0;
  }

  getConflictCopies(): ConflictCopy[] {
    return Array.from(this.conflictCopies.values()).map((c) => structuredClone(c));
  }

  discardConflictCopy(copyId: string): boolean {
    return this.conflictCopies.delete(copyId);
  }

  sendStudioOperation(input: StudioOperationInput): StudioOperation | null {
    if (!this.canEdit() || this.upgradeRequired || !this.state.self || !this.state.roomId) {
      return null;
    }
    const op: StudioOperation = {
      opId: input.opId ?? crypto.randomUUID(),
      roomId: this.state.roomId,
      peerId: this.state.self.peerId,
      role: this.state.self.role,
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
      kind: input.kind,
      targetId: input.targetId,
      baseRevision:
        input.baseRevision !== undefined
          ? input.baseRevision
          : (this.targetRevisions.get(input.targetId) ?? 0),
      payload: structuredClone(input.payload),
      preview: input.preview === true,
      ...(input.assetRefs ? { assetRefs: input.assetRefs.map((r) => ({ ...r })) } : {}),
      createdAt: this.wallClock(),
    };
    if (!op.preview) {
      this.inFlightOps.set(op.opId, op);
    }
    if (this.sendMessage({ type: 'studio:op', op }) && !op.preview) {
      this.scheduleSnapshotSync();
    }
    return op;
  }

  sendStudioPreview(kind: StudioOperationKind, targetId: string, payload: unknown): boolean {
    if (!this.canEdit() || this.upgradeRequired || !this.isSocketOpen()) return false;
    return (
      this.sendStudioOperation({
        kind,
        targetId,
        payload,
        preview: true,
      }) !== null
    );
  }

  reapplyConflictCopy(copyId: string): StudioOperation | null {
    const copy = this.conflictCopies.get(copyId);
    if (!copy) return null;
    const latestRevision = Math.max(
      copy.serverRevision,
      this.targetRevisions.get(copy.targetId) ?? 0,
    );
    const rebased = this.sendStudioOperation({
      kind: copy.kind,
      targetId: copy.targetId,
      payload: copy.localPayload,
      baseRevision: latestRevision,
    });
    if (rebased) {
      this.conflictCopies.delete(copyId);
    }
    return rebased;
  }

  uploadRoomAsset(assetId: string, mimeType: string, dataBase64: string, sha256?: string): boolean {
    if (!this.canEdit() || this.upgradeRequired) return false;
    return this.sendMessage({
      type: 'asset:put',
      assetId,
      mimeType,
      dataBase64,
      ...(sha256 ? { sha256 } : {}),
    });
  }

  requestRoomAsset(assetId: string): boolean {
    if (!this.state.roomId) return false;
    return this.sendMessage({
      type: 'asset:get',
      roomId: this.state.roomId,
      assetId,
    });
  }

  sendCursor(cursor: CollabCursorPayload): void {
    if (!this.isSocketOpen()) return;

    const nowMs = this.now();
    const drawingTransition =
      this.lastSentCursorDrawing !== null &&
      cursor.isDrawing !== this.lastSentCursorDrawing;
    const elapsed = nowMs - this.lastCursorSentAt;

    if (drawingTransition || elapsed >= this.cursorThrottleMs) {
      if (this.cursorTimer !== null) {
        clearTimeout(this.cursorTimer);
        this.cursorTimer = null;
      }
      this.pendingCursor = null;
      this.flushCursorNow(cursor, nowMs);
      return;
    }

    this.pendingCursor = cursor;
    if (this.cursorTimer === null) {
      const waitMs = Math.max(1, Math.ceil(this.cursorThrottleMs - elapsed));
      this.cursorTimer = setTimeout(() => {
        this.cursorTimer = null;
        if (this.pendingCursor) {
          const nextCursor = this.pendingCursor;
          this.pendingCursor = null;
          this.flushCursorNow(nextCursor, this.now());
        }
      }, waitMs);
    }
  }

  sendLiveStroke(stroke: StrokeData | null): void {
    if (!this.canEdit() || !this.isSocketOpen()) return;

    // Always flush stroke completion (null) immediately
    if (stroke === null) {
      if (this.liveStrokeTimer !== null) {
        clearTimeout(this.liveStrokeTimer);
        this.liveStrokeTimer = null;
      }
      this.pendingLiveStroke = null;
      this.liveStrokeSentId = null;
      this.liveStrokeSentPointCount = 0;
      this.lastLiveStrokeSentAt = this.now();
      this.sendMessage({ type: 'stroke:live', stroke: null });
      return;
    }

    const nowMs = this.now();
    const elapsed = nowMs - this.lastLiveStrokeSentAt;

    if (elapsed >= this.liveStrokeThrottleMs) {
      if (this.liveStrokeTimer !== null) {
        clearTimeout(this.liveStrokeTimer);
        this.liveStrokeTimer = null;
      }
      this.pendingLiveStroke = null;
      this.lastLiveStrokeSentAt = nowMs;
      this.dispatchLiveStrokePacket(stroke);
      return;
    }

    this.pendingLiveStroke = stroke;
    if (this.liveStrokeTimer === null) {
      const waitMs = Math.max(1, Math.ceil(this.liveStrokeThrottleMs - elapsed));
      this.liveStrokeTimer = setTimeout(() => {
        this.liveStrokeTimer = null;
        if (this.pendingLiveStroke && this.canEdit() && this.isSocketOpen()) {
          const nextStroke = this.pendingLiveStroke;
          this.pendingLiveStroke = null;
          this.lastLiveStrokeSentAt = this.now();
          this.dispatchLiveStrokePacket(nextStroke);
        }
      }, waitMs);
    }
  }

  private dispatchLiveStrokePacket(stroke: StrokeData): void {
    // Send lightweight incremental delta (~150B) when appending points to an already-started live stroke.
    // Shape previews ('__preview-shape__') replace all points on drag, so always send full stroke for those.
    const canSendDelta =
      stroke.id !== '__preview-shape__' &&
      this.liveStrokeSentId === stroke.id &&
      this.liveStrokeSentPointCount > 0 &&
      stroke.points.length > this.liveStrokeSentPointCount;

    if (canSendDelta) {
      const deltaPoints = stroke.points.slice(this.liveStrokeSentPointCount);
      this.liveStrokeSentPointCount = stroke.points.length;
      this.sendMessage({
        type: 'stroke:live-delta',
        strokeId: stroke.id,
        points: deltaPoints,
      });
      return;
    }

    this.liveStrokeSentId = stroke.id;
    this.liveStrokeSentPointCount = stroke.points.length;
    this.sendMessage({ type: 'stroke:live', stroke });
  }

  sendStrokeUpsert(stroke: StrokeData): void {
    if (!this.canEdit()) return;
    if (this.sendMessage({ type: 'stroke:upsert', stroke })) {
      this.scheduleSnapshotSync();
    }
  }

  sendStrokeDelete(strokeId: string): void {
    if (!this.canEdit()) return;
    if (this.sendMessage({ type: 'stroke:delete', strokeId })) {
      this.scheduleSnapshotSync();
    }
  }

  sendFillUpsert(fill: FillPolygonData): void {
    if (!this.canEdit()) return;
    if (this.sendMessage({ type: 'fill:upsert', fill })) {
      this.scheduleSnapshotSync();
    }
  }

  sendFillDelete(fillId: string): void {
    if (!this.canEdit()) return;
    if (this.sendMessage({ type: 'fill:delete', fillId })) {
      this.scheduleSnapshotSync();
    }
  }

  sendScenePatch(patch: CollabScenePatch): void {
    if (!this.canEdit()) return;
    if (this.sendMessage({ type: 'scene:patch', patch })) {
      this.scheduleSnapshotSync();
    }
  }

  sendChat(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.sendMessage({ type: 'chat:send', text: trimmed });
  }

  sendVoiceJoin(muted: boolean): void {
    this.sendMessage({ type: 'voice:join', muted: Boolean(muted) });
  }

  sendVoiceLeave(): void {
    this.sendMessage({ type: 'voice:leave' });
  }

  sendVoiceMute(muted: boolean): void {
    this.sendMessage({ type: 'voice:mute', muted: Boolean(muted) });
  }

  sendVoiceSignal(signal: CollabVoiceSignalPayload): void {
    this.sendMessage({
      type: 'voice:signal',
      targetPeerId: signal.targetPeerId,
      signalType: signal.signalType,
      ...(signal.sdp !== undefined ? { sdp: signal.sdp } : {}),
      ...(signal.candidate !== undefined ? { candidate: signal.candidate } : {}),
    });
  }

  setFollowingPeer(peerId: string | null): void {
    if (peerId === null) {
      if (this.state.followingPeerId !== null) {
        this.state.followingPeerId = null;
        this.emitState();
      }
      return;
    }

    const peer = this.state.peers.find((p) => p.peerId === peerId);
    if (!peer) return;

    this.state.followingPeerId = peerId;
    this.emitState();

    if (peer.cursor?.camera) {
      this.handlers.onFollowCamera(peer.cursor.camera, peer.cursor.cameraProjection);
    }
  }

  markChatRead(): void {
    if (this.state.unreadChatCount === 0) return;
    this.state.unreadChatCount = 0;
    this.emitState();
  }

  endRoomForAll(): void {
    if (!this.state.self?.isHost) return;
    this.sendMessage({ type: 'room:close' });
  }

  private openSocket(): void {
    if (!this.connectParams) return;

    const { wsUrl, roomId, token } = this.connectParams;
    const sep = wsUrl.includes('?') ? '&' : '?';
    const fullUrl = `${wsUrl}${sep}room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`;

    let socket: CollabWebSocketLike;
    try {
      socket = this.webSocketFactory(fullUrl);
    } catch (err) {
      this.state.status = 'error';
      this.state.error =
        err instanceof Error ? err.message : 'Failed to open collaboration socket.';
      this.emitState();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.startPingLoop();
    };

    socket.onmessage = (ev: MessageEvent) => {
      if (this.ws !== socket) return;
      this.handleRawMessage(ev.data);
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      // Actual recovery is handled cleanly in onclose.
    };

    socket.onclose = (ev: CloseEvent) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPingLoop();
      this.clearPendingThrottles();
      this.handleSocketClose(ev);
    };
  }

  private handleRawMessage(rawData: unknown): void {
    if (typeof rawData !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
      return;
    }

    this.handleServerMessage(parsed as CollabServerMessage);
  }

  private handleServerMessage(msg: CollabServerMessage): void {
    const selfPeerId = this.state.self?.peerId ?? null;

    switch (msg.type) {
      case 'room:welcome': {
        const nowWall = this.wallClock();
        const remotePeers: CollabPeerPresence[] = msg.peers
          .filter((p) => p.peerId !== msg.self.peerId)
          .map((peer) => ({
            ...peer,
            voiceJoined: Boolean(peer.voiceJoined),
            voiceMuted: peer.voiceMuted ?? true,
            cursor: null,
            lastSeenAt: nowWall,
          }));

        this.roomDocumentVersion = msg.documentVersion ?? STUDIO_DOCUMENT_VERSION;
        this.upgradeRequired = this.roomDocumentVersion > STUDIO_DOCUMENT_VERSION;
        if (msg.revisions) {
          for (const [targetId, rev] of Object.entries(msg.revisions)) {
            if (Number.isSafeInteger(rev) && rev >= 0) {
              this.targetRevisions.set(targetId, rev);
            }
          }
        }

        this.state = {
          ...this.state,
          status: 'connected',
          roomId: msg.roomId,
          self: {
            ...msg.self,
            voiceJoined: Boolean(msg.self.voiceJoined),
            voiceMuted: msg.self.voiceMuted ?? true,
          },
          peers: remotePeers,
          chatMessages: msg.chatHistory.slice(-MAX_CHAT_HISTORY),
          unreadChatCount: 0,
          upgradeRequired: this.upgradeRequired,
          error: this.upgradeRequired
            ? 'Update Gurat to the latest version before editing this document.'
            : null,
        };
        this.emitState();

        for (const peer of remotePeers) {
          if (peer.voiceJoined === true) {
            this.handlers.onRemoteVoiceState?.(
              peer.peerId,
              Boolean(peer.voiceJoined),
              peer.voiceMuted ?? true,
            );
          }
        }

        if (msg.snapshotJson !== null && msg.snapshotJson.length > 0) {
          this.hasAppliedWelcomeSnapshot = true;
          this.handlers.onWelcomeSnapshot(msg.snapshotJson);
        } else if (
          this.connectParams?.isInitialHost &&
          this.connectParams.initialSnapshotJson &&
          !this.initialSnapshotUploaded &&
          msg.self.role === 'editor'
        ) {
          this.initialSnapshotUploaded = true;
          this.hasAppliedWelcomeSnapshot = true;
          this.sendMessage({
            type: 'sync:snapshot',
            snapshotJson: this.connectParams.initialSnapshotJson,
          });
        }

        // Replay unacknowledged studio operations after reconnect with original opId for server deduplication.
        if (this.canEdit() && !this.upgradeRequired && this.inFlightOps.size > 0) {
          for (const pendingOp of this.inFlightOps.values()) {
            this.sendMessage({ type: 'studio:op', op: pendingOp });
          }
        }
        break;
      }

      case 'peer:join': {
        if (msg.peer.peerId === selfPeerId) return;
        const nowWall = this.wallClock();
        const existingIndex = this.state.peers.findIndex((p) => p.peerId === msg.peer.peerId);
        if (existingIndex >= 0) {
          const prev = this.state.peers[existingIndex];
          this.state.peers[existingIndex] = {
            ...msg.peer,
            cursor: prev.cursor,
            lastSeenAt: nowWall,
          };
        } else {
          this.state.peers.push({
            ...msg.peer,
            cursor: null,
            lastSeenAt: nowWall,
          });
        }
        this.emitState();
        this.handlers.onNotice?.(`${msg.peer.displayName} joined`);
        // If host is connected and hasn't uploaded the room snapshot yet, push it immediately for the newcomer.
        if (this.state.self?.isHost && !this.initialSnapshotUploaded) {
          const snapshotJson =
            this.handlers.getLocalSnapshotJson?.() ??
            this.connectParams?.initialSnapshotJson ??
            null;
          if (snapshotJson) {
            this.initialSnapshotUploaded = true;
            this.sendMessage({
              type: 'sync:snapshot',
              snapshotJson,
            });
          }
        }
        break;
      }

      case 'peer:leave': {
        const leaving = this.state.peers.find((p) => p.peerId === msg.peerId);
        this.state.peers = this.state.peers.filter((p) => p.peerId !== msg.peerId);
        this.handlers.onRemoteLiveStroke(msg.peerId, null);
        this.handlers.onPeerLeft?.(msg.peerId);

        if (this.state.followingPeerId === msg.peerId) {
          this.state.followingPeerId = null;
        }
        this.emitState();
        if (leaving) {
          this.handlers.onNotice?.(`${leaving.displayName} left`);
        }
        break;
      }

      case 'cursor': {
        if (msg.peerId === selfPeerId) return;
        const peer = this.state.peers.find((p) => p.peerId === msg.peerId);
        if (!peer) return;

        const incomingCursor = this.extractIncomingCursor(msg, peer);
        if (!incomingCursor) return;

        peer.cursor = incomingCursor;
        peer.lastSeenAt = this.wallClock();
        // Fast path: push cursor updates directly to 3D overlay without re-rendering React 60x/sec.
        if (this.handlers.onRemoteCursor) {
          this.handlers.onRemoteCursor(msg.peerId, incomingCursor, peer);
        } else {
          this.emitState();
        }

        if (this.state.followingPeerId === msg.peerId && incomingCursor.camera) {
          this.handlers.onFollowCamera(
            incomingCursor.camera,
            incomingCursor.cameraProjection,
          );
        }
        break;
      }

      case 'stroke:live': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteLiveStroke(msg.peerId, msg.stroke);
        break;
      }

      case 'stroke:live-delta': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteLiveStrokeDelta?.(msg.peerId, msg.strokeId, msg.points);
        break;
      }

      case 'stroke:upsert': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteStrokeUpsert(msg.stroke);
        break;
      }

      case 'stroke:delete': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteStrokeDelete(msg.strokeId);
        break;
      }

      case 'fill:upsert': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteFillUpsert(msg.fill);
        break;
      }

      case 'fill:delete': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteFillDelete(msg.fillId);
        break;
      }

      case 'scene:patch': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteScenePatch(msg.patch);
        break;
      }

      case 'studio:op': {
        this.targetRevisions.set(msg.op.targetId, msg.revision);
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteStudioOp?.(msg.op, msg.revision, msg.seq);
        break;
      }

      case 'studio:preview': {
        if (msg.peerId === selfPeerId) return;
        this.handlers.onRemoteStudioPreview?.(msg.peerId, msg.op);
        break;
      }

      case 'studio:ack': {
        this.inFlightOps.delete(msg.result.opId);
        this.targetRevisions.set(msg.result.targetId, msg.result.revision);
        this.handlers.onStudioAck?.(msg.result);
        break;
      }

      case 'studio:conflict': {
        this.inFlightOps.delete(msg.result.opId);
        this.targetRevisions.set(msg.result.targetId, msg.result.revision);
        if (msg.result.conflictCopy) {
          this.conflictCopies.set(msg.result.conflictCopy.copyId, msg.result.conflictCopy);
          this.handlers.onStudioConflict?.(msg.result.conflictCopy, msg.result);
        }
        break;
      }

      case 'asset:ack': {
        break;
      }

      case 'asset:data': {
        this.handlers.onRoomAssetData?.(msg.assetRef, msg.dataBase64);
        break;
      }

      case 'sync:ack': {
        break;
      }

      case 'sync:snapshot': {
        if (msg.peerId === selfPeerId) return;
        if (!this.hasAppliedWelcomeSnapshot && typeof msg.snapshotJson === 'string' && msg.snapshotJson.length > 0) {
          this.hasAppliedWelcomeSnapshot = true;
          this.handlers.onWelcomeSnapshot(msg.snapshotJson);
        }
        break;
      }

      case 'chat:msg': {
        const alreadyExists = this.state.chatMessages.some((m) => m.id === msg.message.id);
        if (alreadyExists) return;

        this.state.chatMessages = [
          ...this.state.chatMessages,
          msg.message,
        ].slice(-MAX_CHAT_HISTORY);

        const isFromSelf = msg.message.peerId === selfPeerId;
        if (!isFromSelf) {
          this.state.unreadChatCount += 1;
        }
        this.emitState();
        this.handlers.onChatMessage?.(msg.message, isFromSelf);
        break;
      }

      case 'voice:state': {
        if (msg.peerId === selfPeerId && this.state.self) {
          this.state.self = {
            ...this.state.self,
            voiceJoined: msg.joined,
            voiceMuted: msg.muted,
          };
          this.emitState();
        } else {
          const peer = this.state.peers.find((p) => p.peerId === msg.peerId);
          const prevJoined = Boolean(peer?.voiceJoined);
          if (peer) {
            peer.voiceJoined = msg.joined;
            peer.voiceMuted = msg.muted;
          }
          this.emitState();
          if (msg.peerId !== selfPeerId) {
            this.handlers.onRemoteVoiceState?.(msg.peerId, msg.joined, msg.muted);
            if (peer && prevJoined !== msg.joined) {
              this.handlers.onNotice?.(
                msg.joined
                  ? `${peer.displayName} joined Voice Chat`
                  : `${peer.displayName} left Voice Chat`,
              );
            }
          }
        }
        break;
      }

      case 'voice:signal': {
        if (msg.fromPeerId === selfPeerId) return;
        this.handlers.onRemoteVoiceSignal?.({
          fromPeerId: msg.fromPeerId,
          signalType: msg.signalType,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
        break;
      }

      case 'pong': {
        const sentPerf = this.pendingPings.get(msg.ts);
        if (sentPerf !== undefined) {
          this.pendingPings.delete(msg.ts);
          this.state.rttMs = Math.max(1, Math.round(this.now() - sentPerf));
          this.emitState();
        }
        break;
      }

      case 'room:closed': {
        const wasHost = Boolean(this.state.self?.isHost);
        this.roomClosedByServer = true;
        const prevPeers = this.state.peers;
        this.clearAllTimers();
        this.clearPendingThrottles();
        this.pendingPings.clear();
        this.teardownSocketOnly(1000, 'Room closed');

        for (const peer of prevPeers) {
          this.handlers.onRemoteLiveStroke(peer.peerId, null);
        }

        const reason = msg.reason || 'Room closed by host.';
        this.connectParams = null;
        this.hasAppliedWelcomeSnapshot = false;
        this.state = {
          ...createDefaultCollabState(),
          error: reason,
        };
        this.emitState();
        this.handlers.onRoomClosed?.(reason, wasHost);
        this.handlers.onNotice?.(reason);
        break;
      }

      case 'error': {
        const codeLower = msg.code.toLowerCase();
        if (codeLower === 'unauthorized' || codeLower === '401' || codeLower === 'auth_failed') {
          this.authRejected = true;
        }
        if (codeLower === 'upgrade_required') {
          this.upgradeRequired = true;
          this.state.upgradeRequired = true;
        }
        this.state.error = msg.message;
        this.emitState();
        this.handlers.onNotice?.(msg.message);
        break;
      }
    }
  }

  private handleSocketClose(ev: CloseEvent): void {
    if (this.deliberateDisconnect || this.roomClosedByServer) {
      return;
    }

    const reasonLower = (ev.reason ?? '').toLowerCase();
    const isAuthClose =
      this.authRejected ||
      ev.code === 401 ||
      ev.code === 4401 ||
      ev.code === 4001 ||
      ev.code === 1008 ||
      reasonLower.includes('401') ||
      reasonLower.includes('unauthorized');

    if (isAuthClose) {
      this.state.status = 'error';
      this.state.error = ev.reason || 'Authentication required for collaboration session.';
      this.emitState();
      return;
    }

    if (ev.code === 4410 || ev.code === 4010) {
      this.roomClosedByServer = true;
      this.state = {
        ...createDefaultCollabState(),
        error: ev.reason || 'Collaboration room has been closed.',
      };
      this.emitState();
      return;
    }

    if (this.reconnectAttempt < this.maxReconnectAttempts && this.connectParams) {
      this.reconnectAttempt += 1;
      const delayMs = this.reconnectBaseDelayMs * Math.pow(2, this.reconnectAttempt - 1);
      this.state.status = 'reconnecting';
      this.state.error = null;
      this.emitState();

      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (!this.deliberateDisconnect && !this.roomClosedByServer && this.connectParams) {
          this.openSocket();
        }
      }, delayMs);
      return;
    }

    this.state.status = 'error';
    this.state.error = 'Lost connection to collaboration session.';
    this.emitState();
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const sendPing = () => {
      if (!this.isSocketOpen()) return;
      this.pingCounter += 1;
      const pingTs = this.wallClock() + this.pingCounter;
      this.pendingPings.set(pingTs, this.now());

      if (this.pendingPings.size > 20) {
        const oldestKey = this.pendingPings.keys().next().value;
        if (oldestKey !== undefined) {
          this.pendingPings.delete(oldestKey);
        }
      }

      this.sendMessage({ type: 'ping', ts: pingTs });
    };

    // Resolve Sync RTT quickly after connect when initialPingDelayMs is configured.
    if (this.initialPingDelayMs !== null && this.initialPingDelayMs >= 0) {
      this.initialPingTimer = setTimeout(() => {
        this.initialPingTimer = null;
        sendPing();
      }, Math.min(this.initialPingDelayMs, this.pingIntervalMs));
    }

    this.pingTimer = setInterval(sendPing, this.pingIntervalMs);
  }

  private stopPingLoop(): void {
    if (this.initialPingTimer !== null) {
      clearTimeout(this.initialPingTimer);
      this.initialPingTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleSnapshotSync(): void {
    if (!this.canEdit() || !this.handlers.getLocalSnapshotJson) return;

    if (this.snapshotSyncTimer !== null) {
      clearTimeout(this.snapshotSyncTimer);
    }

    this.snapshotSyncTimer = setTimeout(() => {
      this.snapshotSyncTimer = null;
      if (!this.canEdit() || !this.isSocketOpen()) return;
      const snapshotJson = this.handlers.getLocalSnapshotJson?.();
      if (typeof snapshotJson === 'string' && snapshotJson.length > 0) {
        this.sendMessage({ type: 'sync:snapshot', snapshotJson });
      }
    }, this.snapshotSyncDebounceMs);
  }

  private extractIncomingCursor(
    msg: Extract<CollabServerMessage, { type: 'cursor' }>,
    peer: CollabPeerPresence,
  ): CollabCursorPayload | null {
    if (msg.cursor && Array.isArray(msg.cursor.position) && msg.cursor.position.length === 3) {
      return msg.cursor;
    }

    // Defensive fallback if a relay flattens cursor fields onto the envelope.
    const flat = msg as unknown as Record<string, unknown>;
    const pos = flat.position;
    if (
      Array.isArray(pos) &&
      pos.length === 3 &&
      pos.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return {
        position: [pos[0], pos[1], pos[2]],
        color: typeof flat.color === 'string' ? flat.color : peer.color,
        tool: typeof flat.tool === 'string' ? flat.tool : 'draw',
        isDrawing:
          typeof flat.isDrawing === 'boolean'
            ? flat.isDrawing
            : typeof flat.drawing === 'boolean'
              ? flat.drawing
              : false,
        camera:
          typeof flat.camera === 'object' && flat.camera !== null
            ? (flat.camera as CameraState)
            : undefined,
        cameraProjection:
          flat.cameraProjection === 'perspective' || flat.cameraProjection === 'orthographic'
            ? flat.cameraProjection
            : undefined,
      };
    }

    return null;
  }

  private flushCursorNow(cursor: CollabCursorPayload, nowMs: number): void {
    if (!this.isSocketOpen()) return;
    this.lastCursorSentAt = nowMs;
    this.lastSentCursorDrawing = cursor.isDrawing;
    this.sendMessage({ type: 'cursor', cursor });
  }

  private canEdit(): boolean {
    return this.state.self?.role === 'editor';
  }

  private isSocketOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WS_OPEN;
  }

  private sendMessage(message: CollabClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private teardownSocketOnly(code?: number, reason?: string): void {
    if (!this.ws) return;
    const socket = this.ws;
    this.ws = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close(code, reason);
    } catch {
      // Ignore close errors on already-closed sockets.
    }
  }

  private clearAllTimers(): void {
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.snapshotSyncTimer !== null) {
      clearTimeout(this.snapshotSyncTimer);
      this.snapshotSyncTimer = null;
    }
  }

  private clearPendingThrottles(): void {
    if (this.cursorTimer !== null) {
      clearTimeout(this.cursorTimer);
      this.cursorTimer = null;
    }
    if (this.liveStrokeTimer !== null) {
      clearTimeout(this.liveStrokeTimer);
      this.liveStrokeTimer = null;
    }
    this.pendingCursor = null;
    this.pendingLiveStroke = null;
    this.liveStrokeSentId = null;
    this.liveStrokeSentPointCount = 0;
    this.lastSentCursorDrawing = null;
    this.lastCursorSentAt = -Infinity;
    this.lastLiveStrokeSentAt = -Infinity;
  }

  private emitState(): void {
    this.handlers.onStateChange(this.getState());
  }
}
