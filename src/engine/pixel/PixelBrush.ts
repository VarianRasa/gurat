import * as THREE from 'three';
import { transferRows, validLayout, type PaintLayout } from './PaintLayout';
import { applyTool, clamp, type PaintSample, type PixelTool } from './PixelTools';

export interface PaintRecord {
  layout?: PaintLayout;
  count: number;
  samples: [number, number, number, number, number][];
}

export function splitPaint(
  record: PaintRecord,
  geometry: THREE.BufferGeometry,
  coordinate: (u: number) => number,
): PaintRecord | undefined {
  const layout = geometry.userData.paintLayout;
  const count = geometry.getAttribute('position').count;
  if (!record.layout || !validLayout(layout, count)) throw Error('Missing paint anchors');
  const source = new Map(record.samples.map((row) => [row[0], row]));
  const samples: PaintRecord['samples'] = [];
  if (
    !transferRows(
      record.layout,
      layout,
      record.count,
      count,
      (src, dst) => {
        const row = source.get(src);
        if (row) samples.push([dst, row[1], row[2], row[3], row[4]]);
      },
      coordinate,
    )
  )
    throw Error('Incompatible brush sections');
  return samples.length ? { count, layout, samples } : undefined;
}

export function validatePaintRecord(value: unknown): PaintRecord | undefined {
  const doc = value as PaintRecord;
  if (
    !doc ||
    !Number.isSafeInteger(doc.count) ||
    doc.count < 1 ||
    doc.count > 8_000_000 ||
    !Array.isArray(doc.samples) ||
    doc.samples.length > doc.count
  )
    return;
  if (doc.layout !== undefined && !validLayout(doc.layout, doc.count)) return;
  let last = -1;
  for (const row of doc.samples) {
    if (
      !Array.isArray(row) ||
      row.length !== 5 ||
      !Number.isSafeInteger(row[0]) ||
      row[0] <= last ||
      row[0] >= doc.count ||
      !row.slice(1).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
    )
      return;
    last = row[0];
  }
  return doc;
}

type Samples = Map<number, PaintSample>;
type State = {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  samples: Samples;
  intensity: number;
};
type Change = { before?: PaintSample; after?: PaintSample };
type Changes = Map<THREE.Mesh, Map<number, Change>>;
type Options = {
  volume?: boolean;
  alphaLocked?: boolean;
  visible?: (world: THREE.Vector3) => boolean;
  mask?: (world: THREE.Vector3) => number;
};

const patched = new WeakSet<THREE.Material>();
function attach(mesh: THREE.Mesh) {
  const geo = mesh.geometry;
  if (!geo.hasAttribute('pixelCorrection')) {
    const n = geo.getAttribute('position').count;
    geo.setAttribute('pixelCorrection', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('pixelMask', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
    if (patched.has(mat)) continue;
    const compile = mat.onBeforeCompile.bind(mat);
    const key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '-pixel';
    mat.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer);
      const vary = 'varying vec4 vCorrection; varying float vErase;\n';
      shader.vertexShader =
        vary +
        'attribute vec3 pixelCorrection; attribute vec2 pixelMask;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvCorrection=vec4(pixelCorrection, pixelMask.x); vErase=pixelMask.y;',
        );
      shader.fragmentShader =
        vary +
        shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          'diffuseColor.rgb = diffuseColor.rgb*(1.0-vCorrection.a)+vCorrection.rgb;\n' +
            'diffuseColor.a *= 1.0-vErase; if(diffuseColor.a<0.001) discard;\n#include <alphatest_fragment>',
        );
    };
    mat.userData.pixelCorrections = true;
    mat.transparent = true;
    mat.needsUpdate = true;
    patched.add(mat);
  }
}

function write(s: State, i: number, p?: PaintSample) {
  const color = s.geometry.getAttribute('pixelCorrection');
  const mask = s.geometry.getAttribute('pixelMask');
  if (p) {
    s.samples.set(i, p);
    // Mask-only erasures must leave the underlying brush grain and effects intact.
    const original = base(s.mesh, i);
    const w = p.color.every((v, j) => v === original.color[j]) ? 0 : s.intensity;
    color.setXYZ(i, p.color[0] * w, p.color[1] * w, p.color[2] * w);
    mask.setXY(i, w, (1 - p.alpha) * s.intensity);
  } else {
    s.samples.delete(i);
    color.setXYZ(i, 0, 0, 0);
    mask.setXY(i, 0, 0);
  }
  color.needsUpdate = mask.needsUpdate = true;
}

function base(mesh: THREE.Mesh, i: number): PaintSample {
  const attr = mesh.geometry.getAttribute('aColor');
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const rgb = (mat as THREE.MeshBasicMaterial).color?.clone() ?? new THREE.Color();
  if (attr) {
    const point = new THREE.Color().fromBufferAttribute(attr as THREE.BufferAttribute, i);
    if (mesh.geometry.userData.guratHasPointColor) rgb.copy(point);
    else rgb.multiply(point);
  }
  return { color: [clamp(rgb.r), clamp(rgb.g), clamp(rgb.b)], alpha: 1 };
}

function blend(samples: PaintSample[], weights: number[]): PaintSample {
  const result: PaintSample = { color: [0, 0, 0], alpha: 0 };
  samples.forEach((s, i) => {
    for (let j = 0; j < 3; j++) result.color[j] += weights[i] * s.color[j];
    result.alpha += weights[i] * s.alpha;
  });
  result.color = result.color.map(clamp) as PaintSample['color'];
  result.alpha = clamp(result.alpha);
  return result;
}

export class PixelBrush {
  private states = new WeakMap<THREE.Mesh, State>();
  private changes: Changes = new Map();
  private tool: PixelTool = 'eraser';
  private picked?: PaintSample;
  private pickedMean?: PaintSample;
  private carried?: PaintSample;

  private state(mesh: THREE.Mesh) {
    let s = this.states.get(mesh);
    if (!s || s.geometry !== mesh.geometry) {
      s = { mesh, geometry: mesh.geometry, samples: new Map(), intensity: 1 };
      this.states.set(mesh, s);
    }
    return s;
  }

  record(mesh: THREE.Mesh): PaintRecord | undefined {
    const s = this.state(mesh);
    if (!s.samples.size) return;
    const layout = s.geometry.userData.paintLayout;
    return {
      ...(layout && { layout }),
      count: s.geometry.getAttribute('position').count,
      samples: [...s.samples].sort(([i], [j]) => i - j).map(([i, p]) => [i, ...p.color, p.alpha]),
    };
  }

  restore(mesh: THREE.Mesh, record?: PaintRecord) {
    const s = this.state(mesh);
    if (!record && !s.samples.size) {
      if (!Array.isArray(mesh.material) && patched.has(mesh.material)) attach(mesh);
      return;
    }
    if (record && !validatePaintRecord(record)) return;
    attach(mesh);
    for (const i of s.samples.keys()) write(s, i);
    const count = mesh.geometry.getAttribute('position').count;
    const layout = mesh.geometry.userData.paintLayout;
    if (record?.layout && layout && validLayout(layout, count)) {
      const samples = new Map(record.samples.map((row) => [row[0], row]));
      if (
        transferRows(record.layout, layout, record.count, count, (src, dest) => {
          const row = samples.get(src);
          if (row) write(s, dest, { color: [row[1], row[2], row[3]], alpha: row[4] });
        })
      )
        return;
    }
    if (record && count > 0)
      for (const [i, r, g, b, alpha] of record.samples) {
        const index = Math.round((i * (count - 1)) / Math.max(1, record.count - 1));
        write(s, index, { color: [r, g, b], alpha });
      }
  }

  intensity(mesh: THREE.Mesh, value: number) {
    const s = this.state(mesh);
    s.intensity = clamp(value);
    for (const [i, p] of s.samples) write(s, i, p);
  }

  private sample(mesh: THREE.Mesh, hit: THREE.Intersection) {
    const s = this.state(mesh);
    if (!hit.face) return;
    const ids = [hit.face.a, hit.face.b, hit.face.c];
    const points = ids.map((i) =>
      new THREE.Vector3().fromBufferAttribute(s.geometry.getAttribute('position'), i),
    );
    const bary = THREE.Triangle.getBarycoord(
      mesh.worldToLocal(hit.point.clone()),
      points[0],
      points[1],
      points[2],
      new THREE.Vector3(),
    );
    if (!bary) return;
    const values = ids.map((i) => s.samples.get(i) ?? base(mesh, i));
    return { value: blend(values, bary.toArray()), mean: blend(values, [1 / 3, 1 / 3, 1 / 3]) };
  }

  source(mesh: THREE.Mesh, hit: THREE.Intersection) {
    const s = this.sample(mesh, hit);
    this.picked = s?.value;
    this.pickedMean = s?.mean;
  }

  pickPlane(sample: PaintSample) {
    this.picked = sample;
    this.pickedMean = sample;
  }
  clearSource() {
    this.picked = this.pickedMean = this.carried = undefined;
  }

  planeSource() {
    return this.tool === 'clone' || this.tool === 'healing' ? this.picked : this.carried;
  }

  sourceMean() {
    return this.pickedMean;
  }

  begin(tool: PixelTool, color: string) {
    this.tool = tool;
    this.carried =
      tool === 'mixer' || tool === 'replace'
        ? { color: new THREE.Color(color).toArray() as PaintSample['color'], alpha: 1 }
        : undefined;
  }

  dabScene(
    hit: THREE.Intersection,
    camera: THREE.Camera,
    occluders: THREE.Mesh[],
    targets: THREE.Mesh[],
    radius: number,
    strength: number,
    volume: boolean,
    alphaLocked: (mesh: THREE.Mesh) => boolean,
  ) {
    if (!(hit.object instanceof THREE.Mesh)) return;
    const center = this.sample(hit.object, hit);
    if (!center) return;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2(),
      projected = new THREE.Vector3();
    const visible = (world: THREE.Vector3) => {
      projected.copy(world).project(camera);
      if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || Math.abs(projected.z) > 1)
        return false;
      ray.setFromCamera(ndc.set(projected.x, projected.y), camera);
      ray.far = ray.ray.origin.distanceTo(world) - Math.max(1e-5, radius * 0.001);
      return !occluders.some((mesh) => ray.intersectObject(mesh, false).length > 0);
    };
    const sphere = new THREE.Sphere(hit.point, radius);
    const bounds = new THREE.Box3();
    const carried = this.carried;
    for (const mesh of targets) {
      if (!mesh.visible) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (
        !bounds
          .copy(mesh.geometry.boundingBox!)
          .applyMatrix4(mesh.matrixWorld)
          .intersectsSphere(sphere)
      )
        continue;
      this.carried = carried;
      this.dab(
        mesh,
        hit,
        radius,
        strength,
        { volume, alphaLocked: alphaLocked(mesh), visible },
        center,
      );
    }
  }

  dab(
    mesh: THREE.Mesh,
    hit: THREE.Intersection,
    radius: number,
    strength: number,
    options: Options = {},
    sharedCenter?: { value: PaintSample; mean: PaintSample },
  ) {
    if (!(radius > 0 && strength > 0) || !mesh.visible) return;
    const s = this.state(mesh);
    const center = sharedCenter ?? this.sample(mesh, hit);
    if (!center) return;
    const source = this.tool === 'clone' || this.tool === 'healing' ? this.picked : this.carried;
    const pos = s.geometry.getAttribute('position');
    const world = new THREE.Vector3();
    const normal = s.geometry.getAttribute('normal');
    const face = mesh === hit.object ? hit.face?.normal : undefined;
    const n = new THREE.Vector3();
    const touched: { index: number; weight: number; value: PaintSample }[] = [];
    for (let i = 0; i < pos.count; i++) {
      world.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const distance = world.distanceTo(hit.point);
      if (distance >= radius) continue;
      if (
        !options.volume &&
        ((face && normal && n.fromBufferAttribute(normal, i).dot(face) < 0) ||
          (options.visible && !options.visible(world)))
      )
        continue;
      const falloff = 1 - distance / radius;
      // A full-pressure eraser clears the core of a tube in one pass.
      const coverage = this.tool === 'eraser' ? Math.min(1, falloff * 4) : falloff;
      const weight = clamp(strength * coverage * clamp(options.mask?.(world) ?? 1));
      if (weight > 0) touched.push({ index: i, weight, value: s.samples.get(i) ?? base(mesh, i) });
    }
    const average = touched.length
      ? blend(
          touched.map((t) => t.value),
          touched.map(() => 1 / touched.length),
        )
      : center.mean;
    for (const { index, weight, value } of touched) {
      const after = applyTool(this.tool, value, {
        strength: weight,
        source,
        sourceAverage: this.pickedMean,
        alphaLocked: options.alphaLocked,
        average,
      });
      if (value.alpha === after.alpha && value.color.every((c, i) => c === after.color[i]))
        continue;
      let delta = this.changes.get(mesh);
      if (!delta) {
        attach(mesh);
        delta = new Map();
        this.changes.set(mesh, delta);
      }
      const old = delta.get(index);
      delta.set(index, { before: old ? old.before : s.samples.get(index), after });
      write(s, index, after);
    }
    if (this.tool === 'smudge') this.carried = center.value;
    if (this.tool === 'mixer' && source) this.carried = blend([source, center.value], [0.7, 0.3]);
  }

  private command(changes: Changes) {
    if (!changes.size) return null;
    const apply = (side: 'before' | 'after') => {
      for (const [mesh, delta] of changes) {
        const state = this.state(mesh);
        attach(mesh);
        for (const [i, d] of delta) write(state, i, d[side]);
      }
    };
    const redo = () => apply('after');
    return {
      meshes: [...changes.keys()],
      label: 'Pixel brush',
      execute: redo,
      redo,
      undo: () => apply('before'),
    };
  }

  end() {
    const command = this.command(this.changes);
    this.changes = new Map();
    return command;
  }

  reset(mesh: THREE.Mesh) {
    const s = this.state(mesh);
    if (!s.samples.size) return null;
    const delta = new Map<number, Change>();
    for (const [i, before] of s.samples) {
      delta.set(i, { before });
      write(s, i);
    }
    return this.command(new Map([[mesh, delta]]));
  }
}
