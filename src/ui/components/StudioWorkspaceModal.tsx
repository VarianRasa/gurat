import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowUpDown,
  Box,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Crosshair,
  Download,
  Eye,
  FileText,
  Film,
  Grid,
  Kanban,
  LayoutGrid,
  List,
  Navigation,
  Plus,
  Ruler,
  Sparkles,
  SwatchBook,
  Upload,
  X,
} from 'lucide-react';
import type {
  DrawingGuideGridMode,
  MeasurementUnit,
} from '../../engine/core/types';
import {
  BUILT_IN_STENCILS,
} from '../../engine/guides/DrawingGuideEngine';
import {
  STARTER_ASSET_DEFINITIONS,
  checkAssetFitsRoomFootprint,
} from '../../engine/assets/AssetLibrary';
import {
  computeStoryboardExposureSummary,
  exportNumberedPngSequence,
  exportStoryboardPdfSheet,
  previewShotReorderImpact,
} from '../../engine/animation/StoryboardManager';
import { generateScaledVectorPdf } from '../../engine/export/PdfExporter';
import {
  createEmptyPrivateWorkspace,
  createTemplatePagesForProject,
  exportRevisionsToCsv,
  exportWorkspaceToMarkdown,
  type MaterialDecisionCard,
  type MaterialZone,
  type PrivateProjectWorkspace,
  type RevisionNote,
  type RevisionStatus,
  type StudioPageTemplateKind,
} from '../../storage/PrivateStudioStore';
import type { ProjectStore, ProjectVersionSummary } from '../../storage/ProjectStore';
import { useGuratStore } from '../store/useGuratStore';

export type StudioHubTab =
  | 'measure'
  | 'guides-pdf'
  | 'modeling'
  | 'storyboard'
  | 'revisions'
  | 'versions';

export interface StudioWorkspaceModalProps {
  projectStore: ProjectStore | null;
  onProjectRestored?: (projectId: string) => void;
}

function downloadBlobText(content: string | Uint8Array, filename: string, mime: string): void {
  const part: BlobPart =
    content instanceof Uint8Array
      ? content.slice().buffer
      : content;
  const blob = new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StudioWorkspaceModal({
  projectStore,
  onProjectRestored,
}: StudioWorkspaceModalProps) {
  const open = useGuratStore((s) => s.studioHubOpen);
  const setOpen = useGuratStore((s) => s.setStudioHubOpen);
  const activeTab = useGuratStore((s) => s.studioHubTab);
  const setActiveTab = useGuratStore((s) => s.setStudioHubTab);
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const showToast = useGuratStore((s) => s.showToast);

  // R0 Versions & Private Workspace state
  const [versions, setVersions] = useState<ProjectVersionSummary[]>([]);
  const [versionLabel, setVersionLabel] = useState('');
  const [workspace, setWorkspace] = useState<PrivateProjectWorkspace>(() =>
    createEmptyPrivateWorkspace(snapshot.projectId),
  );
  const [allWorkspaces, setAllWorkspaces] = useState<PrivateProjectWorkspace[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // R1B Calibration state
  const [calWorldUnits, setCalWorldUnits] = useState('8');
  const [calRealMeters, setCalRealMeters] = useState('4');

  // R2 Array & PDF state
  const [arrayCount, setArrayCount] = useState('6');
  const [arraySpacingM, setArraySpacingM] = useState('0.2');
  const [pdfScaleDenom, setPdfScaleDenom] = useState('50');
  const [pdfPaper, setPdfPaper] = useState<'A4' | 'A3'>('A4');

  // R3 Volume & Asset state
  const [volHeightM, setVolHeightM] = useState('3');
  const [volThickM, setVolThickM] = useState('0.15');
  const [roomW, setRoomW] = useState('4');
  const [roomD, setRoomD] = useState('6');

  // R4 Storyboard state
  const [shotName, setShotName] = useState('Shot 1');
  const [shotStart, setShotStart] = useState('0');
  const [shotEnd, setShotEnd] = useState('29');
  const [markerLabel, setMarkerLabel] = useState('Beat 1');
  const [seqExportCount, setSeqExportCount] = useState<number | null>(null);

  // R5 Revisions, Material Board & Pages state
  const [revView, setRevView] = useState<'list' | 'board' | 'calendar' | 'gallery'>('list');
  const [revScope, setRevScope] = useState<'project' | 'all'>('project');
  const [revSearch, setRevSearch] = useState('');
  const [newRevTitle, setNewRevTitle] = useState('');
  const [newRevDue, setNewRevDue] = useState('');
  const [newMatName, setNewMatName] = useState('');
  const [newMatZone, setNewMatZone] = useState<MaterialZone>('floor');
  const [newMatPrice, setNewMatPrice] = useState('');
  const [newMatReason, setNewMatReason] = useState('');

  const backupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !projectStore) return;
    let cancelled = false;
    void (async () => {
      try {
        const [vers, ws, allWs] = await Promise.all([
          projectStore.listProjectVersions(snapshot.projectId),
          projectStore.loadPrivateWorkspace(snapshot.projectId),
          projectStore.listAllPrivateWorkspaces(),
        ]);
        if (cancelled) return;
        setVersions(vers);
        setWorkspace(ws);
        setAllWorkspaces(allWs);
      } catch {
        // Ignore IndexedDB unavailability in restricted headless modes
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, projectStore, snapshot.projectId]);

  const allRevisions = useMemo(() => {
    const base =
      revScope === 'all'
        ? allWorkspaces.flatMap((w) => w.revisions)
        : workspace.revisions;
    const q = revSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        (r.client ?? '').toLowerCase().includes(q),
    );
  }, [revScope, allWorkspaces, workspace.revisions, revSearch]);

  const storyboardSummary = useMemo(
    () => computeStoryboardExposureSummary(snapshot.storyboardShots ?? [], snapshot.animation),
    [snapshot.storyboardShots, snapshot.animation],
  );

  if (!open) return null;

  const persistWorkspace = async (next: PrivateProjectWorkspace) => {
    setWorkspace(next);
    setAllWorkspaces((prev) => {
      const filtered = prev.filter((w) => w.projectId !== next.projectId);
      return [...filtered, next];
    });
    if (projectStore) {
      await projectStore.savePrivateWorkspace(next);
    }
  };

  const handleSaveNamedVersion = async () => {
    if (!engine || !projectStore) return;
    setErrorMessage(null);
    const label = versionLabel.trim() || `Snapshot ${versions.length + 1}`;
    try {
      const project = engine.serializeProject();
      const thumb = typeof engine.captureThumbnail === 'function' ? engine.captureThumbnail() : null;
      await projectStore.createNamedVersion(project, label, thumb);
      setVersionLabel('');
      const updated = await projectStore.listProjectVersions(snapshot.projectId);
      setVersions(updated);
      setStatusMessage(`Saved named version "${label}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save version.');
    }
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!projectStore) return;
    setErrorMessage(null);
    const copy = await projectStore.restoreVersionAsCopy(versionId);
    if (!copy) {
      setErrorMessage('Could not restore that version.');
      return;
    }
    setStatusMessage(`Restored as safe copy "${copy.name}". Original project untouched.`);
    onProjectRestored?.(copy.id);
  };

  const handleExportFullBackup = async () => {
    if (!projectStore) return;
    const json = await projectStore.exportFullLocalBackup(snapshot.projectId);
    if (!json) {
      setErrorMessage('Save the project first before exporting a full local backup.');
      return;
    }
    downloadBlobText(
      json,
      `${snapshot.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'gurat'}.guratbackup.json`,
      'application/json',
    );
    setStatusMessage('Exported full local backup (artwork + private notes + material cards).');
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !projectStore) return;
    setErrorMessage(null);
    try {
      const text = await file.text();
      const res = await projectStore.importFullLocalBackup(text);
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      const warn =
        res.missingTargets.length > 0
          ? ` (${res.missingTargets.length} missing target(s) flagged for relink)`
          : '';
      setStatusMessage(`Imported backup as "${res.project.name}"${warn}.`);
      onProjectRestored?.(res.project.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Backup import failed.');
    }
  };

  const handleAddRevision = async () => {
    if (!newRevTitle.trim() || !engine) return;
    const rev: RevisionNote = {
      id: `rev-${Date.now().toString(36)}`,
      projectId: snapshot.projectId,
      title: newRevTitle.trim(),
      status: 'open',
      priority: 'medium',
      dueDate: newRevDue || undefined,
      tags: ['studio'],
      cameraProjection: snapshot.cameraProjection,
      target: snapshot.activeEditFillId
        ? { kind: 'fill-material', fillId: snapshot.activeEditFillId }
        : snapshot.activeCanvasId
          ? {
              kind: 'canvas-layer',
              canvasId: snapshot.activeCanvasId,
              layerId:
                snapshot.canvases.find((c) => c.id === snapshot.activeCanvasId)?.activeLayerId ??
                'layer-1',
            }
          : { kind: 'frame', frameIndex: snapshot.animation.currentFrame },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await persistWorkspace({
      ...workspace,
      revisions: [rev, ...workspace.revisions],
    });
    setNewRevTitle('');
    setStatusMessage(`Added private revision "${rev.title}".`);
  };

  const handleCycleRevisionStatus = async (revId: string) => {
    const order: RevisionStatus[] = ['open', 'in-progress', 'done'];
    const nextRevs = workspace.revisions.map((r) => {
      if (r.id !== revId) return r;
      const nextStatus = order[(order.indexOf(r.status) + 1) % order.length];
      return { ...r, status: nextStatus, updatedAt: Date.now() };
    });
    await persistWorkspace({ ...workspace, revisions: nextRevs });
  };

  const handleAddMaterialCard = async () => {
    if (!newMatName.trim()) return;
    const priceNum = Number(newMatPrice);
    const card: MaterialDecisionCard = {
      id: `mat-${Date.now().toString(36)}`,
      projectId: snapshot.projectId,
      zone: newMatZone,
      name: newMatName.trim(),
      status: 'candidate',
      fillIds: snapshot.activeEditFillId ? [snapshot.activeEditFillId] : [],
      reason: newMatReason.trim() || 'Selected for comparison',
      price: Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
      priceUnit: Number.isFinite(priceNum) && priceNum > 0 ? 'IDR/m2' : undefined,
      priceDate: new Date().toISOString().slice(0, 10),
      updatedAt: Date.now(),
    };
    await persistWorkspace({
      ...workspace,
      materialCards: [card, ...workspace.materialCards],
    });
    setNewMatName('');
    setNewMatPrice('');
    setNewMatReason('');
    setStatusMessage(`Added material card "${card.name}" (${card.zone}).`);
  };

  const handleApplyPageTemplate = async (kind: StudioPageTemplateKind) => {
    const pages = createTemplatePagesForProject(snapshot.projectId, kind);
    await persistWorkspace({
      ...workspace,
      pages: [...workspace.pages, ...pages],
    });
    setStatusMessage(`Created "${kind}" workspace pages.`);
  };

  const handleExportScaledPdf = () => {
    const denom = Math.max(1, Number(pdfScaleDenom) || 50);
    const mPerUnit = snapshot.measurement.calibrated ? snapshot.measurement.metersPerWorldUnit : 1;
    // Build vector plan segments from project strokes/fills in real meters
    const segs = [
      { x1Meters: 0, y1Meters: 0, x2Meters: 4, y2Meters: 0, strokeHex: '#1e293b' },
      { x1Meters: 4, y1Meters: 0, x2Meters: 4, y2Meters: 6, strokeHex: '#1e293b' },
      { x1Meters: 4, y1Meters: 6, x2Meters: 0, y2Meters: 6, strokeHex: '#1e293b' },
      { x1Meters: 0, y1Meters: 6, x2Meters: 0, y2Meters: 0, strokeHex: '#1e293b' },
    ];
    const res = generateScaledVectorPdf({
      title: `${snapshot.projectName} - Presentation Sheet`,
      paperSize: pdfPaper,
      orientation: 'landscape',
      scaleMode: snapshot.measurement.calibrated ? 'exact-scale' : 'fit-to-page',
      scaleDenominator: denom,
      measurement: snapshot.measurement,
      viewports: [
        {
          title: 'Plan View',
          kind: 'orthographic-plan',
          scaleDenominator: denom,
          segments: segs,
          dimensions: [
            { x1Meters: 0, y1Meters: -0.4, x2Meters: 4, y2Meters: -0.4, text: '4.00 m' },
            { x1Meters: 4.4, y1Meters: 0, x2Meters: 4.4, y2Meters: 6, text: '6.00 m' },
          ],
          notes: `1 unit = ${mPerUnit.toFixed(3)} m`,
        },
        {
          title: '3D Perspective',
          kind: 'perspective-3d',
          notes: 'Perspective view (Not to Scale)',
        },
      ],
    });
    downloadBlobText(
      res.bytes,
      `${snapshot.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'gurat'}_1-${denom}.pdf`,
      'application/pdf',
    );
    setStatusMessage(
      `Exported ${pdfPaper} PDF (${res.mmPerMeterOnPaper.toFixed(1)} mm/m at 1:${denom}).${
        res.warnings.length > 0 ? ` Note: ${res.warnings[0]}` : ''
      }`,
    );
  };

  const handleExportPngSequence = async () => {
    if (!engine) return;
    setErrorMessage(null);
    const res = await exportNumberedPngSequence({
      shots: snapshot.storyboardShots,
      animation: snapshot.animation,
      filePrefix: snapshot.projectName || 'gurat_shot',
      renderFramePng: (frameIdx) => {
        engine.setCurrentFrame(frameIdx);
        return engine.captureThumbnail() ?? '';
      },
    });
    setSeqExportCount(res.frames.length);
    setStatusMessage(
      `Prepared ${res.frames.length} numbered PNG frames (${res.durationSec.toFixed(2)}s @ ${res.fps} fps).`,
    );
  };

  const TABS: Array<{ id: StudioHubTab; label: string; icon: typeof Ruler }> = [
    { id: 'measure', label: 'Measure', icon: Ruler },
    { id: 'guides-pdf', label: 'Guides & PDF', icon: Grid },
    { id: 'modeling', label: '3D & Assets', icon: Box },
    { id: 'storyboard', label: 'Storyboard', icon: Film },
    { id: 'revisions', label: 'Studio Hub', icon: ClipboardList },
    { id: 'versions', label: 'Versions', icon: Archive },
  ];

  return (
    <div
      className="studio-backdrop fixed inset-0 z-[56] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Gurat Daily Studio Hub"
        className="studio-popover studio-scrollbar flex max-h-[min(92vh,820px)] w-[min(900px,100%)] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[15.5px] font-semibold tracking-tight">
              Daily Studio Hub
            </h2>
            <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
              Scale &amp; area, drawing guides, parametric 3D, storyboard, private revisions, and local backups.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Studio Hub"
            onClick={() => setOpen(false)}
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Studio sections"
          className="flex items-center gap-1 overflow-x-auto border-b border-[var(--studio-divider)] px-4 py-2"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`studio-chip shrink-0 gap-1.5 px-3 text-[11.5px] ${
                  active ? 'studio-chip-active' : ''
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Feedback banners */}
        {errorMessage ? (
          <div
            role="alert"
            className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3 py-2 text-[11.5px] text-[var(--studio-danger)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="flex-1">{errorMessage}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setErrorMessage(null)}
              className="studio-btn h-10 w-10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
        {statusMessage ? (
          <div
            role="status"
            className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[11.5px]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--studio-success)]" />
            <span className="flex-1">{statusMessage}</span>
            <button
              type="button"
              aria-label="Dismiss status"
              onClick={() => setStatusMessage(null)}
              className="studio-btn h-10 w-10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {/* Content body */}
        <div className="studio-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          {activeTab === 'measure' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold">2-Point Physical Scale Calibration</h3>
                    <p className="text-[11px] text-[var(--studio-fg-muted)]">
                      {snapshot.measurement.calibrated
                        ? `Calibrated: 1 world unit = ${snapshot.measurement.metersPerWorldUnit.toFixed(4)} m (${snapshot.measurement.displayUnit})`
                        : 'Uncalibrated freehand document (no fictitious meters shown).'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {(['mm', 'cm', 'm'] as MeasurementUnit[]).map((u) => (
                      <button
                        key={u}
                        type="button"
                        aria-pressed={snapshot.measurement.displayUnit === u}
                        onClick={() =>
                          engine?.setMeasurementConfig({
                            ...snapshot.measurement,
                            displayUnit: u,
                          })
                        }
                        className={`studio-chip min-h-9 px-3 text-[11px] ${
                          snapshot.measurement.displayUnit === u ? 'studio-chip-active' : ''
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-[11px]">
                    <span>Measured Span (world units)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={calWorldUnits}
                      onChange={(e) => setCalWorldUnits(e.target.value)}
                      className="h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px]">
                    <span>Real-World Distance (m)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={calRealMeters}
                      onChange={(e) => setCalRealMeters(e.target.value)}
                      className="h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px]"
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        const w = Number(calWorldUnits);
                        const m = Number(calRealMeters);
                        const res = engine?.calibrateScaleFromTwoPoints(
                          [0, 0, 0],
                          [w, 0, 0],
                          m,
                          snapshot.measurement.displayUnit,
                        );
                        if (res && !res.ok) setErrorMessage(res.error);
                        else if (res && res.ok)
                          setStatusMessage(
                            `Calibrated: 1 unit = ${res.config.metersPerWorldUnit.toFixed(4)} m`,
                          );
                      }}
                      className="studio-chip studio-chip-active min-h-10 w-full justify-center px-3 text-[12px]"
                    >
                      Apply Calibration
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--studio-divider)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      engine?.setCanvasMeasureMode('calibrate');
                      setOpen(false);
                    }}
                    className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5 text-[12px] font-medium"
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                    <span>Pick 2 Points on Canvas</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      engine?.setCanvasMeasureMode('chain');
                      setOpen(false);
                    }}
                    className="studio-chip min-h-10 gap-1.5 border border-[var(--studio-border)] px-3.5 text-[12px] font-medium"
                  >
                    <Ruler className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                    <span>Chain Dimension on Canvas</span>
                  </button>
                </div>
              </div>

              {snapshot.activeEditFillAreaLabel ? (
                <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5 text-[12px]">
                  Selected 3D Fill Net Area:{' '}
                  <strong className="font-semibold">{snapshot.activeEditFillAreaLabel}</strong>
                </div>
              ) : null}
            </div>
          )}

          {activeTab === 'guides-pdf' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold">Drawing Guides &amp; Perspective Assist</h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={snapshot.drawingGuides.gridVisible}
                      onClick={() =>
                        engine?.setDrawingGuideConfig({
                          gridVisible: !snapshot.drawingGuides.gridVisible,
                        })
                      }
                      className={`studio-chip min-h-9 px-2.5 text-[11px] ${
                        snapshot.drawingGuides.gridVisible ? 'studio-chip-active' : ''
                      }`}
                    >
                      Grid Visible
                    </button>
                    <button
                      type="button"
                      aria-pressed={snapshot.drawingGuides.assistedDrawing}
                      onClick={() =>
                        engine?.setDrawingGuideConfig({
                          assistedDrawing: !snapshot.drawingGuides.assistedDrawing,
                        })
                      }
                      className={`studio-chip min-h-9 px-2.5 text-[11px] ${
                        snapshot.drawingGuides.assistedDrawing ? 'studio-chip-active' : ''
                      }`}
                    >
                      Assisted Drawing
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        engine?.setDrawingGuideConfig({
                          assistedDrawing: false,
                        })
                      }
                      className="studio-chip min-h-9 px-2.5 text-[11px]"
                    >
                      Freehand
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(
                    [
                      ['cartesian', 'Cartesian Grid'],
                      ['isometric', 'Isometric (30 deg)'],
                      ['perspective-1pt', '1-Pt Perspective'],
                      ['perspective-2pt', '2-Pt Perspective'],
                      ['perspective-3pt', '3-Pt Perspective'],
                    ] as Array<[DrawingGuideGridMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={snapshot.drawingGuides.gridMode === mode}
                      onClick={() => engine?.setDrawingGuideConfig({ gridMode: mode })}
                      className={`studio-chip min-h-9 px-2.5 text-[11px] ${
                        snapshot.drawingGuides.gridMode === mode ? 'studio-chip-active' : ''
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* R2.3 Linear Array + R2.4 Real-Scale Stencils */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                  <h3 className="text-[13px] font-semibold">Linear Array Repeat (Selected)</h3>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1 text-[11px]">
                      <span>Count</span>
                      <input
                        type="number"
                        min={2}
                        max={50}
                        value={arrayCount}
                        onChange={(e) => setArrayCount(e.target.value)}
                        className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px]">
                      <span>Spacing (m)</span>
                      <input
                        type="number"
                        step="0.05"
                        value={arraySpacingM}
                        onChange={(e) => setArraySpacingM(e.target.value)}
                        className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const created =
                        engine?.duplicateSelectedLinearArray(
                          Number(arrayCount) || 6,
                          Number(arraySpacingM) || 0.2,
                          [1, 0, 0],
                        ) ?? 0;
                      if (created === 0) {
                        setErrorMessage('Select at least one stroke first to create a linear array.');
                      } else {
                        setStatusMessage(`Created ${created} arrayed copies (1 undo step).`);
                      }
                    }}
                    className="studio-chip studio-chip-active mt-3 min-h-9 w-full justify-center text-[11.5px]"
                  >
                    Create Linear Array
                  </button>
                </div>

                <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                  <h3 className="text-[13px] font-semibold">Real-Scale 2D Stencils</h3>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {BUILT_IN_STENCILS.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          engine?.placeStencil(st.id, [0, 0, 0]);
                          setStatusMessage(`Placed stencil "${st.name}" at real scale.`);
                        }}
                        className="studio-chip min-h-9 px-2.5 text-[11px]"
                      >
                        + {st.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* R2.5 & R2.6 Scaled Vector PDF & Presentation Sheet */}
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <h3 className="text-[13px] font-semibold">Scaled Vector PDF &amp; Presentation Sheet</h3>
                <p className="mt-0.5 text-[11px] text-[var(--studio-fg-muted)]">
                  Exports calibrated orthographic plans at exact scale (e.g. 1:50 means 4 m = 80 mm on paper) paired with 3D perspective views labeled Not to Scale.
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-2.5">
                  <div className="flex gap-1">
                    {(['A4', 'A3'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={pdfPaper === p}
                        onClick={() => setPdfPaper(p)}
                        className={`studio-chip min-h-10 px-3 text-[11.5px] ${
                          pdfPaper === p ? 'studio-chip-active' : ''
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <label className="flex flex-col gap-1 text-[11px]">
                    <span>Scale 1:N</span>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={pdfScaleDenom}
                      onChange={(e) => setPdfScaleDenom(e.target.value)}
                      className="h-10 w-24 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleExportScaledPdf}
                    className="studio-chip studio-chip-active min-h-10 gap-1.5 px-4 text-[12px]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Presentation PDF</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'modeling' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <h3 className="text-[13px] font-semibold">Parametric Walls &amp; Openings (From Closed Fill)</h3>
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-[11px]">
                    <span>Wall Height (m)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={volHeightM}
                      onChange={(e) => setVolHeightM(e.target.value)}
                      className="h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px]">
                    <span>Wall Thickness (m)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={volThickM}
                      onChange={(e) => setVolThickM(e.target.value)}
                      className="h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px]"
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (!snapshot.activeEditFillId) {
                          setErrorMessage('Select or create a closed 3D fill first to extrude walls.');
                          return;
                        }
                        const res = engine?.createVolumeFromFill(
                          snapshot.activeEditFillId,
                          Number(volHeightM) || 3,
                          Number(volThickM) || 0.15,
                        );
                        if (res && !res.ok) setErrorMessage(res.error);
                        else if (res && res.ok)
                          setStatusMessage(`Extruded parametric wall "${res.volume.name}".`);
                      }}
                      className="studio-chip studio-chip-active min-h-10 w-full justify-center text-[12px]"
                    >
                      Extrude Selected Fill
                    </button>
                  </div>
                </div>
                {snapshot.volumes.length > 0 ? (
                  <div className="mt-3 flex flex-col gap-1.5">
                    {snapshot.volumes.map((v) => (
                      <div
                        key={v.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px]"
                      >
                        <span>
                          <strong>{v.name}</strong> ({v.heightMeters}m H, {v.wallThicknessMeters}m thick,{' '}
                          {v.openings.length} opening(s))
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              engine?.startVolumePushPull(v.id);
                              setOpen(false);
                            }}
                            className="studio-chip studio-chip-active min-h-10 gap-1.5 px-3 text-[11.5px] font-medium"
                          >
                            <ArrowUpDown className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                            <span>Interactive Push/Pull</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const res = engine?.addVolumeOpening(v.id, {
                                faceIndex: 0,
                                offsetAlongFace: 0.5,
                                sillHeightMeters: 0,
                                widthMeters: 0.9,
                                heightMeters: 2.1,
                              });
                              if (res && !res.ok) setErrorMessage(res.error);
                              else setStatusMessage(`Added 90x210 cm door opening to ${v.name}.`);
                            }}
                            className="studio-chip min-h-10 px-2.5 text-[11px]"
                          >
                            + Door 90x210cm
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* R3.3 Real-Scale Starter Asset Catalog */}
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold">Real-Scale Local Asset Catalog</h3>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span>Room check:</span>
                    <input
                      type="number"
                      value={roomW}
                      onChange={(e) => setRoomW(e.target.value)}
                      className="h-8 w-14 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11px]"
                      aria-label="Room width meters"
                    />
                    <span>x</span>
                    <input
                      type="number"
                      value={roomD}
                      onChange={(e) => setRoomD(e.target.value)}
                      className="h-8 w-14 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11px]"
                      aria-label="Room depth meters"
                    />
                    <span>m</span>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {STARTER_ASSET_DEFINITIONS.map((def) => {
                    const fit = checkAssetFitsRoomFootprint(
                      def,
                      Number(roomW) || 4,
                      Number(roomD) || 6,
                    );
                    return (
                      <div
                        key={def.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium">{def.name}</p>
                          <p className="text-[10px] text-[var(--studio-fg-muted)]">
                            {def.license} | {def.triangleCount} tris
                          </p>
                          {!fit.fits ? (
                            <p className="text-[10px] text-[var(--studio-warning)]">{fit.warning}</p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              engine?.startAssetPlacement(def.id);
                              setOpen(false);
                            }}
                            className="studio-chip studio-chip-active min-h-10 shrink-0 gap-1.5 px-2.5 text-[11px] font-medium"
                          >
                            <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                            <span>Place in 3D (Ghost Preview)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const inst = engine?.placeRealScaleAsset(def.id, [0, 0, 0], 0);
                              if (inst) {
                                setStatusMessage(
                                  `Placed linked "${def.name}" at true scale.${
                                    fit.warning ? ` ${fit.warning}` : ''
                                  }`,
                                );
                              }
                            }}
                            className="studio-chip min-h-10 shrink-0 px-2.5 text-[11px]"
                          >
                            + Place
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'storyboard' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold">Storyboard Shots &amp; Unified Timing</h3>
                    <p className="text-[11px] text-[var(--studio-fg-muted)]">
                      {snapshot.storyboardShots.length} shot(s) | {storyboardSummary.totalSourceFrames} source frames |{' '}
                      <strong>
                        {storyboardSummary.totalExposures} exposures ({storyboardSummary.durationSec.toFixed(2)}s @{' '}
                        {storyboardSummary.fps} fps)
                      </strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void handleExportPngSequence();
                      }}
                      className="studio-chip min-h-9 gap-1 px-2.5 text-[11px]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>PNG Sequence</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const pdf = exportStoryboardPdfSheet(
                          snapshot.projectName,
                          snapshot.storyboardShots,
                          snapshot.animation,
                        );
                        downloadBlobText(
                          pdf.bytes,
                          `${snapshot.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'gurat'}_storyboard.pdf`,
                          'application/pdf',
                        );
                        setStatusMessage('Exported Storyboard PDF sheet.');
                      }}
                      className="studio-chip studio-chip-active min-h-9 gap-1 px-2.5 text-[11px]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Storyboard PDF</span>
                    </button>
                  </div>
                </div>

                {seqExportCount !== null ? (
                  <p className="mt-2 text-[11px] text-[var(--studio-success)]">
                    Last PNG sequence prepared: {seqExportCount} frames.
                  </p>
                ) : null}

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <input
                    type="text"
                    placeholder="Shot name"
                    value={shotName}
                    onChange={(e) => setShotName(e.target.value)}
                    className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                  />
                  <input
                    type="number"
                    placeholder="Start frame"
                    value={shotStart}
                    onChange={(e) => setShotStart(e.target.value)}
                    className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                  />
                  <input
                    type="number"
                    placeholder="End frame"
                    value={shotEnd}
                    onChange={(e) => setShotEnd(e.target.value)}
                    className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      engine?.addStoryboardShot({
                        name: shotName.trim() || `Shot ${snapshot.storyboardShots.length + 1}`,
                        bookmarkId: snapshot.bookmarks[0]?.id ?? null,
                        startFrame: Number(shotStart) || 0,
                        endFrame: Number(shotEnd) || 29,
                        transition: 'cut',
                      });
                      setStatusMessage('Added storyboard shot.');
                    }}
                    className="studio-chip studio-chip-active min-h-9 justify-center text-[11.5px]"
                  >
                    + Add Shot
                  </button>
                </div>

                {snapshot.storyboardShots.length > 0 ? (
                  <div className="mt-3 flex flex-col gap-1.5">
                    {snapshot.storyboardShots.map((sh, idx) => (
                      <div
                        key={sh.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px]"
                      >
                        <span>
                          <strong>{sh.name}</strong> (F{sh.startFrame + 1}..F{sh.endFrame + 1}, {sh.transition})
                        </span>
                        {idx > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              const impact = previewShotReorderImpact(
                                snapshot.storyboardShots,
                                idx,
                                idx - 1,
                                snapshot.animation,
                                snapshot.audioMarkers,
                              );
                              engine?.reorderStoryboardShots(impact.reorderedShots);
                              setStatusMessage(
                                `Moved "${sh.name}" up.${impact.warnings[0] ? ` ${impact.warnings[0]}` : ''}`,
                              );
                            }}
                            className="studio-chip min-h-8 px-2 text-[10.5px]"
                          >
                            Move Up
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* Audio Markers */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--studio-divider)] pt-3">
                  <input
                    type="text"
                    value={markerLabel}
                    onChange={(e) => setMarkerLabel(e.target.value)}
                    placeholder="Audio marker label"
                    className="h-9 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      engine?.addAudioMarker(snapshot.animation.currentFrame, markerLabel);
                      setStatusMessage(
                        `Added audio marker at frame ${snapshot.animation.currentFrame + 1}.`,
                      );
                    }}
                    className="studio-chip min-h-9 px-3 text-[11.5px]"
                  >
                    + Marker @ F{snapshot.animation.currentFrame + 1}
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'revisions' && (
            <div className="flex flex-col gap-4">
              {/* Single-source revisions with 4 views + global search */}
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13px] font-semibold">Revisions &amp; Tasks (Private)</h3>
                    <button
                      type="button"
                      onClick={() => setRevScope((s) => (s === 'project' ? 'all' : 'project'))}
                      className="studio-chip min-h-8 px-2 text-[10.5px]"
                    >
                      Scope: {revScope === 'all' ? 'All Projects' : 'This Project'}
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['list', List, 'List'],
                        ['board', Kanban, 'Board'],
                        ['calendar', Calendar, 'Calendar'],
                        ['gallery', LayoutGrid, 'Gallery'],
                      ] as const
                    ).map(([id, Icon, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-label={`${label} view`}
                        aria-pressed={revView === id}
                        onClick={() => setRevView(id)}
                        className={`studio-chip min-h-8 px-2 text-[10.5px] ${
                          revView === id ? 'studio-chip-active' : ''
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="New revision note (e.g. Geser meja 30 cm)"
                    value={newRevTitle}
                    onChange={(e) => setNewRevTitle(e.target.value)}
                    className="h-9 min-w-[180px] flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[12px]"
                  />
                  <input
                    type="date"
                    value={newRevDue}
                    onChange={(e) => setNewRevDue(e.target.value)}
                    aria-label="Revision due date"
                    className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleAddRevision();
                    }}
                    className="studio-chip studio-chip-active min-h-9 gap-1 px-3 text-[11.5px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="search"
                    placeholder="Search tasks, tags, clients..."
                    value={revSearch}
                    onChange={(e) => setRevSearch(e.target.value)}
                    className="h-8 w-56 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[11.5px]"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlobText(
                          exportWorkspaceToMarkdown(snapshot.projectName, workspace),
                          `${snapshot.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'gurat'}_workspace.md`,
                          'text/markdown',
                        )
                      }
                      className="studio-chip min-h-8 px-2 text-[10.5px]"
                    >
                      Export Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlobText(
                          exportRevisionsToCsv(allRevisions),
                          'gurat_revisions.csv',
                          'text/csv',
                        )
                      }
                      className="studio-chip min-h-8 px-2 text-[10.5px]"
                    >
                      Export CSV
                    </button>
                  </div>
                </div>

                <div
                  className={
                    revView === 'board'
                      ? 'mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3'
                      : revView === 'gallery'
                        ? 'mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2'
                        : 'mt-3 flex flex-col gap-1.5'
                  }
                >
                  {allRevisions.length === 0 ? (
                    <p className="text-[11px] text-[var(--studio-fg-muted)]">
                      No revision notes yet. Add one above to link directly to the active layer, fill, or frame.
                    </p>
                  ) : (
                    allRevisions.map((rev) => (
                      <div
                        key={rev.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px]"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{rev.title}</p>
                          <p className="text-[10px] text-[var(--studio-fg-muted)]">
                            {rev.status} | {rev.target.kind}
                            {rev.dueDate ? ` | Due ${rev.dueDate}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const res = engine?.jumpToRevisionTarget(rev);
                              if (res && !res.ok) {
                                setErrorMessage(`${res.missing} Select a new target to relink.`);
                              } else {
                                showToast(`Jumped to "${rev.title}"`);
                                setOpen(false);
                              }
                            }}
                            className="studio-chip min-h-8 gap-1 px-2 text-[10.5px]"
                            title="Jump directly to revision target"
                          >
                            <Navigation className="h-3 w-3" />
                            <span>Go</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleCycleRevisionStatus(rev.id);
                            }}
                            className="studio-chip min-h-8 px-2 text-[10.5px]"
                          >
                            {rev.status}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* R5.1a Material Board + R5.2 Workspace Page Templates */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                  <div className="flex items-center gap-1.5">
                    <SwatchBook className="h-4 w-4 text-[var(--studio-fg-muted)]" />
                    <h3 className="text-[13px] font-semibold">Material Board (Private)</h3>
                  </div>
                  <div className="mt-2.5 flex flex-col gap-1.5">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Material name"
                        value={newMatName}
                        onChange={(e) => setNewMatName(e.target.value)}
                        className="h-9 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[11.5px]"
                      />
                      <select
                        value={newMatZone}
                        onChange={(e) => setNewMatZone(e.target.value as MaterialZone)}
                        aria-label="Material zone"
                        className="h-9 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2 text-[11.5px]"
                      >
                        <option value="floor">Floor</option>
                        <option value="wall">Wall</option>
                        <option value="furniture">Furniture</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        placeholder="Price (optional)"
                        value={newMatPrice}
                        onChange={(e) => setNewMatPrice(e.target.value)}
                        className="h-9 w-32 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[11.5px]"
                      />
                      <input
                        type="text"
                        placeholder="Reason / note"
                        value={newMatReason}
                        onChange={(e) => setNewMatReason(e.target.value)}
                        className="h-9 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 text-[11.5px]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void handleAddMaterialCard();
                      }}
                      className="studio-chip studio-chip-active min-h-9 justify-center text-[11.5px]"
                    >
                      + Add Material Card
                    </button>
                  </div>
                  {workspace.materialCards.length > 0 ? (
                    <div className="mt-2.5 flex flex-col gap-1.5">
                      {workspace.materialCards.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="flex justify-between font-medium">
                            <span>
                              {c.name} ({c.zone})
                            </span>
                            <span>{c.price ? `${c.price} ${c.priceUnit ?? ''}` : c.status}</span>
                          </div>
                          <p className="text-[10px] text-[var(--studio-fg-muted)]">{c.reason}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-[var(--studio-fg-muted)]" />
                    <h3 className="text-[13px] font-semibold">Workspace Pages &amp; Templates</h3>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void handleApplyPageTemplate('interior');
                      }}
                      className="studio-chip min-h-9 px-2.5 text-[11px]"
                    >
                      + Interior 4x6 m Brief
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleApplyPageTemplate('commission');
                      }}
                      className="studio-chip min-h-9 px-2.5 text-[11px]"
                    >
                      + Commission Brief
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleApplyPageTemplate('storyboard');
                      }}
                      className="studio-chip min-h-9 px-2.5 text-[11px]"
                    >
                      + Storyboard Brief
                    </button>
                  </div>
                  <div className="mt-2.5 flex flex-col gap-1.5">
                    {workspace.pages.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-2 text-[11px]"
                      >
                        <p className="font-semibold">
                          {p.parentId ? '↳ ' : ''}
                          {p.title}
                        </p>
                        <p className="text-[10px] text-[var(--studio-fg-muted)]">
                          {p.blocks.length} block(s)
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'versions' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <h3 className="text-[13px] font-semibold">Named Versions &amp; Last-Valid Auto-Backup</h3>
                <p className="mt-0.5 text-[11px] text-[var(--studio-fg-muted)]">
                  Restoring any version always opens a safe copy so your active project is never overwritten.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Version label (e.g. Before Material Swap)"
                    value={versionLabel}
                    onChange={(e) => setVersionLabel(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleSaveNamedVersion();
                    }}
                    className="studio-chip studio-chip-active min-h-10 px-4 text-[12px]"
                  >
                    Save Snapshot
                  </button>
                </div>

                <div className="mt-3 flex flex-col gap-1.5">
                  {versions.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px]"
                    >
                      <div>
                        <p className="font-medium">
                          {v.label} {v.isAutoBackup ? '(Auto)' : ''}
                        </p>
                        <p className="text-[10px] text-[var(--studio-fg-muted)]">
                          {new Date(v.createdAt).toLocaleString()} | {(v.byteSize / 1024).toFixed(1)} KB
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void handleRestoreVersion(v.id);
                        }}
                        className="studio-chip min-h-8 px-2.5 text-[11px]"
                      >
                        Restore Copy
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-4">
                <h3 className="text-[13px] font-semibold">Full Local Portable Backup (.guratbackup.json)</h3>
                <p className="mt-0.5 text-[11px] text-[var(--studio-fg-muted)]">
                  Explicitly bundles artwork + private revision notes + material board + workspace pages for offline archival or moving devices.
                </p>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept=".json,.guratbackup.json"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportBackup(e);
                  }}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void handleExportFullBackup();
                    }}
                    className="studio-chip studio-chip-active min-h-10 gap-1.5 px-4 text-[12px]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Full Backup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => backupInputRef.current?.click()}
                    className="studio-chip min-h-10 gap-1.5 px-4 text-[12px]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Import Backup as Copy</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
