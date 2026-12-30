import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type {
  CanvasPlaneData,
  GuideData,
  SceneLightData,
} from '../../src/engine/core/types';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { TopBar } from '../../src/ui/components/TopBar';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { CanvasesRail } from '../../src/ui/components/CanvasesRail';
import { BookmarksBar } from '../../src/ui/components/BookmarksBar';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { ExportModal } from '../../src/ui/components/ExportModal';

function makeGuide(overrides: Partial<GuideData>): GuideData {
  return {
    id: 'guide-1',
    name: 'Guide 1',
    type: 'loft',
    visible: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...overrides,
  };
}

function makeLight(overrides?: Partial<SceneLightData>): SceneLightData {
  return {
    id: 'light-1',
    name: 'Point Light 1',
    kind: 'point',
    visible: true,
    position: [0, 2.5, 0],
    color: '#ffd27d',
    intensity: 3,
    distance: 8,
    castGroundPool: true,
    ...overrides,
  };
}

function makeCanvas(overrides?: Partial<CanvasPlaneData>): CanvasPlaneData {
  return {
    id: 'canvas-1',
    name: 'Canvas 1',
    visible: true,
    locked: false,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    width: 4,
    height: 3,
    clipToBounds: false,
    layers: [
      {
        id: 'layer-1',
        name: 'Layer 1',
        visible: true,
        locked: false,
        opacity: 1,
        isReference: false,
      },
    ],
    activeLayerId: 'layer-1',
    ...overrides,
  };
}

function createFinaleMockEngine(initial?: Partial<EngineSnapshot>) {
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
    setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => emitSnapshot({ shapeKind })),
    setLiquifyMode: vi.fn((liquifyMode: EngineSnapshot['liquifyMode']) =>
      emitSnapshot({ liquifyMode }),
    ),
    setLiquifyRadius: vi.fn((liquifyRadius: number) => emitSnapshot({ liquifyRadius })),
    setLiquifyStrength: vi.fn((liquifyStrength: number) => emitSnapshot({ liquifyStrength })),
    createLoftFromSelectedStrokes: vi.fn(() => true),
    setGuideLoftTension: vi.fn(),
    bendGuide: vi.fn(),
    revolveSelectedStroke: vi.fn(() => true),
    importReferenceImage: vi.fn(async () => true),
    importReferenceModel: vi.fn(async () => true),
    setReferenceGuideOpacity: vi.fn(),
    setActiveGuide: vi.fn((activeGuideId: string | null) => emitSnapshot({ activeGuideId })),
    setGuideVisible: vi.fn(),
    selectGuideForTransform: vi.fn(),
    deleteGuide: vi.fn(),
    addSceneLight: vi.fn((kind: 'point' | 'spot') => {
      const created = makeLight({
        id: `light-${snapshot.lights.length + 1}`,
        name: kind === 'spot' ? 'Spot Light 1' : 'Point Light 1',
        kind,
      });
      emitSnapshot({ lights: [...snapshot.lights, created], selectedLightId: created.id });
      return created;
    }),
    updateSceneLight: vi.fn((id: string, patch: Partial<Omit<SceneLightData, 'id'>>) => {
      emitSnapshot({
        lights: snapshot.lights.map((light) => (light.id === id ? { ...light, ...patch } : light)),
      });
    }),
    deleteSceneLight: vi.fn((id: string) => {
      emitSnapshot({
        lights: snapshot.lights.filter((light) => light.id !== id),
        selectedLightId: snapshot.selectedLightId === id ? null : snapshot.selectedLightId,
      });
    }),
    selectLight: vi.fn((selectedLightId: string | null) => emitSnapshot({ selectedLightId })),
    setCanvasHingePreset: vi.fn(),
    setCanvasHingeAngle: vi.fn(),
    setActiveCanvas: vi.fn((activeCanvasId: string | null) => emitSnapshot({ activeCanvasId })),
    setCanvasVisible: vi.fn(),
    setCanvasLocked: vi.fn(),
    setCanvasClipToBounds: vi.fn(),
    selectCanvasForTransform: vi.fn(),
    deleteCanvas: vi.fn(),
    addCanvasLayer: vi.fn(),
    setActiveCanvasLayer: vi.fn(),
    setCanvasLayerVisible: vi.fn(),
    setCanvasLayerLocked: vi.fn(),
    setCanvasLayerOpacity: vi.fn(),
    toggleCanvasLayerReference: vi.fn(),
    reorderCanvasLayer: vi.fn(),
    deleteCanvasLayer: vi.fn(),
    createCanvasPlane: vi.fn(),
    createPortalFrame: vi.fn(),
    setMirror: vi.fn(),
    setContextFade: vi.fn(),
    setFocalLengthMm: vi.fn(),
    updateEnvironment: vi.fn((patch: Partial<EngineSnapshot['environment']>) =>
      emitSnapshot({ environment: { ...snapshot.environment, ...patch } }),
    ),
    applyEnvironmentPreset: vi.fn(),
    setNavigationMode: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    startDrawGuideMode: vi.fn(),
    addPrimitiveGuide: vi.fn(),
    setDefaultPlaneMode: vi.fn(),
    setGuideLock: vi.fn(),
    setIsolateGuide: vi.fn(),
    duplicateGuide: vi.fn(),
    createGroup: vi.fn(),
    setActiveGroup: vi.fn(),
    renameGroup: vi.fn(),
    setGroupColor: vi.fn(),
    setGroupVisibility: vi.fn(),
    setGroupLocked: vi.fn(),
    setGroupOpacity: vi.fn(),
    toggleGroupReference: vi.fn(),
    toggleSoloGroup: vi.fn(),
    reorderGroup: vi.fn(),
    duplicateGroup: vi.fn(),
    mergeGroupDown: vi.fn(),
    deleteGroup: vi.fn(),
    selectGroupStrokes: vi.fn(),
    setTransformMode: vi.fn((transformMode: EngineSnapshot['transformMode']) =>
      emitSnapshot({ transformMode }),
    ),
    setShowGizmo: vi.fn((showGizmo: boolean) => emitSnapshot({ showGizmo })),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    nudgeSelectedAxis: vi.fn(() => true),
    flipSelected: vi.fn(),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(() =>
      emitSnapshot({
        selectedStrokeIds: [],
        selectedFillIds: [],
        selectedGuideId: null,
        selectedCanvasId: null,
        selectedLightId: null,
      }),
    ),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

const uiSourceModules = import.meta.glob<string>(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/App.tsx'],
  { query: '?raw', import: 'default', eager: true },
);

describe('Finale Studio UI (Wave 2B + Phase 3)', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    vi.useRealTimers();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      theme: 'light',
      canvasesRailOpen: false,
      bookmarksOpen: false,
      layersCanvasId: null,
      toastMessage: null,
      transformPadMode: 'joystick',
    });
    document.documentElement.dataset.theme = 'light';
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('TopBar adds Liquify tool button and renders auto-dismissing Kitbash Toast on engine toast event', () => {
    vi.useFakeTimers();
    const { engine, events } = createFinaleMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /liquify/i }));
    expect(engine.setTool).toHaveBeenCalledWith('liquify');

    act(() => {
      events.emit('toast', { message: 'Loft guide created' });
    });

    const toast = screen.getByRole('status');
    expect(toast.textContent).toContain('Loft guide created');

    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('BottomContextDock switches Transform | Liquify, supports RGB D-Pad, Dial, Flip X/Y, and BrushSidebar hosts Loft/Bend modifiers', () => {
    const loftGuide = makeGuide({
      id: 'guide-loft',
      name: 'Loft 1',
      type: 'loft',
      loftCurves: [
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
        [
          [0, 1, 0],
          [1, 1, 0],
        ],
      ],
      loftTension: 0.5,
    });
    const { engine, emitSnapshot } = createFinaleMockEngine({
      guides: [loftGuide],
      activeGuideId: 'guide-loft',
      selectedStrokeIds: [],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <BottomContextDock />
      </>,
    );

    // Open Plane & Guides popover on BrushSidebar: Loft disabled without 2+ selected strokes, live Tension slider active
    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));
    const loftBtn = screen.getByRole('button', { name: /^loft$/i });
    expect((loftBtn as HTMLButtonElement).disabled).toBe(true);
    const tensionSlider = screen.getByLabelText(/loft tension/i);
    fireEvent.change(tensionSlider, { target: { value: '0.8' } });
    fireEvent.pointerUp(tensionSlider);
    expect(engine.setGuideLoftTension).toHaveBeenCalledWith('guide-loft', 0.8);

    // Switch active guide to extruded/bent to reveal Bend slider
    act(() => {
      emitSnapshot({
        guides: [
          makeGuide({
            id: 'guide-ext',
            name: 'Curve 1',
            type: 'extruded',
            bendAngle: 0,
          }),
        ],
        activeGuideId: 'guide-ext',
      });
    });
    const bendSlider = screen.getByLabelText(/bend angle/i);
    fireEvent.change(bendSlider, { target: { value: '45' } });
    fireEvent.pointerUp(bendSlider);
    expect(engine.bendGuide).toHaveBeenCalledWith('guide-ext', expect.closeTo(Math.PI / 4, 2));

    // Close Plane & Guides popover before checking selection dock actions unambiguously
    fireEvent.click(screen.getByRole('button', { name: /close plane & guides/i }));

    // Select 1 stroke -> selection dock with Transform | Liquify, Revolve, Flip X/Y, D-Pad, Dial
    act(() => {
      emitSnapshot({ selectedStrokeIds: ['s-1'] });
    });

    fireEvent.click(screen.getByRole('button', { name: /^revolve$/i }));
    expect(engine.revolveSelectedStroke).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /flip x/i }));
    expect(engine.flipSelected).toHaveBeenCalledWith('x');
    fireEvent.click(screen.getByRole('button', { name: /flip y/i }));
    expect(engine.flipSelected).toHaveBeenCalledWith('y');

    // Switch to RGB D-Pad and nudge +X, +Y, +Z strictly via nudgeSelectedAxis
    fireEvent.click(screen.getByRole('tab', { name: /d-pad/i }));
    fireEvent.click(screen.getByRole('button', { name: /nudge \+x/i }));
    expect(engine.nudgeSelectedAxis).toHaveBeenLastCalledWith('x', 1);

    fireEvent.click(screen.getByRole('button', { name: /nudge \+y/i }));
    expect(engine.nudgeSelectedAxis).toHaveBeenLastCalledWith('y', 1);

    fireEvent.click(screen.getByRole('button', { name: /nudge \+z/i }));
    expect(engine.nudgeSelectedAxis).toHaveBeenLastCalledWith('z', 1);

    // Scale mode D-Pad displays Shrink (-) / Grow (+) instead of duplicate X/Y/Z buttons
    act(() => {
      emitSnapshot({ transformMode: 'scale' });
    });
    expect(screen.queryByRole('button', { name: /nudge \+x/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /shrink \(-\)/i }));
    expect(engine.nudgeSelectedAxis).toHaveBeenLastCalledWith('x', -1);
    fireEvent.click(screen.getByRole('button', { name: /grow \(\+\)/i }));
    expect(engine.nudgeSelectedAxis).toHaveBeenLastCalledWith('x', 1);

    act(() => {
      emitSnapshot({ transformMode: 'move' });
    });

    // Switch to Rotation Dial
    fireEvent.click(screen.getByRole('tab', { name: /dial/i }));
    expect(screen.getByLabelText(/rotation dial/i)).toBeTruthy();

    // Select 2 strokes -> Loft button enabled
    act(() => {
      emitSnapshot({ selectedStrokeIds: ['s-1', 's-2'] });
    });
    fireEvent.click(screen.getByRole('button', { name: /^loft$/i }));
    expect(engine.createLoftFromSelectedStrokes).toHaveBeenCalledTimes(1);

    // Switch to Liquify tab -> Push | Pinch | Comb + Radius & Strength
    fireEvent.click(screen.getByRole('tab', { name: /liquify/i }));
    expect(engine.setTool).toHaveBeenCalledWith('liquify');

    fireEvent.click(screen.getByRole('button', { name: /^pinch$/i }));
    expect(engine.setLiquifyMode).toHaveBeenCalledWith('pinch');

    fireEvent.click(screen.getByRole('button', { name: /^comb$/i }));
    expect(engine.setLiquifyMode).toHaveBeenCalledWith('comb');

    fireEvent.change(screen.getByLabelText(/liquify radius/i), { target: { value: '1.5' } });
    expect(engine.setLiquifyRadius).toHaveBeenCalledWith(1.5);

    fireEvent.change(screen.getByLabelText(/liquify strength/i), { target: { value: '0.8' } });
    expect(engine.setLiquifyStrength).toHaveBeenCalledWith(0.8);
  });

  it('BrushSidebar Plane & Guides hides Loft Tension on Revolve guides without loftCurves', () => {
    const revolveGuide = makeGuide({
      id: 'guide-revolve',
      name: 'Revolve 1',
      type: 'loft',
      revolveProfile: [
        [0, 0, 0],
        [1, 0.5, 0],
      ],
    });
    const { engine } = createFinaleMockEngine({
      guides: [revolveGuide],
      activeGuideId: revolveGuide.id,
      selectedStrokeIds: [],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BrushSidebar />);
    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));
    expect(screen.queryByLabelText(/loft tension/i)).toBeNull();
  });

  it('BottomContextDock labels selected 3D light as Light Selected, clears active state on disabled modes, and allows Delete/Clear', () => {
    const light = makeLight();
    const { engine } = createFinaleMockEngine({
      lights: [light],
      selectedLightId: light.id,
      selectedStrokeIds: [],
      transformMode: 'rotate',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BottomContextDock />);
    expect(screen.getByText(/light selected/i)).toBeTruthy();
    const rotateBtn = screen.getByRole('button', { name: /^rotate$/i });
    const scaleBtn = screen.getByRole('button', { name: /^scale$/i });
    expect((rotateBtn as HTMLButtonElement).disabled).toBe(true);
    expect((scaleBtn as HTMLButtonElement).disabled).toBe(true);
    expect(rotateBtn.getAttribute('aria-pressed')).toBe('false');
    expect(rotateBtn.className).not.toContain('studio-chip-active');
    expect(scaleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(scaleBtn.className).not.toContain('studio-chip-active');
    expect(screen.getByRole('button', { name: /delete selection/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /clear selection/i })).toBeTruthy();
  });

  it('BookmarksBar hides on mobile and lifts on desktop when a light is selected or Liquify is active', () => {
    const light = makeLight();
    const bookmark = {
      id: 'bm-1',
      name: 'Shot 1',
      camera: {
        target: [0, 0, 0] as [number, number, number],
        azimuth: 0,
        polar: 1,
        distance: 5,
        fov: 37.8,
      },
      thumbnailDataUrl: null,
      transitionMs: 1200,
    };

    const { engine, emitSnapshot } = createFinaleMockEngine({
      bookmarks: [bookmark],
      lights: [light],
      selectedLightId: light.id,
      selectedStrokeIds: [],
      activeTool: 'select',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BookmarksBar />);
    const region = screen.getByRole('region', { name: /camera bookmarks/i });
    expect(region.className).toContain('hidden md:flex');
    expect(region.className).toContain('bottom-[192px]');

    act(() => {
      emitSnapshot({
        selectedLightId: null,
        activeTool: 'liquify',
      });
    });
    expect(region.className).toContain('hidden md:flex');
    expect(region.className).toContain('bottom-[192px]');

    act(() => {
      emitSnapshot({
        selectedLightId: null,
        activeTool: 'draw',
      });
    });
    expect(region.className).not.toContain('hidden md:flex');
    expect(region.className).not.toContain('bottom-[192px]');
    expect(region.className).toContain('bottom-4');
  });

  it('QA polish: enforces narrow-viewport drawer exclusivity, mobile surface/z-index, BrushSidebar hiding, More menu outside-click, and single-row Canvases actions', () => {
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const canvas = makeCanvas();
      const { engine, emitSnapshot } = createFinaleMockEngine({
        canvases: [canvas],
        activeCanvasId: canvas.id,
        focalLengthMm: 35,
      });
      detach = useGuratStore.getState().attachEngine(engine);

      // Mutually exclusive drawers on < 768px
      act(() => {
        useGuratStore.getState().setCanvasesRailOpen(true);
      });
      expect(useGuratStore.getState().canvasesRailOpen).toBe(true);
      act(() => {
        useGuratStore.getState().setStageOpen(true);
      });
      expect(useGuratStore.getState().stageOpen).toBe(true);
      expect(useGuratStore.getState().canvasesRailOpen).toBe(false);

      act(() => {
        useGuratStore.getState().setCanvasesRailOpen(true);
      });
      expect(useGuratStore.getState().canvasesRailOpen).toBe(true);
      expect(useGuratStore.getState().stageOpen).toBe(false);

      render(
        <>
          <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />
          <BrushSidebar />
          <CanvasesRail />
          <StageDrawer />
        </>,
      );

      // CanvasesRail layers action row stays on one line
      fireEvent.click(screen.getByRole('button', { name: /canvas 1/i }));
      const clipBtn = screen.getByRole('button', { name: /clip to bounds/i });
      expect(clipBtn.parentElement?.className).toContain('flex-nowrap');

      // Switch to StageDrawer and verify opaque mobile panel & desktop clearance classes
      act(() => {
        useGuratStore.getState().setStageOpen(true);
      });
      const stageDrawer = screen.getByLabelText(/stage panel/i);
      expect(stageDrawer.className).toContain('studio-drawer-panel');
      expect(stageDrawer.className).toContain('z-30');
      expect(stageDrawer.className).toContain('md:z-20');
      expect(stageDrawer.className).toContain('md:bottom-[124px]');
      expect(stageDrawer.className).toContain('md:max-h-[calc(100vh-124px)]');

      // BrushSidebar hides on <md while contextual bar is active, and StageDrawer lifts above it
      const brushRail = screen.getByLabelText(/brush controls/i);
      expect(brushRail.className).not.toContain('max-md:hidden');
      act(() => {
        emitSnapshot({ activeTool: 'liquify' });
      });
      expect(brushRail.className).toContain('max-md:hidden');
      expect(stageDrawer.className).toContain('md:bottom-[204px]');

      // TopBar More menu closes on outside pointerdown
      const moreBtn = screen.getByRole('button', { name: /more actions/i });
      fireEvent.click(moreBtn);
      expect(useGuratStore.getState().openPopover).toBe('more-menu');
      fireEvent.pointerDown(stageDrawer);
      expect(useGuratStore.getState().openPopover).toBe('none');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
    }
  });

  it('stale engine detach does not cancel a newer engine toast timer', () => {
    vi.useFakeTimers();
    const first = createFinaleMockEngine();
    const second = createFinaleMockEngine();

    const detachFirst = useGuratStore.getState().attachEngine(first.engine);
    detach = useGuratStore.getState().attachEngine(second.engine);

    act(() => {
      second.events.emit('toast', { message: 'Video saved' });
    });
    expect(useGuratStore.getState().toastMessage).toBe('Video saved');

    detachFirst();
    expect(useGuratStore.getState().toastMessage).toBe('Video saved');

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(useGuratStore.getState().toastMessage).toBeNull();
  });

  it('StageDrawer renders Groups, Resources, and Back tabs with image/model import, DoF, Pixelate, and 3D Lights', async () => {
    const { engine, emitSnapshot } = createFinaleMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    useGuratStore.getState().setStageOpen(true);

    render(<StageDrawer />);

    expect(screen.getByRole('tab', { name: /^groups$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^resources$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^back$/i })).toBeTruthy();

    // Resources tab empty state + import inputs
    fireEvent.click(screen.getByRole('tab', { name: /^resources$/i }));
    expect(screen.getByText(/no references yet/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /import image/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /import 3d model/i })).toBeTruthy();

    const imageInput = screen.getByLabelText(/upload reference image/i);
    const pngFile = new File(['abc'], 'ref.png', { type: 'image/png' });
    fireEvent.change(imageInput, { target: { files: [pngFile] } });
    await waitFor(() => {
      expect(engine.importReferenceImage).toHaveBeenCalledWith(pngFile);
    });

    const modelInput = screen.getByLabelText(/upload 3d reference model/i);
    const objFile = new File(['v 0 0 0'], 'chair.obj', { type: 'text/plain' });
    fireEvent.change(modelInput, { target: { files: [objFile] } });
    await waitFor(() => {
      expect(engine.importReferenceModel).toHaveBeenCalledWith(objFile);
    });

    // Populate a reference image guide and check opacity slider
    act(() => {
      emitSnapshot({
        guides: [
          makeGuide({
            id: 'ref-img-1',
            name: 'Hero Ref',
            type: 'reference-image',
            referenceOpacity: 0.7,
          }),
        ],
      });
    });
    const refOpacity = screen.getByLabelText(/opacity for hero ref/i);
    fireEvent.change(refOpacity, { target: { value: '0.4' } });
    fireEvent.pointerUp(refOpacity);
    expect(engine.setReferenceGuideOpacity).toHaveBeenCalledWith('ref-img-1', 0.4);

    // Back tab: DoF, Pixelate, and 3D Practical Lights
    fireEvent.click(screen.getByRole('tab', { name: /^back$/i }));
    fireEvent.click(screen.getByRole('button', { name: /depth of field/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ dofEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: /pixelate/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ pixelateEnabled: true });

    fireEvent.change(screen.getByLabelText(/pixel size/i), { target: { value: '8' } });
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ pixelateSize: 8 });

    expect(screen.getByText(/no lights added yet/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /\+ point light/i }));
    expect(engine.addSceneLight).toHaveBeenCalledWith('point');

    fireEvent.click(screen.getByRole('button', { name: /\+ spot light/i }));
    expect(engine.addSceneLight).toHaveBeenCalledWith('spot');

    fireEvent.click(screen.getByRole('button', { name: /ground pool for point light 1/i }));
    expect(engine.updateSceneLight).toHaveBeenCalledWith('light-1', { castGroundPool: false });
  });

  it('CanvasesRail renders Hinge Pivot presets and Angle slider', () => {
    const canvas = makeCanvas({
      hinge: { enabled: true, pivot: [0, -1.5, 0], axis: [1, 0, 0], angle: 0 },
    });
    const { engine } = createFinaleMockEngine({ canvases: [canvas], activeCanvasId: canvas.id });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <>
        <BrushSidebar />
        <CanvasesRail />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: /canvases/i }));
    fireEvent.click(screen.getByRole('button', { name: /canvas 1/i }));

    fireEvent.click(screen.getByRole('button', { name: /^left$/i }));
    expect(engine.setCanvasHingePreset).toHaveBeenCalledWith('canvas-1', 'left');

    const angleSlider = screen.getByLabelText(/hinge angle/i);
    fireEvent.change(angleSlider, { target: { value: '90' } });
    fireEvent.pointerUp(angleSlider);
    expect(engine.setCanvasHingeAngle).toHaveBeenCalledWith(
      'canvas-1',
      expect.closeTo(Math.PI / 2, 2),
    );
  });

  it('ExportModal renders Video Showcase WebM controls, disables Flythrough under 2 bookmarks, and shows recording progress + Cancel', () => {
    const onExportVideo = vi.fn();
    const onCancelVideo = vi.fn();

    const { rerender } = render(
      <ExportModal
        open
        projectName="Showcase"
        bookmarkCount={1}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
        onCancelVideo={onCancelVideo}
      />,
    );

    const flythroughBtn = screen.getByRole('button', { name: /bookmark flythrough/i });
    expect((flythroughBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/at least 2 camera bookmarks/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '8s' }));
    fireEvent.click(screen.getByRole('button', { name: /360° turntable/i }));
    expect(onExportVideo).toHaveBeenCalledWith({ mode: 'turntable', durationSec: 8 });

    rerender(
      <ExportModal
        open
        projectName="Showcase"
        bookmarkCount={3}
        isRecordingVideo
        videoProgress={0.42}
        exportError="Recording failed"
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
        onCancelVideo={onCancelVideo}
      />,
    );

    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.getByText('42%')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Recording failed');

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancelVideo).toHaveBeenCalledTimes(1);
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
