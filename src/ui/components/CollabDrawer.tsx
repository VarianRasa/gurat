import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  Focus,
  GripHorizontal,
  Headphones,
  Lock,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  RotateCcw,
  Send,
  Trash2,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CollabVoiceStateSnapshot } from '../../engine/collab/CollabProtocol';
import { useGuratStore, type CollabDrawerTab } from '../store/useGuratStore';
import type {
  CollabConnectionStatus,
  CollabUiChatMessage,
  CollabUiPeer,
} from './CollabModal';

export interface CollabDrawerProps {
  open: boolean;
  activeTab: CollabDrawerTab;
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
  unreadChatCount: number;
  error: string | null;
  busy?: boolean;
  voiceState?: CollabVoiceStateSnapshot;
  onTabChange(tab: CollabDrawerTab): void;
  onClose(): void;
  onLeaveRoom(): void;
  onEndRoomForAll(): void;
  onToggleFollowPeer(peerId: string): void;
  onSendChat(text: string): void;
  onJoinVoice?(): void;
  onLeaveVoice?(): void;
  onToggleSelfMute?(): void;
  onSetSelfVolume?(volume: number): void;
  onSetMasterVolume?(volume: number): void;
  onToggleDeafen?(): void;
  onTogglePeerMute?(peerId: string): void;
  onSetPeerVolume?(peerId: string, volume: number): void;
}

const CHAT_GROUP_WINDOW_MS = 3 * 60 * 1000;

function formatRoleLabel(peer: CollabUiPeer): string {
  if (peer.isHost) return 'Host';
  return peer.role === 'editor' ? 'Editor' : 'Viewer';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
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

export function CollabDrawer({
  open,
  activeTab,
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
  unreadChatCount,
  error,
  busy = false,
  voiceState,
  onTabChange,
  onClose,
  onLeaveRoom,
  onEndRoomForAll,
  onToggleFollowPeer,
  onSendChat,
  onJoinVoice,
  onLeaveVoice,
  onToggleSelfMute,
  onSetSelfVolume,
  onSetMasterVolume,
  onToggleDeafen,
  onTogglePeerMute,
  onSetPeerVolume,
}: CollabDrawerProps) {
  const idPrefix = useId();
  const handedness = useGuratStore((s) => s.handedness);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const timelineOnionOpen = useGuratStore((s) => s.timelineOnionOpen);
  const snapshot = useGuratStore((s) => s.snapshot);
  const isLeftHanded = handedness === 'left';

  const hasContextualDock =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null ||
    snapshot.activeTool === 'liquify';

  const panelRef = useRef<HTMLElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [panelOffset, setPanelOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [panelLocked, setPanelLocked] = useState(false);
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'editor' | 'viewer' | null>(null);
  const [chatDraft, setChatDraft] = useState('');

  const panelDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    baseRect: { left: number; top: number; width: number; height: number };
  } | null>(null);

  useEffect(() => {
    setPanelOffset({ x: 0, y: 0 });
  }, [handedness]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || activeTab !== 'chat') return;
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [open, activeTab, chatMessages.length]);

  if (!open || roomId === null) return null;

  const hasMovedPanel = panelOffset.x !== 0 || panelOffset.y !== 0;
  const totalParticipants = (self ? 1 : 0) + peers.length;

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

  const statusText =
    status === 'connected'
      ? rttMs !== null && Number.isFinite(rttMs)
        ? `Live · ${Math.max(0, Math.round(rttMs))} ms`
        : 'Live'
      : status === 'reconnecting'
        ? 'Reconnecting'
        : status === 'error'
          ? 'Error'
          : 'Connecting';

  const handlePanelDragStart = (e: React.PointerEvent<HTMLElement>) => {
    if (panelLocked) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const panelEl = panelRef.current;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();
    panelDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panelOffset.x,
      originY: panelOffset.y,
      baseRect: {
        left: rect.left - panelOffset.x,
        top: rect.top - panelOffset.y,
        width: rect.width,
        height: rect.height,
      },
    };
    setIsDraggingPanel(true);
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported pointer capture in test environments
      }
    }
  };

  const handlePanelDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || panelLocked) return;
    const rawX = drag.originX + (e.clientX - drag.startX);
    const rawY = drag.originY + (e.clientY - drag.startY);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const margin = 8;
    const minX = margin - drag.baseRect.left;
    const maxX = Math.max(minX, vw - margin - drag.baseRect.width - drag.baseRect.left);
    const minY = margin - drag.baseRect.top;
    const maxY = Math.max(
      minY,
      vh - margin - Math.min(drag.baseRect.height, 140) - drag.baseRect.top,
    );
    setPanelOffset({
      x: Math.round(Math.max(minX, Math.min(maxX, rawX))),
      y: Math.round(Math.max(minY, Math.min(maxY, rawY))),
    });
  };

  const handlePanelDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    panelDragRef.current = null;
    setIsDraggingPanel(false);
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        if (!e.currentTarget.hasPointerCapture || e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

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

  const handleChatSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = chatDraft.trim();
    if (!trimmed) return;
    onSendChat(trimmed);
    setChatDraft('');
  };

  return (
    <aside
      ref={panelRef}
      data-testid="collab-drawer"
      data-panel-locked={panelLocked ? 'true' : 'false'}
      aria-label="Collaboration panel"
      style={
        hasMovedPanel
          ? { transform: `translate3d(${panelOffset.x}px, ${panelOffset.y}px, 0)` }
          : undefined
      }
      className={`studio-popover studio-drawer-panel fixed bottom-3 left-3 right-3 z-30 flex w-auto flex-col overflow-hidden rounded-[20px] sm:bottom-[124px] sm:top-[calc(var(--gurat-topbar-h,68px)+8px)] sm:h-auto sm:max-h-[calc(100vh-var(--gurat-topbar-h,68px)-24px)] sm:w-[324px] md:z-20 ${
        isDraggingPanel ? 'select-none shadow-xl' : ''
      } ${
        mobileExpanded
          ? 'top-[calc(var(--gurat-topbar-h,68px)+8px)]'
          : 'top-auto h-[48vh] max-h-[440px]'
      } ${
        isLeftHanded ? 'sm:left-4 sm:right-auto' : 'sm:left-auto sm:right-4'
      } ${
        hasContextualDock
          ? timelineOpen
            ? timelineOnionOpen
              ? 'md:bottom-[340px] md:max-h-[calc(100vh-340px)]'
              : 'md:bottom-[276px] md:max-h-[calc(100vh-276px)]'
            : 'md:bottom-[204px] md:max-h-[calc(100vh-204px)]'
          : timelineOpen && timelineOnionOpen
            ? 'md:bottom-[164px] md:max-h-[calc(100vh-164px)]'
            : 'md:bottom-[124px] md:max-h-[calc(100vh-124px)]'
      }`}
    >
      {/* Tactile drag handle bar: drag to move anywhere, double-click to lock/unlock position */}
      <div
        role="button"
        tabIndex={0}
        data-testid="collab-drawer-handle"
        aria-label={
          panelLocked
            ? 'Collaboration panel locked (double-click to unlock)'
            : 'Move Collaboration panel (double-click to lock)'
        }
        aria-pressed={panelLocked}
        title={
          panelLocked
            ? 'Position locked (double-click to unlock)'
            : 'Drag to move panel · Double-click to lock position'
        }
        onPointerDown={handlePanelDragStart}
        onPointerMove={handlePanelDragMove}
        onPointerUp={handlePanelDragEnd}
        onPointerCancel={handlePanelDragEnd}
        onDoubleClick={() => setPanelLocked((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'l' || e.key === 'L' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setPanelLocked((prev) => !prev);
            return;
          }
          if (panelLocked) return;
          const step = e.shiftKey ? 32 : 12;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x - step, y: p.y }));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x + step, y: p.y }));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x, y: p.y - step }));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x, y: p.y + step }));
          } else if (e.key === '0' || e.key === 'Home') {
            e.preventDefault();
            setPanelOffset({ x: 0, y: 0 });
          }
        }}
        className={`flex touch-none items-center justify-center gap-1.5 border-b border-[var(--studio-divider)]/60 py-1.5 text-[var(--studio-fg-muted)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] ${
          panelLocked
            ? 'cursor-default bg-[var(--studio-surface-subtle)]/70'
            : isDraggingPanel
              ? 'cursor-grabbing bg-[var(--studio-hover)]'
              : 'cursor-grab'
        }`}
      >
        {panelLocked ? (
          <>
            <Lock
              className="h-3 w-3 shrink-0 text-[var(--studio-accent)]"
              strokeWidth={2}
              aria-hidden="true"
            />
            <span className="text-[11px] font-medium tracking-tight text-[var(--studio-fg-muted)]">
              Locked · Double-click to unlock
            </span>
          </>
        ) : (
          <>
            <GripHorizontal className="h-3.5 w-3.5 opacity-70" strokeWidth={1.75} aria-hidden="true" />
            {hasMovedPanel ? (
              <span className="text-[11px] font-medium tracking-tight opacity-75">
                Double-click to lock
              </span>
            ) : null}
          </>
        )}
      </div>

      {/* Header with 3 tabs: People | Voice | Chat + lock/reset/close actions */}
      <div className="flex items-center justify-between gap-1.5 border-b border-[var(--studio-divider)] px-2 py-1.5">
        <div
          role="tablist"
          aria-label="Collaboration sections"
          className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-people`}
            aria-selected={activeTab === 'people'}
            aria-controls={`${idPrefix}-panel-people`}
            onClick={() => onTabChange('people')}
            className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              activeTab === 'people'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            <span>People</span>
            <span className="tabular-nums opacity-75">{totalParticipants}</span>
          </button>

          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-voice`}
            aria-selected={activeTab === 'voice'}
            aria-controls={`${idPrefix}-panel-voice`}
            onClick={() => onTabChange('voice')}
            className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              activeTab === 'voice'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            <span>Voice</span>
            {voiceParticipantCount > 0 ? (
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  isSelfSpeaking ? 'bg-[var(--studio-success)]' : 'bg-[var(--studio-accent)]'
                }`}
                aria-hidden="true"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-chat`}
            aria-selected={activeTab === 'chat'}
            aria-controls={`${idPrefix}-panel-chat`}
            onClick={() => onTabChange('chat')}
            className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              activeTab === 'chat'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            <span>Chat</span>
            {unreadChatCount > 0 && activeTab !== 'chat' ? (
              <span
                data-testid="collab-drawer-chat-badge"
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--studio-accent)] px-1 text-[11px] font-bold tabular-nums leading-none text-white"
              >
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            ) : null}
          </button>
        </div>

        {hasMovedPanel && !panelLocked ? (
          <button
            type="button"
            onClick={() => setPanelOffset({ x: 0, y: 0 })}
            aria-label="Dock Collaboration panel"
            title="Reset panel position"
            className="studio-btn hidden h-10 w-10 shrink-0 sm:inline-flex"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setPanelLocked((prev) => !prev)}
          aria-label={panelLocked ? 'Unlock panel position' : 'Lock panel position'}
          aria-pressed={panelLocked}
          title={panelLocked ? 'Unlock panel position' : 'Lock panel position'}
          className={`studio-btn hidden h-10 w-10 shrink-0 sm:inline-flex ${
            panelLocked ? 'text-[var(--studio-accent)]' : ''
          }`}
        >
          {panelLocked ? (
            <Lock className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
          ) : (
            <Unlock className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-label={mobileExpanded ? 'Half-height sheet' : 'Expand sheet height'}
          aria-expanded={mobileExpanded}
          className="studio-btn shrink-0 sm:hidden"
        >
          {mobileExpanded ? (
            <Minimize2 className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Maximize2 className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Collaboration panel"
          className="studio-btn shrink-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Compact live room status bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-divider)] px-3 py-2 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              status === 'connected'
                ? 'bg-[var(--studio-success)]'
                : status === 'error'
                  ? 'bg-[var(--studio-danger)]'
                  : 'bg-[var(--studio-warning)]'
            }`}
          />
          <span className="truncate font-medium text-[var(--studio-fg)]">
            {projectName || 'Live Session'}
          </span>
        </div>
        <span className="shrink-0 tabular-nums text-[var(--studio-fg-muted)]">{statusText}</span>
      </div>

      {error ? (
        <div
          role="alert"
          className="mx-2.5 mt-2 flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[11.5px] leading-snug text-[var(--studio-danger)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
        </div>
      ) : null}

      {/* TAB 1: PEOPLE & SHARE */}
      {activeTab === 'people' ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-people`}
          aria-labelledby={`${idPrefix}-tab-people`}
          className="studio-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-3"
        >
          {/* Share Links */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                Share Links
              </span>
              <span className="font-mono text-[11px] text-[var(--studio-fg-muted)]">
                {roomId}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!shareUrl}
                onClick={() => void handleCopy('editor', shareUrl)}
                className="studio-chip min-h-10 gap-1.5 px-2.5 text-[11.5px] font-semibold"
              >
                {copiedTarget === 'editor' ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--studio-success)]" strokeWidth={2} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Editor Link</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!viewerUrl}
                onClick={() => void handleCopy('viewer', viewerUrl)}
                className="studio-chip min-h-10 gap-1.5 px-2.5 text-[11.5px] font-semibold"
              >
                {copiedTarget === 'viewer' ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--studio-success)]" strokeWidth={2} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Viewer Link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Collaborators list */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              <Users className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>In Room ({totalParticipants})</span>
            </div>

            <ul className="flex flex-col gap-1.5">
              {self ? (
                <li className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${
                        isSelfSpeaking ? 'ring-2 ring-[var(--studio-success)] ring-offset-1' : ''
                      }`}
                      style={{ backgroundColor: self.color }}
                    >
                      {getInitials(self.displayName)}
                    </span>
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
                  <span className="shrink-0 rounded-full bg-[var(--studio-hover)] px-2 py-0.5 text-[11px] font-medium text-[var(--studio-fg-muted)]">
                    {formatRoleLabel(self)}
                  </span>
                </li>
              ) : null}

              {peers.map((peer) => {
                const isFollowing = followingPeerId === peer.peerId;
                const peerVoice = voiceState?.peers?.[peer.peerId];
                const isPeerInVoice = Boolean(peerVoice?.joined || peer.voiceJoined);
                const isPeerMuted = Boolean(
                  peerVoice?.localMuted || (peerVoice?.remoteMuted ?? peer.voiceMuted),
                );
                const isPeerSpeaking = Boolean(
                  isPeerInVoice && peerVoice?.speaking && !isPeerMuted,
                );

                return (
                  <li
                    key={peer.peerId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${
                          isPeerSpeaking ? 'ring-2 ring-[var(--studio-success)] ring-offset-1' : ''
                        }`}
                        style={{ backgroundColor: peer.color }}
                      >
                        {getInitials(peer.displayName)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-semibold text-[var(--studio-fg)]">
                          {peer.displayName}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--studio-fg-muted)]">
                          <span>{formatRoleLabel(peer)}</span>
                          {isPeerInVoice ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  isPeerSpeaking
                                    ? 'font-semibold text-[var(--studio-success)]'
                                    : isPeerMuted
                                      ? 'text-[var(--studio-danger)]'
                                      : ''
                                }
                              >
                                {isPeerSpeaking ? 'Speaking' : isPeerMuted ? 'Muted' : 'In Voice'}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {isPeerInVoice ? (
                        <button
                          type="button"
                          aria-label={
                            peerVoice?.localMuted
                              ? `Unmute ${peer.displayName}`
                              : `Mute ${peer.displayName}`
                          }
                          aria-pressed={Boolean(peerVoice?.localMuted)}
                          onClick={() => onTogglePeerMute?.(peer.peerId)}
                          className={`studio-btn h-10 w-10 shrink-0 ${
                            peerVoice?.localMuted ? 'text-[var(--studio-danger)]' : ''
                          }`}
                        >
                          {peerVoice?.localMuted ? (
                            <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                          )}
                        </button>
                      ) : null}

                      <button
                        type="button"
                        aria-label={`Follow ${peer.displayName}`}
                        aria-pressed={isFollowing}
                        title={isFollowing ? 'Stop following camera' : `Follow ${peer.displayName}`}
                        onClick={() => onToggleFollowPeer(peer.peerId)}
                        className={`studio-chip min-h-10 gap-1 px-2.5 text-[11.5px] font-semibold ${
                          isFollowing ? 'studio-chip-active' : ''
                        }`}
                      >
                        <Focus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                        <span>{isFollowing ? 'Following' : 'Follow'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-auto flex flex-col gap-1.5 border-t border-[var(--studio-divider)] pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={onLeaveRoom}
              className="studio-chip min-h-10 w-full justify-center gap-2 text-[12px] font-semibold"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              <span>Leave Session</span>
            </button>
            {self?.isHost === true ? (
              <button
                type="button"
                disabled={busy}
                onClick={onEndRoomForAll}
                className="studio-chip min-h-10 w-full justify-center gap-2 border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[12px] font-semibold text-[var(--studio-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span>End Room for All</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 2: VOICE SETTINGS */}
      {activeTab === 'voice' ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-voice`}
          aria-labelledby={`${idPrefix}-tab-voice`}
          className="studio-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
              <div>
                <p className="text-[12.5px] font-semibold text-[var(--studio-fg)]">Voice Channel</p>
                <p className="text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                  {voiceParticipantCount} in voice
                </p>
              </div>
            </div>

            {!isVoiceJoined ? (
              <button
                type="button"
                disabled={busy || isVoiceConnecting || status !== 'connected'}
                onClick={() => onJoinVoice?.()}
                className="studio-chip studio-chip-active min-h-10 shrink-0 gap-1.5 px-3.5 text-[12px] font-semibold"
              >
                <Mic className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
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
                className="studio-chip min-h-10 shrink-0 gap-1.5 border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 text-[12px] font-semibold text-[var(--studio-danger)]"
              >
                <PhoneOff className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span>Leave</span>
              </button>
            )}
          </div>

          {voiceState?.error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[11.5px] leading-snug text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{voiceState.error}</span>
            </div>
          ) : null}

          {isVoiceJoined && voiceState ? (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-label={voiceState.selfMuted ? 'Unmute microphone' : 'Mute microphone'}
                  aria-pressed={voiceState.selfMuted}
                  onClick={() => onToggleSelfMute?.()}
                  className={`studio-chip min-h-10 gap-1.5 text-[12px] font-semibold ${
                    voiceState.selfMuted
                      ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                      : ''
                  }`}
                >
                  {voiceState.selfMuted ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Muted</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Mic On</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  aria-label={voiceState.deafened ? 'Undeafen audio' : 'Deafen audio'}
                  aria-pressed={voiceState.deafened}
                  onClick={() => onToggleDeafen?.()}
                  className={`studio-chip min-h-10 gap-1.5 text-[12px] font-semibold ${
                    voiceState.deafened
                      ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                      : ''
                  }`}
                >
                  {voiceState.deafened ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Deafened</span>
                    </>
                  ) : (
                    <>
                      <Headphones className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>Audio On</span>
                    </>
                  )}
                </button>
              </div>

              {/* Microphone level bar */}
              <div
                className="flex items-center gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5"
                aria-label="Microphone activity"
              >
                <span
                  className={`shrink-0 text-[11.5px] font-semibold ${
                    isSelfSpeaking
                      ? 'text-[var(--studio-success)]'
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

              {/* Input & Output gain */}
              <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2">
                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-drawer-mic-vol`} className="font-medium text-[var(--studio-fg-muted)]">
                      My Mic Volume
                    </label>
                    <span className="tabular-nums font-medium">{selfMicVolumePct}%</span>
                  </div>
                  <input
                    id={`${idPrefix}-drawer-mic-vol`}
                    type="range"
                    min={0}
                    max={200}
                    step={5}
                    aria-label="My microphone volume"
                    value={selfMicVolumePct}
                    onChange={(e) => onSetSelfVolume?.(Number(e.target.value) / 100)}
                    className="studio-slider w-full"
                  />
                </div>

                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-drawer-master-vol`} className="font-medium text-[var(--studio-fg-muted)]">
                      Master Volume
                    </label>
                    <span className="tabular-nums font-medium">{masterVolumePct}%</span>
                  </div>
                  <input
                    id={`${idPrefix}-drawer-master-vol`}
                    type="range"
                    min={0}
                    max={200}
                    step={5}
                    aria-label="Master voice volume"
                    value={masterVolumePct}
                    onChange={(e) => onSetMasterVolume?.(Number(e.target.value) / 100)}
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              {/* Per-peer audio controls */}
              {peers.some((p) => Boolean(voiceState.peers?.[p.peerId]?.joined || p.voiceJoined)) ? (
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                    Participants in Voice
                  </span>
                  {peers
                    .filter((p) => Boolean(voiceState.peers?.[p.peerId]?.joined || p.voiceJoined))
                    .map((peer) => {
                      const pv = voiceState.peers?.[peer.peerId];
                      const volPct = Math.round((pv?.volume ?? 1) * 100);
                      const isMuted = Boolean(pv?.localMuted);
                      return (
                        <div
                          key={peer.peerId}
                          className="flex flex-col gap-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12px] font-semibold">
                              {peer.displayName}
                            </span>
                            <button
                              type="button"
                              aria-label={
                                isMuted ? `Unmute ${peer.displayName}` : `Mute ${peer.displayName}`
                              }
                              aria-pressed={isMuted}
                              onClick={() => onTogglePeerMute?.(peer.peerId)}
                              className={`studio-btn h-10 w-10 shrink-0 ${
                                isMuted ? 'text-[var(--studio-danger)]' : ''
                              }`}
                            >
                              {isMuted ? (
                                <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                              )}
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={200}
                              step={5}
                              aria-label={`Volume for ${peer.displayName}`}
                              value={volPct}
                              onChange={(e) =>
                                onSetPeerVolume?.(peer.peerId, Number(e.target.value) / 100)
                              }
                              className="studio-slider min-w-0 flex-1"
                            />
                            <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                              {volPct}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              ) : null}
            </>
          ) : (
            <p className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-3 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
              Join voice to talk live while sketching together. You can mute, deafen, and adjust each collaborator&apos;s volume here.
            </p>
          )}
        </div>
      ) : null}

      {/* TAB 3: REDESIGNED ROOM CHAT WITH MESSAGE BUBBLES */}
      {activeTab === 'chat' ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-chat`}
          aria-labelledby={`${idPrefix}-tab-chat`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div
            ref={chatListRef}
            data-testid="collab-drawer-chat-list"
            className="studio-scrollbar flex flex-1 flex-col overflow-y-auto px-3 py-3"
          >
            {chatMessages.length === 0 ? (
              <div className="my-auto flex flex-col items-center gap-2 px-4 py-6 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)]">
                  <MessageSquare className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <p className="text-[12.5px] font-medium text-[var(--studio-fg)]">
                  Room chat is quiet
                </p>
                <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                  Share feedback or notes with everyone in this 3D canvas.
                </p>
              </div>
            ) : (
              chatMessages.map((msg, index) => {
                const isSelf = self !== null && msg.peerId === self.peerId;
                const prev = index > 0 ? chatMessages[index - 1] : null;
                const isGroupedWithPrev =
                  prev !== null &&
                  prev.peerId === msg.peerId &&
                  Math.abs(msg.createdAt - prev.createdAt) <= CHAT_GROUP_WINDOW_MS;
                const timeLabel = formatChatTime(msg.createdAt);

                return (
                  <div
                    key={msg.id}
                    data-testid="collab-chat-bubble"
                    data-sender={isSelf ? 'self' : 'peer'}
                    className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} ${
                      isGroupedWithPrev ? 'mt-1' : index === 0 ? '' : 'mt-3'
                    }`}
                  >
                    {!isGroupedWithPrev ? (
                      <div
                        className={`mb-1 flex items-center gap-1.5 px-1 ${
                          isSelf ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        {!isSelf ? (
                          <span
                            aria-hidden="true"
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                            style={{ backgroundColor: msg.color }}
                          >
                            {getInitials(msg.displayName)}
                          </span>
                        ) : null}
                        <span className="max-w-[140px] truncate text-[11.5px] font-semibold text-[var(--studio-fg)]">
                          {isSelf ? 'You' : msg.displayName}
                        </span>
                        {!isSelf && msg.role === 'viewer' ? (
                          <span className="rounded-full bg-[var(--studio-hover)] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--studio-fg-muted)]">
                            Viewer
                          </span>
                        ) : null}
                        {timeLabel ? (
                          <span className="text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                            {timeLabel}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    <div
                      className={`max-w-[85%] break-words px-3 py-2 text-[12.5px] leading-relaxed ${
                        isSelf
                          ? 'rounded-2xl rounded-br-md bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                          : 'rounded-2xl rounded-bl-md border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)]'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form
            onSubmit={handleChatSubmit}
            className="flex items-center gap-1.5 border-t border-[var(--studio-divider)] p-2.5"
          >
            <input
              type="text"
              aria-label="Room chat message"
              value={chatDraft}
              onChange={(e) => setChatDraft(e.target.value)}
              placeholder="Write a message..."
              maxLength={400}
              disabled={busy}
              className="h-10 min-h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[12.5px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
            />
            <button
              type="submit"
              aria-label="Send chat message"
              disabled={busy || chatDraft.trim().length === 0}
              className="studio-btn studio-btn-active h-10 w-10 min-h-10 min-w-10 shrink-0"
            >
              <Send className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
            </button>
          </form>
        </div>
      ) : null}
    </aside>
  );
}
