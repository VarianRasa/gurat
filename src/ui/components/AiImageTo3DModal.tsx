import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Cloud,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  AI_3D_PROVIDERS,
  generateExternalAi3DGuide,
  generateLocalReliefGuideFromFile,
  getAi3DProvider,
  type Ai3DProviderId,
  type GeneratedGuidePreview,
} from '../../services/aiImageTo3D';
import {
  fetchAi3DProxyStatus,
  submitAi3DProxyJob,
  type Ai3DProvider,
  type Ai3DProxyStatus,
} from '../../services/communityApi';
import {
  loadReferenceModelFile,
  type LoadedReferenceMesh,
} from '../../engine/guides/ReferenceLoader';

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read "${file.name}" for upload.`));
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Image "${file.name}" produced invalid data.`));
      }
    };
    reader.readAsDataURL(file);
  });
}

export interface AiImageTo3DModalProps {
  open: boolean;
  onClose: () => void;
  onApplyGuide: (mesh: LoadedReferenceMesh, saveAsTemplate: boolean) => Promise<void> | void;
}

/**
 * Lightweight interactive 3D wireframe/surface preview rendered in pure SVG
 * so users can orbit & inspect generated geometry before adding it as a blue guide
 * without allocating an extra WebGL context.
 */
function MeshReviewCanvas({
  mesh,
  yaw,
  pitch,
  onDragOrbit,
}: {
  mesh: LoadedReferenceMesh;
  yaw: number;
  pitch: number;
  onDragOrbit: (dx: number, dy: number) => void;
}) {
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const projectedEdges = useMemo(() => {
    const pos = mesh.positions;
    const idx = mesh.indices;
    const triCount = Math.floor(idx.length / 3);
    // Stride-sample triangles for smooth 60fps SVG preview even on dense meshes.
    const maxPreviewTris = 900;
    const stride = Math.max(1, Math.ceil(triCount / maxPreviewTris));

    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);

    const project = (vIdx: number): [number, number, number] => {
      const x0 = pos[vIdx * 3] ?? 0;
      const y0 = pos[vIdx * 3 + 1] ?? 0;
      const z0 = pos[vIdx * 3 + 2] ?? 0;

      // Rotate around Y (yaw) then X (pitch)
      const x1 = x0 * cy + z0 * sy;
      const z1 = -x0 * sy + z0 * cy;
      const y2 = y0 * cp - z1 * sp;
      const z2 = y0 * sp + z1 * cp;

      const persp = 5.2 / Math.max(1.5, 5.2 - z2);
      const sx = 160 + x1 * 48 * persp;
      const sy2 = 105 - y2 * 48 * persp;
      return [sx, sy2, z2];
    };

    const polygons: Array<{ points: string; depth: number }> = [];
    for (let t = 0; t < triCount; t += stride) {
      const a = project(idx[t * 3]);
      const b = project(idx[t * 3 + 1]);
      const c = project(idx[t * 3 + 2]);
      polygons.push({
        points: `${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`,
        depth: (a[2] + b[2] + c[2]) / 3,
      });
    }
    polygons.sort((p1, p2) => p1.depth - p2.depth);
    return polygons;
  }, [mesh, yaw, pitch]);

  return (
    <div
      data-testid="ai-3d-preview"
      className="relative flex h-[210px] w-full cursor-grab items-center justify-center overflow-hidden rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] active:cursor-grabbing"
      onPointerDown={(e) => {
        dragRef.current = { x: e.clientX, y: e.clientY };
        (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.x;
        const dy = e.clientY - dragRef.current.y;
        dragRef.current = { x: e.clientX, y: e.clientY };
        onDragOrbit(dx, dy);
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    >
      <svg
        viewBox="0 0 320 210"
        className="h-full w-full select-none"
        role="img"
        aria-label={`3D guide preview for ${mesh.name}`}
      >
        {projectedEdges.map((poly, i) => (
          <polygon
            key={i}
            points={poly.points}
            fill="rgba(59, 130, 246, 0.20)"
            stroke="rgba(59, 130, 246, 0.72)"
            strokeWidth={0.65}
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <span className="pointer-events-none absolute bottom-2 right-2 rounded-lg bg-[var(--studio-surface-elevated)]/90 px-2 py-0.5 text-[10px] font-medium text-[var(--studio-fg-muted)]">
        Drag to orbit preview
      </span>
    </div>
  );
}

export function AiImageTo3DModal({
  open,
  onClose,
  onApplyGuide,
}: AiImageTo3DModalProps) {
  const idPrefix = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [providerId, setProviderId] = useState<Ai3DProviderId>('local-relief');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [consentConfirmed, setConsentConfirmed] = useState(false);

  // Server-side Cloudflare proxy status (Meshy / Tripo)
  const [proxyStatus, setProxyStatus] = useState<Ai3DProxyStatus | null>(null);
  const [proxyChecked, setProxyChecked] = useState(false);
  const [useCloudProxy, setUseCloudProxy] = useState(false);
  const [cloudProxyProvider, setCloudProxyProvider] = useState<Ai3DProvider>('meshy');
  const [proxyJobNotice, setProxyJobNotice] = useState<string | null>(null);

  // Local relief options
  const [reliefDepth, setReliefDepth] = useState(0.55);
  const [reliefResolution, setReliefResolution] = useState(48);
  const [reliefDoubleSided, setReliefDoubleSided] = useState(true);
  const [reliefInvert, setReliefInvert] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<GeneratedGuidePreview | null>(null);
  const [previewYaw, setPreviewYaw] = useState(0.45);
  const [previewPitch, setPreviewPitch] = useState(0.25);

  const spec = getAi3DProvider(providerId);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl(null);
      return;
    }
    let url: string | null = null;
    try {
      url = URL.createObjectURL(imageFile);
      setImagePreviewUrl(url);
    } catch {
      setImagePreviewUrl(null);
    }
    return () => {
      if (!url) return;
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    };
  }, [imageFile]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setProxyJobNotice(null);
    let cancelled = false;
    void fetchAi3DProxyStatus()
      .then((status) => {
        if (cancelled) return;
        setProxyStatus(status);
        setProxyChecked(true);
        const firstConfigured = status.providers.find((p) => p.configured);
        if (firstConfigured) {
          setCloudProxyProvider(firstConfigured.id);
        } else {
          setUseCloudProxy(false);
        }
      })
      .catch(() => {
        // Gracefully fall back when running offline or in static preview mode.
        if (cancelled) return;
        setProxyStatus({
          configured: false,
          providers: [
            { id: 'meshy', configured: false },
            { id: 'tripo', configured: false },
          ],
          maxImageBytes: 4 * 1024 * 1024,
        });
        setUseCloudProxy(false);
        setProxyChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const configuredProxyProviders =
    proxyStatus?.providers.filter((p) => p.configured) ?? [];
  const isCloudProxyActive = Boolean(proxyStatus?.configured && useCloudProxy);

  const canGenerate =
    imageFile !== null &&
    !isGenerating &&
    (isCloudProxyActive
      ? consentConfirmed &&
        configuredProxyProviders.some((p) => p.id === cloudProxyProvider)
      : !spec.isExternal ||
        (consentConfirmed &&
          (!spec.requiresEndpointUrl || endpointUrl.trim().length > 0) &&
          (!spec.requiresApiKey || apiKey.trim().length > 0)));

  const handleGenerate = async () => {
    if (!imageFile) return;
    setError(null);
    setProxyJobNotice(null);
    setIsGenerating(true);
    try {
      if (isCloudProxyActive) {
        if (proxyStatus && imageFile.size > proxyStatus.maxImageBytes) {
          const limitMb = (proxyStatus.maxImageBytes / (1024 * 1024)).toFixed(1);
          throw new Error(
            `Image exceeds the ${limitMb} MB cloud proxy limit. Please choose a smaller PNG, JPEG, or WebP file.`,
          );
        }
        const imageDataUrl = await fileToDataUrl(imageFile);
        const job = await submitAi3DProxyJob({
          provider: cloudProxyProvider,
          imageDataUrl,
        });
        const providerLabel = job.provider === 'meshy' ? 'Meshy' : 'Tripo';
        if (job.glbUrl) {
          const meshResp = await fetch(job.glbUrl);
          if (!meshResp.ok) {
            throw new Error(
              `${providerLabel} job ${job.taskId} completed, but downloading the generated GLB failed (HTTP ${meshResp.status}).`,
            );
          }
          const buf = await meshResp.arrayBuffer();
          const glbFile = new File([buf], `${providerLabel}-${job.taskId}.glb`, {
            type: 'model/gltf-binary',
          });
          const mesh = await loadReferenceModelFile(glbFile);
          setPreview({
            mesh,
            providerId: 'custom-endpoint',
            providerName: `Gurat Cloud Proxy (${providerLabel})`,
            vertexCount: mesh.positions.length / 3,
            triangleCount: mesh.indices.length / 3,
            isAiGenerated: true,
            notes: [
              `Generated via Gurat Cloud Proxy (${providerLabel}, Task ${job.taskId}). Review geometry before applying as a blue 3D guide.`,
            ],
          });
          setPreviewYaw(0.45);
          setPreviewPitch(0.25);
        } else {
          setProxyJobNotice(
            `Submitted to Gurat Cloud Proxy (${providerLabel}). Task ID: ${job.taskId} (Status: ${job.status}).`,
          );
        }
        return;
      }

      let result: GeneratedGuidePreview;
      if (providerId === 'local-relief') {
        result = await generateLocalReliefGuideFromFile(imageFile, {
          depth: reliefDepth,
          resolution: reliefResolution,
          doubleSided: reliefDoubleSided,
          invert: reliefInvert,
        });
      } else {
        result = await generateExternalAi3DGuide({
          providerId,
          imageFile,
          endpointUrl: endpointUrl.trim() || spec.defaultEndpointUrl,
          apiKey,
          consentConfirmed,
        });
      }
      setPreview(result);
      setPreviewYaw(0.45);
      setPreviewPitch(0.25);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate 3D guide.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApply = async (saveAsTemplate: boolean) => {
    if (!preview || isApplying) return;
    setIsApplying(true);
    setError(null);
    try {
      await onApplyGuide(preview.mesh, saveAsTemplate);
      setPreview(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply generated guide.');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isGenerating && !isApplying) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Image to 3D Guide"
        className="studio-popover studio-scrollbar flex max-h-[92vh] w-full max-w-[580px] flex-col gap-3.5 overflow-y-auto rounded-[26px] p-4 sm:p-5"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--studio-accent)]" strokeWidth={1.8} />
              <h2 className="text-[15px] font-semibold tracking-tight">Image to 3D Guide</h2>
            </div>
            <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
              Convert a reference image into a blue 3D drawing guide. Review geometry before applying.
            </p>
          </div>
          <button
            type="button"
            disabled={isGenerating || isApplying}
            onClick={onClose}
            aria-label="Close Image to 3D Guide"
            className="studio-btn h-10 w-10 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Step 1: Image picker */}
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
            1. Reference Image
          </span>
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Select reference image for 3D guide"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              setImageFile(file);
              setPreview(null);
              setError(null);
            }}
          />
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5">
            {imagePreviewUrl ? (
              <img
                src={imagePreviewUrl}
                alt="Uploaded reference preview"
                className="h-14 w-14 shrink-0 rounded-xl border border-[var(--studio-border)] object-cover"
              />
            ) : (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-[var(--studio-border)] text-[var(--studio-fg-muted)]">
                <ImageIcon className="h-5 w-5" strokeWidth={1.6} />
              </div>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[12.5px] font-medium">
                {imageFile ? imageFile.name : 'No reference image selected'}
              </span>
              <span className="text-[11px] text-[var(--studio-fg-muted)]">
                {imageFile
                  ? `${(imageFile.size / 1024).toFixed(1)} KB`
                  : 'PNG, JPG, or WebP. Only this file is processed.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="studio-chip shrink-0 gap-1.5 px-3 text-[11.5px]"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{imageFile ? 'Change' : 'Choose Image'}</span>
            </button>
          </div>
        </div>

        {/* Step 2: Provider / Method */}
        <div className="flex flex-col gap-2">
          {/* Cloudflare Server Proxy Readiness Banner / Toggle */}
          {proxyChecked && proxyStatus ? (
            proxyStatus.configured ? (
              <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cloud className="h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={1.85} />
                    <span className="text-[12px] font-semibold text-[var(--studio-fg)]">
                      Gurat Cloud Proxy (No API key required)
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-pressed={useCloudProxy}
                    onClick={() => {
                      setUseCloudProxy((prev) => !prev);
                      setConsentConfirmed(false);
                      setPreview(null);
                      setError(null);
                      setProxyJobNotice(null);
                    }}
                    className={`studio-chip min-h-10 px-3 text-[11.5px] font-semibold ${
                      useCloudProxy
                        ? 'studio-chip-active'
                        : 'border border-[var(--studio-border)]'
                    }`}
                  >
                    {useCloudProxy ? 'Using Cloud Proxy' : 'Use Cloud Proxy'}
                  </button>
                </div>

                {useCloudProxy ? (
                  <div className="flex flex-col gap-2 pt-1">
                    <div
                      role="group"
                      aria-label="Cloud proxy AI provider"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {proxyStatus.providers.map((p) => {
                        const label = p.id === 'meshy' ? 'Meshy' : 'Tripo';
                        const selected = cloudProxyProvider === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={!p.configured}
                            aria-pressed={selected}
                            onClick={() => {
                              setCloudProxyProvider(p.id);
                              setError(null);
                              setProxyJobNotice(null);
                            }}
                            className={`studio-chip min-h-10 px-3 text-[11.5px] disabled:opacity-45 ${
                              selected && p.configured
                                ? 'studio-chip-active font-semibold'
                                : 'border border-[var(--studio-border)]'
                            }`}
                          >
                            {label} {p.configured ? '(Ready)' : '(Not configured)'}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                      Submits only the selected reference image through Gurat&apos;s server-side proxy. No browser API key is required.
                    </p>
                    <label className="flex min-h-10 cursor-pointer items-start gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-2 text-[11px] leading-snug">
                      <input
                        type="checkbox"
                        checked={consentConfirmed}
                        onChange={(e) => setConsentConfirmed(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I confirm sending ONLY the selected reference image to{' '}
                        <strong>
                          Gurat Cloud Proxy ({cloudProxyProvider === 'meshy' ? 'Meshy' : 'Tripo'})
                        </strong>
                        . My Gurat sketches and projects will not be sent.
                      </span>
                    </label>
                  </div>
                ) : (
                  <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                    Server-side AI keys are ready for{' '}
                    {configuredProxyProviders
                      .map((p) => (p.id === 'meshy' ? 'Meshy' : 'Tripo'))
                      .join(' & ')}
                    . Switch on Cloud Proxy to generate without entering a browser API key.
                  </p>
                )}
              </div>
            ) : (
              <div
                role="status"
                className="flex items-start gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-[11px] leading-snug text-[var(--studio-fg-muted)]"
              >
                <Cloud className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-fg-muted)]" strokeWidth={1.8} />
                <span>
                  Server-side Meshy and Tripo proxy keys are not configured yet on this server. You can use the free on-device{' '}
                  <strong className="text-[var(--studio-fg)]">Local 3D Relief</strong> generator immediately or supply your own provider key below.
                </span>
              </div>
            )
          ) : null}

          {!isCloudProxyActive ? (
            <>
              <label
                htmlFor={`${idPrefix}-provider`}
                className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]"
              >
                2. Generator Provider
              </label>
              <select
                id={`${idPrefix}-provider`}
                aria-label="3D generator provider"
                value={providerId}
                onChange={(e) => {
                  const next = e.target.value as Ai3DProviderId;
                  setProviderId(next);
                  setConsentConfirmed(false);
                  setPreview(null);
                  setError(null);
                  const nextSpec = getAi3DProvider(next);
                  setEndpointUrl(nextSpec.defaultEndpointUrl ?? '');
                }}
                className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent)]"
              >
                {AI_3D_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.badge})
                  </option>
                ))}
              </select>

              {/* Transparent disclosure card */}
              <div className="flex flex-col gap-1.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-[11px] leading-snug">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--studio-fg)]">
                    Provider &amp; Data Disclosure
                  </span>
                  <span className="rounded-md bg-[var(--studio-surface-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--studio-fg-muted)]">
                    {spec.badge}
                  </span>
                </div>
                <p className="text-[var(--studio-fg-muted)]">
                  <strong className="text-[var(--studio-fg)]">What is sent:</strong> {spec.payloadSummary}
                </p>
                <p className="text-[var(--studio-fg-muted)]">
                  <strong className="text-[var(--studio-fg)]">Privacy:</strong> {spec.privacySummary}
                </p>
                <p className="text-[var(--studio-fg-muted)]">
                  <strong className="text-[var(--studio-fg)]">Cost &amp; License:</strong> {spec.costSummary}{' '}
                  {spec.licenseSummary}
                </p>
                <p className="text-[var(--studio-fg-muted)]">
                  <strong className="text-[var(--studio-fg)]">Quality expectation:</strong> {spec.qualityNote}
                </p>
                {spec.corsNote ? (
                  <p className="text-[var(--studio-fg-muted)]">
                    <strong className="text-[var(--studio-fg)]">Network note:</strong> {spec.corsNote}
                  </p>
                ) : null}
              </div>

              {/* Local relief parameters OR external provider config */}
              {providerId === 'local-relief' ? (
                <div className="grid grid-cols-1 gap-2 rounded-2xl border border-[var(--studio-border)] p-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor={`${idPrefix}-depth`} className="font-medium">
                        Relief Depth
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {reliefDepth.toFixed(2)}
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-depth`}
                      type="range"
                      min={0.15}
                      max={1.2}
                      step={0.05}
                      value={reliefDepth}
                      onChange={(e) => setReliefDepth(Number(e.target.value))}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor={`${idPrefix}-res`} className="font-medium">
                        Grid Detail
                      </label>
                      <span className="tabular-nums text-[var(--studio-fg-muted)]">
                        {reliefResolution}px
                      </span>
                    </div>
                    <input
                      id={`${idPrefix}-res`}
                      type="range"
                      min={20}
                      max={72}
                      step={4}
                      value={reliefResolution}
                      onChange={(e) => setReliefResolution(Number(e.target.value))}
                      className="studio-slider w-full"
                    />
                  </div>

                  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-[11.5px]">
                    <input
                      type="checkbox"
                      checked={reliefDoubleSided}
                      onChange={(e) => setReliefDoubleSided(e.target.checked)}
                    />
                    <span>Mirrored back shell (volume)</span>
                  </label>

                  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-[11.5px]">
                    <input
                      type="checkbox"
                      checked={reliefInvert}
                      onChange={(e) => setReliefInvert(e.target.checked)}
                    />
                    <span>Invert height (dark = raised)</span>
                  </label>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] p-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor={`${idPrefix}-endpoint`}
                      className="text-[11px] font-medium"
                    >
                      Endpoint URL {spec.requiresEndpointUrl ? '(required)' : '(optional proxy override)'}
                    </label>
                    <input
                      id={`${idPrefix}-endpoint`}
                      type="url"
                      placeholder={
                        spec.defaultEndpointUrl ?? 'http://localhost:8000/image-to-3d or https://...'
                      }
                      value={endpointUrl}
                      onChange={(e) => setEndpointUrl(e.target.value)}
                      className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${idPrefix}-apikey`} className="text-[11px] font-medium">
                      API Key / Bearer Token {spec.requiresApiKey ? '(required)' : '(optional)'}
                    </label>
                    <input
                      id={`${idPrefix}-apikey`}
                      type="password"
                      autoComplete="off"
                      placeholder="Kept in session memory only, never saved to disk"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent)]"
                    />
                  </div>

                  <label className="flex min-h-10 cursor-pointer items-start gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2 text-[11px] leading-snug">
                    <input
                      type="checkbox"
                      checked={consentConfirmed}
                      onChange={(e) => setConsentConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm sending ONLY the selected reference image to{' '}
                      <strong>{endpointUrl.trim() || spec.defaultEndpointUrl || 'the configured endpoint'}</strong>.
                      My Gurat sketches and projects will not be sent.
                    </span>
                  </label>
                </div>
              )}
            </>
          ) : null}

          <button
            type="button"
            disabled={!canGenerate}
            onClick={() => void handleGenerate()}
            className="studio-chip studio-chip-active min-h-10 w-full justify-center gap-2 py-2.5 text-[12.5px] font-semibold disabled:opacity-45"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />
                <span>Generating 3D Guide...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                <span>
                  {isCloudProxyActive
                    ? `Generate via Gurat Cloud Proxy (${cloudProxyProvider === 'meshy' ? 'Meshy' : 'Tripo'})`
                    : providerId === 'local-relief'
                      ? 'Generate Local Relief Preview'
                      : `Send Image & Generate with ${spec.name}`}
                </span>
              </>
            )}
          </button>
        </div>

        {/* Cloud Proxy Queued Job Notice */}
        {proxyJobNotice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-[11.5px] leading-snug text-[var(--studio-fg)]"
          >
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-accent)]" strokeWidth={2} />
            <span className="min-w-0 flex-1 break-words">{proxyJobNotice}</span>
          </div>
        ) : null}

        {/* Honest Error Display */}
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] p-3 text-[11.5px] leading-snug text-[var(--studio-danger)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        ) : null}

        {/* Step 3: Interactive Preview & Confirm Before Adding */}
        {preview ? (
          <div className="flex flex-col gap-2.5 border-t border-[var(--studio-divider)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                3. Review Generated 3D Guide
              </span>
              <div className="flex items-center gap-2 text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                <span>{preview.vertexCount.toLocaleString()} verts</span>
                <span>{preview.triangleCount.toLocaleString()} tris</span>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewYaw(0.45);
                    setPreviewPitch(0.25);
                  }}
                  aria-label="Reset preview angle"
                  className="studio-btn h-10 w-10"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              </div>
            </div>

            <MeshReviewCanvas
              mesh={preview.mesh}
              yaw={previewYaw}
              pitch={previewPitch}
              onDragOrbit={(dx, dy) => {
                setPreviewYaw((y) => y + dx * 0.015);
                setPreviewPitch((p) => Math.max(-1.35, Math.min(1.35, p + dy * 0.015)));
              }}
            />

            <div className="flex items-start gap-2 rounded-xl bg-[var(--studio-surface-subtle)] px-2.5 py-2 text-[11px] text-[var(--studio-fg-muted)]">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" strokeWidth={1.8} />
              <span>{preview.notes.join(' ')}</span>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={isApplying}
                onClick={() => void handleApply(false)}
                className="studio-chip studio-chip-active justify-center gap-1.5 px-3 text-[12px] font-semibold"
              >
                <Check className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                <span>Use as Blue 3D Guide</span>
              </button>
              <button
                type="button"
                disabled={isApplying}
                onClick={() => void handleApply(true)}
                className="studio-chip justify-center gap-1.5 px-3 text-[12px] font-medium"
              >
                <BookmarkPlus className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>Save Template &amp; Use</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
