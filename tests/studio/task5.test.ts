import { expect, it } from 'vitest';
import { splitPath, editNode } from '../../src/engine/vector/PathOperations';
import type { VectorPath } from '../../src/engine/vector/VectorPath';
const path: VectorPath = {
  closed: false,
  nodes: [0, 1, 2].map((x) => ({
    id: String(x),
    position: [x, 0, x],
    normal: [0, 1, 0],
    pressure: 0.2 + x * 0.3,
    tilt: [0, 0],
    incoming: [0, 0, 0],
    outgoing: [0, 0, 0],
  })),
};
it('cuts a cubic without changing endpoint pressure or sharing the cut node', () => {
  const parts = splitPath(path, 0, 0.5);
  expect(parts[0].nodes.at(-1)?.position).toEqual(parts[1].nodes[0].position);
  expect(parts[1].nodes[0].pressure).toBeCloseTo(0.35);
  expect(parts[0].nodes.at(-1)?.id).not.toBe(parts[1].nodes[0].id);
  expect(path.nodes).toHaveLength(3);
});
it('opens closed paths at the cut and retains the full loop', () => {
  const [part] = splitPath({ ...path, closed: true }, 2, 0.5);
  expect(part.closed).toBe(false);
  expect(part.nodes).toHaveLength(5);
  expect(part.nodes[0].position).toEqual(part.nodes.at(-1)?.position);
});
it('edits one anchor and keeps the original intact', () => {
  const smooth = editNode(path, 1, 'smooth');
  expect(smooth.nodes[1].incoming[2]).toBeCloseTo(-1 / 3);
  expect(editNode(smooth, 1, 'corner').nodes[1].incoming).toEqual([0, 0, 0]);
  expect(editNode(path, 1, 'wider').nodes[1].pressure).toBeGreaterThan(0.5);
  expect(path.nodes[1].pressure).toBe(0.5);
});
