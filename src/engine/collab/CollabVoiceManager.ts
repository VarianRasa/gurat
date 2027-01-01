export interface VoiceIceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface VoicePeerAudioState {
  peerId: string;
  joined: boolean;
  remoteMuted: boolean;
  localMuted: boolean;
  volume: number;
  speaking: boolean;
  level: number;
  connected: boolean;
}

export interface VoiceStateSnapshot {
  joined: boolean;
  connecting: boolean;
  selfMuted: boolean;
  selfVolume: number;
  masterVolume: number;
  deafened: boolean;
  selfSpeaking: boolean;
  selfLevel: number;
  peers: Record<string, VoicePeerAudioState>;
  error: string | null;
}

export interface VoiceSignalOut {
  targetPeerId: string;
  signalType: 'offer' | 'answer' | 'ice';
  sdp?: string;
  candidate?: VoiceIceCandidatePayload;
}

export interface VoiceSignalIn {
  fromPeerId: string;
  signalType: 'offer' | 'answer' | 'ice';
  sdp?: string;
  candidate?: VoiceIceCandidatePayload;
}

export type VoiceSignalMessage = VoiceSignalOut | VoiceSignalIn;

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

export interface CollabVoiceCallbacks {
  onStateChange: (state: VoiceStateSnapshot) => void;
  onSendVoiceJoin: (muted: boolean) => void;
  onSendVoiceLeave: () => void;
  onSendVoiceMute: (muted: boolean) => void;
  onSendSignal: (signal: VoiceSignalOut) => void;
}

export interface CollabVoiceDependencies {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  createAudioContext?: () => AudioContext | null;
  createAudioElement?: () => HTMLAudioElement | null;
  iceServers?: RTCIceServer[];
  pollIntervalMs?: number;
}

interface PeerPreference {
  localMuted: boolean;
  volume: number;
}

interface PeerAudioPipeline {
  stream: MediaStream | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  gainNode: GainNode | null;
  analyserNode: AnalyserNode | null;
  analyserBuffer: Uint8Array<ArrayBuffer> | null;
  audioElement: HTMLAudioElement | null;
  usesFallbackPlayback: boolean;
}

interface PeerConnectionEntry {
  peerId: string;
  pc: RTCPeerConnection;
  hasRemoteDescription: boolean;
  pendingIceCandidates: RTCIceCandidateInit[];
  audio: PeerAudioPipeline;
}

const MIN_VOLUME = 0;
const MAX_VOLUME = 2;
const DEFAULT_POLL_INTERVAL_MS = 100;
const SPEAKING_THRESHOLD = 0.06;
const LEVEL_CHANGE_EPSILON = 0.03;
const MAX_QUEUED_ICE_CANDIDATES = 200;

export function createDefaultVoiceState(): VoiceStateSnapshot {
  return {
    joined: false,
    connecting: false,
    selfMuted: false,
    selfVolume: 1,
    masterVolume: 1,
    deafened: false,
    selfSpeaking: false,
    selfLevel: 0,
    peers: {},
    error: null,
  };
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(MIN_VOLUME, Math.min(MAX_VOLUME, value));
}

function clampElementVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function formatMicError(err: unknown): string {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  const message =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';
  const lower = `${name} ${message}`.toLowerCase();

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    lower.includes('permission') ||
    lower.includes('denied')
  ) {
    return 'Microphone permission denied. Allow microphone access in your browser settings to join voice chat.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found. Connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is currently in use by another application.';
  }
  return 'Could not access microphone. Check your browser settings and try again.';
}

function stopMediaStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  try {
    const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
    for (const track of tracks) {
      try {
        track.stop();
      } catch {
        // Ignore track stop errors during cleanup.
      }
    }
  } catch {
    // Ignore stream inspection errors during cleanup.
  }
}

function setStreamAudioTracksEnabled(stream: MediaStream | null, enabled: boolean): void {
  if (!stream) return;
  try {
    const tracks =
      typeof stream.getAudioTracks === 'function'
        ? stream.getAudioTracks()
        : typeof stream.getTracks === 'function'
          ? stream.getTracks()
          : [];
    for (const track of tracks) {
      track.enabled = enabled;
    }
  } catch {
    // Ignore track update errors.
  }
}

function safeDisconnectNode(node: AudioNode | null): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // Ignore disconnect errors if already disconnected.
  }
}

function cleanupAudioElement(el: HTMLAudioElement | null): void {
  if (!el) return;
  try {
    if (typeof el.pause === 'function') {
      el.pause();
    }
  } catch {
    // Ignore pause errors.
  }
  try {
    el.srcObject = null;
  } catch {
    // Ignore srcObject cleanup errors.
  }
  try {
    if (el.parentNode) {
      el.parentNode.removeChild(el);
    } else if (typeof el.remove === 'function') {
      el.remove();
    }
  } catch {
    // Ignore DOM removal errors.
  }
}

function createDefaultAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    return new AudioCtx();
  } catch {
    return null;
  }
}

function createDefaultAudioElement(): HTMLAudioElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  try {
    return document.createElement('audio');
  } catch {
    return null;
  }
}

function measureAnalyserLevel(
  analyser: AnalyserNode,
  existingBuffer: Uint8Array<ArrayBuffer> | null
): { level: number; buffer: Uint8Array<ArrayBuffer> } {
  const size = Math.max(32, analyser.fftSize || 256);
  const buffer =
    existingBuffer && existingBuffer.length === size
      ? existingBuffer
      : new Uint8Array(new ArrayBuffer(size));
  analyser.getByteTimeDomainData(buffer);
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const centered = (buffer[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  const scaled = Math.min(1, rms * 3.5);
  const rounded = Math.round(scaled * 100) / 100;
  return { level: rounded, buffer };
}

export class CollabVoiceManager {
  private readonly callbacks: CollabVoiceCallbacks;
  private readonly deps: CollabVoiceDependencies;
  private readonly iceServers: RTCIceServer[];
  private readonly pollIntervalMs: number;

  private state: VoiceStateSnapshot = createDefaultVoiceState();
  private selfPeerId: string | null = null;
  private sessionGeneration = 0;
  private disposed = false;

  private rawMicStream: MediaStream | null = null;
  private outgoingStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private localSourceNode: MediaStreamAudioSourceNode | null = null;
  private localGainNode: GainNode | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localAnalyserBuffer: Uint8Array<ArrayBuffer> | null = null;
  private localDestinationNode: MediaStreamAudioDestinationNode | null = null;
  private masterGainNode: GainNode | null = null;
  private levelPollTimer: ReturnType<typeof setInterval> | null = null;

  private readonly peerConnections = new Map<string, PeerConnectionEntry>();
  private readonly peerPrefs = new Map<string, PeerPreference>();

  constructor(callbacks: CollabVoiceCallbacks, deps: CollabVoiceDependencies = {}) {
    this.callbacks = callbacks;
    this.deps = deps;
    this.iceServers = deps.iceServers ?? DEFAULT_ICE_SERVERS;
    this.pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  getState(): VoiceStateSnapshot {
    const peersCopy: Record<string, VoicePeerAudioState> = {};
    for (const [peerId, peer] of Object.entries(this.state.peers)) {
      peersCopy[peerId] = { ...peer };
    }
    return {
      ...this.state,
      peers: peersCopy,
    };
  }

  async joinVoice(
    selfPeerId: string,
    existingVoicePeers?: Array<{ peerId: string; muted: boolean }>
  ): Promise<boolean> {
    if (this.disposed) return false;
    if (this.state.joined) {
      if (existingVoicePeers) {
        this.registerExistingVoicePeers(selfPeerId, existingVoicePeers);
      }
      return true;
    }
    if (this.state.connecting) return false;

    const generation = ++this.sessionGeneration;
    this.selfPeerId = selfPeerId;
    this.state.connecting = true;
    this.state.error = null;
    this.emitState();

    const getUserMediaFn = this.resolveGetUserMedia();
    if (!getUserMediaFn) {
      this.state.connecting = false;
      this.state.joined = false;
      this.state.error = 'Voice chat requires a microphone and HTTPS browser support.';
      this.emitState();
      return false;
    }

    let rawStream: MediaStream;
    try {
      rawStream = await getUserMediaFn({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (generation !== this.sessionGeneration || this.disposed) {
        return false;
      }
      this.state.connecting = false;
      this.state.joined = false;
      this.state.error = formatMicError(err);
      this.emitState();
      return false;
    }

    if (generation !== this.sessionGeneration || this.disposed) {
      stopMediaStreamTracks(rawStream);
      return false;
    }

    this.rawMicStream = rawStream;
    this.setupAudioGraph(rawStream);
    this.syncLocalAudioSettings();

    this.state.connecting = false;
    this.state.joined = true;
    this.state.error = null;

    if (existingVoicePeers) {
      for (const peer of existingVoicePeers) {
        if (!peer.peerId || peer.peerId === selfPeerId) continue;
        this.upsertPeerState(peer.peerId, {
          joined: true,
          remoteMuted: Boolean(peer.muted),
        });
      }
    }

    this.emitState();
    this.callbacks.onSendVoiceJoin(this.state.selfMuted);
    this.startLevelPolling();

    // Establish peer connections with all peers currently in voice chat.
    for (const peer of Object.values(this.state.peers)) {
      if (peer.joined && peer.peerId !== selfPeerId) {
        this.ensurePeerConnection(peer.peerId);
      }
    }

    return true;
  }

  leaveVoice(notifyServer = true): void {
    const wasActive = this.state.joined || this.state.connecting;
    this.sessionGeneration += 1;

    this.stopLevelPolling();
    this.cleanupAllPeerConnections();
    this.teardownAudioGraph();

    this.state.joined = false;
    this.state.connecting = false;
    this.state.selfSpeaking = false;
    this.state.selfLevel = 0;
    this.state.error = null;

    for (const peer of Object.values(this.state.peers)) {
      peer.connected = false;
      peer.speaking = false;
      peer.level = 0;
    }

    this.emitState();

    if (notifyServer && wasActive) {
      this.callbacks.onSendVoiceLeave();
    }
  }

  setSelfMuted(muted: boolean): void {
    const nextMuted = Boolean(muted);
    const changed = this.state.selfMuted !== nextMuted;
    this.state.selfMuted = nextMuted;
    if (nextMuted) {
      this.state.selfSpeaking = false;
      this.state.selfLevel = 0;
    }
    this.syncLocalAudioSettings();
    if (changed) {
      this.emitState();
      if (this.state.joined) {
        this.callbacks.onSendVoiceMute(nextMuted);
      }
    }
  }

  setSelfVolume(volume: number): void {
    const clamped = clampVolume(volume);
    const changed = this.state.selfVolume !== clamped;
    this.state.selfVolume = clamped;
    this.syncLocalAudioSettings();
    if (changed) {
      this.emitState();
    }
  }

  setMasterVolume(volume: number): void {
    const clamped = clampVolume(volume);
    const changed = this.state.masterVolume !== clamped;
    this.state.masterVolume = clamped;
    this.syncMasterAudioSettings();
    if (changed) {
      this.emitState();
    }
  }

  setDeafened(deafened: boolean): void {
    const nextDeafened = Boolean(deafened);
    const changed = this.state.deafened !== nextDeafened;
    this.state.deafened = nextDeafened;
    this.syncMasterAudioSettings();
    if (changed) {
      this.emitState();
    }
  }

  setPeerMuted(peerId: string, localMuted: boolean): void {
    if (!peerId) return;
    const nextMuted = Boolean(localMuted);
    const pref = this.getOrCreatePeerPref(peerId);
    pref.localMuted = nextMuted;

    const peerState = this.state.peers[peerId];
    if (peerState) {
      peerState.localMuted = nextMuted;
      if (nextMuted) {
        peerState.speaking = false;
        peerState.level = 0;
      }
    }

    this.syncPeerAudioOutput(peerId);
    this.emitState();
  }

  setPeerVolume(peerId: string, volume: number): void {
    if (!peerId) return;
    const clamped = clampVolume(volume);
    const pref = this.getOrCreatePeerPref(peerId);
    pref.volume = clamped;

    const peerState = this.state.peers[peerId];
    if (peerState) {
      peerState.volume = clamped;
    }

    this.syncPeerAudioOutput(peerId);
    this.emitState();
  }

  handleRemoteVoiceState(peerId: string, joined: boolean, remoteMuted: boolean): void {
    if (!peerId || peerId === this.selfPeerId) return;

    if (joined) {
      const peer = this.upsertPeerState(peerId, {
        joined: true,
        remoteMuted: Boolean(remoteMuted),
      });
      if (peer.remoteMuted) {
        peer.speaking = false;
        peer.level = 0;
      }
      this.emitState();

      if (this.state.joined) {
        this.ensurePeerConnection(peerId);
      }
    } else {
      this.cleanupPeerConnection(peerId);
      const existing = this.state.peers[peerId];
      if (existing) {
        existing.joined = false;
        existing.remoteMuted = false;
        existing.connected = false;
        existing.speaking = false;
        existing.level = 0;
        this.emitState();
      }
    }
  }

  handlePeerLeftRoom(peerId: string): void {
    if (!peerId) return;
    const hadPeer = Boolean(this.state.peers[peerId]);
    const hadConn = this.peerConnections.has(peerId);
    this.cleanupPeerConnection(peerId);
    if (hadPeer) {
      delete this.state.peers[peerId];
    }
    if (hadPeer || hadConn) {
      this.emitState();
    }
  }

  async handleIncomingSignal(signal: VoiceSignalIn): Promise<void> {
    if (this.disposed || !this.state.joined || !this.selfPeerId) return;
    const { fromPeerId, signalType } = signal;
    if (!fromPeerId || fromPeerId === this.selfPeerId) return;

    if (!this.state.peers[fromPeerId] || !this.state.peers[fromPeerId].joined) {
      this.upsertPeerState(fromPeerId, { joined: true });
      this.emitState();
    }

    const entry = this.getOrCreatePeerConnection(fromPeerId);
    if (!entry) return;

    const generation = this.sessionGeneration;

    try {
      if (signalType === 'offer') {
        if (!signal.sdp) return;

        // Avoid glare if both peers somehow tried to offer at once.
        if (entry.pc.signalingState === 'have-local-offer') {
          if (this.selfPeerId < fromPeerId) {
            return;
          }
          try {
            await entry.pc.setLocalDescription({ type: 'rollback' });
          } catch {
            // If rollback is unsupported, recreate the connection cleanly.
            this.cleanupPeerConnection(fromPeerId);
            const fresh = this.getOrCreatePeerConnection(fromPeerId);
            if (!fresh) return;
            await this.acceptOfferAndReply(fresh, signal.sdp, generation);
            return;
          }
        }

        await this.acceptOfferAndReply(entry, signal.sdp, generation);
        return;
      }

      if (signalType === 'answer') {
        if (!signal.sdp) return;
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
        if (!this.isEntryActive(fromPeerId, entry, generation)) return;
        entry.hasRemoteDescription = true;
        await this.flushPendingIceCandidates(entry, generation);
        return;
      }

      if (signalType === 'ice') {
        if (!signal.candidate || !signal.candidate.candidate) return;
        const init: RTCIceCandidateInit = {
          candidate: signal.candidate.candidate,
          sdpMid: signal.candidate.sdpMid ?? null,
          sdpMLineIndex: signal.candidate.sdpMLineIndex ?? null,
        };
        if (!entry.hasRemoteDescription && !entry.pc.remoteDescription) {
          if (entry.pendingIceCandidates.length < MAX_QUEUED_ICE_CANDIDATES) {
            entry.pendingIceCandidates.push(init);
          }
        } else {
          await this.safeAddIceCandidate(entry.pc, init);
        }
      }
    } catch {
      // Ignore malformed or stale remote signaling messages without crashing voice chat.
    }
  }

  dispose(): void {
    this.leaveVoice(false);
    this.disposed = true;
    this.selfPeerId = null;
    this.state.peers = {};
    this.peerPrefs.clear();
  }

  private resolveGetUserMedia():
    | ((constraints: MediaStreamConstraints) => Promise<MediaStream>)
    | null {
    if (this.deps.getUserMedia) {
      return this.deps.getUserMedia;
    }
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      return (constraints) => navigator.mediaDevices.getUserMedia(constraints);
    }
    return null;
  }

  private createPeerConnectionInstance(): RTCPeerConnection | null {
    const config: RTCConfiguration = { iceServers: this.iceServers };
    if (this.deps.createPeerConnection) {
      return this.deps.createPeerConnection(config);
    }
    if (typeof RTCPeerConnection === 'undefined') {
      return null;
    }
    return new RTCPeerConnection(config);
  }

  private createAudioContextInstance(): AudioContext | null {
    if (this.deps.createAudioContext) {
      try {
        return this.deps.createAudioContext();
      } catch {
        return null;
      }
    }
    return createDefaultAudioContext();
  }

  private createAudioElementInstance(): HTMLAudioElement | null {
    if (this.deps.createAudioElement) {
      try {
        return this.deps.createAudioElement();
      } catch {
        return null;
      }
    }
    return createDefaultAudioElement();
  }

  private setupAudioGraph(rawStream: MediaStream): void {
    const ctx = this.createAudioContextInstance();
    if (!ctx) {
      this.audioContext = null;
      this.outgoingStream = rawStream;
      return;
    }

    this.audioContext = ctx;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }

    try {
      const masterGain = ctx.createGain();
      masterGain.gain.value = this.state.deafened ? 0 : this.state.masterVolume;
      masterGain.connect(ctx.destination);
      this.masterGainNode = masterGain;

      if (
        typeof ctx.createMediaStreamSource === 'function' &&
        typeof ctx.createMediaStreamDestination === 'function' &&
        typeof ctx.createAnalyser === 'function'
      ) {
        const source = ctx.createMediaStreamSource(rawStream);
        const localGain = ctx.createGain();
        localGain.gain.value = this.state.selfMuted ? 0 : this.state.selfVolume;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const destination = ctx.createMediaStreamDestination();

        source.connect(localGain);
        localGain.connect(analyser);
        localGain.connect(destination);

        this.localSourceNode = source;
        this.localGainNode = localGain;
        this.localAnalyser = analyser;
        this.localAnalyserBuffer = null;
        this.localDestinationNode = destination;
        this.outgoingStream = destination.stream;
      } else {
        this.outgoingStream = rawStream;
      }
    } catch {
      // Fallback cleanly to raw mic stream if Web Audio graph creation fails.
      this.outgoingStream = rawStream;
    }
  }

  private teardownAudioGraph(): void {
    safeDisconnectNode(this.localSourceNode);
    safeDisconnectNode(this.localGainNode);
    safeDisconnectNode(this.localAnalyser);
    safeDisconnectNode(this.localDestinationNode);
    safeDisconnectNode(this.masterGainNode);

    this.localSourceNode = null;
    this.localGainNode = null;
    this.localAnalyser = null;
    this.localAnalyserBuffer = null;
    this.localDestinationNode = null;
    this.masterGainNode = null;

    if (this.outgoingStream && this.outgoingStream !== this.rawMicStream) {
      stopMediaStreamTracks(this.outgoingStream);
    }
    stopMediaStreamTracks(this.rawMicStream);
    this.outgoingStream = null;
    this.rawMicStream = null;

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (typeof ctx.close === 'function') {
        void ctx.close().catch(() => {});
      }
    }
  }

  private syncLocalAudioSettings(): void {
    const enabled = !this.state.selfMuted;
    setStreamAudioTracksEnabled(this.rawMicStream, enabled);
    if (this.outgoingStream && this.outgoingStream !== this.rawMicStream) {
      setStreamAudioTracksEnabled(this.outgoingStream, enabled);
    }
    if (this.localGainNode) {
      this.localGainNode.gain.value = this.state.selfMuted ? 0 : this.state.selfVolume;
    }
  }

  private syncMasterAudioSettings(): void {
    if (this.masterGainNode) {
      this.masterGainNode.gain.value = this.state.deafened ? 0 : this.state.masterVolume;
    }
    for (const peerId of this.peerConnections.keys()) {
      this.syncPeerAudioOutput(peerId);
    }
  }

  private syncPeerAudioOutput(peerId: string): void {
    const entry = this.peerConnections.get(peerId);
    if (!entry) return;

    const pref = this.getOrCreatePeerPref(peerId);
    if (entry.audio.gainNode) {
      entry.audio.gainNode.gain.value = pref.localMuted ? 0 : pref.volume;
    }

    if (entry.audio.audioElement && entry.audio.usesFallbackPlayback) {
      entry.audio.audioElement.muted = this.state.deafened || pref.localMuted;
      entry.audio.audioElement.volume = clampElementVolume(
        pref.volume * this.state.masterVolume
      );
    }
  }

  private registerExistingVoicePeers(
    selfPeerId: string,
    existingVoicePeers: Array<{ peerId: string; muted: boolean }>
  ): void {
    let changed = false;
    for (const peer of existingVoicePeers) {
      if (!peer.peerId || peer.peerId === selfPeerId) continue;
      this.upsertPeerState(peer.peerId, {
        joined: true,
        remoteMuted: Boolean(peer.muted),
      });
      changed = true;
      this.ensurePeerConnection(peer.peerId);
    }
    if (changed) {
      this.emitState();
    }
  }

  private getOrCreatePeerPref(peerId: string): PeerPreference {
    let pref = this.peerPrefs.get(peerId);
    if (!pref) {
      pref = { localMuted: false, volume: 1 };
      this.peerPrefs.set(peerId, pref);
    }
    return pref;
  }

  private upsertPeerState(
    peerId: string,
    patch: Partial<Omit<VoicePeerAudioState, 'peerId'>>
  ): VoicePeerAudioState {
    const pref = this.getOrCreatePeerPref(peerId);
    const existing = this.state.peers[peerId];
    const next: VoicePeerAudioState = existing
      ? {
          ...existing,
          ...patch,
          localMuted: patch.localMuted ?? pref.localMuted,
          volume: patch.volume ?? pref.volume,
        }
      : {
          peerId,
          joined: patch.joined ?? false,
          remoteMuted: patch.remoteMuted ?? false,
          localMuted: patch.localMuted ?? pref.localMuted,
          volume: patch.volume ?? pref.volume,
          speaking: patch.speaking ?? false,
          level: patch.level ?? 0,
          connected: patch.connected ?? false,
        };
    this.state.peers[peerId] = next;
    return next;
  }

  private ensurePeerConnection(peerId: string): void {
    if (!this.state.joined || !this.selfPeerId || peerId === this.selfPeerId) return;
    const existing = this.peerConnections.get(peerId);
    if (
      existing &&
      existing.pc.connectionState !== 'closed' &&
      existing.pc.connectionState !== 'failed'
    ) {
      return;
    }

    const entry = this.getOrCreatePeerConnection(peerId);
    if (!entry) return;

    // Deterministic offerer rule: lexicographically smaller peerId creates the offer.
    if (this.selfPeerId < peerId) {
      void this.createAndSendOffer(entry, this.sessionGeneration);
    }
  }

  private getOrCreatePeerConnection(peerId: string): PeerConnectionEntry | null {
    const existing = this.peerConnections.get(peerId);
    if (existing && existing.pc.connectionState !== 'closed') {
      return existing;
    }
    if (existing) {
      this.cleanupPeerConnection(peerId);
    }

    const pc = this.createPeerConnectionInstance();
    if (!pc) return null;

    const entry: PeerConnectionEntry = {
      peerId,
      pc,
      hasRemoteDescription: false,
      pendingIceCandidates: [],
      audio: {
        stream: null,
        sourceNode: null,
        gainNode: null,
        analyserNode: null,
        analyserBuffer: null,
        audioElement: null,
        usesFallbackPlayback: false,
      },
    };

    if (this.outgoingStream) {
      const tracks =
        typeof this.outgoingStream.getAudioTracks === 'function'
          ? this.outgoingStream.getAudioTracks()
          : typeof this.outgoingStream.getTracks === 'function'
            ? this.outgoingStream.getTracks()
            : [];
      for (const track of tracks) {
        pc.addTrack(track, this.outgoingStream);
      }
    }

    pc.onicecandidate = (event: RTCPeerConnectionIceEvent) => {
      if (this.peerConnections.get(peerId) !== entry) return;
      if (!event.candidate || !event.candidate.candidate) return;
      this.callbacks.onSendSignal({
        targetPeerId: peerId,
        signalType: 'ice',
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
        },
      });
    };

    pc.ontrack = (event: RTCTrackEvent) => {
      if (this.peerConnections.get(peerId) !== entry) return;
      this.attachRemoteTrack(entry, event);
    };

    const handleConnectionChange = () => {
      if (this.peerConnections.get(peerId) !== entry) return;
      const peerState = this.state.peers[peerId];
      if (!peerState) return;
      const state = pc.connectionState;
      const iceState = pc.iceConnectionState;
      const isConnected =
        state === 'connected' || iceState === 'connected' || iceState === 'completed';
      const isDisconnected =
        state === 'disconnected' ||
        state === 'failed' ||
        state === 'closed' ||
        iceState === 'disconnected' ||
        iceState === 'failed' ||
        iceState === 'closed';

      const nextConnected = isConnected ? true : isDisconnected ? false : peerState.connected;
      if (peerState.connected !== nextConnected) {
        peerState.connected = nextConnected;
        if (!nextConnected) {
          peerState.speaking = false;
          peerState.level = 0;
        }
        this.emitState();
      }
    };

    pc.onconnectionstatechange = handleConnectionChange;
    pc.oniceconnectionstatechange = handleConnectionChange;

    this.peerConnections.set(peerId, entry);
    return entry;
  }

  private async createAndSendOffer(
    entry: PeerConnectionEntry,
    generation: number
  ): Promise<void> {
    try {
      const offer = await entry.pc.createOffer();
      if (!this.isEntryActive(entry.peerId, entry, generation)) return;
      await entry.pc.setLocalDescription(offer);
      if (!this.isEntryActive(entry.peerId, entry, generation)) return;
      const sdp = offer.sdp ?? entry.pc.localDescription?.sdp ?? '';
      if (!sdp) return;
      this.callbacks.onSendSignal({
        targetPeerId: entry.peerId,
        signalType: 'offer',
        sdp,
      });
    } catch {
      // Ignore offer creation errors if connection closed mid-negotiation.
    }
  }

  private async acceptOfferAndReply(
    entry: PeerConnectionEntry,
    sdp: string,
    generation: number
  ): Promise<void> {
    await entry.pc.setRemoteDescription({ type: 'offer', sdp });
    if (!this.isEntryActive(entry.peerId, entry, generation)) return;
    entry.hasRemoteDescription = true;
    await this.flushPendingIceCandidates(entry, generation);

    const answer = await entry.pc.createAnswer();
    if (!this.isEntryActive(entry.peerId, entry, generation)) return;
    await entry.pc.setLocalDescription(answer);
    if (!this.isEntryActive(entry.peerId, entry, generation)) return;
    const answerSdp = answer.sdp ?? entry.pc.localDescription?.sdp ?? '';
    if (!answerSdp) return;
    this.callbacks.onSendSignal({
      targetPeerId: entry.peerId,
      signalType: 'answer',
      sdp: answerSdp,
    });
  }

  private async flushPendingIceCandidates(
    entry: PeerConnectionEntry,
    generation: number
  ): Promise<void> {
    while (entry.pendingIceCandidates.length > 0) {
      if (!this.isEntryActive(entry.peerId, entry, generation)) return;
      const next = entry.pendingIceCandidates.shift();
      if (next) {
        await this.safeAddIceCandidate(entry.pc, next);
      }
    }
  }

  private async safeAddIceCandidate(
    pc: RTCPeerConnection,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    try {
      await pc.addIceCandidate(candidate);
    } catch {
      // Ignore stale ICE candidates.
    }
  }

  private isEntryActive(
    peerId: string,
    entry: PeerConnectionEntry,
    generation: number
  ): boolean {
    return (
      !this.disposed &&
      this.state.joined &&
      this.sessionGeneration === generation &&
      this.peerConnections.get(peerId) === entry
    );
  }

  private attachRemoteTrack(entry: PeerConnectionEntry, event: RTCTrackEvent): void {
    let remoteStream: MediaStream | null =
      event.streams && event.streams.length > 0 ? event.streams[0] : null;
    if (!remoteStream && event.track && typeof MediaStream !== 'undefined') {
      try {
        remoteStream = new MediaStream([event.track]);
      } catch {
        remoteStream = null;
      }
    }
    if (!remoteStream) return;

    this.cleanupPeerAudio(entry);
    entry.audio.stream = remoteStream;

    const pref = this.getOrCreatePeerPref(entry.peerId);
    const ctx = this.audioContext;
    const masterGain = this.masterGainNode;

    if (ctx && masterGain && typeof ctx.createMediaStreamSource === 'function') {
      try {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(remoteStream);
        const gainNode = ctx.createGain();
        gainNode.gain.value = pref.localMuted ? 0 : pref.volume;
        const analyserNode =
          typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
        if (analyserNode) {
          analyserNode.fftSize = 256;
        }

        source.connect(gainNode);
        if (analyserNode) {
          gainNode.connect(analyserNode);
        }
        gainNode.connect(masterGain);

        entry.audio.sourceNode = source;
        entry.audio.gainNode = gainNode;
        entry.audio.analyserNode = analyserNode;
        entry.audio.analyserBuffer = null;
        entry.audio.usesFallbackPlayback = false;

        // Chromium requires a muted audio sink for WebRTC streams routed through Web Audio.
        const sinkEl = this.createAudioElementInstance();
        if (sinkEl) {
          sinkEl.srcObject = remoteStream;
          sinkEl.autoplay = true;
          sinkEl.muted = true;
          if (typeof sinkEl.play === 'function') {
            void sinkEl.play().catch(() => {});
          }
          entry.audio.audioElement = sinkEl;
        }
        return;
      } catch {
        this.cleanupPeerAudio(entry);
        entry.audio.stream = remoteStream;
      }
    }

    // Fallback playback through HTMLAudioElement when Web Audio is unavailable.
    const audioEl = this.createAudioElementInstance();
    if (audioEl) {
      audioEl.srcObject = remoteStream;
      audioEl.autoplay = true;
      audioEl.muted = this.state.deafened || pref.localMuted;
      audioEl.volume = clampElementVolume(pref.volume * this.state.masterVolume);
      if (typeof audioEl.play === 'function') {
        void audioEl.play().catch(() => {});
      }
      entry.audio.audioElement = audioEl;
      entry.audio.usesFallbackPlayback = true;
    }
  }

  private cleanupPeerAudio(entry: PeerConnectionEntry): void {
    safeDisconnectNode(entry.audio.sourceNode);
    safeDisconnectNode(entry.audio.gainNode);
    safeDisconnectNode(entry.audio.analyserNode);
    cleanupAudioElement(entry.audio.audioElement);

    entry.audio.stream = null;
    entry.audio.sourceNode = null;
    entry.audio.gainNode = null;
    entry.audio.analyserNode = null;
    entry.audio.analyserBuffer = null;
    entry.audio.audioElement = null;
    entry.audio.usesFallbackPlayback = false;
  }

  private cleanupPeerConnection(peerId: string): void {
    const entry = this.peerConnections.get(peerId);
    if (!entry) return;
    this.peerConnections.delete(peerId);

    this.cleanupPeerAudio(entry);
    entry.pendingIceCandidates = [];
    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.oniceconnectionstatechange = null;
    try {
      entry.pc.close();
    } catch {
      // Ignore close errors.
    }
  }

  private cleanupAllPeerConnections(): void {
    const peerIds = Array.from(this.peerConnections.keys());
    for (const peerId of peerIds) {
      this.cleanupPeerConnection(peerId);
    }
  }

  private startLevelPolling(): void {
    this.stopLevelPolling();
    this.levelPollTimer = setInterval(() => {
      this.pollSpeakingLevels();
    }, this.pollIntervalMs);
  }

  private stopLevelPolling(): void {
    if (this.levelPollTimer !== null) {
      clearInterval(this.levelPollTimer);
      this.levelPollTimer = null;
    }
  }

  private pollSpeakingLevels(): void {
    if (!this.state.joined || this.disposed) return;

    let changed = false;

    // Self level
    let nextSelfLevel = 0;
    let nextSelfSpeaking = false;
    if (!this.state.selfMuted && this.localAnalyser) {
      const measured = measureAnalyserLevel(this.localAnalyser, this.localAnalyserBuffer);
      this.localAnalyserBuffer = measured.buffer;
      nextSelfLevel = measured.level;
      nextSelfSpeaking = nextSelfLevel >= SPEAKING_THRESHOLD;
    }

    if (
      this.state.selfSpeaking !== nextSelfSpeaking ||
      Math.abs(this.state.selfLevel - nextSelfLevel) >= LEVEL_CHANGE_EPSILON ||
      (nextSelfLevel === 0 && this.state.selfLevel !== 0)
    ) {
      this.state.selfLevel = nextSelfLevel;
      this.state.selfSpeaking = nextSelfSpeaking;
      changed = true;
    }

    // Remote peer levels
    for (const [peerId, entry] of this.peerConnections.entries()) {
      const peerState = this.state.peers[peerId];
      if (!peerState) continue;

      let nextLevel = 0;
      let nextSpeaking = false;
      if (
        peerState.joined &&
        !peerState.remoteMuted &&
        !peerState.localMuted &&
        entry.audio.analyserNode
      ) {
        const measured = measureAnalyserLevel(
          entry.audio.analyserNode,
          entry.audio.analyserBuffer
        );
        entry.audio.analyserBuffer = measured.buffer;
        nextLevel = measured.level;
        nextSpeaking = nextLevel >= SPEAKING_THRESHOLD;
      }

      if (
        peerState.speaking !== nextSpeaking ||
        Math.abs(peerState.level - nextLevel) >= LEVEL_CHANGE_EPSILON ||
        (nextLevel === 0 && peerState.level !== 0)
      ) {
        peerState.level = nextLevel;
        peerState.speaking = nextSpeaking;
        changed = true;
      }
    }

    if (changed) {
      this.emitState();
    }
  }

  private emitState(): void {
    this.callbacks.onStateChange(this.getState());
  }
}
