import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrokeStabilizer } from '../../../src/engine/input/StrokeStabilizer';
import {
  UniversalInputManager,
  type InputCallbacks,
} from '../../../src/engine/input/UniversalInputManager';

function makeCallbacks(): InputCallbacks {
  return {
    onDrawStart: vi.fn(),
    onDrawMove: vi.fn(),
    onDrawEnd: vi.fn(),
    onOrbit: vi.fn(),
    onPan: vi.fn(),
    onZoom: vi.fn(),
    onUndoGesture: vi.fn(),
    onRedoGesture: vi.fn(),
    onStylusDetected: vi.fn(),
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
  shiftKey?: boolean;
  ctrlKey?: boolean;
  timeStamp?: number;
  coalesced?: PointerEvent[];
}

function makePointerEvent(
  type: string,
  init: SyntheticPointerInit = {},
): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    buttons: init.buttons ?? (type === 'pointerup' ? 0 : 1),
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
  }) as unknown as PointerEvent;

  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1, configurable: true },
    pointerType: { value: init.pointerType ?? 'mouse', configurable: true },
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

  if (init.coalesced !== undefined) {
    Object.defineProperty(event, 'getCoalescedEvents', {
      value: () => init.coalesced ?? [],
      configurable: true,
    });
  }

  return event;
}

function makeWheelEvent(init: WheelEventInit = {}): WheelEvent {
  return new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaX: init.deltaX ?? 0,
    deltaY: init.deltaY ?? 0,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
  });
}

describe('StrokeStabilizer', () => {
  it('passes points through untouched when level is 0', () => {
    const s = new StrokeStabilizer(0);
    expect(s.getLevel()).toBe(0);

    expect(s.filter2D(10, 20, 0)).toEqual({ x: 10, y: 20 });
    expect(s.filter2D(55, -12, 16)).toEqual({ x: 55, y: -12 });
    expect(s.filter2D(55.5, 100.25, 32)).toEqual({ x: 55.5, y: 100.25 });
  });

  it('clamps stabilization level to [0, 1] and resets cleanly', () => {
    const s = new StrokeStabilizer(2.5);
    expect(s.getLevel()).toBe(1);
    s.setLevel(-0.4);
    expect(s.getLevel()).toBe(0);
    s.setLevel(Number.NaN);
    expect(s.getLevel()).toBe(0);

    s.setLevel(0.8);
    expect(s.filter2D(0, 0, 0)).toEqual({ x: 0, y: 0 });
    const mid = s.filter2D(100, 0, 16);
    expect(mid.x).toBeGreaterThan(0);
    expect(mid.x).toBeLessThan(100);

    s.reset();
    expect(s.filter2D(250, 150, 500)).toEqual({ x: 250, y: 150 });
  });

  it('significantly damps high-frequency jitter at level 0.7 while tracking trend', () => {
    const s = new StrokeStabilizer(0.7);
    const rawYs: number[] = [];
    const filteredYs: number[] = [];
    let lastFilteredX = 0;

    for (let i = 0; i < 40; i++) {
      const rawX = i * 3;
      const rawY = i % 2 === 0 ? 6 : -6;
      rawYs.push(rawY);
      const out = s.filter2D(rawX, rawY, i * 16);
      filteredYs.push(out.y);
      lastFilteredX = out.x;
    }

    const rawAbsMean =
      rawYs.slice(10).reduce((sum, y) => sum + Math.abs(y), 0) / 30;
    const filteredAbsMean =
      filteredYs.slice(10).reduce((sum, y) => sum + Math.abs(y), 0) / 30;

    expect(filteredAbsMean).toBeLessThan(rawAbsMean * 0.35);
    expect(lastFilteredX).toBeGreaterThan(80);
    expect(lastFilteredX).toBeLessThanOrEqual(39 * 3);
  });

  it('computes a smooth inverse velocity-to-pressure curve clamped to [minPressure, maxPressure]', () => {
    const s = new StrokeStabilizer(0.5);
    const pSlow = s.computeVelocityPressure(0, 0.2, 0.9);
    const pMed = s.computeVelocityPressure(500, 0.2, 0.9);
    const pFast = s.computeVelocityPressure(3000, 0.2, 0.9);
    const pExtreme = s.computeVelocityPressure(1_000_000, 0.2, 0.9);
    const pNegative = s.computeVelocityPressure(-200, 0.2, 0.9);
    const pNaN = s.computeVelocityPressure(Number.NaN, 0.2, 0.9);

    expect(pSlow).toBeCloseTo(0.9, 5);
    expect(pNegative).toBeCloseTo(0.9, 5);
    expect(pNaN).toBeCloseTo(0.9, 5);
    expect(pMed).toBeLessThan(pSlow);
    expect(pMed).toBeGreaterThan(pFast);
    expect(pFast).toBeGreaterThanOrEqual(0.2);
    expect(pExtreme).toBeGreaterThanOrEqual(0.2);
    expect(pExtreme).toBeLessThan(0.21);
  });

  it('increases damping monotonically from level 0.5 to 1.0 and stays consistent across 60 Hz vs 120 Hz', () => {
    const measureJitterMean = (level: number): number => {
      const s = new StrokeStabilizer(level);
      s.filter2D(0, 0, 0);
      let sum = 0;
      for (let i = 1; i <= 60; i++) {
        const out = s.filter2D(i * 3, i % 2 === 0 ? 6 : -6, i * 16);
        if (i >= 15) sum += Math.abs(out.y);
      }
      return sum / 46;
    };

    const mean05 = measureJitterMean(0.5);
    const mean07 = measureJitterMean(0.7);
    const mean10 = measureJitterMean(1.0);
    expect(mean07).toBeLessThan(mean05);
    expect(mean10).toBeLessThan(mean07);

    // Compare step response at t = 320ms under 60 Hz (dt=16ms) vs 120 Hz (dt=8ms)
    const runStep = (dtMs: number): number => {
      const s = new StrokeStabilizer(0.8);
      let x = s.filter2D(0, 0, 0).x;
      for (let t = dtMs; t <= 320; t += dtMs) {
        x = s.filter2D(100, 0, t).x;
      }
      return x;
    };

    const x60 = runStep(16);
    const x120 = runStep(8);
    expect(Math.abs(x60 - x120)).toBeLessThan(5);
  });
});

describe('UniversalInputManager', () => {
  let el: HTMLDivElement;
  let callbacks: InputCallbacks;
  let manager: UniversalInputManager;

  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('div');
    document.body.appendChild(el);
    callbacks = makeCallbacks();
    manager = new UniversalInputManager(el, callbacks);
  });

  afterEach(() => {
    manager.detach();
    el.remove();
    vi.useRealTimers();
  });

  describe('Desktop wheel routing (Mouse vs Trackpad mode)', () => {
    it('routes wheel to onZoom in default mouse mode', () => {
      expect(manager.getNavigationMode()).toBe('mouse');
      const wheel = makeWheelEvent({ deltaX: 5, deltaY: 120 });
      manager.handleWheel(wheel);

      expect(callbacks.onZoom).toHaveBeenCalledWith(120);
      expect(callbacks.onOrbit).not.toHaveBeenCalled();
      expect(callbacks.onPan).not.toHaveBeenCalled();
      expect(wheel.defaultPrevented).toBe(true);
    });

    it('routes 2-finger scroll to onOrbit, Shift+scroll to onPan, and ctrlKey pinch to onZoom in trackpad mode', () => {
      manager.setNavigationMode('trackpad');
      expect(manager.getNavigationMode()).toBe('trackpad');

      manager.handleWheel(makeWheelEvent({ deltaX: 12, deltaY: -8 }));
      expect(callbacks.onOrbit).toHaveBeenCalledWith(12, -8);

      manager.handleWheel(makeWheelEvent({ deltaX: 20, deltaY: 15, shiftKey: true }));
      expect(callbacks.onPan).toHaveBeenCalledWith(20, 15);

      manager.handleWheel(makeWheelEvent({ deltaY: -40, ctrlKey: true }));
      expect(callbacks.onZoom).toHaveBeenCalledWith(-40);
    });
  });

  describe('Desktop mouse actions & coalesced events', () => {
    it('draws on left-drag and consumes getCoalescedEvents when available', () => {
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          clientX: 10,
          clientY: 20,
          pressure: 0.5,
          timeStamp: 100,
        }),
      );
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);

      const c1 = makePointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 14,
        clientY: 22,
        timeStamp: 104,
      });
      const c2 = makePointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 18,
        clientY: 26,
        timeStamp: 108,
      });
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 18,
          clientY: 26,
          timeStamp: 108,
          coalesced: [c1, c2],
        }),
      );
      expect(callbacks.onDrawMove).toHaveBeenCalledTimes(2);
      expect((callbacks.onDrawMove as ReturnType<typeof vi.fn>).mock.calls[0][0].clientX).toBe(14);
      expect((callbacks.onDrawMove as ReturnType<typeof vi.fn>).mock.calls[1][0].clientX).toBe(18);

      // Fallback when getCoalescedEvents is absent
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 25,
          clientY: 30,
          timeStamp: 120,
        }),
      );
      expect(callbacks.onDrawMove).toHaveBeenCalledTimes(3);
      expect((callbacks.onDrawMove as ReturnType<typeof vi.fn>).mock.calls[2][0].clientX).toBe(25);

      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          clientX: 25,
          clientY: 30,
          timeStamp: 130,
        }),
      );
      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });

    it('orbits on right-drag, pans on middle-drag and Shift+right-drag', () => {
      // Right-drag -> Orbit
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 1, button: 2, clientX: 50, clientY: 50 }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', { pointerId: 1, buttons: 2, clientX: 70, clientY: 60 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 1, button: 2, clientX: 70, clientY: 60 }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(20, 10);
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();

      // Middle-drag -> Pan
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 2, button: 1, clientX: 10, clientY: 10 }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', { pointerId: 2, buttons: 4, clientX: 25, clientY: 5 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 2, button: 1, clientX: 25, clientY: 5 }),
      );
      expect(callbacks.onPan).toHaveBeenNthCalledWith(1, 15, -5);

      // Shift+Right-drag -> Pan
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 3,
          button: 2,
          shiftKey: true,
          clientX: 100,
          clientY: 100,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 3,
          buttons: 2,
          shiftKey: true,
          clientX: 90,
          clientY: 120,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 3, button: 2, clientX: 90, clientY: 120 }),
      );
      expect(callbacks.onPan).toHaveBeenNthCalledWith(2, -10, 20);
    });

    it('orbits on Space+left-drag and pans on Shift+Space+left-drag', () => {
      manager.setSpaceHeld(true);
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 0, clientY: 0 }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', { pointerId: 1, clientX: 18, clientY: -6 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 1, button: 0, clientX: 18, clientY: -6 }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(18, -6);
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          button: 0,
          shiftKey: true,
          clientX: 10,
          clientY: 10,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 2,
          shiftKey: true,
          clientX: 30,
          clientY: 25,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 2, button: 0, clientX: 30, clientY: 25 }),
      );
      expect(callbacks.onPan).toHaveBeenCalledWith(20, 15);
    });
  });

  describe('Stylus detection & Review Focus #3 (palm rejection + 250ms cooldown)', () => {
    it('auto-detects stylus, forwards native pressure & tilt, and suppresses palm touch during contact and 250ms cooldown', () => {
      // Pen down at t=100
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 10,
          pointerType: 'pen',
          clientX: 40,
          clientY: 60,
          pressure: 0.72,
          tiltX: 18,
          tiltY: -9,
          timeStamp: 100,
        }),
      );
      expect(manager.isStylusMode()).toBe(true);
      expect(callbacks.onStylusDetected).toHaveBeenCalledTimes(1);
      expect(callbacks.onStylusDetected).toHaveBeenCalledWith(true);
      expect(callbacks.onDrawStart).toHaveBeenCalledWith(
        expect.objectContaining({
          pointerType: 'pen',
          pressure: 0.72,
          tiltX: 18,
          tiltY: -9,
        }),
      );

      // Palm touch during active pen contact -> MUST be suppressed
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 200,
          clientY: 200,
          timeStamp: 120,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 260,
          clientY: 230,
          timeStamp: 140,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 260,
          clientY: 230,
          timeStamp: 150,
        }),
      );
      expect(callbacks.onOrbit).not.toHaveBeenCalled();
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);

      // Pen lift at t=200 (cooldown active until t=450 inclusive)
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 10,
          pointerType: 'pen',
          clientX: 50,
          clientY: 70,
          pressure: 0,
          timeStamp: 200,
        }),
      );
      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);

      // Palm touch 150ms after pen lift (t=350) -> MUST be suppressed
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 350,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 160,
          clientY: 140,
          timeStamp: 370,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 160,
          clientY: 140,
          timeStamp: 390,
        }),
      );
      expect(callbacks.onOrbit).not.toHaveBeenCalled();
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);

      // Palm touch at exact 250ms boundary (t=450) -> MUST be suppressed
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 22,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 450,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 22,
          pointerType: 'touch',
          clientX: 140,
          clientY: 110,
          timeStamp: 450,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 22,
          pointerType: 'touch',
          clientX: 140,
          clientY: 110,
          timeStamp: 450,
        }),
      );
      expect(callbacks.onOrbit).not.toHaveBeenCalled();

      // Finger touch after >250ms cooldown (t=460) -> Adaptive Feather iPad Mode: 1-finger Orbit!
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 23,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 460,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 23,
          pointerType: 'touch',
          clientX: 130,
          clientY: 115,
          timeStamp: 476,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 23,
          pointerType: 'touch',
          clientX: 130,
          clientY: 115,
          timeStamp: 490,
        }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(30, 15);
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);
    });

    it('uses 2-finger pan and pinch zoom in Adaptive Stylus mode', () => {
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 10, pointerType: 'pen', timeStamp: 10 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 10, pointerType: 'pen', timeStamp: 20 }),
      );

      // Well past 250ms cooldown
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 400,
        }),
      );
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
          timeStamp: 405,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 110,
          timeStamp: 420,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 220,
          clientY: 110,
          timeStamp: 420,
        }),
      );

      expect(callbacks.onPan).toHaveBeenCalled();
      expect(callbacks.onOrbit).not.toHaveBeenCalled();
    });

    it('suppresses touch while pen is hovering (pointermove without contact) and for 250ms after hover', () => {
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 10,
          pointerType: 'pen',
          buttons: 0,
          clientX: 10,
          clientY: 10,
          timeStamp: 100,
        }),
      );
      expect(manager.isStylusMode()).toBe(true);

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 80,
          clientY: 80,
          timeStamp: 200,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 120,
          clientY: 100,
          timeStamp: 220,
        }),
      );
      expect(callbacks.onOrbit).not.toHaveBeenCalled();
    });

    it('uses performance.now() domain when pen event has timeStamp = 0 so touch is not locked out after 250ms', () => {
      const startNow = performance.now();

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 10,
          pointerType: 'pen',
          timeStamp: 0,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 10,
          pointerType: 'pen',
          timeStamp: 0,
        }),
      );

      // Within 250ms (DOMHighResTimeStamp domain) -> still rejected
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 10,
          clientY: 10,
          timeStamp: startNow + 120,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 40,
          clientY: 20,
          timeStamp: startNow + 140,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 20,
          pointerType: 'touch',
          clientX: 40,
          clientY: 20,
          timeStamp: startNow + 150,
        }),
      );
      expect(callbacks.onOrbit).not.toHaveBeenCalled();

      // Past 250ms in performance.now() domain -> allowed (not locked out against Date.now())
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 10,
          clientY: 10,
          timeStamp: startNow + 260,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 35,
          clientY: 25,
          timeStamp: startNow + 280,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 21,
          pointerType: 'touch',
          clientX: 35,
          clientY: 25,
          timeStamp: startNow + 290,
        }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(25, 15);
    });
  });

  describe('Finger-only multi-touch gestures', () => {
    it('emits onUndoGesture on 2-finger tap without leaving a stray onDrawStart', () => {
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 1000,
        }),
      );
      // Grace window hasn't elapsed yet
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 160,
          clientY: 100,
          timeStamp: 1020,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 101,
          clientY: 101,
          timeStamp: 1080,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 161,
          clientY: 100,
          timeStamp: 1090,
        }),
      );

      vi.advanceTimersByTime(500);
      expect(callbacks.onUndoGesture).toHaveBeenCalledTimes(1);
      expect(callbacks.onRedoGesture).not.toHaveBeenCalled();
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('emits onRedoGesture on 3-finger tap without leaving a stray onDrawStart', () => {
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 1000,
        }),
      );
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 150,
          clientY: 100,
          timeStamp: 1015,
        }),
      );
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
          timeStamp: 1030,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 102,
          timeStamp: 1090,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 151,
          clientY: 100,
          timeStamp: 1095,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 200,
          clientY: 101,
          timeStamp: 1100,
        }),
      );

      vi.advanceTimersByTime(500);
      expect(callbacks.onRedoGesture).toHaveBeenCalledTimes(1);
      expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('orbits on 2-finger drag, zooms on 2-finger pinch, and pans on 3-finger drag', () => {
      // 2-finger drag -> Orbit (parallel move)
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 100,
        }),
      );
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
          timeStamp: 105,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 110,
          timeStamp: 120,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 220,
          clientY: 110,
          timeStamp: 120,
        }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalled();
      const orbitCalls = (callbacks.onOrbit as ReturnType<typeof vi.fn<InputCallbacks['onOrbit']>>).mock.calls;
      const totalOrbitX = orbitCalls.reduce((sum, c) => sum + c[0], 0);
      const totalOrbitY = orbitCalls.reduce((sum, c) => sum + c[1], 0);
      expect(totalOrbitX).toBeCloseTo(20, 5);
      expect(totalOrbitY).toBeCloseTo(10, 5);

      // 2-finger pinch out (spread apart) -> Zoom in (negative delta matching wheel)
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 90,
          clientY: 110,
          timeStamp: 140,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 250,
          clientY: 110,
          timeStamp: 140,
        }),
      );
      expect(callbacks.onZoom).toHaveBeenCalled();
      const totalZoom = (callbacks.onZoom as ReturnType<typeof vi.fn<InputCallbacks['onZoom']>>).mock.calls.reduce(
        (sum, c) => sum + c[0],
        0,
      );
      expect(totalZoom).toBeLessThan(0);

      // Add 3rd finger -> Pan
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 170,
          clientY: 110,
          timeStamp: 150,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 140,
          timeStamp: 170,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 280,
          clientY: 140,
          timeStamp: 170,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 200,
          clientY: 140,
          timeStamp: 170,
        }),
      );
      expect(callbacks.onPan).toHaveBeenCalled();
      const panCalls = (callbacks.onPan as ReturnType<typeof vi.fn<InputCallbacks['onPan']>>).mock.calls;
      const totalPanX = panCalls.reduce((sum, c) => sum + c[0], 0);
      const totalPanY = panCalls.reduce((sum, c) => sum + c[1], 0);
      expect(totalPanX).toBeCloseTo(30, 5);
      expect(totalPanY).toBeCloseTo(30, 5);

      manager.handlePointerUp(makePointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', timeStamp: 200 }));
      manager.handlePointerUp(makePointerEvent('pointerup', { pointerId: 2, pointerType: 'touch', timeStamp: 200 }));
      manager.handlePointerUp(makePointerEvent('pointerup', { pointerId: 3, pointerType: 'touch', timeStamp: 200 }));
      expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
      expect(callbacks.onRedoGesture).not.toHaveBeenCalled();
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    });

    it('supports 1-finger orbit when touchOrbitMode is enabled and restores draw when disabled', () => {
      manager.setTouchOrbitMode(true);
      expect(manager.isTouchOrbitMode()).toBe(true);

      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50, timeStamp: 100 }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 70, timeStamp: 120 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 70, timeStamp: 140 }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(30, 20);
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();

      manager.setTouchOrbitMode(false);
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 10, clientY: 10, timeStamp: 200 }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 30, clientY: 10, timeStamp: 216 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 2, pointerType: 'touch', clientX: 30, clientY: 10, timeStamp: 232 }),
      );
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);
      expect(callbacks.onDrawMove).toHaveBeenCalledTimes(1);
      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });

    it('does not emit spurious onUndoGesture when a 2nd finger lands after an active 1-finger draw or 1-finger stylus orbit', () => {
      // Case A: active 1-finger draw (grace timer elapsed) -> 2nd finger down & quick lift
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 50,
          clientY: 50,
          timeStamp: 1000,
        }),
      );
      vi.advanceTimersByTime(100);
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 120,
          clientY: 50,
          timeStamp: 1110,
        }),
      );
      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);

      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', timeStamp: 1150 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 2, pointerType: 'touch', timeStamp: 1160 }),
      );
      expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
      expect(callbacks.onRedoGesture).not.toHaveBeenCalled();

      // Case B: 1-finger stylus orbit past tap threshold -> 2nd finger down & quick lift
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 10, pointerType: 'pen', timeStamp: 2000 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 10, pointerType: 'pen', timeStamp: 2010 }),
      );

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 2400,
        }),
      );
      manager.handlePointerMove(
        makePointerEvent('pointermove', {
          pointerId: 3,
          pointerType: 'touch',
          clientX: 130,
          clientY: 100,
          timeStamp: 2440,
        }),
      );
      expect(callbacks.onOrbit).toHaveBeenCalledWith(30, 0);

      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 4,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
          timeStamp: 2460,
        }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 3, pointerType: 'touch', timeStamp: 2490 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 4, pointerType: 'touch', timeStamp: 2500 }),
      );
      expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
      expect(callbacks.onRedoGesture).not.toHaveBeenCalled();
    });
  });

  describe('Lifecycle, attach/detach cleanup, and pointercancel safety', () => {
    it('sets touch-action: none on attach, tracks window Space/blur, and cleans everything up on detach', () => {
      el.style.touchAction = 'auto';
      manager.attach();
      expect(el.style.touchAction).toBe('none');

      // Press Space on window -> left-drag orbits
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', cancelable: true }));
      el.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 0, clientY: 0 }));
      el.dispatchEvent(makePointerEvent('pointermove', { pointerId: 1, clientX: 15, clientY: 5 }));
      el.dispatchEvent(makePointerEvent('pointerup', { pointerId: 1, button: 0, clientX: 15, clientY: 5 }));
      expect(callbacks.onOrbit).toHaveBeenCalledWith(15, 5);

      // Start pending touch draw so a timer is active, then detach
      el.dispatchEvent(
        makePointerEvent('pointerdown', {
          pointerId: 5,
          pointerType: 'touch',
          clientX: 40,
          clientY: 40,
          timeStamp: 500,
        }),
      );
      expect(vi.getTimerCount()).toBe(1);

      manager.detach();
      expect(el.style.touchAction).toBe('auto');
      expect(vi.getTimerCount()).toBe(0);

      // After detach, listeners on element and window must no longer respond
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      el.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 6, button: 0, clientX: 0, clientY: 0 }));
      el.dispatchEvent(makeWheelEvent({ deltaY: 100 }));
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();
      expect(callbacks.onZoom).not.toHaveBeenCalled();
    });

    it('cleans up pending touch timer and cancels gesture on pointercancel', () => {
      manager.handlePointerDown(
        makePointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
          timeStamp: 100,
        }),
      );
      expect(vi.getTimerCount()).toBe(1);
      manager.handlePointerCancel(
        makePointerEvent('pointercancel', { pointerId: 1, pointerType: 'touch', timeStamp: 120 }),
      );
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(500);
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();

      // Multi-touch cancel must not emit Undo
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 10, clientY: 10, timeStamp: 200 }),
      );
      manager.handlePointerDown(
        makePointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch', clientX: 60, clientY: 10, timeStamp: 210 }),
      );
      manager.handlePointerCancel(
        makePointerEvent('pointercancel', { pointerId: 2, pointerType: 'touch', timeStamp: 220 }),
      );
      manager.handlePointerUp(
        makePointerEvent('pointerup', { pointerId: 3, pointerType: 'touch', timeStamp: 230 }),
      );
      expect(callbacks.onUndoGesture).not.toHaveBeenCalled();
    });

    it('finalizes an active draw at its last sample position and releases Space on window blur', () => {
      manager.attach();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      window.dispatchEvent(new Event('blur'));

      // After blur, Space is no longer held so left-drag draws again
      el.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 120, clientY: 140 }),
      );
      el.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 1, clientX: 185, clientY: 210 }),
      );
      expect(callbacks.onDrawStart).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('blur'));
      expect(callbacks.onDrawEnd).toHaveBeenCalledWith(
        expect.objectContaining({ clientX: 185, clientY: 210, pressure: 0 }),
      );
    });

    it('ignores Space keydown on buttons and inside open dialogs without preventDefault or orbit mode', () => {
      manager.attach();

      const button = document.createElement('button');
      const innerSpan = document.createElement('span');
      button.appendChild(innerSpan);
      document.body.appendChild(button);

      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      const dialogChild = document.createElement('div');
      dialog.appendChild(dialogChild);
      document.body.appendChild(dialog);

      try {
        for (const target of [button, innerSpan, dialog, dialogChild]) {
          const spaceEvent = new KeyboardEvent('keydown', {
            code: 'Space',
            bubbles: true,
            cancelable: true,
          });
          target.dispatchEvent(spaceEvent);
          expect(spaceEvent.defaultPrevented).toBe(false);

          // Left-drag must still draw instead of entering Space-orbit mode.
          el.dispatchEvent(
            makePointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 10, clientY: 10 }),
          );
          el.dispatchEvent(
            makePointerEvent('pointermove', { pointerId: 1, clientX: 25, clientY: 20 }),
          );
          el.dispatchEvent(
            makePointerEvent('pointerup', { pointerId: 1, button: 0, clientX: 25, clientY: 20 }),
          );
        }

        expect(callbacks.onOrbit).not.toHaveBeenCalled();
        expect(callbacks.onDrawStart).toHaveBeenCalledTimes(4);
      } finally {
        button.remove();
        dialog.remove();
      }
    });
  });
});
