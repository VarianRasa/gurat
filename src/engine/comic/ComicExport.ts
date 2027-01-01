import type { ComicDocument, ComicPage } from './ComicDocument';

export function pageSize(book: ComicDocument, webWidth?: number) {
  const bleed = webWidth ? 0 : book.bleed * 2;
  const scale = webWidth ? webWidth / book.width : book.dpi / 25.4;
  return {
    width: Math.round((book.width + bleed) * scale),
    height: Math.round((book.height + bleed) * scale),
  };
}

export function splitStrip(height: number, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(height) || height < 1)
    throw Error('Invalid strip dimensions');
  const strips = [];
  for (let y = 0; y < height; y += limit) strips.push({ y, height: Math.min(limit, height - y) });
  return strips;
}

// All PDF syntax is ASCII. Count compressed JPEG bytes separately for the xref table.
export function comicPdf(book: ComicDocument, images: Uint8Array[]) {
  const parts: BlobPart[] = [];
  const offsets: number[] = [];
  let length = 0;
  function append(data: string | Uint8Array) {
    parts.push(typeof data === 'string' ? data : data.slice());
    length += data.length;
  }
  function object(body: string, data?: Uint8Array | string) {
    offsets.push(length);
    append(
      offsets.length + ' 0 obj\n<< ' + body + (data ? ' /Length ' + data.length : '') + ' >>\n',
    );
    if (data) {
      append('stream\n');
      append(data);
      append('\nendstream\n');
    }
    append('endobj\n');
  }
  const w = ((book.width + 2 * book.bleed) * 72) / 25.4,
    h = ((book.height + 2 * book.bleed) * 72) / 25.4;
  const size = pageSize(book);
  append('%PDF-1.4\n');
  object(
    '/Type /Catalog /Pages 2 0 R /ViewerPreferences << /Direction ' +
      (book.rtl ? '/R2L' : '/L2R') +
      ' >>',
  );
  object(
    '/Type /Pages /Count ' +
      images.length +
      ' /Kids [' +
      images.map((_, i) => 3 + i * 3 + ' 0 R').join(' ') +
      ']',
  );
  images.forEach((image, i) => {
    const id = 3 + i * 3;
    object(
      '/Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
        w +
        ' ' +
        h +
        '] /Contents ' +
        (id + 1) +
        ' 0 R /Resources << /XObject << /Art ' +
        (id + 2) +
        ' 0 R >> >>',
    );
    object('', 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Art Do Q');
    object(
      '/Type /XObject /Subtype /Image /Width ' +
        size.width +
        ' /Height ' +
        size.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
      image,
    );
  });
  const start = length;
  append('xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n');
  for (const n of offsets) append(String(n).padStart(10, '0') + ' 00000 n \n');
  append(
    'trailer\n<< /Size ' +
      (offsets.length + 1) +
      ' /Root 1 0 R >>\nstartxref\n' +
      start +
      '\n%%EOF',
  );
  return new Blob(parts, { type: 'application/pdf' });
}

export type ComicFormat = 'pdf' | 'png' | 'jpeg' | 'webtoon';
interface ExportOptions {
  format: ComicFormat;
  webWidth: number;
  stripHeight: number;
  svg: (page: ComicPage, width: number, height: number, bleed: number) => string;
}

export async function exportPages(book: ComicDocument, options: ExportOptions): Promise<Blob[]> {
  const web = options.format === 'webtoon';
  const { width, height } = pageSize(book, web ? options.webWidth : undefined);
  if (!(width > 0 && height > 0) || width > 16384 || height > 16384 || width * height > 32000000)
    throw Error('Reduce paper dimensions or DPI to fit a 32 megapixel page.');
  const output: Blob[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Cannot create export canvas.');
  const mime = options.format === 'pdf' || options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  for (const page of book.pages) {
    const svg = options.svg(page, width, height, web ? 0 : book.bleed);
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      await image.decode();
      for (const strip of splitStrip(height, web ? options.stripHeight : height)) {
        canvas.height = strip.height;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, strip.height);
        ctx.drawImage(image, 0, -strip.y, width, height);
        output.push(
          await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(
              (blob) => (blob ? resolve(blob) : reject(Error('Could not encode page.'))),
              mime,
              0.96,
            ),
          ),
        );
      }
    } finally {
      URL.revokeObjectURL(image.src);
    }
  }
  canvas.width = 0;
  if (options.format !== 'pdf') return output;
  const images = [];
  for (const blob of output) images.push(new Uint8Array(await blob.arrayBuffer()));
  return [comicPdf(book, images)];
}
