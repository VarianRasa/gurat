import { useEffect, useRef } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { SunMode } from '../../engine/core/types';

export interface SunTrackballProps {
  azimuthRad: number;
  elevationRad: number;
  sunMode: SunMode;
  onChangeLight(azimuthRad: number, elevationRad: number): void;
  onChangeSunMode(mode: SunMode): void;
}

const MIN_ELEVATION_DEG = 5;
const MAX_ELEVATION_DEG = 89;
const FALLBACK_RADIUS = 44;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function radToAzimuthDeg(rad: number): number {
  return Math.round((((rad * 180) / Math.PI) % 360 + 360) % 360) % 360;
}

function radToElevationDeg(rad: number): number {
  return Math.round(clamp((rad * 180) / Math.PI, MIN_ELEVATION_DEG, MAX_ELEVATION_DEG));
}

export function SunTrackball({
  azimuthRad,
  elevationRad,
  sunMode,
  onChangeLight,
  onChangeSunMode,
}: SunTrackballProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const fallbackOriginRef = useRef<{ x: number; y: number } | null>(null);

  const releaseCapture = (el: HTMLDivElement | null, pid: number | null) => {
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
    fallbackOriginRef.current = null;
  };

  useEffect(() => {
    return () => {
      releaseCapture(padRef.current, pointerIdRef.current);
    };
  }, []);

  const azimuthDeg = radToAzimuthDeg(azimuthRad);
  const elevationDeg = radToElevationDeg(elevationRad);

  const projRadius = 1 - (elevationDeg - MIN_ELEVATION_DEG) / (MAX_ELEVATION_DEG - MIN_ELEVATION_DEG);
  const orbX = Math.sin(azimuthRad) * projRadius * 36;
  const orbY = -Math.cos(azimuthRad) * projRadius * 36;

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let dx: number;
    let dy: number;
    let radius: number;

    if (rect.width > 0 && rect.height > 0) {
      dx = clientX - (rect.left + rect.width * 0.5);
      dy = clientY - (rect.top + rect.height * 0.5);
      radius = Math.min(rect.width, rect.height) * 0.42;
    } else {
      const origin = fallbackOriginRef.current ?? { x: clientX, y: clientY };
      dx = clientX - origin.x;
      dy = clientY - origin.y;
      radius = FALLBACK_RADIUS;
    }

    const normDist = clamp(Math.hypot(dx, dy) / Math.max(1, radius), 0, 1);
    const nextAzRad = ((Math.atan2(dx, -dy) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const nextElDeg = MAX_ELEVATION_DEG - normDist * (MAX_ELEVATION_DEG - MIN_ELEVATION_DEG);
    const nextElRad = (clamp(nextElDeg, MIN_ELEVATION_DEG, MAX_ELEVATION_DEG) * Math.PI) / 180;
    onChangeLight(nextAzRad, nextElRad);
  };

  const isMoon = sunMode === 'moon';

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
      {/* Spherical trackball */}
      <div
        ref={padRef}
        role="application"
        tabIndex={0}
        aria-label="Sun trackball"
        title="Drag to orbit sun/moon direction"
        onPointerDown={(e) => {
          e.preventDefault();
          pointerIdRef.current = e.pointerId;
          fallbackOriginRef.current = { x: e.clientX, y: e.clientY };
          if (typeof e.currentTarget.setPointerCapture === 'function') {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore jsdom / unsupported environments
            }
          }
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          updateFromPointer(e.clientX, e.clientY);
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
          fallbackOriginRef.current = null;
        }}
        onKeyDown={(e) => {
          const azStep = (e.shiftKey ? 15 : 5) * (Math.PI / 180);
          const elStep = (e.shiftKey ? 10 : 3) * (Math.PI / 180);
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onChangeLight((azimuthRad - azStep + Math.PI * 2) % (Math.PI * 2), elevationRad);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onChangeLight((azimuthRad + azStep) % (Math.PI * 2), elevationRad);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const nextEl = clamp(elevationRad + elStep, (MIN_ELEVATION_DEG * Math.PI) / 180, (MAX_ELEVATION_DEG * Math.PI) / 180);
            onChangeLight(azimuthRad, nextEl);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const nextEl = clamp(elevationRad - elStep, (MIN_ELEVATION_DEG * Math.PI) / 180, (MAX_ELEVATION_DEG * Math.PI) / 180);
            onChangeLight(azimuthRad, nextEl);
          }
        }}
        className="relative flex h-24 w-24 shrink-0 cursor-grab touch-none items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] shadow-inner focus-visible:outline-2 focus-visible:outline-[var(--studio-ring)] active:cursor-grabbing"
        style={{
          backgroundImage: isMoon
            ? 'radial-gradient(circle at 50% 45%, rgba(147, 197, 253, 0.22), rgba(15, 23, 42, 0.08) 70%)'
            : 'radial-gradient(circle at 50% 45%, rgba(251, 191, 36, 0.22), rgba(15, 23, 42, 0.04) 70%)',
        }}
      >
        {/* Latitude rings & crosshairs */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-4 rounded-full border border-[var(--studio-divider)]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 h-px bg-[var(--studio-divider)]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-3 w-px bg-[var(--studio-divider)]"
        />
        {/* Sun / Moon light handle */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute flex h-5 w-5 items-center justify-center rounded-full border-2 border-white shadow-md"
          style={{
            transform: `translate3d(${orbX}px, ${orbY}px, 0px)`,
            backgroundColor: isMoon ? '#93c5fd' : '#f59e0b',
          }}
        />
      </div>

      {/* Readout & mood selector */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col">
          <span className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
            Key Light
          </span>
          <span className="text-[13px] font-semibold tabular-nums tracking-tight">
            {azimuthDeg}° / {elevationDeg}°
          </span>
        </div>

        <div role="group" aria-label="Lighting mood" className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChangeSunMode('sun')}
            aria-pressed={sunMode === 'sun'}
            className={`studio-chip gap-1 px-2 ${sunMode === 'sun' ? 'studio-chip-active' : ''}`}
          >
            <Sun className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Sun</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeSunMode('moon')}
            aria-pressed={sunMode === 'moon'}
            className={`studio-chip gap-1 px-2 ${sunMode === 'moon' ? 'studio-chip-active' : ''}`}
          >
            <Moon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Moon</span>
          </button>
        </div>
      </div>
    </div>
  );
}
