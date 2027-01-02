import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface StoredCredentials {
  origin: string;
  authKind: 'oauth' | 'api_key';
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId?: string;
  scopes?: string[];
  savedAt: number;
}

export interface OAuthLoopbackLoginOptions {
  openBrowser?: (url: string) => void | Promise<void>;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  clientName?: string;
}

const DEFAULT_OAUTH_SCOPES = 'studio:read studio:write projects:write';
const DEFAULT_LOGIN_TIMEOUT_MS = 180_000;
const DEFAULT_CLIENT_NAME = 'Gurat MCP CLI';

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrnoWithCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function normalizeOrigin(rawOrigin: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    throw new Error(`Invalid Gurat origin URL: "${rawOrigin}". Expected http:// or https:// URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported origin protocol "${parsed.protocol}". Use http:// or https://.`);
  }
  if (
    parsed.protocol === 'http:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1' &&
    parsed.hostname !== '[::1]'
  ) {
    throw new Error(
      `Insecure HTTP origin "${parsed.origin}" is not allowed. Use https:// for non-loopback hosts.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error('Origin URL must not include embedded credentials.');
  }
  return parsed.origin;
}

export function getCredentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.GURAT_MCP_CONFIG_DIR?.trim();
  if (override) {
    return join(override, 'credentials.json');
  }
  if (process.platform === 'win32') {
    const appData = env.APPDATA?.trim() || join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'gurat-mcp', 'credentials.json');
  }
  const xdgConfig = env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');
  return join(xdgConfig, 'gurat-mcp', 'credentials.json');
}

function parseStoredCredentials(raw: unknown): StoredCredentials | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.origin !== 'string' || raw.origin.trim().length === 0) return null;
  if (raw.authKind !== 'oauth' && raw.authKind !== 'api_key') return null;
  if (typeof raw.accessToken !== 'string' || raw.accessToken.length === 0) return null;
  if (typeof raw.savedAt !== 'number' || !Number.isFinite(raw.savedAt)) return null;

  let origin: string;
  try {
    origin = normalizeOrigin(raw.origin);
  } catch {
    return null;
  }

  const out: StoredCredentials = {
    origin,
    authKind: raw.authKind,
    accessToken: raw.accessToken,
    savedAt: Math.floor(raw.savedAt),
  };
  if (typeof raw.refreshToken === 'string' && raw.refreshToken.length > 0) {
    out.refreshToken = raw.refreshToken;
  }
  if (typeof raw.expiresAt === 'number' && Number.isFinite(raw.expiresAt)) {
    out.expiresAt = Math.floor(raw.expiresAt);
  }
  if (typeof raw.clientId === 'string' && raw.clientId.length > 0) {
    out.clientId = raw.clientId;
  }
  if (Array.isArray(raw.scopes) && raw.scopes.every((s) => typeof s === 'string')) {
    out.scopes = [...raw.scopes];
  }
  return out;
}

export async function loadCredentials(
  origin?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<StoredCredentials | null> {
  const credsPath = getCredentialsPath(env);
  let text: string;
  try {
    text = await readFile(credsPath, 'utf8');
  } catch (err) {
    if (isErrnoWithCode(err, 'ENOENT')) {
      return null;
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const creds = parseStoredCredentials(parsed);
  if (!creds) return null;

  if (origin !== undefined) {
    const expectedOrigin = normalizeOrigin(origin);
    if (creds.origin !== expectedOrigin) {
      return null;
    }
  }
  return creds;
}

export async function saveCredentials(
  creds: StoredCredentials,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const credsPath = getCredentialsPath(env);
  const dir = dirname(credsPath);
  const normalized: StoredCredentials = {
    ...creds,
    origin: normalizeOrigin(creds.origin),
  };

  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await chmod(dir, 0o700);
  }

  const tmpPath = `${credsPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const serialized = `${JSON.stringify(normalized, null, 2)}\n`;
  try {
    await writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
      await chmod(tmpPath, 0o600);
    }
    await rename(tmpPath, credsPath);
  } catch (err) {
    try {
      await unlink(tmpPath);
    } catch {
      // Ignore cleanup failure for missing temp file.
    }
    throw err;
  }

  return credsPath;
}

export async function clearCredentials(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const credsPath = getCredentialsPath(env);
  try {
    await unlink(credsPath);
  } catch (err) {
    if (isErrnoWithCode(err, 'ENOENT')) {
      return;
    }
    throw err;
  }
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

function parseScopesString(scopeValue: unknown, fallback?: string[]): string[] | undefined {
  if (typeof scopeValue === 'string' && scopeValue.trim().length > 0) {
    return scopeValue.trim().split(/\s+/);
  }
  return fallback ? [...fallback] : undefined;
}

async function readJsonSafe(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json();
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractOAuthError(payload: Record<string, unknown> | null, status: number): string {
  const desc = typeof payload?.error_description === 'string' ? payload.error_description : '';
  const code = typeof payload?.error === 'string' ? payload.error : '';
  if (desc) return desc;
  if (code) return code;
  return `HTTP ${status}`;
}

export async function refreshAccessToken(
  creds: StoredCredentials,
  fetchImpl: typeof fetch = globalThis.fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<StoredCredentials> {
  const origin = normalizeOrigin(creds.origin);
  if (creds.authKind !== 'oauth' || !creds.refreshToken) {
    throw new Error(
      `No OAuth refresh token stored for ${origin}. Run "gurat-mcp login --url ${origin}" to sign in again.`,
    );
  }

  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', creds.refreshToken);
  if (creds.clientId) {
    form.set('client_id', creds.clientId);
  }

  const res = await fetchImpl(`${origin}/api/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
  });

  const payload = await readJsonSafe(res);
  if (!res.ok) {
    const detail = extractOAuthError(payload, res.status);
    throw new Error(
      `OAuth token refresh failed (${detail}). Run "gurat-mcp login --url ${origin}" to sign in again.`,
    );
  }

  const accessToken = typeof payload?.access_token === 'string' ? payload.access_token : '';
  if (!accessToken) {
    throw new Error(
      `OAuth token refresh returned an invalid response. Run "gurat-mcp login --url ${origin}" to sign in again.`,
    );
  }

  const current = nowSec();
  const expiresIn =
    typeof payload?.expires_in === 'number' && Number.isFinite(payload.expires_in)
      ? Math.max(1, Math.floor(payload.expires_in))
      : undefined;
  const refreshToken =
    typeof payload?.refresh_token === 'string' && payload.refresh_token.length > 0
      ? payload.refresh_token
      : creds.refreshToken;
  const scopes = parseScopesString(payload?.scope, creds.scopes);

  const updated: StoredCredentials = {
    origin,
    authKind: 'oauth',
    accessToken,
    refreshToken,
    ...(expiresIn !== undefined ? { expiresAt: current + expiresIn } : {}),
    ...(creds.clientId ? { clientId: creds.clientId } : {}),
    ...(scopes ? { scopes } : {}),
    savedAt: current,
  };

  await saveCredentials(updated, env);
  return updated;
}

function sendHtml(
  res: ServerResponse,
  statusCode: number,
  title: string,
  message: string,
  onFlushed?: () => void,
): void {
  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>',
    escapeHtml(title),
    '</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:48px auto;padding:0 16px;">',
    '<h1>',
    escapeHtml(title),
    '</h1><p>',
    escapeHtml(message),
    '</p></body></html>',
  ].join('');
  let finished = false;
  const done = () => {
    if (!finished) {
      finished = true;
      onFlushed?.();
    }
  };
  if (res.destroyed || res.writableEnded) {
    done();
    return;
  }
  res.once('close', done);
  res.once('error', done);
  try {
    res.writeHead(statusCode, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'close',
    });
    res.end(html, done);
  } catch {
    done();
  }
}

export async function runOAuthLoopbackLogin(
  rawOrigin: string,
  opts: OAuthLoopbackLoginOptions = {},
): Promise<StoredCredentials> {
  const origin = normalizeOrigin(rawOrigin);
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const env = opts.env ?? process.env;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  const clientName = opts.clientName?.trim() || DEFAULT_CLIENT_NAME;
  const pkce = generatePkcePair();
  const state = randomBytes(24).toString('base64url');

  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined = undefined;
  let registeredClientId = '';
  let redirectUri = '';

  let resolveLogin!: (creds: StoredCredentials) => void;
  let rejectLogin!: (err: Error) => void;
  const loginPromise = new Promise<StoredCredentials>((resolve, reject) => {
    resolveLogin = resolve;
    rejectLogin = reject;
  });
  // Attach immediately so rejections fired while openBrowser is still awaiting never crash Node.
  void loginPromise.catch(() => undefined);

  const activeSockets = new Set<{ destroy(): void }>();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      } catch {
        sendHtml(res, 400, 'Bad request', 'Invalid OAuth callback URL.');
        return;
      }
      if (reqUrl.pathname !== '/callback') {
        sendHtml(res, 404, 'Not found', 'Expected OAuth callback at /callback.');
        return;
      }
      if (settled) {
        sendHtml(res, 409, 'Already completed', 'This login request has already finished.');
        return;
      }

      const returnedState = reqUrl.searchParams.get('state') ?? '';
      if (!returnedState || !safeEqualStrings(returnedState, state)) {
        sendHtml(
          res,
          400,
          'Invalid state',
          'State verification failed. Please return to the Gurat consent page and try again.',
        );
        return;
      }

      const oauthError = reqUrl.searchParams.get('error');
      if (oauthError) {
        const desc = reqUrl.searchParams.get('error_description') ?? oauthError;
        settled = true;
        sendHtml(res, 400, 'Authorization declined', desc, () => {
          rejectLogin(new Error(`OAuth authorization failed: ${desc}`));
        });
        return;
      }

      const code = reqUrl.searchParams.get('code') ?? '';
      if (!code) {
        sendHtml(res, 400, 'Missing code', 'Authorization callback did not include a code.');
        return;
      }

      settled = true;
      try {
        const tokenForm = new URLSearchParams();
        tokenForm.set('grant_type', 'authorization_code');
        tokenForm.set('code', code);
        tokenForm.set('client_id', registeredClientId);
        tokenForm.set('redirect_uri', redirectUri);
        tokenForm.set('code_verifier', pkce.verifier);

        const tokenRes = await fetchImpl(`${origin}/api/oauth/token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: tokenForm.toString(),
        });

        const payload = await readJsonSafe(tokenRes);
        if (!tokenRes.ok) {
          const detail = extractOAuthError(payload, tokenRes.status);
          sendHtml(res, 400, 'Token exchange failed', detail, () => {
            rejectLogin(new Error(`OAuth token exchange failed: ${detail}`));
          });
          return;
        }

        const accessToken = typeof payload?.access_token === 'string' ? payload.access_token : '';
        if (!accessToken) {
          sendHtml(res, 500, 'Invalid token response', 'Server did not return an access_token.', () => {
            rejectLogin(new Error('OAuth token endpoint did not return an access_token.'));
          });
          return;
        }

        const current = nowSec();
        const expiresIn =
          typeof payload?.expires_in === 'number' && Number.isFinite(payload.expires_in)
            ? Math.max(1, Math.floor(payload.expires_in))
            : undefined;
        const refreshToken =
          typeof payload?.refresh_token === 'string' && payload.refresh_token.length > 0
            ? payload.refresh_token
            : undefined;
        const scopes = parseScopesString(payload?.scope);

        const creds: StoredCredentials = {
          origin,
          authKind: 'oauth',
          accessToken,
          ...(refreshToken ? { refreshToken } : {}),
          ...(expiresIn !== undefined ? { expiresAt: current + expiresIn } : {}),
          clientId: registeredClientId,
          ...(scopes ? { scopes } : {}),
          savedAt: current,
        };

        await saveCredentials(creds, env);
        sendHtml(
          res,
          200,
          'Signed in to Gurat',
          'You can close this tab and return to your terminal.',
          () => resolveLogin(creds),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected OAuth callback error.';
        const errorObj = err instanceof Error ? err : new Error(message);
        sendHtml(res, 500, 'Login error', message, () => rejectLogin(errorObj));
      }
    })();
  });

  server.on(
    'connection',
    (socket: { on(event: string, listener: () => void): void; destroy(): void }) => {
      activeSockets.add(socket);
      socket.on('close', () => {
        activeSockets.delete(socket);
      });
    },
  );

  try {
    const port = await new Promise<number>((resolve, reject) => {
      server.on('error', (err: Error) => reject(err));
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind local OAuth loopback server.'));
          return;
        }
        resolve(addr.port);
      });
    });

    redirectUri = `http://127.0.0.1:${port}/callback`;

    const registerRes = await fetchImpl(`${origin}/api/oauth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'none',
      }),
    });

    const registerPayload = await readJsonSafe(registerRes);
    if (!registerRes.ok) {
      throw new Error(
        `OAuth client registration failed: ${extractOAuthError(registerPayload, registerRes.status)}`,
      );
    }

    registeredClientId =
      typeof registerPayload?.client_id === 'string' ? registerPayload.client_id : '';
    if (!registeredClientId) {
      throw new Error('OAuth client registration response did not include client_id.');
    }

    const authUrl = new URL('/api/oauth/authorize', origin);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', registeredClientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', DEFAULT_OAUTH_SCOPES);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', pkce.challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        rejectLogin(new Error(`OAuth login timed out after ${timeoutMs}ms.`));
      }
    }, timeoutMs);

    if (opts.openBrowser) {
      await opts.openBrowser(authUrl.toString());
    }

    return await loginPromise;
  } finally {
    settled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    const closePromise = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    server.closeAllConnections?.();
    for (const socket of activeSockets) {
      socket.destroy();
    }
    activeSockets.clear();
    await closePromise;
  }
}
