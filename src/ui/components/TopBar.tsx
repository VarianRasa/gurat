import { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Clipboard,
  ClipboardPaste,
  Contrast,
  Copy,
  Download,
  Eraser,
  FlipHorizontal2,
  Layers,
  Menu,
  Minus,
  MousePointer2,
  PaintBucket,
  PenTool,
  Redo2,
  Save,
  Shapes,
  Undo2,
  Waves,
  Wind,
} from 'lucide-react';
import type { MirrorPlaneConfig, ShapeKind } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';
import { FocalLengthPill } from './FocalLengthPill';

export interface TopBarProps {
  onOpenGallery(): void;
  onOpenExport(): void;
  onQuickSave(): void;
  saveStatus?: string;
}

function EllipseGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <ellipse cx="8" cy="8" rx="6.25" ry="4" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

const SHAPE_OPTIONS: Array<{ kind: ShapeKind; label: string; icon: React.ReactNode }> = [
  { kind: 'line', label: 'Line', icon: <Minus className="h-4 w-4" strokeWidth={1.75} /> },
  { kind: 'circle', label: 'Circle', icon: <Circle className="h-4 w-4" strokeWidth={1.75} /> },
  { kind: 'ellipse', label: 'Ellipse', icon: <EllipseGlyph /> },
];

const MIRROR_AXES: Array<MirrorPlaneConfig['axis']> = ['x', 'y', 'z'];

export function TopBar({
  onOpenGallery,
  onOpenExport,
  onQuickSave,
  saveStatus,
}: TopBarProps) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const toastMessage = useGuratStore((s) => s.toastMessage);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const setStageOpen = useGuratStore((s) => s.setStageOpen);

  const headerRef = useRef<HTMLElement | null>(null);
  const [clipboardOpen, setClipboardOpen] = useState(false);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof document === 'undefined') return;
    const updateHeight = () => {
      const measured = Math.ceil(el.getBoundingClientRect().height);
      if (measured > 0) {
        document.documentElement.style.setProperty('--gurat-topbar-h', `${measured}px`);
      }
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!engine) return;
    return engine.events.on('strokeStart', () => {
      setClipboardOpen(false);
    });
  }, [engine]);

  useEffect(() => {
    if (openPopover !== 'none' && clipboardOpen) {
      setClipboardOpen(false);
    }
  }, [openPopover, clipboardOpen]);

  const isErase = snapshot.activeTool === 'erase';
  const isVacuum = snapshot.activeTool === 'vacuum';
  const isEraseGroupActive = isErase || isVacuum;

  const handleEraseClick = () => {
    if (!engine) return;
    if (isErase) {
      engine.setTool('vacuum');
    } else if (isVacuum) {
      engine.setTool('erase');
    } else {
      engine.setTool('erase');
    }
  };

  const handleShapeButtonClick = () => {
    if (!engine) return;
    if (snapshot.activeTool === 'shape') {
      togglePopover('shapes');
    } else {
      engine.setTool('shape');
      setOpenPopover('shapes');
    }
  };

  const handleCycleMirrorAxis = () => {
    if (!engine) return;
    const idx = MIRROR_AXES.indexOf(snapshot.mirror.axis);
    const nextAxis = MIRROR_AXES[(idx + 1) % MIRROR_AXES.length];
    engine.setMirror({ axis: nextAxis });
  };

  const handleToggleClipboard = () => {
    if (openPopover !== 'none') {
      setOpenPopover('none');
    }
    setClipboardOpen((prev) => !prev);
  };

  return (
    <>
      <header
        ref={headerRef}
        className="pointer-events-none fixed inset-x-0 top-0 z-40 flex flex-wrap items-start justify-between gap-2 p-3 sm:gap-3 sm:p-4"
      >
      {/* Top-left floating document + history pills */}
      <div className="pointer-events-none flex max-w-full flex-wrap items-center gap-2">
        <div className="studio-pill pointer-events-auto flex max-w-full items-center gap-1 rounded-full px-1.5 py-1">
          <button
            type="button"
            onClick={onOpenGallery}
            aria-label="Open project gallery"
            title="Projects & Gallery"
            className="studio-btn gap-2 px-3 text-[13px] font-semibold tracking-tight"
          >
            <Menu className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="hidden sm:inline">Gurat</span>
          </button>

          <span className="studio-divider-y" aria-hidden="true" />

          <div className="flex min-w-0 flex-col px-2">
            <span
              className="max-w-[96px] truncate text-[12.5px] font-medium leading-tight tracking-tight sm:max-w-[168px]"
              title={snapshot.projectName}
            >
              {snapshot.projectName}
            </span>
            {saveStatus ? (
              <span className="truncate text-[10px] leading-tight text-[var(--studio-fg-muted)]">
                {saveStatus}
              </span>
            ) : null}
          </div>

          <span className="studio-divider-y hidden sm:block" aria-hidden="true" />

          <button
            type="button"
            onClick={onQuickSave}
            aria-label="Save project"
            title="Save (Ctrl+S)"
            className="studio-btn"
          >
            <Save className="h-4 w-4" strokeWidth={1.65} />
          </button>

          <button
            type="button"
            onClick={onOpenExport}
            aria-label="Export"
            title="Export PNG / JPG / WebM / GLB"
            className="studio-btn"
          >
            <Download className="h-4 w-4" strokeWidth={1.65} />
          </button>
        </div>

        {/* Dedicated Undo / Redo quick-access pill */}
        <div
          role="group"
          aria-label="History"
          className="studio-pill pointer-events-auto flex items-center gap-0.5 rounded-full px-1 py-1"
        >
          <button
            type="button"
            disabled={!snapshot.canUndo}
            onClick={() => engine?.undo()}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="studio-btn shrink-0"
          >
            <Undo2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!snapshot.canRedo}
            onClick={() => engine?.redo()}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="studio-btn shrink-0"
          >
            <Redo2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Top-center floating focal length pill (wraps cleanly on narrow mobile) */}
      <div className="pointer-events-auto order-3 flex w-full justify-center md:order-none md:w-auto">
        <FocalLengthPill />
      </div>

      {/* Top-right floating tool pill bar */}
      <nav
        aria-label="Primary tools"
        className="pointer-events-auto relative flex max-w-full flex-wrap items-center justify-end gap-2"
      >
        <div className="studio-pill flex max-w-full flex-wrap items-center gap-0.5 rounded-3xl px-1.5 py-1 sm:rounded-full">
          {/* Draw */}
          <button
            type="button"
            onClick={() => engine?.setTool('draw')}
            aria-label="Draw"
            aria-pressed={snapshot.activeTool === 'draw'}
            title="Draw (B)"
            className={`studio-btn ${snapshot.activeTool === 'draw' ? 'studio-btn-active' : ''}`}
          >
            <PenTool className="h-4 w-4" strokeWidth={1.7} />
          </button>

          {/* Shape + anchored picker */}
          <div className="relative">
            <button
              type="button"
              onClick={handleShapeButtonClick}
              aria-label="Shape"
              aria-pressed={snapshot.activeTool === 'shape'}
              aria-expanded={openPopover === 'shapes'}
              title={`Draw Shape: ${snapshot.shapeKind}`}
              className={`studio-btn ${snapshot.activeTool === 'shape' ? 'studio-btn-active' : ''}`}
            >
              <Shapes className="h-4 w-4" strokeWidth={1.7} />
            </button>

            {openPopover === 'shapes' ? (
              <div
                role="menu"
                aria-label="Shape kinds"
                className="studio-popover absolute right-0 top-full mt-2.5 flex items-center gap-1 rounded-2xl p-1.5"
              >
                {SHAPE_OPTIONS.map((opt) => {
                  const active = snapshot.shapeKind === opt.kind;
                  return (
                    <button
                      key={opt.kind}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        engine?.setShapeKind(opt.kind);
                        engine?.setTool('shape');
                        setOpenPopover('none');
                      }}
                      aria-label={opt.label}
                      className={`studio-chip gap-1.5 whitespace-nowrap ${active ? 'studio-chip-active' : ''}`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Fill */}
          <button
            type="button"
            onClick={() => engine?.setTool('fill')}
            aria-label="Fill"
            aria-pressed={snapshot.activeTool === 'fill'}
            title="Fill (F)"
            className={`studio-btn ${snapshot.activeTool === 'fill' ? 'studio-btn-active' : ''}`}
          >
            <PaintBucket className="h-4 w-4" strokeWidth={1.7} />
          </button>

          <span className="studio-divider-y mx-0.5" aria-hidden="true" />

          {/* Erase / Vacuum (2nd tap toggles Vacuum) */}
          <button
            type="button"
            onClick={handleEraseClick}
            aria-label={isVacuum ? 'Erase (Vacuum mode)' : 'Erase'}
            aria-pressed={isEraseGroupActive}
            title={
              isVacuum
                ? 'Vacuum (V) - deletes whole strokes · Tap again for Erase'
                : 'Erase (E) · Tap again for Vacuum (V)'
            }
            className={`studio-btn relative gap-1.5 px-2.5 ${
              isEraseGroupActive ? 'studio-btn-active' : ''
            }`}
          >
            {isVacuum ? (
              <Wind className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Eraser className="h-4 w-4" strokeWidth={1.7} />
            )}
            {isVacuum ? (
              <span className="hidden text-[11px] font-medium tracking-tight md:inline">
                Vacuum
              </span>
            ) : null}
          </button>

          {/* Select */}
          <button
            type="button"
            onClick={() => engine?.setTool('select')}
            aria-label="Select"
            aria-pressed={snapshot.activeTool === 'select'}
            title="Select (S): click to pick or drag to multi-select"
            className={`studio-btn ${snapshot.activeTool === 'select' ? 'studio-btn-active' : ''}`}
          >
            <MousePointer2 className="h-4 w-4" strokeWidth={1.7} />
          </button>

          {/* Liquify */}
          <button
            type="button"
            onClick={() => engine?.setTool('liquify')}
            aria-label="Liquify"
            aria-pressed={snapshot.activeTool === 'liquify'}
            title="Liquify (L)"
            className={`studio-btn ${snapshot.activeTool === 'liquify' ? 'studio-btn-active' : ''}`}
          >
            <Waves className="h-4 w-4" strokeWidth={1.7} />
          </button>

          <span className="studio-divider-y mx-0.5" aria-hidden="true" />

          {/* Live Mirror + subtle axis pill when enabled */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => engine?.setMirror({ enabled: !snapshot.mirror.enabled })}
              aria-label="Mirror"
              aria-pressed={snapshot.mirror.enabled}
              title={`Live Mirror (M) · ${snapshot.mirror.axis.toUpperCase()} plane`}
              className={`studio-btn ${snapshot.mirror.enabled ? 'studio-btn-active' : ''}`}
            >
              <FlipHorizontal2 className="h-4 w-4" strokeWidth={1.7} />
            </button>
            {snapshot.mirror.enabled ? (
              <button
                type="button"
                onClick={handleCycleMirrorAxis}
                aria-label={`Mirror axis ${snapshot.mirror.axis.toUpperCase()}`}
                title="Cycle mirror plane axis"
                className="studio-btn px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--studio-accent)]"
              >
                {snapshot.mirror.axis}
              </button>
            ) : null}
          </div>

          {/* Clipboard */}
          <div className="relative">
            <button
              type="button"
              onClick={handleToggleClipboard}
              aria-label="Clipboard"
              aria-expanded={clipboardOpen}
              title="Clipboard (Copy / Paste / Duplicate)"
              className={`studio-btn ${clipboardOpen ? 'studio-btn-active' : ''}`}
            >
              <Clipboard className="h-4 w-4" strokeWidth={1.7} />
            </button>

            {clipboardOpen ? (
              <div
                role="menu"
                aria-label="Clipboard actions"
                className="studio-popover absolute right-0 top-full mt-2.5 flex min-w-[164px] flex-col gap-1 rounded-2xl p-1.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={snapshot.selectedStrokeIds.length === 0}
                  onClick={() => {
                    engine?.copySelected();
                    setClipboardOpen(false);
                  }}
                  className="studio-chip w-full justify-start gap-2 disabled:opacity-35"
                >
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={snapshot.clipboardCount === 0}
                  onClick={() => {
                    engine?.pasteClipboard();
                    setClipboardOpen(false);
                  }}
                  className="studio-chip w-full justify-start gap-2 disabled:opacity-35"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>
                    Paste{snapshot.clipboardCount > 0 ? ` (${snapshot.clipboardCount})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={
                    snapshot.selectedStrokeIds.length === 0 &&
                    snapshot.selectedFillIds.length === 0 &&
                    snapshot.selectedGuideId === null
                  }
                  onClick={() => {
                    engine?.duplicateSelected();
                    setClipboardOpen(false);
                  }}
                  className="studio-chip w-full justify-start gap-2 disabled:opacity-35"
                >
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>Duplicate</span>
                </button>
              </div>
            ) : null}
          </div>

          <span className="studio-divider-y mx-0.5" aria-hidden="true" />

          {/* Context Fade toggle */}
          <button
            type="button"
            onClick={() => engine?.setContextFade(!snapshot.contextFadeEnabled)}
            aria-label="Context Fade"
            aria-pressed={snapshot.contextFadeEnabled}
            title="Context Fade (C) - dim surrounding canvases & layers"
            className={`studio-btn ${snapshot.contextFadeEnabled ? 'studio-btn-active' : ''}`}
          >
            <Contrast className="h-4 w-4" strokeWidth={1.7} />
          </button>

          {/* Stage Drawer toggle */}
          <button
            type="button"
            onClick={() => setStageOpen(!stageOpen)}
            aria-label="Stage"
            aria-pressed={stageOpen}
            title="Stage (Groups, Resources & Back)"
            className={`studio-btn ${stageOpen ? 'studio-btn-active' : ''}`}
          >
            <Layers className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      </nav>
      </header>

      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-[calc(var(--gurat-topbar-h,68px)+10px)] z-[60] max-w-[calc(100vw-24px)] -translate-x-1/2 px-2"
        >
          <div className="studio-toast truncate rounded-full px-3.5 py-1.5 text-[12px] font-medium tracking-tight">
            {toastMessage}
          </div>
        </div>
      ) : null}
    </>
  );
}
