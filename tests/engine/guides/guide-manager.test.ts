import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  buildExtrudedGuideGeometry,
  buildPrimitiveGuideGeometry,
  createGuideOverlayMaterial,
} from '../../../src/engine/guides/GuideGeometry';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import {
  createDefaultMaterial,
  type PrimitiveKind,
  type StrokeData,
  type Vec3,
} from '../../../src/engine/core/types';

function makeStroke(
  id: string,
  guideId: string | null,
  positions: Vec3[],
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId,
    brushId: 'technical-pen',
    size: 0.05,
    material: createDefaultMaterial(),
    points: positions.map((position, i) => ({
      position,
      normal: [0, 1, 0],
      pressure: 1,
      tilt: [0, 0],
      t: positions.length > 1 ? i / (positions.length - 1) : 0,
    })),
  };
}

function makeFrontCamera(distance = 6): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

function assertAllNormalsFiniteAndUnit(geometry: THREE.BufferGeometry): void {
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
    const len = Math.hypot(nx, ny, nz);
    expect(len).toBeCloseTo(1, 3);
  }
}

describe('GuideGeometry', () => {
  it('builds extruded guide geometry with finite unit normals even on degenerate curves', () => {
    const degenerateInputs: Array<[Vec3[], Vec3]> = [
      [[], [0, 0, 1]],
      [[[1, 2, 3]], [0, 0, 1]],
      [
        [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
        [0, 0, 1],
      ],
      [
        [
          [0, 0, -2],
          [0, 0, 0],
          [0, 0, 2],
        ],
        [0, 0, 1],
      ],
      [
        [
          [-1, 0, 0],
          [1, 0, 0],
        ],
        [0, 0, 0],
      ],
    ];

    for (const [curve, viewDir] of degenerateInputs) {
      const geo = buildExtrudedGuideGeometry(curve, viewDir);
      const pos = geo.getAttribute('position');
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
      assertAllNormalsFiniteAndUnit(geo);
      geo.dispose();
    }
  });

  it('builds all 6 primitive guide geometries with valid normals and bounds', () => {
    const kinds: PrimitiveKind[] = ['plane', 'sphere', 'cylinder', 'cube', 'cone', 'torus'];
    for (const kind of kinds) {
      const geo = buildPrimitiveGuideGeometry(kind);
      expect(geo.getAttribute('position').count).toBeGreaterThan(0);
      expect(geo.boundingBox).not.toBeNull();
      expect(geo.boundingSphere).not.toBeNull();
      assertAllNormalsFiniteAndUnit(geo);
      geo.dispose();
    }
  });

  it('creates translucent DoubleSide overlay shader material with expected uniforms', () => {
    const activeMat = createGuideOverlayMaterial(true);
    expect(activeMat.side).toBe(THREE.DoubleSide);
    expect(activeMat.transparent).toBe(true);
    expect(activeMat.depthWrite).toBe(false);
    expect(activeMat.uniforms.uActive.value).toBe(1);
    expect(activeMat.uniforms.uColor.value).toBeInstanceOf(THREE.Color);
    expect(activeMat.uniforms.uOpacity.value).toBeGreaterThan(0);

    const inactiveMat = createGuideOverlayMaterial(false);
    expect(inactiveMat.uniforms.uActive.value).toBe(0);
    expect(inactiveMat.uniforms.uOpacity.value).toBeLessThan(activeMat.uniforms.uOpacity.value);

    activeMat.dispose();
    inactiveMat.dispose();
  });
});

describe('GuideManager', () => {
  let manager: GuideManager;

  beforeEach(() => {
    manager = new GuideManager();
  });

  afterEach(() => {
    manager.dispose();
  });

  it('extrudes a drawn curve perpendicular to camera view and raycasts onto it via BVH', () => {
    const camera = makeFrontCamera(6);
    const curve: Vec3[] = [
      [-2, 0, 0],
      [0, 1, 0],
      [2, 0, 0],
    ];
    const guide = manager.createExtrudedGuide(curve, [0, 0, -1], 'Arch Sheet', 6);
    expect(guide.type).toBe('extruded');
    expect(manager.getActiveGuideId()).toBe(guide.id);

    const mesh = manager.getGuideMesh(guide.id);
    expect(mesh).toBeDefined();
    expect(mesh?.geometry.boundsTree).toBeDefined();

    // Hit center of extruded arch sheet from above (+Y looking down)
    const downRay = new THREE.Ray(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0));
    const hit = manager.raycastSurface(downRay, camera, new THREE.Vector3(0, 0, 0), false, null);
    expect(hit).not.toBeNull();
    expect(hit?.guideId).toBe(guide.id);
    expect(hit?.clamped).toBe(false);
    expect(hit?.position[1]).toBeCloseTo(1, 1);
    expect(hit?.normal[1]).toBeGreaterThan(0.9);

    // Back-face hit from below (-Y looking up) flips normal toward the ray
    const upRay = new THREE.Ray(new THREE.Vector3(0, -5, 0), new THREE.Vector3(0, 1, 0));
    const backHit = manager.raycastSurface(upRay, camera, new THREE.Vector3(0, 0, 0), false, null);
    expect(backHit).not.toBeNull();
    expect(backHit?.guideId).toBe(guide.id);
    expect(backHit?.clamped).toBe(false);
    expect(backHit?.normal[1]).toBeLessThan(-0.9);
  });

  it('clamps mid-stroke rays smoothly to nearest Sphere boundary without jumping (Review Focus #2)', () => {
    const camera = makeFrontCamera(6);
    const sphere = manager.createPrimitiveGuide('sphere', [0, 0, 0], 'Head Sphere');

    // On-surface mid-stroke ray hits sphere directly
    const onRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    const onHit = manager.raycastSurface(
      onRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      true,
      sphere.id,
    );
    expect(onHit).not.toBeNull();
    expect(onHit?.guideId).toBe(sphere.id);
    expect(onHit?.clamped).toBe(false);
    expect(onHit?.position[2]).toBeCloseTo(1, 2);

    // Off-edge mid-stroke ray at x = 2.5 clamps smoothly to nearest boundary point
    const offRay = new THREE.Ray(new THREE.Vector3(2.5, 0, 5), new THREE.Vector3(0, 0, -1));
    const clampedHit = manager.raycastSurface(
      offRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      true,
      sphere.id,
    );
    expect(clampedHit).not.toBeNull();
    expect(clampedHit?.guideId).toBe(sphere.id);
    expect(clampedHit?.clamped).toBe(true);
    const distFromCenter = Math.hypot(
      clampedHit!.position[0],
      clampedHit!.position[1],
      clampedHit!.position[2],
    );
    expect(distFromCenter).toBeCloseTo(1, 2);
    expect(clampedHit!.position[0]).toBeCloseTo(1, 2);
    expect(Math.abs(clampedHit!.position[1])).toBeLessThan(0.05);
    expect(Math.abs(clampedHit!.position[2])).toBeLessThan(0.05);
  });

  it('falls back to view-aligned focal plane when starting outside unless Guide Lock is enabled', () => {
    const camera = makeFrontCamera(6);
    const sphere = manager.createPrimitiveGuide('sphere', [0, 2, -1], 'Offset Sphere');
    const outsideRay = new THREE.Ray(new THREE.Vector3(3, 2, 5), new THREE.Vector3(0, 0, -1));

    // Unlocked start outside projects onto view-aligned plane passing through guide center (z = -1)
    manager.setGuideLock(false);
    expect(manager.isGuideLockEnabled()).toBe(false);
    const startHit = manager.raycastSurface(
      outsideRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      false,
      null,
    );
    expect(startHit).not.toBeNull();
    expect(startHit?.guideId).toBeNull();
    expect(startHit?.clamped).toBe(false);
    expect(startHit?.position[0]).toBeCloseTo(3, 3);
    expect(startHit?.position[1]).toBeCloseTo(2, 3);
    expect(startHit?.position[2]).toBeCloseTo(-1, 3);

    // Mid-stroke when startedOutside (startedOnGuideId === null) also does not clamp to guide
    const continuedOutside = manager.raycastSurface(
      outsideRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      true,
      null,
    );
    expect(continuedOutside?.guideId).toBeNull();
    expect(continuedOutside?.clamped).toBe(false);

    // Reverse-direction regression: starting outside and dragging across the Sphere center
    // must stay on the focal plane (z = -1) instead of jumping onto the Sphere front (z = 0)
    const acrossCenterRay = new THREE.Ray(new THREE.Vector3(0, 2, 5), new THREE.Vector3(0, 0, -1));
    const acrossCenterHit = manager.raycastSurface(
      acrossCenterRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      true,
      null,
    );
    expect(acrossCenterHit).not.toBeNull();
    expect(acrossCenterHit?.guideId).toBeNull();
    expect(acrossCenterHit?.clamped).toBe(false);
    expect(acrossCenterHit?.position[0]).toBeCloseTo(0, 3);
    expect(acrossCenterHit?.position[1]).toBeCloseTo(2, 3);
    expect(acrossCenterHit?.position[2]).toBeCloseTo(-1, 3);

    // Guide Lock enabled restricts drawing strictly to the guide surface
    manager.setGuideLock(true);
    expect(manager.isGuideLockEnabled()).toBe(true);
    const lockedHit = manager.raycastSurface(
      outsideRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      false,
      null,
    );
    expect(lockedHit).toBeNull();

    // Still hits when ray intersects the locked guide
    const onSphereRay = new THREE.Ray(new THREE.Vector3(0, 2, 5), new THREE.Vector3(0, 0, -1));
    const onSphereHit = manager.raycastSurface(
      onSphereRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      false,
      null,
    );
    expect(onSphereHit?.guideId).toBe(sphere.id);
    expect(onSphereHit?.clamped).toBe(false);
  });

  it('defaults to view-aligned 3D focal plane and supports switching to ground plane (Y = 0)', () => {
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    camera.position.set(0, 4, 6);
    camera.lookAt(0, 1, -2);
    camera.updateMatrixWorld(true);
    const orbitTarget = new THREE.Vector3(0, 1, -2);

    // Default mode is 'view': draws directly in 3D facing the camera (supports Y-axis & orbiting depth)
    expect(manager.getDefaultPlaneMode()).toBe('view');
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir);
    const centerRay = new THREE.Ray(camera.position.clone(), viewDir.clone());
    const viewHit = manager.raycastSurface(centerRay, camera, orbitTarget, false, null);
    expect(viewHit).not.toBeNull();
    expect(viewHit?.guideId).toBeNull();
    expect(viewHit?.clamped).toBe(false);
    expect(viewHit?.position[0]).toBeCloseTo(orbitTarget.x, 3);
    expect(viewHit?.position[1]).toBeCloseTo(orbitTarget.y, 3);
    expect(viewHit?.position[2]).toBeCloseTo(orbitTarget.z, 3);
    const hitNormal = new THREE.Vector3(...viewHit!.normal);
    expect(hitNormal.dot(viewDir)).toBeCloseTo(-1, 3);

    // Drawing from Front view (+Z) produces vertical Y-axis movement without needing a 3D Guide
    const frontCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    frontCam.position.set(0, 0, 10);
    frontCam.lookAt(0, 0, 0);
    frontCam.updateMatrixWorld(true);
    const upRay = new THREE.Ray(
      frontCam.position.clone(),
      new THREE.Vector3(0, 2, -10).normalize(),
    );
    const frontHit = manager.raycastSurface(upRay, frontCam, new THREE.Vector3(0, 0, 0), false, null);
    expect(frontHit).not.toBeNull();
    expect(frontHit!.position[1]).toBeCloseTo(2, 3);
    expect(frontHit!.position[2]).toBeCloseTo(0, 3);

    // Orbit 90 deg to Right view (+X): drawing produces depth along Z and height along Y
    const rightCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    rightCam.position.set(10, 0, 0);
    rightCam.lookAt(0, 0, 0);
    rightCam.updateMatrixWorld(true);
    const sideRay = new THREE.Ray(
      rightCam.position.clone(),
      new THREE.Vector3(-10, 1.5, -2.5).normalize(),
    );
    const sideHit = manager.raycastSurface(sideRay, rightCam, new THREE.Vector3(0, 0, 0), false, null);
    expect(sideHit).not.toBeNull();
    expect(sideHit!.position[0]).toBeCloseTo(0, 3);
    expect(sideHit!.position[1]).toBeCloseTo(1.5, 3);
    expect(sideHit!.position[2]).toBeCloseTo(-2.5, 3);

    // Switch explicitly to horizontal ground plane (Y = 0)
    manager.setDefaultPlaneMode('ground');
    expect(manager.getDefaultPlaneMode()).toBe('ground');
    const angledDownRay = new THREE.Ray(
      new THREE.Vector3(1, 5, 0),
      new THREE.Vector3(0, -1, 0),
    );
    const groundHit = manager.raycastSurface(angledDownRay, camera, orbitTarget, false, null);
    expect(groundHit).not.toBeNull();
    expect(groundHit?.guideId).toBeNull();
    expect(groundHit?.clamped).toBe(false);
    expect(groundHit?.position[1]).toBeCloseTo(0, 4);
    expect(groundHit?.normal[1]).toBeCloseTo(1, 4);

    // Parallel ray to ground plane returns null
    const parallelRay = new THREE.Ray(new THREE.Vector3(0, 2, 0), new THREE.Vector3(1, 0, 0));
    expect(manager.raycastSurface(parallelRay, camera, orbitTarget, false, null)).toBeNull();

    // Vertical XY wall plane (X and Y axes through orbitTarget.z = -2)
    manager.setDefaultPlaneMode('xy');
    expect(manager.getDefaultPlaneMode()).toBe('xy');
    const xyRay = new THREE.Ray(
      new THREE.Vector3(0, 3, 6),
      new THREE.Vector3(2, -1, -8).normalize(),
    );
    const xyHit = manager.raycastSurface(xyRay, camera, orbitTarget, false, null);
    expect(xyHit).not.toBeNull();
    expect(xyHit!.position[0]).toBeCloseTo(2, 3);
    expect(xyHit!.position[1]).toBeCloseTo(2, 3);
    expect(xyHit!.position[2]).toBeCloseTo(orbitTarget.z, 3);
    expect(xyHit!.normal).toEqual([0, 0, 1]);

    // Vertical YZ side wall plane (Y and Z axes through orbitTarget.x = 0)
    manager.setDefaultPlaneMode('yz');
    expect(manager.getDefaultPlaneMode()).toBe('yz');
    const yzRay = new THREE.Ray(
      new THREE.Vector3(6, 0, 0),
      new THREE.Vector3(-6, 2.5, -3).normalize(),
    );
    const yzHit = manager.raycastSurface(yzRay, camera, orbitTarget, false, null);
    expect(yzHit).not.toBeNull();
    expect(yzHit!.position[0]).toBeCloseTo(orbitTarget.x, 3);
    expect(yzHit!.position[1]).toBeCloseTo(2.5, 3);
    expect(yzHit!.position[2]).toBeCloseTo(-3, 3);
    expect(yzHit!.normal).toEqual([1, 0, 0]);
  });

  it('enforces Guide Isolation by guideId and surface proximity epsilon', () => {
    const sphere = manager.createPrimitiveGuide('sphere', [0, 0, 0], 'Main Sphere');

    const ownedStroke = makeStroke('s-owned', sphere.id, [[10, 10, 10]]);
    const nearStroke = makeStroke('s-near', null, [
      [5, 0, 0],
      [1.04, 0, 0],
    ]);
    const farStroke = makeStroke('s-far', 'other-guide', [
      [3, 0, 0],
      [0, 3, 0],
    ]);

    // When isolate is OFF, all strokes are accessible
    expect(manager.isIsolateEnabled()).toBe(false);
    expect(manager.isStrokeAccessibleUnderIsolation(farStroke, 0.1)).toBe(true);

    // When isolate is ON
    manager.setIsolate(true);
    expect(manager.isIsolateEnabled()).toBe(true);
    expect(manager.isStrokeAccessibleUnderIsolation(ownedStroke, 0.1)).toBe(true);
    expect(manager.isStrokeAccessibleUnderIsolation(nearStroke, 0.1)).toBe(true);
    expect(manager.isStrokeAccessibleUnderIsolation(nearStroke, 0.01)).toBe(false);
    expect(manager.isStrokeAccessibleUnderIsolation(farStroke, 0.1)).toBe(false);

    // Non-uniformly scaled guide keeps accurate proximity check (including flank case
    // where naive local-space closest point overestimates world distance)
    manager.transformGuide(sphere.id, [0, 0, 0], [0, 0, 0], [4, 1, 1]);
    const nearEllipsoid = makeStroke('s-ellipsoid', null, [[4.05, 0, 0]]);
    const flankEllipsoid = makeStroke('s-ellipsoid-flank', null, [[2.0, 0.92, 0]]);
    const farEllipsoid = makeStroke('s-ellipsoid-far', null, [[4.5, 0, 0]]);
    expect(manager.isStrokeAccessibleUnderIsolation(nearEllipsoid, 0.1)).toBe(true);
    expect(manager.isStrokeAccessibleUnderIsolation(flankEllipsoid, 0.08)).toBe(true);
    expect(manager.isStrokeAccessibleUnderIsolation(farEllipsoid, 0.1)).toBe(false);

    // No active guide allows everything even with isolate ON
    manager.setActiveGuide(null);
    expect(manager.isStrokeAccessibleUnderIsolation(farStroke, 0.1)).toBe(true);
  });

  it('supports all 6 primitives with BVH, transforms normals with inverse transpose, and handles CRUD', () => {
    const camera = makeFrontCamera(8);
    const kinds: PrimitiveKind[] = ['plane', 'sphere', 'cylinder', 'cube', 'cone', 'torus'];
    const createdIds: string[] = [];

    for (let i = 0; i < kinds.length; i++) {
      const g = manager.createPrimitiveGuide(kinds[i], [i * 5, 0, 0]);
      createdIds.push(g.id);
      const mesh = manager.getGuideMesh(g.id);
      expect(mesh?.geometry.boundsTree).toBeDefined();
    }
    expect(manager.getGuides()).toHaveLength(6);

    // Non-uniform scale on sphere verifies inverse-transpose normal transform
    // Ellipsoid (x/3)^2 + y^2 + z^2 = 1 at x=1.5, y=0 -> z=sqrt(0.75), normal=(1, 0, 3*sqrt(3))/sqrt(28)
    const sphereId = createdIds[1];
    manager.transformGuide(sphereId, [5, 0, 0], [0, 0, 0], [3, 1, 1]);
    manager.setActiveGuide(sphereId);
    const ellipsoidRay = new THREE.Ray(new THREE.Vector3(6.5, 0, 5), new THREE.Vector3(0, 0, -1));
    const ellipsoidHit = manager.raycastSurface(
      ellipsoidRay,
      camera,
      new THREE.Vector3(0, 0, 0),
      false,
      null,
    );
    expect(ellipsoidHit).not.toBeNull();
    expect(ellipsoidHit?.guideId).toBe(sphereId);
    expect(ellipsoidHit!.normal[0]).toBeCloseTo(1 / Math.sqrt(28), 2);
    expect(ellipsoidHit!.normal[1]).toBeCloseTo(0, 2);
    expect(ellipsoidHit!.normal[2]).toBeCloseTo((3 * Math.sqrt(3)) / Math.sqrt(28), 2);
    manager.transformGuide(sphereId, [5, 0, 0], [0, 0, 0], [1, 1, 1]);

    // Degenerate zero scale does not throw or return NaNs
    const planeId = createdIds[0];
    manager.transformGuide(planeId, [0, 0, 0], [0, 0, 0], [1, 0, 1]);
    manager.setActiveGuide(planeId);
    const zeroScaleRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(manager.raycastSurface(zeroScaleRay, camera, new THREE.Vector3(0, 0, 0), true, planeId)).toBeNull();

    // Non-uniform scale + rotation on plane produces proper inverse-transpose normal
    manager.transformGuide(
      planeId,
      [0, 0, 0],
      [0, Math.PI / 4, 0],
      [3, 1, 1],
    );
    manager.setActiveGuide(planeId);
    const ray = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    const hit = manager.raycastSurface(ray, camera, new THREE.Vector3(0, 0, 0), false, null);
    expect(hit).not.toBeNull();
    expect(hit?.guideId).toBe(planeId);
    // Plane rotated +45deg around Y has world normal (sin(45), 0, cos(45)) independent of X scale
    expect(hit!.normal[0]).toBeCloseTo(Math.SQRT1_2, 2);
    expect(hit!.normal[1]).toBeCloseTo(0, 2);
    expect(hit!.normal[2]).toBeCloseTo(Math.SQRT1_2, 2);

    // pickGuideAtRay finds closest visible guide and skips hidden ones
    const picked = manager.pickGuideAtRay(
      new THREE.Ray(new THREE.Vector3(5, 0, 5), new THREE.Vector3(0, 0, -1)),
    );
    expect(picked).toBe(createdIds[1]);
    manager.setGuideVisible(createdIds[1], false);
    expect(
      manager.pickGuideAtRay(
        new THREE.Ray(new THREE.Vector3(5, 0, 5), new THREE.Vector3(0, 0, -1)),
      ),
    ).toBeNull();

    // rename, duplicate, delete
    manager.renameGuide(planeId, '  Hero Plane  ');
    expect(manager.getGuide(planeId)?.name).toBe('Hero Plane');

    const copy = manager.duplicateGuide(planeId);
    expect(copy).not.toBeNull();
    expect(copy?.id).not.toBe(planeId);
    expect(copy?.name).toBe('Hero Plane Copy');
    expect(copy?.scale).toEqual([3, 1, 1]);
    expect(manager.getActiveGuideId()).toBe(copy!.id);
    expect(manager.duplicateGuide('missing')).toBeNull();

    // Mutating returned GuideData does not mutate manager internals
    copy!.name = 'Mutated';
    expect(manager.getGuide(copy!.id)?.name).toBe('Hero Plane Copy');

    expect(manager.deleteGuide(copy!.id)).toBe(true);
    expect(manager.getActiveGuideId()).toBeNull();
    expect(manager.deleteGuide('missing')).toBe(false);
  });

  it('round-trips serialize/hydrate including reserved Phase 2 guide types and avoids ID collisions', () => {
    const ext = manager.createExtrudedGuide(
      [
        [-1, 0, 0],
        [0, 1, 0],
        [1, 0, 0],
      ],
      [0, 0, -1],
      'Curve A',
      4,
    );
    const prim = manager.createPrimitiveGuide('torus', [2, 1, 0], 'Wheel');
    manager.setDefaultPlaneMode('view');
    manager.setGuideLock(true);
    manager.setIsolate(true);
    manager.setActiveGuide(ext.id);

    const serialized = manager.serialize();
    // Add a reserved Phase 2 guide entry to verify graceful handling
    serialized.guides.push({
      id: 'guide-99',
      name: 'Future Loft',
      type: 'loft',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });

    const restored = new GuideManager();
    restored.hydrate(serialized);

    expect(restored.getGuides()).toHaveLength(3);
    expect(restored.getActiveGuideId()).toBe(ext.id);
    expect(restored.getDefaultPlaneMode()).toBe('view');
    expect(restored.isGuideLockEnabled()).toBe(true);
    expect(restored.isIsolateEnabled()).toBe(true);
    expect(restored.getGuideMesh(prim.id)?.geometry.boundsTree).toBeDefined();
    expect(restored.getGuideMesh('guide-99')).toBeUndefined();

    // New guide ID after hydrate must not collide with guide-99
    const after = restored.createPrimitiveGuide('cube');
    expect(after.id).not.toBe('guide-99');
    expect(after.id).not.toBe(ext.id);
    expect(after.id).not.toBe(prim.id);

    // Dispose frees GPU resources and removes meshes from root
    const mesh = restored.getGuideMesh(prim.id)!;
    const geoDisposeSpy = vi.spyOn(mesh.geometry, 'dispose');
    const matDisposeSpy = vi.spyOn(mesh.material as THREE.Material, 'dispose');
    restored.dispose();
    expect(geoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
    expect(mesh.geometry.boundsTree).toBeUndefined();
    expect(restored.root.children).toHaveLength(0);
    expect(restored.getGuides()).toHaveLength(0);
  });
});
