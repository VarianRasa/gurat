import { expect, it } from 'vitest';
import * as THREE from 'three';
import { applyTool, type PaintSample } from '../../src/engine/pixel/PixelTools';
import { PixelBrush, validatePaintRecord } from '../../src/engine/pixel/PixelBrush';
import { buildStrokeGeometry } from '../../src/engine/brushes/StrokeGeometryBuilder';
import { createDefaultMaterial } from '../../src/engine/core/types';

const original: PaintSample = { color: [1, 0, 0], alpha: 1 };
const source: PaintSample = { color: [0, 0, 1], alpha: 1 };
it('retains color beneath the eraser and samples explicit sources', () => {
  const erased = applyTool('eraser', original);
  expect(erased.color).toEqual(original.color);
  expect(erased.alpha).toBe(0);
  expect(applyTool('clone', original)).toEqual(original);
  for (const tool of ['smudge', 'clone', 'blur', 'mixer', 'healing'] as const) {
    expect(
      applyTool(tool, original, { source, average: source, sourceAverage: source }).color[2],
    ).toBeGreaterThan(0);
  }
});
it.each(['calligraphy-ribbon', '3d-tube', 'sponge-dabber', 'dry-bristle', 'plane'])(
  'restores %s corrections and reverses a whole gesture',
  (kind) => {
    const geo =
      kind === 'plane'
        ? new THREE.PlaneGeometry(2, 2, 4, 4)
        : buildStrokeGeometry({
            id: 'test',
            groupId: 'group',
            guideId: null,
            brushId: kind,
            size: 0.1,
            material: createDefaultMaterial(),
            points: [0, 0.5, 1].map((t) => ({
              position: [t, 0, 0],
              normal: [0, 0, 1],
              pressure: 1,
              tilt: [0, 0],
              t,
            })),
          });
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const pos = geo.getAttribute('position');
    const idx = geo.index!;
    const tri = new THREE.Triangle();
    for (let i = 0; i < idx.count; i += 3) {
      tri.setFromAttributeAndIndices(pos, idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
      if (tri.getArea() > 1e-9) break;
    }
    const dir = tri.getNormal(new THREE.Vector3());
    const hit = new THREE.Raycaster(
      tri.getMidpoint(new THREE.Vector3()).add(dir),
      dir.negate(),
    ).intersectObject(mesh)[0];
    const brush = new PixelBrush();
    brush.begin('eraser', '#ff0000');
    brush.dab(mesh, hit, 0.8, 0.5);
    brush.dab(mesh, hit, 0.8, 0.5);
    const change = brush.end()!;
    const data = brush.record(mesh);
    expect(data).toBeDefined();
    expect(validatePaintRecord(data)).toEqual(data);
    const vertex = data!.samples[0][0];
    const mask = geo.getAttribute('pixelMask');
    expect(mask.getX(vertex)).toBe(0);
    expect(mask.getY(vertex)).toBeGreaterThan(0);
    brush.intensity(mesh, 0);
    expect(mask.getY(vertex)).toBe(0);
    brush.intensity(mesh, 1);
    change.undo();
    expect(brush.record(mesh)).toBeUndefined();
    change.redo();
    expect(brush.record(mesh)).toEqual(data);
    brush.reset(mesh);
    expect(brush.record(mesh)).toBeUndefined();
    brush.restore(mesh, data);
    expect(brush.record(mesh)).toEqual(data);
  },
);

it('rejects duplicate indices, invalid bounds and non-finite channels', () => {
  expect(
    validatePaintRecord({
      count: 2,
      samples: [
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
      ],
    }),
  ).toBeUndefined();
  expect(validatePaintRecord({ count: 1, samples: [[1, 0, 0, 0, 1]] })).toBeUndefined();
  expect(validatePaintRecord({ count: 1, samples: [[0, 0, NaN, 0, 1]] })).toBeUndefined();
});

it('clones a sampled color across objects and honors masks and visibility', () => {
  const brush = new PixelBrush();
  const sourceMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({ color: 0xff0000 }),
  );
  const target = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 4, 4), new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1));
  const hit = ray.intersectObject(target)[0];
  brush.source(sourceMesh, ray.intersectObject(sourceMesh)[0]);
  brush.begin('clone', '#ff00ff');
  brush.dab(target, hit, 0.5, 1, { visible: () => false });
  brush.dab(target, hit, 0.5, 1, { mask: () => 0 });
  expect(brush.end()).toBeNull();
  brush.begin('clone', '#ff00ff');
  brush.dab(target, hit, 0.5, 1);
  expect(brush.record(target)?.samples).toContainEqual([12, 1, 0, 0, 1]);
});
