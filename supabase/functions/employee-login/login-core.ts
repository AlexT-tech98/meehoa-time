export const RATE_WINDOW_SECONDS = 15 * 60;
export const MAX_ATTEMPTS_PER_CODE_IP = 5;
export const MAX_ATTEMPTS_PER_IP = 10;

export const LOGIN_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, cf-access-jwt-assertion',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export interface ProfileRecord {
  id: string;
  organization_id: string;
  employee_code: string | null;
  email: string | null;
  role: 'owner' | 'admin' | 'employee';
  active: boolean;
}

export interface VerifiedAccessIdentity {
  sub: string;
  email: string | null;
  commonName: string | null;
  aud: string;
  iss: string;
  exp: number;
  expIso: string;
}

export type VerifyAccessResult =
  | { ok: true; identity: VerifiedAccessIdentity }
  | { ok: false; reason: string };

export interface ManagerAccessGrantInput {
  sessionId: string;
  userId: string;
  organizationId: string;
  cfAccessSub: string;
  cfAccessEmail: string | null;
  cfAccessAud: string;
  cfAccessExpIso: string;
}

export interface PasswordSignInResult {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
}

export interface EmployeeLoginDeps {
  pruneExpiredRateLimits: (cutoffIso: string) => Promise<void>;
  countRateLimits: (
    ipHash: string,
    rateKey: string,
    cutoffIso: string,
  ) => Promise<{ codeCount: number; ipCount: number }>;
  recordRateLimitAttempt: (ipHash: string, rateKey: string) => Promise<void>;
  clearRateLimitAttempts: (ipHash: string, rateKey: string) => Promise<void>;
  findActiveProfile: (lookup: {
    employeeCode: string | null;
    email: string | null;
  }) => Promise<ProfileRecord | null>;
  verifyAccessJwt: (token: string) => Promise<VerifyAccessResult>;
  signInWithPassword: (email: string, password: string) => Promise<PasswordSignInResult | null>;
  extractSessionId: (accessToken: string, expectedUserId: string) => string | null;
  recordManagerAccessGrant: (grant: ManagerAccessGrantInput) => Promise<boolean>;
  nowMs?: () => number;
}

function reply(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...LOGIN_CORS_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function extractClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown-ip'
  );
}

export async function processEmployeeLogin(
  req: Request,
  deps: EmployeeLoginDeps,
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: LOGIN_CORS_HEADERS });
  if (req.method !== 'POST') return reply({ error: 'INVALID_CREDENTIALS' }, 405);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return reply({ error: 'INVALID_CREDENTIALS' }, 401);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  const rawCode = typeof body.employeeCode === 'string' ? body.employeeCode.trim().toUpperCase() : '';
  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const portal = typeof body.portal === 'string' ? body.portal.trim().toLowerCase() : '';

  const employeeCode = rawCode || null;
  const email = !employeeCode && rawEmail ? rawEmail : null;
  const rateKey = employeeCode || (email ? `EMAIL:${email}` : '__INVALID__');

  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const ipHash = await sha256Hex(`meehoa-time-login-rl-v1:${extractClientIp(req)}`);
  const cutoffIso = new Date(nowMs - RATE_WINDOW_SECONDS * 1000).toISOString();

  await deps.pruneExpiredRateLimits(cutoffIso);

  const { codeCount, ipCount } = await deps.countRateLimits(ipHash, rateKey, cutoffIso);
  if (codeCount >= MAX_ATTEMPTS_PER_CODE_IP || ipCount >= MAX_ATTEMPTS_PER_IP) {
    return reply(
      { error: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: RATE_WINDOW_SECONDS },
      429,
      { 'Retry-After': String(RATE_WINDOW_SECONDS) },
    );
  }

  const validCode = employeeCode !== null && /^[A-Z0-9_-]{2,20}$/.test(employeeCode);
  const validEmail =
    email !== null && email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  if ((!validCode && !validEmail) || !password || password.length > 128) {
    await deps.recordRateLimitAttempt(ipHash, rateKey);
    return reply({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  const profile = await deps.findActiveProfile({ employeeCode, email });
  if (!profile || !profile.active || !profile.email) {
    await deps.recordRateLimitAttempt(ipHash, rateKey);
    return reply({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  // Always derive role from trusted DB profile, never from client-supplied portal or claims.
  const isEmployee = profile.role === 'employee';
  let verifiedAccess: VerifiedAccessIdentity | null = null;

  if (!isEmployee) {
    if (portal === 'employee') {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_PORTAL_REQUIRED' }, 403);
    }

    const cfAccessAssertion = req.headers.get('cf-access-jwt-assertion')?.trim() ?? '';
    const accessResult = await deps.verifyAccessJwt(cfAccessAssertion);
    if (!accessResult.ok) {
      await deps.recordRateLimitAttempt(ipHash, rateKey);
      return reply({ error: 'MANAGER_ACCESS_REQUIRED' }, 403);
    }
    verifiedAccess = accessResult.identity;
  }

  const session = await deps.signInWithPassword(profile.email, password);
  if (!session || session.userId !== profile.id || !session.accessToken || !session.refreshToken) {
    await deps.recordRateLimitAttempt(ipHash, rateKey);
    return reply({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  if (!isEmployee) {
    if (!verifiedAccess) {
      return reply({ error: 'MANAGER_ACCESS_REQUIRED' }, 403);
    }
    const sessionId = deps.extractSessionId(session.accessToken, profile.id);
    if (!sessionId) {
      return reply({ error: 'MANAGER_SESSION_BINDING_FAILED' }, 503);
    }
    const granted = await deps.recordManagerAccessGrant({
      sessionId,
      userId: profile.id,
      organizationId: profile.organization_id,
      cfAccessSub: verifiedAccess.sub,
      cfAccessEmail: verifiedAccess.email,
      cfAccessAud: verifiedAccess.aud,
      cfAccessExpIso: verifiedAccess.expIso,
    });
    if (!granted) {
      return reply({ error: 'MANAGER_SESSION_BINDING_FAILED' }, 503);
    }
  }

  await deps.clearRateLimitAttempts(ipHash, rateKey);

  return reply({
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    expires_at: session.expiresAt,
  });
}
