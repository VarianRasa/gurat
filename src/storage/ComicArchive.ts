import type { ComicDocument, Item } from '../engine/comic/ComicDocument';
import { validPanelSource } from '../engine/comic/SceneVariation';

function mapImages(book: ComicDocument, convert: (s: string) => string): ComicDocument {
  return {
    ...book,
    pages: book.pages.map((page) => ({
      ...page,
      items: page.items.map((item): Item => {
        if (item.kind === 'Panel') return { ...item, image: convert(item.image) };
        if (item.kind === 'Image') return { ...item, text: convert(item.text) };
        return item;
      }),
    })),
  };
}

export function archiveComic(book: ComicDocument) {
  const ids = new Map<string, number>();
  const packed = mapImages(book, (image) => {
    if (!ids.has(image)) ids.set(image, ids.size);
    return String(ids.get(image));
  });
  return { ...packed, assets: [...ids.keys()] };
}

const finite = (value: number) => Number.isFinite(value) && Math.abs(value) <= 100000;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid comic data');
}

export function unpackComic(raw: unknown): ComicDocument {
  const doc = raw as ComicDocument & { assets: string[] };
  const { assets, ...book } = doc;
  check(Array.isArray(assets) && assets.length <= 10000);
  let bytes = 0;
  for (const image of assets) {
    check(
      typeof image === 'string' &&
        image.length <= 32000000 &&
        /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(image),
    );
    bytes += image.length;
    check(bytes <= 128000000);
  }
  check(Array.isArray(book.pages) && book.pages.length > 0 && book.pages.length <= 2000);
  check(
    [book.width, book.height, book.dpi, book.margin, book.bleed].every(
      (n) => finite(n) && n >= 0 && n <= 2000,
    ),
  );
  check(book.dpi >= 72 && book.width >= 40 && book.height >= 40 && typeof book.rtl === 'boolean');
  const ids = new Set<string>();
  for (const page of book.pages) {
    check(Number.isSafeInteger(page.chapter) && page.chapter > 0 && Array.isArray(page.items));
    for (const item of page.items) {
      check(
        ids.size < 30000 &&
          typeof item.id === 'string' &&
          /^[a-zA-Z0-9_-]{1,128}$/.test(item.id) &&
          !ids.has(item.id),
      );
      ids.add(item.id);
      check(
        [item.x, item.y, item.width, item.height].every(finite) &&
          item.width > 0 &&
          item.height > 0,
      );
      if (item.kind === 'Panel') {
        if (item.source !== undefined) check(validPanelSource(item.source));
        check(typeof item.frozen === 'boolean' && typeof item.missing === 'boolean');
        check(Number.isSafeInteger(item.frame) && item.frame >= 0);
        check(item.projection === 'perspective' || item.projection === 'orthographic');
        check(
          Array.isArray(item.polygon) && item.polygon.length >= 3 && item.polygon.length <= 256,
        );
        check(item.polygon.every((p) => Array.isArray(p) && p.length === 2 && p.every(finite)));
        const c = item.camera;
        check(Array.isArray(c.target) && c.target.length === 3 && c.target.every(finite));
        check(
          [c.azimuth, c.polar, c.distance, c.fov].every(finite) &&
            c.distance > 0 &&
            c.fov > 0 &&
            c.fov < 180,
        );
      } else {
        check(['Balloon', 'Text', 'Image', 'Tone', 'Speed lines', 'SFX'].includes(item.kind));
        check(
          typeof item.text === 'string' &&
            item.text.length < 100000 &&
            typeof item.vertical === 'boolean' &&
            finite(item.size),
        );
      }
    }
  }
  return mapImages(book, (ref) => {
    check(typeof ref === 'string' && /^\d{1,6}$/.test(ref) && Number(ref) < assets.length);
    return assets[Number(ref)];
  });
}
