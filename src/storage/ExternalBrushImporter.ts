import {
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  type BrushGeometryKind,
  type CustomBrushDefinition,
  type GrainTextureId,
} from '../engine/core/types';
import {
  deserializeBrushFile,
  isValidCustomTipDataUrl,
  parseCustomBrushDefinition,
} from './BrushSerializer';
import {
  extractZipEntry,
  hasZipSignature,
  listZipEntries,
} from './ZipArchive';

export type ExternalBrushFormat =
  | 'guratbrush'
  | 'krita-kpp'
  | 'krita-bundle'
  | 'mypaint'
  | 'gimp-gbr'
  | 'photoshop-abr'
  | 'procreate-brush'
  | 'procreate-brushset'
  | 'csp-sut'
  | 'png-tip';

export type Conversion3DMode =
  | 'textured-ribbon'
  | 'tube'
  | 'scatter'
  | 'multi-bristle';

export interface ImportedBrushCandidate {
  tempId: string;
  name: string;
  sourceFormat: ExternalBrushFormat;
  tipDataUrl?: string;
  baseDefinition: CustomBrushDefinition;
  warnings?: string[];
}

export type ExternalImportResult =
  | {
      ok: true;
      format: ExternalBrushFormat;
      candidates: ImportedBrushCandidate[];
      warnings: string[];
      truncatedCount: number;
    }
  | { ok: false; error: string };

export interface ImportExternalBrushOptions {
  decodePng?: (
    bytes: Uint8Array,
    maxDim: number,
  ) => Promise<{ width: number; height: number; alpha: Uint8Array } | null>;
}

export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRY_BYTES = 8 * 1024 * 1024;
export const MAX_ZIP_TOTAL_BYTES = 48 * 1024 * 1024;
export const MAX_RASTER_DIM = 4096;
export const MAX_TIP_OUTPUT_DIM = 256;
export const MAX_IMPORT_BATCH = 60;

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SQLITE3_HEADER = new Uint8Array([
  0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66,
  0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00,
]);
const CSP_SUT_WARNING =
  'Clip Studio Paint .sut imported via safe metadata and embedded tip scan. Proprietary C2F compressed textures or advanced CSP sub-tool curves may need fine-tuning in Brush Studio.';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf16BeDecoder = new TextDecoder('utf-16be', { fatal: false });
const latin1Decoder = new TextDecoder('latin1');

class BinaryReader {
  private readonly view: DataView;
  readonly bytes: Uint8Array;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get length(): number {
    return this.bytes.byteLength;
  }

  get remaining(): number {
    return Math.max(0, this.bytes.byteLength - this.offset);
  }

  seek(pos: number): boolean {
    if (!Number.isSafeInteger(pos) || pos < 0 || pos > this.bytes.byteLength) {
      return false;
    }
    this.offset = pos;
    return true;
  }

  skip(delta: number): boolean {
    if (!Number.isSafeInteger(delta) || delta < 0 || delta > this.remaining) {
      return false;
    }
    this.offset += delta;
    return true;
  }

  readU8(): number | null {
    if (this.remaining < 1) return null;
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readI16BE(): number | null {
    if (this.remaining < 2) return null;
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readU16BE(): number | null {
    if (this.remaining < 2) return null;
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readU16LE(): number | null {
    if (this.remaining < 2) return null;
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readI32BE(): number | null {
    if (this.remaining < 4) return null;
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readU32BE(): number | null {
    if (this.remaining < 4) return null;
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readU32LE(): number | null {
    if (this.remaining < 4) return null;
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readBytes(len: number): Uint8Array | null {
    if (!Number.isSafeInteger(len) || len < 0 || len > this.remaining) {
      return null;
    }
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readAscii(len: number): string | null {
    const slice = this.readBytes(len);
    if (!slice) return null;
    let out = '';
    for (let i = 0; i < slice.length; i++) {
      out += String.fromCharCode(slice[i]);
    }
    return out;
  }

  readPascalString(): string | null {
    const len = this.readU8();
    if (len === null) return null;
    return this.readAscii(len);
  }

  readUtf16BeString(): string | null {
    const charCount = this.readU32BE();
    if (charCount === null || charCount > 1024) return null;
    const raw = this.readBytes(charCount * 2);
    if (!raw) return null;
    return utf16BeDecoder.decode(raw).replace(/\0+$/, '');
  }
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function sanitizeLabel(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned.length > 0 ? cleaned : fallback).slice(0, 80);
}

function stripExtension(fileName: string): string {
  const base = fileName.replace(/^.*[/\\]/, '');
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function getExtension(fileName: string): string {
  const base = fileName.replace(/^.*[/\\]/, '').toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot) : '';
}

function makeSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug.length > 0 ? slug : 'brush';
}

function hashShort(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 6);
}

function makeImportedId(format: ExternalBrushFormat, name: string, index: number): string {
  const prefix =
    format === 'photoshop-abr'
      ? 'abr'
      : format === 'gimp-gbr'
        ? 'gbr'
        : format === 'mypaint'
          ? 'myb'
          : format === 'krita-kpp'
            ? 'kpp'
            : format === 'krita-bundle'
              ? 'bun'
              : format === 'procreate-brush'
                ? 'prc'
                : format === 'procreate-brushset'
                  ? 'pcs'
                  : format === 'csp-sut'
                    ? 'sut'
                    : format === 'png-tip'
                      ? 'png'
                      : 'imp';
  const slug = makeSlug(name);
  const tag = hashShort(`${format}:${name}:${index}:${Date.now()}`);
  return `ext-${prefix}-${slug}-${index}-${tag}`.slice(0, 80);
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triplet >> 18) & 63];
    out += BASE64_CHARS[(triplet >> 12) & 63];
    out += has1 ? BASE64_CHARS[(triplet >> 6) & 63] : '=';
    out += has2 ? BASE64_CHARS[triplet & 63] : '=';
  }
  return out;
}

function downsampleAlphaBoxFilter(
  width: number,
  height: number,
  alpha: Uint8Array,
  maxDim: number,
): { width: number; height: number; alpha: Uint8Array } {
  const longest = Math.max(width, height);
  if (longest <= maxDim) {
    const copy = new Uint8Array(width * height);
    copy.set(alpha.subarray(0, width * height));
    return { width, height, alpha: copy };
  }
  const scale = maxDim / longest;
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outW * outH);
  const ratioX = width / outW;
  const ratioY = height / outH;

  for (let y = 0; y < outH; y++) {
    const y0 = y * ratioY;
    const y1 = (y + 1) * ratioY;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(height, Math.ceil(y1));
    for (let x = 0; x < outW; x++) {
      const x0 = x * ratioX;
      const x1 = (x + 1) * ratioX;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(width, Math.ceil(x1));
      let sum = 0;
      let totalWeight = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        if (wy <= 0) continue;
        const rowOffset = sy * width;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0);
          if (wx <= 0) continue;
          const weight = wx * wy;
          sum += alpha[rowOffset + sx] * weight;
          totalWeight += weight;
        }
      }
      out[y * outW + x] = totalWeight > 0 ? clamp(Math.round(sum / totalWeight), 0, 255) : 0;
    }
  }
  return { width: outW, height: outH, alpha: out };
}

function zlibStored(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const totalLen = 2 + raw.length + blockCount * 5 + 4;
  const out = new Uint8Array(totalLen);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let src = 0;
  for (let i = 0; i < blockCount; i++) {
    const remaining = raw.length - src;
    const len = Math.min(maxBlock, remaining);
    const isFinal = src + len >= raw.length ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(src, src + len), pos);
    pos += len;
    src += len;
  }
  const adler = adler32(raw);
  out[pos++] = (adler >>> 24) & 0xff;
  out[pos++] = (adler >>> 16) & 0xff;
  out[pos++] = (adler >>> 8) & 0xff;
  out[pos++] = adler & 0xff;
  return out;
}

async function compressZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const writePromise = writer.write(toArrayBufferBytes(raw)).then(() => writer.close());
      const readPromise = new Response(cs.readable).arrayBuffer();
      const [, buf] = await Promise.all([writePromise, readPromise]);
      const compressed = new Uint8Array(buf);
      if (compressed.length >= 6 && (compressed[0] & 0x0f) === 8) {
        return compressed;
      }
    } catch {
      // Fall back to deterministic stored zlib blocks.
    }
  }
  return zlibStored(raw);
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

async function encodeAlphaMaskAtDim(
  width: number,
  height: number,
  alpha: Uint8Array,
  maxDim: number,
): Promise<string> {
  const resized = downsampleAlphaBoxFilter(width, height, alpha, maxDim);
  const w = resized.width;
  const h = resized.height;
  const stride = 1 + w * 4;
  const scanlines = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * stride;
    scanlines[rowStart] = 0;
    const srcRow = y * w;
    for (let x = 0; x < w; x++) {
      const px = rowStart + 1 + x * 4;
      scanlines[px] = 255;
      scanlines[px + 1] = 255;
      scanlines[px + 2] = 255;
      scanlines[px + 3] = resized.alpha[srcRow + x];
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, w, false);
  ihdrView.setUint32(4, h, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // no interlace

  const idatPayload = await compressZlib(scanlines);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', idatPayload);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let pos = 0;
  png.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);

  return `data:image/png;base64,${encodeBase64(png)}`;
}

async function encodeAlphaMaskToPngDataUrl(
  width: number,
  height: number,
  alpha: Uint8Array,
): Promise<string | null> {
  if (
    width < 1 ||
    height < 1 ||
    width > MAX_RASTER_DIM ||
    height > MAX_RASTER_DIM ||
    alpha.length < width * height
  ) {
    return null;
  }
  const dims = [MAX_TIP_OUTPUT_DIM, 192, 128, 96];
  for (const dim of dims) {
    const dataUrl = await encodeAlphaMaskAtDim(width, height, alpha, dim);
    if (isValidCustomTipDataUrl(dataUrl)) {
      return dataUrl;
    }
  }
  return null;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (!hasPngSignature(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  if (
    ihdrLen < 13 ||
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null;
  }
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

function extractMaskFromRgba(rgba: Uint8ClampedArray, pixelCount: number): Uint8Array {
  let minAlpha = 255;
  for (let i = 0; i < pixelCount; i++) {
    const a = rgba[i * 4 + 3];
    if (a < minAlpha) minAlpha = a;
  }
  const alpha = new Uint8Array(pixelCount);
  const useTransparency = minAlpha < 250;
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4;
    if (useTransparency) {
      alpha[i] = rgba[base + 3];
    } else {
      const luma = 0.299 * rgba[base] + 0.587 * rgba[base + 1] + 0.114 * rgba[base + 2];
      alpha[i] = clamp(Math.round(luma), 0, 255);
    }
  }
  return alpha;
}

async function normalizePngBytesToTipDataUrl(
  pngBytes: Uint8Array,
  options?: ImportExternalBrushOptions,
): Promise<{ dataUrl: string | null; warning?: string }> {
  const dims = readPngDimensions(pngBytes);
  if (!dims) {
    return { dataUrl: null, warning: 'Skipped invalid PNG brush tip image.' };
  }
  if (dims.width > MAX_RASTER_DIM || dims.height > MAX_RASTER_DIM) {
    return {
      dataUrl: null,
      warning: `Skipped brush tip exceeding ${MAX_RASTER_DIM}x${MAX_RASTER_DIM} px.`,
    };
  }

  if (options?.decodePng) {
    try {
      const decoded = await options.decodePng(pngBytes, MAX_TIP_OUTPUT_DIM);
      if (decoded) {
        const encoded = await encodeAlphaMaskToPngDataUrl(
          decoded.width,
          decoded.height,
          decoded.alpha,
        );
        if (encoded) return { dataUrl: encoded };
      }
    } catch {
      return { dataUrl: null, warning: 'Failed to decode PNG brush tip.' };
    }
  }

  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    let bitmap: ImageBitmap | null = null;
    try {
      const blob = new Blob([toArrayBufferBytes(pngBytes)], { type: 'image/png' });
      bitmap = await createImageBitmap(blob);
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = longest > MAX_TIP_OUTPUT_DIM ? MAX_TIP_OUTPUT_DIM / longest : 1;
      const outW = Math.max(1, Math.round(bitmap.width * scale));
      const outH = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, outW, outH);
        const imageData = ctx.getImageData(0, 0, outW, outH);
        const mask = extractMaskFromRgba(imageData.data, outW * outH);
        const encoded = await encodeAlphaMaskToPngDataUrl(outW, outH, mask);
        if (encoded) return { dataUrl: encoded };
      }
    } catch {
      return {
        dataUrl: null,
        warning: 'Skipped corrupted or unreadable PNG brush tip image.',
      };
    } finally {
      bitmap?.close();
    }
  }

  const fallbackUrl = `data:image/png;base64,${encodeBase64(pngBytes)}`;
  if (fallbackUrl.length <= MAX_CUSTOM_TIP_DATA_URL_LENGTH && isValidCustomTipDataUrl(fallbackUrl)) {
    return { dataUrl: fallbackUrl };
  }
  return {
    dataUrl: null,
    warning: `Brush tip image exceeded ${MAX_CUSTOM_TIP_DATA_URL_LENGTH} chars without canvas resizing.`,
  };
}

function buildValidatedCandidate(args: {
  format: ExternalBrushFormat;
  name: string;
  index: number;
  base: Partial<CustomBrushDefinition>;
  tipDataUrl?: string;
  warnings?: string[];
}): ImportedBrushCandidate | null {
  const cleanName = sanitizeLabel(args.name, `Imported Brush ${args.index + 1}`);
  const id = args.base.id && args.base.id.trim().length > 0
    ? args.base.id
    : makeImportedId(args.format, cleanName, args.index);
  const raw: CustomBrushDefinition = {
    id,
    name: cleanName,
    category: args.base.category ?? 'custom',
    builder: args.base.builder ?? 'textured-ribbon',
    grainTextureId: args.base.grainTextureId ?? 'solid',
    defaultMaterialMode: args.base.defaultMaterialMode ?? 'shaded',
    defaultSize: args.base.defaultSize ?? 0.06,
    defaultOpacity: args.base.defaultOpacity ?? 1,
    taperStart: args.base.taperStart ?? 0.08,
    taperEnd: args.base.taperEnd ?? 0.12,
    isBuiltIn: false,
    createdAt: args.base.createdAt ?? Date.now(),
    ...args.base,
  };
  if (args.tipDataUrl && isValidCustomTipDataUrl(args.tipDataUrl)) {
    raw.customTipDataUrl = args.tipDataUrl;
  } else {
    delete raw.customTipDataUrl;
  }
  const parsed = parseCustomBrushDefinition(raw);
  if (!parsed.ok) return null;
  return {
    tempId: parsed.brush.id,
    name: parsed.brush.name,
    sourceFormat: args.format,
    tipDataUrl: parsed.brush.customTipDataUrl,
    baseDefinition: parsed.brush,
    warnings: args.warnings && args.warnings.length > 0 ? args.warnings : undefined,
  };
}

function readMyPaintSetting(
  settings: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const entry = settings[key];
  if (typeof entry === 'number' && Number.isFinite(entry)) {
    return entry;
  }
  if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
    const base = (entry as Record<string, unknown>).base_value;
    if (typeof base === 'number' && Number.isFinite(base)) {
      return base;
    }
  }
  return fallback;
}

function pickMyPaintGrainAndBuilder(
  name: string,
  parentName: string,
  offsetByRandom: number,
  ellipticalRatio: number,
  hardness: number,
): { builder: BrushGeometryKind; grain: GrainTextureId } {
  const text = `${name} ${parentName}`.toLowerCase();
  let grain: GrainTextureId = 'solid';
  if (/charcoal|conte|vine/.test(text)) grain = 'mypaint-charcoal';
  else if (/pencil|graphite|sketch/.test(text)) grain = 'pencil';
  else if (/pastel|chalk/.test(text)) grain = 'pastel';
  else if (/sumi|callig|ink|pen/.test(text)) grain = 'sumi-dry';
  else if (/water|wash/.test(text)) grain = 'watercolor';
  else if (/oil|impasto|bristle/.test(text)) grain = 'oil-bristle';
  else if (/gouache|acrylic|tempera/.test(text)) grain = 'gouache';
  else if (/fur|hair|feather/.test(text)) grain = 'fur';
  else if (/leaf|foliage|grass/.test(text)) grain = 'leaf';
  else if (/spray|splatter|airbrush|mist/.test(text)) grain = 'airbrush';
  else if (hardness < 0.4) grain = 'airbrush';
  else if (ellipticalRatio >= 2.2) grain = 'charcoal';

  if (offsetByRandom >= 0.45) {
    return {
      builder: 'scatter',
      grain: grain === 'solid' ? 'spray' : grain,
    };
  }
  return {
    builder: 'textured-ribbon',
    grain,
  };
}

function parseMyPaintBrushObject(
  data: Record<string, unknown>,
  fileName: string,
): ExternalImportResult {
  const rawSettings =
    typeof data.settings === 'object' && data.settings !== null && !Array.isArray(data.settings)
      ? (data.settings as Record<string, unknown>)
      : null;
  if (!rawSettings) {
    return { ok: false, error: 'Invalid MyPaint .myb file: missing "settings" object.' };
  }

  const parentBrushName =
    typeof data.parent_brush_name === 'string' ? data.parent_brush_name : '';
  const nameFromNotes =
    typeof data.name === 'string' && data.name.trim().length > 0 ? data.name : '';
  const brushName = sanitizeLabel(
    nameFromNotes || stripExtension(fileName) || parentBrushName,
    'MyPaint Brush',
  );

  const radiusLog = readMyPaintSetting(rawSettings, 'radius_logarithmic', 1.0);
  const opaque = readMyPaintSetting(rawSettings, 'opaque', 1.0);
  const hardness = readMyPaintSetting(rawSettings, 'hardness', 0.7);
  const dabsPerBasicRadius = readMyPaintSetting(rawSettings, 'dabs_per_basic_radius', 2.0);
  const offsetByRandom = readMyPaintSetting(rawSettings, 'offset_by_random', 0);
  const ellipticalRatio = readMyPaintSetting(rawSettings, 'elliptical_dab_ratio', 1.0);
  const ellipticalAngleDeg = readMyPaintSetting(rawSettings, 'elliptical_dab_angle', 0);
  const changeColorH = readMyPaintSetting(rawSettings, 'change_color_h', 0);
  const changeColorS = readMyPaintSetting(rawSettings, 'change_color_s', 0);
  const changeColorL = readMyPaintSetting(rawSettings, 'change_color_l', 0);
  const slowTracking = readMyPaintSetting(rawSettings, 'slow_tracking', 0);

  const { builder, grain } = pickMyPaintGrainAndBuilder(
    brushName,
    parentBrushName,
    offsetByRandom,
    ellipticalRatio,
    hardness,
  );

  let nibAngle = 0;
  if (ellipticalRatio > 1.05) {
    const wrapped = ((((ellipticalAngleDeg + 180) % 360) + 360) % 360) - 180;
    nibAngle = clamp((wrapped * Math.PI) / 180, -Math.PI, Math.PI);
  }

  const candidate = buildValidatedCandidate({
    format: 'mypaint',
    name: brushName,
    index: 0,
    base: {
      category: 'custom',
      builder,
      grainTextureId: grain,
      defaultMaterialMode: 'shaded',
      defaultSize: clamp(Math.exp(clamp(radiusLog, -10, 10)) * 0.016, 0.008, 0.45),
      defaultOpacity: clamp(opaque, 0.05, 1),
      spacing: clamp(2.0 / Math.max(0.25, dabsPerBasicRadius), 0.1, 4.0),
      jitterOffset: clamp(offsetByRandom, 0, 3.0),
      nibAngle,
      hueJitter: clamp(Math.abs(changeColorH) * 0.25, 0, 0.5),
      saturationJitter: clamp(Math.abs(changeColorS) * 0.5, 0, 0.5),
      lightnessJitter: clamp(Math.abs(changeColorL) * 0.4, 0, 0.4),
      taperStart: slowTracking > 0.2 ? 0.12 : 0.06,
      taperEnd: slowTracking > 0.2 ? 0.18 : 0.1,
      description: parentBrushName
        ? `Imported from MyPaint (${sanitizeLabel(parentBrushName, 'preset')})`
        : 'Imported from MyPaint',
    },
  });

  if (!candidate) {
    return { ok: false, error: 'Failed to convert MyPaint brush settings into a Gurat brush.' };
  }

  return {
    ok: true,
    format: 'mypaint',
    candidates: [candidate],
    warnings: [],
    truncatedCount: 0,
  };
}

function parseGuratOrMyPaintText(text: string, fileName: string, allowMyPaint: boolean): ExternalImportResult {
  const native = deserializeBrushFile(text);
  if (native.ok) {
    const candidate = buildValidatedCandidate({
      format: 'guratbrush',
      name: native.brush.name,
      index: 0,
      base: native.brush,
      tipDataUrl: native.brush.customTipDataUrl,
    });
    if (!candidate) {
      return { ok: false, error: 'Brush definition failed validation.' };
    }
    return {
      ok: true,
      format: 'guratbrush',
      candidates: [candidate],
      warnings: [],
      truncatedCount: 0,
    };
  }

  if (allowMyPaint) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.settings === 'object' && obj.settings !== null && !Array.isArray(obj.settings)) {
          return parseMyPaintBrushObject(obj, fileName);
        }
      }
    } catch {
      // Return the native error below.
    }
  }
  return { ok: false, error: native.error };
}

async function parseGimpGbr(bytes: Uint8Array, fileName: string): Promise<ExternalImportResult> {
  const reader = new BinaryReader(bytes);
  const headerSize = reader.readU32BE();
  const version = reader.readU32BE();
  const width = reader.readU32BE();
  const height = reader.readU32BE();
  const bpp = reader.readU32BE();

  if (
    headerSize === null ||
    version === null ||
    width === null ||
    height === null ||
    bpp === null
  ) {
    return { ok: false, error: 'Invalid GIMP .gbr brush: file header is truncated.' };
  }
  if (version !== 1 && version !== 2) {
    return { ok: false, error: `Unsupported GIMP .gbr version: ${version}. Expected 1 or 2.` };
  }

  let spacingPct = 25;
  if (version === 2) {
    const magic = reader.readAscii(4);
    const spacing = reader.readU32BE();
    if (magic !== 'GIMP' || spacing === null) {
      return { ok: false, error: 'Invalid GIMP .gbr brush: missing GIMP magic header.' };
    }
    spacingPct = spacing;
  }

  const minHeader = version === 2 ? 28 : 20;
  if (headerSize < minHeader || headerSize > bytes.length) {
    return { ok: false, error: 'Invalid GIMP .gbr brush: header size is out of bounds.' };
  }
  if (width < 1 || height < 1 || width > MAX_RASTER_DIM || height > MAX_RASTER_DIM) {
    return {
      ok: false,
      error: `Invalid GIMP .gbr brush dimensions: ${width}x${height} (max ${MAX_RASTER_DIM}).`,
    };
  }
  if (bpp !== 1 && bpp !== 4) {
    return {
      ok: false,
      error: `Unsupported GIMP .gbr pixel depth: ${bpp} bytes per pixel (expected 1 or 4).`,
    };
  }

  const nameBytes = bytes.subarray(minHeader, headerSize);
  const nulIdx = nameBytes.indexOf(0);
  const rawName = utf8Decoder.decode(nulIdx >= 0 ? nameBytes.subarray(0, nulIdx) : nameBytes);
  const brushName = sanitizeLabel(rawName || stripExtension(fileName), 'GIMP Brush');

  const pixelCount = width * height;
  const pixelBytesLen = pixelCount * bpp;
  if (headerSize + pixelBytesLen > bytes.length) {
    return { ok: false, error: 'Invalid GIMP .gbr brush: pixel data is truncated.' };
  }

  const alpha = new Uint8Array(pixelCount);
  if (bpp === 1) {
    alpha.set(bytes.subarray(headerSize, headerSize + pixelCount));
  } else {
    for (let i = 0; i < pixelCount; i++) {
      alpha[i] = bytes[headerSize + i * 4 + 3];
    }
  }

  const tipDataUrl = await encodeAlphaMaskToPngDataUrl(width, height, alpha);
  if (!tipDataUrl) {
    return { ok: false, error: 'Failed to encode GIMP .gbr brush tip image.' };
  }

  const candidate = buildValidatedCandidate({
    format: 'gimp-gbr',
    name: brushName,
    index: 0,
    tipDataUrl,
    base: {
      category: 'custom',
      builder: 'textured-ribbon',
      grainTextureId: 'solid',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.08,
      defaultOpacity: 1,
      spacing: clamp(spacingPct / 100, 0.1, 4.0),
      description: `Imported from GIMP .gbr (${width}x${height})`,
    },
  });

  if (!candidate) {
    return { ok: false, error: 'Failed to construct GIMP brush definition.' };
  }

  return {
    ok: true,
    format: 'gimp-gbr',
    candidates: [candidate],
    warnings: [],
    truncatedCount: 0,
  };
}

function decodePackBitsRow(
  src: Uint8Array,
  start: number,
  length: number,
  expectedBytes: number,
): Uint8Array | null {
  const end = start + length;
  if (start < 0 || length < 0 || end > src.length) return null;
  const out = new Uint8Array(expectedBytes);
  let pos = start;
  let outPos = 0;

  while (pos < end && outPos < expectedBytes) {
    const rawControl = src[pos++];
    const n = rawControl > 127 ? rawControl - 256 : rawControl;
    if (n >= 0) {
      const count = n + 1;
      if (pos + count > end || outPos + count > expectedBytes) {
        return null;
      }
      out.set(src.subarray(pos, pos + count), outPos);
      pos += count;
      outPos += count;
    } else if (n >= -127) {
      const count = 1 - n;
      if (pos >= end || outPos + count > expectedBytes) {
        return null;
      }
      const value = src[pos++];
      out.fill(value, outPos, outPos + count);
      outPos += count;
    }
    // n === -128 is a PackBits no-op.
  }

  return outPos === expectedBytes ? out : null;
}

function decodeAbrPixels(
  reader: BinaryReader,
  entryEnd: number,
  width: number,
  height: number,
  depth: number,
  compression: number,
): Uint8Array | null {
  if (
    width < 1 ||
    height < 1 ||
    width > MAX_RASTER_DIM ||
    height > MAX_RASTER_DIM ||
    (depth !== 8 && depth !== 16) ||
    (compression !== 0 && compression !== 1)
  ) {
    return null;
  }

  const bytesPerSample = depth === 16 ? 2 : 1;
  const rowBytes = width * bytesPerSample;
  const totalBytes = rowBytes * height;
  if (entryEnd > reader.length || reader.offset > entryEnd) {
    return null;
  }

  let rawData: Uint8Array;
  if (compression === 0) {
    if (reader.offset + totalBytes > entryEnd) {
      return null;
    }
    rawData = reader.bytes.subarray(reader.offset, reader.offset + totalBytes);
    reader.offset += totalBytes;
  } else {
    const countsBytes = height * 2;
    if (reader.offset + countsBytes > entryEnd) {
      return null;
    }
    const rowCounts = new Uint16Array(height);
    const minEncodedRowBytes = Math.ceil(rowBytes / 128) * 2;
    let totalEncodedBytes = 0;
    for (let y = 0; y < height; y++) {
      const c = reader.readU16BE();
      if (c === null || c < minEncodedRowBytes) return null;
      rowCounts[y] = c;
      totalEncodedBytes += c;
    }
    if (totalEncodedBytes > entryEnd - reader.offset) {
      return null;
    }
    rawData = new Uint8Array(totalBytes);
    for (let y = 0; y < height; y++) {
      const count = rowCounts[y];
      const row = decodePackBitsRow(reader.bytes, reader.offset, count, rowBytes);
      if (!row) return null;
      rawData.set(row, y * rowBytes);
      reader.offset += count;
    }
  }

  const pixelCount = width * height;
  const alpha = new Uint8Array(pixelCount);
  if (depth === 8) {
    alpha.set(rawData);
  } else {
    let maxVal = 0;
    const view = new DataView(rawData.buffer, rawData.byteOffset, rawData.byteLength);
    for (let i = 0; i < pixelCount; i++) {
      const v = view.getUint16(i * 2, false);
      if (v > maxVal) maxVal = v;
    }
    const scale = maxVal > 32768 ? 65535 : 32768;
    for (let i = 0; i < pixelCount; i++) {
      const v = view.getUint16(i * 2, false);
      alpha[i] = clamp(Math.round((v * 255) / scale), 0, 255);
    }
  }
  return alpha;
}

function extractAbrDescSpacings(blockBytes: Uint8Array): number[] {
  // Matches Photoshop Action Descriptor pattern: "Spcn" + "UntF" + "#Prc" + float64BE
  const marker = [0x53, 0x70, 0x63, 0x6e, 0x55, 0x6e, 0x74, 0x46, 0x23, 0x50, 0x72, 0x63];
  const spacings: number[] = [];
  if (blockBytes.length < marker.length + 8) return spacings;
  const view = new DataView(blockBytes.buffer, blockBytes.byteOffset, blockBytes.byteLength);
  const limit = blockBytes.length - marker.length - 8;
  for (let i = 0; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < marker.length; j++) {
      if (blockBytes[i + j] !== marker[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const pct = view.getFloat64(i + marker.length, false);
    if (Number.isFinite(pct) && pct > 0 && pct <= 1000) {
      spacings.push(clamp(pct / 100, 0.1, 4.0));
    }
    i += marker.length + 7;
  }
  return spacings;
}

async function parsePhotoshopAbr(bytes: Uint8Array, fileName: string): Promise<ExternalImportResult> {
  const reader = new BinaryReader(bytes);
  const version = reader.readU16BE();
  if (version === null) {
    return { ok: false, error: 'Invalid Photoshop .abr file: header is truncated.' };
  }

  const baseName = sanitizeLabel(stripExtension(fileName), 'ABR Brush');
  const candidates: ImportedBrushCandidate[] = [];
  const warnings: string[] = [];
  let totalDiscovered = 0;

  if (version === 1 || version === 2) {
    const count = reader.readU16BE();
    if (count === null) {
      return { ok: false, error: 'Invalid Photoshop .abr file: missing brush count.' };
    }
    for (let i = 0; i < count; i++) {
      const brushType = reader.readU16BE();
      const brushSize = reader.readU32BE();
      if (brushType === null || brushSize === null) break;
      const entryStart = reader.offset;
      const entryEnd = entryStart + brushSize;
      if (entryEnd > reader.length) {
        warnings.push(`Stopped early at brush entry ${i + 1}: truncated record.`);
        break;
      }

      if (brushType === 2) {
        const misc = reader.readU32BE();
        const spacing = reader.readU16BE();
        let entryName = `${baseName} ${totalDiscovered + 1}`;
        if (version === 2) {
          const decodedName = reader.readUtf16BeString();
          if (decodedName && decodedName.trim().length > 0) {
            entryName = decodedName;
          }
        }
        const antialias = reader.readU8();
        // shortBounds: top, left, bottom, right (4 * i16)
        const sOk = reader.skip(8);
        const top = reader.readI32BE();
        const left = reader.readI32BE();
        const bottom = reader.readI32BE();
        const right = reader.readI32BE();
        const depth = reader.readU16BE();
        const compression = reader.readU8();

        if (
          misc === null ||
          spacing === null ||
          antialias === null ||
          !sOk ||
          top === null ||
          left === null ||
          bottom === null ||
          right === null ||
          depth === null ||
          compression === null
        ) {
          warnings.push(`Skipped malformed brush entry ${i + 1}.`);
          reader.seek(entryEnd);
          continue;
        }

        const width = right - left;
        const height = bottom - top;
        const alpha = decodeAbrPixels(reader, entryEnd, width, height, depth, compression);
        if (!alpha) {
          warnings.push(`Skipped unsupported brush entry ${i + 1} (${width}x${height}, ${depth}-bit).`);
          reader.seek(entryEnd);
          continue;
        }

        totalDiscovered += 1;
        if (candidates.length < MAX_IMPORT_BATCH) {
          const tipDataUrl = await encodeAlphaMaskToPngDataUrl(width, height, alpha);
          if (tipDataUrl) {
            const candidate = buildValidatedCandidate({
              format: 'photoshop-abr',
              name: entryName,
              index: candidates.length,
              tipDataUrl,
              base: {
                category: 'custom',
                builder: 'textured-ribbon',
                grainTextureId: 'solid',
                defaultMaterialMode: 'shaded',
                defaultSize: 0.08,
                defaultOpacity: 1,
                spacing: clamp(spacing / 100, 0.1, 4.0),
                description: `Imported from Photoshop .abr v${version} (${width}x${height})`,
              },
            });
            if (candidate) candidates.push(candidate);
          } else {
            warnings.push(`Failed to encode tip image for "${sanitizeLabel(entryName, 'Brush')}".`);
          }
        }
      }
      reader.seek(entryEnd);
    }
  } else if (version >= 6 && version <= 10) {
    const subVersion = reader.readU16BE();
    if (subVersion !== 1 && subVersion !== 2) {
      return {
        ok: false,
        error: `Unsupported Photoshop .abr subversion: ${String(subVersion)}.`,
      };
    }

    let foundSamp = false;
    const descSpacings: number[] = [];
    while (reader.remaining >= 12) {
      const sig = reader.readAscii(4);
      const key = reader.readAscii(4);
      const blockLen = reader.readU32BE();
      if (sig !== '8BIM' || key === null || blockLen === null) {
        break;
      }
      const blockStart = reader.offset;
      const blockEnd = blockStart + blockLen;
      const nextBlock = blockStart + ((blockLen + 3) & ~3);
      if (blockEnd > reader.length) {
        warnings.push(`Truncated 8BIM "${key}" block encountered.`);
        break;
      }

      if (key === 'desc') {
        const blockSlice = bytes.subarray(blockStart, blockEnd);
        descSpacings.push(...extractAbrDescSpacings(blockSlice));
      } else if (key === 'samp') {
        foundSamp = true;
        while (reader.offset + 4 <= blockEnd) {
          const brushLen = reader.readU32BE();
          if (brushLen === null) break;
          const entryStart = reader.offset;
          const entryEnd = entryStart + brushLen;
          const nextEntry = entryStart + ((brushLen + 3) & ~3);
          if (entryEnd > blockEnd) {
            warnings.push('Stopped early inside samp block: truncated brush entry.');
            break;
          }

          const rawId = reader.readPascalString();
          const preambleLen = subVersion === 1 ? 10 : 264;
          const headerWithinEntry =
            rawId !== null &&
            reader.offset <= entryEnd &&
            reader.offset + preambleLen + 19 <= entryEnd;
          const preambleOk = headerWithinEntry && reader.skip(preambleLen);
          const top = reader.readI32BE();
          const left = reader.readI32BE();
          const bottom = reader.readI32BE();
          const right = reader.readI32BE();
          const depth = reader.readU16BE();
          const compression = reader.readU8();

          if (
            !preambleOk ||
            top === null ||
            left === null ||
            bottom === null ||
            right === null ||
            depth === null ||
            compression === null
          ) {
            warnings.push('Skipped malformed sampled brush record in ABR.');
            if (nextEntry > entryStart && nextEntry <= blockEnd) {
              reader.seek(nextEntry);
              continue;
            }
            break;
          }

          const width = right - left;
          const height = bottom - top;
          const alpha = decodeAbrPixels(reader, entryEnd, width, height, depth, compression);
          if (!alpha) {
            warnings.push(`Skipped unsupported ABR tip (${width}x${height}, ${depth}-bit).`);
          } else {
            totalDiscovered += 1;
            if (candidates.length < MAX_IMPORT_BATCH) {
              const cleanRawId = (rawId ?? '').trim();
              const label =
                cleanRawId.length > 0 && !UUID_RE.test(cleanRawId)
                  ? cleanRawId
                  : `${baseName} ${totalDiscovered}`;
              const tipDataUrl = await encodeAlphaMaskToPngDataUrl(width, height, alpha);
              if (tipDataUrl) {
                const candidate = buildValidatedCandidate({
                  format: 'photoshop-abr',
                  name: label,
                  index: candidates.length,
                  tipDataUrl,
                  base: {
                    category: 'custom',
                    builder: 'textured-ribbon',
                    grainTextureId: 'solid',
                    defaultMaterialMode: 'shaded',
                    defaultSize: 0.08,
                    defaultOpacity: 1,
                    spacing: 0.35,
                    description: `Imported from Photoshop .abr v${version} (${width}x${height})`,
                  },
                });
                if (candidate) candidates.push(candidate);
              } else {
                warnings.push(`Failed to encode ABR tip "${sanitizeLabel(label, 'Brush')}".`);
              }
            }
          }

          if (nextEntry <= blockEnd) {
            reader.seek(nextEntry);
          } else {
            break;
          }
        }
      }

      if (nextBlock <= reader.length) {
        reader.seek(nextBlock);
      } else {
        break;
      }
    }

    if (!foundSamp) {
      return { ok: false, error: 'No sampled brush tips ("samp" block) found in this .abr file.' };
    }

    if (descSpacings.length > 0) {
      for (let i = 0; i < candidates.length && i < descSpacings.length; i++) {
        const updated = parseCustomBrushDefinition({
          ...candidates[i].baseDefinition,
          spacing: descSpacings[i],
        });
        if (updated.ok) {
          candidates[i] = {
            ...candidates[i],
            baseDefinition: updated.brush,
          };
        }
      }
    }
  } else {
    return {
      ok: false,
      error: `Unsupported Photoshop .abr version: ${version}. Supported versions: 1, 2, and 6 to 10.`,
    };
  }

  if (candidates.length === 0) {
    return { ok: false, error: 'No readable brush tips were found in this Photoshop .abr file.' };
  }

  return {
    ok: true,
    format: 'photoshop-abr',
    candidates,
    warnings,
    truncatedCount: Math.max(0, totalDiscovered - candidates.length),
  };
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function isSafeZipPath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/') || path.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  const parts = path.replace(/\\/g, '/').split('/');
  return parts.every((part) => part !== '..');
}

function parseZipDirectory(bytes: Uint8Array): { ok: true; entries: ZipEntry[] } | { ok: false; error: string } {
  if (bytes.length < 22) {
    return { ok: false, error: 'Invalid or corrupted ZIP archive.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, error: 'Invalid ZIP archive: end of central directory record not found.' };
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    return { ok: false, error: 'Invalid ZIP archive: central directory is out of bounds.' };
  }

  const reader = new BinaryReader(bytes.subarray(cdOffset, cdOffset + cdSize));
  const entries: ZipEntry[] = [];
  let declaredTotal = 0;

  for (let i = 0; i < totalEntries; i++) {
    const sig = reader.readU32LE();
    if (sig !== 0x02014b50) {
      return { ok: false, error: 'Invalid ZIP archive: malformed central directory entry.' };
    }
    if (!reader.skip(6)) {
      return { ok: false, error: 'Invalid ZIP archive: truncated central directory entry.' };
    }
    const compressionMethod = reader.readU16LE();
    if (!reader.skip(8)) {
      return { ok: false, error: 'Invalid ZIP archive: truncated central directory metadata.' };
    }
    const compressedSize = reader.readU32LE();
    const uncompressedSize = reader.readU32LE();
    const nameLen = reader.readU16LE();
    const extraLen = reader.readU16LE();
    const commentLen = reader.readU16LE();
    if (!reader.skip(8)) {
      return { ok: false, error: 'Invalid ZIP archive: truncated central directory offset.' };
    }
    const localHeaderOffset = reader.readU32LE();

    if (
      compressionMethod === null ||
      compressedSize === null ||
      uncompressedSize === null ||
      nameLen === null ||
      extraLen === null ||
      commentLen === null ||
      localHeaderOffset === null
    ) {
      return { ok: false, error: 'Invalid ZIP archive: truncated central directory fields.' };
    }

    const nameBytes = reader.readBytes(nameLen);
    if (!nameBytes || !reader.skip(extraLen) || !reader.skip(commentLen)) {
      return { ok: false, error: 'Invalid ZIP archive: central directory name out of bounds.' };
    }

    const rawName = utf8Decoder.decode(nameBytes).replace(/\\/g, '/').replace(/^\.\//, '');
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      return {
        ok: false,
        error: `Archive entry "${sanitizeLabel(rawName, 'entry')}" exceeds the 8 MB per-file safety limit.`,
      };
    }
    declaredTotal += uncompressedSize;
    if (declaredTotal > MAX_ZIP_TOTAL_BYTES) {
      return {
        ok: false,
        error: 'Archive exceeds the 48 MB total decompressed safety limit.',
      };
    }
    if (!isSafeZipPath(rawName) || rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) {
      continue;
    }

    entries.push({
      name: rawName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  return { ok: true, entries };
}

async function readZipEntryData(
  archive: Uint8Array,
  entry: ZipEntry,
  budget: { used: number },
): Promise<{ ok: true; data: Uint8Array } | { ok: false; error: string }> {
  const local = new BinaryReader(archive);
  if (!local.seek(entry.localHeaderOffset)) {
    return { ok: false, error: `Invalid ZIP local header offset for "${entry.name}".` };
  }
  const sig = local.readU32LE();
  if (sig !== 0x04034b50 || !local.skip(22)) {
    return { ok: false, error: `Corrupted ZIP local header for "${entry.name}".` };
  }
  const nameLen = local.readU16LE();
  const extraLen = local.readU16LE();
  if (nameLen === null || extraLen === null || !local.skip(nameLen) || !local.skip(extraLen)) {
    return { ok: false, error: `Truncated ZIP local header for "${entry.name}".` };
  }
  const compSlice = local.readBytes(entry.compressedSize);
  if (!compSlice) {
    return { ok: false, error: `Truncated ZIP payload for "${entry.name}".` };
  }

  if (entry.compressionMethod === 0) {
    if (compSlice.length > MAX_ZIP_ENTRY_BYTES || budget.used + compSlice.length > MAX_ZIP_TOTAL_BYTES) {
      return { ok: false, error: 'Archive exceeds safe uncompressed size limit.' };
    }
    budget.used += compSlice.length;
    return { ok: true, data: compSlice };
  }

  if (entry.compressionMethod !== 8) {
    return {
      ok: false,
      error: `Unsupported ZIP compression method ${entry.compressionMethod} in "${entry.name}".`,
    };
  }
  if (typeof DecompressionStream !== 'function') {
    return {
      ok: false,
      error: 'Deflate decompression is unavailable in this runtime environment.',
    };
  }

  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writePromise = writer
      .write(toArrayBufferBytes(compSlice))
      .then(() => writer.close())
      .catch(() => {
        // Reader cancellation or malformed deflate stream is handled below.
      });

    const streamReader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { done, value } = await streamReader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ZIP_ENTRY_BYTES) {
        await streamReader.cancel().catch(() => {});
        await writePromise;
        return {
          ok: false,
          error: `Decompressed entry "${sanitizeLabel(entry.name, 'entry')}" exceeded the 8 MB safety limit.`,
        };
      }
      if (budget.used + total > MAX_ZIP_TOTAL_BYTES) {
        await streamReader.cancel().catch(() => {});
        await writePromise;
        return {
          ok: false,
          error: 'Archive exceeded the 48 MB total decompressed safety limit.',
        };
      }
      chunks.push(value);
    }

    await writePromise;
    budget.used += total;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, data: out };
  } catch {
    return { ok: false, error: `Failed to decompress ZIP entry "${entry.name}".` };
  }
}

function parseBrushsetPlistOrder(data: Uint8Array): { packName?: string; brushIds: string[] } {
  const text = utf8Decoder.decode(data);
  const brushIds: string[] = [];
  const brushesBlock = /<key>\s*brushes\s*<\/key>\s*<array>([\s\S]*?)<\/array>/i.exec(text);
  if (brushesBlock) {
    const strRe = /<string>([\s\S]*?)<\/string>/gi;
    let m: RegExpExecArray | null;
    while ((m = strRe.exec(brushesBlock[1])) !== null) {
      const id = m[1].trim();
      if (id.length > 0) brushIds.push(id);
    }
  }
  const nameMatch = /<key>\s*name\s*<\/key>\s*<string>([\s\S]*?)<\/string>/i.exec(text);
  const packName = nameMatch ? sanitizeLabel(nameMatch[1], '') : undefined;
  return { packName: packName || undefined, brushIds };
}

interface ProcreateArchiveMetadata {
  name: string | null;
  defaultSize?: number;
  defaultOpacity?: number;
  spacing?: number;
  jitterOffset?: number;
  jitterScale?: number;
  pressureSizeInfluence?: number;
  pressureOpacityInfluence?: number;
  nibAngle?: number;
  taperStart?: number;
  taperEnd?: number;
  bristleCount?: number;
}

function readPlistNumber(text: string, key: string): number | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `<key>\\s*${escaped}\\s*<\\/key>\\s*<(?:real|integer)>\\s*([+-]?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\s*<\\/(?:real|integer)>`,
    'i',
  );
  const match = re.exec(text);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractNameFromBrushArchive(data: Uint8Array): string | null {
  const utf8Text = utf8Decoder.decode(data);
  const xmlMatch = /<key>\s*name\s*<\/key>\s*<string>([^<]{1,120})<\/string>/i.exec(utf8Text);
  if (xmlMatch) {
    const cleaned = sanitizeLabel(unescapeXmlEntities(xmlMatch[1]), '');
    if (cleaned.length > 0 && !cleaned.startsWith('$') && !UUID_RE.test(cleaned)) {
      return cleaned;
    }
  }

  const text = latin1Decoder.decode(data);
  // Fallback for NSKeyedArchiver binary plists: look for a readable label near the name marker.
  const markers = ['name', 'title'];
  for (const marker of markers) {
    const idx = text.indexOf(marker);
    if (idx < 0) continue;
    const window = text.slice(Math.max(0, idx - 24), Math.min(text.length, idx + 96));
    const matches = window.match(/[A-Za-z][A-Za-z0-9 _'-]{2,48}/g) ?? [];
    for (const candidate of matches) {
      const cleaned = candidate.trim();
      if (
        /^(name|title|class|objects|archiver|version|ns[a-z]+|bplist|valkyrie|silicon|keyedarchiver)$/i.test(
          cleaned,
        )
      ) {
        continue;
      }
      if (!UUID_RE.test(cleaned)) {
        return sanitizeLabel(cleaned, '');
      }
    }
  }
  return null;
}

function extractMetadataFromBrushArchive(data: Uint8Array): ProcreateArchiveMetadata {
  const meta: ProcreateArchiveMetadata = {
    name: extractNameFromBrushArchive(data),
  };
  const text = utf8Decoder.decode(data);
  if (!/<plist\b/i.test(text) && !/<dict\b/i.test(text)) {
    return meta;
  }

  const paintSize = readPlistNumber(text, 'paintSize');
  if (paintSize !== null) {
    meta.defaultSize = clamp(paintSize * 0.5, 0.008, 0.5);
  }
  const paintOpacity = readPlistNumber(text, 'paintOpacity');
  if (paintOpacity !== null) {
    meta.defaultOpacity = clamp(paintOpacity, 0.01, 1);
  }
  const plotSpacing = readPlistNumber(text, 'plotSpacing');
  if (plotSpacing !== null) {
    meta.spacing = clamp(plotSpacing, 0.1, 4.0);
  }
  const plotJitter = readPlistNumber(text, 'plotJitter');
  if (plotJitter !== null) {
    meta.jitterOffset = clamp(plotJitter, 0, 3.0);
  }
  const dynamicsJitterSize = readPlistNumber(text, 'dynamicsJitterSize');
  if (dynamicsJitterSize !== null) {
    meta.jitterScale = clamp(dynamicsJitterSize, 0, 2.0);
  }
  const maxSize = readPlistNumber(text, 'maxSize');
  const minSize = readPlistNumber(text, 'minSize');
  if (maxSize !== null && minSize !== null) {
    meta.pressureSizeInfluence = clamp(maxSize - minSize, 0, 1);
  }
  const maxOpacity = readPlistNumber(text, 'maxOpacity');
  const minOpacity = readPlistNumber(text, 'minOpacity');
  if (maxOpacity !== null && minOpacity !== null) {
    meta.pressureOpacityInfluence = clamp(maxOpacity - minOpacity, 0, 1);
  }
  const shapeOrientation = readPlistNumber(text, 'shapeOrientation');
  if (shapeOrientation !== null && Math.abs(shapeOrientation) > 1e-4) {
    meta.nibAngle = clamp(shapeOrientation, -Math.PI, Math.PI);
  }
  const taperStartLength = readPlistNumber(text, 'taperStartLength');
  if (taperStartLength !== null) {
    meta.taperStart = clamp(taperStartLength, 0, 0.5);
  }
  const taperEndLength = readPlistNumber(text, 'taperEndLength');
  if (taperEndLength !== null) {
    meta.taperEnd = clamp(taperEndLength, 0, 0.5);
  }
  const shapeCount = readPlistNumber(text, 'shapeCount');
  if (shapeCount !== null && shapeCount >= 2) {
    meta.bristleCount = Math.round(clamp(shapeCount, 2, 16));
  }

  return meta;
}

async function parseProcreateArchive(
  bytes: Uint8Array,
  fileName: string,
  hintedFormat: 'procreate-brush' | 'procreate-brushset' | null,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  const dir = parseZipDirectory(bytes);
  if (!dir.ok) {
    return dir;
  }

  const entries = dir.entries;
  const brushsetPlist = entries.find((e) => e.name.toLowerCase().endsWith('brushset.plist'));
  const format: ExternalBrushFormat =
    hintedFormat ?? (brushsetPlist ? 'procreate-brushset' : 'procreate-brush');

  const baseName = sanitizeLabel(stripExtension(fileName), format === 'procreate-brushset' ? 'Brushset' : 'Procreate Brush');
  const budget = { used: 0 };
  const warnings: string[] = [];

  let orderedFolders: string[] = [];
  if (brushsetPlist) {
    const plistRes = await readZipEntryData(bytes, brushsetPlist, budget);
    if (!plistRes.ok) return plistRes;
    const parsedPlist = parseBrushsetPlistOrder(plistRes.data);
    orderedFolders = parsedPlist.brushIds;
  }

  const groups = new Map<
    string,
    { shape?: ZipEntry; grain?: ZipEntry; archive?: ZipEntry; fallbackPng?: ZipEntry }
  >();

  for (const entry of entries) {
    const slash = entry.name.lastIndexOf('/');
    const folder = slash >= 0 ? entry.name.slice(0, slash) : '';
    const leaf = (slash >= 0 ? entry.name.slice(slash + 1) : entry.name).toLowerCase();
    let bucket = groups.get(folder);
    if (!bucket) {
      bucket = {};
      groups.set(folder, bucket);
    }
    if (leaf === 'shape.png') bucket.shape = entry;
    else if (leaf === 'grain.png') bucket.grain = entry;
    else if (leaf === 'brush.archive') bucket.archive = entry;
    else if (leaf.endsWith('.png') && !leaf.includes('thumbnail') && !bucket.fallbackPng) {
      bucket.fallbackPng = entry;
    }
  }

  const relevantFolders: string[] = [];
  const used = new Set<string>();

  for (const id of orderedFolders) {
    for (const key of groups.keys()) {
      const folderLeaf = key.split('/').pop() ?? key;
      if (folderLeaf === id && !used.has(key)) {
        const g = groups.get(key);
        if (g && (g.shape || g.grain || g.archive)) {
          relevantFolders.push(key);
          used.add(key);
        }
      }
    }
  }

  for (const [key, g] of groups.entries()) {
    if (used.has(key)) continue;
    if (g.shape || g.grain || g.archive) {
      relevantFolders.push(key);
      used.add(key);
    }
  }

  if (relevantFolders.length === 0) {
    return { ok: false, error: 'No Procreate brush data (Shape.png, Grain.png, or Brush.archive) found in archive.' };
  }

  const totalDiscovered = relevantFolders.length;
  const slice = relevantFolders.slice(0, MAX_IMPORT_BATCH);
  const candidates: ImportedBrushCandidate[] = [];

  for (let i = 0; i < slice.length; i++) {
    const folder = slice[i];
    const group = groups.get(folder)!;
    const itemWarnings: string[] = [];

    let tipDataUrl: string | undefined;
    const imageEntry = group.shape ?? group.grain ?? group.fallbackPng;
    if (imageEntry) {
      const imgRes = await readZipEntryData(bytes, imageEntry, budget);
      if (!imgRes.ok) return imgRes;
      const normalized = await normalizePngBytesToTipDataUrl(imgRes.data, options);
      if (normalized.dataUrl) {
        tipDataUrl = normalized.dataUrl;
      } else if (normalized.warning) {
        itemWarnings.push(normalized.warning);
        warnings.push(normalized.warning);
      }
    } else {
      itemWarnings.push('No Shape.png or Grain.png found; using default texture.');
    }

    let archiveMeta: ProcreateArchiveMetadata = { name: null };
    if (group.archive) {
      const archRes = await readZipEntryData(bytes, group.archive, budget);
      if (!archRes.ok) return archRes;
      archiveMeta = extractMetadataFromBrushArchive(archRes.data);
    }

    const folderLeaf = folder.split('/').pop() ?? '';
    const folderLabel =
      folderLeaf.length > 0 && !UUID_RE.test(folderLeaf) ? folderLeaf : '';
    const resolvedName =
      archiveMeta.name ??
      folderLabel ??
      (totalDiscovered === 1 ? baseName : `${baseName} ${i + 1}`);
    const finalName =
      resolvedName.length > 0
        ? resolvedName
        : totalDiscovered === 1
          ? baseName
          : `${baseName} ${i + 1}`;

    const candidate = buildValidatedCandidate({
      format,
      name: finalName,
      index: i,
      tipDataUrl,
      warnings: itemWarnings,
      base: {
        category: 'custom',
        builder: archiveMeta.bristleCount && archiveMeta.bristleCount >= 2 ? 'multi-bristle' : 'textured-ribbon',
        grainTextureId: group.shape ? 'solid' : group.grain ? 'charcoal' : 'solid',
        defaultMaterialMode: 'shaded',
        defaultSize: archiveMeta.defaultSize ?? 0.08,
        defaultOpacity: archiveMeta.defaultOpacity ?? 1,
        spacing: archiveMeta.spacing ?? 0.35,
        ...(archiveMeta.jitterOffset !== undefined ? { jitterOffset: archiveMeta.jitterOffset } : {}),
        ...(archiveMeta.jitterScale !== undefined ? { jitterScale: archiveMeta.jitterScale } : {}),
        ...(archiveMeta.pressureSizeInfluence !== undefined
          ? { pressureSizeInfluence: archiveMeta.pressureSizeInfluence }
          : {}),
        ...(archiveMeta.pressureOpacityInfluence !== undefined
          ? { pressureOpacityInfluence: archiveMeta.pressureOpacityInfluence }
          : {}),
        ...(archiveMeta.nibAngle !== undefined ? { nibAngle: archiveMeta.nibAngle } : {}),
        ...(archiveMeta.taperStart !== undefined ? { taperStart: archiveMeta.taperStart } : {}),
        ...(archiveMeta.taperEnd !== undefined ? { taperEnd: archiveMeta.taperEnd } : {}),
        ...(archiveMeta.bristleCount !== undefined ? { bristleCount: archiveMeta.bristleCount } : {}),
        description: `Imported from Procreate ${format === 'procreate-brushset' ? '.brushset' : '.brush'}`,
      },
    });
    if (candidate) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 0) {
    return { ok: false, error: 'Failed to extract any valid brushes from the Procreate archive.' };
  }

  return {
    ok: true,
    format,
    candidates,
    warnings,
    truncatedCount: Math.max(0, totalDiscovered - candidates.length),
  };
}

export function apply3DConversionMode(
  candidate: ImportedBrushCandidate,
  mode: Conversion3DMode,
  customName?: string,
): CustomBrushDefinition {
  const base = candidate.baseDefinition;
  const trimmedName = customName?.trim();
  const next: CustomBrushDefinition = {
    ...base,
    name: trimmedName && trimmedName.length > 0 ? trimmedName : candidate.name,
    isBuiltIn: false,
  };

  if (candidate.tipDataUrl && isValidCustomTipDataUrl(candidate.tipDataUrl)) {
    next.customTipDataUrl = candidate.tipDataUrl;
  }

  switch (mode) {
    case 'textured-ribbon':
      next.builder = 'textured-ribbon';
      next.spacing = clamp(base.spacing ?? 0.6, 0.1, 1.0);
      next.taperStart = base.taperStart ?? 0.08;
      next.taperEnd = base.taperEnd ?? 0.12;
      break;
    case 'tube':
      next.builder = 'tube';
      next.tubeProfile = base.tubeProfile ?? 'round';
      next.tubeSides = base.tubeSides ?? 10;
      next.bevelDepth = base.bevelDepth ?? 0.3;
      break;
    case 'scatter':
      next.builder = 'scatter';
      next.spacing = clamp(Math.max(base.spacing ?? 0.55, 0.35), 0.1, 4.0);
      next.jitterScale = base.jitterScale ?? 0.35;
      next.jitterRotation = base.jitterRotation ?? 0.85;
      next.jitterOffset = clamp(Math.max(base.jitterOffset ?? 0.35, 0.25), 0, 3.0);
      break;
    case 'multi-bristle':
      next.builder = 'multi-bristle';
      next.bristleCount = base.bristleCount ?? 6;
      next.bristleSpread = base.bristleSpread ?? 1.25;
      break;
  }

  const parsed = parseCustomBrushDefinition(next);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.brush;
}

async function inflateZlibBytes(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'function') {
    return null;
  }
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(data as unknown as BufferSource).catch(() => {});
    writer.close().catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_ZIP_ENTRY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

function unescapeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function readXmlParam(xml: string, paramName: string): string | null {
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<param\\b[^>]*\\sname=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/param>`, 'i');
  const match = re.exec(xml);
  if (!match) return null;
  const raw = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
  return cdata ? cdata[1] : unescapeXmlEntities(raw);
}

/**
 * Pure-data Krita .kpp parser (reads PNG tEXt / zTXt "preset" XML metadata only;
 * never executes code or loads external XML entities).
 */
async function parseKritaKpp(
  bytes: Uint8Array,
  fileName: string,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (bytes.length < 33 || !hasPngSignature(bytes)) {
    return {
      ok: false,
      error: 'Invalid Krita .kpp file: missing PNG header signature.',
    };
  }

  const reader = new BinaryReader(bytes);
  reader.seek(8);
  let presetXml: string | null = null;
  let chunkGuard = 0;

  while (reader.remaining >= 12 && chunkGuard < 2048) {
    chunkGuard += 1;
    const len = reader.readU32BE();
    const typeBytes = reader.readBytes(4);
    if (len === null || !typeBytes || len > MAX_ZIP_ENTRY_BYTES || reader.remaining < len + 4) {
      return {
        ok: false,
        error: 'Corrupted Krita .kpp PNG chunk structure.',
      };
    }
    const type = latin1Decoder.decode(typeBytes);
    const chunkData = reader.readBytes(len);
    const crcVal = reader.readU32BE();
    if (!chunkData || crcVal === null) break;

    if (type === 'tEXt' || type === 'zTXt') {
      const nulIdx = chunkData.indexOf(0);
      if (nulIdx > 0) {
        const keyword = latin1Decoder.decode(chunkData.subarray(0, nulIdx)).toLowerCase();
        if (keyword === 'preset') {
          if (type === 'tEXt') {
            presetXml = utf8Decoder.decode(chunkData.subarray(nulIdx + 1));
          } else if (nulIdx + 2 < chunkData.length && chunkData[nulIdx + 1] === 0) {
            const inflated = await inflateZlibBytes(chunkData.subarray(nulIdx + 2));
            if (inflated) {
              presetXml = utf8Decoder.decode(inflated);
            }
          }
          break;
        }
      }
    }
    if (type === 'IEND') break;
  }

  if (!presetXml || !/<Preset\b/i.test(presetXml)) {
    return {
      ok: false,
      error: 'Invalid Krita .kpp file: missing embedded "preset" XML metadata chunk.',
    };
  }

  const baseName = stripExtension(fileName);
  const warnings: string[] = [];

  const presetTagMatch = /<Preset\b([^>]*)>/i.exec(presetXml);
  const presetAttrs = presetTagMatch ? presetTagMatch[1] : '';
  const nameMatch = /\bname=["']([^"']+)["']/i.exec(presetAttrs);
  const paintopMatch = /\bpaintopid=["']([^"']+)["']/i.exec(presetAttrs);
  const brushName = nameMatch ? unescapeXmlEntities(nameMatch[1]) : baseName;
  const paintopId = (paintopMatch ? paintopMatch[1] : 'paintbrush').toLowerCase();

  let builder: BrushGeometryKind = 'textured-ribbon';
  let grain: GrainTextureId = 'solid';
  if (paintopId.includes('smudge') || paintopId.includes('deform') || paintopId.includes('clone')) {
    builder = 'textured-ribbon';
    grain = 'oil-bristle';
    warnings.push(
      `Krita "${paintopId}" pixel mixing/deform engine is approximated as a 3D textured brush in Gurat.`,
    );
  } else if (paintopId.includes('bristle') || paintopId.includes('hairy')) {
    builder = 'multi-bristle';
    grain = 'bristle';
  } else if (paintopId.includes('spray')) {
    builder = 'scatter';
    grain = 'spray';
  } else if (paintopId.includes('sketch')) {
    builder = 'harmony-web';
    grain = 'pencil';
  } else if (paintopId.includes('hatch')) {
    builder = 'textured-ribbon';
    grain = 'crosshatch';
  }

  const guratGrainParam = readXmlParam(presetXml, 'gurat_grain');
  if (guratGrainParam) {
    grain = guratGrainParam as GrainTextureId;
  }

  const opacityRaw = Number(readXmlParam(presetXml, 'OpacityValue') ?? NaN);
  const defaultOpacity = Number.isFinite(opacityRaw) ? clamp(opacityRaw, 0.05, 1) : 1;

  const brushDef = readXmlParam(presetXml, 'brush_definition') ?? '';
  const radiusMatch = /\bradius=["']([0-9.]+)["']/i.exec(brushDef);
  const diameterMatch = /\bdiameter=["']([0-9.]+)["']/i.exec(brushDef);
  const spacingMatch = /\bspacing=["']([0-9.]+)["']/i.exec(brushDef);
  const angleMatch = /\bangle=["'](-?[0-9.]+)["']/i.exec(brushDef);
  const fadeMatch = /\b(?:hfade|fade)=["']([0-9.]+)["']/i.exec(brushDef);

  const diameterPx = diameterMatch
    ? Number(diameterMatch[1])
    : radiusMatch
      ? Number(radiusMatch[1]) * 2
      : 32;
  const defaultSize = Number.isFinite(diameterPx)
    ? clamp(diameterPx / 500, 0.008, 0.45)
    : 0.06;
  const spacing = spacingMatch && Number.isFinite(Number(spacingMatch[1]))
    ? clamp(Number(spacingMatch[1]) * 2.5, 0.1, 4.0)
    : 0.55;
  const angle = Number(angleMatch?.[1]);
  // Earlier Gurat exports used radius and degrees. Krita stores diameter and radians.
  const nibAngle = Number.isFinite(angle)
    ? clamp(radiusMatch && !diameterMatch ? (angle * Math.PI) / 180 : angle, -Math.PI, Math.PI)
    : undefined;
  if (fadeMatch && Number.isFinite(Number(fadeMatch[1])) && Number(fadeMatch[1]) < 0.75 && grain === 'solid') {
    grain = 'charcoal';
  }

  const pSizeFlag = readXmlParam(presetXml, 'PressureSize');
  const pSizeVal = Number(readXmlParam(presetXml, 'PressureSizeInfluence') ?? NaN);
  const pressureSizeInfluence = Number.isFinite(pSizeVal)
    ? clamp(pSizeVal, 0, 1)
    : pSizeFlag === 'false'
      ? 0
      : 0.65;

  const pOpFlag = readXmlParam(presetXml, 'PressureOpacity');
  const pOpVal = Number(readXmlParam(presetXml, 'PressureOpacityInfluence') ?? NaN);
  const pressureOpacityInfluence = Number.isFinite(pOpVal)
    ? clamp(pOpVal, 0, 1)
    : pOpFlag === 'true'
      ? 0.45
      : 0;

  const pCurveVal = Number(readXmlParam(presetXml, 'PressureCurve') ?? NaN);
  const pressureCurve = Number.isFinite(pCurveVal) ? clamp(pCurveVal, 0.35, 2.5) : 1.0;

  const tiltVal = Number(readXmlParam(presetXml, 'TiltSizeInfluence'));
  const tiltSizeInfluence = Number.isFinite(tiltVal) ? clamp(tiltVal, 0, 1) : 0;

  const scatterVal = Number(readXmlParam(presetXml, 'Scatter/scatterAmount'));
  const jitterOffset = Number.isFinite(scatterVal) && scatterVal > 0 ? clamp(scatterVal * 2, 0, 3) : 0;
  if (jitterOffset > 0.35 && builder === 'textured-ribbon') {
    builder = 'scatter';
  }

  // Optional embedded base64 PNG resource inside Krita preset XML
  let tipDataUrl: string | undefined;
  const embeddedPngMatch = /<resource\b[^>]*type=["']brushes["'][^>]*>([\s\S]*?)<\/resource>/i.exec(presetXml);
  if (embeddedPngMatch) {
    const cleanB64 = embeddedPngMatch[1].replace(/\s+/g, '');
    try {
      const binStr = typeof atob === 'function' ? atob(cleanB64) : '';
      const resBytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) resBytes[i] = binStr.charCodeAt(i);
      if (hasPngSignature(resBytes)) {
        const normalized = await normalizePngBytesToTipDataUrl(resBytes, options);
        if (normalized.dataUrl) tipDataUrl = normalized.dataUrl;
      }
    } catch {
      warnings.push('Skipped unreadable embedded Krita brush tip resource.');
    }
  }

  warnings.push(
    'Krita sensor curves and 2D blending modes are approximated into Gurat 3D stroke dynamics.',
  );

  const candidate = buildValidatedCandidate({
    format: 'krita-kpp',
    name: brushName,
    index: 0,
    tipDataUrl,
    warnings,
    base: {
      category: 'custom',
      builder,
      grainTextureId: grain,
      defaultMaterialMode: 'shaded',
      defaultSize,
      defaultOpacity,
      taperStart: 0.08,
      taperEnd: 0.12,
      pressureSizeInfluence,
      pressureOpacityInfluence,
      pressureCurve,
      tiltSizeInfluence,
      spacing,
      jitterOffset,
      ...(nibAngle !== undefined && Math.abs(nibAngle) > 1e-4 ? { nibAngle } : {}),
      description: `Imported from Krita .kpp (${paintopId})`,
    },
  });

  if (!candidate) {
    return { ok: false, error: 'Failed to map Krita .kpp preset into a valid Gurat brush.' };
  }

  return {
    ok: true,
    format: 'krita-kpp',
    candidates: [candidate],
    warnings,
    truncatedCount: 0,
  };
}

function hasSqlite3Header(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE3_HEADER.length) return false;
  for (let i = 0; i < SQLITE3_HEADER.length; i++) {
    if (bytes[i] !== SQLITE3_HEADER[i]) return false;
  }
  return true;
}

async function isKritaBundleZip(bytes: Uint8Array): Promise<boolean> {
  if (!hasZipSignature(bytes)) return false;
  const listed = listZipEntries(bytes, {
    maxEntryBytes: MAX_ZIP_ENTRY_BYTES,
    maxTotalBytes: MAX_ZIP_TOTAL_BYTES,
  });
  if (!listed.ok) return false;

  let hasKritaResource = false;
  let hasProcreateMarker = false;
  for (const entry of listed.entries) {
    const lower = entry.name.toLowerCase();
    if (lower === 'mimetype') {
      const mimeBytes = await extractZipEntry(bytes, entry, 256);
      const mime = mimeBytes && utf8Decoder.decode(mimeBytes).trim();
      if (mime === 'application/x-krita-resourcebundle' || mime === 'application/x-krita-bundle') {
        return true;
      }
    }
    if (
      (lower.startsWith('paintoppresets/') && lower.endsWith('.kpp')) ||
      (lower.startsWith('brushes/') && lower.endsWith('.gbr'))
    ) {
      hasKritaResource = true;
    }
    if (lower.endsWith('brushset.plist') || lower.endsWith('brush.archive')) {
      hasProcreateMarker = true;
    }
  }
  return hasKritaResource && !hasProcreateMarker;
}

async function parseKritaBundle(
  bytes: Uint8Array,
  _fileName: string,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (!hasZipSignature(bytes)) {
    return {
      ok: false,
      error: 'Invalid Krita .bundle file: missing ZIP archive signature.',
    };
  }

  const listed = listZipEntries(bytes, {
    maxEntryBytes: MAX_ZIP_ENTRY_BYTES,
    maxTotalBytes: MAX_ZIP_TOTAL_BYTES,
  });
  if (!listed.ok) {
    return {
      ok: false,
      error: `Invalid Krita .bundle archive: ${listed.error}`,
    };
  }

  const kppEntries = listed.entries
    .filter((entry) => {
      const lower = entry.name.toLowerCase();
      return !lower.endsWith('/') && !lower.startsWith('__macosx/') && lower.endsWith('.kpp');
    })
    .sort((a, b) => {
      const aPri = a.name.toLowerCase().startsWith('paintoppresets/') ? 0 : 1;
      const bPri = b.name.toLowerCase().startsWith('paintoppresets/') ? 0 : 1;
      return aPri !== bPri ? aPri - bPri : a.name.localeCompare(b.name);
    });

  const gbrEntries = listed.entries
    .filter((entry) => {
      const lower = entry.name.toLowerCase();
      return !lower.endsWith('/') && !lower.startsWith('__macosx/') && lower.endsWith('.gbr');
    })
    .sort((a, b) => {
      const aPri = a.name.toLowerCase().startsWith('brushes/') ? 0 : 1;
      const bPri = b.name.toLowerCase().startsWith('brushes/') ? 0 : 1;
      return aPri !== bPri ? aPri - bPri : a.name.localeCompare(b.name);
    });

  if (kppEntries.length === 0 && gbrEntries.length === 0) {
    return {
      ok: false,
      error: 'Krita .bundle archive is empty or contains no .kpp presets or .gbr brush tips.',
    };
  }

  const candidates: ImportedBrushCandidate[] = [];
  const warningSet = new Set<string>();
  const coveredSlugs = new Set<string>();
  let totalDiscovered = 0;
  let extractedTotal = 0;

  for (const entry of kppEntries) {
    if (extractedTotal + entry.uncompressedSize > MAX_ZIP_TOTAL_BYTES) {
      warningSet.add('Stopped extracting Krita .bundle entries at the 48 MB total safety limit.');
      break;
    }
    const entryBytes = await extractZipEntry(bytes, entry, MAX_ZIP_ENTRY_BYTES);
    if (!entryBytes) {
      warningSet.add(`Skipped unreadable .kpp entry "${sanitizeLabel(entry.name, 'preset.kpp')}".`);
      continue;
    }
    extractedTotal += entryBytes.byteLength;
    const leaf = entry.name.split('/').pop() ?? entry.name;
    const parsed = await parseKritaKpp(entryBytes, leaf, options);
    if (!parsed.ok) {
      warningSet.add(`Skipped Krita preset "${sanitizeLabel(leaf, 'preset.kpp')}": ${parsed.error}`);
      continue;
    }
    for (const w of parsed.warnings) warningSet.add(w);

    for (const src of parsed.candidates) {
      coveredSlugs.add(makeSlug(stripExtension(leaf)));
      coveredSlugs.add(makeSlug(src.name));
      totalDiscovered += 1;
      if (candidates.length < MAX_IMPORT_BATCH) {
        const wrapped = buildValidatedCandidate({
          format: 'krita-bundle',
          name: src.name,
          index: candidates.length,
          tipDataUrl: src.tipDataUrl,
          warnings: src.warnings,
          base: {
            ...src.baseDefinition,
            id: makeImportedId('krita-bundle', src.name, candidates.length),
            description: `Imported from Krita .bundle (${leaf})`,
          },
        });
        if (wrapped) candidates.push(wrapped);
      }
    }
  }

  for (const entry of gbrEntries) {
    const leaf = entry.name.split('/').pop() ?? entry.name;
    const fileSlug = makeSlug(stripExtension(leaf));
    if (coveredSlugs.has(fileSlug)) {
      continue;
    }
    if (extractedTotal + entry.uncompressedSize > MAX_ZIP_TOTAL_BYTES) {
      warningSet.add('Stopped extracting Krita .bundle entries at the 48 MB total safety limit.');
      break;
    }
    const entryBytes = await extractZipEntry(bytes, entry, MAX_ZIP_ENTRY_BYTES);
    if (!entryBytes) {
      warningSet.add(`Skipped unreadable .gbr entry "${sanitizeLabel(leaf, 'brush.gbr')}".`);
      continue;
    }
    extractedTotal += entryBytes.byteLength;
    const parsed = await parseGimpGbr(entryBytes, leaf);
    if (!parsed.ok) {
      warningSet.add(`Skipped Krita tip "${sanitizeLabel(leaf, 'brush.gbr')}": ${parsed.error}`);
      continue;
    }
    for (const w of parsed.warnings) warningSet.add(w);

    for (const src of parsed.candidates) {
      const nameSlug = makeSlug(src.name);
      if (coveredSlugs.has(nameSlug)) continue;
      coveredSlugs.add(fileSlug);
      coveredSlugs.add(nameSlug);
      totalDiscovered += 1;
      if (candidates.length < MAX_IMPORT_BATCH) {
        const wrapped = buildValidatedCandidate({
          format: 'krita-bundle',
          name: src.name,
          index: candidates.length,
          tipDataUrl: src.tipDataUrl,
          warnings: src.warnings,
          base: {
            ...src.baseDefinition,
            id: makeImportedId('krita-bundle', src.name, candidates.length),
            description: `Imported from Krita .bundle (${leaf})`,
          },
        });
        if (wrapped) candidates.push(wrapped);
      }
    }
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      error: 'Krita .bundle archive contains no valid .kpp presets or .gbr brush tips.',
    };
  }

  return {
    ok: true,
    format: 'krita-bundle',
    candidates,
    warnings: Array.from(warningSet),
    truncatedCount: Math.max(0, totalDiscovered - candidates.length),
  };
}

interface EmbeddedPngScan {
  start: number;
  end: number;
  width: number;
  height: number;
  bytes: Uint8Array;
}

function scanEmbeddedPngs(bytes: Uint8Array): EmbeddedPngScan[] {
  const results: EmbeddedPngScan[] = [];
  const limit = bytes.length - 33;
  for (let i = 0; i <= limit && results.length < 16; i++) {
    if (
      bytes[i] !== 0x89 ||
      bytes[i + 1] !== 0x50 ||
      bytes[i + 2] !== 0x4e ||
      bytes[i + 3] !== 0x47 ||
      bytes[i + 4] !== 0x0d ||
      bytes[i + 5] !== 0x0a ||
      bytes[i + 6] !== 0x1a ||
      bytes[i + 7] !== 0x0a
    ) {
      continue;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = i + 8;
    let validEnd = -1;
    let chunkGuard = 0;
    while (pos + 12 <= bytes.length && chunkGuard < 2048) {
      chunkGuard += 1;
      const chunkLen = view.getUint32(pos, false);
      const t0 = bytes[pos + 4];
      const t1 = bytes[pos + 5];
      const t2 = bytes[pos + 6];
      const t3 = bytes[pos + 7];
      const isAlpha =
        ((t0 >= 65 && t0 <= 90) || (t0 >= 97 && t0 <= 122)) &&
        ((t1 >= 65 && t1 <= 90) || (t1 >= 97 && t1 <= 122)) &&
        ((t2 >= 65 && t2 <= 90) || (t2 >= 97 && t2 <= 122)) &&
        ((t3 >= 65 && t3 <= 90) || (t3 >= 97 && t3 <= 122));
      if (!isAlpha || chunkLen > MAX_ZIP_ENTRY_BYTES) {
        break;
      }
      const nextPos = pos + 12 + chunkLen;
      if (nextPos > bytes.length || nextPos - i > MAX_ZIP_ENTRY_BYTES) {
        break;
      }
      const isIend = t0 === 0x49 && t1 === 0x45 && t2 === 0x4e && t3 === 0x44;
      pos = nextPos;
      if (isIend) {
        if (chunkLen === 0) {
          validEnd = pos;
        }
        break;
      }
    }

    if (validEnd > i) {
      const slice = bytes.subarray(i, validEnd);
      const dims = readPngDimensions(slice);
      if (dims && dims.width <= MAX_RASTER_DIM && dims.height <= MAX_RASTER_DIM) {
        results.push({
          start: i,
          end: validEnd,
          width: dims.width,
          height: dims.height,
          bytes: slice,
        });
        i = validEnd - 1;
      }
    }
  }
  return results;
}

const SUT_SQL_STOPWORDS = new Set([
  'sqlite',
  'sqlite format 3',
  'create',
  'create table',
  'table',
  'index',
  'integer',
  'primary',
  'primary key',
  'autoincrement',
  'text',
  'varchar',
  'blob',
  'real',
  'null',
  'not null',
  'default',
  'unique',
  'node',
  'nodename',
  'nodeuuid',
  'nodevariantid',
  'nodeinitvariantid',
  'nodecustompin',
  'manager',
  'variant',
  'materialfile',
  'filedata',
  'catalogpath',
  'originalpath',
  'rootuuid',
  'objectnodeuuid',
  'currentnodeuuid',
  'maxvariantid',
  'commonvariantid',
  'savedcount',
  'version',
  'ihdr',
  'idat',
  'iend',
  'srgb',
  'phys',
  'gama',
  'chrm',
]);

const SUT_STYLE_HINT_RE =
  /\b(g-?pen|pencil|graphite|pen|ink|sumi|charcoal|conte|pastel|chalk|marker|felt|watercolor|wash|oil|impasto|airbrush|mist|spray|scatter|splatter|bristle|hair|fur|eraser|brush|liner|callig|gouache|crayon)\b/i;

function isCleanSutLabel(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  if (UUID_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (SUT_SQL_STOPWORDS.has(lower)) return false;
  if (/^(create\s+table|sqlite_|pragma|select\s+|insert\s+|drop\s+)/i.test(trimmed)) return false;
  if (/\b(integer|primary\s+key|varchar|autoincrement|not\s+null|blob|real)\b/i.test(trimmed)) {
    return false;
  }
  if (/^[0-9a-f]{16,}$/i.test(trimmed)) return false;
  if (!/[A-Za-z\u00c0-\u024f\u3040-\u30ff\u4e00-\u9fff]/.test(trimmed)) return false;
  return true;
}

function scanSutMetadataStrings(
  bytes: Uint8Array,
  pngRanges: EmbeddedPngScan[],
): { detectedName: string | null; styleCorpus: string } {
  const maxScan = Math.min(bytes.length, 2 * 1024 * 1024);
  const runs: Array<{ start: number; text: string }> = [];

  const isInsidePng = (pos: number): boolean => {
    for (const r of pngRanges) {
      if (pos >= r.start && pos < r.end) return true;
    }
    return false;
  };

  let i = 100;
  while (i < maxScan && runs.length < 512) {
    if (isInsidePng(i)) {
      const range = pngRanges.find((r) => i >= r.start && i < r.end);
      i = range ? range.end : i + 1;
      continue;
    }
    const b = bytes[i];
    const isPrintableStart = (b >= 0x20 && b <= 0x7e) || b >= 0xc2;
    if (!isPrintableStart) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < maxScan && i - start < 256 && !isInsidePng(i)) {
      const c = bytes[i];
      if ((c >= 0x20 && c <= 0x7e) || c >= 0x80) {
        i += 1;
      } else {
        break;
      }
    }
    if (i - start >= 2) {
      const decoded = utf8Decoder.decode(bytes.subarray(start, i)).replace(/\uFFFD/g, '').trim();
      if (decoded.length >= 2) {
        runs.push({ start, text: decoded });
      }
    }
  }

  let detectedName: string | null = null;
  const styleTokens: string[] = [];

  for (let idx = 0; idx < runs.length; idx++) {
    const run = runs[idx];
    const text = run.text;

    // 1. Direct "NodeName=..." / "NodeName:..." / "NodeName ..." pattern in same run
    const inlineMatch = /\bNodeName\s*[:=]\s*["']?([^"'\r\n;,)<>]{2,64})["']?/i.exec(text);
    if (inlineMatch && isCleanSutLabel(inlineMatch[1])) {
      detectedName = sanitizeLabel(inlineMatch[1], '');
      break;
    }

    // 2. Run containing NodeName (not inside CREATE TABLE DDL) followed closely by a clean label run
    if (/\bNodeName\b/i.test(text) && !/\bCREATE\s+TABLE\b/i.test(text)) {
      for (let nextIdx = idx + 1; nextIdx < Math.min(runs.length, idx + 5); nextIdx++) {
        const nextRun = runs[nextIdx];
        if (nextRun.start - run.start > 256) break;
        if (isCleanSutLabel(nextRun.text)) {
          detectedName = sanitizeLabel(nextRun.text, '');
          break;
        }
      }
      if (detectedName) break;
    }
  }

  // 3. Fallback: prefer a clean printable run containing brush style hints
  if (!detectedName) {
    for (const run of runs) {
      if (isCleanSutLabel(run.text) && SUT_STYLE_HINT_RE.test(run.text)) {
        detectedName = sanitizeLabel(run.text, '');
        break;
      }
    }
  }

  for (const run of runs) {
    if (SUT_STYLE_HINT_RE.test(run.text)) {
      styleTokens.push(run.text);
    }
  }

  return {
    detectedName: detectedName && detectedName.length > 0 ? detectedName : null,
    styleCorpus: styleTokens.join(' ').slice(0, 512),
  };
}

function inferSutBrushTraits(text: string): Partial<CustomBrushDefinition> {
  const lower = text.toLowerCase();
  if (/\beraser\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'solid',
      defaultSize: 0.08,
      defaultOpacity: 1,
      spacing: 0.25,
    };
  }
  if (/\b(spray|scatter|splatter)\b/.test(lower)) {
    return {
      builder: 'scatter',
      grainTextureId: 'spray',
      defaultSize: 0.1,
      defaultOpacity: 0.9,
      jitterOffset: 0.65,
      jitterScale: 0.4,
      jitterRotation: 1.2,
      spacing: 0.55,
    };
  }
  if (/\b(bristle|hair|fur)\b/.test(lower)) {
    return {
      builder: 'multi-bristle',
      grainTextureId: 'bristle',
      defaultSize: 0.09,
      defaultOpacity: 0.92,
      bristleCount: 6,
      bristleSpread: 1.2,
      spacing: 0.3,
    };
  }
  if (/\b(airbrush|mist)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'airbrush',
      defaultSize: 0.14,
      defaultOpacity: 0.55,
      pressureOpacityInfluence: 0.55,
      spacing: 0.25,
    };
  }
  if (/\b(watercolor|wash)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'watercolor',
      defaultSize: 0.11,
      defaultOpacity: 0.65,
      pressureOpacityInfluence: 0.45,
      spacing: 0.3,
    };
  }
  if (/\b(oil|impasto)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'oil-bristle',
      defaultSize: 0.1,
      defaultOpacity: 0.95,
      spacing: 0.3,
    };
  }
  if (/\b(pencil|graphite|sketch)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'pencil',
      defaultSize: 0.035,
      defaultOpacity: 0.85,
      tiltSizeInfluence: 0.45,
      spacing: 0.35,
    };
  }
  if (/\b(charcoal|conte)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'charcoal',
      defaultSize: 0.09,
      defaultOpacity: 0.82,
      tiltSizeInfluence: 0.5,
      spacing: 0.35,
    };
  }
  if (/\b(pastel|chalk)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'pastel',
      defaultSize: 0.1,
      defaultOpacity: 0.8,
      spacing: 0.35,
    };
  }
  if (/\b(marker|felt|highlight)\b/.test(lower)) {
    return {
      builder: 'textured-ribbon',
      grainTextureId: 'felt-tip',
      defaultSize: 0.08,
      defaultOpacity: 0.88,
      nibAngle: 0.45,
      spacing: 0.25,
    };
  }
  if (/\b(g-?pen|mapping\s*pen|turnip\s*pen|liner|ink|sumi|callig|pen)\b/.test(lower)) {
    const isDryInk = /\b(sumi|ink|callig)\b/.test(lower);
    return {
      builder: 'textured-ribbon',
      grainTextureId: isDryInk ? 'sumi-dry' : 'solid',
      defaultSize: 0.04,
      defaultOpacity: 1,
      taperStart: 0.16,
      taperEnd: 0.22,
      pressureSizeInfluence: 0.85,
      spacing: 0.25,
    };
  }
  return {
    builder: 'textured-ribbon',
    grainTextureId: 'solid',
    defaultSize: 0.06,
    defaultOpacity: 1,
    spacing: 0.35,
  };
}

/**
 * Pure-TypeScript safe Clip Studio Paint .sut scanner.
 * Validates the SQLite 3 database header, scans printable metadata and embedded PNG tips
 * without executing code or loading external libraries.
 */
async function parseClipStudioSut(
  bytes: Uint8Array,
  fileName: string,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (bytes.length < 100 || !hasSqlite3Header(bytes)) {
    return {
      ok: false,
      error:
        'Invalid or truncated Clip Studio Paint .sut file: expected a valid SQLite 3 database header (minimum 100 bytes). Export brush tips as .abr or PNG from Clip Studio Paint for guaranteed compatibility.',
    };
  }

  const embeddedPngs = scanEmbeddedPngs(bytes);
  const { detectedName, styleCorpus } = scanSutMetadataStrings(bytes, embeddedPngs);
  const fallbackName = sanitizeLabel(stripExtension(fileName), 'CSP Brush');
  const brushName = detectedName ?? fallbackName;

  const warnings: string[] = [CSP_SUT_WARNING];
  let tipDataUrl: string | undefined;

  if (embeddedPngs.length > 0) {
    // Prefer square/near-square higher-resolution brush tip PNGs over tiny icons
    const sorted = [...embeddedPngs].sort((a, b) => {
      const aSquare = a.width === a.height ? 1 : 0;
      const bSquare = b.width === b.height ? 1 : 0;
      if (aSquare !== bSquare) return bSquare - aSquare;
      return b.width * b.height - a.width * a.height;
    });
    for (const png of sorted) {
      const normalized = await normalizePngBytesToTipDataUrl(png.bytes, options);
      if (normalized.dataUrl) {
        tipDataUrl = normalized.dataUrl;
        break;
      } else if (normalized.warning) {
        warnings.push(normalized.warning);
      }
    }
  }

  const traits = inferSutBrushTraits(`${brushName} ${fallbackName} ${styleCorpus}`);
  const candidate = buildValidatedCandidate({
    format: 'csp-sut',
    name: brushName,
    index: 0,
    tipDataUrl,
    warnings,
    base: {
      category: 'custom',
      builder: traits.builder ?? 'textured-ribbon',
      grainTextureId: traits.grainTextureId ?? 'solid',
      defaultMaterialMode: 'shaded',
      defaultSize: traits.defaultSize ?? 0.06,
      defaultOpacity: traits.defaultOpacity ?? 1,
      taperStart: traits.taperStart ?? 0.08,
      taperEnd: traits.taperEnd ?? 0.12,
      spacing: traits.spacing ?? 0.35,
      ...(traits.pressureSizeInfluence !== undefined
        ? { pressureSizeInfluence: traits.pressureSizeInfluence }
        : {}),
      ...(traits.pressureOpacityInfluence !== undefined
        ? { pressureOpacityInfluence: traits.pressureOpacityInfluence }
        : {}),
      ...(traits.tiltSizeInfluence !== undefined
        ? { tiltSizeInfluence: traits.tiltSizeInfluence }
        : {}),
      ...(traits.nibAngle !== undefined ? { nibAngle: traits.nibAngle } : {}),
      ...(traits.bristleCount !== undefined ? { bristleCount: traits.bristleCount } : {}),
      ...(traits.bristleSpread !== undefined ? { bristleSpread: traits.bristleSpread } : {}),
      ...(traits.jitterOffset !== undefined ? { jitterOffset: traits.jitterOffset } : {}),
      ...(traits.jitterScale !== undefined ? { jitterScale: traits.jitterScale } : {}),
      ...(traits.jitterRotation !== undefined ? { jitterRotation: traits.jitterRotation } : {}),
      description: 'Imported from Clip Studio Paint .sut',
    },
  });

  if (!candidate) {
    return {
      ok: false,
      error: 'Failed to construct a valid brush definition from Clip Studio Paint .sut metadata.',
    };
  }

  return {
    ok: true,
    format: 'csp-sut',
    candidates: [candidate],
    warnings,
    truncatedCount: 0,
  };
}

async function parsePngBrushTip(
  bytes: Uint8Array,
  fileName: string,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  const dims = readPngDimensions(bytes);
  if (!dims) {
    return {
      ok: false,
      error: 'Invalid PNG brush tip file: missing or corrupted PNG header.',
    };
  }
  if (dims.width > MAX_RASTER_DIM || dims.height > MAX_RASTER_DIM) {
    return {
      ok: false,
      error: `PNG brush tip dimensions ${dims.width}x${dims.height} exceed maximum ${MAX_RASTER_DIM}x${MAX_RASTER_DIM}.`,
    };
  }

  const normalized = await normalizePngBytesToTipDataUrl(bytes, options);
  if (!normalized.dataUrl) {
    return {
      ok: false,
      error: normalized.warning ?? 'Failed to encode PNG brush tip image.',
    };
  }

  const brushName = sanitizeLabel(stripExtension(fileName), 'PNG Brush Tip');
  const candidate = buildValidatedCandidate({
    format: 'png-tip',
    name: brushName,
    index: 0,
    tipDataUrl: normalized.dataUrl,
    base: {
      category: 'custom',
      builder: 'textured-ribbon',
      grainTextureId: 'solid',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.08,
      defaultOpacity: 1,
      spacing: 0.35,
      description: `Imported from PNG brush tip (${dims.width}x${dims.height})`,
    },
  });

  if (!candidate) {
    return {
      ok: false,
      error: 'Failed to construct brush definition from PNG tip.',
    };
  }

  return {
    ok: true,
    format: 'png-tip',
    candidates: [candidate],
    warnings: [],
    truncatedCount: 0,
  };
}

const ZIP_INNER_BRUSH_EXTS = new Set([
  '.bundle',
  '.kpp',
  '.brushset',
  '.brush',
  '.sut',
  '.abr',
  '.gbr',
  '.myb',
  '.guratbrush',
]);

async function parseGenericBrushZip(
  bytes: Uint8Array,
  fileName: string,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (!hasZipSignature(bytes)) {
    return { ok: false, error: 'Invalid ZIP archive: missing ZIP header.' };
  }
  if (await isKritaBundleZip(bytes)) {
    return await parseKritaBundle(bytes, fileName, options);
  }
  const listed = listZipEntries(bytes);
  if (!listed.ok) {
    return { ok: false, error: `Invalid ZIP archive: ${listed.error}` };
  }
  const hasProcreateManifest = listed.entries.some((e) => {
    const lower = e.name.toLowerCase();
    return lower.endsWith('brushset.plist') || lower.endsWith('brush.archive');
  });
  if (hasProcreateManifest) {
    return await parseProcreateArchive(bytes, fileName, null, options);
  }

  const brushEntries = listed.entries.filter((entry) => {
    if (entry.name.endsWith('/')) return false;
    const lower = entry.name.toLowerCase();
    if (lower.includes('__macosx/') || lower.split('/').pop()?.startsWith('._')) {
      return false;
    }
    return ZIP_INNER_BRUSH_EXTS.has(getExtension(entry.name));
  });

  if (brushEntries.length === 0) {
    return {
      ok: false,
      error:
        'ZIP archive contains no supported brush files (.bundle, .kpp, .brushset, .brush, .sut, .abr, .gbr, .myb, or .guratbrush).',
    };
  }

  const candidates: ImportedBrushCandidate[] = [];
  const warningSet = new Set<string>();
  let detectedFormat: ExternalBrushFormat | null = null;
  let truncatedCount = 0;
  let totalExtractedBytes = 0;

  for (const entry of brushEntries) {
    if (candidates.length >= MAX_IMPORT_BATCH) {
      truncatedCount += 1;
      continue;
    }
    if (entry.uncompressedSize > MAX_IMPORT_FILE_BYTES) {
      warningSet.add(`Skipped oversized archive entry: ${entry.name}`);
      continue;
    }
    if (totalExtractedBytes + entry.uncompressedSize > MAX_ZIP_TOTAL_BYTES) {
      warningSet.add('Stopped extracting ZIP entries at the 48 MB safety limit.');
      break;
    }

    const extracted = await extractZipEntry(bytes, entry, MAX_IMPORT_FILE_BYTES);
    if (!extracted) {
      warningSet.add(`Skipped unreadable entry: ${entry.name}`);
      continue;
    }
    totalExtractedBytes += extracted.byteLength;

    const copy = new ArrayBuffer(extracted.byteLength);
    new Uint8Array(copy).set(extracted);
    const leaf = entry.name.split('/').pop() || entry.name;
    const innerResult = await importExternalBrushBuffer(leaf, copy, options);
    if (!innerResult.ok) {
      warningSet.add(`Skipped ${leaf}: ${innerResult.error}`);
      continue;
    }
    if (!detectedFormat) {
      detectedFormat = innerResult.format;
    }
    for (const w of innerResult.warnings) {
      warningSet.add(w);
    }
    truncatedCount += innerResult.truncatedCount;
    for (const candidate of innerResult.candidates) {
      if (candidates.length >= MAX_IMPORT_BATCH) {
        truncatedCount += 1;
        continue;
      }
      candidates.push({
        ...candidate,
        tempId: `${candidate.tempId}-z${candidates.length}`,
      });
    }
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      error: 'No valid brushes could be extracted from the ZIP archive.',
    };
  }

  return {
    ok: true,
    format: detectedFormat ?? 'krita-bundle',
    candidates,
    warnings: Array.from(warningSet),
    truncatedCount,
  };
}

export async function importExternalBrushBuffer(
  fileName: string,
  buffer: ArrayBuffer,
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (
    Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]' ||
    buffer.byteLength === 0
  ) {
    return { ok: false, error: 'Brush file is empty.' };
  }
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    return { ok: false, error: 'Brush file exceeds the 25 MB maximum size limit.' };
  }

  const bytes = new Uint8Array(buffer);
  const ext = getExtension(fileName);

  try {
    switch (ext) {
      case '.guratbrush':
        return parseGuratOrMyPaintText(utf8Decoder.decode(bytes), fileName, false);
      case '.json':
        return parseGuratOrMyPaintText(utf8Decoder.decode(bytes), fileName, true);
      case '.myb': {
        const text = utf8Decoder.decode(bytes);
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'Syntax error';
          return { ok: false, error: `Invalid MyPaint .myb JSON: ${detail}` };
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return { ok: false, error: 'Invalid MyPaint .myb file: root must be a JSON object.' };
        }
        return parseMyPaintBrushObject(parsed as Record<string, unknown>, fileName);
      }
      case '.kpp':
        return await parseKritaKpp(bytes, fileName, options);
      case '.bundle':
        return await parseKritaBundle(bytes, fileName, options);
      case '.sut':
        return await parseClipStudioSut(bytes, fileName, options);
      case '.png':
        return await parsePngBrushTip(bytes, fileName, options);
      case '.gbr':
        return await parseGimpGbr(bytes, fileName);
      case '.abr':
        return await parsePhotoshopAbr(bytes, fileName);
      case '.brush':
        return await parseProcreateArchive(bytes, fileName, 'procreate-brush', options);
      case '.brushset':
        return await parseProcreateArchive(bytes, fileName, 'procreate-brushset', options);
      case '.zip': {
        if (await isKritaBundleZip(bytes)) {
          return await parseKritaBundle(bytes, fileName, options);
        }
        const procreateZip = await parseProcreateArchive(bytes, fileName, null, options);
        if (procreateZip.ok) return procreateZip;
        return await parseGenericBrushZip(bytes, fileName, options);
      }
      default: {
        // Magic-byte fallback for extensionless files.
        if (hasSqlite3Header(bytes)) {
          return await parseClipStudioSut(bytes, fileName, options);
        }
        if (hasZipSignature(bytes)) {
          if (await isKritaBundleZip(bytes)) {
            return await parseKritaBundle(bytes, fileName, options);
          }
          const procreateRes = await parseProcreateArchive(bytes, fileName, null, options);
          if (procreateRes.ok) return procreateRes;
          return await parseGenericBrushZip(bytes, fileName, options);
        }
        if (
          bytes.length >= 24 &&
          bytes[20] === 0x47 &&
          bytes[21] === 0x49 &&
          bytes[22] === 0x4d &&
          bytes[23] === 0x50
        ) {
          return await parseGimpGbr(bytes, fileName);
        }
        if (hasPngSignature(bytes)) {
          const kppRes = await parseKritaKpp(bytes, fileName, options);
          if (kppRes.ok) return kppRes;
          return await parsePngBrushTip(bytes, fileName, options);
        }
        if (bytes.length >= 8) {
          const ver = (bytes[0] << 8) | bytes[1];
          if (ver === 1 || ver === 2 || ver === 6 || ver === 10) {
            const abrRes = await parsePhotoshopAbr(bytes, fileName);
            if (abrRes.ok) return abrRes;
          }
        }
        const trimmedStart = utf8Decoder.decode(bytes.subarray(0, Math.min(bytes.length, 64))).trimStart();
        if (trimmedStart.startsWith('{')) {
          return parseGuratOrMyPaintText(utf8Decoder.decode(bytes), fileName, true);
        }
        return {
          ok: false,
          error:
            'Unsupported brush file format. Supported formats: .guratbrush, .kpp/.bundle (Krita), .sut (Clip Studio Paint), .myb (MyPaint), .gbr (GIMP), .abr (Photoshop), .brush/.brushset (Procreate), .png (Tip).',
        };
      }
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unexpected parsing error';
    return { ok: false, error: `Failed to import brush file: ${detail}` };
  }
}

export async function importExternalBrushFile(
  file: { name: string; size?: number; arrayBuffer(): Promise<ArrayBuffer> },
  options?: ImportExternalBrushOptions,
): Promise<ExternalImportResult> {
  if (typeof file.size === 'number' && file.size > MAX_IMPORT_FILE_BYTES) {
    return { ok: false, error: 'Brush file exceeds the 25 MB maximum size limit.' };
  }
  try {
    const buffer = await file.arrayBuffer();
    return await importExternalBrushBuffer(file.name, buffer, options);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to read file.';
    return { ok: false, error: `Failed to read brush file: ${detail}` };
  }
}
