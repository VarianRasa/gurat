import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ComicStudio } from '../../src/ui/components/ComicStudio';
import type { GuratEngine } from '../../src/engine/core/GuratEngine';
import { comicStore } from '../../src/engine/comic/ComicDocument';

it('composes panels and lettering on a local page, undoes removal, and opens a saved view', async () => {
  const id = crypto.randomUUID();
  const camera = { target: [1, 2, 3], distance: 2, fov: 60, polar: 1, azimuth: 1 };
  const engine = {
    getSnapshot: () => ({
      projectId: id,
      animation: { currentFrame: 5, frameCount: 10 },
      bookmarks: [],
    }),
    serializeProject: () => ({ camera }),
    setComicDocument: vi.fn(),
    pauseAnimation: vi.fn(),
    pauseBookmarks: vi.fn(),
    followRemoteCamera: vi.fn(),
    setCurrentFrame: vi.fn(),
    exportImage: () => 'data:image/png;base64,QQ==',
  } as unknown as GuratEngine;
  const close = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const view = render(<ComicStudio engine={engine} onClose={close} />);
  await screen.findByText('On this device');
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('Add panel');
  click('Split diagonal');
  click('Freeze');
  click('Make live');
  click('Balloon');
  fireEvent.change(screen.getByLabelText('Lettering'), { target: { value: 'Hi!' } });
  click('Set vertical');
  click('Remove Balloon');
  click('Undo');
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved on this device'));
  const [a, b, c] = (await comicStore(id)).pages[0].items;
  expect(a.kind).toBe('Panel');
  expect(b.kind).toBe('Panel');
  expect(c).toMatchObject({ kind: 'Balloon', text: 'Hi!', vertical: true });
  fireEvent.change(screen.getByLabelText('Page objects'), { target: { value: a.id } });
  click('Open view');
  expect(engine.setCurrentFrame).toHaveBeenLastCalledWith(5);
  expect(close).toHaveBeenCalledOnce();
  view.unmount();
});
