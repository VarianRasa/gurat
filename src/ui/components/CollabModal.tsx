import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  Focus,
  Headphones,
  Link2,
  LogIn,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CollabVoiceStateSnapshot } from '../../engine/collab/CollabProtocol';

export interface CollabUiPeer {
  peerId: string;
  displayName: string;
  username: string | null;
  color: string;
  role: 'editor' | 'viewer';
  isHost: boolean;
  voiceJoined?: boolean;
  voiceMuted?: boolean;
}

export interface CollabUiChatMessage {
  id: string;
  peerId: string;
  displayName: string;
  color: string;
  role: 'editor' | 'viewer';
  text: string;
  createdAt: number;
}

export type CollabConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface CollabModalProps {
  open: boolean;
  status: CollabConnectionStatus;
  roomId: string | null;
  projectName: string | null;
  shareUrl: string | null;
  viewerUrl: string | null;
  self: CollabUiPeer | null;
  peers: CollabUiPeer[];
  followingPeerId: string | null;
  rttMs: number | null;
  chatMessages: CollabUiChatMessage[];
  isLoggedIn: boolean;
  currentUserDisplayName: string | null;
  error: string | null;
  busy?: boolean;
  onClose(): void;
  onOpenAuth(): void;
  onCreateRoom(): void;
  onJoinRoom(input: string, guestName?: string): void;
  onLeaveRoom(): void;
  onEndRoomForAll(): void;
  onToggleFollowPeer(peerId: string): void;
  onSendChat(text: string): void;
  voiceState?: CollabVoiceStateSnapshot;
  onJoinVoice?(): void;
  onLeaveVoice?(): void;
  onToggleSelfMute?(): void;
  onSetSelfVolume?(volume: number): void;
  onSetMasterVolume?(volume: number): void;
  onToggleDeafen?(): void;
  onTogglePeerMute?(peerId: string): void;
  onSetPeerVolume?(peerId: string, volume: number): void;
}

function formatRoleLabel(peer: CollabUiPeer): string {
  if (peer.isHost) return 'Host';
  return peer.role === 'editor' ? 'Editor' : 'Viewer';
}

function formatStatusLabel(status: CollabConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'Live';
    case 'connecting':
      return 'Connecting...';
    case 'reconnecting':
      return 'Reconnecting...';
    case 'error':
      return 'Connection Error';
    default:
      return 'Offline';
  }
}

function formatChatTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function CollabModal({
  open,
  status,
  roomId,
  projectName,
  shareUrl,
  viewerUrl,
  self,
  peers,
  followingPeerId,
  rttMs,
  chatMessages,
  isLoggedIn,
  currentUserDisplayName,
  error,
  busy = false,
  onClose,
  onOpenAuth,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onEndRoomForAll,
  onToggleFollowPeer,
  onSendChat,
  voiceState,
  onJoinVoice,
  onLeaveVoice,
  onToggleSelfMute,
  onSetSelfVolume,
  onSetMasterVolume,
  onToggleDeafen,
  onTogglePeerMute,
  onSetPeerVolume,
}: CollabModalProps) {
  const idPrefix = useId();
  const [roomInput, setRoomInput] = useState('');
  const [guestName, setGuestName] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [copiedTarget, setCopiedTarget] = useState<'editor' | 'viewer' | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setCopiedTarget(null);
    }
  }, [open]);

  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chatMessages.length]);

  if (!open) return null;

  const isInRoom = roomId !== null;
  const totalParticipants = (self ? 1 : 0) + peers.length;
  const statusLabel = formatStatusLabel(status);

  const isVoiceJoined = Boolean(voiceState?.joined);
  const isVoiceConnecting = Boolean(voiceState?.connecting);
  const selfInVoice = Boolean(isVoiceJoined || self?.voiceJoined);
  const remoteVoiceIds = new Set<string>();
  for (const peer of peers) {
    if (voiceState?.peers?.[peer.peerId]?.joined || peer.voiceJoined) {
      remoteVoiceIds.add(peer.peerId);
    }
  }
  if (voiceState?.peers) {
    for (const [peerId, peerAudio] of Object.entries(voiceState.peers)) {
      if (peerAudio.joined && peerId !== self?.peerId) {
        remoteVoiceIds.add(peerId);
      }
    }
  }
  const voiceParticipantCount = (selfInVoice ? 1 : 0) + remoteVoiceIds.size;
  const selfMicVolumePct = Math.round((voiceState?.selfVolume ?? 1) * 100);
  const masterVolumePct = Math.round((voiceState?.masterVolume ?? 1) * 100);
  const selfLevelPct = Math.max(
    0,
    Math.min(100, Math.round((voiceState?.selfMuted ? 0 : (voiceState?.selfLevel ?? 0)) * 100)),
  );
  const isSelfSpeaking = Boolean(
    isVoiceJoined && voiceState?.selfSpeaking && !voiceState?.selfMuted,
  );
  const selfVoiceStatusLabel = voiceState?.selfMuted
    ? 'Muted'
    : isSelfSpeaking
      ? 'Speaking'
      : 'Idle';

  const networkLatencyText =
    status === 'reconnecting'
      ? 'Reconnecting'
      : rttMs !== null && Number.isFinite(rttMs)
        ? `Sync: ${Math.max(0, Math.round(rttMs))} ms`
        : 'Connecting';

  const handleCopy = async (kind: 'editor' | 'viewer', url: string | null) => {
    if (!url) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
      }
      setCopiedTarget(kind);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTarget(null);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleJoinSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedRoom = roomInput.trim();
    if (!trimmedRoom || busy) return;
    const trimmedGuest = guestName.trim();
    if (!isLoggedIn && trimmedGuest.length > 0) {
      onJoinRoom(trimmedRoom, trimmedGuest);
    } else {
      onJoinRoom(trimmedRoom);
    }
  };

  const handleChatSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = chatDraft.trim();
    if (!trimmed || busy) return;
    onSendChat(trimmed);
    setChatDraft('');
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Live Collaboration"
        className="studio-popover flex max-h-[min(90vh,760px)] w-[min(504px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radio
                className="h-4 w-4 shrink-0 text-[var(--studio-accent)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]">
                Live Collaboration
              </h2>
            </div>
            {projectName ? (
              <p className="mt-0.5 truncate text-[11.5px] text-[var(--studio-fg-muted)]">
                {projectName}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live collaboration modal"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scrollbar flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 break-words">{error}</span>
            </div>
          ) : null}

          {!isInRoom ? (
            <>
              {/* Access Rules */}
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-3 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
                <p className="font-medium text-[var(--studio-fg)]">How live access works</p>
                <p className="mt-1">
                  Logged-in Gurat accounts can host rooms and draw together in real time. Guests
                  without an account join in Viewer mode (read-only).
                </p>
              </div>

              {/* Start Live Session */}
              <section
                className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4"
                aria-label="Start a live session"
              >
                <div className="flex flex-col gap-1">
                  <h3 className="text-[13.5px] font-semibold text-[var(--studio-fg)]">
                    Start Live Session
                  </h3>
                  <p className="text-[12px] text-[var(--studio-fg-muted)]">
                    {isLoggedIn
                      ? `Host this 3D canvas as ${currentUserDisplayName ?? 'your account'} and invite collaborators.`
                      : 'Sign in with your Gurat account to host a session or draw with others.'}
                  </p>
                </div>

                {isLoggedIn ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onCreateRoom}
                    className="studio-chip studio-chip-active min-h-10 w-full gap-2 rounded-2xl py-2.5 text-[13px] font-semibold"
                  >
                    <Radio className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                    <span>Start Live Session</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onOpenAuth}
                    className="studio-chip studio-chip-active min-h-10 w-full gap-2 rounded-2xl py-2.5 text-[13px] font-semibold"
                  >
                    <LogIn className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                    <span>Sign in to Host or Edit</span>
                  </button>
                )}
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Join Session Form */}
              <form
                onSubmit={handleJoinSubmit}
                className="flex flex-col gap-3"
                aria-label="Join a live session"
              >
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Join via Share Link or Room Code</span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${idPrefix}-room-input`}
                    className="text-[12px] font-medium text-[var(--studio-fg)]"
                  >
                    Room link or code
                  </label>
                  <input
                    id={`${idPrefix}-room-input`}
                    type="text"
                    aria-label="Room link or code"
                    value={roomInput}
                    onChange={(e) => setRoomInput(e.target.value)}
                    placeholder="Paste share link or enter room code"
                    disabled={busy}
                    className="h-10 min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                  />
                </div>

                {!isLoggedIn ? (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-guest-name`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Guest display name (optional)
                    </label>
                    <input
                      id={`${idPrefix}-guest-name`}
                      type="text"
                      aria-label="Guest display name"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="How others see you in Viewer mode"
                      maxLength={40}
                      disabled={busy}
                      className="h-10 min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                    />
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={busy || roomInput.trim().length === 0}
                  className="studio-chip min-h-10 w-full gap-2 rounded-2xl border border-[var(--studio-border)] py-2.5 text-[13px] font-semibold"
                >
                  <Users className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                  <span>Join Session</span>
                </button>
              </form>
            </>
          ) : (
            <>
              {/* Live Status & Honest Latency Readout */}
              <section
                aria-label="Session status"
                className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 rounded-full ${
                        status === 'connected'
                          ? 'bg-[var(--studio-axis-y)]'
                          : status === 'error'
                            ? 'bg-[var(--studio-danger)]'
                            : 'animate-pulse bg-[var(--studio-accent)]'
                      }`}
                    />
                    <span className="text-[13px] font-semibold text-[var(--studio-fg)]">
                      {statusLabel}
                    </span>
                    <span className="rounded-md bg-[var(--studio-hover)] px-2 py-0.5 font-mono text-[11px] text-[var(--studio-fg-muted)]">
                      {roomId}
                    </span>
                  </div>

                  {self ? (
                    <span className="inline-flex items-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--studio-fg)]">
                      {formatRoleLabel(self)}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                  <span className="rounded-lg bg-[var(--studio-surface-elevated)] px-2.5 py-1 font-medium text-[var(--studio-fg)]">
                    Local: 0 ms
                  </span>
                  <span className="rounded-lg bg-[var(--studio-surface-elevated)] px-2.5 py-1 font-medium text-[var(--studio-fg)]">
                    {networkLatencyText}
                  </span>
                </div>
              </section>

              {/* Share Links */}
              <section className="flex flex-col gap-2.5" aria-label="Share links">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Share Links</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={!shareUrl}
                    onClick={() => {
                      void handleCopy('editor', shareUrl);
                    }}
                    className="studio-chip min-h-10 gap-2 rounded-2xl border border-[var(--studio-border)] px-3.5 text-[12.5px] font-semibold"
                  >
                    {copiedTarget === 'editor' ? (
                      <>
                        <Check
                          className="h-4 w-4 text-[var(--studio-axis-y)]"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        <span>Copy Editor Link</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!viewerUrl}
                    onClick={() => {
                      void handleCopy('viewer', viewerUrl);
                    }}
                    className="studio-chip min-h-10 gap-2 rounded-2xl border border-[var(--studio-border)] px-3.5 text-[12.5px] font-semibold"
                  >
                    {copiedTarget === 'viewer' ? (
                      <>
                        <Check
                          className="h-4 w-4 text-[var(--studio-axis-y)]"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        <span>Copy Viewer Link</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Voice Chat */}
              <section
                aria-label="Voice chat"
                className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Mic
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                      Voice Chat
                    </h3>
                    <span className="rounded-full bg-[var(--studio-surface-elevated)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                      {voiceParticipantCount} in voice
                    </span>
                  </div>

                  {!isVoiceJoined ? (
                    <button
                      type="button"
                      disabled={busy || isVoiceConnecting || status !== 'connected'}
                      title={
                        status !== 'connected'
                          ? 'Wait for the live room connection before joining voice chat'
                          : 'Join live voice chat'
                      }
                      onClick={() => onJoinVoice?.()}
                      className="studio-chip studio-chip-active min-h-10 shrink-0 gap-1.5 rounded-xl px-3.5 text-[12.5px] font-semibold"
                    >
                      <Mic className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                      <span>
                        {isVoiceConnecting
                          ? 'Joining...'
                          : status !== 'connected'
                            ? 'Connecting...'
                            : 'Join Voice'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onLeaveVoice?.()}
                      className="studio-chip min-h-10 shrink-0 gap-1.5 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 text-[12.5px] font-semibold text-[var(--studio-danger)]"
                    >
                      <PhoneOff className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                      <span>Leave Voice</span>
                    </button>
                  )}
                </div>

                {voiceState?.error ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[12px] leading-snug text-[var(--studio-danger)]"
                  >
                    <AlertCircle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 break-words">{voiceState.error}</span>
                  </div>
                ) : null}

                {isVoiceJoined && voiceState ? (
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-label={voiceState.selfMuted ? 'Unmute microphone' : 'Mute microphone'}
                        aria-pressed={voiceState.selfMuted}
                        onClick={() => onToggleSelfMute?.()}
                        className={`studio-chip min-h-10 shrink-0 gap-1.5 rounded-xl px-3 text-[12px] font-semibold ${
                          voiceState.selfMuted
                            ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                        }`}
                      >
                        {voiceState.selfMuted ? (
                          <>
                            <MicOff className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                            <span>Muted</span>
                          </>
                        ) : (
                          <>
                            <Mic className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                            <span>Mic On</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        aria-label={voiceState.deafened ? 'Undeafen audio' : 'Deafen audio'}
                        aria-pressed={voiceState.deafened}
                        onClick={() => onToggleDeafen?.()}
                        className={`studio-chip min-h-10 shrink-0 gap-1.5 rounded-xl px-3 text-[12px] font-semibold ${
                          voiceState.deafened
                            ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                        }`}
                      >
                        {voiceState.deafened ? (
                          <>
                            <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                            <span>Deafened</span>
                          </>
                        ) : (
                          <>
                            <Headphones
                              className="h-3.5 w-3.5"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                            <span>Audio On</span>
                          </>
                        )}
                      </button>

                      <div
                        className="flex min-h-10 min-w-[128px] flex-1 items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3"
                        aria-label="Microphone activity"
                      >
                        <span
                          className={`shrink-0 text-[11.5px] font-semibold ${
                            isSelfSpeaking
                              ? 'text-[var(--studio-axis-y)]'
                              : voiceState.selfMuted
                                ? 'text-[var(--studio-danger)]'
                                : 'text-[var(--studio-fg-muted)]'
                          }`}
                        >
                          {selfVoiceStatusLabel}
                        </span>
                        <div
                          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--studio-track)]"
                          aria-hidden="true"
                        >
                          <div
                            className={`h-full rounded-full transition-[width] duration-75 ${
                              isSelfSpeaking ? 'bg-[var(--studio-success)]' : 'bg-[var(--studio-fg-muted)]'
                            }`}
                            style={{ width: `${selfLevelPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-0.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-1">
                      <div className="flex items-center gap-2.5">
                        <label
                          htmlFor={`${idPrefix}-self-mic-volume`}
                          className="w-24 shrink-0 text-[11.5px] font-medium text-[var(--studio-fg-muted)]"
                        >
                          My Mic Volume
                        </label>
                        <input
                          id={`${idPrefix}-self-mic-volume`}
                          type="range"
                          min={0}
                          max={200}
                          step={5}
                          aria-label="My microphone volume"
                          value={selfMicVolumePct}
                          onChange={(e) => onSetSelfVolume?.(Number(e.target.value) / 100)}
                          className="studio-slider min-w-0 flex-1"
                        />
                        <span className="w-11 shrink-0 text-right text-[11.5px] font-medium tabular-nums text-[var(--studio-fg)]">
                          {selfMicVolumePct}%
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <label
                          htmlFor={`${idPrefix}-master-voice-volume`}
                          className="w-24 shrink-0 text-[11.5px] font-medium text-[var(--studio-fg-muted)]"
                        >
                          Master Volume
                        </label>
                        <input
                          id={`${idPrefix}-master-voice-volume`}
                          type="range"
                          min={0}
                          max={200}
                          step={5}
                          aria-label="Master voice volume"
                          value={masterVolumePct}
                          onChange={(e) => onSetMasterVolume?.(Number(e.target.value) / 100)}
                          className="studio-slider min-w-0 flex-1"
                        />
                        <span className="w-11 shrink-0 text-right text-[11.5px] font-medium tabular-nums text-[var(--studio-fg)]">
                          {masterVolumePct}%
                        </span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Collaborators */}
              <section className="flex flex-col gap-2.5" aria-label="Collaborators">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                    <Users className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>Collaborators ({totalParticipants})</span>
                  </div>
                </div>

                <ul className="flex flex-col gap-2">
                  {self ? (
                    <li className="flex items-center justify-between gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={`h-3 w-3 shrink-0 rounded-full ${
                            isSelfSpeaking
                              ? 'ring-2 ring-[var(--studio-success)]'
                              : 'ring-2 ring-[var(--studio-surface-elevated)]'
                          }`}
                          style={{ backgroundColor: self.color }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[12.5px] font-semibold text-[var(--studio-fg)]">
                            {self.displayName} (You)
                          </p>
                          {self.username ? (
                            <p className="truncate text-[11px] text-[var(--studio-fg-muted)]">
                              @{self.username}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-[var(--studio-hover)] px-2.5 py-1 text-[11px] font-medium text-[var(--studio-fg-muted)]">
                        {formatRoleLabel(self)}
                      </span>
                    </li>
                  ) : null}

                  {peers.map((peer) => {
                    const isFollowing = followingPeerId === peer.peerId;
                    const peerVoice = voiceState?.peers?.[peer.peerId];
                    const isPeerInVoice = Boolean(peerVoice?.joined || peer.voiceJoined);
                    const isPeerLocalMuted = Boolean(peerVoice?.localMuted);
                    const isPeerRemoteMuted = Boolean(peerVoice?.remoteMuted ?? peer.voiceMuted);
                    const isPeerSpeaking = Boolean(
                      isPeerInVoice &&
                        peerVoice?.speaking &&
                        !isPeerLocalMuted &&
                        !isPeerRemoteMuted,
                    );
                    const peerVolumePct = Math.round((peerVoice?.volume ?? 1) * 100);
                    const peerVoiceTag = isPeerSpeaking
                      ? 'Speaking'
                      : isPeerLocalMuted || isPeerRemoteMuted
                        ? 'Muted'
                        : 'Voice';

                    return (
                      <li
                        key={peer.peerId}
                        className="flex flex-col gap-1.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className={`h-3 w-3 shrink-0 rounded-full ${
                                isPeerSpeaking
                                  ? 'ring-2 ring-[var(--studio-success)]'
                                  : 'ring-2 ring-[var(--studio-surface-elevated)]'
                              }`}
                              style={{ backgroundColor: peer.color }}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-[12.5px] font-semibold text-[var(--studio-fg)]">
                                  {peer.displayName}
                                </p>
                                <span className="shrink-0 rounded-full bg-[var(--studio-hover)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--studio-fg-muted)]">
                                  {formatRoleLabel(peer)}
                                </span>
                                {isPeerInVoice ? (
                                  <span
                                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                                      isPeerSpeaking
                                        ? 'bg-[var(--studio-axis-y-bg)] text-[var(--studio-axis-y)]'
                                        : isPeerLocalMuted || isPeerRemoteMuted
                                          ? 'bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                                          : 'bg-[var(--studio-hover)] text-[var(--studio-fg-muted)]'
                                    }`}
                                  >
                                    {peerVoiceTag}
                                  </span>
                                ) : null}
                              </div>
                              {peer.username ? (
                                <p className="truncate text-[11px] text-[var(--studio-fg-muted)]">
                                  @{peer.username}
                                </p>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isPeerInVoice ? (
                              <button
                                type="button"
                                aria-label={
                                  isPeerLocalMuted
                                    ? `Unmute ${peer.displayName}`
                                    : `Mute ${peer.displayName}`
                                }
                                aria-pressed={isPeerLocalMuted}
                                onClick={() => onTogglePeerMute?.(peer.peerId)}
                                className={`studio-chip min-h-10 min-w-10 shrink-0 rounded-xl px-2.5 text-[12px] font-semibold ${
                                  isPeerLocalMuted
                                    ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                                    : ''
                                }`}
                              >
                                {isPeerLocalMuted ? (
                                  <VolumeX
                                    className="h-3.5 w-3.5"
                                    strokeWidth={1.8}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Volume2
                                    className="h-3.5 w-3.5"
                                    strokeWidth={1.8}
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            ) : null}

                            <button
                              type="button"
                              aria-label={`Follow ${peer.displayName}`}
                              aria-pressed={isFollowing}
                              onClick={() => onToggleFollowPeer(peer.peerId)}
                              className={`studio-chip min-h-10 shrink-0 gap-1.5 rounded-xl px-3 text-[12px] font-semibold ${
                                isFollowing ? 'studio-chip-active' : ''
                              }`}
                            >
                              <Focus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                              <span>{isFollowing ? 'Following' : 'Follow'}</span>
                            </button>
                          </div>
                        </div>

                        {isPeerInVoice && isVoiceJoined ? (
                          <div className="flex items-center gap-2.5 border-t border-[var(--studio-divider)] pt-1">
                            <label
                              htmlFor={`${idPrefix}-peer-vol-${peer.peerId}`}
                              className="shrink-0 text-[11px] font-medium text-[var(--studio-fg-muted)]"
                            >
                              Volume
                            </label>
                            <input
                              id={`${idPrefix}-peer-vol-${peer.peerId}`}
                              type="range"
                              min={0}
                              max={200}
                              step={5}
                              aria-label={`Volume for ${peer.displayName}`}
                              value={peerVolumePct}
                              onChange={(e) =>
                                onSetPeerVolume?.(peer.peerId, Number(e.target.value) / 100)
                              }
                              className="studio-slider min-w-0 flex-1"
                            />
                            <span className="w-10 shrink-0 text-right text-[11px] font-medium tabular-nums text-[var(--studio-fg)]">
                              {peerVolumePct}%
                            </span>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Room Chat */}
              <section className="flex flex-col gap-2.5" aria-label="Room chat">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Room Chat</span>
                </div>

                <div
                  ref={chatListRef}
                  className="studio-scrollbar flex max-h-52 min-h-[112px] flex-col overflow-y-auto rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3"
                >
                  {chatMessages.length === 0 ? (
                    <p className="my-auto text-center text-[12px] text-[var(--studio-fg-muted)]">
                      No messages yet. Say hello to your collaborators.
                    </p>
                  ) : (
                    chatMessages.map((msg, index) => {
                      const isSelf = self !== null && msg.peerId === self.peerId;
                      const prev = index > 0 ? chatMessages[index - 1] : null;
                      const isGrouped =
                        prev !== null &&
                        prev.peerId === msg.peerId &&
                        Math.abs(msg.createdAt - prev.createdAt) <= 180000;
                      const timeLabel = formatChatTime(msg.createdAt);
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} ${
                            isGrouped ? 'mt-1' : index === 0 ? '' : 'mt-2.5'
                          }`}
                        >
                          {!isGrouped ? (
                            <div
                              className={`mb-1 flex items-center gap-1.5 px-1 text-[11.5px] ${
                                isSelf ? 'flex-row-reverse' : 'flex-row'
                              }`}
                            >
                              {!isSelf ? (
                                <span
                                  aria-hidden="true"
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: msg.color }}
                                />
                              ) : null}
                              <span className="truncate font-semibold text-[var(--studio-fg)]">
                                {isSelf ? 'You' : msg.displayName}
                              </span>
                              {!isSelf && msg.role === 'viewer' ? (
                                <span className="rounded-full bg-[var(--studio-hover)] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--studio-fg-muted)]">
                                  Viewer
                                </span>
                              ) : null}
                              {timeLabel ? (
                                <span className="shrink-0 text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                                  {timeLabel}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          <div
                            className={`max-w-[84%] break-words px-3 py-2 text-[12.5px] leading-snug ${
                              isSelf
                                ? 'rounded-2xl rounded-br-md bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                                : 'rounded-2xl rounded-bl-md border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg)]'
                            }`}
                          >
                            {msg.text}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleChatSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label="Room chat message"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Send a message..."
                    maxLength={400}
                    disabled={busy}
                    className="h-10 min-h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={busy || chatDraft.trim().length === 0}
                    className="studio-chip studio-chip-active min-h-10 shrink-0 gap-1.5 rounded-xl px-4 text-[12.5px] font-semibold"
                  >
                    <Send className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                    <span>Send</span>
                  </button>
                </form>
              </section>
            </>
          )}
        </div>

        {/* Connected Footer Actions */}
        {isInRoom ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-divider)] px-5 py-3.5">
            <button
              type="button"
              disabled={busy}
              onClick={onLeaveRoom}
              className="studio-chip min-h-10 gap-2 rounded-2xl border border-[var(--studio-border)] px-4 text-[12.5px] font-semibold"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              <span>Leave Session</span>
            </button>

            {self?.isHost === true ? (
              <button
                type="button"
                disabled={busy}
                onClick={onEndRoomForAll}
                className="studio-chip min-h-10 gap-2 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-4 text-[12.5px] font-semibold text-[var(--studio-danger)]"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                <span>End Room for All</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
