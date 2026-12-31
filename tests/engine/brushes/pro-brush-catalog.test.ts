// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BRUSH_PACKS,
  BRUSH_PRESETS,
  LEGACY_BRUSH_PRESETS,
  getBrushPreset,
  type BrushPreset,
} from '../../../src/engine/brushes/BrushPresets';
import {
  BRUSH_PREFS_STORAGE_KEY,
  BrushRegistry,
} from '../../../src/engine/brushes/BrushRegistry';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import {
  DynamicStrokeBuffer,
  buildStrokeGeometry,
  hasBrushColorDynamics,
} from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  BRUSH_GEOMETRY_KINDS,
  BRUSH_PACK_IDS,
  GRAIN_TEXTURE_IDS,
  TUBE_PROFILES,
  createDefaultMaterial,
  type CustomBrushDefinition,
  type GrainTextureId,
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
import { createDefaultProject } from '../../../src/engine/core/types';

function makeSCurvePoints(count = 16): StrokePoint[] {
  const pts: StrokePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = (t - 0.5) * 3.2;
    const z = Math.sin(t * Math.PI * 2) * 0.8;
    const y = Math.cos(t * Math.PI) * 0.2;
    pts.push({
      position: [x, y, z],
      normal: [0, 1, 0],
      pressure: 0.4 + 0.55 * Math.sin(t * Math.PI),
      tilt: [0, 0],
      t,
    });
  }
  return pts;
}

function makeStroke(
  id: string,
  brushId: string,
  points: StrokePoint[],
  materialOverrides: Partial<StrokeData['material']> = {},
  size = 0.08,
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId,
    size,
    material: {
      ...createDefaultMaterial(),
      ...materialOverrides,
    },
    points,
  };
}

function assertValidExtendedGeometry(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const opacity = geometry.getAttribute('aOpacity');
  const color = geometry.getAttribute('aColor');
  const index = geometry.getIndex();

  expect(pos).toBeDefined();
  expect(norm).toBeDefined();
  expect(uv).toBeDefined();
  expect(opacity).toBeDefined();
  expect(color).toBeDefined();
  expect(color.itemSize).toBe(3);
  expect(index).not.toBeNull();

  expect(pos.count).toBeGreaterThan(0);
  expect(norm.count).toBe(pos.count);
  expect(uv.count).toBe(pos.count);
  expect(opacity.count).toBe(pos.count);
  expect(color.count).toBe(pos.count);
  expect(index!.count).toBeGreaterThanOrEqual(3);
  expect(index!.count % 3).toBe(0);

  for (let i = 0; i < pos.count; i++) {
    expect(Number.isFinite(pos.getX(i))).toBe(true);
    expect(Number.isFinite(pos.getY(i))).toBe(true);
    expect(Number.isFinite(pos.getZ(i))).toBe(true);

    const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
    expect(nLen).toBeGreaterThan(0.95);
    expect(nLen).toBeLessThan(1.05);

    expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
    expect(Number.isFinite(opacity.getX(i))).toBe(true);
    expect(
      Number.isFinite(color.getX(i)) &&
        Number.isFinite(color.getY(i)) &&
        Number.isFinite(color.getZ(i)),
    ).toBe(true);
    expect(color.getX(i)).toBeGreaterThanOrEqual(0);
    expect(color.getY(i)).toBeGreaterThanOrEqual(0);
    expect(color.getZ(i)).toBeGreaterThanOrEqual(0);
  }
}

const DISCRETE_STAMP_GRAINS: ReadonlySet<GrainTextureId> = new Set<GrainTextureId>([
  'leaf',
  'spray',
  'dot',
  'petal',
  'bubble',
  'sparkle',
  'constellation',
  'snowflake',
]);

describe('Pro Brush Catalog: 1,280+ Presets, 32 Packs & 60 Grains', () => {
  it('defines >= 1280 unique brushes across 32 packs (>= 30 each), preserves all 48 legacy IDs, and has zero em dashes', () => {
    expect(BRUSH_PACKS).toHaveLength(32);
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(1280);
    expect(LEGACY_BRUSH_PRESETS).toHaveLength(48);

    const seenIds = new Set<string>();
    const packCounts = new Map<string, number>();
    const seenGrains = new Set<string>();
    const seenBuilders = new Set<string>();
    const seenProfiles = new Set<string>();

    for (const pack of BRUSH_PACKS) {
      expect(BRUSH_PACK_IDS).toContain(pack.id);
      expect(pack.name).not.toContain('\u2014');
      expect(pack.description).not.toContain('\u2014');
    }

    for (const preset of BRUSH_PRESETS) {
      expect(seenIds.has(preset.id), `duplicate id ${preset.id}`).toBe(false);
      seenIds.add(preset.id);
      expect(preset.packId, `missing packId on ${preset.id}`).toBeDefined();
      packCounts.set(preset.packId!, (packCounts.get(preset.packId!) ?? 0) + 1);
      seenGrains.add(preset.grainTextureId);
      seenBuilders.add(preset.builder);
      if (preset.tubeProfile) seenProfiles.add(preset.tubeProfile);

      expect(preset.name).not.toContain('\u2014');
      expect(preset.description ?? '').not.toContain('\u2014');

      const isContinuous =
        preset.builder === 'ribbon' ||
        preset.builder === 'textured-ribbon' ||
        preset.builder === 'tube' ||
        preset.builder === 'multi-bristle' ||
        preset.builder === 'bevel-ribbon';
      if (isContinuous) {
        expect(
          DISCRETE_STAMP_GRAINS.has(preset.grainTextureId),
          `continuous brush ${preset.id} uses stamp grain ${preset.grainTextureId}`,
        ).toBe(false);
      }
    }

    for (const packId of BRUSH_PACK_IDS) {
      expect(packCounts.get(packId) ?? 0, `pack ${packId} too small`).toBeGreaterThanOrEqual(30);
    }

    for (const legacy of LEGACY_BRUSH_PRESETS) {
      expect(seenIds.has(legacy.id), `missing legacy brush ${legacy.id}`).toBe(true);
    }

    for (const grain of GRAIN_TEXTURE_IDS) {
      expect(seenGrains.has(grain), `unused grain ${grain}`).toBe(true);
    }
    for (const builder of BRUSH_GEOMETRY_KINDS) {
      expect(seenBuilders.has(builder), `unused builder ${builder}`).toBe(true);
    }
    for (const profile of TUBE_PROFILES) {
      expect(seenProfiles.has(profile), `unused tube profile ${profile}`).toBe(true);
    }
  });

  it('generates 60 distinct deterministic RGBA DataTextures with RepeatWrapping for all continuous grains', () => {
    expect(GRAIN_TEXTURE_IDS).toHaveLength(60);
    const factory = new BrushTextureFactory(64);
    const signatures = new Set<string>();

    for (const id of GRAIN_TEXTURE_IDS) {
      const tex = factory.getTexture(id);
      const data = tex.image.data as Uint8Array;
      expect(data.length).toBe(64 * 64 * 4);

      let alphaSum = 0;
      let centerNonZero = 0;
      let maxA = 0;
      const midY = 32;
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const a = data[(y * 64 + x) * 4 + 3];
          alphaSum += a;
          if (a > maxA) maxA = a;
          if (y === midY && a > 0) centerNonZero++;
        }
      }
      expect(alphaSum, `empty grain ${id}`).toBeGreaterThan(0);
      expect(maxA, `dim grain ${id}`).toBeGreaterThan(128);
      signatures.add(`${alphaSum}:${centerNonZero}:${maxA}:${data[3]}:${data[8195]}`);

      if (DISCRETE_STAMP_GRAINS.has(id)) {
        expect(tex.wrapS, `${id} wrapS`).toBe(THREE.ClampToEdgeWrapping);
        expect(tex.wrapT, `${id} wrapT`).toBe(THREE.ClampToEdgeWrapping);
      } else {
        expect(tex.wrapS, `${id} wrapS`).toBe(THREE.RepeatWrapping);
        const minCoverage = id === 'hatch' ? 20 : 48;
        expect(centerNonZero, `${id} must stay continuous along u=0..1`).toBeGreaterThanOrEqual(
          minCoverage,
        );
      }
    }

    expect(signatures.size).toBe(60);
    factory.dispose();
  });
});

describe('8 3D Geometry Builders, 6 Tube Profiles & Per-Vertex aColor Dynamics', () => {
  it('builds valid finite geometry for all 8 builders on curves and single-point taps', () => {
    const curve = makeSCurvePoints(14);
    const tap: StrokePoint[] = [
      { position: [0, 0.2, 0], normal: [0, 1, 0], pressure: 0.85, tilt: [0, 0], t: 0 },
    ];
    const base = getBrushPreset('technical-pen');

    for (const builder of BRUSH_GEOMETRY_KINDS) {
      const preset: BrushPreset = {
        ...base,
        id: `test-${builder}`,
        builder,
        grainTextureId: builder === 'scatter' ? 'petal' : 'solid',
        bristleCount: 5,
        bristleSpread: 1.4,
        bevelDepth: 0.35,
        chainRepeat: 0.85,
        clusterPuffs: 4,
      };

      const curveGeo = buildStrokeGeometry(makeStroke(`c-${builder}`, preset.id, curve), preset);
      assertValidExtendedGeometry(curveGeo);
      const col = curveGeo.getAttribute('aColor');
      for (let i = 0; i < col.count; i++) {
        expect(col.getX(i)).toBe(1);
        expect(col.getY(i)).toBe(1);
        expect(col.getZ(i)).toBe(1);
      }
      curveGeo.dispose();

      const tapGeo = buildStrokeGeometry(makeStroke(`t-${builder}`, preset.id, tap), preset);
      assertValidExtendedGeometry(tapGeo);
      tapGeo.dispose();
    }
  });

  it('builds valid distinct geometries for all 6 tube profiles', () => {
    const curve = makeSCurvePoints(10);
    const base = getBrushPreset('3d-tube');
    const sampleHashes = new Set<string>();

    for (const profile of TUBE_PROFILES) {
      const preset: BrushPreset = {
        ...base,
        id: `tube-${profile}`,
        builder: 'tube',
        tubeProfile: profile,
        tubeSides: profile === 'triangle' ? 9 : profile === 'star' ? 15 : 12,
      };
      const geo = buildStrokeGeometry(makeStroke(`p-${profile}`, preset.id, curve), preset);
      assertValidExtendedGeometry(geo);
      const pos = geo.getAttribute('position');
      const mid = Math.floor(pos.count / 2);
      const pts: string[] = [];
      for (let k = 0; k < 8; k++) {
        const idx = Math.min(pos.count - 1, mid + k);
        pts.push(`${pos.getX(idx).toFixed(4)},${pos.getY(idx).toFixed(4)},${pos.getZ(idx).toFixed(4)}`);
      }
      sampleHashes.add(`${pos.count}:${pts.join('|')}`);
      geo.dispose();
    }

    expect(sampleHashes.size).toBe(6);
  });

  it('computes per-vertex aColor for gradient strokes and HSL jitter, updates DynamicStrokeBuffer, and injects GLSL', () => {
    const curve = makeSCurvePoints(12);
    const base = getBrushPreset('paper-strip');

    // Gradient stroke (#ff0000 -> #0000ff)
    const gradStroke = makeStroke('grad-1', base.id, curve, {
      color: '#ff0000',
      gradientEndColor: '#0000ff',
    });
    expect(hasBrushColorDynamics(gradStroke.material, base)).toBe(true);
    const gradGeo = buildStrokeGeometry(gradStroke, base);
    assertValidExtendedGeometry(gradGeo);
    expect(gradGeo.userData.guratHasPointColor).toBe(true);
    const gCol = gradGeo.getAttribute('aColor');
    let maxR = 0;
    let maxB = 0;
    for (let i = 0; i < gCol.count; i++) {
      if (gCol.getX(i) > maxR) maxR = gCol.getX(i);
      if (gCol.getZ(i) > maxB) maxB = gCol.getZ(i);
    }
    expect(maxR).toBeGreaterThan(0.8);
    expect(maxB).toBeGreaterThan(0.8);
    gradGeo.dispose();

    // Hue jitter on multi-bristle
    const jitterPreset: BrushPreset = {
      ...base,
      id: 'jitter-bristle',
      builder: 'multi-bristle',
      bristleCount: 6,
      hueJitter: 0.25,
      lightnessJitter: 0.12,
    };
    const jitStroke = makeStroke('jit-1', jitterPreset.id, curve, { color: '#3b82f6' });
    const jitGeo = buildStrokeGeometry(jitStroke, jitterPreset);
    assertValidExtendedGeometry(jitGeo);
    const jCol = jitGeo.getAttribute('aColor');
    const uniqueTriplets = new Set<string>();
    for (let i = 0; i < jCol.count; i++) {
      uniqueTriplets.add(
        `${jCol.getX(i).toFixed(3)},${jCol.getY(i).toFixed(3)},${jCol.getZ(i).toFixed(3)}`,
      );
    }
    expect(uniqueTriplets.size).toBeGreaterThan(5);
    jitGeo.dispose();

    // DynamicStrokeBuffer allocates and updates aColor cleanly
    const dyn = new DynamicStrokeBuffer(16, 48);
    dyn.update(gradStroke, base);
    expect(dyn.geometry.getAttribute('aColor')).toBeDefined();
    expect(dyn.geometry.userData.guratHasPointColor).toBe(true);
    dyn.reset();
    expect(dyn.geometry.userData.guratHasPointColor).toBe(false);
    dyn.dispose();

    // StrokeMaterialFactory injects aColor on strokes (and omits on fills)
    const textures = new BrushTextureFactory(64);
    const matFactory = new StrokeMaterialFactory(textures);
    const mat = matFactory.createMaterial(gradStroke.material, 'solid');
    expect(mat.userData.guratHasPointColor).toBe(true);
    const strokeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(strokeShader, {} as THREE.WebGLRenderer);
    expect(strokeShader.vertexShader).toContain('attribute vec3 aColor;');
    expect(strokeShader.vertexShader).toContain('vPointColor = aColor;');
    expect(strokeShader.fragmentShader).toContain('varying vec3 vPointColor;');
    expect(strokeShader.fragmentShader).toContain('uPointColorReplace');

    const fillMat = matFactory.createFillMaterial(createDefaultMaterial());
    const fillShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    fillMat.onBeforeCompile(fillShader, {} as THREE.WebGLRenderer);
    expect(fillShader.vertexShader).not.toContain('attribute vec3 aColor;');

    matFactory.dispose();
    textures.dispose();
  });
});

describe('BrushRegistry packs/search/favorites/recent & Serializer round-trips', () => {
  afterEach(() => {
    localStorage.removeItem(BRUSH_PREFS_STORAGE_KEY);
  });

  it('supports pack listing, multi-criteria search, Favorites toggle, and Recent persistence in localStorage', () => {
    const reg = new BrushRegistry(BRUSH_PRESETS);
    expect(reg.getPacks()).toHaveLength(32);
    expect(reg.getBrushesByPack('clay-sculpt').length).toBeGreaterThanOrEqual(36);

    const chainMatches = reg.searchBrushes({ builder: 'chain-stamp' });
    expect(chainMatches.length).toBeGreaterThan(0);
    expect(chainMatches.every((b) => b.builder === 'chain-stamp')).toBe(true);

    const queryMatches = reg.searchBrushes({ query: 'rapidograph', packId: 'technical-pens' });
    expect(queryMatches.length).toBeGreaterThan(0);

    expect(reg.toggleFavorite('neon-glow')).toBe(true);
    expect(reg.isFavorite('neon-glow')).toBe(true);
    expect(reg.searchBrushes({ onlyFavorites: true }).map((b) => b.id)).toEqual(['neon-glow']);

    reg.recordRecent('technical-pen');
    reg.recordRecent('watercolor');
    reg.recordRecent('technical-pen');
    expect(reg.getRecentIds()).toEqual(['technical-pen', 'watercolor']);
    expect(reg.searchBrushes({ onlyRecent: true }).map((b) => b.id)).toEqual([
      'technical-pen',
      'watercolor',
    ]);

    // Reload from localStorage
    const regReloaded = new BrushRegistry(BRUSH_PRESETS);
    expect(regReloaded.isFavorite('neon-glow')).toBe(true);
    expect(regReloaded.getRecentIds()).toEqual(['technical-pen', 'watercolor']);

    expect(regReloaded.toggleFavorite('neon-glow')).toBe(false);
    expect(regReloaded.isFavorite('neon-glow')).toBe(false);
  });

  it('round-trips new .guratbrush fields with bounds clamping and preserves stroke gradientEndColor in .gurat', () => {
    const brush: CustomBrushDefinition = {
      id: 'custom-multi-fx',
      name: 'Custom Multi FX',
      category: 'paint',
      packId: 'oil-impasto',
      tags: ['Impasto', 'FX', 'Oil'],
      builder: 'multi-bristle',
      grainTextureId: 'oil-bristle',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.1,
      defaultOpacity: 0.9,
      taperStart: 0.1,
      taperEnd: 0.2,
      bristleCount: 25,
      bristleSpread: 5,
      bevelDepth: 2,
      chainRepeat: 0.05,
      clusterPuffs: 1,
      hueJitter: 0.8,
      saturationJitter: 0.9,
      lightnessJitter: 0.7,
      gradientEndColor: '#38BDF8',
    };

    const raw = serializeBrushFile(brush);
    const parsed = deserializeBrushFile(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.brush.packId).toBe('oil-impasto');
    expect(parsed.brush.tags).toEqual(['impasto', 'fx', 'oil']);
    expect(parsed.brush.bristleCount).toBe(12);
    expect(parsed.brush.bristleSpread).toBe(2.5);
    expect(parsed.brush.bevelDepth).toBe(0.8);
    expect(parsed.brush.chainRepeat).toBe(0.3);
    expect(parsed.brush.clusterPuffs).toBe(2);
    expect(parsed.brush.hueJitter).toBe(0.5);
    expect(parsed.brush.saturationJitter).toBe(0.5);
    expect(parsed.brush.lightnessJitter).toBe(0.4);
    expect(parsed.brush.gradientEndColor).toBe('#38bdf8');

    // .gurat stroke material gradientEndColor round-trip
    const proj = createDefaultProject('p-grad', 'Gradient Project');
    proj.strokes.push(
      makeStroke('s-grad', 'paper-strip', makeSCurvePoints(4), {
        color: '#ff0000',
        gradientEndColor: '#00ff00',
      }),
    );
    const parsedProj = deserializeGuratProject(serializeGuratProject(proj));
    expect(parsedProj.ok).toBe(true);
    if (!parsedProj.ok) return;
    expect(parsedProj.project.strokes[0].material.gradientEndColor).toBe('#00ff00');
  });
});
