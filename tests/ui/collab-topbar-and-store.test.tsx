// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../src/engine/core/GuratEngine';
import {
  createDefaultCollabState,
  type CollabPeerPresence,
  type CollabProjectedBadge,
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
});
