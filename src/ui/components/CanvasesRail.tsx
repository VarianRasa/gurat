import { useEffect, useId, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crop,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Frame,
  GripHorizontal,
  Layers,
  Lock,
  MoreHorizontal,
  Move,
  Plus,
  RotateCcw,
  SquareStack,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { HingeEdgePreset } from '../../engine/canvases/CanvasPlaneManager';
import type { CanvasLayerData, CanvasPlaneData } from '../../engine/core/types';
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
  const optionsRef = useRef<HTMLDivElement | null>(null);

  // Draggable CanvasesRail floating offset (desktop/tablet relocation)
  const railRef = useRef<HTMLElement | null>(null);
  const [panelOffset, setPanelOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const panelDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    baseRect: { left: number; top: number; width: number; height: number };
  } | null>(null);

  // Per-layer three-dots overflow menu (fixed-positioned so it never clips in scroll area)
  const [openLayerMenu, setOpenLayerMenu] = useState<{
    canvasId: string;
    layerId: string;
    top: number;
    left: number;
    openUpward: boolean;
  } | null>(null);
  const layerMenuRef = useRef<HTMLDivElement | null>(null);
  const layerMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    setPanelOffset({ x: 0, y: 0 });
  }, [handedness]);

  useEffect(() => {
    if (!canvasesRailOpen || !layersCanvasId) {
      setOpenLayerMenu(null);
    }
  }, [canvasesRailOpen, layersCanvasId]);

  useLayoutEffect(() => {
    if (openPopover !== 'new-canvas') return;
    const position = () => {
      const rect = newCanvasMenuRef.current?.getBoundingClientRect();
      const menu = optionsRef.current;
      if (!rect || !menu) return;
      const left = rect.right + menu.offsetWidth + 16 < window.innerWidth
        ? rect.right + 8 : rect.left - menu.offsetWidth - 8;
      menu.style.left = Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(rect.bottom - menu.offsetHeight, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [openPopover, panelOffset]);

  useEffect(() => {
    if (openPopover !== 'new-canvas') return;
    const onPointerDown = (e: PointerEvent) => {
      const container = newCanvasMenuRef.current;
      if (container && !container.contains(e.target as Node) && !optionsRef.current?.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenPopover('none');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover, setOpenPopover]);

  // Dismiss layer overflow menu on Escape or outside pointerdown
  useEffect(() => {
    if (!openLayerMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenLayerMenu(null);
        layerMenuTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (layerMenuRef.current?.contains(target)) return;
      if (layerMenuTriggerRef.current?.contains(target)) return;
      setOpenLayerMenu(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [openLayerMenu]);

  const handlePanelDragStart = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const railEl = railRef.current;
    if (!railEl) return;
    const rect = railEl.getBoundingClientRect();
    panelDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panelOffset.x,
      originY: panelOffset.y,
      baseRect: {
        left: rect.left - panelOffset.x,
        top: rect.top - panelOffset.y,
        width: rect.width,
        height: rect.height,
      },
    };
    setIsDraggingPanel(true);
    setOpenLayerMenu(null);
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported pointer capture in test environments
      }
    }
  };

  const handlePanelDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawX = drag.originX + (e.clientX - drag.startX);
    const rawY = drag.originY + (e.clientY - drag.startY);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const margin = 8;
    const minX = margin - drag.baseRect.left;
    const maxX = Math.max(minX, vw - margin - drag.baseRect.width - drag.baseRect.left);
    const minY = margin - drag.baseRect.top;
    const maxY = Math.max(
      minY,
      vh - margin - Math.min(drag.baseRect.height, 140) - drag.baseRect.top,
    );
    setPanelOffset({
      x: Math.round(Math.max(minX, Math.min(maxX, rawX))),
      y: Math.round(Math.max(minY, Math.min(maxY, rawY))),
    });
  };

  const handlePanelDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    panelDragRef.current = null;
    setIsDraggingPanel(false);
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        if (!e.currentTarget.hasPointerCapture || e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const toggleLayerMenu = (
    canvasId: string,
    layerId: string,
    triggerEl: HTMLButtonElement,
  ) => {
    if (openLayerMenu?.canvasId === canvasId && openLayerMenu.layerId === layerId) {
      setOpenLayerMenu(null);
      return;
    }
    layerMenuTriggerRef.current = triggerEl;
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = 236;
    const estimatedMenuHeight = 420;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const openUpward = rect.bottom + estimatedMenuHeight > vh - 12 && rect.top > 200;
    const clampedLeft = Math.max(8, Math.min(vw - menuWidth - 8, rect.right - menuWidth));
    const top = openUpward
      ? Math.max(8, rect.top - 6)
      : Math.min(vh - 16, rect.bottom + 6);
    setOpenLayerMenu({ canvasId, layerId, top, left: clampedLeft, openUpward });
  };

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

  const hasMovedPanel = panelOffset.x !== 0 || panelOffset.y !== 0;

  const renderLayerCard = (
    canvas: CanvasPlaneData,
    layer: CanvasLayerData,
  ) => {
    const isActive = layer.id === canvas.activeLayerId;
    const isMenuOpen =
      openLayerMenu?.canvasId === canvas.id && openLayerMenu.layerId === layer.id;
    const currentOpacity =
      draftOpacity?.canvasId === canvas.id && draftOpacity.layerId === layer.id
        ? draftOpacity.value
        : layer.opacity;

    return (
      <div
        key={layer.id}
        className={`flex flex-col rounded-xl border px-1 py-0.5 transition-colors ${
          isActive
            ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
            : 'border-[var(--studio-border)] bg-transparent hover:bg-[var(--studio-hover)]'
        }`}
      >
        {/* Compact single primary row (~44px) */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => engine?.setActiveCanvasLayer(canvas.id, layer.id)}
            className={`flex min-h-10 min-w-0 flex-1 items-center gap-1 overflow-hidden px-2 text-left text-[12px] font-medium tracking-tight ${
              !layer.visible ? 'opacity-45' : ''
            }`}
          >
            <span className="truncate">{layer.name}</span>
            {layer.blendMode === 'multiply' ? (
              <span
                title="Multiply blend mode"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-accent)]"
              >
                Mul
              </span>
            ) : null}
            {layer.blendMode === 'screen' ? (
              <span
                title="Screen blend mode"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-accent)]"
              >
                Scr
              </span>
            ) : null}
            {layer.clipToBelow ? (
              <span
                title="Clipped to layer below"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-fg-muted)]"
              >
                Clip
              </span>
            ) : null}
            {layer.maskEnabled ? (
              <span
                title="Non-destructive mask enabled"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-fg-muted)]"
              >
                Mask
              </span>
            ) : null}
            {layer.alphaLock ? (
              <span
                title="Alpha Lock active"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-fg-muted)]"
              >
                Alpha
              </span>
            ) : null}
            {layer.isReference ? (
              <span
                title="Ghost reference layer"
                className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-fg-muted)]"
              >
                Ref
              </span>
            ) : null}
            {layer.abPairId ? (
              <span
                title="A/B layer pair"
                className="shrink-0 rounded bg-[var(--studio-active-bg)] px-1 py-0.5 text-[9px] font-semibold uppercase text-[var(--studio-active-fg)]"
              >
                {layer.abSlot ? `A/B ${layer.abSlot}` : 'A/B'}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => engine?.setCanvasLayerVisible(canvas.id, layer.id, !layer.visible)}
            aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
            title={layer.visible ? 'Hide layer' : 'Show layer'}
            className="studio-btn h-10 w-9 shrink-0"
          >
            {layer.visible ? (
              <Eye className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => engine?.setCanvasLayerLocked(canvas.id, layer.id, !layer.locked)}
            aria-label={`${layer.locked ? 'Unlock' : 'Lock'} ${layer.name}`}
            title={layer.locked ? 'Unlock layer' : 'Lock layer'}
            className={`studio-btn h-10 w-9 shrink-0 ${
              layer.locked ? 'text-[var(--studio-accent)]' : ''
            }`}
          >
            {layer.locked ? (
              <Lock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Unlock className="h-3.5 w-3.5 opacity-60" strokeWidth={1.7} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={(e) => toggleLayerMenu(canvas.id, layer.id, e.currentTarget)}
            aria-label={`Options for ${layer.name}`}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            title="Layer options"
            className={`studio-btn h-10 w-9 shrink-0 ${isMenuOpen ? 'studio-btn-active' : ''}`}
          >
            <MoreHorizontal className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        {/* Compact 1-line inline opacity slider + quick Ref toggle on the active layer */}
        {isActive ? (
          <div className="flex items-center gap-1.5 border-t border-[var(--studio-divider)] px-2 pb-1.5 pt-1">
            <span
              aria-hidden="true"
              className="shrink-0 text-[10.5px] font-medium text-[var(--studio-fg-muted)]"
            >
              Opacity
            </span>
            <input
              id={`${idPrefix}-${layer.id}-op`}
              type="range"
              aria-label={`Opacity for ${layer.name}`}
              min={0}
              max={1}
              step={0.05}
              value={currentOpacity}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (
                  pendingOpacityRef.current &&
                  (pendingOpacityRef.current.canvasId !== canvas.id ||
                    pendingOpacityRef.current.layerId !== layer.id)
                ) {
                  commitPendingOpacity();
                }
                pendingOpacityRef.current = {
                  canvasId: canvas.id,
                  layerId: layer.id,
                  value: next,
                };
                setDraftOpacity({
                  canvasId: canvas.id,
                  layerId: layer.id,
                  value: next,
                });
              }}
              onPointerUp={commitPendingOpacity}
              onPointerCancel={commitPendingOpacity}
              onKeyUp={commitPendingOpacity}
              onBlur={commitPendingOpacity}
              className="studio-slider flex-1"
            />
            <span className="w-8 shrink-0 text-right text-[10.5px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
              {Math.round(currentOpacity * 100)}%
            </span>
            <button
              type="button"
              onClick={() => engine?.toggleCanvasLayerReference(canvas.id, layer.id)}
              aria-label={`Ref ${layer.name}`}
              aria-pressed={layer.isReference}
              title="Ghost reference layer (non-destructive)"
              className={`studio-chip min-h-8 shrink-0 px-2 text-[10px] font-semibold ${
                layer.isReference ? 'studio-chip-active' : 'text-[var(--studio-fg-muted)]'
              }`}
            >
              Ref
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <aside
      ref={railRef}
      aria-label="Canvases rail"
      style={
        hasMovedPanel
          ? { transform: `translate3d(${panelOffset.x}px, ${panelOffset.y}px, 0)` }
          : undefined
      }
      className={`pointer-events-none fixed top-[calc(var(--gurat-topbar-h,68px)+8px)] z-30 flex max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)] flex-col gap-2 md:z-20 ${
        isDraggingPanel ? 'select-none' : ''
      } ${
        hasSelection ? 'studio-canvases-short-with-dock' : ''
      } ${
        isLeftHanded
          ? 'right-[74px] items-end sm:right-[78px] sm:flex-row-reverse'
          : 'left-[74px] items-start sm:left-[78px] sm:flex-row'
      }`}
    >
      {/* Expanded thumbnail rail */}
      <div
        className={`studio-popover studio-drawer-panel pointer-events-auto relative max-h-[calc(100vh-var(--gurat-topbar-h,68px)-32px)] min-h-0 w-[148px] shrink-0 flex-col gap-2 overflow-hidden rounded-[22px] p-2 ${
          hasSelection ? 'studio-canvases-short-with-dock' : ''
        } ${
          layersCanvas ? 'hidden sm:flex' : 'flex'
        }`}
      >
        {/* Tactile top drag handle bar to reposition Canvases rail on sm+ */}
        <div
          role="button"
          tabIndex={0}
          aria-label="Move Canvases drawer"
          title="Drag to move panel · Double-click to reset position"
          onPointerDown={handlePanelDragStart}
          onPointerMove={handlePanelDragMove}
          onPointerUp={handlePanelDragEnd}
          onPointerCancel={handlePanelDragEnd}
          onDoubleClick={() => setPanelOffset({ x: 0, y: 0 })}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 32 : 12;
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setPanelOffset((p) => ({ x: p.x - step, y: p.y }));
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setPanelOffset((p) => ({ x: p.x + step, y: p.y }));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setPanelOffset((p) => ({ x: p.x, y: p.y - step }));
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setPanelOffset((p) => ({ x: p.x, y: p.y + step }));
            } else if (e.key === '0' || e.key === 'Home') {
              e.preventDefault();
              setPanelOffset({ x: 0, y: 0 });
            }
          }}
          className={`-mx-2 -mt-2 hidden touch-none items-center justify-center gap-1 border-b border-[var(--studio-divider)]/60 py-1 text-[var(--studio-fg-muted)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] sm:flex ${
            isDraggingPanel ? 'cursor-grabbing bg-[var(--studio-hover)]' : 'cursor-grab'
          }`}
        >
          <GripHorizontal className="h-3.5 w-3.5 opacity-70" strokeWidth={1.75} aria-hidden="true" />
          {hasMovedPanel ? (
            <span className="text-[9px] font-medium tracking-wide opacity-75">Dock</span>
          ) : null}
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-1 pl-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
            Canvases
          </span>
          <div className="flex items-center gap-0.5">
            {hasMovedPanel ? (
              <button
                type="button"
                onClick={() => setPanelOffset({ x: 0, y: 0 })}
                aria-label="Reset Canvases position"
                title="Reset Canvases position"
                className="studio-btn hidden h-10 w-10 shrink-0 sm:inline-flex"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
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
                    setOpenLayerMenu(null);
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
          {(activeCanvasId || snapshot.planeFocusActive) && (
            <button
              type="button"
              onClick={() => engine?.togglePlaneFocus()}
              className="studio-chip min-h-10 w-full justify-start gap-1.5 px-2.5"
            >
              {snapshot.planeFocusActive ? 'Restore view' : 'Focus plane'}
            </button>
          )}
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

          {openPopover === 'new-canvas' ? createPortal(
            <div
              ref={optionsRef}
              role="menu"
              aria-label="New canvas options"
              className="studio-popover fixed z-[110] flex max-h-[calc(100dvh-16px)] min-w-[164px] flex-col gap-1 overflow-y-auto rounded-2xl p-1.5"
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
            </div>, document.body
          ) : null}
        </div>
      </div>

      {/* Nested floating Layers popover beside rail */}
      {layersCanvas ? (
        <section
          aria-label={`Layers for ${layersCanvas.name}`}
          onScroll={() => {
            if (openLayerMenu) setOpenLayerMenu(null);
          }}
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

          {/* Layers list header with + Folder and + Add */}
          <div className="flex items-center justify-between gap-1 px-0.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Layers ({layersCanvas.layers.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => engine?.createCanvasLayerGroup?.(layersCanvas.id)}
                aria-label="Add layer group"
                title="Add layer folder"
                className="studio-chip min-h-10 gap-1 px-2 text-[11px]"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>Folder</span>
              </button>
              <button
                type="button"
                onClick={() => engine?.addCanvasLayer(layersCanvas.id)}
                aria-label="Add canvas layer"
                className="studio-chip min-h-10 gap-1 px-2.5 text-[11px]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Layer Groups (Folders) + Unassigned Layer cards */}
          {(() => {
            const layerGroups = layersCanvas.layerGroups ?? [];
            const validGroupIds = new Set(layerGroups.map((g) => g.id));
            const indexedLayers = layersCanvas.layers.map((layer, index) => ({ layer, index }));
            const getResolvedGroupId = (layer: CanvasLayerData): string | null => {
              const raw = layer.groupId ?? layer.layerGroupId ?? null;
              return raw && validGroupIds.has(raw) ? raw : null;
            };
            const unassigned = indexedLayers.filter(
              ({ layer }) => getResolvedGroupId(layer) === null,
            );

            return (
              <div className="flex flex-col gap-1.5">
                {layerGroups.map((group) => {
                  const members = indexedLayers.filter(
                    ({ layer }) => getResolvedGroupId(layer) === group.id,
                  );
                  return (
                    <div
                      key={group.id}
                      className="flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]/50 p-1.5"
                    >
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            engine?.setCanvasLayerGroupCollapsed?.(
                              layersCanvas.id,
                              group.id,
                              !group.collapsed,
                            )
                          }
                          aria-label={`${group.collapsed ? 'Expand' : 'Collapse'} ${group.name}`}
                          aria-expanded={!group.collapsed}
                          className={`flex min-h-10 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-1.5 text-left text-[12px] font-semibold tracking-tight transition-colors hover:bg-[var(--studio-hover)] ${
                            !group.visible ? 'opacity-45' : ''
                          }`}
                        >
                          {group.collapsed ? (
                            <ChevronRight
                              className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronDown
                              className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          )}
                          {group.collapsed ? (
                            <Folder
                              className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          ) : (
                            <FolderOpen
                              className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{group.name}</span>
                          <span className="shrink-0 text-[10px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                            ({members.length})
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            engine?.setCanvasLayerGroupVisible?.(
                              layersCanvas.id,
                              group.id,
                              !group.visible,
                            )
                          }
                          aria-label={`${group.visible ? 'Hide' : 'Show'} ${group.name}`}
                          title={group.visible ? 'Hide folder' : 'Show folder'}
                          className="studio-btn h-10 w-9 shrink-0"
                        >
                          {group.visible ? (
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                          ) : (
                            <EyeOff
                              className="h-3.5 w-3.5 opacity-45"
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            engine?.deleteCanvasLayerGroup?.(layersCanvas.id, group.id)
                          }
                          aria-label={`Delete folder ${group.name}`}
                          title="Delete folder (keeps layers)"
                          className="studio-btn studio-btn-danger h-10 w-9 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                        </button>
                      </div>

                      {!group.collapsed ? (
                        <div className="flex flex-col gap-1 pl-2">
                          {members.length === 0 ? (
                            <p className="px-2 py-1.5 text-[10.5px] text-[var(--studio-fg-muted)]">
                              No layers in folder yet.
                            </p>
                          ) : (
                            members.map(({ layer }) =>
                              renderLayerCard(layersCanvas, layer),
                            )
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {unassigned.map(({ layer }) =>
                  renderLayerCard(layersCanvas, layer),
                )}
              </div>
            );
          })()}

          {/* Fixed-position three-dots floating popover menu for the selected layer */}
          {(() => {
            if (!openLayerMenu || openLayerMenu.canvasId !== layersCanvas.id) return null;
            const menuIndex = layersCanvas.layers.findIndex(
              (l) => l.id === openLayerMenu.layerId,
            );
            if (menuIndex < 0) return null;
            const menuLayer = layersCanvas.layers[menuIndex];
            const layerGroups = layersCanvas.layerGroups ?? [];
            const validGroupIds = new Set(layerGroups.map((g) => g.id));
            const rawGroupId = menuLayer.groupId ?? menuLayer.layerGroupId ?? null;
            const currentGroupId =
              rawGroupId && validGroupIds.has(rawGroupId) ? rawGroupId : '';
            const isMaskPaintActive =
              snapshot.maskPaintLayerKey === `${layersCanvas.id}:${menuLayer.id}`;
            const closeLayerMenu = () => setOpenLayerMenu(null);

            const layerMenuElement = (
              <div
                ref={layerMenuRef}
                role="menu"
                aria-label={`Actions for ${menuLayer.name}`}
                style={{
                  position: 'fixed',
                  left: openLayerMenu.left,
                  top: openLayerMenu.top,
                  transform: openLayerMenu.openUpward ? 'translateY(-100%)' : undefined,
                }}
                className="studio-popover z-50 flex w-[236px] flex-col gap-1 rounded-2xl p-2 shadow-lg"
              >
                {/* Blend mode */}
                <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                  <label
                    htmlFor={`${idPrefix}-${menuLayer.id}-blend`}
                    className="text-[11px] font-medium text-[var(--studio-fg-muted)]"
                  >
                    Blend Mode
                  </label>
                  <select
                    id={`${idPrefix}-${menuLayer.id}-blend`}
                    aria-label={`Blend mode for ${menuLayer.name}`}
                    value={menuLayer.blendMode ?? 'normal'}
                    onChange={(e) =>
                      engine?.setCanvasLayerBlendMode(
                        layersCanvas.id,
                        menuLayer.id,
                        e.target.value as 'normal' | 'multiply' | 'screen',
                      )
                    }
                    className="h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--studio-fg)]"
                  >
                    <option value="normal">Normal</option>
                    <option value="multiply">Multiply</option>
                    <option value="screen">Screen</option>
                  </select>
                </div>

                <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />

                {/* R2.1 compositing toggles */}
                <button
                  type="button"
                  aria-label={`Alpha Lock ${menuLayer.name}`}
                  aria-pressed={Boolean(menuLayer.alphaLock)}
                  title="Alpha Lock: paint only over existing pixels on this layer"
                  onClick={() =>
                    engine?.setCanvasLayerAlphaLock(
                      layersCanvas.id,
                      menuLayer.id,
                      !menuLayer.alphaLock,
                    )
                  }
                  className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)] ${
                    menuLayer.alphaLock ? 'bg-[var(--studio-surface-subtle)]' : ''
                  }`}
                >
                  <span>Alpha Lock</span>
                  {menuLayer.alphaLock ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>

                <button
                  type="button"
                  disabled={menuIndex === 0}
                  aria-label={`Clip ${menuLayer.name} to below`}
                  aria-pressed={Boolean(menuLayer.clipToBelow)}
                  title="Clipping Mask: clip this layer to the silhouette below"
                  onClick={() =>
                    engine?.setCanvasLayerClipToBelow(
                      layersCanvas.id,
                      menuLayer.id,
                      !menuLayer.clipToBelow,
                    )
                  }
                  className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)] disabled:cursor-not-allowed disabled:opacity-40 ${
                    menuLayer.clipToBelow ? 'bg-[var(--studio-surface-subtle)]' : ''
                  }`}
                >
                  <span>Clip to Below</span>
                  {menuLayer.clipToBelow ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>

                <button
                  type="button"
                  aria-label={`Mask ${menuLayer.name}`}
                  aria-pressed={Boolean(menuLayer.maskEnabled)}
                  title="Toggle non-destructive layer mask on/off"
                  onClick={() =>
                    engine?.setCanvasLayerMaskEnabled(
                      layersCanvas.id,
                      menuLayer.id,
                      !menuLayer.maskEnabled,
                    )
                  }
                  className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)] ${
                    menuLayer.maskEnabled ? 'bg-[var(--studio-surface-subtle)]' : ''
                  }`}
                >
                  <span>Mask</span>
                  {menuLayer.maskEnabled ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>

                {menuLayer.maskEnabled ? (
                  <button
                    type="button"
                    aria-label={`Paint Mask on ${menuLayer.name}`}
                    aria-pressed={isMaskPaintActive}
                    title="Draw non-destructive mask strokes on this layer"
                    onClick={() =>
                      engine?.setCanvasLayerMaskPaintMode(
                        layersCanvas.id,
                        menuLayer.id,
                        !isMaskPaintActive,
                      )
                    }
                    className={`studio-chip min-h-10 w-full justify-center px-2.5 text-[11.5px] ${
                      isMaskPaintActive ? 'studio-chip-active' : ''
                    }`}
                  >
                    {isMaskPaintActive ? 'Painting Mask' : 'Paint Mask'}
                  </button>
                ) : null}

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={menuLayer.isReference}
                  aria-label={`Ref ${menuLayer.name}`}
                  onClick={() => {
                    engine?.toggleCanvasLayerReference(layersCanvas.id, menuLayer.id);
                    closeLayerMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <span>Reference (Ghost)</span>
                  {menuLayer.isReference ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>

                {menuLayer.abPairId ? (
                  <button
                    type="button"
                    aria-label={`Swap A/B for ${menuLayer.name}`}
                    onClick={() => {
                      engine?.toggleABLayerPair(layersCanvas.id, menuLayer.abPairId!);
                      closeLayerMenu();
                    }}
                    className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                  >
                    <Copy
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                    <span>Swap A/B ({menuLayer.abSlot})</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={`Create A/B copy of ${menuLayer.name}`}
                    title="Duplicate layer with artwork as an A/B pair"
                    onClick={() => {
                      engine?.duplicateCanvasLayerWithArtwork(
                        layersCanvas.id,
                        menuLayer.id,
                        true,
                      );
                      closeLayerMenu();
                    }}
                    className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                  >
                    <Copy
                      className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                    <span>A/B Duplicate</span>
                  </button>
                )}

                {/* Assign to Folder (only when layerGroups exist) */}
                {layerGroups.length > 0 ? (
                  <>
                    <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />
                    <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                      <label
                        htmlFor={`${idPrefix}-${menuLayer.id}-folder`}
                        className="text-[11px] font-medium text-[var(--studio-fg-muted)]"
                      >
                        Folder
                      </label>
                      <select
                        id={`${idPrefix}-${menuLayer.id}-folder`}
                        aria-label={`Assign ${menuLayer.name} to folder`}
                        value={currentGroupId}
                        onChange={(e) => {
                          engine?.assignCanvasLayerToGroup?.(
                            layersCanvas.id,
                            menuLayer.id,
                            e.target.value || null,
                          );
                          closeLayerMenu();
                        }}
                        className="h-10 max-w-[144px] rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11.5px] font-medium text-[var(--studio-fg)]"
                      >
                        <option value="">No folder</option>
                        {layerGroups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : null}

                <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />

                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    disabled={menuIndex === 0}
                    onClick={() => {
                      engine?.reorderCanvasLayer(layersCanvas.id, menuLayer.id, menuIndex - 1);
                      closeLayerMenu();
                    }}
                    aria-label={`Move ${menuLayer.name} up`}
                    className="studio-chip min-h-10 justify-center gap-1 px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    <span>Up</span>
                  </button>
                  <button
                    type="button"
                    disabled={menuIndex === layersCanvas.layers.length - 1}
                    onClick={() => {
                      engine?.reorderCanvasLayer(layersCanvas.id, menuLayer.id, menuIndex + 1);
                      closeLayerMenu();
                    }}
                    aria-label={`Move ${menuLayer.name} down`}
                    className="studio-chip min-h-10 justify-center gap-1 px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    <span>Down</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={layersCanvas.layers.length <= 1}
                  onClick={() => {
                    engine?.deleteCanvasLayer(layersCanvas.id, menuLayer.id);
                    closeLayerMenu();
                  }}
                  aria-label={`Delete ${menuLayer.name}`}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium text-[var(--studio-danger)] transition-colors hover:bg-[var(--studio-danger-bg)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                  <span>Delete layer</span>
                </button>
              </div>
            );

            return typeof document !== 'undefined'
              ? createPortal(layerMenuElement, document.body)
              : layerMenuElement;
          })()}
        </section>
      ) : null}
    </aside>
  );
}
