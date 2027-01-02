import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Box,
  Clock,
  Copy,
  Download,
  Hand,
  Minus,
  Mouse,
  Pencil,
  PenLine,
  PenTool,
  Plus,
  QrCode,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ActiveInputDevice,
  AdaptiveInputSettings,
} from '../../engine/input/AdaptivePressureEngine';
import { getBrushDimensionSupport } from '../../engine/brushes/BrushDimension';
import {
  BRUSH_PACKS,
  BRUSH_PRESETS,
  getBrushPreset,
  type BrushCategory,
  type BrushPackId,
  type BrushPreset,
  type CustomBrushDefinition,
} from '../../engine/brushes/BrushPresets';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import {
  exportBrushPackToAbr,
  exportBrushPackToKritaBundle,
  exportBrushPackToProcreateBrushset,
  type ExternalBrushPackExportFormat,
} from '../../storage/BrushExporter';
import {
  importExternalBrushFile,
  type ExternalImportResult,
} from '../../storage/ExternalBrushImporter';
import { useGuratStore } from '../store/useGuratStore';
import { BrushPackIcon } from './BrushPackIcons';
import {
  createCustomBrushId,
  downloadBrushFile,
  getBrushGeometryTag,
} from './CustomBrushModal';
import { BrushQrImportModal } from './BrushQrImportModal';
import { ExternalBrushImportModal } from './ExternalBrushImportModal';

export type ImportBrushResult =
  | { ok: true; brush: CustomBrushDefinition }
  | { ok: true; pendingBatch: true }
  | { ok: false; error: string };

export interface BrushLibraryPopoverProps {
  onImportBrushFile?: (file: File) => Promise<ImportBrushResult> | ImportBrushResult;
  onDeleteCustomBrush?: (id: string) => Promise<void> | void;
  onExportCustomBrush?: (brush: CustomBrushDefinition) => void;
}

type ViewMode = 'all' | 'favorites' | 'recent' | 'custom' | 'category';

type BuilderFilterId =
  | 'all'
  | 'flat'
  | 'tube'
  | 'multi-bristle'
  | 'bevel-ribbon'
  | 'chain-stamp'
  | 'volumetric-cluster'
  | 'scatter'
  | 'hull-sculpt'
  | 'twisted-braid'
  | 'harmony-web'
  | 'architectural-extrude'
  | 'animated';

const PAGE_SIZE = 48;

const CORE_CATEGORIES: ReadonlyArray<{ id: Exclude<BrushCategory, 'custom'>; label: string }> = [
  { id: 'sketch', label: 'Sketch' },
  { id: 'ink', label: 'Ink' },
  { id: 'paint', label: 'Paint' },
  { id: 'marker', label: 'Marker' },
  { id: 'sculpt', label: '3D Sculpt' },
  { id: 'nature', label: 'Nature' },
  { id: 'pattern', label: 'FX & Pattern' },
];

const BUILDER_FILTERS: ReadonlyArray<{ id: BuilderFilterId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'flat', label: 'Flat' },
  { id: 'tube', label: '3D Tube' },
  { id: 'multi-bristle', label: 'Multi-Bristle' },
  { id: 'bevel-ribbon', label: 'Bevel' },
  { id: 'chain-stamp', label: 'Chain' },
  { id: 'volumetric-cluster', label: 'Cluster' },
  { id: 'scatter', label: 'Scatter' },
  { id: 'hull-sculpt', label: 'Hull' },
  { id: 'twisted-braid', label: 'Braid' },
  { id: 'harmony-web', label: 'Web' },
  { id: 'architectural-extrude', label: 'Molding' },
  { id: 'animated', label: 'Animated' },
];

function BrushStrokePreview({ preset }: { preset: BrushPreset }) {
  const isGlow = preset.defaultMaterialMode === 'glow';
  const isAnimatedFx = Boolean(preset.shaderFx && preset.shaderFx !== 'none');
  const strokeOpacity = Math.max(0.45, Math.min(1, preset.defaultOpacity));

  const renderAnimatedGlow = () =>
    isAnimatedFx ? (
      <path
        d="M 8 18 C 22 7, 38 21, 52 11 C 62 6, 68 14, 73 11"
        fill="none"
        stroke="currentColor"
        strokeWidth={7.8}
        strokeLinecap="round"
        opacity={0.22}
        className="animate-pulse"
      />
    ) : null;

  if (preset.builder === 'hull-sculpt') {
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        <polygon
          points="8,18 22,8 40,17 58,7 72,13 58,20 40,24 22,19"
          fill="currentColor"
          opacity={strokeOpacity * 0.35}
        />
        <polyline
          points="8,18 22,8 40,17 58,7 72,13"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinejoin="miter"
          opacity={strokeOpacity}
        />
        <polyline
          points="8,18 22,19 40,24 58,20 72,13"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.2}
          strokeLinejoin="miter"
          opacity={strokeOpacity * 0.72}
        />
        <line x1="22" y1="8" x2="22" y2="19" stroke="currentColor" strokeWidth={1.1} opacity={strokeOpacity * 0.55} />
        <line x1="40" y1="17" x2="40" y2="24" stroke="currentColor" strokeWidth={1.1} opacity={strokeOpacity * 0.55} />
        <line x1="58" y1="7" x2="58" y2="20" stroke="currentColor" strokeWidth={1.1} opacity={strokeOpacity * 0.55} />
      </svg>
    );
  }

  if (preset.builder === 'twisted-braid') {
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        <path
          d="M 8 14 C 18 5, 28 23, 38 14 C 48 5, 58 23, 72 14"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          opacity={strokeOpacity}
        />
        <path
          d="M 8 14 C 18 23, 28 5, 38 14 C 48 23, 58 5, 72 14"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.0}
          strokeLinecap="round"
          opacity={strokeOpacity * 0.62}
        />
      </svg>
    );
  }

  if (preset.builder === 'harmony-web') {
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        <path
          d="M 8 18 C 22 7, 38 22, 54 11 C 63 6, 68 14, 73 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          opacity={strokeOpacity}
        />
        <path
          d="M 12 16 L 28 11 M 18 13 L 36 17 M 26 11 L 46 15 M 34 17 L 52 10 M 44 16 L 62 10 M 50 11 L 68 14"
          fill="none"
          stroke="currentColor"
          strokeWidth={0.95}
          strokeLinecap="round"
          opacity={strokeOpacity * 0.55}
        />
      </svg>
    );
  }

  if (preset.builder === 'architectural-extrude') {
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        <path
          d="M 8 20 L 24 12 L 56 12 L 72 9"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="square"
          strokeLinejoin="miter"
          opacity={strokeOpacity}
        />
        <path
          d="M 8 23 L 24 15 L 56 15 L 72 12"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
          strokeLinecap="square"
          opacity={strokeOpacity * 0.58}
        />
        <path
          d="M 8 16.5 L 24 8.5 L 56 8.5 L 72 5.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
          strokeLinecap="square"
          opacity={strokeOpacity * 0.42}
        />
      </svg>
    );
  }

  if (preset.builder === 'scatter') {
    const isLeaf = preset.grainTextureId === 'leaf';
    const isSpray = preset.grainTextureId === 'spray' || preset.grainTextureId === 'airbrush';
    const isCloud = preset.grainTextureId === 'cloud' || preset.grainTextureId === 'smoke';
    const dots = [
      [12, 18, 0.7],
      [23, 12, 1.0],
      [34, 16, 0.85],
      [45, 11, 0.95],
      [56, 15, 1.05],
      [68, 12, 0.8],
    ];
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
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

  if (preset.builder === 'chain-stamp') {
    const links = [14, 26, 38, 50, 62];
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        {links.map((x, i) => (
          <ellipse
            key={x}
            cx={x}
            cy={14 + Math.sin(i * 0.9) * 2.5}
            rx={6.5}
            ry={i % 2 === 0 ? 3.8 : 2}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            opacity={strokeOpacity}
          />
        ))}
      </svg>
    );
  }

  if (preset.builder === 'volumetric-cluster') {
    const puffs = [
      [16, 16, 4.5],
      [25, 13, 5.4],
      [36, 15, 6.0],
      [48, 12, 5.2],
      [59, 15, 4.8],
      [67, 13, 3.6],
    ];
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        {puffs.map(([cx, cy, r], i) => (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={r}
            fill="currentColor"
            opacity={strokeOpacity * (0.48 + (i % 2) * 0.25)}
          />
        ))}
      </svg>
    );
  }

  if (preset.builder === 'multi-bristle') {
    const offsets = [-4.2, -1.6, 1.2, 4.0];
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        {offsets.map((off, i) => (
          <path
            key={i}
            d={`M 8 ${18 + off * 0.8} C 22 ${8 + off}, 38 ${20 + off}, 53 ${11 + off * 0.9} C 62 ${7 + off * 0.7}, 68 ${13 + off * 0.6}, 73 ${11 + off * 0.6}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.35}
            strokeLinecap="round"
            opacity={strokeOpacity * (0.55 + (i % 2) * 0.28)}
          />
        ))}
      </svg>
    );
  }

  if (preset.builder === 'bevel-ribbon') {
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
        <path
          d="M 8 20 C 22 9, 38 21, 52 12 C 61 7, 67 13, 73 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={7.5}
          strokeLinecap="butt"
          opacity={strokeOpacity * 0.38}
          transform="translate(0 2.2)"
        />
        <path
          d="M 8 19 C 22 8, 38 20, 52 11 C 61 6, 67 12, 73 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={6.2}
          strokeLinecap="butt"
          opacity={strokeOpacity}
        />
      </svg>
    );
  }

  if (preset.builder === 'ribbon') {
    const isCalligraphy = preset.nibAngle !== undefined;
    const d = isCalligraphy
      ? 'M 8 20 C 20 7, 34 21, 46 11 C 56 4, 65 18, 72 10 L 70 15 C 62 22, 54 10, 44 17 C 32 25, 19 12, 9 22 Z'
      : 'M 8 18 C 22 9, 38 20, 52 12 C 61 8, 67 11, 73 13 C 67 13, 61 11, 52 16 C 38 24, 22 14, 8 18 Z';
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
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
    const isBristle =
      preset.grainTextureId === 'bristle' ||
      preset.grainTextureId === 'oil-bristle' ||
      preset.grainTextureId === 'fur';
    return (
      <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
        {renderAnimatedGlow()}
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
              : preset.grainTextureId === 'hatch' || preset.grainTextureId === 'crosshatch'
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
    <svg viewBox="0 0 80 28" className="h-7 w-[64px] shrink-0" aria-hidden="true">
      {renderAnimatedGlow()}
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
  const adaptiveInputSettings = useGuratStore((s) => s.adaptiveInputSettings);

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const popoverRef = useRef<HTMLElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const preset = getBrushPreset(snapshot.brushId);
    return brushRegistry.hasBuiltIn(preset.id) ? 'category' : 'custom';
  });
  const [category, setCategory] = useState<Exclude<BrushCategory, 'custom'>>(() => {
    const preset = getBrushPreset(snapshot.brushId);
    return brushRegistry.hasBuiltIn(preset.id) && preset.category !== 'custom'
      ? preset.category
      : 'sketch';
  });
  const [packId, setPackId] = useState<BrushPackId | null>(null);
  const [builderFilter, setBuilderFilter] = useState<BuilderFilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [packExportFormat, setPackExportFormat] =
    useState<ExternalBrushPackExportFormat>('krita-bundle');
  const [importError, setImportError] = useState<string | null>(null);
  const [qrImportOpen, setQrImportOpen] = useState(false);
  const [pendingStandaloneImport, setPendingStandaloneImport] = useState<{
    fileName: string;
    result: Extract<ExternalImportResult, { ok: true }>;
  } | null>(null);
  const [registryVersion, setRegistryVersion] = useState(0);

  useEffect(() => {
    return brushRegistry.subscribe(() => {
      setRegistryVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    const isOpen = openPopover === 'brush';
    if (isOpen && !wasOpenRef.current) {
      const preset = getBrushPreset(snapshot.brushId);
      if (brushRegistry.hasBuiltIn(preset.id) && preset.category !== 'custom') {
        setViewMode('category');
        setCategory(preset.category);
      } else {
        setViewMode('custom');
      }
      setPackId(null);
      setBuilderFilter('all');
      setSearchQuery('');
      setVisibleLimit(PAGE_SIZE);
      setImportError(null);
      setPendingStandaloneImport(null);
      setQrImportOpen(false);
    } else if (!isOpen && wasOpenRef.current) {
      setQrImportOpen(false);
      setPendingStandaloneImport(null);
    }
    wasOpenRef.current = isOpen;
  }, [openPopover, snapshot.brushId]);

  useEffect(() => {
    if (openPopover !== 'brush' || pendingStandaloneImport !== null || qrImportOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      if (el?.closest('[aria-label="Brush controls"]')) return;
      if (el?.closest('[data-studio-modal="true"]')) return;
      setOpenPopover('none');
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openPopover, pendingStandaloneImport, qrImportOpen, setOpenPopover]);

  const userBrushes = useMemo<CustomBrushDefinition[]>(() => {
    const regBrushes = brushRegistry.getUserBrushes();
    if (registryVersion > 0 || regBrushes.length > 0) return regBrushes;
    return snapshot.customBrushes ?? [];
  }, [registryVersion, snapshot.customBrushes]);

  const customBrushIds = useMemo(
    () => new Set(userBrushes.map((b) => b.id)),
    [userBrushes],
  );

  const packMetaMap = useMemo(
    () => new Map(BRUSH_PACKS.map((p) => [p.id, p])),
    [],
  );

  const packsByCategory = useMemo(() => {
    return CORE_CATEGORIES.map((cat) => ({
      ...cat,
      packs: BRUSH_PACKS.filter((pack) => pack.category === cat.id),
    }));
  }, []);

  const packCounts = useMemo(() => {
    const counts = new Map<BrushPackId, number>();
    for (const preset of BRUSH_PRESETS) {
      if (preset.packId) {
        counts.set(preset.packId, (counts.get(preset.packId) ?? 0) + 1);
      }
    }
    for (const brush of userBrushes) {
      if (brush.packId) {
        counts.set(brush.packId, (counts.get(brush.packId) ?? 0) + 1);
      }
    }
    return counts;
  }, [userBrushes]);

  const favoriteIds = useMemo(() => {
    void registryVersion;
    return new Set(brushRegistry.getFavorites());
  }, [registryVersion]);

  const favoritesCount = useMemo(() => {
    void registryVersion;
    return brushRegistry.searchBrushes({ onlyFavorites: true }).length;
  }, [registryVersion]);

  const recentCount = useMemo(() => {
    void registryVersion;
    return brushRegistry.searchBrushes({ onlyRecent: true }).length;
  }, [registryVersion]);

  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;

  const filtered = useMemo(() => {
    void registryVersion;
    const baseOpts = {
      query: isSearching ? trimmedQuery : undefined,
      packId: packId ?? undefined,
      onlyFavorites: viewMode === 'favorites' ? true : undefined,
      onlyRecent: viewMode === 'recent' ? true : undefined,
      onlyCustom: viewMode === 'custom' ? true : undefined,
      category:
        viewMode === 'category' && !isSearching && !packId && builderFilter === 'all'
          ? category
          : undefined,
    };

    const runSearch = (): BrushPreset[] => {
      if (builderFilter === 'all') {
        return brushRegistry.searchBrushes(baseOpts);
      }
      if (builderFilter === 'flat') {
        const ribbons = brushRegistry.searchBrushes({ ...baseOpts, builder: 'ribbon' });
        const textured = brushRegistry.searchBrushes({
          ...baseOpts,
          builder: 'textured-ribbon',
        });
        const merged = [...ribbons, ...textured];
        const seen = new Set<string>();
        return merged.filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      }
      if (builderFilter === 'animated') {
        return brushRegistry
          .searchBrushes(baseOpts)
          .filter((item) => Boolean(item.shaderFx && item.shaderFx !== 'none'));
      }
      return brushRegistry.searchBrushes({ ...baseOpts, builder: builderFilter });
    };

    const matches = runSearch();
    if (viewMode === 'custom' && userBrushes.length > 0 && brushRegistry.getUserBrushes().length === 0) {
      return userBrushes.filter((preset) => {
        if (builderFilter === 'flat') {
          if (preset.builder !== 'ribbon' && preset.builder !== 'textured-ribbon') return false;
        } else if (builderFilter === 'animated') {
          if (!preset.shaderFx || preset.shaderFx === 'none') return false;
        } else if (builderFilter !== 'all' && preset.builder !== builderFilter) {
          return false;
        }
        if (packId && preset.packId !== packId) return false;
        if (!isSearching) return true;
        const q = trimmedQuery.toLowerCase();
        return (
          preset.name.toLowerCase().includes(q) ||
          (preset.description ?? '').toLowerCase().includes(q) ||
          preset.grainTextureId.toLowerCase().includes(q) ||
          getBrushGeometryTag(preset).toLowerCase().includes(q)
        );
      });
    }
    return matches;
  }, [
    builderFilter,
    category,
    isSearching,
    packId,
    registryVersion,
    trimmedQuery,
    userBrushes,
    viewMode,
  ]);

  if (openPopover !== 'brush') return null;

  const selectionCount = snapshot.selectedStrokeIds.length;
  const totalBrushCount = BRUSH_PRESETS.length + userBrushes.length;
  const visibleBrushes = filtered.slice(0, visibleLimit);
  const hasMore = filtered.length > visibleBrushes.length;
  const activePackMeta = packId ? packMetaMap.get(packId) ?? null : null;
  const activeCategoryMeta = CORE_CATEGORIES.find((c) => c.id === category) ?? CORE_CATEGORIES[0];
  const shouldGroupByPack =
    packId === null && viewMode !== 'recent' && viewMode !== 'custom';
  const showPackBadge =
    packId === null && !shouldGroupByPack && (isSearching || viewMode === 'recent');

  const groupedVisibleBrushes: Array<{
    key: string;
    packId: BrushPackId | null;
    label: string;
    brushes: BrushPreset[];
  }> = [];
  if (shouldGroupByPack) {
    const groups = new Map<
      string,
      { key: string; packId: BrushPackId | null; label: string; brushes: BrushPreset[] }
    >();
    for (const preset of visibleBrushes) {
      const pid = preset.packId ?? null;
      const key = pid ?? '__custom__';
      let bucket = groups.get(key);
      if (!bucket) {
        bucket = {
          key,
          packId: pid,
          label: pid ? (packMetaMap.get(pid)?.name ?? 'Other Brushes') : 'Custom Brushes',
          brushes: [],
        };
        groups.set(key, bucket);
        groupedVisibleBrushes.push(bucket);
      }
      bucket.brushes.push(preset);
    }
  }

  const activePaneTitle = isSearching
    ? `Search: "${trimmedQuery}"`
    : activePackMeta
      ? activePackMeta.name
      : viewMode === 'favorites'
        ? 'Favorites'
        : viewMode === 'recent'
          ? 'Recently Used'
          : viewMode === 'custom'
            ? 'Custom Brushes'
            : viewMode === 'category'
              ? activeCategoryMeta.label
              : 'All Brush Types';

  const activePaneDescription = activePackMeta
    ? activePackMeta.description
    : viewMode === 'category' && !isSearching
      ? 'Grouped by brush type. Select any type to focus.'
      : null;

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

  const handleSwitchView = (nextView: Exclude<ViewMode, 'category'>) => {
    setViewMode(nextView);
    setPackId(null);
    setSearchQuery('');
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSelectCategory = (nextCategory: Exclude<BrushCategory, 'custom'>) => {
    setViewMode('category');
    setCategory(nextCategory);
    setPackId(null);
    setSearchQuery('');
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSelectPack = (nextPack: BrushPackId | null) => {
    setPackId(nextPack);
    if (viewMode === 'category' && nextPack !== null) {
      setViewMode('all');
    }
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSelectBuilder = (nextBuilder: BuilderFilterId) => {
    setBuilderFilter(nextBuilder);
    if (viewMode === 'category' && nextBuilder !== 'all') {
      setViewMode('all');
    }
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setVisibleLimit(PAGE_SIZE);
  };

  const processBrushFileImport = async (
    file: File,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    setImportError(null);
    try {
      if (onImportBrushFile) {
        const result = await onImportBrushFile(file);
        if (!result.ok) {
          setImportError(result.error);
          return { ok: false, error: result.error };
        }
        if ('pendingBatch' in result && result.pendingBatch) {
          return { ok: true };
        }
        setSearchQuery('');
        setPackId(null);
        setBuilderFilter('all');
        setViewMode('custom');
        setVisibleLimit(PAGE_SIZE);
        return { ok: true };
      }

      const parsed = await importExternalBrushFile(file);
      if (!parsed.ok) {
        setImportError(parsed.error);
        return { ok: false, error: parsed.error };
      }
      if (parsed.format === 'guratbrush' && parsed.candidates.length === 1) {
        const candidate = parsed.candidates[0];
        const nextBrush: CustomBrushDefinition = {
          ...candidate.baseDefinition,
          id: brushRegistry.hasBuiltIn(candidate.baseDefinition.id)
            ? createCustomBrushId(candidate.baseDefinition.name)
            : candidate.baseDefinition.id,
          isBuiltIn: false,
        };
        brushRegistry.upsertUserBrush(nextBrush);
        engine?.refreshBrushes();
        engine?.setBrush(nextBrush.id);
        setSearchQuery('');
        setPackId(null);
        setBuilderFilter('all');
        setViewMode('custom');
        setVisibleLimit(PAGE_SIZE);
        showToast(`Imported custom brush: ${nextBrush.name}`);
        return { ok: true };
      }

      setPendingStandaloneImport({ fileName: file.name, result: parsed });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import brush file.';
      setImportError(msg);
      return { ok: false, error: msg };
    }
  };

  const handleImportChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processBrushFileImport(file);
  };

  const handleConfirmStandaloneImport = (brushes: CustomBrushDefinition[]) => {
    if (brushes.length === 0) return;
    const sourceFileName = pendingStandaloneImport?.fileName ?? 'file';
    for (const brush of brushes) {
      brushRegistry.upsertUserBrush(brush);
    }
    engine?.refreshBrushes();
    if (brushes[0]) {
      engine?.setBrush(brushes[0].id);
    }
    setPendingStandaloneImport(null);
    setSearchQuery('');
    setPackId(null);
    setBuilderFilter('all');
    setViewMode('custom');
    setVisibleLimit(PAGE_SIZE);
    const label = brushes.length === 1 ? 'brush' : 'brushes';
    showToast(`Imported ${brushes.length} ${label} from ${sourceFileName}`);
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

  const exportableUserBrushes = userBrushes.filter((b) => b.lockedSource !== true);

  const handleExportBrushPack = () => {
    if (exportableUserBrushes.length === 0) return;
    setImportError(null);
    try {
      const result =
        packExportFormat === 'krita-bundle'
          ? exportBrushPackToKritaBundle(exportableUserBrushes, 'Gurat Custom Brushes')
          : packExportFormat === 'procreate-brushset'
            ? exportBrushPackToProcreateBrushset(exportableUserBrushes, 'Gurat Custom Brushes')
            : exportBrushPackToAbr(exportableUserBrushes, 'Gurat Custom Brushes');
      const copy = new Uint8Array(new ArrayBuffer(result.data.byteLength));
      copy.set(result.data);
      const blob = new Blob([copy], { type: result.mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        setTimeout(() => {
          try {
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(url);
            }
          } catch {
            // ignore URL teardown errors
          }
        }, 1000);
      }
      const noun = exportableUserBrushes.length === 1 ? 'brush' : 'brushes';
      showToast(`Exported ${exportableUserBrushes.length} ${noun} as ${result.fileName}`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to export brush pack.');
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

  const emptyStateTitle = isSearching
    ? 'No brushes match your search'
    : viewMode === 'favorites'
      ? 'No favorite brushes yet'
      : viewMode === 'recent'
        ? 'No recent brushes yet'
        : viewMode === 'custom'
          ? 'No custom brushes yet'
          : 'No brushes match these filters';

  const emptyStateBody = isSearching
    ? 'Try another brush name, pack, grain, or builder chip.'
    : viewMode === 'favorites'
      ? 'Tap the star on any brush to pin it here.'
      : viewMode === 'recent'
        ? 'Brushes you select will appear here for fast switching.'
        : viewMode === 'custom'
          ? 'Create a custom brush or import .guratbrush, .kpp, .bundle, .sut, .brush, .brushset, .abr, .gbr, .myb, or .png files.'
          : 'Try switching pack or builder filter back to All.';

  const renderBrushCard = (preset: BrushPreset, includePackBadge: boolean) => {
    const active = snapshot.brushId === preset.id;
    const isUserCustom = customBrushIds.has(preset.id);
    const isFavorite = favoriteIds.has(preset.id);
    const geometryTag = getBrushGeometryTag(preset);
    const hasAnimatedFx = Boolean(preset.shaderFx && preset.shaderFx !== 'none');
    const packLabel = preset.packId ? packMetaMap.get(preset.packId)?.name : undefined;

    return (
      <div
        key={preset.id}
        className={`flex flex-col rounded-2xl border transition-colors ${
          active
            ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-sm'
            : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
        }`}
      >
        <div className="flex items-center gap-0.5 pr-1">
          <button
            type="button"
            onClick={() => handleSelectBrush(preset)}
            aria-pressed={active}
            className="flex min-h-[50px] min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-2xl px-2.5 py-1.5 text-left"
          >
            <BrushStrokePreview preset={preset} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[12px] font-medium leading-tight tracking-tight">
                  {preset.name}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1">
                <span
                  className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                    active
                      ? 'bg-[var(--studio-active-fg)]/18 text-[var(--studio-active-fg)]'
                      : 'bg-[var(--studio-hover)] text-[var(--studio-fg)]'
                  }`}
                >
                  {geometryTag}
                </span>
                {hasAnimatedFx ? (
                  <span
                    className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
                      active
                        ? 'bg-[var(--studio-active-fg)]/18 text-[var(--studio-active-fg)]'
                        : 'bg-[var(--studio-hover)] text-[var(--studio-fg)]'
                    }`}
                  >
                    <Sparkles className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>Animated</span>
                  </span>
                ) : null}
                {includePackBadge && packLabel ? (
                  <span
                    className={`max-w-[140px] truncate rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      active
                        ? 'bg-[var(--studio-active-fg)]/12 text-[var(--studio-active-fg)]'
                        : 'bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]'
                    }`}
                  >
                    {packLabel}
                  </span>
                ) : null}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => brushRegistry.toggleFavorite(preset.id)}
            aria-label={`Favorite ${preset.name}`}
            aria-pressed={isFavorite}
            title={
              isFavorite
                ? `Remove ${preset.name} from Favorites`
                : `Add ${preset.name} to Favorites`
            }
            className={`studio-btn h-10 w-10 shrink-0 ${
              active
                ? 'text-[var(--studio-active-fg)] hover:bg-white/15'
                : isFavorite
                  ? 'text-[var(--studio-warning)]'
                  : 'text-[var(--studio-fg-muted)]'
            }`}
          >
            <Star
              className="h-3.5 w-3.5"
              strokeWidth={1.85}
              fill={isFavorite ? 'currentColor' : 'none'}
            />
          </button>

          <button
            type="button"
            onClick={() => openCustomBrushStudio(preset.id)}
            aria-label={isUserCustom ? `Edit ${preset.name}` : `Customize ${preset.name}`}
            title={
              isUserCustom
                ? `Edit ${preset.name}`
                : `Duplicate and customize ${preset.name}`
            }
            className={`studio-btn h-10 w-10 shrink-0 ${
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
                  ? 'text-[var(--studio-active-fg)] hover:bg-[var(--studio-danger-bg)]'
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
  };

  return (
    <>
    <section
      ref={popoverRef}
      aria-label="Brush Library"
      className={`studio-popover fixed bottom-3 top-[122px] z-30 flex w-[min(370px,calc(100vw-80px))] flex-col overflow-hidden rounded-[22px] sm:bottom-auto sm:top-1/2 sm:h-[min(700px,calc(100vh-112px))] sm:max-h-[calc(100vh-112px)] sm:w-[min(640px,calc(100vw-92px))] sm:-translate-y-1/2 ${
        isLeftHanded ? 'right-[74px] sm:right-[78px]' : 'left-[74px] sm:left-[78px]'
      }`}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-semibold tracking-tight">Brushes</h2>
            <span className="inline-flex items-center rounded-full bg-[var(--studio-surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
              {BRUSH_PRESETS.length >= 1280 ? `${BRUSH_PRESETS.length}+` : totalBrushCount}
            </span>
          </div>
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
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--studio-fg-muted)]"
              strokeWidth={1.85}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              aria-label="Search brushes"
              placeholder="Search 1,280+ brushes, pencil, fire, braid..."
              className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-8 pr-10 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
            />
            {isSearching ? (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                aria-label="Clear brush search"
                className="studio-btn absolute right-0 min-h-10 min-w-10"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => openCustomBrushStudio(null)}
              className="studio-chip studio-chip-active gap-1.5 whitespace-nowrap px-3 text-[11.5px]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Custom Brush</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".guratbrush,.kpp,.bundle,.abr,.sut,.brush,.brushset,.gbr,.myb,.json,.png,.zip"
              aria-label="Import brush file"
              onChange={(e) => {
                void handleImportChange(e);
              }}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              title="Import .guratbrush, Krita (.kpp/.bundle), Clip Studio (.sut/.abr), Procreate (.brush/.brushset), Photoshop (.abr), GIMP (.gbr), MyPaint (.myb), PNG tip, or .zip pack"
              className="studio-chip gap-1.5 whitespace-nowrap px-3 text-[11.5px]"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Import</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setQrImportOpen(true);
              }}
              aria-label="Import brush from QR code or link"
              title="Scan or upload a brush QR code image, or paste a download link"
              className="studio-chip gap-1.5 whitespace-nowrap px-3 text-[11.5px]"
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
              <span>QR</span>
            </button>
          </div>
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

      {/* Quick View Tabs: All | Favorites | Recent | Custom */}
      <div
        role="tablist"
        aria-label="Brush views"
        className="studio-scrollbar mx-3 mb-2 flex shrink-0 items-center gap-1 overflow-x-auto rounded-xl bg-[var(--studio-surface-subtle)] p-1 sm:grid sm:grid-cols-4 sm:overflow-visible"
      >
        {(
          [
            { id: 'all', label: 'All', count: null, icon: null },
            { id: 'favorites', label: 'Favorites', count: favoritesCount, icon: 'star' },
            { id: 'recent', label: 'Recent', count: recentCount, icon: 'clock' },
            { id: 'custom', label: 'Custom', count: userBrushes.length, icon: null },
          ] as const
        ).map((tab) => {
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSwitchView(tab.id)}
              className={`flex min-h-10 min-w-[44px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium leading-tight tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] sm:min-w-0 sm:shrink sm:px-1.5 ${
                active
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              {tab.icon === 'star' ? (
                <Star className="hidden h-3 w-3 shrink-0 sm:inline-block" strokeWidth={1.9} aria-hidden="true" />
              ) : tab.icon === 'clock' ? (
                <Clock className="hidden h-3 w-3 shrink-0 sm:inline-block" strokeWidth={1.9} aria-hidden="true" />
              ) : null}
              <span>{tab.label}</span>
              {tab.count !== null && tab.count > 0 ? (
                <span
                  className={`inline-flex min-w-[16px] shrink-0 items-center justify-center rounded-full px-1 text-[10px] tabular-nums ${
                    viewMode === tab.id
                      ? 'bg-[var(--studio-active-fg)]/20 text-[var(--studio-active-fg)]'
                      : 'bg-[var(--studio-hover)] text-[var(--studio-fg)]'
                  }`}
                >
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 7 Broad Media Category Tabs (always shrink-0 so they never collapse) */}
      <div
        role="tablist"
        aria-label="Brush categories"
        className="studio-scrollbar mx-3 mb-2 flex shrink-0 items-center gap-1 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
      >
        {CORE_CATEGORIES.map((tab) => {
          const active = !isSearching && viewMode === 'category' && category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectCategory(tab.id)}
              className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] sm:min-h-8 ${
                active
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                  : 'bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Two-Pane Studio Body: Left Brush Type Categories (32 Packs) + Right Brush List */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--studio-divider)] sm:flex-row">
        {/* 32 Studio Brush Type Categories (Horizontal scroll strip on mobile, Vertical Sidebar on sm+) */}
        <div
          role="group"
          aria-label="Brush packs"
          className="studio-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--studio-divider)] px-3 py-2 sm:w-[204px] sm:flex-col sm:items-stretch sm:gap-0.5 sm:overflow-y-auto sm:overflow-x-hidden sm:border-b-0 sm:border-r sm:px-2 sm:py-2"
        >
          <button
            type="button"
            aria-pressed={packId === null}
            onClick={() => handleSelectPack(null)}
            className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-xl border px-2.5 text-left text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] sm:min-h-9 sm:w-full ${
              packId === null
                ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)] sm:border-transparent sm:bg-transparent'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <BrushPackIcon packId="all" className="h-[15px] w-[15px] shrink-0" />
              <span className="truncate">All Packs</span>
            </span>
            <span className="shrink-0 text-[10px] tabular-nums opacity-75">{totalBrushCount}</span>
          </button>

          {packsByCategory.map((group) => (
            <div
              key={group.id}
              className="flex shrink-0 items-center gap-1.5 sm:mt-2 sm:flex-col sm:items-stretch sm:gap-0.5"
            >
              <div
                aria-hidden="true"
                className="hidden px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)] sm:block"
              >
                {group.label}
              </div>
              {group.packs.map((pack) => {
                const active = packId === pack.id;
                const count = packCounts.get(pack.id) ?? 0;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectPack(pack.id)}
                    title={pack.description}
                    className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-between gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-left text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] sm:min-h-9 sm:w-full sm:whitespace-normal ${
                      active
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] sm:border-transparent sm:bg-transparent'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <BrushPackIcon packId={pack.id} className="h-[15px] w-[15px] shrink-0" />
                      <span className="truncate leading-snug">{pack.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums opacity-75">{count}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Right Pane: Active Category Header + Builder Filter + Grouped Brush List */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--studio-divider)] px-3 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {activePackMeta ? (
                    <BrushPackIcon
                      packId={activePackMeta.id}
                      className="h-4 w-4 shrink-0 text-[var(--studio-fg)]"
                    />
                  ) : null}
                  <h3 className="truncate text-[12px] font-semibold tracking-tight text-[var(--studio-fg)]">
                    {activePaneTitle}
                  </h3>
                </div>
                {activePaneDescription ? (
                  <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[var(--studio-fg-muted)]">
                    {activePaneDescription}
                  </p>
                ) : null}
              </div>
              <span className="shrink-0 rounded-full bg-[var(--studio-surface-subtle)] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                {filtered.length}
              </span>
            </div>

            {/* Builder Tag Filter Chips (wrapped cleanly, never crushed) */}
            <div
              role="group"
              aria-label="Filter by brush builder"
              className="studio-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0"
            >
              {BUILDER_FILTERS.map((chip) => {
                const active = builderFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectBuilder(chip.id)}
                    className={`inline-flex min-h-10 min-w-[44px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-full px-2.5 text-[10.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] sm:min-h-7 sm:min-w-0 sm:px-2 ${
                      active
                        ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            {/* Custom Brush Pack Export Row */}
            {viewMode === 'custom' && userBrushes.length > 0 ? (
              <div className="flex min-w-0 items-center gap-1.5 pt-0.5">
                <select
                  aria-label="Export brush pack format"
                  value={packExportFormat}
                  onChange={(e) =>
                    setPackExportFormat(e.target.value as ExternalBrushPackExportFormat)
                  }
                  className="min-h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-[11px] font-medium text-[var(--studio-fg)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                >
                  <option value="krita-bundle">Krita (.bundle)</option>
                  <option value="procreate-brushset">.brushset (Experimental)</option>
                  <option value="photoshop-abr">CSP / PS / Procreate (.abr)</option>
                </select>
                <button
                  type="button"
                  disabled={exportableUserBrushes.length === 0}
                  onClick={handleExportBrushPack}
                  title={
                    exportableUserBrushes.length === 0
                      ? 'Subscriber brushes cannot be exported'
                      : `Export ${exportableUserBrushes.length} custom brush${exportableUserBrushes.length === 1 ? '' : 'es'} as a pack`
                  }
                  className="studio-chip min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 text-[11px] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Export Pack</span>
                </button>
              </div>
            ) : null}
          </div>

          {/* Brush list (progressively windowed in chunks of 48, grouped by Brush Type when browsing multiple packs) */}
          <div className="studio-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-3 pt-2">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--studio-border)] px-4 py-6 text-center">
                <p className="text-[12px] font-medium text-[var(--studio-fg)]">{emptyStateTitle}</p>
                <p className="text-[11px] text-[var(--studio-fg-muted)]">{emptyStateBody}</p>
              </div>
            ) : (
              <>
                {shouldGroupByPack
                  ? groupedVisibleBrushes.map((group) => {
                      const totalInPack = group.packId
                        ? (packCounts.get(group.packId) ?? group.brushes.length)
                        : group.brushes.length;
                      return (
                        <div key={group.key} className="mb-1 flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2 px-1 pt-1">
                            <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold tracking-tight text-[var(--studio-fg)]">
                              {group.packId ? (
                                <BrushPackIcon
                                  packId={group.packId}
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]"
                                />
                              ) : null}
                              <span className="truncate">{group.label}</span>
                            </span>
                            {group.packId ? (
                              <button
                                type="button"
                                onClick={() => handleSelectPack(group.packId)}
                                className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-[var(--studio-accent)] transition-colors hover:bg-[var(--studio-hover)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                              >
                                View all ({totalInPack})
                              </button>
                            ) : (
                              <span className="shrink-0 text-[10px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                                {group.brushes.length}
                              </span>
                            )}
                          </div>
                          {group.brushes.map((preset) => renderBrushCard(preset, false))}
                        </div>
                      );
                    })
                  : visibleBrushes.map((preset) => renderBrushCard(preset, showPackBadge))}

                {hasMore ? (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                    className="studio-chip mt-1 w-full justify-center tabular-nums"
                  >
                    Load more (showing {visibleBrushes.length} of {filtered.length})
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Quick stroke feel & 2D/3D dimension controls */}
      <div className="flex shrink-0 flex-col gap-2 border-t border-[var(--studio-divider)] px-3 py-2.5">
        {(() => {
          const activeBrushPreset = getBrushPreset(snapshot.brushId);
          const dimSupport = getBrushDimensionSupport(activeBrushPreset);
          const is2D = snapshot.brushDimensionMode === '2d';
          const is3D = snapshot.brushDimensionMode === '3d';
          return (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-medium text-[var(--studio-fg-muted)]">
                  Stroke Dimension
                </span>
                <span className="text-[10px] text-[var(--studio-fg-muted)]">
                  {dimSupport.canToggle
                    ? `Default: ${dimSupport.nativeMode === '3d' ? '3D Volume' : '2D Flat'}`
                    : '2D only'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Brush stroke dimension"
                className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
              >
                <button
                  type="button"
                  onClick={() => engine?.setBrushDimensionMode?.('2d')}
                  aria-label="2D Flat stroke mode"
                  aria-pressed={is2D}
                  className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                    is2D
                      ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                      : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                  }`}
                >
                  <Minus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>2D Flat</span>
                </button>
                <button
                  type="button"
                  onClick={() => engine?.setBrushDimensionMode?.('3d')}
                  disabled={!dimSupport.canToggle}
                  aria-label="3D Volume stroke mode"
                  aria-pressed={is3D}
                  title={
                    dimSupport.canToggle
                      ? 'Draw strokes with 3D volume'
                      : dimSupport.unsupportedReason ?? 'This brush stays 2D flat'
                  }
                  className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                    is3D
                      ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                      : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                  } ${!dimSupport.canToggle ? 'cursor-not-allowed opacity-45' : ''}`}
                >
                  <Box className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                  <span>3D Volume</span>
                </button>
              </div>
              {!dimSupport.canToggle && dimSupport.unsupportedReason ? (
                <p className="text-[10px] leading-snug text-[var(--studio-fg-muted)]">
                  {dimSupport.unsupportedReason}
                </p>
              ) : null}
            </div>
          );
        })()}
        {(() => {
          const activeDevice: ActiveInputDevice = snapshot.activeInputDevice ?? 'mouse';
          const effectiveAdaptive: AdaptiveInputSettings =
            adaptiveInputSettings ?? snapshot.adaptiveInputSettings;
          const stylusCurveLabels: Record<AdaptiveInputSettings['stylusCurve'], string> = {
            soft: 'Soft',
            linear: 'Linear',
            firm: 'Firm',
            custom: 'Custom',
          };
          const touchModeLabels: Record<AdaptiveInputSettings['touchPressureMode'], string> = {
            adaptive: 'Adaptive',
            velocity: 'Velocity',
            constant: 'Constant',
          };
          const mouseModeLabels: Record<AdaptiveInputSettings['mousePressureMode'], string> = {
            velocity: 'Velocity',
            'taper-only': 'Taper Only',
            constant: 'Constant',
          };
          const deviceLabel =
            activeDevice === 'pen'
              ? 'Stylus'
              : activeDevice === 'touch'
                ? 'Touch'
                : 'Mouse';
          const activeInputTitle =
            activeDevice === 'pen'
              ? `Active input: Stylus (${stylusCurveLabels[effectiveAdaptive.stylusCurve]} curve)`
              : activeDevice === 'touch'
                ? `Active input: Touch (${touchModeLabels[effectiveAdaptive.touchPressureMode]})`
                : `Active input: Mouse (${mouseModeLabels[effectiveAdaptive.mousePressureMode]})`;
          const DeviceIcon =
            activeDevice === 'pen' ? PenTool : activeDevice === 'touch' ? Hand : Mouse;

          return (
            <div className="flex items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-1.5">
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
                <span
                  data-testid="active-input-device-badge"
                  title={activeInputTitle}
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2 text-[11px] font-medium text-[var(--studio-fg-muted)] select-none"
                >
                  <DeviceIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{deviceLabel}</span>
                </span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-1">
                <div className="flex items-center justify-between text-[10.5px]">
                  <label
                    htmlFor={`${idPrefix}-stab`}
                    className="font-medium text-[var(--studio-fg-muted)]"
                  >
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
          );
        })()}
      </div>
    </section>

    <ExternalBrushImportModal
      open={pendingStandaloneImport !== null}
      fileName={pendingStandaloneImport?.fileName ?? ''}
      format={pendingStandaloneImport?.result.format ?? 'guratbrush'}
      candidates={pendingStandaloneImport?.result.candidates ?? []}
      warnings={pendingStandaloneImport?.result.warnings ?? []}
      truncatedCount={pendingStandaloneImport?.result.truncatedCount ?? 0}
      onClose={() => setPendingStandaloneImport(null)}
      onConfirmImport={handleConfirmStandaloneImport}
    />

    <BrushQrImportModal
      open={qrImportOpen}
      onClose={() => setQrImportOpen(false)}
      onImportBrushFile={processBrushFileImport}
      onOpenFilePicker={() => importInputRef.current?.click()}
    />
    </>
  );
}
