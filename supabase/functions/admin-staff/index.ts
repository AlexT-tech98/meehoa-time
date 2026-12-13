import { createClient } from 'npm:@supabase/supabase-js@2.116.0';
import { sha256Hex } from '../google-auth/google-oidc.ts';
import { verifyManagerGrantForSession, type ManagerGrantRecord } from './access-guard.ts';
import {
  GOOGLE_LINK_ACTIONS,
  handleGoogleLinkAction,
  type ActivationLinkSummary,
  type AdminGoogleActor,
  type AdminGoogleTargetProfile,
  type GoogleIdentityHistoryEntry,
  type PendingGoogleLinkRequest,
} from './google-link-core.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Role = 'admin' | 'employee';
type PayrollType = 'hourly' | 'monthly';

type StaffInput = {
  employeeCode: string;
  fullName: string;
  role: Role;
  payrollType: PayrollType;
  hourlyRate: number;
  monthlySalary: number;
  effectiveDate: string;
  phone?: string;
  password?: string;
  authMode?: 'google_activation' | 'legacy_password';
  approvedManagerEmail?: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function getDefaultKey(name: 'SUPABASE_PUBLISHABLE_KEYS' | 'SUPABASE_SECRET_KEYS') {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    const candidate = parsed.default || Object.values(parsed)[0] || null;
    if (!candidate) return null;
    const resolved = Deno.env.get(candidate);
    if (resolved) return resolved;
    if (candidate.startsWith('sb_') || candidate.split('.').length === 3) return candidate;
    return null;
  } catch {
    return null;
  }
}

function normalizeEmployeeCode(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function randomChar(charset: string): string {
  const bytes = new Uint8Array(1);
  crypto.getRandomValues(bytes);
  return charset[bytes[0] % charset.length];
}

function generatePassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const tail = Array.from({ length: 7 }, () => randomChar(all)).join('');
  return `Meehoa@${randomChar(upper)}${randomChar(lower)}${randomChar(digits)}${tail}`;
}

const COMMON_WEAK_PASSWORDS = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'qwerty',
  'qwerty123',
  'admin123',
  'meehoa123',
  'meehoasg',
]);

function validateCustomPassword(password: string, employeeCode: string, role: Role) {
  const minLength = role === 'admin' ? 12 : 10;
  const lowered = password.toLowerCase();
  if (
    password.length < minLength ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password) ||
    COMMON_WEAK_PASSWORDS.has(lowered) ||
    (employeeCode.length >= 2 && lowered.includes(employeeCode.toLowerCase()))
  ) {
    throw new Error('WEAK_OR_COMPROMISED_PASSWORD');
  }
}

function resolveEmployeePortalOrigin(): string {
  const configured = Deno.env.get('EMPLOYEE_PORTAL_ORIGIN')?.trim();
  return configured ? configured.replace(/\/+$/, '') : 'https://chamcong.meehoasg.com';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const publishableKey =
    getDefaultKey('SUPABASE_PUBLISHABLE_KEYS') || Deno.env.get('SUPABASE_ANON_KEY');
  const secretKey =
    getDefaultKey('SUPABASE_SECRET_KEYS') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = req.headers.get('Authorization');

  if (!supabaseUrl || !publishableKey || !secretKey || !authorization) {
    return json({ error: 'SERVER_AUTH_CONFIGURATION_MISSING' }, 500);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'UNAUTHENTICATED' }, 401);

  const { data: actor, error: actorError } = await admin
    .from('profiles')
    .select('id, organization_id, role, active')
    .eq('id', userData.user.id)
    .single();
  if (actorError || !actor || !actor.active) return json({ error: 'PROFILE_NOT_ACTIVE' }, 403);
  if (!['owner', 'admin'].includes(actor.role)) return json({ error: 'MANAGER_REQUIRED' }, 403);
  const activeActor: AdminGoogleActor = actor as AdminGoogleActor;

  const accessCheck = await verifyManagerGrantForSession(
    authorization,
    activeActor,
    async (sessionId, userId) => {
      const { data: grant, error: grantError } = await admin
        .from('manager_access_grants')
        .select('session_id, user_id, cf_access_exp, revoked_at')
        .eq('session_id', sessionId)
        .eq('user_id', userId)
        .maybeSingle();
      if (grantError || !grant) return null;
      return grant as ManagerGrantRecord;
    },
    async (sessionId, userId) => {
      const { data: isActive, error: sessionErr } = await admin.rpc(
        'verify_manager_access_session',
        { p_session_id: sessionId, p_user_id: userId },
      );
      return !sessionErr && isActive === true;
    },
  );
  if (!accessCheck.ok) {
    return json({ error: accessCheck.error }, accessCheck.status);
  }

  const { data: location } = await admin
    .from('locations')
    .select('id')
    .eq('organization_id', activeActor.organization_id)
    .eq('active', true)
    .limit(1)
    .maybeSingle();

  async function createOne(staff: StaffInput) {
    const employeeCode = normalizeEmployeeCode(staff.employeeCode || '');
    if (!employeeCode || !staff.fullName?.trim()) throw new Error('INVALID_EMPLOYEE_DATA');
    if (!['admin', 'employee'].includes(staff.role)) throw new Error('INVALID_ROLE');
    if (staff.role === 'admin' && activeActor.role !== 'owner') {
      throw new Error('OWNER_REQUIRED_TO_CREATE_ADMIN');
    }
    if (!['hourly', 'monthly'].includes(staff.payrollType)) throw new Error('INVALID_PAYROLL_TYPE');

    const { data: existing } = await admin
      .from('profiles')
      .select('id')
      .eq('organization_id', activeActor.organization_id)
      .eq('employee_code', employeeCode)
      .maybeSingle();
    if (existing) throw new Error('EMPLOYEE_CODE_ALREADY_EXISTS');

    const approvedManagerEmail =
      staff.role === 'admin' && staff.approvedManagerEmail?.trim()
        ? staff.approvedManagerEmail.trim().toLowerCase()
        : null;
    if (approvedManagerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approvedManagerEmail)) {
      throw new Error('INVALID_MANAGER_EMAIL');
    }

    const customPassword = staff.password?.trim();
    const usePasswordlessActivation =
      staff.authMode === 'google_activation' ||
      (!customPassword && staff.authMode !== 'legacy_password');

    if (customPassword) {
      validateCustomPassword(customPassword, employeeCode, staff.role);
    }

    const email = usePasswordlessActivation
      ? `unbound-${crypto.randomUUID()}@auth.meehoasg.com`
      : `${employeeCode.toLowerCase()}@auth.meehoasg.com`;
    const initialPassword = customPassword || generatePassword();

    const { data: createdUser, error: createUserError } = await admin.auth.admin.createUser({
      email,
      password: initialPassword,
      email_confirm: true,
      ban_duration: staff.role === 'employee' && usePasswordlessActivation ? '876000h' : 'none',
      app_metadata: {
        organization_id: activeActor.organization_id,
        employee_code: employeeCode,
        role: staff.role,
      },
      user_metadata: { full_name: staff.fullName.trim() },
    });
    if (createUserError || !createdUser.user) {
      throw new Error(createUserError?.message || 'AUTH_USER_CREATE_FAILED');
    }

    const profilePayload = {
      id: createdUser.user.id,
      organization_id: activeActor.organization_id,
      employee_code: employeeCode,
      full_name: staff.fullName.trim(),
      email,
      phone: staff.phone?.trim() || null,
      role: staff.role,
      active: true,
      payroll_type: staff.payrollType,
      hourly_rate: staff.payrollType === 'hourly' ? Number(staff.hourlyRate || 0) : 0,
      monthly_salary: staff.payrollType === 'monthly' ? Number(staff.monthlySalary || 0) : 0,
      effective_date: staff.effectiveDate || new Date().toISOString().slice(0, 10),
      location_id: location?.id || null,
      approved_manager_email: approvedManagerEmail,
    };

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .insert(profilePayload)
      .select('*')
      .single();

    if (profileError || !profile) {
      await admin.auth.admin.deleteUser(createdUser.user.id);
      throw new Error(profileError?.message || 'PROFILE_CREATE_FAILED');
    }

    await admin.from('wage_histories').insert({
      organization_id: activeActor.organization_id,
      employee_id: profile.id,
      payroll_type: profile.payroll_type,
      hourly_rate: profile.hourly_rate,
      monthly_salary: profile.monthly_salary,
      effective_date: profile.effective_date,
      note: 'Khởi tạo tài khoản nhân viên',
      created_by: activeActor.id,
    });

    await admin.from('audit_logs').insert({
      organization_id: activeActor.organization_id,
      actor_id: activeActor.id,
      action: 'provision_staff',
      entity_type: 'profiles',
      entity_id: profile.id,
      metadata: {
        employee_code: employeeCode,
        role: staff.role,
        auth_mode: usePasswordlessActivation ? 'google_activation' : 'legacy_password',
      },
    });

    return {
      profile,
      employeeCode,
      temporaryPassword: usePasswordlessActivation ? '' : initialPassword,
    };
  }

  async function callGoogleLinkRpc<T extends Record<string, unknown>>(
    fnName: string,
    params: Record<string, unknown>,
    fallbackError: string,
  ): Promise<({ ok: true } & T) | { ok: false; error: string; status: number }> {
    const { data, error } = await admin.rpc(fnName, params);
    if (error || !data || typeof data !== 'object') {
      return { ok: false, error: error?.message || fallbackError, status: 500 };
    }
    const payload = data as { ok?: boolean; error?: string; http_status?: number } & T;
    if (!payload.ok) {
      return {
        ok: false,
        error: payload.error || fallbackError,
        status: typeof payload.http_status === 'number' ? payload.http_status : 400,
      };
    }
    return { ...payload, ok: true };
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (GOOGLE_LINK_ACTIONS.has(action)) {
      const result = await handleGoogleLinkAction(activeActor, body, {
        sha256Hex,
        employeePortalOrigin: resolveEmployeePortalOrigin(),

        async findTargetProfile(organizationId, profileId) {
          const { data, error } = await admin
            .from('profiles')
            .select(
              'id, organization_id, employee_code, full_name, role, active, google_sub, google_email, google_linked_at, approved_manager_email',
            )
            .eq('organization_id', organizationId)
            .eq('id', profileId)
            .maybeSingle();
          if (error) {
            throw new Error(error.message || 'TARGET_PROFILE_LOOKUP_FAILED');
          }
          if (!data) return null;
          return data as AdminGoogleTargetProfile;
        },

        async listLinkStatusForOrg(organizationId) {
          const [reqRes, linkRes, histRes] = await Promise.all([
            admin
              .from('google_link_requests')
              .select('*')
              .eq('organization_id', organizationId)
              .eq('status', 'pending')
              .order('requested_at', { ascending: false }),
            admin
              .from('staff_activation_links')
              .select('id, profile_id, status, expires_at, created_at')
              .eq('organization_id', organizationId)
              .eq('status', 'active')
              .order('created_at', { ascending: false }),
            admin
              .from('google_identity_histories')
              .select('*')
              .eq('organization_id', organizationId)
              .order('created_at', { ascending: false })
              .limit(50),
          ]);
          if (reqRes.error || linkRes.error || histRes.error) {
            throw new Error(
              reqRes.error?.message ||
                linkRes.error?.message ||
                histRes.error?.message ||
                'LINK_STATUS_LOAD_FAILED',
            );
          }
          return {
            pendingRequests: (reqRes.data ?? []) as PendingGoogleLinkRequest[],
            activeLinks: (linkRes.data ?? []) as ActivationLinkSummary[],
            histories: (histRes.data ?? []) as GoogleIdentityHistoryEntry[],
          };
        },

        async createActivationLinkAtomic(input) {
          const res = await callGoogleLinkRpc<{
            link_id: string;
            profile_id: string;
            employee_code: string | null;
          }>(
            'create_staff_activation_link',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_profile_id: input.profileId,
              p_token_hash: input.tokenHash,
              p_expires_at: input.expiresAtIso,
              p_expires_in_hours: input.expiresInHours,
              p_now: input.nowIso,
            },
            'ACTIVATION_LINK_CREATE_FAILED',
          );
          if (!res.ok) return res;
          return {
            ok: true,
            linkId: res.link_id,
            profileId: res.profile_id,
            employeeCode: res.employee_code ?? null,
          };
        },

        async cancelActivationLinksAtomic(input) {
          const res = await callGoogleLinkRpc<{
            profile_id: string;
            cancelled_count: number;
          }>(
            'cancel_staff_activation_links',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_profile_id: input.profileId,
              p_now: input.nowIso,
            },
            'ACTIVATION_LINK_CANCEL_FAILED',
          );
          if (!res.ok) return res;
          return {
            ok: true,
            profileId: res.profile_id,
            cancelledCount: Number(res.cancelled_count ?? 0),
          };
        },

        async approveGoogleLinkAtomic(input) {
          const res = await callGoogleLinkRpc<{
            request_id: string;
            profile: AdminGoogleTargetProfile;
            already_approved?: boolean;
          }>(
            'approve_staff_google_link',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_request_id: input.requestId,
              p_note: input.note,
              p_now: input.nowIso,
            },
            'GOOGLE_BIND_FAILED',
          );
          if (!res.ok) return res;
          return {
            ok: true,
            requestId: res.request_id,
            profile: res.profile,
            alreadyApproved: Boolean(res.already_approved),
          };
        },

        async rejectGoogleLinkAtomic(input) {
          const res = await callGoogleLinkRpc<{ request_id: string }>(
            'reject_staff_google_link',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_request_id: input.requestId,
              p_note: input.note,
              p_now: input.nowIso,
            },
            'LINK_REQUEST_REJECT_FAILED',
          );
          if (!res.ok) return res;
          return { ok: true, requestId: res.request_id };
        },

        async unlinkGoogleIdentityAtomic(input) {
          const res = await callGoogleLinkRpc<{ profile: AdminGoogleTargetProfile }>(
            'unlink_staff_google_identity',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_profile_id: input.profileId,
              p_reason: input.reason,
              p_now: input.nowIso,
            },
            'GOOGLE_UNLINK_FAILED',
          );
          if (!res.ok) return res;
          return { ok: true, profile: res.profile };
        },

        async revokeStaffAccessAtomic(input) {
          const res = await callGoogleLinkRpc<{ profile: AdminGoogleTargetProfile }>(
            'revoke_staff_access_record',
            {
              p_organization_id: input.organizationId,
              p_actor_id: input.actorId,
              p_profile_id: input.profileId,
              p_reason: input.reason,
              p_now: input.nowIso,
            },
            'STAFF_REVOKE_FAILED',
          );
          if (!res.ok) return res;
          return { ok: true, profile: res.profile };
        },

        async banAuthUser(userId) {
          const { data, error } = await admin.auth.admin.updateUserById(userId, {
            ban_duration: '876000h',
          });
          if (error || !data?.user) {
            return { ok: false, error: error?.message || 'AUTH_BAN_UPDATE_FAILED' };
          }
          const bannedUntilMs = data.user.banned_until ? Date.parse(data.user.banned_until) : NaN;
          if (!Number.isFinite(bannedUntilMs) || bannedUntilMs <= Date.now()) {
            return { ok: false, error: 'AUTH_BAN_NOT_EFFECTIVE' };
          }
          return { ok: true };
        },

        async unbanAuthUser(userId) {
          const { data, error } = await admin.auth.admin.updateUserById(userId, {
            ban_duration: 'none',
          });
          if (error || !data?.user) {
            return { ok: false, error: error?.message || 'AUTH_UNBAN_UPDATE_FAILED' };
          }
          const bannedUntilMs = data.user.banned_until ? Date.parse(data.user.banned_until) : NaN;
          if (Number.isFinite(bannedUntilMs) && bannedUntilMs > Date.now()) {
            return { ok: false, error: 'AUTH_UNBAN_NOT_EFFECTIVE' };
          }
          return { ok: true };
        },

        async revokeUserSessions(userId) {
          const { data, error } = await admin.rpc('revoke_user_sessions', { p_user_id: userId });
          if (error || !data || typeof data !== 'object') {
            return { ok: false, error: error?.message || 'REVOKE_SESSIONS_RPC_FAILED' };
          }
          const res = data as {
            verified?: boolean;
            revoked_sessions?: number;
            revoked_grants?: number;
            active_sessions_remaining?: number;
            active_grants_remaining?: number;
          };
          const activeSessionsRemaining = Number(res.active_sessions_remaining ?? -1);
          const activeGrantsRemaining = Number(res.active_grants_remaining ?? -1);
          if (res.verified !== true || activeSessionsRemaining !== 0 || activeGrantsRemaining !== 0) {
            return { ok: false, error: 'ACTIVE_SESSIONS_REMAIN' };
          }
          return {
            ok: true,
            revokedSessions: Number(res.revoked_sessions ?? 0),
            revokedGrants: Number(res.revoked_grants ?? 0),
            activeSessionsRemaining,
            activeGrantsRemaining,
          };
        },
      });
      return json(result.body, result.status);
    }

    if (action === 'create') {
      return json(await createOne(body.staff as StaffInput));
    }

    if (action === 'bulk_create') {
      const staff = Array.isArray(body.staff) ? (body.staff as StaffInput[]).slice(0, 100) : [];
      if (staff.length === 0) return json({ error: 'EMPTY_STAFF_LIST' }, 400);
      const created: unknown[] = [];
      const failed: Array<{ employeeCode: string; error: string }> = [];
      for (const item of staff) {
        try {
          created.push(await createOne(item));
        } catch (error) {
          failed.push({
            employeeCode: normalizeEmployeeCode(item?.employeeCode || ''),
            error: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
          });
        }
      }
      return json({ created, failed });
    }

    if (action === 'reset_password') {
      const employeeCode = normalizeEmployeeCode(String(body.employeeCode ?? ''));
      const { data: profile, error: profileError } = await admin
        .from('profiles')
        .select('id, employee_code, role')
        .eq('organization_id', activeActor.organization_id)
        .eq('employee_code', employeeCode)
        .single();
      if (profileError || !profile) return json({ error: 'EMPLOYEE_NOT_FOUND' }, 404);
      if (['owner', 'admin'].includes(profile.role) && activeActor.role !== 'owner') {
        return json({ error: 'OWNER_REQUIRED_FOR_PRIVILEGED_RESET' }, 403);
      }

      const temporaryPassword = generatePassword();
      const { error: resetError } = await admin.auth.admin.updateUserById(profile.id, {
        password: temporaryPassword,
      });
      if (resetError) throw resetError;

      await admin.from('audit_logs').insert({
        organization_id: activeActor.organization_id,
        actor_id: activeActor.id,
        action: 'reset_staff_password',
        entity_type: 'profiles',
        entity_id: profile.id,
        metadata: { employee_code: employeeCode },
      });

      return json({ employeeCode, temporaryPassword });
    }

    return json({ error: 'UNKNOWN_ACTION' }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'INTERNAL_ERROR' }, 400);
  }
});
