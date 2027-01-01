import { expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import {
  capturePanel,
  renderPanel,
  splitPanel,
  comicStore,
  newBook,
} from '../../src/engine/comic/ComicDocument';
import type { CameraState } from '../../src/engine/core/types';

const camera: CameraState = { target: [1, 2, 3], distance: 3, fov: 60, azimuth: 1, polar: 1 };

it('copies the camera and pins the frame during timeline changes', () => {
  const panel = capturePanel(camera, 12);
  expect(panel.frame).toBe(12);
  expect(panel.camera.target).not.toBe(camera.target);
  const engine = {
    followRemoteCamera: vi.fn(),
    setCurrentFrame: vi.fn(),
    exportImage: vi.fn(() => 'data:image/png;base64,QQ=='),
  };
  const restore = capturePanel(camera, 4, 'orthographic');
  renderPanel(engine, panel, restore, 20);
  expect(engine.setCurrentFrame.mock.calls).toEqual([[12], [4]]);
  expect(engine.followRemoteCamera).toHaveBeenLastCalledWith(camera, 'orthographic');
  engine.exportImage.mockImplementation(() => {
    throw new Error('GPU');
  });
  expect(() => renderPanel(engine, panel, restore, 20)).toThrow('GPU');
  expect(engine.setCurrentFrame).toHaveBeenLastCalledWith(4);
  expect(renderPanel(engine, { ...panel, frozen: true, image: 'saved' }, restore, 2).image).toBe(
    'saved',
  );
  expect(renderPanel(engine, { ...panel, image: 'cached' }, restore, 2)).toMatchObject({
    missing: true,
    image: 'cached',
  });
  expect(engine.exportImage).toHaveBeenCalledTimes(2);
});

it('cuts inclined panels with a gutter and unique IDs', () => {
  const panel = capturePanel(camera, 0);
  const [a, b] = splitPanel(panel, 'diagonal');
  expect(a.id).not.toBe(b.id);
  expect(a.polygon).toHaveLength(4);
  expect(a.polygon[2][1]).not.toBe(a.polygon[3][1]);
  expect(b.camera).toEqual(a.camera);
  expect(splitPanel(a, 'vertical')).toHaveLength(2);
});

it('stores chapters locally per project', async () => {
  const book = newBook();
  book.pages[0].items.push(capturePanel(camera, 2));
  await comicStore('a', book);
  expect(await comicStore('a')).toEqual(book);
  expect((await comicStore('b')).pages[0].items).toEqual([]);
});
