import {
  loadCredentials,
  normalizeOrigin,
  refreshAccessToken,
  type StoredCredentials,
} from './auth.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

export interface GuratRemoteMcpClientOptions {
  origin: string;
  credentials?: StoredCredentials | null;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class GuratRemoteMcpClient {
  readonly origin: string;
  private credentials: StoredCredentials | null;
  private readonly explicitApiKey: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly env: NodeJS.ProcessEnv;
  private credentialsLoaded: boolean;
  private refreshPromise: Promise<StoredCredentials> | null = null;

  constructor(opts: GuratRemoteMcpClientOptions) {
    this.origin = normalizeOrigin(opts.origin);
    this.credentials = opts.credentials ?? null;
    this.credentialsLoaded = opts.credentials !== undefined;
    const key = opts.apiKey?.trim();
    this.explicitApiKey = key ? key : null;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.env = opts.env ?? process.env;
  }

  private async ensureCredentials(): Promise<StoredCredentials | null> {
    if (!this.credentialsLoaded) {
      this.credentials = await loadCredentials(this.origin, this.env);
      this.credentialsLoaded = true;
    }
    return this.credentials;
  }

  private async resolveToken(): Promise<{ token: string; isExplicitApiKey: boolean }> {
    if (this.explicitApiKey) {
      return { token: this.explicitApiKey, isExplicitApiKey: true };
    }
    const creds = await this.ensureCredentials();
    if (!creds?.accessToken) {
      throw new Error(
        `Not authenticated for ${this.origin}. Run "gurat-mcp login --url ${this.origin}" or pass --api-key.`,
      );
    }
    return { token: creds.accessToken, isExplicitApiKey: false };
  }

  private canRefreshOAuth(isExplicitApiKey: boolean): boolean {
    return (
      !isExplicitApiKey &&
      this.credentials !== null &&
      this.credentials.authKind === 'oauth' &&
      typeof this.credentials.refreshToken === 'string' &&
      this.credentials.refreshToken.length > 0
    );
  }

  private async refreshOnce(failedToken: string): Promise<string> {
    if (this.credentials && this.credentials.accessToken !== failedToken) {
      return this.credentials.accessToken;
    }
    if (!this.refreshPromise) {
      const currentCreds = this.credentials;
      if (!currentCreds) {
        throw new Error(
          `Session expired for ${this.origin}. Run "gurat-mcp login --url ${this.origin}" to sign in again.`,
        );
      }
      this.refreshPromise = refreshAccessToken(currentCreds, this.fetchImpl, this.env)
        .then((next) => {
          this.credentials = next;
          return next;
        })
        .finally(() => {
          this.refreshPromise = null;
        });
    }
    const updated = await this.refreshPromise;
    return updated.accessToken;
  }

  private async postMcp(body: string, token: string): Promise<Response> {
    return this.fetchImpl(`${this.origin}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
        'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
      },
      body,
    });
  }

  private async postMcpWithAutoRefresh(body: string): Promise<Response> {
    const { token, isExplicitApiKey } = await this.resolveToken();
    let res = await this.postMcp(body, token);

    if (res.status === 401) {
      if (!this.canRefreshOAuth(isExplicitApiKey)) {
        const guidance = isExplicitApiKey
          ? `API key was rejected by ${this.origin}. Create a new Personal API Key or run "gurat-mcp login --url ${this.origin}".`
          : `Authentication expired for ${this.origin}. Run "gurat-mcp login --url ${this.origin}" to sign in again.`;
        throw new Error(guidance);
      }
      const nextToken = await this.refreshOnce(token);
      res = await this.postMcp(body, nextToken);
      if (res.status === 401) {
        throw new Error(
          `Authentication still rejected after token refresh. Run "gurat-mcp login --url ${this.origin}" to sign in again.`,
        );
      }
    }

    return res;
  }

  async rpc(method: string, params?: unknown, id?: string | number): Promise<JsonRpcResponse> {
    const isNotification = id === undefined && method.startsWith('notifications/');
    const payload: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
    };
    if (!isNotification) {
      payload.id = id ?? null;
    }
    if (params !== undefined) {
      payload.params = params;
    }

    const res = await this.postMcpWithAutoRefresh(JSON.stringify(payload));
    if (res.status === 202) {
      return { jsonrpc: '2.0', id: id ?? null, result: null };
    }

    const rawText = await res.text();
    let parsed: unknown;
    try {
      parsed = rawText.trim().length > 0 ? JSON.parse(rawText) : null;
    } catch {
      throw new Error(`Remote MCP server returned non-JSON response (HTTP ${res.status}).`);
    }

    if (!res.ok) {
      if (isPlainObject(parsed) && isPlainObject(parsed.error)) {
        const errCode = typeof parsed.error.code === 'number' ? parsed.error.code : -32000;
        const errMsg =
          typeof parsed.error.message === 'string'
            ? parsed.error.message
            : `Remote MCP request failed with HTTP ${res.status}.`;
        return {
          jsonrpc: '2.0',
          id: id ?? null,
          error: { code: errCode, message: errMsg },
        };
      }
      const desc =
        isPlainObject(parsed) && typeof parsed.error_description === 'string'
          ? parsed.error_description
          : `HTTP ${res.status}`;
      throw new Error(`Remote MCP request failed: ${desc}`);
    }

    if (!isPlainObject(parsed) || parsed.jsonrpc !== '2.0') {
      throw new Error('Remote MCP server returned an invalid JSON-RPC 2.0 payload.');
    }

    return parsed as unknown as JsonRpcResponse;
  }

  async ping(): Promise<{ ok: boolean; status: number; error?: string }> {
    try {
      const res = await this.postMcpWithAutoRefresh(
        JSON.stringify({ jsonrpc: '2.0', id: 'ping', method: 'ping' }),
      );
      if (res.ok) {
        return { ok: true, status: res.status };
      }
      const text = await res.text();
      return {
        ok: false,
        status: res.status,
        error: text.trim() || `HTTP ${res.status}`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach remote MCP server.';
      return { ok: false, status: 0, error: message };
    }
  }
}
