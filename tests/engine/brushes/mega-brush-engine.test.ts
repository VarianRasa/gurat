// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BRUSH_PRESETS,
  getBrushPreset,
  type BrushPreset,
} from '../../../src/engine/brushes/BrushPresets';
import { BrushRegistry, brushRegistry } from '../../../src/engine/brushes/BrushRegistry';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { computeParallelTransportFrames } from '../../../src/engine/brushes/ParallelTransport';
import {
  DynamicStrokeBuffer,
  buildStrokeGeometry,
} from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  GRAIN_TEXTURE_IDS,
  createDefaultMaterial,
  createDefaultProject,
  type CustomBrushDefinition,
  type StrokeData,
  type StrokePoint,
} from '../../../src/engine/core/types';
import {
  deserializeBrushFile,
  serializeBrushFile,
} from '../../../src/storage/BrushSerializer';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { ProjectStore } from '../../../src/storage/ProjectStore';
import { GuratEngine } from '../../../src/engine/core/GuratEngine';

function makeCustomBrush(overrides: Partial<CustomBrushDefinition> = {}): CustomBrushDefinition {
  return {
    id: 'my-custom-brush',
    name: 'My Custom Brush',
    category: 'custom',
    builder: 'textured-ribbon',
    grainTextureId: 'pastel',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.09,
    defaultOpacity: 0.85,
    taperStart: 0.1,
    taperEnd: 0.2,
    pressureSizeInfluence: 0.75,
    pressureOpacityInfluence: 0.65,
    authorName: 'Artist',
    description: 'Soft custom pastel blend.',
    createdAt: 1735550000000,
    ...overrides,
  };
}

function makeStroke(
  id: string,
  brushId: string,
  points: StrokePoint[],
  size = 0.08,
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId,
    size,
    material: createDefaultMaterial(),
    points,
  };
}

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const VALID_WEBP_DATA_URL = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

describe('Mega Brush Engine: 48 Presets & 16 Grains', () => {
  it('defines 640+ unique built-in brushes with all 48 legacy IDs preserved, valid categories, and zero em dashes', () => {
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(640);

    const ids = new Set<string>();
    const categoryCounts = new Map<string, number>();

    for (const preset of BRUSH_PRESETS) {
      expect(ids.has(preset.id), `duplicate brush id: ${preset.id}`).toBe(false);
      ids.add(preset.id);
      categoryCounts.set(preset.category, (categoryCounts.get(preset.category) ?? 0) + 1);

      expect([
        'ribbon',
        'tube',
        'textured-ribbon',
        'scatter',
        'multi-bristle',
        'chain-stamp',
        'bevel-ribbon',
        'volumetric-cluster',
        'hull-sculpt',
        'twisted-braid',
        'harmony-web',
        'architectural-extrude',
      ]).toContain(preset.builder);
      expect(GRAIN_TEXTURE_IDS).toContain(preset.grainTextureId);
      expect(preset.pressureSizeInfluence).toBeGreaterThanOrEqual(0);
      expect(preset.pressureSizeInfluence).toBeLessThanOrEqual(1);
      expect(preset.pressureOpacityInfluence).toBeGreaterThanOrEqual(0);
      expect(preset.pressureOpacityInfluence).toBeLessThanOrEqual(1);
      expect(preset.isBuiltIn).toBe(true);
      expect(preset.name).not.toContain('\u2014');
      expect(preset.description ?? '').not.toContain('\u2014');
    }

    expect(categoryCounts.get('sketch')).toBeGreaterThanOrEqual(8);
    expect(categoryCounts.get('ink')).toBeGreaterThanOrEqual(7);
    expect(categoryCounts.get('paint')).toBeGreaterThanOrEqual(9);
    expect(categoryCounts.get('marker')).toBeGreaterThanOrEqual(6);
    expect(categoryCounts.get('sculpt')).toBeGreaterThanOrEqual(6);
    expect(categoryCounts.get('nature')).toBeGreaterThanOrEqual(6);
    expect(categoryCounts.get('pattern')).toBeGreaterThanOrEqual(6);

    const legacyIds = [
      'technical-pen',
      'tapered-ink',
      'graphite-pencil',
      'soft-charcoal',
      'fine-liner',
      'round-paint',
      'flat-brush',
      'gouache',
      'watercolor',
      'dry-bristle',
      'impasto-oil',
      'calligraphy-ribbon',
      '3d-tube',
      'chisel-marker',
      'neon-glow',
      'foliage-leaves',
      'spray-splatter',
      'dotted-stipple',
    ];
    for (const id of legacyIds) {
      expect(ids.has(id), `missing legacy brush id: ${id}`).toBe(true);
    }
  });

  it('generates deterministic RGBA DataTextures for all 60 grains and manages custom tip textures safely', () => {
    expect(GRAIN_TEXTURE_IDS).toHaveLength(60);
    const factoryA = new BrushTextureFactory(64);
    const factoryB = new BrushTextureFactory(64);

    const signatures = new Set<string>();
    for (const id of GRAIN_TEXTURE_IDS) {
      const texA = factoryA.getTexture(id);
      const texB = factoryB.getTexture(id);
      expect(texA).toBeInstanceOf(THREE.DataTexture);
      expect(texA.format).toBe(THREE.RGBAFormat);
      const dataA = texA.image.data as Uint8Array;
      const dataB = texB.image.data as Uint8Array;
      expect(dataA.length).toBe(64 * 64 * 4);
      expect(dataA).toEqual(dataB);

      let alphaSum = 0;
      let minA = 255;
      let maxA = 0;
      for (let i = 0; i < dataA.length; i += 4) {
        if (id !== 'gouache') {
          expect(dataA[i]).toBe(255);
          expect(dataA[i + 1]).toBe(255);
          expect(dataA[i + 2]).toBe(255);
        }
        const a = dataA[i + 3];
        alphaSum += a;
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
      }
      expect(alphaSum).toBeGreaterThan(0);
      expect(maxA).toBeGreaterThan(128);
      signatures.add(`${id}:${alphaSum}:${minA}:${maxA}`);
    }
    expect(signatures.size).toBe(60);

    // Continuous grains (including cloud and all 6 new procedural bands) repeat seamlessly along U
    const continuousGrains = [
      'solid',
      'pencil',
      'charcoal',
      'gouache',
      'watercolor',
      'bristle',
      'pastel',
      'chalk',
      'ink-wash',
      'sponge',
      'hatch',
      'fur',
      'cloud',
    ] as const;
    for (const id of continuousGrains) {
      expect(factoryA.getTexture(id).wrapS, `${id} wrapS`).toBe(THREE.RepeatWrapping);
    }

    // Discrete scatter stamps keep ClampToEdgeWrapping
    for (const stampId of ['leaf', 'spray', 'dot'] as const) {
      expect(factoryA.getTexture(stampId).wrapS, `${stampId} wrapS`).toBe(
        THREE.ClampToEdgeWrapping,
      );
      expect(factoryA.getTexture(stampId).wrapT, `${stampId} wrapT`).toBe(
        THREE.ClampToEdgeWrapping,
      );
    }

    // Cloud band maintains strong non-zero alpha coverage across u = 0..1 at center v = 0.5
    const cloudTex = factoryA.getTexture('cloud');
    expect(cloudTex.wrapS).toBe(THREE.RepeatWrapping);
    const cloudData = cloudTex.image.data as Uint8Array;
    const midY = 32;
    for (let x = 0; x < 64; x++) {
      const alpha = cloudData[(midY * 64 + x) * 4 + 3];
      expect(alpha, `cloud alpha at x=${x}`).toBeGreaterThanOrEqual(89);
      expect(alpha, `cloud alpha at x=${x}`).toBeLessThanOrEqual(250);
    }

    // Custom tip validation, caching, and disposal
    const pngTex1 = factoryA.getCustomTipTexture(VALID_PNG_DATA_URL);
    const pngTex2 = factoryA.getCustomTipTexture(VALID_PNG_DATA_URL);
    const webpTex = factoryA.getCustomTipTexture(VALID_WEBP_DATA_URL);
    expect(pngTex1).not.toBeNull();
    expect(pngTex1).toBe(pngTex2);
    expect(pngTex1?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(webpTex).not.toBeNull();

    expect(factoryA.getCustomTipTexture('https://evil.example/tip.png')).toBeNull();
    expect(factoryA.getCustomTipTexture('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
    expect(factoryA.getCustomTipTexture('data:image/jpeg;base64,/9j/4AAQ')).toBeNull();
    expect(factoryA.getCustomTipTexture(`data:image/png;base64,${'A'.repeat(360_000)}`)).toBeNull();

    const disposeSpy = vi.spyOn(pngTex1!, 'dispose');
    const webpDisposeSpy = vi.spyOn(webpTex!, 'dispose');
    factoryA.dispose();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(webpDisposeSpy).toHaveBeenCalledTimes(1);
    factoryB.dispose();
  }, 15_000);
});

describe('BrushRegistry precedence & reactivity', () => {
  afterEach(() => {
    brushRegistry.setUserBrushes([]);
    brushRegistry.clearProjectBrushes();
  });

  it('resolves Built-in -> User Global -> Project Scoped -> technical-pen fallback and notifies subscribers', () => {
    const reg = new BrushRegistry(BRUSH_PRESETS);
    const listener = vi.fn();
    const unsub = reg.subscribe(listener);

    const projectOnly = makeCustomBrush({ id: 'shared-id', name: 'Project Brush' });
    reg.setProjectBrushes([projectOnly]);
    expect(reg.getBrush('shared-id').name).toBe('Project Brush');
    expect(reg.getUserBrushes()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);

    const userOverride = makeCustomBrush({ id: 'shared-id', name: 'User Brush' });
    reg.upsertUserBrush(userOverride);
    expect(reg.getBrush('shared-id').name).toBe('User Brush');
    expect(listener).toHaveBeenCalledTimes(2);

    // Built-ins cannot be overwritten by user or project brushes
    reg.upsertUserBrush(makeCustomBrush({ id: 'technical-pen', name: 'Hijacked Pen' }));
    reg.setProjectBrushes([
      projectOnly,
      makeCustomBrush({ id: 'technical-pen', name: 'Hijacked Project Pen' }),
    ]);
    expect(reg.getBrush('technical-pen').name).toBe('Technical Pen');

    // Unknown ID falls back to technical-pen
    expect(reg.getBrush('missing-brush').id).toBe('technical-pen');

    // Removing user brush reveals project-scoped brush again
    expect(reg.removeUserBrush('shared-id')).toBe(true);
    expect(reg.getBrush('shared-id').name).toBe('Project Brush');

    // Global getBrushPreset delegates to singleton brushRegistry
    brushRegistry.upsertUserBrush(makeCustomBrush({ id: 'live-singleton-brush', name: 'Live Brush' }));
    expect(getBrushPreset('live-singleton-brush').name).toBe('Live Brush');

    unsub();
    reg.clearProjectBrushes();
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

describe('Pressure size & per-vertex aOpacity dynamics', () => {
  it('honors pressureSizeInfluence in ParallelTransport (0 = fixed, 1 = full dynamic)', () => {
    const pts: StrokePoint[] = [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.2, tilt: [0, 0], t: 0 },
      { position: [1, 0, 0], normal: [0, 1, 0], pressure: 0.5, tilt: [0, 0], t: 0.5 },
      { position: [2, 0, 0], normal: [0, 1, 0], pressure: 1.0, tilt: [0, 0], t: 1 },
    ];

    const fixed = computeParallelTransportFrames(pts, 0.1, 0, 0, 0);
    expect(fixed[0].radius).toBeCloseTo(0.1, 4);
    expect(fixed[1].radius).toBeCloseTo(0.1, 4);
    expect(fixed[2].radius).toBeCloseTo(0.1, 4);

    const dynamic = computeParallelTransportFrames(pts, 0.1, 0, 0, 1);
    expect(dynamic[0].radius).toBeCloseTo(0.02, 4);
    expect(dynamic[1].radius).toBeCloseTo(0.05, 4);
    expect(dynamic[2].radius).toBeCloseTo(0.1, 4);
  });

  it('writes aOpacity per vertex in buildStrokeGeometry and DynamicStrokeBuffer, and injects GLSL shader code', () => {
    const pts: StrokePoint[] = [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.2, tilt: [0, 0], t: 0 },
      { position: [1, 0, 0], normal: [0, 1, 0], pressure: 0.5, tilt: [0, 0], t: 0.5 },
      { position: [2, 0, 0], normal: [0, 1, 0], pressure: 1.0, tilt: [0, 0], t: 1 },
    ];

    const fixedPreset: BrushPreset = {
      ...getBrushPreset('monoline-ink'),
      pressureOpacityInfluence: 0,
    };
    const fixedGeo = buildStrokeGeometry(makeStroke('fixed', 'monoline-ink', pts), fixedPreset);
    const fixedAlpha = fixedGeo.getAttribute('aOpacity');
    expect(fixedAlpha).toBeDefined();
    expect(fixedAlpha.itemSize).toBe(1);
    for (let i = 0; i < fixedAlpha.count; i++) {
      expect(fixedAlpha.getX(i)).toBe(1);
    }
    fixedGeo.dispose();

    const featherPreset: BrushPreset = {
      ...getBrushPreset('wet-watercolor'),
      pressureOpacityInfluence: 1,
    };
    const featherGeo = buildStrokeGeometry(
      makeStroke('feather', 'wet-watercolor', pts),
      featherPreset,
    );
    const featherAlpha = featherGeo.getAttribute('aOpacity');
    expect(featherAlpha).toBeDefined();
    let minAlpha = 1;
    let maxAlpha = 0;
    for (let i = 0; i < featherAlpha.count; i++) {
      const a = featherAlpha.getX(i);
      if (a < minAlpha) minAlpha = a;
      if (a > maxAlpha) maxAlpha = a;
    }
    expect(minAlpha).toBeLessThan(0.3);
    expect(maxAlpha).toBeGreaterThan(0.6);
    featherGeo.dispose();

    const dyn = new DynamicStrokeBuffer(16, 48);
    dyn.update(makeStroke('dyn-feather', 'wet-watercolor', pts), featherPreset);
    expect(dyn.geometry.getAttribute('aOpacity')).toBeDefined();
    expect(dyn.geometry.getAttribute('aOpacity').count).toBeGreaterThan(0);
    dyn.dispose();

    // StrokeMaterialFactory injects aOpacity for strokes, omits for fills, and binds custom tips
    const textures = new BrushTextureFactory(64);
    const matFactory = new StrokeMaterialFactory(textures);
    const strokeMat = matFactory.createMaterial(
      createDefaultMaterial(),
      'solid',
      VALID_PNG_DATA_URL,
    ) as THREE.MeshStandardMaterial;
    expect(strokeMat.transparent).toBe(true);
    expect(strokeMat.userData.guratHasCustomTip).toBe(true);
    expect(strokeMat.map).toBe(textures.getCustomTipTexture(VALID_PNG_DATA_URL, true));

    const strokeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    strokeMat.onBeforeCompile(strokeShader, {} as THREE.WebGLRenderer);
    expect(strokeShader.vertexShader).toContain('attribute float aOpacity;');
    expect(strokeShader.vertexShader).toContain('vPointOpacity = aOpacity;');
    expect(strokeShader.fragmentShader).toContain('varying float vPointOpacity;');
    expect(strokeShader.fragmentShader).toContain('diffuseColor.a *= vPointOpacity;');
    expect(strokeShader.fragmentShader).toContain('guratAcesFilmic');

    const fillMat = matFactory.createFillMaterial(createDefaultMaterial());
    const fillShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    fillMat.onBeforeCompile(fillShader, {} as THREE.WebGLRenderer);
    expect(fillShader.vertexShader).not.toContain('attribute float aOpacity;');
    expect(fillShader.fragmentShader).not.toContain('vPointOpacity');
    expect(fillShader.fragmentShader).toContain('guratAcesFilmic');

    matFactory.dispose();
    textures.dispose();
  });
});

describe('.guratbrush serializer, IndexedDB v2 custom-brushes, and .gurat v3 persistence', () => {
  afterEach(() => {
    brushRegistry.setUserBrushes([]);
    brushRegistry.clearProjectBrushes();
  });

  it('round-trips .guratbrush files, clamps bounds, normalizes legacy graphic category, and rejects malicious URLs', () => {
    const brush = makeCustomBrush({
      category: 'pattern',
      defaultSize: 5,
      defaultOpacity: 2,
      taperStart: 0.9,
      taperEnd: -1,
      tubeSides: 99,
      pressureSizeInfluence: 1.5,
      pressureOpacityInfluence: -0.2,
      spacing: 10,
      jitterScale: 5,
      jitterRotation: 9,
      jitterOffset: 9,
      customTipDataUrl: VALID_PNG_DATA_URL,
      lockedSource: true,
    });

    const raw = serializeBrushFile(brush);
    const parsed = deserializeBrushFile(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.brush.isBuiltIn).toBe(false);
    expect(parsed.brush.defaultSize).toBe(1);
    expect(parsed.brush.defaultOpacity).toBe(1);
    expect(parsed.brush.taperStart).toBe(0.5);
    expect(parsed.brush.taperEnd).toBe(0);
    expect(parsed.brush.tubeSides).toBe(16);
    expect(parsed.brush.pressureSizeInfluence).toBe(1);
    expect(parsed.brush.pressureOpacityInfluence).toBe(0);
    expect(parsed.brush.spacing).toBe(4);
    expect(parsed.brush.jitterScale).toBe(2);
    expect(parsed.brush.jitterRotation).toBeCloseTo(Math.PI, 4);
    expect(parsed.brush.jitterOffset).toBe(3);
    expect(parsed.brush.customTipDataUrl).toBe(VALID_PNG_DATA_URL);
    expect(parsed.brush.lockedSource).toBe(true);

    // Rejects malicious / oversized data URLs and wrong app/version/grain
    const badPayloads = [
      JSON.stringify({ app: 'gurat-brush', schemaVersion: 1, brush: makeCustomBrush({ customTipDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }) }),
      JSON.stringify({ app: 'gurat-brush', schemaVersion: 1, brush: makeCustomBrush({ customTipDataUrl: 'https://evil.example/a.png' }) }),
      JSON.stringify({ app: 'gurat-brush', schemaVersion: 1, brush: makeCustomBrush({ customTipDataUrl: `data:image/png;base64,${'A'.repeat(360_000)}` }) }),
      JSON.stringify({ app: 'gurat-brush', schemaVersion: 1, brush: makeCustomBrush({ grainTextureId: 'invalid-grain' as never }) }),
      JSON.stringify({ app: 'other-app', schemaVersion: 1, brush: makeCustomBrush() }),
      JSON.stringify({ app: 'gurat-brush', schemaVersion: 2, brush: makeCustomBrush() }),
    ];
    for (const bad of badPayloads) {
      expect(deserializeBrushFile(bad).ok).toBe(false);
    }

    // Normalizes legacy 'graphic' category to 'pattern'
    const legacyRaw = JSON.stringify({
      app: 'gurat-brush',
      schemaVersion: 1,
      brush: { ...makeCustomBrush(), category: 'graphic' },
    });
    const legacyRes = deserializeBrushFile(legacyRaw);
    expect(legacyRes.ok).toBe(true);
    if (legacyRes.ok) {
      expect(legacyRes.brush.category).toBe('pattern');
    }
  });

  it('persists custom brushes in IndexedDB v2 without losing existing projects', async () => {
    const dbName = `gurat-v2-brush-test-${Date.now()}`;
    const store = new ProjectStore(dbName);
    try {
      const proj = createDefaultProject('p-v2-keep', 'Keep Me');
      await store.saveProject(proj);

      const b1 = makeCustomBrush({ id: 'b-1', name: 'Brush One', createdAt: 100 });
      const b2 = makeCustomBrush({ id: 'b-2', name: 'Brush Two', createdAt: 200, customTipDataUrl: VALID_WEBP_DATA_URL });
      await store.saveCustomBrush(b1);
      await store.saveCustomBrush(b2);

      const listed = await store.listCustomBrushes();
      expect(listed.map((b) => b.id)).toEqual(['b-2', 'b-1']);
      expect(listed[0].customTipDataUrl).toBe(VALID_WEBP_DATA_URL);

      await store.deleteCustomBrush('b-2');
      expect((await store.listCustomBrushes()).map((b) => b.id)).toEqual(['b-1']);

      // Project store remains intact
      expect((await store.loadProject('p-v2-keep'))?.name).toBe('Keep Me');

      // Invalid custom brush is rejected
      await expect(
        store.saveCustomBrush(makeCustomBrush({ id: 'bad', customTipDataUrl: 'javascript:alert(1)' })),
      ).rejects.toThrow();
    } finally {
      store.close();
    }
  });

  it('round-trips .gurat v3 customBrushes and strips lockedSource brushes when requested', () => {
    const project = createDefaultProject('proj-custom-brushes', 'Custom Brush Scene');
    const freeBrush = makeCustomBrush({ id: 'free-brush', lockedSource: false });
    const lockedBrush = makeCustomBrush({ id: 'locked-brush', lockedSource: true });
    project.customBrushes = [freeBrush, lockedBrush];

    const serialized = serializeGuratProject(project);
    const parsed = deserializeGuratProject(serialized);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.project.customBrushes?.map((b) => b.id)).toEqual(['free-brush', 'locked-brush']);

    // Verify stripLockedBrushes behavior via GuratEngine prototype method without needing WebGL
    const freeStroke = makeStroke('s-free', 'free-brush', [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ]);
    const lockedStroke = makeStroke('s-locked', 'locked-brush', [
      { position: [1, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ]);
    const builtInStroke = makeStroke('s-builtin', 'technical-pen', [
      { position: [2, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ]);

    brushRegistry.setProjectBrushes([freeBrush, lockedBrush]);
    const fakeThis = {
      projectId: 'p-export',
      projectName: 'Export Test',
      stage: {
        serialize: () => ({
          activeGroupId: 'group-1',
          environment: project.environment,
          groups: project.groups,
        }),
      },
      guides: {
        serialize: () => ({
          activeGuideId: null,
          defaultPlaneMode: 'view',
          guideLock: false,
          isolate: false,
          guides: [],
        }),
      },
      canvases: {
        serialize: () => ({ canvases: [], activeCanvasId: null }),
      },
      cameraRig: { getState: () => project.camera },
      tools: { getMirror: () => project.mirror },
      fills: new Map(),
      bookmarks: { serialize: () => [] },
      lights: null,
      strokes: new Map([
        [freeStroke.id, freeStroke],
        [lockedStroke.id, lockedStroke],
        [builtInStroke.id, builtInStroke],
      ]),
    };

    const fullExport = GuratEngine.prototype.getExportableProject.call(fakeThis);
    expect(fullExport.customBrushes?.map((b) => b.id)).toEqual(['free-brush', 'locked-brush']);

    const publicExport = GuratEngine.prototype.getExportableProject.call(fakeThis, {
      stripLockedBrushes: true,
    });
    expect(publicExport.customBrushes?.map((b) => b.id)).toEqual(['free-brush']);

    // Invalid customBrushes in .gurat are rejected cleanly
    const badProjectRaw = JSON.stringify({
      ...project,
      customBrushes: [makeCustomBrush({ customTipDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })],
    });
    expect(deserializeGuratProject(badProjectRaw).ok).toBe(false);
  });
});
