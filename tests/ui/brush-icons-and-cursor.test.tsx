// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBrushNativeDimension } from '../../src/engine/brushes/BrushDimension';
import { BRUSH_PACKS, BRUSH_PRESETS, getBrushPreset } from '../../src/engine/brushes/BrushPresets';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { BrushPreset } from '../../src/engine/core/types';
import {
  BrushCursorOverlay,
  resolveBrushCursorSpec,
} from '../../src/ui/components/BrushCursorOverlay';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { BRUSH_PACK_ICON_IDS, BrushPackIcon } from '../../src/ui/components/BrushPackIcons';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

function createMockEngine(initial: Partial<EngineSnapshot> = {}) {
  const events = new EventBus<GuratEngineEvents>();
  const base = createDefaultEngineSnapshot();
  const initialBrushId = initial.brushId ?? base.brushId;
  let snapshot: EngineSnapshot = {
    ...base,
    brushDimensionMode: getBrushNativeDimension(getBrushPreset(initialBrushId)),
    ...initial,
  };
  let pxPerUnit = 130;

  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    events.emit('snapshot', snapshot);
  };

  const engine = {
    events,
    getSnapshot: () => snapshot,
    getPixelsPerWorldUnit: vi.fn(() => pxPerUnit),
    setPixelsPerWorldUnit: (next: number) => {
      pxPerUnit = next;
      events.emit('cameraChange', [0, 0, 0, 1]);
    },
    setBrush: vi.fn((brushId: string) =>
      emitSnapshot({
        brushId,
        brushDimensionMode: getBrushNativeDimension(getBrushPreset(brushId)),
      }),
    ),
    setBrushSize: vi.fn((brushSize: number) => emitSnapshot({ brushSize })),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => emitSnapshot({ pressureEnabled })),
    setStabilization: vi.fn((stabilization: number) => emitSnapshot({ stabilization })),
    restyleSelected: vi.fn(),
  } as unknown as GuratEngine & { setPixelsPerWorldUnit: (n: number) => void };

  return { engine, events, emitSnapshot };
}

function CursorHarness({
  onNativeCursorHiddenChange,
}: {
  onNativeCursorHiddenChange?: (hidden: boolean) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={viewportRef}
      data-testid="cursor-viewport"
      style={{ width: 800, height: 600, position: 'relative' }}
    >
      <BrushCursorOverlay
        viewportRef={viewportRef}
        onNativeCursorHiddenChange={onNativeCursorHiddenChange}
      />
    </div>
  );
}

describe('Monochrome Brush Pack Tool Icons & Dynamic Brush Cursor', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      settingsOpen: false,
      customBrushModalOpen: false,
      externalImportOpen: false,
      authModalOpen: false,
      communityOpen: false,
      publishModalOpen: false,
      theme: 'light',
      handedness: 'right',
    });
  });

  afterEach(() => {
    cleanup();
    detach?.();
    detach = null;
    vi.restoreAllMocks();
  });

  it('renders 33 distinct monochrome SVG tool icons covering All Packs and every Studio Pack', () => {
    expect(BRUSH_PACK_ICON_IDS.length).toBe(33);
    for (const pack of BRUSH_PACKS) {
      expect(BRUSH_PACK_ICON_IDS).toContain(pack.id);
    }

    const markups = new Set<string>();
    for (const iconId of BRUSH_PACK_ICON_IDS) {
      const { container, unmount } = render(<BrushPackIcon packId={iconId} />);
      const svg = container.querySelector(`svg[data-pack-icon="${iconId}"]`);
      expect(svg).toBeTruthy();
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(svg?.innerHTML.length).toBeGreaterThan(20);
      markups.add(svg!.innerHTML);
      unmount();
    }
    // Every single pack icon must have a unique bespoke tool silhouette
    expect(markups.size).toBe(33);
  });

  it('renders monochrome tool icons inside BrushLibraryPopover sidebar and active header', () => {
    const mock = createMockEngine({ brushId: 'graphite-pencil' });
    detach = useGuratStore.getState().attachEngine(mock.engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const packsGroup = screen.getByRole('group', { name: 'Brush packs' });
    const icons = packsGroup.querySelectorAll('svg[data-pack-icon]');
    expect(icons.length).toBe(33);

    // Selecting Pencils & Graphite renders its tool icon beside the right pane header too
    const pencilsBtn = within(packsGroup).getByRole('button', { name: /Pencils & Graphite/i });
    fireEvent.click(pencilsBtn);
    const heading = screen.getByRole('heading', { name: 'Pencils & Graphite' });
    expect(heading.parentElement?.querySelector('svg[data-pack-icon="pencils-graphite"]')).toBeTruthy();
  });

  it('maps brush types, tube profiles, builders, eraser, and liquify to accurate cursor shapes and scales with brushSize & camera zoom', () => {
    const pencil = getBrushPreset('graphite-pencil');
    const techPen = getBrushPreset('technical-pen');
    const marker = BRUSH_PRESETS.find((b) => b.packId === 'markers-highlighters' && b.builder !== 'tube')!;
    const multiBristle = BRUSH_PRESETS.find((b) => b.builder === 'multi-bristle')!;
    const bevel = BRUSH_PRESETS.find((b) => b.builder === 'bevel-ribbon')!;
    const chain = BRUSH_PRESETS.find((b) => b.builder === 'chain-stamp')!;
    const cluster = BRUSH_PRESETS.find((b) => b.builder === 'volumetric-cluster')!;
    const starTube: BrushPreset = { ...techPen, id: 'test-star', builder: 'tube', tubeProfile: 'star' };
    const triTube: BrushPreset = { ...techPen, id: 'test-tri', builder: 'tube', tubeProfile: 'triangle' };
    const sqTube: BrushPreset = { ...techPen, id: 'test-sq', builder: 'tube', tubeProfile: 'square-bevel' };
    const leafScatter: BrushPreset = { ...techPen, id: 'test-leaf', builder: 'scatter', grainTextureId: 'leaf' };
    const sprayScatter: BrushPreset = { ...techPen, id: 'test-spray', builder: 'scatter', grainTextureId: 'spray' };

    expect(
      resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.05, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('precision-ring');
    expect(
      resolveBrushCursorSpec({ preset: marker, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('chisel-ribbon');
    expect(
      resolveBrushCursorSpec({ preset: multiBristle, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('multi-bristle');
    expect(
      resolveBrushCursorSpec({ preset: bevel, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('bevel-bar');
    expect(
      resolveBrushCursorSpec({ preset: chain, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('chain-link');
    expect(
      resolveBrushCursorSpec({ preset: cluster, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('cluster');
    expect(
      resolveBrushCursorSpec({ preset: starTube, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('star');
    expect(
      resolveBrushCursorSpec({ preset: triTube, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('triangle');
    expect(
      resolveBrushCursorSpec({ preset: sqTube, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('square-bevel');
    expect(
      resolveBrushCursorSpec({ preset: leafScatter, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('leaf-stamp');
    expect(
      resolveBrushCursorSpec({ preset: sprayScatter, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('spray-halo');

    // Eraser and Liquify tools get dedicated footprints
    expect(
      resolveBrushCursorSpec({ preset: pencil, activeTool: 'erase', brushSize: 0.1, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('eraser-circle');
    expect(
      resolveBrushCursorSpec({ preset: pencil, activeTool: 'liquify', brushSize: 0.1, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).shape,
    ).toBe('liquify-ring');

    // Non-brush tools and orbit/guide modes keep native cursor
    expect(
      resolveBrushCursorSpec({ preset: pencil, activeTool: 'select', brushSize: 0.1, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 }).visibleForTool,
    ).toBe(false);
    expect(
      resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.1, liquifyRadius: 0.4, pixelsPerWorldUnit: 130, touchOrbitMode: true }).visibleForTool,
    ).toBe(false);

    // Scales cleanly with brushSize and camera pixelsPerWorldUnit
    const small = resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.04, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 });
    const large = resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.25, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 });
    const zoomedIn = resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 260 });
    const zoomedOut = resolveBrushCursorSpec({ preset: pencil, activeTool: 'draw', brushSize: 0.08, liquifyRadius: 0.4, pixelsPerWorldUnit: 130 });
    expect(large.sizePx).toBeGreaterThan(small.sizePx);
    expect(zoomedIn.sizePx).toBeGreaterThan(zoomedOut.sizePx);
  });

  it('tracks mouse, stylus (pen with pressure), and single-finger touch while hiding on multi-touch or open popovers', () => {
    const mock = createMockEngine({
      activeTool: 'draw',
      brushId: 'graphite-pencil',
      brushSize: 0.12,
      pressureEnabled: true,
    });
    detach = useGuratStore.getState().attachEngine(mock.engine);

    const onNativeHidden = vi.fn();
    render(<CursorHarness onNativeCursorHiddenChange={onNativeHidden} />);

    const viewport = screen.getByTestId('cursor-viewport');
    const overlay = screen.getByTestId('brush-cursor-overlay');

    expect(overlay.style.opacity).toBe('0');
    expect(overlay.getAttribute('data-cursor-shape')).toBe('precision-ring');

    // 1. Mouse hover shows cursor and hides native arrow
    fireEvent.pointerMove(viewport, {
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 240,
      clientY: 180,
    });
    expect(overlay.style.opacity).toBe('1');
    expect(overlay.getAttribute('data-pointer-type')).toBe('mouse');
    expect(onNativeHidden).toHaveBeenLastCalledWith(true);

    const mouseSize = Number(overlay.getAttribute('data-cursor-size'));
    expect(mouseSize).toBeGreaterThanOrEqual(14);

    // Increasing brushSize immediately resizes live cursor
    act(() => {
      mock.emitSnapshot({ brushSize: 0.3 });
    });
    expect(Number(overlay.getAttribute('data-cursor-size'))).toBeGreaterThan(mouseSize);

    // Opening a popover restores native cursor and hides canvas overlay
    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });
    expect(overlay.style.opacity).toBe('0');
    expect(onNativeHidden).toHaveBeenLastCalledWith(false);

    act(() => {
      useGuratStore.getState().setOpenPopover('none');
    });

    // Opening external brush import modal hides overlay and restores native cursor
    act(() => {
      useGuratStore.getState().setExternalImportOpen(true);
    });
    expect(overlay.style.opacity).toBe('0');
    expect(onNativeHidden).toHaveBeenLastCalledWith(false);

    act(() => {
      useGuratStore.getState().setExternalImportOpen(false);
    });
    expect(overlay.style.opacity).toBe('1');
    expect(onNativeHidden).toHaveBeenLastCalledWith(true);

    // 2. Stylus (pen) pressure scales live footprint
    fireEvent.pointerDown(viewport, {
      pointerId: 2,
      pointerType: 'pen',
      clientX: 300,
      clientY: 220,
      buttons: 1,
      pressure: 0.95,
    });
    expect(overlay.style.opacity).toBe('1');
    expect(overlay.getAttribute('data-pointer-type')).toBe('pen');
    const highPressureSize = Number(overlay.getAttribute('data-cursor-size'));

    fireEvent.pointerMove(viewport, {
      pointerId: 2,
      pointerType: 'pen',
      clientX: 310,
      clientY: 225,
      buttons: 1,
      pressure: 0.15,
    });
    const lowPressureSize = Number(overlay.getAttribute('data-cursor-size'));
    expect(highPressureSize).toBeGreaterThan(lowPressureSize);
    fireEvent.pointerUp(viewport, { pointerId: 2, pointerType: 'pen' });
    fireEvent.pointerLeave(viewport, { pointerId: 2, pointerType: 'pen' });
    expect(overlay.style.opacity).toBe('0');

    // 3. Touch (hand/finger): shows on 1-finger down, hides on 2-finger pinch/orbit and on touch up
    fireEvent.pointerDown(viewport, {
      pointerId: 10,
      pointerType: 'touch',
      clientX: 150,
      clientY: 260,
    });
    expect(overlay.style.opacity).toBe('1');
    expect(overlay.getAttribute('data-pointer-type')).toBe('touch');

    // 2nd finger down hides brush cursor during multi-touch orbit/pinch
    fireEvent.pointerDown(viewport, {
      pointerId: 11,
      pointerType: 'touch',
      clientX: 220,
      clientY: 260,
    });
    expect(overlay.style.opacity).toBe('0');

    fireEvent.pointerUp(viewport, { pointerId: 11, pointerType: 'touch' });
    fireEvent.pointerUp(viewport, { pointerId: 10, pointerType: 'touch' });
    expect(overlay.style.opacity).toBe('0');
  });
});
