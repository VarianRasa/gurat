// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  CURRENT_VERSION,
  compareReleaseVersions,
  isRemoteManifestNewer,
  sanitizeReleaseManifest,
  type ReleaseManifest,
} from '../../src/data/releases';
import {
  SEEN_RELEASE_STORAGE_KEY,
  JUST_UPDATED_STORAGE_KEY,
  activateUpdateAndReload,
  consumeJustUpdatedNotice,
  getLastSeenReleaseVersion,
  markReleaseVersionSeen,
  shouldShowWhatsNewOnOpen,
  startReleaseUpdateWatcher,
} from '../../src/services/releaseUpdates';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { ReleaseNotesModal } from '../../src/ui/components/ReleaseNotesModal';
import { TopBar } from '../../src/ui/components/TopBar';

const REMOTE_NEWER_MANIFEST: ReleaseManifest = {
  latestVersion: '2.6.0',
  buildId: 'v2.6.0-live123',
  releases: [
    {
      version: '2.6.0',
      releasedAt: '2027-01-05',
      title: 'Live Symmetry Guides & Faster Brush Engine',
      summary: 'New spatial symmetry guides and smoother stylus strokes on every tablet.',
      highlights: [
        {
          category: 'new',
          title: 'Radial Symmetry Guides',
          description: 'Preview symmetry axes live before putting down a stroke.',
        },
        {
          category: 'improved',
          title: 'Faster Stylus Sampling',
          description: 'Reduced input latency on 120Hz displays.',
        },
      ],
    },
  ],
};

function createFakeResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
  } as unknown as Response;
}

describe('Release catalog and version comparison', () => {
  it('compares semantic versions accurately and detects newer versions or hotfix builds', () => {
    expect(compareReleaseVersions('2.6.0', '2.5.0')).toBeGreaterThan(0);
    expect(compareReleaseVersions('2.5.0', '2.5.0')).toBe(0);
    expect(compareReleaseVersions('2.4.9', '2.5.0')).toBeLessThan(0);
    expect(compareReleaseVersions('v2.10.0', '2.9.5')).toBeGreaterThan(0);

    expect(isRemoteManifestNewer(REMOTE_NEWER_MANIFEST, '2.5.0', 'v2.5.0-abc')).toBe(true);
    expect(
      isRemoteManifestNewer(
        { ...REMOTE_NEWER_MANIFEST, latestVersion: '2.5.0', buildId: 'v2.5.0-new' },
        '2.5.0',
        'v2.5.0-old',
      ),
    ).toBe(true);
    expect(
      isRemoteManifestNewer(
        { ...REMOTE_NEWER_MANIFEST, latestVersion: '2.5.0', buildId: 'v2.5.0-same' },
        '2.5.0',
        'v2.5.0-same',
      ),
    ).toBe(false);
    expect(
      isRemoteManifestNewer(
        { ...REMOTE_NEWER_MANIFEST, latestVersion: '2.4.0', buildId: 'v2.4.0-old' },
        '2.5.0',
        'v2.5.0-same',
      ),
    ).toBe(false);
  });

  it('sanitizes valid manifests and rejects malformed payloads', () => {
    expect(sanitizeReleaseManifest(null)).toBeNull();
    expect(sanitizeReleaseManifest({ releases: [] })).toBeNull();

    const parsed = sanitizeReleaseManifest(REMOTE_NEWER_MANIFEST);
    expect(parsed).not.toBeNull();
    expect(parsed?.latestVersion).toBe('2.6.0');
    expect(parsed?.releases[0].highlights).toHaveLength(2);
  });
});

describe('Returning user & live update watcher lifecycle', () => {
  beforeEach(() => {
    window.localStorage.removeItem(SEEN_RELEASE_STORAGE_KEY);
    window.sessionStorage.removeItem(JUST_UPDATED_STORAGE_KEY);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows What is New when returning on a newer version and suppresses after acknowledgement', () => {
    // User previously closed the site on 2.4.0, now opens 2.5.0.
    markReleaseVersionSeen('2.4.0');
    expect(getLastSeenReleaseVersion()).toBe('2.4.0');
    expect(shouldShowWhatsNewOnOpen('2.5.0')).toBe(true);

    // After dismissing 2.5.0, re-opening 2.5.0 stays silent.
    markReleaseVersionSeen('2.5.0');
    expect(shouldShowWhatsNewOnOpen('2.5.0')).toBe(false);

    // When 2.6.0 arrives later, it pops up again.
    expect(shouldShowWhatsNewOnOpen('2.6.0')).toBe(true);
  });

  it('detects live deployed updates while the user is actively working', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createFakeResponse({
          latestVersion: '2.5.0',
          buildId: 'v2.5.0-curr',
          releases: REMOTE_NEWER_MANIFEST.releases,
        }),
      )
      .mockResolvedValueOnce(createFakeResponse(REMOTE_NEWER_MANIFEST));

    const onLiveUpdateAvailable = vi.fn();
    const watcher = startReleaseUpdateWatcher({
      currentVersion: '2.5.0',
      currentBuildId: 'v2.5.0-curr',
      initialDelayMs: -1,
      pollIntervalMs: 0,
      minAutoCheckGapMs: 0,
      fetchImpl: fetchMock,
      onLiveUpdateAvailable,
    });

    const first = await watcher.checkNow({ force: true });
    expect(first.status).toBe('up-to-date');
    expect(onLiveUpdateAvailable).not.toHaveBeenCalled();

    // Developer deploys 2.6.0 live while user is still on canvas:
    const second = await watcher.checkNow({ force: true });
    expect(second.status).toBe('update-available');
    expect(onLiveUpdateAvailable).toHaveBeenCalledTimes(1);
    expect(onLiveUpdateAvailable).toHaveBeenCalledWith(
      expect.objectContaining({ latestVersion: '2.6.0', buildId: 'v2.6.0-live123' }),
    );

    watcher.stop();
  });

  it('flushes autosave, records target version seen, and reloads cleanly on activateUpdateAndReload', async () => {
    const order: string[] = [];
    await activateUpdateAndReload({
      targetVersion: '2.6.0',
      onBeforeReload: async () => {
        order.push('autosave-flushed');
      },
      reload: () => {
        order.push('reloaded');
      },
    });

    expect(order).toEqual(['autosave-flushed', 'reloaded']);
    expect(getLastSeenReleaseVersion()).toBe('2.6.0');
    expect(consumeJustUpdatedNotice('2.6.0')).toBe('2.6.0');
    expect(consumeJustUpdatedNotice('2.6.0')).toBeNull();
  });
});

describe('ReleaseNotesModal and TopBar integration', () => {
  beforeEach(() => {
    useGuratStore.setState({
      releaseModalOpen: false,
      releaseModalMode: 'whats-new',
      availableUpdateManifest: null,
      dismissedUpdateBuildId: null,
      openPopover: 'none',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders What is New mode, expands previous releases, and runs Check for Updates', async () => {
    const onClose = vi.fn();
    const onCheck = vi.fn(async () => ({ status: 'up-to-date' as const, manifest: null }));

    render(
      <ReleaseNotesModal
        open={true}
        mode="whats-new"
        currentVersion={CURRENT_VERSION}
        availableManifest={null}
        onClose={onClose}
        onUpdateNow={vi.fn()}
        onCheckForUpdates={onCheck}
      />,
    );

    expect(screen.getByText("What's New in Gurat")).toBeTruthy();
    expect(screen.getByText(`v${CURRENT_VERSION}`)).toBeTruthy();
    expect(screen.getByText('Automatic Release & Live Update Pop-ups')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /previous releases/i }));
    expect(screen.getByText(/Smart 3D Snap, Depth Lock/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /check for updates/i }));
    await waitFor(() => {
      expect(screen.getByText(`You are on the latest version (v${CURRENT_VERSION}).`)).toBeTruthy();
    });
    expect(onCheck).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Got It' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders Live Update pop-up with remote feature details and triggers Save & Update Now', async () => {
    const onUpdateNow = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <ReleaseNotesModal
        open={true}
        mode="live-update"
        currentVersion="2.5.0"
        availableManifest={REMOTE_NEWER_MANIFEST}
        onClose={onClose}
        onUpdateNow={onUpdateNow}
      />,
    );

    expect(screen.getByText('New Update Available')).toBeTruthy();
    expect(screen.getByText('v2.5.0 -> v2.6.0')).toBeTruthy();
    expect(screen.getByText('Radial Symmetry Guides')).toBeTruthy();
    expect(screen.getByText(/saved locally automatically before the page reloads/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /save & update now/i }));
    await waitFor(() => {
      expect(onUpdateNow).toHaveBeenCalledWith('2.6.0');
    });
  });

  it('surfaces live update dot in TopBar App Menu and opens ReleaseNotesModal even after Later', () => {
    useGuratStore
      .getState()
      .setAvailableUpdate(REMOTE_NEWER_MANIFEST, { openModal: true });
    expect(useGuratStore.getState().releaseModalOpen).toBe(true);
    expect(useGuratStore.getState().releaseModalMode).toBe('live-update');

    // User clicks Later: modal closes, dot remains in App Menu, duplicate poll does not re-spam modal.
    useGuratStore.getState().closeReleaseModal({ dismissLiveUpdate: true });
    expect(useGuratStore.getState().releaseModalOpen).toBe(false);

    useGuratStore
      .getState()
      .setAvailableUpdate(REMOTE_NEWER_MANIFEST, { openModal: true });
    expect(useGuratStore.getState().releaseModalOpen).toBe(false);

    render(
      <TopBar
        onOpenGallery={vi.fn()}
        onOpenExport={vi.fn()}
        onQuickSave={vi.fn()}
      />,
    );

    expect(screen.getByTestId('app-menu-update-dot')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'App Menu' }));

    const updateMenuItem = screen.getByRole('menuitem', { name: /update available/i });
    expect(updateMenuItem.textContent).toContain('v2.6.0');

    fireEvent.click(updateMenuItem);
    expect(useGuratStore.getState().releaseModalOpen).toBe(true);
    expect(useGuratStore.getState().releaseModalMode).toBe('live-update');
  });
});
