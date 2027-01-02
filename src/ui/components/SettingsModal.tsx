import { useEffect, useId, type ReactNode } from 'react';
import {
  Check,
  FlipHorizontal2,
  Grid3x3,
  Hand,
  Keyboard,
  Laptop,
  LayoutGrid,
  Moon,
  Mouse,
  Orbit,
  Palette,
  PenTool,
  Plug,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  resolveStylusGamma,
  type ActiveInputDevice,
  type MousePressureMode,
  type StylusPressureCurve,
  type TouchPressureMode,
} from '../../engine/input/AdaptivePressureEngine';
import {
  STARTER_TEMPLATES,
  type StarterTemplateId,
} from '../../engine/core/StarterTemplates';
import type {
  DefaultPlaneMode,
  DepthAnchorMode,
  MirrorPlaneConfig,
  SurfaceTextureId,
} from '../../engine/core/types';
import {
  ENVIRONMENT_PRESETS,
  SURFACE_TEXTURES,
} from '../../engine/stage/StageManager';
import {
  useGuratStore,
  type SettingsTab,
} from '../store/useGuratStore';
import {
  APPEARANCE_ACCENTS,
  APPEARANCE_PRESETS,
  type AppearanceBorderWeight,
  type AppearanceComponentSize,
  type AppearanceCornerStyle,
  type AppearanceFontFamily,
  type AppearanceLogoStyle,
  type AppearanceSurfaceStyle,
} from '../appearance/AppearanceSettings';
import { SUPPORTED_LOCALES, useI18n, type Locale } from '../../i18n';
import { AiMcpSettingsTab } from './AiMcpSettingsTab';
import { GuratLogo } from './GuratLogo';
import { ShadcnThemeWorkbench } from './ShadcnThemeWorkbench';

export interface SettingsModalProps {
  onCreateFromTemplate: (templateId: StarterTemplateId) => Promise<boolean> | boolean | void;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: ReactNode }> = [
  { id: 'workspace', label: 'Workspace', icon: <SlidersHorizontal className="h-4 w-4 shrink-0" strokeWidth={1.75} /> },
  { id: 'drawing', label: 'Drawing', icon: <PenTool className="h-4 w-4 shrink-0" strokeWidth={1.75} /> },
  { id: 'canvas', label: 'Canvas', icon: <Palette className="h-4 w-4 shrink-0" strokeWidth={1.75} /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard className="h-4 w-4 shrink-0" strokeWidth={1.75} /> },
];

const DRAWING_PLANES: Array<{ id: DefaultPlaneMode; label: string; detail: string }> = [
  { id: 'view', label: '3D', detail: 'Camera view' },
  { id: 'xy', label: 'XY', detail: 'Front wall' },
  { id: 'yz', label: 'YZ', detail: 'Side wall' },
  { id: 'ground', label: 'XZ', detail: 'Ground floor' },
];

const MIRROR_AXES: Array<MirrorPlaneConfig['axis']> = ['x', 'y', 'z'];

const INPUT_DEVICE_INDICATORS: ReadonlyArray<{
  id: ActiveInputDevice;
  label: string;
}> = [
  { id: 'pen', label: 'Stylus' },
  { id: 'touch', label: 'Touch' },
  { id: 'mouse', label: 'Mouse' },
];

const STYLUS_CURVE_PRESETS: ReadonlyArray<{
  id: StylusPressureCurve;
  label: string;
}> = [
  { id: 'soft', label: 'Soft' },
  { id: 'linear', label: 'Linear' },
  { id: 'firm', label: 'Firm' },
  { id: 'custom', label: 'Custom' },
];

const TOUCH_PRESSURE_MODES: ReadonlyArray<{
  id: TouchPressureMode;
  label: string;
  description: string;
}> = [
  {
    id: 'adaptive',
    label: 'Adaptive',
    description: 'Uses finger contact area + gentle speed smoothing.',
  },
  {
    id: 'velocity',
    label: 'Velocity',
    description: 'Modulates stroke weight smoothly from finger drawing speed.',
  },
  {
    id: 'constant',
    label: 'Constant',
    description: 'Keeps steady stroke pressure regardless of finger speed or contact size.',
  },
];

const MOUSE_PRESSURE_MODES: ReadonlyArray<{
  id: MousePressureMode;
  label: string;
}> = [
  { id: 'velocity', label: 'Velocity' },
  { id: 'taper-only', label: 'Taper Only' },
  { id: 'constant', label: 'Constant' },
];

const CORNER_STYLES: ReadonlyArray<{
  id: AppearanceCornerStyle;
  label: string;
  radiusPx: string;
}> = [
  { id: 'sharp', label: 'Sharp', radiusPx: '2px' },
  { id: 'crisp', label: 'Crisp', radiusPx: '7px' },
  { id: 'rounded', label: 'Rounded', radiusPx: '12px' },
  { id: 'pill', label: 'Pill', radiusPx: '9999px' },
];

const SURFACE_STYLES: ReadonlyArray<{
  id: AppearanceSurfaceStyle;
  label: string;
  detail: string;
}> = [
  { id: 'frosted', label: 'Frosted', detail: 'Translucent glass' },
  { id: 'solid', label: 'Solid', detail: 'Crisp matte' },
  { id: 'minimal', label: 'Minimal', detail: 'Flat hairline' },
];

const BORDER_WEIGHTS: ReadonlyArray<{
  id: AppearanceBorderWeight;
  label: string;
}> = [
  { id: 'hairline', label: 'Hairline' },
  { id: 'standard', label: 'Standard' },
  { id: 'bold', label: 'Bold' },
];

const FONT_FAMILIES: ReadonlyArray<{
  id: AppearanceFontFamily;
  label: string;
}> = [
  { id: 'system', label: 'System Sans' },
  { id: 'geometric', label: 'Geometric' },
  { id: 'editorial', label: 'Editorial' },
  { id: 'mono', label: 'Mono' },
];

const COMPONENT_SIZES: ReadonlyArray<{
  id: AppearanceComponentSize;
  label: string;
  detail: string;
}> = [
  { id: 'compact', label: 'Compact', detail: '36px' },
  { id: 'comfortable', label: 'Comfortable', detail: '40px' },
  { id: 'spacious', label: 'Spacious', detail: '46px' },
];

const LOGO_STYLES: ReadonlyArray<{
  id: AppearanceLogoStyle;
  label: string;
}> = [
  { id: 'blue', label: 'Royal Blue' },
  { id: 'transparent', label: 'No Background' },
  { id: 'surface', label: 'Theme Surface' },
];

function buildStylusCurvePath(gamma: number, minPressure: number): string {
  const safeMin = Math.min(0.95, Math.max(0.02, Number.isFinite(minPressure) ? minPressure : 0.05));
  const safeGamma = Math.min(2.8, Math.max(0.35, Number.isFinite(gamma) ? gamma : 1.0));
  const steps = 16;
  const parts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const xNorm = i / steps;
    const yNorm = safeMin + Math.pow(xNorm, safeGamma) * (1 - safeMin);
    const px = 4 + xNorm * 48;
    const py = 28 - yNorm * 24;
    parts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(2)} ${py.toFixed(2)}`);
  }
  return parts.join(' ');
}

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: 'B', action: 'Draw tool' },
  { keys: 'S', action: 'Select tool' },
  { keys: 'F', action: 'Fill tool' },
  { keys: 'E', action: 'Erase / Vacuum toggle' },
  { keys: 'V', action: 'Vacuum tool' },
  { keys: 'L', action: 'Liquify tool' },
  { keys: 'G', action: 'Draw 3D Guide' },
  { keys: 'M', action: 'Toggle Mirror Symmetry' },
  { keys: 'C', action: 'Toggle Context Fade' },
  { keys: 'I', action: '3D Eyedropper' },
  { keys: 'J', action: 'Toggle Smart 3D Snap' },
  { keys: 'K', action: 'Toggle 3D Depth Lock' },
  { keys: 'Shift + K', action: 'Pick 3D Depth from stroke' },
  { keys: 'O', action: 'Orthographic / Perspective Toggle' },
  { keys: 'Alt + A', action: 'Toggle Animation Timeline' },
  { keys: ',', action: 'Previous animation frame' },
  { keys: '.', action: 'Next animation frame' },
  { keys: 'Ctrl + Z', action: 'Undo' },
  { keys: 'Ctrl + Shift + Z', action: 'Redo' },
  { keys: 'Ctrl + C', action: 'Copy selected' },
  { keys: 'Ctrl + V', action: 'Paste clipboard' },
  { keys: 'Ctrl + D', action: 'Duplicate selected' },
  { keys: 'Ctrl + S', action: 'Save sketch to disk' },
  { keys: 'Ctrl + ,', action: 'Toggle Settings' },
  { keys: 'Delete', action: 'Delete selected' },
  { keys: 'Escape', action: 'Close panel or clear selection' },
];

const TOUCH_GESTURES: Array<{ gesture: string; action: string; note?: string }> = [
  {
    gesture: '1-Finger Drag',
    action: 'Draw on canvas',
    note: 'Orbits 3D when Touch Orbit or Stylus-Only Draw is enabled',
  },
  {
    gesture: '1-Finger Hold (0.5s)',
    action: 'Sample color (Eyedropper)',
    note: 'Hold still to pick color from strokes or surfaces',
  },
  {
    gesture: 'Draw near 3D line',
    action: 'Smart 3D Snap & Depth Lock',
    note: 'Wide finger magnet locks onto existing 3D lines with an offset indicator above your finger',
  },
  { gesture: '2-Finger Tap', action: 'Undo' },
  { gesture: '3-Finger Tap', action: 'Redo' },
  { gesture: '2-Finger Pinch', action: 'Zoom in / out' },
  {
    gesture: '2-Finger Drag',
    action: 'Orbit 3D camera',
    note: 'Pans camera when Stylus mode or Trace View lock is active',
  },
  { gesture: '3-Finger Drag', action: 'Pan camera' },
];

const STYLUS_CONTROLS: Array<{ gesture: string; action: string; note?: string }> = [
  {
    gesture: 'Pen Tip Drag',
    action: 'Draw with pressure & tilt',
    note: 'Adjust curve and tilt response under Settings > Drawing',
  },
  {
    gesture: 'Pen Hover near 3D line',
    action: 'Preview 3D Snap point',
    note: 'Shows Endpoint or On-Stroke reticle before touching down and anchors stroke depth',
  },
  {
    gesture: 'Palm Rest',
    action: 'Automatic palm rejection',
    note: 'Blocks stray touch while drawing plus 250ms lift cooldown',
  },
  {
    gesture: '1-Finger Drag (with Stylus)',
    action: 'Orbit 3D camera',
    note: 'Finger navigates while pen draws; pans in Trace View lock',
  },
  {
    gesture: '2-Finger Drag / Pinch',
    action: 'Pan & zoom camera',
  },
  {
    gesture: 'Side Button + Drag',
    action: 'Orbit 3D camera',
    note: 'Hold Shift + Side Button drag to Pan',
  },
  {
    gesture: 'Middle Button + Drag',
    action: 'Pan camera',
  },
];

const MOUSE_TRACKPAD_CONTROLS: Array<{ gesture: string; action: string; note?: string }> = [
  { gesture: 'Left Drag', action: 'Draw or use active tool' },
  { gesture: 'Right Drag / Space + Drag', action: 'Orbit 3D camera' },
  { gesture: 'Middle Drag / Shift + Right Drag', action: 'Pan camera' },
  {
    gesture: 'Scroll / Trackpad',
    action: 'Zoom (Mouse) or Orbit (Trackpad)',
    note: 'Trackpad: Shift + scroll to Pan, Ctrl + scroll or pinch to Zoom',
  },
];

function SettingSwitchRow({
  label,
  description,
  checked,
  ariaLabel,
  onToggle,
}: {
  label: string;
  description?: string;
  checked: boolean;
  ariaLabel?: string;
  onToggle: () => void;
}) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-4 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium tracking-tight text-[var(--studio-fg)]">
          {label}
        </p>
        {description ? (
          <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
            {description}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? label}
        onClick={onToggle}
        className={`relative inline-flex h-10 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] focus-visible:outline-offset-2 ${
          checked ? 'bg-[var(--studio-active-bg)]' : 'bg-[var(--studio-track)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-6 w-6 rounded-full shadow-sm transition-transform duration-150 ${
            checked
              ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
              : 'translate-x-0 bg-[var(--studio-surface-elevated)] border border-[var(--studio-border)]'
          }`}
        />
      </button>
    </div>
  );
}

function TextureSwatchPreview({ id }: { id: SurfaceTextureId }) {
  switch (id) {
    case 'watercolor':
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 25% 30%, currentColor 0.75px, transparent 1.1px), radial-gradient(circle at 70% 65%, currentColor 0.65px, transparent 1.1px), radial-gradient(circle at 45% 80%, currentColor 0.6px, transparent 1px)',
            backgroundSize: '8px 8px',
            opacity: 0.72,
          }}
        />
      );
    case 'sketchbook':
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-[var(--studio-border)] bg-[#f4efe6]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(120, 96, 70, 0.18) 0px, rgba(120, 96, 70, 0.18) 1px, transparent 1px, transparent 4px)',
          }}
        />
      );
    case 'canvas-weave':
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(100,116,139,0.22) 0px, rgba(100,116,139,0.22) 1px, transparent 1px, transparent 5px), repeating-linear-gradient(90deg, rgba(100,116,139,0.22) 0px, rgba(100,116,139,0.22) 1px, transparent 1px, transparent 5px)',
          }}
        />
      );
    case 'blueprint':
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-blue-400/50 bg-[#1e3a5f]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(255,255,255,0.24) 0px, rgba(255,255,255,0.24) 1px, transparent 1px, transparent 6px), repeating-linear-gradient(90deg, rgba(255,255,255,0.24) 0px, rgba(255,255,255,0.24) 1px, transparent 1px, transparent 6px)',
          }}
        />
      );
    case 'dot-grid':
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(100,116,139,0.55) 1px, transparent 1.2px)',
            backgroundSize: '6px 6px',
            backgroundPosition: '2px 2px',
          }}
        />
      );
    default:
      return (
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]"
        />
      );
  }
}

export function SettingsModal({ onCreateFromTemplate }: SettingsModalProps) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const settingsOpen = useGuratStore((s) => s.settingsOpen);
  const settingsTab = useGuratStore((s) => s.settingsTab);
  const theme = useGuratStore((s) => s.theme);
  const handedness = useGuratStore((s) => s.handedness);
  const syncBackdropWithTheme = useGuratStore((s) => s.syncBackdropWithTheme);
  const adaptive = useGuratStore((s) => s.adaptiveInputSettings);
  const updateAdaptiveInputSettings = useGuratStore((s) => s.updateAdaptiveInputSettings);
  const resetAdaptiveInputSettings = useGuratStore((s) => s.resetAdaptiveInputSettings);
  const appearance = useGuratStore((s) => s.appearanceSettings);
  const updateAppearanceSettings = useGuratStore((s) => s.updateAppearanceSettings);
  const applyAppearancePreset = useGuratStore((s) => s.applyAppearancePreset);
  const resetAppearanceSettings = useGuratStore((s) => s.resetAppearanceSettings);
  const setSettingsOpen = useGuratStore((s) => s.setSettingsOpen);
  const setSettingsTab = useGuratStore((s) => s.setSettingsTab);
  const setTheme = useGuratStore((s) => s.setTheme);
  const setHandedness = useGuratStore((s) => s.setHandedness);
  const setSyncBackdropWithTheme = useGuratStore((s) => s.setSyncBackdropWithTheme);
  const { locale, setLocale, t } = useI18n();

  const idPrefix = useId();
  const tabs: Array<{ id: SettingsTab; label: string; icon: ReactNode }> = [
    ...TABS,
    {
      id: 'ai-mcp',
      label: t('settings.tab.aiMcp'),
      icon: <Plug className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
    },
  ];

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  const { environment } = snapshot;
  const activeTexture: SurfaceTextureId = environment.surfaceTexture ?? 'smooth';
  const intensityDisabled = activeTexture === 'smooth' && !environment.paperGrainEnabled;

  return (
    <div
      className="studio-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSettingsOpen(false);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="App Settings"
        className="studio-popover flex max-h-[min(88vh,740px)] w-[min(780px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight">Settings</h2>
            <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
              Preferences saved automatically on this device
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close Settings"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Tabs */}
        <div className="border-b border-[var(--studio-divider)] px-4 py-2.5 sm:px-5">
          <div
            role="tablist"
            aria-label="Settings sections"
            className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--studio-surface-subtle)] p-1 sm:grid-cols-4 md:grid-cols-5"
          >
            {tabs.map((tab) => {
              const active = settingsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={`${idPrefix}-tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`${idPrefix}-panel-${tab.id}`}
                  onClick={() => setSettingsTab(tab.id)}
                  className={`flex min-h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[12px] font-medium tracking-tight transition-colors ${
                    tab.id === 'ai-mcp' ? 'col-span-2 sm:col-span-4 md:col-span-1' : ''
                  } ${
                    active
                      ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)] shadow-xs'
                      : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="studio-scrollbar flex-1 overflow-y-auto p-4 sm:p-5">
          {settingsTab === 'workspace' ? (
            <div
              role="tabpanel"
              id={`${idPrefix}-panel-workspace`}
              aria-labelledby={`${idPrefix}-tab-workspace`}
              className="flex flex-col gap-4"
            >
              {/* Workspace Language */}
              <div className="flex flex-col gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold tracking-tight">
                    {t('language.sectionTitle')}
                  </h3>
                  <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                    {t('language.description')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5">
                  <label
                    htmlFor={`${idPrefix}-ui-locale`}
                    className="text-[12.5px] font-medium text-[var(--studio-fg)]"
                  >
                    {t('language.label')}
                  </label>
                  <select
                    id={`${idPrefix}-ui-locale`}
                    value={locale}
                    onChange={(e) => setLocale(e.target.value as Locale)}
                    className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] font-medium text-[var(--studio-fg)] sm:min-h-10"
                  >
                    {SUPPORTED_LOCALES.map((opt) => (
                      <option key={opt.id} value={opt.id} className="bg-[var(--studio-surface-elevated)]">
                        {opt.nativeLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Handedness */}
              <div className="flex flex-col gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold tracking-tight">
                    Handedness &amp; Layout Side
                  </h3>
                  <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                    Mirrors the tool rail, popovers, Stage drawer, camera gizmo, and bookmarks pill.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    aria-pressed={handedness === 'right'}
                    onClick={() => setHandedness('right')}
                    className={`flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                      handedness === 'right'
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <div>
                      <p className="text-[13px] font-semibold tracking-tight">
                        Right-Handed (Controls Left)
                      </p>
                      <p
                        className={`text-[11px] ${
                          handedness === 'right' ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                        }`}
                      >
                        Left hand taps tools while right hand draws
                      </p>
                    </div>
                    {handedness === 'right' ? (
                      <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                    ) : null}
                  </button>

                  <button
                    type="button"
                    aria-pressed={handedness === 'left'}
                    onClick={() => setHandedness('left')}
                    className={`flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                      handedness === 'left'
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <div>
                      <p className="text-[13px] font-semibold tracking-tight">
                        Left-Handed / Kidal (Controls Right)
                      </p>
                      <p
                        className={`text-[11px] ${
                          handedness === 'left' ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                        }`}
                      >
                        Right hand taps tools while left hand draws
                      </p>
                    </div>
                    {handedness === 'left' ? (
                      <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                    ) : null}
                  </button>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Appearance & UI Design System */}
              <div className="flex flex-col gap-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold tracking-tight">
                      Appearance &amp; Interface Style
                    </h3>
                    <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                      Customize theme, accent, corner curves, surface finish, typography, and control scale live.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => resetAppearanceSettings()}
                    className="studio-chip gap-1.5 px-3 text-[11.5px]"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Reset Style</span>
                  </button>
                </div>

                {/* Live Appearance Preview */}
                <div
                  aria-label="Live interface style preview"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-canvas)] p-3"
                >
                  <div className="studio-pill flex items-center gap-2 rounded-full px-3 py-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--studio-accent)]"
                    />
                    <span className="text-[12.5px] font-semibold tracking-tight">Gurat Studio</span>
                    <span className="text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round(appearance.fontScale * 100)}% · {Math.round(appearance.designScale * 100)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="studio-chip studio-chip-active pointer-events-none px-3 text-[11.5px]">
                      Primary
                    </span>
                    <span className="studio-chip pointer-events-none px-3 text-[11.5px]">
                      Secondary
                    </span>
                  </div>
                </div>

                {/* Curated Presets */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Style Presets
                  </span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {APPEARANCE_PRESETS.map((preset) => {
                      const matches =
                        appearance.accent === preset.settings.accent &&
                        appearance.surfaceStyle === preset.settings.surfaceStyle &&
                        appearance.cornerStyle === preset.settings.cornerStyle &&
                        appearance.borderWeight === preset.settings.borderWeight &&
                        appearance.fontFamily === preset.settings.fontFamily &&
                        appearance.componentSize === preset.settings.componentSize;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={matches}
                          onClick={() => applyAppearancePreset(preset.id)}
                          title={preset.summary}
                          className={`flex min-h-12 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
                            matches
                              ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                              : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                          }`}
                        >
                          <span className="text-[12px] font-semibold tracking-tight">
                            {preset.label}
                          </span>
                          <span
                            className={`mt-0.5 line-clamp-1 text-[11px] ${
                              matches ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                            }`}
                          >
                            {preset.settings.cornerStyle} · {preset.settings.surfaceStyle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Light / Dark Theme */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={theme === 'light'}
                    onClick={() => setTheme('light')}
                    className={`studio-chip gap-2 ${theme === 'light' ? 'studio-chip-active' : ''}`}
                  >
                    <Sun className="h-4 w-4" strokeWidth={1.75} />
                    <span>Light Studio</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={theme === 'dark'}
                    onClick={() => setTheme('dark')}
                    className={`studio-chip gap-2 ${theme === 'dark' ? 'studio-chip-active' : ''}`}
                  >
                    <Moon className="h-4 w-4" strokeWidth={1.75} />
                    <span>Dark Studio</span>
                  </button>
                </div>

                {/* Official shadcn/ui Design System & Theme Workbench */}
                <ShadcnThemeWorkbench />

                {/* Accent Color */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Studio Focus Accent (Monochrome Theme)
                  </span>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                    {APPEARANCE_ACCENTS.map((item) => {
                      const active =
                        appearance.shadcnColorTheme === 'default' && appearance.accent === item.id;
                      const swatch = theme === 'dark' ? item.dark : item.light;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            updateAppearanceSettings({
                              accent: item.id,
                              shadcnColorTheme: 'default',
                            })
                          }
                          className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                            style={{ backgroundColor: swatch }}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Corner Geometry (Edges / Curves) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Brand Logo Background
                  </span>
                  <div
                    role="group"
                    aria-label="Brand logo background"
                    className="grid grid-cols-3 gap-1.5"
                  >
                    {LOGO_STYLES.map((item) => {
                      const active = (appearance.logoStyle ?? 'blue') === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateAppearanceSettings({ logoStyle: item.id })}
                          className={`studio-chip gap-2 px-2.5 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          <GuratLogo size={22} variant={item.id} alt="" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Corner Geometry (Edges / Curves) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Corner Curves &amp; Edges
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {CORNER_STYLES.map((item) => {
                      const active = appearance.cornerStyle === item.id;
                      const matchedRadius =
                        item.id === 'sharp'
                          ? 0
                          : item.id === 'crisp'
                            ? 0.5
                            : item.id === 'pill'
                              ? 1
                              : 0.625;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            updateAppearanceSettings({
                              cornerStyle: item.id,
                              shadcnRadius: matchedRadius,
                            })
                          }
                          className={`studio-chip gap-2 px-3 text-[12px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 border-2 border-current"
                            style={{ borderRadius: item.radiusPx }}
                          />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Surface Material & Border Weight */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                      Surface Finish
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {SURFACE_STYLES.map((item) => {
                        const active = appearance.surfaceStyle === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={active}
                            title={item.detail}
                            onClick={() => updateAppearanceSettings({ surfaceStyle: item.id })}
                            className={`studio-chip px-2 text-[11.5px] ${
                              active ? 'studio-chip-active' : ''
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                      Border Weight
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {BORDER_WEIGHTS.map((item) => {
                        const active = appearance.borderWeight === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateAppearanceSettings({ borderWeight: item.id })}
                            className={`studio-chip px-2 text-[11.5px] ${
                              active ? 'studio-chip-active' : ''
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Glass Opacity (Frosted mode) */}
                <div className="flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`${idPrefix}-surface-opacity`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Panel Opacity (Frosted)
                    </label>
                    <span className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                      {appearance.surfaceStyle === 'frosted'
                        ? `${Math.round(appearance.surfaceOpacity * 100)}%`
                        : 'Opaque'}
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-surface-opacity`}
                    type="range"
                    min={65}
                    max={100}
                    step={5}
                    disabled={appearance.surfaceStyle !== 'frosted'}
                    aria-label="Panel opacity"
                    value={Math.round(appearance.surfaceOpacity * 100)}
                    onChange={(e) =>
                      updateAppearanceSettings({ surfaceOpacity: Number(e.target.value) / 100 })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Typography: Font Family & Font Size */}
                <div className="flex flex-col gap-2">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Typography
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {FONT_FAMILIES.map((item) => {
                      const active = appearance.fontFamily === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateAppearanceSettings({ fontFamily: item.id })}
                          className={`studio-chip px-2.5 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${idPrefix}-font-scale`}
                          className="text-[12px] font-medium text-[var(--studio-fg)]"
                        >
                          Font Size
                        </label>
                        <span className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                          {Math.round(appearance.fontScale * 100)}%
                        </span>
                      </div>
                      <input
                        id={`${idPrefix}-font-scale`}
                        type="range"
                        min={90}
                        max={120}
                        step={5}
                        aria-label="Font size scale"
                        value={Math.round(appearance.fontScale * 100)}
                        onChange={(e) =>
                          updateAppearanceSettings({ fontScale: Number(e.target.value) / 100 })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${idPrefix}-design-scale`}
                          className="text-[12px] font-medium text-[var(--studio-fg)]"
                        >
                          Design Scale
                        </label>
                        <span className="text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                          {Math.round(appearance.designScale * 100)}%
                        </span>
                      </div>
                      <input
                        id={`${idPrefix}-design-scale`}
                        type="range"
                        min={90}
                        max={115}
                        step={5}
                        aria-label="Overall design scale"
                        value={Math.round(appearance.designScale * 100)}
                        onChange={(e) =>
                          updateAppearanceSettings({ designScale: Number(e.target.value) / 100 })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>
                </div>

                {/* Component Size (Control Density) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                    Component Size
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {COMPONENT_SIZES.map((item) => {
                      const active = appearance.componentSize === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateAppearanceSettings({ componentSize: item.id })}
                          className={`studio-chip gap-1.5 px-2.5 text-[11.5px] ${
                            active ? 'studio-chip-active' : ''
                          }`}
                        >
                          <span>{item.label}</span>
                          <span
                            className={`text-[11px] tabular-nums ${
                              active ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                            }`}
                          >
                            {item.detail}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SettingSwitchRow
                  label="Sync 3D Backdrop with Theme"
                  description="Switches built-in studio backdrops between Paper White and Dark Slate when toggling theme."
                  checked={syncBackdropWithTheme}
                  onToggle={() => setSyncBackdropWithTheme(!syncBackdropWithTheme)}
                />
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Navigation & View */}
              <div className="flex flex-col gap-2.5">
                <h3 className="text-[13px] font-semibold tracking-tight">Navigation</h3>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={snapshot.navigationMode === 'mouse'}
                    onClick={() => engine?.setNavigationMode('mouse')}
                    className={`studio-chip gap-2 ${
                      snapshot.navigationMode === 'mouse' ? 'studio-chip-active' : ''
                    }`}
                  >
                    <Mouse className="h-4 w-4" strokeWidth={1.75} />
                    <span>Mouse</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={snapshot.navigationMode === 'trackpad'}
                    onClick={() => engine?.setNavigationMode('trackpad')}
                    className={`studio-chip gap-2 ${
                      snapshot.navigationMode === 'trackpad' ? 'studio-chip-active' : ''
                    }`}
                  >
                    <Laptop className="h-4 w-4" strokeWidth={1.75} />
                    <span>Trackpad</span>
                  </button>
                </div>

                <SettingSwitchRow
                  label="Touch Orbit Mode"
                  description="Use single-finger drag to orbit the 3D scene instead of drawing."
                  checked={snapshot.touchOrbitMode}
                  onToggle={() => engine?.setTouchOrbitMode(!snapshot.touchOrbitMode)}
                />

                <SettingSwitchRow
                  label="Context Fade"
                  description="Dim inactive groups and canvases while focusing on the active surface."
                  checked={snapshot.contextFadeEnabled}
                  onToggle={() => engine?.setContextFade(!snapshot.contextFadeEnabled)}
                />

                <SettingSwitchRow
                  label="Ground Grid"
                  description="Display the reference floor grid inside the 3D viewport."
                  checked={environment.showGrid}
                  onToggle={() =>
                    engine?.updateEnvironment({ showGrid: !environment.showGrid })
                  }
                />
              </div>
            </div>
          ) : settingsTab === 'drawing' ? (
            <div
              role="tabpanel"
              id={`${idPrefix}-panel-drawing`}
              aria-labelledby={`${idPrefix}-tab-drawing`}
              className="flex flex-col gap-4"
            >
              {/* Default Drawing Plane */}
              <div className="flex flex-col gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold tracking-tight">
                    Default Drawing Plane
                  </h3>
                  <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                    Used when no 3D Guide or Canvas Plane is active.
                  </p>
                </div>
                <div role="group" aria-label="Default drawing plane" className="grid grid-cols-4 gap-2">
                  {DRAWING_PLANES.map((plane) => {
                    const active = snapshot.defaultPlaneMode === plane.id;
                    return (
                      <button
                        key={plane.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => engine?.setDefaultPlaneMode(plane.id)}
                        className={`flex min-h-[54px] flex-col items-center justify-center rounded-2xl border px-2 py-2 text-center transition-colors ${
                          active
                            ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                        }`}
                      >
                        <span className="text-[13px] font-semibold">{plane.label}</span>
                        <span
                          className={`text-[10.5px] ${
                            active ? 'opacity-80' : 'text-[var(--studio-fg-muted)]'
                          }`}
                        >
                          {plane.detail}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Pen & Stroke Feel */}
              <div className="flex flex-col gap-2.5">
                <h3 className="text-[13px] font-semibold tracking-tight">Brush &amp; Input</h3>
                <SettingSwitchRow
                  label="Pressure Sensitivity"
                  description="Modulate stroke width and opacity from stylus pressure."
                  checked={snapshot.pressureEnabled}
                  onToggle={() => engine?.setPressureEnabled(!snapshot.pressureEnabled)}
                />

                <div className="flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-3">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <label htmlFor={`${idPrefix}-stabilization`} className="font-medium">
                      Stroke Stabilization
                    </label>
                    <span className="tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round(snapshot.stabilization * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-stabilization`}
                    type="range"
                    aria-label="Stroke Stabilization"
                    min={0}
                    max={1}
                    step={0.01}
                    value={snapshot.stabilization}
                    onChange={(e) => engine?.setStabilization(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>

                {/* Adaptive Input & Per-Device Pressure */}
                {(() => {
                  const activeDevice: ActiveInputDevice = snapshot.activeInputDevice ?? 'mouse';
                  const resolvedGamma = resolveStylusGamma(
                    adaptive.stylusCurve,
                    adaptive.stylusGamma,
                  );
                  const curvePath = buildStylusCurvePath(
                    resolvedGamma,
                    adaptive.stylusMinPressure,
                  );
                  const activeTouchModeMeta =
                    TOUCH_PRESSURE_MODES.find((m) => m.id === adaptive.touchPressureMode) ??
                    TOUCH_PRESSURE_MODES[0];

                  return (
                    <div className="mt-1 flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-[12.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
                            Adaptive Input &amp; Per-Device Pressure
                          </h4>
                          <p className="text-[11px] text-[var(--studio-fg-muted)]">
                            Auto-switches pressure response for stylus, touch, and mouse.
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label="Reset input pressure defaults"
                          onClick={resetAdaptiveInputSettings}
                          className="studio-chip min-h-10 gap-1.5 border-[var(--studio-border)] px-3 text-[11.5px]"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                          <span>Reset Defaults</span>
                        </button>
                      </div>

                      {/* Live Active Input Indicator */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2">
                        <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                          Active Input
                        </span>
                        <div
                          role="status"
                          aria-label="Active input device"
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {INPUT_DEVICE_INDICATORS.map((device) => {
                            const isActive = activeDevice === device.id;
                            const Icon =
                              device.id === 'pen'
                                ? PenTool
                                : device.id === 'touch'
                                  ? Hand
                                  : Mouse;
                            return (
                              <span
                                key={device.id}
                                data-input-device={device.id}
                                data-active={isActive ? 'true' : 'false'}
                                aria-current={isActive ? 'true' : undefined}
                                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                                  isActive
                                    ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                                <span>{device.label}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Stylus (Pen) Subsection */}
                      <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <PenTool
                              className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                              strokeWidth={1.75}
                            />
                            <span className="text-[12.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
                              Stylus (Pen)
                            </span>
                          </div>
                          <svg
                            width={56}
                            height={32}
                            viewBox="0 0 56 32"
                            aria-hidden="true"
                            data-testid="stylus-curve-preview"
                            className="shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg)]"
                          >
                            <line
                              x1="4"
                              y1="28"
                              x2="52"
                              y2="4"
                              stroke="currentColor"
                              strokeOpacity="0.22"
                              strokeWidth="1"
                              strokeDasharray="2 2"
                            />
                            <path
                              d={curvePath}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </div>

                        <div
                          role="group"
                          aria-label="Stylus pressure curve"
                          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
                        >
                          {STYLUS_CURVE_PRESETS.map((preset) => {
                            const active = adaptive.stylusCurve === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateAdaptiveInputSettings({ stylusCurve: preset.id })
                                }
                                className={`studio-chip min-h-10 ${
                                  active
                                    ? 'studio-chip-active'
                                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        {adaptive.stylusCurve === 'custom' ? (
                          <div className="flex flex-col gap-0.5 pt-0.5">
                            <div className="flex items-center justify-between text-[12px]">
                              <label
                                htmlFor={`${idPrefix}-stylus-gamma`}
                                className="font-medium text-[var(--studio-fg)]"
                              >
                                Custom Curve Gamma
                              </label>
                              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                                {adaptive.stylusGamma.toFixed(2)}
                              </span>
                            </div>
                            <input
                              id={`${idPrefix}-stylus-gamma`}
                              type="range"
                              aria-label="Stylus pressure gamma"
                              min={0.35}
                              max={2.8}
                              step={0.05}
                              value={adaptive.stylusGamma}
                              onChange={(e) =>
                                updateAdaptiveInputSettings({
                                  stylusGamma: Number(e.target.value),
                                })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                        ) : null}

                        <div className="flex flex-col gap-0.5 pt-0.5">
                          <div className="flex items-center justify-between text-[12px]">
                            <label
                              htmlFor={`${idPrefix}-stylus-tilt`}
                              className="font-medium text-[var(--studio-fg)]"
                            >
                              Tilt Sensitivity
                            </label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {Math.round(adaptive.stylusTiltSensitivity * 100)}%
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-stylus-tilt`}
                            type="range"
                            aria-label="Stylus tilt sensitivity"
                            min={0}
                            max={200}
                            step={5}
                            value={Math.round(adaptive.stylusTiltSensitivity * 100)}
                            onChange={(e) =>
                              updateAdaptiveInputSettings({
                                stylusTiltSensitivity: Number(e.target.value) / 100,
                              })
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <SettingSwitchRow
                          label="Stylus-Only Draw (Finger Orbit)"
                          description="Only stylus draws; single finger orbits the 3D view while palm and fingers never leave stray strokes."
                          checked={adaptive.stylusOnlyDraw}
                          onToggle={() =>
                            updateAdaptiveInputSettings({
                              stylusOnlyDraw: !adaptive.stylusOnlyDraw,
                            })
                          }
                        />
                      </div>

                      {/* Touch (Hand / Finger) Subsection */}
                      <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                        <div className="flex items-center gap-2">
                          <Hand
                            className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                            strokeWidth={1.75}
                          />
                          <span className="text-[12.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
                            Touch (Hand / Finger)
                          </span>
                        </div>

                        <div
                          role="group"
                          aria-label="Touch pressure mode"
                          className="grid grid-cols-3 gap-1.5"
                        >
                          {TOUCH_PRESSURE_MODES.map((mode) => {
                            const active = adaptive.touchPressureMode === mode.id;
                            return (
                              <button
                                key={mode.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateAdaptiveInputSettings({ touchPressureMode: mode.id })
                                }
                                className={`studio-chip min-h-10 ${
                                  active
                                    ? 'studio-chip-active'
                                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                                }`}
                              >
                                {mode.label}
                              </button>
                            );
                          })}
                        </div>

                        <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                          {activeTouchModeMeta.description}
                        </p>

                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between text-[12px]">
                            <label
                              htmlFor={`${idPrefix}-touch-min-pressure`}
                              className="font-medium text-[var(--studio-fg)]"
                            >
                              Touch Minimum Pressure
                            </label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {Math.round(adaptive.touchMinPressure * 100)}%
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-touch-min-pressure`}
                            type="range"
                            aria-label="Touch minimum pressure"
                            min={15}
                            max={90}
                            step={5}
                            disabled={adaptive.touchPressureMode === 'constant'}
                            value={Math.round(adaptive.touchMinPressure * 100)}
                            onChange={(e) =>
                              updateAdaptiveInputSettings({
                                touchMinPressure: Number(e.target.value) / 100,
                              })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      {/* Mouse / Trackpad Subsection */}
                      <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                        <div className="flex items-center gap-2">
                          <Mouse
                            className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                            strokeWidth={1.75}
                          />
                          <span className="text-[12.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
                            Mouse / Trackpad
                          </span>
                        </div>

                        <div
                          role="group"
                          aria-label="Mouse pressure mode"
                          className="grid grid-cols-3 gap-1.5"
                        >
                          {MOUSE_PRESSURE_MODES.map((mode) => {
                            const active = adaptive.mousePressureMode === mode.id;
                            return (
                              <button
                                key={mode.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateAdaptiveInputSettings({ mousePressureMode: mode.id })
                                }
                                className={`studio-chip min-h-10 ${
                                  active
                                    ? 'studio-chip-active'
                                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                                }`}
                              >
                                {mode.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between text-[12px]">
                            <label
                              htmlFor={`${idPrefix}-mouse-speed-response`}
                              className="font-medium text-[var(--studio-fg)]"
                            >
                              Mouse Speed Response
                            </label>
                            <span className="tabular-nums text-[var(--studio-fg-muted)]">
                              {Math.round(adaptive.mouseVelocityResponse * 100)}%
                            </span>
                          </div>
                          <input
                            id={`${idPrefix}-mouse-speed-response`}
                            type="range"
                            aria-label="Mouse speed response"
                            min={0}
                            max={100}
                            step={5}
                            disabled={adaptive.mousePressureMode !== 'velocity'}
                            value={Math.round(adaptive.mouseVelocityResponse * 100)}
                            onChange={(e) =>
                              updateAdaptiveInputSettings({
                                mouseVelocityResponse: Number(e.target.value) / 100,
                              })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Selection Mode */}
              <div className="flex flex-col gap-2">
                <h3 className="text-[13px] font-semibold tracking-tight">Drag Selection Mode</h3>
                <div role="group" aria-label="Drag selection mode" className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={snapshot.selectDragMode === 'lasso'}
                    onClick={() => engine?.setSelectDragMode?.('lasso')}
                    className={`studio-chip ${
                      snapshot.selectDragMode === 'lasso' ? 'studio-chip-active' : ''
                    }`}
                  >
                    Lasso Select
                  </button>
                  <button
                    type="button"
                    aria-pressed={snapshot.selectDragMode === 'box'}
                    onClick={() => engine?.setSelectDragMode?.('box')}
                    className={`studio-chip ${
                      snapshot.selectDragMode === 'box' ? 'studio-chip-active' : ''
                    }`}
                  >
                    Box Select
                  </button>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Symmetry & Guide Safety */}
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FlipHorizontal2 className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                      <span className="text-[13px] font-medium">Mirror Symmetry</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Mirror Symmetry"
                      aria-checked={snapshot.mirror.enabled}
                      onClick={() =>
                        engine?.setMirror({ enabled: !snapshot.mirror.enabled })
                      }
                      className={`relative inline-flex h-10 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors ${
                        snapshot.mirror.enabled
                          ? 'bg-[var(--studio-active-bg)]'
                          : 'bg-[var(--studio-track)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-6 w-6 rounded-full shadow-sm transition-transform duration-150 ${
                          snapshot.mirror.enabled
                            ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                            : 'translate-x-0 bg-[var(--studio-surface-elevated)] border border-[var(--studio-border)]'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11.5px] text-[var(--studio-fg-muted)]">
                      Mirror Axis
                    </span>
                    <div role="group" aria-label="Mirror axis" className="grid grid-cols-3 gap-1">
                      {MIRROR_AXES.map((axis) => (
                        <button
                          key={axis}
                          type="button"
                          aria-pressed={snapshot.mirror.axis === axis}
                          onClick={() => engine?.setMirror({ axis })}
                          className={`studio-chip min-w-10 px-3 uppercase ${
                            snapshot.mirror.axis === axis ? 'studio-chip-active' : ''
                          }`}
                        >
                          {axis}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <SettingSwitchRow
                  label="Guide Lock"
                  description="Constrain new strokes strictly onto the active 3D guide."
                  checked={snapshot.guideLock}
                  onToggle={() => engine?.setGuideLock(!snapshot.guideLock)}
                />

                <SettingSwitchRow
                  label="Isolate Active Guide"
                  description="Limit Erase, Vacuum, and Select actions to strokes on the active guide."
                  checked={snapshot.isolateGuide}
                  onToggle={() => engine?.setIsolateGuide(!snapshot.isolateGuide)}
                />

                <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                      <span className="text-[13px] font-medium">Radial Symmetry</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Radial Symmetry"
                      aria-checked={snapshot.radialSymmetry.enabled}
                      onClick={() =>
                        engine?.setRadialSymmetry({
                          enabled: !snapshot.radialSymmetry.enabled,
                        })
                      }
                      className={`relative inline-flex h-10 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors ${
                        snapshot.radialSymmetry.enabled
                          ? 'bg-[var(--studio-active-bg)]'
                          : 'bg-[var(--studio-track)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-6 w-6 rounded-full shadow-sm transition-transform duration-150 ${
                          snapshot.radialSymmetry.enabled
                            ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                            : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11.5px] text-[var(--studio-fg-muted)]">
                      Radial Axis
                    </span>
                    <div role="group" aria-label="Radial axis" className="grid grid-cols-3 gap-1">
                      {MIRROR_AXES.map((axis) => (
                        <button
                          key={axis}
                          type="button"
                          aria-label={`Radial axis ${axis.toUpperCase()}`}
                          aria-pressed={snapshot.radialSymmetry.axis === axis}
                          onClick={() => engine?.setRadialSymmetry({ axis })}
                          className={`studio-chip min-w-10 px-3 uppercase ${
                            snapshot.radialSymmetry.axis === axis ? 'studio-chip-active' : ''
                          }`}
                        >
                          {axis}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-0.5 pt-1">
                    <div className="flex items-center justify-between text-[12px]">
                      <label htmlFor={`${idPrefix}-radial-count`} className="font-medium">
                        Radial Copies
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {snapshot.radialSymmetry.count}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-radial-count`}
                      type="range"
                      aria-label="Radial Symmetry Count"
                      min={3}
                      max={16}
                      step={1}
                      value={snapshot.radialSymmetry.count}
                      onChange={(e) =>
                        engine?.setRadialSymmetry({ count: Number(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                <SettingSwitchRow
                  label="Snap to Endpoints"
                  description="Prioritize exact open stroke endpoints within the magnet radius."
                  checked={snapshot.snapToEndpoint}
                  onToggle={() => engine?.setSnapToEndpoint(!snapshot.snapToEndpoint)}
                />

                {/* Smart 3D Snap & Depth Lock calibration */}
                <div className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[13px] font-medium">Smart 3D Snap &amp; Depth Lock</span>
                      <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                        Screen-space magnet joins new lines onto existing 3D strokes from any camera angle or zoom level.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={snapshot.smartSnap?.enabled ?? true}
                      aria-label="Smart 3D Magnet Snap"
                      onClick={() =>
                        engine?.setSmartSnap?.({
                          enabled: !(snapshot.smartSnap?.enabled ?? true),
                        })
                      }
                      className={`relative mt-0.5 flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 transition-colors ${
                        snapshot.smartSnap?.enabled ?? true
                          ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)]'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)]'
                      }`}
                    >
                      <span
                        className={`h-5 w-5 rounded-full transition-transform ${
                          snapshot.smartSnap?.enabled ?? true
                            ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                            : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
                      Depth Anchor Mode
                    </span>
                    <div
                      role="group"
                      aria-label="Settings depth anchor mode"
                      className="grid grid-cols-3 gap-1.5"
                    >
                      {(
                        [
                          { id: 'auto', label: 'Auto Follow' },
                          { id: 'locked', label: 'Lock Depth' },
                          { id: 'view', label: 'Camera View' },
                        ] as Array<{ id: DepthAnchorMode; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={(snapshot.depthAnchor?.mode ?? 'auto') === opt.id}
                          onClick={() => engine?.setDepthAnchorMode?.(opt.id)}
                          className={`studio-chip px-2 text-[11.5px] ${
                            (snapshot.depthAnchor?.mode ?? 'auto') === opt.id
                              ? 'studio-chip-active'
                              : ''
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    <button
                      type="button"
                      aria-pressed={snapshot.smartSnap?.snapToStrokes ?? true}
                      onClick={() =>
                        engine?.setSmartSnap?.({
                          snapToStrokes: !(snapshot.smartSnap?.snapToStrokes ?? true),
                        })
                      }
                      className={`studio-chip px-2.5 text-[11.5px] ${
                        snapshot.smartSnap?.snapToStrokes ?? true ? 'studio-chip-active' : ''
                      }`}
                    >
                      Snap Curves
                    </button>
                    <button
                      type="button"
                      aria-pressed={snapshot.smartSnap?.autoAnchorDepth ?? true}
                      onClick={() =>
                        engine?.setSmartSnap?.({
                          autoAnchorDepth: !(snapshot.smartSnap?.autoAnchorDepth ?? true),
                        })
                      }
                      className={`studio-chip px-2.5 text-[11.5px] ${
                        snapshot.smartSnap?.autoAnchorDepth ?? true ? 'studio-chip-active' : ''
                      }`}
                    >
                      Anchor Depth
                    </button>
                    <button
                      type="button"
                      aria-pressed={snapshot.smartSnap?.autoConnectEnd ?? true}
                      onClick={() =>
                        engine?.setSmartSnap?.({
                          autoConnectEnd: !(snapshot.smartSnap?.autoConnectEnd ?? true),
                        })
                      }
                      className={`studio-chip px-2.5 text-[11.5px] ${
                        snapshot.smartSnap?.autoConnectEnd ?? true ? 'studio-chip-active' : ''
                      }`}
                    >
                      Connect Ends
                    </button>
                  </div>

                  <div className="flex flex-col gap-2 pt-1">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <label htmlFor={`${idPrefix}-touch-snap-radius`} className="font-medium">
                          Touch Magnet Radius
                        </label>
                        <span className="tabular-nums text-[var(--studio-fg-muted)]">
                          {snapshot.smartSnap?.touchRadiusPx ?? 26} px
                        </span>
                      </div>
                      <input
                        id={`${idPrefix}-touch-snap-radius`}
                        type="range"
                        aria-label="Touch Magnet Radius"
                        min={10}
                        max={56}
                        step={2}
                        value={snapshot.smartSnap?.touchRadiusPx ?? 26}
                        onChange={(e) =>
                          engine?.setSmartSnap?.({ touchRadiusPx: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <label htmlFor={`${idPrefix}-stylus-snap-radius`} className="font-medium">
                          Stylus Magnet Radius
                        </label>
                        <span className="tabular-nums text-[var(--studio-fg-muted)]">
                          {snapshot.smartSnap?.stylusRadiusPx ?? 16} px
                        </span>
                      </div>
                      <input
                        id={`${idPrefix}-stylus-snap-radius`}
                        type="range"
                        aria-label="Stylus Magnet Radius"
                        min={6}
                        max={44}
                        step={2}
                        value={snapshot.smartSnap?.stylusRadiusPx ?? 16}
                        onChange={(e) =>
                          engine?.setSmartSnap?.({ stylusRadiusPx: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <label htmlFor={`${idPrefix}-mouse-snap-radius`} className="font-medium">
                          Mouse Magnet Radius
                        </label>
                        <span className="tabular-nums text-[var(--studio-fg-muted)]">
                          {snapshot.smartSnap?.mouseRadiusPx ?? 14} px
                        </span>
                      </div>
                      <input
                        id={`${idPrefix}-mouse-snap-radius`}
                        type="range"
                        aria-label="Mouse Magnet Radius"
                        min={6}
                        max={40}
                        step={2}
                        value={snapshot.smartSnap?.mouseRadiusPx ?? 14}
                        onChange={(e) =>
                          engine?.setSmartSnap?.({ mouseRadiusPx: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
                  <span className="text-[13px] font-medium">Camera Projection</span>
                  <div
                    role="group"
                    aria-label="Camera projection"
                    className="grid grid-cols-2 gap-2"
                  >
                    <button
                      type="button"
                      aria-pressed={snapshot.cameraProjection === 'perspective'}
                      onClick={() => {
                        if (snapshot.cameraProjection !== 'perspective') {
                          engine?.toggleCameraProjection();
                        }
                      }}
                      className={`studio-chip ${
                        snapshot.cameraProjection === 'perspective'
                          ? 'studio-chip-active'
                          : ''
                      }`}
                    >
                      Perspective
                    </button>
                    <button
                      type="button"
                      aria-pressed={snapshot.cameraProjection === 'orthographic'}
                      onClick={() => {
                        if (snapshot.cameraProjection !== 'orthographic') {
                          engine?.toggleCameraProjection();
                        }
                      }}
                      className={`studio-chip ${
                        snapshot.cameraProjection === 'orthographic'
                          ? 'studio-chip-active'
                          : ''
                      }`}
                    >
                      Orthographic
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : settingsTab === 'canvas' ? (
            <div
              role="tabpanel"
              id={`${idPrefix}-panel-canvas`}
              aria-labelledby={`${idPrefix}-tab-canvas`}
              className="flex flex-col gap-5"
            >
              {/* Backdrop Color Presets */}
              <div className="flex flex-col gap-2.5">
                <h3 className="text-[13px] font-semibold tracking-tight">
                  Backdrop Color
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {ENVIRONMENT_PRESETS.map((preset) => {
                    const active = environment.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => engine?.applyEnvironmentPreset(preset.id)}
                        className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition-colors ${
                          active
                            ? 'border-[var(--studio-active-bg)] ring-1 ring-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                            : 'border-[var(--studio-border)] hover:bg-[var(--studio-hover)]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-7 w-7 shrink-0 rounded-lg border border-black/15"
                          style={{ backgroundColor: preset.backgroundColor }}
                        />
                        <span className="truncate text-[12px] font-medium">
                          {preset.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2">
                  <label htmlFor={`${idPrefix}-custom-bg`} className="text-[12.5px] font-medium">
                    Custom Backdrop Color
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] uppercase text-[var(--studio-fg-muted)]">
                      {environment.backgroundColor}
                    </span>
                    <input
                      id={`${idPrefix}-custom-bg`}
                      type="color"
                      aria-label="Custom backdrop color"
                      value={environment.backgroundColor}
                      onChange={(e) =>
                        engine?.updateEnvironment({
                          backgroundColor: e.target.value,
                          presetId: 'custom',
                        })
                      }
                      className="h-10 w-10 cursor-pointer rounded-lg border border-[var(--studio-border)] bg-transparent p-0.5"
                    />
                  </div>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Surface Textures */}
              <div className="flex flex-col gap-2.5">
                <div>
                  <h3 className="text-[13px] font-semibold tracking-tight">
                    Canvas Surface Texture
                  </h3>
                  <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                    Procedural WebGL grain, weave, drafting grid, or dot matrix.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Canvas surface textures"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {SURFACE_TEXTURES.map((tex) => {
                    const active = activeTexture === tex.id;
                    return (
                      <button
                        key={tex.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => engine?.updateEnvironment({ surfaceTexture: tex.id })}
                        className={`flex min-h-[58px] items-center gap-3 rounded-2xl border px-3 py-2 text-left transition-colors ${
                          active
                            ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)] ring-1 ring-[var(--studio-active-bg)]'
                            : 'border-[var(--studio-border)] hover:bg-[var(--studio-hover)]'
                        }`}
                      >
                        <TextureSwatchPreview id={tex.id} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium">
                            {tex.name}
                          </span>
                          <span className="block truncate text-[11px] text-[var(--studio-fg-muted)]">
                            {tex.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div
                    className={`flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5 ${
                      intensityDisabled ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <label htmlFor={`${idPrefix}-tex-intensity`} className="font-medium">
                        Texture Intensity
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round(environment.paperGrainIntensity * 100)}%
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-tex-intensity`}
                      type="range"
                      aria-label="Texture Intensity"
                      min={0}
                      max={0.6}
                      step={0.01}
                      disabled={intensityDisabled}
                      value={Math.min(0.6, environment.paperGrainIntensity)}
                      onChange={(e) =>
                        engine?.updateEnvironment({
                          paperGrainIntensity: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div
                    className={`flex flex-col gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5 ${
                      environment.showGrid ? '' : 'opacity-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <label htmlFor={`${idPrefix}-grid-opacity`} className="flex items-center gap-1.5 font-medium">
                        <Grid3x3 className="h-3.5 w-3.5 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                        <span>Ground Grid Opacity</span>
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {Math.round(environment.gridOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-grid-opacity`}
                      type="range"
                      aria-label="Ground Grid Opacity"
                      min={0.05}
                      max={1}
                      step={0.01}
                      disabled={!environment.showGrid}
                      value={environment.gridOpacity}
                      onChange={(e) =>
                        engine?.updateEnvironment({
                          gridOpacity: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Starter 3D Templates */}
              <div className="flex flex-col gap-2.5">
                <div>
                  <h3 className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
                    <LayoutGrid className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                    <span>Starter 3D Templates</span>
                  </h3>
                  <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                    Creates a new local sketch from the selected stage setup.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {STARTER_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        void onCreateFromTemplate(tpl.id);
                      }}
                      className="flex min-h-[68px] items-start gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-left transition-colors hover:border-[var(--studio-ring)] hover:bg-[var(--studio-hover)]"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/10"
                        style={{ backgroundColor: tpl.accentColor }}
                      >
                        <Orbit className="h-4 w-4 text-white" strokeWidth={1.8} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-semibold tracking-tight">
                          {tpl.name}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                          {tpl.subtitle}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : settingsTab === 'ai-mcp' ? (
            <div
              role="tabpanel"
              id={`${idPrefix}-panel-ai-mcp`}
              aria-labelledby={`${idPrefix}-tab-ai-mcp`}
            >
              <AiMcpSettingsTab />
            </div>
          ) : (
            <div
              role="tabpanel"
              id={`${idPrefix}-panel-shortcuts`}
              aria-labelledby={`${idPrefix}-tab-shortcuts`}
              className="flex flex-col gap-5"
            >
              {/* Touch Gestures */}
              <section aria-label="Touch gestures" className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <Hand className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                  <h3 className="text-[13px] font-semibold tracking-tight">Touch Gestures</h3>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TOUCH_GESTURES.map((item) => (
                    <div
                      key={item.gesture}
                      className="flex min-h-[48px] items-start justify-between gap-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-[var(--studio-fg)]">
                          {item.action}
                        </p>
                        {item.note ? (
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                            {item.note}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--studio-fg)]">
                        {item.gesture}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Stylus / Pen */}
              <section aria-label="Stylus and pen controls" className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <PenTool className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                  <h3 className="text-[13px] font-semibold tracking-tight">
                    Stylus &amp; Pen (Apple Pencil, S Pen, Wacom)
                  </h3>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {STYLUS_CONTROLS.map((item) => (
                    <div
                      key={item.gesture}
                      className="flex min-h-[48px] items-start justify-between gap-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-[var(--studio-fg)]">
                          {item.action}
                        </p>
                        {item.note ? (
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                            {item.note}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--studio-fg)]">
                        {item.gesture}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Mouse & Trackpad */}
              <section aria-label="Mouse and trackpad controls" className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <Mouse className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                  <h3 className="text-[13px] font-semibold tracking-tight">Mouse &amp; Trackpad</h3>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {MOUSE_TRACKPAD_CONTROLS.map((item) => (
                    <div
                      key={item.gesture}
                      className="flex min-h-[48px] items-start justify-between gap-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-[var(--studio-fg)]">
                          {item.action}
                        </p>
                        {item.note ? (
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                            {item.note}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--studio-fg)]">
                        {item.gesture}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="studio-divider-x" aria-hidden="true" />

              {/* Keyboard Shortcuts */}
              <section aria-label="Keyboard shortcuts" className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                  <Keyboard className="h-4 w-4 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                  <h3 className="text-[13px] font-semibold tracking-tight">Keyboard Shortcuts</h3>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SHORTCUTS.map((item) => (
                    <div
                      key={item.keys}
                      className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2"
                    >
                      <span className="text-[12.5px] text-[var(--studio-fg)]">
                        {item.action}
                      </span>
                      <kbd className="shrink-0 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--studio-fg)]">
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
