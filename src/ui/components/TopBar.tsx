import { useEffect, useId, useRef, useState } from 'react';
import type { NodeAction } from '../../engine/vector/PathOperations';
import {
  Aperture,
  Spline,
  Circle,
  Clapperboard,
  ClipboardPaste,
  Contrast,
  Copy,
  Crosshair,
  Download,
  Eraser,
  Film,
  FlipHorizontal2,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  Lock,
  Magnet,
  Menu,
  Mic,
  MicOff,
  Minus,
  Moon,
  MoreVertical,
  MousePointer2,
  Orbit,
  PaintBucket,
  Pencil,
  PenTool,
  Pipette,
  Redo2,
  Ruler,
  Save,
  Settings,
  Shapes,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Undo2,
  UploadCloud,
  User,
  Users,
  Waves,
  Wind,
} from 'lucide-react';
import type { MirrorPlaneConfig, ShapeKind } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';
import { studios, type StudioId } from '../../engine/core/StudioController';
import { CURRENT_VERSION } from '../../data/releases';
import { useI18n } from '../../i18n';
import { GuratLogo } from './GuratLogo';

export interface TopBarProps {
  onOpenComic?: () => void;
  onOpenGallery(): void;
  onOpenExport(): void;
  onQuickSave(): void;
  onImportExternalAsset?: () => void;
  saveStatus?: string;
  onToggleVoiceMute?: () => void;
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
  { kind: 'rectangle', label: 'Rectangle', icon: <Square className="h-4 w-4" strokeWidth={1.75} /> },
  { kind: 'circle', label: 'Circle', icon: <Circle className="h-4 w-4" strokeWidth={1.75} /> },
  { kind: 'ellipse', label: 'Ellipse', icon: <EllipseGlyph /> },
];

const MIRROR_AXES: Array<MirrorPlaneConfig['axis']> = ['x', 'y', 'z'];
const RADIAL_COUNTS = [3, 4, 6, 8, 12] as const;
const LENS_PRESETS = [24, 35, 50, 85, 120] as const;

export function TopBar({
  onOpenComic,
  onOpenGallery,
  onOpenExport,
  onQuickSave,
  onImportExternalAsset,
  saveStatus,
  onToggleVoiceMute,
}: TopBarProps) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const studio = snapshot.activeStudio ?? 'draw';
  const [paintPreview, setPaintPreview] = useState<{image:string;apply:()=>void}>();
  const paintDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (paintPreview) paintDialog.current?.showModal();
  }, [paintPreview]);
  const pixel = snapshot.pixelTool ?? 'smudge';
  const openPopover = useGuratStore((s) => s.openPopover);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const theme = useGuratStore((s) => s.theme);
  const handedness = useGuratStore((s) => s.handedness);
  const bookmarksOpen = useGuratStore((s) => s.bookmarksOpen);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const referenceBoardOpen = useGuratStore((s) => s.referenceBoardOpen);
  const toastMessage = useGuratStore((s) => s.toastMessage);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);
  const setStageOpen = useGuratStore((s) => s.setStageOpen);
  const toggleTheme = useGuratStore((s) => s.toggleTheme);
  const toggleBookmarks = useGuratStore((s) => s.toggleBookmarks);
  const toggleTimeline = useGuratStore((s) => s.toggleTimeline);
  const toggleReferenceBoard = useGuratStore((s) => s.toggleReferenceBoard);
  const openStudioHub = useGuratStore((s) => s.openStudioHub);
  const openSettings = useGuratStore((s) => s.openSettings);
  const currentUser = useGuratStore((s) => s.currentUser);
  const openCommunity = useGuratStore((s) => s.openCommunity);
  const openPublishModal = useGuratStore((s) => s.openPublishModal);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);
  const pwaInstallAvailable = useGuratStore((s) => s.pwaInstallAvailable);
  const triggerPwaInstall = useGuratStore((s) => s.triggerPwaInstall);
  const collabState = useGuratStore((s) => s.collabState);
  const collabVoiceState = useGuratStore((s) => s.collabVoiceState);
  const collabModalOpen = useGuratStore((s) => s.collabModalOpen);
  const collabDrawerOpen = useGuratStore((s) => s.collabDrawerOpen);
  const setCollabModalOpen = useGuratStore((s) => s.setCollabModalOpen);
  const toggleCollabDrawer = useGuratStore((s) => s.toggleCollabDrawer);
  const availableUpdateManifest = useGuratStore((s) => s.availableUpdateManifest);
  const openReleaseModal = useGuratStore((s) => s.openReleaseModal);
  const aiDrawerOpen = useGuratStore((s) => s.aiDrawerOpen);
  const toggleAiDrawer = useGuratStore((s) => s.toggleAiDrawer);
  const aiRunning = useGuratStore((s) => s.aiRunning);
  const mcpBridgeStatus = useGuratStore((s) => s.mcpBridgeStatus);
  const { t } = useI18n();

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const headerRef = useRef<HTMLElement | null>(null);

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

  const isTopBarMenuOpen =
    openPopover === 'app-menu' || openPopover === 'more-menu' || openPopover === 'shapes';

  useEffect(() => {
    if (!isTopBarMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const header = headerRef.current;
      if (header && !header.contains(e.target as Node)) {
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
  }, [isTopBarMenuOpen, setOpenPopover]);

  const isErase = snapshot.activeTool === 'erase';
  const isVacuum = snapshot.activeTool === 'vacuum';
  const isEraseGroupActive = isErase || isVacuum;
  const isCollabActive =
    collabState.status === 'connected' ||
    collabState.status === 'connecting' ||
    collabState.status === 'reconnecting';
  const showQuickVoiceMute =
    (collabState.status === 'connected' || collabState.status === 'reconnecting') &&
    collabVoiceState.joined;
  const collabParticipantCount = collabState.peers.length + 1;
  const roundedMm = Math.round(Math.max(18, Math.min(120, snapshot.focalLengthMm)));
  const canDuplicate =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedGuideId !== null;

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

  return (
    <>
      <header
        ref={headerRef}
        className={`pointer-events-none fixed inset-x-0 top-0 z-40 flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 sm:gap-2 sm:p-3 md:flex-nowrap md:items-start md:gap-3 md:p-4 ${
          isLeftHanded ? 'md:flex-row-reverse' : ''
        }`}
      >
        {/* Row 1 Left (Desktop Right in Kidal): App Menu + History */}
        <div
          className={`pointer-events-none order-1 flex min-w-0 items-center gap-1 sm:gap-2 ${
            isLeftHanded ? 'md:flex-row-reverse' : ''
          }`}
        >
          {/* App Menu (Hamburger) + Project Name + Save status */}
          <div className="relative min-w-0 pointer-events-auto">
            <div className="studio-pill flex max-w-full items-center gap-0.5 rounded-full px-1 py-1 sm:gap-1 sm:px-1.5">
              <button
                type="button"
                onClick={() => togglePopover('app-menu')}
                aria-label="App Menu"
                aria-expanded={openPopover === 'app-menu'}
                aria-haspopup="menu"
                title={
                  availableUpdateManifest
                    ? `Menu (Update v${availableUpdateManifest.latestVersion} available)`
                    : 'Menu (Projects, Save, Export, Settings)'
                }
                className={`studio-btn relative shrink-0 ${
                  openPopover === 'app-menu' ? 'studio-btn-active' : ''
                }`}
              >
                <Menu className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                {availableUpdateManifest ? (
                  <span
                    aria-hidden="true"
                    data-testid="app-menu-update-dot"
                    className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--studio-accent)] ring-2 ring-[var(--studio-surface-elevated)]"
                  />
                ) : null}
              </button>

              <span className="studio-divider-y hidden sm:block" aria-hidden="true" />

              <button
                type="button"
                onClick={onOpenGallery}
                aria-label={`${snapshot.projectName} (Open Projects)`}
                title={`${snapshot.projectName} (Open Projects)`}
                className="flex min-h-10 min-w-10 items-center gap-2 rounded-full px-1 text-left transition-colors hover:bg-[var(--studio-hover)] sm:pl-1.5 sm:pr-2.5"
              >
                <GuratLogo size={30} alt="Gurat logo" />
                <span className="hidden min-w-0 flex-col justify-center sm:flex">
                  <span className="max-w-[120px] truncate text-[12.5px] font-semibold leading-tight tracking-tight lg:max-w-[152px]">
                    {snapshot.projectName}
                  </span>
                  {saveStatus ? (
                    <span className="max-w-[120px] truncate text-[11px] leading-tight text-[var(--studio-fg-muted)] lg:max-w-[152px]">
                      {saveStatus}
                    </span>
                  ) : null}
                </span>
              </button>
            </div>

            {openPopover === 'app-menu' ? (
              <div
                role="menu"
                aria-label="App menu"
                className={`studio-popover absolute top-full z-50 mt-2.5 flex min-w-[232px] flex-col gap-1 rounded-2xl p-1.5 ${
                  isLeftHanded ? 'left-0 md:left-auto md:right-0' : 'left-0'
                }`}
              >
                <div className="flex items-center gap-2.5 px-2.5 py-1.5">
                  <GuratLogo size={32} alt="" />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold leading-tight tracking-tight">
                      Gurat
                    </div>
                    <div className="truncate text-[11px] leading-tight text-[var(--studio-fg-muted)]">
                      3D Sketch Studio
                    </div>
                  </div>
                </div>
                <div className="studio-divider-x my-0.5" aria-hidden="true" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    onOpenGallery();
                  }}
                  className="studio-chip w-full justify-start gap-2.5 px-3"
                >
                  <FolderOpen className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Projects &amp; Templates</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    onQuickSave();
                  }}
                  className="studio-chip w-full justify-between gap-2 px-3"
                >
                  <span className="flex items-center gap-2.5">
                    <Save className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Save Sketch</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-[var(--studio-fg-muted)]">
                    Ctrl+S
                  </kbd>
                </button>
                {onImportExternalAsset ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenPopover('none');
                      onImportExternalAsset();
                    }}
                    className="studio-chip w-full justify-start gap-2.5 px-3"
                  >
                    <UploadCloud className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Import Krita / CSP / Procreate / PSD / SVG</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    onOpenExport();
                  }}
                  className="studio-chip w-full justify-start gap-2.5 px-3"
                >
                  <Download className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Export PNG / Video / 3D / ORA / SVG</span>
                </button>

                <div className="studio-divider-x my-0.5" aria-hidden="true" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    openCommunity('artworks');
                  }}
                  className="studio-chip w-full justify-start gap-2.5 px-3"
                >
                  <Globe className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Community Hub</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    openPublishModal('artwork');
                  }}
                  className="studio-chip w-full justify-start gap-2.5 px-3"
                >
                  <UploadCloud className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Publish to Community</span>
                </button>

                <div className="studio-divider-x my-0.5" aria-hidden="true" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    openSettings('workspace');
                  }}
                  className="studio-chip w-full justify-between gap-2 px-3"
                >
                  <span className="flex items-center gap-2.5">
                    <Settings className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Settings</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-[var(--studio-fg-muted)]">
                    Ctrl+,
                  </kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover('none');
                    openReleaseModal(availableUpdateManifest ? 'live-update' : 'whats-new');
                  }}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    availableUpdateManifest ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Sparkles className="h-4 w-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                    <span>{availableUpdateManifest ? 'Update Available' : "What's New"}</span>
                  </span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      availableUpdateManifest
                        ? 'text-[var(--studio-active-fg)]/80'
                        : 'text-[var(--studio-fg-muted)]'
                    }`}
                  >
                    v{availableUpdateManifest ? availableUpdateManifest.latestVersion : CURRENT_VERSION}
                  </span>
                </button>
                {pwaInstallAvailable ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenPopover('none');
                      void triggerPwaInstall();
                    }}
                    className="studio-chip studio-chip-active min-h-10 w-full justify-start gap-2.5 px-3"
                  >
                    <Smartphone className="h-4 w-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                    <span>Install App (Offline PWA)</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Always-visible History pill */}
          <div
            role="group"
            aria-label="History"
            className="studio-pill pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-full px-1 py-1"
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

        {/* Row 2 Centered (Desktop beside History): Primary Tools */}
        <nav
          aria-label="Primary tools"
          className={`pointer-events-none order-3 flex w-full justify-center md:order-2 md:w-auto md:justify-start ${
            isLeftHanded ? 'md:ml-auto' : 'md:mr-auto'
          }`}
        >
          <div className="studio-pill pointer-events-auto flex max-w-full items-center gap-0.5 rounded-full px-1.5 py-1">
              <select
                aria-label="Studio"
                disabled={!!snapshot.penNodeCount}
                value={studio}
                onChange={event => {
                  if (engine?.switchStudio(event.target.value as StudioId)) setOpenPopover('none');
                }}
                className="min-h-10 min-w-0 cursor-pointer rounded-full bg-transparent px-1 text-xs font-medium text-[var(--studio-fg)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
              >
                {Object.entries(studios).map(([id, item]) => (
                  <option key={id} value={id} className="bg-[var(--studio-surface)]">{item.label}</option>
                ))}
              </select>
              {snapshot.penNodeCount ? (
                <>
                  <button type="button" className="studio-chip min-h-10 px-2"
                    onClick={() => engine?.finishPenPath()} disabled={snapshot.penNodeCount < 2}
                    title="Finish path (Enter)">Finish</button>
                  <button type="button" className="studio-chip min-h-10 px-2"
                    onClick={() => engine?.finishPenPath(true)} disabled={snapshot.penNodeCount < 3}
                    title="Connect the last point to the first">Close path</button>
                  <button type="button" className="studio-chip min-h-10 px-2"
                    onClick={() => engine?.cancelPenPath()} title="Cancel path (Esc)">Cancel</button>
                </>
              ) : studio === 'pixel' ? (
                <>
                  <select aria-label="Pixel tool" className="studio-chip min-h-10 max-w-32 px-1 [field-sizing:content]"
                    value={snapshot.activeTool === 'retouch' ? pixel : snapshot.activeTool}
                    onChange={e => {
                      const value = e.target.value;
                      if (value === 'select' || value === 'draw' || value === 'eyedropper' ||
                        value === 'fill' || value === 'liquify' || value === 'erase') engine?.setTool(value);
                      else engine?.configurePixels(value as typeof pixel);
                    }}>
                    <optgroup label="Surface">
                      <option value="smudge">Smudge</option>
                      <option value="blur">Blur</option>
                      <option value="mixer">Paint mixer</option>
                      <option value="healing">Healing</option>
                      <option value="clone">Clone</option>
                      <option value="eraser">Pixel eraser</option>
                      <option value="replace">Replace color</option>
                      <option value="dodge">Dodge</option>
                      <option value="burn">Burn</option>
                      <option value="sharpen">Sharpen</option>
                      <option value="sponge">Sponge</option>
                    </optgroup>
                    <optgroup label="Stroke">
                      <option value="draw">Draw</option>
                      <option value="select">Select</option>
                      <option value="eyedropper">Eyedropper</option>
                      <option value="liquify">Liquify</option>
                      <option value="fill">Fill</option>
                      <option value="erase">Erase stroke</option>
                    </optgroup>
                  </select>
                  {snapshot.activeTool === 'retouch' && <>
                    {(pixel === 'clone' || pixel === 'healing') &&
                      <button type="button" aria-label={snapshot.pickingPixelSource ? 'Tap source' : 'Pick source'}
                        title={snapshot.pickingPixelSource ? 'Tap the source area' : 'Pick source'}
                        className={`studio-btn shrink-0 ${snapshot.pickingPixelSource ? 'studio-btn-active' : ''}`} aria-pressed={!!snapshot.pickingPixelSource}
                        onClick={() => engine?.configurePixels(pixel, {source: !snapshot.pickingPixelSource})}>
                        <Pipette className="h-4 w-4" strokeWidth={1.7} />
                      </button>}
                    <select aria-label="Paint scope" className="studio-chip min-h-10 max-w-32 px-1 [field-sizing:content]"
                      value={snapshot.pixelPlane ? 4 : Number(!!snapshot.pixelVolume) + 2 * Number(!!snapshot.pixelSelectedOnly)}
                      onChange={e => engine?.configurePixels(pixel, {plane: e.target.value === '4', selected: [2,3].includes(+e.target.value), volume: !!(+e.target.value % 2)})}>
                      <option value="0">Surface</option>
                      <option value="1">Volume</option>
                      <option value="2">Selected face</option>
                      <option value="3">Selected 3D</option>
                      <option value="4" disabled={!snapshot.activeCanvasId}>Plane</option>
                    </select>
                  </>}
                </>
              ) : studio === 'comic' ? (
                <>
                <button type="button" className="studio-chip min-h-10 px-3" onClick={onOpenComic}>
                  Comic pages
                </button>
                <button
                  type="button"
                  className="studio-chip min-h-10 px-3"
                  onClick={() => useGuratStore.getState().openStudioHub('storyboard')}
                >
                  <Film className="h-4 w-4" aria-hidden="true" />
                  Storyboard
                </button>
                </>
              ) : (
              <>
              {!(studio === 'vector' && snapshot.editingCurveStrokeId) && <>
              {studio === 'vector' && (
                <button type="button" aria-label="Pen" title="Pen (P). Click to add points, drag to bend."
                  onClick={() => engine?.setTool('pen')}
                  aria-pressed={snapshot.activeTool === 'pen'}
                  className={`studio-btn ${snapshot.activeTool === 'pen' ? 'studio-btn-active' : ''}`}>
                  <PenTool className="h-4 w-4" strokeWidth={1.7} />
                </button>
              )}
              <button
                type="button"
                onClick={() => engine?.setTool('draw')}
                aria-label={studio === 'vector' ? 'Pencil' : 'Draw'}
                aria-pressed={snapshot.activeTool === 'draw'}
                title={studio === 'vector' ? 'Pencil (N)' : 'Draw (B)'}
                className={`studio-btn ${snapshot.activeTool === 'draw' ? 'studio-btn-active' : ''}`}
              >
                {studio === 'vector' ? <Pencil className="h-4 w-4" strokeWidth={1.7} /> :
                  <PenTool className="h-4 w-4" strokeWidth={1.7} />}
              </button>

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
                    className={`studio-popover absolute top-full z-50 mt-2.5 flex items-center gap-1 rounded-2xl p-1.5 ${
                      isLeftHanded ? 'left-0 md:left-auto md:right-0' : 'left-0'
                    }`}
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
                          className={`studio-chip gap-1.5 whitespace-nowrap ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => engine?.setTool('fill')}
                aria-label="Fill"
                aria-pressed={snapshot.activeTool === 'fill'}
                title="Fill (F): Click inside a closed shape to fill, or drag to draw a filled area"
                className={`studio-btn ${snapshot.activeTool === 'fill' ? 'studio-btn-active' : ''}`}
              >
                <PaintBucket className="h-4 w-4" strokeWidth={1.7} />
              </button>

              <span className="studio-divider-y mx-0.5" aria-hidden="true" />

              <button
                type="button"
                onClick={studio === 'draw' ? handleEraseClick : () => engine?.setTool('erase')}
                aria-label={isVacuum ? 'Erase (Vacuum mode)' : 'Erase'}
                aria-pressed={isEraseGroupActive}
                title={
                  studio !== 'draw' ? 'Erase (E)' : isVacuum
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

              <button
                type="button"
                onClick={() => engine?.setTool('select')}
                aria-label="Select"
                aria-pressed={snapshot.activeTool === 'select'}
                title={studio === 'vector' ? 'Select (V)' : 'Select (S)'}
                className={`studio-btn ${snapshot.activeTool === 'select' ? 'studio-btn-active' : ''}`}
              >
                <MousePointer2 className="h-4 w-4" strokeWidth={1.7} />
              </button>

              </>}
              {studio === 'vector' && snapshot.activeTool === 'select' && snapshot.selectedStrokeIds.length === 1 && (
                <>
                {snapshot.editingCurveStrokeId && (
                  <select className="studio-chip min-h-10 max-w-24" aria-label="Node actions" value=""
                    onChange={e => setPaintPreview(engine?.editVectorNode(e.target.value as NodeAction))}>
                    <option value="" disabled>Node {(snapshot.vectorNodeIndex ?? 0) + 1}</option>
                    <option value="smooth">Smooth</option>
                    <option value="corner">Corner</option>
                    <option value="wider">Wider</option>
                    <option value="narrower">Narrower</option>
                    <option value="insert">Insert midpoint</option>
                    <option value="knife">Cut at midpoint</option>
                  </select>
                )}
                {paintPreview && (
                  <dialog ref={paintDialog} aria-label="Surface paint preview"
                    onClose={() => setPaintPreview(undefined)}
                    onKeyDown={e => e.stopPropagation()}
                    className="m-auto w-[min(92vw,720px)] rounded-xl bg-[var(--studio-canvas)] p-4 text-[var(--studio-fg)] backdrop:bg-black/40">
                    <h2 className="mb-3 font-medium">Preview surface paint</h2>
                    <img className="max-h-[60vh] w-full object-contain" src={paintPreview.image} alt="Paint mapped onto the edited curve" />
                    <form method="dialog" className="mt-3 flex justify-end gap-2">
                      <button className="studio-chip min-h-10 px-4">Cancel</button>
                      <button type="button" className="studio-chip studio-chip-active min-h-10 px-4"
                        onClick={() => { paintDialog.current?.close(); setPaintPreview(undefined); paintPreview.apply(); }}>
                        Apply
                      </button>
                    </form>
                  </dialog>
                )}
                <button type="button" aria-label="Edit nodes" title="Edit nodes (A)"
                  aria-pressed={!!snapshot.editingCurveStrokeId}
                  onClick={() => engine?.setCurveEditMode(!snapshot.editingCurveStrokeId)}
                  className={`studio-btn ${snapshot.editingCurveStrokeId ? 'studio-btn-active' : ''}`}>
                  <Spline className="h-4 w-4" strokeWidth={1.7} />
                </button>
                </>
              )}
              {studio !== 'vector' && <button
                type="button"
                onClick={() => engine?.setTool('liquify')}
                aria-label="Liquify"
                aria-pressed={snapshot.activeTool === 'liquify'}
                title="Liquify (L)"
                className={`studio-btn ${snapshot.activeTool === 'liquify' ? 'studio-btn-active' : ''}`}
              >
                <Waves className="h-4 w-4" strokeWidth={1.7} />
              </button>}
              </>
              )}
            </div>
        </nav>

        {/* Row 1 Right (Desktop Far Left in Kidal): Theme quick toggle + Stage + More overflow */}
        <div
          className={`pointer-events-auto relative order-2 flex shrink-0 items-center md:order-3 ${
            isLeftHanded ? 'md:justify-start' : 'justify-end'
          }`}
        >
          <div className="studio-pill flex items-center gap-0.5 rounded-full px-1 py-1 sm:px-1.5">
            <button
              type="button"
              onClick={() => openCommunity('artworks')}
              aria-label="Community"
              title="Community Hub"
              className="studio-btn shrink-0"
            >
              <Globe className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentUser) {
                  openCommunity('dashboard');
                } else {
                  openAuthModal('login');
                }
              }}
              aria-label="Account"
              title={
                currentUser
                  ? `@${currentUser.username} (My Studio)`
                  : 'Sign In / Account'
              }
              className="studio-btn shrink-0"
            >
              {currentUser ? (
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--studio-active-bg)] text-[11px] font-semibold text-[var(--studio-active-fg)]"
                >
                  {(currentUser.displayName.trim().charAt(0) || currentUser.username.charAt(0) || 'A').toUpperCase()}
                </span>
              ) : (
                <User className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to Light Studio' : 'Switch to Dark Studio'}
              title={theme === 'dark' ? 'Switch to Light Studio' : 'Switch to Dark Studio'}
              className="studio-btn shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={toggleReferenceBoard}
              aria-label="Reference Board"
              aria-pressed={referenceBoardOpen}
              title="Reference & Texture Board (upload photos, sample colors, pour 3D fill textures)"
              className={`studio-btn hidden shrink-0 gap-1.5 md:inline-flex xl:px-2.5 ${
                referenceBoardOpen || snapshot.activeFillTexture ? 'studio-btn-active' : ''
              }`}
            >
              <ImageIcon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              <span className="hidden text-[11.5px] font-medium tracking-tight xl:inline">
                Refs
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTimeline}
              aria-label="Timeline"
              aria-pressed={timelineOpen || snapshot.animation.enabled}
              title="Animation Timeline (Alt+A)"
              className={`studio-btn hidden shrink-0 gap-1.5 md:inline-flex xl:px-2.5 ${
                timelineOpen || snapshot.animation.enabled ? 'studio-btn-active' : ''
              }`}
            >
              <Clapperboard className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              <span className="hidden text-[11.5px] font-medium tracking-tight xl:inline">
                Animate
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStageOpen(!stageOpen)}
              aria-label="Stage"
              aria-pressed={stageOpen}
              title="Stage (Groups, 3D Resources & Backdrop)"
              className={`studio-btn shrink-0 gap-1.5 lg:px-2.5 ${stageOpen ? 'studio-btn-active' : ''}`}
            >
              <Layers className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              <span className="hidden text-[11.5px] font-medium tracking-tight lg:inline">
                Stage
              </span>
            </button>

            <button
              type="button"
              onClick={toggleAiDrawer}
              aria-label={t('ai.topbar.label')}
              aria-pressed={aiDrawerOpen}
              title={t('ai.topbar.title')}
              className={`studio-btn relative min-h-10 shrink-0 gap-1.5 lg:px-2.5 ${
                aiDrawerOpen ? 'studio-btn-active' : ''
              }`}
            >
              <PenTool className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden text-[11.5px] font-medium tracking-tight lg:inline">
                {t('ai.topbar.label')}
              </span>
              {aiRunning || mcpBridgeStatus === 'connected' || mcpBridgeStatus === 'connecting' ? (
                <span
                  data-testid="ai-bridge-status-dot"
                  aria-hidden="true"
                  className={`absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[var(--studio-surface-elevated)] ${
                    aiRunning
                      ? 'bg-[var(--studio-accent)]'
                      : mcpBridgeStatus === 'connected'
                        ? 'bg-[var(--studio-success)]'
                        : 'bg-[var(--studio-warning)]'
                  }`}
                />
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isCollabActive) {
                  toggleCollabDrawer();
                } else {
                  setCollabModalOpen(!collabModalOpen);
                }
              }}
              aria-label="Live Collaboration"
              aria-expanded={isCollabActive ? collabDrawerOpen : collabModalOpen}
              title={
                isCollabActive
                  ? collabState.status === 'connected'
                    ? `Live session (${collabParticipantCount} online)`
                    : collabState.status === 'reconnecting'
                      ? 'Reconnecting to live session...'
                      : 'Connecting to live session...'
                  : 'Collaborate live via share link'
              }
              className={`studio-btn relative shrink-0 ${
                isCollabActive
                  ? collabDrawerOpen
                    ? 'studio-btn-active gap-1.5 px-2.5'
                    : 'gap-1.5 border border-[var(--studio-success-border)] bg-[var(--studio-success-bg)] px-2.5 text-[var(--studio-fg)] hover:opacity-90'
                  : collabModalOpen
                    ? 'studio-btn-active'
                    : ''
              }`}
            >
              {isCollabActive ? (
                <>
                  <span
                    className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center"
                    aria-hidden="true"
                  >
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--studio-success)] opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--studio-success)]" />
                  </span>
                  <span className="text-[11.5px] font-semibold tabular-nums leading-none">
                    {collabParticipantCount}
                  </span>
                  {collabState.unreadChatCount > 0 ? (
                    <>
                      <span
                        data-testid="collab-unread-dot"
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full bg-[var(--studio-accent)] ring-2 ring-[var(--studio-surface-elevated)]"
                      />
                      <span className="sr-only">
                        {collabState.unreadChatCount} unread messages
                      </span>
                    </>
                  ) : null}
                </>
              ) : (
                <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            {showQuickVoiceMute ? (
              <button
                type="button"
                onClick={() => onToggleVoiceMute?.()}
                aria-label={collabVoiceState.selfMuted ? 'Unmute microphone' : 'Mute microphone'}
                aria-pressed={collabVoiceState.selfMuted}
                title={collabVoiceState.selfMuted ? 'Unmute mic' : 'Mute mic'}
                className={`studio-btn h-10 w-10 min-h-10 shrink-0 ${
                  collabVoiceState.selfMuted
                    ? 'bg-[var(--studio-danger-bg)] text-[var(--studio-danger)] hover:bg-[var(--studio-danger-bg)]'
                    : `border border-[var(--studio-success-border)] bg-[var(--studio-success-bg)] text-[var(--studio-fg)] hover:opacity-90 ${
                        collabVoiceState.selfSpeaking ? 'ring-2 ring-[var(--studio-success)]' : ''
                      }`
                }`}
              >
                {collabVoiceState.selfMuted ? (
                  <MicOff
                    className="h-4 w-4 shrink-0 text-[var(--studio-danger)]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                ) : (
                  <Mic className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => togglePopover('more-menu')}
              aria-label="More actions"
              aria-expanded={openPopover === 'more-menu'}
              aria-haspopup="dialog"
              title="More workspace options"
              className={`studio-btn shrink-0 ${
                openPopover === 'more-menu' ? 'studio-btn-active' : ''
              }`}
            >
              <MoreVertical className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>

          {openPopover === 'more-menu' ? (
            <div
              role="dialog"
              aria-label="More workspace options"
              className={`studio-popover studio-scrollbar absolute top-full z-50 mt-2.5 flex max-h-[calc(100vh-88px)] w-[min(284px,calc(100vw-24px))] flex-col gap-2.5 overflow-y-auto rounded-[22px] p-3 ${
                isLeftHanded ? 'right-0 md:left-0 md:right-auto' : 'right-0'
              }`}
            >
              {/* Focal Length */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label
                    htmlFor={`${idPrefix}-more-lens`}
                    className="flex items-center gap-1.5 font-medium"
                  >
                    <Aperture className="h-3.5 w-3.5 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                    <span>Focal Length</span>
                  </label>
                  <span className="font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                    {roundedMm}mm
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {LENS_PRESETS.map((mm) => {
                    const active = Math.abs(roundedMm - mm) <= 1;
                    return (
                      <button
                        key={mm}
                        type="button"
                        onClick={() => engine?.setFocalLengthMm(mm)}
                        aria-pressed={active}
                        className={`studio-chip min-w-0 px-1 text-[10.5px] tabular-nums ${
                          active ? 'studio-chip-active' : ''
                        }`}
                      >
                        {mm}
                      </button>
                    );
                  })}
                </div>
                <input
                  id={`${idPrefix}-more-lens`}
                  type="range"
                  aria-label="Focal Length slider"
                  min={18}
                  max={120}
                  step={1}
                  value={roundedMm}
                  onChange={(e) => engine?.setFocalLengthMm(Number(e.target.value))}
                  className="studio-slider w-full"
                />
                <div
                  role="group"
                  aria-label="Camera projection"
                  className="grid grid-cols-2 gap-1 pt-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={snapshot.cameraProjection === 'perspective'}
                    onClick={() => {
                      if (snapshot.cameraProjection !== 'perspective') {
                        engine?.toggleCameraProjection();
                      }
                    }}
                    className={`studio-chip px-2 text-[11px] ${
                      snapshot.cameraProjection === 'perspective'
                        ? 'studio-chip-active'
                        : ''
                    }`}
                  >
                    Perspective
                  </button>
                  <button
                    type="button"
                    aria-pressed={snapshot.cameraProjection === 'orthographic'}
                    onClick={() => {
                      if (snapshot.cameraProjection !== 'orthographic') {
                        engine?.toggleCameraProjection();
                      }
                    }}
                    className={`studio-chip px-2 text-[11px] ${
                      snapshot.cameraProjection === 'orthographic'
                        ? 'studio-chip-active'
                        : ''
                    }`}
                  >
                    Ortho
                  </button>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Mirror Symmetry */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => engine?.setMirror({ enabled: !snapshot.mirror.enabled })}
                    aria-label="Mirror"
                    aria-pressed={snapshot.mirror.enabled}
                    className={`studio-chip flex-1 justify-start gap-2 px-2.5 ${
                      snapshot.mirror.enabled ? 'studio-chip-active' : ''
                    }`}
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Mirror Symmetry</span>
                  </button>
                </div>
                <div role="group" aria-label="Mirror axis" className="grid grid-cols-3 gap-1">
                  {MIRROR_AXES.map((axis) => (
                    <button
                      key={axis}
                      type="button"
                      onClick={() => engine?.setMirror({ axis })}
                      aria-label={`Mirror axis ${axis.toUpperCase()}`}
                      aria-pressed={snapshot.mirror.axis === axis}
                      className={`studio-chip px-2 uppercase ${
                        snapshot.mirror.axis === axis ? 'studio-chip-active' : ''
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Radial Symmetry */}
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    engine?.setRadialSymmetry({
                      enabled: !snapshot.radialSymmetry.enabled,
                    })
                  }
                  aria-label="Radial Symmetry"
                  aria-pressed={snapshot.radialSymmetry.enabled}
                  className={`studio-chip w-full justify-start gap-2 px-2.5 ${
                    snapshot.radialSymmetry.enabled ? 'studio-chip-active' : ''
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Radial Symmetry</span>
                </button>
                <div
                  role="group"
                  aria-label="Radial symmetry count"
                  className="grid grid-cols-5 gap-1"
                >
                  {RADIAL_COUNTS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      aria-label={`Radial count ${count}`}
                      aria-pressed={snapshot.radialSymmetry.count === count}
                      onClick={() => engine?.setRadialSymmetry({ count })}
                      className={`studio-chip min-w-0 px-1 text-[10.5px] tabular-nums ${
                        snapshot.radialSymmetry.count === count
                          ? 'studio-chip-active'
                          : ''
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
                <div
                  role="group"
                  aria-label="Radial symmetry axis"
                  className="grid grid-cols-3 gap-1"
                >
                  {MIRROR_AXES.map((axis) => (
                    <button
                      key={axis}
                      type="button"
                      onClick={() => engine?.setRadialSymmetry({ axis })}
                      aria-label={`Radial axis ${axis.toUpperCase()}`}
                      aria-pressed={snapshot.radialSymmetry.axis === axis}
                      className={`studio-chip px-2 uppercase ${
                        snapshot.radialSymmetry.axis === axis
                          ? 'studio-chip-active'
                          : ''
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Precision & Sampling */}
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() =>
                    engine?.setSmartSnap?.({
                      enabled: !(snapshot.smartSnap?.enabled ?? true),
                    })
                  }
                  aria-label="Smart 3D Snap"
                  aria-pressed={snapshot.smartSnap?.enabled ?? true}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    snapshot.smartSnap?.enabled ?? true ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Magnet className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Smart 3D Snap</span>
                  </span>
                  <kbd className="font-mono text-[11px] text-[var(--studio-fg-muted)]">
                    J
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const isLocked = snapshot.depthAnchor?.mode === 'locked';
                    if (isLocked) {
                      engine?.setDepthAnchorMode?.('auto');
                    } else {
                      engine?.setDepthAnchorMode?.('locked');
                    }
                  }}
                  aria-label="Lock 3D Depth"
                  aria-pressed={snapshot.depthAnchor?.mode === 'locked'}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    snapshot.depthAnchor?.mode === 'locked' ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Lock 3D Depth</span>
                  </span>
                  <kbd className="font-mono text-[11px] text-[var(--studio-fg-muted)]">
                    K
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engine?.setPickDepthMode?.(!snapshot.depthAnchor?.pickingDepth);
                    setOpenPopover('none');
                  }}
                  aria-label="Pick Stroke Depth"
                  aria-pressed={Boolean(snapshot.depthAnchor?.pickingDepth)}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    snapshot.depthAnchor?.pickingDepth ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Crosshair className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Pick Stroke Depth</span>
                  </span>
                  <kbd className="font-mono text-[11px] text-[var(--studio-fg-muted)]">
                    Shift+K
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => engine?.setSnapToEndpoint(!snapshot.snapToEndpoint)}
                  aria-label="Snap to Endpoints"
                  aria-pressed={snapshot.snapToEndpoint}
                  className={`studio-chip w-full justify-start gap-2 px-3 ${
                    snapshot.snapToEndpoint ? 'studio-chip-active' : ''
                  }`}
                >
                  <Magnet className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Snap to Endpoints</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engine?.setTool('eyedropper');
                    setOpenPopover('none');
                  }}
                  aria-label="3D Eyedropper"
                  aria-pressed={snapshot.activeTool === 'eyedropper'}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    snapshot.activeTool === 'eyedropper' ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Pipette className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>3D Eyedropper</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-[var(--studio-fg-muted)]">
                    I
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggleReferenceBoard();
                    setOpenPopover('none');
                  }}
                  aria-label="Reference and Texture Board"
                  aria-pressed={referenceBoardOpen}
                  className={`studio-chip w-full justify-start gap-2 px-3 ${
                    referenceBoardOpen ? 'studio-chip-active' : ''
                  }`}
                >
                  <ImageIcon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Reference &amp; Texture Board</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engine?.setCanvasMeasureMode('calibrate');
                    setOpenPopover('none');
                  }}
                  aria-label="Interactive Measure (2-Point)"
                  aria-pressed={
                    snapshot.measureState?.mode === 'calibrate' ||
                    snapshot.measureState?.mode === 'chain'
                  }
                  className={`studio-chip min-h-10 w-full justify-start gap-2 px-3 ${
                    snapshot.measureState?.mode === 'calibrate' ||
                    snapshot.measureState?.mode === 'chain'
                      ? 'studio-chip-active'
                      : ''
                  }`}
                >
                  <Ruler className="h-4 w-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                  <span>Interactive Measure (2-Point)</span>
                </button>
                <button
                  type="button"
                  onClick={() => openStudioHub('measure')}
                  aria-label="Daily Studio Hub"
                  className="studio-chip w-full justify-start gap-2 px-3"
                >
                  <Sparkles className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Daily Studio Hub (Scale, 3D, Revisions)</span>
                </button>
                {snapshot.traceModeActive ? (
                  <button
                    type="button"
                    onClick={() => {
                      engine?.exitTraceImageMode();
                      setOpenPopover('none');
                    }}
                    className="studio-chip studio-chip-active w-full justify-start gap-2 px-3"
                  >
                    <span>Exit Trace Image Mode</span>
                  </button>
                ) : null}
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Clipboard */}
              <div className="flex flex-col gap-1.5">
                <span className="px-0.5 text-[10.5px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Clipboard
                </span>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    disabled={snapshot.selectedStrokeIds.length === 0}
                    onClick={() => {
                      engine?.copySelected();
                      setOpenPopover('none');
                    }}
                    className="studio-chip gap-1 px-1.5 text-[11px]"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canDuplicate}
                    onClick={() => {
                      engine?.duplicateSelected();
                      setOpenPopover('none');
                    }}
                    className="studio-chip gap-1 px-1.5 text-[11px]"
                  >
                    <span>Dup</span>
                  </button>
                  <button
                    type="button"
                    disabled={snapshot.clipboardCount === 0}
                    onClick={() => {
                      engine?.pasteClipboard();
                      setOpenPopover('none');
                    }}
                    className="studio-chip gap-1 px-1.5 text-[11px]"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                    <span>
                      Paste{snapshot.clipboardCount > 0 ? ` (${snapshot.clipboardCount})` : ''}
                    </span>
                  </button>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Workspace toggles */}
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => engine?.setContextFade(!snapshot.contextFadeEnabled)}
                  aria-label="Context Fade"
                  aria-pressed={snapshot.contextFadeEnabled}
                  className={`studio-chip w-full justify-start gap-2 px-3 ${
                    snapshot.contextFadeEnabled ? 'studio-chip-active' : ''
                  }`}
                >
                  <Contrast className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Context Fade</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    toggleTimeline();
                    setOpenPopover('none');
                  }}
                  aria-label="Animation Timeline"
                  aria-pressed={timelineOpen || snapshot.animation.enabled}
                  className={`studio-chip w-full justify-between gap-2 px-3 ${
                    timelineOpen || snapshot.animation.enabled ? 'studio-chip-active' : ''
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Clapperboard className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    <span>Animation Timeline</span>
                  </span>
                  {snapshot.animation.enabled ? (
                    <span className="rounded-md bg-black/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums">
                      F{snapshot.animation.currentFrame + 1}
                    </span>
                  ) : (
                    <kbd className="font-mono text-[10px] text-[var(--studio-fg-muted)]">
                      Alt+A
                    </kbd>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    toggleBookmarks();
                    setOpenPopover('none');
                  }}
                  aria-label="Bookmarks Strip"
                  aria-pressed={bookmarksOpen}
                  className={`studio-chip w-full justify-start gap-2 px-3 ${
                    bookmarksOpen ? 'studio-chip-active' : ''
                  }`}
                >
                  <Film className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Bookmarks Strip</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    engine?.setTouchOrbitMode(!snapshot.touchOrbitMode);
                    setOpenPopover('none');
                  }}
                  aria-label="Touch Orbit Mode"
                  aria-pressed={snapshot.touchOrbitMode}
                  className={`studio-chip w-full justify-start gap-2 px-3 ${
                    snapshot.touchOrbitMode ? 'studio-chip-active' : ''
                  }`}
                >
                  <Orbit className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>Touch Orbit Mode</span>
                </button>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              <button
                type="button"
                onClick={() => openSettings('workspace')}
                className="studio-chip w-full justify-between gap-2 px-3"
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                  <span>App Settings</span>
                </span>
                <kbd className="font-mono text-[10px] text-[var(--studio-fg-muted)]">
                  Ctrl+,
                </kbd>
              </button>

              {pwaInstallAvailable ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpenPopover('none');
                    void triggerPwaInstall();
                  }}
                  aria-label="Install App (Offline PWA)"
                  className="studio-chip studio-chip-active min-h-10 w-full justify-start gap-2 px-3"
                >
                  <Smartphone className="h-4 w-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                  <span>Install App (Offline PWA)</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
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
