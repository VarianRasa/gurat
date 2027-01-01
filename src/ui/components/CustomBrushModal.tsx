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
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import {
  BRUSH_SHADER_FX_IDS,
  GRAIN_TEXTURE_IDS,
  HULL_STYLES,
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  MOLDING_PROFILES,
  type BrushGeometryKind,
  type BrushPreset,
  type BrushShaderFx,
  type CustomBrushDefinition,
  type GrainTextureId,
  type HullStyle,
  type MaterialMode,
  type MoldingProfile,
  type TubeProfile,
} from '../../engine/core/types';
import {
  downloadExternalBrushFile,
  getExternalBrushExportWarnings,
  type ExternalBrushExportFormat,
} from '../../engine/brushes/ExternalBrushExporter';
import { exportBrushToFormat } from '../../storage/BrushExporter';
import {
  deserializeBrushFile,
  isValidCustomTipDataUrl,
  parseCustomBrushDefinition,
  serializeBrushFile,
} from '../../storage/BrushSerializer';
import { importExternalBrushFile } from '../../storage/ExternalBrushImporter';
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
  | 'tube-triangle'
  | 'tube-star'
  | 'tube-flat-extrude'
  | 'multi-bristle'
  | 'bevel-ribbon'
  | 'chain-stamp'
  | 'volumetric-cluster'
  | 'scatter'
  | 'hull-sculpt'
  | 'twisted-braid'
  | 'harmony-web'
  | 'architectural-extrude';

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
  {
    id: 'tube-triangle',
    label: '3D Triangle Prism',
    builder: 'tube',
    tubeProfile: 'triangle',
    tubeSides: 6,
  },
  {
    id: 'tube-star',
    label: '3D Star Fluted',
    builder: 'tube',
    tubeProfile: 'star',
    tubeSides: 10,
  },
  {
    id: 'tube-flat-extrude',
    label: '3D Flat Extrude',
    builder: 'tube',
    tubeProfile: 'flat-extrude',
    tubeSides: 8,
  },
  { id: 'multi-bristle', label: 'Multi-Bristle', builder: 'multi-bristle' },
  { id: 'bevel-ribbon', label: 'Bevel Ribbon', builder: 'bevel-ribbon' },
  { id: 'chain-stamp', label: 'Chain Stamp', builder: 'chain-stamp' },
  { id: 'volumetric-cluster', label: 'Volumetric Cluster', builder: 'volumetric-cluster' },
  { id: 'scatter', label: 'Scatter', builder: 'scatter' },
  { id: 'hull-sculpt', label: '3D Hull Sculpt', builder: 'hull-sculpt' },
  { id: 'twisted-braid', label: 'Twisted Braid', builder: 'twisted-braid' },
  { id: 'harmony-web', label: 'Harmony Web', builder: 'harmony-web' },
  { id: 'architectural-extrude', label: 'Arch Molding', builder: 'architectural-extrude' },
];

const HULL_STYLE_LABELS: Readonly<Record<HullStyle, string>> = {
  faceted: 'Faceted',
  diamond: 'Diamond',
  smooth: 'Smooth',
  'ribbon-hull': 'Ribbon Hull',
};

const MOLDING_PROFILE_LABELS: Readonly<Record<MoldingProfile, string>> = {
  cornice: 'Cornice',
  'i-beam': 'I-Beam',
  arch: 'Arch',
  'pipe-flange': 'Pipe Flange',
  'stair-step': 'Stair Step',
  chevron: 'Chevron',
};

const SHADER_FX_LABELS: Readonly<Record<BrushShaderFx, string>> = {
  none: 'None',
  fire: 'Fire',
  electricity: 'Electricity',
  plasma: 'Plasma',
  comet: 'Comet',
  'rainbow-wave': 'Rainbow Wave',
  shimmer: 'Shimmer',
  'pulse-glow': 'Pulse Glow',
  'water-flow': 'Water Flow',
  'glass-prism': 'Glass Prism',
  'light-rays': 'Light Rays',
};

const MATERIAL_MODES: ReadonlyArray<{ id: MaterialMode; label: string }> = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'shadeless', label: 'Shadeless' },
  { id: 'glow', label: 'Glow' },
  { id: 'glass', label: 'Glass' },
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
  'fire-wisps': 'Fire Wisps',
  'lightning-arc': 'Lightning Arc',
  'plasma-veil': 'Plasma Veil',
  caustics: 'Caustics',
  terrazzo: 'Terrazzo',
  herringbone: 'Herringbone',
  woodgrain: 'Woodgrain',
  'marble-vein': 'Marble Vein',
  concrete: 'Concrete',
  'metal-brush': 'Metal Brush',
  'knitted-wool': 'Knitted Wool',
  'denim-weave': 'Denim Weave',
  'carbon-fiber': 'Carbon Fiber',
  'mosaic-tile': 'Mosaic Tile',
  'circuit-trace': 'Circuit Trace',
  constellation: 'Constellation',
  snowflake: 'Snowflake',
  'feather-barb': 'Feather Barb',
  'sumi-dry': 'Sumi Dry',
  'mypaint-charcoal': 'MyPaint Charcoal',
};

const MAX_TIP_DIMENSION = 256;
const MAX_TIP_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TIP_MIME = new Set(['image/png', 'image/webp']);
const ALLOWED_TIP_EXT = /\.(png|webp)$/i;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DEFAULT_GRADIENT_END_COLOR = '#3b82f6';

type ModalBrushExportFormat =
  | ExternalBrushExportFormat
  | 'krita-kpp'
  | 'png-tip'
  | 'procreate-brush'
  | 'photoshop-abr';

interface PadSample {
  x: number;
  y: number;
  pressure: number;
}

interface HslColor {
  h: number;
  s: number;
  l: number;
}

export function getBrushGeometryTag(preset: Pick<BrushPreset, 'builder'>): string {
  switch (preset.builder) {
    case 'tube':
      return '3D Tube';
    case 'scatter':
      return 'Scatter';
    case 'multi-bristle':
      return 'Bristle';
    case 'bevel-ribbon':
      return 'Bevel';
    case 'chain-stamp':
      return 'Chain';
    case 'volumetric-cluster':
      return 'Cluster';
    case 'hull-sculpt':
      return 'Hull';
    case 'twisted-braid':
      return 'Braid';
    case 'harmony-web':
      return 'Web';
    case 'architectural-extrude':
      return 'Molding';
    case 'ribbon':
    case 'textured-ribbon':
    default:
      return 'Flat';
  }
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

function normalizeHex(hex: string): string {
  const clean = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    const r = clean[1];
    const g = clean[2];
    const b = clean[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return DEFAULT_GRADIENT_END_COLOR;
}

function hexToHsl(hex: string): HslColor {
  const full = normalizeHex(hex);
  const r = parseInt(full.slice(1, 3), 16) / 255;
  const g = parseInt(full.slice(3, 5), 16) / 255;
  const b = parseInt(full.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return { h, s, l };
}

function hue2rgb(p: number, q: number, tInput: number): number {
  let t = tInput;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToCss(h: number, s: number, l: number): string {
  const hh = ((h % 1) + 1) % 1;
  const ss = Math.max(0, Math.min(1, s));
  const ll = Math.max(0, Math.min(1, l));
  let r: number;
  let g: number;
  let b: number;

  if (ss === 0) {
    r = g = b = ll;
  } else {
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const p = 2 * ll - q;
    r = hue2rgb(p, q, hh + 1 / 3);
    g = hue2rgb(p, q, hh);
    b = hue2rgb(p, q, hh - 1 / 3);
  }
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}

function resolveProfileId(brush: Pick<BrushPreset, 'builder' | 'tubeProfile'>): GeometryProfileId {
  switch (brush.builder) {
    case 'scatter':
      return 'scatter';
    case 'ribbon':
      return 'flat-ribbon';
    case 'textured-ribbon':
      return 'textured-ribbon';
    case 'multi-bristle':
      return 'multi-bristle';
    case 'bevel-ribbon':
      return 'bevel-ribbon';
    case 'chain-stamp':
      return 'chain-stamp';
    case 'volumetric-cluster':
      return 'volumetric-cluster';
    case 'hull-sculpt':
      return 'hull-sculpt';
    case 'twisted-braid':
      return 'twisted-braid';
    case 'harmony-web':
      return 'harmony-web';
    case 'architectural-extrude':
      return 'architectural-extrude';
    case 'tube':
      switch (brush.tubeProfile) {
        case 'oval':
          return 'tube-oval';
        case 'square-bevel':
          return 'tube-square-bevel';
        case 'triangle':
          return 'tube-triangle';
        case 'star':
          return 'tube-star';
        case 'flat-extrude':
          return 'tube-flat-extrude';
        case 'round':
        default:
          return 'tube-round';
      }
  }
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
  const count = 44;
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

function sampleStrokeColor(
  baseHsl: HslColor,
  endHsl: HslColor | null,
  fallbackCss: string,
  t: number,
  seed: number,
  hueJitter: number,
  satJitter: number,
  lightJitter: number,
): string {
  const hasJitter = hueJitter > 0.001 || satJitter > 0.001 || lightJitter > 0.001;
  if (!endHsl && !hasJitter) return fallbackCss;

  let h = baseHsl.h;
  let s = baseHsl.s;
  let l = baseHsl.l;

  if (endHsl) {
    let dh = endHsl.h - h;
    if (dh > 0.5) dh -= 1;
    if (dh < -0.5) dh += 1;
    h = h + dh * t;
    s = s + (endHsl.s - s) * t;
    l = l + (endHsl.l - l) * t;
  }

  if (hueJitter > 0.001) {
    h += (hashSeed(seed, 11) - 0.5) * 2 * hueJitter;
  }
  if (satJitter > 0.001) {
    // Boost base saturation slightly if jittering a near-neutral ink so preview stays legible
    const effectiveBase = s < 0.08 ? 0.25 : s;
    s = effectiveBase + (hashSeed(seed, 17) - 0.5) * 2 * satJitter;
  }
  if (lightJitter > 0.001) {
    l += (hashSeed(seed, 23) - 0.5) * 2 * lightJitter;
  }

  return hslToCss(h, s, l);
}

function drawStampShape(
  ctx: CanvasRenderingContext2D,
  grain: GrainTextureId,
  radius: number,
  seed: number,
): void {
  switch (grain) {
    case 'leaf':
    case 'petal': {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.45, radius * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'sparkle': {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? radius * 1.25 : radius * 0.36;
        const px = Math.cos(angle) * r;
        const py = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'chain': {
      ctx.lineWidth = Math.max(1.2, radius * 0.32);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.1, radius * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'brick': {
      ctx.fillRect(-radius * 1.15, -radius * 0.55, radius * 2.3, radius * 1.1);
      break;
    }
    case 'bubble':
    case 'foam': {
      ctx.lineWidth = Math.max(1, radius * 0.22);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.85, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'spray':
    case 'airbrush': {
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
    case 'hatch':
    case 'crosshatch':
    case 'woodcut': {
      ctx.lineWidth = Math.max(1, radius * 0.2);
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) {
        const offset = k * radius * 0.42;
        ctx.moveTo(offset - radius * 0.5, -radius * 0.7);
        ctx.lineTo(offset + radius * 0.5, radius * 0.7);
        if (grain === 'crosshatch') {
          ctx.moveTo(-radius * 0.6, offset - radius * 0.35);
          ctx.lineTo(radius * 0.6, offset + radius * 0.35);
        }
      }
      ctx.stroke();
      break;
    }
    case 'fur':
    case 'grass': {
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
    case 'smoke':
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
    case 'pastel':
    case 'conte':
    case 'crayon': {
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
    case 'conte':
      return [2, 2.2];
    case 'pastel':
    case 'sponge':
    case 'crayon':
      return [5, 2.5];
    case 'pencil':
      return [1.5, 1.1];
    case 'hatch':
    case 'crosshatch':
    case 'stitch':
      return [3, 2.5];
    case 'bristle':
    case 'oil-bristle':
    case 'fur':
    case 'bark':
      return [10, 2.8];
    case 'glitch':
      return [6, 2, 2, 3];
    case 'halftone':
      return [1.8, 3];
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

  const isGlass = brush.defaultMaterialMode === 'glass';
  const isLightRays = brush.shaderFx === 'light-rays';
  const isGlow =
    brush.defaultMaterialMode === 'glow' ||
    isLightRays ||
    Boolean(brush.shaderFx && brush.shaderFx !== 'none' && !isGlass);
  const useDarkSurface = isDarkTheme || isGlow || isGlass;
  ctx.fillStyle = useDarkSurface ? '#13161d' : '#f8f9fb';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = useDarkSurface ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  for (let gx = 24; gx < width; gx += 24) {
    for (let gy = 24; gy < height; gy += 24) {
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  if (strokes.length === 0) return;

  const baseHex = isLightRays
    ? '#fde68a'
    : isGlass
      ? '#bae6fd'
      : isGlow
        ? '#60a5fa'
        : useDarkSurface
          ? '#f4f5f7'
          : '#181a20';
  const baseHsl = hexToHsl(baseHex);
  const hueJitter = brush.hueJitter ?? 0;
  const satJitter = brush.saturationJitter ?? 0;
  const lightJitter = brush.lightnessJitter ?? 0;
  const endHsl =
    brush.gradientEndColor && HEX_COLOR_RE.test(brush.gradientEndColor)
      ? hexToHsl(brush.gradientEndColor)
      : null;

  const highlightColor = useDarkSurface ? 'rgba(255,255,255,0.44)' : 'rgba(255,255,255,0.56)';
  const shadowColor = useDarkSurface ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.26)';
  const pSize = brush.pressureSizeInfluence ?? 0.65;
  const pOpacity = brush.pressureOpacityInfluence ?? 0;
  const basePx = Math.max(3, Math.min(68, brush.defaultSize * 210));
  const useTip = Boolean(tipImage && tipImage.complete && tipImage.naturalWidth > 0);

  strokes.forEach((points, strokeIndex) => {
    if (points.length < 2) return;

    ctx.save();
    if (isGlow) {
      ctx.shadowColor = brush.gradientEndColor ?? (isLightRays ? '#fbbf24' : '#60a5fa');
      ctx.shadowBlur = Math.max(12, basePx * (isLightRays ? 1.25 : 0.9));
    } else if (isGlass) {
      ctx.shadowColor = '#e0f2fe';
      ctx.shadowBlur = Math.max(6, basePx * 0.45);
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
          const radius = Math.max(1.8, basePx * 0.45 * sizeFactor * Math.max(0.25, scaleRand));
          const rot = (hashSeed(dabIdx + strokeIndex * 997, 2) - 0.5) * 2 * jRot;
          const ox = (hashSeed(dabIdx + strokeIndex * 997, 3) - 0.5) * 2 * jOffset * basePx * 0.55;
          const oy = (hashSeed(dabIdx + strokeIndex * 997, 4) - 0.5) * 2 * jOffset * basePx * 0.55;
          const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
          const alpha =
            brush.defaultMaterialMode === 'cutout'
              ? rawAlpha > 0.3 ? 1 : 0
              : Math.max(0.06, Math.min(1, rawAlpha));
          const color = sampleStrokeColor(
            baseHsl,
            endHsl,
            baseHex,
            t,
            dabIdx + strokeIndex * 431,
            hueJitter,
            satJitter,
            lightJitter,
          );

          ctx.save();
          ctx.translate(x + ox, y + oy);
          ctx.rotate(rot);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = color;
          ctx.strokeStyle = color;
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

    if (brush.builder === 'chain-stamp') {
      const chainRepeat = Math.max(0.3, Math.min(3.0, brush.chainRepeat ?? 0.9));
      const stepPx = Math.max(7, basePx * chainRepeat * 0.82);
      let accDist = stepPx;
      let linkIdx = 0;

      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 0.01) continue;
        const angle = Math.atan2(dy, dx);
        accDist += segLen;
        while (accDist >= stepPx) {
          const overshoot = accDist - stepPx;
          const frac = Math.max(0, Math.min(1, 1 - overshoot / segLen));
          const x = a.x + dx * frac;
          const y = a.y + dy * frac;
          const t = (i - 1 + frac) / Math.max(1, points.length - 1);
          const pressure = a.pressure + (b.pressure - a.pressure) * frac;
          const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
          const sizeFactor = (1 - pSize + pSize * pressure) * taper;
          const rx = Math.max(3, basePx * 0.44 * sizeFactor);
          const ry = linkIdx % 2 === 0 ? rx * 0.56 : rx * 0.24;
          const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
          const alpha = Math.max(0.12, Math.min(1, rawAlpha));
          const color = sampleStrokeColor(
            baseHsl,
            endHsl,
            baseHex,
            t,
            linkIdx + strokeIndex * 211,
            hueJitter,
            satJitter,
            lightJitter,
          );

          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1.5, rx * 0.28);
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
          if (brush.defaultMaterialMode === 'shaded') {
            ctx.strokeStyle = highlightColor;
            ctx.lineWidth = Math.max(0.8, rx * 0.1);
            ctx.globalAlpha = alpha * 0.6;
            ctx.beginPath();
            ctx.ellipse(0, -ry * 0.15, rx * 0.85, ry * 0.72, 0, Math.PI, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();

          accDist -= stepPx;
          linkIdx += 1;
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'volumetric-cluster') {
      const puffs = Math.round(Math.max(2, Math.min(8, brush.clusterPuffs ?? 4)));
      const stepPx = Math.max(6, basePx * 0.58);
      let accDist = stepPx;
      let clusterIdx = 0;

      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 0.01) continue;
        accDist += segLen;
        while (accDist >= stepPx) {
          const overshoot = accDist - stepPx;
          const frac = Math.max(0, Math.min(1, 1 - overshoot / segLen));
          const x = a.x + (b.x - a.x) * frac;
          const y = a.y + (b.y - a.y) * frac;
          const t = (i - 1 + frac) / Math.max(1, points.length - 1);
          const pressure = a.pressure + (b.pressure - a.pressure) * frac;
          const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
          const clusterR = Math.max(3, basePx * 0.48 * (1 - pSize + pSize * pressure) * taper);
          const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
          const alpha = Math.max(0.1, Math.min(1, rawAlpha));

          for (let p = 0; p < puffs; p++) {
            const pSeed = clusterIdx * 31 + p + strokeIndex * 503;
            const ang = hashSeed(pSeed, 1) * Math.PI * 2;
            const dist = hashSeed(pSeed, 2) * clusterR * 0.72;
            const pr = clusterR * (0.45 + hashSeed(pSeed, 3) * 0.45);
            const px = x + Math.cos(ang) * dist;
            const py = y + Math.sin(ang) * dist;
            const color = sampleStrokeColor(
              baseHsl,
              endHsl,
              baseHex,
              t,
              pSeed,
              hueJitter,
              satJitter,
              lightJitter,
            );

            ctx.save();
            ctx.globalAlpha = alpha * (p === 0 ? 0.92 : 0.72);
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(px, py, pr, 0, Math.PI * 2);
            ctx.fill();

            if (brush.defaultMaterialMode === 'shaded') {
              ctx.fillStyle = shadowColor;
              ctx.globalAlpha = alpha * 0.28;
              ctx.beginPath();
              ctx.arc(px + pr * 0.14, py + pr * 0.18, pr * 0.78, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = highlightColor;
              ctx.globalAlpha = alpha * 0.48;
              ctx.beginPath();
              ctx.arc(px - pr * 0.24, py - pr * 0.24, pr * 0.42, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          accDist -= stepPx;
          clusterIdx += 1;
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'multi-bristle') {
      const count = Math.round(Math.max(2, Math.min(12, brush.bristleCount ?? 5)));
      const spread = Math.max(0.2, Math.min(2.5, brush.bristleSpread ?? 1.2));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let bIdx = 0; bIdx < count; bIdx++) {
        const lane = count === 1 ? 0 : bIdx / (count - 1) - 0.5;
        const jitterLane = (hashSeed(bIdx + strokeIndex * 71, 3) - 0.5) * 0.16;
        const offsetScale = (lane + jitterLane) * spread * basePx * 0.72;
        const strandWeight = 0.65 + hashSeed(bIdx, 5) * 0.55;

        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1];
          const b = points[i];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len < 0.01) continue;
          const nx = -dy / len;
          const ny = dx / len;
          const t = i / Math.max(1, points.length - 1);
          const pressure = (a.pressure + b.pressure) * 0.5;
          const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
          const sizeFactor = (1 - pSize + pSize * pressure) * taper;
          const w = Math.max(0.9, (basePx / Math.max(2.5, count * 0.65)) * sizeFactor * strandWeight);
          const rawAlpha = brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure);
          const alpha = Math.max(0.08, Math.min(1, rawAlpha * (0.68 + hashSeed(bIdx, 9) * 0.3)));
          const color = sampleStrokeColor(
            baseHsl,
            endHsl,
            baseHex,
            t,
            bIdx * 97 + strokeIndex * 31 + Math.floor(t * 6),
            hueJitter,
            satJitter,
            lightJitter,
          );

          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = w;
          ctx.beginPath();
          ctx.moveTo(a.x + nx * offsetScale * sizeFactor, a.y + ny * offsetScale * sizeFactor);
          ctx.lineTo(b.x + nx * offsetScale * sizeFactor, b.y + ny * offsetScale * sizeFactor);
          ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'hull-sculpt') {
      const style = brush.hullStyle ?? 'faceted';
      ctx.lineJoin = style === 'smooth' ? 'round' : 'miter';
      ctx.lineCap = style === 'smooth' ? 'round' : 'butt';
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const t = i / Math.max(1, points.length - 1);
        const pressure = (a.pressure + b.pressure) * 0.5;
        const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
        const halfW = Math.max(2, basePx * 0.5 * (1 - pSize + pSize * pressure) * taper * (style === 'ribbon-hull' ? 1.15 : 0.92));
        const alpha = Math.max(0.12, Math.min(1, brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure)));
        const color = sampleStrokeColor(baseHsl, endHsl, baseHex, t, i + strokeIndex * 149, hueJitter, satJitter, lightJitter);
        ctx.fillStyle = color;
        ctx.globalAlpha = alpha * (i % 2 === 0 ? 0.95 : 0.72);
        ctx.beginPath();
        ctx.moveTo(a.x + nx * halfW, a.y + ny * halfW);
        ctx.lineTo(b.x + nx * halfW * (style === 'diamond' ? 0.85 : 1), b.y + ny * halfW * (style === 'diamond' ? 0.85 : 1));
        ctx.lineTo(b.x - nx * halfW, b.y - ny * halfW);
        ctx.lineTo(a.x - nx * halfW, a.y - ny * halfW);
        ctx.closePath();
        ctx.fill();
        if (style !== 'smooth') {
          ctx.strokeStyle = highlightColor;
          ctx.lineWidth = 1;
          ctx.globalAlpha = alpha * 0.55;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'twisted-braid') {
      const strands = Math.round(Math.max(2, Math.min(4, brush.braidStrands ?? 3)));
      const twistRate = Math.max(0.5, Math.min(6.0, brush.braidTwistRate ?? 2.2));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let s = 0; s < strands; s++) {
        const phase = (s / strands) * Math.PI * 2;
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1];
          const b = points[i];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len < 0.01) continue;
          const nx = -dy / len;
          const ny = dx / len;
          const t0 = (i - 1) / Math.max(1, points.length - 1);
          const t1 = i / Math.max(1, points.length - 1);
          const amp = basePx * 0.36;
          const off0 = Math.sin(t0 * Math.PI * 2 * twistRate + phase) * amp;
          const off1 = Math.sin(t1 * Math.PI * 2 * twistRate + phase) * amp;
          const pressure = (a.pressure + b.pressure) * 0.5;
          const taper = computeTaper(t1, brush.taperStart, brush.taperEnd);
          const alpha = Math.max(0.12, Math.min(1, brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure)));
          const color = sampleStrokeColor(baseHsl, endHsl, baseHex, t1, s * 97 + i + strokeIndex * 73, hueJitter, satJitter, lightJitter);
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * (0.65 + 0.35 * ((Math.cos(t1 * Math.PI * 2 * twistRate + phase) + 1) * 0.5));
          ctx.lineWidth = Math.max(1.2, (basePx / Math.max(2.2, strands * 0.9)) * (1 - pSize + pSize * pressure) * taper);
          ctx.beginPath();
          ctx.moveTo(a.x + nx * off0, a.y + ny * off0);
          ctx.lineTo(b.x + nx * off1, b.y + ny * off1);
          ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'harmony-web') {
      const density = Math.max(0.1, Math.min(1.0, brush.webDensity ?? 0.55));
      const reach = Math.max(0.1, Math.min(1.2, brush.webReach ?? 0.65));
      const maxDist = Math.max(22, reach * 120);
      const stride = Math.max(1, Math.round(4 - density * 3));
      ctx.lineCap = 'round';
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const t = i / Math.max(1, points.length - 1);
        const pressure = (a.pressure + b.pressure) * 0.5;
        const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
        const alpha = Math.max(0.1, Math.min(1, brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure)));
        const color = sampleStrokeColor(baseHsl, endHsl, baseHex, t, i + strokeIndex * 163, hueJitter, satJitter, lightJitter);
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = Math.max(1.1, basePx * 0.22 * (1 - pSize + pSize * pressure) * taper);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        if (i % stride === 0) {
          ctx.lineWidth = 0.85;
          ctx.globalAlpha = alpha * (0.18 + density * 0.22);
          for (let j = Math.max(0, i - 10); j < i - 1; j += stride) {
            const p = points[j];
            const dist = Math.hypot(b.x - p.x, b.y - p.y);
            if (dist > 4 && dist <= maxDist) {
              ctx.beginPath();
              ctx.moveTo(b.x, b.y);
              ctx.lineTo(p.x, p.y);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
      return;
    }

    if (brush.builder === 'architectural-extrude') {
      const profile = brush.moldingProfile ?? 'cornice';
      const bands =
        profile === 'i-beam'
          ? [-0.42, 0, 0.42]
          : profile === 'stair-step'
            ? [-0.36, -0.12, 0.12, 0.36]
            : [-0.34, 0, 0.34];
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const t = i / Math.max(1, points.length - 1);
        const pressure = (a.pressure + b.pressure) * 0.5;
        const taper = computeTaper(t, brush.taperStart, brush.taperEnd);
        const w = Math.max(2, basePx * (1 - pSize + pSize * pressure) * taper);
        const alpha = Math.max(0.14, Math.min(1, brush.defaultOpacity * (1 - pOpacity + pOpacity * pressure)));
        const color = sampleStrokeColor(baseHsl, endHsl, baseHex, t, i + strokeIndex * 229, hueJitter, satJitter, lightJitter);
        for (let bi = 0; bi < bands.length; bi++) {
          const offset = bands[bi] * w;
          ctx.strokeStyle = bi === 0 ? highlightColor : bi === bands.length - 1 ? shadowColor : color;
          ctx.globalAlpha = bi === 0 ? alpha * 0.72 : bi === bands.length - 1 ? alpha * 0.65 : alpha;
          ctx.lineWidth = Math.max(1.2, w * (bi === 1 || bands.length === 4 ? 0.34 : 0.22));
          ctx.beginPath();
          ctx.moveTo(a.x + nx * offset, a.y + ny * offset);
          ctx.lineTo(b.x + nx * offset, b.y + ny * offset);
          ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }

    const isTube = brush.builder === 'tube';
    const isBevelRibbon = brush.builder === 'bevel-ribbon';
    const isTextured = brush.builder === 'textured-ribbon';
    const nibAngle = !isTube ? brush.nibAngle : undefined;
    const dash = isTextured ? getGrainPatternDash(brush.grainTextureId) : undefined;
    const tubeAspect =
      brush.tubeProfile === 'oval'
        ? 0.62
        : brush.tubeProfile === 'flat-extrude'
          ? 1.18
          : 1;
    const isSquareBevel = isTube && brush.tubeProfile === 'square-bevel';
    const bevelDepth = Math.max(0.08, Math.min(0.8, brush.bevelDepth ?? 0.34));

    ctx.lineCap = isSquareBevel || isBevelRibbon ? 'butt' : 'round';
    ctx.lineJoin = isSquareBevel || isBevelRibbon ? 'miter' : 'round';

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
      const color = sampleStrokeColor(
        baseHsl,
        endHsl,
        baseHex,
        t,
        i + strokeIndex * 199,
        hueJitter,
        satJitter,
        lightJitter,
      );

      if (isBevelRibbon) {
        const nx = -dy / len;
        const ny = dx / len;
        const thickness = Math.max(1.5, w * bevelDepth * 0.55);
        ctx.setLineDash([]);
        ctx.strokeStyle = shadowColor;
        ctx.globalAlpha = alpha * 0.85;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(a.x - nx * thickness * 0.45, a.y + thickness * 0.72);
        ctx.lineTo(b.x - nx * thickness * 0.45, b.y + thickness * 0.72);
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.strokeStyle = highlightColor;
        ctx.globalAlpha = alpha * 0.75;
        ctx.lineWidth = Math.max(1, thickness * 0.48);
        ctx.beginPath();
        ctx.moveTo(a.x + nx * (w * 0.34), a.y + ny * (w * 0.34));
        ctx.lineTo(b.x + nx * (w * 0.34), b.y + ny * (w * 0.34));
        ctx.stroke();
        continue;
      }

      ctx.strokeStyle = color;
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

      if (
        isTextured &&
        (brush.grainTextureId === 'bristle' ||
          brush.grainTextureId === 'oil-bristle' ||
          brush.grainTextureId === 'fur')
      ) {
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

        if (brush.tubeProfile === 'star') {
          ctx.lineWidth = Math.max(1, w * 0.12);
          ctx.strokeStyle = highlightColor;
          ctx.globalAlpha = alpha * 0.75;
          for (const side of [-0.28, 0, 0.28]) {
            ctx.beginPath();
            ctx.moveTo(a.x + nx * w * side, a.y + ny * w * side);
            ctx.lineTo(b.x + nx * w * side, b.y + ny * w * side);
            ctx.stroke();
          }
        } else if (brush.tubeProfile === 'triangle') {
          ctx.lineWidth = Math.max(1, w * 0.18);
          ctx.strokeStyle = highlightColor;
          ctx.globalAlpha = alpha * 0.8;
          ctx.beginPath();
          ctx.moveTo(a.x + nx * w * 0.12, a.y + ny * w * 0.12);
          ctx.lineTo(b.x + nx * w * 0.12, b.y + ny * w * 0.12);
          ctx.stroke();

          ctx.strokeStyle = shadowColor;
          ctx.globalAlpha = alpha * 0.62;
          ctx.lineWidth = Math.max(1, w * 0.32);
          ctx.beginPath();
          ctx.moveTo(a.x - nx * w * 0.24, a.y - ny * w * 0.24);
          ctx.lineTo(b.x - nx * w * 0.24, b.y - ny * w * 0.24);
          ctx.stroke();
        } else {
          ctx.lineWidth = Math.max(
            1,
            w * (isSquareBevel || brush.tubeProfile === 'flat-extrude' ? 0.34 : 0.26),
          );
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
      return <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-current" aria-hidden="true" />;
    case 'pencil':
    case 'halftone':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-current opacity-80"
          style={{
            backgroundImage: 'radial-gradient(currentColor 0.85px, transparent 0.95px)',
            backgroundSize: grain === 'halftone' ? '4px 4px' : '3px 3px',
          }}
        />
      );
    case 'charcoal':
    case 'conte':
    case 'crayon':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full bg-current opacity-70"
          style={{ border: '1px dashed currentColor' }}
        />
      );
    case 'hatch':
    case 'crosshatch':
    case 'woodcut':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-sm border border-current/40"
          style={{
            backgroundImage:
              grain === 'crosshatch'
                ? 'repeating-linear-gradient(-45deg, currentColor 0 1px, transparent 1px 4px), repeating-linear-gradient(45deg, currentColor 0 1px, transparent 1px 4px)'
                : 'repeating-linear-gradient(-45deg, currentColor 0 1px, transparent 1px 4px)',
          }}
        />
      );
    case 'leaf':
    case 'petal':
      return (
        <span
          aria-hidden="true"
          className="h-2.5 w-4 shrink-0 -rotate-12 rounded-full bg-current opacity-90"
        />
      );
    case 'chain':
      return (
        <span
          aria-hidden="true"
          className="h-2.5 w-4 shrink-0 rounded-full border-2 border-current"
        />
      );
    case 'brick':
    case 'scale':
      return (
        <span
          aria-hidden="true"
          className="h-2.5 w-3.5 shrink-0 rounded-[2px] border border-current bg-current/50"
        />
      );
    case 'stitch':
      return (
        <span
          aria-hidden="true"
          className="h-0 w-4 shrink-0 border-t-2 border-dashed border-current"
        />
      );
    case 'bubble':
    case 'foam':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full border-[1.5px] border-current"
        />
      );
    case 'dot':
      return (
        <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" />
        </span>
      );
    case 'spray':
    case 'airbrush':
    case 'sparkle':
      return (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full"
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
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-current/35 bg-current/45"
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
  const lastGradientColorRef = useRef(DEFAULT_GRADIENT_END_COLOR);

  const [draft, setDraft] = useState<CustomBrushDefinition>(() => createInitialDraft(null).draft);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [userStrokes, setUserStrokes] = useState<PadSample[][]>([]);
  const [hasDemoStroke, setHasDemoStroke] = useState(true);
  const [grainFilter, setGrainFilter] = useState('');
  const [gradientHexInput, setGradientHexInput] = useState(DEFAULT_GRADIENT_END_COLOR);
  const [formError, setFormError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [tipError, setTipError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [exportFormat, setExportFormat] = useState<ModalBrushExportFormat>('guratbrush');

  const profileId = useMemo(() => resolveProfileId(draft), [draft]);
  const isScatter = draft.builder === 'scatter';
  const isMultiBristle = draft.builder === 'multi-bristle';
  const isBevelRibbon = draft.builder === 'bevel-ribbon';
  const isChainStamp = draft.builder === 'chain-stamp';
  const isVolumetricCluster = draft.builder === 'volumetric-cluster';
  const isHullSculpt = draft.builder === 'hull-sculpt';
  const isTwistedBraid = draft.builder === 'twisted-braid';
  const isHarmonyWeb = draft.builder === 'harmony-web';
  const isArchExtrude = draft.builder === 'architectural-extrude';
  const activeShaderFx: BrushShaderFx = draft.shaderFx ?? 'none';
  const showNibAngle =
    draft.builder === 'ribbon' ||
    draft.builder === 'textured-ribbon' ||
    draft.builder === 'bevel-ribbon';
  const hasGradientEndColor = Boolean(draft.gradientEndColor);

  const filteredGrains = useMemo(() => {
    const q = grainFilter.trim().toLowerCase();
    if (!q) return GRAIN_TEXTURE_IDS;
    return GRAIN_TEXTURE_IDS.filter(
      (grain) =>
        grain.toLowerCase().includes(q) || GRAIN_LABELS[grain].toLowerCase().includes(q),
    );
  }, [grainFilter]);

  const exportCompatibilityNotes = useMemo(() => {
    if (exportFormat === 'guratbrush') return [];
    if (exportFormat === 'gbr' || exportFormat === 'myb' || exportFormat === 'kpp-json') {
      return getExternalBrushExportWarnings(draft, exportFormat);
    }
    return exportBrushToFormat(draft, exportFormat).warnings;
  }, [draft, exportFormat]);

  useEffect(() => {
    if (!open) return;
    const next = createInitialDraft(editingBrushId);
    setDraft(next.draft);
    setIsEditingExisting(next.isEditingExisting);
    const seedGrad = next.draft.gradientEndColor
      ? normalizeHex(next.draft.gradientEndColor)
      : lastGradientColorRef.current;
    if (next.draft.gradientEndColor) {
      lastGradientColorRef.current = seedGrad;
    }
    setGradientHexInput(seedGrad);
    setGrainFilter('');
    setUserStrokes([]);
    setHasDemoStroke(true);
    setFormError(null);
    setImportNotice(null);
    setTipError(null);
    setIsSaving(false);
  }, [open, editingBrushId]);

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
      ...(option.builder === 'multi-bristle'
        ? {
            bristleCount: prev.bristleCount ?? 5,
            bristleSpread: prev.bristleSpread ?? 1.2,
          }
        : {}),
      ...(option.builder === 'bevel-ribbon'
        ? {
            bevelDepth: prev.bevelDepth ?? 0.34,
            nibAngle: prev.nibAngle ?? 0,
          }
        : {}),
      ...(option.builder === 'chain-stamp'
        ? {
            chainRepeat: prev.chainRepeat ?? 0.9,
          }
        : {}),
      ...(option.builder === 'volumetric-cluster'
        ? {
            clusterPuffs: prev.clusterPuffs ?? 4,
          }
        : {}),
      ...(option.builder === 'hull-sculpt'
        ? {
            hullStyle: prev.hullStyle ?? 'faceted',
          }
        : {}),
      ...(option.builder === 'twisted-braid'
        ? {
            braidStrands: prev.braidStrands ?? 3,
            braidTwistRate: prev.braidTwistRate ?? 2.2,
          }
        : {}),
      ...(option.builder === 'harmony-web'
        ? {
            webDensity: prev.webDensity ?? 0.55,
            webReach: prev.webReach ?? 0.65,
          }
        : {}),
      ...(option.builder === 'architectural-extrude'
        ? {
            moldingProfile: prev.moldingProfile ?? 'cornice',
          }
        : {}),
      ...(option.builder === 'ribbon' || option.builder === 'textured-ribbon'
        ? { nibAngle: prev.nibAngle ?? 0 }
        : {}),
    }));
  };

  const handleToggleGradientEndColor = () => {
    if (draft.gradientEndColor) {
      lastGradientColorRef.current = normalizeHex(draft.gradientEndColor);
      updateDraft({ gradientEndColor: undefined });
      return;
    }
    const nextColor = HEX_COLOR_RE.test(gradientHexInput.trim())
      ? normalizeHex(gradientHexInput)
      : lastGradientColorRef.current;
    setGradientHexInput(nextColor);
    updateDraft({ gradientEndColor: nextColor });
  };

  const handleGradientColorInput = (raw: string) => {
    setGradientHexInput(raw);
    const trimmed = raw.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      const normalized = normalizeHex(trimmed);
      lastGradientColorRef.current = normalized;
      updateDraft({ gradientEndColor: normalized });
    }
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
      if (exportFormat === 'guratbrush') {
        downloadBrushFile(validated);
        showToast(`Exported ${sanitizeBrushSlug(validated.name)}.guratbrush`);
        return;
      }
      if (exportFormat === 'gbr' || exportFormat === 'myb' || exportFormat === 'kpp-json') {
        const exported = downloadExternalBrushFile(validated, exportFormat);
        const warnNote = exported.warnings.length > 0 ? ` (${exported.warnings[0]})` : '';
        showToast(`Exported ${exported.fileName}${warnNote}`);
        return;
      }
      const exported = exportBrushToFormat(validated, exportFormat);
      const blobPart: BlobPart =
        typeof exported.data === 'string'
          ? exported.data
          : (() => {
              const copy = new Uint8Array(new ArrayBuffer(exported.data.byteLength));
              copy.set(exported.data);
              return copy;
            })();
      const blob = new Blob([blobPart], { type: exported.mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = exported.fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      const warnNote = exported.warnings.length > 0 ? ` (${exported.warnings[0]})` : '';
      showToast(`Exported ${exported.fileName}${warnNote}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to export brush file.');
    }
  };

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    setImportNotice(null);
    setTipError(null);
    try {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.guratbrush')) {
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
        if (parsed.brush.gradientEndColor) {
          const normalized = normalizeHex(parsed.brush.gradientEndColor);
          lastGradientColorRef.current = normalized;
          setGradientHexInput(normalized);
        }
        setIsEditingExisting(
          brushRegistry.getUserBrushes().some((item) => item.id === nextId),
        );
        setHasDemoStroke(true);
        setUserStrokes([]);
        showToast(`Loaded brush: ${parsed.brush.name}`);
        return;
      }

      const imported = await importExternalBrushFile(file);
      if (!imported.ok) {
        setFormError(imported.error);
        return;
      }
      const firstCandidate = imported.candidates[0];
      if (!firstCandidate) {
        setFormError('No brushes were found in the selected file.');
        return;
      }

      const loaded = firstCandidate.baseDefinition;
      const nextId = brushRegistry.hasBuiltIn(loaded.id)
        ? createCustomBrushId(loaded.name)
        : loaded.id;
      setDraft({
        ...loaded,
        id: nextId,
        category: 'custom',
        isBuiltIn: false,
        pressureSizeInfluence: loaded.pressureSizeInfluence ?? 0.65,
        pressureOpacityInfluence: loaded.pressureOpacityInfluence ?? 0,
      });
      if (loaded.gradientEndColor) {
        const normalized = normalizeHex(loaded.gradientEndColor);
        lastGradientColorRef.current = normalized;
        setGradientHexInput(normalized);
      }
      setIsEditingExisting(
        brushRegistry.getUserBrushes().some((item) => item.id === nextId),
      );
      setHasDemoStroke(true);
      setUserStrokes([]);

      const notes: string[] = [];
      const seenNotes = new Set<string>();
      for (const rawNote of [...imported.warnings, ...(firstCandidate.warnings ?? [])]) {
        const cleaned = rawNote.trim();
        if (!cleaned || seenNotes.has(cleaned)) continue;
        seenNotes.add(cleaned);
        notes.push(cleaned);
      }
      if (imported.candidates.length > 1) {
        notes.unshift(
          `Loaded first brush of ${imported.candidates.length} from ${file.name}. Use Brush Library Import to batch-import all.`,
        );
      }
      if (notes.length > 0) {
        setImportNotice(notes.join(' '));
      }
      showToast(`Loaded brush: ${loaded.name}`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to read brush file.',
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
  const activeProfileLabel =
    GEOMETRY_PROFILES.find((opt) => opt.id === profileId)?.label ?? getBrushGeometryTag(draft);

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
        className="studio-popover flex max-h-[min(92vh,840px)] w-[min(980px,100%)] flex-col overflow-hidden rounded-[26px]"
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
          <div className="flex flex-col gap-3.5 lg:sticky lg:top-0 lg:self-start">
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
                Profile:{' '}
                <span className="font-medium text-[var(--studio-fg)]">{activeProfileLabel}</span>
                {' · '}
                Grain:{' '}
                <span className="font-medium text-[var(--studio-fg)]">
                  {GRAIN_LABELS[draft.grainTextureId]}
                </span>
                {draft.gradientEndColor ? (
                  <>
                    {' · '}
                    <span className="font-medium text-[var(--studio-fg)]">Gradient</span>
                  </>
                ) : null}
                {activeShaderFx !== 'none' ? (
                  <>
                    {' · '}
                    <span className="font-medium text-[var(--studio-fg)]">
                      FX: {SHADER_FX_LABELS[activeShaderFx]}
                    </span>
                  </>
                ) : null}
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

            {importNotice ? (
              <div
                role="status"
                aria-label="Import notice"
                className="flex items-start gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[11.5px] leading-snug text-[var(--studio-fg-muted)]"
              >
                <AlertCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 break-words">{importNotice}</span>
              </div>
            ) : null}
          </div>

          {/* Right / Parametric Controls */}
          <div className="flex flex-col gap-4">
            {/* Geometry Profile (all 12 builders & all 6 tube profiles) */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-tight">Geometry Profile</span>
                <span className="text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                  {GEOMETRY_PROFILES.length} profiles
                </span>
              </div>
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
                className="grid grid-cols-5 gap-1.5"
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

            {/* Grain / Tip Texture (all 60 procedural grains + compact filter) */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-semibold tracking-tight">
                    Grain / Tip Texture
                  </span>
                  <span className="text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                    {filteredGrains.length} / {GRAIN_TEXTURE_IDS.length}
                  </span>
                </div>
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

              <div className="relative flex items-center">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--studio-fg-muted)]"
                  strokeWidth={1.85}
                />
                <input
                  type="search"
                  value={grainFilter}
                  onChange={(e) => setGrainFilter(e.target.value)}
                  aria-label="Filter grain textures"
                  placeholder="Filter 60 grains..."
                  className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-8 pr-10 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                />
                {grainFilter.trim().length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setGrainFilter('')}
                    aria-label="Clear grain filter"
                    className="studio-btn absolute right-0 min-h-10 min-w-10"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                ) : null}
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
                className="studio-scrollbar grid max-h-[196px] grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-4"
              >
                {filteredGrains.length === 0 ? (
                  <p className="col-span-full rounded-xl border border-dashed border-[var(--studio-border)] px-3 py-4 text-center text-[11.5px] text-[var(--studio-fg-muted)]">
                    No grain matches that filter.
                  </p>
                ) : (
                  filteredGrains.map((grain) => {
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
                  })
                )}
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

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-p-curve`} className="font-medium">
                    Pressure Curve
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {(draft.pressureCurve ?? 1.0).toFixed(2)}
                    {(draft.pressureCurve ?? 1.0) < 0.85
                      ? ' Soft'
                      : (draft.pressureCurve ?? 1.0) > 1.2
                        ? ' Firm'
                        : ' Linear'}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-p-curve`}
                  type="range"
                  aria-label="Pressure Curve"
                  min={0.35}
                  max={2.5}
                  step={0.05}
                  value={draft.pressureCurve ?? 1.0}
                  onChange={(e) => updateDraft({ pressureCurve: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11.5px]">
                  <label htmlFor={`${idPrefix}-tilt-size`} className="font-medium">
                    Stylus Tilt Width
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {Math.round((draft.tiltSizeInfluence ?? 0) * 100)}%
                  </span>
                </div>
                <input
                  id={`${idPrefix}-tilt-size`}
                  type="range"
                  aria-label="Stylus Tilt Width"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.tiltSizeInfluence ?? 0}
                  onChange={(e) => updateDraft({ tiltSizeInfluence: Number(e.target.value) })}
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

              {isMultiBristle ? (
                <>
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-bristle-count`} className="font-medium">
                        Bristle Count
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {draft.bristleCount ?? 5}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-bristle-count`}
                      type="range"
                      min={2}
                      max={12}
                      step={1}
                      value={draft.bristleCount ?? 5}
                      onChange={(e) =>
                        updateDraft({ bristleCount: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-bristle-spread`} className="font-medium">
                        Bristle Spread
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {(draft.bristleSpread ?? 1.2).toFixed(2)}x
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-bristle-spread`}
                      type="range"
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      value={draft.bristleSpread ?? 1.2}
                      onChange={(e) =>
                        updateDraft({ bristleSpread: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </>
              ) : null}

              {isBevelRibbon ? (
                <div className="flex flex-col sm:col-span-2">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-bevel-depth`} className="font-medium">
                      Bevel Depth
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round((draft.bevelDepth ?? 0.34) * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-bevel-depth`}
                    type="range"
                    min={0.08}
                    max={0.8}
                    step={0.02}
                    value={draft.bevelDepth ?? 0.34}
                    onChange={(e) =>
                      updateDraft({ bevelDepth: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ) : null}

              {isChainStamp ? (
                <div className="flex flex-col sm:col-span-2">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-chain-repeat`} className="font-medium">
                      Chain Repeat
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {(draft.chainRepeat ?? 0.9).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-chain-repeat`}
                    type="range"
                    min={0.3}
                    max={3.0}
                    step={0.05}
                    value={draft.chainRepeat ?? 0.9}
                    onChange={(e) =>
                      updateDraft({ chainRepeat: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ) : null}

              {isVolumetricCluster ? (
                <div className="flex flex-col sm:col-span-2">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-cluster-puffs`} className="font-medium">
                      Cluster Puffs
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {draft.clusterPuffs ?? 4}
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-cluster-puffs`}
                    type="range"
                    min={2}
                    max={8}
                    step={1}
                    value={draft.clusterPuffs ?? 4}
                    onChange={(e) =>
                      updateDraft({ clusterPuffs: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              ) : null}

              {isHullSculpt ? (
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <span className="text-[11.5px] font-medium">Hull Style</span>
                  <div
                    role="group"
                    aria-label="Hull Style"
                    className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
                  >
                    {HULL_STYLES.map((style) => {
                      const active = (draft.hullStyle ?? 'faceted') === style;
                      return (
                        <button
                          key={style}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateDraft({ hullStyle: style })}
                          className={`studio-chip px-2 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          {HULL_STYLE_LABELS[style]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {isTwistedBraid ? (
                <>
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-braid-strands`} className="font-medium">
                        Braid Strands
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {draft.braidStrands ?? 3}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-braid-strands`}
                      type="range"
                      min={2}
                      max={4}
                      step={1}
                      value={draft.braidStrands ?? 3}
                      onChange={(e) =>
                        updateDraft({ braidStrands: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-braid-twist`} className="font-medium">
                        Twist Rate
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {(draft.braidTwistRate ?? 2.2).toFixed(1)}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-braid-twist`}
                      type="range"
                      min={0.5}
                      max={6.0}
                      step={0.1}
                      value={draft.braidTwistRate ?? 2.2}
                      onChange={(e) =>
                        updateDraft({ braidTwistRate: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </>
              ) : null}

              {isHarmonyWeb ? (
                <>
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-web-density`} className="font-medium">
                        Web Density
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round((draft.webDensity ?? 0.55) * 100)}%
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-web-density`}
                      type="range"
                      min={0.1}
                      max={1.0}
                      step={0.05}
                      value={draft.webDensity ?? 0.55}
                      onChange={(e) =>
                        updateDraft({ webDensity: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor={`${idPrefix}-web-reach`} className="font-medium">
                        Web Reach
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {(draft.webReach ?? 0.65).toFixed(2)}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-web-reach`}
                      type="range"
                      min={0.1}
                      max={1.2}
                      step={0.05}
                      value={draft.webReach ?? 0.65}
                      onChange={(e) =>
                        updateDraft({ webReach: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </>
              ) : null}

              {isArchExtrude ? (
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <span className="text-[11.5px] font-medium">Molding Profile</span>
                  <div
                    role="group"
                    aria-label="Molding Profile"
                    className="grid grid-cols-2 gap-1.5 sm:grid-cols-3"
                  >
                    {MOLDING_PROFILES.map((profile) => {
                      const active = (draft.moldingProfile ?? 'cornice') === profile;
                      return (
                        <button
                          key={profile}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateDraft({ moldingProfile: profile })}
                          className={`studio-chip px-2 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          {MOLDING_PROFILE_LABELS[profile]}
                        </button>
                      );
                    })}
                  </div>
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

            {/* Animated Shader FX Section */}
            <div className="flex flex-col gap-2.5 border-t border-[var(--studio-divider)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-tight">Animated Shader FX</span>
                <span className="text-[11px] text-[var(--studio-fg-muted)]">
                  {SHADER_FX_LABELS[activeShaderFx]}
                </span>
              </div>
              <div
                role="group"
                aria-label="Animated Shader FX"
                className="grid grid-cols-3 gap-1.5"
              >
                {BRUSH_SHADER_FX_IDS.map((fx) => {
                  const active = activeShaderFx === fx;
                  return (
                    <button
                      key={fx}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          shaderFx: fx,
                          ...(fx !== 'none'
                            ? { shaderSpeed: prev.shaderSpeed ?? 1.0 }
                            : {}),
                        }))
                      }
                      className={`studio-chip px-2 text-[11.5px] ${
                        active ? 'studio-chip-active' : ''
                      }`}
                    >
                      {SHADER_FX_LABELS[fx]}
                    </button>
                  );
                })}
              </div>

              {activeShaderFx !== 'none' ? (
                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-shader-speed`} className="font-medium">
                      FX Speed
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {(draft.shaderSpeed ?? 1.0).toFixed(1)}x
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-shader-speed`}
                    type="range"
                    min={0.2}
                    max={4.0}
                    step={0.1}
                    value={draft.shaderSpeed ?? 1.0}
                    onChange={(e) => updateDraft({ shaderSpeed: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              ) : null}
            </div>

            {/* Color Dynamics Section */}
            <div className="flex flex-col gap-2.5 border-t border-[var(--studio-divider)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-semibold tracking-tight">Color Dynamics</span>
                <button
                  type="button"
                  aria-pressed={hasGradientEndColor}
                  onClick={handleToggleGradientEndColor}
                  className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                    hasGradientEndColor ? 'studio-chip-active' : ''
                  }`}
                >
                  <span>Gradient End Color</span>
                </button>
              </div>

              {hasGradientEndColor ? (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2">
                  <input
                    type="color"
                    aria-label="Gradient End Color Picker"
                    value={normalizeHex(draft.gradientEndColor ?? gradientHexInput)}
                    onChange={(e) => handleGradientColorInput(e.target.value)}
                    className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-[var(--studio-border)] bg-transparent p-0.5"
                  />
                  <input
                    type="text"
                    aria-label="Gradient End Color Hex"
                    maxLength={7}
                    value={gradientHexInput}
                    onChange={(e) => handleGradientColorInput(e.target.value)}
                    onBlur={() => {
                      if (!HEX_COLOR_RE.test(gradientHexInput.trim())) {
                        setGradientHexInput(
                          normalizeHex(draft.gradientEndColor ?? lastGradientColorRef.current),
                        );
                      }
                    }}
                    placeholder="#3b82f6"
                    className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 font-mono text-[12px] text-[var(--studio-fg)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-3">
                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-hue-jitter`} className="font-medium">
                      Hue Jitter
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round((draft.hueJitter ?? 0) * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-hue-jitter`}
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={draft.hueJitter ?? 0}
                    onChange={(e) => updateDraft({ hueJitter: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>

                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-sat-jitter`} className="font-medium">
                      Saturation Jitter
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round((draft.saturationJitter ?? 0) * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-sat-jitter`}
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={draft.saturationJitter ?? 0}
                    onChange={(e) =>
                      updateDraft({ saturationJitter: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="flex flex-col">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <label htmlFor={`${idPrefix}-light-jitter`} className="font-medium">
                      Lightness Jitter
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round((draft.lightnessJitter ?? 0) * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-light-jitter`}
                    type="range"
                    min={0}
                    max={0.4}
                    step={0.01}
                    value={draft.lightnessJitter ?? 0}
                    onChange={(e) =>
                      updateDraft({ lightnessJitter: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Inline External Export Compatibility Note */}
        {exportFormat !== 'guratbrush' && exportCompatibilityNotes.length > 0 ? (
          <div
            role="status"
            aria-label="Export compatibility notes"
            className="flex items-start gap-2 border-t border-[var(--studio-divider)] bg-[var(--studio-surface-subtle)] px-4 py-2 text-[11.5px] leading-snug text-[var(--studio-fg-muted)] sm:px-5"
          >
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="font-semibold text-[var(--studio-fg)]">
                External 2D export note:{' '}
              </span>
              <span>{exportCompatibilityNotes.join(' ')}</span>
            </div>
          </div>
        ) : null}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-divider)] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".guratbrush,.kpp,.bundle,.abr,.sut,.brush,.brushset,.gbr,.myb,.json,.png"
              aria-label="Import .guratbrush file"
              onChange={(e) => {
                void handleImportFileChange(e);
              }}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              title="Import .guratbrush, Krita (.kpp/.bundle), Clip Studio (.sut/.abr), Procreate (.brush/.brushset), Photoshop (.abr), GIMP (.gbr), MyPaint (.myb), or PNG tip"
              className="studio-chip min-h-10 gap-1.5 px-3"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Import .guratbrush</span>
            </button>

            <div className="flex items-center gap-1">
              <select
                aria-label="Brush export format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ModalBrushExportFormat)}
                className="min-h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--studio-fg)]"
              >
                <option value="guratbrush">.guratbrush (Full 3D)</option>
                <option value="procreate-brush">.brush (Experimental)</option>
                <option value="photoshop-abr">.abr (CSP / Photoshop / Procreate)</option>
                <option value="krita-kpp">.kpp (Krita Preset)</option>
                <option value="gbr">.gbr (Krita / GIMP)</option>
                <option value="myb">.myb (MyPaint)</option>
                <option value="kpp-json">.kpp.json (Krita Meta)</option>
                <option value="png-tip">PNG Tip (CSP / Procreate)</option>
              </select>
              <button
                type="button"
                onClick={handleExport}
                className="studio-chip min-h-10 gap-1.5 px-3"
              >
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>
                  {exportFormat === 'guratbrush'
                    ? 'Export .guratbrush'
                    : exportFormat === 'procreate-brush'
                      ? 'Export .brush'
                      : exportFormat === 'photoshop-abr'
                        ? 'Export .abr'
                        : exportFormat === 'gbr'
                          ? 'Export .gbr'
                          : exportFormat === 'myb'
                            ? 'Export .myb'
                            : exportFormat === 'kpp-json'
                              ? 'Export .kpp.json'
                              : exportFormat === 'krita-kpp'
                                ? 'Export .kpp'
                                : 'Export PNG Tip'}
                </span>
              </button>
            </div>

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
