import { expect, it } from 'vitest';
import { PlanePaint, validPlanePaint } from '../../src/engine/pixel/PlanePaint';
import { PlaneLayers } from '../../src/engine/pixel/PlaneLayers';
import { CanvasPlaneManager } from '../../src/engine/canvases/CanvasPlaneManager';
import * as THREE from 'three';
import { createDefaultProject } from '../../src/engine/core/types';
import { deserializeGuratProject, serializeGuratProject } from '../../src/storage/GuratSerializer';

const red = { color: [1, 0, 0] as [number, number, number], alpha: 1 };
it('interpolates pen motion on a rotated layer, respects locks and restores after undo', () => {
  const manager = new CanvasPlaneManager();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(2, 4, 3);
  camera.lookAt(0, 0, 0);
  const c = manager.createViewAlignedCanvas(camera, new THREE.Vector3());
  const l = c.layers[0];
  const planes = new PlaneLayers();
  const record = () => manager.getCanvas(c.id)!.layers[0].planePaint;
  planes.dab(manager, c, { ...l, locked: true }, 0.5, 0.5, 0.04, 'replace', 1, red);
  expect(planes.finish(manager, true)).toBeUndefined();
  for (const u of [0.3, 0.7]) planes.dab(manager, c, l, u, 0.5, 0.04, 'replace', 1, red);
  const command = planes.finish(manager, true)!;
  expect(new PlanePaint(record()).read(0.5, 0.5)).toEqual(red);
  command.undo();
  expect(record()).toBeUndefined();
  command.execute();
  const painted = record();
  planes.dab(manager, c, manager.getCanvas(c.id)!.layers[0], 0.5, 0.5, 0.04, 'eraser', 1);
  planes.finish(manager, false);
  expect(record()).toEqual(painted);
  planes.dispose();
  manager.dispose();
});
it('stores sparse tiles across seams and preserves the underlying color after erase', () => {
  const layer = new PlanePaint();
  layer.dab('replace', 0.5, 0.5, 0.012, 0.012, 1, red, true);
  expect(layer.save()).toBeUndefined();
  layer.dab('replace', 0.5, 0.5, 0.012, 0.012, 1, red, false);
  const record = layer.save()!;
  expect(record.tiles).toHaveLength(4);
  expect(validPlanePaint(record)).toBe(true);
  expect(validPlanePaint({ ...record, tiles: [record.tiles[0], record.tiles[0]] })).toBe(false);
  const copy = new PlanePaint(record);
  expect(copy.read(0.5, 0.5)).toEqual(red);
  copy.dab('eraser', 0.5, 0.5, 0.01, 0.01, 1, undefined, false);
  expect(copy.read(0.5, 0.5)).toEqual({ ...red, alpha: 0 });
  expect(layer.read(0.5, 0.5)).toEqual(red);
});
it('roundtrips an editable layer with a painted plane', () => {
  const layer = new PlanePaint();
  layer.dab('mixer', 0.25, 0.25, 0.04, 0.04, 1, red, false);
  const project = createDefaultProject('test');
  project.canvases = [
    {
      id: 'canvas-1',
      name: 'Page',
      visible: true,
      locked: false,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      width: 3,
      height: 4,
      clipToBounds: true,
      activeLayerId: 'layer-1',
      layers: [
        {
          id: 'layer-1',
          name: 'Ink',
          opacity: 1,
          visible: true,
          locked: false,
          isReference: false,
          planePaint: layer.save(),
        },
      ],
    },
  ];
  const result = deserializeGuratProject(serializeGuratProject(project));
  expect(result.ok && result.project.canvases?.[0].layers[0].planePaint).toEqual(layer.save());
});
it('clones a two-color patch with a fixed offset for the entire gesture', () => {
  const manager = new CanvasPlaneManager();
  const c = manager.createViewAlignedCanvas(
    new THREE.PerspectiveCamera(),
    new THREE.Vector3(),
    'Ink',
    [1, 1],
  );
  const paint = new PlanePaint();
  paint.dab('replace', 0.25, 0.25, 0.01, 0.01, 1, red, false);
  paint.dab('replace', 0.28, 0.25, 0.01, 0.01, 1, { color: [0, 0, 1], alpha: 1 }, false);
  const layers = new PlaneLayers();
  const l = c.layers[0];
  l.planePaint = paint.save();
  manager.setPlanePaint(c.id, l.id, l.planePaint);
  const source = layers.sample(manager, c, l, 0.25, 0.25);
  layers.dab(manager, c, l, 0.5, 0.5, 0.02, 'clone', 1, source);
  layers.dab(manager, c, l, 0.54, 0.5, 0.02, 'clone', 1, source);
  layers.finish(manager, true);
  const result = new PlanePaint(manager.getCanvas(c.id)!.layers[0].planePaint);
  expect(result.read(0.5, 0.5)).toEqual(red);
  expect(result.read(0.53, 0.5).color).toEqual([0, 0, 1]);
  layers.dispose();
  manager.dispose();
});
