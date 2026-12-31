import type { CustomBrushDefinition } from '../engine/core/types';
import { isValidCustomTipDataUrl, serializeBrushFile } from './BrushSerializer';

export type ExternalBrushExportFormat =
  | 'guratbrush'
  | 'krita-kpp'
  | 'mypaint-myb'
  | 'gimp-gbr'
  | 'png-tip';

export interface BrushExportResult {
  format: ExternalBrushExportFormat;
  fileName: string;
  mimeType: string;
  data: Uint8Array | string;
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
  const angleDeg = Math.round(((brush.nibAngle ?? 0) * 180) / Math.PI);
  const safeName = escapeXmlAttr(brush.name);

  const presetXml = [
    '<!DOCTYPE Preset>',
    `<Preset name="${safeName}" paintopid="paintbrush" embedded_resources="0">`,
    ` <param name="OpacityValue">${opacity}</param>`,
    ` <param name="PressureSize">${pSize > 0.05 ? 'true' : 'false'}</param>`,
    ` <param name="PressureSizeInfluence">${pSize.toFixed(3)}</param>`,
    ` <param name="PressureOpacity">${pOpacity > 0.05 ? 'true' : 'false'}</param>`,
    ` <param name="PressureOpacityInfluence">${pOpacity.toFixed(3)}</param>`,
    ` <param name="PressureCurve">${clamp(brush.pressureCurve ?? 1.0, 0.35, 2.5).toFixed(3)}</param>`,
    ` <param name="TiltSizeInfluence">${clamp(brush.tiltSizeInfluence ?? 0, 0, 1).toFixed(3)}</param>`,
    ` <param name="Scatter/scatterAmount">${scatter}</param>`,
    ` <param name="brush_definition"><![CDATA[<Brush type="auto_brush" spacing="${spacing}" angle="${angleDeg}"><MaskGenerator radius="${(diameterPx / 2).toFixed(2)}" ratio="${brush.tubeProfile === 'oval' || brush.nibAngle !== undefined ? '0.45' : '1.0'}" type="circle" fade="${brush.grainTextureId === 'solid' ? '0.92' : '0.65'}"/></Brush>]]></param>`,
    ` <param name="gurat_grain">${escapeXmlAttr(brush.grainTextureId)}</param>`,
    '</Preset>',
  ].join('\n');

  const pngBytes = encodeRgbaPngWithTextChunks(dim, dim, rgba, [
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

  const dim = 128;
  const mask = synthesizeTipMask(brush, dim);
  const rgba = new Uint8Array(dim * dim * 4);
  for (let i = 0; i < dim * dim; i++) {
    // White shape with alpha mask (compatible with Procreate Shape.png & CSP material tips)
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = mask[i];
  }

  return {
    format: 'png-tip',
    fileName: `${sanitizeExportSlug(brush.name)}-tip.png`,
    mimeType: 'image/png',
    data: encodeRgbaPngWithTextChunks(dim, dim, rgba),
    warnings,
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
  }
}
