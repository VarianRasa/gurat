import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { BrushSidebar } from '../../src/ui/components/BrushSidebar';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { TopBar } from '../../src/ui/components/TopBar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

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
    setDefaultPlaneMode: vi.fn((defaultPlaneMode: EngineSnapshot['defaultPlaneMode']) =>
      emitSnapshot({ defaultPlaneMode }),
    ),
    setSnapToEndpoint: vi.fn((snapToEndpoint: boolean) =>
      emitSnapshot({
        snapToEndpoint,
        smartSnap: { ...snapshot.smartSnap, snapToEndpoints: snapToEndpoint },
      }),
    ),
    setSmartSnap: vi.fn((patch: Partial<EngineSnapshot['smartSnap']>) =>
      emitSnapshot({ smartSnap: { ...snapshot.smartSnap, ...patch } }),
    ),
    setDepthAnchorMode: vi.fn((mode: EngineSnapshot['depthAnchor']['mode']) =>
      emitSnapshot({
        depthAnchor: {
          ...snapshot.depthAnchor,
          mode,
          lockedPoint: mode === 'locked' ? [1, 2, 3] : snapshot.depthAnchor.lockedPoint,
          sourceLabel: mode === 'locked' ? 'Last Stroke' : snapshot.depthAnchor.sourceLabel,
          pickingDepth: false,
        },
      }),
    ),
    lockDepthToLastStroke: vi.fn(() => {
      emitSnapshot({
        depthAnchor: {
          mode: 'locked',
          lockedPoint: [0.5, 1.2, 2.0],
          sourceLabel: 'Last Stroke',
          pickingDepth: false,
        },
      });
      return true;
    }),
    setPickDepthMode: vi.fn((pickingDepth: boolean) =>
      emitSnapshot({
        depthAnchor: { ...snapshot.depthAnchor, pickingDepth },
      }),
    ),
    setBrushSize: vi.fn(),
    setBrushOpacity: vi.fn(),
    setMirror: vi.fn(),
    setRadialSymmetry: vi.fn(),
    setGuideLock: vi.fn(),
    setIsolateGuide: vi.fn(),
    startDrawGuideMode: vi.fn(),
    setContextFade: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    setPressureEnabled: vi.fn(),
    setStabilization: vi.fn(),
    setNavigationMode: vi.fn(),
    setAdaptiveInputSettings: vi.fn(),
    updateEnvironment: vi.fn(),
    toggleCameraProjection: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  };

  return { engine: engine as unknown as GuratEngine, raw: engine, events };
}

describe('Smart 3D Snap & Depth Lock UI Controls', () => {
  beforeEach(() => {
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      settingsOpen: false,
      settingsTab: 'drawing',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('wires Depth Anchor, Pick Depth, Match Last, and Smart Snap inside Plane & Guides popover', () => {
    const mock = createMockEngine();
    const detach = useGuratStore.getState().attachEngine(mock.engine);

    render(<BrushSidebar />);

    fireEvent.click(screen.getByRole('button', { name: 'Plane & Guides (3D)' }));
    const popover = screen.getByRole('region', { name: 'Plane & Guides' });

    fireEvent.click(within(popover).getByRole('button', { name: 'Depth Anchor Lock' }));
    expect(mock.raw.setDepthAnchorMode).toHaveBeenCalledWith('locked');

    fireEvent.click(within(popover).getByRole('button', { name: 'Match Last Stroke Depth' }));
    expect(mock.raw.lockDepthToLastStroke).toHaveBeenCalledTimes(1);
    expect(within(popover).getByText('Last Stroke')).toBeTruthy();

    fireEvent.click(within(popover).getByRole('button', { name: 'Smart 3D Snap' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ enabled: false });

    fireEvent.click(within(popover).getByRole('button', { name: 'Auto-Connect Stroke Ends' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ autoConnectEnd: false });

    fireEvent.click(within(popover).getByRole('button', { name: 'Pick Stroke Depth' }));
    expect(mock.raw.setPickDepthMode).toHaveBeenCalledWith(true);

    detach();
  });

  it('exposes Smart 3D Snap, Lock 3D Depth, and Pick Stroke Depth in TopBar More menu', () => {
    const mock = createMockEngine();
    const detach = useGuratStore.getState().attachEngine(mock.engine);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const moreDialog = screen.getByRole('dialog', { name: 'More workspace options' });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Smart 3D Snap' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ enabled: false });

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Lock 3D Depth' }));
    expect(mock.raw.setDepthAnchorMode).toHaveBeenCalledWith('locked');

    fireEvent.click(within(moreDialog).getByRole('button', { name: 'Pick Stroke Depth' }));
    expect(mock.raw.setPickDepthMode).toHaveBeenCalledWith(true);

    detach();
  });

  it('calibrates Touch, Stylus, and Mouse magnet radii and documents J/K shortcuts in SettingsModal', () => {
    const mock = createMockEngine();
    const detach = useGuratStore.getState().attachEngine(mock.engine);
    useGuratStore.setState({ settingsOpen: true, settingsTab: 'drawing' });

    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'App Settings' });

    fireEvent.click(within(dialog).getByRole('switch', { name: 'Smart 3D Magnet Snap' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ enabled: false });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Lock Depth' }));
    expect(mock.raw.setDepthAnchorMode).toHaveBeenCalledWith('locked');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Snap Curves' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ snapToStrokes: false });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Anchor Depth' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ autoAnchorDepth: false });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Connect Ends' }));
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ autoConnectEnd: false });

    fireEvent.change(within(dialog).getByLabelText('Touch Magnet Radius'), {
      target: { value: '34' },
    });
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ touchRadiusPx: 34 });

    fireEvent.change(within(dialog).getByLabelText('Stylus Magnet Radius'), {
      target: { value: '20' },
    });
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ stylusRadiusPx: 20 });

    fireEvent.change(within(dialog).getByLabelText('Mouse Magnet Radius'), {
      target: { value: '18' },
    });
    expect(mock.raw.setSmartSnap).toHaveBeenCalledWith({ mouseRadiusPx: 18 });

    fireEvent.click(within(dialog).getByRole('tab', { name: 'Shortcuts' }));
    expect(within(dialog).getByText('Toggle Smart 3D Snap')).toBeTruthy();
    expect(within(dialog).getByText('Toggle 3D Depth Lock')).toBeTruthy();
    expect(within(dialog).getByText('Pick 3D Depth from stroke')).toBeTruthy();
    expect(within(dialog).getByText('Smart 3D Snap & Depth Lock')).toBeTruthy();
    expect(within(dialog).getByText('Preview 3D Snap point')).toBeTruthy();

    detach();
  });
});
