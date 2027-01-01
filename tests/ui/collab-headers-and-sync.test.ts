import { describe, expect, it, vi } from 'vitest';
import headersRaw from '../../public/_headers?raw';
import { CollabClient, type CollabWebSocketLike } from '../../src/engine/collab/CollabClient';
import type { CollabPeer } from '../../src/engine/collab/CollabProtocol';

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

describe('Live Collaboration & Voice Production Headers + Snapshot Broadcast', () => {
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
    // Guest arrives 50ms before host uploads initial snapshot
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

    // Host uploads snapshot -> DO broadcasts sync:snapshot to waiting guest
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
});
