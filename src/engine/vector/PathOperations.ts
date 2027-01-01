import { Vector3 } from 'three';
import { splitSegment, type VectorPath, type VectorNode } from './VectorPath';

export type NodeAction = 'smooth' | 'corner' | 'wider' | 'narrower' | 'insert' | 'knife';

export function splitPath(path: VectorPath, segment: number, t: number): VectorPath[] {
  const { nodes } = splitSegment(path, segment, t, crypto.randomUUID());
  const cut = segment + 1;
  const first: VectorNode = { ...nodes[cut], incoming: [0, 0, 0] };
  const last: VectorNode = {
    ...structuredClone(nodes[cut]),
    id: crypto.randomUUID(),
    outgoing: [0, 0, 0],
  };
  if (path.closed)
    return [
      { closed: false, nodes: [first, ...nodes.slice(cut + 1), ...nodes.slice(0, cut), last] },
    ];
  return [
    { closed: false, nodes: [...nodes.slice(0, cut), last] },
    { closed: false, nodes: [first, ...nodes.slice(cut + 1)] },
  ];
}

export function editNode(
  path: VectorPath,
  i: number,
  action: Exclude<NodeAction, 'knife'>,
): VectorPath {
  const nodes = path.nodes.slice();
  if (!nodes[i]) throw new RangeError('Missing anchor');
  const node = { ...nodes[i] };
  nodes[i] = node;
  if (action === 'insert') return splitSegment(path, i, 0.5, crypto.randomUUID());
  if (action === 'corner') {
    node.incoming = [0, 0, 0];
    node.outgoing = [0, 0, 0];
  } else if (action === 'smooth') {
    const count = nodes.length;
    const prev = nodes[i - 1] ?? (path.closed ? nodes[count - 1] : node);
    const next = nodes[i + 1] ?? (path.closed ? nodes[0] : node);
    const offset = new Vector3(...next.position)
      .sub(new Vector3(...prev.position))
      .divideScalar(prev === node || next === node ? 3 : 6);
    node.outgoing = next === node ? [0, 0, 0] : offset.toArray();
    node.incoming = prev === node ? [0, 0, 0] : offset.negate().toArray();
  } else
    node.pressure = Math.min(1, Math.max(0.05, node.pressure + (action === 'wider' ? 0.1 : -0.1)));
  return { ...path, nodes };
}
