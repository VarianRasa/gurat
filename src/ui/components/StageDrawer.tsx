import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Box,
  BoxSelect,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  GripHorizontal,
  GripVertical,
  Image as ImageIcon,
  Laptop,
  Lightbulb,
  Loader2,
  Lock,
  Maximize2,
  Merge,
  Minimize2,
  Moon,
  MoreHorizontal,
  Mouse,
  Move,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  createDefaultGroupModifiers,
  ENVIRONMENT_PRESETS,
  normalizeGroupModifiers,
  SURFACE_TEXTURES,
} from '../../engine/stage/StageManager';
import type { GroupModifiers, GuideData, SurfaceTextureId } from '../../engine/core/types';
import {
  createGuideTemplateFromGuide,
  downloadGuideObjFile,
  downloadGuideTemplateFile,
  type GuideTemplate,
} from '../../storage/GuideTemplateSerializer';
import { useGuratStore } from '../store/useGuratStore';
import { SunTrackball } from './SunTrackball';

export interface StageDrawerProps {
  onSaveGuideTemplate?: (guide: GuideData, customName?: string) => Promise<GuideTemplate | null> | void;
  onExportGuideTemplate?: (guideOrTemplate: GuideData | GuideTemplate) => void;
  onExportGuideObj?: (guideId: string) => void;
}

export function StageDrawer({
  onSaveGuideTemplate,
  onExportGuideTemplate,
  onExportGuideObj,
}: StageDrawerProps = {}) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const stageTab = useGuratStore((s) => s.stageTab);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const timelineOnionOpen = useGuratStore((s) => s.timelineOnionOpen);
  const theme = useGuratStore((s) => s.theme);
  const handedness = useGuratStore((s) => s.handedness);
  const setStageOpen = useGuratStore((s) => s.setStageOpen);
  const setStageTab = useGuratStore((s) => s.setStageTab);
  const setTheme = useGuratStore((s) => s.setTheme);
  const setAiImageTo3DOpen = useGuratStore((s) => s.setAiImageTo3DOpen);
  const referenceBoardOpen = useGuratStore((s) => s.referenceBoardOpen);
  const setReferenceBoardOpen = useGuratStore((s) => s.setReferenceBoardOpen);
  const isLeftHanded = handedness === 'left';

  const idPrefix = useId();
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [expandedFxGroupId, setExpandedFxGroupId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftOpacity, setDraftOpacity] = useState<{ id: string; value: number } | null>(null);
  const pendingOpacityRef = useRef<{ id: string; value: number } | null>(null);
  const pendingModifierRef = useRef<{ groupId: string; patch: Partial<GroupModifiers> } | null>(
    null,
  );

  const [draftRefOpacity, setDraftRefOpacity] = useState<{ id: string; value: number } | null>(
    null,
  );
  const pendingRefOpacityRef = useRef<{ id: string; value: number } | null>(null);

  const [draftLightValue, setDraftLightValue] = useState<{
    id: string;
    field: 'intensity' | 'distance';
    value: number;
  } | null>(null);
  const pendingLightRef = useRef<{
    id: string;
    field: 'intensity' | 'distance';
    value: number;
  } | null>(null);

  const [importingKind, setImportingKind] = useState<'image' | 'model' | null>(null);
  const [resourceError, setResourceError] = useState<string | null>(null);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  // Draggable Stage panel position offset (desktop/tablet floating relocation)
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

  // Per-group three-dots overflow menu (fixed-positioned so it never clips in scroll area)
  const [openMenuState, setOpenMenuState] = useState<{
    groupId: string;
    top: number;
    left: number;
    openUpward: boolean;
  } | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Drag-to-reorder Group cards
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const draggingGroupIdRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; position: 'before' | 'after' } | null>(null);

  const engineRef = useRef(engine);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  // Reset floating panel offset if handedness changes or panel closes
  useEffect(() => {
    setPanelOffset({ x: 0, y: 0 });
  }, [handedness]);

  useEffect(() => {
    if (!stageOpen) {
      setOpenMenuState(null);
      draggingGroupIdRef.current = null;
      setDraggingGroupId(null);
      setDropTarget(null);
    }
  }, [stageOpen]);

  // Dismiss group overflow menu on Escape or outside pointerdown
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

  const handlePanelDragStart = (e: React.PointerEvent<HTMLElement>) => {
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
    const maxY = Math.max(minY, vh - margin - Math.min(drag.baseRect.height, 140) - drag.baseRect.top);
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

  const toggleGroupMenu = (groupId: string, triggerEl: HTMLButtonElement) => {
    if (openMenuState?.groupId === groupId) {
      setOpenMenuState(null);
      return;
    }
    menuTriggerRef.current = triggerEl;
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = 204;
    const estimatedMenuHeight = 356;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const openUpward = rect.bottom + estimatedMenuHeight > vh - 12 && rect.top > 200;
    const clampedLeft = Math.max(8, Math.min(vw - menuWidth - 8, rect.right - menuWidth));
    const top = openUpward
      ? Math.max(8, rect.top - 6)
      : Math.min(vh - 16, rect.bottom + 6);
    setOpenMenuState({ groupId, top, left: clampedLeft, openUpward });
  };

  const commitPendingOpacity = () => {
    const pending = pendingOpacityRef.current;
    if (!pending) return;
    pendingOpacityRef.current = null;
    setDraftOpacity(null);
    engineRef.current?.setGroupOpacity(pending.id, pending.value);
  };

  const commitPendingModifier = () => {
    const pending = pendingModifierRef.current;
    if (!pending) return;
    pendingModifierRef.current = null;
    engineRef.current?.setGroupModifiers(pending.groupId, pending.patch);
  };

  const previewGroupModifier = (groupId: string, patch: Partial<GroupModifiers>) => {
    if (pendingModifierRef.current && pendingModifierRef.current.groupId !== groupId) {
      commitPendingModifier();
    }
    pendingModifierRef.current = {
      groupId,
      patch: { ...(pendingModifierRef.current?.patch ?? {}), ...patch },
    };
    engineRef.current?.setGroupModifiers(groupId, patch, { recordHistory: false });
  };

  const commitPendingRefOpacity = () => {
    const pending = pendingRefOpacityRef.current;
    if (!pending) return;
    pendingRefOpacityRef.current = null;
    setDraftRefOpacity(null);
    engineRef.current?.setReferenceGuideOpacity(pending.id, pending.value);
  };

  const commitPendingLight = () => {
    const pending = pendingLightRef.current;
    if (!pending) return;
    pendingLightRef.current = null;
    setDraftLightValue(null);
    engineRef.current?.updateSceneLight(
      pending.id,
      pending.field === 'intensity'
        ? { intensity: pending.value }
        : { distance: pending.value },
    );
  };

  useEffect(() => {
    return () => {
      commitPendingOpacity();
      commitPendingModifier();
      commitPendingRefOpacity();
      commitPendingLight();
    };
  }, []);

  if (!stageOpen) return null;

  const {
    groups,
    activeGroupId,
    soloGroupId,
    environment,
    navigationMode,
    guides,
    activeGuideId,
    lights,
    selectedLightId,
  } = snapshot;

  const resourceGuides = guides.filter(
    (g) => g.type === 'reference-image' || g.type === 'imported-mesh',
  );
  const activeTexture: SurfaceTextureId = environment.surfaceTexture ?? 'smooth';
  const hasContextualDock =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null ||
    snapshot.activeTool === 'liquify';

  const startRename = (id: string, currentName: string) => {
    setEditingGroupId(id);
    setDraftName(currentName);
  };

  const commitRename = (id: string) => {
    const trimmed = draftName.trim();
    if (trimmed.length > 0) {
      engine?.renameGroup(id, trimmed);
    }
    setEditingGroupId(null);
  };

  const handleImportImage = async (file: File | undefined) => {
    if (!file || !engine) return;
    setResourceError(null);
    setImportingKind('image');
    const captured: { message: string | null } = { message: null };
    const unsub = engine.events.on('toast', ({ message }) => {
      captured.message = message;
    });
    try {
      const ok = await engine.importReferenceImage(file);
      if (!ok) {
        const errText = captured.message?.trim();
        setResourceError(
          errText && errText.length > 0
            ? errText
            : `Could not import image "${file.name}". Use PNG, JPG, or WebP.`,
        );
      }
    } catch (err) {
      setResourceError(
        err instanceof Error ? err.message : `Failed to import image "${file.name}".`,
      );
    } finally {
      unsub();
      setImportingKind(null);
      if (imageInputRef.current) {
        imageInputRef.current.value = '';
      }
    }
  };

  const handleImportModel = async (file: File | undefined) => {
    if (!file || !engine) return;
    setResourceError(null);
    setImportingKind('model');
    const captured: { message: string | null } = { message: null };
    const unsub = engine.events.on('toast', ({ message }) => {
      captured.message = message;
    });
    try {
      const ok = await engine.importReferenceModel(file);
      if (!ok) {
        const errText = captured.message?.trim();
        setResourceError(
          errText && errText.length > 0
            ? errText
            : `Could not import 3D model "${file.name}". Use GLB, GLTF, or OBJ.`,
        );
      }
    } catch (err) {
      setResourceError(
        err instanceof Error ? err.message : `Failed to import 3D model "${file.name}".`,
      );
    } finally {
      unsub();
      setImportingKind(null);
      if (modelInputRef.current) {
        modelInputRef.current.value = '';
      }
    }
  };

  const hasMovedPanel = panelOffset.x !== 0 || panelOffset.y !== 0;

  return (
    <aside
      ref={panelRef}
      aria-label="Stage panel"
      style={
        hasMovedPanel
          ? { transform: `translate3d(${panelOffset.x}px, ${panelOffset.y}px, 0)` }
          : undefined
      }
      className={`studio-popover studio-drawer-panel fixed bottom-3 left-3 right-3 z-30 flex w-auto flex-col overflow-hidden rounded-[20px] sm:bottom-[124px] sm:top-[calc(var(--gurat-topbar-h,68px)+8px)] sm:h-auto sm:max-h-[calc(100vh-var(--gurat-topbar-h,68px)-24px)] sm:w-[312px] md:z-20 ${
        isDraggingPanel ? 'select-none shadow-xl' : ''
      } ${
        mobileExpanded
          ? 'top-[calc(var(--gurat-topbar-h,68px)+8px)]'
          : 'top-auto h-[46vh] max-h-[420px]'
      } ${
        isLeftHanded ? 'sm:left-4 sm:right-auto' : 'sm:left-auto sm:right-4'
      } ${
        hasContextualDock
          ? timelineOpen
            ? timelineOnionOpen
              ? 'md:bottom-[340px] md:max-h-[calc(100vh-340px)]'
              : 'md:bottom-[276px] md:max-h-[calc(100vh-276px)]'
            : 'md:bottom-[204px] md:max-h-[calc(100vh-204px)]'
          : timelineOpen && timelineOnionOpen
            ? 'md:bottom-[164px] md:max-h-[calc(100vh-164px)]'
            : 'md:bottom-[124px] md:max-h-[calc(100vh-124px)]'
      }`}
    >
      {/* Compact tactile drag handle bar to reposition Stage panel */}
      <div
        role="button"
        tabIndex={0}
        aria-label="Move Stage drawer"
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

      {/* Header with all 3 Stage tabs: Groups | Resources | Back */}
      <div className="flex items-center justify-between gap-1.5 border-b border-[var(--studio-divider)] px-2 py-1.5">
        <div
          role="tablist"
          aria-label="Stage sections"
          className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-groups`}
            aria-selected={stageTab === 'groups'}
            aria-controls={`${idPrefix}-panel-groups`}
            onClick={() => setStageTab('groups')}
            className={`min-h-10 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              stageTab === 'groups'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            Groups
          </button>
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-resources`}
            aria-selected={stageTab === 'resources'}
            aria-controls={`${idPrefix}-panel-resources`}
            onClick={() => setStageTab('resources')}
            className={`min-h-10 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              stageTab === 'resources'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            Resources
          </button>
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-environment`}
            aria-selected={stageTab === 'environment'}
            aria-controls={`${idPrefix}-panel-environment`}
            title="Environment & Lighting"
            onClick={() => setStageTab('environment')}
            className={`min-h-10 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
              stageTab === 'environment'
                ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
            }`}
          >
            Back
          </button>
        </div>

        {hasMovedPanel ? (
          <button
            type="button"
            onClick={() => setPanelOffset({ x: 0, y: 0 })}
            aria-label="Reset Stage position"
            title="Reset panel position"
            className="studio-btn hidden h-10 w-10 shrink-0 sm:inline-flex"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setMobileExpanded((prev) => !prev)}
          aria-label={mobileExpanded ? 'Half-height sheet' : 'Expand sheet height'}
          aria-expanded={mobileExpanded}
          title={mobileExpanded ? 'Half-height sheet (show 3D canvas)' : 'Expand panel height'}
          className="studio-btn shrink-0 sm:hidden"
        >
          {mobileExpanded ? (
            <Minimize2 className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Maximize2 className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="button"
          onClick={() => setStageOpen(false)}
          aria-label="Close Stage"
          className="studio-btn shrink-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Groups tab */}
      {stageTab === 'groups' ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-groups`}
          aria-labelledby={`${idPrefix}-tab-groups`}
          onScroll={() => {
            if (openMenuState) setOpenMenuState(null);
          }}
          className="studio-scrollbar flex flex-1 flex-col gap-1.5 overflow-y-auto p-2.5"
        >
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              {groups.length} {groups.length === 1 ? 'Group' : 'Groups'}
            </span>
            <button
              type="button"
              onClick={() => engine?.createGroup()}
              aria-label="Create group"
              className="studio-chip min-h-9 gap-1 px-2.5 text-[11.5px]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>New</span>
            </button>
          </div>

          <div className="flex flex-col gap-1">
            {groups.map((group, index) => {
              const isActive = group.id === activeGroupId;
              const isSolo = soloGroupId === group.id;
              const isEditing = editingGroupId === group.id;
              const mods = normalizeGroupModifiers(group.modifiers);
              const hasActiveFx = mods.boilEnabled || mods.buildOnEnabled || mods.outlineEnabled;
              const isFxOpen = expandedFxGroupId === group.id;
              const isMenuOpen = openMenuState?.groupId === group.id;
              const isBeingDragged = draggingGroupId === group.id;
              const showDropBefore =
                dropTarget?.index === index && dropTarget.position === 'before' && !isBeingDragged;
              const showDropAfter =
                dropTarget?.index === index && dropTarget.position === 'after' && !isBeingDragged;

              return (
                <div
                  key={group.id}
                  data-group-card={group.id}
                  draggable={!isEditing}
                  onDragStart={(e) => {
                    if (isEditing) return;
                    draggingGroupIdRef.current = group.id;
                    setDraggingGroupId(group.id);
                    setOpenMenuState(null);
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = 'move';
                      try {
                        e.dataTransfer.setData('text/plain', group.id);
                      } catch {
                        // ignore restricted dataTransfer in test mocks
                      }
                    }
                  }}
                  onDragOver={(e) => {
                    const activeDragId = draggingGroupIdRef.current ?? draggingGroupId;
                    if (!activeDragId || activeDragId === group.id) return;
                    e.preventDefault();
                    if (e.dataTransfer) {
                      e.dataTransfer.dropEffect = 'move';
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const fromIdx = groups.findIndex((g) => g.id === activeDragId);
                    const position =
                      Number.isFinite(e.clientY) && rect.height > 0
                        ? e.clientY - rect.top < rect.height / 2
                          ? 'before'
                          : 'after'
                        : fromIdx > index
                          ? 'before'
                          : 'after';
                    setDropTarget({ index, position });
                  }}
                  onDragLeave={() => {
                    if (dropTarget?.index === index) {
                      setDropTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const draggedId =
                      draggingGroupIdRef.current ||
                      draggingGroupId ||
                      (() => {
                        try {
                          return e.dataTransfer?.getData('text/plain') ?? '';
                        } catch {
                          return '';
                        }
                      })();
                    const fromIdx = groups.findIndex((g) => g.id === draggedId);
                    if (draggedId && fromIdx >= 0 && fromIdx !== index) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const resolvedPosition =
                        dropTarget?.index === index
                          ? dropTarget.position
                          : Number.isFinite(e.clientY) && rect.height > 0
                            ? e.clientY - rect.top < rect.height / 2
                              ? 'before'
                              : 'after'
                            : fromIdx > index
                              ? 'before'
                              : 'after';
                      const rawTarget = resolvedPosition === 'after' ? index + 1 : index;
                      const adjustedIndex = fromIdx < rawTarget ? rawTarget - 1 : rawTarget;
                      const clampedTarget = Math.max(0, Math.min(groups.length - 1, adjustedIndex));
                      if (clampedTarget !== fromIdx) {
                        engine?.reorderGroup(draggedId, clampedTarget);
                      }
                    }
                    draggingGroupIdRef.current = null;
                    setDraggingGroupId(null);
                    setDropTarget(null);
                  }}
                  onDragEnd={() => {
                    draggingGroupIdRef.current = null;
                    setDraggingGroupId(null);
                    setDropTarget(null);
                  }}
                  className={`relative flex flex-col rounded-xl border px-1 py-0.5 transition-colors ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-transparent hover:bg-[var(--studio-hover)]'
                  } ${isBeingDragged ? 'opacity-45' : ''}`}
                >
                  {showDropBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-1 left-2 right-2 h-0.5 rounded-full bg-[var(--studio-accent)]"
                    />
                  ) : null}
                  {showDropAfter ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-1 left-2 right-2 h-0.5 rounded-full bg-[var(--studio-accent)]"
                    />
                  ) : null}

                  {/* Compact single primary row */}
                  <div className="flex items-center gap-0.5">
                    <span
                      aria-hidden="true"
                      title="Drag to reorder group"
                      className="flex h-9 w-5 shrink-0 cursor-grab items-center justify-center text-[var(--studio-fg-muted)] opacity-55 transition-opacity hover:opacity-100 active:cursor-grabbing"
                    >
                      <GripVertical className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </span>

                    <label
                      title={`Color for ${group.name}`}
                      className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--studio-hover)]"
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-black/15"
                        style={{ backgroundColor: group.color }}
                      />
                      <input
                        type="color"
                        aria-label={`Color for ${group.name}`}
                        value={group.color}
                        onChange={(e) => engine?.setGroupColor(group.id, e.target.value)}
                        className="sr-only"
                      />
                    </label>

                    {isEditing ? (
                      <input
                        type="text"
                        aria-label={`Rename ${group.name}`}
                        autoFocus
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={() => commitRename(group.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            commitRename(group.id);
                          } else if (e.key === 'Escape') {
                            setEditingGroupId(null);
                          }
                        }}
                        className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent)]"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => engine?.setActiveGroup(group.id)}
                        onDoubleClick={() => startRename(group.id, group.name)}
                        title="Click to activate · Double-click to rename"
                        className={`flex min-h-10 min-w-0 flex-1 items-center gap-1.5 truncate px-0.5 text-left text-[12.5px] font-medium tracking-tight ${
                          !group.visible ? 'opacity-45' : ''
                        }`}
                      >
                        <span className="truncate">{group.name}</span>
                        {group.isReference ? (
                          <span className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--studio-fg-muted)]">
                            Ref
                          </span>
                        ) : null}
                        {isSolo ? (
                          <span className="shrink-0 rounded bg-[var(--studio-active-bg)] px-1 py-0.5 text-[9px] font-bold uppercase text-[var(--studio-active-fg)]">
                            S
                          </span>
                        ) : null}
                        {hasActiveFx ? (
                          <span
                            title="Modifiers active"
                            className="shrink-0 rounded bg-[var(--studio-surface-elevated)] px-1 py-0.5 text-[9px] font-semibold text-[var(--studio-accent)]"
                          >
                            FX
                          </span>
                        ) : null}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => engine?.setGroupVisibility(group.id, !group.visible)}
                      aria-label={`${group.visible ? 'Hide' : 'Show'} ${group.name}`}
                      title={group.visible ? 'Hide group' : 'Show group'}
                      className="studio-btn h-10 w-9 shrink-0"
                    >
                      {group.visible ? (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => engine?.setGroupLocked(group.id, !group.locked)}
                      aria-label={`${group.locked ? 'Unlock' : 'Lock'} ${group.name}`}
                      title={group.locked ? 'Unlock group' : 'Lock group'}
                      className={`studio-btn h-10 w-9 shrink-0 ${
                        group.locked ? 'text-[var(--studio-accent)]' : ''
                      }`}
                    >
                      {group.locked ? (
                        <Lock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 opacity-60" strokeWidth={1.7} aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => toggleGroupMenu(group.id, e.currentTarget)}
                      aria-label={`Options for ${group.name}`}
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      title="Group options"
                      className={`studio-btn h-10 w-9 shrink-0 ${
                        isMenuOpen ? 'studio-btn-active' : ''
                      }`}
                    >
                      <MoreHorizontal className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </div>

                  {/* Compact single-line opacity slider for the active group */}
                  {isActive ? (
                    <div className="flex items-center gap-2 px-2 pb-1.5 pt-0.5">
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-[10.5px] font-medium text-[var(--studio-fg-muted)]"
                      >
                        Opacity
                      </span>
                      <input
                        id={`${idPrefix}-${group.id}-opacity`}
                        type="range"
                        aria-label={`Opacity for ${group.name}`}
                        min={0}
                        max={1}
                        step={0.01}
                        value={
                          draftOpacity?.id === group.id ? draftOpacity.value : group.opacity
                        }
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          if (
                            pendingOpacityRef.current &&
                            pendingOpacityRef.current.id !== group.id
                          ) {
                            commitPendingOpacity();
                          }
                          pendingOpacityRef.current = { id: group.id, value: next };
                          setDraftOpacity({ id: group.id, value: next });
                        }}
                        onPointerUp={commitPendingOpacity}
                        onPointerCancel={commitPendingOpacity}
                        onKeyUp={commitPendingOpacity}
                        onBlur={commitPendingOpacity}
                        className="studio-slider flex-1"
                      />
                      <span className="w-8 shrink-0 text-right text-[10.5px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round(
                          (draftOpacity?.id === group.id
                            ? draftOpacity.value
                            : group.opacity) * 100,
                        )}
                        %
                      </span>
                    </div>
                  ) : null}

                  {isFxOpen ? (
                    <div
                      role="region"
                      aria-label={`Modifiers panel for ${group.name}`}
                      className="mb-1 mt-0.5 flex flex-col gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                          Group Modifiers
                        </span>
                        <div className="flex items-center gap-1">
                          {hasActiveFx ? (
                            <button
                              type="button"
                              onClick={() => {
                                commitPendingModifier();
                                engine?.setGroupModifiers(group.id, createDefaultGroupModifiers());
                              }}
                              aria-label={`Reset FX for ${group.name}`}
                              className="studio-chip min-h-10 gap-1 px-2 text-[10.5px]"
                            >
                              <RotateCcw className="h-3 w-3 shrink-0" strokeWidth={1.8} />
                              <span>Reset FX</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              commitPendingModifier();
                              setExpandedFxGroupId(null);
                            }}
                            aria-label={`Close modifiers for ${group.name}`}
                            className="studio-btn h-10 w-10"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* 1. Line Boil (Wiggle) */}
                      <div className="flex flex-col gap-1 border-t border-[var(--studio-divider)] pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium">Line Boil</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={`Line Boil for ${group.name}`}
                            aria-checked={mods.boilEnabled}
                            onClick={() => {
                              commitPendingModifier();
                              engine?.setGroupModifiers(group.id, {
                                boilEnabled: !mods.boilEnabled,
                              });
                            }}
                            className={`studio-chip min-h-10 px-3 text-[10.5px] ${
                              mods.boilEnabled ? 'studio-chip-active' : ''
                            }`}
                          >
                            {mods.boilEnabled ? 'On' : 'Off'}
                          </button>
                        </div>
                        <div className={mods.boilEnabled ? 'flex flex-col gap-0.5' : 'flex flex-col gap-0.5 opacity-45'}>
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label htmlFor={`${idPrefix}-${group.id}-boil-amp`}>Amplitude</label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {mods.boilAmplitude.toFixed(3)}
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-${group.id}-boil-amp`}
                            type="range"
                            aria-label={`Line Boil amplitude for ${group.name}`}
                            min={0.005}
                            max={0.12}
                            step={0.005}
                            disabled={!mods.boilEnabled}
                            value={mods.boilAmplitude}
                            onChange={(e) =>
                              previewGroupModifier(group.id, {
                                boilAmplitude: Number(e.target.value),
                              })
                            }
                            onPointerUp={commitPendingModifier}
                            onPointerCancel={commitPendingModifier}
                            onKeyUp={commitPendingModifier}
                            onBlur={commitPendingModifier}
                            className="studio-slider w-full"
                          />
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label htmlFor={`${idPrefix}-${group.id}-boil-speed`}>Speed</label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {Math.round(mods.boilSpeed)} fps
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-${group.id}-boil-speed`}
                            type="range"
                            aria-label={`Line Boil speed for ${group.name}`}
                            min={4}
                            max={24}
                            step={1}
                            disabled={!mods.boilEnabled}
                            value={mods.boilSpeed}
                            onChange={(e) =>
                              previewGroupModifier(group.id, {
                                boilSpeed: Number(e.target.value),
                              })
                            }
                            onPointerUp={commitPendingModifier}
                            onPointerCancel={commitPendingModifier}
                            onKeyUp={commitPendingModifier}
                            onBlur={commitPendingModifier}
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      {/* 2. Build-On Reveal */}
                      <div className="flex flex-col gap-1 border-t border-[var(--studio-divider)] pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium">Build-On Reveal</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={`Build-On for ${group.name}`}
                            aria-checked={mods.buildOnEnabled}
                            onClick={() => {
                              commitPendingModifier();
                              engine?.setGroupModifiers(group.id, {
                                buildOnEnabled: !mods.buildOnEnabled,
                              });
                            }}
                            className={`studio-chip min-h-10 px-3 text-[10.5px] ${
                              mods.buildOnEnabled ? 'studio-chip-active' : ''
                            }`}
                          >
                            {mods.buildOnEnabled ? 'On' : 'Off'}
                          </button>
                        </div>
                        <div className={mods.buildOnEnabled ? 'flex flex-col gap-0.5' : 'flex flex-col gap-0.5 opacity-45'}>
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label htmlFor={`${idPrefix}-${group.id}-build-on`}>Progress</label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {Math.round(mods.buildOnProgress * 100)}%
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-${group.id}-build-on`}
                            type="range"
                            aria-label={`Build-On progress for ${group.name}`}
                            min={0}
                            max={1}
                            step={0.01}
                            disabled={!mods.buildOnEnabled}
                            value={mods.buildOnProgress}
                            onChange={(e) =>
                              previewGroupModifier(group.id, {
                                buildOnProgress: Number(e.target.value),
                              })
                            }
                            onPointerUp={commitPendingModifier}
                            onPointerCancel={commitPendingModifier}
                            onKeyUp={commitPendingModifier}
                            onBlur={commitPendingModifier}
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      {/* 3. Ink Outline */}
                      <div className="flex flex-col gap-1 border-t border-[var(--studio-divider)] pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium">Ink Outline</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={`Ink Outline for ${group.name}`}
                            aria-checked={mods.outlineEnabled}
                            onClick={() => {
                              commitPendingModifier();
                              engine?.setGroupModifiers(group.id, {
                                outlineEnabled: !mods.outlineEnabled,
                              });
                            }}
                            className={`studio-chip min-h-10 px-3 text-[10.5px] ${
                              mods.outlineEnabled ? 'studio-chip-active' : ''
                            }`}
                          >
                            {mods.outlineEnabled ? 'On' : 'Off'}
                          </button>
                        </div>
                        <div className={mods.outlineEnabled ? 'flex flex-col gap-1' : 'flex flex-col gap-1 opacity-45'}>
                          <div className="flex items-center justify-between gap-2">
                            <label htmlFor={`${idPrefix}-${group.id}-outline-color`} className="text-[10.5px]">
                              Color
                            </label>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] uppercase text-[var(--studio-fg-muted)]">
                                {mods.outlineColor}
                              </span>
                              <input
                                id={`${idPrefix}-${group.id}-outline-color`}
                                type="color"
                                aria-label={`Ink Outline color for ${group.name}`}
                                disabled={!mods.outlineEnabled}
                                value={mods.outlineColor}
                                onChange={(e) =>
                                  previewGroupModifier(group.id, {
                                    outlineColor: e.target.value,
                                  })
                                }
                                onPointerUp={commitPendingModifier}
                                onPointerCancel={commitPendingModifier}
                                onKeyUp={commitPendingModifier}
                                onBlur={commitPendingModifier}
                                className={`h-10 w-10 rounded-lg border border-[var(--studio-border)] bg-transparent p-0.5 ${
                                  mods.outlineEnabled ? 'cursor-pointer' : 'cursor-not-allowed'
                                }`}
                              />
                            </div>
                          </div>
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center justify-between text-[10.5px]">
                              <label htmlFor={`${idPrefix}-${group.id}-outline-width`}>Width</label>
                              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                                {mods.outlineWidth.toFixed(2)}x
                              </span>
                            </div>
                            <input
                              id={`${idPrefix}-${group.id}-outline-width`}
                              type="range"
                              aria-label={`Ink Outline width for ${group.name}`}
                              min={1.05}
                              max={2.0}
                              step={0.01}
                              disabled={!mods.outlineEnabled}
                              value={mods.outlineWidth}
                              onChange={(e) =>
                                previewGroupModifier(group.id, {
                                  outlineWidth: Number(e.target.value),
                                })
                              }
                              onPointerUp={commitPendingModifier}
                              onPointerCancel={commitPendingModifier}
                              onKeyUp={commitPendingModifier}
                              onBlur={commitPendingModifier}
                              className="studio-slider w-full"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Floating three-dots overflow menu for the selected group */}
          {(() => {
            if (!openMenuState) return null;
            const menuIdx = groups.findIndex((g) => g.id === openMenuState.groupId);
            if (menuIdx < 0) return null;
            const menuGroup = groups[menuIdx];
            const menuSolo = soloGroupId === menuGroup.id;
            const menuMods = normalizeGroupModifiers(menuGroup.modifiers);
            const menuHasFx =
              menuMods.boilEnabled || menuMods.buildOnEnabled || menuMods.outlineEnabled;
            const menuFxOpen = expandedFxGroupId === menuGroup.id;
            const closeMenu = () => setOpenMenuState(null);

            const menuElement = (
              <div
                ref={menuContainerRef}
                role="menu"
                aria-label={`Actions for ${menuGroup.name}`}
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
                  aria-label={`Modifiers for ${menuGroup.name}`}
                  onClick={() => {
                    commitPendingModifier();
                    setExpandedFxGroupId(menuFxOpen ? null : menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    <span>Modifiers (FX)</span>
                  </span>
                  {menuHasFx || menuFxOpen ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--studio-accent)]" aria-hidden="true" />
                  ) : null}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Select all in ${menuGroup.name}`}
                  onClick={() => {
                    engine?.selectGroupStrokes(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <BoxSelect className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Select all strokes</span>
                </button>

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={menuGroup.isReference}
                  aria-label={`Ref ${menuGroup.name}`}
                  onClick={() => {
                    engine?.toggleGroupReference(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <span>Reference (Ghost)</span>
                  {menuGroup.isReference ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" strokeWidth={2.2} aria-hidden="true" />
                  ) : null}
                </button>

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={menuSolo}
                  aria-label={`Solo ${menuGroup.name}`}
                  onClick={() => {
                    engine?.toggleSoloGroup(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <span>Solo group</span>
                  {menuSolo ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" strokeWidth={2.2} aria-hidden="true" />
                  ) : null}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Start rename ${menuGroup.name}`}
                  onClick={() => {
                    closeMenu();
                    startRename(menuGroup.id, menuGroup.name);
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Rename</span>
                </button>

                <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  aria-label={`Duplicate ${menuGroup.name}`}
                  onClick={() => {
                    engine?.duplicateGroup(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)]"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Duplicate</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={menuIdx === 0}
                  aria-label={`Merge ${menuGroup.name} down`}
                  onClick={() => {
                    engine?.mergeGroupDown(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--studio-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Merge className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Merge down</span>
                </button>

                <div className="grid grid-cols-2 gap-1 px-0.5 py-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={menuIdx === 0}
                    aria-label={`Move ${menuGroup.name} up`}
                    onClick={() => {
                      engine?.reorderGroup(menuGroup.id, menuIdx - 1);
                      closeMenu();
                    }}
                    className="studio-chip min-h-9 justify-center gap-1 px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>Up</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={menuIdx === groups.length - 1}
                    aria-label={`Move ${menuGroup.name} down`}
                    onClick={() => {
                      engine?.reorderGroup(menuGroup.id, menuIdx + 1);
                      closeMenu();
                    }}
                    className="studio-chip min-h-9 justify-center gap-1 px-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>Down</span>
                  </button>
                </div>

                <div className="my-0.5 h-px bg-[var(--studio-divider)]" role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  disabled={groups.length <= 1}
                  aria-label={`Delete ${menuGroup.name}`}
                  onClick={() => {
                    engine?.deleteGroup(menuGroup.id);
                    closeMenu();
                  }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 text-left text-[12px] font-medium text-[var(--studio-danger)] transition-colors hover:bg-[var(--studio-danger-bg)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Delete group</span>
                </button>
              </div>
            );

            return typeof document !== 'undefined'
              ? createPortal(menuElement, document.body)
              : menuElement;
          })()}
        </div>
      ) : stageTab === 'resources' ? (
        /* Resources tab: 2D reference images & 3D GLB/GLTF/OBJ models */
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-resources`}
          aria-labelledby={`${idPrefix}-tab-resources`}
          className="studio-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-3.5"
        >
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Import References
            </span>
            <input
              ref={imageInputRef}
              type="file"
              aria-label="Upload reference image"
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              className="sr-only"
              onChange={(e) => {
                void handleImportImage(e.target.files?.[0]);
              }}
            />
            <input
              ref={modelInputRef}
              type="file"
              aria-label="Upload 3D reference model"
              accept=".glb,.gltf,.obj,.stl,model/gltf-binary,model/gltf+json,model/stl"
              className="sr-only"
              onChange={(e) => {
                void handleImportModel(e.target.files?.[0]);
              }}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={importingKind !== null}
                onClick={() => imageInputRef.current?.click()}
                className="studio-chip gap-1.5 px-2 text-[11.5px]"
              >
                {importingKind === 'image' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.8} />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                )}
                <span>{importingKind === 'image' ? 'Loading...' : 'Import Image'}</span>
              </button>
              <button
                type="button"
                disabled={importingKind !== null}
                onClick={() => modelInputRef.current?.click()}
                className="studio-chip gap-1.5 px-2 text-[11.5px]"
              >
                {importingKind === 'model' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.8} />
                ) : (
                  <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                )}
                <span>{importingKind === 'model' ? 'Loading...' : 'Import 3D Model'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setAiImageTo3DOpen(true)}
              className="studio-chip w-full justify-center gap-1.5 px-2.5 text-[11.5px]"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Image to 3D Guide (Local / External AI)</span>
            </button>
            <button
              type="button"
              aria-pressed={referenceBoardOpen}
              onClick={() => setReferenceBoardOpen(!referenceBoardOpen)}
              className={`studio-chip w-full justify-center gap-1.5 px-2.5 text-[11.5px] ${
                referenceBoardOpen ? 'studio-chip-active' : ''
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>
                {referenceBoardOpen
                  ? 'Hide Reference & Texture Board'
                  : 'Open Reference & Texture Board'}
              </span>
            </button>
            <p className="text-[10.5px] leading-snug text-[var(--studio-fg-muted)]">
              Supports PNG/JPG/WebP images and GLB, GLTF, OBJ, or STL meshes (up to 25 MB, auto-converted to a blue 3D drawing guide). You can also drag &amp; drop onto canvas or press Ctrl+V (binary 3D clipboard paste depends on browser/OS).
            </p>
          </div>

          {resourceError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] p-2.5 text-[11.5px] leading-snug text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 break-words">{resourceError}</span>
              <button
                type="button"
                onClick={() => setResourceError(null)}
                aria-label="Dismiss error"
                className="studio-btn -mr-1 -mt-1 shrink-0"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
          ) : null}

          <div className="studio-divider-x" aria-hidden="true" />

          {resourceGuides.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--studio-border)] px-4 py-8 text-center">
              <ImageIcon className="h-6 w-6 text-[var(--studio-fg-muted)] opacity-70" strokeWidth={1.5} />
              <p className="text-[12.5px] font-medium">No references yet</p>
              <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                Import a 2D image or 3D model to sketch and trace over in space.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                {resourceGuides.length} {resourceGuides.length === 1 ? 'Reference' : 'References'}
              </span>
              {resourceGuides.map((guide) => {
                const isActive = activeGuideId === guide.id;
                const isImage = guide.type === 'reference-image';
                const opacityValue =
                  draftRefOpacity?.id === guide.id
                    ? draftRefOpacity.value
                    : guide.referenceOpacity ?? 0.75;
                return (
                  <div
                    key={guide.id}
                    className={`flex flex-col gap-1.5 rounded-2xl border p-2 transition-colors ${
                      isActive
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                        : 'border-[var(--studio-border)] bg-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => engine?.setActiveGuide(isActive ? null : guide.id)}
                        className={`flex min-h-10 min-w-0 flex-1 items-center gap-2 px-1 text-left ${
                          !guide.visible ? 'opacity-45' : ''
                        }`}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)]">
                          {isImage ? (
                            <ImageIcon className="h-4 w-4" strokeWidth={1.7} />
                          ) : (
                            <Box className="h-4 w-4" strokeWidth={1.7} />
                          )}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[12px] font-medium">{guide.name}</span>
                          <span className="text-[10px] text-[var(--studio-fg-muted)]">
                            {isImage ? '2D Image' : '3D Mesh'}
                          </span>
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
                          <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => engine?.selectGuideForTransform(guide.id)}
                        aria-label={`Transform ${guide.name}`}
                        title="Transform reference"
                        className="studio-btn h-10 w-10"
                      >
                        <Move className="h-3.5 w-3.5" strokeWidth={1.7} />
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

                    {isImage ? (
                      <div className="flex flex-col gap-0.5 border-t border-[var(--studio-divider)] px-1 pt-1">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <label htmlFor={`${idPrefix}-${guide.id}-refop`} className="font-medium">
                            Opacity for {guide.name}
                          </label>
                          <span className="tabular-nums text-[var(--studio-fg-muted)]">
                            {Math.round(opacityValue * 100)}%
                          </span>
                        </div>
                        <input
                          id={`${idPrefix}-${guide.id}-refop`}
                          type="range"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={opacityValue}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            if (
                              pendingRefOpacityRef.current &&
                              pendingRefOpacityRef.current.id !== guide.id
                            ) {
                              commitPendingRefOpacity();
                            }
                            pendingRefOpacityRef.current = { id: guide.id, value: next };
                            setDraftRefOpacity({ id: guide.id, value: next });
                          }}
                          onPointerUp={commitPendingRefOpacity}
                          onPointerCancel={commitPendingRefOpacity}
                          onKeyUp={commitPendingRefOpacity}
                          onBlur={commitPendingRefOpacity}
                          className="studio-slider w-full"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1 border-t border-[var(--studio-divider)] px-1 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (onSaveGuideTemplate) void onSaveGuideTemplate(guide);
                          }}
                          aria-label={`Save ${guide.name} as template`}
                          className="studio-chip min-h-9 gap-1 px-2 text-[10.5px]"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" strokeWidth={1.7} />
                          <span>Save Template</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onExportGuideTemplate) {
                              onExportGuideTemplate(guide);
                            } else {
                              downloadGuideTemplateFile(createGuideTemplateFromGuide(guide));
                            }
                          }}
                          aria-label={`Export ${guide.name} template`}
                          className="studio-chip min-h-9 gap-1 px-2 text-[10.5px]"
                        >
                          <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                          <span>.guratguide</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onExportGuideObj) {
                              onExportGuideObj(guide.id);
                            } else if (engine) {
                              const res = engine.exportGuideAsObj(guide.id);
                              if (res) downloadGuideObjFile(res.name, res.objText);
                            }
                          }}
                          aria-label={`Export ${guide.name} OBJ`}
                          className="studio-chip min-h-9 px-2 text-[10.5px]"
                        >
                          OBJ
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Back (Environment & Lighting) tab */
        <div
          role="tabpanel"
          id={`${idPrefix}-panel-environment`}
          aria-labelledby={`${idPrefix}-tab-environment`}
          className="studio-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto p-3.5"
        >
          {/* UI Studio Theme */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Studio Theme
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={`studio-chip gap-1.5 ${theme === 'light' ? 'studio-chip-active' : ''}`}
              >
                <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Light Studio</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`studio-chip gap-1.5 ${theme === 'dark' ? 'studio-chip-active' : ''}`}
              >
                <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Dark Studio</span>
              </button>
            </div>
          </div>

          {/* Navigation Mode */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Navigation
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => engine?.setNavigationMode('mouse')}
                aria-pressed={navigationMode === 'mouse'}
                className={`studio-chip gap-1.5 ${
                  navigationMode === 'mouse' ? 'studio-chip-active' : ''
                }`}
              >
                <Mouse className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Mouse</span>
              </button>
              <button
                type="button"
                onClick={() => engine?.setNavigationMode('trackpad')}
                aria-pressed={navigationMode === 'trackpad'}
                className={`studio-chip gap-1.5 ${
                  navigationMode === 'trackpad' ? 'studio-chip-active' : ''
                }`}
              >
                <Laptop className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Trackpad</span>
              </button>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Environment Presets */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Backdrop
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {ENVIRONMENT_PRESETS.map((preset) => {
                const active = environment.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => engine?.applyEnvironmentPreset(preset.id)}
                    aria-pressed={active}
                    className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border p-1.5 transition-all ${
                      active
                        ? 'border-[var(--studio-active-bg)] ring-1 ring-[var(--studio-active-bg)]'
                        : 'border-[var(--studio-border)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <span
                      className="h-6 w-full rounded-lg border border-black/10"
                      style={{ backgroundColor: preset.backgroundColor }}
                    />
                    <span className="w-full truncate text-center text-[10px] font-medium text-[var(--studio-fg-muted)]">
                      {preset.name}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <label htmlFor={`${idPrefix}-bg-color`} className="text-[12px] font-medium">
                Custom Color
              </label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] uppercase text-[var(--studio-fg-muted)]">
                  {environment.backgroundColor}
                </span>
                <input
                  id={`${idPrefix}-bg-color`}
                  type="color"
                  aria-label="Custom background color"
                  value={environment.backgroundColor}
                  onChange={(e) =>
                    engine?.updateEnvironment({
                      backgroundColor: e.target.value,
                      presetId: 'custom',
                    })
                  }
                  className="h-10 w-10 cursor-pointer rounded-lg border border-[var(--studio-border)] bg-transparent p-0.5"
                />
              </div>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Grid */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">Ground Grid</span>
              <button
                type="button"
                onClick={() =>
                  engine?.updateEnvironment({ showGrid: !environment.showGrid })
                }
                aria-label="Toggle Ground Grid"
                aria-pressed={environment.showGrid}
                className={`studio-chip px-3 ${
                  environment.showGrid ? 'studio-chip-active' : ''
                }`}
              >
                {environment.showGrid ? 'On' : 'Off'}
              </button>
            </div>
            <div
              className={`flex flex-col gap-1 ${environment.showGrid ? '' : 'opacity-45'}`}
            >
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor={`${idPrefix}-grid-opacity`} className="font-medium">
                  Grid Opacity
                </label>
                <span className="tabular-nums text-[var(--studio-fg-muted)]">
                  {Math.round(environment.gridOpacity * 100)}%
                </span>
              </div>
              <input
                id={`${idPrefix}-grid-opacity`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={!environment.showGrid}
                value={environment.gridOpacity}
                onChange={(e) =>
                  engine?.updateEnvironment({ gridOpacity: Number(e.target.value) })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Studio Lighting */}
          <div className="flex flex-col gap-2.5">
            <SunTrackball
              azimuthRad={environment.lightAzimuth}
              elevationRad={environment.lightElevation}
              sunMode={environment.sunMode}
              onChangeLight={(lightAzimuth, lightElevation) =>
                engine?.updateEnvironment({ lightAzimuth, lightElevation })
              }
              onChangeSunMode={(sunMode) => engine?.updateEnvironment({ sunMode })}
            />

            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">Ground Shadow</span>
              <button
                type="button"
                onClick={() =>
                  engine?.updateEnvironment({ shadowsEnabled: !environment.shadowsEnabled })
                }
                aria-label="Ground Shadow"
                aria-pressed={environment.shadowsEnabled}
                className={`studio-chip px-3 ${
                  environment.shadowsEnabled ? 'studio-chip-active' : ''
                }`}
              >
                {environment.shadowsEnabled ? 'On' : 'Off'}
              </button>
            </div>
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* 3D Practical Lights Manager */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                3D Practical Lights
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => engine?.addSceneLight('point')}
                className="studio-chip gap-1 px-2 text-[11.5px]"
              >
                <Lightbulb className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>+ Point Light</span>
              </button>
              <button
                type="button"
                onClick={() => engine?.addSceneLight('spot')}
                className="studio-chip gap-1 px-2 text-[11.5px]"
              >
                <Lightbulb className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>+ Spot Light</span>
              </button>
            </div>

            {lights.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--studio-border)] px-3 py-4 text-center text-[11.5px] text-[var(--studio-fg-muted)]">
                No lights added yet. Add a Point or Spot light to cast practical glow.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {lights.map((light) => {
                  const isSelected = selectedLightId === light.id;
                  const intensityVal =
                    draftLightValue?.id === light.id && draftLightValue.field === 'intensity'
                      ? draftLightValue.value
                      : light.intensity;
                  const distanceVal =
                    draftLightValue?.id === light.id && draftLightValue.field === 'distance'
                      ? draftLightValue.value
                      : light.distance;

                  return (
                    <div
                      key={light.id}
                      className={`flex flex-col gap-2 rounded-2xl border p-2 transition-colors ${
                        isSelected
                          ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                          : 'border-[var(--studio-border)] bg-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <label
                          title={`Color for ${light.name}`}
                          className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--studio-hover)]"
                        >
                          <span
                            className="h-4 w-4 rounded-full border border-black/20"
                            style={{ backgroundColor: light.color }}
                          />
                          <input
                            type="color"
                            aria-label={`Color for ${light.name}`}
                            value={light.color}
                            onChange={(e) =>
                              engine?.updateSceneLight(light.id, { color: e.target.value })
                            }
                            className="sr-only"
                          />
                        </label>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[12px] font-medium">{light.name}</span>
                          <span className="text-[10px] uppercase tracking-wide text-[var(--studio-fg-muted)]">
                            {light.kind}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            engine?.updateSceneLight(light.id, { visible: !light.visible })
                          }
                          aria-label={`${light.visible ? 'Hide' : 'Show'} ${light.name}`}
                          className="studio-btn h-10 w-10"
                        >
                          {light.visible ? (
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 opacity-45" strokeWidth={1.7} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => engine?.selectLight(isSelected ? null : light.id)}
                          aria-label={`Select to move ${light.name}`}
                          aria-pressed={isSelected}
                          title="Select to Move"
                          className={`studio-btn h-10 w-10 ${isSelected ? 'studio-btn-active' : ''}`}
                        >
                          <Move className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          onClick={() => engine?.deleteSceneLight(light.id)}
                          aria-label={`Delete ${light.name}`}
                          className="studio-btn studio-btn-danger h-10 w-10"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                      </div>

                      <div className="flex flex-col gap-1 border-t border-[var(--studio-divider)] px-1 pt-1.5">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label htmlFor={`${idPrefix}-${light.id}-int`} className="font-medium">
                              Intensity
                            </label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {intensityVal.toFixed(1)}
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-${light.id}-int`}
                            type="range"
                            aria-label={`Intensity for ${light.name}`}
                            min={0}
                            max={15}
                            step={0.1}
                            value={intensityVal}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              if (
                                pendingLightRef.current &&
                                (pendingLightRef.current.id !== light.id ||
                                  pendingLightRef.current.field !== 'intensity')
                              ) {
                                commitPendingLight();
                              }
                              pendingLightRef.current = {
                                id: light.id,
                                field: 'intensity',
                                value: next,
                              };
                              setDraftLightValue({
                                id: light.id,
                                field: 'intensity',
                                value: next,
                              });
                            }}
                            onPointerUp={commitPendingLight}
                            onPointerCancel={commitPendingLight}
                            onKeyUp={commitPendingLight}
                            onBlur={commitPendingLight}
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label htmlFor={`${idPrefix}-${light.id}-dist`} className="font-medium">
                              Distance
                            </label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {distanceVal.toFixed(1)}
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-${light.id}-dist`}
                            type="range"
                            aria-label={`Distance for ${light.name}`}
                            min={1}
                            max={30}
                            step={0.5}
                            value={distanceVal}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              if (
                                pendingLightRef.current &&
                                (pendingLightRef.current.id !== light.id ||
                                  pendingLightRef.current.field !== 'distance')
                              ) {
                                commitPendingLight();
                              }
                              pendingLightRef.current = {
                                id: light.id,
                                field: 'distance',
                                value: next,
                              };
                              setDraftLightValue({
                                id: light.id,
                                field: 'distance',
                                value: next,
                              });
                            }}
                            onPointerUp={commitPendingLight}
                            onPointerCancel={commitPendingLight}
                            onKeyUp={commitPendingLight}
                            onBlur={commitPendingLight}
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="flex items-center justify-between pt-0.5">
                          <span className="text-[11.5px] font-medium">Ground Pool</span>
                          <button
                            type="button"
                            onClick={() =>
                              engine?.updateSceneLight(light.id, {
                                castGroundPool: !light.castGroundPool,
                              })
                            }
                            aria-label={`Ground Pool for ${light.name}`}
                            aria-pressed={light.castGroundPool}
                            className={`studio-chip px-3 text-[11px] ${
                              light.castGroundPool ? 'studio-chip-active' : ''
                            }`}
                          >
                            {light.castGroundPool ? 'On' : 'Off'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Rendering & Atmosphere */}
          <div className="flex flex-col gap-2.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Shading & Atmosphere
            </span>

            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">Toon Shading</span>
              <button
                type="button"
                onClick={() =>
                  engine?.updateEnvironment({ toonShading: !environment.toonShading })
                }
                aria-label="Toon Shading"
                aria-pressed={environment.toonShading}
                className={`studio-chip px-3 ${
                  environment.toonShading ? 'studio-chip-active' : ''
                }`}
              >
                {environment.toonShading ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">Selective Bloom</span>
                <button
                  type="button"
                  onClick={() =>
                    engine?.updateEnvironment({ bloomEnabled: !environment.bloomEnabled })
                  }
                  aria-label="Selective Bloom"
                  aria-pressed={environment.bloomEnabled}
                  className={`studio-chip px-3 ${
                    environment.bloomEnabled ? 'studio-chip-active' : ''
                  }`}
                >
                  {environment.bloomEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div
                className={`flex flex-col gap-0.5 ${environment.bloomEnabled ? '' : 'opacity-45'}`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-bloom-strength`} className="font-medium">
                    Bloom Strength
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {environment.bloomStrength.toFixed(2)}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-bloom-strength`}
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  disabled={!environment.bloomEnabled}
                  value={environment.bloomStrength}
                  onChange={(e) =>
                    engine?.updateEnvironment({ bloomStrength: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">Paper Grain</span>
                <button
                  type="button"
                  onClick={() =>
                    engine?.updateEnvironment({
                      paperGrainEnabled: !environment.paperGrainEnabled,
                    })
                  }
                  aria-label="Paper Grain"
                  aria-pressed={environment.paperGrainEnabled}
                  className={`studio-chip px-3 ${
                    environment.paperGrainEnabled ? 'studio-chip-active' : ''
                  }`}
                >
                  {environment.paperGrainEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Surface Texture
                </span>
                <div
                  role="group"
                  aria-label="Surface Texture"
                  className="grid grid-cols-2 gap-1"
                >
                  {SURFACE_TEXTURES.map((tex) => {
                    const active = activeTexture === tex.id;
                    return (
                      <button
                        key={tex.id}
                        type="button"
                        onClick={() =>
                          engine?.updateEnvironment({ surfaceTexture: tex.id })
                        }
                        aria-pressed={active}
                        title={tex.description}
                        className={`studio-chip justify-start truncate px-2.5 text-[11px] ${
                          active ? 'studio-chip-active' : ''
                        }`}
                      >
                        <span className="truncate">{tex.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className={`flex flex-col gap-0.5 ${
                  activeTexture !== 'smooth' || environment.paperGrainEnabled
                    ? ''
                    : 'opacity-45'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-grain-intensity`} className="font-medium">
                    Grain Intensity
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round(environment.paperGrainIntensity * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-grain-intensity`}
                  type="range"
                  min={0}
                  max={0.6}
                  step={0.01}
                  disabled={activeTexture === 'smooth' && !environment.paperGrainEnabled}
                  value={Math.min(0.6, environment.paperGrainIntensity)}
                  onChange={(e) =>
                    engine?.updateEnvironment({ paperGrainIntensity: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Depth of Field */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">Depth of Field</span>
                <button
                  type="button"
                  onClick={() =>
                    engine?.updateEnvironment({ dofEnabled: !environment.dofEnabled })
                  }
                  aria-label="Depth of Field"
                  aria-pressed={environment.dofEnabled}
                  className={`studio-chip px-3 ${
                    environment.dofEnabled ? 'studio-chip-active' : ''
                  }`}
                >
                  {environment.dofEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className={`flex flex-col gap-0.5 ${environment.dofEnabled ? '' : 'opacity-45'}`}>
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-dof-focus`} className="font-medium">
                    Focus
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {environment.dofFocus.toFixed(1)}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-dof-focus`}
                  type="range"
                  aria-label="Focus"
                  min={1}
                  max={40}
                  step={0.5}
                  disabled={!environment.dofEnabled}
                  value={environment.dofFocus}
                  onChange={(e) =>
                    engine?.updateEnvironment({ dofFocus: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-dof-aperture`} className="font-medium">
                    Aperture
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {(environment.dofAperture * 1000).toFixed(1)}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-dof-aperture`}
                  type="range"
                  aria-label="Aperture"
                  min={0}
                  max={0.02}
                  step={0.0005}
                  disabled={!environment.dofEnabled}
                  value={environment.dofAperture}
                  onChange={(e) =>
                    engine?.updateEnvironment({ dofAperture: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Pixelate */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">Pixelate</span>
                <button
                  type="button"
                  onClick={() =>
                    engine?.updateEnvironment({
                      pixelateEnabled: !environment.pixelateEnabled,
                    })
                  }
                  aria-label="Pixelate"
                  aria-pressed={environment.pixelateEnabled}
                  className={`studio-chip px-3 ${
                    environment.pixelateEnabled ? 'studio-chip-active' : ''
                  }`}
                >
                  {environment.pixelateEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div
                className={`flex flex-col gap-0.5 ${
                  environment.pixelateEnabled ? '' : 'opacity-45'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-pixel-size`} className="font-medium">
                    Pixel Size
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {environment.pixelateSize}px
                  </span>
                </div>
                <input
                  id={`${idPrefix}-pixel-size`}
                  type="range"
                  aria-label="Pixel size"
                  min={2}
                  max={16}
                  step={1}
                  disabled={!environment.pixelateEnabled}
                  value={environment.pixelateSize}
                  onChange={(e) =>
                    engine?.updateEnvironment({ pixelateSize: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
