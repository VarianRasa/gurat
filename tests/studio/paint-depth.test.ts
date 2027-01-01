import * as THREE from 'three';
import { expect, it } from 'vitest';
import { PixelBrush } from '../../src/engine/pixel/PixelBrush';

function scene() {
  const meshes = [0, -0.05, -0.1, -2].map((z) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1, 4, 4),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    mesh.position.z = z;
    mesh.updateMatrixWorld();
    return mesh;
  });
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(), camera);
  const hit = ray.intersectObjects(meshes)[0];
  const brush = new PixelBrush();
  brush.begin('eraser', '#ff0000');
  return { brush, camera, meshes, hit };
}
it('paints only the exposed face and respects locked occluders', () => {
  const { brush, camera, meshes, hit } = scene();
  brush.dabScene(hit, camera, meshes, meshes.slice(1), 0.4, 1, false, () => false);
  expect(brush.end()).toBeNull();
  brush.dabScene(hit, camera, meshes, meshes, 0.4, 1, false, () => false);
  expect(brush.end()?.meshes).toEqual([meshes[0]]);
});
it('edits selected meshes in a world sphere in a single undo step', () => {
  const { brush, camera, meshes, hit } = scene();
  brush.dabScene(hit, camera, meshes, meshes, 0.4, 1, true, (m) => m === meshes[1]);
  const cmd = brush.end()!;
  expect(cmd.meshes).toEqual([meshes[0], meshes[2]]);
  cmd.undo();
  expect(meshes.every((m) => !brush.record(m))).toBe(true);
  cmd.redo();
  expect(brush.record(meshes[2])?.samples.length).toBeGreaterThan(0);
});
