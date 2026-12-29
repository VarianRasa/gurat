import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  buildBentGuideGeometry,
  buildLoftGuideGeometry,
  buildRevolveGuideGeometry,
  resampleCurve3D,
} from '../../../src/engine/guides/LoftGuideBuilder';
import {
  buildImportedMeshGeometry,
  loadReferenceImageFile,
  loadReferenceModelFile,
  parseObjToReferenceMesh,
} from '../../../src/engine/guides/ReferenceLoader';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { createDefaultProject, type Vec3 } from '../../../src/engine/core/types';
import { deserializeGuratProject } from '../../../src/storage/GuratSerializer';

function makeFrontCamera(distance = 8): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

function assertAllFiniteUnitNormals(geometry: THREE.BufferGeometry): void {
  const normal = geometry.getAttribute('normal');
  expect(normal).toBeDefined();
  expect(normal.count).toBeGreaterThan(0);
  for (let i = 0; i < normal.count; i++) {
    const nx = normal.getX(i);
    const ny = normal.getY(i);
    const nz = normal.getZ(i);
    expect(Number.isFinite(nx)).toBe(true);
    expect(Number.isFinite(ny)).toBe(true);
    expect(Number.isFinite(nz)).toBe(true);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 3);
  }
}

function assertAllFinitePositions(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  expect(pos).toBeDefined();
  expect(pos.count).toBeGreaterThan(0);
  for (let i = 0; i < pos.count; i++) {
    expect(Number.isFinite(pos.getX(i))).toBe(true);
    expect(Number.isFinite(pos.getY(i))).toBe(true);
    expect(Number.isFinite(pos.getZ(i))).toBe(true);
  }
}

describe('LoftGuideBuilder', () => {
  it('resamples 3D curves to exact sample count and handles degenerate inputs', () => {
    const line = resampleCurve3D(
      [
        [0, 0, 0],
        [4, 0, 0],
      ],
      9,
    );
    expect(line).toHaveLength(9);
    expect(line[0].x).toBeCloseTo(0, 4);
    expect(line[4].x).toBeCloseTo(2, 4);
    expect(line[8].x).toBeCloseTo(4, 4);

    const empty = resampleCurve3D([], 5);
    expect(empty).toHaveLength(5);
    expect(empty.every((p) => p.lengthSq() === 0)).toBe(true);

    const single = resampleCurve3D([[1, 2, 3]], 4);
    expect(single).toHaveLength(4);
    expect(single.every((p) => p.x === 1 && p.y === 2 && p.z === 3)).toBe(true);
  });

  it('returns empty geometry for fewer than 2 loft curves', () => {
    const geo0 = buildLoftGuideGeometry([]);
    expect(geo0.getAttribute('position')).toBeUndefined();
    geo0.dispose();

    const geo1 = buildLoftGuideGeometry([
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
    ]);
    expect(geo1.getAttribute('position')).toBeUndefined();
    geo1.dispose();
  });

  it('builds 2-curve and 3-curve loft geometries with tension controlling mid-surface curvature', () => {
    const twoCurves: Vec3[][] = [
      [
        [-2, -1, 0],
        [2, -1, 0],
      ],
      [
        [-2, 1, 0],
        [2, 1, 0],
      ],
    ];
    const loft2 = buildLoftGuideGeometry(twoCurves, 0.5, 16, 12);
    assertAllFinitePositions(loft2);
    assertAllFiniteUnitNormals(loft2);
    expect(loft2.getAttribute('uv')).toBeDefined();
    expect(loft2.index).not.toBeNull();
    loft2.dispose();

    // 3 curves forming an arch along Z: tension 0 (linear) vs 1 (Catmull-Rom) must differ at mid-V
    const threeCurves: Vec3[][] = [
      [
        [-2, -2, 0],
        [2, -2, 0],
      ],
      [
        [-2, 0, 2],
        [2, 0, 2],
      ],
      [
        [-2, 2, 0],
        [2, 2, 0],
      ],
    ];
    const taut = buildLoftGuideGeometry(threeCurves, 0, 9, 9);
    const smooth = buildLoftGuideGeometry(threeCurves, 1, 9, 9);
    assertAllFinitePositions(taut);
    assertAllFiniteUnitNormals(taut);
    assertAllFinitePositions(smooth);
    assertAllFiniteUnitNormals(smooth);

    // At v index 2 (v = 0.25, halfway between curve 0 z=0 and curve 1 z=2):
    // linear z = 1.0, Catmull-Rom z = 1.25
    const midRowStart = 2 * 9;
    const zTaut = taut.getAttribute('position').getZ(midRowStart);
    const zSmooth = smooth.getAttribute('position').getZ(midRowStart);
    expect(zTaut).toBeCloseTo(1.0, 2);
    expect(zSmooth).toBeGreaterThan(zTaut + 0.15);

    taut.dispose();
    smooth.dispose();
  });

  it('auto-aligns reversed curve orientations to prevent bow-tie twisted lofts', () => {
    const curves: Vec3[][] = [
      [
        [-2, 0, -1],
        [0, 0, -1],
        [2, 0, -1],
      ],
      [
        // Intentionally reversed direction
        [2, 0, 1],
        [0, 0, 1],
        [-2, 0, 1],
      ],
    ];
    const geo = buildLoftGuideGeometry(curves, 0.5, 9, 5);
    assertAllFinitePositions(geo);
    assertAllFiniteUnitNormals(geo);

    const pos = geo.getAttribute('position');
    // Middle strip (v = 0.5, u = 0) should be near x = -2, NOT twisted across x = 0!
    const midStart = 2 * 9;
    expect(pos.getX(midStart)).toBeCloseTo(-2, 3);
    expect(pos.getX(midStart + 8)).toBeCloseTo(2, 3);
    geo.dispose();
  });

  it('bends geometry identically at angle 0 and curves smoothly at PI/2 with finite normals', () => {
    const base = new THREE.PlaneGeometry(4, 2, 16, 8);
    const identity = buildBentGuideGeometry(base, 0, 'x');
    const basePos = base.getAttribute('position');
    const idPos = identity.getAttribute('position');
    expect(idPos.count).toBe(basePos.count);
    for (let i = 0; i < basePos.count; i++) {
      expect(idPos.getX(i)).toBeCloseTo(basePos.getX(i), 5);
      expect(idPos.getY(i)).toBeCloseTo(basePos.getY(i), 5);
      expect(idPos.getZ(i)).toBeCloseTo(basePos.getZ(i), 5);
    }
    assertAllFiniteUnitNormals(identity);

    const bentX = buildBentGuideGeometry(base, Math.PI / 2, 'x');
    assertAllFinitePositions(bentX);
    assertAllFiniteUnitNormals(bentX);
    bentX.computeBoundingBox();
    // Ends must bend out into Z (> 0.5), center stays anchored near z=0
    expect(bentX.boundingBox!.max.z).toBeGreaterThan(0.5);
    // Original geometry must remain unmutated
    expect(base.getAttribute('position').getZ(0)).toBe(0);

    const bentY = buildBentGuideGeometry(base, -Math.PI / 2, 'y');
    assertAllFinitePositions(bentY);
    assertAllFiniteUnitNormals(bentY);
    bentY.computeBoundingBox();
    expect(bentY.boundingBox!.min.z).toBeLessThan(-0.2);

    base.dispose();
    identity.dispose();
    bentX.dispose();
    bentY.dispose();
  });

  it('builds a 360-degree revolve lathe geometry with finite unit normals and UVs', () => {
    const profile: Vec3[] = [
      [0.4, -1.2, 0],
      [0.9, -0.4, 0],
      [0.5, 0.4, 0],
      [0.7, 1.2, 0],
    ];
    const geo = buildRevolveGuideGeometry(profile, 32);
    assertAllFinitePositions(geo);
    assertAllFiniteUnitNormals(geo);
    expect(geo.getAttribute('uv')).toBeDefined();
    geo.computeBoundingBox();
    expect(geo.boundingBox!.min.x).toBeLessThan(-0.8);
    expect(geo.boundingBox!.max.x).toBeGreaterThan(0.8);
    expect(geo.boundingBox!.min.z).toBeLessThan(-0.8);
    expect(geo.boundingBox!.max.z).toBeGreaterThan(0.8);
    geo.dispose();

    const empty = buildRevolveGuideGeometry([[0.5, 0, 0]]);
    expect(empty.getAttribute('position')).toBeUndefined();
    empty.dispose();
  });
});

describe('ReferenceLoader', () => {
  it('parses OBJ triangles, quads, face texture/normal indices, and negative indices normalized to 3.0 units', () => {
    const obj = `
# Sample unit-ish box front + back quad + tri
v 10 0 0
v 14 0 0
v 14 2 0
v 10 2 0
v 10 0 2
v 14 0 2
f 1/1/1 2/2/1 3/3/1 4/4/1
f -6 -5 -4
`;
    const mesh = parseObjToReferenceMesh(obj, 'Crate');
    expect(mesh.name).toBe('Crate');
    // 6 vertices -> 18 floats; quad splits into 2 tris + 1 tri = 3 tris = 9 indices
    expect(mesh.indices).toHaveLength(9);
    expect(mesh.positions.length % 3).toBe(0);
    expect(mesh.positions.length).toBeGreaterThanOrEqual(12);

    const geo = buildImportedMeshGeometry(mesh.positions, mesh.indices);
    assertAllFinitePositions(geo);
    assertAllFiniteUnitNormals(geo);
    geo.computeBoundingBox();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    geo.boundingBox!.getSize(size);
    geo.boundingBox!.getCenter(center);

    expect(Math.max(size.x, size.y, size.z)).toBeCloseTo(3.0, 3);
    expect(center.x).toBeCloseTo(0, 3);
    expect(center.y).toBeCloseTo(0, 3);
    expect(center.z).toBeCloseTo(0, 3);
    geo.dispose();
  });

  it('rejects empty or invalid OBJ text cleanly', () => {
    expect(() => parseObjToReferenceMesh('')).toThrow();
    expect(() => parseObjToReferenceMesh('# comments only\nv 0 0 0\nv 1 0 0')).toThrow();
  });

  it('rejects unsupported file types in loadReferenceImageFile and loadReferenceModelFile', async () => {
    const badImg = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(loadReferenceImageFile(badImg)).rejects.toThrow();

    const badModel = new File(['hello'], 'scene.fbx', { type: 'application/octet-stream' });
    await expect(loadReferenceModelFile(badModel)).rejects.toThrow();

    const objFile = new File(
      ['v 0 0 0\nv 2 0 0\nv 0 2 0\nf 1 2 3'],
      'tri.obj',
      { type: 'text/plain' },
    );
    const loaded = await loadReferenceModelFile(objFile);
    expect(loaded.name).toBe('tri');
    expect(loaded.indices).toHaveLength(3);
  });

  it('rejects mislabeled image MIME types and unsafe data URLs in loadReferenceImageFile', async () => {
    const mislabeledSvg = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'evil.png', {
      type: 'image/svg+xml',
    });
    await expect(loadReferenceImageFile(mislabeledSvg)).rejects.toThrow(/unsupported reference image/i);

    const OriginalFileReader = globalThis.FileReader;
    class FakeFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', FakeFileReader);
    try {
      const emptyMimeEvil = new File(['<svg></svg>'], 'evil.png', { type: '' });
      await expect(loadReferenceImageFile(emptyMimeEvil)).rejects.toThrow(/unsupported reference image data/i);
    } finally {
      vi.stubGlobal('FileReader', OriginalFileReader);
    }
  });
});

describe('GuideManager advanced 3D guides', () => {
  let manager: GuideManager;

  beforeEach(() => {
    manager = new GuideManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  it('creates loft guide, raycasts via BVH, rebuilds BVH on setLoftTension, and hydrates cleanly', () => {
    const curves: Vec3[][] = [
      [
        [-2, -2, 0],
        [2, -2, 0],
      ],
      [
        [-2, 0, 2],
        [2, 0, 2],
      ],
      [
        [-2, 2, 0],
        [2, 2, 0],
      ],
    ];
    expect(manager.createLoftGuide([curves[0]])).toBeNull();

    const loft = manager.createLoftGuide(curves, 0, 'Canopy Loft');
    expect(loft).not.toBeNull();
    if (!loft) return;

    expect(loft.type).toBe('loft');
    expect(loft.loftTension).toBe(0);
    const mesh = manager.getGuideMesh(loft.id);
    expect(mesh).toBeDefined();
    expect(mesh!.geometry.boundsTree).toBeDefined();

    const oldGeo = mesh!.geometry;
    const oldGeoDispose = vi.spyOn(oldGeo, 'dispose');

    const camera = makeFrontCamera(8);
    const ray = new THREE.Ray(new THREE.Vector3(0, -1, 8), new THREE.Vector3(0, 0, -1));
    const hitTaut = manager.raycastSurface(ray, camera, new THREE.Vector3(), false, null);
    expect(hitTaut).not.toBeNull();
    expect(hitTaut!.guideId).toBe(loft.id);
    expect(hitTaut!.position[2]).toBeCloseTo(1.0, 1);

    // Update tension to 1.0: swaps geometry, disposes old geometry, rebuilds BVH, moves mid-surface forward
    expect(manager.setLoftTension(loft.id, 1)).toBe(true);
    expect(oldGeoDispose).toHaveBeenCalledTimes(1);
    expect(mesh!.geometry).not.toBe(oldGeo);
    expect(mesh!.geometry.boundsTree).toBeDefined();

    const hitSmooth = manager.raycastSurface(ray, camera, new THREE.Vector3(), false, null);
    expect(hitSmooth).not.toBeNull();
    expect(hitSmooth!.guideId).toBe(loft.id);
    expect(hitSmooth!.position[2]).toBeGreaterThan(hitTaut!.position[2] + 0.15);

    expect(manager.setLoftTension('missing', 0.5)).toBe(false);

    // Serialize / hydrate reconstructs full BVH mesh
    const restored = new GuideManager();
    restored.hydrate(manager.serialize());
    expect(restored.getGuideMesh(loft.id)?.geometry.boundsTree).toBeDefined();
    const restoredHit = restored.raycastSurface(ray, camera, new THREE.Vector3(), false, null);
    expect(restoredHit?.guideId).toBe(loft.id);
    expect(restoredHit!.position[2]).toBeCloseTo(hitSmooth!.position[2], 3);
    restored.dispose();
  });

  it('bends plane and extruded guides deterministically and rebuilds BVH', () => {
    const plane = manager.createPrimitiveGuide('plane', [0, 0, 0], 'Sheet');
    const sphere = manager.createPrimitiveGuide('sphere', [0, 0, 0], 'Ball');
    expect(manager.bendGuide(sphere.id, Math.PI / 2)).toBe(false);

    const mesh = manager.getGuideMesh(plane.id)!;
    const oldGeo = mesh.geometry;
    const oldDispose = vi.spyOn(oldGeo, 'dispose');

    expect(manager.bendGuide(plane.id, Math.PI / 2, 'x')).toBe(true);
    expect(oldDispose).toHaveBeenCalledTimes(1);
    expect(mesh.geometry.boundsTree).toBeDefined();
    expect(manager.getGuide(plane.id)?.type).toBe('bent');
    expect(manager.getGuide(plane.id)?.bendAngle).toBeCloseTo(Math.PI / 2, 4);
    expect(manager.getGuide(plane.id)?.bendAxis).toBe('x');

    // Re-bending to 0 restores exact flat plane (not cumulative!)
    expect(manager.bendGuide(plane.id, 0, 'x')).toBe(true);
    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox!.max.z).toBeCloseTo(0, 4);
    expect(mesh.geometry.boundingBox!.min.z).toBeCloseTo(0, 4);

    // Re-bend and verify hydrate rebuilds bent geometry with BVH
    expect(manager.bendGuide(plane.id, Math.PI / 3, 'x')).toBe(true);
    const restored = new GuideManager();
    restored.hydrate(manager.serialize());
    const restoredMesh = restored.getGuideMesh(plane.id)!;
    expect(restoredMesh.geometry.boundsTree).toBeDefined();
    restoredMesh.geometry.computeBoundingBox();
    expect(restoredMesh.geometry.boundingBox!.max.z).toBeGreaterThan(0.2);
    restored.dispose();
  });

  it('creates revolve guides with BVH raycasting and hydrates them', () => {
    const profile: Vec3[] = [
      [0.6, -1, 0],
      [1.0, 0, 0],
      [0.6, 1, 0],
    ];
    expect(manager.createRevolveGuide([profile[0]])).toBeNull();
    const vase = manager.createRevolveGuide(profile, 'Vase', 32);
    expect(vase).not.toBeNull();
    if (!vase) return;

    const camera = makeFrontCamera(6);
    const ray = new THREE.Ray(new THREE.Vector3(0, 0, 6), new THREE.Vector3(0, 0, -1));
    const hit = manager.raycastSurface(ray, camera, new THREE.Vector3(), false, null);
    expect(hit).not.toBeNull();
    expect(hit!.guideId).toBe(vase.id);
    expect(hit!.position[2]).toBeCloseTo(1.0, 1);

    const restored = new GuideManager();
    restored.hydrate(manager.serialize());
    expect(restored.getGuideMesh(vase.id)?.geometry.boundsTree).toBeDefined();
    restored.dispose();
  });

  it('creates reference image guides safely in headless mode, adjusts opacity, raycasts, and disposes textures', () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const ref = manager.createReferenceImageGuide(dataUrl, 16 / 9, [0, 0, 0], 'Blueprint', 0.6);
    expect(ref.type).toBe('reference-image');
    expect(ref.referenceAspect).toBeCloseTo(16 / 9, 4);
    expect(ref.referenceOpacity).toBeCloseTo(0.6, 4);

    const mesh = manager.getGuideMesh(ref.id)!;
    expect(mesh).toBeDefined();
    expect(mesh.geometry.boundsTree).toBeDefined();
    expect(mesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    const mat = mesh.material as THREE.MeshBasicMaterial;
    expect(mat.side).toBe(THREE.DoubleSide);
    expect(mat.transparent).toBe(true);
    expect(mat.opacity).toBeCloseTo(0.6, 4);
    expect(mat.map).not.toBeNull();

    // Active-material refresh must not crash on MeshBasicMaterial
    manager.setActiveGuide(null);
    manager.setActiveGuide(ref.id);

    expect(manager.setReferenceOpacity(ref.id, 0.01)).toBe(true);
    expect(mat.opacity).toBeCloseTo(0.05, 4);
    expect(manager.setReferenceOpacity(ref.id, 0.85)).toBe(true);
    expect(mat.opacity).toBeCloseTo(0.85, 4);
    expect(manager.setReferenceOpacity('missing', 0.5)).toBe(false);

    const camera = makeFrontCamera(6);
    const hit = manager.raycastSurface(
      new THREE.Ray(new THREE.Vector3(2, 0, 6), new THREE.Vector3(0, 0, -1)),
      camera,
      new THREE.Vector3(),
      false,
      null,
    );
    expect(hit?.guideId).toBe(ref.id);

    const texDisposeSpy = vi.spyOn(mat.map!, 'dispose');
    const matDisposeSpy = vi.spyOn(mat, 'dispose');
    expect(manager.deleteGuide(ref.id)).toBe(true);
    expect(texDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('creates imported mesh guides, raycasts via BVH, and hydrates cleanly', () => {
    const parsed = parseObjToReferenceMesh(
      'v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nf 1 2 3 4',
      'Quad Ref',
    );
    expect(manager.createImportedMeshGuide([], [])).toBeNull();

    const imported = manager.createImportedMeshGuide(
      parsed.positions,
      parsed.indices,
      [0, 0, 0],
      parsed.name,
    );
    expect(imported).not.toBeNull();
    if (!imported) return;
    expect(imported.type).toBe('imported-mesh');

    const camera = makeFrontCamera(6);
    const hit = manager.raycastSurface(
      new THREE.Ray(new THREE.Vector3(0, 0, 6), new THREE.Vector3(0, 0, -1)),
      camera,
      new THREE.Vector3(),
      false,
      null,
    );
    expect(hit?.guideId).toBe(imported.id);
    expect(hit!.position[2]).toBeCloseTo(0, 3);

    const restored = new GuideManager();
    restored.hydrate(manager.serialize());
    expect(restored.getGuideMesh(imported.id)?.geometry.boundsTree).toBeDefined();
    restored.dispose();
  });

  it('rejects corrupted indices even when vertexCount is divisible by 3', () => {
    const triPositions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const badCases: number[][] = [
      [],
      [0, 1],
      [0, 1, 99],
      [0, 1, -1],
      [0, 1, 1.5],
      [0, 1, 2, 0],
    ];
    for (const badIndices of badCases) {
      const geo = buildImportedMeshGeometry(triPositions, badIndices);
      expect(geo.getAttribute('position'), `expected empty geometry for ${JSON.stringify(badIndices)}`).toBeUndefined();
      geo.dispose();
    }

    // Valid unindexed triangle soup (indices omitted) still works
    const unindexed = buildImportedMeshGeometry(triPositions);
    expect(unindexed.getAttribute('position')?.count).toBe(3);
    unindexed.dispose();
  });

  it('rejects external URLs and SVG data URLs in deserializeGuratProject and refuses img.src in GuideManager', () => {
    const unsafeUrls = [
      'https://evil.example/track.png',
      'http://evil.example/track.jpg',
      'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
      '',
    ];

    for (const url of unsafeUrls) {
      const proj = createDefaultProject('sec-test', 'Security Test');
      proj.guides.push({
        id: 'guide-ref-bad',
        name: 'Bad Ref',
        type: 'reference-image',
        visible: true,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        referenceImageDataUrl: url,
        referenceAspect: 1,
        referenceOpacity: 0.75,
      });
      const res = deserializeGuratProject(JSON.stringify(proj));
      expect(res.ok, `expected rejection for ${url}`).toBe(false);
    }

    const assignedSrcs: string[] = [];
    const OriginalImage = globalThis.Image;
    class SpyImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      complete = false;
      naturalWidth = 0;
      naturalHeight = 0;
      set src(value: string) {
        assignedSrcs.push(value);
      }
    }
    vi.stubGlobal('Image', SpyImage);
    try {
      for (const url of unsafeUrls) {
        expect(() => manager.createReferenceImageGuide(url, 1, [0, 0, 0], 'Unsafe Ref')).toThrow();
      }
      expect(manager.getGuides()).toHaveLength(0);
      expect(assignedSrcs).toEqual([]);

      // Hydrating a crafted unsafe guide still refuses to assign img.src
      manager.hydrate({
        guides: [
          {
            id: 'guide-crafted',
            name: 'Crafted Unsafe',
            type: 'reference-image',
            visible: true,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            referenceImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            referenceAspect: 1,
            referenceOpacity: 0.75,
          },
        ],
        activeGuideId: null,
        defaultPlaneMode: 'ground',
        guideLock: false,
        isolate: false,
      });
      expect(assignedSrcs).toEqual([]);

      // Safe PNG data URL is still allowed through
      const safePng = 'data:image/png;base64,iVBORw0KGgo=';
      manager.createReferenceImageGuide(safePng, 1, [0, 0, 0], 'Safe Ref');
      expect(assignedSrcs).toEqual([safePng]);
    } finally {
      vi.stubGlobal('Image', OriginalImage);
    }
  });
});
