import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type GuratProject,
} from '../../src/engine/core/types';
import { serializeGuratProject } from '../../src/storage/GuratSerializer';
import * as communityApi from '../../src/services/communityApi';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import {
  ColorMaterialPopover,
  computeColorHarmonies,
  SAVED_PALETTES_STORAGE_KEY,
} from '../../src/ui/components/ColorMaterialPopover';
import { Community3DPreviewModal } from '../../src/ui/components/Community3DPreviewModal';
import { CommunityHubModal } from '../../src/ui/components/CommunityHubModal';
import { ExportModal } from '../../src/ui/components/ExportModal';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { TopBar } from '../../src/ui/components/TopBar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const sourceModules = import.meta.glob<string>(
  ['../../src/ui/**/*.{ts,tsx}', '../../src/services/**/*.{ts,tsx}', '../../src/App.tsx'],
  { eager: true, query: '?raw', import: 'default' },
);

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
    getSnapshot: () => snapshot,
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emitSnapshot({ activeTool })),
    setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => emitSnapshot({ shapeKind })),
    setMaterialConfig: vi.fn((patch: Partial<EngineSnapshot['material']>) =>
      emitSnapshot({ material: { ...snapshot.material, ...patch } }),
    ),
    restyleSelected: vi.fn(),
    setMirror: vi.fn((patch: Partial<EngineSnapshot['mirror']>) =>
      emitSnapshot({ mirror: { ...snapshot.mirror, ...patch } }),
    ),
    setRadialSymmetry: vi.fn((patch: Partial<EngineSnapshot['radialSymmetry']>) =>
      emitSnapshot({ radialSymmetry: { ...snapshot.radialSymmetry, ...patch } }),
    ),
    toggleCameraProjection: vi.fn(() =>
      emitSnapshot({
        cameraProjection:
          snapshot.cameraProjection === 'orthographic' ? 'perspective' : 'orthographic',
      }),
    ),
    setCameraProjection: vi.fn((cameraProjection: EngineSnapshot['cameraProjection']) =>
      emitSnapshot({ cameraProjection }),
    ),
    setSnapToEndpoint: vi.fn((snapToEndpoint: boolean) => emitSnapshot({ snapToEndpoint })),
    smoothSelectedStrokes: vi.fn(() => true),
    simplifySelectedStrokes: vi.fn(() => true),
    adjustSelectedStrokeThickness: vi.fn(() => true),
    setCurveEditMode: vi.fn((enabled: boolean) =>
      emitSnapshot({
        editingCurveStrokeId: enabled ? (snapshot.selectedStrokeIds[0] ?? null) : null,
      }),
    ),
    setFocalLengthMm: vi.fn((focalLengthMm: number) => emitSnapshot({ focalLengthMm })),
    setContextFade: vi.fn((contextFadeEnabled: boolean) => emitSnapshot({ contextFadeEnabled })),
    setTouchOrbitMode: vi.fn((touchOrbitMode: boolean) => emitSnapshot({ touchOrbitMode })),
    setTransformMode: vi.fn((transformMode: EngineSnapshot['transformMode']) =>
      emitSnapshot({ transformMode }),
    ),
    setSelectDragMode: vi.fn((selectDragMode: EngineSnapshot['selectDragMode']) =>
      emitSnapshot({ selectDragMode }),
    ),
    setShowGizmo: vi.fn((showGizmo: boolean) => emitSnapshot({ showGizmo })),
    setDefaultPlaneMode: vi.fn((defaultPlaneMode: EngineSnapshot['defaultPlaneMode']) =>
      emitSnapshot({ defaultPlaneMode }),
    ),
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => emitSnapshot({ pressureEnabled })),
    setStabilization: vi.fn((stabilization: number) => emitSnapshot({ stabilization })),
    setGuideLock: vi.fn((guideLock: boolean) => emitSnapshot({ guideLock })),
    setIsolateGuide: vi.fn((isolateGuide: boolean) => emitSnapshot({ isolateGuide })),
    setNavigationMode: vi.fn((navigationMode: EngineSnapshot['navigationMode']) =>
      emitSnapshot({ navigationMode }),
    ),
    updateEnvironment: vi.fn((patch: Partial<EngineSnapshot['environment']>) =>
      emitSnapshot({ environment: { ...snapshot.environment, ...patch } }),
    ),
    applyEnvironmentPreset: vi.fn(),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    nudgeSelectedAxis: vi.fn(),
    flipSelected: vi.fn(),
    duplicateSelected: vi.fn(),
    deleteSelected: vi.fn(),
    clearSelection: vi.fn(),
    copySelected: vi.fn(),
    pasteClipboard: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    exportOBJ: vi.fn(() => 'o gurat\nv 0 0 0\n'),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot, getSnapshot: () => snapshot };
}

function createSampleProject(): GuratProject {
  const project = createDefaultProject('preview-proj-1', 'Archway Study');
  project.strokes.push({
    id: 'stroke-1',
    groupId: project.activeGroupId,
    guideId: null,
    brushId: 'technical-pen',
    size: 0.08,
    material: { ...createDefaultMaterial(), color: '#2563eb' },
    points: [
      { position: [-1, 0, 0], normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: 0 },
      { position: [0, 1, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0.5 },
      { position: [1, 0, 0], normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: 1 },
    ],
  });
  project.fills.push({
    id: 'fill-1',
    groupId: project.activeGroupId,
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    material: { ...createDefaultMaterial(), color: '#10b981' },
  });
  return project;
}

function attachEngine(handle: ReturnType<typeof createMockEngine>) {
  useGuratStore.setState({
    engine: handle.engine,
    snapshot: handle.getSnapshot(),
  });
  handle.events.on('snapshot', (next) => {
    useGuratStore.setState({ snapshot: next });
  });
}

describe('Pro Studio Paket 2B UI', () => {
  beforeEach(() => {
    localStorage.clear();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      canvasesRailOpen: false,
      settingsOpen: false,
      settingsTab: 'workspace',
      communityOpen: false,
      communityInitialTab: 'artworks',
      communityCreatorUsername: null,
      authModalOpen: false,
      publishModalOpen: false,
      currentUser: null,
      toastMessage: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('computes accurate color harmonies and wires swatches, eyedropper, gradient stroke, and saved palettes', () => {
    const harmonies = computeColorHarmonies('#ff0000');
    expect(harmonies.complementary).toEqual(['#ff0000', '#00ffff']);
    expect(harmonies.analogous).toEqual(['#ff0080', '#ff0000', '#ff8000']);
    expect(harmonies.triadic).toEqual(['#ff0000', '#00ff00', '#0000ff']);
    expect(harmonies.splitComplementary).toEqual(['#ff0000', '#00ff80', '#0080ff']);

    const mock = createMockEngine({
      material: { ...createDefaultMaterial(), color: '#ff0000' },
    });
    attachEngine(mock);
    useGuratStore.setState({ openPopover: 'color' });

    render(<ColorMaterialPopover />);

    // Complementary swatch applies
    const compGroup = screen.getByRole('group', { name: 'Harmony swatches' });
    fireEvent.click(within(compGroup).getByRole('button', { name: 'Harmony color #00ffff' }));
    expect(mock.engine.setMaterialConfig).toHaveBeenCalledWith({ color: '#00ffff' });

    // Switch back to red to verify remaining modes cleanly
    fireEvent.change(screen.getByLabelText('Hex color'), { target: { value: '#ff0000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Analogous' }));
    expect(
      within(screen.getByRole('group', { name: 'Harmony swatches' })).getAllByRole('button'),
    ).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Harmony color #ff8000' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Triadic' }));
    expect(screen.getByRole('button', { name: 'Harmony color #00ff00' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Split-Comp' }));
    expect(screen.getByRole('button', { name: 'Harmony color #0080ff' })).toBeTruthy();

    // Gradient Stroke toggle ON -> edit end hex -> OFF
    const gradSwitch = screen.getByRole('switch', { name: 'Gradient Stroke' });
    expect(gradSwitch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(gradSwitch);
    expect(mock.engine.setMaterialConfig).toHaveBeenCalledWith(
      expect.objectContaining({ gradientEndColor: expect.stringMatching(/^#[0-9a-f]{6}$/) }),
    );
    const endHexInput = screen.getByLabelText('Gradient end hex');
    fireEvent.change(endHexInput, { target: { value: '#123456' } });
    expect(mock.engine.setMaterialConfig).toHaveBeenCalledWith({
      gradientEndColor: '#123456',
    });
    fireEvent.click(gradSwitch);
    expect(mock.engine.setMaterialConfig).toHaveBeenCalledWith({
      gradientEndColor: undefined,
    });

    // Saved Palettes: save, persist, apply, remove
    fireEvent.click(screen.getByRole('button', { name: 'Save Color' }));
    expect(JSON.parse(localStorage.getItem(SAVED_PALETTES_STORAGE_KEY) || '[]')).toEqual([
      '#ff0000',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Saved color #ff0000' }));
    expect(mock.engine.setMaterialConfig).toHaveBeenCalledWith({ color: '#ff0000' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove saved color #ff0000' }));
    expect(JSON.parse(localStorage.getItem(SAVED_PALETTES_STORAGE_KEY) || '[]')).toEqual([]);

    // 3D Eyedropper closes popover and activates tool
    fireEvent.click(screen.getByRole('button', { name: '3D Eyedropper (I)' }));
    expect(mock.engine.setTool).toHaveBeenCalledWith('eyedropper');
    expect(useGuratStore.getState().openPopover).toBe('none');
  });

  it('wires Curve Refine actions and Edit Curve toggle in BottomContextDock', () => {
    const mock = createMockEngine({
      selectedStrokeIds: ['stroke-1'],
      editingCurveStrokeId: null,
    });
    attachEngine(mock);

    const { rerender } = render(<BottomContextDock />);
    const group = screen.getByRole('group', { name: 'Curve refine' });

    fireEvent.click(within(group).getByRole('button', { name: 'Smooth' }));
    expect(mock.engine.smoothSelectedStrokes).toHaveBeenCalledTimes(1);

    fireEvent.click(within(group).getByRole('button', { name: 'Simplify' }));
    expect(mock.engine.simplifySelectedStrokes).toHaveBeenCalledTimes(1);

    fireEvent.click(within(group).getByRole('button', { name: 'Thin -' }));
    expect(mock.engine.adjustSelectedStrokeThickness).toHaveBeenCalledWith(0.85);

    fireEvent.click(within(group).getByRole('button', { name: 'Thick +' }));
    expect(mock.engine.adjustSelectedStrokeThickness).toHaveBeenCalledWith(1.18);

    const editBtn = within(group).getByRole('button', { name: 'Edit Curve' });
    expect((editBtn as HTMLButtonElement).disabled).toBe(false);
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(editBtn);
    expect(mock.engine.setCurveEditMode).toHaveBeenCalledWith(true);

    rerender(<BottomContextDock />);
    expect(screen.getByRole('button', { name: 'Edit Curve' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Curve' }));
    expect(mock.engine.setCurveEditMode).toHaveBeenCalledWith(false);

    // Multi-stroke selection disables Edit Curve
    mock.emitSnapshot({ selectedStrokeIds: ['stroke-1', 'stroke-2'], editingCurveStrokeId: null });
    rerender(<BottomContextDock />);
    expect(
      (screen.getByRole('button', { name: 'Edit Curve' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('exposes Projection, Radial Symmetry, Snap-to-Endpoint, and Eyedropper in TopBar and SettingsModal', () => {
    const mock = createMockEngine();
    attachEngine(mock);

    const { unmount } = render(
      <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const moreDialog = screen.getByRole('dialog', { name: 'More workspace options' });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Ortho' }));
    expect(mock.engine.toggleCameraProjection).toHaveBeenCalledTimes(1);

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Radial Symmetry' }));
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ enabled: true });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Radial count 8' }));
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ count: 8 });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Radial axis Z' }));
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ axis: 'z' });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Snap to Endpoints' }));
    expect(mock.engine.setSnapToEndpoint).toHaveBeenCalledWith(true);

    fireEvent.click(within(moreDialog).getByRole('button', { name: '3D Eyedropper' }));
    expect(mock.engine.setTool).toHaveBeenCalledWith('eyedropper');

    unmount();

    // SettingsModal Drawing + Shortcuts tabs
    useGuratStore.setState({ settingsOpen: true, settingsTab: 'drawing' });
    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'App Settings' });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Radial Symmetry' }));
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ enabled: false });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Radial axis X' }));
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ axis: 'x' });

    fireEvent.change(within(dialog).getByLabelText('Radial Symmetry Count'), {
      target: { value: '12' },
    });
    expect(mock.engine.setRadialSymmetry).toHaveBeenCalledWith({ count: 12 });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Snap to Endpoints' }));
    expect(mock.engine.setSnapToEndpoint).toHaveBeenCalledWith(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Perspective' }));
    expect(mock.engine.toggleCameraProjection).toHaveBeenCalledTimes(2);

    fireEvent.click(within(dialog).getByRole('tab', { name: 'Shortcuts' }));
    expect(within(dialog).getByText('3D Eyedropper')).toBeTruthy();
    expect(within(dialog).getByText('I')).toBeTruthy();
    expect(within(dialog).getByText('Orthographic / Perspective Toggle')).toBeTruthy();
    expect(within(dialog).getByText('O')).toBeTruthy();
  });

  it('wires Export OBJ and Timelapse Build in ExportModal with empty canvas guard', () => {
    const onExportOBJ = vi.fn();
    const onExportVideo = vi.fn();

    const { rerender } = render(
      <ExportModal
        open
        projectName="Chair Sketch"
        bookmarkCount={0}
        strokeCount={0}
        fillCount={0}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onExportOBJ={onExportOBJ}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
      />,
    );

    const timelapseEmpty = screen.getByRole('button', { name: /Timelapse Build/i });
    expect((timelapseEmpty as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Draw strokes to record a timelapse.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Export OBJ/i }));
    expect(onExportOBJ).toHaveBeenCalledTimes(1);

    rerender(
      <ExportModal
        open
        projectName="Chair Sketch"
        bookmarkCount={2}
        strokeCount={4}
        fillCount={1}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onExportOBJ={onExportOBJ}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
      />,
    );

    const timelapseReady = screen.getByRole('button', { name: /Timelapse Build/i });
    expect((timelapseReady as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(timelapseReady);
    expect(onExportVideo).toHaveBeenCalledWith({ mode: 'timelapse', durationSec: 5 });
  });

  it('renders Community3DPreviewModal with graceful WebGL fallback, actions, and Escape dismissal', () => {
    const project = createSampleProject();
    const onClose = vi.fn();
    const onOpenInStudio = vi.fn();
    const onDownloadGurat = vi.fn();

    render(
      <Community3DPreviewModal
        open
        title="Archway Study"
        authorName="Budi Santoso"
        authorUsername="budi3d"
        project={project}
        strokeCount={project.strokes.length}
        fillCount={project.fills.length}
        onClose={onClose}
        onOpenInStudio={onOpenInStudio}
        onDownloadGurat={onDownloadGurat}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Interactive 3D Preview' });
    expect(within(dialog).getByText('Archway Study')).toBeTruthy();
    expect(within(dialog).getByText('3D WebGL preview unavailable')).toBeTruthy();
    expect(within(dialog).getByText('Budi Santoso')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Auto-Spin' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Reset View' })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Download .gurat' }));
    expect(onDownloadGurat).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open in Studio' }));
    expect(onOpenInStudio).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens Community3DPreviewModal from unlocked artwork cards and keeps CommunityHub open on Escape', async () => {
    const sampleProject = createSampleProject();
    const serialized = serializeGuratProject(sampleProject);

    vi.spyOn(communityApi, 'listCommunityArtworks').mockResolvedValue({
      limit: 36,
      offset: 0,
      hasMore: false,
      artworks: [
        {
          id: 'art-unlocked',
          authorId: 'c1',
          author: { id: 'c1', username: 'budi3d', displayName: 'Budi Santoso', avatarUrl: null },
          title: 'Archway Study',
          description: 'Clean spatial arch',
          tags: [],
          accessLevel: 'free',
          isUnlocked: true,
          previewUrl: null,
          thumbnailUrl: null,
          downloadUrl: '/api/community/artworks/art-unlocked/download',
          strokeCount: 1,
          downloadsCount: 4,
          likesCount: 2,
          likedByMe: false,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 'art-locked',
          authorId: 'c2',
          author: { id: 'c2', username: 'rani3d', displayName: 'Rani', avatarUrl: null },
          title: 'Secret Temple',
          description: 'Subscriber piece',
          tags: [],
          accessLevel: 'subscribers',
          isUnlocked: false,
          previewUrl: null,
          thumbnailUrl: null,
          downloadUrl: '/api/community/artworks/art-locked/download',
          strokeCount: 10,
          downloadsCount: 1,
          likesCount: 9,
          likedByMe: false,
          createdAt: '2026-12-11T00:00:00.000Z',
          updatedAt: '2026-12-11T00:00:00.000Z',
        },
      ],
    });
    const downloadSpy = vi.spyOn(communityApi, 'downloadCommunityArtwork').mockResolvedValue({
      projectJson: serialized,
      filename: 'archway-study.gurat',
    });

    useGuratStore.setState({ communityOpen: true, communityInitialTab: 'artworks' });

    render(
      <CommunityHubModal
        onOpenArtworkInStudio={vi.fn()}
        onInstallCommunityBrush={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Preview 3D' })).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Preview 3D' }));
    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith('art-unlocked');
      expect(screen.getByRole('dialog', { name: 'Interactive 3D Preview' })).toBeTruthy();
    });

    // Escape closes only the preview dialog, keeping Community Hub open
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Interactive 3D Preview' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Gurat Community' })).toBeTruthy();
    expect(useGuratStore.getState().communityOpen).toBe(true);
  });

  it('contains zero em dashes across src/ui/, src/services/, and src/App.tsx', () => {
    const offenders: string[] = [];
    for (const [filePath, content] of Object.entries(sourceModules)) {
      if (content.includes('\u2014')) {
        offenders.push(filePath);
      }
    }
    expect(offenders).toEqual([]);
  });
});
