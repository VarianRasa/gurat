import {
  CURRENT_BUILD_ID,
  CURRENT_VERSION,
  isRemoteManifestNewer,
  sanitizeReleaseManifest,
  type ReleaseManifest,
} from '../data/releases';

export const SEEN_RELEASE_STORAGE_KEY = 'gurat-seen-release-version-v1';
export const JUST_UPDATED_STORAGE_KEY = 'gurat-just-updated-version-v1';
export const RELEASE_MANIFEST_URL = '/release-manifest.json';

export const DEFAULT_POLL_INTERVAL_MS = 60_000;
export const MIN_AUTO_CHECK_GAP_MS = 15_000;

export type ReleaseCheckStatus = 'up-to-date' | 'update-available' | 'error';

export interface ReleaseCheckResult {
  status: ReleaseCheckStatus;
  manifest: ReleaseManifest | null;
}

export interface ReleaseUpdateWatcherOptions {
  currentVersion?: string;
  currentBuildId?: string;
  manifestUrl?: string;
  pollIntervalMs?: number;
  minAutoCheckGapMs?: number;
  initialDelayMs?: number;
  fetchImpl?: typeof fetch;
  onLiveUpdateAvailable: (manifest: ReleaseManifest) => void;
}

export interface ReleaseUpdateWatcherHandle {
  checkNow: (opts?: { force?: boolean }) => Promise<ReleaseCheckResult>;
  stop: () => void;
}

export function getLastSeenReleaseVersion(storage?: Storage | null): string | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(SEEN_RELEASE_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function markReleaseVersionSeen(version: string, storage?: Storage | null): void {
  const trimmed = version.trim();
  if (!trimmed) return;
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(SEEN_RELEASE_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
}

export function shouldShowWhatsNewOnOpen(
  currentVersion: string = CURRENT_VERSION,
  lastSeenVersion: string | null = getLastSeenReleaseVersion(),
): boolean {
  const normalizedCurrent = currentVersion.trim();
  if (!normalizedCurrent) return false;
  if (!lastSeenVersion) return true;
  return lastSeenVersion.trim() !== normalizedCurrent;
}

export function markJustUpdatedPending(version: string, storage?: Storage | null): void {
  const trimmed = version.trim();
  if (!trimmed) return;
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    store?.setItem(JUST_UPDATED_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage errors.
  }
}

export function consumeJustUpdatedNotice(
  currentVersion: string = CURRENT_VERSION,
  storage?: Storage | null,
): string | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (!store) return null;
    const pending = store.getItem(JUST_UPDATED_STORAGE_KEY);
    if (!pending) return null;
    store.removeItem(JUST_UPDATED_STORAGE_KEY);
    return pending.trim() || currentVersion;
  } catch {
    return null;
  }
}

export async function fetchLatestReleaseManifest(options?: {
  manifestUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<ReleaseManifest | null> {
  const fetchFn =
    options?.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!fetchFn) return null;

  const baseUrl = options?.manifestUrl ?? RELEASE_MANIFEST_URL;
  const separator = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${separator}ts=${Date.now()}`;

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    return sanitizeReleaseManifest(json);
  } catch {
    return null;
  }
}

export async function activateUpdateAndReload(options: {
  targetVersion: string;
  onBeforeReload?: () => Promise<unknown> | unknown;
  reload?: () => void;
}): Promise<void> {
  try {
    await options.onBeforeReload?.();
  } catch {
    // Never block update reload if autosave flush reports an error.
  }

  markReleaseVersionSeen(options.targetVersion);
  markJustUpdatedPending(options.targetVersion);

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        let waitingWorker: ServiceWorker | null = registration.waiting;
        if (!waitingWorker) {
          await Promise.race([
            registration.update().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 600)),
          ]);
          waitingWorker = registration.waiting;
        }
        if (waitingWorker) {
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    } catch {
      // Proceed to reload even if SW inspection is unavailable.
    }
  }

  const doReload =
    options.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  doReload();
}

export function startReleaseUpdateWatcher(
  options: ReleaseUpdateWatcherOptions,
): ReleaseUpdateWatcherHandle {
  const currentVersion = options.currentVersion ?? CURRENT_VERSION;
  const currentBuildId = options.currentBuildId ?? CURRENT_BUILD_ID;
  const manifestUrl = options.manifestUrl ?? RELEASE_MANIFEST_URL;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const minAutoCheckGapMs = options.minAutoCheckGapMs ?? MIN_AUTO_CHECK_GAP_MS;
  const initialDelayMs = options.initialDelayMs ?? 4_000;

  let stopped = false;
  let inFlight: Promise<ReleaseCheckResult> | null = null;
  let lastCheckAt = 0;
  let lastNotifiedBuildKey: string | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let swRegistration: ServiceWorkerRegistration | null = null;

  const checkNow = async (opts?: { force?: boolean }): Promise<ReleaseCheckResult> => {
    if (stopped) {
      return { status: 'error', manifest: null };
    }
    const force = opts?.force === true;
    const now = Date.now();
    if (!force && lastCheckAt > 0 && now - lastCheckAt < minAutoCheckGapMs) {
      return { status: 'up-to-date', manifest: null };
    }
    if (inFlight) {
      return inFlight;
    }

    lastCheckAt = now;
    const run = (async (): Promise<ReleaseCheckResult> => {
      const manifest = await fetchLatestReleaseManifest({
        manifestUrl,
        fetchImpl: options.fetchImpl,
      });
      if (stopped) {
        return { status: 'error', manifest: null };
      }
      if (!manifest) {
        return { status: 'error', manifest: null };
      }
      if (isRemoteManifestNewer(manifest, currentVersion, currentBuildId)) {
        const key = `${manifest.latestVersion}::${manifest.buildId}`;
        if (force || lastNotifiedBuildKey !== key) {
          lastNotifiedBuildKey = key;
          options.onLiveUpdateAvailable(manifest);
        }
        return { status: 'update-available', manifest };
      }
      return { status: 'up-to-date', manifest };
    })();

    inFlight = run;
    try {
      return await run;
    } finally {
      if (inFlight === run) {
        inFlight = null;
      }
    }
  };

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void checkNow();
    }
  };

  const onFocus = () => {
    void checkNow();
  };

  const onOnline = () => {
    void checkNow({ force: true });
  };

  const onSwUpdateFound = () => {
    void checkNow({ force: true });
  };

  const onSwControllerChange = () => {
    void checkNow({ force: true });
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      navigator.serviceWorker.addEventListener('controllerchange', onSwControllerChange);
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (stopped || !reg) return;
          swRegistration = reg;
          reg.addEventListener('updatefound', onSwUpdateFound);
          if (reg.waiting) {
            void checkNow({ force: true });
          }
        })
        .catch(() => {});
    } catch {
      // Ignore SW hook failures in restricted environments.
    }
  }

  if (initialDelayMs >= 0) {
    initialTimer = setTimeout(() => {
      initialTimer = null;
      if (stopped) return;
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkNow();
      }
    }, initialDelayMs);
  }

  if (pollIntervalMs > 0) {
    pollTimer = setInterval(() => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      void checkNow();
    }, pollIntervalMs);
  }

  return {
    checkNow,
    stop() {
      stopped = true;
      if (initialTimer !== null) {
        clearTimeout(initialTimer);
        initialTimer = null;
      }
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('online', onOnline);
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          navigator.serviceWorker.removeEventListener('controllerchange', onSwControllerChange);
        } catch {
          // ignore
        }
      }
      if (swRegistration) {
        try {
          swRegistration.removeEventListener('updatefound', onSwUpdateFound);
        } catch {
          // ignore
        }
        swRegistration = null;
      }
    },
  };
}
