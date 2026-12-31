import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRUSH_PACKS, BRUSH_PRESETS } from '../../src/engine/brushes/BrushPresets';
import { BRUSH_PREFS_STORAGE_KEY, brushRegistry } from '../../src/engine/brushes/BrushRegistry';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../src/engine/core/GuratEngine';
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
    setBrush: vi.fn((brushId: string) => {
      brushRegistry.recordRecent(brushId);
      emitSnapshot({ brushId });
    }),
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

function clearFavorites() {
  for (const id of brushRegistry.getFavorites()) {
    brushRegistry.toggleFavorite(id);
  }
}

describe('Pro Studio 640+ BrushLibraryPopover & CustomBrushModal v2', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    try {
      localStorage.removeItem(BRUSH_PREFS_STORAGE_KEY);
    } catch {
      // ignore storage unavailability in test env
    }
    clearFavorites();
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
    clearFavorites();
    brushRegistry.setUserBrushes([]);
    vi.restoreAllMocks();
  });

  it('displays 1280+ presets count, all 32 Studio Packs, and paginates All with Load more', () => {
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(1280);
    expect(BRUSH_PACKS.length).toBe(32);

    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const library = screen.getByRole('region', { name: 'Brush Library' });
    expect(library.textContent).toContain(`${BRUSH_PRESETS.length}+`);
    expect(library.textContent).toContain(`${BRUSH_PRESETS.length} presets (0 custom)`);

    // All 32 Studio Pack pills plus "All Packs" are present
    const packsGroup = screen.getByRole('group', { name: 'Brush packs' });
    const packButtons = within(packsGroup).getAllByRole('button');
    expect(packButtons.length).toBe(33);
    for (const pack of BRUSH_PACKS) {
      expect(within(packsGroup).getByRole('button', { name: new RegExp(pack.name, 'i') })).toBeTruthy();
    }

    // Switch to All view: progressive windowing caps rendered rows at 48
    fireEvent.click(screen.getByRole('tab', { name: /^all$/i }));
    const favButtonsPage1 = screen.getAllByRole('button', { name: /^Favorite / });
    expect(favButtonsPage1.length).toBe(48);

    const loadMoreBtn = screen.getByRole('button', {
      name: new RegExp(`Load more \\(showing 48 of ${BRUSH_PRESETS.length}\\)`),
    });
    expect(loadMoreBtn).toBeTruthy();

    fireEvent.click(loadMoreBtn);
    expect(screen.getAllByRole('button', { name: /^Favorite / }).length).toBe(96);
    expect(
      screen.getByRole('button', {
        name: new RegExp(`Load more \\(showing 96 of ${BRUSH_PRESETS.length}\\)`),
      }),
    ).toBeTruthy();

    // Filtering by pack narrows results and resets pagination window
    const chainsPack = BRUSH_PACKS.find((p) => p.id === 'chains-fabrics')!;
    fireEvent.click(within(packsGroup).getByRole('button', { name: new RegExp(chainsPack.name, 'i') }));
    const expectedChainCount = brushRegistry.getBrushesByPack('chains-fabrics').length;
    expect(screen.getAllByRole('button', { name: /^Favorite / }).length).toBe(
      Math.min(48, expectedChainCount),
    );
  });

  it('filters by Builder Tag chips (Multi-Bristle, Bevel, Chain, Cluster) and searches across 640+ brushes', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const builderGroup = screen.getByRole('group', { name: 'Filter by brush builder' });

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Multi-Bristle' }));
    expect(screen.getAllByText('Bristle').length).toBeGreaterThan(0);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Bevel' }));
    expect(screen.getAllByText('Bevel').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Chain' }));
    expect(screen.getAllByText('Chain').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Cluster' }));
    expect(screen.getAllByText('Cluster').length).toBeGreaterThan(1);

    // Search resets pagination and finds brushes across packs
    fireEvent.click(within(builderGroup).getByRole('button', { name: 'All' }));
    const searchInput = screen.getByLabelText('Search brushes');
    fireEvent.change(searchInput, { target: { value: 'chain' } });
    expect(screen.getAllByRole('button', { name: /^Favorite / }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /^Favorite / }).length).toBeLessThanOrEqual(48);
  });

  it('toggles Favorites star buttons, updates Favorites tab count, and tracks Recent selections', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const favTechPen = screen.getByRole('button', { name: 'Favorite Technical Pen' });
    expect(favTechPen.getAttribute('aria-pressed')).toBe('false');
    expect(favTechPen.className).toContain('h-10');
    expect(favTechPen.className).toContain('w-10');

    fireEvent.click(favTechPen);
    expect(favTechPen.getAttribute('aria-pressed')).toBe('true');
    expect(brushRegistry.isFavorite('technical-pen')).toBe(true);

    const favTab = screen.getByRole('tab', { name: /favorites/i });
    expect(favTab.textContent).toContain('1');

    // Select a brush to populate Recent
    fireEvent.click(screen.getByRole('button', { name: /^Tapered Ink/i }));
    expect(engine.setBrush).toHaveBeenCalledWith('tapered-ink');

    // Switch to Favorites tab and confirm pinned brush appears
    fireEvent.click(favTab);
    expect(screen.getAllByRole('button', { name: /^Favorite / }).length).toBe(1);
    expect(screen.getByText('Technical Pen')).toBeTruthy();

    // Unfavorite from Favorites tab shows empty state
    fireEvent.click(screen.getByRole('button', { name: 'Favorite Technical Pen' }));
    expect(screen.getByText('No favorite brushes yet')).toBeTruthy();

    // Switch to Recent tab and confirm Tapered Ink appears
    fireEvent.click(screen.getByRole('tab', { name: /recent/i }));
    expect(screen.getByText('Tapered Ink')).toBeTruthy();
  });

  it('CustomBrushModal v2 supports all 8 builders, 6 tube profiles, 40-grain filter, synthesis sliders, color dynamics, and saves cleanly', async () => {
    const onSaveBrush = vi.fn();

    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });

    render(<CustomBrushModal onSaveBrush={onSaveBrush} />);

    // All 13 geometry profile buttons exist (2 flat + 6 tube profiles + 4 new + scatter)
    const profileGroup = screen.getByRole('group', { name: 'Geometry profile' });
    for (const label of [
      'Flat Ribbon',
      'Textured Ribbon',
      '3D Round Tube',
      '3D Oval Tube',
      '3D Square Bevel',
      '3D Triangle Prism',
      '3D Star Fluted',
      '3D Flat Extrude',
      'Multi-Bristle',
      'Bevel Ribbon',
      'Chain Stamp',
      'Volumetric Cluster',
      'Scatter',
    ]) {
      expect(within(profileGroup).getByRole('button', { name: label })).toBeTruthy();
    }

    // All 60 procedural grains render by default and filter cleanly
    const grainGroup = screen.getByRole('group', { name: 'Grain texture' });
    expect(within(grainGroup).getAllByRole('button').length).toBe(60);
    expect(GRAIN_TEXTURE_IDS.length).toBe(60);

    const grainFilterInput = screen.getByLabelText('Filter grain textures');
    fireEvent.change(grainFilterInput, { target: { value: 'glitch' } });
    expect(within(grainGroup).getAllByRole('button').length).toBe(1);
    expect(within(grainGroup).getByRole('button', { name: 'Glitch' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear grain filter' }));
    expect(within(grainGroup).getAllByRole('button').length).toBe(60);

    // Contextual sliders for Bevel Ribbon, Chain Stamp, Volumetric Cluster
    fireEvent.click(within(profileGroup).getByRole('button', { name: 'Bevel Ribbon' }));
    expect(screen.getByLabelText('Bevel Depth')).toBeTruthy();

    fireEvent.click(within(profileGroup).getByRole('button', { name: 'Chain Stamp' }));
    expect(screen.getByLabelText('Chain Repeat')).toBeTruthy();

    fireEvent.click(within(profileGroup).getByRole('button', { name: 'Volumetric Cluster' }));
    expect(screen.getByLabelText('Cluster Puffs')).toBeTruthy();

    // 3D Star Fluted profile sets tubeProfile: 'star'
    fireEvent.click(within(profileGroup).getByRole('button', { name: '3D Star Fluted' }));
    expect(screen.getByText('3D Star Fluted', { selector: 'span.font-medium' })).toBeTruthy();

    // Select Multi-Bristle and configure Bristle Count & Spread + Color Dynamics + Grain
    fireEvent.click(within(profileGroup).getByRole('button', { name: 'Multi-Bristle' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Prismatic Rake' } });
    fireEvent.change(screen.getByLabelText('Bristle Count'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('Bristle Spread'), { target: { value: '1.85' } });
    fireEvent.change(screen.getByLabelText('Hue Jitter'), { target: { value: '0.25' } });
    fireEvent.change(screen.getByLabelText('Saturation Jitter'), { target: { value: '0.18' } });
    fireEvent.change(screen.getByLabelText('Lightness Jitter'), { target: { value: '0.12' } });

    // Toggle Gradient End Color on and set custom hex
    fireEvent.click(screen.getByRole('button', { name: 'Gradient End Color' }));
    fireEvent.change(screen.getByLabelText('Gradient End Color Hex'), {
      target: { value: '#FF33AA' },
    });

    fireEvent.click(within(grainGroup).getByRole('button', { name: 'Oil Bristle' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => {
      expect(onSaveBrush).toHaveBeenCalledTimes(1);
    });

    const saved = onSaveBrush.mock.calls[0][0] as CustomBrushDefinition;
    expect(saved).toMatchObject({
      name: 'Prismatic Rake',
      builder: 'multi-bristle',
      grainTextureId: 'oil-bristle',
      bristleCount: 9,
      bristleSpread: 1.85,
      hueJitter: 0.25,
      saturationJitter: 0.18,
      lightnessJitter: 0.12,
      gradientEndColor: '#ff33aa',
    });

    // Round-trip through BrushSerializer
    const parsed = deserializeBrushFile(serializeBrushFile(saved));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.brush.bristleCount).toBe(9);
      expect(parsed.brush.gradientEndColor).toBe('#ff33aa');
    }
  });

  it('saves 3D Star Fluted tube profile cleanly via onSaveBrush', async () => {
    const onSaveBrush = vi.fn();

    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });

    render(<CustomBrushModal onSaveBrush={onSaveBrush} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Star Molding' } });
    fireEvent.click(screen.getByRole('button', { name: '3D Star Fluted' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => {
      expect(onSaveBrush).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Star Molding',
          builder: 'tube',
          tubeProfile: 'star',
          tubeSides: 10,
        }),
      );
    });
  });

  it('preserves active view mode, search query, pack, and builder filter when selecting a brush and avoids duplicate recordRecent calls', () => {
    const recordRecentSpy = vi.spyOn(brushRegistry, 'recordRecent');
    const { engine } = createMockEngine({ brushId: 'technical-pen' });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    // 1. Search filter preserved on selection
    const searchInput = screen.getByLabelText('Search brushes') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'chain' } });
    const firstFav = screen.getAllByRole('button', { name: /^Favorite / })[0];
    const firstResult = firstFav.previousElementSibling as HTMLButtonElement;
    expect(firstResult).toBeTruthy();
    fireEvent.click(firstResult);
    expect(engine.setBrush).toHaveBeenCalledTimes(1);
    expect(searchInput.value).toBe('chain');
    expect(recordRecentSpy).toHaveBeenCalledTimes(1);

    // 2. Pack + Builder filter preserved on selection in All tab
    fireEvent.click(screen.getByRole('tab', { name: /^all$/i }));
    const packsGroup = screen.getByRole('group', { name: 'Brush packs' });
    const chainsPack = BRUSH_PACKS.find((p) => p.id === 'chains-fabrics')!;
    const chainsPackBtn = within(packsGroup).getByRole('button', {
      name: new RegExp(chainsPack.name, 'i'),
    });
    fireEvent.click(chainsPackBtn);
    const builderGroup = screen.getByRole('group', { name: 'Filter by brush builder' });
    const chainChip = within(builderGroup).getByRole('button', { name: 'Chain' });
    fireEvent.click(chainChip);
    const packFav = screen.getAllByRole('button', { name: /^Favorite / })[0];
    const packBrushBtn = packFav.previousElementSibling as HTMLButtonElement;
    expect(packBrushBtn).toBeTruthy();
    fireEvent.click(packBrushBtn);
    expect(engine.setBrush).toHaveBeenCalledTimes(2);
    expect(chainsPackBtn.getAttribute('aria-pressed')).toBe('true');
    expect(chainChip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('tab', { name: /^all$/i }).getAttribute('aria-selected')).toBe('true');

    // 3. Favorites tab preserved on selection
    fireEvent.click(within(builderGroup).getByRole('button', { name: 'All' }));
    brushRegistry.toggleFavorite('tapered-ink');
    fireEvent.click(screen.getByRole('tab', { name: /favorites/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Tapered Ink/i }));
    expect(engine.setBrush).toHaveBeenCalledWith('tapered-ink');
    expect(screen.getByRole('tab', { name: /favorites/i }).getAttribute('aria-selected')).toBe('true');
  });

  it('groups brushes by type with View all shortcuts and applies shrink-0 to all filter strips', () => {
    const { engine } = createMockEngine({ brushId: 'technical-pen' });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    // Every filter container must carry shrink-0 so flexbox never crushes them
    expect(screen.getByRole('tablist', { name: 'Brush views' }).className).toContain('shrink-0');
    expect(screen.getByRole('tablist', { name: 'Brush categories' }).className).toContain('shrink-0');
    expect(screen.getByRole('group', { name: 'Brush packs' }).className).toContain('shrink-0');
    expect(screen.getByRole('group', { name: 'Filter by brush builder' }).className).toContain('shrink-0');

    // In default Sketch view, brushes are grouped by Brush Type Pack with View all buttons
    const viewAllButtons = screen.getAllByRole('button', { name: /^View all \(\d+\)$/ });
    expect(viewAllButtons.length).toBeGreaterThan(0);

    // Clicking a specific pack (e.g., Pencils & Graphite) focuses into that brush type and shows its description
    const packsGroup = screen.getByRole('group', { name: 'Brush packs' });
    const pencilsPack = BRUSH_PACKS.find((p) => p.id === 'pencils-graphite')!;
    fireEvent.click(within(packsGroup).getByRole('button', { name: new RegExp(pencilsPack.name, 'i') }));

    expect(screen.getByRole('heading', { name: pencilsPack.name })).toBeTruthy();
    expect(screen.getByText(pencilsPack.description)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^View all \(\d+\)$/ })).toBeNull();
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
