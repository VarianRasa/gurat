import { useEffect, useRef, useState } from 'react';
import { resolveBrushPresetForDimension } from '../../engine/brushes/BrushDimension';
import { getBrushPreset } from '../../engine/brushes/BrushPresets';
import type { BrushPreset, ToolId } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';

export type BrushCursorShape =
  | 'precision-ring'
  | 'chisel-ribbon'
  | 'bevel-bar'
  | 'round'
  | 'oval'
  | 'square-bevel'
  | 'triangle'
  | 'star'
  | 'multi-bristle'
  | 'chain-link'
  | 'cluster'
  | 'leaf-stamp'
  | 'spray-halo'
  | 'chalk-grain'
  | 'wash-ring'
  | 'hull-diamond'
  | 'braid-helix'
  | 'harmony-web'
  | 'molding-profile'
  | 'eraser-circle'
  | 'liquify-ring';

export interface BrushCursorSpec {
  visibleForTool: boolean;
  shape: BrushCursorShape;
  sizePx: number;
  angleDeg: number;
  bristleCount: number;
}

export interface ResolveBrushCursorInput {
  preset: BrushPreset;
  activeTool: ToolId;
  brushSize: number;
  liquifyRadius: number;
  pixelsPerWorldUnit: number;
  touchOrbitMode?: boolean;
  isDrawingGuide?: boolean;
  pressureScale?: number;
}

const MIN_CURSOR_PX = 14;
const MAX_CURSOR_PX = 180;
const SIZE_PREVIEW_MS = 750;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/**
 * Maps any Gurat brush preset + active tool + brush size + camera scale
 * into an exact screen-space cursor silhouette and pixel footprint.
 */
export function resolveBrushCursorSpec({
  preset,
  activeTool,
  brushSize,
  liquifyRadius,
  pixelsPerWorldUnit,
  touchOrbitMode = false,
  isDrawingGuide = false,
  pressureScale = 1,
}: ResolveBrushCursorInput): BrushCursorSpec {
  const safePxPerUnit =
    Number.isFinite(pixelsPerWorldUnit) && pixelsPerWorldUnit > 0
      ? pixelsPerWorldUnit
      : 130;
  const safePressure = clamp(pressureScale, 0.55, 1.3);

  if (touchOrbitMode || isDrawingGuide) {
    return {
      visibleForTool: false,
      shape: 'round',
      sizePx: MIN_CURSOR_PX,
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (activeTool === 'erase') {
    const rawPx = Math.max(0.01, brushSize) * 1.45 * safePxPerUnit * safePressure;
    return {
      visibleForTool: true,
      shape: 'eraser-circle',
      sizePx: clamp(rawPx, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (activeTool === 'liquify') {
    const rawPx = Math.max(0.05, liquifyRadius) * 2 * safePxPerUnit;
    return {
      visibleForTool: true,
      shape: 'liquify-ring',
      sizePx: clamp(rawPx, 24, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (activeTool !== 'draw') {
    return {
      visibleForTool: false,
      shape: 'round',
      sizePx: MIN_CURSOR_PX,
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // Scale world brushSize into a crisp, proportional screen-space diameter
  const worldDiameter = Math.max(0.008, brushSize) * 1.65;
  const basePx = clamp(worldDiameter * safePxPerUnit * safePressure, MIN_CURSOR_PX, MAX_CURSOR_PX);

  // 1. Multi-bristle rake/fan brushes
  if (preset.builder === 'multi-bristle') {
    const spread = clamp(preset.bristleSpread ?? 1.2, 0.6, 2.2);
    return {
      visibleForTool: true,
      shape: 'multi-bristle',
      sizePx: clamp(basePx * Math.max(1, spread * 0.9), 18, MAX_CURSOR_PX),
      angleDeg: preset.nibAngle ?? 0,
      bristleCount: Math.max(3, Math.min(7, Math.round(preset.bristleCount ?? 5))),
    };
  }

  // 2. Chain / stitch stamps
  if (preset.builder === 'chain-stamp') {
    return {
      visibleForTool: true,
      shape: 'chain-link',
      sizePx: clamp(basePx * 1.1, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 3. Volumetric clouds / foliage clusters
  if (preset.builder === 'volumetric-cluster') {
    return {
      visibleForTool: true,
      shape: 'cluster',
      sizePx: clamp(basePx * 1.2, 20, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 4. Bevel ribbon
  if (preset.builder === 'bevel-ribbon') {
    return {
      visibleForTool: true,
      shape: 'bevel-bar',
      sizePx: clamp(basePx * 1.1, 18, MAX_CURSOR_PX),
      angleDeg: preset.nibAngle ?? -28,
      bristleCount: 1,
    };
  }

  // 4b. Mega Brush Hybrid builders
  if (preset.builder === 'hull-sculpt') {
    return {
      visibleForTool: true,
      shape: 'hull-diamond',
      sizePx: clamp(basePx * 1.18, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (preset.builder === 'twisted-braid') {
    return {
      visibleForTool: true,
      shape: 'braid-helix',
      sizePx: clamp(basePx * 1.2, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (preset.builder === 'harmony-web') {
    return {
      visibleForTool: true,
      shape: 'harmony-web',
      sizePx: clamp(basePx * 1.22, 20, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  if (preset.builder === 'architectural-extrude') {
    return {
      visibleForTool: true,
      shape: 'molding-profile',
      sizePx: clamp(basePx * 1.15, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 5. Scatter brushes (leaves/petals vs airbrush/spray/dots)
  if (preset.builder === 'scatter') {
    const isLeaf = preset.grainTextureId === 'leaf' || preset.grainTextureId === 'petal';
    return {
      visibleForTool: true,
      shape: isLeaf ? 'leaf-stamp' : 'spray-halo',
      sizePx: clamp(basePx * 1.2, 18, MAX_CURSOR_PX),
      angleDeg: isLeaf ? -30 : 0,
      bristleCount: 1,
    };
  }

  // 6. 3D Tube profiles
  if (preset.builder === 'tube') {
    const profile = preset.tubeProfile ?? 'round';
    if (profile === 'flat-extrude') {
      return {
        visibleForTool: true,
        shape: 'chisel-ribbon',
        sizePx: clamp(basePx * 1.1, 18, MAX_CURSOR_PX),
        angleDeg: preset.nibAngle ?? -25,
        bristleCount: 1,
      };
    }
    const tubeShapeMap: Record<string, BrushCursorShape> = {
      round: 'round',
      oval: 'oval',
      'square-bevel': 'square-bevel',
      triangle: 'triangle',
      star: 'star',
    };
    return {
      visibleForTool: true,
      shape: tubeShapeMap[profile] ?? 'round',
      sizePx: basePx,
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 7. Calligraphy, chisel markers, flat gouache, palette knives
  if (
    preset.nibAngle !== undefined ||
    preset.packId === 'calligraphy-sumi' ||
    preset.packId === 'markers-highlighters' ||
    preset.packId === 'acrylic-knife' ||
    preset.packId === 'gouache-tempera'
  ) {
    return {
      visibleForTool: true,
      shape: 'chisel-ribbon',
      sizePx: clamp(basePx * 1.15, 18, MAX_CURSOR_PX),
      angleDeg: preset.nibAngle ?? -35,
      bristleCount: 1,
    };
  }

  // 8. Airbrush mist pack (ribbon-based soft airbrushes)
  if (preset.packId === 'airbrush-mist' || preset.grainTextureId === 'airbrush') {
    return {
      visibleForTool: true,
      shape: 'spray-halo',
      sizePx: clamp(basePx * 1.25, 20, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 9. Charcoal & Pastel dry media
  if (preset.packId === 'charcoal-conte' || preset.packId === 'pastels-chalk') {
    return {
      visibleForTool: true,
      shape: 'chalk-grain',
      sizePx: clamp(basePx * 1.1, 16, MAX_CURSOR_PX),
      angleDeg: -22,
      bristleCount: 1,
    };
  }

  // 10. Watercolor & Wet Wash
  if (preset.packId === 'watercolor-wash') {
    return {
      visibleForTool: true,
      shape: 'wash-ring',
      sizePx: clamp(basePx * 1.15, 18, MAX_CURSOR_PX),
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  // 11. Pencils & Technical Pens (precision reticle)
  if (preset.packId === 'pencils-graphite' || preset.packId === 'technical-pens') {
    return {
      visibleForTool: true,
      shape: 'precision-ring',
      sizePx: basePx,
      angleDeg: 0,
      bristleCount: 1,
    };
  }

  return {
    visibleForTool: true,
    shape: 'round',
    sizePx: basePx,
    angleDeg: 0,
    bristleCount: 1,
  };
}

function renderCursorShapePaths(
  shape: BrushCursorShape,
  angleDeg: number,
  bristleCount: number,
  isHalo: boolean,
) {
  const sw = isHalo ? 3.2 : 1.45;
  const strokeOpacity = isHalo ? 0.88 : 0.96;

  switch (shape) {
    case 'precision-ring':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="40" />
          <line x1="50" y1="4" x2="50" y2="16" />
          <line x1="50" y1="84" x2="50" y2="96" />
          <line x1="4" y1="50" x2="16" y2="50" />
          <line x1="84" y1="50" x2="96" y2="50" />
        </g>
      );

    case 'chisel-ribbon':
      return (
        <g transform={`rotate(${angleDeg} 50 50)`} strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <rect x="10" y="34" width="80" height="32" rx="7" />
        </g>
      );

    case 'bevel-bar':
      return (
        <g transform={`rotate(${angleDeg} 50 50)`} strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <polygon points="18,32 82,32 92,42 92,58 82,68 18,68 8,58 8,42" />
          <line x1="22" y1="50" x2="78" y2="50" strokeOpacity={isHalo ? 0.6 : 0.55} />
        </g>
      );

    case 'oval':
      return (
        <g transform="rotate(-20 50 50)" strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <ellipse cx="50" cy="50" rx="44" ry="28" />
        </g>
      );

    case 'square-bevel':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <polygon points="22,12 78,12 88,22 88,78 78,88 22,88 12,78 12,22" />
        </g>
      );

    case 'triangle':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <polygon points="50,10 88,82 12,82" />
        </g>
      );

    case 'star':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <polygon points="50,8 61,32 87,28 71,50 87,72 61,68 50,92 39,68 13,72 29,50 13,28 39,32" />
        </g>
      );

    case 'multi-bristle': {
      const count = Math.max(3, Math.min(7, bristleCount));
      const span = 74;
      const startX = 50 - span / 2;
      const step = count > 1 ? span / (count - 1) : 0;
      const r = count >= 6 ? 5.2 : 6.4;
      return (
        <g transform={`rotate(${angleDeg} 50 50)`} strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <line x1={startX} y1="50" x2={startX + span} y2="50" strokeDasharray="3 4" strokeOpacity={isHalo ? 0.5 : 0.45} />
          {Array.from({ length: count }, (_, i) => (
            <circle key={i} cx={startX + i * step} cy="50" r={r} />
          ))}
        </g>
      );
    }

    case 'chain-link':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <rect x="10" y="28" width="80" height="44" rx="22" />
          <line x1="30" y1="50" x2="70" y2="50" />
        </g>
      );

    case 'cluster':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <path d="M28,68 C16,68 10,59 12,48 C13,38 22,32 32,33 C36,20 50,14 62,21 C74,22 84,31 85,43 C92,51 89,64 78,68 C73,79 58,84 46,79 C38,82 29,76 28,68 Z" />
        </g>
      );

    case 'leaf-stamp':
      return (
        <g transform={`rotate(${angleDeg} 50 50)`} strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <path d="M12,50 C26,22 74,22 88,50 C74,78 26,78 12,50 Z" />
          <line x1="18" y1="50" x2="82" y2="50" strokeOpacity={isHalo ? 0.55 : 0.5} />
        </g>
      );

    case 'spray-halo':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="42" strokeDasharray="7 6" />
          <circle cx="30" cy="34" r="2.2" />
          <circle cx="70" cy="36" r="2.2" />
          <circle cx="66" cy="68" r="2.2" />
          <circle cx="34" cy="66" r="2.2" />
        </g>
      );

    case 'chalk-grain':
      return (
        <g transform={`rotate(${angleDeg} 50 50)`} strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <ellipse cx="50" cy="50" rx="42" ry="30" strokeDasharray="10 4 4 4" />
        </g>
      );

    case 'wash-ring':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="43" />
          <circle cx="50" cy="50" r="30" strokeDasharray="5 5" strokeOpacity={isHalo ? 0.6 : 0.55} />
        </g>
      );

    case 'hull-diamond':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <polygon points="50,8 84,30 84,70 50,92 16,70 16,30" />
          <polygon points="50,24 68,50 50,76 32,50" strokeOpacity={isHalo ? 0.65 : 0.6} />
          <line x1="50" y1="8" x2="50" y2="24" strokeOpacity={isHalo ? 0.55 : 0.5} />
          <line x1="50" y1="76" x2="50" y2="92" strokeOpacity={isHalo ? 0.55 : 0.5} />
          <line x1="16" y1="30" x2="32" y2="50" strokeOpacity={isHalo ? 0.55 : 0.5} />
          <line x1="84" y1="30" x2="68" y2="50" strokeOpacity={isHalo ? 0.55 : 0.5} />
        </g>
      );

    case 'braid-helix':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <path d="M10,50 C22,20 38,20 50,50 C62,80 78,80 90,50" />
          <path d="M10,50 C22,80 38,80 50,50 C62,20 78,20 90,50" strokeDasharray="10 4" />
          <ellipse
            cx="50"
            cy="50"
            rx="42"
            ry="26"
            strokeOpacity={isHalo ? 0.38 : 0.32}
            strokeDasharray="4 5"
          />
        </g>
      );

    case 'harmony-web':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="22" />
          <circle cx="50" cy="50" r="44" strokeDasharray="4 5" strokeOpacity={isHalo ? 0.65 : 0.55} />
          <line x1="50" y1="6" x2="50" y2="28" strokeOpacity={isHalo ? 0.6 : 0.55} />
          <line x1="50" y1="72" x2="50" y2="94" strokeOpacity={isHalo ? 0.6 : 0.55} />
          <line x1="6" y1="50" x2="28" y2="50" strokeOpacity={isHalo ? 0.6 : 0.55} />
          <line x1="72" y1="50" x2="94" y2="50" strokeOpacity={isHalo ? 0.6 : 0.55} />
          <line x1="19" y1="19" x2="34" y2="34" strokeOpacity={isHalo ? 0.52 : 0.45} />
          <line x1="81" y1="19" x2="66" y2="34" strokeOpacity={isHalo ? 0.52 : 0.45} />
          <line x1="19" y1="81" x2="34" y2="66" strokeOpacity={isHalo ? 0.52 : 0.45} />
          <line x1="81" y1="81" x2="66" y2="66" strokeOpacity={isHalo ? 0.52 : 0.45} />
          <line x1="20" y1="30" x2="72" y2="20" strokeOpacity={isHalo ? 0.42 : 0.35} />
          <line x1="28" y1="80" x2="80" y2="70" strokeOpacity={isHalo ? 0.42 : 0.35} />
        </g>
      );

    case 'molding-profile':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <path d="M12,80 L88,80 L88,68 L74,68 L74,54 L60,54 L60,38 L44,38 L44,24 L12,24 Z" />
          <line x1="12" y1="54" x2="60" y2="54" strokeOpacity={isHalo ? 0.5 : 0.45} />
          <line x1="12" y1="68" x2="74" y2="68" strokeOpacity={isHalo ? 0.5 : 0.45} />
        </g>
      );

    case 'eraser-circle':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="42" strokeDasharray="8 5" />
          <line x1="38" y1="38" x2="62" y2="62" />
          <line x1="62" y1="38" x2="38" y2="62" />
        </g>
      );

    case 'liquify-ring':
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="44" strokeDasharray="10 5" />
          <circle cx="50" cy="50" r="20" strokeOpacity={isHalo ? 0.65 : 0.6} />
        </g>
      );

    case 'round':
    default:
      return (
        <g strokeWidth={sw} strokeOpacity={strokeOpacity}>
          <circle cx="50" cy="50" r="42" />
        </g>
      );
  }
}

export interface BrushCursorOverlayProps {
  viewportRef: React.RefObject<HTMLDivElement | null>;
  onNativeCursorHiddenChange?: (hidden: boolean) => void;
}

/**
 * Live 60-120fps brush cursor overlay supporting mouse hover/drag,
 * stylus/pen (with live pressure scaling), and finger/touch contacts.
 */
export function BrushCursorOverlay({
  viewportRef,
  onNativeCursorHiddenChange,
}: BrushCursorOverlayProps) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const theme = useGuratStore((s) => s.theme);
  const openPopover = useGuratStore((s) => s.openPopover);
  const settingsOpen = useGuratStore((s) => s.settingsOpen);
  const customBrushModalOpen = useGuratStore((s) => s.customBrushModalOpen);
  const externalImportOpen = useGuratStore((s) => s.externalImportOpen);
  const authModalOpen = useGuratStore((s) => s.authModalOpen);
  const communityOpen = useGuratStore((s) => s.communityOpen);
  const publishModalOpen = useGuratStore((s) => s.publishModalOpen);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const lastPointerTypeRef = useRef<string>('mouse');
  const lastCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSizeRef = useRef<number>(snapshot.brushSize);
  const prevLiquifyRef = useRef<number>(snapshot.liquifyRadius);

  const [pointerVisible, setPointerVisible] = useState(false);
  const [sizePreviewVisible, setSizePreviewVisible] = useState(false);
  const [pointerType, setPointerType] = useState<string>('mouse');
  const [pressureScale, setPressureScale] = useState(1);
  const [pxPerUnit, setPxPerUnit] = useState<number>(() =>
    engine && typeof engine.getPixelsPerWorldUnit === 'function'
      ? engine.getPixelsPerWorldUnit()
      : 130,
  );

  const uiOverlayBlocking =
    openPopover !== 'none' ||
    settingsOpen ||
    customBrushModalOpen ||
    externalImportOpen ||
    authModalOpen ||
    communityOpen ||
    publishModalOpen;

  const activePreset = getBrushPreset(snapshot.brushId);
  const effectiveCursorPreset = resolveBrushPresetForDimension(
    activePreset,
    snapshot.brushDimensionMode,
  ).preset;
  const spec = resolveBrushCursorSpec({
    preset: effectiveCursorPreset,
    activeTool: snapshot.activeTool,
    brushSize: snapshot.brushSize,
    liquifyRadius: snapshot.liquifyRadius,
    pixelsPerWorldUnit: pxPerUnit,
    touchOrbitMode: snapshot.touchOrbitMode,
    isDrawingGuide: snapshot.isDrawingGuide,
    pressureScale,
  });

  const shouldHideNativeCursor =
    spec.visibleForTool &&
    !uiOverlayBlocking &&
    pointerVisible &&
    pointerType !== 'touch';

  useEffect(() => {
    onNativeCursorHiddenChange?.(shouldHideNativeCursor);
  }, [onNativeCursorHiddenChange, shouldHideNativeCursor]);

  useEffect(() => {
    return () => {
      onNativeCursorHiddenChange?.(false);
    };
  }, [onNativeCursorHiddenChange]);

  // Keep pixel-per-world-unit synced with live 3D camera zoom & projection
  useEffect(() => {
    if (!engine || typeof engine.getPixelsPerWorldUnit !== 'function') return;
    const syncScale = () => {
      const next = engine.getPixelsPerWorldUnit();
      setPxPerUnit((prev) => (Math.abs(prev - next) > 1.5 ? next : prev));
    };
    syncScale();
    const unsubCam = engine.events.on('cameraChange', syncScale);
    window.addEventListener('resize', syncScale);
    return () => {
      unsubCam();
      window.removeEventListener('resize', syncScale);
    };
  }, [engine]);

  // Briefly display centered brush size/shape preview when adjusting Brush Size slider
  useEffect(() => {
    const sizeChanged = Math.abs(snapshot.brushSize - prevSizeRef.current) > 1e-5;
    const liquifyChanged = Math.abs(snapshot.liquifyRadius - prevLiquifyRef.current) > 1e-5;
    prevSizeRef.current = snapshot.brushSize;
    prevLiquifyRef.current = snapshot.liquifyRadius;

    if (!sizeChanged && !liquifyChanged) return;
    if (!spec.visibleForTool || pointerVisible) return;

    setSizePreviewVisible(true);
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => {
      previewTimerRef.current = null;
      setSizePreviewVisible(false);
    }, SIZE_PREVIEW_MS);
  }, [pointerVisible, snapshot.brushSize, snapshot.liquifyRadius, spec.visibleForTool]);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
    };
  }, []);

  // Track mouse, stylus (pen), and finger/hand (touch) directly on viewport container
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const positionOverlay = (clientX: number, clientY: number) => {
      const rect = viewport.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      lastCoordsRef.current = { x, y };
      if (overlayRef.current) {
        overlayRef.current.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      }
    };

    const handlePointerEnter = (e: PointerEvent) => {
      lastPointerTypeRef.current = e.pointerType || 'mouse';
      setPointerType(lastPointerTypeRef.current);
      if (lastPointerTypeRef.current !== 'touch') {
        positionOverlay(e.clientX, e.clientY);
        setPointerVisible(true);
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const pType = e.pointerType || 'mouse';
      lastPointerTypeRef.current = pType;
      setPointerType(pType);
      activePointersRef.current.add(e.pointerId);

      // Hide during multi-touch pinch/orbit gestures
      if (activePointersRef.current.size > 1) {
        setPointerVisible(false);
        return;
      }

      positionOverlay(e.clientX, e.clientY);
      setSizePreviewVisible(false);
      setPointerVisible(true);

      if (pType === 'pen' && snapshot.pressureEnabled && e.pressure > 0) {
        setPressureScale(clamp(0.65 + e.pressure * 0.55, 0.65, 1.25));
      } else {
        setPressureScale(1);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const pType = e.pointerType || 'mouse';
      lastPointerTypeRef.current = pType;
      setPointerType(pType);

      if (activePointersRef.current.size > 1) {
        setPointerVisible(false);
        return;
      }

      if (pType === 'touch' && activePointersRef.current.size === 0) {
        return;
      }

      positionOverlay(e.clientX, e.clientY);
      setSizePreviewVisible(false);
      setPointerVisible(true);

      if (pType === 'pen' && snapshot.pressureEnabled && e.buttons > 0 && e.pressure > 0) {
        setPressureScale(clamp(0.65 + e.pressure * 0.55, 0.65, 1.25));
      } else if (e.buttons === 0) {
        setPressureScale(1);
      }
    };

    const handlePointerUpOrCancel = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      setPressureScale(1);
      if (e.pointerType === 'touch' && activePointersRef.current.size === 0) {
        setPointerVisible(false);
      }
    };

    const handlePointerLeave = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      setPressureScale(1);
      setPointerVisible(false);
    };

    viewport.addEventListener('pointerenter', handlePointerEnter);
    viewport.addEventListener('pointerdown', handlePointerDown);
    viewport.addEventListener('pointermove', handlePointerMove);
    viewport.addEventListener('pointerup', handlePointerUpOrCancel);
    viewport.addEventListener('pointercancel', handlePointerUpOrCancel);
    viewport.addEventListener('pointerleave', handlePointerLeave);

    return () => {
      viewport.removeEventListener('pointerenter', handlePointerEnter);
      viewport.removeEventListener('pointerdown', handlePointerDown);
      viewport.removeEventListener('pointermove', handlePointerMove);
      viewport.removeEventListener('pointerup', handlePointerUpOrCancel);
      viewport.removeEventListener('pointercancel', handlePointerUpOrCancel);
      viewport.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [snapshot.pressureEnabled, viewportRef]);

  // Apply last known position or viewport center when mounting/switching into preview mode
  useEffect(() => {
    const el = overlayRef.current;
    const viewport = viewportRef.current;
    if (!el) return;
    if (sizePreviewVisible && !pointerVisible && viewport) {
      const rect = viewport.getBoundingClientRect();
      el.style.transform = `translate3d(${(rect.width * 0.5).toFixed(1)}px, ${(rect.height * 0.5).toFixed(1)}px, 0)`;
    } else if (lastCoordsRef.current) {
      el.style.transform = `translate3d(${lastCoordsRef.current.x.toFixed(1)}px, ${lastCoordsRef.current.y.toFixed(1)}px, 0)`;
    }
  }, [pointerVisible, sizePreviewVisible, viewportRef]);

  const showOverlay =
    spec.visibleForTool &&
    ((pointerVisible && !uiOverlayBlocking) || sizePreviewVisible);

  const primaryStroke = theme === 'dark' ? '#f4f5f7' : '#111318';
  const haloStroke = theme === 'dark' ? '#111318' : '#ffffff';
  const activeShaderFx = activePreset.shaderFx ?? 'none';
  const hasAnimatedShader = activeShaderFx !== 'none' && snapshot.activeTool === 'draw';
  const boxSize = Math.round(spec.sizePx);
  const half = boxSize / 2;

  return (
    <div
      ref={overlayRef}
      data-testid="brush-cursor-overlay"
      data-cursor-shape={spec.shape}
      data-cursor-size={boxSize}
      data-pointer-type={pointerType}
      data-shader-fx={activeShaderFx}
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 z-10 will-change-transform"
      style={{
        opacity: showOverlay ? 1 : 0,
        transition: 'opacity 110ms ease',
      }}
    >
      <svg
        width={boxSize}
        height={boxSize}
        viewBox="0 0 100 100"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          marginLeft: -half,
          marginTop: -half,
          display: 'block',
          overflow: 'visible',
        }}
      >
        {hasAnimatedShader ? (
          <g data-testid="brush-cursor-shader-ring" className="animate-pulse">
            <circle
              cx="50"
              cy="50"
              r="52"
              stroke={haloStroke}
              strokeWidth={3.4}
              strokeDasharray="10 6"
              strokeOpacity={0.75}
            />
            <circle
              cx="50"
              cy="50"
              r="52"
              stroke="var(--studio-accent)"
              strokeWidth={1.75}
              strokeDasharray="10 6"
              strokeOpacity={0.95}
            />
          </g>
        ) : null}
        {/* Outer contrasting halo so cursor stays visible on both light & dark strokes */}
        <g stroke={haloStroke}>
          {renderCursorShapePaths(spec.shape, spec.angleDeg, spec.bristleCount, true)}
        </g>
        {/* Crisp monochrome foreground nib outline */}
        <g stroke={primaryStroke}>
          {renderCursorShapePaths(spec.shape, spec.angleDeg, spec.bristleCount, false)}
        </g>
        {/* Center precision pinpoint dot */}
        <circle cx="50" cy="50" r="3.4" fill={haloStroke} />
        <circle cx="50" cy="50" r="1.9" fill={primaryStroke} />
      </svg>
    </div>
  );
}
