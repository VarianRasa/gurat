export type VideoExportMode = 'turntable' | 'sequence' | 'timelapse' | 'animation';

export interface VideoExportOptions {
  mode: VideoExportMode;
  fps?: number;
  durationSec?: number;
  /** When mode === 'animation' and >= 2 bookmarks exist, animate camera smoothly across bookmarks. */
  includeCameraMotion?: boolean;
  /** Optional live audio MediaStream (from AudioTrackManager) to mux into the recorded WebM. */
  audioStream?: MediaStream | null;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

export interface VideoExportDriver {
  canvas: HTMLCanvasElement;
  prepareRecording(): () => void;
  stepFrame(mode: VideoExportMode, dtSec: number, progress: number): boolean;
  renderFrame(): void;
  getBookmarkCount(): number;
}

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

const MIME_CANDIDATES_WITH_AUDIO = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

const DEFAULT_FPS = 30;
const MIN_FPS = 1;
const MAX_FPS = 60;
const DEFAULT_DURATION_SEC = 5;
const MIN_DURATION_SEC = 0.1;
const ANIMATION_STREAM_MIN_FPS = 30;

function indexOfBytes(haystack: Uint8Array, needle: readonly number[]): number {
  const limit = haystack.length - needle.length;
  outer: for (let i = 0; i <= limit; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Detects header-only WebM containers (EBML + "webm" DocType with zero Matroska Cluster elements)
 * so short recordings never silently succeed with an unplayable ~110-byte file.
 */
export function isHeaderOnlyWebmBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  // EBML Header ID: 0x1A 0x45 0xDF 0xA3
  if (
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    return false;
  }
  // ASCII "webm" DocType
  if (indexOfBytes(bytes, [0x77, 0x65, 0x62, 0x6d]) < 0) {
    return false;
  }
  // Matroska Cluster ID: 0x1F 0x43 0xB6 0x75
  return indexOfBytes(bytes, [0x1f, 0x43, 0xb6, 0x75]) < 0;
}

export const MIN_VALID_VIDEO_BYTES = 512;

export async function validateExportedVideoBlob(
  blob: Blob | null | undefined,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!blob || blob.size < MIN_VALID_VIDEO_BYTES) {
    return {
      ok: false,
      error: `Recorded video is incomplete or empty (${blob?.size ?? 0} bytes). No playable file was saved.`,
    };
  }
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('webm')) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const hasEbmlHeader =
      bytes.length >= 4 &&
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3;
    if (!hasEbmlHeader) {
      return {
        ok: false,
        error: 'Recorded WebM stream is missing a valid container header. No file was saved.',
      };
    }
    if (isHeaderOnlyWebmBytes(bytes)) {
      return {
        ok: false,
        error: `Recorded WebM contains header metadata only (${bytes.length} bytes, zero video clusters). No playable file was saved.`,
      };
    }
  }
  return { ok: true };
}

function createAbortError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('Video export aborted.', 'AbortError');
  }
  const error = new Error('Video export aborted.');
  error.name = 'AbortError';
  return error;
}

function isErrorLike(value: unknown): value is Error {
  return (
    value instanceof Error ||
    (typeof DOMException === 'function' && value instanceof DOMException)
  );
}

function normalizeFps(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_FPS;
  }
  return Math.max(MIN_FPS, Math.min(MAX_FPS, Math.round(value)));
}

function normalizeDurationSec(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_DURATION_SEC;
  }
  return Math.max(MIN_DURATION_SEC, value);
}

function negotiateMimeType(hasAudio = false): string | undefined {
  if (typeof MediaRecorder === 'undefined') {
    return undefined;
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const list = hasAudio ? MIME_CANDIDATES_WITH_AUDIO : MIME_CANDIDATES;
  for (const candidate of list) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Best-effort track teardown.
    }
  }
}

export function isVideoRecordingSupported(canvas?: HTMLCanvasElement | null): boolean {
  if (typeof MediaRecorder === 'undefined') {
    return false;
  }
  if (canvas === null) {
    return false;
  }
  if (canvas !== undefined) {
    return typeof canvas.captureStream === 'function';
  }
  return (
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

export function recordCanvasVideo(
  driver: VideoExportDriver,
  opts: VideoExportOptions,
): Promise<Blob> {
  if (opts.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  if (!isVideoRecordingSupported(driver.canvas)) {
    return Promise.reject(
      new Error(
        'Video recording is not supported in this browser (MediaRecorder or canvas.captureStream is unavailable).',
      ),
    );
  }

  if (opts.mode === 'sequence' && driver.getBookmarkCount() < 2) {
    return Promise.reject(new Error('Sequence video export requires at least 2 camera bookmarks.'));
  }

  const fps = normalizeFps(opts.fps);
  const durationSec = normalizeDurationSec(opts.durationSec);
  const dtSec = 1 / fps;
  const frameIntervalMs = Math.max(1, Math.round(1000 / fps));
  const totalFrames = Math.max(1, Math.round(fps * durationSec));
  const maxSequenceFrames = Math.max(totalFrames * 10, fps * 300);

  return new Promise<Blob>((resolve, reject) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let restoreState: (() => void) | null = null;
    let restored = false;
    const chunks: Blob[] = [];
    const hasAudioStream = Boolean(
      opts.audioStream &&
        typeof opts.audioStream.getAudioTracks === 'function' &&
        opts.audioStream.getAudioTracks().length > 0,
    );
    const preferredMime = negotiateMimeType(hasAudioStream);
    let resolvedMime = preferredMime ?? 'video/webm';

    let hasReceivedData = false;
    const clearFrameTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const stopRecorderSafe = () => {
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Best-effort recorder stop during cleanup.
        }
      }
    };

    const cleanup = () => {
      clearFrameTimer();
      if (opts.signal) {
        opts.signal.removeEventListener('abort', onAbort);
      }
      stopStreamTracks(stream);
      if (!restored && restoreState) {
        restored = true;
        try {
          restoreState();
        } catch {
          // Avoid masking primary resolution/rejection during finally restore.
        }
      }
    };

    const rejectOnce = (error: unknown) => {
      if (settled) return;
      settled = true;
      stopRecorderSafe();
      cleanup();
      reject(isErrorLike(error) ? error : new Error(String(error)));
    };

    const resolveOnce = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const blob = new Blob(chunks, { type: resolvedMime });
      if (blob.size === 0) {
        reject(new Error('Video export produced an empty recording.'));
        return;
      }
      if (blob.size <= 512 && typeof blob.arrayBuffer === 'function') {
        blob
          .arrayBuffer()
          .then((buf) => {
            if (isHeaderOnlyWebmBytes(new Uint8Array(buf))) {
              reject(
                new Error(
                  'Video export produced an incomplete WebM file with no video frames.',
                ),
              );
              return;
            }
            resolve(blob);
          })
          .catch(() => resolve(blob));
        return;
      }
      resolve(blob);
    };

    const onAbort = () => {
      rejectOnce(createAbortError());
    };

    if (opts.signal) {
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    let videoTrack: (MediaStreamTrack & { requestFrame?: () => void }) | null = null;
    const pushCapturedFrame = () => {
      if (videoTrack && typeof videoTrack.requestFrame === 'function') {
        try {
          videoTrack.requestFrame();
        } catch {
          // Best-effort manual frame push.
        }
      }
    };

    const streamFps =
      opts.mode === 'animation' ? Math.max(ANIMATION_STREAM_MIN_FPS, fps) : fps;

    try {
      restoreState = driver.prepareRecording();
      const canvasStream = driver.canvas.captureStream(streamFps);
      const tracks =
        typeof canvasStream.getVideoTracks === 'function'
          ? canvasStream.getVideoTracks()
          : typeof canvasStream.getTracks === 'function'
            ? canvasStream.getTracks()
            : [];
      videoTrack = (tracks[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined) ?? null;

      if (hasAudioStream && opts.audioStream && typeof MediaStream !== 'undefined') {
        const audioTracks = opts.audioStream.getAudioTracks();
        stream = new MediaStream([...tracks, ...audioTracks]);
      } else {
        stream = canvasStream;
      }

      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      } catch {
        // Fallback to video-only MediaRecorder if browser rejects audio+video muxing.
        stream = canvasStream;
        const videoOnlyMime = negotiateMimeType(false);
        recorder = videoOnlyMime
          ? new MediaRecorder(stream, { mimeType: videoOnlyMime })
          : new MediaRecorder(stream);
      }
      resolvedMime = recorder.mimeType || preferredMime || 'video/webm';

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          hasReceivedData = true;
          chunks.push(event.data);
        }
      };

      recorder.onerror = (event: Event) => {
        const maybeError = 'error' in event ? (event as { error?: unknown }).error : undefined;
        rejectOnce(
          isErrorLike(maybeError)
            ? maybeError
            : new Error('MediaRecorder failed during video export.'),
        );
      };

      recorder.onstop = () => {
        if (!settled) {
          resolveOnce();
        }
      };

      if (opts.mode === 'animation') {
        recorder.start(Math.max(40, Math.min(250, frameIntervalMs)));
      } else {
        recorder.start();
      }
    } catch (error) {
      rejectOnce(error);
      return;
    }

    const finishRecording = () => {
      clearFrameTimer();
      if (!recorder || recorder.state === 'inactive') {
        resolveOnce();
        return;
      }
      try {
        if (typeof recorder.requestData === 'function' && recorder.state === 'recording') {
          try {
            recorder.requestData();
          } catch {
            // Best-effort data flush before stop.
          }
        }
        recorder.stop();
      } catch (error) {
        rejectOnce(error);
      }
    };

    const recordingStartMs = Date.now();
    let frameIndex = 0;

    const runTick = () => {
      if (settled) return;
      if (opts.signal?.aborted) {
        rejectOnce(createAbortError());
        return;
      }

      const rawProgress = Math.min(1, frameIndex / totalFrames);
      const progress = opts.mode === 'sequence' ? Math.min(0.999, rawProgress) : rawProgress;

      let keepGoing = true;
      try {
        keepGoing = driver.stepFrame(opts.mode, dtSec, progress);
        if (settled) return;
        if (opts.signal?.aborted) {
          rejectOnce(createAbortError());
          return;
        }
        driver.renderFrame();
        pushCapturedFrame();
      } catch (error) {
        rejectOnce(error);
        return;
      }

      const reachedEnd =
        !keepGoing ||
        ((opts.mode === 'turntable' || opts.mode === 'timelapse') && frameIndex >= totalFrames) ||
        ((opts.mode === 'sequence' || opts.mode === 'animation') && frameIndex >= maxSequenceFrames);

      try {
        opts.onProgress?.(reachedEnd ? 1 : progress);
      } catch (error) {
        rejectOnce(error);
        return;
      }

      if (reachedEnd) {
        if (opts.mode === 'animation') {
          // Hold the final animated frame for its full frame interval and redraw it at the
          // closing timestamp so Chromium WebGL captureStream emits an explicit end-of-frame
          // timestamp for the Nth frame (fixing 110-byte 2-frame & empty 1-frame WebMs).
          const totalAnimMs = (frameIndex + 1) * frameIntervalMs;
          const holdMs = Math.max(
            frameIndex === 0 ? Math.max(frameIntervalMs, 120) : frameIntervalMs,
            Math.round(recordingStartMs + totalAnimMs - Date.now()),
          );
          const settleMs = totalAnimMs < 260 ? 80 : 25;
          const finishAfterHold = (extraWaitMs = 0) => {
            if (settled) return;
            if (opts.signal?.aborted) {
              rejectOnce(createAbortError());
              return;
            }
            try {
              driver.renderFrame();
              pushCapturedFrame();
            } catch (error) {
              rejectOnce(error);
              return;
            }
            if (frameIndex === 0 && !hasReceivedData && extraWaitMs < 360) {
              timerId = setTimeout(() => finishAfterHold(extraWaitMs + 60), 60);
              return;
            }
            timerId = setTimeout(() => {
              if (settled) return;
              if (opts.signal?.aborted) {
                rejectOnce(createAbortError());
                return;
              }
              finishRecording();
            }, settleMs);
          };

          if (frameIndex === 0) {
            // Single-frame animation: emit an intermediate compositor redraw so MediaRecorder
            // always receives >= 2 timestamped video frames before stop().
            const halfHoldMs = Math.max(1, Math.round(holdMs * 0.5));
            timerId = setTimeout(() => {
              if (settled) return;
              if (opts.signal?.aborted) {
                rejectOnce(createAbortError());
                return;
              }
              try {
                driver.renderFrame();
                pushCapturedFrame();
              } catch (error) {
                rejectOnce(error);
                return;
              }
              timerId = setTimeout(() => finishAfterHold(0), Math.max(1, holdMs - halfHoldMs));
            }, halfHoldMs);
            return;
          }

          timerId = setTimeout(() => finishAfterHold(0), Math.max(1, holdMs));
          return;
        }
        finishRecording();
        return;
      }

      frameIndex += 1;
      const delayMs = Math.max(
        1,
        Math.round(recordingStartMs + frameIndex * frameIntervalMs - Date.now()),
      );
      timerId = setTimeout(runTick, delayMs);
    };

    runTick();
  });
}
