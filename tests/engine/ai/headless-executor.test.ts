import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  type GuratProject,
  type Vec3,
} from '../../../src/engine/core/types';
import { validPlanePaint } from '../../../src/engine/pixel/PlanePaintRecord';
import { recoverPath } from '../../../src/engine/vector/VectorPath';
import { deserializeGuratProject } from '../../../src/storage/GuratSerializer';
import {
  EMPTY_PANEL_IMAGE_DATA_URL,
  MAX_HEADLESS_SERIALIZED_BYTES,
  cloneProjectData,
  createHeadlessProjectFromTemplate,
  parseHeadlessProjectJson,
  serializeHeadlessProject,
} from '../../../src/engine/ai/projectValidation';
import {
  createHeadlessExecutor,
  executeHeadlessTool,
  type HeadlessProjectCallbacks,
} from '../../../src/engine/ai/HeadlessProjectExecutor';

function expectVec3Close(actual: Vec3, expected: Vec3, eps = 1e-4): void {
  expect(Math.abs(actual[0] - expected[0])).toBeLessThanOrEqual(eps);
  expect(Math.abs(actual[1] - expected[1])).toBeLessThanOrEqual(eps);
  expect(Math.abs(actual[2] - expected[2])).toBeLessThanOrEqual(eps);
}

describe('projectValidation pure helpers', () => {
  it('enforces the 15 MB headless serialized cap and creates all 6 templates without three', () => {
    expect(MAX_HEADLESS_SERIALIZED_BYTES).toBe(15 * 1024 * 1024);

    const templateIds = [
      'blank-3d',
      'sketchbook-studio',
      'isometric-room',
      'shadow-box-stage',
      'cafe-4x6',
      'gurat-mascot-3d',
    ] as const;

    for (const templateId of templateIds) {
      const proj = createHeadlessProjectFromTemplate(`proj-${templateId}`, `Test ${templateId}`, templateId);
      const serialized = serializeHeadlessProject(proj);
      expect(serialized.ok, templateId).toBe(true);
      if (!serialized.ok) continue;
      const deserialized = deserializeGuratProject(serialized.json);
      expect(deserialized.ok, templateId).toBe(true);
      const reparsed = parseHeadlessProjectJson(serialized.json);
      expect(reparsed.ok, templateId).toBe(true);
    }

    const shadowBox = createHeadlessProjectFromTemplate('sb', 'Shadow', 'shadow-box-stage');
    expect(shadowBox.canvases).toHaveLength(2);
    expect(shadowBox.fills).toHaveLength(1);
    expect(shadowBox.fills[0].holes).toHaveLength(1);
    expect(shadowBox.strokes).toHaveLength(1);
    expect(shadowBox.lights).toHaveLength(1);

    const mascot = createHeadlessProjectFromTemplate('m', 'Mascot', 'gurat-mascot-3d');
    expect(mascot.strokes.length).toBeGreaterThan(0);
    expect(mascot.fills.length).toBeGreaterThan(0);

    const bad = parseHeadlessProjectJson('{"app":"other","schemaVersion":5}');
    expect(bad.ok).toBe(false);

    const oversized = createDefaultProject('big', 'Big');
    oversized.storyboardShots = [
      {
        id: 'shot-1',
        name: 'Huge',
        bookmarkId: null,
        startFrame: 0,
        endFrame: 10,
        transition: 'cut',
        notes: 'x'.repeat(MAX_HEADLESS_SERIALIZED_BYTES + 100),
      },
    ];
    expect(serializeHeadlessProject(oversized).ok).toBe(false);
  });
});

describe('HeadlessProjectExecutor', () => {
  it('draws 3D strokes, 2D plane UV strokes, and mirror symmetry expansion then inspects scene bbox', async () => {
    const initial = createHeadlessProjectFromTemplate('p1', 'Studio', 'isometric-room');
    const executor = createHeadlessExecutor(initial, { mode: 'cloud' });

    const caps = await executor.execute('get_gurat_capabilities', { includeBrushPacks: true });
    expect(caps.ok).toBe(true);
    expect(Array.isArray(caps.data?.brushPacks)).toBe(true);
    expect((caps.data?.brushPacks as unknown[]).length).toBe(32);

    const cfg = await executor.execute('configure_tool', {
      studio: 'draw',
      brushId: 'technical-pen',
      color: '#ff3366',
      size: 0.08,
      mirror: { enabled: true, axis: 'x', position: [0, 0, 0] },
    });
    expect(cfg.ok).toBe(true);

    const drawRes = await executor.execute('draw_strokes', {
      canvasId: 'canvas-1',
      applyMirror: true,
      strokes: [
        {
          points: [
            [1, 0, 0],
            [2, 1, 0],
            [3, 0.5, 1],
          ],
          smooth: true,
          samplesPerSegment: 3,
          taperStart: 0.15,
          taperEnd: 0.15,
        },
        {
          points2d: [
            [0.5, 0.5],
            [0.75, 0.75],
          ],
          color: '#00aaff',
        },
      ],
    });
    expect(drawRes.ok).toBe(true);
    // 2 input strokes * 2 mirror copies = 4 strokes
    expect(drawRes.diff?.createdIds).toHaveLength(4);

    const project = executor.getProject();
    expect(project.strokes).toHaveLength(4);
    expect(project.strokes[0].material.color).toBe('#ff3366');
    // Mirrored copy of first stroke reflects X across 0
    const mirroredFirst = project.strokes[1];
    expect(mirroredFirst.points[0].position[0]).toBeCloseTo(-1, 4);
    // 2D stroke center projected on canvas-1 (position [0, 2, -2.5], size 5x4)
    expectVec3Close(project.strokes[2].points[0].position, [0, 2, -2.5]);

    const inspect = await executor.execute('inspect_scene', { section: 'overview' });
    expect(inspect.ok).toBe(true);
    expect((inspect.data?.counts as Record<string, number>).strokes).toBe(4);
    const bbox = inspect.data?.boundingBox as { min: Vec3; max: Vec3 };
    expect(bbox).not.toBeNull();
    expect(bbox.min[0]).toBeCloseTo(-3, 2);
    expect(bbox.max[0]).toBeCloseTo(3, 2);

    const page = await executor.execute('inspect_scene', {
      section: 'strokes',
      offset: 0,
      limit: 2,
    });
    expect(page.ok).toBe(true);
    expect((page.data?.items as unknown[]).length).toBe(2);
    expect(page.data?.hasMore).toBe(true);

    const details = await executor.execute('get_object_details', {
      ids: [project.strokes[0].id],
      includePoints: true,
    });
    expect(details.ok).toBe(true);
    expect((details.data?.objects as unknown[]).length).toBe(1);
  });

  it('exercises all remaining authoring, management, animation, comic, and export tools cleanly', async () => {
    const base = createDefaultProject('all-tools', 'All Tools');
    const executor = createHeadlessExecutor(base, { mode: 'cloud' });

    // Custom brush + list_brushes finds built-in and custom
    const customBrush = await executor.execute('create_custom_brush', {
      name: 'Neon Sketch Ink',
      category: 'ink',
      builder: 'tube',
      grainTextureId: 'solid',
      defaultMaterialMode: 'glow',
      defaultSize: 0.08,
      defaultOpacity: 0.9,
      shaderFx: 'pulse-glow',
      shaderSpeed: 1.5,
      gradientEndColor: '#38bdf8',
    });
    expect(customBrush.ok).toBe(true);
    const customId = customBrush.diff!.createdIds![0];

    const brushList = await executor.execute('list_brushes', {
      query: 'Neon Sketch Ink',
    });
    expect(brushList.ok).toBe(true);
    const foundCustom = (brushList.data?.brushes as Array<{ id: string }>).some(
      (b) => b.id === customId,
    );
    expect(foundCustom).toBe(true);

    const builtInList = await executor.execute('list_brushes', {
      packId: 'technical-pens',
      limit: 10,
    });
    expect(builtInList.ok).toBe(true);
    expect((builtInList.data?.brushes as unknown[]).length).toBeGreaterThan(0);

    // Canvases, layers, groups
    const mkGroup = await executor.execute('manage_canvases_and_layers', {
      action: 'create_group',
      name: 'Foreground',
      color: '#22c55e',
    });
    expect(mkGroup.ok).toBe(true);
    const fgGroupId = mkGroup.diff!.createdIds![0];

    const mkCanvas = await executor.execute('manage_canvases_and_layers', {
      action: 'create_canvas',
      name: 'Paint Sheet',
      position: [0, 1, 0],
      width: 4,
      height: 3,
      hinge: { enabled: true, pivot: [-2, 0, 0], axis: [0, 1, 0], angle: 0.25 },
    });
    expect(mkCanvas.ok).toBe(true);
    const canvasId = mkCanvas.diff!.createdIds![0];

    const mkLayer = await executor.execute('manage_canvases_and_layers', {
      action: 'add_layer',
      canvasId,
      name: 'Color Wash',
      blendMode: 'multiply',
      opacity: 0.8,
    });
    expect(mkLayer.ok).toBe(true);
    const layerId = mkLayer.diff!.createdIds![0];

    // Paint pixel layer -> passes validPlanePaint
    const painted = await executor.execute('paint_pixel_layer', {
      canvasId,
      layerId,
      dabs: [
        { tool: 'replace', u: 0.5, v: 0.5, rx: 0.02, ry: 0.02, color: '#e11d48', alpha: 1, strength: 1 },
        { tool: 'dodge', u: 0.5, v: 0.5, rx: 0.01, ry: 0.01, strength: 0.5 },
      ],
    });
    expect(painted.ok).toBe(true);
    const targetCanvas = executor.getProject().canvases.find((c) => c.id === canvasId)!;
    const targetLayer = targetCanvas.layers.find((l) => l.id === layerId)!;
    expect(validPlanePaint(targetLayer.planePaint)).toBe(true);
    expect(targetLayer.planePaint!.tiles.length).toBeGreaterThan(0);

    // Shapes (with stroke + fill)
    const shapes = await executor.execute('draw_shapes', {
      groupId: fgGroupId,
      shapes: [
        {
          kind: 'circle',
          center: [0, 1.5, 0],
          radius: 1,
          segments: 16,
          color: '#1e293b',
          fillColor: '#93c5fd',
          createStroke: true,
          createFill: true,
        },
        {
          kind: 'star',
          center: [2, 1.5, 0],
          radius: 0.6,
          sides: 5,
          color: '#eab308',
        },
      ],
    });
    expect(shapes.ok).toBe(true);
    expect(executor.getProject().fills.length).toBeGreaterThanOrEqual(1);
    const shapeStrokeId = shapes.diff!.createdIds![0];

    // Vector Bezier paths
    const vec = await executor.execute('draw_vector_paths', {
      groupId: fgGroupId,
      paths: [
        {
          closed: true,
          color: '#7c3aed',
          size: 0.04,
          samplesPerSegment: 6,
          anchors: [
            { position: [0, 0, 0], handleOut: [0.5, 0.5, 0] },
            { position: [1, 0, 0], handleIn: [0.5, -0.5, 0] },
            { position: [0.5, 1, 0] },
          ],
        },
      ],
    });
    expect(vec.ok).toBe(true);
    const vecStroke = executor.getProject().strokes.find((s) => s.id === vec.diff!.createdIds![0])!;
    expect(vecStroke.points.some((p) => typeof p.vectorAnchor === 'string')).toBe(true);

    // Fill regions
    const fills = await executor.execute('create_fill_regions', {
      groupId: fgGroupId,
      fills: [
        {
          planeOrigin: [0, 0, -1],
          planeNormal: [0, 0, 1],
          planeTangent: [1, 0, 0],
          contour: [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ],
          holes: [
            [
              [-0.3, -0.3],
              [-0.3, 0.3],
              [0.3, 0.3],
              [0.3, -0.3],
            ],
          ],
          color: '#3b82f6',
          opacity: 0.75,
        },
      ],
    });
    expect(fills.ok).toBe(true);

    // 3D guides (primitive works; loft/revolve require live browser)
    const guide = await executor.execute('manage_3d_guides', {
      action: 'add_primitive',
      name: 'Head Sphere',
      primitiveKind: 'sphere',
      position: [0, 2, 0],
    });
    expect(guide.ok).toBe(true);
    const guideId = guide.diff!.createdIds![0];

    const bend = await executor.execute('manage_3d_guides', {
      action: 'bend',
      guideId,
      bendAngle: 0.5,
      bendAxis: 'y',
    });
    expect(bend.ok).toBe(true);

    const loft = await executor.execute('manage_3d_guides', { action: 'loft' });
    expect(loft.ok).toBe(false);
    expect(loft.errorCode).toBe('REQUIRES_LIVE_BROWSER');

    const revolve = await executor.execute('manage_3d_guides', { action: 'revolve' });
    expect(revolve.ok).toBe(false);
    expect(revolve.errorCode).toBe('REQUIRES_LIVE_BROWSER');

    // Volumes and assets
    const vol = await executor.execute('manage_volumes_and_assets', {
      action: 'create_volume',
      name: 'North Wall',
      contour: [
        [-2, 0],
        [2, 0],
        [2, 0.2],
        [-2, 0.2],
      ],
      heightMeters: 3,
      wallThicknessMeters: 0.2,
      color: '#cbd5e1',
    });
    expect(vol.ok).toBe(true);

    const asset = await executor.execute('manage_volumes_and_assets', {
      action: 'place_asset',
      definitionId: 'asset-cafe-chair',
      position: [0, 0, 1],
    });
    expect(asset.ok).toBe(true);
    expect(executor.getProject().assetInstances).toHaveLength(1);

    // Measurements & 2D drawing guides & stencil
    expect(
      (
        await executor.execute('manage_measurements_and_guides_2d', {
          action: 'calibrate',
          metersPerWorldUnit: 0.5,
          displayUnit: 'cm',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await executor.execute('manage_measurements_and_guides_2d', {
          action: 'add_annotation',
          kind: 'linear',
          points: [
            [0, 0, 0],
            [2, 0, 0],
          ],
          customLabel: '100 cm',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await executor.execute('manage_measurements_and_guides_2d', {
          action: 'set_drawing_guides',
          gridVisible: true,
          gridMode: 'perspective-2pt',
          gridSpacing: 0.5,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await executor.execute('manage_measurements_and_guides_2d', {
          action: 'add_stencil',
          stencilId: 'stencil-door',
          name: 'Door 90cm',
          position: [1, 0, 0],
        })
      ).ok,
    ).toBe(true);

    // Transform objects (translate + restyle + duplicate)
    const tr = await executor.execute('transform_objects', {
      ids: [shapeStrokeId],
      translate: [0, 1, 0],
      color: '#ef4444',
      size: 0.12,
    });
    expect(tr.ok).toBe(true);

    const dup = await executor.execute('transform_objects', {
      ids: [shapeStrokeId],
      duplicate: true,
      translate: [3, 0, 0],
    });
    expect(dup.ok).toBe(true);
    expect(dup.diff?.createdIds).toHaveLength(1);

    // Group modifiers
    const gm = await executor.execute('apply_group_modifiers', {
      groupId: fgGroupId,
      opacity: 0.9,
      boilEnabled: true,
      boilAmplitude: 0.04,
      boilSpeed: 12,
      buildOnEnabled: true,
      buildOnProgress: 0.75,
      outlineEnabled: true,
      outlineWidth: 0.9,
      outlineColor: '#111827',
    });
    expect(gm.ok).toBe(true);

    // Camera & bookmarks
    expect((await executor.execute('set_camera', { preset: 'iso', fov: 40 })).ok).toBe(true);
    const bm = await executor.execute('manage_bookmarks', { action: 'create', name: 'Hero Shot' });
    expect(bm.ok).toBe(true);
    const bmId = bm.diff!.createdIds![0];
    expect((await executor.execute('set_camera', { preset: 'front' })).ok).toBe(true);
    expect((await executor.execute('manage_bookmarks', { action: 'goto', bookmarkId: bmId })).ok).toBe(true);

    // Environment & lights
    expect(
      (
        await executor.execute('set_environment_and_lights', {
          backgroundColor: '#111827',
          sunMode: 'moon',
          bloomEnabled: true,
          surfaceTexture: 'watercolor',
          lightAction: 'add',
          lightName: 'Key Lamp',
          lightKind: 'spot',
          lightPosition: [2, 4, 3],
          lightColor: '#fde68a',
          lightIntensity: 4,
        })
      ).ok,
    ).toBe(true);

    // Animation & keyframes
    expect(
      (
        await executor.execute('manage_animation', {
          enabled: true,
          fps: 24,
          frameCount: 48,
          currentFrame: 6,
          groupId: fgGroupId,
          keyframeAction: 'upsert',
          keyframeFrame: 0,
          position: [0, 0, 0],
          easing: 'ease-in-out',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await executor.execute('manage_animation', {
          groupId: fgGroupId,
          keyframeAction: 'upsert',
          keyframeFrame: 24,
          position: [0, 2, 0],
        })
      ).ok,
    ).toBe(true);

    // Storyboard & audio markers
    expect(
      (
        await executor.execute('manage_storyboard_and_audio', {
          action: 'add_shot',
          name: 'Opening',
          bookmarkId: bmId,
          startFrame: 0,
          endFrame: 24,
          transition: 'camera-move',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await executor.execute('manage_storyboard_and_audio', {
          action: 'add_marker',
          frame: 12,
          label: 'Beat Drop',
          color: '#f97316',
        })
      ).ok,
    ).toBe(true);

    // Comic document
    expect((await executor.execute('manage_comic', { action: 'init' })).ok).toBe(true);
    expect((await executor.execute('manage_comic', { action: 'add_page' })).ok).toBe(true);
    const panelRes = await executor.execute('manage_comic', {
      action: 'add_panel',
      pageId: 'page-1',
      bookmarkId: bmId,
      frameIndex: 6,
      rect: [0.1, 0.1, 0.8, 0.4],
    });
    expect(panelRes.ok).toBe(true);
    expect(
      (
        await executor.execute('manage_comic', {
          action: 'add_decoration',
          pageId: 'page-1',
          decorationKind: 'balloon',
          text: 'Hello Gurat!',
          rect: [0.2, 0.2, 0.3, 0.1],
        })
      ).ok,
    ).toBe(true);
    const renderPanelRes = await executor.execute('manage_comic', {
      action: 'render_panel',
      panelId: panelRes.diff!.createdIds![0],
    });
    expect(renderPanelRes.ok).toBe(false);
    expect(renderPanelRes.errorCode).toBe('REQUIRES_LIVE_BROWSER');

    // Undo / Redo on executor stack
    const beforeUndo = executor.getProject().comic!.pages[0].items.length;
    expect((await executor.execute('undo_redo', { direction: 'undo', steps: 1 })).ok).toBe(true);
    expect(executor.getProject().comic!.pages[0].items.length).toBe(beforeUndo - 1);
    expect((await executor.execute('undo_redo', { direction: 'redo', steps: 1 })).ok).toBe(true);
    expect(executor.getProject().comic!.pages[0].items.length).toBe(beforeUndo);

    // Export gurat & svg headlessly
    const guratExport = await executor.execute('export_artwork', { format: 'gurat' });
    expect(guratExport.ok).toBe(true);
    const exportedJson = guratExport.data?.content as string;
    const roundTripped = deserializeGuratProject(exportedJson);
    expect(roundTripped.ok, roundTripped.ok ? '' : roundTripped.error).toBe(true);
    if (roundTripped.ok) {
      expect(roundTripped.project.schemaVersion).toBe(5);
    }

    const svgExport = await executor.execute('export_artwork', {
      format: 'svg',
      width: 800,
      height: 600,
    });
    expect(svgExport.ok).toBe(true);
    expect(String(svgExport.data?.content)).toContain('<svg');
    expect(String(svgExport.data?.content)).toContain('</svg>');

    // Delete object cleanup check
    const delRes = await executor.execute('transform_objects', {
      ids: [dup.diff!.createdIds![0]],
      delete: true,
    });
    expect(delRes.ok).toBe(true);
  });

  it('returns REQUIRES_LIVE_BROWSER with changed:false for capture_viewport and WebGL exports', async () => {
    const initial = createDefaultProject('ro', 'ReadOnly');
    const before = cloneProjectData(initial);

    const cap = await executeHeadlessTool(initial, 'capture_viewport', {});
    expect(cap.result.ok).toBe(false);
    expect(cap.result.errorCode).toBe('REQUIRES_LIVE_BROWSER');
    expect(cap.changed).toBe(false);
    expect(cap.project).toEqual(before);

    for (const format of ['png', 'jpeg', 'webp', 'glb', 'obj', 'ora'] as const) {
      const exp = await executeHeadlessTool(initial, 'export_artwork', { format });
      expect(exp.result.ok, format).toBe(false);
      expect(exp.result.errorCode, format).toBe('REQUIRES_LIVE_BROWSER');
      expect(exp.changed, format).toBe(false);
      expect(exp.project).toEqual(before);
    }
  });

  it('rolls back ALL steps in run_studio_batch when a later step fails validation or execution', async () => {
    const initial = createDefaultProject('atomic', 'Atomic');
    const snapshot = cloneProjectData(initial);

    // Runtime failure at step 2 (missing canvasId) after step 1 mutated strokes
    const runtimeFail = await executeHeadlessTool(initial, 'run_studio_batch', {
      label: 'Atomic Test',
      steps: [
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [1, 1, 0],
                ],
                color: '#ff0000',
              },
            ],
          },
        },
        {
          tool: 'paint_pixel_layer',
          args: {
            canvasId: 'does-not-exist',
            dabs: [{ u: 0.5, v: 0.5, rx: 0.02, color: '#00ff00' }],
          },
        },
      ],
    });
    expect(runtimeFail.result.ok).toBe(false);
    expect(runtimeFail.changed).toBe(false);
    expect(runtimeFail.project).toEqual(snapshot);

    // Validation failure at step 2
    const validationFail = await executeHeadlessTool(initial, 'run_studio_batch', {
      steps: [
        {
          tool: 'set_environment_and_lights',
          args: { backgroundColor: '#000000' },
        },
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [1, 0, 0],
                ],
                color: 'bad-hex',
              },
            ],
          },
        },
      ],
    });
    expect(validationFail.result.ok).toBe(false);
    expect(validationFail.changed).toBe(false);
    expect(validationFail.project).toEqual(snapshot);

    // Successful batch commits all steps together
    const okBatch = await executeHeadlessTool(initial, 'run_studio_batch', {
      steps: [
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [2, 0, 0],
                ],
                color: '#2563eb',
              },
            ],
          },
        },
        {
          tool: 'set_camera',
          args: { preset: 'front' },
        },
      ],
    });
    expect(okBatch.result.ok).toBe(true);
    expect(okBatch.changed).toBe(true);
    expect(okBatch.project.strokes).toHaveLength(1);
    expect(okBatch.project.camera.azimuth).toBeCloseTo(0, 4);
  });

  it('delegates manage_projects to callbacks when provided and works in-memory otherwise', async () => {
    const initial = createDefaultProject('orig', 'Original');
    const saved: GuratProject[] = [];
    const callbacks: HeadlessProjectCallbacks = {
      listProjects: async () => [{ id: 'cloud-1', name: 'Cloud One', updatedAt: 1 }],
      saveProject: async (proj) => {
        saved.push(cloneProjectData(proj));
        return { ok: true };
      },
      renameProject: async (id, name) => ({ ok: id === 'orig' && name === 'Renamed' }),
    };

    const listRes = await executeHeadlessTool(
      initial,
      'manage_projects',
      { action: 'list_cloud' },
      { projectCallbacks: callbacks },
    );
    expect(listRes.result.ok).toBe(true);
    expect((listRes.result.data?.projects as unknown[]).length).toBe(1);

    const renameRes = await executeHeadlessTool(
      initial,
      'manage_projects',
      { action: 'rename', name: 'Renamed' },
      { projectCallbacks: callbacks },
    );
    expect(renameRes.result.ok).toBe(true);
    expect(renameRes.changed).toBe(true);
    expect(renameRes.project.name).toBe('Renamed');

    const saveRes = await executeHeadlessTool(
      renameRes.project,
      'manage_projects',
      { action: 'save' },
      { projectCallbacks: callbacks },
    );
    expect(saveRes.result.ok).toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Renamed');

    const created = await executeHeadlessTool(initial, 'manage_projects', {
      action: 'create',
      name: 'New Study',
      templateId: 'sketchbook-studio',
    });
    expect(created.result.ok).toBe(true);
    expect(created.changed).toBe(true);
    expect(created.project.name).toBe('New Study');
    expect(created.project.environment.presetId).toBe('warm-sketch');
  });

  it('emits vectorQuarter=1/3 on draw_vector_paths so VectorPath recoverPath succeeds for open and closed paths', async () => {
    const base = createDefaultProject('vec-test', 'Vector Test');
    const executor = createHeadlessExecutor(base);

    const openRes = await executor.execute('draw_vector_paths', {
      paths: [
        {
          closed: false,
          samplesPerSegment: 3, // odd sample count that would omit 0.25/0.75 if not explicit
          anchors: [
            { position: [0, 0, 0], handleOut: [0.25, 0.8, 0] },
            { position: [1, 0, 0], handleIn: [0.75, 0.8, 0], handleOut: [1.3, -0.5, 0] },
            { position: [2, 0.5, 0], handleIn: [1.7, 0.9, 0] },
          ],
        },
      ],
    });
    expect(openRes.ok).toBe(true);
    const openStroke = executor.getProject().strokes[0];
    expect(openStroke.points.filter((p) => p.vectorQuarter === 1)).toHaveLength(2);
    expect(openStroke.points.filter((p) => p.vectorQuarter === 3)).toHaveLength(2);
    const recoveredOpen = recoverPath(openStroke.points);
    expect(recoveredOpen).not.toBeNull();
    expect(recoveredOpen!.closed).toBe(false);
    expect(recoveredOpen!.nodes).toHaveLength(3);
    expectVec3Close(recoveredOpen!.nodes[0].outgoing, [0.25, 0.8, 0], 1e-3);
    expectVec3Close(recoveredOpen!.nodes[1].incoming, [-0.25, 0.8, 0], 1e-3);

    const closedRes = await executor.execute('draw_vector_paths', {
      paths: [
        {
          closed: true,
          samplesPerSegment: 5,
          anchors: [
            { position: [0, 0, 0], handleOut: [0, 0.6, 0] },
            { position: [1, 1, 0], handleIn: [0.4, 1, 0] },
            { position: [2, 0, 0], handleOut: [1.5, -0.8, 0] },
          ],
        },
      ],
    });
    expect(closedRes.ok).toBe(true);
    const closedStroke = executor.getProject().strokes[1];
    expect(closedStroke.points.filter((p) => p.vectorQuarter === 1)).toHaveLength(3);
    expect(closedStroke.points.filter((p) => p.vectorQuarter === 3)).toHaveLength(3);
    const recoveredClosed = recoverPath(closedStroke.points);
    expect(recoveredClosed).not.toBeNull();
    expect(recoveredClosed!.closed).toBe(true);
    expect(recoveredClosed!.nodes).toHaveLength(3);
  });

  it('validates comic panelId regex and cross-page uniqueness in add_panel', async () => {
    const base = createDefaultProject('comic-id', 'Comic IDs');
    const executor = createHeadlessExecutor(base);
    expect((await executor.execute('manage_comic', { action: 'init' })).ok).toBe(true);
    expect((await executor.execute('manage_comic', { action: 'add_page' })).ok).toBe(true);

    for (const badId of ['bad id!', 'a/b', '', 'p'.repeat(129)]) {
      const bad = await executor.execute('manage_comic', {
        action: 'add_panel',
        pageId: 'page-1',
        panelId: badId,
      });
      expect(bad.ok, `badId=${badId}`).toBe(false);
      expect(bad.errorCode).toBe('INVALID_ARGS');
    }

    const ok1 = await executor.execute('manage_comic', {
      action: 'add_panel',
      pageId: 'page-1',
      panelId: 'panel_01-A',
    });
    expect(ok1.ok).toBe(true);

    const dup = await executor.execute('manage_comic', {
      action: 'add_panel',
      pageId: 'page-2',
      panelId: 'panel_01-A',
    });
    expect(dup.ok).toBe(false);
    expect(dup.errorCode).toBe('INVALID_ARGS');
  });

  it('duplicates stroke, fill, and guide independently without mutating originals', async () => {
    const base = createDefaultProject('dup-iso', 'Dup Iso');
    const executor = createHeadlessExecutor(base);

    const s = await executor.execute('draw_strokes', {
      strokes: [{ points: [[0, 0, 0], [1, 0, 0]], color: '#112233' }],
    });
    const f = await executor.execute('create_fill_regions', {
      fills: [{ contour: [[0, 0], [1, 0], [0, 1]], color: '#445566' }],
    });
    const g = await executor.execute('manage_3d_guides', {
      action: 'add_primitive',
      primitiveKind: 'cube',
      position: [0, 0, 0],
    });
    const sId = s.diff!.createdIds![0];
    const fId = f.diff!.createdIds![0];
    const gId = g.diff!.createdIds![0];

    const dup = await executor.execute('transform_objects', {
      ids: [sId, fId, gId],
      duplicate: true,
      translate: [2, 0, 0],
      color: '#ff0000',
    });
    expect(dup.ok).toBe(true);
    expect(dup.diff?.createdIds).toHaveLength(3);

    const p = executor.getProject();
    expect(p.strokes[0].material.color).toBe('#112233');
    expect(p.strokes[0].points[0].position[0]).toBe(0);
    expect(p.strokes[1].material.color).toBe('#ff0000');
    expect(p.strokes[1].points[0].position[0]).toBe(2);

    expect(p.fills[0].material.color).toBe('#445566');
    expect(p.fills[0].planeOrigin[0]).toBe(0);
    expect(p.fills[1].material.color).toBe('#ff0000');
    expect(p.fills[1].planeOrigin[0]).toBe(2);

    expect(p.guides[0].position[0]).toBe(0);
    expect(p.guides[1].position[0]).toBe(2);
  });

  it('strictly rejects malformed comic archives, bad pixelPaint, and non-array collections in parseHeadlessProjectJson', () => {
    const validBase = () => {
      const p = createDefaultProject('strict-parse', 'Strict Parse');
      p.comic = {
        width: 148,
        height: 210,
        dpi: 300,
        margin: 10,
        bleed: 3,
        rtl: true,
        pages: [
          {
            chapter: 1,
            items: [
              {
                id: 'panel-1',
                kind: 'Panel',
                frame: 0,
                projection: 'perspective',
                camera: { target: [0, 0, 0], azimuth: 0, polar: 1, distance: 10, fov: 40 },
                image: EMPTY_PANEL_IMAGE_DATA_URL,
                missing: false,
                frozen: false,
                x: 10,
                y: 10,
                width: 100,
                height: 80,
                polygon: [[0, 0], [1, 0], [1, 1], [0, 1]],
              },
            ],
          },
        ],
      };
      const s = serializeHeadlessProject(p);
      expect(s.ok).toBe(true);
      return JSON.parse((s as { ok: true; json: string }).json) as Record<string, unknown>;
    };

    // Valid baseline succeeds
    expect(parseHeadlessProjectJson(JSON.stringify(validBase())).ok).toBe(true);

    // Comic missing assets
    const noAssets = validBase();
    delete (noAssets.comic as Record<string, unknown>).assets;
    expect(parseHeadlessProjectJson(JSON.stringify(noAssets)).ok).toBe(false);

    // Out-of-range asset index
    const badAssetRef = validBase();
    ((badAssetRef.comic as Record<string, unknown>).pages as Array<{ items: Array<Record<string, unknown>> }>)[0].items[0].image = '9';
    expect(parseHeadlessProjectJson(JSON.stringify(badAssetRef)).ok).toBe(false);

    // Invalid panel ID
    const badPanelId = validBase();
    ((badPanelId.comic as Record<string, unknown>).pages as Array<{ items: Array<Record<string, unknown>> }>)[0].items[0].id = 'bad id!';
    expect(parseHeadlessProjectJson(JSON.stringify(badPanelId)).ok).toBe(false);

    // Duplicate item ID across page
    const dupItemId = validBase();
    const firstItems = ((dupItemId.comic as Record<string, unknown>).pages as Array<{ items: Array<Record<string, unknown>> }>)[0].items;
    firstItems.push({ ...firstItems[0] });
    expect(parseHeadlessProjectJson(JSON.stringify(dupItemId)).ok).toBe(false);

    // Invalid camera fov
    const badCam = validBase();
    (((badCam.comic as Record<string, unknown>).pages as Array<{ items: Array<Record<string, unknown>> }>)[0].items[0].camera as Record<string, unknown>).fov = 200;
    expect(parseHeadlessProjectJson(JSON.stringify(badCam)).ok).toBe(false);

    // Invalid decoration kind
    const badDeco = validBase();
    ((badDeco.comic as Record<string, unknown>).pages as Array<{ items: Array<Record<string, unknown>> }>)[0].items.push({
      id: 'deco-1',
      kind: 'Sticker',
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      text: 'hi',
      vertical: false,
      size: 12,
    });
    expect(parseHeadlessProjectJson(JSON.stringify(badDeco)).ok).toBe(false);

    // Bad pixelPaint
    const badPixel = validBase();
    badPixel.strokes = [
      {
        id: 's-1',
        groupId: 'group-1',
        guideId: null,
        brushId: 'technical-pen',
        size: 0.05,
        material: { color: '#000000', opacity: 1, mode: 'shaded', pattern: 'none', patternIntensity: 0.6, patternAngle: 0, patternContrast: 0.5, patternScale: 1 },
        points: [{ position: [0, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 }],
        pixelPaint: { count: 0, samples: [] },
      },
    ];
    expect(parseHeadlessProjectJson(JSON.stringify(badPixel)).ok).toBe(false);

    // Non-array optional collections
    for (const field of ['fills', 'lights', 'bookmarks'] as const) {
      const badCol = validBase();
      badCol[field] = { not: 'an-array' };
      expect(parseHeadlessProjectJson(JSON.stringify(badCol)).ok, field).toBe(false);
    }

    // Invalid stroke point position
    const badPt = validBase();
    badPt.strokes = [
      {
        id: 's-bad-pt',
        groupId: 'group-1',
        guideId: null,
        brushId: 'technical-pen',
        size: 0.05,
        material: { color: '#000000', opacity: 1, mode: 'shaded', pattern: 'none', patternIntensity: 0.6, patternAngle: 0, patternContrast: 0.5, patternScale: 1 },
        points: [{ position: [0, 'oops', 0] }],
      },
    ];
    expect(parseHeadlessProjectJson(JSON.stringify(badPt)).ok).toBe(false);
  });

  it('clamps manage_animation to MAX_FRAME_COUNT=240 and rejects incomplete keyframe calls', async () => {
    const base = createDefaultProject('anim-bounds', 'Anim Bounds');
    const executor = createHeadlessExecutor(base);

    const missingGroup = await executor.execute('manage_animation', {
      keyframeAction: 'upsert',
      keyframeFrame: 5,
    });
    expect(missingGroup.ok).toBe(false);
    expect(missingGroup.errorCode).toBe('INVALID_ARGS');

    const missingFrame = await executor.execute('manage_animation', {
      keyframeAction: 'delete',
      groupId: 'group-1',
    });
    expect(missingFrame.ok).toBe(false);
    expect(missingFrame.errorCode).toBe('INVALID_ARGS');

    const clamped = await executor.execute('manage_animation', {
      enabled: true,
      frameCount: 500,
      currentFrame: 400,
      groupId: 'group-1',
      keyframeAction: 'upsert',
      keyframeFrame: 400,
      position: [900, -900, 12],
      scale: [0.01, 50, 1],
    });
    expect(clamped.ok).toBe(true);
    const anim = executor.getProject().animation!;
    expect(anim.frameCount).toBe(240);
    expect(anim.currentFrame).toBe(239);
    const kf = anim.tracks!['group-1'].keyframes[0];
    expect(kf.frame).toBe(239);
    expect(kf.position).toEqual([500, -500, 12]);
    expect(kf.scale).toEqual([0.05, 20, 1]);

    for (const badGroupId of ['__proto__', 'constructor', 'prototype', 'toString']) {
      const res = await executor.execute('manage_animation', {
        groupId: badGroupId,
        keyframeAction: 'upsert',
        keyframeFrame: 5,
      });
      expect(res.ok, `expected groupId=${badGroupId} to fail cleanly`).toBe(false);
      expect(res.errorCode).toBe('INVALID_ARGS');
    }
  });

  it('keeps 3D world strokes unbound from activeCanvasId and enforces draw_strokes expansion budget', async () => {
    const base = createHeadlessProjectFromTemplate('canvas-scope', 'Canvas Scope', 'isometric-room');
    base.activeCanvasId = 'canvas-1';
    base.mirror = { enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] };
    base.radialSymmetry = { enabled: true, axis: 'y', count: 12, origin: [0, 0, 0] };
    const executor = createHeadlessExecutor(base);

    const drawFree = await executor.execute('draw_strokes', {
      strokes: [
        { points: [[0, 0, 0], [1, 1, 0]], color: '#111111' },
        { points2d: [[0.5, 0.5], [0.8, 0.8]], canvasId: 'canvas-1', color: '#222222' },
      ],
    });
    expect(drawFree.ok).toBe(true);
    const [worldStroke, planeStroke] = executor.getProject().strokes;
    expect(worldStroke.canvasId).toBeUndefined();
    expect(worldStroke.canvasLayerId).toBeUndefined();
    expect(planeStroke.canvasId).toBe('canvas-1');

    const overStrokeBudget = await executor.execute('draw_strokes', {
      applyMirror: true,
      applyRadial: true,
      strokes: Array.from({ length: 50 }, () => ({
        points: [[0, 0, 0], [1, 0, 0]] as Vec3[],
      })),
    });
    expect(overStrokeBudget.ok).toBe(false);
    expect(overStrokeBudget.errorCode).toBe('PAYLOAD_TOO_LARGE');

    const overPointBudget = await executor.execute('draw_strokes', {
      applyMirror: true,
      applyRadial: true,
      strokes: Array.from({ length: 10 }, () => ({
        smooth: true,
        samplesPerSegment: 8,
        points: Array.from({ length: 40 }, (_, i) => [i * 0.1, 0, 0] as Vec3),
      })),
    });
    expect(overPointBudget.ok).toBe(false);
    expect(overPointBudget.errorCode).toBe('PAYLOAD_TOO_LARGE');
    expect(executor.getProject().strokes).toHaveLength(2);
  });

  it('keeps headless executor, projectValidation, and brush metadata free of three, window, document, @/, and em dashes', () => {
    const rawSources = import.meta.glob(
      [
        '../../../src/engine/ai/HeadlessProjectExecutor.ts',
        '../../../src/engine/ai/procedural3d.ts',
        '../../../src/engine/ai/projectValidation.ts',
        '../../../src/engine/brushes/BrushGrainMeta.ts',
        '../../../src/engine/brushes/BrushPackCatalog.ts',
        '../../../src/engine/brushes/BrushPresets.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;

    expect(Object.keys(rawSources)).toHaveLength(6);
    for (const [pathKey, source] of Object.entries(rawSources)) {
      expect(source, `${pathKey} must not reference three`).not.toMatch(/\bthree\b/i);
      expect(source, `${pathKey} must not reference window`).not.toMatch(/\bwindow\b/);
      expect(source, `${pathKey} must not reference document`).not.toMatch(/\bdocument\b/);
      expect(source, `${pathKey} must not use @/ alias`).not.toMatch(/from\s+['"]@\//);
      expect(source, `${pathKey} must not contain em dash`).not.toContain('\u2014');
    }
  });

  it('builds true 3D procedural house, mountain range, tree, and extruded shapes and frames full scene with fit_camera', async () => {
    const project = createHeadlessProjectFromTemplate('3d-procedural-test', '3D Procedural Test');
    const executor = createHeadlessExecutor(project);

    const batch = await executor.execute('run_studio_batch', {
      label: 'Alpine Village',
      steps: [
        {
          tool: 'add_mountain_range',
          args: { position: [0, 0, -6], width: 14, depth: 6, maxHeight: 5.5, peakCount: 4, style: 'alpine' },
        },
        {
          tool: 'add_house',
          args: { position: [0, 0, 1], width: 3.6, depth: 3.0, wallHeight: 2.2, roofHeight: 1.4, roofStyle: 'gable' },
        },
        {
          tool: 'add_tree',
          args: { position: [-3.2, 0, 0.8], height: 3.0, style: 'pine' },
        },
        {
          tool: 'extrude_shape',
          args: { kind: 'circle', position: [2.8, 0, 1.2], radius: 0.45, height: 1.1, topScale: 0.55, color: '#fde68a', mode: 'glow' },
        },
        {
          tool: 'fit_camera',
          args: { view: 'hero', padding: 1.35 },
        },
      ],
    });

    expect(batch.ok).toBe(true);
    const updated = executor.getProject();
    expect(updated.fills.length).toBeGreaterThan(30);
    expect(updated.strokes.length).toBeGreaterThan(20);

    // Verify genuine 3D height (+Y) and depth spread (Z), not flat 2D!
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const stroke of updated.strokes) {
      for (const pt of stroke.points) {
        minY = Math.min(minY, pt.position[1]);
        maxY = Math.max(maxY, pt.position[1]);
        minZ = Math.min(minZ, pt.position[2]);
        maxZ = Math.max(maxZ, pt.position[2]);
      }
    }
    expect(maxY - minY).toBeGreaterThan(4.0);
    expect(maxZ - minZ).toBeGreaterThan(6.0);

    // Verify fit_camera centered target and pushed distance far enough to frame the full 14u+ landscape
    expect(updated.camera.distance).toBeGreaterThan(15);
    expect(updated.camera.target[1]).toBeGreaterThan(1.0);
  });
});
