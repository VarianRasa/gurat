import type { GrainTextureId, MaterialMode } from '../core/types';

export type BrushCategory = 'sketch' | 'paint' | 'graphic' | 'nature';
export type BrushGeometryKind = 'ribbon' | 'tube' | 'textured-ribbon' | 'scatter';
export type TubeProfile = 'round' | 'oval' | 'square-bevel';

export interface BrushPreset {
  id: string;
  name: string;
  category: BrushCategory;
  builder: BrushGeometryKind;
  grainTextureId: GrainTextureId;
  defaultMaterialMode: MaterialMode;
  defaultSize: number;
  defaultOpacity: number;
  taperStart: number;
  taperEnd: number;
  nibAngle?: number;
  tubeProfile?: TubeProfile;
  tubeSides?: number;
  spacing?: number;
  jitterScale?: number;
  jitterRotation?: number;
  jitterOffset?: number;
}

export const BRUSH_PRESETS: readonly BrushPreset[] = Object.freeze([
  // Sketch & Ink (5)
  Object.freeze({
    id: 'technical-pen',
    name: 'Technical Pen',
    category: 'sketch',
    builder: 'tube',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.032,
    defaultOpacity: 1,
    taperStart: 0.02,
    taperEnd: 0.02,
    tubeProfile: 'round',
    tubeSides: 8,
  }),
  Object.freeze({
    id: 'tapered-ink',
    name: 'Tapered Ink',
    category: 'sketch',
    builder: 'ribbon',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shadeless',
    defaultSize: 0.055,
    defaultOpacity: 1,
    taperStart: 0.16,
    taperEnd: 0.22,
  }),
  Object.freeze({
    id: 'graphite-pencil',
    name: 'Graphite Pencil',
    category: 'sketch',
    builder: 'textured-ribbon',
    grainTextureId: 'pencil',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.048,
    defaultOpacity: 0.85,
    taperStart: 0.12,
    taperEnd: 0.16,
  }),
  Object.freeze({
    id: 'soft-charcoal',
    name: 'Soft Charcoal',
    category: 'sketch',
    builder: 'textured-ribbon',
    grainTextureId: 'charcoal',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.12,
    defaultOpacity: 0.78,
    taperStart: 0.18,
    taperEnd: 0.2,
  }),
  Object.freeze({
    id: 'fine-liner',
    name: 'Fine Liner',
    category: 'sketch',
    builder: 'tube',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shadeless',
    defaultSize: 0.02,
    defaultOpacity: 1,
    taperStart: 0.03,
    taperEnd: 0.03,
    tubeProfile: 'round',
    tubeSides: 6,
  }),

  // Paint & Traditional (6)
  Object.freeze({
    id: 'round-paint',
    name: 'Round Paint',
    category: 'paint',
    builder: 'tube',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.075,
    defaultOpacity: 1,
    taperStart: 0.12,
    taperEnd: 0.18,
    tubeProfile: 'round',
    tubeSides: 10,
  }),
  Object.freeze({
    id: 'flat-brush',
    name: 'Flat Brush',
    category: 'paint',
    builder: 'textured-ribbon',
    grainTextureId: 'bristle',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.14,
    defaultOpacity: 0.96,
    taperStart: 0.08,
    taperEnd: 0.12,
  }),
  Object.freeze({
    id: 'gouache',
    name: 'Gouache',
    category: 'paint',
    builder: 'textured-ribbon',
    grainTextureId: 'gouache',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.11,
    defaultOpacity: 1,
    taperStart: 0.1,
    taperEnd: 0.14,
  }),
  Object.freeze({
    id: 'watercolor',
    name: 'Watercolor',
    category: 'paint',
    builder: 'textured-ribbon',
    grainTextureId: 'watercolor',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.16,
    defaultOpacity: 0.62,
    taperStart: 0.18,
    taperEnd: 0.22,
  }),
  Object.freeze({
    id: 'dry-bristle',
    name: 'Dry Bristle',
    category: 'paint',
    builder: 'textured-ribbon',
    grainTextureId: 'bristle',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.13,
    defaultOpacity: 0.82,
    taperStart: 0.14,
    taperEnd: 0.22,
  }),
  Object.freeze({
    id: 'impasto-oil',
    name: 'Impasto Oil',
    category: 'paint',
    builder: 'tube',
    grainTextureId: 'gouache',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.095,
    defaultOpacity: 1,
    taperStart: 0.1,
    taperEnd: 0.14,
    tubeProfile: 'oval',
    tubeSides: 12,
  }),

  // 3D & Graphic (4)
  Object.freeze({
    id: 'calligraphy-ribbon',
    name: 'Calligraphy Ribbon',
    category: 'graphic',
    builder: 'ribbon',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.09,
    defaultOpacity: 1,
    taperStart: 0.12,
    taperEnd: 0.18,
    nibAngle: Math.PI / 4,
  }),
  Object.freeze({
    id: '3d-tube',
    name: '3D Tube',
    category: 'graphic',
    builder: 'tube',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.085,
    defaultOpacity: 1,
    taperStart: 0.04,
    taperEnd: 0.04,
    tubeProfile: 'round',
    tubeSides: 12,
  }),
  Object.freeze({
    id: 'chisel-marker',
    name: 'Chisel Marker',
    category: 'graphic',
    builder: 'textured-ribbon',
    grainTextureId: 'gouache',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.125,
    defaultOpacity: 0.78,
    taperStart: 0.05,
    taperEnd: 0.06,
    nibAngle: Math.PI / 6,
  }),
  Object.freeze({
    id: 'neon-glow',
    name: 'Neon Glow',
    category: 'graphic',
    builder: 'tube',
    grainTextureId: 'solid',
    defaultMaterialMode: 'glow',
    defaultSize: 0.06,
    defaultOpacity: 1,
    taperStart: 0.06,
    taperEnd: 0.06,
    tubeProfile: 'round',
    tubeSides: 10,
  }),

  // Texture & Nature (3)
  Object.freeze({
    id: 'foliage-leaves',
    name: 'Foliage / Leaves',
    category: 'nature',
    builder: 'scatter',
    grainTextureId: 'leaf',
    defaultMaterialMode: 'cutout',
    defaultSize: 0.15,
    defaultOpacity: 1,
    taperStart: 0.08,
    taperEnd: 0.12,
    spacing: 0.75,
    jitterScale: 0.35,
    jitterRotation: Math.PI,
    jitterOffset: 0.45,
  }),
  Object.freeze({
    id: 'spray-splatter',
    name: 'Spray / Splatter',
    category: 'nature',
    builder: 'scatter',
    grainTextureId: 'spray',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.18,
    defaultOpacity: 0.65,
    taperStart: 0.06,
    taperEnd: 0.08,
    spacing: 0.55,
    jitterScale: 0.55,
    jitterRotation: Math.PI,
    jitterOffset: 1.05,
  }),
  Object.freeze({
    id: 'dotted-stipple',
    name: 'Dotted / Stipple',
    category: 'nature',
    builder: 'scatter',
    grainTextureId: 'dot',
    defaultMaterialMode: 'shadeless',
    defaultSize: 0.065,
    defaultOpacity: 1,
    taperStart: 0.04,
    taperEnd: 0.04,
    spacing: 1.35,
    jitterScale: 0.15,
    jitterRotation: 0,
    jitterOffset: 0.05,
  }),
]);

const PRESET_MAP = new Map<string, BrushPreset>(BRUSH_PRESETS.map((preset) => [preset.id, preset]));
const FALLBACK_PRESET = PRESET_MAP.get('tapered-ink')!;

export function getBrushPreset(id: string): BrushPreset {
  return PRESET_MAP.get(id) ?? FALLBACK_PRESET;
}
