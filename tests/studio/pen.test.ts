import { it, expect } from 'vitest';
import { PenDraft } from '../../src/engine/vector/PenDraft';
import { recoverPath } from '../../src/engine/vector/VectorPath';
import type { StrokePoint } from '../../src/engine/core/types';

function point(x: number, y: number, z: number): StrokePoint {
  return { position: [x,y,z], normal: [0,0,1], pressure: 1, tilt: [0,0], t: 0 };
}

it('keeps a draft through separate gestures and closes without duplicate anchors', () => {
  const pen = new PenDraft();
  pen.append(point(0,0,0));
  expect(pen.finish(false)).toBeNull();
  pen.append(point(2,2,1));
  pen.drag([3,3,2]);
  expect(pen.finish(true)).toBeNull();
  pen.append(point(3,0,0));
  const path = recoverPath(pen.finish(true)!)!;
  expect(path.closed).toBe(true);
  expect(path.nodes).toHaveLength(3);
  expect(path.nodes[1].incoming).toEqual([-1,-1,-1]);
  expect(path.nodes[1].outgoing).toEqual([1,1,1]);
});

it('undo removes the last anchor and a straight segment stays straight', () => {
  const pen = new PenDraft();
  pen.append(point(0,0,0));
  pen.append(point(2,0,0));
  pen.append(point(3,4,5));
  pen.undo();
  expect(pen.finish(false)?.every(p => p.position[1] === 0)).toBe(true);
  expect(pen.count).toBe(2);
});
