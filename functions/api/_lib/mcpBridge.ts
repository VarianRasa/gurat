import { getCollabTokenSecret, resolveCollabWsUrl } from './collab.ts';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  hmacSha256Bytes,
  hmacSha256Hex,
  nowSec,
  timingSafeEqualBytes,
  utf8ToBytes,
} from './security.ts';
import type { PagesEnv } from './types.ts';

export const AGENT_BRIDGE_TOKEN_TTL_SEC = 900; // 15 minutes
export const BRIDGE_TIMESTAMP_HEADER = 'X-Gurat-Bridge-Timestamp';
export const BRIDGE_SIGNATURE_HEADER = 'X-Gurat-Bridge-Signature';

export interface AgentBridgeTokenPayload {
  userId: string;
  purpose: 'agent-bridge';
  iat: number;
  exp: number;
}

export interface AgentBridgeTabInfo {
  tabId: string;
  userId: string;
  projectId: string | null;
  projectName: string | null;
  activeStudio: string;
  focusedAt: number;
}

export interface AgentBridgeDispatchPayload {
  userId: string;
  tool: string;
  args: unknown;
  targetProjectId?: string;
  callerName?: string;
  timeoutMs?: number;
}

export interface AgentBridgeDispatchResult {
  connected: boolean;
  ok?: boolean;
  tabId?: string;
  projectId?: string | null;
  result?: unknown;
  images?: Array<{ mimeType: string; base64: string; width?: number; height?: number }>;
  errorCode?: string;
  error?: string;
  durationMs?: number;
}

export interface AgentBridgeStatusResult {
  liveConnected: boolean;
  connectedTabs: AgentBridgeTabInfo[];
}

export interface BridgeSignatureHeaders extends Record<string, string> {
  'X-Gurat-Bridge-Timestamp': string;
  'X-Gurat-Bridge-Signature': string;
}

const textDecoder = new TextDecoder();

export function getAgentBridgeSecret(env: PagesEnv): string | null {
  const dedicated = env.MCP_BRIDGE_SECRET?.trim() ?? '';
  if (dedicated.length >= 16) return dedicated;
  return getCollabTokenSecret(env);
}

export function resolveAgentBridgeWsUrl(env: PagesEnv, request: Request): string {
  const collabWsUrl = resolveCollabWsUrl(env, request);
  try {
    const parsed = new URL(collabWsUrl);
    const trimmed = parsed.pathname.replace(/\/+$/, '');
    const basePath = trimmed.endsWith('/ws') ? trimmed.slice(0, -3) : trimmed;
    parsed.pathname = `${basePath}/agent-bridge/ws`;
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return 'ws://127.0.0.1:8787/agent-bridge/ws';
  }
}

function resolveAgentBridgeHttpUrl(
  env: PagesEnv,
  request: Request,
  endpointPath: '/agent-bridge/dispatch' | '/agent-bridge/status',
): string {
  const wsUrl = resolveAgentBridgeWsUrl(env, request);
  const parsed = new URL(wsUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  const trimmed = parsed.pathname.replace(/\/+$/, '');
  const basePath = trimmed.endsWith('/agent-bridge/ws')
    ? trimmed.slice(0, -'/agent-bridge/ws'.length)
    : trimmed;
  parsed.pathname = `${basePath}${endpointPath}`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

export async function signAgentBridgeToken(
  payload: AgentBridgeTokenPayload,
  secret: string,
): Promise<string> {
  if (!secret || secret.trim().length < 16) {
    throw new Error('Agent bridge signing secret is required.');
  }
  const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)));
  const sigBytes = await hmacSha256Bytes(secret, encodedPayload);
  const encodedSig = bytesToBase64Url(sigBytes);
  return `${encodedPayload}.${encodedSig}`;
}

export const signAgentBridgeWsToken = signAgentBridgeToken;

export async function verifyAgentBridgeToken(
  token: string,
  secret: string,
  currentSec = nowSec(),
): Promise<AgentBridgeTokenPayload | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  const providedSig = base64UrlToBytes(encodedSig);
  if (!providedSig) return null;

  const expectedSig = await hmacSha256Bytes(secret, encodedPayload);
  if (!timingSafeEqualBytes(providedSig, expectedSig)) return null;

  const payloadBytes = base64UrlToBytes(encodedPayload);
  if (!payloadBytes) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.userId !== 'string' ||
    obj.userId.length < 1 ||
    obj.userId.length > 128 ||
    obj.purpose !== 'agent-bridge' ||
    typeof obj.iat !== 'number' ||
    !Number.isFinite(obj.iat) ||
    typeof obj.exp !== 'number' ||
    !Number.isFinite(obj.exp) ||
    obj.exp <= currentSec
  ) {
    return null;
  }

  return {
    userId: obj.userId,
    purpose: 'agent-bridge',
    iat: obj.iat,
    exp: obj.exp,
  };
}

export async function signBridgeRequestHeaders(
  rawBody: string,
  secret: string,
  timestampSec = nowSec(),
): Promise<BridgeSignatureHeaders> {
  const ts = String(Math.floor(timestampSec));
  const signature = await hmacSha256Hex(secret, `${ts}.${rawBody}`);
  return {
    [BRIDGE_TIMESTAMP_HEADER]: ts,
    [BRIDGE_SIGNATURE_HEADER]: signature,
  };
}

export async function signBridgeDispatchRequest(
  payload: AgentBridgeDispatchPayload,
  secret: string,
  timestampSec = nowSec(),
): Promise<{ body: string; headers: Record<string, string> }> {
  const body = JSON.stringify(payload);
  const sigHeaders = await signBridgeRequestHeaders(body, secret, timestampSec);
  return {
    body,
    headers: {
      'Content-Type': 'application/json',
      ...sigHeaders,
    },
  };
}

export async function dispatchToLiveBridge(
  env: PagesEnv,
  request: Request,
  payload: AgentBridgeDispatchPayload,
): Promise<AgentBridgeDispatchResult> {
  const secret = getAgentBridgeSecret(env);
  if (!secret) {
    return { connected: false };
  }

  try {
    const url = resolveAgentBridgeHttpUrl(env, request, '/agent-bridge/dispatch');
    const signed = await signBridgeDispatchRequest(payload, secret);
    const response = await fetch(url, {
      method: 'POST',
      headers: signed.headers,
      body: signed.body,
    });
    if (!response.ok) {
      return { connected: false };
    }
    const parsed = (await response.json()) as AgentBridgeDispatchResult;
    if (typeof parsed !== 'object' || parsed === null || typeof parsed.connected !== 'boolean') {
      return { connected: false };
    }
    return parsed;
  } catch {
    return { connected: false };
  }
}

export async function fetchLiveBridgeStatus(
  env: PagesEnv,
  request: Request,
  userId: string,
): Promise<AgentBridgeStatusResult> {
  const secret = getAgentBridgeSecret(env);
  if (!secret || !userId) {
    return { liveConnected: false, connectedTabs: [] };
  }

  try {
    const baseUrl = resolveAgentBridgeHttpUrl(env, request, '/agent-bridge/status');
    const statusUrl = new URL(baseUrl);
    statusUrl.searchParams.set('userId', userId);
    const headers = await signBridgeRequestHeaders(`${statusUrl.pathname}${statusUrl.search}`, secret);
    const response = await fetch(statusUrl.toString(), {
      method: 'GET',
      headers,
    });
    if (!response.ok) {
      return { liveConnected: false, connectedTabs: [] };
    }
    const parsed = (await response.json()) as Partial<AgentBridgeStatusResult>;
    const connectedTabs = Array.isArray(parsed.connectedTabs) ? parsed.connectedTabs : [];
    return {
      liveConnected: Boolean(parsed.liveConnected),
      connectedTabs,
    };
  } catch {
    return { liveConnected: false, connectedTabs: [] };
  }
}
