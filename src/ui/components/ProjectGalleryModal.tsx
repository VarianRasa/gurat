import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ClipboardCheck,
  Cloud,
  CloudCheck,
  CloudOff,
  Copy,
  Download,
  FileUp,
  FolderOpen,
  HardDrive,
  ImagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shapes,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  STARTER_TEMPLATES,
  type StarterTemplateId,
} from '../../engine/core/StarterTemplates';
import type { CloudSyncState, ProjectSyncBadge } from '../../services/cloudProjectsApi';
import type { ProjectSummary } from '../../storage/ProjectStore';
import { GuratLogo } from './GuratLogo';

export interface ProjectGalleryModalProps {
  open: boolean;
  projects: ProjectSummary[];
  activeProjectId: string;
  importError?: string | null;
  revisionCountByProject?: Record<string, number>;
  searchableTextByProject?: Record<string, string>;
  cloudSyncEnabled?: boolean;
  cloudSyncStatus?: CloudSyncState;
  projectSyncMap?: Record<string, ProjectSyncBadge>;
  onSyncNow?(): void;
  onOpenAccount?(): void;
  onClose(): void;
  onNewSketch(): void;
  onTraceImage?(): void;
  onCreateFromTemplate?(templateId: StarterTemplateId): void;
  onOpenProject(id: string): void;
  onOpenProjectRevisions?(id: string): void;
  onRenameProject?(id: string, name: string): void;
  onExportProject?(id: string): void;
  onDuplicateProject(id: string, includePrivateNotes?: boolean): void;
  onDeleteProject(id: string): void;
  onImportFile(): void;
}

function formatUpdatedAt(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 45_000) return 'Just now';
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: new Date(timestamp).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    }).format(timestamp);
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
}

export function ProjectGalleryModal({
  open,
  projects,
  activeProjectId,
  importError,
  revisionCountByProject,
  searchableTextByProject,
  cloudSyncEnabled = false,
  cloudSyncStatus = 'idle',
  projectSyncMap,
  onSyncNow,
  onOpenAccount,
  onClose,
  onNewSketch,
  onTraceImage,
  onCreateFromTemplate,
  onOpenProject,
  onOpenProjectRevisions,
  onRenameProject,
  onExportProject,
  onDuplicateProject,
  onDeleteProject,
  onImportFile,
}: ProjectGalleryModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyOpenRevisions, setOnlyOpenRevisions] = useState(false);
  const [includeNotesOnDuplicate, setIncludeNotesOnDuplicate] = useState(false);
  const renameHandledRef = useRef(false);

  useEffect(() => {
    if (!open) {
      renameHandledRef.current = false;
      setEditingId(null);
      setDraftName('');
      setSearchQuery('');
      setOnlyOpenRevisions(false);
    }
  }, [open]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((project) => {
      const openCount = revisionCountByProject?.[project.id] ?? 0;
      if (onlyOpenRevisions && openCount <= 0) return false;
      if (!q) return true;
      const extra = searchableTextByProject?.[project.id] ?? '';
      return (
        project.name.toLowerCase().includes(q) ||
        extra.toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, onlyOpenRevisions, revisionCountByProject, searchableTextByProject]);

  if (!open) return null;

  const startRename = (project: ProjectSummary) => {
    if (!onRenameProject) return;
    renameHandledRef.current = false;
    setEditingId(project.id);
    setDraftName(project.name);
  };

  const commitRename = (project: ProjectSummary) => {
    if (renameHandledRef.current) return;
    renameHandledRef.current = true;
    const trimmed = draftName.trim();
    setEditingId(null);
    if (trimmed.length > 0 && trimmed !== project.name) {
      onRenameProject?.(project.id, trimmed);
    }
  };

  const cancelRename = () => {
    if (renameHandledRef.current) return;
    renameHandledRef.current = true;
    setEditingId(null);
    setDraftName('');
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Local Project Gallery"
        className="studio-popover flex max-h-[min(86vh,780px)] w-[min(920px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <GuratLogo size={36} alt="" />
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold tracking-tight">Projects</h2>
              <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--studio-fg-muted)]">
              <span>
                {projects.length}{' '}
                {cloudSyncEnabled
                  ? projects.length === 1
                    ? 'sketch'
                    : 'sketches'
                  : projects.length === 1
                    ? 'local sketch'
                    : 'local sketches'}
              </span>
              <span aria-hidden="true">·</span>
              {cloudSyncEnabled ? (
                <span className="inline-flex items-center gap-1">
                  {cloudSyncStatus === 'syncing' ? (
                    <>
                      <RefreshCw className="h-3 w-3 animate-spin" strokeWidth={2} />
                      <span>Syncing cloud…</span>
                    </>
                  ) : cloudSyncStatus === 'offline' ? (
                    <>
                      <CloudOff className="h-3 w-3" strokeWidth={1.8} />
                      <span>Offline · Saved on this device</span>
                    </>
                  ) : cloudSyncStatus === 'error' ? (
                    <>
                      <CloudOff className="h-3 w-3 text-[var(--studio-danger)]" strokeWidth={1.8} />
                      <span>Saved locally · Cloud sync paused</span>
                    </>
                  ) : (
                    <>
                      <CloudCheck className="h-3 w-3" strokeWidth={1.8} />
                      <span>Local-first + Cloud Sync</span>
                    </>
                  )}
                </span>
              ) : (
                <span>Saved on this device</span>
              )}
              {!cloudSyncEnabled && onOpenAccount ? (
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="ml-1 inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--studio-fg)] transition-colors hover:border-[var(--studio-ring)]"
                >
                  <Cloud className="h-3 w-3" strokeWidth={1.8} />
                  <span>Sign in to sync</span>
                </button>
              ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cloudSyncEnabled && onSyncNow ? (
              <button
                type="button"
                disabled={cloudSyncStatus === 'syncing'}
                onClick={onSyncNow}
                aria-label="Sync cloud projects"
                className="studio-chip gap-1.5 px-3"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${cloudSyncStatus === 'syncing' ? 'animate-spin' : ''}`}
                  strokeWidth={1.8}
                />
                <span>{cloudSyncStatus === 'syncing' ? 'Syncing…' : 'Sync'}</span>
              </button>
            ) : null}

            {onTraceImage ? (
              <button
                type="button"
                onClick={onTraceImage}
                className="studio-chip gap-1.5 px-3.5"
              >
                <ImagePlus className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                <span>Trace Image</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={onImportFile}
              className="studio-chip gap-1.5 px-3.5"
            >
              <FileUp className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              <span>Import .gurat</span>
            </button>

            {onExportProject && activeProjectId ? (
              <button
                type="button"
                onClick={() => onExportProject(activeProjectId)}
                className="studio-chip gap-1.5 px-3.5"
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                <span>Export .gurat</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={onNewSketch}
              className="studio-chip studio-chip-active gap-1.5 px-3.5"
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>New Sketch</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close gallery"
              className="studio-btn shrink-0"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* R5.1 Global Search, Open Revisions Filter & Duplicate Notes Option */}
        {projects.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--studio-divider)] px-5 py-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--studio-fg-muted)]"
                strokeWidth={1.8}
              />
              <input
                type="search"
                aria-label="Search projects and revisions"
                placeholder="Search projects, clients, or revisions..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-9 pr-3 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-ring)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={onlyOpenRevisions}
                onClick={() => setOnlyOpenRevisions((prev) => !prev)}
                className={`studio-chip gap-1.5 px-3 text-[11.5px] ${
                  onlyOpenRevisions ? 'studio-chip-active' : ''
                }`}
              >
                <ClipboardCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                <span>Open Revisions</span>
              </button>

              <label className="flex min-h-10 cursor-pointer items-center gap-1.5 px-1 text-[11.5px] text-[var(--studio-fg-muted)]">
                <input
                  type="checkbox"
                  checked={includeNotesOnDuplicate}
                  onChange={(e) => setIncludeNotesOnDuplicate(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--studio-border)]"
                />
                <span>Copy notes on duplicate</span>
              </label>
            </div>
          </div>
        ) : null}

        {/* Corrupt file / import error banner */}
        {importError ? (
          <div
            role="alert"
            className="mx-5 mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/25 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12.5px] leading-snug text-[var(--studio-danger)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 break-words">{importError}</span>
          </div>
        ) : null}

        {/* Content */}
        <div className="studio-scrollbar flex-1 overflow-y-auto p-5">
          {onCreateFromTemplate ? (
            <div className="mb-5 flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--studio-fg-muted)]" strokeWidth={1.75} />
                <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  Start from Template
                </h3>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {STARTER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => onCreateFromTemplate(tpl.id)}
                    className="flex min-h-[64px] items-start gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2.5 text-left transition-colors hover:border-[var(--studio-ring)] hover:bg-[var(--studio-hover)]"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-0.5 h-6 w-6 shrink-0 rounded-lg border border-black/10"
                      style={{ backgroundColor: tpl.accentColor }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-semibold tracking-tight">
                        {tpl.name}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-[10.5px] leading-snug text-[var(--studio-fg-muted)]">
                        {tpl.subtitle}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]">
                <FolderOpen className="h-5 w-5" strokeWidth={1.6} />
              </div>
              <p className="text-[14px] font-medium tracking-tight">No saved sketches yet</p>
              <p className="mt-1 max-w-xs text-[12px] text-[var(--studio-fg-muted)]">
                Start a fresh 3D sketch or import an existing .gurat file from disk.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onNewSketch}
                  className="studio-chip studio-chip-active gap-1.5 px-4"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  <span>New Sketch</span>
                </button>
                <button
                  type="button"
                  onClick={onImportFile}
                  className="studio-chip gap-1.5 px-4"
                >
                  <FileUp className="h-4 w-4" strokeWidth={1.7} />
                  <span>Open from disk</span>
                </button>
              </div>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-6 py-12 text-center">
              <p className="text-[13.5px] font-medium tracking-tight">No matching sketches</p>
              <p className="mt-1 text-[12px] text-[var(--studio-fg-muted)]">
                Try a different keyword or turn off the Open Revisions filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => {
                const isActive = project.id === activeProjectId;
                const isEditing = editingId === project.id;
                const updatedLabel = formatUpdatedAt(project.updatedAt);
                const openRevCount = revisionCountByProject?.[project.id] ?? 0;

                return (
                  <article
                    key={project.id}
                    className={`group flex flex-col overflow-hidden rounded-2xl border transition-all ${
                      isActive
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-elevated)] shadow-sm ring-1 ring-[var(--studio-active-bg)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] hover:border-[var(--studio-ring)] hover:bg-[var(--studio-surface-elevated)]'
                    }`}
                  >
                    {/* Thumbnail card button */}
                    <button
                      type="button"
                      onClick={() => onOpenProject(project.id)}
                      aria-label={`Open ${project.name}`}
                      className="relative aspect-[16/10] w-full cursor-pointer overflow-hidden border-b border-[var(--studio-divider)] bg-[var(--studio-canvas)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--studio-ring)]"
                    >
                      {project.thumbnailDataUrl ? (
                        <img
                          src={project.thumbnailDataUrl}
                          alt={project.name}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[var(--studio-fg-muted)]">
                          <Shapes className="h-7 w-7 opacity-40" strokeWidth={1.35} />
                        </div>
                      )}

                      {isActive ? (
                        <span className="absolute left-2.5 top-2.5 rounded-full bg-[var(--studio-active-bg)] px-2.5 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--studio-active-fg)] shadow-xs">
                          Active
                        </span>
                      ) : null}

                      {cloudSyncEnabled && projectSyncMap?.[project.id] ? (
                        <span
                          title={
                            projectSyncMap[project.id] === 'synced'
                              ? 'Saved locally and backed up in your private cloud'
                              : projectSyncMap[project.id] === 'cloud'
                                ? 'Stored in your private cloud (click to download & open)'
                                : projectSyncMap[project.id] === 'pending'
                                  ? 'Saved on this device, waiting for cloud sync'
                                  : 'Saved on this device'
                          }
                          className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]/92 px-2 py-0.5 text-[10px] font-medium text-[var(--studio-fg-muted)] backdrop-blur-xs"
                        >
                          {projectSyncMap[project.id] === 'synced' ? (
                            <>
                              <CloudCheck className="h-3 w-3 text-[var(--studio-success)]" strokeWidth={2} />
                              <span>Synced</span>
                            </>
                          ) : projectSyncMap[project.id] === 'cloud' ? (
                            <>
                              <Cloud className="h-3 w-3 text-[var(--studio-accent)]" strokeWidth={2} />
                              <span>Cloud</span>
                            </>
                          ) : projectSyncMap[project.id] === 'pending' ? (
                            <>
                              <RefreshCw className="h-3 w-3" strokeWidth={2} />
                              <span>Local</span>
                            </>
                          ) : (
                            <>
                              <HardDrive className="h-3 w-3" strokeWidth={2} />
                              <span>Local</span>
                            </>
                          )}
                        </span>
                      ) : null}
                    </button>

                    {/* Details + actions */}
                    <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                      {isEditing ? (
                        <input
                          type="text"
                          aria-label={`Edit name for ${project.name}`}
                          autoFocus
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          onBlur={() => commitRename(project)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRename(project);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              cancelRename();
                            }
                          }}
                          className="h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-ring)]"
                        />
                      ) : (
                        <div className="flex min-w-0 items-baseline justify-between gap-2 px-1 pt-0.5">
                          <span
                            onDoubleClick={() => startRename(project)}
                            title={project.name}
                            className="truncate text-[13px] font-semibold tracking-tight"
                          >
                            {project.name}
                          </span>
                          {updatedLabel ? (
                            <span className="shrink-0 text-[11px] tabular-nums text-[var(--studio-fg-muted)]">
                              {updatedLabel}
                            </span>
                          ) : null}
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between gap-1 pt-0.5">
                        <div className="flex items-center gap-0.5">
                          {openRevCount > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenProjectRevisions
                                  ? onOpenProjectRevisions(project.id)
                                  : onOpenProject(project.id)
                              }
                              aria-label={`${openRevCount} open revisions on ${project.name}`}
                              title="Open project revisions"
                              className="studio-chip min-h-10 gap-1 px-2 text-[11px] font-semibold text-[var(--studio-accent)]"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                              <span>{openRevCount} open</span>
                            </button>
                          ) : null}

                          {onRenameProject ? (
                            <button
                              type="button"
                              onClick={() => startRename(project)}
                              aria-label={`Rename ${project.name}`}
                              title="Rename"
                              className="studio-btn h-10 w-10"
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                            </button>
                          ) : null}

                          {onExportProject ? (
                            <button
                              type="button"
                              onClick={() => onExportProject(project.id)}
                              aria-label={`Export ${project.name} as .gurat`}
                              title="Export .gurat"
                              className="studio-btn h-10 w-10"
                            >
                              <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() =>
                              includeNotesOnDuplicate
                                ? onDuplicateProject(project.id, true)
                                : onDuplicateProject(project.id)
                            }
                            aria-label={`Duplicate ${project.name}`}
                            title={
                              includeNotesOnDuplicate
                                ? 'Duplicate with private notes'
                                : 'Duplicate sketch only'
                            }
                            className="studio-btn h-10 w-10"
                          >
                            <Copy className="h-3.5 w-3.5" strokeWidth={1.7} />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDeleteProject(project.id)}
                          aria-label={`Delete ${project.name}`}
                          title="Delete"
                          className="studio-btn studio-btn-danger h-10 w-10"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
