import { describe, expect, it } from 'vitest';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type GroupData,
  type StrokeData,
} from '../../src/engine/core/types';
import {
  createSyntheticPsdBuffer,
  encodeRgbaToPngBytes,
  exportOpenRasterOra,
  exportSceneToSvg,
  importOpenRasterOra,
  importPsdDocument,
  importSvgDocument,
  readPngDimensions,
} from '../../src/storage/ArtworkInterop';
import { crc32, createZipArchive, listZipEntries } from '../../src/storage/ZipArchive';

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function adler32Check(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * Pure-TS PNG decoder for test assertions.
 * Verifies PNG signature, chunk CRC-32 checksums, zlib header, stored DEFLATE
 * LEN/NLEN complements, Adler-32 checksum, and returns exact decoded RGBA pixels.
 */
function decodePngDataUrlToRgba(dataUrl: string): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const prefix = 'data:image/png;base64,';
  expect(dataUrl.startsWith(prefix)).toBe(true);
  const bytes = base64ToBytes(dataUrl.slice(prefix.length));
  const dims = readPngDimensions(bytes);
  expect(dims).not.toBeNull();
  const { width, height } = dims!;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idatParts: Uint8Array[] = [];
  let pos = 8;
  while (pos + 12 <= bytes.byteLength) {
    const length = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    const expectedCrc = view.getUint32(dataEnd, false);
    expect(crc32(bytes.subarray(pos + 4, dataEnd))).toBe(expectedCrc);
    if (type === 'IDAT') {
      idatParts.push(bytes.subarray(dataStart, dataEnd));
    }
    pos = dataEnd + 4;
    if (type === 'IEND') break;
  }

  let totalZlib = 0;
  for (const part of idatParts) totalZlib += part.byteLength;
  const zlibBytes = new Uint8Array(totalZlib);
  let zOff = 0;
  for (const part of idatParts) {
    zlibBytes.set(part, zOff);
    zOff += part.byteLength;
  }

  // Validate zlib header checksum: (CMF * 256 + FLG) % 31 === 0
  expect((zlibBytes[0] * 256 + zlibBytes[1]) % 31).toBe(0);
  const zlibView = new DataView(zlibBytes.buffer, zlibBytes.byteOffset, zlibBytes.byteLength);

  const rawChunks: Uint8Array[] = [];
  let zPos = 2;
  let isFinal = false;
  while (!isFinal && zPos + 5 <= zlibBytes.byteLength - 4) {
    const bHeader = zlibBytes[zPos++];
    isFinal = (bHeader & 1) === 1;
    expect((bHeader >>> 1) & 3).toBe(0); // BTYPE = 00 (stored)
    const len = zlibView.getUint16(zPos, true);
    const nlen = zlibView.getUint16(zPos + 2, true);
    expect((len ^ nlen) & 0xffff).toBe(0xffff);
    zPos += 4;
    rawChunks.push(zlibBytes.subarray(zPos, zPos + len));
    zPos += len;
  }

  let totalRaw = 0;
  for (const c of rawChunks) totalRaw += c.byteLength;
  const inflated = new Uint8Array(totalRaw);
  let rOff = 0;
  for (const c of rawChunks) {
    inflated.set(c, rOff);
    rOff += c.byteLength;
  }

  const storedAdler = zlibView.getUint32(zPos, false);
  expect(adler32Check(inflated)).toBe(storedAdler);

  const rowStride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filterByte = inflated[y * (1 + rowStride)];
    expect(filterByte).toBe(0);
    rgba.set(
      inflated.subarray(y * (1 + rowStride) + 1, (y + 1) * (1 + rowStride)),
      y * rowStride,
    );
  }
  return { width, height, rgba };
}

function makeSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

function makePatternRgba(width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Mix constant runs (tests PackBits RLE repeat runs) with varying pixels (tests literals)
      if (y % 2 === 0) {
        out[idx] = x < width / 2 ? 220 : 40;
        out[idx + 1] = 128;
        out[idx + 2] = 64;
        out[idx + 3] = 255;
      } else {
        out[idx] = (x * 37 + y * 13) & 0xff;
        out[idx + 1] = (x * 19 + 50) & 0xff;
        out[idx + 2] = (x * 7 + y * 29) & 0xff;
        out[idx + 3] = x === 0 ? 120 : 240;
      }
    }
  }
  return out;
}

describe('ArtworkInterop - OpenRaster (.ora)', () => {
  it('roundtrips multi-layer .ora preserving metadata, blend modes, visibility, offsets, and pixels', async () => {
    const topRgba = makeSolidRgba(4, 3, 255, 20, 40, 220);
    const midRgba = makeSolidRgba(6, 5, 10, 180, 250, 160);
    const baseRgba = makeSolidRgba(8, 6, 240, 235, 225, 255);

    const topPng = encodeRgbaToPngBytes(4, 3, topRgba);
    const midPng = encodeRgbaToPngBytes(6, 5, midRgba);
    const basePng = encodeRgbaToPngBytes(8, 6, baseRgba);

    const oraBytes = exportOpenRasterOra({
      width: 8,
      height: 6,
      layers: [
        {
          name: 'Ink & Shadow',
          pngBytes: topPng,
          opacity: 0.85,
          visible: true,
          blendMode: 'multiply',
          x: 2,
          y: 1,
        },
        {
          name: 'Glow Pass',
          pngBytes: midPng,
          opacity: 0.6,
          visible: false,
          blendMode: 'screen',
          x: 1,
          y: 0,
        },
        {
          name: 'Base Paper',
          pngBytes: basePng,
          opacity: 1,
          visible: true,
          blendMode: 'normal',
          x: 0,
          y: 0,
        },
      ],
      mergedPngBytes: basePng,
    });

    // Verify OpenRaster ZIP spec compliance: mimetype must be entry 0 and uncompressed
    const listing = listZipEntries(oraBytes);
    expect(listing.ok).toBe(true);
    if (!listing.ok) return;
    expect(listing.entries[0].name).toBe('mimetype');
    expect(listing.entries[0].compressionMethod).toBe(0);
    expect(listing.entries.map((e) => e.name)).toContain('stack.xml');
    expect(listing.entries.map((e) => e.name)).toContain('mergedimage.png');
    expect(listing.entries.map((e) => e.name)).toContain('Thumbnails/thumbnail.png');

    const imported = await importOpenRasterOra('studio/hero-illustration.ora', oraBytes);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.format).toBe('openraster-ora');
    expect(imported.documentName).toBe('hero-illustration');
    expect(imported.width).toBe(8);
    expect(imported.height).toBe(6);
    expect(imported.warnings).toEqual([]);
    expect(imported.layers).toHaveLength(3);

    expect(imported.layers[0]).toMatchObject({
      name: 'Ink & Shadow',
      visible: true,
      blendMode: 'multiply',
      x: 2,
      y: 1,
      width: 4,
      height: 3,
    });
    expect(imported.layers[0].opacity).toBeCloseTo(0.85, 3);

    expect(imported.layers[1]).toMatchObject({
      name: 'Glow Pass',
      visible: false,
      blendMode: 'screen',
      x: 1,
      y: 0,
      width: 6,
      height: 5,
    });
    expect(imported.layers[1].opacity).toBeCloseTo(0.6, 3);

    expect(imported.layers[2]).toMatchObject({
      name: 'Base Paper',
      opacity: 1,
      visible: true,
      blendMode: 'normal',
      x: 0,
      y: 0,
      width: 8,
      height: 6,
    });

    const decodedTop = decodePngDataUrlToRgba(imported.layers[0].dataUrl);
    expect(decodedTop.width).toBe(4);
    expect(decodedTop.height).toBe(3);
    expect(Array.from(decodedTop.rgba)).toEqual(Array.from(topRgba));
  });

  it('falls back to mergedimage.png when stack.xml has no layers', async () => {
    const mergedRgba = makeSolidRgba(5, 4, 33, 66, 99, 255);
    const mergedPng = encodeRgbaToPngBytes(5, 4, mergedRgba);
    const archive = createZipArchive([
      { name: 'mimetype', data: 'image/openraster' },
      {
        name: 'stack.xml',
        data: '<?xml version="1.0"?><image version="0.0.3" w="5" h="4"><stack></stack></image>',
      },
      { name: 'mergedimage.png', data: mergedPng },
    ]);

    const imported = await importOpenRasterOra('flat.ora', archive);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.layers).toHaveLength(1);
    expect(imported.layers[0].name).toBe('Merged Image');
    expect(imported.warnings.some((w) => w.includes('mergedimage.png'))).toBe(true);
    const decoded = decodePngDataUrlToRgba(imported.layers[0].dataUrl);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(mergedRgba));
  });

  it('rejects non-ZIP corrupt input honestly', async () => {
    const result = await importOpenRasterOra('broken.ora', new Uint8Array([1, 2, 3, 4, 5]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.toLowerCase()).toContain('zip');
  });
});

describe('ArtworkInterop - Photoshop / CSP / Procreate (.psd)', () => {
  it('decodes multi-layer raw (compression=0) PSD with visibility, opacity, blend modes, and skips 0x0 layers', () => {
    const topRgba = makeSolidRgba(4, 4, 15, 90, 210, 200);
    const hiddenRgba = makeSolidRgba(6, 4, 240, 120, 30, 255);

    const psdBytes = createSyntheticPsdBuffer({
      width: 8,
      height: 6,
      layers: [
        {
          name: 'Multiply Ink',
          x: 2,
          y: 1,
          width: 4,
          height: 4,
          rgba: topRgba,
          opacity: 191 / 255,
          visible: true,
          blendMode: 'multiply',
          compression: 0,
        },
        {
          name: 'Empty Adjustment',
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          rgba: new Uint8Array(0),
          opacity: 1,
          visible: true,
          blendMode: 'normal',
          compression: 0,
        },
        {
          name: 'Hidden Underdrawing',
          x: 0,
          y: 2,
          width: 6,
          height: 4,
          rgba: hiddenRgba,
          opacity: 102 / 255,
          visible: false,
          blendMode: 'screen',
          compression: 0,
        },
      ],
    });

    const result = importPsdDocument('scene-raw.psd', psdBytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.format).toBe('photoshop-psd');
    expect(result.documentName).toBe('scene-raw');
    expect(result.width).toBe(8);
    expect(result.height).toBe(6);
    expect(result.layers).toHaveLength(2);
    expect(result.warnings.some((w) => w.includes('0x0'))).toBe(true);

    expect(result.layers[0]).toMatchObject({
      name: 'Multiply Ink',
      visible: true,
      blendMode: 'multiply',
      x: 2,
      y: 1,
      width: 4,
      height: 4,
    });
    expect(result.layers[0].opacity).toBeCloseTo(191 / 255, 4);

    expect(result.layers[1]).toMatchObject({
      name: 'Hidden Underdrawing',
      visible: false,
      blendMode: 'screen',
      x: 0,
      y: 2,
      width: 6,
      height: 4,
    });
    expect(result.layers[1].opacity).toBeCloseTo(102 / 255, 4);

    const decoded0 = decodePngDataUrlToRgba(result.layers[0].dataUrl);
    expect(Array.from(decoded0.rgba)).toEqual(Array.from(topRgba));

    const decoded1 = decodePngDataUrlToRgba(result.layers[1].dataUrl);
    expect(Array.from(decoded1.rgba)).toEqual(Array.from(hiddenRgba));
  });

  it('decodes multi-layer PackBits RLE (compression=1) PSD with exact RGBA pixels and negative layer count', () => {
    const patternRgba = makePatternRgba(12, 8);
    const hiddenPatternRgba = makePatternRgba(8, 6);

    const psdBytes = createSyntheticPsdBuffer({
      width: 12,
      height: 8,
      negativeLayerCount: true,
      layers: [
        {
          name: 'RLE Foreground',
          x: 0,
          y: 0,
          width: 12,
          height: 8,
          rgba: patternRgba,
          opacity: 204 / 255,
          visible: true,
          blendMode: 'screen',
          compression: 1,
        },
        {
          name: 'RLE Hidden Ref',
          x: 2,
          y: 1,
          width: 8,
          height: 6,
          rgba: hiddenPatternRgba,
          opacity: 128 / 255,
          visible: false,
          blendMode: 'multiply',
          compression: 1,
        },
      ],
    });

    const result = importPsdDocument('procreate-export.psd', psdBytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.layers).toHaveLength(2);
    expect(result.layers[0].name).toBe('RLE Foreground');
    expect(result.layers[0].visible).toBe(true);
    expect(result.layers[0].blendMode).toBe('screen');
    expect(result.layers[0].opacity).toBeCloseTo(204 / 255, 4);

    expect(result.layers[1].name).toBe('RLE Hidden Ref');
    expect(result.layers[1].visible).toBe(false);
    expect(result.layers[1].blendMode).toBe('multiply');
    expect(result.layers[1].opacity).toBeCloseTo(128 / 255, 4);

    const decodedTop = decodePngDataUrlToRgba(result.layers[0].dataUrl);
    expect(Array.from(decodedTop.rgba)).toEqual(Array.from(patternRgba));

    const decodedBottom = decodePngDataUrlToRgba(result.layers[1].dataUrl);
    expect(Array.from(decodedBottom.rgba)).toEqual(Array.from(hiddenPatternRgba));
  });

  it('decodes 8-bit Grayscale PSD layers accurately', () => {
    const grayRgba = new Uint8Array(4 * 2 * 4);
    for (let i = 0; i < 8; i++) {
      const shade = i * 32;
      grayRgba[i * 4] = shade;
      grayRgba[i * 4 + 1] = shade;
      grayRgba[i * 4 + 2] = shade;
      grayRgba[i * 4 + 3] = 255;
    }

    const psdBytes = createSyntheticPsdBuffer({
      width: 4,
      height: 2,
      colorMode: 1,
      layers: [
        {
          name: 'Graphite Wash',
          width: 4,
          height: 2,
          rgba: grayRgba,
          compression: 1,
        },
      ],
    });

    const result = importPsdDocument('manga-tone.psd', psdBytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.layers).toHaveLength(1);
    const decoded = decodePngDataUrlToRgba(result.layers[0].dataUrl);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(grayRgba));
  });

  it('falls back to merged composite for flattened PSDs (both raw and PackBits RLE)', () => {
    const compositeRgba = makePatternRgba(10, 6);

    for (const compression of [0, 1] as const) {
      const psdBytes = createSyntheticPsdBuffer({
        width: 10,
        height: 6,
        layers: [],
        mergedRgba: compositeRgba,
        mergedCompression: compression,
      });

      const result = importPsdDocument(`flattened-${compression}.psd`, psdBytes);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;

      expect(result.layers).toHaveLength(1);
      expect(result.layers[0].name).toBe('Merged Composite');
      expect(result.warnings.some((w) => w.toLowerCase().includes('merged composite'))).toBe(true);

      const decoded = decodePngDataUrlToRgba(result.layers[0].dataUrl);
      expect(Array.from(decoded.rgba)).toEqual(Array.from(compositeRgba));
    }
  });

  it('rejects corrupt, PSB v2, CMYK, and 16-bit PSD files with clear honest errors', () => {
    const corrupt = importPsdDocument('bad.psd', new Uint8Array(32));
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) {
      expect(corrupt.error).toContain('8BPS');
    }

    const psb = importPsdDocument(
      'huge.psb',
      createSyntheticPsdBuffer({ width: 4, height: 4, version: 2 }),
    );
    expect(psb.ok).toBe(false);
    if (!psb.ok) {
      expect(psb.error.toLowerCase()).toContain('psb');
    }

    const cmyk = importPsdDocument(
      'print-cmyk.psd',
      createSyntheticPsdBuffer({ width: 4, height: 4, colorMode: 4 }),
    );
    expect(cmyk.ok).toBe(false);
    if (!cmyk.ok) {
      expect(cmyk.error).toContain('CMYK');
    }

    const depth16 = importPsdDocument(
      'hdr-16bit.psd',
      createSyntheticPsdBuffer({ width: 4, height: 4, depth: 16 }),
    );
    expect(depth16.ok).toBe(false);
    if (!depth16.ok) {
      expect(depth16.error).toContain('16-bit');
    }
  });
});

describe('ArtworkInterop - SVG Export & Safe Import', () => {
  it('exports groups, fills, and strokes to valid SVG and roundtrips through importSvgDocument', () => {
    const groups: GroupData[] = [
      {
        id: 'grp_ink',
        name: 'Ink & <Lines>',
        color: '#1e293b',
        visible: true,
        locked: false,
        parentId: null,
        opacity: 0.9,
        isReference: false,
      },
      {
        id: 'grp_hidden',
        name: 'Hidden Notes',
        color: '#ef4444',
        visible: false,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
    ];

    const fills: FillPolygonData[] = [
      {
        id: 'fill_1',
        groupId: 'grp_ink',
        guideId: null,
        canvasId: null,
        canvasLayerId: null,
        planeOrigin: [0, 0, 0],
        planeNormal: [0, 0, 1],
        planeTangent: [1, 0, 0],
        contour: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
        material: {
          ...createDefaultMaterial(),
          color: '#3b82f6',
          opacity: 0.5,
        },
      },
    ];

    const strokes: StrokeData[] = [
      {
        id: 'stroke_1',
        groupId: 'grp_ink',
        guideId: null,
        brushId: 'ink-pen',
        size: 3,
        material: {
          ...createDefaultMaterial(),
          color: '#111827',
          opacity: 0.8,
        },
        points: [
          { position: [-2, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 },
          { position: [0, 1, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0.5 },
          { position: [2, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 1 },
        ],
      },
      {
        id: 'stroke_hidden',
        groupId: 'grp_hidden',
        guideId: null,
        brushId: 'ink-pen',
        size: 2,
        material: {
          ...createDefaultMaterial(),
          color: '#ef4444',
          opacity: 1,
        },
        points: [
          { position: [-1, -1, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 },
          { position: [1, 1, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 1 },
        ],
      },
    ];

    const svg = exportSceneToSvg({
      width: 400,
      height: 200,
      backgroundColor: '#ffffff',
      transparentBackground: true,
      groups,
      strokes,
      fills,
      projectPoint: ([x, y]) => ({
        x: 200 + x * 50,
        y: 100 - y * 50,
        visible: true,
        scale: 1.5,
      }),
    });

    expect(svg).toContain('id="group-grp_ink"');
    expect(svg).toContain('data-name="Ink &amp; &lt;Lines&gt;"');
    expect(svg).not.toContain('grp_hidden');
    expect(svg).toContain('<polygon');
    expect(svg).toContain('<path');
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('stroke-linejoin="round"');

    const imported = importSvgDocument(svg);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.width).toBe(400);
    expect(imported.height).toBe(200);
    expect(imported.polylines).toHaveLength(2);

    const fillPoly = imported.polylines[0];
    expect(fillPoly.closed).toBe(true);
    expect(fillPoly.color).toBe('#3b82f6');
    expect(fillPoly.opacity).toBeCloseTo(0.45, 2); // 0.9 group * 0.5 fill

    const strokePoly = imported.polylines[1];
    expect(strokePoly.closed).toBe(false);
    expect(strokePoly.color).toBe('#111827');
    expect(strokePoly.width).toBeCloseTo(4.5, 2); // 3 * 1.5 scale
    expect(strokePoly.opacity).toBeCloseTo(0.72, 2); // 0.9 group * 0.8 stroke

    for (const poly of imported.polylines) {
      for (const [nx, ny] of poly.points) {
        expect(nx).toBeGreaterThanOrEqual(-1.001);
        expect(nx).toBeLessThanOrEqual(1.001);
        expect(ny).toBeGreaterThanOrEqual(-1.001);
        expect(ny).toBeLessThanOrEqual(1.001);
      }
    }
  });

  it('parses SVG path commands (M/L/H/V/C/Q/Z), basic primitives, colors, inherited styles, and strips scripts safely', () => {
    const svgText = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
        <script>window.__xss = true; alert("bad");</script>
        <style>.unused { fill: red; }</style>
        <g stroke="rgb(255, 16, 32)" stroke-width="4" opacity="0.5">
          <path d="M 10 10 L 50 10 H 80 V 40 C 80 70 120 70 120 40 Q 150 10 180 40 Z" />
        </g>
        <rect x="20" y="20" width="40" height="30" stroke="#0f8" stroke-width="2.5" fill="none" />
        <circle cx="100" cy="50" r="20" stroke="none" fill="crimson" opacity="0.75" />
        <polyline points="10,80 50,90 90,80" style="stroke: #123456; stroke-width: 6;" />
        <line x1="0" y1="0" x2="200" y2="100" stroke="none" fill="none" />
      </svg>
    `;

    const result = importSvgDocument(svgText);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.width).toBe(200);
    expect(result.height).toBe(100);
    expect(result.warnings.some((w) => w.includes('<script>'))).toBe(true);
    expect(result.polylines).toHaveLength(5);

    // 1. Path with M/L/H/V/C/Q/Z inheriting group stroke, width, and opacity
    const pathPoly = result.polylines[0];
    expect(pathPoly.closed).toBe(true);
    expect(pathPoly.color).toBe('#ff1020');
    expect(pathPoly.width).toBe(4);
    expect(pathPoly.opacity).toBeCloseTo(0.5, 4);
    // Must include sampled bezier points (1 start + 3 lines + 12 cubic + 12 quad + closing)
    expect(pathPoly.points.length).toBeGreaterThan(20);

    // 2. Rect with #rgb shorthand color
    const rectPoly = result.polylines[1];
    expect(rectPoly.closed).toBe(true);
    expect(rectPoly.color).toBe('#00ff88');
    expect(rectPoly.width).toBe(2.5);
    expect(rectPoly.points).toHaveLength(5);

    // 3. Circle with stroke="none" falling back to named fill "crimson"
    const circlePoly = result.polylines[2];
    expect(circlePoly.closed).toBe(true);
    expect(circlePoly.color).toBe('#dc143c');
    expect(circlePoly.opacity).toBeCloseTo(0.75, 4);
    expect(circlePoly.points.length).toBeGreaterThanOrEqual(17);

    // 4. Polyline with inline style attribute
    const polyLine = result.polylines[3];
    expect(polyLine.closed).toBe(false);
    expect(polyLine.color).toBe('#123456');
    expect(polyLine.width).toBe(6);
    expect(polyLine.points).toHaveLength(3);

    // 5. Line with stroke="none" and fill="none" falling back to #1e293b
    const linePoly = result.polylines[4];
    expect(linePoly.closed).toBe(false);
    expect(linePoly.color).toBe('#1e293b');
    expect(linePoly.points).toHaveLength(2);
    // (0,0) -> (-1, 0.5) and (200,100) -> (1, -0.5) for 200x100 aspect-preserving viewBox
    expect(linePoly.points[0][0]).toBeCloseTo(-1, 4);
    expect(linePoly.points[0][1]).toBeCloseTo(0.5, 4);
    expect(linePoly.points[1][0]).toBeCloseTo(1, 4);
    expect(linePoly.points[1][1]).toBeCloseTo(-0.5, 4);
  });

  it('rejects non-SVG documents and oversized SVG inputs', () => {
    const invalid = importSvgDocument('<html><body>Not SVG</body></html>');
    expect(invalid.ok).toBe(false);

    const huge = `<svg viewBox="0 0 10 10">${' '.repeat(5 * 1024 * 1024 + 100)}</svg>`;
    const tooLarge = importSvgDocument(huge);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.error).toContain('5 MB');
    }
  });
});
