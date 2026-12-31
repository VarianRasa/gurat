// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { CameraCubeWidget } from '../../src/ui/components/CameraCubeWidget';
import { TopBar } from '../../src/ui/components/TopBar';
import { TimelineBar } from '../../src/ui/components/TimelineBar';
import { StageDrawer } from '../../src/ui/components/StageDrawer';
import { BottomContextDock } from '../../src/ui/components/BottomContextDock';
import { validateExportedVideoBlob } from '../../src/engine/export/VideoExporter';

function makeMockEngine(overrides?: Partial<ReturnType<typeof createDefaultEngineSnapshot>>) {
  const snap = { ...createDefaultEngineSnapshot(), ...overrides };
  const toggleCameraProjection = vi.fn();
  const snapCamera = vi.fn();
  const setTool = vi.fn();
  const engine = {
    getSnapshot: () => snap,
    events: { on: () => () => {} },
    toggleCameraProjection,
    snapCamera,
    setTool,
    setTransformMode: vi.fn(),
    beginJoystickTransform: vi.fn(),
    applyJoystickTransform: vi.fn(),
    endJoystickTransform: vi.fn(),
    setAnimationEnabled: vi.fn(),
    setCurrentFrame: vi.fn(),
    stepAnimationFrame: vi.fn(),
    playAnimation: vi.fn(),
    pauseAnimation: vi.fn(),
  } as unknown as GuratEngine;
  return { engine, toggleCameraProjection, snapCamera };
}

afterEach(() => {
  cleanup();
  useGuratStore.setState({
    engine: null,
    snapshot: createDefaultEngineSnapshot(),
    stageOpen: false,
    timelineOpen: false,
    openPopover: 'none',
    canvasesRailOpen: false,
    bookmarksOpen: false,
  });
});

describe('UI/UX Responsive, Discoverability (IA), and Honest Feedback Regressions', () => {
  it('surfaces 1-click Persp/Ortho camera projection toggle on CameraCubeWidget', () => {
    const { engine, toggleCameraProjection } = makeMockEngine({
      cameraProjection: 'perspective',
    });
    const detach = useGuratStore.getState().attachEngine(engine);

    render(<CameraCubeWidget />);
    const btn = screen.getByRole('button', { name: /Camera projection: Perspective/i });
    expect(btn.textContent?.trim()).toBe('Persp');
    expect(btn.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(btn);
    expect(toggleCameraProjection).toHaveBeenCalledTimes(1);
    detach();
  });

  it('surfaces direct Timeline toggle & Stage label in TopBar and direct Export button inside TimelineBar', () => {
    const { engine } = makeMockEngine();
    const detach = useGuratStore.getState().attachEngine(engine);
    const onOpenExport = vi.fn();

    render(
      <>
        <TopBar onOpenGallery={() => {}} onOpenExport={onOpenExport} onQuickSave={() => {}} />
        <TimelineBar onOpenExport={onOpenExport} />
      </>,
    );

    const stageBtn = screen.getByRole('button', { name: 'Stage' });
    expect(stageBtn.textContent).toContain('Stage');

    const timelineBtn = screen.getByRole('button', { name: 'Timeline' });
    fireEvent.click(timelineBtn);
    expect(useGuratStore.getState().timelineOpen).toBe(true);

    const exportFromTimeline = screen.getByRole('button', { name: 'Export Animation' });
    fireEvent.click(exportFromTimeline);
    expect(onOpenExport).toHaveBeenCalledTimes(1);
    detach();
  });

  it('supports collapsible half-height mobile bottom sheet on StageDrawer and minimize/expand on BottomContextDock', () => {
    const { engine } = makeMockEngine({
      selectedGuideId: 'guide-1',
      guides: [
        {
          id: 'guide-1',
          name: 'Cube 1',
          type: 'primitive',
          primitiveKind: 'cube',
          visible: true,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });
    const detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.setState({ stageOpen: true, stageTab: 'resources' });
    });

    render(
      <>
        <StageDrawer />
        <BottomContextDock />
      </>,
    );

    // StageDrawer starts compact (half-height on mobile) and can expand/compact
    const expandStage = screen.getByRole('button', { name: 'Expand sheet height' });
    expect(expandStage.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(expandStage);
    expect(
      screen.getByRole('button', { name: 'Half-height sheet' }).getAttribute('aria-expanded'),
    ).toBe('true');

    // BottomContextDock can minimize to keep canvas clear and expand back
    const minBtn = screen.getByRole('button', { name: 'Minimize transform panel' });
    expect(screen.getByLabelText('Transform Joystick')).toBeTruthy();
    fireEvent.click(minBtn);
    expect(screen.queryByLabelText('Transform Joystick')).toBeNull();

    const expandDock = screen.getByRole('button', { name: 'Expand transform panel' });
    fireEvent.click(expandDock);
    expect(screen.getByLabelText('Transform Joystick')).toBeTruthy();
    detach();
  });

  it('rejects 110-byte / headerless corrupt WebM blobs so Video saved is never shown dishonestly', async () => {
    const tiny110 = new Blob([new Uint8Array(110)], { type: 'video/webm;codecs=vp9' });
    const res110 = await validateExportedVideoBlob(tiny110);
    expect(res110.ok).toBe(false);

    const fakeHeader = new Blob([new Uint8Array(2048)], { type: 'video/webm' });
    const resBadHeader = await validateExportedVideoBlob(fakeHeader);
    expect(resBadHeader.ok).toBe(false);

    const validBytes = new Uint8Array(2048);
    validBytes[0] = 0x1a;
    validBytes[1] = 0x45;
    validBytes[2] = 0xdf;
    validBytes[3] = 0xa3;
    // "webm" DocType + Matroska Cluster ID 0x1F 0x43 0xB6 0x75
    validBytes.set([0x77, 0x65, 0x62, 0x6d], 20);
    validBytes.set([0x1f, 0x43, 0xb6, 0x75], 64);
    const validWebm = new Blob([validBytes], { type: 'video/webm;codecs=vp9' });
    const resValid = await validateExportedVideoBlob(validWebm);
    expect(resValid.ok).toBe(true);

    // Header-only WebM (EBML + "webm" but zero Cluster IDs) even if > 512 bytes must be rejected
    const headerOnly = new Uint8Array(600);
    headerOnly.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    headerOnly.set([0x77, 0x65, 0x62, 0x6d], 20);
    const resHeaderOnly = await validateExportedVideoBlob(
      new Blob([headerOnly], { type: 'video/webm' }),
    );
    expect(resHeaderOnly.ok).toBe(false);
  });
});
