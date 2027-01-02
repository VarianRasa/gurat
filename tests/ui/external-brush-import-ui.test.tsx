import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brushRegistry } from '../../src/engine/brushes/BrushRegistry';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../src/engine/core/GuratEngine';
import type { CustomBrushDefinition } from '../../src/engine/core/types';
import { serializeBrushFile } from '../../src/storage/BrushSerializer';
import type { ImportedBrushCandidate } from '../../src/storage/ExternalBrushImporter';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { ExternalBrushImportModal } from '../../src/ui/components/ExternalBrushImportModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const sourceModules = import.meta.glob(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/services/**/*.{ts,tsx}', '../../src/App.tsx'],
  { eager: true, query: '?raw', import: 'default' },
) as Record<string, string>;

const TINY_TIP_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createMockEngine(initial: Partial<EngineSnapshot> = {}) {
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...initial,
  };
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const emit = (event: string, payload: unknown) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of set) cb(payload);
  };

  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    emit('snapshot', snapshot);
  };

  const engine = {
    getSnapshot: vi.fn(() => snapshot),
    events: {
      on: vi.fn((event: string, cb: (payload: unknown) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
        return () => listeners.get(event)?.delete(cb);
      }),
    },
    setBrush: vi.fn((brushId: string) => emitSnapshot({ brushId })),
    refreshBrushes: vi.fn(() =>
      emitSnapshot({ customBrushes: brushRegistry.getUserBrushes() }),
    ),
    restyleSelected: vi.fn(),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) =>
      emitSnapshot({ pressureEnabled }),
    ),
    setStabilization: vi.fn((stabilization: number) => emitSnapshot({ stabilization })),
  } as unknown as GuratEngine;

  return { engine, emitSnapshot };
}

function makeCandidate(
  overrides: Partial<ImportedBrushCandidate> & { tempId: string; name: string },
): ImportedBrushCandidate {
  const baseDef: CustomBrushDefinition = {
    id: overrides.tempId,
    name: overrides.name,
    category: 'custom',
    builder: 'textured-ribbon',
    grainTextureId: 'solid',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.08,
    defaultOpacity: 1,
    taperStart: 0.08,
    taperEnd: 0.12,
    isBuiltIn: false,
    ...(overrides.baseDefinition ?? {}),
  };
  return {
    sourceFormat: 'procreate-brushset',
    tipDataUrl: overrides.tipDataUrl,
    warnings: overrides.warnings,
    ...overrides,
    baseDefinition: baseDef,
  };
}

function makeBinaryFile(bytes: Uint8Array, name: string, type = 'application/octet-stream'): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], name, { type });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => Promise.resolve(copy.buffer.slice(0)),
    });
  }
  return file;
}

function makeTextFile(content: string, name: string, type = 'application/json'): File {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(content);
  const file = makeBinaryFile(bytes, name, type);
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve(content),
    });
  }
  return file;
}

function buildGbrV2Fixture(name: string, width = 4, height = 4): Uint8Array {
  const nameBytes = new TextEncoder().encode(`${name}\0`);
  const headerSize = 28 + nameBytes.length;
  const pixelCount = width * height;
  const bytes = new Uint8Array(headerSize + pixelCount);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, headerSize, false);
  view.setUint32(4, 2, false); // version 2
  view.setUint32(8, width, false);
  view.setUint32(12, height, false);
  view.setUint32(16, 1, false); // 1 bpp grayscale
  bytes[20] = 0x47; // 'G'
  bytes[21] = 0x49; // 'I'
  bytes[22] = 0x4d; // 'M'
  bytes[23] = 0x50; // 'P'
  view.setUint32(24, 25, false); // spacing 25%
  bytes.set(nameBytes, 28);
  for (let i = 0; i < pixelCount; i++) {
    bytes[headerSize + i] = i % 2 === 0 ? 255 : 128;
  }
  return bytes;
}

describe('ExternalBrushImportModal & universal BrushLibraryPopover import', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    brushRegistry.setUserBrushes([]);
    useGuratStore.setState({
      openPopover: 'none',
      customBrushModalOpen: false,
      editingBrushId: null,
      toastMessage: null,
      theme: 'light',
    });
  });

  afterEach(() => {
    cleanup();
    detach?.();
    detach = null;
    brushRegistry.setUserBrushes([]);
    vi.restoreAllMocks();
  });

  it('renders format badge, tip thumbnails, fallback icon, truncation banner, and warnings', () => {
    const candidates: ImportedBrushCandidate[] = [
      makeCandidate({
        tempId: 'ext-pcs-ink-0',
        name: 'Soft Ink',
        sourceFormat: 'procreate-brushset',
        tipDataUrl: TINY_TIP_DATA_URL,
      }),
      makeCandidate({
        tempId: 'ext-pcs-char-1',
        name: 'Raw Charcoal',
        sourceFormat: 'procreate-brushset',
        baseDefinition: {
          id: 'ext-pcs-char-1',
          name: 'Raw Charcoal',
          category: 'custom',
          builder: 'textured-ribbon',
          grainTextureId: 'mypaint-charcoal',
          defaultMaterialMode: 'shaded',
          defaultSize: 0.08,
          defaultOpacity: 1,
          taperStart: 0.08,
          taperEnd: 0.12,
          isBuiltIn: false,
        },
        warnings: ['Missing Shape.png'],
      }),
    ];

    render(
      <ExternalBrushImportModal
        open
        fileName="StarterPack.brushset"
        format="procreate-brushset"
        candidates={candidates}
        warnings={['Missing Shape.png', 'Skipped oversized grain preview']}
        truncatedCount={5}
        onClose={vi.fn()}
        onConfirmImport={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Import External Brushes' });
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText('Procreate Brushset')).toBeTruthy();
    expect(within(dialog).getByText('StarterPack.brushset')).toBeTruthy();
    expect(within(dialog).getByText('2 brushes')).toBeTruthy();

    // Truncation and warnings banner
    const notice = within(dialog).getByRole('status');
    expect(notice.textContent).toContain('Showing first 2 brushes (5 additional brushes skipped)');
    expect(notice.textContent).toContain('Missing Shape.png');
    expect(notice.textContent).toContain('Skipped oversized grain preview');

    // Tip thumbnail image for bitmap candidate
    const img = within(dialog).getByAltText('Soft Ink tip preview') as HTMLImageElement;
    expect(img.src).toBe(TINY_TIP_DATA_URL);

    // Fallback monochrome SVG icon for candidate without tipDataUrl
    expect(dialog.querySelector('svg[data-pack-icon="charcoal-conte"]')).toBeTruthy();
    expect(within(dialog).getByText('MyPaint Charcoal')).toBeTruthy();
  });

  it('supports Select All, Clear, name editing, 3D Conversion Mode switching, unique ID resolution, and Escape closing', async () => {
    brushRegistry.setUserBrushes([
      {
        id: 'ext-abr-cloud-0',
        name: 'Existing Cloud',
        category: 'custom',
        builder: 'ribbon',
        grainTextureId: 'solid',
        defaultMaterialMode: 'shaded',
        defaultSize: 0.08,
        defaultOpacity: 1,
        taperStart: 0.08,
        taperEnd: 0.12,
        isBuiltIn: false,
      },
    ]);

    const candidates: ImportedBrushCandidate[] = [
      makeCandidate({
        tempId: 'ext-abr-cloud-0',
        name: 'Cloud Puff',
        sourceFormat: 'photoshop-abr',
        tipDataUrl: TINY_TIP_DATA_URL,
      }),
      makeCandidate({
        tempId: 'technical-pen', // collides with built-in ID
        name: 'Ink Tip',
        sourceFormat: 'photoshop-abr',
        tipDataUrl: TINY_TIP_DATA_URL,
      }),
    ];

    const onClose = vi.fn();
    const onConfirmImport = vi.fn();

    render(
      <ExternalBrushImportModal
        open
        fileName="Clouds.abr"
        format="photoshop-abr"
        candidates={candidates}
        warnings={[]}
        truncatedCount={0}
        onClose={onClose}
        onConfirmImport={onConfirmImport}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Import External Brushes' });
    expect(within(dialog).getByText('Photoshop ABR')).toBeTruthy();
    expect(within(dialog).getByText('2 of 2 selected')).toBeTruthy();

    // Clear disables primary CTA
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(within(dialog).getByText('0 of 2 selected')).toBeTruthy();
    const disabledImportBtn = within(dialog).getByRole('button', { name: 'Import Selected (0)' }) as HTMLButtonElement;
    expect(disabledImportBtn.disabled).toBe(true);

    // Select All re-enables CTA
    fireEvent.click(within(dialog).getByRole('button', { name: 'Select All' }));
    expect(within(dialog).getByText('2 of 2 selected')).toBeTruthy();

    // Toggle through all 4 3D conversion modes
    const modeGroup = within(dialog).getByRole('group', { name: '3D conversion mode' });
    fireEvent.click(within(modeGroup).getByRole('button', { name: /3D Tube/i }));
    fireEvent.click(within(modeGroup).getByRole('button', { name: /Scatter Stamp/i }));
    fireEvent.click(within(modeGroup).getByRole('button', { name: /Multi-Bristle/i }));

    // Edit names
    fireEvent.change(within(dialog).getByLabelText('Brush name for Cloud Puff'), {
      target: { value: 'Volumetric Cloud' },
    });
    fireEvent.change(within(dialog).getByLabelText('Brush name for Ink Tip'), {
      target: { value: 'Bristle Ink' },
    });

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Confirm import converts both brushes with multi-bristle mode & unique IDs
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import Selected (2)' }));
    await waitFor(() => {
      expect(onConfirmImport).toHaveBeenCalledTimes(1);
    });

    const imported = onConfirmImport.mock.calls[0][0] as CustomBrushDefinition[];
    expect(imported.length).toBe(2);
    expect(imported[0].name).toBe('Volumetric Cloud');
    expect(imported[0].builder).toBe('multi-bristle');
    expect(imported[0].bristleCount).toBe(6);
    expect(imported[0].id).not.toBe('ext-abr-cloud-0');
    expect(imported[1].name).toBe('Bristle Ink');
    expect(imported[1].builder).toBe('multi-bristle');
    expect(brushRegistry.hasBuiltIn(imported[1].id)).toBe(false);
    expect(imported[0].id).not.toBe(imported[1].id);
  });

  it('defaults conversion mode to scatter for scatter-dominant MyPaint candidates and blocks close while saving', () => {
    const scatterCandidate = makeCandidate({
      tempId: 'ext-myb-splat-0',
      name: 'Splatter Mist',
      sourceFormat: 'mypaint',
      baseDefinition: {
        id: 'ext-myb-splat-0',
        name: 'Splatter Mist',
        category: 'custom',
        builder: 'scatter',
        grainTextureId: 'spray',
        defaultMaterialMode: 'shaded',
        defaultSize: 0.1,
        defaultOpacity: 0.8,
        taperStart: 0.06,
        taperEnd: 0.1,
        jitterOffset: 0.9,
        isBuiltIn: false,
      },
    });

    const onClose = vi.fn();
    render(
      <ExternalBrushImportModal
        open
        fileName="splatter.myb"
        format="mypaint"
        candidates={[scatterCandidate]}
        warnings={[]}
        truncatedCount={0}
        isSaving
        error="IndexedDB quota reached"
        onClose={onClose}
        onConfirmImport={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Import External Brushes' });
    const modeGroup = within(dialog).getByRole('group', { name: '3D conversion mode' });
    expect(
      within(modeGroup).getByRole('button', { name: /Scatter Stamp/i }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(dialog).getByRole('alert').textContent).toContain('IndexedDB quota reached');
    expect(within(dialog).getByRole('button', { name: 'Importing...' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('updates BrushLibraryPopover file accept/tooltip and imports .guratbrush, .myb, and binary .gbr without corrupting bytes', async () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const input = screen.getByLabelText('Import brush file') as HTMLInputElement;
    expect(input.accept).toBe(
      '.guratbrush,.kpp,.bundle,.abr,.sut,.brush,.brushset,.gbr,.myb,.json,.png,.zip',
    );

    const importBtn = screen.getByRole('button', { name: 'Import' });
    expect(importBtn.getAttribute('title')).toContain('.guratbrush');
    expect(importBtn.getAttribute('title')).toContain('.brush/.brushset');
    expect(importBtn.getAttribute('title')).toContain('.abr');
    expect(importBtn.getAttribute('title')).toContain('.gbr');
    expect(importBtn.getAttribute('title')).toContain('.myb');

    // 1. Single .guratbrush imports immediately without opening batch preview modal
    const nativeBrush: CustomBrushDefinition = {
      id: 'custom-direct-pen',
      name: 'Direct Native Pen',
      category: 'custom',
      builder: 'tube',
      grainTextureId: 'solid',
      defaultMaterialMode: 'shaded',
      defaultSize: 0.05,
      defaultOpacity: 1,
      taperStart: 0.05,
      taperEnd: 0.1,
      isBuiltIn: false,
    };
    fireEvent.change(input, {
      target: {
        files: [makeTextFile(serializeBrushFile(nativeBrush), 'direct.guratbrush')],
      },
    });

    await waitFor(() => {
      expect(brushRegistry.getUserBrushes().some((b) => b.name === 'Direct Native Pen')).toBe(true);
    });
    expect(screen.queryByRole('dialog', { name: 'Import External Brushes' })).toBeNull();

    // 2. MyPaint .myb opens ExternalBrushImportModal and imports after confirming
    const mybContent = JSON.stringify({
      version: 3,
      parent_brush_name: 'classic/charcoal',
      settings: {
        radius_logarithmic: { base_value: 1.5 },
        opaque: { base_value: 0.85 },
        hardness: { base_value: 0.45 },
        dabs_per_basic_radius: { base_value: 3.0 },
        offset_by_random: { base_value: 0.1 },
      },
    });
    fireEvent.change(input, {
      target: {
        files: [makeTextFile(mybContent, 'rough-charcoal.myb')],
      },
    });

    const mybDialog = await screen.findByRole('dialog', { name: 'Import External Brushes' });
    expect(within(mybDialog).getByText('MyPaint MYB')).toBeTruthy();
    fireEvent.click(within(mybDialog).getByRole('button', { name: /3D Tube/i }));
    fireEvent.click(within(mybDialog).getByRole('button', { name: 'Import Selected (1)' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Import External Brushes' })).toBeNull();
      expect(
        brushRegistry.getUserBrushes().some((b) => b.name === 'rough-charcoal' && b.builder === 'tube'),
      ).toBe(true);
    });

    // 3. Binary GIMP .gbr v2 reads arrayBuffer (never file.text()) and shows rendered tip thumbnail
    const gbrFile = makeBinaryFile(buildGbrV2Fixture('Leaf Stamp', 4, 4), 'leaf-stamp.gbr');
    const textSpy = vi.spyOn(gbrFile, 'text');
    fireEvent.change(input, { target: { files: [gbrFile] } });

    const gbrDialog = await screen.findByRole('dialog', { name: 'Import External Brushes' });
    expect(textSpy).not.toHaveBeenCalled();
    expect(within(gbrDialog).getByText('GIMP GBR')).toBeTruthy();
    const previewImg = within(gbrDialog).getByAltText('Leaf Stamp tip preview') as HTMLImageElement;
    expect(previewImg.src.startsWith('data:image/png;base64,')).toBe(true);

    fireEvent.click(within(gbrDialog).getByRole('button', { name: 'Import Selected (1)' }));
    await waitFor(() => {
      expect(brushRegistry.getUserBrushes().some((b) => b.name === 'Leaf Stamp')).toBe(true);
    });
  });

  it('handles onImportBrushFile returning { ok: true, pendingBatch: true } cleanly', async () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    const onImportBrushFile = vi.fn().mockResolvedValue({ ok: true, pendingBatch: true });

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover onImportBrushFile={onImportBrushFile} />);

    const input = screen.getByLabelText('Import brush file');
    fireEvent.change(input, {
      target: { files: [makeBinaryFile(buildGbrV2Fixture('Pack Tip'), 'pack.gbr')] },
    });

    await waitFor(() => {
      expect(onImportBrushFile).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('contains zero em dashes across src/ui/, src/services/, and src/App.tsx', () => {
    const entries = Object.entries(sourceModules);
    expect(entries.length).toBeGreaterThan(10);
    const offending: string[] = [];
    for (const [path, text] of entries) {
      if (text.includes('\u2014')) {
        offending.push(path);
      }
    }
    expect(offending).toEqual([]);
  });
});
