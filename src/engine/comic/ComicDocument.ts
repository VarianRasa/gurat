import type { CameraProjection, CameraState } from '../core/types';
import type { GuratEngine } from '../core/GuratEngine';

type Point = [number, number];
type Bounds = { id: string; x: number; y: number; width: number; height: number };
export interface ComicPanel extends Bounds {
  source?: import('./SceneVariation').PanelSource;
  kind: 'Panel';
  frame: number;
  camera: CameraState;
  projection: CameraProjection;
  image: string;
  missing: boolean;
  frozen: boolean;
  polygon: Point[];
}
export type Decoration = Bounds & {
  kind: 'Text' | 'Balloon' | 'SFX' | 'Tone' | 'Speed lines' | 'Image';
  text: string;
  vertical: boolean;
  size: number;
};
export type Item = ComicPanel | Decoration;
export type ComicPage = { chapter: number; items: Item[] };
export type ComicDocument = {
  pages: ComicPage[];
  width: number;
  height: number;
  dpi: number;
  margin: number;
  bleed: number;
  rtl: boolean;
};

export function newBook(): ComicDocument {
  return {
    pages: [{ chapter: 1, items: [] }],
    width: 148,
    height: 210,
    dpi: 300,
    margin: 10,
    bleed: 3,
    rtl: true,
  };
}

export function capturePanel(
  camera: CameraState,
  frame: number,
  projection: CameraProjection = 'perspective',
): ComicPanel {
  return {
    id: crypto.randomUUID(),
    kind: 'Panel',
    frame,
    projection,
    camera: { ...camera, target: [...camera.target] },
    image: '',
    missing: false,
    frozen: false,
    x: 10,
    y: 10,
    width: 128,
    height: 90,
    polygon: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  };
}

export function renderPanel(
  engine: Pick<GuratEngine, 'setCurrentFrame' | 'followRemoteCamera' | 'exportImage'>,
  panel: ComicPanel,
  restore: ComicPanel,
  count: number,
  freeze = false,
): ComicPanel {
  if (panel.frozen) return panel;
  if (panel.frame >= count) return { ...panel, missing: true };
  try {
    engine.setCurrentFrame(panel.frame);
    engine.followRemoteCamera(panel.camera, panel.projection);
    const image = engine.exportImage({
      format: 'png',
      scale: freeze ? 4 : 1,
      transparentBackground: false,
      maxWidth: freeze ? 4096 : 1200,
    });
    if (!image || image === 'data:,') throw Error('Panel capture failed');
    return { ...panel, image, missing: false, frozen: freeze };
  } finally {
    engine.setCurrentFrame(restore.frame);
    engine.followRemoteCamera(restore.camera, restore.projection);
  }
}

export function splitPanel(
  panel: ComicPanel,
  direction: 'vertical' | 'horizontal' | 'diagonal',
): ComicPanel[] {
  // Clip twice against parallel lines in paper coordinates, keeping a 2 mm gutter.
  const axis = ([x, y]: Point) =>
    direction === 'vertical'
      ? x * panel.width
      : y * panel.height + (direction === 'diagonal' ? x * panel.width * 0.25 : 0);
  const values = panel.polygon.map(axis);
  if (Math.max(...values) - Math.min(...values) < 6) return [panel];
  const middle = (Math.min(...values) + Math.max(...values)) / 2;
  return [-1, 1].map((sign) => {
    const polygon: Point[] = [];
    panel.polygon.forEach((a, i, all) => {
      const b = all[(i + 1) % all.length];
      const u = (axis(a) - middle) * sign - 1,
        v = (axis(b) - middle) * sign - 1;
      if (u >= 0) polygon.push(a);
      if (u * v < 0) {
        const t = u / (u - v);
        polygon.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    });
    return { ...panel, polygon, id: crypto.randomUUID() };
  });
}

export function comicStore(id: string, book?: ComicDocument): Promise<ComicDocument> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gurat-comic', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('books');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('books', book ? 'readwrite' : 'readonly');
      db.close();
      const books = tx.objectStore('books');
      const read = book ? null : books.get(id);
      if (book) books.put(book, id);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(book ?? read?.result ?? newBook());
    };
  });
}
