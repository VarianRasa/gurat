import { create } from 'zustand';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
} from '../../engine/core/GuratEngine';
import type { ThemeMode } from '../../engine/core/types';
import type { GuideTemplate } from '../../storage/GuideTemplateSerializer';
import type {
  AuthProvidersInfo,
  AuthUser,
  CommunityTab,
} from '../../services/communityApi';
import {
  createDefaultCollabState,
  createDefaultVoiceState,
  type CollabProjectedBadge,
  type CollabStateSnapshot,
  type CollabVoiceStateSnapshot,
} from '../../engine/collab/CollabProtocol';
import {
  createDefaultAdaptiveInputSettings,
  sanitizeAdaptiveInputSettings,
  type AdaptiveInputSettings,
} from '../../engine/input/AdaptivePressureEngine';
import {
  APPEARANCE_PRESETS,
  applyAppearanceToDocument,
  buildAppearancePatchFromShadcnStyle,
  createDefaultAppearanceSettings,
  sanitizeAppearanceSettings,
  type AppearancePreset,
  type AppearanceSettings,
} from '../appearance/AppearanceSettings';
import type { ShadcnStyleId } from '../appearance/ShadcnThemes';
import type { ReleaseManifest } from '../../data/releases';
import type { Locale } from '../../i18n';
import type { AiProviderId } from '../../services/guratAi';

export type OpenPopover =
  | 'none'
  | 'brush'
  | 'color'
  | 'mirror'
  | 'primitives'
  | 'saved-guides'
  | 'shapes'
  | 'lens'
  | 'new-canvas'
  | 'app-menu'
  | 'more-menu'
  | 'plane-guides';

export type StageTab = 'groups' | 'resources' | 'environment';
export type CollabDrawerTab = 'people' | 'voice' | 'chat';
export type ReleaseModalMode = 'whats-new' | 'live-update';
export type TransformPadMode = 'joystick' | 'dpad' | 'dial';
export type Handedness = 'right' | 'left';
export type SettingsTab = 'workspace' | 'drawing' | 'canvas' | 'shortcuts' | 'ai-mcp';
export type McpBridgeStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface McpActivityEntry {
  id: string;
  timestamp: number;
  tool: string;
  summary: string;
  ok: boolean;
  durationMs?: number;
}
export type StudioHubTab =
  | 'measure'
  | 'guides-pdf'
  | 'modeling'
  | 'storyboard'
  | 'revisions'
  | 'versions';

export interface BeforeInstallPromptEvent {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  preventDefault(): void;
}

const PREFS_STORAGE_KEY = 'gurat-ui-prefs-v1';
const LIGHT_PRESET_IDS = new Set(['paper-white', 'warm-sketch', 'soft-mist', 'studio-neutral']);
const DARK_PRESET_IDS = new Set(['dark-slate', 'midnight']);

const TOAST_DURATION_MS = 2400;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let deferredPwaInstallEvent: BeforeInstallPromptEvent | null = null;

function clearToastTimer(): void {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
}

interface StoredUiPrefs {
  theme: ThemeMode;
  handedness: Handedness;
  locale: Locale;
  syncBackdropWithTheme: boolean;
  adaptiveInputSettings: AdaptiveInputSettings;
  appearanceSettings: AppearanceSettings;
}

function readStoredPrefs(): StoredUiPrefs {
  const defaults: StoredUiPrefs = {
    theme: 'light',
    handedness: 'right',
    locale: 'en',
    syncBackdropWithTheme: true,
    adaptiveInputSettings: createDefaultAdaptiveInputSettings(),
    appearanceSettings: createDefaultAppearanceSettings(),
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredUiPrefs>;
    return {
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      handedness: parsed.handedness === 'left' ? 'left' : 'right',
      locale: parsed.locale === 'id' ? 'id' : 'en',
      syncBackdropWithTheme:
        typeof parsed.syncBackdropWithTheme === 'boolean'
          ? parsed.syncBackdropWithTheme
          : true,
      adaptiveInputSettings: sanitizeAdaptiveInputSettings(parsed.adaptiveInputSettings),
      appearanceSettings: sanitizeAppearanceSettings(parsed.appearanceSettings),
    };
  } catch {
    return defaults;
  }
}

function persistStoredPrefs(prefs: StoredUiPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota / restricted environments
  }
}

export interface GuratStoreState {
  engine: GuratEngine | null;
  snapshot: EngineSnapshot;
  openPopover: OpenPopover;
  stageOpen: boolean;
  stageTab: StageTab;
  theme: ThemeMode;
  handedness: Handedness;
  locale: Locale;
  syncBackdropWithTheme: boolean;
  adaptiveInputSettings: AdaptiveInputSettings;
  appearanceSettings: AppearanceSettings;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  aiDrawerOpen: boolean;
  aiRunning: boolean;
  aiProviderId: AiProviderId;
  mcpBridgeEnabled: boolean;
  mcpBridgeStatus: McpBridgeStatus;
  mcpActivityLog: McpActivityEntry[];
  canvasesRailOpen: boolean;
  bookmarksOpen: boolean;
  timelineOpen: boolean;
  timelineOnionOpen: boolean;
  referenceBoardOpen: boolean;
  studioHubOpen: boolean;
  studioHubTab: StudioHubTab;
  layersCanvasId: string | null;
  toastMessage: string | null;
  transformPadMode: TransformPadMode;
  customBrushModalOpen: boolean;
  editingBrushId: string | null;
  externalImportOpen: boolean;
  currentUser: AuthUser | null;
  authProviders: AuthProvidersInfo | null;
  authModalOpen: boolean;
  authModalMode: 'login' | 'register';
  communityOpen: boolean;
  communityInitialTab: CommunityTab;
  communityCreatorUsername: string | null;
  publishModalOpen: boolean;
  publishInitialKind: 'artwork' | 'brush';
  publishInitialBrushId: string | null;
  guideTemplates: GuideTemplate[];
  aiImageTo3DOpen: boolean;
  pwaInstallAvailable: boolean;
  collabModalOpen: boolean;
  collabDrawerOpen: boolean;
  collabDrawerTab: CollabDrawerTab;
  collabState: CollabStateSnapshot;
  collabBadges: CollabProjectedBadge[];
  collabVoiceState: CollabVoiceStateSnapshot;
  releaseModalOpen: boolean;
  releaseModalMode: ReleaseModalMode;
  availableUpdateManifest: ReleaseManifest | null;
  dismissedUpdateBuildId: string | null;
  attachEngine(engine: GuratEngine): () => void;
  setOpenPopover(p: OpenPopover): void;
  togglePopover(p: Exclude<OpenPopover, 'none'>): void;
  setStageOpen(open: boolean): void;
  setStageTab(tab: StageTab): void;
  setCanvasesRailOpen(open: boolean): void;
  toggleCanvasesRail(): void;
  setBookmarksOpen(open: boolean): void;
  toggleBookmarks(): void;
  setTimelineOpen(open: boolean): void;
  toggleTimeline(): void;
  setTimelineOnionOpen(open: boolean): void;
  setReferenceBoardOpen(open: boolean): void;
  toggleReferenceBoard(): void;
  setStudioHubOpen(open: boolean): void;
  setStudioHubTab(tab: StudioHubTab): void;
  openStudioHub(tab?: StudioHubTab): void;
  setLayersCanvasId(id: string | null): void;
  showToast(msg: string): void;
  clearToast(): void;
  setTransformPadMode(mode: TransformPadMode): void;
  toggleTheme(): void;
  setTheme(t: ThemeMode): void;
  setHandedness(h: Handedness): void;
  setLocale(locale: Locale): void;
  setAiDrawerOpen(open: boolean): void;
  toggleAiDrawer(): void;
  setAiRunning(running: boolean): void;
  setAiProviderId(id: AiProviderId): void;
  setMcpBridgeEnabled(enabled: boolean): void;
  setMcpBridgeStatus(status: McpBridgeStatus): void;
  appendMcpActivity(entry: Omit<McpActivityEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: number }): void;
  clearMcpActivity(): void;
  setSyncBackdropWithTheme(sync: boolean): void;
  updateAdaptiveInputSettings(patch: Partial<AdaptiveInputSettings>): void;
  resetAdaptiveInputSettings(): void;
  updateAppearanceSettings(patch: Partial<AppearanceSettings>): void;
  applyAppearancePreset(presetId: AppearancePreset['id']): void;
  applyShadcnStyle(styleId: ShadcnStyleId): void;
  resetAppearanceSettings(): void;
  setSettingsOpen(open: boolean): void;
  setSettingsTab(tab: SettingsTab): void;
  openSettings(tab?: SettingsTab): void;
  openCustomBrushStudio(sourceBrushId?: string | null): void;
  closeCustomBrushStudio(): void;
  setExternalImportOpen(open: boolean): void;
  setCurrentUser(user: AuthUser | null): void;
  setAuthProviders(providers: AuthProvidersInfo | null): void;
  openAuthModal(mode?: 'login' | 'register'): void;
  closeAuthModal(): void;
  openCommunity(tab?: CommunityTab, creatorUsername?: string | null): void;
  closeCommunity(): void;
  openPublishModal(kind?: 'artwork' | 'brush', brushId?: string | null): void;
  closePublishModal(): void;
  setGuideTemplates(templates: GuideTemplate[]): void;
  setAiImageTo3DOpen(open: boolean): void;
  setPwaInstallEvent(ev: BeforeInstallPromptEvent | null): void;
  triggerPwaInstall(): Promise<boolean>;
  setCollabModalOpen(open: boolean): void;
  setCollabDrawerOpen(open: boolean): void;
  toggleCollabDrawer(): void;
  setCollabDrawerTab(tab: CollabDrawerTab): void;
  setCollabState(state: CollabStateSnapshot): void;
  setCollabBadges(badges: CollabProjectedBadge[]): void;
  setCollabVoiceState(state: CollabVoiceStateSnapshot): void;
  openReleaseModal(mode?: ReleaseModalMode): void;
  closeReleaseModal(options?: { dismissLiveUpdate?: boolean }): void;
  setAvailableUpdate(
    manifest: ReleaseManifest | null,
    options?: { openModal?: boolean },
  ): void;
}

function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
}

function applyHandednessToDocument(handedness: Handedness): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.handedness = handedness;
  }
}

function applyLocaleToDocument(locale: Locale): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

const MAX_MCP_ACTIVITY_LOG = 100;

function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

function syncSceneBackdropForTheme(
  engine: GuratEngine | null,
  snapshot: EngineSnapshot,
  theme: ThemeMode,
  enabled: boolean,
): void {
  if (!enabled || !engine || typeof engine.applyEnvironmentPreset !== 'function') {
    return;
  }
  const currentPreset = snapshot.environment.presetId;
  if (theme === 'dark' && LIGHT_PRESET_IDS.has(currentPreset)) {
    engine.applyEnvironmentPreset('dark-slate');
  } else if (theme === 'light' && DARK_PRESET_IDS.has(currentPreset)) {
    engine.applyEnvironmentPreset('paper-white');
  }
}

const initialPrefs = readStoredPrefs();
applyThemeToDocument(initialPrefs.theme);
applyHandednessToDocument(initialPrefs.handedness);
applyLocaleToDocument(initialPrefs.locale);
applyAppearanceToDocument(initialPrefs.appearanceSettings, initialPrefs.theme);

export const useGuratStore = create<GuratStoreState>((set, get) => ({
  engine: null,
  snapshot: createDefaultEngineSnapshot(),
  openPopover: 'none',
  stageOpen: false,
  stageTab: 'groups',
  theme: initialPrefs.theme,
  handedness: initialPrefs.handedness,
  locale: initialPrefs.locale,
  syncBackdropWithTheme: initialPrefs.syncBackdropWithTheme,
  adaptiveInputSettings: initialPrefs.adaptiveInputSettings,
  appearanceSettings: initialPrefs.appearanceSettings,
  settingsOpen: false,
  settingsTab: 'workspace',
  aiDrawerOpen: false,
  aiRunning: false,
  aiProviderId: 'gurat-free',
  mcpBridgeEnabled: false,
  mcpBridgeStatus: 'disconnected',
  mcpActivityLog: [],
  canvasesRailOpen: false,
  bookmarksOpen: false,
  timelineOpen: false,
  timelineOnionOpen: false,
  referenceBoardOpen: false,
  studioHubOpen: false,
  studioHubTab: 'measure',
  layersCanvasId: null,
  toastMessage: null,
  transformPadMode: 'joystick',
  customBrushModalOpen: false,
  editingBrushId: null,
  externalImportOpen: false,
  currentUser: null,
  authProviders: null,
  authModalOpen: false,
  authModalMode: 'login',
  communityOpen: false,
  communityInitialTab: 'artworks',
  communityCreatorUsername: null,
  publishModalOpen: false,
  publishInitialKind: 'artwork',
  publishInitialBrushId: null,
  guideTemplates: [],
  aiImageTo3DOpen: false,
  pwaInstallAvailable: false,
  collabModalOpen: false,
  collabDrawerOpen: false,
  collabDrawerTab: 'people',
  collabState: createDefaultCollabState(),
  collabBadges: [],
  collabVoiceState: createDefaultVoiceState(),
  releaseModalOpen: false,
  releaseModalMode: 'whats-new',
  availableUpdateManifest: null,
  dismissedUpdateBuildId: null,

  attachEngine(engine) {
    applyThemeToDocument(get().theme);
    applyHandednessToDocument(get().handedness);
    applyAppearanceToDocument(get().appearanceSettings, get().theme);
    const savedAdaptive = sanitizeAdaptiveInputSettings(get().adaptiveInputSettings);
    engine.setAdaptiveInputSettings?.(savedAdaptive);
    set({
      engine,
      snapshot: engine.getSnapshot(),
      adaptiveInputSettings: savedAdaptive,
    });

    const unsubSnapshot = engine.events.on('snapshot', (snapshot) => {
      if (get().engine !== engine) return;
      const currentLayersId = get().layersCanvasId;
      const staleLayers =
        currentLayersId !== null &&
        !snapshot.canvases.some((canvas) => canvas.id === currentLayersId);
      set(staleLayers ? { snapshot, layersCanvasId: null } : { snapshot });
    });

    const unsubStrokeStart = engine.events.on('strokeStart', () => {
      if (get().engine !== engine) return;
      if (get().openPopover !== 'none' || get().layersCanvasId !== null) {
        set({ openPopover: 'none', layersCanvasId: null });
      }
    });

    const unsubToast = engine.events.on('toast', ({ message }) => {
      if (get().engine !== engine) return;
      get().showToast(message);
    });

    return () => {
      unsubSnapshot();
      unsubStrokeStart();
      unsubToast();
      if (get().engine === engine) {
        clearToastTimer();
        set({ engine: null, toastMessage: null });
      }
    };
  },

  setOpenPopover(openPopover) {
    if (get().openPopover !== openPopover) {
      set({ openPopover });
    }
  },

  togglePopover(popover) {
    set((state) => ({
      openPopover: state.openPopover === popover ? 'none' : popover,
    }));
  },

  setStageOpen(stageOpen) {
    if (stageOpen && isNarrowViewport()) {
      set((state) => ({
        stageOpen: true,
        canvasesRailOpen: false,
        layersCanvasId: null,
        ...(state.openPopover === 'new-canvas' ? { openPopover: 'none' as const } : {}),
      }));
      return;
    }
    set({ stageOpen });
  },

  setStageTab(stageTab) {
    set({ stageTab });
  },

  setCanvasesRailOpen(canvasesRailOpen) {
    const closeStage = canvasesRailOpen && isNarrowViewport();
    set((state) => ({
      canvasesRailOpen,
      ...(closeStage ? { stageOpen: false } : {}),
      ...(canvasesRailOpen
        ? {}
        : {
            layersCanvasId: null,
            ...(state.openPopover === 'new-canvas' ? { openPopover: 'none' as const } : {}),
          }),
    }));
  },

  toggleCanvasesRail() {
    const next = !get().canvasesRailOpen;
    get().setCanvasesRailOpen(next);
  },

  setBookmarksOpen(bookmarksOpen) {
    set(
      bookmarksOpen
        ? { bookmarksOpen: true, timelineOpen: false, timelineOnionOpen: false }
        : { bookmarksOpen: false },
    );
  },

  setReferenceBoardOpen(referenceBoardOpen) {
    set({ referenceBoardOpen });
  },

  toggleReferenceBoard() {
    set((state) => ({ referenceBoardOpen: !state.referenceBoardOpen }));
  },

  setStudioHubOpen(studioHubOpen) {
    set({ studioHubOpen });
  },

  setStudioHubTab(studioHubTab) {
    set({ studioHubTab });
  },

  openStudioHub(tab) {
    set((state) => ({
      studioHubOpen: true,
      studioHubTab: tab ?? state.studioHubTab,
      openPopover: 'none',
    }));
  },

  toggleBookmarks() {
    get().setBookmarksOpen(!get().bookmarksOpen);
  },

  setTimelineOpen(timelineOpen) {
    set(
      timelineOpen
        ? { timelineOpen: true, bookmarksOpen: false }
        : { timelineOpen: false, timelineOnionOpen: false },
    );
  },

  toggleTimeline() {
    get().setTimelineOpen(!get().timelineOpen);
  },

  setTimelineOnionOpen(timelineOnionOpen) {
    set({ timelineOnionOpen });
  },

  setLayersCanvasId(layersCanvasId) {
    set({ layersCanvasId });
  },

  showToast(msg) {
    const trimmed = msg.trim();
    if (!trimmed) return;
    clearToastTimer();
    set({ toastMessage: trimmed });
    toastTimer = setTimeout(() => {
      toastTimer = null;
      set({ toastMessage: null });
    }, TOAST_DURATION_MS);
  },

  clearToast() {
    clearToastTimer();
    set({ toastMessage: null });
  },

  setTransformPadMode(transformPadMode) {
    set({ transformPadMode });
  },

  toggleTheme() {
    const next: ThemeMode = get().theme === 'light' ? 'dark' : 'light';
    get().setTheme(next);
  },

  setTheme(theme) {
    applyThemeToDocument(theme);
    const {
      engine,
      snapshot,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    } = get();
    applyAppearanceToDocument(appearanceSettings, theme);
    set({ theme });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    });
    syncSceneBackdropForTheme(engine, snapshot, theme, syncBackdropWithTheme);
  },

  setHandedness(handedness) {
    applyHandednessToDocument(handedness);
    const { theme, locale, syncBackdropWithTheme, adaptiveInputSettings, appearanceSettings } =
      get();
    set({ handedness });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    });
  },

  setLocale(locale) {
    applyLocaleToDocument(locale);
    const { theme, handedness, syncBackdropWithTheme, adaptiveInputSettings, appearanceSettings } =
      get();
    set({ locale });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    });
  },

  setAiDrawerOpen(aiDrawerOpen) {
    set(aiDrawerOpen ? { aiDrawerOpen: true, openPopover: 'none' } : { aiDrawerOpen: false });
  },

  toggleAiDrawer() {
    get().setAiDrawerOpen(!get().aiDrawerOpen);
  },

  setAiRunning(aiRunning) {
    set({ aiRunning });
  },

  setAiProviderId(aiProviderId) {
    set({ aiProviderId });
  },

  setMcpBridgeEnabled(mcpBridgeEnabled) {
    set({ mcpBridgeEnabled });
  },

  setMcpBridgeStatus(mcpBridgeStatus) {
    set({ mcpBridgeStatus });
  },

  appendMcpActivity(entry) {
    const record: McpActivityEntry = {
      id:
        entry.id ??
        `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: entry.timestamp ?? Date.now(),
      tool: entry.tool,
      summary: entry.summary,
      ok: entry.ok,
      ...(typeof entry.durationMs === 'number' ? { durationMs: entry.durationMs } : {}),
    };
    set((state) => ({
      mcpActivityLog: [record, ...state.mcpActivityLog].slice(0, MAX_MCP_ACTIVITY_LOG),
    }));
  },

  clearMcpActivity() {
    set({ mcpActivityLog: [] });
  },

  setSyncBackdropWithTheme(syncBackdropWithTheme) {
    const {
      theme,
      handedness,
      locale,
      engine,
      snapshot,
      adaptiveInputSettings,
      appearanceSettings,
    } = get();
    set({ syncBackdropWithTheme });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    });
    if (syncBackdropWithTheme) {
      syncSceneBackdropForTheme(engine, snapshot, theme, true);
    }
  },

  updateAdaptiveInputSettings(patch) {
    const {
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
      engine,
    } = get();
    const next = sanitizeAdaptiveInputSettings({
      ...adaptiveInputSettings,
      ...patch,
    });
    set({ adaptiveInputSettings: next });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings: next,
      appearanceSettings,
    });
    engine?.setAdaptiveInputSettings?.(next);
  },

  resetAdaptiveInputSettings() {
    const { theme, handedness, locale, syncBackdropWithTheme, appearanceSettings, engine } = get();
    const next = createDefaultAdaptiveInputSettings();
    set({ adaptiveInputSettings: next });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings: next,
      appearanceSettings,
    });
    engine?.setAdaptiveInputSettings?.(next);
  },

  updateAppearanceSettings(patch) {
    const {
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings,
    } = get();
    const next = sanitizeAppearanceSettings({
      ...appearanceSettings,
      ...patch,
    });
    applyAppearanceToDocument(next, theme);
    set({ appearanceSettings: next });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings: next,
    });
  },

  applyAppearancePreset(presetId) {
    const preset = APPEARANCE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    get().updateAppearanceSettings(preset.settings);
  },

  applyShadcnStyle(styleId) {
    get().updateAppearanceSettings(buildAppearancePatchFromShadcnStyle(styleId));
  },

  resetAppearanceSettings() {
    const { theme, handedness, locale, syncBackdropWithTheme, adaptiveInputSettings } = get();
    const next = createDefaultAppearanceSettings();
    applyAppearanceToDocument(next, theme);
    set({ appearanceSettings: next });
    persistStoredPrefs({
      theme,
      handedness,
      locale,
      syncBackdropWithTheme,
      adaptiveInputSettings,
      appearanceSettings: next,
    });
  },

  setSettingsOpen(settingsOpen) {
    set(settingsOpen ? { settingsOpen: true, openPopover: 'none' } : { settingsOpen: false });
  },

  setSettingsTab(settingsTab) {
    set({ settingsTab });
  },

  openSettings(tab) {
    set((state) => ({
      settingsOpen: true,
      settingsTab: tab ?? state.settingsTab,
      openPopover: 'none',
    }));
  },

  openCustomBrushStudio(sourceBrushId = null) {
    set({
      customBrushModalOpen: true,
      editingBrushId: sourceBrushId ?? null,
      openPopover: 'none',
    });
  },

  closeCustomBrushStudio() {
    set({
      customBrushModalOpen: false,
      editingBrushId: null,
    });
  },

  setExternalImportOpen(externalImportOpen) {
    if (get().externalImportOpen !== externalImportOpen) {
      set({ externalImportOpen });
    }
  },

  setCurrentUser(currentUser) {
    set({ currentUser });
  },

  setAuthProviders(authProviders) {
    set({ authProviders });
  },

  openAuthModal(mode = 'login') {
    set({
      authModalOpen: true,
      authModalMode: mode,
      openPopover: 'none',
    });
  },

  closeAuthModal() {
    set({ authModalOpen: false });
  },

  openCommunity(tab = 'artworks', creatorUsername = null) {
    set({
      communityOpen: true,
      communityInitialTab: tab,
      communityCreatorUsername: creatorUsername,
      openPopover: 'none',
    });
  },

  closeCommunity() {
    set({ communityOpen: false });
  },

  openPublishModal(kind = 'artwork', brushId = null) {
    set({
      publishModalOpen: true,
      publishInitialKind: kind,
      publishInitialBrushId: brushId,
      openPopover: 'none',
    });
  },

  closePublishModal() {
    set({
      publishModalOpen: false,
      publishInitialBrushId: null,
    });
  },

  setGuideTemplates(guideTemplates) {
    set({ guideTemplates });
  },

  setAiImageTo3DOpen(aiImageTo3DOpen) {
    set(
      aiImageTo3DOpen
        ? { aiImageTo3DOpen: true, openPopover: 'none' }
        : { aiImageTo3DOpen: false },
    );
  },

  setPwaInstallEvent(ev) {
    deferredPwaInstallEvent = ev;
    set({ pwaInstallAvailable: ev !== null });
  },

  async triggerPwaInstall() {
    const ev = deferredPwaInstallEvent;
    if (!ev) return false;
    deferredPwaInstallEvent = null;
    set({ pwaInstallAvailable: false });
    try {
      await ev.prompt();
      const choice = await ev.userChoice;
      return choice?.outcome === 'accepted';
    } catch {
      return false;
    }
  },

  setCollabModalOpen(collabModalOpen) {
    set(
      collabModalOpen
        ? { collabModalOpen: true, openPopover: 'none' }
        : { collabModalOpen: false },
    );
  },

  setCollabDrawerOpen(collabDrawerOpen) {
    set(
      collabDrawerOpen
        ? { collabDrawerOpen: true, collabModalOpen: false, openPopover: 'none' }
        : { collabDrawerOpen: false },
    );
  },

  toggleCollabDrawer() {
    set((state) => {
      if (state.collabDrawerOpen) {
        return { collabDrawerOpen: false };
      }
      const nextTab: CollabDrawerTab =
        state.collabState.unreadChatCount > 0 ? 'chat' : state.collabDrawerTab;
      return {
        collabDrawerOpen: true,
        collabDrawerTab: nextTab,
        collabModalOpen: false,
        openPopover: 'none',
      };
    });
  },

  setCollabDrawerTab(collabDrawerTab) {
    set({ collabDrawerTab });
  },

  setCollabState(collabState) {
    set({ collabState });
  },

  setCollabBadges(collabBadges) {
    set({ collabBadges });
  },

  setCollabVoiceState(collabVoiceState) {
    set({ collabVoiceState });
  },

  openReleaseModal(mode) {
    set((state) => ({
      releaseModalOpen: true,
      releaseModalMode:
        mode ?? (state.availableUpdateManifest ? 'live-update' : 'whats-new'),
      openPopover: 'none',
    }));
  },

  closeReleaseModal(options) {
    set((state) => ({
      releaseModalOpen: false,
      ...(options?.dismissLiveUpdate && state.availableUpdateManifest
        ? {
            dismissedUpdateBuildId: `${state.availableUpdateManifest.latestVersion}::${state.availableUpdateManifest.buildId}`,
          }
        : {}),
    }));
  },

  setAvailableUpdate(manifest, options) {
    set((state) => {
      if (!manifest) {
        return {
          availableUpdateManifest: null,
          dismissedUpdateBuildId: null,
        };
      }
      const key = `${manifest.latestVersion}::${manifest.buildId}`;
      const shouldOpen =
        options?.openModal === true && state.dismissedUpdateBuildId !== key;
      return {
        availableUpdateManifest: manifest,
        ...(shouldOpen
          ? {
              releaseModalOpen: true,
              releaseModalMode: 'live-update' as const,
              openPopover: 'none' as const,
            }
          : {}),
      };
    });
  },
}));
