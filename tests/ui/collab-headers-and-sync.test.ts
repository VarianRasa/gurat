import { describe, expect, it, vi } from 'vitest';
import headersRaw from '../../public/_headers?raw';
import { CollabClient, type CollabWebSocketLike } from '../../src/engine/collab/CollabClient';
import type { CollabPeer } from '../../src/engine/collab/CollabProtocol';
import { createDefaultMaterial, type StrokeData } from '../../src/engine/core/types';

function createFakeSocket() {
  const sent: string[] = [];
  const socket: CollabWebSocketLike & {
    sent: string[];
    triggerOpen(): void;
    triggerMessage(payload: unknown): void;
  } = {
    readyState: 1,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    sent,
    send(data: string) {
      sent.push(data);
    },
    close() {
      // noop
    },
    triggerOpen() {
      this.onopen?.(new Event('open'));
    },
    triggerMessage(payload: unknown) {
      this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
    },
  };
  return socket;
}

function makeStroke(id: string, pointCount: number): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId: 'pencil',
    size: 0.04,
    material: createDefaultMaterial(),
    points: Array.from({ length: pointCount }, (_, i) => ({
      position: [i * 0.1, 0, 0] as [number, number, number],
      normal: [0, 0, 1] as [number, number, number],
      pressure: 0.7,
      tilt: [0, 0] as [number, number],
      t: pointCount > 1 ? i / (pointCount - 1) : 0,
    })),
  };
}

describe('Live Collaboration & Voice Production Headers, Ultra-Low-Latency Sync, and Ejection', () => {
  it('allows collab worker WebSocket, WebRTC media playback, and microphone in public/_headers', () => {
    expect(headersRaw).toContain('microphone=(self)');
    expect(headersRaw).not.toContain('microphone=()');
    expect(headersRaw).toContain('wss://gurat-collab.mp2n2-var-app.workers.dev');
    expect(headersRaw).toContain('https://gurat-collab.mp2n2-var-app.workers.dev');
    expect(headersRaw).toContain('media-src');
    expect(headersRaw).toContain('mediastream:');
  });

  it('applies host sync:snapshot broadcast on joiner if welcome arrived before host upload', () => {
    const fakeSocket = createFakeSocket();
    const onWelcomeSnapshot = vi.fn();

    const guestPeer: CollabPeer = {
      peerId: 'guest-1',
      userId: 'user-b',
      displayName: 'Artist B',
      username: 'artistb',
      color: '#4ECDC4',
      role: 'editor',
      isHost: false,
    };

    const client = new CollabClient(
      {
        onStateChange: vi.fn(),
        onWelcomeSnapshot,
        onRemoteLiveStroke: vi.fn(),
        onRemoteStrokeUpsert: vi.fn(),
        onRemoteStrokeDelete: vi.fn(),
        onRemoteFillUpsert: vi.fn(),
        onRemoteFillDelete: vi.fn(),
        onRemoteScenePatch: vi.fn(),
        onFollowCamera: vi.fn(),
      },
      { webSocketFactory: () => fakeSocket },
    );

    client.connect({
      roomId: 'ROOM123456',
      projectName: 'Host Canvas',
      shareUrl: 'https://gurat.pages.dev/?collab=ROOM123456',
      viewerUrl: 'https://gurat.pages.dev/?collab=ROOM123456&mode=view',
      wsUrl: 'wss://gurat-collab.mp2n2-var-app.workers.dev/ws',
      token: 'tok',
      self: guestPeer,
      requiresLoginToEdit: false,
    });

    fakeSocket.triggerOpen();
    fakeSocket.triggerMessage({
      type: 'room:welcome',
      roomId: 'ROOM123456',
      self: guestPeer,
      peers: [],
      seq: 0,
      snapshotJson: null,
      chatHistory: [],
    });
    expect(onWelcomeSnapshot).not.toHaveBeenCalled();

    const hostSnapshot = '{"version":1,"name":"Host Canvas","strokes":[{"id":"s1"}]}';
    fakeSocket.triggerMessage({
      type: 'sync:snapshot',
      peerId: 'host-1',
      seq: 1,
      snapshotJson: hostSnapshot,
    });

    expect(onWelcomeSnapshot).toHaveBeenCalledTimes(1);
    expect(onWelcomeSnapshot).toHaveBeenCalledWith(hostSnapshot);
    client.disconnect();
  });

  it('streams incremental stroke:live-delta points, skips React re-renders on cursor, and notifies chat/voice/room:closed', () => {
    const fakeSocket = createFakeSocket();
    const onStateChange = vi.fn();
    const onRemoteCursor = vi.fn();
    const onRemoteLiveStrokeDelta = vi.fn();
    const onChatMessage = vi.fn();
    const onRoomClosed = vi.fn();
    const onNotice = vi.fn();
    let clock = 1000;

    const guestPeer: CollabPeer = {
      peerId: 'guest-editor',
      userId: 'user-b',
      displayName: 'Artist B',
      username: 'artistb',
      color: '#4ECDC4',
      role: 'editor',
      isHost: false,
    };
    const hostPeer: CollabPeer = {
      peerId: 'host-1',
      userId: 'user-a',
      displayName: 'Host Alice',
      username: 'alice',
      color: '#FF6B6B',
      role: 'editor',
      isHost: true,
    };

    const client = new CollabClient(
      {
        onStateChange,
        onWelcomeSnapshot: vi.fn(),
        onRemoteLiveStroke: vi.fn(),
        onRemoteLiveStrokeDelta,
        onRemoteCursor,
        onRemoteStrokeUpsert: vi.fn(),
        onRemoteStrokeDelete: vi.fn(),
        onRemoteFillUpsert: vi.fn(),
        onRemoteFillDelete: vi.fn(),
        onRemoteScenePatch: vi.fn(),
        onFollowCamera: vi.fn(),
        onChatMessage,
        onRoomClosed,
        onNotice,
      },
      {
        webSocketFactory: () => fakeSocket,
        now: () => clock,
        liveStrokeThrottleMs: 16,
      },
    );

    client.connect({
      roomId: 'ROOMFAST1',
      projectName: 'Speed Test',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://gurat-collab.mp2n2-var-app.workers.dev/ws',
      token: 'tok',
      self: guestPeer,
      requiresLoginToEdit: false,
    });

    fakeSocket.triggerOpen();
    fakeSocket.triggerMessage({
      type: 'room:welcome',
      roomId: 'ROOMFAST1',
      self: guestPeer,
      peers: [hostPeer],
      seq: 1,
      snapshotJson: '{"version":1,"strokes":[]}',
      chatHistory: [],
    });

    // 1. Live stroke sends full header once, then compact delta points only
    client.sendLiveStroke(makeStroke('live-1', 2));
    clock += 20;
    client.sendLiveStroke(makeStroke('live-1', 5));
    client.sendLiveStroke(null);

    const parsedSent = fakeSocket.sent.map((raw) => JSON.parse(raw));
    expect(parsedSent[0].type).toBe('stroke:live');
    expect(parsedSent[0].stroke.points).toHaveLength(2);
    expect(parsedSent[1].type).toBe('stroke:live-delta');
    expect(parsedSent[1].strokeId).toBe('live-1');
    expect(parsedSent[1].points).toHaveLength(3);
    expect(parsedSent[2]).toEqual({ type: 'stroke:live', stroke: null });

    // 2. Incoming delta dispatches directly to fast handler
    fakeSocket.triggerMessage({
      type: 'stroke:live-delta',
      peerId: 'host-1',
      strokeId: 'host-stroke-1',
      points: makeStroke('host-stroke-1', 2).points,
    });
    expect(onRemoteLiveStrokeDelta).toHaveBeenCalledWith(
      'host-1',
      'host-stroke-1',
      expect.arrayContaining([expect.objectContaining({ position: [0, 0, 0] })]),
    );

    // 3. Incoming cursor uses zero-React-rerender fast path
    onStateChange.mockClear();
    fakeSocket.triggerMessage({
      type: 'cursor',
      peerId: 'host-1',
      cursor: { position: [1, 2, 3], color: '#FF6B6B', tool: 'draw', isDrawing: true },
    });
    expect(onRemoteCursor).toHaveBeenCalledTimes(1);
    expect(onStateChange).not.toHaveBeenCalled();

    // 4. Voice join/leave & Chat message notifications
    fakeSocket.triggerMessage({
      type: 'voice:state',
      peerId: 'host-1',
      joined: true,
      muted: false,
    });
    expect(onNotice).toHaveBeenCalledWith('Host Alice joined Voice Chat');

    fakeSocket.triggerMessage({
      type: 'chat:msg',
      message: {
        id: 'msg-1',
        peerId: 'host-1',
        displayName: 'Host Alice',
        color: '#FF6B6B',
        role: 'editor',
        text: 'Halo semua!',
        createdAt: Date.now(),
      },
    });
    expect(onChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: 'Host Alice', text: 'Halo semua!' }),
      false,
    );

    // 5. Host ends room -> triggers onRoomClosed(reason, wasHost=false) for clean guest ejection
    fakeSocket.triggerMessage({
      type: 'room:closed',
      reason: 'Host ended the session.',
    });
    expect(onRoomClosed).toHaveBeenCalledWith('Host ended the session.', false);
  });
});
