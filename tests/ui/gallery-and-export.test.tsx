// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { createDefaultProject, type GuratProject } from '../../src/engine/core/types';
import { ProjectStore, type ProjectSummary } from '../../src/storage/ProjectStore';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { ProjectGalleryModal } from '../../src/ui/components/ProjectGalleryModal';
import { ExportModal } from '../../src/ui/components/ExportModal';

interface MockEngineHandle {
  engine: GuratEngine;
  events: EventBus<GuratEngineEvents>;
  emitSnapshot: (patch: Partial<EngineSnapshot>) => void;
  getHydratedProjects: () => GuratProject[];
}

let activeMockEngine: MockEngineHandle | null = null;

function createMockEngine(initial?: Partial<EngineSnapshot>): MockEngineHandle {
  const events = new EventBus<GuratEngineEvents>();
  let project: GuratProject = createDefaultProject('default', 'Untitled Sketch');
  const hydratedProjects: GuratProject[] = [];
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
    setProjectMeta: vi.fn((id: string, name: string) => {
      project = { ...project, id, name };
      emitSnapshot({ projectId: id, projectName: name });
    }),
    hydrateProject: vi.fn((next: GuratProject) => {
      project = { ...next };
      hydratedProjects.push(next);
      emitSnapshot({
        projectId: next.id,
        projectName: next.name,
        strokeCount: next.strokes.length,
        activeGroupId: next.activeGroupId,
        activeGuideId: next.activeGuideId,
        activeCanvasId: next.activeCanvasId,
        mirror: next.mirror,
        environment: next.environment,
        contextFadeEnabled: next.environment.contextFadeEnabled,
        groups: next.groups,
        guides: next.guides,
        canvases: next.canvases,
        fillCount: next.fills.length,
        bookmarks: next.bookmarks,
      });
    }),
    setContextFade: vi.fn((contextFadeEnabled: boolean) => {
      project = {
        ...project,
        environment: { ...project.environment, contextFadeEnabled },
      };
      emitSnapshot({
        contextFadeEnabled,
        environment: { ...snapshot.environment, contextFadeEnabled },
      });
    }),
    serializeProject: vi.fn(() => ({
      ...project,
      id: snapshot.projectId,
      name: snapshot.projectName,
      updatedAt: Date.now(),
    })),
    captureThumbnail: vi.fn(() => 'data:image/jpeg;base64,thumb'),
    exportImage: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo='),
    exportGLB: vi.fn(async () => new Uint8Array([103, 108, 84, 70]).buffer),
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => {
      emitSnapshot({ activeTool });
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
      emitSnapshot({ brushOpacity });
    }),
    setStabilization: vi.fn((stabilization: number) => {
      emitSnapshot({ stabilization });
    }),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => {
      emitSnapshot({ pressureEnabled });
    }),
    setMaterialConfig: vi.fn(),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) => {
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } });
    }),
    setNavigationMode: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    startDrawGuideMode: vi.fn((isDrawingGuide: boolean) => {
      emitSnapshot({ isDrawingGuide });
    }),
    addPrimitiveGuide: vi.fn(),
    setActiveGuide: vi.fn(),
    setDefaultPlaneMode: vi.fn(),
    setGuideLock: vi.fn(),
    setIsolateGuide: vi.fn(),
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
    updateEnvironment: vi.fn(),
    applyEnvironmentPreset: vi.fn(),
    setTransformMode: vi.fn(),
    setShowGizmo: vi.fn(),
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
    dispose: vi.fn(),
  } as unknown as GuratEngine;

  return {
    engine,
    events,
    emitSnapshot,
    getHydratedProjects: () => hydratedProjects,
  };
}

vi.mock('../../src/ui/components/ViewportCanvas', async () => {
  const React = await import('react');
  const { useGuratStore: store } = await import('../../src/ui/store/useGuratStore');
  return {
    ViewportCanvas: ({ onEngineReady }: { onEngineReady?: (e: GuratEngine) => void }) => {
      React.useEffect(() => {
        const handle = createMockEngine();
        activeMockEngine = handle;
        const detach = store.getState().attachEngine(handle.engine);
        onEngineReady?.(handle.engine);
        return () => {
          detach();
          if (activeMockEngine === handle) {
            activeMockEngine = null;
          }
        };
      }, [onEngineReady]);
      return <div data-testid="gurat-viewport" />;
    },
  };
});

import App from '../../src/App';

const SAMPLE_PROJECTS: ProjectSummary[] = [
  {
    id: 'proj-1',
    name: 'Morning Study',
    updatedAt: Date.now() - 60_000,
    thumbnailDataUrl: 'data:image/jpeg;base64,abc',
  },
  {
    id: 'proj-2',
    name: 'Chair Concept',
    updatedAt: Date.now() - 3_600_000,
    thumbnailDataUrl: null,
  },
];

describe('ProjectGalleryModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <ProjectGalleryModal
        open={false}
        projects={SAMPLE_PROJECTS}
        activeProjectId="proj-1"
        onClose={vi.fn()}
        onNewSketch={vi.fn()}
        onOpenProject={vi.fn()}
        onDuplicateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders saved sketches, calls actions, supports inline rename, and displays importError', () => {
    const onClose = vi.fn();
    const onNewSketch = vi.fn();
    const onOpenProject = vi.fn();
    const onRenameProject = vi.fn();
    const onDuplicateProject = vi.fn();
    const onDeleteProject = vi.fn();
    const onImportFile = vi.fn();

    render(
      <ProjectGalleryModal
        open
        projects={SAMPLE_PROJECTS}
        activeProjectId="proj-1"
        importError="Corrupt .gurat file: unexpected token"
        onClose={onClose}
        onNewSketch={onNewSketch}
        onOpenProject={onOpenProject}
        onRenameProject={onRenameProject}
        onDuplicateProject={onDuplicateProject}
        onDeleteProject={onDeleteProject}
        onImportFile={onImportFile}
      />,
    );

    // Renders saved sketches and active marker
    expect(screen.getByText('Morning Study')).toBeTruthy();
    expect(screen.getByText('Chair Concept')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();

    // Thumbnail image for proj-1
    const thumb = screen.getByRole('img', { name: /morning study/i });
    expect(thumb.getAttribute('src')).toBe('data:image/jpeg;base64,abc');

    // Corrupt-file error banner
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Corrupt .gurat file: unexpected token');

    // Top actions
    fireEvent.click(screen.getByRole('button', { name: /new sketch/i }));
    expect(onNewSketch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /import \.gurat/i }));
    expect(onImportFile).toHaveBeenCalledTimes(1);

    // Card actions
    fireEvent.click(screen.getByRole('button', { name: /open chair concept/i }));
    expect(onOpenProject).toHaveBeenCalledWith('proj-2');

    fireEvent.click(screen.getByRole('button', { name: /duplicate morning study/i }));
    expect(onDuplicateProject).toHaveBeenCalledWith('proj-1');

    fireEvent.click(screen.getByRole('button', { name: /delete chair concept/i }));
    expect(onDeleteProject).toHaveBeenCalledWith('proj-2');

    // Inline rename Escape cancel must NOT commit on subsequent blur, and Enter must commit only once
    fireEvent.click(screen.getByRole('button', { name: /rename morning study/i }));
    const renameInput = screen.getByDisplayValue('Morning Study');
    fireEvent.change(renameInput, { target: { value: 'Cancelled Name' } });
    fireEvent.keyDown(renameInput, { key: 'Escape' });
    fireEvent.blur(renameInput);
    expect(onClose).not.toHaveBeenCalled();
    expect(onRenameProject).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /rename morning study/i }));
    const renameInput2 = screen.getByDisplayValue('Morning Study');
    fireEvent.change(renameInput2, { target: { value: 'Evening Study' } });
    fireEvent.keyDown(renameInput2, { key: 'Enter' });
    fireEvent.blur(renameInput2);
    expect(onRenameProject).toHaveBeenCalledTimes(1);
    expect(onRenameProject).toHaveBeenCalledWith('proj-1', 'Evening Study');

    // Close button
    fireEvent.click(screen.getByRole('button', { name: /close gallery/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows empty state when there are no saved sketches', () => {
    render(
      <ProjectGalleryModal
        open
        projects={[]}
        activeProjectId=""
        onClose={vi.fn()}
        onNewSketch={vi.fn()}
        onOpenProject={vi.fn()}
        onDuplicateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />,
    );
    expect(screen.getByText(/no saved sketches/i)).toBeTruthy();
  });
});

describe('ExportModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <ExportModal
        open={false}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders format/scale/transparent options and invokes export callbacks', () => {
    const onClose = vi.fn();
    const onExportImage = vi.fn();
    const onExportGLB = vi.fn();
    const onSaveGurat = vi.fn();

    render(
      <ExportModal
        open
        projectName="Vase Draft"
        onClose={onClose}
        onExportImage={onExportImage}
        onExportGLB={onExportGLB}
        onSaveGurat={onSaveGurat}
      />,
    );

    expect(screen.getByText('Vase Draft')).toBeTruthy();

    // Default PNG 1x opaque
    fireEvent.click(screen.getByRole('button', { name: /export png/i }));
    expect(onExportImage).toHaveBeenLastCalledWith({
      format: 'png',
      scale: 1,
      transparentBackground: false,
    });

    // Switch to 4x + transparent background
    fireEvent.click(screen.getByRole('button', { name: '4x' }));
    const transparentToggle = screen.getByRole('switch', { name: /transparent background/i });
    fireEvent.click(transparentToggle);
    fireEvent.click(screen.getByRole('button', { name: /export png/i }));
    expect(onExportImage).toHaveBeenLastCalledWith({
      format: 'png',
      scale: 4,
      transparentBackground: true,
    });

    // Switch to JPG -> transparent disabled and sent as false
    fireEvent.click(screen.getByRole('button', { name: 'JPG' }));
    expect((transparentToggle as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    fireEvent.click(screen.getByRole('button', { name: /export jpg/i }));
    expect(onExportImage).toHaveBeenLastCalledWith({
      format: 'jpeg',
      scale: 2,
      transparentBackground: false,
    });

    // GLB and .gurat actions
    fireEvent.click(screen.getByRole('button', { name: /export glb/i }));
    expect(onExportGLB).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /save \.gurat/i }));
    expect(onSaveGurat).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /close export/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('App assembly, persistence & shortcuts', () => {
  const clearDb = async () => {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('gurat-db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  };

  beforeEach(async () => {
    activeMockEngine = null;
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
    });
    await clearDb();
  });

  afterEach(async () => {
    vi.useRealTimers();
    cleanup();
    await clearDb();
  });

  it('restores the most recent project from IndexedDB and flushes auto-save on visibilitychange', async () => {
    const store = new ProjectStore('gurat-db');
    const older = createDefaultProject('old-1', 'Older Sketch');
    older.updatedAt = 1_000;
    const newer = createDefaultProject('new-2', 'Newest Sketch');
    newer.updatedAt = 2_000;
    await store.saveProject(older, null);
    await store.saveProject(newer, null);
    store.close();

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Newest Sketch')).toBeTruthy();
    });
    expect(activeMockEngine).not.toBeNull();
    const eng = activeMockEngine!.engine;

    // Trigger mutation and flush immediately via visibilitychange hidden
    vi.spyOn(eng, 'serializeProject').mockReturnValue({
      ...newer,
      name: 'Newest Sketch Updated',
      updatedAt: 3_000,
    });
    act(() => {
      activeMockEngine!.events.emit('mutated', undefined);
    });
    expect(screen.getByText('Unsaved…')).toBeTruthy();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await waitFor(async () => {
        const checkStore = new ProjectStore('gurat-db');
        const loaded = await checkStore.loadProject('new-2');
        checkStore.close();
        expect(loaded?.name).toBe('Newest Sketch Updated');
      });
    } finally {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
    }
  });

  it('handles keyboard shortcuts while ignoring events inside input elements except Escape', async () => {
    render(<App />);

    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
    });
    const eng = activeMockEngine!.engine;

    fireEvent.keyDown(window, { key: 'b' });
    expect(eng.setTool).toHaveBeenLastCalledWith('draw');

    fireEvent.keyDown(window, { key: 'e' });
    expect(eng.setTool).toHaveBeenLastCalledWith('erase');

    fireEvent.keyDown(window, { key: 'e' });
    expect(eng.setTool).toHaveBeenLastCalledWith('vacuum');

    fireEvent.keyDown(window, { key: 'v' });
    expect(eng.setTool).toHaveBeenLastCalledWith('vacuum');

    fireEvent.keyDown(window, { key: 's' });
    expect(eng.setTool).toHaveBeenLastCalledWith('select');

    fireEvent.keyDown(window, { key: 'f' });
    expect(eng.setTool).toHaveBeenLastCalledWith('fill');

    fireEvent.keyDown(window, { key: 'c' });
    expect(eng.setContextFade).toHaveBeenCalledTimes(1);
    expect(eng.setContextFade).toHaveBeenLastCalledWith(true);

    // Held-key repeat on C must not flip Context Fade back off
    fireEvent.keyDown(window, { key: 'c', repeat: true });
    expect(eng.setContextFade).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'c' });
    expect(eng.setContextFade).toHaveBeenCalledTimes(2);
    expect(eng.setContextFade).toHaveBeenLastCalledWith(false);

    // Ctrl+F / Ctrl+C must not trigger Fill or Context Fade
    (eng.setTool as ReturnType<typeof vi.fn>).mockClear();
    (eng.setContextFade as ReturnType<typeof vi.fn>).mockClear();
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    expect(eng.setTool).not.toHaveBeenCalled();
    expect(eng.setContextFade).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'g' });
    expect(eng.startDrawGuideMode).toHaveBeenLastCalledWith(true);

    fireEvent.keyDown(window, { key: 'm' });
    expect(eng.setMirror).toHaveBeenLastCalledWith({ enabled: true });

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(eng.undo).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(eng.redo).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(eng.redo).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(eng.duplicateSelected).toHaveBeenCalledTimes(1);

    // Select a stroke so Copy/Delete trigger
    act(() => {
      activeMockEngine!.emitSnapshot({ selectedStrokeIds: ['s-1'], clipboardCount: 1 });
    });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    expect(eng.copySelected).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'v', ctrlKey: true });
    expect(eng.pasteClipboard).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(eng.deleteSelected).toHaveBeenCalledTimes(1);

    // Fill-only selection deletes on Backspace/Delete
    act(() => {
      activeMockEngine!.emitSnapshot({
        selectedStrokeIds: [],
        selectedFillIds: ['fill-1'],
        selectedGuideId: null,
        selectedCanvasId: null,
      });
    });
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(eng.deleteSelected).toHaveBeenCalledTimes(3);

    // Canvas-only selection deletes on Delete/Backspace
    act(() => {
      activeMockEngine!.emitSnapshot({
        selectedStrokeIds: [],
        selectedFillIds: [],
        selectedGuideId: null,
        selectedCanvasId: 'canvas-1',
      });
    });
    fireEvent.keyDown(window, { key: 'Delete' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(eng.deleteSelected).toHaveBeenCalledTimes(5);

    // Shortcuts must be ignored while focused in an <input>
    const input = document.createElement('input');
    document.body.appendChild(input);
    (eng.setTool as ReturnType<typeof vi.fn>).mockClear();
    (eng.setContextFade as ReturnType<typeof vi.fn>).mockClear();
    (eng.undo as ReturnType<typeof vi.fn>).mockClear();
    fireEvent.keyDown(input, { key: 'b' });
    fireEvent.keyDown(input, { key: 'f' });
    fireEvent.keyDown(input, { key: 'c' });
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(eng.setTool).not.toHaveBeenCalled();
    expect(eng.setContextFade).not.toHaveBeenCalled();
    expect(eng.undo).not.toHaveBeenCalled();

    // Escape still dismisses popovers, layersCanvasId, and selection even from input
    act(() => {
      useGuratStore.setState({ openPopover: 'new-canvas', layersCanvasId: 'canvas-1' });
    });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useGuratStore.getState().openPopover).toBe('none');
    expect(useGuratStore.getState().layersCanvasId).toBeNull();
    expect(eng.clearSelection).toHaveBeenCalled();
    input.remove();

    // Escape from window also clears layersCanvasId and lens popover
    act(() => {
      useGuratStore.setState({ openPopover: 'lens', layersCanvasId: 'canvas-2' });
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().openPopover).toBe('none');
    expect(useGuratStore.getState().layersCanvasId).toBeNull();
  });

  it('renders collapsed Canvases and Bookmarks controls on startup', async () => {
    render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
    });

    const canvasesBtn = screen.getByRole('button', { name: /^canvases$/i });
    const bookmarksBtn = screen.getByRole('button', { name: /^bookmarks$/i });
    expect(canvasesBtn.getAttribute('aria-expanded')).toBe('false');
    expect(bookmarksBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('restores a legacy schemaVersion 1 IndexedDB project while preserving camera.fov === 45', async () => {
    const legacyV1 = {
      schemaVersion: 1,
      app: 'gurat',
      id: 'legacy-v1-1',
      name: 'Legacy V1 Sketch',
      updatedAt: 5_000,
      activeGroupId: 'grp-1',
      activeGuideId: null,
      defaultPlaneMode: 'ground',
      guideLock: false,
      isolateGuide: false,
      camera: {
        target: [0, 0.5, 0],
        azimuth: 0.4,
        polar: 1.1,
        distance: 6,
        fov: 45,
      },
      environment: {
        presetId: 'studio-light',
        backgroundColor: '#f3f2ef',
        showGrid: true,
        gridOpacity: 0.4,
        lightAzimuth: 35,
        lightElevation: 55,
        shadowsEnabled: true,
      },
      mirror: {
        enabled: false,
        axis: 'x',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
      },
      groups: [
        {
          id: 'grp-1',
          name: 'Layer 1',
          color: '#3b82f6',
          visible: true,
          locked: false,
          parentId: null,
        },
      ],
      guides: [],
      strokes: [],
    };

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gurat-db', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put({
          id: legacyV1.id,
          name: legacyV1.name,
          updatedAt: legacyV1.updatedAt,
          thumbnailDataUrl: null,
          serializedProject: JSON.stringify(legacyV1),
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Legacy V1 Sketch')).toBeTruthy();
    });

    const hydrated = activeMockEngine!.getHydratedProjects().find((p) => p.id === 'legacy-v1-1');
    expect(hydrated).toBeDefined();
    expect(hydrated?.schemaVersion).toBe(3);
    expect(hydrated?.camera.fov).toBe(45);
    expect(hydrated?.canvases).toEqual([]);
    expect(hydrated?.fills).toEqual([]);
    expect(hydrated?.bookmarks).toEqual([]);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('keeps active canvas intact when importing a corrupt .gurat file', async () => {
    const openSpy = vi
      .spyOn(ProjectStore.prototype, 'openProjectFromDisk')
      .mockResolvedValue({ ok: false, error: 'Invalid or corrupted JSON: bad syntax' });

    render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
      expect(activeMockEngine!.getHydratedProjects().length).toBeGreaterThanOrEqual(1);
    });
    const hydrateCountBefore = activeMockEngine!.getHydratedProjects().length;

    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /projects & templates/i }));
    fireEvent.click(await screen.findByRole('button', { name: /import \.gurat/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Invalid or corrupted JSON: bad syntax',
      );
    });
    expect(activeMockEngine!.getHydratedProjects().length).toBe(hydrateCountBefore);

    openSpy.mockRestore();
  });

  it('keeps active canvas intact and reports error if persisting an imported project fails', async () => {
    const validImported = createDefaultProject('imported-99', 'Imported Vase');
    const openSpy = vi
      .spyOn(ProjectStore.prototype, 'openProjectFromDisk')
      .mockResolvedValue({ ok: true, project: validImported });

    render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
      expect(activeMockEngine!.getHydratedProjects().length).toBeGreaterThanOrEqual(1);
    });
    const hydrateCountBefore = activeMockEngine!.getHydratedProjects().length;

    const saveSpy = vi
      .spyOn(ProjectStore.prototype, 'saveProject')
      .mockRejectedValue(new Error('QuotaExceededError'));

    try {
      fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
      fireEvent.click(screen.getByRole('menuitem', { name: /projects & templates/i }));
      fireEvent.click(screen.getByRole('button', { name: /import \.gurat/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toContain('QuotaExceededError');
      });
      expect(activeMockEngine!.getHydratedProjects().length).toBe(hydrateCountBefore);
    } finally {
      saveSpy.mockRestore();
      openSpy.mockRestore();
    }
  });

  it('reports Save failed when debounced auto-save rejects without masking it as Saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<App />);
    await waitFor(() => {
      expect(activeMockEngine).not.toBeNull();
      expect(activeMockEngine!.getHydratedProjects().length).toBeGreaterThanOrEqual(1);
    });

    const saveSpy = vi
      .spyOn(ProjectStore.prototype, 'saveProject')
      .mockRejectedValue(new Error('Disk full'));

    act(() => {
      activeMockEngine!.events.emit('mutated', undefined);
    });
    expect(screen.getByText('Unsaved…')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });

    expect(screen.getByText('Save failed')).toBeTruthy();
    expect(screen.queryByText('Saved')).toBeNull();
    saveSpy.mockRestore();
  });

  it('preserves an existing local sketch and assigns a new unique ID when importing a colliding .gurat file', async () => {
    const seedStore = new ProjectStore('gurat-db');
    const existing = createDefaultProject('shared-id-1', 'Local Original');
    existing.updatedAt = 2_000;
    await seedStore.saveProject(existing, null);
    seedStore.close();

    const importedColliding = createDefaultProject('shared-id-1', 'Imported Copy');
    importedColliding.updatedAt = 1_000;
    const openSpy = vi
      .spyOn(ProjectStore.prototype, 'openProjectFromDisk')
      .mockResolvedValue({ ok: true, project: importedColliding });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Local Original')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /app menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /projects & templates/i }));
    fireEvent.click(await screen.findByRole('button', { name: /import \.gurat/i }));

    await waitFor(() => {
      expect(screen.getByText('Imported Copy')).toBeTruthy();
    });

    const checkStore = new ProjectStore('gurat-db');
    const allProjects = await checkStore.listProjects();
    const preserved = await checkStore.loadProject('shared-id-1');
    checkStore.close();

    expect(preserved).not.toBeNull();
    expect(preserved?.name).toBe('Local Original');
    expect(allProjects).toHaveLength(2);
    const importedSummary = allProjects.find((p) => p.name === 'Imported Copy');
    expect(importedSummary).toBeDefined();
    expect(importedSummary?.id).not.toBe('shared-id-1');

    openSpy.mockRestore();
  });
});
