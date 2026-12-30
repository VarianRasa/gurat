import { useEffect, useId, useRef, useState } from 'react';
import {
  Axis3d,
  Bookmark,
  Box,
  Circle,
  Copy,
  Cylinder,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Focus,
  Frame,
  Lasso,
  Lock,
  Maximize2,
  Move,
  Orbit,
  RotateCw,
  Spline,
  Square,
  SquareDashed,
  SquareStack,
  Trash2,
  Triangle,
  Unlock,
  Waves,
  X,
} from 'lucide-react';
import type {
  DefaultPlaneMode,
  GuideData,
  PrimitiveKind,
} from '../../engine/core/types';
import type { LiquifyMode } from '../../engine/tools/LiquifyMath';
import type { SelectMarqueeMode } from '../../engine/tools/SelectionMarquee';
import type { TransformMode } from '../../engine/tools/ToolController';
import { useGuratStore, type TransformPadMode } from '../store/useGuratStore';

const PRIMITIVES: Array<{ kind: PrimitiveKind; label: string; icon: React.ReactNode }> = [
  { kind: 'plane', label: 'Plane', icon: <Square className="h-4 w-4" strokeWidth={1.65} /> },
  { kind: 'sphere', label: 'Sphere', icon: <Circle className="h-4 w-4" strokeWidth={1.65} /> },
  { kind: 'cylinder', label: 'Cylinder', icon: <Cylinder className="h-4 w-4" strokeWidth={1.65} /> },
  { kind: 'cube', label: 'Cube', icon: <Box className="h-4 w-4" strokeWidth={1.65} /> },
  { kind: 'cone', label: 'Cone', icon: <Triangle className="h-4 w-4" strokeWidth={1.65} /> },
  {
    kind: 'torus',
    label: 'Torus',
    icon: (
      <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
        <ellipse cx="8" cy="8" rx="6" ry="3.8" stroke="currentColor" strokeWidth="1.5" />
        <ellipse cx="8" cy="8" rx="2.3" ry="1.2" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    ),
  },
];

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

const DRAWING_PLANES: Array<{
  id: DefaultPlaneMode;
  label: string;
  ariaLabel: string;
  title: string;
}> = [
  {
    id: 'view',
    label: '3D',
    ariaLabel: 'Drawing plane: 3D View',
    title: 'Free 3D View: follows camera angle across X, Y, Z and snaps depth to existing strokes',
  },
  {
    id: 'xy',
    label: 'XY',
    ariaLabel: 'Drawing plane: XY vertical wall',
    title: 'Vertical XY wall plane (draw across X and Y axes)',
  },
  {
    id: 'yz',
    label: 'YZ',
    ariaLabel: 'Drawing plane: YZ side wall',
    title: 'Vertical YZ side plane (draw across Y and Z axes)',
  },
  {
    id: 'ground',
    label: 'XZ',
    ariaLabel: 'Drawing plane: XZ ground floor',
    title: 'Horizontal XZ ground floor (Y = 0)',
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
  const openPopover = useGuratStore((s) => s.openPopover);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const transformPadMode = useGuratStore((s) => s.transformPadMode);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const setCanvasesRailOpen = useGuratStore((s) => s.setCanvasesRailOpen);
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

  const activeGuide =
    snapshot.activeGuideId !== null
      ? snapshot.guides.find((g) => g.id === snapshot.activeGuideId) ?? null
      : null;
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

    return (
      <div
        aria-label={dockTab === 'liquify' ? 'Liquify controls' : 'Transform controls'}
        className={`pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-3 ${hideOnMobileDrawer}`}
      >
        <div className="studio-pill studio-drawer-panel pointer-events-auto flex max-w-[calc(100vw-24px)] flex-col items-center gap-1.5 rounded-[26px] px-2.5 py-2">
          {/* Top row: Transform | Liquify segmented toggle + selection badge */}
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

            <div className="flex items-center gap-2">
              {snapshot.activeTool === 'select' ? (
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
            </div>
          </div>

          {dockTab === 'liquify' ? (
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
                        title={disabled ? `${mode.label} is not available for this selection` : mode.label}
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
                  title={canDuplicate ? 'Duplicate' : 'Duplicate is unavailable for canvases and lights'}
                  className="studio-btn"
                >
                  <Copy className="h-4 w-4" strokeWidth={1.7} />
                </button>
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
        </div>
      </div>
    );
  }

  // Default Mode: 3D Guide pill bar + discreet touch Orbit toggle
  return (
    <div
      aria-label="3D Guide controls"
      className={`pointer-events-none fixed inset-x-0 bottom-4 z-20 flex flex-wrap items-center justify-center gap-2 px-3 xl:flex-nowrap ${hideOnMobileDrawer}`}
    >
      <div className="studio-pill pointer-events-auto relative flex max-w-[calc(100vw-88px)] flex-wrap items-center justify-center gap-0.5 rounded-3xl px-1.5 py-1 sm:max-w-[calc(100vw-24px)] xl:flex-nowrap xl:rounded-full">
        {snapshot.activeTool === 'select' ? (
          <>
            <div
              role="group"
              aria-label="Drag selection mode"
              className="flex items-center gap-0.5 rounded-full bg-[var(--studio-surface-subtle)] p-0.5"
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
                    className={`flex min-h-10 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium tracking-tight transition-colors ${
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
            <span className="studio-divider-y mx-0.5" aria-hidden="true" />
          </>
        ) : null}

        {/* Draw 3D Guide */}
        <button
          type="button"
          onClick={() => engine?.startDrawGuideMode(!snapshot.isDrawingGuide)}
          aria-label="Draw 3D Guide"
          aria-pressed={snapshot.isDrawingGuide}
          title="Draw 3D Guide (G)"
          className={`studio-btn gap-1.5 px-3 text-[12px] font-medium tracking-tight ${
            snapshot.isDrawingGuide ? 'studio-btn-active' : ''
          }`}
        >
          <Spline className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="hidden sm:inline">Draw 3D Guide</span>
        </button>

        {/* Primitives popover trigger */}
        <button
          type="button"
          onClick={() => togglePopover('primitives')}
          aria-label="Primitives"
          aria-expanded={openPopover === 'primitives'}
          title="Add Primitive 3D Guide"
          className={`studio-btn gap-1.5 px-2.5 text-[12px] font-medium tracking-tight ${
            openPopover === 'primitives' ? 'studio-btn-active' : ''
          }`}
        >
          <Box className="h-4 w-4 shrink-0" strokeWidth={1.7} />
          <span className="hidden md:inline">Primitives</span>
        </button>

        {openPopover === 'primitives' ? (
          <div
            role="menu"
            aria-label="Primitive 3D Guides"
            className="studio-popover absolute bottom-full left-1/2 mb-2.5 grid w-[min(228px,calc(100vw-24px))] -translate-x-1/2 grid-cols-3 gap-1.5 rounded-2xl p-2"
          >
            {PRIMITIVES.map((item) => (
              <button
                key={item.kind}
                type="button"
                role="menuitem"
                onClick={() => {
                  engine?.addPrimitiveGuide(item.kind);
                  setOpenPopover('none');
                }}
                className="studio-chip flex-col gap-1 py-2 text-[10.5px]"
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ) : null}

        {/* Loft (enabled when 2+ strokes selected) */}
        <button
          type="button"
          disabled={!canLoft}
          onClick={() => engine?.createLoftFromSelectedStrokes()}
          aria-label="Loft"
          title={
            canLoft
              ? 'Create Loft Guide from selected strokes'
              : `Select 2 or more strokes to create a Loft guide (${snapshot.selectedStrokeIds.length} selected)`
          }
          className="studio-btn gap-1 px-2.5 text-[12px] font-medium tracking-tight"
        >
          <span>Loft</span>
        </button>

        {/* Revolve (enabled when 1 stroke selected) */}
        <button
          type="button"
          disabled={!canRevolve}
          onClick={() => engine?.revolveSelectedStroke()}
          aria-label="Revolve"
          title={
            canRevolve
              ? 'Create Revolve Guide from selected stroke'
              : 'Select 1 stroke to create a Revolve guide'
          }
          className="studio-btn gap-1 px-2.5 text-[12px] font-medium tracking-tight"
        >
          <span>Revolve</span>
        </button>

        {renderGuideModifierSliders(activeGuide)}

        {/* All-axis drawing plane switcher: 3D | XY | YZ | XZ */}
        <div
          role="group"
          aria-label="Drawing plane"
          className="flex items-center gap-0.5 rounded-full bg-[var(--studio-surface-subtle)] p-0.5"
        >
          {DRAWING_PLANES.map((plane) => {
            const active = snapshot.defaultPlaneMode === plane.id;
            return (
              <button
                key={plane.id}
                type="button"
                aria-label={plane.ariaLabel}
                aria-pressed={active}
                title={plane.title}
                onClick={() => engine?.setDefaultPlaneMode(plane.id)}
                className={`flex min-h-10 min-w-[34px] items-center justify-center rounded-full px-2 text-[11px] font-semibold tracking-tight transition-colors ${
                  active
                    ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                    : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                }`}
              >
                {plane.label}
              </button>
            );
          })}
        </div>

        {/* Saved Guides popover trigger */}
        <button
          type="button"
          onClick={() => togglePopover('saved-guides')}
          aria-label="Saved Guides"
          aria-expanded={openPopover === 'saved-guides'}
          title="Saved 3D Guides"
          className={`studio-btn gap-1 px-2.5 text-[12px] font-medium tracking-tight ${
            openPopover === 'saved-guides' ? 'studio-btn-active' : ''
          }`}
        >
          <Bookmark className="h-4 w-4 shrink-0" strokeWidth={1.7} />
          {snapshot.guides.length > 0 ? (
            <span className="tabular-nums text-[11px] opacity-80">
              {snapshot.guides.length}
            </span>
          ) : null}
        </button>

        {openPopover === 'saved-guides' ? (
          <div
            aria-label="Saved Guides list"
            className="studio-popover studio-scrollbar absolute bottom-full left-1/2 mb-2.5 flex max-h-[280px] w-[min(300px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-1 overflow-y-auto rounded-2xl p-2"
          >
            <div className="flex items-center justify-between px-2 py-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                Saved Guides
              </span>
              {snapshot.activeGuideId !== null ? (
                <button
                  type="button"
                  onClick={() => engine?.setActiveGuide(null)}
                  className="min-h-10 px-2 text-[11px] font-medium text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]"
                >
                  Use plane
                </button>
              ) : null}
            </div>

            {snapshot.guides.length === 0 ? (
              <p className="px-2 py-4 text-center text-[11.5px] text-[var(--studio-fg-muted)]">
                No 3D guides yet. Draw one or insert a primitive.
              </p>
            ) : (
              snapshot.guides.map((guide) => {
                const isActive = snapshot.activeGuideId === guide.id;
                return (
                  <div
                    key={guide.id}
                    className={`flex items-center gap-1 rounded-xl border px-1.5 py-1 transition-colors ${
                      isActive
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                        : 'border-transparent hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => engine?.setActiveGuide(isActive ? null : guide.id)}
                      className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-1.5 text-left"
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isActive
                            ? 'bg-[var(--studio-accent)]'
                            : 'bg-[var(--studio-track)]'
                        }`}
                      />
                      <span className="truncate text-[12px] font-medium">
                        {guide.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => engine?.setGuideVisible(guide.id, !guide.visible)}
                      aria-label={`${guide.visible ? 'Hide' : 'Show'} ${guide.name}`}
                      className="studio-btn h-10 w-10"
                    >
                      {guide.visible ? (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 opacity-50" strokeWidth={1.7} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        engine?.selectGuideForTransform(guide.id);
                        setOpenPopover('none');
                      }}
                      aria-label={`Transform ${guide.name}`}
                      title="Transform guide"
                      className="studio-btn h-10 w-10"
                    >
                      <Move className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      onClick={() => engine?.duplicateGuide(guide.id)}
                      aria-label={`Duplicate ${guide.name}`}
                      className="studio-btn h-10 w-10"
                    >
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      onClick={() => engine?.deleteGuide(guide.id)}
                      aria-label={`Delete ${guide.name}`}
                      className="studio-btn studio-btn-danger h-10 w-10"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        ) : null}

        <span className="studio-divider-y mx-0.5" aria-hidden="true" />

        {/* Quick 2.5D Canvas Plane & Portal Frame actions */}
        <button
          type="button"
          onClick={() => {
            engine?.createCanvasPlane('view');
            setCanvasesRailOpen(true);
          }}
          aria-label="Canvas Plane"
          title="New view-aligned Canvas Plane"
          className="studio-btn gap-1.5 px-2.5 text-[12px] font-medium tracking-tight"
        >
          <SquareStack className="h-4 w-4 shrink-0" strokeWidth={1.7} />
          <span className="hidden lg:inline">Canvas</span>
        </button>

        <button
          type="button"
          onClick={() => {
            engine?.createPortalFrame();
            setCanvasesRailOpen(true);
          }}
          aria-label="Portal Frame"
          title="New Portal Frame"
          className="studio-btn gap-1.5 px-2.5 text-[12px] font-medium tracking-tight"
        >
          <Frame className="h-4 w-4 shrink-0" strokeWidth={1.7} />
          <span className="hidden xl:inline">Portal</span>
        </button>

        <span className="studio-divider-y mx-0.5" aria-hidden="true" />

        {/* Guide Lock */}
        <button
          type="button"
          onClick={() => engine?.setGuideLock(!snapshot.guideLock)}
          aria-label="Guide Lock"
          aria-pressed={snapshot.guideLock}
          title="Guide Lock - restrict drawing strictly onto active guide"
          className={`studio-btn ${snapshot.guideLock ? 'studio-btn-active' : ''}`}
        >
          {snapshot.guideLock ? (
            <Lock className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Unlock className="h-4 w-4" strokeWidth={1.7} />
          )}
        </button>

        {/* Isolate Guide */}
        <button
          type="button"
          onClick={() => engine?.setIsolateGuide(!snapshot.isolateGuide)}
          aria-label="Isolate Guide"
          aria-pressed={snapshot.isolateGuide}
          title="Isolate - limit Erase, Vacuum & Select to active guide"
          className={`studio-btn ${snapshot.isolateGuide ? 'studio-btn-active' : ''}`}
        >
          <Focus className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>

      {/* Discreet touch Orbit quick-toggle pill */}
      <div className="studio-pill pointer-events-auto rounded-full p-1">
        <button
          type="button"
          onClick={() => engine?.setTouchOrbitMode(!snapshot.touchOrbitMode)}
          aria-label="Touch Orbit Mode"
          aria-pressed={snapshot.touchOrbitMode}
          title="1-finger Orbit mode"
          className={`studio-btn gap-1.5 px-2.5 text-[12px] font-medium ${
            snapshot.touchOrbitMode ? 'studio-btn-active' : ''
          }`}
        >
          <Orbit className="h-4 w-4" strokeWidth={1.7} />
          <span className="hidden lg:inline">Orbit</span>
        </button>
      </div>
    </div>
  );
}
