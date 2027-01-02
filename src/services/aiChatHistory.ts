import type { AiFileAttachment, AiLoopStepInfo, AiProviderId } from './guratAi';

export interface AiSavedAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'document' | 'text';
  /** Preserved only for tiny thumbnails so localStorage never overflows. */
  dataUrl?: string;
}

export interface AiSavedMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: AiSavedAttachment[];
  steps?: AiLoopStepInfo[];
  undoableMutations?: number;
  errorCode?: string;
  error?: string;
  resetAt?: string;
  retryPrompt?: string;
}

export interface AiChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  providerId: AiProviderId;
  modelId?: string;
  messages: AiSavedMessage[];
}

export const AI_CHAT_SESSIONS_STORAGE_KEY = 'gurat-ai-chat-sessions-v1';
export const AI_ACTIVE_SESSION_STORAGE_KEY = 'gurat-ai-active-session-v1';

const MAX_SAVED_SESSIONS = 30;
const MAX_MESSAGES_PER_SESSION = 60;
const MAX_INLINE_DATA_URL_CHARS = 24_000;
const MAX_TITLE_CHARS = 64;

export function createAiSessionId(): string {
  return `ai-sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function deriveAiSessionTitle(
  messages: ReadonlyArray<Pick<AiSavedMessage, 'role' | 'text' | 'attachments'>>,
  fallbackTitle: string,
): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim().length > 0);
  const firstAny = firstUser ?? messages.find((m) => m.text.trim().length > 0);
  if (firstAny) {
    const collapsed = firstAny.text.replace(/\s+/g, ' ').trim();
    if (collapsed.length <= MAX_TITLE_CHARS) return collapsed;
    return `${collapsed.slice(0, MAX_TITLE_CHARS - 3).trimEnd()}...`;
  }
  const firstAttachment = messages.find((m) => (m.attachments?.length ?? 0) > 0)?.attachments?.[0];
  if (firstAttachment?.name) {
    return firstAttachment.name.slice(0, MAX_TITLE_CHARS);
  }
  return fallbackTitle;
}

function sanitizeAttachment(att: AiFileAttachment | AiSavedAttachment): AiSavedAttachment {
  const keepThumb =
    att.kind === 'image' &&
    typeof att.dataUrl === 'string' &&
    att.dataUrl.length <= MAX_INLINE_DATA_URL_CHARS;
  return {
    name: String(att.name || 'attachment').slice(0, 120),
    mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 80),
    sizeBytes: Number.isFinite(att.sizeBytes) ? Math.max(0, Math.floor(att.sizeBytes)) : 0,
    kind: att.kind === 'image' || att.kind === 'document' ? att.kind : 'text',
    ...(keepThumb ? { dataUrl: att.dataUrl } : {}),
  };
}

export function sanitizeMessagesForStorage(
  messages: ReadonlyArray<{
    id: string;
    role: 'user' | 'assistant';
    text: string;
    attachments?: ReadonlyArray<AiFileAttachment | AiSavedAttachment>;
    steps?: AiLoopStepInfo[];
    undoableMutations?: number;
    errorCode?: string;
    error?: string;
    resetAt?: string;
    retryPrompt?: string;
  }>,
): AiSavedMessage[] {
  return messages.slice(-MAX_MESSAGES_PER_SESSION).map((msg) => ({
    id: String(msg.id || createAiSessionId()),
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    text: String(msg.text ?? ''),
    ...(msg.attachments && msg.attachments.length > 0
      ? { attachments: msg.attachments.map(sanitizeAttachment) }
      : {}),
    ...(msg.steps && msg.steps.length > 0
      ? {
          steps: msg.steps.slice(0, 20).map((s) => ({
            stepIndex: s.stepIndex,
            tool: s.tool,
            args: {},
            ...(typeof s.ok === 'boolean' ? { ok: s.ok } : {}),
            ...(s.summary ? { summary: s.summary.slice(0, 240) } : {}),
            ...(s.error ? { error: s.error.slice(0, 240) } : {}),
          })),
        }
      : {}),
    ...(typeof msg.undoableMutations === 'number' && msg.undoableMutations > 0
      ? { undoableMutations: msg.undoableMutations }
      : {}),
    ...(msg.errorCode ? { errorCode: msg.errorCode } : {}),
    ...(msg.error ? { error: msg.error } : {}),
    ...(msg.resetAt ? { resetAt: msg.resetAt } : {}),
    ...(msg.retryPrompt ? { retryPrompt: msg.retryPrompt } : {}),
  }));
}

function isValidProviderId(val: unknown): val is AiProviderId {
  return (
    val === 'gurat-free' ||
    val === 'openrouter-oauth' ||
    val === 'byok' ||
    val === 'local-ollama' ||
    val === 'offline-helper'
  );
}

export function loadAiChatSessions(): AiChatSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(AI_CHAT_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: AiChatSession[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
      if (!Array.isArray(obj.messages) || obj.messages.length === 0) continue;
      const nowIso = new Date().toISOString();
      valid.push({
        id: obj.id,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'Untitled chat',
        createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : nowIso,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : nowIso,
        providerId: isValidProviderId(obj.providerId) ? obj.providerId : 'gurat-free',
        ...(typeof obj.modelId === 'string' && obj.modelId.trim() ? { modelId: obj.modelId.trim() } : {}),
        messages: sanitizeMessagesForStorage(obj.messages as AiSavedMessage[]),
      });
    }
    valid.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return valid.slice(0, MAX_SAVED_SESSIONS);
  } catch {
    return [];
  }
}

export function saveAiChatSessions(sessions: ReadonlyArray<AiChatSession>): void {
  if (typeof window === 'undefined') return;
  const sorted = [...sessions]
    .filter((s) => s.messages.length > 0)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_SAVED_SESSIONS);

  // Try full list first; if localStorage quota is tight, progressively trim oldest sessions.
  for (let limit = sorted.length; limit >= 0; limit -= Math.max(1, Math.ceil(limit / 3))) {
    try {
      const slice = sorted.slice(0, limit);
      window.localStorage.setItem(AI_CHAT_SESSIONS_STORAGE_KEY, JSON.stringify(slice));
      return;
    } catch {
      if (limit === 0) return;
    }
  }
}

export function upsertAiChatSession(
  sessions: ReadonlyArray<AiChatSession>,
  nextSession: AiChatSession,
): AiChatSession[] {
  if (nextSession.messages.length === 0) return [...sessions];
  const sanitized: AiChatSession = {
    ...nextSession,
    messages: sanitizeMessagesForStorage(nextSession.messages),
  };
  const rest = sessions.filter((s) => s.id !== sanitized.id);
  const updated = [sanitized, ...rest]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_SAVED_SESSIONS);
  saveAiChatSessions(updated);
  return updated;
}

export function deleteAiChatSession(
  sessions: ReadonlyArray<AiChatSession>,
  sessionId: string,
): AiChatSession[] {
  const updated = sessions.filter((s) => s.id !== sessionId);
  saveAiChatSessions(updated);
  return updated;
}

export function loadActiveAiSessionId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(AI_ACTIVE_SESSION_STORAGE_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveActiveAiSessionId(sessionId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (sessionId && sessionId.trim()) {
      window.localStorage.setItem(AI_ACTIVE_SESSION_STORAGE_KEY, sessionId.trim());
    } else {
      window.localStorage.removeItem(AI_ACTIVE_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function formatAiSessionTimestamp(iso: string, locale: 'en' | 'id', nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) {
    return locale === 'id' ? 'Baru saja' : 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return locale === 'id' ? `${diffMin} mnt lalu` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return locale === 'id' ? `${diffHr} jam lalu` : `${diffHr}h ago`;
  }
  const date = new Date(ts);
  return date.toLocaleDateString(locale === 'id' ? 'id-ID' : 'en-US', {
    month: 'short',
    day: 'numeric',
  });
}
