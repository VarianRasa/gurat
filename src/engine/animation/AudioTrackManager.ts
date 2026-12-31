import type { AudioTrackData } from '../core/types';

export const SAFE_AUDIO_DATA_URL =
  /^data:audio\/(mpeg|mp3|wav|x-wav|wave|ogg|webm|mp4|aac|x-m4a);base64,[A-Za-z0-9+/=]+$/i;
export const MAX_AUDIO_FILE_BYTES = 12 * 1024 * 1024; // 12 MB safety cap
export const MAX_AUDIO_DATA_URL_LENGTH = 17 * 1024 * 1024;

const ALLOWED_AUDIO_EXT = /\.(mp3|wav|ogg|webm|m4a|aac)$/i;

function createAudioTrackId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `audio-${slug || 'clip'}-${rand}`;
}

function stripExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name || 'Audio Clip';
}

export function extractWaveformPeaks(channelData: Float32Array, barCount = 48): number[] {
  const count = Math.max(8, Math.min(128, Math.round(barCount)));
  if (channelData.length === 0) {
    return new Array<number>(count).fill(0.1);
  }
  const blockSize = Math.max(1, Math.floor(channelData.length / count));
  const peaks: number[] = [];
  let maxPeak = 1e-4;
  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(channelData[j]);
      if (a > peak) peak = a;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return peaks.map((p) => Math.round((p / maxPeak) * 100) / 100);
}

/**
 * Generates a small valid PCM WAV data URL (16-bit mono) for deterministic testing
 * or silent/tone audio track verification without external binaries.
 */
export function createSyntheticWavDataUrl(
  durationSec = 1.0,
  frequencyHz = 440,
  sampleRate = 8000,
): string {
  const numSamples = Math.max(16, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, i / 80, (numSamples - i) / 80);
    const sample = Math.sin(2 * Math.PI * frequencyHz * t) * 0.35 * env;
    view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), true);
  }

  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return new ArrayBuffer(0);
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function sanitizeAudioTrack(raw: unknown, maxFrame = 239): AudioTrackData | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const dataUrl = typeof obj.dataUrl === 'string' ? obj.dataUrl : '';
  if (!SAFE_AUDIO_DATA_URL.test(dataUrl) || dataUrl.length > MAX_AUDIO_DATA_URL_LENGTH) {
    return null;
  }
  const name =
    typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 80)
      : 'Audio Track';
  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim().slice(0, 64)
      : createAudioTrackId(name);
  const mimeType =
    typeof obj.mimeType === 'string' && obj.mimeType.trim().length > 0
      ? obj.mimeType.trim().slice(0, 48)
      : 'audio/mpeg';
  const durRaw = Number(obj.durationSec);
  const durationSec = Number.isFinite(durRaw) && durRaw > 0 ? Math.min(600, durRaw) : 1;
  const startRaw = Number(obj.startFrame);
  const startFrame = Number.isFinite(startRaw)
    ? Math.max(0, Math.min(maxFrame, Math.round(startRaw)))
    : 0;
  const volRaw = Number(obj.volume);
  const volume = Number.isFinite(volRaw) ? Math.max(0, Math.min(1, volRaw)) : 0.85;
  const muted = Boolean(obj.muted);

  let waveformPeaks: number[] | undefined;
  if (Array.isArray(obj.waveformPeaks) && obj.waveformPeaks.length > 0) {
    waveformPeaks = obj.waveformPeaks
      .slice(0, 128)
      .map((n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.min(1, Number(n))) : 0.1));
  }

  return {
    id,
    name,
    mimeType,
    dataUrl,
    durationSec: Math.round(durationSec * 100) / 100,
    startFrame,
    volume: Math.round(volume * 100) / 100,
    muted,
    ...(waveformPeaks ? { waveformPeaks } : {}),
  };
}

/**
 * Reads and validates an uploaded audio file (MP3, WAV, OGG, WebM, M4A, AAC)
 * into a persisted AudioTrackData record with decoded duration & waveform peaks.
 */
export async function loadAudioTrackFile(file: File, startFrame = 0): Promise<AudioTrackData> {
  if (file.size === 0) {
    throw new Error(`Audio file "${file.name}" is empty.`);
  }
  if (file.size > MAX_AUDIO_FILE_BYTES) {
    throw new Error(
      `Audio file "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB (max 12 MB).`,
    );
  }
  const mime = file.type.trim().toLowerCase();
  if (mime && !mime.startsWith('audio/')) {
    throw new Error(`Unsupported audio file "${file.name}" (${mime}). Use MP3, WAV, OGG, or M4A.`);
  }
  if (!mime && !ALLOWED_AUDIO_EXT.test(file.name)) {
    throw new Error(`Unsupported audio file "${file.name}". Use MP3, WAV, OGG, or M4A.`);
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read audio file "${file.name}".`));
    reader.onload = () => {
      if (typeof reader.result === 'string' && SAFE_AUDIO_DATA_URL.test(reader.result)) {
        resolve(reader.result);
      } else {
        reject(new Error(`Audio file "${file.name}" could not be encoded as a supported audio type.`));
      }
    };
    reader.readAsDataURL(file);
  });

  let durationSec = 2.0;
  let waveformPeaks: number[] = new Array<number>(48).fill(0.35);

  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const buf = dataUrlToArrayBuffer(dataUrl);
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
        durationSec = decoded.duration;
      }
      if (decoded.numberOfChannels > 0) {
        waveformPeaks = extractWaveformPeaks(decoded.getChannelData(0), 48);
      }
    } catch {
      // Fall back to estimated duration if decodeAudioData fails in headless/unsupported codecs.
    } finally {
      try {
        await ctx?.close();
      } catch {
        // ignore
      }
    }
  }

  const cleanName = stripExt(file.name);
  return {
    id: createAudioTrackId(cleanName),
    name: cleanName,
    mimeType: mime || 'audio/wav',
    dataUrl,
    durationSec: Math.round(durationSec * 100) / 100,
    startFrame: Math.max(0, Math.min(239, Math.round(startFrame))),
    volume: 0.85,
    muted: false,
    waveformPeaks,
  };
}

/**
 * Manages Web Audio playback synchronization during timeline preview and live audio
 * stream muxing during WebM video export.
 */
export class AudioTrackManager {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private activeNodes: AudioBufferSourceNode[] = [];

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    const AudioCtx =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!AudioCtx) return null;
    try {
      this.ctx = new AudioCtx();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private async decodeTrack(track: AudioTrackData, ctx: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(track.id);
    if (cached) return cached;
    try {
      const ab = dataUrlToArrayBuffer(track.dataUrl);
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      this.bufferCache.set(track.id, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  async startPlayback(
    tracks: readonly AudioTrackData[],
    currentTimeSec: number,
    fps: number,
  ): Promise<void> {
    this.stopPlayback();
    const playable = tracks.filter((t) => !t.muted && t.volume > 0.001);
    if (playable.length === 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (const track of playable) {
      const audioBuffer = await this.decodeTrack(track, ctx);
      if (!audioBuffer) continue;
      const trackStartSec = track.startFrame / Math.max(1, fps);
      const relSec = currentTimeSec - trackStartSec;
      if (relSec >= audioBuffer.duration) continue;

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, track.volume));
      src.connect(gain);
      gain.connect(ctx.destination);

      try {
        if (relSec >= 0) {
          src.start(now, relSec);
        } else {
          src.start(now + Math.abs(relSec), 0);
        }
        this.activeNodes.push(src);
      } catch {
        // ignore invalid start offsets
      }
    }
  }

  stopPlayback(): void {
    for (const node of this.activeNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // ignore already-stopped nodes
      }
    }
    this.activeNodes = [];
  }

  /**
   * Builds a live MediaStream containing all unmuted audio tracks scheduled for the
   * export time window so MediaRecorder muxes audio directly into the exported WebM.
   */
  async createExportAudioStream(
    tracks: readonly AudioTrackData[],
    rangeStartSec: number,
    durationSec: number,
    fps: number,
  ): Promise<{ stream: MediaStream; stop: () => void } | null> {
    const playable = tracks.filter((t) => !t.muted && t.volume > 0.001);
    if (playable.length === 0) return null;
    const ctx = this.ensureContext();
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') return null;

    const dest = ctx.createMediaStreamDestination();
    const nodes: AudioBufferSourceNode[] = [];
    const now = ctx.currentTime + 0.02;

    for (const track of playable) {
      const audioBuffer = await this.decodeTrack(track, ctx);
      if (!audioBuffer) continue;
      const trackStartSec = track.startFrame / Math.max(1, fps);
      const relSec = rangeStartSec - trackStartSec;
      if (relSec >= audioBuffer.duration) continue;
      if (trackStartSec >= rangeStartSec + durationSec) continue;

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, track.volume));
      src.connect(gain);
      gain.connect(dest);

      try {
        if (relSec >= 0) {
          const playDur = Math.min(durationSec, audioBuffer.duration - relSec);
          if (playDur > 0.01) {
            src.start(now, relSec, playDur);
            nodes.push(src);
          }
        } else {
          const delay = Math.abs(relSec);
          const playDur = Math.min(durationSec - delay, audioBuffer.duration);
          if (playDur > 0.01) {
            src.start(now + delay, 0, playDur);
            nodes.push(src);
          }
        }
      } catch {
        // ignore invalid scheduling
      }
    }

    if (nodes.length === 0) return null;

    return {
      stream: dest.stream,
      stop: () => {
        for (const n of nodes) {
          try {
            n.stop();
            n.disconnect();
          } catch {
            // ignore
          }
        }
      },
    };
  }

  dispose(): void {
    this.stopPlayback();
    this.bufferCache.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
