// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  CollabCursorsOverlay,
  type CollabOverlayBadge,
} from '../../src/ui/components/CollabCursorsOverlay';
import {
  CollabModal,
  type CollabModalProps,
  type CollabUiChatMessage,
  type CollabUiPeer,
} from '../../src/ui/components/CollabModal';
import {
  createDefaultVoiceState,
  type CollabVoiceStateSnapshot,
} from '../../src/engine/collab/CollabProtocol';

const HOST_PEER: CollabUiPeer = {
  peerId: 'peer-host',
  displayName: 'Maya',
  username: 'maya3d',
  color: '#2563eb',
  role: 'editor',
  isHost: true,
};

const REMOTE_EDITOR: CollabUiPeer = {
  peerId: 'peer-2',
  displayName: 'Raka',
  username: 'rakasketches',
  color: '#16a34a',
  role: 'editor',
  isHost: false,
};

const REMOTE_VIEWER: CollabUiPeer = {
  peerId: 'peer-3',
  displayName: 'Guest Hana',
  username: null,
  color: '#d97706',
  role: 'viewer',
  isHost: false,
};

function makeModalProps(overrides: Partial<CollabModalProps> = {}): CollabModalProps {
  return {
    open: true,
    status: 'disconnected',
    roomId: null,
    projectName: 'Sculpt Study',
    shareUrl: null,
    viewerUrl: null,
    self: null,
    peers: [],
    followingPeerId: null,
    rttMs: null,
    chatMessages: [],
    isLoggedIn: false,
    currentUserDisplayName: null,
    error: null,
    busy: false,
    onClose: vi.fn(),
    onOpenAuth: vi.fn(),
    onCreateRoom: vi.fn(),
    onJoinRoom: vi.fn(),
    onLeaveRoom: vi.fn(),
    onEndRoomForAll: vi.fn(),
    onToggleFollowPeer: vi.fn(),
    onSendChat: vi.fn(),
    ...overrides,
  };
}

describe('CollabModal', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders nothing when closed', () => {
    const { container } = render(<CollabModal {...makeModalProps({ open: false })} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows Sign in CTA and guest join form when disconnected and logged out', () => {
    const props = makeModalProps({ isLoggedIn: false });
    render(<CollabModal {...props} />);

    expect(screen.getByRole('dialog', { name: 'Live Collaboration' })).toBeTruthy();

    const signInBtn = screen.getByRole('button', { name: /Sign in to Host or Edit/i });
    fireEvent.click(signInBtn);
    expect(props.onOpenAuth).toHaveBeenCalledTimes(1);

    const roomInput = screen.getByLabelText('Room link or code');
    const guestInput = screen.getByLabelText('Guest display name');
    fireEvent.change(roomInput, { target: { value: 'https://gurat.app/?room=ROOM42' } });
    fireEvent.change(guestInput, { target: { value: 'Guest Hana' } });

    const joinBtn = screen.getByRole('button', { name: /Join Session/i });
    fireEvent.click(joinBtn);
    expect(props.onJoinRoom).toHaveBeenCalledWith('https://gurat.app/?room=ROOM42', 'Guest Hana');
  });

  it('shows Start Live Session CTA when disconnected and logged in', () => {
    const props = makeModalProps({
      isLoggedIn: true,
      currentUserDisplayName: 'Maya',
    });
    render(<CollabModal {...props} />);

    expect(screen.queryByLabelText('Guest display name')).toBeNull();

    const startBtn = screen.getByRole('button', { name: /Start Live Session/i });
    fireEvent.click(startBtn);
    expect(props.onCreateRoom).toHaveBeenCalledTimes(1);

    const roomInput = screen.getByLabelText('Room link or code');
    fireEvent.change(roomInput, { target: { value: 'ROOM99' } });
    fireEvent.click(screen.getByRole('button', { name: /Join Session/i }));
    expect(props.onJoinRoom).toHaveBeenCalledWith('ROOM99');
  });

  it('renders connected state with honest latency, share copy buttons, follow toggle, chat, host controls, and Escape close', async () => {
    const messages: CollabUiChatMessage[] = [
      {
        id: 'm1',
        peerId: REMOTE_EDITOR.peerId,
        displayName: REMOTE_EDITOR.displayName,
        color: REMOTE_EDITOR.color,
        role: 'editor',
        text: 'Ready to block out the silhouette.',
        createdAt: 1710000000000,
      },
    ];
    const props = makeModalProps({
      status: 'connected',
      roomId: 'GURAT-8821',
      shareUrl: 'https://gurat.app/?room=GURAT-8821',
      viewerUrl: 'https://gurat.app/?room=GURAT-8821&mode=viewer',
      self: HOST_PEER,
      peers: [REMOTE_EDITOR, REMOTE_VIEWER],
      followingPeerId: null,
      rttMs: 24,
      chatMessages: messages,
      isLoggedIn: true,
      currentUserDisplayName: 'Maya',
    });

    render(<CollabModal {...props} />);

    // Honest latency readout
    expect(screen.getByText('Local: 0 ms')).toBeTruthy();
    expect(screen.getByText('Sync: 24 ms')).toBeTruthy();

    // Share link copying
    const copyEditorBtn = screen.getByRole('button', { name: /Copy Editor Link/i });
    fireEvent.click(copyEditorBtn);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('https://gurat.app/?room=GURAT-8821');
    });
    expect(screen.getByText('Copied')).toBeTruthy();

    const copyViewerBtn = screen.getByRole('button', { name: /Copy Viewer Link/i });
    fireEvent.click(copyViewerBtn);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('https://gurat.app/?room=GURAT-8821&mode=viewer');
    });

    // Follow camera toggle
    const followRakaBtn = screen.getByRole('button', { name: 'Follow Raka' });
    expect(followRakaBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(followRakaBtn);
    expect(props.onToggleFollowPeer).toHaveBeenCalledWith('peer-2');

    // Existing chat message and chat submission
    expect(screen.getByText('Ready to block out the silhouette.')).toBeTruthy();
    const chatInput = screen.getByLabelText('Room chat message') as HTMLInputElement;
    fireEvent.change(chatInput, { target: { value: 'Looks great!' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    expect(props.onSendChat).toHaveBeenCalledWith('Looks great!');
    expect(chatInput.value).toBe('');

    // Host sees both Leave Session and End Room for All
    fireEvent.click(screen.getByRole('button', { name: /Leave Session/i }));
    expect(props.onLeaveRoom).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /End Room for All/i }));
    expect(props.onEndRoomForAll).toHaveBeenCalledTimes(1);

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('hides End Room for All for non-hosts and shows Connecting when rttMs is null', () => {
    const props = makeModalProps({
      status: 'connecting',
      roomId: 'GURAT-1002',
      shareUrl: 'https://gurat.app/?room=GURAT-1002',
      viewerUrl: 'https://gurat.app/?room=GURAT-1002&mode=viewer',
      self: REMOTE_EDITOR,
      peers: [HOST_PEER],
      followingPeerId: HOST_PEER.peerId,
      rttMs: null,
      chatMessages: [],
      isLoggedIn: true,
    });

    render(<CollabModal {...props} />);

    expect(screen.getByText('Local: 0 ms')).toBeTruthy();
    expect(screen.getByText('Connecting')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /End Room for All/i })).toBeNull();
    expect(screen.getByText('No messages yet. Say hello to your collaborators.')).toBeTruthy();

    const followMayaBtn = screen.getByRole('button', { name: 'Follow Maya' });
    expect(followMayaBtn.getAttribute('aria-pressed')).toBe('true');
    expect(followMayaBtn.textContent).toContain('Following');
  });

  it('closes when clicking backdrop and displays error alerts', () => {
    const props = makeModalProps({ error: 'Room has expired.' });
    const { container } = render(<CollabModal {...props} />);

    expect(screen.getByRole('alert').textContent).toContain('Room has expired.');

    const backdrop = container.firstChild as HTMLElement;
    fireEvent.click(backdrop);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('handles Join Voice click, connecting state, and voice error alert', () => {
    const onJoinVoice = vi.fn();
    const voiceState: CollabVoiceStateSnapshot = {
      ...createDefaultVoiceState(),
      error: 'Microphone permission was denied.',
    };
    const props = makeModalProps({
      status: 'connected',
      roomId: 'GURAT-VOICE-1',
      self: HOST_PEER,
      peers: [REMOTE_EDITOR],
      voiceState,
      onJoinVoice,
    });

    const { rerender } = render(<CollabModal {...props} />);

    expect(screen.getByText('0 in voice')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Microphone permission was denied.');

    const joinVoiceBtn = screen.getByRole('button', { name: /Join Voice/i });
    fireEvent.click(joinVoiceBtn);
    expect(onJoinVoice).toHaveBeenCalledTimes(1);

    rerender(
      <CollabModal
        {...props}
        voiceState={{ ...createDefaultVoiceState(), connecting: true }}
      />,
    );
    const joiningBtn = screen.getByRole('button', { name: /Joining\.\.\./i }) as HTMLButtonElement;
    expect(joiningBtn.disabled).toBe(true);
  });

  it('controls joined voice actions: mute, deafen, mic volume, master volume, and leave voice', () => {
    const onToggleSelfMute = vi.fn();
    const onToggleDeafen = vi.fn();
    const onSetSelfVolume = vi.fn();
    const onSetMasterVolume = vi.fn();
    const onLeaveVoice = vi.fn();

    const voiceState: CollabVoiceStateSnapshot = {
      ...createDefaultVoiceState(),
      joined: true,
      selfMuted: false,
      selfVolume: 1,
      masterVolume: 1,
      deafened: false,
      selfSpeaking: true,
      selfLevel: 0.72,
    };

    const props = makeModalProps({
      status: 'connected',
      roomId: 'GURAT-VOICE-2',
      self: HOST_PEER,
      peers: [REMOTE_EDITOR],
      voiceState,
      onToggleSelfMute,
      onToggleDeafen,
      onSetSelfVolume,
      onSetMasterVolume,
      onLeaveVoice,
    });

    render(<CollabModal {...props} />);

    expect(screen.getByText('1 in voice')).toBeTruthy();
    expect(screen.getByText('Speaking')).toBeTruthy();

    const muteBtn = screen.getByRole('button', { name: 'Mute microphone' });
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(muteBtn);
    expect(onToggleSelfMute).toHaveBeenCalledTimes(1);

    const deafenBtn = screen.getByRole('button', { name: 'Deafen audio' });
    expect(deafenBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(deafenBtn);
    expect(onToggleDeafen).toHaveBeenCalledTimes(1);

    const micSlider = screen.getByLabelText('My microphone volume');
    fireEvent.change(micSlider, { target: { value: '150' } });
    expect(onSetSelfVolume).toHaveBeenCalledWith(1.5);

    const masterSlider = screen.getByLabelText('Master voice volume');
    fireEvent.change(masterSlider, { target: { value: '60' } });
    expect(onSetMasterVolume).toHaveBeenCalledWith(0.6);

    const leaveVoiceBtn = screen.getByRole('button', { name: /Leave Voice/i });
    fireEvent.click(leaveVoiceBtn);
    expect(onLeaveVoice).toHaveBeenCalledTimes(1);
  });

  it('controls per-peer voice mute, per-peer volume slider, and shows Speaking badge', () => {
    const onTogglePeerMute = vi.fn();
    const onSetPeerVolume = vi.fn();
    const mayaPeer: CollabUiPeer = {
      peerId: 'p-2',
      displayName: 'Maya',
      username: 'maya3d',
      color: '#2563eb',
      role: 'editor',
      isHost: false,
      voiceJoined: true,
    };

    const voiceState: CollabVoiceStateSnapshot = {
      ...createDefaultVoiceState(),
      joined: true,
      peers: {
        'p-2': {
          peerId: 'p-2',
          joined: true,
          remoteMuted: false,
          localMuted: false,
          volume: 1,
          speaking: true,
          level: 0.65,
          connected: true,
        },
      },
    };

    const props = makeModalProps({
      status: 'connected',
      roomId: 'GURAT-VOICE-3',
      self: REMOTE_EDITOR,
      peers: [mayaPeer],
      voiceState,
      onTogglePeerMute,
      onSetPeerVolume,
    });

    render(<CollabModal {...props} />);

    expect(screen.getByText('2 in voice')).toBeTruthy();
    expect(screen.getByText('Speaking')).toBeTruthy();

    const mutePeerBtn = screen.getByRole('button', { name: 'Mute Maya' });
    expect(mutePeerBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(mutePeerBtn);
    expect(onTogglePeerMute).toHaveBeenCalledWith('p-2');

    const peerVolumeSlider = screen.getByLabelText('Volume for Maya');
    fireEvent.change(peerVolumeSlider, { target: { value: '130' } });
    expect(onSetPeerVolume).toHaveBeenCalledWith('p-2', 1.3);
  });
});

describe('CollabCursorsOverlay', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders visible peer cursor badges, hides invisible ones, and marks drawing pulse', () => {
    const badges: CollabOverlayBadge[] = [
      {
        peerId: 'p1',
        displayName: 'Maya',
        color: '#2563eb',
        role: 'editor',
        x: 120,
        y: 240,
        visible: true,
        isDrawing: true,
      },
      {
        peerId: 'p2',
        displayName: 'Hidden Peer',
        color: '#dc2626',
        role: 'viewer',
        x: 50,
        y: 60,
        visible: false,
        isDrawing: false,
      },
    ];

    render(
      <CollabCursorsOverlay
        badges={badges}
        isViewerMode={false}
        requiresLoginToEdit={false}
        followingPeerName={null}
        onSignInToEdit={vi.fn()}
        onStopFollowing={vi.fn()}
      />,
    );

    const mayaBadge = screen.getByTestId('collab-cursor-p1');
    expect(mayaBadge.style.transform).toMatch(/^translate3d\(120px,\s*240px,\s*0(px)?\)$/);
    expect(mayaBadge.getAttribute('data-drawing')).toBe('true');
    expect(screen.getByTestId('collab-cursor-pulse-p1')).toBeTruthy();
    expect(screen.getByText('Maya')).toBeTruthy();

    expect(screen.queryByTestId('collab-cursor-p2')).toBeNull();
    expect(screen.queryByText('Hidden Peer')).toBeNull();
  });

  it('renders Viewer Mode banner with Sign in to draw CTA and Following banner with Stop Following button', () => {
    const onSignInToEdit = vi.fn();
    const onStopFollowing = vi.fn();

    render(
      <CollabCursorsOverlay
        badges={[]}
        isViewerMode={true}
        requiresLoginToEdit={true}
        followingPeerName="Raka"
        onSignInToEdit={onSignInToEdit}
        onStopFollowing={onStopFollowing}
      />,
    );

    expect(screen.getByText('Viewer Mode (Read-only)')).toBeTruthy();
    const signInBtn = screen.getByRole('button', { name: /Sign in to draw/i });
    fireEvent.click(signInBtn);
    expect(onSignInToEdit).toHaveBeenCalledTimes(1);

    expect(screen.getByText('Following Raka')).toBeTruthy();
    const stopBtn = screen.getByRole('button', { name: /Stop Following/i });
    fireEvent.click(stopBtn);
    expect(onStopFollowing).toHaveBeenCalledTimes(1);
  });

  it('omits Sign in to draw button when viewer mode does not require login to edit', () => {
    render(
      <CollabCursorsOverlay
        badges={[]}
        isViewerMode={true}
        requiresLoginToEdit={false}
        followingPeerName={null}
        onSignInToEdit={vi.fn()}
        onStopFollowing={vi.fn()}
      />,
    );

    expect(screen.getByText('Viewer Mode (Read-only)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign in to draw/i })).toBeNull();
  });
});
