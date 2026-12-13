/// <reference types="vite/client" />

import { supabase, hasSupabase } from './supabase';
import {
  buildGoogleOAuthAuthorizeUrl,
  computeCodeChallengeS256,
  consumeGoogleOAuthTransaction,
  currentOAuthRedirectUri,
  generateRandomUrlToken,
  saveGoogleOAuthTransaction,
  setPendingActivationToken,
} from './google-oauth';
import { selectAttendanceDashboard } from './time-engine';
import type { DbWageHistoryRow, MockAcceptanceAdapter } from './mock-acceptance-store';

export type { DbWageHistoryRow, MockAcceptanceAdapter };

export function isEmployeePortalMode(): boolean {
  return import.meta.env?.VITE_PORTAL_MODE === 'employee';
}

export interface DbProfile {
  id: string;
  organization_id: string;
  employee_code: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: 'owner' | 'admin' | 'employee';
  active: boolean;
  payroll_type: 'hourly' | 'monthly';
  hourly_rate: number | null;
  monthly_salary: number | null;
  effective_date: string | null;
  location_id: string | null;
  google_sub?: string | null;
  google_email?: string | null;
  google_linked_at?: string | null;
  approved_manager_email?: string | null;
}

export interface DbLocation {
  id: string;
  organization_id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  active: boolean;
}

export interface DbSettings {
  organization_id: string;
  grace_minutes: number;
  require_geofence: boolean;
  require_ot_approval: boolean;
  hold_incomplete_attendance: boolean;
  standard_monthly_days: number;
  standard_daily_hours: number;
  rounding_minutes: number;
  max_gps_accuracy_meters: number;
}

export interface DbShift {
  id: string;
  organization_id: string;
  employee_id: string;
  location_id: string | null;
  template_id?: string | null;
  starts_at: string;
  ends_at: string;
  break_minutes: number;
  note: string | null;
  status: 'scheduled' | 'in_progress' | 'completed' | 'exception' | 'approved' | 'cancelled';
  payable_start?: string | null;
  payable_end?: string | null;
  regular_minutes: number;
  overtime_minutes: number;
  pending_minutes: number;
  is_holiday?: boolean;
  source: string;
}

export interface DbAttendanceEvent {
  id: string;
  organization_id: string;
  employee_id: string;
  shift_id: string | null;
  event: 'check_in' | 'check_out';
  occurred_at: string;
  client_occurred_at: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;
  distance_meters: number | null;
  within_geofence: boolean | null;
  device_id: string | null;
  idempotency_key: string;
  user_agent: string | null;
  exception_note: string | null;
}

export interface DbPayrollPeriod {
  id: string;
  organization_id: string;
  starts_on: string;
  ends_on: string;
  status: 'draft' | 'review' | 'locked' | 'paid';
  locked_at?: string | null;
  locked_by?: string | null;
}

export interface DayMultiplierBreakdownEntry {
  work_date: string;
  minutes: number;
  multiplier: number;
  label: string | null;
  base_amount: number;
  extra_amount: number;
  total_amount: number;
}

export interface DbDayMultiplier {
  id: string;
  organization_id: string;
  work_date: string;
  multiplier: number;
  label: string | null;
  active: boolean;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbDayMultiplierHistory {
  id: string;
  organization_id: string;
  work_date: string;
  action: 'set' | 'update' | 'remove';
  old_multiplier: number | null;
  new_multiplier: number | null;
  old_label: string | null;
  new_label: string | null;
  note: string | null;
  changed_by: string | null;
  changed_at: string;
}

export interface DbPayrollLine {
  id: string;
  period_id: string;
  organization_id: string;
  employee_id: string;
  regular_minutes: number;
  overtime_minutes: number;
  holiday_minutes?: number;
  day_multiplier_minutes?: number;
  pending_minutes: number;
  base_amount: number;
  overtime_amount?: number;
  holiday_amount?: number;
  day_multiplier_amount?: number;
  day_multiplier_breakdown?: DayMultiplierBreakdownEntry[];
  adjustment_amount: number;
  pending_amount: number;
  gross_amount: number;
  confidence: 'ready' | 'pending';
  is_locked: boolean;
  snapshot_payroll_type?: 'hourly' | 'monthly' | null;
  snapshot_rate?: number | null;
  locked_at?: string | null;
}

export interface DbOvertimeRequest {
  id: string;
  organization_id: string;
  shift_id: string;
  employee_id: string;
  requested_minutes: number;
  approved_minutes: number | null;
  reason: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
}

export interface DbAttendanceDashboardShift extends DbShift {
  events: DbAttendanceEvent[];
  overtimeRequest: DbOvertimeRequest | null;
}

export interface DbAttendanceDashboard {
  todayVn: string;
  activeShift: DbAttendanceDashboardShift | null;
  completedTodayShifts: DbAttendanceDashboardShift[];
  nextShift: (DbAttendanceDashboardShift & { punchOpensAt: string }) | null;
}

export interface ApprovalItemData {
  id: string;
  explanationId?: string;
  shiftId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  category: 'missing_punch' | 'overtime';
  kind: 'exception' | 'overtime';
  exceptionKind?: string;
  typeLabel: string;
  sourceKind: 'auto_alert' | 'employee_explanation' | 'overtime_request';
  sourceLabel: string;
  dateStr: string;
  shiftStartsAt: string;
  shiftEndsAt: string;
  shiftTime: string;
  scheduledMinutes: number;
  currentRegularMinutes: number;
  currentOvertimeMinutes: number;
  currentPendingMinutes: number;
  actualCheckInAt: string | null;
  actualCheckOutAt: string | null;
  actualTimes: string;
  whatIsMissingOrRequested: string;
  hasExplanation: boolean;
  explanationMessage: string | null;
  proposedStart: string | null;
  proposedEnd: string | null;
  evidence: string;
  reason: string;
  requestedPayable: string;
  impactSummary: string;
  proposedMinutes?: number;
  approvedMinutes?: number | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
}

export interface ReviewApprovalOptions {
  approvedMinutes?: number;
  confirmedMinutes?: number;
  payableStart?: string | null;
  payableEnd?: string | null;
  reviewNote?: string | null;
}

export interface SwappableShiftItem {
  shift_id: string;
  employee_id: string;
  employee_code: string;
  employee_name: string;
  location_id: string | null;
  starts_at: string;
  ends_at: string;
  note: string | null;
  is_holiday: boolean;
}

export interface ShiftSwapEndpointSnapshot {
  employee_id: string;
  employee_code: string;
  full_name: string;
  shift_id: string;
  starts_at: string;
  ends_at: string;
}

export interface ShiftSwapScheduleSnapshot {
  requester: ShiftSwapEndpointSnapshot;
  target: ShiftSwapEndpointSnapshot;
}

export interface ShiftSwapRequestData {
  id: string;
  organization_id: string;
  requester_employee_id: string;
  target_employee_id: string;
  requester_shift_id: string;
  target_shift_id: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  note: string | null;
  response_note: string | null;
  before_schedule: ShiftSwapScheduleSnapshot;
  after_schedule: ShiftSwapScheduleSnapshot;
  created_at: string;
  responded_by: string | null;
  responded_at: string | null;
  executed_at: string | null;
}

export interface EmployeeExceptionItem {
  id: string;
  shiftId: string;
  kind: string;
  status: string;
  minutes: number | null;
  shiftStartsAt: string;
  shiftEndsAt: string;
  explanationStatus: string | null;
  explanationMessage: string | null;
}

export interface ProvisionStaffInput {
  employeeCode: string;
  fullName: string;
  role: 'admin' | 'employee';
  payrollType: 'hourly' | 'monthly';
  hourlyRate: number;
  monthlySalary: number;
  effectiveDate: string;
  phone?: string;
  password?: string;
  authMode?: 'google_activation' | 'legacy_password';
  approvedManagerEmail?: string;
}

export interface ProvisionStaffResult {
  profile: DbProfile;
  employeeCode: string;
  temporaryPassword?: string;
}

export interface GoogleAuthConfig {
  googleClientId: string | null;
  googleAuthEnabled: boolean;
}

export interface ActivationLinkIssueResult {
  linkId: string;
  profileId: string;
  employeeCode: string | null;
  expiresAt: string;
  activationUrl: string;
}

export interface ActiveActivationLinkItem {
  id: string;
  profile_id: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface PendingGoogleLinkItem {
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

export interface GoogleIdentityHistoryItem {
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

export interface GoogleLinkAdminState {
  pendingRequests: PendingGoogleLinkItem[];
  activeLinks: ActiveActivationLinkItem[];
  histories: GoogleIdentityHistoryItem[];
}

export interface MockGoogleTestAccount {
  id: string;
  label: string;
  email: string;
  sub: string;
  description: string;
  portalHint: 'employee' | 'manager';
}

export type GoogleOAuthCallbackResult =
  | { kind: 'logged_in'; data: unknown }
  | { kind: 'pending_approval'; googleEmail: string };

let injectedMockAdapter: MockAcceptanceAdapter | null = null;
let cachedDevAdapter: MockAcceptanceAdapter | null = null;

export function registerMockAdapter(adapter: MockAcceptanceAdapter | null): void {
  injectedMockAdapter = adapter;
}

export function isMockAcceptanceEnabled(): boolean {
  if (injectedMockAdapter) return true;
  if (import.meta.env.VITE_MOCK_ACCEPTANCE === '1') {
    return true;
  }
  return false;
}

async function getMockAdapter(): Promise<MockAcceptanceAdapter | null> {
  if (injectedMockAdapter) return injectedMockAdapter;
  if (import.meta.env.VITE_MOCK_ACCEPTANCE === '1') {
    if (!cachedDevAdapter) {
      const mod = await import('./mock-acceptance-store');
      cachedDevAdapter = mod.createMockAdapter();
    }
    return cachedDevAdapter;
  }
  return null;
}

function normalizeLoginId(loginId: string) {
  return loginId.trim().toLowerCase();
}

export function loginIdToEmail(loginId: string): string {
  const normalized = normalizeLoginId(loginId);
  if (normalized.includes('@')) return normalized;
  return `${normalized}@auth.meehoasg.com`;
}

export function monthBounds(date = new Date()): { startsOn: string; endsOn: string } {
  const y = date.getFullYear();
  const m = date.getMonth();
  const start = new Date(y, m, 1);
  const end = new Date(y, m + 1, 0);
  const localIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { startsOn: localIso(start), endsOn: localIso(end) };
}

const memoryPunchKeys = new Map<string, string>();

function punchStorageKey(employeeId: string, shiftId: string, event: 'check_in' | 'check_out') {
  return `meehoa_punch_key:${employeeId}:${shiftId}:${event}`;
}

export function getOrCreatePunchIdempotencyKey(
  employeeId: string,
  shiftId: string,
  event: 'check_in' | 'check_out',
): string {
  const k = punchStorageKey(employeeId, shiftId, event);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const existing = window.localStorage.getItem(k);
      if (existing) return existing;
    } catch {
      // ignore storage failure
    }
  }
  const mem = memoryPunchKeys.get(k);
  if (mem) return mem;

  const generated =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `punch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  memoryPunchKeys.set(k, generated);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(k, generated);
    } catch {
      // ignore storage failure
    }
  }
  return generated;
}

export function clearPunchIdempotencyKey(
  employeeId: string,
  shiftId: string,
  event: 'check_in' | 'check_out',
): void {
  const k = punchStorageKey(employeeId, shiftId, event);
  memoryPunchKeys.delete(k);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(k);
    } catch {
      // ignore storage failure
    }
  }
}

function isNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  let msg = '';
  if (err instanceof Error) {
    msg = err.message;
  } else if (typeof err === 'string') {
    msg = err;
  } else if (typeof err === 'object' && err !== null && 'message' in err) {
    const rawMsg = (err as { message?: unknown }).message;
    if (typeof rawMsg === 'string') msg = rawMsg;
  }
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|err_internet_disconnected/i.test(
    msg,
  );
}

// Auth helpers
export async function getSession() {
  const mock = await getMockAdapter();
  if (mock) return mock.getSession();
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) return null;
  return data.session;
}

export async function signIn(loginId: string, pass: string) {
  const mock = await getMockAdapter();
  if (mock) return mock.signIn(loginId, pass);
  if (!hasSupabase || !supabase) {
    throw new Error('Supabase chưa được cấu hình');
  }

  const identifier = loginId.trim();
  const employeePortalOnly = isEmployeePortalMode();
  if (employeePortalOnly) {
    if (identifier.includes('@')) {
      throw new Error('EMPLOYEE_CODE_REQUIRED');
    }

    const { data: loginData, error: loginError } = await supabase.functions.invoke('employee-login', {
      body: {
        employeeCode: identifier.toUpperCase(),
        password: pass,
        portal: 'employee',
      },
    });
    if (loginError || !loginData?.access_token || !loginData?.refresh_token) {
      const errCtx = (loginError as { context?: Response } | null)?.context;
      if (errCtx && typeof errCtx.clone === 'function') {
        const payload = (await errCtx
          .clone()
          .json()
          .catch(() => null)) as { error?: string } | null;
        if (payload?.error === 'TOO_MANY_ATTEMPTS' || errCtx.status === 429) {
          throw new Error('TOO_MANY_ATTEMPTS');
        }
        if (payload?.error === 'MANAGER_ACCESS_REQUIRED') {
          throw new Error('MANAGER_ACCESS_REQUIRED');
        }
        if (payload?.error === 'MANAGER_PORTAL_REQUIRED' || errCtx.status === 403) {
          throw new Error('MANAGER_PORTAL_REQUIRED');
        }
      }
      throw new Error('Invalid login credentials');
    }

    const { data, error } = await supabase.auth.setSession({
      access_token: loginData.access_token,
      refresh_token: loginData.refresh_token,
    });
    if (error) throw error;
    return data;
  }

  const loginRes = await fetch('/api/manager-login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      identifier.includes('@')
        ? { email: normalizeLoginId(identifier), password: pass }
        : { employeeCode: identifier.toUpperCase(), password: pass },
    ),
  });
  const loginPayload = (await loginRes.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
  } | null;

  if (!loginRes.ok || !loginPayload?.access_token || !loginPayload?.refresh_token) {
    if (loginPayload?.error === 'TOO_MANY_ATTEMPTS' || loginRes.status === 429) {
      throw new Error('TOO_MANY_ATTEMPTS');
    }
    if (loginPayload?.error === 'MANAGER_PORTAL_REQUIRED') {
      throw new Error('MANAGER_PORTAL_REQUIRED');
    }
    if (loginPayload?.error === 'MANAGER_ACCESS_REQUIRED' || loginRes.status === 403) {
      throw new Error('MANAGER_ACCESS_REQUIRED');
    }
    throw new Error('Invalid login credentials');
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: loginPayload.access_token,
    refresh_token: loginPayload.refresh_token,
  });
  if (error) throw error;
  return data;
}

export async function signInMockDemo(employeeCode: string) {
  const mock = await getMockAdapter();
  if (!mock) {
    throw new Error('MOCK_DISABLED');
  }
  return mock.signInDemo(employeeCode);
}

export async function signOut() {
  const mock = await getMockAdapter();
  if (mock) {
    mock.signOut();
    return;
  }
  if (!hasSupabase || !supabase) return;
  await supabase.auth.signOut();
}

async function extractInvokeErrorMessage(error: unknown, fallback: string): Promise<string> {
  const errCtx = (error as { context?: Response } | null)?.context;
  if (errCtx && typeof errCtx.clone === 'function') {
    const payload = (await errCtx
      .clone()
      .json()
      .catch(() => null)) as { error?: string } | null;
    if (payload?.error) return payload.error;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export async function fetchGoogleAuthConfig(): Promise<GoogleAuthConfig> {
  const mock = await getMockAdapter();
  if (mock) {
    return { googleClientId: 'mock-google-client-id', googleAuthEnabled: true };
  }
  if (!hasSupabase) {
    return { googleClientId: null, googleAuthEnabled: false };
  }
  const supabaseUrl = (import.meta.env?.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const publishableKey =
    (import.meta.env?.VITE_SUPABASE_ANON_KEY || import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!supabaseUrl || !publishableKey) {
    return { googleClientId: null, googleAuthEnabled: false };
  }
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/google-auth?action=config`, {
      method: 'GET',
      headers: { apikey: publishableKey },
    });
    if (!res.ok) return { googleClientId: null, googleAuthEnabled: false };
    const data = (await res.json()) as Partial<GoogleAuthConfig>;
    return {
      googleClientId: typeof data.googleClientId === 'string' ? data.googleClientId : null,
      googleAuthEnabled: Boolean(data.googleAuthEnabled && data.googleClientId),
    };
  } catch {
    return { googleClientId: null, googleAuthEnabled: false };
  }
}

export async function startGoogleOAuthFlow(input: {
  mode: 'claim_activation' | 'employee_google_login';
  activationToken?: string;
}): Promise<void> {
  if (isMockAcceptanceEnabled()) {
    throw new Error('MOCK_USE_TEST_IDENTITY_PICKER');
  }
  if (!hasSupabase || typeof window === 'undefined') {
    throw new Error('GOOGLE_OAUTH_NOT_CONFIGURED');
  }
  const config = await fetchGoogleAuthConfig();
  if (!config.googleAuthEnabled || !config.googleClientId) {
    throw new Error('GOOGLE_OAUTH_NOT_CONFIGURED');
  }
  if (input.mode === 'claim_activation' && !input.activationToken?.trim()) {
    throw new Error('ACTIVATION_LINK_INVALID_OR_EXPIRED');
  }

  const state = generateRandomUrlToken(24);
  const codeVerifier = generateRandomUrlToken(48);
  const nonce = generateRandomUrlToken(24);
  const redirectUri = currentOAuthRedirectUri();
  const codeChallenge = await computeCodeChallengeS256(codeVerifier);

  saveGoogleOAuthTransaction({
    state,
    codeVerifier,
    nonce,
    redirectUri,
    mode: input.mode,
    ...(input.activationToken ? { activationToken: input.activationToken.trim() } : {}),
    createdAtMs: Date.now(),
  });

  const authorizeUrl = buildGoogleOAuthAuthorizeUrl({
    clientId: config.googleClientId,
    redirectUri,
    state,
    codeChallenge,
    nonce,
    prompt: 'select_account',
  });
  window.location.assign(authorizeUrl);
}

export async function completeGoogleOAuthCallback(params: {
  code: string;
  state: string;
}): Promise<GoogleOAuthCallbackResult> {
  if (!hasSupabase || !supabase) {
    throw new Error('Supabase chưa được cấu hình');
  }

  const tx = consumeGoogleOAuthTransaction(params.state);
  if (!tx) {
    throw new Error('GOOGLE_OAUTH_STATE_EXPIRED');
  }

  const { data, error } = await supabase.functions.invoke('google-auth', {
    body: {
      mode: tx.mode,
      code: params.code,
      codeVerifier: tx.codeVerifier,
      redirectUri: tx.redirectUri,
      nonce: tx.nonce,
      ...(tx.mode === 'claim_activation' ? { activationToken: tx.activationToken } : {}),
      portal: isEmployeePortalMode() ? 'employee' : 'manager',
    },
  });

  if (error) {
    throw new Error(await extractInvokeErrorMessage(error, 'GOOGLE_VERIFICATION_FAILED'));
  }

  if (tx.mode === 'claim_activation') {
    if (data?.status === 'PENDING_OWNER_APPROVAL') {
      setPendingActivationToken(null);
      return {
        kind: 'pending_approval',
        googleEmail: String(data.googleEmail || ''),
      };
    }
    throw new Error(String(data?.error || 'ACTIVATION_CLAIM_FAILED'));
  }

  if (!data?.access_token || !data?.refresh_token) {
    throw new Error(String(data?.error || 'GOOGLE_ACCOUNT_NOT_APPROVED'));
  }

  const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  if (sessionErr) throw sessionErr;
  return { kind: 'logged_in', data: sessionData };
}

export async function signInManagerWithAccess(): Promise<unknown> {
  const mock = await getMockAdapter();
  if (mock) return mock.signInGoogle('owner.meehoa.mock@gmail.com', 'manager');
  if (!hasSupabase || !supabase) {
    throw new Error('Supabase chưa được cấu hình');
  }
  if (isEmployeePortalMode()) {
    throw new Error('MANAGER_PORTAL_REQUIRED');
  }

  const res = await fetch('/api/manager-google-session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portal: 'manager' }),
  });
  const payload = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
  } | null;

  if (!res.ok || !payload?.access_token || !payload?.refresh_token) {
    throw new Error(payload?.error || 'MANAGER_ACCESS_REQUIRED');
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  });
  if (error) throw error;
  return data;
}

export async function listMockGoogleTestAccounts(): Promise<MockGoogleTestAccount[]> {
  const mock = await getMockAdapter();
  if (!mock) return [];
  return mock.listGoogleTestAccounts();
}

export async function validateMockActivationTokenStatus(
  activationToken: string,
): Promise<{ valid: boolean; reason?: string }> {
  const mock = await getMockAdapter();
  if (!mock) return { valid: true };
  return mock.validateActivationToken(activationToken);
}

export async function claimMockActivationWithGoogle(
  activationToken: string,
  mockEmail: string,
): Promise<{ status: 'PENDING_OWNER_APPROVAL'; googleEmail: string }> {
  const mock = await getMockAdapter();
  if (!mock) throw new Error('MOCK_DISABLED');
  const res = mock.claimActivation(activationToken, mockEmail);
  setPendingActivationToken(null);
  return res;
}

export async function signInMockGoogleAccount(
  mockEmail: string,
  portal: 'employee' | 'manager',
) {
  const mock = await getMockAdapter();
  if (!mock) throw new Error('MOCK_DISABLED');
  return mock.signInGoogle(mockEmail, portal);
}

// Profiles
export async function fetchProfile(userId: string): Promise<DbProfile | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchProfile(userId);
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error || !data) return null;
  return data as DbProfile;
}

export async function fetchStaffProfiles(): Promise<DbProfile[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchStaffProfiles();
  if (!hasSupabase || !supabase) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('active', true)
    .order('employee_code');
  if (error || !data) return [];
  return data as DbProfile[];
}

export async function createStaffProfile(profile: Partial<DbProfile>): Promise<DbProfile | null> {
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .insert(profile)
    .select()
    .single();
  if (error) {
    console.error('Error creating staff profile:', error);
    throw error;
  }
  return data as DbProfile;
}

export async function updateStaffProfile(
  profileId: string,
  updates: Partial<DbProfile>,
): Promise<DbProfile | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.updateStaffProfile(profileId, updates);
  if (!hasSupabase || !supabase) return null;

  const current = await fetchProfile(profileId);
  if (!current) throw new Error('Không tìm thấy hồ sơ nhân viên');

  const basicUpdates: Partial<DbProfile> = { ...updates };
  delete basicUpdates.payroll_type;
  delete basicUpdates.hourly_rate;
  delete basicUpdates.monthly_salary;
  delete basicUpdates.effective_date;

  let result: DbProfile = current;
  if (Object.keys(basicUpdates).length > 0) {
    const { data, error } = await supabase
      .from('profiles')
      .update(basicUpdates)
      .eq('id', profileId)
      .select()
      .single();
    if (error) {
      console.error('Error updating staff profile:', error);
      throw error;
    }
    result = data as DbProfile;
  }

  const compensationChanged =
    updates.payroll_type !== undefined ||
    updates.hourly_rate !== undefined ||
    updates.monthly_salary !== undefined ||
    updates.effective_date !== undefined;

  if (compensationChanged) {
    const payrollType = updates.payroll_type ?? current.payroll_type;
    const { data, error } = await supabase.rpc('save_staff_compensation', {
      p_employee_id: profileId,
      p_payroll_type: payrollType,
      p_hourly_rate: updates.hourly_rate ?? current.hourly_rate ?? 0,
      p_monthly_salary: updates.monthly_salary ?? current.monthly_salary ?? 0,
      p_effective_date:
        updates.effective_date ?? current.effective_date ?? new Date().toISOString().slice(0, 10),
      p_note: 'Điều chỉnh mức lương từ MEEHOA TIME',
    });
    if (error) {
      console.error('Error saving compensation history:', error);
      throw error;
    }
    result = { ...result, ...(data as DbProfile) };
  }

  return result;
}

async function invokeAdminStaffAction<T>(body: Record<string, unknown>, fallbackMsg: string): Promise<T> {
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.functions.invoke('admin-staff', { body });
  if (error) {
    throw new Error(await extractInvokeErrorMessage(error, fallbackMsg));
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new Error(String((data as { error: unknown }).error));
  }
  return data as T;
}

export async function provisionStaff(
  staff: ProvisionStaffInput,
): Promise<ProvisionStaffResult> {
  const mock = await getMockAdapter();
  if (mock) return mock.provisionStaff(staff);
  const data = await invokeAdminStaffAction<ProvisionStaffResult>(
    { action: 'create', staff },
    'Không tạo được tài khoản nhân viên',
  );
  if (!data?.profile) {
    throw new Error('Không tạo được tài khoản nhân viên');
  }
  return data;
}

export async function bulkProvisionStaff(
  staff: ProvisionStaffInput[],
): Promise<{
  created: ProvisionStaffResult[];
  failed: Array<{ employeeCode: string; error: string }>;
}> {
  const mock = await getMockAdapter();
  if (mock) {
    const created: ProvisionStaffResult[] = [];
    const failed: Array<{ employeeCode: string; error: string }> = [];
    for (const item of staff) {
      try {
        created.push(mock.provisionStaff(item));
      } catch (err) {
        failed.push({
          employeeCode: item.employeeCode,
          error: err instanceof Error ? err.message : 'UNKNOWN_ERROR',
        });
      }
    }
    return { created, failed };
  }
  const data = await invokeAdminStaffAction<{
    created: ProvisionStaffResult[];
    failed: Array<{ employeeCode: string; error: string }>;
  }>({ action: 'bulk_create', staff }, 'Không nhận được kết quả tạo tài khoản hàng loạt');
  if (!data) throw new Error('Không nhận được kết quả tạo tài khoản hàng loạt');
  return data;
}

export async function resetStaffPassword(employeeCode: string) {
  const mock = await getMockAdapter();
  if (mock) return mock.resetStaffPassword(employeeCode);
  const data = await invokeAdminStaffAction<{ employeeCode: string; temporaryPassword: string }>(
    { action: 'reset_password', employeeCode },
    'Không reset được mật khẩu',
  );
  if (!data?.temporaryPassword) throw new Error('Không reset được mật khẩu');
  return data;
}

export async function fetchGoogleLinkAdminState(): Promise<GoogleLinkAdminState> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchGoogleLinkAdminState();
  return invokeAdminStaffAction<GoogleLinkAdminState>(
    { action: 'list_google_link_status' },
    'Không tải được trạng thái liên kết Google',
  );
}

export async function createStaffActivationLink(
  profileId: string,
  expiresInHours = 24,
): Promise<ActivationLinkIssueResult> {
  const mock = await getMockAdapter();
  if (mock) return mock.createActivationLink(profileId, expiresInHours);
  return invokeAdminStaffAction<ActivationLinkIssueResult>(
    { action: 'create_activation_link', profileId, expiresInHours },
    'Không tạo được link kích hoạt',
  );
}

export async function cancelStaffActivationLink(
  profileId: string,
): Promise<{ profileId: string; cancelledCount: number }> {
  const mock = await getMockAdapter();
  if (mock) return mock.cancelActivationLink(profileId);
  return invokeAdminStaffAction<{ profileId: string; cancelledCount: number }>(
    { action: 'cancel_activation_link', profileId },
    'Không hủy được link kích hoạt',
  );
}

export async function approveGoogleLinkRequest(
  requestId: string,
  note?: string,
): Promise<DbProfile> {
  const mock = await getMockAdapter();
  if (mock) return mock.approveGoogleLinkRequest(requestId, note);
  const res = await invokeAdminStaffAction<{ profile: DbProfile }>(
    { action: 'approve_google_link', requestId, ...(note ? { note } : {}) },
    'Không duyệt được liên kết Google',
  );
  return res.profile;
}

export async function rejectGoogleLinkRequest(requestId: string, note?: string): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.rejectGoogleLinkRequest(requestId, note);
    return;
  }
  await invokeAdminStaffAction(
    { action: 'reject_google_link', requestId, ...(note ? { note } : {}) },
    'Không từ chối được yêu cầu liên kết Google',
  );
}

export async function unlinkStaffGoogleIdentity(
  profileId: string,
  reason?: string,
): Promise<DbProfile> {
  const mock = await getMockAdapter();
  if (mock) return mock.unlinkGoogleIdentity(profileId, reason);
  const res = await invokeAdminStaffAction<{ profile: DbProfile }>(
    { action: 'unlink_google_for_rebind', profileId, ...(reason ? { reason } : {}) },
    'Không gỡ được liên kết Google cũ',
  );
  return res.profile;
}

export async function revokeStaffAccess(
  profileId: string,
  reason?: string,
): Promise<DbProfile> {
  const mock = await getMockAdapter();
  if (mock) return mock.revokeStaffAccess(profileId, reason);
  const res = await invokeAdminStaffAction<{ profile: DbProfile }>(
    { action: 'revoke_staff_access', profileId, ...(reason ? { reason } : {}) },
    'Không thu hồi được quyền nhân sự',
  );
  return res.profile;
}

// Locations & Settings
export async function fetchShopLocation(): Promise<DbLocation | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchShopLocation();
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase
    .from('locations')
    .select('*')
    .eq('active', true)
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return data[0] as DbLocation;
}

export async function updateShopLocation(
  locationId: string,
  updates: Partial<DbLocation>,
): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.updateShopLocation(updates);
    return;
  }
  if (!hasSupabase || !supabase) return;
  const { error } = await supabase.from('locations').update(updates).eq('id', locationId);
  if (error) {
    console.error('Error updating location:', error);
    throw error;
  }
}

export async function fetchShopSettings(): Promise<DbSettings | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchShopSettings();
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase.from('settings').select('*').limit(1);
  if (error || !data || data.length === 0) return null;
  return data[0] as DbSettings;
}

export async function updateShopSettings(
  organizationId: string,
  updates: Partial<DbSettings>,
): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.updateShopSettings(updates);
    return;
  }
  if (!hasSupabase || !supabase) return;
  const { error } = await supabase
    .from('settings')
    .update(updates)
    .eq('organization_id', organizationId);
  if (error) {
    console.error('Error updating settings:', error);
    throw error;
  }
}

export async function fetchWageHistories(organizationId: string): Promise<DbWageHistoryRow[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchWageHistories();
  if (!hasSupabase || !supabase) return [];
  const { data, error } = await supabase
    .from('wage_histories')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !data) return [];
  return data as DbWageHistoryRow[];
}

// Day Multipliers ("Nhân lương theo ngày")
export async function fetchDayMultipliers(organizationId: string): Promise<DbDayMultiplier[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchDayMultipliers();
  if (!hasSupabase || !supabase) return [];

  const { data, error } = await supabase
    .from('day_multipliers')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('active', true)
    .order('work_date', { ascending: true });
  if (error || !data) return [];
  return (data as DbDayMultiplier[]).map((r) => ({ ...r, multiplier: Number(r.multiplier) }));
}

export async function fetchDayMultiplierHistories(
  organizationId: string,
): Promise<DbDayMultiplierHistory[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchDayMultiplierHistories();
  if (!hasSupabase || !supabase) return [];

  const { data, error } = await supabase
    .from('day_multiplier_histories')
    .select('*')
    .eq('organization_id', organizationId)
    .order('changed_at', { ascending: false })
    .limit(80);
  if (error || !data) return [];
  return (data as DbDayMultiplierHistory[]).map((h) => ({
    ...h,
    old_multiplier: h.old_multiplier != null ? Number(h.old_multiplier) : null,
    new_multiplier: h.new_multiplier != null ? Number(h.new_multiplier) : null,
  }));
}

export async function upsertDayMultipliers(input: {
  dates: string[];
  multiplier: number;
  label?: string;
  note?: string;
}): Promise<DbDayMultiplier[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.upsertDayMultipliers(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('upsert_day_multipliers', {
    p_dates: input.dates,
    p_multiplier: input.multiplier,
    p_label: input.label?.trim() || null,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return ((data || []) as DbDayMultiplier[]).map((r) => ({
    ...r,
    multiplier: Number(r.multiplier),
  }));
}

export async function removeDayMultiplier(input: {
  workDate: string;
  note?: string;
}): Promise<boolean> {
  const mock = await getMockAdapter();
  if (mock) return mock.removeDayMultiplier(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('remove_day_multiplier', {
    p_work_date: input.workDate,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return Boolean(data);
}

// Attendance
export async function fetchTodayAttendance(
  employeeId: string,
): Promise<DbAttendanceEvent[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchTodayAttendance(employeeId);
  if (!hasSupabase || !supabase) return [];
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const { data, error } = await supabase
    .from('attendance_events')
    .select('*')
    .eq('employee_id', employeeId)
    .gte('occurred_at', startOfDay.toISOString())
    .order('occurred_at', { ascending: false });

  if (error || !data) return [];
  return data as DbAttendanceEvent[];
}

export async function fetchAttendanceForShift(shiftId: string): Promise<DbAttendanceEvent[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchAttendanceForShift(shiftId);
  if (!hasSupabase || !supabase) return [];
  const { data, error } = await supabase
    .from('attendance_events')
    .select('*')
    .eq('shift_id', shiftId)
    .order('occurred_at', { ascending: true });
  if (error || !data) return [];
  return data as DbAttendanceEvent[];
}

export async function fetchAttendanceDashboard(
  employeeId: string,
  timeZone = 'Asia/Ho_Chi_Minh',
): Promise<DbAttendanceDashboard> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchAttendanceDashboard(employeeId);

  const nowMs = Date.now();
  const empty: DbAttendanceDashboard = {
    todayVn: new Date(nowMs).toLocaleDateString('en-CA', { timeZone }),
    activeShift: null,
    completedTodayShifts: [],
    nextShift: null,
  };
  if (!hasSupabase || !supabase) return empty;

  const minIso = new Date(nowMs - 24 * 3600 * 1000).toISOString();
  const maxIso = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();

  const { data: shiftRows, error: shiftErr } = await supabase
    .from('shifts')
    .select('*')
    .eq('employee_id', employeeId)
    .neq('status', 'cancelled')
    .gte('ends_at', minIso)
    .lte('starts_at', maxIso)
    .order('starts_at');

  if (shiftErr || !shiftRows || shiftRows.length === 0) return empty;
  const shifts = shiftRows as DbShift[];
  const shiftIds = shifts.map((s) => s.id);

  const [{ data: eventRows }, { data: otRows }] = await Promise.all([
    supabase
      .from('attendance_events')
      .select('*')
      .in('shift_id', shiftIds)
      .order('occurred_at', { ascending: true }),
    supabase.from('overtime_requests').select('*').in('shift_id', shiftIds),
  ]);

  const eventsByShift = new Map<string, DbAttendanceEvent[]>();
  for (const row of (eventRows as DbAttendanceEvent[] | null) || []) {
    if (!row.shift_id) continue;
    const list = eventsByShift.get(row.shift_id) || [];
    list.push(row);
    eventsByShift.set(row.shift_id, list);
  }

  const otByShift = new Map<string, DbOvertimeRequest>();
  for (const ot of (otRows as DbOvertimeRequest[] | null) || []) {
    otByShift.set(ot.shift_id, ot);
  }

  const view = selectAttendanceDashboard(shifts, eventsByShift, nowMs, timeZone);
  const attachExtra = (
    s: (DbShift & { events: DbAttendanceEvent[] }) | null,
  ): DbAttendanceDashboardShift | null => {
    if (!s) return null;
    return {
      ...s,
      overtimeRequest: otByShift.get(s.id) || null,
    };
  };

  return {
    todayVn: view.todayVn,
    activeShift: attachExtra(view.activeShift),
    completedTodayShifts: view.completedTodayShifts
      .map(attachExtra)
      .filter((s): s is DbAttendanceDashboardShift => Boolean(s)),
    nextShift: view.nextShift
      ? {
          ...(attachExtra(view.nextShift) as DbAttendanceDashboardShift),
          punchOpensAt: view.nextShift.punchOpensAt,
        }
      : null,
  };
}

export async function fetchAttendanceShift(
  employeeId: string,
): Promise<DbShift | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchAttendanceShift(employeeId);
  const dash = await fetchAttendanceDashboard(employeeId);
  return (
    dash.activeShift ??
    dash.completedTodayShifts[dash.completedTodayShifts.length - 1] ??
    null
  );
}

export async function recordAttendance(event: {
  organizationId: string;
  employeeId: string;
  shiftId?: string | null;
  event: 'check_in' | 'check_out';
  lat: number;
  lng: number;
  accuracy: number;
  distance?: number;
  withinGeofence?: boolean;
  userAgent?: string;
  note?: string;
}): Promise<DbAttendanceEvent> {
  const shift = event.shiftId
    ? ({ id: event.shiftId } as Pick<DbShift, 'id'>)
    : await fetchAttendanceShift(event.employeeId);
  if (!shift) {
    throw new Error('NO_SCHEDULED_SHIFT');
  }

  const idempotencyKey = getOrCreatePunchIdempotencyKey(event.employeeId, shift.id, event.event);

  const mock = await getMockAdapter();
  if (mock) {
    try {
      const saved = mock.captureAttendance({
        shiftId: shift.id,
        event: event.event,
        lat: event.lat,
        lng: event.lng,
        accuracy: event.accuracy,
        idempotencyKey,
        userAgent: event.userAgent,
        note: event.note,
      });
      clearPunchIdempotencyKey(event.employeeId, shift.id, event.event);
      return saved;
    } catch (err) {
      if (isNetworkFailure(err)) {
        throw new Error(
          'NETWORK_ERROR: Mất kết nối mạng, lượt chấm chưa được máy chủ xác nhận. Khi có mạng lại, bấm thử lại (không tạo lượt trùng).',
        );
      }
      clearPunchIdempotencyKey(event.employeeId, shift.id, event.event);
      throw err;
    }
  }

  if (!hasSupabase || !supabase) {
    throw new Error('Supabase client unavailable');
  }

  try {
    const { data, error } = await supabase.rpc('capture_attendance', {
      p_shift_id: shift.id,
      p_event: event.event,
      p_lat: event.lat,
      p_lng: event.lng,
      p_accuracy: event.accuracy,
      p_idempotency_key: idempotencyKey,
      p_client_time: new Date().toISOString(),
      p_user_agent:
        event.userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : null),
      p_note: event.note || null,
    });

    if (error) {
      if (isNetworkFailure(error)) {
        throw new Error(
          'NETWORK_ERROR: Mất kết nối mạng, lượt chấm chưa được máy chủ xác nhận. Khi có mạng lại, bấm thử lại (không tạo lượt trùng).',
        );
      }
      clearPunchIdempotencyKey(event.employeeId, shift.id, event.event);
      throw error;
    }
    if (!data) {
      throw new Error('Không nhận được kết quả chấm công');
    }
    clearPunchIdempotencyKey(event.employeeId, shift.id, event.event);
    return data as DbAttendanceEvent;
  } catch (err) {
    if (isNetworkFailure(err)) {
      throw new Error(
        'NETWORK_ERROR: Mất kết nối mạng, lượt chấm chưa được máy chủ xác nhận. Khi có mạng lại, bấm thử lại (không tạo lượt trùng).',
      );
    }
    throw err;
  }
}

// Shifts & Scheduling
export async function fetchShiftsForRange(
  organizationId: string,
  startIso: string,
  endIso: string,
  employeeId?: string,
): Promise<DbShift[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchShiftsForRange(startIso, endIso, employeeId);
  if (!hasSupabase || !supabase) return [];
  let query = supabase
    .from('shifts')
    .select('*')
    .eq('organization_id', organizationId)
    .gte('starts_at', startIso)
    .lte('starts_at', endIso)
    .neq('status', 'cancelled')
    .order('starts_at');

  if (employeeId) query = query.eq('employee_id', employeeId);

  const { data, error } = await query;
  if (error || !data) return [];
  return data as DbShift[];
}

export async function saveWeeklyShifts(
  organizationId: string,
  actorId: string,
  shiftsToInsert: Array<{
    employee_id: string;
    location_id: string | null;
    starts_at: string;
    ends_at: string;
    note?: string;
    is_holiday?: boolean;
  }>,
  rangeStartIso: string,
  rangeEndIso: string,
  affectedEmployeeIds: string[],
): Promise<{ preservedCount: number }> {
  const mock = await getMockAdapter();
  if (mock) {
    return mock.saveWeeklyShifts(
      actorId,
      shiftsToInsert,
      rangeStartIso,
      rangeEndIso,
      affectedEmployeeIds,
    );
  }
  if (!hasSupabase || !supabase) return { preservedCount: 0 };

  const location = await fetchShopLocation();
  if (!location) throw new Error('Chưa cấu hình chi nhánh chấm công');

  let preservedCount = 0;
  const punchedKeys = new Set<string>();

  if (affectedEmployeeIds.length > 0) {
    const { data: existingShifts, error: fetchErr } = await supabase
      .from('shifts')
      .select('id, employee_id, starts_at')
      .eq('organization_id', organizationId)
      .in('employee_id', affectedEmployeeIds)
      .gte('starts_at', rangeStartIso)
      .lte('starts_at', rangeEndIso);
    if (fetchErr) throw fetchErr;

    const existingList = (existingShifts || []) as Array<{
      id: string;
      employee_id: string;
      starts_at: string;
    }>;

    if (existingList.length > 0) {
      const existingIds = existingList.map((s) => s.id);
      const { data: punchedRows, error: punchedErr } = await supabase
        .from('attendance_events')
        .select('shift_id')
        .in('shift_id', existingIds);
      if (punchedErr) throw punchedErr;

      const punchedShiftIds = new Set(
        ((punchedRows || []) as Array<{ shift_id: string | null }>)
          .map((r) => r.shift_id)
          .filter((id): id is string => Boolean(id)),
      );

      const unpunchedIds: string[] = [];
      for (const s of existingList) {
        if (punchedShiftIds.has(s.id)) {
          preservedCount++;
          punchedKeys.add(`${s.employee_id}::${new Date(s.starts_at).getTime()}`);
        } else {
          unpunchedIds.push(s.id);
        }
      }

      if (unpunchedIds.length > 0) {
        const { error: delError } = await supabase
          .from('shifts')
          .delete()
          .in('id', unpunchedIds);
        if (delError) throw delError;
      }
    }
  }

  const filteredInserts = shiftsToInsert.filter(
    (s) => !punchedKeys.has(`${s.employee_id}::${new Date(s.starts_at).getTime()}`),
  );

  if (filteredInserts.length > 0) {
    const payload = filteredInserts.map((s) => ({
      organization_id: organizationId,
      employee_id: s.employee_id,
      location_id: s.location_id || location.id,
      starts_at: s.starts_at,
      ends_at: s.ends_at,
      note: s.note || null,
      is_holiday: s.is_holiday ?? false,
      status: 'scheduled' as const,
      regular_minutes: 0,
      overtime_minutes: 0,
      pending_minutes: 0,
      source: 'manual',
      created_by: actorId,
    }));

    const { error: insError } = await supabase.from('shifts').insert(payload);
    if (insError) throw insError;
  }

  await logAudit(organizationId, actorId, 'save_schedule', 'shifts', organizationId, {
    count: filteredInserts.length,
    preservedCount,
    rangeStart: rangeStartIso,
    rangeEnd: rangeEndIso,
  });

  return { preservedCount };
}

// Exceptions, Explanations & Approvals
export async function fetchMyExceptions(employeeId: string): Promise<EmployeeExceptionItem[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchMyExceptions(employeeId);
  if (!hasSupabase || !supabase) return [];

  const { data: excs, error } = await supabase
    .from('attendance_exceptions')
    .select('id, shift_id, kind, status, minutes, shifts(starts_at, ends_at)')
    .eq('employee_id', employeeId)
    .in('status', ['open', 'submitted'])
    .neq('kind', 'unscheduled_overtime')
    .order('detected_at', { ascending: false });
  if (error || !excs) return [];

  const excIds = excs.map((e) => e.id as string);
  const explMap = new Map<string, { status: string; message: string }>();
  if (excIds.length > 0) {
    const { data: expls } = await supabase
      .from('explanations')
      .select('exception_id, status, message')
      .in('exception_id', excIds)
      .order('submitted_at', { ascending: false });
    for (const ex of expls || []) {
      const k = ex.exception_id as string;
      if (!explMap.has(k)) {
        explMap.set(k, { status: ex.status as string, message: ex.message as string });
      }
    }
  }

  return excs.map((exc) => {
    const sh = exc.shifts as { starts_at?: string; ends_at?: string } | null;
    const expl = explMap.get(exc.id as string);
    return {
      id: exc.id as string,
      shiftId: exc.shift_id as string,
      kind: exc.kind as string,
      status: exc.status as string,
      minutes: (exc.minutes as number | null) ?? null,
      shiftStartsAt: sh?.starts_at || '',
      shiftEndsAt: sh?.ends_at || '',
      explanationStatus: expl?.status ?? null,
      explanationMessage: expl?.message ?? null,
    };
  });
}

export async function submitExplanation(input: {
  organizationId: string;
  exceptionId: string;
  employeeId: string;
  message: string;
  proposedStart?: string | null;
  proposedEnd?: string | null;
}): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.submitExplanation({
      exceptionId: input.exceptionId,
      employeeId: input.employeeId,
      message: input.message,
      proposedStart: input.proposedStart,
      proposedEnd: input.proposedEnd,
    });
    return;
  }
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');
  const { error } = await supabase.from('explanations').insert({
    organization_id: input.organizationId,
    exception_id: input.exceptionId,
    employee_id: input.employeeId,
    message: input.message.trim(),
    proposed_start: input.proposedStart || null,
    proposed_end: input.proposedEnd || null,
    status: 'submitted',
  });
  if (error) throw error;
}

export async function fetchShiftOvertimeRequest(
  shiftId: string,
): Promise<DbOvertimeRequest | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchShiftOvertimeRequest(shiftId);
  if (!hasSupabase || !supabase) return null;

  const { data, error } = await supabase
    .from('overtime_requests')
    .select('id, organization_id, shift_id, employee_id, requested_minutes, approved_minutes, reason, status, created_at')
    .eq('shift_id', shiftId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return data as DbOvertimeRequest;
}

export async function submitOvertimeRequest(input: {
  shiftId: string;
  requestedMinutes: number;
  reason?: string;
}): Promise<DbOvertimeRequest> {
  const mock = await getMockAdapter();
  if (mock) return mock.submitOvertimeRequest(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('submit_overtime_request', {
    p_shift_id: input.shiftId,
    p_requested_minutes: input.requestedMinutes,
    p_reason: input.reason?.trim() || null,
  });

  if (error) throw error;
  return data as DbOvertimeRequest;
}

const VN_TZ = 'Asia/Ho_Chi_Minh';

function formatVnHm(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatVnDate(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

function formatVnDateKey(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
  return parts;
}

function formatScheduledShiftWindow(startsAt?: string | null, endsAt?: string | null): string {
  if (!startsAt || !endsAt) return 'Chưa rõ ca lịch';
  const crossDay = formatVnDateKey(startsAt) !== formatVnDateKey(endsAt);
  return `${formatVnHm(startsAt)}–${formatVnHm(endsAt)}${crossDay ? ' (+1 ngày)' : ''}`;
}

export function formatActualPunchSummary(
  checkInAt: string | null,
  checkOutAt: string | null,
  shiftStartsAt?: string | null,
): string {
  if (checkInAt && checkOutAt) {
    const baseKey = shiftStartsAt ? formatVnDateKey(shiftStartsAt) : formatVnDateKey(checkInAt);
    const crossOut = formatVnDateKey(checkOutAt) !== baseKey;
    return `Vào ${formatVnHm(checkInAt)} · Ra ${formatVnHm(checkOutAt)}${crossOut ? ' (+1 ngày)' : ''}`;
  }
  if (checkInAt) return `Vào ${formatVnHm(checkInAt)} · Chưa chấm ra`;
  if (checkOutAt) return `Chưa chấm vào · Ra ${formatVnHm(checkOutAt)}`;
  return 'Chưa có lượt chấm thực tế';
}

function computeScheduledNetMinutes(
  startsAt?: string | null,
  endsAt?: string | null,
  breakMinutes = 0,
): number {
  if (!startsAt || !endsAt) return 0;
  return Math.max(
    0,
    Math.floor((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000) - (breakMinutes || 0),
  );
}

export async function fetchPendingApprovals(
  organizationId: string,
): Promise<ApprovalItemData[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchPendingApprovals();
  if (!hasSupabase || !supabase) return [];

  const items: ApprovalItemData[] = [];

  const [{ data: profiles }, { data: ots }, { data: excs }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, employee_code, full_name')
      .eq('organization_id', organizationId),
    supabase
      .from('overtime_requests')
      .select('*, shifts(starts_at, ends_at, break_minutes, regular_minutes, overtime_minutes, pending_minutes)')
      .eq('organization_id', organizationId)
      .in('status', ['open', 'submitted', 'approved', 'rejected'])
      .order('created_at', { ascending: false }),
    supabase
      .from('attendance_exceptions')
      .select('*, shifts(starts_at, ends_at, break_minutes, regular_minutes, overtime_minutes, pending_minutes)')
      .eq('organization_id', organizationId)
      .neq('kind', 'unscheduled_overtime')
      .in('status', ['open', 'submitted', 'approved', 'rejected'])
      .order('detected_at', { ascending: false }),
  ]);

  const profileMap = new Map<string, { code: string; name: string }>();
  for (const p of (profiles || []) as Array<{ id: string; employee_code: string | null; full_name: string | null }>) {
    profileMap.set(p.id, {
      code: p.employee_code || 'NV',
      name: p.full_name || 'Nhân viên',
    });
  }

  const allShiftIds = Array.from(
    new Set([
      ...((ots || []).map((o) => o.shift_id as string)),
      ...((excs || []).map((e) => e.shift_id as string)),
    ].filter(Boolean)),
  );

  const punchMap = new Map<string, { checkInAt: string | null; checkOutAt: string | null }>();
  if (allShiftIds.length > 0) {
    const { data: events } = await supabase
      .from('attendance_events')
      .select('shift_id, event, occurred_at')
      .in('shift_id', allShiftIds)
      .order('occurred_at', { ascending: true });

    for (const ev of (events || []) as Array<{ shift_id: string; event: 'check_in' | 'check_out'; occurred_at: string }>) {
      const entry = punchMap.get(ev.shift_id) || { checkInAt: null, checkOutAt: null };
      if (ev.event === 'check_in' && !entry.checkInAt) entry.checkInAt = ev.occurred_at;
      if (ev.event === 'check_out') entry.checkOutAt = ev.occurred_at;
      punchMap.set(ev.shift_id, entry);
    }
  }

  const excIds = ((excs || []) as Array<{ id: string }>).map((e) => e.id);
  const explMap = new Map<
    string,
    {
      id: string;
      message: string;
      proposed_start: string | null;
      proposed_end: string | null;
      status: string;
      reviewed_by: string | null;
      reviewed_at: string | null;
      review_note: string | null;
    }
  >();
  if (excIds.length > 0) {
    const { data: expls } = await supabase
      .from('explanations')
      .select('id, exception_id, message, proposed_start, proposed_end, status, reviewed_by, reviewed_at, review_note')
      .in('exception_id', excIds)
      .order('submitted_at', { ascending: false });
    for (const expl of expls || []) {
      const k = expl.exception_id as string;
      if (!explMap.has(k)) {
        explMap.set(k, {
          id: expl.id as string,
          message: expl.message as string,
          proposed_start: (expl.proposed_start as string | null) ?? null,
          proposed_end: (expl.proposed_end as string | null) ?? null,
          status: expl.status as string,
          reviewed_by: (expl.reviewed_by as string | null) ?? null,
          reviewed_at: (expl.reviewed_at as string | null) ?? null,
          review_note: (expl.review_note as string | null) ?? null,
        });
      }
    }
  }

  if (ots) {
    for (const ot of ots) {
      const shift = ot.shifts as {
        starts_at?: string;
        ends_at?: string;
        break_minutes?: number;
        regular_minutes?: number;
        overtime_minutes?: number;
        pending_minutes?: number;
      } | null;
      const prof = profileMap.get(ot.employee_id as string);
      const reviewer = ot.reviewed_by ? profileMap.get(ot.reviewed_by as string) : null;
      const punches = punchMap.get(ot.shift_id as string) || { checkInAt: null, checkOutAt: null };
      const sStartIso = shift?.starts_at || (ot.created_at as string);
      const sEndIso = shift?.ends_at || (ot.created_at as string);
      const scheduledMinutes = computeScheduledNetMinutes(shift?.starts_at, shift?.ends_at, shift?.break_minutes || 0);
      const reqMin = Number(ot.requested_minutes || 0);
      const appMin = ot.approved_minutes != null ? Number(ot.approved_minutes) : null;
      const status =
        ot.status === 'submitted' || ot.status === 'open'
          ? 'pending'
          : (ot.status as 'approved' | 'rejected');

      items.push({
        id: ot.id as string,
        shiftId: ot.shift_id as string,
        employeeId: ot.employee_id as string,
        employeeCode: prof?.code || 'NV',
        employeeName: prof?.name || 'Nhân viên',
        category: 'overtime',
        kind: 'overtime',
        typeLabel: `Xin duyệt +${reqMin} phút tăng ca`,
        sourceKind: 'overtime_request',
        sourceLabel: 'Yêu cầu tăng ca từ nhân viên',
        dateStr: formatVnDate(sStartIso),
        shiftStartsAt: sStartIso,
        shiftEndsAt: sEndIso,
        shiftTime: formatScheduledShiftWindow(shift?.starts_at, shift?.ends_at),
        scheduledMinutes,
        currentRegularMinutes: Number(shift?.regular_minutes || 0),
        currentOvertimeMinutes: Number(shift?.overtime_minutes || 0),
        currentPendingMinutes: Number(shift?.pending_minutes || 0),
        actualCheckInAt: punches.checkInAt,
        actualCheckOutAt: punches.checkOutAt,
        actualTimes: formatActualPunchSummary(punches.checkInAt, punches.checkOutAt, shift?.starts_at),
        whatIsMissingOrRequested: `Xin duyệt +${reqMin} phút tăng ca sau giờ ca`,
        hasExplanation: true,
        explanationMessage: (ot.reason as string | null) || null,
        proposedStart: null,
        proposedEnd: null,
        evidence: `Ngoài ca thực tế đề xuất +${reqMin} phút`,
        reason: (ot.reason as string | null) || 'Nhân viên không ghi lý do thêm',
        requestedPayable: `+${reqMin} phút tăng ca`,
        impactSummary:
          status === 'pending'
            ? `Nếu duyệt đủ: +${reqMin} phút OT (hiện 0 phút OT được tính lương)`
            : status === 'approved'
              ? `Đã cộng +${appMin ?? 0} phút OT vào giờ công duyệt`
              : 'Đã từ chối: +0 phút OT',
        proposedMinutes: reqMin,
        approvedMinutes: appMin,
        status,
        reviewedByName: reviewer ? `${reviewer.name} (${reviewer.code})` : null,
        reviewedAt: (ot.reviewed_at as string | null) ?? null,
        reviewNote: (ot.review_note as string | null) ?? null,
      });
    }
  }

  if (excs) {
    for (const exc of excs) {
      const shift = exc.shifts as {
        starts_at?: string;
        ends_at?: string;
        break_minutes?: number;
        regular_minutes?: number;
        overtime_minutes?: number;
        pending_minutes?: number;
      } | null;
      const prof = profileMap.get(exc.employee_id as string);
      const expl = explMap.get(exc.id as string);
      const reviewerId = (exc.reviewed_by as string | null) ?? expl?.reviewed_by ?? null;
      const reviewer = reviewerId ? profileMap.get(reviewerId) : null;
      const punches = punchMap.get(exc.shift_id as string) || { checkInAt: null, checkOutAt: null };
      const sStartIso = shift?.starts_at || (exc.detected_at as string);
      const sEndIso = shift?.ends_at || (exc.detected_at as string);
      const scheduledMinutes = computeScheduledNetMinutes(shift?.starts_at, shift?.ends_at, shift?.break_minutes || 0);
      const currentRegular = Number(shift?.regular_minutes || 0);
      const hasExplanation = Boolean(expl);

      const typeLabel =
        exc.kind === 'late'
          ? 'Đi trễ so với ca'
          : exc.kind === 'early_leave'
            ? 'Về sớm so với ca'
            : exc.kind === 'outside_geofence'
              ? 'Chấm ngoài vùng shop'
              : exc.kind === 'low_gps_accuracy'
                ? 'GPS chưa đủ chính xác'
                : exc.kind === 'missing_check_in'
                  ? 'Thiếu lượt chấm vào'
                  : 'Thiếu lượt chấm ra';

      const whatIsMissingOrRequested =
        exc.kind === 'missing_check_in'
          ? 'Thiếu lượt chấm vào (check-in)'
          : exc.kind === 'missing_check_out'
            ? 'Thiếu lượt chấm ra (check-out)'
            : exc.kind === 'late'
              ? `Vào trễ ${exc.minutes || 0} phút so với giờ bắt đầu ca`
              : exc.kind === 'early_leave'
                ? `Ra sớm ${exc.minutes || 0} phút so với giờ kết thúc ca`
                : typeLabel;

      const proposedStart = expl?.proposed_start ?? null;
      const proposedEnd = expl?.proposed_end ?? null;
      const proposedMinsFromExpl =
        expl && proposedStart && proposedEnd
          ? Math.max(
              0,
              Math.floor(
                (Math.min(new Date(proposedEnd).getTime(), new Date(sEndIso).getTime()) -
                  Math.max(new Date(proposedStart).getTime(), new Date(sStartIso).getTime())) /
                  60000,
              ) - (shift?.break_minutes || 0),
            )
          : hasExplanation
            ? scheduledMinutes
            : undefined;

      const status =
        exc.status === 'open' || exc.status === 'submitted'
          ? 'pending'
          : (exc.status as 'approved' | 'rejected');

      const impactSummary =
        status === 'pending'
          ? hasExplanation
            ? `Giải trình đề xuất ${proposedMinsFromExpl ?? scheduledMinutes} phút công thường (thay đổi +${Math.max(0, (proposedMinsFromExpl ?? scheduledMinutes) - currentRegular)} phút so với hiện tại ${currentRegular}p)`
            : `Chưa có giải trình — hiện giữ ${currentRegular}/${scheduledMinutes}p công thường (không tự cộng đủ ca)`
          : status === 'approved'
            ? `Đã xác nhận ${currentRegular}/${scheduledMinutes} phút công thường (giờ chấm gốc giữ nguyên)`
            : `Đã từ chối — giữ nguyên ${currentRegular} phút công thực tế`;

      items.push({
        id: exc.id as string,
        explanationId: expl?.id,
        shiftId: exc.shift_id as string,
        employeeId: exc.employee_id as string,
        employeeCode: prof?.code || 'NV',
        employeeName: prof?.name || 'Nhân viên',
        category: 'missing_punch',
        kind: 'exception',
        exceptionKind: exc.kind as string,
        typeLabel,
        sourceKind: hasExplanation ? 'employee_explanation' : 'auto_alert',
        sourceLabel: hasExplanation ? 'Giải trình từ nhân viên' : 'Cảnh báo tự động từ hệ thống',
        dateStr: formatVnDate(sStartIso),
        shiftStartsAt: sStartIso,
        shiftEndsAt: sEndIso,
        shiftTime: formatScheduledShiftWindow(shift?.starts_at, shift?.ends_at),
        scheduledMinutes,
        currentRegularMinutes: currentRegular,
        currentOvertimeMinutes: Number(shift?.overtime_minutes || 0),
        currentPendingMinutes: Number(shift?.pending_minutes || 0),
        actualCheckInAt: punches.checkInAt,
        actualCheckOutAt: punches.checkOutAt,
        actualTimes: formatActualPunchSummary(punches.checkInAt, punches.checkOutAt, shift?.starts_at),
        whatIsMissingOrRequested,
        hasExplanation,
        explanationMessage: expl?.message ?? null,
        proposedStart,
        proposedEnd,
        evidence: punches.checkInAt || punches.checkOutAt ? formatActualPunchSummary(punches.checkInAt, punches.checkOutAt, shift?.starts_at) : 'Không có lượt chấm gốc',
        reason: expl ? expl.message : 'Chưa có giải trình',
        requestedPayable: hasExplanation
          ? `Xác nhận ${proposedMinsFromExpl ?? scheduledMinutes} phút công thường`
          : 'Chờ quản lý xem & xác nhận thủ công',
        impactSummary,
        proposedMinutes: proposedMinsFromExpl,
        approvedMinutes: status === 'approved' ? currentRegular : status === 'rejected' ? 0 : null,
        status,
        reviewedByName: reviewer ? `${reviewer.name} (${reviewer.code})` : null,
        reviewedAt: ((exc.resolved_at as string | null) ?? expl?.reviewed_at ?? null),
        reviewNote: ((exc.review_note as string | null) ?? expl?.review_note ?? null),
      });
    }
  }

  return items;
}

export async function reviewApproval(
  item: ApprovalItemData,
  approved: boolean,
  actorId: string,
  organizationId: string,
  options?: ReviewApprovalOptions,
): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.reviewApproval(item, approved, options);
    return;
  }
  if (!hasSupabase || !supabase) return;

  if (item.kind === 'overtime') {
    const approvedMinutes = approved
      ? options?.approvedMinutes ?? item.proposedMinutes ?? 0
      : 0;
    const { error } = await supabase.rpc('review_overtime', {
      p_ot_id: item.id,
      p_decision: approved ? 'approved' : 'rejected',
      p_approved_minutes: approvedMinutes,
      p_note:
        options?.reviewNote ??
        (approved ? `Duyệt ${approvedMinutes} phút tăng ca` : 'Từ chối yêu cầu tăng ca'),
    });
    if (error) throw error;
  } else if (options?.confirmedMinutes !== undefined || (options?.payableStart && options?.payableEnd)) {
    const { error } = await supabase.rpc('confirm_exception_payable', {
      p_exception_id: item.id,
      p_decision: approved ? 'approved' : 'rejected',
      p_confirmed_minutes: approved ? (options.confirmedMinutes ?? null) : null,
      p_payable_start: approved ? (options.payableStart ?? null) : null,
      p_payable_end: approved ? (options.payableEnd ?? null) : null,
      p_review_note:
        options?.reviewNote ??
        (approved ? 'Quản lý đã xem và xác nhận giờ công' : 'Từ chối xác nhận giờ công'),
    });
    if (error) throw error;
  } else if (item.explanationId) {
    const { error } = await supabase.rpc('review_explanation', {
      p_explanation_id: item.explanationId,
      p_decision: approved ? 'approved' : 'rejected',
      p_payable_start: options?.payableStart ?? item.proposedStart ?? null,
      p_payable_end: options?.payableEnd ?? item.proposedEnd ?? null,
      p_review_note:
        options?.reviewNote ??
        (approved ? 'Quản lý đã xem giải trình và xác nhận giờ công' : 'Từ chối giải trình'),
    });
    if (error) throw error;
  } else if (!approved) {
    const { error } = await supabase.rpc('confirm_exception_payable', {
      p_exception_id: item.id,
      p_decision: 'rejected',
      p_confirmed_minutes: null,
      p_payable_start: null,
      p_payable_end: null,
      p_review_note: options?.reviewNote ?? 'Từ chối cảnh báo thiếu lượt chấm',
    });
    if (error) throw error;
  } else {
    throw new Error('EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED');
  }

  await logAudit(organizationId, actorId, approved ? 'approve' : 'reject', item.kind, item.id, {
    itemKind: item.kind,
    employeeId: item.employeeId,
  });
}

// Shift Swaps (two-way mutual swaps in Lịch làm, no manager approval required)
export async function fetchSwappableShifts(
  fromIso?: string,
  toIso?: string,
): Promise<SwappableShiftItem[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchSwappableShifts(fromIso, toIso);
  if (!hasSupabase || !supabase) return [];

  const { data, error } = await supabase.rpc('list_swappable_shifts', {
    p_from: fromIso ?? null,
    p_to: toIso ?? null,
  });
  if (error || !data) return [];
  return data as SwappableShiftItem[];
}

export async function fetchMyShiftSwaps(
  organizationId: string,
): Promise<ShiftSwapRequestData[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchMyShiftSwaps();
  if (!hasSupabase || !supabase) return [];

  const { data, error } = await supabase
    .from('shift_swap_requests')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data as ShiftSwapRequestData[];
}

export async function requestShiftSwap(input: {
  requesterShiftId: string;
  targetShiftId: string;
  note?: string;
}): Promise<ShiftSwapRequestData> {
  const mock = await getMockAdapter();
  if (mock) return mock.requestShiftSwap(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('request_shift_swap', {
    p_requester_shift_id: input.requesterShiftId,
    p_target_shift_id: input.targetShiftId,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return data as ShiftSwapRequestData;
}

export async function respondShiftSwap(input: {
  swapId: string;
  decision: 'accepted' | 'rejected';
  note?: string;
}): Promise<ShiftSwapRequestData> {
  const mock = await getMockAdapter();
  if (mock) return mock.respondShiftSwap(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('respond_shift_swap', {
    p_swap_id: input.swapId,
    p_decision: input.decision,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return data as ShiftSwapRequestData;
}

export async function cancelShiftSwap(input: {
  swapId: string;
  note?: string;
}): Promise<ShiftSwapRequestData> {
  const mock = await getMockAdapter();
  if (mock) return mock.cancelShiftSwap(input);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');

  const { data, error } = await supabase.rpc('cancel_shift_swap', {
    p_swap_id: input.swapId,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return data as ShiftSwapRequestData;
}

// Payroll
export async function refreshPayrollPeriod(
  periodId?: string | null,
): Promise<DbPayrollPeriod | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.refreshPayrollPeriod(periodId);
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase.rpc('refresh_payroll_period', {
    p_period_id: periodId || null,
  });
  if (error) throw error;
  return (data as DbPayrollPeriod | null) || null;
}

export async function fetchCurrentPayrollPeriod(
  organizationId: string,
): Promise<DbPayrollPeriod | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchCurrentPayrollPeriod();
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase
    .from('payroll_periods')
    .select('*')
    .eq('organization_id', organizationId)
    .order('starts_on', { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0) return null;
  return data[0] as DbPayrollPeriod;
}

export async function fetchPayrollLines(periodId: string): Promise<DbPayrollLine[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchPayrollLines(periodId);
  if (!hasSupabase || !supabase) return [];
  const { data, error } = await supabase
    .from('payroll_lines')
    .select('*')
    .eq('period_id', periodId)
    .order('employee_id');
  if (error) throw error;
  return (data || []) as DbPayrollLine[];
}

export async function lockPayroll(periodId: string): Promise<DbPayrollPeriod | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.lockPayroll(periodId);
  if (!hasSupabase || !supabase) return null;
  const { data, error } = await supabase.rpc('lock_payroll_period', {
    p_period_id: periodId,
  });
  if (error) throw error;
  return (data as DbPayrollPeriod | null) || null;
}

// Audit Log helper
export async function logAudit(
  organizationId: string,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  if (isMockAcceptanceEnabled()) return;
  if (!hasSupabase || !supabase) return;
  try {
    await supabase.from('audit_logs').insert({
      organization_id: organizationId,
      actor_id: actorId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata: metadata || {},
    });
  } catch (err) {
    console.warn('Failed to insert audit log:', err);
  }
}
