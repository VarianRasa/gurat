import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  Download,
  Eraser,
  ImagePlus,
  Save,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import {
  GRAIN_TEXTURE_IDS,
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  type BrushGeometryKind,
  type BrushPreset,
  type CustomBrushDefinition,
  type GrainTextureId,
  type MaterialMode,
  type TubeProfile,
} from '../../engine/core/types';
import {
  deserializeBrushFile,
  isValidCustomTipDataUrl,
  parseCustomBrushDefinition,
  serializeBrushFile,
} from '../../storage/BrushSerializer';
import { useGuratStore } from '../store/useGuratStore';

export interface CustomBrushModalProps {
  onSaveBrush: (brush: CustomBrushDefinition) => Promise<void> | void;
  onDeleteBrush?: (id: string) => Promise<void> | void;
  onPublishBrush?: (brush: CustomBrushDefinition) => void;
}

type GeometryProfileId =
  | 'flat-ribbon'
  | 'textured-ribbon'
  | 'tube-round'
  | 'tube-oval'
  | 'tube-square-bevel'
  | 'scatter';

interface GeometryProfileOption {
  id: GeometryProfileId;
  label: string;
  builder: BrushGeometryKind;
  tubeProfile?: TubeProfile;
  tubeSides?: number;
}

const GEOMETRY_PROFILES: readonly GeometryProfileOption[] = [
  { id: 'flat-ribbon', label: 'Flat Ribbon', builder: 'ribbon' },
  { id: 'textured-ribbon', label: 'Textured Ribbon', builder: 'textured-ribbon' },
  {
    id: 'tube-round',
    label: '3D Round Tube',
    builder: 'tube',
    tubeProfile: 'round',
    tubeSides: 10,
  },
  {
    id: 'tube-oval',
    label: '3D Oval Tube',
    builder: 'tube',
    tubeProfile: 'oval',
    tubeSides: 12,
  },
  {
    id: 'tube-square-bevel',
    label: '3D Square Bevel',
    builder: 'tube',
    tubeProfile: 'square-bevel',
    tubeSides: 8,
  },
  { id: 'scatter', label: 'Scatter', builder: 'scatter' },
];

const MATERIAL_MODES: ReadonlyArray<{ id: MaterialMode; label: string }> = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'shadeless', label: 'Shadeless' },
  { id: 'glow', label: 'Glow' },
  { id: 'cutout', label: 'Cutout' },
];

const GRAIN_LABELS: Readonly<Record<GrainTextureId, string>> = {
  solid: 'Solid',
  pencil: 'Pencil',
  charcoal: 'Charcoal',
  gouache: 'Gouache',
  watercolor: 'Watercolor',
  bristle: 'Bristle',
  leaf: 'Leaf',
  spray: 'Spray',
  dot: 'Dot',
  pastel: 'Pastel',
  chalk: 'Chalk',
  'ink-wash': 'Ink Wash',
  sponge: 'Sponge',
  hatch: 'Hatch',
  fur: 'Fur',
  cloud: 'Cloud',
  crosshatch: 'Crosshatch',
  sumi: 'Sumi',
  'oil-bristle': 'Oil Bristle',
  'palette-knife': 'Palette Knife',
  'felt-tip': 'Felt Tip',
  airbrush: 'Airbrush',
  conte: 'Conte',
  crayon: 'Crayon',
  woodcut: 'Woodcut',
  halftone: 'Halftone',
  linen: 'Linen',
  bark: 'Bark',
  grass: 'Grass',
  petal: 'Petal',
  bubble: 'Bubble',
  sparkle: 'Sparkle',
  chain: 'Chain',
  stitch: 'Stitch',
  scale: 'Scale',
  lace: 'Lace',
  brick: 'Brick',
  foam: 'Foam',
  smoke: 'Smoke',
  glitch: 'Glitch',
};

const MAX_TIP_DIMENSION = 256;
const MAX_TIP_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TIP_MIME = new Set(['image/png', 'image/webp']);
const ALLOWED_TIP_EXT = /\.(png|webp)$/i;

interface PadSample {
  x: number;
  y: number;
  pressure: number;
}

export function getBrushGeometryTag(preset: Pick<BrushPreset, 'builder'>): string {
  if (preset.builder === 'tube') return '3D Tube';
  if (preset.builder === 'scatter') return 'Scatter';
  return 'Flat';
}

export function sanitizeBrushSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'custom-brush';
}

export function createCustomBrushId(name: string): string {
  const slug = sanitizeBrushSlug(name);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `custom-${slug}-${rand}`;
}

export function downloadBrushFile(brush: CustomBrushDefinition): void {
  const json = serializeBrushFile(brush);
  const filename = `${sanitizeBrushSlug(brush.name)}.guratbrush`;
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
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

function resolveProfileId(brush: Pick<BrushPreset, 'builder' | 'tubeProfile'>): GeometryProfileId {
  if (brush.builder === 'scatter') return 'scatter';
  if (brush.builder === 'ribbon') return 'flat-ribbon';
  if (brush.builder === 'textured-ribbon') return 'textured-ribbon';
  if (brush.tubeProfile === 'oval') return 'tube-oval';
  if (brush.tubeProfile === 'square-bevel') return 'tube-square-bevel';
  return 'tube-round';
}

function createInitialDraft(sourceBrushId: string | null): {
  draft: CustomBrushDefinition;
  isEditingExisting: boolean;
} {
  if (sourceBrushId) {
    const isBuiltIn = brushRegistry.hasBuiltIn(sourceBrushId);
    const existingUser = !isBuiltIn
      ? brushRegistry.getUserBrushes().find((item) => item.id === sourceBrushId)
      : undefined;

    if (existingUser) {
      return {
        isEditingExisting: true,
        draft: {
          ...existingUser,
          isBuiltIn: false,
          pressureSizeInfluence: existingUser.pressureSizeInfluence ?? 0.65,
          pressureOpacityInfluence: existingUser.pressureOpacityInfluence ?? 0,
        },
      };
    }

    const source = brushRegistry.getBrush(sourceBrushId);
    const copyName = `${source.name} Copy`.slice(0, 80);
    return {
      isEditingExisting: false,
      draft: {
        ...source,
        id: createCustomBrushId(copyName),
        name: copyName,
        category: 'custom',
        isBuiltIn: false,
        pressureSizeInfluence: source.pressureSizeInfluence ?? 0.65,
        pressureOpacityInfluence: source.pressureOpacityInfluence ?? 0.2,
        createdAt: Date.now(),
      },
    };
  }

  return {
    isEditingExisting: false,
    draft: {
      id: createCustomBrushId('Studio Brush'),
      name: 'My Custom Brush',
      category: 'custom',
      description: '',
      builder: 'textured-ribbon',
      grainTextureId: 'charcoal',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.08,
      defaultOpacity: 0.9,
      taperStart: 0.14,
      taperEnd: 0.18,
      nibAngle: Math.PI / 6,
      pressureSizeInfluence: 0.7,
      pressureOpacityInfluence: 0.35,
      spacing: 0.65,
      jitterScale: 0.28,
      jitterRotation: Math.PI / 2,
      jitterOffset: 0.35,
      isBuiltIn: false,
      createdAt: Date.now(),
    },
  };
}

function hashSeed(index: number, salt: number): number {
  let x = (index * 374761393 + salt * 668265263) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function buildDemoStroke(width: number, height: number): PadSample[] {
  const samples: PadSample[] = [];
  const count = 42;
  const padX = Math.max(28, width * 0.1);
  const spanX = Math.max(120, width - padX * 2);
  const midY = height * 0.52;
  const ampY = Math.max(28, height * 0.27);
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const x = padX + spanX * t;
    const y = midY - Math.sin(t * Math.PI * 2) * ampY;
    const pressure = 0.28 + 0.72 * Math.sin(t * Math.PI);
    samples.push({ x, y, pressure });
  }
  return samples;
}

function computeTaper(t: number, taperStart: number, taperEnd: number): number {
  let factor = 1;
  if (taperStart > 0.001 && t < taperStart) {
    factor = Math.min(factor, Math.sin((t / taperStart) * (Math.PI / 2)));
  }
  if (taperEnd > 0.001 && t > 1 - taperEnd) {
    factor = Math.min(factor, Math.sin(((1 - t) / taperEnd) * (Math.PI / 2)));
  }
  return Math.max(0.08, factor);
}

function drawStampShape(
  ctx: CanvasRenderingContext2D,
  grain: GrainTextureId,
  radius: number,
  seed: number,
): void {
  switch (grain) {
    case 'leaf': {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.45, radius * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'spray': {
      const count = 6;
      for (let i = 0; i < count; i++) {
        const angle = hashSeed(seed, i * 3 + 1) * Math.PI * 2;
        const dist = hashSeed(seed, i * 3 + 2) * radius * 1.3;
        const dotR = Math.max(1, radius * (0.16 + hashSeed(seed, i * 3 + 3) * 0.24));
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * dist, Math.sin(angle) * dist, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'hatch': {
      ctx.lineWidth = Math.max(1, radius * 0.2);
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) {
        const offset = k * radius * 0.42;
        ctx.moveTo(offset - radius * 0.5, -radius * 0.7);
        ctx.lineTo(offset + radius * 0.5, radius * 0.7);
      }
      ctx.stroke();
      break;
    }
    case 'fur': {
      ctx.lineWidth = Math.max(1, radius * 0.16);
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const oy = (i - 2) * radius * 0.34;
        ctx.moveTo(-radius, oy);
        ctx.lineTo(radius, oy + (hashSeed(seed, i) - 0.5) * radius * 0.4);
      }
      ctx.stroke();
      break;
    }
    case 'cloud':
    case 'watercolor':
    case 'ink-wash': {
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.9, 0, Math.PI * 2);
      ctx.arc(-radius * 0.45, radius * 0.18, radius * 0.62, 0, Math.PI * 2);
      ctx.arc(radius * 0.42, -radius * 0.14, radius * 0.68, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'sponge':
    case 'charcoal':
    case 'chalk':
    case 'pastel': {
      const specks = grain === 'sponge' ? 5 : 4;
      for (let i = 0; i < specks; i++) {
        const ox = (hashSeed(seed, i * 5 + 1) - 0.5) * radius * 1.1;
        const oy = (hashSeed(seed, i * 5 + 2) - 0.5) * radius * 1.1;
        const r = radius * (0.28 + hashSeed(seed, i * 5 + 3) * 0.35);
        ctx.beginPath();
        ctx.arc(ox, oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    default: {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function getGrainPatternDash(grain: GrainTextureId): number[] | undefined {
  switch (grain) {
    case 'charcoal':
    case 'chalk':
      return [2, 2.2];
    case 'pastel':
    case 'sponge':
      return [5, 2.5];
    case 'pencil':
      return [1.5, 1.1];
    case 'hatch':
      return [3, 2.5];
    case 'bristle':
    case 'fur':
      return [10, 2.8];
    default:
      return undefined;
  }
}

function renderScratchPad(
  canvas: HTMLCanvasElement,
  strokes: PadSample[][],
  brush: CustomBrushDefinition,
  isDarkTheme: boolean,
  tipImage: HTMLImageElement | null,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const rect = canvas.getBoundingClientRect();
  const width = Math.max(260, Math.round(rect.width || canvas.width || 420));
  const height = Math.max(160, Math.round(rect.height || canvas.height || 220));
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const isGlow = brush.defaultMaterialMode === 'glow';
  const useDarkSurface = isDarkTheme || isGlow;
  ctx.fillStyle = useDarkSurface ? '#13161d' : '#f8f9fb';
  ctx.fillRect(0, 0, width, height);

  // Subtle baseline guide dot rule
  ctx.fillStyle = useDarkSurface ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  for (let gx = 24; gx < width; gx += 24) {
    for (let gy = 24; gy < height; gy += 24) {
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  if (strokes.length === 0) return;

  const inkColor = isGlow ? '#60a5fa' : useDarkSurface ? '#f4f5f7' : '#181a20';
  const highlightColor = useDarkSurface ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.5)';
  const shadowColor = useDarkSurface ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.22)';
  const pSize = brush.pressureSizeInfluence ?? 0.65;
  const pOpacity = brush.pressureOpacityInfluence ?? 0;
  const basePx = Math.max(3, Math.min(68, brush.defaultSize * 210));
  const useTip = Boolean(tipImage && tipImage.complete && tipImage.naturalWidth > 0);

  strokes.forEach((points, strokeIndex) => {
    if (points.length < 2) return;

    ctx.save();
    if (isGlow) {
      ctx.shadowColor = '#60a5fa';
      ctx.shadowBlur = Math.max(10, basePx * 0.9);
    }

    if (brush.builder === 'scatter') {
      const spacingPx = Math.max(4, basePx * (brush.spacing ?? 0.65));
      const jScale = brush.jitterScale ?? 0.25;
      const jRot = brush.jitterRotation ?? 0;
      const jOffset = brush.jitterOffset ?? 0;
      let accDist = spacingPx;
      let dabIdx = 0;

      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 0.01) continue;
        accDist += segLen;
        while (accDist >= spacingPx) {
          const overshoot = accDist - spacingPx;
          const frac = Math.max(0, Math.min(1, 1 - overshoot / segLen));
          const x = a.x + (b.x - a.x) * frac;
          const y = a.y + (b.y - a.y) * frac;
          const t = (i - 1 + frac) / Math.max(1, points.length - 1);
          const pressure = a.pressure + (b.pressure - a.pressure) * frac;
          const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
          const sizeFactor = (1 - pSize + pSize * pressure) * taper;
          const scaleRand = 1 + (hashSeed(dabIdx + strokeIndex * 997, 1) - 0.5) * 2 * jScale;
          const radius = Math.max(1.8, (basePx * 0.45) * sizeFactor * Math.max(0.25, scaleRand));
          const rot = (hashSeed(dabIdx + strokeIndex * 997, 2) - 0.5) * 2 * jRot;
          const ox = (hashSeed(dabIdx + strokeIndex * 997, 3) - 0.5) * 2 * jOffset * basePx * 0.55;
          const oy = (hashSeed(dabIdx + strokeIndex * 997, 4) - 0.5) * 2 * jOffset * basePx * 0.55;
          const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
          const alpha =
            brush.defaultMaterialMode === 'cutout'
              ? rawAlpha > 0.3 ? 1 : 0
              : Math.max(0.06, Math.min(1, rawAlpha));

          ctx.save();
          ctx.translate(x + ox, y + oy);
          ctx.rotate(rot);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = inkColor;
          ctx.strokeStyle = inkColor;
          if (useTip && tipImage) {
            ctx.drawImage(tipImage, -radius, -radius, radius * 2, radius * 2);
          } else {
            drawStampShape(ctx, brush.grainTextureId, radius, dabIdx + strokeIndex * 313);
          }
          ctx.restore();

          accDist -= spacingPx;
          dabIdx += 1;
        }
      }
      ctx.restore();
      return;
    }

    const isTube = brush.builder === 'tube';
    const isTextured = brush.builder === 'textured-ribbon';
    const nibAngle = !isTube ? brush.nibAngle : undefined;
    const dash = isTextured ? getGrainPatternDash(brush.grainTextureId) : undefined;
    const tubeAspect = brush.tubeProfile === 'oval' ? 0.62 : 1;
    const isSquareBevel = isTube && brush.tubeProfile === 'square-bevel';

    ctx.lineCap = isSquareBevel ? 'butt' : 'round';
    ctx.lineJoin = isSquareBevel ? 'miter' : 'round';

    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;

      const t = i / Math.max(1, points.length - 1);
      const pressure = (a.pressure + b.pressure) * 0.5;
      const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
      const sizeFactor = (1 - pSize + pSize * pressure) * taper;

      let nibFactor = 1;
      if (nibAngle !== undefined) {
        const strokeAngle = Math.atan2(dy, dx);
        nibFactor = 0.2 + 0.8 * Math.abs(Math.sin(strokeAngle - nibAngle));
      }

      const w = Math.max(1.5, basePx * sizeFactor * nibFactor * tubeAspect);
      const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
      const alpha =
        brush.defaultMaterialMode === 'cutout'
          ? rawAlpha > 0.25 ? 1 : 0.05
          : Math.max(0.06, Math.min(1, rawAlpha));

      ctx.strokeStyle = inkColor;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = w;
      ctx.setLineDash(dash ?? []);

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      if (useTip && tipImage && isTextured) {
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.globalAlpha = alpha * 0.72;
        ctx.drawImage(tipImage, -w * 0.55, -w * 0.55, w * 1.1, w * 1.1);
        ctx.restore();
      }

      if (isTextured && (brush.grainTextureId === 'bristle' || brush.grainTextureId === 'fur')) {
        const nx = -dy / len;
        const ny = dx / len;
        ctx.setLineDash([8, 3]);
        ctx.lineWidth = Math.max(1, w * 0.22);
        ctx.globalAlpha = alpha * 0.45;
        for (const side of [-0.34, 0.34]) {
          ctx.beginPath();
          ctx.moveTo(a.x + nx * w * side, a.y + ny * w * side);
          ctx.lineTo(b.x + nx * w * side, b.y + ny * w * side);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      if (isTube && brush.defaultMaterialMode === 'shaded' && w >= 4) {
        const nx = -dy / len;
        const ny = dx / len;
        ctx.setLineDash([]);
        ctx.lineWidth = Math.max(1, w * (isSquareBevel ? 0.34 : 0.26));
        ctx.strokeStyle = highlightColor;
        ctx.globalAlpha = alpha * 0.65;
        ctx.beginPath();
        ctx.moveTo(a.x + nx * w * 0.2, a.y + ny * w * 0.2);
        ctx.lineTo(b.x + nx * w * 0.2, b.y + ny * w * 0.2);
        ctx.stroke();

        ctx.strokeStyle = shadowColor;
        ctx.globalAlpha = alpha * 0.45;
        ctx.beginPath();
        ctx.moveTo(a.x - nx * w * 0.24, a.y - ny * w * 0.24);
        ctx.lineTo(b.x - nx * w * 0.24, b.y - ny * w * 0.24);
        ctx.stroke();
      }
    }

    ctx.restore();
  });
}

async function downscaleCustomTipFile(file: File): Promise<string> {
  const isAllowedMime = ALLOWED_TIP_MIME.has(file.type.toLowerCase());
  const isAllowedExt = ALLOWED_TIP_EXT.test(file.name);
  if (!isAllowedMime && !isAllowedExt) {
    throw new Error('Please upload a PNG or WebP image for the brush tip.');
  }
  if (file.size > MAX_TIP_FILE_BYTES) {
    throw new Error('Brush tip image is too large. Choose a PNG or WebP under 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the uploaded tip image.'));
      el.src = objectUrl;
    });

    const natW = Math.max(1, img.naturalWidth || img.width || MAX_TIP_DIMENSION);
    const natH = Math.max(1, img.naturalHeight || img.height || MAX_TIP_DIMENSION);
    const attempts: Array<{ maxDim: number; mime: 'image/png' | 'image/webp'; quality?: number }> = [
      { maxDim: MAX_TIP_DIMENSION, mime: 'image/png' },
      { maxDim: MAX_TIP_DIMENSION, mime: 'image/webp', quality: 0.86 },
      { maxDim: MAX_TIP_DIMENSION, mime: 'image/webp', quality: 0.65 },
      { maxDim: 128, mime: 'image/webp', quality: 0.7 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxDim / Math.max(natW, natH));
      const targetW = Math.max(1, Math.round(natW * scale));
      const targetH = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas is unavailable to process the brush tip image.');
      }
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const dataUrl =
        attempt.mime === 'image/png'
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/webp', attempt.quality);
      if (isValidCustomTipDataUrl(dataUrl) && dataUrl.length <= MAX_CUSTOM_TIP_DATA_URL_LENGTH) {
        return dataUrl;
      }
    }
    throw new Error('Compressed brush tip exceeds the 360 KB limit. Try a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function GrainSwatch({ grain }: { grain: GrainTextureId }) {
  switch (grain) {
    case 'solid':
      return <span className="h-3.5 w-3.5 rounded-full bg-current" aria-hidden="true" />;
    case 'pencil':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full border border-current opacity-80"
          style={{ backgroundImage: 'radial-gradient(currentColor 0.8px, transparent 0.9px)', backgroundSize: '3px 3px' }}
        />
      );
    case 'charcoal':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full bg-current opacity-70"
          style={{ filter: 'contrast(1.3)', border: '1px dashed currentColor' }}
        />
      );
    case 'hatch':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-sm border border-current/40"
          style={{ backgroundImage: 'repeating-linear-gradient(-45deg, currentColor 0 1px, transparent 1px 4px)' }}
        />
      );
    case 'leaf':
      return (
        <span
          aria-hidden="true"
          className="h-2.5 w-4 -rotate-12 rounded-full bg-current opacity-90"
        />
      );
    case 'dot':
      return (
        <span className="flex items-center gap-0.5" aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" />
        </span>
      );
    case 'spray':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full"
          style={{
            backgroundImage:
              'radial-gradient(circle at 25% 30%, currentColor 1px, transparent 1.5px), radial-gradient(circle at 70% 65%, currentColor 1.2px, transparent 1.6px), radial-gradient(circle at 50% 20%, currentColor 0.8px, transparent 1.4px)',
          }}
        />
      );
    default:
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full border border-current/35 bg-current/45"
        />
      );
  }
}

export function CustomBrushModal({
  onSaveBrush,
  onDeleteBrush,
  onPublishBrush,
}: CustomBrushModalProps) {
  const open = useGuratStore((s) => s.customBrushModalOpen);
  const editingBrushId = useGuratStore((s) => s.editingBrushId);
  const theme = useGuratStore((s) => s.theme);
  const closeCustomBrushStudio = useGuratStore((s) => s.closeCustomBrushStudio);
  const showToast = useGuratStore((s) => s.showToast);

  const idPrefix = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tipInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const drawingRef = useRef(false);
  const tipImageRef = useRef<HTMLImageElement | null>(null);

  const [draft, setDraft] = useState<CustomBrushDefinition>(() => createInitialDraft(null).draft);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [userStrokes, setUserStrokes] = useState<PadSample[][]>([]);
  const [hasDemoStroke, setHasDemoStroke] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [tipError, setTipError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const profileId = useMemo(() => resolveProfileId(draft), [draft]);
  const isScatter = draft.builder === 'scatter';
  const showNibAngle = draft.builder === 'ribbon' || draft.builder === 'textured-ribbon';

  // Reset editor whenever opened or target brush changes
  useEffect(() => {
    if (!open) return;
    const next = createInitialDraft(editingBrushId);
    setDraft(next.draft);
    setIsEditingExisting(next.isEditingExisting);
    setUserStrokes([]);
    setHasDemoStroke(true);
    setFormError(null);
    setTipError(null);
    setIsSaving(false);
  }, [open, editingBrushId]);

  // Escape handler so modal works standalone as well as inside App
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeCustomBrushStudio();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeCustomBrushStudio]);

  const redrawPad = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(260, Math.round(rect.width || canvas.width || 420));
    const height = Math.max(160, Math.round(rect.height || canvas.height || 220));
    const strokesToDraw =
      userStrokes.length > 0 ? userStrokes : hasDemoStroke ? [buildDemoStroke(width, height)] : [];
    renderScratchPad(canvas, strokesToDraw, draft, theme === 'dark', tipImageRef.current);
  }, [draft, hasDemoStroke, theme, userStrokes]);

  // Preload custom tip image for the scratch pad preview
  useEffect(() => {
    if (!open || !draft.customTipDataUrl || !isValidCustomTipDataUrl(draft.customTipDataUrl)) {
      tipImageRef.current = null;
      if (open) redrawPad();
      return;
    }
    if (typeof Image === 'undefined') return;
    const img = new Image();
    img.onload = () => {
      tipImageRef.current = img;
      redrawPad();
    };
    img.onerror = () => {
      tipImageRef.current = null;
    };
    img.src = draft.customTipDataUrl;
  }, [open, draft.customTipDataUrl, redrawPad]);

  useEffect(() => {
    if (!open) return;
    redrawPad();
  }, [open, redrawPad]);

  if (!open) return null;

  const updateDraft = (patch: Partial<CustomBrushDefinition>) => {
    setFormError(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectProfile = (option: GeometryProfileOption) => {
    setFormError(null);
    setDraft((prev) => ({
      ...prev,
      builder: option.builder,
      tubeProfile: option.tubeProfile,
      tubeSides: option.tubeSides,
      ...(option.builder === 'scatter'
        ? {
            spacing: prev.spacing ?? 0.65,
            jitterScale: prev.jitterScale ?? 0.28,
            jitterRotation: prev.jitterRotation ?? Math.PI / 2,
            jitterOffset: prev.jitterOffset ?? 0.35,
          }
        : {}),
      ...(option.builder === 'ribbon' || option.builder === 'textured-ribbon'
        ? { nibAngle: prev.nibAngle ?? 0 }
        : {}),
    }));
  };

  const getPadPoint = (e: ReactPointerEvent<HTMLCanvasElement>): PadSample => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.78;
    return { x, y, pressure };
  };

  const handlePadPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without active pointer capture support
    }
    const sample = getPadPoint(e);
    setHasDemoStroke(false);
    setUserStrokes((prev) => [...prev, [sample]]);
  };

  const handlePadPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const sample = getPadPoint(e);
    setUserStrokes((prev) => {
      if (prev.length === 0) return [[sample]];
      const next = prev.slice();
      const lastStroke = next[next.length - 1];
      const prevSample = lastStroke[lastStroke.length - 1];
      if (prevSample && Math.hypot(sample.x - prevSample.x, sample.y - prevSample.y) < 1.5) {
        return prev;
      }
      next[next.length - 1] = [...lastStroke, sample];
      return next;
    });
  };

  const handlePadPointerEnd = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore synthetic events
    }
  };

  const handleClearPad = () => {
    setHasDemoStroke(false);
    setUserStrokes([]);
  };

  const handleTipFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setTipError(null);
    try {
      const dataUrl = await downscaleCustomTipFile(file);
      updateDraft({ customTipDataUrl: dataUrl });
    } catch (err) {
      setTipError(
        err instanceof Error ? err.message : 'Could not load the uploaded custom tip image.',
      );
    }
  };

  const buildValidatedBrush = (): CustomBrushDefinition | null => {
    const trimmedName = draft.name.trim();
    if (trimmedName.length === 0) {
      setFormError('Enter a brush name before saving.');
      return null;
    }
    const candidate: CustomBrushDefinition = {
      ...draft,
      name: trimmedName,
      category: 'custom',
      isBuiltIn: false,
      createdAt: draft.createdAt ?? Date.now(),
    };
    const parsed = parseCustomBrushDefinition(candidate);
    if (!parsed.ok) {
      setFormError(parsed.error);
      return null;
    }
    return parsed.brush;
  };

  const handleSave = async () => {
    const validated = buildValidatedBrush();
    if (!validated) return;
    setFormError(null);
    setIsSaving(true);
    try {
      await onSaveBrush(validated);
      closeCustomBrushStudio();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save custom brush.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = () => {
    const validated = buildValidatedBrush();
    if (!validated) return;
    try {
      downloadBrushFile(validated);
      showToast(`Exported ${sanitizeBrushSlug(validated.name)}.guratbrush`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to export brush file.');
    }
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    setTipError(null);
    try {
      const text = await file.text();
      const parsed = deserializeBrushFile(text);
      if (!parsed.ok) {
        setFormError(parsed.error);
        return;
      }
      const nextId = brushRegistry.hasBuiltIn(parsed.brush.id)
        ? createCustomBrushId(parsed.brush.name)
        : parsed.brush.id;
      setDraft({
        ...parsed.brush,
        id: nextId,
        category: 'custom',
        isBuiltIn: false,
        pressureSizeInfluence: parsed.brush.pressureSizeInfluence ?? 0.65,
        pressureOpacityInfluence: parsed.brush.pressureOpacityInfluence ?? 0,
      });
      setIsEditingExisting(
        brushRegistry.getUserBrushes().some((item) => item.id === nextId),
      );
      setHasDemoStroke(true);
      setUserStrokes([]);
      showToast(`Loaded brush: ${parsed.brush.name}`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to read .guratbrush file.',
      );
    }
  };

  const handleDelete = async () => {
    if (!isEditingExisting || !onDeleteBrush) return;
    setFormError(null);
    try {
      await onDeleteBrush(draft.id);
      closeCustomBrushStudio();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete custom brush.');
    }
  };

  const handlePublish = () => {
    if (!onPublishBrush) return;
    const validated = buildValidatedBrush();
    if (!validated) return;
    onPublishBrush(validated);
  };

  const nibAngleDeg = Math.round(((draft.nibAngle ?? 0) * 180) / Math.PI);
  const rotationJitterDeg = Math.round(((draft.jitterRotation ?? 0) * 180) / Math.PI);
  const hasPadContent = hasDemoStroke || userStrokes.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-sm sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeCustomBrushStudio();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Custom Brush Studio"
        className="studio-popover flex max-h-[min(92vh,820px)] w-[min(920px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight">Custom Brush Studio</h2>
            <p className="truncate text-[11.5px] text-[var(--studio-fg-muted)]">
              {isEditingExisting
                ? `Editing ${draft.name || 'custom brush'}`
                : 'Design, test, and save a parametric 3D brush'}
            </p>
          </div>
          <button
            type="button"
            onClick={closeCustomBrushStudio}
            aria-label="Close Custom Brush Studio"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scrollbar grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(300px,360px)_1fr] lg:p-5">
          {/* Left / Top Scratch Pad + Identity */}
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-tight">
                  Test Scratch Pad
                </span>
                <button
                  type="button"
                  onClick={handleClearPad}
                  className="studio-chip gap-1.5 px-2.5 text-[11.5px]"
                >
                  <Eraser className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Clear Pad</span>
                </button>
              </div>
              <div className="relative overflow-hidden rounded-2xl border border-[var(--studio-border)]">
                <canvas
                  ref={canvasRef}
                  width={420}
                  height={220}
                  aria-label="Brush preview scratch pad"
                  onPointerDown={handlePadPointerDown}
                  onPointerMove={handlePadPointerMove}
                  onPointerUp={handlePadPointerEnd}
                  onPointerCancel={handlePadPointerEnd}
                  className="block h-[200px] w-full touch-none cursor-crosshair sm:h-[220px]"
                />
                {!hasPadContent ? (
                  <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] font-medium text-[var(--studio-fg-muted)]">
                    Draw here to test your brush
                  </p>
                ) : null}
              </div>
              <p className="text-[11px] text-[var(--studio-fg-muted)]">
                Profile: <span className="font-medium text-[var(--studio-fg)]">{getBrushGeometryTag(draft)}</span>
                {' · '}
                Grain: <span className="font-medium text-[var(--studio-fg)]">{GRAIN_LABELS[draft.grainTextureId]}</span>
              </p>
            </div>

            {/* Name & Description */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${idPrefix}-name`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Name
                </label>
                <input
                  id={`${idPrefix}-name`}
                  type="text"
                  maxLength={80}
                  value={draft.name}
                  onChange={(e) => updateDraft({ name: e.target.value })}
                  placeholder="e.g. Dry Ink Ribbon"
                  className="min-h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${idPrefix}-desc`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Description
                </label>
                <input
                  id={`${idPrefix}-desc`}
                  type="text"
                  maxLength={280}
                  value={draft.description ?? ''}
                  onChange={(e) => updateDraft({ description: e.target.value })}
                  placeholder="Optional note about stroke feel"
                  className="min-h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[12.5px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                />
              </div>
            </div>

            {formError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 break-words">{formError}</span>
              </div>
            ) : null}
          </div>

          {/* Right / Parametric Controls */}
          <div className="flex flex-col gap-4">
            {/* Geometry Profile */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold tracking-tight">Geometry Profile</span>
              <div
                role="group"
                aria-label="Geometry profile"
                className="grid grid-cols-2 gap-1.5 sm:grid-cols-3"
              >
                {GEOMETRY_PROFILES.map((option) => {
                  const active = profileId === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectProfile(option)}
                      className={`studio-chip justify-center px-2.5 text-[11.5px] ${
                        active ? 'studio-chip-active' : ''
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Material Mode */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold tracking-tight">Material Mode</span>
              <div
                role="group"
                aria-label="Material mode"
                className="grid grid-cols-4 gap-1.5"
              >
                {MATERIAL_MODES.map((mode) => {
                  const active = draft.defaultMaterialMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateDraft({ defaultMaterialMode: mode.id })}
                      className={`studio-chip px-2 text-[11.5px] ${
                        active ? 'studio-chip-active' : ''
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Grain / Tip Texture + Custom Tip Upload */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-tight">Grain / Tip Texture</span>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={tipInputRef}
                    type="file"
                    accept="image/png,image/webp"
                    aria-label="Upload Custom Tip"
                    onChange={(e) => {
                      void handleTipFileChange(e);
                    }}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => tipInputRef.current?.click()}
                    className="studio-chip gap-1.5 px-2.5 text-[11.5px]"
                  >
                    <ImagePlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Upload Tip</span>
                  </button>
                  {draft.customTipDataUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        setTipError(null);
                        updateDraft({ customTipDataUrl: undefined });
                      }}
                      className="studio-chip studio-btn-danger gap-1 px-2.5 text-[11.5px]"
                    >
                      Remove Tip
                    </button>
                  ) : null}
                </div>
              </div>

              {draft.customTipDataUrl ? (
                <div className="flex items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
                  <div className="studio-checkerboard h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[var(--studio-border)]">
                    <img
                      src={draft.customTipDataUrl}
                      alt="Custom brush tip preview"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium">Custom PNG/WebP tip active</p>
                    <p className="text-[11px] text-[var(--studio-fg-muted)]">
                      Downscaled to 256px max for fast 3D rendering
                    </p>
                  </div>
                </div>
              ) : null}

              {tipError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[11.5px] text-[var(--studio-danger)]"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                  <span>{tipError}</span>
                </div>
              ) : null}

              <div
                role="group"
                aria-label="Grain texture"
                className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
              >
                {GRAIN_TEXTURE_IDS.map((grain) => {
                  const active = draft.grainTextureId === grain;
                  return (
                    <button
                      key={grain}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateDraft({ grainTextureId: grain })}
                      className={`studio-chip justify-start gap-2 px-2.5 text-[11.5px] ${
                        active ? 'studio-chip-active' : ''
                      }`}
                    >
                      <GrainSwatch grain={grain} />
                      <span className="truncate">{GRAIN_LABELS[grain]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sliders */}
            <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-size`} className="font-medium">
                    Size
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {draft.defaultSize.toFixed(3)}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-size`}
                  type="range"
                  min={0.01}
                  max={0.4}
                  step={0.005}
                  value={draft.defaultSize}
                  onChange={(e) => updateDraft({ defaultSize: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-opacity`} className="font-medium">
                    Opacity
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round(draft.defaultOpacity * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-opacity`}
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.01}
                  value={draft.defaultOpacity}
                  onChange={(e) => updateDraft({ defaultOpacity: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-taper-start`} className="font-medium">
                    Taper Start
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round(draft.taperStart * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-taper-start`}
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={draft.taperStart}
                  onChange={(e) => updateDraft({ taperStart: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-taper-end`} className="font-medium">
                    Taper End
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round(draft.taperEnd * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-taper-end`}
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={draft.taperEnd}
                  onChange={(e) => updateDraft({ taperEnd: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-p-size`} className="font-medium">
                    Pressure Size
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round((draft.pressureSizeInfluence ?? 0.65) * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-p-size`}
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.pressureSizeInfluence ?? 0.65}
                  onChange={(e) =>
                    updateDraft({ pressureSizeInfluence: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-p-opacity`} className="font-medium">
                    Pressure Opacity
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round((draft.pressureOpacityInfluence ?? 0) * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-p-opacity`}
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.pressureOpacityInfluence ?? 0}
                  onChange={(e) =>
                    updateDraft({ pressureOpacityInfluence: Number(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>

              {showNibAngle ? (
                <div className="flex flex-col sm:col-span-2">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-nib`} className="font-medium">
                      Nib Angle
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {nibAngleDeg} deg
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-nib`}
                    type="range"
                    min={-90}
                    max={90}
                    step={1}
                    value={nibAngleDeg}
                    onChange={(e) =>
                      updateDraft({
                        nibAngle: (Number(e.target.value) * Math.PI) / 180,
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ) : null}

              {isScatter ? (
                <>
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-spacing`} className="font-medium">
                        Spacing
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {(draft.spacing ?? 0.65).toFixed(2)}x
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-spacing`}
                      type="range"
                      min={0.15}
                      max={2.5}
                      step={0.05}
                      value={draft.spacing ?? 0.65}
                      onChange={(e) => updateDraft({ spacing: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-jitter-offset`} className="font-medium">
                        Scatter Jitter
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round((draft.jitterOffset ?? 0.35) * 100)}%
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-jitter-offset`}
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={draft.jitterOffset ?? 0.35}
                      onChange={(e) => updateDraft({ jitterOffset: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-jitter-scale`} className="font-medium">
                        Size Jitter
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round((draft.jitterScale ?? 0.28) * 100)}%
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-jitter-scale`}
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={draft.jitterScale ?? 0.28}
                      onChange={(e) => updateDraft({ jitterScale: Number(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-jitter-rot`} className="font-medium">
                        Rotation Jitter
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {rotationJitterDeg} deg
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-jitter-rot`}
                      type="range"
                      min={0}
                      max={180}
                      step={5}
                      value={rotationJitterDeg}
                      onChange={(e) =>
                        updateDraft({
                          jitterRotation: (Number(e.target.value) * Math.PI) / 180,
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-divider)] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".guratbrush,.json"
              aria-label="Import .guratbrush file"
              onChange={(e) => {
                void handleImportFileChange(e);
              }}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="studio-chip gap-1.5 px-3"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Import .guratbrush</span>
            </button>

            <button
              type="button"
              onClick={handleExport}
              className="studio-chip gap-1.5 px-3"
            >
              <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Export .guratbrush</span>
            </button>

            {isEditingExisting && onDeleteBrush ? (
              <button
                type="button"
                onClick={() => {
                  void handleDelete();
                }}
                className="studio-chip studio-btn-danger gap-1.5 px-3 text-[var(--studio-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Delete Brush</span>
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onPublishBrush ? (
              <button
                type="button"
                onClick={handlePublish}
                className="studio-chip gap-1.5 px-3"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Publish to Community</span>
              </button>
            ) : null}

            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                void handleSave();
              }}
              className="studio-chip studio-chip-active gap-1.5 px-4 font-semibold"
            >
              <Save className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
              <span>{isSaving ? 'Saving...' : 'Save Brush'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
