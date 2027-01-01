/**
 * Zero-dependency Multi-Layer Artwork & Vector Interoperability Engine.
 *
 * Supports cross-software exchange between Krita, Clip Studio Paint, Procreate,
 * Adobe Photoshop, GIMP, Illustrator, Figma, Inkscape, and Gurat:
 * - OpenRaster (.ora) multi-layer export and import
 * - Adobe Photoshop / CSP / Procreate (.psd) 8-bit RGB/Grayscale multi-layer & composite import
 * - SVG vector sketch export and safe zero-DOM import
 */

import type {
  FillPolygonData,
  GroupData,
  StrokeData,
  Vec3,
} from '../engine/core/types';
import {
  crc32,
  createZipArchive,
  extractZipEntry,
  hasZipSignature,
  isSafeZipEntryPath,
  listZipEntries,
  type ZipReadEntry,
  type ZipWriteEntry,
} from './ZipArchive';

export type ArtworkBlendMode = 'normal' | 'multiply' | 'screen';

export interface OraExportLayer {
  name: string;
  pngBytes: Uint8Array;
  opacity?: number;
  visible?: boolean;
  blendMode?: ArtworkBlendMode;
  x?: number;
  y?: number;
}

export interface OraExportOptions {
  width: number;
  height: number;
  layers: OraExportLayer[];
  mergedPngBytes: Uint8Array;
  thumbnailPngBytes?: Uint8Array;
}

export interface ImportedArtworkLayer {
  name: string;
  opacity: number;
  visible: boolean;
  blendMode: ArtworkBlendMode;
  x: number;
  y: number;
  width: number;
  height: number;
  dataUrl: string;
}

export type LayeredArtworkImportResult =
  | {
      ok: true;
      format: 'openraster-ora' | 'photoshop-psd';
      documentName: string;
      width: number;
      height: number;
      layers: ImportedArtworkLayer[];
      warnings: string[];
    }
  | { ok: false; error: string };

export interface SyntheticPsdLayerSpec {
  name: string;
  x?: number;
  y?: number;
  width: number;
  height: number;
  rgba: Uint8Array;
  opacity?: number;
  visible?: boolean;
  blendMode?: ArtworkBlendMode;
  compression?: 0 | 1;
}

export interface SyntheticPsdOptions {
  width: number;
  height: number;
  colorMode?: 1 | 3 | 4;
  depth?: 8 | 16 | 32;
  version?: 1 | 2;
  /** Layers in top-to-bottom visual stacking order (serialized bottom-to-top per PSD spec). */
  layers?: SyntheticPsdLayerSpec[];
  mergedRgba?: Uint8Array;
  mergedCompression?: 0 | 1;
  negativeLayerCount?: boolean;
}

export interface ProjectedPoint2D {
  x: number;
  y: number;
  visible: boolean;
  scale?: number;
}

export interface ExportSceneToSvgOptions {
  width: number;
  height: number;
  backgroundColor?: string;
  transparentBackground?: boolean;
  groups: readonly GroupData[];
  strokes: readonly StrokeData[];
  fills: readonly FillPolygonData[];
  projectPoint: (p: Vec3) => ProjectedPoint2D | null;
}

export interface ImportedSvgPolyline {
  points: Array<[number, number]>;
  color: string;
  width: number;
  opacity: number;
  closed: boolean;
}

export interface ImportSvgOptions {
  maxPolylines?: number;
  maxTotalPoints?: number;
  curveSegments?: number;
}

export type SvgImportResult =
  | {
      ok: true;
      polylines: ImportedSvgPolyline[];
      width: number;
      height: number;
      warnings: string[];
    }
  | { ok: false; error: string };

export const MAX_ARTWORK_FILE_BYTES = 35 * 1024 * 1024;
export const MAX_ARTWORK_LAYERS = 24;
export const MAX_PSD_DIMENSION = 4096;
export const MAX_SVG_BYTES = 5 * 1024 * 1024;
export const MAX_SVG_POLYLINES = 1500;
export const MAX_SVG_POINTS = 20000;

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf16BeDecoder = new TextDecoder('utf-16be', { fatal: false });
const latin1Decoder = new TextDecoder('latin1');

// ---------------------------------------------------------------------------
// Shared binary, PNG, XML, and base64 utilities
// ---------------------------------------------------------------------------

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function formatNumber(value: number, precision = 2): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(precision));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function extractDocumentName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  return stem.length > 0 ? stem : 'Imported Artwork';
}

function bytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';
  const parts: string[] = [];
  const chunkTriplets = 16384; // 49152 bytes per chunk
  const step = chunkTriplets * 3;
  for (let start = 0; start < len; start += step) {
    const end = Math.min(len, start + step);
    let out = '';
    for (let i = start; i < end; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < end;
      const has2 = i + 2 < end;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      const triple = (b0 << 16) | (b1 << 8) | b2;
      out += BASE64_CHARS[(triple >>> 18) & 0x3f];
      out += BASE64_CHARS[(triple >>> 12) & 0x3f];
      out += has1 ? BASE64_CHARS[(triple >>> 6) & 0x3f] : '=';
      out += has2 ? BASE64_CHARS[triple & 0x3f] : '=';
    }
    parts.push(out);
  }
  return parts.join('');
}

function pngBytesToDataUrl(bytes: Uint8Array): string {
  return `data:image/png;base64,${bytesToBase64(bytes)}`;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const checksum = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, checksum, false);
  return chunk;
}

/**
 * Encodes a raw RGBA byte array into a valid, spec-compliant PNG using
 * uncompressed (stored) zlib/DEFLATE blocks. Zero external dependencies.
 */
export function encodeRgbaToPngBytes(
  width: number,
  height: number,
  rgba: Uint8Array,
): Uint8Array {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w < 1 || h < 1 || w > 16384 || h > 16384) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const expectedRgba = w * h * 4;
  if (rgba.byteLength < expectedRgba) {
    throw new Error(
      `RGBA buffer too small: got ${rgba.byteLength} bytes, expected at least ${expectedRgba}.`,
    );
  }

  const rowStride = w * 4;
  const rawLen = h * (1 + rowStride);
  const raw = new Uint8Array(rawLen);
  for (let y = 0; y < h; y++) {
    const dstOffset = y * (1 + rowStride);
    raw[dstOffset] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * rowStride, (y + 1) * rowStride), dstOffset + 1);
  }

  const MAX_STORED_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(rawLen / MAX_STORED_BLOCK));
  const zlib = new Uint8Array(2 + rawLen + blockCount * 5 + 4);
  const zlibView = new DataView(zlib.buffer);
  // Zlib header: CMF=0x78 (DEFLATE, 32K window), FLG=0x01 (no dict, FCHECK valid)
  zlib[0] = 0x78;
  zlib[1] = 0x01;

  let zPos = 2;
  for (let i = 0; i < blockCount; i++) {
    const start = i * MAX_STORED_BLOCK;
    const len = Math.min(MAX_STORED_BLOCK, rawLen - start);
    const isLast = i === blockCount - 1;
    zlib[zPos++] = isLast ? 0x01 : 0x00;
    zlib[zPos++] = len & 0xff;
    zlib[zPos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    zlib[zPos++] = nlen & 0xff;
    zlib[zPos++] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(start, start + len), zPos);
    zPos += len;
  }
  zlibView.setUint32(zPos, adler32(raw), false);

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, w, false);
  ihdrView.setUint32(4, h, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type: RGBA
  ihdrData[10] = 0; // compression method
  ihdrData[11] = 0; // filter method
  ihdrData[12] = 0; // interlace: none

  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', zlib);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(PNG_SIGNATURE.length + ihdr.length + idat.length + iend.length);
  let pos = 0;
  out.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  out.set(ihdr, pos);
  pos += ihdr.length;
  out.set(idat, pos);
  pos += idat.length;
  out.set(iend, pos);
  return out;
}

/**
 * Validates the PNG signature and reads width/height from the IHDR chunk (bytes 16..24).
 */
export function readPngDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.byteLength < 24) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  }
  if (
    bytes[12] !== 0x49 || // 'I'
    bytes[13] !== 0x48 || // 'H'
    bytes[14] !== 0x44 || // 'D'
    bytes[15] !== 0x52 // 'R'
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width < 1 || height < 1 || width > 16384 || height > 16384) {
    return null;
  }
  return { width, height };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          if (entity.startsWith('#')) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          return match;
        }
      }
    },
  );
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] !== undefined ? match[2] : (match[3] ?? '');
    attrs[key] = unescapeXml(val);
  }
  return attrs;
}

function sanitizeSvgId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'item';
}

// ---------------------------------------------------------------------------
// 1. OpenRaster (.ora) Export & Import (Krita / GIMP / MyPaint)
// ---------------------------------------------------------------------------

function blendModeToOraCompositeOp(mode: ArtworkBlendMode | undefined): string {
  switch (mode) {
    case 'multiply':
      return 'svg:multiply';
    case 'screen':
      return 'svg:screen';
    default:
      return 'svg:src-over';
  }
}

function oraCompositeOpToBlendMode(
  op: string | undefined,
): { mode: ArtworkBlendMode; unsupported: boolean } {
  const normalized = (op ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'svg:src-over') {
    return { mode: 'normal', unsupported: false };
  }
  if (normalized === 'svg:multiply') {
    return { mode: 'multiply', unsupported: false };
  }
  if (normalized === 'svg:screen') {
    return { mode: 'screen', unsupported: false };
  }
  return { mode: 'normal', unsupported: true };
}

/**
 * Exports layered artwork to an OpenRaster (.ora) archive compatible with
 * Krita, GIMP, and MyPaint. Layers are written in top-to-bottom order.
 */
export function exportOpenRasterOra(options: OraExportOptions): Uint8Array {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));

  const layerLines: string[] = [];
  const dataEntries: ZipWriteEntry[] = [];

  for (let i = 0; i < options.layers.length; i++) {
    const layer = options.layers[i];
    const src = `data/layer-${i}.png`;
    const name = layer.name.trim().length > 0 ? layer.name : `Layer ${i + 1}`;
    const opacity = clamp01(layer.opacity ?? 1);
    const visibility = layer.visible === false ? 'hidden' : 'visible';
    const compositeOp = blendModeToOraCompositeOp(layer.blendMode);
    const x = Math.round(layer.x ?? 0);
    const y = Math.round(layer.y ?? 0);

    layerLines.push(
      `    <layer name="${escapeXml(name)}" src="${src}" x="${x}" y="${y}" opacity="${formatNumber(opacity, 4)}" visibility="${visibility}" composite-op="${compositeOp}" />`,
    );
    dataEntries.push({ name: src, data: layer.pngBytes });
  }

  const stackXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<image version="0.0.3" w="${width}" h="${height}">`,
    '  <stack>',
    ...layerLines,
    '  </stack>',
    '</image>',
    '',
  ].join('\n');

  const entries: ZipWriteEntry[] = [
    // OpenRaster spec requires uncompressed `mimetype` as the very first ZIP entry.
    { name: 'mimetype', data: 'image/openraster' },
    { name: 'stack.xml', data: stackXml },
    ...dataEntries,
    { name: 'mergedimage.png', data: options.mergedPngBytes },
    {
      name: 'Thumbnails/thumbnail.png',
      data: options.thumbnailPngBytes ?? options.mergedPngBytes,
    },
  ];

  return createZipArchive(entries);
}

interface ParsedOraLayerNode {
  name: string;
  src: string;
  opacity: number;
  visible: boolean;
  blendMode: ArtworkBlendMode;
  unsupportedCompositeOp?: string;
  x: number;
  y: number;
}

function parseOpenRasterStackXml(xmlText: string): {
  width: number;
  height: number;
  layers: ParsedOraLayerNode[];
} {
  let width = 0;
  let height = 0;
  const imageMatch = /<image\b([^>]*)>/i.exec(xmlText);
  if (imageMatch) {
    const imgAttrs = parseXmlAttributes(imageMatch[1]);
    const w = Number.parseInt(imgAttrs.w ?? '', 10);
    const h = Number.parseInt(imgAttrs.h ?? '', 10);
    if (Number.isFinite(w) && w > 0) width = w;
    if (Number.isFinite(h) && h > 0) height = h;
  }

  interface StackFrame {
    opacity: number;
    visible: boolean;
    x: number;
    y: number;
  }

  const stackFrames: StackFrame[] = [{ opacity: 1, visible: true, x: 0, y: 0 }];
  const layers: ParsedOraLayerNode[] = [];

  const tokenRe = /<(\/?)(stack|layer)\b([^>]*?)(\/?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(xmlText)) !== null) {
    const isClosing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] ?? '';
    const isSelfClosing = match[4] === '/';

    if (tag === 'stack') {
      if (isClosing) {
        if (stackFrames.length > 1) stackFrames.pop();
      } else if (!isSelfClosing) {
        const parent = stackFrames[stackFrames.length - 1];
        const attrs = parseXmlAttributes(rawAttrs);
        const sOpacity =
          attrs.opacity !== undefined ? clamp01(Number.parseFloat(attrs.opacity)) : 1;
        const sVisible = (attrs.visibility ?? 'visible').toLowerCase() !== 'hidden';
        const sx = Number.parseInt(attrs.x ?? '0', 10);
        const sy = Number.parseInt(attrs.y ?? '0', 10);
        stackFrames.push({
          opacity: parent.opacity * sOpacity,
          visible: parent.visible && sVisible,
          x: parent.x + (Number.isFinite(sx) ? sx : 0),
          y: parent.y + (Number.isFinite(sy) ? sy : 0),
        });
      }
      continue;
    }

    if (tag === 'layer' && !isClosing) {
      const parent = stackFrames[stackFrames.length - 1];
      const attrs = parseXmlAttributes(rawAttrs);
      const rawSrc = (attrs.src ?? '').replace(/\\/g, '/').replace(/^\.?\//, '');
      const opacityVal =
        attrs.opacity !== undefined ? clamp01(Number.parseFloat(attrs.opacity)) : 1;
      const visibleVal = (attrs.visibility ?? 'visible').toLowerCase() !== 'hidden';
      const { mode, unsupported } = oraCompositeOpToBlendMode(attrs['composite-op']);
      const lx = Number.parseInt(attrs.x ?? '0', 10);
      const ly = Number.parseInt(attrs.y ?? '0', 10);
      const name =
        attrs.name && attrs.name.trim().length > 0
          ? attrs.name
          : `Layer ${layers.length + 1}`;

      layers.push({
        name,
        src: rawSrc,
        opacity: clamp01(parent.opacity * opacityVal),
        visible: parent.visible && visibleVal,
        blendMode: mode,
        unsupportedCompositeOp: unsupported ? attrs['composite-op'] : undefined,
        x: parent.x + (Number.isFinite(lx) ? lx : 0),
        y: parent.y + (Number.isFinite(ly) ? ly : 0),
      });
    }
  }

  return { width, height, layers };
}

/**
 * Safely imports an OpenRaster (.ora) archive without DOM or script execution.
 * Falls back to `mergedimage.png` if no valid layer entries are found in `stack.xml`.
 */
export async function importOpenRasterOra(
  fileName: string,
  buffer: ArrayBuffer | Uint8Array,
): Promise<LayeredArtworkImportResult> {
  const bytes = toUint8Array(buffer);
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'OpenRaster file is empty.' };
  }
  if (bytes.byteLength > MAX_ARTWORK_FILE_BYTES) {
    return {
      ok: false,
      error: `OpenRaster file exceeds the ${Math.round(MAX_ARTWORK_FILE_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }
  if (!hasZipSignature(bytes)) {
    return { ok: false, error: 'Invalid OpenRaster (.ora) file: missing ZIP signature.' };
  }

  const listed = listZipEntries(bytes, {
    maxEntryBytes: 24 * 1024 * 1024,
    maxTotalBytes: 64 * 1024 * 1024,
    maxEntries: 512,
  });
  if (!listed.ok) {
    return { ok: false, error: `Invalid OpenRaster (.ora) archive: ${listed.error}` };
  }

  const entryMap = new Map<string, ZipReadEntry>();
  const lowerEntryMap = new Map<string, ZipReadEntry>();
  for (const entry of listed.entries) {
    entryMap.set(entry.name, entry);
    lowerEntryMap.set(entry.name.toLowerCase(), entry);
  }

  const warnings: string[] = [];
  const documentName = extractDocumentName(fileName);

  const mimeEntry = entryMap.get('mimetype') ?? lowerEntryMap.get('mimetype');
  if (mimeEntry) {
    const mimeBytes = await extractZipEntry(bytes, mimeEntry, 256);
    if (mimeBytes) {
      const mimeText = utf8Decoder.decode(mimeBytes).trim().toLowerCase();
      if (mimeText && !mimeText.includes('openraster')) {
        warnings.push(`Unexpected OpenRaster mimetype "${mimeText}".`);
      }
    }
  }

  const layers: ImportedArtworkLayer[] = [];
  let docWidth = 0;
  let docHeight = 0;

  const stackEntry = entryMap.get('stack.xml') ?? lowerEntryMap.get('stack.xml');
  if (stackEntry) {
    const stackBytes = await extractZipEntry(bytes, stackEntry, 2 * 1024 * 1024);
    if (!stackBytes) {
      warnings.push('Could not extract stack.xml; attempting mergedimage.png fallback.');
    } else {
      const stackXml = utf8Decoder.decode(stackBytes);
      const parsed = parseOpenRasterStackXml(stackXml);
      docWidth = parsed.width;
      docHeight = parsed.height;

      const totalDeclared = parsed.layers.length;
      if (totalDeclared > MAX_ARTWORK_LAYERS) {
        warnings.push(
          `OpenRaster document contains ${totalDeclared} layers; imported the top ${MAX_ARTWORK_LAYERS} layers.`,
        );
      }

      const limit = Math.min(totalDeclared, MAX_ARTWORK_LAYERS);
      for (let i = 0; i < limit; i++) {
        const meta = parsed.layers[i];
        if (!meta.src || !isSafeZipEntryPath(meta.src)) {
          warnings.push(`Skipped layer "${meta.name}" due to missing or unsafe src path.`);
          continue;
        }
        const entry = entryMap.get(meta.src) ?? lowerEntryMap.get(meta.src.toLowerCase());
        if (!entry) {
          warnings.push(`Skipped layer "${meta.name}": "${meta.src}" was not found in archive.`);
          continue;
        }
        const pngBytes = await extractZipEntry(bytes, entry, 24 * 1024 * 1024);
        if (!pngBytes) {
          warnings.push(`Skipped layer "${meta.name}": failed to extract "${meta.src}".`);
          continue;
        }
        const dims = readPngDimensions(pngBytes);
        if (!dims) {
          warnings.push(`Skipped layer "${meta.name}": "${meta.src}" is not a valid PNG image.`);
          continue;
        }
        if (meta.unsupportedCompositeOp) {
          warnings.push(
            `Layer "${meta.name}" uses blend mode "${meta.unsupportedCompositeOp}"; mapped to normal.`,
          );
        }
        layers.push({
          name: meta.name,
          opacity: meta.opacity,
          visible: meta.visible,
          blendMode: meta.blendMode,
          x: meta.x,
          y: meta.y,
          width: dims.width,
          height: dims.height,
          dataUrl: pngBytesToDataUrl(pngBytes),
        });
      }
    }
  } else {
    warnings.push('Missing stack.xml in OpenRaster archive; attempting mergedimage.png fallback.');
  }

  if (layers.length === 0) {
    const mergedEntry =
      entryMap.get('mergedimage.png') ?? lowerEntryMap.get('mergedimage.png');
    if (mergedEntry) {
      const mergedBytes = await extractZipEntry(bytes, mergedEntry, 24 * 1024 * 1024);
      const dims = mergedBytes ? readPngDimensions(mergedBytes) : null;
      if (mergedBytes && dims) {
        layers.push({
          name: 'Merged Image',
          opacity: 1,
          visible: true,
          blendMode: 'normal',
          x: 0,
          y: 0,
          width: dims.width,
          height: dims.height,
          dataUrl: pngBytesToDataUrl(mergedBytes),
        });
        warnings.push('No individual layers were imported; fell back to mergedimage.png.');
      }
    }
  }

  if (layers.length === 0) {
    return {
      ok: false,
      error: 'OpenRaster archive did not contain any valid PNG layers or mergedimage.png.',
    };
  }

  if (docWidth <= 0 || docHeight <= 0) {
    let maxW = 0;
    let maxH = 0;
    for (const layer of layers) {
      maxW = Math.max(maxW, Math.max(0, layer.x) + layer.width, layer.width);
      maxH = Math.max(maxH, Math.max(0, layer.y) + layer.height, layer.height);
    }
    docWidth = docWidth > 0 ? docWidth : Math.max(1, maxW);
    docHeight = docHeight > 0 ? docHeight : Math.max(1, maxH);
  }

  return {
    ok: true,
    format: 'openraster-ora',
    documentName,
    width: docWidth,
    height: docHeight,
    layers,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 2. Adobe Photoshop / CSP / Procreate (.psd) Importer & Synthetic Builder
// ---------------------------------------------------------------------------

class SafeBinaryReader {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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

  skip(len: number): boolean {
    if (!Number.isSafeInteger(len) || len < 0 || len > this.remaining) {
      return false;
    }
    this.offset += len;
    return true;
  }

  readU8(): number | null {
    if (this.remaining < 1) return null;
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readU16BE(): number | null {
    if (this.remaining < 2) return null;
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readI16BE(): number | null {
    if (this.remaining < 2) return null;
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readU32BE(): number | null {
    if (this.remaining < 4) return null;
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readI32BE(): number | null {
    if (this.remaining < 4) return null;
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readAscii(length: number): string | null {
    if (length < 0 || length > this.remaining) return null;
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return latin1Decoder.decode(slice);
  }

  readSlice(length: number): Uint8Array | null {
    if (length < 0 || length > this.remaining) return null;
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }
}

const PSD_COLOR_MODE_NAMES: Record<number, string> = {
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab',
};

function psdBlendKeyToMode(key: string): { mode: ArtworkBlendMode; unsupported: boolean } {
  switch (key) {
    case 'norm':
    case 'pass':
      return { mode: 'normal', unsupported: false };
    case 'mul ':
      return { mode: 'multiply', unsupported: false };
    case 'scrn':
      return { mode: 'screen', unsupported: false };
    default:
      return { mode: 'normal', unsupported: true };
  }
}

function blendModeToPsdKey(mode: ArtworkBlendMode | undefined): string {
  switch (mode) {
    case 'multiply':
      return 'mul ';
    case 'screen':
      return 'scrn';
    default:
      return 'norm';
  }
}

function decodePackBitsRow(
  src: Uint8Array,
  srcStart: number,
  srcLength: number,
  dst: Uint8Array,
  dstOffset: number,
  expectedPixels: number,
): void {
  const srcEnd = Math.min(src.byteLength, srcStart + srcLength);
  let inPos = srcStart;
  let outPos = 0;

  while (inPos < srcEnd && outPos < expectedPixels) {
    const raw = src[inPos++];
    const header = raw > 127 ? raw - 256 : raw;
    if (header >= 0) {
      const count = header + 1;
      for (let i = 0; i < count && inPos < srcEnd && outPos < expectedPixels; i++) {
        dst[dstOffset + outPos++] = src[inPos++];
      }
    } else if (header >= -127) {
      if (inPos >= srcEnd) break;
      const repeatVal = src[inPos++];
      const count = 1 - header;
      for (let i = 0; i < count && outPos < expectedPixels; i++) {
        dst[dstOffset + outPos++] = repeatVal;
      }
    }
    // header === -128 (0x80) is a PackBits no-op.
  }
}

function encodePackBitsRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  const len = row.byteLength;
  let i = 0;

  while (i < len) {
    let runLen = 1;
    while (i + runLen < len && runLen < 128 && row[i + runLen] === row[i]) {
      runLen++;
    }
    if (runLen >= 3) {
      out.push((257 - runLen) & 0xff); // signed (1 - runLen)
      out.push(row[i]);
      i += runLen;
      continue;
    }

    const litStart = i;
    while (i < len && i - litStart < 128) {
      if (i + 2 < len && row[i] === row[i + 1] && row[i] === row[i + 2]) {
        break;
      }
      i++;
    }
    const litLen = i - litStart;
    if (litLen > 0) {
      out.push(litLen - 1);
      for (let j = litStart; j < i; j++) {
        out.push(row[j]);
      }
    }
  }

  return new Uint8Array(out);
}

interface PsdChannelRecord {
  id: number;
  dataLength: number;
}

interface PsdLayerRecord {
  top: number;
  left: number;
  bottom: number;
  right: number;
  channels: PsdChannelRecord[];
  blendMode: ArtworkBlendMode;
  unsupportedBlendKey?: string;
  opacity: number;
  visible: boolean;
  name: string;
}

function decodePsdChannelImageData(
  bytes: Uint8Array,
  startOffset: number,
  dataLength: number,
  width: number,
  height: number,
): { ok: true; data: Uint8Array } | { ok: false; reason: string } {
  const pixelCount = width * height;
  if (dataLength < 2 || startOffset + dataLength > bytes.byteLength) {
    return { ok: false, reason: 'Channel data is truncated.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compression = view.getUint16(startOffset, false);

  if (compression === 0) {
    const rawStart = startOffset + 2;
    if (rawStart + pixelCount > startOffset + dataLength) {
      return { ok: false, reason: 'Raw channel payload is shorter than layer bounds.' };
    }
    return { ok: true, data: bytes.subarray(rawStart, rawStart + pixelCount) };
  }

  if (compression === 1) {
    const tableStart = startOffset + 2;
    const tableBytes = height * 2;
    if (tableStart + tableBytes > startOffset + dataLength) {
      return { ok: false, reason: 'PackBits scanline table is truncated.' };
    }
    const rowCounts = new Uint16Array(height);
    for (let y = 0; y < height; y++) {
      rowCounts[y] = view.getUint16(tableStart + y * 2, false);
    }
    const out = new Uint8Array(pixelCount);
    let dataPos = tableStart + tableBytes;
    const blockEnd = startOffset + dataLength;
    for (let y = 0; y < height; y++) {
      const rowByteLen = rowCounts[y];
      if (dataPos + rowByteLen > blockEnd) {
        return { ok: false, reason: 'PackBits scanline data exceeds channel bounds.' };
      }
      decodePackBitsRow(bytes, dataPos, rowByteLen, out, y * width, width);
      dataPos += rowByteLen;
    }
    return { ok: true, data: out };
  }

  return {
    ok: false,
    reason: `Unsupported PSD channel compression method (${compression}).`,
  };
}

function assembleChannelsToRgba(
  width: number,
  height: number,
  colorMode: 1 | 3,
  channelMap: Map<number, Uint8Array>,
): Uint8Array {
  const pixelCount = width * height;
  const rgba = new Uint8Array(pixelCount * 4);
  const alphaCh = channelMap.get(-1);

  if (colorMode === 1) {
    const grayCh = channelMap.get(0);
    for (let i = 0; i < pixelCount; i++) {
      const g = grayCh ? grayCh[i] : 0;
      const p = i * 4;
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = alphaCh ? alphaCh[i] : 255;
    }
    return rgba;
  }

  const rCh = channelMap.get(0);
  const gCh = channelMap.get(1);
  const bCh = channelMap.get(2);
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    rgba[p] = rCh ? rCh[i] : 0;
    rgba[p + 1] = gCh ? gCh[i] : 0;
    rgba[p + 2] = bCh ? bCh[i] : 0;
    rgba[p + 3] = alphaCh ? alphaCh[i] : 255;
  }
  return rgba;
}

function decodePsdMergedComposite(
  bytes: Uint8Array,
  startOffset: number,
  width: number,
  height: number,
  channels: number,
  colorMode: 1 | 3,
  hasMergedTransparency: boolean,
): { ok: true; rgba: Uint8Array } | { ok: false; error: string } {
  if (startOffset + 2 > bytes.byteLength) {
    return { ok: false, error: 'PSD merged image section is missing or truncated.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compression = view.getUint16(startOffset, false);
  const pixelCount = width * height;
  const neededChannels = colorMode === 1 ? (channels >= 2 ? 2 : 1) : channels >= 4 ? 4 : 3;
  const channelsToRead = Math.min(channels, neededChannels);
  const planes: Uint8Array[] = [];

  if (compression === 0) {
    let pos = startOffset + 2;
    for (let c = 0; c < channelsToRead; c++) {
      if (pos + pixelCount > bytes.byteLength) {
        return { ok: false, error: 'PSD raw merged image data is truncated.' };
      }
      planes.push(bytes.subarray(pos, pos + pixelCount));
      pos += pixelCount;
    }
  } else if (compression === 1) {
    const tableStart = startOffset + 2;
    const totalRows = channels * height;
    const tableBytes = totalRows * 2;
    if (tableStart + tableBytes > bytes.byteLength) {
      return { ok: false, error: 'PSD merged PackBits scanline table is truncated.' };
    }
    let dataPos = tableStart + tableBytes;
    for (let c = 0; c < channelsToRead; c++) {
      const plane = new Uint8Array(pixelCount);
      for (let y = 0; y < height; y++) {
        const rowByteLen = view.getUint16(tableStart + (c * height + y) * 2, false);
        if (dataPos + rowByteLen > bytes.byteLength) {
          return { ok: false, error: 'PSD merged PackBits scanline data is truncated.' };
        }
        decodePackBitsRow(bytes, dataPos, rowByteLen, plane, y * width, width);
        dataPos += rowByteLen;
      }
      planes.push(plane);
    }
  } else {
    return {
      ok: false,
      error: `Unsupported PSD merged image compression method (${compression}).`,
    };
  }

  const rgba = new Uint8Array(pixelCount * 4);
  if (colorMode === 1) {
    const gray = planes[0];
    const alpha = planes.length >= 2 && (hasMergedTransparency || channels === 2) ? planes[1] : null;
    for (let i = 0; i < pixelCount; i++) {
      const g = gray ? gray[i] : 0;
      const p = i * 4;
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = alpha ? alpha[i] : 255;
    }
    return { ok: true, rgba };
  }

  const r = planes[0];
  const g = planes[1];
  const b = planes[2];
  const alpha =
    planes.length >= 4 && (hasMergedTransparency || channels === 4) ? planes[3] : null;
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    rgba[p] = r ? r[i] : 0;
    rgba[p + 1] = g ? g[i] : 0;
    rgba[p + 2] = b ? b[i] : 0;
    rgba[p + 3] = alpha ? alpha[i] : 255;
  }
  return { ok: true, rgba };
}

/**
 * Safely imports an Adobe Photoshop / Clip Studio Paint / Procreate (.psd) document.
 * Supports 8-bit RGB and 8-bit Grayscale PSD v1 files with raw (0) and PackBits RLE (1)
 * channel compression. Returns layers in top-to-bottom visual stacking order.
 */
export function importPsdDocument(
  fileName: string,
  buffer: ArrayBuffer | Uint8Array,
): LayeredArtworkImportResult {
  const bytes = toUint8Array(buffer);
  if (bytes.byteLength < 26) {
    return { ok: false, error: 'Invalid or truncated PSD file: header is incomplete.' };
  }
  if (bytes.byteLength > MAX_ARTWORK_FILE_BYTES) {
    return {
      ok: false,
      error: `PSD file exceeds the ${Math.round(MAX_ARTWORK_FILE_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }

  const reader = new SafeBinaryReader(bytes);
  const sig = reader.readAscii(4);
  if (sig !== '8BPS') {
    return { ok: false, error: 'Invalid PSD file: missing 8BPS header signature.' };
  }

  const version = reader.readU16BE();
  if (version === 2) {
    return {
      ok: false,
      error:
        'PSB (Large Document Format, version 2) is not supported. Save as a standard 8-bit PSD file.',
    };
  }
  if (version !== 1) {
    return { ok: false, error: `Unsupported PSD version (${String(version)}). Expected version 1.` };
  }

  // 6 reserved bytes
  if (!reader.skip(6)) {
    return { ok: false, error: 'Truncated PSD header.' };
  }

  const channels = reader.readU16BE();
  const height = reader.readU32BE();
  const width = reader.readU32BE();
  const depth = reader.readU16BE();
  const colorMode = reader.readU16BE();

  if (
    channels === null ||
    height === null ||
    width === null ||
    depth === null ||
    colorMode === null
  ) {
    return { ok: false, error: 'Truncated PSD header.' };
  }

  if (channels < 1 || channels > 56) {
    return { ok: false, error: `Invalid PSD channel count (${channels}). Expected 1 to 56.` };
  }
  if (width < 1 || height < 1) {
    return { ok: false, error: `Invalid PSD dimensions (${width}x${height}).` };
  }
  if (width > MAX_PSD_DIMENSION || height > MAX_PSD_DIMENSION) {
    return {
      ok: false,
      error: `PSD dimensions (${width}x${height}) exceed the maximum supported size of ${MAX_PSD_DIMENSION}x${MAX_PSD_DIMENSION}.`,
    };
  }
  if (depth !== 8) {
    return {
      ok: false,
      error: `Unsupported PSD bit depth (${depth}-bit). Convert to 8-bit per channel before importing.`,
    };
  }
  if (colorMode !== 1 && colorMode !== 3) {
    const modeName = PSD_COLOR_MODE_NAMES[colorMode] ?? `Unknown (${colorMode})`;
    return {
      ok: false,
      error: `Unsupported PSD color mode: ${modeName}. Convert to 8-bit RGB or Grayscale before importing.`,
    };
  }

  // Color Mode Data section
  const colorModeLen = reader.readU32BE();
  if (colorModeLen === null || !reader.skip(colorModeLen)) {
    return { ok: false, error: 'Corrupt PSD: Color Mode Data section is out of bounds.' };
  }

  // Image Resources section
  const imageResourcesLen = reader.readU32BE();
  if (imageResourcesLen === null || !reader.skip(imageResourcesLen)) {
    return { ok: false, error: 'Corrupt PSD: Image Resources section is out of bounds.' };
  }

  // Layer and Mask Information section
  const layerAndMaskLen = reader.readU32BE();
  if (layerAndMaskLen === null || layerAndMaskLen > reader.remaining) {
    return {
      ok: false,
      error: 'Corrupt PSD: Layer and Mask Information section is out of bounds.',
    };
  }

  const layerAndMaskEnd = reader.offset + layerAndMaskLen;
  const warnings: string[] = [];
  const extractedLayersBottomUp: ImportedArtworkLayer[] = [];
  let mergedHasTransparency = false;

  if (layerAndMaskLen >= 4) {
    const layerInfoLen = reader.readU32BE();
    if (layerInfoLen === null || reader.offset + layerInfoLen > layerAndMaskEnd) {
      warnings.push('PSD Layer Info section is malformed; attempting merged composite fallback.');
    } else if (layerInfoLen >= 2) {
      const layerInfoEnd = reader.offset + layerInfoLen;
      const rawLayerCount = reader.readI16BE();
      if (rawLayerCount !== null && rawLayerCount !== 0) {
        if (rawLayerCount < 0) {
          mergedHasTransparency = true;
        }
        const layerCount = Math.abs(rawLayerCount);
        const records: PsdLayerRecord[] = [];
        let recordsValid = true;

        for (let i = 0; i < layerCount; i++) {
          const top = reader.readI32BE();
          const left = reader.readI32BE();
          const bottom = reader.readI32BE();
          const right = reader.readI32BE();
          const chCount = reader.readU16BE();
          if (
            top === null ||
            left === null ||
            bottom === null ||
            right === null ||
            chCount === null ||
            chCount > 64
          ) {
            recordsValid = false;
            break;
          }

          const layerChannels: PsdChannelRecord[] = [];
          for (let c = 0; c < chCount; c++) {
            const id = reader.readI16BE();
            const dataLength = reader.readU32BE();
            if (id === null || dataLength === null) {
              recordsValid = false;
              break;
            }
            layerChannels.push({ id, dataLength });
          }
          if (!recordsValid) break;

          const blendSig = reader.readAscii(4);
          const blendKey = reader.readAscii(4);
          const opacityByte = reader.readU8();
          const clipping = reader.readU8();
          const flags = reader.readU8();
          const filler = reader.readU8();
          const extraLen = reader.readU32BE();
          if (
            blendSig !== '8BIM' ||
            blendKey === null ||
            opacityByte === null ||
            clipping === null ||
            flags === null ||
            filler === null ||
            extraLen === null ||
            reader.offset + extraLen > layerInfoEnd
          ) {
            recordsValid = false;
            break;
          }

          const extraEnd = reader.offset + extraLen;
          let layerName = `Layer ${i + 1}`;

          // Parse Extra Data: mask data, blending ranges, Pascal name, optional Unicode 'luni'
          const maskDataLen = reader.readU32BE();
          if (maskDataLen !== null && reader.offset + maskDataLen <= extraEnd) {
            reader.skip(maskDataLen);
            const blendRangesLen = reader.readU32BE();
            if (blendRangesLen !== null && reader.offset + blendRangesLen <= extraEnd) {
              reader.skip(blendRangesLen);
              const pascalLen = reader.readU8();
              if (pascalLen !== null && reader.offset + pascalLen <= extraEnd) {
                const nameSlice = reader.readSlice(pascalLen);
                if (nameSlice && nameSlice.byteLength > 0) {
                  const decoded = utf8Decoder.decode(nameSlice).trim();
                  if (decoded.length > 0) layerName = decoded;
                }
                // Pascal string padded to a multiple of 4 bytes (including the 1-byte length)
                const pad = (4 - ((1 + pascalLen) % 4)) % 4;
                if (reader.offset + pad <= extraEnd) {
                  reader.skip(pad);
                }

                // Scan optional Additional Layer Info blocks for Unicode name ('luni')
                while (reader.offset + 12 <= extraEnd) {
                  const tagSig = reader.readAscii(4);
                  const tagKey = reader.readAscii(4);
                  const tagLen = reader.readU32BE();
                  if (
                    (tagSig !== '8BIM' && tagSig !== '8B64') ||
                    tagKey === null ||
                    tagLen === null ||
                    reader.offset + tagLen > extraEnd
                  ) {
                    break;
                  }
                  const tagEnd = reader.offset + tagLen;
                  if (tagKey === 'luni' && tagLen >= 4) {
                    const charCount = reader.readU32BE();
                    if (
                      charCount !== null &&
                      charCount > 0 &&
                      reader.offset + charCount * 2 <= tagEnd
                    ) {
                      const utf16Bytes = reader.readSlice(charCount * 2);
                      if (utf16Bytes) {
                        const unicodeName = utf16BeDecoder
                          .decode(utf16Bytes)
                          .replace(/\0+$/g, '')
                          .trim();
                        if (unicodeName.length > 0) {
                          layerName = unicodeName;
                        }
                      }
                    }
                  }
                  reader.seek(tagEnd + (tagLen % 2 === 1 && tagEnd < extraEnd ? 1 : 0));
                }
              }
            }
          }

          reader.seek(extraEnd);
          const { mode, unsupported } = psdBlendKeyToMode(blendKey);
          records.push({
            top,
            left,
            bottom,
            right,
            channels: layerChannels,
            blendMode: mode,
            unsupportedBlendKey: unsupported ? blendKey : undefined,
            opacity: opacityByte / 255,
            visible: (flags & 0x02) === 0,
            name: layerName,
          });
        }

        if (!recordsValid) {
          warnings.push(
            'Encountered malformed PSD layer records; attempting merged composite fallback.',
          );
        } else {
          let skippedEmptyCount = 0;
          let truncatedLayerCount = 0;

          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            const layerW = rec.right - rec.left;
            const layerH = rec.bottom - rec.top;
            const hasValidBounds =
              layerW > 0 &&
              layerH > 0 &&
              layerW <= MAX_PSD_DIMENSION &&
              layerH <= MAX_PSD_DIMENSION;

            const shouldDecode =
              hasValidBounds && extractedLayersBottomUp.length < MAX_ARTWORK_LAYERS;

            const decodedChannels = new Map<number, Uint8Array>();
            let channelDecodeError: string | null = null;

            for (let c = 0; c < rec.channels.length; c++) {
              const ch = rec.channels[c];
              const chStart = reader.offset;
              const chEnd = chStart + ch.dataLength;
              if (chEnd > layerInfoEnd) {
                channelDecodeError = 'Channel image data extends past Layer Info section.';
                reader.seek(layerInfoEnd);
                break;
              }
              const isColorOrAlpha =
                ch.id === -1 || ch.id === 0 || (colorMode === 3 && (ch.id === 1 || ch.id === 2));
              if (shouldDecode && isColorOrAlpha && !channelDecodeError) {
                const decoded = decodePsdChannelImageData(
                  bytes,
                  chStart,
                  ch.dataLength,
                  layerW,
                  layerH,
                );
                if (decoded.ok) {
                  decodedChannels.set(ch.id, decoded.data);
                } else {
                  channelDecodeError = decoded.reason;
                }
              }
              reader.seek(chEnd);
            }

            if (!hasValidBounds) {
              skippedEmptyCount++;
              continue;
            }
            if (extractedLayersBottomUp.length >= MAX_ARTWORK_LAYERS) {
              truncatedLayerCount++;
              continue;
            }
            if (channelDecodeError) {
              warnings.push(`Skipped layer "${rec.name}": ${channelDecodeError}`);
              continue;
            }

            const rgba = assembleChannelsToRgba(layerW, layerH, colorMode, decodedChannels);
            const pngBytes = encodeRgbaToPngBytes(layerW, layerH, rgba);
            if (rec.unsupportedBlendKey) {
              warnings.push(
                `Layer "${rec.name}" uses PSD blend mode "${rec.unsupportedBlendKey.trim()}"; mapped to normal.`,
              );
            }

            extractedLayersBottomUp.push({
              name: rec.name,
              opacity: rec.opacity,
              visible: rec.visible,
              blendMode: rec.blendMode,
              x: rec.left,
              y: rec.top,
              width: layerW,
              height: layerH,
              dataUrl: pngBytesToDataUrl(pngBytes),
            });
          }

          if (skippedEmptyCount > 0) {
            warnings.push(
              `Skipped ${skippedEmptyCount} empty, folder, text, or adjustment layer(s) with 0x0 raster bounds.`,
            );
          }
          if (truncatedLayerCount > 0) {
            warnings.push(
              `PSD contains more than ${MAX_ARTWORK_LAYERS} raster layers; skipped ${truncatedLayerCount} additional layer(s).`,
            );
          }
        }
      }
    }
  }

  // Return layers in top-to-bottom visual stacking order (PSD stores them bottom-to-top)
  const layers = extractedLayersBottomUp.reverse();

  // Fallback to Merged Image Data section if no raster layers were extracted
  if (layers.length === 0) {
    const merged = decodePsdMergedComposite(
      bytes,
      layerAndMaskEnd,
      width,
      height,
      channels,
      colorMode,
      mergedHasTransparency,
    );
    if (!merged.ok) {
      return {
        ok: false,
        error: `Could not extract PSD layers or merged composite: ${merged.error}`,
      };
    }
    const pngBytes = encodeRgbaToPngBytes(width, height, merged.rgba);
    layers.push({
      name: 'Merged Composite',
      opacity: 1,
      visible: true,
      blendMode: 'normal',
      x: 0,
      y: 0,
      width,
      height,
      dataUrl: pngBytesToDataUrl(pngBytes),
    });
    warnings.push(
      'No individual raster layers were found in the PSD; imported the merged composite image.',
    );
  }

  return {
    ok: true,
    format: 'photoshop-psd',
    documentName: extractDocumentName(fileName),
    width,
    height,
    layers,
    warnings,
  };
}

function concatBuffers(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function encodePsdChannelBlock(
  plane: Uint8Array,
  width: number,
  height: number,
  compression: 0 | 1,
): Uint8Array {
  if (compression === 0) {
    const out = new Uint8Array(2 + plane.byteLength);
    out[0] = 0;
    out[1] = 0;
    out.set(plane, 2);
    return out;
  }

  const encodedRows: Uint8Array[] = [];
  let payloadLen = 0;
  for (let y = 0; y < height; y++) {
    const row = plane.subarray(y * width, (y + 1) * width);
    const enc = encodePackBitsRow(row);
    encodedRows.push(enc);
    payloadLen += enc.byteLength;
  }

  const out = new Uint8Array(2 + height * 2 + payloadLen);
  const view = new DataView(out.buffer);
  view.setUint16(0, 1, false);
  for (let y = 0; y < height; y++) {
    view.setUint16(2 + y * 2, encodedRows[y].byteLength, false);
  }
  let pos = 2 + height * 2;
  for (const row of encodedRows) {
    out.set(row, pos);
    pos += row.byteLength;
  }
  return out;
}

/**
 * Builds a spec-compliant synthetic PSD binary buffer for testing and tooling.
 * `options.layers` is provided in top-to-bottom order and serialized bottom-to-top per PSD spec.
 */
export function createSyntheticPsdBuffer(options: SyntheticPsdOptions): Uint8Array {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  const version = options.version ?? 1;
  const depth = options.depth ?? 8;
  const colorMode = options.colorMode ?? 3;
  const docChannels = colorMode === 1 ? 2 : colorMode === 4 ? 4 : 4;

  // 1. Header (26 bytes)
  const header = new Uint8Array(26);
  const hv = new DataView(header.buffer);
  header.set(utf8Encoder.encode('8BPS'), 0);
  hv.setUint16(4, version, false);
  hv.setUint16(12, docChannels, false);
  hv.setUint32(14, height, false);
  hv.setUint32(18, width, false);
  hv.setUint16(22, depth, false);
  hv.setUint16(24, colorMode, false);

  // 2. Color Mode Data (empty: 4-byte length 0)
  const colorModeSection = new Uint8Array(4);
  // 3. Image Resources (empty: 4-byte length 0)
  const imageResourcesSection = new Uint8Array(4);

  // 4. Layer and Mask Information section
  const layersBottomUp = [...(options.layers ?? [])].reverse();
  let layerAndMaskSection: Uint8Array;

  if (layersBottomUp.length === 0) {
    layerAndMaskSection = new Uint8Array(4);
  } else {
    const recordParts: Uint8Array[] = [];
    const channelDataParts: Uint8Array[] = [];

    for (const layer of layersBottomUp) {
      const lw = Math.max(0, Math.round(layer.width));
      const lh = Math.max(0, Math.round(layer.height));
      const lx = Math.round(layer.x ?? 0);
      const ly = Math.round(layer.y ?? 0);
      const compression = layer.compression ?? 0;

      const channelIds = colorMode === 1 ? [0, -1] : [-1, 0, 1, 2];
      const pixelCount = lw * lh;
      const encodedChannels: Array<{ id: number; bytes: Uint8Array }> = [];

      for (const chId of channelIds) {
        const plane = new Uint8Array(pixelCount);
        for (let i = 0; i < pixelCount; i++) {
          const p = i * 4;
          if (chId === -1) plane[i] = layer.rgba[p + 3] ?? 255;
          else if (chId === 0) plane[i] = layer.rgba[p] ?? 0;
          else if (chId === 1) plane[i] = layer.rgba[p + 1] ?? 0;
          else if (chId === 2) plane[i] = layer.rgba[p + 2] ?? 0;
        }
        const block =
          pixelCount === 0
            ? new Uint8Array([0, 0])
            : encodePsdChannelBlock(plane, lw, lh, compression);
        encodedChannels.push({ id: chId, bytes: block });
        channelDataParts.push(block);
      }

      const nameBytes = utf8Encoder.encode(layer.name).subarray(0, 255);
      const pascalPad = (4 - ((1 + nameBytes.byteLength) % 4)) % 4;
      const extraLen = 4 + 4 + 1 + nameBytes.byteLength + pascalPad;

      const recSize = 16 + 2 + encodedChannels.length * 6 + 4 + 4 + 4 + 4 + extraLen;
      const rec = new Uint8Array(recSize);
      const rv = new DataView(rec.buffer);
      let pos = 0;
      rv.setInt32(pos, ly, false);
      pos += 4;
      rv.setInt32(pos, lx, false);
      pos += 4;
      rv.setInt32(pos, ly + lh, false);
      pos += 4;
      rv.setInt32(pos, lx + lw, false);
      pos += 4;
      rv.setUint16(pos, encodedChannels.length, false);
      pos += 2;
      for (const ec of encodedChannels) {
        rv.setInt16(pos, ec.id, false);
        pos += 2;
        rv.setUint32(pos, ec.bytes.byteLength, false);
        pos += 4;
      }
      rec.set(utf8Encoder.encode('8BIM'), pos);
      pos += 4;
      rec.set(utf8Encoder.encode(blendModeToPsdKey(layer.blendMode)), pos);
      pos += 4;
      rec[pos++] = Math.round(clamp01(layer.opacity ?? 1) * 255);
      rec[pos++] = 0; // clipping
      rec[pos++] = layer.visible === false ? 0x02 : 0x00; // flags: bit 1 = hidden
      rec[pos++] = 0; // filler
      rv.setUint32(pos, extraLen, false);
      pos += 4;
      rv.setUint32(pos, 0, false); // mask data len
      pos += 4;
      rv.setUint32(pos, 0, false); // blending ranges len
      pos += 4;
      rec[pos++] = nameBytes.byteLength;
      rec.set(nameBytes, pos);
      recordParts.push(rec);
    }

    const layerCountBuf = new Uint8Array(2);
    const lcv = new DataView(layerCountBuf.buffer);
    const signedCount = options.negativeLayerCount
      ? -layersBottomUp.length
      : layersBottomUp.length;
    lcv.setInt16(0, signedCount, false);

    let layerInfoPayload = concatBuffers([layerCountBuf, ...recordParts, ...channelDataParts]);
    if (layerInfoPayload.byteLength % 2 === 1) {
      layerInfoPayload = concatBuffers([layerInfoPayload, new Uint8Array(1)]);
    }

    const layerInfoLenBuf = new Uint8Array(4);
    new DataView(layerInfoLenBuf.buffer).setUint32(0, layerInfoPayload.byteLength, false);

    const layerAndMaskBody = concatBuffers([layerInfoLenBuf, layerInfoPayload]);
    const layerAndMaskLenBuf = new Uint8Array(4);
    new DataView(layerAndMaskLenBuf.buffer).setUint32(0, layerAndMaskBody.byteLength, false);

    layerAndMaskSection = concatBuffers([layerAndMaskLenBuf, layerAndMaskBody]);
  }

  // 5. Merged Image Data section
  const mergedRgba = options.mergedRgba ?? new Uint8Array(width * height * 4);
  const mergedCompression = options.mergedCompression ?? 0;
  const pixelCount = width * height;
  const mergedPlanes: Uint8Array[] = [];
  for (let c = 0; c < docChannels; c++) {
    const plane = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      if (colorMode === 1) {
        plane[i] = c === 0 ? (mergedRgba[p] ?? 0) : (mergedRgba[p + 3] ?? 255);
      } else {
        plane[i] = mergedRgba[p + c] ?? (c === 3 ? 255 : 0);
      }
    }
    mergedPlanes.push(plane);
  }

  let mergedSection: Uint8Array;
  if (mergedCompression === 0) {
    const compBuf = new Uint8Array([0, 0]);
    mergedSection = concatBuffers([compBuf, ...mergedPlanes]);
  } else {
    const rowCounts = new Uint8Array(docChannels * height * 2);
    const rcv = new DataView(rowCounts.buffer);
    const rowChunks: Uint8Array[] = [];
    for (let c = 0; c < docChannels; c++) {
      const plane = mergedPlanes[c];
      for (let y = 0; y < height; y++) {
        const enc = encodePackBitsRow(plane.subarray(y * width, (y + 1) * width));
        rcv.setUint16((c * height + y) * 2, enc.byteLength, false);
        rowChunks.push(enc);
      }
    }
    const compBuf = new Uint8Array([0, 1]);
    mergedSection = concatBuffers([compBuf, rowCounts, ...rowChunks]);
  }

  return concatBuffers([
    header,
    colorModeSection,
    imageResourcesSection,
    layerAndMaskSection,
    mergedSection,
  ]);
}

// ---------------------------------------------------------------------------
// 3. SVG Vector Sketch Export & Safe Import
// ---------------------------------------------------------------------------

function normalizeVec3(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-8) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function computeFillPlaneBasis(
  normal: Vec3,
  preferredTangent: Vec3,
): { tangent: Vec3; bitangent: Vec3 } {
  const n = normalizeVec3(normal, [0, 0, 1]);
  const dot = preferredTangent[0] * n[0] + preferredTangent[1] * n[1] + preferredTangent[2] * n[2];
  const ortho: Vec3 = [
    preferredTangent[0] - n[0] * dot,
    preferredTangent[1] - n[1] * dot,
    preferredTangent[2] - n[2] * dot,
  ];
  const fallbackTangent: Vec3 =
    Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [n[1], -n[0], 0];
  const tangent = normalizeVec3(ortho, normalizeVec3(fallbackTangent, [1, 0, 0]));
  const bitangent = normalizeVec3(crossVec3(n, tangent), [0, 1, 0]);
  return { tangent, bitangent };
}

function isGroupEffectivelyVisible(
  groupId: string,
  groupMap: Map<string, GroupData>,
): { visible: boolean; opacity: number } {
  let opacity = 1;
  let current = groupMap.get(groupId);
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current.id)) break;
    visited.add(current.id);
    if (!current.visible) return { visible: false, opacity: 0 };
    opacity *= clamp01(current.opacity);
    current = current.parentId ? groupMap.get(current.parentId) : undefined;
  }
  return { visible: true, opacity };
}

/**
 * Exports projected 3D strokes and fill polygons into an editable SVG document
 * grouped by layer/group, suitable for Illustrator, Figma, and Inkscape.
 */
export function exportSceneToSvg(options: ExportSceneToSvgOptions): string {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  const groupMap = new Map<string, GroupData>();
  for (const g of options.groups) {
    groupMap.set(g.id, g);
  }

  const fillsByGroup = new Map<string, FillPolygonData[]>();
  for (const fill of options.fills) {
    const list = fillsByGroup.get(fill.groupId);
    if (list) list.push(fill);
    else fillsByGroup.set(fill.groupId, [fill]);
  }

  const strokesByGroup = new Map<string, StrokeData[]>();
  for (const stroke of options.strokes) {
    if (stroke.isMaskStroke) continue;
    const list = strokesByGroup.get(stroke.groupId);
    if (list) list.push(stroke);
    else strokesByGroup.set(stroke.groupId, [stroke]);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  ];

  if (!options.transparentBackground && options.backgroundColor) {
    lines.push(
      `  <rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(options.backgroundColor)}" />`,
    );
  }

  const orderedGroupIds: string[] = options.groups.map((g) => g.id);
  const seenGroupIds = new Set<string>(orderedGroupIds);
  for (const gid of fillsByGroup.keys()) {
    if (!seenGroupIds.has(gid)) {
      seenGroupIds.add(gid);
      orderedGroupIds.push(gid);
    }
  }
  for (const gid of strokesByGroup.keys()) {
    if (!seenGroupIds.has(gid)) {
      seenGroupIds.add(gid);
      orderedGroupIds.push(gid);
    }
  }

  for (const groupId of orderedGroupIds) {
    const group = groupMap.get(groupId);
    const vis = isGroupEffectivelyVisible(groupId, groupMap);
    if (!vis.visible) continue;

    const groupFills = fillsByGroup.get(groupId) ?? [];
    const groupStrokes = strokesByGroup.get(groupId) ?? [];
    const childLines: string[] = [];

    for (const fill of groupFills) {
      if (fill.contour.length < 3) continue;
      const basis = computeFillPlaneBasis(fill.planeNormal, fill.planeTangent);
      const [ox, oy, oz] = fill.planeOrigin;
      const projectedPoints: string[] = [];

      for (const [u, v] of fill.contour) {
        if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
        const worldPt: Vec3 = [
          ox + basis.tangent[0] * u + basis.bitangent[0] * v,
          oy + basis.tangent[1] * u + basis.bitangent[1] * v,
          oz + basis.tangent[2] * u + basis.bitangent[2] * v,
        ];
        const proj = options.projectPoint(worldPt);
        if (proj && proj.visible && Number.isFinite(proj.x) && Number.isFinite(proj.y)) {
          projectedPoints.push(`${formatNumber(proj.x)},${formatNumber(proj.y)}`);
        }
      }

      if (projectedPoints.length >= 3) {
        const fillOpacity = clamp01(fill.material.opacity);
        childLines.push(
          `    <polygon points="${projectedPoints.join(' ')}" fill="${escapeXml(fill.material.color)}" fill-opacity="${formatNumber(fillOpacity, 4)}" />`,
        );
      }
    }

    for (const stroke of groupStrokes) {
      if (stroke.points.length === 0) continue;
      const runs: Array<Array<{ x: number; y: number }>> = [];
      let currentRun: Array<{ x: number; y: number }> = [];
      let scaleSum = 0;
      let scaleCount = 0;

      for (const pt of stroke.points) {
        const proj = options.projectPoint(pt.position);
        if (proj && proj.visible && Number.isFinite(proj.x) && Number.isFinite(proj.y)) {
          currentRun.push({ x: proj.x, y: proj.y });
          if (proj.scale !== undefined && Number.isFinite(proj.scale) && proj.scale > 0) {
            scaleSum += proj.scale;
            scaleCount++;
          }
        } else if (currentRun.length > 0) {
          runs.push(currentRun);
          currentRun = [];
        }
      }
      if (currentRun.length > 0) {
        runs.push(currentRun);
      }
      if (runs.length === 0) continue;

      const dSegments: string[] = [];
      for (const run of runs) {
        const first = run[0];
        if (run.length === 1) {
          dSegments.push(
            `M ${formatNumber(first.x)} ${formatNumber(first.y)} L ${formatNumber(first.x + 0.01)} ${formatNumber(first.y)}`,
          );
        } else {
          const cmds = [`M ${formatNumber(first.x)} ${formatNumber(first.y)}`];
          for (let i = 1; i < run.length; i++) {
            cmds.push(`L ${formatNumber(run[i].x)} ${formatNumber(run[i].y)}`);
          }
          dSegments.push(cmds.join(' '));
        }
      }

      const avgScale = scaleCount > 0 ? scaleSum / scaleCount : 1;
      const strokeWidth = Math.max(0.5, stroke.size * avgScale);
      const strokeOpacity = clamp01(stroke.material.opacity);

      childLines.push(
        `    <path d="${dSegments.join(' ')}" fill="none" stroke="${escapeXml(stroke.material.color)}" stroke-width="${formatNumber(strokeWidth, 2)}" stroke-opacity="${formatNumber(strokeOpacity, 4)}" stroke-linecap="round" stroke-linejoin="round" />`,
      );
    }

    if (childLines.length > 0) {
      const gName = group ? group.name : 'Ungrouped';
      lines.push(
        `  <g id="group-${sanitizeSvgId(groupId)}" data-name="${escapeXml(gName)}" opacity="${formatNumber(vis.opacity, 4)}">`,
      );
      lines.push(...childLines);
      lines.push('  </g>');
    }
  }

  lines.push('</svg>');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Safe SVG Parser Helpers
// ---------------------------------------------------------------------------

const NAMED_SVG_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  navy: '#000080',
  teal: '#008080',
  lime: '#00ff00',
  maroon: '#800000',
  olive: '#808000',
  indigo: '#4b0082',
  violet: '#ee82ee',
  gold: '#ffd700',
  coral: '#ff7f50',
  crimson: '#dc143c',
  tomato: '#ff6347',
  salmon: '#fa8072',
  turquoise: '#40e0d0',
  skyblue: '#87ceeb',
  slategray: '#708090',
  slategrey: '#708090',
};

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function parseSvgColor(
  raw: string | undefined,
): { hex: string | null; isNone: boolean; alpha?: number } {
  if (!raw) return { hex: null, isNone: false };
  const s = raw.trim().toLowerCase();
  if (!s || s === 'inherit') return { hex: null, isNone: false };
  if (s === 'none' || s === 'transparent') return { hex: null, isNone: true };
  if (s.startsWith('url(')) return { hex: null, isNone: false };

  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (/^[0-9a-f]{3}$/.test(h)) {
      return {
        hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`,
        isNone: false,
      };
    }
    if (/^[0-9a-f]{4}$/.test(h)) {
      const a = Number.parseInt(h[3] + h[3], 16) / 255;
      return {
        hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`,
        isNone: false,
        alpha: a,
      };
    }
    if (/^[0-9a-f]{6}$/.test(h)) {
      return { hex: `#${h}`, isNone: false };
    }
    if (/^[0-9a-f]{8}$/.test(h)) {
      const a = Number.parseInt(h.slice(6, 8), 16) / 255;
      return { hex: `#${h.slice(0, 6)}`, isNone: false, alpha: a };
    }
    return { hex: null, isNone: false };
  }

  const rgbMatch =
    /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/.exec(
      s,
    );
  if (rgbMatch) {
    const parseChannel = (token: string) => {
      if (token.endsWith('%')) {
        return (Number.parseFloat(token.slice(0, -1)) / 100) * 255;
      }
      return Number.parseFloat(token);
    };
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    let alpha: number | undefined;
    if (rgbMatch[4] !== undefined) {
      const aToken = rgbMatch[4];
      alpha = aToken.endsWith('%')
        ? clamp01(Number.parseFloat(aToken.slice(0, -1)) / 100)
        : clamp01(Number.parseFloat(aToken));
    }
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { hex: rgbToHex(r, g, b), isNone: false, alpha };
    }
  }

  if (Object.prototype.hasOwnProperty.call(NAMED_SVG_COLORS, s)) {
    return { hex: NAMED_SVG_COLORS[s], isNone: false };
  }

  return { hex: null, isNone: false };
}

function parseInlineStyle(styleAttr: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!styleAttr) return result;
  const parts = styleAttr.split(';');
  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key && val) {
      result[key] = val;
    }
  }
  return result;
}

function parseSvgLength(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/.exec(raw);
  if (!match) return null;
  const v = Number.parseFloat(match[1]);
  return Number.isFinite(v) ? v : null;
}

type Matrix2D = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function multiplyMatrix2D(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix2D(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseSvgTransform(raw: string | undefined): Matrix2D {
  if (!raw) return IDENTITY_MATRIX;
  let current: Matrix2D = IDENTITY_MATRIX;
  const fnRe = /(matrix|translate|scale|rotate|skewx|skewy)\s*\(([^)]*)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = fnRe.exec(raw)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = parseNumberList(match[2]);
    let next: Matrix2D = IDENTITY_MATRIX;

    if (fn === 'matrix' && nums.length >= 6) {
      next = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    } else if (fn === 'translate' && nums.length >= 1) {
      next = [1, 0, 0, 1, nums[0], nums[1] ?? 0];
    } else if (fn === 'scale' && nums.length >= 1) {
      const sx = nums[0];
      const sy = nums.length >= 2 ? nums[1] : sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        next = multiplyMatrix2D(
          multiplyMatrix2D([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
          [1, 0, 0, 1, -cx, -cy],
        );
      } else {
        next = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'skewx' && nums.length >= 1) {
      next = [1, 0, Math.tan((nums[0] * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy' && nums.length >= 1) {
      next = [1, Math.tan((nums[0] * Math.PI) / 180), 0, 1, 0, 0];
    }

    current = multiplyMatrix2D(current, next);
  }
  return current;
}

function parseNumberList(raw: string): number[] {
  const nums: number[] = [];
  const re = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const v = Number.parseFloat(match[0]);
    if (Number.isFinite(v)) nums.push(v);
  }
  return nums;
}

function sampleCubicBezier(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  segments: number,
  out: Array<[number, number]>,
): void {
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    const x = mt2 * mt * x0 + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3;
    const y = mt2 * mt * y0 + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3;
    out.push([x, y]);
  }
}

function sampleQuadraticBezier(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  segments: number,
  out: Array<[number, number]>,
): void {
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
    const y = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
    out.push([x, y]);
  }
}

function sampleEllipticalArc(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
  segments: number,
  out: Array<[number, number]>,
): void {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-8) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-8 || ry < 1e-8) {
    out.push([x2, y2]);
    return;
  }

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const num = Math.max(0, rxSq * rySq - rxSq * y1p2 - rySq * x1p2);
  const den = rxSq * y1p2 + rySq * x1p2;
  const factor = den > 1e-12 ? Math.sqrt(num / den) * (largeArcFlag === sweepFlag ? -1 : 1) : 0;
  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vectorAngle = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const cosVal = len > 1e-12 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(cosVal);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vectorAngle(1, 0, ux, uy);
  let dTheta = vectorAngle(ux, uy, vx, vy);
  if (sweepFlag === 0 && dTheta > 0) dTheta -= Math.PI * 2;
  else if (sweepFlag === 1 && dTheta < 0) dTheta += Math.PI * 2;

  const steps = Math.max(4, Math.ceil((Math.abs(dTheta) / (Math.PI / 2)) * (segments / 2)));
  for (let i = 1; i <= steps; i++) {
    const angle = theta1 + (dTheta * i) / steps;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const px = cosPhi * (rx * cosA) - sinPhi * (ry * sinA) + cx;
    const py = sinPhi * (rx * cosA) + cosPhi * (ry * sinA) + cy;
    out.push([px, py]);
  }
}

interface RawSvgSubpath {
  points: Array<[number, number]>;
  closed: boolean;
}

function parseSvgPathData(d: string, curveSegments: number): RawSvgSubpath[] {
  const subpaths: RawSvgSubpath[] = [];
  let current: Array<[number, number]> = [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCmd = '';
  let lastCtrlX = 0;
  let lastCtrlY = 0;

  let pos = 0;
  const len = d.length;

  const skipSeparators = () => {
    while (pos < len) {
      const ch = d.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44) {
        pos++;
      } else {
        break;
      }
    }
  };

  const readNumber = (): number | null => {
    skipSeparators();
    if (pos >= len) return null;
    const slice = d.slice(pos);
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(slice);
    if (!m) return null;
    pos += m[0].length;
    const v = Number.parseFloat(m[0]);
    return Number.isFinite(v) ? v : null;
  };

  const readFlag = (): number | null => {
    skipSeparators();
    if (pos >= len) return null;
    const ch = d[pos];
    if (ch === '0' || ch === '1') {
      pos++;
      return ch === '1' ? 1 : 0;
    }
    return null;
  };

  const hasMoreNumbers = (): boolean => {
    skipSeparators();
    if (pos >= len) return false;
    const ch = d[pos];
    return (ch >= '0' && ch <= '9') || ch === '+' || ch === '-' || ch === '.';
  };

  const flushSubpath = (closed: boolean) => {
    if (current.length >= 2) {
      subpaths.push({ points: current, closed });
    }
    current = [];
  };

  let cmd = '';
  while (pos < len) {
    skipSeparators();
    if (pos >= len) break;
    const ch = d[pos];
    if (/^[MmLlHhVvCcSsQqTtAaZz]$/.test(ch)) {
      cmd = ch;
      pos++;
    } else if (!cmd) {
      break;
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        const x = readNumber();
        const y = readNumber();
        if (x === null || y === null) {
          pos = len;
          break;
        }
        flushSubpath(false);
        curX = cmd === 'm' ? curX + x : x;
        curY = cmd === 'm' ? curY + y : y;
        startX = curX;
        startY = curY;
        current = [[curX, curY]];
        lastCmd = cmd;
        // Subsequent coordinate pairs after M/m are implicit L/l
        cmd = cmd === 'm' ? 'l' : 'L';
        break;
      }

      case 'L':
      case 'l': {
        const x = readNumber();
        const y = readNumber();
        if (x === null || y === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        curX = cmd === 'l' ? curX + x : x;
        curY = cmd === 'l' ? curY + y : y;
        current.push([curX, curY]);
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'H':
      case 'h': {
        const x = readNumber();
        if (x === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        curX = cmd === 'h' ? curX + x : x;
        current.push([curX, curY]);
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'V':
      case 'v': {
        const y = readNumber();
        if (y === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        curY = cmd === 'v' ? curY + y : y;
        current.push([curX, curY]);
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'C':
      case 'c': {
        const x1 = readNumber();
        const y1 = readNumber();
        const x2 = readNumber();
        const y2 = readNumber();
        const x = readNumber();
        const y = readNumber();
        if (
          x1 === null ||
          y1 === null ||
          x2 === null ||
          y2 === null ||
          x === null ||
          y === null
        ) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        const rel = cmd === 'c';
        const ax1 = rel ? curX + x1 : x1;
        const ay1 = rel ? curY + y1 : y1;
        const ax2 = rel ? curX + x2 : x2;
        const ay2 = rel ? curY + y2 : y2;
        const ax = rel ? curX + x : x;
        const ay = rel ? curY + y : y;
        sampleCubicBezier(curX, curY, ax1, ay1, ax2, ay2, ax, ay, curveSegments, current);
        lastCtrlX = ax2;
        lastCtrlY = ay2;
        curX = ax;
        curY = ay;
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'S':
      case 's': {
        const x2 = readNumber();
        const y2 = readNumber();
        const x = readNumber();
        const y = readNumber();
        if (x2 === null || y2 === null || x === null || y === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        const rel = cmd === 's';
        const prevIsCubic = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
        const ax1 = prevIsCubic ? 2 * curX - lastCtrlX : curX;
        const ay1 = prevIsCubic ? 2 * curY - lastCtrlY : curY;
        const ax2 = rel ? curX + x2 : x2;
        const ay2 = rel ? curY + y2 : y2;
        const ax = rel ? curX + x : x;
        const ay = rel ? curY + y : y;
        sampleCubicBezier(curX, curY, ax1, ay1, ax2, ay2, ax, ay, curveSegments, current);
        lastCtrlX = ax2;
        lastCtrlY = ay2;
        curX = ax;
        curY = ay;
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'Q':
      case 'q': {
        const x1 = readNumber();
        const y1 = readNumber();
        const x = readNumber();
        const y = readNumber();
        if (x1 === null || y1 === null || x === null || y === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        const rel = cmd === 'q';
        const ax1 = rel ? curX + x1 : x1;
        const ay1 = rel ? curY + y1 : y1;
        const ax = rel ? curX + x : x;
        const ay = rel ? curY + y : y;
        sampleQuadraticBezier(curX, curY, ax1, ay1, ax, ay, curveSegments, current);
        lastCtrlX = ax1;
        lastCtrlY = ay1;
        curX = ax;
        curY = ay;
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'T':
      case 't': {
        const x = readNumber();
        const y = readNumber();
        if (x === null || y === null) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        const rel = cmd === 't';
        const prevIsQuad = lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't';
        const ax1 = prevIsQuad ? 2 * curX - lastCtrlX : curX;
        const ay1 = prevIsQuad ? 2 * curY - lastCtrlY : curY;
        const ax = rel ? curX + x : x;
        const ay = rel ? curY + y : y;
        sampleQuadraticBezier(curX, curY, ax1, ay1, ax, ay, curveSegments, current);
        lastCtrlX = ax1;
        lastCtrlY = ay1;
        curX = ax;
        curY = ay;
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'A':
      case 'a': {
        const rx = readNumber();
        const ry = readNumber();
        const rot = readNumber();
        const largeArc = readFlag();
        const sweep = readFlag();
        const x = readNumber();
        const y = readNumber();
        if (
          rx === null ||
          ry === null ||
          rot === null ||
          largeArc === null ||
          sweep === null ||
          x === null ||
          y === null
        ) {
          pos = len;
          break;
        }
        if (current.length === 0) current.push([curX, curY]);
        const rel = cmd === 'a';
        const ax = rel ? curX + x : x;
        const ay = rel ? curY + y : y;
        sampleEllipticalArc(curX, curY, rx, ry, rot, largeArc, sweep, ax, ay, curveSegments, current);
        curX = ax;
        curY = ay;
        lastCmd = cmd;
        if (!hasMoreNumbers()) cmd = '';
        break;
      }

      case 'Z':
      case 'z': {
        if (current.length > 0) {
          const last = current[current.length - 1];
          if (Math.hypot(last[0] - startX, last[1] - startY) > 1e-6) {
            current.push([startX, startY]);
          }
          flushSubpath(true);
        }
        curX = startX;
        curY = startY;
        lastCmd = cmd;
        cmd = '';
        break;
      }

      default:
        pos++;
        break;
    }
  }

  flushSubpath(false);
  return subpaths;
}

interface SvgStyleState {
  stroke: string | undefined;
  fill: string | undefined;
  strokeWidth: number;
  opacity: number;
  strokeOpacity: number;
  fillOpacity: number;
  visible: boolean;
  matrix: Matrix2D;
}

function mergeStyleState(
  parent: SvgStyleState,
  attrs: Record<string, string>,
): SvgStyleState {
  const inline = parseInlineStyle(attrs.style);
  const pick = (key: string): string | undefined => inline[key] ?? attrs[key];

  const display = (pick('display') ?? '').toLowerCase();
  const visibility = (pick('visibility') ?? '').toLowerCase();
  const visible = parent.visible && display !== 'none' && visibility !== 'hidden';

  const strokeAttr = pick('stroke');
  const fillAttr = pick('fill');
  const strokeWidthAttr = parseSvgLength(pick('stroke-width'));
  const opacityAttr = parseSvgLength(pick('opacity'));
  const strokeOpacityAttr = parseSvgLength(pick('stroke-opacity'));
  const fillOpacityAttr = parseSvgLength(pick('fill-opacity'));
  const localMatrix = parseSvgTransform(attrs.transform);

  return {
    stroke: strokeAttr !== undefined ? strokeAttr : parent.stroke,
    fill: fillAttr !== undefined ? fillAttr : parent.fill,
    strokeWidth:
      strokeWidthAttr !== null && strokeWidthAttr > 0 ? strokeWidthAttr : parent.strokeWidth,
    opacity: opacityAttr !== null ? parent.opacity * clamp01(opacityAttr) : parent.opacity,
    strokeOpacity:
      strokeOpacityAttr !== null ? clamp01(strokeOpacityAttr) : parent.strokeOpacity,
    fillOpacity: fillOpacityAttr !== null ? clamp01(fillOpacityAttr) : parent.fillOpacity,
    visible,
    matrix: multiplyMatrix2D(parent.matrix, localMatrix),
  };
}

function resolveElementAppearance(style: SvgStyleState): {
  color: string;
  opacity: number;
  width: number;
} {
  const parsedStroke = parseSvgColor(style.stroke);
  const parsedFill = parseSvgColor(style.fill);

  let color = '#1e293b';
  let channelOpacity = style.strokeOpacity;
  let colorAlpha = 1;

  if (parsedStroke.hex) {
    color = parsedStroke.hex;
    colorAlpha = parsedStroke.alpha ?? 1;
  } else if (parsedFill.hex) {
    color = parsedFill.hex;
    channelOpacity = style.fillOpacity;
    colorAlpha = parsedFill.alpha ?? 1;
  }

  return {
    color,
    opacity: clamp01(style.opacity * channelOpacity * colorAlpha),
    width: Math.max(0.1, Math.min(256, style.strokeWidth)),
  };
}

/**
 * Safely parses an SVG document into normalized polylines without executing scripts
 * or injecting untrusted markup into the DOM. Coordinates are normalized to centered
 * `[-1, 1]` local space (preserving aspect ratio, Y-up).
 */
export function importSvgDocument(
  svgText: string,
  options?: ImportSvgOptions,
): SvgImportResult {
  if (typeof svgText !== 'string' || svgText.trim().length === 0) {
    return { ok: false, error: 'SVG input is empty.' };
  }
  const byteSize = utf8Encoder.encode(svgText).byteLength;
  if (byteSize > MAX_SVG_BYTES) {
    return {
      ok: false,
      error: `SVG file exceeds the ${Math.round(MAX_SVG_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }
  if (!/<svg\b/i.test(svgText)) {
    return { ok: false, error: 'Invalid SVG document: missing <svg> root element.' };
  }

  const maxPolylines = Math.max(1, options?.maxPolylines ?? MAX_SVG_POLYLINES);
  const maxTotalPoints = Math.max(2, options?.maxTotalPoints ?? MAX_SVG_POINTS);
  const curveSegments = Math.max(4, Math.min(48, Math.round(options?.curveSegments ?? 12)));
  const warnings: string[] = [];

  let cleaned = svgText.replace(/<!--[\s\S]*?-->/g, '');
  if (/<script\b/i.test(cleaned)) {
    cleaned = cleaned
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<script\b[^>]*\/>/gi, '');
    warnings.push('Stripped <script> content from SVG during safe parsing.');
  }
  if (/<style\b/i.test(cleaned)) {
    cleaned = cleaned
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<style\b[^>]*\/>/gi, '');
  }
  cleaned = cleaned
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, '')
    .replace(/<clipPath\b[^>]*>[\s\S]*?<\/clipPath>/gi, '')
    .replace(/<mask\b[^>]*>[\s\S]*?<\/mask>/gi, '');

  // Parse viewBox / width / height from <svg>
  let minX = 0;
  let minY = 0;
  let docWidth = 0;
  let docHeight = 0;
  let hasExplicitBounds = false;

  const svgOpenMatch = /<svg\b([^>]*)>/i.exec(cleaned);
  const rootAttrs = svgOpenMatch ? parseXmlAttributes(svgOpenMatch[1]) : {};
  if (rootAttrs.viewbox) {
    const vb = parseNumberList(rootAttrs.viewbox);
    if (vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
      minX = vb[0];
      minY = vb[1];
      docWidth = vb[2];
      docHeight = vb[3];
      hasExplicitBounds = true;
    }
  }
  if (!hasExplicitBounds) {
    const w = parseSvgLength(rootAttrs.width);
    const h = parseSvgLength(rootAttrs.height);
    if (w !== null && w > 0 && h !== null && h > 0) {
      docWidth = w;
      docHeight = h;
      hasExplicitBounds = true;
    }
  }

  const rootStyle = mergeStyleState(
    {
      stroke: undefined,
      fill: undefined,
      strokeWidth: 2,
      opacity: 1,
      strokeOpacity: 1,
      fillOpacity: 1,
      visible: true,
      matrix: IDENTITY_MATRIX,
    },
    rootAttrs,
  );

  const styleStack: SvgStyleState[] = [rootStyle];

  interface RawPolyline {
    points: Array<[number, number]>;
    color: string;
    width: number;
    opacity: number;
    closed: boolean;
  }

  const rawPolylines: RawPolyline[] = [];
  let totalPoints = 0;
  let truncated = false;

  const pushPolyline = (
    points: Array<[number, number]>,
    closed: boolean,
    style: SvgStyleState,
  ) => {
    if (points.length < 2) return;
    if (rawPolylines.length >= maxPolylines || totalPoints >= maxTotalPoints) {
      truncated = true;
      return;
    }
    const transformed: Array<[number, number]> = [];
    for (const [x, y] of points) {
      if (totalPoints + transformed.length >= maxTotalPoints) {
        truncated = true;
        break;
      }
      const [tx, ty] = applyMatrix2D(style.matrix, x, y);
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        transformed.push([tx, ty]);
      }
    }
    if (transformed.length < 2) return;

    const appearance = resolveElementAppearance(style);
    rawPolylines.push({
      points: transformed,
      color: appearance.color,
      width: appearance.width,
      opacity: appearance.opacity,
      closed,
    });
    totalPoints += transformed.length;
  };

  const tagRe = /<(\/?)(g|path|polyline|polygon|line|rect|circle|ellipse)\b([^>]*?)(\/?)>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(cleaned)) !== null) {
    const isClosing = tagMatch[1] === '/';
    const tag = tagMatch[2].toLowerCase();
    const rawAttrs = tagMatch[3] ?? '';
    const isSelfClosing = tagMatch[4] === '/';

    if (tag === 'g') {
      if (isClosing) {
        if (styleStack.length > 1) styleStack.pop();
      } else if (!isSelfClosing) {
        const parent = styleStack[styleStack.length - 1];
        styleStack.push(mergeStyleState(parent, parseXmlAttributes(rawAttrs)));
      }
      continue;
    }

    if (isClosing) continue;

    const attrs = parseXmlAttributes(rawAttrs);
    const style = mergeStyleState(styleStack[styleStack.length - 1], attrs);
    if (!style.visible) continue;

    if (tag === 'path') {
      const d = attrs.d;
      if (!d) continue;
      const subpaths = parseSvgPathData(d, curveSegments);
      for (const sp of subpaths) {
        pushPolyline(sp.points, sp.closed, style);
      }
    } else if (tag === 'polyline' || tag === 'polygon') {
      const nums = parseNumberList(attrs.points ?? '');
      const pts: Array<[number, number]> = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push([nums[i], nums[i + 1]]);
      }
      if (pts.length >= 2) {
        const isClosed = tag === 'polygon';
        if (isClosed) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          if (Math.hypot(last[0] - first[0], last[1] - first[1]) > 1e-6) {
            pts.push([first[0], first[1]]);
          }
        }
        pushPolyline(pts, isClosed, style);
      }
    } else if (tag === 'line') {
      const x1 = parseSvgLength(attrs.x1) ?? 0;
      const y1 = parseSvgLength(attrs.y1) ?? 0;
      const x2 = parseSvgLength(attrs.x2) ?? 0;
      const y2 = parseSvgLength(attrs.y2) ?? 0;
      pushPolyline(
        [
          [x1, y1],
          [x2, y2],
        ],
        false,
        style,
      );
    } else if (tag === 'rect') {
      const x = parseSvgLength(attrs.x) ?? 0;
      const y = parseSvgLength(attrs.y) ?? 0;
      const w = parseSvgLength(attrs.width) ?? 0;
      const h = parseSvgLength(attrs.height) ?? 0;
      if (w > 0 && h > 0) {
        pushPolyline(
          [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
            [x, y],
          ],
          true,
          style,
        );
      }
    } else if (tag === 'circle') {
      const cx = parseSvgLength(attrs.cx) ?? 0;
      const cy = parseSvgLength(attrs.cy) ?? 0;
      const r = parseSvgLength(attrs.r) ?? 0;
      if (r > 0) {
        const steps = Math.max(16, curveSegments * 2);
        const pts: Array<[number, number]> = [];
        for (let i = 0; i <= steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
        }
        pushPolyline(pts, true, style);
      }
    } else if (tag === 'ellipse') {
      const cx = parseSvgLength(attrs.cx) ?? 0;
      const cy = parseSvgLength(attrs.cy) ?? 0;
      const rx = parseSvgLength(attrs.rx) ?? 0;
      const ry = parseSvgLength(attrs.ry) ?? 0;
      if (rx > 0 && ry > 0) {
        const steps = Math.max(16, curveSegments * 2);
        const pts: Array<[number, number]> = [];
        for (let i = 0; i <= steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          pts.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
        }
        pushPolyline(pts, true, style);
      }
    }
  }

  if (truncated) {
    warnings.push(
      `SVG geometry exceeded import caps (${maxPolylines} polylines / ${maxTotalPoints} points); remaining shapes were truncated.`,
    );
  }

  if (!hasExplicitBounds && rawPolylines.length > 0) {
    let bMinX = Infinity;
    let bMinY = Infinity;
    let bMaxX = -Infinity;
    let bMaxY = -Infinity;
    for (const poly of rawPolylines) {
      for (const [x, y] of poly.points) {
        if (x < bMinX) bMinX = x;
        if (y < bMinY) bMinY = y;
        if (x > bMaxX) bMaxX = x;
        if (y > bMaxY) bMaxY = y;
      }
    }
    minX = Number.isFinite(bMinX) ? bMinX : 0;
    minY = Number.isFinite(bMinY) ? bMinY : 0;
    docWidth = Math.max(1, bMaxX - bMinX);
    docHeight = Math.max(1, bMaxY - bMinY);
  } else if (!hasExplicitBounds) {
    docWidth = 100;
    docHeight = 100;
  }

  const centerX = minX + docWidth / 2;
  const centerY = minY + docHeight / 2;
  const halfSpan = Math.max(docWidth, docHeight) / 2 || 1;

  const normalizedPolylines: ImportedSvgPolyline[] = rawPolylines.map((poly) => ({
    points: poly.points.map(([x, y]) => [
      (x - centerX) / halfSpan,
      -(y - centerY) / halfSpan,
    ]),
    color: poly.color,
    width: poly.width,
    opacity: poly.opacity,
    closed: poly.closed,
  }));

  return {
    ok: true,
    polylines: normalizedPolylines,
    width: docWidth,
    height: docHeight,
    warnings,
  };
}
