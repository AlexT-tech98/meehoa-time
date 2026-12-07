import { distanceMeters } from './time-engine';
import type {
  ApprovalItemData,
  DbAttendanceEvent,
  DbLocation,
  DbPayrollLine,
  DbPayrollPeriod,
  DbProfile,
  DbSettings,
  DbShift,
  EmployeeExceptionItem,
  ProvisionStaffInput,
  ProvisionStaffResult,
} from './data-service';

export interface DbAttendanceExceptionRow {
  id: string;
  organization_id: string;
  employee_id: string;
  shift_id: string;
  kind:
    | 'late'
    | 'early_leave'
    | 'missing_check_in'
    | 'missing_check_out'
    | 'outside_geofence'
    | 'low_gps_accuracy'
    | 'unscheduled_overtime'
    | 'unscheduled_work'
    | 'duplicate_attendance';
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
  minutes: number | null;
  detected_at: string;
  resolved_at: string | null;
}

export interface DbExplanationRow {
  id: string;
  organization_id: string;
  exception_id: string;
  employee_id: string;
  message: string;
  proposed_start: string | null;
  proposed_end: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
  submitted_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface DbOvertimeRow {
  id: string;
  organization_id: string;
  shift_id: string;
  employee_id: string;
  requested_minutes: number;
  approved_minutes: number | null;
  reason: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected' | 'cancelled';
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface DbWageHistoryRow {
  id: string;
  organization_id: string;
  employee_id: string;
  payroll_type: 'hourly' | 'monthly';
  hourly_rate: number;
  monthly_salary: number;
  effective_date: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

export interface MockState {
  organizationId: string;
  timezone: string;
  location: DbLocation;
  settings: DbSettings;
  profiles: DbProfile[];
  passwords: Record<string, string>;
  shifts: DbShift[];
  attendanceEvents: DbAttendanceEvent[];
  attendanceExceptions: DbAttendanceExceptionRow[];
  explanations: DbExplanationRow[];
  overtimeRequests: DbOvertimeRow[];
  payrollPeriods: DbPayrollPeriod[];
  payrollLines: DbPayrollLine[];
  wageHistories: DbWageHistoryRow[];
  auditLogs: Array<{ action: string; entityType: string; entityId: string; at: string }>;
  currentUserId: string | null;
  nowOverrideMs: number | null;
  networkDropMode: 'before_commit' | 'after_commit' | null;
}

const ORG_ID = '512a620d-c36f-4bc2-8df9-c81f32892dbe';
const LOC_ID = 'loc-meehoa-binhthanh';
export const MOCK_OWNER_ID = 'f0c15af6-68b8-466f-a08d-0f22a32b5554';
export const MOCK_EMP1_ID = '11111111-1111-4111-8111-111111111101';
export const MOCK_EMP2_ID = '11111111-1111-4111-8111-111111111102';

function vnLocalIsoDate(ms: number): string {
  const vnMs = ms + 7 * 3600 * 1000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function monthBoundsFromDateStr(dateStr: string): { startsOn: string; endsOn: string } {
  const [y, m] = dateStr.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    startsOn: `${y}-${String(m).padStart(2, '0')}-01`,
    endsOn: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createInitialMockState(referenceNowMs = Date.now()): MockState {
  const vnDate = new Date(referenceNowMs + 7 * 3600 * 1000);
  const vnHour = vnDate.getUTCHours();
  const todayIso = vnLocalIsoDate(referenceNowMs);
  const yesterdayIso = vnLocalIsoDate(referenceNowMs - 24 * 3600 * 1000);
  const twoDaysAgoIso = vnLocalIsoDate(referenceNowMs - 2 * 24 * 3600 * 1000);
  const tomorrowIso = vnLocalIsoDate(referenceNowMs + 24 * 3600 * 1000);
  const overnightStartIso = vnHour < 6 ? yesterdayIso : todayIso;
  const overnightEndIso = vnHour < 6 ? todayIso : tomorrowIso;

  const shiftOvernightId = 'shift-mock-overnight';
  const shiftMissedId = 'shift-mock-missed';
  const shiftTodayNv2Id = 'shift-mock-nv2-today';

  const shifts: DbShift[] = [
    {
      id: shiftMissedId,
      organization_id: ORG_ID,
      employee_id: MOCK_EMP1_ID,
      location_id: LOC_ID,
      starts_at: `${twoDaysAgoIso}T08:00:00+07:00`,
      ends_at: `${twoDaysAgoIso}T12:00:00+07:00`,
      break_minutes: 0,
      note: 'Ca sáng (quên check-out mẫu)',
      status: 'in_progress',
      payable_start: `${twoDaysAgoIso}T08:00:00+07:00`,
      payable_end: null,
      regular_minutes: 0,
      overtime_minutes: 0,
      pending_minutes: 240,
      source: 'manual',
    },
    {
      id: shiftOvernightId,
      organization_id: ORG_ID,
      employee_id: MOCK_EMP1_ID,
      location_id: LOC_ID,
      starts_at: `${overnightStartIso}T22:00:00+07:00`,
      ends_at: `${overnightEndIso}T02:00:00+07:00`,
      break_minutes: 0,
      note: 'Ca đêm hoa sự kiện (qua nửa đêm)',
      status: 'scheduled',
      payable_start: null,
      payable_end: null,
      regular_minutes: 0,
      overtime_minutes: 0,
      pending_minutes: 0,
      source: 'manual',
    },
    {
      id: shiftTodayNv2Id,
      organization_id: ORG_ID,
      employee_id: MOCK_EMP2_ID,
      location_id: LOC_ID,
      starts_at: `${todayIso}T08:00:00+07:00`,
      ends_at: `${todayIso}T16:00:00+07:00`,
      break_minutes: 0,
      note: 'Ca hành chính',
      status: 'completed',
      payable_start: `${todayIso}T08:00:00+07:00`,
      payable_end: `${todayIso}T16:00:00+07:00`,
      regular_minutes: 480,
      overtime_minutes: 0,
      pending_minutes: 0,
      source: 'manual',
    },
  ];

  const attendanceEvents: DbAttendanceEvent[] = [
    {
      id: 'evt-mock-missed-in',
      organization_id: ORG_ID,
      employee_id: MOCK_EMP1_ID,
      shift_id: shiftMissedId,
      event: 'check_in',
      occurred_at: `${twoDaysAgoIso}T08:00:00+07:00`,
      client_occurred_at: `${twoDaysAgoIso}T08:00:00+07:00`,
      latitude: 10.7932193,
      longitude: 106.7037517,
      accuracy_meters: 15,
      distance_meters: 0,
      within_geofence: true,
      device_id: null,
      idempotency_key: 'seed-missed-in',
      user_agent: 'MockTest/1.0',
      exception_note: null,
    },
    {
      id: 'evt-mock-nv2-in',
      organization_id: ORG_ID,
      employee_id: MOCK_EMP2_ID,
      shift_id: shiftTodayNv2Id,
      event: 'check_in',
      occurred_at: `${todayIso}T08:00:00+07:00`,
      client_occurred_at: `${todayIso}T08:00:00+07:00`,
      latitude: 10.7932193,
      longitude: 106.7037517,
      accuracy_meters: 12,
      distance_meters: 0,
      within_geofence: true,
      device_id: null,
      idempotency_key: 'seed-nv2-in',
      user_agent: 'MockTest/1.0',
      exception_note: null,
    },
    {
      id: 'evt-mock-nv2-out',
      organization_id: ORG_ID,
      employee_id: MOCK_EMP2_ID,
      shift_id: shiftTodayNv2Id,
      event: 'check_out',
      occurred_at: `${todayIso}T16:00:00+07:00`,
      client_occurred_at: `${todayIso}T16:00:00+07:00`,
      latitude: 10.7932193,
      longitude: 106.7037517,
      accuracy_meters: 12,
      distance_meters: 0,
      within_geofence: true,
      device_id: null,
      idempotency_key: 'seed-nv2-out',
      user_agent: 'MockTest/1.0',
      exception_note: null,
    },
  ];

  return {
    organizationId: ORG_ID,
    timezone: 'Asia/Ho_Chi_Minh',
    location: {
      id: LOC_ID,
      organization_id: ORG_ID,
      name: 'Meehoasg - Tiệm Hoa Tươi Bình Thạnh',
      latitude: 10.7932193,
      longitude: 106.7037517,
      radius_meters: 120,
      active: true,
    },
    settings: {
      organization_id: ORG_ID,
      grace_minutes: 5,
      require_geofence: true,
      require_ot_approval: true,
      hold_incomplete_attendance: true,
      standard_monthly_days: 26,
      standard_daily_hours: 8,
      rounding_minutes: 0,
      max_gps_accuracy_meters: 150,
    },
    profiles: [
      {
        id: MOCK_OWNER_ID,
        organization_id: ORG_ID,
        employee_code: 'QL01',
        full_name: 'Chủ cửa hàng MEEHOA',
        email: 'ql01@auth.meehoasg.com',
        phone: '0901000001',
        role: 'owner',
        active: true,
        payroll_type: 'monthly',
        hourly_rate: 0,
        monthly_salary: 15000000,
        effective_date: '2026-09-01',
        location_id: LOC_ID,
      },
      {
        id: MOCK_EMP1_ID,
        organization_id: ORG_ID,
        employee_code: 'NV01',
        full_name: 'Nguyễn Thị Linh',
        email: 'nv01@auth.meehoasg.com',
        phone: '0901000002',
        role: 'employee',
        active: true,
        payroll_type: 'hourly',
        hourly_rate: 25000,
        monthly_salary: 0,
        effective_date: '2026-09-01',
        location_id: LOC_ID,
      },
      {
        id: MOCK_EMP2_ID,
        organization_id: ORG_ID,
        employee_code: 'NV02',
        full_name: 'Trần Gia Huy',
        email: 'nv02@auth.meehoasg.com',
        phone: '0901000003',
        role: 'employee',
        active: true,
        payroll_type: 'monthly',
        hourly_rate: 0,
        monthly_salary: 7800000,
        effective_date: '2026-09-01',
        location_id: LOC_ID,
      },
    ],
    passwords: {
      QL01: '123456',
      NV01: '123456',
      NV02: '123456',
    },
    shifts,
    attendanceEvents,
    attendanceExceptions: [
      {
        id: 'exc-mock-missed-out',
        organization_id: ORG_ID,
        employee_id: MOCK_EMP1_ID,
        shift_id: shiftMissedId,
        kind: 'missing_check_out',
        status: 'open',
        minutes: 240,
        detected_at: `${twoDaysAgoIso}T18:05:00+07:00`,
        resolved_at: null,
      },
    ],
    explanations: [],
    overtimeRequests: [],
    payrollPeriods: [],
    payrollLines: [],
    wageHistories: [],
    auditLogs: [],
    currentUserId: null,
    nowOverrideMs: null,
    networkDropMode: null,
  };
}

const MOCK_STORAGE_KEY = 'meehoa_mock_acceptance_state_v1';

function loadInitialMockState(): MockState {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(MOCK_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as MockState;
    } catch {
      // ignore invalid stored state
    }
  }
  return createInitialMockState();
}

function persistMockState(): void {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota/storage errors
    }
  }
}

let state: MockState = loadInitialMockState();

export function resetMockState(options?: { emptyOperational?: boolean; nowMs?: number }): MockState {
  const nowMs = options?.nowMs ?? Date.now();
  state = createInitialMockState(nowMs);
  if (options?.emptyOperational) {
    state.shifts = [];
    state.attendanceEvents = [];
    state.attendanceExceptions = [];
    state.explanations = [];
    state.overtimeRequests = [];
    state.payrollPeriods = [];
    state.payrollLines = [];
  }
  state.nowOverrideMs = options?.nowMs ?? null;
  persistMockState();
  return state;
}

export function getMockState(): MockState {
  return state;
}

export function setMockNow(isoOrMs: string | number | null): void {
  if (isoOrMs === null) {
    state.nowOverrideMs = null;
    return;
  }
  state.nowOverrideMs = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime();
}

export function setMockNetworkDropNext(mode: 'before_commit' | 'after_commit' | null): void {
  state.networkDropMode = mode;
}

function nowMs(): number {
  return state.nowOverrideMs ?? Date.now();
}

function nowIso(): string {
  return new Date(nowMs()).toISOString();
}

function currentActor(): DbProfile | null {
  if (!state.currentUserId) return null;
  return state.profiles.find((p) => p.id === state.currentUserId && p.active) ?? null;
}

function requireActor(): DbProfile {
  const actor = currentActor();
  if (!actor) throw new Error('AUTH_REQUIRED');
  return actor;
}

function isManagerRole(role: DbProfile['role']): boolean {
  return role === 'owner' || role === 'admin';
}

function isShiftInLockedPeriod(startsAtIso: string): boolean {
  const shiftDate = vnLocalIsoDate(new Date(startsAtIso).getTime());
  return state.payrollPeriods.some(
    (pp) =>
      (pp.status === 'locked' || pp.status === 'paid') &&
      shiftDate >= pp.starts_on &&
      shiftDate <= pp.ends_on,
  );
}

export function mockGetSession() {
  const actor = currentActor();
  if (!actor) return null;
  return {
    access_token: `mock-access-${actor.id}`,
    refresh_token: `mock-refresh-${actor.id}`,
    user: { id: actor.id, email: actor.email || '' },
  };
}

export function mockSignIn(loginId: string, pass: string) {
  const raw = loginId.trim();
  const profile = raw.includes('@')
    ? state.profiles.find((p) => (p.email || '').toLowerCase() === raw.toLowerCase() && p.active)
    : state.profiles.find((p) => (p.employee_code || '').toUpperCase() === raw.toUpperCase() && p.active);

  if (!profile) throw new Error('Invalid login credentials');
  const code = (profile.employee_code || '').toUpperCase();
  if (state.passwords[code] !== pass) throw new Error('Invalid login credentials');
  state.currentUserId = profile.id;
  return { session: mockGetSession(), user: mockGetSession()!.user };
}

export function mockSignInDemo(employeeCode: string) {
  const normalized = employeeCode.trim().toUpperCase();
  const profile = state.profiles.find(
    (p) => (p.employee_code || '').toUpperCase() === normalized && p.active,
  );
  if (!profile) throw new Error('Invalid login credentials');
  state.currentUserId = profile.id;
  const session = mockGetSession();
  return { session, user: session!.user };
}

export function mockSignOut() {
  state.currentUserId = null;
}

export function mockFetchProfile(userId: string): DbProfile | null {
  const actor = currentActor();
  if (!actor) return null;
  if (actor.id !== userId && !isManagerRole(actor.role)) return null;
  return state.profiles.find((p) => p.id === userId) ?? null;
}

export function mockFetchStaffProfiles(): DbProfile[] {
  const actor = currentActor();
  if (!actor) return [];
  const rows = isManagerRole(actor.role)
    ? state.profiles.filter((p) => p.active)
    : state.profiles.filter((p) => p.active && p.id === actor.id);
  return [...rows].sort((a, b) => (a.employee_code || '').localeCompare(b.employee_code || ''));
}

export function mockUpdateStaffProfile(profileId: string, updates: Partial<DbProfile>): DbProfile {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');
  const idx = state.profiles.findIndex((p) => p.id === profileId);
  if (idx < 0) throw new Error('EMPLOYEE_NOT_FOUND');
  const cur = state.profiles[idx];
  const nextType = updates.payroll_type ?? cur.payroll_type;
  const next: DbProfile = {
    ...cur,
    ...updates,
    payroll_type: nextType,
    hourly_rate:
      nextType === 'hourly' ? Math.max(0, Number(updates.hourly_rate ?? cur.hourly_rate ?? 0)) : 0,
    monthly_salary:
      nextType === 'monthly'
        ? Math.max(0, Number(updates.monthly_salary ?? cur.monthly_salary ?? 0))
        : 0,
  };
  state.profiles[idx] = next;

  if (
    updates.payroll_type !== undefined ||
    updates.hourly_rate !== undefined ||
    updates.monthly_salary !== undefined ||
    updates.effective_date !== undefined
  ) {
    state.wageHistories.unshift({
      id: uid('wh'),
      organization_id: state.organizationId,
      employee_id: next.id,
      payroll_type: next.payroll_type,
      hourly_rate: Number(next.hourly_rate ?? 0),
      monthly_salary: Number(next.monthly_salary ?? 0),
      effective_date: next.effective_date || vnLocalIsoDate(nowMs()),
      note: 'Điều chỉnh mức lương từ MEEHOA TIME',
      created_by: actor.id,
      created_at: nowIso(),
    });
  }
  return next;
}

export function mockProvisionStaff(staff: ProvisionStaffInput): ProvisionStaffResult {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('MANAGER_REQUIRED');
  const code = staff.employeeCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code || !staff.fullName.trim()) throw new Error('INVALID_EMPLOYEE_DATA');
  if (staff.role === 'admin' && actor.role !== 'owner') {
    throw new Error('OWNER_REQUIRED_TO_CREATE_ADMIN');
  }
  if (state.profiles.some((p) => (p.employee_code || '').toUpperCase() === code)) {
    throw new Error('EMPLOYEE_CODE_ALREADY_EXISTS');
  }
  const temporaryPassword = staff.password?.trim() || 'Meehoa@Test123';
  const profile: DbProfile = {
    id: uid('emp'),
    organization_id: state.organizationId,
    employee_code: code,
    full_name: staff.fullName.trim(),
    email: `${code.toLowerCase()}@auth.meehoasg.com`,
    phone: staff.phone || null,
    role: staff.role,
    active: true,
    payroll_type: staff.payrollType,
    hourly_rate: staff.payrollType === 'hourly' ? Number(staff.hourlyRate || 0) : 0,
    monthly_salary: staff.payrollType === 'monthly' ? Number(staff.monthlySalary || 0) : 0,
    effective_date: staff.effectiveDate || vnLocalIsoDate(nowMs()),
    location_id: state.location.id,
  };
  state.profiles.push(profile);
  state.passwords[code] = temporaryPassword;
  return { profile, employeeCode: code, temporaryPassword };
}

export function mockResetStaffPassword(employeeCode: string) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('MANAGER_REQUIRED');
  const code = employeeCode.trim().toUpperCase();
  const profile = state.profiles.find((p) => (p.employee_code || '').toUpperCase() === code);
  if (!profile) throw new Error('EMPLOYEE_NOT_FOUND');
  if ((profile.role === 'owner' || profile.role === 'admin') && actor.role !== 'owner') {
    throw new Error('OWNER_REQUIRED_FOR_PRIVILEGED_RESET');
  }
  const temporaryPassword = 'Meehoa@Reset123';
  state.passwords[code] = temporaryPassword;
  return { employeeCode: code, temporaryPassword };
}

export function mockFetchShopLocation(): DbLocation | null {
  return currentActor() ? state.location : null;
}

export function mockUpdateShopLocation(updates: Partial<DbLocation>) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');
  state.location = { ...state.location, ...updates };
}

export function mockFetchShopSettings(): DbSettings | null {
  return currentActor() ? state.settings : null;
}

export function mockUpdateShopSettings(updates: Partial<DbSettings>) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');
  state.settings = { ...state.settings, ...updates };
}

export function mockFetchWageHistories(): DbWageHistoryRow[] {
  const actor = currentActor();
  if (!actor) return [];
  if (isManagerRole(actor.role)) return [...state.wageHistories];
  return state.wageHistories.filter((w) => w.employee_id === actor.id);
}

export function mockFetchAttendanceForShift(shiftId: string): DbAttendanceEvent[] {
  const actor = currentActor();
  if (!actor) return [];
  return state.attendanceEvents
    .filter(
      (e) =>
        e.shift_id === shiftId &&
        (e.employee_id === actor.id || isManagerRole(actor.role)),
    )
    .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());
}

export function mockFetchTodayAttendance(employeeId: string): DbAttendanceEvent[] {
  const actor = currentActor();
  if (!actor) return [];
  if (actor.id !== employeeId && !isManagerRole(actor.role)) return [];
  const startOfDayMs = new Date(`${vnLocalIsoDate(nowMs())}T00:00:00+07:00`).getTime();
  return state.attendanceEvents
    .filter((e) => e.employee_id === employeeId && new Date(e.occurred_at).getTime() >= startOfDayMs)
    .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
}

export function mockFetchAttendanceShift(employeeId: string): DbShift | null {
  const actor = currentActor();
  if (!actor) return null;
  if (actor.id !== employeeId && !isManagerRole(actor.role)) return null;

  const curMs = nowMs();
  const minMs = curMs - 18 * 3600 * 1000;
  const maxMs = curMs + 18 * 3600 * 1000;
  const candidates = state.shifts
    .filter(
      (s) =>
        s.employee_id === employeeId &&
        s.status !== 'cancelled' &&
        new Date(s.ends_at).getTime() >= minMs &&
        new Date(s.starts_at).getTime() <= maxMs,
    )
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  if (candidates.length === 0) return null;

  const inProgress = candidates.find(
    (s) =>
      s.status === 'in_progress' &&
      curMs <= new Date(s.ends_at).getTime() + 6 * 3600 * 1000,
  );
  if (inProgress) return inProgress;

  const punchable = candidates.find((s) => {
    if (s.status === 'completed' || s.status === 'approved') return false;
    const sMs = new Date(s.starts_at).getTime() - 2 * 3600 * 1000;
    const eMs = new Date(s.ends_at).getTime() + 6 * 3600 * 1000;
    return curMs >= sMs && curMs <= eMs;
  });
  if (punchable) return punchable;

  const upcoming = candidates.find((s) => new Date(s.starts_at).getTime() >= curMs);
  return upcoming ?? candidates[candidates.length - 1] ?? null;
}

export function mockCaptureAttendance(input: {
  shiftId: string;
  event: 'check_in' | 'check_out';
  lat: number;
  lng: number;
  accuracy: number;
  idempotencyKey: string;
  userAgent?: string;
  note?: string;
}): DbAttendanceEvent {
  const actor = requireActor();

  if (state.networkDropMode === 'before_commit') {
    state.networkDropMode = null;
    throw new TypeError('Failed to fetch');
  }

  const existingByKey = state.attendanceEvents.find(
    (e) => e.idempotency_key === input.idempotencyKey && e.employee_id === actor.id,
  );
  if (existingByKey) {
    if (state.networkDropMode === 'after_commit') {
      state.networkDropMode = null;
      throw new TypeError('Failed to fetch');
    }
    return existingByKey;
  }

  const shift = state.shifts.find(
    (s) =>
      s.id === input.shiftId &&
      s.employee_id === actor.id &&
      s.organization_id === actor.organization_id &&
      s.status !== 'cancelled',
  );
  if (!shift) throw new Error('SHIFT_NOT_FOUND_OR_ACCESS_DENIED');

  if (isShiftInLockedPeriod(shift.starts_at)) {
    throw new Error('PAYROLL_PERIOD_LOCKED');
  }

  const curMs = nowMs();
  const sMs = new Date(shift.starts_at).getTime();
  const eMs = new Date(shift.ends_at).getTime();
  if (curMs < sMs - 2 * 3600 * 1000 || curMs > eMs + 6 * 3600 * 1000) {
    throw new Error('SHIFT_OUTSIDE_ALLOWED_WINDOW');
  }

  if (input.lat == null || input.lng == null || Number.isNaN(input.lat) || Number.isNaN(input.lng)) {
    throw new Error('GPS_REQUIRED');
  }
  const maxAcc = state.settings.max_gps_accuracy_meters || 150;
  if (!input.accuracy || input.accuracy <= 0 || input.accuracy > maxAcc) {
    throw new Error('GPS_ACCURACY_TOO_LOW');
  }

  const dist = distanceMeters(
    { lat: state.location.latitude, lng: state.location.longitude },
    { lat: input.lat, lng: input.lng },
  );
  const within = dist <= (state.location.radius_meters || 120);
  if (state.settings.require_geofence && !within) {
    throw new Error('OUTSIDE_GEOFENCE');
  }

  const shiftEvents = state.attendanceEvents
    .filter((e) => e.shift_id === shift.id && e.employee_id === actor.id)
    .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
  const last = shiftEvents[0];

  if (input.event === 'check_in') {
    if (last?.event === 'check_in') {
      if (curMs - new Date(last.occurred_at).getTime() <= 30000) return last;
      throw new Error('ALREADY_CHECKED_IN');
    }
    if (last?.event === 'check_out') throw new Error('SHIFT_ALREADY_COMPLETED');
  } else {
    if (!last) throw new Error('CHECK_IN_REQUIRED');
    if (last.event === 'check_out') {
      if (curMs - new Date(last.occurred_at).getTime() <= 30000) return last;
      throw new Error('ALREADY_CHECKED_OUT');
    }
  }

  const occurredAt = new Date(curMs).toISOString();
  const eventRow: DbAttendanceEvent = {
    id: uid('evt'),
    organization_id: shift.organization_id,
    employee_id: actor.id,
    shift_id: shift.id,
    event: input.event,
    occurred_at: occurredAt,
    client_occurred_at: occurredAt,
    latitude: input.lat,
    longitude: input.lng,
    accuracy_meters: input.accuracy,
    distance_meters: dist,
    within_geofence: within,
    device_id: null,
    idempotency_key: input.idempotencyKey,
    user_agent: input.userAgent || null,
    exception_note: input.note || null,
  };
  state.attendanceEvents.push(eventRow);

  const grace = state.settings.grace_minutes ?? 5;
  if (input.event === 'check_in') {
    const lateMins = Math.max(0, Math.floor((curMs - sMs) / 60000));
    if (lateMins > grace) {
      upsertException(shift, 'late', lateMins);
    }
    shift.status = 'in_progress';
    shift.payable_start =
      lateMins <= grace
        ? shift.starts_at
        : new Date(Math.max(curMs, sMs)).toISOString();
  } else {
    const checkIn = shiftEvents.find((e) => e.event === 'check_in')!;
    const checkInMs = new Date(checkIn.occurred_at).getTime();
    const lateMins = Math.max(0, Math.floor((checkInMs - sMs) / 60000));
    const earlyMins = Math.max(0, Math.floor((eMs - curMs) / 60000));
    const effectiveStartMs = lateMins <= grace && earlyMins === 0 ? sMs : Math.max(checkInMs, sMs);
    const effectiveEndMs = Math.min(curMs, eMs);
    const regularMins = Math.max(
      0,
      Math.floor((effectiveEndMs - effectiveStartMs) / 60000) -
        (shift.break_minutes || 0),
    );
    if (earlyMins > grace) {
      upsertException(shift, 'early_leave', earlyMins);
    }

    shift.status = 'completed';
    shift.payable_start = new Date(effectiveStartMs).toISOString();
    shift.payable_end = new Date(effectiveEndMs).toISOString();
    shift.regular_minutes = regularMins;
    shift.overtime_minutes = 0;
    shift.pending_minutes = 0;
  }

  state.auditLogs.push({
    action: input.event,
    entityType: 'attendance_event',
    entityId: eventRow.id,
    at: occurredAt,
  });

  if (state.networkDropMode === 'after_commit') {
    state.networkDropMode = null;
    throw new TypeError('Failed to fetch');
  }

  return eventRow;
}

function upsertException(
  shift: DbShift,
  kind: DbAttendanceExceptionRow['kind'],
  minutes: number | null,
) {
  const existing = state.attendanceExceptions.find(
    (e) => e.shift_id === shift.id && e.kind === kind,
  );
  if (existing) {
    existing.minutes = minutes;
    existing.status = 'open';
    existing.resolved_at = null;
    return existing;
  }
  const row: DbAttendanceExceptionRow = {
    id: uid('exc'),
    organization_id: shift.organization_id,
    employee_id: shift.employee_id,
    shift_id: shift.id,
    kind,
    status: 'open',
    minutes,
    detected_at: nowIso(),
    resolved_at: null,
  };
  state.attendanceExceptions.push(row);
  return row;
}

export function mockFetchShiftsForRange(
  startIso: string,
  endIso: string,
  employeeId?: string,
): DbShift[] {
  const actor = currentActor();
  if (!actor) return [];
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  return state.shifts
    .filter((s) => {
      if (s.status === 'cancelled') return false;
      if (!isManagerRole(actor.role) && s.employee_id !== actor.id) return false;
      if (employeeId && s.employee_id !== employeeId) return false;
      const sMs = new Date(s.starts_at).getTime();
      return sMs >= startMs && sMs <= endMs;
    })
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
}

export function mockSaveWeeklyShifts(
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
): { preservedCount: number } {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');

  const startMs = new Date(rangeStartIso).getTime();
  const endMs = new Date(rangeEndIso).getTime();
  const punchedKeys = new Set<string>();
  let preservedCount = 0;

  state.shifts = state.shifts.filter((s) => {
    const sMs = new Date(s.starts_at).getTime();
    const inTarget =
      affectedEmployeeIds.includes(s.employee_id) && sMs >= startMs && sMs <= endMs;
    if (!inTarget) return true;
    const hasPunches = state.attendanceEvents.some((a) => a.shift_id === s.id);
    if (hasPunches) {
      preservedCount++;
      punchedKeys.add(`${s.employee_id}::${new Date(s.starts_at).getTime()}`);
      return true;
    }
    if (isShiftInLockedPeriod(s.starts_at)) {
      throw new Error('PAYROLL_PERIOD_LOCKED');
    }
    return false;
  });

  for (const s of shiftsToInsert) {
    const key = `${s.employee_id}::${new Date(s.starts_at).getTime()}`;
    if (punchedKeys.has(key)) continue;
    if (isShiftInLockedPeriod(s.starts_at)) {
      throw new Error('PAYROLL_PERIOD_LOCKED');
    }
    state.shifts.push({
      id: uid('shift'),
      organization_id: state.organizationId,
      employee_id: s.employee_id,
      location_id: s.location_id || state.location.id,
      starts_at: s.starts_at,
      ends_at: s.ends_at,
      break_minutes: 0,
      note: s.note || null,
      is_holiday: s.is_holiday ?? false,
      status: 'scheduled',
      payable_start: null,
      payable_end: null,
      regular_minutes: 0,
      overtime_minutes: 0,
      pending_minutes: 0,
      source: 'manual',
    });
  }

  state.auditLogs.push({
    action: 'save_schedule',
    entityType: 'shifts',
    entityId: actorId,
    at: nowIso(),
  });
  return { preservedCount };
}

export function mockFetchMyExceptions(employeeId: string): EmployeeExceptionItem[] {
  const actor = currentActor();
  if (!actor) return [];
  if (actor.id !== employeeId && !isManagerRole(actor.role)) return [];

  return state.attendanceExceptions
    .filter(
      (e) =>
        e.employee_id === employeeId &&
        e.kind !== 'unscheduled_overtime' &&
        (e.status === 'open' || e.status === 'submitted'),
    )
    .map((exc) => {
      const shift = state.shifts.find((s) => s.id === exc.shift_id);
      const expl = state.explanations
        .filter((x) => x.exception_id === exc.id)
        .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime())[0];
      return {
        id: exc.id,
        shiftId: exc.shift_id,
        kind: exc.kind,
        status: exc.status,
        minutes: exc.minutes,
        shiftStartsAt: shift?.starts_at || '',
        shiftEndsAt: shift?.ends_at || '',
        explanationStatus: expl?.status ?? null,
        explanationMessage: expl?.message ?? null,
      };
    });
}

export function mockSubmitExplanation(input: {
  exceptionId: string;
  employeeId: string;
  message: string;
  proposedStart?: string | null;
  proposedEnd?: string | null;
}) {
  const actor = requireActor();
  if (actor.id !== input.employeeId) throw new Error('PERMISSION_DENIED');
  const exc = state.attendanceExceptions.find(
    (e) => e.id === input.exceptionId && e.employee_id === actor.id,
  );
  if (!exc) throw new Error('ATTENDANCE_EXCEPTION_NOT_FOUND');

  const row: DbExplanationRow = {
    id: uid('expl'),
    organization_id: state.organizationId,
    exception_id: exc.id,
    employee_id: actor.id,
    message: input.message.trim(),
    proposed_start: input.proposedStart || null,
    proposed_end: input.proposedEnd || null,
    status: 'submitted',
    submitted_at: nowIso(),
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
  };
  state.explanations.push(row);
  exc.status = 'submitted';
  return row;
}

export function mockFetchShiftOvertimeRequest(shiftId: string): DbOvertimeRow | null {
  const actor = currentActor();
  if (!actor) return null;
  const rows = state.overtimeRequests
    .filter(
      (o) =>
        o.shift_id === shiftId &&
        (o.employee_id === actor.id || isManagerRole(actor.role)),
    )
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return rows[0] ?? null;
}

export function mockSubmitOvertimeRequest(input: {
  shiftId: string;
  requestedMinutes: number;
  reason?: string;
}): DbOvertimeRow {
  const actor = requireActor();
  const shift = state.shifts.find(
    (s) => s.id === input.shiftId && s.employee_id === actor.id && s.status !== 'cancelled',
  );
  if (!shift) throw new Error('SHIFT_NOT_FOUND_OR_ACCESS_DENIED');
  if (isShiftInLockedPeriod(shift.starts_at)) throw new Error('PAYROLL_PERIOD_LOCKED');

  const events = state.attendanceEvents.filter(
    (e) => e.shift_id === shift.id && e.employee_id === actor.id,
  );
  const checkIn = events.find((e) => e.event === 'check_in');
  const checkOut = events.filter((e) => e.event === 'check_out').pop();
  if (!checkIn || !checkOut) throw new Error('SHIFT_NOT_COMPLETED');

  const extraMins = Math.max(
    0,
    Math.floor((new Date(checkOut.occurred_at).getTime() - new Date(shift.ends_at).getTime()) / 60000),
  );
  if (extraMins <= 0) throw new Error('NO_EXTRA_OVERTIME_DETECTED');
  if (!input.requestedMinutes || input.requestedMinutes <= 0 || input.requestedMinutes > extraMins) {
    throw new Error('OT_EXCEEDS_ACTUAL_EXTRA_MINUTES');
  }

  const existing = state.overtimeRequests.find(
    (o) =>
      o.shift_id === shift.id &&
      o.employee_id === actor.id &&
      (o.status === 'open' || o.status === 'submitted' || o.status === 'approved'),
  );
  if (existing) throw new Error('OT_REQUEST_ALREADY_EXISTS');

  const row: DbOvertimeRow = {
    id: uid('ot'),
    organization_id: shift.organization_id,
    shift_id: shift.id,
    employee_id: actor.id,
    requested_minutes: input.requestedMinutes,
    approved_minutes: null,
    reason: input.reason?.trim() || 'Yêu cầu tăng ca sau ca',
    status: 'submitted',
    reviewed_by: null,
    reviewed_at: null,
    created_at: nowIso(),
  };
  state.overtimeRequests.push(row);
  shift.pending_minutes = input.requestedMinutes;
  return row;
}

export function mockFetchPendingApprovals(): ApprovalItemData[] {
  const actor = currentActor();
  if (!actor || !isManagerRole(actor.role)) return [];

  const items: ApprovalItemData[] = [];
  for (const ot of state.overtimeRequests) {
    const profile = state.profiles.find((p) => p.id === ot.employee_id);
    const shift = state.shifts.find((s) => s.id === ot.shift_id);
    const sStart = shift ? new Date(shift.starts_at) : new Date();
    const sEnd = shift ? new Date(shift.ends_at) : new Date();
    items.push({
      id: ot.id,
      shiftId: ot.shift_id,
      employeeId: ot.employee_id,
      employeeName: profile?.full_name || 'Nhân viên',
      kind: 'overtime',
      typeLabel: 'Tăng ca (OT)',
      dateStr: sStart.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }),
      shiftTime: `${sStart.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}–${sEnd.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
      evidence: `Đề xuất +${ot.requested_minutes} phút`,
      reason: ot.reason || 'Checkout sau giờ ca',
      requestedPayable: `+${Math.round((ot.requested_minutes / 60) * 10) / 10}h`,
      proposedMinutes: ot.requested_minutes,
      status: ot.status === 'submitted' || ot.status === 'open' ? 'pending' : (ot.status as 'approved' | 'rejected'),
    });
  }

  for (const exc of state.attendanceExceptions) {
    if (exc.kind === 'unscheduled_overtime') continue;
    const profile = state.profiles.find((p) => p.id === exc.employee_id);
    const shift = state.shifts.find((s) => s.id === exc.shift_id);
    const expl = state.explanations
      .filter((x) => x.exception_id === exc.id && x.status === 'submitted')
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime())[0];
    const sStart = shift ? new Date(shift.starts_at) : new Date();
    const sEnd = shift ? new Date(shift.ends_at) : new Date();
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
      status: exc.status === 'open' || exc.status === 'submitted' ? 'pending' : (exc.status as 'approved' | 'rejected'),
    });
  }

  return items;
}

export function mockReviewApproval(item: ApprovalItemData, approved: boolean) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');

  const decision = approved ? 'approved' : 'rejected';
  if (item.kind === 'overtime') {
    const ot = state.overtimeRequests.find((o) => o.id === item.id);
    if (!ot) throw new Error('OVERTIME_REQUEST_NOT_FOUND');
    const shift = state.shifts.find((s) => s.id === ot.shift_id)!;
    if (isShiftInLockedPeriod(shift.starts_at)) throw new Error('PAYROLL_PERIOD_LOCKED');

    const approvedMins = approved
      ? Math.max(0, Math.min(item.proposedMinutes ?? ot.requested_minutes, ot.requested_minutes))
      : 0;
    ot.status = decision;
    ot.approved_minutes = approvedMins;
    ot.reviewed_by = actor.id;
    ot.reviewed_at = nowIso();
    shift.overtime_minutes = approvedMins;
    shift.pending_minutes = 0;
    const otExc = state.attendanceExceptions.find(
      (e) => e.shift_id === shift.id && e.kind === 'unscheduled_overtime',
    );
    if (otExc) {
      otExc.status = decision;
      otExc.resolved_at = nowIso();
    }
    return;
  }

  const exc = state.attendanceExceptions.find((e) => e.id === item.id);
  if (!exc) throw new Error('ATTENDANCE_EXCEPTION_NOT_FOUND');
  const shift = state.shifts.find((s) => s.id === exc.shift_id)!;
  if (isShiftInLockedPeriod(shift.starts_at)) throw new Error('PAYROLL_PERIOD_LOCKED');

  const expl = item.explanationId
    ? state.explanations.find((x) => x.id === item.explanationId)
    : state.explanations.find((x) => x.exception_id === exc.id && x.status === 'submitted');

  exc.status = decision;
  exc.resolved_at = nowIso();
  if (expl) {
    expl.status = decision;
    expl.reviewed_by = actor.id;
    expl.reviewed_at = nowIso();
  }

  const openOtMins = state.overtimeRequests
    .filter((o) => o.shift_id === shift.id && (o.status === 'open' || o.status === 'submitted'))
    .reduce((sum, o) => sum + o.requested_minutes, 0);

  if (approved) {
    const events = state.attendanceEvents.filter(
      (a) => a.shift_id === shift.id && a.employee_id === shift.employee_id,
    );
    const checkIn = events
      .filter((a) => a.event === 'check_in')
      .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime())[0];
    const checkOut = events
      .filter((a) => a.event === 'check_out')
      .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime())[0];

    let pStart: string | null = expl?.proposed_start || shift.starts_at;
    let pEnd: string | null = expl?.proposed_end || shift.ends_at;

    if (!expl) {
      if (exc.kind === 'missing_check_in') {
        if (!checkOut) throw new Error('CANNOT_APPROVE_WITHOUT_CHECK_OUT');
        pStart = shift.starts_at;
        pEnd = new Date(
          Math.min(new Date(checkOut.occurred_at).getTime(), new Date(shift.ends_at).getTime()),
        ).toISOString();
      } else if (exc.kind === 'missing_check_out') {
        if (!checkIn) throw new Error('CANNOT_APPROVE_WITHOUT_CHECK_IN');
        pStart = new Date(
          Math.max(new Date(checkIn.occurred_at).getTime(), new Date(shift.starts_at).getTime()),
        ).toISOString();
        pEnd = shift.ends_at;
      } else if (exc.kind === 'late') {
        if (!checkOut) throw new Error('CANNOT_APPROVE_LATE_WITHOUT_CHECK_OUT');
        pStart = shift.starts_at;
        pEnd = new Date(
          Math.min(new Date(checkOut.occurred_at).getTime(), new Date(shift.ends_at).getTime()),
        ).toISOString();
      } else if (exc.kind === 'early_leave') {
        if (!checkIn) throw new Error('CANNOT_APPROVE_EARLY_LEAVE_WITHOUT_CHECK_IN');
        pStart = new Date(
          Math.max(new Date(checkIn.occurred_at).getTime(), new Date(shift.starts_at).getTime()),
        ).toISOString();
        pEnd = shift.ends_at;
      }
    }

    if (pStart && pEnd) {
      const clampedStart = Math.max(new Date(pStart).getTime(), new Date(shift.starts_at).getTime());
      const clampedEnd = Math.min(new Date(pEnd).getTime(), new Date(shift.ends_at).getTime());
      const reg = Math.max(
        0,
        Math.floor((clampedEnd - clampedStart) / 60000) - (shift.break_minutes || 0),
      );
      shift.payable_start = new Date(clampedStart).toISOString();
      shift.payable_end = new Date(clampedEnd).toISOString();
      shift.regular_minutes = reg;
      shift.pending_minutes = openOtMins;
      shift.status = 'approved';
    }
  } else {
    shift.pending_minutes = openOtMins;
  }
}

export function mockRefreshPayrollPeriod(periodId?: string | null): DbPayrollPeriod {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');

  let period: DbPayrollPeriod | undefined;
  if (!periodId) {
    const todayStr = vnLocalIsoDate(nowMs());
    const { startsOn, endsOn } = monthBoundsFromDateStr(todayStr);
    period = state.payrollPeriods.find((p) => p.starts_on === startsOn && p.ends_on === endsOn);
    if (!period) {
      period = {
        id: uid('period'),
        organization_id: state.organizationId,
        starts_on: startsOn,
        ends_on: endsOn,
        status: 'draft',
        locked_at: null,
        locked_by: null,
      };
      state.payrollPeriods.push(period);
    }
  } else {
    period = state.payrollPeriods.find((p) => p.id === periodId);
  }
  if (!period) throw new Error('PAYROLL_PERIOD_NOT_FOUND');
  if (period.status === 'locked' || period.status === 'paid') return period;

  const cur = nowMs();
  for (const s of state.shifts) {
    if (s.status === 'cancelled' || s.status === 'approved') continue;
    const sDate = vnLocalIsoDate(new Date(s.starts_at).getTime());
    if (sDate < period.starts_on || sDate > period.ends_on) continue;
    if (new Date(s.ends_at).getTime() >= cur) continue;

    const events = state.attendanceEvents.filter(
      (e) => e.shift_id === s.id && e.employee_id === s.employee_id,
    );
    const hasIn = events.some((e) => e.event === 'check_in');
    const hasOut = events.some((e) => e.event === 'check_out');
    const scheduledMins = Math.max(
      0,
      Math.floor((new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 60000) -
        (s.break_minutes || 0),
    );

    if (!hasIn) {
      const resolved = state.attendanceExceptions.some(
        (ex) =>
          ex.shift_id === s.id &&
          ex.kind === 'missing_check_in' &&
          (ex.status === 'approved' || ex.status === 'rejected'),
      );
      if (!resolved && !state.attendanceExceptions.some((ex) => ex.shift_id === s.id && ex.kind === 'missing_check_in')) {
        upsertException(s, 'missing_check_in', scheduledMins);
      }
    } else if (!hasOut) {
      const resolved = state.attendanceExceptions.some(
        (ex) =>
          ex.shift_id === s.id &&
          ex.kind === 'missing_check_out' &&
          (ex.status === 'approved' || ex.status === 'rejected'),
      );
      if (!resolved && !state.attendanceExceptions.some((ex) => ex.shift_id === s.id && ex.kind === 'missing_check_out')) {
        upsertException(s, 'missing_check_out', scheduledMins);
      }
    }
  }

  const stdMinutes =
    Math.max(1, state.settings.standard_monthly_days * state.settings.standard_daily_hours) * 60;
  const stdHours = Math.max(
    1,
    state.settings.standard_monthly_days * state.settings.standard_daily_hours,
  );

  for (const p of state.profiles.filter((pr) => pr.active)) {
    const empShifts = state.shifts.filter((s) => {
      if (s.employee_id !== p.id || s.status === 'cancelled') return false;
      const sDate = vnLocalIsoDate(new Date(s.starts_at).getTime());
      return sDate >= period!.starts_on && sDate <= period!.ends_on;
    });

    const regularMins = empShifts.reduce((sum, s) => sum + (s.regular_minutes || 0), 0);
    const overtimeMins = empShifts.reduce((sum, s) => sum + (s.overtime_minutes || 0), 0);
    const holidayMins = empShifts.reduce(
      (sum, s) => sum + (s.is_holiday ? s.regular_minutes || 0 : 0),
      0,
    );
    const pendingMins = empShifts.reduce((sum, s) => {
      const openMissing = state.attendanceExceptions.some(
        (ex) =>
          ex.shift_id === s.id &&
          (ex.kind === 'missing_check_in' || ex.kind === 'missing_check_out') &&
          (ex.status === 'open' || ex.status === 'submitted'),
      );
      if (openMissing) {
        return (
          sum +
          Math.max(
            0,
            Math.floor((new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 60000) -
              (s.break_minutes || 0),
          )
        );
      }
      return sum + (s.pending_minutes || 0);
    }, 0);

    const hasOpenFlag =
      pendingMins > 0 ||
      state.attendanceExceptions.some((ex) => {
        if (ex.employee_id !== p.id || (ex.status !== 'open' && ex.status !== 'submitted')) {
          return false;
        }
        const sh = state.shifts.find((s) => s.id === ex.shift_id);
        if (!sh) return false;
        const sDate = vnLocalIsoDate(new Date(sh.starts_at).getTime());
        return sDate >= period!.starts_on && sDate <= period!.ends_on;
      }) ||
      state.overtimeRequests.some((o) => {
        if (o.employee_id !== p.id || (o.status !== 'open' && o.status !== 'submitted')) {
          return false;
        }
        const sh = state.shifts.find((s) => s.id === o.shift_id);
        if (!sh) return false;
        const sDate = vnLocalIsoDate(new Date(sh.starts_at).getTime());
        return sDate >= period!.starts_on && sDate <= period!.ends_on;
      });

    const hourlyRate = Number(p.hourly_rate || 0);
    const monthlySalary = Number(p.monthly_salary || 0);
    const equivRate = p.payroll_type === 'hourly' ? hourlyRate : monthlySalary / stdHours;

    const regularAmount =
      p.payroll_type === 'hourly'
        ? Math.round((regularMins / 60) * hourlyRate)
        : Math.round(Math.min(1, regularMins / stdMinutes) * monthlySalary);
    const overtimeAmount = Math.round((overtimeMins / 60) * equivRate * 1.5);
    const pendingAmount = Math.round((pendingMins / 60) * equivRate);

    const existingIdx = state.payrollLines.findIndex(
      (l) => l.period_id === period!.id && l.employee_id === p.id,
    );
    const adjustmentAmount =
      existingIdx >= 0 ? Number(state.payrollLines[existingIdx].adjustment_amount || 0) : 0;
    const baseAmount = regularAmount + overtimeAmount;
    const line: DbPayrollLine = {
      id: existingIdx >= 0 ? state.payrollLines[existingIdx].id : uid('pl'),
      period_id: period.id,
      organization_id: state.organizationId,
      employee_id: p.id,
      regular_minutes: regularMins,
      overtime_minutes: overtimeMins,
      holiday_minutes: holidayMins,
      pending_minutes: pendingMins,
      base_amount: baseAmount,
      overtime_amount: overtimeAmount,
      holiday_amount: 0,
      adjustment_amount: adjustmentAmount,
      pending_amount: pendingAmount,
      gross_amount: baseAmount + adjustmentAmount,
      confidence: hasOpenFlag ? 'pending' : 'ready',
      is_locked: false,
      snapshot_payroll_type: null,
      snapshot_rate: null,
    };

    if (existingIdx >= 0) {
      state.payrollLines[existingIdx] = line;
    } else {
      state.payrollLines.push(line);
    }
  }

  return period;
}

export function mockFetchCurrentPayrollPeriod(): DbPayrollPeriod | null {
  if (!currentActor()) return null;
  return (
    [...state.payrollPeriods].sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0] ?? null
  );
}

export function mockFetchPayrollLines(periodId: string): DbPayrollLine[] {
  const actor = currentActor();
  if (!actor) return [];
  const rows = state.payrollLines.filter(
    (l) =>
      l.period_id === periodId &&
      (l.employee_id === actor.id || isManagerRole(actor.role)),
  );
  return rows.sort((a, b) => a.employee_id.localeCompare(b.employee_id));
}

export function mockLockPayroll(periodId: string): DbPayrollPeriod {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');

  const period = state.payrollPeriods.find((p) => p.id === periodId);
  if (!period) throw new Error('PERIOD_NOT_FOUND');
  if (period.status === 'locked' || period.status === 'paid') return period;

  mockRefreshPayrollPeriod(periodId);

  const lines = state.payrollLines.filter((l) => l.period_id === periodId);
  if (lines.some((l) => l.confidence === 'pending' || l.pending_minutes > 0)) {
    throw new Error('PAYROLL_HAS_PENDING_ITEMS');
  }

  const lockedAt = nowIso();
  for (const l of lines) {
    const p = state.profiles.find((pr) => pr.id === l.employee_id)!;
    l.snapshot_payroll_type = p.payroll_type;
    l.snapshot_rate = p.payroll_type === 'hourly' ? Number(p.hourly_rate || 0) : Number(p.monthly_salary || 0);
    l.is_locked = true;
  }

  period.status = 'locked';
  period.locked_at = lockedAt;
  period.locked_by = actor.id;
  return period;
}

export interface MockAcceptanceAdapter {
  getSession: typeof mockGetSession;
  signIn: (loginId: string, pass: string) => ReturnType<typeof mockSignIn>;
  signInDemo: (employeeCode: string) => ReturnType<typeof mockSignInDemo>;
  signOut: () => void;
  fetchProfile: typeof mockFetchProfile;
  fetchStaffProfiles: typeof mockFetchStaffProfiles;
  updateStaffProfile: (profileId: string, updates: Partial<DbProfile>) => DbProfile;
  provisionStaff: (staff: ProvisionStaffInput) => ProvisionStaffResult;
  resetStaffPassword: (employeeCode: string) => ReturnType<typeof mockResetStaffPassword>;
  fetchShopLocation: typeof mockFetchShopLocation;
  updateShopLocation: (updates: Partial<DbLocation>) => void;
  fetchShopSettings: typeof mockFetchShopSettings;
  updateShopSettings: (updates: Partial<DbSettings>) => void;
  fetchWageHistories: typeof mockFetchWageHistories;
  fetchTodayAttendance: typeof mockFetchTodayAttendance;
  fetchAttendanceForShift: typeof mockFetchAttendanceForShift;
  fetchAttendanceShift: typeof mockFetchAttendanceShift;
  captureAttendance: (input: Parameters<typeof mockCaptureAttendance>[0]) => DbAttendanceEvent;
  fetchShiftsForRange: typeof mockFetchShiftsForRange;
  saveWeeklyShifts: (
    actorId: string,
    shiftsToInsert: Parameters<typeof mockSaveWeeklyShifts>[1],
    rangeStartIso: string,
    rangeEndIso: string,
    affectedEmployeeIds: string[],
  ) => { preservedCount: number };
  fetchMyExceptions: typeof mockFetchMyExceptions;
  submitExplanation: (input: Parameters<typeof mockSubmitExplanation>[0]) => DbExplanationRow;
  fetchShiftOvertimeRequest: (shiftId: string) => DbOvertimeRow | null;
  submitOvertimeRequest: (input: { shiftId: string; requestedMinutes: number; reason?: string }) => DbOvertimeRow;
  fetchPendingApprovals: typeof mockFetchPendingApprovals;
  reviewApproval: (item: ApprovalItemData, approved: boolean) => void;
  refreshPayrollPeriod: (periodId?: string | null) => DbPayrollPeriod;
  fetchCurrentPayrollPeriod: typeof mockFetchCurrentPayrollPeriod;
  fetchPayrollLines: typeof mockFetchPayrollLines;
  lockPayroll: (periodId: string) => DbPayrollPeriod;
}

export function createMockAdapter(): MockAcceptanceAdapter {
  return {
    getSession: () => mockGetSession(),
    signIn: (loginId, pass) => {
      const res = mockSignIn(loginId, pass);
      persistMockState();
      return res;
    },
    signInDemo: (employeeCode) => {
      const res = mockSignInDemo(employeeCode);
      persistMockState();
      return res;
    },
    signOut: () => {
      mockSignOut();
      persistMockState();
    },
    fetchProfile: (userId) => mockFetchProfile(userId),
    fetchStaffProfiles: () => mockFetchStaffProfiles(),
    updateStaffProfile: (profileId, updates) => {
      const res = mockUpdateStaffProfile(profileId, updates);
      persistMockState();
      return res;
    },
    provisionStaff: (staff) => {
      const res = mockProvisionStaff(staff);
      persistMockState();
      return res;
    },
    resetStaffPassword: (employeeCode) => {
      const res = mockResetStaffPassword(employeeCode);
      persistMockState();
      return res;
    },
    fetchShopLocation: () => mockFetchShopLocation(),
    updateShopLocation: (updates) => {
      mockUpdateShopLocation(updates);
      persistMockState();
    },
    fetchShopSettings: () => mockFetchShopSettings(),
    updateShopSettings: (updates) => {
      mockUpdateShopSettings(updates);
      persistMockState();
    },
    fetchWageHistories: () => mockFetchWageHistories(),
    fetchTodayAttendance: (employeeId) => mockFetchTodayAttendance(employeeId),
    fetchAttendanceForShift: (shiftId) => mockFetchAttendanceForShift(shiftId),
    fetchAttendanceShift: (employeeId) => mockFetchAttendanceShift(employeeId),
    captureAttendance: (input) => {
      const res = mockCaptureAttendance(input);
      persistMockState();
      return res;
    },
    fetchShiftsForRange: (startIso, endIso, employeeId) =>
      mockFetchShiftsForRange(startIso, endIso, employeeId),
    saveWeeklyShifts: (actorId, shiftsToInsert, rangeStartIso, rangeEndIso, affectedEmployeeIds) => {
      const res = mockSaveWeeklyShifts(
        actorId,
        shiftsToInsert,
        rangeStartIso,
        rangeEndIso,
        affectedEmployeeIds,
      );
      persistMockState();
      return res;
    },
    fetchMyExceptions: (employeeId) => mockFetchMyExceptions(employeeId),
    submitExplanation: (input) => {
      const res = mockSubmitExplanation(input);
      persistMockState();
      return res;
    },
    fetchShiftOvertimeRequest: (shiftId) => mockFetchShiftOvertimeRequest(shiftId),
    submitOvertimeRequest: (input) => {
      const res = mockSubmitOvertimeRequest(input);
      persistMockState();
      return res;
    },
    fetchPendingApprovals: () => mockFetchPendingApprovals(),
    reviewApproval: (item, approved) => {
      mockReviewApproval(item, approved);
      persistMockState();
    },
    refreshPayrollPeriod: (periodId) => {
      const res = mockRefreshPayrollPeriod(periodId);
      persistMockState();
      return res;
    },
    fetchCurrentPayrollPeriod: () => mockFetchCurrentPayrollPeriod(),
    fetchPayrollLines: (periodId) => mockFetchPayrollLines(periodId),
    lockPayroll: (periodId) => {
      const res = mockLockPayroll(periodId);
      persistMockState();
      return res;
    },
  };
}
