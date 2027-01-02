import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyAppearanceToDocument,
  createDefaultAppearanceSettings,
  sanitizeAppearanceSettings,
} from '../../src/ui/appearance/AppearanceSettings';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

describe('Appearance & UI/UX Customization', () => {
  beforeEach(() => {
    window.localStorage.clear();
    act(() => {
      useGuratStore.getState().setTheme('light');
      useGuratStore.getState().resetAppearanceSettings();
      useGuratStore.getState().openSettings('workspace');
    });
  });

  afterEach(() => {
    cleanup();
    act(() => {
      useGuratStore.getState().setSettingsOpen(false);
      useGuratStore.getState().resetAppearanceSettings();
      useGuratStore.getState().setTheme('light');
    });
  });

  it('sanitizes out-of-range and unknown appearance values safely', () => {
    const cleaned = sanitizeAppearanceSettings({
      accent: 'neon-rainbow',
      surfaceStyle: 'glass',
      cornerStyle: 'sharp',
      borderWeight: 'bold',
      fontFamily: 'mono',
      fontScale: 9,
      componentSize: 'spacious',
      designScale: 0.1,
      surfaceOpacity: 0.2,
    });
    expect(cleaned).toEqual({
      shadcnBaseColor: 'neutral',
      shadcnColorTheme: 'default',
      shadcnStyle: 'vega',
      shadcnRadius: 0.625,
      accent: 'cobalt',
      surfaceStyle: 'frosted',
      cornerStyle: 'sharp',
      borderWeight: 'bold',
      fontFamily: 'mono',
      logoStyle: 'blue',
      fontScale: 1.2,
      componentSize: 'spacious',
      designScale: 0.9,
      surfaceOpacity: 0.65,
    });
  });

  it('applies live CSS custom properties and data attributes across light and dark themes', () => {
    const custom = {
      ...createDefaultAppearanceSettings(),
      accent: 'terracotta' as const,
      surfaceStyle: 'solid' as const,
      cornerStyle: 'sharp' as const,
      borderWeight: 'bold' as const,
      fontFamily: 'editorial' as const,
      fontScale: 1.15,
      componentSize: 'spacious' as const,
      designScale: 1.1,
    };

    applyAppearanceToDocument(custom, 'light');
    const root = document.documentElement;
    expect(root.dataset.accent).toBe('terracotta');
    expect(root.dataset.surface).toBe('solid');
    expect(root.dataset.corners).toBe('sharp');
    expect(root.dataset.border).toBe('bold');
    expect(root.dataset.density).toBe('spacious');
    expect(root.dataset.font).toBe('editorial');
    expect(root.style.getPropertyValue('--studio-accent')).toBe('#9a3412');
    expect(root.style.getPropertyValue('--studio-radius-modal')).toBe('6px');
    expect(root.style.getPropertyValue('--studio-font-scale')).toBe('1.15');
    expect(root.style.getPropertyValue('--studio-design-scale')).toBe('1.1');
    expect(root.style.getPropertyValue('--studio-control-size')).toBe('51px');
    expect(root.style.getPropertyValue('--studio-border-w')).toBe('1.5px');

    applyAppearanceToDocument(custom, 'dark');
    expect(root.style.getPropertyValue('--studio-accent')).toBe('#fb923c');
  });

  it('wires all SettingsModal Appearance controls live, persists to localStorage, and resets cleanly', () => {
    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    // Apply curated CAD preset
    fireEvent.click(screen.getByRole('button', { name: /drafting cad/i }));
    expect(useGuratStore.getState().appearanceSettings.cornerStyle).toBe('sharp');
    expect(useGuratStore.getState().appearanceSettings.surfaceStyle).toBe('solid');
    expect(useGuratStore.getState().appearanceSettings.fontFamily).toBe('mono');
    expect(document.documentElement.dataset.corners).toBe('sharp');

    // Panel opacity slider is disabled in Solid mode, re-enables in Frosted mode
    const opacitySlider = screen.getByLabelText(/panel opacity/i) as HTMLInputElement;
    expect(opacitySlider.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /^frosted$/i }));
    expect(opacitySlider.disabled).toBe(false);
    fireEvent.change(opacitySlider, { target: { value: '75' } });
    expect(useGuratStore.getState().appearanceSettings.surfaceOpacity).toBe(0.75);

    // Individual controls: accent, corners, border weight, font family, scales, component size
    fireEvent.click(screen.getByRole('button', { name: /^forest$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^pill$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^hairline$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^editorial$/i }));
    fireEvent.click(screen.getByRole('button', { name: /spacious/i }));
    fireEvent.change(screen.getByLabelText(/font size scale/i), { target: { value: '115' } });
    fireEvent.change(screen.getByLabelText(/overall design scale/i), { target: { value: '110' } });

    const state = useGuratStore.getState().appearanceSettings;
    expect(state).toMatchObject({
      accent: 'forest',
      cornerStyle: 'pill',
      borderWeight: 'hairline',
      fontFamily: 'editorial',
      componentSize: 'spacious',
      fontScale: 1.15,
      designScale: 1.1,
      surfaceOpacity: 0.75,
    });
    expect(document.documentElement.dataset.corners).toBe('pill');
    expect(document.documentElement.style.getPropertyValue('--studio-accent')).toBe('#15803d');

    // Persisted in localStorage
    const rawSaved = window.localStorage.getItem('gurat-ui-prefs-v1');
    expect(rawSaved).toBeTruthy();
    expect(JSON.parse(rawSaved!).appearanceSettings.cornerStyle).toBe('pill');
    expect(JSON.parse(rawSaved!).appearanceSettings.fontScale).toBe(1.15);

    // Reset Style restores defaults
    fireEvent.click(screen.getByRole('button', { name: /reset style/i }));
    expect(useGuratStore.getState().appearanceSettings).toEqual(createDefaultAppearanceSettings());
    expect(document.documentElement.dataset.corners).toBe('rounded');
  });

  it('documents Touch gestures, Stylus & Pen controls, Mouse/Trackpad, and Keyboard shortcuts in Shortcuts tab', () => {
    act(() => {
      useGuratStore.getState().openSettings('shortcuts');
    });
    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    expect(screen.getByRole('heading', { name: /touch gestures/i })).toBeTruthy();
    expect(screen.getByText('2-Finger Tap')).toBeTruthy();
    expect(screen.getByText('3-Finger Tap')).toBeTruthy();
    expect(screen.getByText('1-Finger Hold (0.5s)')).toBeTruthy();

    expect(screen.getByRole('heading', { name: /stylus & pen/i })).toBeTruthy();
    expect(screen.getByText('Pen Tip Drag')).toBeTruthy();
    expect(screen.getByText('Automatic palm rejection')).toBeTruthy();

    expect(screen.getByRole('heading', { name: /mouse & trackpad/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /keyboard shortcuts/i })).toBeTruthy();
    expect(screen.getByText('Toggle Settings')).toBeTruthy();
  });
});
