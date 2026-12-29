import { useEffect, useRef } from 'react';
import { GuratEngine } from '../../engine/core/GuratEngine';
import { useGuratStore } from '../store/useGuratStore';

export interface ViewportCanvasProps {
  onEngineReady?: (engine: GuratEngine) => void;
  className?: string;
}

export function ViewportCanvas({ onEngineReady, className = '' }: ViewportCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onEngineReadyRef = useRef(onEngineReady);

  useEffect(() => {
    onEngineReadyRef.current = onEngineReady;
  }, [onEngineReady]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new GuratEngine(container);
    const detach = useGuratStore.getState().attachEngine(engine);
    onEngineReadyRef.current?.(engine);

    return () => {
      detach();
      engine.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      data-testid="gurat-viewport"
      className={`absolute inset-0 h-full w-full touch-none select-none overflow-hidden bg-[var(--studio-canvas)] ${className}`}
    />
  );
}
