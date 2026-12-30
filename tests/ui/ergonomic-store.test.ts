import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

describe('useGuratStore ergonomic preferences & theme-backdrop sync', () => {
  let detach: (() => void) | null = null;

  afterEach(() => {
    detach?.();
    detach = null;
    window.localStorage.clear();
    useGuratStore.setState({
      theme: 'light',
      handedness: 'right',
      syncBackdropWithTheme: true,
      settingsOpen: false,
      settingsTab: 'workspace',
      openPopover: 'none',
    });
  });

  it('persists handedness and syncs 3D backdrop preset when toggling Light/Dark theme', () => {
    const events = new EventBus<GuratEngineEvents>();
    let snapshot: EngineSnapshot = createDefaultEngineSnapshot();

    const engine = {
      events,
      getSnapshot: () => snapshot,
      applyEnvironmentPreset: vi.fn((presetId: string) => {
        snapshot = {
          ...snapshot,
          environment: { ...snapshot.environment, presetId },
        };
        events.emit('snapshot', snapshot);
      }),
    } as unknown as GuratEngine & {
      applyEnvironmentPreset: ReturnType<typeof vi.fn>;
    };

    detach = useGuratStore.getState().attachEngine(engine);

    // Switch to Left-Handed (Kidal)
    useGuratStore.getState().setHandedness('left');
    expect(useGuratStore.getState().handedness).toBe('left');
    expect(document.documentElement.dataset.handedness).toBe('left');

    const stored = JSON.parse(window.localStorage.getItem('gurat-ui-prefs-v1') ?? '{}');
    expect(stored.handedness).toBe('left');

    // Toggle to Dark Mode -> syncs paper-white to dark-slate
    useGuratStore.getState().toggleTheme();
    expect(useGuratStore.getState().theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(engine.applyEnvironmentPreset).toHaveBeenCalledWith('dark-slate');

    // Toggle back to Light Mode -> syncs dark-slate to paper-white
    useGuratStore.getState().toggleTheme();
    expect(useGuratStore.getState().theme).toBe('light');
    expect(engine.applyEnvironmentPreset).toHaveBeenCalledWith('paper-white');

    // Turning sync off preserves backdrop independently
    engine.applyEnvironmentPreset.mockClear();
    useGuratStore.getState().setSyncBackdropWithTheme(false);
    useGuratStore.getState().setTheme('dark');
    expect(engine.applyEnvironmentPreset).not.toHaveBeenCalled();

    // openSettings closes open popovers and selects requested tab
    useGuratStore.getState().setOpenPopover('plane-guides');
    useGuratStore.getState().openSettings('canvas');
    expect(useGuratStore.getState().settingsOpen).toBe(true);
    expect(useGuratStore.getState().settingsTab).toBe('canvas');
    expect(useGuratStore.getState().openPopover).toBe('none');
  });
});
