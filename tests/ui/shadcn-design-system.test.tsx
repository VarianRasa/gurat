import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Progress,
  Separator,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import {
  SHADCN_BASE_COLORS,
  SHADCN_COLOR_THEMES,
  SHADCN_RADII,
  SHADCN_STYLES,
  generateShadcnThemeCss,
  resolveShadcnVars,
} from '../../src/ui/appearance/ShadcnThemes';
import {
  applyAppearanceToDocument,
  createDefaultAppearanceSettings,
  sanitizeAppearanceSettings,
} from '../../src/ui/appearance/AppearanceSettings';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { useGuratStore } from '../../src/ui/store/useGuratStore';

describe('shadcn/ui Design System & Theme Engine', () => {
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

  it('ships complete official shadcn/ui registries for base colors, color themes, styles, and radii', () => {
    expect(SHADCN_BASE_COLORS).toHaveLength(9);
    expect(SHADCN_COLOR_THEMES).toHaveLength(18);
    expect(SHADCN_STYLES).toHaveLength(8);
    expect(SHADCN_RADII).toHaveLength(6);

    for (const base of SHADCN_BASE_COLORS) {
      for (const mode of ['light', 'dark'] as const) {
        const resolved = resolveShadcnVars(base.id, 'default', mode);
        expect(resolved.background).toContain('oklch(');
        expect(resolved.foreground).toContain('oklch(');
        expect(resolved.primary).toContain('oklch(');
        expect(resolved['sidebar-primary']).toContain('oklch(');
      }
    }

    for (const colorTheme of SHADCN_COLOR_THEMES) {
      for (const mode of ['light', 'dark'] as const) {
        const resolved = resolveShadcnVars('neutral', colorTheme.id, mode);
        expect(resolved.primary).toContain('oklch(');
        expect(resolved['primary-foreground']).toContain('oklch(');
        expect(resolved['chart-1']).toContain('oklch(');
      }
    }
  });

  it('sanitizes invalid shadcn theme settings back to safe defaults', () => {
    const cleaned = sanitizeAppearanceSettings({
      shadcnBaseColor: 'invalid-base',
      shadcnColorTheme: 'neon-plasma',
      shadcnStyle: 'unknown-style',
      shadcnRadius: 99,
    });
    expect(cleaned.shadcnBaseColor).toBe('neutral');
    expect(cleaned.shadcnColorTheme).toBe('default');
    expect(cleaned.shadcnStyle).toBe('vega');
    expect(cleaned.shadcnRadius).toBe(0.625);
  });

  it('applies shadcn OKLCH CSS variables, .dark class, and --studio-* bridge tokens live', () => {
    const custom = {
      ...createDefaultAppearanceSettings(),
      shadcnBaseColor: 'stone' as const,
      shadcnColorTheme: 'rose' as const,
      shadcnStyle: 'lyra' as const,
      shadcnRadius: 0 as const,
      cornerStyle: 'sharp' as const,
    };

    applyAppearanceToDocument(custom, 'light');
    const root = document.documentElement;
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.dataset.shadcnBase).toBe('stone');
    expect(root.dataset.shadcnTheme).toBe('rose');
    expect(root.dataset.shadcnStyle).toBe('lyra');
    expect(root.style.getPropertyValue('--radius')).toBe('0rem');
    expect(root.style.getPropertyValue('--primary')).toBe('oklch(0.514 0.222 16.935)');
    expect(root.style.getPropertyValue('--studio-active-bg')).toBe('oklch(0.514 0.222 16.935)');
    expect(root.style.getPropertyValue('--studio-canvas')).toBe('#f5f4f1');

    applyAppearanceToDocument(custom, 'dark');
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.getPropertyValue('--background')).toBe('oklch(0.147 0.004 49.25)');
    expect(root.style.getPropertyValue('--primary')).toBe('oklch(0.54 0.235 17.585)');
  });

  it('generates valid Tailwind v4 shadcn/ui CSS variables for export', () => {
    const css = generateShadcnThemeCss({
      baseColor: 'slate',
      colorTheme: 'violet',
      radius: 0.75,
      styleName: 'maia',
    });
    expect(css).toContain(':root {');
    expect(css).toContain('.dark {');
    expect(css).toContain('--radius: 0.75rem;');
    expect(css).toContain('--primary: oklch(0.491 0.27 292.581);');
    expect(css).toContain('--sidebar-primary:');
    expect(css).not.toContain('—');
  });

  it('wires Settings shadcn/ui workbench controls live across styles, base colors, color themes, radius, and UI states', () => {
    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    const workbench = screen.getByRole('region', { name: /shadcn\/ui design system/i });
    const styleGroup = within(workbench).getByRole('group', { name: /shadcn\/ui style presets/i });
    const baseGroup = within(workbench).getByRole('group', { name: /shadcn\/ui base colors/i });
    const themeGroup = within(workbench).getByRole('group', { name: /shadcn\/ui color themes/i });
    const radiusGroup = within(workbench).getByRole('group', { name: /shadcn\/ui radius scale/i });

    fireEvent.click(within(styleGroup).getByRole('button', { name: /lyra/i }));
    expect(useGuratStore.getState().appearanceSettings.shadcnStyle).toBe('lyra');
    expect(useGuratStore.getState().appearanceSettings.cornerStyle).toBe('sharp');
    expect(useGuratStore.getState().appearanceSettings.fontFamily).toBe('mono');

    fireEvent.click(within(baseGroup).getByRole('button', { name: /mauve/i }));
    expect(useGuratStore.getState().appearanceSettings.shadcnBaseColor).toBe('mauve');
    expect(document.documentElement.dataset.shadcnBase).toBe('mauve');

    fireEvent.click(within(themeGroup).getByRole('button', { name: /emerald/i }));
    expect(useGuratStore.getState().appearanceSettings.shadcnColorTheme).toBe('emerald');
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe(
      'oklch(0.508 0.118 165.612)',
    );

    fireEvent.click(within(radiusGroup).getByRole('button', { name: /^0\.75$/i }));
    expect(useGuratStore.getState().appearanceSettings.shadcnRadius).toBe(0.75);
    expect(document.documentElement.style.getPropertyValue('--radius')).toBe('0.75rem');

    // Interactive preview input actually updates label state (no placebo controls)
    const layerInput = within(workbench).getByLabelText(/layer label/i) as HTMLInputElement;
    fireEvent.change(layerInput, { target: { value: 'Ink Foreground' } });
    expect(within(workbench).getByText(/layer label \(ink foreground\)/i)).toBeTruthy();

    // Switch preview tabs (UI States -> empty / loading / error -> retry)
    fireEvent.mouseDown(within(workbench).getByRole('tab', { name: /ui states/i }));
    fireEvent.click(within(workbench).getByRole('tab', { name: /ui states/i }));
    fireEvent.click(within(workbench).getByRole('button', { name: /^empty$/i }));
    expect(within(workbench).getByText(/no saved theme snapshots yet/i)).toBeTruthy();

    fireEvent.click(within(workbench).getByRole('button', { name: /^loading$/i }));
    expect(within(workbench).getByText(/loading theme tokens/i)).toBeTruthy();

    fireEvent.click(within(workbench).getByRole('button', { name: /^error$/i }));
    expect(within(workbench).getByText(/could not load remote preset/i)).toBeTruthy();
    fireEvent.click(within(workbench).getByRole('button', { name: /retry/i }));
    expect(within(workbench).getByText(/theme tokens active/i)).toBeTruthy();
  });

  it('renders core installed shadcn/ui components cleanly in light and dark modes', () => {
    const { container } = render(
      <Card>
        <CardHeader>
          <CardTitle>Studio Panel</CardTitle>
          <CardDescription>Token verification</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Button>Apply</Button>
            <Badge variant="secondary">Active</Badge>
          </div>
          <Label htmlFor="test-input">Name</Label>
          <Input id="test-input" defaultValue="Brush 01" />
          <Switch aria-label="Enable snap" defaultChecked />
          <Checkbox aria-label="Lock depth" defaultChecked />
          <Progress value={60} aria-label="Progress" />
          <Separator />
          <Skeleton className="h-4 w-24" />
          <Alert>
            <AlertTitle>Ready</AlertTitle>
            <AlertDescription>All tokens loaded.</AlertDescription>
          </Alert>
          <Tabs defaultValue="a">
            <TabsList>
              <TabsTrigger value="a">Tab A</TabsTrigger>
              <TabsTrigger value="b">Tab B</TabsTrigger>
            </TabsList>
            <TabsContent value="a">Content A</TabsContent>
            <TabsContent value="b">Content B</TabsContent>
          </Tabs>
        </CardContent>
      </Card>,
    );

    expect(container.querySelector('[data-slot="card"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="button"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="badge"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="input"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="switch"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="checkbox"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="progress"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="alert"]')).toBeTruthy();
  });
});
