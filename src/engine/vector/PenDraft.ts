import type { StrokePoint, Vec3 } from '../core/types';
import { samplePath, type VectorNode } from './VectorPath';

export class PenDraft {
  private readonly nodes: VectorNode[] = [];

  get count(): number {
    return this.nodes.length;
  }

  get anchors(): readonly VectorNode[] {
    return this.nodes;
  }

  get lastPosition(): Vec3 | undefined {
    return this.nodes.at(-1)?.position;
  }

  append({ position, normal, pressure, tilt }: StrokePoint): void {
    this.nodes.push({
      id: String(this.count), position, normal, pressure, tilt,
      incoming: [0, 0, 0], outgoing: [0, 0, 0],
    });
  }

  drag(target: Vec3): void {
    const node = this.nodes.at(-1);
    if (!node) return;
    for (let i = 0; i < 3; i++) {
      node.outgoing[i] = target[i] - node.position[i];
      node.incoming[i] = -node.outgoing[i];
    }
  }

  undo(): void {
    this.nodes.pop();
  }

  finish(closed: boolean): StrokePoint[] | null {
    if (this.count < (closed ? 3 : 2)) return null;
    return samplePath({ nodes: this.nodes, closed });
  }
}
