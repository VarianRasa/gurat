import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { CustomBrushDefinition, GrainTextureId } from '../engine/core/types';
import { isValidCustomTipDataUrl, serializeBrushFile } from './BrushSerializer';
import { createZipArchive, type ZipWriteEntry } from './ZipArchive';

export type ExternalBrushExportFormat =
  | 'guratbrush'
  | 'krita-kpp'
  | 'mypaint-myb'
  | 'gimp-gbr'
  | 'png-tip'
  | 'procreate-brush'
  | 'photoshop-abr';

export type ExternalBrushPackExportFormat =
  | 'procreate-brushset'
  | 'photoshop-abr'
  | 'krita-bundle';

export interface BrushExportResult {
  format: ExternalBrushExportFormat;
  fileName: string;
  mimeType: string;
  data: Uint8Array | string;
  warnings: string[];
}

export interface BrushPackExportResult {
  format: ExternalBrushPackExportFormat;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  warnings: string[];
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

const utf8Encoder = new TextEncoder();
const KRITA_BUNDLE_MIME = 'application/x-krita-resourcebundle';

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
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

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function sanitizeExportSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 48) : 'custom-brush';
}

function escapeXmlAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function deterministicUuid(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((ch << 3) + i), 0x27d4eb2f) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, '0').toUpperCase();
  const a = hex(h1);
  const b = hex(h2);
  const c = hex(h3);
  const d = hex(h4);
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-8${c.slice(1, 4)}-${c.slice(4, 8)}${d}`;
}

function synthesizeShapePngBytes(brush: CustomBrushDefinition, dim = 128): Uint8Array {
  const rawCustomPng = extractCustomTipPngBytes(brush);
  if (rawCustomPng) {
    return rawCustomPng;
  }
  const mask = synthesizeTipMask(brush, dim);
  const rgba = new Uint8Array(dim * dim * 4);
  for (let i = 0; i < dim * dim; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = mask[i];
  }
  return encodeRgbaPngWithTextChunks(dim, dim, rgba);
}

function synthesizeGrainPngBytes(grainTextureId: GrainTextureId, dim = 128): Uint8Array {
  const rgba = new Uint8Array(dim * dim * 4);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < dim; y++) {
    const ty = (y / dim) * twoPi;
    for (let x = 0; x < dim; x++) {
      const tx = (x / dim) * twoPi;
      // Periodic tileable hash noise over [0, dim)
      const h = Math.sin(((x % dim) * 12.9898 + (y % dim) * 78.233)) * 43758.5453;
      const noise = h - Math.floor(h);
      let val = 1.0;

      switch (grainTextureId) {
        case 'solid':
          val = 1.0;
          break;
        case 'pencil':
        case 'hatch':
        case 'crosshatch': {
          const diag1 = 0.5 + 0.5 * Math.sin(tx * 12 + ty * 12);
          const diag2 = grainTextureId === 'crosshatch' ? 0.5 + 0.5 * Math.sin(tx * 12 - ty * 12) : 1;
          val = clamp(0.45 + 0.35 * diag1 * diag2 + 0.2 * noise, 0, 1);
          break;
        }
        case 'charcoal':
        case 'mypaint-charcoal':
        case 'conte':
        case 'pastel':
        case 'chalk': {
          const tooth = 0.5 + 0.5 * Math.sin(tx * 6) * Math.cos(ty * 6);
          val = clamp(0.32 + 0.38 * tooth + 0.3 * noise, 0, 1);
          break;
        }
        case 'watercolor':
        case 'gouache':
        case 'ink-wash':
        case 'cloud': {
          const cloud =
            0.5 +
            0.25 * Math.sin(tx * 2 + Math.cos(ty * 2)) +
            0.25 * Math.cos(ty * 3 - Math.sin(tx * 2));
          val = clamp(0.48 + 0.42 * cloud + 0.1 * noise, 0, 1);
          break;
        }
        case 'bristle':
        case 'oil-bristle':
        case 'fur':
        case 'sumi':
        case 'sumi-dry': {
          const streaks = 0.5 + 0.5 * Math.sin(ty * 18 + Math.sin(tx * 2) * 1.5);
          val = clamp(0.35 + 0.45 * streaks + 0.2 * noise, 0, 1);
          break;
        }
        case 'spray':
        case 'airbrush':
        case 'halftone':
        case 'dot': {
          const dots = 0.5 + 0.5 * Math.cos(tx * 10) * Math.cos(ty * 10);
          val = clamp(0.3 + 0.5 * dots + 0.2 * noise, 0, 1);
          break;
        }
        default: {
          const weave = 0.5 + 0.5 * Math.sin(tx * 8) * Math.sin(ty * 8);
          val = clamp(0.55 + 0.25 * weave + 0.2 * noise, 0, 1);
          break;
        }
      }

      const byte = Math.round(clamp(val, 0, 1) * 255);
      const off = (y * dim + x) * 4;
      rgba[off] = byte;
      rgba[off + 1] = byte;
      rgba[off + 2] = byte;
      rgba[off + 3] = 255;
    }
  }
  return encodeRgbaPngWithTextChunks(dim, dim, rgba);
}

function synthesizeStrokeThumbnailPngBytes(
  brush: CustomBrushDefinition,
  width = 160,
  height = 64,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = 26;
    rgba[i * 4 + 1] = 29;
    rgba[i * 4 + 2] = 36;
    rgba[i * 4 + 3] = 255;
  }

  const stampDim = 24;
  const stamp = synthesizeTipMask(brush, stampDim);
  const steps = 64;
  const half = stampDim * 0.5;
  const baseOpacity = clamp(brush.defaultOpacity, 0.15, 1);

  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = 16 + t * (width - 32);
    const cy = height * 0.5 + Math.sin(t * Math.PI * 2) * (height * 0.22);
    const taper =
      t < 0.15 ? t / 0.15 : t > 0.85 ? (1 - t) / 0.15 : 1.0;
    const radiusScale = 0.35 + 0.65 * clamp(taper, 0.1, 1);

    for (let sy = 0; sy < stampDim; sy++) {
      const py = Math.round(cy + (sy - half) * radiusScale);
      if (py < 0 || py >= height) continue;
      for (let sx = 0; sx < stampDim; sx++) {
        const px = Math.round(cx + (sx - half) * radiusScale);
        if (px < 0 || px >= width) continue;
        const a = (stamp[sy * stampDim + sx] / 255) * baseOpacity * 0.65;
        if (a <= 0.005) continue;
        const off = (py * width + px) * 4;
        rgba[off] = Math.round(rgba[off] + (242 - rgba[off]) * a);
        rgba[off + 1] = Math.round(rgba[off + 1] + (244 - rgba[off + 1]) * a);
        rgba[off + 2] = Math.round(rgba[off + 2] + (248 - rgba[off + 2]) * a);
      }
    }
  }

  return encodeRgbaPngWithTextChunks(width, height, rgba);
}

function buildProcreateBrushArchiveXml(brush: CustomBrushDefinition): string {
  const paintSize = Number(clamp(brush.defaultSize / 0.5, 0.01, 1).toFixed(4));
  const paintOpacity = Number(clamp(brush.defaultOpacity, 0.01, 1).toFixed(4));
  const plotSpacing = Number(clamp(brush.spacing ?? 0.35, 0.1, 4.0).toFixed(4));
  const plotJitter = Number(clamp(brush.jitterOffset ?? 0, 0, 3.0).toFixed(4));
  const dynamicsJitterSize = Number(clamp(brush.jitterScale ?? 0, 0, 2.0).toFixed(4));
  const pOpacity = clamp(brush.pressureOpacityInfluence ?? 0, 0, 1);
  const pSize = clamp(brush.pressureSizeInfluence ?? 0.65, 0, 1);
  const dynamicsJitterOpacity = Number(pOpacity.toFixed(4));
  const shapeOrientation = Number(clamp(brush.nibAngle ?? 0, -Math.PI, Math.PI).toFixed(4));
  const taperStartLength = Number(clamp(brush.taperStart ?? 0.08, 0, 0.5).toFixed(4));
  const taperEndLength = Number(clamp(brush.taperEnd ?? 0.12, 0, 0.5).toFixed(4));
  const shapeCount = Math.max(1, Math.round(brush.bristleCount ?? 1));
  const grainScale = brush.grainTextureId === 'solid' ? 1.0 : 0.45;
  const maxSize = 1.0;
  const minSize = Number(clamp(1 - pSize, 0, 1).toFixed(4));
  const maxOpacity = 1.0;
  const minOpacity = Number(clamp(1 - pOpacity, 0, 1).toFixed(4));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>name</key><string>${escapeXmlText(brush.name)}</string>`,
    `  <key>paintSize</key><real>${paintSize}</real>`,
    `  <key>paintOpacity</key><real>${paintOpacity}</real>`,
    `  <key>plotSpacing</key><real>${plotSpacing}</real>`,
    `  <key>plotJitter</key><real>${plotJitter}</real>`,
    `  <key>dynamicsJitterSize</key><real>${dynamicsJitterSize}</real>`,
    `  <key>dynamicsJitterOpacity</key><real>${dynamicsJitterOpacity}</real>`,
    `  <key>shapeOrientation</key><real>${shapeOrientation}</real>`,
    `  <key>taperStartLength</key><real>${taperStartLength}</real>`,
    `  <key>taperEndLength</key><real>${taperEndLength}</real>`,
    `  <key>shapeCount</key><integer>${shapeCount}</integer>`,
    `  <key>grainScale</key><real>${grainScale}</real>`,
    `  <key>maxSize</key><real>${maxSize}</real>`,
    `  <key>minSize</key><real>${minSize}</real>`,
    `  <key>maxOpacity</key><real>${maxOpacity}</real>`,
    `  <key>minOpacity</key><real>${minOpacity}</real>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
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
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false);
  return chunk;
}

/**
 * Wraps raw bytes in a standard zlib stream using stored (uncompressed) DEFLATE blocks.
 * Deterministic, synchronous, and 100% compatible with libpng, Krita, GIMP, Procreate, and browsers.
 */
function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  // Zlib header: CMF=0x78 (deflate 32K), FLG=0x01 (check bits valid)
  out[0] = 0x78;
  out[1] = 0x01;
  let dst = 2;
  let src = 0;

  for (let b = 0; b < blockCount; b++) {
    const remaining = raw.length - src;
    const len = Math.min(MAX_BLOCK, remaining);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    out[dst++] = isFinal;
    out[dst++] = len & 0xff;
    out[dst++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[dst++] = nlen & 0xff;
    out[dst++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(src, src + len), dst);
    dst += len;
    src += len;
  }

  const adler = adler32(raw);
  const view = new DataView(out.buffer);
  view.setUint32(dst, adler, false);
  return out;
}

/**
 * Encodes an RGBA image + optional PNG tEXt chunks into a valid PNG byte buffer.
 */
export function encodeRgbaPngWithTextChunks(
  width: number,
  height: number,
  rgba: Uint8Array,
  textChunks: Array<{ keyword: string; text: string }> = [],
): Uint8Array {
  const stride = width * 4 + 1;
  const scanlines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    scanlines[rowOff] = 0; // Filter type 0 (None)
    scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowOff + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idatPayload = zlibStore(scanlines);
  const chunks: Uint8Array[] = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk('IHDR', ihdr),
  ];

  for (const tc of textChunks) {
    const kwBytes = utf8Encoder.encode(tc.keyword);
    const valBytes = utf8Encoder.encode(tc.text);
    const payload = new Uint8Array(kwBytes.length + 1 + valBytes.length);
    payload.set(kwBytes, 0);
    payload[kwBytes.length] = 0;
    payload.set(valBytes, kwBytes.length + 1);
    chunks.push(makePngChunk('tEXt', payload));
  }

  chunks.push(makePngChunk('IDAT', idatPayload));
  chunks.push(makePngChunk('IEND', new Uint8Array(0)));

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Synthesizes a deterministic grayscale/alpha brush tip mask from Gurat brush parameters
 * so exported .gbr, .png, and .kpp tips match the brush's shape & texture profile.
 */
function synthesizeTipMask(brush: CustomBrushDefinition, dim: number): Uint8Array {
  const mask = new Uint8Array(dim * dim);
  const half = (dim - 1) * 0.5;
  const isChisel =
    brush.nibAngle !== undefined ||
    brush.builder === 'bevel-ribbon' ||
    brush.tubeProfile === 'flat-extrude';
  const isOval = brush.tubeProfile === 'oval' || isChisel;
  const isSquare = brush.tubeProfile === 'square-bevel';
  const isBristle = brush.builder === 'multi-bristle';
  const isTextured =
    brush.grainTextureId !== 'solid' || brush.builder === 'textured-ribbon';
  const angle = brush.nibAngle ?? 0;
  const ca = Math.cos(-angle);
  const sa = Math.sin(-angle);

  for (let y = 0; y < dim; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < dim; x++) {
      const nx = (x - half) / half;
      const rx = nx * ca - ny * sa;
      const ry = nx * sa + ny * ca;

      let alpha = 0;
      if (isBristle) {
        const count = Math.max(3, Math.min(9, Math.round(brush.bristleCount ?? 5)));
        let best = 0;
        for (let b = 0; b < count; b++) {
          const offset = (b / (count - 1) - 0.5) * 1.35;
          const d = Math.hypot((rx - offset) * (count * 0.55), ry * 1.4);
          best = Math.max(best, clamp(1 - d, 0, 1));
        }
        alpha = best;
      } else if (isSquare) {
        const d = Math.max(Math.abs(rx), Math.abs(ry));
        alpha = clamp((0.88 - d) / 0.16, 0, 1);
      } else if (isOval) {
        const d = Math.hypot(rx * 1.08, ry * (isChisel ? 2.6 : 1.8));
        alpha = clamp((0.92 - d) / 0.18, 0, 1);
      } else {
        const d = Math.hypot(rx, ry);
        const softness = isTextured ? 0.35 : 0.14;
        alpha = clamp((0.92 - d) / softness, 0, 1);
      }

      if (isTextured && alpha > 0) {
        // Deterministic grain modulation so dry media tips carry paper tooth
        const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const n = hash - Math.floor(hash);
        alpha *= 0.62 + 0.38 * n;
      }

      mask[y * dim + x] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }
  return mask;
}

const BASE64_TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Bytes(base64: string): Uint8Array | null {
  try {
    const clean = base64.replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const len = clean.length;
    if (len === 0 || len % 4 !== 0) return null;
    let padding = 0;
    if (clean.endsWith('==')) padding = 2;
    else if (clean.endsWith('=')) padding = 1;
    const out = new Uint8Array((len / 4) * 3 - padding);
    let outIdx = 0;
    for (let i = 0; i < len; i += 4) {
      const a = BASE64_TABLE.indexOf(clean[i]);
      const b = BASE64_TABLE.indexOf(clean[i + 1]);
      const c = clean[i + 2] === '=' ? 0 : BASE64_TABLE.indexOf(clean[i + 2]);
      const d = clean[i + 3] === '=' ? 0 : BASE64_TABLE.indexOf(clean[i + 3]);
      if (a < 0 || b < 0 || c < 0 || d < 0) return null;
      const triple = (a << 18) | (b << 12) | (c << 6) | d;
      if (outIdx < out.length) out[outIdx++] = (triple >>> 16) & 0xff;
      if (outIdx < out.length) out[outIdx++] = (triple >>> 8) & 0xff;
      if (outIdx < out.length) out[outIdx++] = triple & 0xff;
    }
    return out;
  } catch {
    return null;
  }
}

function extractCustomTipPngBytes(brush: CustomBrushDefinition): Uint8Array | null {
  if (!brush.customTipDataUrl || !isValidCustomTipDataUrl(brush.customTipDataUrl)) {
    return null;
  }
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/i.exec(brush.customTipDataUrl);
  if (!match) return null;
  return decodeBase64Bytes(match[1]);
}

function buildLossy2DWarnings(brush: CustomBrushDefinition, targetLabel: string): string[] {
  const warnings: string[] = [];
  if (
    brush.builder === 'tube' ||
    brush.builder === 'bevel-ribbon' ||
    brush.builder === 'hull-sculpt' ||
    brush.builder === 'twisted-braid' ||
    brush.builder === 'architectural-extrude' ||
    brush.builder === 'volumetric-cluster'
  ) {
    warnings.push(
      `3D volumetric profile (${brush.builder}) is approximated as a 2D brush in ${targetLabel}.`,
    );
  }
  if (brush.shaderFx && brush.shaderFx !== 'none') {
    warnings.push(`Animated 3D shader (${brush.shaderFx}) is not supported in ${targetLabel}.`);
  }
  if (brush.gradientEndColor) {
    warnings.push(`Stroke-length gradient color is not preserved in ${targetLabel}.`);
  }
  return warnings;
}

/**
 * Exports a Gurat custom brush to MyPaint v3 JSON (.myb), compatible with MyPaint
 * and Krita's built-in MyPaint brush engine.
 */
export function exportBrushToMyPaint(brush: CustomBrushDefinition): BrushExportResult {
  const warnings = buildLossy2DWarnings(brush, 'MyPaint (.myb)');
  if (brush.customTipDataUrl) {
    warnings.push('MyPaint .myb uses procedural dabs; custom PNG tip images are not embedded.');
  }

  const pxRadius = clamp(brush.defaultSize * 260, 1, 200);
  const radiusLog = Number(Math.log(Math.max(1, pxRadius)).toFixed(4));
  const pSize = clamp(brush.pressureSizeInfluence ?? 0.65, 0, 1);
  const pCurve = clamp(brush.pressureCurve ?? 1.0, 0.35, 2.5);
  const pOpacity = clamp(brush.pressureOpacityInfluence ?? 0, 0, 1);
  const dabsPerRadius = Number(clamp(1.2 / Math.max(0.15, brush.spacing ?? 0.65), 0.3, 6).toFixed(3));

  const midP = 0.5;
  const curvedMid = Math.pow(midP, pCurve);
  const radiusDropMin = Number((-pSize * 1.4).toFixed(4));
  const radiusDropMid = Number((-pSize * 1.4 * (1 - curvedMid)).toFixed(4));

  const myb = {
    version: 3,
    comment: `Exported from Gurat 3D Brush Studio (${brush.name})`,
    parent_brush_name: '',
    settings: {
      radius_logarithmic: {
        base_value: radiusLog,
        points: {
          pressure: [
            [0.0, radiusDropMin],
            [midP, radiusDropMid],
            [1.0, 0.0],
          ],
        },
      },
      opaque: {
        base_value: Number(clamp(brush.defaultOpacity, 0.01, 1).toFixed(4)),
        points: {},
      },
      opaque_multiply: {
        base_value: 1.0,
        points: {
          pressure: [
            [0.0, Number((1 - pOpacity).toFixed(4))],
            [1.0, 1.0],
          ],
        },
      },
      hardness: {
        base_value: brush.grainTextureId === 'solid' ? 0.92 : 0.68,
        points: {},
      },
      dabs_per_basic_radius: {
        base_value: dabsPerRadius,
        points: {},
      },
      offset_by_random: {
        base_value: Number(clamp(brush.jitterOffset ?? 0, 0, 3).toFixed(4)),
        points: {},
      },
      change_color_h: {
        base_value: Number(clamp(brush.hueJitter ?? 0, 0, 1).toFixed(4)),
        points: {},
      },
      change_color_hsl_s: {
        base_value: Number(clamp(brush.saturationJitter ?? 0, 0, 1).toFixed(4)),
        points: {},
      },
      change_color_v: {
        base_value: Number(clamp(brush.lightnessJitter ?? 0, 0, 1).toFixed(4)),
        points: {},
      },
      stroke_threshold: {
        base_value: 0.0,
        points: {},
      },
    },
  };

  return {
    format: 'mypaint-myb',
    fileName: `${sanitizeExportSlug(brush.name)}.myb`,
    mimeType: 'application/json',
    data: `${JSON.stringify(myb, null, 2)}\n`,
    warnings,
  };
}

/**
 * Exports a Gurat custom brush as a GIMP v2 binary brush tip (.gbr),
 * directly importable into GIMP and Krita.
 */
export function exportBrushToGimpGbr(brush: CustomBrushDefinition): BrushExportResult {
  const warnings = buildLossy2DWarnings(brush, 'GIMP/Krita Tip (.gbr)');
  warnings.push('GIMP .gbr stores the brush tip raster and spacing only (dynamics are set in the host app).');

  const dim = 64;
  const mask = synthesizeTipMask(brush, dim);
  const nameBytes = utf8Encoder.encode(`${brush.name}\0`);
  const headerSize = 28 + nameBytes.length;
  const out = new Uint8Array(headerSize + mask.length);
  const view = new DataView(out.buffer);

  view.setUint32(0, headerSize, false);
  view.setUint32(4, 2, false); // version 2
  view.setUint32(8, dim, false);
  view.setUint32(12, dim, false);
  view.setUint32(16, 1, false); // 1 byte per pixel (grayscale alpha mask)
  // Magic "GIMP"
  out[20] = 0x47;
  out[21] = 0x49;
  out[22] = 0x4d;
  out[23] = 0x50;
  view.setUint32(24, Math.round(clamp((brush.spacing ?? 0.35) * 100, 1, 400)), false);
  out.set(nameBytes, 28);
  out.set(mask, headerSize);

  return {
    format: 'gimp-gbr',
    fileName: `${sanitizeExportSlug(brush.name)}.gbr`,
    mimeType: 'application/octet-stream',
    data: out,
    warnings,
  };
}

/**
 * Exports a Krita PaintOp Preset (.kpp): a standard 200x200 PNG thumbnail containing
 * Krita's documented `tEXt` "preset" XML block (paintopid="paintbrush").
 */
export function exportBrushToKritaKpp(brush: CustomBrushDefinition): BrushExportResult {
  const warnings = buildLossy2DWarnings(brush, 'Krita (.kpp)');
  const dim = 200;
  const mask = synthesizeTipMask(brush, dim);
  const rgba = new Uint8Array(dim * dim * 4);
  for (let i = 0; i < dim * dim; i++) {
    const a = mask[i];
    // Render dark ink preview on clean light card for Krita's preset chooser
    const bg = 246;
    const fg = 24;
    const mix = Math.round(bg + ((fg - bg) * a) / 255);
    rgba[i * 4] = mix;
    rgba[i * 4 + 1] = mix;
    rgba[i * 4 + 2] = mix;
    rgba[i * 4 + 3] = 255;
  }

  const diameterPx = Math.round(clamp(brush.defaultSize * 500, 2, 300));
  const spacing = Number(clamp((brush.spacing ?? 0.25) * 0.4, 0.05, 2.0).toFixed(3));
  const opacity = Number(clamp(brush.defaultOpacity, 0.01, 1).toFixed(3));
  const pSize = clamp(brush.pressureSizeInfluence ?? 0.65, 0, 1);
  const pOpacity = clamp(brush.pressureOpacityInfluence ?? 0, 0, 1);
  const scatter = Number(clamp((brush.jitterOffset ?? 0) * 0.5, 0, 2).toFixed(3));
  const angle = (brush.nibAngle ?? 0).toFixed(4);
  const ratio = brush.tubeProfile === 'oval' || brush.nibAngle !== undefined ? '0.45' : '1.0';
  const fade = brush.grainTextureId === 'solid' ? '0.92' : '0.65';
  const safeName = escapeXmlAttr(brush.name);

  const presetXml = [
    '<!DOCTYPE Preset>',
    `<Preset name="${safeName}" paintopid="paintbrush" embedded_resources="0">`,
    ' <param name="paintop" type="string">paintbrush</param>',
    ` <param name="OpacityValue" type="string">${opacity}</param>`,
    ` <param name="PressureSize">${pSize > 0.05 ? 'true' : 'false'}</param>`,
    ` <param name="PressureSizeInfluence">${pSize.toFixed(3)}</param>`,
    ` <param name="PressureOpacity">${pOpacity > 0.05 ? 'true' : 'false'}</param>`,
    ` <param name="PressureOpacityInfluence">${pOpacity.toFixed(3)}</param>`,
    ` <param name="PressureCurve">${clamp(brush.pressureCurve ?? 1.0, 0.35, 2.5).toFixed(3)}</param>`,
    ` <param name="TiltSizeInfluence">${clamp(brush.tiltSizeInfluence ?? 0, 0, 1).toFixed(3)}</param>`,
    ` <param name="Scatter/scatterAmount">${scatter}</param>`,
    ` <param name="brush_definition" type="string"><![CDATA[<Brush type="auto_brush" BrushVersion="2" spacing="${spacing}" angle="${angle}" useAutoSpacing="0" density="1" randomness="0"><MaskGenerator id="default" type="circle" diameter="${diameterPx}" ratio="${ratio}" hfade="${fade}" vfade="${fade}" spikes="2" antialiasEdges="1"/></Brush>]]></param>`,
    ` <param name="gurat_grain">${escapeXmlAttr(brush.grainTextureId)}</param>`,
    '</Preset>',
  ].join('\n');

  const pngBytes = encodeRgbaPngWithTextChunks(dim, dim, rgba, [
    { keyword: 'version', text: '5.0' },
    { keyword: 'preset', text: presetXml },
  ]);

  return {
    format: 'krita-kpp',
    fileName: `${sanitizeExportSlug(brush.name)}.kpp`,
    mimeType: 'image/png',
    data: pngBytes,
    warnings,
  };
}

/**
 * Exports a universal 128x128 transparent PNG brush tip stamp for importing into
 * Clip Studio Paint, Procreate, Krita, or Photoshop.
 */
export function exportBrushTipPng(brush: CustomBrushDefinition): BrushExportResult {
  const warnings: string[] = [
    'PNG Tip exports the brush tip alpha shape only; recreate dynamics in Clip Studio Paint, Procreate, or Photoshop.',
  ];
  const rawCustomPng = extractCustomTipPngBytes(brush);
  if (rawCustomPng) {
    return {
      format: 'png-tip',
      fileName: `${sanitizeExportSlug(brush.name)}-tip.png`,
      mimeType: 'image/png',
      data: rawCustomPng,
      warnings,
    };
  }

  return {
    format: 'png-tip',
    fileName: `${sanitizeExportSlug(brush.name)}-tip.png`,
    mimeType: 'image/png',
    data: synthesizeShapePngBytes(brush, 128),
    warnings,
  };
}

/**
 * Exports a single Gurat custom brush as a Procreate .brush ZIP archive containing
 * Brush.archive (Apple XML 1.0 plist), Shape.png, Grain.png, and QuickLook/Thumbnail.png.
 */
export function exportBrushToProcreateBrush(brush: CustomBrushDefinition): BrushExportResult {
  const warnings = [
    'Experimental .brush export. Use .abr for Procreate or PNG for the brush tip alone.',
    ...buildLossy2DWarnings(brush, 'Procreate (.brush)'),
  ];

  const entries: ZipWriteEntry[] = [
    { name: 'Brush.archive', data: buildProcreateBrushArchiveXml(brush) },
    { name: 'Shape.png', data: synthesizeShapePngBytes(brush, 128) },
    { name: 'Grain.png', data: synthesizeGrainPngBytes(brush.grainTextureId, 128) },
    { name: 'QuickLook/Thumbnail.png', data: synthesizeStrokeThumbnailPngBytes(brush, 160, 64) },
  ];

  return {
    format: 'procreate-brush',
    fileName: `${sanitizeExportSlug(brush.name)}.brush`,
    mimeType: 'application/zip',
    data: createZipArchive(entries),
    warnings,
  };
}

/**
 * Exports multiple Gurat custom brushes as a Procreate .brushset ZIP archive with
 * brushset.plist and deterministic UUID brush folders.
 */
export function exportBrushPackToProcreateBrushset(
  brushes: CustomBrushDefinition[],
  packName?: string,
): BrushPackExportResult {
  const resolvedPackName = (packName ?? 'Gurat Brush Pack').trim() || 'Gurat Brush Pack';
  const warningSet = new Set<string>([
    'Experimental .brushset export. Use .abr to transfer a brush pack to Procreate.',
  ]);

  const uuids: string[] = [];
  const entries: ZipWriteEntry[] = [];

  for (let i = 0; i < brushes.length; i++) {
    const brush = brushes[i];
    for (const w of buildLossy2DWarnings(brush, 'Procreate (.brushset)')) {
      warningSet.add(w);
    }
    const uuid = deterministicUuid(`${resolvedPackName}:${i}:${brush.id}:${brush.name}`);
    uuids.push(uuid);
  }

  const brushsetPlist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>name</key><string>${escapeXmlText(resolvedPackName)}</string>`,
    '  <key>brushes</key>',
    '  <array>',
    ...uuids.map((id) => `    <string>${id}</string>`),
    '  </array>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');

  entries.push({ name: 'brushset.plist', data: brushsetPlist });

  for (let i = 0; i < brushes.length; i++) {
    const brush = brushes[i];
    const uuid = uuids[i];
    entries.push(
      { name: `${uuid}/Brush.archive`, data: buildProcreateBrushArchiveXml(brush) },
      { name: `${uuid}/Shape.png`, data: synthesizeShapePngBytes(brush, 128) },
      { name: `${uuid}/Grain.png`, data: synthesizeGrainPngBytes(brush.grainTextureId, 128) },
      {
        name: `${uuid}/QuickLook/Thumbnail.png`,
        data: synthesizeStrokeThumbnailPngBytes(brush, 160, 64),
      },
    );
  }

  return {
    format: 'procreate-brushset',
    fileName: `${sanitizeExportSlug(resolvedPackName)}.brushset`,
    mimeType: 'application/zip',
    data: createZipArchive(entries),
    warnings: Array.from(warningSet),
  };
}

function encodeAsciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[i] = code >= 0x20 && code <= 0x7e ? code : 0x5f;
  }
  return out;
}

function encodeUtf16BeNullTerminated(text: string): Uint8Array {
  const charCount = text.length + 1;
  const out = new Uint8Array(4 + charCount * 2);
  const view = new DataView(out.buffer);
  view.setUint32(0, charCount, false);
  for (let i = 0; i < text.length; i++) {
    view.setUint16(4 + i * 2, text.charCodeAt(i), false);
  }
  view.setUint16(4 + text.length * 2, 0, false);
  return out;
}

function buildAbrV6DescBlock(brushes: CustomBrushDefinition[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const pushU32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, false);
    parts.push(b);
  };
  const pushF64 = (v: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, false);
    parts.push(b);
  };
  const pushTag = (tag: string) => {
    parts.push(encodeAsciiBytes(tag));
  };

  // Photoshop Action Descriptor v16 header
  pushU32(16);
  // Root class name (empty UTF-16BE null string) + classID "null"
  parts.push(encodeUtf16BeNullTerminated(''));
  pushU32(4);
  pushTag('null');
  // 1 root key: "Brsh" list
  pushU32(1);
  pushU32(4);
  pushTag('Brsh');
  pushTag('VlLs');
  pushU32(brushes.length);

  for (const brush of brushes) {
    pushTag('Objc');
    parts.push(encodeUtf16BeNullTerminated(''));
    pushU32(4);
    pushTag('Brsh');
    pushU32(2); // Nm + Spcn

    // Brush name
    pushU32(4);
    pushTag('Nm  ');
    pushTag('TEXT');
    parts.push(encodeUtf16BeNullTerminated(brush.name.slice(0, 64)));

    // Brush spacing percentage (#Prc)
    pushU32(4);
    pushTag('Spcn');
    pushTag('UntF');
    pushTag('#Prc');
    pushF64(clamp((brush.spacing ?? 0.35) * 100, 10, 400));
  }

  let bodyLen = 0;
  for (const p of parts) bodyLen += p.length;
  const paddedBodyLen = (bodyLen + 3) & ~3;
  const block = new Uint8Array(12 + paddedBodyLen);
  const view = new DataView(block.buffer);
  block.set(encodeAsciiBytes('8BIMdesc'), 0);
  view.setUint32(8, bodyLen, false);
  let pos = 12;
  for (const p of parts) {
    block.set(p, pos);
    pos += p.length;
  }
  return block;
}

function encodeAbrV6Binary(brushes: CustomBrushDefinition[]): Uint8Array {
  const dim = 64;
  const pixelCount = dim * dim;
  const preambleLen = 264;
  const entryChunks: Uint8Array[] = [];

  for (const brush of brushes) {
    const cleanId = brush.name
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 64) || 'Gurat Brush';
    const idBytes = encodeAsciiBytes(cleanId);
    const mask = synthesizeTipMask(brush, dim);

    // entryLen = pascal string (1 + idBytes.length) + 264 preamble + 16 bounds + 2 depth + 1 comp + 4096 pixels
    const entryLen = 1 + idBytes.length + preambleLen + 16 + 2 + 1 + pixelCount;
    const paddedEntryLen = (entryLen + 3) & ~3;
    const record = new Uint8Array(4 + paddedEntryLen);
    const view = new DataView(record.buffer);

    let pos = 0;
    view.setUint32(pos, entryLen, false);
    pos += 4;
    record[pos++] = idBytes.length;
    record.set(idBytes, pos);
    pos += idBytes.length;
    // 264-byte zeroed preamble
    pos += preambleLen;
    // Bounds: top=0, left=0, bottom=64, right=64
    view.setInt32(pos, 0, false);
    view.setInt32(pos + 4, 0, false);
    view.setInt32(pos + 8, dim, false);
    view.setInt32(pos + 12, dim, false);
    pos += 16;
    // depth = 8, compression = 0 (raw uncompressed)
    view.setUint16(pos, 8, false);
    pos += 2;
    record[pos++] = 0;
    record.set(mask, pos);

    entryChunks.push(record);
  }

  let sampLen = 0;
  for (const chunk of entryChunks) sampLen += chunk.length;
  const paddedSampLen = (sampLen + 3) & ~3;
  const descBlock = buildAbrV6DescBlock(brushes);

  const out = new Uint8Array(4 + 12 + paddedSampLen + descBlock.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, 6, false); // ABR version 6
  view.setUint16(2, 2, false); // subversion 2
  out.set(encodeAsciiBytes('8BIMsamp'), 4);
  view.setUint32(12, sampLen, false);

  let pos = 16;
  for (const chunk of entryChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(descBlock, 16 + paddedSampLen);
  return out;
}

/**
 * Exports a single Gurat custom brush as an Adobe Photoshop / Clip Studio Paint .abr (v6.2) binary.
 */
export function exportBrushToPhotoshopAbr(brush: CustomBrushDefinition): BrushExportResult {
  const warnings = [
    'Photoshop .abr (v6.2) stores brush tips and spacing for Photoshop, Clip Studio Paint, Procreate, and Krita; recreate advanced 3D dynamics in the host app.',
    ...buildLossy2DWarnings(brush, 'Photoshop / Clip Studio Paint (.abr)'),
  ];

  return {
    format: 'photoshop-abr',
    fileName: `${sanitizeExportSlug(brush.name)}.abr`,
    mimeType: 'application/octet-stream',
    data: encodeAbrV6Binary([brush]),
    warnings,
  };
}

/**
 * Exports multiple Gurat custom brushes as a single Photoshop / Clip Studio Paint .abr (v6.2) pack.
 */
export function exportBrushPackToAbr(
  brushes: CustomBrushDefinition[],
  packName?: string,
): BrushPackExportResult {
  const resolvedPackName = (packName ?? 'Gurat Brush Pack').trim() || 'Gurat Brush Pack';
  const warningSet = new Set<string>([
    'Photoshop .abr (v6.2) packs export sampled tips and spacing compatible with Photoshop, Clip Studio Paint, Procreate, and Krita.',
  ]);
  for (const brush of brushes) {
    for (const w of buildLossy2DWarnings(brush, 'Photoshop / Clip Studio Paint (.abr)')) {
      warningSet.add(w);
    }
  }

  return {
    format: 'photoshop-abr',
    fileName: `${sanitizeExportSlug(resolvedPackName)}.abr`,
    mimeType: 'application/octet-stream',
    data: encodeAbrV6Binary(brushes),
    warnings: Array.from(warningSet),
  };
}

/**
 * Exports multiple Gurat custom brushes as a Krita .bundle ZIP resource package
 * containing mimetype, META-INF/manifest.xml, meta.xml, paintoppresets/*.kpp, brushes/*.gbr, and preview.png.
 */
export function exportBrushPackToKritaBundle(
  brushes: CustomBrushDefinition[],
  packName?: string,
): BrushPackExportResult {
  const resolvedPackName = (packName ?? 'Gurat Brush Bundle').trim() || 'Gurat Brush Bundle';
  const warningSet = new Set<string>([
    'Krita .bundle packages .kpp presets and .gbr tips for Krita Resource Manager; 3D volumetric depth and shaders are approximated in 2D.',
  ]);

  const manifestEntries: string[] = [
    `  <manifest:file-entry manifest:media-type="${KRITA_BUNDLE_MIME}" manifest:full-path="/"/>`,
  ];
  const resourceZipEntries: ZipWriteEntry[] = [];
  const usedSlugs = new Set<string>();

  for (let i = 0; i < brushes.length; i++) {
    const brush = brushes[i];
    const baseSlug = sanitizeExportSlug(brush.name);
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);

    const kpp = exportBrushToKritaKpp(brush);
    const gbr = exportBrushToGimpGbr(brush);
    for (const w of kpp.warnings) warningSet.add(w);

    const kppPath = `paintoppresets/${slug}.kpp`;
    const gbrPath = `brushes/${slug}.gbr`;
    const kppBytes = kpp.data as Uint8Array;
    const gbrBytes = gbr.data as Uint8Array;

    resourceZipEntries.push(
      { name: kppPath, data: kppBytes },
      { name: gbrPath, data: gbrBytes },
    );

    manifestEntries.push(
      `  <manifest:file-entry manifest:media-type="paintoppresets" manifest:full-path="${kppPath}" manifest:md5sum="${bytesToHex(md5(kppBytes))}"/>`,
      `  <manifest:file-entry manifest:media-type="brushes" manifest:full-path="${gbrPath}" manifest:md5sum="${bytesToHex(md5(gbrBytes))}"/>`,
    );
  }

  const manifestXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">',
    ...manifestEntries,
    '</manifest:manifest>',
    '',
  ].join('\n');

  const metaXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<meta:meta xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `  <meta:generator>Gurat 3D Brush Studio</meta:generator>`,
    `  <dc:title>${escapeXmlText(resolvedPackName)}</dc:title>`,
    `  <dc:description>Exported ${brushes.length} brush preset(s) from Gurat</dc:description>`,
    `  <meta:bundle-version>1</meta:bundle-version>`,
    '</meta:meta>',
    '',
  ].join('\n');

  const previewBrush = brushes[0];
  const previewPng = previewBrush
    ? synthesizeStrokeThumbnailPngBytes(previewBrush, 256, 128)
    : encodeRgbaPngWithTextChunks(64, 64, new Uint8Array(64 * 64 * 4));

  const entries: ZipWriteEntry[] = [
    { name: 'mimetype', data: KRITA_BUNDLE_MIME },
    { name: 'META-INF/manifest.xml', data: manifestXml },
    { name: 'meta.xml', data: metaXml },
    ...resourceZipEntries,
    { name: 'preview.png', data: previewPng },
  ];

  return {
    format: 'krita-bundle',
    fileName: `${sanitizeExportSlug(resolvedPackName)}.bundle`,
    mimeType: KRITA_BUNDLE_MIME,
    data: createZipArchive(entries),
    warnings: Array.from(warningSet),
  };
}

export function exportBrushToFormat(
  brush: CustomBrushDefinition,
  format: ExternalBrushExportFormat,
): BrushExportResult {
  switch (format) {
    case 'guratbrush':
      return {
        format: 'guratbrush',
        fileName: `${sanitizeExportSlug(brush.name)}.guratbrush`,
        mimeType: 'application/json',
        data: serializeBrushFile(brush),
        warnings: [],
      };
    case 'krita-kpp':
      return exportBrushToKritaKpp(brush);
    case 'mypaint-myb':
      return exportBrushToMyPaint(brush);
    case 'gimp-gbr':
      return exportBrushToGimpGbr(brush);
    case 'png-tip':
      return exportBrushTipPng(brush);
    case 'procreate-brush':
      return exportBrushToProcreateBrush(brush);
    case 'photoshop-abr':
      return exportBrushToPhotoshopAbr(brush);
  }
}
