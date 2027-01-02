import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Loader2,
  QrCode,
  Upload,
  X,
} from 'lucide-react';
import {
  classifyQrPayload,
  createFileFromEmbeddedBrush,
  decodeQrFromCanvas,
  decodeQrFromImageFile,
  fetchBrushFromRemoteUrl,
} from '../../storage/BrushQrImporter';

export interface BrushQrImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportBrushFile: (file: File) => Promise<void> | void;
  onOpenFilePicker: () => void;
}

type QrImportTab = 'qr' | 'link';

type DecodedState =
  | { kind: 'idle' }
  | { kind: 'scanning'; label: string }
  | {
      kind: 'webpage';
      finalUrl: string;
      host: string;
      pageTitle: string | null;
      offlinePreview?: boolean;
    }
  | { kind: 'text'; raw: string }
  | { kind: 'error'; message: string; fallbackUrl?: string };

export function BrushQrImportModal({
  open,
  onClose,
  onImportBrushFile,
  onOpenFilePicker,
}: BrushQrImportModalProps) {
  const idPrefix = useId();
  const [activeTab, setActiveTab] = useState<QrImportTab>('qr');
  const [urlInput, setUrlInput] = useState('');
  const [state, setState] = useState<DecodedState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Reset state and stop camera when modal closes
  useEffect(() => {
    if (!open) {
      stopCamera();
      setState({ kind: 'idle' });
      setUrlInput('');
      setCopied(false);
      setIsDragging(false);
      setActiveTab('qr');
    }
  }, [open, stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose();
  }, [stopCamera, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, handleClose]);

  const processDecodedText = useCallback(
    async (rawText: string) => {
      const classified = classifyQrPayload(rawText);
      if (classified.kind === 'embedded-brush') {
        setState({ kind: 'scanning', label: 'Importing brush data from QR...' });
        try {
          const file = createFileFromEmbeddedBrush(classified.fileName, classified.jsonText);
          handleClose();
          await onImportBrushFile(file);
        } catch (err) {
          setState({
            kind: 'error',
            message: err instanceof Error ? err.message : 'Could not import embedded brush data.',
          });
        }
        return;
      }

      if (classified.kind === 'url') {
        setUrlInput(classified.url);
        setState({ kind: 'scanning', label: `Fetching brush from ${classified.host}...` });
        const fetched = await fetchBrushFromRemoteUrl(classified.url);
        if (fetched.kind === 'file') {
          try {
            handleClose();
            await onImportBrushFile(fetched.file);
          } catch (err) {
            setState({
              kind: 'error',
              message: err instanceof Error ? err.message : 'Downloaded file could not be imported.',
              fallbackUrl: fetched.finalUrl,
            });
          }
          return;
        }
        if (fetched.kind === 'webpage') {
          setState({
            kind: 'webpage',
            finalUrl: fetched.finalUrl,
            host: fetched.host,
            pageTitle: fetched.pageTitle,
            offlinePreview: fetched.offlinePreview,
          });
          return;
        }
        setState({
          kind: 'error',
          message: fetched.error,
          fallbackUrl: classified.url,
        });
        return;
      }

      setState({ kind: 'text', raw: classified.raw });
    },
    [handleClose, onImportBrushFile],
  );

  const processQrImageFile = useCallback(
    async (file: Blob) => {
      stopCamera();
      setState({ kind: 'scanning', label: 'Scanning QR code from image...' });
      try {
        const decoded = await decodeQrFromImageFile(file);
        if (!decoded) {
          setState({
            kind: 'error',
            message:
              'No QR code found in that image. Try cropping closer around the QR code or paste the download link directly.',
          });
          return;
        }
        await processDecodedText(decoded);
      } catch (err) {
        setState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not scan QR code from image.',
        });
      }
    },
    [stopCamera, processDecodedText],
  );

  // Support Ctrl+V pasting a brush QR screenshot directly into the modal
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            setActiveTab('qr');
            void processQrImageFile(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, processQrImageFile]);

  const handleStartCamera = async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setState({
        kind: 'error',
        message: 'Camera scanning is not supported in this browser. Upload or paste a QR image instead.',
      });
      return;
    }
    setState({ kind: 'idle' });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play().catch(() => {});

        const scanCanvas = document.createElement('canvas');
        let busy = false;
        scanTimerRef.current = window.setInterval(() => {
          if (busy || !videoRef.current || videoRef.current.readyState < 2) return;
          const vw = videoRef.current.videoWidth;
          const vh = videoRef.current.videoHeight;
          if (!vw || !vh) return;
          busy = true;
          const scale = Math.min(1, 720 / Math.max(vw, vh));
          scanCanvas.width = Math.max(1, Math.round(vw * scale));
          scanCanvas.height = Math.max(1, Math.round(vh * scale));
          const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            busy = false;
            return;
          }
          ctx.drawImage(videoRef.current, 0, 0, scanCanvas.width, scanCanvas.height);
          void decodeQrFromCanvas(scanCanvas)
            .then((decoded) => {
              if (decoded) {
                stopCamera();
                void processDecodedText(decoded);
              }
            })
            .catch(() => {})
            .finally(() => {
              busy = false;
            });
        }, 350);
      });
    } catch {
      stopCamera();
      setState({
        kind: 'error',
        message: 'Camera access was denied or unavailable. Upload or paste a QR image instead.',
      });
    }
  };

  const handleQrFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void processQrImageFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      void processQrImageFile(file);
    } else {
      handleClose();
      void onImportBrushFile(file);
    }
  };

  const handleUrlSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) {
      setState({ kind: 'error', message: 'Paste an HTTPS brush link or QR code payload first.' });
      return;
    }
    void processDecodedText(cleaned);
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable
    }
  };

  if (!open) return null;

  const isBusy = state.kind === 'scanning';

  return (
    <div
      className="studio-backdrop fixed inset-0 z-[55] flex items-end justify-center p-0 sm:items-center sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          handleClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-qr-title`}
        className="studio-popover flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[24px] sm:max-h-[min(86vh,680px)] sm:w-[min(540px,100%)] sm:rounded-[26px]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <QrCode className="h-5 w-5 shrink-0 text-[var(--studio-accent)]" strokeWidth={1.85} aria-hidden="true" />
              <h2
                id={`${idPrefix}-qr-title`}
                className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]"
              >
                Import Brush from QR or Link
              </h2>
            </div>
            <p className="mt-1 text-[12px] leading-snug text-[var(--studio-fg-muted)]">
              Scan a brush sheet QR code or paste a download link for Krita, Procreate, Clip Studio, Photoshop, GIMP, MyPaint, or ZIP packs.
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleClose}
            aria-label="Close QR brush import"
            className="studio-btn -mr-1 -mt-0.5 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="border-b border-[var(--studio-divider)] px-5 py-3">
          <div
            role="tablist"
            aria-label="QR import source"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--studio-surface-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'qr'}
              disabled={isBusy}
              onClick={() => setActiveTab('qr')}
              className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition-colors ${
                activeTab === 'qr'
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
              <span>QR Image / Camera</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'link'}
              disabled={isBusy}
              onClick={() => {
                stopCamera();
                setActiveTab('link');
              }}
              className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition-colors ${
                activeTab === 'link'
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
              <span>Direct Link / Code</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="studio-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {activeTab === 'qr' ? (
            <div className="space-y-3">
              <input
                ref={qrFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload brush QR image"
                onChange={handleQrFileChange}
                className="sr-only"
              />

              {cameraActive ? (
                <div className="space-y-2.5">
                  <div className="relative overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-black">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="aspect-video w-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--studio-fg-muted)]">
                      Point your camera at a brush QR code.
                    </span>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="studio-chip min-h-10 border border-[var(--studio-border)] px-3.5 text-[12px] font-medium"
                    >
                      Stop Camera
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
                    isDragging
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]/60'
                  }`}
                >
                  <ImageIcon className="h-7 w-7 text-[var(--studio-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-semibold text-[var(--studio-fg)]">
                      Drop a brush QR image here or press Ctrl+V to paste
                    </p>
                    <p className="mt-1 text-[11.5px] text-[var(--studio-fg-muted)]">
                      Works with Krita, Procreate, Clip Studio, and Pinterest brush preview sheets.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => qrFileInputRef.current?.click()}
                      className="studio-chip studio-chip-active min-h-[44px] gap-1.5 px-4 text-[12px] font-semibold"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      <span>Upload QR Image</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleStartCamera()}
                      className="studio-chip min-h-[44px] gap-1.5 border border-[var(--studio-border)] px-4 text-[12px] font-medium"
                    >
                      <Camera className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                      <span>Scan with Camera</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleUrlSubmit} className="space-y-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${idPrefix}-brush-url`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Brush Download URL or Embedded Code
                </label>
                <input
                  id={`${idPrefix}-brush-url`}
                  type="text"
                  value={urlInput}
                  disabled={isBusy}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://drive.google.com/file/d/... or direct .bundle / .brushset / .sut link"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                />
                <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                  Supports direct HTTPS files, Google Drive, Dropbox, GitHub raw links, and .zip packs.
                </p>
              </div>
              <button
                type="submit"
                disabled={isBusy}
                className="studio-chip studio-chip-active min-h-[44px] gap-2 px-4 text-[12px] font-semibold"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                )}
                <span>Download &amp; Import</span>
              </button>
            </form>
          )}

          {/* Status & Decoded Result */}
          {state.kind === 'scanning' ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-3 text-[12.5px] text-[var(--studio-fg)]"
            >
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--studio-accent)]" strokeWidth={2} aria-hidden="true" />
              <span>{state.label}</span>
            </div>
          ) : null}

          {state.kind === 'webpage' ? (
            <div className="space-y-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
              <div className="space-y-1">
                <p className="text-[13px] font-semibold text-[var(--studio-fg)]">
                  {state.pageTitle || `Download page on ${state.host}`}
                </p>
                <p className="text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
                  {state.offlinePreview
                    ? 'Direct remote download requires the deployed Gurat backend. Open the link below to download the brush file, then import it here.'
                    : `This QR code opens a download page on ${state.host} rather than a direct brush file. Download the brush pack (.bundle, .kpp, .brushset, .sut, .abr, or .zip) from that page, then import it below.`}
                </p>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px] text-[var(--studio-fg-muted)]">
                <span className="min-w-0 flex-1 truncate" title={state.finalUrl}>
                  {state.finalUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyText(state.finalUrl)}
                  aria-label="Copy decoded link"
                  className="studio-chip min-h-8 shrink-0 gap-1 px-2 text-[11px]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={state.finalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="studio-chip studio-chip-active min-h-[44px] gap-1.5 px-4 text-[12px] font-semibold"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span>Open Download Page</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onOpenFilePicker();
                  }}
                  className="studio-chip min-h-[44px] gap-1.5 border border-[var(--studio-border)] px-4 text-[12px] font-medium"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                  <span>Import Downloaded File</span>
                </button>
              </div>
            </div>
          ) : null}

          {state.kind === 'text' ? (
            <div className="space-y-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
              <p className="text-[12.5px] font-semibold text-[var(--studio-fg)]">
                Decoded QR text is not a direct brush file or HTTPS link
              </p>
              <pre className="max-h-32 overflow-auto rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-2.5 text-[11.5px] break-all whitespace-pre-wrap text-[var(--studio-fg-muted)]">
                {state.raw}
              </pre>
              <button
                type="button"
                onClick={() => void handleCopyText(state.raw)}
                className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3 text-[12px]"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span>{copied ? 'Copied' : 'Copy Text'}</span>
              </button>
            </div>
          ) : null}

          {state.kind === 'error' ? (
            <div
              role="alert"
              className="space-y-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] p-3.5 text-[12px] leading-snug text-[var(--studio-danger)]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{state.message}</span>
              </div>
              {state.fallbackUrl ? (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <a
                    href={state.fallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="studio-chip min-h-10 gap-1.5 border border-current px-3 text-[11.5px] font-semibold"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>Open Link in Browser</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onOpenFilePicker();
                    }}
                    className="studio-chip min-h-10 gap-1.5 border border-current px-3 text-[11.5px] font-medium"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    <span>Import File Instead</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
