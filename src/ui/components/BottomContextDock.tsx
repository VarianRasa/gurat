import { useEffect, useId, useRef, useState } from 'react';
import {
  Axis3d,
  ChevronDown,
  ChevronUp,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Grid2x2,
  Lasso,
  Maximize2,
  Move,
  Orbit,
  Repeat2,
  RotateCw,
  Spline,
  SquareDashed,
  Trash2,
  Waves,
  X,
} from 'lucide-react';
import type { GuideData } from '../../engine/core/types';
import type { LiquifyMode } from '../../engine/tools/LiquifyMath';
import type { SelectMarqueeMode } from '../../engine/tools/SelectionMarquee';
import type { TransformMode } from '../../engine/tools/ToolController';
import { useGuratStore, type TransformPadMode } from '../store/useGuratStore';

const TRANSFORM_MODES: Array<{ id: TransformMode; label: string; icon: React.ReactNode }> = [
  { id: 'move', label: 'Move', icon: <Move className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'rotate', label: 'Rotate', icon: <RotateCw className="h-3.5 w-3.5" strokeWidth={1.75} /> },
  { id: 'scale', label: 'Scale', icon: <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} /> },
];

const PAD_MODES: Array<{ id: TransformPadMode; label: string }> = [
  { id: 'joystick', label: 'Joystick' },
  { id: 'dpad', label: 'D-Pad' },
  { id: 'dial', label: 'Dial' },
];

const LIQUIFY_MODES: Array<{ id: LiquifyMode; label: string }> = [
  { id: 'push', label: 'Push' },
  { id: 'pinch', label: 'Pinch' },
  { id: 'comb', label: 'Comb' },
];

const SELECT_DRAG_MODES: Array<{
  id: SelectMarqueeMode;
  label: string;
  title: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'lasso',
    label: 'Lasso',
    title: 'Lasso drag select (draw freeform loop around strokes)',
    icon: <Lasso className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />,
  },
  {
    id: 'box',
    label: 'Box',
    title: 'Box drag select (drag rectangle around strokes)',
    icon: <SquareDashed className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />,
  },
];

const PUCK_MAX_OFFSET = 20;

function isBendableGuide(guide: GuideData | null | undefined): guide is GuideData {
  if (!guide) return false;
  return (
    guide.type === 'extruded' ||
    guide.type === 'bent' ||
    (guide.type === 'primitive' && guide.primitiveKind === 'plane')
  );
}

function normalizeAngleDelta(delta: number): number {
  let out = delta;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

export function BottomContextDock() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const timelineOnionOpen = useGuratStore((s) => s.timelineOnionOpen);
  const transformPadMode = useGuratStore((s) => s.transformPadMode);
  const setTransformPadMode = useGuratStore((s) => s.setTransformPadMode);

  const idPrefix = useId();
  const hasSelection =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null;
  const isLiquifyTool = snapshot.activeTool === 'liquify';
  const showContextualBar = hasSelection || isLiquifyTool;
  const hideOnMobileDrawer = stageOpen || canvasesRailOpen ? 'max-md:hidden' : '';
  const bottomOffsetClass = timelineOpen
    ? timelineOnionOpen
      ? 'bottom-[260px] sm:bottom-[204px] lg:bottom-[152px]'
      : 'bottom-[172px] sm:bottom-[132px] lg:bottom-[84px]'
    : 'bottom-4';

  const padRef = useRef<HTMLDivElement | null>(null);
  const puckRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const originCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);

  const dialRef = useRef<HTMLDivElement | null>(null);
  const dialPointerIdRef = useRef<number | null>(null);
  const lastDialAngleRef = useRef<number | null>(null);
  const dialDraggingRef = useRef(false);
  const [dialAngleDeg, setDialAngleDeg] = useState(0);

  const depthDraggingRef = useRef(false);
  const lastDepthRef = useRef(0);
  const [depthValue, setDepthValue] = useState(0);

  const [draftTension, setDraftTension] = useState<{ id: string; value: number } | null>(null);
  const pendingTensionRef = useRef<{ id: string; value: number } | null>(null);

  const [draftBendDeg, setDraftBendDeg] = useState<{ id: string; value: number } | null>(null);
  const pendingBendRef = useRef<{ id: string; value: number } | null>(null);
  const [arrayBarOpen, setArrayBarOpen] = useState(false);
  const [arrayCount, setArrayCount] = useState(6);
  const [arraySpacing, setArraySpacing] = useState(0.2);
  const [arrayAxis, setArrayAxis] = useState<'x' | 'y' | 'z'>('x');

  const [isShortViewport, setIsShortViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight <= 420 : false,
  );
  const [dockMinimized, setDockMinimized] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight <= 420 : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const short = window.innerHeight <= 420;
      setIsShortViewport((prev) => {
        if (short && !prev) {
          setDockMinimized(true);
        } else if (!short && prev) {
          setDockMinimized(false);
        }
        return short;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const engineRef = useRef(engine);
  const modeRef = useRef(snapshot.transformMode);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    modeRef.current = snapshot.transformMode;
  }, [snapshot.transformMode]);

  const finishJoystickSession = (el?: HTMLDivElement | null, pointerId?: number) => {
    if (el && pointerId !== undefined && typeof el.releasePointerCapture === 'function') {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore unsupported capture release
      }
    }
    if (puckRef.current) {
      puckRef.current.style.transform = 'translate3d(0px, 0px, 0px)';
    }
    activePointerIdRef.current = null;
    lastCoordsRef.current = null;
    originCoordsRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      engineRef.current?.endJoystickTransform();
    }
  };

  const finishDialSession = (el?: HTMLDivElement | null, pointerId?: number) => {
    if (el && pointerId !== undefined && typeof el.releasePointerCapture === 'function') {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore unsupported capture release
      }
    }
    dialPointerIdRef.current = null;
    lastDialAngleRef.current = null;
    if (dialDraggingRef.current) {
      dialDraggingRef.current = false;
      engineRef.current?.endJoystickTransform();
    }
  };

  const finishDepthSession = () => {
    lastDepthRef.current = 0;
    setDepthValue(0);
    if (depthDraggingRef.current) {
      depthDraggingRef.current = false;
      engineRef.current?.endJoystickTransform();
    }
  };

  const commitPendingTension = () => {
    const pending = pendingTensionRef.current;
    if (!pending) return;
    pendingTensionRef.current = null;
    setDraftTension(null);
    engineRef.current?.setGuideLoftTension(pending.id, pending.value);
  };

  const commitPendingBend = () => {
    const pending = pendingBendRef.current;
    if (!pending) return;
    pendingBendRef.current = null;
    setDraftBendDeg(null);
    engineRef.current?.bendGuide(pending.id, (pending.value * Math.PI) / 180);
  };

  useEffect(() => {
    return () => {
      finishJoystickSession(padRef.current, activePointerIdRef.current ?? undefined);
      finishDialSession(dialRef.current, dialPointerIdRef.current ?? undefined);
      finishDepthSession();
      commitPendingTension();
      commitPendingBend();
    };
  }, []);

  const selectionKey = [
    snapshot.selectedLightId ?? '',
    snapshot.selectedCanvasId ?? '',
    snapshot.selectedGuideId ?? '',
    snapshot.selectedStrokeIds.join(','),
    snapshot.selectedFillIds.join(','),
  ].join('|');

  useEffect(() => {
    setDialAngleDeg(0);
  }, [selectionKey]);

  useEffect(() => {
    if (!hasSelection) {
      finishJoystickSession(padRef.current, activePointerIdRef.current ?? undefined);
      finishDialSession(dialRef.current, dialPointerIdRef.current ?? undefined);
      finishDepthSession();
    }
  }, [hasSelection]);

  const getScaleFactor = (mode: TransformMode): number => {
    if (mode === 'rotate') return 0.014;
    if (mode === 'scale') return 0.008;
    return 0.015;
  };

  const nudgeStep = (axis: 'x' | 'y' | 'z', sign: -1 | 1) => {
    if (!engine) return;
    if (typeof engine.nudgeSelectedAxis === 'function') {
      engine.nudgeSelectedAxis(axis, sign);
      return;
    }
    const mode = snapshot.transformMode;
    const mag = mode === 'rotate' ? Math.PI / 12 : mode === 'scale' ? 0.1 : 0.2;
    const step = mag * sign;
    const dx = axis === 'x' ? step : 0;
    const dy = axis === 'y' ? step : 0;
    const dz = axis === 'z' ? step : 0;
    engine.beginJoystickTransform();
    engine.applyJoystickTransform(dx, dy, dz);
    engine.endJoystickTransform();
  };

  const selectedGuide =
    snapshot.selectedGuideId !== null
      ? snapshot.guides.find((g) => g.id === snapshot.selectedGuideId) ?? null
      : null;
  const selectedLight =
    snapshot.selectedLightId !== null
      ? snapshot.lights.find((l) => l.id === snapshot.selectedLightId) ?? null
      : null;

  const canLoft = snapshot.selectedStrokeIds.length >= 2;
  const canRevolve = snapshot.selectedStrokeIds.length === 1;
  const canFlip =
    snapshot.selectedStrokeIds.length > 0 || snapshot.selectedFillIds.length > 0;
  const canDuplicate =
    snapshot.selectedCanvasId === null && snapshot.selectedLightId === null;

  const renderGuideModifierSliders = (guide: GuideData | null) => {
    if (!guide) return null;
    if (guide.type === 'loft' && Array.isArray(guide.loftCurves) && guide.loftCurves.length >= 2) {
      const value =
        draftTension?.id === guide.id ? draftTension.value : guide.loftTension ?? 0.5;
      return (
        <div className="flex w-[112px] flex-col gap-0.5 px-1">
          <div className="flex items-center justify-between text-[10px] font-medium text-[var(--studio-fg-muted)]">
            <label htmlFor={`${idPrefix}-loft-tension`}>Loft Tension</label>
            <span className="tabular-nums">{value.toFixed(2)}</span>
          </div>
          <input
            id={`${idPrefix}-loft-tension`}
            type="range"
            aria-label="Loft tension"
            min={0}
            max={1}
            step={0.05}
            value={value}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (pendingTensionRef.current && pendingTensionRef.current.id !== guide.id) {
                commitPendingTension();
              }
              pendingTensionRef.current = { id: guide.id, value: next };
              setDraftTension({ id: guide.id, value: next });
            }}
            onPointerUp={commitPendingTension}
            onPointerCancel={commitPendingTension}
            onKeyUp={commitPendingTension}
            onBlur={commitPendingTension}
            className="studio-slider w-full"
          />
        </div>
      );
    }
    if (isBendableGuide(guide)) {
      const value =
        draftBendDeg?.id === guide.id
          ? draftBendDeg.value
          : Math.round(((guide.bendAngle ?? 0) * 180) / Math.PI);
      return (
        <div className="flex w-[112px] flex-col gap-0.5 px-1">
          <div className="flex items-center justify-between text-[10px] font-medium text-[var(--studio-fg-muted)]">
            <label htmlFor={`${idPrefix}-bend-angle`}>Bend Angle</label>
            <span className="tabular-nums">{value}°</span>
          </div>
          <input
            id={`${idPrefix}-bend-angle`}
            type="range"
            aria-label="Bend angle"
            min={-180}
            max={180}
            step={1}
            value={value}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (pendingBendRef.current && pendingBendRef.current.id !== guide.id) {
                commitPendingBend();
              }
              pendingBendRef.current = { id: guide.id, value: next };
              setDraftBendDeg({ id: guide.id, value: next });
            }}
            onPointerUp={commitPendingBend}
            onPointerCancel={commitPendingBend}
            onKeyUp={commitPendingBend}
            onBlur={commitPendingBend}
            className="studio-slider w-full"
          />
        </div>
      );
    }
    return null;
  };

  if (showContextualBar) {
    const strokeCount = snapshot.selectedStrokeIds.length;
    const fillCount = snapshot.selectedFillIds.length;
    const dockTab: 'transform' | 'liquify' = isLiquifyTool ? 'liquify' : 'transform';
    const label =
      snapshot.selectedLightId !== null
        ? 'Light Selected'
        : snapshot.selectedCanvasId !== null
          ? 'Canvas'
          : snapshot.selectedGuideId !== null
            ? 'Guide'
            : fillCount > 0 && strokeCount === 0
              ? `${fillCount} ${fillCount === 1 ? 'fill' : 'fills'}`
              : strokeCount > 0 && fillCount > 0
                ? `${strokeCount + fillCount} items`
                : strokeCount > 0
                  ? `${strokeCount} ${strokeCount === 1 ? 'stroke' : 'strokes'}`
                  : 'Liquify';

    const disableRotate = selectedLight !== null && selectedLight.kind === 'point';
    const disableScale = selectedLight !== null;
    const effectivePadMode: TransformPadMode =
      disableRotate && transformPadMode === 'dial' ? 'joystick' : transformPadMode;

    const effectiveBottomClass = isShortViewport ? 'bottom-2' : bottomOffsetClass;

    return (
      <div
        aria-label={dockTab === 'liquify' ? 'Liquify controls' : 'Transform controls'}
        className={`pointer-events-none fixed left-1/2 -translate-x-1/2 ${effectiveBottomClass} z-20 flex w-fit max-w-[calc(100vw-24px)] justify-center ${hideOnMobileDrawer}`}
      >
        <div
          data-testid="transform-dock-card"
          className={`studio-pill studio-drawer-panel pointer-events-auto flex flex-col items-center gap-1.5 rounded-[26px] px-2.5 ${
            dockMinimized ? 'max-w-[calc(100vw-160px)] py-1' : 'max-w-[calc(100vw-24px)] py-2'
          }`}
        >
          {/* Top row: Transform | Liquify segmented toggle + selection badge + Minimize/Expand */}
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Selection dock mode"
              className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={dockTab === 'transform'}
                onClick={() => {
                  if (isLiquifyTool) {
                    engine?.setTool('select');
                  }
                }}
                className={`min-h-10 rounded-lg px-2.5 text-[11.5px] font-medium tracking-tight transition-colors ${
                  dockTab === 'transform'
                    ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                    : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                }`}
              >
                Transform
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dockTab === 'liquify'}
                onClick={() => engine?.setTool('liquify')}
                className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium tracking-tight transition-colors ${
                  dockTab === 'liquify'
                    ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                    : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                }`}
              >
                <Waves className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Liquify</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {snapshot.activeTool === 'select' && !dockMinimized ? (
                <div
                  role="group"
                  aria-label="Drag selection mode"
                  className="flex items-center gap-0.5 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
                >
                  {SELECT_DRAG_MODES.map((m) => {
                    const active = snapshot.selectDragMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-label={`${m.label} select`}
                        aria-pressed={active}
                        title={m.title}
                        onClick={() => engine?.setSelectDragMode?.(m.id)}
                        className={`flex min-h-10 items-center gap-1 rounded-lg px-2 text-[11px] font-medium tracking-tight transition-colors ${
                          active
                            ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                            : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                        }`}
                      >
                        {m.icon}
                        <span className="hidden sm:inline">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <span className="px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                {label}
              </span>

              <button
                type="button"
                onClick={() => setDockMinimized((v) => !v)}
                aria-label={dockMinimized ? 'Expand transform panel' : 'Minimize transform panel'}
                aria-expanded={!dockMinimized}
                title={dockMinimized ? 'Expand transform controls' : 'Minimize to keep 3D canvas clear'}
                className="studio-btn h-10 w-10 shrink-0"
              >
                {dockMinimized ? (
                  <ChevronUp className="h-4 w-4" strokeWidth={1.8} />
                ) : (
                  <ChevronDown className="h-4 w-4" strokeWidth={1.8} />
                )}
              </button>
            </div>
          </div>

          {dockMinimized ? null : dockTab === 'liquify' ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <div role="group" aria-label="Liquify mode" className="flex items-center gap-1">
                {LIQUIFY_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={snapshot.liquifyMode === m.id}
                    onClick={() => engine?.setLiquifyMode(m.id)}
                    className={`studio-chip px-3 ${
                      snapshot.liquifyMode === m.id ? 'studio-chip-active' : ''
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <span className="studio-divider-y hidden h-8 sm:block" aria-hidden="true" />

              <div className="flex w-[112px] flex-col gap-0.5">
                <div className="flex items-center justify-between text-[10px] font-medium text-[var(--studio-fg-muted)]">
                  <label htmlFor={`${idPrefix}-liq-radius`}>Radius</label>
                  <span className="tabular-nums">{snapshot.liquifyRadius.toFixed(2)}</span>
                </div>
                <input
                  id={`${idPrefix}-liq-radius`}
                  type="range"
                  aria-label="Liquify radius"
                  min={0.15}
                  max={3}
                  step={0.05}
                  value={snapshot.liquifyRadius}
                  onChange={(e) => engine?.setLiquifyRadius(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex w-[112px] flex-col gap-0.5">
                <div className="flex items-center justify-between text-[10px] font-medium text-[var(--studio-fg-muted)]">
                  <label htmlFor={`${idPrefix}-liq-strength`}>Strength</label>
                  <span className="tabular-nums">
                    {Math.round(snapshot.liquifyStrength * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-liq-strength`}
                  type="range"
                  aria-label="Liquify strength"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={snapshot.liquifyStrength}
                  onChange={(e) => engine?.setLiquifyStrength(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>

              <button
                type="button"
                onClick={() => engine?.setTool(hasSelection ? 'select' : 'draw')}
                aria-label="Exit Liquify"
                title="Exit Liquify"
                className="studio-btn"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          ) : !hasSelection ? (
            <p className="px-2 py-1 text-[12px] text-[var(--studio-fg-muted)]">
              Select strokes, guides, canvases, or lights to transform.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {/* Transform mode & pad switcher */}
              <div className="flex flex-col items-start gap-1">
                <div role="group" aria-label="Transform mode" className="flex items-center gap-1">
                  {TRANSFORM_MODES.map((mode) => {
                    const disabled =
                      (mode.id === 'rotate' && disableRotate) ||
                      (mode.id === 'scale' && disableScale);
                    const isActive = !disabled && snapshot.transformMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => engine?.setTransformMode(mode.id)}
                        aria-label={mode.label}
                        aria-pressed={isActive}
                        title={
                          disabled
                            ? `${mode.label} is not available for this selection`
                            : mode.label
                        }
                        className={`studio-chip gap-1 px-2 ${
                          isActive ? 'studio-chip-active' : ''
                        }`}
                      >
                        {mode.icon}
                        <span className="hidden sm:inline">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  role="tablist"
                  aria-label="Spatial pad mode"
                  className="grid grid-cols-3 gap-0.5 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
                >
                  {PAD_MODES.map((pad) => {
                    const padDisabled = pad.id === 'dial' && disableRotate;
                    return (
                      <button
                        key={pad.id}
                        type="button"
                        role="tab"
                        disabled={padDisabled}
                        aria-selected={effectivePadMode === pad.id}
                        title={padDisabled ? 'Rotation is unavailable for point lights' : pad.label}
                        onClick={() => {
                          setTransformPadMode(pad.id);
                          if (pad.id === 'dial' && !disableRotate) {
                            engine?.setTransformMode('rotate');
                          }
                        }}
                        className={`min-h-10 rounded-lg px-2 text-[10.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-[0.38] ${
                          effectivePadMode === pad.id
                            ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                            : 'text-[var(--studio-fg-muted)] enabled:hover:text-[var(--studio-fg)]'
                        }`}
                      >
                        {pad.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <span className="studio-divider-y hidden h-12 sm:block" aria-hidden="true" />

              {/* Spatial pad */}
              {effectivePadMode === 'joystick' ? (
                <div
                  ref={padRef}
                  role="application"
                  aria-label="Transform Joystick"
                  title={`Drag to ${snapshot.transformMode} along camera plane`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    activePointerIdRef.current = e.pointerId;
                    originCoordsRef.current = { x: e.clientX, y: e.clientY };
                    lastCoordsRef.current = { x: e.clientX, y: e.clientY };
                    draggingRef.current = true;
                    if (typeof e.currentTarget.setPointerCapture === 'function') {
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // ignore unsupported environments
                      }
                    }
                    engine?.beginJoystickTransform();
                  }}
                  onPointerMove={(e) => {
                    if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
                    const last = lastCoordsRef.current;
                    const origin = originCoordsRef.current;
                    if (!last || !origin) return;

                    const stepX = e.clientX - last.x;
                    const stepY = e.clientY - last.y;
                    lastCoordsRef.current = { x: e.clientX, y: e.clientY };

                    const totalX = e.clientX - origin.x;
                    const totalY = e.clientY - origin.y;
                    const dist = Math.hypot(totalX, totalY);
                    const clampedDist = Math.min(PUCK_MAX_OFFSET, dist);
                    const puckX = dist > 0.001 ? (totalX / dist) * clampedDist : 0;
                    const puckY = dist > 0.001 ? (totalY / dist) * clampedDist : 0;
                    if (puckRef.current) {
                      puckRef.current.style.transform = `translate3d(${puckX}px, ${puckY}px, 0px)`;
                    }

                    const factor = getScaleFactor(modeRef.current);
                    engine?.applyJoystickTransform(stepX * factor, -stepY * factor, 0);
                  }}
                  onPointerUp={(e) => {
                    if (activePointerIdRef.current !== e.pointerId) return;
                    finishJoystickSession(e.currentTarget, e.pointerId);
                  }}
                  onPointerCancel={(e) => {
                    if (activePointerIdRef.current !== e.pointerId) return;
                    finishJoystickSession(e.currentTarget, e.pointerId);
                  }}
                  onLostPointerCapture={() => {
                    finishJoystickSession();
                  }}
                  className="relative flex h-14 w-14 shrink-0 cursor-grab touch-none items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] active:cursor-grabbing"
                >
                  <span
                    className="pointer-events-none absolute inset-x-3 h-px bg-[var(--studio-divider)]"
                    aria-hidden="true"
                  />
                  <span
                    className="pointer-events-none absolute inset-y-3 w-px bg-[var(--studio-divider)]"
                    aria-hidden="true"
                  />
                  <div
                    ref={puckRef}
                    className="pointer-events-none h-6 w-6 rounded-full bg-[var(--studio-active-bg)] shadow-md ring-2 ring-[var(--studio-surface-elevated)] transition-transform duration-75"
                    style={{ transform: 'translate3d(0px, 0px, 0px)' }}
                  />
                </div>
              ) : effectivePadMode === 'dpad' ? (
                snapshot.transformMode === 'scale' ? (
                  <div
                    role="group"
                    aria-label="Uniform Scale D-Pad"
                    className="flex items-center gap-1.5"
                  >
                    <button
                      type="button"
                      aria-label="Shrink (-)"
                      onClick={() => nudgeStep('x', -1)}
                      className="flex min-h-10 items-center justify-center rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[11.5px] font-semibold text-[var(--studio-fg)] transition-colors hover:bg-[var(--studio-hover)]"
                    >
                      Shrink (-)
                    </button>
                    <button
                      type="button"
                      aria-label="Grow (+)"
                      onClick={() => nudgeStep('x', 1)}
                      className="flex min-h-10 items-center justify-center rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[11.5px] font-semibold text-[var(--studio-fg)] transition-colors hover:bg-[var(--studio-hover)]"
                    >
                      Grow (+)
                    </button>
                  </div>
                ) : (
                  <div
                    role="group"
                    aria-label="RGB X Y Z Directional D-Pad"
                    className="grid grid-cols-3 gap-1"
                  >
                    <button
                      type="button"
                      aria-label="Nudge -X"
                      onClick={() => nudgeStep('x', -1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-x)]/30 bg-[var(--studio-axis-x-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-x)] transition-opacity hover:opacity-85"
                    >
                      -X
                    </button>
                    <button
                      type="button"
                      aria-label="Nudge +X"
                      onClick={() => nudgeStep('x', 1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-x)]/30 bg-[var(--studio-axis-x-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-x)] transition-opacity hover:opacity-85"
                    >
                      +X
                    </button>
                    <button
                      type="button"
                      aria-label="Nudge +Y"
                      onClick={() => nudgeStep('y', 1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-y)]/30 bg-[var(--studio-axis-y-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-y)] transition-opacity hover:opacity-85"
                    >
                      +Y
                    </button>
                    <button
                      type="button"
                      aria-label="Nudge -Y"
                      onClick={() => nudgeStep('y', -1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-y)]/30 bg-[var(--studio-axis-y-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-y)] transition-opacity hover:opacity-85"
                    >
                      -Y
                    </button>
                    <button
                      type="button"
                      aria-label="Nudge -Z"
                      onClick={() => nudgeStep('z', -1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-z)]/30 bg-[var(--studio-axis-z-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-z)] transition-opacity hover:opacity-85"
                    >
                      -Z
                    </button>
                    <button
                      type="button"
                      aria-label="Nudge +Z"
                      onClick={() => nudgeStep('z', 1)}
                      className="flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[var(--studio-axis-z)]/30 bg-[var(--studio-axis-z-bg)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-axis-z)] transition-opacity hover:opacity-85"
                    >
                      +Z
                    </button>
                  </div>
                )
              ) : (
                <div
                  ref={dialRef}
                  role="application"
                  aria-label="Rotation Dial"
                  title="Drag circularly to rotate selection"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const cx = rect.left + rect.width / 2;
                    const cy = rect.top + rect.height / 2;
                    dialPointerIdRef.current = e.pointerId;
                    lastDialAngleRef.current = Math.atan2(e.clientY - cy, e.clientX - cx);
                    dialDraggingRef.current = true;
                    if (typeof e.currentTarget.setPointerCapture === 'function') {
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // ignore unsupported environments
                      }
                    }
                    if (!disableRotate && modeRef.current !== 'rotate') {
                      engine?.setTransformMode('rotate');
                    }
                    engine?.beginJoystickTransform();
                  }}
                  onPointerMove={(e) => {
                    if (!dialDraggingRef.current || dialPointerIdRef.current !== e.pointerId) return;
                    const prevAngle = lastDialAngleRef.current;
                    if (prevAngle === null) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const cx = rect.left + rect.width / 2;
                    const cy = rect.top + rect.height / 2;
                    const nextAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
                    const delta = normalizeAngleDelta(nextAngle - prevAngle);
                    lastDialAngleRef.current = nextAngle;
                    setDialAngleDeg((deg) => (((deg + (delta * 180) / Math.PI) % 360) + 360) % 360);
                    engine?.applyJoystickTransform(0, 0, -delta);
                  }}
                  onPointerUp={(e) => {
                    if (dialPointerIdRef.current !== e.pointerId) return;
                    finishDialSession(e.currentTarget, e.pointerId);
                  }}
                  onPointerCancel={(e) => {
                    if (dialPointerIdRef.current !== e.pointerId) return;
                    finishDialSession(e.currentTarget, e.pointerId);
                  }}
                  onLostPointerCapture={() => {
                    finishDialSession();
                  }}
                  className="relative flex h-14 w-14 shrink-0 cursor-grab touch-none items-center justify-center rounded-full border-2 border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] active:cursor-grabbing"
                >
                  <div
                    className="pointer-events-none flex h-full w-full items-start justify-center pt-1"
                    style={{ transform: `rotate(${dialAngleDeg}deg)` }}
                  >
                    <span className="h-3 w-1.5 rounded-full bg-[var(--studio-accent)]" />
                  </div>
                  <span className="pointer-events-none absolute text-[9.5px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                    {((Math.round(dialAngleDeg) % 360) + 360) % 360}°
                  </span>
                </div>
              )}

              {/* Z-Depth slider */}
              <div className="flex w-[84px] flex-col gap-0.5 sm:w-[90px]">
                <div className="flex items-center justify-between text-[10px] font-medium text-[var(--studio-fg-muted)]">
                  <span>Z Depth</span>
                  <span className="tabular-nums">{depthValue.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Z Depth"
                  min={-3}
                  max={3}
                  step={0.05}
                  value={depthValue}
                  onPointerDown={() => {
                    if (!depthDraggingRef.current) {
                      depthDraggingRef.current = true;
                      lastDepthRef.current = 0;
                      engine?.beginJoystickTransform();
                    }
                  }}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (!depthDraggingRef.current) {
                      depthDraggingRef.current = true;
                      lastDepthRef.current = 0;
                      engine?.beginJoystickTransform();
                    }
                    const deltaZ = next - lastDepthRef.current;
                    lastDepthRef.current = next;
                    setDepthValue(next);
                    engine?.applyJoystickTransform(0, 0, deltaZ);
                  }}
                  onPointerUp={finishDepthSession}
                  onPointerCancel={finishDepthSession}
                  onKeyUp={finishDepthSession}
                  onBlur={finishDepthSession}
                  className="studio-slider w-full"
                />
              </div>

              {renderGuideModifierSliders(selectedGuide)}

              <span className="studio-divider-y hidden h-10 sm:block" aria-hidden="true" />

              {/* Quick selection actions: Loft/Revolve, Flip X/Y, Gizmo, Duplicate, Delete, Clear */}
              <div className="flex flex-wrap items-center justify-center gap-0.5">
                {canLoft ? (
                  <button
                    type="button"
                    onClick={() => engine?.createLoftFromSelectedStrokes()}
                    aria-label="Loft"
                    title="Create Loft Guide from selected strokes"
                    className="studio-chip px-2.5 text-[11px]"
                  >
                    Loft
                  </button>
                ) : null}
                {canRevolve ? (
                  <button
                    type="button"
                    onClick={() => engine?.revolveSelectedStroke()}
                    aria-label="Revolve"
                    title="Create Revolve Guide from selected stroke"
                    className="studio-chip px-2.5 text-[11px]"
                  >
                    Revolve
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!canFlip}
                  onClick={() => engine?.flipSelected('x')}
                  aria-label="Flip X"
                  title={canFlip ? 'Flip horizontally' : 'Select strokes or fills to flip'}
                  className="studio-btn"
                >
                  <FlipHorizontal2 className="h-4 w-4" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  disabled={!canFlip}
                  onClick={() => engine?.flipSelected('y')}
                  aria-label="Flip Y"
                  title={canFlip ? 'Flip vertically' : 'Select strokes or fills to flip'}
                  className="studio-btn"
                >
                  <FlipVertical2 className="h-4 w-4" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  onClick={() => engine?.setShowGizmo(!snapshot.showGizmo)}
                  aria-label="3D Gizmo"
                  aria-pressed={snapshot.showGizmo}
                  title="Toggle 3D Axis Gizmo"
                  className={`studio-btn ${snapshot.showGizmo ? 'studio-btn-active' : ''}`}
                >
                  <Axis3d className="h-4 w-4" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  disabled={!canDuplicate}
                  onClick={() => engine?.duplicateSelected()}
                  aria-label="Duplicate selection"
                  title={
                    canDuplicate ? 'Duplicate' : 'Duplicate is unavailable for canvases and lights'
                  }
                  className="studio-btn"
                >
                  <Copy className="h-4 w-4" strokeWidth={1.7} />
                </button>
                {strokeCount > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={!snapshot.hasLastTransform}
                      onClick={() => engine?.repeatLastTransform(true)}
                      aria-label="Repeat last transform"
                      title={
                        snapshot.hasLastTransform
                          ? 'Duplicate and repeat last transform'
                          : 'Move, rotate, or scale once to enable Repeat'
                      }
                      className="studio-btn"
                    >
                      <Repeat2 className="h-4 w-4" strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setArrayBarOpen((prev) => !prev)}
                      aria-label="Linear array"
                      aria-pressed={arrayBarOpen}
                      title="Linear Array (duplicate strokes at exact spacing)"
                      className={`studio-btn ${arrayBarOpen ? 'studio-btn-active' : ''}`}
                    >
                      <Grid2x2 className="h-4 w-4" strokeWidth={1.7} />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => engine?.deleteSelected()}
                  aria-label="Delete selection"
                  title="Delete (Backspace)"
                  className="studio-btn studio-btn-danger"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  onClick={() => engine?.clearSelection()}
                  aria-label="Clear selection"
                  title="Done / Clear selection"
                  className="studio-btn"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}

          {dockTab === 'transform' && strokeCount > 0 && arrayBarOpen ? (
            <>
              <div className="studio-divider-x" aria-hidden="true" />
              <div
                role="group"
                aria-label="Linear array controls"
                className="flex flex-wrap items-center justify-center gap-1.5 px-1"
              >
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Array
                </span>
                <label className="flex items-center gap-1 text-[11px]">
                  <span className="text-[var(--studio-fg-muted)]">Qty</span>
                  <input
                    type="number"
                    aria-label="Array count"
                    min={2}
                    max={48}
                    step={1}
                    value={arrayCount}
                    onChange={(e) => setArrayCount(Math.max(2, Math.min(48, Math.floor(Number(e.target.value) || 2))))}
                    className="h-9 w-14 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-center text-[11.5px] tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1 text-[11px]">
                  <span className="text-[var(--studio-fg-muted)]">Step (m)</span>
                  <input
                    type="number"
                    aria-label="Array spacing meters"
                    min={0.01}
                    max={50}
                    step={0.05}
                    value={arraySpacing}
                    onChange={(e) => setArraySpacing(Math.max(0.01, Number(e.target.value) || 0.2))}
                    className="h-9 w-16 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-center text-[11.5px] tabular-nums"
                  />
                </label>
                <div className="flex items-center gap-0.5">
                  {(['x', 'y', 'z'] as const).map((ax) => (
                    <button
                      key={ax}
                      type="button"
                      aria-label={`Array axis ${ax.toUpperCase()}`}
                      aria-pressed={arrayAxis === ax}
                      onClick={() => setArrayAxis(ax)}
                      className={`studio-chip min-h-9 min-w-9 px-2 text-[10.5px] uppercase ${
                        arrayAxis === ax ? 'studio-chip-active' : ''
                      }`}
                    >
                      {ax}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const dir: [number, number, number] =
                      arrayAxis === 'x' ? [1, 0, 0] : arrayAxis === 'y' ? [0, 1, 0] : [0, 0, 1];
                    engine?.duplicateSelectedLinearArray(arrayCount, arraySpacing, dir);
                    setArrayBarOpen(false);
                  }}
                  className="studio-chip studio-chip-active min-h-9 px-3 text-[11px]"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setArrayBarOpen(false)}
                  className="studio-chip min-h-9 px-2.5 text-[11px]"
                >
                  Cancel
                </button>
              </div>
            </>
          ) : null}

          {dockTab === 'transform' && strokeCount > 0 ? (
            <>
              <div className="studio-divider-x" aria-hidden="true" />
              <div
                role="group"
                aria-label="Curve refine"
                className="flex flex-wrap items-center justify-center gap-1"
              >
                <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Curve Refine
                </span>
                <button
                  type="button"
                  onClick={() => engine?.smoothSelectedStrokes()}
                  className="studio-chip min-h-10 px-2.5 text-[11px]"
                >
                  Smooth
                </button>
                <button
                  type="button"
                  onClick={() => engine?.simplifySelectedStrokes()}
                  className="studio-chip min-h-10 px-2.5 text-[11px]"
                >
                  Simplify
                </button>
                <button
                  type="button"
                  onClick={() => engine?.adjustSelectedStrokeThickness(0.85)}
                  className="studio-chip min-h-10 px-2.5 text-[11px]"
                >
                  Thin -
                </button>
                <button
                  type="button"
                  onClick={() => engine?.adjustSelectedStrokeThickness(1.18)}
                  className="studio-chip min-h-10 px-2.5 text-[11px]"
                >
                  Thick +
                </button>
                <button
                  type="button"
                  disabled={strokeCount !== 1}
                  aria-pressed={snapshot.editingCurveStrokeId !== null}
                  title={
                    strokeCount === 1
                      ? 'Edit stroke control points'
                      : 'Select a single stroke to edit its curve'
                  }
                  onClick={() =>
                    engine?.setCurveEditMode(snapshot.editingCurveStrokeId === null)
                  }
                  className={`studio-chip min-h-10 px-2.5 text-[11px] ${
                    snapshot.editingCurveStrokeId !== null ? 'studio-chip-active' : ''
                  }`}
                >
                  Edit Curve
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  if (snapshot.isDrawingGuide) {
    return (
      <div
        aria-label="Drawing 3D Guide status"
        className={`pointer-events-none fixed inset-x-0 ${bottomOffsetClass} z-20 flex justify-center px-3 ${hideOnMobileDrawer}`}
      >
        <div className="studio-pill pointer-events-auto flex items-center gap-2 rounded-full py-1 pl-3.5 pr-1">
          <Spline className="h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={1.75} />
          <span className="text-[12.5px] font-medium tracking-tight">
            Drawing 3D Guide: drag on canvas
          </span>
          <button
            type="button"
            onClick={() => engine?.startDrawGuideMode(false)}
            className="studio-chip studio-chip-active rounded-full px-3 text-[11.5px]"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  if (snapshot.touchOrbitMode) {
    return (
      <div
        aria-label="Orbit mode status"
        className={`pointer-events-none fixed inset-x-0 ${bottomOffsetClass} z-20 flex justify-center px-3 ${hideOnMobileDrawer}`}
      >
        <div className="studio-pill pointer-events-auto flex items-center gap-2 rounded-full py-1 pl-3.5 pr-1">
          <Orbit className="h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={1.75} />
          <span className="text-[12.5px] font-medium tracking-tight">Orbit mode active</span>
          <button
            type="button"
            onClick={() => engine?.setTouchOrbitMode(false)}
            aria-label="Exit Orbit Mode"
            className="studio-chip studio-chip-active rounded-full px-3 text-[11.5px]"
          >
            Draw
          </button>
        </div>
      </div>
    );
  }

  // Idle drawing mode: ZERO permanent bottom bar for maximum open 3D canvas!
  return null;
}
