import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Download, Pipette, Plus, Upload, X } from 'lucide-react';
import type {
  MaterialMode,
  PatternType,
  StrokeMaterialConfig,
} from '../../engine/core/types';
import {
  downloadPaletteResult,
  exportPaletteToFormat,
  importPaletteFile,
  type PaletteFormat,
} from '../../storage/PaletteInterop';
import { useGuratStore } from '../store/useGuratStore';

export const SAVED_PALETTES_STORAGE_KEY = 'gurat-custom-palettes-v1';
const MAX_SAVED_COLORS = 64;

type ExportablePaletteFormat =
  | 'krita-gpl'
  | 'procreate-swatches'
  | 'adobe-aco'
  | 'adobe-ase';

const PALETTE_FORMAT_LABELS: Record<PaletteFormat, string> = {
  'krita-gpl': 'Krita (.gpl)',
  'procreate-swatches': 'Procreate (.swatches)',
  'adobe-aco': 'CSP / Photoshop (.aco)',
  'adobe-ase': 'Adobe (.ase)',
  'hex-list': 'Hex List (.hex)',
  'json-palette': 'JSON (.json)',
};

export type ColorHarmonyMode =
  | 'complementary'
  | 'analogous'
  | 'triadic'
  | 'split-complementary';

export interface ColorHarmonies {
  complementary: [string, string];
  analogous: [string, string, string];
  triadic: [string, string, string];
  splitComplementary: [string, string, string];
}

const HARMONY_MODES: Array<{ id: ColorHarmonyMode; label: string }> = [
  { id: 'complementary', label: 'Complementary' },
  { id: 'analogous', label: 'Analogous' },
  { id: 'triadic', label: 'Triadic' },
  { id: 'split-complementary', label: 'Split-Comp' },
];

const MATERIAL_MODES: Array<{ id: MaterialMode; label: string }> = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'shadeless', label: 'Shadeless' },
  { id: 'glow', label: 'Glow' },
  { id: 'glass', label: 'Glass' },
  { id: 'cutout', label: 'Cutout' },
];

const PATTERN_TYPES: Array<{ id: PatternType; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'dot', label: 'Dot' },
  { id: 'line', label: 'Line' },
  { id: 'cross', label: 'Cross' },
  { id: 'terrazzo', label: 'Terrazzo' },
  { id: 'stippled', label: 'Stippled' },
];

const STUDIO_SWATCHES = [
  '#14161a',
  '#475569',
  '#94a3b8',
  '#f4f5f7',
  '#dc2626',
  '#ea580c',
  '#d97706',
  '#10b981',
  '#06b6d4',
  '#2563eb',
  '#4f46e5',
  '#ec4899',
];

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = /^#?([0-9a-fA-F]{6})$/.exec(hex)?.[1] ?? '1e293b';
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-6) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n + m)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function normalizeHex6(hex: string): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (match) return `#${match[1].toLowerCase()}`;
  const short = /^#?([0-9a-fA-F]{3})$/.exec(hex.trim());
  if (short) {
    const [r, g, b] = short[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#1e293b';
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const norm = normalizeHex6(hex);
  const r = Number.parseInt(norm.slice(1, 3), 16) / 255;
  const g = Number.parseInt(norm.slice(3, 5), 16) / 255;
  const b = Number.parseInt(norm.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) * 0.5;
  let h = 0;
  let s = 0;
  if (delta > 1e-6) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c * 0.5;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n + m)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function computeColorHarmonies(hex: string): ColorHarmonies {
  const base = normalizeHex6(hex);
  const { h, s, l } = hexToHsl(base);
  const shift = (deg: number) => hslToHex(h + deg, s, l);
  return {
    complementary: [base, shift(180)],
    analogous: [shift(-30), base, shift(30)],
    triadic: [base, shift(120), shift(240)],
    splitComplementary: [base, shift(150), shift(210)],
  };
}

function loadSavedPalette(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(SAVED_PALETTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      if (!/^#[0-9a-fA-F]{6}$/.test(item)) continue;
      const lower = item.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      result.push(lower);
      if (result.length >= MAX_SAVED_COLORS) break;
    }
    return result;
  } catch {
    return [];
  }
}

function persistSavedPalette(colors: string[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SAVED_PALETTES_STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // ignore storage quota/privacy failures
  }
}

function PatternGlyph({ pattern }: { pattern: PatternType }) {
  switch (pattern) {
    case 'dot':
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <circle cx="4.5" cy="4.5" r="1.5" fill="currentColor" />
          <circle cx="11.5" cy="4.5" r="1.5" fill="currentColor" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <circle cx="4.5" cy="11.5" r="1.5" fill="currentColor" />
          <circle cx="11.5" cy="11.5" r="1.5" fill="currentColor" />
        </svg>
      );
    case 'line':
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <path
            d="M2 5h12M2 8h12M2 11h12"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'cross':
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <path
            d="M3 5h10M3 11h10M5 3v10M11 3v10"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'terrazzo':
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <polygon points="3,4 6,3 5,7" fill="currentColor" />
          <polygon points="10,3 13,5 11,8 9,6" fill="currentColor" />
          <polygon points="4,10 8,9 7,13 3,12" fill="currentColor" />
          <polygon points="10,11 13,10 12,13" fill="currentColor" />
        </svg>
      );
    case 'stippled':
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <circle cx="3.5" cy="5" r="0.9" fill="currentColor" />
          <circle cx="7" cy="3.5" r="0.8" fill="currentColor" />
          <circle cx="11.5" cy="4.5" r="1.0" fill="currentColor" />
          <circle cx="5.5" cy="8.5" r="1.0" fill="currentColor" />
          <circle cx="9.5" cy="7.5" r="0.85" fill="currentColor" />
          <circle cx="13" cy="9" r="0.8" fill="currentColor" />
          <circle cx="4" cy="12" r="0.85" fill="currentColor" />
          <circle cx="8" cy="12" r="0.95" fill="currentColor" />
          <circle cx="12" cy="12.5" r="0.75" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
          <circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M4.5 11.5l7-7" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
  }
}

export function ColorMaterialPopover() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const openPopover = useGuratStore((s) => s.openPopover);
  const handedness = useGuratStore((s) => s.handedness);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const isLeftHanded = handedness === 'left';

  const idPrefix = useId();
  const popoverRef = useRef<HTMLElement | null>(null);
  const paletteImportInputRef = useRef<HTMLInputElement | null>(null);
  const svPadRef = useRef<HTMLDivElement | null>(null);
  const svPointerIdRef = useRef<number | null>(null);
  const pendingSvColorRef = useRef<string | null>(null);
  const pendingSliderPatchRef = useRef<Partial<StrokeMaterialConfig> | null>(null);
  const selectionCount =
    snapshot.selectedStrokeIds.length + snapshot.selectedFillIds.length;
  const engineRef = useRef(engine);
  const selectionCountRef = useRef(selectionCount);

  const [hexDraft, setHexDraft] = useState(snapshot.material.color);
  const [hue, setHue] = useState(() => hexToHsv(snapshot.material.color).h);
  const [harmonyMode, setHarmonyMode] = useState<ColorHarmonyMode>('complementary');
  const [savedColors, setSavedColors] = useState<string[]>(() => loadSavedPalette());
  const [paletteExportFormat, setPaletteExportFormat] =
    useState<ExportablePaletteFormat>('krita-gpl');
  const [paletteFeedback, setPaletteFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [gradientEndDraft, setGradientEndDraft] = useState(
    () =>
      snapshot.material.gradientEndColor &&
      /^#[0-9a-fA-F]{6}$/.test(snapshot.material.gradientEndColor)
        ? snapshot.material.gradientEndColor.toLowerCase()
        : computeColorHarmonies(snapshot.material.color).complementary[1],
  );

  const harmonies = useMemo(
    () => computeColorHarmonies(snapshot.material.color),
    [snapshot.material.color],
  );

  useEffect(() => {
    if (
      snapshot.material.gradientEndColor &&
      /^#[0-9a-fA-F]{6}$/.test(snapshot.material.gradientEndColor)
    ) {
      setGradientEndDraft(snapshot.material.gradientEndColor.toLowerCase());
    }
  }, [snapshot.material.gradientEndColor]);

  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  useEffect(() => {
    selectionCountRef.current = selectionCount;
  }, [selectionCount]);

  useEffect(() => {
    const onPalettesUpdated = () => {
      setSavedColors(loadSavedPalette());
    };
    window.addEventListener('gurat:palettes-updated', onPalettesUpdated);
    return () => {
      window.removeEventListener('gurat:palettes-updated', onPalettesUpdated);
    };
  }, []);

  useEffect(() => {
    if (openPopover !== 'color') {
      svPointerIdRef.current = null;
      pendingSliderPatchRef.current = null;
      pendingSvColorRef.current = null;
    } else {
      setSavedColors(loadSavedPalette());
    }
  }, [openPopover]);

  useEffect(() => {
    setHexDraft(snapshot.material.color);
    const hsv = hexToHsv(snapshot.material.color);
    if (hsv.s > 0.02) {
      setHue(hsv.h);
    }
  }, [snapshot.material.color]);

  const flushPendingRestyle = () => {
    const svColor = pendingSvColorRef.current;
    pendingSvColorRef.current = null;
    const sliderPatch = pendingSliderPatchRef.current;
    pendingSliderPatchRef.current = null;

    const merged: Partial<StrokeMaterialConfig> = {
      ...(sliderPatch ?? {}),
      ...(svColor !== null ? { color: svColor } : {}),
    };
    if (Object.keys(merged).length > 0 && selectionCountRef.current > 0) {
      engineRef.current?.restyleSelected({ materialPatch: merged });
    }
  };

  useEffect(() => {
    return () => {
      const el = svPadRef.current;
      const pid = svPointerIdRef.current;
      if (el && pid !== null && typeof el.releasePointerCapture === 'function') {
        try {
          if (el.hasPointerCapture?.(pid)) {
            el.releasePointerCapture(pid);
          }
        } catch {
          // ignore
        }
      }
      svPointerIdRef.current = null;
      flushPendingRestyle();
    };
  }, []);

  useEffect(() => {
    if (openPopover !== 'color') return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      if (el?.closest('[aria-label="Brush controls"]')) return;
      setOpenPopover('none');
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openPopover, setOpenPopover]);

  if (openPopover !== 'color') return null;

  const { material } = snapshot;
  const hsv = hexToHsv(material.color);
  const activeHue = hsv.s > 0.02 ? hsv.h : hue;
  const hasPattern = material.pattern !== 'none';
  const angleDeg = Math.round(((material.patternAngle * 180) / Math.PI + 360) % 360);

  const previewMaterialPatch = (patch: Partial<StrokeMaterialConfig>) => {
    engine?.setMaterialConfig(patch);
  };

  const applyDiscreteMaterialPatch = (patch: Partial<StrokeMaterialConfig>) => {
    if (!engine) return;
    engine.setMaterialConfig(patch);
    if (selectionCount > 0) {
      engine.restyleSelected({ materialPatch: patch });
    }
  };

  const commitPendingSv = () => {
    const pendingColor = pendingSvColorRef.current;
    pendingSvColorRef.current = null;
    if (pendingColor !== null && selectionCountRef.current > 0) {
      engineRef.current?.restyleSelected({ materialPatch: { color: pendingColor } });
    }
  };

  const queueSliderPatch = (patch: Partial<StrokeMaterialConfig>) => {
    previewMaterialPatch(patch);
    pendingSliderPatchRef.current = {
      ...(pendingSliderPatchRef.current ?? {}),
      ...patch,
    };
  };

  const commitPendingSlider = () => {
    const pending = pendingSliderPatchRef.current;
    pendingSliderPatchRef.current = null;
    if (pending && Object.keys(pending).length > 0 && selectionCountRef.current > 0) {
      engineRef.current?.restyleSelected({ materialPatch: pending });
    }
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svPadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / (rect.width || 1)));
    const v = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / (rect.height || 1)));
    const nextColor = hsvToHex(activeHue, s, v);
    pendingSvColorRef.current = nextColor;
    previewMaterialPatch({ color: nextColor });
  };

  const handleImportPalette = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPaletteFeedback(null);
    try {
      const result = await importPaletteFile(file);
      if (!result.ok) {
        setPaletteFeedback({ kind: 'error', message: result.error });
        return;
      }
      const seen = new Set(savedColors);
      const merged = [...savedColors];
      let addedCount = 0;
      for (const hex of result.colors) {
        const normalized = normalizeHex6(hex);
        if (seen.has(normalized)) continue;
        if (merged.length >= MAX_SAVED_COLORS) break;
        seen.add(normalized);
        merged.push(normalized);
        addedCount += 1;
      }
      setSavedColors(merged);
      persistSavedPalette(merged);
      const formatLabel = PALETTE_FORMAT_LABELS[result.format] ?? 'palette';
      const totalCount = result.colors.length;
      const totalNoun = totalCount === 1 ? 'color' : 'colors';
      const addedNoun = addedCount === 1 ? 'color' : 'colors';
      const message =
        addedCount === totalCount
          ? `Imported ${addedCount} ${addedNoun} from ${formatLabel}`
          : addedCount > 0
            ? `Imported ${addedCount} new ${addedNoun} (${totalCount} in ${formatLabel})`
            : `All ${totalCount} ${totalNoun} from ${formatLabel} already saved`;
      setPaletteFeedback({ kind: 'success', message });
    } catch (err) {
      setPaletteFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to import color palette.',
      });
    }
  };

  const handleExportPalette = () => {
    setPaletteFeedback(null);
    try {
      const colorsToExport = savedColors.length > 0 ? savedColors : STUDIO_SWATCHES;
      const paletteName =
        savedColors.length > 0 ? 'Gurat Saved Palette' : 'Gurat Studio Palette';
      const exported = exportPaletteToFormat(
        colorsToExport,
        paletteName,
        paletteExportFormat,
      );
      downloadPaletteResult(exported);
      const noun = colorsToExport.length === 1 ? 'color' : 'colors';
      setPaletteFeedback({
        kind: 'success',
        message: `Exported ${colorsToExport.length} ${noun} as ${exported.fileName}`,
      });
    } catch (err) {
      setPaletteFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to export color palette.',
      });
    }
  };

  return (
    <section
      ref={popoverRef}
      aria-label="Color & Material"
      className={`studio-popover studio-scrollbar fixed top-1/2 z-30 flex max-h-[calc(100vh-110px)] w-[min(308px,calc(100vw-88px))] -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-[22px] p-3.5 ${
        isLeftHanded ? 'right-[74px] sm:right-[78px]' : 'left-[74px] sm:left-[78px]'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[13px] font-semibold tracking-tight">Color & Material</h2>
          {selectionCount > 0 ? (
            <p className="text-[10.5px] text-[var(--studio-fg-muted)]">
              Updating {selectionCount} selected
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setOpenPopover('none')}
          aria-label="Close Color & Material"
          className="studio-btn -mr-1.5"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* 2D Saturation-Value picker */}
      <div className="flex flex-col gap-2">
        <div
          ref={svPadRef}
          aria-label="Saturation and brightness picker"
          onPointerDown={(e) => {
            e.preventDefault();
            svPointerIdRef.current = e.pointerId;
            if (typeof e.currentTarget.setPointerCapture === 'function') {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
            }
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (svPointerIdRef.current !== e.pointerId) return;
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (svPointerIdRef.current === e.pointerId) {
              svPointerIdRef.current = null;
              if (typeof e.currentTarget.releasePointerCapture === 'function') {
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
              commitPendingSv();
            }
          }}
          onPointerCancel={(e) => {
            if (svPointerIdRef.current === e.pointerId) {
              svPointerIdRef.current = null;
              commitPendingSv();
            }
          }}
          onLostPointerCapture={() => {
            svPointerIdRef.current = null;
            commitPendingSv();
          }}
          className="relative h-28 w-full cursor-crosshair touch-none overflow-hidden rounded-xl border border-[var(--studio-border)]"
          style={{
            backgroundColor: `hsl(${Math.round(activeHue)}, 100%, 50%)`,
            backgroundImage:
              'linear-gradient(to top, #000000, rgba(0,0,0,0)), linear-gradient(to right, #ffffff, rgba(255,255,255,0))',
          }}
        >
          <span
            className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-md"
            style={{
              left: `${hsv.s * 100}%`,
              top: `${(1 - hsv.v) * 100}%`,
              backgroundColor: material.color,
            }}
          />
        </div>

        {/* Hue slider with >= 40px vertical touch target */}
        <div className="relative flex h-10 w-full items-center">
          <div
            aria-hidden="true"
            className="pointer-events-none h-3 w-full rounded-full border border-[var(--studio-border)]"
            style={{
              background:
                'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)',
            }}
          />
          <input
            type="range"
            aria-label="Hue"
            min={0}
            max={360}
            value={Math.round(activeHue)}
            onChange={(e) => {
              const nextHue = Number(e.target.value);
              setHue(nextHue);
              queueSliderPatch({
                color: hsvToHex(nextHue, hsv.s || 0.75, hsv.v || 0.85),
              });
            }}
            onPointerUp={commitPendingSlider}
            onPointerCancel={commitPendingSlider}
            onKeyUp={commitPendingSlider}
            onBlur={commitPendingSlider}
            className="studio-hue-slider absolute inset-0 w-full"
          />
        </div>

        {/* Hex + native swatch + 3D Eyedropper */}
        <div className="flex items-center gap-2">
          <label className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-[var(--studio-border)]">
            <span
              className="absolute inset-0"
              style={{ backgroundColor: material.color }}
            />
            <input
              type="color"
              aria-label="Color picker"
              value={/^#[0-9a-fA-F]{6}$/.test(material.color) ? material.color : '#1e293b'}
              onChange={(e) => applyDiscreteMaterialPatch({ color: e.target.value })}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
          <input
            type="text"
            aria-label="Hex color"
            value={hexDraft}
            onChange={(e) => {
              const value = e.target.value;
              setHexDraft(value);
              const normalized = value.startsWith('#') ? value : `#${value}`;
              if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
                applyDiscreteMaterialPatch({ color: normalized.toLowerCase() });
              }
            }}
            onBlur={() => setHexDraft(material.color)}
            className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 font-mono text-xs uppercase tracking-wide outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-ring)]"
          />
          <button
            type="button"
            aria-label="3D Eyedropper (I)"
            aria-pressed={snapshot.activeTool === 'eyedropper'}
            title="3D Eyedropper (I): pick color from canvas"
            onClick={() => {
              engine?.setTool('eyedropper');
              setOpenPopover('none');
            }}
            className={`studio-btn shrink-0 border border-[var(--studio-border)] ${
              snapshot.activeTool === 'eyedropper' ? 'studio-btn-active' : ''
            }`}
          >
            <Pipette className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Gradient Stroke toggle & end color */}
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--studio-fg)]">
              Gradient Stroke
            </span>
            <button
              type="button"
              role="switch"
              aria-label="Gradient Stroke"
              aria-checked={Boolean(material.gradientEndColor)}
              onClick={() => {
                if (material.gradientEndColor) {
                  applyDiscreteMaterialPatch({ gradientEndColor: undefined });
                } else {
                  const fallbackEnd = /^#[0-9a-fA-F]{6}$/.test(gradientEndDraft)
                    ? gradientEndDraft.toLowerCase()
                    : harmonies.complementary[1];
                  setGradientEndDraft(fallbackEnd);
                  applyDiscreteMaterialPatch({ gradientEndColor: fallbackEnd });
                }
              }}
              className={`relative inline-flex h-10 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                material.gradientEndColor
                  ? 'bg-[var(--studio-active-bg)]'
                  : 'bg-[var(--studio-track)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-6 w-6 rounded-full shadow-sm transition-transform duration-150 ${
                  material.gradientEndColor
                    ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                    : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                }`}
              />
            </button>
          </div>

          {material.gradientEndColor ? (
            <div className="flex flex-col gap-2">
              <div
                aria-hidden="true"
                className="h-3 w-full rounded-full border border-[var(--studio-border)]"
                style={{
                  background: `linear-gradient(to right, ${material.color}, ${material.gradientEndColor})`,
                }}
              />
              <div className="flex items-center gap-2">
                <label className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-[var(--studio-border)]">
                  <span
                    className="absolute inset-0"
                    style={{ backgroundColor: material.gradientEndColor }}
                  />
                  <input
                    type="color"
                    aria-label="Gradient end color"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(material.gradientEndColor)
                        ? material.gradientEndColor
                        : gradientEndDraft
                    }
                    onChange={(e) => {
                      const next = e.target.value.toLowerCase();
                      setGradientEndDraft(next);
                      applyDiscreteMaterialPatch({ gradientEndColor: next });
                    }}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </label>
                <input
                  type="text"
                  aria-label="Gradient end hex"
                  value={gradientEndDraft}
                  onChange={(e) => {
                    const value = e.target.value;
                    setGradientEndDraft(value);
                    const normalized = value.startsWith('#') ? value : `#${value}`;
                    if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
                      applyDiscreteMaterialPatch({
                        gradientEndColor: normalized.toLowerCase(),
                      });
                    }
                  }}
                  onBlur={() => {
                    if (material.gradientEndColor) {
                      setGradientEndDraft(material.gradientEndColor.toLowerCase());
                    }
                  }}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 font-mono text-xs uppercase tracking-wide outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-ring)]"
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* Color Harmony swatches */}
        <div className="flex flex-col gap-1.5 pt-0.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
            Harmonies
          </span>
          <div role="group" aria-label="Color harmony" className="grid grid-cols-2 gap-1">
            {HARMONY_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={harmonyMode === m.id}
                onClick={() => setHarmonyMode(m.id)}
                className={`studio-chip px-2 text-[10.5px] ${
                  harmonyMode === m.id ? 'studio-chip-active' : ''
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div
            role="group"
            aria-label="Harmony swatches"
            className="grid gap-1.5 pt-0.5"
            style={{
              gridTemplateColumns: `repeat(${
                harmonyMode === 'complementary' ? 2 : 3
              }, minmax(0, 1fr))`,
            }}
          >
            {(harmonyMode === 'complementary'
              ? harmonies.complementary
              : harmonyMode === 'analogous'
                ? harmonies.analogous
                : harmonyMode === 'triadic'
                  ? harmonies.triadic
                  : harmonies.splitComplementary
            ).map((swatch, idx) => (
              <button
                key={`${harmonyMode}-${idx}-${swatch}`}
                type="button"
                aria-label={`Harmony color ${swatch}`}
                onClick={() => applyDiscreteMaterialPatch({ color: swatch })}
                className="flex min-h-10 flex-col items-center justify-center gap-0.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1 transition-transform hover:scale-[1.03]"
              >
                <span
                  aria-hidden="true"
                  className="h-5 w-full rounded-md border border-black/10"
                  style={{ backgroundColor: swatch }}
                />
                <span className="font-mono text-[9.5px] uppercase text-[var(--studio-fg-muted)]">
                  {swatch}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Saved Custom Palettes */}
        <div className="flex flex-col gap-1.5 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
              Saved Palettes ({savedColors.length}/{MAX_SAVED_COLORS})
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={
                savedColors.length >= MAX_SAVED_COLORS ||
                savedColors.includes(normalizeHex6(material.color))
              }
              onClick={() => {
                const nextHex = normalizeHex6(material.color);
                if (savedColors.includes(nextHex) || savedColors.length >= MAX_SAVED_COLORS) {
                  return;
                }
                const next = [...savedColors, nextHex];
                setSavedColors(next);
                persistSavedPalette(next);
              }}
              className="studio-chip min-h-10 gap-1 px-2 text-[10.5px]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              <span>Save Color</span>
            </button>
            <input
              ref={paletteImportInputRef}
              type="file"
              accept=".gpl,.swatches,.aco,.ase,.hex,.json,.txt"
              aria-label="Import color palette"
              onChange={(e) => {
                void handleImportPalette(e);
              }}
              className="sr-only"
            />
            <button
              type="button"
              aria-label="Import palette"
              title="Import Krita/GIMP (.gpl), Procreate (.swatches), CSP/Photoshop (.aco), Adobe (.ase), Hex, or JSON palette"
              onClick={() => paletteImportInputRef.current?.click()}
              className="studio-chip min-h-10 gap-1 px-2 text-[10.5px]"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Import</span>
            </button>
          </div>
          {paletteFeedback ? (
            <div
              role={paletteFeedback.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border px-2.5 py-2 text-[10.5px] leading-snug break-words ${
                paletteFeedback.kind === 'error'
                  ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] text-[var(--studio-danger)]'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)]'
              }`}
            >
              {paletteFeedback.message}
            </div>
          ) : null}
          {savedColors.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--studio-border)] px-3 py-2.5 text-center text-[11px] text-[var(--studio-fg-muted)]">
              No saved colors yet.
            </p>
          ) : (
            <div
              className={`grid grid-cols-2 gap-1.5 ${
                savedColors.length > 8 ? 'studio-scrollbar max-h-[216px] overflow-y-auto pr-0.5' : ''
              }`}
            >
              {savedColors.map((swatch) => {
                const active = normalizeHex6(material.color) === swatch;
                return (
                  <div
                    key={swatch}
                    className={`flex min-w-0 items-center overflow-hidden rounded-xl border bg-[var(--studio-surface-subtle)] ${
                      active
                        ? 'border-[var(--studio-active-bg)] ring-1 ring-[var(--studio-ring)]'
                        : 'border-[var(--studio-border)]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Saved color ${swatch}`}
                      onClick={() => applyDiscreteMaterialPatch({ color: swatch })}
                      className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 pl-2 pr-1 text-left transition-colors hover:bg-[var(--studio-hover)]"
                    >
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 rounded-md border border-black/15"
                        style={{ backgroundColor: swatch }}
                      />
                      <span className="truncate font-mono text-[10px] uppercase text-[var(--studio-fg)]">
                        {swatch}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove saved color ${swatch}`}
                      onClick={() => {
                        const next = savedColors.filter((c) => c !== swatch);
                        setSavedColors(next);
                        persistSavedPalette(next);
                      }}
                      className="flex h-10 w-10 shrink-0 items-center justify-center text-[var(--studio-fg-muted)] transition-colors hover:bg-[var(--studio-danger-bg)] hover:text-[var(--studio-danger)]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            <select
              aria-label="Palette export format"
              value={paletteExportFormat}
              onChange={(e) =>
                setPaletteExportFormat(e.target.value as ExportablePaletteFormat)
              }
              className="min-h-10 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2 text-[10.5px] font-medium text-[var(--studio-fg)] focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)]"
            >
              <option value="krita-gpl">.gpl (Krita / GIMP)</option>
              <option value="procreate-swatches">.swatches (Procreate)</option>
              <option value="adobe-aco">.aco (CSP / Photoshop)</option>
              <option value="adobe-ase">.ase (Adobe)</option>
            </select>
            <button
              type="button"
              aria-label="Export palette"
              onClick={handleExportPalette}
              className="studio-chip min-h-10 shrink-0 gap-1 px-2.5 text-[10.5px]"
            >
              <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Export</span>
            </button>
          </div>
        </div>

        {/* Curated palette swatches (>= 40x40px touch targets) */}
        <div className="grid grid-cols-6 gap-1.5 pt-0.5">
          {STUDIO_SWATCHES.map((swatch) => {
            const active = material.color.toLowerCase() === swatch.toLowerCase();
            return (
              <button
                key={swatch}
                type="button"
                aria-label={`Color ${swatch}`}
                onClick={() => applyDiscreteMaterialPatch({ color: swatch })}
                className={`h-10 w-full min-w-10 rounded-lg border transition-transform hover:scale-105 ${
                  active
                    ? 'scale-105 border-[var(--studio-active-bg)] ring-2 ring-[var(--studio-ring)]'
                    : 'border-[var(--studio-border)]'
                }`}
                style={{ backgroundColor: swatch }}
              />
            );
          })}
        </div>

        {/* 1-tap Mental Canvas occlusion cloud / matte background swatch */}
        <button
          type="button"
          onClick={() =>
            applyDiscreteMaterialPatch({
              color: snapshot.environment.backgroundColor,
              opacity: 1,
            })
          }
          aria-label="Cloud White / Match BG"
          className={`studio-chip w-full justify-between gap-2 px-2.5 ${
            material.color.toLowerCase() ===
              snapshot.environment.backgroundColor.toLowerCase() &&
            Math.abs(material.opacity - 1) < 1e-3
              ? 'studio-chip-active'
              : ''
          }`}
        >
          <span className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-5 w-5 shrink-0 rounded-md border border-[var(--studio-border)]"
              style={{ backgroundColor: snapshot.environment.backgroundColor }}
            />
            <span>Cloud White / Match BG</span>
          </span>
          <span className="font-mono text-[10px] uppercase opacity-70">
            {snapshot.environment.backgroundColor}
          </span>
        </button>
      </div>

      <div className="studio-divider-x" aria-hidden="true" />

      {/* Material Mode */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
          Material
        </span>
        <div role="group" aria-label="Material mode" className="grid grid-cols-3 gap-1.5">
          {MATERIAL_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => applyDiscreteMaterialPatch({ mode: mode.id })}
              aria-pressed={material.mode === mode.id}
              className={`studio-chip ${material.mode === mode.id ? 'studio-chip-active' : ''}`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        {(material.mode === 'glow' || material.mode === 'glass') && (
          <div className="mt-1 flex flex-col gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-[11px] font-medium text-[var(--studio-fg)]">
                  Bloom Halo
                </span>
                <span className="text-[10px] text-[var(--studio-fg-muted)]">
                  {material.mode === 'glass'
                    ? 'Fresnel glass sheen; bloom lights nearby glow'
                    : 'Selective glow emission for light rays'}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Bloom Halo"
                aria-checked={snapshot.environment.bloomEnabled}
                onClick={() =>
                  engine?.updateEnvironment({
                    bloomEnabled: !snapshot.environment.bloomEnabled,
                  })
                }
                className={`relative inline-flex h-10 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                  snapshot.environment.bloomEnabled
                    ? 'bg-[var(--studio-active-bg)]'
                    : 'bg-[var(--studio-track)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-6 w-6 rounded-full shadow-sm transition-transform duration-150 ${
                    snapshot.environment.bloomEnabled
                      ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                      : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                  }`}
                />
              </button>
            </div>
            {snapshot.environment.bloomEnabled ? (
              <div className="flex flex-col">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor={`${idPrefix}-bloom-strength`} className="font-medium">
                    Halo Intensity
                  </label>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    {snapshot.environment.bloomStrength.toFixed(2)}
                  </span>
                </div>
                <input
                  id={`${idPrefix}-bloom-strength`}
                  type="range"
                  min={0.1}
                  max={2}
                  step={0.05}
                  value={snapshot.environment.bloomStrength}
                  onChange={(e) =>
                    engine?.updateEnvironment({
                      bloomStrength: Number(e.target.value),
                    })
                  }
                  className="studio-slider w-full"
                />
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="studio-divider-x" aria-hidden="true" />

      {/* Pattern selector */}
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
          Pattern
        </span>
        <div role="group" aria-label="Surface pattern" className="grid grid-cols-3 gap-1.5">
          {PATTERN_TYPES.map((pat) => (
            <button
              key={pat.id}
              type="button"
              onClick={() => applyDiscreteMaterialPatch({ pattern: pat.id })}
              aria-pressed={material.pattern === pat.id}
              className={`studio-chip flex-col gap-0.5 px-1.5 py-1.5 text-[10.5px] ${
                material.pattern === pat.id ? 'studio-chip-active' : ''
              }`}
            >
              <PatternGlyph pattern={pat.id} />
              <span>{pat.label}</span>
            </button>
          ))}
        </div>

        {/* Live Pattern Sliders (preview live, commit single undo entry on release) */}
        <div className={`flex flex-col gap-1.5 pt-1 ${hasPattern ? '' : 'opacity-50'}`}>
          <div className="flex flex-col">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor={`${idPrefix}-intensity`} className="font-medium">
                Intensity
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                {Math.round(material.patternIntensity * 100)}%
              </span>
            </div>
            <input
              id={`${idPrefix}-intensity`}
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!hasPattern}
              value={material.patternIntensity}
              onChange={(e) =>
                queueSliderPatch({ patternIntensity: Number(e.target.value) })
              }
              onPointerUp={commitPendingSlider}
              onPointerCancel={commitPendingSlider}
              onKeyUp={commitPendingSlider}
              onBlur={commitPendingSlider}
              className="studio-slider w-full"
            />
          </div>

          <div className="flex flex-col">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor={`${idPrefix}-angle`} className="font-medium">
                Angle
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">{angleDeg}°</span>
            </div>
            <input
              id={`${idPrefix}-angle`}
              type="range"
              min={0}
              max={360}
              step={1}
              disabled={!hasPattern}
              value={angleDeg}
              onChange={(e) =>
                queueSliderPatch({
                  patternAngle: (Number(e.target.value) * Math.PI) / 180,
                })
              }
              onPointerUp={commitPendingSlider}
              onPointerCancel={commitPendingSlider}
              onKeyUp={commitPendingSlider}
              onBlur={commitPendingSlider}
              className="studio-slider w-full"
            />
          </div>

          <div className="flex flex-col">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor={`${idPrefix}-contrast`} className="font-medium">
                Contrast
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                {Math.round(material.patternContrast * 100)}%
              </span>
            </div>
            <input
              id={`${idPrefix}-contrast`}
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!hasPattern}
              value={material.patternContrast}
              onChange={(e) =>
                queueSliderPatch({ patternContrast: Number(e.target.value) })
              }
              onPointerUp={commitPendingSlider}
              onPointerCancel={commitPendingSlider}
              onKeyUp={commitPendingSlider}
              onBlur={commitPendingSlider}
              className="studio-slider w-full"
            />
          </div>

          <div className="flex flex-col">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor={`${idPrefix}-scale`} className="font-medium">
                Scale
              </label>
              <span className="tabular-nums text-[var(--studio-fg-muted)]">
                {material.patternScale.toFixed(2)}×
              </span>
            </div>
            <input
              id={`${idPrefix}-scale`}
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              disabled={!hasPattern}
              value={material.patternScale}
              onChange={(e) =>
                queueSliderPatch({ patternScale: Number(e.target.value) })
              }
              onPointerUp={commitPendingSlider}
              onPointerCancel={commitPendingSlider}
              onKeyUp={commitPendingSlider}
              onBlur={commitPendingSlider}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
