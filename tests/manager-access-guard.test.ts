import { beforeAll, describe, expect, it } from 'vitest';
import {
  clearCfAccessJwksCache,
  DEFAULT_CF_ACCESS_AUD,
  DEFAULT_CF_ACCESS_ISSUER,
  extractJwtSessionId,
  verifyCloudflareAccessJwt,
  type JsonWebKeySet,
  type JsonWebKeyWithKid,
} from '../supabase/functions/employee-login/cf-access';
import {
  processEmployeeLogin,
  type ManagerAccessGrantInput,
  type ProfileRecord,
} from '../supabase/functions/employee-login/login-core';
import {
  verifyManagerGrantForSession,
  type ManagerGrantRecord,
} from '../supabase/functions/admin-staff/access-guard';
import { handleManagerPortalRequest } from '../workers/manager-portal/src/index.mjs';

interface GeneratedSigningMaterial {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JsonWebKeyWithKid;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function jsonToBase64Url(value: unknown): string {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  return bytesToBase64Url(encoded);
}

function toArrayBufferBytes(value: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

async function generateSigningKeyPair(kid: string): Promise<GeneratedSigningMaterial> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const exported = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKeyWithKid;
  return {
    kid,
    privateKey: keyPair.privateKey,
    publicJwk: {
      ...exported,
      kid,
      alg: 'RS256',
      use: 'sig',
    },
  };
}

async function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: CryptoKey,
): Promise<string> {
  const signingInput = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    toArrayBufferBytes(signingInput),
  );
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

function makeFakeSupabaseJwt(userId: string, sessionId: string): string {
  return `${jsonToBase64Url({ alg: 'HS256', typ: 'JWT' })}.${jsonToBase64Url({
    sub: userId,
    session_id: sessionId,
    role: 'authenticated',
  })}.fake-sig`;
}

const FAKE_ORG_ID = '11111111-1111-4111-8111-111111111111';
const FAKE_PROFILES: Record<string, ProfileRecord> = {
  NVFAKE01: {
    id: '00000000-0000-4000-8000-000000000001',
    organization_id: FAKE_ORG_ID,
    employee_code: 'NVFAKE01',
    email: 'nvfake01@auth.meehoasg.com',
    role: 'employee',
    active: true,
  },
  QLFAKE01: {
    id: '00000000-0000-4000-8000-000000000002',
    organization_id: FAKE_ORG_ID,
    employee_code: 'QLFAKE01',
    email: 'qlfake01@auth.meehoasg.com',
    role: 'owner',
    active: true,
  },
  QLFAKEAD: {
    id: '00000000-0000-4000-8000-000000000003',
    organization_id: FAKE_ORG_ID,
    employee_code: 'QLFAKEAD',
    email: 'qlfakead@auth.meehoasg.com',
    role: 'admin',
    active: true,
  },
};

const FAKE_PASSWORDS: Record<string, string> = {
  'nvfake01@auth.meehoasg.com': 'FakeEmp#2026!Pass',
  'qlfake01@auth.meehoasg.com': 'FakeOwner#2026!Pass',
  'qlfakead@auth.meehoasg.com': 'FakeAdmin#2026!Pass',
};

function createTestLoginHarness(jwks: JsonWebKeySet) {
  const rateLimits: Array<{ ipHash: string; rateKey: string; attemptedAtMs: number }> = [];
  const grants = new Map<string, ManagerAccessGrantInput & { revokedAt: string | null }>();
  let ipCounter = 0;

  async function invokeLogin(req: Request): Promise<Response> {
    return processEmployeeLogin(req, {
      async pruneExpiredRateLimits(cutoffIso: string) {
        const cutoffMs = Date.parse(cutoffIso);
        for (let i = rateLimits.length - 1; i >= 0; i -= 1) {
          if (rateLimits[i].attemptedAtMs < cutoffMs) {
            rateLimits.splice(i, 1);
          }
        }
      },
      async countRateLimits(ipHash: string, rateKey: string, cutoffIso: string) {
        const cutoffMs = Date.parse(cutoffIso);
        const ipMatches = rateLimits.filter(
          (r) => r.ipHash === ipHash && r.attemptedAtMs >= cutoffMs,
        );
        const codeMatches = ipMatches.filter((r) => r.rateKey === rateKey);
        return { codeCount: codeMatches.length, ipCount: ipMatches.length };
      },
      async recordRateLimitAttempt(ipHash: string, rateKey: string) {
        rateLimits.push({ ipHash, rateKey, attemptedAtMs: Date.now() });
      },
      async clearRateLimitAttempts(ipHash: string, rateKey: string) {
        for (let i = rateLimits.length - 1; i >= 0; i -= 1) {
          if (rateLimits[i].ipHash === ipHash && rateLimits[i].rateKey === rateKey) {
            rateLimits.splice(i, 1);
          }
        }
      },
      async findActiveProfile({ employeeCode, email }) {
        const all = Object.values(FAKE_PROFILES);
        const match = employeeCode
          ? all.find((p) => p.employee_code === employeeCode && p.active)
          : email
            ? all.find((p) => p.email === email && p.active)
            : undefined;
        return match ?? null;
      },
      async verifyAccessJwt(token: string) {
        return verifyCloudflareAccessJwt(
          token,
          {
            issuer: DEFAULT_CF_ACCESS_ISSUER,
            audiences: [DEFAULT_CF_ACCESS_AUD],
          },
          { jwksOverride: jwks },
        );
      },
      async signInWithPassword(email: string, password: string) {
        if (FAKE_PASSWORDS[email] !== password) return null;
        const prof = Object.values(FAKE_PROFILES).find((p) => p.email === email);
        if (!prof) return null;
        const sessionId = crypto.randomUUID();
        return {
          userId: prof.id,
          accessToken: makeFakeSupabaseJwt(prof.id, sessionId),
          refreshToken: `refresh-${sessionId}`,
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        };
      },
      extractSessionId(accessToken: string, expectedUserId: string) {
        return extractJwtSessionId(accessToken, expectedUserId);
      },
      async recordManagerAccessGrant(grant: ManagerAccessGrantInput) {
        grants.set(grant.sessionId, { ...grant, revokedAt: null });
        return true;
      },
    });
  }

  function nextIpHeader(): string {
    ipCounter += 1;
    return `198.51.100.${(ipCounter % 200) + 1}`;
  }

  function getGrantRecord(sessionId: string, userId: string): ManagerGrantRecord | null {
    const found = grants.get(sessionId);
    if (!found || found.userId !== userId) return null;
    return {
      session_id: found.sessionId,
      user_id: found.userId,
      cf_access_exp: found.cfAccessExpIso,
      revoked_at: found.revokedAt,
    };
  }

  return { invokeLogin, grants, nextIpHeader, getGrantRecord };
}

describe('Server-Side Manager Access Enforcement', () => {
  let validKey: GeneratedSigningMaterial;
  let rogueKey: GeneratedSigningMaterial;
  let jwks: JsonWebKeySet;

  beforeAll(async () => {
    clearCfAccessJwksCache();
    validKey = await generateSigningKeyPair('test-key-valid');
    rogueKey = await generateSigningKeyPair('test-key-valid');
    jwks = { keys: [validKey.publicJwk] };
  });

  async function buildValidAccessJwt(overrides?: Record<string, unknown>): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return signJwt(
      { alg: 'RS256', typ: 'JWT', kid: validKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-user-owner-01',
        email: 'owner.fake@example.com',
        type: 'app',
        iat: now - 5,
        nbf: now - 5,
        exp: now + 600,
        ...overrides,
      },
      validKey.privateKey,
    );
  }

  it('Case 1: employee logs in via employee portal without OTP and has strictly employee privileges', async () => {
    const harness = createTestLoginHarness(jwks);
    const req = new Request('https://kuawjxyzmbdnrrzbadob.supabase.co/functions/v1/employee-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': harness.nextIpHeader(),
      },
      body: JSON.stringify({
        employeeCode: 'NVFAKE01',
        password: FAKE_PASSWORDS['nvfake01@auth.meehoasg.com'],
        portal: 'employee',
      }),
    });

    const res = await harness.invokeLogin(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token?: string; refresh_token?: string };
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
    expect(harness.grants.size).toBe(0);

    const adminCheck = await verifyManagerGrantForSession(
      `Bearer ${body.access_token}`,
      { id: FAKE_PROFILES.NVFAKE01.id, role: FAKE_PROFILES.NVFAKE01.role, active: true },
      async (sessionId, userId) => harness.getGrantRecord(sessionId, userId),
      async () => true,
    );
    expect(adminCheck).toEqual({ ok: false, status: 403, error: 'MANAGER_REQUIRED' });
  });

  it('Case 2a: rejects manager/admin login without valid Access proof regardless of browser portal field', async () => {
    const harness = createTestLoginHarness(jwks);
    const portalValues: Array<string | undefined> = ['employee', 'all', 'manager', '', undefined];

    for (const profileKey of ['QLFAKE01', 'QLFAKEAD'] as const) {
      const profile = FAKE_PROFILES[profileKey];
      const password = FAKE_PASSWORDS[profile.email ?? ''];

      for (const portal of portalValues) {
        const payload: Record<string, unknown> = {
          employeeCode: profile.employee_code,
          password,
        };
        if (portal !== undefined) payload.portal = portal;

        const req = new Request(
          'https://kuawjxyzmbdnrrzbadob.supabase.co/functions/v1/employee-login',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'cf-connecting-ip': harness.nextIpHeader(),
            },
            body: JSON.stringify(payload),
          },
        );
        const res = await harness.invokeLogin(req);
        expect(res.status).toBe(403);
        const body = (await res.json()) as { error?: string };
        expect(body.error).toBe(
          portal === 'employee' ? 'MANAGER_PORTAL_REQUIRED' : 'MANAGER_ACCESS_REQUIRED',
        );
      }
    }

    expect(harness.grants.size).toBe(0);
  });

  it('Case 2b: rejects forged, expired, wrong-aud, wrong-iss, alg=none, and malformed Access JWTs', async () => {
    const harness = createTestLoginHarness(jwks);
    const now = Math.floor(Date.now() / 1000);

    const badTokens = [
      // Signed with untrusted RSA key claiming valid kid
      await signJwt(
        { alg: 'RS256', typ: 'JWT', kid: validKey.kid },
        {
          iss: DEFAULT_CF_ACCESS_ISSUER,
          aud: [DEFAULT_CF_ACCESS_AUD],
          sub: 'cf-user-owner-01',
          email: 'owner.fake@example.com',
          type: 'app',
          exp: now + 600,
        },
        rogueKey.privateKey,
      ),
      await buildValidAccessJwt({ exp: now - 120 }),
      await buildValidAccessJwt({ aud: ['wrong-audience-id'] }),
      await buildValidAccessJwt({ iss: 'https://evil.example.com' }),
      `${jsonToBase64Url({ alg: 'none', typ: 'JWT', kid: validKey.kid })}.${jsonToBase64Url({
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-user-owner-01',
        email: 'owner.fake@example.com',
        exp: now + 600,
      })}.`,
      'not-a-jwt',
    ];

    for (const token of badTokens) {
      const req = new Request(
        'https://kuawjxyzmbdnrrzbadob.supabase.co/functions/v1/employee-login',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': harness.nextIpHeader(),
            'cf-access-jwt-assertion': token,
          },
          body: JSON.stringify({
            employeeCode: 'QLFAKE01',
            password: FAKE_PASSWORDS['qlfake01@auth.meehoasg.com'],
            portal: 'manager',
          }),
        },
      );
      const res = await harness.invokeLogin(req);
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('MANAGER_ACCESS_REQUIRED');
    }

    expect(harness.grants.size).toBe(0);
  });

  it('Case 2c: manager Worker proxy rejects missing/forged Access JWT before calling Supabase', async () => {
    let upstreamCalled = false;
    const workerEnv = {
      SUPABASE_URL: 'https://kuawjxyzmbdnrrzbadob.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_only',
      CF_ACCESS_ISSUER: DEFAULT_CF_ACCESS_ISSUER,
      CF_ACCESS_AUD: DEFAULT_CF_ACCESS_AUD,
    };

    const unauthReq = new Request('https://meehoa-time-staging.meehoasg.workers.dev/api/manager-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeCode: 'QLFAKE01',
        password: FAKE_PASSWORDS['qlfake01@auth.meehoasg.com'],
      }),
    });
    const unauthRes = await handleManagerPortalRequest(unauthReq, workerEnv, {
      jwksOverride: jwks,
      fetchImpl: async () => {
        upstreamCalled = true;
        return new Response('{}', { status: 200 });
      },
    });
    expect(unauthRes.status).toBe(403);
    expect(await unauthRes.json()).toEqual({ error: 'MANAGER_ACCESS_REQUIRED' });
    expect(upstreamCalled).toBe(false);

    const forgedJwt = await signJwt(
      { alg: 'RS256', typ: 'JWT', kid: validKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'attacker',
        email: 'attacker@example.com',
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      rogueKey.privateKey,
    );
    const forgedReq = new Request(
      'https://meehoa-time-staging.meehoasg.workers.dev/api/manager-login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-access-jwt-assertion': forgedJwt,
        },
        body: JSON.stringify({
          employeeCode: 'QLFAKE01',
          password: FAKE_PASSWORDS['qlfake01@auth.meehoasg.com'],
        }),
      },
    );
    const forgedRes = await handleManagerPortalRequest(forgedReq, workerEnv, {
      jwksOverride: jwks,
      fetchImpl: async () => {
        upstreamCalled = true;
        return new Response('{}', { status: 200 });
      },
    });
    expect(forgedRes.status).toBe(403);
    expect(await forgedRes.json()).toEqual({ error: 'MANAGER_ACCESS_REQUIRED' });
    expect(upstreamCalled).toBe(false);
  });

  it('Case 2d: admin-staff rejects direct-auth, revoked, expired-grant, and ended-Supabase-session tokens', async () => {
    const sessionWithoutGrant = crypto.randomUUID();
    const directAuthBearer = `Bearer ${makeFakeSupabaseJwt(FAKE_PROFILES.QLFAKE01.id, sessionWithoutGrant)}`;

    const missingResult = await verifyManagerGrantForSession(
      directAuthBearer,
      { id: FAKE_PROFILES.QLFAKE01.id, role: 'owner', active: true },
      async () => null,
      async () => true,
    );
    expect(missingResult).toEqual({ ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' });

    const revokedResult = await verifyManagerGrantForSession(
      directAuthBearer,
      { id: FAKE_PROFILES.QLFAKE01.id, role: 'owner', active: true },
      async () => ({
        session_id: sessionWithoutGrant,
        user_id: FAKE_PROFILES.QLFAKE01.id,
        cf_access_exp: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: new Date().toISOString(),
      }),
      async () => true,
    );
    expect(revokedResult).toEqual({ ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' });

    const expiredResult = await verifyManagerGrantForSession(
      directAuthBearer,
      { id: FAKE_PROFILES.QLFAKE01.id, role: 'owner', active: true },
      async () => ({
        session_id: sessionWithoutGrant,
        user_id: FAKE_PROFILES.QLFAKE01.id,
        cf_access_exp: new Date(Date.now() - 10_000).toISOString(),
        revoked_at: null,
      }),
      async () => true,
    );
    expect(expiredResult).toEqual({ ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' });

    const endedSessionResult = await verifyManagerGrantForSession(
      directAuthBearer,
      { id: FAKE_PROFILES.QLFAKE01.id, role: 'owner', active: true },
      async () => ({
        session_id: sessionWithoutGrant,
        user_id: FAKE_PROFILES.QLFAKE01.id,
        cf_access_exp: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: null,
      }),
      async () => false,
    );
    expect(endedSessionResult).toEqual({ ok: false, status: 403, error: 'MANAGER_ACCESS_REQUIRED' });

    const activeSessionResult = await verifyManagerGrantForSession(
      directAuthBearer,
      { id: FAKE_PROFILES.QLFAKE01.id, role: 'owner', active: true },
      async () => ({
        session_id: sessionWithoutGrant,
        user_id: FAKE_PROFILES.QLFAKE01.id,
        cf_access_exp: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: null,
      }),
      async () => true,
    );
    expect(activeSessionResult).toEqual({ ok: true, sessionId: sessionWithoutGrant });
  });

  it('Case 3: valid Cloudflare Access proof lets owner & admin log in via proxy and pass admin-staff grant check', async () => {
    const harness = createTestLoginHarness(jwks);
    const workerEnv = {
      SUPABASE_URL: 'https://kuawjxyzmbdnrrzbadob.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_only',
      CF_ACCESS_ISSUER: DEFAULT_CF_ACCESS_ISSUER,
      CF_ACCESS_AUD: DEFAULT_CF_ACCESS_AUD,
    };

    const accessJwt = await buildValidAccessJwt();

    // Test both header-based (edge injected) and cookie-based (browser same-origin fetch) assertion
    const authHeadersList: Array<Record<string, string>> = [
      { 'cf-access-jwt-assertion': accessJwt },
      { cookie: `CF_AppSession=dummy; CF_Authorization=${encodeURIComponent(accessJwt)}` },
    ];
    const managerCodes: Array<'QLFAKE01' | 'QLFAKEAD'> = ['QLFAKE01', 'QLFAKEAD'];

    for (let i = 0; i < managerCodes.length; i += 1) {
      const code = managerCodes[i];
      const profile = FAKE_PROFILES[code];
      const password = FAKE_PASSWORDS[profile.email ?? ''];

      const workerReq = new Request(
        'https://meehoa-time-staging.meehoasg.workers.dev/api/manager-login',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': harness.nextIpHeader(),
            ...authHeadersList[i],
          },
          body: JSON.stringify({ employeeCode: code, password }),
        },
      );

      const workerRes = await handleManagerPortalRequest(workerReq, workerEnv, {
        jwksOverride: jwks,
        fetchImpl: async (_url: string | URL | Request, init?: RequestInit) => {
          const upstreamReq = new Request(
            'https://kuawjxyzmbdnrrzbadob.supabase.co/functions/v1/employee-login',
            {
              method: init?.method ?? 'POST',
              headers: init?.headers,
              body: init?.body,
            },
          );
          return harness.invokeLogin(upstreamReq);
        },
      });

      expect(workerRes.status).toBe(200);
      const loginBody = (await workerRes.json()) as { access_token?: string; refresh_token?: string };
      expect(typeof loginBody.access_token).toBe('string');

      const sessionId = extractJwtSessionId(loginBody.access_token ?? '', profile.id);
      expect(sessionId).toBeTruthy();
      expect(harness.grants.has(sessionId ?? '')).toBe(true);

      const staffGuardResult = await verifyManagerGrantForSession(
        `Bearer ${loginBody.access_token}`,
        { id: profile.id, role: profile.role, active: true },
        async (sid, uid) => harness.getGrantRecord(sid, uid),
        async () => true,
      );
      expect(staffGuardResult).toEqual({ ok: true, sessionId });
    }
  });
});
