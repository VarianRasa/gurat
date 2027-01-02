import { brushRegistry } from '../brushes/BrushRegistry';
import { renderPanel, type ComicPanel } from '../comic/ComicDocument';
import type { GuratEngine } from '../core/GuratEngine';
import type { StudioId } from '../core/StudioController';
import type {
  BrushDimensionMode,
  BrushPreset,
  CameraProjection,
  CameraState,
  DefaultPlaneMode,
  GuratProject,
  MaterialMode,
  MirrorPlaneConfig,
  PatternType,
  RadialSymmetryConfig,
  StrokeMaterialConfig,
  Vec3,
} from '../core/types';
import { GuideManager } from '../guides/GuideManager';
import {
  executeHeadlessTool,
  type HeadlessProjectCallbacks,
} from './HeadlessProjectExecutor';
import { cloneProjectData, serializeHeadlessProject } from './projectValidation';
import { getToolSpec } from './toolCatalog';
import type {
  GuratAiToolName,
  GuratCommandExecutor,
  ToolCallResult,
  ToolDiffSummary,
  ToolErrorCode,
} from './types';
import { validateToolArgs } from './validators';

export type LiveProjectActions = HeadlessProjectCallbacks;

type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

interface ToolDefaults {
  brushId?: string;
  dimensionMode?: BrushDimensionMode;
  size?: number;
  color?: string;
  opacity?: number;
  materialMode?: MaterialMode;
  pattern?: PatternType;
}

function okResult(
  tool: GuratAiToolName,
  summary: string,
  data?: Record<string, unknown>,
  diff?: ToolDiffSummary,
  images?: Array<{ mimeType: ImageMimeType; base64: string; width?: number; height?: number }>,
): ToolCallResult {
  return {
    ok: true,
    tool,
    executionMode: 'live',
    summary,
    ...(data ? { data } : {}),
    ...(diff ? { diff } : {}),
    ...(images ? { images } : {}),
  };
}

function failResult(
  tool: GuratAiToolName,
  errorCode: ToolErrorCode,
  error: string,
): ToolCallResult {
  return {
    ok: false,
    tool,
    executionMode: 'live',
    summary: error,
    errorCode,
    error,
  };
}

function parseImageDataUrl(dataUrl: string): { mimeType: ImageMimeType; base64: string } | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase() as ImageMimeType,
    base64: match[2],
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function tryTranscodeToWebp(dataUrl: string, quality = 0.9): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    if (!probe.toDataURL('image/webp', quality).startsWith('data:image/webp;base64,')) {
      return dataUrl;
    }
  } catch {
    return dataUrl;
  }
  return await new Promise<string>((resolve) => {
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(dataUrl), 1500);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 1;
        canvas.height = img.naturalHeight || img.height || 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const encoded = canvas.toDataURL('image/webp', quality);
        if (encoded.startsWith('data:image/webp;base64,')) {
          finish(encoded);
          return;
        }
      } catch {
        // Fall back to original PNG data URL when WebP encoding is unavailable.
      }
      finish(dataUrl);
    };
    img.onerror = () => finish(dataUrl);
    img.src = dataUrl;
  });
}

function resolveComicPageIndex(
  comic: NonNullable<GuratProject['comic']>,
  pageId?: string,
): number {
  if (!pageId) return 0;
  const match = /^page-(\d+)$/i.exec(pageId.trim());
  if (match) {
    const idx = Number(match[1]) - 1;
    if (idx >= 0 && idx < comic.pages.length) return idx;
  }
  const numeric = Number(pageId);
  if (Number.isInteger(numeric) && numeric >= 0 && numeric < comic.pages.length) {
    return numeric;
  }
  return -1;
}

function findComicPanel(
  comic: NonNullable<GuratProject['comic']>,
  pageId?: string,
  panelId?: string,
): { pageIdx: number; itemIdx: number; panel: ComicPanel } | null {
  const searchPage = (pageIdx: number) => {
    const page = comic.pages[pageIdx];
    if (!page) return null;
    for (let i = 0; i < page.items.length; i++) {
      const item = page.items[i];
      if (item.kind !== 'Panel') continue;
      if (!panelId || item.id === panelId) {
        return { pageIdx, itemIdx: i, panel: item };
      }
    }
    return null;
  };

  if (pageId !== undefined) {
    const idx = resolveComicPageIndex(comic, pageId);
    if (idx < 0) return null;
    return searchPage(idx);
  }
  for (let p = 0; p < comic.pages.length; p++) {
    const found = searchPage(p);
    if (found) return found;
  }
  return null;
}

function mergeToolDefaults(target: ToolDefaults, stepArgs: Record<string, unknown>): void {
  if (typeof stepArgs.brushId === 'string') target.brushId = stepArgs.brushId;
  if (typeof stepArgs.dimensionMode === 'string') {
    target.dimensionMode = stepArgs.dimensionMode as BrushDimensionMode;
  }
  if (typeof stepArgs.size === 'number') target.size = stepArgs.size;
  if (typeof stepArgs.color === 'string') target.color = stepArgs.color;
  if (typeof stepArgs.opacity === 'number') target.opacity = stepArgs.opacity;
  if (typeof stepArgs.materialMode === 'string') {
    target.materialMode = stepArgs.materialMode as MaterialMode;
  }
  if (typeof stepArgs.pattern === 'string') {
    target.pattern = stepArgs.pattern as PatternType;
  }
}

function applyToolDefaults(
  tool: GuratAiToolName,
  args: Record<string, unknown>,
  defaults: ToolDefaults,
): Record<string, unknown> {
  if (tool === 'draw_strokes' && Array.isArray(args.strokes)) {
    return {
      ...args,
      strokes: (args.strokes as Record<string, unknown>[]).map((s) => ({
        ...(defaults.brushId && s.brushId === undefined ? { brushId: defaults.brushId } : {}),
        ...(defaults.dimensionMode && s.dimensionMode === undefined
          ? { dimensionMode: defaults.dimensionMode }
          : {}),
        ...(defaults.size !== undefined && s.size === undefined ? { size: defaults.size } : {}),
        ...(defaults.color && s.color === undefined ? { color: defaults.color } : {}),
        ...(defaults.opacity !== undefined && s.opacity === undefined
          ? { opacity: defaults.opacity }
          : {}),
        ...(defaults.materialMode && s.mode === undefined ? { mode: defaults.materialMode } : {}),
        ...(defaults.pattern && s.pattern === undefined ? { pattern: defaults.pattern } : {}),
        ...s,
      })),
    };
  }
  if (tool === 'draw_shapes' && Array.isArray(args.shapes)) {
    return {
      ...args,
      shapes: (args.shapes as Record<string, unknown>[]).map((s) => ({
        ...(defaults.brushId && s.brushId === undefined ? { brushId: defaults.brushId } : {}),
        ...(defaults.size !== undefined && s.size === undefined ? { size: defaults.size } : {}),
        ...(defaults.color && s.color === undefined ? { color: defaults.color } : {}),
        ...(defaults.opacity !== undefined && s.opacity === undefined
          ? { opacity: defaults.opacity }
          : {}),
        ...(defaults.materialMode && s.mode === undefined ? { mode: defaults.materialMode } : {}),
        ...s,
      })),
    };
  }
  if (tool === 'draw_vector_paths' && Array.isArray(args.paths)) {
    return {
      ...args,
      paths: (args.paths as Record<string, unknown>[]).map((p) => ({
        ...(defaults.brushId && p.brushId === undefined ? { brushId: defaults.brushId } : {}),
        ...(defaults.size !== undefined && p.size === undefined ? { size: defaults.size } : {}),
        ...(defaults.color && p.color === undefined ? { color: defaults.color } : {}),
        ...(defaults.opacity !== undefined && p.opacity === undefined
          ? { opacity: defaults.opacity }
          : {}),
        ...(defaults.materialMode && p.mode === undefined ? { mode: defaults.materialMode } : {}),
        ...p,
      })),
    };
  }
  return args;
}

function isLiveOnlyBatchStep(step: { tool: GuratAiToolName; args?: unknown }): boolean {
  const stepArgs =
    step.args && typeof step.args === 'object' ? (step.args as Record<string, unknown>) : {};
  if (step.tool === 'capture_viewport') return true;
  if (step.tool === 'manage_3d_guides') {
    return (
      stepArgs.action === 'loft' || stepArgs.action === 'revolve' || stepArgs.action === 'bend'
    );
  }
  if (step.tool === 'manage_comic' && stepArgs.action === 'render_panel') return true;
  if (step.tool === 'set_camera' && typeof stepArgs.projection === 'string') return true;
  if (step.tool === 'export_artwork') {
    return stepArgs.format !== 'gurat' && stepArgs.format !== 'svg';
  }
  return false;
}

function applyGuideSolverToDraft(
  draft: GuratProject,
  args: Record<string, unknown>,
  fallbackStrokeIds: string[],
): { ok: true; summary: string; data: Record<string, unknown>; diff: ToolDiffSummary } | { ok: false; errorCode: ToolErrorCode; error: string } {
  const action = args.action as 'loft' | 'revolve' | 'bend';
  const tempGuides = new GuideManager();
  try {
    tempGuides.hydrate({
      guides: draft.guides,
      activeGuideId: draft.activeGuideId,
      defaultPlaneMode: draft.defaultPlaneMode,
      guideLock: draft.guideLock,
      isolate: draft.isolateGuide,
    });

    if (action === 'loft') {
      const ids =
        Array.isArray(args.strokeIds) && args.strokeIds.length > 0
          ? (args.strokeIds as string[])
          : fallbackStrokeIds;
      const curves: Vec3[][] = [];
      for (const id of ids) {
        const stroke = draft.strokes.find((s) => s.id === id);
        if (!stroke || stroke.points.length < 2) continue;
        curves.push(stroke.points.map((pt) => [...pt.position] as Vec3));
      }
      if (curves.length < 2) {
        return {
          ok: false,
          errorCode: 'INVALID_ARGS',
          error: 'loft requires at least 2 valid strokes with 2 or more points.',
        };
      }
      const created = tempGuides.createLoftGuide(curves, 0.5, typeof args.name === 'string' ? args.name : undefined);
      if (!created) {
        return { ok: false, errorCode: 'EXECUTION_FAILED', error: 'Failed to create loft guide.' };
      }
      const serialized = tempGuides.serialize();
      draft.guides = serialized.guides;
      draft.activeGuideId = serialized.activeGuideId;
      draft.activeCanvasId = null;
      draft.updatedAt = Date.now();
      return {
        ok: true,
        summary: `Created loft guide "${created.name}".`,
        data: { guideId: created.id, guide: created },
        diff: { createdIds: [created.id] },
      };
    }

    if (action === 'revolve') {
      const ids =
        Array.isArray(args.strokeIds) && args.strokeIds.length > 0
          ? (args.strokeIds as string[])
          : fallbackStrokeIds;
      if (ids.length !== 1) {
        return {
          ok: false,
          errorCode: 'INVALID_ARGS',
          error: 'revolve requires exactly 1 strokeId.',
        };
      }
      const stroke = draft.strokes.find((s) => s.id === ids[0]);
      if (!stroke || stroke.points.length < 2) {
        return {
          ok: false,
          errorCode: 'NOT_FOUND',
          error: `Stroke "${ids[0]}" was not found or has fewer than 2 points.`,
        };
      }
      const profile = stroke.points.map((pt) => [...pt.position] as Vec3);
      const created = tempGuides.createRevolveGuide(
        profile,
        typeof args.name === 'string' ? args.name : undefined,
      );
      if (!created) {
        return { ok: false, errorCode: 'EXECUTION_FAILED', error: 'Failed to create revolve guide.' };
      }
      const serialized = tempGuides.serialize();
      draft.guides = serialized.guides;
      draft.activeGuideId = serialized.activeGuideId;
      draft.activeCanvasId = null;
      draft.updatedAt = Date.now();
      return {
        ok: true,
        summary: `Created revolve guide "${created.name}".`,
        data: { guideId: created.id, guide: created },
        diff: { createdIds: [created.id] },
      };
    }

    const guideId = typeof args.guideId === 'string' ? args.guideId : '';
    if (!guideId || !tempGuides.getGuide(guideId)) {
      return { ok: false, errorCode: 'NOT_FOUND', error: `Guide "${guideId}" not found.` };
    }
    const bendAngle = typeof args.bendAngle === 'number' ? args.bendAngle : Math.PI / 4;
    const bendAxis = args.bendAxis === 'y' ? 'y' : 'x';
    if (!tempGuides.bendGuide(guideId, bendAngle, bendAxis)) {
      return { ok: false, errorCode: 'EXECUTION_FAILED', error: `Failed to bend guide "${guideId}".` };
    }
    const serialized = tempGuides.serialize();
    draft.guides = serialized.guides;
    draft.updatedAt = Date.now();
    return {
      ok: true,
      summary: `Bent guide "${guideId}".`,
      data: { guideId, bendAngle, bendAxis },
      diff: { updatedIds: [guideId] },
    };
  } finally {
    tempGuides.dispose();
  }
}

export class LiveEngineExecutor implements GuratCommandExecutor {
  readonly mode = 'live' as const;

  constructor(
    private readonly engine: GuratEngine,
    private readonly projectActions?: LiveProjectActions,
  ) {}

  private getCurrentToolDefaults(): ToolDefaults {
    const snap = this.engine.getSnapshot();
    return {
      brushId: snap.brushId,
      dimensionMode: snap.brushDimensionMode,
      size: snap.brushSize,
      color: snap.material.color,
      opacity: snap.material.opacity,
      materialMode: snap.material.mode,
      pattern: snap.material.pattern,
    };
  }

  private getCommitLabel(tool: GuratAiToolName, args: Record<string, unknown>): string {
    if (tool === 'run_studio_batch' && typeof args.label === 'string' && args.label.trim().length > 0) {
      return args.label.trim();
    }
    return `AI: ${tool}`;
  }

  async execute(tool: GuratAiToolName, rawArgs: unknown): Promise<ToolCallResult> {
    const validation = validateToolArgs(tool, rawArgs);
    if (!validation.ok) {
      return failResult(tool, validation.errorCode, validation.error);
    }
    const args = validation.value;

    const spec = getToolSpec(tool);
    if (this.engine.isReadOnlyViewerMode()) {
      const blocksProjectWrite =
        tool === 'manage_projects' && args.action !== 'list_cloud';
      if (spec?.category === 'mutate' || blocksProjectWrite) {
        return failResult(
          tool,
          'READ_ONLY_VIEWER',
          'Read-only viewer mode is active. Sign in with edit access to modify this scene.',
        );
      }
    }

    const readPushCount = (): number | undefined => {
      const fn = (this.engine as { getHistoryPushCount?: () => number }).getHistoryPushCount;
      return typeof fn === 'function' ? fn.call(this.engine) : undefined;
    };
    const pushesBefore = readPushCount();

    const attachUndoSteps = (result: ToolCallResult): ToolCallResult => {
      if (tool === 'undo_redo') {
        return { ...result, undoStepsPushed: 0 };
      }
      const pushesAfter = readPushCount();
      if (pushesBefore !== undefined && pushesAfter !== undefined) {
        return { ...result, undoStepsPushed: Math.max(0, pushesAfter - pushesBefore) };
      }
      return result;
    };

    try {
      let result: ToolCallResult;
      switch (tool) {
        case 'capture_viewport':
          result = await this.executeCaptureViewport(args);
          break;
        case 'list_brushes':
          result = this.executeListBrushes(args);
          break;
        case 'configure_tool':
          result = this.executeConfigureTool(args);
          break;
        case 'undo_redo':
          result = this.executeUndoRedo(args);
          break;
        case 'export_artwork':
          result = await this.executeExportArtwork(args);
          break;
        case 'manage_projects':
          result = await this.executeManageProjects(args);
          break;
        case 'manage_3d_guides':
          if (args.action === 'loft' || args.action === 'revolve' || args.action === 'bend') {
            result = this.executeNativeGuideSolver(args);
          } else {
            result = await this.executeCompositeHeadlessTool(tool, args);
          }
          break;
        case 'manage_comic':
          if (args.action === 'render_panel') {
            result = this.executeRenderComicPanel(args);
          } else {
            result = await this.executeCompositeHeadlessTool(tool, args);
          }
          break;
        case 'set_camera':
          result = await this.executeSetCamera(args);
          break;
        case 'fit_camera':
          result = await this.executeFitCamera(args);
          break;
        case 'run_studio_batch':
          result = await this.executeBatch(args);
          break;
        default:
          result = await this.executeCompositeHeadlessTool(tool, args);
          break;
      }
      return attachUndoSteps(result);
    } catch (err) {
      return attachUndoSteps(
        failResult(
          tool,
          'EXECUTION_FAILED',
          err instanceof Error ? err.message : 'Live tool execution failed.',
        ),
      );
    }
  }

  private async executeCaptureViewport(args: Record<string, unknown>): Promise<ToolCallResult> {
    const requestedMime = (args.mimeType as ImageMimeType | undefined) ?? 'image/png';
    const format: 'png' | 'jpeg' | 'webp' =
      requestedMime === 'image/jpeg'
        ? 'jpeg'
        : requestedMime === 'image/webp'
          ? 'webp'
          : 'png';
    const maxWidth = Math.min(1024, Math.max(1, Math.round((args.maxWidth as number | undefined) ?? 1024)));
    const cameraOverride = args.cameraOverride as Partial<CameraState> | undefined;

    const captured = this.engine.captureViewportForAi({
      maxWidth,
      format,
      cameraOverride,
    });
    const finalDataUrl =
      requestedMime === 'image/webp' && captured.mimeType !== 'image/webp'
        ? await tryTranscodeToWebp(captured.dataUrl)
        : captured.dataUrl;
    const parsed = parseImageDataUrl(finalDataUrl);
    if (!parsed) {
      return failResult(
        'capture_viewport',
        'EXECUTION_FAILED',
        'Viewport capture returned an invalid image payload.',
      );
    }
    return okResult(
      'capture_viewport',
      `Captured ${parsed.mimeType} viewport image.`,
      { mimeType: parsed.mimeType, maxWidth },
      undefined,
      [{ mimeType: parsed.mimeType, base64: parsed.base64 }],
    );
  }

  private executeListBrushes(args: Record<string, unknown>): ToolCallResult {
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const category = args.category as string | undefined;
    const packId = args.packId as string | undefined;
    const builder = args.builder as string | undefined;
    const shaderFx = args.shaderFx as string | undefined;
    const limit = (args.limit as number | undefined) ?? 50;

    const project = this.engine.serializeProject();
    const byId = new Map<string, BrushPreset>();
    for (const b of project.customBrushes ?? []) byId.set(b.id, b);
    for (const b of brushRegistry.getProjectBrushes()) byId.set(b.id, b);
    for (const b of brushRegistry.getUserBrushes()) byId.set(b.id, b);
    for (const b of brushRegistry.getBuiltInBrushes()) {
      if (!byId.has(b.id)) byId.set(b.id, b);
    }

    const filtered = Array.from(byId.values()).filter((b) => {
      if (category && b.category !== category) return false;
      if (packId && b.packId !== packId) return false;
      if (builder && b.builder !== builder) return false;
      if (shaderFx && (b.shaderFx ?? 'none') !== shaderFx) return false;
      if (query) {
        const hay =
          `${b.id} ${b.name} ${b.category} ${b.packId ?? ''} ${b.tags?.join(' ') ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const brushes = filtered.slice(0, limit).map((b) => ({
      id: b.id,
      name: b.name,
      category: b.category,
      packId: b.packId ?? null,
      builder: b.builder,
      grainTextureId: b.grainTextureId,
      defaultMaterialMode: b.defaultMaterialMode,
      defaultSize: b.defaultSize,
      defaultOpacity: b.defaultOpacity,
      shaderFx: b.shaderFx ?? 'none',
      isBuiltIn: b.isBuiltIn ?? false,
    }));

    return okResult(
      'list_brushes',
      `Found ${filtered.length} matching brush(es); returning ${brushes.length}.`,
      { total: filtered.length, brushes },
    );
  }

  private executeConfigureTool(args: Record<string, unknown>): ToolCallResult {
    if (typeof args.studio === 'string') {
      this.engine.switchStudio(args.studio as StudioId);
    }
    if (typeof args.brushId === 'string') {
      this.engine.setBrush(args.brushId);
    }
    if (typeof args.dimensionMode === 'string') {
      this.engine.setBrushDimensionMode(args.dimensionMode as BrushDimensionMode);
    }
    if (typeof args.size === 'number') {
      this.engine.setBrushSize(args.size);
    }
    if (typeof args.opacity === 'number') {
      this.engine.setBrushOpacity(args.opacity);
    }
    const matPatch: Partial<StrokeMaterialConfig> = {};
    if (typeof args.color === 'string') matPatch.color = args.color;
    if (typeof args.opacity === 'number') matPatch.opacity = args.opacity;
    if (typeof args.materialMode === 'string') {
      matPatch.mode = args.materialMode as MaterialMode;
    }
    if (typeof args.pattern === 'string') {
      matPatch.pattern = args.pattern as PatternType;
    }
    if (Object.keys(matPatch).length > 0) {
      this.engine.setMaterialConfig(matPatch);
    }
    if (typeof args.defaultPlaneMode === 'string') {
      this.engine.setDefaultPlaneMode(args.defaultPlaneMode as DefaultPlaneMode);
    }
    if (args.mirror && typeof args.mirror === 'object') {
      this.engine.setMirror(args.mirror as Partial<MirrorPlaneConfig>);
    }
    if (args.radialSymmetry && typeof args.radialSymmetry === 'object') {
      this.engine.setRadialSymmetry(args.radialSymmetry as Partial<RadialSymmetryConfig>);
    }

    const snap = this.engine.getSnapshot();
    return okResult('configure_tool', 'Updated live tool settings.', {
      activeStudio: snap.activeStudio,
      brushId: snap.brushId,
      brushDimensionMode: snap.brushDimensionMode,
      brushSize: snap.brushSize,
      brushOpacity: snap.brushOpacity,
      material: snap.material,
      defaultPlaneMode: snap.defaultPlaneMode,
      mirror: snap.mirror,
      radialSymmetry: snap.radialSymmetry,
    });
  }

  private executeUndoRedo(args: Record<string, unknown>): ToolCallResult {
    const direction = args.direction as 'undo' | 'redo';
    const steps = (args.steps as number | undefined) ?? 1;
    let moved = 0;

    for (let i = 0; i < steps; i++) {
      const snap = this.engine.getSnapshot();
      const available = direction === 'undo' ? snap.canUndo : snap.canRedo;
      if (!available) break;
      if (direction === 'undo') {
        this.engine.undo();
      } else {
        this.engine.redo();
      }
      moved++;
    }

    if (moved === 0) {
      return failResult('undo_redo', 'NOT_FOUND', `Nothing to ${direction}.`);
    }
    return okResult('undo_redo', `Performed ${direction} for ${moved} step(s).`, {
      direction,
      steps: moved,
    });
  }

  private executeNativeGuideSolver(args: Record<string, unknown>): ToolCallResult {
    const action = args.action as 'loft' | 'revolve' | 'bend';
    const snap = this.engine.getSnapshot();

    if (action === 'loft') {
      const ids =
        Array.isArray(args.strokeIds) && args.strokeIds.length > 0
          ? (args.strokeIds as string[])
          : snap.selectedStrokeIds;
      if (ids.length < 2) {
        return failResult(
          'manage_3d_guides',
          'INVALID_ARGS',
          'loft requires at least 2 strokeIds or 2 selected strokes.',
        );
      }
      const prevGuideIds = new Set(snap.guides.map((g) => g.id));
      const prevSelection = this.engine.selectStrokesByIds(ids);
      const created = this.engine.createLoftFromSelectedStrokes();
      if (!created) {
        this.engine.selectStrokesByIds(prevSelection);
        return failResult(
          'manage_3d_guides',
          'EXECUTION_FAILED',
          'Loft guide creation failed. Ensure at least 2 strokes have 2 or more points.',
        );
      }
      const newGuide = this.engine.getSnapshot().guides.find((g) => !prevGuideIds.has(g.id));
      return okResult(
        'manage_3d_guides',
        'Created loft guide from strokes.',
        { guideId: newGuide?.id ?? null, guide: newGuide ?? null },
        newGuide ? { createdIds: [newGuide.id] } : undefined,
      );
    }

    if (action === 'revolve') {
      const ids =
        Array.isArray(args.strokeIds) && args.strokeIds.length > 0
          ? (args.strokeIds as string[])
          : snap.selectedStrokeIds;
      if (ids.length !== 1) {
        return failResult(
          'manage_3d_guides',
          'INVALID_ARGS',
          'revolve requires exactly 1 strokeId or 1 selected stroke.',
        );
      }
      const prevGuideIds = new Set(snap.guides.map((g) => g.id));
      const prevSelection = this.engine.selectStrokesByIds(ids);
      const created = this.engine.revolveSelectedStroke();
      if (!created) {
        this.engine.selectStrokesByIds(prevSelection);
        return failResult(
          'manage_3d_guides',
          'EXECUTION_FAILED',
          'Revolve guide creation failed. Ensure the stroke has 2 or more points.',
        );
      }
      const newGuide = this.engine.getSnapshot().guides.find((g) => !prevGuideIds.has(g.id));
      return okResult(
        'manage_3d_guides',
        'Created revolve guide from stroke.',
        { guideId: newGuide?.id ?? null, guide: newGuide ?? null },
        newGuide ? { createdIds: [newGuide.id] } : undefined,
      );
    }

    const guideId = typeof args.guideId === 'string' ? args.guideId : '';
    if (!guideId || !snap.guides.some((g) => g.id === guideId)) {
      return failResult('manage_3d_guides', 'NOT_FOUND', `Guide "${guideId}" not found.`);
    }
    const bendAngle = typeof args.bendAngle === 'number' ? args.bendAngle : Math.PI / 4;
    const bendAxis = args.bendAxis === 'y' ? 'y' : 'x';
    this.engine.bendGuide(guideId, bendAngle, bendAxis);
    return okResult(
      'manage_3d_guides',
      `Bent guide "${guideId}".`,
      { guideId, bendAngle, bendAxis },
      { updatedIds: [guideId] },
    );
  }

  private executeRenderComicPanel(args: Record<string, unknown>): ToolCallResult {
    const before = cloneProjectData(this.engine.serializeProject());
    const draft = cloneProjectData(before);
    if (!draft.comic) {
      return failResult('manage_comic', 'NOT_FOUND', 'No comic document exists on this project.');
    }
    const found = findComicPanel(
      draft.comic,
      args.pageId as string | undefined,
      args.panelId as string | undefined,
    );
    if (!found) {
      return failResult(
        'manage_comic',
        'NOT_FOUND',
        `Comic panel "${String(args.panelId ?? '')}" not found.`,
      );
    }

    const snap = this.engine.getSnapshot();
    const restorePanel: ComicPanel = {
      ...found.panel,
      frame: snap.animation.currentFrame,
      camera: { ...before.camera, target: [...before.camera.target] },
      projection: snap.cameraProjection,
    };
    const rendered = renderPanel(
      this.engine,
      found.panel,
      restorePanel,
      snap.animation.frameCount,
      false,
    );
    draft.comic.pages[found.pageIdx].items[found.itemIdx] = rendered;
    draft.schemaVersion = 5;
    draft.updatedAt = Date.now();

    if (!this.engine.commitCompositeSnapshot('AI: Render Comic Panel', before, draft)) {
      return failResult('manage_comic', 'READ_ONLY_VIEWER', 'Unable to commit comic panel render.');
    }
    return okResult(
      'manage_comic',
      `Rendered comic panel "${rendered.id}".`,
      { panelId: rendered.id, pageId: `page-${found.pageIdx + 1}`, missing: rendered.missing },
      { updatedIds: [rendered.id] },
    );
  }

  private async executeExportArtwork(args: Record<string, unknown>): Promise<ToolCallResult> {
    const format = args.format as string;
    const width = args.width as number | undefined;
    const height = args.height as number | undefined;
    const transparent = Boolean(args.transparent);
    const quality = (args.quality as number | undefined) ?? 0.9;

    switch (format) {
      case 'gurat': {
        const serialized = serializeHeadlessProject(this.engine.serializeProject());
        if (!serialized.ok) {
          return failResult('export_artwork', 'PROJECT_TOO_LARGE_FOR_HEADLESS', serialized.error);
        }
        return okResult(
          'export_artwork',
          `Exported .gurat JSON (${serialized.byteLength} bytes).`,
          {
            format: 'gurat',
            mimeType: 'application/json',
            byteLength: serialized.byteLength,
            content: serialized.json,
          },
        );
      }

      case 'svg': {
        const exported = this.engine.exportProjectToSvg({
          width,
          height,
          transparentBackground: transparent,
        });
        return okResult('export_artwork', `Exported SVG (${exported.fileName}).`, {
          format: 'svg',
          mimeType: 'image/svg+xml',
          fileName: exported.fileName,
          content: exported.svgText,
        });
      }

      case 'png':
      case 'jpeg':
      case 'webp': {
        const exportFormat: 'png' | 'jpeg' = format === 'jpeg' ? 'jpeg' : 'png';
        const rawDataUrl = this.engine.exportImage({
          format: exportFormat,
          scale: 1,
          transparentBackground: transparent && format !== 'jpeg',
          maxWidth: width,
        });
        const finalDataUrl =
          format === 'webp' ? await tryTranscodeToWebp(rawDataUrl, quality) : rawDataUrl;
        const parsed = parseImageDataUrl(finalDataUrl);
        if (!parsed) {
          return failResult(
            'export_artwork',
            'EXECUTION_FAILED',
            `Export for format "${format}" returned an invalid image data URL.`,
          );
        }
        return okResult(
          'export_artwork',
          `Exported ${parsed.mimeType} image.`,
          {
            format,
            mimeType: parsed.mimeType,
            dataUrl: finalDataUrl,
            base64: parsed.base64,
          },
          undefined,
          [{ mimeType: parsed.mimeType, base64: parsed.base64 }],
        );
      }

      case 'obj': {
        const content = this.engine.exportOBJ();
        return okResult('export_artwork', `Exported OBJ (${content.length} chars).`, {
          format: 'obj',
          mimeType: 'text/plain',
          content,
          byteLength: new TextEncoder().encode(content).byteLength,
        });
      }

      case 'glb': {
        const buffer = await this.engine.exportGLB();
        const bytes = new Uint8Array(buffer);
        return okResult('export_artwork', `Exported GLB (${bytes.byteLength} bytes).`, {
          format: 'glb',
          mimeType: 'model/gltf-binary',
          base64: bytesToBase64(bytes),
          byteLength: bytes.byteLength,
        });
      }

      case 'ora': {
        const exported = await this.engine.exportProjectToOra({ width, height });
        return okResult('export_artwork', `Exported ORA (${exported.fileName}).`, {
          format: 'ora',
          mimeType: 'image/openraster',
          fileName: exported.fileName,
          layerCount: exported.layerCount,
          base64: bytesToBase64(exported.bytes),
          byteLength: exported.bytes.byteLength,
        });
      }

      default:
        return failResult('export_artwork', 'INVALID_ARGS', `Unsupported export format "${format}".`);
    }
  }

  private async executeManageProjects(args: Record<string, unknown>): Promise<ToolCallResult> {
    const before = cloneProjectData(this.engine.serializeProject());
    const out = await executeHeadlessTool(before, 'manage_projects', args, {
      mode: 'live',
      projectCallbacks: this.projectActions,
    });
    if (!out.result.ok) {
      return out.result;
    }
    if (out.changed) {
      if (args.action === 'rename') {
        this.engine.setProjectMeta(out.project.id, out.project.name);
      } else if (args.action === 'create' || args.action === 'open') {
        this.engine.hydrateProject(out.project);
      }
    }
    return out.result;
  }

  private async executeSetCamera(args: Record<string, unknown>): Promise<ToolCallResult> {
    const before = cloneProjectData(this.engine.serializeProject());
    const out = await executeHeadlessTool(before, 'set_camera', args, { mode: 'live' });
    if (!out.result.ok) {
      return out.result;
    }
    if (out.changed) {
      const committed = this.engine.commitCompositeSnapshot('AI: Set Camera', before, out.project);
      if (!committed) {
        return failResult('set_camera', 'READ_ONLY_VIEWER', 'Unable to commit camera update.');
      }
    }
    if (typeof args.projection === 'string') {
      this.engine.setCameraProjection(args.projection as CameraProjection);
    }
    return out.result;
  }

  private async executeFitCamera(args: Record<string, unknown>): Promise<ToolCallResult> {
    const before = cloneProjectData(this.engine.serializeProject());
    const out = await executeHeadlessTool(before, 'fit_camera', args, { mode: 'live' });
    if (!out.result.ok) {
      return out.result;
    }
    if (out.changed) {
      const committed = this.engine.commitCompositeSnapshot('AI: Fit Camera', before, out.project);
      if (!committed) {
        return failResult('fit_camera', 'READ_ONLY_VIEWER', 'Unable to commit camera update.');
      }
    }
    if (typeof args.projection === 'string') {
      this.engine.setCameraProjection(args.projection as CameraProjection);
    }
    return out.result;
  }

  async frameSceneSilently(view: 'iso' | 'hero' | 'keep' = 'hero', padding = 1.35): Promise<void> {
    const current = cloneProjectData(this.engine.serializeProject());
    const out = await executeHeadlessTool(current, 'fit_camera', { view, padding }, { mode: 'live' });
    if (!out.result.ok || !out.changed) return;
    const setCam = (this.engine as { setCameraStatePreservingHistory?: (cam: CameraState) => void })
      .setCameraStatePreservingHistory;
    if (typeof setCam === 'function') {
      setCam.call(this.engine, out.project.camera);
    }
  }

  private async executeCompositeHeadlessTool(
    tool: GuratAiToolName,
    args: Record<string, unknown>,
  ): Promise<ToolCallResult> {
    const before = cloneProjectData(this.engine.serializeProject());
    const effectiveArgs = applyToolDefaults(tool, args, this.getCurrentToolDefaults());
    const out = await executeHeadlessTool(before, tool, effectiveArgs, { mode: 'live' });
    if (!out.result.ok) {
      return out.result;
    }
    if (out.changed) {
      const committed = this.engine.commitCompositeSnapshot(
        this.getCommitLabel(tool, args),
        before,
        out.project,
      );
      if (!committed) {
        return failResult(tool, 'READ_ONLY_VIEWER', 'Unable to commit live scene update.');
      }
    }
    return out.result;
  }

  private async executeBatch(args: Record<string, unknown>): Promise<ToolCallResult> {
    const steps = args.steps as Array<{ tool: GuratAiToolName; args?: unknown }>;
    const label = this.getCommitLabel('run_studio_batch', args);
    const hasLiveStep = steps.some(isLiveOnlyBatchStep);

    if (!hasLiveStep) {
      const before = cloneProjectData(this.engine.serializeProject());
      const localDefaults = this.getCurrentToolDefaults();
      const enrichedSteps = steps.map((step) => {
        if (!step.args || typeof step.args !== 'object') {
          return step;
        }
        const stepArgs = step.args as Record<string, unknown>;
        if (step.tool === 'configure_tool') {
          mergeToolDefaults(localDefaults, stepArgs);
          return step;
        }
        return {
          ...step,
          args: applyToolDefaults(step.tool, stepArgs, localDefaults),
        };
      });
      const out = await executeHeadlessTool(
        before,
        'run_studio_batch',
        { ...args, steps: enrichedSteps },
        { mode: 'live' },
      );
      if (!out.result.ok) {
        return out.result;
      }
      if (out.changed) {
        const committed = this.engine.commitCompositeSnapshot(label, before, out.project);
        if (!committed) {
          return failResult('run_studio_batch', 'READ_ONLY_VIEWER', 'Unable to commit batch update.');
        }
      }
      return out.result;
    }

    const before = cloneProjectData(this.engine.serializeProject());
    let draft = cloneProjectData(before);
    const snap = this.engine.getSnapshot();
    const localDefaults: ToolDefaults = this.getCurrentToolDefaults();
    let pendingProjection: CameraProjection | null = null;
    let appliedDraftToEngine = false;
    let anyChanged = false;
    const stepSummaries: string[] = [];
    const createdIds: string[] = [];
    const updatedIds: string[] = [];
    const deletedIds: string[] = [];

    const rollbackIfNeeded = () => {
      if (appliedDraftToEngine) {
        this.engine.replaceProjectStatePreservingHistory(before, { silent: true });
        appliedDraftToEngine = false;
      }
    };

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.tool === 'manage_projects' || step.tool === 'undo_redo') {
        rollbackIfNeeded();
        return failResult(
          'run_studio_batch',
          'INVALID_ARGS',
          `Batch step ${i} (${step.tool}) is not allowed inside run_studio_batch.`,
        );
      }

      const stepCheck = validateToolArgs(step.tool, step.args ?? {});
      if (!stepCheck.ok) {
        rollbackIfNeeded();
        return failResult(
          'run_studio_batch',
          stepCheck.errorCode,
          `Batch rolled back at step ${i} (${step.tool}): ${stepCheck.error}`,
        );
      }
      const stepArgs = stepCheck.value;

      if (step.tool === 'configure_tool') {
        mergeToolDefaults(localDefaults, stepArgs);
        const out = await executeHeadlessTool(draft, step.tool, stepArgs, { mode: 'live' });
        if (!out.result.ok) {
          rollbackIfNeeded();
          return failResult(
            'run_studio_batch',
            out.result.errorCode ?? 'EXECUTION_FAILED',
            `Batch rolled back at step ${i} (${step.tool}): ${out.result.error ?? out.result.summary}`,
          );
        }
        draft = out.project;
        if (out.changed) anyChanged = true;
        stepSummaries.push(out.result.summary);
        continue;
      }

      if (
        step.tool === 'manage_3d_guides' &&
        (stepArgs.action === 'loft' || stepArgs.action === 'revolve' || stepArgs.action === 'bend')
      ) {
        const solverRes = applyGuideSolverToDraft(draft, stepArgs, snap.selectedStrokeIds);
        if (!solverRes.ok) {
          rollbackIfNeeded();
          return failResult(
            'run_studio_batch',
            solverRes.errorCode,
            `Batch rolled back at step ${i} (${step.tool}): ${solverRes.error}`,
          );
        }
        anyChanged = true;
        stepSummaries.push(solverRes.summary);
        if (solverRes.diff.createdIds) createdIds.push(...solverRes.diff.createdIds);
        if (solverRes.diff.updatedIds) updatedIds.push(...solverRes.diff.updatedIds);
        continue;
      }

      if (step.tool === 'manage_comic' && stepArgs.action === 'render_panel') {
        if (!draft.comic) {
          rollbackIfNeeded();
          return failResult(
            'run_studio_batch',
            'NOT_FOUND',
            `Batch rolled back at step ${i} (manage_comic): No comic document exists.`,
          );
        }
        const found = findComicPanel(
          draft.comic,
          stepArgs.pageId as string | undefined,
          stepArgs.panelId as string | undefined,
        );
        if (!found) {
          rollbackIfNeeded();
          return failResult(
            'run_studio_batch',
            'NOT_FOUND',
            `Batch rolled back at step ${i} (manage_comic): Comic panel not found.`,
          );
        }
        this.engine.replaceProjectStatePreservingHistory(draft, { silent: true });
        appliedDraftToEngine = true;
        const restorePanel: ComicPanel = {
          ...found.panel,
          frame: snap.animation.currentFrame,
          camera: { ...before.camera, target: [...before.camera.target] },
          projection: snap.cameraProjection,
        };
        let rendered: ComicPanel;
        try {
          rendered = renderPanel(
            this.engine,
            found.panel,
            restorePanel,
            snap.animation.frameCount,
            false,
          );
        } catch (err) {
          rollbackIfNeeded();
          return failResult(
            'run_studio_batch',
            'EXECUTION_FAILED',
            `Batch rolled back at step ${i} (manage_comic): ${err instanceof Error ? err.message : 'Panel render failed.'}`,
          );
        }
        draft.comic.pages[found.pageIdx].items[found.itemIdx] = rendered;
        draft.schemaVersion = 5;
        draft.updatedAt = Date.now();
        anyChanged = true;
        stepSummaries.push(`Rendered comic panel "${rendered.id}".`);
        updatedIds.push(rendered.id);
        continue;
      }

      if (step.tool === 'capture_viewport' || step.tool === 'export_artwork') {
        rollbackIfNeeded();
        return failResult(
          'run_studio_batch',
          'INVALID_ARGS',
          `Batch step ${i} (${step.tool}) is read/export-only and should be called outside a mutating live batch.`,
        );
      }

      const effectiveStepArgs = applyToolDefaults(step.tool, stepArgs, localDefaults);
      const out = await executeHeadlessTool(draft, step.tool, effectiveStepArgs, { mode: 'live' });
      if (!out.result.ok) {
        rollbackIfNeeded();
        return failResult(
          'run_studio_batch',
          out.result.errorCode ?? 'EXECUTION_FAILED',
          `Batch rolled back at step ${i} (${step.tool}): ${out.result.error ?? out.result.summary}`,
        );
      }
      draft = out.project;
      if (
        (step.tool === 'set_camera' || step.tool === 'fit_camera') &&
        typeof stepArgs.projection === 'string'
      ) {
        pendingProjection = stepArgs.projection as CameraProjection;
      }
      if (out.changed) anyChanged = true;
      stepSummaries.push(out.result.summary);
      if (out.result.diff?.createdIds) createdIds.push(...out.result.diff.createdIds);
      if (out.result.diff?.updatedIds) updatedIds.push(...out.result.diff.updatedIds);
      if (out.result.diff?.deletedIds) deletedIds.push(...out.result.diff.deletedIds);
    }

    if (anyChanged) {
      rollbackIfNeeded();
      const committed = this.engine.commitCompositeSnapshot(label, before, draft);
      if (!committed) {
        return failResult('run_studio_batch', 'READ_ONLY_VIEWER', 'Unable to commit batch update.');
      }
    } else {
      rollbackIfNeeded();
    }

    if (pendingProjection) {
      this.engine.setCameraProjection(pendingProjection);
    }

    return okResult(
      'run_studio_batch',
      `${label}: executed ${steps.length} step(s).`,
      { stepCount: steps.length, stepSummaries },
      { createdIds, updatedIds, deletedIds },
    );
  }
}
