import { describe, expect, it, vi } from 'vitest';
import { CommandHistory } from '../../src/engine/core/CommandHistory';
import { CollabClient, type CollabWebSocketLike } from '../../src/engine/collab/CollabClient';
import {
  STUDIO_DOCUMENT_VERSION,
  STUDIO_PROTOCOL_VERSION,
  type StudioOperation,
} from '../../src/engine/collab/CollabProtocol';
import {
  GuratCollabRoom,
  type DurableObjectStateLike,
  type HibernationWebSocket,
  type SqlStorageCursorLike,
  type SqlStorageLike,
} from '../../workers/collab/src/index';

class MemoryDoSql implements SqlStorageLike {
  writeCount = 0;
  private roomState: { seq: number; snapshot_json: string | null } | null = null;

  exec<T = Record<string, unknown>>(
    rawQuery: string,
    ...bindings: unknown[]
  ): SqlStorageCursorLike<T> {
    const sql = rawQuery.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('CREATE TABLE')) return { toArray: () => [] };
    if (sql.startsWith('SELECT seq, snapshot_json FROM room_state')) {
      return { toArray: () => (this.roomState ? [this.roomState as unknown as T] : []) };
    }
    if (sql.startsWith('INSERT INTO room_state')) {
      this.writeCount += 1;
      const [, seq, snapshot_json] = bindings as [number, number, string | null];
      this.roomState = { seq, snapshot_json };
      return { toArray: () => [] };
    }
    if (sql.startsWith('INSERT') || sql.startsWith('DELETE') || sql.startsWith('UPDATE')) {
      this.writeCount += 1;
    }
    return { toArray: () => [] };
  }
}

class FakeServerSocket implements HibernationWebSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  closed = false;
  private attachment: unknown = null;

  send(message: string | ArrayBuffer | ArrayBufferView): void {
    const text =
      typeof message === 'string'
        ? message
        : new TextDecoder().decode(
            message instanceof ArrayBuffer ? new Uint8Array(message) : message,
          );
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }

  close(): void {
    this.closed = true;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

class FakeDoState implements DurableObjectStateLike {
  readonly sql = new MemoryDoSql();
  readonly storage = { sql: this.sql };
  readonly sockets: FakeServerSocket[] = [];

  acceptWebSocket(ws: HibernationWebSocket): void {
    this.sockets.push(ws as FakeServerSocket);
  }

  getWebSockets(): HibernationWebSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}

function makeOp(overrides: Partial<StudioOperation> = {}): StudioOperation {
  return {
    opId: 'op-1',
    roomId: 'room-alpha',
    peerId: 'editor-a',
    role: 'editor',
    protocolVersion: STUDIO_PROTOCOL_VERSION,
    documentVersion: STUDIO_DOCUMENT_VERSION,
    kind: 'vector:path',
    targetId: 'path-1',
    baseRevision: 0,
    payload: { id: 'path-1', points: [[0, 0, 0], [1, 1, 0]] },
    ...overrides,
  };
}

class MockClientSocket implements CollabWebSocketLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  readonly sent: Array<Record<string, unknown>> = [];

  open(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }

  receive(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

describe('Task 10: History and collaboration', () => {
  it('deduplicates retried operations, rejects viewers and old clients, relays previews without writes, and produces conflict copies', () => {
    const doState = new FakeDoState();
    const room = new GuratCollabRoom(
      doState,
      { COLLAB_ROOMS: {} as never, COLLAB_TOKEN_SECRET: 'secret-value-at-least-16-chars' },
      'room-alpha',
    );

    // Viewer denial
    const denied = room.applyStudioOperation(makeOp({ opId: 'op-viewer', role: 'viewer' }));
    expect(denied.ok).toBe(false);
    expect(denied.status).toBe('denied');
    expect(denied.code).toBe('READ_ONLY');

    // Old client protocol / document version rejection
    const oldProto = room.applyStudioOperation(
      makeOp({ opId: 'op-old-proto', protocolVersion: 1 }),
    );
    expect(oldProto.ok).toBe(false);
    expect(oldProto.status).toBe('upgrade_required');
    expect(oldProto.code).toBe('UPGRADE_REQUIRED');

    const oldDoc = room.applyStudioOperation(
      makeOp({ opId: 'op-old-doc', documentVersion: 3 }),
    );
    expect(oldDoc.ok).toBe(false);
    expect(oldDoc.status).toBe('upgrade_required');
    expect(oldDoc.code).toBe('UPGRADE_REQUIRED');

    // Transient preview does not bump revision or write to SQLite
    const writesBeforePreview = doState.sql.writeCount;
    const preview = room.applyStudioOperation(
      makeOp({ opId: 'op-preview', kind: 'preview', preview: true }),
    );
    expect(preview.ok).toBe(true);
    expect(preview.status).toBe('preview');
    expect(preview.revision).toBe(0);
    expect(doState.sql.writeCount).toBe(writesBeforePreview);

    // Sequential commit + retry deduplication on reconnect
    const first = room.applyStudioOperation(makeOp({ opId: 'op-commit-1', baseRevision: 0 }));
    expect(first.ok).toBe(true);
    expect(first.status).toBe('applied');
    expect(first.revision).toBe(1);

    const replay = room.applyStudioOperation(makeOp({ opId: 'op-commit-1', baseRevision: 0 }));
    expect(replay.ok).toBe(true);
    expect(replay.deduplicated).toBe(true);
    expect(replay.revision).toBe(first.revision);

    // Conflict at stale revision preserves local copy without overwriting server state
    const conflict = room.applyStudioOperation(
      makeOp({
        opId: 'op-stale-b',
        peerId: 'editor-b',
        baseRevision: 0,
        payload: { id: 'path-1', points: [[0, 0, 0], [9, 9, 0]] },
      }),
    );
    expect(conflict.ok).toBe(false);
    expect(conflict.status).toBe('conflict');
    expect(conflict.code).toBe('REVISION_CONFLICT');
    expect(conflict.revision).toBe(1);
    expect(conflict.conflictCopy).toBeDefined();
    expect(conflict.conflictCopy?.targetId).toBe('path-1');
    expect(conflict.conflictCopy?.localPayload).toEqual({
      id: 'path-1',
      points: [[0, 0, 0], [9, 9, 0]],
    });
  });

  it('enforces room-scoped private asset references for snapshots and operations', () => {
    const doState = new FakeDoState();
    const room = new GuratCollabRoom(
      doState,
      { COLLAB_ROOMS: {} as never, COLLAB_TOKEN_SECRET: 'secret-value-at-least-16-chars' },
      'room-alpha',
    );

    // Viewer cannot upload assets
    const viewerUpload = room.putRoomAsset('room-alpha', 'viewer', {
      assetId: 'tile-1',
      mimeType: 'image/png',
      dataBase64: 'AQID',
    });
    expect(viewerUpload.ok).toBe(false);
    expect(viewerUpload.code).toBe('READ_ONLY');

    // Editor uploads private asset scoped to room-alpha
    const uploaded = room.putRoomAsset('room-alpha', 'editor', {
      assetId: 'tile-1',
      mimeType: 'image/png',
      dataBase64: 'AQID',
    });
    expect(uploaded.ok).toBe(true);
    expect(uploaded.assetRef?.roomId).toBe('room-alpha');

    // Viewer in the same room can read, other rooms cannot
    expect(room.getRoomAsset('room-alpha', 'tile-1').ok).toBe(true);
    const foreign = room.getRoomAsset('room-other', 'tile-1');
    expect(foreign.ok).toBe(false);
    expect(foreign.code).toBe('ASSET_ACCESS_DENIED');

    // Operation referencing foreign room asset is rejected
    const badAssetOp = room.applyStudioOperation(
      makeOp({
        opId: 'op-bad-asset',
        kind: 'pixel:tile',
        targetId: 'stroke-1:tile-0',
        assetRefs: [
          { assetId: 'tile-1', roomId: 'room-other', mimeType: 'image/png', byteLength: 3 },
        ],
      }),
    );
    expect(badAssetOp.ok).toBe(false);
    expect(badAssetOp.code).toBe('ASSET_ACCESS_DENIED');

    // Operation referencing valid private asset in this room succeeds
    const goodAssetOp = room.applyStudioOperation(
      makeOp({
        opId: 'op-good-asset',
        kind: 'pixel:tile',
        targetId: 'stroke-1:tile-0',
        assetRefs: [uploaded.assetRef!],
      }),
    );
    expect(goodAssetOp.ok).toBe(true);
    expect(goodAssetOp.revision).toBe(1);
  });

  it('allows local undo on untouched objects after remote edits and blocks clobbering newer remote revisions', () => {
    const history = new CommandHistory(50);
    const state: Record<string, string> = { a: 'v0', b: 'v0' };

    history.execute({
      label: 'Edit A',
      actorId: 'editor-a',
      targetId: 'a',
      baseRevision: 0,
      resultRevision: 1,
      execute: () => {
        state.a = 'v1-local';
      },
      undo: () => {
        state.a = 'v0';
      },
    });

    // Remote edits B -> local undo of A still succeeds cleanly
    history.recordRemoteRevision('b', 1);
    state.b = 'v1-remote';
    const okUndo = history.undoLocal('editor-a');
    expect(okUndo.undone).toBe(true);
    expect(state.a).toBe('v0');
    expect(state.b).toBe('v1-remote');

    // Re-apply A (rev 0 -> 1), then remote also edits A (rev 1 -> 2)
    expect(history.redo()).toBe(true);
    expect(state.a).toBe('v1-local');
    history.recordRemoteRevision('a', 2);
    state.a = 'v2-remote';

    // Local undo must NOT clobber remote rev 2
    const blocked = history.undoLocal('editor-a');
    expect(blocked.undone).toBe(false);
    expect(blocked.reason).toBe('revision_mismatch');
    expect(state.a).toBe('v2-remote');
  });

  it('replays unacknowledged studio operations on reconnect with the same opId and preserves conflict copies for rebase', () => {
    vi.useFakeTimers();
    const sockets: MockClientSocket[] = [];
    const onConflict = vi.fn();
    const onAck = vi.fn();

    const client = new CollabClient(
      {
        onStateChange: vi.fn(),
        onWelcomeSnapshot: vi.fn(),
        onRemoteLiveStroke: vi.fn(),
        onRemoteStrokeUpsert: vi.fn(),
        onRemoteStrokeDelete: vi.fn(),
        onRemoteFillUpsert: vi.fn(),
        onRemoteFillDelete: vi.fn(),
        onRemoteScenePatch: vi.fn(),
        onFollowCamera: vi.fn(),
        onStudioConflict: onConflict,
        onStudioAck: onAck,
      },
      {
        webSocketFactory: () => {
          const s = new MockClientSocket();
          sockets.push(s);
          return s;
        },
        reconnectBaseDelayMs: 50,
      },
    );

    client.connect({
      roomId: 'room-alpha',
      projectName: 'Studio Test',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://example.test/ws',
      token: 'tok',
      self: {
        peerId: 'editor-a',
        userId: 'u1',
        displayName: 'Editor A',
        username: 'a',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
      },
      requiresLoginToEdit: false,
    });

    sockets[0].open();
    sockets[0].receive({
      type: 'room:welcome',
      roomId: 'room-alpha',
      self: {
        peerId: 'editor-a',
        userId: 'u1',
        displayName: 'Editor A',
        username: 'a',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
      },
      peers: [],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
    });

    const sentOp = client.sendStudioOperation({
      opId: 'retry-op-42',
      kind: 'comic:page',
      targetId: 'page-1',
      payload: { panelCount: 3 },
    });
    expect(sentOp?.opId).toBe('retry-op-42');
    expect(sockets[0].sent.some((m) => m.type === 'studio:op')).toBe(true);

    // Drop socket before ack arrives -> reconnect replays exact same opId
    sockets[0].close(1006, 'network drop');
    vi.advanceTimersByTime(60);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    sockets[1].receive({
      type: 'room:welcome',
      roomId: 'room-alpha',
      self: {
        peerId: 'editor-a',
        userId: 'u1',
        displayName: 'Editor A',
        username: 'a',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
      },
      peers: [],
      seq: 1,
      snapshotJson: null,
      chatHistory: [],
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
    });

    const replayed = sockets[1].sent.find((m) => m.type === 'studio:op') as
      | { op: StudioOperation }
      | undefined;
    expect(replayed?.op.opId).toBe('retry-op-42');

    // Simulate server returning conflict copy
    sockets[1].receive({
      type: 'studio:conflict',
      result: {
        ok: false,
        status: 'conflict',
        code: 'REVISION_CONFLICT',
        opId: 'retry-op-42',
        targetId: 'page-1',
        revision: 2,
        seq: 2,
        conflictCopy: {
          copyId: 'conflict-retry-op-42',
          opId: 'retry-op-42',
          targetId: 'page-1',
          kind: 'comic:page',
          localPayload: { panelCount: 3 },
          serverRevision: 2,
          createdAt: Date.now(),
        },
      },
    });

    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(client.getConflictCopies()).toHaveLength(1);

    // Reapply conflict copy onto latest server revision 2
    const rebased = client.reapplyConflictCopy('conflict-retry-op-42');
    expect(rebased?.baseRevision).toBe(2);
    expect(rebased?.opId).not.toBe('retry-op-42');
    expect(client.getConflictCopies()).toHaveLength(0);

    client.disconnect();
    vi.useRealTimers();
  });

  it('enforces two-editor + viewer WebSocket studio ops, upgrade checks, preview relay, and private asset fetch', async () => {
    const doState = new FakeDoState();
    const room = new GuratCollabRoom(
      doState,
      { COLLAB_ROOMS: {} as never, COLLAB_TOKEN_SECRET: 'secret-value-at-least-16-chars' },
      'room-alpha',
    );

    const editorA = new FakeServerSocket();
    editorA.serializeAttachment({
      peerId: 'editor-a',
      userId: 'u-a',
      displayName: 'Editor A',
      username: 'ea',
      color: '#38bdf8',
      role: 'editor',
      isHost: true,
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
    });
    const editorB = new FakeServerSocket();
    editorB.serializeAttachment({
      peerId: 'editor-b',
      userId: 'u-b',
      displayName: 'Editor B',
      username: 'eb',
      color: '#f43f5e',
      role: 'editor',
      isHost: false,
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
    });
    const viewer = new FakeServerSocket();
    viewer.serializeAttachment({
      peerId: 'viewer-1',
      userId: null,
      displayName: 'Guest Viewer',
      username: null,
      color: '#a3e635',
      role: 'viewer',
      isHost: false,
      protocolVersion: STUDIO_PROTOCOL_VERSION,
      documentVersion: STUDIO_DOCUMENT_VERSION,
    });
    const oldClient = new FakeServerSocket();
    oldClient.serializeAttachment({
      peerId: 'old-editor',
      userId: 'u-old',
      displayName: 'Old App',
      username: 'old',
      color: '#f59e0b',
      role: 'editor',
      isHost: false,
      protocolVersion: 1,
      documentVersion: 3,
    });

    doState.acceptWebSocket(editorA);
    doState.acceptWebSocket(editorB);
    doState.acceptWebSocket(viewer);
    doState.acceptWebSocket(oldClient);

    // Viewer cannot mutate via studio:op
    await room.webSocketMessage(
      viewer,
      JSON.stringify({
        type: 'studio:op',
        op: makeOp({ opId: 'v-op', targetId: 'path-9', baseRevision: 0 }),
      }),
    );
    expect(viewer.sent.at(-1)).toMatchObject({ type: 'error', code: 'READ_ONLY' });

    // Old client cannot mutate even with editor role
    await room.webSocketMessage(
      oldClient,
      JSON.stringify({
        type: 'studio:op',
        op: makeOp({
          opId: 'old-op',
          targetId: 'path-9',
          baseRevision: 0,
          protocolVersion: 1,
          documentVersion: 3,
        }),
      }),
    );
    expect(oldClient.sent.at(-1)).toMatchObject({ type: 'error', code: 'UPGRADE_REQUIRED' });

    // Editor A uploads private asset; viewer in same room can fetch it
    await room.webSocketMessage(
      editorA,
      JSON.stringify({
        type: 'asset:put',
        assetId: 'comic-img-1',
        mimeType: 'image/png',
        dataBase64: 'iVBORw0K',
      }),
    );
    expect(editorA.sent.at(-1)).toMatchObject({
      type: 'asset:ack',
      assetRef: { assetId: 'comic-img-1', roomId: 'room-alpha' },
    });

    await room.webSocketMessage(
      viewer,
      JSON.stringify({ type: 'asset:get', roomId: 'room-alpha', assetId: 'comic-img-1' }),
    );
    expect(viewer.sent.at(-1)).toMatchObject({
      type: 'asset:data',
      dataBase64: 'iVBORw0K',
    });

    // Editor A relays transient preview -> broadcast to B and viewer, zero SQLite writes
    const writesBefore = doState.sql.writeCount;
    await room.webSocketMessage(
      editorA,
      JSON.stringify({
        type: 'studio:op',
        op: makeOp({ opId: 'prev-1', kind: 'preview', preview: true, targetId: 'path-9' }),
      }),
    );
    expect(doState.sql.writeCount).toBe(writesBefore);
    expect(editorB.sent.at(-1)).toMatchObject({ type: 'studio:preview', peerId: 'editor-a' });
    expect(viewer.sent.at(-1)).toMatchObject({ type: 'studio:preview', peerId: 'editor-a' });

    // Editor A commits -> ack to A, sequential broadcast to B and viewer
    await room.webSocketMessage(
      editorA,
      JSON.stringify({
        type: 'studio:op',
        op: makeOp({ opId: 'commit-9', targetId: 'path-9', baseRevision: 0 }),
      }),
    );
    expect(editorA.sent.at(-1)).toMatchObject({
      type: 'studio:ack',
      result: { ok: true, revision: 1, deduplicated: false },
    });
    expect(editorB.sent.at(-1)).toMatchObject({
      type: 'studio:op',
      peerId: 'editor-a',
      revision: 1,
    });

    // Editor B submits stale edit against revision 0 -> receives studio:conflict copy
    await room.webSocketMessage(
      editorB,
      JSON.stringify({
        type: 'studio:op',
        op: makeOp({ opId: 'stale-9', targetId: 'path-9', baseRevision: 0 }),
      }),
    );
    expect(editorB.sent.at(-1)).toMatchObject({
      type: 'studio:conflict',
      result: { ok: false, status: 'conflict', code: 'REVISION_CONFLICT', revision: 1 },
    });
  });
});
