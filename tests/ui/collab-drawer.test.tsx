import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultCollabState,
  createDefaultVoiceState,
  type CollabVoiceStateSnapshot,
} from '../../src/engine/collab/CollabProtocol';
import { CollabDrawer, type CollabDrawerProps } from '../../src/ui/components/CollabDrawer';
import { TopBar } from '../../src/ui/components/TopBar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const HOST = {
  peerId: 'host-1',
  displayName: 'Varian',
  username: 'varian',
  color: '#1d4ed8',
  role: 'editor' as const,
  isHost: true,
};

const PEER = {
  peerId: 'peer-2',
  displayName: 'Rina',
  username: 'rina',
  color: '#0f766e',
  role: 'editor' as const,
  isHost: false,
  voiceJoined: true,
  voiceMuted: false,
};

function makeDrawerProps(overrides: Partial<CollabDrawerProps> = {}): CollabDrawerProps {
  return {
    open: true,
    activeTab: 'people',
    status: 'connected',
    roomId: 'ROOM-LIVE-1',
    projectName: 'Concept Car 3D',
    shareUrl: 'https://gurat.pages.dev/?collab=ROOM-LIVE-1',
    viewerUrl: 'https://gurat.pages.dev/?collab=ROOM-LIVE-1&mode=view',
    self: HOST,
    peers: [PEER],
    followingPeerId: null,
    rttMs: 28,
    chatMessages: [],
    unreadChatCount: 0,
    error: null,
    voiceState: createDefaultVoiceState(),
    onTabChange: vi.fn(),
    onClose: vi.fn(),
    onLeaveRoom: vi.fn(),
    onEndRoomForAll: vi.fn(),
    onToggleFollowPeer: vi.fn(),
    onSendChat: vi.fn(),
    onJoinVoice: vi.fn(),
    onLeaveVoice: vi.fn(),
    onToggleSelfMute: vi.fn(),
    onSetSelfVolume: vi.fn(),
    onSetMasterVolume: vi.fn(),
    onToggleDeafen: vi.fn(),
    onTogglePeerMute: vi.fn(),
    onSetPeerVolume: vi.fn(),
    ...overrides,
  };
}

describe('Draggable CollabDrawer (People, Voice, Chat Bubbles, Lock Position)', () => {
  beforeEach(() => {
    useGuratStore.setState({
      collabState: createDefaultCollabState(),
      collabModalOpen: false,
      collabDrawerOpen: false,
      collabDrawerTab: 'people',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('drags via handle bar and locks/unlocks position on double-click', () => {
    render(<CollabDrawer {...makeDrawerProps()} />);

    const drawer = screen.getByTestId('collab-drawer');
    const handle = screen.getByTestId('collab-drawer-handle');

    expect(drawer.getAttribute('data-panel-locked')).toBe('false');

    // Drag left by 80px and down by 40px within jsdom 1024x768 viewport
    vi.spyOn(drawer, 'getBoundingClientRect').mockReturnValue({
      left: 600,
      top: 80,
      width: 324,
      height: 500,
      right: 924,
      bottom: 580,
      x: 600,
      y: 80,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 700, clientY: 90 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 620, clientY: 130 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 620, clientY: 130 });

    expect(drawer.style.transform).toContain('-80px');
    expect(drawer.style.transform).toContain('40px');
    const movedTransform = drawer.style.transform;

    // Double-click handle locks position -> dragging no longer moves the panel
    fireEvent.doubleClick(handle);
    expect(drawer.getAttribute('data-panel-locked')).toBe('true');

    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 620, clientY: 130 });
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 400, clientY: 200 });
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: 400, clientY: 200 });

    expect(drawer.style.transform).toBe(movedTransform);

    // Double-click again unlocks
    fireEvent.doubleClick(handle);
    expect(drawer.getAttribute('data-panel-locked')).toBe('false');
  });

  it('switches between People, Voice, and Chat tabs and renders grouped self/peer chat bubbles', () => {
    const onTabChange = vi.fn();
    const onSendChat = vi.fn();
    const onJoinVoice = vi.fn();
    const now = Date.now();

    const voiceJoinedState: CollabVoiceStateSnapshot = {
      ...createDefaultVoiceState(),
      joined: true,
      selfMuted: false,
      selfVolume: 1.2,
      masterVolume: 0.9,
      peers: {
        'peer-2': {
          peerId: 'peer-2',
          joined: true,
          remoteMuted: false,
          localMuted: false,
          volume: 1,
          speaking: true,
          level: 0.4,
          connected: true,
        },
      },
    };

    const { rerender } = render(
      <CollabDrawer
        {...makeDrawerProps({
          activeTab: 'people',
          unreadChatCount: 2,
          onTabChange,
          onSendChat,
          onJoinVoice,
        })}
      />,
    );

    expect(screen.getByText('Varian (You)')).toBeTruthy();
    expect(screen.getByText('Rina')).toBeTruthy();
    expect(screen.getByTestId('collab-drawer-chat-badge').textContent).toBe('2');

    // Switch to Voice tab
    fireEvent.click(screen.getByRole('tab', { name: /Voice/i }));
    expect(onTabChange).toHaveBeenCalledWith('voice');

    rerender(
      <CollabDrawer
        {...makeDrawerProps({
          activeTab: 'voice',
          voiceState: voiceJoinedState,
          onTabChange,
          onSendChat,
        })}
      />,
    );
    expect(screen.getByLabelText('My microphone volume')).toBeTruthy();
    expect(screen.getByLabelText('Master voice volume')).toBeTruthy();
    expect(screen.getByLabelText('Volume for Rina')).toBeTruthy();

    // Switch to Chat tab and verify grouped self vs peer chat bubbles + composer
    rerender(
      <CollabDrawer
        {...makeDrawerProps({
          activeTab: 'chat',
          chatMessages: [
            {
              id: 'm1',
              peerId: 'peer-2',
              displayName: 'Rina',
              color: '#0f766e',
              role: 'editor',
              text: 'Halo, garis depannya keren!',
              createdAt: now - 4000,
            },
            {
              id: 'm2',
              peerId: 'peer-2',
              displayName: 'Rina',
              color: '#0f766e',
              role: 'editor',
              text: 'Aku bantu rapikan bagian kerah ya.',
              createdAt: now - 2000,
            },
            {
              id: 'm3',
              peerId: 'host-1',
              displayName: 'Varian',
              color: '#1d4ed8',
              role: 'editor',
              text: 'Siap, makasih Rina!',
              createdAt: now,
            },
          ],
          onTabChange,
          onSendChat,
        })}
      />,
    );

    const bubbles = screen.getAllByTestId('collab-chat-bubble');
    expect(bubbles).toHaveLength(3);
    expect(bubbles[0].getAttribute('data-sender')).toBe('peer');
    expect(bubbles[1].getAttribute('data-sender')).toBe('peer');
    expect(bubbles[2].getAttribute('data-sender')).toBe('self');

    const input = screen.getByLabelText('Room chat message');
    fireEvent.change(input, { target: { value: 'Mantap!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send chat message' }));
    expect(onSendChat).toHaveBeenCalledWith('Mantap!');
  });

  it('toggles CollabDrawer from TopBar when active in a room and jumps to Chat when unread messages exist', () => {
    render(
      <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />,
    );

    act(() => {
      useGuratStore.getState().setCollabState({
        ...createDefaultCollabState(),
        status: 'connected',
        roomId: 'ROOM-LIVE-9',
        unreadChatCount: 3,
      });
    });

    const collabBtn = screen.getByRole('button', { name: 'Live Collaboration' });
    fireEvent.click(collabBtn);

    expect(useGuratStore.getState().collabDrawerOpen).toBe(true);
    expect(useGuratStore.getState().collabDrawerTab).toBe('chat');
    expect(useGuratStore.getState().collabModalOpen).toBe(false);

    fireEvent.click(collabBtn);
    expect(useGuratStore.getState().collabDrawerOpen).toBe(false);
  });
});
