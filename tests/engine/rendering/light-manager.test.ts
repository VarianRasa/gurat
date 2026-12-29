import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { SceneLightData } from '../../../src/engine/core/types';
import { LightManager } from '../../../src/engine/rendering/LightManager';

function findPoolMesh(root: THREE.Group, lightId: string): THREE.Mesh | undefined {
  let found: THREE.Mesh | undefined;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData.isGroundPool && obj.userData.lightId === lightId) {
      found = obj;
    }
  });
  return found;
}

function findMarkerGroup(root: THREE.Group, lightId: string): THREE.Object3D | undefined {
  return root.children.find(
    (obj) => obj.userData.isLightOverlay === true && obj.userData.lightId === lightId,
  );
}

describe('LightManager', () => {
  it('creates a real THREE.PointLight in root and returns defensively cloned data', () => {
    const manager = new LightManager();
    const initialPos: [number, number, number] = [1, 3, -2];
    const data = manager.createLight('point', initialPos, {
      name: 'Street Lamp',
      color: '#ffaa44',
      intensity: 4,
      distance: 10,
      castGroundPool: true,
    });

    // Mutate inputs and returned snapshot to prove defensive cloning
    initialPos[0] = 999;
    data.position[1] = -500;
    data.name = 'Mutated';

    const stored = manager.getLight(data.id);
    expect(stored).toBeDefined();
    expect(stored?.name).toBe('Street Lamp');
    expect(stored?.position).toEqual([1, 3, -2]);
    expect(stored?.kind).toBe('point');
    expect(stored?.color).toBe('#ffaa44');
    expect(stored?.intensity).toBe(4);
    expect(stored?.distance).toBe(10);
    expect(stored?.visible).toBe(true);
    expect(stored?.castGroundPool).toBe(true);

    // Mutating getLight/getLights results must not leak back
    stored!.position[2] = 777;
    const all = manager.getLights();
    expect(all).toHaveLength(1);
    expect(all[0].position).toEqual([1, 3, -2]);

    const pointLights = manager.root.children.filter(
      (child): child is THREE.PointLight => child instanceof THREE.PointLight,
    );
    expect(pointLights).toHaveLength(1);
    expect(pointLights[0].position.toArray()).toEqual([1, 3, -2]);
    expect(pointLights[0].intensity).toBe(4);
    expect(pointLights[0].distance).toBe(10);
    expect(pointLights[0].color.getHexString()).toBe('ffaa44');

    manager.dispose();
  });

  it('creates a real THREE.SpotLight with target Object3D added to root', () => {
    const manager = new LightManager();
    const targetInput: [number, number, number] = [2, 0, -3];
    const data = manager.createLight('spot', [2, 5, -1], {
      target: targetInput,
      color: '#ffe0a0',
      intensity: 6,
      distance: 14,
    });

    targetInput[0] = 123;
    data.target![2] = 456;

    const stored = manager.getLight(data.id);
    expect(stored?.target).toEqual([2, 0, -3]);

    const spotLights = manager.root.children.filter(
      (child): child is THREE.SpotLight => child instanceof THREE.SpotLight,
    );
    expect(spotLights).toHaveLength(1);
    const spot = spotLights[0];
    expect(spot.position.toArray()).toEqual([2, 5, -1]);
    expect(spot.target.position.toArray()).toEqual([2, 0, -3]);
    expect(manager.root.children).toContain(spot.target);

    // Default target directly beneath light position when omitted
    const defaultSpot = manager.createLight('spot', [-4, 3, 2]);
    expect(defaultSpot.target).toEqual([-4, 0, 2]);

    manager.dispose();
  });

  it('renders an additive radial ground pool at Y = 0.002 only when visible and castGroundPool is true', () => {
    const manager = new LightManager();
    const light = manager.createLight('point', [3, 2.5, -1.5], {
      color: '#ffb347',
      intensity: 5,
      distance: 8,
      castGroundPool: true,
    });

    const pool = findPoolMesh(manager.root, light.id);
    expect(pool).toBeDefined();
    expect(pool!.visible).toBe(true);
    expect(pool!.position.x).toBeCloseTo(3, 5);
    expect(pool!.position.y).toBeCloseTo(0.002, 5);
    expect(pool!.position.z).toBeCloseTo(-1.5, 5);

    const mat = pool!.material as THREE.ShaderMaterial;
    expect(mat).toBeInstanceOf(THREE.ShaderMaterial);
    expect(mat.transparent).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(mat.blending).toBe(THREE.AdditiveBlending);
    expect(mat.toneMapped).toBe(false);
    expect(mat.fragmentShader).toContain('#include <colorspace_fragment>');
    expect((mat.uniforms.uColor.value as THREE.Color).getHexString()).toBe('ffb347');
    expect(mat.uniforms.uOpacity.value).toBeGreaterThan(0);

    const initialScale = pool!.scale.x;
    manager.updateLight(light.id, { distance: 16, intensity: 9 });
    expect(pool!.scale.x).toBeGreaterThan(initialScale);

    manager.updateLight(light.id, { castGroundPool: false });
    expect(pool!.visible).toBe(false);

    manager.updateLight(light.id, { castGroundPool: true, visible: false });
    expect(pool!.visible).toBe(false);

    manager.updateLight(light.id, { visible: true });
    expect(pool!.visible).toBe(true);

    // Zero intensity yields zero opacity
    manager.updateLight(light.id, { intensity: 0 });
    expect(mat.uniforms.uOpacity.value).toBe(0);

    manager.dispose();
  });

  it('projects spot ground pool to the ground-plane intersection', () => {
    const manager = new LightManager();
    const spot = manager.createLight('spot', [0, 4, 0], {
      target: [2, 2, 0],
      distance: 12,
      castGroundPool: true,
    });

    const pool = findPoolMesh(manager.root, spot.id)!;
    // Ray from (0,4,0) through (2,2,0) hits Y = 0.002 at x = 3.998, z = 0
    expect(pool.position.x).toBeCloseTo(3.998, 2);
    expect(pool.position.y).toBeCloseTo(0.002, 5);
    expect(pool.position.z).toBeCloseTo(0, 5);

    manager.dispose();
  });

  it('returns ONLY bulb gizmo markers from getOverlayObjects(), never lights or ground pools', () => {
    const manager = new LightManager();
    const p = manager.createLight('point', [0, 2, 0], { castGroundPool: true });
    const s = manager.createLight('spot', [3, 3, 0], { castGroundPool: true });

    const overlays = manager.getOverlayObjects();
    expect(overlays).toHaveLength(2);

    for (const overlay of overlays) {
      expect(overlay.userData.isLightOverlay).toBe(true);
      expect(overlay instanceof THREE.Light).toBe(false);
      expect(overlay.userData.isGroundPool).not.toBe(true);
      overlay.traverse((node) => {
        expect(node.userData.isLightOverlay).toBe(true);
        expect(node instanceof THREE.Light).toBe(false);
        expect(node.userData.isGroundPool).not.toBe(true);
      });
    }

    // Hiding overlays leaves real lights and ground pools visible
    for (const overlay of overlays) {
      overlay.visible = false;
    }

    const realLights = manager.root.children.filter((c) => c instanceof THREE.Light);
    expect(realLights).toHaveLength(2);
    expect(realLights.every((l) => l.visible)).toBe(true);
    expect(findPoolMesh(manager.root, p.id)?.visible).toBe(true);
    expect(findPoolMesh(manager.root, s.id)?.visible).toBe(true);

    manager.dispose();
  });

  it('picks visible light markers by ray and skips hidden lights', () => {
    const manager = new LightManager();
    const near = manager.createLight('point', [0, 2, 0]);
    const far = manager.createLight('spot', [0, 2, -5]);

    const hitRay = new THREE.Ray(new THREE.Vector3(0, 2, 6), new THREE.Vector3(0, 0, -1));
    expect(manager.pickLightAtRay(hitRay)).toBe(near.id);

    // Hide near light; ray should now pick far light
    manager.updateLight(near.id, { visible: false });
    expect(manager.pickLightAtRay(hitRay)).toBe(far.id);

    // Hide far light; ray returns null
    manager.updateLight(far.id, { visible: false });
    expect(manager.pickLightAtRay(hitRay)).toBeNull();

    // Miss ray and degenerate ray return null
    const missRay = new THREE.Ray(new THREE.Vector3(10, 2, 6), new THREE.Vector3(0, 0, -1));
    expect(manager.pickLightAtRay(missRay)).toBeNull();

    const zeroRay = new THREE.Ray(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, 0));
    expect(manager.pickLightAtRay(zeroRay)).toBeNull();

    manager.dispose();
  });

  it('updates lights including kind switching and transforms light + ground pool', () => {
    const manager = new LightManager();
    const point = manager.createLight('point', [1, 2, 3], {
      color: '#ffd27d',
      intensity: 3,
      distance: 8,
    });

    expect(manager.updateLight('missing', { intensity: 1 })).toBe(false);
    expect(manager.transformLight('missing', [0, 1, 0])).toBe(false);

    // Transform point light updates pool XZ and keeps Y = 0.002
    expect(manager.transformLight(point.id, [-2, 4, 5])).toBe(true);
    const pool = findPoolMesh(manager.root, point.id)!;
    expect(pool.position.x).toBeCloseTo(-2, 5);
    expect(pool.position.y).toBeCloseTo(0.002, 5);
    expect(pool.position.z).toBeCloseTo(5, 5);
    expect(findMarkerGroup(manager.root, point.id)?.position.toArray()).toEqual([-2, 4, 5]);

    // Switch point -> spot
    const oldPointLight = manager.root.children.find(
      (c): c is THREE.PointLight => c instanceof THREE.PointLight,
    )!;
    const disposeSpy = vi.spyOn(oldPointLight, 'dispose');

    expect(manager.updateLight(point.id, { kind: 'spot', color: '#88ccff' })).toBe(true);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(manager.root.children.some((c) => c instanceof THREE.PointLight)).toBe(false);
    const spot = manager.root.children.find((c): c is THREE.SpotLight => c instanceof THREE.SpotLight)!;
    expect(spot).toBeDefined();
    expect(manager.root.children).toContain(spot.target);
    expect(spot.color.getHexString()).toBe('88ccff');
    expect(spot.target.position.toArray()).toEqual([-2, 0, 5]);

    // Moving spot without explicit target shifts target by delta so ground pool follows XZ
    expect(manager.transformLight(point.id, [4, 4, -1])).toBe(true);
    expect(spot.target.position.toArray()).toEqual([4, 0, -1]);
    expect(pool.position.x).toBeCloseTo(4, 5);
    expect(pool.position.z).toBeCloseTo(-1, 5);

    // Moving spot with explicit target sets that target directly
    expect(manager.transformLight(point.id, [4, 4, -1], [4, 0, -3])).toBe(true);
    expect(spot.target.position.toArray()).toEqual([4, 0, -3]);
    expect(pool.position.z).toBeCloseTo(-3, 2);

    // Switch spot -> point removes target Object3D
    const oldTarget = spot.target;
    expect(manager.updateLight(point.id, { kind: 'point' })).toBe(true);
    expect(manager.root.children).not.toContain(oldTarget);
    expect(manager.getLight(point.id)?.target).toBeUndefined();

    manager.dispose();
  });

  it('highlights the selected light marker and clears selection on delete', () => {
    const manager = new LightManager();
    const a = manager.createLight('point', [0, 2, 0]);
    const b = manager.createLight('point', [2, 2, 0]);

    const markerA = findMarkerGroup(manager.root, a.id)!;
    const markerB = findMarkerGroup(manager.root, b.id)!;

    manager.setSelectedLightId(a.id);
    expect(markerA.scale.x).toBeGreaterThan(markerB.scale.x);

    manager.setSelectedLightId(b.id);
    expect(markerB.scale.x).toBeGreaterThan(markerA.scale.x);

    expect(manager.deleteLight(b.id)).toBe(true);
    expect(manager.deleteLight(b.id)).toBe(false);
    expect(manager.getLights()).toHaveLength(1);
    expect(markerA.scale.x).toBeCloseTo(1, 5);

    manager.dispose();
  });

  it('disposes GPU resources on deleteLight and round-trips serialize/hydrate with collision-free IDs', () => {
    const manager = new LightManager();
    const l1 = manager.createLight('spot', [1, 3, 2], { target: [1, 0, 2], name: 'Lamp A' });

    const pool = findPoolMesh(manager.root, l1.id)!;
    const poolGeoDispose = vi.spyOn(pool.geometry, 'dispose');
    const poolMatDispose = vi.spyOn(pool.material as THREE.Material, 'dispose');
    const spot = manager.root.children.find((c): c is THREE.SpotLight => c instanceof THREE.SpotLight)!;
    const spotDispose = vi.spyOn(spot, 'dispose');

    expect(manager.deleteLight(l1.id)).toBe(true);
    expect(poolGeoDispose).toHaveBeenCalledTimes(1);
    expect(poolMatDispose).toHaveBeenCalledTimes(1);
    expect(spotDispose).toHaveBeenCalledTimes(1);
    expect(manager.root.children).toHaveLength(0);

    // Hydrate with out-of-order and duplicate IDs
    const hydrated: SceneLightData[] = [
      {
        id: 'light-5',
        name: 'Warm Post',
        kind: 'point',
        visible: true,
        position: [2, 2.5, 1],
        color: '#ffbe6b',
        intensity: 4,
        distance: 9,
        castGroundPool: true,
      },
      {
        id: 'light-5',
        name: 'Duplicate Safe',
        kind: 'spot',
        visible: false,
        position: [-2, 4, -1],
        target: [-2, 0, -1],
        color: '#93c5fd',
        intensity: 5,
        distance: 11,
        castGroundPool: false,
      },
      {
        id: 'custom-lamp',
        name: 'Custom',
        kind: 'point',
        visible: true,
        position: [0, 1.5, 0],
        color: '#ffffff',
        intensity: 2,
        distance: 5,
        castGroundPool: true,
      },
    ];

    manager.hydrate(hydrated);
    // Mutating input array after hydrate must not affect manager state
    hydrated[0].position[0] = 999;

    const roundTrip = manager.serialize();
    expect(roundTrip).toHaveLength(3);
    const ids = new Set(roundTrip.map((l) => l.id));
    expect(ids.size).toBe(3);
    expect(roundTrip[0].position).toEqual([2, 2.5, 1]);
    expect(roundTrip[0].id).toBe('light-5');
    expect(roundTrip[1].id).toBe('light-6');
    expect(roundTrip[2].id).toBe('custom-lamp');

    // Next created light must not collide with any hydrated ID
    const created = manager.createLight('point', [0, 3, 0]);
    expect(ids.has(created.id)).toBe(false);
    expect(created.id).toBe('light-7');

    // dispose() must be idempotent and remove all scene objects
    const createdPool = findPoolMesh(manager.root, created.id)!;
    const disposeOnceSpy = vi.spyOn(createdPool.geometry, 'dispose');
    manager.dispose();
    manager.dispose();
    expect(disposeOnceSpy).toHaveBeenCalledTimes(1);
    expect(manager.root.children).toHaveLength(0);
    expect(manager.getLights()).toHaveLength(0);
  });
});
