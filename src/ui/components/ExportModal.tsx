import { useState } from 'react';
import {
  AlertCircle,
  Box,
  Clapperboard,
  Download,
  FileCode2,
  Film,
  Image,
  RotateCw,
  Save,
  Video,
  X,
} from 'lucide-react';
import type { VideoExportMode } from '../../engine/export/VideoExporter';

export interface ExportModalProps {
  open: boolean;
  projectName?: string;
  bookmarkCount?: number;
  strokeCount?: number;
  fillCount?: number;
  populatedFrameCount?: number;
  animationFps?: number;
  animationDurationSec?: number;
  audioTrackCount?: number;
  isRecordingVideo?: boolean;
  videoProgress?: number | null;
  exportError?: string | null;
  onClose(): void;
  onExportImage(opts: {
    format: 'png' | 'jpeg';
    scale: 1 | 2 | 4;
    transparentBackground: boolean;
  }): void;
  onExportGLB(): void;
  onExportOBJ?(): void;
  onSaveGurat(): void;
  onExportVideo?(opts: {
    mode: VideoExportMode;
    durationSec: 3 | 5 | 8;
    includeCameraMotion?: boolean;
  }): void;
  onCancelVideo?(): void;
}

const SCALES: Array<1 | 2 | 4> = [1, 2, 4];
const DURATIONS: Array<3 | 5 | 8> = [3, 5, 8];

export function ExportModal({
  open,
  projectName,
  bookmarkCount = 0,
  strokeCount = 0,
  fillCount = 0,
  populatedFrameCount = 0,
  animationFps = 12,
  animationDurationSec,
  audioTrackCount = 0,
  isRecordingVideo = false,
  videoProgress = null,
  exportError = null,
  onClose,
  onExportImage,
  onExportGLB,
  onExportOBJ,
  onSaveGurat,
  onExportVideo,
  onCancelVideo,
}: ExportModalProps) {
  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [scale, setScale] = useState<1 | 2 | 4>(1);
  const [transparentBackground, setTransparentBackground] = useState(false);
  const [durationSec, setDurationSec] = useState<3 | 5 | 8>(5);
  const [includeCameraMotion, setIncludeCameraMotion] = useState(false);

  if (!open) return null;

  const isPng = format === 'png';
  const formatLabel = isPng ? 'PNG' : 'JPG';
  const canFlythrough = bookmarkCount >= 2 && !isRecordingVideo;
  const totalArtworkItems = strokeCount + fillCount;
  const canTimelapse = totalArtworkItems > 0 && !isRecordingVideo;
  const canAnimation = populatedFrameCount > 0 && !isRecordingVideo;
  const canSyncCameraWithAnimation = populatedFrameCount > 0 && bookmarkCount >= 2;
  const animDurationLabel =
    animationDurationSec !== undefined && animationDurationSec > 0
      ? ` · ${animationDurationSec.toFixed(1)}s`
      : '';
  const pct = Math.max(0, Math.min(100, Math.round((videoProgress ?? 0) * 100)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-sm sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRecordingVideo) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export project"
        className="studio-popover flex max-h-[min(90vh,760px)] w-[min(468px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight">Export</h2>
            {projectName ? (
              <p className="truncate text-[11.5px] text-[var(--studio-fg-muted)]">
                {projectName}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scrollbar flex flex-col gap-5 overflow-y-auto p-5">
          {exportError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 break-words">{exportError}</span>
            </div>
          ) : null}

          {/* Image Export Section */}
          <section className="flex flex-col gap-3.5" aria-label="Image export options">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              <Image className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Snapshot</span>
            </div>

            {/* Format */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium">Format</span>
              <div role="group" aria-label="Image format" className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setFormat('png')}
                  aria-pressed={isPng}
                  disabled={isRecordingVideo}
                  className={`studio-chip ${isPng ? 'studio-chip-active' : ''}`}
                >
                  PNG
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('jpeg')}
                  aria-pressed={!isPng}
                  disabled={isRecordingVideo}
                  className={`studio-chip ${!isPng ? 'studio-chip-active' : ''}`}
                >
                  JPG
                </button>
              </div>
            </div>

            {/* Scale */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium">Resolution</span>
              <div role="group" aria-label="Export scale" className="grid grid-cols-3 gap-1.5">
                {SCALES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setScale(value)}
                    aria-pressed={scale === value}
                    disabled={isRecordingVideo}
                    className={`studio-chip tabular-nums ${
                      scale === value ? 'studio-chip-active' : ''
                    }`}
                  >
                    {value}x
                  </button>
                ))}
              </div>
            </div>

            {/* Transparent background toggle */}
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2">
              <div className="min-w-0">
                <p className={`text-[12.5px] font-medium ${!isPng ? 'opacity-50' : ''}`}>
                  Transparent background
                </p>
                <p className="text-[10.5px] text-[var(--studio-fg-muted)]">
                  {isPng ? 'Removes backdrop & shadows' : 'PNG only · JPG includes backdrop'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Transparent background"
                aria-checked={isPng && transparentBackground}
                disabled={!isPng || isRecordingVideo}
                onClick={() => setTransparentBackground((prev) => !prev)}
                className="relative inline-flex h-10 w-14 shrink-0 items-center justify-center rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:opacity-40"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                    isPng && transparentBackground
                      ? 'bg-[var(--studio-active-bg)]'
                      : 'bg-[var(--studio-track)]'
                  }`}
                >
                  <span
                    className={`h-5 w-5 rounded-full bg-[var(--studio-surface-elevated)] shadow-sm transition-transform ${
                      isPng && transparentBackground ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>

            <button
              type="button"
              disabled={isRecordingVideo}
              onClick={() =>
                onExportImage({
                  format,
                  scale,
                  transparentBackground: isPng && transparentBackground,
                })
              }
              className="studio-chip studio-chip-active w-full gap-2 rounded-2xl py-3 text-[13px] font-semibold"
            >
              <Download className="h-4 w-4" strokeWidth={1.8} />
              <span>Export {formatLabel}</span>
            </button>
          </section>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* Video Showcase (WebM) Section */}
          <section className="flex flex-col gap-3" aria-label="Video showcase options">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              <Video className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Video Showcase (WebM)</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium">Video Duration</span>
              <div role="group" aria-label="Video duration" className="grid grid-cols-3 gap-1.5">
                {DURATIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={isRecordingVideo}
                    aria-pressed={durationSec === sec}
                    onClick={() => setDurationSec(sec)}
                    className={`studio-chip tabular-nums ${
                      durationSec === sec ? 'studio-chip-active' : ''
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={isRecordingVideo}
                onClick={() => onExportVideo?.({ mode: 'turntable', durationSec })}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <RotateCw className="h-4 w-4" strokeWidth={1.75} />
                  360° Turntable
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  Smooth {durationSec}s orbit loop
                </span>
              </button>

              <button
                type="button"
                disabled={!canFlythrough}
                onClick={() => onExportVideo?.({ mode: 'sequence', durationSec })}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Clapperboard className="h-4 w-4" strokeWidth={1.75} />
                  Bookmark Flythrough
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  {bookmarkCount >= 2
                    ? `${bookmarkCount} camera bookmarks`
                    : 'Needs 2+ bookmarks'}
                </span>
              </button>

              <button
                type="button"
                disabled={!canTimelapse}
                onClick={() => onExportVideo?.({ mode: 'timelapse', durationSec })}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Film className="h-4 w-4" strokeWidth={1.75} />
                  Timelapse Build
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  {totalArtworkItems > 0
                    ? `${durationSec}s stroke-by-stroke replay`
                    : 'Draw strokes to record a timelapse'}
                </span>
              </button>

              <button
                type="button"
                disabled={!canAnimation}
                onClick={() =>
                  onExportVideo?.({
                    mode: 'animation',
                    durationSec,
                    ...(canSyncCameraWithAnimation && includeCameraMotion
                      ? { includeCameraMotion: true }
                      : {}),
                  })
                }
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Video className="h-4 w-4" strokeWidth={1.75} />
                  Animation Sequence (WebM)
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  {populatedFrameCount > 0
                    ? `${populatedFrameCount} animated ${populatedFrameCount === 1 ? 'frame' : 'frames'} at ${animationFps} FPS${animDurationLabel}`
                    : 'Needs 1+ animated frame'}
                </span>
              </button>
            </div>

            {canSyncCameraWithAnimation ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium">Include Bookmark Camera Motion</p>
                  <p className="text-[10.5px] text-[var(--studio-fg-muted)]">
                    Syncs {bookmarkCount} camera shots across the Animation Sequence duration
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Include bookmark camera motion"
                  aria-checked={includeCameraMotion}
                  disabled={isRecordingVideo}
                  onClick={() => setIncludeCameraMotion((prev) => !prev)}
                  className="relative inline-flex h-10 w-14 shrink-0 items-center justify-center rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:opacity-40"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                      includeCameraMotion
                        ? 'bg-[var(--studio-active-bg)]'
                        : 'bg-[var(--studio-track)]'
                    }`}
                  >
                    <span
                      className={`h-5 w-5 rounded-full bg-[var(--studio-surface-elevated)] shadow-sm transition-transform ${
                        includeCameraMotion ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              </div>
            ) : null}

            <p className="text-[10.5px] leading-snug text-[var(--studio-fg-muted)]">
              {audioTrackCount > 0
                ? `Exports WebM video with ${audioTrackCount} synchronized audio ${audioTrackCount === 1 ? 'track' : 'tracks'} (falls back to silent WebM if the browser rejects audio+video muxing). Multi-scene sequencer and MP4/H.264 are not yet supported.`
                : 'Exports silent WebM video when no audio track is added (add MP3/WAV via Timeline > Tracks). Multi-scene sequencer and MP4/H.264 are not yet supported.'}
            </p>

            {populatedFrameCount === 0 ? (
              <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                Enable Animation Timeline and draw on at least 1 frame first.
              </p>
            ) : null}

            {totalArtworkItems === 0 ? (
              <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                Draw strokes to record a timelapse.
              </p>
            ) : null}

            {bookmarkCount < 2 ? (
              <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                Add at least 2 camera bookmarks to record a flythrough.
              </p>
            ) : null}

            {isRecordingVideo ? (
              <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                <div className="flex items-center justify-between gap-2 text-[12px] font-medium">
                  <span>Recording WebM...</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">{pct}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Video recording progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="h-2 w-full overflow-hidden rounded-full bg-[var(--studio-track)]"
                >
                  <div
                    className="h-full rounded-full bg-[var(--studio-accent)] transition-[width] duration-150"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onCancelVideo}
                    className="studio-chip studio-btn-danger px-3 text-[12px]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <div className="studio-divider-x" aria-hidden="true" />

          {/* 3D & Project file exports */}
          <section className="flex flex-col gap-2.5" aria-label="3D and project exports">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              3D Scene & Source
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={isRecordingVideo}
                onClick={onExportGLB}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Box className="h-4 w-4" strokeWidth={1.7} />
                  Export GLB
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  Single file with colors · 3D Viewer · Blender
                </span>
              </button>

              <button
                type="button"
                disabled={isRecordingVideo || !onExportOBJ}
                onClick={() => onExportOBJ?.()}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <FileCode2 className="h-4 w-4" strokeWidth={1.7} />
                  Export OBJ + MTL
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  .obj + .mtl materials · Blender · Maya
                </span>
              </button>

              <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)] sm:col-span-2">
                OBJ downloads matching .obj and .mtl files. Keep both in the same folder for Blender/Maya colors, or use GLB for a single self-contained file (best for Windows 3D Viewer).
              </p>

              <button
                type="button"
                disabled={isRecordingVideo}
                onClick={onSaveGurat}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left sm:col-span-2"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Save className="h-4 w-4" strokeWidth={1.7} />
                  Save .gurat
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  Editable project file
                </span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
