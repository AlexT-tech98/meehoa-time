import { describe, it, expect } from 'vitest';
import {
  getSession,
  fetchProfile,
  fetchTodayAttendance,
  loginIdToEmail,
  monthBounds,
  ApprovalItemData,
} from '../lib/data-service';

describe('Data Service Layer Unit Tests', () => {
  it('getSession returns null when unauthenticated', async () => {
    const session = await getSession();
    expect(session).toBeNull();
  });

  it('fetchProfile returns null when unauthenticated due to RLS', async () => {
    const profile = await fetchProfile('non-existent-user-id');
    expect(profile).toBeNull();
  });

  it('fetchTodayAttendance returns empty array when no events for employee', async () => {
    const events = await fetchTodayAttendance('test-emp-id');
    expect(Array.isArray(events)).toBe(true);
    expect(events.length).toBe(0);
  });

  it('maps employee code to internal synthetic login email', () => {
    expect(loginIdToEmail('NV01')).toBe('nv01@auth.meehoasg.com');
    expect(loginIdToEmail('  nv_02  ')).toBe('nv_02@auth.meehoasg.com');
    expect(loginIdToEmail('owner@example.com')).toBe('owner@example.com');
  });

  it('returns local calendar month bounds without UTC drift', () => {
    expect(monthBounds(new Date(2026, 9, 15))).toEqual({
      startsOn: '2026-10-01',
      endsOn: '2026-10-31',
    });
  });

  it('ApprovalItemData data structure matches expectation', () => {
    const item: ApprovalItemData = {
      id: 'ot-1',
      shiftId: 'shift-1',
      employeeId: 'emp-1',
      employeeCode: 'NV01',
      employeeName: 'Nguyễn Văn A',
      category: 'overtime',
      kind: 'overtime',
      typeLabel: 'Xin duyệt +60 phút tăng ca',
      sourceKind: 'overtime_request',
      sourceLabel: 'Yêu cầu tăng ca từ nhân viên',
      dateStr: '01/10/2026',
      shiftStartsAt: '2026-10-01T10:00:00+07:00',
      shiftEndsAt: '2026-10-01T18:00:00+07:00',
      shiftTime: '10:00 — 18:00',
      scheduledMinutes: 480,
      currentRegularMinutes: 480,
      currentOvertimeMinutes: 0,
      currentPendingMinutes: 60,
      actualCheckInAt: '2026-10-01T10:00:00+07:00',
      actualCheckOutAt: '2026-10-01T19:00:00+07:00',
      actualTimes: 'Vào 10:00 · Ra 19:00',
      whatIsMissingOrRequested: 'Xin duyệt +60 phút tăng ca sau giờ ca',
      hasExplanation: true,
      explanationMessage: 'Làm thêm ca tối',
      proposedStart: null,
      proposedEnd: null,
      evidence: 'Đề xuất +60 phút',
      reason: 'Làm thêm ca tối',
      requestedPayable: '+60 phút tăng ca',
      impactSummary: 'Nếu duyệt đủ: +60 phút OT',
      proposedMinutes: 60,
      approvedMinutes: null,
      status: 'pending',
    };

    expect(item.kind).toBe('overtime');
    expect(item.category).toBe('overtime');
    expect(item.proposedMinutes).toBe(60);
    expect(item.status).toBe('pending');
  });
});
