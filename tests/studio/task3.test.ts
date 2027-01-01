import { expect, it } from 'vitest';
import { createDefaultProject } from '../../src/engine/core/types';
import { capturePanel, newBook } from '../../src/engine/comic/ComicDocument';
import { serializeGuratProject, deserializeGuratProject } from '../../src/storage/GuratSerializer';
it('stores repeated comic assets once and checks missing references before hydration', () => {
  const project = createDefaultProject('example');
  const comic = newBook();
  const panel = capturePanel(project.camera, 1);
  panel.image = 'data:image/png;base64,QUJD';
  comic.pages[0].items.push(panel, { ...panel, id: 'second' });
  const json = serializeGuratProject({ ...project, comic });
  expect(json.split(panel.image)).toHaveLength(2);
  const result = deserializeGuratProject(json);
  expect(result.ok && result.project.comic).toEqual(comic);
  const doc = JSON.parse(json);
  doc.comic.assets = [];
  expect(deserializeGuratProject(JSON.stringify(doc)).ok).toBe(false);
});
it('rejects unsafe image references and malformed panels', () => {
  const project = createDefaultProject('example');
  const doc = JSON.parse(serializeGuratProject({ ...project, comic: newBook() }));
  doc.comic.pages[0].items.push({ kind: 'Image', text: 'https://example.org' });
  expect(deserializeGuratProject(JSON.stringify(doc)).ok).toBe(false);
});
