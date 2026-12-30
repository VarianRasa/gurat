import { useEffect, useId, useRef, useState } from 'react';
import { PenLine, X } from 'lucide-react';
import {
  BRUSH_PRESETS,
  getBrushPreset,
  type BrushCategory,
  type BrushPreset,
} from '../../engine/brushes/BrushPresets';
import { useGuratStore } from '../store/useGuratStore';

const CATEGORIES: Array<{ id: BrushCategory; label: string }> = [
  { id: 'sketch', label: 'Sketch' },
  { id: 'paint', label: 'Paint' },
  { id: 'graphic', label: 'Graphic' },
  { id: 'nature', label: 'Nature' },
];

function BrushStrokePreview({ preset }: { preset: BrushPreset }) {
  const isGlow = preset.defaultMaterialMode === 'glow';
  const strokeOpacity = Math.max(0.45, Math.min(1, preset.defaultOpacity));

  if (preset.builder === 'scatter') {
    const isLeaf = preset.grainTextureId === 'leaf';
    const isSpray = preset.grainTextureId === 'spray';
    const dots = [
      [14, 19, 0.7],
      [25, 13, 1.0],
      [36, 17, 0.85],
      [48, 12, 0.95],
      [60, 15, 1.05],
      [72, 11, 0.8],
      [83, 16, 0.65],
    ];
    return (
      <svg viewBox="0 0 96 28" className="h-7 w-full" aria-hidden="true">
        {isLeaf
          ? dots.map(([x, y, s], i) => (
              <ellipse
                key={i}
                cx={x}
                cy={y}
                rx={4.4 * s}
                ry={2.1 * s}
                transform={`rotate(${i % 2 === 0 ? -32 : 28} ${x} ${y})`}
                fill="currentColor"
                opacity={strokeOpacity * (0.65 + (i % 3) * 0.14)}
              />
            ))
          : isSpray
            ? [
                [14, 18, 1.4], [19, 14, 1.0], [23, 21, 1.6], [28, 13, 2.0],
                [35, 16, 1.2], [41, 11, 1.8], [46, 18, 1.3], [52, 13, 2.2],
                [58, 19, 1.1], [63, 12, 1.5], [69, 16, 2.1], [75, 12, 1.2],
                [80, 18, 1.4], [85, 15, 0.9], [31, 19, 0.9], [55, 10, 0.8],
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
      ? 'M 10 21 C 24 6, 40 22, 54 11 C 66 4, 76 19, 86 10 L 84 15 C 74 23, 64 10, 52 17 C 38 26, 23 12, 11 23 Z'
      : 'M 9 19 C 26 9, 44 21, 61 12 C 72 7, 81 11, 87 13 C 81 13, 72 11, 61 16 C 44 25, 27 14, 9 19 Z';
    return (
      <svg viewBox="0 0 96 28" className="h-7 w-full" aria-hidden="true">
        <path d={d} fill="currentColor" opacity={strokeOpacity} />
      </svg>
    );
  }

  if (preset.builder === 'textured-ribbon') {
    const width =
      preset.grainTextureId === 'pencil'
        ? 2.6
        : preset.grainTextureId === 'watercolor'
          ? 9.5
          : preset.grainTextureId === 'charcoal'
            ? 7.5
            : 6.5;
    const isBristle = preset.grainTextureId === 'bristle';
    return (
      <svg viewBox="0 0 96 28" className="h-7 w-full" aria-hidden="true">
        <path
          d="M 10 19 C 26 7, 44 22, 62 11 C 72 6, 80 14, 86 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          opacity={strokeOpacity * (isBristle ? 0.5 : 0.72)}
          strokeDasharray={preset.grainTextureId === 'charcoal' ? '1.5 1.2' : undefined}
        />
        <path
          d="M 12 18 C 28 8, 46 21, 64 12 C 73 8, 80 13, 85 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={Math.max(1.1, width * 0.35)}
          strokeLinecap="round"
          opacity={strokeOpacity * 0.45}
          strokeDasharray={isBristle ? '14 3 8 2' : undefined}
        />
        {isBristle ? (
          <path
            d="M 11 21 C 28 11, 45 24, 62 14 C 72 10, 79 16, 86 14"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.3}
            strokeLinecap="round"
            opacity={strokeOpacity * 0.38}
            strokeDasharray="10 4 6 2"
          />
        ) : null}
      </svg>
    );
  }

  // Tube builder
  const baseWidth =
    preset.id === 'fine-liner'
      ? 1.8
      : preset.id === 'technical-pen'
        ? 2.8
        : preset.id === 'impasto-oil'
          ? 7.8
          : preset.id === '3d-tube'
            ? 7.2
            : preset.id === 'neon-glow'
              ? 4.2
              : 5.5;

  return (
    <svg viewBox="0 0 96 28" className="h-7 w-full" aria-hidden="true">
      {isGlow ? (
        <path
          d="M 11 19 C 27 6, 44 23, 62 11 C 72 6, 80 14, 86 11"
          fill="none"
          stroke="currentColor"
          strokeWidth={baseWidth + 6}
          strokeLinecap="round"
          opacity={0.22}
        />
      ) : null}
      <path
        d="M 11 19 C 27 6, 44 23, 62 11 C 72 6, 80 14, 86 11"
        fill="none"
        stroke="currentColor"
        strokeWidth={baseWidth}
        strokeLinecap="round"
        opacity={strokeOpacity}
      />
      {baseWidth >= 5 && !isGlow ? (
        <path
          d="M 13 17.5 C 28 5.5, 45 21.5, 62 10 C 71 5.5, 79 12.5, 84 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.1}
          strokeLinecap="round"
          opacity={0.18}
          style={{ mixBlendMode: 'screen' }}
        />
      ) : null}
    </svg>
  );
}

export function BrushLibraryPopover() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const handedness = useGuratStore((s) => s.handedness);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const popoverRef = useRef<HTMLElement | null>(null);

  const [category, setCategory] = useState<BrushCategory>(() => getBrushPreset(snapshot.brushId).category);

  useEffect(() => {
    if (openPopover === 'brush') {
      setCategory(getBrushPreset(snapshot.brushId).category);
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

  if (openPopover !== 'brush') return null;

  const filtered = BRUSH_PRESETS.filter((preset) => preset.category === category);
  const selectionCount = snapshot.selectedStrokeIds.length;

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

  return (
    <section
      ref={popoverRef}
      aria-label="Brush Library"
      className={`studio-popover fixed top-1/2 z-30 flex max-h-[calc(100vh-132px)] w-[min(324px,calc(100vw-88px))] -translate-y-1/2 flex-col overflow-hidden rounded-[22px] ${
        isLeftHanded ? 'right-[74px] sm:right-[78px]' : 'left-[74px] sm:left-[78px]'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <div>
          <h2 className="text-[13px] font-semibold tracking-tight">Brushes</h2>
          <p className="text-[10.5px] text-[var(--studio-fg-muted)]">
            {selectionCount > 0
              ? `Restyling ${selectionCount} selected`
              : `${BRUSH_PRESETS.length} parametric presets`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpenPopover('none')}
          aria-label="Close Brush Library"
          className="studio-btn -mr-1.5"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Category tabs */}
      <div
        role="tablist"
        aria-label="Brush categories"
        className="mx-3 mb-2 grid grid-cols-4 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
      >
        {CATEGORIES.map((tab) => {
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setCategory(tab.id)}
              className={`min-h-10 rounded-lg px-1.5 text-[11.5px] font-medium tracking-tight transition-colors ${
                active
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Preset grid */}
      <div className="studio-scrollbar grid grid-cols-2 gap-2 overflow-y-auto px-3 pb-3 pt-1">
        {filtered.map((preset) => {
          const active = snapshot.brushId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleSelectBrush(preset)}
              aria-pressed={active}
              className={`flex min-h-[78px] flex-col justify-between rounded-2xl border p-2.5 text-left transition-all ${
                active
                  ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-sm'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
              }`}
            >
              <BrushStrokePreview preset={preset} />
              <div className="flex items-center justify-between gap-1 pt-1">
                <span className="truncate text-[11.5px] font-medium leading-tight tracking-tight">
                  {preset.name}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Quick stroke feel controls (moved from slim rail) */}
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
