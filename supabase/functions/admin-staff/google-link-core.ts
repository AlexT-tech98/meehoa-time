export const GOOGLE_LINK_ACTIONS = new Set([
  'create_activation_link',
  'cancel_activation_link',
  'list_google_link_status',
  'approve_google_link',
  'reject_google_link',
  'unlink_google_for_rebind',
  'revoke_staff_access',
]);

export interface AdminGoogleActor {
  id: string;
  organization_id: string;
  role: 'owner' | 'admin' | 'employee';
  active: boolean;
}

export interface AdminGoogleTargetProfile {
  id: string;
  organization_id: string;
  employee_code: string | null;
  full_name: string | null;
  role: 'owner' | 'admin' | 'employee';
  active: boolean;
  google_sub: string | null;
  google_email: string | null;
  google_linked_at: string | null;
  approved_manager_email: string | null;
}

export interface ActivationLinkSummary {
  id: string;
  profile_id: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface PendingGoogleLinkRequest {
  id: string;
  organization_id: string;
  profile_id: string;
  activation_link_id: string;
  google_sub: string;
  google_email: string;
  google_name: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface GoogleIdentityHistoryEntry {
  id: string;
  organization_id: string;
  profile_id: string;
  action:
    | 'link_created'
    | 'link_cancelled'
    | 'link_claimed'
    | 'link_approved'
    | 'link_rejected'
    | 'google_unlinked'
    | 'staff_revoked';
  old_google_sub: string | null;
  new_google_sub: string | null;
  old_google_email: string | null;
  new_google_email: string | null;
  actor_id: string | null;
  reason: string | null;
  created_at: string;
}

export type AuthBanMutationResult = { ok: true } | { ok: false; error: string };

export type RevokeSessionsResult =
  | {
      ok: true;
      revokedSessions: number;
      revokedGrants: number;
      activeSessionsRemaining: number;
      activeGrantsRemaining: number;
    }
  | { ok: false; error: string };

export interface GoogleLinkActionDeps {
  sha256Hex: (value: string) => Promise<string>;
  employeePortalOrigin: string;
  findTargetProfile: (
    organizationId: string,
    profileId: string,
  ) => Promise<AdminGoogleTargetProfile | null>;
  listLinkStatusForOrg: (organizationId: string) => Promise<{
    pendingRequests: PendingGoogleLinkRequest[];
    activeLinks: ActivationLinkSummary[];
    histories: GoogleIdentityHistoryEntry[];
  }>;
  createActivationLinkAtomic: (input: {
    organizationId: string;
    actorId: string;
    profileId: string;
    tokenHash: string;
    expiresAtIso: string;
    expiresInHours: number;
    nowIso: string;
  }) => Promise<
    | { ok: true; linkId: string; profileId: string; employeeCode: string | null }
    | { ok: false; error: string; status: number }
  >;
  cancelActivationLinksAtomic: (input: {
    organizationId: string;
    actorId: string;
    profileId: string;
    nowIso: string;
  }) => Promise<
    | { ok: true; profileId: string; cancelledCount: number }
    | { ok: false; error: string; status: number }
  >;
  approveGoogleLinkAtomic: (input: {
    organizationId: string;
    actorId: string;
    requestId: string;
    note: string | null;
    nowIso: string;
  }) => Promise<
    | {
        ok: true;
        requestId: string;
        profile: AdminGoogleTargetProfile;
        alreadyApproved?: boolean;
      }
    | { ok: false; error: string; status: number }
  >;
  rejectGoogleLinkAtomic: (input: {
    organizationId: string;
    actorId: string;
    requestId: string;
    note: string | null;
    nowIso: string;
  }) => Promise<
    | { ok: true; requestId: string }
    | { ok: false; error: string; status: number }
  >;
  unlinkGoogleIdentityAtomic: (input: {
    organizationId: string;
    actorId: string;
    profileId: string;
    reason: string | null;
    nowIso: string;
  }) => Promise<
    | { ok: true; profile: AdminGoogleTargetProfile }
    | { ok: false; error: string; status: number }
  >;
  revokeStaffAccessAtomic: (input: {
    organizationId: string;
    actorId: string;
    profileId: string;
    reason: string | null;
    nowIso: string;
  }) => Promise<
    | { ok: true; profile: AdminGoogleTargetProfile }
    | { ok: false; error: string; status: number }
  >;
  banAuthUser: (userId: string) => Promise<AuthBanMutationResult>;
  unbanAuthUser: (userId: string) => Promise<AuthBanMutationResult>;
  revokeUserSessions: (userId: string) => Promise<RevokeSessionsResult>;
  generateRandomToken?: () => string;
  nowMs?: () => number;
}

export interface GoogleLinkActionResponse {
  status: number;
  body: Record<string, unknown>;
}

function defaultRandomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function enforceAuthBanAndSessionRevocation(
  userId: string,
  deps: GoogleLinkActionDeps,
): Promise<GoogleLinkActionResponse | null> {
  const banRes = await deps.banAuthUser(userId);
  if (!banRes.ok) {
    return {
      status: 503,
      body: {
        error: 'AUTH_BAN_FAILED',
        retryable: true,
        detail: banRes.error,
      },
    };
  }

  const revokeRes = await deps.revokeUserSessions(userId);
  if (
    !revokeRes.ok ||
    revokeRes.activeSessionsRemaining !== 0 ||
    revokeRes.activeGrantsRemaining !== 0
  ) {
    return {
      status: 503,
      body: {
        error: 'SESSION_REVOKE_FAILED',
        retryable: true,
        detail: revokeRes.ok ? 'ACTIVE_SESSIONS_REMAIN' : revokeRes.error,
      },
    };
  }

  return null;
}

export async function handleGoogleLinkAction(
  actor: AdminGoogleActor,
  body: Record<string, unknown>,
  deps: GoogleLinkActionDeps,
): Promise<GoogleLinkActionResponse> {
  if (!actor.active || !['owner', 'admin'].includes(actor.role)) {
    return { status: 403, body: { error: 'MANAGER_REQUIRED' } };
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (action === 'list_google_link_status') {
    const status = await deps.listLinkStatusForOrg(actor.organization_id);
    return { status: 200, body: status };
  }

  if (action === 'create_activation_link') {
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    if (!profileId) {
      return { status: 400, body: { error: 'PROFILE_ID_REQUIRED' } };
    }

    const requestedHours = Number(body.expiresInHours ?? 24);
    const expiresInHours = Number.isFinite(requestedHours)
      ? Math.min(72, Math.max(1, Math.round(requestedHours)))
      : 24;
    const expiresAtIso = new Date(nowMs + expiresInHours * 3600 * 1000).toISOString();

    const rawToken = (deps.generateRandomToken ?? defaultRandomToken)();
    const tokenHash = await deps.sha256Hex(rawToken);
    const created = await deps.createActivationLinkAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      profileId,
      tokenHash,
      expiresAtIso,
      expiresInHours,
      nowIso,
    });
    if (!created.ok) {
      return { status: created.status, body: { error: created.error } };
    }

    const baseOrigin = deps.employeePortalOrigin.trim().replace(/\/+$/, '');
    return {
      status: 200,
      body: {
        linkId: created.linkId,
        profileId: created.profileId,
        employeeCode: created.employeeCode,
        expiresAt: expiresAtIso,
        activationUrl: `${baseOrigin}/?activate=${encodeURIComponent(rawToken)}`,
      },
    };
  }

  if (action === 'cancel_activation_link') {
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    if (!profileId) {
      return { status: 400, body: { error: 'PROFILE_ID_REQUIRED' } };
    }

    const cancelled = await deps.cancelActivationLinksAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      profileId,
      nowIso,
    });
    if (!cancelled.ok) {
      return { status: cancelled.status, body: { error: cancelled.error } };
    }

    return {
      status: 200,
      body: { profileId: cancelled.profileId, cancelledCount: cancelled.cancelledCount },
    };
  }

  if (action === 'approve_google_link') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL' } };
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    if (!requestId) {
      return { status: 400, body: { error: 'REQUEST_ID_REQUIRED' } };
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    const approved = await deps.approveGoogleLinkAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      requestId,
      note,
      nowIso,
    });
    if (!approved.ok) {
      return { status: approved.status, body: { error: approved.error } };
    }

    const unbanRes = await deps.unbanAuthUser(approved.profile.id);
    if (!unbanRes.ok) {
      return {
        status: 503,
        body: {
          error: 'AUTH_UNBAN_FAILED',
          retryable: true,
          detail: unbanRes.error,
        },
      };
    }

    return {
      status: 200,
      body: {
        profile: approved.profile,
        requestId: approved.requestId,
        unbanVerified: true,
      },
    };
  }

  if (action === 'reject_google_link') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL' } };
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    if (!requestId) {
      return { status: 400, body: { error: 'REQUEST_ID_REQUIRED' } };
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    const rejected = await deps.rejectGoogleLinkAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      requestId,
      note,
      nowIso,
    });
    if (!rejected.ok) {
      return { status: rejected.status, body: { error: rejected.error } };
    }

    return { status: 200, body: { requestId: rejected.requestId, status: 'rejected' } };
  }

  if (action === 'unlink_google_for_rebind') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_REVOKE' } };
    }

    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    if (!profileId) {
      return { status: 400, body: { error: 'PROFILE_ID_REQUIRED' } };
    }

    const target = await deps.findTargetProfile(actor.organization_id, profileId);
    if (!target) {
      return { status: 404, body: { error: 'EMPLOYEE_NOT_FOUND' } };
    }
    if (target.id === actor.id || target.role === 'owner') {
      return { status: 400, body: { error: 'CANNOT_UNLINK_OWNER' } };
    }

    const authFailure = await enforceAuthBanAndSessionRevocation(target.id, deps);
    if (authFailure) {
      return authFailure;
    }

    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Chủ tiệm gỡ Gmail cũ để liên kết tài khoản Google mới';

    const unlinked = await deps.unlinkGoogleIdentityAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      profileId: target.id,
      reason,
      nowIso,
    });
    if (!unlinked.ok) {
      return {
        status: unlinked.status,
        body: { error: unlinked.error, retryable: unlinked.status >= 500 },
      };
    }

    return {
      status: 200,
      body: { profile: unlinked.profile, revocationVerified: true },
    };
  }

  if (action === 'revoke_staff_access') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_REVOKE' } };
    }

    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    if (!profileId) {
      return { status: 400, body: { error: 'PROFILE_ID_REQUIRED' } };
    }

    const target = await deps.findTargetProfile(actor.organization_id, profileId);
    if (!target) {
      return { status: 404, body: { error: 'EMPLOYEE_NOT_FOUND' } };
    }
    if (target.id === actor.id) {
      return { status: 400, body: { error: 'CANNOT_REVOKE_SELF' } };
    }
    if (target.role === 'owner') {
      return { status: 403, body: { error: 'CANNOT_REVOKE_OWNER' } };
    }

    const authFailure = await enforceAuthBanAndSessionRevocation(target.id, deps);
    if (authFailure) {
      return authFailure;
    }

    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Chủ tiệm thu hồi quyền truy cập nhân sự';

    const revoked = await deps.revokeStaffAccessAtomic({
      organizationId: actor.organization_id,
      actorId: actor.id,
      profileId: target.id,
      reason,
      nowIso,
    });
    if (!revoked.ok) {
      return {
        status: revoked.status,
        body: { error: revoked.error, retryable: revoked.status >= 500 },
      };
    }

    return {
      status: 200,
      body: { profile: revoked.profile, revocationVerified: true },
    };
  }

  return { status: 400, body: { error: 'UNKNOWN_ACTION' } };
}
