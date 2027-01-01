import type { NavigationMode } from '../core/types';

export interface DrawPointerSample {
  clientX: number;
  clientY: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  pointerType: 'mouse' | 'pen' | 'touch';
  timestamp: number;
  shiftKey: boolean;
  contactWidth?: number;
  contactHeight?: number;
}

export interface InputCallbacks {
  onDrawStart(sample: DrawPointerSample): void;
  onDrawMove(sample: DrawPointerSample): void;
  onDrawEnd(sample: DrawPointerSample): void;
  onOrbit(dx: number, dy: number): void;
  onPan(dx: number, dy: number): void;
  onZoom(delta: number): void;
  onUndoGesture?(): void;
  onRedoGesture?(): void;
  onQuickUndo?: () => void;
  onQuickRedo?: () => void;
  onTouchEyedropper?: (clientX: number, clientY: number) => void;
  onStylusDetected?(detected: boolean): void;
  onActiveInputDeviceChange?(device: 'mouse' | 'pen' | 'touch'): void;
}

export type UniversalInputCallbacks = InputCallbacks;

type PointerKind = 'mouse' | 'pen' | 'touch';
type ActivePointerMode = 'draw' | 'orbit' | 'pan';

interface ActivePointerAction {
  pointerId: number;
  kind: ActivePointerMode;
  lastX: number;
  lastY: number;
  lastSample: DrawPointerSample;
}

interface TouchPoint {
  id: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  totalTravel: number;
  startTime: number;
  sample: DrawPointerSample;
}

interface PendingTouchDraw {
  pointerId: number;
  sample: DrawPointerSample;
}

const PALM_REJECTION_COOLDOWN_MS = 250;
const MULTITOUCH_GRACE_MS = 90;
const DRAW_SLOP_PX = 6;
const TAP_MAX_DOWN_WINDOW_MS = 260;
const TAP_MAX_MOVE_PX = 14;
const PINCH_TAP_SLOP_PX = 14;
const TAP_MAX_DURATION_MS = 280;
const EYEDROPPER_HOLD_MS = 480;
const EYEDROPPER_MAX_MOVE_PX = 8;

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function normalizePointerType(pointerType: string | undefined): PointerKind {
  if (pointerType === 'pen') return 'pen';
  if (pointerType === 'touch') return 'touch';
  return 'mouse';
}

function getEventTimestamp(e: PointerEvent): number {
  if (typeof e.timeStamp === 'number' && Number.isFinite(e.timeStamp) && e.timeStamp > 0) {
    return e.timeStamp;
  }
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

const SPACE_IGNORED_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], button, a, [role="button"], [role="switch"], [role="tab"], [role="menuitem"], [role="slider"], [role="dialog"]';

function shouldIgnoreSpaceTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest(SPACE_IGNORED_SELECTOR) !== null;
}

function toDrawSample(e: PointerEvent, pointerType: PointerKind): DrawPointerSample {
  const pressure = Number.isFinite(e.pressure) ? clamp01(e.pressure) : 0.5;
  const tiltX = Number.isFinite(e.tiltX) ? e.tiltX : 0;
  const tiltY = Number.isFinite(e.tiltY) ? e.tiltY : 0;
  const contactWidth =
    typeof e.width === 'number' && Number.isFinite(e.width) && e.width > 0 ? e.width : 1;
  const contactHeight =
    typeof e.height === 'number' && Number.isFinite(e.height) && e.height > 0 ? e.height : 1;

  return {
    clientX: e.clientX,
    clientY: e.clientY,
    pressure,
    tiltX,
    tiltY,
    pointerType,
    timestamp: getEventTimestamp(e),
    shiftKey: Boolean(e.shiftKey),
    contactWidth,
    contactHeight,
  };
}

/**
 * Conflict-free unified PointerEvent/WheelEvent router across mouse, trackpad,
 * stylus/pen tablets (with palm rejection + 250ms cooldown), and multi-touch.
 *
 * Zoom delta convention matches WheelEvent.deltaY:
 * negative delta zooms in, positive delta zooms out.
 */
export class UniversalInputManager {
  private readonly element: HTMLElement;
  private readonly callbacks: InputCallbacks;

  private navigationMode: NavigationMode = 'mouse';
  private touchOrbitMode = false;
  private stylusMode = false;
  private activeInputDevice: PointerKind = 'mouse';
  private stylusOnlyDraw = false;
  private traceViewLocked = false;
  private spaceHeld = false;
  private externalDragActive = false;
  private attached = false;
  private previousTouchAction = '';

  private penInContact = false;
  private penCooldownUntilMs = -Infinity;

  private activeMouseAction: ActivePointerAction | null = null;
  private activePenAction: ActivePointerAction | null = null;

  private readonly activeTouches = new Map<number, TouchPoint>();
  private pendingTouchDraw: PendingTouchDraw | null = null;
  private pendingTouchTimer: ReturnType<typeof setTimeout> | null = null;
  private activeTouchDrawPointerId: number | null = null;
  private touchEyedropperTimer: ReturnType<typeof setTimeout> | null = null;
  private touchEyedropperPointerId: number | null = null;

  private gestureMultiTouchActive = false;
  private gestureMaxPointers = 0;
  private gestureStartTime = 0;
  private gestureDragged = false;
  private gestureCancelled = false;
  private maxPointerTravel = 0;
  private initialPinchDist: number | null = null;
  private maxPinchChange = 0;
  private prevCentroid: { x: number; y: number } | null = null;
  private prevPinchDist: number | null = null;

  private readonly onPointerDownBound = (e: PointerEvent): void => this.handlePointerDown(e);
  private readonly onPointerMoveBound = (e: PointerEvent): void => this.handlePointerMove(e);
  private readonly onPointerUpBound = (e: PointerEvent): void => this.handlePointerUp(e);
  private readonly onPointerCancelBound = (e: PointerEvent): void => this.handlePointerCancel(e);
  private readonly onWheelBound = (e: WheelEvent): void => this.handleWheel(e);
  private readonly onContextMenuBound = (e: Event): void => {
    e.preventDefault();
  };
  private readonly onKeyDownBound = (e: KeyboardEvent): void => {
    if (e.code !== 'Space' || shouldIgnoreSpaceTarget(e.target)) return;
    e.preventDefault();
    this.setSpaceHeld(true);
  };
  private readonly onKeyUpBound = (e: KeyboardEvent): void => {
    if (e.code !== 'Space') return;
    this.setSpaceHeld(false);
  };
  private readonly onWindowBlurBound = (): void => {
    this.resetActiveStateOnBlur();
  };

  constructor(element: HTMLElement, callbacks: InputCallbacks) {
    this.element = element;
    this.callbacks = callbacks;
  }

  setNavigationMode(mode: NavigationMode): void {
    this.navigationMode = mode;
  }

  /**
   * R1.6b: Locks top-down trace view so touch drag routes to pan + zoom instead of tilting/orbiting.
   */
  setTraceViewLock(locked: boolean): void {
    this.traceViewLocked = Boolean(locked);
  }

  isTraceViewLocked(): boolean {
    return this.traceViewLocked;
  }

  getNavigationMode(): NavigationMode {
    return this.navigationMode;
  }

  setTouchOrbitMode(enabled: boolean): void {
    this.touchOrbitMode = enabled;
  }

  isTouchOrbitMode(): boolean {
    return this.touchOrbitMode;
  }

  isStylusMode(): boolean {
    return this.stylusMode;
  }

  setStylusOnlyDraw(enabled: boolean): void {
    this.stylusOnlyDraw = Boolean(enabled);
  }

  getStylusOnlyDraw(): boolean {
    return this.stylusOnlyDraw;
  }

  getActiveInputDevice(): PointerKind {
    return this.activeInputDevice;
  }

  setSpaceHeld(held: boolean): void {
    this.spaceHeld = held;
  }

  setExternalDragActive(active: boolean): void {
    this.externalDragActive = active;
    if (active) {
      this.activeMouseAction = null;
      this.activePenAction = null;
      this.cancelTouchState(false);
    }
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.previousTouchAction = this.element.style.touchAction;
    this.element.style.touchAction = 'none';

    this.element.addEventListener('pointerdown', this.onPointerDownBound);
    this.element.addEventListener('pointermove', this.onPointerMoveBound);
    this.element.addEventListener('pointerup', this.onPointerUpBound);
    this.element.addEventListener('pointercancel', this.onPointerCancelBound);
    this.element.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.element.addEventListener('contextmenu', this.onContextMenuBound);

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onWindowBlurBound);
    }
  }

  detach(): void {
    this.clearPendingTouchTimer();
    this.clearTouchEyedropperTimer();
    this.pendingTouchDraw = null;
    this.activeTouchDrawPointerId = null;
    this.touchEyedropperPointerId = null;
    this.activeTouches.clear();
    this.resetGestureState();
    this.activeMouseAction = null;
    this.activePenAction = null;
    this.penInContact = false;
    this.spaceHeld = false;
    this.externalDragActive = false;

    if (!this.attached) return;
    this.attached = false;

    this.element.removeEventListener('pointerdown', this.onPointerDownBound);
    this.element.removeEventListener('pointermove', this.onPointerMoveBound);
    this.element.removeEventListener('pointerup', this.onPointerUpBound);
    this.element.removeEventListener('pointercancel', this.onPointerCancelBound);
    this.element.removeEventListener('wheel', this.onWheelBound);
    this.element.removeEventListener('contextmenu', this.onContextMenuBound);
    this.element.style.touchAction = this.previousTouchAction;

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onWindowBlurBound);
    }
  }

  dispose(): void {
    this.detach();
  }

  handlePointerDown(e: PointerEvent): void {
    if (this.externalDragActive) return;
    const pointerType = normalizePointerType(e.pointerType);
    const timestamp = getEventTimestamp(e);

    if (pointerType === 'pen') {
      this.reportActiveInputDevice('pen');
      this.registerPenActivity(timestamp, true);
      this.cancelTouchState(true);
      this.capturePointer(e.pointerId);

      const kind = this.resolveMouseOrPenAction(e);
      const sample = toDrawSample(e, 'pen');
      this.activePenAction = {
        pointerId: e.pointerId,
        kind,
        lastX: e.clientX,
        lastY: e.clientY,
        lastSample: sample,
      };
      if (kind === 'draw') {
        this.callbacks.onDrawStart(sample);
      }
      return;
    }

    if (pointerType === 'mouse') {
      this.reportActiveInputDevice('mouse');
      this.capturePointer(e.pointerId);
      const kind = this.resolveMouseOrPenAction(e);
      const sample = toDrawSample(e, 'mouse');
      this.activeMouseAction = {
        pointerId: e.pointerId,
        kind,
        lastX: e.clientX,
        lastY: e.clientY,
        lastSample: sample,
      };
      if (kind === 'draw') {
        this.callbacks.onDrawStart(sample);
      }
      return;
    }

    // Touch input - apply Review Focus #3 palm rejection + 250ms cooldown
    if (this.isPalmRejected(timestamp)) {
      return;
    }

    this.reportActiveInputDevice('touch');
    this.capturePointer(e.pointerId);
    const sample = toDrawSample(e, 'touch');
    this.activeTouches.set(e.pointerId, {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      totalTravel: 0,
      startTime: timestamp,
      sample,
    });

    if (this.activeTouches.size === 1) {
      this.resetGestureState();
      this.touchEyedropperPointerId = null;
      this.gestureMaxPointers = 1;
      this.gestureStartTime = timestamp;
      this.prevCentroid = { x: e.clientX, y: e.clientY };

      const hasTouchEyedropper = typeof this.callbacks.onTouchEyedropper === 'function';
      if (!this.stylusMode && !this.touchOrbitMode && !this.stylusOnlyDraw) {
        if (hasTouchEyedropper) {
          this.clearPendingTouchTimer();
          this.pendingTouchDraw = { pointerId: e.pointerId, sample };
          this.startTouchEyedropperTimer(e.pointerId);
        } else {
          this.startPendingTouchDraw(e.pointerId, sample);
        }
      } else if (hasTouchEyedropper) {
        this.startTouchEyedropperTimer(e.pointerId);
      }
      return;
    }

    // Second or subsequent finger landed: cancel pending draw and eyedropper hold
    this.clearPendingTouchTimer();
    this.clearTouchEyedropperTimer();
    this.pendingTouchDraw = null;
    this.touchEyedropperPointerId = null;

    if (this.activeTouchDrawPointerId !== null) {
      const activeTouch = this.activeTouches.get(this.activeTouchDrawPointerId);
      this.activeTouchDrawPointerId = null;
      this.gestureDragged = true;
      if (activeTouch) {
        this.callbacks.onDrawEnd(activeTouch.sample);
      }
    }

    if (timestamp - this.gestureStartTime > TAP_MAX_DOWN_WINDOW_MS) {
      this.gestureCancelled = true;
    }

    this.gestureMultiTouchActive = true;
    this.gestureMaxPointers = Math.max(this.gestureMaxPointers, this.activeTouches.size);
    this.prevCentroid = this.computeCentroid();

    if (this.activeTouches.size === 2) {
      const dist = this.computePinchDistance();
      this.prevPinchDist = dist;
      if (this.initialPinchDist === null) {
        this.initialPinchDist = dist;
      }
    } else {
      this.prevPinchDist = null;
    }
  }

  handlePointerMove(e: PointerEvent): void {
    if (this.externalDragActive) return;
    const pointerType = normalizePointerType(e.pointerType);
    const timestamp = getEventTimestamp(e);

    if (pointerType === 'pen') {
      this.reportActiveInputDevice('pen');
      const isActivePen =
        this.activePenAction !== null && this.activePenAction.pointerId === e.pointerId;
      this.registerPenActivity(timestamp, isActivePen);
      this.cancelTouchState(true);

      if (!isActivePen || !this.activePenAction) {
        return;
      }
      this.routeActiveMove(this.activePenAction, e, 'pen');
      return;
    }

    if (pointerType === 'mouse') {
      this.reportActiveInputDevice('mouse');
      if (!this.activeMouseAction || this.activeMouseAction.pointerId !== e.pointerId) {
        return;
      }
      this.routeActiveMove(this.activeMouseAction, e, 'mouse');
      return;
    }

    // Touch move
    if (this.isPalmRejected(timestamp)) {
      return;
    }

    const touch = this.activeTouches.get(e.pointerId);
    if (!touch) return;

    const stepDist = Math.hypot(e.clientX - touch.x, e.clientY - touch.y);
    touch.totalTravel += stepDist;
    touch.x = e.clientX;
    touch.y = e.clientY;
    touch.sample = toDrawSample(e, 'touch');

    const displacement = Math.hypot(touch.x - touch.startX, touch.y - touch.startY);
    const travel = Math.max(displacement, touch.totalTravel);

    if (this.touchEyedropperPointerId === e.pointerId) {
      return;
    }

    if (travel >= EYEDROPPER_MAX_MOVE_PX) {
      this.clearTouchEyedropperTimer();
    }

    if (
      this.pendingTouchDraw !== null &&
      this.pendingTouchDraw.pointerId === e.pointerId &&
      this.activeTouches.size === 1
    ) {
      if (displacement > DRAW_SLOP_PX) {
        const pending = this.pendingTouchDraw;
        this.clearPendingTouchTimer();
        this.clearTouchEyedropperTimer();
        this.pendingTouchDraw = null;
        this.activeTouchDrawPointerId = pending.pointerId;
        this.callbacks.onDrawStart(pending.sample);
        this.emitDrawMoves(e, 'touch');
      }
      return;
    }

    if (this.activeTouchDrawPointerId === e.pointerId) {
      this.emitDrawMoves(e, 'touch');
      return;
    }

    if (this.activeTouches.size === 1 && !this.gestureMultiTouchActive) {
      if (this.stylusMode || this.touchOrbitMode || this.stylusOnlyDraw) {
        if (this.prevCentroid !== null) {
          const dx = touch.x - this.prevCentroid.x;
          const dy = touch.y - this.prevCentroid.y;
          if (dx !== 0 || dy !== 0) {
            if (this.traceViewLocked) {
              this.callbacks.onPan(dx, dy);
            } else {
              this.callbacks.onOrbit(dx, dy);
            }
          }
        }
        this.prevCentroid = { x: touch.x, y: touch.y };
        this.maxPointerTravel = Math.max(this.maxPointerTravel, travel);
        if (this.maxPointerTravel >= TAP_MAX_MOVE_PX) {
          this.gestureDragged = true;
        }
      }
      return;
    }

    if (this.activeTouches.size === 2) {
      const centroid = this.computeCentroid();
      const dist = this.computePinchDistance();

      if (centroid && this.prevCentroid !== null) {
        const dx = centroid.x - this.prevCentroid.x;
        const dy = centroid.y - this.prevCentroid.y;
        if (dx !== 0 || dy !== 0) {
          if (this.stylusMode || this.traceViewLocked) {
            this.callbacks.onPan(dx, dy);
          } else {
            this.callbacks.onOrbit(dx, dy);
          }
        }
      }

      if (dist !== null && this.prevPinchDist !== null) {
        const pinchDelta = dist - this.prevPinchDist;
        if (pinchDelta !== 0) {
          this.callbacks.onZoom(-pinchDelta);
        }
      }

      this.prevCentroid = centroid;
      this.prevPinchDist = dist;
      this.maxPointerTravel = Math.max(this.maxPointerTravel, travel);
      if (dist !== null && this.initialPinchDist !== null) {
        this.maxPinchChange = Math.max(this.maxPinchChange, Math.abs(dist - this.initialPinchDist));
      }
      if (this.maxPointerTravel >= TAP_MAX_MOVE_PX || this.maxPinchChange >= PINCH_TAP_SLOP_PX) {
        this.gestureDragged = true;
      }
      return;
    }

    if (this.activeTouches.size >= 3) {
      const centroid = this.computeCentroid();
      if (centroid && this.prevCentroid !== null) {
        const dx = centroid.x - this.prevCentroid.x;
        const dy = centroid.y - this.prevCentroid.y;
        if (dx !== 0 || dy !== 0) {
          this.callbacks.onPan(dx, dy);
        }
      }
      this.prevCentroid = centroid;
      this.prevPinchDist = null;
      this.maxPointerTravel = Math.max(this.maxPointerTravel, travel);
      if (this.maxPointerTravel >= TAP_MAX_MOVE_PX) {
        this.gestureDragged = true;
      }
    }
  }

  handlePointerUp(e: PointerEvent): void {
    const pointerType = normalizePointerType(e.pointerType);
    const timestamp = getEventTimestamp(e);
    this.releasePointer(e.pointerId);

    if (pointerType === 'pen') {
      this.penInContact = false;
      this.penCooldownUntilMs = timestamp + PALM_REJECTION_COOLDOWN_MS;
      if (this.activePenAction && this.activePenAction.pointerId === e.pointerId) {
        const wasDraw = this.activePenAction.kind === 'draw';
        this.activePenAction = null;
        if (wasDraw) {
          this.callbacks.onDrawEnd(toDrawSample(e, 'pen'));
        }
      }
      return;
    }

    if (pointerType === 'mouse') {
      if (this.activeMouseAction && this.activeMouseAction.pointerId === e.pointerId) {
        const wasDraw = this.activeMouseAction.kind === 'draw';
        this.activeMouseAction = null;
        if (wasDraw) {
          this.callbacks.onDrawEnd(toDrawSample(e, 'mouse'));
        }
      }
      return;
    }

    // Touch up
    const releasedTouch = this.activeTouches.get(e.pointerId);
    if (!releasedTouch) {
      return;
    }

    this.clearTouchEyedropperTimer();

    if (this.touchEyedropperPointerId === e.pointerId) {
      this.touchEyedropperPointerId = null;
      this.activeTouches.delete(e.pointerId);
      if (this.activeTouches.size === 0) {
        this.resetGestureState();
      }
      return;
    }

    const upStep = Math.hypot(e.clientX - releasedTouch.x, e.clientY - releasedTouch.y);
    releasedTouch.totalTravel += upStep;
    const upTravel = Math.max(
      Math.hypot(e.clientX - releasedTouch.startX, e.clientY - releasedTouch.startY),
      releasedTouch.totalTravel,
    );
    this.maxPointerTravel = Math.max(this.maxPointerTravel, upTravel);
    if (this.maxPointerTravel >= TAP_MAX_MOVE_PX) {
      this.gestureDragged = true;
    }

    // Quick single-finger tap before grace timer fired -> emit dot cleanly
    if (this.pendingTouchDraw !== null && this.pendingTouchDraw.pointerId === e.pointerId) {
      const pending = this.pendingTouchDraw;
      this.clearPendingTouchTimer();
      this.pendingTouchDraw = null;
      this.activeTouches.delete(e.pointerId);
      this.resetGestureState();
      this.callbacks.onDrawStart(pending.sample);
      this.callbacks.onDrawEnd(toDrawSample(e, 'touch'));
      return;
    }

    if (this.activeTouchDrawPointerId === e.pointerId) {
      this.activeTouchDrawPointerId = null;
      this.activeTouches.delete(e.pointerId);
      this.resetGestureState();
      this.callbacks.onDrawEnd(toDrawSample(e, 'touch'));
      return;
    }

    this.activeTouches.delete(e.pointerId);

    if (this.activeTouches.size > 0) {
      this.prevCentroid = this.computeCentroid();
      this.prevPinchDist = this.activeTouches.size === 2 ? this.computePinchDistance() : null;
      return;
    }

    // Final finger lifted - recognize 2-finger Undo / 3-finger Redo tap
    const duration = timestamp - this.gestureStartTime;
    const isTap =
      this.gestureMultiTouchActive &&
      !this.gestureCancelled &&
      !this.gestureDragged &&
      duration <= TAP_MAX_DURATION_MS;
    const maxPointers = this.gestureMaxPointers;
    this.resetGestureState();

    if (isTap) {
      if (maxPointers === 2) {
        this.callbacks.onUndoGesture?.();
        this.callbacks.onQuickUndo?.();
      } else if (maxPointers === 3) {
        this.callbacks.onRedoGesture?.();
        this.callbacks.onQuickRedo?.();
      }
    }
  }

  handlePointerCancel(e: PointerEvent): void {
    const pointerType = normalizePointerType(e.pointerType);
    const timestamp = getEventTimestamp(e);
    this.releasePointer(e.pointerId);

    if (pointerType === 'pen') {
      this.penInContact = false;
      this.penCooldownUntilMs = timestamp + PALM_REJECTION_COOLDOWN_MS;
      if (this.activePenAction && this.activePenAction.pointerId === e.pointerId) {
        const wasDraw = this.activePenAction.kind === 'draw';
        this.activePenAction = null;
        if (wasDraw) {
          this.callbacks.onDrawEnd(toDrawSample(e, 'pen'));
        }
      }
      return;
    }

    if (pointerType === 'mouse') {
      if (this.activeMouseAction && this.activeMouseAction.pointerId === e.pointerId) {
        const wasDraw = this.activeMouseAction.kind === 'draw';
        this.activeMouseAction = null;
        if (wasDraw) {
          this.callbacks.onDrawEnd(toDrawSample(e, 'mouse'));
        }
      }
      return;
    }

    // Touch cancel
    this.clearTouchEyedropperTimer();
    if (this.touchEyedropperPointerId === e.pointerId) {
      this.touchEyedropperPointerId = null;
    }

    if (this.pendingTouchDraw !== null && this.pendingTouchDraw.pointerId === e.pointerId) {
      this.clearPendingTouchTimer();
      this.pendingTouchDraw = null;
    }

    if (this.activeTouchDrawPointerId === e.pointerId) {
      this.activeTouchDrawPointerId = null;
      this.callbacks.onDrawEnd(toDrawSample(e, 'touch'));
    }

    this.activeTouches.delete(e.pointerId);
    this.gestureCancelled = true;

    if (this.activeTouches.size === 0) {
      this.resetGestureState();
    } else {
      this.prevCentroid = this.computeCentroid();
      this.prevPinchDist = this.activeTouches.size === 2 ? this.computePinchDistance() : null;
    }
  }

  handleWheel(e: WheelEvent): void {
    if (typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    if (this.externalDragActive) return;

    if (this.navigationMode === 'mouse') {
      this.callbacks.onZoom(e.deltaY);
      return;
    }

    // Trackpad mode
    if (e.ctrlKey) {
      this.callbacks.onZoom(e.deltaY);
    } else if (e.shiftKey) {
      this.callbacks.onPan(e.deltaX, e.deltaY);
    } else {
      this.callbacks.onOrbit(e.deltaX, e.deltaY);
    }
  }

  private resolveMouseOrPenAction(e: PointerEvent): ActivePointerMode {
    if (e.button === 1) return 'pan';
    if (e.button === 2) return e.shiftKey ? 'pan' : 'orbit';
    if (this.spaceHeld) return e.shiftKey ? 'pan' : 'orbit';
    return 'draw';
  }

  private routeActiveMove(
    action: ActivePointerAction,
    e: PointerEvent,
    pointerType: PointerKind,
  ): void {
    if (action.kind === 'draw') {
      action.lastSample = toDrawSample(e, pointerType);
      action.lastX = e.clientX;
      action.lastY = e.clientY;
      this.emitDrawMoves(e, pointerType);
      return;
    }
    const dx = e.clientX - action.lastX;
    const dy = e.clientY - action.lastY;
    action.lastX = e.clientX;
    action.lastY = e.clientY;
    if (dx === 0 && dy === 0) return;

    if (action.kind === 'orbit') {
      this.callbacks.onOrbit(dx, dy);
    } else {
      this.callbacks.onPan(dx, dy);
    }
  }

  private emitDrawMoves(e: PointerEvent, pointerType: PointerKind): void {
    const coalesced =
      typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (coalesced && coalesced.length > 0) {
      for (const sampleEvent of coalesced) {
        this.callbacks.onDrawMove(toDrawSample(sampleEvent, pointerType));
      }
      return;
    }
    this.callbacks.onDrawMove(toDrawSample(e, pointerType));
  }

  private reportActiveInputDevice(device: PointerKind): void {
    if (this.activeInputDevice === device) return;
    this.activeInputDevice = device;
    this.callbacks.onActiveInputDeviceChange?.(device);
  }

  private registerPenActivity(timestamp: number, inContact: boolean): void {
    if (!this.stylusMode) {
      this.stylusMode = true;
      this.callbacks.onStylusDetected?.(true);
    }
    if (inContact) {
      this.penInContact = true;
    }
    this.penCooldownUntilMs = timestamp + PALM_REJECTION_COOLDOWN_MS;
  }

  private isPalmRejected(timestamp: number): boolean {
    return this.penInContact || timestamp <= this.penCooldownUntilMs;
  }

  private startPendingTouchDraw(pointerId: number, sample: DrawPointerSample): void {
    this.clearPendingTouchTimer();
    this.pendingTouchDraw = { pointerId, sample };
    this.pendingTouchTimer = setTimeout(() => {
      this.pendingTouchTimer = null;
      const pending = this.pendingTouchDraw;
      if (!pending || pending.pointerId !== pointerId) return;
      if (this.activeTouches.size !== 1 || this.gestureMultiTouchActive || this.penInContact) {
        this.pendingTouchDraw = null;
        return;
      }
      this.pendingTouchDraw = null;
      this.activeTouchDrawPointerId = pending.pointerId;
      this.callbacks.onDrawStart(pending.sample);
    }, MULTITOUCH_GRACE_MS);
  }

  private clearPendingTouchTimer(): void {
    if (this.pendingTouchTimer !== null) {
      clearTimeout(this.pendingTouchTimer);
      this.pendingTouchTimer = null;
    }
  }

  private startTouchEyedropperTimer(pointerId: number): void {
    if (typeof this.callbacks.onTouchEyedropper !== 'function') return;
    this.clearTouchEyedropperTimer();
    this.touchEyedropperTimer = setTimeout(() => {
      this.touchEyedropperTimer = null;
      if (
        this.activeTouches.size !== 1 ||
        this.gestureMultiTouchActive ||
        this.penInContact ||
        this.externalDragActive
      ) {
        return;
      }
      const touch = this.activeTouches.get(pointerId);
      if (!touch) return;
      const travel = Math.max(
        Math.hypot(touch.x - touch.startX, touch.y - touch.startY),
        touch.totalTravel,
      );
      if (travel >= EYEDROPPER_MAX_MOVE_PX) {
        return;
      }
      this.clearPendingTouchTimer();
      this.pendingTouchDraw = null;
      if (this.activeTouchDrawPointerId === pointerId) {
        this.activeTouchDrawPointerId = null;
      }
      this.touchEyedropperPointerId = pointerId;
      this.callbacks.onTouchEyedropper?.(touch.x, touch.y);
    }, EYEDROPPER_HOLD_MS);
  }

  private clearTouchEyedropperTimer(): void {
    if (this.touchEyedropperTimer !== null) {
      clearTimeout(this.touchEyedropperTimer);
      this.touchEyedropperTimer = null;
    }
  }

  private cancelTouchState(finalizeActiveDraw: boolean): void {
    this.clearPendingTouchTimer();
    this.clearTouchEyedropperTimer();
    this.pendingTouchDraw = null;
    this.touchEyedropperPointerId = null;

    if (this.activeTouchDrawPointerId !== null) {
      const touch = this.activeTouches.get(this.activeTouchDrawPointerId);
      this.activeTouchDrawPointerId = null;
      if (finalizeActiveDraw && touch) {
        this.callbacks.onDrawEnd(touch.sample);
      }
    }

    this.activeTouches.clear();
    this.resetGestureState();
  }

  private resetGestureState(): void {
    this.gestureMultiTouchActive = false;
    this.gestureMaxPointers = 0;
    this.gestureStartTime = 0;
    this.gestureDragged = false;
    this.gestureCancelled = false;
    this.maxPointerTravel = 0;
    this.initialPinchDist = null;
    this.maxPinchChange = 0;
    this.prevCentroid = null;
    this.prevPinchDist = null;
  }

  private resetActiveStateOnBlur(): void {
    this.spaceHeld = false;
    this.externalDragActive = false;
    this.penInContact = false;

    if (this.activeMouseAction) {
      const { kind, lastSample } = this.activeMouseAction;
      this.activeMouseAction = null;
      if (kind === 'draw') {
        this.callbacks.onDrawEnd({ ...lastSample, pressure: 0 });
      }
    }

    if (this.activePenAction) {
      const { kind, lastSample } = this.activePenAction;
      this.activePenAction = null;
      if (kind === 'draw') {
        this.callbacks.onDrawEnd({ ...lastSample, pressure: 0 });
      }
    }

    this.cancelTouchState(true);
  }

  private computeCentroid(): { x: number; y: number } | null {
    const count = this.activeTouches.size;
    if (count === 0) return null;
    let sumX = 0;
    let sumY = 0;
    for (const touch of this.activeTouches.values()) {
      sumX += touch.x;
      sumY += touch.y;
    }
    return { x: sumX / count, y: sumY / count };
  }

  private computePinchDistance(): number | null {
    if (this.activeTouches.size !== 2) return null;
    const iter = this.activeTouches.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private capturePointer(pointerId: number): void {
    try {
      if (typeof this.element.setPointerCapture === 'function') {
        this.element.setPointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic/non-active pointer capture errors
    }
  }

  private releasePointer(pointerId: number): void {
    try {
      if (
        typeof this.element.hasPointerCapture === 'function' &&
        typeof this.element.releasePointerCapture === 'function' &&
        this.element.hasPointerCapture(pointerId)
      ) {
        this.element.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic pointer release errors
    }
  }
}
