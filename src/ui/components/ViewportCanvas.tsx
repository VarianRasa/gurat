import { useEffect, useRef, useState } from 'react';
import { Crosshair, X } from 'lucide-react';
import { GuratEngine } from '../../engine/core/GuratEngine';
import type { SnapHoverPreview } from '../../engine/core/types';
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
  const [snapPreview, setSnapPreview] = useState<SnapHoverPreview | null>(null);
  const [hideNativeCursor, setHideNativeCursor] = useState(false);
  const engine = useGuratStore((s) => s.engine);
  const activeTool = useGuratStore((s) => s.snapshot.activeTool);
  const pickingDepth = useGuratStore((s) => Boolean(s.snapshot.depthAnchor?.pickingDepth));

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
    const unsubSnap = engine.events.on('snapPreview', (next) => {
      setSnapPreview(next);
    });
    onEngineReadyRef.current?.(engine);

    return () => {
      unsubMarquee();
      unsubSnap();
      setMarquee(null);
      setSnapPreview(null);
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

  const snapAccent =
    snapPreview?.kind === 'endpoint' ? 'var(--studio-success)' : 'var(--studio-accent)';
  const snapBadgeText = pickingDepth
    ? 'Pick Depth'
    : snapPreview?.kind === 'endpoint'
      ? 'Endpoint'
      : 'On-Stroke';
  const snapTouchOffset = snapPreview?.pointerType === 'touch' ? 54 : 20;

  return (
    <div
      ref={viewportRef}
      data-testid="gurat-viewport"
      className={`absolute inset-0 h-full w-full touch-none select-none overflow-hidden bg-[var(--studio-canvas)] ${
        pickingDepth
          ? 'cursor-crosshair'
          : hideNativeCursor
            ? 'cursor-none'
            : activeTool === 'fill'
              ? 'cursor-crosshair'
              : ''
      } ${className}`}
    >
      <div ref={containerRef} className="h-full w-full" />

      <BrushCursorOverlay
        viewportRef={viewportRef}
        onNativeCursorHiddenChange={setHideNativeCursor}
      />

      {snapPreview ? (
        <div
          data-testid="smart-snap-overlay"
          data-snap-kind={snapPreview.kind}
          data-snap-pointer={snapPreview.pointerType}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-20 will-change-transform"
          style={{
            transform: `translate3d(${snapPreview.screenX.toFixed(1)}px, ${snapPreview.screenY.toFixed(1)}px, 0)`,
          }}
        >
          <svg
            width="28"
            height="28"
            viewBox="-14 -14 28 28"
            className="-ml-[14px] -mt-[14px] block overflow-visible"
          >
            {snapPreview.pointerType === 'touch' ? (
              <line
                x1="0"
                y1="-9"
                x2="0"
                y2={-snapTouchOffset + 10}
                stroke={snapAccent}
                strokeWidth="1.5"
                strokeDasharray="3 2"
              />
            ) : null}
            {snapPreview.kind === 'endpoint' ? (
              <>
                <polygon
                  points="0,-9 9,0 0,9 -9,0"
                  fill="none"
                  stroke="var(--studio-surface-elevated)"
                  strokeWidth="4"
                />
                <polygon
                  points="0,-9 9,0 0,9 -9,0"
                  fill="none"
                  stroke={snapAccent}
                  strokeWidth="2"
                />
              </>
            ) : (
              <>
                <circle
                  cx="0"
                  cy="0"
                  r="8"
                  fill="none"
                  stroke="var(--studio-surface-elevated)"
                  strokeWidth="4"
                />
                <circle
                  cx="0"
                  cy="0"
                  r="8"
                  fill="none"
                  stroke={snapAccent}
                  strokeWidth="2"
                />
              </>
            )}
            <circle cx="0" cy="0" r="2.2" fill={snapAccent} />
          </svg>
          <span
            className="absolute left-0 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-0.5 text-[11px] font-semibold tracking-tight text-[var(--studio-fg)] shadow-sm"
            style={{ top: -snapTouchOffset - 12 }}
          >
            {snapBadgeText}
          </span>
        </div>
      ) : null}

      {pickingDepth ? (
        <div
          role="status"
          data-testid="pick-depth-banner"
          className="studio-pill fixed left-1/2 top-[calc(var(--gurat-topbar-h,74px)+10px)] z-30 flex -translate-x-1/2 items-center gap-2 py-1 pl-3.5 pr-1.5"
        >
          <Crosshair
            className="h-4 w-4 shrink-0 text-[var(--studio-accent)]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
          <span className="text-[12px] font-medium text-[var(--studio-fg)]">
            Tap any 3D stroke to lock drawing depth
          </span>
          <button
            type="button"
            onClick={() => engine?.setPickDepthMode?.(false)}
            aria-label="Cancel Pick Depth"
            className="studio-btn"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>
      ) : null}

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
