import { expect, it } from 'vitest';
import * as THREE from 'three';
import { buildStrokeGeometry } from '../../src/engine/brushes/StrokeGeometryBuilder';
import { PixelBrush, validatePaintRecord, splitPaint } from '../../src/engine/pixel/PixelBrush';
import { samplePath, type VectorPath } from '../../src/engine/vector/VectorPath';
import { createDefaultMaterial } from '../../src/engine/core/types';
import { transferRows, validLayout } from '../../src/engine/pixel/PaintLayout';
import { splitCoordinates } from '../../src/engine/vector/PathOperations';

function make(brushId: string, x: number) {
  const path: VectorPath = {
    closed: false,
    nodes: [x, 0, 3].map((v, i) => ({
      id: 'p' + i,
      position: [v, 0, 0],
      pressure: 1,
      normal: [0, 0, 1],
      tilt: [0, 0],
      incoming: [0, 0, 0],
      outgoing: [0, 0, 0],
    })),
  };
  const geometry = buildStrokeGeometry({
    id: 'test',
    groupId: 'a',
    guideId: null,
    brushId,
    material: createDefaultMaterial(),
    size: 0.06,
    points: samplePath(path),
  });
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}
it.each(['3d-tube', 'calligraphy-ribbon', 'dry-bristle', 'sponge-dabber'])(
  'keeps paint on the second %s segment when the first length changes',
  (brushId) => {
    const mesh = make(brushId, -0.5);
    const brush = new PixelBrush();
    const ray = new THREE.Raycaster(new THREE.Vector3(1.5, 0, 1), new THREE.Vector3(0, 0, -1));
    const hit = ray.intersectObject(mesh)[0];
    expect(hit).toBeDefined();
    brush.begin('eraser', '#123456');
    brush.dab(mesh, hit, 0.32, 1, { volume: true });
    brush.end();
    const record = JSON.parse(JSON.stringify(brush.record(mesh)));
    expect(validatePaintRecord(record)).toBeDefined();
    const copy = make(brushId, -0.5);
    brush.restore(copy, record);
    expect(brush.record(copy)).toEqual(record);
    const edited = make(brushId, -8);
    brush.restore(edited, record);
    const xs = brush
      .record(edited)!
      .samples.map(([i]) => edited.geometry.attributes.position.getX(i));
    expect(Math.min(...xs)).toBeGreaterThan(1);
    expect(Math.max(...xs)).toBeLessThan(2);
    expect(xs.length).toBeGreaterThan(3);
  },
);

it('preserves paint at both ends of a cut and discards samples outside the piece', () => {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  geometry.userData.paintLayout = {
    anchors: ['cut', 'b'],
    rows: [
      [0, 0],
      [2, 1],
    ],
  };
  const record = {
    count: 6,
    layout: {
      anchors: ['a', 'b'],
      rows: [
        [0, 0],
        [2, 0.5],
        [4, 1],
      ] as [number, number][],
    },
    samples: [0, 2, 5].map((i) => [i, 1, 0, 0, 0.5] as [number, number, number, number, number]),
  };
  const part = splitPaint(record, geometry, splitCoordinates(1, 0, 0.5, 'right'));
  expect(part?.samples).toEqual([
    [0, 1, 0, 0, 0.5],
    [3, 1, 0, 0, 0.5],
  ]);
  expect(record.samples).toHaveLength(3);
});

it('matches cap rows and ring sides without smearing the first sample over the stroke', () => {
  const source = {
    anchors: ['a', 'b'],
    rows: [
      [0, 0],
      [1, 0],
      [4, 0.5],
      [7, 1],
    ] as [number, number][],
  };
  const target = {
    anchors: ['a', 'b'],
    rows: [
      [0, 0],
      [1, 0],
      [4, 0.1],
      [7, 0.6],
      [10, 1],
    ] as [number, number][],
  };
  const indices: number[] = [];
  transferRows(source, target, 8, 11, (src, i) => (indices[i] = src));
  expect(indices).toEqual([0, 1, 2, 3, 1, 2, 3, 4, 5, 6, 7]);
  expect(
    validLayout(
      {
        ...source,
        rows: [
          [0, 0],
          [1, 2],
        ],
      },
      8,
    ),
  ).toBe(false);
});
it('maps the two sides of a nonuniform cut back to their original material coordinates', () => {
  const left = splitCoordinates(3, 1, 0.3, 'left');
  const right = splitCoordinates(3, 1, 0.3, 'right');
  const loop = splitCoordinates(3, 1, 0.3, 'loop');
  const insert = splitCoordinates(3, 1, 0.3, 'insert');
  expect(left(2)).toBeCloseTo(1.3);
  expect(right(0)).toBeCloseTo(left(2));
  expect(right(1)).toBeCloseTo(2);
  expect(loop(2.5)).toBeCloseTo(0.5);
  expect(loop(4)).toBeCloseTo(1.3);
  expect(insert(2)).toBeCloseTo(1.3);
  expect(insert(3.5)).toBeCloseTo(2.5);
});
