// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../src/engine/core/GuratEngine';
import {
  CollabClient,
  type CollabWebSocketLike,
} from '../../src/engine/collab/CollabClient';
import {
  createDefaultCollabState,
  createDefaultVoiceState,
  type CollabClientMessage,
  type CollabPeer,
  type CollabPeerPresence,
  type CollabProjectedBadge,
  type CollabServerMessage,
  type CollabVoiceIncomingSignal,
} from '../../src/engine/collab/CollabProtocol';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { TopBar } from '../../src/ui/components/TopBar';

function makeMockEngine() {
  const snap = createDefaultEngineSnapshot();
  return {
    getSnapshot: () => snap,
    events: { on: () => () => {} },
  } as unknown as GuratEngine;
}

function makePeer(peerId: string, displayName: string): CollabPeerPresence {
  return {
    peerId,
    userId: `user-${peerId}`,
    displayName,
    username: displayName.toLowerCase(),
    color: '#3b82f6',
    role: 'editor',
    isHost: false,
    cursor: null,
    lastSeenAt: Date.now(),
  };
}

afterEach(() => {
  cleanup();
  useGuratStore.setState({
    engine: null,
    snapshot: createDefaultEngineSnapshot(),
    openPopover: 'none',
    collabModalOpen: false,
    collabState: createDefaultCollabState(),
    collabBadges: [],
    collabVoiceState: createDefaultVoiceState(),
  });
});

describe('Collab Store & TopBar Live Pill', () => {
  it('initializes and updates collab modal, state, and badges in useGuratStore', () => {
    const store = useGuratStore.getState();
    expect(store.collabModalOpen).toBe(false);
    expect(store.collabState.status).toBe('disconnected');
    expect(store.collabState.peers).toEqual([]);
    expect(store.collabBadges).toEqual([]);

    useGuratStore.getState().setOpenPopover('more-menu');
    expect(useGuratStore.getState().openPopover).toBe('more-menu');

    useGuratStore.getState().setCollabModalOpen(true);
    expect(useGuratStore.getState().collabModalOpen).toBe(true);
    expect(useGuratStore.getState().openPopover).toBe('none');

    useGuratStore.getState().setCollabModalOpen(false);
    expect(useGuratStore.getState().collabModalOpen).toBe(false);

    const nextState = {
      ...createDefaultCollabState(),
      status: 'connected' as const,
      roomId: 'room-abc123',
      peers: [makePeer('p-2', 'Rina')],
      unreadChatCount: 2,
    };
    useGuratStore.getState().setCollabState(nextState);
    expect(useGuratStore.getState().collabState.status).toBe('connected');
    expect(useGuratStore.getState().collabState.roomId).toBe('room-abc123');
    expect(useGuratStore.getState().collabState.peers).toHaveLength(1);
    expect(useGuratStore.getState().collabState.unreadChatCount).toBe(2);

    const badges: CollabProjectedBadge[] = [
      {
        peerId: 'p-2',
        displayName: 'Rina',
        color: '#3b82f6',
        role: 'editor',
        x: 240,
        y: 160,
        visible: true,
        isDrawing: true,
      },
    ];
    useGuratStore.getState().setCollabBadges(badges);
    expect(useGuratStore.getState().collabBadges).toEqual(badges);
  });

  it('renders idle Live Collaboration button in TopBar and toggles collab modal', () => {
    const engine = makeMockEngine();
    const detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={() => {}}
        onOpenExport={() => {}}
        onQuickSave={() => {}}
      />,
    );

    const collabBtn = screen.getByRole('button', { name: 'Live Collaboration' });
    expect(collabBtn.getAttribute('aria-expanded')).toBe('false');
    expect(collabBtn.getAttribute('title')).toBe('Collaborate live via share link');
    expect(screen.queryByTestId('collab-unread-dot')).toBeNull();

    fireEvent.click(collabBtn);
    expect(useGuratStore.getState().collabModalOpen).toBe(true);
    expect(collabBtn.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(collabBtn);
    expect(useGuratStore.getState().collabModalOpen).toBe(false);
    expect(collabBtn.getAttribute('aria-expanded')).toBe('false');

    detach();
  });

  it('shows live participant count and unread dot in TopBar when connected or reconnecting', () => {
    const engine = makeMockEngine();
    const detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={() => {}}
        onOpenExport={() => {}}
        onQuickSave={() => {}}
      />,
    );

    act(() => {
      useGuratStore.getState().setCollabState({
        ...createDefaultCollabState(),
        status: 'connected',
        roomId: 'room-live99',
        peers: [makePeer('p-2', 'Rina'), makePeer('p-3', 'Dito')],
        unreadChatCount: 0,
      });
    });

    const collabBtn = screen.getByRole('button', { name: 'Live Collaboration' });
    expect(collabBtn.textContent).toContain('3');
    expect(collabBtn.getAttribute('title')).toBe('Live session (3 online)');
    expect(screen.queryByTestId('collab-unread-dot')).toBeNull();

    act(() => {
      useGuratStore.getState().setCollabState({
        ...useGuratStore.getState().collabState,
        unreadChatCount: 4,
      });
    });

    expect(screen.getByTestId('collab-unread-dot')).toBeTruthy();

    act(() => {
      useGuratStore.getState().setCollabState({
        ...useGuratStore.getState().collabState,
        status: 'reconnecting',
        unreadChatCount: 0,
      });
    });

    expect(collabBtn.textContent).toContain('3');
    expect(collabBtn.getAttribute('title')).toBe('Reconnecting to live session...');
    expect(screen.queryByTestId('collab-unread-dot')).toBeNull();

    detach();
  });

  it('initializes and updates collabVoiceState in useGuratStore', () => {
    const initial = useGuratStore.getState().collabVoiceState;
    expect(initial).toEqual(createDefaultVoiceState());
    expect(initial.joined).toBe(false);
    expect(initial.selfMuted).toBe(false);

    const nextVoice = {
      ...createDefaultVoiceState(),
      joined: true,
      selfMuted: true,
      selfVolume: 1.25,
      masterVolume: 0.85,
      deafened: false,
      selfSpeaking: false,
      selfLevel: 0.12,
      peers: {
        'p-2': {
          peerId: 'p-2',
          joined: true,
          remoteMuted: false,
          localMuted: false,
          volume: 1,
          speaking: true,
          level: 0.45,
          connected: true,
        },
      },
    };

    useGuratStore.getState().setCollabVoiceState(nextVoice);
    expect(useGuratStore.getState().collabVoiceState).toEqual(nextVoice);
  });

  it('shows 40px quick mic mute/unmute button in TopBar only when connected/reconnecting and joined to voice', () => {
    const engine = makeMockEngine();
    const detach = useGuratStore.getState().attachEngine(engine);
    const onToggleVoiceMute = vi.fn();

    render(
      <TopBar
        onOpenGallery={() => {}}
        onOpenExport={() => {}}
        onQuickSave={() => {}}
        onToggleVoiceMute={onToggleVoiceMute}
      />,
    );

    // Hidden when disconnected
    expect(screen.queryByRole('button', { name: /microphone/i })).toBeNull();

    // Hidden when connected to room but not joined to voice
    act(() => {
      useGuratStore.getState().setCollabState({
        ...createDefaultCollabState(),
        status: 'connected',
        roomId: 'room-voice1',
        peers: [makePeer('p-2', 'Rina')],
      });
    });
    expect(screen.queryByRole('button', { name: /microphone/i })).toBeNull();

    // Visible when connected and voice joined (unmuted + speaking)
    act(() => {
      useGuratStore.getState().setCollabVoiceState({
        ...createDefaultVoiceState(),
        joined: true,
        selfMuted: false,
        selfSpeaking: true,
      });
    });

    const muteBtn = screen.getByRole('button', { name: 'Mute microphone' });
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false');
    expect(muteBtn.getAttribute('title')).toBe('Mute mic');
    expect(muteBtn.className).toContain('h-10');
    expect(muteBtn.className).toContain('ring-[var(--studio-success)]');

    fireEvent.click(muteBtn);
    expect(onToggleVoiceMute).toHaveBeenCalledTimes(1);

    // Muted state switches label, aria-pressed, title, and danger styling
    act(() => {
      useGuratStore.getState().setCollabVoiceState({
        ...useGuratStore.getState().collabVoiceState,
        selfMuted: true,
        selfSpeaking: false,
      });
    });

    const unmuteBtn = screen.getByRole('button', { name: 'Unmute microphone' });
    expect(unmuteBtn.getAttribute('aria-pressed')).toBe('true');
    expect(unmuteBtn.getAttribute('title')).toBe('Unmute mic');
    expect(unmuteBtn.className).toContain('text-[var(--studio-danger)]');

    fireEvent.click(unmuteBtn);
    expect(onToggleVoiceMute).toHaveBeenCalledTimes(2);

    // Still visible while reconnecting
    act(() => {
      useGuratStore.getState().setCollabState({
        ...useGuratStore.getState().collabState,
        status: 'reconnecting',
      });
    });
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeTruthy();

    // Hidden again once disconnected
    act(() => {
      useGuratStore.getState().setCollabState(createDefaultCollabState());
    });
    expect(screen.queryByRole('button', { name: /microphone/i })).toBeNull();

    detach();
  });
});

class MockVoiceSocket implements CollabWebSocketLike {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: CollabClientMessage[] = [];

  send(data: string): void {
    this.sent.push(JSON.parse(data) as CollabClientMessage);
  }

  close(): void {
    this.readyState = 3;
  }

  emit(msg: CollabServerMessage): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(msg) }));
  }
}

describe('CollabClient Voice Signaling Bridge', () => {
  it('bridges room:welcome voice peers, voice:state, voice:signal, peer:leave, and viewer/editor senders', () => {
    let ws!: MockVoiceSocket;
    const remoteVoiceStates: Array<{ peerId: string; joined: boolean; muted: boolean }> = [];
    const remoteSignals: CollabVoiceIncomingSignal[] = [];
    const leftPeers: string[] = [];

    const client = new CollabClient(
      {
        onStateChange: () => {},
        onWelcomeSnapshot: () => {},
        onRemoteLiveStroke: () => {},
        onRemoteStrokeUpsert: () => {},
        onRemoteStrokeDelete: () => {},
        onRemoteFillUpsert: () => {},
        onRemoteFillDelete: () => {},
        onRemoteScenePatch: () => {},
        onFollowCamera: () => {},
        onRemoteVoiceState: (peerId, joined, muted) => {
          remoteVoiceStates.push({ peerId, joined, muted });
        },
        onRemoteVoiceSignal: (signal) => {
          remoteSignals.push(signal);
        },
        onPeerLeft: (peerId) => {
          leftPeers.push(peerId);
        },
      },
      {
        webSocketFactory: () => {
          ws = new MockVoiceSocket();
          return ws;
        },
      },
    );

    const viewerSelf: CollabPeer = {
      peerId: 'p-viewer',
      userId: null,
      displayName: 'Viewer Guest',
      username: null,
      color: '#a855f7',
      role: 'viewer',
      isHost: false,
    };
    const hostPeer: CollabPeer = {
      peerId: 'p-host',
      userId: 'u-1',
      displayName: 'Host',
      username: 'host',
      color: '#38bdf8',
      role: 'editor',
      isHost: true,
      voiceJoined: true,
      voiceMuted: false,
    };
    const silentPeer: CollabPeer = {
      peerId: 'p-silent',
      userId: 'u-2',
      displayName: 'Silent',
      username: 'silent',
      color: '#f97316',
      role: 'editor',
      isHost: false,
      voiceJoined: false,
    };

    client.connect({
      roomId: 'room-voice',
      projectName: 'Voice Room',
      shareUrl: null,
      viewerUrl: null,
      wsUrl: 'wss://collab.gurat.dev/ws',
      token: 'tok',
      self: viewerSelf,
      requiresLoginToEdit: true,
    });

    ws.emit({
      type: 'room:welcome',
      roomId: 'room-voice',
      self: viewerSelf,
      peers: [viewerSelf, hostPeer, silentPeer],
      seq: 1,
      snapshotJson: null,
      chatHistory: [],
    });

    // Welcome preserves voice flags and notifies only joined peers
    const peersAfterWelcome = client.getState().peers;
    expect(peersAfterWelcome.find((p) => p.peerId === 'p-host')?.voiceJoined).toBe(true);
    expect(peersAfterWelcome.find((p) => p.peerId === 'p-host')?.voiceMuted).toBe(false);
    expect(peersAfterWelcome.find((p) => p.peerId === 'p-silent')?.voiceJoined).toBe(false);
    expect(remoteVoiceStates).toEqual([
      { peerId: 'p-host', joined: true, muted: false },
    ]);

    // Viewer can send all voice signaling messages
    client.sendVoiceJoin(false);
    client.sendVoiceMute(true);
    client.sendVoiceSignal({
      targetPeerId: 'p-host',
      signalType: 'offer',
      sdp: 'v=0-offer',
    });
    client.sendVoiceLeave();

    expect(ws.sent).toEqual([
      { type: 'voice:join', muted: false },
      { type: 'voice:mute', muted: true },
      {
        type: 'voice:signal',
        targetPeerId: 'p-host',
        signalType: 'offer',
        sdp: 'v=0-offer',
      },
      { type: 'voice:leave' },
    ]);

    // Incoming voice:state updates peer and triggers callback for remote peers, not self
    ws.emit({ type: 'voice:state', peerId: 'p-viewer', joined: true, muted: true });
    expect(remoteVoiceStates).toHaveLength(1);
    expect(client.getState().self?.voiceJoined).toBe(true);
    expect(client.getState().self?.voiceMuted).toBe(true);

    ws.emit({ type: 'voice:state', peerId: 'p-silent', joined: true, muted: true });
    expect(client.getState().peers.find((p) => p.peerId === 'p-silent')?.voiceJoined).toBe(true);
    expect(client.getState().peers.find((p) => p.peerId === 'p-silent')?.voiceMuted).toBe(true);
    expect(remoteVoiceStates).toHaveLength(2);
    expect(remoteVoiceStates[1]).toEqual({
      peerId: 'p-silent',
      joined: true,
      muted: true,
    });

    // Incoming voice:signal forwards to handler
    ws.emit({
      type: 'voice:signal',
      fromPeerId: 'p-host',
      signalType: 'answer',
      sdp: 'v=0-answer',
    });
    expect(remoteSignals).toEqual([
      {
        fromPeerId: 'p-host',
        signalType: 'answer',
        sdp: 'v=0-answer',
        candidate: undefined,
      },
    ]);

    // peer:leave notifies onPeerLeft
    ws.emit({ type: 'peer:leave', peerId: 'p-host' });
    expect(leftPeers).toEqual(['p-host']);

    client.disconnect();
  });
});
