import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CollabClient,
  type CollabClientHandlers,
  type CollabWebSocketLike,
} from '../../../src/engine/collab/CollabClient';
import { CollabPresenceOverlay } from '../../../src/engine/collab/CollabPresenceOverlay';
import {
  createDefaultCollabState,
  parseCollabInviteInput,
  type CollabClientMessage,
  type CollabPeer,
  type CollabPeerPresence,
  type CollabServerMessage,
  type CollabStateSnapshot,
} from '../../../src/engine/collab/CollabProtocol';
import type {
  CameraState,
  FillPolygonData,
  StrokeData,
} from '../../../src/engine/core/types';
import {
  CollabApiError,
  closeCollabRoom,
  createCollabRoom,
  requestCollabJoinToken,
} from '../../../src/services/collabApi';

class MockWebSocket implements CollabWebSocketLike {
  readonly url: string;
  readyState = 0; // CONNECTING
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  sentRaw: string[] = [];
  closedWith: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    this.url = url;
  }

  get sent(): CollabClientMessage[] {
    return this.sentRaw.map((raw) => JSON.parse(raw) as CollabClientMessage);
  }

  send(data: string): void {
    this.sentRaw.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedWith.push({ code, reason });
    this.readyState = 3; // CLOSED
  }

  triggerOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.(new Event('open'));
  }

  triggerMessage(msg: CollabServerMessage): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(msg) }));
  }

  triggerClose(code = 1006, reason = ''): void {
    this.readyState = 3; // CLOSED
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function makePeer(overrides: Partial<CollabPeer> = {}): CollabPeer {
  return {
    peerId: 'peer-host',
    userId: 'user-1',
    displayName: 'Host Artist',
    username: 'hostartist',
    color: '#38bdf8',
    role: 'editor',
    isHost: true,
    ...overrides,
  };
}

function makeStroke(id = 'stroke-1'): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId: 'pencil-hb',
    size: 0.08,
    material: {
      color: '#1e293b',
      opacity: 1,
      mode: 'shaded',
      pattern: 'none',
      patternIntensity: 0.6,
      patternAngle: 0,
      patternContrast: 0.5,
      patternScale: 1,
    },
    points: [
      { position: [0, 0.5, 0], normal: [0, 1, 0], pressure: 0.8, tilt: [0, 0], t: 0 },
      { position: [1, 0.5, 0], normal: [0, 1, 0], pressure: 0.8, tilt: [0, 0], t: 16 },
    ],
  };
}

function makeFill(id = 'fill-1'): FillPolygonData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 1, 0],
    planeTangent: [1, 0, 0],
    contour: [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
    material: {
      color: '#f97316',
      opacity: 0.8,
      mode: 'shaded',
      pattern: 'none',
      patternIntensity: 0.5,
      patternAngle: 0,
      patternContrast: 0.5,
      patternScale: 1,
    },
  };
}

function createHarness() {
  const sockets: MockWebSocket[] = [];
  const states: CollabStateSnapshot[] = [];
  const welcomeSnapshots: string[] = [];
  const remoteLiveStrokes: Array<{ peerId: string; stroke: StrokeData | null }> = [];
  const remoteStrokeUpserts: StrokeData[] = [];
  const remoteStrokeDeletes: string[] = [];
  const remoteFillUpserts: FillPolygonData[] = [];
  const remoteFillDeletes: string[] = [];
  const remoteScenePatches: unknown[] = [];
  const followCameras: Array<{ camera: CameraState; projection?: string }> = [];
  const notices: string[] = [];
  let localSnapshot = '{"schemaVersion":4,"strokes":[]}';
  let perfNow = 1000;
  let wallNow = 1700000000000;

  const handlers: CollabClientHandlers = {
    onStateChange: (s) => states.push(s),
    onWelcomeSnapshot: (json) => welcomeSnapshots.push(json),
    onRemoteLiveStroke: (peerId, stroke) => remoteLiveStrokes.push({ peerId, stroke }),
    onRemoteStrokeUpsert: (stroke) => remoteStrokeUpserts.push(stroke),
    onRemoteStrokeDelete: (id) => remoteStrokeDeletes.push(id),
    onRemoteFillUpsert: (fill) => remoteFillUpserts.push(fill),
    onRemoteFillDelete: (id) => remoteFillDeletes.push(id),
    onRemoteScenePatch: (patch) => remoteScenePatches.push(patch),
    onFollowCamera: (camera, projection) => followCameras.push({ camera, projection }),
    onNotice: (message) => notices.push(message),
    getLocalSnapshotJson: () => localSnapshot,
  };

  const client = new CollabClient(handlers, {
    webSocketFactory: (url) => {
      const ws = new MockWebSocket(url);
      sockets.push(ws);
      return ws;
    },
    now: () => perfNow,
    wallClock: () => wallNow,
  });

  return {
    client,
    sockets,
    states,
    welcomeSnapshots,
    remoteLiveStrokes,
    remoteStrokeUpserts,
    remoteStrokeDeletes,
    remoteFillUpserts,
    remoteFillDeletes,
    remoteScenePatches,
    followCameras,
    notices,
    setLocalSnapshot: (json: string) => {
      localSnapshot = json;
    },
    advancePerf: (ms: number) => {
      perfNow += ms;
      wallNow += ms;
    },
  };
}

describe('CollabProtocol: parseCollabInviteInput & defaults', () => {
  it('returns clean default state snapshot', () => {
    const state = createDefaultCollabState();
    expect(state.status).toBe('disconnected');
    expect(state.roomId).toBeNull();
    expect(state.peers).toEqual([]);
    expect(state.unreadChatCount).toBe(0);
    expect(state.rttMs).toBeNull();
  });

  it('parses raw room IDs, editor URLs, viewer URLs, and rejects invalid inputs', () => {
    expect(parseCollabInviteInput('a1b2c3d4e5')).toEqual({
      roomId: 'a1b2c3d4e5',
      mode: 'edit',
    });
    expect(parseCollabInviteInput('  room_2027-abCD  ')).toEqual({
      roomId: 'room_2027-abCD',
      mode: 'edit',
    });
    expect(
      parseCollabInviteInput('https://gurat.pages.dev/?collab=a1b2c3d4e5'),
    ).toEqual({
      roomId: 'a1b2c3d4e5',
      mode: 'edit',
    });
    expect(
      parseCollabInviteInput('https://gurat.pages.dev/?collab=a1b2c3d4e5&mode=view'),
    ).toEqual({
      roomId: 'a1b2c3d4e5',
      mode: 'view',
    });
    expect(
      parseCollabInviteInput('gurat.pages.dev/?collab=room9999&mode=viewer'),
    ).toEqual({
      roomId: 'room9999',
      mode: 'view',
    });
    expect(parseCollabInviteInput('?collab=xyz12345&mode=view')).toEqual({
      roomId: 'xyz12345',
      mode: 'view',
    });

    // Invalid inputs
    expect(parseCollabInviteInput('')).toBeNull();
    expect(parseCollabInviteInput('   ')).toBeNull();
    expect(parseCollabInviteInput('abc')).toBeNull();
    expect(parseCollabInviteInput('not a valid id')).toBeNull();
    expect(parseCollabInviteInput('https://gurat.pages.dev/')).toBeNull();
    expect(parseCollabInviteInput('https://gurat.pages.dev/?collab=bad!id')).toBeNull();
  });
});

describe('CollabClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('hydrates from room:welcome snapshot and uploads initial snapshot for host when server has none', () => {
    const h = createHarness();
    const hostPeer = makePeer({ peerId: 'peer-host', isHost: true, role: 'editor' });

    h.client.connect({
      roomId: 'room123456',
      projectName: 'Studio Sketch',
      shareUrl: 'https://gurat.pages.dev/?collab=room123456',
      viewerUrl: 'https://gurat.pages.dev/?collab=room123456&mode=view',
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 'tok/abc+1',
      self: hostPeer,
      requiresLoginToEdit: true,
      isInitialHost: true,
      initialSnapshotJson: '{"schemaVersion":4,"name":"Initial Host"}',
    });

    expect(h.sockets).toHaveLength(1);
    expect(h.sockets[0].url).toBe(
      'wss://collab.gurat.dev/ws?room=room123456&token=tok%2Fabc%2B1',
    );

    h.sockets[0].triggerOpen();
    h.sockets[0].triggerMessage({
      type: 'room:welcome',
      roomId: 'room123456',
      self: hostPeer,
      peers: [hostPeer, makePeer({ peerId: 'peer-2', displayName: 'Guest', isHost: false })],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });

    expect(h.client.getState().status).toBe('connected');
    expect(h.client.getState().peers).toHaveLength(1);
    expect(h.client.getState().peers[0].peerId).toBe('peer-2');
    expect(h.welcomeSnapshots).toEqual([]);
    expect(h.sockets[0].sent).toContainEqual({
      type: 'sync:snapshot',
      snapshotJson: '{"schemaVersion":4,"name":"Initial Host"}',
    });

    // Now test late joiner receiving an existing snapshot
    const h2 = createHarness();
    const joiner = makePeer({ peerId: 'peer-joiner', isHost: false, role: 'editor' });
    h2.client.connect({
      roomId: 'room123456',
      projectName: 'Studio Sketch',
      shareUrl: 'https://gurat.pages.dev/?collab=room123456',
      viewerUrl: 'https://gurat.pages.dev/?collab=room123456&mode=view',
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 'tok-join',
      self: joiner,
      requiresLoginToEdit: true,
    });
    h2.sockets[0].triggerOpen();
    h2.sockets[0].triggerMessage({
      type: 'room:welcome',
      roomId: 'room123456',
      self: joiner,
      peers: [hostPeer],
      seq: 5,
      snapshotJson: '{"schemaVersion":4,"strokes":[{"id":"s1"}]}',
      chatHistory: [],
    });
    expect(h2.welcomeSnapshots).toEqual(['{"schemaVersion":4,"strokes":[{"id":"s1"}]}']);
  });

  it('throttles live strokes during draw and flushes immediately on null end', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-1', role: 'editor' });

    h.client.connect({
      roomId: 'room-live',
      projectName: 'Live',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't1',
      self,
      requiresLoginToEdit: false,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-live',
      self,
      peers: [],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });

    const strokeA = makeStroke('live-a');
    const strokeB = makeStroke('live-b');
    const strokeC = makeStroke('live-c');

    h.client.sendLiveStroke(strokeA);
    h.advancePerf(10);
    h.client.sendLiveStroke(strokeB);
    h.advancePerf(5);
    h.client.sendLiveStroke(strokeC);

    // Only the first stroke should have been sent immediately
    expect(ws.sent.filter((m) => m.type === 'stroke:live')).toHaveLength(1);

    // Advance past throttle window so trailing strokeC flushes
    h.advancePerf(25);
    vi.advanceTimersByTime(25);
    const liveMsgs = ws.sent.filter((m) => m.type === 'stroke:live');
    expect(liveMsgs).toHaveLength(2);
    expect(liveMsgs[1]).toEqual({ type: 'stroke:live', stroke: strokeC });

    // Immediate flush on null even 2ms after previous send
    h.advancePerf(2);
    h.client.sendLiveStroke(null);
    const afterNull = ws.sent.filter((m) => m.type === 'stroke:live');
    expect(afterNull).toHaveLength(3);
    expect(afterNull[2]).toEqual({ type: 'stroke:live', stroke: null });
  });

  it('broadcasts editor mutations and schedules debounced 1500ms snapshot sync', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-editor', role: 'editor' });

    h.client.connect({
      roomId: 'room-mut',
      projectName: 'Mutations',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't2',
      self,
      requiresLoginToEdit: false,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-mut',
      self,
      peers: [],
      seq: 1,
      snapshotJson: null,
      chatHistory: [],
    });

    const stroke = makeStroke('s-10');
    const fill = makeFill('f-10');
    h.setLocalSnapshot('{"schemaVersion":4,"strokes":["s-10"]}');

    h.client.sendStrokeUpsert(stroke);
    vi.advanceTimersByTime(1000);
    // Debounce should not have fired yet
    expect(ws.sent.filter((m) => m.type === 'sync:snapshot')).toHaveLength(0);

    // Another mutation resets the 1500ms debounce
    h.client.sendFillUpsert(fill);
    h.client.sendStrokeDelete('s-old');
    h.client.sendFillDelete('f-old');
    h.client.sendScenePatch({ activeGroupId: 'group-2' });

    vi.advanceTimersByTime(1400);
    expect(ws.sent.filter((m) => m.type === 'sync:snapshot')).toHaveLength(0);

    vi.advanceTimersByTime(150);
    const snapshots = ws.sent.filter((m) => m.type === 'sync:snapshot');
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toEqual({
      type: 'sync:snapshot',
      snapshotJson: '{"schemaVersion":4,"strokes":["s-10"]}',
    });
  });

  it('strictly blocks all mutations when self.role is viewer', () => {
    const h = createHarness();
    const viewer = makePeer({
      peerId: 'peer-viewer',
      role: 'viewer',
      isHost: false,
      displayName: 'Spectator',
    });

    h.client.connect({
      roomId: 'room-view',
      projectName: 'View Only',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't-view',
      self: viewer,
      requiresLoginToEdit: true,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-view',
      self: viewer,
      peers: [],
      seq: 1,
      snapshotJson: null,
      chatHistory: [],
    });

    h.client.sendLiveStroke(makeStroke('blocked-live'));
    h.client.sendLiveStroke(null);
    h.client.sendStrokeUpsert(makeStroke('blocked-upsert'));
    h.client.sendStrokeDelete('blocked-del');
    h.client.sendFillUpsert(makeFill('blocked-fill'));
    h.client.sendFillDelete('blocked-fill-del');
    h.client.sendScenePatch({ activeGroupId: 'g-blocked' });
    h.client.endRoomForAll();

    vi.advanceTimersByTime(2000);
    expect(ws.sent).toEqual([]);

    // Viewer CAN still send cursor presence and chat
    h.client.sendCursor({
      position: [1, 2, 3],
      color: '#a855f7',
      tool: 'select',
      isDrawing: false,
    });
    h.client.sendChat('Looking great!');
    expect(ws.sent.map((m) => m.type)).toEqual(['cursor', 'chat:send']);
  });

  it('invokes Follow Camera callback when followed peer updates camera', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-me', role: 'viewer', isHost: false });
    const host = makePeer({ peerId: 'peer-host', role: 'editor', isHost: true });

    h.client.connect({
      roomId: 'room-cam',
      projectName: 'Cam Follow',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't-cam',
      self,
      requiresLoginToEdit: true,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-cam',
      self,
      peers: [host],
      seq: 1,
      snapshotJson: null,
      chatHistory: [],
    });

    h.client.setFollowingPeer('peer-host');
    expect(h.client.getState().followingPeerId).toBe('peer-host');

    const cam: CameraState = {
      target: [1, 2, 3],
      azimuth: 0.7,
      polar: 1.1,
      distance: 9.5,
      fov: 45,
    };
    ws.triggerMessage({
      type: 'cursor',
      peerId: 'peer-host',
      cursor: {
        position: [1, 2, 3],
        color: '#38bdf8',
        tool: 'draw',
        isDrawing: true,
        camera: cam,
        cameraProjection: 'orthographic',
      },
    });

    expect(h.followCameras).toHaveLength(1);
    expect(h.followCameras[0]).toEqual({
      camera: cam,
      projection: 'orthographic',
    });

    // Leaving clears followingPeerId and clears live stroke
    ws.triggerMessage({ type: 'peer:leave', peerId: 'peer-host' });
    expect(h.client.getState().followingPeerId).toBeNull();
    expect(h.remoteLiveStrokes).toContainEqual({ peerId: 'peer-host', stroke: null });
  });

  it('computes exact RTT on ping/pong every 4000ms', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-rtt' });

    h.client.connect({
      roomId: 'room-rtt',
      projectName: 'RTT Test',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't-rtt',
      self,
      requiresLoginToEdit: false,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-rtt',
      self,
      peers: [],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });

    vi.advanceTimersByTime(4000);
    const pingMsg = ws.sent.find((m) => m.type === 'ping');
    expect(pingMsg).toBeDefined();

    h.advancePerf(42);
    ws.triggerMessage({
      type: 'pong',
      ts: (pingMsg as { type: 'ping'; ts: number }).ts,
      serverTs: Date.now(),
    });

    expect(h.client.getState().rttMs).toBe(42);
  });

  it('tracks chat unread count, markChatRead, and cleans up on room:closed without reconnecting', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-me', isHost: true });
    const other = makePeer({ peerId: 'peer-other', displayName: 'Maya', isHost: false });

    h.client.connect({
      roomId: 'room-chat',
      projectName: 'Chat Room',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't-chat',
      self,
      requiresLoginToEdit: false,
    });
    const ws = h.sockets[0];
    ws.triggerOpen();
    ws.triggerMessage({
      type: 'room:welcome',
      roomId: 'room-chat',
      self,
      peers: [other],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });

    ws.triggerMessage({
      type: 'chat:msg',
      message: {
        id: 'm1',
        peerId: 'peer-other',
        displayName: 'Maya',
        color: '#f43f5e',
        role: 'editor',
        text: 'Hello 3D canvas!',
        createdAt: 1700000001000,
      },
    });
    ws.triggerMessage({
      type: 'chat:msg',
      message: {
        id: 'm2',
        peerId: 'peer-me',
        displayName: 'Host Artist',
        color: '#38bdf8',
        role: 'editor',
        text: 'Welcome!',
        createdAt: 1700000002000,
      },
    });

    expect(h.client.getState().chatMessages).toHaveLength(2);
    expect(h.client.getState().unreadChatCount).toBe(1);

    h.client.markChatRead();
    expect(h.client.getState().unreadChatCount).toBe(0);

    // Host ends room and server broadcasts room:closed
    h.client.endRoomForAll();
    expect(ws.sent).toContainEqual({ type: 'room:close' });

    ws.triggerMessage({
      type: 'room:closed',
      reason: 'Host ended the session.',
    });

    expect(h.client.getState().status).toBe('disconnected');
    expect(h.client.getState().roomId).toBeNull();
    expect(h.client.getState().peers).toEqual([]);
    expect(h.client.getState().error).toBe('Host ended the session.');
    expect(h.remoteLiveStrokes).toContainEqual({ peerId: 'peer-other', stroke: null });

    // Ensure no reconnect attempt happens after room:closed
    vi.advanceTimersByTime(30000);
    expect(h.sockets).toHaveLength(1);
  });

  it('auto-reconnects with exponential backoff on abnormal close and stops on 401', () => {
    const h = createHarness();
    const self = makePeer({ peerId: 'peer-rec' });

    h.client.connect({
      roomId: 'room-rec',
      projectName: 'Reconnect',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 't-rec',
      self,
      requiresLoginToEdit: false,
    });
    h.sockets[0].triggerOpen();
    h.sockets[0].triggerClose(1006, 'Network dropped');

    expect(h.client.getState().status).toBe('reconnecting');
    vi.advanceTimersByTime(800);
    expect(h.sockets).toHaveLength(2);

    // Second close with 401 / unauthorized stops reconnecting immediately
    h.sockets[1].triggerClose(4401, '401 Unauthorized');
    expect(h.client.getState().status).toBe('error');
    vi.advanceTimersByTime(30000);
    expect(h.sockets).toHaveLength(2);
  });
});

describe('CollabPresenceOverlay', () => {
  it('interpolates 3D cursors smoothly at 60 FPS, projects 2D badges, cleans up removed peers, and disposes cleanly', () => {
    const overlay = new CollabPresenceOverlay();
    expect(overlay.root.name).toBe('gurat-collab-presence');

    const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 0.1, 100);
    camera.position.set(0, 2, 10);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld(true);

    const peer1: CollabPeerPresence = {
      ...makePeer({ peerId: 'p1', displayName: 'Ayu', color: '#f97316', isHost: false }),
      cursor: {
        position: [0, 1, 0],
        color: '#f97316',
        tool: 'draw',
        isDrawing: false,
      },
      lastSeenAt: Date.now(),
    };
    const peerBehind: CollabPeerPresence = {
      ...makePeer({ peerId: 'p-behind', displayName: 'Behind', color: '#22c55e', isHost: false }),
      cursor: {
        position: [0, 2, 25], // behind camera looking toward -Z from z=10
        color: '#22c55e',
        tool: 'select',
        isDrawing: false,
      },
      lastSeenAt: Date.now(),
    };

    overlay.setPeers([peer1, peerBehind]);
    expect(overlay.getRenderedPeerCount()).toBe(2);
    expect(overlay.root.children).toHaveLength(2);

    const initialBadges = overlay.update(1 / 60, camera, 1280, 720);
    const badge1 = initialBadges.find((b) => b.peerId === 'p1');
    const badgeBehind = initialBadges.find((b) => b.peerId === 'p-behind');

    expect(badge1).toBeDefined();
    expect(badge1!.visible).toBe(true);
    // Point (0, 1, 0) is right at camera lookAt center -> near (640, 360)
    expect(badge1!.x).toBeCloseTo(640, 0);
    expect(badge1!.y).toBeCloseTo(360, 0);
    expect(badgeBehind).toBeDefined();
    expect(badgeBehind!.visible).toBe(false);

    // Move peer1 to x=4 and start drawing -> verify smooth exponential interpolation
    overlay.setPeers([
      {
        ...peer1,
        cursor: {
          position: [4, 2, 0],
          color: '#f97316',
          tool: 'draw',
          isDrawing: true,
        },
      },
    ]);
    // peerBehind was removed cleanly
    expect(overlay.getRenderedPeerCount()).toBe(1);
    expect(overlay.root.children).toHaveLength(1);

    overlay.update(1 / 60, camera, 1280, 720);
    const peerGroup = overlay.root.children[0] as THREE.Group;
    const expectedStep = 4 * (1 - Math.exp(-22 / 60));
    expect(peerGroup.position.x).toBeCloseTo(expectedStep, 3);
    expect(peerGroup.position.x).toBeGreaterThan(0.5);
    expect(peerGroup.position.x).toBeLessThan(3.5);

    // After 20 frames (~333ms), cursor converges smoothly near target
    for (let i = 0; i < 20; i++) {
      overlay.update(1 / 60, camera, 1280, 720);
    }
    expect(peerGroup.position.x).toBeCloseTo(4, 2);
    expect(peerGroup.position.y).toBeCloseTo(2, 2);

    // Marker scales up while drawing
    const markerGroup = peerGroup.children[0] as THREE.Group;
    expect(markerGroup.scale.x).toBeGreaterThan(1.25);

    // Dispose tears down all child objects and shared geometries cleanly
    const haloMesh = markerGroup.children[0] as THREE.Mesh;
    const dotMesh = markerGroup.children[1] as THREE.Mesh;
    const dropLine = peerGroup.children[1] as THREE.Line;
    const haloGeoSpy = vi.spyOn(haloMesh.geometry, 'dispose');
    const dotGeoSpy = vi.spyOn(dotMesh.geometry, 'dispose');
    const dropGeoSpy = vi.spyOn(dropLine.geometry, 'dispose');
    const haloMatSpy = vi.spyOn(haloMesh.material as THREE.Material, 'dispose');
    const dotMatSpy = vi.spyOn(dotMesh.material as THREE.Material, 'dispose');
    const dropMatSpy = vi.spyOn(dropLine.material as THREE.Material, 'dispose');

    overlay.dispose();
    expect(overlay.getRenderedPeerCount()).toBe(0);
    expect(overlay.root.children).toHaveLength(0);
    expect(haloGeoSpy).toHaveBeenCalledTimes(1);
    expect(dotGeoSpy).toHaveBeenCalledTimes(1);
    expect(dropGeoSpy).toHaveBeenCalledTimes(1);
    expect(haloMatSpy).toHaveBeenCalledTimes(1);
    expect(dotMatSpy).toHaveBeenCalledTimes(1);
    expect(dropMatSpy).toHaveBeenCalledTimes(1);
  });
});

describe('collabApi', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls create, join token, and close endpoints with credentials: include', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const mockCreatePayload = {
      roomId: 'room123456',
      projectName: 'My 3D Scene',
      shareUrl: 'https://gurat.pages.dev/?collab=room123456',
      viewerUrl: 'https://gurat.pages.dev/?collab=room123456&mode=view',
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 'signed-token',
      peer: makePeer(),
    };

    const mockJoinPayload = {
      roomId: 'room123456',
      projectName: 'My 3D Scene',
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 'signed-token',
      requiresLoginToEdit: true,
      peer: makePeer({ role: 'viewer', isHost: false }),
    };

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(mockCreatePayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const created = await createCollabRoom('My 3D Scene');
    expect(created.roomId).toBe('room123456');
    expect(created.peer.isHost).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/collab/rooms',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ projectName: 'My 3D Scene' }),
      }),
    );

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(mockJoinPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const joined = await requestCollabJoinToken({
      roomId: 'room123456',
      requestedMode: 'view',
      guestName: 'Guest Artist',
    });
    expect(joined.token).toBe('signed-token');
    expect(joined.peer.role).toBe('viewer');
    expect(joined.requiresLoginToEdit).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/collab/token',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          roomId: 'room123456',
          requestedMode: 'view',
          guestName: 'Guest Artist',
        }),
      }),
    );

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await closeCollabRoom('room123456');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/collab/rooms?roomId=room123456',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'include',
      }),
    );

    // Offline HTML fallback surfaces CollabApiError cleanly
    fetchMock.mockResolvedValueOnce(
      new Response('<!doctype html><html><body>Vite SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    await expect(createCollabRoom('Offline')).rejects.toMatchObject({
      name: 'CollabApiError',
      status: 503,
      code: 'offline_preview',
    } satisfies Partial<CollabApiError>);
  });
});
