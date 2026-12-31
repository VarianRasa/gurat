import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Crop,
  Eye,
  EyeOff,
  Frame,
  Layers,
  Lock,
  Move,
  Plus,
  SquareStack,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { HingeEdgePreset } from '../../engine/canvases/CanvasPlaneManager';
import type { CanvasPlaneData } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';

const HINGE_EDGE_OPTIONS: Array<{ id: HingeEdgePreset; label: string }> = [
  { id: 'none', label: 'Off' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'top', label: 'Top' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
];

function detectHingeEdge(canvas: CanvasPlaneData): HingeEdgePreset {
  const hinge = canvas.hinge;
  if (!hinge || !hinge.enabled) return 'none';
  const [px, py] = hinge.pivot;
  if (Math.abs(py) >= Math.abs(px)) {
    if (py < -0.001) return 'bottom';
    if (py > 0.001) return 'top';
  }
  if (px < -0.001) return 'left';
  if (px > 0.001) return 'right';
  return 'none';
}

const NEW_CANVAS_OPTIONS: Array<{
  id: 'depth-stack' | 'view' | 'parallel-front' | 'parallel-back' | 'wall-x' | 'wall-z' | 'portal';
  label: string;
}> = [
  { id: 'depth-stack', label: '3-Depth Stack' },
  { id: 'view', label: 'View Plane' },
  { id: 'parallel-front', label: 'Parallel +Front' },
  { id: 'parallel-back', label: 'Parallel +Back' },
  { id: 'wall-x', label: 'Wall 90°' },
  { id: 'wall-z', label: 'Wall Z 90°' },
  { id: 'portal', label: 'Portal Frame' },
];

function computeCanvasNormalDepth(canvas: CanvasPlaneData): number {
  const [rx, ry] = canvas.rotation;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  // Facing normal for XYZ Euler rotation of (0, 0, 1)
  const nx = sy * cx;
  const ny = -sx;
  const nz = cy * cx;
  return canvas.position[0] * nx + canvas.position[1] * ny + canvas.position[2] * nz;
}

export function CanvasesRail() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const canvases = snapshot.canvases;
  const activeCanvasId = snapshot.activeCanvasId;
  const hasSelection =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null ||
    snapshot.activeTool === 'liquify';
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const layersCanvasId = useGuratStore((s) => s.layersCanvasId);
  const openPopover = useGuratStore((s) => s.openPopover);
  const handedness = useGuratStore((s) => s.handedness);
  const setCanvasesRailOpen = useGuratStore((s) => s.setCanvasesRailOpen);
  const setLayersCanvasId = useGuratStore((s) => s.setLayersCanvasId);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const isLeftHanded = handedness === 'left';

  const idPrefix = useId();
  const [draftOpacity, setDraftOpacity] = useState<{
    canvasId: string;
    layerId: string;
    value: number;
  } | null>(null);
  const pendingOpacityRef = useRef<{
    canvasId: string;
    layerId: string;
    value: number;
  } | null>(null);
  const [draftHingeDeg, setDraftHingeDeg] = useState<{
    canvasId: string;
    value: number;
  } | null>(null);
  const pendingHingeRef = useRef<{
    canvasId: string;
    value: number;
  } | null>(null);
  const engineRef = useRef(engine);
  const newCanvasMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    if (openPopover !== 'new-canvas') return;
    const onPointerDown = (e: PointerEvent) => {
      const container = newCanvasMenuRef.current;
      if (container && !container.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openPopover, setOpenPopover]);

  const commitPendingOpacity = () => {
    const pending = pendingOpacityRef.current;
    if (!pending) return;
    pendingOpacityRef.current = null;
    setDraftOpacity(null);
    engineRef.current?.setCanvasLayerOpacity(
      pending.canvasId,
      pending.layerId,
      pending.value,
    );
  };

  const commitPendingHinge = () => {
    const pending = pendingHingeRef.current;
    if (!pending) return;
    pendingHingeRef.current = null;
    setDraftHingeDeg(null);
    engineRef.current?.setCanvasHingeAngle(
      pending.canvasId,
      (pending.value * Math.PI) / 180,
    );
  };

  useEffect(() => {
    return () => {
      const pending = pendingOpacityRef.current;
      if (pending) {
        pendingOpacityRef.current = null;
        engineRef.current?.setCanvasLayerOpacity(
          pending.canvasId,
          pending.layerId,
          pending.value,
        );
      }
      const pendingHinge = pendingHingeRef.current;
      if (pendingHinge) {
        pendingHingeRef.current = null;
        engineRef.current?.setCanvasHingeAngle(
          pendingHinge.canvasId,
          (pendingHinge.value * Math.PI) / 180,
        );
      }
    };
  }, []);

  const layersCanvas =
    layersCanvasId !== null ? canvases.find((c) => c.id === layersCanvasId) ?? null : null;

  const handleCreateOption = (
    option: (typeof NEW_CANVAS_OPTIONS)[number]['id'],
  ) => {
    if (option === 'portal') {
      engine?.createPortalFrame();
    } else if (option === 'depth-stack') {
      engine?.createDepthStack?.();
    } else {
      engine?.createCanvasPlane(option);
    }
    setOpenPopover('none');
  };

  if (!canvasesRailOpen) {
    return null;
  }

  return (
    <aside
      aria-label="Canvases rail"
      className={`pointer-events-none fixed top-[calc(var(--gurat-topbar-h,68px)+8px)] z-30 flex max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)] flex-col gap-2 md:z-20 ${
        hasSelection ? 'studio-canvases-short-with-dock' : ''
      } ${
        isLeftHanded
          ? 'right-[74px] items-end sm:right-[78px] sm:flex-row-reverse'
          : 'left-[74px] items-start sm:left-[78px] sm:flex-row'
      }`}
    >
      {/* Expanded thumbnail rail */}
      <div
        className={`studio-popover studio-drawer-panel pointer-events-auto relative max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)] min-h-0 w-[148px] shrink-0 flex-col gap-2 rounded-[22px] p-2 ${
          hasSelection ? 'studio-canvases-short-with-dock' : ''
        } ${
          layersCanvas ? 'hidden sm:flex' : 'flex'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-1 pl-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
            Canvases
          </span>
          <div className="flex items-center gap-0.5">
            {activeCanvasId !== null ? (
              <button
                type="button"
                onClick={() => {
                  engine?.setActiveCanvas(null);
                  setLayersCanvasId(null);
                }}
                aria-label="Return to Free 3D"
                title="Deactivate canvas plane and draw in free 3D"
                className="studio-chip min-h-8 px-1.5 text-[10px]"
              >
                Free 3D
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setCanvasesRailOpen(false)}
              aria-label="Collapse Canvases"
              aria-expanded={true}
              title="Collapse Canvases rail"
              className="studio-btn h-10 w-10 shrink-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Canvas cards */}
        <div className="studio-scrollbar flex flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {canvases.length === 0 ? (
            <p className="px-1.5 py-3 text-center text-[11px] leading-snug text-[var(--studio-fg-muted)]">
              No canvases yet. Add a plane or portal frame.
            </p>
          ) : (
            canvases.map((canvas) => {
              const isActive = canvas.id === activeCanvasId;
              const isLayersOpen = canvas.id === layersCanvasId;
              return (
                <button
                  key={canvas.id}
                  type="button"
                  onClick={() => {
                    if (openPopover === 'new-canvas') setOpenPopover('none');
                    engine?.setActiveCanvas(canvas.id);
                    setLayersCanvasId(isLayersOpen ? null : canvas.id);
                  }}
                  aria-pressed={isActive}
                  aria-expanded={isLayersOpen}
                  className={`flex min-h-[68px] w-full flex-col gap-1.5 rounded-2xl border p-2 text-left transition-colors ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-transparent hover:bg-[var(--studio-hover)]'
                  } ${!canvas.visible ? 'opacity-50' : ''}`}
                >
                  <div className="relative flex h-9 w-full items-center justify-center rounded-lg border border-dashed border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]">
                    {canvas.isPortalFrame ? (
                      <Frame className="h-4 w-4 text-[var(--studio-accent)]" strokeWidth={1.75} />
                    ) : (
                      <SquareStack
                        className="h-4 w-4 text-[var(--studio-fg-muted)]"
                        strokeWidth={1.6}
                      />
                    )}
                    <span className="absolute bottom-0.5 left-1 text-[9.5px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                      Z {computeCanvasNormalDepth(canvas) >= 0 ? '+' : ''}
                      {computeCanvasNormalDepth(canvas).toFixed(1)}
                    </span>
                    <span className="absolute bottom-0.5 right-1 text-[9.5px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                      {canvas.layers.length}L
                    </span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="truncate text-[11.5px] font-medium tracking-tight">
                      {canvas.name}
                    </span>
                    {canvas.locked ? (
                      <Lock
                        className="h-3 w-3 shrink-0 text-[var(--studio-accent)]"
                        strokeWidth={1.8}
                      />
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="studio-divider-x" aria-hidden="true" />

        {/* Add canvas menu + 1-tap Portal Frame */}
        <div ref={newCanvasMenuRef} className="relative flex flex-col gap-1">
          <button
            type="button"
            onClick={() => togglePopover('new-canvas')}
            aria-label="New canvas"
            aria-expanded={openPopover === 'new-canvas'}
            className={`studio-chip w-full justify-start gap-1.5 px-2.5 ${
              openPopover === 'new-canvas' ? 'studio-chip-active' : ''
            }`}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span className="truncate">New Canvas</span>
          </button>

          <button
            type="button"
            onClick={() => {
              engine?.createPortalFrame();
              setOpenPopover('none');
            }}
            aria-label="+ Portal Frame"
            className="studio-chip w-full justify-start gap-1.5 px-2.5"
          >
            <Frame className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">Portal Frame</span>
          </button>

          {openPopover === 'new-canvas' ? (
            <div
              role="menu"
              aria-label="New canvas options"
              className={`studio-popover absolute bottom-full z-30 mb-2 flex min-w-[164px] flex-col gap-1 rounded-2xl p-1.5 sm:bottom-0 sm:mb-0 ${
                isLeftHanded
                  ? 'right-0 sm:right-full sm:mr-2'
                  : 'left-0 sm:left-full sm:ml-2'
              }`}
            >
              {NEW_CANVAS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitem"
                  onClick={() => handleCreateOption(opt.id)}
                  className="studio-chip w-full justify-start whitespace-nowrap px-3"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Nested floating Layers popover beside rail */}
      {layersCanvas ? (
        <section
          aria-label={`Layers for ${layersCanvas.name}`}
          className="studio-popover studio-drawer-panel studio-scrollbar pointer-events-auto flex min-h-0 max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)] w-[min(304px,calc(100vw-86px))] min-w-[224px] flex-1 flex-col gap-2.5 overflow-y-auto rounded-[22px] p-2.5 sm:w-[min(304px,calc(100vw-244px))] sm:flex-none"
        >
          {/* Canvas header */}
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setLayersCanvasId(null)}
                aria-label="Back to Canvases"
                className="studio-btn h-10 shrink-0 gap-1 px-2 text-[11px] font-medium sm:hidden"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                <span>Canvases</span>
              </button>
              <Layers
                className="hidden h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)] sm:block"
                strokeWidth={1.75}
              />
              <span className="truncate pl-0.5 text-[12.5px] font-semibold tracking-tight">
                {layersCanvas.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLayersCanvasId(null)}
              aria-label="Close canvas layers"
              className="studio-btn h-10 w-10 shrink-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Canvas-level actions */}
          <div className="flex flex-nowrap items-center justify-between gap-1">
            <button
              type="button"
              onClick={() =>
                engine?.setCanvasClipToBounds(layersCanvas.id, !layersCanvas.clipToBounds)
              }
              aria-label="Clip to Bounds"
              aria-pressed={layersCanvas.clipToBounds}
              className={`studio-chip shrink-0 gap-1 px-2 text-[11px] ${
                layersCanvas.clipToBounds ? 'studio-chip-active' : ''
              }`}
            >
              <Crop className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Clip</span>
            </button>
            <button
              type="button"
              onClick={() => engine?.selectCanvasForTransform(layersCanvas.id)}
              aria-label="Transform Canvas"
              className="studio-chip shrink-0 gap-1 px-2 text-[11px]"
            >
              <Move className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Transform</span>
            </button>
            <button
              type="button"
              onClick={() => engine?.setCanvasVisible(layersCanvas.id, !layersCanvas.visible)}
              aria-label={`${layersCanvas.visible ? 'Hide' : 'Show'} ${layersCanvas.name}`}
              className="studio-btn h-10 w-10 shrink-0"
            >
              {layersCanvas.visible ? (
                <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
              ) : (
                <EyeOff className="h-3.5 w-3.5 opacity-50" strokeWidth={1.7} />
              )}
            </button>
            <button
              type="button"
              onClick={() => engine?.setCanvasLocked(layersCanvas.id, !layersCanvas.locked)}
              aria-label={`${layersCanvas.locked ? 'Unlock' : 'Lock'} ${layersCanvas.name}`}
              className={`studio-btn h-10 w-10 shrink-0 ${
                layersCanvas.locked ? 'text-[var(--studio-accent)]' : ''
              }`}
            >
              {layersCanvas.locked ? (
                <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
              ) : (
                <Unlock className="h-3.5 w-3.5 opacity-60" strokeWidth={1.7} />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                engine?.deleteCanvas(layersCanvas.id);
                setLayersCanvasId(null);
              }}
              aria-label="Delete Canvas"
              title="Delete Canvas"
              className="studio-btn studio-btn-danger h-10 w-10 shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Spatial Depth Shift (Closer / Farther along plane normal) */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                Plane Depth
              </span>
              <span
                aria-label="Canvas plane depth"
                className="text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]"
              >
                Z {computeCanvasNormalDepth(layersCanvas) >= 0 ? '+' : ''}
                {computeCanvasNormalDepth(layersCanvas).toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => engine?.shiftCanvasDepth?.(layersCanvas.id, -0.6)}
                aria-label="Push canvas farther"
                title="Push canvas plane farther back along its facing normal"
                className="studio-chip px-2 text-[11px]"
              >
                Farther (-)
              </button>
              <button
                type="button"
                onClick={() => engine?.shiftCanvasDepth?.(layersCanvas.id, 0.6)}
                aria-label="Pull canvas closer"
                title="Pull canvas plane closer forward along its facing normal"
                className="studio-chip px-2 text-[11px]"
              >
                Closer (+)
              </button>
            </div>
            {snapshot.selectedStrokeIds.length > 0 ? (
              <button
                type="button"
                onClick={() => engine?.moveSelectedStrokesToActiveCanvas?.()}
                aria-label="Move selected strokes to this canvas"
                className="studio-chip studio-chip-active w-full justify-center px-2 text-[11px]"
              >
                Move {snapshot.selectedStrokeIds.length} Selected Here
              </button>
            ) : null}
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Hinge Pivot block */}
          {(() => {
            const activeEdge = detectHingeEdge(layersCanvas);
            const hingeEnabled = Boolean(layersCanvas.hinge?.enabled);
            const currentDeg =
              draftHingeDeg?.canvasId === layersCanvas.id
                ? draftHingeDeg.value
                : Math.round(((layersCanvas.hinge?.angle ?? 0) * 180) / Math.PI);
            return (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Hinge Pivot
                </span>
                <div
                  role="group"
                  aria-label="Hinge edge preset"
                  className="grid grid-cols-3 gap-1"
                >
                  {HINGE_EDGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        pendingHingeRef.current = null;
                        setDraftHingeDeg(null);
                        engine?.setCanvasHingePreset(layersCanvas.id, opt.id);
                      }}
                      aria-pressed={activeEdge === opt.id}
                      className={`studio-chip px-2 text-[11px] ${
                        activeEdge === opt.id ? 'studio-chip-active' : ''
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {hingeEnabled ? (
                  <div className="flex flex-col gap-0.5 px-0.5">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <label htmlFor={`${idPrefix}-${layersCanvas.id}-hinge`} className="font-medium">
                        Hinge Angle
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {currentDeg}°
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-${layersCanvas.id}-hinge`}
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={currentDeg}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (
                          pendingHingeRef.current &&
                          pendingHingeRef.current.canvasId !== layersCanvas.id
                        ) {
                          commitPendingHinge();
                        }
                        pendingHingeRef.current = {
                          canvasId: layersCanvas.id,
                          value: next,
                        };
                        setDraftHingeDeg({
                          canvasId: layersCanvas.id,
                          value: next,
                        });
                      }}
                      onPointerUp={commitPendingHinge}
                      onPointerCancel={commitPendingHinge}
                      onKeyUp={commitPendingHinge}
                      onBlur={commitPendingHinge}
                      className="studio-slider w-full"
                    />
                  </div>
                ) : null}
              </div>
            );
          })()}

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Layers list header */}
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Layers ({layersCanvas.layers.length})
            </span>
            <button
              type="button"
              onClick={() => engine?.addCanvasLayer(layersCanvas.id)}
              aria-label="Add canvas layer"
              className="studio-chip gap-1 px-2.5 text-[11px]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Add</span>
            </button>
          </div>

          {/* Layer cards */}
          <div className="flex flex-col gap-1.5">
            {layersCanvas.layers.map((layer, index) => {
              const isActive = layer.id === layersCanvas.activeLayerId;
              return (
                <div
                  key={layer.id}
                  className={`flex flex-col gap-1 rounded-2xl border p-1.5 transition-colors ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-transparent'
                  }`}
                >
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => engine?.setActiveCanvasLayer(layersCanvas.id, layer.id)}
                      className={`flex min-h-10 min-w-0 flex-1 items-center truncate px-2 text-left text-[12px] font-medium ${
                        !layer.visible ? 'opacity-45' : ''
                      }`}
                    >
                      <span className="truncate">{layer.name}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        engine?.toggleCanvasLayerReference(layersCanvas.id, layer.id)
                      }
                      aria-label={`Ref ${layer.name}`}
                      aria-pressed={layer.isReference}
                      title="Ghost reference layer (non-destructive)"
                      className={`studio-btn h-10 min-w-10 px-2 text-[10.5px] font-semibold ${
                        layer.isReference ? 'studio-btn-active' : 'text-[var(--studio-fg-muted)]'
                      }`}
                    >
                      Ref
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        engine?.setCanvasLayerVisible(layersCanvas.id, layer.id, !layer.visible)
                      }
                      aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
                      className="studio-btn h-10 w-10"
                    >
                      {layer.visible ? (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        engine?.setCanvasLayerLocked(layersCanvas.id, layer.id, !layer.locked)
                      }
                      aria-label={`${layer.locked ? 'Unlock' : 'Lock'} ${layer.name}`}
                      className={`studio-btn h-10 w-10 ${
                        layer.locked ? 'text-[var(--studio-accent)]' : ''
                      }`}
                    >
                      {layer.locked ? (
                        <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 opacity-60" strokeWidth={1.7} />
                      )}
                    </button>
                  </div>

                  {/* Opacity + reorder/delete */}
                  <div className="flex flex-col gap-0.5 border-t border-[var(--studio-divider)] px-1 pt-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <label htmlFor={`${idPrefix}-${layer.id}-op`} className="font-medium">
                        Opacity for {layer.name}
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round(
                          (draftOpacity?.canvasId === layersCanvas.id &&
                          draftOpacity.layerId === layer.id
                            ? draftOpacity.value
                            : layer.opacity) * 100,
                        )}
                        %
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-${layer.id}-op`}
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={
                        draftOpacity?.canvasId === layersCanvas.id &&
                        draftOpacity.layerId === layer.id
                          ? draftOpacity.value
                          : layer.opacity
                      }
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (
                          pendingOpacityRef.current &&
                          (pendingOpacityRef.current.canvasId !== layersCanvas.id ||
                            pendingOpacityRef.current.layerId !== layer.id)
                        ) {
                          commitPendingOpacity();
                        }
                        pendingOpacityRef.current = {
                          canvasId: layersCanvas.id,
                          layerId: layer.id,
                          value: next,
                        };
                        setDraftOpacity({
                          canvasId: layersCanvas.id,
                          layerId: layer.id,
                          value: next,
                        });
                      }}
                      onPointerUp={commitPendingOpacity}
                      onPointerCancel={commitPendingOpacity}
                      onKeyUp={commitPendingOpacity}
                      onBlur={commitPendingOpacity}
                      className="studio-slider w-full"
                    />
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <label
                        htmlFor={`${idPrefix}-${layer.id}-blend`}
                        className="text-[10px] font-medium text-[var(--studio-fg-muted)]"
                      >
                        Blend
                      </label>
                      <select
                        id={`${idPrefix}-${layer.id}-blend`}
                        aria-label={`Blend mode for ${layer.name}`}
                        value={layer.blendMode ?? 'normal'}
                        onChange={(e) =>
                          engine?.setCanvasLayerBlendMode(
                            layersCanvas.id,
                            layer.id,
                            e.target.value as 'normal' | 'multiply' | 'screen',
                          )
                        }
                        className="h-8 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[10.5px] font-medium"
                      >
                        <option value="normal">Normal</option>
                        <option value="multiply">Multiply</option>
                        <option value="screen">Screen</option>
                      </select>
                    </div>

                    {/* R2.1 Alpha Lock, Clip to Below, Non-Destructive Mask, A/B */}
                    <div className="flex flex-wrap items-center gap-1 pt-1">
                      <button
                        type="button"
                        aria-label={`Alpha Lock ${layer.name}`}
                        aria-pressed={Boolean(layer.alphaLock)}
                        title="Alpha Lock: paint only over existing pixels on this layer"
                        onClick={() =>
                          engine?.setCanvasLayerAlphaLock(
                            layersCanvas.id,
                            layer.id,
                            !layer.alphaLock,
                          )
                        }
                        className={`studio-chip min-h-8 px-2 text-[10px] ${
                          layer.alphaLock ? 'studio-chip-active' : ''
                        }`}
                      >
                        Alpha Lock
                      </button>
                      <button
                        type="button"
                        disabled={index === 0}
                        aria-label={`Clip ${layer.name} to below`}
                        aria-pressed={Boolean(layer.clipToBelow)}
                        title="Clipping Mask: clip this layer to the silhouette below"
                        onClick={() =>
                          engine?.setCanvasLayerClipToBelow(
                            layersCanvas.id,
                            layer.id,
                            !layer.clipToBelow,
                          )
                        }
                        className={`studio-chip min-h-8 px-2 text-[10px] ${
                          layer.clipToBelow ? 'studio-chip-active' : ''
                        }`}
                      >
                        Clip
                      </button>
                      <button
                        type="button"
                        aria-label={`Mask ${layer.name}`}
                        aria-pressed={Boolean(layer.maskEnabled)}
                        title="Toggle non-destructive layer mask on/off"
                        onClick={() =>
                          engine?.setCanvasLayerMaskEnabled(
                            layersCanvas.id,
                            layer.id,
                            !layer.maskEnabled,
                          )
                        }
                        className={`studio-chip min-h-8 px-2 text-[10px] ${
                          layer.maskEnabled ? 'studio-chip-active' : ''
                        }`}
                      >
                        Mask
                      </button>
                      {layer.maskEnabled ? (
                        <button
                          type="button"
                          aria-label={`Paint Mask on ${layer.name}`}
                          aria-pressed={
                            snapshot.maskPaintLayerKey === `${layersCanvas.id}:${layer.id}`
                          }
                          title="Draw non-destructive mask strokes on this layer"
                          onClick={() =>
                            engine?.setCanvasLayerMaskPaintMode(
                              layersCanvas.id,
                              layer.id,
                              snapshot.maskPaintLayerKey !== `${layersCanvas.id}:${layer.id}`,
                            )
                          }
                          className={`studio-chip min-h-8 px-2 text-[10px] ${
                            snapshot.maskPaintLayerKey === `${layersCanvas.id}:${layer.id}`
                              ? 'studio-chip-active'
                              : ''
                          }`}
                        >
                          {snapshot.maskPaintLayerKey === `${layersCanvas.id}:${layer.id}`
                            ? 'Painting Mask'
                            : 'Paint Mask'}
                        </button>
                      ) : null}
                      {layer.abPairId ? (
                        <button
                          type="button"
                          aria-label={`Swap A/B for ${layer.name}`}
                          onClick={() =>
                            engine?.toggleABLayerPair(layersCanvas.id, layer.abPairId!)
                          }
                          className="studio-chip min-h-8 px-2 text-[10px]"
                        >
                          Swap A/B ({layer.abSlot})
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Create A/B copy of ${layer.name}`}
                          title="Duplicate layer with artwork as an A/B pair"
                          onClick={() =>
                            engine?.duplicateCanvasLayerWithArtwork(
                              layersCanvas.id,
                              layer.id,
                              true,
                            )
                          }
                          className="studio-chip min-h-8 gap-1 px-2 text-[10px]"
                        >
                          <Copy className="h-3 w-3" strokeWidth={1.7} />
                          <span>A/B</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-0.5 pt-0.5">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() =>
                          engine?.reorderCanvasLayer(layersCanvas.id, layer.id, index - 1)
                        }
                        aria-label={`Move ${layer.name} up`}
                        className="studio-btn h-10 w-10"
                      >
                        <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        disabled={index === layersCanvas.layers.length - 1}
                        onClick={() =>
                          engine?.reorderCanvasLayer(layersCanvas.id, layer.id, index + 1)
                        }
                        aria-label={`Move ${layer.name} down`}
                        className="studio-btn h-10 w-10"
                      >
                        <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        disabled={layersCanvas.layers.length <= 1}
                        onClick={() => engine?.deleteCanvasLayer(layersCanvas.id, layer.id)}
                        aria-label={`Delete ${layer.name}`}
                        className="studio-btn studio-btn-danger h-10 w-10"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </aside>
  );
}
