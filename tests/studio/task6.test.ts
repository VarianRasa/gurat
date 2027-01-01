import { expect, it } from 'vitest';
import { paint, sampleUV, type SurfaceHit } from '../../src/engine/pixel/SurfacePaint';

const dab = { radius: 1, strength: 1, tool: 'eraser' as const };
const hit: SurfaceHit = {
  objectId: 'tube',
  segment: 'node42',
  sample: 0,
  distance: 0,
  depth: 2,
  uv: [0.5, 0.5],
  target: { color: [1, 0, 0], alpha: 1 },
};
it('leaves gaps untouched and respects depth, selection, locks and masks', () => {
  expect(paint(dab, [])).toEqual([]);
  const front = { ...hit, objectId: 'front', depth: 1, mask: 0.4 };
  expect(paint(dab, [hit, front])[0].after.alpha).toBeCloseTo(0.6);
  expect(paint(dab, [hit, { ...front, locked: true }])).toEqual([]);
  expect(paint(dab, [{ ...hit, alphaLocked: true }])).toEqual([]);
  expect(paint({ ...dab, volume: true }, [hit, front])).toHaveLength(2);
  expect(paint({ ...dab, selectedOnly: true }, [hit])).toEqual([]);
  expect(paint(dab, [{ ...hit, hidden: true }])).toEqual([]);
});
it('anchors tile coordinates independently of world position and wraps tube seams only', () => {
  expect(
    sampleUV(
      [
        [0, 0.98],
        [1, 0.02],
        [0, 0.99],
      ],
      [0.5, 0.5, 0],
      true,
    )[1],
  ).toBeCloseTo(0);
  expect(
    sampleUV(
      [
        [0, 0.98],
        [1, 0.02],
        [0, 0.99],
      ],
      [0.5, 0.5, 0],
      false,
    )[1],
  ).toBeCloseTo(0.5);
  expect(paint(dab, [hit])[0].tile).toEqual(paint(dab, [{ ...hit, depth: 7 }])[0].tile);
});
