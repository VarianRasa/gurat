import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultAdaptiveInputSettings,
  evaluateAdaptivePressure,
  resolveStylusGamma,
  sanitizeAdaptiveInputSettings,
  type AdaptiveInputSettings,
} from '../../../src/engine/input/AdaptivePressureEngine';
import {
  UniversalInputManager,
  type DrawPointerSample,
  type InputCallbacks,
} from '../../../src/engine/input/UniversalInputManager';

function makeSample(overrides: Partial<DrawPointerSample> = {}): DrawPointerSample {
  return {
    clientX: 100,
    clientY: 100,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    pointerType: 'mouse',
    timestamp: 1000,
    shiftKey: false,
    contactWidth: 1,
    contactHeight: 1,
    ...overrides,
  };
}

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
  width?: number;
  height?: number;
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
    pointerType: { value: init.pointerType ?? 'mouse', configurable: true },
    pressure: { value: init.pressure ?? (type === 'pointerup' ? 0 : 0.5), configurable: true },
    tiltX: { value: init.tiltX ?? 0, configurable: true },
    tiltY: { value: init.tiltY ?? 0, configurable: true },
    width: { value: init.width ?? 1, configurable: true },
    height: { value: init.height ?? 1, configurable: true },
  });

  if (init.timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', {
      value: init.timeStamp,
      configurable: true,
    });
  }

  return event;
}

describe('AdaptivePressureEngine', () => {
  it('provides sane defaults and sanitizes malformed settings safely', () => {
    const defaults = createDefaultAdaptiveInputSettings();
    expect(defaults).toEqual({
      stylusCurve: 'linear',
      stylusGamma: 1.0,
      stylusMinPressure: 0.05,
      stylusTiltSensitivity: 1.0,
      stylusOnlyDraw: false,
      touchPressureMode: 'adaptive',
      touchVelocityResponse: 0.65,
      touchMinPressure: 0.35,
      mousePressureMode: 'velocity',
      mouseVelocityResponse: 0.75,
      mouseMinPressure: 0.25,
    });

    const sanitized = sanitizeAdaptiveInputSettings({
      stylusCurve: 'invalid' as AdaptiveInputSettings['stylusCurve'],
      stylusGamma: 99,
      stylusMinPressure: -1,
      stylusTiltSensitivity: Number.NaN,
      stylusOnlyDraw: true,
      touchPressureMode: 'bogus' as AdaptiveInputSettings['touchPressureMode'],
      touchVelocityResponse: 2.5,
      touchMinPressure: 0.001,
      mousePressureMode: 'taper-only',
      mouseVelocityResponse: -0.4,
      mouseMinPressure: 10,
    });

    expect(sanitized.stylusCurve).toBe('linear');
    expect(sanitized.stylusGamma).toBe(2.8);
    expect(sanitized.stylusMinPressure).toBe(0.02);
    expect(sanitized.stylusTiltSensitivity).toBe(1.0);
    expect(sanitized.stylusOnlyDraw).toBe(true);
    expect(sanitized.touchPressureMode).toBe('adaptive');
    expect(sanitized.touchVelocityResponse).toBe(1);
    expect(sanitized.touchMinPressure).toBe(0.05);
    expect(sanitized.mousePressureMode).toBe('taper-only');
    expect(sanitized.mouseVelocityResponse).toBe(0);
    expect(sanitized.mouseMinPressure).toBe(0.95);
  });

  it('returns constant unity pressure and zero tilt when pressureEnabled is false', () => {
    const settings = createDefaultAdaptiveInputSettings();
    const res = evaluateAdaptivePressure({
      sample: makeSample({ pointerType: 'pen', pressure: 0.2, tiltX: 45, tiltY: -30 }),
      prevSample: null,
      prevSmoothedPressure: 0.5,
      pressureEnabled: false,
      settings,
    });
    expect(res).toEqual({ pressure: 1, tilt: [0, 0] });
  });

  describe('Stylus pressure curves and tilt sensitivity', () => {
    it('evaluates soft > linear > firm at 0.5 raw pressure and supports custom gamma', () => {
      expect(resolveStylusGamma('soft', 1.0)).toBe(0.6);
      expect(resolveStylusGamma('linear', 1.0)).toBe(1.0);
      expect(resolveStylusGamma('firm', 1.0)).toBe(1.65);
      expect(resolveStylusGamma('custom', 0.1)).toBe(0.35);
      expect(resolveStylusGamma('custom', 5.0)).toBe(2.8);
      expect(resolveStylusGamma('custom', 1.3)).toBe(1.3);

      const base = createDefaultAdaptiveInputSettings();
      const sample = makeSample({ pointerType: 'pen', pressure: 0.5, tiltX: 0, tiltY: 0 });

      const soft = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusCurve: 'soft' },
      });
      const linear = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusCurve: 'linear' },
      });
      const firm = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusCurve: 'firm' },
      });
      const customLight = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusCurve: 'custom', stylusGamma: 0.45 },
      });

      expect(soft.pressure).toBeGreaterThan(linear.pressure);
      expect(firm.pressure).toBeLessThan(linear.pressure);
      expect(customLight.pressure).toBeGreaterThan(soft.pressure);
    });

    it('scales tiltX and tiltY by stylusTiltSensitivity and clamps to [-1, 1]', () => {
      const base = createDefaultAdaptiveInputSettings();
      const sample = makeSample({ pointerType: 'pen', pressure: 0.6, tiltX: 45, tiltY: -22.5 });

      const normal = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusTiltSensitivity: 1.0 },
      });
      expect(normal.tilt[0]).toBeCloseTo(0.5, 5);
      expect(normal.tilt[1]).toBeCloseTo(-0.25, 5);

      const boosted = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusTiltSensitivity: 2.5 },
      });
      expect(boosted.tilt[0]).toBe(1);
      expect(boosted.tilt[1]).toBeCloseTo(-0.625, 5);

      const muted = evaluateAdaptivePressure({
        sample,
        prevSample: null,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: { ...base, stylusTiltSensitivity: 0 },
      });
      expect(muted.tilt).toEqual([0, 0]);
    });
  });

  describe('Touch pressure modes (adaptive, velocity, constant)', () => {
    it('responds to larger finger contactWidth/contactHeight pad size in adaptive mode', () => {
      const settings: AdaptiveInputSettings = {
        ...createDefaultAdaptiveInputSettings(),
        touchPressureMode: 'adaptive',
      };
      const prev = makeSample({ pointerType: 'touch', clientX: 100, clientY: 100, timestamp: 1000 });

      const smallPad = evaluateAdaptivePressure({
        sample: makeSample({
          pointerType: 'touch',
          clientX: 112,
          clientY: 100,
          timestamp: 1016,
          contactWidth: 10,
          contactHeight: 10,
        }),
        prevSample: prev,
        prevSmoothedPressure: 0.65,
        pressureEnabled: true,
        settings,
      });

      const largePad = evaluateAdaptivePressure({
        sample: makeSample({
          pointerType: 'touch',
          clientX: 112,
          clientY: 100,
          timestamp: 1016,
          contactWidth: 42,
          contactHeight: 40,
        }),
        prevSample: prev,
        prevSmoothedPressure: 0.65,
        pressureEnabled: true,
        settings,
      });

      expect(largePad.pressure).toBeGreaterThan(smallPad.pressure);
      expect(smallPad.tilt).toEqual([0, 0]);
      expect(largePad.tilt).toEqual([0, 0]);
    });

    it('holds 0.85 in constant touch mode and modulates cleanly in velocity mode', () => {
      const base = createDefaultAdaptiveInputSettings();
      const prev = makeSample({ pointerType: 'touch', clientX: 50, clientY: 50, timestamp: 1000 });

      const constant = evaluateAdaptivePressure({
        sample: makeSample({ pointerType: 'touch', clientX: 250, clientY: 50, timestamp: 1016 }),
        prevSample: prev,
        prevSmoothedPressure: 0.5,
        pressureEnabled: true,
        settings: { ...base, touchPressureMode: 'constant' },
      });
      expect(constant).toEqual({ pressure: 0.85, tilt: [0, 0] });

      const velSettings: AdaptiveInputSettings = { ...base, touchPressureMode: 'velocity' };
      const slow = evaluateAdaptivePressure({
        sample: makeSample({ pointerType: 'touch', clientX: 52, clientY: 50, timestamp: 1016 }),
        prevSample: prev,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: velSettings,
      });
      const fast = evaluateAdaptivePressure({
        sample: makeSample({ pointerType: 'touch', clientX: 110, clientY: 50, timestamp: 1016 }),
        prevSample: prev,
        prevSmoothedPressure: 0.75,
        pressureEnabled: true,
        settings: velSettings,
      });

      expect(slow.pressure).toBeGreaterThan(fast.pressure);
      expect(fast.pressure).toBeGreaterThanOrEqual(velSettings.touchMinPressure);
      expect(slow.pressure).toBeLessThanOrEqual(1);
    });
  });

  describe('Mouse pressure modes (velocity, taper-only, constant)', () => {
    it('starts at 0.75, thickens on slow motion, and thins on fast motion in velocity mode', () => {
      const settings: AdaptiveInputSettings = {
        ...createDefaultAdaptiveInputSettings(),
        mousePressureMode: 'velocity',
      };
      const startSample = makeSample({ pointerType: 'mouse', clientX: 100, clientY: 100, timestamp: 1000 });

      const initial = evaluateAdaptivePressure({
        sample: startSample,
        prevSample: null,
        prevSmoothedPressure: 0.5,
        pressureEnabled: true,
        settings,
      });
      expect(initial.pressure).toBeCloseTo(0.75, 5);

      const slow = evaluateAdaptivePressure({
        sample: makeSample({ pointerType: 'mouse', clientX: 101, clientY: 100, timestamp: 1016 }),
        prevSample: startSample,
        prevSmoothedPressure: initial.pressure,
        pressureEnabled: true,
        settings,
      });
      const fast = evaluateAdaptivePressure({
        sample: makeSample({ pointerType: 'mouse', clientX: 180, clientY: 100, timestamp: 1016 }),
        prevSample: startSample,
        prevSmoothedPressure: initial.pressure,
        pressureEnabled: true,
        settings,
      });

      expect(slow.pressure).toBeGreaterThan(initial.pressure);
      expect(fast.pressure).toBeLessThan(initial.pressure);
      expect(fast.pressure).toBeGreaterThanOrEqual(settings.mouseMinPressure);
    });

    it('holds 0.82 in taper-only mode and 0.85 in constant mode', () => {
      const base = createDefaultAdaptiveInputSettings();
      const prev = makeSample({ pointerType: 'mouse', clientX: 0, clientY: 0, timestamp: 1000 });
      const next = makeSample({ pointerType: 'mouse', clientX: 200, clientY: 0, timestamp: 1016 });

      const taperOnly = evaluateAdaptivePressure({
        sample: next,
        prevSample: prev,
        prevSmoothedPressure: 0.5,
        pressureEnabled: true,
        settings: { ...base, mousePressureMode: 'taper-only' },
      });
      const constant = evaluateAdaptivePressure({
        sample: next,
        prevSample: prev,
        prevSmoothedPressure: 0.5,
        pressureEnabled: true,
        settings: { ...base, mousePressureMode: 'constant' },
      });

      expect(taperOnly).toEqual({ pressure: 0.82, tilt: [0, 0] });
      expect(constant).toEqual({ pressure: 0.85, tilt: [0, 0] });
    });
  });
});

describe('UniversalInputManager adaptive device detection and stylusOnlyDraw', () => {
  let el: HTMLDivElement;
  let callbacks: InputCallbacks;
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
      onStylusDetected: vi.fn(),
      onActiveInputDeviceChange: vi.fn(),
    };
    manager = new UniversalInputManager(el, callbacks);
  });

  afterEach(() => {
    manager.detach();
    el.remove();
    vi.useRealTimers();
  });

  it('tracks mouse -> pen -> touch transitions and fires onActiveInputDeviceChange only on change', () => {
    expect(manager.getActiveInputDevice()).toBe('mouse');

    // Mouse down from initial mouse state should NOT emit redundant change
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', timeStamp: 100 }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', timeStamp: 120 }),
    );
    expect(callbacks.onActiveInputDeviceChange).not.toHaveBeenCalled();

    // Pen down transitions mouse -> pen
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 2,
        pointerType: 'pen',
        pressure: 0.7,
        width: 4,
        height: 4,
        timeStamp: 200,
      }),
    );
    expect(manager.getActiveInputDevice()).toBe('pen');
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenCalledTimes(1);
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenLastCalledWith('pen');

    // Pen move while already pen should not re-emit
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 2, pointerType: 'pen', clientX: 20, timeStamp: 210 }),
    );
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenCalledTimes(1);

    // Palm touch during pen contact is rejected and must NOT switch active device to touch
    manager.handlePointerDown(
      makePointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch', timeStamp: 215 }),
    );
    expect(manager.getActiveInputDevice()).toBe('pen');
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenCalledTimes(1);

    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 2, pointerType: 'pen', timeStamp: 220 }),
    );

    // Touch after >250ms palm cooldown transitions pen -> touch
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 4,
        pointerType: 'touch',
        width: 24,
        height: 28,
        timeStamp: 600,
      }),
    );
    expect(manager.getActiveInputDevice()).toBe('touch');
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenCalledTimes(2);
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenLastCalledWith('touch');

    manager.handlePointerUp(
      makePointerEvent('pointerup', { pointerId: 4, pointerType: 'touch', timeStamp: 620 }),
    );

    // Mouse hover move transitions touch -> mouse
    manager.handlePointerMove(
      makePointerEvent('pointermove', { pointerId: 5, pointerType: 'mouse', buttons: 0, timeStamp: 700 }),
    );
    expect(manager.getActiveInputDevice()).toBe('mouse');
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenCalledTimes(3);
    expect(callbacks.onActiveInputDeviceChange).toHaveBeenLastCalledWith('mouse');
  });

  it('forwards contactWidth and contactHeight on DrawPointerSample', () => {
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 50,
        clientY: 60,
        width: 28,
        height: 32,
        timeStamp: 100,
      }),
    );
    vi.advanceTimersByTime(120);
    expect(callbacks.onDrawStart).toHaveBeenCalledWith(
      expect.objectContaining({
        pointerType: 'touch',
        contactWidth: 28,
        contactHeight: 32,
      }),
    );
  });

  it('routes single-finger touch to orbit when stylusOnlyDraw is enabled while allowing pen draw and 2-finger gestures', () => {
    expect(manager.getStylusOnlyDraw()).toBe(false);
    manager.setStylusOnlyDraw(true);
    expect(manager.getStylusOnlyDraw()).toBe(true);

    // Single-finger touch drag should orbit, NOT draw
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 100,
        clientY: 100,
        timeStamp: 100,
      }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 135,
        clientY: 120,
        timeStamp: 120,
      }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 135,
        clientY: 120,
        timeStamp: 140,
      }),
    );
    vi.advanceTimersByTime(200);
    expect(callbacks.onOrbit).toHaveBeenCalledWith(35, 20);
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();

    // 2-finger tap undo still works in stylusOnlyDraw mode
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 100,
        clientY: 100,
        timeStamp: 500,
      }),
    );
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 180,
        clientY: 100,
        timeStamp: 520,
      }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 101,
        clientY: 100,
        timeStamp: 570,
      }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 181,
        clientY: 100,
        timeStamp: 580,
      }),
    );
    expect(callbacks.onUndoGesture).toHaveBeenCalledTimes(1);

    // Pen draws normally
    manager.handlePointerDown(
      makePointerEvent('pointerdown', {
        pointerId: 10,
        pointerType: 'pen',
        clientX: 200,
        clientY: 200,
        pressure: 0.65,
        timeStamp: 700,
      }),
    );
    manager.handlePointerMove(
      makePointerEvent('pointermove', {
        pointerId: 10,
        pointerType: 'pen',
        clientX: 220,
        clientY: 210,
        pressure: 0.8,
        timeStamp: 716,
      }),
    );
    manager.handlePointerUp(
      makePointerEvent('pointerup', {
        pointerId: 10,
        pointerType: 'pen',
        clientX: 220,
        clientY: 210,
        pressure: 0,
        timeStamp: 732,
      }),
    );
    expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);
    expect(callbacks.onDrawMove).toHaveBeenCalledTimes(1);
    expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
  });
});
