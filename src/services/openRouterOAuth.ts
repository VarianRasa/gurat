export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_KEYS_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
export const OPENROUTER_PKCE_STORAGE_KEY = 'gurat-openrouter-pkce-v1';
export const OPENROUTER_KEY_STORAGE_KEY = 'gurat-openrouter-key-v1';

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

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generateCodeChallengeS256(verifier: string): Promise<string> {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('Web Crypto API is required for OpenRouter PKCE sign-in.');
  }
  const encoded = new TextEncoder().encode(verifier);
  const digest = await cryptoObj.subtle.digest('SHA-256', encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

function generateCodeVerifier(): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('Web Crypto API is required for OpenRouter PKCE sign-in.');
  }
  const bytes = new Uint8Array(32);
  cryptoObj.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Generates an RFC 7636 S256 PKCE verifier/challenge pair, saves the verifier
 * in sessionStorage, and returns the OpenRouter authorization URL.
 */
export async function startOpenRouterPkceLogin(
  callbackUrl: string,
): Promise<{ authUrl: string; verifier: string }> {
  let parsedCallback: URL;
  try {
    parsedCallback = new URL(callbackUrl);
  } catch {
    throw new Error('Invalid OpenRouter callback URL.');
  }
  if (parsedCallback.protocol !== 'https:' && parsedCallback.protocol !== 'http:') {
    throw new Error('OpenRouter callback URL must use http or https.');
  }

  const verifier = generateCodeVerifier();
  const challenge = await generateCodeChallengeS256(verifier);

  const session = getSessionStorage();
  if (!session) {
    throw new Error('sessionStorage is required to complete OpenRouter sign-in.');
  }
  session.setItem(OPENROUTER_PKCE_STORAGE_KEY, verifier);

  const auth = new URL(OPENROUTER_AUTH_URL);
  auth.searchParams.set('callback_url', parsedCallback.toString());
  auth.searchParams.set('code_challenge', challenge);
  auth.searchParams.set('code_challenge_method', 'S256');

  return { authUrl: auth.toString(), verifier };
}

/**
 * Exchanges the OpenRouter authorization code using the stored S256 verifier
 * and clears the verifier from sessionStorage regardless of outcome.
 */
export async function completeOpenRouterPkceCallback(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ apiKey: string }> {
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new Error('Missing OpenRouter authorization code.');
  }

  const session = getSessionStorage();
  const verifier = session?.getItem(OPENROUTER_PKCE_STORAGE_KEY) ?? null;
  session?.removeItem(OPENROUTER_PKCE_STORAGE_KEY);

  if (!verifier) {
    throw new Error('OpenRouter PKCE verifier not found. Start sign-in again from this tab.');
  }

  const response = await fetchImpl(OPENROUTER_KEYS_EXCHANGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: trimmedCode,
      code_verifier: verifier,
      code_challenge_method: 'S256',
    }),
  });

  let payload: { key?: unknown; error?: unknown } | null = null;
  try {
    payload = (await response.json()) as { key?: unknown; error?: unknown };
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errText =
      payload && typeof payload.error === 'string'
        ? payload.error
        : `OpenRouter returned HTTP ${response.status}.`;
    throw new Error(errText);
  }

  const key = payload && typeof payload.key === 'string' ? payload.key.trim() : '';
  if (!key) {
    throw new Error('OpenRouter did not return an API key.');
  }
  return { apiKey: key };
}

export function readStoredOpenRouterKey(): string | null {
  const sessionKey = getSessionStorage()?.getItem(OPENROUTER_KEY_STORAGE_KEY);
  if (sessionKey && sessionKey.trim().length > 0) return sessionKey.trim();
  const localKey = getLocalStorage()?.getItem(OPENROUTER_KEY_STORAGE_KEY);
  if (localKey && localKey.trim().length > 0) return localKey.trim();
  return null;
}

/**
 * Stores the OpenRouter key in sessionStorage by default. Persists to localStorage
 * only when rememberLocally is explicitly true; clears localStorage otherwise.
 */
export function saveStoredOpenRouterKey(key: string, rememberLocally: boolean): void {
  const trimmed = key.trim();
  if (!trimmed) {
    clearStoredOpenRouterKey();
    return;
  }
  const session = getSessionStorage();
  const local = getLocalStorage();
  session?.setItem(OPENROUTER_KEY_STORAGE_KEY, trimmed);
  if (rememberLocally) {
    local?.setItem(OPENROUTER_KEY_STORAGE_KEY, trimmed);
  } else {
    local?.removeItem(OPENROUTER_KEY_STORAGE_KEY);
  }
}

export function clearStoredOpenRouterKey(): void {
  getSessionStorage()?.removeItem(OPENROUTER_KEY_STORAGE_KEY);
  getLocalStorage()?.removeItem(OPENROUTER_KEY_STORAGE_KEY);
}
