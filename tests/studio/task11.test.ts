import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { pageSize, splitStrip, comicPdf, exportPages } from '../../src/engine/comic/ComicExport';
import { capturePanel, newBook } from '../../src/engine/comic/ComicDocument';
import { makeVariation } from '../../src/engine/comic/SceneVariation';
import { createDefaultMaterial, createDefaultProject } from '../../src/engine/core/types';
import { ProjectStore } from '../../src/storage/ProjectStore';

it('includes paper bleed for print and removes it in webtoon strips', () => {
  const book = newBook();
  expect(pageSize(book)).toEqual({ width: 1819, height: 2551 });
  expect(pageSize(book, 800)).toEqual({ width: 800, height: 1135 });
  const height = 4501;
  const strips = splitStrip(height, 1500);
  expect(strips.reduce((sum, s) => sum + s.height, 0)).toBe(height);
  expect(strips.at(-1)).toEqual({ y: 4500, height: 1 });
  expect(() => splitStrip(height, 0)).toThrow();
});
it('writes byte offsets for each PDF object across multiple pages', async () => {
  const bytes = new Uint8Array([255, 216, 1, 255, 217]);
  const pdf = comicPdf(newBook(), [bytes, bytes]);
  const raw = new TextDecoder('latin1').decode(await pdf.arrayBuffer());
  expect(raw).toContain('/Count 2');
  const offsets = [...raw.matchAll(/(\d{10}) 00000 n/g)];
  expect(offsets).toHaveLength(8);
  offsets.forEach((m, i) => expect(raw.slice(+m[1])).toMatch(new RegExp('^' + (i + 1) + ' 0 obj')));
});
it('rejects pages exceeding the 32 megapixel export cap and roundtrips offline projects with comic variations', async () => {
  const huge = { ...newBook(), width: 1000, height: 1000, dpi: 600 };
  await expect(
    exportPages(huge, {
      format: 'png',
      webWidth: 800,
      stripHeight: 1280,
      svg: () => '<svg/>',
    }),
  ).rejects.toThrow(/32 megapixel/i);

  const project = createDefaultProject('offline-hybrid-project', 'Offline Comic');
  project.strokes.push({
    id: 's1',
    groupId: project.activeGroupId,
    guideId: null,
    brushId: '3d-tube',
    material: createDefaultMaterial(),
    size: 0.08,
    points: [
      { position: [0, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 },
      { position: [1, 0.5, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 1 },
    ],
  });
  const pose = structuredClone(project);
  pose.environment.backgroundColor = '#1e293b';
  const panel = capturePanel(project.camera, 3);
  panel.image = 'data:image/png;base64,QQ==';
  panel.source = { kind: 'linked', variation: makeVariation(project, pose) };
  const book = newBook();
  book.pages[0].items.push(panel);
  project.comic = book;

  const store = new ProjectStore(`gurat-offline-task11-${Date.now()}`);
  await store.saveProject(project, null);
  const reopened = await store.loadProject(project.id);
  store.close();

  expect(reopened).not.toBeNull();
  expect(reopened!.strokes).toHaveLength(1);
  expect(reopened!.comic?.pages[0].items).toHaveLength(1);
  const savedPanel = reopened!.comic!.pages[0].items[0];
  expect(savedPanel.kind === 'Panel' && savedPanel.source?.kind).toBe('linked');
  expect(savedPanel.kind === 'Panel' && savedPanel.frame).toBe(3);
});
