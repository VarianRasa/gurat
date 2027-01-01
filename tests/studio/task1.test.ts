import { expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../../src/engine/core/CameraRig';

it.each([0.5, 2])('frames tilted and horizontal planes at aspect %s', aspect => {
  const rig = new CameraRig(aspect);
  const before = rig.getState();
  const group = new THREE.Group();
  group.position.set(3, 2, -1);
  group.scale.set(2, 1, 1);
  for (const angle of [0.6, Math.PI / 2]) {
    group.rotation.set(angle, 0, 0.35);
    rig.focusPlane(group, 4, 3);
    rig.update(0.05);
    expect(rig.getProjection()).toBe('orthographic');
    for (const x of [-2, 2]) {
      for (const y of [-1.5, 1.5]) {
        const point = group.localToWorld(new THREE.Vector3(x, y, 0)).project(rig.camera);
        expect(Math.abs(point.x)).toBeLessThan(1);
        expect(Math.abs(point.y)).toBeLessThan(1);
        expect(Math.sign(point.x)).toBe(Math.sign(x));
      }
    }
    expect(rig.camera.quaternion.angleTo(group.quaternion)).toBeLessThan(1e-6);
  }
  rig.orbit(100, 30);
  rig.update(0.05);
  expect(rig.camera.quaternion.angleTo(group.quaternion)).toBeGreaterThan(0.01);
  rig.exitPlaneFocus();
  expect(rig.getState()).toEqual(before);
  expect(rig.getProjection()).toBe('perspective');
});
