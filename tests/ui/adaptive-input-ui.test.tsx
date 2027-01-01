import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import {
  createDefaultAdaptiveInputSettings,
  sanitizeAdaptiveInputSettings,
  type AdaptiveInputSettings,
} from '../../src/engine/input/AdaptivePressureEngine';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { BrushLibraryPopover } from '../../src/ui/components/BrushLibraryPopover';

const PREFS_STORAGE_KEY = 'gurat-ui-prefs-v1';

function createAdaptiveMockEngine(initial?: Partial<EngineSnapshot>) {
  const events = new EventBus<GuratEngineEvents>();
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...initial,
  };

  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    events.emit('snapshot', snapshot);
  };

  const setAdaptiveInputSettings = vi.fn((patch: Partial<AdaptiveInputSettings>) => {
    const next = sanitizeAdaptiveInputSettings({
      ...snapshot.adaptiveInputSettings,
      ...patch,
    });
    emitSnapshot({ adaptiveInputSettings: next });
  });

  const engine = {
    events,
    getSnapshot: () => snapshot,
    setPressureEnabled: vi.fn((pressureEnabled: boolean) => emitSnapshot({ pressureEnabled })),
    setStabilization: vi.fn((stabilization: number) => emitSnapshot({ stabilization })),
    setAdaptiveInputSettings,
    setBrush: vi.fn((brushId: string) => emitSnapshot({ brushId })),
    setBrushDimensionMode: vi.fn((brushDimensionMode: EngineSnapshot['brushDimensionMode']) =>
      emitSnapshot({ brushDimensionMode }),
    ),
    applyEnvironmentPreset: vi.fn(),
  } as unknown as GuratEngine & {
    setAdaptiveInputSettings: ReturnType<typeof vi.fn>;
  };

  return { engine, events, emitSnapshot, setAdaptiveInputSettings };
}

describe('Adaptive Input Persistence & Per-Device Pressure UI', () => {
  let detach: (() => void) | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      theme: 'light',
      handedness: 'right',
      syncBackdropWithTheme: true,
      adaptiveInputSettings: createDefaultAdaptiveInputSettings(),
      settingsOpen: false,
      settingsTab: 'drawing',
    });
  });

  afterEach(() => {
    detach?.();
    detach = null;
    cleanup();
    window.localStorage.clear();
  });

  it('persists adaptiveInputSettings in gurat-ui-prefs-v1 and applies them on attachEngine', () => {
    useGuratStore.getState().updateAdaptiveInputSettings({
      stylusCurve: 'firm',
      stylusTiltSensitivity: 1.45,
      stylusOnlyDraw: true,
      touchPressureMode: 'velocity',
      touchMinPressure: 0.45,
      mousePressureMode: 'taper-only',
      mouseVelocityResponse: 0.5,
    });

    const storedAfterUpdate = JSON.parse(
      window.localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}',
    );
    expect(storedAfterUpdate.adaptiveInputSettings).toMatchObject({
      stylusCurve: 'firm',
      stylusTiltSensitivity: 1.45,
      stylusOnlyDraw: true,
      touchPressureMode: 'velocity',
      touchMinPressure: 0.45,
      mousePressureMode: 'taper-only',
      mouseVelocityResponse: 0.5,
    });

    // Theme/handedness updates keep adaptiveInputSettings intact in storage
    useGuratStore.getState().setHandedness('left');
    const storedAfterHandedness = JSON.parse(
      window.localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}',
    );
    expect(storedAfterHandedness.handedness).toBe('left');
    expect(storedAfterHandedness.adaptiveInputSettings.stylusCurve).toBe('firm');

    const { engine, setAdaptiveInputSettings } = createAdaptiveMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    expect(setAdaptiveInputSettings).toHaveBeenCalledTimes(1);
    expect(setAdaptiveInputSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        stylusCurve: 'firm',
        stylusTiltSensitivity: 1.45,
        stylusOnlyDraw: true,
        touchPressureMode: 'velocity',
        mousePressureMode: 'taper-only',
      }),
    );
    expect(useGuratStore.getState().snapshot.adaptiveInputSettings.stylusCurve).toBe('firm');

    // Reset restores defaults and pushes to engine + storage
    useGuratStore.getState().resetAdaptiveInputSettings();
    const defaults = createDefaultAdaptiveInputSettings();
    expect(useGuratStore.getState().adaptiveInputSettings).toEqual(defaults);
    expect(setAdaptiveInputSettings).toHaveBeenLastCalledWith(defaults);

    const storedAfterReset = JSON.parse(
      window.localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}',
    );
    expect(storedAfterReset.adaptiveInputSettings).toEqual(defaults);
  });

  it('loads legacy gurat-ui-prefs-v1 without adaptiveInputSettings cleanly using defaults', async () => {
    window.localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        theme: 'dark',
        handedness: 'left',
        syncBackdropWithTheme: false,
      }),
    );

    vi.resetModules();
    const freshStoreModule = await import('../../src/ui/store/useGuratStore');
    const state = freshStoreModule.useGuratStore.getState();
    expect(state.theme).toBe('dark');
    expect(state.handedness).toBe('left');
    expect(state.adaptiveInputSettings).toEqual(createDefaultAdaptiveInputSettings());
  });

  it('renders SettingsModal Drawing tab adaptive input controls and updates store + engine', () => {
    const { engine, emitSnapshot, setAdaptiveInputSettings } = createAdaptiveMockEngine({
      activeInputDevice: 'pen',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().openSettings('drawing');
    });

    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    // Live active input indicator highlights Stylus when activeInputDevice is 'pen'
    const status = screen.getByRole('status', { name: /active input device/i });
    const stylusChip = status.querySelector('[data-input-device="pen"]');
    const touchChip = status.querySelector('[data-input-device="touch"]');
    const mouseChip = status.querySelector('[data-input-device="mouse"]');
    expect(stylusChip?.getAttribute('data-active')).toBe('true');
    expect(touchChip?.getAttribute('data-active')).toBe('false');
    expect(mouseChip?.getAttribute('data-active')).toBe('false');

    // Stylus curve presets + SVG preview
    const curveGroup = screen.getByRole('group', { name: /stylus pressure curve/i });
    const previewSvg = screen.getByTestId('stylus-curve-preview');
    const linearPath = previewSvg.querySelector('path')?.getAttribute('d');

    fireEvent.click(within(curveGroup).getByRole('button', { name: /^firm$/i }));
    expect(useGuratStore.getState().adaptiveInputSettings.stylusCurve).toBe('firm');
    expect(setAdaptiveInputSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ stylusCurve: 'firm' }),
    );
    const firmPath = previewSvg.querySelector('path')?.getAttribute('d');
    expect(firmPath).not.toBe(linearPath);

    // Custom curve reveals gamma slider
    expect(screen.queryByLabelText(/stylus pressure gamma/i)).toBeNull();
    fireEvent.click(within(curveGroup).getByRole('button', { name: /^custom$/i }));
    const gammaSlider = screen.getByLabelText(/stylus pressure gamma/i) as HTMLInputElement;
    fireEvent.change(gammaSlider, { target: { value: '1.85' } });
    expect(useGuratStore.getState().adaptiveInputSettings.stylusGamma).toBeCloseTo(1.85, 2);

    // Tilt Sensitivity slider
    const tiltSlider = screen.getByLabelText(/stylus tilt sensitivity/i) as HTMLInputElement;
    fireEvent.change(tiltSlider, { target: { value: '150' } });
    expect(useGuratStore.getState().adaptiveInputSettings.stylusTiltSensitivity).toBeCloseTo(
      1.5,
      2,
    );

    // Stylus-Only Draw (Finger Orbit) switch
    const stylusOnlySwitch = screen.getByRole('switch', {
      name: /stylus-only draw \(finger orbit\)/i,
    });
    expect(stylusOnlySwitch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(stylusOnlySwitch);
    expect(useGuratStore.getState().adaptiveInputSettings.stylusOnlyDraw).toBe(true);
    expect(stylusOnlySwitch.getAttribute('aria-checked')).toBe('true');

    // Touch pressure modes & Touch Minimum Pressure slider disabling on Constant
    const touchGroup = screen.getByRole('group', { name: /touch pressure mode/i });
    const touchMinSlider = screen.getByLabelText(/touch minimum pressure/i) as HTMLInputElement;
    expect(touchMinSlider.disabled).toBe(false);

    fireEvent.click(within(touchGroup).getByRole('button', { name: /^constant$/i }));
    expect(useGuratStore.getState().adaptiveInputSettings.touchPressureMode).toBe('constant');
    expect(touchMinSlider.disabled).toBe(true);

    fireEvent.click(within(touchGroup).getByRole('button', { name: /^adaptive$/i }));
    expect(useGuratStore.getState().adaptiveInputSettings.touchPressureMode).toBe('adaptive');
    expect(touchMinSlider.disabled).toBe(false);
    expect(
      screen.getByText(/uses finger contact area \+ gentle speed smoothing/i),
    ).toBeTruthy();

    fireEvent.change(touchMinSlider, { target: { value: '60' } });
    expect(useGuratStore.getState().adaptiveInputSettings.touchMinPressure).toBeCloseTo(0.6, 2);

    // Mouse pressure modes & Mouse Speed Response slider disabling when not velocity
    const mouseGroup = screen.getByRole('group', { name: /mouse pressure mode/i });
    const mouseSpeedSlider = screen.getByLabelText(/mouse speed response/i) as HTMLInputElement;
    expect(mouseSpeedSlider.disabled).toBe(false);

    fireEvent.click(within(mouseGroup).getByRole('button', { name: /^taper only$/i }));
    expect(useGuratStore.getState().adaptiveInputSettings.mousePressureMode).toBe('taper-only');
    expect(mouseSpeedSlider.disabled).toBe(true);

    // Active device updates live from engine snapshot
    act(() => {
      emitSnapshot({ activeInputDevice: 'touch' });
    });
    expect(touchChip?.getAttribute('data-active')).toBe('true');
    expect(stylusChip?.getAttribute('data-active')).toBe('false');

    // Reset Defaults restores everything
    fireEvent.click(
      screen.getByRole('button', { name: /reset input pressure defaults/i }),
    );
    expect(useGuratStore.getState().adaptiveInputSettings).toEqual(
      createDefaultAdaptiveInputSettings(),
    );
    expect(screen.queryByLabelText(/stylus pressure gamma/i)).toBeNull();
    expect(mouseSpeedSlider.disabled).toBe(false);
  });

  it('renders live active input device badge in BrushLibraryPopover for Stylus, Touch, and Mouse', () => {
    const { engine, emitSnapshot } = createAdaptiveMockEngine({
      activeInputDevice: 'pen',
    });
    detach = useGuratStore.getState().attachEngine(engine);

    act(() => {
      useGuratStore.getState().setOpenPopover('brush');
    });

    render(<BrushLibraryPopover />);

    const badge = screen.getByTestId('active-input-device-badge');
    expect(badge.textContent).toContain('Stylus');
    expect(badge.getAttribute('title')).toBe('Active input: Stylus (Linear curve)');

    act(() => {
      useGuratStore.getState().updateAdaptiveInputSettings({ stylusCurve: 'firm' });
    });
    expect(badge.getAttribute('title')).toBe('Active input: Stylus (Firm curve)');

    act(() => {
      emitSnapshot({ activeInputDevice: 'touch' });
    });
    expect(badge.textContent).toContain('Touch');
    expect(badge.getAttribute('title')).toBe('Active input: Touch (Adaptive)');

    act(() => {
      emitSnapshot({ activeInputDevice: 'mouse' });
    });
    expect(badge.textContent).toContain('Mouse');
    expect(badge.getAttribute('title')).toBe('Active input: Mouse (Velocity)');
  });
});
