export interface GoogleOAuthTransaction {
  state: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  mode: 'claim_activation' | 'employee_google_login';
  activationToken?: string;
  createdAtMs: number;
}

const GOOGLE_OAUTH_TX_STORAGE_KEY = 'meehoa_google_oauth_tx_v1';
const PENDING_ACTIVATION_STORAGE_KEY = 'meehoa_pending_activation_token_v1';
const TX_TTL_MS = 10 * 60 * 1000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateRandomUrlToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function computeCodeChallengeS256(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

export function buildGoogleOAuthAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
  prompt?: 'select_account' | 'consent' | 'none';
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'online');
  url.searchParams.set('prompt', params.prompt ?? 'select_account');
  return url.toString();
}

export function saveGoogleOAuthTransaction(tx: GoogleOAuthTransaction): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(GOOGLE_OAUTH_TX_STORAGE_KEY, JSON.stringify(tx));
  } catch {
    // ignore storage errors in constrained browsers
  }
}

export function consumeGoogleOAuthTransaction(expectedState: string): GoogleOAuthTransaction | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_OAUTH_TX_STORAGE_KEY);
    window.sessionStorage.removeItem(GOOGLE_OAUTH_TX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleOAuthTransaction>;
    if (
      !parsed ||
      typeof parsed.state !== 'string' ||
      parsed.state !== expectedState ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.redirectUri !== 'string' ||
      (parsed.mode !== 'claim_activation' && parsed.mode !== 'employee_google_login') ||
      typeof parsed.createdAtMs !== 'number' ||
      Date.now() - parsed.createdAtMs > TX_TTL_MS
    ) {
      return null;
    }
    return parsed as GoogleOAuthTransaction;
  } catch {
    return null;
  }
}

export function extractAndStripActivationToken(): string | null {
  if (typeof window === 'undefined') return null;
  const currentUrl = new URL(window.location.href);
  const tokenFromQuery = currentUrl.searchParams.get('activate')?.trim() ?? '';

  if (tokenFromQuery) {
    try {
      window.sessionStorage?.setItem(PENDING_ACTIVATION_STORAGE_KEY, tokenFromQuery);
    } catch {
      // ignore storage failure
    }
    currentUrl.searchParams.delete('activate');
    window.history.replaceState({}, document.title, currentUrl.pathname + currentUrl.search + currentUrl.hash);
    return tokenFromQuery;
  }

  try {
    return window.sessionStorage?.getItem(PENDING_ACTIVATION_STORAGE_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function setPendingActivationToken(token: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (token) {
      window.sessionStorage.setItem(PENDING_ACTIVATION_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(PENDING_ACTIVATION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function extractAndStripOAuthCallbackParams(): {
  code?: string;
  state?: string;
  error?: string;
} | null {
  if (typeof window === 'undefined') return null;
  const currentUrl = new URL(window.location.href);
  const code = currentUrl.searchParams.get('code')?.trim();
  const state = currentUrl.searchParams.get('state')?.trim();
  const error = currentUrl.searchParams.get('error')?.trim();

  if (!code && !error) return null;

  for (const key of ['code', 'state', 'scope', 'authuser', 'prompt', 'hd', 'error', 'error_description']) {
    currentUrl.searchParams.delete(key);
  }
  window.history.replaceState({}, document.title, currentUrl.pathname + currentUrl.search + currentUrl.hash);

  return {
    ...(code ? { code } : {}),
    ...(state ? { state } : {}),
    ...(error ? { error } : {}),
  };
}

export function currentOAuthRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}/`;
}
