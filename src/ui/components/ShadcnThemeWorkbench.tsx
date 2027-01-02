import { useMemo, useState } from 'react';
import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  SHADCN_BASE_COLORS,
  SHADCN_COLOR_THEMES,
  SHADCN_RADII,
  SHADCN_STYLES,
  generateShadcnThemeCss,
  getShadcnBaseColor,
  getShadcnColorTheme,
  getShadcnStylePreset,
  type ShadcnRadiusRem,
} from '../appearance/ShadcnThemes';
import { useGuratStore } from '../store/useGuratStore';

type PreviewTab = 'controls' | 'states' | 'css';
type PreviewDataState = 'ready' | 'empty' | 'loading' | 'error';

export function ShadcnThemeWorkbench() {
  const theme = useGuratStore((s) => s.theme);
  const appearance = useGuratStore((s) => s.appearanceSettings);
  const updateAppearanceSettings = useGuratStore((s) => s.updateAppearanceSettings);
  const applyShadcnStyle = useGuratStore((s) => s.applyShadcnStyle);

  const [previewTab, setPreviewTab] = useState<PreviewTab>('controls');
  const [sampleTitle, setSampleTitle] = useState('Studio Layer 01');
  const [sampleEnabled, setSampleEnabled] = useState(true);
  const [sampleSnap, setSampleSnap] = useState(true);
  const [sampleOpacity, setSampleOpacity] = useState<number[]>([78]);
  const [previewState, setPreviewState] = useState<PreviewDataState>('ready');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const activeBase = getShadcnBaseColor(appearance.shadcnBaseColor);
  const activeColorTheme = getShadcnColorTheme(appearance.shadcnColorTheme);
  const activeStyle = getShadcnStylePreset(appearance.shadcnStyle);

  const themeCss = useMemo(
    () =>
      generateShadcnThemeCss({
        baseColor: appearance.shadcnBaseColor,
        colorTheme: appearance.shadcnColorTheme,
        radius: appearance.shadcnRadius,
        styleName: appearance.shadcnStyle,
      }),
    [appearance.shadcnBaseColor, appearance.shadcnColorTheme, appearance.shadcnRadius, appearance.shadcnStyle],
  );

  const handleCopyCss = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(themeCss);
        setCopyStatus('copied');
        window.setTimeout(() => setCopyStatus('idle'), 2000);
        return;
      }
      setCopyStatus('failed');
    } catch {
      setCopyStatus('failed');
    }
  };

  const handleDownloadCss = () => {
    const blob = new Blob([themeCss], { type: 'text/css;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gurat-shadcn-${appearance.shadcnBaseColor}-${appearance.shadcnColorTheme}.css`;
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const handleRadiusSelect = (radius: ShadcnRadiusRem) => {
    const entry = SHADCN_RADII.find((r) => r.value === radius);
    updateAppearanceSettings({
      shadcnRadius: radius,
      cornerStyle: entry?.cornerStyle ?? appearance.cornerStyle,
    });
  };

  return (
    <section
      aria-label="shadcn/ui Design System & Themes"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card/70 p-4 text-card-foreground"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-[13px] font-semibold tracking-tight text-foreground">
              shadcn/ui Design System
            </h4>
            <Badge variant="secondary" className="text-[11px] font-medium">
              {activeStyle.label}
            </Badge>
            <Badge variant="outline" className="text-[11px] font-medium">
              {activeBase.label} / {activeColorTheme.label}
            </Badge>
          </div>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            Tailwind v4 OKLCH tokens synced live across shadcn/ui components and studio chrome.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopyCss}
            className="h-9 gap-1.5 px-3 text-[11.5px]"
          >
            {copyStatus === 'copied' ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {copyStatus === 'copied'
                ? 'Copied CSS'
                : copyStatus === 'failed'
                  ? 'Copy unavailable'
                  : 'Copy CSS'}
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadCss}
            aria-label="Download theme CSS"
            className="h-9 gap-1.5 px-2.5 text-[11.5px]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Export</span>
          </Button>
        </div>
      </div>

      {/* Official shadcn/ui Styles (Vega, Nova, Maia, Lyra, Mira, Luma, Sera, Rhea) */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            shadcn/ui Style
          </span>
          <span className="text-[11px] text-muted-foreground">
            {activeStyle.summary}
          </span>
        </div>
        <div
          role="group"
          aria-label="shadcn/ui style presets"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
        >
          {SHADCN_STYLES.map((stylePreset) => {
            const active = appearance.shadcnStyle === stylePreset.id;
            return (
              <Button
                key={stylePreset.id}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="sm"
                aria-pressed={active}
                title={stylePreset.summary}
                onClick={() => applyShadcnStyle(stylePreset.id)}
                className="h-10 justify-between px-3 text-[12px]"
              >
                <span className="font-medium">{stylePreset.label}</span>
                <span className="text-[10.5px] tabular-nums opacity-75">
                  {stylePreset.radius}rem
                </span>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Base Color (9 Neutral Scales) */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            Base Color
          </span>
          <span className="text-[11px] text-muted-foreground">{activeBase.tone}</span>
        </div>
        <div
          role="group"
          aria-label="shadcn/ui base colors"
          className="grid grid-cols-3 gap-1.5 sm:grid-cols-5"
        >
          {SHADCN_BASE_COLORS.map((base) => {
            const active = appearance.shadcnBaseColor === base.id;
            const swatch = theme === 'dark' ? base.swatchDark : base.swatchLight;
            return (
              <Button
                key={base.id}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="sm"
                aria-pressed={active}
                onClick={() => updateAppearanceSettings({ shadcnBaseColor: base.id })}
                className="h-10 justify-start gap-2 px-2.5 text-[11.5px]"
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-full border border-black/20 dark:border-white/25"
                  style={{ backgroundColor: swatch }}
                />
                <span className="truncate">{base.label}</span>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Color Theme (18 Official Accent Themes) */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-medium text-muted-foreground">
          Color Theme
        </span>
        <div
          role="group"
          aria-label="shadcn/ui color themes"
          className="grid grid-cols-3 gap-1.5 sm:grid-cols-6"
        >
          {SHADCN_COLOR_THEMES.map((colorTheme) => {
            const active = appearance.shadcnColorTheme === colorTheme.id;
            const swatch = theme === 'dark' ? colorTheme.swatchDark : colorTheme.swatchLight;
            return (
              <Button
                key={colorTheme.id}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="sm"
                aria-pressed={active}
                onClick={() => updateAppearanceSettings({ shadcnColorTheme: colorTheme.id })}
                className="h-9 justify-start gap-1.5 px-2.5 text-[11.5px]"
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-full border border-black/20 dark:border-white/25"
                  style={{ backgroundColor: swatch }}
                />
                <span className="truncate">{colorTheme.label}</span>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Radius Scale */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            Radius Token (--radius)
          </span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {appearance.shadcnRadius}rem
          </span>
        </div>
        <div
          role="group"
          aria-label="shadcn/ui radius scale"
          className="grid grid-cols-3 gap-1.5 sm:grid-cols-6"
        >
          {SHADCN_RADII.map((item) => {
            const active = appearance.shadcnRadius === item.value;
            return (
              <Button
                key={item.value}
                type="button"
                variant={active ? 'default' : 'outline'}
                size="sm"
                aria-pressed={active}
                onClick={() => handleRadiusSelect(item.value)}
                className="h-9 px-2 text-[11.5px] tabular-nums"
              >
                {item.label}
              </Button>
            );
          })}
        </div>
      </div>

      <Separator />

      {/* Live Component Kit & Token Inspector */}
      <Tabs
        value={previewTab}
        onValueChange={(v) => setPreviewTab(v as PreviewTab)}
        className="w-full"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            Live Component Preview
          </span>
          <TabsList className="h-9">
            <TabsTrigger value="controls" className="px-2.5 text-[11.5px]">
              Components
            </TabsTrigger>
            <TabsTrigger value="states" className="px-2.5 text-[11.5px]">
              UI States
            </TabsTrigger>
            <TabsTrigger value="css" className="px-2.5 text-[11.5px]">
              CSS Variables
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="controls" className="mt-3 flex flex-col gap-3">
          {/* Interactive shadcn/ui button variants */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => setSampleOpacity([100])}
            >
              Set 100%
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSampleOpacity([50])}
            >
              Set 50%
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSampleEnabled((prev) => !prev)}
            >
              {sampleEnabled ? 'Hide Layer' : 'Show Layer'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSampleSnap((prev) => !prev)}
            >
              {sampleSnap ? 'Disable Snap' : 'Enable Snap'}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                setSampleTitle('Studio Layer 01');
                setSampleOpacity([78]);
                setSampleEnabled(true);
                setSampleSnap(true);
              }}
            >
              Reset Preview
            </Button>
          </div>

          {/* Interactive form controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shadcn-preview-layer-name" className="text-[11.5px]">
                Layer Label ({sampleTitle || 'Untitled'})
              </Label>
              <Input
                id="shadcn-preview-layer-name"
                value={sampleTitle}
                onChange={(e) => setSampleTitle(e.target.value)}
                placeholder="Your layer name"
                className="h-9 text-[12px]"
              />
            </div>

            <div className="flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="shadcn-preview-opacity" className="text-[11.5px]">
                  Opacity Preview
                </Label>
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {sampleOpacity[0]}%
                </span>
              </div>
              <Slider
                id="shadcn-preview-opacity"
                aria-label="Preview opacity slider"
                min={0}
                max={100}
                step={1}
                value={sampleOpacity}
                onValueChange={setSampleOpacity}
              />
              <Progress value={sampleOpacity[0]} aria-label="Preview opacity progress" />
            </div>
          </div>

          {/* Switch, Checkbox, and Chart Palette Swatches */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <Switch
                  id="shadcn-preview-switch"
                  checked={sampleEnabled}
                  onCheckedChange={setSampleEnabled}
                />
                <Label htmlFor="shadcn-preview-switch" className="text-[11.5px]">
                  Visible ({sampleEnabled ? 'On' : 'Off'})
                </Label>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  id="shadcn-preview-checkbox"
                  checked={sampleSnap}
                  onCheckedChange={(checked) => setSampleSnap(checked === true)}
                />
                <Label htmlFor="shadcn-preview-checkbox" className="text-[11.5px]">
                  Snap guide
                </Label>
              </div>
            </div>

            <div className="flex items-center gap-1.5" aria-label="Theme chart palette">
              <span className="text-[11px] text-muted-foreground">Charts</span>
              {[1, 2, 3, 4, 5].map((idx) => (
                <span
                  key={idx}
                  title={`--chart-${idx}`}
                  className="h-4 w-4 rounded-sm border border-border"
                  style={{ backgroundColor: `var(--chart-${idx})` }}
                />
              ))}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="states" className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Preview state selector">
            {(['ready', 'empty', 'loading', 'error'] as const).map((st) => (
              <Button
                key={st}
                type="button"
                size="sm"
                variant={previewState === st ? 'default' : 'outline'}
                aria-pressed={previewState === st}
                onClick={() => setPreviewState(st)}
                className="h-8 px-2.5 text-[11.5px] capitalize"
              >
                {st}
              </Button>
            ))}
          </div>

          {previewState === 'ready' ? (
            <Alert>
              <AlertTitle>Theme tokens active</AlertTitle>
              <AlertDescription>
                {activeBase.label} base with {activeColorTheme.label} theme and {appearance.shadcnRadius}rem radius applied across light and dark modes.
              </AlertDescription>
            </Alert>
          ) : null}

          {previewState === 'empty' ? (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border p-3.5">
              <p className="text-[12.5px] font-medium text-foreground">
                No saved theme snapshots yet
              </p>
              <p className="text-[11.5px] text-muted-foreground">
                Export the current CSS variables or return to the active palette view.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPreviewState('ready')}
                className="h-8 text-[11.5px]"
              >
                Show Active Palette
              </Button>
            </div>
          ) : null}

          {previewState === 'loading' ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-2 rounded-lg border border-border p-3.5">
              <span className="text-[11.5px] text-muted-foreground">
                Loading theme tokens...
              </span>
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : null}

          {previewState === 'error' ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load remote preset</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>Check your connection or retry with local theme defaults.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPreviewState('ready')}
                  className="h-8 gap-1.5 text-[11.5px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
        </TabsContent>

        <TabsContent value="css" className="mt-3">
          <pre
            aria-label="Generated shadcn/ui CSS variables"
            className="studio-scrollbar max-h-48 overflow-auto rounded-lg border border-border bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-foreground"
          >
            <code>{themeCss}</code>
          </pre>
        </TabsContent>
      </Tabs>
    </section>
  );
}
