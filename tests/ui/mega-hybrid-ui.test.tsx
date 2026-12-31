// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRUSH_PRESETS, getBrushPreset } from '../../src/engine/brushes/BrushPresets';
import { BRUSH_PREFS_STORAGE_KEY, brushRegistry } from '../../src/engine/brushes/BrushRegistry';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import {
  GRAIN_TEXTURE_IDS,
  type BrushPreset,
  type CustomBrushDefinition,
} from '../../src/engine/core/types';
import { deserializeBrushFile, serializeBrushFile } from '../../src/storage/BrushSerializer';
import {
  BrushCursorOverlay,
  resolveBrushCursorSpec,
} from '../../src/ui/components/BrushCursorOverlay';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { CustomBrushModal, getBrushGeometryTag } from '../../src/ui/components/CustomBrushModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

import cursorOverlayRaw from '../../src/ui/components/BrushCursorOverlay.tsx?raw';
import libraryPopoverRaw from '../../src/ui/components/BrushLibraryPopover.tsx?raw';
import customBrushModalRaw from '../../src/ui/components/CustomBrushModal.tsx?raw';

function createMockEngine(initial: Partial<EngineSnapshot> = {}) {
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
    getSnapshot: vi.fn(() => snapshot),
    getPixelsPerWorldUnit: vi.fn(() => 130),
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

function CursorHarness() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={viewportRef}
      data-testid="cursor-viewport"
      style={{ width: 800, height: 600, position: 'relative' }}
    >
      <BrushCursorOverlay viewportRef={viewportRef} />
    </div>
  );
}

describe('Mega Brush Hybrid UI (Cursors, 1,280+ Library Filters, Custom Brush Studio v3)', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    try {
      localStorage.removeItem(BRUSH_PREFS_STORAGE_KEY);
    } catch {
      // ignore storage unavailability
    }
    for (const id of brushRegistry.getFavorites()) {
      brushRegistry.toggleFavorite(id);
    }
    brushRegistry.setUserBrushes([]);
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      settingsOpen: false,
      customBrushModalOpen: false,
      editingBrushId: null,
      authModalOpen: false,
      communityOpen: false,
      publishModalOpen: false,
      toastMessage: null,
      theme: 'light',
      handedness: 'right',
    });
  });

  afterEach(() => {
    cleanup();
    detach?.();
    detach = null;
    brushRegistry.setUserBrushes([]);
    vi.restoreAllMocks();
  });

  it('resolves all 4 new cursor footprints and renders data-shader-fx shimmer ring', () => {
    const base = getBrushPreset('technical-pen');
    const hull: BrushPreset = { ...base, id: 't-hull', builder: 'hull-sculpt', shaderFx: 'none' };
    const braid: BrushPreset = { ...base, id: 't-braid', builder: 'twisted-braid', shaderFx: 'none' };
    const web: BrushPreset = { ...base, id: 't-web', builder: 'harmony-web', shaderFx: 'none' };
    const molding: BrushPreset = {
      ...base,
      id: 't-molding',
      builder: 'architectural-extrude',
      shaderFx: 'none',
    };

    expect(
      resolveBrushCursorSpec({ preset: hull, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('hull-diamond');
    expect(
      resolveBrushCursorSpec({ preset: braid, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('braid-helix');
    expect(
      resolveBrushCursorSpec({ preset: web, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('harmony-web');
    expect(
      resolveBrushCursorSpec({ preset: molding, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('molding-profile');

    const animatedPreset = BRUSH_PRESETS.find((b) => b.shaderFx && b.shaderFx !== 'none')!;
    expect(animatedPreset).toBeTruthy();

    const mock = createMockEngine({ activeTool: 'draw', brushId: 'technical-pen' });
    detach = useGuratStore.getState().attachEngine(mock.engine);

    render(<CursorHarness />);
    const overlay = screen.getByTestId('brush-cursor-overlay');
    expect(overlay.getAttribute('data-shader-fx')).toBe('none');
    expect(screen.queryByTestId('brush-cursor-shader-ring')).toBeNull();

    act(() => {
      mock.emitSnapshot({ brushId: animatedPreset.id });
    });
    expect(overlay.getAttribute('data-shader-fx')).toBe(animatedPreset.shaderFx);
    expect(screen.getByTestId('brush-cursor-shader-ring')).toBeTruthy();
  });

  it('displays 1,280+ search cue, filters by Hull/Braid/Web/Molding/Animated, and shows Animated tag', () => {
    expect(BRUSH_PRESETS.length).toBeGreaterThanOrEqual(1280);
    const mock = createMockEngine();
    detach = useGuratStore.getState().attachEngine(mock.engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const library = screen.getByRole('region', { name: 'Brush Library' });
    expect(library.textContent).toContain(`${BRUSH_PRESETS.length}+`);
    expect(screen.getByPlaceholderText('Search 1,280+ brushes, pencil, fire, braid...')).toBeTruthy();

    const builderGroup = screen.getByRole('group', { name: 'Filter by brush builder' });

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Hull' }));
    expect(screen.getAllByText('Hull').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Braid' }));
    expect(screen.getAllByText('Braid').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Web' }));
    expect(screen.getAllByText('Web').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Molding' }));
    expect(screen.getAllByText('Molding').length).toBeGreaterThan(1);

    fireEvent.click(within(builderGroup).getByRole('button', { name: 'Animated' }));
    expect(screen.getAllByText('Animated').length).toBeGreaterThan(1);

    expect(getBrushGeometryTag({ builder: 'hull-sculpt' })).toBe('Hull');
    expect(getBrushGeometryTag({ builder: 'twisted-braid' })).toBe('Braid');
    expect(getBrushGeometryTag({ builder: 'harmony-web' })).toBe('Web');
    expect(getBrushGeometryTag({ builder: 'architectural-extrude' })).toBe('Molding');
  });

  it('CustomBrushModal v3 saves all 4 new builders and Animated Shader FX round-tripping through BrushSerializer', async () => {
    const onSaveBrush = vi.fn();

    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });

    const { rerender } = render(<CustomBrushModal onSaveBrush={onSaveBrush} />);

    // Confirm all 17 geometry profiles and all 60 grains render
    const profileGroup = screen.getByRole('group', { name: 'Geometry profile' });
    expect(within(profileGroup).getAllByRole('button').length).toBe(17);
    const grainGroup = screen.getByRole('group', { name: 'Grain texture' });
    expect(within(grainGroup).getAllByRole('button').length).toBe(60);
    expect(GRAIN_TEXTURE_IDS.length).toBe(60);

    // 1. Hull Sculpt + Fire Shader FX
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Facet Flame Hull' } });
    fireEvent.click(within(profileGroup).getByRole('button', { name: '3D Hull Sculpt' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Hull Style' })).getByRole('button', { name: 'Diamond' }));

    const fxGroup = screen.getByRole('group', { name: 'Animated Shader FX' });
    expect(screen.queryByLabelText('FX Speed')).toBeNull();
    fireEvent.click(within(fxGroup).getByRole('button', { name: 'Fire' }));
    fireEvent.change(screen.getByLabelText('FX Speed'), { target: { value: '2.6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => expect(onSaveBrush).toHaveBeenCalledTimes(1));
    const hullSaved = onSaveBrush.mock.calls[0][0] as CustomBrushDefinition;
    expect(hullSaved).toMatchObject({
      name: 'Facet Flame Hull',
      builder: 'hull-sculpt',
      hullStyle: 'diamond',
      shaderFx: 'fire',
      shaderSpeed: 2.6,
    });

    // 2. Twisted Braid
    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });
    rerender(<CustomBrushModal onSaveBrush={onSaveBrush} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Golden Helix' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Geometry profile' })).getByRole('button', { name: 'Twisted Braid' }));
    fireEvent.change(screen.getByLabelText('Braid Strands'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Twist Rate'), { target: { value: '3.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => expect(onSaveBrush).toHaveBeenCalledTimes(2));
    const braidSaved = onSaveBrush.mock.calls[1][0] as CustomBrushDefinition;
    expect(braidSaved).toMatchObject({
      name: 'Golden Helix',
      builder: 'twisted-braid',
      braidStrands: 4,
      braidTwistRate: 3.5,
    });

    // 3. Harmony Web
    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });
    rerender(<CustomBrushModal onSaveBrush={onSaveBrush} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Silk Sketch Web' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Geometry profile' })).getByRole('button', { name: 'Harmony Web' }));
    fireEvent.change(screen.getByLabelText('Web Density'), { target: { value: '0.8' } });
    fireEvent.change(screen.getByLabelText('Web Reach'), { target: { value: '0.95' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => expect(onSaveBrush).toHaveBeenCalledTimes(3));
    const webSaved = onSaveBrush.mock.calls[2][0] as CustomBrushDefinition;
    expect(webSaved).toMatchObject({
      name: 'Silk Sketch Web',
      builder: 'harmony-web',
      webDensity: 0.8,
      webReach: 0.95,
    });

    // 4. Arch Molding
    act(() => {
      useGuratStore.getState().openCustomBrushStudio(null);
    });
    rerender(<CustomBrushModal onSaveBrush={onSaveBrush} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Steel I-Beam' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Geometry profile' })).getByRole('button', { name: 'Arch Molding' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Molding Profile' })).getByRole('button', { name: 'I-Beam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Brush' }));

    await waitFor(() => expect(onSaveBrush).toHaveBeenCalledTimes(4));
    const moldingSaved = onSaveBrush.mock.calls[3][0] as CustomBrushDefinition;
    expect(moldingSaved).toMatchObject({
      name: 'Steel I-Beam',
      builder: 'architectural-extrude',
      moldingProfile: 'i-beam',
    });

    for (const saved of [hullSaved, braidSaved, webSaved, moldingSaved]) {
      const roundTrip = deserializeBrushFile(serializeBrushFile(saved));
      expect(roundTrip.ok).toBe(true);
      if (roundTrip.ok) {
        expect(roundTrip.brush.builder).toBe(saved.builder);
        expect(roundTrip.brush.shaderFx).toBe(saved.shaderFx);
        expect(roundTrip.brush.shaderSpeed).toBe(saved.shaderSpeed);
        expect(roundTrip.brush.hullStyle).toBe(saved.hullStyle);
        expect(roundTrip.brush.braidStrands).toBe(saved.braidStrands);
        expect(roundTrip.brush.braidTwistRate).toBe(saved.braidTwistRate);
        expect(roundTrip.brush.webDensity).toBe(saved.webDensity);
        expect(roundTrip.brush.webReach).toBe(saved.webReach);
        expect(roundTrip.brush.moldingProfile).toBe(saved.moldingProfile);
      }
    }
  });

  it('contains zero em dashes across modified UI files', () => {
    const files: Array<[string, string]> = [
      ['BrushCursorOverlay.tsx', cursorOverlayRaw],
      ['BrushLibraryPopover.tsx', libraryPopoverRaw],
      ['CustomBrushModal.tsx', customBrushModalRaw],
    ];
    for (const [name, content] of files) {
      expect(content.includes('\u2014'), `${name} should not contain em dashes`).toBe(false);
    }
  });
});
