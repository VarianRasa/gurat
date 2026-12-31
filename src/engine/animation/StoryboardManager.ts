import type {
  AnimationConfig,
  AudioMarkerData,
  StoryboardShotData,
} from '../core/types';
import { getFrameHold } from './TimelineManager';
import { generateScaledVectorPdf, type PdfExportResult } from '../export/PdfExporter';

export interface StoryboardExposureSummary {
  totalSourceFrames: number;
  totalExposures: number;
  durationSec: number;
  fps: number;
  shotBreakdown: Array<{
    shotId: string;
    name: string;
    sourceFrames: number;
    exposures: number;
    durationSec: number;
    startExposureIndex: number;
  }>;
}

/**
 * R4.1 & R4.2: Unified timing calculation across Storyboard shots, frame holds, and FPS.
 * Example: 2 shots totaling 58 source frames at 12 fps where 2 frames have hold=2 =>
 * 60 exposures => exact 5.00 seconds!
 */
export function computeStoryboardExposureSummary(
  shots: ReadonlyArray<StoryboardShotData>,
  animation: AnimationConfig,
): StoryboardExposureSummary {
  const fps = Math.max(1, animation.fps || 12);
  let totalSourceFrames = 0;
  let totalExposures = 0;
  const shotBreakdown: StoryboardExposureSummary['shotBreakdown'] = [];

  for (const shot of shots) {
    const start = Math.max(0, Math.min(animation.frameCount - 1, Math.trunc(shot.startFrame)));
    const end = Math.max(start, Math.min(animation.frameCount - 1, Math.trunc(shot.endFrame)));
    const startExposureIndex = totalExposures;
    let shotExposures = 0;
    const shotSourceFrames = end - start + 1;
    for (let f = start; f <= end; f++) {
      shotExposures += getFrameHold(animation, f);
    }
    totalSourceFrames += shotSourceFrames;
    totalExposures += shotExposures;
    shotBreakdown.push({
      shotId: shot.id,
      name: shot.name,
      sourceFrames: shotSourceFrames,
      exposures: shotExposures,
      durationSec: shotExposures / fps,
      startExposureIndex,
    });
  }

  return {
    totalSourceFrames,
    totalExposures,
    durationSec: totalExposures / fps,
    fps,
    shotBreakdown,
  };
}

export interface ShotReorderImpact {
  reorderedShots: StoryboardShotData[];
  affectedMarkerCount: number;
  totalDurationSecBefore: number;
  totalDurationSecAfter: number;
  affectedRevisionCount: number;
  warnings: string[];
}

/**
 * R4.1: Previews the impact of reordering storyboard shots before committing.
 */
export function previewShotReorderImpact(
  shots: ReadonlyArray<StoryboardShotData>,
  fromIndex: number,
  toIndex: number,
  animation: AnimationConfig,
  markers: ReadonlyArray<AudioMarkerData>,
  linkedRevisionShotIds: ReadonlyArray<string> = [],
): ShotReorderImpact {
  const before = computeStoryboardExposureSummary(shots, animation);
  const next = shots.map((s) => ({ ...s }));
  if (
    fromIndex >= 0 &&
    fromIndex < next.length &&
    toIndex >= 0 &&
    toIndex < next.length &&
    fromIndex !== toIndex
  ) {
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
  }
  const after = computeStoryboardExposureSummary(next, animation);
  const movedShot = shots[fromIndex];
  const affectedMarkerCount = movedShot
    ? markers.filter((m) => m.frame >= movedShot.startFrame && m.frame <= movedShot.endFrame).length
    : 0;
  const affectedRevisionCount = movedShot
    ? linkedRevisionShotIds.filter((id) => id === movedShot.id).length
    : 0;

  const warnings: string[] = [];
  if (affectedMarkerCount > 0) {
    warnings.push(`${affectedMarkerCount} audio marker(s) fall inside the moved shot.`);
  }
  if (affectedRevisionCount > 0) {
    warnings.push(
      `${affectedRevisionCount} revision note(s) remain linked to Shot ID "${movedShot?.id}".`,
    );
  }

  return {
    reorderedShots: next,
    affectedMarkerCount,
    totalDurationSecBefore: before.durationSec,
    totalDurationSecAfter: after.durationSec,
    affectedRevisionCount,
    warnings,
  };
}

/**
 * R4.2: Evaluates audio marker sync accuracy against a target time in seconds (within 1-frame tolerance).
 */
export function evaluateMarkerAudioSync(
  markerFrame: number,
  targetTimeSec: number,
  animation: AnimationConfig,
): { markerTimeSec: number; deltaSec: number; withinOneFrame: boolean } {
  const fps = Math.max(1, animation.fps || 12);
  let exposuresBefore = 0;
  for (let f = 0; f < markerFrame; f++) {
    exposuresBefore += getFrameHold(animation, f);
  }
  const markerTimeSec = exposuresBefore / fps;
  const deltaSec = Math.abs(markerTimeSec - targetTimeSec);
  const oneFrameSec = 1 / fps;
  return {
    markerTimeSec,
    deltaSec,
    withinOneFrame: deltaSec <= oneFrameSec + 1e-6,
  };
}

export interface NumberedSequenceFrame {
  index: number;
  sourceFrame: number;
  shotId: string | null;
  filename: string;
  pngDataUrl: string;
}

export interface SequenceExportResult {
  ok: true;
  cancelled: boolean;
  frames: NumberedSequenceFrame[];
  fps: number;
  durationSec: number;
}

/**
 * R4.3: Exports a numbered transparent PNG frame sequence for shots or a frame range.
 * Works reliably even on browsers without MediaRecorder video encoding!
 */
export async function exportNumberedPngSequence(options: {
  shots: ReadonlyArray<StoryboardShotData>;
  animation: AnimationConfig;
  filePrefix: string;
  renderFramePng: (sourceFrame: number, shot: StoryboardShotData | null) => Promise<string> | string;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number) => void;
}): Promise<SequenceExportResult> {
  const summary = computeStoryboardExposureSummary(options.shots, options.animation);
  const safePrefix =
    options.filePrefix.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'gurat_seq';

  const plan: Array<{ sourceFrame: number; shot: StoryboardShotData | null }> = [];
  if (options.shots.length > 0) {
    for (const shot of options.shots) {
      const start = Math.max(0, Math.trunc(shot.startFrame));
      const end = Math.max(start, Math.trunc(shot.endFrame));
      for (let f = start; f <= end; f++) {
        const holds = getFrameHold(options.animation, f);
        for (let h = 0; h < holds; h++) {
          plan.push({ sourceFrame: f, shot });
        }
      }
    }
  } else {
    const start = options.animation.playbackStart ?? 0;
    const end = options.animation.playbackEnd ?? Math.max(0, options.animation.frameCount - 1);
    for (let f = start; f <= end; f++) {
      const holds = getFrameHold(options.animation, f);
      for (let h = 0; h < holds; h++) {
        plan.push({ sourceFrame: f, shot: null });
      }
    }
  }

  const frames: NumberedSequenceFrame[] = [];
  for (let i = 0; i < plan.length; i++) {
    if (options.signal?.aborted) {
      return {
        ok: true,
        cancelled: true,
        frames,
        fps: options.animation.fps,
        durationSec: frames.length / Math.max(1, options.animation.fps),
      };
    }
    const step = plan[i];
    const pngDataUrl = await options.renderFramePng(step.sourceFrame, step.shot);
    const num = String(i + 1).padStart(4, '0');
    frames.push({
      index: i + 1,
      sourceFrame: step.sourceFrame,
      shotId: step.shot?.id ?? null,
      filename: `${safePrefix}_${num}.png`,
      pngDataUrl,
    });
    options.onProgress?.(i + 1, plan.length);
  }

  return {
    ok: true,
    cancelled: false,
    frames,
    fps: options.animation.fps,
    durationSec: summary.totalExposures > 0 ? summary.durationSec : frames.length / Math.max(1, options.animation.fps),
  };
}

/**
 * R4.3: Generates a Storyboard PDF sheet summarizing shots, frame counts, durations, and notes.
 */
export function exportStoryboardPdfSheet(
  projectTitle: string,
  shots: ReadonlyArray<StoryboardShotData>,
  animation: AnimationConfig,
): PdfExportResult {
  const summary = computeStoryboardExposureSummary(shots, animation);
  return generateScaledVectorPdf({
    title: `${projectTitle} - Storyboard (${summary.totalExposures} frames @ ${summary.fps} fps = ${summary.durationSec.toFixed(2)}s)`,
    paperSize: 'A4',
    orientation: 'landscape',
    scaleMode: 'fit-to-page',
    scaleDenominator: 1,
    viewports: summary.shotBreakdown.map((sb, i) => {
      const shot = shots[i];
      return {
        title: `${i + 1}. ${sb.name}`,
        kind: 'perspective-3d',
        versionLabel: `${sb.exposures} exp (${sb.durationSec.toFixed(2)}s)`,
        notes: shot?.notes || `Frames ${shot?.startFrame ?? 0}-${shot?.endFrame ?? 0} (${shot?.transition ?? 'cut'})`,
      };
    }),
    legendLines: [
      `Total Shots: ${shots.length} | Source Frames: ${summary.totalSourceFrames}`,
      `Total Exposures (incl. holds): ${summary.totalExposures} | FPS: ${summary.fps} | Duration: ${summary.durationSec.toFixed(2)}s`,
    ],
  });
}
