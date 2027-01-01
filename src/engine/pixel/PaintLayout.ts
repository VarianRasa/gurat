import type { StrokePoint } from '../core/types';

// One row per emitted ring, ribbon section or brush stamp. Repeated sweeps are
// distinct bristles, so rows must never be matched across a backwards jump.
export interface PaintLayout {
  anchors: string[];
  rows: [number, number][];
}

export function traceRows(points: StrokePoint[], layout: PaintLayout) {
  const knots: number[] = [];
  let length = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      a = p.position,
      b = points[i - 1]?.position;
    if (b) length += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (p.vectorAnchor) {
      layout.anchors.push(p.vectorAnchor);
      knots.push(length);
    }
  }
  let segment = 0;
  return (vertex: number, t: number) => {
    if (knots.length < 2) return;
    const d = Math.min(length, Math.max(0, t * length));
    while (segment + 2 < knots.length && d > knots[segment + 1]) segment++;
    while (segment > 0 && d < knots[segment]) segment--;
    const span = knots[segment + 1] - knots[segment];
    const u = segment + (span > 0 ? (d - knots[segment]) / span : 0);
    const last = layout.rows.at(-1);
    if (last?.[0] === vertex) last[1] = u;
    else layout.rows.push([vertex, u]);
  };
}

export function validLayout(value: unknown, count: number): value is PaintLayout {
  const layout = value as PaintLayout;
  if (
    !layout ||
    !Array.isArray(layout.anchors) ||
    layout.anchors.length < 2 ||
    layout.anchors.length > 65536 ||
    !layout.anchors.every((id) => typeof id === 'string' && id.length <= 128) ||
    !Array.isArray(layout.rows) ||
    !layout.rows.length ||
    layout.rows.length > count
  )
    return false;
  let last = -1;
  for (const row of layout.rows) {
    if (
      !Array.isArray(row) ||
      row.length !== 2 ||
      !Number.isSafeInteger(row[0]) ||
      row[0] <= last ||
      row[0] >= count ||
      !Number.isFinite(row[1]) ||
      row[1] < 0 ||
      row[1] > layout.anchors.length - 1
    )
      return false;
    last = row[0];
  }
  return layout.rows[0][0] === 0;
}

function sweeps({ rows }: PaintLayout) {
  const starts = [0];
  for (let i = 1; i < rows.length; i++) if (rows[i][1] < rows[i - 1][1] - 1e-7) starts.push(i);
  starts.push(rows.length);
  return starts;
}

export function transferRows(
  from: PaintLayout,
  to: PaintLayout,
  before: number,
  after: number,
  copy: (src: number, dst: number) => void,
  coordinate?: (u: number) => number,
) {
  if (
    !coordinate &&
    (from.anchors.length !== to.anchors.length || from.anchors.some((a, i) => a !== to.anchors[i]))
  )
    return false;
  const a = sweeps(from),
    b = sweeps(to);
  if (a.length !== b.length) return false;
  for (let run = 0; run < a.length - 1; run++) {
    let j = a[run];
    for (let k = b[run]; k < b[run + 1]; k++) {
      const [dest, u] = to.rows[k];
      const t = coordinate ? coordinate(u) : u;
      if (coordinate && k > b[run] && t < coordinate(to.rows[k - 1][1])) j = a[run];
      while (
        j + 1 < a[run + 1] &&
        from.rows[j][1] < t &&
        Math.abs(from.rows[j + 1][1] - t) <= Math.abs(from.rows[j][1] - t)
      )
        j++;
      // End caps can have several rows at an identical distance.
      if (
        k > b[run] &&
        u === to.rows[k - 1][1] &&
        j + 1 < a[run + 1] &&
        from.rows[j + 1][1] === from.rows[j][1]
      )
        j++;
      const start = from.rows[j][0];
      const width = (from.rows[j + 1]?.[0] ?? before) - start;
      const targetWidth = (to.rows[k + 1]?.[0] ?? after) - dest;
      for (let x = 0; x < targetWidth; x++)
        copy(start + Math.round((x * (width - 1)) / Math.max(1, targetWidth - 1)), dest + x);
    }
  }
  return true;
}
