import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import {
  StrokeMaterialFactory,
  type GuratMaterialUniforms,
} from '../../../src/engine/brushes/StrokeMaterialFactory';
import { createDefaultMaterial } from '../../../src/engine/core/types';
import { PostProcessingPipeline } from '../../../src/engine/rendering/PostProcessingPipeline';

function countBraceBalance(source: string): number {
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    if (depth < 0) return -1;
  }
  return depth;
}

function createMockRenderer(opts?: {
  width?: number;
  height?: number;
  dpr?: number;
  onRender?: (scene: THREE.Scene, camera: THREE.Camera) => void;
}) {
  let width = opts?.width ?? 800;
  let height = opts?.height ?? 600;
  let dpr = opts?.dpr ?? 2;
  const clearColor = new THREE.Color('#f5f5f7');
  let clearAlpha = 1;
  let currentRenderTarget: THREE.WebGLRenderTarget | null = null;
  const initialRenderTarget = currentRenderTarget;

  const renderer = {
    autoClear: true,
    autoClearColor: true,
    autoClearDepth: true,
    autoClearStencil: true,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1,
    shadowMap: {
      enabled: true,
      autoUpdate: true,
    },
    state: {
      buffers: {
        stencil: {
          setTest: vi.fn(),
          setFunc: vi.fn(),
        },
      },
    },
    getSize: vi.fn((target: THREE.Vector2) => target.set(width, height)),
    setSize: vi.fn((w: number, h: number) => {
      width = w;
      height = h;
    }),
    getPixelRatio: vi.fn(() => dpr),
    setPixelRatio: vi.fn((ratio: number) => {
      dpr = ratio;
    }),
    getClearColor: vi.fn((target: THREE.Color) => target.copy(clearColor)),
    setClearColor: vi.fn((color: THREE.ColorRepresentation, alpha?: number) => {
      clearColor.set(color);
      if (alpha !== undefined) {
        clearAlpha = alpha;
      }
    }),
    getClearAlpha: vi.fn(() => clearAlpha),
    setClearAlpha: vi.fn((alpha: number) => {
      clearAlpha = alpha;
    }),
    getRenderTarget: vi.fn(() => currentRenderTarget),
    setRenderTarget: vi.fn((target: THREE.WebGLRenderTarget | null) => {
      currentRenderTarget = target;
    }),
    clear: vi.fn(),
    clearDepth: vi.fn(),
    render: vi.fn((scene: THREE.Scene, camera: THREE.Camera) => {
      opts?.onRender?.(scene, camera);
    }),
  };

  return {
    renderer: renderer as unknown as THREE.WebGLRenderer,
    mocks: renderer,
    getState: () => ({
      width,
      height,
      dpr,
      clearColorHex: clearColor.getHexString(),
      clearAlpha,
      currentRenderTarget,
      initialRenderTarget,
    }),
  };
}

interface PipelineInternals {
  composer: {
    passes: unknown[];
    render: (...args: unknown[]) => void;
    dispose: () => void;
    setSize: (w: number, h: number) => void;
    setPixelRatio: (dpr: number) => void;
    renderTarget1: THREE.WebGLRenderTarget;
    renderTarget2: THREE.WebGLRenderTarget;
  } | null;
  renderPass: unknown;
  bloomPass: {
    threshold: number;
    strength: number;
    render: (...args: unknown[]) => void;
    dispose: () => void;
    setSize: (w: number, h: number) => void;
    renderTargetsHorizontal: THREE.WebGLRenderTarget[];
  } | null;
  glowTarget: THREE.WebGLRenderTarget | null;
  bloomCompositePass: {
    enabled: boolean;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  dofPass: {
    enabled: boolean;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  pixelatePass: {
    enabled: boolean;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  paperGrainPass: {
    enabled: boolean;
    uniforms: Record<string, { value: unknown }>;
    material: THREE.ShaderMaterial;
    dispose: () => void;
  } | null;
  outputPass: {
    enabled: boolean;
    material: THREE.RawShaderMaterial;
    dispose: () => void;
  } | null;
  occluderMaterial: THREE.MeshBasicMaterial | null;
  cutoutOccluders: Map<THREE.Texture, Map<number, THREE.MeshBasicMaterial>>;
}

describe('StrokeMaterialFactory toon shading & fills', () => {
  it('shares uToonEnabled across shaded stroke, cutout stroke, and fill materials without recreating them', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);

    expect(factory.isToonEnabled()).toBe(false);

    const shadedStroke = factory.createMaterial(
      { ...createDefaultMaterial(), mode: 'shaded' },
      'solid',
    );
    const cutoutStroke = factory.createMaterial(
      { ...createDefaultMaterial(), mode: 'cutout' },
      'leaf',
    );
    const fillShaded = factory.createFillMaterial({
      ...createDefaultMaterial(),
      mode: 'shaded',
      pattern: 'dot',
    });
    const shadelessStroke = factory.createMaterial(
      { ...createDefaultMaterial(), mode: 'shadeless' },
      'solid',
    );
    const glowStroke = factory.createMaterial(
      { ...createDefaultMaterial(), mode: 'glow' },
      'solid',
    );

    const uShaded = (shadedStroke.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled;
    const uCutout = (cutoutStroke.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled;
    const uFill = (fillShaded.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled;

    expect(uShaded).toBeDefined();
    expect(uCutout).toBe(uShaded);
    expect(uFill).toBe(uShaded);
    expect(uShaded?.value).toBe(0);

    expect((shadelessStroke.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled).toBeUndefined();
    expect((glowStroke.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled).toBeUndefined();

    // Compile shader on standard material and verify Three.js r188 chunk patching
    const shaders: THREE.WebGLProgramParametersWithUniforms[] = [];
    for (const mat of [shadedStroke, cutoutStroke, fillShaded]) {
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      } as THREE.WebGLProgramParametersWithUniforms;
      mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      shaders.push(shader);

      expect(shader.uniforms.uToonEnabled).toBe(uShaded);
      expect(shader.fragmentShader).toContain('uniform float uToonEnabled;');
      expect(shader.fragmentShader).toContain('uToonEnabled > 0.5');
      expect(shader.fragmentShader).toContain('smoothstep');
      expect(shader.fragmentShader).toContain('reflectedLight.directDiffuse');
      expect(shader.fragmentShader).toContain('RECIPROCAL_PI');
      expect(shader.fragmentShader).toContain('guratAcesFilmic');
      expect(mat.toneMapped).toBe(false);
      expect(shader.fragmentShader).not.toBe(THREE.ShaderLib.standard.fragmentShader);
      expect(countBraceBalance(shader.vertexShader)).toBe(0);
      expect(countBraceBalance(shader.fragmentShader)).toBe(0);
    }

    // Shadeless and glow materials stay un-tonemapped (no ACESFilmic injection)
    for (const unlitMat of [shadelessStroke, glowStroke]) {
      expect(unlitMat.toneMapped).toBe(false);
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.basic.vertexShader,
        fragmentShader: THREE.ShaderLib.basic.fragmentShader,
      } as THREE.WebGLProgramParametersWithUniforms;
      unlitMat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      expect(shader.fragmentShader).not.toContain('guratAcesFilmic');
      expect(countBraceBalance(shader.fragmentShader)).toBe(0);
    }

    // Toggling updates every existing material and compiled shader uniform in place
    factory.setToonEnabled(true);
    expect(factory.isToonEnabled()).toBe(true);
    expect(uShaded?.value).toBe(1);
    expect(uCutout?.value).toBe(1);
    expect(uFill?.value).toBe(1);
    for (const shader of shaders) {
      expect(shader.uniforms.uToonEnabled.value).toBe(1);
    }

    // Newly created shaded material inherits enabled state
    const laterFill = factory.createFillMaterial({ ...createDefaultMaterial(), mode: 'shaded' });
    expect((laterFill.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled).toBe(uShaded);
    expect((laterFill.userData.guratUniforms as GuratMaterialUniforms).uToonEnabled?.value).toBe(1);

    factory.setToonEnabled(false);
    expect(factory.isToonEnabled()).toBe(false);
    expect(uShaded?.value).toBe(0);
    for (const shader of shaders) {
      expect(shader.uniforms.uToonEnabled.value).toBe(0);
    }

    factory.dispose();
    textures.dispose();
  });

  it('creates fill materials using solid grain and polygonOffset to prevent z-fighting', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);

    const fill = factory.createFillMaterial({
      ...createDefaultMaterial(),
      color: '#ffffff',
      opacity: 1,
      mode: 'shaded',
    }) as THREE.MeshStandardMaterial;

    expect(fill.userData.guratGrainId).toBe('solid');
    expect(fill.map).toBe(textures.getTexture('solid'));
    expect(fill.polygonOffset).toBe(true);
    expect(fill.polygonOffsetFactor).toBe(1);
    expect(fill.polygonOffsetUnits).toBe(1);
    expect(fill.transparent).toBe(false);
    expect(fill.depthWrite).toBe(true);

    factory.dispose();
    textures.dispose();
  });

  it('applies non-destructive opacity multipliers and Ref ghost cool-blue tinting', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);

    const originalHex = '#ef4444';
    const mat = factory.createMaterial(
      { ...createDefaultMaterial(), color: originalHex, opacity: 1, mode: 'shaded' },
      'solid',
    ) as THREE.MeshStandardMaterial;

    const expectedBase = new THREE.Color(originalHex);
    expect((mat.userData.guratBaseColor as THREE.Color).getHexString()).toBe(
      expectedBase.getHexString(),
    );
    expect(mat.transparent).toBe(false);
    expect(mat.depthWrite).toBe(true);

    // Scaling opacity from 1 -> 0.8 * 0.25 = 0.2 flips transparent and bumps version
    const v0 = mat.version;
    factory.applyRenderModifiers(mat, 0.8, 0.25, false);
    expect(mat.opacity).toBeCloseTo(0.2);
    expect(mat.transparent).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(mat.version).toBeGreaterThan(v0);
    expect(mat.color.getHexString()).toBe(expectedBase.getHexString());

    // Applying Ref ghost tint shifts color cooler/bluer without mutating guratBaseColor
    const v1 = mat.version;
    factory.applyRenderModifiers(mat, 0.8, 0.25, true);
    expect(mat.version).toBe(v1); // transparent did not flip
    expect((mat.userData.guratBaseColor as THREE.Color).getHexString()).toBe(
      expectedBase.getHexString(),
    );
    expect(mat.color.getHexString()).not.toBe(expectedBase.getHexString());
    expect(mat.color.b).toBeGreaterThan(expectedBase.b);
    expect(mat.color.r).toBeLessThan(expectedBase.r);

    // Restoring refTinted: false, opacityMultiplier: 1 restores exact base color and opaque state
    factory.applyRenderModifiers(mat, 1, 1, false);
    expect(mat.color.getHexString()).toBe(expectedBase.getHexString());
    expect(mat.opacity).toBe(1);
    expect(mat.transparent).toBe(false);
    expect(mat.depthWrite).toBe(true);
    expect(mat.version).toBeGreaterThan(v1);

    // updateMaterial refreshes guratBaseColor for subsequent restores
    factory.updateMaterial(mat, {
      ...createDefaultMaterial(),
      color: '#10b981',
      opacity: 1,
      mode: 'shaded',
    });
    factory.applyRenderModifiers(mat, 1, 0.25, true);
    factory.applyRenderModifiers(mat, 1, 1, false);
    expect(mat.color.getHexString()).toBe(new THREE.Color('#10b981').getHexString());

    factory.dispose();
    textures.dispose();
  });
});

describe('PostProcessingPipeline (Review Focus #4)', () => {
  it('bypasses EffectComposer and calls renderer.render once when all effects are disabled', () => {
    const { renderer, mocks } = createMockRenderer();
    const pipeline = new PostProcessingPipeline(renderer, 800, 600, 2);
    const internals = pipeline as unknown as PipelineInternals;

    expect(pipeline.getConfig()).toEqual({
      bloomEnabled: false,
      bloomStrength: 0.65,
      paperGrainEnabled: false,
      paperGrainIntensity: 0.18,
      surfaceTexture: 'smooth',
      dofEnabled: false,
      dofFocus: 10,
      dofAperture: 0.002,
      pixelateEnabled: false,
      pixelateSize: 4,
    });
    expect(pipeline.isBypassed()).toBe(true);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    pipeline.render(scene, camera);

    expect(mocks.render).toHaveBeenCalledTimes(1);
    expect(mocks.render).toHaveBeenCalledWith(scene, camera);
    expect(internals.composer).toBeNull();
    expect(internals.bloomPass).toBeNull();
    expect(internals.glowTarget).toBeNull();

    pipeline.dispose();
  });

  it('swaps non-glow meshes to a shared black depth-occluder during bloom pass and restores all state afterward', () => {
    const glowMat = new THREE.MeshBasicMaterial({ color: '#ff0000' });
    glowMat.userData.guratMode = 'glow';
    const shadedMat = new THREE.MeshStandardMaterial({ color: '#ffffff' });
    shadedMat.userData.guratMode = 'shaded';
    const shadelessMat = new THREE.MeshBasicMaterial({ color: '#00ff00' });
    shadelessMat.userData.guratMode = 'shadeless';
    const meshUserDataGlowMat = new THREE.MeshBasicMaterial({ color: '#0000ff' });
    const multiA = new THREE.MeshStandardMaterial({ color: '#aaaaaa' });
    const multiB = new THREE.MeshBasicMaterial({ color: '#ffaa00' });
    multiB.userData.guratMode = 'glow';
    const multiArray = [multiA, multiB];
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.2 });
    const helperLineMat = new THREE.LineBasicMaterial({ color: '#94a3b8' });

    const glowMesh = new THREE.Mesh(new THREE.BoxGeometry(), glowMat);
    const shadedMesh = new THREE.Mesh(new THREE.BoxGeometry(), shadedMat);
    const shadelessMesh = new THREE.Mesh(new THREE.BoxGeometry(), shadelessMat);
    const meshTaggedGlow = new THREE.Mesh(new THREE.BoxGeometry(), meshUserDataGlowMat);
    meshTaggedGlow.userData.guratMode = 'glow';
    const multiMesh = new THREE.Mesh(new THREE.BoxGeometry(), multiArray);
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(), shadowMat);
    const gridLines = new THREE.LineSegments(new THREE.BufferGeometry(), helperLineMat);

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color('#ffffff');
    scene.background = bgColor;
    scene.add(glowMesh, shadedMesh, shadelessMesh, meshTaggedGlow, multiMesh, shadowPlane, gridLines);

    const camera = new THREE.PerspectiveCamera();

    const capturedPassStates: Array<{
      renderTarget: THREE.WebGLRenderTarget | null;
      glowMeshMat: THREE.Material | THREE.Material[];
      shadedMeshMat: THREE.Material | THREE.Material[];
      shadelessMeshMat: THREE.Material | THREE.Material[];
      meshTaggedGlowMat: THREE.Material | THREE.Material[];
      multiMeshMat: THREE.Material | THREE.Material[];
      shadowPlaneVisible: boolean;
      gridLinesVisible: boolean;
      sceneBackground: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
      clearAlpha: number;
    }> = [];

    const { renderer, mocks, getState } = createMockRenderer({
      width: 800,
      height: 600,
      dpr: 2,
      onRender: (renderScene) => {
        if (renderScene !== scene) return;
        capturedPassStates.push({
          renderTarget: getState().currentRenderTarget,
          glowMeshMat: glowMesh.material,
          shadedMeshMat: shadedMesh.material,
          shadelessMeshMat: shadelessMesh.material,
          meshTaggedGlowMat: meshTaggedGlow.material,
          multiMeshMat: multiMesh.material,
          shadowPlaneVisible: shadowPlane.visible,
          gridLinesVisible: gridLines.visible,
          sceneBackground: scene.background,
          clearAlpha: getState().clearAlpha,
        });
      },
    });

    const pipeline = new PostProcessingPipeline(renderer, 800, 600, 2);
    pipeline.setConfig({ bloomEnabled: true, bloomStrength: 0.85 });
    expect(pipeline.isBypassed()).toBe(false);

    pipeline.render(scene, camera);

    const internals = pipeline as unknown as PipelineInternals;
    expect(internals.composer).not.toBeNull();
    expect(internals.bloomPass).not.toBeNull();
    expect(internals.glowTarget).not.toBeNull();
    expect(internals.glowTarget?.width).toBe(800); // half of 800 * 2
    expect(internals.glowTarget?.height).toBe(600); // half of 600 * 2
    expect(internals.bloomPass?.threshold).toBe(0);
    expect(internals.bloomPass?.strength).toBeCloseTo(0.85);

    // First scene render is the glow-mask pass into glowTarget
    const glowPass = capturedPassStates[0];
    expect(glowPass.renderTarget).toBe(internals.glowTarget);
    expect(glowPass.sceneBackground).toBeNull();
    expect(glowPass.clearAlpha).toBe(0);

    // Glow meshes keep original materials
    expect(glowPass.glowMeshMat).toBe(glowMat);
    expect(glowPass.meshTaggedGlowMat).toBe(meshUserDataGlowMat);

    // Non-glow meshes swap to the exact same shared black MeshBasicMaterial occluder
    expect(glowPass.shadedMeshMat).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(glowPass.shadedMeshMat).toBe(glowPass.shadelessMeshMat);
    expect((glowPass.shadedMeshMat as THREE.MeshBasicMaterial).color.getHex()).toBe(0x000000);
    expect(Array.isArray(glowPass.multiMeshMat)).toBe(true);
    expect((glowPass.multiMeshMat as THREE.Material[])[0]).toBe(glowPass.shadedMeshMat);
    expect((glowPass.multiMeshMat as THREE.Material[])[1]).toBe(multiB);

    // Non-occluding helpers hidden during glow pass
    expect(glowPass.shadowPlaneVisible).toBe(false);
    expect(glowPass.gridLinesVisible).toBe(false);

    // Main RenderPass sees restored original materials & visibility
    expect(capturedPassStates).toHaveLength(2);
    const mainPass = capturedPassStates[1];
    expect(mainPass.shadedMeshMat).toBe(shadedMat);
    expect(mainPass.shadelessMeshMat).toBe(shadelessMat);
    expect(mainPass.multiMeshMat).toBe(multiArray);
    expect(mainPass.shadowPlaneVisible).toBe(true);
    expect(mainPass.gridLinesVisible).toBe(true);
    expect(mainPass.sceneBackground).toBe(bgColor);

    // After render() completes, everything is restored
    expect(glowMesh.material).toBe(glowMat);
    expect(shadedMesh.material).toBe(shadedMat);
    expect(shadelessMesh.material).toBe(shadelessMat);
    expect(meshTaggedGlow.material).toBe(meshUserDataGlowMat);
    expect(multiMesh.material).toBe(multiArray);
    expect(shadowPlane.visible).toBe(true);
    expect(gridLines.visible).toBe(true);
    expect(scene.background).toBe(bgColor);
    expect(getState().clearColorHex).toBe('f5f5f7');
    expect(getState().clearAlpha).toBe(1);
    expect(getState().currentRenderTarget).toBeNull();
    expect(mocks.shadowMap.autoUpdate).toBe(true);
    expect(mocks.autoClear).toBe(true);

    pipeline.dispose();
  });

  it('restores ALL original mesh materials and renderer state in finally even if rendering throws', () => {
    const shadedMat = new THREE.MeshStandardMaterial({ color: '#222222' });
    const glowMat = new THREE.MeshBasicMaterial({ color: '#ff00ff' });
    glowMat.userData.guratMode = 'glow';
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowMaterial());
    const grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());

    const shadedMesh = new THREE.Mesh(new THREE.BoxGeometry(), shadedMat);
    const glowMesh = new THREE.Mesh(new THREE.BoxGeometry(), glowMat);
    const scene = new THREE.Scene();
    const bgColor = new THREE.Color('#112233');
    scene.background = bgColor;
    scene.add(shadedMesh, glowMesh, shadowPlane, grid);
    const camera = new THREE.PerspectiveCamera();

    const { renderer, mocks, getState } = createMockRenderer({
      onRender: (renderScene) => {
        if (renderScene !== scene) return;
        // Confirm swap occurred right before throwing
        expect(shadedMesh.material).not.toBe(shadedMat);
        expect(shadowPlane.visible).toBe(false);
        expect(grid.visible).toBe(false);
        throw new Error('simulated WebGL draw failure');
      },
    });

    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);
    pipeline.setConfig({ bloomEnabled: true });

    expect(() => pipeline.render(scene, camera)).toThrow('simulated WebGL draw failure');

    expect(shadedMesh.material).toBe(shadedMat);
    expect(glowMesh.material).toBe(glowMat);
    expect(shadowPlane.visible).toBe(true);
    expect(grid.visible).toBe(true);
    expect(scene.background).toBe(bgColor);
    expect(getState().clearColorHex).toBe('f5f5f7');
    expect(getState().clearAlpha).toBe(1);
    expect(getState().currentRenderTarget).toBeNull();
    expect(mocks.shadowMap.autoUpdate).toBe(true);
    expect(mocks.autoClear).toBe(true);

    pipeline.dispose();
  });

  it('supports skippable paper grain pass without initializing bloom when only grain is enabled', () => {
    const { renderer, mocks } = createMockRenderer({ width: 500, height: 400, dpr: 1.5 });
    const pipeline = new PostProcessingPipeline(renderer, 500, 400, 1.5);
    const internals = pipeline as unknown as PipelineInternals;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();

    pipeline.setConfig({ paperGrainEnabled: true, paperGrainIntensity: 0.35 });
    expect(pipeline.isBypassed()).toBe(false);

    // Skipping paper grain when bloom is off bypasses composer completely
    pipeline.render(scene, camera, { skipPaperGrain: true });
    expect(mocks.render).toHaveBeenCalledTimes(1);
    expect(internals.composer).toBeNull();
    expect(internals.bloomPass).toBeNull();

    // Rendering with paper grain enabled runs composer without allocating bloom
    pipeline.render(scene, camera);
    expect(internals.composer).not.toBeNull();
    expect(internals.bloomPass).toBeNull();
    expect(internals.glowTarget).toBeNull();
    expect(internals.paperGrainPass?.enabled).toBe(true);
    expect(internals.paperGrainPass?.uniforms.uIntensity.value).toBeCloseTo(0.35);
    expect(countBraceBalance(internals.paperGrainPass?.material.fragmentShader ?? '')).toBe(0);

    // Enabling bloom alongside skipPaperGrain runs bloom while disabling paper grain for that frame
    pipeline.setConfig({ bloomEnabled: true });
    pipeline.render(scene, camera, { skipPaperGrain: true });
    expect(internals.bloomCompositePass?.enabled).toBe(true);
    expect(internals.paperGrainPass?.enabled).toBe(false);

    pipeline.render(scene, camera);
    expect(internals.paperGrainPass?.enabled).toBe(true);

    pipeline.dispose();
  });

  it('clamps config values, resizes half-res bloom targets cleanly, and disposes idempotently', () => {
    const { renderer, mocks } = createMockRenderer({ width: 800, height: 600, dpr: 1 });
    const pipeline = new PostProcessingPipeline(renderer, 800, 600, 1);
    const internals = pipeline as unknown as PipelineInternals;

    pipeline.setConfig({
      bloomEnabled: true,
      bloomStrength: -2,
      paperGrainEnabled: true,
      paperGrainIntensity: 5,
    });
    expect(pipeline.getConfig().bloomStrength).toBe(0);
    expect(pipeline.getConfig().paperGrainIntensity).toBe(1);

    pipeline.setConfig({ bloomStrength: Number.NaN, paperGrainIntensity: Number.NaN });
    expect(pipeline.getConfig().bloomStrength).toBe(0);
    expect(pipeline.getConfig().paperGrainIntensity).toBe(1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    pipeline.render(scene, camera);

    pipeline.resize(1000, 500, 2);
    expect(internals.glowTarget?.width).toBe(1000); // half of 1000 * 2
    expect(internals.glowTarget?.height).toBe(500); // half of 500 * 2
    expect(internals.paperGrainPass?.uniforms.uResolution.value).toEqual(
      new THREE.Vector2(2000, 1000),
    );

    const bloomDispose = vi.spyOn(internals.bloomPass!, 'dispose');
    const glowDispose = vi.spyOn(internals.glowTarget!, 'dispose');
    const grainDispose = vi.spyOn(internals.paperGrainPass!, 'dispose');
    const compositeDispose = vi.spyOn(internals.bloomCompositePass!, 'dispose');
    const outputDispose = vi.spyOn(internals.outputPass!, 'dispose');
    const composerDispose = vi.spyOn(internals.composer!, 'dispose');
    const occluderDispose = vi.spyOn(internals.occluderMaterial!, 'dispose');

    pipeline.dispose();
    pipeline.dispose();

    expect(bloomDispose).toHaveBeenCalledTimes(1);
    expect(glowDispose).toHaveBeenCalledTimes(1);
    expect(grainDispose).toHaveBeenCalledTimes(1);
    expect(compositeDispose).toHaveBeenCalledTimes(1);
    expect(outputDispose).toHaveBeenCalledTimes(1);
    expect(composerDispose).toHaveBeenCalledTimes(1);
    expect(occluderDispose).toHaveBeenCalledTimes(1);

    const rendersBefore = mocks.render.mock.calls.length;
    pipeline.render(scene, camera);
    expect(mocks.render.mock.calls.length).toBe(rendersBefore);
  });

  it('disables OutputPass ACES tone-mapping, restores renderer.toneMapping, and runs paperGrain after sRGB output', () => {
    const { renderer, mocks } = createMockRenderer({ width: 640, height: 480, dpr: 1 });
    expect(mocks.toneMapping).toBe(THREE.ACESFilmicToneMapping);

    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);
    const internals = pipeline as unknown as PipelineInternals;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f5f5f7');
    const camera = new THREE.PerspectiveCamera();

    pipeline.setConfig({ bloomEnabled: true, paperGrainEnabled: true });
    pipeline.render(scene, camera);

    // OutputPass runs with SRGB_TRANSFER only (no ACES_FILMIC_TONE_MAPPING)
    expect(internals.outputPass?.material.defines.SRGB_TRANSFER).toBe('');
    expect(internals.outputPass?.material.defines.ACES_FILMIC_TONE_MAPPING).toBeUndefined();
    // renderer.toneMapping is restored after composer.render()
    expect(mocks.toneMapping).toBe(THREE.ACESFilmicToneMapping);

    // Pass order: renderPass -> outputPass -> bloomCompositePass -> dofPass -> pixelatePass -> paperGrainPass
    const passes = internals.composer?.passes ?? [];
    expect(passes).toEqual([
      internals.renderPass,
      internals.outputPass,
      internals.bloomCompositePass,
      internals.dofPass,
      internals.pixelatePass,
      internals.paperGrainPass,
    ]);

    // Bloom composite shader preserves sRGB-consistent premultiplied alpha for transparent exports
    const compositeFrag = internals.bloomCompositePass?.material.fragmentShader ?? '';
    expect(countBraceBalance(compositeFrag)).toBe(0);
    expect(compositeFrag).toContain('guratLinearToSrgb');
    expect(compositeFrag).toContain('guratSrgbToLinear');
    expect(compositeFrag).toContain('bloomSrgb');
    expect(compositeFrag).toContain('min( combinedSrgb, vec3( outAlpha ) )');

    // Paper grain shader clamps to [0, base.a] in perceptual sRGB space
    const grainFrag = internals.paperGrainPass?.material.fragmentShader ?? '';
    expect(countBraceBalance(grainFrag)).toBe(0);
    expect(grainFrag).toContain('clamp( base.rgb + delta * base.a, vec3( 0.0 ), vec3( base.a ) )');

    pipeline.dispose();
  });

  it('uses cached alpha-tested black occluders for cutout meshes during glow pass and disposes them', () => {
    const leafTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const cutoutMatA = new THREE.MeshStandardMaterial({
      color: '#22c55e',
      map: leafTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    const cutoutMatB = new THREE.MeshStandardMaterial({
      color: '#16a34a',
      map: leafTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    const solidMat = new THREE.MeshStandardMaterial({ color: '#ffffff' });

    const cutoutMeshA = new THREE.Mesh(new THREE.PlaneGeometry(), cutoutMatA);
    const cutoutMeshB = new THREE.Mesh(new THREE.PlaneGeometry(), cutoutMatB);
    const solidMesh = new THREE.Mesh(new THREE.BoxGeometry(), solidMat);

    const scene = new THREE.Scene();
    scene.add(cutoutMeshA, cutoutMeshB, solidMesh);
    const camera = new THREE.PerspectiveCamera();

    let capturedCutoutA: THREE.Material | THREE.Material[] | null = null;
    let capturedCutoutB: THREE.Material | THREE.Material[] | null = null;
    let capturedSolid: THREE.Material | THREE.Material[] | null = null;
    let captured = false;

    const { renderer } = createMockRenderer({
      onRender: (renderScene) => {
        if (renderScene !== scene || captured) return;
        captured = true;
        capturedCutoutA = cutoutMeshA.material;
        capturedCutoutB = cutoutMeshB.material;
        capturedSolid = solidMesh.material;
      },
    });

    const pipeline = new PostProcessingPipeline(renderer, 640, 480, 1);
    pipeline.setConfig({ bloomEnabled: true });
    pipeline.render(scene, camera);

    const internals = pipeline as unknown as PipelineInternals;
    expect(capturedCutoutA).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(capturedCutoutA).toBe(capturedCutoutB); // cached per (map, alphaTest)
    expect(capturedCutoutA).not.toBe(capturedSolid); // distinct from solid untextured occluder
    const occluder = capturedCutoutA as unknown as THREE.MeshBasicMaterial;
    expect(occluder.color.getHex()).toBe(0x000000);
    expect(occluder.map).toBe(leafTex);
    expect(occluder.alphaTest).toBe(0.45);
    expect(occluder.side).toBe(THREE.DoubleSide);

    // Originals restored
    expect(cutoutMeshA.material).toBe(cutoutMatA);
    expect(cutoutMeshB.material).toBe(cutoutMatB);
    expect(solidMesh.material).toBe(solidMat);

    // Cached cutout occluders disposed cleanly
    const cachedOccluderSpy = vi.spyOn(occluder, 'dispose');
    pipeline.dispose();
    expect(cachedOccluderSpy).toHaveBeenCalledTimes(1);
    expect(internals.cutoutOccluders.size).toBe(0);

    leafTex.dispose();
  });
});
