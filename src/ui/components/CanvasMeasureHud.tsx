import { useEffect, useId, useState } from 'react';
import {
  ArrowUpDown,
  Box,
  Check,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Ruler,
  Trash2,
  X,
} from 'lucide-react';
import type { AssetPlacementState } from '../../engine/assets/AssetPlacementController';
import type { MeasurementConfig, MeasurementUnit } from '../../engine/core/types';
import { formatLength, unitValueToMeters } from '../../engine/measurement/MeasurementEngine';
import {
  MAX_PUSH_PULL_HEIGHT_METERS,
  MAX_WALL_THICKNESS_METERS,
  MIN_PUSH_PULL_HEIGHT_METERS,
  MIN_WALL_THICKNESS_METERS,
  clampPushPullHeight,
  type VolumePushPullState,
} from '../../engine/modeling/VolumePushPullController';
import type { CanvasMeasureState } from '../../engine/tools/CanvasMeasureController';

export interface CanvasMeasureHudProps {
  measureState?: CanvasMeasureState | null;
  pushPullState?: VolumePushPullState | null;
  assetPlacementState?: AssetPlacementState | null;
  measurementConfig?: MeasurementConfig;
  onApplyCalibration?: (realMeters: number, displayUnit: MeasurementUnit) => void;
  onFinishChain?: () => void;
  onClearMeasure?: () => void;
  onCancelMeasure?: () => void;
  onChangePushPullHeight?: (heightMeters: number) => void;
  onChangePushPullThickness?: (thicknessMeters: number) => void;
  onFinishPushPull?: () => void;
  onCancelPushPull?: () => void;
  onRotateAssetByDeg?: (deg: number) => void;
  onConfirmAssetPlacement?: () => void;
  onCancelAssetPlacement?: () => void;
}

const CALIBRATION_UNITS: readonly MeasurementUnit[] = ['mm', 'cm', 'm'];

function formatMeterTrimmed(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return val.toFixed(2).replace(/\.?0+$/, '');
}

function roundToTwoDecimals(val: number): number {
  return Math.round(val * 100) / 100;
}

export function CanvasMeasureHud({
  measureState,
  pushPullState,
  assetPlacementState,
  measurementConfig,
  onApplyCalibration,
  onFinishChain,
  onClearMeasure,
  onCancelMeasure,
  onChangePushPullHeight,
  onChangePushPullThickness,
  onFinishPushPull,
  onCancelPushPull,
  onRotateAssetByDeg,
  onConfirmAssetPlacement,
  onCancelAssetPlacement,
}: CanvasMeasureHudProps) {
  const idPrefix = useId();
  const displayUnit: MeasurementUnit = measurementConfig?.displayUnit ?? 'm';

  const [calInputValue, setCalInputValue] = useState<string>('4');
  const [calUnit, setCalUnit] = useState<MeasurementUnit>(displayUnit);
  const [calError, setCalError] = useState<string | null>(null);

  const isMeasureActive = Boolean(measureState && measureState.mode !== 'none');
  const isPushPullActive = Boolean(pushPullState && pushPullState.active);
  const isAssetActive = Boolean(assetPlacementState && assetPlacementState.active);

  const activeKind: 'measure' | 'pushpull' | 'asset' | null = isMeasureActive
    ? 'measure'
    : isPushPullActive
      ? 'pushpull'
      : isAssetActive
        ? 'asset'
        : null;

  useEffect(() => {
    setCalUnit(displayUnit);
  }, [displayUnit]);

  useEffect(() => {
    if (!measureState?.awaitingInput) {
      setCalError(null);
    }
  }, [measureState?.awaitingInput]);

  const submitCalibration = () => {
    const parsed = Number.parseFloat(calInputValue);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setCalError('Enter a positive length');
      return;
    }
    const realMeters = unitValueToMeters(parsed, calUnit);
    if (!Number.isFinite(realMeters) || realMeters <= 0) {
      setCalError('Enter a positive length');
      return;
    }
    setCalError(null);
    onApplyCalibration?.(realMeters, calUnit);
  };

  useEffect(() => {
    if (!activeKind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeKind === 'measure') {
          onCancelMeasure?.();
        } else if (activeKind === 'pushpull') {
          if (onCancelPushPull) {
            onCancelPushPull();
          } else {
            onFinishPushPull?.();
          }
        } else if (activeKind === 'asset') {
          onCancelAssetPlacement?.();
        }
        return;
      }

      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'BUTTON' || target.tagName === 'SELECT')) {
          return;
        }
        if (activeKind === 'measure' && measureState?.mode === 'calibrate' && measureState.awaitingInput) {
          e.preventDefault();
          submitCalibration();
        } else if (activeKind === 'pushpull') {
          e.preventDefault();
          onFinishPushPull?.();
        } else if (activeKind === 'asset') {
          e.preventDefault();
          onConfirmAssetPlacement?.();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!activeKind) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Interactive Canvas Tool HUD"
      data-testid="canvas-measure-hud"
      className="studio-popover fixed left-1/2 top-20 z-30 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl px-3 py-2 text-xs text-[var(--studio-fg)]"
    >
      {activeKind === 'measure' && measureState ? (
        measureState.mode === 'calibrate' ? (
          <>
            <div className="flex items-center gap-2 pr-1">
              <span
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                style={{
                  backgroundColor: 'var(--studio-surface-subtle)',
                  color: 'var(--studio-accent)',
                }}
              >
                <Ruler className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div className="flex flex-col leading-tight">
                <span className="font-semibold tracking-tight text-[var(--studio-fg)]">
                  {measureState.points.length === 0
                    ? 'Click point 1 on canvas'
                    : measureState.points.length === 1
                      ? 'Click point 2 on canvas'
                      : 'Set real-world distance'}
                </span>
                <span className="tabular-nums text-[11px] text-[var(--studio-fg-muted)]">
                  {measureState.worldDistance > 0
                    ? measureState.totalMeters !== null
                      ? `${measureState.worldDistance.toFixed(2)} u (${formatLength(measureState.totalMeters, displayUnit)})`
                      : `${measureState.worldDistance.toFixed(2)} u`
                    : '2-point scale calibration'}
                </span>
              </div>
            </div>

            {measureState.awaitingInput ? (
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitCalibration();
                }}
              >
                <label htmlFor={`${idPrefix}-cal-val`} className="sr-only">
                  Known real length
                </label>
                <input
                  id={`${idPrefix}-cal-val`}
                  type="number"
                  inputMode="decimal"
                  min="0.001"
                  step="any"
                  aria-label="Known real length"
                  value={calInputValue}
                  onChange={(e) => {
                    setCalInputValue(e.target.value);
                    if (calError) setCalError(null);
                  }}
                  className="min-h-10 w-24 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-right text-xs font-semibold tabular-nums text-[var(--studio-fg)]"
                />

                <label htmlFor={`${idPrefix}-cal-unit`} className="sr-only">
                  Calibration unit
                </label>
                <select
                  id={`${idPrefix}-cal-unit`}
                  aria-label="Calibration unit"
                  value={calUnit}
                  onChange={(e) => setCalUnit(e.target.value as MeasurementUnit)}
                  className="min-h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-xs font-semibold text-[var(--studio-fg)]"
                >
                  {CALIBRATION_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>

                <button
                  type="submit"
                  className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3 font-semibold"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>Apply Scale</span>
                </button>

                <button
                  type="button"
                  onClick={() => onCancelMeasure?.()}
                  className="studio-chip min-h-10 gap-1 px-3"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>Cancel</span>
                </button>

                {calError ? (
                  <span
                    role="alert"
                    className="w-full text-[11px] font-medium text-[var(--studio-danger)]"
                  >
                    {calError}
                  </span>
                ) : null}
              </form>
            ) : (
              <button
                type="button"
                onClick={() => onCancelMeasure?.()}
                className="studio-chip min-h-10 gap-1 px-3"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>Cancel</span>
              </button>
            )}
          </>
        ) : (
          /* Chain dimension mode */
          <>
            <div className="flex items-center gap-2 pr-1">
              <span
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                style={{
                  backgroundColor: 'var(--studio-surface-subtle)',
                  color: 'var(--studio-accent)',
                }}
              >
                <Ruler className="h-4 w-4" strokeWidth={1.8} />
              </span>
              <div className="flex flex-col leading-tight">
                <span className="font-semibold tracking-tight text-[var(--studio-fg)]">
                  {measureState.points.length === 0
                    ? 'Click point 1 on canvas'
                    : measureState.points.length === 1
                      ? 'Click point 2 on canvas'
                      : 'Click next point to extend chain'}
                </span>
                <span className="tabular-nums text-[11px] text-[var(--studio-fg-muted)]">
                  {Math.max(0, measureState.points.length - 1)} segments | Total:{' '}
                  <strong className="font-semibold text-[var(--studio-fg)]">
                    {measureState.totalMeters !== null
                      ? formatLength(measureState.totalMeters, displayUnit, true)
                      : `${measureState.worldDistance.toFixed(2)} u`}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={measureState.points.length < 2}
                onClick={() => onFinishChain?.()}
                className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3 font-semibold"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Finish Chain</span>
              </button>
              <button
                type="button"
                disabled={measureState.points.length === 0}
                onClick={() => onClearMeasure?.()}
                className="studio-chip min-h-10 gap-1 px-3"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>Clear</span>
              </button>
              <button
                type="button"
                aria-label="Cancel measurement"
                onClick={() => onCancelMeasure?.()}
                className="studio-btn min-h-10 min-w-10"
              >
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>
          </>
        )
      ) : null}

      {activeKind === 'pushpull' && pushPullState ? (
        <>
          <div className="flex items-center gap-2 pr-1">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
              style={{
                backgroundColor: 'var(--studio-surface-subtle)',
                color: 'var(--studio-accent)',
              }}
            >
              <ArrowUpDown className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <div className="flex flex-col leading-tight">
              <span className="font-semibold tracking-tight text-[var(--studio-fg)]">
                Push/Pull: {pushPullState.volumeName || 'Volume'}
              </span>
              <span className="tabular-nums text-[11px] text-[var(--studio-fg-muted)]">
                Drag vertically on canvas or enter exact dimensions
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-label="Decrease height by 0.2m"
              onClick={() =>
                onChangePushPullHeight?.(
                  clampPushPullHeight(roundToTwoDecimals(pushPullState.previewHeightMeters - 0.2)),
                )
              }
              className="studio-chip min-h-10 gap-1 px-2.5 tabular-nums"
            >
              <Minus className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>-0.2m</span>
            </button>

            <label
              htmlFor={`${idPrefix}-pp-height`}
              className="flex items-center gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 min-h-10"
            >
              <span className="text-[11px] font-medium text-[var(--studio-fg-muted)]">
                Height (m)
              </span>
              <input
                id={`${idPrefix}-pp-height`}
                type="number"
                inputMode="decimal"
                aria-label="Height (m)"
                min={MIN_PUSH_PULL_HEIGHT_METERS}
                max={MAX_PUSH_PULL_HEIGHT_METERS}
                step="0.1"
                value={pushPullState.previewHeightMeters}
                onChange={(e) => {
                  const next = Number.parseFloat(e.target.value);
                  if (Number.isFinite(next)) {
                    onChangePushPullHeight?.(clampPushPullHeight(next));
                  }
                }}
                className="w-16 bg-transparent text-right text-xs font-semibold tabular-nums text-[var(--studio-fg)] focus:outline-none"
              />
            </label>

            <button
              type="button"
              aria-label="Increase height by 0.2m"
              onClick={() =>
                onChangePushPullHeight?.(
                  clampPushPullHeight(roundToTwoDecimals(pushPullState.previewHeightMeters + 0.2)),
                )
              }
              className="studio-chip min-h-10 gap-1 px-2.5 tabular-nums"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>+0.2m</span>
            </button>

            <label
              htmlFor={`${idPrefix}-pp-thick`}
              className="flex items-center gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 min-h-10"
            >
              <span className="text-[11px] font-medium text-[var(--studio-fg-muted)]">
                Thickness (m)
              </span>
              <input
                id={`${idPrefix}-pp-thick`}
                type="number"
                inputMode="decimal"
                aria-label="Thickness (m)"
                min={MIN_WALL_THICKNESS_METERS}
                max={MAX_WALL_THICKNESS_METERS}
                step="0.05"
                value={pushPullState.wallThicknessMeters}
                onChange={(e) => {
                  const next = Number.parseFloat(e.target.value);
                  if (Number.isFinite(next)) {
                    const clamped = Math.max(
                      MIN_WALL_THICKNESS_METERS,
                      Math.min(MAX_WALL_THICKNESS_METERS, next),
                    );
                    onChangePushPullThickness?.(clamped);
                  }
                }}
                className="w-14 bg-transparent text-right text-xs font-semibold tabular-nums text-[var(--studio-fg)] focus:outline-none"
              />
            </label>

            <button
              type="button"
              onClick={() => onFinishPushPull?.()}
              className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3 font-semibold"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Done</span>
            </button>
          </div>
        </>
      ) : null}

      {activeKind === 'asset' && assetPlacementState ? (
        <>
          <div className="flex items-center gap-2 pr-1">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
              style={{
                backgroundColor: 'var(--studio-surface-subtle)',
                color: 'var(--studio-accent)',
              }}
            >
              <Box className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <div className="flex flex-col leading-tight">
              <span className="font-semibold tracking-tight text-[var(--studio-fg)]">
                {assetPlacementState.assetName}
              </span>
              <span className="tabular-nums text-[11px] text-[var(--studio-fg-muted)]">
                {formatMeterTrimmed(assetPlacementState.widthMeters)} ×{' '}
                {formatMeterTrimmed(assetPlacementState.depthMeters)} ×{' '}
                {formatMeterTrimmed(assetPlacementState.heightMeters)} m |{' '}
                {Math.round((assetPlacementState.rotationYRad * 180) / Math.PI)}°
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRotateAssetByDeg?.(-45)}
              className="studio-chip min-h-10 gap-1 px-2.5 tabular-nums"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Rotate -45°</span>
            </button>

            <button
              type="button"
              onClick={() => onRotateAssetByDeg?.(45)}
              className="studio-chip min-h-10 gap-1 px-2.5 tabular-nums"
            >
              <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Rotate +45°</span>
            </button>

            <button
              type="button"
              onClick={() => onRotateAssetByDeg?.(90)}
              className="studio-chip min-h-10 gap-1 px-2.5 tabular-nums"
            >
              <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Rotate 90°</span>
            </button>

            <button
              type="button"
              onClick={() => onConfirmAssetPlacement?.()}
              className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3 font-semibold"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Place Here</span>
            </button>

            <button
              type="button"
              onClick={() => onCancelAssetPlacement?.()}
              className="studio-chip min-h-10 gap-1 px-3"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Cancel</span>
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
