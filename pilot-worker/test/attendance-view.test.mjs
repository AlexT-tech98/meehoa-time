import assert from 'node:assert/strict';
import test from 'node:test';
import { selectAttendanceView } from '../src/attendance-view.mjs';

function makeEventsMap(pairs) {
  const map = new Map();
  for (const [shiftId, events] of pairs) {
    map.set(shiftId, events);
  }
  return map;
}

test('1. Completed today (09/12 12:54) + tomorrow shift keeps completed card today & separates nextShift', () => {
  const nowMs = new Date('2026-12-09T13:10:00+07:00').getTime();
  const shifts = [
    {
      id: 'shift-pilot-09',
      starts_at: '2026-12-09T12:00:00+07:00',
      ends_at: '2026-12-09T21:00:00+07:00',
      note: 'Ca thử pilot hôm nay 09/12',
      status: 'completed',
      regular_minutes: 0,
      late_minutes: 54,
      extra_after_shift_minutes: 0,
    },
    {
      id: 'shift-pilot-10',
      starts_at: '2026-12-10T08:00:00+07:00',
      ends_at: '2026-12-10T18:00:00+07:00',
      note: 'Ca thử pilot 10/12',
      status: 'scheduled',
      regular_minutes: 0,
      late_minutes: 0,
      extra_after_shift_minutes: 0,
    },
  ];
  const eventsByShift = makeEventsMap([
    [
      'shift-pilot-09',
      [
        {
          id: 'ev-in',
          event: 'check_in',
          occurredAt: '2026-12-09T05:54:07.218Z',
          distanceMeters: 16,
          accuracyMeters: 6,
        },
        {
          id: 'ev-out',
          event: 'check_out',
          occurredAt: '2026-12-09T05:54:13.354Z',
          distanceMeters: 16,
          accuracyMeters: 6,
        },
      ],
    ],
  ]);

  const view = selectAttendanceView(shifts, eventsByShift, nowMs);
  assert.equal(view.todayVn, '2026-12-09');
  assert.equal(view.activeShift, null);
  assert.equal(view.completedTodayShifts.length, 1);
  assert.equal(view.completedTodayShifts[0].id, 'shift-pilot-09');
  assert.equal(view.completedTodayShifts[0].events.length, 2);
  assert.equal(view.nextShift?.id, 'shift-pilot-10');
});

test('2. No shift today + future shift tomorrow, and empty shifts', () => {
  const nowMs = new Date('2026-12-09T14:00:00+07:00').getTime();
  const futureView = selectAttendanceView(
    [
      {
        id: 'shift-tomorrow',
        starts_at: '2026-12-10T08:00:00+07:00',
        ends_at: '2026-12-10T12:00:00+07:00',
        note: 'Ca sáng mai',
        status: 'scheduled',
      },
    ],
    new Map(),
    nowMs,
  );
  assert.equal(futureView.activeShift, null);
  assert.equal(futureView.completedTodayShifts.length, 0);
  assert.equal(futureView.nextShift?.id, 'shift-tomorrow');

  const emptyView = selectAttendanceView([], new Map(), nowMs);
  assert.equal(emptyView.activeShift, null);
  assert.equal(emptyView.completedTodayShifts.length, 0);
  assert.equal(emptyView.nextShift, null);
});

test('3. Multiple shifts in the same day: shows completed morning + active afternoon, or separates afternoon if >2h away', () => {
  const morningCompleted = {
    id: 'shift-s1',
    starts_at: '2026-12-09T08:00:00+07:00',
    ends_at: '2026-12-09T12:00:00+07:00',
    note: 'Ca sáng',
    status: 'completed',
  };
  const afternoonScheduled = {
    id: 'shift-s2',
    starts_at: '2026-12-09T16:00:00+07:00',
    ends_at: '2026-12-09T20:00:00+07:00',
    note: 'Ca chiều',
    status: 'scheduled',
  };
  const eventsByShift = makeEventsMap([
    [
      'shift-s1',
      [
        { event: 'check_in', occurredAt: '2026-12-09T08:00:00+07:00', distanceMeters: 5 },
        { event: 'check_out', occurredAt: '2026-12-09T12:00:00+07:00', distanceMeters: 5 },
      ],
    ],
  ]);

  // At 12:30 (>2h before 16:00): not yet punchable -> nextShift = shift-s2, completedToday = [shift-s1]
  const noonView = selectAttendanceView(
    [morningCompleted, afternoonScheduled],
    eventsByShift,
    new Date('2026-12-09T12:30:00+07:00').getTime(),
  );
  assert.equal(noonView.activeShift, null);
  assert.equal(noonView.completedTodayShifts.map((s) => s.id).join(','), 'shift-s1');
  assert.equal(noonView.nextShift?.id, 'shift-s2');

  // At 14:30 (within 2h before 16:00): shift-s2 is activeShift AND shift-s1 remains in completedTodayShifts
  const afternoonView = selectAttendanceView(
    [morningCompleted, afternoonScheduled],
    eventsByShift,
    new Date('2026-12-09T14:30:00+07:00').getTime(),
  );
  assert.equal(afternoonView.activeShift?.id, 'shift-s2');
  assert.equal(afternoonView.completedTodayShifts.map((s) => s.id).join(','), 'shift-s1');
  assert.equal(afternoonView.nextShift, null);
});

test('4. Overnight shift crossing midnight stays active until checkout and stays visible today after checkout; 00:00 prev shift does not spill', () => {
  const prevEndedAtMidnight = {
    id: 'shift-07-midnight',
    starts_at: '2026-12-07T20:00:00+07:00',
    ends_at: '2026-12-08T00:00:00+07:00',
    note: 'Ca kết thúc 00:00',
    status: 'completed',
  };
  const overnightInProgress = {
    id: 'shift-overnight',
    starts_at: '2026-12-08T22:00:00+07:00',
    ends_at: '2026-12-09T02:00:00+07:00',
    note: 'Ca qua đêm',
    status: 'in_progress',
  };
  const nextShift = {
    id: 'shift-09-eve',
    starts_at: '2026-12-09T18:00:00+07:00',
    ends_at: '2026-12-09T22:00:00+07:00',
    note: 'Ca tối 09/12',
    status: 'scheduled',
  };

  // At 01:00 on 09/12 while in_progress
  const inProgressView = selectAttendanceView(
    [prevEndedAtMidnight, overnightInProgress, nextShift],
    makeEventsMap([
      ['shift-07-midnight', [{ event: 'check_out', occurredAt: '2026-12-07T23:59:00+07:00' }]],
      ['shift-overnight', [{ event: 'check_in', occurredAt: '2026-12-08T22:00:00+07:00' }]],
    ]),
    new Date('2026-12-09T01:00:00+07:00').getTime(),
  );
  assert.equal(inProgressView.activeShift?.id, 'shift-overnight');
  assert.equal(inProgressView.completedTodayShifts.length, 0);
  assert.equal(inProgressView.nextShift?.id, 'shift-09-eve');

  // After checkout at 02:05 on 09/12 -> completedTodayShifts includes shift-overnight, prevEndedAtMidnight excluded
  const completedOvernightView = selectAttendanceView(
    [prevEndedAtMidnight, { ...overnightInProgress, status: 'completed' }, nextShift],
    makeEventsMap([
      ['shift-07-midnight', [{ event: 'check_out', occurredAt: '2026-12-07T23:59:00+07:00' }]],
      [
        'shift-overnight',
        [
          { event: 'check_in', occurredAt: '2026-12-08T22:00:00+07:00' },
          { event: 'check_out', occurredAt: '2026-12-09T02:05:00+07:00' },
        ],
      ],
    ]),
    new Date('2026-12-09T09:00:00+07:00').getTime(),
  );
  assert.equal(completedOvernightView.activeShift, null);
  assert.equal(completedOvernightView.completedTodayShifts.map((s) => s.id).join(','), 'shift-overnight');
  assert.equal(completedOvernightView.nextShift?.id, 'shift-09-eve');
});
