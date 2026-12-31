import { useEffect, useRef, useState } from 'react';
import { GuratEngine } from '../../engine/core/GuratEngine';
import {
  computeScreenBox,
  type SelectionMarqueeOverlay,
} from '../../engine/tools/SelectionMarquee';
import { useGuratStore } from '../store/useGuratStore';
import { BrushCursorOverlay } from './BrushCursorOverlay';

export interface ViewportCanvasProps {
  onEngineReady?: (engine: GuratEngine) => void;
  className?: string;
}

export function ViewportCanvas({ onEngineReady, className = '' }: ViewportCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onEngineReadyRef = useRef(onEngineReady);
  const [marquee, setMarquee] = useState<SelectionMarqueeOverlay | null>(null);
  const [hideNativeCursor, setHideNativeCursor] = useState(false);
  const activeTool = useGuratStore((s) => s.snapshot.activeTool);

  useEffect(() => {
    onEngineReadyRef.current = onEngineReady;
  }, [onEngineReady]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new GuratEngine(container);
    const detach = useGuratStore.getState().attachEngine(engine);
    const unsubMarquee = engine.events.on('selectionMarquee', (next) => {
      setMarquee(next);
    });
    onEngineReadyRef.current?.(engine);

    return () => {
      unsubMarquee();
      setMarquee(null);
      detach();
      engine.dispose();
    };
  }, []);

  const marqueeBox =
    marquee && marquee.mode === 'box' ? computeScreenBox(marquee.points) : null;
  const lassoPolygonPoints =
    marquee && marquee.mode === 'lasso' && marquee.points.length >= 2
      ? marquee.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
      : null;

  return (
    <div
      ref={viewportRef}
      data-testid="gurat-viewport"
      className={`absolute inset-0 h-full w-full touch-none select-none overflow-hidden bg-[var(--studio-canvas)] ${
        hideNativeCursor ? 'cursor-none' : activeTool === 'fill' ? 'cursor-crosshair' : ''
      } ${className}`}
    >
      <div ref={containerRef} className="h-full w-full" />

      <BrushCursorOverlay
        viewportRef={viewportRef}
        onNativeCursorHiddenChange={setHideNativeCursor}
      />

      {marquee && (marqueeBox || lassoPolygonPoints) ? (
        <svg
          data-testid="selection-marquee-overlay"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible"
        >
          {marqueeBox ? (
            <rect
              x={marqueeBox.minX}
              y={marqueeBox.minY}
              width={Math.max(1, marqueeBox.maxX - marqueeBox.minX)}
              height={Math.max(1, marqueeBox.maxY - marqueeBox.minY)}
              rx={2}
              fill="var(--studio-accent)"
              fillOpacity={0.12}
              stroke="var(--studio-accent)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
            />
          ) : null}
          {lassoPolygonPoints ? (
            <polygon
              points={lassoPolygonPoints}
              fill="var(--studio-accent)"
              fillOpacity={0.12}
              stroke="var(--studio-accent)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              strokeLinejoin="round"
            />
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}
