import type {
  AiModelDiscoveryResult,
  AiPermissionMode,
  AiProviderId,
  ByokConfig,
  ByokVendorId,
  FreeAiModelDescriptor,
  FreeAiStatusResponse,
  LocalOllamaConfig,
  ProviderCapabilities,
  ProviderModelInfo,
  ReasoningLevel,
} from './types';

export const DEFAULT_FREE_MODEL_ID = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const DEFAULT_OPENROUTER_MODEL_ID = 'openai/gpt-4o-mini';

export const ALL_PERMISSION_MODES: AiPermissionMode[] = ['ask', 'auto', 'full-access'];

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const TEXT_FILE_EXTENSIONS = [
  '.txt',
  '.md',
  '.json',
  '.csv',
  '.svg',
  '.obj',
  '.gurat',
  '.yaml',
  '.yml',
  '.xml',
  '.ts',
  '.js',
  '.py',
];

const VISION_MODEL_RE =
  /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude-3|claude-4|claude-sonnet-4|claude-opus-4|gemini|llama-4|llama-3\.2-\d+b-vision|mistral-small-3\.1|llava|pixtral|qwen.*vl|minicpm-v|vision|gemma-3)/i;

const REASONING_MODEL_RE =
  /(^o1\b|^o3\b|^o4\b|\/o1|\/o3|\/o4|gpt-5|codex|claude-3-7|claude-3\.7|claude-4|claude-sonnet-4|claude-opus-4|gemini-2\.5|gemini-3|deepseek-r1|deepseek-reasoner|qwq|qwen3|thinking|reasoner)/i;

const DOCUMENT_MODEL_RE = /(claude-3|claude-4|claude-sonnet-4|claude-opus-4|gemini-2|gemini-3)/i;

const WEB_SEARCH_MODEL_RE = /(gemini|gpt-4o|gpt-4\.1|gpt-5|openrouter|perplexity|sonar)/i;

export const CURATED_FREE_MODELS: readonly FreeAiModelDescriptor[] = Object.freeze([
  {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    label: 'Llama 4 Scout 17B (Vision + 3D Tools)',
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    label: 'Mistral Small 3.1 24B (Vision + 3D Tools)',
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B Fast (3D Tools)',
    supportsVision: false,
    supportsTools: true,
    supportsReasoning: false,
    reasoningLevels: ['off'],
  },
  {
    id: '@cf/qwen/qwq-32b',
    label: 'QwQ 32B (Reasoning + 3D Tools)',
    supportsVision: false,
    supportsTools: true,
    supportsReasoning: true,
    reasoningLevels: ['off', 'low', 'medium', 'high'],
  },
]);

export const CURATED_VENDOR_MODELS: Record<ByokVendorId, readonly ProviderModelInfo[]> = {
  openai: [
    {
      id: 'gpt-4o-mini',
      label: 'GPT-4o mini (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'gpt-4.1',
      label: 'GPT-4.1 (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'gpt-5',
      label: 'GPT-5 (Vision + Reasoning + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'o4-mini',
      label: 'o4-mini (Reasoning + Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'codex-mini-latest',
      label: 'Codex mini (Reasoning + Tools)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
  ],
  anthropic: [
    {
      id: 'claude-sonnet-4-20250514',
      label: 'Claude Sonnet 4 (Vision + Thinking + PDF)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: true,
      supportsWebSearch: false,
    },
    {
      id: 'claude-3-7-sonnet-latest',
      label: 'Claude 3.7 Sonnet (Vision + Thinking + PDF)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: true,
      supportsWebSearch: false,
    },
    {
      id: 'claude-3-5-sonnet-latest',
      label: 'Claude 3.5 Sonnet (Vision + PDF + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: true,
      supportsWebSearch: false,
    },
    {
      id: 'claude-3-5-haiku-latest',
      label: 'Claude 3.5 Haiku (Fast Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: true,
      supportsWebSearch: false,
    },
  ],
  gemini: [
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash (Vision + Thinking + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: true,
      supportsWebSearch: true,
    },
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro (Vision + Deep Thinking + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: true,
      supportsWebSearch: true,
    },
    {
      id: 'gemini-2.5-flash-lite',
      label: 'Gemini 2.5 Flash-Lite (Fast Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium'],
      supportsDocuments: true,
      supportsWebSearch: false,
    },
  ],
  openrouter: [
    {
      id: 'openai/gpt-4o-mini',
      label: 'OpenAI GPT-4o mini (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'google/gemini-2.5-flash',
      label: 'Google Gemini 2.5 Flash (Vision + Thinking)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'anthropic/claude-sonnet-4',
      label: 'Claude Sonnet 4 (Vision + Thinking)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'deepseek/deepseek-r1',
      label: 'DeepSeek R1 (Reasoning)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
    {
      id: 'meta-llama/llama-4-scout',
      label: 'Llama 4 Scout (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: true,
    },
  ],
  groq: [
    {
      id: 'llama-3.3-70b-versatile',
      label: 'Llama 3.3 70B Versatile (Tools)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'meta-llama/llama-4-scout-17b-16e-instruct',
      label: 'Llama 4 Scout 17B (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'qwen-qwq-32b',
      label: 'Qwen QwQ 32B (Reasoning + Tools)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['off', 'low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
  ],
  deepseek: [
    {
      id: 'deepseek-chat',
      label: 'DeepSeek Chat V3 (Tools)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'deepseek-reasoner',
      label: 'DeepSeek Reasoner R1 (Reasoning)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
  ],
  together: [
    {
      id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      label: 'Llama 3.3 70B Turbo (Tools)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'meta-llama/Llama-4-Scout-17B-16E-Instruct',
      label: 'Llama 4 Scout 17B (Vision + Tools)',
      supportsVision: true,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
    {
      id: 'deepseek-ai/DeepSeek-R1',
      label: 'DeepSeek R1 (Reasoning)',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: true,
      reasoningLevels: ['low', 'medium', 'high'],
      supportsDocuments: false,
      supportsWebSearch: false,
    },
  ],
  custom: [],
};

export function inferModelInfo(
  modelId: string,
  vendorHint?: ByokVendorId | 'gurat-free' | 'local-ollama',
  overrides?: Partial<ProviderModelInfo>,
): ProviderModelInfo {
  const cleanId = modelId.trim() || 'default';
  const supportsVision =
    overrides?.supportsVision !== undefined
      ? overrides.supportsVision
      : VISION_MODEL_RE.test(cleanId);
  const supportsReasoning =
    overrides?.supportsReasoning !== undefined
      ? overrides.supportsReasoning
      : REASONING_MODEL_RE.test(cleanId);
  const reasoningLevels: ReasoningLevel[] =
    overrides?.reasoningLevels ??
    (supportsReasoning ? ['off', 'low', 'medium', 'high'] : ['off']);
  const supportsDocuments =
    overrides?.supportsDocuments !== undefined
      ? overrides.supportsDocuments
      : vendorHint === 'anthropic' || vendorHint === 'gemini' || DOCUMENT_MODEL_RE.test(cleanId);
  const supportsWebSearch =
    overrides?.supportsWebSearch !== undefined
      ? overrides.supportsWebSearch
      : vendorHint === 'openrouter' ||
        vendorHint === 'gemini' ||
        (vendorHint === 'openai' && WEB_SEARCH_MODEL_RE.test(cleanId));

  return {
    id: cleanId,
    label: overrides?.label || cleanId,
    supportsVision,
    supportsTools: overrides?.supportsTools ?? true,
    supportsReasoning,
    reasoningLevels,
    supportsDocuments,
    supportsWebSearch,
    ...(overrides?.contextWindow ? { contextWindow: overrides.contextWindow } : {}),
  };
}

function buildAcceptedFileTypes(supportsVision: boolean, supportsDocuments: boolean): string[] {
  const out: string[] = [...TEXT_FILE_EXTENSIONS];
  if (supportsVision) {
    out.unshift(...IMAGE_MIME_TYPES);
  }
  if (supportsDocuments) {
    out.push('application/pdf', '.pdf');
  }
  return out;
}

function mergeUniqueModels(
  primary: readonly ProviderModelInfo[],
  discovered?: readonly ProviderModelInfo[],
  activeId?: string,
  vendorHint?: ByokVendorId | 'gurat-free' | 'local-ollama',
  explicitVision?: boolean,
): ProviderModelInfo[] {
  const byId = new Map<string, ProviderModelInfo>();
  for (const m of primary) {
    byId.set(m.id, m);
  }
  for (const m of discovered ?? []) {
    const existing = byId.get(m.id);
    if (!existing) {
      byId.set(m.id, m);
    } else {
      byId.set(m.id, {
        ...existing,
        ...m,
        label: existing.label !== existing.id ? existing.label : m.label,
      });
    }
  }
  if (activeId && activeId.trim()) {
    const existing = byId.get(activeId.trim());
    if (!existing) {
      byId.set(
        activeId.trim(),
        inferModelInfo(activeId.trim(), vendorHint, {
          ...(typeof explicitVision === 'boolean' ? { supportsVision: explicitVision } : {}),
        }),
      );
    } else if (typeof explicitVision === 'boolean') {
      byId.set(activeId.trim(), { ...existing, supportsVision: explicitVision });
    }
  }
  return Array.from(byId.values());
}

export interface ResolveCapabilitiesOptions {
  freeStatus?: FreeAiStatusResponse | null;
  selectedFreeModel?: string;
  openRouterModel?: string;
  byokConfig?: ByokConfig;
  ollamaConfig?: LocalOllamaConfig;
  discoveredModels?: readonly ProviderModelInfo[];
}

export function resolveProviderCapabilities(
  providerId: AiProviderId,
  opts: ResolveCapabilitiesOptions = {},
): ProviderCapabilities {
  if (providerId === 'offline-helper') {
    const model: ProviderModelInfo = {
      id: 'gurat-offline-procedural',
      label: 'Offline Procedural Recipes',
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsDocuments: false,
      supportsWebSearch: false,
    };
    return {
      providerId,
      displayName: 'Offline Helper',
      supportsModelSwitch: false,
      models: [model],
      activeModel: model,
      supportsVision: false,
      supportsTools: true,
      supportsReasoning: false,
      reasoningLevels: ['off'],
      supportsAttachments: false,
      supportsDocuments: false,
      acceptedFileTypes: [],
      supportsPermissionModes: true,
      permissionModes: ALL_PERMISSION_MODES,
      supportsWebSearch: false,
      supportsTemperature: false,
      supportsStreaming: false,
    };
  }

  if (providerId === 'gurat-free') {
    const serverModels: ProviderModelInfo[] = (
      opts.freeStatus?.availableModels && opts.freeStatus.availableModels.length > 0
        ? opts.freeStatus.availableModels
        : CURATED_FREE_MODELS
    ).map((m) => ({
      ...m,
      supportsDocuments: false,
      supportsWebSearch: false,
    }));
    const activeId =
      opts.selectedFreeModel?.trim() || opts.freeStatus?.model?.trim() || DEFAULT_FREE_MODEL_ID;
    const models = mergeUniqueModels(
      serverModels,
      opts.discoveredModels,
      activeId,
      'gurat-free',
      opts.freeStatus?.model === activeId ? opts.freeStatus.supportsVision : undefined,
    );
    const activeModel = models.find((m) => m.id === activeId) ?? models[0];
    return {
      providerId,
      displayName: 'Free Gurat AI',
      supportsModelSwitch: models.length > 1,
      models,
      activeModel,
      supportsVision: activeModel.supportsVision,
      supportsTools: activeModel.supportsTools,
      supportsReasoning: activeModel.supportsReasoning,
      reasoningLevels: activeModel.reasoningLevels,
      supportsAttachments: true,
      supportsDocuments: activeModel.supportsDocuments,
      acceptedFileTypes: buildAcceptedFileTypes(activeModel.supportsVision, activeModel.supportsDocuments),
      supportsPermissionModes: true,
      permissionModes: ALL_PERMISSION_MODES,
      supportsWebSearch: false,
      supportsTemperature: true,
      supportsStreaming: true,
    };
  }

  if (providerId === 'openrouter-oauth') {
    const activeId = opts.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL_ID;
    const models = mergeUniqueModels(
      CURATED_VENDOR_MODELS.openrouter,
      opts.discoveredModels,
      activeId,
      'openrouter',
    );
    const activeModel = models.find((m) => m.id === activeId) ?? models[0];
    return {
      providerId,
      vendorId: 'openrouter',
      displayName: 'OpenRouter (PKCE)',
      supportsModelSwitch: true,
      models,
      activeModel,
      supportsVision: activeModel.supportsVision,
      supportsTools: activeModel.supportsTools,
      supportsReasoning: activeModel.supportsReasoning,
      reasoningLevels: activeModel.reasoningLevels,
      supportsAttachments: true,
      supportsDocuments: activeModel.supportsDocuments,
      acceptedFileTypes: buildAcceptedFileTypes(activeModel.supportsVision, activeModel.supportsDocuments),
      supportsPermissionModes: true,
      permissionModes: ALL_PERMISSION_MODES,
      supportsWebSearch: true,
      supportsTemperature: true,
      supportsStreaming: true,
    };
  }

  if (providerId === 'local-ollama') {
    const activeId = opts.ollamaConfig?.model?.trim() || 'llama3.2';
    const models = mergeUniqueModels(
      [],
      opts.discoveredModels,
      activeId,
      'local-ollama',
      opts.ollamaConfig?.supportsVision,
    );
    const activeModel = models.find((m) => m.id === activeId) ?? models[0];
    return {
      providerId,
      displayName: 'Local Ollama',
      supportsModelSwitch: true,
      models,
      activeModel,
      supportsVision: activeModel.supportsVision,
      supportsTools: activeModel.supportsTools,
      supportsReasoning: activeModel.supportsReasoning,
      reasoningLevels: activeModel.reasoningLevels,
      supportsAttachments: true,
      supportsDocuments: false,
      acceptedFileTypes: buildAcceptedFileTypes(activeModel.supportsVision, false),
      supportsPermissionModes: true,
      permissionModes: ALL_PERMISSION_MODES,
      supportsWebSearch: false,
      supportsTemperature: true,
      supportsStreaming: true,
    };
  }

  // BYOK provider (Gemini, OpenAI/Codex, Claude/Anthropic, OpenRouter, Groq, DeepSeek, Together, Custom)
  const vendor: ByokVendorId = opts.byokConfig?.vendor ?? 'openai';
  const curated = CURATED_VENDOR_MODELS[vendor] ?? [];
  const activeId = opts.byokConfig?.model?.trim() || curated[0]?.id || 'gpt-4o-mini';
  const models = mergeUniqueModels(
    curated,
    opts.discoveredModels,
    activeId,
    vendor,
    opts.byokConfig?.supportsVision,
  );
  const activeModel = models.find((m) => m.id === activeId) ?? models[0];

  const vendorLabels: Record<ByokVendorId, string> = {
    openai: 'OpenAI / Codex',
    anthropic: 'Claude / Anthropic',
    gemini: 'Google Gemini',
    openrouter: 'OpenRouter (BYOK)',
    groq: 'Groq',
    deepseek: 'DeepSeek',
    together: 'Together AI',
    custom: 'Custom OpenAI API',
  };

  return {
    providerId: 'byok',
    vendorId: vendor,
    displayName: vendorLabels[vendor],
    supportsModelSwitch: true,
    models,
    activeModel,
    supportsVision: activeModel.supportsVision,
    supportsTools: activeModel.supportsTools,
    supportsReasoning: activeModel.supportsReasoning,
    reasoningLevels: activeModel.reasoningLevels,
    supportsAttachments: true,
    supportsDocuments: activeModel.supportsDocuments,
    acceptedFileTypes: buildAcceptedFileTypes(activeModel.supportsVision, activeModel.supportsDocuments),
    supportsPermissionModes: true,
    permissionModes: ALL_PERMISSION_MODES,
    supportsWebSearch: activeModel.supportsWebSearch,
    supportsTemperature: true,
    supportsStreaming: true,
  };
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function deriveModelsUrl(chatEndpoint: string): string {
  const clean = normalizeBaseUrl(chatEndpoint);
  if (!clean) return '';
  if (clean.endsWith('/chat/completions')) {
    return `${clean.slice(0, -'/chat/completions'.length)}/models`;
  }
  if (clean.endsWith('/models')) return clean;
  return `${clean}/models`;
}

function parseOpenAiModelList(
  json: unknown,
  vendor: ByokVendorId,
  maxModels = 40,
): ProviderModelInfo[] {
  const record = json as { data?: unknown[]; models?: unknown[] } | null;
  const rows = Array.isArray(record?.data)
    ? record.data
    : Array.isArray(record?.models)
      ? record.models
      : [];
  const out: ProviderModelInfo[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const rawId = typeof item.id === 'string' ? item.id : typeof item.name === 'string' ? item.name : '';
    const id = rawId.replace(/^models\//, '').trim();
    if (!id || seen.has(id)) continue;

    // Filter out non-chat OpenAI utility models (embeddings, whisper, dall-e, tts, moderation)
    if (
      vendor === 'openai' &&
      /(embedding|whisper|dall-e|tts-|moderation|babbage|davinci|omni-moderation|realtime|audio-preview)/i.test(id)
    ) {
      continue;
    }

    seen.add(id);
    const displayName =
      typeof item.display_name === 'string' && item.display_name.trim()
        ? item.display_name.trim()
        : typeof item.name === 'string' && item.name.trim() && !item.name.startsWith('models/')
          ? item.name.trim()
          : id;
    const arch = item.architecture as { input_modalities?: unknown[] } | undefined;
    const inputModalities = Array.isArray(arch?.input_modalities)
      ? arch.input_modalities.map((v) => String(v).toLowerCase())
      : null;
    const supportedParams = Array.isArray(item.supported_parameters)
      ? item.supported_parameters.map((v) => String(v).toLowerCase())
      : null;

    const overrides: Partial<ProviderModelInfo> = {
      label: displayName,
      ...(inputModalities ? { supportsVision: inputModalities.includes('image') } : {}),
      ...(supportedParams
        ? {
            supportsTools: supportedParams.includes('tools'),
            supportsReasoning:
              supportedParams.includes('reasoning') || supportedParams.includes('include_reasoning'),
          }
        : {}),
      ...(typeof item.context_length === 'number' ? { contextWindow: item.context_length } : {}),
    };
    out.push(inferModelInfo(id, vendor, overrides));
    if (out.length >= maxModels) break;
  }
  return out;
}

const VENDOR_MODELS_URLS: Record<Exclude<ByokVendorId, 'custom' | 'anthropic'>, string> = {
  openai: 'https://api.openai.com/v1/models',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
  groq: 'https://api.groq.com/openai/v1/models',
  deepseek: 'https://api.deepseek.com/models',
  together: 'https://api.together.xyz/v1/models',
};

export async function discoverProviderModels(
  providerId: AiProviderId,
  opts: {
    byokConfig?: ByokConfig;
    apiKey?: string;
    ollamaBaseUrl?: string;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<AiModelDiscoveryResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;

  if (providerId === 'offline-helper') {
    const caps = resolveProviderCapabilities('offline-helper');
    return { ok: true, models: caps.models, source: 'fallback' };
  }

  if (providerId === 'gurat-free') {
    try {
      const res = await fetchImpl('/api/ai/status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const status = (await res.json()) as FreeAiStatusResponse;
        const caps = resolveProviderCapabilities('gurat-free', { freeStatus: status });
        return { ok: true, models: caps.models, source: 'live' };
      }
    } catch {
      // Fallback to curated free models
    }
    const caps = resolveProviderCapabilities('gurat-free');
    return { ok: true, models: caps.models, source: 'fallback' };
  }

  if (providerId === 'local-ollama') {
    const base = normalizeBaseUrl(opts.ollamaBaseUrl ?? 'http://localhost:11434').replace(/\/v1$/i, '');
    try {
      const res = await fetchImpl(`${base}/api/tags`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const json = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
        const names = (json.models ?? [])
          .map((m) => (typeof m.name === 'string' ? m.name : typeof m.model === 'string' ? m.model : ''))
          .filter(Boolean);
        return {
          ok: true,
          models: names.map((id) => inferModelInfo(id, 'local-ollama')),
          source: 'live',
        };
      }
    } catch {
      // Try OpenAI-compatible /v1/models (LM Studio)
    }
    try {
      const res = await fetchImpl(`${base}/v1/models`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id?: string }> };
        const names = (json.data ?? [])
          .map((m) => (typeof m.id === 'string' ? m.id : ''))
          .filter(Boolean);
        return {
          ok: true,
          models: names.map((id) => inferModelInfo(id, 'local-ollama')),
          source: 'live',
        };
      }
    } catch (err) {
      return {
        ok: false,
        models: [],
        source: 'fallback',
        error: err instanceof Error ? err.message : 'Could not reach local model server.',
      };
    }
    return { ok: false, models: [], source: 'fallback', error: 'No local models detected.' };
  }

  const vendor: ByokVendorId =
    providerId === 'openrouter-oauth' ? 'openrouter' : opts.byokConfig?.vendor ?? 'openai';
  const curated = [...(CURATED_VENDOR_MODELS[vendor] ?? [])];
  const apiKey = opts.apiKey?.trim() ?? '';

  if (!apiKey && vendor !== 'openrouter') {
    return { ok: true, models: curated, source: 'fallback' };
  }

  try {
    let res: Response;
    if (vendor === 'anthropic') {
      res = await fetchImpl('/api/ai/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'anthropic',
          action: 'list_models',
          apiKey,
        }),
      });
    } else if (vendor === 'custom') {
      const modelsUrl = deriveModelsUrl(opts.byokConfig?.baseUrl ?? '');
      if (!modelsUrl) {
        return { ok: true, models: curated, source: 'fallback' };
      }
      res = await fetchImpl('/api/ai/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'openai-compatible',
          action: 'list_models',
          targetUrl: modelsUrl,
          apiKey,
        }),
      });
    } else {
      const url = VENDOR_MODELS_URLS[vendor];
      res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
      });
    }

    if (!res.ok) {
      return {
        ok: false,
        models: curated,
        source: 'fallback',
        error: `HTTP ${res.status}`,
      };
    }

    const json = await res.json();
    const discovered = parseOpenAiModelList(json, vendor, 50);
    const merged = mergeUniqueModels(curated, discovered, undefined, vendor);
    return {
      ok: true,
      models: merged.length > 0 ? merged : curated,
      source: 'live',
    };
  } catch (err) {
    return {
      ok: false,
      models: curated,
      source: 'fallback',
      error: err instanceof Error ? err.message : 'Model discovery failed.',
    };
  }
}
