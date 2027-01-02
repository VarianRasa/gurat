import type { GuratAiToolName, GuratCommandExecutor, ToolImagePayload } from '../engine/ai/types';

export type McpBridgeStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface McpBridgeTabContext {
  projectId: string | null;
  projectName: string | null;
  activeStudio: string;
  focusedAt?: number;
}

export interface McpBridgeTabSummary {
  tabId: string;
  userId: string;
  projectId: string | null;
  projectName: string | null;
  activeStudio: string;
  focusedAt: number;
}

export interface McpBridgeStatusResponse {
  hasActiveMcpCredentials: boolean;
  activeGrantCount: number;
  activeKeyCount: number;
  liveConnected: boolean;
  connectedTabs: McpBridgeTabSummary[];
}

export interface McpBridgeActivityEvent {
  tool: string;
  summary: string;
  ok: boolean;
  durationMs?: number;
  callerName?: string;
}

export interface BridgeWebSocketLike {
  readonly readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface McpBridgeClientOptions {
  getExecutor: () => GuratCommandExecutor | null;
  getTabContext: () => McpBridgeTabContext;
  onStatusChange?: (status: McpBridgeStatus) => void;
  onActivity?: (event: McpBridgeActivityEvent) => void;
  fetchImpl?: typeof fetch;
  webSocketFactory?: (url: string) => BridgeWebSocketLike;
  tokenRefreshLeadMs?: number;
  refreshRetryDelayMs?: number;
  reconnectBaseDelayMs?: number;
  maxReconnectAttempts?: number;
  now?: () => number;
  tabId?: string;
}

interface BridgeTokenResponse {
  wsUrl: string;
  token: string;
  expiresAt: number;
}

const WS_OPEN = 1;
const DEFAULT_TOKEN_REFRESH_LEAD_MS = 2 * 60 * 1000;
const MIN_TOKEN_REFRESH_DELAY_MS = 5_000;
const DEFAULT_REFRESH_RETRY_DELAY_MS = 30_000;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
const MAX_RPC_RESPONSE_BYTES = Math.floor(7.5 * 1024 * 1024);

const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function generateTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function defaultWebSocketFactory(url: string): BridgeWebSocketLike {
  return new WebSocket(url) as unknown as BridgeWebSocketLike;
}

function buildAuthenticatedWsUrl(wsUrl: string, token: string): string {
  const parsed = new URL(wsUrl);
  parsed.searchParams.set('token', token);
  return parsed.toString();
}

export class McpBridgeClient {
  private readonly getExecutor: () => GuratCommandExecutor | null;
  private readonly getTabContext: () => McpBridgeTabContext;
  private readonly onStatusChange?: (status: McpBridgeStatus) => void;
  private readonly onActivity?: (event: McpBridgeActivityEvent) => void;
  private readonly fetchImpl: typeof fetch;
  private readonly webSocketFactory: (url: string) => BridgeWebSocketLike;
  private readonly tokenRefreshLeadMs: number;
  private readonly refreshRetryDelayMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly now: () => number;
  private readonly tabId: string;

  private ws: BridgeWebSocketLike | null = null;
  private pendingSocket: BridgeWebSocketLike | null = null;
  private activeUserId: string | null = null;
  private connectionEpoch = 0;
  private status: McpBridgeStatus = 'disconnected';
  private shouldStayConnected = false;
  private connectInFlight: Promise<void> | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFocusedAt: number;
  private tabContext: McpBridgeTabContext;

  constructor(options: McpBridgeClientOptions) {
    this.getExecutor = options.getExecutor;
    this.getTabContext = options.getTabContext;
    this.onStatusChange = options.onStatusChange;
    this.onActivity = options.onActivity;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.tokenRefreshLeadMs = options.tokenRefreshLeadMs ?? DEFAULT_TOKEN_REFRESH_LEAD_MS;
    this.refreshRetryDelayMs = options.refreshRetryDelayMs ?? DEFAULT_REFRESH_RETRY_DELAY_MS;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
    this.now = options.now ?? (() => Date.now());
    this.tabId = options.tabId ?? generateTabId();
    this.lastFocusedAt = this.now();
    this.tabContext = { ...this.getTabContext() };
  }

  getTabId(): string {
    return this.tabId;
  }

  getStatus(): McpBridgeStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.status === 'connected' && this.ws?.readyState === WS_OPEN;
  }

  private setStatus(next: McpBridgeStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  switchUser(userId: string | null): void {
    const normalized = userId && userId.trim().length > 0 ? userId.trim() : null;
    if (this.activeUserId !== normalized) {
      this.activeUserId = normalized;
      this.disconnect();
    }
  }

  private closeSocketSilently(socket: BridgeWebSocketLike | null, reason: string): void {
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close(1000, reason);
    } catch {
      // Ignore close errors.
    }
  }

  private sendRaw(serialized: string): boolean {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return false;
    try {
      this.ws.send(serialized);
      return true;
    } catch {
      return false;
    }
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    return this.sendRaw(JSON.stringify(payload));
  }

  private buildRegistrationFields(): {
    tabId: string;
    projectId: string | null;
    projectName: string | null;
    activeStudio: string;
    focusedAt: number;
  } {
    const latest = this.getTabContext();
    this.tabContext = {
      projectId: latest.projectId ?? this.tabContext.projectId,
      projectName: latest.projectName ?? this.tabContext.projectName,
      activeStudio: latest.activeStudio || this.tabContext.activeStudio || 'draw',
    };
    return {
      tabId: this.tabId,
      projectId: this.tabContext.projectId,
      projectName: this.tabContext.projectName,
      activeStudio: this.tabContext.activeStudio,
      focusedAt: latest.focusedAt ?? this.lastFocusedAt,
    };
  }

  async checkStatus(): Promise<McpBridgeStatusResponse | null> {
    try {
      const response = await this.fetchImpl('/api/mcp/status', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType && !contentType.includes('application/json')) return null;
      const json = (await response.json()) as Partial<McpBridgeStatusResponse>;
      return {
        hasActiveMcpCredentials: Boolean(json.hasActiveMcpCredentials),
        activeGrantCount: typeof json.activeGrantCount === 'number' ? json.activeGrantCount : 0,
        activeKeyCount: typeof json.activeKeyCount === 'number' ? json.activeKeyCount : 0,
        liveConnected: Boolean(json.liveConnected),
        connectedTabs: Array.isArray(json.connectedTabs) ? json.connectedTabs : [],
      };
    } catch {
      return null;
    }
  }

  async syncLazyConnection(params: {
    loggedIn: boolean;
    manualEnabled: boolean;
    status?: McpBridgeStatusResponse | null;
  }): Promise<boolean> {
    if (!params.loggedIn) {
      this.disconnect();
      return false;
    }

    const status = params.status === undefined ? await this.checkStatus() : params.status;
    const shouldConnect = Boolean(status?.hasActiveMcpCredentials) || params.manualEnabled;
    if (!shouldConnect) {
      this.disconnect();
      return false;
    }

    await this.connect();
    return true;
  }

  async connect(): Promise<void> {
    this.shouldStayConnected = true;
    if (this.ws && (this.ws.readyState === WS_OPEN || this.ws.readyState === 0)) {
      return;
    }
    if (this.connectInFlight) {
      return this.connectInFlight;
    }
    this.clearTimers();
    this.setStatus('connecting');

    const epoch = this.connectionEpoch;
    const promise = this.openWithFreshToken(epoch).finally(() => {
      if (this.connectInFlight === promise) {
        this.connectInFlight = null;
      }
    });
    this.connectInFlight = promise;
    return promise;
  }

  private async fetchBridgeToken(): Promise<BridgeTokenResponse> {
    const response = await this.fetchImpl('/api/mcp/bridge-token', {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    if (!response.ok) {
      throw new Error(`Bridge token request failed (${response.status}).`);
    }
    const data = (await response.json()) as Partial<BridgeTokenResponse>;
    if (
      typeof data.wsUrl !== 'string' ||
      !data.wsUrl ||
      typeof data.token !== 'string' ||
      !data.token ||
      typeof data.expiresAt !== 'number'
    ) {
      throw new Error('Bridge token response was malformed.');
    }
    return {
      wsUrl: data.wsUrl,
      token: data.token,
      expiresAt: data.expiresAt,
    };
  }

  private scheduleTokenRefresh(expiresAtSec: number): void {
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    const msUntilExpiry = expiresAtSec * 1000 - this.now();
    const delayMs = Math.max(MIN_TOKEN_REFRESH_DELAY_MS, msUntilExpiry - this.tokenRefreshLeadMs);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!this.shouldStayConnected) return;
      void this.refreshConnectionToken();
    }, delayMs);
  }

  private scheduleTokenRefreshRetry(): void {
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (!this.shouldStayConnected) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!this.shouldStayConnected) return;
      void this.refreshConnectionToken();
    }, this.refreshRetryDelayMs);
  }

  private async refreshConnectionToken(): Promise<void> {
    const epoch = this.connectionEpoch;
    let tokenData: BridgeTokenResponse;
    try {
      tokenData = await this.fetchBridgeToken();
    } catch {
      if (epoch !== this.connectionEpoch || !this.shouldStayConnected) {
        return;
      }
      if (this.ws && this.ws.readyState === WS_OPEN) {
        this.scheduleTokenRefreshRetry();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    if (epoch !== this.connectionEpoch || !this.shouldStayConnected) return;
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.attachWebSocket(tokenData, true);
      return;
    }
    this.attachWebSocket(tokenData, false);
  }

  private scheduleReconnect(): void {
    if (!this.shouldStayConnected) {
      this.setStatus('disconnected');
      return;
    }
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.setStatus('error');
      return;
    }
    const delay = this.reconnectBaseDelayMs * Math.pow(2, this.reconnectAttempts);
    const epoch = this.connectionEpoch;
    this.reconnectAttempts += 1;
    this.setStatus('connecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (epoch !== this.connectionEpoch || !this.shouldStayConnected) return;
      void this.openWithFreshToken(epoch);
    }, delay);
  }

  private async openWithFreshToken(epoch: number): Promise<void> {
    let tokenData: BridgeTokenResponse;
    try {
      tokenData = await this.fetchBridgeToken();
    } catch {
      if (epoch !== this.connectionEpoch || !this.shouldStayConnected) {
        return;
      }
      this.scheduleReconnect();
      return;
    }

    if (epoch !== this.connectionEpoch || !this.shouldStayConnected) {
      return;
    }

    this.attachWebSocket(tokenData, false);
  }

  private bindActiveSocketLifecycleHandlers(socket: BridgeWebSocketLike): void {
    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      void this.handleMessage(event.data, socket);
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      if (!this.shouldStayConnected) return;
      this.setStatus('error');
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      if (this.refreshTimer !== null) {
        clearTimeout(this.refreshTimer);
        this.refreshTimer = null;
      }
      if (!this.shouldStayConnected) {
        this.setStatus('disconnected');
        return;
      }
      if (this.pendingSocket) {
        return;
      }
      this.scheduleReconnect();
    };
  }

  private attachWebSocket(tokenData: BridgeTokenResponse, isReplacement: boolean): void {
    let socket: BridgeWebSocketLike;
    try {
      socket = this.webSocketFactory(buildAuthenticatedWsUrl(tokenData.wsUrl, tokenData.token));
    } catch {
      if (isReplacement && this.ws && this.ws.readyState === WS_OPEN) {
        this.scheduleTokenRefreshRetry();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    if (isReplacement) {
      this.closeSocketSilently(this.pendingSocket, 'Superseded.');
      this.pendingSocket = socket;

      socket.onopen = () => {
        if (this.pendingSocket !== socket || !this.shouldStayConnected) {
          if (this.pendingSocket === socket) {
            this.pendingSocket = null;
          }
          this.closeSocketSilently(socket, 'Live bridge disconnected.');
          return;
        }
        const previous = this.ws;
        this.ws = socket;
        this.pendingSocket = null;
        this.bindActiveSocketLifecycleHandlers(socket);
        this.reconnectAttempts = 0;
        this.setStatus('connected');
        this.scheduleTokenRefresh(tokenData.expiresAt);
        this.sendJson({
          type: 'bridge:register',
          ...this.buildRegistrationFields(),
        });
        this.closeSocketSilently(previous, 'Token refreshed.');
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        void this.handleMessage(event.data, socket);
      };

      socket.onerror = () => {
        if (this.pendingSocket !== socket) return;
        this.pendingSocket = null;
        this.closeSocketSilently(socket, 'Replacement socket failed.');
        if (!this.shouldStayConnected) {
          this.setStatus('disconnected');
          return;
        }
        if (this.ws && this.ws.readyState === WS_OPEN) {
          this.scheduleTokenRefreshRetry();
          return;
        }
        this.scheduleReconnect();
      };

      socket.onclose = () => {
        if (this.pendingSocket !== socket) return;
        this.pendingSocket = null;
        if (!this.shouldStayConnected) {
          this.setStatus('disconnected');
          return;
        }
        if (this.ws && this.ws.readyState === WS_OPEN) {
          this.scheduleTokenRefreshRetry();
          return;
        }
        this.scheduleReconnect();
      };
      return;
    }

    this.closeSocketSilently(this.pendingSocket, 'Superseded.');
    this.pendingSocket = null;
    this.ws = socket;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.setStatus('connected');
      this.scheduleTokenRefresh(tokenData.expiresAt);
      this.sendJson({
        type: 'bridge:register',
        ...this.buildRegistrationFields(),
      });
    };

    this.bindActiveSocketLifecycleHandlers(socket);
  }

  private async handleMessage(
    rawData: unknown,
    originatingSocket: BridgeWebSocketLike,
  ): Promise<void> {
    const epoch = this.connectionEpoch;
    if (epoch !== this.connectionEpoch || this.ws !== originatingSocket) return;
    if (typeof rawData !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
    const msg = parsed as Record<string, unknown>;
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'ping') {
      this.sendJson({
        type: 'pong',
        ts: typeof msg.ts === 'number' ? msg.ts : this.now(),
      });
      return;
    }

    if (type !== 'rpc:request') return;

    const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
    const tool = typeof msg.tool === 'string' ? msg.tool : '';
    const callerName =
      typeof msg.callerName === 'string' && msg.callerName.trim().length > 0
        ? msg.callerName.trim()
        : 'MCP Client';
    if (!requestId || !tool) return;

    const executor = this.getExecutor();
    if (!executor) {
      const error = 'Studio engine is not ready yet.';
      this.sendJson({
        type: 'rpc:response',
        requestId,
        ok: false,
        errorCode: 'EXECUTION_FAILED',
        error,
      });
      this.onActivity?.({ tool, summary: error, ok: false, callerName });
      return;
    }

    const startedAt = this.now();
    try {
      const result = await executor.execute(tool as GuratAiToolName, msg.args ?? {});
      if (epoch !== this.connectionEpoch || this.ws !== originatingSocket) return;
      const durationMs = Math.max(0, this.now() - startedAt);
      const images: ToolImagePayload[] | undefined = result.images;
      const { images: _hoistedImages, ...resultWithoutImages } = result;
      void _hoistedImages;
      const responsePayload: Record<string, unknown> = {
        type: 'rpc:response',
        requestId,
        ok: result.ok,
        result: resultWithoutImages,
        ...(images ? { images } : {}),
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
        ...(result.error ? { error: result.error } : {}),
      };
      const serialized = JSON.stringify(responsePayload);
      if (utf8ByteLength(serialized) > MAX_RPC_RESPONSE_BYTES) {
        const error = 'Tool response payload exceeded the 7.5 MiB live bridge limit.';
        this.sendJson({
          type: 'rpc:response',
          requestId,
          ok: false,
          errorCode: 'PAYLOAD_TOO_LARGE',
          error,
        });
        this.onActivity?.({
          tool,
          summary: error,
          ok: false,
          durationMs,
          callerName,
        });
        return;
      }
      if (!this.sendRaw(serialized)) {
        const error = 'Failed to send tool response over the live bridge.';
        this.sendJson({
          type: 'rpc:response',
          requestId,
          ok: false,
          errorCode: 'PAYLOAD_TOO_LARGE',
          error,
        });
        this.onActivity?.({
          tool,
          summary: error,
          ok: false,
          durationMs,
          callerName,
        });
        return;
      }
      this.onActivity?.({
        tool,
        summary: result.summary,
        ok: result.ok,
        durationMs,
        callerName,
      });
    } catch (err) {
      if (epoch !== this.connectionEpoch || this.ws !== originatingSocket) return;
      const durationMs = Math.max(0, this.now() - startedAt);
      const error = err instanceof Error ? err.message : 'Live tool execution failed.';
      this.sendJson({
        type: 'rpc:response',
        requestId,
        ok: false,
        errorCode: 'EXECUTION_FAILED',
        error,
      });
      this.onActivity?.({
        tool,
        summary: error,
        ok: false,
        durationMs,
        callerName,
      });
    }
  }

  updateTabContext(partial?: Partial<McpBridgeTabContext>, markFocused = false): void {
    if (partial) {
      this.tabContext = {
        ...this.tabContext,
        ...partial,
      };
    }
    if (markFocused) {
      this.lastFocusedAt = this.now();
    }
    if (!this.isConnected()) return;
    this.sendJson({
      type: 'bridge:update',
      tabId: this.tabId,
      projectId: this.tabContext.projectId,
      projectName: this.tabContext.projectName,
      activeStudio: this.tabContext.activeStudio,
      focusedAt: partial?.focusedAt ?? this.lastFocusedAt,
    });
  }

  attachWindowFocusListeners(): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return () => {};
    }
    const onFocus = () => {
      this.updateTabContext(undefined, true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        this.updateTabContext(undefined, true);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }

  disconnect(): void {
    this.connectionEpoch += 1;
    this.shouldStayConnected = false;
    this.connectInFlight = null;
    this.reconnectAttempts = 0;
    this.clearTimers();
    const socket = this.ws;
    const pending = this.pendingSocket;
    this.ws = null;
    this.pendingSocket = null;
    this.closeSocketSilently(pending, 'Live bridge disconnected.');
    this.closeSocketSilently(socket, 'Live bridge disconnected.');
    this.setStatus('disconnected');
  }
}
