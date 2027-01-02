import {
  GURAT_DRAWING_HANDBOOK,
  getToolDefinitions,
  getToolSpec,
  type ToolJsonSchema,
} from '../engine/ai/toolCatalog';
import type {
  GuratAiToolName,
  GuratCommandExecutor,
  ToolImagePayload,
} from '../engine/ai/types';
import {
  CURATED_FREE_MODELS,
  CURATED_VENDOR_MODELS,
  discoverProviderModels,
  inferModelInfo,
  resolveProviderCapabilities,
  type AIProviderAdapter,
  type AiBillingMode,
  type AiChatMessage,
  type AiFileAttachment,
  type AiModelDiscoveryResult,
  type AiPermissionMode,
  type AiProviderAdapter,
  type AiProviderId,
  type AiProviderStepRequest,
  type AiProviderStepResponse,
  type AiToolCallRequest,
  type ByokConfig,
  type ByokVendorId,
  type FreeAiModelDescriptor,
  type FreeAiStatusResponse,
  type LocalOllamaConfig,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ReasoningLevel,
} from '../engine/ai/providers';
import { translate, type Locale } from '../i18n';
import { readStoredOpenRouterKey } from './openRouterOAuth';

export {
  CURATED_FREE_MODELS,
  CURATED_VENDOR_MODELS,
  discoverProviderModels,
  inferModelInfo,
  resolveProviderCapabilities,
  type AIProviderAdapter,
  type AiBillingMode,
  type AiChatMessage,
  type AiFileAttachment,
  type AiModelDiscoveryResult,
  type AiPermissionMode,
  type AiProviderAdapter,
  type AiProviderId,
  type AiProviderStepRequest,
  type AiProviderStepResponse,
  type AiToolCallRequest,
  type ByokConfig,
  type ByokVendorId,
  type FreeAiModelDescriptor,
  type FreeAiStatusResponse,
  type LocalOllamaConfig,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ReasoningLevel,
};

export interface AiLoopStepInfo {
  stepIndex: number;
  tool: string;
  args: Record<string, unknown>;
  ok?: boolean;
  summary?: string;
  error?: string;
}

export interface ToolApprovalRequest {
  tool: GuratAiToolName;
  args: Record<string, unknown>;
  reason: string;
}

export interface GuratAiTurnOptions {
  providerId: AiProviderId;
  adapter?: AiProviderAdapter;
  userMessage: string;
  history?: AiChatMessage[];
  locale: Locale;
  executor: GuratCommandExecutor;
  onTextDelta?: (delta: string) => void;
  onStepStart?: (step: AiLoopStepInfo) => void;
  onStepComplete?: (step: AiLoopStepInfo) => void;
  onToolApprovalRequest?: (req: ToolApprovalRequest) => Promise<boolean>;
  signal?: AbortSignal;
  includeViewportImage?: boolean;
  referenceImages?: ToolImagePayload[];
  attachments?: AiFileAttachment[];
  autoFitCamera?: boolean;
  permissionMode?: AiPermissionMode;
  reasoningLevel?: ReasoningLevel;
  temperature?: number;
  webSearch?: boolean;
  maxSteps?: number;
  toolSchemaMode?: 'full' | 'compact';
  enforceToolCallForEdits?: boolean;
  byokConfig?: ByokConfig;
  byokApiKey?: string;
  openRouterApiKey?: string;
  openRouterModel?: string;
  openRouterSupportsVision?: boolean;
  freeModel?: string;
  freeSupportsVision?: boolean;
  ollamaConfig?: LocalOllamaConfig;
  fetchImpl?: typeof fetch;
}

export interface GuratAiTurnResult {
  ok: boolean;
  text: string;
  steps: AiLoopStepInfo[];
  undoableMutations: number;
  errorCode?: string;
  error?: string;
  resetAt?: string;
}

export interface ByokVendorPreset {
  id: ByokVendorId;
  defaultModel: string;
  endpointUrl: string;
  transport: 'direct-openai' | 'proxy-anthropic' | 'proxy-openai';
  defaultVision: boolean;
}

export const MAX_AI_LOOP_STEPS = 10;

export const BYOK_CONFIG_STORAGE_KEY = 'gurat-ai-byok-config-v1';
export const BYOK_API_KEY_STORAGE_KEY = 'gurat-ai-byok-key-v1';
export const OLLAMA_CONFIG_STORAGE_KEY = 'gurat-ai-ollama-config-v1';
export const DEFAULT_OPENROUTER_MODEL = 'openai/gpt-4o-mini';

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';
const DEFAULT_MAX_TOKENS = 2048;
const VISION_MODEL_HINT_RE =
  /(gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|gemini|llama-4|mistral-small-3\.1|llava|pixtral|qwen.*vl|vision|gemma-3)/i;

const CORE_FREE_TOOL_NAMES = new Set<GuratAiToolName>([
  'run_studio_batch',
  'extrude_shape',
  'add_house',
  'add_mountain_range',
  'add_tree',
  'fit_camera',
  'draw_shapes',
  'draw_strokes',
  'create_fill_regions',
  'manage_3d_guides',
  'set_environment_and_lights',
  'set_camera',
  'manage_canvases_and_layers',
  'configure_tool',
  'inspect_scene',
]);

const ACTION_EDIT_PROMPT_RE =
  /\b(build|draw|create|make|add|paint|sketch|design|render|place|put|generate|construct|model|sculpt|fill|color|colour|light|illuminate|set|change|move|rotate|scale|delete|remove|erase|duplicate|animate|buat|buatkan|gambar|gambarkan|lukis|tambah|tambahkan|ubah|atur|warnai|hapus|bikin|bikinkan|desain|pasang|letakkan)\b/i;

const READ_ONLY_QUESTION_RE =
  /^\s*(what|which|how many|describe|explain|list|show me what|tell me|apa|berapa|jelaskan|sebutkan)\b/i;

export function isActionEditPrompt(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) return false;
  if (ACTION_EDIT_PROMPT_RE.test(trimmed)) return true;
  if (READ_ONLY_QUESTION_RE.test(trimmed)) return false;
  return false;
}

function selectToolsForTurn(
  userMessage: string,
  providerId: AiProviderId,
  explicitMode?: 'full' | 'compact',
): ToolJsonSchema[] {
  const mode = explicitMode ?? 'compact';
  const all = getToolDefinitions(mode);
  if (explicitMode !== undefined || providerId !== 'gurat-free') {
    return all;
  }

  const lower = userMessage.toLowerCase();
  const allowed = new Set<GuratAiToolName>(CORE_FREE_TOOL_NAMES);

  if (/\b(vector|bezier|curve|path|anchor|kurva|vektor)\b/.test(lower)) {
    allowed.add('draw_vector_paths');
  }
  if (/\b(pixel|raster|smudge|blur|dodge|burn|eraser|sponge|piksel)\b/.test(lower)) {
    allowed.add('paint_pixel_layer');
  }
  if (/\b(comic|panel|balloon|speech|caption|speedline|komik|balon)\b/.test(lower)) {
    allowed.add('manage_comic');
  }
  if (/\b(anim|frame|timeline|keyframe|onion|fps|animasi)\b/.test(lower)) {
    allowed.add('manage_animation');
  }
  if (/\b(bookmark|storyboard|shot|cut|sequence|audio|kamera)\b/.test(lower)) {
    allowed.add('manage_bookmarks');
    allowed.add('manage_storyboard_and_audio');
  }
  if (/\b(brush|kuas|pack|preset|custom brush)\b/.test(lower)) {
    allowed.add('list_brushes');
    allowed.add('create_custom_brush');
  }
  if (/\b(transform|select|move|rotate|scale|delete|remove|duplicate|copy|geser|putar|hapus|duplikat)\b/.test(lower)) {
    allowed.add('transform_objects');
    allowed.add('get_object_details');
  }
  if (/\b(group|layer|modifier|mirror|symmetry|outline|boil|grup|simetri)\b/.test(lower)) {
    allowed.add('apply_group_modifiers');
  }
  if (/\b(volume|wall|room|extrude|asset|furniture|tree|dinding|ruang|furnitur)\b/.test(lower)) {
    allowed.add('manage_volumes_and_assets');
  }
  if (/\b(measure|ruler|grid|perspective|stencil|ukur|penggaris|perspektif)\b/.test(lower)) {
    allowed.add('manage_measurements_and_guides_2d');
  }
  if (/\b(export|png|svg|glb|obj|ora|download|ekspor)\b/.test(lower)) {
    allowed.add('export_artwork');
  }
  if (/\b(project|cloud|save|rename|proyek|simpan)\b/.test(lower)) {
    allowed.add('manage_projects');
  }
  if (/\b(undo|redo|urungkan)\b/.test(lower)) {
    allowed.add('undo_redo');
  }
  if (/\b(capture|screenshot|inspect|look|lihat|tangkapan)\b/.test(lower)) {
    allowed.add('capture_viewport');
  }

  return all.filter((tool) => allowed.has(tool.name));
}

export const BYOK_VENDOR_PRESETS: Record<ByokVendorId, ByokVendorPreset> = {
  openai: {
    id: 'openai',
    defaultModel: 'gpt-4o-mini',
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    transport: 'direct-openai',
    defaultVision: true,
  },
  anthropic: {
    id: 'anthropic',
    defaultModel: 'claude-3-5-sonnet-latest',
    endpointUrl: 'https://api.anthropic.com/v1/messages',
    transport: 'proxy-anthropic',
    defaultVision: true,
  },
  gemini: {
    id: 'gemini',
    defaultModel: 'gemini-2.5-flash',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    transport: 'direct-openai',
    defaultVision: true,
  },
  openrouter: {
    id: 'openrouter',
    defaultModel: DEFAULT_OPENROUTER_MODEL,
    endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
    transport: 'direct-openai',
    defaultVision: true,
  },
  groq: {
    id: 'groq',
    defaultModel: 'llama-3.3-70b-versatile',
    endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
    transport: 'direct-openai',
    defaultVision: false,
  },
  deepseek: {
    id: 'deepseek',
    defaultModel: 'deepseek-chat',
    endpointUrl: 'https://api.deepseek.com/chat/completions',
    transport: 'direct-openai',
    defaultVision: false,
  },
  together: {
    id: 'together',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    endpointUrl: 'https://api.together.xyz/v1/chat/completions',
    transport: 'direct-openai',
    defaultVision: false,
  },
  custom: {
    id: 'custom',
    defaultModel: '',
    endpointUrl: '',
    transport: 'proxy-openai',
    defaultVision: false,
  },
};

function getSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function redactSecret(text: string, secret?: string): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

function inferSupportsVision(model: string, explicit?: boolean, fallback = false): boolean {
  if (typeof explicit === 'boolean') return explicit;
  if (model && VISION_MODEL_HINT_RE.test(model)) return true;
  return fallback;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function normalizeOllamaBaseUrl(raw: string): string {
  return normalizeBaseUrl(raw).replace(/\/v1$/i, '');
}

function isLocalHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

export function readByokConfig(): ByokConfig {
  const fallback: ByokConfig = {
    vendor: 'openai',
    model: BYOK_VENDOR_PRESETS.openai.defaultModel,
    rememberKeyLocally: false,
    supportsVision: BYOK_VENDOR_PRESETS.openai.defaultVision,
  };
  const storage = getLocalStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(BYOK_CONFIG_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ByokConfig>;
    const vendor: ByokVendorId =
      parsed.vendor && parsed.vendor in BYOK_VENDOR_PRESETS ? parsed.vendor : 'openai';
    const preset = BYOK_VENDOR_PRESETS[vendor];
    return {
      vendor,
      model:
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model.trim()
          : preset.defaultModel,
      ...(typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim().length > 0
        ? { baseUrl: parsed.baseUrl.trim() }
        : {}),
      rememberKeyLocally: Boolean(parsed.rememberKeyLocally),
      supportsVision:
        typeof parsed.supportsVision === 'boolean'
          ? parsed.supportsVision
          : preset.defaultVision,
    };
  } catch {
    return fallback;
  }
}

export function saveByokConfig(cfg: ByokConfig): void {
  const storage = getLocalStorage();
  if (!storage) return;
  const sanitized: ByokConfig = {
    vendor: cfg.vendor in BYOK_VENDOR_PRESETS ? cfg.vendor : 'openai',
    model: cfg.model.trim(),
    ...(cfg.baseUrl?.trim() ? { baseUrl: cfg.baseUrl.trim() } : {}),
    rememberKeyLocally: Boolean(cfg.rememberKeyLocally),
    ...(typeof cfg.supportsVision === 'boolean' ? { supportsVision: cfg.supportsVision } : {}),
  };
  try {
    storage.setItem(BYOK_CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage errors
  }
}

export function readByokApiKey(): string | null {
  const sessionKey = getSessionStorage()?.getItem(BYOK_API_KEY_STORAGE_KEY);
  if (sessionKey && sessionKey.trim().length > 0) return sessionKey.trim();
  const localKey = getLocalStorage()?.getItem(BYOK_API_KEY_STORAGE_KEY);
  if (localKey && localKey.trim().length > 0) return localKey.trim();
  return null;
}

/**
 * Stores BYOK API key in sessionStorage by default. Persists to localStorage
 * only when rememberLocally is explicitly true; clears localStorage otherwise.
 */
export function saveByokApiKey(key: string, rememberLocally: boolean): void {
  const trimmed = key.trim();
  if (!trimmed) {
    clearByokApiKey();
    return;
  }
  const session = getSessionStorage();
  const local = getLocalStorage();
  session?.setItem(BYOK_API_KEY_STORAGE_KEY, trimmed);
  if (rememberLocally) {
    local?.setItem(BYOK_API_KEY_STORAGE_KEY, trimmed);
  } else {
    local?.removeItem(BYOK_API_KEY_STORAGE_KEY);
  }
}

export function clearByokApiKey(): void {
  getSessionStorage()?.removeItem(BYOK_API_KEY_STORAGE_KEY);
  getLocalStorage()?.removeItem(BYOK_API_KEY_STORAGE_KEY);
}

export function readOllamaConfig(): LocalOllamaConfig {
  const fallback: LocalOllamaConfig = {
    baseUrl: DEFAULT_OLLAMA_BASE_URL,
    model: DEFAULT_OLLAMA_MODEL,
    supportsVision: false,
  };
  const storage = getLocalStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(OLLAMA_CONFIG_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LocalOllamaConfig>;
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim().length > 0
          ? normalizeOllamaBaseUrl(parsed.baseUrl)
          : DEFAULT_OLLAMA_BASE_URL,
      model:
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model.trim()
          : DEFAULT_OLLAMA_MODEL,
      supportsVision: Boolean(parsed.supportsVision),
    };
  } catch {
    return fallback;
  }
}

export function saveOllamaConfig(cfg: LocalOllamaConfig): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(
      OLLAMA_CONFIG_STORAGE_KEY,
      JSON.stringify({
        baseUrl: normalizeOllamaBaseUrl(cfg.baseUrl || DEFAULT_OLLAMA_BASE_URL),
        model: cfg.model.trim(),
        supportsVision: Boolean(cfg.supportsVision),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export async function fetchFreeAiStatus(
  fetchImpl: typeof fetch = fetch,
): Promise<FreeAiStatusResponse> {
  const res = await fetchImpl('/api/ai/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Status request failed with HTTP ${res.status}.`);
  }
  return (await res.json()) as FreeAiStatusResponse;
}

export async function detectOllamaModels(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; models: string[] } | { ok: false; error: string; corsHint?: boolean }> {
  const clean = normalizeOllamaBaseUrl(baseUrl || DEFAULT_OLLAMA_BASE_URL);
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return { ok: false, error: 'Enter a valid local server URL such as http://localhost:11434.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Server URL must use http or https.' };
  }

  try {
    const tagsRes = await fetchImpl(`${clean}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (tagsRes.ok) {
      const json = (await tagsRes.json()) as { models?: Array<{ name?: unknown; model?: unknown }> };
      const names = (json.models ?? [])
        .map((m) => (typeof m.name === 'string' ? m.name : typeof m.model === 'string' ? m.model : ''))
        .filter((s) => s.length > 0);
      return { ok: true, models: names };
    }

    const v1Res = await fetchImpl(`${clean}/v1/models`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (v1Res.ok) {
      const json = (await v1Res.json()) as { data?: Array<{ id?: unknown }> };
      const ids = (json.data ?? [])
        .map((m) => (typeof m.id === 'string' ? m.id : ''))
        .filter((s) => s.length > 0);
      return { ok: true, models: ids };
    }

    return {
      ok: false,
      error: `Local server returned HTTP ${tagsRes.status}.`,
      corsHint: tagsRes.status === 403,
    };
  } catch (err) {
    const isNetworkOrCors = err instanceof TypeError;
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reach local model server.',
      ...(isNetworkOrCors ? { corsHint: true } : {}),
    };
  }
}

function parseJsonToolArguments(raw: unknown): Record<string, unknown> {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function formatToolsForOpenAi(tools: ToolJsonSchema[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function formatToolsForAnthropic(tools: ToolJsonSchema[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}

function buildTextAttachmentSuffix(attachments?: AiFileAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const blocks: string[] = [];
  for (const att of attachments) {
    if (att.kind === 'text' && att.textContent) {
      const clipped =
        att.textContent.length > 24_000
          ? `${att.textContent.slice(0, 24_000)}\n...[truncated]`
          : att.textContent;
      blocks.push(`\n\n--- Attached file: ${att.name} (${att.mimeType || 'text/plain'}) ---\n${clipped}\n--- End of ${att.name} ---`);
    } else if (att.kind === 'document' && !att.base64) {
      blocks.push(`\n\n[Attached document: ${att.name} (${att.mimeType})]`);
    }
  }
  return blocks.join('');
}

function classifyHttpProviderError(status: number, message: string): { errorCode: string; message: string } {
  const lower = message.toLowerCase();
  if (status === 401 || status === 403 || /invalid api key|unauthorized|authentication|incorrect api key/i.test(lower)) {
    return {
      errorCode: 'INVALID_API_KEY',
      message: `Authentication failed (HTTP ${status}): ${message}. Check your API key in AI & MCP settings.`,
    };
  }
  if (status === 429 || /rate limit|quota|insufficient_quota|credit|billing/i.test(lower)) {
    return {
      errorCode: 'QUOTA_EXCEEDED',
      message: `Provider quota or rate limit reached (HTTP ${status}): ${message}`,
    };
  }
  if (/does not support tools|tool.?use.*not supported|function.?call.*not supported/i.test(lower)) {
    return {
      errorCode: 'TOOLS_UNSUPPORTED',
      message: `Selected model does not support tool calling: ${message}. Switch to a tool-capable model.`,
    };
  }
  return { errorCode: 'PROVIDER_ERROR', message };
}

export function requiresToolApproval(
  tool: GuratAiToolName,
  args: Record<string, unknown>,
  permissionMode: AiPermissionMode,
): { required: boolean; reason: string } {
  if (permissionMode === 'full-access') {
    return { required: false, reason: '' };
  }
  const spec = getToolSpec(tool);
  if (spec?.category === 'read') {
    return { required: false, reason: '' };
  }
  if (permissionMode === 'ask') {
    return {
      required: true,
      reason: `Approve tool "${tool}" to modify the Gurat scene or project.`,
    };
  }
  // Default 'auto' mode: auto-run drawing/camera/light tools; ask for destructive or project-level actions
  if (tool === 'manage_projects' && args.action !== 'list_cloud') {
    return {
      required: true,
      reason: `Approve project action "${String(args.action ?? 'modify')}" via manage_projects.`,
    };
  }
  if (tool === 'export_artwork') {
    return {
      required: true,
      reason: `Approve exporting artwork (${String(args.format ?? 'file')}).`,
    };
  }
  if (tool === 'transform_objects' && args.action === 'delete') {
    return {
      required: true,
      reason: 'Approve deleting selected scene objects.',
    };
  }
  return { required: false, reason: '' };
}

function formatMessagesForOpenAi(
  messages: AiChatMessage[],
  includeImages: boolean,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const deferredToolImages: Record<string, unknown>[] = [];
  const flushDeferredToolImages = () => {
    if (deferredToolImages.length === 0) return;
    out.push(...deferredToolImages);
    deferredToolImages.length = 0;
  };

  for (const msg of messages) {
    if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId ?? 'call_0',
        name: msg.name ?? 'tool',
        content: msg.content,
      });
      if (includeImages && msg.images && msg.images.length > 0) {
        deferredToolImages.push({
          role: 'user',
          content: [
            { type: 'text', text: `Viewport image from ${msg.name ?? 'tool'}:` },
            ...msg.images.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
            })),
          ],
        });
      }
      continue;
    }

    flushDeferredToolImages();

    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      out.push({
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      });
      continue;
    }

    if (msg.role === 'user') {
      const fullText = `${msg.content}${buildTextAttachmentSuffix(msg.attachments)}`;
      const imageUrls: string[] = [];
      if (includeImages && msg.images && msg.images.length > 0) {
        for (const img of msg.images) {
          imageUrls.push(`data:${img.mimeType};base64,${img.base64}`);
        }
      }
      if (includeImages && msg.attachments && msg.attachments.length > 0) {
        for (const att of msg.attachments) {
          if (att.kind === 'image' && att.base64) {
            imageUrls.push(`data:${att.mimeType};base64,${att.base64}`);
          }
        }
      }
      if (imageUrls.length > 0) {
        out.push({
          role: 'user',
          content: [
            { type: 'text', text: fullText },
            ...imageUrls.map((url) => ({
              type: 'image_url',
              image_url: { url },
            })),
          ],
        });
        continue;
      }
      out.push({
        role: 'user',
        content: fullText,
      });
      continue;
    }

    out.push({
      role: msg.role,
      content: msg.content,
    });
  }

  flushDeferredToolImages();
  return out;
}

function formatMessagesForAnthropic(
  messages: AiChatMessage[],
  includeImages: boolean,
): { system: string; messages: Record<string, unknown>[] } {
  const systemParts: string[] = [];
  const out: Record<string, unknown>[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemParts.push(msg.content);
      continue;
    }

    if (msg.role === 'assistant') {
      const blocks: Record<string, unknown>[] = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      out.push({ role: 'assistant', content: blocks.length > 0 ? blocks : msg.content });
      continue;
    }

    if (msg.role === 'tool') {
      const contentBlocks: Record<string, unknown>[] = [{ type: 'text', text: msg.content }];
      if (includeImages && msg.images && msg.images.length > 0) {
        for (const img of msg.images) {
          contentBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.base64,
            },
          });
        }
      }
      const toolResultBlock: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId ?? 'call_0',
        content: contentBlocks,
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Record<string, unknown>[]).push(toolResultBlock);
      } else {
        out.push({ role: 'user', content: [toolResultBlock] });
      }
      continue;
    }

    const fullText = `${msg.content}${buildTextAttachmentSuffix(msg.attachments)}`;
    const blocks: Record<string, unknown>[] = [{ type: 'text', text: fullText }];
    if (includeImages && msg.images && msg.images.length > 0) {
      for (const img of msg.images) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mimeType,
            data: img.base64,
          },
        });
      }
    }
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (includeImages && att.kind === 'image' && att.base64) {
          blocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: att.mimeType,
              data: att.base64,
            },
          });
        } else if (att.kind === 'document' && att.base64 && att.mimeType === 'application/pdf') {
          blocks.push({
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: att.base64,
            },
          });
        }
      }
    }
    if (blocks.length > 1) {
      out.push({ role: 'user', content: blocks });
    } else {
      out.push({ role: 'user', content: fullText });
    }
  }

  return { system: systemParts.join('\n\n'), messages: out };
}

function parseOpenAiResponse(raw: unknown): { text: string; toolCalls: AiToolCallRequest[] } {
  if (!isPlainObject(raw)) return { text: '', toolCalls: [] };
  const choices = Array.isArray(raw.choices) ? raw.choices : [];
  const first = isPlainObject(choices[0]) ? choices[0] : null;
  const message = isPlainObject(first?.message) ? first.message : null;
  const text = typeof message?.content === 'string' ? message.content : '';
  const rawCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
  const toolCalls: AiToolCallRequest[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const entry = rawCalls[i];
    if (!isPlainObject(entry)) continue;
    const fn = isPlainObject(entry.function) ? entry.function : null;
    const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
    if (!name) continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `call_${i + 1}`;
    toolCalls.push({
      id,
      name,
      arguments: parseJsonToolArguments(fn?.arguments),
    });
  }
  return { text, toolCalls };
}

function parseAnthropicResponse(raw: unknown): { text: string; toolCalls: AiToolCallRequest[] } {
  if (!isPlainObject(raw)) return { text: '', toolCalls: [] };
  const content = Array.isArray(raw.content) ? raw.content : [];
  const textParts: string[] = [];
  const toolCalls: AiToolCallRequest[] = [];
  for (let i = 0; i < content.length; i++) {
    const block = content[i];
    if (!isPlainObject(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    } else if (block.type === 'tool_use' && typeof block.name === 'string') {
      toolCalls.push({
        id: typeof block.id === 'string' && block.id ? block.id : `toolu_${i + 1}`,
        name: block.name,
        arguments: isPlainObject(block.input) ? block.input : {},
      });
    }
  }
  return { text: textParts.join(''), toolCalls };
}

function parseNormalizedToolCalls(raw: unknown): AiToolCallRequest[] {
  if (!Array.isArray(raw)) return [];
  const out: AiToolCallRequest[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isPlainObject(entry)) continue;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `call_${i + 1}`;
    out.push({
      id,
      name,
      arguments: parseJsonToolArguments(entry.arguments),
    });
  }
  return out;
}

function extractErrorMessage(parsed: unknown, fallback: string): string {
  if (!isPlainObject(parsed)) return fallback;
  if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error;
  if (isPlainObject(parsed.error) && typeof parsed.error.message === 'string') {
    return parsed.error.message;
  }
  if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message;
  return fallback;
}

async function readFreeChatSse(
  response: Response,
  onTextDelta?: (delta: string) => void,
): Promise<AiProviderStepResponse> {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let text = '';
  let toolCalls: AiToolCallRequest[] = [];

  const handleChunkText = (chunk: string): AiProviderStepResponse | null => {
    buffer += chunk;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const lines = frame.split(/\r?\n/);
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        let evt: unknown;
        try {
          evt = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (!isPlainObject(evt)) continue;
        if (evt.type === 'text') {
          const delta =
            typeof evt.delta === 'string'
              ? evt.delta
              : typeof evt.text === 'string'
                ? evt.text
                : '';
          if (delta) {
            text += delta;
            onTextDelta?.(delta);
          }
        } else if (evt.type === 'tool_calls') {
          toolCalls = parseNormalizedToolCalls(evt.toolCalls);
        } else if (evt.type === 'error') {
          return {
            ok: false,
            errorCode: typeof evt.code === 'string' ? evt.code : 'PROVIDER_ERROR',
            error: typeof evt.error === 'string' ? evt.error : 'Free Gurat AI request failed.',
          };
        }
      }
    }
    return null;
  };

  if (!reader) {
    const fullText = await response.text();
    const err = handleChunkText(`${fullText}\n\n`);
    if (err) return err;
    return { ok: true, text, toolCalls };
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const err = handleChunkText(decoder.decode(value, { stream: true }));
    if (err) return err;
  }
  const tailErr = handleChunkText(`${decoder.decode()}\n\n`);
  if (tailErr) return tailErr;
  return { ok: true, text, toolCalls };
}

function createGuratFreeAdapter(
  fetchImpl: typeof fetch,
  supportsVision = true,
  freeModel?: string,
): AiProviderAdapter {
  const caps = resolveProviderCapabilities('gurat-free', {
    selectedFreeModel: freeModel,
  });
  const effectiveVision = freeModel ? caps.supportsVision : supportsVision;
  return {
    id: 'gurat-free',
    billingMode: 'free',
    supportsVision: effectiveVision,
    capabilities: caps,
    async chatStep(req) {
      const messagesPayload = formatMessagesForOpenAi(req.messages, effectiveVision);
      let res: Response;
      try {
        res = await fetchImpl('/api/ai/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          },
          body: JSON.stringify({
            messages: messagesPayload,
            tools: formatToolsForOpenAi(req.tools),
            max_tokens: DEFAULT_MAX_TOKENS,
            ...(freeModel ? { model: freeModel } : {}),
            ...(typeof req.temperature === 'number' ? { temperature: req.temperature } : {}),
            ...(req.reasoningLevel && req.reasoningLevel !== 'off' && caps.supportsReasoning
              ? { reasoning_effort: req.reasoningLevel }
              : {}),
            stream: true,
          }),
          signal: req.signal,
        });
      } catch (err) {
        if (req.signal?.aborted) {
          return { ok: false, errorCode: 'ABORTED', error: 'Request aborted.' };
        }
        return {
          ok: false,
          errorCode: 'NETWORK_ERROR',
          error: err instanceof Error ? err.message : 'Network request failed.',
        };
      }

      if (!res.ok) {
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = (await res.json()) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
        return {
          ok: false,
          errorCode:
            typeof parsed?.code === 'string'
              ? parsed.code
              : res.status === 429
                ? 'FREE_QUOTA_EXCEEDED'
                : 'PROVIDER_ERROR',
          error: extractErrorMessage(parsed, `HTTP ${res.status}`),
          ...(typeof parsed?.resetAt === 'string' ? { resetAt: parsed.resetAt } : {}),
        };
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      try {
        if (contentType.includes('text/event-stream')) {
          return await readFreeChatSse(res, req.onTextDelta);
        }

        const json = (await res.json()) as Record<string, unknown>;
        const text = typeof json.text === 'string' ? json.text : '';
        const toolCalls = parseNormalizedToolCalls(json.toolCalls);
        if (text) req.onTextDelta?.(text);
        return { ok: true, text, toolCalls };
      } catch (err) {
        if (req.signal?.aborted) {
          return { ok: false, errorCode: 'ABORTED', error: 'Request aborted.' };
        }
        return {
          ok: false,
          errorCode: 'PROVIDER_ERROR',
          error: err instanceof Error ? err.message : 'Failed to parse Free Gurat AI response.',
        };
      }
    },
  };
}

function resolveOpenAiEndpoint(cfg: ByokConfig): string {
  if (cfg.vendor === 'custom') {
    const clean = normalizeBaseUrl(cfg.baseUrl ?? '');
    if (!clean) return '';
    return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
  }
  return BYOK_VENDOR_PRESETS[cfg.vendor].endpointUrl;
}

function createByokAdapter(
  id: 'byok' | 'openrouter-oauth',
  cfg: ByokConfig,
  apiKey: string,
  fetchImpl: typeof fetch,
): AiProviderAdapter {
  const preset = BYOK_VENDOR_PRESETS[cfg.vendor];
  const modelId = cfg.model || preset.defaultModel;
  const modelInfo = inferModelInfo(modelId, cfg.vendor, {
    ...(typeof cfg.supportsVision === 'boolean' ? { supportsVision: cfg.supportsVision } : {}),
  });
  const supportsVision = inferSupportsVision(modelId, cfg.supportsVision, preset.defaultVision);
  const capabilities = resolveProviderCapabilities(id, {
    byokConfig: cfg,
    openRouterModel: id === 'openrouter-oauth' ? modelId : undefined,
  });

  return {
    id,
    billingMode: 'byok',
    supportsVision,
    capabilities,
    async chatStep(req) {
      const trimmedKey = apiKey.trim();
      if (!trimmedKey) {
        return {
          ok: false,
          errorCode: 'MISSING_API_KEY',
          error: 'API key is required.',
        };
      }

      const effort =
        req.reasoningLevel && req.reasoningLevel !== 'off' && modelInfo.supportsReasoning
          ? req.reasoningLevel
          : undefined;

      try {
        let res: Response;
        if (preset.transport === 'proxy-anthropic') {
          const { system, messages } = formatMessagesForAnthropic(req.messages, supportsVision);
          const thinkingBudget =
            effort === 'high' ? 8192 : effort === 'medium' ? 4096 : effort === 'low' ? 1536 : 0;
          const anthropicPayload: Record<string, unknown> = {
            model: modelId,
            max_tokens: thinkingBudget > 0 ? Math.max(DEFAULT_MAX_TOKENS, thinkingBudget + 2048) : DEFAULT_MAX_TOKENS,
            ...(system ? { system } : {}),
            messages,
            tools: formatToolsForAnthropic(req.tools),
          };
          if (thinkingBudget > 0) {
            anthropicPayload.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
          } else if (typeof req.temperature === 'number') {
            anthropicPayload.temperature = req.temperature;
          }
          res = await fetchImpl('/api/ai/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: 'anthropic',
              apiKey: trimmedKey,
              payload: anthropicPayload,
            }),
            signal: req.signal,
          });
        } else {
          const endpoint = resolveOpenAiEndpoint(cfg);
          if (!endpoint) {
            return {
              ok: false,
              errorCode: 'INVALID_CONFIG',
              error: 'Enter a valid Base URL for the custom provider.',
            };
          }
          const effectiveModel =
            cfg.vendor === 'openrouter' && req.webSearch && !modelId.endsWith(':online')
              ? `${modelId}:online`
              : modelId;
          const payload: Record<string, unknown> = {
            model: effectiveModel,
            messages: formatMessagesForOpenAi(req.messages, supportsVision),
            tools: formatToolsForOpenAi(req.tools),
            max_tokens: DEFAULT_MAX_TOKENS,
            stream: false,
          };
          if (typeof req.temperature === 'number' && !/^o[134]/i.test(modelId)) {
            payload.temperature = req.temperature;
          }
          if (effort) {
            if (cfg.vendor === 'openrouter') {
              payload.reasoning = { effort };
            } else {
              payload.reasoning_effort = effort;
            }
          }

          const shouldProxy = preset.transport === 'proxy-openai' && !isLocalHttpUrl(endpoint);
          if (shouldProxy) {
            res = await fetchImpl('/api/ai/proxy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                provider: 'openai-compatible',
                targetUrl: endpoint,
                apiKey: trimmedKey,
                payload,
              }),
              signal: req.signal,
            });
          } else {
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${trimmedKey}`,
            };
            if (cfg.vendor === 'openrouter' && typeof window !== 'undefined') {
              headers['HTTP-Referer'] = window.location.origin;
              headers['X-Title'] = 'Gurat Studio';
            }
            res = await fetchImpl(endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload),
              signal: req.signal,
            });
          }
        }

        let parsed: unknown = null;
        try {
          parsed = await res.json();
        } catch {
          parsed = null;
        }

        if (!res.ok) {
          const rawErr = redactSecret(extractErrorMessage(parsed, `HTTP ${res.status}`), trimmedKey);
          const classified = classifyHttpProviderError(res.status, rawErr);
          return {
            ok: false,
            errorCode: classified.errorCode,
            error: classified.message,
          };
        }

        const normalized =
          preset.transport === 'proxy-anthropic'
            ? parseAnthropicResponse(parsed)
            : parseOpenAiResponse(parsed);
        if (normalized.text) req.onTextDelta?.(normalized.text);
        return { ok: true, text: normalized.text, toolCalls: normalized.toolCalls };
      } catch (err) {
        if (req.signal?.aborted) {
          return { ok: false, errorCode: 'ABORTED', error: 'Request aborted.' };
        }
        const msg = err instanceof Error ? err.message : 'Network request failed.';
        return {
          ok: false,
          errorCode: 'CORS_OR_NETWORK',
          error: redactSecret(msg, trimmedKey),
        };
      }
    },
  };
}

function createOllamaAdapter(
  cfg: LocalOllamaConfig,
  fetchImpl: typeof fetch,
): AiProviderAdapter {
  const supportsVision = inferSupportsVision(cfg.model, cfg.supportsVision, false);
  return {
    id: 'local-ollama',
    billingMode: 'byok',
    supportsVision,
    async chatStep(req) {
      const base = normalizeOllamaBaseUrl(cfg.baseUrl || DEFAULT_OLLAMA_BASE_URL);
      const model = cfg.model.trim();
      if (!model) {
        return {
          ok: false,
          errorCode: 'MISSING_MODEL',
          error: 'Select a local Ollama model first.',
        };
      }

      try {
        const res = await fetchImpl(`${base}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: formatMessagesForOpenAi(req.messages, supportsVision),
            tools: formatToolsForOpenAi(req.tools),
            ...(typeof req.temperature === 'number' ? { temperature: req.temperature } : {}),
            ...(req.reasoningLevel && req.reasoningLevel !== 'off' ? { reasoning_effort: req.reasoningLevel } : {}),
            stream: false,
          }),
          signal: req.signal,
        });

        let parsed: unknown = null;
        try {
          parsed = await res.json();
        } catch {
          parsed = null;
        }

        if (!res.ok) {
          return {
            ok: false,
            errorCode: 'PROVIDER_ERROR',
            error: extractErrorMessage(parsed, `Ollama returned HTTP ${res.status}.`),
          };
        }

        const normalized = parseOpenAiResponse(parsed);
        if (normalized.text) req.onTextDelta?.(normalized.text);
        return { ok: true, text: normalized.text, toolCalls: normalized.toolCalls };
      } catch (err) {
        if (req.signal?.aborted) {
          return { ok: false, errorCode: 'ABORTED', error: 'Request aborted.' };
        }
        return {
          ok: false,
          errorCode: 'NETWORK_ERROR',
          error: err instanceof Error ? err.message : 'Could not reach local Ollama server.',
        };
      }
    },
  };
}

export async function testByokConnection(
  cfg: ByokConfig,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string; latencyMs?: number; models?: ProviderModelInfo[] }> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return { ok: false, error: 'Enter an API key first.' };
  }
  const preset = BYOK_VENDOR_PRESETS[cfg.vendor];
  const started = Date.now();

  try {
    let res: Response;
    if (preset.transport === 'proxy-anthropic') {
      res = await fetchImpl('/api/ai/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'anthropic',
          apiKey: trimmedKey,
          payload: {
            model: cfg.model || preset.defaultModel,
            max_tokens: 16,
            messages: [{ role: 'user', content: 'Reply OK' }],
          },
        }),
      });
    } else {
      const endpoint = resolveOpenAiEndpoint(cfg);
      if (!endpoint) {
        return { ok: false, error: 'Enter a valid Base URL.' };
      }
      const payload = {
        model: cfg.model || preset.defaultModel,
        messages: [{ role: 'user', content: 'Reply OK' }],
        max_tokens: 16,
        stream: false,
      };
      if (preset.transport === 'proxy-openai' && !isLocalHttpUrl(endpoint)) {
        res = await fetchImpl('/api/ai/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'openai-compatible',
            targetUrl: endpoint,
            apiKey: trimmedKey,
            payload,
          }),
        });
      } else {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${trimmedKey}`,
          },
          body: JSON.stringify(payload),
        });
      }
    }

    const latencyMs = Math.max(1, Date.now() - started);
    if (!res.ok) {
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
      }
      const errText = redactSecret(
        extractErrorMessage(parsed, `HTTP ${res.status}`),
        trimmedKey,
      );
      return { ok: false, error: errText, latencyMs };
    }
    const discovery = await discoverProviderModels('byok', {
      byokConfig: cfg,
      apiKey: trimmedKey,
      fetchImpl,
    }).catch(() => ({ ok: false, models: [...(CURATED_VENDOR_MODELS[cfg.vendor] ?? [])], source: 'fallback' as const }));
    return { ok: true, latencyMs, models: discovery.models };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - started);
    const errText = redactSecret(
      err instanceof Error ? err.message : 'Network request failed.',
      trimmedKey,
    );
    return { ok: false, error: errText, latencyMs };
  }
}

const GURAT_3D_FEW_SHOT_EXAMPLES = [
  'Few-Shot 3D Examples (follow this exact Y-up depth stacking, real 3D height, and fit_camera pattern):',
  '',
  'Example 1 - User: "Build a cozy isometric study room with warm floor, desk, chair, and glowing lamp"',
  'Tool call: run_studio_batch({',
  '  "label": "Cozy Isometric Study Room",',
  '  "steps": [',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0, 0, 0], "width": 5.2, "depth": 4.6, "height": 0.14, "color": "#d6a77a", "sideColor": "#9c6b43" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0, 0.14, -2.2], "width": 5.2, "depth": 0.18, "height": 2.8, "color": "#f3eadc", "sideColor": "#e5d7c3" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [-2.5, 0.14, 0], "width": 0.18, "depth": 4.6, "height": 2.8, "color": "#efe4d4", "sideColor": "#ddd0bc" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0, 0.92, -1.35], "width": 2.1, "depth": 0.95, "height": 0.09, "color": "#8b5a2b" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [-0.92, 0.14, -1.72], "width": 0.09, "depth": 0.09, "height": 0.78, "color": "#5c3a21" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0.92, 0.14, -1.72], "width": 0.09, "depth": 0.09, "height": 0.78, "color": "#5c3a21" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [-0.92, 0.14, -0.98], "width": 0.09, "depth": 0.09, "height": 0.78, "color": "#5c3a21" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0.92, 0.14, -0.98], "width": 0.09, "depth": 0.09, "height": 0.78, "color": "#5c3a21" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0, 0.58, -0.35], "width": 0.62, "depth": 0.58, "height": 0.08, "color": "#475569" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "rectangle", "position": [0, 0.66, -0.09], "width": 0.62, "depth": 0.08, "height": 0.58, "color": "#334155" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "circle", "position": [0, 0.14, -0.35], "radius": 0.06, "height": 0.44, "color": "#1e293b" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "circle", "position": [0.72, 1.01, -1.48], "radius": 0.14, "height": 0.05, "color": "#334155" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "circle", "position": [0.72, 1.06, -1.48], "radius": 0.03, "height": 0.34, "color": "#475569" } },',
  '    { "tool": "extrude_shape", "args": { "kind": "circle", "position": [0.72, 1.36, -1.48], "radius": 0.22, "height": 0.24, "topScale": 0.42, "color": "#fde68a", "mode": "glow" } },',
  '    { "tool": "set_environment_and_lights", "args": { "backgroundColor": "#1e2430", "lightAction": "add", "lightKind": "point", "lightPosition": [0.72, 1.55, -1.35], "lightColor": "#ffcf70", "lightIntensity": 2.4 } },',
  '    { "tool": "fit_camera", "args": { "view": "iso", "padding": 1.35 } }',
  '  ]',
  '})',
  '',
  'Example 2 - User: "Create a mountain cabin surrounded by pine trees"',
  'Tool call: run_studio_batch({',
  '  "label": "Mountain Cabin Scene",',
  '  "steps": [',
  '    { "tool": "add_mountain_range", "args": { "position": [0, 0, -6.5], "width": 16, "depth": 6.5, "maxHeight": 6.2, "peakCount": 5, "style": "alpine", "includeGround": true } },',
  '    { "tool": "add_house", "args": { "position": [0, 0, 1.2], "width": 3.8, "depth": 3.0, "wallHeight": 2.2, "roofHeight": 1.4, "roofStyle": "gable", "wallColor": "#e7d4b5", "roofColor": "#9a3412", "includeChimney": true, "includePorch": true } },',
  '    { "tool": "add_tree", "args": { "position": [-3.4, 0, 0.4], "height": 3.2, "style": "pine" } },',
  '    { "tool": "add_tree", "args": { "position": [3.5, 0, 1.5], "height": 2.7, "style": "pine" } },',
  '    { "tool": "fit_camera", "args": { "view": "hero", "padding": 1.35 } }',
  '  ]',
  '})',
].join('\n');

export function buildGuratSystemPrompt(
  locale: Locale,
  sceneSummary: Record<string, unknown>,
  hasReferenceImage = false,
): string {
  const languageDirective =
    locale === 'id'
      ? 'Respond in Bahasa Indonesia using clear, direct phrasing.'
      : 'Respond in English using clear, direct phrasing.';

  const referenceDirective = hasReferenceImage
    ? 'The user attached a reference image. Study its main subject, 3D depth planes (foreground, midground, background), relative proportions, height hierarchy, dominant #RRGGBB colors, lighting, and angle, then reconstruct it faithfully in true 3D using high-level 3D tools and fit_camera.'
    : '';

  return [
    'You are the 3D and 2D drawing assistant inside Gurat Studio.',
    languageDirective,
    'Always build real 3D geometry with height (+Y) and depth (Z) using run_studio_batch + high-level 3D tools (add_house, add_mountain_range, add_tree, extrude_shape, set_environment_and_lights) and finish with fit_camera so every object is cleanly framed.',
    ...(referenceDirective ? [referenceDirective] : []),
    'Keep answers concise, avoid em dashes, and describe only real edits confirmed by tool results.',
    '',
    GURAT_DRAWING_HANDBOOK,
    '',
    GURAT_3D_FEW_SHOT_EXAMPLES,
    '',
    'Current scene overview JSON:',
    JSON.stringify(sceneSummary),
  ].join('\n');
}

function summarizeToolResultForModel(result: {
  ok: boolean;
  tool: string;
  summary: string;
  data?: Record<string, unknown>;
  errorCode?: string;
  error?: string;
}): string {
  const payload = {
    ok: result.ok,
    tool: result.tool,
    summary: result.summary,
    ...(result.data ? { data: result.data } : {}),
    ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
  const serialized = JSON.stringify(payload);
  return serialized.length > 8000 ? `${serialized.slice(0, 7980)}...` : serialized;
}

function resolveAdapter(opts: GuratAiTurnOptions): AiProviderAdapter | null {
  if (opts.adapter) return opts.adapter;
  const fetchImpl = opts.fetchImpl ?? fetch;
  switch (opts.providerId) {
    case 'gurat-free':
      return createGuratFreeAdapter(fetchImpl, opts.freeSupportsVision ?? true, opts.freeModel);
    case 'openrouter-oauth': {
      const key = opts.openRouterApiKey ?? readStoredOpenRouterKey() ?? '';
      const model = opts.openRouterModel || DEFAULT_OPENROUTER_MODEL;
      return createByokAdapter(
        'openrouter-oauth',
        {
          vendor: 'openrouter',
          model,
          rememberKeyLocally: false,
          supportsVision: inferSupportsVision(model, opts.openRouterSupportsVision, false),
        },
        key,
        fetchImpl,
      );
    }
    case 'byok': {
      const cfg = opts.byokConfig ?? readByokConfig();
      const key = opts.byokApiKey ?? readByokApiKey() ?? '';
      return createByokAdapter('byok', cfg, key, fetchImpl);
    }
    case 'local-ollama': {
      const cfg = opts.ollamaConfig ?? readOllamaConfig();
      return createOllamaAdapter(cfg, fetchImpl);
    }
    case 'offline-helper':
      return null;
  }
}

export async function runGuratAiTurn(opts: GuratAiTurnOptions): Promise<GuratAiTurnResult> {
  if (opts.signal?.aborted) {
    return {
      ok: false,
      text: '',
      steps: [],
      undoableMutations: 0,
      errorCode: 'ABORTED',
      error: translate(opts.locale, 'ai.drawer.aborted'),
    };
  }

  const adapter = resolveAdapter(opts);
  if (!adapter) {
    const reply = translate(opts.locale, 'ai.drawer.offlineReply');
    opts.onTextDelta?.(reply);
    return {
      ok: true,
      text: reply,
      steps: [],
      undoableMutations: 0,
    };
  }

  const steps: AiLoopStepInfo[] = [];
  let undoableMutations = 0;
  let accumulatedText = '';

  const overviewRes = await opts.executor.execute('inspect_scene', { section: 'overview' });
  const sceneSummary: Record<string, unknown> = overviewRes.ok && overviewRes.data ? overviewRes.data : {};

  const collectedImages: ToolImagePayload[] = [];
  const hasReferenceImages = Boolean(
    adapter.supportsVision && opts.referenceImages && opts.referenceImages.length > 0,
  );
  if (hasReferenceImages && opts.referenceImages) {
    collectedImages.push(...opts.referenceImages);
  }
  let hasViewportImage = false;
  if (opts.includeViewportImage === true && adapter.supportsVision) {
    if (opts.signal?.aborted) {
      return {
        ok: false,
        text: '',
        steps,
        undoableMutations,
        errorCode: 'ABORTED',
        error: translate(opts.locale, 'ai.drawer.aborted'),
      };
    }
    const captureRes = await opts.executor.execute('capture_viewport', {
      maxWidth: 640,
      mimeType: 'image/jpeg',
    });
    if (captureRes.ok && captureRes.images && captureRes.images.length > 0) {
      collectedImages.push(...captureRes.images);
      hasViewportImage = true;
    }
  }
  const initialImages = collectedImages.length > 0 ? collectedImages : undefined;

  const userContent =
    hasReferenceImages && hasViewportImage
      ? `${opts.userMessage}\n\n[Attached images: image 1 is the user's reference image to recreate in 3D; image 2 is the current Gurat 3D viewport.]`
      : hasReferenceImages
        ? `${opts.userMessage}\n\n[Attached image: user's reference image to recreate in 3D.]`
        : opts.userMessage;

  const attachments = opts.attachments && opts.attachments.length > 0 ? opts.attachments : undefined;
  const hasImageAttachment = Boolean(
    hasReferenceImages || (adapter.supportsVision && attachments?.some((a) => a.kind === 'image')),
  );

  const messages: AiChatMessage[] = [
    { role: 'system', content: buildGuratSystemPrompt(opts.locale, sceneSummary, hasImageAttachment) },
    ...(opts.history ?? []),
    {
      role: 'user',
      content: userContent,
      ...(initialImages ? { images: initialImages } : {}),
      ...(attachments ? { attachments } : {}),
    },
  ];

  const tools = selectToolsForTurn(opts.userMessage, opts.providerId, opts.toolSchemaMode);
  const maxSteps = Math.max(
    1,
    Math.min(MAX_AI_LOOP_STEPS, Math.floor(opts.maxSteps ?? MAX_AI_LOOP_STEPS)),
  );
  const enforceToolsForEdits =
    opts.enforceToolCallForEdits ??
    (!opts.adapter && (isActionEditPrompt(opts.userMessage) || hasReferenceImages));
  let enforcementRetries = 0;
  let cameraExplicitlyFramed = false;

  const maybeAutoFitCamera = async (): Promise<void> => {
    if (!opts.autoFitCamera || undoableMutations <= 0 || cameraExplicitlyFramed) return;
    const framer = (
      opts.executor as {
        frameSceneSilently?: (view?: 'iso' | 'hero' | 'keep', padding?: number) => Promise<void>;
      }
    ).frameSceneSilently;
    if (typeof framer === 'function') {
      await framer.call(opts.executor, 'hero', 1.35);
    }
  };

  for (let turn = 0; turn < maxSteps; turn++) {
    if (opts.signal?.aborted) {
      return {
        ok: false,
        text: accumulatedText,
        steps,
        undoableMutations,
        errorCode: 'ABORTED',
        error: translate(opts.locale, 'ai.drawer.aborted'),
      };
    }

    const bufferDeltasThisTurn = enforceToolsForEdits && steps.length === 0;
    let bufferedTurnText = '';
    let streamedThisTurn = false;
    const stepRes = await adapter.chatStep({
      messages,
      tools,
      signal: opts.signal,
      ...(opts.reasoningLevel ? { reasoningLevel: opts.reasoningLevel } : {}),
      ...(typeof opts.temperature === 'number' ? { temperature: opts.temperature } : {}),
      ...(opts.webSearch ? { webSearch: true } : {}),
      onTextDelta: (delta) => {
        if (!delta) return;
        if (bufferDeltasThisTurn) {
          bufferedTurnText += delta;
          return;
        }
        streamedThisTurn = true;
        accumulatedText += delta;
        opts.onTextDelta?.(delta);
      },
    });

    if (!stepRes.ok) {
      return {
        ok: false,
        text: accumulatedText,
        steps,
        undoableMutations,
        errorCode: stepRes.errorCode,
        error: stepRes.error,
        ...(stepRes.resetAt ? { resetAt: stepRes.resetAt } : {}),
      };
    }

    if (stepRes.toolCalls.length === 0) {
      if (enforceToolsForEdits && steps.length === 0) {
        if (enforcementRetries < 2 && turn + 1 < maxSteps) {
          enforcementRetries++;
          messages.push({
            role: 'assistant',
            content: stepRes.text || bufferedTurnText || 'I have not called any tools yet.',
          });
          messages.push({
            role: 'user',
            content:
              'The 3D canvas has NOT changed because you did not invoke any tool. Do NOT describe completed work without calling tools. Call run_studio_batch (or draw_shapes, draw_strokes, manage_3d_guides, set_camera) now via structured tool calls to actually create the requested scene.',
          });
          continue;
        }
        return {
          ok: false,
          text: '',
          steps,
          undoableMutations,
          errorCode: 'NO_TOOL_CALL_EXECUTED',
          error: translate(opts.locale, 'ai.drawer.noToolCallError'),
        };
      }

      const finalDelta = bufferDeltasThisTurn ? (stepRes.text || bufferedTurnText) : stepRes.text;
      if (!streamedThisTurn && finalDelta) {
        accumulatedText += finalDelta;
        opts.onTextDelta?.(finalDelta);
      }

      messages.push({
        role: 'assistant',
        content: finalDelta,
      });

      await maybeAutoFitCamera();

      return {
        ok: true,
        text: accumulatedText,
        steps,
        undoableMutations,
      };
    }

    const turnText = bufferDeltasThisTurn ? (stepRes.text || bufferedTurnText) : stepRes.text;
    if (!streamedThisTurn && turnText) {
      accumulatedText += turnText;
      opts.onTextDelta?.(turnText);
    }

    messages.push({
      role: 'assistant',
      content: turnText,
      toolCalls: stepRes.toolCalls,
    });

    for (const call of stepRes.toolCalls) {
      if (opts.signal?.aborted) {
        return {
          ok: false,
          text: accumulatedText,
          steps,
          undoableMutations,
          errorCode: 'ABORTED',
          error: translate(opts.locale, 'ai.drawer.aborted'),
        };
      }

      const stepInfo: AiLoopStepInfo = {
        stepIndex: steps.length,
        tool: call.name,
        args: call.arguments,
      };
      opts.onStepStart?.(stepInfo);

      const spec = getToolSpec(call.name);
      const permMode: AiPermissionMode = opts.permissionMode ?? 'auto';
      const approvalCheck = spec
        ? requiresToolApproval(call.name as GuratAiToolName, call.arguments, permMode)
        : { required: false, reason: '' };

      let execRes;
      if (approvalCheck.required && opts.onToolApprovalRequest) {
        const approved = await opts.onToolApprovalRequest({
          tool: call.name as GuratAiToolName,
          args: call.arguments,
          reason: approvalCheck.reason,
        });
        if (!approved) {
          execRes = {
            ok: false,
            tool: call.name as GuratAiToolName,
            summary: `User denied tool "${call.name}".`,
            errorCode: 'FORBIDDEN' as const,
            error: `User denied execution of "${call.name}".`,
          };
        } else {
          execRes = await opts.executor.execute(call.name as GuratAiToolName, call.arguments);
        }
      } else {
        execRes = spec
          ? await opts.executor.execute(call.name as GuratAiToolName, call.arguments)
          : {
              ok: false,
              tool: call.name as GuratAiToolName,
              summary: `Unknown tool "${call.name}".`,
              errorCode: 'INVALID_ARGS' as const,
              error: `Unknown tool "${call.name}".`,
            };
      }

      const pushedSteps =
        typeof execRes.undoStepsPushed === 'number' && Number.isFinite(execRes.undoStepsPushed)
          ? Math.max(0, Math.floor(execRes.undoStepsPushed))
          : execRes.ok &&
              spec?.category === 'mutate' &&
              call.name !== 'configure_tool' &&
              call.name !== 'undo_redo'
            ? 1
            : 0;
      undoableMutations += pushedSteps;

      const completedStep: AiLoopStepInfo = {
        ...stepInfo,
        ok: execRes.ok,
        summary: execRes.summary,
        ...(execRes.error ? { error: execRes.error } : {}),
      };
      steps.push(completedStep);
      opts.onStepComplete?.(completedStep);

      if (execRes.ok) {
        if (call.name === 'fit_camera' || call.name === 'set_camera') {
          cameraExplicitlyFramed = true;
        } else if (call.name === 'run_studio_batch' && Array.isArray(call.arguments.steps)) {
          const hasCamStep = call.arguments.steps.some(
            (s) =>
              typeof s === 'object' &&
              s !== null &&
              ((s as { tool?: unknown }).tool === 'fit_camera' ||
                (s as { tool?: unknown }).tool === 'set_camera'),
          );
          if (hasCamStep) cameraExplicitlyFramed = true;
        }
      }

      messages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: summarizeToolResultForModel(execRes),
        ...(adapter.supportsVision && execRes.images && execRes.images.length > 0
          ? { images: execRes.images }
          : {}),
      });
    }
  }

  return {
    ok: false,
    text: accumulatedText,
    steps,
    undoableMutations,
    errorCode: 'MAX_STEPS_EXCEEDED',
    error: translate(opts.locale, 'ai.drawer.maxSteps', { maxSteps }),
  };
}
