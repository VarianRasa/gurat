// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import {
  generateCollabRoomId,
  pickCollaboratorColor,
  resolveCollabWsUrl,
  signCollabToken,
  verifyCollabToken,
  type CollabTokenPayload,
} from '../../functions/api/_lib/collab.ts';
import type {
  CollabRoomRow,
  D1Database,
  D1PreparedStatement,
  D1Result,
  PagesEnv,
} from '../../functions/api/_lib/types.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import {
  onRequestDelete as collabRoomsDelete,
  onRequestPost as collabRoomsPost,
} from '../../functions/api/collab/rooms.ts';
import { onRequestPost as collabTokenPost } from '../../functions/api/collab/token.ts';
import workerDefault, {
  GuratCollabRoom,
  type DurableObjectStateLike,
  type HibernationWebSocket,
  type SqlStorageCursorLike,
  type SqlStorageLike,
} from '../../workers/collab/src/index.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
  MockD1Database,
} from './_helpers/mockEnv.ts';

const TEST_COLLAB_SECRET = 'gurat-test-collab-hmac-secret-32bytes!';

/**
 * Wraps MockD1Database to add `collab_rooms` SQL support without modifying shared test helpers.
 */
class CollabAwareMockD1 implements D1Database {
  readonly collabRooms: CollabRoomRow[] = [];

  constructor(readonly base: MockD1Database) {}

  prepare(query: string): D1PreparedStatement {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (!normalized.includes('collab_rooms')) {
      return this.base.prepare(query);
    }

    const self = this;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const res = await self.executeCollabSql<T>(normalized, values);
        const row = res.results[0] ?? null;
        if (row === null) return null;
        if (column !== undefined) {
          return ((row as Record<string, unknown>)[column] ?? null) as T | null;
        }
        return row;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return self.executeCollabSql<T>(normalized, values);
      },
      async run(): Promise<D1Result> {
        return self.executeCollabSql(normalized, values);
      },
    });
    return makeStatement([]);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const stmt of statements) {
      out.push((await stmt.all<T>()) as D1Result<T>);
    }
    return out;
  }

  private async executeCollabSql<T = Record<string, unknown>>(
    sql: string,
    args: unknown[],
  ): Promise<D1Result<T>> {
    if (sql.startsWith('INSERT INTO collab_rooms')) {
      const [id, host_user_id, project_name, created_at, updated_at, expires_at] = args as [
        string,
        string,
        string,
        number,
        number,
        number,
      ];
      this.collabRooms.push({
        id,
        host_user_id,
        project_name,
        is_active: 1,
        created_at,
        updated_at,
        expires_at,
      });
      return { results: [], success: true, meta: { changes: 1 } };
    }

    if (sql.includes('FROM collab_rooms WHERE id = ? AND is_active = 1 AND expires_at > ?')) {
      const [id, currentSec] = args as [string, number];
      const found = this.collabRooms.find(
        (r) => r.id === id && r.is_active === 1 && r.expires_at > currentSec,
      );
      return {
        results: found ? [{ ...found } as unknown as T] : [],
        success: true,
        meta: { changes: 0 },
      };
    }

    if (sql.includes('FROM collab_rooms WHERE id = ?')) {
      const [id] = args as [string];
      const found = this.collabRooms.find((r) => r.id === id);
      return {
        results: found ? [{ ...found } as unknown as T] : [],
        success: true,
        meta: { changes: 0 },
      };
    }

    if (sql.startsWith('UPDATE collab_rooms SET is_active = 0')) {
      const [updated_at, id, host_user_id] = args as [number, string, string];
      const room = this.collabRooms.find((r) => r.id === id && r.host_user_id === host_user_id);
      if (room) {
        room.is_active = 0;
        room.updated_at = updated_at;
        return { results: [], success: true, meta: { changes: 1 } };
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    throw new Error(`Unhandled collab_rooms SQL query: ${sql}`);
  }
}

function createCollabTestEnv(overrides: Partial<PagesEnv> = {}): {
  env: PagesEnv;
  db: CollabAwareMockD1;
} {
  const { env: baseEnv, db: baseDb } = createTestEnv({
    COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    COLLAB_WORKER_URL: 'https://gurat-collab.example.workers.dev',
    ...overrides,
  });
  const db = new CollabAwareMockD1(baseDb);
  const env: PagesEnv = {
    ...baseEnv,
    DB: db,
  };
  return { env, db };
}

async function registerTestUser(
  env: PagesEnv,
  email: string,
  username: string,
  displayName: string,
): Promise<{ cookie: string; userId: string }> {
  const resp = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email,
      username,
      displayName,
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(resp.status).toBe(201);
  const cookie = extractCookiePair(resp, 'gurat_session');
  const data = (await resp.json()) as { user: { id: string } };
  return { cookie, userId: data.user.id };
}

/**
 * In-memory SQLite stub for testing GuratCollabRoom Durable Object directly.
 */
class MockDoSqlStorage implements SqlStorageLike {
  roomState: { id: number; seq: number; snapshot_json: string | null; updated_at: number } | null =
    null;
  chatRows: Array<{
    rowid: number;
    id: string;
    peer_id: string;
    display_name: string;
    color: string;
    role: 'editor' | 'viewer';
    text: string;
    created_at: number;
  }> = [];
  private nextRowId = 1;
  writeCount = 0;

  exec<T = Record<string, unknown>>(
    rawQuery: string,
    ...bindings: unknown[]
  ): SqlStorageCursorLike<T> {
    const sql = rawQuery.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('CREATE TABLE IF NOT EXISTS')) {
      return { toArray: () => [] };
    }

    if (sql.startsWith('SELECT seq, snapshot_json FROM room_state')) {
      const rows = this.roomState
        ? [{ seq: this.roomState.seq, snapshot_json: this.roomState.snapshot_json }]
        : [];
      return { toArray: () => rows as unknown as T[] };
    }

    if (sql.startsWith('INSERT INTO room_state')) {
      this.writeCount += 1;
      const [id, seq, snapshot_json, updated_at] = bindings as [
        number,
        number,
        string | null,
        number,
      ];
      this.roomState = { id, seq, snapshot_json, updated_at };
      return { toArray: () => [] };
    }

    if (sql.startsWith('SELECT id, peer_id, display_name, color, role, text, created_at FROM room_chat')) {
      const limit = (bindings[0] as number | undefined) ?? 80;
      const sorted = [...this.chatRows].sort(
        (a, b) => b.created_at - a.created_at || b.rowid - a.rowid,
      );
      const sliced = sorted.slice(0, limit).map(({ rowid: _omit, ...rest }) => {
        void _omit;
        return rest;
      });
      return { toArray: () => sliced as unknown as T[] };
    }

    if (sql.startsWith('INSERT INTO room_chat')) {
      this.writeCount += 1;
      const [id, peer_id, display_name, color, role, text, created_at] = bindings as [
        string,
        string,
        string,
        string,
        'editor' | 'viewer',
        string,
        number,
      ];
      this.chatRows.push({
        rowid: this.nextRowId++,
        id,
        peer_id,
        display_name,
        color,
        role,
        text,
        created_at,
      });
      return { toArray: () => [] };
    }

    if (sql.startsWith('DELETE FROM room_chat WHERE id NOT IN')) {
      this.writeCount += 1;
      const limit = (bindings[0] as number | undefined) ?? 80;
      const keepIds = new Set(
        [...this.chatRows]
          .sort((a, b) => b.created_at - a.created_at || b.rowid - a.rowid)
          .slice(0, limit)
          .map((r) => r.id),
      );
      this.chatRows = this.chatRows.filter((r) => keepIds.has(r.id));
      return { toArray: () => [] };
    }

    throw new Error(`Unhandled mock DO SQLite query: ${sql}`);
  }
}

class MockHibernationSocket implements HibernationWebSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  closed = false;
  closeCode: number | undefined;
  closeReason: string | undefined;
  private attachment: unknown = null;

  send(message: string | ArrayBuffer | ArrayBufferView): void {
    if (this.closed) {
      throw new Error('Cannot send on closed socket');
    }
    const text =
      typeof message === 'string'
        ? message
        : new TextDecoder().decode(
            message instanceof ArrayBuffer ? new Uint8Array(message) : message,
          );
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.closeCode = code;
    this.closeReason = reason;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

class MockDurableObjectState implements DurableObjectStateLike {
  readonly sql = new MockDoSqlStorage();
  readonly storage = { sql: this.sql };
  readonly sockets: MockHibernationSocket[] = [];

  acceptWebSocket(ws: HibernationWebSocket): void {
    this.sockets.push(ws as MockHibernationSocket);
  }

  getWebSockets(): HibernationWebSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}

const originalWebSocketPair = (globalThis as Record<string, unknown>).WebSocketPair;

afterEach(() => {
  if (originalWebSocketPair === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocketPair;
  } else {
    (globalThis as Record<string, unknown>).WebSocketPair = originalWebSocketPair;
  }
});

function installMockWebSocketPair(): { pairs: Array<[MockHibernationSocket, MockHibernationSocket]> } {
  const pairs: Array<[MockHibernationSocket, MockHibernationSocket]> = [];
  (globalThis as Record<string, unknown>).WebSocketPair = class {
    0: MockHibernationSocket;
    1: MockHibernationSocket;
    constructor() {
      const client = new MockHibernationSocket();
      const server = new MockHibernationSocket();
      this[0] = client;
      this[1] = server;
      pairs.push([client, server]);
    }
  };
  return { pairs };
}

describe('Collab Token Signing & Helpers', () => {
  it('signs and verifies valid tokens and rejects tampered, wrong-secret, expired, or guest-editor tokens', async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload: CollabTokenPayload = {
      roomId: generateCollabRoomId(),
      peerId: 'peer-host-1',
      userId: 'user-1',
      displayName: 'Nadia',
      username: 'nadia3d',
      color: pickCollaboratorColor('user-1'),
      role: 'editor',
      isHost: true,
      iat: now,
      exp: now + 3600,
    };

    const token = await signCollabToken(payload, TEST_COLLAB_SECRET);
    const verified = await verifyCollabToken(token, TEST_COLLAB_SECRET, now + 10);
    expect(verified).toEqual(payload);

    // Tampered payload rejected
    const [rawPayload, rawSig] = token.split('.');
    const tamperedPayload = `${rawPayload.slice(0, -1)}${rawPayload.endsWith('A') ? 'B' : 'A'}`;
    expect(await verifyCollabToken(`${tamperedPayload}.${rawSig}`, TEST_COLLAB_SECRET, now + 10)).toBeNull();

    // Wrong secret rejected
    expect(await verifyCollabToken(token, 'completely-different-secret-32b!', now + 10)).toBeNull();

    // Expired token rejected
    expect(await verifyCollabToken(token, TEST_COLLAB_SECRET, now + 3601)).toBeNull();

    // Guest claiming editor role rejected even with valid HMAC
    const forgedGuestEditor = await signCollabToken(
      {
        ...payload,
        userId: null,
        username: null,
        role: 'editor',
        isHost: false,
      },
      TEST_COLLAB_SECRET,
    );
    expect(await verifyCollabToken(forgedGuestEditor, TEST_COLLAB_SECRET, now + 10)).toBeNull();

    // WS URL resolution normalizes https -> wss and appends /ws
    const req = new Request('https://gurat.pages.dev/api/collab/rooms');
    expect(
      resolveCollabWsUrl({ COLLAB_WORKER_URL: 'https://gurat-collab.example.workers.dev' }, req),
    ).toBe('wss://gurat-collab.example.workers.dev/ws');
    expect(
      resolveCollabWsUrl({ COLLAB_WORKER_URL: 'http://127.0.0.1:8787/ws' }, req),
    ).toBe('ws://127.0.0.1:8787/ws');
  });
});

describe('Pages Collab Endpoints (/api/collab/rooms & /api/collab/token)', () => {
  it('blocks guest room creation with 401, allows logged-in host with 200, and prevents IDOR on DELETE', async () => {
    const { env, db } = createCollabTestEnv();

    // Guest cannot create a room
    const guestResp = await collabRoomsPost({
      request: makeJsonRequest('/api/collab/rooms', 'POST', { projectName: 'Unauthorized' }),
      env,
      params: {},
    });
    expect(guestResp.status).toBe(401);

    // Register host and another user
    const host = await registerTestUser(env, 'host@example.com', 'host_artist', 'Host Artist');
    const other = await registerTestUser(env, 'other@example.com', 'other_artist', 'Other Artist');

    // Logged-in host creates a room
    const createResp = await collabRoomsPost({
      request: makeJsonRequest(
        '/api/collab/rooms',
        'POST',
        { projectName: 'Neon Dragon Rig' },
        { cookie: host.cookie },
      ),
      env,
      params: {},
    });
    expect(createResp.status).toBe(200);
    const created = (await createResp.json()) as {
      roomId: string;
      projectName: string;
      shareUrl: string;
      viewerUrl: string;
      wsUrl: string;
      token: string;
      peer: { role: string; isHost: boolean; userId: string; username: string };
    };
    expect(created.projectName).toBe('Neon Dragon Rig');
    expect(created.shareUrl).toContain(`?collab=${created.roomId}`);
    expect(created.viewerUrl).toContain(`?collab=${created.roomId}&mode=view`);
    expect(created.wsUrl).toBe('wss://gurat-collab.example.workers.dev/ws');
    expect(created.peer.role).toBe('editor');
    expect(created.peer.isHost).toBe(true);
    expect(created.peer.userId).toBe(host.userId);
    expect(db.collabRooms).toHaveLength(1);

    const verifiedHostToken = await verifyCollabToken(created.token, TEST_COLLAB_SECRET);
    expect(verifiedHostToken?.roomId).toBe(created.roomId);
    expect(verifiedHostToken?.role).toBe('editor');
    expect(verifiedHostToken?.isHost).toBe(true);

    // IDOR check: another logged-in user cannot delete host's room
    const idorResp = await collabRoomsDelete({
      request: makeJsonRequest(
        `/api/collab/rooms?roomId=${encodeURIComponent(created.roomId)}`,
        'DELETE',
        undefined,
        { cookie: other.cookie },
      ),
      env,
      params: {},
    });
    expect(idorResp.status).toBe(403);
    expect(db.collabRooms[0].is_active).toBe(1);

    // Host can delete/close their own room
    const deleteResp = await collabRoomsDelete({
      request: makeJsonRequest(
        '/api/collab/rooms',
        'DELETE',
        { roomId: created.roomId },
        { cookie: host.cookie },
      ),
      env,
      params: {},
    });
    expect(deleteResp.status).toBe(200);
    expect(db.collabRooms[0].is_active).toBe(0);

    // Subsequent token join on ended room returns 404
    const endedJoinResp = await collabTokenPost({
      request: makeJsonRequest(
        '/api/collab/token',
        'POST',
        { roomId: created.roomId, requestedMode: 'edit' },
        { cookie: other.cookie },
      ),
      env,
      params: {},
    });
    expect(endedJoinResp.status).toBe(404);
  });

  it('enforces editor vs viewer roles strictly on POST /api/collab/token', async () => {
    const { env } = createCollabTestEnv();
    const host = await registerTestUser(env, 'host2@example.com', 'host_two', 'Host Two');
    const artist = await registerTestUser(env, 'artist2@example.com', 'artist_two', 'Artist Two');

    const createResp = await collabRoomsPost({
      request: makeJsonRequest(
        '/api/collab/rooms',
        'POST',
        { projectName: 'Sculpt Jam' },
        { cookie: host.cookie },
      ),
      env,
      params: {},
    });
    expect(createResp.status).toBe(200);
    const { roomId } = (await createResp.json()) as { roomId: string };

    // 1. Logged-in user requesting edit -> role: 'editor', isHost: false
    const editorResp = await collabTokenPost({
      request: makeJsonRequest(
        '/api/collab/token',
        'POST',
        { roomId, requestedMode: 'edit' },
        { cookie: artist.cookie },
      ),
      env,
      params: {},
    });
    expect(editorResp.status).toBe(200);
    const editorData = (await editorResp.json()) as {
      token: string;
      requiresLoginToEdit: boolean;
      peer: { role: string; isHost: boolean; userId: string | null; username: string | null };
    };
    expect(editorData.peer.role).toBe('editor');
    expect(editorData.peer.isHost).toBe(false);
    expect(editorData.peer.userId).toBe(artist.userId);
    expect(editorData.peer.username).toBe('artist_two');
    expect(editorData.requiresLoginToEdit).toBe(false);

    // 2. Logged-in user requesting view -> role: 'viewer'
    const loggedViewerResp = await collabTokenPost({
      request: makeJsonRequest(
        '/api/collab/token',
        'POST',
        { roomId, requestedMode: 'view' },
        { cookie: artist.cookie },
      ),
      env,
      params: {},
    });
    expect(loggedViewerResp.status).toBe(200);
    const loggedViewerData = (await loggedViewerResp.json()) as {
      requiresLoginToEdit: boolean;
      peer: { role: string; isHost: boolean };
    };
    expect(loggedViewerData.peer.role).toBe('viewer');
    expect(loggedViewerData.peer.isHost).toBe(false);
    expect(loggedViewerData.requiresLoginToEdit).toBe(false);

    // 3. Unauthenticated guest requesting edit -> strictly forced to 'viewer' + requiresLoginToEdit: true
    const guestEditResp = await collabTokenPost({
      request: makeJsonRequest('/api/collab/token', 'POST', {
        roomId,
        requestedMode: 'edit',
        guestName: 'Curious Observer',
      }),
      env,
      params: {},
    });
    expect(guestEditResp.status).toBe(200);
    const guestEditData = (await guestEditResp.json()) as {
      token: string;
      requiresLoginToEdit: boolean;
      peer: { role: string; isHost: boolean; userId: string | null; displayName: string };
    };
    expect(guestEditData.peer.role).toBe('viewer');
    expect(guestEditData.peer.isHost).toBe(false);
    expect(guestEditData.peer.userId).toBeNull();
    expect(guestEditData.peer.displayName).toBe('Curious Observer');
    expect(guestEditData.requiresLoginToEdit).toBe(true);

    const verifiedGuestToken = await verifyCollabToken(guestEditData.token, TEST_COLLAB_SECRET);
    expect(verifiedGuestToken?.role).toBe('viewer');
    expect(verifiedGuestToken?.userId).toBeNull();
  });
});

describe('GuratCollabRoom Durable Object (WebSocket Hibernation + SQLite)', () => {
  it('routes /health and /ws via worker entrypoint and enforces room token verification', async () => {
    const healthResp = await workerDefault.fetch(
      new Request('https://gurat-collab.example.workers.dev/health'),
      {
        COLLAB_ROOMS: {
          idFromName: () => 'id',
          get: () => ({ fetch: async () => new Response('ok') }),
        },
        COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
      },
    );
    expect(healthResp.status).toBe(200);
    expect(await healthResp.json()).toEqual({ ok: true, service: 'gurat-collab' });

    const doState = new MockDurableObjectState();
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => 'id',
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    });

    const badTokenResp = await room.fetch(
      new Request('https://gurat-collab.example.workers.dev/ws?room=RoomAbc123&token=invalid.sig', {
        headers: { Upgrade: 'websocket' },
      }),
    );
    expect(badTokenResp.status).toBe(401);
  });

  it('broadcasts editor strokes, blocks viewer edits with READ_ONLY, answers ping with 0 SQLite writes, and persists snapshots + chat for new joiners', async () => {
    const { pairs } = installMockWebSocketPair();
    const doState = new MockDurableObjectState();
    const roomId = 'RoomAlpha1234';
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => roomId,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    });

    const now = Math.floor(Date.now() / 1000);
    const editorToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-editor',
        userId: 'user-editor',
        displayName: 'Editor Alice',
        username: 'alice',
        color: '#FF6B6B',
        role: 'editor',
        isHost: true,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );
    const viewerToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-viewer',
        userId: null,
        displayName: 'Guest Viewer',
        username: null,
        color: '#4ECDC4',
        role: 'viewer',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );

    // 1. Editor joins
    const editorJoin = await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${editorToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    expect(editorJoin.status).toBe(101);
    const editorSocket = pairs[0][1];
    expect(editorSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      roomId,
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });

    // 2. Viewer joins -> receives welcome with editor in peers; editor receives peer:join
    const viewerJoin = await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${viewerToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    expect(viewerJoin.status).toBe(101);
    const viewerSocket = pairs[1][1];
    expect(viewerSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      roomId,
      peers: [expect.objectContaining({ peerId: 'peer-editor', role: 'editor' })],
    });
    expect(editorSocket.sent[1]).toMatchObject({
      type: 'peer:join',
      peer: expect.objectContaining({ peerId: 'peer-viewer', role: 'viewer' }),
    });

    // Clear initial messages
    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;

    // 3. Ping -> immediate pong with 0 SQLite writes
    const writesBeforePing = doState.sql.writeCount;
    await room.webSocketMessage(viewerSocket, JSON.stringify({ type: 'ping', ts: 12345 }));
    expect(doState.sql.writeCount).toBe(writesBeforePing);
    expect(viewerSocket.sent[0]).toMatchObject({ type: 'pong', ts: 12345 });
    expect(typeof viewerSocket.sent[0].serverTs).toBe('number');
    viewerSocket.sent.length = 0;

    // 4. Editor sends stroke:live and stroke:upsert -> broadcast to viewer (not echoed to editor)
    await room.webSocketMessage(
      editorSocket,
      JSON.stringify({
        type: 'stroke:live',
        strokeId: 's-1',
        points: [[0, 1, 2]],
      }),
    );
    expect(doState.sql.writeCount).toBe(writesBeforePing);
    expect(editorSocket.sent).toHaveLength(0);
    expect(viewerSocket.sent[0]).toMatchObject({
      type: 'stroke:live',
      peerId: 'peer-editor',
      strokeId: 's-1',
    });

    await room.webSocketMessage(
      editorSocket,
      JSON.stringify({
        type: 'stroke:upsert',
        stroke: { id: 's-1', points: [[0, 1, 2]] },
      }),
    );
    expect(viewerSocket.sent[1]).toMatchObject({
      type: 'stroke:upsert',
      peerId: 'peer-editor',
      seq: 1,
    });
    viewerSocket.sent.length = 0;

    // 5. Viewer attempts stroke:live and stroke:upsert -> rejected with READ_ONLY, NEVER broadcast!
    await room.webSocketMessage(
      viewerSocket,
      JSON.stringify({ type: 'stroke:live', strokeId: 's-bad' }),
    );
    await room.webSocketMessage(
      viewerSocket,
      JSON.stringify({ type: 'stroke:upsert', stroke: { id: 's-bad' } }),
    );
    expect(editorSocket.sent).toHaveLength(0);
    expect(viewerSocket.sent).toHaveLength(2);
    expect(viewerSocket.sent[0]).toEqual({
      type: 'error',
      code: 'READ_ONLY',
      message: 'Sign in with a Gurat account to draw.',
    });
    expect(viewerSocket.sent[1]).toEqual({
      type: 'error',
      code: 'READ_ONLY',
      message: 'Sign in with a Gurat account to draw.',
    });
    viewerSocket.sent.length = 0;

    // 6. Editor saves sync:snapshot + sends chat:send -> persisted in SQLite & delivered on late join
    const snapshotJson = JSON.stringify({ version: 1, strokes: [{ id: 's-1' }] });
    await room.webSocketMessage(
      editorSocket,
      JSON.stringify({ type: 'sync:snapshot', snapshotJson }),
    );
    expect(editorSocket.sent[0]).toEqual({ type: 'sync:ack', seq: 2 });

    await room.webSocketMessage(
      editorSocket,
      JSON.stringify({ type: 'chat:send', text: '  Welcome to the 3D jam!  ' }),
    );
    expect(editorSocket.sent[1]).toMatchObject({
      type: 'chat:msg',
      message: {
        peerId: 'peer-editor',
        displayName: 'Editor Alice',
        text: 'Welcome to the 3D jam!',
      },
    });
    expect(viewerSocket.sent[0]).toMatchObject({
      type: 'sync:snapshot',
      peerId: 'peer-editor',
      seq: 2,
      snapshotJson,
    });
    expect(viewerSocket.sent[1]).toMatchObject({
      type: 'chat:msg',
      message: {
        peerId: 'peer-editor',
        text: 'Welcome to the 3D jam!',
      },
    });

    // 7. Third peer joins late -> gets persisted snapshotJson, seq, and chatHistory inside room:welcome
    const lateToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-late',
        userId: 'user-late',
        displayName: 'Late Artist',
        username: 'late_artist',
        color: '#FFD166',
        role: 'editor',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );
    const lateJoin = await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${lateToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    expect(lateJoin.status).toBe(101);
    const lateSocket = pairs[2][1];
    expect(lateSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      roomId,
      seq: 2,
      snapshotJson,
      chatHistory: [
        expect.objectContaining({
          peerId: 'peer-editor',
          displayName: 'Editor Alice',
          text: 'Welcome to the 3D jam!',
        }),
      ],
    });

    // 8. Non-host cannot close room; host closes room -> broadcasts room:closed and closes sockets
    lateSocket.sent.length = 0;
    await room.webSocketMessage(lateSocket, JSON.stringify({ type: 'room:close' }));
    expect(lateSocket.sent[0]).toMatchObject({ type: 'error', code: 'FORBIDDEN' });

    viewerSocket.sent.length = 0;
    await room.webSocketMessage(editorSocket, JSON.stringify({ type: 'room:close' }));
    expect(viewerSocket.sent[0]).toEqual({
      type: 'room:closed',
      reason: 'Host ended the session.',
    });
    expect(editorSocket.closed).toBe(true);
    expect(viewerSocket.closed).toBe(true);
    expect(lateSocket.closed).toBe(true);
  });

  it('relays nested cursor payloads with full CameraState and cameraProjection cleanly to peers with 0 SQLite writes', async () => {
    const { pairs } = installMockWebSocketPair();
    const doState = new MockDurableObjectState();
    const roomId = 'RoomCursor9988';
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => roomId,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    });

    const now = Math.floor(Date.now() / 1000);
    const aliceToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-alice',
        userId: 'user-alice',
        displayName: 'Alice',
        username: 'alice',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );
    const bobToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-bob',
        userId: null,
        displayName: 'Bob Viewer',
        username: null,
        color: '#f97316',
        role: 'viewer',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );

    await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${aliceToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${bobToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );

    const aliceSocket = pairs[0][1];
    const bobSocket = pairs[1][1];
    aliceSocket.sent.length = 0;
    bobSocket.sent.length = 0;

    const writesBefore = doState.sql.writeCount;
    const nestedCursor = {
      position: [1.5, 2.25, -3.75],
      color: '#ec4899',
      tool: 'draw',
      isDrawing: true,
      camera: {
        target: [0.5, 1.0, -0.25],
        azimuth: 0.785,
        polar: 1.047,
        distance: 8.5,
        fov: 42,
      },
      cameraProjection: 'orthographic',
    };

    await room.webSocketMessage(
      aliceSocket,
      JSON.stringify({ type: 'cursor', cursor: nestedCursor }),
    );

    expect(doState.sql.writeCount).toBe(writesBefore);
    expect(aliceSocket.sent).toHaveLength(0);
    expect(bobSocket.sent).toEqual([
      {
        type: 'cursor',
        peerId: 'peer-alice',
        cursor: nestedCursor,
      },
    ]);

    // Top-level fallback still works and drops invalid non-finite cursors
    bobSocket.sent.length = 0;
    await room.webSocketMessage(
      aliceSocket,
      JSON.stringify({
        type: 'cursor',
        position: [0, 1, 2],
        tool: 'select',
        drawing: false,
      }),
    );
    expect(bobSocket.sent).toEqual([
      {
        type: 'cursor',
        peerId: 'peer-alice',
        cursor: {
          position: [0, 1, 2],
          color: '#38bdf8',
          tool: 'select',
          isDrawing: false,
        },
      },
    ]);

    bobSocket.sent.length = 0;
    await room.webSocketMessage(
      aliceSocket,
      JSON.stringify({
        type: 'cursor',
        cursor: { position: [NaN, 1, 2], color: '#fff', tool: 'draw', isDrawing: false },
      }),
    );
    expect(bobSocket.sent).toHaveLength(0);
  });

  it('handles voice:join, voice:mute, voice:leave for editors and viewers, reflects state in room:welcome, and writes 0 SQLite rows', async () => {
    const { pairs } = installMockWebSocketPair();
    const doState = new MockDurableObjectState();
    const roomId = 'RoomVoice1234';
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => roomId,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    });

    const now = Math.floor(Date.now() / 1000);
    const editorToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-editor',
        userId: 'user-editor',
        displayName: 'Host Editor',
        username: 'host_ed',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );
    const viewerToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-viewer',
        userId: null,
        displayName: 'Guest Viewer',
        username: null,
        color: '#f97316',
        role: 'viewer',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );
    const lateToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-late',
        userId: 'user-late',
        displayName: 'Late Joiner',
        username: 'late_j',
        color: '#a855f7',
        role: 'editor',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_COLLAB_SECRET,
    );

    await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${editorToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${viewerToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );

    const editorSocket = pairs[0][1];
    const viewerSocket = pairs[1][1];

    // Initial room:welcome and peer:join include default voice fields
    expect(editorSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      self: expect.objectContaining({
        peerId: 'peer-editor',
        voiceJoined: false,
        voiceMuted: true,
      }),
    });
    expect(editorSocket.sent[1]).toMatchObject({
      type: 'peer:join',
      peer: expect.objectContaining({
        peerId: 'peer-viewer',
        voiceJoined: false,
        voiceMuted: true,
      }),
    });
    expect(viewerSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      self: expect.objectContaining({
        peerId: 'peer-viewer',
        voiceJoined: false,
        voiceMuted: true,
      }),
      peers: [
        expect.objectContaining({
          peerId: 'peer-editor',
          voiceJoined: false,
          voiceMuted: true,
        }),
      ],
    });

    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;
    const writesBefore = doState.sql.writeCount;

    // voice:mute before voice:join is ignored (no broadcast, no attachment change)
    await room.webSocketMessage(viewerSocket, JSON.stringify({ type: 'voice:mute', muted: false }));
    expect(editorSocket.sent).toHaveLength(0);
    expect(viewerSocket.sent).toHaveLength(0);

    // Viewer joins voice unmuted -> allowed for viewer role, updates attachment, broadcasts to ALL
    await room.webSocketMessage(viewerSocket, JSON.stringify({ type: 'voice:join', muted: false }));
    expect(editorSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-viewer',
      joined: true,
      muted: false,
    });
    expect(viewerSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-viewer',
      joined: true,
      muted: false,
    });
    expect(viewerSocket.deserializeAttachment()).toMatchObject({
      peerId: 'peer-viewer',
      voiceJoined: true,
      voiceMuted: false,
    });

    // Viewer still cannot draw even after joining voice
    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;
    await room.webSocketMessage(
      viewerSocket,
      JSON.stringify({ type: 'stroke:upsert', stroke: { id: 'denied-1' } }),
    );
    expect(editorSocket.sent).toHaveLength(0);
    expect(viewerSocket.sent[0]).toMatchObject({ type: 'error', code: 'READ_ONLY' });

    // Viewer mutes mic -> broadcasts updated voice:state to ALL
    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;
    await room.webSocketMessage(viewerSocket, JSON.stringify({ type: 'voice:mute', muted: true }));
    expect(editorSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-viewer',
      joined: true,
      muted: true,
    });
    expect(viewerSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-viewer',
      joined: true,
      muted: true,
    });

    // Editor joins voice unmuted
    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;
    await room.webSocketMessage(editorSocket, JSON.stringify({ type: 'voice:join', muted: false }));
    expect(editorSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-editor',
      joined: true,
      muted: false,
    });
    expect(viewerSocket.sent[0]).toEqual({
      type: 'voice:state',
      peerId: 'peer-editor',
      joined: true,
      muted: false,
    });

    // Late joiner receives persisted voiceJoined/voiceMuted inside room:welcome
    await room.fetch(
      new Request(`https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${lateToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    const lateSocket = pairs[2][1];
    expect(lateSocket.sent[0]).toMatchObject({
      type: 'room:welcome',
      peers: [
        expect.objectContaining({
          peerId: 'peer-editor',
          voiceJoined: true,
          voiceMuted: false,
        }),
        expect.objectContaining({
          peerId: 'peer-viewer',
          voiceJoined: true,
          voiceMuted: true,
        }),
      ],
    });

    // Viewer leaves voice -> resets voiceJoined=false, voiceMuted=true and broadcasts to ALL
    editorSocket.sent.length = 0;
    viewerSocket.sent.length = 0;
    lateSocket.sent.length = 0;
    await room.webSocketMessage(viewerSocket, JSON.stringify({ type: 'voice:leave' }));
    const leaveEvent = {
      type: 'voice:state',
      peerId: 'peer-viewer',
      joined: false,
      muted: true,
    };
    expect(editorSocket.sent[0]).toEqual(leaveEvent);
    expect(viewerSocket.sent[0]).toEqual(leaveEvent);
    expect(lateSocket.sent[0]).toEqual(leaveEvent);
    expect(viewerSocket.deserializeAttachment()).toMatchObject({
      peerId: 'peer-viewer',
      voiceJoined: false,
      voiceMuted: true,
    });

    // Zero SQLite writes for all voice signaling state updates
    expect(doState.sql.writeCount).toBe(writesBefore);
  });

  it('routes voice:signal strictly to targetPeerId, silently drops offline/non-voice targets, and rejects invalid or >64 KiB payloads', async () => {
    const { pairs } = installMockWebSocketPair();
    const doState = new MockDurableObjectState();
    const roomId = 'RoomSignal5678';
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => roomId,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_COLLAB_SECRET,
    });

    const now = Math.floor(Date.now() / 1000);
    const makeToken = (peerId: string, role: 'editor' | 'viewer', isHost: boolean) =>
      signCollabToken(
        {
          roomId,
          peerId,
          userId: role === 'editor' ? `user-${peerId}` : null,
          displayName: peerId,
          username: role === 'editor' ? peerId : null,
          color: '#38bdf8',
          role,
          isHost,
          iat: now,
          exp: now + 3600,
        },
        TEST_COLLAB_SECRET,
      );

    await room.fetch(
      new Request(
        `https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${await makeToken('peer-a', 'editor', true)}`,
        { headers: { Upgrade: 'websocket' } },
      ),
    );
    await room.fetch(
      new Request(
        `https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${await makeToken('peer-b', 'viewer', false)}`,
        { headers: { Upgrade: 'websocket' } },
      ),
    );
    await room.fetch(
      new Request(
        `https://gurat-collab.example.workers.dev/ws?room=${roomId}&token=${await makeToken('peer-c', 'editor', false)}`,
        { headers: { Upgrade: 'websocket' } },
      ),
    );

    const sockA = pairs[0][1];
    const sockB = pairs[1][1];
    const sockC = pairs[2][1];

    // A and B join voice; C stays out of voice initially
    await room.webSocketMessage(sockA, JSON.stringify({ type: 'voice:join', muted: false }));
    await room.webSocketMessage(sockB, JSON.stringify({ type: 'voice:join', muted: false }));

    sockA.sent.length = 0;
    sockB.sent.length = 0;
    sockC.sent.length = 0;
    const writesBefore = doState.sql.writeCount;

    // 1. A sends SDP offer to B -> ONLY B receives it; C and A NEVER receive it
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-b',
        signalType: 'offer',
        sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
      }),
    );
    expect(sockB.sent).toEqual([
      {
        type: 'voice:signal',
        fromPeerId: 'peer-a',
        signalType: 'offer',
        sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
      },
    ]);
    expect(sockA.sent).toHaveLength(0);
    expect(sockC.sent).toHaveLength(0);

    // 2. B (viewer) sends ICE candidate back to A -> ONLY A receives it
    sockB.sent.length = 0;
    await room.webSocketMessage(
      sockB,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-a',
        signalType: 'ice',
        candidate: {
          candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      }),
    );
    expect(sockA.sent).toEqual([
      {
        type: 'voice:signal',
        fromPeerId: 'peer-b',
        signalType: 'ice',
        candidate: {
          candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      },
    ]);
    expect(sockB.sent).toHaveLength(0);
    expect(sockC.sent).toHaveLength(0);

    // 3. Even when C joins voice too, B->A answer NEVER leaks to C
    await room.webSocketMessage(sockC, JSON.stringify({ type: 'voice:join', muted: false }));
    sockA.sent.length = 0;
    sockB.sent.length = 0;
    sockC.sent.length = 0;
    await room.webSocketMessage(
      sockB,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-a',
        signalType: 'answer',
        sdp: 'v=0\r\ns=answer\r\n',
      }),
    );
    expect(sockA.sent).toHaveLength(1);
    expect(sockC.sent).toHaveLength(0);

    // 4. Signal to peer not in voice or nonexistent peer silently drops without error
    await room.webSocketMessage(sockC, JSON.stringify({ type: 'voice:leave' }));
    sockA.sent.length = 0;
    sockB.sent.length = 0;
    sockC.sent.length = 0;
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-c',
        signalType: 'offer',
        sdp: 'v=0\r\n',
      }),
    );
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-missing',
        signalType: 'offer',
        sdp: 'v=0\r\n',
      }),
    );
    expect(sockA.sent).toHaveLength(0);
    expect(sockB.sent).toHaveLength(0);
    expect(sockC.sent).toHaveLength(0);

    // 5. Oversized payload (>64 KiB) is safely rejected and never forwarded
    const hugeSdp = 'a'.repeat(65 * 1024);
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-b',
        signalType: 'offer',
        sdp: hugeSdp,
      }),
    );
    expect(sockB.sent).toHaveLength(0);
    expect(sockC.sent).toHaveLength(0);
    expect(sockA.sent[0]).toMatchObject({
      type: 'error',
      code: 'PAYLOAD_TOO_LARGE',
    });

    // 6. Invalid signalType or empty targetPeerId is safely rejected and never forwarded
    sockA.sent.length = 0;
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: 'peer-b',
        signalType: 'renegotiate',
        sdp: 'v=0\r\n',
      }),
    );
    await room.webSocketMessage(
      sockA,
      JSON.stringify({
        type: 'voice:signal',
        targetPeerId: '',
        signalType: 'offer',
        sdp: 'v=0\r\n',
      }),
    );
    expect(sockB.sent).toHaveLength(0);
    expect(sockA.sent).toHaveLength(2);
    expect(sockA.sent[0]).toMatchObject({ type: 'error', code: 'INVALID_VOICE_SIGNAL' });
    expect(sockA.sent[1]).toMatchObject({ type: 'error', code: 'INVALID_VOICE_SIGNAL' });

    expect(doState.sql.writeCount).toBe(writesBefore);
  });
});
