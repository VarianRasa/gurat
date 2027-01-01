import releasesFile from './releases.json';

export type ReleaseHighlightCategory = 'new' | 'improved' | 'fix';

export interface ReleaseHighlight {
  category: ReleaseHighlightCategory;
  title: string;
  description: string;
}

export interface ReleaseEntry {
  version: string;
  releasedAt: string;
  title: string;
  summary: string;
  highlights: ReleaseHighlight[];
}

export interface ReleaseManifest {
  latestVersion: string;
  buildId: string;
  releases: ReleaseEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeCategory(value: unknown): ReleaseHighlightCategory {
  if (value === 'new' || value === 'improved' || value === 'fix') {
    return value;
  }
  return 'improved';
}

function sanitizeHighlight(raw: unknown): ReleaseHighlight | null {
  if (!isRecord(raw)) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (!title || !description) return null;
  return {
    category: sanitizeCategory(raw.category),
    title,
    description,
  };
}

export function sanitizeReleaseEntry(raw: unknown): ReleaseEntry | null {
  if (!isRecord(raw)) return null;
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  const releasedAt = typeof raw.releasedAt === 'string' ? raw.releasedAt.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  const highlightsRaw = Array.isArray(raw.highlights) ? raw.highlights : [];
  const highlights = highlightsRaw
    .map(sanitizeHighlight)
    .filter((item): item is ReleaseHighlight => item !== null);
  if (!version || !title) return null;
  return {
    version,
    releasedAt,
    title,
    summary,
    highlights,
  };
}

export function sanitizeReleaseManifest(raw: unknown): ReleaseManifest | null {
  if (!isRecord(raw)) return null;
  const releasesRaw = Array.isArray(raw.releases) ? raw.releases : [];
  const releases = releasesRaw
    .map(sanitizeReleaseEntry)
    .filter((entry): entry is ReleaseEntry => entry !== null);
  if (releases.length === 0) return null;

  const latestVersion =
    typeof raw.latestVersion === 'string' && raw.latestVersion.trim()
      ? raw.latestVersion.trim()
      : releases[0].version;
  const buildId =
    typeof raw.buildId === 'string' && raw.buildId.trim()
      ? raw.buildId.trim()
      : latestVersion;

  return {
    latestVersion,
    buildId,
    releases,
  };
}

export const RELEASES: readonly ReleaseEntry[] = (releasesFile.releases as unknown[])
  .map(sanitizeReleaseEntry)
  .filter((entry): entry is ReleaseEntry => entry !== null);

export const CURRENT_RELEASE: ReleaseEntry = RELEASES[0] ?? {
  version: '2.5.0',
  releasedAt: '2027-01-01',
  title: 'Gurat 3D Sketch Studio',
  summary: 'Spatial 3D drawing studio.',
  highlights: [],
};

export const CURRENT_VERSION: string = CURRENT_RELEASE.version;

export const CURRENT_BUILD_ID: string =
  typeof __GURAT_BUILD_ID__ === 'string' && __GURAT_BUILD_ID__.trim()
    ? __GURAT_BUILD_ID__.trim()
    : CURRENT_VERSION;

export const LOCAL_RELEASE_MANIFEST: ReleaseManifest = {
  latestVersion: CURRENT_VERSION,
  buildId: CURRENT_BUILD_ID,
  releases: [...RELEASES],
};

function parseVersionParts(version: string): number[] {
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0] ?? '';
  return cleaned.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
}

/**
 * Compares two semver-like strings. Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal.
 */
export function compareReleaseVersions(a: string, b: string): number {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

/**
 * Returns true when a fetched server manifest represents a newer version or newer production build
 * than the currently running client bundle.
 */
export function isRemoteManifestNewer(
  remote: ReleaseManifest,
  currentVersion: string = CURRENT_VERSION,
  currentBuildId: string = CURRENT_BUILD_ID,
): boolean {
  const versionDiff = compareReleaseVersions(remote.latestVersion, currentVersion);
  if (versionDiff > 0) return true;
  if (versionDiff < 0) return false;
  // Same semantic version: detect a freshly deployed buildId (e.g. hotfix deployment).
  return Boolean(remote.buildId && currentBuildId && remote.buildId !== currentBuildId);
}
