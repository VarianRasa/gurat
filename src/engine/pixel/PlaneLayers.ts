import * as THREE from 'three';
import type { CanvasPlaneManager } from '../canvases/CanvasPlaneManager';
import type { CanvasPlaneData, CanvasLayerData } from '../core/types';
import { PlanePaint, type PlaneRecord } from './PlanePaint';
import type { PixelTool, PaintSample } from './PixelTools';

type Entry = {
  paint: PlanePaint;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  record?: PlaneRecord;
};

export class PlaneLayers {
  private readonly entries = new Map<string, Entry>();
  private draft?: {
    entry: Entry;
    canvasId: string;
    layerId: string;
    changed: boolean;
    last?: [number, number];
    origin?: [number, number];
  };
  private picked?: { paint: PlanePaint; u: number; v: number; center: PaintSample };
  private carry?: PaintSample;
  private layer(manager: CanvasPlaneManager, c: CanvasPlaneData, l: CanvasLayerData) {
    const key = JSON.stringify([c.id, l.id]);
    const group = manager.getCanvasGroup(c.id)!;
    let entry = this.entries.get(key);
    if (entry && (entry.mesh.parent !== group || entry.record !== l.planePaint)) {
      this.remove(key, entry);
      entry = undefined;
    }
    if (!entry) {
      const paint = new PlanePaint(l.planePaint);
      const material = new THREE.MeshBasicMaterial({
        map: paint.texture,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        alphaTest: 0.001,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
      group.add(mesh);
      entry = { paint, mesh, record: l.planePaint };
      this.entries.set(key, entry);
    }
    const { mesh } = entry;
    mesh.scale.set(c.width, c.height, 1);
    mesh.position.z = manager.getLayerZOffset(c.id, l.id, true);
    const folder = c.layerGroups?.find((f) => f.id === l.groupId);
    mesh.visible = c.visible && l.visible && (folder?.visible ?? true);
    const mat = mesh.material;
    mat.opacity = l.opacity * (folder?.opacity ?? 1) * (l.isReference ? 0.25 : 1);
    const comp = manager.resolveLayerCompositing(c.id, l.id)!;
    mesh.renderOrder = 11 + comp.layerIndex * 10;
    mat.blending =
      comp.blendMode === 'multiply'
        ? THREE.MultiplyBlending
        : comp.blendMode === 'screen'
          ? THREE.AdditiveBlending
          : THREE.NormalBlending;
    const clip = comp.clipTargetStencilRef;
    const writer = clip === null && !comp.maskEnabled && comp.writesBaseStencilRef !== null;
    mat.stencilWrite = writer || clip !== null || comp.maskEnabled;
    mat.stencilFunc = writer
      ? THREE.AlwaysStencilFunc
      : clip !== null
        ? THREE.EqualStencilFunc
        : THREE.NotEqualStencilFunc;
    mat.stencilRef = writer ? comp.writesBaseStencilRef! : (clip ?? 0x80);
    mat.stencilFuncMask = clip !== null ? 0x7f : 0x80;
    mat.stencilWriteMask = writer ? 0x7f : 0;
    mat.stencilZPass = writer ? THREE.ReplaceStencilOp : THREE.KeepStencilOp;
    return entry;
  }
  sync(manager: CanvasPlaneManager) {
    const active = new Set<Entry>();
    for (const c of manager.getCanvases())
      for (const l of c.layers) {
        if (l.planePaint || (this.draft?.canvasId === c.id && this.draft.layerId === l.id))
          active.add(this.layer(manager, c, l));
      }
    for (const [key, e] of this.entries) if (!active.has(e)) this.remove(key, e);
  }
  sample(
    manager: CanvasPlaneManager,
    c: CanvasPlaneData,
    l: CanvasLayerData,
    u: number,
    v: number,
  ) {
    if (
      !l.planePaint ||
      !l.visible ||
      !c.visible ||
      c.layerGroups?.some((g) => g.id === l.groupId && !g.visible)
    )
      return undefined;
    const center = this.layer(manager, c, l).paint.read(u, v);
    if (!center.alpha) return undefined;
    this.clearSource();
    this.picked = { paint: new PlanePaint(l.planePaint), u, v, center };
    return center;
  }
  clearSource() {
    this.picked?.paint.texture.dispose();
    this.picked = undefined;
  }
  dab(
    manager: CanvasPlaneManager,
    c: CanvasPlaneData,
    l: CanvasLayerData,
    u: number,
    v: number,
    radius: number,
    tool: PixelTool,
    strength: number,
    source?: PaintSample,
    average?: PaintSample,
  ) {
    if (
      !c.visible ||
      c.locked ||
      !l.visible ||
      l.locked ||
      l.isReference ||
      c.layerGroups?.some((g) => g.id === l.groupId && !g.visible)
    )
      return;
    if (this.draft && (this.draft.canvasId !== c.id || this.draft.layerId !== l.id)) return;
    const entry = this.layer(manager, c, l);
    this.draft ??= { entry, canvasId: c.id, layerId: l.id, changed: false };
    const [startU, startV] = (this.draft.origin ??= [u, v]);
    const picked = this.picked;
    const patch =
      picked && picked.center === source && (tool === 'clone' || tool === 'healing')
        ? { paint: picked.paint, du: picked.u - startU, dv: picked.v - startV }
        : undefined;
    const scale = manager.getCanvasGroup(c.id)!.getWorldScale(new THREE.Vector3());
    const rx = radius / Math.abs(scale.x * c.width),
      ry = radius / Math.abs(scale.y * c.height);
    const [a, b] = this.draft.last ?? [u, v];
    const steps = Math.max(1, Math.min(512, Math.ceil(3 * Math.hypot((u - a) / rx, (v - b) / ry))));
    for (let i = 1; i <= steps; i++) {
      const x = a + ((u - a) * i) / steps,
        y = b + ((v - b) * i) / steps;
      const previous = entry.paint.read(x, y);
      const changed = entry.paint.dab(
        tool,
        x,
        y,
        rx,
        ry,
        strength,
        tool === 'smudge' ? this.carry : source,
        !!l.alphaLock,
        average,
        patch,
      );
      if (tool === 'smudge') this.carry = previous;
      this.draft.changed ||= changed;
    }
    this.draft.last = [u, v];
  }
  breakLine() {
    if (this.draft) this.draft.last = undefined;
  }
  finish(manager: CanvasPlaneManager, commit: boolean) {
    const draft = this.draft;
    this.draft = undefined;
    this.carry = undefined;
    if (!draft) return;
    const { entry, canvasId, layerId, changed } = draft;
    const layer = manager.getCanvas(canvasId)?.layers.find((l) => l.id === layerId);
    if (!commit || !changed || !layer || layer.planePaint !== entry.record) {
      for (const [key, e] of this.entries) if (e === entry) this.remove(key, e);
      this.sync(manager);
      return;
    }
    const before = entry.record;
    const after = entry.paint.save();
    const apply = (paint?: PlaneRecord) => {
      manager.setPlanePaint(canvasId, layerId, paint);
      this.sync(manager);
    };
    entry.record = after;
    apply(after);
    return { label: 'Paint canvas layer', execute: () => apply(after), undo: () => apply(before) };
  }
  private remove(key: string, e: Entry) {
    this.entries.delete(key);
    e.mesh.removeFromParent();
    e.mesh.geometry.dispose();
    e.mesh.material.dispose();
    e.paint.texture.dispose();
  }
  dispose() {
    this.clearSource();
    this.draft = undefined;
    for (const [key, e] of this.entries) this.remove(key, e);
  }
}
