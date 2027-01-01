import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getVideoFileExtension,
  selectSupportedVideoMimeType,
  validateExportedVideoBlob,
  validateRecordedVideoBlob,
  validateRecordedVideoBytes,
} from '../../../src/engine/export/VideoExporter';
import {
  UniversalInputManager,
  type UniversalInputCallbacks,
} from '../../../src/engine/input/UniversalInputManager';

interface SyntheticPointerInit {
  pointerId?: number;
  pointerType?: 'mouse' | 'pen' | 'touch';
  button?: number;
  buttons?: number;
  clientX?: number;
  clientY?: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
  shiftKey?: boolean;
  timeStamp?: number;
}

function makePointerEvent(type: string, init: SyntheticPointerInit = {}): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    buttons: init.buttons ?? (type === 'pointerup' ? 0 : 1),
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    shiftKey: init.shiftKey ?? false,
  }) as unknown as PointerEvent;

  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1, configurable: true },
    pointerType: { value: init.pointerType ?? 'touch', configurable: true },
    pressure: { value: init.pressure ?? (type === 'pointerup' ? 0 : 0.5), configurable: true },
    tiltX: { value: init.tiltX ?? 0, configurable: true },
    tiltY: { value: init.tiltY ?? 0, configurable: true },
  });

  if (init.timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', {
      value: init.timeStamp,
      configurable: true,
    });
  }

  return event;
}

function makeValidMp4Bytes(totalLength = 256): Uint8Array {
  const bytes = new Uint8Array(totalLength);
  // Box 1: ftyp (24 bytes)
  bytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0);
  // Brand "isom"
  bytes.set([0x69, 0x73, 0x6f, 0x6d], 8);
  // Box 2: mdat starting at offset 24 with non-trivial payload
  const mdatSize = totalLength - 24;
  bytes[24] = (mdatSize >>> 24) & 0xff;
  bytes[25] = (mdatSize >>> 16) & 0xff;
  bytes[26] = (mdatSize >>> 8) & 0xff;
  bytes[27] = mdatSize & 0xff;
  bytes.set([0x6d, 0x64, 0x61, 0x74], 28);
  for (let i = 32; i < totalLength; i++) {
    bytes[i] = (i * 31) & 0xff;
  }
  return bytes;
}

function stubMediaRecorderSupport(supportedTypes: readonly string[]): void {
  const set = new Set(supportedTypes);
  class MockMediaRecorder {
    static isTypeSupported = vi.fn((mime: string) => set.has(mime));
  }
  vi.stubGlobal('MediaRecorder', MockMediaRecorder);
}

describe('Safari/iPad MP4 VideoExporter support', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('selects MP4 automatically in Safari-like environments where WebM is unsupported', () => {
    stubMediaRecorderSupport([
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ]);

    expect(selectSupportedVideoMimeType(false, 'auto')).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    );
    expect(selectSupportedVideoMimeType(true, 'auto')).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    );
    expect(selectSupportedVideoMimeType(false, 'mp4')).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    );
    // Even if 'webm' is preferred, falls back cleanly to MP4 on Safari
    expect(selectSupportedVideoMimeType(false, 'webm')).toBe(
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    );
  });

  it('respects preferredFormat across auto, mp4, and webm when both containers are supported', () => {
    stubMediaRecorderSupport([
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp9,opus',
      'video/webm',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ]);

    expect(selectSupportedVideoMimeType(false, 'auto')).toBe('video/webm;codecs=vp9');
    expect(selectSupportedVideoMimeType(true, 'auto')).toBe('video/webm;codecs=vp9,opus');
    expect(selectSupportedVideoMimeType(false, 'webm')).toBe('video/webm;codecs=vp9');
    expect(selectSupportedVideoMimeType(false, 'mp4')).toBe('video/mp4;codecs=avc1');
    expect(selectSupportedVideoMimeType(true, 'mp4')).toBe('video/mp4;codecs=avc1');
  });

  it('falls back to WebM when mp4 is requested on a WebM-only browser, and returns null if none supported', () => {
    stubMediaRecorderSupport(['video/webm;codecs=vp8', 'video/webm']);
    expect(selectSupportedVideoMimeType(false, 'mp4')).toBe('video/webm;codecs=vp8');

    stubMediaRecorderSupport([]);
    expect(selectSupportedVideoMimeType(false, 'auto')).toBeNull();
  });

  it('maps MIME types to mp4 or webm file extensions', () => {
    expect(getVideoFileExtension('video/mp4;codecs=avc1.42E01E,mp4a.40.2')).toBe('mp4');
    expect(getVideoFileExtension('video/mp4')).toBe('mp4');
    expect(getVideoFileExtension('VIDEO/MP4;codecs=avc1')).toBe('mp4');
    expect(getVideoFileExtension('video/webm;codecs=vp9')).toBe('webm');
    expect(getVideoFileExtension('video/webm')).toBe('webm');
    expect(getVideoFileExtension('')).toBe('webm');
  });

  it('validates valid MP4 containers and rejects truncated, headerless, or empty-mdat MP4 payloads', async () => {
    const validBytes = makeValidMp4Bytes(256);
    expect(validateRecordedVideoBytes(validBytes, 'video/mp4')).toEqual({ ok: true });

    const validBlob = new Blob([validBytes as BlobPart], { type: 'video/mp4;codecs=avc1' });
    expect(await validateRecordedVideoBlob(validBlob)).toEqual({ ok: true });
    expect(await validateExportedVideoBlob(validBlob)).toEqual({ ok: true });

    // Truncated <= 128 bytes
    const truncated = makeValidMp4Bytes(128);
    expect(validateRecordedVideoBytes(truncated, 'video/mp4').ok).toBe(false);
    expect(
      (await validateRecordedVideoBlob(new Blob([truncated as BlobPart], { type: 'video/mp4' })))
        .ok,
    ).toBe(false);

    // Corrupt / missing ftyp header
    const noFtyp = new Uint8Array(512);
    noFtyp.set([0x6d, 0x64, 0x61, 0x74], 32);
    expect(validateRecordedVideoBytes(noFtyp, 'video/mp4').ok).toBe(false);
    expect(
      (await validateRecordedVideoBlob(new Blob([noFtyp as BlobPart], { type: 'video/mp4' }))).ok,
    ).toBe(false);

    // Header-only MP4 (ftyp present, zero mdat atom)
    const noMdat = new Uint8Array(256);
    noMdat.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0);
    expect(validateRecordedVideoBytes(noMdat, 'video/mp4').ok).toBe(false);

    // Empty mdat box (box size = 8 bytes -> zero payload)
    const emptyMdat = new Uint8Array(256);
    emptyMdat.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0);
    emptyMdat.set([0x00, 0x00, 0x00, 0x08, 0x6d, 0x64, 0x61, 0x74], 24);
    expect(validateRecordedVideoBytes(emptyMdat, 'video/mp4').ok).toBe(false);
  });
});

describe('Tablet Touch Gestures in UniversalInputManager', () => {
  let el: HTMLDivElement;
  let callbacks: UniversalInputCallbacks;
  let manager: UniversalInputManager;

  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('div');
    document.body.appendChild(el);
    callbacks = {
      onDrawStart: vi.fn(),
      onDrawMove: vi.fn(),
      onDrawEnd: vi.fn(),
      onOrbit: vi.fn(),
      onPan: vi.fn(),
      onZoom: vi.fn(),
      onUndoGesture: vi.fn(),
      onRedoGesture: vi.fn(),
      onQuickUndo: vi.fn(),
      onQuickRedo: vi.fn(),
      onTouchEyedropper: vi.fn(),
      onStylusDetected: vi.fn(),
    };
    manager = new UniversalInputManager(el, callbacks);
  });

  afterEach(() => {
    manager.dispose();
    el.remove();
    vi.useRealTimers();
  });

  it('fires onQuickUndo on a 2-finger quick tap without starting a stroke', () => {
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, timeStamp: 1000 }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 2, clientX: 180, clientY: 105, timeStamp: 1060 }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 1, clientX: 104, clientY: 103, timeStamp: 1110 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, clientX: 104, clientY: 103, timeStamp: 1180 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 2, clientX: 182, clientY: 106, timeStamp: 1200 }),
    );

    vi.advanceTimersByTime(600);
    expect(callbacks.onQuickUndo).toHaveBeenCalledTimes(1);
    expect(callbacks.onUndoGesture).toHaveBeenCalledTimes(1);
    expect(callbacks.onQuickRedo).not.toHaveBeenCalled();
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();
  });

  it('fires onQuickRedo on a 3-finger quick tap without starting a stroke', () => {
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, timeStamp: 2000 }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 2, clientX: 150, clientY: 100, timeStamp: 2030 }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 3, clientX: 200, clientY: 100, timeStamp: 2070 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, clientX: 103, clientY: 102, timeStamp: 2150 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 2, clientX: 152, clientY: 101, timeStamp: 2170 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 3, clientX: 201, clientY: 103, timeStamp: 2190 }),
    );

    vi.advanceTimersByTime(600);
    expect(callbacks.onQuickRedo).toHaveBeenCalledTimes(1);
    expect(callbacks.onRedoGesture).toHaveBeenCalledTimes(1);
    expect(callbacks.onQuickUndo).not.toHaveBeenCalled();
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();
  });

  it('cancels 2-finger Undo when pointers pinch/drag >= 14px or exceed 280ms duration', () => {
    // Case 1: 2-finger pinch/drag moving > 14px
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, timeStamp: 100 }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 2, clientX: 200, clientY: 100, timeStamp: 110 }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 1, clientX: 80, clientY: 100, timeStamp: 140 }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 2, clientX: 220, clientY: 100, timeStamp: 140 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, clientX: 80, clientY: 100, timeStamp: 170 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 2, clientX: 220, clientY: 100, timeStamp: 175 }),
    );

    expect(callbacks.onZoom).toHaveBeenCalled();
    expect(callbacks.onQuickUndo).not.toHaveBeenCalled();
    expect(callbacks.onUndoGesture).not.toHaveBeenCalled();

    // Case 2: 2-finger stationary hold exceeding 280ms (320ms total)
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 3, clientX: 100, clientY: 100, timeStamp: 1000 }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 4, clientX: 160, clientY: 100, timeStamp: 1020 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 3, clientX: 100, clientY: 100, timeStamp: 1310 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 4, clientX: 160, clientY: 100, timeStamp: 1320 }),
    );

    expect(callbacks.onQuickUndo).not.toHaveBeenCalled();
    expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
  });

  it('fires onTouchEyedropper after 1-finger 500ms stationary hold and cancels pending stroke cleanly', () => {
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, clientX: 240, clientY: 180, timeStamp: 100 }),
    );
    // Tiny jitter (< 8px) must still allow eyedropper
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 1, clientX: 242, clientY: 181, timeStamp: 250 }),
    );

    vi.advanceTimersByTime(479);
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();

    vi.advanceTimersByTime(21); // total 500ms
    expect(callbacks.onTouchEyedropper).toHaveBeenCalledTimes(1);
    expect(callbacks.onTouchEyedropper).toHaveBeenCalledWith(242, 181);
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();

    // Lifting the finger afterwards must not leave a stray dot
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, clientX: 242, clientY: 181, timeStamp: 650 }),
    );
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    expect(callbacks.onDrawEnd).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not trigger onTouchEyedropper during a fast stroke drag and clears timer on cancel/dispose', () => {
    // Fast stroke drag (> 8px)
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 50, timeStamp: 100 }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 1, clientX: 85, clientY: 60, timeStamp: 120 }),
    );
    vi.advanceTimersByTime(600);

    expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);
    expect(callbacks.onDrawMove).toHaveBeenCalledTimes(1);
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();

    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, clientX: 85, clientY: 60, timeStamp: 720 }),
    );
    expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);

    // Timer cleared on pointercancel
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 2, clientX: 120, clientY: 120, timeStamp: 900 }),
    );
    expect(vi.getTimerCount()).toBe(1);
    manager.handlePointerCancel(
      makePointerEvent('pointercancel', { pointerId: 2, clientX: 120, clientY: 120, timeStamp: 950 }),
    );
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(600);
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();

    // Timer cleared on dispose()
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 3, clientX: 140, clientY: 140, timeStamp: 1600 }),
    );
    expect(vi.getTimerCount()).toBe(1);
    manager.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(600);
    expect(callbacks.onTouchEyedropper).not.toHaveBeenCalled();
  });
});
