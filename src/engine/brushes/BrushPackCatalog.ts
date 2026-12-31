import type {
  BrushCategory,
  BrushGeometryKind,
  BrushPackId,
  BrushPackMeta,
  BrushPreset,
  BrushShaderFx,
  GrainTextureId,
  HullStyle,
  MaterialMode,
  MoldingProfile,
  TubeProfile,
} from '../core/types';
import { isStampGrainTexture } from './BrushTextureFactory';

export const BRUSH_PACKS: readonly BrushPackMeta[] = Object.freeze([
  Object.freeze({
    id: 'pencils-graphite',
    name: 'Pencils & Graphite',
    category: 'sketch',
    description: 'Drafting leads, soft graphite sticks, mechanical clutches, and toothy sketch pencils.',
  }),
  Object.freeze({
    id: 'charcoal-conte',
    name: 'Charcoal & Conte',
    category: 'sketch',
    description: 'Vine charcoal, compressed sticks, sanguine conte crayons, and expressive tonal rubbers.',
  }),
  Object.freeze({
    id: 'technical-pens',
    name: 'Technical & Architecture',
    category: 'sketch',
    description: 'Precision rapidographs, drafting liners, isometric rules, and crisp blueprint nibs.',
  }),
  Object.freeze({
    id: 'manga-comic',
    name: 'Manga & Comic Ink',
    category: 'ink',
    description: 'G-pens, maru nibs, brush pens, speedlines, and dramatic comic-inking tapers.',
  }),
  Object.freeze({
    id: 'calligraphy-sumi',
    name: 'Calligraphy & Sumi-e',
    category: 'ink',
    description: 'Broad-edge italic nibs, copperplate flex pens, bamboo reeds, and wet sumi brushes.',
  }),
  Object.freeze({
    id: 'watercolor-wash',
    name: 'Watercolor & Wet Wash',
    category: 'paint',
    description: 'Cold-press washes, wet-on-wet blooms, mops, glazing flats, and pigment granulation.',
  }),
  Object.freeze({
    id: 'gouache-tempera',
    name: 'Gouache & Poster',
    category: 'paint',
    description: 'Opaque matte gouache, poster flats, casein strokes, and dry storybook bristles.',
  }),
  Object.freeze({
    id: 'oil-impasto',
    name: 'Oil & Impasto',
    category: 'paint',
    description: 'Heavy impasto ridges, hog bristles, filberts, fan brushes, and varnished oil layers.',
  }),
  Object.freeze({
    id: 'acrylic-knife',
    name: 'Acrylic & Palette Knife',
    category: 'paint',
    description: 'Beveled heavy-body paint, trowel knives, scraped edges, and fluid acrylic ribbons.',
  }),
  Object.freeze({
    id: 'markers-highlighters',
    name: 'Markers & Highlighters',
    category: 'marker',
    description: 'Alcohol chisels, broad layout markers, bullet tips, blenders, and translucent highlighters.',
  }),
  Object.freeze({
    id: 'airbrush-mist',
    name: 'Airbrush & Soft Mist',
    category: 'marker',
    description: 'Feathered soft sprays, grain airbrushes, atmospheric veils, and smooth gradient mists.',
  }),
  Object.freeze({
    id: 'pastels-chalk',
    name: 'Pastels & Chalk',
    category: 'sketch',
    description: 'Powdery soft pastels, waxy oil sticks, blackboard chalks, and side-stroke smudges.',
  }),
  Object.freeze({
    id: 'clay-sculpt',
    name: '3D Clay & Sculpt',
    category: 'sculpt',
    description: 'Round coils, oval straps, square beams, triangular ridges, fluted stars, and thick bevel bands.',
  }),
  Object.freeze({
    id: 'hatching-etching',
    name: 'Hatching & Engraving',
    category: 'pattern',
    description: 'Multi-bristle parallel hatches, crosshatches, woodcut gouges, and copperplate burins.',
  }),
  Object.freeze({
    id: 'botanical-foliage',
    name: 'Botanical & Foliage',
    category: 'nature',
    description: 'Leaf cards, mossy clusters, wild grass bristles, floral petals, vines, and furrowed bark.',
  }),
  Object.freeze({
    id: 'clouds-weather',
    name: 'Clouds, Water & Weather',
    category: 'nature',
    description: 'Cumulus clusters, cirrus wisps, storm billows, waterfall foam, smoke plumes, and rain.',
  }),
  Object.freeze({
    id: 'hair-fur-feathers',
    name: 'Hair, Fur & Feathers',
    category: 'nature',
    description: 'Silky multi-bristle locks, anime ribbons, shaggy fur, downy feathers, and fine whiskers.',
  }),
  Object.freeze({
    id: 'chains-fabrics',
    name: 'Chains, Ropes & Stitches',
    category: 'sculpt',
    description: 'Interlocking chain links, braided ropes, running stitches, scales, lace trims, and brickwork.',
  }),
  Object.freeze({
    id: 'neon-scifi-fx',
    name: 'Neon, Hologram & FX',
    category: 'pattern',
    description: 'Luminous neon tubes, plasma arcs, hologram strips, stardust sparkles, and glitch ribbons.',
  }),
  Object.freeze({
    id: 'halftone-retro',
    name: 'Halftone, Stipple & Print',
    category: 'pattern',
    description: 'Comic halftones, stipple dots, newsprint grains, risograph layers, and retro dither bands.',
  }),
  Object.freeze({
    id: 'animated-fire-plasma',
    name: 'Animated Fire & Plasma',
    category: 'pattern',
    description: 'Live flickering flame tongues, ember ribbons, and iridescent plasma waves powered by uTime.',
  }),
  Object.freeze({
    id: 'animated-electric-comet',
    name: 'Lightning, Comet & Magic',
    category: 'pattern',
    description: 'High-voltage animated lightning arcs, travelling comet tails, rainbow waves, and pulse halos.',
  }),
  Object.freeze({
    id: 'animated-water-shimmer',
    name: 'Flowing Water & Shimmer',
    category: 'nature',
    description: 'Scrolling liquid caustics, sparkling metallic glints, bioluminescent ripples, and mist currents.',
  }),
  Object.freeze({
    id: 'hull-lowpoly-sculpt',
    name: 'Low-Poly & Diamond Hull',
    category: 'sculpt',
    description: 'Faceted hexagonal hulls, diamond crystals, smooth sculpted volumes, and folded architectural shells.',
  }),
  Object.freeze({
    id: 'braids-ropes-cables',
    name: 'Braids, Ropes & Cables',
    category: 'sculpt',
    description: 'Helically intertwined multi-strand braids, twisted mooring ropes, yarn cords, and armored cables.',
  }),
  Object.freeze({
    id: 'architecture-molding',
    name: 'Architecture & Moldings',
    category: 'sculpt',
    description: 'Extruded crown cornices, structural I-beams, vaulted arches, pipe flanges, stairs, and chevrons.',
  }),
  Object.freeze({
    id: 'harmony-web-sketch',
    name: 'Harmony & Web Sketch',
    category: 'sketch',
    description: 'Expressive chordal webbing brushes linking curve spans with organic gestural sketch filaments.',
  }),
  Object.freeze({
    id: 'mypaint-natural-media',
    name: 'MyPaint Classic Media',
    category: 'paint',
    description: 'Natural-media recipes inspired by classic charcoal, dry sumi, feathered ink, and bristle blending.',
  }),
  Object.freeze({
    id: 'textiles-knits-weaves',
    name: 'Textiles, Knits & Weaves',
    category: 'sculpt',
    description: 'Knitted wool cables, denim twill bands, herringbone tailoring, lace trims, and stitched seams.',
  }),
  Object.freeze({
    id: 'stone-wood-materials',
    name: 'Wood, Stone & Metal',
    category: 'paint',
    description: 'Terrazzo chips, marble veins, woodgrain planks, architectural concrete, mosaic tile, and brushed metal.',
  }),
  Object.freeze({
    id: 'scifi-circuit-tech',
    name: 'Sci-Fi Panels & Circuits',
    category: 'pattern',
    description: 'Carbon-fiber armor bands, PCB circuit traces, cyber conduits, and energized metallic trim.',
  }),
  Object.freeze({
    id: 'cosmic-weather-particles',
    name: 'Cosmic, Snow & Embers',
    category: 'nature',
    description: 'Constellation maps, crystalline snowflakes, stardust trails, drifting feathers, and nebula plumes.',
  }),
]);

export const LEGACY_PACK_MAP: Readonly<Record<string, BrushPackId>> = Object.freeze({
  'technical-pen': 'technical-pens',
  'tapered-ink': 'manga-comic',
  'graphite-pencil': 'pencils-graphite',
  'soft-charcoal': 'charcoal-conte',
  'fine-liner': 'technical-pens',
  '2b-sketch-pencil': 'pencils-graphite',
  'soft-pastel': 'pastels-chalk',
  'blackboard-chalk': 'pastels-chalk',
  'calligraphy-ribbon': 'calligraphy-sumi',
  'fountain-pen': 'calligraphy-sumi',
  'sumi-brush': 'calligraphy-sumi',
  'ink-wash': 'watercolor-wash',
  'monoline-ink': 'technical-pens',
  'nib-architect': 'calligraphy-sumi',
  'cross-hatch-pen': 'hatching-etching',
  'round-paint': 'gouache-tempera',
  'flat-brush': 'oil-impasto',
  gouache: 'gouache-tempera',
  watercolor: 'watercolor-wash',
  'dry-bristle': 'oil-impasto',
  'impasto-oil': 'oil-impasto',
  'acrylic-blender': 'acrylic-knife',
  'palette-knife': 'acrylic-knife',
  'wet-watercolor': 'watercolor-wash',
  'chisel-marker': 'markers-highlighters',
  'copic-broad': 'markers-highlighters',
  'bullet-marker': 'markers-highlighters',
  highlighter: 'markers-highlighters',
  'soft-airbrush': 'airbrush-mist',
  'sponge-dabber': 'gouache-tempera',
  '3d-tube': 'clay-sculpt',
  'oval-clay-tube': 'clay-sculpt',
  'bevel-beam': 'clay-sculpt',
  'clay-snake': 'clay-sculpt',
  'square-cable': 'clay-sculpt',
  'paper-strip': 'clay-sculpt',
  'foliage-leaves': 'botanical-foliage',
  'spray-splatter': 'airbrush-mist',
  'cloud-puff': 'clouds-weather',
  'fluffy-fur': 'hair-fur-feathers',
  'moss-sponge': 'botanical-foliage',
  'grass-tuft': 'botanical-foliage',
  'neon-glow': 'neon-scifi-fx',
  'dotted-stipple': 'halftone-retro',
  'hatch-shader': 'hatching-etching',
  'laser-beam': 'neon-scifi-fx',
  'glow-ribbon': 'neon-scifi-fx',
  'confetti-burst': 'halftone-retro',
  'crystal-glass': 'animated-water-shimmer',
  'frosted-glass': 'animated-water-shimmer',
  'light-rays': 'neon-scifi-fx',
});

interface PackRecipe {
  packId: BrushPackId;
  category: BrushCategory;
  targetCount: number;
  cores: readonly string[];
  variants: readonly string[];
  builders: readonly BrushGeometryKind[];
  grains: readonly GrainTextureId[];
  modes: readonly MaterialMode[];
  profiles?: readonly TubeProfile[];
  nibAngles?: readonly (number | undefined)[];
  sizeRange: readonly [number, number];
  opacityRange: readonly [number, number];
  taperRange: readonly [number, number];
  pressureSizeRange: readonly [number, number];
  pressureOpacityRange: readonly [number, number];
  bristleCountRange?: readonly [number, number];
  bevelDepthRange?: readonly [number, number];
  chainRepeatRange?: readonly [number, number];
  clusterPuffsRange?: readonly [number, number];
  hullStyles?: readonly HullStyle[];
  braidStrandsRange?: readonly [number, number];
  braidTwistRange?: readonly [number, number];
  webDensityRange?: readonly [number, number];
  webReachRange?: readonly [number, number];
  moldingProfiles?: readonly MoldingProfile[];
  shaderFxList?: readonly BrushShaderFx[];
  shaderSpeedRange?: readonly [number, number];
  hueJitter?: number;
  saturationJitter?: number;
  lightnessJitter?: number;
  gradients?: readonly string[];
  tags: readonly string[];
  descTemplate: string;
}

const PACK_RECIPES: readonly PackRecipe[] = [
  {
    packId: 'pencils-graphite',
    category: 'sketch',
    targetCount: 34,
    cores: ['6H Graphite', '4H Drafting', '2H Contour', 'HB Classic', 'B Sketch', '3B Shading', '4B Velvet', '6B Deep', '8B Ebony', 'Clutch Lead', 'Carpenter Flat', 'Mechanical'],
    variants: ['Fine', 'Tooth', 'Broad'],
    builders: ['textured-ribbon', 'multi-bristle', 'textured-ribbon'],
    grains: ['pencil', 'conte', 'crayon', 'linen'],
    modes: ['shaded', 'shaded', 'shadeless'],
    sizeRange: [0.024, 0.095],
    opacityRange: [0.68, 0.96],
    taperRange: [0.08, 0.24],
    pressureSizeRange: [0.45, 0.85],
    pressureOpacityRange: [0.25, 0.65],
    bristleCountRange: [3, 6],
    lightnessJitter: 0.08,
    tags: ['pencil', 'graphite', 'sketch', 'drawing'],
    descTemplate: 'Responsive graphite pencil tuned for crisp contours and layered paper tooth.',
  },
  {
    packId: 'charcoal-conte',
    category: 'sketch',
    targetCount: 30,
    cores: ['Vine Charcoal', 'Willow Stick', 'Compressed', 'Sanguine Conte', 'Sepia Conte', 'Bistre Stick', 'White Chalk', 'Charcoal Edge', 'Smudge Block', 'Rubbed Tone', 'Raw Carbon', 'Burnt Umber'],
    variants: ['Dusty', 'Bold', 'Velvet'],
    builders: ['textured-ribbon', 'multi-bristle', 'bevel-ribbon'],
    grains: ['charcoal', 'conte', 'chalk', 'pastel'],
    modes: ['shaded', 'shaded', 'shaded'],
    sizeRange: [0.065, 0.19],
    opacityRange: [0.58, 0.92],
    taperRange: [0.08, 0.22],
    pressureSizeRange: [0.55, 0.9],
    pressureOpacityRange: [0.35, 0.72],
    bristleCountRange: [3, 7],
    bevelDepthRange: [0.14, 0.28],
    lightnessJitter: 0.1,
    tags: ['charcoal', 'conte', 'tonal', 'sketch'],
    descTemplate: 'Expressive dry carbon and conte stick with textured edges for tonal studies.',
  },
  {
    packId: 'technical-pens',
    category: 'sketch',
    targetCount: 32,
    cores: ['Rapidograph 0.05', 'Rapidograph 0.1', 'Rapidograph 0.25', 'Rapidograph 0.5', 'Rapidograph 0.8', 'Rapidograph 1.2', 'Isometric Liner', 'Blueprint Ink', 'Drafting Rule', 'Plotter Tip', 'Architectural Pen', 'Cad Hairline'],
    variants: ['Clean', 'Crisp', 'Uniform'],
    builders: ['tube', 'ribbon', 'bevel-ribbon'],
    grains: ['solid', 'felt-tip'],
    modes: ['shadeless', 'shaded'],
    profiles: ['round', 'square-bevel', 'flat-extrude'],
    sizeRange: [0.012, 0.064],
    opacityRange: [0.9, 1],
    taperRange: [0, 0.04],
    pressureSizeRange: [0, 0.28],
    pressureOpacityRange: [0, 0.08],
    bevelDepthRange: [0.1, 0.26],
    tags: ['technical', 'drafting', 'architecture', 'liner'],
    descTemplate: 'Precision architectural drafting pen with predictable weight and sharp corners.',
  },
  {
    packId: 'manga-comic',
    category: 'ink',
    targetCount: 34,
    cores: ['G-Pen', 'Maru Pen', 'Kabura Nib', 'School Pen', 'Spoon Nib', 'Brush Pen', 'Dry Manga', 'Speedline', 'Panel Ink', 'Sable Liner', 'Tapered Brush', 'Action Flare'],
    variants: ['Flexible', 'Sharp', 'Taper'],
    builders: ['ribbon', 'textured-ribbon', 'multi-bristle'],
    grains: ['solid', 'sumi', 'ink-wash', 'felt-tip'],
    modes: ['shadeless', 'shaded'],
    nibAngles: [undefined, Math.PI / 6, Math.PI / 4],
    sizeRange: [0.018, 0.095],
    opacityRange: [0.88, 1],
    taperRange: [0.12, 0.34],
    pressureSizeRange: [0.65, 0.98],
    pressureOpacityRange: [0.05, 0.3],
    bristleCountRange: [3, 6],
    tags: ['manga', 'comic', 'ink', 'lineart'],
    descTemplate: 'High-contrast comic inking tool built for snappy flicks and weighted contours.',
  },
  {
    packId: 'calligraphy-sumi',
    category: 'ink',
    targetCount: 32,
    cores: ['Broad 15', 'Broad 30', 'Broad 45', 'Broad 60', 'Italic Nib', 'Gothic Chisel', 'Copperplate', 'Bamboo Reed', 'Wet Sumi', 'Dry Sumi', 'Ribbon Script', 'Pointed Flex'],
    variants: ['Classic', 'Fluid', 'Dry'],
    builders: ['ribbon', 'textured-ribbon', 'bevel-ribbon', 'multi-bristle'],
    grains: ['sumi', 'ink-wash', 'solid', 'bristle'],
    modes: ['shaded', 'shadeless'],
    nibAngles: [Math.PI / 12, Math.PI / 6, Math.PI / 4, Math.PI / 3],
    sizeRange: [0.042, 0.145],
    opacityRange: [0.76, 1],
    taperRange: [0.1, 0.3],
    pressureSizeRange: [0.55, 0.95],
    pressureOpacityRange: [0.08, 0.42],
    bristleCountRange: [4, 8],
    bevelDepthRange: [0.12, 0.28],
    tags: ['calligraphy', 'sumi', 'nib', 'lettering'],
    descTemplate: 'Directional nib and eastern sumi stroke shaped for thick-and-thin lettering.',
  },
  {
    packId: 'watercolor-wash',
    category: 'paint',
    targetCount: 34,
    cores: ['Cold-Press', 'Wet-on-Wet', 'Glazing Flat', 'Mop Round', 'Granulation', 'Pigment Edge', 'Backrun Wash', 'Sable Wash', 'Transparent', 'Blooming Tip', 'Luminous Pool', 'Rigger Wash'],
    variants: ['Sheer', 'Fluid', 'Granular'],
    builders: ['textured-ribbon', 'volumetric-cluster', 'multi-bristle'],
    grains: ['watercolor', 'ink-wash', 'cloud', 'smoke'],
    modes: ['shaded', 'shaded', 'shadeless'],
    sizeRange: [0.09, 0.24],
    opacityRange: [0.34, 0.78],
    taperRange: [0.12, 0.28],
    pressureSizeRange: [0.55, 0.9],
    pressureOpacityRange: [0.35, 0.75],
    bristleCountRange: [3, 6],
    clusterPuffsRange: [3, 5],
    hueJitter: 0.04,
    lightnessJitter: 0.08,
    tags: ['watercolor', 'wash', 'wet', 'glaze'],
    descTemplate: 'Translucent watercolor wash with organic pooling rims and soft layering.',
  },
  {
    packId: 'gouache-tempera',
    category: 'paint',
    targetCount: 30,
    cores: ['Matte Gouache', 'Poster Flat', 'Dry Gouache', 'Casein Matte', 'Storybook', 'Tempera Wash', 'Body Color', 'Opaque Round', 'Bright Flat', 'Scumble Tip', 'Designer Matte', 'Folk Paint'],
    variants: ['Creamy', 'Velvet', 'Dry'],
    builders: ['textured-ribbon', 'bevel-ribbon', 'tube', 'multi-bristle'],
    grains: ['gouache', 'linen', 'bristle', 'sponge'],
    modes: ['shaded'],
    profiles: ['oval', 'flat-extrude', 'round'],
    sizeRange: [0.068, 0.165],
    opacityRange: [0.84, 1],
    taperRange: [0.06, 0.18],
    pressureSizeRange: [0.38, 0.75],
    pressureOpacityRange: [0.1, 0.35],
    bristleCountRange: [4, 7],
    bevelDepthRange: [0.16, 0.38],
    lightnessJitter: 0.05,
    tags: ['gouache', 'tempera', 'poster', 'opaque'],
    descTemplate: 'Opaque matte poster pigment designed for bold mid-century illustrations.',
  },
  {
    packId: 'oil-impasto',
    category: 'paint',
    targetCount: 34,
    cores: ['Impasto Ridge', 'Hog Bristle', 'Oil Filbert', 'Fan Blend', 'Alla Prima', 'Thick Dab', 'Sargent Flat', 'Varnished Oil', 'Scumble Hog', 'Underpaint', 'Butter Knife', 'Glaze Sable'],
    variants: ['Loaded', 'Thick', 'Dragged'],
    builders: ['multi-bristle', 'bevel-ribbon', 'tube', 'textured-ribbon'],
    grains: ['oil-bristle', 'bristle', 'gouache', 'palette-knife'],
    modes: ['shaded'],
    profiles: ['oval', 'flat-extrude', 'square-bevel'],
    sizeRange: [0.072, 0.185],
    opacityRange: [0.84, 1],
    taperRange: [0.06, 0.2],
    pressureSizeRange: [0.42, 0.82],
    pressureOpacityRange: [0.08, 0.38],
    bristleCountRange: [5, 10],
    bevelDepthRange: [0.24, 0.58],
    hueJitter: 0.03,
    lightnessJitter: 0.09,
    tags: ['oil', 'impasto', 'bristle', 'paint'],
    descTemplate: 'Sculpted hog-bristle and thick oil impasto that catches directional light.',
  },
  {
    packId: 'acrylic-knife',
    category: 'paint',
    targetCount: 30,
    cores: ['Heavy Body', 'Trowel Knife', 'Scraped Edge', 'Fluid Acrylic', 'Glazing Knife', 'Pointed Blade', 'Diamond Knife', 'Spreader Bar', 'Rigid Flat', 'Gel Impasto', 'Chisel Blade', 'Masking Edge'],
    variants: ['Sharp', 'Beveled', 'Scraped'],
    builders: ['bevel-ribbon', 'textured-ribbon', 'tube', 'ribbon'],
    grains: ['palette-knife', 'oil-bristle', 'gouache', 'linen'],
    modes: ['shaded'],
    profiles: ['flat-extrude', 'triangle', 'square-bevel'],
    nibAngles: [Math.PI / 6, Math.PI / 4, Math.PI / 3],
    sizeRange: [0.08, 0.21],
    opacityRange: [0.76, 1],
    taperRange: [0.02, 0.12],
    pressureSizeRange: [0.25, 0.65],
    pressureOpacityRange: [0.05, 0.32],
    bevelDepthRange: [0.2, 0.66],
    saturationJitter: 0.06,
    lightnessJitter: 0.07,
    tags: ['acrylic', 'knife', 'impasto', 'bevel'],
    descTemplate: 'Planar knife and beveled heavy-body acrylic edge for crisp sculptural strokes.',
  },
  {
    packId: 'markers-highlighters',
    category: 'marker',
    targetCount: 30,
    cores: ['Copic Chisel', 'Broad Marker', 'Bullet Marker', 'Blender Wash', 'Brush Marker', 'Fine Chisel', 'Neon Highlight', 'Pastel Highlight', 'Layout Wedge', 'Alcohol Flat', 'Signage Tip', 'Felt Stub'],
    variants: ['Smooth', 'Sheer', 'Saturated'],
    builders: ['ribbon', 'textured-ribbon', 'bevel-ribbon', 'tube'],
    grains: ['felt-tip', 'gouache', 'solid'],
    modes: ['shaded', 'shadeless'],
    profiles: ['flat-extrude', 'round', 'square-bevel'],
    nibAngles: [Math.PI / 8, Math.PI / 6, Math.PI / 4],
    sizeRange: [0.055, 0.185],
    opacityRange: [0.35, 0.9],
    taperRange: [0.01, 0.08],
    pressureSizeRange: [0.08, 0.45],
    pressureOpacityRange: [0.05, 0.28],
    bevelDepthRange: [0.1, 0.22],
    tags: ['marker', 'highlighter', 'chisel', 'layout'],
    descTemplate: 'Clean translucent layout marker for fast product shading and annotations.',
  },
  {
    packId: 'airbrush-mist',
    category: 'marker',
    targetCount: 30,
    cores: ['Soft Airbrush', 'Hard Airbrush', 'Grain Mist', 'Overspray Veil', 'Gradient Air', 'Fine Nozzle', 'Broad Mist', 'Fog Gun', 'Velvet Spray', 'Aerosol Rim', 'Glow Mist', 'Diffuser'],
    variants: ['Soft', 'Fine', 'Wide'],
    builders: ['textured-ribbon', 'volumetric-cluster', 'scatter'],
    grains: ['airbrush', 'cloud', 'smoke', 'spray'],
    modes: ['shaded', 'shadeless', 'glow'],
    sizeRange: [0.11, 0.28],
    opacityRange: [0.22, 0.62],
    taperRange: [0.08, 0.2],
    pressureSizeRange: [0.45, 0.85],
    pressureOpacityRange: [0.45, 0.8],
    clusterPuffsRange: [3, 6],
    gradients: ['#60a5fa', '#f472b6', '#fbbf24'],
    tags: ['airbrush', 'mist', 'spray', 'gradient'],
    descTemplate: 'Atomized airbrush spray producing silky gradients and soft atmospheric depth.',
  },
  {
    packId: 'pastels-chalk',
    category: 'sketch',
    targetCount: 30,
    cores: ['Soft Pastel', 'Oil Pastel', 'Hard Pastel', 'Side Chalk', 'Dusty Smudge', 'Wax Crayon', 'Chalk Edge', 'Velvet Stick', 'Pavement Chalk', 'Dry Pigment', 'Cream Pastel', 'Tooth Crayon'],
    variants: ['Powdery', 'Waxy', 'Gritty'],
    builders: ['textured-ribbon', 'multi-bristle', 'bevel-ribbon'],
    grains: ['pastel', 'chalk', 'crayon', 'conte'],
    modes: ['shaded'],
    sizeRange: [0.075, 0.19],
    opacityRange: [0.64, 0.96],
    taperRange: [0.06, 0.18],
    pressureSizeRange: [0.45, 0.8],
    pressureOpacityRange: [0.25, 0.62],
    bristleCountRange: [3, 6],
    bevelDepthRange: [0.18, 0.42],
    hueJitter: 0.04,
    lightnessJitter: 0.08,
    tags: ['pastel', 'chalk', 'crayon', 'dry'],
    descTemplate: 'Velvety pastel and waxy crayon sticks with pronounced surface tooth.',
  },
  {
    packId: 'clay-sculpt',
    category: 'sculpt',
    targetCount: 36,
    cores: ['Round Coil', 'Oval Clay', 'Square Beam', 'Triangle Ridge', 'Star Extrude', 'Flat Band', 'Sculpt Tube', 'Chamfer Bar', 'Ribbon Tape', 'Fluted Column', 'Frosting Swirl', 'Armor Trim'],
    variants: ['Smooth', 'Chunky', 'Tapered'],
    builders: ['tube', 'bevel-ribbon', 'tube', 'bevel-ribbon'],
    grains: ['solid', 'gouache', 'linen', 'bark'],
    modes: ['shaded'],
    profiles: ['round', 'oval', 'square-bevel', 'triangle', 'star', 'flat-extrude'],
    sizeRange: [0.055, 0.165],
    opacityRange: [0.95, 1],
    taperRange: [0, 0.16],
    pressureSizeRange: [0.05, 0.82],
    pressureOpacityRange: [0, 0.08],
    bevelDepthRange: [0.22, 0.72],
    tags: ['sculpt', 'clay', 'tube', '3d', 'extrude'],
    descTemplate: 'True 3D extruded clay profile built for solid modeling, armatures, and relief.',
  },
  {
    packId: 'hatching-etching',
    category: 'pattern',
    targetCount: 30,
    cores: ['Parallel Hatch', 'Crosshatch', 'Woodcut Gouge', 'Copper Burin', 'Linocut Bar', 'Drypoint', 'Etching Needle', 'Engraver Flat', 'Mezzotint', 'Cross Grain', 'Shadow Rake', 'Stipple Line'],
    variants: ['Fine', 'Dense', 'Rough'],
    builders: ['multi-bristle', 'textured-ribbon', 'ribbon'],
    grains: ['hatch', 'crosshatch', 'woodcut', 'linen'],
    modes: ['shadeless', 'shaded'],
    sizeRange: [0.06, 0.16],
    opacityRange: [0.7, 0.96],
    taperRange: [0.05, 0.16],
    pressureSizeRange: [0.3, 0.72],
    pressureOpacityRange: [0.15, 0.48],
    bristleCountRange: [4, 11],
    tags: ['hatching', 'etching', 'engraving', 'woodcut'],
    descTemplate: 'Intaglio and woodcut linework built for tonal shading and printmaking craft.',
  },
  {
    packId: 'botanical-foliage',
    category: 'nature',
    targetCount: 36,
    cores: ['Oak Leaf', 'Pine Needle', 'Fern Frond', 'Maple Cluster', 'Wild Grass', 'Moss Canopy', 'Flower Petal', 'Rose Hedge', 'Vine Ribbon', 'Bark Ridge', 'Ivy Trail', 'Bamboo Leaf'],
    variants: ['Lush', 'Dense', 'Wild'],
    builders: ['scatter', 'volumetric-cluster', 'multi-bristle', 'chain-stamp', 'textured-ribbon'],
    grains: ['leaf', 'grass', 'petal', 'bark', 'sponge'],
    modes: ['cutout', 'shaded'],
    sizeRange: [0.085, 0.22],
    opacityRange: [0.85, 1],
    taperRange: [0.06, 0.26],
    pressureSizeRange: [0.42, 0.78],
    pressureOpacityRange: [0, 0.25],
    bristleCountRange: [4, 9],
    chainRepeatRange: [0.55, 1.15],
    clusterPuffsRange: [3, 7],
    hueJitter: 0.08,
    saturationJitter: 0.1,
    lightnessJitter: 0.12,
    tags: ['botanical', 'foliage', 'leaf', 'grass', 'nature'],
    descTemplate: 'Organic botanical foliage with subtle natural color jitter across 3D cards.',
  },
  {
    packId: 'clouds-weather',
    category: 'nature',
    targetCount: 32,
    cores: ['Cumulus Puff', 'Cirrus Wisp', 'Storm Billow', 'Waterfall Foam', 'Smoke Plume', 'Snow Drift', 'Rain Streak', 'Sea Spray', 'Steam Curl', 'Fog Bank', 'Bubble Froth', 'Mist Ribbon'],
    variants: ['Soft', 'Billow', 'Light'],
    builders: ['volumetric-cluster', 'textured-ribbon', 'multi-bristle', 'scatter'],
    grains: ['cloud', 'smoke', 'foam', 'bubble', 'airbrush'],
    modes: ['shaded', 'shadeless'],
    sizeRange: [0.1, 0.28],
    opacityRange: [0.36, 0.88],
    taperRange: [0.1, 0.26],
    pressureSizeRange: [0.48, 0.85],
    pressureOpacityRange: [0.25, 0.68],
    bristleCountRange: [3, 7],
    clusterPuffsRange: [4, 8],
    lightnessJitter: 0.09,
    tags: ['cloud', 'weather', 'water', 'smoke', 'foam'],
    descTemplate: 'Volumetric multi-plane atmospheric brush for clouds, smoke, foam, and weather.',
  },
  {
    packId: 'hair-fur-feathers',
    category: 'nature',
    targetCount: 32,
    cores: ['Silk Locks', 'Anime Strand', 'Short Fur', 'Shaggy Pelt', 'Downy Feather', 'Wing Plume', 'Eyelash Sweep', 'Whisker Fine', 'Braided Lock', 'Mane Flow', 'Curled Tress', 'Undercoat'],
    variants: ['Flow', 'Taper', 'Layered'],
    builders: ['multi-bristle', 'ribbon', 'textured-ribbon', 'bevel-ribbon'],
    grains: ['fur', 'bristle', 'grass', 'solid'],
    modes: ['shaded', 'cutout'],
    sizeRange: [0.032, 0.14],
    opacityRange: [0.76, 1],
    taperRange: [0.18, 0.38],
    pressureSizeRange: [0.6, 0.94],
    pressureOpacityRange: [0.1, 0.38],
    bristleCountRange: [5, 12],
    bevelDepthRange: [0.12, 0.26],
    hueJitter: 0.03,
    lightnessJitter: 0.11,
    tags: ['hair', 'fur', 'feather', 'multi-bristle'],
    descTemplate: 'Multi-strand hair and feather ribbons tapered cleanly for character grooming.',
  },
  {
    packId: 'chains-fabrics',
    category: 'sculpt',
    targetCount: 32,
    cores: ['Steel Chain', 'Gold Link', 'Braided Rope', 'Running Stitch', 'Zipper Teeth', 'Beaded Strand', 'Brick Course', 'Lace Trim', 'Dragon Scale', 'Pleated Ribbon', 'Cable Knit', 'Hemline'],
    variants: ['Interlock', 'Woven', 'Heavy'],
    builders: ['chain-stamp', 'bevel-ribbon', 'tube', 'textured-ribbon'],
    grains: ['chain', 'stitch', 'brick', 'lace', 'scale', 'linen'],
    modes: ['shaded', 'cutout'],
    profiles: ['oval', 'star', 'square-bevel', 'triangle'],
    sizeRange: [0.055, 0.145],
    opacityRange: [0.92, 1],
    taperRange: [0, 0.06],
    pressureSizeRange: [0.05, 0.42],
    pressureOpacityRange: [0, 0.05],
    bevelDepthRange: [0.22, 0.56],
    chainRepeatRange: [0.55, 1.35],
    lightnessJitter: 0.07,
    tags: ['chain', 'stitch', 'fabric', 'scale', 'brick'],
    descTemplate: 'Tangent-aligned interlocking 3D chains, stitches, masonry, and woven trims.',
  },
  {
    packId: 'neon-scifi-fx',
    category: 'pattern',
    targetCount: 32,
    cores: ['Neon Pulse', 'Plasma Arc', 'Holo Scan', 'Stardust', 'Electric Trail', 'Prism Shift', 'Glitch Strip', 'Energy Beam', 'Laser Ribbon', 'Comet Flare', 'Cyber Wire', 'Quantum Spark'],
    variants: ['Hyper', 'Glow', 'Prism'],
    builders: ['tube', 'ribbon', 'scatter', 'bevel-ribbon', 'chain-stamp'],
    grains: ['solid', 'glitch', 'sparkle', 'airbrush'],
    modes: ['glow', 'glow', 'shadeless'],
    profiles: ['round', 'star', 'triangle', 'flat-extrude'],
    sizeRange: [0.028, 0.125],
    opacityRange: [0.68, 1],
    taperRange: [0.02, 0.24],
    pressureSizeRange: [0.15, 0.72],
    pressureOpacityRange: [0, 0.35],
    bevelDepthRange: [0.12, 0.35],
    chainRepeatRange: [0.7, 1.5],
    hueJitter: 0.12,
    gradients: ['#22d3ee', '#e879f9', '#fb7185', '#a3e635'],
    tags: ['neon', 'scifi', 'glow', 'hologram', 'glitch'],
    descTemplate: 'High-energy bloom brush with vivid gradient trails and chromatic variation.',
  },
  {
    packId: 'halftone-retro',
    category: 'pattern',
    targetCount: 30,
    cores: ['Comic Halftone', 'Stipple Dot', 'Newsprint', 'Risograph', 'Screenprint', 'Retro Dither', 'Ben-Day Dot', 'Woodtype', 'Grain Print', 'Duotone', 'Zine Stamp', 'Letterpress'],
    variants: ['Crisp', 'Vintage', 'Rough'],
    builders: ['textured-ribbon', 'scatter', 'bevel-ribbon', 'multi-bristle'],
    grains: ['halftone', 'dot', 'linen', 'woodcut', 'glitch'],
    modes: ['shadeless', 'shaded', 'cutout'],
    sizeRange: [0.055, 0.175],
    opacityRange: [0.68, 1],
    taperRange: [0.02, 0.14],
    pressureSizeRange: [0.22, 0.68],
    pressureOpacityRange: [0.1, 0.42],
    bristleCountRange: [3, 6],
    bevelDepthRange: [0.14, 0.3],
    hueJitter: 0.05,
    gradients: ['#fb923c', '#38bdf8'],
    tags: ['halftone', 'retro', 'print', 'stipple', 'risograph'],
    descTemplate: 'Tactile screenprint and halftone pattern brush built for bold graphic work.',
  },
  {
    packId: 'animated-fire-plasma',
    category: 'pattern',
    targetCount: 52,
    cores: ['Solar Flare', 'Campfire Tongue', 'Inferno Lash', 'Phoenix Plume', 'Magma Ribbon', 'Ember Whip', 'Brazier Flame', 'Plasma Arc', 'Ion Ribbon', 'Nebula Surge', 'Arcane Flame', 'Torch Trail', 'Reactor Core', 'Thermal Wisp'],
    variants: ['Live', 'Blaze', 'Surge', 'Pulse'],
    builders: ['textured-ribbon', 'ribbon', 'tube', 'volumetric-cluster', 'multi-bristle'],
    grains: ['fire-wisps', 'plasma-veil', 'smoke', 'airbrush'],
    modes: ['glow', 'glow', 'shadeless'],
    profiles: ['round', 'oval', 'star'],
    sizeRange: [0.055, 0.2],
    opacityRange: [0.76, 1],
    taperRange: [0.08, 0.28],
    pressureSizeRange: [0.35, 0.85],
    pressureOpacityRange: [0.1, 0.45],
    bristleCountRange: [3, 7],
    clusterPuffsRange: [3, 6],
    shaderFxList: ['fire', 'plasma', 'fire', 'pulse-glow'],
    shaderSpeedRange: [0.7, 2.4],
    hueJitter: 0.04,
    gradients: ['#fb923c', '#f43f5e', '#a855f7'],
    tags: ['animated', 'fire', 'plasma', 'shader', 'glow'],
    descTemplate: 'Live animated shader brush driven by uTime for flickering flames and plasma energy.',
  },
  {
    packId: 'animated-electric-comet',
    category: 'pattern',
    targetCount: 52,
    cores: ['Tesla Bolt', 'Storm Arc', 'Spark Whip', 'Railgun Trace', 'Comet Tail', 'Meteor Streak', 'Nova Trail', 'Prism Stream', 'Aurora Ribbon', 'Hyper Pulse', 'Chroma Wave', 'Mana Conduit', 'Starlight Comet', 'Static Lash'],
    variants: ['Bolt', 'Trail', 'Volt', 'Prism'],
    builders: ['ribbon', 'tube', 'harmony-web', 'textured-ribbon', 'bevel-ribbon'],
    grains: ['lightning-arc', 'glitch', 'solid', 'plasma-veil'],
    modes: ['glow', 'glow', 'shadeless'],
    profiles: ['round', 'triangle', 'star'],
    sizeRange: [0.032, 0.145],
    opacityRange: [0.78, 1],
    taperRange: [0.06, 0.3],
    pressureSizeRange: [0.25, 0.8],
    pressureOpacityRange: [0.05, 0.35],
    bevelDepthRange: [0.14, 0.36],
    webDensityRange: [0.25, 0.72],
    webReachRange: [0.3, 0.85],
    shaderFxList: ['electricity', 'comet', 'rainbow-wave', 'pulse-glow'],
    shaderSpeedRange: [0.8, 3.0],
    hueJitter: 0.08,
    gradients: ['#38bdf8', '#c084fc', '#fde047'],
    tags: ['animated', 'electricity', 'comet', 'rainbow', 'magic'],
    descTemplate: 'Animated high-voltage lightning, comet trails, and shifting spectral energy arcs.',
  },
  {
    packId: 'animated-water-shimmer',
    category: 'nature',
    targetCount: 52,
    cores: ['Lagoon Caustic', 'Tidal Ribbon', 'Cascade Stream', 'River Current', 'Dew Shimmer', 'Pearl Glint', 'Opal Ripple', 'Abyss Flow', 'Sunlit Wake', 'Brook Crest', 'Crystal Surf', 'Reef Gleam', 'Monsoon Drift', 'Glacier Melt'],
    variants: ['Flow', 'Glint', 'Ripple', 'Tide'],
    builders: ['textured-ribbon', 'volumetric-cluster', 'ribbon', 'tube', 'scatter'],
    grains: ['caustics', 'foam', 'watercolor', 'bubble', 'sparkle'],
    modes: ['shaded', 'glow', 'shadeless'],
    profiles: ['oval', 'round', 'flat-extrude'],
    sizeRange: [0.065, 0.22],
    opacityRange: [0.56, 0.96],
    taperRange: [0.08, 0.26],
    pressureSizeRange: [0.35, 0.82],
    pressureOpacityRange: [0.15, 0.55],
    clusterPuffsRange: [3, 6],
    shaderFxList: ['water-flow', 'shimmer', 'pulse-glow', 'water-flow'],
    shaderSpeedRange: [0.5, 1.9],
    hueJitter: 0.04,
    gradients: ['#22d3ee', '#bae6fd', '#67e8f9'],
    tags: ['animated', 'water', 'caustics', 'shimmer', 'nature'],
    descTemplate: 'Scrolling liquid caustic ripples and sparkling water glints animated in real time.',
  },
  {
    packId: 'hull-lowpoly-sculpt',
    category: 'sculpt',
    targetCount: 54,
    cores: ['Facet Prism', 'Crystal Shard', 'Diamond Core', 'Origami Hull', 'Loft Shell', 'Ridge Carve', 'Chiseled Spire', 'V-Channel Hull', 'Basalt Slab', 'Gemstone Rib', 'Polygon Spine', 'Armor Shell', 'Sculpt Wedge', 'Monolith Fold'],
    variants: ['Crisp', 'Carved', 'Bold', 'Smooth'],
    builders: ['hull-sculpt'],
    hullStyles: ['faceted', 'diamond', 'smooth', 'ribbon-hull'],
    grains: ['solid', 'concrete', 'metal-brush', 'marble-vein', 'terrazzo'],
    modes: ['shaded'],
    sizeRange: [0.055, 0.195],
    opacityRange: [0.94, 1],
    taperRange: [0.02, 0.2],
    pressureSizeRange: [0.15, 0.85],
    pressureOpacityRange: [0, 0.08],
    lightnessJitter: 0.06,
    tags: ['hull', 'lowpoly', 'diamond', 'sculpt', '3d'],
    descTemplate: 'Closed 3D sculpted hull with flat-shaded or smooth facets for crisp volumetric sketching.',
  },
  {
    packId: 'braids-ropes-cables',
    category: 'sculpt',
    targetCount: 54,
    cores: ['Hemp Rope', 'Twin Cable', 'Tri Braid', 'Crown Plait', 'Rigging Cord', 'Steel Hawser', 'Silk Twine', 'Wool Yarn', 'Coiled Wire', 'Sailor Knot', 'Bungee Braid', 'Vine Twist', 'Armor Conduit', 'Jewelry Twist'],
    variants: ['Tight', 'Loosely', 'Heavy', 'Fine'],
    builders: ['twisted-braid'],
    braidStrandsRange: [2, 4],
    braidTwistRange: [1.0, 5.2],
    grains: ['linen', 'knitted-wool', 'chain', 'metal-brush', 'solid'],
    modes: ['shaded'],
    sizeRange: [0.045, 0.165],
    opacityRange: [0.94, 1],
    taperRange: [0, 0.12],
    pressureSizeRange: [0.08, 0.58],
    pressureOpacityRange: [0, 0.05],
    lightnessJitter: 0.05,
    tags: ['braid', 'rope', 'cable', 'twist', '3d'],
    descTemplate: 'Helically intertwined multi-strand 3D braid built for ropes, cables, hair, and cords.',
  },
  {
    packId: 'architecture-molding',
    category: 'sculpt',
    targetCount: 54,
    cores: ['Crown Cornice', 'Steel I-Beam', 'Vault Arch', 'Pipe Flange', 'Stair Flight', 'Chevron Trim', 'Fascia Bar', 'Girder Rail', 'Column Rib', 'Gable Coping', 'Truss Flange', 'Balustrade', 'Parapet Cap', 'Bridge Deck'],
    variants: ['Civic', 'Gothic', 'Industrial', 'Sleek'],
    builders: ['architectural-extrude'],
    moldingProfiles: ['cornice', 'i-beam', 'arch', 'pipe-flange', 'stair-step', 'chevron'],
    grains: ['concrete', 'marble-vein', 'woodgrain', 'metal-brush', 'brick'],
    modes: ['shaded'],
    sizeRange: [0.06, 0.21],
    opacityRange: [0.95, 1],
    taperRange: [0, 0.04],
    pressureSizeRange: [0, 0.35],
    pressureOpacityRange: [0, 0.04],
    lightnessJitter: 0.05,
    tags: ['architecture', 'molding', 'cornice', 'extrude', '3d'],
    descTemplate: 'Architectural molding extrusion swept along a parallel-transport frame with closed caps.',
  },
  {
    packId: 'harmony-web-sketch',
    category: 'sketch',
    targetCount: 52,
    cores: ['Web Graphite', 'Chordal Pen', 'Gesture Mesh', 'Krita Sketch', 'Silky Lattice', 'Thread Ink', 'Cross Web', 'Nest Charcoal', 'Aura String', 'Scribble Net', 'Contour Web', 'Loose Loom', 'Whisper Thread', 'Tangle Wire'],
    variants: ['Delicate', 'Dense', 'Wild', 'Airy'],
    builders: ['harmony-web'],
    webDensityRange: [0.25, 0.95],
    webReachRange: [0.25, 1.15],
    grains: ['pencil', 'sumi-dry', 'mypaint-charcoal', 'hatch', 'crosshatch'],
    modes: ['shadeless', 'shaded'],
    sizeRange: [0.028, 0.12],
    opacityRange: [0.58, 0.94],
    taperRange: [0.06, 0.2],
    pressureSizeRange: [0.35, 0.85],
    pressureOpacityRange: [0.2, 0.62],
    lightnessJitter: 0.07,
    tags: ['harmony', 'web', 'sketch', 'chord', 'gesture'],
    descTemplate: 'Harmony-inspired sketch brush tying curve spans together with delicate organic cross-chords.',
  },
  {
    packId: 'mypaint-natural-media',
    category: 'paint',
    targetCount: 56,
    cores: ['Classic Dry', 'Knife Blend', 'Sumi Feibai', 'Charcoal Tooth', 'Feather Ink', 'Calligra Soft', 'Pigment Wash', 'Sable Drag', 'Bristle Smear', 'Gouache Scrub', 'Pastel Rub', 'Reed Stipple', 'Rigger Dry', 'Crayon Shade'],
    variants: ['Soft', 'Textured', 'Rich', 'Bold'],
    builders: ['textured-ribbon', 'multi-bristle', 'bevel-ribbon', 'harmony-web'],
    grains: ['mypaint-charcoal', 'sumi-dry', 'feather-barb', 'oil-bristle', 'watercolor', 'pastel'],
    modes: ['shaded', 'shadeless'],
    sizeRange: [0.048, 0.175],
    opacityRange: [0.55, 0.98],
    taperRange: [0.08, 0.28],
    pressureSizeRange: [0.45, 0.92],
    pressureOpacityRange: [0.22, 0.68],
    bristleCountRange: [4, 9],
    bevelDepthRange: [0.16, 0.42],
    webDensityRange: [0.2, 0.55],
    webReachRange: [0.25, 0.72],
    hueJitter: 0.03,
    lightnessJitter: 0.08,
    tags: ['mypaint', 'natural', 'charcoal', 'sumi', 'media'],
    descTemplate: 'Natural-media recipe honoring classic open-source charcoal, sumi, and bristle dynamics.',
  },
  {
    packId: 'textiles-knits-weaves',
    category: 'sculpt',
    targetCount: 52,
    cores: ['Cable Knit', 'Denim Seam', 'Tweed Herringbone', 'Wool Rib', 'Linen Hem', 'Canvas Binding', 'Quilt Stitch', 'Lace Scallop', 'Felt Trim', 'Selvedge Edge', 'Brocade Band', 'Corduroy Track', 'Jersey Loop', 'Flannel Weave'],
    variants: ['Chunky', 'Tailored', 'Soft', 'Trim'],
    builders: ['bevel-ribbon', 'twisted-braid', 'textured-ribbon', 'chain-stamp'],
    braidStrandsRange: [2, 3],
    braidTwistRange: [1.4, 3.6],
    grains: ['knitted-wool', 'denim-weave', 'herringbone', 'linen', 'lace', 'stitch'],
    modes: ['shaded', 'cutout'],
    sizeRange: [0.052, 0.165],
    opacityRange: [0.88, 1],
    taperRange: [0, 0.1],
    pressureSizeRange: [0.12, 0.58],
    pressureOpacityRange: [0, 0.12],
    bevelDepthRange: [0.18, 0.48],
    chainRepeatRange: [0.58, 1.15],
    lightnessJitter: 0.06,
    tags: ['textile', 'knit', 'denim', 'weave', 'fabric'],
    descTemplate: 'Tactile woven wool, denim twill, herringbone, and stitched trim for apparel and props.',
  },
  {
    packId: 'stone-wood-materials',
    category: 'paint',
    targetCount: 54,
    cores: ['Venetian Terrazzo', 'Carrara Marble', 'Oak Woodgrain', 'Board Concrete', 'Brushed Steel', 'Mosaic Tessera', 'Herring Parquet', 'Slate Course', 'Cedar Plank', 'Granite Chip', 'Travertine Band', 'Quarry Block', 'Brass Brush', 'Cobble Strip'],
    variants: ['Raw', 'Honed', 'Aged', 'Polished'],
    builders: ['bevel-ribbon', 'hull-sculpt', 'architectural-extrude', 'textured-ribbon'],
    hullStyles: ['faceted', 'ribbon-hull', 'smooth'],
    moldingProfiles: ['cornice', 'stair-step', 'chevron'],
    grains: ['terrazzo', 'woodgrain', 'marble-vein', 'concrete', 'metal-brush', 'mosaic-tile', 'herringbone', 'brick'],
    modes: ['shaded'],
    sizeRange: [0.068, 0.21],
    opacityRange: [0.92, 1],
    taperRange: [0, 0.1],
    pressureSizeRange: [0.08, 0.48],
    pressureOpacityRange: [0, 0.12],
    bevelDepthRange: [0.22, 0.56],
    lightnessJitter: 0.07,
    tags: ['stone', 'wood', 'metal', 'terrazzo', 'marble'],
    descTemplate: 'Architectural surface material brush pairing natural grains with beveled and extruded forms.',
  },
  {
    packId: 'scifi-circuit-tech',
    category: 'pattern',
    targetCount: 52,
    cores: ['Carbon Armor', 'PCB Bus', 'Motherboard Line', 'Cyber Conduit', 'Data Harness', 'Mech Trim', 'Reactor Rib', 'Hull Plate', 'Optic Braid', 'Logic Trace', 'Drone Fin', 'Titanium Seam', 'Servo Cable', 'Nanotube Grid'],
    variants: ['Mk1', 'Prime', 'Vector', 'Core'],
    builders: ['architectural-extrude', 'bevel-ribbon', 'twisted-braid', 'tube'],
    moldingProfiles: ['i-beam', 'pipe-flange', 'chevron'],
    braidStrandsRange: [2, 4],
    braidTwistRange: [1.8, 4.8],
    grains: ['carbon-fiber', 'circuit-trace', 'metal-brush', 'glitch', 'solid'],
    modes: ['shaded', 'glow', 'shadeless'],
    profiles: ['square-bevel', 'triangle', 'flat-extrude'],
    sizeRange: [0.036, 0.155],
    opacityRange: [0.84, 1],
    taperRange: [0, 0.08],
    pressureSizeRange: [0.05, 0.42],
    pressureOpacityRange: [0, 0.1],
    bevelDepthRange: [0.2, 0.5],
    shaderFxList: ['none', 'none', 'electricity', 'pulse-glow'],
    shaderSpeedRange: [0.8, 2.2],
    gradients: ['#38bdf8', '#22c55e'],
    tags: ['scifi', 'circuit', 'carbon', 'tech', 'mech'],
    descTemplate: 'Hard-surface sci-fi panel, PCB trace, and armored conduit brush with optional live pulses.',
  },
  {
    packId: 'cosmic-weather-particles',
    category: 'nature',
    targetCount: 56,
    cores: ['Star Chart', 'Frost Flake', 'Drift Feather', 'Nebula Cloud', 'Orbit Dust', 'Solstice Snow', 'Meteor Mist', 'Zodiac Web', 'Cirrus Veil', 'Aurora Flake', 'Astral Trail', 'Blizzard Gust', 'Quill Wisp', 'Stardust Drift'],
    variants: ['Scatter', 'Billow', 'Veil', 'Halo'],
    builders: ['scatter', 'volumetric-cluster', 'harmony-web', 'textured-ribbon'],
    grains: ['constellation', 'snowflake', 'sparkle', 'feather-barb', 'cloud', 'smoke', 'caustics'],
    modes: ['glow', 'cutout', 'shaded', 'shadeless'],
    sizeRange: [0.075, 0.24],
    opacityRange: [0.58, 1],
    taperRange: [0.06, 0.26],
    pressureSizeRange: [0.35, 0.85],
    pressureOpacityRange: [0.15, 0.52],
    clusterPuffsRange: [3, 6],
    webDensityRange: [0.3, 0.78],
    webReachRange: [0.4, 1.05],
    shaderFxList: ['none', 'shimmer', 'comet', 'rainbow-wave'],
    shaderSpeedRange: [0.4, 1.8],
    hueJitter: 0.08,
    lightnessJitter: 0.1,
    gradients: ['#818cf8', '#f0abfc', '#7dd3fc'],
    tags: ['cosmic', 'constellation', 'snowflake', 'particles', 'weather'],
    descTemplate: 'Celestial constellation stamps, crystalline snow, feathers, and drifting particle clusters.',
  },
];

function isContinuousBuilder(builder: BrushGeometryKind): boolean {
  return (
    builder === 'ribbon' ||
    builder === 'textured-ribbon' ||
    builder === 'tube' ||
    builder === 'multi-bristle' ||
    builder === 'bevel-ribbon' ||
    builder === 'hull-sculpt' ||
    builder === 'twisted-braid' ||
    builder === 'harmony-web' ||
    builder === 'architectural-extrude'
  );
}

function slugifyId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function lerp(a: number, b: number, t: number): number {
  return Math.round((a + (b - a) * t) * 1000) / 1000;
}

function pickContinuousGrain(
  grains: readonly GrainTextureId[],
  fallbackGrain: GrainTextureId,
  index: number,
): GrainTextureId {
  const continuous = grains.filter((g) => !isStampGrainTexture(g));
  if (continuous.length > 0) {
    return continuous[index % continuous.length];
  }
  return isStampGrainTexture(fallbackGrain) ? 'solid' : fallbackGrain;
}

export function buildPackBrushes(
  existingIds: ReadonlySet<string>,
  existingPackCounts: ReadonlyMap<BrushPackId, number>,
): BrushPreset[] {
  const usedIds = new Set<string>(existingIds);
  const result: BrushPreset[] = [];

  for (const recipe of PACK_RECIPES) {
    const alreadyInPack = existingPackCounts.get(recipe.packId) ?? 0;
    const needed = Math.max(0, recipe.targetCount - alreadyInPack);
    let created = 0;

    for (let i = 0; created < needed && i < recipe.cores.length * recipe.variants.length; i++) {
      const core = recipe.cores[i % recipe.cores.length];
      const variant = recipe.variants[Math.floor(i / recipe.cores.length) % recipe.variants.length];
      const name = `${core} ${variant}`;
      const baseId = `${slugifyId(recipe.packId.split('-')[0])}-${slugifyId(name)}`;
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId}-${suffix++}`;
      }
      usedIds.add(id);

      const u = needed > 1 ? created / (needed - 1) : 0.5;
      const frac = ((created * 7) % 11) / 10;
      const builder = recipe.builders[created % recipe.builders.length];
      const rawGrain = recipe.grains[(created + Math.floor(created / 2)) % recipe.grains.length];
      const grainTextureId = isContinuousBuilder(builder)
        ? pickContinuousGrain(recipe.grains, rawGrain, created)
        : rawGrain;
      const defaultMaterialMode = recipe.modes[created % recipe.modes.length];

      const preset: {
        -readonly [K in keyof BrushPreset]: BrushPreset[K];
      } = {
        id,
        name,
        category: recipe.category,
        packId: recipe.packId,
        tags: recipe.tags,
        builder,
        grainTextureId,
        defaultMaterialMode,
        defaultSize: lerp(recipe.sizeRange[0], recipe.sizeRange[1], frac),
        defaultOpacity: lerp(recipe.opacityRange[0], recipe.opacityRange[1], (u + frac) * 0.5),
        taperStart: lerp(recipe.taperRange[0], recipe.taperRange[1], frac * 0.8),
        taperEnd: lerp(recipe.taperRange[0], recipe.taperRange[1], Math.min(1, frac * 0.85 + 0.15)),
        pressureSizeInfluence: lerp(recipe.pressureSizeRange[0], recipe.pressureSizeRange[1], frac),
        pressureOpacityInfluence: lerp(
          recipe.pressureOpacityRange[0],
          recipe.pressureOpacityRange[1],
          (1 - frac * 0.6) % 1,
        ),
        isBuiltIn: true,
        description: recipe.descTemplate,
      };

      if (builder === 'tube') {
        const profiles = recipe.profiles ?? (['round', 'oval', 'square-bevel'] as const);
        preset.tubeProfile = profiles[created % profiles.length];
        preset.tubeSides =
          preset.tubeProfile === 'triangle'
            ? 9
            : preset.tubeProfile === 'star'
              ? 15
              : 8 + (created % 3) * 2;
      }

      if (recipe.nibAngles && (builder === 'ribbon' || builder === 'textured-ribbon' || builder === 'bevel-ribbon')) {
        const angle = recipe.nibAngles[created % recipe.nibAngles.length];
        if (angle !== undefined) preset.nibAngle = angle;
      }

      if (builder === 'multi-bristle') {
        const [bMin, bMax] = recipe.bristleCountRange ?? [4, 8];
        preset.bristleCount = Math.round(bMin + (bMax - bMin) * frac);
        preset.bristleSpread = lerp(0.85, 1.85, frac);
      }

      if (builder === 'bevel-ribbon') {
        const [dMin, dMax] = recipe.bevelDepthRange ?? [0.18, 0.52];
        preset.bevelDepth = lerp(dMin, dMax, frac);
      }

      if (builder === 'chain-stamp') {
        const [cMin, cMax] = recipe.chainRepeatRange ?? [0.6, 1.25];
        preset.chainRepeat = lerp(cMin, cMax, frac);
        preset.jitterScale = lerp(0.02, 0.12, frac);
        preset.jitterOffset = lerp(0, 0.08, frac);
      }

      if (builder === 'volumetric-cluster') {
        const [pMin, pMax] = recipe.clusterPuffsRange ?? [3, 6];
        preset.clusterPuffs = Math.round(pMin + (pMax - pMin) * frac);
        preset.spacing = lerp(0.58, 1.1, frac);
        preset.jitterScale = lerp(0.2, 0.48, frac);
        preset.jitterOffset = lerp(0.35, 0.72, frac);
      }

      if (builder === 'scatter') {
        preset.spacing = lerp(0.45, 1.15, frac);
        preset.jitterScale = lerp(0.18, 0.52, frac);
        preset.jitterRotation = Math.PI;
        preset.jitterOffset = lerp(0.25, 0.85, frac);
      }

      if (builder === 'hull-sculpt') {
        const styles = recipe.hullStyles ?? (['faceted', 'diamond', 'smooth', 'ribbon-hull'] as const);
        preset.hullStyle = styles[created % styles.length];
      }

      if (builder === 'twisted-braid') {
        const [sMin, sMax] = recipe.braidStrandsRange ?? [2, 4];
        const [tMin, tMax] = recipe.braidTwistRange ?? [1.0, 5.0];
        preset.braidStrands = Math.round(sMin + (sMax - sMin) * ((created % 3) / 2));
        preset.braidTwistRate = lerp(tMin, tMax, frac);
      }

      if (builder === 'harmony-web') {
        const [dMin, dMax] = recipe.webDensityRange ?? [0.25, 0.95];
        const [rMin, rMax] = recipe.webReachRange ?? [0.25, 1.15];
        preset.webDensity = lerp(dMin, dMax, frac);
        preset.webReach = lerp(rMin, rMax, (1 - frac * 0.7) % 1);
      }

      if (builder === 'architectural-extrude') {
        const profiles = recipe.moldingProfiles ?? (['cornice', 'i-beam', 'arch', 'pipe-flange', 'stair-step', 'chevron'] as const);
        preset.moldingProfile = profiles[created % profiles.length];
      }

      if (recipe.shaderFxList && recipe.shaderFxList.length > 0) {
        const fx = recipe.shaderFxList[created % recipe.shaderFxList.length];
        if (fx !== 'none') {
          preset.shaderFx = fx;
          const [spMin, spMax] = recipe.shaderSpeedRange ?? [0.6, 2.2];
          preset.shaderSpeed = lerp(spMin, spMax, frac);
        }
      }

      if (recipe.hueJitter && created % 3 === 0) {
        preset.hueJitter = recipe.hueJitter;
      }
      if (recipe.saturationJitter && created % 3 === 1) {
        preset.saturationJitter = recipe.saturationJitter;
      }
      if (recipe.lightnessJitter && created % 2 === 0) {
        preset.lightnessJitter = recipe.lightnessJitter;
      }
      if (recipe.gradients && created % 5 === 0) {
        preset.gradientEndColor = recipe.gradients[created % recipe.gradients.length];
      }

      result.push(Object.freeze(preset));
      created++;
    }
  }

  return result;
}
