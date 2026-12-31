import type {
  BrushDimensionMode,
  BrushGeometryKind,
  BrushPackId,
  BrushPreset,
} from '../core/types';

export interface BrushDimensionSupport {
  readonly nativeMode: BrushDimensionMode;
  readonly canToggle: boolean;
  readonly unsupportedReason?: string;
}

export interface ResolvedBrushDimension {
  readonly preset: BrushPreset;
  readonly effectiveMode: BrushDimensionMode;
  readonly isFlatOverride: boolean;
  readonly isVolumetricOverride: boolean;
}

const VOLUMETRIC_BUILDERS: ReadonlySet<BrushGeometryKind> = new Set<BrushGeometryKind>([
  'tube',
  'bevel-ribbon',
  'hull-sculpt',
  'architectural-extrude',
  'twisted-braid',
  'volumetric-cluster',
  'chain-stamp',
]);

const BEVEL_PACK_IDS: ReadonlySet<BrushPackId> = new Set<BrushPackId>([
  'calligraphy-sumi',
  'markers-highlighters',
  'acrylic-knife',
  'gouache-tempera',
  'oil-impasto',
]);

/**
 * Returns the brush preset's natural geometry dimension (2D flat vs 3D volumetric).
 */
export function getBrushNativeDimension(preset: BrushPreset): BrushDimensionMode {
  return VOLUMETRIC_BUILDERS.has(preset.builder) ? '3d' : '2d';
}

/**
 * Describes whether a brush supports switching between 2D (flat) and 3D (volumetric).
 */
export function getBrushDimensionSupport(preset: BrushPreset): BrushDimensionSupport {
  const nativeMode = getBrushNativeDimension(preset);
  if (preset.builder === 'harmony-web') {
    return {
      nativeMode: '2d',
      canToggle: false,
      unsupportedReason: 'Harmony web filaments are inherently 2D and stay flat.',
    };
  }
  return {
    nativeMode,
    canToggle: true,
  };
}

/**
 * Resolves the effective BrushPreset and override flags for a stroke's dimensionMode.
 * When mode is undefined (legacy strokes / existing projects), returns the exact native preset untouched.
 */
export function resolveBrushPresetForDimension(
  preset: BrushPreset,
  mode?: BrushDimensionMode,
): ResolvedBrushDimension {
  const support = getBrushDimensionSupport(preset);
  if (!mode || !support.canToggle) {
    return {
      preset,
      effectiveMode: support.nativeMode,
      isFlatOverride: false,
      isVolumetricOverride: false,
    };
  }
  if (mode === support.nativeMode) {
    return {
      preset,
      effectiveMode: support.nativeMode,
      isFlatOverride: mode === '2d',
      isVolumetricOverride: false,
    };
  }

  if (mode === '2d') {
    switch (preset.builder) {
      case 'tube': {
        const flatBuilder: BrushGeometryKind =
          preset.grainTextureId === 'solid' && !preset.customTipDataUrl
            ? 'ribbon'
            : 'textured-ribbon';
        const nibAngle =
          preset.nibAngle ??
          (preset.tubeProfile === 'flat-extrude' ? (-25 * Math.PI) / 180 : undefined);
        return {
          preset: {
            ...preset,
            builder: flatBuilder,
            ...(nibAngle !== undefined ? { nibAngle } : {}),
          },
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
      }
      case 'bevel-ribbon':
      case 'hull-sculpt':
      case 'architectural-extrude': {
        const flatBuilder: BrushGeometryKind =
          preset.grainTextureId === 'solid' && !preset.customTipDataUrl
            ? 'ribbon'
            : 'textured-ribbon';
        return {
          preset: {
            ...preset,
            builder: flatBuilder,
          },
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
      }
      case 'twisted-braid': {
        return {
          preset: {
            ...preset,
            builder: 'multi-bristle',
            bristleCount: Math.max(2, Math.min(6, Math.round(preset.braidStrands ?? 3))),
            bristleSpread: 1.0,
          },
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
      }
      case 'volumetric-cluster': {
        return {
          preset: {
            ...preset,
            builder: 'scatter',
            spacing: preset.spacing ?? 0.65,
            jitterScale: preset.jitterScale ?? 0.3,
            jitterOffset: preset.jitterOffset ?? 0.4,
          },
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
      }
      case 'chain-stamp': {
        return {
          preset,
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
      }
      default:
        return {
          preset,
          effectiveMode: '2d',
          isFlatOverride: true,
          isVolumetricOverride: false,
        };
    }
  }

  // mode === '3d' on natively 2D brushes
  switch (preset.builder) {
    case 'ribbon':
    case 'textured-ribbon': {
      const preferBevel =
        preset.nibAngle !== undefined ||
        (preset.packId !== undefined && BEVEL_PACK_IDS.has(preset.packId));
      if (preferBevel) {
        return {
          preset: {
            ...preset,
            builder: 'bevel-ribbon',
            bevelDepth: preset.bevelDepth ?? 0.68,
          },
          effectiveMode: '3d',
          isFlatOverride: false,
          isVolumetricOverride: true,
        };
      }
      return {
        preset: {
          ...preset,
          builder: 'tube',
          tubeProfile: preset.tubeProfile ?? 'round',
          tubeSides: preset.tubeSides ?? 8,
        },
        effectiveMode: '3d',
        isFlatOverride: false,
        isVolumetricOverride: true,
      };
    }
    case 'multi-bristle': {
      return {
        preset,
        effectiveMode: '3d',
        isFlatOverride: false,
        isVolumetricOverride: true,
      };
    }
    case 'scatter': {
      return {
        preset: {
          ...preset,
          builder: 'volumetric-cluster',
          clusterPuffs: preset.clusterPuffs ?? 3,
          spacing: preset.spacing ?? 0.75,
          jitterScale: preset.jitterScale ?? 0.25,
          jitterOffset: preset.jitterOffset ?? 0.4,
        },
        effectiveMode: '3d',
        isFlatOverride: false,
        isVolumetricOverride: true,
      };
    }
    default:
      return {
        preset,
        effectiveMode: support.nativeMode,
        isFlatOverride: false,
        isVolumetricOverride: false,
      };
  }
}
