import { describe, expect, it } from 'vitest';
import type { CanvasPlaneData, Vec3 } from '../../../src/engine/core/types';
import {
  MAX_PIXEL_DABS_TOTAL_PIXELS,
  PLANE_PAINT_SIZE,
  PLANE_TILE_SIZE,
  paintDabsOnPlaneRecord,
  validPlanePaint,
} from '../../../src/engine/pixel/PlanePaintRecord';
import {
  GURAT_AI_TOOL_NAMES,
  type GuratAiToolName,
} from '../../../src/engine/ai/types';
import {
  GURAT_AI_TOOLS,
  GURAT_DRAWING_HANDBOOK,
  getToolDefinitions,
  getToolSpec,
} from '../../../src/engine/ai/toolCatalog';
import {
  AI_LIMITS,
  isFiniteVec3,
  isValidHexColor,
  validateToolArgs,
} from '../../../src/engine/ai/validators';
import {
  buildStrokePointsWithTaper,
  generateShapePolyline,
  project2DToPlane,
  sampleSmoothPolyline,
} from '../../../src/engine/ai/geometryHelpers';

const EXPECTED_TOOLS: readonly GuratAiToolName[] = [
  'get_gurat_capabilities',
  'inspect_scene',
  'capture_viewport',
  'list_brushes',
  'get_object_details',
  'configure_tool',
  'draw_strokes',
  'draw_shapes',
  'extrude_shape',
  'add_house',
  'add_mountain_range',
  'add_tree',
  'draw_vector_paths',
  'create_fill_regions',
  'paint_pixel_layer',
  'create_custom_brush',
  'manage_canvases_and_layers',
  'manage_3d_guides',
  'manage_volumes_and_assets',
  'manage_measurements_and_guides_2d',
  'transform_objects',
  'apply_group_modifiers',
  'undo_redo',
  'set_camera',
  'fit_camera',
  'manage_bookmarks',
  'set_environment_and_lights',
  'manage_animation',
  'manage_storyboard_and_audio',
  'manage_comic',
  'manage_projects',
  'export_artwork',
  'run_studio_batch',
];

function expectVec3Close(actual: Vec3, expected: Vec3, eps = 1e-5): void {
  expect(Math.abs(actual[0] - expected[0])).toBeLessThanOrEqual(eps);
  expect(Math.abs(actual[1] - expected[1])).toBeLessThanOrEqual(eps);
  expect(Math.abs(actual[2] - expected[2])).toBeLessThanOrEqual(eps);
}

describe('Studio tool catalog', () => {
  it('registers all 33 unique tools matching GuratAiToolName', () => {
    expect(GURAT_AI_TOOL_NAMES).toHaveLength(33);
    expect(GURAT_AI_TOOLS).toHaveLength(33);
    const catalogNames = GURAT_AI_TOOLS.map((spec) => spec.name);
    expect(new Set(catalogNames).size).toBe(33);
    expect([...catalogNames].sort()).toEqual([...EXPECTED_TOOLS].sort());
    expect([...GURAT_AI_TOOL_NAMES].sort()).toEqual([...EXPECTED_TOOLS].sort());

    for (const name of EXPECTED_TOOLS) {
      expect(getToolSpec(name)?.name).toBe(name);
    }
    expect(getToolSpec('nonexistent_tool')).toBeUndefined();
  });

  it('produces compact tool definitions strictly smaller than full definitions', () => {
    const full = getToolDefinitions('full');
    const compact = getToolDefinitions('compact');
    expect(full).toHaveLength(33);
    expect(compact).toHaveLength(33);
    const encoder = new TextEncoder();
    const fullBytes = encoder.encode(JSON.stringify(full)).byteLength;
    const compactBytes = encoder.encode(JSON.stringify(compact)).byteLength;
    expect(compactBytes).toBeLessThan(fullBytes);
  });

  it('contains zero em dashes in handbook and all tool descriptions', () => {
    const emDash = '\u2014';
    expect(GURAT_DRAWING_HANDBOOK.includes(emDash)).toBe(false);
    for (const spec of GURAT_AI_TOOLS) {
      expect(spec.description.includes(emDash), `${spec.name} full description`).toBe(false);
      expect(spec.compactDescription.includes(emDash), `${spec.name} compact description`).toBe(false);
      expect(JSON.stringify(spec.parameters).includes(emDash), `${spec.name} full schema`).toBe(false);
      expect(
        JSON.stringify(spec.compactParameters).includes(emDash),
        `${spec.name} compact schema`,
      ).toBe(false);
    }
  });
});

describe('Studio argument validators', () => {
  it('enforces exact AI_LIMITS constants', () => {
    expect(AI_LIMITS.MAX_STROKES_PER_CALL).toBe(50);
    expect(AI_LIMITS.MAX_POINTS_PER_STROKE).toBe(512);
    expect(AI_LIMITS.MAX_BATCH_STEPS).toBe(20);
    expect(AI_LIMITS.MAX_OBJECT_IDS).toBe(25);
  });

  it('validates strict #RRGGBB hex colors and finite Vec3 tuples', () => {
    expect(isValidHexColor('#000000')).toBe(true);
    expect(isValidHexColor('#1aBcEf')).toBe(true);
    expect(isValidHexColor('not-a-color')).toBe(false);
    expect(isValidHexColor('#fff')).toBe(false);
    expect(isValidHexColor('#12345678')).toBe(false);
    expect(isValidHexColor(123456)).toBe(false);

    expect(isFiniteVec3([0, 1.5, -2])).toBe(true);
    expect(isFiniteVec3([NaN, 0, 0])).toBe(false);
    expect(isFiniteVec3([0, Infinity, 0])).toBe(false);
    expect(isFiniteVec3([0, 0])).toBe(false);
  });

  it('validates draw_strokes boundaries, coordinates, and hex colors', () => {
    expect(
      validateToolArgs('draw_strokes', {
        strokes: [
          { points: [[0, 0, 0], [NaN, 1, 0]], color: '#ff0000' },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateToolArgs('draw_strokes', {
        strokes: [
          { points: [[0, 0, 0], [Infinity, 1, 0]], color: '#ff0000' },
        ],
      }).ok,
    ).toBe(false);

    const tooManyStrokes = Array.from({ length: 51 }, () => ({
      points: [
        [0, 0, 0],
        [1, 0, 0],
      ] as Vec3[],
    }));
    expect(validateToolArgs('draw_strokes', { strokes: tooManyStrokes }).ok).toBe(false);

    const tooManyPoints = Array.from({ length: 513 }, (_, i) => [i * 0.01, 0, 0] as Vec3);
    expect(
      validateToolArgs('draw_strokes', { strokes: [{ points: tooManyPoints }] }).ok,
    ).toBe(false);

    expect(
      validateToolArgs('draw_strokes', {
        strokes: [
          {
            points: [
              [0, 0, 0],
              [1, 1, 0],
            ],
            color: 'not-a-color',
          },
        ],
      }).ok,
    ).toBe(false);

    const validResult = validateToolArgs('draw_strokes', {
      canvasId: 'canvas-1',
      strokes: [
        {
          points: [
            [0, 0, 0],
            [1, 0.5, 0],
            [2, 0, 0],
          ],
          color: '#1e293b',
          brushId: 'technical-pen',
          size: 0.05,
        },
        {
          points2d: [
            [0.2, 0.2],
            [0.8, 0.8],
          ],
          color: '#3b82f6',
          opacity: 0.85,
        },
      ],
    });
    expect(validResult.ok).toBe(true);

    expect(
      validateToolArgs('draw_strokes', {
        strokes: [
          {
            points2d: [
              [0.1, 0.1],
              [0.9, 0.9],
            ],
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it('validates run_studio_batch max steps and rejects nested batches', () => {
    const tooManySteps = Array.from({ length: 21 }, () => ({
      tool: 'inspect_scene',
      args: {},
    }));
    expect(validateToolArgs('run_studio_batch', { steps: tooManySteps }).ok).toBe(false);

    expect(
      validateToolArgs('run_studio_batch', {
        steps: [
          {
            tool: 'run_studio_batch',
            args: { steps: [{ tool: 'inspect_scene', args: {} }] },
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateToolArgs('run_studio_batch', {
        steps: [
          { tool: 'inspect_scene', args: {} },
          {
            tool: 'draw_strokes',
            args: {
              strokes: [{ points: [[0, 0, 0], [1, 1, 0]], color: 'bad' }],
            },
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateToolArgs('run_studio_batch', {
        steps: [
          { tool: 'inspect_scene', args: {} },
          {
            tool: 'draw_strokes',
            args: {
              strokes: [{ points: [[0, 0, 0], [1, 1, 0]], color: '#112233' }],
            },
          },
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects more than 25 object IDs in get_object_details and transform_objects', () => {
    const ids26 = Array.from({ length: 26 }, (_, i) => `stroke-${i}`);
    expect(validateToolArgs('get_object_details', { ids: ids26 }).ok).toBe(false);
    expect(validateToolArgs('transform_objects', { ids: ids26, translate: [1, 0, 0] }).ok).toBe(false);
    expect(validateToolArgs('get_object_details', { ids: ids26.slice(0, 25) }).ok).toBe(true);
  });

  it('rejects invalid action enums on all action-based tools', () => {
    const actionTools: GuratAiToolName[] = [
      'manage_canvases_and_layers',
      'manage_3d_guides',
      'manage_volumes_and_assets',
      'manage_measurements_and_guides_2d',
      'manage_bookmarks',
      'manage_storyboard_and_audio',
      'manage_comic',
      'manage_projects',
    ];
    for (const tool of actionTools) {
      expect(validateToolArgs(tool, { action: 'bogus_action' }).ok, tool).toBe(false);
    }
  });

  it('enforces schema enums, numeric ranges, nested objects, and array caps across tools', () => {
    const invalidCases: Array<[GuratAiToolName, Record<string, unknown>]> = [
      ['inspect_scene', { section: 'invalid_section' }],
      ['capture_viewport', { mimeType: 'image/bmp' }],
      ['capture_viewport', { cameraOverride: { polar: 5 } }],
      ['capture_viewport', { cameraOverride: { azimuth: 100 } }],
      ['configure_tool', { dimensionMode: '4d' }],
      ['configure_tool', { materialMode: 'chrome' }],
      ['configure_tool', { pattern: 'checker' }],
      ['configure_tool', { defaultPlaneMode: 'diagonal' }],
      ['configure_tool', { mirror: { enabled: true, axis: 'w' } }],
      ['configure_tool', { mirror: { enabled: true, extra: 1 } }],
      ['configure_tool', { radialSymmetry: { count: 1 } }],
      ['configure_tool', { radialSymmetry: { origin: [20000, 0, 0] } }],
      ['draw_strokes', { strokes: [{ points: [[0, 0, 0], [1, 0, 0]], pattern: 'zigzag' }] }],
      ['draw_strokes', { strokes: [{ points: [[0, 0, 0], [1, 0, 0]], dimensionMode: '4d' }] }],
      ['draw_strokes', { strokes: [{ points: [[0, 0, 0], [1, 0, 0]], material: { color: '#ff0000' } }] }],
      ['draw_shapes', { shapes: [{ kind: 'circle', mode: 'metal' }] }],
      ['draw_shapes', { shapes: [{ kind: 'helix', pitch: 1e308, turns: 2 }] }],
      ['draw_shapes', { shapes: [{ kind: 'helix', pitch: 'steep' }] }],
      ['draw_shapes', { shapes: [{ kind: 'arc', startAngle: 1000 }] }],
      ['draw_vector_paths', { paths: [{ mode: 'metal', anchors: [{ position: [0, 0, 0] }, { position: [1, 0, 0] }] }] }],
      ['draw_vector_paths', { paths: [{ samplesPerSegment: 1, anchors: [{ position: [0, 0, 0] }, { position: [1, 0, 0] }] }] }],
      ['create_fill_regions', { fills: [{ contour: [[0, 0], [1, 0], [0, 1]], mode: 'metal' }] }],
      ['create_fill_regions', { fills: [{ contour: [[0, 0], [1, 0], [0, 1]], pattern: 'swirl' }] }],
      ['create_custom_brush', { name: 'Test', category: 'sketch', builder: 'tube', defaultMaterialMode: 'metal' }],
      ['create_custom_brush', { name: 'Test', category: 'sketch', builder: 'tube', packId: 'fake-pack' }],
      ['create_custom_brush', { name: 'Test', category: 'sketch', builder: 'tube', shaderSpeed: 99 }],
      ['manage_canvases_and_layers', { action: 'update_layer', blendMode: 'overlay' }],
      ['manage_canvases_and_layers', { action: 'update_canvas', hinge: { angle: 10 } }],
      ['manage_3d_guides', { action: 'bend', bendAxis: 'z' }],
      ['manage_3d_guides', { action: 'bend', bendAngle: 50 }],
      ['manage_3d_guides', { action: 'loft', strokeIds: Array.from({ length: 26 }, (_, i) => `s-${i}`) }],
      ['manage_volumes_and_assets', { action: 'create_volume', contour: [[0, 0], [1, 0]] }],
      ['manage_volumes_and_assets', { action: 'create_volume', heightMeters: 0.01 }],
      ['manage_volumes_and_assets', { action: 'create_volume', wallThicknessMeters: 500 }],
      ['manage_measurements_and_guides_2d', { action: 'calibrate', displayUnit: 'km' }],
      ['manage_measurements_and_guides_2d', { action: 'calibrate', metersPerWorldUnit: 0 }],
      ['manage_measurements_and_guides_2d', { action: 'add_annotation', kind: 'volume' }],
      ['manage_measurements_and_guides_2d', { action: 'add_annotation', points: [[0, 0, 0]] }],
      ['manage_measurements_and_guides_2d', { action: 'set_drawing_guides', gridMode: 'hex' }],
      ['manage_measurements_and_guides_2d', { action: 'set_drawing_guides', gridSpacing: 0.01 }],
      ['manage_measurements_and_guides_2d', { action: 'add_stencil', rotation: 50 }],
      ['manage_measurements_and_guides_2d', { action: 'add_stencil', scale: 5000 }],
      ['transform_objects', { ids: ['s-1'], mode: 'chrome' }],
      ['transform_objects', { ids: ['s-1'], frameIndex: -1 }],
      ['transform_objects', { ids: ['s-1'], frameIndex: 99999 }],
      ['apply_group_modifiers', { groupId: 'g-1', boilAmplitude: 2 }],
      ['apply_group_modifiers', { groupId: 'g-1', boilSpeed: 0 }],
      ['apply_group_modifiers', { groupId: 'g-1', buildOnProgress: 1.5 }],
      ['apply_group_modifiers', { groupId: 'g-1', outlineWidth: 3 }],
      ['set_camera', { projection: 'fisheye' }],
      ['set_camera', { polar: 0 }],
      ['set_camera', { azimuth: 50 }],
      ['manage_bookmarks', { action: 'create', transitionMs: 20000 }],
      ['set_environment_and_lights', { sunMode: 'mars' }],
      ['set_environment_and_lights', { surfaceTexture: 'marble' }],
      ['set_environment_and_lights', { lightAction: 'flash' }],
      ['set_environment_and_lights', { lightKind: 'area' }],
      ['set_environment_and_lights', { bloomStrength: 9 }],
      ['set_environment_and_lights', { paperGrainIntensity: 2 }],
      ['set_environment_and_lights', { pixelateSize: 64 }],
      ['set_environment_and_lights', { lightDistance: 500 }],
      ['set_environment_and_lights', { lightAzimuth: 50 }],
      ['set_environment_and_lights', { lightElevation: 5 }],
      ['manage_animation', { fps: 15 }],
      ['manage_animation', { frameCount: 999 }],
      ['manage_animation', { currentFrame: 999 }],
      ['manage_animation', { onionSkinOpacity: 2 }],
      ['manage_animation', { keyframeAction: 'clear' }],
      ['manage_animation', { keyframeFrame: 999 }],
      ['manage_animation', { easing: 'bounce' }],
      ['manage_storyboard_and_audio', { action: 'add_shot', transition: 'fade' }],
      ['manage_storyboard_and_audio', { action: 'add_shot', startFrame: 999 }],
      ['manage_storyboard_and_audio', { action: 'add_shot', endFrame: 999 }],
      ['manage_storyboard_and_audio', { action: 'add_marker', frame: 999 }],
      ['manage_comic', { action: 'add_decoration', decorationKind: 'sticker' }],
      ['manage_comic', { action: 'add_panel', frameIndex: 999 }],
      ['manage_comic', { action: 'add_panel', rect: [0, 0, 1.5, 0.5] }],
    ];
    for (const [tool, args] of invalidCases) {
      expect(
        validateToolArgs(tool, args).ok,
        `expected ${tool} with ${JSON.stringify(args)} to fail`,
      ).toBe(false);
    }
  });

  it('enforces paint_pixel_layer rx minimum and cumulative pixel budget', () => {
    expect(
      validateToolArgs('paint_pixel_layer', {
        canvasId: 'canvas-1',
        dabs: [{ u: 0.5, v: 0.5, rx: 0.0005 }],
      }).ok,
    ).toBe(false);

    const overBudget = validateToolArgs('paint_pixel_layer', {
      canvasId: 'canvas-1',
      dabs: [{ u: 0.5, v: 0.5, rx: 0.6, ry: 0.6 }],
    });
    expect(overBudget.ok).toBe(false);
    if (!overBudget.ok) {
      expect(overBudget.errorCode).toBe('PAYLOAD_TOO_LARGE');
    }

    expect(
      validateToolArgs('paint_pixel_layer', {
        canvasId: 'canvas-1',
        dabs: [{ u: 0.5, v: 0.5, rx: 0.02, ry: 0.02, color: '#ff0000' }],
      }).ok,
    ).toBe(true);
  });

  it('rejects prototype keys such as __proto__, constructor, prototype, and toString in object args', () => {
    const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}');
    expect(validateToolArgs('inspect_scene', protoPayload).ok).toBe(false);
    expect(
      validateToolArgs('configure_tool', JSON.parse('{"mirror":{"__proto__":{"x":1}}}')).ok,
    ).toBe(false);
    expect(
      validateToolArgs('configure_tool', { mirror: { toString: 'not-a-fn' } }).ok,
    ).toBe(false);
    expect(
      validateToolArgs('configure_tool', { constructor: 'bypass' }).ok,
    ).toBe(false);
    expect(
      validateToolArgs('configure_tool', { prototype: {} }).ok,
    ).toBe(false);
    expect(
      validateToolArgs('configure_tool', { toString: 123 }).ok,
    ).toBe(false);
    expect(
      validateToolArgs('run_studio_batch', {
        steps: [
          {
            tool: 'inspect_scene',
            args: JSON.parse('{"__proto__":{"polluted":true}}'),
          },
        ],
      }).ok,
    ).toBe(false);
  });
});

describe('Pure geometry helpers', () => {
  it('generates closed finite rings for circle, rectangle, polygon, and star, and 3D points for helix', () => {
    for (const spec of [
      { kind: 'circle' as const, center: [0, 1, 0] as Vec3, radius: 2, segments: 24 },
      { kind: 'rectangle' as const, center: [0, 0, 0] as Vec3, width: 3, height: 2 },
      { kind: 'polygon' as const, center: [1, 0, -1] as Vec3, radius: 1.5, sides: 6 },
      { kind: 'star' as const, center: [0, 0, 0] as Vec3, radius: 2, innerRadius: 0.8, sides: 5 },
    ]) {
      const pts = generateShapePolyline(spec);
      expect(pts.length).toBeGreaterThanOrEqual(4);
      for (const p of pts) {
        expect(isFiniteVec3(p)).toBe(true);
      }
      expectVec3Close(pts[0], pts[pts.length - 1]);
    }

    const helix = generateShapePolyline({
      kind: 'helix',
      center: [0, 0, 0],
      normal: [0, 1, 0],
      radius: 1,
      height: 3,
      turns: 2,
      segments: 32,
    });
    expect(helix.length).toBeGreaterThan(10);
    for (const p of helix) {
      expect(isFiniteVec3(p)).toBe(true);
    }
    expect(helix[helix.length - 1][1]).toBeGreaterThan(helix[0][1] + 2.5);

    const pitchHelix = generateShapePolyline({
      kind: 'helix',
      center: [0, 0, 0],
      normal: [0, 1, 0],
      radius: 1,
      pitch: 1.5,
      turns: 2,
      segments: 32,
    });
    expectVec3Close([0, pitchHelix[pitchHelix.length - 1][1], 0], [0, 3, 0]);

    const extremeHelix = generateShapePolyline({
      kind: 'helix',
      center: [0, 0, 0],
      normal: [0, 1, 0],
      radius: 1,
      pitch: 1e308,
      turns: 10,
      segments: 32,
    });
    for (const p of extremeHelix) {
      expect(isFiniteVec3(p)).toBe(true);
    }

    const ellipse = generateShapePolyline({
      kind: 'ellipse',
      center: [0, 0, 0],
      normal: [0, 0, 1],
      width: 4,
      height: 2,
      segments: 32,
    });
    const xs = ellipse.map((p) => p[0]);
    const ys = ellipse.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(4, 4);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2, 4);
  });

  it('samples smooth Catmull-Rom curves and builds tapered stroke points', () => {
    const sampled = sampleSmoothPolyline(
      [
        [0, 0, 0],
        [1, 1, 0],
        [2, 0, 0],
      ],
      4,
      false,
    );
    expect(sampled.length).toBe(9);
    for (const p of sampled) {
      expect(isFiniteVec3(p)).toBe(true);
    }

    const strokePoints = buildStrokePointsWithTaper(sampled, {
      normal: [0, 0, 1],
      basePressure: 0.8,
      taperStart: 0.2,
      taperEnd: 0.2,
    });
    expect(strokePoints).toHaveLength(sampled.length);
    expect(strokePoints[0].t).toBe(0);
    expect(strokePoints[strokePoints.length - 1].t).toBe(1);
    expect(strokePoints[0].pressure).toBeLessThan(strokePoints[4].pressure);
    expect(strokePoints[strokePoints.length - 1].pressure).toBeLessThan(strokePoints[4].pressure);
  });

  it('projects 2D UV coordinates onto a rotated and hinged canvas plane', () => {
    const plane: CanvasPlaneData = {
      id: 'canvas-1',
      name: 'Wall',
      visible: true,
      locked: false,
      position: [1, 2, 3],
      rotation: [0, Math.PI / 2, 0],
      scale: [1, 1, 1],
      width: 4,
      height: 2,
      clipToBounds: false,
      layers: [],
      activeLayerId: 'layer-1',
    };
    const center = project2DToPlane(0.5, 0.5, plane);
    expectVec3Close(center.position, [1, 2, 3]);
    expectVec3Close(center.normal, [1, 0, 0]);

    const hinged: CanvasPlaneData = {
      ...plane,
      rotation: [0, 0, 0],
      hinge: { enabled: true, pivot: [0, 0, 0], axis: [0, 1, 0], angle: Math.PI / 2 },
    };
    const hingedRight = project2DToPlane(1, 0.5, hinged);
    expectVec3Close(hingedRight.position, [1, 2, 1]);
    expectVec3Close(hingedRight.normal, [1, 0, 0]);
  });
});

describe('Headless PlanePaintRecord', () => {
  it('paints sparse tiles passing validPlanePaint with zero three or DOM imports', () => {
    expect(PLANE_PAINT_SIZE).toBe(1024);
    expect(PLANE_TILE_SIZE).toBe(32);

    const empty = paintDabsOnPlaneRecord(undefined, [
      {
        tool: 'replace',
        u: 0.5,
        v: 0.5,
        rx: 0.012,
        ry: 0.012,
        strength: 1,
        source: { color: [1, 0, 0], alpha: 1 },
        alphaLocked: true,
      },
    ]);
    expect(empty.tiles).toHaveLength(0);
    expect(validPlanePaint(empty)).toBe(true);

    const painted = paintDabsOnPlaneRecord(undefined, [
      {
        tool: 'replace',
        u: 0.5,
        v: 0.5,
        rx: 0.012,
        ry: 0.012,
        strength: 1,
        source: { color: [1, 0, 0], alpha: 1 },
        alphaLocked: false,
      },
    ]);
    expect(painted.tiles).toHaveLength(4);
    expect(validPlanePaint(painted)).toBe(true);

    const erased = paintDabsOnPlaneRecord(painted, [
      {
        tool: 'eraser',
        u: 0.5,
        v: 0.5,
        rx: 0.02,
        ry: 0.02,
        strength: 1,
        alphaLocked: false,
      },
    ]);
    expect(validPlanePaint(erased)).toBe(true);
    expect(erased.tiles.length).toBeLessThanOrEqual(painted.tiles.length);

    const repainted = paintDabsOnPlaneRecord(painted, [
      {
        tool: 'replace',
        u: 0.5,
        v: 0.5,
        rx: 0.015,
        ry: 0.015,
        strength: 1,
        source: { color: [0, 0, 1], alpha: 1 },
        alphaLocked: false,
      },
    ]);
    expect(validPlanePaint(repainted)).toBe(true);
    expect(repainted.tiles).toHaveLength(4);

    expect(MAX_PIXEL_DABS_TOTAL_PIXELS).toBe(250_000);
    expect(() =>
      paintDabsOnPlaneRecord(undefined, [
        {
          tool: 'replace',
          u: 0.5,
          v: 0.5,
          rx: 0.6,
          ry: 0.6,
          strength: 1,
          source: { color: [1, 0, 0], alpha: 1 },
          alphaLocked: false,
        },
      ]),
    ).toThrow(/budget/i);
  });

  it('keeps PlanePaintRecord and src/engine/ai/* free of three, DOM globals, and @/ aliases', () => {
    const rawSources = import.meta.glob(
      [
        '../../../src/engine/pixel/PlanePaintRecord.ts',
        '../../../src/engine/ai/types.ts',
        '../../../src/engine/ai/toolCatalog.ts',
        '../../../src/engine/ai/validators.ts',
        '../../../src/engine/ai/geometryHelpers.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;
    expect(Object.keys(rawSources)).toHaveLength(5);
    for (const [pathKey, source] of Object.entries(rawSources)) {
      expect(source, `${pathKey} must not import three`).not.toMatch(/from\s+['"]three['"]/);
      expect(
        source,
        `${pathKey} must not import BrushPresets (pulls three transitively)`,
      ).not.toMatch(/from\s+['"][^'"]*BrushPresets['"]/);
      expect(source, `${pathKey} must not use @/ aliases`).not.toMatch(/from\s+['"]@\//);
      expect(source, `${pathKey} must not reference window`).not.toMatch(/\bwindow\b/);
      expect(source, `${pathKey} must not reference document`).not.toMatch(/\bdocument\b/);
    }
  });
});
