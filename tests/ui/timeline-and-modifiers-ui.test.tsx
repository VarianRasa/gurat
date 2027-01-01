// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { AnimationConfig, AnimationFps, GroupModifiers } from '../../src/engine/core/types';
import {
  createDefaultGroupModifiers,
  normalizeGroupModifiers,
} from '../../src/engine/stage/StageManager';
import { BookmarksBar } from '../../src/ui/components/BookmarksBar';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { ExportModal } from '../../src/ui/components/ExportModal';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { TimelineBar } from '../../src/ui/components/TimelineBar';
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
    setAnimationEnabled: vi.fn((enabled: boolean) =>
      emitSnapshot({ animation: { ...snapshot.animation, enabled } }),
    ),
    setCurrentFrame: vi.fn((frameIndex: number) =>
      emitSnapshot({ animation: { ...snapshot.animation, currentFrame: frameIndex } }),
    ),
    stepAnimationFrame: vi.fn((dir: 'prev' | 'next') => {
      const count = snapshot.animation.frameCount;
      const next =
        dir === 'next'
          ? (snapshot.animation.currentFrame + 1) % count
          : (snapshot.animation.currentFrame - 1 + count) % count;
      emitSnapshot({ animation: { ...snapshot.animation, currentFrame: next } });
    }),
    setAnimationFps: vi.fn((fps: AnimationFps) =>
      emitSnapshot({ animation: { ...snapshot.animation, fps } }),
    ),
    setOnionSkin: vi.fn((patch: Partial<AnimationConfig>) =>
      emitSnapshot({ animation: { ...snapshot.animation, ...patch } }),
    ),
    playAnimation: vi.fn(() => emitSnapshot({ isPlayingAnimation: true })),
    pauseAnimation: vi.fn(() => emitSnapshot({ isPlayingAnimation: false })),
    addAnimationFrame: vi.fn(() =>
      emitSnapshot({
        animation: {
          ...snapshot.animation,
          frameCount: snapshot.animation.frameCount + 1,
          currentFrame: snapshot.animation.currentFrame + 1,
        },
      }),
    ),
    duplicateCurrentFrame: vi.fn(() =>
      emitSnapshot({
        animation: {
          ...snapshot.animation,
          frameCount: snapshot.animation.frameCount + 1,
          currentFrame: snapshot.animation.currentFrame + 1,
        },
      }),
    ),
    clearCurrentFrame: vi.fn(() =>
      emitSnapshot({
        populatedFrames: snapshot.populatedFrames.filter(
          (f) => f !== snapshot.animation.currentFrame,
        ),
      }),
    ),
    assignSelectedToCurrentFrame: vi.fn(),
    makeSelectedStatic: vi.fn(),
    setGroupModifiers: vi.fn(
      (
        groupId: string,
        patch: Partial<GroupModifiers>,
        _options?: { recordHistory?: boolean },
      ) => {
        emitSnapshot({
          groups: snapshot.groups.map((g) =>
            g.id === groupId
              ? { ...g, modifiers: normalizeGroupModifiers(patch, g.modifiers) }
              : g,
          ),
        });
      },
    ),
    setGroupVisibility: vi.fn(),
    setGroupLocked: vi.fn(),
    setActiveGroup: vi.fn(),
    setGroupColor: vi.fn(),
    createGroup: vi.fn(),
    renameGroup: vi.fn(),
    setTool: vi.fn(),
    setSelectDragMode: vi.fn(),
    setTransformMode: vi.fn(),
    setShowGizmo: vi.fn(),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    setFocalLengthMm: vi.fn(),
    toggleCameraProjection: vi.fn(),
    setMirror: vi.fn(),
    setRadialSymmetry: vi.fn(),
    setSnapToEndpoint: vi.fn(),
    setContextFade: vi.fn(),
    setTouchOrbitMode: vi.fn(),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot, getSnapshot: () => snapshot };
}

function attachEngine(handle: ReturnType<typeof createMockEngine>) {
  return useGuratStore.getState().attachEngine(handle.engine);
}

describe('Paket 3B: TimelineBar, Group Modifiers & Animation Export UI', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      stageTab: 'groups',
      canvasesRailOpen: false,
      bookmarksOpen: false,
      timelineOpen: false,
      handedness: 'right',
      theme: 'light',
      settingsOpen: false,
      settingsTab: 'workspace',
      toastMessage: null,
    });
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
    vi.restoreAllMocks();
  });

  it('mutually coordinates timelineOpen and bookmarksOpen and hides BookmarksBar when timeline is open', () => {
    const mock = createMockEngine({
      bookmarks: [
        {
          id: 'bm-1',
          name: 'Hero Shot',
          camera: {
            target: [0, 0, 0],
            azimuth: 0,
            polar: 1,
            distance: 6,
            fov: 37.8,
          },
          thumbnailDataUrl: null,
          transitionMs: 800,
        },
      ],
    });
    detach = attachEngine(mock);

    const { rerender } = render(
      <>
        <BookmarksBar />
        <TimelineBar />
      </>,
    );

    // Bookmarks visible initially because a bookmark exists
    expect(screen.getByRole('region', { name: 'Camera bookmarks' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Animation Timeline' })).toBeNull();

    // Opening Timeline closes Bookmarks and hides BookmarksBar
    act(() => {
      useGuratStore.getState().setBookmarksOpen(true);
      useGuratStore.getState().setTimelineOpen(true);
    });
    expect(useGuratStore.getState().timelineOpen).toBe(true);
    expect(useGuratStore.getState().bookmarksOpen).toBe(false);

    rerender(
      <>
        <BookmarksBar />
        <TimelineBar />
      </>,
    );
    expect(screen.queryByRole('region', { name: 'Camera bookmarks' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Animation Timeline' })).toBeTruthy();

    // toggleBookmarks closes Timeline and restores BookmarksBar
    act(() => {
      useGuratStore.getState().toggleBookmarks();
    });
    expect(useGuratStore.getState().bookmarksOpen).toBe(true);
    expect(useGuratStore.getState().timelineOpen).toBe(false);

    // toggleTimeline reopens Timeline and closes Bookmarks
    act(() => {
      useGuratStore.getState().toggleTimeline();
    });
    expect(useGuratStore.getState().timelineOpen).toBe(true);
    expect(useGuratStore.getState().bookmarksOpen).toBe(false);
  });

  it('wires all TimelineBar controls to real GuratEngine methods', () => {
    const baseAnim = createDefaultEngineSnapshot().animation;
    const mock = createMockEngine({
      animation: {
        ...baseAnim,
        enabled: false,
        frameCount: 6,
        fps: 12,
        currentFrame: 0,
        onionSkinEnabled: true,
        onionSkinBefore: 1,
        onionSkinAfter: 1,
        onionSkinOpacity: 0.25,
      },
      populatedFrames: [0, 3],
      selectedStrokeIds: [],
      selectedFillIds: [],
    });
    detach = attachEngine(mock);
    useGuratStore.setState({ timelineOpen: true });

    const { rerender } = render(<TimelineBar />);
    const bar = screen.getByRole('region', { name: 'Animation Timeline' });

    // Frame counter
    expect(within(bar).getByLabelText('Frame counter').textContent).toBe('F 1 / 6');

    // Mode toggle Static Mode -> Frame Mode
    const modeBtn = within(bar).getByRole('button', { name: 'Switch to Frame Mode' });
    fireEvent.click(modeBtn);
    expect(mock.engine.setAnimationEnabled).toHaveBeenCalledWith(true);

    rerender(<TimelineBar />);
    expect(within(bar).getByRole('button', { name: 'Switch to Static Mode' })).toBeTruthy();

    // Transport controls
    fireEvent.click(within(bar).getByRole('button', { name: 'Play animation' }));
    expect(mock.engine.playAnimation).toHaveBeenCalledTimes(1);

    rerender(<TimelineBar />);
    fireEvent.click(within(bar).getByRole('button', { name: 'Pause animation' }));
    expect(mock.engine.pauseAnimation).toHaveBeenCalledTimes(1);

    fireEvent.click(within(bar).getByRole('button', { name: 'Next frame' }));
    expect(mock.engine.stepAnimationFrame).toHaveBeenCalledWith('next');

    fireEvent.click(within(bar).getByRole('button', { name: 'Previous frame' }));
    expect(mock.engine.stepAnimationFrame).toHaveBeenCalledWith('prev');

    // Clicking populated frame cell 4
    fireEvent.click(within(bar).getByRole('button', { name: 'Frame 4 (has artwork)' }));
    expect(mock.engine.setCurrentFrame).toHaveBeenCalledWith(3);

    rerender(<TimelineBar />);
    expect(within(bar).getByLabelText('Frame counter').textContent).toBe('F 4 / 6');

    // Clear frame enabled on populated frame 4 (index 3)
    fireEvent.click(within(bar).getByRole('button', { name: 'Clear frame' }));
    expect(mock.engine.clearCurrentFrame).toHaveBeenCalledTimes(1);

    // Clear frame now disabled when frame 4 is empty
    rerender(<TimelineBar />);
    expect((within(bar).getByRole('button', { name: 'Clear frame' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // Add and Duplicate frame
    fireEvent.click(within(bar).getByRole('button', { name: 'Add frame' }));
    expect(mock.engine.addAnimationFrame).toHaveBeenCalledTimes(1);

    fireEvent.click(within(bar).getByRole('button', { name: 'Duplicate frame' }));
    expect(mock.engine.duplicateCurrentFrame).toHaveBeenCalledTimes(1);

    // To Frame / Static hidden when nothing selected
    expect(within(bar).queryByRole('button', { name: 'Assign selected to current frame' })).toBeNull();
    expect(within(bar).queryByRole('button', { name: 'Make selected static' })).toBeNull();

    // Visible and wired when strokes/fills selected
    act(() => {
      mock.emitSnapshot({ selectedStrokeIds: ['stroke-1'] });
    });
    rerender(<TimelineBar />);

    fireEvent.click(within(bar).getByRole('button', { name: 'Assign selected to current frame' }));
    expect(mock.engine.assignSelectedToCurrentFrame).toHaveBeenCalledTimes(1);

    fireEvent.click(within(bar).getByRole('button', { name: 'Make selected static' }));
    expect(mock.engine.makeSelectedStatic).toHaveBeenCalledTimes(1);

    // FPS selector
    fireEvent.click(within(bar).getByRole('button', { name: '24 FPS' }));
    expect(mock.engine.setAnimationFps).toHaveBeenCalledWith(24);
    fireEvent.click(within(bar).getByRole('button', { name: '6 FPS' }));
    expect(mock.engine.setAnimationFps).toHaveBeenCalledWith(6);

    // Onion skin quick toggle
    fireEvent.click(within(bar).getByRole('button', { name: 'Onion skin' }));
    expect(mock.engine.setOnionSkin).toHaveBeenCalledWith({ onionSkinEnabled: false });

    // Onion skin settings popover
    fireEvent.click(within(bar).getByRole('button', { name: 'Onion skin settings' }));
    const onionDialog = screen.getByRole('dialog', { name: 'Onion skin settings' });

    const onionSwitch = within(onionDialog).getByRole('switch', { name: 'Enable onion skin' });
    expect(onionSwitch.className).toContain('h-10');
    fireEvent.click(onionSwitch);
    expect(mock.engine.setOnionSkin).toHaveBeenCalledWith({ onionSkinEnabled: true });

    fireEvent.change(within(onionDialog).getByLabelText('Onion skin before frames'), {
      target: { value: '3' },
    });
    expect(mock.engine.setOnionSkin).toHaveBeenCalledWith({ onionSkinBefore: 3 });

    fireEvent.change(within(onionDialog).getByLabelText('Onion skin after frames'), {
      target: { value: '2' },
    });
    expect(mock.engine.setOnionSkin).toHaveBeenCalledWith({ onionSkinAfter: 2 });

    fireEvent.change(within(onionDialog).getByLabelText('Onion skin opacity'), {
      target: { value: '0.45' },
    });
    expect(mock.engine.setOnionSkin).toHaveBeenCalledWith({ onionSkinOpacity: 0.45 });

    // Close button
    fireEvent.click(within(bar).getByRole('button', { name: 'Close Timeline' }));
    expect(useGuratStore.getState().timelineOpen).toBe(false);
  });

  it('mirrors TimelineBar in Kidal mode and lifts BottomContextDock and StageDrawer to prevent overlap', () => {
    const mock = createMockEngine({
      selectedStrokeIds: ['stroke-1'],
    });
    detach = attachEngine(mock);
    useGuratStore.setState({ timelineOpen: true, stageOpen: true, handedness: 'left' });

    render(
      <>
        <TimelineBar />
        <BottomContextDock />
        <StageDrawer />
      </>,
    );

    const timeline = screen.getByRole('region', { name: 'Animation Timeline' });
    expect(timeline.className).toContain('sm:left-[168px]');
    expect(timeline.className).toContain('max-md:hidden');

    const dock = screen.getByLabelText('Transform controls');
    expect(dock.className).toContain('lg:bottom-[84px]');

    const stage = screen.getByLabelText('Stage panel');
    expect(stage.className).toContain('md:bottom-[276px]');
  });

  it('expands per-group Modifiers panel in StageDrawer and wires Line Boil, Build-On, Ink Outline, and Reset FX', () => {
    const mock = createMockEngine();
    detach = attachEngine(mock);
    useGuratStore.setState({ stageOpen: true, stageTab: 'groups' });

    render(<StageDrawer />);

    // Expand FX panel for Group 1 via the three-dots menu
    fireEvent.click(screen.getByRole('button', { name: 'Options for Group 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Modifiers for Group 1' }));
    const panel = screen.getByRole('region', { name: 'Modifiers panel for Group 1' });

    // Sliders disabled while modifier toggles are off
    expect(
      (within(panel).getByLabelText('Line Boil amplitude for Group 1') as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (within(panel).getByLabelText('Build-On progress for Group 1') as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (within(panel).getByLabelText('Ink Outline width for Group 1') as HTMLInputElement).disabled,
    ).toBe(true);
    expect(within(panel).queryByRole('button', { name: 'Reset FX for Group 1' })).toBeNull();

    // 1. Line Boil (live slider drag previews without history, release commits once)
    const boilToggle = within(panel).getByRole('switch', { name: 'Line Boil for Group 1' });
    expect(boilToggle.className).toContain('min-h-10');
    fireEvent.click(boilToggle);
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith('group-1', { boilEnabled: true });

    const boilAmpInput = within(panel).getByLabelText('Line Boil amplitude for Group 1');
    fireEvent.change(boilAmpInput, { target: { value: '0.04' } });
    fireEvent.change(boilAmpInput, { target: { value: '0.06' } });
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith(
      'group-1',
      { boilAmplitude: 0.04 },
      { recordHistory: false },
    );
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith(
      'group-1',
      { boilAmplitude: 0.06 },
      { recordHistory: false },
    );
    fireEvent.pointerUp(boilAmpInput);
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith('group-1', {
      boilAmplitude: 0.06,
    });

    const boilSpeedInput = within(panel).getByLabelText('Line Boil speed for Group 1');
    fireEvent.change(boilSpeedInput, { target: { value: '16' } });
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith(
      'group-1',
      { boilSpeed: 16 },
      { recordHistory: false },
    );
    fireEvent.pointerUp(boilSpeedInput);
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith('group-1', { boilSpeed: 16 });

    // 2. Build-On Reveal
    const buildOnToggle = within(panel).getByRole('switch', { name: 'Build-On for Group 1' });
    expect(buildOnToggle.className).toContain('min-h-10');
    fireEvent.click(buildOnToggle);
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith('group-1', { buildOnEnabled: true });

    const buildOnInput = within(panel).getByLabelText('Build-On progress for Group 1');
    fireEvent.change(buildOnInput, { target: { value: '0.42' } });
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith(
      'group-1',
      { buildOnProgress: 0.42 },
      { recordHistory: false },
    );
    fireEvent.pointerUp(buildOnInput);
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith('group-1', {
      buildOnProgress: 0.42,
    });

    // 3. Ink Outline
    const outlineToggle = within(panel).getByRole('switch', { name: 'Ink Outline for Group 1' });
    expect(outlineToggle.className).toContain('min-h-10');
    fireEvent.click(outlineToggle);
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith('group-1', { outlineEnabled: true });

    const outlineColorInput = within(panel).getByLabelText('Ink Outline color for Group 1');
    expect(outlineColorInput.className).toContain('h-10');
    fireEvent.change(outlineColorInput, { target: { value: '#ff0055' } });
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith(
      'group-1',
      { outlineColor: '#ff0055' },
      { recordHistory: false },
    );
    fireEvent.blur(outlineColorInput);
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith('group-1', {
      outlineColor: '#ff0055',
    });

    const outlineWidthInput = within(panel).getByLabelText('Ink Outline width for Group 1');
    fireEvent.change(outlineWidthInput, { target: { value: '1.65' } });
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith(
      'group-1',
      { outlineWidth: 1.65 },
      { recordHistory: false },
    );
    fireEvent.pointerUp(outlineWidthInput);
    expect(mock.engine.setGroupModifiers).toHaveBeenLastCalledWith('group-1', {
      outlineWidth: 1.65,
    });

    // Reset FX restores defaults
    const resetFxBtn = within(panel).getByRole('button', { name: 'Reset FX for Group 1' });
    expect(resetFxBtn.className).toContain('min-h-10');
    fireEvent.click(resetFxBtn);
    expect(mock.engine.setGroupModifiers).toHaveBeenCalledWith(
      'group-1',
      createDefaultGroupModifiers(),
    );
  });

  it('disables Animation Sequence (WebM) in ExportModal when empty and exports mode animation when populated', () => {
    const onExportVideo = vi.fn();

    const { rerender } = render(
      <ExportModal
        open
        projectName="Bounce Ball"
        strokeCount={2}
        populatedFrameCount={0}
        animationFps={12}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
      />,
    );

    const animBtnDisabled = screen.getByRole('button', {
      name: /Animation Sequence \(WebM\)/i,
    }) as HTMLButtonElement;
    expect(animBtnDisabled.disabled).toBe(true);
    expect(
      screen.getByText('Enable Animation Timeline and draw on at least 1 frame first.'),
    ).toBeTruthy();

    rerender(
      <ExportModal
        open
        projectName="Bounce Ball"
        strokeCount={4}
        populatedFrameCount={5}
        animationFps={24}
        onClose={vi.fn()}
        onExportImage={vi.fn()}
        onExportGLB={vi.fn()}
        onSaveGurat={vi.fn()}
        onExportVideo={onExportVideo}
      />,
    );

    const animBtn = screen.getByRole('button', {
      name: /Animation Sequence \(WebM\)/i,
    }) as HTMLButtonElement;
    expect(animBtn.disabled).toBe(false);
    expect(animBtn.textContent).toContain('5 animated frames at 24 FPS');

    fireEvent.click(animBtn);
    expect(onExportVideo).toHaveBeenCalledWith({ mode: 'animation', durationSec: 5 });
  });

  it('exposes Animation Timeline toggle in TopBar More menu and documents animation shortcuts in SettingsModal', () => {
    const mock = createMockEngine({
      animation: {
        ...createDefaultEngineSnapshot().animation,
        enabled: true,
        currentFrame: 2,
      },
    });
    detach = attachEngine(mock);

    const { unmount } = render(
      <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const moreDialog = screen.getByRole('dialog', { name: 'More workspace options' });
    const animToggle = within(moreDialog).getByRole('button', { name: 'Animation Timeline' });
    expect(animToggle.textContent).toContain('F3');
    fireEvent.click(animToggle);
    expect(useGuratStore.getState().timelineOpen).toBe(true);
    expect(useGuratStore.getState().openPopover).toBe('none');

    unmount();

    useGuratStore.setState({ settingsOpen: true, settingsTab: 'shortcuts' });
    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);
    expect(screen.getByText('Toggle Animation Timeline')).toBeTruthy();
    expect(screen.getByText('Alt + A')).toBeTruthy();
    expect(screen.getByText('Previous animation frame')).toBeTruthy();
    expect(screen.getByText('Next animation frame')).toBeTruthy();
  });

  it('contains zero em dashes across src/ui/, src/services/, and src/App.tsx', () => {
    const offending: string[] = [];
    for (const [filePath, source] of Object.entries(sourceModules)) {
      if (source.includes('\u2014')) {
        offending.push(filePath);
      }
    }
    expect(offending).toEqual([]);
  });
});
