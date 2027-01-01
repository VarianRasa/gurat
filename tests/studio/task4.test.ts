import { expect, it } from 'vitest';
import { createDefaultProject, createDefaultMaterial } from '../../src/engine/core/types';
import { deserializeGuratProject, serializeGuratProject } from '../../src/storage/GuratSerializer';
import { samplePath, splitSegment, recoverPath, pencilPath, type VectorPath } from '../../src/engine/vector/VectorPath';

it('recovers cubic handles after a spatial transform', () => {
  const samples = samplePath(path);
  for (const sample of samples) sample.position[2] *= 3;
  const recovered = recoverPath(samples)!;
  expect(recovered.nodes[0].outgoing[2]).toBeCloseTo(6);
  expect(recovered.nodes[1].incoming[2]).toBeCloseTo(6);
  expect(recoverPath(samples.slice(1))).toBeNull();
  const pencil = pencilPath(samples, 0.01);
  expect(pencil.nodes.length).toBeLessThan(samples.length);
  expect(pencil.nodes.at(-1)?.position).toEqual([2,0,0]);
});

const path: VectorPath = {
  closed: false,
  nodes: [
    { id: 'a', position: [0,0,0], normal: [0,0,1], pressure: 0.2, tilt: [0,0], incoming: [0,0,0], outgoing: [0,2,2] },
    { id: 'b', position: [2,0,0], normal: [0,0,1], pressure: 1, tilt: [1,0], incoming: [0,2,2], outgoing: [0,0,0] },
  ],
};

it('retains pressure changes on straight lines', () => {
  const points = samplePath(path);
  points.forEach((point, i) => {
    point.position = [i, 0, 0];
    point.pressure = i === Math.floor(points.length / 2) ? 1 : 0.2;
  });
  expect(pencilPath(points, 0.01).nodes.some(node => node.pressure === 1)).toBe(true);
});

it('loads editable anchors and handles from a saved project', () => {
  const project = createDefaultProject('curves', 'Curves');
  project.strokes.push({
    id: 'line', groupId: project.activeGroupId, guideId: null,
    brushId: 'tapered-ink', size: 0.1, material: createDefaultMaterial(), points: samplePath(path),
  });
  const loaded = deserializeGuratProject(serializeGuratProject(project));
  if (!loaded.ok) throw new Error('Project failed to load');
  expect(recoverPath(loaded.project.strokes[0].points)?.nodes).toEqual(path.nodes);
});

it('samples depth, tilt, pressure and normalized arc length', () => {
  const points = samplePath(path);
  const mid = points[Math.floor(points.length / 2)];
  expect(mid.position).toEqual([1, 1.5, 1.5]);
  expect(mid.pressure).toBeCloseTo(0.6);
  expect(mid.tilt).toEqual([0.5, 0]);
  expect(mid.t).toBeCloseTo(0.5);
  expect(points.at(-1)?.position).toEqual([2,0,0]);
  expect(points.at(-1)?.t).toBe(1);
});

it('inserts a stable segment anchor without changing the original curve', () => {
  const edited = splitSegment(path, 0, 0.5, 'center');
  expect(edited.nodes.map(n => n.id)).toEqual(['a', 'center', 'b']);
  expect(path.nodes).toHaveLength(2);
  expect(samplePath(edited).map(p => p.position)).toEqual(samplePath(path).map(p => p.position));
  expect(() => splitSegment(path, 0, 0, 'a')).toThrow();
});

it('keeps collinear reversals, closes paths and handles coincident anchors', () => {
  const flat = structuredClone(path);
  flat.nodes[0].outgoing = [-5,0,0];
  expect(samplePath(flat).some(p => p.position[0] < 0)).toBe(true);
  flat.closed = true;
  expect(samplePath(flat).at(-1)?.position).toEqual([0,0,0]);
  flat.nodes[1] = { ...flat.nodes[0], id: 'b', outgoing: [0,0,0] };
  flat.nodes[0].outgoing = [0,0,0];
  expect(samplePath(flat).every(p => Number.isFinite(p.t))).toBe(true);
});
