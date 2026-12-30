import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Copy,
  Download,
  Pencil,
  PenLine,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BRUSH_PRESETS,
  getBrushPreset,
  type BrushCategory,
  type BrushPreset,
  type CustomBrushDefinition,
} from '../../engine/brushes/BrushPresets';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import { deserializeBrushFile } from '../../storage/BrushSerializer';
import { useGuratStore } from '../store/useGuratStore';
import {
  createCustomBrushId,
  downloadBrushFile,
  getBrushGeometryTag,
} from './CustomBrushModal';

export type ImportBrushResult =
  | { ok: true; brush: CustomBrushDefinition }
  | { ok: false; error: string };

export interface BrushLibraryPopoverProps {
  onImportBrushFile?: (file: File) => Promise<ImportBrushResult> | ImportBrushResult;
  onDeleteCustomBrush?: (id: string) => Promise<void> | void;
  onExportCustomBrush?: (brush: CustomBrushDefinition) => void;
}

const CATEGORIES: ReadonlyArray<{ id: BrushCategory; label: string }> = [
  { id: 'sketch', label: 'Sketch' },
  { id: 'ink', label: 'Ink' },
  { id: 'paint', label: 'Paint' },
  { id: 'marker', label: 'Marker' },
  { id: 'sculpt', label: '3D Sculpt' },
  { id: 'nature', label: 'Nature' },
  { id: 'pattern', label: 'FX & Pattern' },
  { id: 'custom', label: 'Custom' },
];

function BrushStrokePreview({ preset }: { preset: BrushPreset }) {
  const isGlow = preset.defaultMaterialMode === 'glow';
  const strokeOpacity = Math.max(0.45, Math.min(1, preset.defaultOpacity));

  if (preset.builder === 'scatter') {
    const isLeaf = preset.grainTextureId === 'leaf';
    const isSpray = preset.grainTextureId === 'spray';
    const isCloud = preset.grainTextureId === 'cloud';
    const dots = [
      [12, 18, 0.7],
      [23, 12, 1.0],
      [34, 16, 0.85],
      [45, 11, 0.95],
      [56, 15, 1.05],
      [68, 12, 0.8],
    ];
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[68px] shrink-0" aria-hidden="true">
        {isLeaf
          ? dots.map(([x, y, s], i) => (
              <ellipse
                key={i}
                cx={x}
                cy={y}
                rx={4.1 * s}
                ry={2 * s}
                transform={`rotate(${i % 2 === 0 ? -32 : 28} ${x} ${y})`}
                fill="currentColor"
                opacity={strokeOpacity * (0.65 + (i % 3) * 0.14)}
              />
            ))
          : isSpray
            ? [
                [12, 17, 1.3], [17, 13, 1.0], [21, 20, 1.5], [26, 12, 1.8],
                [32, 16, 1.2], [38, 11, 1.7], [43, 18, 1.2], [49, 13, 2.0],
                [54, 19, 1.1], [59, 12, 1.5], [64, 16, 1.9], [70, 12, 1.1],
              ].map(([x, y, r], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={r}
                  fill="currentColor"
                  opacity={strokeOpacity * (0.35 + ((i * 37) % 60) / 100)}
                />
              ))
            : isCloud
              ? dots.map(([x, y, s], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={4.2 * s}
                    fill="currentColor"
                    opacity={strokeOpacity * 0.42}
                  />
                ))
              : dots.map(([x, y, s], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={2.4 * s}
                    fill="currentColor"
                    opacity={strokeOpacity}
                  />
                ))}
      </svg>
    );
  }

  if (preset.builder === 'ribbon') {
    const isCalligraphy = preset.nibAngle !== undefined;
    const d = isCalligraphy
      ? 'M 8 20 C 20 7, 34 21, 46 11 C 56 4, 65 18, 72 10 L 70 15 C 62 22, 54 10, 44 17 C 32 25, 19 12, 9 22 Z'
      : 'M 8 18 C 22 9, 38 20, 52 12 C 61 8, 67 11, 73 13 C 67 13, 61 11, 52 16 C 38 24, 22 14, 8 18 Z';
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[68px] shrink-0" aria-hidden="true">
        <path d={d} fill="currentColor" opacity={strokeOpacity} />
      </svg>
    );
  }

  if (preset.builder === 'textured-ribbon') {
    const width =
      preset.grainTextureId === 'pencil'
        ? 2.4
        : preset.grainTextureId === 'watercolor' || preset.grainTextureId === 'ink-wash'
          ? 8.5
          : preset.grainTextureId === 'charcoal' || preset.grainTextureId === 'chalk'
            ? 6.8
            : 5.8;
    const isBristle = preset.grainTextureId === 'bristle' || preset.grainTextureId === 'fur';
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[68px] shrink-0" aria-hidden="true">
        <path
          d="M 8 19 C 22 7, 37 21, 52 11 C 61 6, 68 14, 73 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          opacity={strokeOpacity * (isBristle ? 0.52 : 0.72)}
          strokeDasharray={
            preset.grainTextureId === 'charcoal' || preset.grainTextureId === 'chalk'
              ? '1.6 1.2'
              : preset.grainTextureId === 'hatch'
                ? '3 2'
                : undefined
          }
        />
        <path
          d="M 10 18 C 24 8, 39 20, 54 12 C 62 8, 68 13, 72 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={Math.max(1.1, width * 0.35)}
          strokeLinecap="round"
          opacity={strokeOpacity * 0.45}
          strokeDasharray={isBristle ? '12 3 7 2' : undefined}
        />
      </svg>
    );
  }

  const baseWidth = Math.max(1.8, Math.min(7.8, preset.defaultSize * 78));
  return (
    <svg viewBox="0 0 80 28" className="h-7 w-[68px] shrink-0" aria-hidden="true">
      {isGlow ? (
        <path
          d="M 9 19 C 23 6, 38 22, 52 11 C 61 6, 68 14, 73 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={baseWidth + 5}
          strokeLinecap="round"
          opacity={0.24}
        />
      ) : null}
      <path
        d="M 9 19 C 23 6, 38 22, 52 11 C 61 6, 68 14, 73 11"
        fill="none"
        stroke="currentColor"
        strokeWidth={baseWidth}
        strokeLinecap="round"
        opacity={strokeOpacity}
      />
      {baseWidth >= 4.5 && !isGlow ? (
        <path
          d="M 11 17.5 C 24 5.5, 39 20.5, 52 10 C 60 5.5, 67 12.5, 71 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.1}
          strokeLinecap="round"
          opacity={0.2}
          style={{ mixBlendMode: 'screen' }}
        />
      ) : null}
    </svg>
  );
}

export function BrushLibraryPopover({
  onImportBrushFile,
  onDeleteCustomBrush,
  onExportCustomBrush,
}: BrushLibraryPopoverProps = {}) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const handedness = useGuratStore((s) => s.handedness);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const openCustomBrushStudio = useGuratStore((s) => s.openCustomBrushStudio);
  const showToast = useGuratStore((s) => s.showToast);

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const popoverRef = useRef<HTMLElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<BrushCategory>(() => {
    const preset = getBrushPreset(snapshot.brushId);
    return brushRegistry.hasBuiltIn(preset.id) ? preset.category : 'custom';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [registryVersion, setRegistryVersion] = useState(0);

  useEffect(() => {
    return brushRegistry.subscribe(() => {
      setRegistryVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    if (openPopover === 'brush') {
      const preset = getBrushPreset(snapshot.brushId);
      setCategory(brushRegistry.hasBuiltIn(preset.id) ? preset.category : 'custom');
      setImportError(null);
    }
  }, [openPopover, snapshot.brushId]);

  useEffect(() => {
    if (openPopover !== 'brush') return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      if (el?.closest('[aria-label="Brush controls"]')) return;
      setOpenPopover('none');
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openPopover, setOpenPopover]);

  const userBrushes = useMemo<CustomBrushDefinition[]>(() => {
    const regBrushes = brushRegistry.getUserBrushes();
    if (registryVersion > 0 || regBrushes.length > 0) return regBrushes;
    return snapshot.customBrushes ?? [];
  }, [registryVersion, snapshot.customBrushes]);

  const customBrushIds = useMemo(
    () => new Set(userBrushes.map((b) => b.id)),
    [userBrushes],
  );

  if (openPopover !== 'brush') return null;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const filtered = isSearching
    ? [...BRUSH_PRESETS, ...userBrushes].filter((preset) => {
        const tag = getBrushGeometryTag(preset).toLowerCase();
        return (
          preset.name.toLowerCase().includes(trimmedQuery) ||
          (preset.description ?? '').toLowerCase().includes(trimmedQuery) ||
          preset.category.toLowerCase().includes(trimmedQuery) ||
          preset.grainTextureId.toLowerCase().includes(trimmedQuery) ||
          tag.includes(trimmedQuery)
        );
      })
    : category === 'custom'
      ? userBrushes
      : BRUSH_PRESETS.filter((preset) => preset.category === category);

  const selectionCount = snapshot.selectedStrokeIds.length;
  const totalBrushCount = BRUSH_PRESETS.length + userBrushes.length;

  const handleSelectBrush = (preset: BrushPreset) => {
    if (!engine) return;
    engine.setBrush(preset.id);
    if (selectionCount > 0) {
      engine.restyleSelected({
        brushId: preset.id,
        size: preset.defaultSize,
        materialPatch: {
          mode: preset.defaultMaterialMode,
          opacity: preset.defaultOpacity,
        },
      });
    }
  };

  const handleImportChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      if (onImportBrushFile) {
        const result = await onImportBrushFile(file);
        if (!result.ok) {
          setImportError(result.error);
          return;
        }
        setSearchQuery('');
        setCategory('custom');
        return;
      }

      const text = await file.text();
      const parsed = deserializeBrushFile(text);
      if (!parsed.ok) {
        setImportError(parsed.error);
        return;
      }
      const nextBrush: CustomBrushDefinition = {
        ...parsed.brush,
        id: brushRegistry.hasBuiltIn(parsed.brush.id)
          ? createCustomBrushId(parsed.brush.name)
          : parsed.brush.id,
        isBuiltIn: false,
      };
      brushRegistry.upsertUserBrush(nextBrush);
      engine?.refreshBrushes();
      engine?.setBrush(nextBrush.id);
      setSearchQuery('');
      setCategory('custom');
      showToast(`Imported custom brush: ${nextBrush.name}`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import .guratbrush file.');
    }
  };

  const handleExportBrush = (brush: CustomBrushDefinition) => {
    if (brush.lockedSource === true) return;
    if (onExportCustomBrush) {
      onExportCustomBrush(brush);
      return;
    }
    try {
      downloadBrushFile(brush);
      showToast(`Exported ${brush.name}`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to export brush.');
    }
  };

  const handleDeleteBrush = async (id: string) => {
    setImportError(null);
    try {
      if (onDeleteCustomBrush) {
        await onDeleteCustomBrush(id);
        return;
      }
      brushRegistry.removeUserBrush(id);
      if (snapshot.brushId === id) {
        engine?.setBrush('technical-pen');
      }
      engine?.refreshBrushes();
      showToast('Deleted custom brush');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to delete custom brush.');
    }
  };

  return (
    <section
      ref={popoverRef}
      aria-label="Brush Library"
      className={`studio-popover fixed top-1/2 z-30 flex max-h-[calc(100vh-112px)] w-[min(380px,calc(100vw-84px))] -translate-y-1/2 flex-col overflow-hidden rounded-[22px] ${
        isLeftHanded ? 'right-[74px] sm:right-[78px]' : 'left-[74px] sm:left-[78px]'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold tracking-tight">Brushes</h2>
          <p className="truncate text-[11px] text-[var(--studio-fg-muted)]">
            {selectionCount > 0
              ? `Restyling ${selectionCount} selected`
              : `${totalBrushCount} presets (${userBrushes.length} custom)`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpenPopover('none')}
          aria-label="Close Brush Library"
          className="studio-btn -mr-1.5 shrink-0"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Search + Custom Brush & Import Actions */}
      <div className="flex flex-col gap-2 px-3 pb-2">
        <div className="relative flex items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--studio-fg-muted)]"
            strokeWidth={1.85}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search brushes"
            placeholder="Search 48+ brushes..."
            className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-8 pr-9 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
          />
          {isSearching ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear brush search"
              className="studio-btn absolute right-0 min-h-10 min-w-10"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-1.5">
          <button
            type="button"
            onClick={() => openCustomBrushStudio(null)}
            className="studio-chip studio-chip-active gap-1.5 px-3 text-[11.5px]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>Custom Brush</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".guratbrush,.json"
            aria-label="Import brush file"
            onChange={(e) => {
              void handleImportChange(e);
            }}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="studio-chip gap-1.5 px-3 text-[11.5px]"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Import</span>
          </button>
        </div>

        {importError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-2.5 py-2 text-[11.5px] leading-snug text-[var(--studio-danger)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 break-words">{importError}</span>
          </div>
        ) : null}
      </div>

      {/* Category tabs (8 categories, 4x2 pill bar) */}
      <div
        role="tablist"
        aria-label="Brush categories"
        className="mx-3 mb-2 grid grid-cols-4 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
      >
        {CATEGORIES.map((tab) => {
          const active = !isSearching && category === tab.id;
          const isCustomTab = tab.id === 'custom';
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSearchQuery('');
                setCategory(tab.id);
              }}
              className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1 text-[10.5px] font-medium leading-tight tracking-tight transition-colors ${
                active
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {isCustomTab && userBrushes.length > 0 ? (
                <span
                  className={`inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] tabular-nums ${
                    active
                      ? 'bg-[var(--studio-active-fg)]/20 text-[var(--studio-active-fg)]'
                      : 'bg-[var(--studio-hover)] text-[var(--studio-fg)]'
                  }`}
                >
                  {userBrushes.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Brush list */}
      <div className="studio-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-3 pt-0.5">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--studio-border)] px-4 py-6 text-center">
            <p className="text-[12px] font-medium text-[var(--studio-fg)]">
              {isSearching
                ? 'No brushes match your search'
                : 'No custom brushes yet'}
            </p>
            <p className="text-[11px] text-[var(--studio-fg-muted)]">
              {isSearching
                ? 'Try another brush name, grain texture, or Flat / 3D Tube / Scatter.'
                : 'Create a custom brush or import a .guratbrush file.'}
            </p>
          </div>
        ) : (
          filtered.map((preset) => {
            const active = snapshot.brushId === preset.id;
            const isUserCustom = customBrushIds.has(preset.id);
            const geometryTag = getBrushGeometryTag(preset);

            return (
              <div
                key={preset.id}
                className={`flex flex-col rounded-2xl border transition-colors ${
                  active
                    ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-sm'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                }`}
              >
                <div className="flex items-center gap-1 pr-1">
                  <button
                    type="button"
                    onClick={() => handleSelectBrush(preset)}
                    aria-pressed={active}
                    className="flex min-h-[50px] min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-2.5 py-1.5 text-left"
                  >
                    <BrushStrokePreview preset={preset} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium leading-tight tracking-tight">
                          {preset.name}
                        </span>
                      </div>
                      <span
                        className={`mt-0.5 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                          active
                            ? 'bg-[var(--studio-active-fg)]/18 text-[var(--studio-active-fg)]'
                            : 'bg-[var(--studio-hover)] text-[var(--studio-fg-muted)]'
                        }`}
                      >
                        {geometryTag}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => openCustomBrushStudio(preset.id)}
                    aria-label={
                      isUserCustom
                        ? `Edit ${preset.name}`
                        : `Customize ${preset.name}`
                    }
                    title={
                      isUserCustom
                        ? `Edit ${preset.name}`
                        : `Duplicate and customize ${preset.name}`
                    }
                    className={`studio-btn shrink-0 ${
                      active
                        ? 'text-[var(--studio-active-fg)] hover:bg-white/15'
                        : 'text-[var(--studio-fg-muted)]'
                    }`}
                  >
                    {isUserCustom ? (
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                    ) : (
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                </div>

                {isUserCustom ? (
                  <div
                    className={`flex items-center justify-end gap-1 border-t px-2 py-1 ${
                      active ? 'border-white/15' : 'border-[var(--studio-divider)]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={preset.lockedSource === true}
                      onClick={() => handleExportBrush(preset)}
                      aria-label={`Export ${preset.name}`}
                      title={
                        preset.lockedSource === true
                          ? 'Subscriber brush cannot be exported'
                          : `Export ${preset.name} as .guratbrush`
                      }
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        active
                          ? 'text-[var(--studio-active-fg)] hover:bg-white/15 disabled:hover:bg-transparent'
                          : 'text-[var(--studio-fg-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] disabled:hover:bg-transparent disabled:hover:text-[var(--studio-fg-muted)]'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Export</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleDeleteBrush(preset.id);
                      }}
                      aria-label={`Delete ${preset.name}`}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'text-[var(--studio-active-fg)] hover:bg-red-500/25'
                          : 'text-[var(--studio-danger)] hover:bg-[var(--studio-danger-bg)]'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Delete</span>
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Quick stroke feel controls */}
      <div className="flex flex-col gap-1.5 border-t border-[var(--studio-divider)] px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => engine?.setPressureEnabled(!snapshot.pressureEnabled)}
            aria-label="Pressure Sensitivity"
            aria-pressed={snapshot.pressureEnabled}
            className={`studio-chip gap-1.5 px-2.5 text-[11px] ${
              snapshot.pressureEnabled ? 'studio-chip-active' : ''
            }`}
          >
            <PenLine className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Pressure</span>
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-1">
            <div className="flex items-center justify-between text-[10.5px]">
              <label htmlFor={`${idPrefix}-stab`} className="font-medium text-[var(--studio-fg-muted)]">
                Stabilization
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                {Math.round(snapshot.stabilization * 100)}%
              </span>
            </div>
            <input
              id={`${idPrefix}-stab`}
              type="range"
              aria-label="Stroke Stabilization"
              min={0}
              max={1}
              step={0.01}
              value={snapshot.stabilization}
              onChange={(e) => engine?.setStabilization(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
