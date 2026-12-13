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

export interface GoogleLinkActionDeps {
  sha256Hex: (value: string) => Promise<string>;
  employeePortalOrigin: string;
  findTargetProfile: (
    organizationId: string,
    profileId: string,
  ) => Promise<AdminGoogleTargetProfile | null>;
  findProfileIdByGoogleSub: (googleSub: string) => Promise<string | null>;
  cancelActiveLinksAndPendingRequests: (
    organizationId: string,
    profileId: string,
    cancelledBy: string,
    cancelledAtIso: string,
  ) => Promise<number>;
  insertActivationLink: (input: {
    organizationId: string;
    profileId: string;
    tokenHash: string;
    expiresAtIso: string;
    createdBy: string;
  }) => Promise<{ id: string }>;
  listLinkStatusForOrg: (organizationId: string) => Promise<{
    pendingRequests: PendingGoogleLinkRequest[];
    activeLinks: ActivationLinkSummary[];
    histories: GoogleIdentityHistoryEntry[];
  }>;
  findLinkRequestById: (
    organizationId: string,
    requestId: string,
  ) => Promise<PendingGoogleLinkRequest | null>;
  bindGoogleIdentityToProfile: (input: {
    organizationId: string;
    profileId: string;
    googleSub: string;
    googleEmail: string;
    linkedAtIso: string;
    linkedBy: string;
  }) => Promise<AdminGoogleTargetProfile>;
  markLinkRequestReviewed: (input: {
    organizationId: string;
    requestId: string;
    status: 'approved' | 'rejected';
    reviewedBy: string;
    reviewedAtIso: string;
    reviewNote: string | null;
  }) => Promise<void>;
  clearGoogleIdentityOnProfile: (
    organizationId: string,
    profileId: string,
    options: { deactivate: boolean },
  ) => Promise<AdminGoogleTargetProfile>;
  banAuthUser: (userId: string) => Promise<void>;
  unbanAuthUser: (userId: string) => Promise<void>;
  revokeUserSessions: (userId: string) => Promise<void>;
  appendGoogleHistory: (input: {
    organizationId: string;
    profileId: string;
    action: GoogleIdentityHistoryEntry['action'];
    oldGoogleSub?: string | null;
    newGoogleSub?: string | null;
    oldGoogleEmail?: string | null;
    newGoogleEmail?: string | null;
    actorId: string;
    reason?: string | null;
  }) => Promise<void>;
  appendAuditLog: (input: {
    organizationId: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata: Record<string, unknown>;
  }) => Promise<void>;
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

    const target = await deps.findTargetProfile(actor.organization_id, profileId);
    if (!target) {
      return { status: 404, body: { error: 'EMPLOYEE_NOT_FOUND' } };
    }
    if (!target.active) {
      return { status: 400, body: { error: 'PROFILE_NOT_ACTIVE' } };
    }
    if (target.role !== 'employee') {
      return { status: 403, body: { error: 'ACTIVATION_LINK_EMPLOYEE_ONLY' } };
    }
    if (target.google_sub) {
      return { status: 409, body: { error: 'PROFILE_ALREADY_LINKED_UNLINK_FIRST' } };
    }

    const requestedHours = Number(body.expiresInHours ?? 24);
    const expiresInHours = Number.isFinite(requestedHours)
      ? Math.min(72, Math.max(1, Math.round(requestedHours)))
      : 24;
    const expiresAtIso = new Date(nowMs + expiresInHours * 3600 * 1000).toISOString();

    await deps.cancelActiveLinksAndPendingRequests(
      actor.organization_id,
      target.id,
      actor.id,
      nowIso,
    );

    const rawToken = (deps.generateRandomToken ?? defaultRandomToken)();
    const tokenHash = await deps.sha256Hex(rawToken);
    const link = await deps.insertActivationLink({
      organizationId: actor.organization_id,
      profileId: target.id,
      tokenHash,
      expiresAtIso,
      createdBy: actor.id,
    });

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: target.id,
      action: 'link_created',
      actorId: actor.id,
      reason: `Tạo link kích hoạt hiệu lực ${expiresInHours} giờ`,
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'create_activation_link',
      entityType: 'staff_activation_links',
      entityId: link.id,
      metadata: {
        profileId: target.id,
        employeeCode: target.employee_code,
        expiresAt: expiresAtIso,
      },
    });

    const baseOrigin = deps.employeePortalOrigin.trim().replace(/\/+$/, '');
    return {
      status: 200,
      body: {
        linkId: link.id,
        profileId: target.id,
        employeeCode: target.employee_code,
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

    const target = await deps.findTargetProfile(actor.organization_id, profileId);
    if (!target) {
      return { status: 404, body: { error: 'EMPLOYEE_NOT_FOUND' } };
    }
    if (target.role !== 'employee') {
      return { status: 403, body: { error: 'ACTIVATION_LINK_EMPLOYEE_ONLY' } };
    }

    const cancelledCount = await deps.cancelActiveLinksAndPendingRequests(
      actor.organization_id,
      target.id,
      actor.id,
      nowIso,
    );

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: target.id,
      action: 'link_cancelled',
      actorId: actor.id,
      reason: 'Quản lý hủy link kích hoạt đang mở',
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'cancel_activation_link',
      entityType: 'profiles',
      entityId: target.id,
      metadata: { employeeCode: target.employee_code, cancelledCount },
    });

    return { status: 200, body: { profileId: target.id, cancelledCount } };
  }

  if (action === 'approve_google_link') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL' } };
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    if (!requestId) {
      return { status: 400, body: { error: 'REQUEST_ID_REQUIRED' } };
    }

    const reqRow = await deps.findLinkRequestById(actor.organization_id, requestId);
    if (!reqRow) {
      return { status: 404, body: { error: 'LINK_REQUEST_NOT_FOUND' } };
    }
    if (reqRow.status !== 'pending') {
      return { status: 400, body: { error: 'LINK_REQUEST_NOT_PENDING' } };
    }

    const target = await deps.findTargetProfile(actor.organization_id, reqRow.profile_id);
    if (!target) {
      return { status: 404, body: { error: 'EMPLOYEE_NOT_FOUND' } };
    }
    if (!target.active) {
      return { status: 400, body: { error: 'PROFILE_NOT_ACTIVE' } };
    }
    if (target.role !== 'employee') {
      return { status: 403, body: { error: 'ACTIVATION_LINK_EMPLOYEE_ONLY' } };
    }
    if (target.google_sub) {
      return { status: 409, body: { error: 'PROFILE_ALREADY_LINKED_UNLINK_FIRST' } };
    }

    const existingOwnerId = await deps.findProfileIdByGoogleSub(reqRow.google_sub);
    if (existingOwnerId) {
      return { status: 409, body: { error: 'GOOGLE_IDENTITY_ALREADY_BOUND' } };
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    const updatedProfile = await deps.bindGoogleIdentityToProfile({
      organizationId: actor.organization_id,
      profileId: target.id,
      googleSub: reqRow.google_sub,
      googleEmail: reqRow.google_email,
      linkedAtIso: nowIso,
      linkedBy: actor.id,
    });
    await deps.unbanAuthUser(target.id);
    await deps.markLinkRequestReviewed({
      organizationId: actor.organization_id,
      requestId: reqRow.id,
      status: 'approved',
      reviewedBy: actor.id,
      reviewedAtIso: nowIso,
      reviewNote: note,
    });

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: target.id,
      action: 'link_approved',
      newGoogleSub: reqRow.google_sub,
      newGoogleEmail: reqRow.google_email,
      actorId: actor.id,
      reason: note || 'Chủ tiệm xác nhận liên kết Google 1 lần',
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'approve_google_link',
      entityType: 'profiles',
      entityId: target.id,
      metadata: {
        requestId: reqRow.id,
        employeeCode: target.employee_code,
        googleEmail: reqRow.google_email,
      },
    });

    return { status: 200, body: { profile: updatedProfile, requestId: reqRow.id } };
  }

  if (action === 'reject_google_link') {
    if (actor.role !== 'owner') {
      return { status: 403, body: { error: 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL' } };
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    if (!requestId) {
      return { status: 400, body: { error: 'REQUEST_ID_REQUIRED' } };
    }

    const reqRow = await deps.findLinkRequestById(actor.organization_id, requestId);
    if (!reqRow) {
      return { status: 404, body: { error: 'LINK_REQUEST_NOT_FOUND' } };
    }
    if (reqRow.status !== 'pending') {
      return { status: 400, body: { error: 'LINK_REQUEST_NOT_PENDING' } };
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    await deps.markLinkRequestReviewed({
      organizationId: actor.organization_id,
      requestId: reqRow.id,
      status: 'rejected',
      reviewedBy: actor.id,
      reviewedAtIso: nowIso,
      reviewNote: note,
    });

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: reqRow.profile_id,
      action: 'link_rejected',
      newGoogleSub: reqRow.google_sub,
      newGoogleEmail: reqRow.google_email,
      actorId: actor.id,
      reason: note || 'Chủ tiệm từ chối yêu cầu liên kết Google',
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'reject_google_link',
      entityType: 'google_link_requests',
      entityId: reqRow.id,
      metadata: { profileId: reqRow.profile_id, googleEmail: reqRow.google_email },
    });

    return { status: 200, body: { requestId: reqRow.id, status: 'rejected' } };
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

    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Chủ tiệm gỡ Gmail cũ để liên kết tài khoản Google mới';

    await deps.cancelActiveLinksAndPendingRequests(
      actor.organization_id,
      target.id,
      actor.id,
      nowIso,
    );
    const updatedProfile = await deps.clearGoogleIdentityOnProfile(actor.organization_id, target.id, {
      deactivate: false,
    });
    await deps.banAuthUser(target.id);
    await deps.revokeUserSessions(target.id);

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: target.id,
      action: 'google_unlinked',
      oldGoogleSub: target.google_sub,
      oldGoogleEmail: target.google_email,
      actorId: actor.id,
      reason,
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'unlink_google_for_rebind',
      entityType: 'profiles',
      entityId: target.id,
      metadata: {
        employeeCode: target.employee_code,
        oldGoogleEmail: target.google_email,
        reason,
      },
    });

    return { status: 200, body: { profile: updatedProfile } };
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

    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Chủ tiệm thu hồi quyền truy cập nhân sự';

    await deps.cancelActiveLinksAndPendingRequests(
      actor.organization_id,
      target.id,
      actor.id,
      nowIso,
    );
    const updatedProfile = await deps.clearGoogleIdentityOnProfile(actor.organization_id, target.id, {
      deactivate: true,
    });
    await deps.banAuthUser(target.id);
    await deps.revokeUserSessions(target.id);

    await deps.appendGoogleHistory({
      organizationId: actor.organization_id,
      profileId: target.id,
      action: 'staff_revoked',
      oldGoogleSub: target.google_sub,
      oldGoogleEmail: target.google_email,
      actorId: actor.id,
      reason,
    });

    await deps.appendAuditLog({
      organizationId: actor.organization_id,
      actorId: actor.id,
      action: 'revoke_staff_access',
      entityType: 'profiles',
      entityId: target.id,
      metadata: {
        employeeCode: target.employee_code,
        oldGoogleEmail: target.google_email,
        reason,
      },
    });

    return { status: 200, body: { profile: updatedProfile } };
  }

  return { status: 400, body: { error: 'UNKNOWN_ACTION' } };
}
