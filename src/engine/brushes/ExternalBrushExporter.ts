import type { CustomBrushDefinition, GrainTextureId } from '../core/types';
import { serializeBrushFile } from '../../storage/BrushSerializer';

export type ExternalBrushExportFormat = 'guratbrush' | 'gbr' | 'myb' | 'kpp-json';

export interface GbrExportResult {
  bytes: Uint8Array;
  fileName: string;
  warnings: string[];
}

export interface JsonBrushExportResult {
  json: string;
  fileName: string;
  warnings: string[];
}

const utf8Encoder = new TextEncoder();

const GBR_TIP_DIM = 64;

const VOLUMETRIC_3D_BUILDERS = new Set([
  'tube',
  'bevel-ribbon',
  'hull-sculpt',
  'twisted-braid',
  'architectural-extrude',
  'volumetric-cluster',
  'harmony-web',
  'chain-stamp',
]);

const SOFT_GRAINS = new Set<GrainTextureId>([
  'airbrush',
  'cloud',
  'smoke',
  'watercolor',
  'ink-wash',
  'foam',
  'plasma-veil',
]);

const DRY_TOOTH_GRAINS = new Set<GrainTextureId>([
  'pencil',
  'charcoal',
  'pastel',
  'chalk',
  'sponge',
  'conte',
  'crayon',
  'sumi-dry',
  'mypaint-charcoal',
  'hatch',
  'crosshatch',
  'woodcut',
  'bark',
  'concrete',
]);

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function sanitizeExternalBrushSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'custom-brush';
}

function deriveTipHardness(brush: CustomBrushDefinition): number {
  if (brush.defaultMaterialMode === 'cutout') return 0.98;
  if (brush.grainTextureId === 'solid') return 0.92;
  if (SOFT_GRAINS.has(brush.grainTextureId)) return 0.35;
  if (DRY_TOOTH_GRAINS.has(brush.grainTextureId)) return 0.62;
  return 0.76;
}

function deriveNibAspect(brush: CustomBrushDefinition): number {
  if (brush.builder === 'bevel-ribbon' || brush.tubeProfile === 'flat-extrude') {
    return 2.6;
  }
  if (brush.tubeProfile === 'oval') {
    return 1.85;
  }
  if (brush.nibAngle !== undefined && Math.abs(brush.nibAngle) > 1e-4) {
    return 2.2;
  }
  return 1.0;
}

function deterministicNoise(x: number, y: number, salt: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Generates a deterministic 64x64 grayscale alpha tip stamp shaped by the brush
 * geometry profile, grain texture, nib aspect/angle, and derived hardness.
 */
function synthesizeProceduralTip64(brush: CustomBrushDefinition): Uint8Array {
  const dim = GBR_TIP_DIM;
  const mask = new Uint8Array(dim * dim);
  const half = (dim - 1) * 0.5;
  const hardness = deriveTipHardness(brush);
  const aspect = deriveNibAspect(brush);
  const angle = brush.nibAngle ?? 0;
  const ca = Math.cos(-angle);
  const sa = Math.sin(-angle);
  const isBristle = brush.builder === 'multi-bristle';
  const isSquare = brush.tubeProfile === 'square-bevel' || brush.builder === 'architectural-extrude';
  const isTriangle = brush.tubeProfile === 'triangle';
  const isStar = brush.tubeProfile === 'star';
  const isCluster = brush.builder === 'volumetric-cluster' || brush.builder === 'scatter';
  const isDryTooth = DRY_TOOTH_GRAINS.has(brush.grainTextureId);
  const isTextured = brush.grainTextureId !== 'solid' || brush.builder === 'textured-ribbon';
  const softness = clamp(1 - hardness, 0.04, 0.72);
  const grainSalt = brush.grainTextureId.length * 13 + brush.builder.length * 7;

  for (let y = 0; y < dim; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < dim; x++) {
      const nx = (x - half) / half;
      const rx = nx * ca - ny * sa;
      const ry = nx * sa + ny * ca;

      let alpha = 0;
      if (isBristle) {
        const count = Math.max(3, Math.min(9, Math.round(brush.bristleCount ?? 5)));
        let best = 0;
        for (let i = 0; i < count; i++) {
          const offset = (i / (count - 1) - 0.5) * 1.32;
          const d = Math.hypot((rx - offset) * (count * 0.52), ry * 1.35);
          best = Math.max(best, clamp((0.92 - d) / Math.max(0.14, softness), 0, 1));
        }
        alpha = best;
      } else if (isSquare) {
        const d = Math.max(Math.abs(rx), Math.abs(ry));
        alpha = clamp((0.88 - d) / Math.max(0.08, softness * 0.45), 0, 1);
      } else if (isTriangle) {
        // Equilateral triangle signed distance approximation
        const k = Math.sqrt(3);
        const px = Math.abs(rx) - 0.72;
        const py = ry + 0.32;
        const d = Math.max(px + py / k, -py - 0.56, Math.hypot(rx, ry) - 0.92);
        alpha = clamp((-d) / Math.max(0.1, softness * 0.5), 0, 1);
      } else if (isStar) {
        const r = Math.hypot(rx, ry);
        const theta = Math.atan2(ry, rx);
        const lobe = 0.62 + 0.28 * Math.cos(theta * 5);
        alpha = clamp((lobe - r) / Math.max(0.08, softness * 0.4), 0, 1);
      } else if (isCluster) {
        const puffs = Math.max(3, Math.min(6, Math.round(brush.clusterPuffs ?? 4)));
        let best = 0;
        for (let p = 0; p < puffs; p++) {
          const pa = (p / puffs) * Math.PI * 2;
          const cx = Math.cos(pa) * 0.34;
          const cy = Math.sin(pa) * 0.34;
          const d = Math.hypot(rx - cx, ry - cy);
          best = Math.max(best, clamp((0.52 - d) / Math.max(0.16, softness), 0, 1));
        }
        alpha = best;
      } else {
        const d = Math.hypot(rx * (aspect > 1 ? 1.06 : 1), ry * aspect);
        alpha = clamp((0.92 - d) / Math.max(0.08, softness), 0, 1);
      }

      if (alpha > 0 && isTextured) {
        const n = deterministicNoise(x, y, grainSalt);
        if (isDryTooth) {
          alpha *= 0.48 + 0.52 * n;
        } else {
          alpha *= 0.74 + 0.26 * n;
        }
      }

      if (brush.defaultMaterialMode === 'cutout') {
        alpha = alpha >= 0.4 ? 1 : 0;
      }

      mask[y * dim + x] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }

  return mask;
}

export function getExternalBrushExportWarnings(
  brush: CustomBrushDefinition,
  format: ExternalBrushExportFormat,
): string[] {
  if (format === 'guratbrush') {
    return [];
  }

  const targetLabel =
    format === 'gbr'
      ? 'GIMP / Krita (.gbr)'
      : format === 'myb'
        ? 'MyPaint (.myb)'
        : 'Krita Preset Metadata (.kpp.json)';

  const warnings: string[] = [];

  if (VOLUMETRIC_3D_BUILDERS.has(brush.builder)) {
    warnings.push(
      `3D ${brush.builder} geometry is Gurat-specific and is approximated as a 2D tip in ${targetLabel}.`,
    );
  }

  if (brush.defaultMaterialMode === 'glass' || brush.defaultMaterialMode === 'glow') {
    warnings.push(
      `3D ${brush.defaultMaterialMode} shader material is Gurat-specific and is not supported in ${targetLabel}.`,
    );
  }

  if (brush.shaderFx && brush.shaderFx !== 'none') {
    warnings.push(
      `Animated 3D shader FX (${brush.shaderFx}) is Gurat-specific and omitted in ${targetLabel}.`,
    );
  }

  if (brush.gradientEndColor) {
    warnings.push(`Stroke-length gradient color is not preserved in ${targetLabel}.`);
  }

  if (format === 'gbr') {
    warnings.push(
      'GIMP / Krita .gbr v2 stores a 64x64 grayscale tip stamp and spacing only; configure pressure and tilt dynamics in GIMP or Krita.',
    );
  } else if (format === 'myb') {
    if (brush.customTipDataUrl) {
      warnings.push(
        'MyPaint .myb uses procedural dabs; custom PNG tip images are not embedded.',
      );
    }
  } else if (format === 'kpp-json') {
    warnings.push(
      'Krita reads .gbr brush tip files paired with XML or JSON preset metadata; pair this manifest with a .gbr tip export. Proprietary .sut binary encoding is not claimed.',
    );
  }

  return warnings;
}

/**
 * Exports a Gurat brush as a spec-compliant GIMP/Krita .gbr v2 binary brush tip.
 * Round-trips cleanly through importExternalBrushBuffer in ExternalBrushImporter.ts.
 */
export function exportBrushToGbr(brush: CustomBrushDefinition): GbrExportResult {
  const warnings = getExternalBrushExportWarnings(brush, 'gbr');
  const cleanName = (brush.name.trim() || 'Custom Brush').slice(0, 80);
  const nameBytes = utf8Encoder.encode(cleanName);
  const headerSize = 28 + nameBytes.length + 1;
  const tipPixels = synthesizeProceduralTip64(brush);

  const bytes = new Uint8Array(headerSize + tipPixels.length);
  const view = new DataView(bytes.buffer);

  view.setUint32(0, headerSize, false);
  view.setUint32(4, 2, false); // GIMP .gbr version 2
  view.setUint32(8, GBR_TIP_DIM, false); // width = 64
  view.setUint32(12, GBR_TIP_DIM, false); // height = 64
  view.setUint32(16, 1, false); // bytesPerPixel = 1 (grayscale alpha mask)
  // ASCII magic 'GIMP'
  bytes[20] = 0x47;
  bytes[21] = 0x49;
  bytes[22] = 0x4d;
  bytes[23] = 0x50;
  const spacingPct = Math.round(clamp((brush.spacing ?? 0.35) * 100, 1, 400));
  view.setUint32(24, spacingPct, false);

  bytes.set(nameBytes, 28);
  bytes[28 + nameBytes.length] = 0; // null terminator
  bytes.set(tipPixels, headerSize);

  return {
    bytes,
    fileName: `${sanitizeExternalBrushSlug(cleanName)}.gbr`,
    warnings,
  };
}

/**
 * Exports a Gurat brush as valid MyPaint .myb v3 JSON.
 * Round-trips cleanly through importExternalBrushBuffer in ExternalBrushImporter.ts.
 */
export function exportBrushToMyb(brush: CustomBrushDefinition): JsonBrushExportResult {
  const warnings = getExternalBrushExportWarnings(brush, 'myb');
  const cleanName = (brush.name.trim() || 'Custom Brush').slice(0, 80);
  const radiusScale = clamp(brush.defaultSize / 0.016, 0.5, 40);
  const radiusLog = Number(Math.log(radiusScale).toFixed(4));
  const opacity = Number(clamp(brush.defaultOpacity, 0.05, 1).toFixed(4));
  const hardness = Number(deriveTipHardness(brush).toFixed(4));
  const spacing = clamp(brush.spacing ?? 0.65, 0.1, 4.0);
  const dabsPerRadius = Number(clamp(2.0 / spacing, 0.25, 8.0).toFixed(4));
  const offsetRandom = Number(clamp(brush.jitterOffset ?? 0, 0, 3.0).toFixed(4));
  const nibAspect = Number(deriveNibAspect(brush).toFixed(3));
  const nibAngleDeg = Number((((brush.nibAngle ?? 0) * 180) / Math.PI).toFixed(2));
  const pSize = clamp(brush.pressureSizeInfluence ?? 0.65, 0, 1);
  const pOpacity = clamp(brush.pressureOpacityInfluence ?? 0, 0, 1);
  const pCurve = clamp(brush.pressureCurve ?? 1.0, 0.35, 2.5);
  const midPressure = 0.5;
  const curvedMid = Math.pow(midPressure, pCurve);
  const minDrop = Number((-pSize * 1.4).toFixed(4));
  const midDrop = Number((-pSize * 1.4 * (1 - curvedMid)).toFixed(4));
  const hueChange = Number(clamp((brush.hueJitter ?? 0) * 4, 0, 1).toFixed(4));
  const satChange = Number(clamp((brush.saturationJitter ?? 0) * 2, 0, 1).toFixed(4));
  const valChange = Number(clamp((brush.lightnessJitter ?? 0) * 2.5, 0, 1).toFixed(4));

  const payload = {
    version: 3,
    name: cleanName,
    comment: `Exported from Gurat 3D Brush Studio (${cleanName})`,
    parent_brush_name: brush.grainTextureId === 'mypaint-charcoal' ? 'charcoal' : '',
    settings: {
      radius_logarithmic: {
        base_value: radiusLog,
        points: {
          pressure: [
            [0.0, minDrop],
            [midPressure, midDrop],
            [1.0, 0.0],
          ],
        },
      },
      opaque: {
        base_value: opacity,
        points: {},
      },
      opaque_multiply: {
        base_value: 1.0,
        points: {
          pressure: [
            [0.0, Number((1 - pOpacity).toFixed(4))],
            [1.0, 1.0],
          ],
        },
      },
      hardness: {
        base_value: hardness,
        points: {},
      },
      dabs_per_basic_radius: {
        base_value: dabsPerRadius,
        points: {},
      },
      offset_by_random: {
        base_value: offsetRandom,
        points: {},
      },
      elliptical_dab_ratio: {
        base_value: nibAspect,
        points: {},
      },
      elliptical_dab_angle: {
        base_value: nibAngleDeg,
        points: {},
      },
      change_color_h: {
        base_value: hueChange,
        points: {},
      },
      change_color_s: {
        base_value: satChange,
        points: {},
      },
      change_color_hsl_s: {
        base_value: satChange,
        points: {},
      },
      change_color_l: {
        base_value: valChange,
        points: {},
      },
      change_color_v: {
        base_value: valChange,
        points: {},
      },
      slow_tracking: {
        base_value: brush.taperStart > 0.1 || brush.taperEnd > 0.14 ? 0.35 : 0.0,
        points: {},
      },
      stroke_threshold: {
        base_value: 0.0,
        points: {},
      },
    },
  };

  return {
    json: `${JSON.stringify(payload, null, 2)}\n`,
    fileName: `${sanitizeExternalBrushSlug(cleanName)}.myb`,
    warnings,
  };
}

/**
 * Exports a Krita-compatible .kpp.json preset parameter manifest alongside
 * an honest compatibility note (never claiming proprietary .sut binary encoding).
 */
export function exportBrushToKritaPresetMeta(
  brush: CustomBrushDefinition,
): JsonBrushExportResult {
  const warnings = getExternalBrushExportWarnings(brush, 'kpp-json');
  const cleanName = (brush.name.trim() || 'Custom Brush').slice(0, 80);
  const slug = sanitizeExternalBrushSlug(cleanName);
  const diameterPx = Math.round(clamp(brush.defaultSize * 500, 2, 300));
  const spacing = Number(clamp((brush.spacing ?? 0.35) * 0.4, 0.05, 2.0).toFixed(3));
  const angleDeg = Number((((brush.nibAngle ?? 0) * 180) / Math.PI).toFixed(2));

  const manifest = {
    schema: 'gurat.krita-preset-meta/v1',
    format: 'kpp-json',
    name: cleanName,
    paintopId: 'paintbrush',
    tipFileReference: `${slug}.gbr`,
    compatibilityNote:
      'Krita reads .gbr brush tip files together with XML or JSON preset parameters. Export the matching .gbr tip for the stamp mask. Gurat exports open formats only and does not claim proprietary .sut binary encoding.',
    tip: {
      width: GBR_TIP_DIM,
      height: GBR_TIP_DIM,
      sourceBuilder: brush.builder,
      tubeProfile: brush.tubeProfile ?? null,
      grainTextureId: brush.grainTextureId,
      hardness: Number(deriveTipHardness(brush).toFixed(3)),
      nibAspect: Number(deriveNibAspect(brush).toFixed(3)),
      angleDeg,
      spacing,
    },
    parameters: {
      diameterPx,
      opacity: Number(clamp(brush.defaultOpacity, 0.05, 1).toFixed(3)),
      pressureSizeInfluence: Number(clamp(brush.pressureSizeInfluence ?? 0.65, 0, 1).toFixed(3)),
      pressureOpacityInfluence: Number(
        clamp(brush.pressureOpacityInfluence ?? 0, 0, 1).toFixed(3),
      ),
      pressureCurve: Number(clamp(brush.pressureCurve ?? 1.0, 0.35, 2.5).toFixed(3)),
      tiltSizeInfluence: Number(clamp(brush.tiltSizeInfluence ?? 0, 0, 1).toFixed(3)),
      scatterAmount: Number(clamp((brush.jitterOffset ?? 0) * 0.5, 0, 2).toFixed(3)),
      sizeJitter: Number(clamp(brush.jitterScale ?? 0, 0, 1).toFixed(3)),
      rotationJitterDeg: Math.round(((brush.jitterRotation ?? 0) * 180) / Math.PI),
      hueJitter: Number(clamp(brush.hueJitter ?? 0, 0, 0.5).toFixed(3)),
      saturationJitter: Number(clamp(brush.saturationJitter ?? 0, 0, 0.5).toFixed(3)),
      lightnessJitter: Number(clamp(brush.lightnessJitter ?? 0, 0, 0.4).toFixed(3)),
    },
    lossyWarnings: warnings,
  };

  return {
    json: `${JSON.stringify(manifest, null, 2)}\n`,
    fileName: `${slug}.kpp.json`,
    warnings,
  };
}

function triggerBrowserDownload(data: BlobPart, fileName: string, mimeType: string): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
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
}

export function downloadExternalBrushFile(
  brush: CustomBrushDefinition,
  format: ExternalBrushExportFormat,
): { fileName: string; warnings: string[] } {
  switch (format) {
    case 'guratbrush': {
      const json = serializeBrushFile(brush);
      const fileName = `${sanitizeExternalBrushSlug(brush.name)}.guratbrush`;
      triggerBrowserDownload(json, fileName, 'application/json');
      return { fileName, warnings: [] };
    }
    case 'gbr': {
      const res = exportBrushToGbr(brush);
      triggerBrowserDownload(res.bytes as BlobPart, res.fileName, 'application/octet-stream');
      return { fileName: res.fileName, warnings: res.warnings };
    }
    case 'myb': {
      const res = exportBrushToMyb(brush);
      triggerBrowserDownload(res.json, res.fileName, 'application/json');
      return { fileName: res.fileName, warnings: res.warnings };
    }
    case 'kpp-json': {
      const res = exportBrushToKritaPresetMeta(brush);
      triggerBrowserDownload(res.json, res.fileName, 'application/json');
      return { fileName: res.fileName, warnings: res.warnings };
    }
  }
}
