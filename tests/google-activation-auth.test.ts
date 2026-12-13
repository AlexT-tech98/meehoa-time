import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  clearGoogleJwksCache,
  sha256Hex,
  verifyGoogleIdToken,
  type GoogleJsonWebKeySet,
} from '../supabase/functions/google-auth/google-oidc';
import {
  processGoogleAuthRequest,
  type ActivationLinkRecord,
  type GoogleAuthDeps,
  type GoogleAuthProfileRecord,
  type GoogleLinkRequestRecord,
  type ManagerAccessGrantInput,
} from '../supabase/functions/google-auth/google-auth-core';
import {
  handleGoogleLinkAction,
  type AdminGoogleActor,
  type AdminGoogleTargetProfile,
  type GoogleIdentityHistoryEntry,
  type GoogleLinkActionDeps,
  type PendingGoogleLinkRequest,
} from '../supabase/functions/admin-staff/google-link-core';
import { handleManagerPortalRequest } from '../workers/manager-portal/src/index.mjs';
import {
  approveGoogleLinkRequest,
  claimMockActivationWithGoogle,
  createStaffActivationLink,
  fetchGoogleLinkAdminState,
  fetchPayrollLines,
  fetchStaffProfiles,
  getSession,
  refreshPayrollPeriod,
  registerMockAdapter,
  revokeStaffAccess,
  signInManagerWithAccess,
  signInMockGoogleAccount,
  signOut,
  unlinkStaffGoogleIdentity,
  validateMockActivationTokenStatus,
} from '../lib/data-service';
import {
  createMockAdapter,
  getMockState,
  MOCK_EMP1_ID,
  MOCK_EMP2_ID,
  MOCK_OWNER_ID,
  resetMockState,
} from '../lib/mock-acceptance-store';

interface SigningMaterial {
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
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function toArrayBufferBytes(value: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

async function generateSigningKeyPair(kid: string): Promise<SigningMaterial> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKeyWithKid;
  return {
    kid,
    privateKey: pair.privateKey,
    publicJwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' },
  };
}

async function signRs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: CryptoKey,
): Promise<string> {
  const input = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    toArrayBufferBytes(input),
  );
  return `${input}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function makeFakeSupabaseJwt(userId: string, sessionId: string): string {
  return `${jsonToBase64Url({ alg: 'HS256', typ: 'JWT' })}.${jsonToBase64Url({
    sub: userId,
    session_id: sessionId,
    role: 'authenticated',
  })}.fake-sig`;
}

describe('Google OIDC, Activation Link & Protected Manager Exchange', () => {
  const GOOGLE_CLIENT_ID = '1234567890-meehoa-test.apps.googleusercontent.com';
  let googleKey: SigningMaterial;
  let cfKey: SigningMaterial;
  let googleJwks: GoogleJsonWebKeySet;
  let cfJwks: JsonWebKeySet;

  beforeAll(async () => {
    googleKey = await generateSigningKeyPair('google-kid-1');
    cfKey = await generateSigningKeyPair('cf-kid-1');
    googleJwks = { keys: [googleKey.publicJwk] };
    cfJwks = { keys: [cfKey.publicJwk] };
    clearGoogleJwksCache();
    clearCfAccessJwksCache();
  });

  it('verifies Google ID tokens strictly via RS256 JWKS and rejects unverified emails or wrong claims', async () => {
    const now = 1_780_000_000;
    const basePayload = {
      iss: 'https://accounts.google.com',
      aud: GOOGLE_CLIENT_ID,
      sub: 'google-sub-1001',
      email: 'NhanVien.Test@Gmail.com',
      email_verified: true,
      name: 'Nhan Vien Test',
      nonce: 'nonce-123',
      iat: now - 5,
      exp: now + 300,
    };

    const validJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid, typ: 'JWT' },
      basePayload,
      googleKey.privateKey,
    );
    const okRes = await verifyGoogleIdToken(
      validJwt,
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: 'nonce-123' },
      { nowSeconds: now, jwksOverride: googleJwks },
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.identity.sub).toBe('google-sub-1001');
      expect(okRes.identity.email).toBe('nhanvien.test@gmail.com');
    }

    const unverifiedJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      { ...basePayload, email_verified: false },
      googleKey.privateKey,
    );
    const unverifiedRes = await verifyGoogleIdToken(
      unverifiedJwt,
      { clientId: GOOGLE_CLIENT_ID },
      { nowSeconds: now, jwksOverride: googleJwks },
    );
    expect(unverifiedRes).toEqual({ ok: false, reason: 'GOOGLE_EMAIL_NOT_VERIFIED' });

    const wrongAudJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      { ...basePayload, aud: 'other-app.apps.googleusercontent.com' },
      googleKey.privateKey,
    );
    expect(
      await verifyGoogleIdToken(
        wrongAudJwt,
        { clientId: GOOGLE_CLIENT_ID },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_AUDIENCE_INVALID' });

    const expiredJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      { ...basePayload, exp: now - 120 },
      googleKey.privateKey,
    );
    expect(
      await verifyGoogleIdToken(
        expiredJwt,
        { clientId: GOOGLE_CLIENT_ID },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_EXPIRED' });

    const wrongNonceRes = await verifyGoogleIdToken(
      validJwt,
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: 'other-nonce' },
      { nowSeconds: now, jwksOverride: googleJwks },
    );
    expect(wrongNonceRes).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_NONCE_MISMATCH' });

    const otherKey = await generateSigningKeyPair(googleKey.kid);
    const forgedJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      basePayload,
      otherKey.privateKey,
    );
    expect(
      await verifyGoogleIdToken(
        forgedJwt,
        { clientId: GOOGLE_CLIENT_ID },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_INVALID_SIGNATURE' });
  });

  it('enforces single-use hashed activation links, owner 1-time approval, 1-to-1 Google binding, manager Access exchange, and instant revocation', async () => {
    const ORG_ID = 'org-test-1';
    const OWNER_ID = '00000000-0000-4000-8000-000000000001';
    const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
    const EMP_ID = '00000000-0000-4000-8000-000000000003';
    const EMP2_ID = '00000000-0000-4000-8000-000000000004';
    const nowMs = Date.UTC(2026, 11, 13, 10, 0, 0);

    const profiles: Array<AdminGoogleTargetProfile & GoogleAuthProfileRecord> = [
      {
        id: OWNER_ID,
        organization_id: ORG_ID,
        employee_code: 'QL01',
        full_name: 'Chu Tiem',
        role: 'owner',
        active: true,
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: 'owner.approved@gmail.com',
      },
      {
        id: ADMIN_ID,
        organization_id: ORG_ID,
        employee_code: 'QLADMIN',
        full_name: 'Quan Ly Ca',
        role: 'admin',
        active: true,
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: 'admin.approved@gmail.com',
      },
      {
        id: EMP_ID,
        organization_id: ORG_ID,
        employee_code: 'NV01',
        full_name: 'Nguyen Thi Linh',
        role: 'employee',
        active: true,
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: null,
      },
      {
        id: EMP2_ID,
        organization_id: ORG_ID,
        employee_code: 'NV02',
        full_name: 'Tran Gia Huy',
        role: 'employee',
        active: true,
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: null,
      },
    ];

    const links: Array<ActivationLinkRecord & { token_hash: string }> = [];
    const requests: Array<PendingGoogleLinkRequest & GoogleLinkRequestRecord> = [];
    const histories: GoogleIdentityHistoryEntry[] = [];
    const audits: Array<{ action: string; metadata: Record<string, unknown> }> = [];
    const bannedUsers = new Set<string>([EMP_ID, EMP2_ID]);
    const revokedUsers: string[] = [];
    const grants: ManagerAccessGrantInput[] = [];
    let sessionSeq = 0;

    const ownerActor: AdminGoogleActor = {
      id: OWNER_ID,
      organization_id: ORG_ID,
      role: 'owner',
      active: true,
    };
    const adminActor: AdminGoogleActor = {
      id: ADMIN_ID,
      organization_id: ORG_ID,
      role: 'admin',
      active: true,
    };

    const linkDeps: GoogleLinkActionDeps = {
      sha256Hex,
      employeePortalOrigin: 'https://chamcong.meehoasg.com',
      nowMs: () => nowMs,
      async findTargetProfile(orgId, profileId) {
        return profiles.find((p) => p.organization_id === orgId && p.id === profileId) ?? null;
      },
      async findProfileIdByGoogleSub(sub) {
        return profiles.find((p) => p.google_sub === sub)?.id ?? null;
      },
      async cancelActiveLinksAndPendingRequests(orgId, profileId) {
        let count = 0;
        for (const l of links) {
          if (l.organization_id === orgId && l.profile_id === profileId && l.status === 'active') {
            l.status = 'cancelled';
            count += 1;
          }
        }
        for (const r of requests) {
          if (r.organization_id === orgId && r.profile_id === profileId && r.status === 'pending') {
            r.status = 'cancelled';
          }
        }
        return count;
      },
      async insertActivationLink(input) {
        const id = `link-${links.length + 1}`;
        links.push({
          id,
          organization_id: input.organizationId,
          profile_id: input.profileId,
          token_hash: input.tokenHash,
          status: 'active',
          expires_at: input.expiresAtIso,
        });
        return { id };
      },
      async listLinkStatusForOrg(orgId) {
        return {
          pendingRequests: requests.filter((r) => r.organization_id === orgId && r.status === 'pending'),
          activeLinks: links
            .filter((l) => l.organization_id === orgId && l.status === 'active')
            .map((l) => ({
              id: l.id,
              profile_id: l.profile_id,
              status: l.status,
              expires_at: l.expires_at,
              created_at: new Date(nowMs).toISOString(),
            })),
          histories: histories.filter((h) => h.organization_id === orgId),
        };
      },
      async findLinkRequestById(orgId, requestId) {
        return requests.find((r) => r.organization_id === orgId && r.id === requestId) ?? null;
      },
      async bindGoogleIdentityToProfile(input) {
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === input.profileId)!;
        target.google_sub = input.googleSub;
        target.google_email = input.googleEmail;
        target.google_linked_at = input.linkedAtIso;
        return target;
      },
      async markLinkRequestReviewed(input) {
        const r = requests.find((x) => x.organization_id === input.organizationId && x.id === input.requestId)!;
        r.status = input.status;
        r.reviewed_by = input.reviewedBy;
        r.reviewed_at = input.reviewedAtIso;
        r.review_note = input.reviewNote;
      },
      async clearGoogleIdentityOnProfile(orgId, profileId, options) {
        const target = profiles.find((p) => p.organization_id === orgId && p.id === profileId)!;
        target.google_sub = null;
        target.google_email = null;
        target.google_linked_at = null;
        if (options.deactivate) {
          target.active = false;
          target.approved_manager_email = null;
        }
        return target;
      },
      async banAuthUser(userId) {
        bannedUsers.add(userId);
      },
      async unbanAuthUser(userId) {
        bannedUsers.delete(userId);
      },
      async revokeUserSessions(userId) {
        revokedUsers.push(userId);
      },
      async appendGoogleHistory(input) {
        histories.unshift({
          id: `hist-${histories.length + 1}`,
          organization_id: input.organizationId,
          profile_id: input.profileId,
          action: input.action,
          old_google_sub: input.oldGoogleSub ?? null,
          new_google_sub: input.newGoogleSub ?? null,
          old_google_email: input.oldGoogleEmail ?? null,
          new_google_email: input.newGoogleEmail ?? null,
          actor_id: input.actorId,
          reason: input.reason ?? null,
          created_at: new Date(nowMs).toISOString(),
        });
      },
      async appendAuditLog(input) {
        audits.push({ action: input.action, metadata: input.metadata });
      },
    };

    // 1. Employee activation link NEVER works for owner or admin
    const mgrLinkAttempt = await handleGoogleLinkAction(
      ownerActor,
      { action: 'create_activation_link', profileId: OWNER_ID },
      linkDeps,
    );
    expect(mgrLinkAttempt.status).toBe(403);
    expect(mgrLinkAttempt.body.error).toBe('ACTIVATION_LINK_EMPLOYEE_ONLY');

    // 2. Issue link #1 then re-issue link #2 for NV01: raw token never stored in DB or audit logs
    const link1Res = await handleGoogleLinkAction(
      adminActor,
      { action: 'create_activation_link', profileId: EMP_ID },
      linkDeps,
    );
    expect(link1Res.status).toBe(200);
    const token1 = new URL(String(link1Res.body.activationUrl)).searchParams.get('activate')!;
    expect(token1.length).toBeGreaterThan(20);
    expect(JSON.stringify(links)).not.toContain(token1);
    expect(JSON.stringify(audits)).not.toContain(token1);

    const link2Res = await handleGoogleLinkAction(
      adminActor,
      { action: 'create_activation_link', profileId: EMP_ID },
      linkDeps,
    );
    expect(link2Res.status).toBe(200);
    const token2 = new URL(String(link2Res.body.activationUrl)).searchParams.get('activate')!;
    expect(links[0].status).toBe('cancelled');

    const googleCodeIdentities: Record<string, { sub: string; email: string; name: string }> = {
      'code-nv01': { sub: 'sub-nv01-real', email: 'linh.shop@gmail.com', name: 'Linh' },
      'code-nv01-new': { sub: 'sub-nv01-new', email: 'linh.new@gmail.com', name: 'Linh New' },
      'code-stranger': { sub: 'sub-stranger', email: 'stranger@gmail.com', name: 'Stranger' },
    };

    const makeAuthDeps = (overrideNowMs = nowMs): GoogleAuthDeps => ({
      sha256Hex,
      nowMs: () => overrideNowMs,
      async pruneExpiredRateLimits() {},
      async countRateLimits() {
        return { codeCount: 0, ipCount: 0 };
      },
      async recordRateLimitAttempt() {},
      async clearRateLimitAttempts() {},
      async exchangeAndVerifyGoogleIdentity({ code }) {
        const hit = googleCodeIdentities[code];
        if (!hit) return { ok: false, reason: 'GOOGLE_CODE_EXCHANGE_FAILED' };
        return { ok: true, identity: { ...hit, emailVerified: true } };
      },
      async findActivationLinkByHash(tokenHash) {
        return links.find((l) => l.token_hash === tokenHash) ?? null;
      },
      async markActivationLinkExpired(linkId) {
        const row = links.find((l) => l.id === linkId);
        if (row) row.status = 'expired';
      },
      async findProfileById(profileId) {
        return profiles.find((p) => p.id === profileId) ?? null;
      },
      async findProfilesByGoogleSub(sub) {
        return profiles.filter((p) => p.google_sub === sub);
      },
      async findPendingRequestByGoogleSub(sub) {
        return requests.find((r) => r.status === 'pending' && r.google_sub === sub) ?? null;
      },
      async findPendingRequestByProfileId(profileId) {
        return requests.find((r) => r.status === 'pending' && r.profile_id === profileId) ?? null;
      },
      async claimActivationLink(input) {
        const l = links.find((x) => x.id === input.linkId && x.status === 'active');
        if (!l) return { ok: false, error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' };
        l.status = 'used';
        const reqId = `req-${requests.length + 1}`;
        requests.push({
          id: reqId,
          organization_id: input.organizationId,
          profile_id: input.profileId,
          activation_link_id: input.linkId,
          google_sub: input.googleSub,
          google_email: input.googleEmail,
          google_name: input.googleName,
          status: 'pending',
          requested_at: input.claimedAtIso,
          reviewed_by: null,
          reviewed_at: null,
          review_note: null,
        });
        return { ok: true, requestId: reqId };
      },
      async syncProfileGoogleEmail(profileId, email) {
        const target = profiles.find((p) => p.id === profileId);
        if (target) target.google_email = email;
      },
      async issueSupabaseSession(userId) {
        if (bannedUsers.has(userId)) return null;
        sessionSeq += 1;
        const sessId = `11111111-1111-4111-8111-00000000000${sessionSeq}`;
        return {
          userId,
          accessToken: makeFakeSupabaseJwt(userId, sessId),
          refreshToken: `refresh-${sessId}`,
          expiresAt: 1_900_000_000,
        };
      },
      async verifyAccessJwt(token) {
        return verifyCloudflareAccessJwt(
          token,
          { issuer: DEFAULT_CF_ACCESS_ISSUER, audiences: [DEFAULT_CF_ACCESS_AUD] },
          { nowSeconds: Math.floor(overrideNowMs / 1000), jwksOverride: cfJwks },
        );
      },
      async findActiveManagersByApprovedEmail(email) {
        const norm = email.trim().toLowerCase();
        return profiles.filter(
          (p) =>
            p.active &&
            ['owner', 'admin'].includes(p.role) &&
            (p.approved_manager_email || '').toLowerCase() === norm,
        );
      },
      extractSessionId(accessToken, expectedUserId) {
        return extractJwtSessionId(accessToken, expectedUserId);
      },
      async recordManagerAccessGrant(grant) {
        grants.push(grant);
        return true;
      },
    });

    // 3. Cancelled token #1 is rejected
    const cancelledClaim = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token1,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(cancelledClaim.status).toBe(400);
    expect(await cancelledClaim.json()).toEqual({ error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' });

    // 4. Expired link #2 is rejected if time is past expiry
    const expiredClaim = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token2,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(nowMs + 25 * 3600 * 1000),
    );
    expect(expiredClaim.status).toBe(400);

    // Re-issue active link #3 and claim cleanly -> pending with ZERO tokens
    const link3Res = await handleGoogleLinkAction(
      adminActor,
      { action: 'create_activation_link', profileId: EMP_ID },
      linkDeps,
    );
    const token3 = new URL(String(link3Res.body.activationUrl)).searchParams.get('activate')!;

    const claimOkRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token3,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(claimOkRes.status).toBe(200);
    const claimBody = (await claimOkRes.json()) as Record<string, unknown>;
    expect(claimBody.status).toBe('PENDING_OWNER_APPROVAL');
    expect(claimBody.access_token).toBeUndefined();
    expect(claimBody.refresh_token).toBeUndefined();
    expect(claimBody.employee_code).toBeUndefined();

    // Reuse of claimed link #3 fails
    const reuseRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token3,
          code: 'code-stranger',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(reuseRes.status).toBe(400);

    // 5. While pending, login is blocked; stranger without link is blocked
    const pendingLoginRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(pendingLoginRes.status).toBe(403);
    expect(await pendingLoginRes.json()).toEqual({ error: 'GOOGLE_LINK_PENDING_APPROVAL' });

    const strangerLoginRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-stranger',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(strangerLoginRes.status).toBe(403);
    expect(await strangerLoginRes.json()).toEqual({ error: 'GOOGLE_ACCOUNT_NOT_APPROVED' });

    // 6. Admin cannot approve; Owner approves 1 time -> exact profile.id bound & unbanned
    const adminApprove = await handleGoogleLinkAction(
      adminActor,
      { action: 'approve_google_link', requestId: String(claimBody.requestId) },
      linkDeps,
    );
    expect(adminApprove.status).toBe(403);
    expect(adminApprove.body.error).toBe('OWNER_REQUIRED_FOR_GOOGLE_APPROVAL');

    const ownerApprove = await handleGoogleLinkAction(
      ownerActor,
      { action: 'approve_google_link', requestId: String(claimBody.requestId) },
      linkDeps,
    );
    expect(ownerApprove.status).toBe(200);
    expect(profiles.find((p) => p.id === EMP_ID)?.google_sub).toBe('sub-nv01-real');
    expect(bannedUsers.has(EMP_ID)).toBe(false);

    // Duplicate binding of same google_sub onto NV02 rejected
    const linkNv2 = await handleGoogleLinkAction(
      ownerActor,
      { action: 'create_activation_link', profileId: EMP2_ID },
      linkDeps,
    );
    const tokenNv2 = new URL(String(linkNv2.body.activationUrl)).searchParams.get('activate')!;
    const dupClaim = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: tokenNv2,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(dupClaim.status).toBe(409);
    expect(await dupClaim.json()).toEqual({ error: 'GOOGLE_IDENTITY_ALREADY_BOUND' });

    // 7. Post-approval employee login succeeds cleanly & binds to exact EMP_ID
    const approvedLoginRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
          portal: 'manager', // ignored server-side for employee role
        }),
      }),
      makeAuthDeps(),
    );
    expect(approvedLoginRes.status).toBe(200);
    const empTokens = (await approvedLoginRes.json()) as { access_token: string };
    expect(extractJwtSessionId(empTokens.access_token, EMP_ID)).toBeTruthy();

    // 8. Manager portal /api/manager-google-session enforces CF Access JWT + approved_manager_email
    const nowSec = Math.floor(nowMs / 1000);
    const validAccessJwt = await signRs256Jwt(
      { alg: 'RS256', kid: cfKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-owner-sub',
        email: 'owner.approved@gmail.com',
        type: 'app',
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      cfKey.privateKey,
    );
    const unapprovedAccessJwt = await signRs256Jwt(
      { alg: 'RS256', kid: cfKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-emp-sub',
        email: 'linh.shop@gmail.com',
        type: 'app',
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      cfKey.privateKey,
    );

    const workerEnv = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      CF_ACCESS_ISSUER: DEFAULT_CF_ACCESS_ISSUER,
      CF_ACCESS_AUD: DEFAULT_CF_ACCESS_AUD,
    };

    const missingAccessWorkerRes = await handleManagerPortalRequest(
      new Request('https://manager.example.com/api/manager-google-session', { method: 'POST' }),
      workerEnv,
      { jwksOverride: cfJwks, nowSeconds: nowSec },
    );
    expect(missingAccessWorkerRes.status).toBe(403);

    const empAsMgrWorkerRes = await handleManagerPortalRequest(
      new Request('https://manager.example.com/api/manager-google-session', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': unapprovedAccessJwt },
      }),
      workerEnv,
      {
        jwksOverride: cfJwks,
        nowSeconds: nowSec,
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) =>
          processGoogleAuthRequest(
            new Request('https://example.supabase.co/functions/v1/google-auth', {
              method: 'POST',
              headers: init?.headers,
              body: init?.body,
            }),
            makeAuthDeps(),
          )) as typeof fetch,
      },
    );
    expect(empAsMgrWorkerRes.status).toBe(403);
    expect(await empAsMgrWorkerRes.json()).toEqual({ error: 'MANAGER_PROFILE_NOT_APPROVED' });

    const ownerMgrWorkerRes = await handleManagerPortalRequest(
      new Request('https://manager.example.com/api/manager-google-session', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': validAccessJwt },
      }),
      workerEnv,
      {
        jwksOverride: cfJwks,
        nowSeconds: nowSec,
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) =>
          processGoogleAuthRequest(
            new Request('https://example.supabase.co/functions/v1/google-auth', {
              method: 'POST',
              headers: init?.headers,
              body: init?.body,
            }),
            makeAuthDeps(),
          )) as typeof fetch,
      },
    );
    expect(ownerMgrWorkerRes.status).toBe(200);
    const mgrTokens = (await ownerMgrWorkerRes.json()) as { access_token: string };
    expect(extractJwtSessionId(mgrTokens.access_token, OWNER_ID)).toBeTruthy();
    expect(grants).toHaveLength(1);
    expect(grants[0].cfAccessEmail).toBe('owner.approved@gmail.com');

    // 9. Gmail rebind preserves EMP_ID, revokes live sessions & blocks old Gmail; offboard revokes active=false
    const unlinkRes = await handleGoogleLinkAction(
      ownerActor,
      { action: 'unlink_google_for_rebind', profileId: EMP_ID, reason: 'Nhan vien doi Gmail' },
      linkDeps,
    );
    expect(unlinkRes.status).toBe(200);
    expect(revokedUsers).toContain(EMP_ID);
    expect(bannedUsers.has(EMP_ID)).toBe(true);
    expect(profiles.find((p) => p.id === EMP_ID)?.active).toBe(true);

    const oldGmailAfterUnlink = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: 'https://chamcong.meehoasg.com/',
        }),
      }),
      makeAuthDeps(),
    );
    expect(oldGmailAfterUnlink.status).toBe(403);

    const revokeRes = await handleGoogleLinkAction(
      ownerActor,
      { action: 'revoke_staff_access', profileId: EMP2_ID, reason: 'Nghi lam' },
      linkDeps,
    );
    expect(revokeRes.status).toBe(200);
    expect(profiles.find((p) => p.id === EMP2_ID)?.active).toBe(false);
    expect(revokedUsers).toContain(EMP2_ID);
  });
});

describe('Mock Store Google Activation Lifecycle & Data Isolation', () => {
  beforeEach(() => {
    registerMockAdapter(createMockAdapter());
    resetMockState();
  });

  it('keeps pending/stranger blocked, isolates employee payroll, preserves ID/data on bind & rebind, and enforces revocation', async () => {
    // 1. Validate mock token states
    expect((await validateMockActivationTokenStatus('mock-activate-nv02-valid')).valid).toBe(true);
    expect((await validateMockActivationTokenStatus('mock-activate-expired')).valid).toBe(false);
    expect((await validateMockActivationTokenStatus('mock-activate-cancelled')).valid).toBe(false);

    // 2. Stranger & unlinked NV02 cannot sign in before activation + approval; owner blocked from employee portal
    await expect(signInMockGoogleAccount('nguoi.la.mock@gmail.com', 'employee')).rejects.toThrow(
      'GOOGLE_ACCOUNT_NOT_APPROVED',
    );
    await expect(signInMockGoogleAccount('huy.nv02.mock@gmail.com', 'employee')).rejects.toThrow(
      'GOOGLE_ACCOUNT_NOT_APPROVED',
    );
    await expect(signInMockGoogleAccount('owner.meehoa.mock@gmail.com', 'employee')).rejects.toThrow(
      'MANAGER_PORTAL_REQUIRED',
    );

    // 3. NV01 already linked sees ONLY self and NEVER sees NV02 salary/payroll
    await signInManagerWithAccess();
    const period = await refreshPayrollPeriod();
    expect(period?.id).toBeTruthy();
    await signOut();

    await signInMockGoogleAccount('linh.nv01.mock@gmail.com', 'employee');
    const nv1Profiles = await fetchStaffProfiles();
    expect(nv1Profiles.map((p) => p.id)).toEqual([MOCK_EMP1_ID]);
    const nv1Payroll = await fetchPayrollLines(period!.id);
    expect(nv1Payroll.every((line) => line.employee_id === MOCK_EMP1_ID)).toBe(true);
    await signOut();

    // 4. NV02 claims valid activation link -> zero session, login blocked while pending
    const claim = await claimMockActivationWithGoogle(
      'mock-activate-nv02-valid',
      'huy.nv02.mock@gmail.com',
    );
    expect(claim).toEqual({
      status: 'PENDING_OWNER_APPROVAL',
      googleEmail: 'huy.nv02.mock@gmail.com',
    });
    expect(await getSession()).toBeNull();
    await expect(signInMockGoogleAccount('huy.nv02.mock@gmail.com', 'employee')).rejects.toThrow(
      'GOOGLE_LINK_PENDING_APPROVAL',
    );

    // 5. Owner signs in cleanly via Cloudflare Access mock & approves NV02
    await signInManagerWithAccess();
    const adminStateBefore = await fetchGoogleLinkAdminState();
    expect(adminStateBefore.pendingRequests).toHaveLength(1);
    const approvedProf = await approveGoogleLinkRequest(adminStateBefore.pendingRequests[0].id);
    expect(approvedProf.id).toBe(MOCK_EMP2_ID);
    await signOut();

    // 6. NV02 logs in via Google -> preserves exact MOCK_EMP2_ID, shifts, attendance events & payroll
    await signInMockGoogleAccount('huy.nv02.mock@gmail.com', 'employee');
    const nv2Session = await getSession();
    expect(nv2Session?.user.id).toBe(MOCK_EMP2_ID);
    const nv2Payroll = await fetchPayrollLines(period!.id);
    expect(nv2Payroll).toHaveLength(1);
    expect(nv2Payroll[0].employee_id).toBe(MOCK_EMP2_ID);
    expect(
      getMockState().attendanceEvents.filter((e) => e.employee_id === MOCK_EMP2_ID).length,
    ).toBeGreaterThanOrEqual(2);
    await signOut();

    // 7. Owner unlinks NV02, issues new link, NV02 rebinds to new Gmail -> old Gmail blocked, data kept
    await signInManagerWithAccess();
    await unlinkStaffGoogleIdentity(MOCK_EMP2_ID, 'Doi may moi');
    const reissued = await createStaffActivationLink(MOCK_EMP2_ID, 24);
    const newToken = new URL(reissued.activationUrl).searchParams.get('activate')!;
    await signOut();

    await expect(signInMockGoogleAccount('huy.nv02.mock@gmail.com', 'employee')).rejects.toThrow(
      'GOOGLE_ACCOUNT_NOT_APPROVED',
    );

    await claimMockActivationWithGoogle(newToken, 'huy.moi.mock@gmail.com');
    await signInManagerWithAccess();
    const pendingRebind = (await fetchGoogleLinkAdminState()).pendingRequests[0];
    await approveGoogleLinkRequest(pendingRebind.id);
    await signOut();

    await signInMockGoogleAccount('huy.moi.mock@gmail.com', 'employee');
    expect((await getSession())?.user.id).toBe(MOCK_EMP2_ID);
    await signOut();

    // 8. Owner revokes NV02 -> active=false, session/future login blocked
    await signInManagerWithAccess();
    const revokedProf = await revokeStaffAccess(MOCK_EMP2_ID, 'Nghi viec');
    expect(revokedProf.active).toBe(false);
    expect((await fetchGoogleLinkAdminState()).histories.length).toBeGreaterThanOrEqual(4);
    await signOut();

    await expect(signInMockGoogleAccount('huy.moi.mock@gmail.com', 'employee')).rejects.toThrow(
      'GOOGLE_ACCOUNT_NOT_APPROVED',
    );
    expect(getMockState().profiles.find((p) => p.id === MOCK_OWNER_ID)?.active).toBe(true);
  });
});
