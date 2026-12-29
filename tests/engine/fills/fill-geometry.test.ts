import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  sanitizeContour2D,
  computePlaneBasis,
  projectWorldPointsToPlane2D,
  buildFillGeometry,
  isPointInFillPolygon,
  raycastFillPolygon,
  createPortalFrameArtwork,
} from '../../../src/engine/fills/FillGeometryBuilder';
import { createDefaultMaterial, type FillPolygonData, type Vec3 } from '../../../src/engine/core/types';

function makeFill(overrides: Partial<FillPolygonData> = {}): FillPolygonData {
  return {
    id: 'fill-1',
    groupId: 'group-1',
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    material: createDefaultMaterial(),
    ...overrides,
  };
}

function assertAllAttributesFinite(geometry: THREE.BufferGeometry): void {
  for (const name of ['position', 'normal', 'uv']) {
    const attr = geometry.getAttribute(name);
    expect(attr).toBeDefined();
    for (let i = 0; i < attr.array.length; i++) {
      expect(Number.isFinite(attr.array[i])).toBe(true);
    }
  }
}

function computeTotalAreaAndCheckWinding(
  geometry: THREE.BufferGeometry,
  expectedNormal: THREE.Vector3,
): number {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  expect(index).not.toBeNull();
  const indices = index!.array;
  expect(indices.length % 3).toBe(0);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();
  let totalArea = 0;

  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i];
    const ib = indices[i + 1];
    const ic = indices[i + 2];
    expect(ia).toBeGreaterThanOrEqual(0);
    expect(ib).toBeGreaterThanOrEqual(0);
    expect(ic).toBeGreaterThanOrEqual(0);
    expect(ia).toBeLessThan(pos.count);
    expect(ib).toBeLessThan(pos.count);
    expect(ic).toBeLessThan(pos.count);

    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    expect(cross.dot(expectedNormal)).toBeGreaterThan(0);
    totalArea += 0.5 * cross.length();
  }

  return totalArea;
}

describe('FillGeometryBuilder', () => {
  it('sanitizes 2D contours by dropping non-finite points and deduplicating consecutive and closing vertices', () => {
    const cleaned = sanitizeContour2D([
      [0, 0],
      [0.00001, 0],
      [Number.NaN, 5],
      [1, 0],
      [1, 0],
      [Number.POSITIVE_INFINITY, 0],
      [1, 1],
      [0, 1],
      [0, 0.00002],
    ]);
    expect(cleaned).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);

    expect(sanitizeContour2D([])).toEqual([]);
    expect(sanitizeContour2D([[1, 1], [1, 1]])).toEqual([[1, 1]]);
  });

  it('computes right-handed orthonormal plane bases with safe fallbacks', () => {
    const xy = computePlaneBasis([0, 0, 1]);
    expect(xy.normal.toArray()).toEqual([0, 0, 1]);
    expect(xy.tangent.x).toBeCloseTo(1, 6);
    expect(xy.tangent.y).toBeCloseTo(0, 6);
    expect(xy.tangent.z).toBeCloseTo(0, 6);
    expect(xy.bitangent.x).toBeCloseTo(0, 6);
    expect(xy.bitangent.y).toBeCloseTo(1, 6);
    expect(xy.bitangent.z).toBeCloseTo(0, 6);

    // Arbitrary tilted normal with non-orthogonal preferred tangent
    const arbitrary = computePlaneBasis([0, 2, 0], [1, 5, 0]);
    expect(arbitrary.normal.length()).toBeCloseTo(1, 6);
    expect(arbitrary.tangent.length()).toBeCloseTo(1, 6);
    expect(arbitrary.bitangent.length()).toBeCloseTo(1, 6);
    expect(arbitrary.tangent.dot(arbitrary.normal)).toBeCloseTo(0, 6);
    expect(arbitrary.bitangent.dot(arbitrary.normal)).toBeCloseTo(0, 6);
    expect(arbitrary.tangent.dot(arbitrary.bitangent)).toBeCloseTo(0, 6);
    const cross = new THREE.Vector3().crossVectors(arbitrary.tangent, arbitrary.bitangent);
    expect(cross.dot(arbitrary.normal)).toBeCloseTo(1, 6);

    // Fallback when normal is degenerate or preferredTangent is parallel to normal
    const fallback = computePlaneBasis([0, 0, 0], [Number.NaN, 0, 0]);
    expect(fallback.normal.toArray()).toEqual([0, 0, 1]);
    const parallel = computePlaneBasis([0, 0, 1], [0, 0, 5]);
    expect(parallel.tangent.dot(parallel.normal)).toBeCloseTo(0, 6);
    expect(parallel.tangent.length()).toBeCloseTo(1, 6);
  });

  it('triangulates valid closed polygons into indexed BufferGeometry with finite attributes, planar UVs, and outward winding', () => {
    const fill = makeFill({
      planeOrigin: [2, -1, 3],
      contour: [
        [-2, -1],
        [2, -1],
        [2, 1],
        [0, 0], // concave notch
        [-2, 1],
      ],
    });
    const geometry = buildFillGeometry(fill);
    try {
      const pos = geometry.getAttribute('position');
      const norm = geometry.getAttribute('normal');
      const uv = geometry.getAttribute('uv');
      const index = geometry.getIndex();

      expect(pos.count).toBe(5);
      expect(index).not.toBeNull();
      expect(index!.count).toBe(9);
      assertAllAttributesFinite(geometry);

      // Normals match planeNormal and planar UVs match contour coords
      for (let i = 0; i < pos.count; i++) {
        expect(norm.getX(i)).toBeCloseTo(0, 6);
        expect(norm.getY(i)).toBeCloseTo(0, 6);
        expect(norm.getZ(i)).toBeCloseTo(1, 6);
        expect(uv.getX(i)).toBeCloseTo(fill.contour[i][0], 6);
        expect(uv.getY(i)).toBeCloseTo(fill.contour[i][1], 6);
      }

      // Expected area: 4*2 rectangle minus triangle base 4 height 1 = 8 - 2 = 6
      const area = computeTotalAreaAndCheckWinding(geometry, new THREE.Vector3(0, 0, 1));
      expect(area).toBeCloseTo(6, 5);

      // Clockwise outer contour + CCW hole normalize cleanly to outward +Z winding
      const reversedFill = makeFill({
        contour: [
          [-2, -2],
          [-2, 2],
          [2, 2],
          [2, -2],
        ],
        holes: [
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ],
        ],
      });
      const reversedGeo = buildFillGeometry(reversedFill);
      try {
        assertAllAttributesFinite(reversedGeo);
        const reversedArea = computeTotalAreaAndCheckWinding(
          reversedGeo,
          new THREE.Vector3(0, 0, 1),
        );
        expect(reversedArea).toBeCloseTo(16 - 4, 5);
      } finally {
        reversedGeo.dispose();
      }
    } finally {
      geometry.dispose();
    }
  });

  it('Review Focus #2: returns safe empty BufferGeometry without throwing or NaN for degenerate contours', () => {
    const cases: Array<{ label: string; fill: FillPolygonData }> = [
      { label: 'empty contour', fill: makeFill({ contour: [] }) },
      { label: '1 point', fill: makeFill({ contour: [[0, 0]] }) },
      { label: '2 points', fill: makeFill({ contour: [[0, 0], [1, 0]] }) },
      {
        label: 'all duplicate vertices',
        fill: makeFill({ contour: [[2, 3], [2, 3], [2, 3], [2, 3]] }),
      },
      {
        label: 'near-duplicate vertices within tolerance',
        fill: makeFill({ contour: [[0, 0], [1e-6, 0], [0, 1e-6]] }),
      },
      {
        label: 'collinear horizontal 3-point line',
        fill: makeFill({ contour: [[0, 0], [1, 0], [2, 0]] }),
      },
      {
        label: 'collinear diagonal line',
        fill: makeFill({ contour: [[-1, -1], [0, 0], [2, 2], [3, 3]] }),
      },
      {
        label: 'NaN in 4-point contour',
        fill: makeFill({ contour: [[0, 0], [1, 0], [Number.NaN, 1], [0, 1]] }),
      },
      {
        label: 'Infinity in contour',
        fill: makeFill({ contour: [[0, 0], [Number.POSITIVE_INFINITY, 0], [0, 1]] }),
      },
      {
        label: 'NaN in hole',
        fill: makeFill({
          holes: [[[-0.5, -0.5], [Number.NaN, -0.5], [0.5, 0.5]]],
        }),
      },
      {
        label: 'non-finite planeNormal',
        fill: makeFill({ planeNormal: [0, Number.NaN, 1] }),
      },
      {
        label: 'non-finite planeOrigin',
        fill: makeFill({ planeOrigin: [Number.NEGATIVE_INFINITY, 0, 0] }),
      },
      {
        label: 'non-finite planeTangent',
        fill: makeFill({ planeTangent: [1, Number.NaN, 0] }),
      },
    ];

    for (const { label, fill } of cases) {
      let geometry: THREE.BufferGeometry | undefined;
      expect(() => {
        geometry = buildFillGeometry(fill);
      }, label).not.toThrow();
      expect(geometry, label).toBeDefined();
      expect(geometry!.getAttribute('position').count, label).toBe(0);
      assertAllAttributesFinite(geometry!);
      geometry!.dispose();
    }

    // Degenerate hole (collinear / < 3 unique points) is safely skipped while outer still builds
    const withDegenerateHole = makeFill({
      holes: [
        [[0, 0], [0.5, 0], [1, 0]],
        [[0.2, 0.2], [0.2, 0.2]],
      ],
    });
    const safeGeo = buildFillGeometry(withDegenerateHole);
    try {
      const area = computeTotalAreaAndCheckWinding(safeGeo, new THREE.Vector3(0, 0, 1));
      expect(area).toBeCloseTo(4, 5);
    } finally {
      safeGeo.dispose();
    }
  });

  it('Review Focus #3: Portal Frame cutout hole passes points and raycasts cleanly through the open window', () => {
    const portal = createPortalFrameArtwork({
      canvasId: 'canvas-1',
      layerId: 'layer-1',
      groupId: 'group-1',
      backgroundColor: '#f5f5f7',
      fillId: 'fill-portal',
      borderStrokeId: 'stroke-portal',
    });

    expect(portal.fill.id).toBe('fill-portal');
    expect(portal.fill.canvasId).toBe('canvas-1');
    expect(portal.fill.canvasLayerId).toBe('layer-1');
    expect(portal.fill.groupId).toBe('group-1');
    expect(portal.fill.material.color).toBe('#f5f5f7');
    expect(portal.fill.material.opacity).toBe(1);
    expect(portal.fill.material.mode).toBe('shadeless');
    expect(portal.fill.holes).toHaveLength(1);

    expect(portal.borderStroke.id).toBe('stroke-portal');
    expect(portal.borderStroke.canvasId).toBe('canvas-1');
    expect(portal.borderStroke.canvasLayerId).toBe('layer-1');
    expect(portal.borderStroke.groupId).toBe('group-1');
    expect(portal.borderStroke.points.length).toBeGreaterThanOrEqual(8);
    for (const pt of portal.borderStroke.points) {
      expect(Number.isFinite(pt.position[0])).toBe(true);
      expect(Number.isFinite(pt.position[1])).toBe(true);
      expect(Number.isFinite(pt.position[2])).toBe(true);
      expect(Number.isFinite(pt.normal[2])).toBe(true);
      expect(Number.isFinite(pt.pressure)).toBe(true);
    }

    // Geometry area must equal outer (3.2^2 = 10.24) minus hole (2.0^2 = 4.0) = 6.24
    const portalGeo = buildFillGeometry(portal.fill);
    try {
      assertAllAttributesFinite(portalGeo);
      const area = computeTotalAreaAndCheckWinding(portalGeo, new THREE.Vector3(0, 0, 1));
      expect(area).toBeCloseTo(3.2 * 3.2 - 2.0 * 2.0, 5);
    } finally {
      portalGeo.dispose();
    }

    // 2D hit tests respect hole cutout
    expect(isPointInFillPolygon([1.3, 0], portal.fill.contour, portal.fill.holes)).toBe(true);
    expect(isPointInFillPolygon([0, 1.3], portal.fill.contour, portal.fill.holes)).toBe(true);
    expect(isPointInFillPolygon([0, 0], portal.fill.contour, portal.fill.holes)).toBe(false);
    expect(isPointInFillPolygon([1.7, 0], portal.fill.contour, portal.fill.holes)).toBe(false);
    expect(isPointInFillPolygon([Number.NaN, 0], portal.fill.contour, portal.fill.holes)).toBe(false);

    // Raycasts in identity space
    const centerRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(raycastFillPolygon(centerRay, portal.fill)).toBeNull();

    const borderRay = new THREE.Ray(new THREE.Vector3(1.3, 0, 5), new THREE.Vector3(0, 0, -1));
    const borderHit = raycastFillPolygon(borderRay, portal.fill);
    expect(borderHit).not.toBeNull();
    expect(borderHit!.worldPos[0]).toBeCloseTo(1.3, 5);
    expect(borderHit!.worldPos[1]).toBeCloseTo(0, 5);
    expect(borderHit!.worldPos[2]).toBeCloseTo(0, 5);
    expect(borderHit!.distance).toBeCloseTo(5, 5);

    // Ray aimed outside frame, behind ray origin, or parallel returns null
    expect(
      raycastFillPolygon(
        new THREE.Ray(new THREE.Vector3(2.0, 0, 5), new THREE.Vector3(0, 0, -1)),
        portal.fill,
      ),
    ).toBeNull();
    expect(
      raycastFillPolygon(
        new THREE.Ray(new THREE.Vector3(1.3, 0, 5), new THREE.Vector3(0, 0, 1)),
        portal.fill,
      ),
    ).toBeNull();
    expect(
      raycastFillPolygon(
        new THREE.Ray(new THREE.Vector3(1.3, 0, 5), new THREE.Vector3(1, 0, 0)),
        portal.fill,
      ),
    ).toBeNull();

    // Non-uniformly scaled, rotated, and translated worldMatrix
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(3, 1, -2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
      new THREE.Vector3(2, 1, 1),
    );
    // Under +90deg Y rotation + scale [2, 1, 1] + translate [3, 1, -2]:
    // Local +X maps to world -Z (scaled by 2). Local border [1.3, 0, 0] -> world [3, 1, -4.6]
    const worldCenterRay = new THREE.Ray(new THREE.Vector3(8, 1, -2), new THREE.Vector3(-1, 0, 0));
    expect(raycastFillPolygon(worldCenterRay, portal.fill, matrix)).toBeNull();

    const worldBorderRay = new THREE.Ray(
      new THREE.Vector3(8, 1, -4.6),
      new THREE.Vector3(-2, 0, 0), // unnormalized direction verifies world distance calculation
    );
    const transformedHit = raycastFillPolygon(worldBorderRay, portal.fill, matrix);
    expect(transformedHit).not.toBeNull();
    expect(transformedHit!.worldPos[0]).toBeCloseTo(3, 5);
    expect(transformedHit!.worldPos[1]).toBeCloseTo(1, 5);
    expect(transformedHit!.worldPos[2]).toBeCloseTo(-4.6, 5);
    expect(transformedHit!.distance).toBeCloseTo(5, 5);

    // Singular zero-scale worldMatrix returns null safely
    const singular = new THREE.Matrix4().makeScale(1, 0, 1);
    expect(raycastFillPolygon(borderRay, portal.fill, singular)).toBeNull();

    // Invalid custom holeSize >= outerSize is clamped safely
    const customPortal = createPortalFrameArtwork({
      canvasId: 'c2',
      layerId: 'l2',
      groupId: 'g2',
      backgroundColor: '#111827',
      borderColor: '#f8fafc',
      outerSize: 4.0,
      holeSize: 5.0,
      fillId: 'f2',
      borderStrokeId: 's2',
    });
    expect(customPortal.borderStroke.material.color).toBe('#f8fafc');
    expect(isPointInFillPolygon([0, 0], customPortal.fill.contour, customPortal.fill.holes)).toBe(false);
    expect(isPointInFillPolygon([1.9, 0], customPortal.fill.contour, customPortal.fill.holes)).toBe(true);
  });

  it('projects 3D points onto an arbitrary tilted sphere-tangent plane and round-trips through buildFillGeometry', () => {
    const sphereRadius = 2;
    const normalVec = new THREE.Vector3(1, 1, 1).normalize();
    const originVec = normalVec.clone().multiplyScalar(sphereRadius);
    const basis = computePlaneBasis([normalVec.x, normalVec.y, normalVec.z]);

    const localCorners: Array<[number, number]> = [
      [-0.5, -0.4],
      [0.6, -0.3],
      [0.4, 0.7],
      [-0.6, 0.5],
    ];
    const worldPoints: Vec3[] = localCorners.map(([u, v]) => {
      const p = originVec
        .clone()
        .addScaledVector(basis.tangent, u)
        .addScaledVector(basis.bitangent, v);
      return [p.x, p.y, p.z];
    });
    // Append duplicate closing point to verify clean deduplication
    worldPoints.push([...worldPoints[0]] as Vec3);

    const projected = projectWorldPointsToPlane2D(
      worldPoints,
      [originVec.x, originVec.y, originVec.z],
      [normalVec.x, normalVec.y, normalVec.z],
    );
    expect(projected.contour).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      expect(projected.contour[i][0]).toBeCloseTo(localCorners[i][0], 5);
      expect(projected.contour[i][1]).toBeCloseTo(localCorners[i][1], 5);
    }

    const fill = makeFill({
      planeOrigin: projected.origin,
      planeNormal: projected.normal,
      planeTangent: projected.tangent,
      contour: projected.contour,
    });
    const geometry = buildFillGeometry(fill);
    try {
      const pos = geometry.getAttribute('position');
      const norm = geometry.getAttribute('normal');
      expect(pos.count).toBe(4);
      assertAllAttributesFinite(geometry);

      for (let i = 0; i < 4; i++) {
        expect(pos.getX(i)).toBeCloseTo(worldPoints[i][0], 5);
        expect(pos.getY(i)).toBeCloseTo(worldPoints[i][1], 5);
        expect(pos.getZ(i)).toBeCloseTo(worldPoints[i][2], 5);
        expect(norm.getX(i)).toBeCloseTo(normalVec.x, 5);
        expect(norm.getY(i)).toBeCloseTo(normalVec.y, 5);
        expect(norm.getZ(i)).toBeCloseTo(normalVec.z, 5);
      }

      const area = computeTotalAreaAndCheckWinding(geometry, normalVec);
      expect(area).toBeGreaterThan(0.8);
    } finally {
      geometry.dispose();
    }
  });
});
