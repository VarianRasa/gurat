import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  BRUSH_PRESETS,
  getBrushPreset,
  type BrushCategory,
  type BrushGeometryKind,
} from '../../../src/engine/brushes/BrushPresets';
import {
  resampleStrokePoints,
  computeParallelTransportFrames,
} from '../../../src/engine/brushes/ParallelTransport';
import {
  buildStrokeGeometry,
  DynamicStrokeBuffer,
} from '../../../src/engine/brushes/StrokeGeometryBuilder';
import {
  createDefaultMaterial,
  type StrokeData,
  type StrokePoint,
} from '../../../src/engine/core/types';

function makePoint(
  position: [number, number, number],
  normal: [number, number, number] = [0, 1, 0],
  pressure = 0.7,
  t = 0,
): StrokePoint {
  return { position, normal, pressure, tilt: [0, 0], t };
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

function makeSCurvePoints(count = 20): StrokePoint[] {
  const pts: StrokePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = (t - 0.5) * 4;
    const z = Math.sin(t * Math.PI * 2) * 1.1;
    const y = Math.cos(t * Math.PI) * 0.25;
    pts.push(makePoint([x, y, z], [0, 1, 0], 0.4 + 0.5 * Math.sin(t * Math.PI), t));
  }
  return pts;
}

function assertValidGeometry(
  geometry: THREE.BufferGeometry,
  expectNonEmpty: boolean,
): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex();

  expect(pos).toBeDefined();
  expect(norm).toBeDefined();
  expect(uv).toBeDefined();
  expect(index).not.toBeNull();

  if (!expectNonEmpty) {
    expect(pos.count).toBe(0);
    expect(norm.count).toBe(0);
    expect(uv.count).toBe(0);
    expect(index!.count).toBe(0);
    return;
  }

  expect(pos.count).toBeGreaterThan(0);
  expect(norm.count).toBe(pos.count);
  expect(uv.count).toBe(pos.count);
  expect(index!.count).toBeGreaterThanOrEqual(3);
  expect(index!.count % 3).toBe(0);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    expect(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz)).toBe(true);

    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true);
    const nLen = Math.hypot(nx, ny, nz);
    expect(nLen).toBeGreaterThan(0.95);
    expect(nLen).toBeLessThan(1.05);

    const u = uv.getX(i);
    const v = uv.getY(i);
    expect(Number.isFinite(u) && Number.isFinite(v)).toBe(true);
  }

  for (let i = 0; i < index!.count; i++) {
    const idx = index!.getX(i);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(pos.count);
  }
}

const FOUR_BUILDERS = ['tapered-ink', 'round-paint', 'soft-charcoal', 'foliage-leaves'] as const;

describe('BrushPresets', () => {
  it('defines 640+ unique presets spanning all 7 built-in categories and all 8 builders', () => {
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(640);

    const ids = BRUSH_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(BRUSH_PRESETS.length);

    const categories = new Set<BrushCategory>(BRUSH_PRESETS.map((p) => p.category));
    expect(categories).toEqual(
      new Set<BrushCategory>(['sketch', 'ink', 'paint', 'marker', 'sculpt', 'nature', 'pattern']),
    );

    const builders = new Set<BrushGeometryKind>(BRUSH_PRESETS.map((p) => p.builder));
    expect(builders).toEqual(
      new Set<BrushGeometryKind>([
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
      ]),
    );

    const requiredIds = [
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
    for (const id of requiredIds) {
      expect(getBrushPreset(id).id).toBe(id);
    }
  });

  it('falls back cleanly to technical-pen for unknown preset IDs', () => {
    expect(getBrushPreset('does-not-exist').id).toBe('technical-pen');
  });
});

describe('ParallelTransport', () => {
  it('resamples curves smoothly with normalized monotonic arc-length t', () => {
    expect(resampleStrokePoints([])).toEqual([]);

    const single = resampleStrokePoints([makePoint([1, 2, 3])]);
    expect(single).toHaveLength(1);
    expect(single[0].t).toBe(0);

    const pair = resampleStrokePoints([makePoint([0, 0, 0]), makePoint([2, 0, 0])], 4);
    expect(pair.length).toBeGreaterThanOrEqual(4);
    expect(pair[0].t).toBe(0);
    expect(pair[pair.length - 1].t).toBeCloseTo(1, 5);

    const curve = resampleStrokePoints(makeSCurvePoints(8), 4);
    expect(curve.length).toBeGreaterThan(8);
    expect(curve[0].t).toBe(0);
    expect(curve[curve.length - 1].t).toBeCloseTo(1, 5);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i].t).toBeGreaterThanOrEqual(curve[i - 1].t);
    }
  });

  it('computes smooth twist-free Bishop frames across an S-curve inflection', () => {
    const resampled = resampleStrokePoints(makeSCurvePoints(16), 3);
    const frames = computeParallelTransportFrames(resampled, 0.08, 0.15, 0.2);
    expect(frames.length).toBe(resampled.length);

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      expect(f.tangent.length()).toBeCloseTo(1, 4);
      expect(f.normal.length()).toBeCloseTo(1, 4);
      expect(f.binormal.length()).toBeCloseTo(1, 4);
      expect(Math.abs(f.tangent.dot(f.normal))).toBeLessThan(1e-4);
      expect(Math.abs(f.tangent.dot(f.binormal))).toBeLessThan(1e-4);
      expect(Math.abs(f.normal.dot(f.binormal))).toBeLessThan(1e-4);
      expect(f.radius).toBeGreaterThan(0);
      expect(Number.isFinite(f.radius)).toBe(true);

      if (i > 0) {
        expect(f.normal.dot(frames[i - 1].normal)).toBeGreaterThan(0.5);
      }
    }
  });

  it('handles empty, single-point, and coincident strokes safely', () => {
    expect(computeParallelTransportFrames([], 0.05, 0.1, 0.1)).toEqual([]);

    const single = computeParallelTransportFrames([makePoint([1, 0, -1], [0, 1, 0])], 0.05, 0.2, 0.2);
    expect(single).toHaveLength(1);
    expect(single[0].tangent.length()).toBeCloseTo(1, 4);
    expect(single[0].normal.length()).toBeCloseTo(1, 4);
    expect(single[0].binormal.length()).toBeCloseTo(1, 4);
    expect(single[0].radius).toBeGreaterThan(0.01);

    const coincident = computeParallelTransportFrames(
      [makePoint([1, 1, 1]), makePoint([1, 1, 1]), makePoint([1, 1, 1])],
      0.05,
      0.2,
      0.2,
    );
    expect(coincident).toHaveLength(1);
    expect(coincident[0].normal.length()).toBeCloseTo(1, 4);
  });
});

function assertOutwardWinding(geometry: THREE.BufferGeometry, label = ''): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const index = geometry.getIndex()!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const avgN = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();

  let aligned = 0;
  const triCount = index.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = index.getX(t * 3);
    const i1 = index.getX(t * 3 + 1);
    const i2 = index.getX(t * 3 + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    faceN.crossVectors(e1, e2);
    if (faceN.lengthSq() < 1e-12) {
      aligned++;
      continue;
    }
    faceN.normalize();
    nA.fromBufferAttribute(norm, i0);
    nB.fromBufferAttribute(norm, i1);
    nC.fromBufferAttribute(norm, i2);
    avgN.addVectors(nA, nB).add(nC).normalize();
    if (faceN.dot(avgN) > 0.5) {
      aligned++;
    }
  }
  expect(aligned, `aligned ${aligned}/${triCount} for ${label}`).toBe(triCount);
}

describe('StrokeGeometryBuilder', () => {
  it('builds finite indexed geometry for all 4 core builders on multi-point curves', () => {
    const pts = makeSCurvePoints(18);
    for (const brushId of FOUR_BUILDERS) {
      const geom = buildStrokeGeometry(makeStroke(`s-${brushId}`, brushId, pts));
      assertValidGeometry(geom, true);
      assertOutwardWinding(geom, brushId);
      geom.dispose();
    }
  });

  it('builds valid geometry for every single built-in preset', () => {
    const pts = makeSCurvePoints(12);
    for (const preset of BRUSH_PRESETS) {
      const geom = buildStrokeGeometry(makeStroke(`preset-${preset.id}`, preset.id, pts, preset.defaultSize), preset);
      assertValidGeometry(geom, true);
      assertOutwardWinding(geom, `${preset.id} (${preset.builder} twist=${preset.braidTwistRate} strands=${preset.braidStrands})`);
      geom.dispose();
    }
  }, 90_000);

  it('produces outward-facing normals on tubes and rounded end caps', () => {
    const pts = [
      makePoint([0, 0, 0], [0, 1, 0], 1, 0),
      makePoint([1, 0, 0], [0, 1, 0], 1, 0.5),
      makePoint([2, 0, 0], [0, 1, 0], 1, 1),
    ];
    const geom = buildStrokeGeometry(makeStroke('tube-outward', '3d-tube', pts, 0.1));
    assertValidGeometry(geom, true);
    assertOutwardWinding(geom);
    geom.dispose();
  });

  it('Review Focus #1: handles 1-point taps, 2-point strokes, coincident points, and empty arrays across all 4 builders', () => {
    const onePoint = [makePoint([0.5, 1.0, -0.5], [0, 1, 0], 0.8, 0)];
    const twoPoints = [
      makePoint([0, 0, 0], [0, 1, 0], 0.8, 0),
      makePoint([0.05, 0, 0.02], [0, 1, 0], 0.8, 1),
    ];
    const coincidentPoints = [
      makePoint([1, 2, 3], [0, 0, 1], 0.7, 0),
      makePoint([1, 2, 3], [0, 0, 1], 0.7, 1),
    ];

    for (const brushId of FOUR_BUILDERS) {
      const emptyGeom = buildStrokeGeometry(makeStroke(`empty-${brushId}`, brushId, []));
      assertValidGeometry(emptyGeom, false);
      emptyGeom.dispose();

      const tapGeom = buildStrokeGeometry(makeStroke(`tap-${brushId}`, brushId, onePoint));
      assertValidGeometry(tapGeom, true);
      assertOutwardWinding(tapGeom);
      tapGeom.dispose();

      const shortGeom = buildStrokeGeometry(makeStroke(`short-${brushId}`, brushId, twoPoints));
      assertValidGeometry(shortGeom, true);
      assertOutwardWinding(shortGeom);
      shortGeom.dispose();

      const sameGeom = buildStrokeGeometry(makeStroke(`same-${brushId}`, brushId, coincidentPoints));
      assertValidGeometry(sameGeom, true);
      assertOutwardWinding(sameGeom);
      sameGeom.dispose();
    }
  });

  it('generates deterministic seeded scatter stamps per stroke id', () => {
    const pts = makeSCurvePoints(10);
    const g1 = buildStrokeGeometry(makeStroke('leaf-seed-a', 'foliage-leaves', pts));
    const g2 = buildStrokeGeometry(makeStroke('leaf-seed-a', 'foliage-leaves', pts));
    const g3 = buildStrokeGeometry(makeStroke('leaf-seed-b', 'foliage-leaves', pts));

    expect(Array.from(g1.getAttribute('position').array)).toEqual(
      Array.from(g2.getAttribute('position').array),
    );
    expect(Array.from(g1.getAttribute('position').array)).not.toEqual(
      Array.from(g3.getAttribute('position').array),
    );

    g1.dispose();
    g2.dispose();
    g3.dispose();
  });

  it('DynamicStrokeBuffer reuses the same BufferGeometry instance across updates and resets', () => {
    const buffer = new DynamicStrokeBuffer(64, 192);
    const initialGeom = buffer.geometry;

    const pts = makeSCurvePoints(4);
    buffer.update(makeStroke('dyn-1', 'tapered-ink', pts.slice(0, 2)));
    expect(buffer.geometry).toBe(initialGeom);
    expect(buffer.geometry.drawRange.count).toBeGreaterThan(0);

    // Growing beyond initial tiny capacity must still keep the same BufferGeometry instance
    buffer.update(makeStroke('dyn-1', '3d-tube', makeSCurvePoints(24)));
    expect(buffer.geometry).toBe(initialGeom);
    expect(buffer.geometry.drawRange.count).toBeGreaterThan(192);
    expect(buffer.geometry.boundingSphere).not.toBeNull();
    expect(Number.isFinite(buffer.geometry.boundingSphere!.radius)).toBe(true);
    expect(buffer.geometry.boundingSphere!.radius).toBeGreaterThan(0.5);

    buffer.reset();
    expect(buffer.geometry).toBe(initialGeom);
    expect(buffer.geometry.drawRange.count).toBe(0);

    buffer.dispose();
  });
});
