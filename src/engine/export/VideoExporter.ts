export type VideoExportMode = 'turntable' | 'sequence' | 'timelapse' | 'animation';

export interface VideoExportOptions {
  mode: VideoExportMode;
  fps?: number;
  durationSec?: number;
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

const DEFAULT_FPS = 30;
const MIN_FPS = 1;
const MAX_FPS = 60;
const DEFAULT_DURATION_SEC = 5;
const MIN_DURATION_SEC = 0.1;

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

function negotiateMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') {
    return undefined;
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  for (const candidate of MIME_CANDIDATES) {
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
    const preferredMime = negotiateMimeType();
    let resolvedMime = preferredMime ?? 'video/webm';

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
      resolve(blob);
    };

    const onAbort = () => {
      rejectOnce(createAbortError());
    };

    if (opts.signal) {
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      restoreState = driver.prepareRecording();
      stream = driver.canvas.captureStream(fps);
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      resolvedMime = recorder.mimeType || preferredMime || 'video/webm';

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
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

      recorder.start();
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
