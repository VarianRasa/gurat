import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { GuideData } from '../../src/engine/core/types';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { TopBar } from '../../src/ui/components/TopBar';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { CameraCubeWidget } from '../../src/ui/components/CameraCubeWidget';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { BookmarksBar } from '../../src/ui/components/BookmarksBar';
import { ProjectGalleryModal } from '../../src/ui/components/ProjectGalleryModal';

const uiSourceModules = import.meta.glob<string>(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/App.tsx'],
  { query: '?raw', import: 'default', eager: true },
);

function createErgonomicMockEngine(initial?: Partial<EngineSnapshot>) {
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
    setSelectDragMode: vi.fn((selectDragMode: EngineSnapshot['selectDragMode']) =>
      emitSnapshot({ selectDragMode }),
    ),
    setDefaultPlaneMode: vi.fn((defaultPlaneMode: EngineSnapshot['defaultPlaneMode']) =>
      emitSnapshot({ defaultPlaneMode }),
    ),
    startDrawGuideMode: vi.fn((isDrawingGuide: boolean) => emitSnapshot({ isDrawingGuide })),
    addPrimitiveGuide: vi.fn(),
    setActiveGuide: vi.fn((activeGuideId: string | null) => emitSnapshot({ activeGuideId })),
    setGuideLock: vi.fn((guideLock: boolean) => emitSnapshot({ guideLock })),
    setIsolateGuide: vi.fn((isolateGuide: boolean) => emitSnapshot({ isolateGuide })),
    setGuideVisible: vi.fn(),
    duplicateGuide: vi.fn(),
    deleteGuide: vi.fn(),
    selectGuideForTransform: vi.fn(),
    createLoftFromSelectedStrokes: vi.fn(() => true),
    revolveSelectedStroke: vi.fn(() => true),
    setGuideLoftTension: vi.fn(),
    bendGuide: vi.fn(),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) =>
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } }),
    ),
    setFocalLengthMm: vi.fn((focalLengthMm: number) => emitSnapshot({ focalLengthMm })),
    setContextFade: vi.fn((contextFadeEnabled: boolean) =>
      emitSnapshot({
        contextFadeEnabled,
        environment: { ...snapshot.environment, contextFadeEnabled },
      }),
    ),
    setTouchOrbitMode: vi.fn((touchOrbitMode: boolean) => emitSnapshot({ touchOrbitMode })),
    setNavigationMode: vi.fn((navigationMode: EngineSnapshot['navigationMode']) =>
      emitSnapshot({ navigationMode }),
    ),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => emitSnapshot({ pressureEnabled })),
    setStabilization: vi.fn((stabilization: number) => emitSnapshot({ stabilization })),
    setBrushSize: vi.fn((brushSize: number) => emitSnapshot({ brushSize })),
    setBrushOpacity: vi.fn((brushOpacity: number) => emitSnapshot({ brushOpacity })),
    updateEnvironment: vi.fn((patch: Partial<EngineSnapshot['environment']>) =>
      emitSnapshot({ environment: { ...snapshot.environment, ...patch } }),
    ),
    applyEnvironmentPreset: vi.fn((presetId: string) =>
      emitSnapshot({ environment: { ...snapshot.environment, presetId } }),
    ),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(() => emitSnapshot({ selectedStrokeIds: [] })),
    setTransformMode: vi.fn((transformMode: EngineSnapshot['transformMode']) =>
      emitSnapshot({ transformMode }),
    ),
    setShowGizmo: vi.fn((showGizmo: boolean) => emitSnapshot({ showGizmo })),
    setLiquifyMode: vi.fn((liquifyMode: EngineSnapshot['liquifyMode']) =>
      emitSnapshot({ liquifyMode }),
    ),
    setLiquifyRadius: vi.fn((liquifyRadius: number) => emitSnapshot({ liquifyRadius })),
    setLiquifyStrength: vi.fn((liquifyStrength: number) => emitSnapshot({ liquifyStrength })),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

describe('Ergonomic Studio Redesign (Approach A: L-Dock + Kidal + SettingsModal)', () => {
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
    });
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.handedness = 'right';
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
  });

  it('TopBar organizes Hamburger menu, Undo/Redo, primary tools, Light/Dark quick toggle, More overflow, and mirrors in Left-Handed mode', () => {
    const onOpenGallery = vi.fn();
    const onOpenExport = vi.fn();
    const onQuickSave = vi.fn();
    const { engine } = createErgonomicMockEngine({
      canUndo: true,
      canRedo: true,
      clipboardCount: 2,
      selectedStrokeIds: ['s-1'],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(
      <TopBar
        onOpenGallery={onOpenGallery}
        onOpenExport={onOpenExport}
        onQuickSave={onQuickSave}
        saveStatus="Saved"
      />,
    );

    // Top-center floating FocalLengthPill is gone
    expect(screen.queryByRole('button', { name: /focal length 35mm/i })).toBeNull();

    // History & primary tools are always visible
    expect(screen.getByRole('button', { name: /^undo$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^redo$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^draw$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^select$/i })).toBeTruthy();

    // Hamburger App Menu opens Projects, Save, Export, Settings
    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /projects & templates/i }));
    expect(onOpenGallery).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /save sketch/i }));
    expect(onQuickSave).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /export png/i }));
    expect(onOpenExport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^settings/i }));
    expect(useGuratStore.getState().settingsOpen).toBe(true);

    // Light / Dark quick button toggles theme and syncs backdrop
    fireEvent.click(screen.getByRole('button', { name: /switch to dark studio/i }));
    expect(useGuratStore.getState().theme).toBe('dark');
    expect(engine.applyEnvironmentPreset).toHaveBeenCalledWith('dark-slate');

    // More overflow menu exposes Focal Length, Mirror, Clipboard, Context Fade, Bookmarks, Settings
    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('button', { name: '85' }));
    expect(engine.setFocalLengthMm).toHaveBeenCalledWith(85);

    fireEvent.click(screen.getByRole('button', { name: /^mirror$/i }));
    expect(engine.setMirror).toHaveBeenCalledWith({ enabled: true });

    fireEvent.click(screen.getByRole('button', { name: /mirror axis z/i }));
    expect(engine.setMirror).toHaveBeenCalledWith({ axis: 'z' });

    fireEvent.click(screen.getByRole('button', { name: /context fade/i }));
    expect(engine.setContextFade).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /bookmarks strip/i }));
    expect(useGuratStore.getState().bookmarksOpen).toBe(true);

    // Reopen More and verify Clipboard Duplicate / Copy / Paste
    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('button', { name: /^dup$/i }));
    expect(engine.duplicateSelected).toHaveBeenCalledTimes(1);

    // Handedness mirroring flips header layout direction
    const header = screen.getByRole('banner');
    expect(header.className).not.toContain('md:flex-row-reverse');
    act(() => {
      useGuratStore.getState().setHandedness('left');
    });
    expect(header.className).toContain('md:flex-row-reverse');
  });

  it('BrushSidebar hosts Plane & Guides popover, Canvases trigger, contextual Lasso/Box toggle, and mirrors in Left-Handed mode', () => {
    const savedGuide: GuideData = {
      id: 'g-1',
      name: 'Dome',
      type: 'extruded',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      bendAngle: 0,
    };
    const { engine, emitSnapshot } = createErgonomicMockEngine({
      activeTool: 'select',
      selectDragMode: 'lasso',
      defaultPlaneMode: 'view',
      guides: [savedGuide],
      activeGuideId: 'g-1',
      selectedStrokeIds: ['s-1'],
    });
    detach = useGuratStore.getState().attachEngine(engine);

    render(<BrushSidebar />);

    const rail = screen.getByLabelText(/brush controls/i);
    expect(rail.className).toContain('left-3');

    // Contextual Lasso / Box toggle appears right on the rail when Select is active
    const dragToggle = screen.getByRole('button', { name: /drag select: lasso/i });
    fireEvent.click(dragToggle);
    expect(engine.setSelectDragMode).toHaveBeenCalledWith('box');

    // Plane & Guides trigger opens popover beside rail with planes, guides, primitives, loft/revolve, saved guides
    fireEvent.click(screen.getByRole('button', { name: /plane & guides/i }));
    expect(screen.getByRole('button', { name: /drawing plane: xy vertical wall/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /drawing plane: xy vertical wall/i }));
    expect(engine.setDefaultPlaneMode).toHaveBeenCalledWith('xy');

    fireEvent.click(screen.getByRole('button', { name: /draw 3d guide/i }));
    expect(engine.startDrawGuideMode).toHaveBeenCalledWith(true);

    expect(screen.getByRole('button', { name: /^plane$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^sphere$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^revolve$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^loft$/i })).toBeTruthy();
    expect(screen.getByText('Dome')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/bend angle/i), { target: { value: '30' } });
    fireEvent.pointerUp(screen.getByLabelText(/bend angle/i));
    expect(engine.bendGuide).toHaveBeenCalledWith('g-1', expect.closeTo(Math.PI / 6, 2));

    // Canvases trigger lives on the rail
    fireEvent.click(screen.getByRole('button', { name: /^canvases$/i }));
    expect(useGuratStore.getState().canvasesRailOpen).toBe(true);

    // Non-select tool replaces Lasso/Box with Mirror quick toggle
    act(() => {
      emitSnapshot({ activeTool: 'draw' });
    });
    expect(screen.queryByRole('button', { name: /drag select:/i })).toBeNull();
    expect(screen.getByRole('button', { name: /^mirror$/i })).toBeTruthy();

    // Left-Handed mode mirrors rail to right edge
    act(() => {
      useGuratStore.getState().setHandedness('left');
    });
    expect(rail.className).toContain('right-3');
  });

  it('BottomContextDock renders nothing in idle mode, compact chip in guide-draw mode, and contextual dock on selection/liquify', () => {
    const { engine, emitSnapshot } = createErgonomicMockEngine({
      selectedStrokeIds: [],
      isDrawingGuide: false,
      touchOrbitMode: false,
      activeTool: 'draw',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    const { container } = render(<BottomContextDock />);
    expect(container.firstChild).toBeNull();

    // Drawing 3D Guide compact chip
    act(() => {
      emitSnapshot({ isDrawingGuide: true });
    });
    expect(screen.getByText(/drawing 3d guide: drag on canvas/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(engine.startDrawGuideMode).toHaveBeenCalledWith(false);

    // Contextual Transform dock on selection
    act(() => {
      emitSnapshot({ isDrawingGuide: false, selectedStrokeIds: ['s-1'] });
    });
    expect(screen.getByLabelText(/transform joystick/i)).toBeTruthy();

    // Contextual Liquify dock on Liquify tool
    act(() => {
      emitSnapshot({ selectedStrokeIds: [], activeTool: 'liquify' });
    });
    expect(screen.getByRole('button', { name: /^push$/i })).toBeTruthy();
  });

  it('SettingsModal renders all 4 tabs, switches handedness & surface textures, and triggers template creation', () => {
    const onCreateFromTemplate = vi.fn();
    const { engine } = createErgonomicMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().openSettings('workspace');
    });

    render(<SettingsModal onCreateFromTemplate={onCreateFromTemplate} />);

    // Workspace tab: switch handedness to left
    fireEvent.click(screen.getByRole('button', { name: /left-handed \/ kidal/i }));
    expect(useGuratStore.getState().handedness).toBe('left');
    expect(document.documentElement.dataset.handedness).toBe('left');

    // Drawing tab: plane & stabilization
    fireEvent.click(screen.getByRole('tab', { name: /^drawing$/i }));
    fireEvent.click(screen.getByRole('button', { name: /yz\s*side wall/i }));
    expect(engine.setDefaultPlaneMode).toHaveBeenCalledWith('yz');

    // Canvas & Templates tab: surface textures + starter templates
    fireEvent.click(screen.getByRole('tab', { name: /canvas & templates/i }));
    fireEvent.click(screen.getByRole('button', { name: /cold-press watercolor/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ surfaceTexture: 'watercolor' });

    fireEvent.click(screen.getByRole('button', { name: /blueprint grid/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ surfaceTexture: 'blueprint' });

    fireEvent.click(screen.getByRole('button', { name: /dot journal/i }));
    expect(engine.updateEnvironment).toHaveBeenCalledWith({ surfaceTexture: 'dot-grid' });

    fireEvent.click(screen.getByRole('button', { name: /isometric corner/i }));
    expect(onCreateFromTemplate).toHaveBeenCalledWith('isometric-room');
    expect(useGuratStore.getState().settingsOpen).toBe(false);

    // Reopen to Shortcuts tab
    act(() => {
      useGuratStore.getState().openSettings('shortcuts');
    });
    expect(screen.getByText('Toggle Settings')).toBeTruthy();
  });

  it('mirrors CameraCubeWidget, StageDrawer, and BookmarksBar in Left-Handed mode and exposes templates in ProjectGalleryModal', () => {
    const onCreateFromTemplate = vi.fn();
    const { engine } = createErgonomicMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setHandedness('left');
      useGuratStore.getState().setStageOpen(true);
    });

    render(
      <>
        <CameraCubeWidget />
        <StageDrawer />
        <BookmarksBar />
        <ProjectGalleryModal
          open
          projects={[]}
          activeProjectId="p-1"
          onClose={vi.fn()}
          onNewSketch={vi.fn()}
          onCreateFromTemplate={onCreateFromTemplate}
          onOpenProject={vi.fn()}
          onDuplicateProject={vi.fn()}
          onDeleteProject={vi.fn()}
          onImportFile={vi.fn()}
        />
      </>,
    );

    const gizmo = screen.getByLabelText(/camera orientation/i);
    expect(gizmo.className).toContain('left-3');
    expect(gizmo.className).toContain('flex-row-reverse');

    const stage = screen.getByLabelText(/stage panel/i);
    expect(stage.className).toContain('sm:left-4');

    const bookmarks = screen.getByLabelText(/camera bookmarks/i);
    expect(bookmarks.className).toContain('right-3');

    fireEvent.click(screen.getByRole('button', { name: /shadow box stage/i }));
    expect(onCreateFromTemplate).toHaveBeenCalledWith('shadow-box-stage');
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
