export const RATE_WINDOW_SECONDS = 15 * 60;
export const MAX_ATTEMPTS_PER_KEY_IP = 5;
export const MAX_ATTEMPTS_PER_IP = 10;

export const GOOGLE_AUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, cf-access-jwt-assertion',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

export const MIN_NONCE_LENGTH = 16;
export const MAX_NONCE_LENGTH = 256;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveAllowedRedirectUri(
  requested: string,
  allowedRedirectUris: string[],
): string | null {
  const trimmed = requested.trim();
  if (!trimmed || allowedRedirectUris.length === 0) return null;
  let parsedRequested: URL;
  try {
    parsedRequested = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    (parsedRequested.protocol !== 'https:' && parsedRequested.protocol !== 'http:') ||
    parsedRequested.hash !== ''
  ) {
    return null;
  }
  for (const candidate of allowedRedirectUris) {
    try {
      const parsedAllowed = new URL(candidate.trim());
      if (parsedAllowed.hash === '' && parsedRequested.href === parsedAllowed.href) {
        return parsedAllowed.href;
      }
    } catch {
      // ignore malformed configured allowlist entries
    }
  }
  return null;
}

export interface GoogleAuthProfileRecord {
  id: string;
  organization_id: string;
  employee_code: string | null;
  role: 'owner' | 'admin' | 'employee';
  active: boolean;
  google_sub: string | null;
  google_email: string | null;
  approved_manager_email: string | null;
}

export interface ActivationLinkRecord {
  id: string;
  organization_id: string;
  profile_id: string;
  status: 'active' | 'used' | 'cancelled' | 'expired';
  expires_at: string;
}

export interface GoogleLinkRequestRecord {
  id: string;
  organization_id: string;
  profile_id: string;
  google_sub: string;
  google_email: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
}

export interface GoogleOidcIdentity {
  sub: string;
  email: string;
  emailVerified: true;
  name: string | null;
}

export interface CfAccessIdentity {
  sub: string;
  email: string | null;
  aud: string;
  expIso: string;
}

export interface SupabaseSessionTokens {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
}

export interface ManagerAccessGrantInput {
  sessionId: string;
  userId: string;
  organizationId: string;
  cfAccessSub: string;
  cfAccessEmail: string | null;
  cfAccessAud: string;
  cfAccessExpIso: string;
}

export interface GoogleAuthDeps {
  sha256Hex: (value: string) => Promise<string>;
  allowedRedirectUris: string[];
  pruneExpiredRateLimits: (cutoffIso: string) => Promise<void>;
  countRateLimits: (
    ipHash: string,
    rateKey: string,
    cutoffIso: string,
  ) => Promise<{ codeCount: number; ipCount: number }>;
  recordRateLimitAttempt: (ipHash: string, rateKey: string) => Promise<void>;
  clearRateLimitAttempts: (ipHash: string, rateKey: string) => Promise<void>;
  exchangeAndVerifyGoogleIdentity: (input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    nonce: string;
  }) => Promise<{ ok: true; identity: GoogleOidcIdentity } | { ok: false; reason: string }>;
  findActivationLinkByHash: (tokenHash: string) => Promise<ActivationLinkRecord | null>;
  markActivationLinkExpired: (linkId: string) => Promise<void>;
  findProfileById: (profileId: string) => Promise<GoogleAuthProfileRecord | null>;
  findProfilesByGoogleSub: (googleSub: string) => Promise<GoogleAuthProfileRecord[]>;
  findPendingRequestByGoogleSub: (googleSub: string) => Promise<GoogleLinkRequestRecord | null>;
  findPendingRequestByProfileId: (profileId: string) => Promise<GoogleLinkRequestRecord | null>;
  findPendingRequestByActivationLinkId: (linkId: string) => Promise<GoogleLinkRequestRecord | null>;
  claimActivationLink: (input: {
    tokenHash: string;
    linkId: string;
    organizationId: string;
    profileId: string;
    googleSub: string;
    googleEmail: string;
    googleName: string | null;
    claimedAtIso: string;
  }) => Promise<
    | { ok: true; requestId: string; alreadyClaimed?: boolean }
    | { ok: false; error: string; httpStatus?: number }
  >;
  syncProfileGoogleEmail: (profileId: string, googleEmail: string) => Promise<void>;
  issueSupabaseSession: (userId: string) => Promise<SupabaseSessionTokens | null>;
  verifyAccessJwt: (
    token: string,
  ) => Promise<{ ok: true; identity: CfAccessIdentity } | { ok: false; reason: string }>;
  findActiveManagersByApprovedEmail: (email: string) => Promise<GoogleAuthProfileRecord[]>;
  extractSessionId: (accessToken: string, expectedUserId: string) => string | null;
  recordManagerAccessGrant: (grant: ManagerAccessGrantInput) => Promise<boolean>;
  nowMs?: () => number;
}

function reply(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...GOOGLE_AUTH_CORS_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function extractClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown-ip'
  );
}

export async function processGoogleAuthRequest(
  req: Request,
  deps: GoogleAuthDeps,
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: GOOGLE_AUTH_CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return reply({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return reply({ error: 'INVALID_REQUEST_BODY' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: 'INVALID_REQUEST_BODY' }, 400);
  }

  const mode = typeof body.mode === 'string' ? body.mode.trim() : '';
  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const cutoffIso = new Date(nowMs - RATE_WINDOW_SECONDS * 1000).toISOString();
  const ipHash = await deps.sha256Hex(`meehoa-google-auth-rl-v1:${extractClientIp(req)}`);

  let rateKey = 'GOOGLE_UNKNOWN';
  let activationToken = '';
  let activationTokenHash = '';
  if (mode === 'claim_activation') {
    activationToken = typeof body.activationToken === 'string' ? body.activationToken.trim() : '';
    if (activationToken) {
      activationTokenHash = await deps.sha256Hex(activationToken);
      rateKey = `ACT:${activationTokenHash.slice(0, 16)}`;
    } else {
      rateKey = 'ACT:MISSING';
    }
  } else if (mode === 'employee_google_login') {
    rateKey = 'GOOGLE_EMP';
  } else if (mode === 'manager_access_exchange') {
    rateKey = 'CF_MGR';
  }

  await deps.pruneExpiredRateLimits(cutoffIso);
  const { codeCount, ipCount } = await deps.countRateLimits(ipHash, rateKey, cutoffIso);
  if (codeCount >= MAX_ATTEMPTS_PER_KEY_IP || ipCount >= MAX_ATTEMPTS_PER_IP) {
    return reply(
      { error: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: RATE_WINDOW_SECONDS },
      429,
      { 'Retry-After': String(RATE_WINDOW_SECONDS) },
    );
  }

  if (mode === 'manager_access_exchange') {
    const cfAccessToken = req.headers.get('cf-access-jwt-assertion')?.trim() ?? '';
    const accessRes = await deps.verifyAccessJwt(cfAccessToken);
    if (!accessRes.ok || !accessRes.identity.email) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_ACCESS_REQUIRED' }, 403);
    }

    const verifiedEmail = normalizeEmail(accessRes.identity.email);
    const rawManagers = await deps.findActiveManagersByApprovedEmail(verifiedEmail);
    const managers = rawManagers.filter(
      (candidate) =>
        typeof candidate.approved_manager_email === 'string' &&
        normalizeEmail(candidate.approved_manager_email) === verifiedEmail,
    );
    if (managers.length > 1) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'DUPLICATE_MANAGER_EMAIL' }, 409);
    }
    if (managers.length === 0) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_PROFILE_NOT_APPROVED' }, 403);
    }

    const managerProfile = managers[0];
    if (!managerProfile.active || !['owner', 'admin'].includes(managerProfile.role)) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_REQUIRED' }, 403);
    }

    const session = await deps.issueSupabaseSession(managerProfile.id);
    if (!session || session.userId !== managerProfile.id || !session.accessToken || !session.refreshToken) {
      return reply({ error: 'MANAGER_SESSION_ISSUE_FAILED' }, 503);
    }

    const sessionId = deps.extractSessionId(session.accessToken, managerProfile.id);
    if (!sessionId) {
      return reply({ error: 'MANAGER_SESSION_BINDING_FAILED' }, 503);
    }

    const granted = await deps.recordManagerAccessGrant({
      sessionId,
      userId: managerProfile.id,
      organizationId: managerProfile.organization_id,
      cfAccessSub: accessRes.identity.sub,
      cfAccessEmail: verifiedEmail,
      cfAccessAud: accessRes.identity.aud,
      cfAccessExpIso: accessRes.identity.expIso,
    });
    if (!granted) {
      return reply({ error: 'MANAGER_SESSION_BINDING_FAILED' }, 503);
    }

    await deps.clearRateLimitAttempts(ipHash, rateKey);
    return reply({
      access_token: session.accessToken,
      refresh_token: session.refreshToken,
      expires_at: session.expiresAt,
    });
  }

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier.trim() : '';
  const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri.trim() : '';
  const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';

  if (mode === 'claim_activation' || mode === 'employee_google_login') {
    if (
      !nonce ||
      nonce.length < MIN_NONCE_LENGTH ||
      nonce.length > MAX_NONCE_LENGTH ||
      /\s/.test(nonce)
    ) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'GOOGLE_NONCE_REQUIRED' }, 400);
    }
    const allowedRedirectUri = resolveAllowedRedirectUri(redirectUri, deps.allowedRedirectUris);
    if (!allowedRedirectUri) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'GOOGLE_REDIRECT_URI_NOT_ALLOWED' }, 400);
    }

    if (mode === 'claim_activation') {
      if (
        !activationToken ||
        activationToken.length < 16 ||
        activationToken.length > 256 ||
        !code ||
        !codeVerifier
      ) {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' }, 400);
      }

      const link = await deps.findActivationLinkByHash(activationTokenHash);
      const expiresAtMs = link ? Date.parse(link.expires_at) : NaN;
      let pendingRetryForLink: GoogleLinkRequestRecord | null = null;
      if (!link || link.status === 'cancelled' || link.status === 'expired') {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' }, 400);
      }
      if (link.status === 'used') {
        pendingRetryForLink = await deps.findPendingRequestByActivationLinkId(link.id);
        if (!pendingRetryForLink) {
          await deps.recordRateLimitAttempt(ipHash, rateKey);
          return reply({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' }, 400);
        }
      } else if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
        if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) {
          await deps.markActivationLinkExpired(link.id);
        }
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' }, 400);
      }

      const profile = await deps.findProfileById(link.profile_id);
      if (!profile || !profile.active) {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'PROFILE_NOT_ACTIVE' }, 403);
      }
      if (profile.role !== 'employee') {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'ACTIVATION_LINK_EMPLOYEE_ONLY' }, 403);
      }
      if (profile.google_sub) {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: 'PROFILE_ALREADY_LINKED_UNLINK_FIRST' }, 409);
      }

      const googleRes = await deps.exchangeAndVerifyGoogleIdentity({
        code,
        codeVerifier,
        redirectUri: allowedRedirectUri,
        nonce,
      });
      if (!googleRes.ok) {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply({ error: googleRes.reason || 'GOOGLE_VERIFICATION_FAILED' }, 401);
      }

      if (pendingRetryForLink) {
        if (pendingRetryForLink.google_sub !== googleRes.identity.sub) {
          await deps.recordRateLimitAttempt(ipHash, rateKey);
          return reply({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' }, 400);
        }
      } else {
        const existingBound = await deps.findProfilesByGoogleSub(googleRes.identity.sub);
        if (existingBound.length > 0) {
          await deps.recordRateLimitAttempt(ipHash, rateKey);
          return reply({ error: 'GOOGLE_IDENTITY_ALREADY_BOUND' }, 409);
        }

        const pendingBySub = await deps.findPendingRequestByGoogleSub(googleRes.identity.sub);
        if (pendingBySub) {
          await deps.recordRateLimitAttempt(ipHash, rateKey);
          return reply({ error: 'GOOGLE_IDENTITY_ALREADY_PENDING' }, 409);
        }

        const pendingByProfile = await deps.findPendingRequestByProfileId(profile.id);
        if (pendingByProfile) {
          await deps.recordRateLimitAttempt(ipHash, rateKey);
          return reply({ error: 'PROFILE_ALREADY_HAS_PENDING_REQUEST' }, 409);
        }
      }

      const claimed = await deps.claimActivationLink({
        tokenHash: activationTokenHash,
        linkId: link.id,
        organizationId: profile.organization_id,
        profileId: profile.id,
        googleSub: googleRes.identity.sub,
        googleEmail: normalizeEmail(googleRes.identity.email),
        googleName: googleRes.identity.name,
        claimedAtIso: new Date(nowMs).toISOString(),
      });
      if (!claimed.ok) {
        await deps.recordRateLimitAttempt(ipHash, rateKey);
        return reply(
          { error: claimed.error || 'ACTIVATION_CLAIM_FAILED' },
          claimed.httpStatus ?? 409,
        );
      }

      await deps.clearRateLimitAttempts(ipHash, rateKey);
      return reply({
        status: 'PENDING_OWNER_APPROVAL',
        googleEmail: normalizeEmail(googleRes.identity.email),
        requestId: claimed.requestId,
      });
    }

    if (!code || !codeVerifier) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'GOOGLE_AUTH_PAYLOAD_INVALID' }, 400);
    }

    const googleRes = await deps.exchangeAndVerifyGoogleIdentity({
      code,
      codeVerifier,
      redirectUri: allowedRedirectUri,
      nonce,
    });
    if (!googleRes.ok) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: googleRes.reason || 'GOOGLE_VERIFICATION_FAILED' }, 401);
    }

    const matchedProfiles = await deps.findProfilesByGoogleSub(googleRes.identity.sub);
    if (matchedProfiles.length > 1) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'DUPLICATE_GOOGLE_IDENTITY' }, 409);
    }
    if (matchedProfiles.length === 0) {
      const pending = await deps.findPendingRequestByGoogleSub(googleRes.identity.sub);
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      if (pending) {
        return reply({ error: 'GOOGLE_LINK_PENDING_APPROVAL' }, 403);
      }
      return reply({ error: 'GOOGLE_ACCOUNT_NOT_APPROVED' }, 403);
    }

    const profile = matchedProfiles[0];
    if (!profile.active) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'PROFILE_NOT_ACTIVE' }, 403);
    }

    // Server-derived role check: non-employee profiles are always blocked on employee Google login.
    if (profile.role !== 'employee') {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_PORTAL_REQUIRED' }, 403);
    }

    const normalizedEmail = normalizeEmail(googleRes.identity.email);
    if (normalizeEmail(profile.google_email || '') !== normalizedEmail) {
      await deps.syncProfileGoogleEmail(profile.id, normalizedEmail);
    }

    const session = await deps.issueSupabaseSession(profile.id);
    if (!session || session.userId !== profile.id || !session.accessToken || !session.refreshToken) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'SESSION_ISSUE_FAILED' }, 503);
    }

    await deps.clearRateLimitAttempts(ipHash, rateKey);
    return reply({
      access_token: session.accessToken,
      refresh_token: session.refreshToken,
      expires_at: session.expiresAt,
    });
  }

  return reply({ error: 'UNSUPPORTED_AUTH_MODE' }, 400);
}
