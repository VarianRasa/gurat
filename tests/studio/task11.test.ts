import { expect, it } from 'vitest';
import { pageSize, splitStrip, comicPdf } from '../../src/engine/comic/ComicExport';
import { newBook } from '../../src/engine/comic/ComicDocument';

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
