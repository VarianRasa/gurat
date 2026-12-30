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
import { TopBar } from '../../src/ui/components/TopBar';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';
import { ColorMaterialPopover } from '../../src/ui/components/ColorMaterialPopover';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { CameraCubeWidget } from '../../src/ui/components/CameraCubeWidget';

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
    setTool: vi.fn((tool: EngineSnapshot['activeTool']) => {
      emitSnapshot({ activeTool: tool });
    }),
    setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => {
      emitSnapshot({ shapeKind });
    }),
    setBrush: vi.fn((brushId: string) => {
      emitSnapshot({ brushId });
    }),
    setBrushSize: vi.fn((brushSize: number) => {
      emitSnapshot({ brushSize });
    }),
    setBrushOpacity: vi.fn((brushOpacity: number) => {
      emitSnapshot({
        brushOpacity,
        material: { ...snapshot.material, opacity: brushOpacity },
      });
    }),
    setStabilization: vi.fn((stabilization: number) => {
      emitSnapshot({ stabilization });
    }),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => {
      emitSnapshot({ pressureEnabled });
    }),
    setMaterialConfig: vi.fn((patch: Partial<EngineSnapshot['material']>) => {
      emitSnapshot({ material: { ...snapshot.material, ...patch } });
    }),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) => {
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } });
    }),
    setNavigationMode: vi.fn((navigationMode: EngineSnapshot['navigationMode']) => {
      emitSnapshot({ navigationMode });
    }),
    setTouchOrbitMode: vi.fn((touchOrbitMode: boolean) => {
      emitSnapshot({ touchOrbitMode });
    }),
    startDrawGuideMode: vi.fn((isDrawingGuide: boolean) => {
      emitSnapshot({ isDrawingGuide });
    }),
    addPrimitiveGuide: vi.fn(),
    setActiveGuide: vi.fn(),
    setDefaultPlaneMode: vi.fn((defaultPlaneMode: EngineSnapshot['defaultPlaneMode']) => {
      emitSnapshot({ defaultPlaneMode });
    }),
    setGuideLock: vi.fn((guideLock: boolean) => {
      emitSnapshot({ guideLock });
    }),
    setIsolateGuide: vi.fn((isolateGuide: boolean) => {
      emitSnapshot({ isolateGuide });
    }),
    setGuideVisible: vi.fn(),
    duplicateGuide: vi.fn(),
    deleteGuide: vi.fn(),
    selectGuideForTransform: vi.fn(),
    createGroup: vi.fn(),
    setActiveGroup: vi.fn(),
    renameGroup: vi.fn(),
    setGroupColor: vi.fn(),
    setGroupVisibility: vi.fn(),
    setGroupLocked: vi.fn(),
    toggleSoloGroup: vi.fn(),
    reorderGroup: vi.fn(),
    duplicateGroup: vi.fn(),
    mergeGroupDown: vi.fn(),
    deleteGroup: vi.fn(),
    selectGroupStrokes: vi.fn(),
    updateEnvironment: vi.fn((patch: Partial<EngineSnapshot['environment']>) => {
      emitSnapshot({ environment: { ...snapshot.environment, ...patch } });
    }),
    applyEnvironmentPreset: vi.fn(),
    setTransformMode: vi.fn((transformMode: EngineSnapshot['transformMode']) => {
      emitSnapshot({ transformMode });
    }),
    setShowGizmo: vi.fn((showGizmo: boolean) => {
      emitSnapshot({ showGizmo });
    }),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(() => {
      emitSnapshot({ selectedStrokeIds: [], selectedGuideId: null });
    }),
    restyleSelected: vi.fn(),
    snapCamera: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

describe('Studio HUD & Zustand bridge', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      theme: 'light',
    });
    document.documentElement.dataset.theme = 'light';
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('TopBar toggles Erase on first click and Vacuum on second click while active', () => {
    const { engine } = createMockEngine({ activeTool: 'draw' });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
        saveStatus="Saved"
      />,
    );

    const eraseBtn = screen.getByRole('button', { name: /erase/i });
    fireEvent.click(eraseBtn);
    expect(engine.setTool).toHaveBeenLastCalledWith('erase');
    expect(useGuratStore.getState().snapshot.activeTool).toBe('erase');

    fireEvent.click(screen.getByRole('button', { name: /erase/i }));
    expect(engine.setTool).toHaveBeenLastCalledWith('vacuum');
    expect(useGuratStore.getState().snapshot.activeTool).toBe('vacuum');
  });

  it('BrushSidebar opens BrushLibraryPopover with Tapered Ink and ColorMaterialPopover with all modes and patterns', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <BrushLibraryPopover />
        <ColorMaterialPopover />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /brush library/i }));
    expect(useGuratStore.getState().openPopover).toBe('brush');
    expect(screen.getByText('Tapered Ink')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /color & material/i }));
    expect(useGuratStore.getState().openPopover).toBe('color');

    for (const mode of ['Shaded', 'Shadeless', 'Glow', 'Cutout']) {
      expect(screen.getByRole('button', { name: mode })).toBeTruthy();
    }
    for (const pattern of ['None', 'Dot', 'Line', 'Cross', 'Terrazzo', 'Stippled']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${pattern}$`, 'i') })).toBeTruthy();
    }
    expect(screen.getByLabelText(/intensity/i)).toBeTruthy();
    expect(screen.getByLabelText(/angle/i)).toBeTruthy();
    expect(screen.getByLabelText(/contrast/i)).toBeTruthy();
    expect(screen.getByLabelText(/scale/i)).toBeTruthy();
  });

  it('restyling via BrushLibraryPopover and ColorMaterialPopover updates selected strokes when selection is non-empty', () => {
    const { engine } = createMockEngine({ selectedStrokeIds: ['stroke-1'] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushLibraryPopover />
        <ColorMaterialPopover />
      </>,
    );

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });
    fireEvent.click(screen.getByRole('button', { name: /^tapered ink/i }));
    expect(engine.setBrush).toHaveBeenCalledWith('tapered-ink');
    expect(engine.restyleSelected).toHaveBeenCalledWith(
      expect.objectContaining({ brushId: 'tapered-ink' }),
    );

    act(() => {
      useGuratStore.getState().setOpenPopover('color');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Glow' }));
    expect(engine.setMaterialConfig).toHaveBeenCalledWith({ mode: 'glow' });
    expect(engine.restyleSelected).toHaveBeenCalledWith({ materialPatch: { mode: 'glow' } });

    fireEvent.click(screen.getByRole('button', { name: /^Dot$/i }));
    expect(engine.setMaterialConfig).toHaveBeenCalledWith({ pattern: 'dot' });
    expect(engine.restyleSelected).toHaveBeenCalledWith({ materialPatch: { pattern: 'dot' } });
  });

  it('commits a single restyleSelected call after continuous SV pad and pattern slider drags', () => {
    const { engine } = createMockEngine({ selectedStrokeIds: ['stroke-1'] });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('color');
    });
    render(<ColorMaterialPopover />);

    const restyleMock = engine.restyleSelected as ReturnType<typeof vi.fn>;
    const setMaterialMock = engine.setMaterialConfig as ReturnType<typeof vi.fn>;

    // Discrete pattern select -> Dot
    fireEvent.click(screen.getByRole('button', { name: /^Dot$/i }));
    expect(restyleMock).toHaveBeenCalledTimes(1);
    restyleMock.mockClear();
    setMaterialMock.mockClear();

    // Continuous SV pad drag (pointerDown + multiple pointerMoves + pointerUp)
    const svPad = screen.getByLabelText(/saturation and brightness picker/i);
    fireEvent.pointerDown(svPad, { pointerId: 7, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(svPad, { pointerId: 7, clientX: 40, clientY: 30 });
    fireEvent.pointerMove(svPad, { pointerId: 7, clientX: 60, clientY: 50 });
    expect(setMaterialMock).toHaveBeenCalledTimes(3);
    expect(restyleMock).toHaveBeenCalledTimes(0);

    fireEvent.pointerUp(svPad, { pointerId: 7, clientX: 60, clientY: 50 });
    expect(restyleMock).toHaveBeenCalledTimes(1);
    restyleMock.mockClear();
    setMaterialMock.mockClear();

    // Continuous pattern slider drag (multiple changes + pointerUp)
    const intensitySlider = screen.getByLabelText(/intensity/i);
    fireEvent.change(intensitySlider, { target: { value: '0.2' } });
    fireEvent.change(intensitySlider, { target: { value: '0.45' } });
    fireEvent.change(intensitySlider, { target: { value: '0.8' } });
    expect(setMaterialMock).toHaveBeenCalledTimes(3);
    expect(restyleMock).toHaveBeenCalledTimes(0);

    fireEvent.pointerUp(intensitySlider);
    expect(restyleMock).toHaveBeenCalledTimes(1);
    expect(restyleMock).toHaveBeenLastCalledWith({
      materialPatch: { patternIntensity: 0.8 },
    });

    // Swatch touch targets >= 40px classes
    const firstSwatch = screen.getByRole('button', { name: 'Color #14161a' });
    expect(firstSwatch.className).toContain('h-10');
    expect(firstSwatch.className).toContain('min-w-10');
  });

  it('StageDrawer clears CameraCubeWidget on sm+ viewports and enforces 40px group targets', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.getState().setStageOpen(true);

    render(<StageDrawer />);
    const drawer = screen.getByLabelText(/stage panel/i);
    expect(drawer.className).toContain('sm:bottom-[124px]');

    const colorInput = screen.getByLabelText(/color for group 1/i);
    const colorLabel = colorInput.closest('label');
    expect(colorLabel?.className).toContain('h-10');
    expect(colorLabel?.className).toContain('w-10');

    // Inline rename input uses h-10
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Group 1' }));
    const renameInput = screen.getByLabelText(/rename group 1/i);
    expect(renameInput.className).toContain('h-10');
  });

  it('BrushSidebar scrolls on short viewports and opens anchored Plane & Guides popover with Primitives', () => {
    const { engine } = createMockEngine({ selectedStrokeIds: [] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );

    const sidebar = screen.getByLabelText(/brush controls/i).firstElementChild;
    expect(sidebar?.className).toContain('overflow-y-auto');
    expect(sidebar?.className).toContain('max-h-[calc(100vh-140px)]');

    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));
    const primitivesGroup = screen.getByRole('group', { name: /primitive 3d guides/i });
    expect(primitivesGroup.closest('section')?.className).toContain('studio-popover');
  });

  it('StageDrawer renders Groups, Resources, and Back tabs cleanly', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.getState().setStageOpen(true);

    render(<StageDrawer />);

    expect(screen.getByRole('tab', { name: /^groups$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^resources$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^back$/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /^back$/i }));
    expect(screen.getByRole('button', { name: /dark studio/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /trackpad/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /dark studio/i }));
    expect(useGuratStore.getState().theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('BottomContextDock renders nothing in idle mode, Plane & Guides live in BrushSidebar, and Transform Joystick activates on selection', () => {
    const { engine, emitSnapshot } = createMockEngine({ selectedStrokeIds: [] });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );

    expect(screen.queryByLabelText(/transform joystick/i)).toBeNull();
    expect(screen.queryByLabelText(/3d guide controls/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));
    expect(screen.getByRole('button', { name: /draw 3d guide/i })).toBeTruthy();
    expect(screen.getByRole('group', { name: /primitive 3d guides/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /isolate/i })).toBeTruthy();

    act(() => {
      emitSnapshot({ selectedStrokeIds: ['stroke-1'] });
    });

    const joystick = screen.getByLabelText(/transform joystick/i);
    expect(joystick).toBeTruthy();
    expect(screen.getByRole('button', { name: /^move$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^rotate$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^scale$/i })).toBeTruthy();

    fireEvent.pointerDown(joystick, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(joystick, { pointerId: 1, clientX: 112, clientY: 90 });
    fireEvent.pointerUp(joystick, { pointerId: 1, clientX: 112, clientY: 90 });

    expect(engine.beginJoystickTransform).toHaveBeenCalledTimes(1);
    expect(engine.applyJoystickTransform).toHaveBeenCalledTimes(1);
    expect(engine.endJoystickTransform).toHaveBeenCalledTimes(1);
  });

  it('auto-dismisses openPopover to none when engine.events emits strokeStart', () => {
    const { engine, events } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });
    expect(useGuratStore.getState().openPopover).toBe('brush');

    act(() => {
      events.emit('strokeStart', undefined);
    });
    expect(useGuratStore.getState().openPopover).toBe('none');
  });

  it('CameraCubeWidget snaps camera to requested view preset', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    render(<CameraCubeWidget />);
    fireEvent.click(screen.getByRole('button', { name: /front view/i }));
    expect(engine.snapCamera).toHaveBeenCalledWith('front');
    fireEvent.click(screen.getByRole('button', { name: /home view/i }));
    expect(engine.snapCamera).toHaveBeenCalledWith('home');
  });

  it('TopBar renders always-accessible Undo and Redo buttons reflecting history state', () => {
    const { engine, emitSnapshot } = createMockEngine({ canUndo: false, canRedo: false });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    const undoBtn = screen.getByRole('button', { name: /^undo$/i }) as HTMLButtonElement;
    const redoBtn = screen.getByRole('button', { name: /^redo$/i }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(true);

    act(() => {
      emitSnapshot({ canUndo: true, canRedo: true });
    });
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(false);

    fireEvent.click(undoBtn);
    fireEvent.click(redoBtn);
    expect(engine.undo).toHaveBeenCalledTimes(1);
    expect(engine.redo).toHaveBeenCalledTimes(1);
  });

  it('BrushSidebar Plane & Guides popover exposes 3D, XY, YZ, and XZ all-axis drawing plane buttons', () => {
    const { engine } = createMockEngine({ defaultPlaneMode: 'view' });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BrushSidebar />);
    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));

    const viewBtn = screen.getByRole('button', { name: /drawing plane: 3d view/i });
    const xyBtn = screen.getByRole('button', { name: /drawing plane: xy vertical wall/i });
    const yzBtn = screen.getByRole('button', { name: /drawing plane: yz side wall/i });
    const xzBtn = screen.getByRole('button', { name: /drawing plane: xz ground floor/i });

    expect(viewBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(xyBtn);
    expect(engine.setDefaultPlaneMode).toHaveBeenCalledWith('xy');
    expect(xyBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(yzBtn);
    expect(engine.setDefaultPlaneMode).toHaveBeenCalledWith('yz');
    expect(yzBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(xzBtn);
    expect(engine.setDefaultPlaneMode).toHaveBeenCalledWith('ground');
    expect(xzBtn.getAttribute('aria-pressed')).toBe('true');
  });
});
