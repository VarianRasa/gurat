import type { GuratProject } from '../engine/core/types';
import { serializeGuratProject } from './GuratSerializer';

/** Must match functions/api/_lib/security.ts MAX_ARTWORK_PROJECT_BYTES (10 MiB). */
export const MAX_PUBLIC_ARTWORK_BYTES = 10 * 1024 * 1024;

export interface PublicProjectionOptions {
  stripLockedBrushes: boolean;
  includeReferenceGuides?: boolean;
  includeReferenceSwatches?: boolean;
  includeAudioTracks?: boolean;
  includeHiddenLayers?: boolean;
}

export interface PublicProjectionSummary {
  project: GuratProject;
  serializedJson: string;
  byteLength: number;
  maxBytes: number;
  withinByteLimit: boolean;
  strippedReferenceGuides: number;
  strippedReferenceSwatches: number;
  strippedAudioTracks: number;
  strippedHiddenLayers: number;
  strippedLockedBrushes: number;
  warnings: string[];
}

const textEncoder = new TextEncoder();

export function utf8ByteSize(text: string): number {
  return textEncoder.encode(text).length;
}

/**
 * Explicit allowlist projection from a local GuratProject into a safe public artwork copy.
 * Guarantees private workspace data (revisions, briefs, clients, material cards, versions)
 * can NEVER leak into public community JSON or exports.
 */
export function buildPublicArtworkProjection(
  source: GuratProject,
  options: PublicProjectionOptions,
): PublicProjectionSummary {
  const includeRefGuides = options.includeReferenceGuides === true;
  const includeRefSwatches = options.includeReferenceSwatches === true;
  const includeAudio = options.includeAudioTracks === true;
  const includeHiddenLayers = options.includeHiddenLayers === true;

  let strippedReferenceGuides = 0;
  const guides = source.guides.filter((g) => {
    if (g.type === 'reference-image' && !includeRefGuides) {
      strippedReferenceGuides += 1;
      return false;
    }
    return true;
  });

  let strippedHiddenLayers = 0;
  const hiddenLayerKeys = new Set<string>();
  const canvases = (source.canvases ?? []).map((canvas) => {
    const keptLayers = canvas.layers.filter((layer) => {
      if (!layer.visible && !includeHiddenLayers) {
        strippedHiddenLayers += 1;
        hiddenLayerKeys.add(`${canvas.id}:${layer.id}`);
        return false;
      }
      return true;
    });
    const safeLayers = keptLayers.length > 0 ? keptLayers : canvas.layers.slice(0, 1);
    const activeLayerId = safeLayers.some((l) => l.id === canvas.activeLayerId)
      ? canvas.activeLayerId
      : safeLayers[0]?.id ?? canvas.activeLayerId;
    return {
      ...canvas,
      layers: safeLayers,
      activeLayerId,
    };
  });

  const strokes = source.strokes.filter((s) => {
    if (s.canvasId && s.canvasLayerId && hiddenLayerKeys.has(`${s.canvasId}:${s.canvasLayerId}`)) {
      return false;
    }
    return true;
  });

  const fills = (source.fills ?? []).filter((f) => {
    if (f.canvasId && f.canvasLayerId && hiddenLayerKeys.has(`${f.canvasId}:${f.canvasLayerId}`)) {
      return false;
    }
    return true;
  });

  let strippedAudioTracks = 0;
  let animation = source.animation;
  if (animation && Array.isArray(animation.audioTracks) && animation.audioTracks.length > 0 && !includeAudio) {
    strippedAudioTracks = animation.audioTracks.length;
    animation = {
      ...animation,
      audioTracks: [],
    };
  }

  let strippedLockedBrushes = 0;
  const customBrushes = (source.customBrushes ?? []).filter((b) => {
    if (options.stripLockedBrushes && b.lockedSource === true) {
      strippedLockedBrushes += 1;
      return false;
    }
    return true;
  });

  const rawSwatches = source.referenceSwatches ?? [];
  const referenceSwatches = includeRefSwatches ? rawSwatches.map((s) => ({ ...s })) : [];
  const strippedReferenceSwatches = includeRefSwatches ? 0 : rawSwatches.length;

  const activeGuideId =
    source.activeGuideId && guides.some((g) => g.id === source.activeGuideId)
      ? source.activeGuideId
      : null;

  // Strict allowlist of public artwork fields ONLY
  const publicProject: GuratProject = {
    schemaVersion: source.schemaVersion,
    app: 'gurat',
    id: source.id,
    name: source.name,
    updatedAt: source.updatedAt,
    activeGroupId: source.activeGroupId,
    activeGuideId,
    activeCanvasId: source.activeCanvasId,
    defaultPlaneMode: source.defaultPlaneMode,
    guideLock: source.guideLock,
    isolateGuide: source.isolateGuide,
    camera: source.camera,
    environment: source.environment,
    mirror: source.mirror,
    ...(source.radialSymmetry ? { radialSymmetry: source.radialSymmetry } : {}),
    ...(animation ? { animation } : {}),
    groups: source.groups,
    guides,
    canvases,
    fills,
    bookmarks: source.bookmarks,
    lights: source.lights,
    strokes,
    ...(customBrushes.length > 0 ? { customBrushes } : {}),
    ...(referenceSwatches.length > 0 ? { referenceSwatches } : {}),
    ...(source.measurement ? { measurement: source.measurement } : {}),
    ...(source.annotations && source.annotations.length > 0 ? { annotations: source.annotations } : {}),
    ...(source.drawingGuides ? { drawingGuides: source.drawingGuides } : {}),
    ...(source.stencils && source.stencils.length > 0 ? { stencils: source.stencils } : {}),
    ...(source.volumes && source.volumes.length > 0 ? { volumes: source.volumes } : {}),
    ...(source.assetDefinitions && source.assetDefinitions.length > 0
      ? { assetDefinitions: source.assetDefinitions }
      : {}),
    ...(source.assetInstances && source.assetInstances.length > 0
      ? { assetInstances: source.assetInstances }
      : {}),
    ...(source.storyboardShots && source.storyboardShots.length > 0
      ? { storyboardShots: source.storyboardShots }
      : {}),
    ...(source.audioMarkers && source.audioMarkers.length > 0
      ? { audioMarkers: source.audioMarkers }
      : {}),
  };

  const serializedJson = serializeGuratProject(publicProject);
  const byteLength = utf8ByteSize(serializedJson);
  const withinByteLimit = byteLength <= MAX_PUBLIC_ARTWORK_BYTES;

  const warnings: string[] = [];
  if (!withinByteLimit) {
    warnings.push(
      `Public payload is ${(byteLength / (1024 * 1024)).toFixed(2)} MiB, exceeding the 10 MiB limit. Exclude reference photos or audio tracks to shrink it.`,
    );
  }
  if (strippedReferenceGuides > 0) {
    warnings.push(
      `${strippedReferenceGuides} 3D tracing reference photo(s) excluded for privacy.`,
    );
  }
  if (strippedReferenceSwatches > 0) {
    warnings.push(
      `${strippedReferenceSwatches} Reference Board swatch(es) excluded (approved fill textures remain embedded in fills).`,
    );
  }
  if (strippedAudioTracks > 0) {
    warnings.push(`${strippedAudioTracks} audio track(s) excluded by default.`);
  }
  if (strippedHiddenLayers > 0) {
    warnings.push(`${strippedHiddenLayers} hidden alternative layer(s) excluded.`);
  }
  if (strippedLockedBrushes > 0) {
    warnings.push(`${strippedLockedBrushes} subscriber-locked brush definition(s) stripped.`);
  }

  return {
    project: publicProject,
    serializedJson,
    byteLength,
    maxBytes: MAX_PUBLIC_ARTWORK_BYTES,
    withinByteLimit,
    strippedReferenceGuides,
    strippedReferenceSwatches,
    strippedAudioTracks,
    strippedHiddenLayers,
    strippedLockedBrushes,
    warnings,
  };
}
