// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  apply3DConversionMode,
  importExternalBrushBuffer,
  importExternalBrushFile,
  MAX_IMPORT_BATCH,
  MAX_IMPORT_FILE_BYTES,
  MAX_ZIP_ENTRY_BYTES,
} from '../../src/storage/ExternalBrushImporter';
import {
  parseCustomBrushDefinition,
  serializeBrushFile,
} from '../../src/storage/BrushSerializer';
import { ProjectStore } from '../../src/storage/ProjectStore';

const utf8Encoder = new TextEncoder();

class ByteBuilder {
  private readonly chunks: Uint8Array[] = [];

  get length(): number {
    return this.chunks.reduce((sum, c) => sum + c.length, 0);
  }

  pushBytes(bytes: Uint8Array | number[]): this {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }

  pushAscii(text: string): this {
    const buf = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) buf[i] = text.charCodeAt(i);
    return this.pushBytes(buf);
  }

  pushUtf8(text: string): this {
    return this.pushBytes(utf8Encoder.encode(text));
  }

  pushU8(v: number): this {
    return this.pushBytes([v & 0xff]);
  }

  pushU16BE(v: number): this {
    return this.pushBytes([(v >>> 8) & 0xff, v & 0xff]);
  }

  pushU16LE(v: number): this {
    return this.pushBytes([v & 0xff, (v >>> 8) & 0xff]);
  }

  pushI32BE(v: number): this {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setInt32(0, v, false);
    return this.pushBytes(buf);
  }

  pushU32BE(v: number): this {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, v >>> 0, false);
    return this.pushBytes(buf);
  }

  pushU32LE(v: number): this {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, v >>> 0, true);
    return this.pushBytes(buf);
  }

  pushZeros(count: number): this {
    return this.pushBytes(new Uint8Array(count));
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.length);
    let pos = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    return out;
  }

  toArrayBuffer(): ArrayBuffer {
    const u8 = this.toUint8Array();
    const buf = new ArrayBuffer(u8.byteLength);
    new Uint8Array(buf).set(u8);
    return buf;
  }
}

function packBitsEncodeRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < row.length) {
    let runLen = 1;
    while (i + runLen < row.length && row[i + runLen] === row[i] && runLen < 128) {
      runLen++;
    }
    if (runLen >= 3) {
      out.push((257 - runLen) & 0xff, row[i]);
      i += runLen;
    } else {
      const start = i;
      while (i < row.length && i - start < 128) {
        let ahead = 1;
        while (i + ahead < row.length && row[i + ahead] === row[i] && ahead < 3) {
          ahead++;
        }
        if (ahead >= 3) break;
        i++;
      }
      const litLen = i - start;
      out.push(litLen - 1);
      for (let j = start; j < i; j++) out.push(row[j]);
    }
  }
  return new Uint8Array(out);
}

function buildGbrV2(
  name: string,
  width: number,
  height: number,
  bpp: 1 | 4,
  pixels: Uint8Array,
  spacing = 25,
): ArrayBuffer {
  const nameBytes = utf8Encoder.encode(`${name}\0`);
  const headerSize = 28 + nameBytes.length;
  return new ByteBuilder()
    .pushU32BE(headerSize)
    .pushU32BE(2)
    .pushU32BE(width)
    .pushU32BE(height)
    .pushU32BE(bpp)
    .pushAscii('GIMP')
    .pushU32BE(spacing)
    .pushBytes(nameBytes)
    .pushBytes(pixels)
    .toArrayBuffer();
}

function buildAbrV1(
  tips: Array<{ width: number; height: number; pixels: Uint8Array; compressed: boolean; spacing?: number }>,
): ArrayBuffer {
  const out = new ByteBuilder().pushU16BE(1).pushU16BE(tips.length);
  for (const tip of tips) {
    const body = new ByteBuilder()
      .pushU32BE(0) // misc
      .pushU16BE(tip.spacing ?? 30)
      .pushU8(1) // antialias
      .pushZeros(8) // shortBounds
      .pushI32BE(0) // top
      .pushI32BE(0) // left
      .pushI32BE(tip.height) // bottom
      .pushI32BE(tip.width) // right
      .pushU16BE(8) // depth
      .pushU8(tip.compressed ? 1 : 0);

    if (!tip.compressed) {
      body.pushBytes(tip.pixels);
    } else {
      const encodedRows: Uint8Array[] = [];
      for (let y = 0; y < tip.height; y++) {
        const row = tip.pixels.subarray(y * tip.width, (y + 1) * tip.width);
        encodedRows.push(packBitsEncodeRow(row));
      }
      for (const enc of encodedRows) body.pushU16BE(enc.length);
      for (const enc of encodedRows) body.pushBytes(enc);
    }

    const bodyBytes = body.toUint8Array();
    out.pushU16BE(2).pushU32BE(bodyBytes.length).pushBytes(bodyBytes);
  }
  return out.toArrayBuffer();
}

function buildAbrV6(
  tips: Array<{ id: string; width: number; height: number; pixels: Uint8Array; compressed?: boolean }>,
  subVersion: 1 | 2 = 1,
): ArrayBuffer {
  const samp = new ByteBuilder();
  const preambleLen = subVersion === 1 ? 10 : 264;
  for (const tip of tips) {
    const entry = new ByteBuilder()
      .pushU8(tip.id.length)
      .pushAscii(tip.id)
      .pushZeros(preambleLen)
      .pushI32BE(0)
      .pushI32BE(0)
      .pushI32BE(tip.height)
      .pushI32BE(tip.width)
      .pushU16BE(8)
      .pushU8(tip.compressed ? 1 : 0);

    if (tip.compressed) {
      const encodedRows: Uint8Array[] = [];
      for (let y = 0; y < tip.height; y++) {
        encodedRows.push(packBitsEncodeRow(tip.pixels.subarray(y * tip.width, (y + 1) * tip.width)));
      }
      for (const enc of encodedRows) entry.pushU16BE(enc.length);
      for (const enc of encodedRows) entry.pushBytes(enc);
    } else {
      entry.pushBytes(tip.pixels);
    }

    const entryBytes = entry.toUint8Array();
    samp.pushU32BE(entryBytes.length).pushBytes(entryBytes);
    const pad = (4 - (entryBytes.length % 4)) % 4;
    if (pad > 0) samp.pushZeros(pad);
  }

  const sampBytes = samp.toUint8Array();
  const file = new ByteBuilder()
    .pushU16BE(6)
    .pushU16BE(subVersion)
    .pushAscii('8BIM')
    .pushAscii('samp')
    .pushU32BE(sampBytes.length)
    .pushBytes(sampBytes);
  const pad = (4 - (sampBytes.length % 4)) % 4;
  if (pad > 0) file.pushZeros(pad);
  return file.toArrayBuffer();
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
  copy.set(data);
  const writePromise = writer.write(copy).then(() => writer.close());
  const readPromise = new Response(cs.readable).arrayBuffer();
  const [, buf] = await Promise.all([writePromise, readPromise]);
  return new Uint8Array(buf);
}

interface SyntheticZipEntry {
  name: string;
  data: Uint8Array;
  method?: 0 | 8;
  spoofUncompressedSize?: number;
}

async function buildZip(entries: SyntheticZipEntry[]): Promise<ArrayBuffer> {
  const body = new ByteBuilder();
  const cd = new ByteBuilder();
  let count = 0;

  for (const entry of entries) {
    const method = entry.method ?? 0;
    const compressed = method === 8 ? await deflateRaw(entry.data) : entry.data;
    const nameBytes = utf8Encoder.encode(entry.name);
    const localOffset = body.length;
    const declaredUncompressed = entry.spoofUncompressedSize ?? entry.data.length;

    body
      .pushU32LE(0x04034b50)
      .pushU16LE(20) // version needed
      .pushU16LE(0) // flags
      .pushU16LE(method)
      .pushU16LE(0)
      .pushU16LE(0)
      .pushU32LE(0) // crc
      .pushU32LE(compressed.length)
      .pushU32LE(declaredUncompressed)
      .pushU16LE(nameBytes.length)
      .pushU16LE(0) // extra len
      .pushBytes(nameBytes)
      .pushBytes(compressed);

    cd
      .pushU32LE(0x02014b50)
      .pushU16LE(20)
      .pushU16LE(20)
      .pushU16LE(0)
      .pushU16LE(method)
      .pushU16LE(0)
      .pushU16LE(0)
      .pushU32LE(0)
      .pushU32LE(compressed.length)
      .pushU32LE(declaredUncompressed)
      .pushU16LE(nameBytes.length)
      .pushU16LE(0)
      .pushU16LE(0)
      .pushU16LE(0)
      .pushU16LE(0)
      .pushU32LE(0)
      .pushU32LE(localOffset)
      .pushBytes(nameBytes);
    count++;
  }

  const cdOffset = body.length;
  const cdBytes = cd.toUint8Array();
  body
    .pushBytes(cdBytes)
    .pushU32LE(0x06054b50)
    .pushU16LE(0)
    .pushU16LE(0)
    .pushU16LE(count)
    .pushU16LE(count)
    .pushU32LE(cdBytes.length)
    .pushU32LE(cdOffset)
    .pushU16LE(0);

  return body.toArrayBuffer();
}

function makeMinimalValidPng(width = 2, height = 2): Uint8Array {
  // Valid 8-bit PNG signature + IHDR + minimal IDAT + IEND for format tests.
  const ihdr = new ByteBuilder()
    .pushU32BE(width)
    .pushU32BE(height)
    .pushU8(8)
    .pushU8(6)
    .pushU8(0)
    .pushU8(0)
    .pushU8(0)
    .toUint8Array();
  return new ByteBuilder()
    .pushBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    .pushU32BE(ihdr.length)
    .pushAscii('IHDR')
    .pushBytes(ihdr)
    .pushU32BE(0)
    .pushU32BE(0)
    .pushAscii('IEND')
    .pushU32BE(0)
    .toUint8Array();
}

async function decodePngRgbaDataUrl(dataUrl: string): Promise<{
  width: number;
  height: number;
  colorType: number;
  pixels: Uint8Array;
}> {
  const prefix = 'data:image/png;base64,';
  expect(dataUrl.startsWith(prefix)).toBe(true);
  const bin = atob(dataUrl.slice(prefix.length));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const view = new DataView(bytes.buffer);
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  const idatParts: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const payload = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(pos + 8, false);
      height = view.getUint32(pos + 12, false);
      colorType = bytes[pos + 17];
    } else if (type === 'IDAT') {
      idatParts.push(payload);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  const totalIdat = idatParts.reduce((s, p) => s + p.length, 0);
  const idat = new Uint8Array(new ArrayBuffer(totalIdat));
  let offset = 0;
  for (const part of idatParts) {
    idat.set(part, offset);
    offset += part.length;
  }

  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(idat).then(() => writer.close());
  const readPromise = new Response(ds.readable).arrayBuffer();
  const [, inflatedBuf] = await Promise.all([writePromise, readPromise]);
  const scanlines = new Uint8Array(inflatedBuf);
  const pixels = new Uint8Array(width * height * 4);
  const stride = 1 + width * 4;
  for (let y = 0; y < height; y++) {
    expect(scanlines[y * stride]).toBe(0);
    pixels.set(scanlines.subarray(y * stride + 1, (y + 1) * stride), y * width * 4);
  }
  return { width, height, colorType, pixels };
}

describe('ExternalBrushImporter', () => {
  it('passes through native .guratbrush files unchanged', async () => {
    const serialized = serializeBrushFile({
      id: 'native-ink-01',
      name: 'Studio Native Ink',
      category: 'custom',
      builder: 'hull-sculpt',
      hullStyle: 'diamond',
      grainTextureId: 'sumi-dry',
      shaderFx: 'fire',
      shaderSpeed: 1.5,
      defaultMaterialMode: 'glow',
      defaultSize: 0.09,
      defaultOpacity: 0.85,
      taperStart: 0.1,
      taperEnd: 0.2,
    });
    const buffer = utf8Encoder.encode(serialized).buffer as ArrayBuffer;
    const res = await importExternalBrushBuffer('Studio.guratbrush', buffer);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe('guratbrush');
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].baseDefinition.builder).toBe('hull-sculpt');
    expect(res.candidates[0].baseDefinition.shaderFx).toBe('fire');
    expect(parseCustomBrushDefinition(res.candidates[0].baseDefinition).ok).toBe(true);
  });

  it('maps MyPaint .myb v3 JSON settings to Gurat CustomBrushDefinition', async () => {
    const myb = JSON.stringify({
      version: 3,
      parent_brush_name: 'deevad/charcoal',
      settings: {
        radius_logarithmic: { base_value: 1.5 },
        opaque: { base_value: 0.72 },
        hardness: { base_value: 0.5 },
        dabs_per_basic_radius: { base_value: 4.0 },
        offset_by_random: { base_value: 0.6 },
        elliptical_dab_ratio: { base_value: 2.5 },
        elliptical_dab_angle: { base_value: 45 },
        change_color_h: { base_value: 0.4 },
        change_color_s: { base_value: 0.2 },
        change_color_l: { base_value: 0.25 },
        slow_tracking: { base_value: 0.5 },
      },
    });
    const res = await importExternalBrushBuffer(
      'Expressive Charcoal.myb',
      utf8Encoder.encode(myb).buffer as ArrayBuffer,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe('mypaint');
    expect(res.candidates).toHaveLength(1);
    const def = res.candidates[0].baseDefinition;
    expect(parseCustomBrushDefinition(def).ok).toBe(true);
    expect(def.builder).toBe('scatter');
    expect(def.grainTextureId).toBe('mypaint-charcoal');
    expect(def.defaultOpacity).toBeCloseTo(0.72, 2);
    expect(def.defaultSize).toBeGreaterThan(0.05);
    expect(def.spacing).toBeCloseTo(0.5, 2);
    expect(def.jitterOffset).toBeCloseTo(0.6, 2);
    expect(def.nibAngle).toBeCloseTo(Math.PI / 4, 2);
    expect(def.hueJitter).toBeCloseTo(0.1, 2);
    expect(def.saturationJitter).toBeCloseTo(0.1, 2);
    expect(def.lightnessJitter).toBeCloseTo(0.1, 2);
  });

  it('parses GIMP .gbr v2 grayscale (1bpp) and RGBA (4bpp) into pure-white RGB + alpha PNGs', async () => {
    const grayPixels = new Uint8Array([0, 128, 255, 64]);
    const grayBuf = buildGbrV2('Soft Gray', 2, 2, 1, grayPixels, 40);
    const grayRes = await importExternalBrushBuffer('soft-gray.gbr', grayBuf);
    expect(grayRes.ok).toBe(true);
    if (!grayRes.ok) return;
    expect(grayRes.format).toBe('gimp-gbr');
    expect(grayRes.candidates[0].name).toBe('Soft Gray');
    expect(grayRes.candidates[0].baseDefinition.spacing).toBeCloseTo(0.4, 2);
    expect(parseCustomBrushDefinition(grayRes.candidates[0].baseDefinition).ok).toBe(true);

    const decodedGray = await decodePngRgbaDataUrl(grayRes.candidates[0].tipDataUrl!);
    expect(decodedGray.width).toBe(2);
    expect(decodedGray.height).toBe(2);
    expect(decodedGray.colorType).toBe(6);
    for (let i = 0; i < 4; i++) {
      expect(decodedGray.pixels[i * 4]).toBe(255);
      expect(decodedGray.pixels[i * 4 + 1]).toBe(255);
      expect(decodedGray.pixels[i * 4 + 2]).toBe(255);
      expect(decodedGray.pixels[i * 4 + 3]).toBe(grayPixels[i]);
    }

    const rgbaPixels = new Uint8Array([
      10, 20, 30, 12,
      40, 50, 60, 200,
      70, 80, 90, 255,
      100, 110, 120, 0,
    ]);
    const rgbaBuf = buildGbrV2('Color Stamp', 2, 2, 4, rgbaPixels, 15);
    const rgbaRes = await importExternalBrushBuffer('color-stamp.gbr', rgbaBuf);
    expect(rgbaRes.ok).toBe(true);
    if (!rgbaRes.ok) return;
    const decodedRgba = await decodePngRgbaDataUrl(rgbaRes.candidates[0].tipDataUrl!);
    expect(decodedRgba.colorType).toBe(6);
    expect(Array.from(decodedRgba.pixels)).toEqual([
      255, 255, 255, 12,
      255, 255, 255, 200,
      255, 255, 255, 255,
      255, 255, 255, 0,
    ]);
  });

  it('parses Photoshop .abr v1 (raw + PackBits RLE) and v6 8BIM samp packs', async () => {
    const rawTip = new Uint8Array([0, 64, 128, 255]);
    const rleTip = new Uint8Array([255, 255, 255, 255, 128, 64, 0, 0, 0, 0, 32, 16]);
    const v1Buf = buildAbrV1([
      { width: 2, height: 2, pixels: rawTip, compressed: false, spacing: 20 },
      { width: 4, height: 3, pixels: rleTip, compressed: true, spacing: 50 },
    ]);
    const v1Res = await importExternalBrushBuffer('Legacy Pack.abr', v1Buf);
    expect(v1Res.ok).toBe(true);
    if (!v1Res.ok) return;
    expect(v1Res.format).toBe('photoshop-abr');
    expect(v1Res.candidates).toHaveLength(2);
    const d1 = await decodePngRgbaDataUrl(v1Res.candidates[0].tipDataUrl!);
    const d2 = await decodePngRgbaDataUrl(v1Res.candidates[1].tipDataUrl!);
    expect([d1.pixels[3], d1.pixels[7], d1.pixels[11], d1.pixels[15]]).toEqual([0, 64, 128, 255]);
    expect(Array.from({ length: 12 }, (_, i) => d2.pixels[i * 4 + 3])).toEqual(Array.from(rleTip));

    const v6Buf = buildAbrV6(
      [
        {
          id: '12345678-1234-1234-1234-1234567890ab',
          width: 4,
          height: 3,
          pixels: rleTip,
          compressed: true,
        },
        {
          id: 'Rough Ink',
          width: 2,
          height: 2,
          pixels: rawTip,
          compressed: false,
        },
      ],
      1,
    );
    const v6Res = await importExternalBrushBuffer('Pro Ink Set.abr', v6Buf);
    expect(v6Res.ok).toBe(true);
    if (!v6Res.ok) return;
    expect(v6Res.candidates).toHaveLength(2);
    expect(v6Res.candidates[0].name).toBe('Pro Ink Set 1');
    expect(v6Res.candidates[1].name).toBe('Rough Ink');
    for (const c of v6Res.candidates) {
      expect(parseCustomBrushDefinition(c.baseDefinition).ok).toBe(true);
    }

    const v6Sub2Buf = buildAbrV6(
      [{ id: 'Sub2 Brush', width: 2, height: 2, pixels: rawTip, compressed: true }],
      2,
    );
    const v6Sub2Res = await importExternalBrushBuffer('Modern.abr', v6Sub2Buf);
    expect(v6Sub2Res.ok).toBe(true);
    if (!v6Sub2Res.ok) return;
    expect(v6Sub2Res.candidates[0].name).toBe('Sub2 Brush');
  });

  it('parses Procreate .brush (Stored ZIP) and .brushset (Deflate ZIP + plist ordering)', async () => {
    const png = makeMinimalValidPng(2, 2);
    const archiveXml = utf8Encoder.encode('<plist><dict><key>name</key><string>Dry Marker</string></dict></plist>');
    const singleBuf = await buildZip([
      { name: 'Shape.png', data: png, method: 0 },
      { name: 'Brush.archive', data: archiveXml, method: 0 },
    ]);

    const singleRes = await importExternalBrushBuffer('fallback.brush', singleBuf, {
      decodePng: async () => ({
        width: 2,
        height: 2,
        alpha: new Uint8Array([0, 128, 255, 200]),
      }),
    });
    expect(singleRes.ok).toBe(true);
    if (!singleRes.ok) return;
    expect(singleRes.format).toBe('procreate-brush');
    expect(singleRes.candidates).toHaveLength(1);
    expect(singleRes.candidates[0].name).toBe('Dry Marker');
    const decodedSingle = await decodePngRgbaDataUrl(singleRes.candidates[0].tipDataUrl!);
    expect(decodedSingle.pixels[0]).toBe(255);
    expect(decodedSingle.pixels[3]).toBe(0);
    expect(decodedSingle.pixels[11]).toBe(255);

    const plist = utf8Encoder.encode(
      '<plist><dict><key>name</key><string>Sketch Pack</string><key>brushes</key><array><string>folder-b</string><string>folder-a</string></array></dict></plist>',
    );
    const setBuf = await buildZip([
      { name: 'brushset.plist', data: plist, method: 8 },
      { name: 'folder-a/Shape.png', data: png, method: 8 },
      {
        name: 'folder-a/Brush.archive',
        data: utf8Encoder.encode('<plist><dict><key>name</key><string>First In Alpha</string></dict></plist>'),
        method: 8,
      },
      { name: 'folder-b/Grain.png', data: png, method: 8 },
      {
        name: 'folder-b/Brush.archive',
        data: utf8Encoder.encode('<plist><dict><key>name</key><string>Second In Alpha</string></dict></plist>'),
        method: 8,
      },
    ]);

    const setRes = await importExternalBrushBuffer('MyPack.brushset', setBuf);
    expect(setRes.ok).toBe(true);
    if (!setRes.ok) return;
    expect(setRes.format).toBe('procreate-brushset');
    expect(setRes.candidates).toHaveLength(2);
    expect(setRes.candidates.map((c) => c.name)).toEqual([
      'Second In Alpha',
      'First In Alpha',
    ]);
    expect(setRes.candidates[0].baseDefinition.grainTextureId).toBe('charcoal');
    expect(setRes.candidates[1].baseDefinition.grainTextureId).toBe('solid');
  });

  it('applies all 4 3D conversion modes without mutating candidate definitions', async () => {
    const res = await importExternalBrushBuffer(
      'Stamp.gbr',
      buildGbrV2('Stamp', 2, 2, 1, new Uint8Array([0, 255, 255, 0]), 30),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const candidate = res.candidates[0];
    const origBuilder = candidate.baseDefinition.builder;

    const ribbon = apply3DConversionMode(candidate, 'textured-ribbon', 'Custom Ribbon');
    const tube = apply3DConversionMode(candidate, 'tube');
    const scatter = apply3DConversionMode(candidate, 'scatter');
    const bristle = apply3DConversionMode(candidate, 'multi-bristle');

    expect(ribbon.builder).toBe('textured-ribbon');
    expect(ribbon.name).toBe('Custom Ribbon');
    expect(tube.builder).toBe('tube');
    expect(tube.tubeProfile).toBeDefined();
    expect(scatter.builder).toBe('scatter');
    expect(scatter.jitterRotation).toBeGreaterThan(0);
    expect(bristle.builder).toBe('multi-bristle');
    expect(bristle.bristleCount).toBeGreaterThanOrEqual(2);
    expect(candidate.baseDefinition.builder).toBe(origBuilder);

    for (const brush of [ribbon, tube, scatter, bristle]) {
      expect(parseCustomBrushDefinition(brush).ok).toBe(true);
      expect(brush.customTipDataUrl).toBe(candidate.tipDataUrl);
    }
  });

  it('enforces security limits, corrupted magic checks, zip-bomb rejection, and 60-brush cap', async () => {
    const oversized = await importExternalBrushFile({
      name: 'huge.abr',
      size: MAX_IMPORT_FILE_BYTES + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.error).not.toContain('\u2014');

    const badGbr = await importExternalBrushBuffer(
      'corrupt.gbr',
      buildGbrV2('Oops', 2, 2, 1, new Uint8Array([1, 2, 3, 4])).slice(0),
    );
    expect(badGbr.ok).toBe(true);
    const corruptedBytes = new Uint8Array(new ArrayBuffer(32));
    corruptedBytes.set([0, 0, 0, 32, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 0x42, 0x41, 0x44, 0x21]);
    const badMagic = await importExternalBrushBuffer('corrupt.gbr', corruptedBytes.buffer as ArrayBuffer);
    expect(badMagic.ok).toBe(false);
    if (!badMagic.ok) expect(badMagic.error).not.toContain('\u2014');

    const badZip = await importExternalBrushBuffer('bad.brush', new Uint8Array([1, 2, 3, 4, 5]).buffer as ArrayBuffer);
    expect(badZip.ok).toBe(false);

    const badAbr = await importExternalBrushBuffer(
      'bad.abr',
      new ByteBuilder().pushU16BE(99).pushU16BE(1).toArrayBuffer(),
    );
    expect(badAbr.ok).toBe(false);

    // Zip bomb check: declared uncompressed size over 8 MB
    const declaredBomb = await buildZip([
      {
        name: 'Shape.png',
        data: makeMinimalValidPng(2, 2),
        method: 8,
        spoofUncompressedSize: MAX_ZIP_ENTRY_BYTES + 1024,
      },
    ]);
    const declaredBombRes = await importExternalBrushBuffer('bomb.brush', declaredBomb);
    expect(declaredBombRes.ok).toBe(false);

    // Zip bomb check: lying header with actual inflated stream over 8 MB
    const hugeZeros = new Uint8Array(MAX_ZIP_ENTRY_BYTES + 4096);
    const lyingBomb = await buildZip([
      {
        name: 'Brush.archive',
        data: hugeZeros,
        method: 8,
        spoofUncompressedSize: 128,
      },
    ]);
    const lyingBombRes = await importExternalBrushBuffer('lying-bomb.brush', lyingBomb);
    expect(lyingBombRes.ok).toBe(false);

    // 60-brush batch cap on .abr v6
    const manyTips = Array.from({ length: MAX_IMPORT_BATCH + 5 }, (_, i) => ({
      id: `Tip ${i + 1}`,
      width: 2,
      height: 2,
      pixels: new Uint8Array([0, 128, 255, 64]),
      compressed: false,
    }));
    const cappedRes = await importExternalBrushBuffer('Mega.abr', buildAbrV6(manyTips, 1));
    expect(cappedRes.ok).toBe(true);
    if (!cappedRes.ok) return;
    expect(cappedRes.candidates).toHaveLength(MAX_IMPORT_BATCH);
    expect(cappedRes.truncatedCount).toBe(5);
  });

  it('persists batches atomically via ProjectStore.saveCustomBrushes', async () => {
    const store = new ProjectStore(`test-batch-brushes-${Date.now()}`);
    const parsed = await importExternalBrushBuffer(
      'Batch.abr',
      buildAbrV6(
        [
          { id: 'Alpha', width: 2, height: 2, pixels: new Uint8Array([0, 255, 255, 0]) },
          { id: 'Beta', width: 2, height: 2, pixels: new Uint8Array([255, 0, 0, 255]) },
        ],
        1,
      ),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const toSave = parsed.candidates.map((c, idx) =>
      apply3DConversionMode(c, idx === 0 ? 'textured-ribbon' : 'scatter'),
    );
    const saved = await store.saveCustomBrushes(toSave);
    expect(saved).toHaveLength(2);

    const listed = await store.listCustomBrushes();
    expect(listed.map((b) => b.name).sort()).toEqual(['Alpha', 'Beta']);

    // Atomic validation failure: second item invalid -> nothing new is written.
    await expect(
      store.saveCustomBrushes([
        { ...toSave[0], id: 'should-not-write', name: 'Ghost' },
        { ...toSave[1], id: '' },
      ]),
    ).rejects.toThrow();

    const afterFail = await store.listCustomBrushes();
    expect(afterFail.some((b) => b.id === 'should-not-write')).toBe(false);
    expect(await store.saveCustomBrushes([])).toEqual([]);
    store.close();
  });

  it('rejects crafted ABR PackBits RLE entries with invalid rowCounts before allocation', async () => {
    const buildMalformedRleAbrV1 = (
      width: number,
      height: number,
      rowCounts: number[],
      trailingBytes = 0,
    ): ArrayBuffer => {
      const body = new ByteBuilder()
        .pushU32BE(0) // misc
        .pushU16BE(25) // spacing
        .pushU8(1) // antialias
        .pushZeros(8) // shortBounds
        .pushI32BE(0) // top
        .pushI32BE(0) // left
        .pushI32BE(height) // bottom
        .pushI32BE(width) // right
        .pushU16BE(8) // depth
        .pushU8(1); // compression = PackBits RLE
      for (const c of rowCounts) body.pushU16BE(c);
      if (trailingBytes > 0) body.pushZeros(trailingBytes);
      const bodyBytes = body.toUint8Array();
      return new ByteBuilder()
        .pushU16BE(1)
        .pushU16BE(1)
        .pushU16BE(2)
        .pushU32BE(bodyBytes.length)
        .pushBytes(bodyBytes)
        .toArrayBuffer();
    };

    // Case 1: Zero rowCounts for a 4x2 tip (tight minimum is 2 bytes/row)
    const zeroCountsRes = await importExternalBrushBuffer(
      'zero-rle.abr',
      buildMalformedRleAbrV1(4, 2, [0, 0]),
    );
    expect(zeroCountsRes.ok).toBe(false);

    // Case 2: rowCount=1 is below minimum 2 bytes for width=4
    const tinyCountRes = await importExternalBrushBuffer(
      'tiny-rle.abr',
      buildMalformedRleAbrV1(4, 2, [1, 2], 4),
    );
    expect(tinyCountRes.ok).toBe(false);

    // Case 3: Each row meets minimum (>=2) but sum exceeds remaining entry payload
    const overflowSumRes = await importExternalBrushBuffer(
      'overflow-rle.abr',
      buildMalformedRleAbrV1(4, 2, [4, 4], 4),
    );
    expect(overflowSumRes.ok).toBe(false);
  });

  it('clamps extreme MyPaint radius_logarithmic before Math.exp to avoid Infinity', async () => {
    const hugeMyb = JSON.stringify({
      version: 3,
      settings: {
        radius_logarithmic: { base_value: 1000 },
        opaque: { base_value: 1 },
      },
    });
    const res = await importExternalBrushBuffer(
      'Huge.myb',
      utf8Encoder.encode(hugeMyb).buffer as ArrayBuffer,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.candidates[0].baseDefinition.defaultSize).toBe(0.45);
  });

  it('rejects truncated ABR v6 samp entries before skipping preamble bytes', async () => {
    const truncatedEntry = new ByteBuilder()
      .pushU8(3)
      .pushAscii('Bad')
      .pushZeros(6) // shorter than v6 subVersion=1 preamble (10) + 19-byte header
      .toUint8Array();
    const samp = new ByteBuilder()
      .pushU32BE(truncatedEntry.length)
      .pushBytes(truncatedEntry);
    const pad = (4 - (truncatedEntry.length % 4)) % 4;
    if (pad > 0) samp.pushZeros(pad);
    const sampBytes = samp.toUint8Array();
    const file = new ByteBuilder()
      .pushU16BE(6)
      .pushU16BE(1)
      .pushAscii('8BIM')
      .pushAscii('samp')
      .pushU32BE(sampBytes.length)
      .pushBytes(sampBytes)
      .toArrayBuffer();

    const res = await importExternalBrushBuffer('truncated-v6.abr', file);
    expect(res.ok).toBe(false);

    // Valid tip followed by truncated preamble-plus-header entry skips malformed record cleanly
    const partialHeaderEntry = new ByteBuilder()
      .pushU8(4)
      .pushAscii('Half')
      .pushZeros(10 + 10) // preamble fits, 19-byte bounds header truncated
      .toUint8Array();
    const validTipEntry = new ByteBuilder()
      .pushU8(4)
      .pushAscii('Good')
      .pushZeros(10)
      .pushI32BE(0)
      .pushI32BE(0)
      .pushI32BE(2)
      .pushI32BE(2)
      .pushU16BE(8)
      .pushU8(0)
      .pushBytes([0, 64, 128, 255])
      .toUint8Array();
    const mixedSamp = new ByteBuilder()
      .pushU32BE(partialHeaderEntry.length)
      .pushBytes(partialHeaderEntry);
    const partialPad = (4 - (partialHeaderEntry.length % 4)) % 4;
    if (partialPad > 0) mixedSamp.pushZeros(partialPad);
    mixedSamp.pushU32BE(validTipEntry.length).pushBytes(validTipEntry);
    const validPad = (4 - (validTipEntry.length % 4)) % 4;
    if (validPad > 0) mixedSamp.pushZeros(validPad);
    const mixedSampBytes = mixedSamp.toUint8Array();
    const mixedFile = new ByteBuilder()
      .pushU16BE(6)
      .pushU16BE(1)
      .pushAscii('8BIM')
      .pushAscii('samp')
      .pushU32BE(mixedSampBytes.length)
      .pushBytes(mixedSampBytes)
      .toArrayBuffer();

    const mixedRes = await importExternalBrushBuffer('mixed-v6.abr', mixedFile);
    expect(mixedRes.ok).toBe(true);
    if (!mixedRes.ok) return;
    expect(mixedRes.candidates.map((c) => c.name)).toEqual(['Good']);
    expect(mixedRes.warnings.some((w) => w.includes('malformed sampled brush'))).toBe(true);
  });

  it('drops corrupt PNG tips instead of passing raw bytes through when createImageBitmap throws', async () => {
    const badBitmap = vi.fn().mockRejectedValue(new Error('Corrupt IDAT'));
    vi.stubGlobal('createImageBitmap', badBitmap);
    try {
      const corruptPng = makeMinimalValidPng(2, 2);
      const zipBuf = await buildZip([
        { name: 'Shape.png', data: corruptPng, method: 0 },
        {
          name: 'Brush.archive',
          data: utf8Encoder.encode('<plist><dict><key>name</key><string>Corrupt Tip</string></dict></plist>'),
          method: 0,
        },
      ]);
      const res = await importExternalBrushBuffer('corrupt.brush', zipBuf);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(badBitmap).toHaveBeenCalledTimes(1);
      expect(res.candidates[0].tipDataUrl).toBeUndefined();
      expect(res.warnings.some((w) => w.toLowerCase().includes('corrupt'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
