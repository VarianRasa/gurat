import { Vector3 } from 'three';
import type { StrokePoint, Vec3 } from '../core/types';
import { simplifyStrokePoints } from '../tools/CurveEditMath';

export interface VectorNode extends Omit<StrokePoint, 't' | 'vectorAnchor' | 'vectorQuarter'> {
  id: string;
  incoming: Vec3;
  outgoing: Vec3;
}

export interface VectorPath {
  nodes: VectorNode[];
  closed: boolean;
}

type Cubic = [Vector3, Vector3, Vector3, Vector3];

function controls(a: VectorNode, b: VectorNode): Cubic {
  const start = new Vector3(...a.position);
  const end = new Vector3(...b.position);
  return [start, start.clone().add(new Vector3(...a.outgoing)),
    end.clone().add(new Vector3(...b.incoming)), end];
}

function subdivide([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const ab = a.clone().lerp(b, t);
  const bc = b.clone().lerp(c, t);
  const cd = c.clone().lerp(d, t);
  const left = ab.clone().lerp(bc, t);
  const right = bc.lerp(cd, t);
  const center = left.clone().lerp(right, t);
  return [[a, ab, left, center], [center, right, cd, d]];
}

function interpolate(a: VectorNode, b: VectorNode, position: Vector3, t: number): StrokePoint {
  const normal = new Vector3(...a.normal).lerp(new Vector3(...b.normal), t);
  if (normal.lengthSq() < 1e-12) normal.fromArray(a.normal);
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    position: position.toArray(),
    pressure: mix(a.pressure, b.pressure),
    tilt: [mix(a.tilt[0], b.tilt[0]), mix(a.tilt[1], b.tilt[1])],
    normal: normal.normalize().toArray(),
    t: 0,
  };
}

export function splitSegment(path: VectorPath, index: number, t: number, id: string): VectorPath {
  const nodes = path.nodes.slice();
  const next = (index + 1) % nodes.length;
  if (!Number.isInteger(index) || !nodes[index] || next === index || (!path.closed && !next) ||
      !(t > 0 && t < 1) || !id || nodes.some(node => node.id === id)) {
    throw new RangeError('Invalid path subdivision');
  }
  const a = nodes[index];
  const b = nodes[next];
  const [left, right] = subdivide(controls(a, b), t);
  const center = left[3];
  nodes[index] = { ...a, outgoing: left[1].sub(left[0]).toArray() };
  nodes[next] = { ...b, incoming: right[2].sub(right[3]).toArray() };
  const { position, pressure, normal, tilt } = interpolate(a, b, center, t);
  nodes.splice(index + 1, 0, {
    id, position, pressure, normal, tilt,
    incoming: left[2].sub(center).toArray(),
    outgoing: right[1].sub(center).toArray(),
  });
  return { ...path, nodes };
}

export function samplePath({ nodes, closed }: VectorPath, tolerance = 0.002): StrokePoint[] {
  if (nodes.length < 2) return [];
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new RangeError('Invalid curve tolerance');
  let previous = new Vector3(...nodes[0].position);
  const samples = [interpolate(nodes[0], nodes[1], previous, 0)];
  samples[0].vectorAnchor = nodes[0].id;
  let length = 0;
  for (let i = 0; i < nodes.length - (closed ? 0 : 1); i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    function visit(curve: Cubic, start: number, end: number, depth: number): void {
      const [p, q, r, s] = curve;
      const chord = s.clone().sub(p);
      const error = (control: Vector3, fraction: number) =>
        control.clone().sub(p).addScaledVector(chord, -fraction).lengthSq();
      if (depth < 2 || (depth < 10 && Math.max(error(q, 1/3), error(r, 2/3)) > tolerance * tolerance)) {
        const [left, right] = subdivide(curve, 0.5);
        const mid = (start + end) / 2;
        visit(left, start, mid, depth + 1);
        visit(right, mid, end, depth + 1);
        return;
      }
      if (samples.length >= 65536) throw new RangeError('Path exceeds sample limit');
      length += previous.distanceTo(s);
      previous = s;
      const point = interpolate(a, b, s, end);
      if (end === 1) point.vectorAnchor = b.id;
      if (end === 0.25) point.vectorQuarter = 1;
      if (end === 0.75) point.vectorQuarter = 3;
      point.t = length;
      samples.push(point);
    }
    visit(controls(a, b), 0, 1, 0);
  }
  if (length > 0) for (const point of samples) point.t /= length;
  return samples;
}

function anchor(point: StrokePoint, id: string): VectorNode {
  return {
    id, position: [...point.position], normal: [...point.normal], pressure: point.pressure,
    tilt: [...point.tilt], incoming: [0, 0, 0], outgoing: [0, 0, 0],
  };
}

export function pencilPath(points: StrokePoint[], tolerance: number): VectorPath {
  const nodes = simplifyStrokePoints(points, tolerance, true).map((p, i) => anchor(p, String(i)));
  for (const [i, node] of nodes.entries()) {
    const prev = nodes[i - 1] ?? node;
    const next = nodes[i + 1] ?? node;
    const tangent = new Vector3(...next.position).sub(new Vector3(...prev.position)).normalize();
    const center = new Vector3(...node.position);
    node.incoming = tangent.clone().multiplyScalar(-center.distanceTo(new Vector3(...prev.position)) / 3).toArray();
    node.outgoing = tangent.multiplyScalar(center.distanceTo(new Vector3(...next.position)) / 3).toArray();
  }
  return { nodes, closed: false };
}

// Quarter samples transform with the stroke, so affine edits also transform its handles.
export function recoverPath(points: StrokePoint[]): VectorPath | null {
  if (!points[0]?.vectorAnchor || !points.at(-1)?.vectorAnchor) return null;
  const nodes = [anchor(points[0], points[0].vectorAnchor)];
  const seen = new Set([nodes[0].id]);
  let first: Vec3 | undefined;
  let third: Vec3 | undefined;
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    if (point.vectorQuarter === 1) first = point.position;
    if (point.vectorQuarter === 3) third = point.position;
    if (!point.vectorAnchor) continue;
    if (!first || !third) return null;
    const start = nodes[nodes.length - 1];
    const end = anchor(point, point.vectorAnchor);
    for (let axis = 0; axis < 3; axis++) {
      const a = start.position[axis];
      const b = end.position[axis];
      const left = 64 * first[axis] - 27 * a - b;
      const right = 64 * third[axis] - a - 27 * b;
      start.outgoing[axis] = (3 * left - right) / 72 - a;
      end.incoming[axis] = (3 * right - left) / 72 - b;
    }
    if (seen.has(end.id)) {
      if (i !== points.length - 1 || end.id !== nodes[0].id || nodes.length < 2) return null;
      nodes[0].incoming = end.incoming;
      return { nodes, closed: true };
    }
    seen.add(end.id);
    nodes.push(end);
    first = third = undefined;
  }
  return nodes.length >= 2 ? { nodes, closed: false } : null;
}
