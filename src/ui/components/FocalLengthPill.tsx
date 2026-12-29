import { useEffect, useRef } from 'react';
import { Aperture } from 'lucide-react';
import { useGuratStore } from '../store/useGuratStore';

const LENS_PRESETS = [24, 35, 50, 85, 120] as const;
const MIN_FOCAL_MM = 18;
const MAX_FOCAL_MM = 120;
const DRAG_THRESHOLD_PX = 4;
const SCRUB_MM_PER_PX = 0.4;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function FocalLengthPill() {
  const engine = useGuratStore((s) => s.engine);
  const focalLengthMm = useGuratStore((s) => s.snapshot.focalLengthMm);
  const openPopover = useGuratStore((s) => s.openPopover);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const togglePopover = useGuratStore((s) => s.togglePopover);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const startMmRef = useRef(focalLengthMm);
  const didDragRef = useRef(false);
  const suppressClickRef = useRef(false);

  const releaseCapture = (el: HTMLButtonElement | null, pid: number | null) => {
    if (el && pid !== null && typeof el.releasePointerCapture === 'function') {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(pid)) {
          el.releasePointerCapture(pid);
        }
      } catch {
        // ignore unsupported capture release
      }
    }
    pointerIdRef.current = null;
  };

  useEffect(() => {
    return () => {
      releaseCapture(btnRef.current, pointerIdRef.current);
    };
  }, []);

  const roundedMm = Math.round(clamp(focalLengthMm, MIN_FOCAL_MM, MAX_FOCAL_MM));
  const isOpen = openPopover === 'lens';

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const container = containerRef.current;
      if (container && !container.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, setOpenPopover]);

  return (
    <div ref={containerRef} className="relative">
      <div className="studio-pill flex items-center rounded-full px-1 py-1">
        <button
          ref={btnRef}
          type="button"
          aria-label={`Focal length ${roundedMm}mm`}
          aria-expanded={isOpen}
          title="Click for lens presets · Drag horizontally to scrub"
          onPointerDown={(e) => {
            pointerIdRef.current = e.pointerId;
            startXRef.current = e.clientX;
            startMmRef.current = roundedMm;
            didDragRef.current = false;
            suppressClickRef.current = false;
            if (typeof e.currentTarget.setPointerCapture === 'function') {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore jsdom / unsupported environments
              }
            }
          }}
          onPointerMove={(e) => {
            if (pointerIdRef.current !== e.pointerId) return;
            const dx = e.clientX - startXRef.current;
            if (!didDragRef.current && Math.abs(dx) >= DRAG_THRESHOLD_PX) {
              didDragRef.current = true;
              if (openPopover === 'lens') {
                setOpenPopover('none');
              }
            }
            if (didDragRef.current) {
              const nextMm = clamp(
                Math.round(startMmRef.current + dx * SCRUB_MM_PER_PX),
                MIN_FOCAL_MM,
                MAX_FOCAL_MM,
              );
              engine?.setFocalLengthMm(nextMm);
            }
          }}
          onPointerUp={(e) => {
            if (pointerIdRef.current !== e.pointerId) return;
            if (didDragRef.current) {
              suppressClickRef.current = true;
            }
            didDragRef.current = false;
            releaseCapture(e.currentTarget, e.pointerId);
          }}
          onPointerCancel={(e) => {
            if (pointerIdRef.current !== e.pointerId) return;
            didDragRef.current = false;
            releaseCapture(e.currentTarget, e.pointerId);
          }}
          onLostPointerCapture={() => {
            didDragRef.current = false;
            pointerIdRef.current = null;
          }}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            togglePopover('lens');
          }}
          className={`studio-btn touch-none gap-1.5 px-3 text-[12px] font-semibold tabular-nums tracking-tight ${
            isOpen ? 'studio-btn-active' : ''
          }`}
        >
          <Aperture className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.8} />
          <span>{roundedMm}mm</span>
        </button>
      </div>

      {isOpen ? (
        <div
          role="menu"
          aria-label="Lens focal length presets"
          className="studio-popover absolute left-1/2 top-full z-30 mt-2.5 flex -translate-x-1/2 items-center gap-1 rounded-2xl p-1.5"
        >
          {LENS_PRESETS.map((preset) => {
            const active = Math.abs(roundedMm - preset) <= 1;
            return (
              <button
                key={preset}
                type="button"
                role="menuitem"
                onClick={() => {
                  engine?.setFocalLengthMm(preset);
                  setOpenPopover('none');
                }}
                className={`studio-chip min-w-10 whitespace-nowrap px-2.5 tabular-nums ${
                  active ? 'studio-chip-active' : ''
                }`}
              >
                {preset}mm
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
