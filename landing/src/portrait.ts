import * as THREE from 'three';
import portrait from './portrait.json';

// Batch the original Gurat planes into one draw call, preserving their depths.
export function makePortrait() {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const [order, { points, color, z }] of portrait.fills.entries()) {
    const contour = points.map(([x, y]) => new THREE.Vector2(x, y));
    const tint = new THREE.Color(color);
    for (const face of THREE.ShapeUtils.triangulateShape(contour, [])) {
      for (const index of face) {
        positions.push(contour[index].x, contour[index].y, z + order * 0.000001);
        colors.push(tint.r, tint.g, tint.b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const model = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  for (const { points, color } of portrait.lines) {
    const path = new THREE.BufferGeometry().setFromPoints(points.map(([x,y,z]) => new THREE.Vector3(x,y,z)));
    model.add(new THREE.Line(path, new THREE.LineBasicMaterial({ color })));
  }
  model.scale.setScalar(1.56);
  model.position.set(-0.41, -2.43, 0);
  return model;
}
