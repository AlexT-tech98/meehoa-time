export function vnDateKey(isoOrMs, timeZone = 'Asia/Ho_Chi_Minh') {
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  return d.toLocaleDateString('en-CA', { timeZone });
}

export function isShiftPunchableNow(shift, nowMs) {
  if (!shift) return false;
  const startMs = new Date(shift.starts_at).getTime();
  const endMs = new Date(shift.ends_at).getTime();
  if (shift.status === 'in_progress') {
    return nowMs <= endMs + 6 * 3600 * 1000;
  }
  if (shift.status === 'scheduled') {
    return nowMs >= startMs - 2 * 3600 * 1000 && nowMs <= endMs + 6 * 3600 * 1000;
  }
  return false;
}

export function isCompletedRelevantToday(
  shift,
  events,
  todayVnKey,
  timeZone = 'Asia/Ho_Chi_Minh',
) {
  if (!shift || shift.status !== 'completed') return false;
  const startVn = vnDateKey(shift.starts_at, timeZone);
  if (startVn === todayVnKey) return true;

  const endMs = new Date(shift.ends_at).getTime();
  if (Number.isFinite(endMs) && vnDateKey(endMs - 1, timeZone) === todayVnKey) {
    return true;
  }

  return (events || []).some(
    (ev) => ev.event === 'check_out' && vnDateKey(ev.occurredAt, timeZone) === todayVnKey,
  );
}

export function selectAttendanceView(
  shifts,
  eventsByShift,
  nowMs,
  timeZone = 'Asia/Ho_Chi_Minh',
) {
  const ordered = [...(shifts || [])].sort(
    (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
  );
  const attach = (s) => (s ? { ...s, events: eventsByShift.get(s.id) || [] } : null);
  const todayVn = vnDateKey(nowMs, timeZone);

  const inProgressPunchable = ordered.find(
    (s) => s.status === 'in_progress' && isShiftPunchableNow(s, nowMs),
  );
  const scheduledPunchable = ordered.find(
    (s) => s.status === 'scheduled' && isShiftPunchableNow(s, nowMs),
  );
  const activeShift = attach(inProgressPunchable || scheduledPunchable || null);

  const completedTodayShifts = ordered
    .filter((s) => isCompletedRelevantToday(s, eventsByShift.get(s.id) || [], todayVn, timeZone))
    .map(attach);

  const nextScheduled = ordered.find(
    (s) =>
      s.status === 'scheduled' &&
      s.id !== activeShift?.id &&
      new Date(s.ends_at).getTime() >= nowMs,
  );
  const nextShift = nextScheduled
    ? {
        ...attach(nextScheduled),
        punchOpensAt: new Date(
          new Date(nextScheduled.starts_at).getTime() - 2 * 3600 * 1000,
        ).toISOString(),
      }
    : null;

  return {
    todayVn,
    activeShift,
    completedTodayShifts,
    nextShift,
  };
}
