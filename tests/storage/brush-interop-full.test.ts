import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import type { CustomBrushDefinition } from '../../src/engine/core/types';
import {
  encodeRgbaPngWithTextChunks,
  exportBrushPackToAbr,
  exportBrushPackToKritaBundle,
  exportBrushPackToProcreateBrushset,
  exportBrushTipPng,
  exportBrushToFormat,
  exportBrushToGimpGbr,
  exportBrushToKritaKpp,
  exportBrushToMyPaint,
  exportBrushToPhotoshopAbr,
  exportBrushToProcreateBrush,
} from '../../src/storage/BrushExporter';
import { parseCustomBrushDefinition } from '../../src/storage/BrushSerializer';
import { importExternalBrushBuffer } from '../../src/storage/ExternalBrushImporter';
import {
  createZipArchive,
  extractZipEntry,
  listZipEntries,
} from '../../src/storage/ZipArchive';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function makeSampleBrush(overrides: Partial<CustomBrushDefinition> = {}): CustomBrushDefinition {
  return {
    id: 'custom-ink-hero',
    name: 'Sumi Ink Hero',
    category: 'custom',
    builder: 'textured-ribbon',
    grainTextureId: 'sumi',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.08,
    defaultOpacity: 0.85,
    taperStart: 0.14,
    taperEnd: 0.22,
    pressureSizeInfluence: 0.75,
    pressureOpacityInfluence: 0.3,
    pressureCurve: 0.85,
    tiltSizeInfluence: 0.35,
    spacing: 0.55,
    jitterOffset: 0.15,
    jitterScale: 0.2,
    nibAngle: 0.35,
    isBuiltIn: false,
    ...overrides,
  };
}

function makeSyntheticPng(dim: number): Uint8Array {
  const rgba = new Uint8Array(dim * dim * 4);
  const half = (dim - 1) * 0.5;
  for (let y = 0; y < dim; y++) {
    for (let x = 0; x < dim; x++) {
      const d = Math.hypot((x - half) / half, (y - half) / half);
      const alpha = Math.max(0, Math.min(255, Math.round((1 - d) * 255)));
      const off = (y * dim + x) * 4;
      rgba[off] = 255;
      rgba[off + 1] = 255;
      rgba[off + 2] = 255;
      rgba[off + 3] = alpha;
    }
  }
  return encodeRgbaPngWithTextChunks(dim, dim, rgba);
}

function buildSyntheticSutFile(options: {
  brushName?: string;
  extraMeta?: string;
  embeddedPng?: Uint8Array;
}): Uint8Array {
  const header = new Uint8Array(100);
  header.set(utf8Encoder.encode('SQLite format 3\0'), 0);
  // SQLite page size = 4096 at offset 16
  header[16] = 0x10;
  header[17] = 0x00;

  const ddl = utf8Encoder.encode(
    'CREATE TABLE Node (_PW_ID INTEGER PRIMARY KEY AUTOINCREMENT, NodeName TEXT, NodeUuid BLOB);' +
      'CREATE TABLE MaterialFile (_PW_ID INTEGER PRIMARY KEY, FileData BLOB);',
  );
  const metaChunks: Uint8Array[] = [header, ddl, new Uint8Array([0, 0, 0, 0])];

  if (options.brushName) {
    metaChunks.push(
      utf8Encoder.encode('NodeName'),
      new Uint8Array([0, 0x02, 0]),
      utf8Encoder.encode(options.brushName),
      new Uint8Array([0, 0]),
    );
  }
  if (options.extraMeta) {
    metaChunks.push(utf8Encoder.encode(options.extraMeta), new Uint8Array([0, 0]));
  }
  if (options.embeddedPng) {
    metaChunks.push(
      utf8Encoder.encode('MaterialFile'),
      new Uint8Array([0, 0, 0x01, 0x00]),
      options.embeddedPng,
      new Uint8Array([0, 0, 0, 0]),
    );
  }

  let total = 0;
  for (const c of metaChunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of metaChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

describe('Full Two-Way Brush Interoperability', () => {
  it('round-trips Procreate .brush export and re-import with plist metadata, tip, grain, thumbnail, and warnings', async () => {
    const brush = makeSampleBrush({
      id: 'prc-brush-1',
      name: 'Velvet Marker',
      builder: 'tube',
      grainTextureId: 'charcoal',
      defaultOpacity: 0.78,
      spacing: 0.62,
      taperStart: 0.15,
      taperEnd: 0.25,
      shaderFx: 'shimmer',
    });

    const exported = exportBrushToProcreateBrush(brush);
    expect(exported.format).toBe('procreate-brush');
    expect(exported.fileName).toBe('velvet-marker.brush');
    expect(exported.mimeType).toBe('application/zip');
    expect(exported.warnings.length).toBeGreaterThan(0);
    for (const w of exported.warnings) {
      expect(w).not.toContain('\u2014');
    }

    const viaSwitch = exportBrushToFormat(brush, 'procreate-brush');
    expect(viaSwitch.fileName).toBe(exported.fileName);

    const bytes = exported.data as Uint8Array;
    const listed = listZipEntries(bytes);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const names = listed.entries.map((e) => e.name);
    expect(names).toContain('Brush.archive');
    expect(names).toContain('Shape.png');
    expect(names).toContain('Grain.png');
    expect(names).toContain('QuickLook/Thumbnail.png');

    const archiveEntry = listed.entries.find((e) => e.name === 'Brush.archive')!;
    const archiveBytes = await extractZipEntry(bytes, archiveEntry);
    expect(archiveBytes).not.toBeNull();
    const archiveText = utf8Decoder.decode(archiveBytes!);
    expect(archiveText).toContain('<plist version="1.0">');
    for (const key of [
      'name',
      'paintSize',
      'paintOpacity',
      'plotSpacing',
      'plotJitter',
      'dynamicsJitterSize',
      'dynamicsJitterOpacity',
      'shapeOrientation',
      'taperStartLength',
      'taperEndLength',
      'shapeCount',
      'grainScale',
      'maxSize',
      'minSize',
      'maxOpacity',
      'minOpacity',
    ]) {
      expect(archiveText).toContain(`<key>${key}</key>`);
    }

    const imported = await importExternalBrushBuffer(exported.fileName, toArrayBuffer(bytes));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('procreate-brush');
    expect(imported.candidates).toHaveLength(1);

    const cand = imported.candidates[0];
    expect(cand.name).toBe('Velvet Marker');
    expect(cand.tipDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(cand.baseDefinition.defaultOpacity).toBeCloseTo(0.78, 2);
    expect(cand.baseDefinition.spacing).toBeCloseTo(0.62, 2);
    expect(cand.baseDefinition.taperStart).toBeCloseTo(0.15, 2);
    expect(cand.baseDefinition.taperEnd).toBeCloseTo(0.25, 2);
    expect(parseCustomBrushDefinition(cand.baseDefinition).ok).toBe(true);
  });

  it('round-trips Procreate .brushset multi-brush pack export and re-import in exact plist order', async () => {
    const brushes: CustomBrushDefinition[] = [
      makeSampleBrush({ id: 'set-1', name: 'Soft Graphite', defaultOpacity: 0.72, spacing: 0.4 }),
      makeSampleBrush({ id: 'set-2', name: 'Dry Sumi', defaultOpacity: 0.92, spacing: 0.65 }),
      makeSampleBrush({ id: 'set-3', name: 'Cloud Mist', defaultOpacity: 0.54, spacing: 0.85 }),
    ];

    const pack = exportBrushPackToProcreateBrushset(brushes, 'Studio Sketch Set');
    expect(pack.format).toBe('procreate-brushset');
    expect(pack.fileName).toBe('studio-sketch-set.brushset');
    expect(pack.mimeType).toBe('application/zip');
    expect(pack.warnings.length).toBeGreaterThan(0);

    const listed = listZipEntries(pack.data);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.entries.some((e) => e.name === 'brushset.plist')).toBe(true);
    }

    const imported = await importExternalBrushBuffer(pack.fileName, toArrayBuffer(pack.data));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('procreate-brushset');
    expect(imported.candidates).toHaveLength(3);
    expect(imported.candidates.map((c) => c.name)).toEqual([
      'Soft Graphite',
      'Dry Sumi',
      'Cloud Mist',
    ]);
    expect(imported.candidates[0].baseDefinition.defaultOpacity).toBeCloseTo(0.72, 2);
    expect(imported.candidates[1].baseDefinition.spacing).toBeCloseTo(0.65, 2);
    expect(imported.candidates[2].baseDefinition.defaultOpacity).toBeCloseTo(0.54, 2);
    for (const c of imported.candidates) {
      expect(c.tipDataUrl).toMatch(/^data:image\/png;base64,/);
    }
  });

  it('round-trips Photoshop / Clip Studio Paint .abr v6.2 single and multi-brush pack exports', async () => {
    const brushA = makeSampleBrush({ id: 'abr-1', name: 'Manga G-Pen', spacing: 0.48 });
    const brushB = makeSampleBrush({
      id: 'abr-2',
      name: 'Flat Oil Bristle',
      builder: 'multi-bristle',
      bristleCount: 7,
      spacing: 0.72,
    });

    const single = exportBrushToPhotoshopAbr(brushA);
    expect(single.format).toBe('photoshop-abr');
    expect(single.fileName).toBe('manga-g-pen.abr');
    expect(single.mimeType).toBe('application/octet-stream');
    expect(single.warnings.length).toBeGreaterThan(0);

    const singleBytes = single.data as Uint8Array;
    const view = new DataView(singleBytes.buffer, singleBytes.byteOffset, singleBytes.byteLength);
    expect(view.getUint16(0, false)).toBe(6);
    expect(view.getUint16(2, false)).toBe(2);
    expect(utf8Decoder.decode(singleBytes.subarray(4, 12))).toBe('8BIMsamp');

    const viaSwitch = exportBrushToFormat(brushA, 'photoshop-abr');
    expect(viaSwitch.fileName).toBe('manga-g-pen.abr');

    const singleImported = await importExternalBrushBuffer(
      single.fileName,
      toArrayBuffer(singleBytes),
    );
    expect(singleImported.ok).toBe(true);
    if (!singleImported.ok) return;
    expect(singleImported.format).toBe('photoshop-abr');
    expect(singleImported.candidates).toHaveLength(1);
    expect(singleImported.candidates[0].name).toBe('Manga G-Pen');
    expect(singleImported.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(singleImported.candidates[0].baseDefinition.spacing).toBeCloseTo(0.48, 2);

    const pack = exportBrushPackToAbr([brushA, brushB], 'CSP Ink Pack');
    expect(pack.fileName).toBe('csp-ink-pack.abr');
    const packImported = await importExternalBrushBuffer(pack.fileName, toArrayBuffer(pack.data));
    expect(packImported.ok).toBe(true);
    if (!packImported.ok) return;
    expect(packImported.format).toBe('photoshop-abr');
    expect(packImported.candidates).toHaveLength(2);
    expect(packImported.candidates.map((c) => c.name)).toEqual([
      'Manga G-Pen',
      'Flat Oil Bristle',
    ]);
    expect(packImported.candidates[0].baseDefinition.spacing).toBeCloseTo(0.48, 2);
    expect(packImported.candidates[1].baseDefinition.spacing).toBeCloseTo(0.72, 2);
    for (const c of packImported.candidates) {
      expect(c.tipDataUrl).toMatch(/^data:image\/png;base64,/);
    }
  });

  it('round-trips Krita .bundle multi-brush export and rejects corrupted or empty bundles', async () => {
    const brushes: CustomBrushDefinition[] = [
      makeSampleBrush({ id: 'kb-1', name: 'Charcoal Stick', grainTextureId: 'charcoal', defaultOpacity: 0.8 }),
      makeSampleBrush({ id: 'kb-2', name: 'Wash Watercolor', grainTextureId: 'watercolor', defaultOpacity: 0.65 }),
      makeSampleBrush({ id: 'kb-3', name: 'Fine Liner', grainTextureId: 'solid', defaultOpacity: 0.95 }),
    ];

    const bundle = exportBrushPackToKritaBundle(brushes, 'Gurat Krita Pack');
    expect(bundle.format).toBe('krita-bundle');
    expect(bundle.fileName).toBe('gurat-krita-pack.bundle');
    expect(bundle.mimeType).toBe('application/x-krita-resourcebundle');

    const listed = listZipEntries(bundle.data);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.entries[0].name).toBe('mimetype');
      const mimeBytes = await extractZipEntry(bundle.data, listed.entries[0]);
      expect(utf8Decoder.decode(mimeBytes!)).toBe('application/x-krita-resourcebundle');
      const manifestEntry = listed.entries.find((entry) => entry.name === 'META-INF/manifest.xml')!;
      const manifest = utf8Decoder.decode((await extractZipEntry(bundle.data, manifestEntry))!);
      expect(manifest).toContain('manifest:media-type="application/x-krita-resourcebundle" manifest:full-path="/"');
      for (const entry of listed.entries.filter(({ name }) => /\.(kpp|gbr)$/.test(name))) {
        const bytes = (await extractZipEntry(bundle.data, entry))!;
        const checksum = bytesToHex(md5(bytes));
        expect(manifest).toContain(`manifest:full-path="${entry.name}" manifest:md5sum="${checksum}"`);
      }
      expect(listed.entries.some((e) => e.name === 'meta.xml')).toBe(true);
      expect(listed.entries.some((e) => e.name === 'preview.png')).toBe(true);
    }

    // Re-import via .bundle extension (all 3 .kpp presets extracted without duplicating matching .gbr)
    const imported = await importExternalBrushBuffer(bundle.fileName, toArrayBuffer(bundle.data));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('krita-bundle');
    expect(imported.candidates).toHaveLength(3);
    expect(imported.candidates.map((c) => c.name).sort()).toEqual([
      'Charcoal Stick',
      'Fine Liner',
      'Wash Watercolor',
    ]);
    for (const c of imported.candidates) {
      expect(c.sourceFormat).toBe('krita-bundle');
      expect(c.tempId.startsWith('ext-bun-')).toBe(true);
    }

    // Magic-byte fallback without extension detects Krita bundle before Procreate fallback
    const magicImported = await importExternalBrushBuffer(
      'mystery-archive',
      toArrayBuffer(bundle.data),
    );
    expect(magicImported.ok).toBe(true);
    if (magicImported.ok) {
      expect(magicImported.format).toBe('krita-bundle');
      expect(magicImported.candidates).toHaveLength(3);
    }

    // Bundle containing an extra standalone .gbr not covered by a .kpp also imports the .gbr
    const extraGbr = exportBrushToGimpGbr(makeSampleBrush({ id: 'solo-gbr', name: 'Leaf Stamp' }));
    const mixedZip = createZipArchive([
      { name: 'mimetype', data: 'application/x-krita-bundle' },
      { name: 'brushes/leaf-stamp.gbr', data: extraGbr.data as Uint8Array },
    ]);
    const gbrOnlyBundle = await importExternalBrushBuffer('tips.bundle', toArrayBuffer(mixedZip));
    expect(gbrOnlyBundle.ok).toBe(true);
    if (gbrOnlyBundle.ok) {
      expect(gbrOnlyBundle.format).toBe('krita-bundle');
      expect(gbrOnlyBundle.candidates).toHaveLength(1);
      expect(gbrOnlyBundle.candidates[0].name).toBe('Leaf Stamp');
      expect(gbrOnlyBundle.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);
    }

    // Corrupt non-ZIP .bundle is rejected
    const corrupt = await importExternalBrushBuffer(
      'broken.bundle',
      toArrayBuffer(utf8Encoder.encode('not a zip file')),
    );
    expect(corrupt.ok).toBe(false);

    // Empty ZIP .bundle is rejected
    const emptyZip = createZipArchive([{ name: 'mimetype', data: 'application/x-krita-bundle' }]);
    const emptyRes = await importExternalBrushBuffer('empty.bundle', toArrayBuffer(emptyZip));
    expect(emptyRes.ok).toBe(false);
  });

  it('imports synthetic Clip Studio Paint .sut SQLite 3 files with embedded PNG tips and rejects corrupt .sut files', async () => {
    const tipPng = makeSyntheticPng(32);
    const sutBytes = buildSyntheticSutFile({
      brushName: 'Rough Charcoal Pencil',
      extraMeta: 'SubTool charcoal sketch grain',
      embeddedPng: tipPng,
    });

    const res = await importExternalBrushBuffer('my-tool.sut', toArrayBuffer(sutBytes));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe('csp-sut');
    expect(res.candidates).toHaveLength(1);
    const cand = res.candidates[0];
    expect(cand.name).toBe('Rough Charcoal Pencil');
    expect(cand.sourceFormat).toBe('csp-sut');
    expect(cand.tempId.startsWith('ext-sut-')).toBe(true);
    expect(cand.baseDefinition.grainTextureId).toBe('pencil');
    expect(cand.tipDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(res.warnings).toContain(
      'Clip Studio Paint .sut imported via safe metadata and embedded tip scan. Proprietary C2F compressed textures or advanced CSP sub-tool curves may need fine-tuning in Brush Studio.',
    );

    // Magic-byte fallback detects SQLite 3 .sut without extension
    const spraySut = buildSyntheticSutFile({
      brushName: 'Ink Spray Scatter',
      embeddedPng: tipPng,
    });
    const magicRes = await importExternalBrushBuffer('extensionless-subtool', toArrayBuffer(spraySut));
    expect(magicRes.ok).toBe(true);
    if (magicRes.ok) {
      expect(magicRes.format).toBe('csp-sut');
      expect(magicRes.candidates[0].baseDefinition.builder).toBe('scatter');
    }

    // Non-SQLite .sut rejected cleanly
    const badMagic = await importExternalBrushBuffer(
      'corrupt.sut',
      toArrayBuffer(new Uint8Array(256).fill(0x41)),
    );
    expect(badMagic.ok).toBe(false);

    // Truncated SQLite header (<100 bytes) rejected cleanly
    const truncated = new Uint8Array(40);
    truncated.set(utf8Encoder.encode('SQLite format 3\0'), 0);
    const truncRes = await importExternalBrushBuffer('tiny.sut', toArrayBuffer(truncated));
    expect(truncRes.ok).toBe(false);
  });

  it('imports standalone .png brush tips and rejects corrupted .png files', async () => {
    const brush = makeSampleBrush({ id: 'png-src', name: 'Soft Stamp' });
    const exportedPng = exportBrushTipPng(brush);
    const pngBytes = exportedPng.data as Uint8Array;

    const imported = await importExternalBrushBuffer('soft-stamp.png', toArrayBuffer(pngBytes));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('png-tip');
    expect(imported.candidates).toHaveLength(1);
    expect(imported.candidates[0].name).toBe('soft-stamp');
    expect(imported.candidates[0].tempId.startsWith('ext-png-')).toBe(true);
    expect(imported.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);

    const invalidPng = await importExternalBrushBuffer(
      'not-a-png.png',
      toArrayBuffer(utf8Encoder.encode('plain text not png')),
    );
    expect(invalidPng.ok).toBe(false);
  });

  it('preserves existing Krita .kpp, GIMP .gbr, and MyPaint .myb export and re-import compatibility', async () => {
    const brush = makeSampleBrush({
      id: 'legacy-check',
      name: 'Classic Ink',
      grainTextureId: 'sumi',
      defaultOpacity: 0.9,
      spacing: 0.45,
      nibAngle: 0.75,
    });

    const kpp = exportBrushToKritaKpp(brush);
    const presetText = utf8Decoder.decode(kpp.data as Uint8Array);
    expect(presetText).toContain('tEXtversion\0' + '5.0');
    expect(presetText).toContain('<MaskGenerator id="default" type="circle" diameter=');
    const kppImported = await importExternalBrushBuffer(
      kpp.fileName,
      toArrayBuffer(kpp.data as Uint8Array),
    );
    expect(kppImported.ok).toBe(true);
    if (kppImported.ok) {
      expect(kppImported.format).toBe('krita-kpp');
      expect(kppImported.candidates[0].name).toBe('Classic Ink');
      expect(kppImported.candidates[0].baseDefinition.defaultOpacity).toBeCloseTo(0.9, 2);
      expect(kppImported.candidates[0].baseDefinition.nibAngle).toBeCloseTo(0.75, 4);
    }

    const gbr = exportBrushToGimpGbr(brush);
    const gbrImported = await importExternalBrushBuffer(
      gbr.fileName,
      toArrayBuffer(gbr.data as Uint8Array),
    );
    expect(gbrImported.ok).toBe(true);
    if (gbrImported.ok) {
      expect(gbrImported.format).toBe('gimp-gbr');
      expect(gbrImported.candidates[0].name).toBe('Classic Ink');
      expect(gbrImported.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);
    }

    const myb = exportBrushToMyPaint(brush);
    const mybImported = await importExternalBrushBuffer(
      myb.fileName,
      toArrayBuffer(utf8Encoder.encode(myb.data as string)),
    );
    expect(mybImported.ok).toBe(true);
    if (mybImported.ok) {
      expect(mybImported.format).toBe('mypaint');
      expect(mybImported.candidates[0].baseDefinition.defaultOpacity).toBeCloseTo(0.9, 2);
    }
  });
});
