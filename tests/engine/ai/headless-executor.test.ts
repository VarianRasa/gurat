import { describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  type GuratProject,
  type Vec3,
} from '../../../src/engine/core/types';
import { validPlanePaint } from '../../../src/engine/pixel/PlanePaintRecord';
import { deserializeGuratProject } from '../../../src/storage/GuratSerializer';
import {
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

  it('keeps headless executor, projectValidation, and brush metadata free of three, window, document, @/, and em dashes', () => {
    const rawSources = import.meta.glob(
      [
        '../../../src/engine/ai/HeadlessProjectExecutor.ts',
        '../../../src/engine/ai/projectValidation.ts',
        '../../../src/engine/brushes/BrushGrainMeta.ts',
        '../../../src/engine/brushes/BrushPackCatalog.ts',
        '../../../src/engine/brushes/BrushPresets.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;

    expect(Object.keys(rawSources)).toHaveLength(5);
    for (const [pathKey, source] of Object.entries(rawSources)) {
      expect(source, `${pathKey} must not reference three`).not.toMatch(/\bthree\b/i);
      expect(source, `${pathKey} must not reference window`).not.toMatch(/\bwindow\b/);
      expect(source, `${pathKey} must not reference document`).not.toMatch(/\bdocument\b/);
      expect(source, `${pathKey} must not use @/ alias`).not.toMatch(/from\s+['"]@\//);
      expect(source, `${pathKey} must not contain em dash`).not.toContain('\u2014');
    }
  });
});
