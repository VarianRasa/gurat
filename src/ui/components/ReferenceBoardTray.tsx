import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Box,
  ChevronDown,
  GripHorizontal,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  PaintBucket,
  Pipette,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { FillTextureConfig, FillTextureFit, ReferenceSwatchItem } from '../../engine/core/types';
import { loadReferenceImageFile } from '../../engine/guides/ReferenceLoader';
import { validateReferenceImageFile } from '../../engine/utils/ImagePixelSampler';
import { useGuratStore } from '../store/useGuratStore';

export function ReferenceBoardTray() {
  const idPrefix = useId();
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const open = useGuratStore((s) => s.referenceBoardOpen);
  const setOpen = useGuratStore((s) => s.setReferenceBoardOpen);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const handedness = useGuratStore((s) => s.handedness);

  const [sampleMode, setSampleMode] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const uploadKindRef = useRef<'reference' | 'texture'>('texture');
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [abCompare, setAbCompare] = useState<{
    fillId: string;
    initialTexture: FillTextureConfig | null;
    optionA: FillTextureConfig | null;
    optionB: FillTextureConfig | null;
    activeSlot: 'A' | 'B';
  } | null>(null);

  // Draggable Reference Board position offset (desktop/tablet floating relocation)
  const panelRef = useRef<HTMLElement | null>(null);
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

  // Per-swatch three-dots overflow menu (fixed-positioned so it never clips in scroll area)
  const [openMenuState, setOpenMenuState] = useState<{
    swatchId: string;
    top: number;
    left: number;
    openUpward: boolean;
  } | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setPanelOffset({ x: 0, y: 0 });
  }, [handedness]);

  useEffect(() => {
    if (!open) {
      setOpenMenuState(null);
    }
  }, [open]);

  // Dismiss swatch overflow menu on Escape or outside pointerdown
  useEffect(() => {
    if (!openMenuState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenMenuState(null);
        menuTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuContainerRef.current?.contains(target)) return;
      if (menuTriggerRef.current?.contains(target)) return;
      setOpenMenuState(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [openMenuState]);

  if (!open) return null;

  const swatches = snapshot.referenceSwatches ?? [];
  const activeFillTexture = snapshot.activeFillTexture;
  const editFillId = snapshot.activeEditFillId;
  const editFillTexture = snapshot.activeEditFillTexture;
  const hasMovedPanel = panelOffset.x !== 0 || panelOffset.y !== 0;

  const handlePanelDragStart = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const panelEl = panelRef.current;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();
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
    setOpenMenuState(null);
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported pointer capture in test environments
      }
    }
  };

  const handlePanelDragMove = (e: ReactPointerEvent<HTMLElement>) => {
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

  const handlePanelDragEnd = (e: ReactPointerEvent<HTMLElement>) => {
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

  const toggleSwatchMenu = (swatchId: string, triggerEl: HTMLButtonElement) => {
    if (openMenuState?.swatchId === swatchId) {
      setOpenMenuState(null);
      return;
    }
    menuTriggerRef.current = triggerEl;
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = 204;
    const estimatedMenuHeight = 196;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const openUpward = rect.bottom + estimatedMenuHeight > vh - 12 && rect.top > 180;
    const clampedLeft = Math.max(8, Math.min(vw - menuWidth - 8, rect.right - menuWidth));
    const top = openUpward
      ? Math.max(8, rect.top - 6)
      : Math.min(vh - 16, rect.bottom + 6);
    setOpenMenuState({ swatchId, top, left: clampedLeft, openUpward });
  };

  const triggerUpload = (kind: 'reference' | 'texture') => {
    uploadKindRef.current = kind;
    setBoardError(null);
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !engine) return;

    const currentKind = uploadKindRef.current;
    const precheck = validateReferenceImageFile(file);
    if (!precheck.ok) {
      setBoardError(precheck.error);
      return;
    }

    setBusy(true);
    setBoardError(null);
    try {
      const loaded = await loadReferenceImageFile(file);
      const item = engine.addReferenceSwatch({
        name: loaded.name,
        imageDataUrl: loaded.dataUrl,
        aspect: loaded.aspect,
        kind: currentKind,
      });
      if (currentKind === 'reference') {
        engine.addReferenceImageGuide(loaded.dataUrl, loaded.aspect, loaded.name, 0.85);
      } else {
        engine.setActiveFillTexture({
          imageDataUrl: item.imageDataUrl,
          name: item.name,
          fit: 'tile',
          scale: 1,
          rotation: 0,
          offset: [0, 0],
        });
        engine.setTool('fill');
      }
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Failed to load image file.');
    } finally {
      setBusy(false);
    }
  };

  const applySwatchAsTexture = (swatch: ReferenceSwatchItem) => {
    if (!engine) return;

    // If Material A/B comparison is active on this fill, assign swatch to Option B and preview live
    if (abCompare && editFillId === abCompare.fillId) {
      const baseCfg = editFillTexture ?? abCompare.optionA ?? {
        imageDataUrl: swatch.imageDataUrl,
        name: swatch.name,
        fit: 'tile' as const,
        scale: 1,
        rotation: 0,
        offset: [0, 0] as [number, number],
      };
      const nextB: FillTextureConfig = {
        ...baseCfg,
        imageDataUrl: swatch.imageDataUrl,
        name: swatch.name,
      };
      setAbCompare({ ...abCompare, optionB: nextB, activeSlot: 'B' });
      engine.previewFillTexture?.(abCompare.fillId, nextB);
      if (typeof window !== 'undefined' && window.innerWidth < 640) {
        setOpen(false);
      }
      return;
    }

    // If a textured fill is selected for editing, allow 1-click swap of its texture
    if (editFillId && editFillTexture) {
      engine.updateFillTexture(editFillId, {
        ...editFillTexture,
        imageDataUrl: swatch.imageDataUrl,
        name: swatch.name,
      });
      engine.setActiveFillTexture({
        ...editFillTexture,
        imageDataUrl: swatch.imageDataUrl,
        name: swatch.name,
      });
      if (typeof window !== 'undefined' && window.innerWidth < 640) {
        setOpen(false);
      }
      return;
    }

    // Otherwise arm this swatch as the active 3D Fill texture and switch to Fill tool
    engine.setActiveFillTexture({
      imageDataUrl: swatch.imageDataUrl,
      name: swatch.name,
      fit: activeFillTexture?.fit ?? 'tile',
      scale: activeFillTexture?.scale ?? 1,
      rotation: activeFillTexture?.rotation ?? 0,
      offset: activeFillTexture?.offset ?? [0, 0],
    });
    engine.setTool('fill');
  };

  const handleSwatchImageClick = (
    swatch: ReferenceSwatchItem,
    e: MouseEvent<HTMLButtonElement>,
  ) => {
    if (!engine) return;
    if (sampleMode) {
      const rect = e.currentTarget.getBoundingClientRect();
      const nx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const ny = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      void engine.pickColorFromReferenceSwatch(swatch.imageDataUrl, nx, ny);
      return;
    }

    applySwatchAsTexture(swatch);
  };

  const updateSelectedFillTexture = (patch: Partial<FillTextureConfig>) => {
    if (!engine || !editFillId || !editFillTexture) return;
    const next: FillTextureConfig = {
      ...editFillTexture,
      ...patch,
      offset: patch.offset ?? editFillTexture.offset,
    };
    engine.updateFillTexture(editFillId, next);
    if (activeFillTexture?.imageDataUrl === next.imageDataUrl) {
      engine.setActiveFillTexture(next);
    }
  };

  const rotDeg = editFillTexture
    ? Math.round((editFillTexture.rotation * 180) / Math.PI)
    : 0;

  const isLeftHanded = handedness === 'left';
  const dockPositionClass = isLeftHanded
    ? stageOpen
      ? 'left-4 md:left-[332px]'
      : 'left-4'
    : stageOpen
      ? 'right-4 md:right-[332px]'
      : 'right-4';

  const menuSwatch = openMenuState
    ? swatches.find((s) => s.id === openMenuState.swatchId) ?? null
    : null;

  return (
    <aside
      ref={panelRef}
      aria-label="Reference and Texture Board"
      style={
        hasMovedPanel
          ? { transform: `translate3d(${panelOffset.x}px, ${panelOffset.y}px, 0)` }
          : undefined
      }
      className={`studio-panel fixed top-[calc(var(--gurat-topbar-h,64px)+12px)] z-30 flex max-h-[calc(100vh-180px)] w-[min(92vw,372px)] flex-col overflow-hidden rounded-[20px] shadow-lg ${dockPositionClass} ${
        isDraggingPanel ? 'select-none shadow-xl' : ''
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        aria-label="Upload reference or texture image"
        onChange={(e) => {
          void handleFileSelected(e);
        }}
        className="hidden"
      />

      {/* Compact tactile drag handle bar to reposition Reference Board */}
      <div
        role="button"
        tabIndex={0}
        aria-label="Move Reference Board"
        title="Drag to move board · Double-click to reset position"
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
        className={`hidden touch-none items-center justify-center gap-1.5 border-b border-[var(--studio-divider)]/60 py-1 text-[var(--studio-fg-muted)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] sm:flex ${
          isDraggingPanel ? 'cursor-grabbing bg-[var(--studio-hover)]' : 'cursor-grab'
        }`}
      >
        <GripHorizontal className="h-3.5 w-3.5 opacity-70" strokeWidth={1.75} aria-hidden="true" />
        {hasMovedPanel ? (
          <span className="text-[9.5px] font-medium tracking-wide opacity-75">
            Double-click to dock
          </span>
        ) : null}
      </div>

      {/* Compact header bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-divider)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ImageIcon className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate text-[12.5px] font-semibold tracking-tight">
            Reference &amp; Texture Board
          </span>
          <span className="shrink-0 rounded-full bg-[var(--studio-surface-subtle)] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
            {swatches.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {hasMovedPanel ? (
            <button
              type="button"
              onClick={() => setPanelOffset({ x: 0, y: 0 })}
              aria-label="Reset Reference Board position"
              title="Reset Reference Board position"
              className="studio-btn hidden h-10 w-10 shrink-0 sm:inline-flex"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Collapse Reference Board"
            onClick={() => setOpen(false)}
            className="studio-btn h-10 w-10 shrink-0"
          >
            <ChevronDown className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable body */}
      <div
        onScroll={() => {
          if (openMenuState) setOpenMenuState(null);
        }}
        className="studio-scrollbar flex flex-1 flex-col gap-2.5 overflow-y-auto p-3"
      >
        {/* Primary quick actions row */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => triggerUpload('reference')}
            className="studio-chip min-h-10 gap-1.5 px-2.5 text-[11px]"
            title="Import photo as a 3D tracing plane and pin it here"
          >
            <Box className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>+ 3D Trace Photo</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => triggerUpload('texture')}
            className="studio-chip min-h-10 gap-1.5 px-2.5 text-[11px]"
            title="Import material/texture image to pour onto closed 3D fills"
          >
            <PaintBucket className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>+ Fill Texture</span>
          </button>
          <button
            type="button"
            aria-pressed={sampleMode}
            onClick={() => setSampleMode((v) => !v)}
            className={`studio-chip min-h-10 gap-1.5 px-2.5 text-[11px] ${
              sampleMode ? 'studio-chip-active' : ''
            }`}
            title="Click any pixel on a reference thumbnail below to pick its color"
          >
            <Pipette className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{sampleMode ? 'Sampling Pixels' : 'Pick Color'}</span>
          </button>
        </div>

        {/* Inline validation error */}
        {boardError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-2.5 py-2 text-[11px] text-[var(--studio-danger)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span className="min-w-0 flex-1">{boardError}</span>
            <button
              type="button"
              aria-label="Dismiss reference error"
              onClick={() => setBoardError(null)}
              className="studio-btn h-10 w-10 shrink-0"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {/* Armed Fill Texture status strip */}
        {activeFillTexture ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-accent)]/35 bg-[var(--studio-surface-subtle)] px-2.5 py-1.5 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              <img
                src={activeFillTexture.imageDataUrl}
                alt=""
                className="h-6 w-6 shrink-0 rounded-md border border-[var(--studio-border)] object-cover"
              />
              <span className="min-w-0">
                Fill bucket armed with texture{' '}
                <strong className="font-semibold">{activeFillTexture.name || 'Texture'}</strong>.
                Click inside any closed 3D outline to pour.
              </span>
            </div>
            <button
              type="button"
              onClick={() => engine?.setActiveFillTexture(null)}
              className="studio-chip min-h-10 px-2.5 text-[10.5px]"
            >
              Back to Solid Color
            </button>
          </div>
        ) : null}

        {/* Compact Swatches horizontal strip */}
        {swatches.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--studio-border)] px-3 py-3 text-center text-[11px] text-[var(--studio-fg-muted)]">
            Upload a <strong>3D Trace Photo</strong> to trace over in 3D space, or a{' '}
            <strong>Fill Texture</strong> (wood, brick, fabric) to pour onto closed 3D walls and floors.
          </div>
        ) : (
          <div
            onScroll={() => {
              if (openMenuState) setOpenMenuState(null);
            }}
            className="flex items-stretch gap-2 overflow-x-auto pb-1"
          >
            {swatches.map((swatch) => {
              const isArmed = activeFillTexture?.imageDataUrl === swatch.imageDataUrl;
              const isOnSelectedFill = editFillTexture?.imageDataUrl === swatch.imageDataUrl;
              const isMenuOpen = openMenuState?.swatchId === swatch.id;
              return (
                <div
                  key={swatch.id}
                  data-swatch-card={swatch.id}
                  className={`flex w-[124px] shrink-0 flex-col gap-1 rounded-xl border p-1.5 transition-colors ${
                    isArmed || isOnSelectedFill
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => handleSwatchImageClick(swatch, e)}
                    aria-label={
                      sampleMode
                        ? `Sample color from ${swatch.name}`
                        : `Use ${swatch.name} as 3D fill texture`
                    }
                    className={`relative h-[68px] w-full overflow-hidden rounded-lg border border-[var(--studio-border)] bg-black/5 ${
                      sampleMode ? 'cursor-crosshair' : 'cursor-pointer'
                    }`}
                  >
                    <img
                      src={swatch.imageDataUrl}
                      alt={swatch.name}
                      className="h-full w-full object-cover"
                      draggable={false}
                    />
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-medium text-white">
                      {swatch.kind === 'texture' ? 'Texture' : '3D Ref'}
                    </span>
                  </button>
                  <div className="flex items-center justify-between gap-1">
                    <span className="min-w-0 truncate pl-0.5 text-[10.5px] font-medium" title={swatch.name}>
                      {swatch.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => toggleSwatchMenu(swatch.id, e.currentTarget)}
                      aria-label={`Options for ${swatch.name}`}
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      title="Swatch options"
                      className={`studio-btn h-10 w-10 shrink-0 ${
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

        {/* Texture Placement / Scale / Orientation Controls for Selected 3D Fill */}
        {editFillId && editFillTexture ? (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold">
                3D Surface Texture Mapping ({editFillTexture.name || 'Fill'})
                {snapshot.activeEditFillAreaLabel ? ` · ${snapshot.activeEditFillAreaLabel}` : ''}
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {!abCompare ? (
                  <button
                    type="button"
                    onClick={() =>
                      setAbCompare({
                        fillId: editFillId,
                        initialTexture: editFillTexture,
                        optionA: editFillTexture,
                        optionB: null,
                        activeSlot: 'A',
                      })
                    }
                    className="studio-chip min-h-10 px-2.5 text-[10.5px]"
                  >
                    Compare A/B
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-pressed={abCompare.activeSlot === 'A'}
                      onClick={() => {
                        setAbCompare({ ...abCompare, activeSlot: 'A' });
                        engine?.previewFillTexture?.(abCompare.fillId, abCompare.optionA);
                      }}
                      className={`studio-chip min-h-10 px-2.5 text-[10.5px] ${
                        abCompare.activeSlot === 'A' ? 'studio-chip-active' : ''
                      }`}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      disabled={!abCompare.optionB}
                      aria-pressed={abCompare.activeSlot === 'B'}
                      onClick={() => {
                        if (!abCompare.optionB) return;
                        setAbCompare({ ...abCompare, activeSlot: 'B' });
                        engine?.previewFillTexture?.(abCompare.fillId, abCompare.optionB);
                      }}
                      className={`studio-chip min-h-10 px-2.5 text-[10.5px] ${
                        abCompare.activeSlot === 'B' ? 'studio-chip-active' : ''
                      }`}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        engine?.previewFillTexture?.(abCompare.fillId, abCompare.initialTexture);
                        setAbCompare(null);
                      }}
                      className="studio-chip min-h-10 px-2.5 text-[10.5px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const chosen =
                          abCompare.activeSlot === 'B' && abCompare.optionB
                            ? abCompare.optionB
                            : abCompare.optionA;
                        engine?.previewFillTexture?.(abCompare.fillId, abCompare.initialTexture);
                        engine?.updateFillTexture(abCompare.fillId, chosen);
                        setAbCompare(null);
                      }}
                      className="studio-chip studio-chip-active min-h-10 px-2.5 text-[10.5px]"
                    >
                      Apply
                    </button>
                  </>
                )}
                {(['tile', 'stretch'] as FillTextureFit[]).map((fitMode) => (
                  <button
                    key={fitMode}
                    type="button"
                    aria-pressed={editFillTexture.fit === fitMode}
                    onClick={() => updateSelectedFillTexture({ fit: fitMode })}
                    className={`studio-chip min-h-10 px-2.5 text-[10.5px] capitalize ${
                      editFillTexture.fit === fitMode ? 'studio-chip-active' : ''
                    }`}
                  >
                    {fitMode}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Reset fill texture transform"
                  title="Reset scale, rotation, and offset"
                  onClick={() =>
                    updateSelectedFillTexture({ scale: 1, rotation: 0, offset: [0, 0] })
                  }
                  className="studio-btn h-10 w-10"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => engine?.updateFillTexture(editFillId, null)}
                  className="studio-chip min-h-10 px-2.5 text-[10.5px] text-[var(--studio-danger)]"
                >
                  Remove Texture
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
              <label className="flex flex-col gap-0.5 text-[10.5px]">
                <span className="flex justify-between">
                  <span>Scale</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {editFillTexture.scale.toFixed(2)}x
                  </span>
                </span>
                <input
                  id={`${idPrefix}-tex-scale`}
                  type="range"
                  aria-label="Texture Scale"
                  min={0.2}
                  max={4}
                  step={0.05}
                  value={editFillTexture.scale}
                  onChange={(e) =>
                    updateSelectedFillTexture({ scale: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10.5px]">
                <span className="flex justify-between">
                  <span>Rotate</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">{rotDeg}°</span>
                </span>
                <input
                  id={`${idPrefix}-tex-rot`}
                  type="range"
                  aria-label="Texture Rotation"
                  min={-180}
                  max={180}
                  step={5}
                  value={rotDeg}
                  onChange={(e) =>
                    updateSelectedFillTexture({
                      rotation: (Number(e.target.value) * Math.PI) / 180,
                    })
                  }
                  className="studio-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10.5px]">
                <span className="flex justify-between">
                  <span>Offset X</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {editFillTexture.offset[0].toFixed(2)}
                  </span>
                </span>
                <input
                  id={`${idPrefix}-tex-offx`}
                  type="range"
                  aria-label="Texture Offset X"
                  min={-2}
                  max={2}
                  step={0.05}
                  value={editFillTexture.offset[0]}
                  onChange={(e) =>
                    updateSelectedFillTexture({
                      offset: [Number(e.target.value), editFillTexture.offset[1]],
                    })
                  }
                  className="studio-slider w-full"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10.5px]">
                <span className="flex justify-between">
                  <span>Offset Y</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {editFillTexture.offset[1].toFixed(2)}
                  </span>
                </span>
                <input
                  id={`${idPrefix}-tex-offy`}
                  type="range"
                  aria-label="Texture Offset Y"
                  min={-2}
                  max={2}
                  step={0.05}
                  value={editFillTexture.offset[1]}
                  onChange={(e) =>
                    updateSelectedFillTexture({
                      offset: [editFillTexture.offset[0], Number(e.target.value)],
                    })
                  }
                  className="studio-slider w-full"
                />
              </label>
            </div>
          </div>
        ) : null}
      </div>

      {/* Floating three-dots overflow menu for the selected swatch (portaled to body so panel transform never offsets it) */}
      {openMenuState && menuSwatch && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuContainerRef}
              role="menu"
              aria-label={`Actions for ${menuSwatch.name}`}
              style={{
                position: 'fixed',
                left: openMenuState.left,
                top: openMenuState.top,
                transform: openMenuState.openUpward ? 'translateY(-100%)' : undefined,
              }}
              className="studio-popover z-50 flex w-[204px] flex-col gap-0.5 rounded-2xl p-1.5 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                aria-label={`Use ${menuSwatch.name} as texture`}
                onClick={() => {
                  applySwatchAsTexture(menuSwatch);
                  setOpenMenuState(null);
                }}
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
              >
                <PaintBucket
                  className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Use as Fill Texture</span>
              </button>

              <button
                type="button"
                role="menuitem"
                aria-label={`Trace ${menuSwatch.name} on 3D Canvas`}
                onClick={() => {
                  engine?.placeReferenceSwatchIn3D(menuSwatch.id);
                  setOpenMenuState(null);
                }}
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
              >
                <Layers
                  className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Trace on 3D Canvas</span>
              </button>

              <button
                type="button"
                role="menuitem"
                aria-label={`Pick color from ${menuSwatch.name}`}
                onClick={() => {
                  setSampleMode(true);
                  setOpenMenuState(null);
                }}
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
              >
                <Pipette
                  className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Pick Color Mode</span>
              </button>

              <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />

              <button
                type="button"
                role="menuitem"
                aria-label={`Remove ${menuSwatch.name}`}
                onClick={() => {
                  engine?.deleteReferenceSwatch(menuSwatch.id);
                  setOpenMenuState(null);
                }}
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium text-[var(--studio-danger)] transition-colors hover:bg-[var(--studio-danger-bg)]"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Remove swatch</span>
              </button>
            </div>,
            document.body,
          )
        : null}
    </aside>
  );
}
