import { useEffect, useRef } from 'react';
import { Activity, Brush, PenLine, Redo2, Undo2 } from 'lucide-react';
import { getBrushPreset } from '../../engine/brushes/BrushPresets';
import { useGuratStore } from '../store/useGuratStore';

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
        className="group relative flex h-[86px] w-10 cursor-ns-resize touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--studio-ring)]"
      >
        {/* Hairline track */}
        <div className="relative h-[68px] w-[5px] overflow-hidden rounded-full bg-[var(--studio-track)]">
          <div
            className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--studio-active-bg)] transition-[height] duration-75"
            style={{ height: `${pct}%`, opacity: previewOpacity }}
          />
        </div>
        {/* Tactile thumb */}
        <div
          className="pointer-events-none absolute left-1/2 flex h-5 w-5 -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] shadow-sm transition-transform duration-100 group-hover:scale-110"
          style={{ bottom: `calc(9px + ${(pct / 100) * 68}px)` }}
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
      <span className="select-none text-[10px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
        {valueText}
      </span>
    </div>
  );
}

export function BrushSidebar() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);

  const lastStabilizationRef = useRef(0.35);
  useEffect(() => {
    if (snapshot.stabilization > 0) {
      lastStabilizationRef.current = snapshot.stabilization;
    }
  }, [snapshot.stabilization]);

  const activePreset = getBrushPreset(snapshot.brushId);
  const sizeRatio = sizeToRatio(snapshot.brushSize);
  const sizeDisplay = (snapshot.brushSize * 100).toFixed(snapshot.brushSize < 0.1 ? 1 : 0);
  const opacityPct = Math.round(snapshot.brushOpacity * 100);
  const isStabilized = snapshot.stabilization > 0.01;
  const isGlow = snapshot.material.mode === 'glow';

  const handleToggleStabilization = () => {
    if (!engine) return;
    if (isStabilized) {
      engine.setStabilization(0);
    } else {
      engine.setStabilization(lastStabilizationRef.current || 0.35);
    }
  };

  const showContextualBar =
    snapshot.selectedStrokeIds.length > 0 ||
    snapshot.selectedGuideId !== null ||
    snapshot.selectedCanvasId !== null ||
    snapshot.selectedFillIds.length > 0 ||
    snapshot.selectedLightId !== null ||
    snapshot.activeTool === 'liquify';

  return (
    <aside
      aria-label="Brush controls"
      className={`pointer-events-none fixed left-3 top-[calc(var(--gurat-topbar-h,112px)+10px)] z-20 sm:left-4 md:top-1/2 md:-translate-y-1/2 ${
        showContextualBar ? 'max-md:hidden' : ''
      }`}
    >
      <div className="studio-pill studio-scrollbar pointer-events-auto flex max-h-[calc(100vh-var(--gurat-topbar-h,112px)-186px)] w-[54px] flex-col items-center gap-1.5 overflow-y-auto rounded-[27px] px-1.5 py-2 md:max-h-[calc(100vh-140px)]">
        {/* Brush Library trigger */}
        <button
          type="button"
          onClick={() => togglePopover('brush')}
          aria-label="Brush Library"
          aria-expanded={openPopover === 'brush'}
          title={`${activePreset.name}: Brush Library`}
          className={`studio-btn shrink-0 ${openPopover === 'brush' ? 'studio-btn-active' : ''}`}
        >
          <Brush className="h-[18px] w-[18px]" strokeWidth={1.7} />
        </button>

        <div className="studio-divider-x w-6 shrink-0" aria-hidden="true" />

        {/* Vertical Size slider */}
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

        {/* Vertical Opacity slider */}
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

        <div className="studio-divider-x w-6 shrink-0" aria-hidden="true" />

        {/* Pressure toggle */}
        <button
          type="button"
          onClick={() => engine?.setPressureEnabled(!snapshot.pressureEnabled)}
          aria-label="Pressure Sensitivity"
          aria-pressed={snapshot.pressureEnabled}
          title={`Pressure Sensitivity: ${snapshot.pressureEnabled ? 'On' : 'Off'}`}
          className={`studio-btn shrink-0 ${snapshot.pressureEnabled ? 'studio-btn-active' : ''}`}
        >
          <PenLine className="h-4 w-4" strokeWidth={1.7} />
        </button>

        {/* Stabilization toggle */}
        <button
          type="button"
          onClick={handleToggleStabilization}
          aria-label="Stroke Stabilization"
          aria-pressed={isStabilized}
          title={`Stable Strokes: ${Math.round(snapshot.stabilization * 100)}%`}
          className={`studio-btn relative shrink-0 ${isStabilized ? 'studio-btn-active' : ''}`}
        >
          <Activity className="h-4 w-4" strokeWidth={1.7} />
        </button>

        <div className="studio-divider-x w-6 shrink-0" aria-hidden="true" />

        {/* Color & Material swatch trigger */}
        <button
          type="button"
          onClick={() => togglePopover('color')}
          aria-label="Color & Material"
          aria-expanded={openPopover === 'color'}
          title={`Color & Material (${snapshot.material.mode})`}
          className={`studio-btn shrink-0 ${openPopover === 'color' ? 'ring-2 ring-[var(--studio-active-bg)]' : ''}`}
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

        {/* Undo / Redo */}
        <button
          type="button"
          disabled={!snapshot.canUndo}
          onClick={() => engine?.undo()}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className="studio-btn shrink-0"
        >
          <Undo2 className="h-4 w-4" strokeWidth={1.7} />
        </button>
        <button
          type="button"
          disabled={!snapshot.canRedo}
          onClick={() => engine?.redo()}
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          className="studio-btn shrink-0"
        >
          <Redo2 className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>
    </aside>
  );
}
