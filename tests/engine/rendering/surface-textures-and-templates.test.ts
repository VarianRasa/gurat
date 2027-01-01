import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import {
  createDefaultProject,
  type SurfaceTextureId,
} from '../../../src/engine/core/types';
import {
  StageManager,
  SURFACE_TEXTURES,
} from '../../../src/engine/stage/StageManager';
import {
  serializeGuratProject,
  deserializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { PostProcessingPipeline } from '../../../src/engine/rendering/PostProcessingPipeline';
import {
  STARTER_TEMPLATES,
  createProjectFromTemplate,
  type StarterTemplateId,
} from '../../../src/engine/core/StarterTemplates';

const ALL_TEXTURES: readonly SurfaceTextureId[] = [
  'smooth',
  'watercolor',
  'sketchbook',
  'canvas-weave',
  'blueprint',
  'dot-grid',
];

function createMockRenderer() {
  const size = new THREE.Vector2(800, 600);
  const render = vi.fn();
  const renderer = {
    getSize: (target: THREE.Vector2) => target.copy(size),
    getPixelRatio: () => 1,
    getRenderTarget: () => null,
    setRenderTarget: vi.fn(),
    getClearColor: (target: THREE.Color) => target.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor: vi.fn(),
    clear: vi.fn(),
    render,
    autoClear: true,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    shadowMap: { enabled: true, autoUpdate: true },
    capabilities: { maxTextureSize: 4096 },
    getContext: () => ({}),
    extensions: { has: () => true, get: () => null },
  } as unknown as THREE.WebGLRenderer;
  return { renderer, render };
}

function countBraceBalance(source: string): number {
  let depth = 0;
  for (const ch of source) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
  }
  return depth;
}

describe('Surface textures (StageManager & GuratSerializer)', () => {
  it('exposes all 6 SURFACE_TEXTURES presets with no em dashes', () => {
    expect(SURFACE_TEXTURES.map((t) => t.id)).toEqual(ALL_TEXTURES);
    for (const preset of SURFACE_TEXTURES) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.name).not.toContain('\u2014');
      expect(preset.description).not.toContain('\u2014');
      expect(preset.defaultIntensity).toBeGreaterThanOrEqual(0);
      expect(preset.defaultIntensity).toBeLessThanOrEqual(1);
    }
    expect(SURFACE_TEXTURES[0].defaultIntensity).toBe(0);
  });

  it('auto-enables grain and fills defaultIntensity when switching away from smooth', () => {
    const stage = new StageManager();
    expect(stage.getEnvironment().surfaceTexture).toBe('smooth');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(false);

    stage.updateEnvironment({ paperGrainIntensity: 0 });
    stage.updateEnvironment({ surfaceTexture: 'watercolor' });
    expect(stage.getEnvironment().surfaceTexture).toBe('watercolor');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(true);
    expect(stage.getEnvironment().paperGrainIntensity).toBeCloseTo(0.26, 4);

    // Explicit paperGrainEnabled override is respected.
    stage.updateEnvironment({ surfaceTexture: 'blueprint', paperGrainEnabled: false });
    expect(stage.getEnvironment().surfaceTexture).toBe('blueprint');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(false);

    // Explicit intensity override is respected even if low.
    stage.updateEnvironment({ surfaceTexture: 'dot-grid', paperGrainIntensity: 0.42 });
    expect(stage.getEnvironment().surfaceTexture).toBe('dot-grid');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(true);
    expect(stage.getEnvironment().paperGrainIntensity).toBeCloseTo(0.42, 4);

    // Switching back to smooth disables paperGrainEnabled unless overridden.
    stage.updateEnvironment({ surfaceTexture: 'smooth' });
    expect(stage.getEnvironment().surfaceTexture).toBe('smooth');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(false);

    // Turning Paper Grain off without specifying surfaceTexture resets surfaceTexture to 'smooth'.
    stage.updateEnvironment({ surfaceTexture: 'watercolor' });
    expect(stage.getEnvironment().surfaceTexture).toBe('watercolor');
    expect(stage.getEnvironment().paperGrainEnabled).toBe(true);
    stage.updateEnvironment({ paperGrainEnabled: false });
    expect(stage.getEnvironment().paperGrainEnabled).toBe(false);
    expect(stage.getEnvironment().surfaceTexture).toBe('smooth');

    // Invalid IDs are ignored.
    stage.updateEnvironment({
      surfaceTexture: 'not-a-texture' as SurfaceTextureId,
    });
    expect(stage.getEnvironment().surfaceTexture).toBe('smooth');
  });

  it('round-trips all 6 textures via GuratSerializer and preserves legacy grain fallback', () => {
    for (const texId of ALL_TEXTURES) {
      const project = createDefaultProject(`proj-${texId}`, `Test ${texId}`);
      project.environment.surfaceTexture = texId;
      project.environment.paperGrainEnabled = texId !== 'smooth';
      project.environment.paperGrainIntensity = texId === 'smooth' ? 0 : 0.25;

      const json = serializeGuratProject(project);
      const parsed = deserializeGuratProject(json);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.project.environment.surfaceTexture).toBe(texId);
    }

    // Legacy v2/v3 payload with paperGrainEnabled: true and no surfaceTexture -> 'sketchbook'.
    const base = createDefaultProject('legacy-grain', 'Legacy Grain');
    const legacyEnv = { ...base.environment, paperGrainEnabled: true };
    delete (legacyEnv as { surfaceTexture?: SurfaceTextureId }).surfaceTexture;
    const legacyPayload = JSON.stringify({
      ...base,
      environment: legacyEnv,
    });
    const legacyRes = deserializeGuratProject(legacyPayload);
    expect(legacyRes.ok).toBe(true);
    if (!legacyRes.ok) return;
    expect(legacyRes.project.environment.surfaceTexture).toBe('sketchbook');

    // Legacy payload with paperGrainEnabled: false and no surfaceTexture -> 'smooth'.
    const legacyOffEnv = { ...base.environment, paperGrainEnabled: false };
    delete (legacyOffEnv as { surfaceTexture?: SurfaceTextureId }).surfaceTexture;
    const legacyOffRes = deserializeGuratProject(
      JSON.stringify({ ...base, environment: legacyOffEnv }),
    );
    expect(legacyOffRes.ok).toBe(true);
    if (!legacyOffRes.ok) return;
    expect(legacyOffRes.project.environment.surfaceTexture).toBe('smooth');
  });
});

describe('PostProcessingPipeline surfaceTexture uniform & bypass', () => {
  it('activates only when grain/texture is active with positive intensity and maps uTextureType', () => {
    const { renderer, render } = createMockRenderer();
    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);
    const internals = pipeline as unknown as {
      paperGrainPass: {
        enabled: boolean;
        uniforms: Record<string, { value: unknown }>;
        material: { fragmentShader: string };
      } | null;
    };

    expect(pipeline.getConfig().surfaceTexture).toBe('smooth');
    expect(pipeline.isBypassed()).toBe(true);

    // Zero intensity bypasses even for non-smooth textures.
    pipeline.setConfig({
      surfaceTexture: 'blueprint',
      paperGrainEnabled: true,
      paperGrainIntensity: 0,
    });
    expect(pipeline.isBypassed()).toBe(true);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    pipeline.render(scene, camera);
    expect(render).toHaveBeenCalledTimes(1);

    // Non-smooth texture with intensity > 0 activates even when paperGrainEnabled is false.
    pipeline.setConfig({
      surfaceTexture: 'dot-grid',
      paperGrainEnabled: false,
      paperGrainIntensity: 0.28,
    });
    expect(pipeline.isBypassed()).toBe(false);

    // Verify uTextureType mapping for all 6 textures.
    const expectedIndex: Record<SurfaceTextureId, number> = {
      smooth: 0,
      watercolor: 1,
      sketchbook: 2,
      'canvas-weave': 3,
      blueprint: 4,
      'dot-grid': 5,
    };

    for (const texId of ALL_TEXTURES) {
      pipeline.setConfig({
        surfaceTexture: texId,
        paperGrainEnabled: true,
        paperGrainIntensity: 0.25,
      });
      pipeline.render(scene, camera);
      expect(internals.paperGrainPass?.enabled).toBe(true);
      expect(internals.paperGrainPass?.uniforms.uTextureType.value).toBe(expectedIndex[texId]);
    }

    const frag = internals.paperGrainPass?.material.fragmentShader ?? '';
    expect(countBraceBalance(frag)).toBe(0);
    expect(frag).not.toMatch(/\b(dFdx|dFdy|fwidth)\b/);
    expect(frag).toContain('uTextureType');

    // Invalid surfaceTexture leaves existing config unchanged.
    pipeline.setConfig({ surfaceTexture: 'bogus' as SurfaceTextureId });
    expect(pipeline.getConfig().surfaceTexture).toBe('dot-grid');

    pipeline.dispose();
  });
});

describe('StarterTemplates', () => {
  const EXPECTED_IDS: readonly StarterTemplateId[] = [
    'blank-3d',
    'sketchbook-studio',
    'isometric-room',
    'shadow-box-stage',
    'cafe-4x6',
    'gurat-mascot-3d',
  ];

  it('lists all 6 templates with clean copy (no em dashes)', () => {
    expect(STARTER_TEMPLATES.map((t) => t.id)).toEqual(EXPECTED_IDS);
    for (const tpl of STARTER_TEMPLATES) {
      expect(tpl.name.length).toBeGreaterThan(0);
      expect(tpl.subtitle.length).toBeGreaterThan(0);
      expect(tpl.name).not.toContain('\u2014');
      expect(tpl.subtitle).not.toContain('\u2014');
      expect(tpl.accentColor).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it('builds valid schema v3/v4 projects for all 5 templates that round-trip cleanly', () => {
    for (const tplId of EXPECTED_IDS) {
      const project = createProjectFromTemplate(`tpl-${tplId}`, `My ${tplId}`, tplId);
      expect([3, 4]).toContain(project.schemaVersion);
      expect(project.app).toBe('gurat');
      expect(project.id).toBe(`tpl-${tplId}`);
      expect(project.name).toBe(`My ${tplId}`);

      const json = serializeGuratProject(project);
      const parsed = deserializeGuratProject(json);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.project.canvases).toHaveLength(project.canvases.length);
      expect(parsed.project.lights).toHaveLength(project.lights.length);
      expect(parsed.project.fills).toHaveLength(project.fills.length);
      expect(parsed.project.strokes).toHaveLength(project.strokes.length);
      expect(parsed.project.environment.surfaceTexture).toBe(project.environment.surfaceTexture);
    }

    const blank = createProjectFromTemplate('b', 'Blank', 'blank-3d');
    expect(blank.defaultPlaneMode).toBe('view');
    expect(blank.environment.presetId).toBe('paper-white');
    expect(blank.environment.surfaceTexture).toBe('smooth');
    expect(blank.canvases).toHaveLength(0);

    const sketch = createProjectFromTemplate('s', 'Sketch', 'sketchbook-studio');
    expect(sketch.defaultPlaneMode).toBe('view');
    expect(sketch.environment.backgroundColor).toBe('#f4efe6');
    expect(sketch.environment.surfaceTexture).toBe('sketchbook');
    expect(sketch.environment.paperGrainEnabled).toBe(true);
    expect(sketch.environment.paperGrainIntensity).toBeCloseTo(0.24, 4);

    const iso = createProjectFromTemplate('i', 'Iso', 'isometric-room');
    expect(iso.environment.backgroundColor).toBe('#e8edf2');
    expect(iso.environment.surfaceTexture).toBe('dot-grid');
    expect(iso.environment.paperGrainEnabled).toBe(true);
    expect(iso.environment.paperGrainIntensity).toBeCloseTo(0.22, 4);
    expect(iso.camera.azimuth).toBeCloseTo(Math.PI / 4, 4);
    expect(iso.camera.polar).toBeCloseTo(Math.PI / 3, 4);
    expect(iso.camera.distance).toBe(11);
    expect(iso.activeCanvasId).toBeNull();
    expect(iso.canvases).toHaveLength(2);
    expect(iso.canvases[0].name).toBe('Back Wall');
    expect(iso.canvases[0].position).toEqual([0, 2, -2.5]);
    expect(iso.canvases[0].rotation).toEqual([0, 0, 0]);
    expect(iso.canvases[0].clipToBounds).toBe(false);
    expect(iso.canvases[1].name).toBe('Left Wall');
    expect(iso.canvases[1].position).toEqual([-2.5, 2, 0]);
    expect(iso.canvases[1].rotation[1]).toBeCloseTo(Math.PI / 2, 4);
    expect(iso.canvases[1].clipToBounds).toBe(false);

    const shadowBox = createProjectFromTemplate('sb', 'Shadow Box', 'shadow-box-stage');
    expect(shadowBox.environment.backgroundColor).toBe('#1e2430');
    expect(shadowBox.environment.surfaceTexture).toBe('watercolor');
    expect(shadowBox.environment.paperGrainEnabled).toBe(true);
    expect(shadowBox.environment.paperGrainIntensity).toBeCloseTo(0.18, 4);
    expect(shadowBox.environment.bloomEnabled).toBe(true);
    expect(shadowBox.environment.bloomStrength).toBeCloseTo(0.65, 4);
    expect(shadowBox.canvases).toHaveLength(2);
    const portal = shadowBox.canvases.find((c) => c.isPortalFrame);
    expect(portal).toBeDefined();
    expect(portal?.width).toBe(3.2);
    expect(portal?.height).toBe(3.2);
    expect(portal?.position).toEqual([0, 1.6, 1.2]);
    const backdrop = shadowBox.canvases.find((c) => !c.isPortalFrame);
    expect(backdrop?.position).toEqual([0, 1.6, -1.5]);
    expect(shadowBox.fills).toHaveLength(1);
    expect(shadowBox.fills[0].holes).toHaveLength(1);
    expect(shadowBox.fills[0].canvasId).toBe(portal?.id);
    expect(shadowBox.strokes).toHaveLength(1);
    expect(shadowBox.strokes[0].canvasId).toBe(portal?.id);
    expect(shadowBox.lights).toHaveLength(1);
    expect(shadowBox.lights[0].kind).toBe('point');
    expect(shadowBox.lights[0].color).toBe('#ffd28a');
    expect(shadowBox.lights[0].position).toEqual([0, 2.8, 0.2]);
    expect(shadowBox.lights[0].intensity).toBeCloseTo(3.2, 4);
    expect(shadowBox.lights[0].castGroundPool).toBe(true);
  });
});
