import type { GuratProject } from '../core/types';

const collections = ['groups', 'strokes', 'fills', 'canvases', 'guides', 'lights'] as const;
type Collection = (typeof collections)[number];
type Change = {
  collection: Collection;
  id: string;
  action: 'add' | 'remove' | 'edit';
  fields?: Record<string, unknown>;
  unset?: string[];
  material?: Record<string, unknown>;
};
export interface Variation {
  id: string;
  changes: Change[];
  environment: Record<string, unknown>;
}
export type PanelSource =
  { kind: 'linked'; variation: Variation } | { kind: 'independent'; scene: string };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function validPanelSource(value: unknown): value is PanelSource {
  if (!record(value)) return false;
  if (value.kind === 'independent') {
    if (typeof value.scene !== 'string' || value.scene.length > 64000000) return false;
    try {
      const parsed = JSON.parse(value.scene);
      return (
        parsed?.app === 'gurat' &&
        parsed.comic === undefined &&
        Array.isArray(parsed.strokes) &&
        Array.isArray(parsed.groups)
      );
    } catch {
      return false;
    }
  }
  if (value.kind !== 'linked' || !record(value.variation)) return false;
  const { changes, id, environment } = value.variation;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 128 &&
    record(environment) &&
    Array.isArray(changes) &&
    changes.length <= 100000 &&
    changes.every(
      (c) =>
        record(c) &&
        collections.some((k) => k === c.collection) &&
        typeof c.id === 'string' &&
        c.id.length > 0 &&
        (c.action === 'remove' ||
          ((c.action === 'edit' || c.action === 'add') && record(c.fields))) &&
        (c.material === undefined || record(c.material)) &&
        (c.unset === undefined ||
          (Array.isArray(c.unset) && c.unset.every((k) => typeof k === 'string'))),
    )
  );
}

function changed(before: object, after: object) {
  const previous = new Map(Object.entries(before));
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => JSON.stringify(previous.get(key)) !== JSON.stringify(value),
    ),
  );
}

export function makeVariation(
  base: GuratProject,
  pose: GuratProject,
  id: string = crypto.randomUUID(),
): Variation {
  const changes: Change[] = [];
  for (const collection of collections) {
    const old = new Map<string, { id: string }>(base[collection].map((item) => [item.id, item]));
    for (const item of pose[collection]) {
      const prev = old.get(item.id);
      old.delete(item.id);
      if (!prev) {
        changes.push({ collection, id: item.id, action: 'add', fields: { ...item } });
        continue;
      }
      const fields = changed(prev, item);
      const unset = Object.keys(prev).filter((k) => !(k in item));
      let material;
      if (fields.material && 'material' in item && 'material' in prev) {
        material = changed(prev.material as object, item.material);
        delete fields.material;
      }
      if (Object.keys(fields).length || unset.length || material)
        changes.push({ collection, id: item.id, action: 'edit', fields, unset, material });
    }
    for (const key of old.keys()) changes.push({ collection, id: key, action: 'remove' });
  }
  return structuredClone({ id, changes, environment: changed(base.environment, pose.environment) });
}

export function resolveVariation(scene: GuratProject, variation: Variation): GuratProject {
  const { comic: _, ...base } = scene;
  const result: GuratProject = structuredClone(base);
  result.environment = { ...result.environment, ...structuredClone(variation.environment) };
  for (const collection of collections) {
    const objects = new Map<string, { id: string }>(
      result[collection].map((item) => [item.id, item]),
    );
    for (const change of variation.changes) {
      if (change.collection !== collection) continue;
      const { id, action, fields, unset, material } = change;
      if (action === 'remove') {
        objects.delete(id);
        continue;
      }
      const old = objects.get(id);
      if (action === 'edit' && !old) throw Error('Missing source ' + id);
      if (action === 'add' && old) throw Error('Conflicting object ' + id);
      const item: Record<string, unknown> = { ...old, ...structuredClone(fields) };
      for (const key of unset ?? []) delete item[key];
      if (material) item.material = { ...(item.material as object), ...structuredClone(material) };
      objects.set(id, { ...item, id });
    }
    (result[collection] as { id: string }[]) = Array.from(objects.values());
  }
  const groups = new Set(result.groups.map((g) => g.id));
  const guides = new Set(result.guides.map((g) => g.id));
  const planes = new Map(result.canvases.map((c) => [c.id, new Set(c.layers.map((l) => l.id))]));
  for (const item of [...result.strokes, ...result.fills]) {
    if (
      !groups.has(item.groupId) ||
      (item.guideId && !guides.has(item.guideId)) ||
      (item.canvasId &&
        (!planes.has(item.canvasId) ||
          (item.canvasLayerId && !planes.get(item.canvasId)?.has(item.canvasLayerId))))
    )
      throw Error('Missing dependency for ' + item.id);
  }
  return result;
}

// Object identity is scoped by collection. A user can import artwork where
// a guide and a group happen to share the same identifier.
export function independentScene(scene: GuratProject): GuratProject {
  const { comic: _, ...base } = scene;
  const copy = structuredClone(base);
  copy.id = crypto.randomUUID();
  function renew(items?: { id: string }[]) {
    const ids = new Map<string, string>();
    for (const item of items ?? []) {
      const next = crypto.randomUUID();
      ids.set(item.id, next);
      item.id = next;
    }
    return (id: string) => ids.get(id) ?? id;
  }
  const groups = renew(copy.groups),
    guides = renew(copy.guides),
    canvases = renew(copy.canvases);
  const fills = renew(copy.fills),
    bookmarks = renew(copy.bookmarks),
    definitions = renew(copy.assetDefinitions);
  renew(copy.strokes);
  renew(copy.lights);
  renew(copy.assetInstances);
  renew(copy.annotations);
  renew(copy.stencils);
  renew(copy.volumes);
  renew(copy.storyboardShots);
  renew(copy.audioMarkers);
  renew(copy.referenceSwatches);
  renew(copy.animation?.audioTracks);
  const layers = new Map<string, (id: string) => string>();
  for (const canvas of copy.canvases) {
    const ids = renew(canvas.layers),
      folders = renew(canvas.layerGroups);
    layers.set(canvas.id, ids);
    canvas.activeLayerId = ids(canvas.activeLayerId);
    for (const layer of canvas.layers) {
      if (layer.groupId) layer.groupId = folders(layer.groupId);
      if (layer.layerGroupId) layer.layerGroupId = folders(layer.layerGroupId);
    }
  }
  copy.activeGroupId = groups(copy.activeGroupId);
  if (copy.activeCanvasId) copy.activeCanvasId = canvases(copy.activeCanvasId);
  if (copy.activeGuideId) copy.activeGuideId = guides(copy.activeGuideId);
  for (const group of copy.groups) if (group.parentId) group.parentId = groups(group.parentId);
  for (const item of [...copy.strokes, ...copy.fills]) {
    item.groupId = groups(item.groupId);
    if (item.guideId) item.guideId = guides(item.guideId);
    if (item.canvasId) {
      item.canvasId = canvases(item.canvasId);
      if (item.canvasLayerId)
        item.canvasLayerId = layers.get(item.canvasId)?.(item.canvasLayerId) ?? item.canvasLayerId;
    }
  }
  for (const item of [
    ...(copy.annotations ?? []),
    ...(copy.stencils ?? []),
    ...(copy.volumes ?? []),
    ...(copy.assetInstances ?? []),
  ]) {
    item.groupId = groups(item.groupId);
    if ('canvasId' in item && item.canvasId) item.canvasId = canvases(item.canvasId);
    if ('fillId' in item && item.fillId) item.fillId = fills(item.fillId);
    if ('definitionId' in item) item.definitionId = definitions(item.definitionId);
    if ('openings' in item) renew(item.openings);
  }
  for (const shot of copy.storyboardShots ?? [])
    if (shot.bookmarkId) shot.bookmarkId = bookmarks(shot.bookmarkId);
  for (const bookmark of copy.bookmarks) {
    if (bookmark.visibleGroupIds) bookmark.visibleGroupIds = bookmark.visibleGroupIds.map(groups);
    if (bookmark.hingeAngles)
      bookmark.hingeAngles = Object.fromEntries(
        Object.entries(bookmark.hingeAngles).map(([id, angle]) => [canvases(id), angle]),
      );
  }
  if (copy.animation?.tracks)
    copy.animation.tracks = Object.fromEntries(
      Object.entries(copy.animation.tracks).map(([id, t]) => [
        groups(id),
        { ...t, groupId: groups(t.groupId) },
      ]),
    );
  return copy;
}
