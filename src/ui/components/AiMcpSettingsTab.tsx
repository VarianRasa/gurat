import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import {
  BYOK_VENDOR_PRESETS,
  CURATED_VENDOR_MODELS,
  DEFAULT_OPENROUTER_MODEL,
  clearByokApiKey,
  detectOllamaModels,
  fetchFreeAiStatus,
  readByokApiKey,
  readByokConfig,
  readOllamaConfig,
  saveByokApiKey,
  saveByokConfig,
  saveOllamaConfig,
  testByokConnection,
  type AiProviderId,
  type ByokVendorId,
  type FreeAiStatusResponse,
  type ProviderModelInfo,
} from '../../services/guratAi';
import {
  clearStoredOpenRouterKey,
  readStoredOpenRouterKey,
  startOpenRouterPkceLogin,
} from '../../services/openRouterOAuth';
import { useGuratStore } from '../store/useGuratStore';

type AgentSnippetId =
  | 'claude-code'
  | 'codex'
  | 'antigravity'
  | 'opencode'
  | 'droid'
  | 'repo-cli'
  | 'other';

interface PersonalApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface OAuthGrantRecord {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
}

const OPENROUTER_MODEL_KEY = 'gurat-ai-openrouter-model-v1';

const PROVIDER_CHOICES: ReadonlyArray<{ id: AiProviderId; labelKey: TranslationKey }> = [
  { id: 'gurat-free', labelKey: 'ai.drawer.provider.gurat-free' },
  { id: 'openrouter-oauth', labelKey: 'ai.drawer.provider.openrouter-oauth' },
  { id: 'byok', labelKey: 'ai.drawer.provider.byok' },
  { id: 'local-ollama', labelKey: 'ai.drawer.provider.local-ollama' },
  { id: 'offline-helper', labelKey: 'ai.drawer.provider.offline-helper' },
];

const BYOK_VENDORS: ReadonlyArray<{ id: ByokVendorId; labelKey: TranslationKey }> = [
  { id: 'openai', labelKey: 'settings.aiMcp.byokVendor.openai' },
  { id: 'anthropic', labelKey: 'settings.aiMcp.byokVendor.anthropic' },
  { id: 'gemini', labelKey: 'settings.aiMcp.byokVendor.gemini' },
  { id: 'openrouter', labelKey: 'settings.aiMcp.byokVendor.openrouter' },
  { id: 'groq', labelKey: 'settings.aiMcp.byokVendor.groq' },
  { id: 'deepseek', labelKey: 'settings.aiMcp.byokVendor.deepseek' },
  { id: 'together', labelKey: 'settings.aiMcp.byokVendor.together' },
  { id: 'custom', labelKey: 'settings.aiMcp.byokVendor.custom' },
];

const AGENT_TABS: ReadonlyArray<{ id: AgentSnippetId; labelKey: TranslationKey }> = [
  { id: 'claude-code', labelKey: 'settings.aiMcp.agentTab.claudeCode' },
  { id: 'codex', labelKey: 'settings.aiMcp.agentTab.codex' },
  { id: 'antigravity', labelKey: 'settings.aiMcp.agentTab.antigravity' },
  { id: 'opencode', labelKey: 'settings.aiMcp.agentTab.opencode' },
  { id: 'droid', labelKey: 'settings.aiMcp.agentTab.droid' },
  { id: 'repo-cli', labelKey: 'settings.aiMcp.agentTab.repoCli' },
  { id: 'other', labelKey: 'settings.aiMcp.agentTab.other' },
];

function getSiteOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://gurat.pages.dev';
}

function readOpenRouterModel(): string {
  try {
    const val = window.localStorage.getItem(OPENROUTER_MODEL_KEY);
    return val && val.trim().length > 0 ? val.trim() : DEFAULT_OPENROUTER_MODEL;
  } catch {
    return DEFAULT_OPENROUTER_MODEL;
  }
}

function saveOpenRouterModel(model: string): void {
  try {
    window.localStorage.setItem(OPENROUTER_MODEL_KEY, model.trim() || DEFAULT_OPENROUTER_MODEL);
  } catch {
    // Ignore storage errors
  }
}

function buildAgentSnippet(agent: AgentSnippetId, origin: string): string {
  const mcpUrl = `${origin}/api/mcp`;
  switch (agent) {
    case 'claude-code':
      return `claude mcp add --scope user --transport http gurat ${mcpUrl}`;
    case 'codex':
      return `[mcp_servers.gurat]\nurl = "${mcpUrl}"`;
    case 'antigravity':
      return JSON.stringify(
        {
          mcpServers: {
            gurat: {
              serverUrl: mcpUrl,
            },
          },
        },
        null,
        2,
      );
    case 'opencode':
      return JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            gurat: {
              type: 'remote',
              url: mcpUrl,
              enabled: true,
            },
          },
        },
        null,
        2,
      );
    case 'droid':
      return JSON.stringify(
        {
          mcpServers: {
            gurat: {
              type: 'http',
              url: mcpUrl,
            },
          },
        },
        null,
        2,
      );
    case 'repo-cli':
      return [
        'git clone https://github.com/VarianRasa/gurat.git',
        'cd gurat',
        'npm install',
        `npm run mcp:install -- --url "${origin}"`,
      ].join('\n');
    case 'other':
      return [
        '# Streamable HTTP JSON',
        JSON.stringify(
          {
            mcpServers: {
              gurat: {
                url: mcpUrl,
                headers: {
                  Authorization: 'Bearer grt_pat_YOUR_KEY',
                },
              },
            },
          },
          null,
          2,
        ),
        '',
        '# Local stdio binary from repo build (npm run mcp:build)',
        '[mcp_servers.gurat]',
        'command = "node"',
        `args = ["packages/gurat-mcp/dist/cli.mjs", "serve", "--url", "${origin}"]`,
        'env = { GURAT_API_KEY = "grt_pat_YOUR_KEY" }',
      ].join('\n');
  }
}

function formatDate(raw: string | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function AiMcpSettingsTab() {
  const { t } = useI18n();
  const idPrefix = useId();

  const aiProviderId = useGuratStore((s) => s.aiProviderId);
  const setAiProviderId = useGuratStore((s) => s.setAiProviderId);
  const mcpBridgeEnabled = useGuratStore((s) => s.mcpBridgeEnabled);
  const setMcpBridgeEnabled = useGuratStore((s) => s.setMcpBridgeEnabled);
  const mcpBridgeStatus = useGuratStore((s) => s.mcpBridgeStatus);
  const mcpActivityLog = useGuratStore((s) => s.mcpActivityLog);
  const clearMcpActivity = useGuratStore((s) => s.clearMcpActivity);
  const currentUser = useGuratStore((s) => s.currentUser);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);
  const setSettingsOpen = useGuratStore((s) => s.setSettingsOpen);
  const showToast = useGuratStore((s) => s.showToast);

  const origin = useMemo(() => getSiteOrigin(), []);
  const remoteMcpUrl = `${origin}/api/mcp`;

  // Free tier status
  const [freeStatus, setFreeStatus] = useState<FreeAiStatusResponse | null>(null);
  const [freeLoading, setFreeLoading] = useState(false);
  const [freeError, setFreeError] = useState(false);

  // OpenRouter PKCE
  const [openRouterConnected, setOpenRouterConnected] = useState<boolean>(() =>
    Boolean(readStoredOpenRouterKey()),
  );
  const [openRouterModel, setOpenRouterModel] = useState<string>(() => readOpenRouterModel());
  const [openRouterBusy, setOpenRouterBusy] = useState(false);
  const [openRouterError, setOpenRouterError] = useState<string | null>(null);

  // BYOK
  const initialByok = useMemo(() => readByokConfig(), []);
  const [byokVendor, setByokVendor] = useState<ByokVendorId>(initialByok.vendor);
  const [byokModel, setByokModel] = useState<string>(initialByok.model);
  const [byokBaseUrl, setByokBaseUrl] = useState<string>(initialByok.baseUrl ?? '');
  const [byokSupportsVision, setByokSupportsVision] = useState<boolean>(
    initialByok.supportsVision ?? BYOK_VENDOR_PRESETS[initialByok.vendor].defaultVision,
  );
  const [byokRemember, setByokRemember] = useState<boolean>(initialByok.rememberKeyLocally);
  const [byokKeyInput, setByokKeyInput] = useState<string>(() => readByokApiKey() ?? '');
  const [showByokKey, setShowByokKey] = useState(false);
  const [byokTestState, setByokTestState] = useState<
    | { status: 'idle' }
    | { status: 'testing' }
    | { status: 'ok'; ms: number; models: ProviderModelInfo[] }
    | { status: 'error'; message: string }
  >({ status: 'idle' });
  const [byokDiscoveredModels, setByokDiscoveredModels] = useState<ProviderModelInfo[]>(
    () => [...(CURATED_VENDOR_MODELS[initialByok.vendor] ?? [])],
  );

  // Local Ollama
  const initialOllama = useMemo(() => readOllamaConfig(), []);
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState<string>(initialOllama.baseUrl);
  const [ollamaModel, setOllamaModel] = useState<string>(initialOllama.model);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaDetecting, setOllamaDetecting] = useState(false);
  const [ollamaFeedback, setOllamaFeedback] = useState<{
    kind: 'idle' | 'ok' | 'empty' | 'error';
    text?: string;
    corsHint?: boolean;
  }>({ kind: 'idle' });

  // Global MCP Agent Snippets
  const [activeAgent, setActiveAgent] = useState<AgentSnippetId>('claude-code');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Personal API Keys
  const [apiKeys, setApiKeys] = useState<PersonalApiKeyRecord[]>([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [keysError, setKeysError] = useState<string | null>(null);
  const [newKeyName, setNewKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdPlaintextKey, setCreatedPlaintextKey] = useState<string | null>(null);
  const [revokingKeyId, setRevokingKeyId] = useState<string | null>(null);

  // OAuth Grants
  const [grants, setGrants] = useState<OAuthGrantRecord[]>([]);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);

  const flashCopied = (id: string) => {
    setCopiedKey(id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1600);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCreatedPlaintextKey(null);
    };
  }, []);

  const refreshFreeStatus = useCallback(async () => {
    setFreeLoading(true);
    setFreeError(false);
    try {
      const next = await fetchFreeAiStatus();
      setFreeStatus(next);
    } catch {
      setFreeStatus(null);
      setFreeError(true);
    } finally {
      setFreeLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshFreeStatus();
  }, [refreshFreeStatus]);

  const loadApiKeys = useCallback(async () => {
    if (!currentUser) {
      setApiKeys([]);
      setKeysError(null);
      return;
    }
    setKeysLoading(true);
    setKeysError(null);
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as { keys?: PersonalApiKeyRecord[] };
      setApiKeys(Array.isArray(json.keys) ? json.keys : []);
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setKeysLoading(false);
    }
  }, [currentUser]);

  const loadGrants = useCallback(async () => {
    if (!currentUser) {
      setGrants([]);
      setGrantsError(null);
      return;
    }
    setGrantsLoading(true);
    setGrantsError(null);
    try {
      const res = await fetch('/api/oauth/grants', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as { grants?: OAuthGrantRecord[] };
      setGrants(Array.isArray(json.grants) ? json.grants : []);
    } catch (err) {
      setGrantsError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setGrantsLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadApiKeys();
    void loadGrants();
  }, [loadApiKeys, loadGrants]);

  const handleOpenRouterConnect = async () => {
    setOpenRouterBusy(true);
    setOpenRouterError(null);
    try {
      const callbackUrl = `${origin}${window.location.pathname}?openrouter_oauth=1`;
      const { authUrl } = await startOpenRouterPkceLogin(callbackUrl);
      window.location.assign(authUrl);
    } catch (err) {
      setOpenRouterError(
        t('settings.aiMcp.openRouterStartError', {
          message: err instanceof Error ? err.message : 'Unknown error',
        }),
      );
      setOpenRouterBusy(false);
    }
  };

  const handleOpenRouterDisconnect = () => {
    clearStoredOpenRouterKey();
    setOpenRouterConnected(false);
    if (aiProviderId === 'openrouter-oauth') {
      setAiProviderId('gurat-free');
    }
    showToast(t('settings.aiMcp.openRouterDisconnectedToast'));
  };

  const handleVendorChange = (nextVendor: ByokVendorId) => {
    setByokVendor(nextVendor);
    const preset = BYOK_VENDOR_PRESETS[nextVendor];
    setByokModel(preset.defaultModel);
    setByokSupportsVision(preset.defaultVision);
    setByokDiscoveredModels([...(CURATED_VENDOR_MODELS[nextVendor] ?? [])]);
    setByokTestState({ status: 'idle' });
  };

  const currentByokConfig = () => ({
    vendor: byokVendor,
    model: byokModel.trim() || BYOK_VENDOR_PRESETS[byokVendor].defaultModel,
    ...(byokVendor === 'custom' && byokBaseUrl.trim() ? { baseUrl: byokBaseUrl.trim() } : {}),
    rememberKeyLocally: byokRemember,
    supportsVision: byokSupportsVision,
  });

  const handleSaveByok = () => {
    saveByokConfig(currentByokConfig());
    if (byokKeyInput.trim()) {
      saveByokApiKey(byokKeyInput.trim(), byokRemember);
    }
    showToast(t('settings.aiMcp.byokSavedToast'));
  };

  const handleClearByok = () => {
    clearByokApiKey();
    setByokKeyInput('');
    setByokTestState({ status: 'idle' });
    showToast(t('settings.aiMcp.byokClearedToast'));
  };

  const handleTestByok = async () => {
    const candidateKey = byokKeyInput.trim() || readByokApiKey() || '';
    setByokTestState({ status: 'testing' });
    const result = await testByokConnection(currentByokConfig(), candidateKey);
    if (result.ok) {
      const models = result.models && result.models.length > 0
        ? result.models
        : [...(CURATED_VENDOR_MODELS[byokVendor] ?? [])];
      setByokDiscoveredModels(models);
      setByokTestState({ status: 'ok', ms: result.latencyMs ?? 1, models });
    } else {
      setByokTestState({ status: 'error', message: result.error ?? 'Unknown error' });
    }
  };

  const handleDetectOllama = async () => {
    setOllamaDetecting(true);
    setOllamaFeedback({ kind: 'idle' });
    const result = await detectOllamaModels(ollamaBaseUrl);
    setOllamaDetecting(false);
    if (!result.ok) {
      setOllamaFeedback({
        kind: 'error',
        text: result.error,
        corsHint: result.corsHint,
      });
      return;
    }
    setOllamaModels(result.models);
    if (result.models.length === 0) {
      setOllamaFeedback({ kind: 'empty', text: t('settings.aiMcp.ollamaNoModels') });
    } else {
      if (!ollamaModel.trim() || !result.models.includes(ollamaModel)) {
        setOllamaModel(result.models[0]);
      }
      setOllamaFeedback({
        kind: 'ok',
        text: t('settings.aiMcp.ollamaModelsFound', { count: result.models.length }),
      });
    }
  };

  const handleSaveOllama = () => {
    saveOllamaConfig({
      baseUrl: ollamaBaseUrl.trim() || 'http://localhost:11434',
      model: ollamaModel.trim(),
    });
    showToast(t('settings.aiMcp.ollamaSavedToast'));
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newKeyName.trim();
    if (!trimmed || creatingKey) return;
    setCreatingKey(true);
    setKeysError(null);
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error ?? `HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        key?: PersonalApiKeyRecord;
        token?: string;
        plaintextKey?: string;
        apiKey?: string;
      };
      const token = json.token ?? json.plaintextKey ?? json.apiKey ?? null;
      if (token) setCreatedPlaintextKey(token);
      if (json.key) {
        setApiKeys((prev) => [json.key!, ...prev]);
      } else {
        await loadApiKeys();
      }
      if (currentUser && !mcpBridgeEnabled && mcpBridgeStatus === 'disconnected') {
        setMcpBridgeEnabled(true);
      }
      setNewKeyName('');
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (id: string) => {
    setRevokingKeyId(id);
    setKeysError(null);
    try {
      const res = await fetch(`/api/mcp/keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setApiKeys((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setRevokingKeyId(null);
    }
  };

  const handleRevokeGrant = async (grant: OAuthGrantRecord) => {
    setRevokingGrantId(grant.id);
    setGrantsError(null);
    try {
      const res = await fetch('/api/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ grantId: grant.id, clientId: grant.clientId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setGrants((prev) => prev.filter((item) => item.id !== grant.id));
    } catch (err) {
      setGrantsError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setRevokingGrantId(null);
    }
  };

  const activeSnippet = useMemo(
    () => buildAgentSnippet(activeAgent, origin),
    [activeAgent, origin],
  );

  const bridgeBadgeClass =
    mcpBridgeStatus === 'connected'
      ? 'bg-[var(--studio-success-bg)] text-[var(--studio-success)] border-[var(--studio-success-border)]'
      : mcpBridgeStatus === 'connecting'
        ? 'bg-[var(--studio-warning-bg)] text-[var(--studio-warning)] border-[var(--studio-warning-border)]'
        : mcpBridgeStatus === 'error'
          ? 'bg-[var(--studio-danger-bg)] text-[var(--studio-danger)] border-[var(--studio-border)]'
          : 'bg-[var(--studio-surface-subtle)] text-[var(--studio-fg-muted)] border-[var(--studio-border)]';

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="text-[14px] font-semibold tracking-tight text-[var(--studio-fg)]">
          {t('settings.aiMcp.title')}
        </h3>
        <p className="mt-0.5 text-[12px] text-[var(--studio-fg-muted)]">
          {t('settings.aiMcp.description')}
        </p>
      </div>

      {/* Active provider selector */}
      <div className="flex flex-col gap-2">
        <span className="text-[12px] font-medium text-[var(--studio-fg)]">
          {t('settings.aiMcp.defaultProvider')}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {PROVIDER_CHOICES.map((opt) => {
            const active = aiProviderId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setAiProviderId(opt.id)}
                className={`studio-chip min-h-11 px-3 text-[11.5px] sm:min-h-10 ${
                  active ? 'studio-chip-active' : ''
                }`}
              >
                {t(opt.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Free tier status */}
      <section className="flex flex-col gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-[13px] font-semibold text-[var(--studio-fg)]">
              {t('settings.aiMcp.providerCardFreeTitle')}
            </h4>
            <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.providerCardFreeDesc')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshFreeStatus()}
            aria-label={t('ai.quota.refresh')}
            className="studio-btn min-h-11 min-w-11 shrink-0 sm:min-h-10 sm:min-w-10"
          >
            <RefreshCw
              className={`h-4 w-4 ${freeLoading ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        </div>

        <p className="text-[12px] text-[var(--studio-fg)]">
          {freeLoading
            ? t('settings.aiMcp.providerCardFreeLoading')
            : freeError
              ? t('settings.aiMcp.freeQuotaRefreshError')
              : !freeStatus || !freeStatus.freeTierAvailable
                ? t('ai.quota.unavailable')
                : t('ai.quota.remaining', {
                    remaining: freeStatus.remainingToday,
                    limit: freeStatus.dailyLimit,
                  })}
        </p>
      </section>

      {/* OpenRouter PKCE */}
      <section className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h4 className="text-[13px] font-semibold text-[var(--studio-fg)]">
              {t('settings.aiMcp.openRouterTitle')}
            </h4>
            <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.openRouterDesc')}
            </p>
          </div>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              openRouterConnected
                ? 'border-[var(--studio-success-border)] bg-[var(--studio-success-bg)] text-[var(--studio-success)]'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] text-[var(--studio-fg-muted)]'
            }`}
          >
            {openRouterConnected
              ? t('settings.aiMcp.openRouterConnected')
              : t('settings.aiMcp.openRouterNotConnected')}
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[200px] flex-1 flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-or-model`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.openRouterModelLabel')}
            </label>
            <input
              id={`${idPrefix}-or-model`}
              type="text"
              value={openRouterModel}
              onChange={(e) => setOpenRouterModel(e.target.value)}
              className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              saveOpenRouterModel(openRouterModel);
              showToast(t('settings.aiMcp.openRouterModelSavedToast'));
            }}
            className="studio-chip min-h-11 px-3 text-[12px] sm:min-h-10"
          >
            {t('settings.aiMcp.openRouterSaveModel')}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={openRouterBusy}
            onClick={() => void handleOpenRouterConnect()}
            className="studio-chip studio-chip-active min-h-11 gap-1.5 px-3 text-[12px] sm:min-h-10"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('settings.aiMcp.openRouterConnect')}</span>
          </button>
          {openRouterConnected ? (
            <button
              type="button"
              onClick={handleOpenRouterDisconnect}
              className="studio-chip min-h-11 px-3 text-[12px] text-[var(--studio-danger)] sm:min-h-10"
            >
              {t('settings.aiMcp.openRouterDisconnect')}
            </button>
          ) : null}
        </div>

        {openRouterError ? (
          <p role="alert" className="text-[11.5px] text-[var(--studio-danger)]">
            {openRouterError}
          </p>
        ) : null}
      </section>

      {/* BYOK */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
            <KeyRound className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('settings.aiMcp.byokTitle')}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.byokDesc')}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-byok-vendor`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.byokVendorLabel')}
            </label>
            <select
              id={`${idPrefix}-byok-vendor`}
              value={byokVendor}
              onChange={(e) => handleVendorChange(e.target.value as ByokVendorId)}
              className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
            >
              {BYOK_VENDORS.map((vendor) => (
                <option key={vendor.id} value={vendor.id} className="bg-[var(--studio-surface-elevated)]">
                  {t(vendor.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-byok-model`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.byokModelLabel')}
            </label>
            <input
              id={`${idPrefix}-byok-model`}
              type="text"
              value={byokModel}
              onChange={(e) => setByokModel(e.target.value)}
              className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
            />
          </div>
        </div>

        {byokVendor === 'custom' ? (
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-byok-baseurl`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.byokBaseUrlLabel')}
            </label>
            <input
              id={`${idPrefix}-byok-baseurl`}
              type="url"
              value={byokBaseUrl}
              onChange={(e) => setByokBaseUrl(e.target.value)}
              placeholder={t('settings.aiMcp.byokBaseUrlPlaceholder')}
              className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] sm:min-h-10"
            />
            <p className="text-[11px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.byokCustomUrlHint')}
            </p>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-byok-key`}
            className="text-[11.5px] font-medium text-[var(--studio-fg)]"
          >
            {t('settings.aiMcp.byokApiKeyLabel')}
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id={`${idPrefix}-byok-key`}
              type={showByokKey ? 'text' : 'password'}
              autoComplete="off"
              value={byokKeyInput}
              onChange={(e) => setByokKeyInput(e.target.value)}
              placeholder={t('settings.aiMcp.byokApiKeyPlaceholder')}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] sm:min-h-10"
            />
            <button
              type="button"
              onClick={() => setShowByokKey((prev) => !prev)}
              aria-label={
                showByokKey ? t('settings.aiMcp.byokHideKey') : t('settings.aiMcp.byokShowKey')
              }
              className="studio-btn min-h-11 min-w-11 shrink-0 sm:min-h-10 sm:min-w-10"
            >
              {showByokKey ? (
                <EyeOff className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[12px] text-[var(--studio-fg)] sm:min-h-10">
            <input
              type="checkbox"
              checked={byokSupportsVision}
              onChange={(e) => setByokSupportsVision(e.target.checked)}
              className="h-4 w-4 rounded border border-[var(--studio-border)] accent-[var(--studio-accent)]"
            />
            <span>{t('settings.aiMcp.byokVisionLabel')}</span>
          </label>

          <label className="flex min-h-11 cursor-pointer items-start gap-2 text-[12px] text-[var(--studio-fg)] sm:min-h-10">
            <input
              type="checkbox"
              checked={byokRemember}
              onChange={(e) => setByokRemember(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border border-[var(--studio-border)] accent-[var(--studio-accent)]"
            />
            <span className="flex flex-col">
              <span>{t('settings.aiMcp.rememberKeyLabel')}</span>
              <span className="text-[11px] text-[var(--studio-fg-muted)]">
                {t('settings.aiMcp.rememberKeyWarning')}
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleSaveByok}
            className="studio-chip studio-chip-active min-h-11 px-3 text-[12px] sm:min-h-10"
          >
            {t('settings.aiMcp.byokSave')}
          </button>
          <button
            type="button"
            disabled={byokTestState.status === 'testing'}
            onClick={() => void handleTestByok()}
            className="studio-chip min-h-11 gap-1.5 px-3 text-[12px] sm:min-h-10"
          >
            {byokTestState.status === 'testing' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden="true" />
            ) : null}
            <span>
              {byokTestState.status === 'testing'
                ? t('settings.aiMcp.byokTesting')
                : t('settings.aiMcp.byokTest')}
            </span>
          </button>
          <button
            type="button"
            onClick={handleClearByok}
            className="studio-chip min-h-11 px-3 text-[12px] text-[var(--studio-danger)] sm:min-h-10"
          >
            {t('settings.aiMcp.byokClear')}
          </button>
        </div>

        {byokTestState.status === 'ok' ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-1.5 text-[12px] text-[var(--studio-success)]">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('settings.aiMcp.byokTestOk', { ms: byokTestState.ms })}</span>
            </p>
            {byokDiscoveredModels.length > 0 ? (
              <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-2.5">
                <span className="text-[11px] font-medium text-[var(--studio-fg-muted)]">
                  {t('settings.aiMcp.byokDiscoveredModels', { count: byokDiscoveredModels.length })}
                </span>
                <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                  {byokDiscoveredModels.slice(0, 20).map((m) => {
                    const selected = byokModel.trim() === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setByokModel(m.id);
                          setByokSupportsVision(m.supportsVision);
                        }}
                        className={`studio-chip min-h-9 px-2.5 text-[11px] ${
                          selected ? 'studio-chip-active' : ''
                        }`}
                      >
                        <span className="max-w-[180px] truncate">{m.id}</span>
                        {m.supportsVision ? (
                          <span className="ml-1 text-[10px] opacity-75">
                            {t('ai.drawer.capBadge.vision')}
                          </span>
                        ) : null}
                        {m.supportsReasoning ? (
                          <span className="ml-1 text-[10px] opacity-75">
                            {t('ai.drawer.capBadge.reasoning')}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : byokTestState.status === 'error' ? (
          <p role="alert" className="flex items-start gap-1.5 text-[12px] text-[var(--studio-danger)]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('settings.aiMcp.byokTestFail', { message: byokTestState.message })}</span>
          </p>
        ) : null}

        <p className="text-[11px] text-[var(--studio-fg-muted)]">
          {t('settings.aiMcp.byokNeverSentFree')}
        </p>
      </section>

      {/* Local Ollama / LM Studio */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
            <HardDrive className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('settings.aiMcp.ollamaTitle')}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.ollamaDesc')}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[200px] flex-1 flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-ollama-url`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.ollamaBaseUrlLabel')}
            </label>
            <input
              id={`${idPrefix}-ollama-url`}
              type="url"
              value={ollamaBaseUrl}
              onChange={(e) => setOllamaBaseUrl(e.target.value)}
              className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
            />
          </div>
          <button
            type="button"
            disabled={ollamaDetecting}
            onClick={() => void handleDetectOllama()}
            className="studio-chip min-h-11 gap-1.5 px-3 text-[12px] sm:min-h-10"
          >
            {ollamaDetecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>
              {ollamaDetecting ? t('settings.aiMcp.ollamaDetecting') : t('settings.aiMcp.ollamaDetect')}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[200px] flex-1 flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-ollama-model`}
              className="text-[11.5px] font-medium text-[var(--studio-fg)]"
            >
              {t('settings.aiMcp.ollamaModelLabel')}
            </label>
            {ollamaModels.length > 0 ? (
              <select
                id={`${idPrefix}-ollama-model`}
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
              >
                {ollamaModels.map((modelName) => (
                  <option key={modelName} value={modelName} className="bg-[var(--studio-surface-elevated)]">
                    {modelName}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`${idPrefix}-ollama-model`}
                type="text"
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] sm:min-h-10"
              />
            )}
          </div>
          <button
            type="button"
            onClick={handleSaveOllama}
            className="studio-chip min-h-11 px-3 text-[12px] sm:min-h-10"
          >
            {t('settings.aiMcp.ollamaSave')}
          </button>
        </div>

        {ollamaFeedback.kind === 'ok' ? (
          <p className="text-[12px] text-[var(--studio-success)]">{ollamaFeedback.text}</p>
        ) : ollamaFeedback.kind === 'empty' ? (
          <p className="text-[12px] text-[var(--studio-fg-muted)]">{ollamaFeedback.text}</p>
        ) : ollamaFeedback.kind === 'error' ? (
          <div role="alert" className="flex flex-col gap-1 text-[11.5px] text-[var(--studio-danger)]">
            <p>{ollamaFeedback.text}</p>
            {ollamaFeedback.corsHint ? (
              <p className="text-[var(--studio-fg-muted)]">
                {t('settings.aiMcp.ollamaCorsHint', { origin })}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Offline Helper summary */}
      <section className="rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <h4 className="text-[13px] font-semibold text-[var(--studio-fg)]">
          {t('settings.aiMcp.offlineTitle')}
        </h4>
        <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
          {t('settings.aiMcp.offlineDesc')}
        </p>
      </section>

      <div className="studio-divider-x" aria-hidden="true" />

      {/* Section 2: Global MCP Agents & Live Bridge */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
              <Plug className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('settings.aiMcp.mcpTitle')}</span>
            </h4>
            <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.mcpDesc')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mcpBridgeEnabled}
            aria-label={t('settings.aiMcp.mcpEnable')}
            onClick={() => setMcpBridgeEnabled(!mcpBridgeEnabled)}
            className={`relative inline-flex min-h-11 h-11 w-[52px] shrink-0 items-center rounded-full px-1 transition-colors sm:min-h-10 sm:h-10 ${
              mcpBridgeEnabled ? 'bg-[var(--studio-active-bg)]' : 'bg-[var(--studio-track)]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-6 w-6 rounded-full transition-transform duration-150 ${
                mcpBridgeEnabled
                  ? 'translate-x-[20px] bg-[var(--studio-active-fg)]'
                  : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.mcpStatusLabel')}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${bridgeBadgeClass}`}
          >
            {!currentUser || (!mcpBridgeEnabled && mcpBridgeStatus === 'disconnected')
              ? t('settings.aiMcp.mcpStatus.off')
              : t(`settings.aiMcp.mcpStatus.${mcpBridgeStatus}` as TranslationKey)}
          </span>
        </div>

        {!currentUser ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[11.5px] text-[var(--studio-fg-muted)]">
            <span className="min-w-0 flex-1">{t('settings.aiMcp.mcpSignInNotice')}</span>
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                openAuthModal();
              }}
              className="studio-chip min-h-11 px-3 text-[11.5px] font-medium text-[var(--studio-fg)] sm:min-h-10"
            >
              {t('settings.aiMcp.mcpSignInButton')}
            </button>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5 border-t border-[var(--studio-divider)] pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--studio-fg)]">
              {t('settings.aiMcp.mcpLogTitle')} ({t('settings.aiMcp.mcpLogCount', { count: Math.min(10, mcpActivityLog.length) })})
            </span>
            <button
              type="button"
              disabled={mcpActivityLog.length === 0}
              onClick={clearMcpActivity}
              className="studio-chip min-h-11 gap-1 px-2.5 text-[11px] sm:min-h-10"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('settings.aiMcp.mcpLogClear')}</span>
            </button>
          </div>
          {mcpActivityLog.length === 0 ? (
            <p className="text-[11.5px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.mcpLogEmpty')}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {mcpActivityLog.slice(0, 10).map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <code className="font-mono font-semibold text-[var(--studio-fg)]">
                      {entry.tool}
                    </code>
                    <p className="truncate text-[var(--studio-fg-muted)]">{entry.summary}</p>
                  </div>
                  <span
                    className={
                      entry.ok ? 'text-[var(--studio-success)]' : 'text-[var(--studio-danger)]'
                    }
                  >
                    {entry.ok ? 'OK' : 'ERR'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Remote MCP URL + Global Agent Setup */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
            <Terminal className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('settings.aiMcp.mcpSetupTitle')}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.mcpSetupDesc')}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-remote-mcp-url`}
            className="text-[11.5px] font-medium text-[var(--studio-fg)]"
          >
            {t('settings.aiMcp.remoteMcpUrlLabel')}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={`${idPrefix}-remote-mcp-url`}
              type="text"
              readOnly
              value={remoteMcpUrl}
              className="min-h-11 min-w-[200px] flex-1 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 font-mono text-[12px] text-[var(--studio-fg)] sm:min-h-10"
            />
            <button
              type="button"
              onClick={async () => {
                if (await copyText(remoteMcpUrl)) flashCopied('mcp-url');
              }}
              className="studio-chip min-h-11 gap-1.5 px-3 text-[12px] sm:min-h-10"
            >
              {copiedKey === 'mcp-url' ? (
                <Check className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {copiedKey === 'mcp-url' ? t('settings.aiMcp.copied') : t('settings.aiMcp.copyUrl')}
              </span>
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={t('settings.aiMcp.mcpSetupTitle')}
          className="flex flex-wrap gap-1.5"
        >
          {AGENT_TABS.map((agent) => {
            const active = activeAgent === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                role="tab"
                id={`${idPrefix}-agent-tab-${agent.id}`}
                aria-selected={active}
                onClick={() => setActiveAgent(agent.id)}
                className={`studio-chip min-h-11 px-2.5 text-[11.5px] sm:min-h-10 ${
                  active ? 'studio-chip-active' : ''
                }`}
              >
                {t(agent.labelKey)}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${idPrefix}-agent-tab-${activeAgent}`}
          className="flex flex-col gap-2"
        >
          {activeAgent === 'repo-cli' ? (
            <p className="text-[11px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.mcpRepoCliHint')}
            </p>
          ) : null}
          <pre className="studio-scrollbar overflow-x-auto rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--studio-fg)]">
            <code>{activeSnippet}</code>
          </pre>
          <div>
            <button
              type="button"
              onClick={async () => {
                if (await copyText(activeSnippet)) flashCopied(`snippet-${activeAgent}`);
              }}
              className="studio-chip min-h-11 gap-1.5 px-3 text-[12px] sm:min-h-10"
            >
              {copiedKey === `snippet-${activeAgent}` ? (
                <Check className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {copiedKey === `snippet-${activeAgent}`
                  ? t('settings.aiMcp.mcpSnippetCopied')
                  : t('settings.aiMcp.mcpCopySnippet')}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Personal API Keys */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
            <KeyRound className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('settings.aiMcp.apiKeysTitle')}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.apiKeysDesc')}
          </p>
        </div>

        {!currentUser ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-3">
            <p className="text-[12px] text-[var(--studio-fg-muted)]">
              {t('settings.aiMcp.apiKeysLoginRequired')}
            </p>
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                openAuthModal('login');
              }}
              className="studio-chip studio-chip-active min-h-11 px-3 text-[12px] sm:min-h-10"
            >
              {t('settings.aiMcp.apiKeysSignIn')}
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={(e) => void handleCreateApiKey(e)} className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-[200px] flex-1 flex-col gap-1">
                <label
                  htmlFor={`${idPrefix}-new-key-name`}
                  className="text-[11.5px] font-medium text-[var(--studio-fg)]"
                >
                  {t('settings.aiMcp.apiKeysNameLabel')}
                </label>
                <input
                  id={`${idPrefix}-new-key-name`}
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder={t('settings.aiMcp.apiKeysNamePlaceholder')}
                  className="min-h-11 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 text-[12px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] sm:min-h-10"
                />
              </div>
              <button
                type="submit"
                disabled={creatingKey || newKeyName.trim().length === 0}
                className="studio-chip studio-chip-active min-h-11 px-3 text-[12px] sm:min-h-10"
              >
                {creatingKey ? t('settings.aiMcp.apiKeysCreating') : t('settings.aiMcp.apiKeysCreate')}
              </button>
            </form>

            {createdPlaintextKey ? (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-xl border border-[var(--studio-warning-border)] bg-[var(--studio-warning-bg)] p-3"
              >
                <div className="flex items-start gap-1.5 text-[var(--studio-warning)]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <div>
                    <p className="text-[12px] font-semibold">
                      {t('settings.aiMcp.apiKeysCreatedTitle')}
                    </p>
                    <p className="text-[11px]">{t('settings.aiMcp.apiKeysCreatedWarning')}</p>
                  </div>
                </div>
                <code className="break-all rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-2.5 py-2 font-mono text-[11.5px] text-[var(--studio-fg)]">
                  {createdPlaintextKey}
                </code>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (await copyText(createdPlaintextKey)) flashCopied('pat-once');
                    }}
                    className="studio-chip min-h-11 gap-1.5 px-3 text-[11.5px] sm:min-h-10"
                  >
                    {copiedKey === 'pat-once' ? (
                      <Check className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>
                      {copiedKey === 'pat-once'
                        ? t('settings.aiMcp.copied')
                        : t('settings.aiMcp.apiKeysCopy')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatedPlaintextKey(null)}
                    className="studio-chip min-h-11 px-3 text-[11.5px] sm:min-h-10"
                  >
                    {t('settings.aiMcp.apiKeysDismiss')}
                  </button>
                </div>
              </div>
            ) : null}

            {keysLoading ? (
              <p className="flex items-center gap-1.5 text-[12px] text-[var(--studio-fg-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden="true" />
                <span>{t('settings.aiMcp.apiKeysLoading')}</span>
              </p>
            ) : keysError ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--studio-danger)]">
                <span>{t('settings.aiMcp.apiKeysError', { message: keysError })}</span>
                <button
                  type="button"
                  onClick={() => void loadApiKeys()}
                  className="studio-chip min-h-11 px-2.5 text-[11px] sm:min-h-10"
                >
                  {t('ai.drawer.retry')}
                </button>
              </div>
            ) : apiKeys.length === 0 ? (
              <p className="text-[12px] text-[var(--studio-fg-muted)]">
                {t('settings.aiMcp.apiKeysEmpty')}
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {apiKeys.map((keyItem) => (
                  <li
                    key={keyItem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-[var(--studio-fg)]">
                        {keyItem.name}
                      </p>
                      <p className="text-[11px] text-[var(--studio-fg-muted)]">
                        {t('settings.aiMcp.apiKeysPrefixLabel')}: <code>{keyItem.keyPrefix}</code>
                        {' · '}
                        {t('settings.aiMcp.apiKeysCreatedAtLabel')}: {formatDate(keyItem.createdAt)}
                        {' · '}
                        {t('settings.aiMcp.apiKeysLastUsedLabel')}:{' '}
                        {keyItem.lastUsedAt
                          ? formatDate(keyItem.lastUsedAt)
                          : t('settings.aiMcp.apiKeysNeverUsed')}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={revokingKeyId === keyItem.id}
                      onClick={() => void handleRevokeApiKey(keyItem.id)}
                      className="studio-chip min-h-11 px-3 text-[11.5px] text-[var(--studio-danger)] sm:min-h-10"
                    >
                      {revokingKeyId === keyItem.id
                        ? t('settings.aiMcp.apiKeysRevoking')
                        : t('settings.aiMcp.apiKeysRevoke')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {/* Connected OAuth Apps */}
      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--studio-fg)]">
            <Globe className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('settings.aiMcp.oauthAppsTitle')}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.oauthAppsDesc')}
          </p>
        </div>

        {!currentUser ? (
          <p className="text-[12px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.oauthAppsLoginRequired')}
          </p>
        ) : grantsLoading ? (
          <p className="flex items-center gap-1.5 text-[12px] text-[var(--studio-fg-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden="true" />
            <span>{t('settings.aiMcp.oauthAppsLoading')}</span>
          </p>
        ) : grantsError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--studio-danger)]">
            <span>{t('settings.aiMcp.oauthAppsError', { message: grantsError })}</span>
            <button
              type="button"
              onClick={() => void loadGrants()}
              className="studio-chip min-h-11 px-2.5 text-[11px] sm:min-h-10"
            >
              {t('ai.drawer.retry')}
            </button>
          </div>
        ) : grants.length === 0 ? (
          <p className="text-[12px] text-[var(--studio-fg-muted)]">
            {t('settings.aiMcp.oauthAppsEmpty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {grants.map((grant) => (
              <li
                key={grant.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-semibold text-[var(--studio-fg)]">
                    {grant.clientName || grant.clientId}
                  </p>
                  <p className="text-[11px] text-[var(--studio-fg-muted)]">
                    {t('settings.aiMcp.oauthAppsScopeLabel')}: {grant.scopes.join(', ')}
                    {' · '}
                    {t('settings.aiMcp.oauthAppsGrantedLabel')}: {formatDate(grant.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={revokingGrantId === grant.id}
                  onClick={() => void handleRevokeGrant(grant)}
                  className="studio-chip min-h-11 px-3 text-[11.5px] text-[var(--studio-danger)] sm:min-h-10"
                >
                  {revokingGrantId === grant.id
                    ? t('settings.aiMcp.oauthAppsRevoking')
                    : t('settings.aiMcp.oauthAppsRevoke')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
