import {
  BRUSH_CATEGORIES,
  BRUSH_GEOMETRY_KINDS,
  BRUSH_PACK_IDS,
  BRUSH_SHADER_FX_IDS,
  GRAIN_TEXTURE_IDS,
} from '../core/types';
import type { GuratAiToolName, ToolSafetyCategory } from './types';

export interface JsonSchemaNode {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: readonly (string | number)[];
  items?: JsonSchemaNode;
  properties?: Record<string, JsonSchemaNode>;
  required?: readonly string[];
  additionalProperties?: boolean | JsonSchemaNode;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export interface ToolParametersSchema {
  type: 'object';
  properties: Record<string, JsonSchemaNode>;
  required?: readonly string[];
  additionalProperties?: boolean;
}

export interface ToolJsonSchema {
  name: GuratAiToolName;
  description: string;
  parameters: ToolParametersSchema;
}

export interface GuratAiToolSpec {
  name: GuratAiToolName;
  category: ToolSafetyCategory;
  description: string;
  compactDescription: string;
  liveSupported: boolean;
  headlessSupported: boolean;
  headlessNote?: string;
  parameters: ToolParametersSchema;
  compactParameters: ToolParametersSchema;
}

const VEC3_SCHEMA: JsonSchemaNode = {
  type: 'array',
  description: '3D coordinates [x, y, z] in world units (+Y is up).',
  items: { type: 'number' },
  minItems: 3,
  maxItems: 3,
};

const VEC3_COMPACT: JsonSchemaNode = {
  type: 'array',
  items: { type: 'number' },
  minItems: 3,
  maxItems: 3,
};

const VEC2_SCHEMA: JsonSchemaNode = {
  type: 'array',
  description: '2D coordinates [u, v].',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
};

const VEC2_COMPACT: JsonSchemaNode = {
  type: 'array',
  items: { type: 'number' },
  minItems: 2,
  maxItems: 2,
};

const HEX_COLOR_SCHEMA: JsonSchemaNode = {
  type: 'string',
  description: 'Color as #RRGGBB hex.',
};

const HEX_COLOR_COMPACT: JsonSchemaNode = {
  type: 'string',
};

const MATERIAL_MODES = ['shaded', 'shadeless', 'glow', 'cutout', 'glass'] as const;
const PATTERN_TYPES = ['none', 'dot', 'line', 'cross', 'terrazzo', 'stippled'] as const;
const STUDIOS = ['draw', 'vector', 'pixel', 'comic'] as const;
const SHAPE_KINDS = [
  'line',
  'rectangle',
  'circle',
  'ellipse',
  'arc',
  'polygon',
  'star',
  'helix',
  'spiral',
] as const;
const PIXEL_TOOLS = [
  'smudge',
  'blur',
  'healing',
  'clone',
  'mixer',
  'eraser',
  'dodge',
  'burn',
  'sharpen',
  'sponge',
  'replace',
] as const;
const PRIMITIVE_KINDS = ['plane', 'sphere', 'cylinder', 'cube', 'cone', 'torus'] as const;
const SURFACE_TEXTURES = [
  'smooth',
  'watercolor',
  'sketchbook',
  'canvas-weave',
  'blueprint',
  'dot-grid',
] as const;
const GRID_MODES = [
  'cartesian',
  'isometric',
  'perspective-1pt',
  'perspective-2pt',
  'perspective-3pt',
] as const;
const CAMERA_PRESETS = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'fit'] as const;
const EXPORT_FORMATS = ['png', 'jpeg', 'webp', 'svg', 'obj', 'glb', 'ora', 'gurat'] as const;

export const GURAT_DRAWING_HANDBOOK = [
  'Gurat 3D and 2D Native Artwork Guide:',
  '- Coordinate system: right-handed Y-up (+Y up, +X right, +Z toward front camera). Default origin is [0, 0, 0]. Default camera sits around distance 10, fov 37.85.',
  '- Scale: 1 world unit works cleanly for props/characters of height 2 to 4 units. Keep strokes between 0.02 and 0.25 size for crisp linework.',
  '- Studios: draw (3D freehand/shapes/fills), vector (editable Bezier anchor paths), pixel (1024x1024 sparse tile painting on canvas planes), comic (multi-panel pages, balloons, captions, speedlines).',
  '- Depth layering: for layered 2D artwork on a plane, place background behind midground behind foreground along the plane normal, or create a CanvasPlaneData and target canvasId/layerId with normalized UV [0..1] points2d.',
  `- Brush packs (${BRUSH_PACK_IDS.length} built-in packs): call list_brushes to search by category (${BRUSH_CATEGORIES.join(', ')}), geometry (${BRUSH_GEOMETRY_KINDS.join(', ')}), or shaderFx (${BRUSH_SHADER_FX_IDS.join(', ')}).`,
  '- Batching: group multi-step edits with run_studio_batch (up to 20 steps) so the user gets one clean Undo step and minimal round-trips.',
  '- Exact draw_shapes fields (no "points" key): line requires start:[x,y,z] and end:[x,y,z]; rectangle requires center:[x,y,z], normal:[nx,ny,nz], width, height (plus optional createFill:true, fillColor); circle/polygon require center, normal, radius (and sides for polygon).',
  '- Custom paths and fills: use draw_strokes ({ strokes:[{ points:[[x,y,z],...], color, size }] }) for arbitrary polylines, create_fill_regions ({ regions:[{ points:[[x,y,z],...], color }] }) for arbitrary filled polygons, and manage_3d_guides for 3D primitives (cube, cylinder, sphere, cone, plane).',
  '- Orientation: horizontal floor lies on XZ plane with normal:[0,1,0] at y=0; back wall uses normal:[0,0,1]; side wall uses normal:[1,0,0]. Always invoke tools through structured tool calls and never print raw function-call text.',
  '- Visual inspection: when running live in a browser tab, call capture_viewport after drawing key masses to inspect silhouette, proportion, depth, and lighting, then refine.',
  '- Headless cloud mode: capture_viewport and WebGL exports return REQUIRES_LIVE_BROWSER; continue authoring native strokes, fills, guides, planes, lights, and SVG/.gurat exports.',
].join('\n');

const TOOL_SPECS: GuratAiToolSpec[] = [
  {
    name: 'get_gurat_capabilities',
    category: 'read',
    description:
      'Returns Gurat coordinate conventions, studio modes, brush pack list, command limits, and a concise 3D/2D composition handbook.',
    compactDescription: 'Return coordinates, studios, limits, and drawing handbook.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        includeBrushPacks: { type: 'boolean', description: 'Include all built-in brush pack IDs.' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        includeBrushPacks: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_scene',
    category: 'read',
    description:
      'Returns a structured summary of the active Gurat scene including bounding box, object counts, active studio/tool, groups, canvases, layers, guides, volumes, lights, camera, bookmarks, animation, and comic metadata with optional pagination.',
    compactDescription: 'Inspect scene counts, bounds, groups, canvases, guides, lights, camera.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: [
            'overview',
            'strokes',
            'fills',
            'groups',
            'canvases',
            'guides',
            'volumes',
            'assets',
            'lights',
            'bookmarks',
            'animation',
            'comic',
          ],
          description: 'Optional section to expand with detailed records.',
        },
        offset: { type: 'integer', minimum: 0, description: 'Pagination start index.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Pagination page size.' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        section: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'capture_viewport',
    category: 'read',
    description:
      'Captures a rendered WebGL viewport image (PNG/JPEG/WebP, maxWidth up to 1024) for visual inspection. Supports temporary camera overrides without modifying the user camera.',
    compactDescription: 'Capture viewport image for visual review (live browser only).',
    liveSupported: true,
    headlessSupported: false,
    headlessNote: 'Returns REQUIRES_LIVE_BROWSER when no browser tab is connected.',
    parameters: {
      type: 'object',
      properties: {
        maxWidth: { type: 'integer', minimum: 128, maximum: 1024, description: 'Output width cap.' },
        mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp'] },
        cameraOverride: {
          type: 'object',
          description: 'Temporary camera pose used only for this capture.',
          properties: {
            target: VEC3_SCHEMA,
            azimuth: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
            polar: { type: 'number', minimum: 0.01, maximum: Math.PI - 0.01 },
            distance: { type: 'number', minimum: 0.1, maximum: 500 },
            fov: { type: 'number', minimum: 5, maximum: 120 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        maxWidth: { type: 'integer', minimum: 128, maximum: 1024 },
        mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp'] },
        cameraOverride: { type: 'object' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_brushes',
    category: 'read',
    description:
      'Searches built-in brush packs and project custom brushes by keyword, category, geometry kind, pack ID, or shader FX.',
    compactDescription: 'Filter built-in and custom brushes.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive name or ID substring.' },
        category: { type: 'string', enum: BRUSH_CATEGORIES },
        packId: { type: 'string', enum: BRUSH_PACK_IDS },
        builder: { type: 'string', enum: BRUSH_GEOMETRY_KINDS },
        shaderFx: { type: 'string', enum: BRUSH_SHADER_FX_IDS },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string' },
        packId: { type: 'string' },
        builder: { type: 'string' },
        shaderFx: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_object_details',
    category: 'read',
    description:
      'Reads full coordinate and property records for up to 25 object IDs across strokes, fills, guides, canvases, volumes, assets, and lights.',
    compactDescription: 'Get details for up to 25 object IDs.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: {
          type: 'array',
          description: 'Object IDs to inspect (max 25).',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 25,
        },
        includePoints: { type: 'boolean', description: 'Include full point arrays for strokes.' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 25 },
        includePoints: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'configure_tool',
    category: 'mutate',
    description:
      'Updates active studio mode, brush preset, dimension mode (2d/3d), stroke size, material settings, mirror plane, radial symmetry, and default drawing plane.',
    compactDescription: 'Set studio, brush, size, material, mirror, radial symmetry.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        studio: { type: 'string', enum: STUDIOS },
        brushId: { type: 'string' },
        dimensionMode: { type: 'string', enum: ['2d', '3d'] },
        size: { type: 'number', minimum: 0.001, maximum: 5 },
        color: HEX_COLOR_SCHEMA,
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        materialMode: { type: 'string', enum: MATERIAL_MODES },
        pattern: { type: 'string', enum: PATTERN_TYPES },
        defaultPlaneMode: { type: 'string', enum: ['ground', 'view', 'xy', 'yz'] },
        mirror: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            axis: { type: 'string', enum: ['x', 'y', 'z'] },
            position: VEC3_SCHEMA,
            rotation: VEC3_SCHEMA,
          },
          additionalProperties: false,
        },
        radialSymmetry: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            axis: { type: 'string', enum: ['x', 'y', 'z'] },
            count: { type: 'integer', minimum: 2, maximum: 32 },
            origin: VEC3_SCHEMA,
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        studio: { type: 'string', enum: STUDIOS },
        brushId: { type: 'string' },
        dimensionMode: { type: 'string', enum: ['2d', '3d'] },
        size: { type: 'number' },
        color: HEX_COLOR_COMPACT,
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        materialMode: { type: 'string', enum: MATERIAL_MODES },
        pattern: { type: 'string', enum: PATTERN_TYPES },
        defaultPlaneMode: { type: 'string', enum: ['ground', 'view', 'xy', 'yz'] },
        mirror: { type: 'object' },
        radialSymmetry: { type: 'object' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'draw_strokes',
    category: 'mutate',
    description:
      'Creates a batch of 1 to 50 native StrokeData objects in 3D space or projected onto a 2D canvas plane via normalized UV points2d [0..1]. Supports smooth Catmull-Rom sampling, taper profiles, mirror/radial expansion, and brush/material overrides.',
    compactDescription: 'Draw 1-50 native 3D or 2D plane strokes.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['strokes'],
      properties: {
        groupId: { type: 'string', description: 'Default target group ID.' },
        canvasId: { type: 'string', description: 'Default target canvas ID for points2d.' },
        canvasLayerId: { type: 'string', description: 'Default target layer ID.' },
        frameIndex: { type: 'integer', minimum: 0, maximum: 10000, description: 'Animation frame index.' },
        applyMirror: { type: 'boolean', description: 'Expand using project mirror plane.' },
        applyRadial: { type: 'boolean', description: 'Expand using project radial symmetry.' },
        strokes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              points: {
                type: 'array',
                description: '3D world coordinates (2 to 512 points).',
                items: VEC3_SCHEMA,
                minItems: 2,
                maxItems: 512,
              },
              points2d: {
                type: 'array',
                description: '2D canvas UV coordinates [0..1] (requires canvasId).',
                items: VEC2_SCHEMA,
                minItems: 2,
                maxItems: 512,
              },
              brushId: { type: 'string' },
              dimensionMode: { type: 'string', enum: ['2d', '3d'] },
              size: { type: 'number', minimum: 0.001, maximum: 5 },
              color: HEX_COLOR_SCHEMA,
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              mode: { type: 'string', enum: MATERIAL_MODES },
              pattern: { type: 'string', enum: PATTERN_TYPES },
              gradientEndColor: HEX_COLOR_SCHEMA,
              smooth: { type: 'boolean' },
              closed: { type: 'boolean' },
              samplesPerSegment: { type: 'integer', minimum: 1, maximum: 16 },
              taperStart: { type: 'number', minimum: 0, maximum: 1 },
              taperEnd: { type: 'number', minimum: 0, maximum: 1 },
              basePressure: { type: 'number', minimum: 0.05, maximum: 1 },
              normal: VEC3_SCHEMA,
              groupId: { type: 'string' },
              canvasId: { type: 'string' },
              canvasLayerId: { type: 'string' },
              frameIndex: { type: 'integer', minimum: 0, maximum: 10000 },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['strokes'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        canvasLayerId: { type: 'string' },
        frameIndex: { type: 'integer', minimum: 0 },
        applyMirror: { type: 'boolean' },
        applyRadial: { type: 'boolean' },
        strokes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              points: { type: 'array', items: VEC3_COMPACT, minItems: 2, maxItems: 512 },
              points2d: { type: 'array', items: VEC2_COMPACT, minItems: 2, maxItems: 512 },
              brushId: { type: 'string' },
              size: { type: 'number' },
              color: HEX_COLOR_COMPACT,
              opacity: { type: 'number' },
              mode: { type: 'string', enum: MATERIAL_MODES },
              smooth: { type: 'boolean' },
              closed: { type: 'boolean' },
              taperStart: { type: 'number' },
              taperEnd: { type: 'number' },
              normal: VEC3_COMPACT,
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'draw_shapes',
    category: 'mutate',
    description:
      'Generates 1 to 50 geometric shapes (line, rectangle, circle, ellipse, arc, polygon, star, helix, spiral) in 3D space or on a canvas plane as native strokes and/or filled regions.',
    compactDescription:
      'Create 3D/2D shapes (never pass "points"): line uses start/end; rectangle uses center/normal/width/height; circle/polygon use center/normal/radius/sides.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['shapes'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        canvasLayerId: { type: 'string' },
        shapes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['kind'],
            properties: {
              kind: { type: 'string', enum: SHAPE_KINDS },
              center: VEC3_SCHEMA,
              start: VEC3_SCHEMA,
              end: VEC3_SCHEMA,
              normal: VEC3_SCHEMA,
              tangent: VEC3_SCHEMA,
              width: { type: 'number', minimum: 0.001, maximum: 10000 },
              height: { type: 'number', minimum: 0.001, maximum: 10000 },
              radius: { type: 'number', minimum: 0.001, maximum: 10000 },
              radiusX: { type: 'number', minimum: 0.001, maximum: 10000 },
              radiusY: { type: 'number', minimum: 0.001, maximum: 10000 },
              innerRadius: { type: 'number', minimum: 0, maximum: 10000 },
              sides: { type: 'integer', minimum: 3, maximum: 64 },
              segments: { type: 'integer', minimum: 2, maximum: 512 },
              startAngle: { type: 'number', minimum: -Math.PI * 64, maximum: Math.PI * 64 },
              endAngle: { type: 'number', minimum: -Math.PI * 64, maximum: Math.PI * 64 },
              turns: { type: 'number', minimum: 0.1, maximum: 32 },
              pitch: { type: 'number', minimum: -1000, maximum: 1000 },
              brushId: { type: 'string' },
              size: { type: 'number', minimum: 0.001, maximum: 5 },
              color: HEX_COLOR_SCHEMA,
              fillColor: HEX_COLOR_SCHEMA,
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              mode: { type: 'string', enum: MATERIAL_MODES },
              createFill: { type: 'boolean' },
              createStroke: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['shapes'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        canvasLayerId: { type: 'string' },
        shapes: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['kind'],
            properties: {
              kind: { type: 'string', enum: SHAPE_KINDS },
              center: VEC3_COMPACT,
              start: VEC3_COMPACT,
              end: VEC3_COMPACT,
              normal: VEC3_COMPACT,
              radius: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
              sides: { type: 'integer' },
              turns: { type: 'number' },
              color: HEX_COLOR_COMPACT,
              fillColor: HEX_COLOR_COMPACT,
              size: { type: 'number' },
              createFill: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'draw_vector_paths',
    category: 'mutate',
    description:
      'Creates or edits editable Vector Studio Bezier paths defined by anchor positions and optional handleIn/handleOut tangents.',
    compactDescription: 'Create editable Bezier vector anchor paths.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['paths'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        canvasLayerId: { type: 'string' },
        paths: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['anchors'],
            properties: {
              closed: { type: 'boolean' },
              brushId: { type: 'string' },
              size: { type: 'number', minimum: 0.001, maximum: 5 },
              color: HEX_COLOR_SCHEMA,
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              mode: { type: 'string', enum: MATERIAL_MODES },
              samplesPerSegment: { type: 'integer', minimum: 2, maximum: 32 },
              anchors: {
                type: 'array',
                minItems: 2,
                maxItems: 128,
                items: {
                  type: 'object',
                  required: ['position'],
                  properties: {
                    position: VEC3_SCHEMA,
                    handleIn: VEC3_SCHEMA,
                    handleOut: VEC3_SCHEMA,
                  },
                  additionalProperties: false,
                },
              },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['paths'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        paths: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['anchors'],
            properties: {
              closed: { type: 'boolean' },
              color: HEX_COLOR_COMPACT,
              size: { type: 'number' },
              anchors: { type: 'array', minItems: 2, maxItems: 128, items: { type: 'object' } },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_fill_regions',
    category: 'mutate',
    description:
      'Creates a batch of coplanar native FillPolygonData regions with contour polygons, optional cutout holes, material configuration, and group/canvas bindings.',
    compactDescription: 'Create coplanar filled polygon regions with optional holes.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['fills'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        canvasLayerId: { type: 'string' },
        fills: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['contour'],
            properties: {
              planeOrigin: VEC3_SCHEMA,
              planeNormal: VEC3_SCHEMA,
              planeTangent: VEC3_SCHEMA,
              contour: { type: 'array', items: VEC2_SCHEMA, minItems: 3, maxItems: 256 },
              holes: {
                type: 'array',
                items: { type: 'array', items: VEC2_SCHEMA, minItems: 3, maxItems: 128 },
                maxItems: 16,
              },
              color: HEX_COLOR_SCHEMA,
              opacity: { type: 'number', minimum: 0, maximum: 1 },
              mode: { type: 'string', enum: MATERIAL_MODES },
              pattern: { type: 'string', enum: PATTERN_TYPES },
              groupId: { type: 'string' },
              canvasId: { type: 'string' },
              canvasLayerId: { type: 'string' },
              frameIndex: { type: 'integer', minimum: 0, maximum: 10000 },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['fills'],
      properties: {
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        fills: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['contour'],
            properties: {
              planeOrigin: VEC3_COMPACT,
              planeNormal: VEC3_COMPACT,
              planeTangent: VEC3_COMPACT,
              contour: { type: 'array', items: VEC2_COMPACT, minItems: 3 },
              color: HEX_COLOR_COMPACT,
              opacity: { type: 'number' },
              mode: { type: 'string', enum: MATERIAL_MODES },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'paint_pixel_layer',
    category: 'mutate',
    description:
      'Paints sparse 32x32 tile dabs onto a canvas plane pixel layer in normalized UV [0..1] coordinates using native pixel tools.',
    compactDescription: 'Paint UV pixel dabs onto a canvas plane layer.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['canvasId', 'dabs'],
      properties: {
        canvasId: { type: 'string' },
        layerId: { type: 'string' },
        dabs: {
          type: 'array',
          minItems: 1,
          maxItems: 256,
          items: {
            type: 'object',
            required: ['u', 'v', 'rx'],
            properties: {
              tool: { type: 'string', enum: PIXEL_TOOLS },
              u: { type: 'number', minimum: 0, maximum: 1 },
              v: { type: 'number', minimum: 0, maximum: 1 },
              rx: { type: 'number', minimum: 0.001, maximum: 1 },
              ry: { type: 'number', minimum: 0.001, maximum: 1 },
              strength: { type: 'number', minimum: 0.01, maximum: 1 },
              color: HEX_COLOR_SCHEMA,
              alpha: { type: 'number', minimum: 0, maximum: 1 },
              alphaLocked: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['canvasId', 'dabs'],
      properties: {
        canvasId: { type: 'string' },
        layerId: { type: 'string' },
        dabs: {
          type: 'array',
          minItems: 1,
          maxItems: 256,
          items: {
            type: 'object',
            required: ['u', 'v', 'rx'],
            properties: {
              tool: { type: 'string', enum: PIXEL_TOOLS },
              u: { type: 'number', minimum: 0, maximum: 1 },
              v: { type: 'number', minimum: 0, maximum: 1 },
              rx: { type: 'number' },
              color: HEX_COLOR_COMPACT,
              alpha: { type: 'number' },
              strength: { type: 'number' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_custom_brush',
    category: 'mutate',
    description:
      'Registers a CustomBrushDefinition on the project and active brush registry with geometry kind, grain texture, taper, material, and optional shader FX.',
    compactDescription: 'Register a custom brush preset on the project.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['name', 'category', 'builder'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        category: { type: 'string', enum: BRUSH_CATEGORIES },
        builder: { type: 'string', enum: BRUSH_GEOMETRY_KINDS },
        grainTextureId: { type: 'string', enum: GRAIN_TEXTURE_IDS },
        defaultMaterialMode: { type: 'string', enum: MATERIAL_MODES },
        defaultSize: { type: 'number', minimum: 0.001, maximum: 5 },
        defaultOpacity: { type: 'number', minimum: 0.01, maximum: 1 },
        taperStart: { type: 'number', minimum: 0, maximum: 1 },
        taperEnd: { type: 'number', minimum: 0, maximum: 1 },
        shaderFx: { type: 'string', enum: BRUSH_SHADER_FX_IDS },
        shaderSpeed: { type: 'number', minimum: 0.05, maximum: 10 },
        gradientEndColor: HEX_COLOR_SCHEMA,
        packId: { type: 'string', enum: BRUSH_PACK_IDS },
        description: { type: 'string' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['name', 'category', 'builder'],
      properties: {
        name: { type: 'string' },
        category: { type: 'string', enum: BRUSH_CATEGORIES },
        builder: { type: 'string', enum: BRUSH_GEOMETRY_KINDS },
        grainTextureId: { type: 'string' },
        defaultSize: { type: 'number' },
        defaultOpacity: { type: 'number' },
        shaderFx: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_canvases_and_layers',
    category: 'mutate',
    description:
      'Creates, updates, deletes, or configures hinges on CanvasPlaneData planes, manages canvas layers (visibility, lock, opacity, blendMode), and creates/updates/deletes GroupData groups.',
    compactDescription: 'Manage canvas planes, layers, hinges, and groups.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'create_canvas',
            'update_canvas',
            'delete_canvas',
            'set_active_canvas',
            'add_layer',
            'update_layer',
            'delete_layer',
            'create_group',
            'update_group',
            'delete_group',
          ],
        },
        canvasId: { type: 'string' },
        layerId: { type: 'string' },
        groupId: { type: 'string' },
        name: { type: 'string' },
        position: VEC3_SCHEMA,
        rotation: VEC3_SCHEMA,
        scale: VEC3_SCHEMA,
        width: { type: 'number', minimum: 0.1, maximum: 1000 },
        height: { type: 'number', minimum: 0.1, maximum: 1000 },
        visible: { type: 'boolean' },
        locked: { type: 'boolean' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        blendMode: { type: 'string', enum: ['normal', 'multiply', 'screen'] },
        color: HEX_COLOR_SCHEMA,
        parentId: { type: 'string' },
        clipToBounds: { type: 'boolean' },
        hinge: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            pivot: VEC3_SCHEMA,
            axis: VEC3_SCHEMA,
            angle: { type: 'number', minimum: -Math.PI, maximum: Math.PI },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        canvasId: { type: 'string' },
        layerId: { type: 'string' },
        groupId: { type: 'string' },
        name: { type: 'string' },
        position: VEC3_COMPACT,
        rotation: VEC3_COMPACT,
        width: { type: 'number' },
        height: { type: 'number' },
        visible: { type: 'boolean' },
        opacity: { type: 'number' },
        color: HEX_COLOR_COMPACT,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_3d_guides',
    category: 'mutate',
    description:
      'Adds, updates, or deletes 3D primitive guides (plane, sphere, cylinder, cube, cone, torus), applies loft/revolve/bend operations, and toggles guide lock/isolation.',
    compactDescription: 'Manage 3D primitive guides, loft, revolve, bend, lock.',
    liveSupported: true,
    headlessSupported: true,
    headlessNote: 'Loft and revolve solvers require a live browser; primitive/meta edits work headless.',
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['add_primitive', 'update', 'delete', 'set_lock', 'set_isolate', 'loft', 'revolve', 'bend'],
        },
        guideId: { type: 'string' },
        name: { type: 'string' },
        primitiveKind: { type: 'string', enum: PRIMITIVE_KINDS },
        position: VEC3_SCHEMA,
        rotation: VEC3_SCHEMA,
        scale: VEC3_SCHEMA,
        visible: { type: 'boolean' },
        enabled: { type: 'boolean' },
        bendAngle: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
        bendAxis: { type: 'string', enum: ['x', 'y'] },
        strokeIds: { type: 'array', items: { type: 'string' }, maxItems: 25 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['add_primitive', 'update', 'delete', 'set_lock', 'set_isolate', 'loft', 'revolve', 'bend'],
        },
        guideId: { type: 'string' },
        name: { type: 'string' },
        primitiveKind: { type: 'string', enum: PRIMITIVE_KINDS },
        position: VEC3_COMPACT,
        rotation: VEC3_COMPACT,
        scale: VEC3_COMPACT,
        visible: { type: 'boolean' },
        enabled: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_volumes_and_assets',
    category: 'mutate',
    description:
      'Creates, updates, or deletes parametric ExtrudedVolumeData walls/rooms and places, transforms, or deletes AssetInstanceData furniture/lighting/vegetation items.',
    compactDescription: 'Manage extruded 3D volumes and starter asset instances.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'create_volume',
            'update_volume',
            'delete_volume',
            'place_asset',
            'update_asset',
            'delete_asset',
          ],
        },
        id: { type: 'string' },
        definitionId: { type: 'string' },
        name: { type: 'string' },
        groupId: { type: 'string' },
        contour: { type: 'array', items: VEC2_SCHEMA, minItems: 3, maxItems: 128 },
        planeOrigin: VEC3_SCHEMA,
        planeNormal: VEC3_SCHEMA,
        planeTangent: VEC3_SCHEMA,
        heightMeters: { type: 'number', minimum: 0.05, maximum: 1000 },
        wallThicknessMeters: { type: 'number', minimum: 0.01, maximum: 100 },
        color: HEX_COLOR_SCHEMA,
        position: VEC3_SCHEMA,
        rotation: VEC3_SCHEMA,
        scale: VEC3_SCHEMA,
        visible: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        id: { type: 'string' },
        definitionId: { type: 'string' },
        name: { type: 'string' },
        contour: { type: 'array', items: VEC2_COMPACT },
        heightMeters: { type: 'number' },
        wallThicknessMeters: { type: 'number' },
        color: HEX_COLOR_COMPACT,
        position: VEC3_COMPACT,
        rotation: VEC3_COMPACT,
        scale: VEC3_COMPACT,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_measurements_and_guides_2d',
    category: 'mutate',
    description:
      'Calibrates scene scale, manages DimensionAnnotationData callouts, configures 2D/perspective DrawingGuideConfig grids, and places stencil instances.',
    compactDescription: 'Manage scale, dimensions, perspective grids, and stencils.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['calibrate', 'add_annotation', 'delete_annotation', 'set_drawing_guides', 'add_stencil'],
        },
        id: { type: 'string' },
        metersPerWorldUnit: { type: 'number', minimum: 0.0001, maximum: 10000 },
        displayUnit: { type: 'string', enum: ['mm', 'cm', 'm'] },
        kind: { type: 'string', enum: ['linear', 'chain', 'area'] },
        points: { type: 'array', items: VEC3_SCHEMA, minItems: 2, maxItems: 32 },
        customLabel: { type: 'string' },
        gridVisible: { type: 'boolean' },
        assistedDrawing: { type: 'boolean' },
        gridMode: { type: 'string', enum: GRID_MODES },
        gridSpacing: { type: 'number', minimum: 0.05, maximum: 1000 },
        gridColor: HEX_COLOR_SCHEMA,
        stencilId: { type: 'string' },
        name: { type: 'string' },
        position: VEC3_SCHEMA,
        rotation: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
        scale: { type: 'number', minimum: 0.05, maximum: 1000 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        id: { type: 'string' },
        displayUnit: { type: 'string', enum: ['mm', 'cm', 'm'] },
        gridVisible: { type: 'boolean' },
        gridMode: { type: 'string', enum: GRID_MODES },
        gridSpacing: { type: 'number' },
        points: { type: 'array', items: VEC3_COMPACT },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'transform_objects',
    category: 'mutate',
    description:
      'Translates, rotates, scales, duplicates, restyles, reassigns group/canvas/frame, or deletes up to 25 objects by ID.',
    compactDescription: 'Transform, restyle, duplicate, move, or delete up to 25 IDs.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 25 },
        delete: { type: 'boolean' },
        duplicate: { type: 'boolean' },
        translate: VEC3_SCHEMA,
        rotate: VEC3_SCHEMA,
        scale: VEC3_SCHEMA,
        color: HEX_COLOR_SCHEMA,
        brushId: { type: 'string' },
        size: { type: 'number', minimum: 0.001, maximum: 5 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        mode: { type: 'string', enum: MATERIAL_MODES },
        groupId: { type: 'string' },
        canvasId: { type: 'string' },
        frameIndex: { type: 'integer', minimum: 0, maximum: 10000 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 25 },
        delete: { type: 'boolean' },
        duplicate: { type: 'boolean' },
        translate: VEC3_COMPACT,
        rotate: VEC3_COMPACT,
        scale: VEC3_COMPACT,
        color: HEX_COLOR_COMPACT,
        brushId: { type: 'string' },
        size: { type: 'number' },
        opacity: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'apply_group_modifiers',
    category: 'mutate',
    description:
      'Sets visibility, lock, opacity, parent hierarchy, line boil, build-on draw progress, and outline modifiers on a GroupData.',
    compactDescription: 'Configure group hierarchy, opacity, boil, build-on, outline.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['groupId'],
      properties: {
        groupId: { type: 'string' },
        visible: { type: 'boolean' },
        locked: { type: 'boolean' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        parentId: { type: 'string' },
        boilEnabled: { type: 'boolean' },
        boilAmplitude: { type: 'number', minimum: 0, maximum: 1 },
        boilSpeed: { type: 'number', minimum: 0.1, maximum: 24 },
        buildOnEnabled: { type: 'boolean' },
        buildOnProgress: { type: 'number', minimum: 0, maximum: 1 },
        outlineEnabled: { type: 'boolean' },
        outlineWidth: { type: 'number', minimum: 0, maximum: 1 },
        outlineColor: HEX_COLOR_SCHEMA,
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['groupId'],
      properties: {
        groupId: { type: 'string' },
        visible: { type: 'boolean' },
        opacity: { type: 'number' },
        boilEnabled: { type: 'boolean' },
        buildOnEnabled: { type: 'boolean' },
        buildOnProgress: { type: 'number' },
        outlineEnabled: { type: 'boolean' },
        outlineColor: HEX_COLOR_COMPACT,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'undo_redo',
    category: 'mutate',
    description: 'Runs undo or redo for 1 to 20 steps on history.',
    compactDescription: 'Undo or redo N steps.',
    liveSupported: true,
    headlessSupported: true,
    headlessNote: 'Headless mode supports limited snapshot undo/redo.',
    parameters: {
      type: 'object',
      required: ['direction'],
      properties: {
        direction: { type: 'string', enum: ['undo', 'redo'] },
        steps: { type: 'integer', minimum: 1, maximum: 20 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['direction'],
      properties: {
        direction: { type: 'string', enum: ['undo', 'redo'] },
        steps: { type: 'integer', minimum: 1, maximum: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'set_camera',
    category: 'mutate',
    description:
      'Sets camera target, azimuth, polar, distance, fov, projection mode, or applies a view preset (front, back, left, right, top, bottom, iso, fit).',
    compactDescription: 'Position camera pose, projection, or view preset.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: CAMERA_PRESETS },
        target: VEC3_SCHEMA,
        azimuth: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
        polar: { type: 'number', minimum: 0.01, maximum: Math.PI - 0.01 },
        distance: { type: 'number', minimum: 0.2, maximum: 500 },
        fov: { type: 'number', minimum: 5, maximum: 120 },
        projection: { type: 'string', enum: ['perspective', 'orthographic'] },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: CAMERA_PRESETS },
        target: VEC3_COMPACT,
        azimuth: { type: 'number' },
        polar: { type: 'number' },
        distance: { type: 'number' },
        fov: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_bookmarks',
    category: 'mutate',
    description: 'Creates, updates, activates, or deletes camera bookmarks.',
    compactDescription: 'Create, update, jump to, or delete camera bookmarks.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'goto', 'delete'] },
        bookmarkId: { type: 'string' },
        name: { type: 'string' },
        transitionMs: { type: 'integer', minimum: 0, maximum: 10000 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        bookmarkId: { type: 'string' },
        name: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'set_environment_and_lights',
    category: 'mutate',
    description:
      'Configures environment preset, background color, grid, surface texture, sun/moon lighting, shadows, toon shading, bloom, DoF, pixelate, and adds/updates/deletes point or spot SceneLightData lamps.',
    compactDescription: 'Configure environment, post-FX, and point/spot scene lights.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        presetId: { type: 'string' },
        backgroundColor: HEX_COLOR_SCHEMA,
        showGrid: { type: 'boolean' },
        gridOpacity: { type: 'number', minimum: 0, maximum: 1 },
        lightAzimuth: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
        lightElevation: { type: 'number', minimum: -Math.PI / 2, maximum: Math.PI / 2 },
        shadowsEnabled: { type: 'boolean' },
        sunMode: { type: 'string', enum: ['sun', 'moon'] },
        toonShading: { type: 'boolean' },
        bloomEnabled: { type: 'boolean' },
        bloomStrength: { type: 'number', minimum: 0, maximum: 3 },
        paperGrainEnabled: { type: 'boolean' },
        paperGrainIntensity: { type: 'number', minimum: 0, maximum: 1 },
        surfaceTexture: { type: 'string', enum: SURFACE_TEXTURES },
        dofEnabled: { type: 'boolean' },
        pixelateEnabled: { type: 'boolean' },
        pixelateSize: { type: 'number', minimum: 1, maximum: 32 },
        lightAction: { type: 'string', enum: ['add', 'update', 'delete'] },
        lightId: { type: 'string' },
        lightName: { type: 'string' },
        lightKind: { type: 'string', enum: ['point', 'spot'] },
        lightPosition: VEC3_SCHEMA,
        lightTarget: VEC3_SCHEMA,
        lightColor: HEX_COLOR_SCHEMA,
        lightIntensity: { type: 'number', minimum: 0, maximum: 50 },
        lightDistance: { type: 'number', minimum: 0.1, maximum: 200 },
        lightVisible: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        backgroundColor: HEX_COLOR_COMPACT,
        showGrid: { type: 'boolean' },
        sunMode: { type: 'string', enum: ['sun', 'moon'] },
        lightAzimuth: { type: 'number', minimum: -Math.PI * 4, maximum: Math.PI * 4 },
        lightElevation: { type: 'number', minimum: -Math.PI / 2, maximum: Math.PI / 2 },
        toonShading: { type: 'boolean' },
        bloomEnabled: { type: 'boolean' },
        surfaceTexture: { type: 'string', enum: SURFACE_TEXTURES },
        lightAction: { type: 'string', enum: ['add', 'update', 'delete'] },
        lightId: { type: 'string' },
        lightKind: { type: 'string', enum: ['point', 'spot'] },
        lightPosition: VEC3_COMPACT,
        lightColor: HEX_COLOR_COMPACT,
        lightIntensity: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_animation',
    category: 'mutate',
    description:
      'Configures timeline playback (enabled, fps, frameCount, currentFrame, loop, onion skin, frame holds) and adds/removes group motion keyframes.',
    compactDescription: 'Configure animation timeline and group motion keyframes.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        fps: { type: 'integer', enum: [6, 12, 24] },
        frameCount: { type: 'integer', minimum: 1, maximum: 600 },
        currentFrame: { type: 'integer', minimum: 0, maximum: 600 },
        loop: { type: 'boolean' },
        onionSkinEnabled: { type: 'boolean' },
        onionSkinOpacity: { type: 'number', minimum: 0, maximum: 1 },
        groupId: { type: 'string' },
        keyframeAction: { type: 'string', enum: ['upsert', 'delete'] },
        keyframeFrame: { type: 'integer', minimum: 0, maximum: 600 },
        position: VEC3_SCHEMA,
        rotation: VEC3_SCHEMA,
        scale: VEC3_SCHEMA,
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        easing: { type: 'string', enum: ['linear', 'ease-in-out', 'ease-in', 'ease-out', 'step'] },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        fps: { type: 'integer', enum: [6, 12, 24] },
        frameCount: { type: 'integer' },
        currentFrame: { type: 'integer' },
        groupId: { type: 'string' },
        keyframeAction: { type: 'string', enum: ['upsert', 'delete'] },
        keyframeFrame: { type: 'integer' },
        position: VEC3_COMPACT,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_storyboard_and_audio',
    category: 'mutate',
    description: 'Adds, updates, or deletes storyboard shots and audio marker cues.',
    compactDescription: 'Manage storyboard shots and audio timeline markers.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['add_shot', 'update_shot', 'delete_shot', 'add_marker', 'delete_marker'],
        },
        id: { type: 'string' },
        name: { type: 'string' },
        bookmarkId: { type: 'string' },
        startFrame: { type: 'integer', minimum: 0, maximum: 600 },
        endFrame: { type: 'integer', minimum: 0, maximum: 600 },
        transition: { type: 'string', enum: ['cut', 'camera-move'] },
        notes: { type: 'string' },
        frame: { type: 'integer', minimum: 0, maximum: 600 },
        label: { type: 'string' },
        color: HEX_COLOR_SCHEMA,
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        id: { type: 'string' },
        name: { type: 'string' },
        startFrame: { type: 'integer' },
        endFrame: { type: 'integer' },
        frame: { type: 'integer' },
        label: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_comic',
    category: 'mutate',
    description:
      'Creates or edits ComicDocument pages, panels (with camera/frame bindings), speech balloons, captions, SFX, and tone/speedline overlays.',
    compactDescription: 'Manage comic pages, panels, balloons, and captions.',
    liveSupported: true,
    headlessSupported: true,
    headlessNote: 'Panel bitmap rendering requires a live browser; layout/metadata edits work headless.',
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['init', 'add_page', 'add_panel', 'update_panel', 'add_decoration', 'render_panel'],
        },
        pageId: { type: 'string' },
        panelId: { type: 'string' },
        text: { type: 'string' },
        decorationKind: { type: 'string', enum: ['text', 'balloon', 'sfx', 'tone', 'speedlines'] },
        bookmarkId: { type: 'string' },
        frameIndex: { type: 'integer', minimum: 0, maximum: 600 },
        rect: {
          type: 'array',
          description: 'Normalized panel or decoration rect [x, y, w, h].',
          items: { type: 'number', minimum: 0, maximum: 1 },
          minItems: 4,
          maxItems: 4,
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        pageId: { type: 'string' },
        panelId: { type: 'string' },
        text: { type: 'string' },
        decorationKind: { type: 'string' },
        rect: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'manage_projects',
    category: 'project',
    description:
      'Lists cloud projects, creates a new blank or template project, opens/switches projects, saves to cloud, or renames the active project.',
    compactDescription: 'List, create, open, save, or rename projects.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list_cloud', 'create', 'open', 'save', 'rename'] },
        projectId: { type: 'string' },
        name: { type: 'string' },
        templateId: { type: 'string' },
        target: { type: 'string', enum: ['active', 'cloud'] },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string' },
        projectId: { type: 'string' },
        name: { type: 'string' },
        templateId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_artwork',
    category: 'export',
    description:
      'Exports the artwork as PNG, JPEG, WebP, SVG, OBJ, GLB, ORA, or .gurat JSON. Headless cloud mode supports .gurat and pure SVG; WebGL exports return REQUIRES_LIVE_BROWSER.',
    compactDescription: 'Export artwork (gurat/svg headless; raster/obj/glb/ora live).',
    liveSupported: true,
    headlessSupported: true,
    headlessNote: 'Supports gurat and pure SVG headless; raster, OBJ, GLB, and ORA require live browser.',
    parameters: {
      type: 'object',
      required: ['format'],
      properties: {
        format: { type: 'string', enum: EXPORT_FORMATS },
        width: { type: 'integer', minimum: 64, maximum: 4096 },
        height: { type: 'integer', minimum: 64, maximum: 4096 },
        transparent: { type: 'boolean' },
        quality: { type: 'number', minimum: 0.1, maximum: 1 },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['format'],
      properties: {
        format: { type: 'string', enum: EXPORT_FORMATS },
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'run_studio_batch',
    category: 'mutate',
    description:
      'Runs 1 to 20 studio tool calls sequentially inside a single round-trip and one atomic Undo transaction. Nested run_studio_batch calls are forbidden.',
    compactDescription: 'Run 1-20 tools atomically as one Undo transaction.',
    liveSupported: true,
    headlessSupported: true,
    parameters: {
      type: 'object',
      required: ['steps'],
      properties: {
        label: { type: 'string', description: 'Short label shown in Undo history.' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            required: ['tool'],
            properties: {
              tool: { type: 'string', description: 'Any Gurat tool name except run_studio_batch.' },
              args: { type: 'object', additionalProperties: true },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    compactParameters: {
      type: 'object',
      required: ['steps'],
      properties: {
        label: { type: 'string' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            required: ['tool'],
            properties: {
              tool: { type: 'string' },
              args: { type: 'object' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
];

export const GURAT_AI_TOOLS: readonly GuratAiToolSpec[] = Object.freeze(TOOL_SPECS);

const TOOL_SPEC_MAP = new Map<string, GuratAiToolSpec>(
  GURAT_AI_TOOLS.map((spec) => [spec.name, spec]),
);

export function getToolSpec(name: string): GuratAiToolSpec | undefined {
  return TOOL_SPEC_MAP.get(name);
}

export function getToolDefinitions(mode: 'full' | 'compact'): ToolJsonSchema[] {
  return GURAT_AI_TOOLS.map((spec) => ({
    name: spec.name,
    description: mode === 'compact' ? spec.compactDescription : spec.description,
    parameters: mode === 'compact' ? spec.compactParameters : spec.parameters,
  }));
}
