import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import manifestRaw from '../../public/manifest.webmanifest?raw';
import swRaw from '../../public/sw.js?raw';
import { createDefaultAppearanceSettings } from '../../src/ui/appearance/AppearanceSettings';
import { GuratLogo } from '../../src/ui/components/GuratLogo';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { TopBar } from '../../src/ui/components/TopBar';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

const publicLogoAssets = import.meta.glob<string>(
  [
    '../../public/favicon.ico',
    '../../public/favicon-*.png',
    '../../public/apple-touch-icon.png',
    '../../public/logo-*.png',
    '../../public/og-image.png',
    '../../public/icons/icon-*.png',
  ],
  { eager: true, query: '?url', import: 'default' },
);

describe('Gurat Brand Logo & All-Platform Icon Suite', () => {
  beforeEach(() => {
    useGuratStore.setState({
      appearanceSettings: createDefaultAppearanceSettings(),
      settingsOpen: false,
      settingsTab: 'workspace',
      openPopover: 'none',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('ships all required desktop, mobile, tablet, PWA, and social logo assets in public/', () => {
    const keys = Object.keys(publicLogoAssets);
    const expectedFiles = [
      'favicon.ico',
      'favicon-16x16.png',
      'favicon-32x32.png',
      'apple-touch-icon.png',
      'logo-blue.png',
      'logo-blue-128.png',
      'logo-mark.png',
      'logo-mark-128.png',
      'og-image.png',
      'icon-192.png',
      'icon-512.png',
      'icon-maskable-192.png',
      'icon-maskable-512.png',
    ];
    for (const file of expectedFiles) {
      expect(
        keys.some((k) => k.endsWith(`/${file}`)),
        `Missing public logo asset: ${file}`,
      ).toBe(true);
    }

    expect(indexHtml).toContain('href="/favicon.ico"');
    expect(indexHtml).toContain('href="/favicon-32x32.png"');
    expect(indexHtml).toContain('href="/apple-touch-icon.png"');
    expect(indexHtml).toContain('content="/og-image.png"');
    expect(swRaw).toContain('/logo-blue-128.png');
    expect(swRaw).toContain('/logo-mark-128.png');

    const manifest = JSON.parse(manifestRaw) as {
      icons: Array<{ src: string; sizes: string; purpose: string }>;
    };
    expect(manifest.icons.some((i) => i.purpose === 'any' && i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.purpose === 'any' && i.sizes === '512x512')).toBe(true);
    expect(manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
  });

  it('renders GuratLogo visibly in TopBar and switches background style live via SettingsModal', () => {
    const { rerender } = render(
      <>
        <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />
        <GuratLogo size={40} />
      </>,
    );

    const logos = screen.getAllByTestId('gurat-brand-logo');
    expect(logos.length).toBeGreaterThanOrEqual(2);
    expect(logos[0].getAttribute('data-logo-style')).toBe('blue');
    expect(logos[0].querySelector('img')?.getAttribute('src')).toBe('/logo-blue-128.png');

    useGuratStore.setState({ settingsOpen: true, settingsTab: 'workspace' });
    rerender(
      <>
        <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />
        <SettingsModal onCreateFromTemplate={vi.fn()} />
      </>,
    );

    const dialog = screen.getByRole('dialog', { name: 'App Settings' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'No Background' }));

    expect(useGuratStore.getState().appearanceSettings.logoStyle).toBe('transparent');
    const topLogo = screen.getAllByTestId('gurat-brand-logo')[0];
    expect(topLogo.getAttribute('data-logo-style')).toBe('transparent');
    expect(topLogo.querySelector('img')?.getAttribute('src')).toBe('/logo-mark-128.png');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Theme Surface' }));
    expect(useGuratStore.getState().appearanceSettings.logoStyle).toBe('surface');
    expect(screen.getAllByTestId('gurat-brand-logo')[0].getAttribute('data-logo-style')).toBe(
      'surface',
    );
  });
});
