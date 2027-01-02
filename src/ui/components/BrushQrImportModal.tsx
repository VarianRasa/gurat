import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import {
  classifyQrPayload,
  createFileFromEmbeddedBrush,
  decodeQrFromCanvas,
  decodeQrFromImageFile,
  extractBrushFromDocument,
  fetchBrushFromRemoteUrl,
  isDirectBrushFile,
  isDocumentFile,
  isImageFile,
  type DetectedBrushLink,
} from '../../storage/BrushQrImporter';

export type BrushQrImportActionResult =
  | { ok: true }
  | { ok: false; error: string }
  | void;

export interface BrushQrImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportBrushFile: (file: File) => Promise<BrushQrImportActionResult> | BrushQrImportActionResult;
  onOpenFilePicker: () => void;
}

type QrImportTab = 'qr' | 'link';

type DecodedState =
  | { kind: 'idle' }
  | { kind: 'scanning'; label: string; canCancel?: boolean }
  | {
      kind: 'document-links';
      sourceName: string;
      links: DetectedBrushLink[];
    }
  | {
      kind: 'webpage';
      finalUrl: string;
      host: string;
      pageTitle: string | null;
      detectedLinks: DetectedBrushLink[];
      offlinePreview?: boolean;
    }
  | { kind: 'text'; raw: string }
  | {
      kind: 'error';
      message: string;
      fallbackUrl?: string;
      pngTipFile?: File;
    };

const UPLOAD_ACCEPT = [
  'image/*',
  '.pdf',
  '.txt',
  '.md',
  '.html',
  '.htm',
  '.url',
  '.webloc',
  '.json',
  '.guratbrush',
  '.kpp',
  '.bundle',
  '.abr',
  '.sut',
  '.brush',
  '.brushset',
  '.gbr',
  '.myb',
  '.zip',
].join(',');

function formatCameraError(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Camera permission was blocked. Allow camera access in your browser site settings, or upload a QR image instead.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was detected on this device. Upload a QR image or paste a brush link instead.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera is busy in another application. Close the other app and try again, or upload a QR image.';
  }
  return 'Could not start camera. Upload a QR image or paste a brush link instead.';
}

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
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStreamVersion, setCameraStreamVersion] = useState(0);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const clearPreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  const setPreviewFromBlob = useCallback(
    (blob: Blob) => {
      clearPreviewUrl();
      try {
        const nextUrl = URL.createObjectURL(blob);
        previewUrlRef.current = nextUrl;
        setPreviewUrl(nextUrl);
      } catch {
        // Object URL preview unavailable
      }
    },
    [clearPreviewUrl],
  );

  const abortActiveFetch = useCallback(() => {
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
  }, []);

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
    setCameraStarting(false);
    setCameraActive(false);
  }, []);

  // Reset state and release hardware/network resources when modal closes
  useEffect(() => {
    if (!open) {
      stopCamera();
      abortActiveFetch();
      clearPreviewUrl();
      setState({ kind: 'idle' });
      setUrlInput('');
      setCopied(false);
      setIsDragging(false);
      setActiveTab('qr');
      setSelectedDeviceId(null);
    }
  }, [open, stopCamera, abortActiveFetch, clearPreviewUrl]);

  useEffect(() => {
    return () => {
      stopCamera();
      abortActiveFetch();
      clearPreviewUrl();
    };
  }, [stopCamera, abortActiveFetch, clearPreviewUrl]);

  const handleClose = useCallback(() => {
    stopCamera();
    abortActiveFetch();
    onClose();
  }, [stopCamera, abortActiveFetch, onClose]);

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

  const runBrushFileImport = useCallback(
    async (file: File, fallbackUrl?: string) => {
      setState({ kind: 'scanning', label: `Importing ${file.name}...` });
      try {
        const result = await onImportBrushFile(file);
        if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
          setState({
            kind: 'error',
            message: result.error,
            fallbackUrl,
          });
          return;
        }
        handleClose();
      } catch (err) {
        setState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Brush file could not be imported.',
          fallbackUrl,
        });
      }
    },
    [handleClose, onImportBrushFile],
  );

  const fetchAndImportUrl = useCallback(
    async (targetUrl: string) => {
      abortActiveFetch();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      let hostLabel = targetUrl;
      try {
        hostLabel = new URL(targetUrl).hostname;
      } catch {
        // Keep raw label
      }

      setUrlInput(targetUrl);
      setState({
        kind: 'scanning',
        label: `Fetching brush from ${hostLabel}...`,
        canCancel: true,
      });

      const fetched = await fetchBrushFromRemoteUrl(targetUrl, controller.signal);
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }

      if (fetched.kind === 'error' && fetched.aborted) {
        setState({ kind: 'idle' });
        return;
      }

      if (fetched.kind === 'file') {
        await runBrushFileImport(fetched.file, fetched.finalUrl);
        return;
      }

      if (fetched.kind === 'webpage') {
        setState({
          kind: 'webpage',
          finalUrl: fetched.finalUrl,
          host: fetched.host,
          pageTitle: fetched.pageTitle,
          detectedLinks: fetched.detectedLinks ?? [],
          offlinePreview: fetched.offlinePreview,
        });
        return;
      }

      setState({
        kind: 'error',
        message: fetched.error,
        fallbackUrl: targetUrl,
      });
    },
    [abortActiveFetch, runBrushFileImport],
  );

  const processDecodedText = useCallback(
    async (rawText: string) => {
      const classified = classifyQrPayload(rawText);
      if (classified.kind === 'embedded-brush') {
        const file = createFileFromEmbeddedBrush(classified.fileName, classified.jsonText);
        await runBrushFileImport(file);
        return;
      }

      if (classified.kind === 'url') {
        await fetchAndImportUrl(classified.url);
        return;
      }

      setState({ kind: 'text', raw: classified.raw });
    },
    [fetchAndImportUrl, runBrushFileImport],
  );

  const processQrImageFile = useCallback(
    async (file: File | Blob) => {
      stopCamera();
      setPreviewFromBlob(file);
      setState({ kind: 'scanning', label: 'Scanning QR code from image...' });
      try {
        const decoded = await decodeQrFromImageFile(file);
        if (!decoded) {
          const isPngTipCandidate =
            file instanceof File &&
            (file.name.toLowerCase().endsWith('.png') || file.type === 'image/png');
          setState({
            kind: 'error',
            message: isPngTipCandidate
              ? 'No QR code found in this PNG image. Crop closer around the QR code, or import this image directly as a brush tip.'
              : 'No QR code found in that image. Try cropping closer around the QR code or paste the download link directly.',
            pngTipFile: isPngTipCandidate ? file : undefined,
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
    [stopCamera, setPreviewFromBlob, processDecodedText],
  );

  const processDocumentFile = useCallback(
    async (file: File) => {
      stopCamera();
      clearPreviewUrl();
      setState({ kind: 'scanning', label: `Reading brush links from ${file.name}...` });
      try {
        const extracted = await extractBrushFromDocument(file);
        if (extracted.kind === 'embedded-brush') {
          const brushFile = createFileFromEmbeddedBrush(extracted.fileName, extracted.jsonText);
          await runBrushFileImport(brushFile);
          return;
        }
        if (extracted.kind === 'links') {
          if (extracted.links.length === 1) {
            await fetchAndImportUrl(extracted.links[0].url);
            return;
          }
          setState({
            kind: 'document-links',
            sourceName: extracted.sourceName,
            links: extracted.links,
          });
          return;
        }
        setState({ kind: 'error', message: extracted.message });
      } catch (err) {
        setState({
          kind: 'error',
          message: err instanceof Error ? err.message : `Could not read "${file.name}".`,
        });
      }
    },
    [stopCamera, clearPreviewUrl, runBrushFileImport, fetchAndImportUrl],
  );

  const processUploadedFile = useCallback(
    async (file: File) => {
      if (isDirectBrushFile(file)) {
        stopCamera();
        clearPreviewUrl();
        await runBrushFileImport(file);
        return;
      }
      if (isDocumentFile(file)) {
        await processDocumentFile(file);
        return;
      }
      if (isImageFile(file)) {
        await processQrImageFile(file);
        return;
      }
      // Unknown file type: try importing as brush file (magic-byte sniffing handles extensionless files)
      stopCamera();
      clearPreviewUrl();
      await runBrushFileImport(file);
    },
    [stopCamera, clearPreviewUrl, runBrushFileImport, processDocumentFile, processQrImageFile],
  );

  // Attach active MediaStream to <video> after React commits the video element, and run scan loop
  useEffect(() => {
    if (!cameraActive || !streamRef.current) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video) return;

    video.srcObject = stream;
    void video.play().catch(() => {});

    const scanCanvas = document.createElement('canvas');
    let busy = false;
    let disposed = false;

    const tick = () => {
      if (disposed || busy || !videoRef.current || videoRef.current.readyState < 2) return;
      const vw = videoRef.current.videoWidth;
      const vh = videoRef.current.videoHeight;
      if (!vw || !vh) return;
      busy = true;
      const scale = Math.min(1, 800 / Math.max(vw, vh));
      scanCanvas.width = Math.max(1, Math.round(vw * scale));
      scanCanvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        busy = false;
        return;
      }
      ctx.drawImage(videoRef.current, 0, 0, scanCanvas.width, scanCanvas.height);
      void decodeQrFromCanvas(scanCanvas, { fastOnly: true })
        .then((decoded) => {
          if (!disposed && decoded) {
            stopCamera();
            void processDecodedText(decoded);
          }
        })
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    };

    scanTimerRef.current = window.setInterval(tick, 300);

    return () => {
      disposed = true;
      if (scanTimerRef.current !== null) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
    };
  }, [cameraActive, cameraStreamVersion, stopCamera, processDecodedText]);

  // Support Ctrl+V pasting a brush QR screenshot or brush URL directly into the modal
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

      const items = e.clipboardData?.items;
      if (items) {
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
      }

      if (!isEditingInput) {
        const pastedText = e.clipboardData?.getData('text/plain')?.trim();
        if (pastedText) {
          const classified = classifyQrPayload(pastedText);
          if (classified.kind === 'url' || classified.kind === 'embedded-brush') {
            e.preventDefault();
            setActiveTab('link');
            void processDecodedText(pastedText);
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, processQrImageFile, processDecodedText]);

  const startCameraStream = useCallback(
    async (preferredDeviceId?: string | null) => {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setState({
          kind: 'error',
          message: 'Camera scanning requires a secure HTTPS connection. Upload a QR image instead.',
        });
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setState({
          kind: 'error',
          message: 'Camera scanning is not supported in this browser. Upload or paste a QR image instead.',
        });
        return;
      }

      stopCamera();
      clearPreviewUrl();
      setState({ kind: 'idle' });
      setCameraStarting(true);

      const primaryConstraints: MediaStreamConstraints = {
        video: preferredDeviceId
          ? { deviceId: { exact: preferredDeviceId } }
          : { facingMode: { ideal: 'environment' } },
        audio: false,
      };

      let stream: MediaStream;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
        } catch (firstErr) {
          const errName =
            firstErr instanceof DOMException || firstErr instanceof Error ? firstErr.name : '';
          if (
            errName === 'OverconstrainedError' ||
            errName === 'ConstraintNotSatisfiedError' ||
            errName === 'TypeError'
          ) {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } else {
            throw firstErr;
          }
        }
      } catch (err) {
        stopCamera();
        setState({ kind: 'error', message: formatCameraError(err) });
        return;
      }

      streamRef.current = stream;
      const activeTrack = stream.getVideoTracks()[0];
      const activeDeviceId = activeTrack?.getSettings?.().deviceId ?? preferredDeviceId ?? null;
      setSelectedDeviceId(activeDeviceId);

      if (navigator.mediaDevices.enumerateDevices) {
        void navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
          })
          .catch(() => {});
      }

      setCameraStarting(false);
      setCameraActive(true);
      setCameraStreamVersion((v) => v + 1);
    },
    [stopCamera, clearPreviewUrl],
  );

  const handleToggleCamera = () => {
    if (cameraActive || cameraStarting) {
      stopCamera();
      return;
    }
    void startCameraStream(selectedDeviceId);
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const currentIdx = videoDevices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextDevice = videoDevices[(currentIdx + 1) % videoDevices.length];
    if (nextDevice?.deviceId) {
      void startCameraStream(nextDevice.deviceId);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void processUploadedFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    void processUploadedFile(file);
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

  const handlePasteFromClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      setState({
        kind: 'error',
        message: 'Clipboard paste button is unavailable here. Press Ctrl+V inside the link box.',
      });
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setState({ kind: 'error', message: 'Clipboard does not contain any text link.' });
        return;
      }
      setUrlInput(text);
      setState({ kind: 'idle' });
    } catch {
      setState({
        kind: 'error',
        message: 'Browser blocked clipboard read. Press Ctrl+V inside the link box instead.',
      });
    }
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
      data-studio-modal="true"
      className="studio-backdrop fixed inset-0 z-[55] flex items-end justify-center p-0 sm:items-center sm:p-6"
      onPointerDown={(e) => {
        e.stopPropagation();
      }}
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
        onPointerDown={(e) => e.stopPropagation()}
        className="studio-popover flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[24px] sm:max-h-[min(86vh,700px)] sm:w-[min(560px,100%)] sm:rounded-[26px]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <QrCode
                className="h-5 w-5 shrink-0 text-[var(--studio-accent)]"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <h2
                id={`${idPrefix}-qr-title`}
                className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]"
              >
                Import Brush from QR, Document, or Link
              </h2>
            </div>
            <p className="mt-1 text-[12px] leading-snug text-[var(--studio-fg-muted)]">
              Scan with camera, upload a QR image or PDF/link document, or paste a brush download link for Krita, Procreate, Clip Studio, Photoshop, GIMP, MyPaint, or ZIP packs.
            </p>
          </div>
          <button
            type="button"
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
              className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
                activeTab === 'qr'
                  ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                  : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
              }`}
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
              <span>QR / Camera / File</span>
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
              className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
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
                ref={fileInputRef}
                type="file"
                accept={UPLOAD_ACCEPT}
                aria-label="Upload QR image, document, or brush file"
                onChange={handleFileChange}
                className="sr-only"
              />

              {cameraActive ? (
                <div className="space-y-2.5">
                  <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-black">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="h-full w-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <div className="h-44 w-44 rounded-2xl border-2 border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.32)]" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--studio-fg-muted)]">
                      Center the brush QR code inside the frame.
                    </span>
                    <div className="flex items-center gap-2">
                      {videoDevices.length > 1 ? (
                        <button
                          type="button"
                          onClick={handleSwitchCamera}
                          className="studio-chip min-h-[44px] gap-1.5 border border-[var(--studio-border)] px-3 text-[12px] font-medium"
                        >
                          <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                          <span>Switch Camera</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="studio-chip min-h-[44px] border border-[var(--studio-border)] px-3.5 text-[12px] font-medium"
                      >
                        Stop Camera
                      </button>
                    </div>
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
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt="Uploaded QR preview"
                      width={96}
                      height={96}
                      className="h-24 w-24 rounded-xl border border-[var(--studio-border)] bg-white object-contain p-1"
                    />
                  ) : (
                    <ImageIcon
                      className="h-7 w-7 text-[var(--studio-fg-muted)]"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  )}
                  <div>
                    <p className="text-[13px] font-semibold text-[var(--studio-fg)]">
                      Drop a QR image, PDF/link document, or brush file here
                    </p>
                    <p className="mt-1 text-[11.5px] text-[var(--studio-fg-muted)]">
                      Press Ctrl+V to paste a screenshot. Supports QR sheets, PDF/TXT receipts, and .bundle, .kpp, .brushset, .sut, .abr, .zip packs.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy || cameraStarting}
                      onClick={() => fileInputRef.current?.click()}
                      className="studio-chip studio-chip-active min-h-[44px] gap-1.5 px-4 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      <span>Upload QR / Document</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || cameraStarting}
                      onClick={handleToggleCamera}
                      className="studio-chip min-h-[44px] gap-1.5 border border-[var(--studio-border)] px-4 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {cameraStarting ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Camera className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                      )}
                      <span>{cameraStarting ? 'Opening Camera...' : 'Open Camera'}</span>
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
                <div className="flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <input
                      id={`${idPrefix}-brush-url`}
                      type="text"
                      value={urlInput}
                      disabled={isBusy}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://drive.google.com/file/d/... or direct .bundle / .brushset / .sut link"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-3 pr-9 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none disabled:opacity-60"
                    />
                    {urlInput && !isBusy ? (
                      <button
                        type="button"
                        aria-label="Clear link input"
                        onClick={() => {
                          setUrlInput('');
                          setState({ kind: 'idle' });
                        }}
                        className="studio-btn absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePasteFromClipboard()}
                    aria-label="Paste link from clipboard"
                    className="studio-chip min-h-[44px] shrink-0 gap-1.5 border border-[var(--studio-border)] px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    <span>Paste</span>
                  </button>
                </div>
                <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
                  Supports direct HTTPS files, Google Drive, Dropbox, OneDrive, GitHub raw links, .zip packs, or guratbrush: codes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={isBusy}
                  className="studio-chip studio-chip-active min-h-[44px] gap-2 px-4 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                  )}
                  <span>Download &amp; Import</span>
                </button>
              </div>
            </form>
          )}

          {/* Status & Decoded Result */}
          {state.kind === 'scanning' ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-3 text-[12.5px] text-[var(--studio-fg)]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-[var(--studio-accent)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <span className="truncate">{state.label}</span>
              </div>
              {state.canCancel ? (
                <button
                  type="button"
                  onClick={() => {
                    abortActiveFetch();
                    setState({ kind: 'idle' });
                  }}
                  className="studio-chip min-h-9 shrink-0 border border-[var(--studio-border)] px-3 text-[11.5px] font-medium"
                >
                  Cancel
                </button>
              ) : null}
            </div>
          ) : null}

          {state.kind === 'document-links' ? (
            <div className="space-y-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
              <div className="flex items-start gap-2">
                <FileText
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-accent)]"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-[var(--studio-fg)]">
                    Found {state.links.length} links in {state.sourceName}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
                    Choose the brush download link to fetch and import.
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                {state.links.map((link) => (
                  <div
                    key={link.url}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-[var(--studio-fg)]">
                        {link.label}
                      </p>
                      <p className="truncate text-[11px] text-[var(--studio-fg-muted)]" title={link.url}>
                        {link.url}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchAndImportUrl(link.url)}
                      className="studio-chip studio-chip-active min-h-[40px] shrink-0 gap-1.5 px-3 text-[11.5px] font-semibold"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                      <span>Import</span>
                    </button>
                  </div>
                ))}
              </div>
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
                    : state.detectedLinks.length > 0
                      ? `Found direct brush download links on ${state.host}. Click Import below, or open the page in your browser.`
                      : `This link opens a webpage on ${state.host} rather than a direct brush file. Download the brush pack (.bundle, .kpp, .brushset, .sut, .abr, or .zip) from that page, then import it below.`}
                </p>
              </div>

              {state.detectedLinks.length > 0 ? (
                <div className="space-y-2">
                  {state.detectedLinks.map((link) => (
                    <div
                      key={link.url}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] font-medium text-[var(--studio-fg)]">
                          {link.label}
                        </p>
                        <p className="truncate text-[11px] text-[var(--studio-fg-muted)]" title={link.url}>
                          {link.url}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void fetchAndImportUrl(link.url)}
                        className="studio-chip studio-chip-active min-h-[40px] shrink-0 gap-1.5 px-3 text-[11.5px] font-semibold"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                        <span>Import</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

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
                className="studio-chip min-h-[44px] gap-1.5 border border-[var(--studio-border)] px-3 text-[12px]"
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
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 break-words">{state.message}</span>
              </div>
              {state.pngTipFile ? (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() => {
                      const tipFile = state.pngTipFile;
                      if (tipFile) {
                        void runBrushFileImport(tipFile);
                      }
                    }}
                    className="studio-chip min-h-[44px] gap-1.5 border border-current px-3 text-[11.5px] font-semibold"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    <span>Import as PNG Brush Tip</span>
                  </button>
                </div>
              ) : null}
              {state.fallbackUrl ? (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <a
                    href={state.fallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="studio-chip min-h-[44px] gap-1.5 border border-current px-3 text-[11.5px] font-semibold"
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
                    className="studio-chip min-h-[44px] gap-1.5 border border-current px-3 text-[11.5px] font-medium"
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
