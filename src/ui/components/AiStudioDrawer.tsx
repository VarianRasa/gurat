import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  FileText,
  Globe,
  GripHorizontal,
  History,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  PenTool,
  Plug,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { LiveEngineExecutor } from '../../engine/ai/LiveEngineExecutor';
import type { ToolImagePayload } from '../../engine/ai/types';
import { useI18n, type TranslationKey } from '../../i18n';
import {
  DEFAULT_OPENROUTER_MODEL,
  discoverProviderModels,
  fetchFreeAiStatus,
  readByokApiKey,
  readByokConfig,
  readOllamaConfig,
  resolveProviderCapabilities,
  runGuratAiTurn,
  saveByokConfig,
  saveOllamaConfig,
  type AiChatMessage,
  type AiFileAttachment,
  type AiLoopStepInfo,
  type AiPermissionMode,
  type AiProviderId,
  type FreeAiStatusResponse,
  type ProviderModelInfo,
  type ReasoningLevel,
  type ToolApprovalRequest,
} from '../../services/guratAi';
import {
  OFFLINE_ART_RECIPES,
  runOfflineArtRecipe,
  type OfflineArtRecipeId,
} from '../../services/offlineArtHelper';
import {
  createAiSessionId,
  deleteAiChatSession,
  deriveAiSessionTitle,
  formatAiSessionTimestamp,
  loadActiveAiSessionId,
  loadAiChatSessions,
  saveActiveAiSessionId,
  upsertAiChatSession,
  type AiChatSession,
} from '../../services/aiChatHistory';
import { readStoredOpenRouterKey } from '../../services/openRouterOAuth';
import { useGuratStore } from '../store/useGuratStore';

export interface AiStudioDrawerProps {
  executor: LiveEngineExecutor | null;
  suppressEscape?: boolean;
}

interface DrawerMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: AiFileAttachment[];
  steps?: AiLoopStepInfo[];
  undoableMutations?: number;
  errorCode?: string;
  error?: string;
  resetAt?: string;
  retryPrompt?: string;
  retryAttachments?: AiFileAttachment[];
}

interface PendingApprovalState {
  request: ToolApprovalRequest;
  resolve: (approved: boolean) => void;
}

const FREE_MODEL_KEY = 'gurat-ai-free-model-v1';
const PERMISSION_MODE_KEY = 'gurat-ai-permission-mode-v1';
const MAX_REFERENCE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOC_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_REFERENCE_EDGE_PX = 768;
const ALLOWED_REFERENCE_MIME_RE = /^image\/(png|jpeg|webp)$/i;
const ALLOWED_TEXT_EXT_RE = /\.(txt|md|json|csv|svg|obj|gurat|yaml|yml|xml|ts|tsx|js|jsx|py)$/i;
const ALLOWED_TEXT_MIME_RE = /^(text\/(markdown|csv|xml|javascript)|application\/(json|xml|yaml)|image\/svg\+xml)$/i;

function readStoredFreeModel(): string {
  try {
    return window.localStorage.getItem(FREE_MODEL_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function saveStoredFreeModel(modelId: string): void {
  try {
    if (modelId.trim()) window.localStorage.setItem(FREE_MODEL_KEY, modelId.trim());
    else window.localStorage.removeItem(FREE_MODEL_KEY);
  } catch {
    // ignore storage failures
  }
}

function readStoredPermissionMode(): AiPermissionMode {
  try {
    const val = window.localStorage.getItem(PERMISSION_MODE_KEY);
    if (val === 'ask' || val === 'auto' || val === 'full-access') return val;
  } catch {
    // ignore
  }
  return 'auto';
}

function saveStoredPermissionMode(mode: AiPermissionMode): void {
  try {
    window.localStorage.setItem(PERMISSION_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Invalid FileReader result'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Invalid FileReader text result'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('File read error'));
    reader.readAsText(file);
  });
}

function parseDataUrlParts(
  dataUrl: string,
): { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string } | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  return {
    mimeType: m[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp',
    base64: m[2],
  };
}

async function prepareAttachmentFile(
  file: File,
  opts: { supportsVision: boolean; supportsDocuments: boolean },
): Promise<{ ok: true; attachment: AiFileAttachment } | { ok: false; errorKey: TranslationKey }> {
  const mimeLower = (file.type || '').toLowerCase();
  const name = file.name || 'attachment';

  // 1. Image attachment (PNG / JPEG / WebP)
  if (ALLOWED_REFERENCE_MIME_RE.test(mimeLower)) {
    if (!opts.supportsVision) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageInvalidType' };
    }
    if (file.size > MAX_REFERENCE_FILE_BYTES) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageTooLarge' };
    }

    let rawDataUrl: string;
    try {
      rawDataUrl = await readFileAsDataUrl(file);
    } catch {
      return { ok: false, errorKey: 'ai.drawer.referenceImageReadError' };
    }

    const rawParts = parseDataUrlParts(rawDataUrl);
    if (!rawParts) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageInvalidType' };
    }

    const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
    if (!isJsdom && typeof window !== 'undefined' && typeof Image !== 'undefined' && typeof document !== 'undefined') {
      try {
        const scaled = await new Promise<AiFileAttachment | null>((resolve) => {
          const img = new Image();
          const timer = window.setTimeout(() => resolve(null), 3000);
          img.onload = () => {
            window.clearTimeout(timer);
            const origW = img.naturalWidth || img.width;
            const origH = img.naturalHeight || img.height;
            if (!origW || !origH) {
              resolve(null);
              return;
            }
            const scale = Math.min(1, MAX_REFERENCE_EDGE_PX / Math.max(origW, origH));
            const targetW = Math.max(1, Math.round(origW * scale));
            const targetH = Math.max(1, Math.round(origH * scale));
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.drawImage(img, 0, 0, targetW, targetH);
            const encoded = canvas.toDataURL('image/jpeg', 0.82);
            const encodedParts = parseDataUrlParts(encoded);
            if (!encodedParts) {
              resolve(null);
              return;
            }
            resolve({
              name,
              mimeType: encodedParts.mimeType,
              sizeBytes: file.size,
              kind: 'image',
              base64: encodedParts.base64,
              dataUrl: encoded,
              width: targetW,
              height: targetH,
            });
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            resolve(null);
          };
          img.src = rawDataUrl;
        });
        if (scaled) {
          return { ok: true, attachment: scaled };
        }
      } catch {
        // Fallback below
      }
    }

    return {
      ok: true,
      attachment: {
        name,
        mimeType: rawParts.mimeType,
        sizeBytes: file.size,
        kind: 'image',
        base64: rawParts.base64,
        dataUrl: rawDataUrl,
      },
    };
  }

  // 2. PDF Document attachment (Claude / Gemini)
  if (mimeLower === 'application/pdf' || /\.pdf$/i.test(name)) {
    if (!opts.supportsDocuments) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageInvalidType' };
    }
    if (file.size > MAX_DOC_FILE_BYTES) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageTooLarge' };
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      return {
        ok: true,
        attachment: {
          name,
          mimeType: 'application/pdf',
          sizeBytes: file.size,
          kind: 'document',
          base64,
        },
      };
    } catch {
      return { ok: false, errorKey: 'ai.drawer.referenceImageReadError' };
    }
  }

  // 3. Structured text / spec / SVG / OBJ / .gurat attachment (supported by ALL network providers)
  const isTextAsset =
    ALLOWED_TEXT_MIME_RE.test(mimeLower) ||
    (ALLOWED_TEXT_EXT_RE.test(name) && mimeLower !== 'text/plain') ||
    (mimeLower === 'text/plain' && /\.(md|json|csv|svg|obj|gurat|yaml|yml)$/i.test(name));

  if (isTextAsset) {
    if (file.size > MAX_DOC_FILE_BYTES) {
      return { ok: false, errorKey: 'ai.drawer.referenceImageTooLarge' };
    }
    try {
      const textContent = await readFileAsText(file);
      return {
        ok: true,
        attachment: {
          name,
          mimeType: mimeLower || 'text/plain',
          sizeBytes: file.size,
          kind: 'text',
          textContent,
        },
      };
    } catch {
      return { ok: false, errorKey: 'ai.drawer.referenceImageReadError' };
    }
  }

  return { ok: false, errorKey: 'ai.drawer.referenceImageInvalidType' };
}

const OPENROUTER_MODEL_KEY = 'gurat-ai-openrouter-model-v1';

const PROVIDER_OPTIONS: ReadonlyArray<{ id: AiProviderId; labelKey: TranslationKey }> = [
  { id: 'gurat-free', labelKey: 'ai.drawer.provider.gurat-free' },
  { id: 'openrouter-oauth', labelKey: 'ai.drawer.provider.openrouter-oauth' },
  { id: 'byok', labelKey: 'ai.drawer.provider.byok' },
  { id: 'local-ollama', labelKey: 'ai.drawer.provider.local-ollama' },
  { id: 'offline-helper', labelKey: 'ai.drawer.provider.offline-helper' },
];

const SWITCH_ALTERNATIVES: ReadonlyArray<{ id: AiProviderId; labelKey: TranslationKey }> = [
  { id: 'openrouter-oauth', labelKey: 'ai.drawer.provider.openrouter-oauth' },
  { id: 'byok', labelKey: 'ai.drawer.provider.byok' },
  { id: 'local-ollama', labelKey: 'ai.drawer.provider.local-ollama' },
  { id: 'offline-helper', labelKey: 'ai.drawer.provider.offline-helper' },
];

const STARTER_PROMPTS: ReadonlyArray<{ labelKey: TranslationKey; promptKey: TranslationKey }> = [
  { labelKey: 'ai.starter.isoRoom.label', promptKey: 'ai.starter.isoRoom.prompt' },
  { labelKey: 'ai.starter.layered2d.label', promptKey: 'ai.starter.layered2d.prompt' },
  { labelKey: 'ai.starter.lighting.label', promptKey: 'ai.starter.lighting.prompt' },
];

function createMessageId(): string {
  return `ai-msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readOpenRouterModel(): string {
  try {
    const val = window.localStorage.getItem(OPENROUTER_MODEL_KEY);
    return val && val.trim().length > 0 ? val.trim() : DEFAULT_OPENROUTER_MODEL;
  } catch {
    return DEFAULT_OPENROUTER_MODEL;
  }
}

function saveOpenRouterModel(modelId: string): void {
  try {
    if (modelId.trim()) window.localStorage.setItem(OPENROUTER_MODEL_KEY, modelId.trim());
  } catch {
    // ignore
  }
}

function formatResetTime(raw?: string): string {
  if (!raw) return 'UTC 00:00';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  return false;
}

export function AiStudioDrawer({ executor, suppressEscape = false }: AiStudioDrawerProps) {
  const { locale, t } = useI18n();
  const idPrefix = useId();

  const engine = useGuratStore((s) => s.engine);
  const canUndo = useGuratStore((s) => s.snapshot.canUndo);
  const handedness = useGuratStore((s) => s.handedness);
  const aiProviderId = useGuratStore((s) => s.aiProviderId);
  const settingsOpen = useGuratStore((s) => s.settingsOpen);
  const mcpBridgeStatus = useGuratStore((s) => s.mcpBridgeStatus);
  const mcpBridgeEnabled = useGuratStore((s) => s.mcpBridgeEnabled);
  const currentUser = useGuratStore((s) => s.currentUser);
  const setAiDrawerOpen = useGuratStore((s) => s.setAiDrawerOpen);
  const setAiRunning = useGuratStore((s) => s.setAiRunning);
  const setAiProviderId = useGuratStore((s) => s.setAiProviderId);
  const openSettings = useGuratStore((s) => s.openSettings);
  const showToast = useGuratStore((s) => s.showToast);

  const isLeftHanded = handedness === 'left';

  const [sessions, setSessions] = useState<AiChatSession[]>(() => loadAiChatSessions());
  const sessionsRef = useRef<AiChatSession[]>(sessions);
  sessionsRef.current = sessions;
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const savedSessions = loadAiChatSessions();
    const storedActive = loadActiveAiSessionId();
    if (storedActive && savedSessions.some((s) => s.id === storedActive)) {
      return storedActive;
    }
    return createAiSessionId();
  });
  const [messages, setMessages] = useState<DrawerMessage[]>(() => {
    const savedSessions = loadAiChatSessions();
    const storedActive = loadActiveAiSessionId();
    const matched = storedActive ? savedSessions.find((s) => s.id === storedActive) : undefined;
    return matched ? (matched.messages as DrawerMessage[]) : [];
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [undoneMessageIds, setUndoneMessageIds] = useState<ReadonlySet<string>>(() => new Set());
  const [draft, setDraft] = useState('');
  const [includeViewport, setIncludeViewport] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<AiFileAttachment[]>([]);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [activeSteps, setActiveSteps] = useState<AiLoopStepInfo[]>([]);
  const [activeStepTool, setActiveStepTool] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalState | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [freeStatus, setFreeStatus] = useState<FreeAiStatusResponse | null>(null);
  const [freeStatusError, setFreeStatusError] = useState(false);
  const [freeStatusLoading, setFreeStatusLoading] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  // Per-provider dynamic capability & model state
  const [selectedFreeModel, setSelectedFreeModel] = useState<string>(() => readStoredFreeModel());
  const [selectedOpenRouterModel, setSelectedOpenRouterModel] = useState<string>(() => readOpenRouterModel());
  const [byokConfigVersion, setByokConfigVersion] = useState(0);
  const [discoveredModelsByProvider, setDiscoveredModelsByProvider] = useState<
    Record<string, ProviderModelInfo[]>
  >({});
  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [reasoningLevel, setReasoningLevel] = useState<ReasoningLevel>('off');
  const [permissionMode, setPermissionMode] = useState<AiPermissionMode>(() =>
    readStoredPermissionMode(),
  );
  const [temperature, setTemperature] = useState<number>(0.2);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);

  const [panelOffset, setPanelOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);

  const panelRef = useRef<HTMLElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    baseRect: { left: number; top: number; width: number; height: number };
  } | null>(null);

  const byokConfig = useMemo(() => readByokConfig(), [settingsOpen, byokConfigVersion]);
  const ollamaConfig = useMemo(() => readOllamaConfig(), [settingsOpen, byokConfigVersion]);

  const discoveryCacheKey =
    aiProviderId === 'byok'
      ? `byok:${byokConfig.vendor}:${byokConfig.baseUrl ?? ''}`
      : aiProviderId === 'local-ollama'
        ? `ollama:${ollamaConfig.baseUrl}`
        : aiProviderId;

  const capabilities = useMemo(
    () =>
      resolveProviderCapabilities(aiProviderId, {
        freeStatus,
        selectedFreeModel,
        openRouterModel: selectedOpenRouterModel,
        byokConfig,
        ollamaConfig,
        discoveredModels: discoveredModelsByProvider[discoveryCacheKey],
      }),
    [
      aiProviderId,
      freeStatus,
      selectedFreeModel,
      selectedOpenRouterModel,
      byokConfig,
      ollamaConfig,
      discoveredModelsByProvider,
      discoveryCacheKey,
    ],
  );

  const visionSupported = capabilities.supportsVision;

  const refreshModelsForActiveProvider = useCallback(async () => {
    if (aiProviderId === 'offline-helper') return;
    setDiscoveringModels(true);
    try {
      const apiKey =
        aiProviderId === 'byok'
          ? readByokApiKey() ?? ''
          : aiProviderId === 'openrouter-oauth'
            ? readStoredOpenRouterKey() ?? ''
            : undefined;
      const result = await discoverProviderModels(aiProviderId, {
        byokConfig,
        apiKey,
        ollamaBaseUrl: ollamaConfig.baseUrl,
      });
      if (result.models.length > 0) {
        setDiscoveredModelsByProvider((prev) => ({
          ...prev,
          [discoveryCacheKey]: result.models,
        }));
      }
    } finally {
      setDiscoveringModels(false);
    }
  }, [aiProviderId, byokConfig, ollamaConfig.baseUrl, discoveryCacheKey]);

  const handleSelectModel = (nextModelId: string) => {
    const trimmed = nextModelId.trim();
    if (!trimmed) return;
    const picked = capabilities.models.find((m) => m.id === trimmed);
    if (aiProviderId === 'gurat-free') {
      setSelectedFreeModel(trimmed);
      saveStoredFreeModel(trimmed);
    } else if (aiProviderId === 'openrouter-oauth') {
      setSelectedOpenRouterModel(trimmed);
      saveOpenRouterModel(trimmed);
    } else if (aiProviderId === 'byok') {
      saveByokConfig({
        ...byokConfig,
        model: trimmed,
        ...(picked ? { supportsVision: picked.supportsVision } : {}),
      });
      setByokConfigVersion((v) => v + 1);
    } else if (aiProviderId === 'local-ollama') {
      saveOllamaConfig({
        ...ollamaConfig,
        model: trimmed,
        ...(picked ? { supportsVision: picked.supportsVision } : {}),
      });
      setByokConfigVersion((v) => v + 1);
    }
  };

  useEffect(() => {
    setPanelOffset({ x: 0, y: 0 });
  }, [handedness]);

  useEffect(() => {
    if (!visionSupported && includeViewport) {
      setIncludeViewport(false);
    }
  }, [visionSupported, includeViewport]);

  useEffect(() => {
    if (!capabilities.supportsReasoning && reasoningLevel !== 'off') {
      setReasoningLevel('off');
    } else if (
      capabilities.supportsReasoning &&
      !capabilities.reasoningLevels.includes(reasoningLevel)
    ) {
      setReasoningLevel(capabilities.reasoningLevels[0] ?? 'off');
    }
  }, [capabilities.supportsReasoning, capabilities.reasoningLevels, reasoningLevel]);

  useEffect(() => {
    if (!capabilities.supportsWebSearch && webSearchEnabled) {
      setWebSearchEnabled(false);
    }
  }, [capabilities.supportsWebSearch, webSearchEnabled]);

  useEffect(() => {
    if (!settingsOpen) {
      setSelectedOpenRouterModel(readOpenRouterModel());
      setByokConfigVersion((v) => v + 1);
    }
  }, [settingsOpen]);

  const latestMutatingMsgId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role === 'assistant' && (msg.undoableMutations ?? 0) > 0) {
        return msg.id;
      }
    }
    return null;
  }, [messages]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      setAiRunning(false);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [setAiRunning]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || suppressEscape || e.defaultPrevented || e.isComposing) return;
      const st = useGuratStore.getState();
      if (
        st.settingsOpen ||
        st.studioHubOpen ||
        st.authModalOpen ||
        st.communityOpen ||
        st.publishModalOpen ||
        st.collabModalOpen ||
        st.customBrushModalOpen ||
        st.aiImageTo3DOpen ||
        st.releaseModalOpen ||
        st.externalImportOpen
      ) {
        return;
      }
      e.preventDefault();
      setAiDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setAiDrawerOpen, suppressEscape]);

  const loadFreeStatus = useCallback(async () => {
    setFreeStatusLoading(true);
    setFreeStatusError(false);
    try {
      const next = await fetchFreeAiStatus();
      setFreeStatus(next);
    } catch {
      setFreeStatus(null);
      setFreeStatusError(true);
    } finally {
      setFreeStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (aiProviderId !== 'gurat-free') return;
    let active = true;
    setFreeStatusLoading(true);
    setFreeStatusError(false);
    fetchFreeAiStatus()
      .then((next) => {
        if (active) setFreeStatus(next);
      })
      .catch(() => {
        if (active) {
          setFreeStatus(null);
          setFreeStatusError(true);
        }
      })
      .finally(() => {
        if (active) setFreeStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [aiProviderId]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, streamingText, activeSteps.length]);

  // Auto-persist active conversation into local chat session history
  useEffect(() => {
    if (messages.length === 0) return;
    const nowIso = new Date().toISOString();
    const prev = sessionsRef.current;
    const existing = prev.find((s) => s.id === activeSessionId);
    const nextSession: AiChatSession = {
      id: activeSessionId,
      title:
        existing?.title && existing.title !== t('ai.drawer.historyUntitled')
          ? existing.title
          : deriveAiSessionTitle(messages, t('ai.drawer.historyUntitled')),
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      providerId: aiProviderId,
      modelId: capabilities.activeModel.id,
      messages,
    };
    const nextSessions = upsertAiChatSession(prev, nextSession);
    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    saveActiveAiSessionId(activeSessionId);
  }, [messages, activeSessionId, aiProviderId, capabilities.activeModel.id, t]);

  const handleStartNewSession = () => {
    if (isRunning) return;
    const nextId = createAiSessionId();
    setActiveSessionId(nextId);
    setMessages([]);
    setUndoneMessageIds(new Set());
    setDraft('');
    setAttachedFiles([]);
    setReferenceError(null);
    setHistoryOpen(false);
    saveActiveAiSessionId(null);
  };

  const handleSelectSession = (session: AiChatSession) => {
    if (isRunning) return;
    setActiveSessionId(session.id);
    setMessages(session.messages as DrawerMessage[]);
    setUndoneMessageIds(new Set());
    setDraft('');
    setAttachedFiles([]);
    setReferenceError(null);
    setHistoryOpen(false);
    setAiProviderId(session.providerId);
    saveActiveAiSessionId(session.id);
  };

  const handleDeleteSession = (sessionId: string) => {
    if (isRunning) return;
    setSessions((prev) => deleteAiChatSession(prev, sessionId));
    if (sessionId === activeSessionId) {
      const nextId = createAiSessionId();
      setActiveSessionId(nextId);
      setMessages([]);
      setUndoneMessageIds(new Set());
      saveActiveAiSessionId(null);
    }
  };

  const filteredSessions = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.messages.some((m) => m.text.toLowerCase().includes(q)),
    );
  }, [sessions, historyQuery]);

  const handlePanelDragStart = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const panelEl = panelRef.current;
    if (!panelEl) return;
    const rect = panelEl.getBoundingClientRect();
    panelDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panelOffset.x,
      originY: panelOffset.y,
      baseRect: {
        left: rect.left - panelOffset.x,
        top: rect.top - panelOffset.y,
        width: rect.width,
        height: rect.height,
      },
    };
    setIsDraggingPanel(true);
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in jsdom
      }
    }
  };

  const handlePanelDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawX = drag.originX + (e.clientX - drag.startX);
    const rawY = drag.originY + (e.clientY - drag.startY);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const margin = 8;
    const minX = margin - drag.baseRect.left;
    const maxX = Math.max(minX, vw - margin - drag.baseRect.width - drag.baseRect.left);
    const minY = margin - drag.baseRect.top;
    const maxY = Math.max(minY, vh - margin - Math.min(drag.baseRect.height, 140) - drag.baseRect.top);
    setPanelOffset({
      x: Math.round(Math.max(minX, Math.min(maxX, rawX))),
      y: Math.round(Math.max(minY, Math.min(maxY, rawY))),
    });
  };

  const handlePanelDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    panelDragRef.current = null;
    setIsDraggingPanel(false);
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        if (!e.currentTarget.hasPointerCapture || e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
  };

  const buildHistory = useCallback((items: DrawerMessage[]): AiChatMessage[] => {
    return items
      .filter((m) => !m.error && m.text.trim().length > 0)
      .slice(-8)
      .map((m) => ({
        role: m.role,
        content: m.text,
      }));
  }, []);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedId(id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 1600);
  };

  const handleUndoTurn = (msgId: string) => {
    if (!engine) return;
    if (msgId !== latestMutatingMsgId) return;
    if (undoneMessageIds.has(msgId)) return;
    if (!useGuratStore.getState().snapshot.canUndo) return;
    const msg = messages.find((m) => m.id === msgId);
    const stepsToUndo = Math.max(1, Math.floor(msg?.undoableMutations ?? 1));
    let undoneCount = 0;
    for (let i = 0; i < stepsToUndo; i++) {
      if (!useGuratStore.getState().snapshot.canUndo) break;
      engine.undo();
      undoneCount++;
    }
    if (undoneCount === 0) return;
    setUndoneMessageIds((prev) => {
      const next = new Set(prev);
      next.add(msgId);
      return next;
    });
    showToast(t('ai.drawer.undoDone'));
  };

  const handleApplyOfflineRecipe = async (recipeId: OfflineArtRecipeId, title: string) => {
    if (!executor || isRunning) return;
    setIsRunning(true);
    setAiRunning(true);
    try {
      const result = await runOfflineArtRecipe(executor, recipeId);
      const replyText = result.ok
        ? t('ai.drawer.recipeApplied', { title })
        : t('ai.drawer.errorGeneric', { message: result.error ?? result.summary });
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: 'assistant',
          text: replyText,
          steps: [
            {
              stepIndex: 0,
              tool: 'run_studio_batch',
              args: { label: title },
              ok: result.ok,
              summary: result.summary,
              ...(result.error ? { error: result.error } : {}),
            },
          ],
          undoableMutations: result.ok ? 1 : 0,
          ...(!result.ok ? { errorCode: result.errorCode ?? 'EXECUTION_FAILED', error: replyText } : {}),
        },
      ]);
    } finally {
      setIsRunning(false);
      setAiRunning(false);
    }
  };

  const handleAttachReferenceFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      setReferenceError(null);
      const prepared = await prepareAttachmentFile(file, {
        supportsVision: capabilities.supportsVision,
        supportsDocuments: capabilities.supportsDocuments,
      });
      if (!prepared.ok) {
        setReferenceError(t(prepared.errorKey));
        return;
      }
      setAttachedFiles((prev) => [...prev, prepared.attachment].slice(-MAX_ATTACHMENTS_PER_MESSAGE));
    },
    [capabilities.supportsVision, capabilities.supportsDocuments, t],
  );

  const submitPrompt = useCallback(
    async (rawPrompt: string, overrideAttachments?: AiFileAttachment[] | null) => {
      const activeAttachments =
        overrideAttachments !== undefined ? (overrideAttachments ?? []) : attachedFiles;
      const trimmed =
        rawPrompt.trim() ||
        (activeAttachments.length > 0 ? t('ai.drawer.referenceImageDefaultPrompt') : '');
      if (!trimmed || !executor || isRunning) return;

      if (aiProviderId === 'byok' && !readByokApiKey()) {
        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: 'user',
            text: trimmed,
            ...(activeAttachments.length > 0 ? { attachments: activeAttachments } : {}),
          },
          {
            id: createMessageId(),
            role: 'assistant',
            text: '',
            errorCode: 'MISSING_API_KEY',
            error: t('ai.drawer.missingApiKey'),
            retryPrompt: trimmed,
            ...(activeAttachments.length > 0 ? { retryAttachments: activeAttachments } : {}),
          },
        ]);
        setDraft('');
        if (overrideAttachments === undefined) setAttachedFiles([]);
        return;
      }

      if (aiProviderId === 'openrouter-oauth' && !readStoredOpenRouterKey()) {
        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: 'user',
            text: trimmed,
            ...(activeAttachments.length > 0 ? { attachments: activeAttachments } : {}),
          },
          {
            id: createMessageId(),
            role: 'assistant',
            text: '',
            errorCode: 'MISSING_API_KEY',
            error: t('ai.drawer.openRouterNotConfigured'),
            retryPrompt: trimmed,
            ...(activeAttachments.length > 0 ? { retryAttachments: activeAttachments } : {}),
          },
        ]);
        setDraft('');
        if (overrideAttachments === undefined) setAttachedFiles([]);
        return;
      }

      if (aiProviderId === 'local-ollama' && !readOllamaConfig().model.trim()) {
        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: 'user',
            text: trimmed,
            ...(activeAttachments.length > 0 ? { attachments: activeAttachments } : {}),
          },
          {
            id: createMessageId(),
            role: 'assistant',
            text: '',
            errorCode: 'MISSING_MODEL',
            error: t('ai.drawer.missingOllamaModel'),
            retryPrompt: trimmed,
            ...(activeAttachments.length > 0 ? { retryAttachments: activeAttachments } : {}),
          },
        ]);
        setDraft('');
        if (overrideAttachments === undefined) setAttachedFiles([]);
        return;
      }

      const history = buildHistory(messages);
      const userMsg: DrawerMessage = {
        id: createMessageId(),
        role: 'user',
        text: trimmed,
        ...(activeAttachments.length > 0 ? { attachments: activeAttachments } : {}),
      };
      setMessages((prev) => [...prev, userMsg]);
      setDraft('');
      if (overrideAttachments === undefined) setAttachedFiles([]);
      setReferenceError(null);
      setStreamingText('');
      setActiveSteps([]);
      setActiveStepTool(null);
      setIsRunning(true);
      setAiRunning(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const imageAttachments: ToolImagePayload[] = visionSupported
        ? activeAttachments
            .filter((att) => att.kind === 'image' && Boolean(att.base64))
            .map((att) => ({
              mimeType: att.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
              base64: att.base64!,
              ...(att.width ? { width: att.width } : {}),
              ...(att.height ? { height: att.height } : {}),
            }))
        : [];
      const nonImageAttachments = activeAttachments.filter((att) => att.kind !== 'image');

      try {
        const result = await runGuratAiTurn({
          providerId: aiProviderId,
          userMessage: trimmed,
          history,
          locale,
          executor,
          signal: controller.signal,
          includeViewportImage: visionSupported && includeViewport,
          ...(imageAttachments.length > 0 ? { referenceImages: imageAttachments } : {}),
          ...(nonImageAttachments.length > 0 ? { attachments: nonImageAttachments } : {}),
          autoFitCamera: true,
          permissionMode,
          reasoningLevel: capabilities.supportsReasoning ? reasoningLevel : 'off',
          ...(capabilities.supportsTemperature ? { temperature } : {}),
          ...(capabilities.supportsWebSearch && webSearchEnabled ? { webSearch: true } : {}),
          freeModel: aiProviderId === 'gurat-free' ? capabilities.activeModel.id : undefined,
          freeSupportsVision: visionSupported,
          openRouterModel: selectedOpenRouterModel,
          onToolApprovalRequest: (req) =>
            new Promise<boolean>((resolve) => {
              setPendingApproval({ request: req, resolve });
            }),
          onTextDelta: (delta) => {
            setStreamingText((prev) => prev + delta);
          },
          onStepStart: (step) => {
            setActiveStepTool(step.tool);
            setActiveSteps((prev) => [...prev, step]);
          },
          onStepComplete: (step) => {
            setActiveStepTool(null);
            setActiveSteps((prev) =>
              prev.map((item) => (item.stepIndex === step.stepIndex ? step : item)),
            );
          },
        });

        const formattedError = result.ok
          ? undefined
          : result.errorCode === 'FREE_QUOTA_EXCEEDED'
            ? t('ai.quota.exceeded', { resetAt: formatResetTime(result.resetAt) })
            : result.errorCode === 'ABORTED'
              ? t('ai.drawer.aborted')
              : result.error || t('ai.drawer.networkError');

        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: 'assistant',
            text: result.text,
            steps: result.steps,
            undoableMutations: result.undoableMutations,
            ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            ...(formattedError
              ? {
                  error: formattedError,
                  retryPrompt: trimmed,
                  ...(activeAttachments.length > 0 ? { retryAttachments: activeAttachments } : {}),
                }
              : {}),
            ...(result.resetAt ? { resetAt: result.resetAt } : {}),
          },
        ]);

        if (aiProviderId === 'gurat-free' && result.errorCode !== 'ABORTED') {
          void loadFreeStatus();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : t('ai.drawer.networkError');
        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: 'assistant',
            text: '',
            errorCode: 'NETWORK_ERROR',
            error: t('ai.drawer.errorGeneric', { message }),
            retryPrompt: trimmed,
            ...(activeAttachments.length > 0 ? { retryAttachments: activeAttachments } : {}),
          },
        ]);
      } finally {
        setPendingApproval((prev) => {
          prev?.resolve(false);
          return null;
        });
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setStreamingText('');
        setActiveSteps([]);
        setActiveStepTool(null);
        setIsRunning(false);
        setAiRunning(false);
      }
    },
    [
      aiProviderId,
      attachedFiles,
      buildHistory,
      capabilities,
      executor,
      includeViewport,
      isRunning,
      loadFreeStatus,
      locale,
      messages,
      permissionMode,
      reasoningLevel,
      selectedOpenRouterModel,
      setAiRunning,
      t,
      temperature,
      visionSupported,
      webSearchEnabled,
    ],
  );

  const hasMovedPanel = panelOffset.x !== 0 || panelOffset.y !== 0;

  const bridgeDotClass =
    mcpBridgeStatus === 'connected'
      ? 'bg-[var(--studio-success)]'
      : mcpBridgeStatus === 'connecting'
        ? 'bg-[var(--studio-warning)]'
        : mcpBridgeStatus === 'error'
          ? 'bg-[var(--studio-danger)]'
          : 'bg-[var(--studio-fg-muted)]/45';

  return (
    <aside
      ref={panelRef}
      aria-label={t('ai.drawer.title')}
      style={
        hasMovedPanel
          ? { transform: `translate3d(${panelOffset.x}px, ${panelOffset.y}px, 0)` }
          : undefined
      }
      className={`studio-popover studio-drawer-panel fixed bottom-2 left-2 right-2 z-30 flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[20px] sm:bottom-[104px] sm:top-[calc(var(--gurat-topbar-h,68px)+8px)] sm:h-auto sm:max-h-[calc(100vh-var(--gurat-topbar-h,68px)-24px)] sm:w-[360px] ${
        isDraggingPanel ? 'select-none' : ''
      } ${
        mobileExpanded
          ? 'top-[calc(var(--gurat-topbar-h,68px)+8px)]'
          : 'top-auto h-[58vh] max-h-[520px]'
      } ${
        isLeftHanded ? 'sm:left-4 sm:right-auto' : 'sm:left-auto sm:right-4'
      }`}
    >
      {/* Drag handle */}
      <button
        type="button"
        aria-label={t('ai.drawer.dragHandle')}
        title={t('ai.drawer.dragHandle')}
        onPointerDown={handlePanelDragStart}
        onPointerMove={handlePanelDragMove}
        onPointerUp={handlePanelDragEnd}
        onPointerCancel={handlePanelDragEnd}
        onDoubleClick={() => setPanelOffset({ x: 0, y: 0 })}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 32 : 12;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x - step, y: p.y }));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x + step, y: p.y }));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x, y: p.y - step }));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setPanelOffset((p) => ({ x: p.x, y: p.y + step }));
          } else if (e.key === '0' || e.key === 'Home') {
            e.preventDefault();
            setPanelOffset({ x: 0, y: 0 });
          }
        }}
        className={`hidden w-full touch-none items-center justify-center border-b border-[var(--studio-divider)]/60 py-1 text-[var(--studio-fg-muted)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-fg)] sm:flex ${
          isDraggingPanel ? 'cursor-grabbing bg-[var(--studio-hover)]' : 'cursor-grab'
        }`}
      >
        <GripHorizontal className="h-3.5 w-3.5 opacity-70" strokeWidth={1.75} aria-hidden="true" />
      </button>

      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-[var(--studio-divider)] px-3 py-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <PenTool
              className="h-4 w-4 shrink-0 text-[var(--studio-fg)]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--studio-fg)]">
              {t('ai.drawer.title')}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => openSettings('ai-mcp')}
              title={
                !currentUser || (!mcpBridgeEnabled && mcpBridgeStatus === 'disconnected')
                  ? t('ai.drawer.liveBridgeStandby')
                  : `${t('ai.drawer.liveBridgeButton')}: ${t(`settings.aiMcp.mcpStatus.${mcpBridgeStatus}` as TranslationKey)}`
              }
              aria-label={
                !currentUser || (!mcpBridgeEnabled && mcpBridgeStatus === 'disconnected')
                  ? t('ai.drawer.liveBridgeStandby')
                  : `${t('ai.drawer.liveBridgeButton')}: ${t(`settings.aiMcp.mcpStatus.${mcpBridgeStatus}` as TranslationKey)}`
              }
              className="studio-chip min-h-11 gap-1.5 px-2.5 text-[11px] sm:min-h-10"
            >
              <Plug className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${bridgeDotClass}`}
              />
            </button>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-label={t('ai.drawer.history')}
              aria-expanded={historyOpen}
              title={t('ai.drawer.history')}
              className={`studio-btn relative min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 ${
                historyOpen ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]' : ''
              }`}
            >
              <History className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              {sessions.length > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--studio-accent)] px-1 text-[9px] font-semibold leading-none text-white"
                >
                  {sessions.length > 9 ? '9+' : sessions.length}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              disabled={isRunning || (messages.length === 0 && !historyOpen)}
              onClick={handleStartNewSession}
              aria-label={t('ai.drawer.newChat')}
              title={t('ai.drawer.newChat')}
              className="studio-btn min-h-11 min-w-11 sm:min-h-10 sm:min-w-10"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              disabled={messages.length === 0 || isRunning}
              onClick={() => {
                setSessions((prev) => deleteAiChatSession(prev, activeSessionId));
                setActiveSessionId(createAiSessionId());
                setMessages([]);
                setUndoneMessageIds(new Set());
                saveActiveAiSessionId(null);
              }}
              aria-label={t('ai.drawer.clear')}
              title={t('ai.drawer.clear')}
              className="studio-btn min-h-11 min-w-11 sm:min-h-10 sm:min-w-10"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>

            {hasMovedPanel ? (
              <button
                type="button"
                onClick={() => setPanelOffset({ x: 0, y: 0 })}
                aria-label={t('ai.drawer.resetPosition')}
                title={t('ai.drawer.resetPosition')}
                className="studio-btn hidden min-h-10 min-w-10 sm:inline-flex"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setMobileExpanded((prev) => !prev)}
              aria-label={mobileExpanded ? t('ai.drawer.collapseHeight') : t('ai.drawer.expandHeight')}
              aria-expanded={mobileExpanded}
              className="studio-btn min-h-11 min-w-11 sm:hidden"
            >
              {mobileExpanded ? (
                <Minimize2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Maximize2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setAiDrawerOpen(false)}
              aria-label={t('ai.drawer.close')}
              title={t('ai.drawer.close')}
              className="studio-btn min-h-11 min-w-11 sm:min-h-10 sm:min-w-10"
            >
              <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Provider selector */}
        <div className="flex items-center gap-2">
          <label
            htmlFor={`${idPrefix}-provider`}
            className="shrink-0 text-[11.5px] font-medium text-[var(--studio-fg-muted)]"
          >
            {t('ai.drawer.providerLabel')}
          </label>
          <select
            id={`${idPrefix}-provider`}
            value={aiProviderId}
            disabled={isRunning}
            onChange={(e) => setAiProviderId(e.target.value as AiProviderId)}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 text-[12px] font-medium text-[var(--studio-fg)] sm:min-h-9"
          >
            {PROVIDER_OPTIONS.map((opt) => {
              const label =
                opt.id === 'byok'
                  ? `${t(opt.labelKey)} (${t(`settings.aiMcp.byokVendor.${byokConfig.vendor}` as TranslationKey)})`
                  : t(opt.labelKey);
              return (
                <option key={opt.id} value={opt.id} className="bg-[var(--studio-surface-elevated)]">
                  {label}
                </option>
              );
            })}
          </select>
        </div>

        {/* Dynamic Model selector for active provider */}
        {capabilities.supportsModelSwitch ? (
          <div className="flex items-center gap-1.5">
            <label
              htmlFor={`${idPrefix}-model`}
              className="shrink-0 text-[11px] font-medium text-[var(--studio-fg-muted)]"
            >
              {t('ai.drawer.modelLabel')}
            </label>
            <select
              id={`${idPrefix}-model`}
              value={capabilities.activeModel.id}
              disabled={isRunning}
              onChange={(e) => handleSelectModel(e.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2 text-[11.5px] text-[var(--studio-fg)] sm:min-h-8"
            >
              {capabilities.models.map((m) => (
                <option key={m.id} value={m.id} className="bg-[var(--studio-surface-elevated)]">
                  {m.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={discoveringModels || isRunning}
              onClick={() => void refreshModelsForActiveProvider()}
              aria-label={t('ai.drawer.refreshModels')}
              title={t('ai.drawer.refreshModels')}
              className="studio-btn min-h-11 min-w-11 shrink-0 sm:min-h-8 sm:min-w-8"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${discoveringModels ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </div>
        ) : null}

        {/* Quota or offline status strip */}
        {aiProviderId === 'gurat-free' ? (
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--studio-fg-muted)]">
            <span className="truncate">
              {freeStatusLoading
                ? t('settings.aiMcp.providerCardFreeLoading')
                : freeStatusError || !freeStatus
                  ? t('ai.quota.unavailable')
                  : !freeStatus.freeTierAvailable
                    ? t('ai.quota.unavailable')
                    : t('ai.quota.remaining', {
                        remaining: freeStatus.remainingToday,
                        limit: freeStatus.dailyLimit,
                      })}
            </span>
            <button
              type="button"
              onClick={() => void loadFreeStatus()}
              aria-label={t('ai.quota.refresh')}
              title={t('ai.quota.refresh')}
              className="studio-btn min-h-11 min-w-11 shrink-0 text-[var(--studio-fg-muted)] sm:min-h-10 sm:min-w-10"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${freeStatusLoading ? 'animate-spin' : ''}`}
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </button>
          </div>
        ) : aiProviderId === 'offline-helper' ? (
          <p className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
            {t('ai.drawer.offlineNote')}
          </p>
        ) : null}
      </div>

      {/* Body / Session History OR Message Log */}
      {historyOpen ? (
        <div
          role="region"
          aria-label={t('ai.drawer.history')}
          className="studio-scrollbar flex flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-3"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="studio-chip min-h-11 gap-1.5 px-2.5 text-[11.5px] sm:min-h-9"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('ai.drawer.historyBack')}</span>
            </button>

            <button
              type="button"
              onClick={handleStartNewSession}
              className="studio-chip min-h-11 gap-1.5 bg-[var(--studio-active-bg)] px-2.5 text-[11.5px] text-[var(--studio-active-fg)] sm:min-h-9"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('ai.drawer.newChat')}</span>
            </button>
          </div>

          <p className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
            {t('ai.drawer.historyTitle', { count: sessions.length })}
          </p>

          {sessions.length >= 3 ? (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--studio-fg-muted)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <input
                type="search"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder={t('ai.drawer.historySearchPlaceholder')}
                aria-label={t('ai.drawer.historySearchPlaceholder')}
                className="min-h-11 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] pl-8 pr-3 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] sm:min-h-9"
              />
            </div>
          ) : null}

          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
              {t('ai.drawer.historyEmpty')}
            </div>
          ) : filteredSessions.length === 0 ? (
            <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
              {t('ai.drawer.historyNoMatch', { query: historyQuery.trim() })}
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {filteredSessions.map((session) => {
                const isActive = session.id === activeSessionId && messages.length > 0;
                const providerLabel = t(
                  `ai.drawer.provider.${session.providerId}` as TranslationKey,
                );
                const timeLabel = formatAiSessionTimestamp(session.updatedAt, locale);
                return (
                  <li
                    key={session.id}
                    className={`flex items-stretch gap-1 rounded-2xl border transition-colors ${
                      isActive
                        ? 'border-[var(--studio-accent)] bg-[var(--studio-hover)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] hover:bg-[var(--studio-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSession(session)}
                      className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-1 px-3 py-2 text-left"
                    >
                      <div className="flex w-full items-center justify-between gap-1.5">
                        <span className="line-clamp-1 text-[12.5px] font-semibold text-[var(--studio-fg)]">
                          {session.title}
                        </span>
                        {isActive ? (
                          <span className="shrink-0 rounded-full bg-[var(--studio-active-bg)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--studio-active-fg)]">
                            {t('ai.drawer.historyActive')}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--studio-fg-muted)]">
                        <span>{t('ai.drawer.historyMessagesCount', { count: session.messages.length })}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{providerLabel}</span>
                        {timeLabel ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{timeLabel}</span>
                          </>
                        ) : null}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSession(session.id)}
                      aria-label={t('ai.drawer.historyDeleteSession', { title: session.title })}
                      title={t('ai.drawer.historyDeleteSession', { title: session.title })}
                      className="studio-btn my-auto mr-1 min-h-11 min-w-11 shrink-0 text-[var(--studio-fg-muted)] hover:text-[var(--studio-danger)] sm:min-h-9 sm:min-w-9"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div
          role="log"
          aria-live="polite"
          className="studio-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto px-3 py-3"
        >
        {messages.length === 0 && !isRunning ? (
          <div className="flex flex-col gap-3">
            <div className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
              <p className="text-[13px] font-semibold tracking-tight text-[var(--studio-fg)]">
                {t('ai.drawer.emptyTitle')}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
                {t('ai.drawer.emptyBody')}
              </p>
            </div>

            {aiProviderId === 'offline-helper' ? (
              <div className="flex flex-col gap-1.5">
                <p className="px-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  {t('ai.drawer.offlineRecipesTitle')}
                </p>
                {OFFLINE_ART_RECIPES.map((recipe) => {
                  const title = t(recipe.titleKey);
                  return (
                    <button
                      key={recipe.id}
                      type="button"
                      disabled={!executor || isRunning}
                      onClick={() => void handleApplyOfflineRecipe(recipe.id, title)}
                      className="flex min-h-11 flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--studio-hover)] sm:min-h-10"
                    >
                      <span className="text-[12.5px] font-semibold text-[var(--studio-fg)]">
                        {title}
                      </span>
                      <span className="text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                        {t(recipe.descriptionKey)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {STARTER_PROMPTS.map((starter) => {
                  const label = t(starter.labelKey);
                  const prompt = t(starter.promptKey);
                  return (
                    <button
                      key={starter.labelKey}
                      type="button"
                      disabled={!executor || isRunning}
                      onClick={() => void submitPrompt(prompt)}
                      className="flex min-h-11 flex-col items-start gap-0.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--studio-hover)] sm:min-h-10"
                    >
                      <span className="text-[12.5px] font-semibold text-[var(--studio-fg)]">
                        {label}
                      </span>
                      <span className="line-clamp-2 text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                        {prompt}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col gap-1.5 ${
              msg.role === 'user' ? 'items-end' : 'items-start'
            }`}
          >
            <span className="px-1 text-[10.5px] font-medium text-[var(--studio-fg-muted)]">
              {msg.role === 'user' ? t('ai.drawer.userLabel') : t('ai.drawer.assistantLabel')}
            </span>

            {msg.attachments && msg.attachments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {msg.attachments.map((att, idx) => (
                  <div
                    key={`${msg.id}-att-${idx}`}
                    className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1.5"
                  >
                    {att.kind === 'image' && att.dataUrl ? (
                      <img
                        src={att.dataUrl}
                        alt={t('ai.drawer.referenceImageAlt', { name: att.name })}
                        width={44}
                        height={44}
                        className="h-11 w-11 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <FileText
                        className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    )}
                    <span className="max-w-[160px] truncate text-[11px] font-medium text-[var(--studio-fg-muted)]">
                      {att.name}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {msg.text ? (
              <div
                className={`max-w-full whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                    : 'border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)]'
                }`}
              >
                {msg.text}
              </div>
            ) : null}

            {msg.steps && msg.steps.length > 0 ? (
              <div className="w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-2">
                <p className="mb-1 text-[11px] font-semibold text-[var(--studio-fg-muted)]">
                  {t('ai.drawer.stepsTitle', { count: msg.steps.length })}
                </p>
                <ul className="flex flex-col gap-1">
                  {msg.steps.map((step) => (
                    <li
                      key={`${msg.id}-step-${step.stepIndex}`}
                      className="flex items-start gap-1.5 text-[11px] leading-snug"
                    >
                      {step.ok === false ? (
                        <AlertCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-danger)]"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      ) : (
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-success)]"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <code className="font-mono text-[10.5px] font-medium text-[var(--studio-fg)]">
                          {step.tool}
                        </code>
                        {step.error || step.summary ? (
                          <p className="break-words text-[var(--studio-fg-muted)]">
                            {step.error ?? step.summary}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {msg.error ? (
              <div
                role="alert"
                className="flex w-full flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-danger-bg)] p-2.5 text-[12px] text-[var(--studio-danger)]"
              >
                <div className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <p className="min-w-0 break-words leading-snug">{msg.error}</p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {msg.retryPrompt ? (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        void submitPrompt(msg.retryPrompt!, msg.retryAttachments ?? null)
                      }
                      className="studio-chip min-h-11 gap-1 bg-[var(--studio-surface-elevated)] px-2.5 text-[11px] text-[var(--studio-fg)] sm:min-h-10"
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('ai.drawer.retry')}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => openSettings('ai-mcp')}
                    className="studio-chip min-h-11 bg-[var(--studio-surface-elevated)] px-2.5 text-[11px] text-[var(--studio-fg)] sm:min-h-10"
                  >
                    {t('ai.drawer.configureProvider')}
                  </button>
                </div>

                {msg.errorCode === 'FREE_QUOTA_EXCEEDED' ? (
                  <div className="flex flex-col gap-1 border-t border-[var(--studio-border)] pt-2">
                    <span className="text-[11px] font-medium text-[var(--studio-fg)]">
                      {t('ai.drawer.providerSwitchLabel')}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {SWITCH_ALTERNATIVES.map((alt) => (
                        <button
                          key={alt.id}
                          type="button"
                          onClick={() => setAiProviderId(alt.id)}
                          className="studio-chip min-h-11 bg-[var(--studio-surface-elevated)] px-2.5 text-[11px] text-[var(--studio-fg)] sm:min-h-10"
                        >
                          {t(alt.labelKey)}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {msg.role === 'assistant' && (msg.text || (msg.undoableMutations ?? 0) > 0) ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {msg.attachments && msg.attachments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {msg.attachments.map((att, idx) => (
                  <div
                    key={`${msg.id}-att-${idx}`}
                    className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1.5"
                  >
                    {att.kind === 'image' && att.dataUrl ? (
                      <img
                        src={att.dataUrl}
                        alt={t('ai.drawer.referenceImageAlt', { name: att.name })}
                        width={44}
                        height={44}
                        className="h-11 w-11 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <FileText
                        className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    )}
                    <span className="max-w-[160px] truncate text-[11px] font-medium text-[var(--studio-fg-muted)]">
                      {att.name}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {msg.text ? (
                  <button
                    type="button"
                    onClick={() => void handleCopy(msg.id, msg.text)}
                    aria-label={t('ai.drawer.copyMessage')}
                    className="studio-chip min-h-11 gap-1 px-2.5 text-[11px] sm:min-h-10"
                  >
                    {copiedId === msg.id ? (
                      <Check className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>{copiedId === msg.id ? t('ai.drawer.copied') : t('ai.drawer.copyMessage')}</span>
                  </button>
                ) : null}
                {msg.id === latestMutatingMsgId ? (
                  <button
                    type="button"
                    disabled={!engine || !canUndo || undoneMessageIds.has(msg.id)}
                    onClick={() => handleUndoTurn(msg.id)}
                    className="studio-chip min-h-11 gap-1 px-2.5 text-[11px] sm:min-h-10"
                  >
                    <Undo2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      {undoneMessageIds.has(msg.id)
                        ? t('ai.drawer.undoneLabel')
                        : t('ai.drawer.undoBatch')}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}

        {messages.length > 0 && aiProviderId === 'offline-helper' && !isRunning ? (
          <div className="flex flex-col gap-1.5 border-t border-[var(--studio-divider)] pt-2">
            <span className="text-[11px] font-medium text-[var(--studio-fg-muted)]">
              {t('ai.drawer.offlineRecipesTitle')}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {OFFLINE_ART_RECIPES.map((recipe) => {
                const title = t(recipe.titleKey);
                return (
                  <button
                    key={recipe.id}
                    type="button"
                    disabled={!executor}
                    onClick={() => void handleApplyOfflineRecipe(recipe.id, title)}
                    className="studio-chip min-h-11 justify-start truncate px-2.5 text-left text-[11px] sm:min-h-10"
                  >
                    <span className="truncate">{title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {isRunning ? (
          <div className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3">
            <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--studio-fg)]">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className="truncate">
                {activeStepTool
                  ? t('ai.drawer.stepRunning', { tool: activeStepTool })
                  : t('ai.drawer.thinking')}
              </span>
            </div>
            {streamingText ? (
              <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--studio-fg)]">
                {streamingText}
              </p>
            ) : null}
            {activeSteps.length > 0 ? (
              <ul className="flex flex-col gap-1 border-t border-[var(--studio-divider)] pt-1.5">
                {activeSteps.map((step) => (
                  <li
                    key={`active-${step.stepIndex}`}
                    className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--studio-fg-muted)]"
                  >
                    {step.ok === undefined ? (
                      <Loader2 className="h-3 w-3 animate-spin shrink-0" strokeWidth={1.8} aria-hidden="true" />
                    ) : step.ok ? (
                      <Check className="h-3 w-3 shrink-0 text-[var(--studio-success)]" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3 w-3 shrink-0 text-[var(--studio-danger)]" strokeWidth={1.8} aria-hidden="true" />
                    )}
                    <span className="truncate">{step.tool}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {pendingApproval ? (
          <div
            role="alertdialog"
            aria-label={t('ai.drawer.approvalTitle')}
            className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-warning-border)] bg-[var(--studio-warning-bg)] p-3 text-[12px]"
          >
            <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-fg)]">
              <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('ai.drawer.approvalTitle')}</span>
            </div>
            <p className="break-words text-[11.5px] text-[var(--studio-fg-muted)]">
              <code className="font-mono font-semibold text-[var(--studio-fg)]">
                {pendingApproval.request.tool}
              </code>
              {`: ${pendingApproval.request.reason}`}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const current = pendingApproval;
                  setPendingApproval(null);
                  current.resolve(true);
                }}
                className="studio-chip studio-chip-active min-h-11 px-3 text-[11.5px] font-semibold sm:min-h-9"
              >
                {t('ai.drawer.approvalApprove')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const current = pendingApproval;
                  setPendingApproval(null);
                  current.resolve(false);
                }}
                className="studio-chip min-h-11 px-3 text-[11.5px] text-[var(--studio-danger)] sm:min-h-9"
              >
                {t('ai.drawer.approvalDeny')}
              </button>
            </div>
          </div>
        ) : null}

        <div ref={scrollEndRef} />
      </div>
      )}

      {/* Composer */}
      {!historyOpen ? (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitPrompt(draft);
        }}
        onDragOver={(e) => {
          if (!capabilities.supportsAttachments || isRunning) return;
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          if (!capabilities.supportsAttachments || isRunning) return;
          const file = e.dataTransfer?.files?.[0];
          if (file) void handleAttachReferenceFile(file);
        }}
        className={`flex flex-col gap-2 border-t border-[var(--studio-divider)] p-3 transition-colors ${
          isDraggingFile ? 'bg-[var(--studio-hover)]' : ''
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={capabilities.acceptedFileTypes.join(',') || 'image/png,image/jpeg,image/webp'}
          aria-label={t('ai.drawer.referenceImageAria')}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleAttachReferenceFile(file);
          }}
        />

        {/* Dynamic capability bar: Thinking, Permission mode, Web Search, Style */}
        <div className="flex flex-wrap items-center gap-1.5">
          {capabilities.supportsReasoning ? (
            <label className="flex items-center gap-1 text-[10.5px] text-[var(--studio-fg-muted)]">
              <span>{t('ai.drawer.reasoningLabel')}</span>
              <select
                aria-label={t('ai.drawer.reasoningLabel')}
                value={reasoningLevel}
                disabled={isRunning}
                onChange={(e) => setReasoningLevel(e.target.value as ReasoningLevel)}
                className="min-h-9 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-1.5 text-[11px] text-[var(--studio-fg)] sm:min-h-7"
              >
                {capabilities.reasoningLevels.map((lvl) => (
                  <option key={lvl} value={lvl} className="bg-[var(--studio-surface-elevated)]">
                    {t(`ai.drawer.reasoning.${lvl}` as TranslationKey)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="flex items-center gap-1 text-[10.5px] text-[var(--studio-fg-muted)]">
            <span>{t('ai.drawer.permissionLabel')}</span>
            <select
              aria-label={t('ai.drawer.permissionLabel')}
              value={permissionMode}
              disabled={isRunning}
              onChange={(e) => {
                const next = e.target.value as AiPermissionMode;
                setPermissionMode(next);
                saveStoredPermissionMode(next);
              }}
              className="min-h-9 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-1.5 text-[11px] text-[var(--studio-fg)] sm:min-h-7"
            >
              {capabilities.permissionModes.map((pm) => (
                <option key={pm} value={pm} className="bg-[var(--studio-surface-elevated)]">
                  {t(`ai.drawer.permission.${pm}` as TranslationKey)}
                </option>
              ))}
            </select>
          </label>

          {capabilities.supportsTemperature ? (
            <label className="flex items-center gap-1 text-[10.5px] text-[var(--studio-fg-muted)]">
              <span>{t('ai.drawer.temperatureLabel')}</span>
              <select
                aria-label={t('ai.drawer.temperatureLabel')}
                value={String(temperature)}
                disabled={isRunning}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="min-h-9 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-1.5 text-[11px] text-[var(--studio-fg)] sm:min-h-7"
              >
                <option value="0" className="bg-[var(--studio-surface-elevated)]">
                  {t('ai.drawer.temperature.precise')}
                </option>
                <option value="0.2" className="bg-[var(--studio-surface-elevated)]">
                  {t('ai.drawer.temperature.balanced')}
                </option>
                <option value="0.6" className="bg-[var(--studio-surface-elevated)]">
                  {t('ai.drawer.temperature.creative')}
                </option>
              </select>
            </label>
          ) : null}

          {capabilities.supportsWebSearch ? (
            <button
              type="button"
              aria-pressed={webSearchEnabled}
              disabled={isRunning}
              onClick={() => setWebSearchEnabled((prev) => !prev)}
              className={`studio-chip min-h-9 gap-1 px-2 text-[10.5px] sm:min-h-7 ${
                webSearchEnabled ? 'studio-chip-active' : ''
              }`}
            >
              <Globe className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('ai.drawer.webSearch')}</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`${idPrefix}-prompt`}
            className="text-[11px] font-medium text-[var(--studio-fg-muted)]"
          >
            {t('ai.drawer.promptLabel')}
          </label>
          {capabilities.supportsAttachments ? (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => fileInputRef.current?.click()}
              aria-label={t('ai.drawer.referenceImageAria')}
              title={t('ai.drawer.referenceImageAria')}
              className="studio-chip min-h-11 gap-1.5 px-2.5 text-[11px] sm:min-h-8"
            >
              <ImagePlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('ai.drawer.referenceImageButton')}</span>
            </button>
          ) : null}
        </div>

        {attachedFiles.length > 0 ? (
          <div className="flex flex-col gap-1">
            {attachedFiles.map((att, idx) => (
              <div
                key={`composer-att-${idx}-${att.name}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {att.kind === 'image' && att.dataUrl ? (
                    <img
                      src={att.dataUrl}
                      alt={t('ai.drawer.referenceImageAlt', { name: att.name })}
                      width={40}
                      height={40}
                      className="h-10 w-10 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <FileText
                      className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[11.5px] font-medium text-[var(--studio-fg)]">
                      {att.name}
                    </p>
                    {att.width && att.height ? (
                      <p className="text-[10px] text-[var(--studio-fg-muted)]">
                        {att.width}x{att.height}
                      </p>
                    ) : (
                      <p className="text-[10px] text-[var(--studio-fg-muted)]">
                        {att.mimeType}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAttachedFiles((prev) => prev.filter((_, i) => i !== idx));
                    setReferenceError(null);
                  }}
                  aria-label={t('ai.drawer.referenceImageRemove')}
                  title={t('ai.drawer.referenceImageRemove')}
                  className="studio-btn min-h-11 min-w-11 shrink-0 sm:min-h-8 sm:min-w-8"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {referenceError ? (
          <p role="alert" className="text-[11px] text-[var(--studio-danger)]">
            {referenceError}
          </p>
        ) : null}

        <textarea
          id={`${idPrefix}-prompt`}
          rows={2}
          value={draft}
          disabled={!executor}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            if (!capabilities.supportsAttachments || isRunning) return;
            const items = Array.from(e.clipboardData?.items ?? []);
            const imgItem = items.find((item) => item.type.startsWith('image/'));
            const file = imgItem?.getAsFile();
            if (file) {
              e.preventDefault();
              void handleAttachReferenceFile(file);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submitPrompt(draft);
            }
          }}
          placeholder={t('ai.drawer.inputPlaceholder')}
          className="w-full resize-none rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2 text-[12.5px] leading-snug text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)]"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-1.5 text-[11px] text-[var(--studio-fg-muted)] sm:min-h-10">
            <input
              type="checkbox"
              checked={visionSupported && includeViewport}
              disabled={!visionSupported || isRunning}
              onChange={(e) => setIncludeViewport(e.target.checked)}
              className="h-4 w-4 rounded border border-[var(--studio-border)] accent-[var(--studio-accent)]"
            />
            <ImageIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('ai.drawer.includeViewport')}</span>
          </label>

          {isRunning ? (
            <button
              type="button"
              onClick={handleStop}
              className="studio-chip min-h-11 gap-1.5 border-[var(--studio-border)] bg-[var(--studio-danger-bg)] px-3 text-[12px] font-semibold text-[var(--studio-danger)] sm:min-h-10"
            >
              <Square className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>{t('ai.drawer.stop')}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!executor || (draft.trim().length === 0 && attachedFiles.length === 0)}
              className="studio-chip studio-chip-active min-h-11 gap-1.5 px-3 text-[12px] font-semibold sm:min-h-10"
            >
              <Send className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('ai.drawer.send')}</span>
            </button>
          )}
        </div>

        {!visionSupported ? (
          <p className="text-[10.5px] leading-snug text-[var(--studio-fg-muted)]">
            {t('ai.drawer.visionUnsupported')}
          </p>
        ) : null}
      </form>
      ) : null}
    </aside>
  );
}
