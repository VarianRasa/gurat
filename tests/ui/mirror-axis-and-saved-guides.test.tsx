import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { GuideData } from '../../src/engine/core/types';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';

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
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emitSnapshot({ activeTool })),
    setDefaultPlaneMode: vi.fn((defaultPlaneMode: EngineSnapshot['defaultPlaneMode']) =>
      emitSnapshot({ defaultPlaneMode }),
    ),
    startDrawGuideMode: vi.fn((isDrawingGuide: boolean) => emitSnapshot({ isDrawingGuide })),
    addPrimitiveGuide: vi.fn(),
    setActiveGuide: vi.fn((activeGuideId: string | null) => emitSnapshot({ activeGuideId })),
    setGuideLock: vi.fn((guideLock: boolean) => emitSnapshot({ guideLock })),
    setIsolateGuide: vi.fn((isolateGuide: boolean) => emitSnapshot({ isolateGuide })),
    setGuideVisible: vi.fn((id: string, visible: boolean) =>
      emitSnapshot({
        guides: snapshot.guides.map((g) => (g.id === id ? { ...g, visible } : g)),
      }),
    ),
    duplicateGuide: vi.fn(),
    deleteGuide: vi.fn(),
    selectGuideForTransform: vi.fn(),
    exportGuideAsObj: vi.fn(() => ({ name: 'Cube 1', objText: 'v 0 0 0\n' })),
    createLoftFromSelectedStrokes: vi.fn(() => true),
    revolveSelectedStroke: vi.fn(() => true),
    setGuideLoftTension: vi.fn(),
    bendGuide: vi.fn(),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) =>
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } }),
    ),
    setBrushSize: vi.fn((brushSize: number) => emitSnapshot({ brushSize })),
    setBrushOpacity: vi.fn((brushOpacity: number) => emitSnapshot({ brushOpacity })),
    setBrushDimensionMode: vi.fn(),
    setMaterialMode: vi.fn(),
    setSelectDragMode: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

function makeSampleGuide(overrides?: Partial<GuideData>): GuideData {
  return {
    id: 'guide-cube-1',
    name: 'Architectural Cube Guide',
    type: 'primitive',
    primitiveKind: 'cube',
    visible: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...overrides,
  };
}

describe('Live Mirror X/Y/Z Axis Controls & Compact Saved Guides Redesign', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      theme: 'light',
      handedness: 'right',
      syncBackdropWithTheme: true,
      settingsOpen: false,
      settingsTab: 'workspace',
      canvasesRailOpen: false,
      bookmarksOpen: false,
      layersCanvasId: null,
      toastMessage: null,
      transformPadMode: 'joystick',
      guideTemplates: [],
    });
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('opens Live Mirror settings popover from the left rail, enables mirror, switches X/Y/Z axes, adjusts offset, and resets to 0', () => {
    const { engine } = createMockEngine();
    act(() => {
      detach = useGuratStore.getState().attachEngine(engine);
    });

    render(<BrushSidebar />);

    const mirrorBtn = screen.getByRole('button', { name: /^mirror$/i });
    expect(mirrorBtn.getAttribute('aria-pressed')).toBe('false');

    // Clicking Mirror auto-enables Live Mirror and opens the Live Mirror popover
    fireEvent.click(mirrorBtn);
    expect(engine.setMirror).toHaveBeenCalledWith({ enabled: true });

    const mirrorPopover = screen.getByRole('region', { name: /live mirror settings/i });
    expect(mirrorPopover).toBeTruthy();

    // Switch to Y axis
    const yBtn = within(mirrorPopover).getByRole('button', { name: /live mirror y axis/i });
    fireEvent.click(yBtn);
    expect(engine.setMirror).toHaveBeenLastCalledWith({ enabled: true, axis: 'y' });
    expect(yBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mirrorBtn.textContent?.toUpperCase()).toContain('Y');

    // Switch to Z axis
    const zBtn = within(mirrorPopover).getByRole('button', { name: /live mirror z axis/i });
    fireEvent.click(zBtn);
    expect(engine.setMirror).toHaveBeenLastCalledWith({ enabled: true, axis: 'z' });
    expect(zBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mirrorBtn.textContent?.toUpperCase()).toContain('Z');

    // Adjust Z plane offset slider
    const offsetSlider = within(mirrorPopover).getByRole('slider', {
      name: /mirror plane offset/i,
    });
    fireEvent.change(offsetSlider, { target: { value: '2.5' } });
    expect(engine.setMirror).toHaveBeenLastCalledWith({
      enabled: true,
      position: [0, 0, 2.5],
    });

    // Reset offset back to 0
    const resetBtn = within(mirrorPopover).getByRole('button', {
      name: /reset mirror plane center/i,
    });
    fireEvent.click(resetBtn);
    expect(engine.setMirror).toHaveBeenLastCalledWith({
      enabled: true,
      position: [0, 0, 0],
    });

    // Toggle Live Mirror off via switch inside popover
    const toggleSwitch = within(mirrorPopover).getByRole('switch', {
      name: /toggle live mirror/i,
    });
    expect(toggleSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggleSwitch);
    expect(engine.setMirror).toHaveBeenLastCalledWith({ enabled: false });
    expect(toggleSwitch.getAttribute('aria-checked')).toBe('false');
  });

  it('renders Saved Guides cards cleanly with readable name, 3 inline controls, and a portaled 3-dots menu for secondary actions', () => {
    const guide = makeSampleGuide();
    const { engine } = createMockEngine({
      guides: [guide],
      activeGuideId: guide.id,
    });
    act(() => {
      detach = useGuratStore.getState().attachEngine(engine);
      useGuratStore.setState({ openPopover: 'plane-guides' });
    });

    const onSaveGuideTemplate = vi.fn();
    const onExportGuideTemplate = vi.fn();
    const onExportGuideObj = vi.fn();

    render(
      <BrushSidebar
        onSaveGuideTemplate={onSaveGuideTemplate}
        onExportGuideTemplate={onExportGuideTemplate}
        onExportGuideObj={onExportGuideObj}
      />,
    );

    const card = document.querySelector(`[data-saved-guide-card="${guide.id}"]`) as HTMLElement;
    expect(card).toBeTruthy();

    // Guide name is visible and not crushed by 6-7 inline icons
    expect(within(card).getByText('Architectural Cube Guide')).toBeTruthy();

    // Only 4 interactive buttons live inside the card: Select name + Hide/Show + Transform + Options (...)
    const inlineButtons = within(card).getAllByRole('button');
    expect(inlineButtons).toHaveLength(4);
    expect(within(card).getByRole('button', { name: /hide architectural cube guide/i })).toBeTruthy();
    expect(within(card).getByRole('button', { name: /transform architectural cube guide/i })).toBeTruthy();

    // Secondary actions are NOT inline inside the card
    expect(within(card).queryByRole('button', { name: /delete architectural cube guide/i })).toBeNull();
    expect(within(card).queryByRole('button', { name: /duplicate architectural cube guide/i })).toBeNull();

    // Open the portaled 3-dots menu
    const optionsBtn = within(card).getByRole('button', {
      name: /options for architectural cube guide/i,
    });
    expect(optionsBtn.getAttribute('aria-haspopup')).toBe('menu');
    expect(optionsBtn.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(optionsBtn);
    expect(optionsBtn.getAttribute('aria-expanded')).toBe('true');

    const menu = screen.getByRole('menu', { name: /actions for architectural cube guide/i });
    expect(menu).toBeTruthy();
    // Portaled to document.body so it never clips inside the popover
    expect(menu.parentElement).toBe(document.body);

    // Save as template
    fireEvent.click(within(menu).getByRole('menuitem', { name: /save architectural cube guide as template/i }));
    expect(onSaveGuideTemplate).toHaveBeenCalledWith(guide);
    expect(screen.queryByRole('menu')).toBeNull();

    // Reopen and test Export .guratguide
    fireEvent.click(optionsBtn);
    fireEvent.click(
      screen.getByRole('menuitem', { name: /export architectural cube guide template/i }),
    );
    expect(onExportGuideTemplate).toHaveBeenCalledWith(guide);

    // Reopen and test Export .obj mesh
    fireEvent.click(optionsBtn);
    fireEvent.click(
      screen.getByRole('menuitem', { name: /export architectural cube guide obj/i }),
    );
    expect(onExportGuideObj).toHaveBeenCalledWith(guide.id);

    // Reopen and test Duplicate
    fireEvent.click(optionsBtn);
    fireEvent.click(
      screen.getByRole('menuitem', { name: /duplicate architectural cube guide/i }),
    );
    expect(engine.duplicateGuide).toHaveBeenCalledWith(guide.id);

    // Reopen and test Escape closes menu without closing the Plane & Guides popover
    fireEvent.click(optionsBtn);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('region', { name: /plane & guides/i })).toBeTruthy();

    // Reopen and test Delete
    fireEvent.click(optionsBtn);
    fireEvent.click(
      screen.getByRole('menuitem', { name: /delete architectural cube guide/i }),
    );
    expect(engine.deleteGuide).toHaveBeenCalledWith(guide.id);
  });
});
