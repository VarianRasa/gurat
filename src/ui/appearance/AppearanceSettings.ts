import type { ThemeMode } from '../../engine/core/types';
import {
  SHADCN_BASE_COLORS,
  SHADCN_COLOR_THEMES,
  SHADCN_RADII,
  SHADCN_STYLES,
  getShadcnBaseColor,
  getShadcnColorTheme,
  getShadcnStylePreset,
  resolveShadcnVars,
  type ShadcnBaseColorId,
  type ShadcnColorThemeId,
  type ShadcnRadiusRem,
  type ShadcnStyleId,
} from './ShadcnThemes';

export type AppearanceAccentId =
  | 'cobalt'
  | 'graphite'
  | 'forest'
  | 'terracotta'
  | 'plum'
  | 'teal';

export type AppearanceSurfaceStyle = 'frosted' | 'solid' | 'minimal';
export type AppearanceCornerStyle = 'sharp' | 'crisp' | 'rounded' | 'pill';
export type AppearanceBorderWeight = 'hairline' | 'standard' | 'bold';
export type AppearanceFontFamily = 'system' | 'geometric' | 'editorial' | 'mono';
export type AppearanceComponentSize = 'compact' | 'comfortable' | 'spacious';
export type AppearanceLogoStyle = 'blue' | 'transparent' | 'surface';

export interface AppearanceSettings {
  /** Official shadcn/ui base neutral scale (neutral, zinc, stone, slate, gray, mauve, olive, mist, taupe). */
  shadcnBaseColor: ShadcnBaseColorId;
  /** Official shadcn/ui color theme (default monochrome or 17 chromatic presets). */
  shadcnColorTheme: ShadcnColorThemeId;
  /** Official shadcn/ui design style preset (vega, nova, maia, lyra, mira, luma, sera, rhea). */
  shadcnStyle: ShadcnStyleId;
  /** Official shadcn/ui --radius token in rem (0, 0.3, 0.5, 0.625, 0.75, 1). */
  shadcnRadius: ShadcnRadiusRem;
  accent: AppearanceAccentId;
  surfaceStyle: AppearanceSurfaceStyle;
  cornerStyle: AppearanceCornerStyle;
  borderWeight: AppearanceBorderWeight;
  fontFamily: AppearanceFontFamily;
  /** Brand mascot emblem background treatment: royal blue default, transparent cutout, or theme surface. */
  logoStyle: AppearanceLogoStyle;
  /** Global font scale multiplier (0.90 to 1.20). */
  fontScale: number;
  /** Control height & spacing density. */
  componentSize: AppearanceComponentSize;
  /** Overall UI chrome proportion multiplier (0.90 to 1.15). */
  designScale: number;
  /** Glass surface opacity for frosted mode (0.65 to 1.0). */
  surfaceOpacity: number;
}

export interface AppearancePreset {
  id: 'studio' | 'cad' | 'editorial' | 'tablet';
  label: string;
  summary: string;
  settings: AppearanceSettings;
}

export interface AccentDefinition {
  id: AppearanceAccentId;
  label: string;
  light: string;
  lightRing: string;
  dark: string;
  darkRing: string;
}

export const APPEARANCE_ACCENTS: readonly AccentDefinition[] = [
  {
    id: 'cobalt',
    label: 'Cobalt',
    light: '#1d4ed8',
    lightRing: 'rgba(29, 78, 216, 0.55)',
    dark: '#60a5fa',
    darkRing: 'rgba(96, 165, 250, 0.7)',
  },
  {
    id: 'graphite',
    label: 'Graphite',
    light: '#14161a',
    lightRing: 'rgba(20, 22, 26, 0.48)',
    dark: '#e5e7eb',
    darkRing: 'rgba(229, 231, 235, 0.65)',
  },
  {
    id: 'forest',
    label: 'Forest',
    light: '#15803d',
    lightRing: 'rgba(21, 128, 61, 0.52)',
    dark: '#4ade80',
    darkRing: 'rgba(74, 222, 128, 0.65)',
  },
  {
    id: 'terracotta',
    label: 'Terracotta',
    light: '#9a3412',
    lightRing: 'rgba(154, 52, 18, 0.52)',
    dark: '#fb923c',
    darkRing: 'rgba(251, 146, 60, 0.68)',
  },
  {
    id: 'plum',
    label: 'Plum',
    light: '#7e22ce',
    lightRing: 'rgba(126, 34, 206, 0.52)',
    dark: '#c084fc',
    darkRing: 'rgba(192, 132, 252, 0.68)',
  },
  {
    id: 'teal',
    label: 'Teal',
    light: '#0f766e',
    lightRing: 'rgba(15, 118, 110, 0.52)',
    dark: '#2dd4bf',
    darkRing: 'rgba(45, 212, 191, 0.68)',
  },
];

export const APPEARANCE_FONT_STACKS: Record<AppearanceFontFamily, string> = {
  system:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif',
  geometric:
    '"Avenir Next", "Plus Jakarta Sans", "Century Gothic", "Trebuchet MS", system-ui, sans-serif',
  editorial:
    '"Iowan Old Style", "Palatino Linotype", Georgia, Cambria, "Times New Roman", serif',
  mono:
    'ui-monospace, "SF Mono", "Cascadia Mono", "JetBrains Mono", Consolas, monospace',
};

export const APPEARANCE_CORNER_TOKENS: Record<
  AppearanceCornerStyle,
  { sm: string; md: string; lg: string; modal: string; pill: string; btn: string }
> = {
  sharp: {
    sm: '2px',
    md: '3px',
    lg: '4px',
    modal: '6px',
    pill: '4px',
    btn: '4px',
  },
  crisp: {
    sm: '6px',
    md: '8px',
    lg: '10px',
    modal: '14px',
    pill: '10px',
    btn: '8px',
  },
  rounded: {
    sm: '8px',
    md: '12px',
    lg: '16px',
    modal: '26px',
    pill: '9999px',
    btn: '9999px',
  },
  pill: {
    sm: '12px',
    md: '9999px',
    lg: '24px',
    modal: '32px',
    pill: '9999px',
    btn: '9999px',
  },
};

const CONTROL_SIZE_BASE_PX: Record<AppearanceComponentSize, number> = {
  compact: 36,
  comfortable: 40,
  spacious: 46,
};

const VALID_SHADCN_BASE_COLORS = new Set<ShadcnBaseColorId>(
  SHADCN_BASE_COLORS.map((b) => b.id),
);
const VALID_SHADCN_COLOR_THEMES = new Set<ShadcnColorThemeId>(
  SHADCN_COLOR_THEMES.map((t) => t.id),
);
const VALID_SHADCN_STYLES = new Set<ShadcnStyleId>(SHADCN_STYLES.map((s) => s.id));
const VALID_SHADCN_RADII = new Set<ShadcnRadiusRem>(SHADCN_RADII.map((r) => r.value));
const VALID_ACCENTS = new Set<AppearanceAccentId>(APPEARANCE_ACCENTS.map((a) => a.id));
const VALID_SURFACES = new Set<AppearanceSurfaceStyle>(['frosted', 'solid', 'minimal']);
const VALID_CORNERS = new Set<AppearanceCornerStyle>(['sharp', 'crisp', 'rounded', 'pill']);
const VALID_BORDERS = new Set<AppearanceBorderWeight>(['hairline', 'standard', 'bold']);
const VALID_FONTS = new Set<AppearanceFontFamily>(['system', 'geometric', 'editorial', 'mono']);
const VALID_SIZES = new Set<AppearanceComponentSize>(['compact', 'comfortable', 'spacious']);
const VALID_LOGO_STYLES = new Set<AppearanceLogoStyle>(['blue', 'transparent', 'surface']);

export function createDefaultAppearanceSettings(): AppearanceSettings {
  return {
    shadcnBaseColor: 'neutral',
    shadcnColorTheme: 'default',
    shadcnStyle: 'vega',
    shadcnRadius: 0.625,
    accent: 'cobalt',
    surfaceStyle: 'frosted',
    cornerStyle: 'rounded',
    borderWeight: 'standard',
    fontFamily: 'system',
    logoStyle: 'blue',
    fontScale: 1,
    componentSize: 'comfortable',
    designScale: 1,
    surfaceOpacity: 0.84,
  };
}

export const APPEARANCE_PRESETS: readonly AppearancePreset[] = [
  {
    id: 'studio',
    label: 'Gurat Studio',
    summary: 'Frosted glass, soft curves, balanced 40px controls',
    settings: createDefaultAppearanceSettings(),
  },
  {
    id: 'cad',
    label: 'Drafting CAD',
    summary: 'Sharp edges, solid panels, bold borders, compact mono',
    settings: {
      shadcnBaseColor: 'slate',
      shadcnColorTheme: 'default',
      shadcnStyle: 'lyra',
      shadcnRadius: 0,
      accent: 'graphite',
      surfaceStyle: 'solid',
      cornerStyle: 'sharp',
      borderWeight: 'bold',
      fontFamily: 'mono',
      logoStyle: 'surface',
      fontScale: 0.95,
      componentSize: 'compact',
      designScale: 0.95,
      surfaceOpacity: 1,
    },
  },
  {
    id: 'editorial',
    label: 'Editorial Ink',
    summary: 'Minimal flat panels, crisp corners, warm terracotta serif',
    settings: {
      shadcnBaseColor: 'stone',
      shadcnColorTheme: 'default',
      shadcnStyle: 'sera',
      shadcnRadius: 0.3,
      accent: 'terracotta',
      surfaceStyle: 'minimal',
      cornerStyle: 'crisp',
      borderWeight: 'hairline',
      fontFamily: 'editorial',
      logoStyle: 'transparent',
      fontScale: 1.05,
      componentSize: 'comfortable',
      designScale: 1,
      surfaceOpacity: 0.94,
    },
  },
  {
    id: 'tablet',
    label: 'Tablet Touch',
    summary: 'Spacious 46px targets, pill curves, 110% text',
    settings: {
      shadcnBaseColor: 'zinc',
      shadcnColorTheme: 'blue',
      shadcnStyle: 'luma',
      shadcnRadius: 1,
      accent: 'cobalt',
      surfaceStyle: 'frosted',
      cornerStyle: 'pill',
      borderWeight: 'standard',
      fontFamily: 'system',
      logoStyle: 'blue',
      fontScale: 1.1,
      componentSize: 'spacious',
      designScale: 1.05,
      surfaceOpacity: 0.86,
    },
  },
];

function clampStep(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  return Math.round(clamped * 100) / 100;
}

function sanitizeRadius(value: unknown, fallback: ShadcnRadiusRem): ShadcnRadiusRem {
  const num = typeof value === 'number' ? value : Number(value);
  if (VALID_SHADCN_RADII.has(num as ShadcnRadiusRem)) {
    return num as ShadcnRadiusRem;
  }
  return fallback;
}

export function buildAppearancePatchFromShadcnStyle(
  styleId: ShadcnStyleId,
): Partial<AppearanceSettings> {
  const styleDef = getShadcnStylePreset(styleId);
  return {
    shadcnStyle: styleDef.id,
    shadcnRadius: styleDef.radius,
    cornerStyle: styleDef.cornerStyle,
    surfaceStyle: styleDef.surfaceStyle,
    borderWeight: styleDef.borderWeight,
    fontFamily: styleDef.fontFamily,
    componentSize: styleDef.componentSize,
    fontScale: styleDef.fontScale,
    designScale: styleDef.designScale,
    surfaceOpacity: styleDef.surfaceOpacity,
  };
}

export function sanitizeAppearanceSettings(input: unknown): AppearanceSettings {
  const defaults = createDefaultAppearanceSettings();
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return defaults;
  }
  const obj = input as Partial<Record<keyof AppearanceSettings, unknown>>;
  return {
    shadcnBaseColor: VALID_SHADCN_BASE_COLORS.has(obj.shadcnBaseColor as ShadcnBaseColorId)
      ? (obj.shadcnBaseColor as ShadcnBaseColorId)
      : defaults.shadcnBaseColor,
    shadcnColorTheme: VALID_SHADCN_COLOR_THEMES.has(obj.shadcnColorTheme as ShadcnColorThemeId)
      ? (obj.shadcnColorTheme as ShadcnColorThemeId)
      : defaults.shadcnColorTheme,
    shadcnStyle: VALID_SHADCN_STYLES.has(obj.shadcnStyle as ShadcnStyleId)
      ? (obj.shadcnStyle as ShadcnStyleId)
      : defaults.shadcnStyle,
    shadcnRadius: sanitizeRadius(obj.shadcnRadius, defaults.shadcnRadius),
    accent: VALID_ACCENTS.has(obj.accent as AppearanceAccentId)
      ? (obj.accent as AppearanceAccentId)
      : defaults.accent,
    surfaceStyle: VALID_SURFACES.has(obj.surfaceStyle as AppearanceSurfaceStyle)
      ? (obj.surfaceStyle as AppearanceSurfaceStyle)
      : defaults.surfaceStyle,
    cornerStyle: VALID_CORNERS.has(obj.cornerStyle as AppearanceCornerStyle)
      ? (obj.cornerStyle as AppearanceCornerStyle)
      : defaults.cornerStyle,
    borderWeight: VALID_BORDERS.has(obj.borderWeight as AppearanceBorderWeight)
      ? (obj.borderWeight as AppearanceBorderWeight)
      : defaults.borderWeight,
    fontFamily: VALID_FONTS.has(obj.fontFamily as AppearanceFontFamily)
      ? (obj.fontFamily as AppearanceFontFamily)
      : defaults.fontFamily,
    logoStyle: VALID_LOGO_STYLES.has(obj.logoStyle as AppearanceLogoStyle)
      ? (obj.logoStyle as AppearanceLogoStyle)
      : defaults.logoStyle,
    fontScale: clampStep(obj.fontScale, 0.9, 1.2, defaults.fontScale),
    componentSize: VALID_SIZES.has(obj.componentSize as AppearanceComponentSize)
      ? (obj.componentSize as AppearanceComponentSize)
      : defaults.componentSize,
    designScale: clampStep(obj.designScale, 0.9, 1.15, defaults.designScale),
    surfaceOpacity: clampStep(obj.surfaceOpacity, 0.65, 1, defaults.surfaceOpacity),
  };
}

export function applyAppearanceToDocument(
  settings: AppearanceSettings,
  theme: ThemeMode,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const safe = sanitizeAppearanceSettings(settings);
  const accentDef =
    APPEARANCE_ACCENTS.find((a) => a.id === safe.accent) ?? APPEARANCE_ACCENTS[0];
  const baseColorDef = getShadcnBaseColor(safe.shadcnBaseColor);
  const colorThemeDef = getShadcnColorTheme(safe.shadcnColorTheme);
  const shadcnVars = resolveShadcnVars(safe.shadcnBaseColor, safe.shadcnColorTheme, theme);
  const corners = APPEARANCE_CORNER_TOKENS[safe.cornerStyle];
  const controlPx = Math.round(CONTROL_SIZE_BASE_PX[safe.componentSize] * safe.designScale);
  const chipPx =
    safe.componentSize === 'compact'
      ? Math.round(9 * safe.designScale)
      : safe.componentSize === 'spacious'
        ? Math.round(15 * safe.designScale)
        : Math.round(12 * safe.designScale);
  const borderWidth = safe.borderWeight === 'bold' ? '1.5px' : '1px';

  // Sync standard shadcn/ui .dark class alongside Gurat's data-theme attribute.
  root.classList.toggle('dark', theme === 'dark');

  root.dataset.shadcnBase = safe.shadcnBaseColor;
  root.dataset.shadcnTheme = safe.shadcnColorTheme;
  root.dataset.shadcnStyle = safe.shadcnStyle;
  root.dataset.accent = safe.accent;
  root.dataset.surface = safe.surfaceStyle;
  root.dataset.corners = safe.cornerStyle;
  root.dataset.border = safe.borderWeight;
  root.dataset.density = safe.componentSize;
  root.dataset.font = safe.fontFamily;

  const style = root.style;

  // Apply complete official shadcn/ui Tailwind v4 OKLCH CSS variables.
  style.setProperty('--radius', `${safe.shadcnRadius}rem`);
  for (const [key, value] of Object.entries(shadcnVars)) {
    style.setProperty(`--${key}`, value);
  }

  // Bridge base neutral palette into Gurat Studio surfaces & text.
  const studioTone = baseColorDef.studio[theme];
  style.setProperty('--studio-canvas', studioTone.canvas);
  style.setProperty('--studio-fg', studioTone.fg);
  style.setProperty('--studio-fg-muted', studioTone.fgMuted);

  // When a chromatic shadcn color theme is selected, apply it across active controls & focus accents;
  // when "default" monochrome is selected, preserve base monochrome active surfaces + studio accent.
  if (safe.shadcnColorTheme !== 'default') {
    style.setProperty('--studio-active-bg', shadcnVars.primary);
    style.setProperty('--studio-active-fg', shadcnVars['primary-foreground']);
    style.setProperty(
      '--studio-accent',
      theme === 'dark' ? colorThemeDef.accentDark : colorThemeDef.accentLight,
    );
    style.setProperty(
      '--studio-ring',
      theme === 'dark' ? colorThemeDef.accentDarkRing : colorThemeDef.accentLightRing,
    );
  } else {
    style.setProperty('--studio-active-bg', studioTone.activeBg);
    style.setProperty('--studio-active-fg', studioTone.activeFg);
    style.setProperty('--studio-accent', theme === 'dark' ? accentDef.dark : accentDef.light);
    style.setProperty('--studio-ring', theme === 'dark' ? accentDef.darkRing : accentDef.lightRing);
  }

  style.setProperty('--studio-font-family', APPEARANCE_FONT_STACKS[safe.fontFamily]);
  style.setProperty('--studio-font-scale', String(safe.fontScale));
  style.setProperty('--studio-design-scale', String(safe.designScale));
  style.setProperty('--studio-control-size', `${controlPx}px`);
  style.setProperty('--studio-chip-px', `${chipPx}px`);
  style.setProperty('--studio-border-w', borderWidth);
  style.setProperty('--studio-radius-sm', corners.sm);
  style.setProperty('--studio-radius-md', corners.md);
  style.setProperty('--studio-radius-lg', corners.lg);
  style.setProperty('--studio-radius-modal', corners.modal);
  style.setProperty('--studio-radius-pill', corners.pill);
  style.setProperty('--studio-radius-btn', corners.btn);

  // Surface opacity applies cleanly to frosted mode; solid/minimal stay crisp via CSS rules & base card/background.
  if (safe.surfaceStyle === 'frosted') {
    const elevatedOpacity = Math.min(0.98, Math.round((safe.surfaceOpacity + 0.1) * 100) / 100);
    style.setProperty(
      '--studio-surface',
      `rgba(${studioTone.surfaceRgb}, ${safe.surfaceOpacity})`,
    );
    style.setProperty(
      '--studio-surface-elevated',
      `rgba(${studioTone.elevatedRgb}, ${elevatedOpacity})`,
    );
  } else {
    style.removeProperty('--studio-surface');
    style.removeProperty('--studio-surface-elevated');
  }
}
