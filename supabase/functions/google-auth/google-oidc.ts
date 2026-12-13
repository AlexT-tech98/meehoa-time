export const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface GoogleJsonWebKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

export interface GoogleJsonWebKeySet {
  keys: GoogleJsonWebKey[];
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: true;
  name: string | null;
  iss: string;
  aud: string;
  exp: number;
  nonce: string | null;
}

export type VerifyGoogleResult =
  | { ok: true; identity: VerifiedGoogleIdentity }
  | { ok: false; reason: string };

export type ExchangeGoogleCodeResult =
  | { ok: true; idToken: string }
  | { ok: false; reason: string };

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 30;
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

const googleJwksCache = new Map<string, { keys: GoogleJsonWebKey[]; fetchedAtMs: number }>();

export function clearGoogleJwksCache(): void {
  googleJwksCache.clear();
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padLen = (4 - (input.length % 4)) % 4;
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function toArrayBufferBytes(value: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function fetchGoogleJwks(
  certsUrl: string,
  fetchImpl: typeof fetch,
  forceRefresh: boolean,
): Promise<{ keys: GoogleJsonWebKey[]; fromCache: boolean } | null> {
  const nowMs = Date.now();
  const cached = googleJwksCache.get(certsUrl);
  if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    return { keys: cached.keys, fromCache: true };
  }

  let res: Response;
  try {
    res = await fetchImpl(certsUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as GoogleJsonWebKeySet).keys)) {
    return null;
  }

  const keys = (parsed as GoogleJsonWebKeySet).keys.filter(
    (k): k is GoogleJsonWebKey => Boolean(k && typeof k === 'object'),
  );
  googleJwksCache.set(certsUrl, { keys, fetchedAtMs: nowMs });
  return { keys, fromCache: false };
}

function findMatchingGoogleJwk(keys: GoogleJsonWebKey[], kid: string): GoogleJsonWebKey | null {
  return (
    keys.find(
      (k) =>
        k.kid === kid &&
        (k.kty === undefined || k.kty === 'RSA') &&
        (k.alg === undefined || k.alg === 'RS256') &&
        (k.use === undefined || k.use === 'sig'),
    ) ?? null
  );
}

export async function exchangeGoogleAuthCode(
  params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
    tokenEndpoint?: string;
  },
  options?: { fetchImpl?: typeof fetch },
): Promise<ExchangeGoogleCodeResult> {
  const code = params.code.trim();
  const codeVerifier = params.codeVerifier.trim();
  const redirectUri = params.redirectUri.trim();
  if (!code || !codeVerifier || !redirectUri || !params.clientId || !params.clientSecret) {
    return { ok: false, reason: 'GOOGLE_EXCHANGE_INVALID_INPUT' };
  }

  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', code);
  form.set('code_verifier', codeVerifier);
  form.set('redirect_uri', redirectUri);
  form.set('client_id', params.clientId);
  form.set('client_secret', params.clientSecret);

  const fetchImpl = options?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(params.tokenEndpoint || GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
  } catch {
    return { ok: false, reason: 'GOOGLE_TOKEN_EXCHANGE_UNAVAILABLE' };
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = (await res.json()) as Record<string, unknown>;
  } catch {
    parsed = null;
  }

  if (!res.ok || !parsed || typeof parsed.id_token !== 'string' || !parsed.id_token.trim()) {
    return { ok: false, reason: 'GOOGLE_CODE_EXCHANGE_FAILED' };
  }

  return { ok: true, idToken: parsed.id_token.trim() };
}

export async function verifyGoogleIdToken(
  idToken: string,
  config: {
    clientId: string;
    expectedNonce: string;
    certsUrl?: string;
  },
  options?: {
    nowSeconds?: number;
    fetchImpl?: typeof fetch;
    jwksOverride?: GoogleJsonWebKeySet;
  },
): Promise<VerifyGoogleResult> {
  const trimmed = idToken.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return { ok: false, reason: 'GOOGLE_TOKEN_MALFORMED' };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, reason: 'GOOGLE_TOKEN_SEGMENTS_INVALID' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (!header || !payload || !sigBytes) {
    return { ok: false, reason: 'GOOGLE_TOKEN_ENCODING_INVALID' };
  }

  if (header.alg !== 'RS256') {
    return { ok: false, reason: 'GOOGLE_TOKEN_ALG_UNSUPPORTED' };
  }
  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  if (!kid) {
    return { ok: false, reason: 'GOOGLE_TOKEN_KID_MISSING' };
  }

  const iss = typeof payload.iss === 'string' ? payload.iss.trim() : '';
  if (!VALID_GOOGLE_ISSUERS.has(iss)) {
    return { ok: false, reason: 'GOOGLE_TOKEN_ISSUER_INVALID' };
  }

  const audMatches =
    typeof payload.aud === 'string'
      ? payload.aud === config.clientId
      : Array.isArray(payload.aud) && payload.aud.includes(config.clientId);
  if (!config.clientId || !audMatches) {
    return { ok: false, reason: 'GOOGLE_TOKEN_AUDIENCE_INVALID' };
  }

  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return { ok: false, reason: 'GOOGLE_TOKEN_EXP_MISSING' };
  }
  if (payload.exp <= nowSeconds - CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'GOOGLE_TOKEN_EXPIRED' };
  }
  if (
    payload.nbf !== undefined &&
    (typeof payload.nbf !== 'number' ||
      !Number.isFinite(payload.nbf) ||
      payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS)
  ) {
    return { ok: false, reason: 'GOOGLE_TOKEN_NOT_YET_VALID' };
  }
  if (
    payload.iat !== undefined &&
    (typeof payload.iat !== 'number' ||
      !Number.isFinite(payload.iat) ||
      payload.iat > nowSeconds + CLOCK_SKEW_SECONDS)
  ) {
    return { ok: false, reason: 'GOOGLE_TOKEN_IAT_INVALID' };
  }

  const expectedNonce = typeof config.expectedNonce === 'string' ? config.expectedNonce.trim() : '';
  if (!expectedNonce) {
    return { ok: false, reason: 'GOOGLE_NONCE_REQUIRED' };
  }

  const nonce = typeof payload.nonce === 'string' ? payload.nonce : null;
  if (!nonce || nonce !== expectedNonce) {
    return { ok: false, reason: 'GOOGLE_TOKEN_NONCE_MISMATCH' };
  }

  if (payload.email_verified !== true) {
    return { ok: false, reason: 'GOOGLE_EMAIL_NOT_VERIFIED' };
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null;
  if (!sub || !email || !email.includes('@')) {
    return { ok: false, reason: 'GOOGLE_IDENTITY_INCOMPLETE' };
  }

  let matchingJwk: GoogleJsonWebKey | null = null;
  if (options?.jwksOverride) {
    matchingJwk = findMatchingGoogleJwk(options.jwksOverride.keys, kid);
  } else {
    const certsUrl = config.certsUrl || GOOGLE_CERTS_URL;
    const fetchImpl = options?.fetchImpl ?? fetch;
    const first = await fetchGoogleJwks(certsUrl, fetchImpl, false);
    if (!first) {
      return { ok: false, reason: 'GOOGLE_JWKS_FETCH_FAILED' };
    }
    matchingJwk = findMatchingGoogleJwk(first.keys, kid);
    if (!matchingJwk && first.fromCache) {
      const refreshed = await fetchGoogleJwks(certsUrl, fetchImpl, true);
      if (!refreshed) {
        return { ok: false, reason: 'GOOGLE_JWKS_FETCH_FAILED' };
      }
      matchingJwk = findMatchingGoogleJwk(refreshed.keys, kid);
    }
  }

  if (!matchingJwk) {
    return { ok: false, reason: 'GOOGLE_TOKEN_UNKNOWN_KID' };
  }

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      matchingJwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes,
      toArrayBufferBytes(`${headerB64}.${payloadB64}`),
    );
    if (!verified) {
      return { ok: false, reason: 'GOOGLE_TOKEN_INVALID_SIGNATURE' };
    }
  } catch {
    return { ok: false, reason: 'GOOGLE_TOKEN_VERIFY_ERROR' };
  }

  return {
    ok: true,
    identity: {
      sub,
      email,
      emailVerified: true,
      name,
      iss,
      aud: config.clientId,
      exp: payload.exp,
      nonce,
    },
  };
}
