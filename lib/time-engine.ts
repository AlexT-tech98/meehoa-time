/**
 * MEEHOA TIME V1 - Time & Payroll Engine
 * Scheduled / Actual / Payable separation, Exception Detection, GPS & Payroll Calculations
 */

export type ExceptionType =
  | 'missing_check_in'
  | 'missing_check_out'
  | 'late'
  | 'early_leave'
  | 'outside_geofence'
  | 'low_gps_accuracy'
  | 'unscheduled_overtime'
  | 'unscheduled_work'
  | 'duplicate_attendance';

export type GpsCoordinate = {
  lat: number;
  lng: number;
  accuracy?: number;
};

export type ShiftInput = {
  scheduledStart: string;
  scheduledEnd: string;
  checkIn?: string | null;
  checkOut?: string | null;
  approvedStart?: string | null;
  approvedEnd?: string | null;
  approvedOtMinutes?: number;
  otRejected?: boolean;
  graceMinutes?: number;
  roundingMinutes?: number;
  // GPS & Geofence
  shopLocation?: GpsCoordinate | null;
  shopRadiusMeters?: number;
  checkInGps?: GpsCoordinate | null;
  checkOutGps?: GpsCoordinate | null;
  maxGpsAccuracyMeters?: number;
};

export type ShiftResult = {
  scheduledMinutes: number;
  actualMinutes: number;
  payableMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  extraAfterShiftMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  exceptions: ExceptionType[];
  confidence: 'ready' | 'pending';
  effectiveStart: string | null;
  effectiveEnd: string | null;
  checkInDistanceMeters?: number | null;
  checkOutDistanceMeters?: number | null;
  checkInWithinGeofence?: boolean;
  checkOutWithinGeofence?: boolean;
};

export function formatExtraAfterShiftWarning(extraMinutes: number): string {
  return `Bạn làm thêm ${extraMinutes} phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt.`;
}

const minutesFromIso = (iso: string) => new Date(iso).getTime() / 60000;
const durationMinutes = (from: string, to: string) =>
  Math.max(0, Math.round(minutesFromIso(to) - minutesFromIso(from)));

/**
 * Apply rounding rule to minutes (e.g. 5m, 15m or 0)
 */
export function applyRounding(mins: number, rounding: number = 0): number {
  if (rounding <= 1) return Math.round(mins);
  return Math.round(mins / rounding) * rounding;
}

/**
 * Great-circle distance between two GPS coordinates in meters
 */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const r = 6371000; // meters
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}

/**
 * Evaluates a scheduled shift against check-in / check-out actuals and manager decisions
 */
export function evaluateShift(input: ShiftInput): ShiftResult {
  const grace = input.graceMinutes ?? 5;
  const rounding = input.roundingMinutes ?? 0;
  const maxAccuracy = input.maxGpsAccuracyMeters ?? 150;
  const exceptions: ExceptionType[] = [];

  const scheduledMinutes = durationMinutes(
    input.scheduledStart,
    input.scheduledEnd,
  );

  // Missing check-in / check-out detection
  if (!input.checkIn && !input.approvedStart) {
    exceptions.push('missing_check_in');
  }
  if (!input.checkOut && !input.approvedEnd) {
    exceptions.push('missing_check_out');
  }

  // Actual minutes from raw punches
  const actualMinutes =
    input.checkIn && input.checkOut
      ? durationMinutes(input.checkIn, input.checkOut)
      : 0;

  // Late and Early leave calculations
  const lateMinutes = input.checkIn
    ? Math.max(
        0,
        Math.round(
          minutesFromIso(input.checkIn) - minutesFromIso(input.scheduledStart),
        ),
      )
    : 0;
  const earlyLeaveMinutes = input.checkOut
    ? Math.max(
        0,
        Math.round(
          minutesFromIso(input.scheduledEnd) - minutesFromIso(input.checkOut),
        ),
      )
    : 0;

  if (lateMinutes > grace && !input.approvedStart) {
    exceptions.push('late');
  }
  if (earlyLeaveMinutes > grace && !input.approvedEnd) {
    exceptions.push('early_leave');
  }

  // Checkout after scheduled end without approved OT is unscheduled OT
  if (
    input.checkOut &&
    minutesFromIso(input.checkOut) > minutesFromIso(input.scheduledEnd)
  ) {
    if (!input.approvedOtMinutes && !input.otRejected) {
      exceptions.push('unscheduled_overtime');
    }
  }

  // GPS Geofence checks
  let checkInDist: number | null = null;
  let checkOutDist: number | null = null;
  if (input.shopLocation) {
    const radius = input.shopRadiusMeters ?? 120;

    if (input.checkInGps) {
      if (
        input.checkInGps.accuracy &&
        input.checkInGps.accuracy > maxAccuracy
      ) {
        exceptions.push('low_gps_accuracy');
      }
      checkInDist = distanceMeters(input.shopLocation, input.checkInGps);
      if (checkInDist > radius) {
        exceptions.push('outside_geofence');
      }
    }

    if (input.checkOutGps) {
      if (
        input.checkOutGps.accuracy &&
        input.checkOutGps.accuracy > maxAccuracy &&
        !exceptions.includes('low_gps_accuracy')
      ) {
        exceptions.push('low_gps_accuracy');
      }
      checkOutDist = distanceMeters(input.shopLocation, input.checkOutGps);
      if (checkOutDist > radius && !exceptions.includes('outside_geofence')) {
        exceptions.push('outside_geofence');
      }
    }
  }

  // Scheduled / Actual / Payable separation:
  // Approved start/end overrides take precedence (e.g. from approved explanations)
  const effectiveStart = input.approvedStart ?? input.checkIn ?? null;
  const effectiveEnd = input.approvedEnd ?? input.checkOut ?? null;

  const extraAfterShiftMinutes =
    input.checkOut && minutesFromIso(input.checkOut) > minutesFromIso(input.scheduledEnd)
      ? Math.max(0, Math.floor(minutesFromIso(input.checkOut) - minutesFromIso(input.scheduledEnd)))
      : 0;

  let regularMinutes = 0;
  if (effectiveStart && effectiveEnd) {
    const fullShiftGraceApplies =
      !input.approvedStart &&
      lateMinutes > 0 &&
      lateMinutes <= grace &&
      earlyLeaveMinutes === 0 &&
      Boolean(input.checkOut);
    // Payable is anchored to scheduled boundaries; <= 5m late still counts full shift if remaining conditions met
    const clampedStart = fullShiftGraceApplies
      ? minutesFromIso(input.scheduledStart)
      : Math.max(minutesFromIso(effectiveStart), minutesFromIso(input.scheduledStart));
    const clampedEnd = Math.min(
      minutesFromIso(effectiveEnd),
      minutesFromIso(input.scheduledEnd),
    );
    regularMinutes = Math.max(0, Math.round(clampedEnd - clampedStart));
  }

  // Only approved overtime is added to payable
  const overtimeMinutes =
    input.approvedOtMinutes && input.approvedOtMinutes > 0
      ? input.approvedOtMinutes
      : 0;

  // Unresolved missing check-in/out holds pay in pending status
  const unresolvedMissing =
    (!input.checkIn && !input.approvedStart) ||
    (!input.checkOut && !input.approvedEnd);

  const rawPayable = unresolvedMissing ? 0 : regularMinutes + overtimeMinutes;
  const payableMinutes = applyRounding(rawPayable, rounding);

  return {
    scheduledMinutes,
    actualMinutes,
    payableMinutes,
    regularMinutes: unresolvedMissing ? 0 : regularMinutes,
    overtimeMinutes: unresolvedMissing ? 0 : overtimeMinutes,
    extraAfterShiftMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    exceptions,
    confidence: unresolvedMissing ? 'pending' : 'ready',
    effectiveStart,
    effectiveEnd,
    checkInDistanceMeters: checkInDist,
    checkOutDistanceMeters: checkOutDist,
    checkInWithinGeofence:
      checkInDist !== null
        ? checkInDist <= (input.shopRadiusMeters ?? 120)
        : undefined,
    checkOutWithinGeofence:
      checkOutDist !== null
        ? checkOutDist <= (input.shopRadiusMeters ?? 120)
        : undefined,
  };
}

/**
 * Detect overlapping shifts for an employee
 */
export function detectOverlappingShifts(
  shifts: Array<{ id: string; startsAt: string; endsAt: string }>,
): Array<{ shiftA: string; shiftB: string }> {
  const overlaps: Array<{ shiftA: string; shiftB: string }> = [];
  for (let i = 0; i < shifts.length; i++) {
    const aStart = new Date(shifts[i].startsAt).getTime();
    const aEnd = new Date(shifts[i].endsAt).getTime();
    for (let j = i + 1; j < shifts.length; j++) {
      const bStart = new Date(shifts[j].startsAt).getTime();
      const bEnd = new Date(shifts[j].endsAt).getTime();
      // Two intervals [aStart, aEnd] and [bStart, bEnd] overlap if max(start) < min(end)
      if (Math.max(aStart, bStart) < Math.min(aEnd, bEnd)) {
        overlaps.push({ shiftA: shifts[i].id, shiftB: shifts[j].id });
      }
    }
  }
  return overlaps;
}

/**
 * Prevents duplicate punches within a short cooldown threshold (idempotency / rapid clicks)
 */
export function isDuplicatePunch(
  existingPunches: Array<{
    event: 'check_in' | 'check_out';
    occurredAt: string;
  }>,
  newPunch: { event: 'check_in' | 'check_out'; occurredAt: string },
  cooldownSeconds: number = 60,
): boolean {
  const newTime = new Date(newPunch.occurredAt).getTime();
  return existingPunches.some((p) => {
    if (p.event !== newPunch.event) return false;
    const diffSeconds =
      Math.abs(newTime - new Date(p.occurredAt).getTime()) / 1000;
    return diffSeconds < cooldownSeconds;
  });
}

/**
 * Wage rate segment definition for mid-period salary changes
 */
export type WageRateSegment = {
  effectiveDate: string; // YYYY-MM-DD
  hourlyRate?: number;
  monthlySalary?: number;
};

/**
 * Calculates hourly or monthly payroll with adjustments, prorations and wage changes
 */
export function calculatePayroll(args: {
  payrollType: 'hourly' | 'monthly';
  payableMinutes: number;
  hourlyRate?: number;
  monthlySalary?: number;
  standardMonthlyDays?: number; // e.g. 26 days
  standardDailyHours?: number; // e.g. 8 hours (208 hours total)
  actualWorkedDays?: number;
  overtimeMinutes?: number;
  otMultiplier?: number; // e.g. 1.5
  adjustments?: Array<{ amount: number; category?: string }>;
  wageSegments?: Array<{
    payableMinutes: number;
    hourlyRate: number;
  }>;
}) {
  const adjustmentsTotal = (args.adjustments ?? []).reduce(
    (sum, item) => sum + item.amount,
    0,
  );
  const otMinutes = args.overtimeMinutes ?? 0;
  const otMultiplier = args.otMultiplier ?? 1.5;

  let base = 0;
  let otAmount = 0;

  if (args.payrollType === 'hourly') {
    if (args.wageSegments && args.wageSegments.length > 0) {
      base = args.wageSegments.reduce(
        (sum, seg) => sum + (seg.payableMinutes / 60) * seg.hourlyRate,
        0,
      );
    } else {
      const rate = args.hourlyRate ?? 0;
      base = (args.payableMinutes / 60) * rate;
    }
  } else {
    // Monthly salary with standard days/hours proration
    const salary = args.monthlySalary ?? 0;
    const standardDays = args.standardMonthlyDays ?? 26;
    const standardDailyHours = args.standardDailyHours ?? 8;
    const hourlyEquivalent =
      standardDays > 0 && standardDailyHours > 0
        ? salary / (standardDays * standardDailyHours)
        : 0;

    if (
      args.actualWorkedDays !== undefined &&
      args.actualWorkedDays < standardDays
    ) {
      // Prorated monthly salary
      base = (salary / standardDays) * args.actualWorkedDays;
    } else {
      base = salary;
    }

    if (otMinutes > 0 && hourlyEquivalent > 0) {
      otAmount = (otMinutes / 60) * hourlyEquivalent * otMultiplier;
    }
  }

  const roundedBase = Math.round(base);
  const roundedOt = Math.round(otAmount);
  const gross = Math.round(roundedBase + roundedOt + adjustmentsTotal);

  return {
    base: roundedBase,
    overtimeAmount: roundedOt,
    adjustments: adjustmentsTotal,
    gross,
  };
}

export type ShiftDateSegment = {
  workDate: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
  dateLabel: string; // DD/MM
  minutes: number;
};

const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

function toVnDateKey(utcMs: number): string {
  return new Date(utcMs + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function nextVnDateKey(dateKey: string): string {
  const middayMs = Date.parse(`${dateKey}T12:00:00+07:00`);
  return toVnDateKey(middayMs + DAY_MS);
}

export function formatMultiplierVi(multiplier: number): string {
  const rounded = Math.round(multiplier * 100) / 100;
  const text = String(rounded).replace('.', ',');
  return `${text}×`;
}

/**
 * Splits a shift's in-shift minutes by Vietnam (UTC+7) calendar date.
 * Properly handles overnight shifts crossing midnight and preserves total minutes.
 */
export function splitShiftByVnDate(
  startsAt: string,
  endsAt: string,
  regularMinutes?: number | null,
  payableStart?: string | null,
  payableEnd?: string | null,
): ShiftDateSegment[] {
  const sMs = Date.parse(startsAt);
  const eMs = Date.parse(endsAt);
  if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs <= sMs) return [];

  let effStart = sMs;
  let effEnd = eMs;
  if (payableStart && payableEnd) {
    const ps = Date.parse(payableStart);
    const pe = Date.parse(payableEnd);
    if (!Number.isNaN(ps) && !Number.isNaN(pe) && pe > ps) {
      effStart = Math.max(ps, sMs);
      effEnd = Math.min(pe, eMs);
    }
  }
  if (effEnd <= effStart) {
    effStart = sMs;
    effEnd = eMs;
  }

  const startKey = toVnDateKey(effStart);
  const endKey = toVnDateKey(effEnd - 1);
  const rawSegments: ShiftDateSegment[] = [];

  let curKey = startKey;
  let guard = 0;
  while (curKey <= endKey && guard < 14) {
    const dayStart = Date.parse(`${curKey}T00:00:00+07:00`);
    const dayEnd = dayStart + DAY_MS;
    const mins = Math.max(
      0,
      Math.round((Math.min(effEnd, dayEnd) - Math.max(effStart, dayStart)) / 60000),
    );
    if (mins > 0) {
      rawSegments.push({
        workDate: curKey,
        dateLabel: `${curKey.slice(8, 10)}/${curKey.slice(5, 7)}`,
        minutes: mins,
      });
    }
    curKey = nextVnDateKey(curKey);
    guard += 1;
  }

  if (regularMinutes === undefined || regularMinutes === null) {
    return rawSegments;
  }
  const targetMins = Math.max(0, Math.round(regularMinutes));
  if (targetMins === 0 || rawSegments.length === 0) return [];
  if (rawSegments.length === 1) {
    return [{ ...rawSegments[0], minutes: targetMins }];
  }

  const rawSum = rawSegments.reduce((acc, seg) => acc + seg.minutes, 0);
  if (rawSum === targetMins || rawSum <= 0) {
    return rawSegments;
  }

  let assigned = 0;
  return rawSegments.map((seg, idx) => {
    if (idx === rawSegments.length - 1) {
      return { ...seg, minutes: Math.max(0, targetMins - assigned) };
    }
    const alloc = Math.floor((targetMins * seg.minutes) / rawSum);
    assigned += alloc;
    return { ...seg, minutes: alloc };
  });
}

/**
 * Snapshot & Lock model for finalized payroll periods
 */
export type PayrollPeriodSnapshot = {
  periodId: string;
  startsOn: string;
  endsOn: string;
  lockedAt: string;
  lockedBy: string;
  employeeSnapshots: Array<{
    employeeId: string;
    payrollType: 'hourly' | 'monthly';
    rateApplied: number;
    regularMinutes: number;
    overtimeMinutes: number;
    baseAmount: number;
    adjustmentAmount: number;
    grossAmount: number;
  }>;
  totalGross: number;
  status: 'locked' | 'paid';
};

export interface AttendanceShiftLike {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
}

export interface AttendanceEventLike {
  event: 'check_in' | 'check_out';
  occurred_at: string;
}

export interface AttendanceDashboardResult<
  TShift extends AttendanceShiftLike,
  TEvent extends AttendanceEventLike,
> {
  todayVn: string;
  activeShift: (TShift & { events: TEvent[] }) | null;
  completedTodayShifts: Array<TShift & { events: TEvent[] }>;
  nextShift: (TShift & { events: TEvent[]; punchOpensAt: string }) | null;
}

export function vnDateKey(isoOrMs: string | number, timeZone = 'Asia/Ho_Chi_Minh'): string {
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  return d.toLocaleDateString('en-CA', { timeZone });
}

export function isShiftPunchableNow(
  shift: Pick<AttendanceShiftLike, 'status' | 'starts_at' | 'ends_at'> | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!shift) return false;
  const startMs = Date.parse(shift.starts_at);
  const endMs = Date.parse(shift.ends_at);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  if (shift.status === 'in_progress') {
    return nowMs <= endMs + 6 * 3600 * 1000;
  }
  if (shift.status === 'scheduled') {
    return nowMs >= startMs - 2 * 3600 * 1000 && nowMs <= endMs + 6 * 3600 * 1000;
  }
  return false;
}

export function isCompletedShiftRelevantToday<
  TShift extends AttendanceShiftLike,
  TEvent extends AttendanceEventLike,
>(
  shift: TShift,
  events: TEvent[],
  todayVnKey: string,
  timeZone = 'Asia/Ho_Chi_Minh',
): boolean {
  if (shift.status !== 'completed' && shift.status !== 'approved') return false;
  if (vnDateKey(shift.starts_at, timeZone) === todayVnKey) return true;
  const endMs = Date.parse(shift.ends_at);
  if (!Number.isNaN(endMs) && vnDateKey(endMs - 1, timeZone) === todayVnKey) return true;
  return (events || []).some(
    (ev) => ev.event === 'check_out' && vnDateKey(ev.occurred_at, timeZone) === todayVnKey,
  );
}

/**
 * Selects today's active punchable shift, completed shift(s) from today,
 * and next upcoming non-punchable shift without promoting tomorrow's shift over completed today.
 */
export function selectAttendanceDashboard<
  TShift extends AttendanceShiftLike,
  TEvent extends AttendanceEventLike,
>(
  shifts: TShift[],
  eventsByShift: Map<string, TEvent[]>,
  nowMs = Date.now(),
  timeZone = 'Asia/Ho_Chi_Minh',
): AttendanceDashboardResult<TShift, TEvent> {
  const ordered = [...(shifts || [])]
    .filter((s) => s.status !== 'cancelled')
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));

  const todayVn = vnDateKey(nowMs, timeZone);
  const attach = (s: TShift): TShift & { events: TEvent[] } => ({
    ...s,
    events: eventsByShift.get(s.id) || [],
  });

  const inProgressPunchable = ordered.find(
    (s) => s.status === 'in_progress' && isShiftPunchableNow(s, nowMs),
  );
  const scheduledPunchable = ordered.find(
    (s) => s.status === 'scheduled' && isShiftPunchableNow(s, nowMs),
  );
  const activeRaw = inProgressPunchable || scheduledPunchable || null;
  const activeShift = activeRaw ? attach(activeRaw) : null;

  const completedTodayShifts = ordered
    .filter((s) =>
      isCompletedShiftRelevantToday(s, eventsByShift.get(s.id) || [], todayVn, timeZone),
    )
    .map(attach);

  const nextScheduled = ordered.find(
    (s) =>
      s.status === 'scheduled' &&
      s.id !== activeShift?.id &&
      Date.parse(s.ends_at) >= nowMs,
  );
  const nextShift = nextScheduled
    ? {
        ...attach(nextScheduled),
        punchOpensAt: new Date(Date.parse(nextScheduled.starts_at) - 2 * 3600 * 1000).toISOString(),
      }
    : null;

  return {
    todayVn,
    activeShift,
    completedTodayShifts,
    nextShift,
  };
}
