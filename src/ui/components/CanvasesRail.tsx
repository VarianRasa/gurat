import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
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
  id: 'view' | 'parallel-front' | 'parallel-back' | 'wall-x' | 'portal';
  label: string;
}> = [
  { id: 'view', label: 'View Plane' },
  { id: 'parallel-front', label: 'Parallel +Front' },
  { id: 'parallel-back', label: 'Parallel +Back' },
  { id: 'wall-x', label: 'Wall 90°' },
  { id: 'portal', label: 'Portal Frame' },
];

export function CanvasesRail() {
  const engine = useGuratStore((s) => s.engine);
  const canvases = useGuratStore((s) => s.snapshot.canvases);
  const activeCanvasId = useGuratStore((s) => s.snapshot.activeCanvasId);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const layersCanvasId = useGuratStore((s) => s.layersCanvasId);
  const openPopover = useGuratStore((s) => s.openPopover);
  const toggleCanvasesRail = useGuratStore((s) => s.toggleCanvasesRail);
  const setCanvasesRailOpen = useGuratStore((s) => s.setCanvasesRailOpen);
  const setLayersCanvasId = useGuratStore((s) => s.setLayersCanvasId);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);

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

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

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
    } else {
      engine?.createCanvasPlane(option);
    }
    setOpenPopover('none');
  };

  if (!canvasesRailOpen) {
    return (
      <aside
        aria-label="Canvases rail"
        className="pointer-events-none fixed left-[74px] top-[calc(var(--gurat-topbar-h,68px)+8px)] z-20 sm:left-[80px]"
      >
        <div className="studio-pill pointer-events-auto rounded-full p-1">
          <button
            type="button"
            onClick={toggleCanvasesRail}
            aria-label="Canvases"
            aria-expanded={false}
            title="Open Canvases rail"
            className="studio-btn gap-1.5 px-3 text-[12px] font-medium tracking-tight"
          >
            <SquareStack className="h-4 w-4 shrink-0" strokeWidth={1.7} />
            <span>Canvases</span>
            {canvases.length > 0 ? (
              <span className="tabular-nums text-[11px] opacity-70">{canvases.length}</span>
            ) : null}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Canvases rail"
      className="pointer-events-none fixed left-[74px] top-[calc(var(--gurat-topbar-h,68px)+8px)] z-30 flex max-h-[calc(100vh-var(--gurat-topbar-h,68px)-196px)] flex-col items-start gap-2 sm:left-[80px] sm:flex-row md:z-20"
    >
      {/* Expanded thumbnail rail */}
      <div
        className={`studio-popover studio-drawer-panel pointer-events-auto relative max-h-[calc(100vh-var(--gurat-topbar-h,68px)-196px)] min-h-0 w-[148px] shrink-0 flex-col gap-2 rounded-[22px] p-2 ${
          layersCanvas ? 'hidden sm:flex' : 'flex'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-1 pl-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
            Canvases
          </span>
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
        <div className="relative flex flex-col gap-1">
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
              className="studio-popover absolute bottom-full left-0 z-30 mb-2 flex min-w-[164px] flex-col gap-1 rounded-2xl p-1.5 sm:bottom-0 sm:left-full sm:mb-0 sm:ml-2"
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
          className="studio-popover studio-drawer-panel studio-scrollbar pointer-events-auto flex min-h-0 max-h-[calc(100vh-var(--gurat-topbar-h,68px)-196px)] w-[min(304px,calc(100vw-86px))] min-w-[224px] flex-1 flex-col gap-2.5 overflow-y-auto rounded-[22px] p-2.5 sm:w-[min(304px,calc(100vw-244px))] sm:flex-none"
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
                    <div className="flex items-center justify-end gap-0.5">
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
