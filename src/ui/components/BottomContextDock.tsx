import { useEffect, useRef, useState } from 'react';
import {
  Axis3d,
  Bookmark,
  Box,
  Circle,
  Copy,
  Cylinder,
  Eye,
  EyeOff,
  Focus,
  Frame,
  Layers,
  Lock,
  Maximize2,
  Move,
  Orbit,
  RotateCw,
  Spline,
  Square,
  SquareStack,
  Trash2,
  Triangle,
  Unlock,
  X,
} from 'lucide-react';
import type { PrimitiveKind } from '../../engine/core/types';
import type { TransformMode } from '../../engine/tools/ToolController';
import { useGuratStore } from '../store/useGuratStore';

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

const PUCK_MAX_OFFSET = 20;

export function BottomContextDock() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const setCanvasesRailOpen = useGuratStore((s) => s.setCanvasesRailOpen);

  const hasSelection =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0;

  const padRef = useRef<HTMLDivElement | null>(null);
  const puckRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const originCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);

  const depthDraggingRef = useRef(false);
  const lastDepthRef = useRef(0);
  const [depthValue, setDepthValue] = useState(0);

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

  const finishDepthSession = () => {
    lastDepthRef.current = 0;
    setDepthValue(0);
    if (depthDraggingRef.current) {
      depthDraggingRef.current = false;
      engineRef.current?.endJoystickTransform();
    }
  };

  useEffect(() => {
    return () => {
      finishJoystickSession(padRef.current, activePointerIdRef.current ?? undefined);
      finishDepthSession();
    };
  }, []);

  // Also ensure any open session ends if selection disappears mid-drag
  useEffect(() => {
    if (!hasSelection) {
      finishJoystickSession(padRef.current, activePointerIdRef.current ?? undefined);
      finishDepthSession();
    }
  }, [hasSelection]);

  const getScaleFactor = (mode: TransformMode): number => {
    if (mode === 'rotate') return 0.014;
    if (mode === 'scale') return 0.008;
    return 0.015;
  };

  if (hasSelection) {
    const strokeCount = snapshot.selectedStrokeIds.length;
    const fillCount = snapshot.selectedFillIds.length;
    const label =
      snapshot.selectedCanvasId !== null
        ? 'Canvas'
        : snapshot.selectedGuideId !== null
          ? 'Guide'
          : fillCount > 0 && strokeCount === 0
            ? `${fillCount} ${fillCount === 1 ? 'fill' : 'fills'}`
            : strokeCount > 0 && fillCount > 0
              ? `${strokeCount + fillCount} items`
              : `${strokeCount} ${strokeCount === 1 ? 'stroke' : 'strokes'}`;

    return (
      <div
        aria-label="Transform controls"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-3"
      >
        <div className="studio-pill pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 rounded-[28px] px-3 py-2">
          {/* Selection badge & Mode selector */}
          <div className="flex flex-col items-start gap-1">
            <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              {label}
            </span>
            <div role="group" aria-label="Transform mode" className="flex items-center gap-1">
              {TRANSFORM_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => engine?.setTransformMode(mode.id)}
                  aria-label={mode.label}
                  aria-pressed={snapshot.transformMode === mode.id}
                  className={`studio-chip gap-1.5 px-2.5 ${
                    snapshot.transformMode === mode.id ? 'studio-chip-active' : ''
                  }`}
                >
                  {mode.icon}
                  <span className="hidden sm:inline">{mode.label}</span>
                </button>
              ))}
            </div>
          </div>

          <span className="studio-divider-y hidden h-10 sm:block" aria-hidden="true" />

          {/* Feather 2D Joystick Puck */}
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
                  // ignore jsdom / unsupported environments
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
            {/* Crosshair hairlines */}
            <span
              className="pointer-events-none absolute inset-x-3 h-px bg-[var(--studio-divider)]"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute inset-y-3 w-px bg-[var(--studio-divider)]"
              aria-hidden="true"
            />
            {/* Movable puck */}
            <div
              ref={puckRef}
              className="pointer-events-none h-6 w-6 rounded-full bg-[var(--studio-active-bg)] shadow-md ring-2 ring-[var(--studio-surface-elevated)] transition-transform duration-75"
              style={{ transform: 'translate3d(0px, 0px, 0px)' }}
            />
          </div>

          {/* Z-Depth slider */}
          <div className="flex w-[92px] flex-col gap-1 sm:w-[104px]">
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

          <span className="studio-divider-y hidden h-10 sm:block" aria-hidden="true" />

          {/* Gizmo + Quick selection actions */}
          <div className="flex items-center gap-0.5">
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
              disabled={snapshot.selectedCanvasId !== null}
              onClick={() => engine?.duplicateSelected()}
              aria-label="Duplicate selection"
              title="Duplicate"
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
      </div>
    );
  }

  // Default Mode: 3D Guide pill bar + discreet touch Orbit toggle
  return (
    <div
      aria-label="3D Guide controls"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex flex-wrap items-center justify-center gap-2 px-3 sm:flex-nowrap"
    >
      <div className="studio-pill pointer-events-auto relative flex max-w-[calc(100vw-88px)] flex-wrap items-center justify-center gap-0.5 rounded-3xl px-1.5 py-1 sm:max-w-[calc(100vw-24px)] sm:flex-nowrap sm:rounded-full">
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

        {/* Primitives popover trigger (popover anchors to outer .studio-pill) */}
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

        {/* Ground / View plane switch */}
        <button
          type="button"
          onClick={() =>
            engine?.setDefaultPlaneMode(
              snapshot.defaultPlaneMode === 'ground' ? 'view' : 'ground',
            )
          }
          aria-label={`Default plane: ${
            snapshot.defaultPlaneMode === 'ground' ? 'Ground' : 'View'
          }`}
          title="Switch default drawing plane (Ground / View)"
          className="studio-btn gap-1.5 px-2.5 text-[12px] font-medium tracking-tight"
        >
          <Layers className="h-4 w-4 shrink-0" strokeWidth={1.65} />
          <span className="hidden sm:inline">
            {snapshot.defaultPlaneMode === 'ground' ? 'Ground' : 'View'}
          </span>
        </button>

        {/* Saved Guides popover trigger (popover anchors to outer .studio-pill) */}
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
          title="Guide Lock — restrict drawing strictly onto active guide"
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
          title="Isolate — limit Erase, Vacuum & Select to active guide"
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
