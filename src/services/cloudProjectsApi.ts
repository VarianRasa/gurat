import type { GuratProject } from '../engine/core/types';
import type { ProjectSummary } from '../storage/ProjectStore';

export type ProjectSyncBadge = 'synced' | 'cloud' | 'pending' | 'local';
export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudProjectSummary {
  id: string;
  name: string;
  schemaVersion: number;
  strokeCount: number;
  byteSize: number;
  updatedAt: number;
  syncedAt: string;
  thumbnailUrl: string | null;
}

export interface SaveCloudProjectInput {
  id: string;
  name: string;
  projectJson: string;
  thumbnailDataUrl: string | null;
  clientUpdatedAt: number;
}

export interface MergedGalleryProjects {
  projects: ProjectSummary[];
  syncMap: Record<string, ProjectSyncBadge>;
  localToPushIds: string[];
  cloudNewerIds: string[];
  cloudOnlyIds: string[];
}

export class CloudProjectsApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'CloudProjectsApiError';
    this.status = status;
  }
}

async function requestCloudJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const msg =
      payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Cloud sync request failed (${res.status}).`;
    throw new CloudProjectsApiError(msg, res.status);
  }
  return payload as T;
}

export async function listCloudProjects(): Promise<CloudProjectSummary[]> {
  const data = await requestCloudJson<{ projects?: CloudProjectSummary[] }>('/api/projects');
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function fetchCloudProject(
  id: string,
): Promise<{ project: CloudProjectSummary; projectJson: string }> {
  return requestCloudJson<{ project: CloudProjectSummary; projectJson: string }>(
    `/api/projects/${encodeURIComponent(id)}`,
  );
}

export async function saveCloudProject(
  input: SaveCloudProjectInput,
): Promise<CloudProjectSummary> {
  const data = await requestCloudJson<{ project: CloudProjectSummary }>(
    `/api/projects/${encodeURIComponent(input.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        name: input.name,
        projectJson: input.projectJson,
        thumbnailDataUrl: input.thumbnailDataUrl,
        clientUpdatedAt: input.clientUpdatedAt,
      }),
    },
  );
  return data.project;
}

export async function deleteCloudProject(id: string): Promise<void> {
  await requestCloudJson<{ deleted: boolean; id: string }>(
    `/api/projects/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
}

/**
 * Returns true for an untouched blank default sketch so we don't clutter
 * private cloud storage before the user draws, renames, or adds content.
 */
export function isBlankDefaultSketch(project: GuratProject): boolean {
  const trimmedName = project.name.trim();
  if (trimmedName.length > 0 && trimmedName !== 'Untitled Sketch') {
    return false;
  }
  const hasComicItems = Boolean(
    project.comic?.pages.some((page) => page.items.length > 0),
  );
  return (
    project.strokes.length === 0 &&
    (project.fills?.length ?? 0) === 0 &&
    project.guides.length === 0 &&
    (project.canvases?.length ?? 0) === 0 &&
    (project.volumes?.length ?? 0) === 0 &&
    (project.assetInstances?.length ?? 0) === 0 &&
    (project.annotations?.length ?? 0) === 0 &&
    !hasComicItems
  );
}

const SYNC_DRIFT_MS = 2_000;

/**
 * Local-first merge between IndexedDB project summaries and private cloud summaries.
 * Never drops local projects; surfaces cloud-only projects from other devices cleanly.
 */
export function mergeLocalAndCloudProjects(
  localProjects: ProjectSummary[],
  cloudProjects: CloudProjectSummary[],
  cloudEnabled: boolean,
): MergedGalleryProjects {
  if (!cloudEnabled) {
    const syncMap: Record<string, ProjectSyncBadge> = {};
    for (const local of localProjects) {
      syncMap[local.id] = 'local';
    }
    return {
      projects: [...localProjects].sort((a, b) => b.updatedAt - a.updatedAt),
      syncMap,
      localToPushIds: [],
      cloudNewerIds: [],
      cloudOnlyIds: [],
    };
  }

  const localMap = new Map<string, ProjectSummary>(localProjects.map((p) => [p.id, p]));
  const cloudMap = new Map<string, CloudProjectSummary>(cloudProjects.map((p) => [p.id, p]));
  const merged: ProjectSummary[] = [];
  const syncMap: Record<string, ProjectSyncBadge> = {};
  const localToPushIds: string[] = [];
  const cloudNewerIds: string[] = [];
  const cloudOnlyIds: string[] = [];

  for (const local of localProjects) {
    const cloud = cloudMap.get(local.id);
    if (!cloud) {
      merged.push(local);
      syncMap[local.id] = 'pending';
      localToPushIds.push(local.id);
      continue;
    }

    if (cloud.updatedAt > local.updatedAt + SYNC_DRIFT_MS) {
      merged.push({
        id: local.id,
        name: cloud.name,
        updatedAt: cloud.updatedAt,
        thumbnailDataUrl: cloud.thumbnailUrl ?? local.thumbnailDataUrl,
      });
      syncMap[local.id] = 'cloud';
      cloudNewerIds.push(local.id);
    } else if (local.updatedAt > cloud.updatedAt + SYNC_DRIFT_MS) {
      merged.push(local);
      syncMap[local.id] = 'pending';
      localToPushIds.push(local.id);
    } else {
      merged.push({
        ...local,
        thumbnailDataUrl: local.thumbnailDataUrl ?? cloud.thumbnailUrl,
      });
      syncMap[local.id] = 'synced';
    }
  }

  for (const cloud of cloudProjects) {
    if (localMap.has(cloud.id)) continue;
    merged.push({
      id: cloud.id,
      name: cloud.name,
      updatedAt: cloud.updatedAt,
      thumbnailDataUrl: cloud.thumbnailUrl,
    });
    syncMap[cloud.id] = 'cloud';
    cloudOnlyIds.push(cloud.id);
  }

  merged.sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    projects: merged,
    syncMap,
    localToPushIds,
    cloudNewerIds,
    cloudOnlyIds,
  };
}
