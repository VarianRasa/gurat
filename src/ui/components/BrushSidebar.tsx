import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus,
  Box,
  Circle,
  Copy,
  Crosshair,
  Cylinder,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Focus,
  Lasso,
  Lock,
  Magnet,
  MoreHorizontal,
  Move,
  RotateCcw,
  Sparkles,
  Spline,
  Square,
  SquareDashed,
  SquareStack,
  Trash2,
  Triangle,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { getBrushDimensionSupport } from '../../engine/brushes/BrushDimension';
import { getBrushPreset } from '../../engine/brushes/BrushPresets';
import type {
  DefaultPlaneMode,
  DepthAnchorMode,
  GuideData,
  PrimitiveKind,
} from '../../engine/core/types';
import {
  createGuideTemplateFromGuide,
  downloadGuideObjFile,
  downloadGuideTemplateFile,
  getGuideTemplateBadge,
  type GuideTemplate,
} from '../../storage/GuideTemplateSerializer';
import { useGuratStore } from '../store/useGuratStore';
import { BrushPackIcon } from './BrushPackIcons';

const MIN_SIZE = 0.008;
const MAX_SIZE = 0.45;
const LOG_RATIO = Math.log(MAX_SIZE / MIN_SIZE);

function sizeToRatio(size: number): number {
  const clamped = Math.max(MIN_SIZE, Math.min(MAX_SIZE, size));
  return Math.log(clamped / MIN_SIZE) / LOG_RATIO;
}

function ratioToSize(ratio: number): number {
  const clamped = Math.max(0, Math.min(1, ratio));
  return MIN_SIZE * Math.exp(clamped * LOG_RATIO);
}

const MIRROR_AXES: Array<{
  id: 'x' | 'y' | 'z';
  label: string;
  detail: string;
  dotColor: string;
}> = [
  { id: 'x', label: 'X Axis', detail: 'Left / Right', dotColor: '#3b82f6' },
  { id: 'y', label: 'Y Axis', detail: 'Top / Bottom', dotColor: '#10b981' },
  { id: 'z', label: 'Z Axis', detail: 'Front / Back', dotColor: '#f59e0b' },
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

function isBendableGuide(guide: GuideData | null | undefined): guide is GuideData {
  if (!guide) return false;
  return (
    guide.type === 'extruded' ||
    guide.type === 'bent' ||
    (guide.type === 'primitive' && guide.primitiveKind === 'plane')
  );
}

function getPlaneBadge(mode: DefaultPlaneMode): string {
  switch (mode) {
    case 'xy':
      return 'XY';
    case 'yz':
      return 'YZ';
    case 'ground':
      return 'XZ';
    default:
      return '3D';
  }
}

interface VerticalSliderProps {
  label: string;
  valueText: string;
  ratio: number;
  min: number;
  max: number;
  now: number;
  onChange: (nextRatio: number) => void;
  previewDotSize?: number;
  previewOpacity?: number;
}

function VerticalSlider({
  label,
  valueText,
  ratio,
  min,
  max,
  now,
  onChange,
  previewDotSize,
  previewOpacity = 1,
}: VerticalSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);

  const updateFromClientY = (clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const height = rect.height > 0 ? rect.height : 1;
    const next = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / height));
    onChange(next);
  };

  useEffect(() => {
    return () => {
      const el = trackRef.current;
      const pid = pointerIdRef.current;
      if (el && pid !== null && typeof el.releasePointerCapture === 'function') {
        try {
          if (el.hasPointerCapture?.(pid)) {
            el.releasePointerCapture(pid);
          }
        } catch {
          // ignore cleanup capture errors
        }
      }
      pointerIdRef.current = null;
    };
  }, []);

  const releaseCapture = (el: HTMLDivElement, pid: number) => {
    if (pointerIdRef.current === pid) {
      pointerIdRef.current = null;
    }
    if (typeof el.releasePointerCapture === 'function') {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(pid)) {
          el.releasePointerCapture(pid);
        }
      } catch {
        // ignore unsupported capture release
      }
    }
  };

  const pct = Math.max(0, Math.min(1, ratio)) * 100;

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(now)}
        aria-valuetext={valueText}
        title={`${label}: ${valueText}`}
        onPointerDown={(e) => {
          e.preventDefault();
          pointerIdRef.current = e.pointerId;
          if (typeof e.currentTarget.setPointerCapture === 'function') {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore jsdom / unsupported environments
            }
          }
          updateFromClientY(e.clientY);
        }}
        onPointerMove={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          updateFromClientY(e.clientY);
        }}
        onPointerUp={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          releaseCapture(e.currentTarget, e.pointerId);
        }}
        onPointerCancel={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          releaseCapture(e.currentTarget, e.pointerId);
        }}
        onLostPointerCapture={() => {
          pointerIdRef.current = null;
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.04;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(Math.min(1, ratio + step));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(Math.max(0, ratio - step));
          }
        }}
        className="group relative flex h-[78px] w-10 cursor-ns-resize touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--studio-ring)]"
      >
        <div className="relative h-[60px] w-[5px] overflow-hidden rounded-full bg-[var(--studio-track)]">
          <div
            className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--studio-active-bg)] transition-[height] duration-75"
            style={{ height: `${pct}%`, opacity: previewOpacity }}
          />
        </div>
        <div
          className="pointer-events-none absolute left-1/2 flex h-5 w-5 -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] shadow-sm transition-transform duration-100 group-hover:scale-110"
          style={{ bottom: `calc(9px + ${(pct / 100) * 60}px)` }}
        >
          {previewDotSize !== undefined ? (
            <span
              className="rounded-full bg-[var(--studio-active-bg)]"
              style={{
                width: `${previewDotSize}px`,
                height: `${previewDotSize}px`,
                opacity: previewOpacity,
              }}
            />
          ) : null}
        </div>
      </div>
      <span className="select-none text-[11px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
        {valueText}
      </span>
    </div>
  );
}

export interface BrushSidebarProps {
  onSaveGuideTemplate?: (guide: GuideData, customName?: string) => Promise<GuideTemplate | null> | void;
  onDeleteGuideTemplate?: (id: string) => Promise<void> | void;
  onImportGuideFile?: (file: File) => Promise<boolean> | void;
  onExportGuideTemplate?: (guideOrTemplate: GuideData | GuideTemplate) => void;
  onExportGuideObj?: (guideId: string) => void;
}

export function BrushSidebar({
  onSaveGuideTemplate,
  onDeleteGuideTemplate,
  onImportGuideFile,
  onExportGuideTemplate,
  onExportGuideObj,
}: BrushSidebarProps = {}) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const handedness = useGuratStore((s) => s.handedness);
  const guideTemplates = useGuratStore((s) => s.guideTemplates);
  const setAiImageTo3DOpen = useGuratStore((s) => s.setAiImageTo3DOpen);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const guideImportInputRef = useRef<HTMLInputElement | null>(null);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const setCanvasesRailOpen = useGuratStore((s) => s.setCanvasesRailOpen);
  const toggleCanvasesRail = useGuratStore((s) => s.toggleCanvasesRail);

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const railRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLElement | null>(null);
  const mirrorPopoverRef = useRef<HTMLElement | null>(null);
  const guideMenuRef = useRef<HTMLDivElement | null>(null);
  const guideMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const engineRef = useRef(engine);

  const [openGuideMenu, setOpenGuideMenu] = useState<{
    guideId: string;
    top: number;
    left: number;
    openUpward: boolean;
  } | null>(null);

  const [draftTension, setDraftTension] = useState<{ id: string; value: number } | null>(null);
  const pendingTensionRef = useRef<{ id: string; value: number } | null>(null);

  const [draftBendDeg, setDraftBendDeg] = useState<{ id: string; value: number } | null>(null);
  const pendingBendRef = useRef<{ id: string; value: number } | null>(null);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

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
      commitPendingTension();
      commitPendingBend();
    };
  }, []);

  useEffect(() => {
    if (openPopover !== 'plane-guides') {
      setOpenGuideMenu(null);
    }
  }, [openPopover]);

  useEffect(() => {
    if (!openGuideMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenGuideMenu(null);
        guideMenuTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (guideMenuRef.current?.contains(target)) return;
      if (guideMenuTriggerRef.current?.contains(target)) return;
      setOpenGuideMenu(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [openGuideMenu]);

  const toggleGuideMenu = (guideId: string, triggerEl: HTMLButtonElement) => {
    if (openGuideMenu?.guideId === guideId) {
      setOpenGuideMenu(null);
      return;
    }
    guideMenuTriggerRef.current = triggerEl;
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = 204;
    const estimatedHeight = 240;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const openUpward = rect.bottom + estimatedHeight > vh - 12 && rect.top > 180;
    const left = Math.max(8, Math.min(vw - menuWidth - 8, rect.right - menuWidth));
    const top = openUpward
      ? Math.max(8, rect.top - 6)
      : Math.min(vh - 16, rect.bottom + 6);
    setOpenGuideMenu({ guideId, top, left, openUpward });
  };

  useEffect(() => {
    if (openPopover !== 'plane-guides' && openPopover !== 'mirror') return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        railRef.current?.contains(target) ||
        popoverRef.current?.contains(target) ||
        mirrorPopoverRef.current?.contains(target) ||
        guideMenuRef.current?.contains(target)
      ) {
        return;
      }
      setOpenPopover('none');
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openPopover, setOpenPopover]);

  const activePreset = getBrushPreset(snapshot.brushId);
  const dimensionSupport = getBrushDimensionSupport(activePreset);
  const is3DStrokeMode = snapshot.brushDimensionMode === '3d';
  const sizeRatio = sizeToRatio(snapshot.brushSize);
  const sizeDisplay = (snapshot.brushSize * 100).toFixed(snapshot.brushSize < 0.1 ? 1 : 0);
  const opacityPct = Math.round(snapshot.brushOpacity * 100);
  const isGlow = snapshot.material.mode === 'glow';
  const isSelectTool = snapshot.activeTool === 'select';
  const isBoxSelect = snapshot.selectDragMode === 'box';
  const planeLabel = getPlaneBadge(snapshot.defaultPlaneMode);
  const canLoft = snapshot.selectedStrokeIds.length >= 2;
  const canRevolve = snapshot.selectedStrokeIds.length === 1;

  const activeGuide =
    snapshot.activeGuideId !== null
      ? snapshot.guides.find((g) => g.id === snapshot.activeGuideId) ?? null
      : null;

  const showContextualBar =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null ||
    snapshot.activeTool === 'liquify';

  const handleToggleRailPopover = (target: 'brush' | 'color' | 'mirror' | 'plane-guides') => {
    if (openPopover !== target && canvasesRailOpen) {
      setCanvasesRailOpen(false);
    }
    togglePopover(target);
  };

  const handleToggleCanvases = () => {
    if (
      !canvasesRailOpen &&
      (openPopover === 'brush' ||
        openPopover === 'color' ||
        openPopover === 'mirror' ||
        openPopover === 'plane-guides')
    ) {
      setOpenPopover('none');
    }
    toggleCanvasesRail();
  };

  const renderActiveGuideModifiers = () => {
    if (!activeGuide) return null;
    if (
      activeGuide.type === 'loft' &&
      Array.isArray(activeGuide.loftCurves) &&
      activeGuide.loftCurves.length >= 2
    ) {
      const value =
        draftTension?.id === activeGuide.id
          ? draftTension.value
          : activeGuide.loftTension ?? 0.5;
      return (
        <div className="flex flex-col gap-0.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2">
          <div className="flex items-center justify-between text-[11px] font-medium">
            <label htmlFor={`${idPrefix}-loft-tension`}>Loft Tension</label>
            <span className="tabular-nums text-[var(--studio-fg-muted)]">{value.toFixed(2)}</span>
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
              if (pendingTensionRef.current && pendingTensionRef.current.id !== activeGuide.id) {
                commitPendingTension();
              }
              pendingTensionRef.current = { id: activeGuide.id, value: next };
              setDraftTension({ id: activeGuide.id, value: next });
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
    if (isBendableGuide(activeGuide)) {
      const value =
        draftBendDeg?.id === activeGuide.id
          ? draftBendDeg.value
          : Math.round(((activeGuide.bendAngle ?? 0) * 180) / Math.PI);
      return (
        <div className="flex flex-col gap-0.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2">
          <div className="flex items-center justify-between text-[11px] font-medium">
            <label htmlFor={`${idPrefix}-bend-angle`}>Bend Angle</label>
            <span className="tabular-nums text-[var(--studio-fg-muted)]">{value}°</span>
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
              if (pendingBendRef.current && pendingBendRef.current.id !== activeGuide.id) {
                commitPendingBend();
              }
              pendingBendRef.current = { id: activeGuide.id, value: next };
              setDraftBendDeg({ id: activeGuide.id, value: next });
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

  return (
    <>
      <aside
        ref={railRef}
        aria-label="Brush controls"
        className={`studio-brush-rail pointer-events-none fixed top-[calc(var(--gurat-topbar-h,112px)+10px)] z-20 md:[@media(min-height:641px)]:top-1/2 md:[@media(min-height:641px)]:-translate-y-1/2 ${
          isLeftHanded ? 'right-3 sm:right-4' : 'left-3 sm:left-4'
        } ${showContextualBar ? 'max-md:hidden' : ''} ${stageOpen ? 'max-sm:hidden' : ''}`}
      >
        <div className="studio-brush-rail-inner studio-pill studio-scrollbar pointer-events-auto flex max-h-[calc(100vh-var(--gurat-topbar-h,112px)-112px)] w-[54px] flex-col items-center gap-1.5 overflow-y-auto rounded-[27px] px-1.5 py-2 md:max-h-[calc(100vh-140px)]">
          {/* 1. Brush Library trigger */}
          <button
            type="button"
            onClick={() => handleToggleRailPopover('brush')}
            aria-label="Brush Library"
            aria-expanded={openPopover === 'brush'}
            title={`${activePreset.name}: Brush Library`}
            className={`studio-btn shrink-0 ${openPopover === 'brush' ? 'studio-btn-active' : ''}`}
          >
            <BrushPackIcon
              packId={activePreset.packId ?? 'all'}
              className="h-[18px] w-[18px]"
            />
          </button>

          {/* 1b. Quick 2D Flat / 3D Volume brush dimension toggle */}
          <button
            type="button"
            onClick={() => engine?.setBrushDimensionMode?.(is3DStrokeMode ? '2d' : '3d')}
            disabled={!dimensionSupport.canToggle}
            aria-label={
              dimensionSupport.canToggle
                ? is3DStrokeMode
                  ? 'Brush dimension: 3D Volume (switch to 2D Flat)'
                  : 'Brush dimension: 2D Flat (switch to 3D Volume)'
                : `Brush dimension: 2D only (${dimensionSupport.unsupportedReason ?? 'Flat only'})`
            }
            aria-pressed={is3DStrokeMode}
            title={
              dimensionSupport.canToggle
                ? is3DStrokeMode
                  ? `${activePreset.name}: 3D Volume mode (click for 2D Flat)`
                  : `${activePreset.name}: 2D Flat mode (click for 3D Volume)`
                : dimensionSupport.unsupportedReason ?? 'This brush stays 2D flat'
            }
            className={`studio-btn shrink-0 flex-col gap-0.5 ${
              is3DStrokeMode ? 'studio-btn-active' : ''
            } ${!dimensionSupport.canToggle ? 'cursor-not-allowed opacity-55' : ''}`}
          >
            <span className="text-[11px] font-bold leading-none tracking-tight tabular-nums">
              {is3DStrokeMode ? '3D' : '2D'}
            </span>
          </button>

          <div className="studio-divider-x w-6 shrink-0" aria-hidden="true" />

          {/* 2. Vertical Size slider */}
          <VerticalSlider
            label="Brush Size"
            valueText={sizeDisplay}
            ratio={sizeRatio}
            min={Math.round(MIN_SIZE * 1000)}
            max={Math.round(MAX_SIZE * 1000)}
            now={snapshot.brushSize * 1000}
            previewDotSize={Math.max(3, Math.min(11, 3 + sizeRatio * 8))}
            onChange={(nextRatio) => engine?.setBrushSize(ratioToSize(nextRatio))}
          />

          {/* 3. Vertical Opacity slider */}
          <VerticalSlider
            label="Brush Opacity"
            valueText={`${opacityPct}%`}
            ratio={snapshot.brushOpacity}
            min={0}
            max={100}
            now={opacityPct}
            previewDotSize={8}
            previewOpacity={Math.max(0.15, snapshot.brushOpacity)}
            onChange={(nextRatio) => engine?.setBrushOpacity(nextRatio)}
          />

          {/* 4. Color & Material swatch trigger */}
          <button
            type="button"
            onClick={() => handleToggleRailPopover('color')}
            aria-label="Color & Material"
            aria-expanded={openPopover === 'color'}
            title={`Color & Material (${snapshot.material.mode})`}
            className={`studio-btn shrink-0 ${
              openPopover === 'color' ? 'ring-2 ring-[var(--studio-active-bg)]' : ''
            }`}
          >
            <span
              className="studio-checkerboard relative h-6 w-6 overflow-hidden rounded-full border border-[var(--studio-border)]"
              style={
                isGlow ? { boxShadow: `0 0 10px ${snapshot.material.color}` } : undefined
              }
            >
              <span
                className="absolute inset-0 rounded-full"
                style={{
                  backgroundColor: snapshot.material.color,
                  opacity: snapshot.material.opacity,
                }}
              />
            </span>
          </button>

          <div className="studio-divider-x w-6 shrink-0" aria-hidden="true" />

          {/* 5. Active Tool Sub-Option: Lasso/Box in Select mode, Mirror otherwise */}
          {isSelectTool ? (
            <button
              type="button"
              onClick={() => engine?.setSelectDragMode?.(isBoxSelect ? 'lasso' : 'box')}
              aria-label={`Drag select: ${isBoxSelect ? 'Box' : 'Lasso'} (toggle)`}
              aria-pressed={true}
              title={
                isBoxSelect
                  ? 'Box select active: tap to switch to Lasso'
                  : 'Lasso select active: tap to switch to Box'
              }
              className="studio-btn studio-btn-active shrink-0 flex-col gap-0.5 py-1"
            >
              {isBoxSelect ? (
                <SquareDashed className="h-3.5 w-3.5" strokeWidth={1.8} />
              ) : (
                <Lasso className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
              <span className="text-[8.5px] font-semibold leading-none tracking-tight">
                {isBoxSelect ? 'Box' : 'Lasso'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (!snapshot.mirror.enabled && openPopover !== 'mirror') {
                  engine?.setMirror({ enabled: true });
                }
                handleToggleRailPopover('mirror');
              }}
              aria-label="Mirror"
              aria-pressed={snapshot.mirror.enabled}
              aria-expanded={openPopover === 'mirror'}
              title={`Live Mirror (M): ${snapshot.mirror.enabled ? `${snapshot.mirror.axis.toUpperCase()} axis` : 'Off'} - Click to configure X / Y / Z axis`}
              className={`studio-btn relative shrink-0 flex-col gap-0.5 py-1 ${
                snapshot.mirror.enabled || openPopover === 'mirror' ? 'studio-btn-active' : ''
              }`}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              {snapshot.mirror.enabled ? (
                <span className="text-[8.5px] font-bold uppercase leading-none tracking-tight">
                  {snapshot.mirror.axis}
                </span>
              ) : null}
            </button>
          )}

          {/* 6. 3D Plane & Guides trigger */}
          <button
            type="button"
            onClick={() => handleToggleRailPopover('plane-guides')}
            aria-label={`Plane & Guides (${planeLabel})`}
            aria-expanded={openPopover === 'plane-guides'}
            title={`Drawing Plane: ${planeLabel}${snapshot.depthAnchor?.mode === 'locked' ? ' (Depth Locked)' : ''} (Open Plane & 3D Guides)`}
            className={`studio-btn relative shrink-0 flex-col gap-0.5 ${
              openPopover === 'plane-guides' ||
              snapshot.isDrawingGuide ||
              snapshot.depthAnchor?.mode === 'locked' ||
              snapshot.depthAnchor?.pickingDepth
                ? 'studio-btn-active'
                : ''
            }`}
          >
            <span className="text-[11px] font-bold leading-none tracking-tight tabular-nums">
              {planeLabel}
            </span>
            {snapshot.depthAnchor?.mode === 'locked' ? (
              <Lock className="h-2.5 w-2.5" strokeWidth={2.2} aria-hidden="true" />
            ) : snapshot.activeGuideId !== null || snapshot.guides.length > 0 ? (
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  openPopover === 'plane-guides' || snapshot.isDrawingGuide
                    ? 'bg-[var(--studio-active-fg)]'
                    : 'bg-[var(--studio-accent)]'
                }`}
              />
            ) : null}
          </button>

          {/* 7. Canvases trigger (integrated cleanly into rail) */}
          <button
            type="button"
            onClick={handleToggleCanvases}
            aria-label="Canvases"
            aria-expanded={canvasesRailOpen}
            title="Toggle Canvases rail"
            className={`studio-btn relative shrink-0 ${canvasesRailOpen ? 'studio-btn-active' : ''}`}
          >
            <SquareStack className="h-4 w-4" strokeWidth={1.7} />
            {snapshot.canvases.length > 0 ? (
              <span
                className={`absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums leading-none ${
                  canvasesRailOpen
                    ? 'bg-[var(--studio-active-fg)] text-[var(--studio-active-bg)]'
                    : 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                }`}
              >
                {snapshot.canvases.length}
              </span>
            ) : null}
          </button>
        </div>
      </aside>

      {/* Anchored Live Mirror Axis & Position popover beside rail */}
      {openPopover === 'mirror' ? (
        <section
          ref={mirrorPopoverRef}
          aria-label="Live Mirror settings"
          className={`studio-popover fixed top-[calc(var(--gurat-topbar-h,124px)+8px)] z-30 flex w-[264px] max-w-[calc(100vw-88px)] flex-col gap-3 rounded-[22px] p-3.5 md:[@media(min-height:641px)]:top-1/2 md:[@media(min-height:641px)]:-translate-y-1/2 ${
            isLeftHanded
              ? 'right-[74px] md:right-[78px]'
              : 'left-[74px] md:left-[78px]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-semibold tracking-tight">Live Mirror</h2>
              <p className="text-[11px] text-[var(--studio-fg-muted)]">
                {snapshot.mirror.enabled
                  ? `Mirroring across ${snapshot.mirror.axis.toUpperCase()} axis`
                  : 'Currently off'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="switch"
                aria-label="Toggle Live Mirror"
                aria-checked={snapshot.mirror.enabled}
                onClick={() => engine?.setMirror({ enabled: !snapshot.mirror.enabled })}
                className={`studio-chip min-h-10 px-3 text-[11px] font-semibold ${
                  snapshot.mirror.enabled ? 'studio-chip-active' : ''
                }`}
              >
                {snapshot.mirror.enabled ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover('none')}
                aria-label="Close Live Mirror"
                className="studio-btn -mr-1"
              >
                <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Mirror Axis
            </span>
            <div
              role="group"
              aria-label="Live mirror axis"
              className="grid grid-cols-3 gap-1.5"
            >
              {MIRROR_AXES.map((item) => {
                const isSelected = snapshot.mirror.axis === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`Live mirror ${item.label}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      engine?.setMirror({ enabled: true, axis: item.id })
                    }
                    className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 py-1.5 text-center transition-colors ${
                      isSelected
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-1 text-[12px] font-semibold">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: item.dotColor }}
                      />
                      <span>{item.id.toUpperCase()}</span>
                    </span>
                    <span
                      className={`text-[11px] leading-tight ${
                        isSelected ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                      }`}
                    >
                      {item.detail}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {(() => {
            const axisIdx =
              snapshot.mirror.axis === 'x' ? 0 : snapshot.mirror.axis === 'y' ? 1 : 2;
            const currentOffset = snapshot.mirror.position[axisIdx] ?? 0;
            const handleOffsetChange = (nextVal: number) => {
              const nextPos: [number, number, number] = [
                snapshot.mirror.position[0],
                snapshot.mirror.position[1],
                snapshot.mirror.position[2],
              ];
              nextPos[axisIdx] = nextVal;
              engine?.setMirror({ enabled: true, position: nextPos });
            };
            return (
              <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label
                    htmlFor={`${idPrefix}-mirror-offset`}
                    className="font-medium text-[var(--studio-fg)]"
                  >
                    {snapshot.mirror.axis.toUpperCase()} Plane Offset
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {currentOffset >= 0 ? `+${currentOffset.toFixed(1)}` : currentOffset.toFixed(1)}
                    </span>
                    {Math.abs(currentOffset) > 0.001 ? (
                      <button
                        type="button"
                        aria-label="Reset mirror plane center"
                        title="Reset mirror plane to origin (0)"
                        onClick={() => handleOffsetChange(0)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11px] font-medium hover:bg-[var(--studio-hover)]"
                      >
                        <RotateCcw className="h-2.5 w-2.5" strokeWidth={1.8} aria-hidden="true" />
                        <span>0</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                <input
                  id={`${idPrefix}-mirror-offset`}
                  type="range"
                  aria-label="Mirror plane offset"
                  min={-5}
                  max={5}
                  step={0.1}
                  value={currentOffset}
                  onChange={(e) => handleOffsetChange(Number(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>
            );
          })()}
        </section>
      ) : null}

      {/* Anchored Plane & Guides popover beside rail */}
      {openPopover === 'plane-guides' ? (
        <section
          ref={popoverRef}
          aria-label="Plane & Guides"
          onScroll={() => {
            if (openGuideMenu) setOpenGuideMenu(null);
          }}
          className={`studio-popover studio-scrollbar fixed top-[calc(var(--gurat-topbar-h,124px)+8px)] z-30 flex max-h-[calc(100vh-var(--gurat-topbar-h,124px)-24px)] flex-col gap-3 overflow-y-auto rounded-[22px] p-3.5 md:[@media(min-height:641px)]:top-1/2 md:max-h-[calc(100vh-140px)] md:w-[282px] md:[@media(min-height:641px)]:-translate-y-1/2 ${
            isLeftHanded
              ? 'left-3 right-[74px] md:left-auto md:right-[78px]'
              : 'left-[74px] right-3 md:left-[78px] md:right-auto'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[13px] font-semibold tracking-tight">Plane &amp; Guides</h2>
              <p className="text-[11px] text-[var(--studio-fg-muted)]">
                Active plane: {planeLabel}
                {activeGuide ? ` · ${activeGuide.name}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpenPopover('none')}
              aria-label="Close Plane & Guides"
              className="studio-btn -mr-1.5"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Drawing Plane segmented switcher */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Drawing Plane
            </span>
            <div
              role="group"
              aria-label="Drawing plane"
              className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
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
                    className={`min-h-10 rounded-lg text-[11.5px] font-semibold tracking-tight transition-colors ${
                      active
                        ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                        : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                    }`}
                  >
                    {plane.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* 3D Depth Lock & Smart Snap controls */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                3D Depth &amp; Snap
              </span>
              {snapshot.depthAnchor?.mode === 'locked' && snapshot.depthAnchor.sourceLabel ? (
                <span className="truncate text-[11px] font-medium text-[var(--studio-accent)]">
                  {snapshot.depthAnchor.sourceLabel}
                </span>
              ) : null}
            </div>

            <div
              role="group"
              aria-label="Depth anchor mode"
              className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
            >
              {(
                [
                  { id: 'auto', label: 'Auto', title: 'Anchor depth automatically to touched or snapped 3D strokes' },
                  { id: 'locked', label: 'Lock', title: 'Keep drawing plane locked to one 3D depth across orbit and zoom (K)' },
                  { id: 'view', label: 'View', title: 'Draw on the camera center view plane' },
                ] as Array<{ id: DepthAnchorMode; label: string; title: string }>
              ).map((opt) => {
                const active = (snapshot.depthAnchor?.mode ?? 'auto') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-label={`Depth Anchor ${opt.label}`}
                    aria-pressed={active}
                    title={opt.title}
                    onClick={() => engine?.setDepthAnchorMode?.(opt.id)}
                    className={`min-h-10 rounded-lg text-[11.5px] font-semibold tracking-tight transition-colors ${
                      active
                        ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                        : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = !snapshot.depthAnchor?.pickingDepth;
                  engine?.setPickDepthMode?.(next);
                  if (next) setOpenPopover('none');
                }}
                aria-label="Pick Stroke Depth"
                aria-pressed={Boolean(snapshot.depthAnchor?.pickingDepth)}
                title="Tap or click any 3D stroke to lock its depth (Shift+K)"
                className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                  snapshot.depthAnchor?.pickingDepth ? 'studio-chip-active' : ''
                }`}
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Pick Depth</span>
              </button>

              <button
                type="button"
                onClick={() => engine?.lockDepthToLastStroke?.()}
                aria-label="Match Last Stroke Depth"
                title="Lock drawing depth to the most recent or selected stroke (K)"
                className="studio-chip gap-1.5 px-2.5 text-[11.5px]"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Match Last</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  engine?.setSmartSnap?.({
                    enabled: !(snapshot.smartSnap?.enabled ?? true),
                  })
                }
                aria-label="Smart 3D Snap"
                aria-pressed={snapshot.smartSnap?.enabled ?? true}
                title="Screen-space 3D magnet snap for Touch, Stylus, and Mouse (J)"
                className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                  snapshot.smartSnap?.enabled ?? true ? 'studio-chip-active' : ''
                }`}
              >
                <Magnet className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Smart Snap</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  engine?.setSmartSnap?.({
                    autoConnectEnd: !(snapshot.smartSnap?.autoConnectEnd ?? true),
                  })
                }
                aria-label="Auto-Connect Stroke Ends"
                aria-pressed={snapshot.smartSnap?.autoConnectEnd ?? true}
                title="Smoothly join the end of a new stroke onto a nearby 3D line"
                className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                  snapshot.smartSnap?.autoConnectEnd ?? true ? 'studio-chip-active' : ''
                }`}
              >
                <Spline className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Join Ends</span>
              </button>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* 3D Guides controls */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              3D Guides
            </span>

            <button
              type="button"
              onClick={() => engine?.startDrawGuideMode(!snapshot.isDrawingGuide)}
              aria-label="Draw 3D Guide"
              aria-pressed={snapshot.isDrawingGuide}
              title="Draw 3D Guide (G)"
              className={`studio-chip w-full justify-start gap-2 px-3 ${
                snapshot.isDrawingGuide ? 'studio-chip-active' : ''
              }`}
            >
              <Spline className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Draw 3D Guide</span>
            </button>

            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Primitive 3D Guides">
              {PRIMITIVES.map((item) => (
                <button
                  key={item.kind}
                  type="button"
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

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!canLoft}
                onClick={() => engine?.createLoftFromSelectedStrokes()}
                aria-label="Loft"
                title={
                  canLoft
                    ? 'Create Loft Guide from selected strokes'
                    : `Select 2+ strokes to Loft (${snapshot.selectedStrokeIds.length} selected)`
                }
                className="studio-chip px-2.5 text-[11.5px]"
              >
                Loft
              </button>
              <button
                type="button"
                disabled={!canRevolve}
                onClick={() => engine?.revolveSelectedStroke()}
                aria-label="Revolve"
                title={
                  canRevolve
                    ? 'Create Revolve Guide from selected stroke'
                    : 'Select 1 stroke to Revolve'
                }
                className="studio-chip px-2.5 text-[11.5px]"
              >
                Revolve
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => engine?.setGuideLock(!snapshot.guideLock)}
                aria-label="Guide Lock"
                aria-pressed={snapshot.guideLock}
                title="Restrict drawing strictly onto active guide"
                className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                  snapshot.guideLock ? 'studio-chip-active' : ''
                }`}
              >
                {snapshot.guideLock ? (
                  <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                ) : (
                  <Unlock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                )}
                <span>Guide Lock</span>
              </button>

              <button
                type="button"
                onClick={() => engine?.setIsolateGuide(!snapshot.isolateGuide)}
                aria-label="Isolate Guide"
                aria-pressed={snapshot.isolateGuide}
                title="Limit Erase, Vacuum & Select to active guide"
                className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                  snapshot.isolateGuide ? 'studio-chip-active' : ''
                }`}
              >
                <Focus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                <span>Isolate</span>
              </button>
            </div>

            {renderActiveGuideModifiers()}
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Saved Guides list */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                Saved Guides ({snapshot.guides.length})
              </span>
              {snapshot.activeGuideId !== null ? (
                <button
                  type="button"
                  onClick={() => engine?.setActiveGuide(null)}
                  className="studio-chip min-h-9 px-2.5 text-[11px] font-medium"
                >
                  Use plane
                </button>
              ) : null}
            </div>

            {snapshot.guides.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--studio-border)] px-3 py-3 text-center text-[11px] text-[var(--studio-fg-muted)]">
                No 3D guides yet. Draw one or add a primitive.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {snapshot.guides.map((guide) => {
                  const isActive = snapshot.activeGuideId === guide.id;
                  const isMenuOpen = openGuideMenu?.guideId === guide.id;
                  return (
                    <div
                      key={guide.id}
                      data-saved-guide-card={guide.id}
                      className={`flex items-center gap-1 rounded-xl border px-1.5 py-0.5 transition-colors ${
                        isActive
                          ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                          : 'border-[var(--studio-border)]/70 bg-transparent hover:bg-[var(--studio-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => engine?.setActiveGuide(isActive ? null : guide.id)}
                        title={isActive ? `${guide.name} (Active)` : `Activate ${guide.name}`}
                        className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-1 text-left"
                      >
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isActive
                              ? 'bg-[var(--studio-accent)]'
                              : 'bg-[var(--studio-track)]'
                          }`}
                        />
                        <span
                          className={`min-w-0 flex-1 truncate text-[12px] font-medium tracking-tight ${
                            !guide.visible ? 'opacity-45' : ''
                          }`}
                        >
                          {guide.name}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => engine?.setGuideVisible(guide.id, !guide.visible)}
                          aria-label={`${guide.visible ? 'Hide' : 'Show'} ${guide.name}`}
                          title={guide.visible ? 'Hide guide' : 'Show guide'}
                          className="studio-btn h-10 w-9 shrink-0"
                        >
                          {guide.visible ? (
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 opacity-50" strokeWidth={1.7} aria-hidden="true" />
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
                          className="studio-btn h-10 w-9 shrink-0"
                        >
                          <Move className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => toggleGuideMenu(guide.id, e.currentTarget)}
                          aria-label={`Options for ${guide.name}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          title="More guide options"
                          className={`studio-btn h-10 w-9 shrink-0 ${
                            isMenuOpen ? 'studio-btn-active' : ''
                          }`}
                        >
                          <MoreHorizontal className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {(() => {
            if (!openGuideMenu || typeof document === 'undefined') return null;
            const guide = snapshot.guides.find((g) => g.id === openGuideMenu.guideId);
            if (!guide) return null;
            const closeMenu = () => setOpenGuideMenu(null);
            return createPortal(
              <div
                ref={guideMenuRef}
                role="menu"
                aria-label={`Actions for ${guide.name}`}
                style={{
                  position: 'fixed',
                  left: openGuideMenu.left,
                  top: openGuideMenu.top,
                  transform: openGuideMenu.openUpward ? 'translateY(-100%)' : undefined,
                }}
                className="studio-popover z-50 flex w-[204px] flex-col gap-0.5 rounded-2xl p-1.5 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Save ${guide.name} as template`}
                  onClick={() => {
                    if (onSaveGuideTemplate) {
                      void onSaveGuideTemplate(guide);
                    }
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Save as template</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Export ${guide.name} template`}
                  onClick={() => {
                    if (onExportGuideTemplate) {
                      onExportGuideTemplate(guide);
                    } else {
                      downloadGuideTemplateFile(createGuideTemplateFromGuide(guide));
                    }
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Export .guratguide</span>
                </button>
                {guide.type !== 'reference-image' ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={`Export ${guide.name} OBJ`}
                    onClick={() => {
                      if (onExportGuideObj) {
                        onExportGuideObj(guide.id);
                      } else if (engine) {
                        const res = engine.exportGuideAsObj(guide.id);
                        if (res) downloadGuideObjFile(res.name, res.objText);
                      }
                      closeMenu();
                    }}
                    className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                  >
                    <Box className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    <span>Export .obj mesh</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Duplicate ${guide.name}`}
                  onClick={() => {
                    engine?.duplicateGuide(guide.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Duplicate guide</span>
                </button>
                <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Delete ${guide.name}`}
                  onClick={() => {
                    engine?.deleteGuide(guide.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium text-[var(--studio-danger)] transition-colors hover:bg-[var(--studio-danger-bg)]"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Delete guide</span>
                </button>
              </div>,
              document.body,
            );
          })()}

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Cross-sketch Personal Guide Templates Library */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-1 px-0.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                My Templates ({guideTemplates.length})
              </span>
              <input
                ref={guideImportInputRef}
                type="file"
                aria-label="Import guide template or 3D model"
                accept=".guratguide,.glb,.gltf,.obj,.stl"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && onImportGuideFile) {
                    void onImportGuideFile(f);
                  } else if (f && engine) {
                    void engine.importReferenceModel(f);
                  }
                  if (guideImportInputRef.current) {
                    guideImportInputRef.current.value = '';
                  }
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => guideImportInputRef.current?.click()}
                aria-label="Import Guide or 3D Model"
                title="Import .guratguide template or .glb/.gltf/.obj/.stl 3D model as blue guide"
                className="studio-chip gap-1.5 px-2 text-[11px]"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">Import 3D / Guide</span>
              </button>
              <button
                type="button"
                onClick={() => setAiImageTo3DOpen(true)}
                aria-label="Image to 3D Guide"
                title="Convert a reference image into a 3D guide"
                className="studio-chip gap-1.5 px-2 text-[11px]"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="truncate">Image to 3D</span>
              </button>
            </div>

            <p className="px-0.5 text-[10px] leading-snug text-[var(--studio-fg-muted)]">
              Drag &amp; drop or Ctrl+V a 3D model (.glb/.gltf/.obj/.stl) or .guratguide onto the canvas to create a blue guide. Binary clipboard paste varies by browser/OS; drop or Import always works.
            </p>

            {guideTemplates.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--studio-border)] px-3 py-2.5 text-center text-[11px] text-[var(--studio-fg-muted)]">
                No personal templates yet. Save any sketch guide above to reuse across projects.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {guideTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex items-center gap-0.5 rounded-xl border border-[var(--studio-border)] px-1.5 py-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        engine?.addGuideFromTemplate(tpl.guide, tpl.name);
                        setOpenPopover('none');
                      }}
                      aria-label={`Use template ${tpl.name}`}
                      className="flex min-h-10 min-w-0 flex-1 flex-col items-start justify-center px-1 text-left"
                    >
                      <span className="w-full truncate text-[12px] font-medium">{tpl.name}</span>
                      <span className="text-[10px] text-[var(--studio-fg-muted)]">
                        {getGuideTemplateBadge(tpl.guide)} · Click to insert
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (onExportGuideTemplate) {
                          onExportGuideTemplate(tpl);
                        } else {
                          downloadGuideTemplateFile(tpl);
                        }
                      }}
                      aria-label={`Export template ${tpl.name}`}
                      title="Export .guratguide"
                      className="studio-btn h-10 w-10 shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (onDeleteGuideTemplate) {
                          void onDeleteGuideTemplate(tpl.id);
                        }
                      }}
                      aria-label={`Delete template ${tpl.name}`}
                      title="Remove from My Templates"
                      className="studio-btn studio-btn-danger h-10 w-10 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
