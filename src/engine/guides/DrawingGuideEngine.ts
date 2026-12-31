import type {
  DrawingGuideConfig,
  MeasurementConfig,
  StencilInstanceData,
  Vec3,
} from '../core/types';

export function createDefaultDrawingGuideConfig(): DrawingGuideConfig {
  return {
    gridVisible: false,
    assistedDrawing: false,
    gridMode: 'cartesian',
    gridSpacing: 0.5,
    gridRotationDeg: 0,
    gridColor: '#64748b',
    gridThickness: 1,
    horizonY: 0,
    vanishingPoints: [
      [0, 0],
      [-6, 0],
      [6, 0],
    ],
  };
}

/**
 * R2.2: Constrains a 2D planar stroke point ONLY when `config.assistedDrawing` is true.
 * When `assistedDrawing` is false (even if `gridVisible` is true), returns the original point untouched.
 */
export function applyDrawingAssist2D(
  start: [number, number],
  current: [number, number],
  config: DrawingGuideConfig,
): [number, number] {
  if (!config.assistedDrawing) {
    return current;
  }

  const dx = current[0] - start[0];
  const dy = current[1] - start[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return current;

  if (config.gridMode === 'cartesian') {
    const rotRad = (config.gridRotationDeg * Math.PI) / 180;
    const axes = [rotRad, rotRad + Math.PI / 2];
    return projectOntoClosestAxis(start, dx, dy, axes);
  }

  if (config.gridMode === 'isometric') {
    // True 30 deg / 90 deg / 150 deg isometric axes
    const rotRad = (config.gridRotationDeg * Math.PI) / 180;
    const axes = [
      rotRad + Math.PI / 6,
      rotRad + Math.PI / 2,
      rotRad + (5 * Math.PI) / 6,
    ];
    return projectOntoClosestAxis(start, dx, dy, axes);
  }

  // 1-point, 2-point, or 3-point perspective: snap to nearest ray toward a vanishing point or vertical
  const vpCount =
    config.gridMode === 'perspective-1pt'
      ? 1
      : config.gridMode === 'perspective-2pt'
        ? 2
        : 3;
  const vps = (config.vanishingPoints ?? []).slice(0, vpCount);
  const candidateAngles: number[] = [Math.PI / 2]; // vertical axis always available in 1pt/2pt
  if (vpCount === 1) {
    candidateAngles.push(0); // horizontal axis in 1-point perspective
  }
  for (const vp of vps) {
    const vx = vp[0] - start[0];
    const vy = vp[1] - start[1];
    if (Math.hypot(vx, vy) > 1e-4) {
      candidateAngles.push(Math.atan2(vy, vx));
    }
  }
  return projectOntoClosestAxis(start, dx, dy, candidateAngles);
}

function projectOntoClosestAxis(
  start: [number, number],
  dx: number,
  dy: number,
  angles: number[],
): [number, number] {
  let bestProjection = -Infinity;
  let bestDir: [number, number] = [1, 0];
  let bestSigned = 0;

  for (const ang of angles) {
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const dot = dx * ux + dy * uy;
    if (Math.abs(dot) > bestProjection) {
      bestProjection = Math.abs(dot);
      bestDir = [ux, uy];
      bestSigned = dot;
    }
  }

  return [start[0] + bestDir[0] * bestSigned, start[1] + bestDir[1] * bestSigned];
}

/**
 * R2.2: Generates 2D line segments for rendering Cartesian, Isometric, or 1/2/3-Point Perspective
 * drawing guide overlays (plus horizon line) cleanly separated from background paper textures.
 */
export function buildDrawingGuideSegments2D(
  config: DrawingGuideConfig,
  extent = 8,
): Array<[[number, number], [number, number]]> {
  if (!config.gridVisible) return [];
  const spacing = Math.max(0.1, Math.min(8, Number.isFinite(config.gridSpacing) ? config.gridSpacing : 0.5));
  const half = Math.max(spacing * 2, Math.min(32, extent));
  const segments: Array<[[number, number], [number, number]]> = [];

  if (config.gridMode === 'cartesian' || config.gridMode === 'isometric') {
    const rotRad = ((config.gridRotationDeg || 0) * Math.PI) / 180;
    const angles =
      config.gridMode === 'cartesian'
        ? [rotRad, rotRad + Math.PI / 2]
        : [rotRad + Math.PI / 6, rotRad + Math.PI / 2, rotRad + (5 * Math.PI) / 6];
    const maxSteps = Math.min(28, Math.ceil(half / spacing));
    for (const ang of angles) {
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const nx = -dy;
      const ny = dx;
      for (let i = -maxSteps; i <= maxSteps; i++) {
        const off = i * spacing;
        const cx = nx * off;
        const cy = ny * off;
        segments.push([
          [cx - dx * half, cy - dy * half],
          [cx + dx * half, cy + dy * half],
        ]);
      }
    }
    return segments;
  }

  // Perspective 1pt / 2pt / 3pt: horizon line + radial rays from each vanishing point
  const horizonY = Number.isFinite(config.horizonY) ? config.horizonY : 0;
  segments.push([
    [-half, horizonY],
    [half, horizonY],
  ]);

  const vpCount =
    config.gridMode === 'perspective-1pt'
      ? 1
      : config.gridMode === 'perspective-2pt'
        ? 2
        : 3;
  const vps = (config.vanishingPoints ?? []).slice(0, vpCount);
  const rayCount = 16;
  const rayLength = half * 2.2;
  for (const [vx, vy] of vps) {
    for (let i = 0; i < rayCount; i++) {
      const theta = (i / rayCount) * Math.PI * 2;
      segments.push([
        [vx, vy],
        [vx + Math.cos(theta) * rayLength, vy + Math.sin(theta) * rayLength],
      ]);
    }
  }
  return segments;
}

export interface StencilDefinition {
  id: string;
  name: string;
  category: 'architecture' | 'furniture' | 'nature' | 'figure' | 'custom';
  widthMeters: number;
  heightMeters: number;
  /** Normalized 2D polylines in [-0.5..0.5] x [-0.5..0.5] box */
  polylines: Array<Array<[number, number]>>;
}

const RAW_BUILT_IN_STENCILS: StencilDefinition[] = [
  {
    id: 'door-90',
    name: 'Door 90 cm (Swing)',
    category: 'architecture',
    widthMeters: 0.9,
    heightMeters: 0.9,
    polylines: [
      [
        [-0.5, -0.5],
        [-0.5, 0.5],
      ],
      [
        [-0.5, 0.5],
        [-0.12, 0.42],
        [0.2, 0.2],
        [0.42, -0.12],
        [0.5, -0.5],
      ],
      [
        [-0.5, -0.5],
        [0.5, -0.5],
      ],
    ],
  },
  {
    id: 'cafe-table-80',
    name: 'Cafe Table 80 x 80 cm',
    category: 'furniture',
    widthMeters: 0.8,
    heightMeters: 0.8,
    polylines: [
      [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.5, -0.5],
      ],
      [
        [-0.25, -0.25],
        [0.25, 0.25],
      ],
      [
        [-0.25, 0.25],
        [0.25, -0.25],
      ],
    ],
  },
  {
    id: 'chair-45',
    name: 'Chair 45 x 45 cm',
    category: 'furniture',
    widthMeters: 0.45,
    heightMeters: 0.45,
    polylines: [
      [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.5, -0.5],
      ],
      [
        [-0.5, 0.3],
        [0.5, 0.3],
      ],
    ],
  },
  {
    id: 'human-170',
    name: 'Human Figure 170 cm',
    category: 'figure',
    widthMeters: 0.55,
    heightMeters: 1.7,
    polylines: [
      [
        [-0.12, 0.46],
        [0.12, 0.46],
        [0.12, 0.34],
        [-0.12, 0.34],
        [-0.12, 0.46],
      ],
      [
        [-0.4, 0.28],
        [0.4, 0.28],
        [0.25, -0.05],
        [-0.25, -0.05],
        [-0.4, 0.28],
      ],
      [
        [-0.2, -0.05],
        [-0.28, -0.5],
      ],
      [
        [0.2, -0.05],
        [0.28, -0.5],
      ],
    ],
  },
  {
    id: 'tree-250',
    name: 'Tree Canopy 250 cm',
    category: 'nature',
    widthMeters: 2.5,
    heightMeters: 2.5,
    polylines: [
      Array.from({ length: 17 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        const r = i % 2 === 0 ? 0.5 : 0.42;
        return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
      }),
      [
        [-0.08, -0.08],
        [0.08, 0.08],
      ],
      [
        [-0.08, 0.08],
        [0.08, -0.08],
      ],
    ],
  },
];

export const BUILT_IN_STENCILS: readonly StencilDefinition[] = Object.freeze(RAW_BUILT_IN_STENCILS);

/**
 * R2.4: Converts a real-scale stencil instance into world-space 3D polylines respecting scale,
 * rotation, flipX, and project calibration (`metersPerWorldUnit`).
 */
export function buildStencilWorldPolylines(
  instance: StencilInstanceData,
  definition: StencilDefinition,
  measurement?: MeasurementConfig,
): Vec3[][] {
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;
  const worldW = (instance.widthMeters / mPerUnit) * instance.scale;
  const worldH = (instance.heightMeters / mPerUnit) * instance.scale;
  const cos = Math.cos(instance.rotation);
  const sin = Math.sin(instance.rotation);
  const flipSign = instance.flipX ? -1 : 1;

  return definition.polylines.map((poly) =>
    poly.map(([nx, ny]) => {
      const lx = nx * flipSign * worldW;
      const ly = ny * worldH;
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      return [
        instance.position[0] + rx,
        instance.position[1] + ry,
        instance.position[2],
      ] as Vec3;
    }),
  );
}

/**
 * R2.3: Generates linear array translation offsets for N copies at a physical spacing in meters.
 * Example: count=6, spacingMeters=0.20 => 6 items spanning 1.00 m from first to last!
 */
export function buildLinearArrayOffsets(
  count: number,
  spacingMeters: number,
  axisDir: Vec3,
  measurement?: MeasurementConfig,
): Vec3[] {
  const safeCount = Math.max(1, Math.min(100, Math.floor(count)));
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;
  const worldStep = spacingMeters / mPerUnit;
  const len = Math.hypot(axisDir[0], axisDir[1], axisDir[2]) || 1;
  const ux = axisDir[0] / len;
  const uy = axisDir[1] / len;
  const uz = axisDir[2] / len;

  const offsets: Vec3[] = [];
  for (let i = 0; i < safeCount; i++) {
    offsets.push([ux * worldStep * i, uy * worldStep * i, uz * worldStep * i]);
  }
  return offsets;
}

/**
 * R2.4: Computes world-aligned physical hatch parameters so two adjacent fills share seamless hatch lines.
 */
export function computePhysicalHatchTransform(
  spacingMeters: number,
  angleDeg: number,
  measurement?: MeasurementConfig,
): { patternScale: number; patternAngleRad: number } {
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;
  const safeSpacingMeters = Math.max(0.01, spacingMeters);
  const worldSpacing = safeSpacingMeters / mPerUnit;
  // Pattern shader uses frequency = patternScale * 6.0 per world unit
  const patternScale = Math.max(0.05, Math.min(16, 1 / (worldSpacing * 6)));
  return {
    patternScale,
    patternAngleRad: (angleDeg * Math.PI) / 180,
  };
}
