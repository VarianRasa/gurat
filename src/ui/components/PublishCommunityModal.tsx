import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Box,
  Brush,
  Globe,
  Loader2,
  Lock,
  LogIn,
  UploadCloud,
  X,
} from 'lucide-react';
import { brushRegistry } from '../../engine/brushes/BrushRegistry';
import type { CustomBrushDefinition, GuratProject } from '../../engine/core/types';
import { serializeBrushFile } from '../../storage/BrushSerializer';
import {
  buildPublicArtworkProjection,
  type PublicProjectionSummary,
} from '../../storage/ProjectProjection';
import {
  CommunityApiError,
  createBlurredPreviewDataUrl,
  publishCommunityArtwork,
  publishCommunityBrush,
  renderBrushPreviewDataUrl,
  type AccessLevel,
} from '../../services/communityApi';
import { useGuratStore } from '../store/useGuratStore';

export interface PublishableProjectOption {
  id: string;
  name: string;
  updatedAt: number;
  thumbnailDataUrl: string | null;
  source?: 'local' | 'cloud';
}

export interface LoadedPublishProject {
  project: GuratProject;
  thumbnailDataUrl: string | null;
}

export interface PublishCommunityModalProps {
  onPublished?: (kind: 'artwork' | 'brush') => void;
  projects?: PublishableProjectOption[];
  loadProjectForPublish?: (projectId: string) => Promise<LoadedPublishProject | null>;
}

const CURRENT_CANVAS_ID = '__current__';

function isImageDataUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(value.trim());
}

async function resolveImageUrlToDataUrl(url: string): Promise<string | null> {
  if (isImageDataUrl(url)) return url;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        resolve(isImageDataUrl(result) ? result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Fallback 2D projected PNG thumbnail synthesized directly from saved 3D stroke points
 * when a saved project does not yet have a cached thumbnail image.
 */
function renderProjectFallbackThumbnail(project: GuratProject, isDark: boolean): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 360;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;

  ctx.fillStyle = project.environment?.backgroundColor || (isDark ? '#181b22' : '#f4f5f7');
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const strokes = project.strokes ?? [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      const px = pt.position[0];
      const py = pt.position[1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
  }

  if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    const spanX = Math.max(0.1, maxX - minX);
    const spanY = Math.max(0.1, maxY - minY);
    const pad = 36;
    const scale = Math.min((canvas.width - pad * 2) / spanX, (canvas.height - pad * 2) / spanY);
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.material?.color || (isDark ? '#f4f5f7' : '#14161a');
      ctx.globalAlpha = Math.max(0.15, Math.min(1, stroke.material?.opacity ?? 1));
      ctx.lineWidth = Math.max(1.5, Math.min(12, (stroke.size ?? 0.05) * scale * 0.9));
      ctx.beginPath();
      for (let i = 0; i < stroke.points.length; i++) {
        const pt = stroke.points[i];
        const x = canvas.width * 0.5 + (pt.position[0] - cx) * scale;
        const y = canvas.height * 0.5 - (pt.position[1] - cy) * scale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (stroke.points.length === 1) {
        const pt = stroke.points[0];
        const x = canvas.width * 0.5 + (pt.position[0] - cx) * scale;
        const y = canvas.height * 0.5 - (pt.position[1] - cy) * scale;
        ctx.lineTo(x + 0.5, y + 0.5);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  try {
    const dataUrl = canvas.toDataURL('image/png');
    return isImageDataUrl(dataUrl) ? dataUrl : null;
  } catch {
    return null;
  }
}

export function PublishCommunityModal({
  onPublished,
  projects,
  loadProjectForPublish,
}: PublishCommunityModalProps) {
  const open = useGuratStore((s) => s.publishModalOpen);
  const initialKind = useGuratStore((s) => s.publishInitialKind);
  const initialBrushId = useGuratStore((s) => s.publishInitialBrushId);
  const currentUser = useGuratStore((s) => s.currentUser);
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const theme = useGuratStore((s) => s.theme);
  const closePublishModal = useGuratStore((s) => s.closePublishModal);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);
  const openCommunity = useGuratStore((s) => s.openCommunity);
  const openCustomBrushStudio = useGuratStore((s) => s.openCustomBrushStudio);
  const showToast = useGuratStore((s) => s.showToast);

  const [kind, setKind] = useState<'artwork' | 'brush'>(initialKind);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('free');
  const [selectedBrushId, setSelectedBrushId] = useState<string>('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(CURRENT_CANVAS_ID);
  const [loadedOtherProject, setLoadedOtherProject] = useState<LoadedPublishProject | null>(null);
  const [loadingProject, setLoadingProject] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [artworkThumb, setArtworkThumb] = useState<string | null>(null);
  const [includeRefGuides, setIncludeRefGuides] = useState(false);
  const [includeAudioTracks, setIncludeAudioTracks] = useState(false);
  const [includeHiddenLayers, setIncludeHiddenLayers] = useState(false);

  const idPrefix = useId();

  const currentProjectId = snapshot.projectId || CURRENT_CANVAS_ID;

  // Build ordered project list with Current Canvas first, followed by all other saved projects.
  const projectOptions = useMemo<PublishableProjectOption[]>(() => {
    const currentOpt: PublishableProjectOption = {
      id: CURRENT_CANVAS_ID,
      name: snapshot.projectName || 'Untitled Sketch',
      updatedAt: Date.now(),
      thumbnailDataUrl: artworkThumb,
      source: 'local',
    };
    if (!projects || projects.length === 0) {
      return [currentOpt];
    }
    const others = projects
      .filter((p) => p.id !== currentProjectId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return [currentOpt, ...others];
  }, [projects, currentProjectId, snapshot.projectName, artworkThumb]);

  const isPublishingCurrent = selectedProjectId === CURRENT_CANVAS_ID;
  const selectedProjectOption = useMemo(
    () => projectOptions.find((p) => p.id === selectedProjectId) ?? projectOptions[0],
    [projectOptions, selectedProjectId],
  );

  const { userBrushes, hasOnlyLockedBrushes } = useMemo<{
    userBrushes: CustomBrushDefinition[];
    hasOnlyLockedBrushes: boolean;
  }>(() => {
    if (!open) return { userBrushes: [], hasOnlyLockedBrushes: false };
    const raw = [...brushRegistry.getUserBrushes()];
    if (initialBrushId && !raw.some((b) => b.id === initialBrushId)) {
      const candidate = brushRegistry.getBrush(initialBrushId);
      if (candidate.id === initialBrushId && !brushRegistry.hasBuiltIn(candidate.id)) {
        raw.unshift({ ...candidate, isBuiltIn: false });
      }
    }
    const publishable = raw.filter((b) => b.lockedSource !== true);
    return {
      userBrushes: publishable,
      hasOnlyLockedBrushes: publishable.length === 0 && raw.length > 0,
    };
  }, [open, initialBrushId, snapshot.customBrushes]);

  const selectedBrush = useMemo(
    () => userBrushes.find((b) => b.id === selectedBrushId) ?? userBrushes[0] ?? null,
    [userBrushes, selectedBrushId],
  );

  // Load saved project data whenever user picks another canvas project in the dropdown
  useEffect(() => {
    if (!open || kind !== 'artwork') return;
    if (selectedProjectId === CURRENT_CANVAS_ID) {
      setLoadedOtherProject(null);
      setLoadingProject(false);
      return;
    }
    if (!loadProjectForPublish) {
      setLoadedOtherProject(null);
      setLoadingProject(false);
      return;
    }
    let cancelled = false;
    setLoadingProject(true);
    setError(null);
    setLoadedOtherProject(null);

    void loadProjectForPublish(selectedProjectId)
      .then((res) => {
        if (cancelled) return;
        setLoadingProject(false);
        if (!res) {
          setError('Could not load the selected project. Try opening it first or select another project.');
          setLoadedOtherProject(null);
          return;
        }
        setLoadedOtherProject(res);
        setTitle(res.project.name || 'Untitled Sketch');
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadingProject(false);
        setError(
          err instanceof Error ? err.message : 'Could not load the selected project.',
        );
        setLoadedOtherProject(null);
      });

    return () => {
      cancelled = true;
    };
  }, [open, kind, selectedProjectId, loadProjectForPublish]);

  const projectionSummary = useMemo<PublicProjectionSummary | null>(() => {
    if (!open || kind !== 'artwork') return null;
    try {
      let raw: GuratProject | null = null;
      if (isPublishingCurrent) {
        if (!engine) return null;
        raw = engine.getExportableProject({ stripLockedBrushes: false });
      } else {
        raw = loadedOtherProject?.project ?? null;
      }
      if (!raw) return null;
      return buildPublicArtworkProjection(raw, {
        stripLockedBrushes: accessLevel === 'free',
        includeReferenceGuides: includeRefGuides,
        includeReferenceSwatches: false,
        includeAudioTracks,
        includeHiddenLayers,
      });
    } catch {
      return null;
    }
  }, [
    open,
    engine,
    kind,
    isPublishingCurrent,
    loadedOtherProject,
    accessLevel,
    includeRefGuides,
    includeAudioTracks,
    includeHiddenLayers,
    snapshot.strokeCount,
    snapshot.fillCount,
  ]);

  const hasLockedBrushesInProject = (projectionSummary?.strippedLockedBrushes ?? 0) > 0;

  useEffect(() => {
    if (!open) {
      setSubmitting(false);
      setError(null);
      setSelectedProjectId(CURRENT_CANVAS_ID);
      setLoadedOtherProject(null);
      setLoadingProject(false);
      return;
    }
    setKind(initialKind);
    setAccessLevel('free');
    setError(null);
    setDescription('');
    setTagsText('');
    setSelectedProjectId(CURRENT_CANVAS_ID);
    setLoadedOtherProject(null);

    if (initialKind === 'brush') {
      const nextBrush =
        userBrushes.find((b) => b.id === initialBrushId) ?? userBrushes[0] ?? null;
      setSelectedBrushId(nextBrush?.id ?? '');
      setTitle(nextBrush?.name ?? '');
      setDescription(nextBrush?.description ?? '');
    } else {
      setSelectedBrushId(initialBrushId ?? userBrushes[0]?.id ?? '');
      setTitle(snapshot.projectName || 'Untitled Sketch');
    }

    if (engine) {
      try {
        setArtworkThumb(engine.captureThumbnail());
      } catch {
        setArtworkThumb(null);
      }
    } else {
      setArtworkThumb(null);
    }
  }, [open, initialKind, initialBrushId, engine, snapshot.projectName, userBrushes]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (useGuratStore.getState().authModalOpen) return;
        e.stopPropagation();
        closePublishModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closePublishModal]);

  const brushPreviewUrl = useMemo(() => {
    if (!open || kind !== 'brush' || !selectedBrush) return null;
    return renderBrushPreviewDataUrl(selectedBrush, theme === 'dark');
  }, [open, kind, selectedBrush, theme]);

  if (!open) return null;

  const activePreviewThumb = isPublishingCurrent
    ? artworkThumb
    : (loadedOtherProject?.thumbnailDataUrl ?? selectedProjectOption?.thumbnailDataUrl ?? null);
  const activeProjectName = isPublishingCurrent
    ? snapshot.projectName || 'Untitled Sketch'
    : (loadedOtherProject?.project.name ?? selectedProjectOption?.name ?? 'Untitled Sketch');
  const activeStrokeCount = isPublishingCurrent
    ? snapshot.strokeCount
    : (loadedOtherProject?.project.strokes.length ?? null);

  const handleSelectKind = (next: 'artwork' | 'brush') => {
    setKind(next);
    setError(null);
    if (next === 'artwork') {
      setTitle(activeProjectName);
    } else {
      const active = selectedBrush ?? userBrushes[0] ?? null;
      setSelectedBrushId(active?.id ?? '');
      setTitle(active?.name ?? '');
      setDescription(active?.description ?? '');
    }
  };

  const handleProjectChange = (nextProjectId: string) => {
    setSelectedProjectId(nextProjectId);
    setError(null);
    if (nextProjectId === CURRENT_CANVAS_ID) {
      setTitle(snapshot.projectName || 'Untitled Sketch');
    } else {
      const match = projectOptions.find((p) => p.id === nextProjectId);
      if (match) {
        setTitle(match.name);
      }
    }
  };

  const handleBrushChange = (nextId: string) => {
    setSelectedBrushId(nextId);
    const match = userBrushes.find((b) => b.id === nextId);
    if (match) {
      setTitle(match.name);
      setDescription(match.description ?? '');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentUser) {
      openAuthModal('login');
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError(kind === 'artwork' ? 'Enter a title for your artwork.' : 'Enter a name for your brush.');
      return;
    }

    setSubmitting(true);
    try {
      if (kind === 'artwork') {
        let rawProject: GuratProject;
        let thumbnailDataUrl: string | null = null;

        if (isPublishingCurrent) {
          if (!engine) {
            throw new Error('3D Studio engine is not ready yet.');
          }
          rawProject = engine.getExportableProject({
            stripLockedBrushes: accessLevel === 'free',
          });
          thumbnailDataUrl =
            artworkThumb ??
            (typeof engine.captureThumbnail === 'function' ? engine.captureThumbnail() : null);
        } else {
          let loaded = loadedOtherProject;
          if (!loaded && loadProjectForPublish) {
            loaded = await loadProjectForPublish(selectedProjectId);
          }
          if (!loaded) {
            throw new Error('Selected project could not be loaded for publishing.');
          }
          rawProject = loaded.project;
          const candidateThumb =
            loaded.thumbnailDataUrl ?? selectedProjectOption?.thumbnailDataUrl ?? null;
          if (candidateThumb) {
            thumbnailDataUrl = await resolveImageUrlToDataUrl(candidateThumb);
          }
          if (!thumbnailDataUrl) {
            thumbnailDataUrl = renderProjectFallbackThumbnail(rawProject, theme === 'dark');
          }
        }

        const projection = buildPublicArtworkProjection(rawProject, {
          stripLockedBrushes: accessLevel === 'free',
          includeReferenceGuides: includeRefGuides,
          includeReferenceSwatches: false,
          includeAudioTracks,
          includeHiddenLayers,
        });
        if (!projection.withinByteLimit) {
          throw new Error(
            `Artwork payload is ${(projection.byteLength / (1024 * 1024)).toFixed(2)} MiB, exceeding the 10 MiB community limit. Exclude reference photos or audio tracks to shrink it.`,
          );
        }
        const projectJson = projection.serializedJson;

        if (!thumbnailDataUrl) {
          throw new Error(
            'Could not capture a PNG thumbnail for this project. Open it in Studio and save once before publishing.',
          );
        }

        const tags = tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 10);

        const payload: Parameters<typeof publishCommunityArtwork>[0] = {
          title: trimmedTitle,
          description: description.trim() || undefined,
          tags,
          accessLevel,
          projectJson,
          thumbnailDataUrl,
        };
        if (accessLevel === 'subscribers') {
          payload.previewDataUrl = await createBlurredPreviewDataUrl(thumbnailDataUrl);
        }

        await publishCommunityArtwork(payload);

        showToast(`Published artwork: ${trimmedTitle}`);
        onPublished?.('artwork');
        closePublishModal();
        return;
      }

      if (!selectedBrush) {
        throw new Error('Select a custom brush to publish.');
      }

      const brushPayload: CustomBrushDefinition = {
        ...selectedBrush,
        name: trimmedTitle.slice(0, 80),
        description: description.trim().slice(0, 280) || undefined,
        authorName: currentUser.displayName,
        isBuiltIn: false,
      };
      const brushJson = serializeBrushFile(brushPayload);
      const renderedThumb = brushPreviewUrl ?? renderBrushPreviewDataUrl(brushPayload, theme === 'dark');

      const requestPayload: Parameters<typeof publishCommunityBrush>[0] = {
        name: brushPayload.name,
        category: brushPayload.category,
        description: description.trim() || undefined,
        accessLevel,
        brushJson,
        thumbnailDataUrl: renderedThumb,
      };
      if (accessLevel === 'subscribers' && renderedThumb) {
        requestPayload.previewDataUrl = await createBlurredPreviewDataUrl(renderedThumb);
      }

      await publishCommunityBrush(requestPayload);

      showToast(`Published brush: ${brushPayload.name}`);
      onPublished?.('brush');
      closePublishModal();
    } catch (err) {
      setError(
        err instanceof CommunityApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Publishing failed. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-[55] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closePublishModal();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Publish to Community"
        className="studio-popover studio-scrollbar flex max-h-[min(92vh,780px)] w-[min(560px,100%)] flex-col overflow-y-auto rounded-[26px]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]">
              Publish to Community
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--studio-fg-muted)]">
              Share any saved 3D canvas project or custom brush with other Gurat artists.
            </p>
          </div>
          <button
            type="button"
            onClick={closePublishModal}
            aria-label="Close publish dialog"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>

        {!currentUser ? (
          <div className="flex flex-col items-center gap-4 px-6 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)]">
              <UploadCloud className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="max-w-sm">
              <h3 className="text-[15px] font-semibold text-[var(--studio-fg)]">
                Sign in to publish
              </h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
                Your local sketches and custom brushes stay private on this device until you sign in and choose to publish.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="studio-chip studio-chip-active min-h-10 gap-2 px-5 font-semibold"
            >
              <LogIn className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              <span>Sign In to Publish</span>
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4 p-5">
            {/* Kind Tabs */}
            <div
              role="tablist"
              aria-label="Publish type"
              className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={kind === 'artwork'}
                onClick={() => handleSelectKind('artwork')}
                className={`studio-chip gap-1.5 rounded-xl font-medium ${
                  kind === 'artwork' ? 'studio-chip-active' : 'bg-transparent'
                }`}
              >
                <Box className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>3D Artwork</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={kind === 'brush'}
                onClick={() => handleSelectKind('brush')}
                className={`studio-chip gap-1.5 rounded-xl font-medium ${
                  kind === 'brush' ? 'studio-chip-active' : 'bg-transparent'
                }`}
              >
                <Brush className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>Custom Brush</span>
              </button>
            </div>

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            {/* Preview & Project Picker */}
            {kind === 'artwork' ? (
              <div className="flex flex-col gap-3">
                {projectOptions.length > 1 ? (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-project-select`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Choose Canvas Project
                    </label>
                    <select
                      id={`${idPrefix}-project-select`}
                      value={selectedProjectId}
                      disabled={submitting}
                      onChange={(e) => handleProjectChange(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
                    >
                      {projectOptions.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.id === CURRENT_CANVAS_ID
                            ? `${proj.name} (Current Canvas)`
                            : proj.source === 'cloud'
                              ? `${proj.name} (Cloud)`
                              : proj.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className="flex items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                  <div className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-xl border border-[var(--studio-border)] bg-[var(--studio-canvas)]">
                    {activePreviewThumb ? (
                      <img
                        src={activePreviewThumb}
                        alt="Artwork preview"
                        className={`h-full w-full object-cover ${
                          accessLevel === 'subscribers' ? 'blur-[2px]' : ''
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--studio-fg-muted)]">
                        {loadingProject ? (
                          <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.8} aria-hidden="true" />
                        ) : (
                          <Box className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
                        )}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-[13px] font-medium text-[var(--studio-fg)]">
                        {activeProjectName}
                      </p>
                      {!isPublishingCurrent ? (
                        <span className="inline-flex rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-fg-muted)]">
                          Saved Project
                        </span>
                      ) : null}
                    </div>
                    {loadingProject ? (
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[var(--studio-fg-muted)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} aria-hidden="true" />
                        <span>Loading saved canvas project...</span>
                      </p>
                    ) : (
                      <p className="mt-0.5 text-[11.5px] tabular-nums text-[var(--studio-fg-muted)]">
                        {activeStrokeCount !== null
                          ? `${activeStrokeCount} stroke${activeStrokeCount === 1 ? '' : 's'} ready to export as .gurat`
                          : 'Ready to export as .gurat'}
                        {projectionSummary
                          ? ` (${(projectionSummary.byteLength / 1024).toFixed(1)} KB / 10 MB)`
                          : ''}
                      </p>
                    )}
                    {projectionSummary ? (
                      <div className="mt-1.5 flex flex-col gap-1 text-[10.5px] text-[var(--studio-fg-muted)]">
                        <span>Private revision notes, briefs, and material cards are never published.</span>
                        <div className="flex flex-wrap gap-2 pt-0.5">
                          <label className="inline-flex cursor-pointer items-center gap-1">
                            <input
                              type="checkbox"
                              checked={includeRefGuides}
                              onChange={(e) => setIncludeRefGuides(e.target.checked)}
                            />
                            <span>Include 3D ref photos</span>
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-1">
                            <input
                              type="checkbox"
                              checked={includeAudioTracks}
                              onChange={(e) => setIncludeAudioTracks(e.target.checked)}
                            />
                            <span>Include audio</span>
                          </label>
                          <label className="inline-flex cursor-pointer items-center gap-1">
                            <input
                              type="checkbox"
                              checked={includeHiddenLayers}
                              onChange={(e) => setIncludeHiddenLayers(e.target.checked)}
                            />
                            <span>Include hidden layers</span>
                          </label>
                        </div>
                        {projectionSummary.warnings.length > 0 ? (
                          <ul className="list-disc pl-4 text-[10px]">
                            {projectionSummary.warnings.map((w, i) => (
                              <li key={i}>{w}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                    {accessLevel === 'subscribers' ? (
                      <p className="mt-1 text-[11px] text-[var(--studio-fg-muted)]">
                        A 96px blurred teaser preview will be stored publicly while the crisp image and .gurat stay gated.
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : userBrushes.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-4 py-6 text-center">
                <Brush className="h-5 w-5 text-[var(--studio-fg-muted)]" strokeWidth={1.7} aria-hidden="true" />
                <div>
                  <p className="text-[13px] font-medium text-[var(--studio-fg)]">
                    {hasOnlyLockedBrushes
                      ? 'No publishable custom brushes'
                      : 'No custom brushes yet'}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[var(--studio-fg-muted)]">
                    {hasOnlyLockedBrushes
                      ? 'Subscriber-only community brushes cannot be republished. Create your own custom brush in the Brush Studio to share.'
                      : 'Create a custom brush in the Brush Studio before publishing.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closePublishModal();
                    openCustomBrushStudio(null);
                  }}
                  className="studio-chip min-h-10 border border-[var(--studio-border)] px-4"
                >
                  Open Custom Brush Studio
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${idPrefix}-brush-select`}
                    className="text-[12px] font-medium text-[var(--studio-fg)]"
                  >
                    Choose Custom Brush
                  </label>
                  <select
                    id={`${idPrefix}-brush-select`}
                    value={selectedBrush?.id ?? ''}
                    onChange={(e) => handleBrushChange(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] focus:border-[var(--studio-accent)] focus:outline-none"
                  >
                    {userBrushes.map((brush) => (
                      <option key={brush.id} value={brush.id}>
                        {brush.name} ({brush.builder}, {brush.grainTextureId})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedBrush ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
                    <div className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-xl border border-[var(--studio-border)] bg-[var(--studio-canvas)]">
                      {brushPreviewUrl ? (
                        <img
                          src={brushPreviewUrl}
                          alt={`${selectedBrush.name} stroke preview`}
                          className={`h-full w-full object-cover ${
                            accessLevel === 'subscribers' ? 'blur-[2px]' : ''
                          }`}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--studio-fg-muted)]">
                          <Brush className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--studio-fg)]">
                        {selectedBrush.name}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
                        {selectedBrush.builder} · {selectedBrush.grainTextureId} grain
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            )}

            {(kind === 'artwork' || userBrushes.length > 0) ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${idPrefix}-title`}
                    className="text-[12px] font-medium text-[var(--studio-fg)]"
                  >
                    {kind === 'artwork' ? 'Artwork Title' : 'Brush Name'}
                  </label>
                  <input
                    id={`${idPrefix}-title`}
                    type="text"
                    maxLength={kind === 'artwork' ? 120 : 80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={kind === 'artwork' ? 'e.g. Kyoto Lantern Study' : 'e.g. Sumi Ink Wash'}
                    className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${idPrefix}-description`}
                    className="text-[12px] font-medium text-[var(--studio-fg)]"
                  >
                    Description
                  </label>
                  <textarea
                    id={`${idPrefix}-description`}
                    rows={3}
                    maxLength={kind === 'artwork' ? 2000 : 500}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Share how you built this or tips for other artists."
                    className="w-full resize-none rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                  />
                </div>

                {kind === 'artwork' ? (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-tags`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Tags (comma separated)
                    </label>
                    <input
                      id={`${idPrefix}-tags`}
                      type="text"
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder="architecture, ink, character"
                      className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                    />
                  </div>
                ) : null}

                {/* Access Level */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[var(--studio-fg)]">
                    Access Level
                  </span>
                  <div
                    role="group"
                    aria-label="Access level"
                    className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1"
                  >
                    <button
                      type="button"
                      aria-pressed={accessLevel === 'free'}
                      onClick={() => setAccessLevel('free')}
                      className={`studio-chip gap-1.5 rounded-xl font-medium ${
                        accessLevel === 'free' ? 'studio-chip-active' : 'bg-transparent'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                      <span>Free (Public)</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={accessLevel === 'subscribers'}
                      onClick={() => setAccessLevel('subscribers')}
                      className={`studio-chip gap-1.5 rounded-xl font-medium ${
                        accessLevel === 'subscribers' ? 'studio-chip-active' : 'bg-transparent'
                      }`}
                    >
                      <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                      <span>Subscribers Only</span>
                    </button>
                  </div>

                  {accessLevel === 'subscribers' ? (
                    <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                      Only active 30-Day Creator Pass members can download this item.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          closePublishModal();
                          openCommunity('dashboard');
                        }}
                        className="font-medium text-[var(--studio-accent)] underline underline-offset-2"
                      >
                        Manage your tier in My Studio
                      </button>
                      .
                    </p>
                  ) : hasLockedBrushesInProject ? (
                    <p className="text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
                      Subscriber-only brush definitions referenced in this sketch are automatically stripped from Free exports to protect creators.
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[var(--studio-divider)] pt-3">
                  <button
                    type="button"
                    onClick={closePublishModal}
                    className="studio-chip min-h-10 px-4"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || (kind === 'artwork' && loadingProject)}
                    className="studio-chip studio-chip-active min-h-10 gap-2 px-5 font-semibold"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <UploadCloud className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />
                    )}
                    <span>
                      {submitting
                        ? 'Publishing...'
                        : kind === 'artwork'
                          ? 'Publish Artwork'
                          : 'Publish Brush'}
                    </span>
                  </button>
                </div>
              </>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
