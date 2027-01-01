/**
 * Zero-dependency cross-software Color Palette Interoperability Engine.
 *
 * Supports importing and exporting color palettes across:
 * - Krita / GIMP / Inkscape / Aseprite (.gpl)
 * - Procreate (.swatches ZIP archive or plain Swatches.json)
 * - Adobe Photoshop / Clip Studio Paint (.aco v1 and v2 with UTF-16BE names)
 * - Adobe Swatch Exchange for Photoshop / Illustrator / CSP / Affinity (.ase)
 * - Lospec / Coolors hex lists (.hex, .txt)
 * - JSON palettes (.json)
 */

import {
  createZipArchive,
  extractZipEntry,
  hasZipSignature,
  listZipEntries,
} from './ZipArchive';

export type PaletteFormat =
  | 'krita-gpl'
  | 'procreate-swatches'
  | 'adobe-aco'
  | 'adobe-ase'
  | 'hex-list'
  | 'json-palette';

export interface ImportedSwatch {
  hex: string; // normalized lowercase #rrggbb
  name?: string;
}

export type PaletteImportResult =
  | {
      ok: true;
      format: PaletteFormat;
      paletteName: string;
      colors: string[]; // deduplicated normalized #rrggbb (max 256)
      swatches: ImportedSwatch[];
      warnings: string[];
    }
  | { ok: false; error: string };

export interface PaletteExportResult {
  format: PaletteFormat;
  fileName: string;
  mimeType: string;
  data: Uint8Array | string;
  warnings: string[];
}

export const MAX_PALETTE_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORTED_SWATCHES = 256;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const HEX6_RE = /^#?([0-9a-fA-F]{6})$/;
const HEX3_RE = /^#([0-9a-fA-F]{3})$/;

// ---------------------------------------------------------------------------
// Color conversion helpers
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function roundFloat(v: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(v * factor) / factor;
}

function byteToHex(v: number): string {
  return Math.round(clamp(v, 0, 255))
    .toString(16)
    .padStart(2, '0');
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
}

export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const m6 = HEX6_RE.exec(trimmed);
  if (m6) {
    return `#${m6[1].toLowerCase()}`;
  }
  const m3 = HEX3_RE.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  return {
    r: parseInt(normalized.slice(1, 3), 16),
    g: parseInt(normalized.slice(3, 5), 16),
    b: parseInt(normalized.slice(5, 7), 16),
  };
}

export function hsbToRgb(
  hue: number,
  saturation: number,
  brightness: number,
): { r: number; g: number; b: number } {
  const h = Number.isFinite(hue) ? (((hue % 1) + 1) % 1) : 0;
  const s = clamp01(saturation);
  const v = clamp01(brightness);

  const h6 = h * 6;
  const sector = Math.floor(h6) % 6;
  const f = h6 - Math.floor(h6);
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);

  let r = 0;
  let g = 0;
  let b = 0;
  switch (sector) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    default:
      r = v;
      g = p;
      b = q;
      break;
  }

  return {
    r: Math.round(clamp01(r) * 255),
    g: Math.round(clamp01(g) * 255),
    b: Math.round(clamp01(b) * 255),
  };
}

export function rgbToHsb(
  r: number,
  g: number,
  b: number,
): { h: number; s: number; b: number } {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d > 0) {
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) / 6;
    } else {
      h = ((rn - gn) / d + 4) / 6;
    }
  }

  const s = max === 0 ? 0 : d / max;
  return { h: clamp01(h), s: clamp01(s), b: clamp01(max) };
}

export function cmykToRgb(
  c: number,
  m: number,
  y: number,
  k: number,
): { r: number; g: number; b: number } {
  const cn = clamp01(c);
  const mn = clamp01(m);
  const yn = clamp01(y);
  const kn = clamp01(k);

  return {
    r: Math.round(255 * (1 - cn) * (1 - kn)),
    g: Math.round(255 * (1 - mn) * (1 - kn)),
    b: Math.round(255 * (1 - yn) * (1 - kn)),
  };
}

// ---------------------------------------------------------------------------
// Bounds-checked binary reader / writer & string helpers
// ---------------------------------------------------------------------------

class BoundsCheckedReader {
  private readonly view: DataView;
  readonly bytes: Uint8Array;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return Math.max(0, this.bytes.byteLength - this.offset);
  }

  peekU16BE(): number | null {
    if (this.remaining < 2) return null;
    return this.view.getUint16(this.offset, false);
  }

  readU16BE(): number | null {
    if (this.remaining < 2) return null;
    const value = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return value;
  }

  readU32BE(): number | null {
    if (this.remaining < 4) return null;
    const value = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return value;
  }

  readF32BE(): number | null {
    if (this.remaining < 4) return null;
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }

  readBytes(length: number): Uint8Array | null {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
      return null;
    }
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  readAscii(length: number): string | null {
    const slice = this.readBytes(length);
    if (!slice) return null;
    let out = '';
    for (let i = 0; i < slice.byteLength; i++) {
      out += String.fromCharCode(slice[i]);
    }
    return out;
  }
}

class BinaryWriter {
  private readonly chunks: Uint8Array[] = [];
  private totalLength = 0;

  writeBytes(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.totalLength += bytes.byteLength;
  }

  writeAscii(text: string): void {
    const buf = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      buf[i] = text.charCodeAt(i) & 0xff;
    }
    this.writeBytes(buf);
  }

  writeU16BE(value: number): void {
    const buf = new Uint8Array(2);
    new DataView(buf.buffer).setUint16(0, value & 0xffff, false);
    this.writeBytes(buf);
  }

  writeU32BE(value: number): void {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, value >>> 0, false);
    this.writeBytes(buf);
  }

  writeF32BE(value: number): void {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setFloat32(0, value, false);
    this.writeBytes(buf);
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLength);
    let pos = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return out;
  }
}

function decodeUtf16BE(bytes: Uint8Array): string {
  const units: number[] = [];
  const evenLen = bytes.byteLength - (bytes.byteLength % 2);
  for (let i = 0; i < evenLen; i += 2) {
    const code = (bytes[i] << 8) | bytes[i + 1];
    if (code === 0) break;
    units.push(code);
  }
  let out = '';
  for (let i = 0; i < units.length; i += 1024) {
    out += String.fromCharCode(...units.slice(i, i + 1024));
  }
  return out;
}

function encodeUtf16BEWithNull(text: string): Uint8Array {
  const out = new Uint8Array((text.length + 1) * 2);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[i * 2] = (code >>> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function sanitizePaletteName(name: string, fallback = 'Gurat Palette'): string {
  const cleaned = name.replace(/[\r\n\t]+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : fallback;
}

function sanitizeFileSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 48) : 'gurat-palette';
}

function inferNameFromFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? '';
  const withoutExt = base.replace(/\.[^.]+$/, '');
  const readable = withoutExt.replace(/[_-]+/g, ' ').trim();
  return readable.length > 0 ? readable.slice(0, 80) : 'Imported Palette';
}

function getFileExtension(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

function finalizeImport(
  format: PaletteFormat,
  paletteName: string,
  rawSwatches: ImportedSwatch[],
  warnings: string[],
): PaletteImportResult {
  if (rawSwatches.length === 0) {
    return {
      ok: false,
      error: 'No valid color swatches were found in this palette file.',
    };
  }

  const colors: string[] = [];
  const seen = new Set<string>();
  const swatches: ImportedSwatch[] = [];
  let truncated = false;

  for (const raw of rawSwatches) {
    const hex = normalizeHexColor(raw.hex);
    if (!hex) continue;

    if (!seen.has(hex)) {
      if (colors.length >= MAX_IMPORTED_SWATCHES) {
        truncated = true;
        continue;
      }
      seen.add(hex);
      colors.push(hex);
    }

    if (swatches.length < MAX_IMPORTED_SWATCHES) {
      const cleanName = raw.name?.trim();
      swatches.push(cleanName ? { hex, name: cleanName } : { hex });
    } else {
      truncated = true;
    }
  }

  if (colors.length === 0) {
    return {
      ok: false,
      error: 'No valid color swatches were found in this palette file.',
    };
  }

  if (truncated) {
    warnings.push(
      `Palette exceeded ${MAX_IMPORTED_SWATCHES} swatches and was truncated to the first ${MAX_IMPORTED_SWATCHES}.`,
    );
  }

  return {
    ok: true,
    format,
    paletteName: sanitizePaletteName(paletteName, 'Imported Palette'),
    colors,
    swatches,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 1. Krita / GIMP (.gpl)
// ---------------------------------------------------------------------------

function parseGplText(text: string, fallbackName: string): PaletteImportResult {
  const cleaned = stripBom(text);
  const lines = cleaned.split(/\r?\n/);

  let headerIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length === 0) continue;
    headerIndex = i;
    break;
  }

  if (headerIndex < 0 || !lines[headerIndex].trim().startsWith('GIMP Palette')) {
    return {
      ok: false,
      error: 'Invalid GIMP/Krita .gpl palette: missing "GIMP Palette" header.',
    };
  }

  let paletteName = fallbackName;
  const swatches: ImportedSwatch[] = [];
  const warnings: string[] = [];
  const colorLineRe = /^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)(?:\s+(.*))?$/;

  for (let i = headerIndex + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    if (/^Name\s*:/i.test(trimmed)) {
      const value = trimmed.replace(/^Name\s*:/i, '').trim();
      if (value.length > 0) paletteName = value;
      continue;
    }
    if (/^Columns\s*:/i.test(trimmed)) {
      continue;
    }

    const match = colorLineRe.exec(lines[i]);
    if (!match) {
      continue;
    }

    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      continue;
    }

    const hex = rgbToHex(clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255));
    const swatchName = match[4]?.trim();
    swatches.push(swatchName ? { hex, name: swatchName } : { hex });
  }

  return finalizeImport('krita-gpl', paletteName, swatches, warnings);
}

// ---------------------------------------------------------------------------
// 2. Procreate (.swatches) & Procreate JSON parsing
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isProcreatePaletteObject(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.swatches);
}

function isProcreateJsonPayload(parsed: unknown): boolean {
  if (isProcreatePaletteObject(parsed)) return true;
  if (
    Array.isArray(parsed) &&
    parsed.length > 0 &&
    parsed.some((item) => isProcreatePaletteObject(item))
  ) {
    return true;
  }
  return false;
}

function parseProcreateSwatchEntry(
  entry: unknown,
): { swatch: ImportedSwatch } | { skip: true } | { warning: string } {
  if (entry === null || entry === undefined) {
    return { skip: true };
  }
  if (!isRecord(entry)) {
    return { warning: 'Skipped malformed Procreate swatch entry.' };
  }

  const name =
    typeof entry.name === 'string' && entry.name.trim().length > 0
      ? entry.name.trim()
      : undefined;
  const colorSpace = isFiniteNumber(entry.colorSpace) ? entry.colorSpace : undefined;
  const components = Array.isArray(entry.components) ? entry.components : null;

  const hasHsb =
    isFiniteNumber(entry.hue) &&
    isFiniteNumber(entry.saturation) &&
    isFiniteNumber(entry.brightness);
  const hasRgb =
    isFiniteNumber(entry.red) &&
    isFiniteNumber(entry.green) &&
    isFiniteNumber(entry.blue);
  const hasThreeComponents =
    components !== null &&
    components.length >= 3 &&
    isFiniteNumber(components[0]) &&
    isFiniteNumber(components[1]) &&
    isFiniteNumber(components[2]);

  if (colorSpace === 1) {
    if (hasRgb) {
      const hex = rgbToHex(
        clamp01(entry.red as number) * 255,
        clamp01(entry.green as number) * 255,
        clamp01(entry.blue as number) * 255,
      );
      return { swatch: name ? { hex, name } : { hex } };
    }
    if (hasThreeComponents) {
      const hex = rgbToHex(
        clamp01(components[0] as number) * 255,
        clamp01(components[1] as number) * 255,
        clamp01(components[2] as number) * 255,
      );
      return { swatch: name ? { hex, name } : { hex } };
    }
    if (hasHsb) {
      const rgb = hsbToRgb(
        entry.hue as number,
        entry.saturation as number,
        entry.brightness as number,
      );
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      return { swatch: name ? { hex, name } : { hex } };
    }
    return { warning: 'Skipped Procreate RGB swatch missing channel values.' };
  }

  if (colorSpace === 0 || colorSpace === undefined) {
    if (hasHsb) {
      const rgb = hsbToRgb(
        entry.hue as number,
        entry.saturation as number,
        entry.brightness as number,
      );
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      return { swatch: name ? { hex, name } : { hex } };
    }
    if (hasRgb) {
      const hex = rgbToHex(
        clamp01(entry.red as number) * 255,
        clamp01(entry.green as number) * 255,
        clamp01(entry.blue as number) * 255,
      );
      return { swatch: name ? { hex, name } : { hex } };
    }
    if (hasThreeComponents) {
      const rgb = hsbToRgb(
        components[0] as number,
        components[1] as number,
        components[2] as number,
      );
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      return { swatch: name ? { hex, name } : { hex } };
    }
    return { warning: 'Skipped Procreate swatch with missing color channels.' };
  }

  // Other Procreate colorSpace (e.g. Display P3): prefer HSB or RGB fallback if available
  if (hasHsb) {
    const rgb = hsbToRgb(
      entry.hue as number,
      entry.saturation as number,
      entry.brightness as number,
    );
    const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    return { swatch: name ? { hex, name } : { hex } };
  }
  if (hasRgb) {
    const hex = rgbToHex(
      clamp01(entry.red as number) * 255,
      clamp01(entry.green as number) * 255,
      clamp01(entry.blue as number) * 255,
    );
    return { swatch: name ? { hex, name } : { hex } };
  }
  if (hasThreeComponents) {
    const hex = rgbToHex(
      clamp01(components[0] as number) * 255,
      clamp01(components[1] as number) * 255,
      clamp01(components[2] as number) * 255,
    );
    return { swatch: name ? { hex, name } : { hex } };
  }

  return {
    warning: `Skipped Procreate swatch in unsupported colorSpace (${colorSpace}).`,
  };
}

function parseProcreateJsonData(
  parsed: unknown,
  fallbackName: string,
  format: PaletteFormat,
): PaletteImportResult {
  let paletteName = fallbackName;
  const swatchLists: unknown[][] = [];

  if (isProcreatePaletteObject(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.name === 'string' && obj.name.trim().length > 0) {
      paletteName = obj.name.trim();
    }
    swatchLists.push(obj.swatches as unknown[]);
  } else if (Array.isArray(parsed)) {
    let foundName = false;
    for (const item of parsed) {
      if (isProcreatePaletteObject(item)) {
        const obj = item as Record<string, unknown>;
        if (!foundName && typeof obj.name === 'string' && obj.name.trim().length > 0) {
          paletteName = obj.name.trim();
          foundName = true;
        }
        swatchLists.push(obj.swatches as unknown[]);
      }
    }
    if (swatchLists.length === 0) {
      // Allow plain array of Procreate swatch objects
      swatchLists.push(parsed);
    }
  } else {
    return {
      ok: false,
      error: 'Invalid Procreate swatches JSON structure.',
    };
  }

  const swatches: ImportedSwatch[] = [];
  const warnings: string[] = [];
  let skippedInvalid = 0;

  for (const list of swatchLists) {
    for (const entry of list) {
      const outcome = parseProcreateSwatchEntry(entry);
      if ('swatch' in outcome) {
        swatches.push(outcome.swatch);
      } else if ('warning' in outcome) {
        skippedInvalid++;
      }
    }
  }

  if (skippedInvalid > 0) {
    warnings.push(
      `Skipped ${skippedInvalid} invalid or unsupported Procreate swatch ${skippedInvalid === 1 ? 'entry' : 'entries'}.`,
    );
  }

  return finalizeImport(format, paletteName, swatches, warnings);
}

async function parseProcreateSwatches(
  bytes: Uint8Array,
  fallbackName: string,
): Promise<PaletteImportResult> {
  if (hasZipSignature(bytes)) {
    const listed = listZipEntries(bytes, {
      maxEntryBytes: MAX_PALETTE_FILE_BYTES,
      maxTotalBytes: MAX_PALETTE_FILE_BYTES * 2,
      maxEntries: 64,
    });
    if (!listed.ok) {
      return { ok: false, error: listed.error };
    }

    const validEntries = listed.entries.filter(
      (entry) => !entry.name.startsWith('__MACOSX/') && !entry.name.endsWith('/'),
    );

    const target =
      validEntries.find((entry) => {
        const base = entry.name.split('/').pop()?.toLowerCase() ?? '';
        return base === 'swatches.json';
      }) ??
      validEntries.find((entry) => entry.name.toLowerCase().endsWith('.json'));

    if (!target) {
      return {
        ok: false,
        error: 'Procreate .swatches archive does not contain a Swatches.json entry.',
      };
    }

    const extracted = await extractZipEntry(bytes, target, MAX_PALETTE_FILE_BYTES);
    if (!extracted) {
      return {
        ok: false,
        error: 'Failed to extract Swatches.json from Procreate .swatches archive.',
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripBom(utf8Decoder.decode(extracted)));
    } catch {
      return {
        ok: false,
        error: 'Invalid JSON inside Procreate Swatches.json.',
      };
    }

    return parseProcreateJsonData(parsed, fallbackName, 'procreate-swatches');
  }

  // Plain JSON fallback for unzipped Procreate swatches
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(utf8Decoder.decode(bytes)));
  } catch {
    return {
      ok: false,
      error: 'Invalid Procreate .swatches file: expected ZIP archive or JSON payload.',
    };
  }

  return parseProcreateJsonData(parsed, fallbackName, 'procreate-swatches');
}

// ---------------------------------------------------------------------------
// 3. Photoshop / Clip Studio Paint (.aco)
// ---------------------------------------------------------------------------

interface AcoSectionResult {
  ok: true;
  version: number;
  swatches: ImportedSwatch[];
  warnings: string[];
}

function parseAcoSection(
  reader: BoundsCheckedReader,
): AcoSectionResult | { ok: false; error: string } {
  const version = reader.readU16BE();
  const count = reader.readU16BE();
  if (version === null || count === null) {
    return { ok: false, error: 'Adobe .aco file is truncated or corrupted.' };
  }
  if (version !== 1 && version !== 2) {
    return {
      ok: false,
      error: `Unsupported Adobe .aco version (${version}). Expected version 1 or 2.`,
    };
  }

  const minEntryBytes = version === 2 ? 14 : 10;
  if (count * minEntryBytes > reader.remaining) {
    return {
      ok: false,
      error: 'Adobe .aco file is truncated: swatch count exceeds remaining bytes.',
    };
  }

  const swatches: ImportedSwatch[] = [];
  const unsupportedSpaces = new Map<number, number>();

  for (let i = 0; i < count; i++) {
    const colorSpace = reader.readU16BE();
    const w = reader.readU16BE();
    const x = reader.readU16BE();
    const y = reader.readU16BE();
    const z = reader.readU16BE();
    if (
      colorSpace === null ||
      w === null ||
      x === null ||
      y === null ||
      z === null
    ) {
      return { ok: false, error: 'Adobe .aco file is truncated inside swatch data.' };
    }

    let name: string | undefined;
    if (version === 2) {
      const nameLen = reader.readU32BE();
      if (nameLen === null || nameLen > 0x10000 || nameLen * 2 > reader.remaining) {
        return {
          ok: false,
          error: 'Adobe .aco v2 file is truncated inside UTF-16BE swatch name.',
        };
      }
      if (nameLen > 0) {
        const nameBytes = reader.readBytes(nameLen * 2);
        if (!nameBytes) {
          return {
            ok: false,
            error: 'Adobe .aco v2 file is truncated inside UTF-16BE swatch name.',
          };
        }
        const decoded = decodeUtf16BE(nameBytes).trim();
        if (decoded.length > 0) {
          name = decoded;
        }
      }
    }

    let hex: string | null = null;
    switch (colorSpace) {
      case 0: {
        // RGB: 0..65535
        hex = rgbToHex(
          Math.round((w / 65535) * 255),
          Math.round((x / 65535) * 255),
          Math.round((y / 65535) * 255),
        );
        break;
      }
      case 1: {
        // HSB: 0..65535
        const rgb = hsbToRgb(w / 65535, x / 65535, y / 65535);
        hex = rgbToHex(rgb.r, rgb.g, rgb.b);
        break;
      }
      case 2: {
        // CMYK: 0..65535 inverted (0 = 100% ink, 65535 = 0% ink)
        const rgb = cmykToRgb(
          1 - w / 65535,
          1 - x / 65535,
          1 - y / 65535,
          1 - z / 65535,
        );
        hex = rgbToHex(rgb.r, rgb.g, rgb.b);
        break;
      }
      case 8: {
        // Grayscale: 0..10000 (0 = 0% black / white, 10000 = 100% black)
        const grayInk = clamp(w / 10000, 0, 1);
        const level = Math.round((1 - grayInk) * 255);
        hex = rgbToHex(level, level, level);
        break;
      }
      default: {
        unsupportedSpaces.set(colorSpace, (unsupportedSpaces.get(colorSpace) ?? 0) + 1);
        break;
      }
    }

    if (hex) {
      swatches.push(name ? { hex, name } : { hex });
    }
  }

  const warnings: string[] = [];
  for (const [spaceId, skippedCount] of unsupportedSpaces.entries()) {
    warnings.push(
      `Skipped ${skippedCount} ACO ${skippedCount === 1 ? 'swatch' : 'swatches'} in unsupported color space ID ${spaceId}.`,
    );
  }

  return { ok: true, version, swatches, warnings };
}

function parseAcoBinary(bytes: Uint8Array, fallbackName: string): PaletteImportResult {
  if (bytes.byteLength < 4) {
    return { ok: false, error: 'Adobe .aco file is too short to contain a valid header.' };
  }

  const reader = new BoundsCheckedReader(bytes);
  const first = parseAcoSection(reader);
  if (!first.ok) {
    return first;
  }

  let selected = first;
  const warnings = [...first.warnings];

  // Standard Photoshop/CSP .aco appends a v2 section with UTF-16BE names right after v1.
  if (first.version === 1 && reader.remaining >= 4 && reader.peekU16BE() === 2) {
    const second = parseAcoSection(reader);
    if (second.ok) {
      selected = second;
      warnings.length = 0;
      warnings.push(...second.warnings);
    } else {
      warnings.push(
        'Appended ACO v2 section was truncated; fell back to v1 swatches without names.',
      );
    }
  }

  return finalizeImport('adobe-aco', fallbackName, selected.swatches, warnings);
}

// ---------------------------------------------------------------------------
// 4. Adobe Swatch Exchange (.ase)
// ---------------------------------------------------------------------------

function hasAseSignature(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x41 &&
    bytes[1] === 0x53 &&
    bytes[2] === 0x45 &&
    bytes[3] === 0x46
  );
}

function parseAseBinary(bytes: Uint8Array, fallbackName: string): PaletteImportResult {
  if (bytes.byteLength < 12) {
    return { ok: false, error: 'Adobe .ase file is too short to contain a valid header.' };
  }
  if (!hasAseSignature(bytes)) {
    return { ok: false, error: 'Invalid Adobe .ase file: missing "ASEF" signature.' };
  }

  const reader = new BoundsCheckedReader(bytes);
  reader.readBytes(4); // ASEF
  const major = reader.readU16BE();
  const minor = reader.readU16BE();
  const blockCount = reader.readU32BE();

  if (major === null || minor === null || blockCount === null) {
    return { ok: false, error: 'Adobe .ase header is truncated.' };
  }
  if (major !== 1) {
    return {
      ok: false,
      error: `Unsupported Adobe .ase version ${major}.${minor}.`,
    };
  }
  if (blockCount > Math.floor(reader.remaining / 6)) {
    return {
      ok: false,
      error: 'Adobe .ase file is truncated: block count exceeds remaining bytes.',
    };
  }

  let groupName: string | null = null;
  const swatches: ImportedSwatch[] = [];
  const warnings: string[] = [];
  let skippedLab = 0;
  const unsupportedModels = new Map<string, number>();

  for (let i = 0; i < blockCount; i++) {
    const blockType = reader.readU16BE();
    const blockLength = reader.readU32BE();
    if (blockType === null || blockLength === null) {
      return { ok: false, error: 'Adobe .ase file is truncated at block header.' };
    }

    const body = reader.readBytes(blockLength);
    if (!body) {
      return { ok: false, error: 'Adobe .ase file is truncated inside block payload.' };
    }

    if (blockType === 0xc002) {
      // Group end
      continue;
    }

    if (blockType === 0xc001) {
      // Group start
      const bodyReader = new BoundsCheckedReader(body);
      const nameLen = bodyReader.readU16BE();
      if (nameLen !== null && nameLen > 0) {
        const nameBytes = bodyReader.readBytes(nameLen * 2);
        if (nameBytes) {
          const decoded = decodeUtf16BE(nameBytes).trim();
          if (decoded.length > 0 && groupName === null) {
            groupName = decoded;
          }
        }
      }
      continue;
    }

    if (blockType !== 0x0001) {
      // Unknown block type; already safely skipped by blockLength
      continue;
    }

    // Color entry (0x0001)
    const bodyReader = new BoundsCheckedReader(body);
    const nameLen = bodyReader.readU16BE();
    if (nameLen === null) {
      return { ok: false, error: 'Malformed Adobe .ase color block: missing name length.' };
    }

    let swatchName: string | undefined;
    if (nameLen > 0) {
      const nameBytes = bodyReader.readBytes(nameLen * 2);
      if (!nameBytes) {
        return { ok: false, error: 'Malformed Adobe .ase color block: truncated swatch name.' };
      }
      const decoded = decodeUtf16BE(nameBytes).trim();
      if (decoded.length > 0) {
        swatchName = decoded;
      }
    }

    const model = bodyReader.readAscii(4);
    if (!model) {
      return { ok: false, error: 'Malformed Adobe .ase color block: missing color model.' };
    }

    if (model === 'RGB ') {
      const r = bodyReader.readF32BE();
      const g = bodyReader.readF32BE();
      const b = bodyReader.readF32BE();
      if (r === null || g === null || b === null) {
        return { ok: false, error: 'Truncated RGB channels in Adobe .ase color block.' };
      }
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        warnings.push('Skipped Adobe .ase RGB swatch containing non-finite channel values.');
        continue;
      }
      const hex = rgbToHex(clamp01(r) * 255, clamp01(g) * 255, clamp01(b) * 255);
      swatches.push(swatchName ? { hex, name: swatchName } : { hex });
    } else if (model === 'CMYK') {
      const c = bodyReader.readF32BE();
      const m = bodyReader.readF32BE();
      const y = bodyReader.readF32BE();
      const k = bodyReader.readF32BE();
      if (c === null || m === null || y === null || k === null) {
        return { ok: false, error: 'Truncated CMYK channels in Adobe .ase color block.' };
      }
      if (
        !Number.isFinite(c) ||
        !Number.isFinite(m) ||
        !Number.isFinite(y) ||
        !Number.isFinite(k)
      ) {
        warnings.push('Skipped Adobe .ase CMYK swatch containing non-finite channel values.');
        continue;
      }
      const rgb = cmykToRgb(c, m, y, k);
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      swatches.push(swatchName ? { hex, name: swatchName } : { hex });
    } else if (model === 'GRAY') {
      const gray = bodyReader.readF32BE();
      if (gray === null) {
        return { ok: false, error: 'Truncated GRAY channel in Adobe .ase color block.' };
      }
      if (!Number.isFinite(gray)) {
        warnings.push('Skipped Adobe .ase GRAY swatch containing non-finite channel value.');
        continue;
      }
      const level = Math.round(clamp01(gray) * 255);
      const hex = rgbToHex(level, level, level);
      swatches.push(swatchName ? { hex, name: swatchName } : { hex });
    } else if (model === 'LAB ') {
      skippedLab++;
    } else {
      const cleanModel = model.trim() || 'UNKNOWN';
      unsupportedModels.set(cleanModel, (unsupportedModels.get(cleanModel) ?? 0) + 1);
    }
  }

  if (skippedLab > 0) {
    warnings.push(
      `Skipped ${skippedLab} LAB color ${skippedLab === 1 ? 'swatch' : 'swatches'} in .ase file (LAB color space is not supported).`,
    );
  }
  for (const [model, count] of unsupportedModels.entries()) {
    warnings.push(
      `Skipped ${count} .ase ${count === 1 ? 'swatch' : 'swatches'} in unsupported color model "${model}".`,
    );
  }

  return finalizeImport('adobe-ase', groupName ?? fallbackName, swatches, warnings);
}

// ---------------------------------------------------------------------------
// 5. Hex list (.hex / .txt)
// ---------------------------------------------------------------------------

function parseHexListText(text: string, fallbackName: string): PaletteImportResult {
  const cleaned = stripBom(text);
  const lines = cleaned.split(/\r?\n/);
  const swatches: ImportedSwatch[] = [];
  const warnings: string[] = [];

  const singleHexWithLabelRe = /^\s*#?([0-9a-fA-F]{6})(?:\s+(.+))?$/;
  const multiHexTokenRe = /(?:^|[\s,;:|])#?([0-9a-fA-F]{6})(?=$|[\s,;:|])/g;

  for (const rawLine of lines) {
    const withoutSlashComment = rawLine.replace(/\/\/.*$/, '');
    const trimmed = withoutSlashComment.trim();
    if (trimmed.length === 0) continue;

    // Ignore comment lines like "; comment" or "# Palette Name" (unless #rrggbb)
    if (trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('#') && !/^#[0-9a-fA-F]{6}(?:$|[\s,;:|])/.test(trimmed)) {
      continue;
    }

    const matches: string[] = [];
    multiHexTokenRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = multiHexTokenRe.exec(trimmed)) !== null) {
      matches.push(`#${m[1].toLowerCase()}`);
    }

    if (matches.length > 1) {
      for (const hex of matches) {
        swatches.push({ hex });
      }
      continue;
    }

    const single = singleHexWithLabelRe.exec(trimmed);
    if (single) {
      const hex = `#${single[1].toLowerCase()}`;
      const trailing = single[2]?.replace(/^[,;:|]+\s*/, '').trim();
      swatches.push(trailing ? { hex, name: trailing } : { hex });
      continue;
    }

    if (matches.length === 1) {
      swatches.push({ hex: matches[0] });
    }
  }

  return finalizeImport('hex-list', fallbackName, swatches, warnings);
}

// ---------------------------------------------------------------------------
// 6. JSON palette (.json)
// ---------------------------------------------------------------------------

function extractJsonColorSwatch(item: unknown): ImportedSwatch | null {
  if (typeof item === 'string') {
    const hex = normalizeHexColor(item);
    return hex ? { hex } : null;
  }
  if (isRecord(item)) {
    const rawHex =
      typeof item.hex === 'string'
        ? item.hex
        : typeof item.color === 'string'
          ? item.color
          : typeof item.value === 'string'
            ? item.value
            : null;
    if (rawHex) {
      const hex = normalizeHexColor(rawHex);
      if (!hex) return null;
      const name =
        typeof item.name === 'string' && item.name.trim().length > 0
          ? item.name.trim()
          : undefined;
      return name ? { hex, name } : { hex };
    }
  }
  return null;
}

function parseJsonPaletteText(text: string, fallbackName: string): PaletteImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch {
    return { ok: false, error: 'Invalid JSON palette file: unable to parse JSON.' };
  }

  if (isProcreateJsonPayload(parsed)) {
    return parseProcreateJsonData(parsed, fallbackName, 'json-palette');
  }

  let paletteName = fallbackName;
  let colorItems: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    colorItems = parsed;
  } else if (isRecord(parsed)) {
    if (typeof parsed.name === 'string' && parsed.name.trim().length > 0) {
      paletteName = parsed.name.trim();
    }
    if (Array.isArray(parsed.colors)) {
      colorItems = parsed.colors;
    } else if (Array.isArray(parsed.palette)) {
      colorItems = parsed.palette;
    }
  }

  if (!colorItems) {
    return {
      ok: false,
      error:
        'Unrecognized JSON palette structure. Expected an array of hex colors, { name, colors }, or Procreate swatches JSON.',
    };
  }

  const swatches: ImportedSwatch[] = [];
  const warnings: string[] = [];
  let skippedInvalid = 0;

  for (const item of colorItems) {
    const swatch = extractJsonColorSwatch(item);
    if (swatch) {
      swatches.push(swatch);
    } else {
      skippedInvalid++;
    }
  }

  if (skippedInvalid > 0) {
    warnings.push(
      `Skipped ${skippedInvalid} invalid JSON color ${skippedInvalid === 1 ? 'entry' : 'entries'}.`,
    );
  }

  return finalizeImport('json-palette', paletteName, swatches, warnings);
}

// ---------------------------------------------------------------------------
// Public Importers
// ---------------------------------------------------------------------------

function toUint8Array(buffer: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof buffer === 'string') {
    return utf8Encoder.encode(buffer);
  }
  if (buffer instanceof Uint8Array) {
    return buffer;
  }
  return new Uint8Array(buffer);
}

export async function importPaletteBuffer(
  fileName: string,
  buffer: ArrayBuffer | Uint8Array | string,
): Promise<PaletteImportResult> {
  const bytes = toUint8Array(buffer);

  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Palette file is empty.' };
  }
  if (bytes.byteLength > MAX_PALETTE_FILE_BYTES) {
    return {
      ok: false,
      error: `Palette file exceeds the ${Math.round(MAX_PALETTE_FILE_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }

  const ext = getFileExtension(fileName);
  const fallbackName = inferNameFromFileName(fileName);

  if (ext === '.gpl') {
    return parseGplText(utf8Decoder.decode(bytes), fallbackName);
  }
  if (ext === '.swatches') {
    return await parseProcreateSwatches(bytes, fallbackName);
  }
  if (ext === '.aco') {
    return parseAcoBinary(bytes, fallbackName);
  }
  if (ext === '.ase') {
    return parseAseBinary(bytes, fallbackName);
  }
  if (ext === '.hex' || ext === '.txt') {
    return parseHexListText(utf8Decoder.decode(bytes), fallbackName);
  }
  if (ext === '.json') {
    return parseJsonPaletteText(utf8Decoder.decode(bytes), fallbackName);
  }

  // Magic-byte fallback for extensionless or unrecognized extension files
  if (hasZipSignature(bytes)) {
    return await parseProcreateSwatches(bytes, fallbackName);
  }
  if (hasAseSignature(bytes)) {
    return parseAseBinary(bytes, fallbackName);
  }

  const decodedText = stripBom(utf8Decoder.decode(bytes));
  const trimmedStart = decodedText.trimStart();

  if (trimmedStart.startsWith('GIMP Palette')) {
    return parseGplText(decodedText, fallbackName);
  }
  if (trimmedStart.startsWith('{') || trimmedStart.startsWith('[')) {
    return parseJsonPaletteText(decodedText, fallbackName);
  }

  const hexFallback = parseHexListText(decodedText, fallbackName);
  if (hexFallback.ok) {
    return hexFallback;
  }

  return {
    ok: false,
    error: `Unsupported or unrecognized palette format${ext ? ` (${ext})` : ''}.`,
  };
}

export async function importPaletteFile(file: File): Promise<PaletteImportResult> {
  if (!file || file.size === 0) {
    return { ok: false, error: 'Palette file is empty.' };
  }
  if (file.size > MAX_PALETTE_FILE_BYTES) {
    return {
      ok: false,
      error: `Palette file exceeds the ${Math.round(MAX_PALETTE_FILE_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }

  const arrayBuffer = await file.arrayBuffer();
  return importPaletteBuffer(file.name, arrayBuffer);
}

// ---------------------------------------------------------------------------
// Public Exporters
// ---------------------------------------------------------------------------

function normalizeExportColors(
  colors: string[],
): { valid: string[]; warnings: string[] } {
  const valid: string[] = [];
  const warnings: string[] = [];
  let invalidCount = 0;

  for (const raw of colors) {
    if (typeof raw !== 'string') {
      invalidCount++;
      continue;
    }
    const hex = normalizeHexColor(raw);
    if (!hex) {
      invalidCount++;
      continue;
    }
    valid.push(hex);
  }

  if (invalidCount > 0) {
    warnings.push(
      `Skipped ${invalidCount} invalid ${invalidCount === 1 ? 'color' : 'colors'} during export.`,
    );
  }
  if (valid.length === 0) {
    warnings.push('Exported palette contains no colors.');
  }

  return { valid, warnings };
}

function exportKritaGpl(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const lines = [
    'GIMP Palette',
    `Name: ${cleanName}`,
    'Columns: 8',
    '#',
  ];

  for (const hex of colors) {
    const rgb = hexToRgb(hex);
    if (!rgb) continue;
    const r = String(rgb.r).padStart(3, ' ');
    const g = String(rgb.g).padStart(3, ' ');
    const b = String(rgb.b).padStart(3, ' ');
    lines.push(`${r} ${g} ${b} ${hex}`);
  }

  return {
    format: 'krita-gpl',
    fileName: `${sanitizeFileSlug(cleanName)}.gpl`,
    mimeType: 'text/plain;charset=utf-8',
    data: `${lines.join('\n')}\n`,
    warnings,
  };
}

function exportProcreateSwatches(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const swatchSlots: Array<{
    hue: number;
    saturation: number;
    brightness: number;
    alpha: number;
    colorSpace: number;
  } | null> = [];

  for (const hex of colors) {
    const rgb = hexToRgb(hex);
    if (!rgb) continue;
    const hsb = rgbToHsb(rgb.r, rgb.g, rgb.b);
    swatchSlots.push({
      hue: roundFloat(hsb.h, 6),
      saturation: roundFloat(hsb.s, 6),
      brightness: roundFloat(hsb.b, 6),
      alpha: 1,
      colorSpace: 0,
    });
  }

  // Procreate organizes swatches in 30-slot pages with null padding for empty slots
  const targetSlots = Math.max(30, Math.ceil(swatchSlots.length / 30) * 30);
  while (swatchSlots.length < targetSlots) {
    swatchSlots.push(null);
  }

  const swatchesJson = JSON.stringify(
    [
      {
        name: cleanName,
        swatches: swatchSlots,
      },
    ],
    null,
    2,
  );

  const zipBytes = createZipArchive([
    {
      name: 'Swatches.json',
      data: swatchesJson,
    },
  ]);

  return {
    format: 'procreate-swatches',
    fileName: `${sanitizeFileSlug(cleanName)}.swatches`,
    mimeType: 'application/zip',
    data: zipBytes,
    warnings,
  };
}

function exportAdobeAco(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const rgbList = colors
    .map((hex) => {
      const rgb = hexToRgb(hex);
      return rgb ? { hex, rgb } : null;
    })
    .filter((entry): entry is { hex: string; rgb: { r: number; g: number; b: number } } =>
      entry !== null,
    );

  const writer = new BinaryWriter();

  // Section 1: Version 1 (legacy compatibility)
  writer.writeU16BE(1);
  writer.writeU16BE(rgbList.length);
  for (const item of rgbList) {
    writer.writeU16BE(0); // RGB
    writer.writeU16BE(item.rgb.r * 257);
    writer.writeU16BE(item.rgb.g * 257);
    writer.writeU16BE(item.rgb.b * 257);
    writer.writeU16BE(0);
  }

  // Section 2: Version 2 (with UTF-16BE swatch names for Photoshop & Clip Studio Paint)
  writer.writeU16BE(2);
  writer.writeU16BE(rgbList.length);
  for (const item of rgbList) {
    writer.writeU16BE(0); // RGB
    writer.writeU16BE(item.rgb.r * 257);
    writer.writeU16BE(item.rgb.g * 257);
    writer.writeU16BE(item.rgb.b * 257);
    writer.writeU16BE(0);

    const swatchName = item.hex.toUpperCase();
    writer.writeU32BE(swatchName.length + 1);
    writer.writeBytes(encodeUtf16BEWithNull(swatchName));
  }

  return {
    format: 'adobe-aco',
    fileName: `${sanitizeFileSlug(cleanName)}.aco`,
    mimeType: 'application/octet-stream',
    data: writer.toUint8Array(),
    warnings,
  };
}

function exportAdobeAse(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const rgbList = colors
    .map((hex) => {
      const rgb = hexToRgb(hex);
      return rgb ? { hex, rgb } : null;
    })
    .filter((entry): entry is { hex: string; rgb: { r: number; g: number; b: number } } =>
      entry !== null,
    );

  const writer = new BinaryWriter();

  // Header: ASEF v1.0 + total block count (1 group start + N color entries + 1 group end)
  writer.writeAscii('ASEF');
  writer.writeU16BE(1);
  writer.writeU16BE(0);
  writer.writeU32BE(rgbList.length + 2);

  // Group start block (0xc001)
  const groupNameBytes = encodeUtf16BEWithNull(cleanName);
  writer.writeU16BE(0xc001);
  writer.writeU32BE(2 + groupNameBytes.byteLength);
  writer.writeU16BE(cleanName.length + 1);
  writer.writeBytes(groupNameBytes);

  // Color entry blocks (0x0001)
  for (const item of rgbList) {
    const swatchName = item.hex.toUpperCase();
    const nameBytes = encodeUtf16BEWithNull(swatchName);
    const blockBodyLength = 2 + nameBytes.byteLength + 4 + 12 + 2;

    writer.writeU16BE(0x0001);
    writer.writeU32BE(blockBodyLength);
    writer.writeU16BE(swatchName.length + 1);
    writer.writeBytes(nameBytes);
    writer.writeAscii('RGB ');
    writer.writeF32BE(item.rgb.r / 255);
    writer.writeF32BE(item.rgb.g / 255);
    writer.writeF32BE(item.rgb.b / 255);
    writer.writeU16BE(2); // Normal color type
  }

  // Group end block (0xc002)
  writer.writeU16BE(0xc002);
  writer.writeU32BE(0);

  return {
    format: 'adobe-ase',
    fileName: `${sanitizeFileSlug(cleanName)}.ase`,
    mimeType: 'application/octet-stream',
    data: writer.toUint8Array(),
    warnings,
  };
}

function exportHexList(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const lines = colors.map((hex) => hex.slice(1).toUpperCase());
  const text = lines.length > 0 ? `${lines.join('\n')}\n` : '';

  return {
    format: 'hex-list',
    fileName: `${sanitizeFileSlug(cleanName)}.hex`,
    mimeType: 'text/plain;charset=utf-8',
    data: text,
    warnings,
  };
}

function exportJsonPalette(
  colors: string[],
  paletteName: string,
  warnings: string[],
): PaletteExportResult {
  const cleanName = sanitizePaletteName(paletteName);
  const json = JSON.stringify(
    {
      name: cleanName,
      colors,
    },
    null,
    2,
  );

  return {
    format: 'json-palette',
    fileName: `${sanitizeFileSlug(cleanName)}.json`,
    mimeType: 'application/json',
    data: json,
    warnings,
  };
}

export function exportPaletteToFormat(
  colors: string[],
  paletteName: string,
  format: PaletteFormat,
): PaletteExportResult {
  const { valid, warnings } = normalizeExportColors(colors);

  switch (format) {
    case 'krita-gpl':
      return exportKritaGpl(valid, paletteName, warnings);
    case 'procreate-swatches':
      return exportProcreateSwatches(valid, paletteName, warnings);
    case 'adobe-aco':
      return exportAdobeAco(valid, paletteName, warnings);
    case 'adobe-ase':
      return exportAdobeAse(valid, paletteName, warnings);
    case 'hex-list':
      return exportHexList(valid, paletteName, warnings);
    case 'json-palette':
      return exportJsonPalette(valid, paletteName, warnings);
  }
}

export function downloadPaletteResult(result: PaletteExportResult): boolean {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }

  let blob: Blob;
  if (typeof result.data === 'string') {
    blob = new Blob([result.data], { type: result.mimeType });
  } else {
    const copy = new Uint8Array(new ArrayBuffer(result.data.byteLength));
    copy.set(result.data);
    blob = new Blob([copy], { type: result.mimeType });
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = result.fileName;
  anchor.style.display = 'none';

  const parent = document.body;
  if (!parent) {
    URL.revokeObjectURL(objectUrl);
    return false;
  }

  parent.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    parent.removeChild(anchor);
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 1000);
    } else {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return true;
}
