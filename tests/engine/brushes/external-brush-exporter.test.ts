import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  downloadExternalBrushFile,
  exportBrushToGbr,
  exportBrushToKritaPresetMeta,
  exportBrushToMyb,
  getExternalBrushExportWarnings,
} from '../../../src/engine/brushes/ExternalBrushExporter';
import type { CustomBrushDefinition } from '../../../src/engine/core/types';
import { importExternalBrushBuffer } from '../../../src/storage/ExternalBrushImporter';
import { parseCustomBrushDefinition } from '../../../src/storage/BrushSerializer';
import { CustomBrushModal } from '../../../src/ui/components/CustomBrushModal';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';
import exporterSource from '../../../src/engine/brushes/ExternalBrushExporter.ts?raw';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function makeBrush(overrides: Partial<CustomBrushDefinition> = {}): CustomBrushDefinition {
  return {
    id: 'custom-export-test',
    name: 'Studio Charcoal Nib',
    category: 'custom',
    builder: 'textured-ribbon',
    grainTextureId: 'charcoal',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.08,
    defaultOpacity: 0.86,
    taperStart: 0.14,
    taperEnd: 0.2,
    nibAngle: Math.PI / 6,
    pressureSizeInfluence: 0.78,
    pressureOpacityInfluence: 0.32,
    pressureCurve: 0.8,
    tiltSizeInfluence: 0.45,
    spacing: 0.45,
    jitterScale: 0.2,
    jitterRotation: Math.PI / 4,
    jitterOffset: 0.25,
    hueJitter: 0.06,
    saturationJitter: 0.12,
    lightnessJitter: 0.08,
    isBuiltIn: false,
    createdAt: 1700000000000,
    ...overrides,
  };
}

describe('ExternalBrushExporter (.gbr, .myb, .kpp.json bidirectional export)', () => {
  let origCreateObjectURL: typeof URL.createObjectURL | undefined;
  let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-external-brush');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    useGuratStore.setState({ customBrushModalOpen: false, editingBrushId: null });
    if (origCreateObjectURL) URL.createObjectURL = origCreateObjectURL;
    if (origRevokeObjectURL) URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('exports spec-compliant GIMP/Krita .gbr v2 binary with 64x64 procedural tip and round-trips through ExternalBrushImporter', async () => {
    const brush = makeBrush({ name: 'Dry Sumi Tip', spacing: 0.42 });
    const exported = exportBrushToGbr(brush);

    expect(exported.fileName).toBe('dry-sumi-tip.gbr');
    const bytes = exported.bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const nameBytes = new TextEncoder().encode('Dry Sumi Tip');
    const expectedHeaderSize = 28 + nameBytes.length + 1;

    expect(view.getUint32(0, false)).toBe(expectedHeaderSize);
    expect(view.getUint32(4, false)).toBe(2); // version 2
    expect(view.getUint32(8, false)).toBe(64); // width
    expect(view.getUint32(12, false)).toBe(64); // height
    expect(view.getUint32(16, false)).toBe(1); // 1 bpp grayscale alpha mask
    expect(String.fromCharCode(bytes[20], bytes[21], bytes[22], bytes[23])).toBe('GIMP');
    expect(view.getUint32(24, false)).toBe(42);
    expect(bytes[28 + nameBytes.length]).toBe(0); // null-terminated UTF-8 name
    expect(bytes.length).toBe(expectedHeaderSize + 64 * 64);

    // Procedural tip stamp has non-trivial alpha coverage and responds to brush profile/grain
    const tipSlice = bytes.subarray(expectedHeaderSize);
    const nonZeroPixels = tipSlice.reduce((count, v) => count + (v > 0 ? 1 : 0), 0);
    expect(nonZeroPixels).toBeGreaterThan(200);
    expect(nonZeroPixels).toBeLessThan(64 * 64);

    const solidRound = exportBrushToGbr(
      makeBrush({
        name: 'Solid Round',
        builder: 'ribbon',
        grainTextureId: 'solid',
        nibAngle: 0,
      }),
    );
    const solidSlice = solidRound.bytes.subarray(
      new DataView(solidRound.bytes.buffer).getUint32(0, false),
    );
    let diffCount = 0;
    for (let i = 0; i < tipSlice.length; i++) {
      if (tipSlice[i] !== solidSlice[i]) diffCount++;
    }
    expect(diffCount).toBeGreaterThan(300);

    // Full round-trip through ExternalBrushImporter
    const imported = await importExternalBrushBuffer(exported.fileName, toArrayBuffer(bytes));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('gimp-gbr');
    expect(imported.candidates).toHaveLength(1);
    expect(imported.candidates[0].name).toBe('Dry Sumi Tip');
    expect(imported.candidates[0].baseDefinition.spacing).toBeCloseTo(0.42, 2);
    expect(imported.candidates[0].tipDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(parseCustomBrushDefinition(imported.candidates[0].baseDefinition).ok).toBe(true);
  });

  it('exports valid MyPaint .myb v3 JSON with dynamics and color jitter and round-trips through ExternalBrushImporter', async () => {
    const brush = makeBrush({
      name: 'Expressive Chalk',
      defaultOpacity: 0.74,
      spacing: 0.5,
      jitterOffset: 0.55,
      hueJitter: 0.1,
      saturationJitter: 0.15,
      lightnessJitter: 0.1,
    });

    const exported = exportBrushToMyb(brush);
    expect(exported.fileName).toBe('expressive-chalk.myb');

    const parsed = JSON.parse(exported.json) as {
      version: number;
      name: string;
      settings: Record<string, { base_value: number; points?: Record<string, number[][]> }>;
    };
    expect(parsed.version).toBe(3);
    expect(parsed.name).toBe('Expressive Chalk');
    expect(parsed.settings.radius_logarithmic.points?.pressure).toHaveLength(3);
    expect(parsed.settings.opaque.base_value).toBeCloseTo(0.74, 2);
    expect(parsed.settings.hardness.base_value).toBeGreaterThan(0);
    expect(parsed.settings.dabs_per_basic_radius.base_value).toBeCloseTo(4.0, 2);
    expect(parsed.settings.offset_by_random.base_value).toBeCloseTo(0.55, 2);
    expect(parsed.settings.change_color_h.base_value).toBeCloseTo(0.4, 2);
    expect(parsed.settings.change_color_s.base_value).toBeCloseTo(0.3, 2);
    expect(parsed.settings.change_color_v.base_value).toBeCloseTo(0.25, 2);

    // Round-trip through ExternalBrushImporter
    const encoded = new TextEncoder().encode(exported.json);
    const imported = await importExternalBrushBuffer(exported.fileName, toArrayBuffer(encoded));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.format).toBe('mypaint');
    expect(imported.candidates).toHaveLength(1);
    const def = imported.candidates[0].baseDefinition;
    expect(def.name).toBe('Expressive Chalk');
    expect(def.defaultOpacity).toBeCloseTo(0.74, 2);
    expect(def.spacing).toBeCloseTo(0.5, 2);
    expect(def.jitterOffset).toBeCloseTo(0.55, 2);
    expect(parseCustomBrushDefinition(def).ok).toBe(true);
  });

  it('exports Krita .kpp.json metadata manifest with honest compatibility note and never claims proprietary .sut encoding', () => {
    const brush = makeBrush({ name: 'Krita Ink Pen' });
    const exported = exportBrushToKritaPresetMeta(brush);

    expect(exported.fileName).toBe('krita-ink-pen.kpp.json');
    const manifest = JSON.parse(exported.json) as {
      schema: string;
      format: string;
      name: string;
      tipFileReference: string;
      compatibilityNote: string;
      parameters: { opacity: number; pressureCurve: number };
      lossyWarnings: string[];
    };

    expect(manifest.schema).toBe('gurat.krita-preset-meta/v1');
    expect(manifest.format).toBe('kpp-json');
    expect(manifest.name).toBe('Krita Ink Pen');
    expect(manifest.tipFileReference).toBe('krita-ink-pen.gbr');
    expect(manifest.compatibilityNote).toMatch(/\.gbr/i);
    expect(manifest.compatibilityNote).toMatch(/does not claim proprietary \.sut/i);
    expect(manifest.parameters.opacity).toBeCloseTo(0.86, 2);
    expect(manifest.parameters.pressureCurve).toBeCloseTo(0.8, 2);
    expect(manifest.lossyWarnings.length).toBeGreaterThan(0);
  });

  it('reports honest lossy conversion warnings for 3D tube, glass shader, and animated FX brushes, and zero warnings for .guratbrush', () => {
    const volumetricGlassBrush = makeBrush({
      name: 'Crystal Tube',
      builder: 'tube',
      tubeProfile: 'star',
      defaultMaterialMode: 'glass',
      shaderFx: 'glass-prism',
      gradientEndColor: '#38bdf8',
    });

    expect(getExternalBrushExportWarnings(volumetricGlassBrush, 'guratbrush')).toEqual([]);

    const mybWarnings = exportBrushToMyb(volumetricGlassBrush).warnings;
    expect(mybWarnings.some((w) => /3D tube geometry/i.test(w))).toBe(true);
    expect(mybWarnings.some((w) => /glass shader/i.test(w))).toBe(true);
    expect(mybWarnings.some((w) => /glass-prism/i.test(w))).toBe(true);
    expect(mybWarnings.some((w) => /gradient/i.test(w))).toBe(true);

    const gbrWarnings = exportBrushToGbr(volumetricGlassBrush).warnings;
    expect(gbrWarnings.some((w) => /3D tube geometry/i.test(w))).toBe(true);
    expect(gbrWarnings.some((w) => /glass shader/i.test(w))).toBe(true);
  });

  it('downloads files via downloadExternalBrushFile and surfaces inline compatibility warnings in CustomBrushModal', () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const brush = makeBrush({ name: 'Prism Tube', builder: 'tube', defaultMaterialMode: 'glass' });

    const r1 = downloadExternalBrushFile(brush, 'guratbrush');
    const r2 = downloadExternalBrushFile(brush, 'gbr');
    const r3 = downloadExternalBrushFile(brush, 'myb');
    const r4 = downloadExternalBrushFile(brush, 'kpp-json');

    expect(r1.fileName).toBe('prism-tube.guratbrush');
    expect(r1.warnings).toEqual([]);
    expect(r2.fileName).toBe('prism-tube.gbr');
    expect(r3.fileName).toBe('prism-tube.myb');
    expect(r4.fileName).toBe('prism-tube.kpp.json');
    expect(clickSpy).toHaveBeenCalledTimes(4);

    // CustomBrushModal exposes .guratbrush, .gbr, .myb, .kpp.json and shows inline compatibility notes
    useGuratStore.setState({ customBrushModalOpen: true, editingBrushId: null });
    render(createElement(CustomBrushModal, { onSaveBrush: vi.fn() }));

    const select = screen.getByLabelText('Brush export format') as HTMLSelectElement;
    expect(select.value).toBe('guratbrush');
    expect(screen.queryByRole('status', { name: 'Export compatibility notes' })).toBeNull();

    fireEvent.change(select, { target: { value: 'gbr' } });
    expect(screen.getByRole('button', { name: 'Export .gbr' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Export compatibility notes' }).textContent).toMatch(
      /\.gbr/i,
    );

    fireEvent.change(select, { target: { value: 'myb' } });
    expect(screen.getByRole('button', { name: 'Export .myb' })).toBeTruthy();

    fireEvent.change(select, { target: { value: 'kpp-json' } });
    expect(screen.getByRole('button', { name: 'Export .kpp.json' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Export compatibility notes' }).textContent).toMatch(
      /\.gbr/i,
    );

    // Zero em dashes in ExternalBrushExporter source
    expect(exporterSource.includes('\u2014')).toBe(false);
  });
});
