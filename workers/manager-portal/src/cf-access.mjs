const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 30;

const jwksCache = new Map();

export function clearWorkerJwksCache() {
  jwksCache.clear();
}

function base64UrlToBytes(input) {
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

function toArrayBufferBytes(value) {
  const encoded = new TextEncoder().encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

function decodeBase64UrlJson(segment) {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeIssuer(issuer) {
  return String(issuer || '').trim().replace(/\/+$/, '');
}

async function fetchJwksKeys(certsUrl, fetchImpl, forceRefresh) {
  const nowMs = Date.now();
  const cached = jwksCache.get(certsUrl);
  if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    return { keys: cached.keys, fromCache: true };
  }

  let response;
  try {
    response = await fetchImpl(certsUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let parsed;
  try {
    parsed = await response.json();
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.keys)) {
    return null;
  }

  const keys = parsed.keys.filter((k) => Boolean(k && typeof k === 'object'));
  jwksCache.set(certsUrl, { keys, fetchedAtMs: nowMs });
  return { keys, fromCache: false };
}

function findMatchingJwk(keys, kid) {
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

export function extractAccessAssertionToken(request) {
  const headerToken = request.headers.get('cf-access-jwt-assertion')?.trim();
  if (headerToken) return headerToken;

  const cookieHeader = request.headers.get('cookie') || '';
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== 'CF_Authorization') continue;
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!rawValue) continue;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return '';
}

export async function verifyCloudflareAccessJwt(token, config, options = {}) {
  const trimmed = String(token || '').trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return { ok: false, reason: 'MISSING_OR_MALFORMED_TOKEN' };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, reason: 'INVALID_JWT_SEGMENTS' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (!header || !payload || !sigBytes) {
    return { ok: false, reason: 'INVALID_JWT_ENCODING' };
  }

  if (header.alg !== 'RS256') {
    return { ok: false, reason: 'UNSUPPORTED_JWT_ALG' };
  }
  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  if (!kid) {
    return { ok: false, reason: 'MISSING_JWT_KID' };
  }

  const expectedIss = normalizeIssuer(config.issuer);
  const tokenIss = typeof payload.iss === 'string' ? normalizeIssuer(payload.iss) : '';
  if (!expectedIss || !tokenIss || tokenIss !== expectedIss) {
    return { ok: false, reason: 'INVALID_ISSUER' };
  }

  const configuredAudiences = (config.audiences || []).map((a) => String(a).trim()).filter(Boolean);
  const tokenAudiences =
    typeof payload.aud === 'string'
      ? [payload.aud]
      : Array.isArray(payload.aud)
        ? payload.aud.filter((item) => typeof item === 'string')
        : [];
  const matchedAud = tokenAudiences.find((aud) => configuredAudiences.includes(aud)) ?? '';
  if (!matchedAud) {
    return { ok: false, reason: 'INVALID_AUDIENCE' };
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return { ok: false, reason: 'MISSING_EXP' };
  }
  if (payload.exp <= nowSeconds - CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'TOKEN_EXPIRED' };
  }
  if (
    payload.nbf !== undefined &&
    (typeof payload.nbf !== 'number' ||
      !Number.isFinite(payload.nbf) ||
      payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS)
  ) {
    return { ok: false, reason: 'TOKEN_NOT_YET_VALID' };
  }
  if (
    payload.iat !== undefined &&
    (typeof payload.iat !== 'number' ||
      !Number.isFinite(payload.iat) ||
      payload.iat > nowSeconds + CLOCK_SKEW_SECONDS)
  ) {
    return { ok: false, reason: 'INVALID_IAT' };
  }
  if (payload.type !== undefined && payload.type !== 'app') {
    return { ok: false, reason: 'INVALID_TOKEN_TYPE' };
  }

  const email =
    typeof payload.email === 'string' && payload.email.trim()
      ? payload.email.trim().toLowerCase()
      : null;
  const commonName =
    typeof payload.common_name === 'string' && payload.common_name.trim()
      ? payload.common_name.trim()
      : null;

  if (!email && (!commonName || config.allowServiceTokens === false)) {
    return { ok: false, reason: 'MISSING_IDENTITY' };
  }

  if (config.allowedEmails && config.allowedEmails.length > 0) {
    const allowed = config.allowedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
    if (!email || !allowed.includes(email)) {
      return { ok: false, reason: 'EMAIL_NOT_ALLOWED' };
    }
  }

  const sub =
    typeof payload.sub === 'string' && payload.sub.trim()
      ? payload.sub.trim()
      : commonName && !email
        ? commonName
        : '';
  if (!sub) {
    return { ok: false, reason: 'MISSING_SUB' };
  }

  let matchingJwk = null;
  if (options.jwksOverride) {
    matchingJwk = findMatchingJwk(options.jwksOverride.keys || [], kid);
  } else {
    const certsUrl = String(config.certsUrl || `${expectedIss}/cdn-cgi/access/certs`).trim();
    const fetchImpl = options.fetchImpl ?? fetch;
    const firstFetch = await fetchJwksKeys(certsUrl, fetchImpl, false);
    if (!firstFetch) {
      return { ok: false, reason: 'JWKS_FETCH_FAILED' };
    }
    matchingJwk = findMatchingJwk(firstFetch.keys, kid);
    if (!matchingJwk && firstFetch.fromCache) {
      const refreshed = await fetchJwksKeys(certsUrl, fetchImpl, true);
      if (!refreshed) {
        return { ok: false, reason: 'JWKS_FETCH_FAILED' };
      }
      matchingJwk = findMatchingJwk(refreshed.keys, kid);
    }
  }

  if (!matchingJwk) {
    return { ok: false, reason: 'UNKNOWN_KID' };
  }

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      matchingJwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signingInput = toArrayBufferBytes(`${headerB64}.${payloadB64}`);
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes,
      signingInput,
    );
    if (!verified) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }
  } catch {
    return { ok: false, reason: 'SIGNATURE_VERIFY_ERROR' };
  }

  return {
    ok: true,
    identity: {
      sub,
      email,
      commonName,
      aud: matchedAud,
      iss: expectedIss,
      exp: payload.exp,
    },
  };
}
