import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { ColorMaterialPopover, SAVED_PALETTES_STORAGE_KEY } from '../../src/ui/components/ColorMaterialPopover';
import { CustomBrushModal } from '../../src/ui/components/CustomBrushModal';
import { ExportModal } from '../../src/ui/components/ExportModal';
import { TopBar } from '../../src/ui/components/TopBar';

function createMockEngine(initial?: Partial<EngineSnapshot>) {
  const events = new EventBus<GuratEngineEvents>();
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...initial,
  };
  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    events.emit('snapshot', snapshot);
  };
  const engine = {
    events,
    getSnapshot: () => snapshot,
    setMaterial: vi.fn((patch: Partial<EngineSnapshot['material']>) =>
      emitSnapshot({ material: { ...snapshot.material, ...patch } }),
    ),
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emitSnapshot({ activeTool })),
    updateEnvironment: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as GuratEngine;
  return { engine, events, emitSnapshot };
}

describe('Cross-Software Ecosystem Interoperability UI (Krita, CSP, Procreate, PSD, ORA, SVG)', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      theme: 'light',
      handedness: 'right',
      customBrushModalOpen: false,
    });
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
    vi.restoreAllMocks();
  });

  it('exposes Procreate (.brush) and CSP/Photoshop (.abr) export formats in CustomBrushModal', () => {
    const { engine } = createMockEngine();
    act(() => {
      detach = useGuratStore.getState().attachEngine(engine);
      useGuratStore.setState({ customBrushModalOpen: true });
    });

    render(<CustomBrushModal onSaveBrush={vi.fn()} />);

    const select = screen.getByLabelText('Brush export format') as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toContain('procreate-brush');
    expect(values).toContain('photoshop-abr');
    expect(values).toContain('krita-kpp');
    expect(values).toContain('gbr');
    expect(values).toContain('myb');

    fireEvent.change(select, { target: { value: 'procreate-brush' } });
    expect(screen.getByRole('button', { name: /export \.brush/i })).toBeTruthy();

    fireEvent.change(select, { target: { value: 'photoshop-abr' } });
    expect(screen.getByRole('button', { name: /export \.abr/i })).toBeTruthy();
  });

  it('imports a Krita/GIMP .gpl palette and exposes .gpl/.swatches/.aco/.ase export in ColorMaterialPopover', async () => {
    const { engine } = createMockEngine();
    act(() => {
      detach = useGuratStore.getState().attachEngine(engine);
      useGuratStore.setState({ openPopover: 'color' });
    });

    render(<ColorMaterialPopover />);

    const importInput = screen.getByLabelText('Import color palette') as HTMLInputElement;
    expect(importInput.accept).toContain('.gpl');
    expect(importInput.accept).toContain('.swatches');
    expect(importInput.accept).toContain('.aco');
    expect(importInput.accept).toContain('.ase');

    const gplText = [
      'GIMP Palette',
      'Name: Studio Anime Skin',
      'Columns: 4',
      '#',
      '255 224 189 Base',
      '235 170 140 Shadow',
    ].join('\n');
    const file = new File([gplText], 'anime-skin.gpl', { type: 'text/plain' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode(gplText).buffer,
    });

    await act(async () => {
      fireEvent.change(importInput, { target: { files: [file] } });
    });

    const stored = JSON.parse(localStorage.getItem(SAVED_PALETTES_STORAGE_KEY) ?? '[]') as string[];
    expect(stored).toContain('#ffe0bd');
    expect(stored).toContain('#ebaa8c');

    const exportSelect = screen.getByLabelText('Palette export format') as HTMLSelectElement;
    const exportFormats = Array.from(exportSelect.options).map((o) => o.value);
    expect(exportFormats).toEqual(
      expect.arrayContaining(['krita-gpl', 'procreate-swatches', 'adobe-aco', 'adobe-ase']),
    );
  });

  it('wires OpenRaster (.ora) and Vector SVG (.svg) export callbacks in ExportModal and universal import in TopBar', () => {
    const onExportOra = vi.fn();
    const onExportSvg = vi.fn();
    const onImportExternalAsset = vi.fn();

    render(
      <>
        <TopBar
          onOpenGallery={vi.fn()}
          onOpenExport={vi.fn()}
          onQuickSave={vi.fn()}
          onImportExternalAsset={onImportExternalAsset}
        />
        <ExportModal
          open
          onClose={vi.fn()}
          onExportImage={vi.fn()}
          onExportGLB={vi.fn()}
          onExportOBJ={vi.fn()}
          onExportOra={onExportOra}
          onExportSvg={onExportSvg}
          onSaveGurat={vi.fn()}
        />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /openraster \(\.ora\)/i }));
    expect(onExportOra).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /vector svg \(\.svg\)/i }));
    expect(onExportSvg).toHaveBeenCalledTimes(1);

    // Open App Menu in TopBar and click universal software import
    fireEvent.click(screen.getByRole('button', { name: 'App Menu' }));
    fireEvent.click(
      screen.getByRole('menuitem', { name: /import krita \/ csp \/ procreate \/ psd \/ svg/i }),
    );
    expect(onImportExternalAsset).toHaveBeenCalledTimes(1);
  });
});
