/// <reference types="vite/client" />

import { supabase, hasSupabase } from './supabase';
import type { DbWageHistoryRow, MockAcceptanceAdapter } from './mock-acceptance-store';

export type { DbWageHistoryRow, MockAcceptanceAdapter };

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

export interface DbPayrollLine {
  id: string;
  period_id: string;
  organization_id: string;
  employee_id: string;
  regular_minutes: number;
  overtime_minutes: number;
  holiday_minutes?: number;
  pending_minutes: number;
  base_amount: number;
  overtime_amount?: number;
  holiday_amount?: number;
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

export interface ApprovalItemData {
  id: string;
  explanationId?: string;
  shiftId: string;
  employeeId: string;
  employeeName: string;
  kind: 'exception' | 'overtime';
  typeLabel: string;
  dateStr: string;
  shiftTime: string;
  actualTimes?: string;
  evidence: string;
  reason: string;
  requestedPayable: string;
  proposedMinutes?: number;
  status: 'pending' | 'approved' | 'rejected';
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
}

export interface ProvisionStaffResult {
  profile: DbProfile;
  employeeCode: string;
  temporaryPassword: string;
}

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
  if (identifier.includes('@')) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizeLoginId(identifier),
      password: pass,
    });
    if (error) throw error;
    return data;
  }

  const { data: loginData, error: loginError } = await supabase.functions.invoke('employee-login', {
    body: { employeeCode: identifier.toUpperCase(), password: pass },
  });
  if (loginError || !loginData?.access_token || !loginData?.refresh_token) {
    throw new Error('Invalid login credentials');
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: loginData.access_token,
    refresh_token: loginData.refresh_token,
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

export async function provisionStaff(
  staff: ProvisionStaffInput,
): Promise<ProvisionStaffResult> {
  const mock = await getMockAdapter();
  if (mock) return mock.provisionStaff(staff);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.functions.invoke('admin-staff', {
    body: { action: 'create', staff },
  });
  if (error) throw error;
  if (!data?.profile || !data?.temporaryPassword) {
    throw new Error(data?.error || 'Không tạo được tài khoản nhân viên');
  }
  return data as ProvisionStaffResult;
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
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.functions.invoke('admin-staff', {
    body: { action: 'bulk_create', staff },
  });
  if (error) throw error;
  if (!data) throw new Error('Không nhận được kết quả tạo tài khoản hàng loạt');
  return data;
}

export async function resetStaffPassword(employeeCode: string) {
  const mock = await getMockAdapter();
  if (mock) return mock.resetStaffPassword(employeeCode);
  if (!hasSupabase || !supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.functions.invoke('admin-staff', {
    body: { action: 'reset_password', employeeCode },
  });
  if (error) throw error;
  if (!data?.temporaryPassword) throw new Error(data?.error || 'Không reset được mật khẩu');
  return data as { employeeCode: string; temporaryPassword: string };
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

export async function fetchAttendanceShift(
  employeeId: string,
): Promise<DbShift | null> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchAttendanceShift(employeeId);
  if (!hasSupabase || !supabase) return null;

  const nowMs = Date.now();
  const minIso = new Date(nowMs - 18 * 3600 * 1000).toISOString();
  const maxIso = new Date(nowMs + 18 * 3600 * 1000).toISOString();

  const { data, error } = await supabase
    .from('shifts')
    .select('*')
    .eq('employee_id', employeeId)
    .neq('status', 'cancelled')
    .gte('ends_at', minIso)
    .lte('starts_at', maxIso)
    .order('starts_at');

  if (error || !data || data.length === 0) return null;
  const shifts = data as DbShift[];

  const inProgress = shifts.find(
    (shift) =>
      shift.status === 'in_progress' &&
      nowMs <= new Date(shift.ends_at).getTime() + 6 * 3600 * 1000,
  );
  if (inProgress) return inProgress;

  const punchable = shifts.find((shift) => {
    if (shift.status === 'completed' || shift.status === 'approved') return false;
    const starts = new Date(shift.starts_at).getTime() - 2 * 3600 * 1000;
    const ends = new Date(shift.ends_at).getTime() + 6 * 3600 * 1000;
    return nowMs >= starts && nowMs <= ends;
  });
  if (punchable) return punchable;

  return (
    shifts.find((shift) => new Date(shift.starts_at).getTime() >= nowMs) ||
    shifts[shifts.length - 1] ||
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

export async function fetchPendingApprovals(
  organizationId: string,
): Promise<ApprovalItemData[]> {
  const mock = await getMockAdapter();
  if (mock) return mock.fetchPendingApprovals();
  if (!hasSupabase || !supabase) return [];

  const items: ApprovalItemData[] = [];

  const { data: ots } = await supabase
    .from('overtime_requests')
    .select('*, profiles(full_name), shifts(starts_at, ends_at)')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });

  if (ots) {
    for (const ot of ots) {
      const shift = ot.shifts as { starts_at?: string; ends_at?: string } | null;
      const profile = ot.profiles as { full_name?: string } | null;
      const sStart = shift?.starts_at ? new Date(shift.starts_at) : new Date();
      const sEnd = shift?.ends_at ? new Date(shift.ends_at) : new Date();
      items.push({
        id: ot.id,
        shiftId: ot.shift_id,
        employeeId: ot.employee_id,
        employeeName: profile?.full_name || 'Nhân viên',
        kind: 'overtime',
        typeLabel: 'Tăng ca (OT)',
        dateStr: sStart.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }),
        shiftTime: `${sStart.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}–${sEnd.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        evidence: `Đề xuất +${ot.requested_minutes || 0} phút`,
        reason: ot.reason || 'Checkout sau giờ ca',
        requestedPayable: `+${Math.round((ot.requested_minutes || 0) / 6) / 10}h`,
        proposedMinutes: ot.requested_minutes || 0,
        status:
          ot.status === 'submitted' || ot.status === 'open'
            ? 'pending'
            : (ot.status as 'approved' | 'rejected'),
      });
    }
  }

  const { data: excs } = await supabase
    .from('attendance_exceptions')
    .select('*, profiles(full_name), shifts(starts_at, ends_at)')
    .eq('organization_id', organizationId)
    .neq('kind', 'unscheduled_overtime')
    .order('detected_at', { ascending: false });

  const excIds = (excs || []).map((e) => e.id as string);
  const explMap = new Map<string, { id: string; message: string }>();
  if (excIds.length > 0) {
    const { data: expls } = await supabase
      .from('explanations')
      .select('id, exception_id, message, status')
      .in('exception_id', excIds)
      .in('status', ['open', 'submitted'])
      .order('submitted_at', { ascending: false });
    for (const expl of expls || []) {
      const k = expl.exception_id as string;
      if (!explMap.has(k)) {
        explMap.set(k, { id: expl.id as string, message: expl.message as string });
      }
    }
  }

  if (excs) {
    for (const exc of excs) {
      const shift = exc.shifts as { starts_at?: string; ends_at?: string } | null;
      const profile = exc.profiles as { full_name?: string } | null;
      const expl = explMap.get(exc.id as string);
      const sStart = shift?.starts_at ? new Date(shift.starts_at) : new Date();
      const sEnd = shift?.ends_at ? new Date(shift.ends_at) : new Date();
      const typeLabel =
        exc.kind === 'late'
          ? 'Đi trễ'
          : exc.kind === 'early_leave'
            ? 'Về sớm'
            : exc.kind === 'outside_geofence'
              ? 'Ngoài vùng shop'
              : exc.kind === 'low_gps_accuracy'
                ? 'GPS chưa đủ chính xác'
                : 'Chưa đủ lượt chấm';
      items.push({
        id: exc.id,
        explanationId: expl?.id,
        shiftId: exc.shift_id,
        employeeId: exc.employee_id,
        employeeName: profile?.full_name || 'Nhân viên',
        kind: 'exception',
        typeLabel,
        dateStr: sStart.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }),
        shiftTime: `${sStart.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}–${sEnd.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        evidence: exc.minutes ? `${exc.minutes} phút` : 'Hệ thống phát hiện',
        reason: expl ? expl.message : 'Hệ thống tự động phát hiện',
        requestedPayable: expl ? 'Khôi phục công theo giải trình' : 'Cần xem xét',
        proposedMinutes: exc.minutes || 0,
        status:
          exc.status === 'open' || exc.status === 'submitted'
            ? 'pending'
            : (exc.status as 'approved' | 'rejected'),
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
): Promise<void> {
  const mock = await getMockAdapter();
  if (mock) {
    mock.reviewApproval(item, approved);
    return;
  }
  if (!hasSupabase || !supabase) return;

  if (item.kind === 'overtime') {
    const { error } = await supabase.rpc('review_overtime', {
      p_ot_id: item.id,
      p_decision: approved ? 'approved' : 'rejected',
      p_approved_minutes: approved ? item.proposedMinutes || 0 : 0,
      p_note: approved ? 'Duyệt từ MEEHOA TIME' : 'Từ chối từ MEEHOA TIME',
    });
    if (error) throw error;
  } else if (item.explanationId) {
    const { error } = await supabase.rpc('review_explanation', {
      p_explanation_id: item.explanationId,
      p_decision: approved ? 'approved' : 'rejected',
      p_payable_start: null,
      p_payable_end: null,
      p_review_note: approved
        ? 'Duyệt giải trình từ MEEHOA TIME'
        : 'Từ chối giải trình từ MEEHOA TIME',
    });
    if (error) throw error;
  } else {
    const { error } = await supabase.rpc('review_attendance_exception', {
      p_exception_id: item.id,
      p_decision: approved ? 'approved' : 'rejected',
      p_review_note: approved
        ? 'Duyệt và khôi phục Payable từ MEEHOA TIME'
        : 'Từ chối từ MEEHOA TIME',
    });
    if (error) throw error;
  }

  await logAudit(organizationId, actorId, approved ? 'approve' : 'reject', item.kind, item.id, {
    itemKind: item.kind,
    employeeId: item.employeeId,
  });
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
