import type { DrawPointerSample } from './UniversalInputManager';

export type ActiveInputDevice = 'mouse' | 'pen' | 'touch';
export type StylusPressureCurve = 'soft' | 'linear' | 'firm' | 'custom';
export type TouchPressureMode = 'adaptive' | 'velocity' | 'constant';
export type MousePressureMode = 'velocity' | 'taper-only' | 'constant';

export interface AdaptiveInputSettings {
  stylusCurve: StylusPressureCurve;
  stylusGamma: number;
  stylusMinPressure: number;
  stylusTiltSensitivity: number;
  stylusOnlyDraw: boolean;
  touchPressureMode: TouchPressureMode;
  touchVelocityResponse: number;
  touchMinPressure: number;
  mousePressureMode: MousePressureMode;
  mouseVelocityResponse: number;
  mouseMinPressure: number;
}

const VALID_STYLUS_CURVES: ReadonlySet<StylusPressureCurve> = new Set([
  'soft',
  'linear',
  'firm',
  'custom',
]);
const VALID_TOUCH_MODES: ReadonlySet<TouchPressureMode> = new Set([
  'adaptive',
  'velocity',
  'constant',
]);
const VALID_MOUSE_MODES: ReadonlySet<MousePressureMode> = new Set([
  'velocity',
  'taper-only',
  'constant',
]);

const TOUCH_MAX_SPEED_PX_PER_SEC = 1400;
const TOUCH_EMA_ALPHA = 0.35;
const MOUSE_SPEED_SCALE_PX_PER_SEC = 600;
const MOUSE_EMA_ALPHA = 0.38;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function sanitizeFiniteNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return clamp(value, min, max);
}

function computeSpeedPxPerSec(
  sample: DrawPointerSample,
  prevSample: DrawPointerSample,
): number {
  const dtSec = Math.max((sample.timestamp - prevSample.timestamp) / 1000, 1 / 240);
  const dist = Math.hypot(
    sample.clientX - prevSample.clientX,
    sample.clientY - prevSample.clientY,
  );
  return Number.isFinite(dist) ? dist / dtSec : 0;
}

export function createDefaultAdaptiveInputSettings(): AdaptiveInputSettings {
  return {
    stylusCurve: 'linear',
    stylusGamma: 1.0,
    stylusMinPressure: 0.05,
    stylusTiltSensitivity: 1.0,
    stylusOnlyDraw: false,
    touchPressureMode: 'adaptive',
    touchVelocityResponse: 0.65,
    touchMinPressure: 0.35,
    mousePressureMode: 'velocity',
    mouseVelocityResponse: 0.75,
    mouseMinPressure: 0.25,
  };
}

export function sanitizeAdaptiveInputSettings(
  raw?: Partial<AdaptiveInputSettings> | null,
): AdaptiveInputSettings {
  const defaults = createDefaultAdaptiveInputSettings();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const stylusCurve =
    typeof raw.stylusCurve === 'string' &&
    VALID_STYLUS_CURVES.has(raw.stylusCurve as StylusPressureCurve)
      ? (raw.stylusCurve as StylusPressureCurve)
      : defaults.stylusCurve;

  const touchPressureMode =
    typeof raw.touchPressureMode === 'string' &&
    VALID_TOUCH_MODES.has(raw.touchPressureMode as TouchPressureMode)
      ? (raw.touchPressureMode as TouchPressureMode)
      : defaults.touchPressureMode;

  const mousePressureMode =
    typeof raw.mousePressureMode === 'string' &&
    VALID_MOUSE_MODES.has(raw.mousePressureMode as MousePressureMode)
      ? (raw.mousePressureMode as MousePressureMode)
      : defaults.mousePressureMode;

  return {
    stylusCurve,
    stylusGamma: sanitizeFiniteNumber(raw.stylusGamma, defaults.stylusGamma, 0.35, 2.8),
    stylusMinPressure: sanitizeFiniteNumber(
      raw.stylusMinPressure,
      defaults.stylusMinPressure,
      0.02,
      0.95,
    ),
    stylusTiltSensitivity: sanitizeFiniteNumber(
      raw.stylusTiltSensitivity,
      defaults.stylusTiltSensitivity,
      0,
      2.5,
    ),
    stylusOnlyDraw:
      typeof raw.stylusOnlyDraw === 'boolean' ? raw.stylusOnlyDraw : defaults.stylusOnlyDraw,
    touchPressureMode,
    touchVelocityResponse: sanitizeFiniteNumber(
      raw.touchVelocityResponse,
      defaults.touchVelocityResponse,
      0,
      1,
    ),
    touchMinPressure: sanitizeFiniteNumber(
      raw.touchMinPressure,
      defaults.touchMinPressure,
      0.05,
      0.95,
    ),
    mousePressureMode,
    mouseVelocityResponse: sanitizeFiniteNumber(
      raw.mouseVelocityResponse,
      defaults.mouseVelocityResponse,
      0,
      1,
    ),
    mouseMinPressure: sanitizeFiniteNumber(
      raw.mouseMinPressure,
      defaults.mouseMinPressure,
      0.05,
      0.95,
    ),
  };
}

export function resolveStylusGamma(
  curve: StylusPressureCurve,
  customGamma: number,
): number {
  switch (curve) {
    case 'soft':
      return 0.6;
    case 'linear':
      return 1.0;
    case 'firm':
      return 1.65;
    case 'custom':
      return Number.isFinite(customGamma) ? clamp(customGamma, 0.35, 2.8) : 1.0;
  }
}

export function evaluateAdaptivePressure(params: {
  sample: DrawPointerSample;
  prevSample: DrawPointerSample | null;
  prevSmoothedPressure: number;
  pressureEnabled: boolean;
  settings: AdaptiveInputSettings;
}): { pressure: number; tilt: [number, number] } {
  const { sample, prevSample, prevSmoothedPressure, pressureEnabled, settings } = params;

  if (!pressureEnabled) {
    return { pressure: 1, tilt: [0, 0] };
  }

  if (sample.pointerType === 'pen') {
    const raw =
      Number.isFinite(sample.pressure) && sample.pressure > 0 ? clamp01(sample.pressure) : 0.5;
    const gamma = resolveStylusGamma(settings.stylusCurve, settings.stylusGamma);
    const curved = Math.pow(raw, gamma);
    const minP = clamp(
      Number.isFinite(settings.stylusMinPressure) ? settings.stylusMinPressure : 0.05,
      0.02,
      0.95,
    );
    const pressure = clamp(minP + curved * (1 - minP), 0.02, 1);

    const tiltSensitivity = Number.isFinite(settings.stylusTiltSensitivity)
      ? clamp(settings.stylusTiltSensitivity, 0, 2.5)
      : 1.0;
    const rawTiltX = Number.isFinite(sample.tiltX) ? sample.tiltX : 0;
    const rawTiltY = Number.isFinite(sample.tiltY) ? sample.tiltY : 0;
    const tx = clamp((rawTiltX / 90) * tiltSensitivity, -1, 1);
    const ty = clamp((rawTiltY / 90) * tiltSensitivity, -1, 1);
    const tilt: [number, number] = [tx === 0 ? 0 : tx, ty === 0 ? 0 : ty];
    return { pressure, tilt };
  }

  if (sample.pointerType === 'touch') {
    if (settings.touchPressureMode === 'constant') {
      return { pressure: 0.85, tilt: [0, 0] };
    }

    const minP = clamp(
      Number.isFinite(settings.touchMinPressure) ? settings.touchMinPressure : 0.35,
      0.05,
      0.95,
    );
    const response = clamp01(
      Number.isFinite(settings.touchVelocityResponse) ? settings.touchVelocityResponse : 0.65,
    );

    let velocityPressure: number;
    if (prevSample === null) {
      velocityPressure = clamp(0.75, minP, 1);
    } else {
      const speed = computeSpeedPxPerSec(sample, prevSample);
      const speedNorm = clamp01(speed / TOUCH_MAX_SPEED_PX_PER_SEC);
      const velocityFactor = 1 - speedNorm * response;
      velocityPressure = clamp(minP + velocityFactor * (1 - minP), minP, 1);
    }

    const w = sample.contactWidth;
    const h = sample.contactHeight;
    const hasContactPad =
      typeof w === 'number' &&
      typeof h === 'number' &&
      Number.isFinite(w) &&
      Number.isFinite(h) &&
      w > 2 &&
      h > 2;

    let targetPressure = velocityPressure;
    if (settings.touchPressureMode === 'adaptive' && hasContactPad) {
      const contactNorm = clamp01((Math.sqrt(w * h) - 8) / 36);
      const contactPressure = minP + contactNorm * (1 - minP);
      targetPressure = 0.55 * contactPressure + 0.45 * velocityPressure;
    }

    const smoothed =
      prevSample !== null && Number.isFinite(prevSmoothedPressure)
        ? prevSmoothedPressure + (targetPressure - prevSmoothedPressure) * TOUCH_EMA_ALPHA
        : targetPressure;

    return {
      pressure: clamp(smoothed, minP, 1),
      tilt: [0, 0],
    };
  }

  // Mouse pressure modes
  if (settings.mousePressureMode === 'constant') {
    return { pressure: 0.85, tilt: [0, 0] };
  }
  if (settings.mousePressureMode === 'taper-only') {
    return { pressure: 0.82, tilt: [0, 0] };
  }

  const minP = clamp(
    Number.isFinite(settings.mouseMinPressure) ? settings.mouseMinPressure : 0.25,
    0.05,
    0.95,
  );
  if (prevSample === null) {
    return { pressure: clamp(0.75, minP, 1), tilt: [0, 0] };
  }

  const response = clamp01(
    Number.isFinite(settings.mouseVelocityResponse) ? settings.mouseVelocityResponse : 0.75,
  );
  const speed = computeSpeedPxPerSec(sample, prevSample);
  const inverseCurve = 1 / (1 + speed / MOUSE_SPEED_SCALE_PX_PER_SEC);
  const modulated = 1 - (1 - inverseCurve) * response;
  const targetPressure = clamp(minP + modulated * (1 - minP), minP, 1);

  const smoothed = Number.isFinite(prevSmoothedPressure)
    ? prevSmoothedPressure + (targetPressure - prevSmoothedPressure) * MOUSE_EMA_ALPHA
    : targetPressure;

  return {
    pressure: clamp(smoothed, minP, 1),
    tilt: [0, 0],
  };
}
