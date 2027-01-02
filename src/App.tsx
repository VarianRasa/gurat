import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GuratEngine } from './engine/core/GuratEngine';
import { LiveEngineExecutor, type LiveProjectActions } from './engine/ai/LiveEngineExecutor';
import {
  McpBridgeClient,
  type McpBridgeStatusResponse,
} from './services/mcpBridgeClient';
import { translate } from './i18n';
import {
  completeOpenRouterPkceCallback,
  saveStoredOpenRouterKey,
} from './services/openRouterOAuth';
import { brushRegistry } from './engine/brushes/BrushRegistry';
import {
  createProjectFromTemplate,
  STARTER_TEMPLATES,
  type StarterTemplateId,
} from './engine/core/StarterTemplates';
import {
  createDefaultProject,
  type CustomBrushDefinition,
  type GuideData,
  type GuratProject,
} from './engine/core/types';
import { computeAnimationDurationSec } from './engine/animation/TimelineManager';
import { exportStoryboardPdfSheet } from './engine/animation/StoryboardManager';
import {
  getVideoFileExtension,
  validateExportedVideoBlob,
  type VideoExportFormat,
  type VideoExportMode,
} from './engine/export/VideoExporter';
import {
  isSupportedReferenceImageFile,
  isSupportedReferenceModelFile,
  looksLikeObjText,
  parseObjToReferenceMesh,
  type LoadedReferenceMesh,
} from './engine/guides/ReferenceLoader';
import {
  createGuideTemplateFromGuide,
  deserializeGuideTemplate,
  downloadGuideObjFile,
  downloadGuideTemplateFile,
  looksLikeGuideTemplateText,
  type GuideTemplate,
} from './storage/GuideTemplateSerializer';
import { serializeBrushFile } from './storage/BrushSerializer';
import {
  fetchAuthProviders,
  fetchMe,
  formatAuthErrorMessage,
} from './services/communityApi';
import {
  closeCollabRoom,
  createCollabRoom,
  requestCollabJoinToken,
} from './services/collabApi';
import { CollabClient } from './engine/collab/CollabClient';
import { CollabVoiceManager } from './engine/collab/CollabVoiceManager';
import { parseCollabInviteInput } from './engine/collab/CollabProtocol';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from './storage/GuratSerializer';
import {
  deleteCloudProject,
  fetchCloudProject,
  isBlankDefaultSketch,
  listCloudProjects,
  mergeLocalAndCloudProjects,
  saveCloudProject,
  type CloudProjectSummary,
  type CloudSyncState,
  type ProjectSyncBadge,
} from './services/cloudProjectsApi';
import {
  importExternalBrushFile,
  type ExternalImportResult,
} from './storage/ExternalBrushImporter';
import { importPaletteFile } from './storage/PaletteInterop';
import {
  importOpenRasterOra,
  importPsdDocument,
  importSvgDocument,
} from './storage/ArtworkInterop';
import { ProjectStore, type ProjectSummary } from './storage/ProjectStore';
import {
  useGuratStore,
  type BeforeInstallPromptEvent,
} from './ui/store/useGuratStore';
import { CURRENT_VERSION, type ReleaseManifest } from './data/releases';
import {
  activateUpdateAndReload,
  consumeJustUpdatedNotice,
  fetchLatestReleaseManifest,
  markReleaseVersionSeen,
  shouldShowWhatsNewOnOpen,
  startReleaseUpdateWatcher,
  type ReleaseUpdateWatcherHandle,
} from './services/releaseUpdates';
import { ViewportCanvas } from './ui/components/ViewportCanvas';
import { TopBar } from './ui/components/TopBar';
import { BrushSidebar } from './ui/components/BrushSidebar';
import { BrushLibraryPopover, type ImportBrushResult } from './ui/components/BrushLibraryPopover';
import {
  ColorMaterialPopover,
  SAVED_PALETTES_STORAGE_KEY,
} from './ui/components/ColorMaterialPopover';
import { studioShortcut } from './engine/core/StudioController';
import { CanvasesRail } from './ui/components/CanvasesRail';
import { CanvasMeasureHud } from './ui/components/CanvasMeasureHud';
import { BottomContextDock } from './ui/components/BottomContextDock';
import { BookmarksBar } from './ui/components/BookmarksBar';
import { TimelineBar } from './ui/components/TimelineBar';
import { ReferenceBoardTray } from './ui/components/ReferenceBoardTray';
import { StageDrawer } from './ui/components/StageDrawer';
import { CameraCubeWidget } from './ui/components/CameraCubeWidget';
import { CollabCursorsOverlay } from './ui/components/CollabCursorsOverlay';
import { CollabDrawer } from './ui/components/CollabDrawer';

const ComicStudio = lazy(() => import('./ui/components/ComicStudio').then(m => ({default: m.ComicStudio})));
const CollabModal = lazy(() =>
  import('./ui/components/CollabModal').then((m) => ({
    default: m.CollabModal,
  })),
);

const StudioWorkspaceModal = lazy(() =>
  import('./ui/components/StudioWorkspaceModal').then((m) => ({
    default: m.StudioWorkspaceModal,
  })),
);
const CommunityHubModal = lazy(() =>
  import('./ui/components/CommunityHubModal').then((m) => ({
    default: m.CommunityHubModal,
  })),
);
const PublishCommunityModal = lazy(() =>
  import('./ui/components/PublishCommunityModal').then((m) => ({
    default: m.PublishCommunityModal,
  })),
);
const CustomBrushModal = lazy(() =>
  import('./ui/components/CustomBrushModal').then((m) => ({
    default: m.CustomBrushModal,
  })),
);
const ExternalBrushImportModal = lazy(() =>
  import('./ui/components/ExternalBrushImportModal').then((m) => ({
    default: m.ExternalBrushImportModal,
  })),
);
const AiImageTo3DModal = lazy(() =>
  import('./ui/components/AiImageTo3DModal').then((m) => ({
    default: m.AiImageTo3DModal,
  })),
);
const SettingsModal = lazy(() =>
  import('./ui/components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  })),
);
const AuthModal = lazy(() =>
  import('./ui/components/AuthModal').then((m) => ({
    default: m.AuthModal,
  })),
);
const ExportModal = lazy(() =>
  import('./ui/components/ExportModal').then((m) => ({
    default: m.ExportModal,
  })),
);
const ProjectGalleryModal = lazy(() =>
  import('./ui/components/ProjectGalleryModal').then((m) => ({
    default: m.ProjectGalleryModal,
  })),
);
const AiStudioDrawer = lazy(() =>
  import('./ui/components/AiStudioDrawer').then((m) => ({
    default: m.AiStudioDrawer,
  })),
);
const ReleaseNotesModal = lazy(() =>
  import('./ui/components/ReleaseNotesModal').then((m) => ({
    default: m.ReleaseNotesModal,
  })),
);
const OAuthConsentView = lazy(() =>
  import('./ui/components/OAuthConsentView').then((m) => ({
    default: m.OAuthConsentView,
  })),
);

const OAUTH_CONSENT_RETURN_STORAGE_KEY = 'gurat-oauth-consent-return-v1';

function readSafeConsentReturnPath(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = new URL(raw, window.location.origin);
    if (parsed.origin !== window.location.origin || parsed.pathname !== '/oauth/consent') {
      return null;
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function clearConsentReturnPath(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
  } catch {
    // Ignore restricted sessionStorage environments.
  }
}

const AUTOSAVE_DEBOUNCE_MS = 1500;
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function createProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `gurat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeDownloadName(name: string, ext: string): string {
  const cleaned = name
    .trim()
    .replace(/\.(gurat|png|jpg|jpeg|glb|obj|webm|mp4|pdf)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const base = cleaned.length > 0 ? cleaned : 'untitled-sketch';
  const safeBase = WINDOWS_RESERVED_NAMES.test(base) ? `gurat-${base}` : base;
  return `${safeBase}.${ext}`;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid image data URL.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';

  if (/;base64$/i.test(header)) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ignore teardown errors when environment has already unloaded.
      }
    }, 1000);
  }
}

function sanitizeBrushSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'custom-brush';
}

function createCustomBrushId(name: string): string {
  const slug = sanitizeBrushSlug(name);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `custom-${slug}-${rand}`;
}

function downloadBrushFile(brush: CustomBrushDefinition): void {
  const json = serializeBrushFile(brush);
  const filename = `${sanitizeBrushSlug(brush.name)}.guratbrush`;
  const blob = new Blob([json], { type: 'application/json' });
  triggerBlobDownload(blob, filename);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return target.closest('[contenteditable="true"], [contenteditable=""]') !== null;
}

function updateCollabUrlQuery(roomId: string | null, mode?: 'edit' | 'view'): void {
  if (typeof window === 'undefined') return;
  try {
    const sp = new URLSearchParams(window.location.search);
    if (roomId) {
      sp.set('collab', roomId);
      if (mode === 'view') {
        sp.set('mode', 'view');
      } else {
        sp.delete('mode');
      }
    } else {
      sp.delete('collab');
      sp.delete('mode');
    }
    const nextQuery = sp.toString();
    const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore restricted history environments.
  }
}

function OAuthConsentShell() {
  const authModalOpen = useGuratStore((s) => s.authModalOpen);
  const setAuthProviders = useGuratStore((s) => s.setAuthProviders);
  const setCurrentUser = useGuratStore((s) => s.setCurrentUser);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthProviders()
      .then((providers) => {
        if (!cancelled) setAuthProviders(providers);
      })
      .catch(() => {});
    void fetchMe()
      .then((res) => {
        if (!cancelled) setCurrentUser(res.user);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [setAuthProviders, setCurrentUser]);

  return (
    <Suspense fallback={null}>
      <OAuthConsentView />
      {authModalOpen ? <AuthModal /> : null}
    </Suspense>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/oauth/consent') {
    return <OAuthConsentShell />;
  }
  return <GuratStudioApp />;
}

function GuratStudioApp() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const studioHubOpen = useGuratStore((s) => s.studioHubOpen);
  const settingsOpen = useGuratStore((s) => s.settingsOpen);
  const aiDrawerOpen = useGuratStore((s) => s.aiDrawerOpen);
  const setAiDrawerOpen = useGuratStore((s) => s.setAiDrawerOpen);
  const customBrushModalOpen = useGuratStore((s) => s.customBrushModalOpen);
  const authModalOpen = useGuratStore((s) => s.authModalOpen);
  const communityOpen = useGuratStore((s) => s.communityOpen);
  const publishModalOpen = useGuratStore((s) => s.publishModalOpen);
  const aiImageTo3DOpen = useGuratStore((s) => s.aiImageTo3DOpen);
  const currentUser = useGuratStore((s) => s.currentUser);
  const mcpBridgeEnabled = useGuratStore((s) => s.mcpBridgeEnabled);
  const collabModalOpen = useGuratStore((s) => s.collabModalOpen);
  const collabDrawerOpen = useGuratStore((s) => s.collabDrawerOpen);
  const collabDrawerTab = useGuratStore((s) => s.collabDrawerTab);
  const collabState = useGuratStore((s) => s.collabState);
  const collabBadges = useGuratStore((s) => s.collabBadges);
  const collabVoiceState = useGuratStore((s) => s.collabVoiceState);
  const releaseModalOpen = useGuratStore((s) => s.releaseModalOpen);
  const releaseModalMode = useGuratStore((s) => s.releaseModalMode);
  const availableUpdateManifest = useGuratStore((s) => s.availableUpdateManifest);
  const setOpenPopover = useGuratStore((s) => s.setOpenPopover);
  const setLayersCanvasId = useGuratStore((s) => s.setLayersCanvasId);
  const setStudioHubOpen = useGuratStore((s) => s.setStudioHubOpen);
  const setSettingsOpen = useGuratStore((s) => s.setSettingsOpen);
  const closeCustomBrushStudio = useGuratStore((s) => s.closeCustomBrushStudio);
  const setExternalImportOpen = useGuratStore((s) => s.setExternalImportOpen);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);
  const closeAuthModal = useGuratStore((s) => s.closeAuthModal);
  const closeCommunity = useGuratStore((s) => s.closeCommunity);
  const closePublishModal = useGuratStore((s) => s.closePublishModal);
  const setAuthProviders = useGuratStore((s) => s.setAuthProviders);
  const setCurrentUser = useGuratStore((s) => s.setCurrentUser);
  const openPublishModal = useGuratStore((s) => s.openPublishModal);
  const setGuideTemplates = useGuratStore((s) => s.setGuideTemplates);
  const setAiImageTo3DOpen = useGuratStore((s) => s.setAiImageTo3DOpen);
  const setCollabModalOpen = useGuratStore((s) => s.setCollabModalOpen);
  const setCollabDrawerOpen = useGuratStore((s) => s.setCollabDrawerOpen);
  const setCollabDrawerTab = useGuratStore((s) => s.setCollabDrawerTab);
  const setCollabBadges = useGuratStore((s) => s.setCollabBadges);
  const openReleaseModal = useGuratStore((s) => s.openReleaseModal);
  const closeReleaseModal = useGuratStore((s) => s.closeReleaseModal);
  const setAvailableUpdate = useGuratStore((s) => s.setAvailableUpdate);

  const [galleryOpen, setGalleryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [comicOpen, setComicOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [communityRefreshSignal, setCommunityRefreshSignal] = useState(0);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [revisionCountByProject, setRevisionCountByProject] = useState<Record<string, number>>({});
  const [searchableTextByProject, setSearchableTextByProject] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<string>('Saved');
  const [importError, setImportError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [pendingExternalImport, setPendingExternalImport] = useState<{
    fileName: string;
    result: Extract<ExternalImportResult, { ok: true }>;
  } | null>(null);
  const [isSavingExternalImport, setIsSavingExternalImport] = useState(false);
  const [externalImportError, setExternalImportError] = useState<string | null>(null);
  const [collabBusy, setCollabBusy] = useState(false);
  const [collabActionError, setCollabActionError] = useState<string | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncState>('idle');
  const [projectSyncMap, setProjectSyncMap] = useState<Record<string, ProjectSyncBadge>>({});

  useEffect(() => {
    setExternalImportOpen(pendingExternalImport !== null);
  }, [pendingExternalImport, setExternalImportOpen]);

  useEffect(() => {
    return () => {
      setExternalImportOpen(false);
    };
  }, [setExternalImportOpen]);

  const projectStoreRef = useRef<ProjectStore | null>(null);
  const hydratedRef = useRef(false);
  const saveGenRef = useRef(0);
  const storageAvailableRef = useRef(true);
  const videoAbortRef = useRef<AbortController | null>(null);
  const engineRef = useRef<GuratEngine | null>(engine);
  engineRef.current = engine;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const cloudProjectsRef = useRef<CloudProjectSummary[]>([]);
  const cloudSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cloudSyncInFlightRef = useRef<Promise<void> | null>(null);
  const collabClientRef = useRef<CollabClient | null>(null);
  const collabVoiceRef = useRef<CollabVoiceManager | null>(null);
  const autoJoinedUrlRef = useRef(false);
  const autoUpgradedRoomRef = useRef<string | null>(null);
  const releaseWatcherRef = useRef<ReleaseUpdateWatcherHandle | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const pendingLivePopupRef = useRef<ReleaseManifest | null>(null);
  const openRouterCallbackHandledRef = useRef(false);

  // Complete OpenRouter OAuth PKCE callback if redirected back with ?openrouter_oauth=1&code=...
  useEffect(() => {
    if (openRouterCallbackHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('openrouter_oauth') !== '1') return;
    const code = params.get('code')?.trim() ?? '';
    openRouterCallbackHandledRef.current = true;
    params.delete('openrouter_oauth');
    params.delete('code');
    const nextQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // Ignore restricted history environments
    }
    if (!code) return;
    completeOpenRouterPkceCallback(code)
      .then(({ apiKey }) => {
        saveStoredOpenRouterKey(apiKey, false);
        const st = useGuratStore.getState();
        st.setAiProviderId('openrouter-oauth');
        st.setAiDrawerOpen(true);
        st.showToast(translate(st.locale, 'ai.drawer.openRouterConnectedToast'));
      })
      .catch((err) => {
        const st = useGuratStore.getState();
        const message = err instanceof Error ? err.message : 'Unknown error';
        st.showToast(translate(st.locale, 'settings.aiMcp.openRouterCallbackError', { message }));
      });
  }, []);

  // Show What's New pop-up on returning/new release visits, and watch for live deployed updates.
  useEffect(() => {
    const justUpdatedVersion = consumeJustUpdatedNotice(CURRENT_VERSION);
    let whatsNewTimer: ReturnType<typeof setTimeout> | null = null;

    if (justUpdatedVersion) {
      markReleaseVersionSeen(CURRENT_VERSION);
      useGuratStore.getState().showToast(`Updated to Gurat v${CURRENT_VERSION}`);
    } else {
      const hasCollabInvite =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).has('collab');
      if (!hasCollabInvite && shouldShowWhatsNewOnOpen(CURRENT_VERSION)) {
        whatsNewTimer = setTimeout(() => {
          whatsNewTimer = null;
          openReleaseModal('whats-new');
        }, 350);
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      activePointersRef.current.add(event.pointerId);
    };
    const onPointerEnd = (event: PointerEvent) => {
      activePointersRef.current.delete(event.pointerId);
      if (activePointersRef.current.size === 0 && pendingLivePopupRef.current) {
        const nextManifest = pendingLivePopupRef.current;
        pendingLivePopupRef.current = null;
        setAvailableUpdate(nextManifest, { openModal: true });
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);

    const watcher = startReleaseUpdateWatcher({
      onLiveUpdateAvailable(manifest) {
        if (activePointersRef.current.size > 0) {
          pendingLivePopupRef.current = manifest;
          setAvailableUpdate(manifest, { openModal: false });
        } else {
          pendingLivePopupRef.current = null;
          setAvailableUpdate(manifest, { openModal: true });
        }
      },
    });
    releaseWatcherRef.current = watcher;

    return () => {
      if (whatsNewTimer !== null) {
        clearTimeout(whatsNewTimer);
      }
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      pendingLivePopupRef.current = null;
      activePointersRef.current.clear();
      watcher.stop();
      if (releaseWatcherRef.current === watcher) {
        releaseWatcherRef.current = null;
      }
    };
  }, [openReleaseModal, setAvailableUpdate]);

  useEffect(() => {
    return () => {
      if (cloudSyncTimerRef.current !== null) {
        clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
      videoAbortRef.current?.abort();
      videoAbortRef.current = null;
      collabVoiceRef.current?.dispose();
      collabVoiceRef.current = null;
      collabClientRef.current?.disconnect();
      collabClientRef.current = null;
    };
  }, []);

  const getOrCreateCollabVoice = useCallback((): CollabVoiceManager => {
    if (collabVoiceRef.current) return collabVoiceRef.current;

    const voice = new CollabVoiceManager({
      onStateChange(next) {
        useGuratStore.getState().setCollabVoiceState(next);
      },
      onSendVoiceJoin(muted) {
        collabClientRef.current?.sendVoiceJoin(muted);
      },
      onSendVoiceLeave() {
        collabClientRef.current?.sendVoiceLeave();
      },
      onSendVoiceMute(muted) {
        collabClientRef.current?.sendVoiceMute(muted);
      },
      onSendSignal(signal) {
        collabClientRef.current?.sendVoiceSignal(signal);
      },
    });

    collabVoiceRef.current = voice;
    return voice;
  }, []);

  const restorePersonalLocalCanvas = useCallback(async () => {
    const activeEngine = engineRef.current;
    if (!activeEngine) return;
    // Immediately clear the Host's canvas so it cannot linger, be edited, or be saved locally.
    const blank = createDefaultProject(createProjectId(), 'Untitled Sketch');
    activeEngine.hydrateProject(blank);
    setSaveStatus('Saved');

    const store = projectStoreRef.current;
    if (!store || !storageAvailableRef.current) return;
    try {
      const summaries = await store.listProjects();
      for (const summary of summaries) {
        const candidate = await store.loadProject(summary.id);
        if (candidate) {
          // Only hydrate if the user did not join another room while loading
          if (useGuratStore.getState().collabState.roomId === null) {
            activeEngine.hydrateProject(candidate);
            setProjects(summaries);
          }
          return;
        }
      }
      if (useGuratStore.getState().collabState.roomId === null) {
        await store.saveProject(blank, activeEngine.captureThumbnail());
        setProjects(await store.listProjects());
      }
    } catch {
      // Fallback blank canvas is already hydrated.
    }
  }, []);

  const getOrCreateCollabClient = useCallback((): CollabClient => {
    getOrCreateCollabVoice();
    if (collabClientRef.current) return collabClientRef.current;

    const client = new CollabClient(
      {
        onStateChange(next) {
          const activeEngine = engineRef.current;
          useGuratStore.getState().setCollabState(next);
          activeEngine?.setCollabPeers?.(next.peers);
          const isReadOnly =
            next.status === 'connected' &&
            (next.self?.role === 'viewer' || Boolean(next.upgradeRequired));
          activeEngine?.setReadOnlyViewerMode?.(isReadOnly);
          if (next.status === 'disconnected') {
            useGuratStore.getState().setCollabBadges([]);
            collabVoiceRef.current?.leaveVoice(false);
          }
        },
        onWelcomeSnapshot(snapshotJson) {
          engineRef.current?.applyRemoteSnapshotJson?.(snapshotJson);
        },
        onRemoteLiveStroke(peerId, stroke) {
          engineRef.current?.applyRemoteLiveStroke?.(peerId, stroke);
        },
        onRemoteLiveStrokeDelta(peerId, strokeId, points) {
          engineRef.current?.applyRemoteLiveStrokeDelta?.(peerId, strokeId, points);
        },
        onRemoteCursor(_peerId, _cursor, peer) {
          engineRef.current?.updateRemotePeerCursor?.(peer);
        },
        onRemoteStrokeUpsert(stroke) {
          engineRef.current?.applyRemoteStrokeUpsert?.(stroke);
        },
        onRemoteStrokeDelete(strokeId) {
          engineRef.current?.applyRemoteStrokeDelete?.(strokeId);
        },
        onRemoteFillUpsert(fill) {
          engineRef.current?.applyRemoteFillUpsert?.(fill);
        },
        onRemoteFillDelete(fillId) {
          engineRef.current?.applyRemoteFillDelete?.(fillId);
        },
        onRemoteScenePatch(patch) {
          engineRef.current?.applyRemoteScenePatch?.(patch);
        },
        onRemoteStudioOp(op, revision) {
          engineRef.current?.applyRemoteStudioOp?.(op, revision);
        },
        onStudioAck(result) {
          engineRef.current?.recordLocalTargetRevision?.(result.targetId, result.revision);
        },
        onStudioConflict() {
          useGuratStore
            .getState()
            .showToast('Sync conflict: your local copy was kept for re-apply after sync.');
        },
        onFollowCamera(camera, projection) {
          engineRef.current?.followRemoteCamera?.(camera, projection);
        },
        onRemoteVoiceState(peerId, joined, muted) {
          collabVoiceRef.current?.handleRemoteVoiceState(peerId, joined, muted);
        },
        onRemoteVoiceSignal(signal) {
          void collabVoiceRef.current?.handleIncomingSignal(signal);
        },
        onChatMessage(message, isFromSelf) {
          if (isFromSelf) return;
          const st = useGuratStore.getState();
          const chatVisible =
            st.collabModalOpen || (st.collabDrawerOpen && st.collabDrawerTab === 'chat');
          if (!chatVisible) {
            const preview =
              message.text.length > 64 ? `${message.text.slice(0, 64)}...` : message.text;
            st.showToast(`${message.displayName}: ${preview}`);
          }
        },
        onRoomClosed(reason, wasHost) {
          engineRef.current?.setReadOnlyViewerMode?.(false);
          engineRef.current?.setCollabPeers?.([]);
          setCollabBadges([]);
          setCollabDrawerOpen(false);
          autoUpgradedRoomRef.current = null;
          updateCollabUrlQuery(null);
          if (!wasHost) {
            setCollabModalOpen(false);
            void restorePersonalLocalCanvas();
            useGuratStore
              .getState()
              .showToast(`${reason} Returned to your own canvas.`);
          }
        },
        onPeerLeft(peerId) {
          collabVoiceRef.current?.handlePeerLeftRoom(peerId);
        },
        onNotice(message) {
          // Avoid duplicate toast if room:closed already notified the ejected guest
          if (message === 'Host ended the session.' || message === 'Room closed by host.') {
            return;
          }
          useGuratStore.getState().showToast(message);
        },
        getLocalSnapshotJson() {
          const activeEngine = engineRef.current;
          if (!activeEngine) return null;
          return serializeGuratProject(activeEngine.serializeProject());
        },
      },
      {
        cursorThrottleMs: 16,
        liveStrokeThrottleMs: 16,
        initialPingDelayMs: 180,
        snapshotSyncDebounceMs: 6000,
      },
    );

    collabClientRef.current = client;
    return client;
  }, [getOrCreateCollabVoice, restorePersonalLocalCanvas, setCollabBadges, setCollabModalOpen]);

  const handleCreateCollabRoom = useCallback(async () => {
    const activeEngine = engineRef.current;
    if (!activeEngine || collabBusy) return;
    setCollabBusy(true);
    setCollabActionError(null);
    try {
      const project = activeEngine.serializeProject();
      const projectName = activeEngine.getSnapshot().projectName;
      const created = await createCollabRoom(projectName);
      const initialSnapshotJson = serializeGuratProject(project);
      const client = getOrCreateCollabClient();
      client.connect({
        roomId: created.roomId,
        projectName: created.projectName || projectName,
        shareUrl: created.shareUrl,
        viewerUrl: created.viewerUrl,
        wsUrl: created.wsUrl,
        token: created.token,
        self: created.peer,
        requiresLoginToEdit: false,
        isInitialHost: true,
        initialSnapshotJson,
      });
      updateCollabUrlQuery(created.roomId);
      setCollabDrawerTab('people');
      setCollabDrawerOpen(true);
      useGuratStore
        .getState()
        .showToast('Live session started! Share the link to invite artists.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to start live session.';
      setCollabActionError(message);
      useGuratStore.getState().showToast(message);
    } finally {
      setCollabBusy(false);
    }
  }, [collabBusy, getOrCreateCollabClient]);

  const handleJoinCollabRoom = useCallback(
    async (
      rawInput: string,
      guestName?: string,
      explicitMode?: 'edit' | 'view',
    ) => {
      if (!engineRef.current) return;
      const parsed = parseCollabInviteInput(rawInput);
      if (!parsed) {
        const msg = 'Enter a valid Gurat share link or room code.';
        setCollabActionError(msg);
        useGuratStore.getState().showToast(msg);
        return;
      }

      const requestedMode = explicitMode ?? parsed.mode;
      setCollabBusy(true);
      setCollabActionError(null);
      try {
        const joined = await requestCollabJoinToken({
          roomId: parsed.roomId,
          requestedMode,
          guestName,
        });
        const baseOriginUrl =
          typeof window !== 'undefined'
            ? `${window.location.origin}${window.location.pathname}`
            : '';
        const shareUrl =
          joined.shareUrl ??
          (baseOriginUrl
            ? `${baseOriginUrl}?collab=${encodeURIComponent(joined.roomId)}`
            : null);
        const viewerUrl =
          joined.viewerUrl ??
          (baseOriginUrl
            ? `${baseOriginUrl}?collab=${encodeURIComponent(joined.roomId)}&mode=view`
            : null);

        const client = getOrCreateCollabClient();
        client.connect({
          roomId: joined.roomId,
          projectName: joined.projectName || null,
          shareUrl,
          viewerUrl,
          wsUrl: joined.wsUrl,
          token: joined.token,
          self: joined.peer,
          requiresLoginToEdit: joined.requiresLoginToEdit,
        });
        updateCollabUrlQuery(
          joined.roomId,
          requestedMode === 'view' ? 'view' : undefined,
        );
        setCollabDrawerTab('people');
        setCollabDrawerOpen(true);
        useGuratStore
          .getState()
          .showToast(
            joined.peer.role === 'viewer'
              ? joined.requiresLoginToEdit
                ? 'Joined as Viewer (sign in to draw)'
                : 'Joined as Viewer (read-only)'
              : 'Joined live session!',
          );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to join live session.';
        setCollabActionError(message);
        useGuratStore.getState().showToast(message);
        // If this was an auto-join from ?collab= URL, open the modal so the error is visible
        // and fall back to hydrating the user's local sketch if the canvas hasn't been hydrated yet.
        if (autoJoinedUrlRef.current && !useGuratStore.getState().collabState.roomId) {
          setCollabModalOpen(true);
        }
      } finally {
        setCollabBusy(false);
      }
    },
    [getOrCreateCollabClient],
  );

  const handleLeaveCollabRoom = useCallback(() => {
    const prevCollab = useGuratStore.getState().collabState;
    const wasGuestInHostRoom = prevCollab.roomId !== null && !prevCollab.self?.isHost;
    collabVoiceRef.current?.leaveVoice(false);
    collabClientRef.current?.disconnect();
    engineRef.current?.setReadOnlyViewerMode?.(false);
    engineRef.current?.setCollabPeers?.([]);
    setCollabBadges([]);
    setCollabDrawerOpen(false);
    setCollabActionError(null);
    autoUpgradedRoomRef.current = null;
    updateCollabUrlQuery(null);
    if (wasGuestInHostRoom) {
      void restorePersonalLocalCanvas();
      useGuratStore.getState().showToast('Left live session. Returned to your own canvas.');
    } else {
      useGuratStore.getState().showToast('Left live session.');
    }
  }, [restorePersonalLocalCanvas, setCollabBadges, setCollabDrawerOpen]);

  const handleEndCollabRoomForAll = useCallback(() => {
    const roomId = useGuratStore.getState().collabState.roomId;
    collabVoiceRef.current?.leaveVoice(false);
    collabClientRef.current?.endRoomForAll();
    if (roomId) {
      void closeCollabRoom(roomId).catch(() => {});
    }
    collabClientRef.current?.disconnect();
    engineRef.current?.setReadOnlyViewerMode?.(false);
    engineRef.current?.setCollabPeers?.([]);
    setCollabBadges([]);
    setCollabDrawerOpen(false);
    setCollabActionError(null);
    autoUpgradedRoomRef.current = null;
    updateCollabUrlQuery(null);
  }, [setCollabBadges, setCollabDrawerOpen]);

  const handleJoinVoice = useCallback(() => {
    const currentCollab = useGuratStore.getState().collabState;
    if (currentCollab.status !== 'connected') {
      useGuratStore.getState().showToast('Waiting for live room connection before joining voice.');
      return;
    }
    const selfPeerId = currentCollab.self?.peerId;
    if (!selfPeerId) return;
    const existingVoicePeers = currentCollab.peers
      .filter((p) => p.voiceJoined)
      .map((p) => ({ peerId: p.peerId, muted: Boolean(p.voiceMuted) }));
    const voice = getOrCreateCollabVoice();
    void voice.joinVoice(selfPeerId, existingVoicePeers);
  }, [getOrCreateCollabVoice]);

  const handleLeaveVoice = useCallback(() => {
    collabVoiceRef.current?.leaveVoice(true);
  }, []);

  const handleToggleSelfMute = useCallback(() => {
    const voice = getOrCreateCollabVoice();
    voice.setSelfMuted(!useGuratStore.getState().collabVoiceState.selfMuted);
  }, [getOrCreateCollabVoice]);

  const handleSetSelfVolume = useCallback(
    (volume: number) => {
      getOrCreateCollabVoice().setSelfVolume(volume);
    },
    [getOrCreateCollabVoice],
  );

  const handleSetMasterVolume = useCallback(
    (volume: number) => {
      getOrCreateCollabVoice().setMasterVolume(volume);
    },
    [getOrCreateCollabVoice],
  );

  const handleToggleDeafen = useCallback(() => {
    const voice = getOrCreateCollabVoice();
    voice.setDeafened(!useGuratStore.getState().collabVoiceState.deafened);
  }, [getOrCreateCollabVoice]);

  const handleTogglePeerMute = useCallback(
    (peerId: string) => {
      const prev = Boolean(
        useGuratStore.getState().collabVoiceState.peers[peerId]?.localMuted,
      );
      getOrCreateCollabVoice().setPeerMuted(peerId, !prev);
    },
    [getOrCreateCollabVoice],
  );

  const handleSetPeerVolume = useCallback(
    (peerId: string, volume: number) => {
      getOrCreateCollabVoice().setPeerVolume(peerId, volume);
    },
    [getOrCreateCollabVoice],
  );

  // Forward engine collab events to CollabClient and track projected 3D peer badges.
  useEffect(() => {
    if (!engine) return;

    const unsubLiveStroke = engine.events.on('collabLiveStroke', (stroke) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendLiveStroke(stroke);
    });
    const unsubStrokeUpsert = engine.events.on('collabStrokeUpsert', (stroke) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendStrokeUpsert(stroke);
    });
    const unsubStrokeDelete = engine.events.on('collabStrokeDelete', (strokeId) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendStrokeDelete(strokeId);
    });
    const unsubFillUpsert = engine.events.on('collabFillUpsert', (fill) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendFillUpsert(fill);
    });
    const unsubFillDelete = engine.events.on('collabFillDelete', (fillId) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendFillDelete(fillId);
    });
    const unsubScenePatch = engine.events.on('collabScenePatch', (patch) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendScenePatch(patch);
    });
    const unsubStudioOp = engine.events.on('collabStudioOp', (studioOp) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendStudioOperation(studioOp);
    });
    const unsubCursorMove = engine.events.on('collabCursorMove', (cursor) => {
      const client = collabClientRef.current;
      if (!client || useGuratStore.getState().collabState.status !== 'connected') return;
      client.sendCursor(cursor);
    });
    const unsubBadges = engine.events.on('collabBadges', (badges) => {
      setCollabBadges(badges);
    });
    const unsubLocalCameraMove = engine.events.on('localCameraManualMove', () => {
      const client = collabClientRef.current;
      if (client && useGuratStore.getState().collabState.followingPeerId) {
        client.setFollowingPeer(null);
      }
    });

    return () => {
      unsubLiveStroke();
      unsubStrokeUpsert();
      unsubStrokeDelete();
      unsubFillUpsert();
      unsubFillDelete();
      unsubScenePatch();
      unsubStudioOp();
      unsubCursorMove();
      unsubBadges();
      unsubLocalCameraMove();
    };
  }, [engine, setCollabBadges]);

  // Auto-join collaboration room from URL query (?collab=<roomId>&mode=view) once engine is ready.
  useEffect(() => {
    if (!engine || autoJoinedUrlRef.current || typeof window === 'undefined') return;
    const search = window.location.search;
    if (!search) return;
    const sp = new URLSearchParams(search);
    const collabParam = sp.get('collab')?.trim();
    if (!collabParam) return;
    const modeParam = sp.get('mode')?.trim().toLowerCase();
    const explicitMode: 'edit' | 'view' =
      modeParam === 'view' || modeParam === 'viewer' ? 'view' : 'edit';
    autoJoinedUrlRef.current = true;
    void handleJoinCollabRoom(collabParam, undefined, explicitMode);
  }, [engine, handleJoinCollabRoom]);

  // Auto-upgrade Guest Viewer to Editor seamlessly once the user signs in.
  useEffect(() => {
    if (currentUser === null || !collabState.roomId) {
      autoUpgradedRoomRef.current = null;
      return;
    }
    if (
      collabState.status === 'connected' &&
      collabState.self?.role === 'viewer' &&
      collabState.requiresLoginToEdit === true
    ) {
      if (autoUpgradedRoomRef.current === collabState.roomId) return;
      autoUpgradedRoomRef.current = collabState.roomId;
      void handleJoinCollabRoom(collabState.roomId, undefined, 'edit');
    }
  }, [
    currentUser,
    collabState.status,
    collabState.roomId,
    collabState.self?.role,
    collabState.requiresLoginToEdit,
    handleJoinCollabRoom,
  ]);

  // Clear unread chat indicator whenever Live Collaboration modal or drawer Chat tab is open.
  useEffect(() => {
    const chatVisible =
      collabModalOpen || (collabDrawerOpen && collabDrawerTab === 'chat');
    if (chatVisible && collabState.unreadChatCount > 0) {
      collabClientRef.current?.markChatRead();
    }
  }, [collabModalOpen, collabDrawerOpen, collabDrawerTab, collabState.unreadChatCount]);

  // Capture PWA beforeinstallprompt and appinstalled lifecycle events.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      useGuratStore
        .getState()
        .setPwaInstallEvent(e as unknown as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      useGuratStore.getState().setPwaInstallEvent(null);
      useGuratStore.getState().showToast('Gurat installed for offline use');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  // Silently check Community Auth providers, active session, and OAuth/checkout query flags on mount.
  useEffect(() => {
    let cancelled = false;
    void fetchAuthProviders()
      .then((providers) => {
        if (!cancelled) setAuthProviders(providers);
      })
      .catch(() => {
        // Local-first studio works offline with zero console errors.
      });
    void fetchMe()
      .then((res) => {
        if (!cancelled) setCurrentUser(res.user);
      })
      .catch(() => {
        // Ignore offline/static preview errors cleanly.
      });

    if (typeof window !== 'undefined' && window.location.search) {
      const sp = new URLSearchParams(window.location.search);
      const authError = sp.get('auth_error');
      const authStatus = sp.get('auth');
      const creatorParam = sp.get('creator');
      const paymentParam = sp.get('payment');
      let modified = false;

      if (authError) {
        clearConsentReturnPath();
        useGuratStore.getState().showToast(formatAuthErrorMessage(authError));
        sp.delete('auth_error');
        modified = true;
      } else if (authStatus === 'ok') {
        const returnPath = readSafeConsentReturnPath();
        if (returnPath) {
          clearConsentReturnPath();
          window.location.replace(returnPath);
          return () => {
            cancelled = true;
          };
        }
        useGuratStore.getState().showToast('Signed in to Gurat Community');
        sp.delete('auth');
        modified = true;
      }

      if (creatorParam && paymentParam) {
        useGuratStore.getState().openCommunity('creator', creatorParam);
        if (paymentParam === 'success' || paymentParam === 'finish') {
          useGuratStore
            .getState()
            .showToast('Payment completed. Your Creator Pass updates once confirmed.');
        } else if (paymentParam === 'cancelled') {
          useGuratStore.getState().showToast('Checkout was cancelled.');
        }
        sp.delete('creator');
        sp.delete('payment');
        modified = true;
      }

      if (modified) {
        const nextQuery = sp.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        try {
          window.history.replaceState(null, '', nextUrl);
        } catch {
          // ignore restricted history environments
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [setAuthProviders, setCurrentUser]);

  const applyGalleryMerge = useCallback(
    (localList: ProjectSummary[], cloudList?: CloudProjectSummary[]) => {
      const merged = mergeLocalAndCloudProjects(
        localList,
        cloudList ?? cloudProjectsRef.current,
        currentUserRef.current !== null,
      );
      setProjects(merged.projects);
      setProjectSyncMap(merged.syncMap);
      return merged;
    },
    [],
  );

  const refreshProjects = useCallback(
    async (store?: ProjectStore | null) => {
      const activeStore = store ?? projectStoreRef.current;
      if (!activeStore || !storageAvailableRef.current) return [];
      try {
        const list = await activeStore.listProjects();
        applyGalleryMerge(list);
        if (typeof activeStore.listAllPrivateWorkspaces === 'function') {
          try {
            const workspaces = await activeStore.listAllPrivateWorkspaces();
            const counts: Record<string, number> = {};
            const searchIndex: Record<string, string> = {};
            for (const ws of workspaces) {
              const openCount = (ws.revisions ?? []).filter((r) => r.status !== 'done').length;
              if (openCount > 0) counts[ws.projectId] = openCount;
              const tokens: string[] = [];
              if (ws.clientName) tokens.push(ws.clientName);
              if (ws.projectTags?.length) tokens.push(ws.projectTags.join(' '));
              for (const rev of ws.revisions ?? []) {
                tokens.push(rev.title);
                if (rev.client) tokens.push(rev.client);
                if (rev.tags?.length) tokens.push(rev.tags.join(' '));
              }
              for (const card of ws.materialCards ?? []) {
                tokens.push(card.name);
              }
              if (tokens.length > 0) {
                searchIndex[ws.projectId] = tokens.join(' ');
              }
            }
            setRevisionCountByProject(counts);
            setSearchableTextByProject(searchIndex);
          } catch {
            // Non-fatal: gallery still lists local projects without private metadata.
          }
        }
        return list;
      } catch {
        return [];
      }
    },
    [applyGalleryMerge],
  );

  const pushSingleProjectToCloud = useCallback(
    async (project: GuratProject, thumbnailDataUrl: string | null) => {
      if (!currentUserRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setCloudSyncStatus('offline');
        return;
      }
      const alreadyInCloud = cloudProjectsRef.current.some((c) => c.id === project.id);
      if (!alreadyInCloud && isBlankDefaultSketch(project)) {
        return;
      }
      try {
        setCloudSyncStatus('syncing');
        const saved = await saveCloudProject({
          id: project.id,
          name: project.name,
          projectJson: serializeGuratProject(project),
          thumbnailDataUrl,
          clientUpdatedAt: project.updatedAt || Date.now(),
        });
        cloudProjectsRef.current = [
          saved,
          ...cloudProjectsRef.current.filter((c) => c.id !== saved.id),
        ];
        setProjectSyncMap((prev) => ({ ...prev, [saved.id]: 'synced' }));
        setCloudSyncStatus('synced');
      } catch {
        setCloudSyncStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
        );
      }
    },
    [],
  );

  const scheduleCloudUploadForActive = useCallback(
    (activeEngine: GuratEngine) => {
      if (!currentUserRef.current) return;
      if (cloudSyncTimerRef.current !== null) {
        clearTimeout(cloudSyncTimerRef.current);
      }
      cloudSyncTimerRef.current = setTimeout(() => {
        cloudSyncTimerRef.current = null;
        if (!currentUserRef.current || engineRef.current !== activeEngine) return;
        void pushSingleProjectToCloud(
          activeEngine.serializeProject(),
          activeEngine.captureThumbnail(),
        );
      }, 2500);
    },
    [pushSingleProjectToCloud],
  );

  const syncAllCloudProjects = useCallback(
    async (store?: ProjectStore | null, opts?: { notify?: boolean }) => {
      const activeStore = store ?? projectStoreRef.current;
      if (!currentUserRef.current) {
        cloudProjectsRef.current = [];
        setCloudSyncStatus('idle');
        if (activeStore && storageAvailableRef.current) {
          await refreshProjects(activeStore);
        }
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setCloudSyncStatus('offline');
        return;
      }
      if (cloudSyncInFlightRef.current) {
        await cloudSyncInFlightRef.current;
        return;
      }

      const run = (async () => {
        setCloudSyncStatus('syncing');
        try {
          const remoteList = await listCloudProjects();
          cloudProjectsRef.current = remoteList;
          const localList =
            activeStore && storageAvailableRef.current ? await activeStore.listProjects() : [];
          const merged = applyGalleryMerge(localList, remoteList);

          if (activeStore && storageAvailableRef.current && merged.localToPushIds.length > 0) {
            const localSummaryMap = new Map(localList.map((p) => [p.id, p]));
            for (const projectId of merged.localToPushIds.slice(0, 15)) {
              if (!currentUserRef.current) break;
              try {
                const localProject = await activeStore.loadProject(projectId);
                if (!localProject) continue;
                const alreadyInCloud = cloudProjectsRef.current.some((c) => c.id === projectId);
                if (!alreadyInCloud && isBlankDefaultSketch(localProject)) continue;
                const thumb = localSummaryMap.get(projectId)?.thumbnailDataUrl ?? null;
                const saved = await saveCloudProject({
                  id: localProject.id,
                  name: localProject.name,
                  projectJson: serializeGuratProject(localProject),
                  thumbnailDataUrl: thumb,
                  clientUpdatedAt: localProject.updatedAt || Date.now(),
                });
                cloudProjectsRef.current = [
                  saved,
                  ...cloudProjectsRef.current.filter((c) => c.id !== saved.id),
                ];
              } catch {
                // Keep local sketch intact and continue syncing remaining projects.
              }
            }
            applyGalleryMerge(localList, cloudProjectsRef.current);
          }

          setCloudSyncStatus('synced');
          if (opts?.notify) {
            useGuratStore.getState().showToast('Cloud projects synced');
          }
        } catch {
          setCloudSyncStatus(
            typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
          );
        }
      })();

      cloudSyncInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (cloudSyncInFlightRef.current === run) {
          cloudSyncInFlightRef.current = null;
        }
      }
    },
    [applyGalleryMerge, refreshProjects],
  );

  // Automatically sync private cloud projects on sign-in / sign-out and when reconnecting online.
  useEffect(() => {
    if (!engine) return;
    if (currentUser) {
      void syncAllCloudProjects();
    } else {
      cloudProjectsRef.current = [];
      setCloudSyncStatus('idle');
      void refreshProjects();
    }
  }, [currentUser, engine, refreshProjects, syncAllCloudProjects]);

  useEffect(() => {
    const onOnline = () => {
      if (currentUserRef.current) {
        void syncAllCloudProjects();
      }
    };
    const onOffline = () => {
      if (currentUserRef.current) {
        setCloudSyncStatus('offline');
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncAllCloudProjects]);

  const scheduleEngineAutoSave = useCallback(
    (store: ProjectStore, activeEngine: GuratEngine, isCancelled?: () => boolean) => {
      const gen = ++saveGenRef.current;
      setSaveStatus('Unsaved…');
      store.scheduleAutoSave(
        () => activeEngine.serializeProject(),
        () => activeEngine.captureThumbnail(),
        AUTOSAVE_DEBOUNCE_MS,
        (result) => {
          if (isCancelled?.() || saveGenRef.current !== gen) return;
          if (result.ok) {
            setSaveStatus('Saved');
            void refreshProjects(store);
            scheduleCloudUploadForActive(activeEngine);
          } else {
            setSaveStatus('Save failed');
          }
        },
      );
    },
    [refreshProjects, scheduleCloudUploadForActive],
  );

  const flushAutoSaveNow = useCallback(async (store?: ProjectStore | null): Promise<boolean> => {
    const activeStore = store ?? projectStoreRef.current;
    if (!activeStore || !storageAvailableRef.current) return true;
    const gen = saveGenRef.current;
    try {
      await activeStore.flushAutoSave();
      if (saveGenRef.current === gen) {
        setSaveStatus('Saved');
      }
      return true;
    } catch {
      if (saveGenRef.current === gen) {
        setSaveStatus('Save failed');
      }
      return false;
    }
  }, []);

  // Restore latest local project, attach debounced auto-save, and flush on hide/pagehide.
  useEffect(() => {
    if (!engine) return;

    let cancelled = false;
    hydratedRef.current = false;
    storageAvailableRef.current = true;

    const store = new ProjectStore();
    projectStoreRef.current = store;

    const initialize = async () => {
      try {
        try {
          const customBrushes = await store.listCustomBrushes();
          if (cancelled) return;
          brushRegistry.setUserBrushes(customBrushes);
          engine.refreshBrushes();
        } catch {
          // Built-in brushes remain available if custom brush hydration fails.
        }

        try {
          const templates = await store.listGuideTemplates();
          if (cancelled) return;
          setGuideTemplates(templates);
        } catch {
          // Guide templates remain optional if store hydration fails.
        }

        const summaries = await store.listProjects();
        if (cancelled) return;

        // If user opened a shared ?collab= invite link or is already connected to a remote room,
        // do NOT overwrite the live remote canvas with their personal local IndexedDB project.
        const urlHasCollabInvite =
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).has('collab');
        const activeCollab = useGuratStore.getState().collabState;
        const preserveRemoteCollabCanvas =
          urlHasCollabInvite ||
          (activeCollab.roomId !== null && !activeCollab.self?.isHost);

        if (preserveRemoteCollabCanvas) {
          setProjects(summaries);
          if (!cancelled) {
            hydratedRef.current = true;
            setSaveStatus('Live Session');
          }
          return;
        }

        let loaded = null;
        for (const summary of summaries) {
          const candidate = await store.loadProject(summary.id);
          if (cancelled) return;
          if (candidate) {
            loaded = candidate;
            break;
          }
        }

        if (loaded) {
          let needsLegacy3DMigration = false;
          if (loaded.defaultPlaneMode === 'ground') {
            const isBlank =
              loaded.strokes.length === 0 &&
              (loaded.fills?.length ?? 0) === 0 &&
              loaded.guides.length === 0 &&
              (loaded.canvases?.length ?? 0) === 0;
            let alreadyMigrated = false;
            try {
              alreadyMigrated = window.localStorage.getItem('gurat-3d-view-migrated-v1') === '1';
            } catch {
              // ignore storage errors
            }
            if (isBlank || !alreadyMigrated) {
              needsLegacy3DMigration = true;
              try {
                window.localStorage.setItem('gurat-3d-view-migrated-v1', '1');
              } catch {
                // ignore storage errors
              }
            }
          }
          const hydratedProject = needsLegacy3DMigration
            ? { ...loaded, defaultPlaneMode: 'view' as const }
            : loaded;
          engine.hydrateProject(hydratedProject);
          if (needsLegacy3DMigration) {
            await store.saveProject(hydratedProject, engine.captureThumbnail());
            if (cancelled) return;
          }
          setProjects(summaries);
        } else {
          const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
          engine.hydrateProject(fresh);
          await store.saveProject(fresh, engine.captureThumbnail());
          if (cancelled) return;
          setProjects(await store.listProjects());
        }
        if (!cancelled) {
          hydratedRef.current = true;
          setSaveStatus('Saved');
        }
      } catch {
        if (cancelled) return;
        storageAvailableRef.current = false;
        const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
        engine.hydrateProject(fresh);
        hydratedRef.current = true;
        setSaveStatus('Local storage unavailable');
      }
    };

    void initialize();

    const unsubMutated = engine.events.on('mutated', () => {
      if (cancelled || !hydratedRef.current || !storageAvailableRef.current) return;
      const activeCollab = useGuratStore.getState().collabState;
      if (activeCollab.roomId !== null && !activeCollab.self?.isHost) {
        return;
      }
      scheduleEngineAutoSave(store, engine, () => cancelled);
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushAutoSaveNow(store);
      }
    };

    const onPageHide = () => {
      void flushAutoSaveNow(store);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      hydratedRef.current = false;
      const hadPending = store.hasPendingAutoSave();
      unsubMutated();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);

      if (hadPending) {
        void store
          .flushAutoSave()
          .finally(() => {
            store.close();
            if (projectStoreRef.current === store) {
              projectStoreRef.current = null;
            }
          })
          .catch(() => {});
      } else {
        store.close();
        if (projectStoreRef.current === store) {
          projectStoreRef.current = null;
        }
      }
    };
  }, [engine, flushAutoSaveNow, scheduleEngineAutoSave]);

  const handleOpenGallery = useCallback(async () => {
    setImportError(null);
    setGalleryOpen(true);
    await flushAutoSaveNow();
    await refreshProjects();
    if (currentUserRef.current) {
      void syncAllCloudProjects();
    }
  }, [flushAutoSaveNow, refreshProjects, syncAllCloudProjects]);

  const handleNewSketch = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    const flushed = await flushAutoSaveNow(store);
    if (!flushed) {
      setImportError('Could not save your current sketch before creating a new one.');
      return;
    }

    const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
    engine.hydrateProject(fresh);
    if (store && storageAvailableRef.current) {
      try {
        await store.saveProject(fresh, engine.captureThumbnail());
        await refreshProjects(store);
        setSaveStatus('Saved');
      } catch {
        setSaveStatus('Save failed');
      }
    }
    setImportError(null);
    setGalleryOpen(false);
  }, [engine, flushAutoSaveNow, refreshProjects]);

  const handleCreateFromTemplate = useCallback(
    async (templateId: StarterTemplateId): Promise<boolean> => {
      if (!engine) return false;
      const store = projectStoreRef.current;
      const flushed = await flushAutoSaveNow(store);
      if (!flushed) {
        const message = 'Could not save your current sketch before opening a template.';
        setImportError(message);
        useGuratStore.getState().showToast(message);
        return false;
      }

      const template = STARTER_TEMPLATES.find((t) => t.id === templateId);
      const name = template ? template.name : 'Untitled Sketch';
      const fresh = createProjectFromTemplate(createProjectId(), name, templateId);
      useGuratStore.getState().setLayersCanvasId(null);
      useGuratStore.getState().setOpenPopover('none');
      engine.hydrateProject(fresh);
      if (store && storageAvailableRef.current) {
        try {
          await store.saveProject(fresh, engine.captureThumbnail());
          await refreshProjects(store);
          setSaveStatus('Saved');
        } catch {
          setSaveStatus('Save failed');
          useGuratStore.getState().showToast(`Could not save template "${name}".`);
          return false;
        }
      }
      setImportError(null);
      setGalleryOpen(false);
      useGuratStore.getState().setSettingsOpen(false);
      useGuratStore.getState().showToast(`Started from ${name}`);
      return true;
    },
    [engine, flushAutoSaveNow, refreshProjects],
  );

  const handleOpenProject = useCallback(
    async (id: string) => {
      if (!engine) return;
      if (id === engine.getSnapshot().projectId) {
        setImportError(null);
        setGalleryOpen(false);
        return;
      }
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      const flushed = await flushAutoSaveNow(store);
      if (!flushed) {
        setImportError('Could not save your current sketch before switching projects.');
        return;
      }
      try {
        const localSummaries = await store.listProjects();
        const localSummary = localSummaries.find((p) => p.id === id) ?? null;
        const cloudSummary = cloudProjectsRef.current.find((c) => c.id === id) ?? null;
        const shouldPullCloud =
          currentUserRef.current !== null &&
          cloudSummary !== null &&
          (!localSummary || cloudSummary.updatedAt > localSummary.updatedAt + 2000);

        let loaded = null;
        if (shouldPullCloud) {
          try {
            const downloaded = await fetchCloudProject(id);
            const parsed = deserializeGuratProject(downloaded.projectJson);
            if (!parsed.ok) {
              setImportError(`Could not open cloud project: ${parsed.error}`);
              return;
            }
            loaded = parsed.project;
            engine.hydrateProject(loaded);
            const thumb = engine.captureThumbnail();
            await store.saveProject(loaded, thumb);
            await refreshProjects(store);
            setSaveStatus('Saved');
            setImportError(null);
            setGalleryOpen(false);
            return;
          } catch (cloudErr) {
            if (!localSummary) {
              setImportError(
                cloudErr instanceof Error
                  ? `Could not download cloud project: ${cloudErr.message}`
                  : 'Could not download cloud project. Check your internet connection.',
              );
              return;
            }
            // Offline fallback: open existing local copy safely.
          }
        }

        loaded = await store.loadProject(id);
        if (!loaded) {
          setImportError('Could not open this project because its saved data is corrupted or missing.');
          return;
        }
        engine.hydrateProject(loaded);
        await refreshProjects(store);
        setSaveStatus('Saved');
        setImportError(null);
        setGalleryOpen(false);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to open project.');
      }
    },
    [engine, flushAutoSaveNow, refreshProjects],
  );

  const handleRenameProject = useCallback(
    async (id: string, rawName: string): Promise<{ ok: boolean; error?: string }> => {
      if (!engine) return { ok: false, error: 'Studio engine is not ready.' };
      const name = rawName.trim();
      if (!name) return { ok: false, error: 'Project name cannot be empty.' };
      const store = projectStoreRef.current;

      if (id === engine.getSnapshot().projectId) {
        await store?.awaitInFlight();
        const hadPending = store?.hasPendingAutoSave() ?? false;
        const gen = ++saveGenRef.current;
        store?.cancelPendingAutoSave();
        engine.setProjectMeta(id, name);
        if (store && storageAvailableRef.current) {
          try {
            const serialized = engine.serializeProject();
            const thumb = engine.captureThumbnail();
            await store.saveProject(serialized, thumb);
            if (saveGenRef.current === gen) {
              setSaveStatus('Saved');
            }
            await refreshProjects(store);
            void pushSingleProjectToCloud(serialized, thumb);
          } catch (err) {
            if (hadPending) {
              scheduleEngineAutoSave(store, engine);
            }
            setSaveStatus('Save failed');
            return {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to save renamed project.',
            };
          }
        }
        return { ok: true };
      }

      if (!store || !storageAvailableRef.current) {
        return { ok: false, error: 'Project storage is unavailable.' };
      }
      try {
        const existing = await store.loadProject(id);
        if (!existing) {
          const message = 'Could not rename project because its saved data could not be loaded.';
          setImportError(message);
          return { ok: false, error: message };
        }
        const renamed = { ...existing, name, updatedAt: Date.now() };
        await store.saveProject(renamed);
        await refreshProjects(store);
        void pushSingleProjectToCloud(renamed, null);
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to rename project.';
        setImportError(message);
        return { ok: false, error: message };
      }
    },
    [engine, pushSingleProjectToCloud, refreshProjects, scheduleEngineAutoSave],
  );

  const handleDuplicateProject = useCallback(
    async (id: string, includePrivateNotes = false) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      if (id === engine.getSnapshot().projectId) {
        const flushed = await flushAutoSaveNow(store);
        if (!flushed) {
          setImportError('Could not save your current sketch before duplicating it.');
          return;
        }
      }
      try {
        const copy = await store.duplicateProject(id, { includePrivateNotes });
        if (!copy) {
          setImportError('Could not duplicate project because its saved data could not be loaded.');
          return;
        }
        const refreshed = await refreshProjects(store);
        const copiedThumb =
          refreshed.find((summary) => summary.id === copy.id)?.thumbnailDataUrl ?? null;
        void pushSingleProjectToCloud(copy, copiedThumb);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to duplicate project.');
      }
    },
    [engine, flushAutoSaveNow, pushSingleProjectToCloud, refreshProjects],
  );

  const handleTraceImageFromGallery = useCallback(() => {
    if (!engine) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const aspect = await new Promise<number>((resolve) => {
          const img = new Image();
          img.onload = () =>
            resolve(img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 4 / 3);
          img.onerror = () => resolve(4 / 3);
          img.src = dataUrl;
        });
        const store = projectStoreRef.current;
        const flushed = await flushAutoSaveNow(store);
        if (!flushed) {
          setImportError('Could not save your current sketch before starting Trace Image.');
          return;
        }
        const baseName = file.name.replace(/\.[^/.]+$/, '').trim() || 'Reference';
        const fresh = createDefaultProject(createProjectId(), `Trace: ${baseName}`);
        engine.hydrateProject(fresh);
        const entered = engine.enterTraceImageMode(dataUrl, aspect, file.name);
        if (!entered.ok) {
          setImportError(entered.error);
          return;
        }
        if (store && storageAvailableRef.current) {
          try {
            await store.saveProject(engine.serializeProject(), engine.captureThumbnail());
            await refreshProjects(store);
            setSaveStatus('Saved');
          } catch {
            setSaveStatus('Save failed');
          }
        }
        setImportError(null);
        setGalleryOpen(false);
        useGuratStore.getState().showToast(`Trace mode ready for ${file.name}`);
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }, [engine, flushAutoSaveNow, refreshProjects]);

  const handleDeleteProject = useCallback(
    async (id: string) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      if (!store || !storageAvailableRef.current) return;

      const deletingActive = id === engine.getSnapshot().projectId;
      let hadPending = false;
      if (deletingActive) {
        await store.awaitInFlight();
        hadPending = store.hasPendingAutoSave();
        store.cancelPendingAutoSave();
      }
      try {
        await store.deleteProject(id);
      } catch (err) {
        if (deletingActive && hadPending) {
          scheduleEngineAutoSave(store, engine);
        }
        setImportError(err instanceof Error ? err.message : 'Failed to delete project.');
        return;
      }

      if (currentUserRef.current && cloudProjectsRef.current.some((c) => c.id === id)) {
        cloudProjectsRef.current = cloudProjectsRef.current.filter((c) => c.id !== id);
        void deleteCloudProject(id).catch(() => {
          // Local deletion succeeded; cloud cleanup can retry later.
        });
      }

      if (deletingActive) {
        saveGenRef.current += 1;
      }
      try {
        const remaining = await store.listProjects();
        if (deletingActive) {
          let fallback = null;
          for (const summary of remaining) {
            const candidate = await store.loadProject(summary.id);
            if (candidate) {
              fallback = candidate;
              break;
            }
          }
          if (fallback) {
            engine.hydrateProject(fallback);
          } else {
            const fresh = createDefaultProject(createProjectId(), 'Untitled Sketch');
            engine.hydrateProject(fresh);
            await store.saveProject(fresh, engine.captureThumbnail());
          }
          setSaveStatus('Saved');
        }
        await refreshProjects(store);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Failed to refresh projects after deletion.');
      }
    },
    [engine, refreshProjects, scheduleEngineAutoSave],
  );

  const handleImportFile = useCallback(async () => {
    if (!engine) return;
    const store = projectStoreRef.current;
    if (!store) return;

    setImportError(null);
    try {
      const result = await store.openProjectFromDisk();
      if (result === null) return;
      if (!result.ok) {
        setImportError(result.error);
        return;
      }

      const flushed = await flushAutoSaveNow(store);
      if (!flushed) {
        setImportError('Could not save your current sketch before importing.');
        return;
      }

      let imported = { ...result.project, updatedAt: Date.now() };
      if (storageAvailableRef.current) {
        try {
          const existingProjects = await store.listProjects();
          const existingIds = new Set(existingProjects.map((project) => project.id));
          if (existingIds.has(imported.id)) {
            let freshId = createProjectId();
            while (existingIds.has(freshId)) {
              freshId = createProjectId();
            }
            imported = { ...imported, id: freshId };
          }
        } catch {
          // Proceed to saveProject so real storage failures surface through the error banner below.
        }
        try {
          await store.saveProject(imported, null);
        } catch (err) {
          setSaveStatus('Save failed');
          setImportError(
            err instanceof Error
              ? `Failed to save imported project: ${err.message}`
              : 'Failed to save imported project.',
          );
          return;
        }
      }

      engine.hydrateProject(imported);
      if (storageAvailableRef.current) {
        try {
          const thumb = engine.captureThumbnail();
          if (thumb) {
            await store.saveProject(imported, thumb);
          }
          await refreshProjects(store);
          setSaveStatus('Saved');
          void pushSingleProjectToCloud(imported, thumb ?? null);
        } catch {
          setSaveStatus('Save failed');
        }
      }
      setImportError(null);
      setGalleryOpen(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import .gurat file.');
    }
  }, [engine, flushAutoSaveNow, refreshProjects]);

  const handleQuickSave = useCallback(async () => {
    if (!engine) return;
    const activeCollab = useGuratStore.getState().collabState;
    if (activeCollab.roomId !== null && !activeCollab.self?.isHost) {
      useGuratStore
        .getState()
        .showToast('This live canvas belongs to the Host and syncs automatically.');
      return;
    }
    const store = projectStoreRef.current;
    await flushAutoSaveNow(store);
    if (!store) return;
    try {
      const saved = await store.saveProjectToDisk(engine.serializeProject(), false);
      if (saved) {
        setSaveStatus('Saved to disk');
      }
    } catch {
      setSaveStatus('Save failed');
    }
  }, [engine, flushAutoSaveNow]);

  const handleExportProjectGurat = useCallback(
    async (id: string) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      if (!store) return;
      setImportError(null);
      try {
        let target: GuratProject | null = null;
        if (id === engine.getSnapshot().projectId) {
          await flushAutoSaveNow(store);
          target = engine.serializeProject();
        } else {
          target = await store.loadProject(id);
          if (!target && currentUserRef.current) {
            const downloaded = await fetchCloudProject(id);
            const parsed = deserializeGuratProject(downloaded.projectJson);
            if (!parsed.ok) {
              setImportError(`Could not export cloud project: ${parsed.error}`);
              return;
            }
            target = parsed.project;
          }
        }
        if (!target) {
          setImportError('Could not export project because its saved data was not found.');
          return;
        }
        const saved = await store.saveProjectToDisk(target, true);
        if (saved) {
          useGuratStore.getState().showToast(`Exported "${target.name}.gurat"`);
        }
      } catch (err) {
        setImportError(
          err instanceof Error ? err.message : 'Failed to export .gurat project file.',
        );
      }
    },
    [engine, flushAutoSaveNow],
  );

  const handleLoadProjectForPublish = useCallback(
    async (projectId: string) => {
      const store = projectStoreRef.current;
      const localSummaries =
        store && storageAvailableRef.current ? await store.listProjects().catch(() => []) : [];
      const localSummary = localSummaries.find((p) => p.id === projectId) ?? null;
      const cloudSummary = cloudProjectsRef.current.find((c) => c.id === projectId) ?? null;
      const shouldPreferCloud =
        currentUserRef.current !== null &&
        cloudSummary !== null &&
        (!localSummary || cloudSummary.updatedAt > localSummary.updatedAt);

      let project: GuratProject | null = null;
      let thumbnailDataUrl: string | null =
        localSummary?.thumbnailDataUrl ?? cloudSummary?.thumbnailUrl ?? null;

      if (shouldPreferCloud) {
        try {
          const downloaded = await fetchCloudProject(projectId);
          const parsed = deserializeGuratProject(downloaded.projectJson);
          if (parsed.ok) {
            project = parsed.project;
            thumbnailDataUrl = cloudSummary?.thumbnailUrl ?? localSummary?.thumbnailDataUrl ?? null;
          }
        } catch {
          // Fall back to local IndexedDB copy if cloud fetch fails
        }
      }

      if (!project && store && storageAvailableRef.current) {
        project = await store.loadProject(projectId);
      }

      if (!project && currentUserRef.current) {
        const downloaded = await fetchCloudProject(projectId);
        const parsed = deserializeGuratProject(downloaded.projectJson);
        if (!parsed.ok) {
          throw new Error(`Could not load cloud project: ${parsed.error}`);
        }
        project = parsed.project;
        thumbnailDataUrl = cloudSummary?.thumbnailUrl ?? thumbnailDataUrl;
      }

      if (!project) return null;
      return { project, thumbnailDataUrl };
    },
    [],
  );

  useEffect(() => {
    if (!publishModalOpen) return;
    void refreshProjects();
  }, [publishModalOpen, refreshProjects]);

  const handleCancelVideo = useCallback(() => {
    videoAbortRef.current?.abort();
  }, []);

  const handleCloseExport = useCallback(() => {
    if (videoAbortRef.current) {
      videoAbortRef.current.abort();
    }
    setExportError(null);
    setExportOpen(false);
  }, []);

  const handleExportImage = useCallback(
    (opts: { format: 'png' | 'jpeg'; scale: 1 | 2 | 4; transparentBackground: boolean }) => {
      if (!engine) return;
      setExportError(null);
      try {
        const dataUrl = engine.exportImage(opts);
        const blob = dataUrlToBlob(dataUrl);
        const ext = opts.format === 'jpeg' ? 'jpg' : 'png';
        const name = sanitizeDownloadName(engine.getSnapshot().projectName, ext);
        triggerBlobDownload(blob, name);
        setExportOpen(false);
      } catch (err) {
        setSaveStatus('Export failed');
        setExportError(
          err instanceof Error ? err.message : 'Failed to export image snapshot.',
        );
      }
    },
    [engine],
  );

  const handleExportGLB = useCallback(async () => {
    if (!engine) return;
    setExportError(null);
    try {
      const buffer = await engine.exportGLB();
      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      const name = sanitizeDownloadName(engine.getSnapshot().projectName, 'glb');
      triggerBlobDownload(blob, name);
      setExportOpen(false);
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export GLB scene.',
      );
    }
  }, [engine]);

  const handleExportOBJ = useCallback(() => {
    if (!engine) return;
    setExportError(null);
    try {
      const projectName = engine.getSnapshot().projectName;
      if (typeof engine.exportOBJPackage === 'function') {
        const pkg = engine.exportOBJPackage(projectName);
        const objBlob = new Blob([pkg.obj], { type: 'text/plain; charset=utf-8' });
        triggerBlobDownload(objBlob, pkg.objFileName);
        if (pkg.materialCount > 0) {
          const mtlBlob = new Blob([pkg.mtl], { type: 'text/plain; charset=utf-8' });
          window.setTimeout(() => {
            triggerBlobDownload(mtlBlob, pkg.mtlFileName);
          }, 180);
          useGuratStore
            .getState()
            .showToast(
              `Exported ${pkg.objFileName} + ${pkg.mtlFileName}. Keep both in the same folder for colors, or use GLB for a single file.`,
            );
        } else {
          useGuratStore.getState().showToast(`Exported ${pkg.objFileName}`);
        }
      } else {
        const objText = engine.exportOBJ();
        const blob = new Blob([objText], { type: 'text/plain; charset=utf-8' });
        const name = sanitizeDownloadName(projectName, 'obj');
        triggerBlobDownload(blob, name);
        useGuratStore.getState().showToast('OBJ exported');
      }
      setExportOpen(false);
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export OBJ scene.',
      );
    }
  }, [engine]);

  const handleExportOra = useCallback(async () => {
    if (!engine) return;
    setExportError(null);
    try {
      const result = await engine.exportProjectToOra();
      const copy = new Uint8Array(new ArrayBuffer(result.bytes.byteLength));
      copy.set(result.bytes);
      const blob = new Blob([copy], { type: 'image/openraster' });
      triggerBlobDownload(blob, result.fileName);
      useGuratStore
        .getState()
        .showToast(
          `Exported ${result.fileName} (${result.layerCount} ${result.layerCount === 1 ? 'layer' : 'layers'}) for Krita / GIMP`,
        );
      setExportOpen(false);
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export OpenRaster (.ora) file.',
      );
    }
  }, [engine]);

  const handleExportSvg = useCallback(() => {
    if (!engine) return;
    setExportError(null);
    try {
      const result = engine.exportProjectToSvg();
      const blob = new Blob([result.svgText], { type: 'image/svg+xml; charset=utf-8' });
      triggerBlobDownload(blob, result.fileName);
      useGuratStore
        .getState()
        .showToast(`Exported ${result.fileName} vector paths for Clip Studio / Krita / Illustrator`);
      setExportOpen(false);
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export Vector SVG (.svg) file.',
      );
    }
  }, [engine]);

  const handleExportVideo = useCallback(
    async (opts: {
      mode: VideoExportMode | 'flythrough';
      durationSec: number;
      includeCameraMotion?: boolean;
      includeAudio?: boolean;
      preferredFormat?: VideoExportFormat;
    }) => {
      if (!engine || videoAbortRef.current) return;
      const controller = new AbortController();
      videoAbortRef.current = controller;
      setExportError(null);
      setIsRecordingVideo(true);
      setVideoProgress(0);
      try {
        const engineMode: VideoExportMode =
          opts.mode === 'flythrough' ? 'sequence' : opts.mode;
        const blob = await engine.recordVideo({
          mode: engineMode,
          durationSec: opts.durationSec,
          includeCameraMotion: opts.includeCameraMotion,
          preferredFormat: opts.preferredFormat,
          fps: 30,
          signal: controller.signal,
          onProgress: (progress) => {
            if (videoAbortRef.current === controller) {
              setVideoProgress(progress);
            }
          },
        });
        if (!controller.signal.aborted) {
          const check = await validateExportedVideoBlob(blob);
          if (!check.ok) {
            throw new Error(check.error);
          }
          const ext = getVideoFileExtension(blob.type);
          const name = sanitizeDownloadName(engine.getSnapshot().projectName, ext);
          triggerBlobDownload(blob, name);
          const kb = (blob.size / 1024).toFixed(1);
          useGuratStore.getState().showToast(`Video saved as .${ext} (${kb} KB)`);
        }
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError');
        if (!isAbort) {
          setSaveStatus('Export failed');
          setExportError(
            err instanceof Error ? err.message : 'Video export failed.',
          );
        }
      } finally {
        if (videoAbortRef.current === controller) {
          videoAbortRef.current = null;
        }
        setIsRecordingVideo(false);
        setVideoProgress(null);
      }
    },
    [engine],
  );

  const handleExportPngSequence = useCallback(() => {
    if (!engine) return;
    setExportError(null);
    const snap = engine.getSnapshot();
    const frames =
      snap.populatedFrames.length > 0
        ? [...snap.populatedFrames].sort((a, b) => a - b)
        : [snap.animation.currentFrame];
    const originalFrame = snap.animation.currentFrame;
    const baseName = sanitizeDownloadName(snap.projectName, 'png').replace(/\.png$/i, '');
    const exportsList: Array<{ blob: Blob; filename: string }> = [];
    try {
      for (let i = 0; i < frames.length; i++) {
        engine.setCurrentFrame(frames[i]);
        const dataUrl = engine.exportImage({
          format: 'png',
          scale: 2,
          transparentBackground: true,
        });
        const blob = dataUrlToBlob(dataUrl);
        const num = String(i + 1).padStart(4, '0');
        exportsList.push({ blob, filename: `${baseName}_${num}.png` });
      }
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export PNG sequence.',
      );
      return;
    } finally {
      engine.setCurrentFrame(originalFrame);
    }

    exportsList.forEach((item, idx) => {
      if (idx === 0) {
        triggerBlobDownload(item.blob, item.filename);
      } else {
        window.setTimeout(() => {
          triggerBlobDownload(item.blob, item.filename);
        }, idx * 120);
      }
    });
    const count = exportsList.length;
    useGuratStore
      .getState()
      .showToast(
        `Exported ${count} PNG ${count === 1 ? 'frame' : 'frames'} (2x transparent)`,
      );
    setExportOpen(false);
  }, [engine]);

  const handleExportStoryboardPdf = useCallback(() => {
    if (!engine) return;
    setExportError(null);
    try {
      const snap = engine.getSnapshot();
      const shots =
        snap.storyboardShots.length > 0
          ? snap.storyboardShots
          : [
              {
                id: 'shot-1',
                name: 'Main Sequence',
                bookmarkId: null,
                startFrame: 0,
                endFrame: Math.max(0, snap.animation.frameCount - 1),
                transition: 'cut' as const,
                notes: 'Full animation timeline',
              },
            ];
      const pdf = exportStoryboardPdfSheet(snap.projectName, shots, snap.animation);
      const blob = new Blob([new Uint8Array(pdf.bytes)], { type: 'application/pdf' });
      const baseName = sanitizeDownloadName(snap.projectName, 'pdf').replace(/\.pdf$/i, '');
      triggerBlobDownload(blob, `${baseName}_storyboard.pdf`);
      useGuratStore.getState().showToast('Exported Storyboard PDF');
      setExportOpen(false);
    } catch (err) {
      setSaveStatus('Export failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to export Storyboard PDF.',
      );
    }
  }, [engine]);

  const handleSaveGurat = useCallback(async () => {
    if (!engine) return;
    setExportError(null);
    const store = projectStoreRef.current;
    await flushAutoSaveNow(store);
    if (!store) return;
    try {
      const saved = await store.saveProjectToDisk(engine.serializeProject(), true);
      if (saved) {
        setSaveStatus('Saved to disk');
        setExportOpen(false);
      }
    } catch (err) {
      setSaveStatus('Save failed');
      setExportError(
        err instanceof Error ? err.message : 'Failed to save .gurat project file.',
      );
    }
  }, [engine, flushAutoSaveNow]);

  const handleSaveCustomBrush = useCallback(
    async (brush: CustomBrushDefinition): Promise<CustomBrushDefinition> => {
      const store = projectStoreRef.current;
      const savedBrush: CustomBrushDefinition = {
        ...brush,
        isBuiltIn: false,
        id: brushRegistry.hasBuiltIn(brush.id) ? createCustomBrushId(brush.name) : brush.id,
      };
      if (store && storageAvailableRef.current) {
        await store.saveCustomBrush(savedBrush);
      }
      brushRegistry.upsertUserBrush(savedBrush);
      engine?.setBrush(savedBrush.id);
      engine?.refreshBrushes();
      useGuratStore.getState().showToast(`Saved custom brush: ${savedBrush.name}`);
      return savedBrush;
    },
    [engine],
  );

  const handlePublishBrushFromStudio = useCallback(
    (brush: CustomBrushDefinition) => {
      void handleSaveCustomBrush(brush)
        .then((saved) => {
          closeCustomBrushStudio();
          openPublishModal('brush', saved.id);
        })
        .catch((err) => {
          useGuratStore
            .getState()
            .showToast(
              err instanceof Error ? err.message : 'Could not save brush before publishing.',
            );
        });
    },
    [handleSaveCustomBrush, closeCustomBrushStudio, openPublishModal],
  );

  const handleOpenCommunityArtwork = useCallback(
    async (project: GuratProject, title: string) => {
      if (!engine) return;
      const store = projectStoreRef.current;
      await flushAutoSaveNow(store);
      const imported: GuratProject = {
        ...project,
        id: createProjectId(),
        name: title.trim() || project.name || 'Community Artwork',
        updatedAt: Date.now(),
      };
      useGuratStore.getState().setLayersCanvasId(null);
      useGuratStore.getState().setOpenPopover('none');
      engine.hydrateProject(imported);
      if (store && storageAvailableRef.current) {
        try {
          await store.saveProject(imported, engine.captureThumbnail());
          await refreshProjects(store);
          setSaveStatus('Saved');
        } catch {
          setSaveStatus('Save failed');
        }
      }
      useGuratStore.getState().showToast(`Opened "${imported.name}" in Studio`);
    },
    [engine, flushAutoSaveNow, refreshProjects],
  );

  const handleInstallCommunityBrush = useCallback(
    async (
      brush: CustomBrushDefinition,
      meta: { lockedSource: boolean; authorName: string },
    ) => {
      const store = projectStoreRef.current;
      const installed: CustomBrushDefinition = {
        ...brush,
        id: brushRegistry.hasBuiltIn(brush.id)
          ? createCustomBrushId(brush.name)
          : brush.id,
        category: 'custom',
        isBuiltIn: false,
        lockedSource: meta.lockedSource,
        authorName: meta.authorName || brush.authorName,
      };
      if (store && storageAvailableRef.current) {
        await store.saveCustomBrush(installed);
      }
      brushRegistry.upsertUserBrush(installed);
      engine?.setBrush(installed.id);
      engine?.refreshBrushes();
      useGuratStore.getState().showToast(`Installed brush: ${installed.name}`);
    },
    [engine],
  );

  const handleDeleteCustomBrush = useCallback(
    async (id: string) => {
      const store = projectStoreRef.current;
      if (store && storageAvailableRef.current) {
        await store.deleteCustomBrush(id);
      }
      brushRegistry.removeUserBrush(id);
      if (engine?.getSnapshot().brushId === id) {
        engine.setBrush('technical-pen');
      }
      engine?.refreshBrushes();
      useGuratStore.getState().showToast('Deleted custom brush');
    },
    [engine],
  );

  const handleExportCustomBrush = useCallback((brush: CustomBrushDefinition) => {
    try {
      downloadBrushFile(brush);
      useGuratStore.getState().showToast(`Exported ${brush.name}`);
    } catch (err) {
      useGuratStore
        .getState()
        .showToast(err instanceof Error ? err.message : 'Failed to export brush.');
    }
  }, []);

  const handleCloseExternalImport = useCallback(() => {
    if (isSavingExternalImport) return;
    setPendingExternalImport(null);
    setExternalImportError(null);
    setExternalImportOpen(false);
  }, [isSavingExternalImport, setExternalImportOpen]);

  const handleConfirmExternalImport = useCallback(
    async (brushes: CustomBrushDefinition[]) => {
      if (brushes.length === 0) return;
      const sourceFileName = pendingExternalImport?.fileName ?? 'file';
      setIsSavingExternalImport(true);
      setExternalImportError(null);
      try {
        const store = projectStoreRef.current;
        let saved: CustomBrushDefinition[] = brushes;
        if (store && storageAvailableRef.current) {
          saved = await store.saveCustomBrushes(brushes);
        }
        for (const brush of saved) {
          brushRegistry.upsertUserBrush(brush);
        }
        engine?.refreshBrushes();
        if (saved[0]) {
          engine?.setBrush(saved[0].id);
        }
        setPendingExternalImport(null);
        setExternalImportOpen(false);
        setOpenPopover('brush');
        const label = saved.length === 1 ? 'brush' : 'brushes';
        useGuratStore
          .getState()
          .showToast(`Imported ${saved.length} ${label} from ${sourceFileName}`);
      } catch (err) {
        setExternalImportError(
          err instanceof Error ? err.message : 'Failed to save imported brushes.',
        );
      } finally {
        setIsSavingExternalImport(false);
      }
    },
    [engine, pendingExternalImport, setExternalImportOpen, setOpenPopover],
  );

  const handleImportCustomBrushFile = useCallback(
    async (file: File): Promise<ImportBrushResult> => {
      const parsed = await importExternalBrushFile(file);
      if (!parsed.ok) {
        return parsed;
      }
      if (parsed.format === 'guratbrush' && parsed.candidates.length === 1) {
        const candidate = parsed.candidates[0];
        const imported: CustomBrushDefinition = {
          ...candidate.baseDefinition,
          id: brushRegistry.hasBuiltIn(candidate.baseDefinition.id)
            ? createCustomBrushId(candidate.baseDefinition.name)
            : candidate.baseDefinition.id,
          isBuiltIn: false,
        };
        const store = projectStoreRef.current;
        if (store && storageAvailableRef.current) {
          try {
            await store.saveCustomBrush(imported);
          } catch (err) {
            return {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to persist imported brush.',
            };
          }
        }
        brushRegistry.upsertUserBrush(imported);
        engine?.setBrush(imported.id);
        engine?.refreshBrushes();
        useGuratStore.getState().showToast(`Imported custom brush: ${imported.name}`);
        return { ok: true, brush: imported };
      }

      setExternalImportError(null);
      setPendingExternalImport({ fileName: file.name, result: parsed });
      setOpenPopover('none');
      return { ok: true, pendingBatch: true };
    },
    [engine, setOpenPopover],
  );

  const refreshGuideTemplates = useCallback(async () => {
    const store = projectStoreRef.current;
    if (!store || !storageAvailableRef.current) return;
    try {
      const list = await store.listGuideTemplates();
      setGuideTemplates(list);
    } catch {
      // ignore storage refresh error
    }
  }, [setGuideTemplates]);

  const handleSaveGuideTemplate = useCallback(
    async (guide: GuideData, customName?: string): Promise<GuideTemplate | null> => {
      try {
        const template = createGuideTemplateFromGuide(guide, customName);
        const store = projectStoreRef.current;
        if (store && storageAvailableRef.current) {
          const saved = await store.saveGuideTemplate(template);
          await refreshGuideTemplates();
          useGuratStore.getState().showToast(`Saved guide template: ${saved.name}`);
          return saved;
        }
        const current = useGuratStore.getState().guideTemplates;
        setGuideTemplates([template, ...current.filter((t) => t.id !== template.id)]);
        useGuratStore.getState().showToast(`Saved guide template: ${template.name}`);
        return template;
      } catch (err) {
        useGuratStore
          .getState()
          .showToast(err instanceof Error ? err.message : 'Failed to save guide template.');
        return null;
      }
    },
    [refreshGuideTemplates, setGuideTemplates],
  );

  const handleDeleteGuideTemplate = useCallback(
    async (id: string) => {
      const store = projectStoreRef.current;
      try {
        if (store && storageAvailableRef.current) {
          await store.deleteGuideTemplate(id);
          await refreshGuideTemplates();
        } else {
          const current = useGuratStore.getState().guideTemplates;
          setGuideTemplates(current.filter((t) => t.id !== id));
        }
        useGuratStore.getState().showToast('Deleted guide template');
      } catch (err) {
        useGuratStore
          .getState()
          .showToast(err instanceof Error ? err.message : 'Failed to delete guide template.');
      }
    },
    [refreshGuideTemplates, setGuideTemplates],
  );

  const handleExportGuideTemplate = useCallback((guideOrTemplate: GuideData | GuideTemplate) => {
    try {
      const template: GuideTemplate =
        'guide' in guideOrTemplate
          ? guideOrTemplate
          : createGuideTemplateFromGuide(guideOrTemplate);
      const fileName = downloadGuideTemplateFile(template);
      useGuratStore.getState().showToast(`Exported ${fileName}`);
    } catch (err) {
      useGuratStore
        .getState()
        .showToast(err instanceof Error ? err.message : 'Failed to export guide template.');
    }
  }, []);

  const handleExportGuideObj = useCallback(
    (guideId: string) => {
      if (!engine) return;
      try {
        const exported = engine.exportGuideAsObj(guideId);
        if (!exported) {
          useGuratStore.getState().showToast('This guide has no exportable 3D mesh.');
          return;
        }
        const fileName = downloadGuideObjFile(exported.name, exported.objText);
        useGuratStore.getState().showToast(`Exported ${fileName}`);
      } catch (err) {
        useGuratStore
          .getState()
          .showToast(err instanceof Error ? err.message : 'Failed to export guide OBJ.');
      }
    },
    [engine],
  );

  const handleImportGuideOrModelFile = useCallback(
    async (file: File, saveToTemplates = false): Promise<boolean> => {
      if (!engine) return false;
      const lowerName = file.name.trim().toLowerCase();

      if (lowerName.endsWith('.guratguide') || lowerName.endsWith('.json')) {
        try {
          const text = await file.text();
          const parsed = deserializeGuideTemplate(text);
          if (!parsed.ok) {
            useGuratStore.getState().showToast(parsed.error);
            return false;
          }
          const created = engine.addGuideFromTemplate(parsed.template.guide, parsed.template.name);
          if (!created) return false;
          const store = projectStoreRef.current;
          if (store && storageAvailableRef.current) {
            await store.saveGuideTemplate(parsed.template);
            await refreshGuideTemplates();
          } else {
            const current = useGuratStore.getState().guideTemplates;
            setGuideTemplates([
              parsed.template,
              ...current.filter((t) => t.id !== parsed.template.id),
            ]);
          }
          return true;
        } catch (err) {
          useGuratStore
            .getState()
            .showToast(err instanceof Error ? err.message : 'Failed to import guide template.');
          return false;
        }
      }

      if (isSupportedReferenceModelFile(file)) {
        const ok = await engine.importReferenceModel(file);
        if (ok && saveToTemplates) {
          const activeId = engine.getSnapshot().activeGuideId;
          const createdGuide = engine
            .getSnapshot()
            .guides.find((g) => g.id === activeId);
          if (createdGuide) {
            await handleSaveGuideTemplate(createdGuide);
          }
        }
        return ok;
      }

      if (isSupportedReferenceImageFile(file)) {
        return engine.importReferenceImage(file);
      }

      useGuratStore
        .getState()
        .showToast(
          `Unsupported file "${file.name}". Use .glb, .gltf, .obj, .stl, .guratguide, or PNG/JPG/WebP.`,
        );
      return false;
    },
    [engine, handleSaveGuideTemplate, refreshGuideTemplates, setGuideTemplates],
  );

  const handleUniversalAssetImport = useCallback(
    async (file: File): Promise<boolean> => {
      const lowerName = file.name.trim().toLowerCase();

      // 1. Brushes (Krita .kpp/.bundle, Clip Studio .sut/.abr, Procreate .brush/.brushset, GIMP .gbr, MyPaint .myb, .guratbrush)
      if (
        lowerName.endsWith('.guratbrush') ||
        lowerName.endsWith('.kpp') ||
        lowerName.endsWith('.bundle') ||
        lowerName.endsWith('.abr') ||
        lowerName.endsWith('.sut') ||
        lowerName.endsWith('.brush') ||
        lowerName.endsWith('.brushset') ||
        lowerName.endsWith('.gbr') ||
        lowerName.endsWith('.myb')
      ) {
        const res = await handleImportCustomBrushFile(file);
        if (!res.ok) {
          useGuratStore.getState().showToast(res.error);
          return false;
        }
        return true;
      }

      // 2. Color Palettes (Krita/GIMP .gpl, Procreate .swatches, CSP/Photoshop .aco, Adobe .ase, .hex)
      if (
        lowerName.endsWith('.gpl') ||
        lowerName.endsWith('.swatches') ||
        lowerName.endsWith('.aco') ||
        lowerName.endsWith('.ase') ||
        lowerName.endsWith('.hex')
      ) {
        const res = await importPaletteFile(file);
        if (!res.ok) {
          useGuratStore.getState().showToast(res.error);
          return false;
        }
        try {
          const existingRaw = localStorage.getItem(SAVED_PALETTES_STORAGE_KEY);
          const existing: string[] = existingRaw ? (JSON.parse(existingRaw) as string[]) : [];
          const seen = new Set(
            Array.isArray(existing)
              ? existing.filter((c): c is string => typeof c === 'string').map((c) => c.toLowerCase())
              : [],
          );
          const merged = Array.from(seen);
          let added = 0;
          for (const hex of res.colors) {
            if (merged.length >= 64) break;
            if (!seen.has(hex)) {
              seen.add(hex);
              merged.push(hex);
              added += 1;
            }
          }
          localStorage.setItem(SAVED_PALETTES_STORAGE_KEY, JSON.stringify(merged));
          window.dispatchEvent(new Event('gurat:palettes-updated'));
          setOpenPopover('color');
          useGuratStore
            .getState()
            .showToast(
              `Imported ${added} ${added === 1 ? 'color' : 'colors'} from "${res.paletteName}" (${res.colors.length} in file)`,
            );
          return true;
        } catch {
          useGuratStore.getState().showToast('Failed to save imported color palette.');
          return false;
        }
      }

      // 3. Layered Artwork: OpenRaster (.ora from Krita/GIMP/MyPaint) & Photoshop/CSP/Procreate (.psd)
      if (lowerName.endsWith('.ora') || lowerName.endsWith('.psd')) {
        if (!engine) return false;
        try {
          const buffer = await file.arrayBuffer();
          const parsed = lowerName.endsWith('.ora')
            ? await importOpenRasterOra(file.name, buffer)
            : await importPsdDocument(file.name, buffer);
          if (!parsed.ok) {
            useGuratStore.getState().showToast(parsed.error);
            return false;
          }
          const count = await engine.importLayeredArtwork(parsed);
          const warnNote = parsed.warnings.length > 0 ? ` (${parsed.warnings[0]})` : '';
          useGuratStore
            .getState()
            .showToast(
              `Imported ${count} ${count === 1 ? 'layer' : 'layers'} from ${parsed.documentName}${warnNote}`,
            );
          return count > 0;
        } catch (err) {
          useGuratStore
            .getState()
            .showToast(err instanceof Error ? err.message : 'Failed to import layered artwork.');
          return false;
        }
      }

      // 4. Vector Lineart (.svg from Clip Studio, Krita, Illustrator, Figma, Inkscape)
      if (lowerName.endsWith('.svg')) {
        if (!engine) return false;
        try {
          const svgText = await file.text();
          const parsed = importSvgDocument(svgText);
          if (!parsed.ok) {
            useGuratStore.getState().showToast(parsed.error);
            return false;
          }
          const count = engine.importSvgPolylines(parsed.polylines, file.name);
          useGuratStore
            .getState()
            .showToast(
              `Imported ${count} editable 3D vector ${count === 1 ? 'stroke' : 'strokes'} from ${file.name}`,
            );
          return count > 0;
        } catch (err) {
          useGuratStore
            .getState()
            .showToast(err instanceof Error ? err.message : 'Failed to import SVG vector file.');
          return false;
        }
      }

      // 5. Fallback to 3D models, guide templates, and reference images
      return handleImportGuideOrModelFile(file, false);
    },
    [engine, handleImportCustomBrushFile, handleImportGuideOrModelFile, setOpenPopover],
  );

  const handleOpenExternalAssetPicker = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept =
      '.kpp,.bundle,.abr,.sut,.brush,.brushset,.gbr,.myb,.guratbrush,.gpl,.swatches,.aco,.ase,.hex,.ora,.psd,.svg,.glb,.gltf,.obj,.stl,.guratguide,.png,.jpg,.jpeg,.webp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) {
        void handleUniversalAssetImport(file);
      }
    };
    input.click();
  }, [handleUniversalAssetImport]);

  const handleApplyAiGuide = useCallback(
    async (mesh: LoadedReferenceMesh, saveAsTemplate: boolean) => {
      if (!engine) return;
      const created = engine.addImportedMeshGuide(mesh);
      if (created && saveAsTemplate) {
        await handleSaveGuideTemplate(created);
      }
    },
    [engine, handleSaveGuideTemplate],
  );

  // Global clipboard paste for 3D models (.glb/.gltf/.obj/.stl), .guratguide, OBJ text, and reference images
  useEffect(() => {
    if (!engine) return;

    const onPaste = (e: ClipboardEvent) => {
      if (
        pendingExternalImport ||
        exportOpen ||
        galleryOpen ||
        settingsOpen ||
        customBrushModalOpen ||
        authModalOpen ||
        publishModalOpen ||
        communityOpen ||
        aiImageTo3DOpen ||
        collabModalOpen
      ) {
        return;
      }
      if (isEditableTarget(e.target)) return;

      const dt = e.clipboardData;
      if (!dt) return;

      const files: File[] = [];
      if (dt.files && dt.files.length > 0) {
        for (let i = 0; i < dt.files.length; i++) {
          files.push(dt.files[i]);
        }
      } else if (dt.items && dt.items.length > 0) {
        for (let i = 0; i < dt.items.length; i++) {
          const item = dt.items[i];
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      }

      const guideOrModel = files.find(
        (f) =>
          isSupportedReferenceModelFile(f) ||
          f.name.toLowerCase().endsWith('.guratguide'),
      );
      if (guideOrModel) {
        e.preventDefault();
        void handleImportGuideOrModelFile(guideOrModel, false);
        return;
      }

      const imgFile = files.find((f) => isSupportedReferenceImageFile(f));
      if (imgFile) {
        e.preventDefault();
        void engine.importReferenceImage(imgFile);
        return;
      }

      const text = dt.getData('text/plain');
      if (text && looksLikeGuideTemplateText(text)) {
        const parsed = deserializeGuideTemplate(text);
        if (parsed.ok) {
          e.preventDefault();
          engine.addGuideFromTemplate(parsed.template.guide, parsed.template.name);
        }
        return;
      }

      if (text && looksLikeObjText(text)) {
        try {
          const mesh = parseObjToReferenceMesh(text, 'Pasted 3D Model');
          e.preventDefault();
          engine.addImportedMeshGuide(mesh);
        } catch {
          // Ignore non-OBJ plain text pastes
        }
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [
    engine,
    pendingExternalImport,
    exportOpen,
    galleryOpen,
    settingsOpen,
    customBrushModalOpen,
    authModalOpen,
    publishModalOpen,
    communityOpen,
    aiImageTo3DOpen,
    collabModalOpen,
    handleImportGuideOrModelFile,
  ]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (!engine) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (comicOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setComicOpen(false);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (pendingExternalImport) {
          e.preventDefault();
          e.stopPropagation();
          handleCloseExternalImport();
          return;
        }
        if (aiImageTo3DOpen) {
          e.preventDefault();
          e.stopPropagation();
          setAiImageTo3DOpen(false);
          return;
        }
        if (authModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          closeAuthModal();
          return;
        }
        if (collabModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          setCollabModalOpen(false);
          return;
        }
        if (publishModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          closePublishModal();
          return;
        }
        if (communityOpen) {
          e.preventDefault();
          e.stopPropagation();
          closeCommunity();
          return;
        }
        if (customBrushModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          closeCustomBrushStudio();
          return;
        }
        if (exportOpen) {
          e.preventDefault();
          e.stopPropagation();
          handleCloseExport();
          return;
        }
        if (studioHubOpen) {
          e.preventDefault();
          e.stopPropagation();
          setStudioHubOpen(false);
          return;
        }
        if (settingsOpen) {
          e.preventDefault();
          e.stopPropagation();
          setSettingsOpen(false);
          return;
        }
        if (galleryOpen) {
          e.preventDefault();
          e.stopPropagation();
          setGalleryOpen(false);
          return;
        }
        if (aiDrawerOpen) {
          e.preventDefault();
          e.stopPropagation();
          setAiDrawerOpen(false);
          return;
        }
        const activeSnap = engine.getSnapshot();
        if (activeSnap.depthAnchor?.pickingDepth) {
          e.preventDefault();
          engine.setPickDepthMode(false);
          return;
        }
        if (activeSnap.penNodeCount) {
          e.preventDefault();
          engine.cancelPenPath();
          return;
        }
        if (activeSnap.assetPlacementState?.active) {
          e.preventDefault();
          e.stopImmediatePropagation();
          engine.cancelAssetPlacement?.();
          return;
        }
        if (activeSnap.pushPullState?.active) {
          e.preventDefault();
          e.stopImmediatePropagation();
          engine.cancelVolumePushPull?.();
          return;
        }
        if (activeSnap.measureState && activeSnap.measureState.mode !== 'none') {
          e.preventDefault();
          e.stopImmediatePropagation();
          engine.setCanvasMeasureMode?.('none');
          return;
        }
        setOpenPopover('none');
        setLayersCanvasId(null);
        if (activeSnap.isDrawingGuide) {
          engine.startDrawGuideMode(false);
        }
        engine.clearSelection();
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === ',' && !e.shiftKey && !e.altKey) {
        if (
          !pendingExternalImport &&
          !exportOpen &&
          !galleryOpen &&
          !customBrushModalOpen &&
          !authModalOpen &&
          !publishModalOpen &&
          !communityOpen &&
          !aiImageTo3DOpen &&
          !collabModalOpen
        ) {
          e.preventDefault();
          setSettingsOpen(!useGuratStore.getState().settingsOpen);
        }
        return;
      }

      if (
        pendingExternalImport ||
        exportOpen ||
        galleryOpen ||
        settingsOpen ||
        customBrushModalOpen ||
        authModalOpen ||
        publishModalOpen ||
        communityOpen ||
        aiImageTo3DOpen ||
        collabModalOpen
      )
        return;
      if (isEditableTarget(e.target)) return;

      const key = e.key.toLowerCase();
      const snap = engine.getSnapshot();

      if (snap.penNodeCount && !mod && !studioHubOpen) {
        if (key === 'enter') {
          e.preventDefault();
          engine.finishPenPath(e.shiftKey);
        } else if (key === 'backspace') {
          e.preventDefault();
          engine.undo();
        }
        return;
      }

      if (mod) {
        if (key === 'z' && !e.altKey) {
          e.preventDefault();
          if (e.shiftKey) {
            engine.redo();
          } else {
            engine.undo();
          }
          return;
        }
        if (key === 'y' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          engine.redo();
          return;
        }
        if (key === 's' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          void handleQuickSave();
          return;
        }
        if (key === 'c' && !e.shiftKey && !e.altKey) {
          if (snap.selectedStrokeIds.length > 0) {
            e.preventDefault();
            engine.copySelected();
          }
          return;
        }
        if (key === 'v' && !e.shiftKey && !e.altKey) {
          if (e.repeat) return;
          if (snap.clipboardCount > 0) {
            e.preventDefault();
            engine.pasteClipboard();
          }
          return;
        }
        if (key === 'd' && !e.shiftKey && !e.altKey) {
          if (e.repeat) return;
          e.preventDefault();
          engine.duplicateSelected();
          return;
        }
        return;
      }

      if (e.altKey) {
        if (!e.shiftKey && key === 'a') {
          e.preventDefault();
          useGuratStore.getState().toggleTimeline();
        }
        return;
      }

      if (snap.assetPlacementState?.active) {
        if (key === 'r') {
          e.preventDefault();
          engine.rotateAssetPlacementByDeg?.(45);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopImmediatePropagation();
          engine.confirmAssetPlacement?.();
          return;
        }
      }

      if (e.key === ',' || e.key === '.') {
        if (useGuratStore.getState().timelineOpen || snap.animation.enabled) {
          e.preventDefault();
          engine.stepAnimationFrame(e.key === ',' ? 'prev' : 'next');
        }
        return;
      }

      if (snap.activeStudio && snap.activeStudio !== 'draw' && !mod && !e.altKey) {
        if (snap.activeStudio === 'vector' && key === 'a' && snap.selectedStrokeIds.length === 1) {
          e.preventDefault();
          if (snap.activeTool !== 'select') engine.setTool('select');
          engine.setCurveEditMode(!snap.editingCurveStrokeId);
          return;
        }
        const tool = studioShortcut(snap.activeStudio, key);
        if (tool) {
          e.preventDefault();
          engine.setTool(tool);
          return;
        }
        if ('bevslfi'.includes(key)) return;
      }
      if (key === 'b') {
        engine.setTool('draw');
      } else if (key === 'e') {
        if (e.repeat) return;
        engine.setTool(snap.activeTool === 'erase' ? 'vacuum' : 'erase');
      } else if (key === 'v') {
        engine.setTool('vacuum');
      } else if (key === 's') {
        engine.setTool('select');
      } else if (key === 'l') {
        engine.setTool('liquify');
      } else if (key === 'f') {
        engine.setTool('fill');
      } else if (key === 'c') {
        if (e.repeat) return;
        engine.setContextFade(!snap.contextFadeEnabled);
      } else if (key === 'g') {
        if (e.repeat) return;
        engine.startDrawGuideMode(!snap.isDrawingGuide);
      } else if (key === 'm') {
        if (e.repeat) return;
        engine.setMirror({ enabled: !snap.mirror.enabled });
      } else if (key === 'i') {
        if (e.repeat) return;
        engine.setTool('eyedropper');
      } else if (key === 'j') {
        if (e.repeat) return;
        const nextEnabled = !(snap.smartSnap?.enabled ?? true);
        engine.setSmartSnap({ enabled: nextEnabled });
        useGuratStore
          .getState()
          .showToast(nextEnabled ? 'Smart 3D Snap enabled' : 'Smart 3D Snap disabled');
      } else if (key === 'k') {
        if (e.repeat) return;
        if (e.shiftKey) {
          engine.setPickDepthMode(!snap.depthAnchor?.pickingDepth);
        } else if (snap.depthAnchor?.mode === 'locked') {
          engine.setDepthAnchorMode('auto');
          useGuratStore.getState().showToast('Depth Anchor: Auto Follow');
        } else {
          if (!engine.lockDepthToLastStroke()) {
            engine.setDepthAnchorMode('locked');
          }
        }
      } else if (key === 'o') {
        if (e.repeat) return;
        engine.toggleCameraProjection();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          snap.selectedStrokeIds.length > 0 ||
          snap.selectedFillIds.length > 0 ||
          snap.selectedGuideId !== null ||
          snap.selectedCanvasId !== null ||
          snap.selectedLightId !== null
        ) {
          e.preventDefault();
          engine.deleteSelected();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    engine,
    pendingExternalImport,
    authModalOpen,
    publishModalOpen,
    communityOpen,
    aiImageTo3DOpen,
    collabModalOpen,
    customBrushModalOpen,
    comicOpen,
    exportOpen,
    galleryOpen,
    studioHubOpen,
    settingsOpen,
    aiDrawerOpen,
    setAiDrawerOpen,
    handleCloseExternalImport,
    closeAuthModal,
    closePublishModal,
    closeCommunity,
    setAiImageTo3DOpen,
    setCollabModalOpen,
    closeCustomBrushStudio,
    handleCloseExport,
    handleQuickSave,
    setLayersCanvasId,
    setOpenPopover,
    setStudioHubOpen,
    setSettingsOpen,
  ]);

  const liveProjectActions = useMemo<LiveProjectActions>(
    () => ({
      async listProjects() {
        const store = projectStoreRef.current;
        if (!store || !storageAvailableRef.current) return [];
        const list = await store.listProjects();
        return list.map((item) => ({
          id: item.id,
          name: item.name,
          updatedAt: item.updatedAt,
        }));
      },
      async createProject(name: string, templateId?: string) {
        const activeEngine = engineRef.current;
        const store = projectStoreRef.current;
        if (store) {
          const flushed = await flushAutoSaveNow(store);
          if (!flushed) {
            throw new Error('Failed to save current project before switching.');
          }
        }
        const matchedTemplate = templateId
          ? STARTER_TEMPLATES.find((tpl) => tpl.id === templateId)
          : undefined;
        const cleanName = name.trim() || matchedTemplate?.name || 'Untitled Sketch';
        const project = matchedTemplate
          ? createProjectFromTemplate(createProjectId(), cleanName, matchedTemplate.id)
          : createDefaultProject(createProjectId(), cleanName);
        setLayersCanvasId(null);
        setOpenPopover('none');
        if (activeEngine) {
          activeEngine.hydrateProject(project);
        }
        if (store && storageAvailableRef.current) {
          const thumb = activeEngine ? activeEngine.captureThumbnail() : null;
          await store.saveProject(project, thumb);
          await refreshProjects(store);
          setSaveStatus('Saved');
        }
        return project;
      },
      async openProject(projectId: string) {
        const store = projectStoreRef.current;
        const activeEngine = engineRef.current;
        if (!store || !storageAvailableRef.current) return null;
        const flushed = await flushAutoSaveNow(store);
        if (!flushed) {
          throw new Error('Failed to save current project before switching.');
        }
        const loaded = await store.loadProject(projectId);
        if (!loaded) return null;
        setLayersCanvasId(null);
        setOpenPopover('none');
        if (activeEngine) {
          activeEngine.hydrateProject(loaded);
        }
        await refreshProjects(store);
        setSaveStatus('Saved');
        return loaded;
      },
      async saveProject(project: GuratProject) {
        const store = projectStoreRef.current;
        if (!store || !storageAvailableRef.current) {
          return { ok: false, error: 'Project storage is unavailable.' };
        }
        try {
          const thumb = engineRef.current ? engineRef.current.captureThumbnail() : null;
          await store.saveProject(project, thumb);
          await refreshProjects(store);
          setSaveStatus('Saved');
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to save project.',
          };
        }
      },
      async renameProject(projectId: string, name: string) {
        return await handleRenameProject(projectId, name);
      },
    }),
    [flushAutoSaveNow, handleRenameProject, refreshProjects, setLayersCanvasId, setOpenPopover],
  );

  const aiExecutor = useMemo(
    () => (engine ? new LiveEngineExecutor(engine, liveProjectActions) : null),
    [engine, liveProjectActions],
  );
  const aiExecutorRef = useRef<LiveEngineExecutor | null>(aiExecutor);
  aiExecutorRef.current = aiExecutor;
  const mcpBridgeClientRef = useRef<McpBridgeClient | null>(null);
  const mcpStatusCacheRef = useRef<McpBridgeStatusResponse | null>(null);
  const mcpStatusLoadedForUserRef = useRef<string | null>(null);
  const mcpActiveUserIdRef = useRef<string | null>(null);
  const snapshotBridgeCtxRef = useRef({
    projectId: snapshot.projectId,
    projectName: snapshot.projectName,
    activeStudio: snapshot.activeStudio ?? 'draw',
  });
  snapshotBridgeCtxRef.current = {
    projectId: snapshot.projectId,
    projectName: snapshot.projectName,
    activeStudio: snapshot.activeStudio ?? 'draw',
  };

  // Lazy MCP Live Bridge lifecycle: only connect when logged in AND (has active MCP credentials OR manual toggle ON).
  useEffect(() => {
    if (!currentUser) {
      mcpActiveUserIdRef.current = null;
      mcpStatusCacheRef.current = null;
      mcpStatusLoadedForUserRef.current = null;
      mcpBridgeClientRef.current?.switchUser(null);
      return;
    }

    if (!mcpBridgeClientRef.current) {
      mcpBridgeClientRef.current = new McpBridgeClient({
        getExecutor: () => aiExecutorRef.current,
        getTabContext: () => snapshotBridgeCtxRef.current,
        onStatusChange(status) {
          useGuratStore.getState().setMcpBridgeStatus(status);
        },
        onActivity(event) {
          const st = useGuratStore.getState();
          st.appendMcpActivity({
            tool: event.tool,
            summary: event.summary,
            ok: event.ok,
            durationMs: event.durationMs,
          });
          const label = event.callerName ? `${event.callerName}: ${event.summary}` : event.summary;
          st.showToast(label);
        },
      });
    }

    const client = mcpBridgeClientRef.current;
    const expectedUserId = currentUser.id;
    if (mcpActiveUserIdRef.current !== expectedUserId) {
      mcpActiveUserIdRef.current = expectedUserId;
      mcpStatusCacheRef.current = null;
      mcpStatusLoadedForUserRef.current = null;
      client.switchUser(expectedUserId);
    }

    const detachFocus = client.attachWindowFocusListeners();
    let cancelled = false;

    if (mcpStatusLoadedForUserRef.current !== expectedUserId) {
      if (mcpBridgeEnabled) {
        void client.connect();
      }
      void client.checkStatus().then((status) => {
        if (cancelled || mcpActiveUserIdRef.current !== expectedUserId) return;
        mcpStatusCacheRef.current = status;
        mcpStatusLoadedForUserRef.current = expectedUserId;
        void client.syncLazyConnection({
          loggedIn: true,
          manualEnabled: useGuratStore.getState().mcpBridgeEnabled,
          status,
        });
      });
    } else {
      void client.syncLazyConnection({
        loggedIn: true,
        manualEnabled: mcpBridgeEnabled,
        status: mcpStatusCacheRef.current,
      });
    }

    return () => {
      cancelled = true;
      detachFocus();
    };
  }, [currentUser, mcpBridgeEnabled]);

  useEffect(() => {
    return () => {
      mcpBridgeClientRef.current?.disconnect();
      mcpBridgeClientRef.current = null;
    };
  }, []);

  useEffect(() => {
    mcpBridgeClientRef.current?.updateTabContext({
      projectId: snapshot.projectId,
      projectName: snapshot.projectName,
      activeStudio: snapshot.activeStudio ?? 'draw',
    });
  }, [snapshot.projectId, snapshot.projectName, snapshot.activeStudio]);

  const isCollabViewerMode =
    collabState.status === 'connected' && collabState.self?.role === 'viewer';
  const followingPeerName = collabState.followingPeerId
    ? (collabState.peers.find((p) => p.peerId === collabState.followingPeerId)
        ?.displayName ?? null)
    : null;

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-[var(--studio-canvas)] text-[var(--studio-fg)]"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          if (!isDraggingFile) setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        setIsDraggingFile(false);
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        e.preventDefault();
        const file = files[0];
        if (file) {
          void handleUniversalAssetImport(file);
        }
      }}
    >
      <ViewportCanvas />

      <CollabCursorsOverlay
        badges={collabBadges}
        isViewerMode={isCollabViewerMode}
        requiresLoginToEdit={collabState.requiresLoginToEdit}
        followingPeerName={followingPeerName}
        onSignInToEdit={() => openAuthModal('login')}
        onStopFollowing={() => collabClientRef.current?.setFollowingPeer(null)}
      />

      {isDraggingFile ? (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-[28px] border-2 border-dashed border-[var(--studio-accent)] bg-[var(--studio-surface-elevated)]/80 backdrop-blur-xs"
        >
          <div className="flex flex-col items-center gap-1 px-4 text-center">
            <span className="text-[15px] font-semibold tracking-tight">
              Drop Brushes, Palettes, Layered Artwork, SVG, or 3D Models
            </span>
            <span className="text-[12px] text-[var(--studio-fg-muted)]">
              Krita (.kpp/.bundle/.ora/.gpl), CSP (.sut/.abr/.psd/.aco), Procreate (.brush/.brushset/.swatches), .svg, .glb/.obj/.stl
            </span>
          </div>
        </div>
      ) : null}

      <TopBar
        onOpenComic={() => setComicOpen(true)}
        onOpenGallery={() => {
          void handleOpenGallery();
        }}
        onOpenExport={() => {
          setExportError(null);
          setExportOpen(true);
        }}
        onQuickSave={() => {
          void handleQuickSave();
        }}
        onImportExternalAsset={handleOpenExternalAssetPicker}
        saveStatus={saveStatus}
        onToggleVoiceMute={handleToggleSelfMute}
      />

      <BrushSidebar
        onSaveGuideTemplate={handleSaveGuideTemplate}
        onDeleteGuideTemplate={handleDeleteGuideTemplate}
        onImportGuideFile={(file) => handleImportGuideOrModelFile(file, false)}
        onExportGuideTemplate={handleExportGuideTemplate}
        onExportGuideObj={handleExportGuideObj}
      />
      <BrushLibraryPopover
        onImportBrushFile={handleImportCustomBrushFile}
        onDeleteCustomBrush={handleDeleteCustomBrush}
        onExportCustomBrush={handleExportCustomBrush}
      />
      <ColorMaterialPopover />
      <CanvasesRail />
      <CanvasMeasureHud
        measureState={snapshot.measureState}
        pushPullState={snapshot.pushPullState}
        assetPlacementState={snapshot.assetPlacementState}
        measurementConfig={snapshot.measurement}
        onApplyCalibration={(realMeters, displayUnit) => {
          engine?.commitCanvasCalibration(realMeters, displayUnit);
        }}
        onFinishChain={() => {
          engine?.finishChainDimension();
        }}
        onClearMeasure={() => {
          engine?.clearCanvasMeasure();
        }}
        onCancelMeasure={() => {
          engine?.setCanvasMeasureMode('none');
        }}
        onChangePushPullHeight={(heightMeters) => {
          engine?.updateVolumePushPull(heightMeters);
        }}
        onChangePushPullThickness={(thicknessMeters) => {
          const currentHeight =
            engine?.getSnapshot().pushPullState.previewHeightMeters ??
            snapshot.pushPullState.previewHeightMeters;
          engine?.updateVolumePushPull(currentHeight, thicknessMeters);
        }}
        onFinishPushPull={() => {
          engine?.finishVolumePushPull();
        }}
        onCancelPushPull={() => {
          engine?.cancelVolumePushPull();
        }}
        onRotateAssetByDeg={(deg) => {
          engine?.rotateAssetPlacementByDeg(deg);
        }}
        onConfirmAssetPlacement={() => {
          engine?.confirmAssetPlacement();
        }}
        onCancelAssetPlacement={() => {
          engine?.cancelAssetPlacement();
        }}
      />
      {snapshot.activeTool !== 'retouch' && !(snapshot.activeStudio === 'vector' && snapshot.editingCurveStrokeId) && <BottomContextDock />}
      <BookmarksBar />
      <TimelineBar
        onOpenExport={() => {
          setExportError(null);
          setExportOpen(true);
        }}
      />
      <ReferenceBoardTray />
      <StageDrawer
        onSaveGuideTemplate={handleSaveGuideTemplate}
        onExportGuideTemplate={handleExportGuideTemplate}
        onExportGuideObj={handleExportGuideObj}
      />
      <CameraCubeWidget />

      <Suspense fallback={null}>
        {studioHubOpen ? (
          <StudioWorkspaceModal
            projectStore={projectStoreRef.current}
            onProjectRestored={(projectId) => {
              void handleOpenProject(projectId);
            }}
          />
        ) : null}

        {comicOpen && engine && <ComicStudio key={snapshot.projectId} engine={engine} onClose={() => setComicOpen(false)} />}
        {galleryOpen ? (
          <ProjectGalleryModal
            open={galleryOpen}
            projects={projects}
            activeProjectId={snapshot.projectId}
            importError={importError}
            revisionCountByProject={revisionCountByProject}
            searchableTextByProject={searchableTextByProject}
            cloudSyncEnabled={currentUser !== null}
            cloudSyncStatus={cloudSyncStatus}
            projectSyncMap={projectSyncMap}
            onSyncNow={() => {
              void syncAllCloudProjects(undefined, { notify: true });
            }}
            onOpenAccount={() => {
              setGalleryOpen(false);
              openAuthModal('login');
            }}
            onClose={() => setGalleryOpen(false)}
            onNewSketch={() => {
              void handleNewSketch();
            }}
            onTraceImage={handleTraceImageFromGallery}
            onCreateFromTemplate={(templateId) => {
              void handleCreateFromTemplate(templateId);
            }}
            onOpenProject={(id) => {
              void handleOpenProject(id);
            }}
            onOpenProjectRevisions={(id) => {
              void handleOpenProject(id).then(() => {
                useGuratStore.getState().openStudioHub('revisions');
              });
            }}
            onRenameProject={(id, name) => {
              void handleRenameProject(id, name);
            }}
            onExportProject={(id) => {
              void handleExportProjectGurat(id);
            }}
            onDuplicateProject={(id, includeNotes) => {
              void handleDuplicateProject(id, includeNotes);
            }}
            onDeleteProject={(id) => {
              void handleDeleteProject(id);
            }}
            onImportFile={() => {
              void handleImportFile();
            }}
          />
        ) : null}

        {exportOpen ? (
          <ExportModal
            open={exportOpen}
            projectName={snapshot.projectName}
            bookmarkCount={snapshot.bookmarks.length}
            strokeCount={snapshot.strokeCount}
            fillCount={snapshot.fillCount}
            populatedFrameCount={snapshot.populatedFrames.length}
            animationFps={snapshot.animation.fps}
            audioTrackCount={(snapshot.animation.audioTracks ?? []).filter((t) => !t.muted).length}
            animationDurationSec={computeAnimationDurationSec(
              snapshot.animation,
              snapshot.populatedFrames,
              snapshot.animation.playbackEnd === undefined && snapshot.populatedFrames.length > 0,
            )}
            storyboardShotCount={snapshot.storyboardShots.length}
            isRecordingVideo={isRecordingVideo}
            videoProgress={videoProgress}
            exportError={exportError}
            onClose={handleCloseExport}
            onExportImage={handleExportImage}
            onExportGLB={() => {
              void handleExportGLB();
            }}
            onExportOBJ={handleExportOBJ}
            onExportOra={() => {
              void handleExportOra();
            }}
            onExportSvg={handleExportSvg}
            onExportVideo={(opts) => {
              void handleExportVideo(opts);
            }}
            onExportPngSequence={handleExportPngSequence}
            onExportStoryboardPdf={handleExportStoryboardPdf}
            onCancelVideo={handleCancelVideo}
            onSaveGurat={() => {
              void handleSaveGurat();
            }}
          />
        ) : null}

        {settingsOpen ? (
          <SettingsModal
            onCreateFromTemplate={(templateId) => handleCreateFromTemplate(templateId)}
          />
        ) : null}

        {aiDrawerOpen ? (
          <AiStudioDrawer
            executor={aiExecutor}
            suppressEscape={
              comicOpen || exportOpen || galleryOpen || pendingExternalImport !== null
            }
          />
        ) : null}

        {customBrushModalOpen ? (
          <CustomBrushModal
            onSaveBrush={async (brush) => {
              await handleSaveCustomBrush(brush);
            }}
            onDeleteBrush={handleDeleteCustomBrush}
            onPublishBrush={handlePublishBrushFromStudio}
          />
        ) : null}

        {pendingExternalImport !== null ? (
          <ExternalBrushImportModal
            open={pendingExternalImport !== null}
            fileName={pendingExternalImport.fileName}
            format={pendingExternalImport.result.format}
            candidates={pendingExternalImport.result.candidates}
            warnings={pendingExternalImport.result.warnings}
            truncatedCount={pendingExternalImport.result.truncatedCount}
            isSaving={isSavingExternalImport}
            error={externalImportError}
            onClose={handleCloseExternalImport}
            onConfirmImport={handleConfirmExternalImport}
          />
        ) : null}

        {communityOpen ? (
          <CommunityHubModal
            refreshSignal={communityRefreshSignal}
            onOpenArtworkInStudio={handleOpenCommunityArtwork}
            onInstallCommunityBrush={handleInstallCommunityBrush}
          />
        ) : null}

        {publishModalOpen ? (
          <PublishCommunityModal
            projects={projects.map((p) => ({
              id: p.id,
              name: p.name,
              updatedAt: p.updatedAt,
              thumbnailDataUrl: p.thumbnailDataUrl,
              source: projectSyncMap[p.id] === 'cloud' ? 'cloud' : 'local',
            }))}
            loadProjectForPublish={handleLoadProjectForPublish}
            onPublished={() => setCommunityRefreshSignal((v) => v + 1)}
          />
        ) : null}

        {aiImageTo3DOpen ? (
          <AiImageTo3DModal
            open={aiImageTo3DOpen}
            onClose={() => setAiImageTo3DOpen(false)}
            onApplyGuide={handleApplyAiGuide}
          />
        ) : null}

        {collabDrawerOpen && collabState.roomId !== null ? (
          <CollabDrawer
            open={collabDrawerOpen}
            activeTab={collabDrawerTab}
            status={collabState.status}
            roomId={collabState.roomId}
            projectName={collabState.projectName ?? snapshot.projectName}
            shareUrl={collabState.shareUrl}
            viewerUrl={collabState.viewerUrl}
            self={collabState.self}
            peers={collabState.peers}
            followingPeerId={collabState.followingPeerId}
            rttMs={collabState.rttMs}
            chatMessages={collabState.chatMessages}
            unreadChatCount={collabState.unreadChatCount}
            error={collabActionError ?? collabState.error}
            busy={collabBusy}
            voiceState={collabVoiceState}
            onTabChange={setCollabDrawerTab}
            onClose={() => setCollabDrawerOpen(false)}
            onLeaveRoom={handleLeaveCollabRoom}
            onEndRoomForAll={handleEndCollabRoomForAll}
            onToggleFollowPeer={(peerId) => {
              const client = collabClientRef.current;
              if (!client) return;
              const nextId =
                useGuratStore.getState().collabState.followingPeerId === peerId
                  ? null
                  : peerId;
              client.setFollowingPeer(nextId);
            }}
            onSendChat={(text) => {
              collabClientRef.current?.sendChat(text);
            }}
            onJoinVoice={handleJoinVoice}
            onLeaveVoice={handleLeaveVoice}
            onToggleSelfMute={handleToggleSelfMute}
            onSetSelfVolume={handleSetSelfVolume}
            onSetMasterVolume={handleSetMasterVolume}
            onToggleDeafen={handleToggleDeafen}
            onTogglePeerMute={handleTogglePeerMute}
            onSetPeerVolume={handleSetPeerVolume}
          />
        ) : null}

        {collabModalOpen ? (
          <CollabModal
            open={collabModalOpen}
            status={collabState.status}
            roomId={collabState.roomId}
            projectName={collabState.projectName ?? snapshot.projectName}
            shareUrl={collabState.shareUrl}
            viewerUrl={collabState.viewerUrl}
            self={collabState.self}
            peers={collabState.peers}
            followingPeerId={collabState.followingPeerId}
            rttMs={collabState.rttMs}
            chatMessages={collabState.chatMessages}
            isLoggedIn={currentUser !== null}
            currentUserDisplayName={
              currentUser?.displayName ?? currentUser?.username ?? null
            }
            error={collabActionError ?? collabState.error}
            busy={collabBusy}
            onClose={() => setCollabModalOpen(false)}
            onOpenAuth={() => {
              setCollabModalOpen(false);
              openAuthModal('login');
            }}
            onCreateRoom={() => {
              void handleCreateCollabRoom();
            }}
            onJoinRoom={(input, guestName) => {
              void handleJoinCollabRoom(input, guestName);
            }}
            onLeaveRoom={handleLeaveCollabRoom}
            onEndRoomForAll={handleEndCollabRoomForAll}
            onToggleFollowPeer={(peerId) => {
              const client = collabClientRef.current;
              if (!client) return;
              const nextId =
                useGuratStore.getState().collabState.followingPeerId === peerId
                  ? null
                  : peerId;
              client.setFollowingPeer(nextId);
            }}
            onSendChat={(text) => {
              collabClientRef.current?.sendChat(text);
            }}
            voiceState={collabVoiceState}
            onJoinVoice={handleJoinVoice}
            onLeaveVoice={handleLeaveVoice}
            onToggleSelfMute={handleToggleSelfMute}
            onSetSelfVolume={handleSetSelfVolume}
            onSetMasterVolume={handleSetMasterVolume}
            onToggleDeafen={handleToggleDeafen}
            onTogglePeerMute={handleTogglePeerMute}
            onSetPeerVolume={handleSetPeerVolume}
          />
        ) : null}

        {authModalOpen ? <AuthModal /> : null}

        {releaseModalOpen ? (
          <ReleaseNotesModal
            open={releaseModalOpen}
            mode={releaseModalMode}
            currentVersion={CURRENT_VERSION}
            availableManifest={availableUpdateManifest}
            onClose={() => {
              if (releaseModalMode === 'whats-new') {
                markReleaseVersionSeen(CURRENT_VERSION);
                closeReleaseModal();
              } else {
                closeReleaseModal({ dismissLiveUpdate: true });
              }
            }}
            onUpdateNow={async (targetVersion) => {
              await activateUpdateAndReload({
                targetVersion,
                onBeforeReload: () => flushAutoSaveNow(),
              });
            }}
            onCheckForUpdates={async () => {
              if (releaseWatcherRef.current) {
                return releaseWatcherRef.current.checkNow({ force: true });
              }
              const manifest = await fetchLatestReleaseManifest();
              if (!manifest) return { status: 'error', manifest: null };
              return { status: 'up-to-date', manifest };
            }}
          />
        ) : null}
      </Suspense>
    </main>
  );
}
