import { useCallback, useEffect, useRef, useState } from 'react';
import { Home } from 'lucide-react';
import {
  getHomeCameraQuaternion,
  type CameraQuaternion,
  type ViewPreset,
} from '../../engine/core/CameraRig';
import { useGuratStore } from '../store/useGuratStore';

interface AxisSpec {
  id: 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
  preset: ViewPreset;
  opposite: ViewPreset;
  short: string;
  label: string;
  positive: boolean;
  color: string;
  textColorVar: string;
  axis: 'x' | 'y' | 'z';
  sign: 1 | -1;
}

interface ProjectedAxis extends AxisSpec {
  x: number;
  y: number;
  depth: number;
}

const ORB_SIZE = 96;
const ORB_CENTER = ORB_SIZE / 2;
const ARM_RADIUS = 32;
const DRAG_THRESHOLD_PX = 4;
const ORBIT_DRAG_GAIN = 1.65;
const KEYBOARD_ORBIT_STEP = 28;
const FRONT_ALIGN_DOT = 0.985;

// WCAG AA >= 4.8:1 for white axis letters on positive orbs in both Light & Dark Studio
const AXIS_COLOR_X = '#dc2626';
const AXIS_COLOR_Y = '#15803d';
const AXIS_COLOR_Z = '#2563eb';

const AXIS_SPECS: readonly AxisSpec[] = [
  {
    id: 'px',
    preset: 'right',
    opposite: 'left',
    short: 'X',
    label: 'Right view (+X)',
    positive: true,
    color: AXIS_COLOR_X,
    textColorVar: 'var(--studio-axis-x)',
    axis: 'x',
    sign: 1,
  },
  {
    id: 'nx',
    preset: 'left',
    opposite: 'right',
    short: '-X',
    label: 'Left view (-X)',
    positive: false,
    color: AXIS_COLOR_X,
    textColorVar: 'var(--studio-axis-x)',
    axis: 'x',
    sign: -1,
  },
  {
    id: 'py',
    preset: 'top',
    opposite: 'bottom',
    short: 'Y',
    label: 'Top view (+Y)',
    positive: true,
    color: AXIS_COLOR_Y,
    textColorVar: 'var(--studio-axis-y)',
    axis: 'y',
    sign: 1,
  },
  {
    id: 'ny',
    preset: 'bottom',
    opposite: 'top',
    short: '-Y',
    label: 'Bottom view (-Y)',
    positive: false,
    color: AXIS_COLOR_Y,
    textColorVar: 'var(--studio-axis-y)',
    axis: 'y',
    sign: -1,
  },
  {
    id: 'pz',
    preset: 'front',
    opposite: 'back',
    short: 'Z',
    label: 'Front view (+Z)',
    positive: true,
    color: AXIS_COLOR_Z,
    textColorVar: 'var(--studio-axis-z)',
    axis: 'z',
    sign: 1,
  },
  {
    id: 'nz',
    preset: 'back',
    opposite: 'front',
    short: '-Z',
    label: 'Back view (-Z)',
    positive: false,
    color: AXIS_COLOR_Z,
    textColorVar: 'var(--studio-axis-z)',
    axis: 'z',
    sign: -1,
  },
];

/**
 * Projects world X/Y/Z basis axes into camera screen space using the transpose
 * of the camera rotation matrix derived from its unit quaternion [qx, qy, qz, qw].
 */
export function projectAxesFromQuaternion(quat: CameraQuaternion): ProjectedAxis[] {
  const [qx, qy, qz, qw] = quat;
  const xx = qx * qx;
  const yy = qy * qy;
  const zz = qz * qz;
  const xy = qx * qy;
  const xz = qx * qz;
  const yz = qy * qz;
  const wx = qw * qx;
  const wy = qw * qy;
  const wz = qw * qz;

  // World +X, +Y, +Z transformed by q^-1 (rows of R(q))
  const basis: Record<'x' | 'y' | 'z', [number, number, number]> = {
    x: [1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy)],
    y: [2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx)],
    z: [2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy)],
  };

  const projected: ProjectedAxis[] = AXIS_SPECS.map((spec) => {
    const [bx, by, bz] = basis[spec.axis];
    const cx = bx * spec.sign;
    const cy = by * spec.sign;
    const cz = bz * spec.sign;
    return {
      ...spec,
      x: ORB_CENTER + cx * ARM_RADIUS,
      y: ORB_CENTER - cy * ARM_RADIUS,
      depth: cz,
    };
  });

  // Painter's algorithm: farthest back first, closest front last
  projected.sort((a, b) => a.depth - b.depth);
  return projected;
}

export function CameraCubeWidget() {
  const engine = useGuratStore((s) => s.engine);
  const handedness = useGuratStore((s) => s.handedness);
  const cameraProjection = useGuratStore((s) => s.snapshot.cameraProjection);
  const hasSelection = useGuratStore(
    (s) =>
      s.snapshot.selectedStrokeIds.length > 0 ||
      s.snapshot.selectedGuideId !== null ||
      s.snapshot.selectedCanvasId !== null ||
      s.snapshot.selectedFillIds.length > 0 ||
      s.snapshot.selectedLightId !== null ||
      s.snapshot.activeTool === 'liquify',
  );
  const isLeftHanded = handedness === 'left';
  const [quat, setQuat] = useState<CameraQuaternion>(() =>
    engine?.getCameraQuaternion?.() ?? getHomeCameraQuaternion(),
  );
  const [isDragging, setIsDragging] = useState(false);

  const orbRef = useRef<HTMLDivElement | null>(null);
  const pointerStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dragging: boolean;
    captured: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (!engine) return;
    if (typeof engine.getCameraQuaternion === 'function') {
      setQuat(engine.getCameraQuaternion());
    }
    const events = engine.events;
    if (!events || typeof events.on !== 'function') return;
    return events.on('cameraChange', (nextQuat) => {
      setQuat(nextQuat);
    });
  }, [engine]);

  const releaseDrag = useCallback(() => {
    const state = pointerStateRef.current;
    if (!state) return;
    const el = orbRef.current;
    if (
      state.captured &&
      el &&
      typeof el.releasePointerCapture === 'function'
    ) {
      try {
        if (!el.hasPointerCapture || el.hasPointerCapture(state.pointerId)) {
          el.releasePointerCapture(state.pointerId);
        }
      } catch {
        // ignore unsupported capture release
      }
    }
    if (state.dragging) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
    pointerStateRef.current = null;
    setIsDragging(false);
  }, []);

  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const state = pointerStateRef.current;
      if (!state || e.pointerId !== state.pointerId) return;

      const totalDist = Math.hypot(e.clientX - state.startX, e.clientY - state.startY);
      if (!state.dragging) {
        if (totalDist < DRAG_THRESHOLD_PX) return;
        state.dragging = true;
        setIsDragging(true);
        const el = orbRef.current;
        if (el && typeof el.setPointerCapture === 'function') {
          try {
            el.setPointerCapture(state.pointerId);
            state.captured = true;
          } catch {
            // ignore jsdom / synthetic pointer events
          }
        }
      }

      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;

      if (dx !== 0 || dy !== 0) {
        engine?.orbitCamera?.(dx * ORBIT_DRAG_GAIN, dy * ORBIT_DRAG_GAIN);
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const state = pointerStateRef.current;
      if (!state || e.pointerId !== state.pointerId) return;
      releaseDrag();
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
      releaseDrag();
    };
  }, [engine, releaseDrag]);

  const projectedAxes = projectAxesFromQuaternion(quat);

  const handleOrbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointerStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      dragging: false,
      captured: false,
    };
  };

  const handleOrbKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== orbRef.current) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      engine?.orbitCamera?.(-KEYBOARD_ORBIT_STEP, 0);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      engine?.orbitCamera?.(KEYBOARD_ORBIT_STEP, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      engine?.orbitCamera?.(0, -KEYBOARD_ORBIT_STEP);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      engine?.orbitCamera?.(0, KEYBOARD_ORBIT_STEP);
    } else if (e.key === 'Home' || e.key === '0') {
      e.preventDefault();
      engine?.snapCamera('home');
    }
  };

  const handleAxisClick = (axis: ProjectedAxis) => {
    if (suppressClickRef.current) return;
    // Like Blender's viewport gizmo: clicking an axis already facing the camera flips to its opposite side.
    const targetPreset = axis.depth > FRONT_ALIGN_DOT ? axis.opposite : axis.preset;
    engine?.snapCamera(targetPreset);
  };

  const isOrtho = cameraProjection === 'orthographic';

  return (
    <div
      aria-label="Camera orientation"
      className={`pointer-events-none fixed bottom-4 z-20 hidden items-end gap-1.5 sm:flex ${
        hasSelection ? 'studio-hide-short-selection' : ''
      } ${isLeftHanded ? 'left-3 flex-row-reverse sm:left-4' : 'right-3 sm:right-4'}`}
    >
      {/* Quick Camera Projection toggle (Persp / Ortho) + Home View reset */}
      <div className="pointer-events-auto flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={() => engine?.toggleCameraProjection?.()}
          aria-label={isOrtho ? 'Camera projection: Orthographic' : 'Camera projection: Perspective'}
          aria-pressed={isOrtho}
          title="Toggle Perspective / Orthographic camera (O)"
          className={`studio-pill studio-btn h-10 rounded-full px-2.5 text-[11px] font-semibold tracking-tight ${
            isOrtho ? 'studio-btn-active' : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
          }`}
        >
          {isOrtho ? 'Ortho' : 'Persp'}
        </button>

        <button
          type="button"
          onClick={() => engine?.snapCamera('home')}
          aria-label="Home view"
          title="Home view (Reset camera)"
          className="studio-pill studio-btn h-10 w-10 rounded-full text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]"
        >
          <Home className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* Blender-style interactive 3D navigation gizmo orb */}
      <div
        ref={orbRef}
        role="application"
        tabIndex={0}
        aria-label="3D viewport navigation gizmo"
        title="Drag to orbit 3D view, or click an axis to snap"
        onPointerDown={handleOrbPointerDown}
        onKeyDown={handleOrbKeyDown}
        onLostPointerCapture={releaseDrag}
        className={`studio-gizmo-orb pointer-events-auto relative h-24 w-24 touch-none select-none rounded-full ${
          isDragging ? 'studio-gizmo-orb-dragging cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {/* Depth-sorted 3D axis stems + center origin pivot */}
        <svg
          width={ORB_SIZE}
          height={ORB_SIZE}
          viewBox={`0 0 ${ORB_SIZE} ${ORB_SIZE}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {/* Subtle inner equatorial reference ring */}
          <circle
            cx={ORB_CENTER}
            cy={ORB_CENTER}
            r={ARM_RADIUS + 11}
            fill="none"
            stroke="var(--studio-border)"
            strokeWidth="1"
            opacity="0.55"
          />

          {projectedAxes.map((axis) => {
            const dx = axis.x - ORB_CENTER;
            const dy = axis.y - ORB_CENTER;
            const dist = Math.hypot(dx, dy);
            const nodeRadius = axis.positive ? 11 : 9;
            if (dist <= nodeRadius * 0.65) return null;

            const trim = Math.max(0, dist - nodeRadius + 1);
            const x2 = ORB_CENTER + (dx / dist) * trim;
            const y2 = ORB_CENTER + (dy / dist) * trim;
            const depthNorm = (axis.depth + 1) * 0.5;
            const opacity = axis.positive
              ? 0.36 + depthNorm * 0.62
              : 0.16 + depthNorm * 0.32;

            return (
              <line
                key={`stem-${axis.id}`}
                x1={ORB_CENTER}
                y1={ORB_CENTER}
                x2={x2}
                y2={y2}
                stroke={axis.color}
                strokeWidth={axis.positive ? 2.25 : 1.35}
                strokeLinecap="round"
                opacity={opacity}
              />
            );
          })}

          <circle
            cx={ORB_CENTER}
            cy={ORB_CENTER}
            r="2.2"
            fill="var(--studio-fg-muted)"
            opacity="0.6"
          />
        </svg>

        {/* Depth-sorted interactive 3D axis endpoints */}
        {projectedAxes.map((axis, idx) => {
          const depthNorm = (axis.depth + 1) * 0.5;
          const scale = 0.84 + depthNorm * 0.16;
          const opacity = axis.positive
            ? 0.58 + depthNorm * 0.42
            : 0.46 + depthNorm * 0.54;
          const sizePx = axis.positive ? 22 : 18;

          return (
            <button
              key={axis.id}
              type="button"
              data-axis-id={axis.id}
              data-axis-preset={axis.preset}
              aria-label={axis.label}
              title={axis.label}
              onClick={() => handleAxisClick(axis)}
              style={{
                left: `${axis.x}px`,
                top: `${axis.y}px`,
                width: `${sizePx}px`,
                height: `${sizePx}px`,
                zIndex: idx + 1,
                opacity,
                transform: `translate(-50%, -50%) scale(${scale.toFixed(3)})`,
                ...(axis.positive
                  ? {
                      backgroundColor: axis.color,
                      color: '#ffffff',
                      borderColor: 'rgba(255, 255, 255, 0.28)',
                    }
                  : {
                      backgroundColor: 'var(--studio-gizmo-neg-bg)',
                      color: axis.textColorVar,
                      borderColor: axis.color,
                    }),
              }}
              className={`studio-gizmo-node group absolute flex items-center justify-center rounded-full border font-semibold leading-none tracking-tight ${
                axis.positive
                  ? 'border text-[10.5px] shadow-xs'
                  : 'border-[1.75px] text-[8.5px]'
              } ${isDragging ? 'cursor-grabbing' : 'cursor-pointer'}`}
            >
              <span
                className={
                  axis.positive
                    ? 'pointer-events-none select-none'
                    : 'pointer-events-none select-none opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100'
                }
              >
                {axis.short}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
