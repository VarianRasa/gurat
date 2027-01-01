import { it, expect } from 'vitest';
import { createDefaultProject, createDefaultMaterial } from '../../src/engine/core/types';
import {
  resolveVariation,
  makeVariation,
  independentScene,
} from '../../src/engine/comic/SceneVariation';
import { panelScene } from '../../src/engine/comic/PanelSession';
import { newBook, capturePanel } from '../../src/engine/comic/ComicDocument';
import { serializeGuratProject, deserializeGuratProject } from '../../src/storage/GuratSerializer';
function scene() {
  const base = createDefaultProject('test');
  base.strokes.push({
    id: 'line',
    groupId: base.activeGroupId,
    guideId: null,
    brushId: '3d-tube',
    material: createDefaultMaterial(),
    size: 0.1,
    points: [0, 1].map((x) => ({
      position: [x, 0, 0],
      pressure: 1,
      t: x,
      tilt: [0, 0],
      normal: [0, 0, 1],
    })),
  });
  return base;
}
it('two poses inherit new scenery without overwriting their individual changes', () => {
  const base = scene(),
    original = structuredClone(base);
  const a = structuredClone(base),
    b = structuredClone(base);
  a.groups[0].visible = false;
  b.strokes[0].points[0].position[0] = 4;
  b.strokes[0].material.color = '#ff0000';
  const poses = [a, b].map((s) => makeVariation(base, s));
  base.environment.backgroundColor = '#ffaa00';
  base.strokes[0].material.opacity = 0.25;
  const [one, two] = poses.map((p) => resolveVariation(base, p));
  expect(one.groups[0].visible).toBe(false);
  expect(two.groups[0].visible).toBe(true);
  expect(two.strokes[0].points[0].position[0]).toBe(4);
  expect(two.strokes[0].material).toMatchObject({ color: '#ff0000', opacity: 0.25 });
  expect(one.environment.backgroundColor).toBe('#ffaa00');
  expect(two.environment.backgroundColor).toBe('#ffaa00');
  expect(base.groups).toEqual(original.groups);
  base.strokes = [];
  expect(() => resolveVariation(base, poses[1])).toThrow(/missing/i);
});
it('remaps independent artwork and leaves the source untouched', () => {
  const base = scene();
  base.groups.push({ ...base.groups[0], id: 'child', parentId: base.activeGroupId });
  const copy = independentScene(base);
  expect(copy.id).not.toBe(base.id);
  expect(copy.groups[1].parentId).toBe(copy.activeGroupId);
  expect(copy.activeGroupId).not.toBe(base.activeGroupId);
  expect(copy.strokes[0].groupId).toBe(copy.activeGroupId);
  expect(copy.strokes[0].id).not.toBe('line');
  copy.strokes[0].points[0].position[0] = 12;
  expect(base.strokes[0].points[0].position[0]).toBe(0);
});
it('roundtrips linked and independent panels and rejects nested scene documents', () => {
  const base = scene();
  const changed = structuredClone(base);
  changed.groups[0].visible = false;
  const linked = capturePanel(base.camera, 0);
  const independent = capturePanel(base.camera, 0);
  linked.image = independent.image = 'data:image/png;base64,QQ==';
  linked.source = { kind: 'linked', variation: makeVariation(base, changed) };
  independent.source = {
    kind: 'independent',
    scene: serializeGuratProject(independentScene(changed)),
  };
  const comic = newBook();
  comic.pages[0].items = [linked, independent];
  base.comic = comic;
  const json = serializeGuratProject(base);
  const loaded = deserializeGuratProject(json);
  if (!loaded.ok) throw Error(loaded.error);
  const doc = loaded.project;
  doc.environment.backgroundColor = '#ff1234';
  const poses = doc.comic!.pages[0].items.map((item) =>
    panelScene(doc, item.kind === 'Panel' ? item.source : undefined),
  );
  expect(poses[0].environment.backgroundColor).toBe('#ff1234');
  expect(poses[1].environment.backgroundColor).not.toBe('#ff1234');
  expect(poses.every((p) => !p.groups[0].visible && !p.comic)).toBe(true);
  independent.source.scene = json;
  expect(deserializeGuratProject(serializeGuratProject(base)).ok).toBe(false);
});
