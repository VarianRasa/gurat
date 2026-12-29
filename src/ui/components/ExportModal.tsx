import { useState } from 'react';
import { Box, Download, Image, Save, X } from 'lucide-react';

export interface ExportModalProps {
  open: boolean;
  projectName?: string;
  onClose(): void;
  onExportImage(opts: {
    format: 'png' | 'jpeg';
    scale: 1 | 2 | 4;
    transparentBackground: boolean;
  }): void;
  onExportGLB(): void;
  onSaveGurat(): void;
}

const SCALES: Array<1 | 2 | 4> = [1, 2, 4];

export function ExportModal({
  open,
  projectName,
  onClose,
  onExportImage,
  onExportGLB,
  onSaveGurat,
}: ExportModalProps) {
  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [scale, setScale] = useState<1 | 2 | 4>(1);
  const [transparentBackground, setTransparentBackground] = useState(false);

  if (!open) return null;

  const isPng = format === 'png';
  const formatLabel = isPng ? 'PNG' : 'JPG';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-sm sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export project"
        className="studio-popover flex max-h-[min(88vh,680px)] w-[min(460px,100%)] flex-col overflow-hidden rounded-[26px]"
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
                  className={`studio-chip ${isPng ? 'studio-chip-active' : ''}`}
                >
                  PNG
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('jpeg')}
                  aria-pressed={!isPng}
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
                disabled={!isPng}
                onClick={() => setTransparentBackground((prev) => !prev)}
                className={`relative inline-flex h-10 w-14 shrink-0 cursor-pointer items-center justify-center rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-[var(--studio-ring)] disabled:cursor-not-allowed disabled:opacity-40`}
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

          {/* 3D & Project file exports */}
          <section className="flex flex-col gap-2.5" aria-label="3D and project exports">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
              3D Scene & Source
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={onExportGLB}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Box className="h-4 w-4" strokeWidth={1.7} />
                  Export GLB
                </span>
                <span className="text-[10.5px] font-normal text-[var(--studio-fg-muted)]">
                  Blender · Unity · Three.js
                </span>
              </button>

              <button
                type="button"
                onClick={onSaveGurat}
                className="studio-chip flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] px-3.5 py-3 text-left"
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
