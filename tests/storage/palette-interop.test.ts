// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  downloadPaletteResult,
  exportPaletteToFormat,
  hexToRgb,
  importPaletteBuffer,
  importPaletteFile,
  MAX_IMPORTED_SWATCHES,
  MAX_PALETTE_FILE_BYTES,
} from '../../src/storage/PaletteInterop';
import { createZipArchive, hasZipSignature, listZipEntries } from '../../src/storage/ZipArchive';

const SAMPLE_COLORS = [
  '#e63946',
  '#f1faee',
  '#a8dadc',
  '#457b9d',
  '#1d3557',
  '#ffb703',
  '#000000',
  '#ffffff',
];

class ByteBuilder {
  private readonly chunks: Uint8Array[] = [];

  pushBytes(bytes: Uint8Array | number[]): this {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }

  pushAscii(text: string): this {
    const buf = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) buf[i] = text.charCodeAt(i);
    return this.pushBytes(buf);
  }

  pushU16BE(v: number): this {
    return this.pushBytes([(v >>> 8) & 0xff, v & 0xff]);
  }

  pushU32BE(v: number): this {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, v >>> 0, false);
    return this.pushBytes(buf);
  }

  pushF32BE(v: number): this {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setFloat32(0, v, false);
    return this.pushBytes(buf);
  }

  pushUtf16BEWithNull(text: string): this {
    const buf = new Uint8Array((text.length + 1) * 2);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      buf[i * 2] = (code >>> 8) & 0xff;
      buf[i * 2 + 1] = code & 0xff;
    }
    return this.pushBytes(buf);
  }

  toUint8Array(): Uint8Array {
    const total = this.chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of this.chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  }
}

function expectRgbWithinTolerance(actualHex: string, expectedHex: string, tolerance: number): void {
  const a = hexToRgb(actualHex);
  const b = hexToRgb(expectedHex);
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  expect(Math.abs(a!.r - b!.r)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(a!.g - b!.g)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(a!.b - b!.b)).toBeLessThanOrEqual(tolerance);
}

describe('PaletteInterop', () => {
  describe('Krita / GIMP (.gpl)', () => {
    it('roundtrips exported .gpl palette cleanly', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'Coastal Studio', 'krita-gpl');
      expect(exported.format).toBe('krita-gpl');
      expect(exported.fileName).toBe('coastal-studio.gpl');
      expect(typeof exported.data).toBe('string');
      expect(exported.data as string).toContain('GIMP Palette');
      expect(exported.data as string).toContain('Name: Coastal Studio');
      expect(exported.data as string).toContain('Columns: 8');

      const imported = await importPaletteBuffer(exported.fileName, exported.data);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('krita-gpl');
      expect(imported.paletteName).toBe('Coastal Studio');
      expect(imported.colors).toEqual(SAMPLE_COLORS);
      expect(imported.swatches.length).toBe(SAMPLE_COLORS.length);
      expect(imported.warnings).toEqual([]);
    });

    it('parses comments, tabs, CRLF, BOM, optional names, and clamps out-of-range RGB', async () => {
      const gpl = [
        '\uFEFFGIMP Palette',
        'Name: Ink & Wash',
        'Columns: 4',
        '# Comment line',
        '',
        '255\t0\t128\tMagenta Ink',
        ' -10   300   128   Clamped Teal',
        '  0   0   0',
      ].join('\r\n');

      const res = await importPaletteBuffer('ink.gpl', gpl);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.paletteName).toBe('Ink & Wash');
      expect(res.colors).toEqual(['#ff0080', '#00ff80', '#000000']);
      expect(res.swatches).toEqual([
        { hex: '#ff0080', name: 'Magenta Ink' },
        { hex: '#00ff80', name: 'Clamped Teal' },
        { hex: '#000000' },
      ]);
    });

    it('rejects .gpl missing GIMP Palette header', async () => {
      const res = await importPaletteBuffer('bad.gpl', '255 0 0 Red\n0 255 0 Green\n');
      expect(res.ok).toBe(false);
    });
  });

  describe('Procreate (.swatches)', () => {
    it('roundtrips ZIP-wrapped Procreate .swatches with null padding and HSB precision within +/-2 RGB', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'Procreate Warm', 'procreate-swatches');
      expect(exported.format).toBe('procreate-swatches');
      expect(exported.fileName).toBe('procreate-warm.swatches');
      expect(exported.data).toBeInstanceOf(Uint8Array);

      const zipBytes = exported.data as Uint8Array;
      expect(hasZipSignature(zipBytes)).toBe(true);

      const listed = listZipEntries(zipBytes);
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.entries.map((e) => e.name)).toEqual(['Swatches.json']);
      }

      const imported = await importPaletteBuffer(exported.fileName, zipBytes);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('procreate-swatches');
      expect(imported.paletteName).toBe('Procreate Warm');
      expect(imported.colors.length).toBe(SAMPLE_COLORS.length);
      expect(imported.warnings).toEqual([]);
      for (let i = 0; i < SAMPLE_COLORS.length; i++) {
        expectRgbWithinTolerance(imported.colors[i], SAMPLE_COLORS[i], 2);
      }
    });

    it('supports colorSpace 0 (HSB), colorSpace 1 (RGB), components[], null slots, and plain JSON fallback', async () => {
      const procreatePayload = {
        name: 'Mixed Space',
        swatches: [
          null,
          { hue: 0, saturation: 1, brightness: 1, alpha: 1, colorSpace: 0 }, // #ff0000
          null,
          { red: 0, green: 0.5, blue: 1, alpha: 1, colorSpace: 1 }, // #0080ff
          { components: [1 / 3, 1, 1], alpha: 1, colorSpace: 0 }, // #00ff00 (HSB)
          { components: [1, 1, 0], alpha: 1, colorSpace: 1 }, // #ffff00 (RGB)
          null,
        ],
      };

      // Test as plain JSON .swatches fallback
      const plainRes = await importPaletteBuffer(
        'mixed.swatches',
        JSON.stringify(procreatePayload),
      );
      expect(plainRes.ok).toBe(true);
      if (!plainRes.ok) return;
      expect(plainRes.format).toBe('procreate-swatches');
      expect(plainRes.paletteName).toBe('Mixed Space');
      expect(plainRes.colors).toEqual(['#ff0000', '#0080ff', '#00ff00', '#ffff00']);
      expect(plainRes.warnings).toEqual([]);

      // Also test wrapped inside a ZIP with a nested path
      const zipped = createZipArchive([
        { name: 'palette/Swatches.json', data: JSON.stringify([procreatePayload]) },
      ]);
      const zipRes = await importPaletteBuffer('nested.swatches', zipped);
      expect(zipRes.ok).toBe(true);
      if (!zipRes.ok) return;
      expect(zipRes.colors).toEqual(['#ff0000', '#0080ff', '#00ff00', '#ffff00']);
    });

    it('rejects .swatches ZIP without Swatches.json', async () => {
      const zip = createZipArchive([{ name: 'readme.txt', data: 'hello' }]);
      const res = await importPaletteBuffer('empty.swatches', zip);
      expect(res.ok).toBe(false);
    });
  });

  describe('Photoshop / Clip Studio Paint (.aco)', () => {
    it('exports both v1 and v2 sections and roundtrips exact colors with UTF-16BE names', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'CSP Copics', 'adobe-aco');
      expect(exported.format).toBe('adobe-aco');
      expect(exported.fileName).toBe('csp-copics.aco');
      expect(exported.data).toBeInstanceOf(Uint8Array);

      const bytes = exported.data as Uint8Array;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      // Verify v1 header at offset 0
      expect(view.getUint16(0, false)).toBe(1);
      expect(view.getUint16(2, false)).toBe(SAMPLE_COLORS.length);
      // Verify v2 header immediately follows v1 (4 + count * 10)
      const v2Offset = 4 + SAMPLE_COLORS.length * 10;
      expect(view.getUint16(v2Offset, false)).toBe(2);
      expect(view.getUint16(v2Offset + 2, false)).toBe(SAMPLE_COLORS.length);

      const imported = await importPaletteBuffer(exported.fileName, bytes);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('adobe-aco');
      expect(imported.colors).toEqual(SAMPLE_COLORS);
      expect(imported.swatches[0]).toEqual({ hex: '#e63946', name: '#E63946' });
      expect(imported.warnings).toEqual([]);
    });

    it('decodes ACO v1 + v2 with RGB, HSB, CMYK, Grayscale, UTF-16BE names, and warns on Lab', async () => {
      const buildAcoEntries = (b: ByteBuilder, withNames: boolean) => {
        const entries: Array<{
          space: number;
          w: number;
          x: number;
          y: number;
          z: number;
          name: string;
        }> = [
          // 0: RGB pure red
          { space: 0, w: 65535, x: 0, y: 0, z: 0, name: 'Crimson Red' },
          // 1: HSB pure green (H=1/3, S=1, B=1)
          { space: 1, w: Math.round(65535 / 3), x: 65535, y: 65535, z: 0, name: 'Emerald HSB' },
          // 2: CMYK pure cyan (0 = 100% ink, 65535 = 0% ink)
          { space: 2, w: 0, x: 65535, y: 65535, z: 65535, name: 'Cyan Ink' },
          // 2: CMYK pure black (K=0 => 100% black ink)
          { space: 2, w: 65535, x: 65535, y: 65535, z: 0, name: 'Process Black' },
          // 8: Grayscale 50% (5000 / 10000 => #808080)
          { space: 8, w: 5000, x: 0, y: 0, z: 0, name: 'Mid Gray 灰色' },
          // 7: Lab (unsupported -> skipped with warning)
          { space: 7, w: 5000, x: 0, y: 0, z: 0, name: 'Lab Sample' },
        ];

        b.pushU16BE(withNames ? 2 : 1);
        b.pushU16BE(entries.length);
        for (const e of entries) {
          b.pushU16BE(e.space).pushU16BE(e.w).pushU16BE(e.x).pushU16BE(e.y).pushU16BE(e.z);
          if (withNames) {
            b.pushU32BE(e.name.length + 1);
            b.pushUtf16BEWithNull(e.name);
          }
        }
      };

      const builder = new ByteBuilder();
      buildAcoEntries(builder, false);
      buildAcoEntries(builder, true);

      const res = await importPaletteBuffer('photoshop-set.aco', builder.toUint8Array());
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.format).toBe('adobe-aco');
      expect(res.colors).toEqual(['#ff0000', '#00ff00', '#00ffff', '#000000', '#808080']);
      expect(res.swatches).toEqual([
        { hex: '#ff0000', name: 'Crimson Red' },
        { hex: '#00ff00', name: 'Emerald HSB' },
        { hex: '#00ffff', name: 'Cyan Ink' },
        { hex: '#000000', name: 'Process Black' },
        { hex: '#808080', name: 'Mid Gray 灰色' },
      ]);
      expect(res.warnings.length).toBe(1);
      expect(res.warnings[0]).toContain('7');
    });

    it('falls back to v1 with warning if appended v2 section is truncated', async () => {
      const builder = new ByteBuilder();
      // Valid v1 with 1 RGB swatch
      builder.pushU16BE(1).pushU16BE(1);
      builder.pushU16BE(0).pushU16BE(0).pushU16BE(65535).pushU16BE(0).pushU16BE(0);
      // Truncated v2 header claiming 5 swatches
      builder.pushU16BE(2).pushU16BE(5);

      const res = await importPaletteBuffer('partial-v2.aco', builder.toUint8Array());
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.colors).toEqual(['#00ff00']);
      expect(res.warnings.some((w) => w.toLowerCase().includes('v2'))).toBe(true);
    });
  });

  describe('Adobe Swatch Exchange (.ase)', () => {
    it('roundtrips exported .ase with group name and exact RGB float32 colors', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'Illustrator Brand', 'adobe-ase');
      expect(exported.format).toBe('adobe-ase');
      expect(exported.fileName).toBe('illustrator-brand.ase');
      expect(exported.data).toBeInstanceOf(Uint8Array);

      const imported = await importPaletteBuffer(exported.fileName, exported.data);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('adobe-ase');
      expect(imported.paletteName).toBe('Illustrator Brand');
      expect(imported.colors).toEqual(SAMPLE_COLORS);
      expect(imported.swatches[0]).toEqual({ hex: '#e63946', name: '#E63946' });
      expect(imported.warnings).toEqual([]);
    });

    it('parses RGB, CMYK, GRAY, group blocks, and skips LAB with clear warning', async () => {
      const b = new ByteBuilder();
      b.pushAscii('ASEF').pushU16BE(1).pushU16BE(0).pushU32BE(6);

      // Block 1: Group start
      const groupName = 'Studio Group';
      b.pushU16BE(0xc001)
        .pushU32BE(2 + (groupName.length + 1) * 2)
        .pushU16BE(groupName.length + 1)
        .pushUtf16BEWithNull(groupName);

      // Block 2: RGB color
      const rgbName = 'Sky Blue';
      b.pushU16BE(0x0001)
        .pushU32BE(2 + (rgbName.length + 1) * 2 + 4 + 12 + 2)
        .pushU16BE(rgbName.length + 1)
        .pushUtf16BEWithNull(rgbName)
        .pushAscii('RGB ')
        .pushF32BE(0)
        .pushF32BE(0.5)
        .pushF32BE(1)
        .pushU16BE(2);

      // Block 3: CMYK pure magenta (0, 1, 0, 0)
      const cmykName = 'Magenta CMYK';
      b.pushU16BE(0x0001)
        .pushU32BE(2 + (cmykName.length + 1) * 2 + 4 + 16 + 2)
        .pushU16BE(cmykName.length + 1)
        .pushUtf16BEWithNull(cmykName)
        .pushAscii('CMYK')
        .pushF32BE(0)
        .pushF32BE(1)
        .pushF32BE(0)
        .pushF32BE(0)
        .pushU16BE(0);

      // Block 4: GRAY (0.5 => #808080)
      const grayName = 'Neutral Gray';
      b.pushU16BE(0x0001)
        .pushU32BE(2 + (grayName.length + 1) * 2 + 4 + 4 + 2)
        .pushU16BE(grayName.length + 1)
        .pushUtf16BEWithNull(grayName)
        .pushAscii('GRAY')
        .pushF32BE(0.5)
        .pushU16BE(2);

      // Block 5: LAB (skipped with warning)
      const labName = 'Ignored Lab';
      b.pushU16BE(0x0001)
        .pushU32BE(2 + (labName.length + 1) * 2 + 4 + 12 + 2)
        .pushU16BE(labName.length + 1)
        .pushUtf16BEWithNull(labName)
        .pushAscii('LAB ')
        .pushF32BE(0.5)
        .pushF32BE(0)
        .pushF32BE(0)
        .pushU16BE(1);

      // Block 6: Group end
      b.pushU16BE(0xc002).pushU32BE(0);

      const res = await importPaletteBuffer('brand.ase', b.toUint8Array());
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.paletteName).toBe('Studio Group');
      expect(res.colors).toEqual(['#0080ff', '#ff00ff', '#808080']);
      expect(res.swatches).toEqual([
        { hex: '#0080ff', name: 'Sky Blue' },
        { hex: '#ff00ff', name: 'Magenta CMYK' },
        { hex: '#808080', name: 'Neutral Gray' },
      ]);
      expect(res.warnings.length).toBe(1);
      expect(res.warnings[0]).toContain('LAB');
    });
  });

  describe('.hex / .txt and .json', () => {
    it('roundtrips .hex list (uppercase 6-digit hex lines)', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'Lospec Retro', 'hex-list');
      expect(exported.format).toBe('hex-list');
      expect(exported.fileName).toBe('lospec-retro.hex');
      expect(exported.data).toBe(
        SAMPLE_COLORS.map((c) => c.slice(1).toUpperCase()).join('\n') + '\n',
      );

      const imported = await importPaletteBuffer(exported.fileName, exported.data);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('hex-list');
      expect(imported.colors).toEqual(SAMPLE_COLORS);
    });

    it('parses Coolors / Lospec .txt with # comments, // comments, comma lists, and names', async () => {
      const txt = [
        '# Coolors Export',
        '; Another comment',
        '#FF5733 Sunset Orange // inline note',
        '33ff57',
        '#3357FF, #F3FF33',
      ].join('\n');

      const res = await importPaletteBuffer('coolors.txt', txt);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.colors).toEqual(['#ff5733', '#33ff57', '#3357ff', '#f3ff33']);
      expect(res.swatches[0]).toEqual({ hex: '#ff5733', name: 'Sunset Orange' });
    });

    it('roundtrips .json palette and supports hex array and Procreate JSON object', async () => {
      const exported = exportPaletteToFormat(SAMPLE_COLORS, 'Gurat Neon', 'json-palette');
      expect(exported.format).toBe('json-palette');
      expect(exported.fileName).toBe('gurat-neon.json');

      const imported = await importPaletteBuffer(exported.fileName, exported.data);
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      expect(imported.format).toBe('json-palette');
      expect(imported.paletteName).toBe('Gurat Neon');
      expect(imported.colors).toEqual(SAMPLE_COLORS);

      // Plain array of hex strings (including 3-digit shorthand)
      const arrayRes = await importPaletteBuffer(
        'simple.json',
        JSON.stringify(['#f00', '00ff00', '#0000FF']),
      );
      expect(arrayRes.ok).toBe(true);
      if (arrayRes.ok) {
        expect(arrayRes.colors).toEqual(['#ff0000', '#00ff00', '#0000ff']);
      }

      // Procreate JSON object stored as .json
      const procreateJsonRes = await importPaletteBuffer(
        'procreate-dump.json',
        JSON.stringify({
          name: 'From Procreate JSON',
          swatches: [{ hue: 0, saturation: 1, brightness: 1, alpha: 1, colorSpace: 0 }, null],
        }),
      );
      expect(procreateJsonRes.ok).toBe(true);
      if (procreateJsonRes.ok) {
        expect(procreateJsonRes.paletteName).toBe('From Procreate JSON');
        expect(procreateJsonRes.colors).toEqual(['#ff0000']);
      }
    });
  });

  describe('Magic-byte fallback for extensionless files', () => {
    it('detects GPL, ASE, ZIP .swatches, and JSON without file extensions', async () => {
      const gpl = exportPaletteToFormat(['#112233'], 'NoExt GPL', 'krita-gpl');
      const gplRes = await importPaletteBuffer('palette_file', gpl.data);
      expect(gplRes.ok && gplRes.format).toBe('krita-gpl');

      const ase = exportPaletteToFormat(['#445566'], 'NoExt ASE', 'adobe-ase');
      const aseRes = await importPaletteBuffer('palette_file', ase.data);
      expect(aseRes.ok && aseRes.format).toBe('adobe-ase');

      const swatches = exportPaletteToFormat(['#778899'], 'NoExt Procreate', 'procreate-swatches');
      const swRes = await importPaletteBuffer('palette_file', swatches.data);
      expect(swRes.ok && swRes.format).toBe('procreate-swatches');

      const jsonObj = await importPaletteBuffer(
        'palette_file',
        JSON.stringify({ name: 'Obj', colors: ['#abcdef'] }),
      );
      expect(jsonObj.ok && jsonObj.format).toBe('json-palette');

      const jsonArr = await importPaletteBuffer('palette_file', JSON.stringify(['#fedcba']));
      expect(jsonArr.ok && jsonArr.format).toBe('json-palette');
    });
  });

  describe('Limits, Deduplication, Corrupt / Oversized Inputs, and File / Download helpers', () => {
    it('deduplicates colors and truncates above MAX_IMPORTED_SWATCHES (256)', async () => {
      const manyHexes: string[] = [];
      for (let i = 0; i < 300; i++) {
        const hex = `#${i.toString(16).padStart(6, '0')}`;
        manyHexes.push(hex);
      }
      // Inject duplicates at the start
      manyHexes.unshift('#000000', '#000001');

      const res = await importPaletteBuffer('huge.hex', manyHexes.join('\n'));
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.colors.length).toBe(MAX_IMPORTED_SWATCHES);
      expect(new Set(res.colors).size).toBe(MAX_IMPORTED_SWATCHES);
      expect(res.warnings.some((w) => w.includes('256'))).toBe(true);
    });

    it('rejects empty and oversized files cleanly', async () => {
      const emptyBuf = await importPaletteBuffer('empty.gpl', new Uint8Array(0));
      expect(emptyBuf.ok).toBe(false);

      const oversizedBuf = await importPaletteBuffer(
        'huge.hex',
        new Uint8Array(MAX_PALETTE_FILE_BYTES + 1),
      );
      expect(oversizedBuf.ok).toBe(false);

      const emptyFile = new File([], 'empty.hex', { type: 'text/plain' });
      const emptyFileRes = await importPaletteFile(emptyFile);
      expect(emptyFileRes.ok).toBe(false);

      const hugeFile = new File(
        [new Uint8Array(MAX_PALETTE_FILE_BYTES + 16)],
        'too-big.hex',
        { type: 'text/plain' },
      );
      const hugeFileRes = await importPaletteFile(hugeFile);
      expect(hugeFileRes.ok).toBe(false);
    });

    it('rejects corrupt and truncated binary ACO, ASE, ZIP, and JSON inputs without throwing', async () => {
      // Truncated ACO claiming 1000 swatches in 6 bytes
      const badAco = new ByteBuilder().pushU16BE(1).pushU16BE(1000).pushU16BE(0).toUint8Array();
      expect((await importPaletteBuffer('corrupt.aco', badAco)).ok).toBe(false);

      // Invalid ACO version
      const badAcoVer = new ByteBuilder().pushU16BE(99).pushU16BE(1).toUint8Array();
      expect((await importPaletteBuffer('badver.aco', badAcoVer)).ok).toBe(false);

      // ASE with invalid signature
      const badAseSig = new ByteBuilder()
        .pushAscii('NOPE')
        .pushU16BE(1)
        .pushU16BE(0)
        .pushU32BE(0)
        .toUint8Array();
      expect((await importPaletteBuffer('badsig.ase', badAseSig)).ok).toBe(false);

      // ASE with absurd blockCount
      const badAseCount = new ByteBuilder()
        .pushAscii('ASEF')
        .pushU16BE(1)
        .pushU16BE(0)
        .pushU32BE(0x00ffffff)
        .toUint8Array();
      expect((await importPaletteBuffer('badcount.ase', badAseCount)).ok).toBe(false);

      // ASE with truncated block body
      const truncAse = new ByteBuilder()
        .pushAscii('ASEF')
        .pushU16BE(1)
        .pushU16BE(0)
        .pushU32BE(1)
        .pushU16BE(0x0001)
        .pushU32BE(500)
        .pushU16BE(0)
        .toUint8Array();
      expect((await importPaletteBuffer('trunc.ase', truncAse)).ok).toBe(false);

      // Corrupt ZIP signature inside .swatches
      const badZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]);
      expect((await importPaletteBuffer('corrupt.swatches', badZip)).ok).toBe(false);

      // Corrupt JSON
      expect((await importPaletteBuffer('broken.json', '{ "colors": [')).ok).toBe(false);
    });

    it('supports importPaletteFile(File) and safe downloadPaletteResult in jsdom', async () => {
      const exported = exportPaletteToFormat(['#ff00aa', '#00aaff'], 'Web Test', 'adobe-ase');
      const rawBytes = exported.data as Uint8Array;
      const copy = new Uint8Array(new ArrayBuffer(rawBytes.byteLength));
      copy.set(rawBytes);
      const file = new File([copy], exported.fileName, { type: exported.mimeType });

      const res = await importPaletteFile(file);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.colors).toEqual(['#ff00aa', '#00aaff']);
        expect(res.paletteName).toBe('Web Test');
      }

      const origCreateObjectURL = URL.createObjectURL;
      const origRevokeObjectURL = URL.revokeObjectURL;
      const createMock = vi.fn(() => 'blob:mock-palette-url');
      const revokeMock = vi.fn();
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});
      URL.createObjectURL = createMock;
      URL.revokeObjectURL = revokeMock;

      try {
        const ok = downloadPaletteResult(exported);
        expect(ok).toBe(true);
        expect(createMock).toHaveBeenCalledTimes(1);
        expect(clickSpy).toHaveBeenCalledTimes(1);

        // Returns false cleanly when URL.createObjectURL is unavailable (SSR safety)
        // @ts-expect-error simulating SSR environment without createObjectURL
        URL.createObjectURL = undefined;
        expect(downloadPaletteResult(exported)).toBe(false);
      } finally {
        clickSpy.mockRestore();
        URL.createObjectURL = origCreateObjectURL;
        URL.revokeObjectURL = origRevokeObjectURL;
      }
    });
  });
});
