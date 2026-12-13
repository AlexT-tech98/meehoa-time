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
  detectInAppBrowser,
  extractAndStripActivationToken,
  setPendingActivationToken,
} from '../lib/google-oauth';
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

const VALID_TEST_NONCE = 'nonce-valid-1234567890abcdef';
const EMPLOYEE_REDIRECT_URI = 'https://chamcong.meehoasg.com/';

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

  it('verifies Google ID tokens strictly via RS256 JWKS, mandatory nonce, and rejects unverified emails or wrong claims', async () => {
    const now = 1_780_000_000;
    const basePayload = {
      iss: 'https://accounts.google.com',
      aud: GOOGLE_CLIENT_ID,
      sub: 'google-sub-1001',
      email: 'NhanVien.Test@Gmail.com',
      email_verified: true,
      name: 'Nhan Vien Test',
      nonce: VALID_TEST_NONCE,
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
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
      { nowSeconds: now, jwksOverride: googleJwks },
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.identity.sub).toBe('google-sub-1001');
      expect(okRes.identity.email).toBe('nhanvien.test@gmail.com');
    }

    // Mandatory expectedNonce check
    const emptyExpectedNonceRes = await verifyGoogleIdToken(
      validJwt,
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: '   ' },
      { nowSeconds: now, jwksOverride: googleJwks },
    );
    expect(emptyExpectedNonceRes).toEqual({ ok: false, reason: 'GOOGLE_NONCE_REQUIRED' });

    const missingPayloadNonceJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      { ...basePayload, nonce: undefined },
      googleKey.privateKey,
    );
    expect(
      await verifyGoogleIdToken(
        missingPayloadNonceJwt,
        { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_NONCE_MISMATCH' });

    const unverifiedJwt = await signRs256Jwt(
      { alg: 'RS256', kid: googleKey.kid },
      { ...basePayload, email_verified: false },
      googleKey.privateKey,
    );
    const unverifiedRes = await verifyGoogleIdToken(
      unverifiedJwt,
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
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
        { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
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
        { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_EXPIRED' });

    const wrongNonceRes = await verifyGoogleIdToken(
      validJwt,
      { clientId: GOOGLE_CLIENT_ID, expectedNonce: 'other-nonce-1234567890' },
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
        { clientId: GOOGLE_CLIENT_ID, expectedNonce: VALID_TEST_NONCE },
        { nowSeconds: now, jwksOverride: googleJwks },
      ),
    ).toEqual({ ok: false, reason: 'GOOGLE_TOKEN_INVALID_SIGNATURE' });
  });

  function createHarness(nowMs: number) {
    const ORG_ID = 'org-test-1';
    const OWNER_ID = '00000000-0000-4000-8000-000000000001';
    const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
    const EMP_ID = '00000000-0000-4000-8000-000000000003';
    const EMP2_ID = '00000000-0000-4000-8000-000000000004';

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
        approved_manager_email: 'owner_approved@gmail.com',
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

    const links: Array<ActivationLinkRecord & { token_hash: string; claimed_google_sub?: string | null }> = [];
    const requests: Array<PendingGoogleLinkRequest & GoogleLinkRequestRecord> = [];
    const histories: GoogleIdentityHistoryEntry[] = [];
    const audits: Array<{ action: string; metadata: Record<string, unknown> }> = [];
    const bannedUsers = new Set<string>([EMP_ID, EMP2_ID]);
    const activeSessions = new Set<string>();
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

    const controls = {
      failNextBan: false,
      failNextUnban: false,
      failNextRevoke: false,
      leaveRemainingSessionOnRevoke: false,
      failClaimConflictMidTx: false,
      exchangeCallCount: 0,
      naiveLookupIncludesWildcardRows: false,
    };

    const linkDeps: GoogleLinkActionDeps = {
      sha256Hex,
      employeePortalOrigin: 'https://chamcong.meehoasg.com',
      nowMs: () => nowMs,
      async findTargetProfile(orgId, profileId) {
        return profiles.find((p) => p.organization_id === orgId && p.id === profileId) ?? null;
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
      async createActivationLinkAtomic(input) {
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === input.profileId);
        if (!target) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', status: 404 };
        if (!target.active) return { ok: false, error: 'PROFILE_NOT_ACTIVE', status: 400 };
        if (target.role !== 'employee') return { ok: false, error: 'ACTIVATION_LINK_EMPLOYEE_ONLY', status: 403 };
        if (target.google_sub) return { ok: false, error: 'PROFILE_ALREADY_LINKED_UNLINK_FIRST', status: 409 };

        for (const l of links) {
          if (l.organization_id === input.organizationId && l.profile_id === target.id && l.status === 'active') {
            l.status = 'cancelled';
          }
        }
        for (const r of requests) {
          if (r.organization_id === input.organizationId && r.profile_id === target.id && r.status === 'pending') {
            r.status = 'cancelled';
          }
        }

        const linkId = `link-${links.length + 1}`;
        links.push({
          id: linkId,
          organization_id: input.organizationId,
          profile_id: target.id,
          token_hash: input.tokenHash,
          status: 'active',
          expires_at: input.expiresAtIso,
        });
        histories.unshift({
          id: `hist-${histories.length + 1}`,
          organization_id: input.organizationId,
          profile_id: target.id,
          action: 'link_created',
          old_google_sub: null,
          new_google_sub: null,
          old_google_email: null,
          new_google_email: null,
          actor_id: input.actorId,
          reason: `Tạo link kích hoạt hiệu lực ${input.expiresInHours} giờ`,
          created_at: input.nowIso,
        });
        audits.push({
          action: 'create_activation_link',
          metadata: { profileId: target.id, expiresAt: input.expiresAtIso },
        });
        return { ok: true, linkId, profileId: target.id, employeeCode: target.employee_code };
      },
      async cancelActivationLinksAtomic(input) {
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === input.profileId);
        if (!target) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', status: 404 };
        if (target.role !== 'employee') return { ok: false, error: 'ACTIVATION_LINK_EMPLOYEE_ONLY', status: 403 };

        let count = 0;
        for (const l of links) {
          if (l.organization_id === input.organizationId && l.profile_id === target.id && l.status === 'active') {
            l.status = 'cancelled';
            count += 1;
          }
        }
        for (const r of requests) {
          if (r.organization_id === input.organizationId && r.profile_id === target.id && r.status === 'pending') {
            r.status = 'cancelled';
          }
        }
        return { ok: true, profileId: target.id, cancelledCount: count };
      },
      async approveGoogleLinkAtomic(input) {
        const reqRow = requests.find((r) => r.organization_id === input.organizationId && r.id === input.requestId);
        if (!reqRow) return { ok: false, error: 'LINK_REQUEST_NOT_FOUND', status: 404 };
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === reqRow.profile_id);
        if (!target) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', status: 404 };

        if (
          reqRow.status === 'approved' &&
          target.active &&
          target.role === 'employee' &&
          target.google_sub === reqRow.google_sub
        ) {
          return { ok: true, requestId: reqRow.id, profile: { ...target }, alreadyApproved: true };
        }

        if (reqRow.status !== 'pending') return { ok: false, error: 'LINK_REQUEST_NOT_PENDING', status: 400 };
        if (!target.active) return { ok: false, error: 'PROFILE_NOT_ACTIVE', status: 400 };
        if (target.role !== 'employee') return { ok: false, error: 'ACTIVATION_LINK_EMPLOYEE_ONLY', status: 403 };
        if (target.google_sub) return { ok: false, error: 'PROFILE_ALREADY_LINKED_UNLINK_FIRST', status: 409 };
        if (profiles.some((p) => p.google_sub === reqRow.google_sub && p.id !== target.id)) {
          return { ok: false, error: 'GOOGLE_IDENTITY_ALREADY_BOUND', status: 409 };
        }

        target.google_sub = reqRow.google_sub;
        target.google_email = reqRow.google_email;
        target.google_linked_at = input.nowIso;
        reqRow.status = 'approved';
        reqRow.reviewed_by = input.actorId;
        reqRow.reviewed_at = input.nowIso;
        reqRow.review_note = input.note;

        histories.unshift({
          id: `hist-${histories.length + 1}`,
          organization_id: input.organizationId,
          profile_id: target.id,
          action: 'link_approved',
          old_google_sub: null,
          new_google_sub: reqRow.google_sub,
          old_google_email: null,
          new_google_email: reqRow.google_email,
          actor_id: input.actorId,
          reason: input.note,
          created_at: input.nowIso,
        });
        return { ok: true, requestId: reqRow.id, profile: { ...target }, alreadyApproved: false };
      },
      async rejectGoogleLinkAtomic(input) {
        const reqRow = requests.find((r) => r.organization_id === input.organizationId && r.id === input.requestId);
        if (!reqRow) return { ok: false, error: 'LINK_REQUEST_NOT_FOUND', status: 404 };
        if (reqRow.status !== 'pending') return { ok: false, error: 'LINK_REQUEST_NOT_PENDING', status: 400 };
        reqRow.status = 'rejected';
        reqRow.reviewed_by = input.actorId;
        reqRow.reviewed_at = input.nowIso;
        reqRow.review_note = input.note;
        return { ok: true, requestId: reqRow.id };
      },
      async unlinkGoogleIdentityAtomic(input) {
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === input.profileId);
        if (!target) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', status: 404 };
        if (target.id === input.actorId || target.role === 'owner') {
          return { ok: false, error: 'CANNOT_UNLINK_OWNER', status: 400 };
        }
        const oldSub = target.google_sub;
        const oldEmail = target.google_email;
        for (const l of links) {
          if (l.profile_id === target.id && l.status === 'active') l.status = 'cancelled';
        }
        for (const r of requests) {
          if (r.profile_id === target.id && r.status === 'pending') r.status = 'cancelled';
        }
        target.google_sub = null;
        target.google_email = null;
        target.google_linked_at = null;
        histories.unshift({
          id: `hist-${histories.length + 1}`,
          organization_id: input.organizationId,
          profile_id: target.id,
          action: 'google_unlinked',
          old_google_sub: oldSub,
          new_google_sub: null,
          old_google_email: oldEmail,
          new_google_email: null,
          actor_id: input.actorId,
          reason: input.reason,
          created_at: input.nowIso,
        });
        return { ok: true, profile: { ...target } };
      },
      async revokeStaffAccessAtomic(input) {
        const target = profiles.find((p) => p.organization_id === input.organizationId && p.id === input.profileId);
        if (!target) return { ok: false, error: 'EMPLOYEE_NOT_FOUND', status: 404 };
        if (target.id === input.actorId) return { ok: false, error: 'CANNOT_REVOKE_SELF', status: 400 };
        if (target.role === 'owner') return { ok: false, error: 'CANNOT_REVOKE_OWNER', status: 403 };
        const oldSub = target.google_sub;
        const oldEmail = target.google_email;
        for (const l of links) {
          if (l.profile_id === target.id && l.status === 'active') l.status = 'cancelled';
        }
        for (const r of requests) {
          if (r.profile_id === target.id && r.status === 'pending') r.status = 'cancelled';
        }
        target.google_sub = null;
        target.google_email = null;
        target.google_linked_at = null;
        target.approved_manager_email = null;
        target.active = false;
        histories.unshift({
          id: `hist-${histories.length + 1}`,
          organization_id: input.organizationId,
          profile_id: target.id,
          action: 'staff_revoked',
          old_google_sub: oldSub,
          new_google_sub: null,
          old_google_email: oldEmail,
          new_google_email: null,
          actor_id: input.actorId,
          reason: input.reason,
          created_at: input.nowIso,
        });
        return { ok: true, profile: { ...target } };
      },
      async banAuthUser(userId) {
        if (controls.failNextBan) {
          controls.failNextBan = false;
          return { ok: false, error: 'GOTRUE_BAN_TIMEOUT' };
        }
        bannedUsers.add(userId);
        return { ok: true };
      },
      async unbanAuthUser(userId) {
        if (controls.failNextUnban) {
          controls.failNextUnban = false;
          return { ok: false, error: 'GOTRUE_UNBAN_TIMEOUT' };
        }
        bannedUsers.delete(userId);
        return { ok: true };
      },
      async revokeUserSessions(userId) {
        if (controls.failNextRevoke) {
          controls.failNextRevoke = false;
          return { ok: false, error: 'REVOKE_RPC_500' };
        }
        let revokedCount = 0;
        for (const key of Array.from(activeSessions)) {
          if (key.startsWith(`${userId}:`)) {
            if (!controls.leaveRemainingSessionOnRevoke) {
              activeSessions.delete(key);
            }
            revokedCount += 1;
          }
        }
        const remaining = controls.leaveRemainingSessionOnRevoke ? 1 : 0;
        controls.leaveRemainingSessionOnRevoke = false;
        return {
          ok: true,
          revokedSessions: revokedCount,
          revokedGrants: 0,
          activeSessionsRemaining: remaining,
          activeGrantsRemaining: 0,
        };
      },
    };

    const googleCodeIdentities: Record<string, { sub: string; email: string; name: string }> = {
      'code-nv01': { sub: 'sub-nv01-real', email: 'linh.shop@gmail.com', name: 'Linh' },
      'code-nv01-new': { sub: 'sub-nv01-new', email: 'linh.new@gmail.com', name: 'Linh New' },
      'code-stranger': { sub: 'sub-stranger', email: 'stranger@gmail.com', name: 'Stranger' },
    };

    const makeAuthDeps = (overrideNowMs = nowMs): GoogleAuthDeps => ({
      sha256Hex,
      allowedRedirectUris: [EMPLOYEE_REDIRECT_URI],
      nowMs: () => overrideNowMs,
      async pruneExpiredRateLimits() {},
      async countRateLimits() {
        return { codeCount: 0, ipCount: 0 };
      },
      async recordRateLimitAttempt() {},
      async clearRateLimitAttempts() {},
      async exchangeAndVerifyGoogleIdentity({ code }) {
        controls.exchangeCallCount += 1;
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
      async findPendingRequestByActivationLinkId(linkId) {
        return (
          requests.find((r) => r.activation_link_id === linkId && r.status === 'pending') ?? null
        );
      },
      async claimActivationLink(input) {
        const l = links.find((x) => x.id === input.linkId);
        if (!l) return { ok: false, error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED', httpStatus: 400 };
        if (l.status === 'used' && l.claimed_google_sub === input.googleSub) {
          const existing = requests.find(
            (r) =>
              r.activation_link_id === l.id &&
              r.google_sub === input.googleSub &&
              r.status === 'pending',
          );
          if (existing) {
            return { ok: true, requestId: existing.id, alreadyClaimed: true };
          }
          return { ok: false, error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED', httpStatus: 400 };
        }
        if (l.status !== 'active') {
          return { ok: false, error: 'ACTIVATION_LINK_INVALID_OR_EXPIRED', httpStatus: 400 };
        }

        // Simulate transaction rollback on constraint conflict inside claim RPC
        if (controls.failClaimConflictMidTx) {
          controls.failClaimConflictMidTx = false;
          return { ok: false, error: 'GOOGLE_LINK_REQUEST_CONFLICT', httpStatus: 409 };
        }

        l.status = 'used';
        l.claimed_google_sub = input.googleSub;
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
        const sessId = `11111111-1111-4111-8111-${String(sessionSeq).padStart(12, '0')}`;
        activeSessions.add(`${userId}:${sessId}`);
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
        if (controls.naiveLookupIncludesWildcardRows) {
          controls.naiveLookupIncludesWildcardRows = false;
          // Simulates an ILIKE wildcard match returning an account whose stored email does not equal norm
          return profiles.filter((p) => p.id === OWNER_ID);
        }
        return profiles.filter(
          (p) =>
            p.active &&
            ['owner', 'admin'].includes(p.role) &&
            (p.approved_manager_email || '').trim().toLowerCase() === norm,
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

    return {
      OWNER_ID,
      ADMIN_ID,
      EMP_ID,
      EMP2_ID,
      profiles,
      links,
      requests,
      histories,
      audits,
      bannedUsers,
      activeSessions,
      grants,
      ownerActor,
      adminActor,
      controls,
      linkDeps,
      makeAuthDeps,
    };
  }

  it('enforces single-use hashed activation links, owner 1-time approval, 1-to-1 Google binding, manager Access exchange, and instant revocation', async () => {
    const nowMs = Date.UTC(2026, 11, 13, 10, 0, 0);
    const h = createHarness(nowMs);

    // 1. Employee activation link NEVER works for owner or admin
    const mgrLinkAttempt = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.OWNER_ID },
      h.linkDeps,
    );
    expect(mgrLinkAttempt.status).toBe(403);
    expect(mgrLinkAttempt.body.error).toBe('ACTIVATION_LINK_EMPLOYEE_ONLY');

    // 2. Issue link #1 then re-issue link #2 for NV01: raw token never stored in DB or audit logs
    const link1Res = await handleGoogleLinkAction(
      h.adminActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
    );
    expect(link1Res.status).toBe(200);
    const token1 = new URL(String(link1Res.body.activationUrl)).searchParams.get('activate')!;
    expect(token1.length).toBeGreaterThan(20);
    expect(JSON.stringify(h.links)).not.toContain(token1);
    expect(JSON.stringify(h.audits)).not.toContain(token1);

    const link2Res = await handleGoogleLinkAction(
      h.adminActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
    );
    expect(link2Res.status).toBe(200);
    const token2 = new URL(String(link2Res.body.activationUrl)).searchParams.get('activate')!;
    expect(h.links[0].status).toBe('cancelled');

    // 3. Cancelled token #1 is rejected
    const cancelledClaim = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token1,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(nowMs + 25 * 3600 * 1000),
    );
    expect(expiredClaim.status).toBe(400);

    // Re-issue active link #3 and claim cleanly -> pending with ZERO tokens
    const link3Res = await handleGoogleLinkAction(
      h.adminActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(claimOkRes.status).toBe(200);
    const claimBody = (await claimOkRes.json()) as Record<string, unknown>;
    expect(claimBody.status).toBe('PENDING_OWNER_APPROVAL');
    expect(claimBody.access_token).toBeUndefined();
    expect(claimBody.refresh_token).toBeUndefined();
    expect(claimBody.employee_code).toBeUndefined();

    // Reuse of claimed link #3 by a DIFFERENT Google identity fails
    const reuseRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token3,
          code: 'code-stranger',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(strangerLoginRes.status).toBe(403);
    expect(await strangerLoginRes.json()).toEqual({ error: 'GOOGLE_ACCOUNT_NOT_APPROVED' });

    // 6. Admin cannot approve; Owner approves 1 time -> exact profile.id bound & unbanned
    const adminApprove = await handleGoogleLinkAction(
      h.adminActor,
      { action: 'approve_google_link', requestId: String(claimBody.requestId) },
      h.linkDeps,
    );
    expect(adminApprove.status).toBe(403);
    expect(adminApprove.body.error).toBe('OWNER_REQUIRED_FOR_GOOGLE_APPROVAL');

    const ownerApprove = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'approve_google_link', requestId: String(claimBody.requestId) },
      h.linkDeps,
    );
    expect(ownerApprove.status).toBe(200);
    expect(ownerApprove.body.unbanVerified).toBe(true);
    expect(h.profiles.find((p) => p.id === h.EMP_ID)?.google_sub).toBe('sub-nv01-real');
    expect(h.bannedUsers.has(h.EMP_ID)).toBe(false);

    // Duplicate binding of same google_sub onto NV02 rejected
    const linkNv2 = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.EMP2_ID },
      h.linkDeps,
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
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
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
          portal: 'manager', // ignored server-side for employee role
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(approvedLoginRes.status).toBe(200);
    const empTokens = (await approvedLoginRes.json()) as { access_token: string };
    expect(extractJwtSessionId(empTokens.access_token, h.EMP_ID)).toBeTruthy();

    // 8. Manager portal /api/manager-google-session enforces CF Access JWT + exact approved_manager_email
    const nowSec = Math.floor(nowMs / 1000);
    const validAccessJwt = await signRs256Jwt(
      { alg: 'RS256', kid: cfKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-owner-sub',
        email: '  OWNER_APPROVED@GMAIL.COM ',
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
            h.makeAuthDeps(),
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
            h.makeAuthDeps(),
          )) as typeof fetch,
      },
    );
    expect(ownerMgrWorkerRes.status).toBe(200);
    const mgrTokens = (await ownerMgrWorkerRes.json()) as { access_token: string };
    expect(extractJwtSessionId(mgrTokens.access_token, h.OWNER_ID)).toBeTruthy();
    expect(h.grants).toHaveLength(1);
    expect(h.grants[0].cfAccessEmail).toBe('owner_approved@gmail.com');

    // 9. Gmail rebind preserves EMP_ID, revokes live sessions & blocks old Gmail; offboard revokes active=false
    const unlinkRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'unlink_google_for_rebind', profileId: h.EMP_ID, reason: 'Nhan vien doi Gmail' },
      h.linkDeps,
    );
    expect(unlinkRes.status).toBe(200);
    expect(unlinkRes.body.revocationVerified).toBe(true);
    expect(h.bannedUsers.has(h.EMP_ID)).toBe(true);
    expect(Array.from(h.activeSessions).some((s) => s.startsWith(`${h.EMP_ID}:`))).toBe(false);
    expect(h.profiles.find((p) => p.id === h.EMP_ID)?.active).toBe(true);

    const oldGmailAfterUnlink = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(oldGmailAfterUnlink.status).toBe(403);

    const revokeRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'revoke_staff_access', profileId: h.EMP2_ID, reason: 'Nghi lam' },
      h.linkDeps,
    );
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.revocationVerified).toBe(true);
    expect(h.profiles.find((p) => p.id === h.EMP2_ID)?.active).toBe(false);
    expect(h.bannedUsers.has(h.EMP2_ID)).toBe(true);
  });

  it('defensive check #1: propagates Auth ban/unban and session-revocation failures, allows safe retries, and refuses partial success', async () => {
    const nowMs = Date.UTC(2026, 11, 13, 11, 0, 0);
    const h = createHarness(nowMs);

    const linkRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
    );
    const token = new URL(String(linkRes.body.activationUrl)).searchParams.get('activate')!;

    const claimRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    const { requestId } = (await claimRes.json()) as { requestId: string };

    // Unban failure during approval -> returns 503 (never 200), user remains banned & blocked from login
    h.controls.failNextUnban = true;
    const failedApprove = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'approve_google_link', requestId },
      h.linkDeps,
    );
    expect(failedApprove.status).toBe(503);
    expect(failedApprove.body).toMatchObject({ error: 'AUTH_UNBAN_FAILED', retryable: true });
    expect(h.bannedUsers.has(h.EMP_ID)).toBe(true);

    const loginWhileUnbanFailed = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(loginWhileUnbanFailed.status).toBe(503);

    // Owner retries same requestId safely -> idempotent DB approval + unban succeeds cleanly
    const histCountBeforeRetry = h.histories.length;
    const retryApprove = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'approve_google_link', requestId },
      h.linkDeps,
    );
    expect(retryApprove.status).toBe(200);
    expect(retryApprove.body.unbanVerified).toBe(true);
    expect(h.histories.length).toBe(histCountBeforeRetry);
    expect(h.bannedUsers.has(h.EMP_ID)).toBe(false);

    // Employee signs in so an active session exists
    const loginRes = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(loginRes.status).toBe(200);
    expect(Array.from(h.activeSessions).some((s) => s.startsWith(`${h.EMP_ID}:`))).toBe(true);

    // Auth ban failure on unlink -> 503 AUTH_BAN_FAILED, profile stays linked for retry
    h.controls.failNextBan = true;
    const failedBanUnlink = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'unlink_google_for_rebind', profileId: h.EMP_ID },
      h.linkDeps,
    );
    expect(failedBanUnlink.status).toBe(503);
    expect(failedBanUnlink.body).toMatchObject({ error: 'AUTH_BAN_FAILED', retryable: true });
    expect(h.profiles.find((p) => p.id === h.EMP_ID)?.google_sub).toBe('sub-nv01-real');

    // Revoke failure (remaining active session) -> 503 SESSION_REVOKE_FAILED, profile NOT marked revoked prematurely
    h.controls.leaveRemainingSessionOnRevoke = true;
    const failedRevokeRemaining = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'revoke_staff_access', profileId: h.EMP_ID },
      h.linkDeps,
    );
    expect(failedRevokeRemaining.status).toBe(503);
    expect(failedRevokeRemaining.body).toMatchObject({
      error: 'SESSION_REVOKE_FAILED',
      retryable: true,
      detail: 'ACTIVE_SESSIONS_REMAIN',
    });
    expect(h.profiles.find((p) => p.id === h.EMP_ID)?.active).toBe(true);

    // RPC error on revokeUserSessions -> 503 SESSION_REVOKE_FAILED
    h.controls.failNextRevoke = true;
    const failedRevokeError = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'revoke_staff_access', profileId: h.EMP_ID },
      h.linkDeps,
    );
    expect(failedRevokeError.status).toBe(503);
    expect(failedRevokeError.body).toMatchObject({ error: 'SESSION_REVOKE_FAILED', retryable: true });

    // Clean retry -> ban, session revocation, and profile deactivation all verified
    const retryRevoke = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'revoke_staff_access', profileId: h.EMP_ID, reason: 'Thu hồi sau lỗi mạng' },
      h.linkDeps,
    );
    expect(retryRevoke.status).toBe(200);
    expect(retryRevoke.body.revocationVerified).toBe(true);
    expect(h.bannedUsers.has(h.EMP_ID)).toBe(true);
    expect(Array.from(h.activeSessions).some((s) => s.startsWith(`${h.EMP_ID}:`))).toBe(false);
    expect(h.profiles.find((p) => p.id === h.EMP_ID)?.active).toBe(false);
  });

  it('defensive check #2: keeps activation link intact on atomic claim conflict, handles idempotent same-sub retry & concurrent cancel/double-click', async () => {
    const nowMs = Date.UTC(2026, 11, 13, 12, 0, 0);
    const h = createHarness(nowMs);

    const linkRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
    );
    const token = new URL(String(linkRes.body.activationUrl)).searchParams.get('activate')!;

    // Simulate conflict mid-claim transaction -> atomic RPC rolls back so link stays active (NOT burned!)
    h.controls.failClaimConflictMidTx = true;
    const conflictedClaim = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(conflictedClaim.status).toBe(409);
    expect(h.links[0].status).toBe('active');
    expect(h.requests).toHaveLength(0);

    // Retry claim succeeds once
    const firstOk = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(firstOk.status).toBe(200);
    const firstBody = (await firstOk.json()) as { requestId: string };

    // Double-click / network-drop retry by the exact SAME google_sub returns idempotent pending response with 0 tokens
    const sameSubRetry = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(sameSubRetry.status).toBe(200);
    const retryBody = (await sameSubRetry.json()) as Record<string, unknown>;
    expect(retryBody.requestId).toBe(firstBody.requestId);
    expect(retryBody.access_token).toBeUndefined();
    expect(h.requests).toHaveLength(1);

    // Double-click approve returns idempotent 200 preserving original EMP_ID & zero duplicate history
    const approve1 = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'approve_google_link', requestId: firstBody.requestId },
      h.linkDeps,
    );
    expect(approve1.status).toBe(200);
    const histAfterFirstApprove = h.histories.length;

    const approve2 = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'approve_google_link', requestId: firstBody.requestId },
      h.linkDeps,
    );
    expect(approve2.status).toBe(200);
    expect((approve2.body.profile as { id: string }).id).toBe(h.EMP_ID);
    expect(h.histories.length).toBe(histAfterFirstApprove);

    // Concurrent cancel before claim blocks claim on NV02
    const nv2Link = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.EMP2_ID },
      h.linkDeps,
    );
    const nv2Token = new URL(String(nv2Link.body.activationUrl)).searchParams.get('activate')!;
    const cancelRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'cancel_activation_link', profileId: h.EMP2_ID },
      h.linkDeps,
    );
    expect(cancelRes.status).toBe(200);

    const claimAfterCancel = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: nv2Token,
          code: 'code-stranger',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: VALID_TEST_NONCE,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(claimAfterCancel.status).toBe(400);
  });

  it('defensive check #3: rejects ILIKE wildcard manager email collisions and enforces exact normalized equality', async () => {
    const nowMs = Date.UTC(2026, 11, 13, 13, 0, 0);
    const nowSec = Math.floor(nowMs / 1000);
    const h = createHarness(nowMs);

    // Underscore in owner_approved@gmail.com must NOT match ownerXapproved@gmail.com even if DB lookup leaked wildcard row
    const wildcardUnderScoreJwt = await signRs256Jwt(
      { alg: 'RS256', kid: cfKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-attacker-sub',
        email: 'ownerXapproved@gmail.com',
        type: 'app',
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      cfKey.privateKey,
    );

    h.controls.naiveLookupIncludesWildcardRows = true;
    const wildcardAttempt = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': wildcardUnderScoreJwt },
        body: JSON.stringify({ mode: 'manager_access_exchange' }),
      }),
      h.makeAuthDeps(),
    );
    expect(wildcardAttempt.status).toBe(403);
    expect(await wildcardAttempt.json()).toEqual({ error: 'MANAGER_PROFILE_NOT_APPROVED' });

    const percentAttemptJwt = await signRs256Jwt(
      { alg: 'RS256', kid: cfKey.kid },
      {
        iss: DEFAULT_CF_ACCESS_ISSUER,
        aud: [DEFAULT_CF_ACCESS_AUD],
        sub: 'cf-attacker-sub-2',
        email: '%@gmail.com',
        type: 'app',
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      cfKey.privateKey,
    );
    h.controls.naiveLookupIncludesWildcardRows = true;
    const percentAttempt = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': percentAttemptJwt },
        body: JSON.stringify({ mode: 'manager_access_exchange' }),
      }),
      h.makeAuthDeps(),
    );
    expect(percentAttempt.status).toBe(403);
    expect(await percentAttempt.json()).toEqual({ error: 'MANAGER_PROFILE_NOT_APPROVED' });
  });

  it('defensive check #4: rejects missing/short nonce and unlisted redirectUri before touching Google token exchange', async () => {
    const nowMs = Date.UTC(2026, 11, 13, 14, 0, 0);
    const h = createHarness(nowMs);

    const linkRes = await handleGoogleLinkAction(
      h.ownerActor,
      { action: 'create_activation_link', profileId: h.EMP_ID },
      h.linkDeps,
    );
    const token = new URL(String(linkRes.body.activationUrl)).searchParams.get('activate')!;

    // Missing nonce rejected on both modes
    const claimNoNonce = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'claim_activation',
          activationToken: token,
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(claimNoNonce.status).toBe(400);
    expect(await claimNoNonce.json()).toEqual({ error: 'GOOGLE_NONCE_REQUIRED' });

    const loginShortNonce = await processGoogleAuthRequest(
      new Request('https://example.supabase.co/functions/v1/google-auth', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'employee_google_login',
          code: 'code-nv01',
          codeVerifier: 'verifier',
          redirectUri: EMPLOYEE_REDIRECT_URI,
          nonce: 'short',
        }),
      }),
      h.makeAuthDeps(),
    );
    expect(loginShortNonce.status).toBe(400);
    expect(await loginShortNonce.json()).toEqual({ error: 'GOOGLE_NONCE_REQUIRED' });

    // Spoofed/unlisted redirectUri variants rejected without exchanging Google code
    for (const badRedirect of [
      'https://evil.example.com/',
      'https://chamcong.meehoasg.com/evil',
      'https://chamcong.meehoasg.com/?next=evil',
      'https://chamcong.meehoasg.com/#frag',
    ]) {
      const badRedirectRes = await processGoogleAuthRequest(
        new Request('https://example.supabase.co/functions/v1/google-auth', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'employee_google_login',
            code: 'code-nv01',
            codeVerifier: 'verifier',
            redirectUri: badRedirect,
            nonce: VALID_TEST_NONCE,
          }),
        }),
        h.makeAuthDeps(),
      );
      expect(badRedirectRes.status).toBe(400);
      expect(await badRedirectRes.json()).toEqual({ error: 'GOOGLE_REDIRECT_URI_NOT_ALLOWED' });
    }
    expect(h.controls.exchangeCallCount).toBe(0);
  });

  it('preserves ?activate= URL parameter inside iPhone messaging in-app WebViews and strips it in Safari/Chrome', () => {
    const zaloUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F90 Zalo/24.06.01';
    const messengerUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F90 [FBAN/MessengerForiOS;FBAV/460.0.0]';
    const iosGenericWebViewUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F90';
    const safariIosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const chromeIosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.108 Mobile/15E148 Safari/604.1';

    expect(detectInAppBrowser(zaloUa)).toEqual({ isInApp: true, appName: 'Zalo' });
    expect(detectInAppBrowser(messengerUa)).toEqual({
      isInApp: true,
      appName: 'Messenger / Facebook',
    });
    expect(detectInAppBrowser(iosGenericWebViewUa).isInApp).toBe(true);
    expect(detectInAppBrowser(safariIosUa)).toEqual({ isInApp: false, appName: null });
    expect(detectInAppBrowser(chromeIosUa)).toEqual({ isInApp: false, appName: null });

    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalDocument = (globalThis as Record<string, unknown>).document;
    const store = new Map<string, string>();
    const replaceCalls: string[] = [];

    try {
      (globalThis as Record<string, unknown>).document = { title: 'MEEHOA TIME' };
      (globalThis as Record<string, unknown>).window = {
        location: { href: 'https://chamcong.meehoasg.com/?activate=token-iphone-handoff-123' },
        sessionStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
        history: {
          replaceState: (_state: unknown, _title: string, url: string) => {
            replaceCalls.push(url);
          },
        },
      };

      // In Zalo WebView: URL must NOT be stripped so Open in Safari keeps ?activate= intact
      const inAppToken = extractAndStripActivationToken({ userAgent: zaloUa });
      expect(inAppToken).toBe('token-iphone-handoff-123');
      expect(replaceCalls).toHaveLength(0);

      // In Safari iOS: URL query token IS stripped via replaceState & retained in sessionStorage
      const safariToken = extractAndStripActivationToken({ userAgent: safariIosUa });
      expect(safariToken).toBe('token-iphone-handoff-123');
      expect(replaceCalls).toEqual(['/']);
      setPendingActivationToken(null);
    } finally {
      (globalThis as Record<string, unknown>).window = originalWindow;
      (globalThis as Record<string, unknown>).document = originalDocument;
    }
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
