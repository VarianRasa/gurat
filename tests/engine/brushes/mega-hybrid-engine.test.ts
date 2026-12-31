// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BRUSH_PACKS,
  BRUSH_PRESETS,
  getBrushPreset,
} from '../../../src/engine/brushes/BrushPresets';
import {
  BrushTextureFactory,
  isStampGrainTexture,
} from '../../../src/engine/brushes/BrushTextureFactory';
import {
  DynamicStrokeBuffer,
  buildStrokeGeometry,
} from '../../../src/engine/brushes/StrokeGeometryBuilder';
import {
  SHADER_FX_INDEX,
  StrokeMaterialFactory,
  type GuratMaterialUniforms,
} from '../../../src/engine/brushes/StrokeMaterialFactory';
import {
  BRUSH_GEOMETRY_KINDS,
  BRUSH_PACK_IDS,
  BRUSH_SHADER_FX_IDS,
  GRAIN_TEXTURE_IDS,
  HULL_STYLES,
  MOLDING_PROFILES,
  createDefaultMaterial,
  type BrushPreset,
  type CustomBrushDefinition,
  type GrainTextureId,
  type StrokeData,
  type StrokePoint,
} from '../../../src/engine/core/types';
import {
  deserializeBrushFile,
  parseCustomBrushDefinition,
  serializeBrushFile,
} from '../../../src/storage/BrushSerializer';

const NEW_GRAINS: readonly GrainTextureId[] = [
  'fire-wisps',
  'lightning-arc',
  'plasma-veil',
  'caustics',
  'terrazzo',
  'herringbone',
  'woodgrain',
  'marble-vein',
  'concrete',
  'metal-brush',
  'knitted-wool',
  'denim-weave',
  'carbon-fiber',
  'mosaic-tile',
  'circuit-trace',
  'constellation',
  'snowflake',
  'feather-barb',
  'sumi-dry',
  'mypaint-charcoal',
];

const NEW_PACK_IDS = [
  'animated-fire-plasma',
  'animated-electric-comet',
  'animated-water-shimmer',
  'hull-lowpoly-sculpt',
  'braids-ropes-cables',
  'architecture-molding',
  'harmony-web-sketch',
  'mypaint-natural-media',
  'textiles-knits-weaves',
  'stone-wood-materials',
  'scifi-circuit-tech',
  'cosmic-weather-particles',
] as const;

const LEGACY_SAMPLE_IDS = [
  'technical-pen',
  'tapered-ink',
  'graphite-pencil',
  'soft-charcoal',
  'calligraphy-ribbon',
  'watercolor',
  'impasto-oil',
  'palette-knife',
  'chisel-marker',
  '3d-tube',
  'foliage-leaves',
  'cloud-puff',
  'neon-glow',
  'confetti-burst',
];

function makeCurve(count = 20): StrokePoint[] {
  const pts: StrokePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = (t - 0.5) * 3.0;
    const z = Math.sin(t * Math.PI * 2.5) * 0.65;
    const y = Math.cos(t * Math.PI * 1.5) * 0.25;
    pts.push({
      position: [x, y, z],
      normal: [0, 1, 0],
      pressure: 0.45 + 0.5 * Math.sin(t * Math.PI),
      tilt: [0, 0],
      t,
    });
  }
  return pts;
}

function makeStroke(id: string, brushId: string, points: StrokePoint[], size = 0.09): StrokeData {
  return {
    id,
    groupId: 'g-1',
    guideId: null,
    brushId,
    size,
    material: createDefaultMaterial(),
    points,
  };
}

function computeSignedVolume(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute('position');
  const idx = geometry.getIndex();
  if (!idx) return 0;
  let vol = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1));
    c.fromBufferAttribute(pos, idx.getX(i + 2));
    cross.crossVectors(b, c);
    vol += a.dot(cross) / 6;
  }
  return vol;
}

function assertValidAttributes(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const opacity = geometry.getAttribute('aOpacity');
  const color = geometry.getAttribute('aColor');
  const idx = geometry.getIndex();

  expect(pos.count).toBeGreaterThan(0);
  expect(norm.count).toBe(pos.count);
  expect(uv.count).toBe(pos.count);
  expect(opacity.count).toBe(pos.count);
  expect(color.count).toBe(pos.count);
  expect(idx).not.toBeNull();
  expect(idx!.count).toBeGreaterThanOrEqual(3);
  expect(idx!.count % 3).toBe(0);

  for (let i = 0; i < pos.count; i++) {
    expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
    expect(nLen).toBeGreaterThan(0.95);
    expect(nLen).toBeLessThan(1.05);
    expect(Number.isFinite(uv.getX(i) + uv.getY(i))).toBe(true);
    expect(Number.isFinite(opacity.getX(i))).toBe(true);
    expect(Number.isFinite(color.getX(i) + color.getY(i) + color.getZ(i))).toBe(true);
  }
}

describe('Mega Brush Hybrid Gelombang 1 Engine', () => {
  it('exposes 1,280 unique built-in brushes across 32 packs, 12 builders, 60 grains, and zero em dashes', () => {
    expect(BRUSH_PACKS).toHaveLength(32);
    expect(BRUSH_PACK_IDS).toHaveLength(32);
    expect(GRAIN_TEXTURE_IDS).toHaveLength(60);
    expect(BRUSH_GEOMETRY_KINDS).toHaveLength(12);
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(1280);

    const ids = new Set<string>();
    const names = new Set<string>();
    const packCounts = new Map<string, number>();
    const seenFx = new Set<string>();
    const seenHulls = new Set<string>();
    const seenMoldings = new Set<string>();

    for (const preset of BRUSH_PRESETS) {
      expect(ids.has(preset.id), `duplicate id ${preset.id}`).toBe(false);
      expect(names.has(preset.name), `duplicate name ${preset.name}`).toBe(false);
      ids.add(preset.id);
      names.add(preset.name);
      packCounts.set(preset.packId ?? '', (packCounts.get(preset.packId ?? '') ?? 0) + 1);
      expect(preset.name).not.toContain('\u2014');
      expect(preset.description ?? '').not.toContain('\u2014');
      if (preset.shaderFx) seenFx.add(preset.shaderFx);
      if (preset.hullStyle) seenHulls.add(preset.hullStyle);
      if (preset.moldingProfile) seenMoldings.add(preset.moldingProfile);
    }

    for (const id of LEGACY_SAMPLE_IDS) {
      expect(ids.has(id)).toBe(true);
    }
    for (const packId of NEW_PACK_IDS) {
      expect(packCounts.get(packId) ?? 0).toBeGreaterThanOrEqual(52);
    }
    for (const fx of BRUSH_SHADER_FX_IDS) {
      if (fx !== 'none') expect(seenFx.has(fx), `missing shaderFx ${fx}`).toBe(true);
    }
    for (const style of HULL_STYLES) {
      expect(seenHulls.has(style), `missing hullStyle ${style}`).toBe(true);
    }
    for (const profile of MOLDING_PROFILES) {
      expect(seenMoldings.has(profile), `missing moldingProfile ${profile}`).toBe(true);
    }
  });

  it('builds valid outward-wound 3D geometry for all 4 new builders across every style/profile and tap', () => {
    const curve = makeCurve(22);
    const tap: StrokePoint[] = [
      { position: [0, 0.2, 0], normal: [0, 1, 0], pressure: 0.9, tilt: [0, 0], t: 0 },
    ];
    const base = getBrushPreset('technical-pen');

    for (const hullStyle of HULL_STYLES) {
      const preset: BrushPreset = {
        ...base,
        id: `test-hull-${hullStyle}`,
        builder: 'hull-sculpt',
        hullStyle,
      };
      const geo = buildStrokeGeometry(makeStroke('hull-c', preset.id, curve), preset);
      assertValidAttributes(geo);
      expect(computeSignedVolume(geo), `hull-sculpt ${hullStyle} winding`).toBeGreaterThan(0);
      geo.dispose();

      const tapGeo = buildStrokeGeometry(makeStroke('hull-t', preset.id, tap), preset);
      assertValidAttributes(tapGeo);
      expect(computeSignedVolume(tapGeo), `hull-sculpt tap ${hullStyle} winding`).toBeGreaterThan(0);
      tapGeo.dispose();
    }

    for (const strands of [2, 3, 4]) {
      const preset: BrushPreset = {
        ...base,
        id: `test-braid-${strands}`,
        builder: 'twisted-braid',
        braidStrands: strands,
        braidTwistRate: 2.8,
      };
      const geo = buildStrokeGeometry(makeStroke('braid-c', preset.id, curve), preset);
      assertValidAttributes(geo);
      expect(geo.getIndex()!.count).toBeGreaterThan(strands * 120);
      geo.dispose();

      const tapGeo = buildStrokeGeometry(makeStroke('braid-t', preset.id, tap), preset);
      assertValidAttributes(tapGeo);
      tapGeo.dispose();
    }

    const webPreset: BrushPreset = {
      ...base,
      id: 'test-web',
      builder: 'harmony-web',
      webDensity: 0.85,
      webReach: 0.9,
    };
    const webGeo = buildStrokeGeometry(makeStroke('web-c', webPreset.id, curve), webPreset);
    assertValidAttributes(webGeo);
    expect(webGeo.getIndex()!.count).toBeGreaterThan(180);
    webGeo.dispose();

    const webTapGeo = buildStrokeGeometry(makeStroke('web-t', webPreset.id, tap), webPreset);
    assertValidAttributes(webTapGeo);
    webTapGeo.dispose();

    for (const moldingProfile of MOLDING_PROFILES) {
      const preset: BrushPreset = {
        ...base,
        id: `test-molding-${moldingProfile}`,
        builder: 'architectural-extrude',
        moldingProfile,
      };
      const geo = buildStrokeGeometry(makeStroke('molding-c', preset.id, curve), preset);
      assertValidAttributes(geo);
      expect(computeSignedVolume(geo), `molding ${moldingProfile} winding`).toBeGreaterThan(0);
      geo.dispose();

      const tapGeo = buildStrokeGeometry(makeStroke('molding-t', preset.id, tap), preset);
      assertValidAttributes(tapGeo);
      expect(computeSignedVolume(tapGeo), `molding tap ${moldingProfile} winding`).toBeGreaterThan(0);
      tapGeo.dispose();
    }

    // DynamicStrokeBuffer preview cap works smoothly for long twisted braids
    const longCurve = makeCurve(240);
    const braidPreset: BrushPreset = {
      ...base,
      id: 'test-braid-cap',
      builder: 'twisted-braid',
      braidStrands: 4,
      braidTwistRate: 3.0,
    };
    const dyn = new DynamicStrokeBuffer();
    dyn.update(makeStroke('long-braid', braidPreset.id, longCurve), braidPreset);
    expect(dyn.geometry.drawRange.count).toBeGreaterThan(0);
    expect(dyn.geometry.drawRange.count).toBeLessThanOrEqual(4 * 180 * 6 * 6 + 400);
    dyn.dispose();
  });

  it('generates all 20 new grains with continuous alpha coverage and supports repeatWrap on custom tips', () => {
    const factory = new BrushTextureFactory(64);
    for (const id of NEW_GRAINS) {
      const tex = factory.getTexture(id);
      const data = tex.image.data as Uint8Array;
      expect(data.length).toBe(64 * 64 * 4);
      let midNonZero = 0;
      let totalAlpha = 0;
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const a = data[(y * 64 + x) * 4 + 3];
          totalAlpha += a;
          if (y === 32 && a > 0) midNonZero++;
        }
      }
      expect(totalAlpha, `empty grain ${id}`).toBeGreaterThan(0);
      if (isStampGrainTexture(id)) {
        expect(id === 'constellation' || id === 'snowflake').toBe(true);
        expect(tex.wrapS).toBe(THREE.ClampToEdgeWrapping);
        expect(tex.wrapT).toBe(THREE.ClampToEdgeWrapping);
      } else {
        expect(tex.wrapS).toBe(THREE.RepeatWrapping);
        expect(midNonZero, `gap in continuous grain ${id}`).toBeGreaterThanOrEqual(56);
      }
    }

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII=';
    const clampedTex = factory.getCustomTipTexture(tinyPng, false);
    const repeatTex = factory.getCustomTipTexture(tinyPng, true);
    expect(clampedTex).not.toBeNull();
    expect(repeatTex).not.toBeNull();
    expect(clampedTex).not.toBe(repeatTex);
    expect(clampedTex!.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(repeatTex!.wrapS).toBe(THREE.RepeatWrapping);
    factory.dispose();
  });

  it('shares a single uTime uniform across all stroke materials and maps all 8 shaderFx modes cleanly', () => {
    const texFactory = new BrushTextureFactory(32);
    const matFactory = new StrokeMaterialFactory(texFactory);
    const baseCfg = createDefaultMaterial();

    const mats = BRUSH_SHADER_FX_IDS.map((fx, i) =>
      matFactory.createMaterial(baseCfg, 'solid', undefined, true, false, fx, 0.5 + i * 0.25),
    );

    const firstUniforms = mats[0].userData.guratUniforms as GuratMaterialUniforms;
    for (let i = 0; i < BRUSH_SHADER_FX_IDS.length; i++) {
      const fx = BRUSH_SHADER_FX_IDS[i];
      const u = mats[i].userData.guratUniforms as GuratMaterialUniforms;
      expect(u.uShaderFx.value).toBe(SHADER_FX_INDEX[fx]);
      expect(u.uTime).toBe(firstUniforms.uTime);
      expect(mats[i].customProgramCacheKey()).toBe(mats[0].customProgramCacheKey());
    }

    matFactory.updateTime(4.25);
    expect(matFactory.getTime()).toBe(4.25);
    for (const mat of mats) {
      expect((mat.userData.guratUniforms as GuratMaterialUniforms).uTime.value).toBe(4.25);
    }

    // updateMaterial updates shaderFx & shaderSpeed without material rebuild
    matFactory.updateMaterial(mats[0], baseCfg, false, 'water-flow', 3.5);
    expect((mats[0].userData.guratUniforms as GuratMaterialUniforms).uShaderFx.value).toBe(
      SHADER_FX_INDEX['water-flow'],
    );
    expect((mats[0].userData.guratUniforms as GuratMaterialUniforms).uShaderSpeed.value).toBe(3.5);

    matFactory.dispose();
    texFactory.dispose();
  });

  it('round-trips all new fields through BrushSerializer and stays backward compatible with v1 brushes', () => {
    const custom: CustomBrushDefinition = {
      id: 'custom-mega-1',
      name: 'Plasma Braid Hull',
      category: 'sculpt',
      builder: 'twisted-braid',
      grainTextureId: 'carbon-fiber',
      defaultMaterialMode: 'glow',
      defaultSize: 0.08,
      defaultOpacity: 0.95,
      taperStart: 0.1,
      taperEnd: 0.12,
      hullStyle: 'diamond',
      braidStrands: 4,
      braidTwistRate: 4.2,
      webDensity: 0.72,
      webReach: 0.95,
      moldingProfile: 'i-beam',
      shaderFx: 'plasma',
      shaderSpeed: 2.5,
    };

    const json = serializeBrushFile(custom);
    const parsed = deserializeBrushFile(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.brush.hullStyle).toBe('diamond');
      expect(parsed.brush.braidStrands).toBe(4);
      expect(parsed.brush.braidTwistRate).toBe(4.2);
      expect(parsed.brush.webDensity).toBe(0.72);
      expect(parsed.brush.webReach).toBe(0.95);
      expect(parsed.brush.moldingProfile).toBe('i-beam');
      expect(parsed.brush.shaderFx).toBe('plasma');
      expect(parsed.brush.shaderSpeed).toBe(2.5);
    }

    // Legacy v1 definition without any new fields remains valid
    const legacy = parseCustomBrushDefinition({
      id: 'legacy-v1-brush',
      name: 'Legacy Pen',
      category: 'ink',
      builder: 'ribbon',
      grainTextureId: 'solid',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.05,
      defaultOpacity: 1,
      taperStart: 0.08,
      taperEnd: 0.1,
    });
    expect(legacy.ok).toBe(true);

    // Invalid enum values are rejected cleanly
    const badFx = parseCustomBrushDefinition({ ...custom, shaderFx: 'laser-eyes' });
    expect(badFx.ok).toBe(false);
    const badHull = parseCustomBrushDefinition({ ...custom, hullStyle: 'cube' });
    expect(badHull.ok).toBe(false);
    const badMolding = parseCustomBrushDefinition({ ...custom, moldingProfile: 'donut' });
    expect(badMolding.ok).toBe(false);

    // Out-of-range numeric fields are clamped strictly
    const clamped = parseCustomBrushDefinition({
      ...custom,
      braidStrands: 99,
      braidTwistRate: 99,
      webDensity: -2,
      webReach: 5,
      shaderSpeed: 50,
    });
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.brush.braidStrands).toBe(4);
      expect(clamped.brush.braidTwistRate).toBe(6);
      expect(clamped.brush.webDensity).toBe(0.1);
      expect(clamped.brush.webReach).toBe(1.2);
      expect(clamped.brush.shaderSpeed).toBe(4);
    }
  });
});
