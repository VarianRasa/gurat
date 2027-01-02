import type { ToolJsonSchema } from '../toolCatalog';
import type { ToolImagePayload } from '../types';

export type AiProviderId =
  | 'gurat-free'
  | 'openrouter-oauth'
  | 'byok'
  | 'local-ollama'
  | 'offline-helper';

export type ByokVendorId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'together'
  | 'custom';

export type AiBillingMode = 'free' | 'byok' | 'metered';

export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high';

export type AiPermissionMode = 'ask' | 'auto' | 'full-access';

export interface AiFileAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'text' | 'document';
  base64?: string;
  textContent?: string;
  dataUrl?: string;
  width?: number;
  height?: number;
}

export interface ProviderModelInfo {
  id: string;
  label: string;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  reasoningLevels: ReasoningLevel[];
  supportsDocuments: boolean;
  supportsWebSearch: boolean;
  contextWindow?: number;
}

export interface ProviderCapabilities {
  providerId: AiProviderId;
  vendorId?: ByokVendorId;
  displayName: string;
  supportsModelSwitch: boolean;
  models: ProviderModelInfo[];
  activeModel: ProviderModelInfo;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  reasoningLevels: ReasoningLevel[];
  supportsAttachments: boolean;
  supportsDocuments: boolean;
  acceptedFileTypes: string[];
  supportsPermissionModes: boolean;
  permissionModes: AiPermissionMode[];
  supportsWebSearch: boolean;
  supportsTemperature: boolean;
  supportsStreaming: boolean;
}

export interface ByokConfig {
  vendor: ByokVendorId;
  model: string;
  baseUrl?: string;
  rememberKeyLocally: boolean;
  supportsVision?: boolean;
}

export interface LocalOllamaConfig {
  baseUrl: string;
  model: string;
  supportsVision?: boolean;
}

export interface FreeAiModelDescriptor {
  id: string;
  label: string;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  reasoningLevels: ReasoningLevel[];
}

export interface FreeAiStatusResponse {
  freeTierAvailable: boolean;
  model: string;
  supportsVision?: boolean;
  availableModels?: FreeAiModelDescriptor[];
  remainingToday: number;
  dailyLimit: number;
  resetAt: string;
  globalRemainingToday: number;
  globalDailyLimit: number;
  fallbackConfigured: boolean;
}

export interface AiToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  name?: string;
  toolCalls?: AiToolCallRequest[];
  images?: ToolImagePayload[];
  attachments?: AiFileAttachment[];
}

export interface AiProviderStepRequest {
  messages: AiChatMessage[];
  tools: ToolJsonSchema[];
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
  reasoningLevel?: ReasoningLevel;
  temperature?: number;
  webSearch?: boolean;
}

export type AiProviderStepResponse =
  | {
      ok: true;
      text: string;
      toolCalls: AiToolCallRequest[];
    }
  | {
      ok: false;
      errorCode: string;
      error: string;
      resetAt?: string;
    };

export interface AiProviderAdapter {
  readonly id: AiProviderId;
  readonly billingMode: AiBillingMode;
  readonly supportsVision: boolean;
  readonly capabilities?: ProviderCapabilities;
  chatStep(req: AiProviderStepRequest): Promise<AiProviderStepResponse>;
}

export type AIProviderAdapter = AiProviderAdapter;

export interface AiModelDiscoveryResult {
  ok: boolean;
  models: ProviderModelInfo[];
  source: 'live' | 'fallback';
  error?: string;
}
