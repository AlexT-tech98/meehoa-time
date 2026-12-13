import { formatActualPunchSummary } from './data-service';
import { distanceMeters, selectAttendanceDashboard, splitShiftByVnDate } from './time-engine';
import type {
  ActivationLinkIssueResult,
  ActiveActivationLinkItem,
  ApprovalItemData,
  DayMultiplierBreakdownEntry,
  DbAttendanceDashboard,
  DbAttendanceDashboardShift,
  DbAttendanceEvent,
  DbDayMultiplier,
  DbDayMultiplierHistory,
  DbLocation,
  DbPayrollLine,
  DbPayrollPeriod,
  DbProfile,
  DbSettings,
  DbShift,
  EmployeeExceptionItem,
  GoogleIdentityHistoryItem,
  GoogleLinkAdminState,
  MockGoogleTestAccount,
  PendingGoogleLinkItem,
  ProvisionStaffInput,
  ProvisionStaffResult,
  ReviewApprovalOptions,
  ShiftSwapRequestData,
  ShiftSwapScheduleSnapshot,
  SwappableShiftItem,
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
  reviewed_by?: string | null;
  review_note?: string | null;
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
  review_note?: string | null;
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

export interface MockActivationLinkRow {
  id: string;
  organization_id: string;
  profile_id: string;
  token: string;
  status: 'active' | 'used' | 'cancelled' | 'expired';
  expires_at: string;
  created_by: string;
  created_at: string;
  used_at: string | null;
  cancelled_at: string | null;
  claimed_google_sub: string | null;
  claimed_google_email: string | null;
}

export interface MockState {
  organizationId: string;
  timezone: string;
  location: DbLocation;
  settings: DbSettings;
  profiles: DbProfile[];
  passwords: Record<string, string>;
  activationLinks: MockActivationLinkRow[];
  googleLinkRequests: PendingGoogleLinkItem[];
  googleIdentityHistories: GoogleIdentityHistoryItem[];
  shifts: DbShift[];
  attendanceEvents: DbAttendanceEvent[];
  attendanceExceptions: DbAttendanceExceptionRow[];
  explanations: DbExplanationRow[];
  overtimeRequests: DbOvertimeRow[];
  shiftSwapRequests: ShiftSwapRequestData[];
  payrollPeriods: DbPayrollPeriod[];
  payrollLines: DbPayrollLine[];
  dayMultipliers: DbDayMultiplier[];
  dayMultiplierHistories: DbDayMultiplierHistory[];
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
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: 'owner.meehoa.mock@gmail.com',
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
        google_sub: 'mock-google-sub-nv01',
        google_email: 'linh.nv01.mock@gmail.com',
        google_linked_at: new Date(referenceNowMs - 24 * 3600 * 1000).toISOString(),
        approved_manager_email: null,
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
        google_sub: null,
        google_email: null,
        google_linked_at: null,
        approved_manager_email: null,
      },
    ],
    passwords: {
      QL01: '123456',
      NV01: '123456',
      NV02: '123456',
    },
    activationLinks: [
      {
        id: 'mock-act-link-nv02',
        organization_id: ORG_ID,
        profile_id: MOCK_EMP2_ID,
        token: 'mock-activate-nv02-valid',
        status: 'active',
        expires_at: new Date(referenceNowMs + 24 * 3600 * 1000).toISOString(),
        created_by: MOCK_OWNER_ID,
        created_at: new Date(referenceNowMs - 60 * 1000).toISOString(),
        used_at: null,
        cancelled_at: null,
        claimed_google_sub: null,
        claimed_google_email: null,
      },
      {
        id: 'mock-act-link-expired',
        organization_id: ORG_ID,
        profile_id: MOCK_EMP2_ID,
        token: 'mock-activate-expired',
        status: 'active',
        expires_at: new Date(referenceNowMs - 2 * 3600 * 1000).toISOString(),
        created_by: MOCK_OWNER_ID,
        created_at: new Date(referenceNowMs - 26 * 3600 * 1000).toISOString(),
        used_at: null,
        cancelled_at: null,
        claimed_google_sub: null,
        claimed_google_email: null,
      },
      {
        id: 'mock-act-link-cancelled',
        organization_id: ORG_ID,
        profile_id: MOCK_EMP2_ID,
        token: 'mock-activate-cancelled',
        status: 'cancelled',
        expires_at: new Date(referenceNowMs + 24 * 3600 * 1000).toISOString(),
        created_by: MOCK_OWNER_ID,
        created_at: new Date(referenceNowMs - 10 * 60 * 1000).toISOString(),
        used_at: null,
        cancelled_at: new Date(referenceNowMs - 5 * 60 * 1000).toISOString(),
        claimed_google_sub: null,
        claimed_google_email: null,
      },
    ],
    googleLinkRequests: [],
    googleIdentityHistories: [
      {
        id: 'mock-hist-nv01-approved',
        organization_id: ORG_ID,
        profile_id: MOCK_EMP1_ID,
        action: 'link_approved',
        old_google_sub: null,
        new_google_sub: 'mock-google-sub-nv01',
        old_google_email: null,
        new_google_email: 'linh.nv01.mock@gmail.com',
        actor_id: MOCK_OWNER_ID,
        reason: 'Chủ tiệm xác nhận liên kết Google ban đầu (mẫu)',
        created_at: new Date(referenceNowMs - 24 * 3600 * 1000).toISOString(),
      },
    ],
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
        reviewed_by: null,
        review_note: null,
      },
    ],
    explanations: [],
    overtimeRequests: [],
    shiftSwapRequests: [],
    payrollPeriods: [],
    payrollLines: [],
    dayMultipliers: [],
    dayMultiplierHistories: [],
    wageHistories: [],
    auditLogs: [],
    currentUserId: null,
    nowOverrideMs: null,
    networkDropMode: null,
  };
}

const MOCK_STORAGE_KEY = 'meehoa_mock_acceptance_state_v2';

function loadInitialMockState(): MockState {
  const base = createInitialMockState();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(MOCK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MockState>;
        return {
          ...base,
          ...parsed,
          activationLinks: parsed.activationLinks ?? base.activationLinks,
          googleLinkRequests: parsed.googleLinkRequests ?? [],
          googleIdentityHistories: parsed.googleIdentityHistories ?? base.googleIdentityHistories,
          shiftSwapRequests: parsed.shiftSwapRequests ?? [],
          dayMultipliers: parsed.dayMultipliers ?? [],
          dayMultiplierHistories: parsed.dayMultiplierHistories ?? [],
        };
      }
    } catch {
      // ignore invalid stored state
    }
  }
  return base;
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
    state.shiftSwapRequests = [];
    state.payrollPeriods = [];
    state.payrollLines = [];
    state.dayMultipliers = [];
    state.dayMultiplierHistories = [];
    state.googleLinkRequests = [];
    state.googleIdentityHistories = [];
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
  const usePasswordlessActivation =
    staff.authMode === 'google_activation' ||
    (!staff.password?.trim() && staff.authMode !== 'legacy_password');
  const temporaryPassword = usePasswordlessActivation
    ? ''
    : staff.password?.trim() || 'Meehoa@Test123';
  const approvedManagerEmail =
    staff.role === 'admin' && staff.approvedManagerEmail?.trim()
      ? staff.approvedManagerEmail.trim().toLowerCase()
      : null;

  const profile: DbProfile = {
    id: uid('emp'),
    organization_id: state.organizationId,
    employee_code: code,
    full_name: staff.fullName.trim(),
    email: usePasswordlessActivation
      ? `unbound-${code.toLowerCase()}@auth.meehoasg.com`
      : `${code.toLowerCase()}@auth.meehoasg.com`,
    phone: staff.phone || null,
    role: staff.role,
    active: true,
    payroll_type: staff.payrollType,
    hourly_rate: staff.payrollType === 'hourly' ? Number(staff.hourlyRate || 0) : 0,
    monthly_salary: staff.payrollType === 'monthly' ? Number(staff.monthlySalary || 0) : 0,
    effective_date: staff.effectiveDate || vnLocalIsoDate(nowMs()),
    location_id: state.location.id,
    google_sub: null,
    google_email: null,
    google_linked_at: null,
    approved_manager_email: approvedManagerEmail,
  };
  state.profiles.push(profile);
  if (temporaryPassword) {
    state.passwords[code] = temporaryPassword;
  }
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

const MOCK_GOOGLE_DIRECTORY: MockGoogleTestAccount[] = [
  {
    id: 'mock-g-nv01',
    label: 'Linh (NV01 · Đã liên kết)',
    email: 'linh.nv01.mock@gmail.com',
    sub: 'mock-google-sub-nv01',
    description: 'Nhân viên đã được chủ tiệm duyệt sẵn',
    portalHint: 'employee',
  },
  {
    id: 'mock-g-nv02',
    label: 'Huy (NV02 · Chờ kích hoạt)',
    email: 'huy.nv02.mock@gmail.com',
    sub: 'mock-google-sub-nv02',
    description: 'Nhân viên chưa duyệt hoặc đang nhận link kích hoạt',
    portalHint: 'employee',
  },
  {
    id: 'mock-g-nv02-new',
    label: 'Huy Gmail mới (Đổi Gmail)',
    email: 'huy.moi.mock@gmail.com',
    sub: 'mock-google-sub-nv02-new',
    description: 'Dùng khi test gỡ Gmail cũ và liên kết Gmail mới',
    portalHint: 'employee',
  },
  {
    id: 'mock-g-stranger',
    label: 'Người lạ (Chưa duyệt)',
    email: 'nguoi.la.mock@gmail.com',
    sub: 'mock-google-sub-stranger',
    description: 'Gmail hợp lệ của Google nhưng không thuộc tiệm',
    portalHint: 'employee',
  },
  {
    id: 'mock-g-owner',
    label: 'Chủ tiệm (QL01 · Access)',
    email: 'owner.meehoa.mock@gmail.com',
    sub: 'mock-google-sub-owner',
    description: 'Chỉ được vào qua cổng quản lý có Cloudflare Access',
    portalHint: 'manager',
  },
];

function resolveMockGoogleIdentity(rawEmail: string): { sub: string; email: string; name: string } {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !email.includes('@')) throw new Error('GOOGLE_VERIFICATION_FAILED');
  const known = MOCK_GOOGLE_DIRECTORY.find((item) => item.email === email);
  if (known) {
    return { sub: known.sub, email: known.email, name: known.label };
  }
  return {
    sub: `mock-google-sub-${email.replace(/[^a-z0-9]/g, '_')}`,
    email,
    name: email.split('@')[0] || 'Google User',
  };
}

export function mockListGoogleTestAccounts(): MockGoogleTestAccount[] {
  return [...MOCK_GOOGLE_DIRECTORY];
}

export function mockValidateActivationToken(token: string): { valid: boolean; reason?: string } {
  const trimmed = token.trim();
  const link = state.activationLinks.find((item) => item.token === trimmed);
  if (!link || link.status !== 'active' || Date.parse(link.expires_at) <= nowMs()) {
    return { valid: false, reason: 'ACTIVATION_LINK_INVALID_OR_EXPIRED' };
  }
  const target = state.profiles.find((p) => p.id === link.profile_id);
  if (!target || !target.active) return { valid: false, reason: 'PROFILE_NOT_ACTIVE' };
  if (target.role !== 'employee') return { valid: false, reason: 'ACTIVATION_LINK_EMPLOYEE_ONLY' };
  return { valid: true };
}

export function mockClaimActivation(
  token: string,
  mockEmail: string,
): { status: 'PENDING_OWNER_APPROVAL'; googleEmail: string } {
  const trimmed = token.trim();
  const link = state.activationLinks.find((item) => item.token === trimmed);
  if (!link || link.status !== 'active' || Date.parse(link.expires_at) <= nowMs()) {
    if (link && link.status === 'active' && Date.parse(link.expires_at) <= nowMs()) {
      link.status = 'expired';
    }
    throw new Error('ACTIVATION_LINK_INVALID_OR_EXPIRED');
  }

  const profile = state.profiles.find((p) => p.id === link.profile_id);
  if (!profile || !profile.active) throw new Error('PROFILE_NOT_ACTIVE');
  if (profile.role !== 'employee') throw new Error('ACTIVATION_LINK_EMPLOYEE_ONLY');
  if (profile.google_sub) throw new Error('PROFILE_ALREADY_LINKED_UNLINK_FIRST');

  const identity = resolveMockGoogleIdentity(mockEmail);
  if (state.profiles.some((p) => p.google_sub === identity.sub)) {
    throw new Error('GOOGLE_IDENTITY_ALREADY_BOUND');
  }
  if (state.googleLinkRequests.some((r) => r.status === 'pending' && r.google_sub === identity.sub)) {
    throw new Error('GOOGLE_IDENTITY_ALREADY_PENDING');
  }
  if (state.googleLinkRequests.some((r) => r.status === 'pending' && r.profile_id === profile.id)) {
    throw new Error('PROFILE_ALREADY_HAS_PENDING_REQUEST');
  }

  const claimedAt = nowIso();
  link.status = 'used';
  link.used_at = claimedAt;
  link.claimed_google_sub = identity.sub;
  link.claimed_google_email = identity.email;

  state.googleLinkRequests.unshift({
    id: uid('glr'),
    organization_id: state.organizationId,
    profile_id: profile.id,
    activation_link_id: link.id,
    google_sub: identity.sub,
    google_email: identity.email,
    google_name: identity.name,
    status: 'pending',
    requested_at: claimedAt,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
  });

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: profile.id,
    action: 'link_claimed',
    old_google_sub: null,
    new_google_sub: identity.sub,
    old_google_email: null,
    new_google_email: identity.email,
    actor_id: profile.id,
    reason: 'Nhân viên xác minh Google qua link kích hoạt 1 lần (chờ chủ tiệm duyệt)',
    created_at: claimedAt,
  });

  return { status: 'PENDING_OWNER_APPROVAL', googleEmail: identity.email };
}

export function mockSignInGoogle(mockEmail: string, portal: 'employee' | 'manager') {
  const identity = resolveMockGoogleIdentity(mockEmail);

  if (portal === 'manager') {
    const mgr = state.profiles.find(
      (p) =>
        p.active &&
        isManagerRole(p.role) &&
        (p.approved_manager_email || '').toLowerCase() === identity.email,
    );
    if (!mgr) throw new Error('MANAGER_PROFILE_NOT_APPROVED');
    state.currentUserId = mgr.id;
    const session = mockGetSession()!;
    return { session, user: session.user };
  }

  const bySub = state.profiles.filter((p) => p.google_sub === identity.sub);
  if (bySub.length > 1) throw new Error('DUPLICATE_GOOGLE_IDENTITY');
  if (bySub.length === 0) {
    const isManagerAllowlisted = state.profiles.some(
      (p) =>
        p.active &&
        isManagerRole(p.role) &&
        (p.approved_manager_email || '').toLowerCase() === identity.email,
    );
    if (isManagerAllowlisted) throw new Error('MANAGER_PORTAL_REQUIRED');
    const pending = state.googleLinkRequests.find(
      (r) => r.status === 'pending' && r.google_sub === identity.sub,
    );
    if (pending) throw new Error('GOOGLE_LINK_PENDING_APPROVAL');
    throw new Error('GOOGLE_ACCOUNT_NOT_APPROVED');
  }

  const profile = bySub[0];
  if (!profile.active) throw new Error('PROFILE_NOT_ACTIVE');
  if (profile.role !== 'employee') throw new Error('MANAGER_PORTAL_REQUIRED');
  profile.google_email = identity.email;
  state.currentUserId = profile.id;
  const session = mockGetSession()!;
  return { session, user: session.user };
}

function closeMockActiveLinksAndPendingRequests(profileId: string, actorId: string): number {
  let cancelled = 0;
  const at = nowIso();
  for (const link of state.activationLinks) {
    if (link.profile_id === profileId && link.status === 'active') {
      link.status = 'cancelled';
      link.cancelled_at = at;
      cancelled += 1;
    }
  }
  for (const req of state.googleLinkRequests) {
    if (req.profile_id === profileId && req.status === 'pending') {
      req.status = 'cancelled';
      req.reviewed_by = actorId;
      req.reviewed_at = at;
      req.review_note = 'Tự động đóng khi cấp lại hoặc thu hồi liên kết';
    }
  }
  return cancelled;
}

export function mockFetchGoogleLinkAdminState(): GoogleLinkAdminState {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('MANAGER_REQUIRED');
  const cur = nowMs();
  const activeLinks: ActiveActivationLinkItem[] = state.activationLinks
    .filter((l) => l.status === 'active' && Date.parse(l.expires_at) > cur)
    .map((l) => ({
      id: l.id,
      profile_id: l.profile_id,
      status: l.status,
      expires_at: l.expires_at,
      created_at: l.created_at,
    }));
  return {
    pendingRequests: state.googleLinkRequests.filter((r) => r.status === 'pending'),
    activeLinks,
    histories: [...state.googleIdentityHistories],
  };
}

export function mockCreateActivationLink(
  profileId: string,
  expiresInHours = 24,
): ActivationLinkIssueResult {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('MANAGER_REQUIRED');
  const target = state.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('EMPLOYEE_NOT_FOUND');
  if (!target.active) throw new Error('PROFILE_NOT_ACTIVE');
  if (target.role !== 'employee') throw new Error('ACTIVATION_LINK_EMPLOYEE_ONLY');
  if (target.google_sub) throw new Error('PROFILE_ALREADY_LINKED_UNLINK_FIRST');

  closeMockActiveLinksAndPendingRequests(target.id, actor.id);
  const clampedHours = Math.min(72, Math.max(1, Math.round(expiresInHours || 24)));
  const expiresAt = new Date(nowMs() + clampedHours * 3600 * 1000).toISOString();
  const rawToken = `mock-act-${(target.employee_code || 'nv').toLowerCase()}-${Date.now().toString(36)}`;
  const linkId = uid('act');

  state.activationLinks.unshift({
    id: linkId,
    organization_id: state.organizationId,
    profile_id: target.id,
    token: rawToken,
    status: 'active',
    expires_at: expiresAt,
    created_by: actor.id,
    created_at: nowIso(),
    used_at: null,
    cancelled_at: null,
    claimed_google_sub: null,
    claimed_google_email: null,
  });

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: target.id,
    action: 'link_created',
    old_google_sub: null,
    new_google_sub: null,
    old_google_email: null,
    new_google_email: null,
    actor_id: actor.id,
    reason: `Tạo link kích hoạt hiệu lực ${clampedHours} giờ`,
    created_at: nowIso(),
  });

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://127.0.0.1:4174';

  return {
    linkId,
    profileId: target.id,
    employeeCode: target.employee_code,
    expiresAt,
    activationUrl: `${origin}/?activate=${encodeURIComponent(rawToken)}`,
  };
}

export function mockCancelActivationLink(profileId: string) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('MANAGER_REQUIRED');
  const target = state.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('EMPLOYEE_NOT_FOUND');
  if (target.role !== 'employee') throw new Error('ACTIVATION_LINK_EMPLOYEE_ONLY');
  const cancelledCount = closeMockActiveLinksAndPendingRequests(target.id, actor.id);
  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: target.id,
    action: 'link_cancelled',
    old_google_sub: null,
    new_google_sub: null,
    old_google_email: null,
    new_google_email: null,
    actor_id: actor.id,
    reason: 'Quản lý hủy link kích hoạt đang mở',
    created_at: nowIso(),
  });
  return { profileId: target.id, cancelledCount };
}

export function mockApproveGoogleLinkRequest(requestId: string, note?: string): DbProfile {
  const actor = requireActor();
  if (actor.role !== 'owner') throw new Error('OWNER_REQUIRED_FOR_GOOGLE_APPROVAL');
  const req = state.googleLinkRequests.find((r) => r.id === requestId);
  if (!req) throw new Error('LINK_REQUEST_NOT_FOUND');
  if (req.status !== 'pending') throw new Error('LINK_REQUEST_NOT_PENDING');

  const target = state.profiles.find((p) => p.id === req.profile_id);
  if (!target) throw new Error('EMPLOYEE_NOT_FOUND');
  if (!target.active) throw new Error('PROFILE_NOT_ACTIVE');
  if (target.role !== 'employee') throw new Error('ACTIVATION_LINK_EMPLOYEE_ONLY');
  if (target.google_sub) throw new Error('PROFILE_ALREADY_LINKED_UNLINK_FIRST');
  if (state.profiles.some((p) => p.google_sub === req.google_sub)) {
    throw new Error('GOOGLE_IDENTITY_ALREADY_BOUND');
  }

  const at = nowIso();
  target.google_sub = req.google_sub;
  target.google_email = req.google_email;
  target.google_linked_at = at;

  req.status = 'approved';
  req.reviewed_by = actor.id;
  req.reviewed_at = at;
  req.review_note = note?.trim() || null;

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: target.id,
    action: 'link_approved',
    old_google_sub: null,
    new_google_sub: req.google_sub,
    old_google_email: null,
    new_google_email: req.google_email,
    actor_id: actor.id,
    reason: req.review_note || 'Chủ tiệm xác nhận liên kết Google 1 lần',
    created_at: at,
  });

  return target;
}

export function mockRejectGoogleLinkRequest(requestId: string, note?: string): void {
  const actor = requireActor();
  if (actor.role !== 'owner') throw new Error('OWNER_REQUIRED_FOR_GOOGLE_APPROVAL');
  const req = state.googleLinkRequests.find((r) => r.id === requestId);
  if (!req) throw new Error('LINK_REQUEST_NOT_FOUND');
  if (req.status !== 'pending') throw new Error('LINK_REQUEST_NOT_PENDING');

  const at = nowIso();
  req.status = 'rejected';
  req.reviewed_by = actor.id;
  req.reviewed_at = at;
  req.review_note = note?.trim() || null;

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: req.profile_id,
    action: 'link_rejected',
    old_google_sub: null,
    new_google_sub: req.google_sub,
    old_google_email: null,
    new_google_email: req.google_email,
    actor_id: actor.id,
    reason: req.review_note || 'Chủ tiệm từ chối yêu cầu liên kết Google',
    created_at: at,
  });
}

export function mockUnlinkGoogleIdentity(profileId: string, reason?: string): DbProfile {
  const actor = requireActor();
  if (actor.role !== 'owner') throw new Error('OWNER_REQUIRED_FOR_GOOGLE_REVOKE');
  const target = state.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('EMPLOYEE_NOT_FOUND');
  if (target.id === actor.id || target.role === 'owner') throw new Error('CANNOT_UNLINK_OWNER');

  closeMockActiveLinksAndPendingRequests(target.id, actor.id);
  const oldSub = target.google_sub ?? null;
  const oldEmail = target.google_email ?? null;
  target.google_sub = null;
  target.google_email = null;
  target.google_linked_at = null;
  if (state.currentUserId === target.id) {
    state.currentUserId = null;
  }

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: target.id,
    action: 'google_unlinked',
    old_google_sub: oldSub,
    new_google_sub: null,
    old_google_email: oldEmail,
    new_google_email: null,
    actor_id: actor.id,
    reason: reason?.trim() || 'Chủ tiệm gỡ Gmail cũ để liên kết tài khoản Google mới',
    created_at: nowIso(),
  });
  return target;
}

export function mockRevokeStaffAccess(profileId: string, reason?: string): DbProfile {
  const actor = requireActor();
  if (actor.role !== 'owner') throw new Error('OWNER_REQUIRED_FOR_GOOGLE_REVOKE');
  const target = state.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('EMPLOYEE_NOT_FOUND');
  if (target.id === actor.id) throw new Error('CANNOT_REVOKE_SELF');
  if (target.role === 'owner') throw new Error('CANNOT_REVOKE_OWNER');

  closeMockActiveLinksAndPendingRequests(target.id, actor.id);
  const oldSub = target.google_sub ?? null;
  const oldEmail = target.google_email ?? null;
  target.active = false;
  target.google_sub = null;
  target.google_email = null;
  target.google_linked_at = null;
  target.approved_manager_email = null;
  if (state.currentUserId === target.id) {
    state.currentUserId = null;
  }

  state.googleIdentityHistories.unshift({
    id: uid('gih'),
    organization_id: state.organizationId,
    profile_id: target.id,
    action: 'staff_revoked',
    old_google_sub: oldSub,
    new_google_sub: null,
    old_google_email: oldEmail,
    new_google_email: null,
    actor_id: actor.id,
    reason: reason?.trim() || 'Chủ tiệm thu hồi quyền truy cập nhân sự',
    created_at: nowIso(),
  });
  return target;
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

export function mockFetchAttendanceDashboard(employeeId: string): DbAttendanceDashboard {
  const actor = currentActor();
  const curMs = nowMs();
  const empty: DbAttendanceDashboard = {
    todayVn: vnLocalIsoDate(curMs),
    activeShift: null,
    completedTodayShifts: [],
    nextShift: null,
  };
  if (!actor) return empty;
  if (actor.id !== employeeId && !isManagerRole(actor.role)) return empty;

  const minMs = curMs - 24 * 3600 * 1000;
  const maxMs = curMs + 7 * 24 * 3600 * 1000;
  const candidates = state.shifts
    .filter(
      (s) =>
        s.employee_id === employeeId &&
        s.status !== 'cancelled' &&
        new Date(s.ends_at).getTime() >= minMs &&
        new Date(s.starts_at).getTime() <= maxMs,
    )
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  const eventsByShift = new Map<string, DbAttendanceEvent[]>();
  for (const s of candidates) {
    eventsByShift.set(s.id, mockFetchAttendanceForShift(s.id));
  }

  const view = selectAttendanceDashboard(candidates, eventsByShift, curMs, 'Asia/Ho_Chi_Minh');
  const enrich = (
    s: (DbShift & { events: DbAttendanceEvent[] }) | null,
  ): DbAttendanceDashboardShift | null => {
    if (!s) return null;
    const ot = mockFetchShiftOvertimeRequest(s.id);
    return {
      ...s,
      overtimeRequest: ot
        ? {
            id: ot.id,
            organization_id: ot.organization_id,
            shift_id: ot.shift_id,
            employee_id: ot.employee_id,
            requested_minutes: ot.requested_minutes,
            approved_minutes: ot.approved_minutes,
            reason: ot.reason,
            status: ot.status,
            created_at: ot.created_at,
          }
        : null,
    };
  };

  return {
    todayVn: view.todayVn,
    activeShift: enrich(view.activeShift),
    completedTodayShifts: view.completedTodayShifts
      .map(enrich)
      .filter((s): s is DbAttendanceDashboardShift => Boolean(s)),
    nextShift: view.nextShift
      ? {
          ...(enrich(view.nextShift) as DbAttendanceDashboardShift),
          punchOpensAt: view.nextShift.punchOpensAt,
        }
      : null,
  };
}

export function mockFetchAttendanceShift(employeeId: string): DbShift | null {
  const dash = mockFetchAttendanceDashboard(employeeId);
  return (
    dash.activeShift ??
    dash.completedTodayShifts[dash.completedTodayShifts.length - 1] ??
    null
  );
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
    reviewed_by: null,
    review_note: null,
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
    review_note: null,
    created_at: nowIso(),
  };
  state.overtimeRequests.push(row);
  shift.pending_minutes = input.requestedMinutes;
  return row;
}

function formatMockVnHm(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatMockVnDate(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

function formatMockScheduledShift(shift?: DbShift): string {
  if (!shift) return 'Chưa rõ ca lịch';
  const cross = vnLocalIsoDate(new Date(shift.starts_at).getTime()) !== vnLocalIsoDate(new Date(shift.ends_at).getTime());
  return `${formatMockVnHm(shift.starts_at)}–${formatMockVnHm(shift.ends_at)}${cross ? ' (+1 ngày)' : ''}`;
}

export function mockFetchPendingApprovals(): ApprovalItemData[] {
  const actor = currentActor();
  if (!actor || !isManagerRole(actor.role)) return [];

  const items: ApprovalItemData[] = [];
  for (const ot of state.overtimeRequests) {
    const profile = state.profiles.find((p) => p.id === ot.employee_id);
    const reviewer = ot.reviewed_by ? state.profiles.find((p) => p.id === ot.reviewed_by) : null;
    const shift = state.shifts.find((s) => s.id === ot.shift_id);
    const events = shift
      ? state.attendanceEvents
          .filter((a) => a.shift_id === shift.id && a.employee_id === shift.employee_id)
          .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime())
      : [];
    const checkInAt = events.find((e) => e.event === 'check_in')?.occurred_at ?? null;
    const checkOutAt = [...events].reverse().find((e) => e.event === 'check_out')?.occurred_at ?? null;
    const scheduledMinutes = shift
      ? Math.max(
          0,
          Math.floor((new Date(shift.ends_at).getTime() - new Date(shift.starts_at).getTime()) / 60000) -
            (shift.break_minutes || 0),
        )
      : 0;
    const sStartIso = shift?.starts_at || ot.created_at;
    const sEndIso = shift?.ends_at || ot.created_at;
    const status = ot.status === 'submitted' || ot.status === 'open' ? 'pending' : (ot.status as 'approved' | 'rejected');
    items.push({
      id: ot.id,
      shiftId: ot.shift_id,
      employeeId: ot.employee_id,
      employeeCode: profile?.employee_code || 'NV',
      employeeName: profile?.full_name || 'Nhân viên',
      category: 'overtime',
      kind: 'overtime',
      typeLabel: `Xin duyệt +${ot.requested_minutes} phút tăng ca`,
      sourceKind: 'overtime_request',
      sourceLabel: 'Yêu cầu tăng ca từ nhân viên',
      dateStr: formatMockVnDate(sStartIso),
      shiftStartsAt: sStartIso,
      shiftEndsAt: sEndIso,
      shiftTime: formatMockScheduledShift(shift),
      scheduledMinutes,
      currentRegularMinutes: shift?.regular_minutes || 0,
      currentOvertimeMinutes: shift?.overtime_minutes || 0,
      currentPendingMinutes: shift?.pending_minutes || 0,
      actualCheckInAt: checkInAt,
      actualCheckOutAt: checkOutAt,
      actualTimes: formatActualPunchSummary(checkInAt, checkOutAt, shift?.starts_at),
      whatIsMissingOrRequested: `Xin duyệt +${ot.requested_minutes} phút tăng ca sau giờ ca`,
      hasExplanation: true,
      explanationMessage: ot.reason || null,
      proposedStart: null,
      proposedEnd: null,
      evidence: `Ngoài ca thực tế đề xuất +${ot.requested_minutes} phút`,
      reason: ot.reason || 'Nhân viên không ghi lý do thêm',
      requestedPayable: `+${ot.requested_minutes} phút tăng ca`,
      impactSummary:
        status === 'pending'
          ? `Nếu duyệt đủ: +${ot.requested_minutes} phút OT (hiện 0 phút OT được tính lương)`
          : status === 'approved'
            ? `Đã cộng +${ot.approved_minutes ?? 0} phút OT vào giờ công duyệt`
            : 'Đã từ chối: +0 phút OT',
      proposedMinutes: ot.requested_minutes,
      approvedMinutes: ot.approved_minutes ?? null,
      status,
      reviewedByName: reviewer ? `${reviewer.full_name} (${reviewer.employee_code || 'QL'})` : null,
      reviewedAt: ot.reviewed_at ?? null,
      reviewNote: ot.review_note ?? null,
    });
  }

  for (const exc of state.attendanceExceptions) {
    if (exc.kind === 'unscheduled_overtime') continue;
    const profile = state.profiles.find((p) => p.id === exc.employee_id);
    const shift = state.shifts.find((s) => s.id === exc.shift_id);
    const expl = state.explanations
      .filter((x) => x.exception_id === exc.id)
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime())[0];
    const reviewerId = exc.reviewed_by ?? expl?.reviewed_by ?? null;
    const reviewer = reviewerId ? state.profiles.find((p) => p.id === reviewerId) : null;
    const events = shift
      ? state.attendanceEvents
          .filter((a) => a.shift_id === shift.id && a.employee_id === shift.employee_id)
          .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime())
      : [];
    const checkInAt = events.find((e) => e.event === 'check_in')?.occurred_at ?? null;
    const checkOutAt = [...events].reverse().find((e) => e.event === 'check_out')?.occurred_at ?? null;
    const scheduledMinutes = shift
      ? Math.max(
          0,
          Math.floor((new Date(shift.ends_at).getTime() - new Date(shift.starts_at).getTime()) / 60000) -
            (shift.break_minutes || 0),
        )
      : 0;
    const currentRegular = shift?.regular_minutes || 0;
    const hasExplanation = Boolean(expl);
    const sStartIso = shift?.starts_at || exc.detected_at;
    const sEndIso = shift?.ends_at || exc.detected_at;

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

    const proposedMinsFromExpl =
      expl && expl.proposed_start && expl.proposed_end && shift
        ? Math.max(
            0,
            Math.floor(
              (Math.min(new Date(expl.proposed_end).getTime(), new Date(shift.ends_at).getTime()) -
                Math.max(new Date(expl.proposed_start).getTime(), new Date(shift.starts_at).getTime())) /
                60000,
            ) - (shift.break_minutes || 0),
          )
        : hasExplanation
          ? scheduledMinutes
          : undefined;

    const status = exc.status === 'open' || exc.status === 'submitted' ? 'pending' : (exc.status as 'approved' | 'rejected');
    const impactSummary =
      status === 'pending'
        ? hasExplanation
          ? `Giải trình đề xuất ${proposedMinsFromExpl ?? scheduledMinutes} phút công thường (thay đổi +${Math.max(0, (proposedMinsFromExpl ?? scheduledMinutes) - currentRegular)} phút so với hiện tại ${currentRegular}p)`
          : `Chưa có giải trình — hiện giữ ${currentRegular}/${scheduledMinutes}p công thường (không tự cộng đủ ca)`
        : status === 'approved'
          ? `Đã xác nhận ${currentRegular}/${scheduledMinutes} phút công thường (giờ chấm gốc giữ nguyên)`
          : `Đã từ chối — giữ nguyên ${currentRegular} phút công thực tế`;

    items.push({
      id: exc.id,
      explanationId: expl?.id,
      shiftId: exc.shift_id,
      employeeId: exc.employee_id,
      employeeCode: profile?.employee_code || 'NV',
      employeeName: profile?.full_name || 'Nhân viên',
      category: 'missing_punch',
      kind: 'exception',
      exceptionKind: exc.kind,
      typeLabel,
      sourceKind: hasExplanation ? 'employee_explanation' : 'auto_alert',
      sourceLabel: hasExplanation ? 'Giải trình từ nhân viên' : 'Cảnh báo tự động từ hệ thống',
      dateStr: formatMockVnDate(sStartIso),
      shiftStartsAt: sStartIso,
      shiftEndsAt: sEndIso,
      shiftTime: formatMockScheduledShift(shift),
      scheduledMinutes,
      currentRegularMinutes: currentRegular,
      currentOvertimeMinutes: shift?.overtime_minutes || 0,
      currentPendingMinutes: shift?.pending_minutes || 0,
      actualCheckInAt: checkInAt,
      actualCheckOutAt: checkOutAt,
      actualTimes: formatActualPunchSummary(checkInAt, checkOutAt, shift?.starts_at),
      whatIsMissingOrRequested,
      hasExplanation,
      explanationMessage: expl?.message ?? null,
      proposedStart: expl?.proposed_start ?? null,
      proposedEnd: expl?.proposed_end ?? null,
      evidence: checkInAt || checkOutAt ? formatActualPunchSummary(checkInAt, checkOutAt, shift?.starts_at) : 'Không có lượt chấm gốc',
      reason: expl ? expl.message : 'Chưa có giải trình',
      requestedPayable: hasExplanation
        ? `Xác nhận ${proposedMinsFromExpl ?? scheduledMinutes} phút công thường`
        : 'Chờ quản lý xem & xác nhận thủ công',
      impactSummary,
      proposedMinutes: proposedMinsFromExpl,
      approvedMinutes: status === 'approved' ? currentRegular : status === 'rejected' ? 0 : null,
      status,
      reviewedByName: reviewer ? `${reviewer.full_name} (${reviewer.employee_code || 'QL'})` : null,
      reviewedAt: exc.resolved_at ?? expl?.reviewed_at ?? null,
      reviewNote: exc.review_note ?? expl?.review_note ?? null,
    });
  }

  return items;
}

export function mockReviewApproval(
  item: ApprovalItemData,
  approved: boolean,
  options?: ReviewApprovalOptions,
) {
  const actor = requireActor();
  if (!isManagerRole(actor.role)) throw new Error('PERMISSION_DENIED_NOT_MANAGER');

  const decision = approved ? 'approved' : 'rejected';
  const decidedAt = nowIso();
  if (item.kind === 'overtime') {
    const ot = state.overtimeRequests.find((o) => o.id === item.id);
    if (!ot) throw new Error('OVERTIME_REQUEST_NOT_FOUND');
    const shift = state.shifts.find((s) => s.id === ot.shift_id)!;
    if (isShiftInLockedPeriod(shift.starts_at)) throw new Error('PAYROLL_PERIOD_LOCKED');

    const requestedChoice = options?.approvedMinutes ?? item.proposedMinutes ?? ot.requested_minutes;
    const approvedMins = approved
      ? Math.max(0, Math.min(requestedChoice, ot.requested_minutes))
      : 0;
    ot.status = decision;
    ot.approved_minutes = approvedMins;
    ot.reviewed_by = actor.id;
    ot.reviewed_at = decidedAt;
    ot.review_note = options?.reviewNote ?? null;
    shift.overtime_minutes = approvedMins;
    shift.pending_minutes = 0;
    const otExc = state.attendanceExceptions.find(
      (e) => e.shift_id === shift.id && e.kind === 'unscheduled_overtime',
    );
    if (otExc) {
      otExc.status = decision;
      otExc.resolved_at = decidedAt;
      otExc.reviewed_by = actor.id;
      otExc.review_note = options?.reviewNote ?? null;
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

  const hasExplicitInput =
    options?.confirmedMinutes !== undefined ||
    Boolean(options?.payableStart && options?.payableEnd);

  if (
    approved &&
    (exc.kind === 'missing_check_in' || exc.kind === 'missing_check_out') &&
    !expl &&
    !hasExplicitInput
  ) {
    throw new Error('EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED');
  }

  const openOtMins = state.overtimeRequests
    .filter((o) => o.shift_id === shift.id && (o.status === 'open' || o.status === 'submitted'))
    .reduce((sum, o) => sum + o.requested_minutes, 0);

  const scheduledNet = Math.max(
    0,
    Math.floor((new Date(shift.ends_at).getTime() - new Date(shift.starts_at).getTime()) / 60000) -
      (shift.break_minutes || 0),
  );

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

    let reg = shift.regular_minutes || 0;
    let pStart: string | null = options?.payableStart ?? expl?.proposed_start ?? shift.starts_at;
    let pEnd: string | null = options?.payableEnd ?? expl?.proposed_end ?? shift.ends_at;

    if (options?.payableStart && options?.payableEnd) {
      const clampedStart = Math.max(new Date(options.payableStart).getTime(), new Date(shift.starts_at).getTime());
      const clampedEnd = Math.min(new Date(options.payableEnd).getTime(), new Date(shift.ends_at).getTime());
      if (clampedEnd < clampedStart) throw new Error('INVALID_PAYABLE_RANGE');
      pStart = new Date(clampedStart).toISOString();
      pEnd = new Date(clampedEnd).toISOString();
      reg = Math.max(0, Math.floor((clampedEnd - clampedStart) / 60000) - (shift.break_minutes || 0));
    } else if (options?.confirmedMinutes !== undefined) {
      if (options.confirmedMinutes < 0 || options.confirmedMinutes > scheduledNet) {
        throw new Error('EXCEEDS_SCHEDULED_SHIFT_MINUTES');
      }
      reg = options.confirmedMinutes;
      const startMs = new Date(shift.starts_at).getTime();
      const endMs = Math.min(
        new Date(shift.ends_at).getTime(),
        startMs + (reg + (shift.break_minutes || 0)) * 60000,
      );
      pStart = new Date(startMs).toISOString();
      pEnd = new Date(endMs).toISOString();
    } else if (!expl) {
      if (exc.kind === 'late') {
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
      const clampedStart = Math.max(new Date(pStart!).getTime(), new Date(shift.starts_at).getTime());
      const clampedEnd = Math.min(new Date(pEnd!).getTime(), new Date(shift.ends_at).getTime());
      pStart = new Date(clampedStart).toISOString();
      pEnd = new Date(clampedEnd).toISOString();
      reg = Math.max(0, Math.floor((clampedEnd - clampedStart) / 60000) - (shift.break_minutes || 0));
    } else {
      const clampedStart = Math.max(new Date(pStart!).getTime(), new Date(shift.starts_at).getTime());
      const clampedEnd = Math.min(new Date(pEnd!).getTime(), new Date(shift.ends_at).getTime());
      pStart = new Date(clampedStart).toISOString();
      pEnd = new Date(clampedEnd).toISOString();
      reg = Math.max(0, Math.floor((clampedEnd - clampedStart) / 60000) - (shift.break_minutes || 0));
    }

    shift.payable_start = pStart;
    shift.payable_end = pEnd;
    shift.regular_minutes = reg;
    shift.pending_minutes = openOtMins;
    shift.status = 'approved';
  } else {
    shift.pending_minutes = openOtMins;
  }

  exc.status = decision;
  exc.resolved_at = decidedAt;
  exc.reviewed_by = actor.id;
  exc.review_note = options?.reviewNote ?? null;
  if (expl) {
    expl.status = decision;
    expl.reviewed_by = actor.id;
    expl.reviewed_at = decidedAt;
    if (options?.reviewNote) expl.review_note = options.reviewNote;
  }
}

export function mockFetchSwappableShifts(fromIso?: string, toIso?: string): SwappableShiftItem[] {
  requireActor();
  const cur = nowMs();
  const fromMs = fromIso ? new Date(fromIso).getTime() : null;
  const toMs = toIso ? new Date(toIso).getTime() : null;

  return state.shifts
    .filter((s) => {
      const prof = state.profiles.find((p) => p.id === s.employee_id && p.active);
      if (!prof) return false;
      if (s.status !== 'scheduled') return false;
      if (new Date(s.starts_at).getTime() <= cur) return false;
      if (fromMs !== null && new Date(s.ends_at).getTime() < fromMs) return false;
      if (toMs !== null && new Date(s.starts_at).getTime() > toMs) return false;
      if (state.attendanceEvents.some((ae) => ae.shift_id === s.id)) return false;
      if (isShiftInLockedPeriod(s.starts_at)) return false;
      return true;
    })
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
    .map((s) => {
      const prof = state.profiles.find((p) => p.id === s.employee_id)!;
      return {
        shift_id: s.id,
        employee_id: s.employee_id,
        employee_code: prof.employee_code || 'NV',
        employee_name: prof.full_name || 'Nhân viên',
        location_id: s.location_id,
        starts_at: s.starts_at,
        ends_at: s.ends_at,
        note: s.note,
        is_holiday: Boolean(s.is_holiday),
      };
    });
}

export function mockFetchMyShiftSwaps(): ShiftSwapRequestData[] {
  const actor = currentActor();
  if (!actor) return [];
  return state.shiftSwapRequests
    .filter(
      (sr) =>
        sr.requester_employee_id === actor.id ||
        sr.target_employee_id === actor.id ||
        isManagerRole(actor.role),
    )
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function hasMockSwapOverlap(employeeId: string, excludingShiftId: string, incomingShift: DbShift): boolean {
  const inStart = new Date(incomingShift.starts_at).getTime();
  const inEnd = new Date(incomingShift.ends_at).getTime();
  return state.shifts.some((s) => {
    if (s.employee_id !== employeeId || s.id === excludingShiftId || s.status === 'cancelled') {
      return false;
    }
    const sStart = new Date(s.starts_at).getTime();
    const sEnd = new Date(s.ends_at).getTime();
    return sStart < inEnd && sEnd > inStart;
  });
}

export function mockRequestShiftSwap(input: {
  requesterShiftId: string;
  targetShiftId: string;
  note?: string;
}): ShiftSwapRequestData {
  const actor = requireActor();
  const cur = nowMs();
  if (!input.requesterShiftId || !input.targetShiftId || input.requesterShiftId === input.targetShiftId) {
    throw new Error('INVALID_SWAP_SHIFTS');
  }

  const reqShift = state.shifts.find((s) => s.id === input.requesterShiftId);
  const tgtShift = state.shifts.find((s) => s.id === input.targetShiftId);
  if (!reqShift || !tgtShift) throw new Error('SHIFT_NOT_FOUND');
  if (reqShift.employee_id !== actor.id) throw new Error('REQUESTER_SHIFT_NOT_OWNED');
  if (tgtShift.employee_id === actor.id) throw new Error('CANNOT_SWAP_WITH_SELF');

  const tgtProfile = state.profiles.find((p) => p.id === tgtShift.employee_id && p.active);
  if (!tgtProfile) throw new Error('TARGET_EMPLOYEE_INACTIVE');
  if (reqShift.status !== 'scheduled' || tgtShift.status !== 'scheduled') {
    throw new Error('SHIFT_NOT_SWAPPABLE');
  }
  if (new Date(reqShift.starts_at).getTime() <= cur || new Date(tgtShift.starts_at).getTime() <= cur) {
    throw new Error('SHIFT_ALREADY_STARTED');
  }
  if (state.attendanceEvents.some((ae) => ae.shift_id === reqShift.id || ae.shift_id === tgtShift.id)) {
    throw new Error('SHIFT_ALREADY_PUNCHED');
  }
  if (isShiftInLockedPeriod(reqShift.starts_at) || isShiftInLockedPeriod(tgtShift.starts_at)) {
    throw new Error('PAYROLL_PERIOD_LOCKED');
  }
  if (
    state.shiftSwapRequests.some(
      (sr) =>
        sr.status === 'pending' &&
        sr.requester_shift_id === reqShift.id &&
        sr.target_shift_id === tgtShift.id,
    )
  ) {
    throw new Error('DUPLICATE_SWAP_REQUEST');
  }

  if (
    hasMockSwapOverlap(reqShift.employee_id, reqShift.id, tgtShift) ||
    hasMockSwapOverlap(tgtShift.employee_id, tgtShift.id, reqShift)
  ) {
    throw new Error('SWAP_SCHEDULE_OVERLAP');
  }

  const beforeSchedule: ShiftSwapScheduleSnapshot = {
    requester: {
      employee_id: actor.id,
      employee_code: actor.employee_code || 'NV',
      full_name: actor.full_name || 'Nhân viên',
      shift_id: reqShift.id,
      starts_at: reqShift.starts_at,
      ends_at: reqShift.ends_at,
    },
    target: {
      employee_id: tgtProfile.id,
      employee_code: tgtProfile.employee_code || 'NV',
      full_name: tgtProfile.full_name || 'Nhân viên',
      shift_id: tgtShift.id,
      starts_at: tgtShift.starts_at,
      ends_at: tgtShift.ends_at,
    },
  };

  const afterSchedule: ShiftSwapScheduleSnapshot = {
    requester: {
      employee_id: actor.id,
      employee_code: actor.employee_code || 'NV',
      full_name: actor.full_name || 'Nhân viên',
      shift_id: tgtShift.id,
      starts_at: tgtShift.starts_at,
      ends_at: tgtShift.ends_at,
    },
    target: {
      employee_id: tgtProfile.id,
      employee_code: tgtProfile.employee_code || 'NV',
      full_name: tgtProfile.full_name || 'Nhân viên',
      shift_id: reqShift.id,
      starts_at: reqShift.starts_at,
      ends_at: reqShift.ends_at,
    },
  };

  const created: ShiftSwapRequestData = {
    id: uid('swap'),
    organization_id: state.organizationId,
    requester_employee_id: actor.id,
    target_employee_id: tgtProfile.id,
    requester_shift_id: reqShift.id,
    target_shift_id: tgtShift.id,
    status: 'pending',
    note: input.note?.trim() || null,
    response_note: null,
    before_schedule: beforeSchedule,
    after_schedule: afterSchedule,
    created_at: nowIso(),
    responded_by: null,
    responded_at: null,
    executed_at: null,
  };
  state.shiftSwapRequests.push(created);
  state.auditLogs.push({
    action: 'shift_swap:requested',
    entityType: 'shift_swap_requests',
    entityId: created.id,
    at: created.created_at,
  });
  return created;
}

export function mockRespondShiftSwap(input: {
  swapId: string;
  decision: 'accepted' | 'rejected';
  note?: string;
}): ShiftSwapRequestData {
  const actor = requireActor();
  const cur = nowMs();
  const curIso = new Date(cur).toISOString();
  const swap = state.shiftSwapRequests.find((sr) => sr.id === input.swapId);
  if (!swap) throw new Error('SWAP_REQUEST_NOT_FOUND');
  if (swap.target_employee_id !== actor.id) throw new Error('ONLY_TARGET_CAN_RESPOND');
  if (swap.status !== 'pending') throw new Error('SWAP_NOT_PENDING');

  if (input.decision === 'rejected') {
    swap.status = 'rejected';
    swap.responded_by = actor.id;
    swap.responded_at = curIso;
    swap.response_note = input.note?.trim() || null;
    state.auditLogs.push({
      action: 'shift_swap:rejected',
      entityType: 'shift_swap_requests',
      entityId: swap.id,
      at: curIso,
    });
    return swap;
  }

  const reqActive = state.profiles.some((p) => p.id === swap.requester_employee_id && p.active);
  const tgtActive = state.profiles.some((p) => p.id === swap.target_employee_id && p.active);
  if (!reqActive || !tgtActive) throw new Error('EMPLOYEE_INACTIVE');

  const reqShift = state.shifts.find((s) => s.id === swap.requester_shift_id);
  const tgtShift = state.shifts.find((s) => s.id === swap.target_shift_id);
  if (!reqShift || !tgtShift) throw new Error('SHIFT_NOT_FOUND');
  if (
    reqShift.employee_id !== swap.requester_employee_id ||
    tgtShift.employee_id !== swap.target_employee_id
  ) {
    throw new Error('SHIFT_OWNER_CHANGED');
  }
  if (
    reqShift.starts_at !== swap.before_schedule.requester.starts_at ||
    reqShift.ends_at !== swap.before_schedule.requester.ends_at ||
    tgtShift.starts_at !== swap.before_schedule.target.starts_at ||
    tgtShift.ends_at !== swap.before_schedule.target.ends_at
  ) {
    throw new Error('SHIFT_SCHEDULE_CHANGED');
  }
  if (reqShift.status !== 'scheduled' || tgtShift.status !== 'scheduled') {
    throw new Error('SHIFT_NOT_SWAPPABLE');
  }
  if (new Date(reqShift.starts_at).getTime() <= cur || new Date(tgtShift.starts_at).getTime() <= cur) {
    throw new Error('SHIFT_ALREADY_STARTED');
  }
  if (state.attendanceEvents.some((ae) => ae.shift_id === reqShift.id || ae.shift_id === tgtShift.id)) {
    throw new Error('SHIFT_ALREADY_PUNCHED');
  }
  if (isShiftInLockedPeriod(reqShift.starts_at) || isShiftInLockedPeriod(tgtShift.starts_at)) {
    throw new Error('PAYROLL_PERIOD_LOCKED');
  }
  if (
    hasMockSwapOverlap(swap.requester_employee_id, reqShift.id, tgtShift) ||
    hasMockSwapOverlap(swap.target_employee_id, tgtShift.id, reqShift)
  ) {
    throw new Error('SWAP_SCHEDULE_OVERLAP');
  }

  reqShift.employee_id = swap.target_employee_id;
  tgtShift.employee_id = swap.requester_employee_id;
  swap.status = 'accepted';
  swap.responded_by = actor.id;
  swap.responded_at = curIso;
  swap.executed_at = curIso;
  swap.response_note = input.note?.trim() || null;

  for (const other of state.shiftSwapRequests) {
    if (
      other.id !== swap.id &&
      other.status === 'pending' &&
      (other.requester_shift_id === reqShift.id ||
        other.requester_shift_id === tgtShift.id ||
        other.target_shift_id === reqShift.id ||
        other.target_shift_id === tgtShift.id)
    ) {
      other.status = 'cancelled';
      other.responded_by = actor.id;
      other.responded_at = curIso;
      other.response_note = 'Tự động hủy do một trong hai ca đã được đổi ở yêu cầu khác';
    }
  }

  state.auditLogs.push({
    action: 'shift_swap:accepted',
    entityType: 'shift_swap_requests',
    entityId: swap.id,
    at: curIso,
  });
  return swap;
}

export function mockCancelShiftSwap(input: { swapId: string; note?: string }): ShiftSwapRequestData {
  const actor = requireActor();
  const curIso = nowIso();
  const swap = state.shiftSwapRequests.find((sr) => sr.id === input.swapId);
  if (!swap) throw new Error('SWAP_REQUEST_NOT_FOUND');
  if (swap.requester_employee_id !== actor.id) throw new Error('ONLY_REQUESTER_CAN_CANCEL');
  if (swap.status !== 'pending') throw new Error('SWAP_NOT_PENDING');

  swap.status = 'cancelled';
  swap.responded_by = actor.id;
  swap.responded_at = curIso;
  swap.response_note = input.note?.trim() || 'Người gửi tự hủy yêu cầu đổi ca';
  state.auditLogs.push({
    action: 'shift_swap:cancelled',
    entityType: 'shift_swap_requests',
    entityId: swap.id,
    at: curIso,
  });
  return swap;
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

    const regularAmount1x =
      p.payroll_type === 'hourly'
        ? Math.round((regularMins / 60) * hourlyRate)
        : Math.round(Math.min(1, regularMins / stdMinutes) * monthlySalary);

    // Split in-shift regular minutes across Vietnam calendar dates & aggregate multipliers (no stacking)
    const segMap = new Map<
      string,
      { work_date: string; minutes: number; multiplier: number; label: string | null }
    >();
    for (const s of empShifts) {
      if ((s.regular_minutes || 0) <= 0) continue;
      const segments = splitShiftByVnDate(
        s.starts_at,
        s.ends_at,
        s.regular_minutes || 0,
        s.payable_start,
        s.payable_end,
      );
      for (const seg of segments) {
        const rule = state.dayMultipliers.find(
          (dm) => dm.active && dm.work_date === seg.workDate,
        );
        const mult = rule ? Number(rule.multiplier) : 1;
        const label = rule ? rule.label : null;
        const prevSeg = segMap.get(seg.workDate);
        if (prevSeg) {
          prevSeg.minutes += seg.minutes;
        } else {
          segMap.set(seg.workDate, {
            work_date: seg.workDate,
            minutes: seg.minutes,
            multiplier: mult,
            label,
          });
        }
      }
    }

    const breakdown: DayMultiplierBreakdownEntry[] = Array.from(segMap.values())
      .sort((a, b) => a.work_date.localeCompare(b.work_date))
      .map((entry) => {
        const basePart = Math.round((entry.minutes / 60) * equivRate);
        const extraPart = Math.round((entry.minutes / 60) * equivRate * (entry.multiplier - 1));
        return {
          work_date: entry.work_date,
          minutes: entry.minutes,
          multiplier: entry.multiplier,
          label: entry.label,
          base_amount: basePart,
          extra_amount: extraPart,
          total_amount: Math.round((entry.minutes / 60) * equivRate * entry.multiplier),
        };
      });

    const dayMultiplierMinutes = breakdown
      .filter((b) => b.multiplier !== 1)
      .reduce((acc, b) => acc + b.minutes, 0);
    const rawDayMultiplierExtra = Array.from(segMap.values()).reduce(
      (acc, entry) => acc + (entry.minutes / 60) * equivRate * (entry.multiplier - 1),
      0,
    );
    const dayMultiplierAmount = Math.round(rawDayMultiplierExtra);

    // Trial confirmed extra-time formula: exact minutes x converted hourly rate (1x, no day/OT multiplier, no rounding down)
    const overtimeAmount = Math.round((overtimeMins / 60) * equivRate);
    const pendingAmount = Math.round((pendingMins / 60) * equivRate);

    const existingIdx = state.payrollLines.findIndex(
      (l) => l.period_id === period!.id && l.employee_id === p.id,
    );
    const adjustmentAmount =
      existingIdx >= 0 ? Number(state.payrollLines[existingIdx].adjustment_amount || 0) : 0;
    const baseAmount = regularAmount1x + dayMultiplierAmount + overtimeAmount;
    const line: DbPayrollLine = {
      id: existingIdx >= 0 ? state.payrollLines[existingIdx].id : uid('pl'),
      period_id: period.id,
      organization_id: state.organizationId,
      employee_id: p.id,
      regular_minutes: regularMins,
      overtime_minutes: overtimeMins,
      holiday_minutes: holidayMins,
      day_multiplier_minutes: dayMultiplierMinutes,
      pending_minutes: pendingMins,
      base_amount: baseAmount,
      overtime_amount: overtimeAmount,
      holiday_amount: dayMultiplierAmount,
      day_multiplier_amount: dayMultiplierAmount,
      day_multiplier_breakdown: breakdown,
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

export function mockFetchDayMultipliers(): DbDayMultiplier[] {
  if (!currentActor()) return [];
  return state.dayMultipliers
    .filter((dm) => dm.active)
    .sort((a, b) => a.work_date.localeCompare(b.work_date));
}

export function mockFetchDayMultiplierHistories(): DbDayMultiplierHistory[] {
  const actor = currentActor();
  if (!actor || !isManagerRole(actor.role)) return [];
  return [...state.dayMultiplierHistories].sort((a, b) =>
    b.changed_at.localeCompare(a.changed_at),
  );
}

export function mockUpsertDayMultipliers(input: {
  dates: string[];
  multiplier: number;
  label?: string;
  note?: string;
}): DbDayMultiplier[] {
  const actor = requireActor();
  if (actor.role !== 'owner') {
    throw new Error('OWNER_REQUIRED_FOR_DAY_MULTIPLIER');
  }
  const uniqueDates = Array.from(new Set(input.dates.filter(Boolean))).sort();
  if (uniqueDates.length === 0) throw new Error('DAY_MULTIPLIER_DATES_REQUIRED');
  if (!Number.isFinite(input.multiplier) || input.multiplier <= 0 || input.multiplier > 10) {
    throw new Error('INVALID_DAY_MULTIPLIER');
  }

  const roundedMult = Math.round(input.multiplier * 100) / 100;
  const cleanLabel = input.label?.trim() || null;
  const cleanNote = input.note?.trim() || null;
  const savedRows: DbDayMultiplier[] = [];
  const nowStr = nowIso();

  for (const workDate of uniqueDates) {
    const locked = state.payrollPeriods.some(
      (p) =>
        (p.status === 'locked' || p.status === 'paid') &&
        workDate >= p.starts_on &&
        workDate <= p.ends_on,
    );
    if (locked) throw new Error('PAYROLL_PERIOD_LOCKED');

    const existing = state.dayMultipliers.find((d) => d.work_date === workDate);
    const oldMult = existing && existing.active ? existing.multiplier : 1;
    const oldLabel = existing && existing.active ? existing.label : null;

    if (roundedMult === 1) {
      if (existing && existing.active) {
        existing.active = false;
        existing.multiplier = 1;
        existing.label = null;
        existing.updated_by = actor.id;
        existing.updated_at = nowStr;
        state.dayMultiplierHistories.push({
          id: uid('dmh'),
          organization_id: state.organizationId,
          work_date: workDate,
          action: 'remove',
          old_multiplier: oldMult,
          new_multiplier: 1,
          old_label: oldLabel,
          new_label: null,
          note: cleanNote || 'Đưa hệ số ngày về mặc định 1×',
          changed_by: actor.id,
          changed_at: nowStr,
        });
      }
      continue;
    }

    const action: 'set' | 'update' = existing && existing.active ? 'update' : 'set';
    if (existing) {
      existing.multiplier = roundedMult;
      existing.label = cleanLabel;
      existing.active = true;
      existing.updated_by = actor.id;
      existing.updated_at = nowStr;
      savedRows.push(existing);
    } else {
      const row: DbDayMultiplier = {
        id: uid('dm'),
        organization_id: state.organizationId,
        work_date: workDate,
        multiplier: roundedMult,
        label: cleanLabel,
        active: true,
        updated_by: actor.id,
        created_at: nowStr,
        updated_at: nowStr,
      };
      state.dayMultipliers.push(row);
      savedRows.push(row);
    }

    state.dayMultiplierHistories.push({
      id: uid('dmh'),
      organization_id: state.organizationId,
      work_date: workDate,
      action,
      old_multiplier: oldMult,
      new_multiplier: roundedMult,
      old_label: oldLabel,
      new_label: cleanLabel,
      note:
        cleanNote ||
        (action === 'set'
          ? 'Cài hệ số nhân lương theo ngày'
          : 'Cập nhật hệ số nhân lương theo ngày'),
      changed_by: actor.id,
      changed_at: nowStr,
    });
  }

  for (const period of state.payrollPeriods) {
    if (
      (period.status === 'draft' || period.status === 'review') &&
      uniqueDates.some((d) => d >= period.starts_on && d <= period.ends_on)
    ) {
      mockRefreshPayrollPeriod(period.id);
    }
  }

  return savedRows;
}

export function mockRemoveDayMultiplier(input: {
  workDate: string;
  note?: string;
}): boolean {
  const actor = requireActor();
  if (actor.role !== 'owner') {
    throw new Error('OWNER_REQUIRED_FOR_DAY_MULTIPLIER');
  }
  const locked = state.payrollPeriods.some(
    (p) =>
      (p.status === 'locked' || p.status === 'paid') &&
      input.workDate >= p.starts_on &&
      input.workDate <= p.ends_on,
  );
  if (locked) throw new Error('PAYROLL_PERIOD_LOCKED');

  const existing = state.dayMultipliers.find(
    (d) => d.work_date === input.workDate && d.active,
  );
  if (!existing) return false;

  const nowStr = nowIso();
  const oldMult = existing.multiplier;
  const oldLabel = existing.label;
  existing.active = false;
  existing.multiplier = 1;
  existing.label = null;
  existing.updated_by = actor.id;
  existing.updated_at = nowStr;

  state.dayMultiplierHistories.push({
    id: uid('dmh'),
    organization_id: state.organizationId,
    work_date: input.workDate,
    action: 'remove',
    old_multiplier: oldMult,
    new_multiplier: 1,
    old_label: oldLabel,
    new_label: null,
    note: input.note?.trim() || 'Gỡ hệ số ngày, đưa về mặc định 1×',
    changed_by: actor.id,
    changed_at: nowStr,
  });

  for (const period of state.payrollPeriods) {
    if (
      (period.status === 'draft' || period.status === 'review') &&
      input.workDate >= period.starts_on &&
      input.workDate <= period.ends_on
    ) {
      mockRefreshPayrollPeriod(period.id);
    }
  }
  return true;
}

export interface MockAcceptanceAdapter {
  getSession: typeof mockGetSession;
  signIn: (loginId: string, pass: string) => ReturnType<typeof mockSignIn>;
  signInDemo: (employeeCode: string) => ReturnType<typeof mockSignInDemo>;
  signOut: () => void;
  listGoogleTestAccounts: typeof mockListGoogleTestAccounts;
  validateActivationToken: (token: string) => ReturnType<typeof mockValidateActivationToken>;
  claimActivation: (
    token: string,
    mockEmail: string,
  ) => ReturnType<typeof mockClaimActivation>;
  signInGoogle: (
    mockEmail: string,
    portal: 'employee' | 'manager',
  ) => ReturnType<typeof mockSignInGoogle>;
  fetchGoogleLinkAdminState: typeof mockFetchGoogleLinkAdminState;
  createActivationLink: (profileId: string, expiresInHours?: number) => ActivationLinkIssueResult;
  cancelActivationLink: (profileId: string) => { profileId: string; cancelledCount: number };
  approveGoogleLinkRequest: (requestId: string, note?: string) => DbProfile;
  rejectGoogleLinkRequest: (requestId: string, note?: string) => void;
  unlinkGoogleIdentity: (profileId: string, reason?: string) => DbProfile;
  revokeStaffAccess: (profileId: string, reason?: string) => DbProfile;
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
  fetchAttendanceForShift: (shiftId: string) => DbAttendanceEvent[];
  fetchAttendanceDashboard: typeof mockFetchAttendanceDashboard;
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
  reviewApproval: (item: ApprovalItemData, approved: boolean, options?: ReviewApprovalOptions) => void;
  fetchSwappableShifts: (fromIso?: string, toIso?: string) => SwappableShiftItem[];
  fetchMyShiftSwaps: () => ShiftSwapRequestData[];
  requestShiftSwap: (input: Parameters<typeof mockRequestShiftSwap>[0]) => ShiftSwapRequestData;
  respondShiftSwap: (input: Parameters<typeof mockRespondShiftSwap>[0]) => ShiftSwapRequestData;
  cancelShiftSwap: (input: Parameters<typeof mockCancelShiftSwap>[0]) => ShiftSwapRequestData;
  refreshPayrollPeriod: (periodId?: string | null) => DbPayrollPeriod;
  fetchCurrentPayrollPeriod: typeof mockFetchCurrentPayrollPeriod;
  fetchPayrollLines: typeof mockFetchPayrollLines;
  lockPayroll: (periodId: string) => DbPayrollPeriod;
  fetchDayMultipliers: typeof mockFetchDayMultipliers;
  fetchDayMultiplierHistories: typeof mockFetchDayMultiplierHistories;
  upsertDayMultipliers: typeof mockUpsertDayMultipliers;
  removeDayMultiplier: typeof mockRemoveDayMultiplier;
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
    listGoogleTestAccounts: () => mockListGoogleTestAccounts(),
    validateActivationToken: (token) => mockValidateActivationToken(token),
    claimActivation: (token, mockEmail) => {
      const res = mockClaimActivation(token, mockEmail);
      persistMockState();
      return res;
    },
    signInGoogle: (mockEmail, portal) => {
      const res = mockSignInGoogle(mockEmail, portal);
      persistMockState();
      return res;
    },
    fetchGoogleLinkAdminState: () => mockFetchGoogleLinkAdminState(),
    createActivationLink: (profileId, expiresInHours) => {
      const res = mockCreateActivationLink(profileId, expiresInHours);
      persistMockState();
      return res;
    },
    cancelActivationLink: (profileId) => {
      const res = mockCancelActivationLink(profileId);
      persistMockState();
      return res;
    },
    approveGoogleLinkRequest: (requestId, note) => {
      const res = mockApproveGoogleLinkRequest(requestId, note);
      persistMockState();
      return res;
    },
    rejectGoogleLinkRequest: (requestId, note) => {
      mockRejectGoogleLinkRequest(requestId, note);
      persistMockState();
    },
    unlinkGoogleIdentity: (profileId, reason) => {
      const res = mockUnlinkGoogleIdentity(profileId, reason);
      persistMockState();
      return res;
    },
    revokeStaffAccess: (profileId, reason) => {
      const res = mockRevokeStaffAccess(profileId, reason);
      persistMockState();
      return res;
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
    fetchAttendanceDashboard: (employeeId) => mockFetchAttendanceDashboard(employeeId),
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
    reviewApproval: (item, approved, options) => {
      mockReviewApproval(item, approved, options);
      persistMockState();
    },
    fetchSwappableShifts: (fromIso, toIso) => mockFetchSwappableShifts(fromIso, toIso),
    fetchMyShiftSwaps: () => mockFetchMyShiftSwaps(),
    requestShiftSwap: (input) => {
      const res = mockRequestShiftSwap(input);
      persistMockState();
      return res;
    },
    respondShiftSwap: (input) => {
      const res = mockRespondShiftSwap(input);
      persistMockState();
      return res;
    },
    cancelShiftSwap: (input) => {
      const res = mockCancelShiftSwap(input);
      persistMockState();
      return res;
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
    fetchDayMultipliers: () => mockFetchDayMultipliers(),
    fetchDayMultiplierHistories: () => mockFetchDayMultiplierHistories(),
    upsertDayMultipliers: (input) => {
      const res = mockUpsertDayMultipliers(input);
      persistMockState();
      return res;
    },
    removeDayMultiplier: (input) => {
      const res = mockRemoveDayMultiplier(input);
      persistMockState();
      return res;
    },
  };
}
