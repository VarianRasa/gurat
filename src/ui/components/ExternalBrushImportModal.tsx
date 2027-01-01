import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, Upload, X } from 'lucide-react';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import type {
  BrushPackId,
  CustomBrushDefinition,
  GrainTextureId,
} from '../../engine/core/types';
import {
  apply3DConversionMode,
  type Conversion3DMode,
  type ExternalBrushFormat,
  type ImportedBrushCandidate,
} from '../../storage/ExternalBrushImporter';
import { useGuratStore } from '../store/useGuratStore';
import { BrushPackIcon } from './BrushPackIcons';
import { createCustomBrushId } from './CustomBrushModal';

export interface ExternalBrushImportModalProps {
  open: boolean;
  fileName: string;
  format: ExternalBrushFormat;
  candidates: ImportedBrushCandidate[];
  warnings: string[];
  truncatedCount: number;
  isSaving?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirmImport: (brushes: CustomBrushDefinition[]) => Promise<void> | void;
}

const FORMAT_LABELS: Record<ExternalBrushFormat, string> = {
  'procreate-brushset': 'Procreate Brushset',
  'procreate-brush': 'Procreate Brush',
  'krita-kpp': 'Krita Preset (.kpp)',
  'krita-bundle': 'Krita Bundle (.bundle)',
  'csp-sut': 'Clip Studio (.sut)',
  'photoshop-abr': 'Photoshop ABR',
  'gimp-gbr': 'GIMP GBR',
  mypaint: 'MyPaint MYB',
  'png-tip': 'PNG Brush Tip',
  guratbrush: 'Gurat Brush',
};

const CONVERSION_MODES: ReadonlyArray<{
  id: Conversion3DMode;
  label: string;
  hint: string;
}> = [
  { id: 'textured-ribbon', label: 'Textured Ribbon', hint: 'Flat alpha ribbon' },
  { id: 'tube', label: '3D Tube', hint: 'Solid round volume' },
  { id: 'scatter', label: 'Scatter Stamp', hint: 'Jittered 3D dabs' },
  { id: 'multi-bristle', label: 'Multi-Bristle', hint: 'Layered strands' },
];

const MAX_VISIBLE_WARNINGS = 4;

function pickDefaultConversionMode(
  candidates: ImportedBrushCandidate[],
): Conversion3DMode {
  if (candidates.length === 0) {
    return 'textured-ribbon';
  }
  let scatterCount = 0;
  let bristleCount = 0;
  let tubeCount = 0;
  for (const candidate of candidates) {
    const builder = candidate.baseDefinition.builder;
    if (builder === 'scatter') scatterCount += 1;
    else if (builder === 'multi-bristle') bristleCount += 1;
    else if (builder === 'tube') tubeCount += 1;
  }
  if (scatterCount > candidates.length / 2) return 'scatter';
  if (bristleCount > candidates.length / 2) return 'multi-bristle';
  if (tubeCount > candidates.length / 2) return 'tube';
  return 'textured-ribbon';
}

function formatGrainLabel(grainId: GrainTextureId): string {
  if (grainId === 'mypaint-charcoal') return 'MyPaint Charcoal';
  return grainId
    .split('-')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function pickFallbackPackIcon(
  format: ExternalBrushFormat,
  grainId: GrainTextureId,
): BrushPackId | 'all' {
  if (grainId === 'mypaint-charcoal' || grainId === 'charcoal' || grainId === 'conte') {
    return 'charcoal-conte';
  }
  if (grainId === 'pencil' || grainId === 'hatch' || grainId === 'crosshatch') {
    return 'pencils-graphite';
  }
  if (grainId === 'sumi-dry' || grainId === 'sumi' || grainId === 'ink-wash') {
    return 'calligraphy-sumi';
  }
  if (grainId === 'watercolor') return 'watercolor-wash';
  if (grainId === 'oil-bristle') return 'oil-impasto';
  if (grainId === 'gouache') return 'gouache-tempera';
  if (grainId === 'airbrush' || grainId === 'spray') return 'airbrush-mist';
  if (grainId === 'pastel' || grainId === 'chalk') return 'pastels-chalk';
  if (grainId === 'leaf' || grainId === 'grass' || grainId === 'petal') {
    return 'botanical-foliage';
  }
  if (grainId === 'fur' || grainId === 'feather-barb') return 'hair-fur-feathers';
  if (format === 'mypaint') return 'mypaint-natural-media';
  return 'all';
}

function buildNameDrafts(candidates: ImportedBrushCandidate[]): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const candidate of candidates) {
    drafts[candidate.tempId] = candidate.name;
  }
  return drafts;
}

export function ExternalBrushImportModal(props: ExternalBrushImportModalProps) {
  if (!props.open) return null;
  const batchKey = `${props.fileName}\0${props.format}\0${props.candidates.map((c) => c.tempId).join('\0')}`;
  return <ExternalBrushImportModalContent key={batchKey} {...props} />;
}

function ExternalBrushImportModalContent({
  fileName,
  format,
  candidates,
  warnings,
  truncatedCount,
  isSaving = false,
  error = null,
  onClose,
  onConfirmImport,
}: ExternalBrushImportModalProps) {
  const theme = useGuratStore((s) => s.theme);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(candidates.map((c) => c.tempId)),
  );
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>(() =>
    buildNameDrafts(candidates),
  );
  const [conversionMode, setConversionMode] = useState<Conversion3DMode>(() =>
    pickDefaultConversionMode(candidates),
  );
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSaving, onClose]);

  const dedupedWarnings = useMemo(() => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const warning of warnings) {
      const cleaned = warning.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      unique.push(cleaned);
    }
    return unique;
  }, [warnings]);

  const totalCount = candidates.length;
  const selectedCount = candidates.reduce(
    (count, candidate) => (selectedIds.has(candidate.tempId) ? count + 1 : count),
    0,
  );
  const formatBadge = FORMAT_LABELS[format] ?? 'External Brush';
  const activeError = error ?? localError;
  const hasNoticeBanner = truncatedCount > 0 || dedupedWarnings.length > 0;
  const visibleWarnings = dedupedWarnings.slice(0, MAX_VISIBLE_WARNINGS);
  const hiddenWarningCount = Math.max(0, dedupedWarnings.length - visibleWarnings.length);

  const toggleCandidate = (tempId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) {
        next.delete(tempId);
      } else {
        next.add(tempId);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(candidates.map((c) => c.tempId)));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleNameChange = (tempId: string, value: string) => {
    setNameDrafts((prev) => ({
      ...prev,
      [tempId]: value,
    }));
  };

  const handleConfirm = async () => {
    if (isSaving || selectedCount === 0) return;
    setLocalError(null);
    try {
      const existingIds = new Set(brushRegistry.getUserBrushes().map((b) => b.id));
      const usedIds = new Set<string>();
      const brushes: CustomBrushDefinition[] = [];

      for (const candidate of candidates) {
        if (!selectedIds.has(candidate.tempId)) continue;
        const rawDraft = (nameDrafts[candidate.tempId] ?? candidate.name).trim();
        const editedName = rawDraft.length > 0 ? rawDraft : candidate.name;
        const converted = apply3DConversionMode(candidate, conversionMode, editedName);
        let resolvedId = converted.id;
        if (
          !resolvedId ||
          brushRegistry.hasBuiltIn(resolvedId) ||
          existingIds.has(resolvedId) ||
          usedIds.has(resolvedId)
        ) {
          resolvedId = createCustomBrushId(editedName);
          while (
            brushRegistry.hasBuiltIn(resolvedId) ||
            existingIds.has(resolvedId) ||
            usedIds.has(resolvedId)
          ) {
            resolvedId = createCustomBrushId(editedName);
          }
        }
        usedIds.add(resolvedId);
        brushes.push({
          ...converted,
          id: resolvedId,
          category: 'custom',
          isBuiltIn: false,
        });
      }

      await onConfirmImport(brushes);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to convert selected brushes.',
      );
    }
  };

  const warningBannerClasses =
    theme === 'dark'
      ? 'border-amber-400/35 bg-amber-400/12 text-amber-100'
      : 'border-amber-700/30 bg-amber-500/10 text-amber-950';
  const warningIconClasses =
    theme === 'dark' ? 'text-amber-300' : 'text-amber-800';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import External Brushes"
        className="studio-popover flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[24px] sm:max-h-[min(88vh,780px)] sm:w-[min(780px,100%)] sm:rounded-[26px]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--studio-divider)] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold tracking-tight text-[var(--studio-fg)] sm:text-[16px]">
                Import External Brushes
              </h2>
              <span className="inline-flex items-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--studio-fg)]">
                {formatBadge}
              </span>
              <span className="inline-flex items-center rounded-full bg-[var(--studio-surface-subtle)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                {totalCount} {totalCount === 1 ? 'brush' : 'brushes'}
              </span>
            </div>
            <p className="mt-1 truncate text-[11.5px] text-[var(--studio-fg-muted)]" title={fileName}>
              {fileName}
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close import preview"
            className="studio-btn -mr-1 -mt-0.5 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Notices & Errors */}
        {hasNoticeBanner ? (
          <div
            role="status"
            className={`mx-4 mt-3 flex shrink-0 items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[12px] leading-snug sm:mx-5 ${warningBannerClasses}`}
          >
            <AlertTriangle
              className={`mt-0.5 h-4 w-4 shrink-0 ${warningIconClasses}`}
              strokeWidth={1.85}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1">
              {truncatedCount > 0 ? (
                <p className="font-medium">
                  Showing first {totalCount} brushes ({truncatedCount} additional{' '}
                  {truncatedCount === 1 ? 'brush' : 'brushes'} skipped).
                </p>
              ) : null}
              {visibleWarnings.length > 0 ? (
                <ul className="space-y-0.5 text-[11.5px]">
                  {visibleWarnings.map((warning, idx) => (
                    <li key={`${idx}-${warning}`} className="break-words">
                      {warning}
                    </li>
                  ))}
                  {hiddenWarningCount > 0 ? (
                    <li>
                      +{hiddenWarningCount} additional{' '}
                      {hiddenWarningCount === 1 ? 'notice' : 'notices'}
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}

        {activeError ? (
          <div
            role="alert"
            className="mx-4 mt-3 flex shrink-0 items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)] sm:mx-5"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{activeError}</span>
          </div>
        ) : null}

        {/* 3D Conversion Mode & Batch Toolbar */}
        <div className="flex shrink-0 flex-col gap-3 border-b border-[var(--studio-divider)] px-4 py-3 sm:px-5">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              3D Conversion Mode
            </span>
            <div
              role="group"
              aria-label="3D conversion mode"
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
            >
              {CONVERSION_MODES.map((mode) => {
                const active = conversionMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={isSaving}
                    aria-pressed={active}
                    onClick={() => setConversionMode(mode.id)}
                    className={`flex min-h-10 cursor-pointer flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <span className="text-[12px] font-medium leading-tight">{mode.label}</span>
                    <span
                      className={`mt-0.5 text-[10.5px] leading-tight ${
                        active ? 'text-[var(--studio-active-fg)]/80' : 'text-[var(--studio-fg-muted)]'
                      }`}
                    >
                      {mode.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isSaving || totalCount === 0 || selectedCount === totalCount}
                onClick={handleSelectAll}
                className="studio-chip min-h-10 cursor-pointer px-3 text-[11.5px] disabled:cursor-not-allowed"
              >
                Select All
              </button>
              <button
                type="button"
                disabled={isSaving || selectedCount === 0}
                onClick={handleClearSelection}
                className="studio-chip min-h-10 cursor-pointer px-3 text-[11.5px] disabled:cursor-not-allowed"
              >
                Clear
              </button>
            </div>
            <span className="text-[12px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
              {selectedCount} of {totalCount} selected
            </span>
          </div>
        </div>

        {/* Scrollable Candidate Grid */}
        <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-4">
          {candidates.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--studio-border)] px-4 py-8 text-center">
              <p className="text-[13px] font-medium text-[var(--studio-fg)]">
                No importable brushes found
              </p>
              <p className="mt-1 text-[12px] text-[var(--studio-fg-muted)]">
                Try another brush file in a supported format.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {candidates.map((candidate) => {
                const selected = selectedIds.has(candidate.tempId);
                const draftName = nameDrafts[candidate.tempId] ?? candidate.name;
                const displayName = draftName.trim() || candidate.name;
                const grainLabel = formatGrainLabel(candidate.baseDefinition.grainTextureId);
                const itemHasTip = Boolean(candidate.tipDataUrl);
                const fallbackPack = pickFallbackPackIcon(
                  candidate.sourceFormat,
                  candidate.baseDefinition.grainTextureId,
                );

                return (
                  <div
                    key={candidate.tempId}
                    className={`flex items-center gap-2 rounded-2xl border p-2 transition-colors ${
                      selected
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                        : 'border-[var(--studio-border)] bg-transparent'
                    }`}
                  >
                    <label className="flex min-h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl hover:bg-[var(--studio-hover)]">
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={isSaving}
                        aria-label={`Select ${candidate.name}`}
                        onChange={() => toggleCandidate(candidate.tempId)}
                        className="h-4 w-4 cursor-pointer accent-[var(--studio-accent)] disabled:cursor-not-allowed"
                      />
                    </label>

                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--studio-border)] ${
                        selected ? '' : 'opacity-65'
                      } ${
                        itemHasTip
                          ? 'bg-[#1a1d24] p-1'
                          : 'bg-[var(--studio-surface-elevated)] text-[var(--studio-fg)]'
                      }`}
                    >
                      {candidate.tipDataUrl ? (
                        <img
                          src={candidate.tipDataUrl}
                          alt={`${displayName} tip preview`}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <BrushPackIcon packId={fallbackPack} className="h-6 w-6" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <input
                        type="text"
                        value={draftName}
                        maxLength={80}
                        disabled={isSaving}
                        aria-label={`Brush name for ${candidate.name}`}
                        onChange={(e) => handleNameChange(candidate.tempId, e.target.value)}
                        className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px] font-medium text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      <div className="flex flex-wrap items-center gap-1 px-0.5">
                        <span className="inline-flex rounded-full bg-[var(--studio-hover)] px-2 py-0.5 text-[10px] font-medium leading-none text-[var(--studio-fg)]">
                          {itemHasTip ? 'Raster Tip' : grainLabel}
                        </span>
                        {candidate.warnings && candidate.warnings.length > 0 ? (
                          <span
                            title={candidate.warnings.join(' ')}
                            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                              theme === 'dark'
                                ? 'bg-amber-400/15 text-amber-200'
                                : 'bg-amber-500/15 text-amber-900'
                            }`}
                          >
                            Note
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--studio-divider)] px-4 py-3 sm:px-5 sm:py-3.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="studio-chip min-h-10 cursor-pointer px-4 text-[12px] disabled:cursor-not-allowed"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || isSaving}
            onClick={() => {
              void handleConfirm();
            }}
            className="studio-chip studio-chip-active min-h-10 cursor-pointer gap-1.5 px-4 text-[12px] disabled:cursor-not-allowed"
          >
            {isSaving ? (
              <>
                <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Importing...</span>
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Import Selected ({selectedCount})</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
