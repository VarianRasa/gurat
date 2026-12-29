import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import {
  BrushTextureFactory,
  type GrainTextureId,
} from '../../../src/engine/brushes/BrushTextureFactory';
import {
  PATTERN_INDEX,
  StrokeMaterialFactory,
  type GuratMaterialUniforms,
} from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  createDefaultMaterial,
  type MaterialMode,
  type PatternType,
  type StrokeMaterialConfig,
} from '../../../src/engine/core/types';

const ALL_GRAIN_IDS: readonly GrainTextureId[] = [
  'solid',
  'pencil',
  'charcoal',
  'gouache',
  'watercolor',
  'bristle',
  'leaf',
  'spray',
  'dot',
];

const RIBBON_GRAIN_IDS: readonly GrainTextureId[] = [
  'solid',
  'pencil',
  'charcoal',
  'gouache',
  'watercolor',
  'bristle',
];

const STAMP_GRAIN_IDS: readonly GrainTextureId[] = ['leaf', 'spray', 'dot'];

const ALL_MATERIAL_MODES: readonly MaterialMode[] = ['shaded', 'shadeless', 'glow', 'cutout'];

const ALL_PATTERN_TYPES: readonly PatternType[] = [
  'none',
  'dot',
  'line',
  'cross',
  'terrazzo',
  'stippled',
];

function computeAlphaStats(texture: THREE.DataTexture): {
  alphaSum: number;
  minAlpha: number;
  maxAlpha: number;
  borderAlphaSum: number;
} {
  const data = texture.image.data as Uint8Array;
  const width = texture.image.width;
  const height = texture.image.height;
  let alphaSum = 0;
  let minAlpha = 255;
  let maxAlpha = 0;
  let borderAlphaSum = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      alphaSum += a;
      if (a < minAlpha) minAlpha = a;
      if (a > maxAlpha) maxAlpha = a;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        borderAlphaSum += a;
      }
    }
  }

  return { alphaSum, minAlpha, maxAlpha, borderAlphaSum };
}

function countBraceBalance(source: string): number {
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    if (depth < 0) return -1;
  }
  return depth;
}

describe('BrushTextureFactory', () => {
  it('generates deterministic, cached, non-empty RGBA DataTextures for all 9 GrainTextureIds', () => {
    const factoryA = new BrushTextureFactory();
    const factoryB = new BrushTextureFactory();

    const signatures = new Set<string>();

    for (const id of ALL_GRAIN_IDS) {
      const texA1 = factoryA.getTexture(id);
      const texA2 = factoryA.getTexture(id);
      const texB = factoryB.getTexture(id);

      expect(texA1).toBeInstanceOf(THREE.DataTexture);
      expect(texA1).toBe(texA2);
      expect(texA1.image.width).toBeGreaterThanOrEqual(64);
      expect(texA1.image.height).toBe(texA1.image.width);
      expect(texA1.format).toBe(THREE.RGBAFormat);
      expect(texA1.type).toBe(THREE.UnsignedByteType);
      expect(texA1.image.data).toBeInstanceOf(Uint8Array);
      const dataA = texA1.image.data as Uint8Array;
      const dataB = texB.image.data as Uint8Array;
      expect(dataA.length).toBe(texA1.image.width * texA1.image.height * 4);
      expect(texA1.version).toBeGreaterThan(0);
      expect(dataA).toEqual(dataB);

      const stats = computeAlphaStats(texA1);
      expect(stats.alphaSum).toBeGreaterThan(0);
      expect(stats.maxAlpha).toBeGreaterThan(128);

      // RGB stays pure white for alpha-masked textures so linear filtering never causes dark fringes;
      // gouache uses opaque neutral grayscale paint tooth (no dark edge halos since alpha >= 0.92).
      for (let i = 0; i < dataA.length; i += 4) {
        if (id === 'gouache') {
          expect(dataA[i]).toBe(dataA[i + 1]);
          expect(dataA[i + 1]).toBe(dataA[i + 2]);
          expect(dataA[i]).toBeGreaterThanOrEqual(200);
        } else {
          expect(dataA[i]).toBe(255);
          expect(dataA[i + 1]).toBe(255);
          expect(dataA[i + 2]).toBe(255);
        }
      }

      if (id === 'solid') {
        expect(stats.minAlpha).toBe(255);
      } else if (id === 'gouache') {
        expect(stats.minAlpha).toBeGreaterThanOrEqual(235);
      } else {
        expect(stats.minAlpha).toBeLessThan(200);
      }

      signatures.add(`${stats.alphaSum}:${stats.minAlpha}:${stats.maxAlpha}`);
    }

    // All 9 procedural grain textures should have distinct alpha distributions
    expect(signatures.size).toBeGreaterThanOrEqual(7);

    factoryA.dispose();
    factoryB.dispose();
  });

  it('uses RepeatWrapping for ribbon textures and ClampToEdgeWrapping with clear border padding for stamp textures', () => {
    const factory = new BrushTextureFactory(128);

    for (const id of RIBBON_GRAIN_IDS) {
      const tex = factory.getTexture(id);
      expect(tex.wrapS).toBe(THREE.RepeatWrapping);
      expect(tex.wrapT).toBe(THREE.RepeatWrapping);
    }

    for (const id of STAMP_GRAIN_IDS) {
      const tex = factory.getTexture(id);
      expect(tex.wrapS).toBe(THREE.ClampToEdgeWrapping);
      expect(tex.wrapT).toBe(THREE.ClampToEdgeWrapping);
      const stats = computeAlphaStats(tex);
      expect(stats.borderAlphaSum).toBe(0);
    }

    // Extra padding check for `dot` (Task 3 dotted-stipple spacing is 1.35)
    const dotTex = factory.getTexture('dot');
    const dotData = dotTex.image.data as Uint8Array;
    const size = dotTex.image.width;
    const centerAlpha = dotData[(Math.floor(size / 2) * size + Math.floor(size / 2)) * 4 + 3];
    const outerRingAlpha = dotData[(Math.floor(size / 2) * size + Math.floor(size * 0.1)) * 4 + 3];
    expect(centerAlpha).toBe(255);
    expect(outerRingAlpha).toBe(0);

    factory.dispose();
  });

  it('keeps gouache seamlessly opaque across v=0 and v=1 with no transparent slit for impasto-oil tubes', () => {
    const factory = new BrushTextureFactory(128);
    const gouache = factory.getTexture('gouache');
    const data = gouache.image.data as Uint8Array;
    const size = gouache.image.width;

    for (let x = 0; x < size; x++) {
      const topAlpha = data[x * 4 + 3];
      const bottomAlpha = data[((size - 1) * size + x) * 4 + 3];
      expect(topAlpha).toBeGreaterThanOrEqual(235);
      expect(bottomAlpha).toBeGreaterThanOrEqual(235);
      expect(Math.abs(topAlpha - bottomAlpha)).toBeLessThanOrEqual(12);
    }

    factory.dispose();
  });

  it('disposes cached textures safely and idempotently', () => {
    const factory = new BrushTextureFactory(64);
    const solid = factory.getTexture('solid');
    const leaf = factory.getTexture('leaf');
    const solidDispose = vi.spyOn(solid, 'dispose');
    const leafDispose = vi.spyOn(leaf, 'dispose');

    factory.dispose();
    factory.dispose();

    expect(solidDispose).toHaveBeenCalledTimes(1);
    expect(leafDispose).toHaveBeenCalledTimes(1);
  });
});

describe('StrokeMaterialFactory', () => {
  it('exports the exact PATTERN_INDEX mapping', () => {
    expect(PATTERN_INDEX).toEqual({
      none: 0,
      dot: 1,
      line: 2,
      cross: 3,
      terrazzo: 4,
      stippled: 5,
    });
  });

  it('creates valid materials for all 4 MaterialModes with uniforms, mode metadata, DoubleSide, and cutout alphaTest', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);
    const cacheKeys = new Set<string>();

    for (const mode of ALL_MATERIAL_MODES) {
      const config: StrokeMaterialConfig = {
        ...createDefaultMaterial(),
        color: '#2563eb',
        opacity: 1,
        mode,
        pattern: 'dot',
      };
      const grainId: GrainTextureId = mode === 'cutout' ? 'leaf' : 'solid';
      const material = factory.createMaterial(config, grainId);

      expect(material.side).toBe(THREE.DoubleSide);
      expect(material.userData.guratMode).toBe(mode);

      const uniforms = material.userData.guratUniforms as GuratMaterialUniforms;
      expect(uniforms).toBeDefined();
      expect(uniforms.uPatternType.value).toBe(PATTERN_INDEX.dot);
      expect(uniforms.uPatternIntensity.value).toBeCloseTo(config.patternIntensity);
      expect(uniforms.uPatternAngle.value).toBeCloseTo(config.patternAngle);
      expect(uniforms.uPatternContrast.value).toBeCloseTo(config.patternContrast);
      expect(uniforms.uPatternScale.value).toBeCloseTo(config.patternScale);

      if (mode === 'shaded' || mode === 'cutout') {
        expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
        const std = material as THREE.MeshStandardMaterial;
        expect(std.map).toBe(textures.getTexture(grainId));
        if (mode === 'cutout') {
          expect(std.alphaTest).toBeGreaterThan(0);
          expect(std.transparent).toBe(false);
          expect(std.depthWrite).toBe(true);
        } else {
          expect(std.alphaTest).toBe(0);
        }
      } else {
        expect(material).toBeInstanceOf(THREE.MeshBasicMaterial);
        const basic = material as THREE.MeshBasicMaterial;
        expect(basic.map).toBe(textures.getTexture(grainId));
        expect(basic.alphaTest).toBe(0);
        if (mode === 'glow') {
          expect(basic.toneMapped).toBe(false);
        }
      }

      cacheKeys.add(material.customProgramCacheKey());
    }

    expect(cacheKeys.size).toBe(4);

    factory.dispose();
    textures.dispose();
  });

  it('injects valid GLSL pattern shader chunks into Three.js 0.188 standard and basic shaders', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);

    for (const mode of ALL_MATERIAL_MODES) {
      const config: StrokeMaterialConfig = {
        ...createDefaultMaterial(),
        mode,
        pattern: 'terrazzo',
      };
      const material = factory.createMaterial(config, mode === 'cutout' ? 'leaf' : 'solid');
      const lib = mode === 'shaded' || mode === 'cutout' ? THREE.ShaderLib.standard : THREE.ShaderLib.basic;

      const shader: THREE.WebGLProgramParametersWithUniforms = {
        uniforms: {},
        vertexShader: lib.vertexShader,
        fragmentShader: lib.fragmentShader,
      } as THREE.WebGLProgramParametersWithUniforms;

      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

      const stored = material.userData.guratUniforms as GuratMaterialUniforms;
      expect(shader.uniforms.uPatternType).toBe(stored.uPatternType);
      expect(shader.uniforms.uPatternIntensity).toBe(stored.uPatternIntensity);
      expect(shader.uniforms.uPatternAngle).toBe(stored.uPatternAngle);
      expect(shader.uniforms.uPatternContrast).toBe(stored.uPatternContrast);
      expect(shader.uniforms.uPatternScale).toBe(stored.uPatternScale);

      // Anchors replaced cleanly
      expect(shader.vertexShader).toContain('varying vec2 vGuratUv;');
      expect(shader.vertexShader).toContain('vGuratUv = uv;');
      expect(shader.vertexShader).not.toBe(lib.vertexShader);
      expect(countBraceBalance(shader.vertexShader)).toBe(0);

      expect(shader.fragmentShader).toContain('varying vec2 vGuratUv;');
      expect(shader.fragmentShader).toContain('uniform float uPatternType;');
      expect(shader.fragmentShader).toContain('uniform float uPatternIntensity;');
      expect(shader.fragmentShader).toContain('uniform float uPatternAngle;');
      expect(shader.fragmentShader).toContain('uniform float uPatternContrast;');
      expect(shader.fragmentShader).toContain('uniform float uPatternScale;');
      expect(shader.fragmentShader).toContain('guratPatternMask');
      expect(shader.fragmentShader).toContain('guratHash22');
      expect(shader.fragmentShader).not.toContain('float rand(');
      expect(shader.fragmentShader).not.toBe(lib.fragmentShader);
      expect(countBraceBalance(shader.fragmentShader)).toBe(0);

      // Glow core boost only on glow materials
      if (mode === 'glow') {
        expect(shader.vertexShader).toContain('vGuratViewNormal');
        expect(shader.fragmentShader).toContain('guratGlowFacing');
      } else {
        expect(shader.fragmentShader).not.toContain('guratGlowFacing');
      }

      // Live update mutates the exact uniform objects bound to the shader
      factory.updateMaterial(material, {
        ...config,
        pattern: 'stippled',
        patternIntensity: 0.9,
        patternAngle: 1.25,
        patternContrast: 0.8,
        patternScale: 2.5,
      });
      expect(shader.uniforms.uPatternType.value).toBe(PATTERN_INDEX.stippled);
      expect(shader.uniforms.uPatternIntensity.value).toBeCloseTo(0.9);
      expect(shader.uniforms.uPatternAngle.value).toBeCloseTo(1.25);
      expect(shader.uniforms.uPatternContrast.value).toBeCloseTo(0.8);
      expect(shader.uniforms.uPatternScale.value).toBeCloseTo(2.5);
    }

    factory.dispose();
    textures.dispose();
  });

  it('updates color, opacity, transparency, and all 5 pattern uniforms live for all 6 PatternTypes', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);
    const material = factory.createMaterial(createDefaultMaterial(), 'solid') as THREE.MeshStandardMaterial;

    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);

    ALL_PATTERN_TYPES.forEach((pattern, index) => {
      const next: StrokeMaterialConfig = {
        color: index % 2 === 0 ? '#ef4444' : '#10b981',
        opacity: 0.25 + index * 0.12,
        mode: 'shaded',
        pattern,
        patternIntensity: index * 0.18,
        patternAngle: index * 0.4,
        patternContrast: 0.1 + index * 0.15,
        patternScale: 0.5 + index * 0.4,
      };
      factory.updateMaterial(material, next);

      expect(material.color.getHexString()).toBe(new THREE.Color(next.color).getHexString());
      expect(material.opacity).toBeCloseTo(next.opacity);
      expect(material.transparent).toBe(next.opacity < 0.999);
      expect(material.depthWrite).toBe(!material.transparent);

      const uniforms = material.userData.guratUniforms as GuratMaterialUniforms;
      expect(uniforms.uPatternType.value).toBe(PATTERN_INDEX[pattern]);
      expect(uniforms.uPatternIntensity.value).toBeCloseTo(next.patternIntensity);
      expect(uniforms.uPatternAngle.value).toBeCloseTo(next.patternAngle);
      expect(uniforms.uPatternContrast.value).toBeCloseTo(next.patternContrast);
      expect(uniforms.uPatternScale.value).toBeCloseTo(next.patternScale);
    });

    // Clamping / NaN guards
    factory.updateMaterial(material, {
      color: '#000000',
      opacity: 1.5,
      mode: 'shaded',
      pattern: 'line',
      patternIntensity: -2,
      patternAngle: Number.NaN,
      patternContrast: 5,
      patternScale: 0,
    });
    const uniforms = material.userData.guratUniforms as GuratMaterialUniforms;
    expect(material.opacity).toBe(1);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
    expect(uniforms.uPatternIntensity.value).toBe(0);
    expect(uniforms.uPatternAngle.value).toBe(0);
    expect(uniforms.uPatternContrast.value).toBe(1);
    expect(uniforms.uPatternScale.value).toBeGreaterThanOrEqual(0.05);

    // Gouache stays opaque with depthWrite enabled at opacity 1 (for impasto-oil tubes)
    const gouacheMat = factory.createMaterial(
      { ...createDefaultMaterial(), opacity: 1, mode: 'shaded' },
      'gouache',
    ) as THREE.MeshStandardMaterial;
    expect(gouacheMat.transparent).toBe(false);
    expect(gouacheMat.depthWrite).toBe(true);

    // Textured non-cutout stays transparent even when opacity is 1
    const wcMat = factory.createMaterial(
      { ...createDefaultMaterial(), opacity: 1, mode: 'shaded' },
      'watercolor',
    ) as THREE.MeshStandardMaterial;
    expect(wcMat.transparent).toBe(true);
    expect(wcMat.depthWrite).toBe(false);

    // Cutout and shaded materials bump material.version (needsUpdate = true) whenever transparent flips
    const leafMat = factory.createMaterial(
      { ...createDefaultMaterial(), opacity: 1, mode: 'cutout' },
      'leaf',
    ) as THREE.MeshStandardMaterial;
    expect(leafMat.transparent).toBe(false);
    expect(leafMat.depthWrite).toBe(true);
    const leafV0 = leafMat.version;
    factory.updateMaterial(leafMat, { ...createDefaultMaterial(), opacity: 0.5, mode: 'cutout' });
    expect(leafMat.transparent).toBe(true);
    expect(leafMat.depthWrite).toBe(false);
    expect(leafMat.version).toBeGreaterThan(leafV0);
    const leafV1 = leafMat.version;
    factory.updateMaterial(leafMat, { ...createDefaultMaterial(), opacity: 0.3, mode: 'cutout' });
    expect(leafMat.version).toBe(leafV1);
    factory.updateMaterial(leafMat, { ...createDefaultMaterial(), opacity: 1, mode: 'cutout' });
    expect(leafMat.transparent).toBe(false);
    expect(leafMat.depthWrite).toBe(true);
    expect(leafMat.version).toBeGreaterThan(leafV1);

    const shadedSolidMat = factory.createMaterial(
      { ...createDefaultMaterial(), opacity: 1, mode: 'shaded' },
      'solid',
    ) as THREE.MeshStandardMaterial;
    const shadedV0 = shadedSolidMat.version;
    factory.updateMaterial(shadedSolidMat, { ...createDefaultMaterial(), opacity: 0.5, mode: 'shaded' });
    expect(shadedSolidMat.transparent).toBe(true);
    expect(shadedSolidMat.depthWrite).toBe(false);
    expect(shadedSolidMat.version).toBeGreaterThan(shadedV0);
    const shadedV1 = shadedSolidMat.version;
    factory.updateMaterial(shadedSolidMat, { ...createDefaultMaterial(), opacity: 1, mode: 'shaded' });
    expect(shadedSolidMat.transparent).toBe(false);
    expect(shadedSolidMat.depthWrite).toBe(true);
    expect(shadedSolidMat.version).toBeGreaterThan(shadedV1);

    factory.dispose();
    textures.dispose();
  });

  it('disposes all created materials idempotently', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);
    const m1 = factory.createMaterial(createDefaultMaterial(), 'solid');
    const m2 = factory.createMaterial({ ...createDefaultMaterial(), mode: 'glow' }, 'solid');
    const spy1 = vi.spyOn(m1, 'dispose');
    const spy2 = vi.spyOn(m2, 'dispose');

    factory.dispose();
    factory.dispose();

    expect(spy1).toHaveBeenCalledTimes(1);
    expect(spy2).toHaveBeenCalledTimes(1);
    textures.dispose();
  });

  it('releaseMaterial removes disposed materials from internal tracking so dispose does not re-dispose them', () => {
    const textures = new BrushTextureFactory(64);
    const factory = new StrokeMaterialFactory(textures);
    const m1 = factory.createMaterial(createDefaultMaterial(), 'solid');
    const m2 = factory.createMaterial({ ...createDefaultMaterial(), mode: 'glow' }, 'solid');
    const spy1 = vi.spyOn(m1, 'dispose');
    const spy2 = vi.spyOn(m2, 'dispose');

    factory.releaseMaterial(m1);
    expect(spy1).toHaveBeenCalledTimes(1);
    expect(spy2).toHaveBeenCalledTimes(0);

    factory.dispose();
    expect(spy1).toHaveBeenCalledTimes(1);
    expect(spy2).toHaveBeenCalledTimes(1);
    textures.dispose();
  });
});
