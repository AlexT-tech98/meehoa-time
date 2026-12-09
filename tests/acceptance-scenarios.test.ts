import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cancelShiftSwap,
  fetchAttendanceDashboard,
  fetchAttendanceForShift,
  fetchAttendanceShift,
  fetchDayMultiplierHistories,
  fetchDayMultipliers,
  fetchMyExceptions,
  fetchMyShiftSwaps,
  fetchPayrollLines,
  fetchPendingApprovals,
  fetchShiftOvertimeRequest,
  fetchShiftsForRange,
  fetchStaffProfiles,
  fetchSwappableShifts,
  lockPayroll,
  provisionStaff,
  recordAttendance,
  refreshPayrollPeriod,
  registerMockAdapter,
  removeDayMultiplier,
  requestShiftSwap,
  respondShiftSwap,
  reviewApproval,
  saveWeeklyShifts,
  signIn,
  signOut,
  submitExplanation,
  submitOvertimeRequest,
  updateStaffProfile,
  upsertDayMultipliers,
} from '../lib/data-service';
import { formatExtraAfterShiftWarning } from '../lib/time-engine';
import {
  createMockAdapter,
  getMockState,
  MOCK_EMP1_ID,
  MOCK_EMP2_ID,
  MOCK_OWNER_ID,
  resetMockState,
  setMockNetworkDropNext,
  setMockNow,
} from '../lib/mock-acceptance-store';

const SHOP_LAT = 10.7932193;
const SHOP_LNG = 106.7037517;

describe('MEEHOA TIME Recovery - Mock Acceptance Suite (TC01-TC08)', () => {
  beforeEach(() => {
    registerMockAdapter(createMockAdapter());
    resetMockState({
      emptyOperational: true,
      nowMs: new Date('2026-12-07T08:00:00+07:00').getTime(),
    });
  });

  afterEach(async () => {
    await signOut();
    setMockNetworkDropNext(null);
    setMockNow(null);
    registerMockAdapter(null);
  });

  it('TC01: Overnight shift (22:00 -> 02:00) restores across midnight on reload and calculates 4h regular', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T22:00:00+07:00',
          ends_at: '2026-12-08T02:00:00+07:00',
          note: 'Ca đêm sự kiện',
        },
      ],
      '2026-12-07T00:00:00+07:00',
      '2026-12-13T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    await signIn('NV01', '123456');
    setMockNow('2026-12-07T22:00:00+07:00');
    const shiftAtStart = await fetchAttendanceShift(MOCK_EMP1_ID);
    expect(shiftAtStart).not.toBeNull();
    expect(shiftAtStart!.starts_at).toBe('2026-12-07T22:00:00+07:00');
    expect(shiftAtStart!.ends_at).toBe('2026-12-08T02:00:00+07:00');

    const checkInEvt = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shiftAtStart!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 15,
    });
    expect(checkInEvt.event).toBe('check_in');

    // Simulate closing and reopening iPhone Safari after midnight at 01:30 on 2026-12-08
    setMockNow('2026-12-08T01:30:00+07:00');
    const shiftAfterMidnight = await fetchAttendanceShift(MOCK_EMP1_ID);
    expect(shiftAfterMidnight?.id).toBe(shiftAtStart!.id);
    expect(shiftAfterMidnight?.status).toBe('in_progress');

    const eventsBeforeOut = await fetchAttendanceForShift(shiftAfterMidnight!.id);
    expect(eventsBeforeOut).toHaveLength(1);
    expect(eventsBeforeOut[0].event).toBe('check_in');

    setMockNow('2026-12-08T02:00:00+07:00');
    const checkOutEvt = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shiftAfterMidnight!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 15,
    });
    expect(checkOutEvt.event).toBe('check_out');

    const finalShift = getMockState().shifts.find((s) => s.id === shiftAtStart!.id)!;
    expect(finalShift.regular_minutes).toBe(240);
    expect(finalShift.overtime_minutes).toBe(0);
    expect(finalShift.pending_minutes).toBe(0);
    expect(getMockState().attendanceExceptions).toHaveLength(0);
  });

  it('TC02: Missed punch holds pay, allows employee explanation without altering raw punch, and restores payable on approval', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-05T08:00:00+07:00',
          ends_at: '2026-12-05T12:00:00+07:00',
        },
      ],
      '2026-12-01T00:00:00+07:00',
      '2026-12-07T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    // NV01 checks in at 08:00 and forgets check-out
    await signIn('NV01', '123456');
    setMockNow('2026-12-05T08:00:00+07:00');
    const shift = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();

    // Manager refreshes payroll at 20:00 -> missing_check_out held
    await signIn('QL01', '123456');
    setMockNow('2026-12-05T20:00:00+07:00');
    const period = await refreshPayrollPeriod();
    let lines = await fetchPayrollLines(period!.id);
    const nv1Held = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1Held.regular_minutes).toBe(0);
    expect(nv1Held.pending_minutes).toBe(240);
    expect(nv1Held.confidence).toBe('pending');
    await expect(lockPayroll(period!.id)).rejects.toThrow('PAYROLL_HAS_PENDING_ITEMS');
    await signOut();

    // Employee submits explanation
    await signIn('NV01', '123456');
    const myExcs = await fetchMyExceptions(MOCK_EMP1_ID);
    expect(myExcs).toHaveLength(1);
    expect(myExcs[0].kind).toBe('missing_check_out');

    await submitExplanation({
      organizationId: getMockState().organizationId,
      exceptionId: myExcs[0].id,
      employeeId: MOCK_EMP1_ID,
      message: 'Đóng tiệm vội nên quên bấm check-out lúc 12:00',
    });

    // Original raw check-in punch remains untouched
    const rawEvents = await fetchAttendanceForShift(shift!.id);
    expect(rawEvents).toHaveLength(1);
    expect(rawEvents[0].occurred_at).toBe('2026-12-05T01:00:00.000Z');
    await signOut();

    // Manager approves explanation -> regular restored, pending cleared, raw punch still untouched
    await signIn('QL01', '123456');
    const approvals = await fetchPendingApprovals(getMockState().organizationId);
    const explApproval = approvals.find((a) => a.shiftId === shift!.id)!;
    expect(explApproval.reason).toContain('Đóng tiệm vội');
    await reviewApproval(explApproval, true, MOCK_OWNER_ID, getMockState().organizationId);

    const refreshed = await refreshPayrollPeriod(period!.id);
    lines = await fetchPayrollLines(refreshed!.id);
    const nv1After = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1After.regular_minutes).toBe(240);
    expect(nv1After.pending_minutes).toBe(0);
    expect(nv1After.confidence).toBe('ready');
    expect(nv1After.gross_amount).toBe(100000);

    const rawEventsAfter = await fetchAttendanceForShift(shift!.id);
    expect(rawEventsAfter).toHaveLength(1);
    expect(rawEventsAfter[0].occurred_at).toBe('2026-12-05T01:00:00.000Z');
  });

  it('TC03: Overtime stays pending until manager approves, and rejected OT adds 0đ', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-06T08:00:00+07:00',
          ends_at: '2026-12-06T12:00:00+07:00',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T08:00:00+07:00',
          ends_at: '2026-12-07T12:00:00+07:00',
        },
      ],
      '2026-12-01T00:00:00+07:00',
      '2026-12-10T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    // Day 1: 2h OT (+120m)
    await signIn('NV01', '123456');
    setMockNow('2026-12-06T08:00:00+07:00');
    const shift1 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift1!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-06T14:00:00+07:00');
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift1!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await submitOvertimeRequest({
      shiftId: shift1!.id,
      requestedMinutes: 120,
      reason: 'Ở lại gói hoa đơn lớn',
    });

    // Day 2: 1h OT (+60m)
    setMockNow('2026-12-07T08:00:00+07:00');
    const shift2 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift2!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-07T13:00:00+07:00');
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift2!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await submitOvertimeRequest({
      shiftId: shift2!.id,
      requestedMinutes: 60,
      reason: 'Kiểm tồn cuối ngày',
    });
    await signOut();

    await signIn('QL01', '123456');
    const period = await refreshPayrollPeriod();
    let lines = await fetchPayrollLines(period!.id);
    let nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    // Before approval: 8h regular = 200,000đ, 0h OT approved, 3h pending = 75,000đ
    expect(nv1.regular_minutes).toBe(480);
    expect(nv1.overtime_minutes).toBe(0);
    expect(nv1.pending_minutes).toBe(180);
    expect(nv1.gross_amount).toBe(200000);

    const approvals = await fetchPendingApprovals(getMockState().organizationId);
    const ot1 = approvals.find((a) => a.shiftId === shift1!.id && a.kind === 'overtime')!;
    const ot2 = approvals.find((a) => a.shiftId === shift2!.id && a.kind === 'overtime')!;

    // Approve 90m on shift 1, reject shift 2
    await reviewApproval(
      { ...ot1, proposedMinutes: 90 },
      true,
      MOCK_OWNER_ID,
      getMockState().organizationId,
    );
    await reviewApproval(ot2, false, MOCK_OWNER_ID, getMockState().organizationId);

    await refreshPayrollPeriod(period!.id);
    lines = await fetchPayrollLines(period!.id);
    nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    // 8h * 25,000 = 200,000đ + 90m exact * 25,000/h (1x trial) = 37,500đ => 237,500đ
    expect(nv1.overtime_minutes).toBe(90);
    expect(nv1.pending_minutes).toBe(0);
    expect(nv1.overtime_amount).toBe(37500);
    expect(nv1.gross_amount).toBe(237500);
    expect(nv1.confidence).toBe('ready');
  });

  it('TC04: Rejects GPS outside geofence (>120m) and low GPS accuracy (>150m) with zero punches saved', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T08:00:00+07:00',
          ends_at: '2026-12-07T12:00:00+07:00',
        },
      ],
      '2026-12-07T00:00:00+07:00',
      '2026-12-07T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    await signIn('NV01', '123456');
    setMockNow('2026-12-07T08:00:00+07:00');
    const shift = await fetchAttendanceShift(MOCK_EMP1_ID);

    // ~450m away
    await expect(
      recordAttendance({
        organizationId: getMockState().organizationId,
        employeeId: MOCK_EMP1_ID,
        shiftId: shift!.id,
        event: 'check_in',
        lat: 10.7973,
        lng: SHOP_LNG,
        accuracy: 20,
      }),
    ).rejects.toThrow('OUTSIDE_GEOFENCE');

    // Low accuracy (200m > 150m)
    await expect(
      recordAttendance({
        organizationId: getMockState().organizationId,
        employeeId: MOCK_EMP1_ID,
        shiftId: shift!.id,
        event: 'check_in',
        lat: SHOP_LAT,
        lng: SHOP_LNG,
        accuracy: 200,
      }),
    ).rejects.toThrow('GPS_ACCURACY_TOO_LOW');

    expect(await fetchAttendanceForShift(shift!.id)).toHaveLength(0);
    expect(getMockState().shifts.find((s) => s.id === shift!.id)!.status).toBe('scheduled');
  });

  it('TC05: Network drop before/after server commit does not report false success and retry creates zero duplicates', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T08:00:00+07:00',
          ends_at: '2026-12-07T12:00:00+07:00',
        },
      ],
      '2026-12-07T00:00:00+07:00',
      '2026-12-07T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    await signIn('NV01', '123456');
    setMockNow('2026-12-07T08:00:00+07:00');
    const shift = await fetchAttendanceShift(MOCK_EMP1_ID);

    // 5A: Drop before reaching server -> throws NETWORK_ERROR, 0 events saved, retry succeeds
    setMockNetworkDropNext('before_commit');
    await expect(
      recordAttendance({
        organizationId: getMockState().organizationId,
        employeeId: MOCK_EMP1_ID,
        shiftId: shift!.id,
        event: 'check_in',
        lat: SHOP_LAT,
        lng: SHOP_LNG,
        accuracy: 10,
      }),
    ).rejects.toThrow('NETWORK_ERROR');
    expect(await fetchAttendanceForShift(shift!.id)).toHaveLength(0);

    const firstEvt = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    expect(await fetchAttendanceForShift(shift!.id)).toHaveLength(1);

    // 5B: Check-out commits on server, response drops on network -> retry 40s later reuses idempotency key and returns same event
    setMockNow('2026-12-07T12:00:00+07:00');
    setMockNetworkDropNext('after_commit');
    await expect(
      recordAttendance({
        organizationId: getMockState().organizationId,
        employeeId: MOCK_EMP1_ID,
        shiftId: shift!.id,
        event: 'check_out',
        lat: SHOP_LAT,
        lng: SHOP_LNG,
        accuracy: 10,
      }),
    ).rejects.toThrow('NETWORK_ERROR');

    setMockNow('2026-12-07T12:00:45+07:00');
    const retriedOut = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    const events = await fetchAttendanceForShift(shift!.id);
    expect(events).toHaveLength(2);
    expect(events[0].id).toBe(firstEvt.id);
    expect(events[1].id).toBe(retriedOut.id);
  });

  it('TC06: Hourly and monthly payroll reconcile exactly with manual spreadsheet formulas', async () => {
    const state = getMockState();
    // NV01 hourly (25,000đ/h): 16h regular (two 8h shifts) + 2h approved OT + 1h pending OT
    // Hand calc: 16 * 25,000 + 2 * 25,000 * 1.5 = 400,000 + 75,000 = 475,000đ; pending = 25,000đ
    for (const dayIso of ['2026-12-03', '2026-12-04']) {
      const shId = `s-nv1-${dayIso}`;
      state.shifts.push({
        id: shId,
        organization_id: state.organizationId,
        employee_id: MOCK_EMP1_ID,
        location_id: state.location.id,
        starts_at: `${dayIso}T08:00:00+07:00`,
        ends_at: `${dayIso}T16:00:00+07:00`,
        break_minutes: 0,
        note: 'Ca 8h',
        status: 'completed',
        regular_minutes: 480,
        overtime_minutes: dayIso === '2026-12-03' ? 120 : 0,
        pending_minutes: dayIso === '2026-12-04' ? 60 : 0,
        source: 'manual',
      });
      state.attendanceEvents.push(
        {
          id: `e-in-${shId}`,
          organization_id: state.organizationId,
          employee_id: MOCK_EMP1_ID,
          shift_id: shId,
          event: 'check_in',
          occurred_at: `${dayIso}T08:00:00+07:00`,
          client_occurred_at: `${dayIso}T08:00:00+07:00`,
          latitude: SHOP_LAT,
          longitude: SHOP_LNG,
          accuracy_meters: 10,
          distance_meters: 0,
          within_geofence: true,
          device_id: null,
          idempotency_key: `k-in-${shId}`,
          user_agent: 'vitest',
          exception_note: null,
        },
        {
          id: `e-out-${shId}`,
          organization_id: state.organizationId,
          employee_id: MOCK_EMP1_ID,
          shift_id: shId,
          event: 'check_out',
          occurred_at: dayIso === '2026-12-03' ? `${dayIso}T18:00:00+07:00` : `${dayIso}T17:00:00+07:00`,
          client_occurred_at: dayIso === '2026-12-03' ? `${dayIso}T18:00:00+07:00` : `${dayIso}T17:00:00+07:00`,
          latitude: SHOP_LAT,
          longitude: SHOP_LNG,
          accuracy_meters: 10,
          distance_meters: 0,
          within_geofence: true,
          device_id: null,
          idempotency_key: `k-out-${shId}`,
          user_agent: 'vitest',
          exception_note: null,
        },
      );
    }

    // NV02 monthly (7,800,000đ / 208h = 37,500đ/h): 13 days * 8h = 104h regular (6,240m = 50%) + 2h approved OT (120m)
    // Hand calc (1x trial OT): 3,900,000 + (2 * 37,500 = 75,000) = 3,975,000đ
    state.shifts.push({
      id: 's-nv2-reconcile',
      organization_id: state.organizationId,
      employee_id: MOCK_EMP2_ID,
      location_id: state.location.id,
      starts_at: '2026-12-04T08:00:00+07:00',
      ends_at: '2026-12-04T16:00:00+07:00',
      break_minutes: 0,
      note: 'Tổng công 104h + 2h OT',
      status: 'completed',
      regular_minutes: 6240,
      overtime_minutes: 120,
      pending_minutes: 0,
      source: 'manual',
    });
    state.attendanceEvents.push(
      {
        id: 'e-in-nv2',
        organization_id: state.organizationId,
        employee_id: MOCK_EMP2_ID,
        shift_id: 's-nv2-reconcile',
        event: 'check_in',
        occurred_at: '2026-12-04T08:00:00+07:00',
        client_occurred_at: '2026-12-04T08:00:00+07:00',
        latitude: SHOP_LAT,
        longitude: SHOP_LNG,
        accuracy_meters: 10,
        distance_meters: 0,
        within_geofence: true,
        device_id: null,
        idempotency_key: 'k-in-nv2',
        user_agent: 'vitest',
        exception_note: null,
      },
      {
        id: 'e-out-nv2',
        organization_id: state.organizationId,
        employee_id: MOCK_EMP2_ID,
        shift_id: 's-nv2-reconcile',
        event: 'check_out',
        occurred_at: '2026-12-04T18:00:00+07:00',
        client_occurred_at: '2026-12-04T18:00:00+07:00',
        latitude: SHOP_LAT,
        longitude: SHOP_LNG,
        accuracy_meters: 10,
        distance_meters: 0,
        within_geofence: true,
        device_id: null,
        idempotency_key: 'k-out-nv2',
        user_agent: 'vitest',
        exception_note: null,
      },
    );

    await signIn('QL01', '123456');
    const period = await refreshPayrollPeriod();
    const lines = await fetchPayrollLines(period!.id);

    const nv1Line = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1Line.base_amount).toBe(450000);
    expect(nv1Line.overtime_amount).toBe(50000);
    expect(nv1Line.pending_amount).toBe(25000);
    expect(nv1Line.gross_amount).toBe(450000);
    expect(nv1Line.confidence).toBe('pending');

    const nv2Line = lines.find((l) => l.employee_id === MOCK_EMP2_ID)!;
    expect(nv2Line.base_amount).toBe(3975000);
    expect(nv2Line.overtime_amount).toBe(75000);
    expect(nv2Line.gross_amount).toBe(3975000);
    expect(nv2Line.confidence).toBe('ready');
  });

  it('TC07: Employee can read only their own profile, shifts, and payroll line and cannot invoke manager actions', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T08:00:00+07:00',
          ends_at: '2026-12-07T12:00:00+07:00',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-07T12:00:00+07:00',
          ends_at: '2026-12-07T16:00:00+07:00',
        },
      ],
      '2026-12-07T00:00:00+07:00',
      '2026-12-07T23:59:59+07:00',
      [MOCK_EMP1_ID, MOCK_EMP2_ID],
    );
    const period = await refreshPayrollPeriod();
    await signOut();

    await signIn('NV01', '123456');
    const visibleStaff = await fetchStaffProfiles();
    expect(visibleStaff).toHaveLength(1);
    expect(visibleStaff[0].id).toBe(MOCK_EMP1_ID);

    const visibleLines = await fetchPayrollLines(period!.id);
    expect(visibleLines).toHaveLength(1);
    expect(visibleLines[0].employee_id).toBe(MOCK_EMP1_ID);

    const visibleShifts = await fetchShiftsForRange(
      getMockState().organizationId,
      '2026-12-07T00:00:00+07:00',
      '2026-12-07T23:59:59+07:00',
    );
    expect(visibleShifts).toHaveLength(1);
    expect(visibleShifts[0].employee_id).toBe(MOCK_EMP1_ID);

    expect(await fetchPendingApprovals(getMockState().organizationId)).toHaveLength(0);
    await expect(refreshPayrollPeriod()).rejects.toThrow('PERMISSION_DENIED_NOT_MANAGER');
    await expect(lockPayroll(period!.id)).rejects.toThrow('PERMISSION_DENIED_NOT_MANAGER');
    await expect(updateStaffProfile(MOCK_EMP2_ID, { monthly_salary: 999 })).rejects.toThrow(
      'PERMISSION_DENIED_NOT_MANAGER',
    );
  });

  it('TC08: Locked payroll period preserves historical snapshot even after wage changes and reopen', async () => {
    const state = getMockState();
    state.shifts.push({
      id: 's-lock-test',
      organization_id: state.organizationId,
      employee_id: MOCK_EMP1_ID,
      location_id: state.location.id,
      starts_at: '2026-12-04T08:00:00+07:00',
      ends_at: '2026-12-04T16:00:00+07:00',
      break_minutes: 0,
      note: '8h hoàn chỉnh',
      status: 'completed',
      regular_minutes: 480,
      overtime_minutes: 0,
      pending_minutes: 0,
      source: 'manual',
    });
    state.attendanceEvents.push(
      {
        id: 'e-in-lock',
        organization_id: state.organizationId,
        employee_id: MOCK_EMP1_ID,
        shift_id: 's-lock-test',
        event: 'check_in',
        occurred_at: '2026-12-04T08:00:00+07:00',
        client_occurred_at: '2026-12-04T08:00:00+07:00',
        latitude: SHOP_LAT,
        longitude: SHOP_LNG,
        accuracy_meters: 10,
        distance_meters: 0,
        within_geofence: true,
        device_id: null,
        idempotency_key: 'k-in-lock',
        user_agent: 'vitest',
        exception_note: null,
      },
      {
        id: 'e-out-lock',
        organization_id: state.organizationId,
        employee_id: MOCK_EMP1_ID,
        shift_id: 's-lock-test',
        event: 'check_out',
        occurred_at: '2026-12-04T16:00:00+07:00',
        client_occurred_at: '2026-12-04T16:00:00+07:00',
        latitude: SHOP_LAT,
        longitude: SHOP_LNG,
        accuracy_meters: 10,
        distance_meters: 0,
        within_geofence: true,
        device_id: null,
        idempotency_key: 'k-out-lock',
        user_agent: 'vitest',
        exception_note: null,
      },
    );

    await signIn('QL01', '123456');
    const period = await refreshPayrollPeriod();
    const locked = await lockPayroll(period!.id);
    expect(locked?.status).toBe('locked');

    // Change NV01 hourly rate from 25,000 to 35,000 AFTER lock & simulate reopening
    await updateStaffProfile(MOCK_EMP1_ID, {
      payroll_type: 'hourly',
      hourly_rate: 35000,
      effective_date: '2026-12-08',
    });

    await refreshPayrollPeriod(period!.id);
    const linesAfter = await fetchPayrollLines(period!.id);
    const nv1Locked = linesAfter.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1Locked.is_locked).toBe(true);
    expect(nv1Locked.snapshot_rate).toBe(25000);
    expect(nv1Locked.gross_amount).toBe(200000);
    await signOut();

    // Locked period also refuses late punches on shifts inside it
    await signIn('NV01', '123456');
    setMockNow('2026-12-04T08:00:00+07:00');
    await expect(
      recordAttendance({
        organizationId: state.organizationId,
        employeeId: MOCK_EMP1_ID,
        shiftId: 's-lock-test',
        event: 'check_in',
        lat: SHOP_LAT,
        lng: SHOP_LNG,
        accuracy: 10,
      }),
    ).rejects.toThrow('PAYROLL_PERIOD_LOCKED');
  });

  it('TC09: Ca 4h đi trễ 4p + ra muộn 20p: đủ 4h công thường, cảnh báo 20p, tách ngày lễ & chờ xác nhận khi quên chấm ra', async () => {
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      getMockState().organizationId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-05T08:00:00+07:00',
          ends_at: '2026-12-05T12:00:00+07:00',
          note: 'Ca sáng 4h thường',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-06T08:00:00+07:00',
          ends_at: '2026-12-06T12:00:00+07:00',
          note: 'Ca sáng ngày lễ',
          is_holiday: true,
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-07T08:00:00+07:00',
          ends_at: '2026-12-07T12:00:00+07:00',
          note: 'Ca quên check-out',
        },
      ],
      '2026-12-01T00:00:00+07:00',
      '2026-12-10T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    // Shift 1: 4m late (<= 5m grace) + 20m late check-out
    await signIn('NV01', '123456');
    setMockNow('2026-12-05T08:04:00+07:00');
    const shift1 = await fetchAttendanceShift(MOCK_EMP1_ID);
    const inEvt = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift1!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    expect(inEvt.occurred_at).toBe('2026-12-05T01:04:00.000Z');

    setMockNow('2026-12-05T12:20:00+07:00');
    const outEvt = await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift1!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    expect(outEvt.occurred_at).toBe('2026-12-05T05:20:00.000Z');

    const extraMins = Math.floor(
      (new Date(outEvt.occurred_at).getTime() - new Date(shift1!.ends_at).getTime()) / 60000,
    );
    expect(extraMins).toBe(20);
    expect(formatExtraAfterShiftWarning(extraMins)).toBe(
      'Bạn làm thêm 20 phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt.',
    );

    const updatedShift1 = getMockState().shifts.find((s) => s.id === shift1!.id)!;
    expect(updatedShift1.regular_minutes).toBe(240);
    expect(updatedShift1.overtime_minutes).toBe(0);
    expect(updatedShift1.pending_minutes).toBe(0);
    expect(await fetchShiftOvertimeRequest(shift1!.id)).toBeNull();

    // Reject requesting more than actual extra minutes (25 > 20)
    await expect(
      submitOvertimeRequest({ shiftId: shift1!.id, requestedMinutes: 25, reason: 'Quá số phút' }),
    ).rejects.toThrow('OT_EXCEEDS_ACTUAL_EXTRA_MINUTES');

    // Submit exact 20 minutes -> pending approval, still NOT in regular/approved pay
    const otReq = await submitOvertimeRequest({
      shiftId: shift1!.id,
      requestedMinutes: 20,
      reason: 'Khách đặt lẵng hoa gấp',
    });
    expect(otReq.requested_minutes).toBe(20);
    expect(otReq.status).toBe('submitted');

    // Holiday shift 2: exact 4h worked on holiday
    setMockNow('2026-12-06T08:00:00+07:00');
    const shift2 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift2!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-06T12:00:00+07:00');
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift2!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });

    // Shift 3: check_in only, missing check_out
    setMockNow('2026-12-07T08:00:00+07:00');
    const shift3 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: getMockState().organizationId,
      employeeId: MOCK_EMP1_ID,
      shiftId: shift3!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();

    // Manager refreshes payroll at 16:00 on 2026-12-07
    await signIn('QL01', '123456');
    setMockNow('2026-12-07T16:00:00+07:00');
    const period = await refreshPayrollPeriod();
    let lines = await fetchPayrollLines(period!.id);
    let nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;

    // 4h (shift1) + 4h (shift2) = 8h regular = 200,000đ; 20m OT pending NOT in pay; 4h holiday separated with 0đ multiplier
    expect(nv1.regular_minutes).toBe(480);
    expect(nv1.overtime_minutes).toBe(0);
    expect(nv1.holiday_minutes).toBe(240);
    expect(nv1.holiday_amount).toBe(0);
    // 20m pending OT + 240m missing check-out confirmation = 260m
    expect(nv1.pending_minutes).toBe(260);
    expect(nv1.gross_amount).toBe(200000);
    expect(nv1.confidence).toBe('pending');

    // Missing check-out created exception (waiting confirmation), NOT OT request
    const missingExc = getMockState().attendanceExceptions.find((e) => e.shift_id === shift3!.id);
    expect(missingExc?.kind).toBe('missing_check_out');
    expect(getMockState().overtimeRequests.some((o) => o.shift_id === shift3!.id)).toBe(false);

    // Approve the 20m OT request -> approved OT moves from pending to overtime_minutes
    const approvals = await fetchPendingApprovals(getMockState().organizationId);
    const otApproval = approvals.find((a) => a.id === otReq.id)!;
    await reviewApproval(otApproval, true, MOCK_OWNER_ID, getMockState().organizationId);
    await refreshPayrollPeriod(period!.id);
    lines = await fetchPayrollLines(period!.id);
    nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1.overtime_minutes).toBe(20);
    expect(nv1.pending_minutes).toBe(240); // only missing check-out remains pending
  });

  it('TC10: Duyệt đơn separates Thiếu lượt chấm vs Tăng ca, blocks blind approval without explanation, and records audit details', async () => {
    const orgId = getMockState().organizationId;
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      orgId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-06T08:00:00+07:00',
          ends_at: '2026-12-06T12:00:00+07:00',
          note: 'Ca thiếu check-out không giải trình',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-05T08:00:00+07:00',
          ends_at: '2026-12-05T12:00:00+07:00',
          note: 'Ca tăng ca 20 phút',
        },
      ],
      '2026-12-01T00:00:00+07:00',
      '2026-12-10T23:59:59+07:00',
      [MOCK_EMP1_ID],
    );
    await signOut();

    await signIn('NV01', '123456');
    setMockNow('2026-12-05T08:00:00+07:00');
    const otShift = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: otShift!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-05T12:20:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: otShift!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await submitOvertimeRequest({
      shiftId: otShift!.id,
      requestedMinutes: 20,
      reason: 'Ở lại gói hoa giao trễ',
    });

    // Shift with check-in only -> missing check-out without any explanation
    setMockNow('2026-12-06T08:00:00+07:00');
    const missingShift = await fetchAttendanceShift(MOCK_EMP1_ID);
    const rawIn = await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: missingShift!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();

    await signIn('QL01', '123456');
    setMockNow('2026-12-06T16:00:00+07:00');
    await refreshPayrollPeriod();

    const items = await fetchPendingApprovals(orgId);
    const missingItem = items.find((i) => i.category === 'missing_punch' && i.shiftId === missingShift!.id)!;
    const otItem = items.find((i) => i.category === 'overtime' && i.shiftId === otShift!.id)!;

    expect(missingItem).toBeDefined();
    expect(missingItem.sourceKind).toBe('auto_alert');
    expect(missingItem.hasExplanation).toBe(false);
    expect(missingItem.reason).toBe('Chưa có giải trình');
    expect(missingItem.actualTimes).toContain('Vào 08:00');
    expect(missingItem.actualTimes).toContain('Chưa chấm ra');

    expect(otItem).toBeDefined();
    expect(otItem.sourceKind).toBe('overtime_request');
    expect(otItem.proposedMinutes).toBe(20);

    // Blind approval without explicit hours must fail and NOT auto-credit scheduled shift
    await expect(
      reviewApproval(missingItem, true, MOCK_OWNER_ID, orgId),
    ).rejects.toThrow('EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED');
    expect(getMockState().shifts.find((s) => s.id === missingShift!.id)!.regular_minutes).toBe(0);

    // Explicit manual confirmation (180 mins) succeeds, keeps raw check-in intact, records reviewer + time
    await reviewApproval(missingItem, true, MOCK_OWNER_ID, orgId, {
      confirmedMinutes: 180,
      reviewNote: 'Xác nhận 3h theo camera',
    });
    const updatedMissingShift = getMockState().shifts.find((s) => s.id === missingShift!.id)!;
    expect(updatedMissingShift.regular_minutes).toBe(180);
    expect(getMockState().attendanceEvents.find((e) => e.id === rawIn.id)!.occurred_at).toBe(
      rawIn.occurred_at,
    );

    // Approve 20 mins OT with audit note
    await reviewApproval(otItem, true, MOCK_OWNER_ID, orgId, {
      approvedMinutes: 20,
      reviewNote: 'Duyệt 20p OT giao đơn',
    });

    const refreshed = await fetchPendingApprovals(orgId);
    const doneMissing = refreshed.find((i) => i.id === missingItem.id)!;
    const doneOt = refreshed.find((i) => i.id === otItem.id)!;
    expect(doneMissing.status).toBe('approved');
    expect(doneMissing.reviewedByName).toContain('QL01');
    expect(doneMissing.reviewedAt).toBeTruthy();
    expect(doneMissing.reviewNote).toBe('Xác nhận 3h theo camera');
    expect(doneOt.status).toBe('approved');
    expect(doneOt.approvedMinutes).toBe(20);
    expect(doneOt.reviewedByName).toContain('QL01');
    expect(doneOt.reviewNote).toBe('Duyệt 20p OT giao đơn');
  });

  it('TC11: Mutual Đổi ca supports accept, reject, cancel, overnight overlap, started/punched rejection, and competing requests without entering Duyệt đơn', async () => {
    const orgId = getMockState().organizationId;
    setMockNow('2026-12-09T09:00:00+07:00');
    await signIn('QL01', '123456');
    await saveWeeklyShifts(
      orgId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-10T08:00:00+07:00',
          ends_at: '2026-12-10T12:00:00+07:00',
          note: 'Ca sáng NV01 10/12',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-10T12:00:00+07:00',
          ends_at: '2026-12-10T16:00:00+07:00',
          note: 'Ca chiều NV02 10/12',
        },
        {
          employee_id: MOCK_OWNER_ID,
          location_id: null,
          starts_at: '2026-12-10T16:00:00+07:00',
          ends_at: '2026-12-10T20:00:00+07:00',
          note: 'Ca tối QL01 10/12',
        },
        // Reject / Cancel pair on 11/12
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-11T08:00:00+07:00',
          ends_at: '2026-12-11T12:00:00+07:00',
          note: 'Ca sáng NV01 11/12',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-11T13:00:00+07:00',
          ends_at: '2026-12-11T17:00:00+07:00',
          note: 'Ca chiều NV02 11/12',
        },
        // Overnight overlap pair: NV02 has overnight 12/12 22:00 -> 13/12 06:00, NV01 has 13/12 05:00 -> 09:00 AND another 13/12 10:00 -> 14:00
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-12T22:00:00+07:00',
          ends_at: '2026-12-13T06:00:00+07:00',
          note: 'Ca qua đêm NV02',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-13T05:00:00+07:00',
          ends_at: '2026-12-13T09:00:00+07:00',
          note: 'Ca sớm trùng qua đêm',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-13T10:00:00+07:00',
          ends_at: '2026-12-13T14:00:00+07:00',
          note: 'Ca trưa NV01 13/12',
        },
      ],
      '2026-12-09T00:00:00+07:00',
      '2026-12-15T23:59:59+07:00',
      [MOCK_OWNER_ID, MOCK_EMP1_ID, MOCK_EMP2_ID],
    );
    await signOut();

    const findShiftByNote = (note: string) =>
      getMockState().shifts.find((s) => s.note === note)!;

    const s10Morning = findShiftByNote('Ca sáng NV01 10/12');
    const s10Afternoon = findShiftByNote('Ca chiều NV02 10/12');
    const s10Evening = findShiftByNote('Ca tối QL01 10/12');
    const s11Morning = findShiftByNote('Ca sáng NV01 11/12');
    const s11Afternoon = findShiftByNote('Ca chiều NV02 11/12');
    const sOvernight = findShiftByNote('Ca qua đêm NV02');
    const s13Noon = findShiftByNote('Ca trưa NV01 13/12');

    // Competing requests targeting s10Afternoon from NV01 and QL01 -> accept NV01 auto-cancels QL01
    await signIn('NV01', '123456');
    const listForNv1 = await fetchSwappableShifts();
    expect(listForNv1.length).toBeGreaterThanOrEqual(7);
    const swapWin = await requestShiftSwap({
      requesterShiftId: s10Morning.id,
      targetShiftId: s10Afternoon.id,
      note: 'Đổi sáng sang chiều thứ 5',
    });
    // While pending, original owners unchanged and swap NOT in Duyệt đơn
    expect(getMockState().shifts.find((s) => s.id === s10Morning.id)!.employee_id).toBe(MOCK_EMP1_ID);
    expect(getMockState().shifts.find((s) => s.id === s10Afternoon.id)!.employee_id).toBe(MOCK_EMP2_ID);
    await signOut();

    await signIn('QL01', '123456');
    const approvalsBefore = await fetchPendingApprovals(orgId);
    expect(approvalsBefore.some((a) => a.id === swapWin.id)).toBe(false);
    const swapCompeting = await requestShiftSwap({
      requesterShiftId: s10Evening.id,
      targetShiftId: s10Afternoon.id,
      note: 'Yêu cầu cạnh tranh cùng ca chiều',
    });
    await signOut();

    // NV02 accepts NV01's request -> shifts swap atomically, competing request cancelled automatically
    await signIn('NV02', '123456');
    const accepted = await respondShiftSwap({ swapId: swapWin.id, decision: 'accepted' });
    expect(accepted.status).toBe('accepted');
    expect(accepted.responded_by).toBe(MOCK_EMP2_ID);
    expect(accepted.executed_at).toBeTruthy();
    expect(getMockState().shifts.find((s) => s.id === s10Morning.id)!.employee_id).toBe(MOCK_EMP2_ID);
    expect(getMockState().shifts.find((s) => s.id === s10Afternoon.id)!.employee_id).toBe(MOCK_EMP1_ID);
    expect(getMockState().attendanceEvents.length).toBe(0);

    // Trying to respond to competing request fails with SWAP_NOT_PENDING
    await expect(
      respondShiftSwap({ swapId: swapCompeting.id, decision: 'accepted' }),
    ).rejects.toThrow('SWAP_NOT_PENDING');
    await signOut();

    // Reject flow keeps schedules unchanged
    await signIn('NV01', '123456');
    const swapReject = await requestShiftSwap({
      requesterShiftId: s11Morning.id,
      targetShiftId: s11Afternoon.id,
    });
    await signOut();
    await signIn('NV02', '123456');
    const rejected = await respondShiftSwap({ swapId: swapReject.id, decision: 'rejected' });
    expect(rejected.status).toBe('rejected');
    expect(getMockState().shifts.find((s) => s.id === s11Morning.id)!.employee_id).toBe(MOCK_EMP1_ID);
    expect(getMockState().shifts.find((s) => s.id === s11Afternoon.id)!.employee_id).toBe(MOCK_EMP2_ID);
    await signOut();

    // Cancel flow keeps schedules unchanged
    await signIn('NV01', '123456');
    const swapCancel = await requestShiftSwap({
      requesterShiftId: s11Morning.id,
      targetShiftId: s11Afternoon.id,
    });
    const cancelled = await cancelShiftSwap({ swapId: swapCancel.id });
    expect(cancelled.status).toBe('cancelled');
    expect(getMockState().shifts.find((s) => s.id === s11Morning.id)!.employee_id).toBe(MOCK_EMP1_ID);

    // Overnight overlap blocked: NV01 giving s13Noon (10:00-14:00) for NV02's sOvernight (22:00-06:00+1) overlaps NV01's 05:00-09:00 shift
    await expect(
      requestShiftSwap({ requesterShiftId: s13Noon.id, targetShiftId: sOvernight.id }),
    ).rejects.toThrow('SWAP_SCHEDULE_OVERLAP');

    // Punched shift rejection: inject a check_in on s11Morning -> request rejected with SHIFT_ALREADY_PUNCHED
    getMockState().attendanceEvents.push({
      id: 'punch-s11',
      organization_id: orgId,
      employee_id: MOCK_EMP1_ID,
      shift_id: s11Morning.id,
      event: 'check_in',
      occurred_at: '2026-12-11T08:00:00+07:00',
      client_occurred_at: '2026-12-11T08:00:00+07:00',
      latitude: SHOP_LAT,
      longitude: SHOP_LNG,
      accuracy_meters: 10,
      distance_meters: 5,
      within_geofence: true,
      device_id: 'dev',
      idempotency_key: 'idem-s11',
      user_agent: 'vitest',
      exception_note: null,
    });
    await expect(
      requestShiftSwap({ requesterShiftId: s11Morning.id, targetShiftId: s11Afternoon.id }),
    ).rejects.toThrow('SHIFT_ALREADY_PUNCHED');

    // Started shift rejection: advance clock past s11Afternoon start time
    setMockNow('2026-12-11T13:15:00+07:00');
    await expect(
      requestShiftSwap({ requesterShiftId: s10Afternoon.id, targetShiftId: s11Afternoon.id }),
    ).rejects.toThrow('SHIFT_ALREADY_STARTED');

    const mySwaps = await fetchMyShiftSwaps(orgId);
    expect(mySwaps.length).toBe(3);
    expect(mySwaps.some((s) => s.id === swapCompeting.id)).toBe(false);
    await signOut();

    await signIn('QL01', '123456');
    const orgSwaps = await fetchMyShiftSwaps(orgId);
    expect(orgSwaps.length).toBe(4);
    expect(orgSwaps.find((s) => s.id === swapCompeting.id)?.status).toBe('cancelled');
    expect((await fetchPendingApprovals(orgId)).some((a) => a.id === swapCompeting.id)).toBe(false);
  });

  it('TC12: Day multipliers (owner-only, non-stacking, overnight VN split, swap into multiplied day, 1x extra time & locked period immutability)', async () => {
    const orgId = getMockState().organizationId;
    await signIn('QL01', '123456');

    await provisionStaff({
      employeeCode: 'QLADMIN',
      fullName: 'Quản lý Admin',
      role: 'admin',
      payrollType: 'monthly',
      hourlyRate: 0,
      monthlySalary: 9000000,
      effectiveDate: '2026-12-01',
      password: 'TestAdmin#123',
    });
    await updateStaffProfile(MOCK_EMP1_ID, {
      payroll_type: 'hourly',
      hourly_rate: 30000,
      effective_date: '2026-12-01',
    });
    await updateStaffProfile(MOCK_EMP2_ID, {
      payroll_type: 'hourly',
      hourly_rate: 30000,
      effective_date: '2026-12-01',
    });
    await signOut();

    // Non-owners (admin & employee) cannot modify day multipliers
    await signIn('QLADMIN', 'TestAdmin#123');
    await expect(
      upsertDayMultipliers({ dates: ['2026-12-11'], multiplier: 2 }),
    ).rejects.toThrow('OWNER_REQUIRED_FOR_DAY_MULTIPLIER');
    await expect(removeDayMultiplier({ workDate: '2026-12-11' })).rejects.toThrow(
      'OWNER_REQUIRED_FOR_DAY_MULTIPLIER',
    );
    await signOut();

    await signIn('NV01', '123456');
    await expect(
      upsertDayMultipliers({ dates: ['2026-12-11'], multiplier: 2 }),
    ).rejects.toThrow('OWNER_REQUIRED_FOR_DAY_MULTIPLIER');
    await signOut();

    // Owner sets 1.5x on 2026-12-11 & 2026-12-12, overwrites 2026-12-11 -> 2x (no stacking), tests remove on 2026-12-13
    await signIn('QL01', '123456');
    await upsertDayMultipliers({
      dates: ['2026-12-11', '2026-12-12'],
      multiplier: 1.5,
      label: 'Cuối tuần 1,5×',
    });
    await upsertDayMultipliers({
      dates: ['2026-12-11'],
      multiplier: 2,
      label: 'Ngày đặc biệt 2×',
    });
    await upsertDayMultipliers({
      dates: ['2026-12-13'],
      multiplier: 3,
      label: 'Nháp 3×',
    });
    await removeDayMultiplier({ workDate: '2026-12-13' });

    const activeMultipliers = await fetchDayMultipliers(orgId);
    expect(activeMultipliers.find((d) => d.work_date === '2026-12-11')?.multiplier).toBe(2);
    expect(activeMultipliers.find((d) => d.work_date === '2026-12-12')?.multiplier).toBe(1.5);
    expect(activeMultipliers.some((d) => d.work_date === '2026-12-13')).toBe(false);

    const histories = await fetchDayMultiplierHistories(orgId);
    expect(histories.some((h) => h.work_date === '2026-12-11' && h.action === 'set')).toBe(true);
    expect(
      histories.some(
        (h) =>
          h.work_date === '2026-12-11' &&
          h.action === 'update' &&
          h.old_multiplier === 1.5 &&
          h.new_multiplier === 2,
      ),
    ).toBe(true);
    expect(histories.some((h) => h.work_date === '2026-12-13' && h.action === 'remove')).toBe(true);

    // Schedule normal day, 2x day, overnight crossing into 2x day, and future swap shifts
    await saveWeeklyShifts(
      orgId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-09T08:00:00+07:00',
          ends_at: '2026-12-09T12:00:00+07:00',
          note: 'Ca thường 1x',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-11T08:00:00+07:00',
          ends_at: '2026-12-11T12:00:00+07:00',
          note: 'Ca ngày 2x',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-10T22:00:00+07:00',
          ends_at: '2026-12-11T02:00:00+07:00',
          note: 'Ca qua đêm 1x -> 2x',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-12T08:00:00+07:00',
          ends_at: '2026-12-12T12:00:00+07:00',
          note: 'Ca đổi ngày 1.5x',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-14T08:00:00+07:00',
          ends_at: '2026-12-14T12:00:00+07:00',
          note: 'Ca đổi ngày thường',
        },
      ],
      '2026-12-08T00:00:00+07:00',
      '2026-12-15T23:59:59+07:00',
      [MOCK_EMP1_ID, MOCK_EMP2_ID],
    );
    await signOut();

    // NV01 punches 09/12 (late 4m within 5m grace -> full 240m regular) & 11/12 (late 3m, out +20m)
    await signIn('NV01', '123456');
    setMockNow('2026-12-09T08:04:00+07:00');
    const sh09 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: sh09!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-09T12:00:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: sh09!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });

    setMockNow('2026-12-11T08:03:00+07:00');
    const sh11 = await fetchAttendanceShift(MOCK_EMP1_ID);
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: sh11!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-11T12:20:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: sh11!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    // Raw punches stay untouched
    const raw11Punches = await fetchAttendanceForShift(sh11!.id);
    expect(
      new Date(raw11Punches.find((e) => e.event === 'check_in')!.occurred_at).getTime(),
    ).toBe(new Date('2026-12-11T08:03:00+07:00').getTime());
    expect(
      new Date(raw11Punches.find((e) => e.event === 'check_out')!.occurred_at).getTime(),
    ).toBe(new Date('2026-12-11T12:20:00+07:00').getTime());
    await submitOvertimeRequest({
      shiftId: sh11!.id,
      requestedMinutes: 20,
      reason: 'Ở lại gói hoa giao gấp',
    });
    await signOut();

    // NV02 punches overnight shift: 10/12 22:00 -> 11/12 02:00
    await signIn('NV02', '123456');
    setMockNow('2026-12-10T22:00:00+07:00');
    const shOvernight = await fetchAttendanceShift(MOCK_EMP2_ID);
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP2_ID,
      shiftId: shOvernight!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-11T02:00:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP2_ID,
      shiftId: shOvernight!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();

    // Before extra-time approval: NV01 gets 120k (1x) + 240k (2x) = 360k, 0 extra, 20m pending;
    // NV02 gets 60k (10/12 2h @ 1x) + 120k (11/12 2h @ 2x) = 180k
    await signIn('QL01', '123456');
    const period = await refreshPayrollPeriod();
    let lines = await fetchPayrollLines(period!.id);
    let nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    const nv2 = lines.find((l) => l.employee_id === MOCK_EMP2_ID)!;

    expect(nv1.regular_minutes).toBe(480);
    expect(nv1.day_multiplier_minutes).toBe(240);
    expect(nv1.day_multiplier_amount).toBe(120000);
    expect(nv1.overtime_minutes).toBe(0);
    expect(nv1.overtime_amount).toBe(0);
    expect(nv1.pending_minutes).toBe(20);
    expect(nv1.gross_amount).toBe(360000);

    expect(nv2.regular_minutes).toBe(240);
    expect(nv2.day_multiplier_minutes).toBe(120);
    expect(nv2.day_multiplier_amount).toBe(60000);
    expect(nv2.gross_amount).toBe(180000);
    expect(nv2.day_multiplier_breakdown).toEqual([
      expect.objectContaining({
        work_date: '2026-12-10',
        minutes: 120,
        multiplier: 1,
        base_amount: 60000,
        extra_amount: 0,
        total_amount: 60000,
      }),
      expect.objectContaining({
        work_date: '2026-12-11',
        minutes: 120,
        multiplier: 2,
        label: 'Ngày đặc biệt 2×',
        base_amount: 60000,
        extra_amount: 60000,
        total_amount: 120000,
      }),
    ]);

    // Confirm 20m extra time -> separate +10,000đ (1x exact, no day multiplier) => 370,000đ
    const approvals = await fetchPendingApprovals(orgId);
    const otReq = approvals.find((a) => a.shiftId === sh11!.id && a.kind === 'overtime')!;
    await reviewApproval(otReq, true, MOCK_OWNER_ID, orgId, { approvedMinutes: 20 });
    await refreshPayrollPeriod(period!.id);
    lines = await fetchPayrollLines(period!.id);
    nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    expect(nv1.overtime_minutes).toBe(20);
    expect(nv1.overtime_amount).toBe(10000);
    expect(nv1.day_multiplier_amount).toBe(120000);
    expect(nv1.pending_minutes).toBe(0);
    expect(nv1.gross_amount).toBe(370000);
    await signOut();

    // Mutual swap moves NV01 into 2026-12-12 (1.5x day), and working it credits +60k to NV01
    setMockNow('2026-12-11T15:00:00+07:00');
    await signIn('NV01', '123456');
    const swappable = await fetchSwappableShifts('2026-12-11T15:00:00+07:00', '2026-12-20T00:00:00+07:00');
    const nv1Shift14 = swappable.find((s) => s.employee_id === MOCK_EMP1_ID && s.starts_at.startsWith('2026-12-14'))!;
    const nv2Shift12 = swappable.find((s) => s.employee_id === MOCK_EMP2_ID && s.starts_at.startsWith('2026-12-12'))!;
    const swapReq = await requestShiftSwap({
      requesterShiftId: nv1Shift14.shift_id,
      targetShiftId: nv2Shift12.shift_id,
    });
    await signOut();

    await signIn('NV02', '123456');
    const acceptedSwap = await respondShiftSwap({ swapId: swapReq.id, decision: 'accepted' });
    expect(acceptedSwap.status).toBe('accepted');
    await signOut();

    await signIn('NV01', '123456');
    setMockNow('2026-12-12T08:00:00+07:00');
    const swappedShiftOn12 = await fetchAttendanceShift(MOCK_EMP1_ID);
    expect(swappedShiftOn12?.id).toBe(nv2Shift12.shift_id);
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: swappedShiftOn12!.id,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-12T12:00:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: swappedShiftOn12!.id,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();

    await signIn('QL01', '123456');
    await refreshPayrollPeriod(period!.id);
    lines = await fetchPayrollLines(period!.id);
    nv1 = lines.find((l) => l.employee_id === MOCK_EMP1_ID)!;
    // +4h on 12/12 @ 1.5x = 180,000đ (120k base + 60k extra) -> total 370k + 180k = 550k
    expect(nv1.day_multiplier_minutes).toBe(480);
    expect(nv1.day_multiplier_amount).toBe(180000);
    expect(nv1.gross_amount).toBe(550000);

    // Locking payroll blocks future multiplier edits in the locked period & preserves snapshot
    await lockPayroll(period!.id);
    await expect(
      upsertDayMultipliers({ dates: ['2026-12-11'], multiplier: 3 }),
    ).rejects.toThrow('PAYROLL_PERIOD_LOCKED');
    await expect(removeDayMultiplier({ workDate: '2026-12-11' })).rejects.toThrow(
      'PAYROLL_PERIOD_LOCKED',
    );
    const lockedLines = await fetchPayrollLines(period!.id);
    expect(lockedLines.find((l) => l.employee_id === MOCK_EMP1_ID)?.gross_amount).toBe(550000);
    expect(lockedLines.find((l) => l.employee_id === MOCK_EMP2_ID)?.gross_amount).toBe(180000);
  });

  it('TC13: Attendance dashboard keeps completed shift + timestamps after reload, separates nextShift, supports 2nd same-day shift & overnight', async () => {
    await signIn('QL01', '123456');
    const orgId = getMockState().organizationId;
    await saveWeeklyShifts(
      orgId,
      MOCK_OWNER_ID,
      [
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-09T09:00:00+07:00',
          ends_at: '2026-12-09T12:54:00+07:00',
          note: 'Ca sáng chính',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-09T15:00:00+07:00',
          ends_at: '2026-12-09T18:00:00+07:00',
          note: 'Ca chiều cùng ngày',
        },
        {
          employee_id: MOCK_EMP1_ID,
          location_id: null,
          starts_at: '2026-12-10T09:00:00+07:00',
          ends_at: '2026-12-10T17:00:00+07:00',
          note: 'Ca ngày mai',
        },
        {
          employee_id: MOCK_EMP2_ID,
          location_id: null,
          starts_at: '2026-12-09T22:00:00+07:00',
          ends_at: '2026-12-10T02:00:00+07:00',
          note: 'Ca qua đêm',
        },
      ],
      '2026-12-07T00:00:00+07:00',
      '2026-12-13T23:59:59+07:00',
      [MOCK_EMP1_ID, MOCK_EMP2_ID],
    );
    await signOut();

    // Morning shift check-in and check-out at 12:54
    await signIn('NV01', '123456');
    setMockNow('2026-12-09T09:02:00+07:00');
    let dash = await fetchAttendanceDashboard(MOCK_EMP1_ID);
    expect(dash.activeShift?.note).toBe('Ca sáng chính');
    const morningId = dash.activeShift!.id;

    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: morningId,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-09T12:54:13+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: morningId,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });

    // At 12:55 (>2h before 15:00), completed morning stays visible and 15:00 shift stays read-only nextShift
    setMockNow('2026-12-09T12:55:00+07:00');
    dash = await fetchAttendanceDashboard(MOCK_EMP1_ID);
    expect(dash.activeShift).toBeNull();
    expect(dash.completedTodayShifts).toHaveLength(1);
    expect(dash.completedTodayShifts[0].id).toBe(morningId);
    expect(dash.completedTodayShifts[0].events.map((e) => e.event)).toEqual(['check_in', 'check_out']);
    expect(dash.nextShift?.note).toBe('Ca chiều cùng ngày');

    // Simulate page reload (fresh sign-out + sign-in) -> completed card still holds raw timestamps
    await signOut();
    await signIn('NV01', '123456');
    const reloadedAt1256 = await fetchAttendanceDashboard(MOCK_EMP1_ID);
    expect(reloadedAt1256.completedTodayShifts[0].events[1].occurred_at).toBe(
      new Date('2026-12-09T12:54:13+07:00').toISOString(),
    );
    expect(reloadedAt1256.nextShift?.note).toBe('Ca chiều cùng ngày');

    // At 14:30 (<2h before 15:00), 2nd same-day shift opens for punch while morning remains in completedTodayShifts
    setMockNow('2026-12-09T14:30:00+07:00');
    const afternoonDash = await fetchAttendanceDashboard(MOCK_EMP1_ID);
    expect(afternoonDash.activeShift?.note).toBe('Ca chiều cùng ngày');
    expect(afternoonDash.completedTodayShifts.map((s) => s.id)).toEqual([morningId]);
    expect(afternoonDash.nextShift?.note).toBe('Ca ngày mai');

    // Punch afternoon shift in/out, reload -> both today shifts completed, tomorrow stays read-only nextShift
    const afternoonId = afternoonDash.activeShift!.id;
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: afternoonId,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-09T18:01:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP1_ID,
      shiftId: afternoonId,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();
    await signIn('NV01', '123456');
    const reloadedEvening = await fetchAttendanceDashboard(MOCK_EMP1_ID);
    expect(reloadedEvening.activeShift).toBeNull();
    expect(reloadedEvening.completedTodayShifts.map((s) => s.id)).toEqual([morningId, afternoonId]);
    expect(reloadedEvening.nextShift?.note).toBe('Ca ngày mai');
    await signOut();

    // Overnight shift completion on NV02 remains visible on checkout date after reload
    await signIn('NV02', '123456');
    setMockNow('2026-12-09T22:00:00+07:00');
    const nv2StartDash = await fetchAttendanceDashboard(MOCK_EMP2_ID);
    const overnightId = nv2StartDash.activeShift!.id;
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP2_ID,
      shiftId: overnightId,
      event: 'check_in',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    setMockNow('2026-12-10T02:01:00+07:00');
    await recordAttendance({
      organizationId: orgId,
      employeeId: MOCK_EMP2_ID,
      shiftId: overnightId,
      event: 'check_out',
      lat: SHOP_LAT,
      lng: SHOP_LNG,
      accuracy: 10,
    });
    await signOut();
    await signIn('NV02', '123456');
    const nv2ReloadedDash = await fetchAttendanceDashboard(MOCK_EMP2_ID);
    expect(nv2ReloadedDash.activeShift).toBeNull();
    expect(nv2ReloadedDash.completedTodayShifts.map((s) => s.id)).toEqual([overnightId]);
    expect(nv2ReloadedDash.nextShift).toBeNull();
  });
});
