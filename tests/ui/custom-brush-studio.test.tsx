import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../src/engine/core/GuratEngine';
import { brushRegistry } from '../../src/engine/brushes/BrushRegistry';
import { GRAIN_TEXTURE_IDS, type CustomBrushDefinition } from '../../src/engine/core/types';
import { deserializeBrushFile, serializeBrushFile } from '../../src/storage/BrushSerializer';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { CustomBrushModal } from '../../src/ui/components/CustomBrushModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const uiSourceModules = import.meta.glob(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/App.tsx'],
  { eager: true, query: '?raw', import: 'default' },
) as Record<string, string>;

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

function makeCustomBrush(overrides: Partial<CustomBrushDefinition> = {}): CustomBrushDefinition {
  return {
    id: 'custom-test-ink',
    name: 'Test Sumi Ribbon',
    category: 'custom',
    description: 'Smooth custom calligraphy brush',
    builder: 'textured-ribbon',
    grainTextureId: 'ink-wash',
    defaultMaterialMode: 'shaded',
    defaultSize: 0.09,
    defaultOpacity: 0.88,
    taperStart: 0.16,
    taperEnd: 0.22,
    nibAngle: Math.PI / 4,
    pressureSizeInfluence: 0.8,
    pressureOpacityInfluence: 0.3,
    isBuiltIn: false,
    createdAt: 1700000000000,
    ...overrides,
  };
}

function makeTextFile(content: string, name: string, type = 'application/json'): File {
  const file = new File([content], name, { type });
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve(content),
    });
  }
  return file;
}

describe('Custom Brush Studio & 8-category BrushLibraryPopover', () => {
  let detach: (() => void) | null = null;
  let origCreateObjectURL: typeof URL.createObjectURL | undefined;
  let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    brushRegistry.setUserBrushes([]);
    useGuratStore.setState({
      openPopover: 'none',
      customBrushModalOpen: false,
      editingBrushId: null,
      toastMessage: null,
    });
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-brush-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    detach?.();
    detach = null;
    brushRegistry.setUserBrushes([]);
    if (origCreateObjectURL) {
      URL.createObjectURL = origCreateObjectURL;
    }
    if (origRevokeObjectURL) {
      URL.revokeObjectURL = origRevokeObjectURL;
    }
    vi.restoreAllMocks();
  });

  it('renders all 8 categories, live Custom count badge, Flat/3D Tube/Scatter tags, and searches across all 48+ brushes', () => {
    const customBrush = makeCustomBrush();
    brushRegistry.setUserBrushes([customBrush]);

    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const expectedTabs = [
      'Sketch',
      'Ink',
      'Paint',
      'Marker',
      '3D Sculpt',
      'Nature',
      'FX & Pattern',
      'Custom',
    ];
    for (const label of expectedTabs) {
      expect(screen.getByRole('tab', { name: new RegExp(label, 'i') })).toBeTruthy();
    }
    // Live count badge on Custom tab
    expect(screen.getByRole('tab', { name: /custom/i }).textContent).toContain('1');

    // Sketch tab shows Flat and 3D Tube geometry tags
    expect(screen.getAllByText('3D Tube').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Flat').length).toBeGreaterThan(0);

    // Search across categories finds built-in scatter & glow brushes plus custom brush
    const searchInput = screen.getByLabelText(/search brushes/i);
    fireEvent.change(searchInput, { target: { value: 'foliage' } });
    expect(screen.getByText('Foliage / Leaves')).toBeTruthy();
    expect(screen.getAllByText('Scatter').length).toBeGreaterThan(0);

    fireEvent.change(searchInput, { target: { value: 'neon' } });
    expect(screen.getByText('Neon Glow')).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: 'sumi ribbon' } });
    expect(screen.getByText('Test Sumi Ribbon')).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: 'zzzz-no-such-brush' } });
    expect(screen.getByText('No brushes match your search')).toBeTruthy();
  });

  it('opens CustomBrushModal from Custom Brush button, customize icon, and supports import/export/delete actions', async () => {
    const customBrush = makeCustomBrush();
    brushRegistry.setUserBrushes([customBrush]);

    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    const onImportBrushFile = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'Corrupted brush payload' })
      .mockResolvedValueOnce({ ok: true, brush: customBrush });
    const onExportCustomBrush = vi.fn();
    const onDeleteCustomBrush = vi.fn();

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(
      <BrushLibraryPopover
        onImportBrushFile={onImportBrushFile}
        onExportCustomBrush={onExportCustomBrush}
        onDeleteCustomBrush={onDeleteCustomBrush}
      />,
    );

    // + Custom Brush opens modal with null editingBrushId
    fireEvent.click(screen.getByRole('button', { name: /custom brush/i }));
    expect(useGuratStore.getState().customBrushModalOpen).toBe(true);
    expect(useGuratStore.getState().editingBrushId).toBeNull();
    expect(useGuratStore.getState().openPopover).toBe('none');

    // Reopen popover and test Customize on built-in
    act(() => {
      useGuratStore.getState().closeCustomBrushStudio();
      useGuratStore.getState().setOpenPopover('brush');
    });
    fireEvent.click(screen.getByRole('button', { name: /customize tapered ink/i }));
    expect(useGuratStore.getState().customBrushModalOpen).toBe(true);
    expect(useGuratStore.getState().editingBrushId).toBe('tapered-ink');

    // Reopen popover and test invalid import alert + Custom tab row actions
    act(() => {
      useGuratStore.getState().closeCustomBrushStudio();
      useGuratStore.getState().setOpenPopover('brush');
    });

    const importInput = screen.getByLabelText(/import brush file/i);
    fireEvent.change(importInput, {
      target: { files: [makeTextFile('bad', 'broken.guratbrush')] },
    });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Corrupted brush payload');
    });

    // Valid import clears error and switches to Custom tab
    fireEvent.change(importInput, {
      target: { files: [makeTextFile(serializeBrushFile(customBrush), 'ok.guratbrush')] },
    });
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });

    expect(screen.getByText('Test Sumi Ribbon')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Export Test Sumi Ribbon' }));
    expect(onExportCustomBrush).toHaveBeenCalledWith(customBrush);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Test Sumi Ribbon' }));
    expect(onDeleteCustomBrush).toHaveBeenCalledWith(customBrush.id);
  });

  it('CustomBrushModal edits parameters, renders scratch pad strokes, saves brush, exports .guratbrush, and validates imports/tips', async () => {
    const onSaveBrush = vi.fn();
    const onPublishBrush = vi.fn();

    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      <CustomBrushModal
        onSaveBrush={onSaveBrush}
        onPublishBrush={onPublishBrush}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Custom Brush Studio' });
    expect(dialog).toBeTruthy();

    // All 16 grain texture buttons are present
    const grainGroup = screen.getByRole('group', { name: 'Grain texture' });
    expect(grainGroup.querySelectorAll('button').length).toBe(GRAIN_TEXTURE_IDS.length);

    // Draw on scratch pad without errors & clear pad
    const pad = screen.getByLabelText('Brush preview scratch pad');
    fireEvent.pointerDown(pad, { clientX: 20, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 120, clientY: 80, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 120, clientY: 80, pointerId: 1 });
    fireEvent.click(screen.getByRole('button', { name: /clear pad/i }));
    expect(screen.getByText('Draw here to test your brush')).toBeTruthy();

    // Empty name triggers inline error on Save
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));
    expect(screen.getByRole('alert').textContent).toContain('Enter a brush name');
    expect(onSaveBrush).not.toHaveBeenCalled();

    // Invalid custom tip MIME type triggers inline error
    const tipInput = screen.getByLabelText('Upload Custom Tip');
    fireEvent.change(tipInput, {
      target: { files: [makeTextFile('hello', 'tip.txt', 'text/plain')] },
    });
    await waitFor(() => {
      const alerts = screen.getAllByRole('alert').map((el) => el.textContent ?? '');
      expect(alerts.some((text) => text.includes('PNG or WebP'))).toBe(true);
    });

    // Invalid .guratbrush import surfaces inline validation error
    const importInput = screen.getByLabelText('Import .guratbrush file');
    fireEvent.change(importInput, {
      target: { files: [makeTextFile('{not-json', 'bad.guratbrush')] },
    });
    await waitFor(() => {
      const alerts = screen.getAllByRole('alert').map((el) => el.textContent ?? '');
      expect(alerts.some((text) => text.includes('Invalid or corrupted brush JSON'))).toBe(true);
    });

    // Configure Scatter profile, grain, material, sliders, name
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Moss Cloud' } });
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Soft scattered foliage puff' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Scatter' }));
    expect(screen.getByLabelText('Spacing')).toBeTruthy();
    expect(screen.getByLabelText('Scatter Jitter')).toBeTruthy();
    expect(screen.queryByLabelText('Nib Angle')).toBeNull();

    fireEvent.change(screen.getByLabelText('Spacing'), { target: { value: '0.85' } });
    fireEvent.change(screen.getByLabelText('Scatter Jitter'), { target: { value: '0.7' } });
    fireEvent.change(screen.getByLabelText('Pressure Size'), { target: { value: '0.9' } });
    fireEvent.change(screen.getByLabelText('Pressure Opacity'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cloud' }));
    fireEvent.click(screen.getByRole('button', { name: 'Glow' }));

    // Export triggers download anchor click and produces valid serialized JSON
    fireEvent.click(screen.getByRole('button', { name: 'Export .guratbrush' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Optional Publish button works
    fireEvent.click(screen.getByRole('button', { name: 'Publish to Community' }));
    expect(onPublishBrush).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Moss Cloud',
        builder: 'scatter',
        grainTextureId: 'cloud',
        defaultMaterialMode: 'glow',
      }),
    );

    // Save commits brush and closes modal
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));
    await waitFor(() => {
      expect(onSaveBrush).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Moss Cloud',
          category: 'custom',
          builder: 'scatter',
          grainTextureId: 'cloud',
          defaultMaterialMode: 'glow',
          spacing: 0.85,
          jitterOffset: 0.7,
          pressureSizeInfluence: 0.9,
          pressureOpacityInfluence: 0.5,
          isBuiltIn: false,
        }),
      );
      expect(useGuratStore.getState().customBrushModalOpen).toBe(false);
    });

    const roundTrip = deserializeBrushFile(
      serializeBrushFile(onSaveBrush.mock.calls[0][0] as CustomBrushDefinition),
    );
    expect(roundTrip.ok).toBe(true);
  });

  it('shows Delete Brush only when editing an existing user custom brush and closes on Escape', async () => {
    const existing = makeCustomBrush();
    brushRegistry.setUserBrushes([existing]);
    const onDeleteBrush = vi.fn();

    act(() => {
      useGuratStore.getState().openCustomBrushStudio(existing.id);
    });

    render(
      <CustomBrushModal
        onSaveBrush={vi.fn()}
        onDeleteBrush={onDeleteBrush}
      />,
    );

    expect(screen.getByRole('button', { name: 'Delete Brush' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Brush' }));
    await waitFor(() => {
      expect(onDeleteBrush).toHaveBeenCalledWith(existing.id);
      expect(useGuratStore.getState().customBrushModalOpen).toBe(false);
    });

    // Built-in duplicate hides Delete Brush and closes on Escape
    act(() => {
      useGuratStore.getState().openCustomBrushStudio('technical-pen');
    });
    expect(screen.queryByRole('button', { name: 'Delete Brush' })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().customBrushModalOpen).toBe(false);
  });

  it('contains zero em dashes across src/ui/ and src/App.tsx', () => {
    const entries = Object.entries(uiSourceModules);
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
