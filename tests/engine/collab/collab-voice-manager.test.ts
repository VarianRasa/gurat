import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CollabVoiceManager,
  DEFAULT_ICE_SERVERS,
  createDefaultVoiceState,
  type CollabVoiceCallbacks,
  type VoiceSignalOut,
  type VoiceStateSnapshot,
} from '../../../src/engine/collab/CollabVoiceManager';

class MockMediaStreamTrack {
  readonly kind = 'audio';
  enabled = true;
  stopped = false;

  stop(): void {
    this.stopped = true;
  }
}

class MockMediaStream {
  readonly tracks: MockMediaStreamTrack[];

  constructor(tracks: MockMediaStreamTrack[] = [new MockMediaStreamTrack()]) {
    this.tracks = tracks;
  }

  getTracks(): MockMediaStreamTrack[] {
    return this.tracks;
  }

  getAudioTracks(): MockMediaStreamTrack[] {
    return this.tracks;
  }
}

class MockAudioNode {
  connectedTo: MockAudioNode[] = [];
  disconnected = false;

  connect(target: MockAudioNode): MockAudioNode {
    this.connectedTo.push(target);
    return target;
  }

  disconnect(): void {
    this.disconnected = true;
    this.connectedTo = [];
  }
}

class MockGainNode extends MockAudioNode {
  readonly gain = { value: 1 };
}

class MockAnalyserNode extends MockAudioNode {
  fftSize = 256;
  amplitude = 0;

  getByteTimeDomainData(array: Uint8Array): void {
    for (let i = 0; i < array.length; i += 1) {
      const sign = i % 2 === 0 ? 1 : -1;
      array[i] = Math.max(0, Math.min(255, Math.round(128 + sign * this.amplitude)));
    }
  }
}

class MockMediaStreamAudioSourceNode extends MockAudioNode {
  readonly stream: MediaStream;

  constructor(stream: MediaStream) {
    super();
    this.stream = stream;
  }
}

class MockMediaStreamAudioDestinationNode extends MockAudioNode {
  readonly stream = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
}

class MockAudioContext {
  state: AudioContextState = 'running';
  readonly destination = new MockAudioNode();
  closed = false;
  resumed = false;

  readonly gainNodes: MockGainNode[] = [];
  readonly analyserNodes: MockAnalyserNode[] = [];
  readonly sourceNodes: MockMediaStreamAudioSourceNode[] = [];
  readonly destinationNodes: MockMediaStreamAudioDestinationNode[] = [];

  createGain(): GainNode {
    const node = new MockGainNode();
    this.gainNodes.push(node);
    return node as unknown as GainNode;
  }

  createAnalyser(): AnalyserNode {
    const node = new MockAnalyserNode();
    this.analyserNodes.push(node);
    return node as unknown as AnalyserNode;
  }

  createMediaStreamSource(stream: MediaStream): MediaStreamAudioSourceNode {
    const node = new MockMediaStreamAudioSourceNode(stream);
    this.sourceNodes.push(node);
    return node as unknown as MediaStreamAudioSourceNode;
  }

  createMediaStreamDestination(): MediaStreamAudioDestinationNode {
    const node = new MockMediaStreamAudioDestinationNode();
    this.destinationNodes.push(node);
    return node as unknown as MediaStreamAudioDestinationNode;
  }

  async resume(): Promise<void> {
    this.resumed = true;
    this.state = 'running';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
  }
}

class MockAudioElement {
  srcObject: MediaStream | null = null;
  autoplay = false;
  muted = false;
  volume = 1;
  paused = false;
  removed = false;
  playCalls = 0;
  parentNode: { removeChild: (el: MockAudioElement) => void } | null = null;

  async play(): Promise<void> {
    this.playCalls += 1;
  }

  pause(): void {
    this.paused = true;
  }

  remove(): void {
    this.removed = true;
  }
}

class MockRTCPeerConnection {
  readonly config: RTCConfiguration;
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;

  onicecandidate: ((event: RTCPeerConnectionIceEvent) => void) | null = null;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;

  readonly addedTracks: Array<{ track: MediaStreamTrack; stream: MediaStream }> = [];
  readonly addedIceCandidates: RTCIceCandidateInit[] = [];
  closed = false;

  constructor(config: RTCConfiguration) {
    this.config = config;
  }

  addTrack(track: MediaStreamTrack, stream: MediaStream): RTCRtpSender {
    this.addedTracks.push({ track, stream });
    return {} as RTCRtpSender;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'v=0\r\no=mock-offer' };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'v=0\r\no=mock-answer' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
    if (desc.type === 'offer') {
      this.signalingState = 'have-local-offer';
    } else if (desc.type === 'answer' || desc.type === 'rollback') {
      this.signalingState = 'stable';
    }
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    if (desc.type === 'offer') {
      this.signalingState = 'have-remote-offer';
    } else if (desc.type === 'answer') {
      this.signalingState = 'stable';
    }
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.remoteDescription) {
      throw new Error('Remote description not set');
    }
    this.addedIceCandidates.push(candidate);
  }

  close(): void {
    this.closed = true;
    this.connectionState = 'closed';
    this.iceConnectionState = 'closed';
    this.signalingState = 'closed';
  }

  emitIceCandidate(candidate: string, sdpMid = '0', sdpMLineIndex = 0): void {
    this.onicecandidate?.({
      candidate: { candidate, sdpMid, sdpMLineIndex },
    } as unknown as RTCPeerConnectionIceEvent);
  }

  emitTrack(stream: MediaStream): void {
    const track = stream.getAudioTracks()[0];
    this.ontrack?.({
      track,
      streams: [stream],
    } as unknown as RTCTrackEvent);
  }

  emitConnectionState(state: RTCPeerConnectionState): void {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

interface TestHarness {
  manager: CollabVoiceManager;
  states: VoiceStateSnapshot[];
  signals: VoiceSignalOut[];
  joinCalls: boolean[];
  leaveCalls: number;
  muteCalls: boolean[];
  micStream: MockMediaStream;
  audioCtx: MockAudioContext;
  pcs: MockRTCPeerConnection[];
  audioElements: MockAudioElement[];
}

function createHarness(options?: {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  useAudioContext?: boolean;
}): TestHarness {
  const states: VoiceStateSnapshot[] = [];
  const signals: VoiceSignalOut[] = [];
  const joinCalls: boolean[] = [];
  const muteCalls: boolean[] = [];
  let leaveCalls = 0;

  const micStream = new MockMediaStream([new MockMediaStreamTrack()]);
  const audioCtx = new MockAudioContext();
  const pcs: MockRTCPeerConnection[] = [];
  const audioElements: MockAudioElement[] = [];

  const callbacks: CollabVoiceCallbacks = {
    onStateChange: (snapshot) => states.push(snapshot),
    onSendVoiceJoin: (muted) => joinCalls.push(muted),
    onSendVoiceLeave: () => {
      leaveCalls += 1;
    },
    onSendVoiceMute: (muted) => muteCalls.push(muted),
    onSendSignal: (signal) => signals.push(signal),
  };

  const manager = new CollabVoiceManager(callbacks, {
    getUserMedia:
      options?.getUserMedia ??
      (async () => micStream as unknown as MediaStream),
    createPeerConnection: (config) => {
      const pc = new MockRTCPeerConnection(config);
      pcs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
    createAudioContext:
      options?.useAudioContext === false
        ? () => null
        : () => audioCtx as unknown as AudioContext,
    createAudioElement: () => {
      const el = new MockAudioElement();
      audioElements.push(el);
      return el as unknown as HTMLAudioElement;
    },
  });

  return {
    manager,
    states,
    signals,
    joinCalls,
    get leaveCalls() {
      return leaveCalls;
    },
    muteCalls,
    micStream,
    audioCtx,
    pcs,
    audioElements,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('CollabVoiceManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('provides clean default voice state and default STUN ICE servers', () => {
    const defaults = createDefaultVoiceState();
    expect(defaults).toEqual({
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
    });
    expect(DEFAULT_ICE_SERVERS).toEqual([
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
    ]);
  });

  it('sets an honest error state when microphone permission is denied', async () => {
    const deniedErr = new Error('Permission denied');
    deniedErr.name = 'NotAllowedError';
    const harness = createHarness({
      getUserMedia: async () => {
        throw deniedErr;
      },
    });

    const ok = await harness.manager.joinVoice('peer-a');
    expect(ok).toBe(false);

    const state = harness.manager.getState();
    expect(state.joined).toBe(false);
    expect(state.connecting).toBe(false);
    expect(state.error).toContain('Microphone permission denied');
    expect(harness.joinCalls).toEqual([]);
  });

  it('updates localGainNode and track enabled state on self mute and volume changes', async () => {
    const harness = createHarness();
    const ok = await harness.manager.joinVoice('peer-a');
    expect(ok).toBe(true);
    expect(harness.joinCalls).toEqual([false]);

    // gainNodes[0] is masterGainNode, gainNodes[1] is localGainNode.
    const masterGain = harness.audioCtx.gainNodes[0];
    const localGain = harness.audioCtx.gainNodes[1];
    expect(masterGain.gain.value).toBe(1);
    expect(localGain.gain.value).toBe(1);

    const rawTrack = harness.micStream.tracks[0];
    const outgoingTrack = (
      harness.audioCtx.destinationNodes[0].stream as unknown as MockMediaStream
    ).tracks[0];
    expect(rawTrack.enabled).toBe(true);
    expect(outgoingTrack.enabled).toBe(true);

    // Lower outgoing self volume to 0.4
    harness.manager.setSelfVolume(0.4);
    expect(localGain.gain.value).toBeCloseTo(0.4, 5);
    expect(harness.manager.getState().selfVolume).toBeCloseTo(0.4, 5);

    // Mute self -> gain drops to 0, tracks disabled, callback emitted
    harness.manager.setSelfMuted(true);
    expect(localGain.gain.value).toBe(0);
    expect(rawTrack.enabled).toBe(false);
    expect(outgoingTrack.enabled).toBe(false);
    expect(harness.muteCalls).toEqual([true]);

    // Adjust self volume while muted -> stored and clamped, gain remains 0 until unmuted
    harness.manager.setSelfVolume(1.75);
    expect(harness.manager.getState().selfVolume).toBeCloseTo(1.75, 5);
    expect(localGain.gain.value).toBe(0);

    // Unmute self -> gain restores to 1.75, tracks re-enabled
    harness.manager.setSelfMuted(false);
    expect(localGain.gain.value).toBeCloseTo(1.75, 5);
    expect(rawTrack.enabled).toBe(true);
    expect(outgoingTrack.enabled).toBe(true);
    expect(harness.muteCalls).toEqual([true, false]);

    // Clamping bounds [0, 2]
    harness.manager.setSelfVolume(5);
    expect(localGain.gain.value).toBe(2);
    harness.manager.setSelfVolume(-1);
    expect(localGain.gain.value).toBe(0);
  });

  it('updates masterGainNode cleanly on setDeafened and setMasterVolume', async () => {
    const harness = createHarness();
    await harness.manager.joinVoice('peer-a');

    const masterGain = harness.audioCtx.gainNodes[0];
    expect(masterGain.gain.value).toBe(1);

    harness.manager.setMasterVolume(0.5);
    expect(masterGain.gain.value).toBeCloseTo(0.5, 5);
    expect(harness.manager.getState().masterVolume).toBeCloseTo(0.5, 5);

    harness.manager.setDeafened(true);
    expect(masterGain.gain.value).toBe(0);
    expect(harness.manager.getState().deafened).toBe(true);

    // Changing masterVolume while deafened keeps masterGain at 0 until undeafened
    harness.manager.setMasterVolume(1.4);
    expect(masterGain.gain.value).toBe(0);

    harness.manager.setDeafened(false);
    expect(masterGain.gain.value).toBeCloseTo(1.4, 5);
  });

  it('runs a deterministic WebRTC offer/answer handshake and queues early ICE candidates', async () => {
    const peerA = createHarness();
    const peerB = createHarness();

    await peerA.manager.joinVoice('peer-a');
    await peerB.manager.joinVoice('peer-b');

    // Peer B notifies Peer A it joined voice -> peer-a < peer-b so peer-a MUST initiate offer.
    peerA.manager.handleRemoteVoiceState('peer-b', true, false);
    // Peer A notifies Peer B it joined voice -> peer-b > peer-a so peer-b MUST NOT initiate offer.
    peerB.manager.handleRemoteVoiceState('peer-a', true, false);
    await flushMicrotasks();

    expect(peerA.pcs).toHaveLength(1);
    expect(peerA.pcs[0].config.iceServers).toEqual(DEFAULT_ICE_SERVERS);
    expect(peerA.signals).toHaveLength(1);
    expect(peerA.signals[0].signalType).toBe('offer');
    expect(peerA.signals[0].targetPeerId).toBe('peer-b');

    // Peer B should NOT have sent an offer.
    expect(peerB.signals).toHaveLength(0);

    // Simulate an ICE candidate arriving at Peer B BEFORE the offer arrives (must be queued!).
    await peerB.manager.handleIncomingSignal({
      fromPeerId: 'peer-a',
      signalType: 'ice',
      candidate: { candidate: 'candidate:early-1', sdpMid: '0', sdpMLineIndex: 0 },
    });
    expect(peerB.pcs).toHaveLength(1);
    expect(peerB.pcs[0].addedIceCandidates).toHaveLength(0);

    // Now deliver Peer A's offer to Peer B -> Peer B sets remoteDescription, flushes queued ICE, sends answer!
    const offerSignal = peerA.signals[0];
    await peerB.manager.handleIncomingSignal({
      fromPeerId: 'peer-a',
      signalType: 'offer',
      sdp: offerSignal.sdp,
    });
    await flushMicrotasks();

    expect(peerB.pcs[0].addedIceCandidates).toHaveLength(1);
    expect(peerB.pcs[0].addedIceCandidates[0].candidate).toBe('candidate:early-1');
    expect(peerB.signals).toHaveLength(1);
    expect(peerB.signals[0]).toMatchObject({
      targetPeerId: 'peer-a',
      signalType: 'answer',
    });

    // Deliver Peer B's answer to Peer A
    await peerA.manager.handleIncomingSignal({
      fromPeerId: 'peer-b',
      signalType: 'answer',
      sdp: peerB.signals[0].sdp,
    });
    await flushMicrotasks();
    expect(peerA.pcs[0].remoteDescription?.type).toBe('answer');

    // Emit ICE candidate from Peer B -> forwarded to Peer A -> added immediately
    peerB.pcs[0].emitIceCandidate('candidate:post-answer-2', '0', 0);
    const iceSignal = peerB.signals.find((s) => s.signalType === 'ice');
    expect(iceSignal).toBeDefined();

    await peerA.manager.handleIncomingSignal({
      fromPeerId: 'peer-b',
      signalType: 'ice',
      candidate: iceSignal?.candidate,
    });
    expect(peerA.pcs[0].addedIceCandidates).toHaveLength(1);
    expect(peerA.pcs[0].addedIceCandidates[0].candidate).toBe('candidate:post-answer-2');

    // Connection state transition marks peer connected
    peerA.pcs[0].emitConnectionState('connected');
    expect(peerA.manager.getState().peers['peer-b'].connected).toBe(true);
  });

  it('routes remote tracks to isolated per-peer GainNodes and updates only the targeted peer', async () => {
    const harness = createHarness();
    await harness.manager.joinVoice('peer-a', [
      { peerId: 'peer-b', muted: false },
      { peerId: 'peer-c', muted: false },
    ]);
    await flushMicrotasks();

    expect(harness.pcs).toHaveLength(2);
    const pcB = harness.pcs[0];
    const pcC = harness.pcs[1];

    // Trigger remote audio tracks for peer-b and peer-c
    const streamB = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
    const streamC = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
    pcB.emitTrack(streamB);
    pcC.emitTrack(streamC);

    // gainNodes: [0]=master, [1]=local, [2]=peer-b, [3]=peer-c
    const masterGain = harness.audioCtx.gainNodes[0];
    const gainB = harness.audioCtx.gainNodes[2];
    const gainC = harness.audioCtx.gainNodes[3];
    expect(gainB.connectedTo).toContain(masterGain);
    expect(gainC.connectedTo).toContain(masterGain);
    expect(gainB.gain.value).toBe(1);
    expect(gainC.gain.value).toBe(1);

    // Locally mute peer-b -> only peer-b gain drops to 0
    harness.manager.setPeerMuted('peer-b', true);
    expect(gainB.gain.value).toBe(0);
    expect(gainC.gain.value).toBe(1);
    expect(harness.manager.getState().peers['peer-b'].localMuted).toBe(true);
    expect(harness.manager.getState().peers['peer-c'].localMuted).toBe(false);

    // Set peer-b volume to 1.6 while muted -> gain stays 0, unmute applies 1.6, peer-c untouched
    harness.manager.setPeerVolume('peer-b', 1.6);
    expect(gainB.gain.value).toBe(0);
    expect(gainC.gain.value).toBe(1);

    harness.manager.setPeerMuted('peer-b', false);
    expect(gainB.gain.value).toBeCloseTo(1.6, 5);
    expect(gainC.gain.value).toBe(1);

    // When peer-b leaves voice, ONLY peer-b's PC closes and peer-c remains active
    harness.manager.handleRemoteVoiceState('peer-b', false, false);
    expect(pcB.closed).toBe(true);
    expect(pcC.closed).toBe(false);
    expect(harness.manager.getState().peers['peer-b'].joined).toBe(false);
    expect(harness.manager.getState().peers['peer-c'].joined).toBe(true);

    // When peer-c leaves the room, peer-c's PC closes and entry is removed
    harness.manager.handlePeerLeftRoom('peer-c');
    expect(pcC.closed).toBe(true);
    expect(harness.manager.getState().peers['peer-c']).toBeUndefined();
  });

  it('supports fallback HTMLAudioElement playback when AudioContext is unavailable', async () => {
    const harness = createHarness({ useAudioContext: false });
    await harness.manager.joinVoice('peer-a', [{ peerId: 'peer-b', muted: false }]);
    await flushMicrotasks();

    const streamB = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
    harness.pcs[0].emitTrack(streamB);

    expect(harness.audioElements).toHaveLength(1);
    const el = harness.audioElements[0];
    expect(el.srcObject).toBe(streamB);
    expect(el.muted).toBe(false);
    expect(el.volume).toBe(1);

    harness.manager.setPeerVolume('peer-b', 0.5);
    harness.manager.setMasterVolume(0.8);
    expect(el.volume).toBeCloseTo(0.4, 5);

    harness.manager.setDeafened(true);
    expect(el.muted).toBe(true);

    harness.manager.setDeafened(false);
    expect(el.muted).toBe(false);

    harness.manager.setPeerMuted('peer-b', true);
    expect(el.muted).toBe(true);
  });

  it('polls speaking levels and avoids redundant updates during steady silence', async () => {
    const harness = createHarness();
    await harness.manager.joinVoice('peer-a', [{ peerId: 'peer-b', muted: false }]);
    await flushMicrotasks();

    const streamB = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
    harness.pcs[0].emitTrack(streamB);

    const localAnalyser = harness.audioCtx.analyserNodes[0];
    const peerBAnalyser = harness.audioCtx.analyserNodes[1];

    const stateCountBeforeSilence = harness.states.length;
    vi.advanceTimersByTime(500);
    // Steady silence should NOT emit extra state updates.
    expect(harness.states.length).toBe(stateCountBeforeSilence);

    // Simulate self and peer-b speaking
    localAnalyser.amplitude = 40;
    peerBAnalyser.amplitude = 50;
    vi.advanceTimersByTime(100);

    const activeState = harness.manager.getState();
    expect(activeState.selfSpeaking).toBe(true);
    expect(activeState.selfLevel).toBeGreaterThan(0.2);
    expect(activeState.peers['peer-b'].speaking).toBe(true);
    expect(activeState.peers['peer-b'].level).toBeGreaterThan(0.2);
  });

  it('cleans up all mic tracks, peer connections, audio elements, timers, and AudioContext on leaveVoice', async () => {
    const harness = createHarness();
    await harness.manager.joinVoice('peer-a', [{ peerId: 'peer-b', muted: false }]);
    await flushMicrotasks();

    const streamB = new MockMediaStream([new MockMediaStreamTrack()]) as unknown as MediaStream;
    harness.pcs[0].emitTrack(streamB);

    // Customize preferences before leaving to verify they are preserved.
    harness.manager.setSelfVolume(1.3);
    harness.manager.setMasterVolume(0.75);
    harness.manager.setDeafened(true);
    harness.manager.setPeerVolume('peer-b', 1.5);

    const rawTrack = harness.micStream.tracks[0];
    const destTrack = (
      harness.audioCtx.destinationNodes[0].stream as unknown as MockMediaStream
    ).tracks[0];
    const audioEl = harness.audioElements[0];

    harness.manager.leaveVoice();

    expect(rawTrack.stopped).toBe(true);
    expect(destTrack.stopped).toBe(true);
    expect(harness.pcs[0].closed).toBe(true);
    expect(harness.audioCtx.closed).toBe(true);
    expect(audioEl.paused).toBe(true);
    expect(audioEl.srcObject).toBeNull();
    expect(audioEl.removed).toBe(true);
    expect(harness.leaveCalls).toBe(1);

    const afterLeave = harness.manager.getState();
    expect(afterLeave.joined).toBe(false);
    expect(afterLeave.connecting).toBe(false);
    expect(afterLeave.selfVolume).toBeCloseTo(1.3, 5);
    expect(afterLeave.masterVolume).toBeCloseTo(0.75, 5);
    expect(afterLeave.deafened).toBe(true);
    expect(afterLeave.peers['peer-b'].volume).toBeCloseTo(1.5, 5);
    expect(afterLeave.peers['peer-b'].connected).toBe(false);

    // Ensure no polling timer leaks after leaving.
    const statesAfterLeave = harness.states.length;
    vi.advanceTimersByTime(1000);
    expect(harness.states.length).toBe(statesAfterLeave);
  });

  it('stops late-resolving microphone tracks if leaveVoice is called while connecting', async () => {
    let resolveMic!: (stream: MediaStream) => void;
    const lateStream = new MockMediaStream([new MockMediaStreamTrack()]);

    const harness = createHarness({
      getUserMedia: () =>
        new Promise<MediaStream>((resolve) => {
          resolveMic = resolve;
        }),
    });

    const joinPromise = harness.manager.joinVoice('peer-a');
    expect(harness.manager.getState().connecting).toBe(true);

    harness.manager.leaveVoice();
    resolveMic(lateStream as unknown as MediaStream);
    const joined = await joinPromise;

    expect(joined).toBe(false);
    expect(lateStream.tracks[0].stopped).toBe(true);
    expect(harness.manager.getState().joined).toBe(false);
  });
});
