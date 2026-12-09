import { selectAttendanceView } from './attendance-view.mjs';

const COOKIE_NAME = 'meehoa_pilot_sid';
const SESSION_TTL_SECONDS = 12 * 3600;
const RATE_WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS_PER_CODE_IP = 5;
const MAX_ATTEMPTS_PER_IP = 10;
const PBKDF2_ITERATIONS = 100000;

const FORBIDDEN_PREFIXES = [
  '/api/signup',
  '/api/register',
  '/api/admin',
  '/api/manager',
  '/api/owner',
  '/api/payroll',
  '/api/approvals',
  '/api/settings',
  '/api/staff',
  '/api/swaps',
];

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
    },
  });
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex) {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string' || aHex.length !== bHex.length) {
    return false;
  }
  const a = hexToBytes(aHex);
  const b = hexToBytes(bHex);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(digest);
}

async function verifyPbkdf2Password(password, saltHex, expectedHashHex) {
  if (!password || !saltHex || !expectedHashHex) return false;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(saltHex),
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256,
  );
  return timingSafeEqualHex(toHex(derived), expectedHashHex);
}

function randomTokenHex(byteLen = 32) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

function parseCookies(cookieHeader) {
  const map = new Map();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

function buildSessionCookie(token, maxAgeSeconds) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function requireSameOriginJson(req) {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) return false;
  const origin = req.headers.get('origin');
  if (origin) {
    const expectedOrigin = new URL(req.url).origin;
    if (origin !== expectedOrigin) return false;
  }
  return true;
}

async function getClientIpHash(req) {
  const rawIp =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown-ip';
  return sha256Hex(`meehoa-pilot-ip-v1:${rawIp}`);
}

async function getAuthenticatedEmployee(req, env) {
  const cookies = parseCookies(req.headers.get('cookie'));
  const token = cookies.get(COOKIE_NAME);
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return null;

  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const row = await env.DB.prepare(
    `SELECT
       s.token_hash,
       s.expires_at,
       u.id AS user_id,
       u.employee_code,
       u.full_name,
       u.role,
       u.active
     FROM pilot_sessions s
     JOIN pilot_users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?
     LIMIT 1`,
  )
    .bind(tokenHash, nowIso)
    .first();

  if (!row) return null;
  if (Number(row.active) !== 1 || row.role !== 'employee') {
    await env.DB.prepare(`DELETE FROM pilot_sessions WHERE token_hash = ?`).bind(tokenHash).run();
    return null;
  }

  return {
    tokenHash,
    user: {
      id: row.user_id,
      employeeCode: row.employee_code,
      fullName: row.full_name,
      role: 'employee',
    },
  };
}

async function handleLogin(req, env) {
  if (!requireSameOriginJson(req)) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  const employeeCode = String(body?.employeeCode ?? '')
    .trim()
    .toUpperCase();
  const password = String(body?.password ?? '');
  const ipHash = await getClientIpHash(req);
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoffSec = nowSec - RATE_WINDOW_SECONDS;

  await env.DB.prepare(`DELETE FROM pilot_login_attempts WHERE attempted_at < ?`)
    .bind(cutoffSec)
    .run();

  const codeCounter = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM pilot_login_attempts
     WHERE ip_hash = ? AND employee_code = ? AND attempted_at >= ?`,
  )
    .bind(ipHash, employeeCode || '__INVALID__', cutoffSec)
    .first();

  const ipCounter = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM pilot_login_attempts
     WHERE ip_hash = ? AND attempted_at >= ?`,
  )
    .bind(ipHash, cutoffSec)
    .first();

  if (
    Number(codeCounter?.cnt || 0) >= MAX_ATTEMPTS_PER_CODE_IP ||
    Number(ipCounter?.cnt || 0) >= MAX_ATTEMPTS_PER_IP
  ) {
    return jsonResponse(
      { error: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: RATE_WINDOW_SECONDS },
      429,
      { 'Retry-After': String(RATE_WINDOW_SECONDS) },
    );
  }

  if (!/^[A-Z0-9_-]{2,24}$/.test(employeeCode) || password.length < 1 || password.length > 128) {
    await env.DB.prepare(
      `INSERT INTO pilot_login_attempts (ip_hash, employee_code, attempted_at) VALUES (?, ?, ?)`,
    )
      .bind(ipHash, employeeCode || '__INVALID__', nowSec)
      .run();
    return jsonResponse({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  const user = await env.DB.prepare(
    `SELECT id, employee_code, full_name, role, password_salt, password_hash, active
     FROM pilot_users
     WHERE employee_code = ?
     LIMIT 1`,
  )
    .bind(employeeCode)
    .first();

  if (!user) {
    await env.DB.prepare(
      `INSERT INTO pilot_login_attempts (ip_hash, employee_code, attempted_at) VALUES (?, ?, ?)`,
    )
      .bind(ipHash, employeeCode, nowSec)
      .run();
    return jsonResponse({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  const passwordValid = await verifyPbkdf2Password(password, user.password_salt, user.password_hash);
  if (!passwordValid) {
    await env.DB.prepare(
      `INSERT INTO pilot_login_attempts (ip_hash, employee_code, attempted_at) VALUES (?, ?, ?)`,
    )
      .bind(ipHash, employeeCode, nowSec)
      .run();
    return jsonResponse({ error: 'INVALID_CREDENTIALS' }, 401);
  }

  if (user.role !== 'employee' || Number(user.active) !== 1) {
    return jsonResponse({ error: 'ACCOUNT_DISABLED' }, 403);
  }

  await env.DB.prepare(
    `DELETE FROM pilot_login_attempts WHERE ip_hash = ? AND employee_code = ?`,
  )
    .bind(ipHash, employeeCode)
    .run();

  const rawToken = randomTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO pilot_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(tokenHash, user.id, nowIso, expiresIso)
    .run();

  return jsonResponse(
    {
      user: {
        id: user.id,
        employeeCode: user.employee_code,
        fullName: user.full_name,
        role: 'employee',
      },
    },
    200,
    {
      'Set-Cookie': buildSessionCookie(rawToken, SESSION_TTL_SECONDS),
    },
  );
}

async function handleLogout(req, env) {
  const cookies = parseCookies(req.headers.get('cookie'));
  const token = cookies.get(COOKIE_NAME);
  if (token && /^[a-f0-9]{64}$/i.test(token)) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare(`DELETE FROM pilot_sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': buildSessionCookie('', 0) },
  );
}

async function handleSchedule(auth, env) {
  const { results: shifts } = await env.DB.prepare(
    `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
     FROM pilot_shifts
     WHERE employee_id = ?
     ORDER BY starts_at ASC`,
  )
    .bind(auth.user.id)
    .all();

  const { results: events } = await env.DB.prepare(
    `SELECT shift_id, event, occurred_at, distance_meters, accuracy_meters
     FROM pilot_attendance_events
     WHERE employee_id = ?
     ORDER BY occurred_at ASC`,
  )
    .bind(auth.user.id)
    .all();

  const eventsByShift = new Map();
  for (const ev of events || []) {
    if (!eventsByShift.has(ev.shift_id)) eventsByShift.set(ev.shift_id, []);
    eventsByShift.get(ev.shift_id).push({
      event: ev.event,
      occurredAt: ev.occurred_at,
      distanceMeters: Math.round(Number(ev.distance_meters || 0)),
      accuracyMeters: Math.round(Number(ev.accuracy_meters || 0)),
    });
  }

  return jsonResponse({
    user: auth.user,
    shifts: (shifts || []).map((s) => ({
      ...s,
      events: eventsByShift.get(s.id) || [],
    })),
  });
}

async function handleCurrentAttendance(auth, env) {
  const config = await env.DB.prepare(
    `SELECT shop_name, radius_meters, max_accuracy_meters, grace_minutes, timezone
     FROM pilot_shop_config WHERE id = 1 LIMIT 1`,
  ).first();

  const { results: shifts } = await env.DB.prepare(
    `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
     FROM pilot_shifts
     WHERE employee_id = ?
     ORDER BY starts_at ASC`,
  )
    .bind(auth.user.id)
    .all();

  const { results: allEvents } = await env.DB.prepare(
    `SELECT id, shift_id, event, occurred_at, distance_meters, accuracy_meters
     FROM pilot_attendance_events
     WHERE employee_id = ?
     ORDER BY occurred_at ASC`,
  )
    .bind(auth.user.id)
    .all();

  const eventsByShift = new Map();
  for (const ev of allEvents || []) {
    if (!eventsByShift.has(ev.shift_id)) eventsByShift.set(ev.shift_id, []);
    eventsByShift.get(ev.shift_id).push({
      id: ev.id,
      event: ev.event,
      occurredAt: ev.occurred_at,
      distanceMeters: Math.round(Number(ev.distance_meters || 0)),
      accuracyMeters: Math.round(Number(ev.accuracy_meters || 0)),
    });
  }

  const timeZone = config?.timezone || 'Asia/Ho_Chi_Minh';
  const view = selectAttendanceView(shifts || [], eventsByShift, Date.now(), timeZone);
  const primaryShift =
    view.activeShift ||
    (view.completedTodayShifts.length > 0
      ? view.completedTodayShifts[view.completedTodayShifts.length - 1]
      : null);

  return jsonResponse({
    user: auth.user,
    shop: {
      name: config?.shop_name || 'MEEHOA',
      radiusMeters: Number(config?.radius_meters || 120),
      maxAccuracyMeters: Number(config?.max_accuracy_meters || 150),
      graceMinutes: Number(config?.grace_minutes || 5),
      timezone: timeZone,
    },
    todayVn: view.todayVn,
    activeShift: view.activeShift,
    completedTodayShifts: view.completedTodayShifts,
    nextShift: view.nextShift,
    shift: primaryShift,
    events: primaryShift?.events || [],
  });
}

async function handlePunch(auth, req, env) {
  if (!requireSameOriginJson(req)) {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'INVALID_REQUEST' }, 400);
  }

  const shiftId = String(body?.shiftId ?? '').trim();
  const event = String(body?.event ?? '').trim();
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const accuracy = Number(body?.accuracy);
  const idempotencyKey = String(body?.idempotencyKey ?? '').trim();

  if (
    !shiftId ||
    (event !== 'check_in' && event !== 'check_out') ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(accuracy) ||
    accuracy < 0 ||
    idempotencyKey.length < 8 ||
    idempotencyKey.length > 128
  ) {
    return jsonResponse({ error: 'INVALID_PUNCH_PAYLOAD' }, 400);
  }

  const existingByKey = await env.DB.prepare(
    `SELECT id, shift_id, event, occurred_at, distance_meters, accuracy_meters
     FROM pilot_attendance_events
     WHERE idempotency_key = ? AND employee_id = ?
     LIMIT 1`,
  )
    .bind(idempotencyKey, auth.user.id)
    .first();

  if (existingByKey) {
    const shiftRow = await env.DB.prepare(
      `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
       FROM pilot_shifts WHERE id = ? AND employee_id = ? LIMIT 1`,
    )
      .bind(existingByKey.shift_id, auth.user.id)
      .first();
    return jsonResponse({
      deduplicated: true,
      event: {
        id: existingByKey.id,
        event: existingByKey.event,
        occurredAt: existingByKey.occurred_at,
        distanceMeters: Math.round(Number(existingByKey.distance_meters || 0)),
        accuracyMeters: Math.round(Number(existingByKey.accuracy_meters || 0)),
      },
      shift: shiftRow,
    });
  }

  const shift = await env.DB.prepare(
    `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
     FROM pilot_shifts
     WHERE id = ? AND employee_id = ?
     LIMIT 1`,
  )
    .bind(shiftId, auth.user.id)
    .first();

  if (!shift) {
    return jsonResponse({ error: 'SHIFT_NOT_FOUND' }, 404);
  }

  const config = await env.DB.prepare(
    `SELECT latitude, longitude, radius_meters, max_accuracy_meters, grace_minutes
     FROM pilot_shop_config WHERE id = 1 LIMIT 1`,
  ).first();

  if (!config) {
    return jsonResponse({ error: 'SHOP_CONFIG_MISSING' }, 500);
  }

  if (accuracy > Number(config.max_accuracy_meters)) {
    return jsonResponse(
      {
        error: 'LOW_GPS_ACCURACY',
        accuracyMeters: Math.round(accuracy),
        maxAccuracyMeters: Number(config.max_accuracy_meters),
      },
      400,
    );
  }

  const dist = distanceMeters(lat, lng, Number(config.latitude), Number(config.longitude));
  const radius = Number(config.radius_meters);
  if (dist > radius) {
    return jsonResponse(
      {
        error: 'OUTSIDE_GEOFENCE',
        distanceMeters: Math.round(dist),
        radiusMeters: radius,
      },
      400,
    );
  }

  const { results: priorEvents } = await env.DB.prepare(
    `SELECT event, occurred_at FROM pilot_attendance_events
     WHERE shift_id = ? AND employee_id = ?
     ORDER BY occurred_at ASC`,
  )
    .bind(shift.id, auth.user.id)
    .all();

  const checkInEvent = (priorEvents || []).find((e) => e.event === 'check_in');
  const checkOutEvent = (priorEvents || []).find((e) => e.event === 'check_out');

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const startMs = new Date(shift.starts_at).getTime();
  const endMs = new Date(shift.ends_at).getTime();

  if (event === 'check_in') {
    if (checkInEvent || shift.status !== 'scheduled') {
      return jsonResponse({ error: 'ALREADY_CHECKED_IN' }, 409);
    }
    if (nowMs < startMs - 2 * 3600 * 1000 || nowMs > endMs + 6 * 3600 * 1000) {
      return jsonResponse({ error: 'OUTSIDE_SHIFT_PUNCH_WINDOW' }, 400);
    }

    const eventId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO pilot_attendance_events (
           id, employee_id, shift_id, event, occurred_at, latitude, longitude,
           accuracy_meters, distance_meters, within_geofence, idempotency_key, created_at
         ) VALUES (?, ?, ?, 'check_in', ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(
        eventId,
        auth.user.id,
        shift.id,
        nowIso,
        lat,
        lng,
        accuracy,
        dist,
        idempotencyKey,
        nowIso,
      ),
      env.DB.prepare(
        `UPDATE pilot_shifts SET status = 'in_progress', updated_at = ? WHERE id = ? AND employee_id = ?`,
      ).bind(nowIso, shift.id, auth.user.id),
    ]);

    const updatedShift = await env.DB.prepare(
      `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
       FROM pilot_shifts WHERE id = ? LIMIT 1`,
    )
      .bind(shift.id)
      .first();

    return jsonResponse({
      deduplicated: false,
      event: {
        id: eventId,
        event: 'check_in',
        occurredAt: nowIso,
        distanceMeters: Math.round(dist),
        accuracyMeters: Math.round(accuracy),
      },
      shift: updatedShift,
    });
  }

  // check_out
  if (!checkInEvent || checkOutEvent || shift.status !== 'in_progress') {
    return jsonResponse({ error: 'CHECK_IN_REQUIRED_FIRST' }, 409);
  }

  const checkInMs = new Date(checkInEvent.occurred_at).getTime();
  const graceMs = Number(config.grace_minutes || 5) * 60 * 1000;
  const scheduledMins = Math.max(0, Math.round((endMs - startMs) / 60000));
  const lateMins = Math.max(0, Math.floor((checkInMs - startMs) / 60000));
  const extraAfterMins = Math.max(0, Math.floor((nowMs - endMs) / 60000));

  let regularMins = 0;
  if (checkInMs <= startMs + graceMs && nowMs >= endMs) {
    regularMins = scheduledMins;
  } else {
    const effStart = Math.max(startMs, checkInMs);
    const effEnd = Math.min(endMs, nowMs);
    regularMins = Math.max(0, Math.round((effEnd - effStart) / 60000));
  }

  const eventId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pilot_attendance_events (
         id, employee_id, shift_id, event, occurred_at, latitude, longitude,
         accuracy_meters, distance_meters, within_geofence, idempotency_key, created_at
       ) VALUES (?, ?, ?, 'check_out', ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).bind(
      eventId,
      auth.user.id,
      shift.id,
      nowIso,
      lat,
      lng,
      accuracy,
      dist,
      idempotencyKey,
      nowIso,
    ),
    env.DB.prepare(
      `UPDATE pilot_shifts
       SET status = 'completed',
           regular_minutes = ?,
           late_minutes = ?,
           extra_after_shift_minutes = ?,
           updated_at = ?
       WHERE id = ? AND employee_id = ?`,
    ).bind(regularMins, lateMins, extraAfterMins, nowIso, shift.id, auth.user.id),
  ]);

  const updatedShift = await env.DB.prepare(
    `SELECT id, starts_at, ends_at, note, status, regular_minutes, late_minutes, extra_after_shift_minutes
     FROM pilot_shifts WHERE id = ? LIMIT 1`,
  )
    .bind(shift.id)
    .first();

  return jsonResponse({
    deduplicated: false,
    event: {
      id: eventId,
      event: 'check_out',
      occurredAt: nowIso,
      distanceMeters: Math.round(dist),
      accuracyMeters: Math.round(accuracy),
    },
    shift: updatedShift,
  });
}

function renderHtmlApp() {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <title>MEEHOA TIME · Thử nghiệm Nhân viên</title>
  <style>
    :root {
      --bg: #f6f8f5;
      --card: #ffffff;
      --border: #dfe7de;
      --text: #152118;
      --muted: #5d6c61;
      --primary: #14532d;
      --primary-light: #ecfdf3;
      --amber-bg: #fffbeb;
      --amber-border: #fde68a;
      --amber-text: #78350f;
      --rose-bg: #fff1f2;
      --rose-border: #fecdd3;
      --rose-text: #881337;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      max-width: 520px;
      margin: 0 auto;
      padding: 16px 14px 86px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 22px;
      padding: 18px;
      box-shadow: 0 2px 10px rgba(20, 83, 45, 0.04);
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--primary);
      margin: 0 0 6px;
    }
    h1, h2 { margin: 0; font-weight: 800; }
    h1 { font-size: 22px; }
    h2 { font-size: 17px; }
    .muted { color: var(--muted); font-size: 13px; line-height: 1.45; }
    label { display: block; font-size: 12px; font-weight: 700; margin-top: 14px; }
    input {
      width: 100%;
      margin-top: 6px;
      height: 44px;
      padding: 0 14px;
      border-radius: 13px;
      border: 1px solid var(--border);
      background: #fff;
      font-size: 15px;
      color: var(--text);
    }
    button {
      font: inherit;
      cursor: pointer;
      border: 0;
      border-radius: 14px;
      font-weight: 700;
      transition: opacity 0.15s;
    }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      width: 100%;
      min-height: 46px;
      padding: 12px 16px;
      background: var(--primary);
      color: #fff;
      font-size: 14px;
      margin-top: 16px;
    }
    .btn-outline {
      background: #fff;
      color: var(--text);
      border: 1px solid var(--border);
      padding: 8px 12px;
      font-size: 12px;
    }
    .banner {
      border-radius: 14px;
      padding: 11px 13px;
      font-size: 12px;
      line-height: 1.45;
      margin-top: 12px;
    }
    .banner-ok { background: var(--primary-light); border: 1px solid #bbf7d0; color: #14532d; }
    .banner-warn { background: var(--amber-bg); border: 1px solid var(--amber-border); color: var(--amber-text); }
    .banner-err { background: var(--rose-bg); border: 1px solid var(--rose-border); color: var(--rose-text); }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }
    .pill {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      background: var(--primary-light);
      color: var(--primary);
    }
    .nav {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(255,255,255,0.96);
      border-top: 1px solid var(--border);
      backdrop-filter: blur(8px);
      padding: 8px 14px calc(8px + env(safe-area-inset-bottom));
    }
    .nav-inner {
      max-width: 520px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .nav button {
      height: 42px;
      border-radius: 12px;
      background: transparent;
      color: var(--muted);
      font-size: 13px;
    }
    .nav button.active {
      background: var(--primary-light);
      color: var(--primary);
    }
    .shift-item {
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 13px;
      margin-top: 10px;
      background: #fff;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="view-loading" class="card">
      <p class="eyebrow">MEEHOA TIME · BẢN THỬ NHÂN VIÊN</p>
      <p class="muted">Đang kiểm tra phiên đăng nhập...</p>
    </div>

    <div id="view-login" class="card hidden">
      <p class="eyebrow">MEEHOA TIME · DỮ LIỆU GIẢ CÔ LẬP</p>
      <h1>Đăng nhập nhân viên thử</h1>
      <p class="muted" style="margin-top: 6px;">
        Dành riêng cho tài khoản nhân viên pilot kiểm thử Lịch làm &amp; Chấm công GPS trong bán kính 120m tại tiệm.
      </p>
      <form id="login-form">
        <label for="emp-code">
          Mã nhân viên
          <input id="emp-code" name="employeeCode" autocomplete="username" autocapitalize="characters" placeholder="VD: NVPILOT01" required />
        </label>
        <label for="emp-pass">
          Mật khẩu thử
          <input id="emp-pass" name="password" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu thử" required />
        </label>
        <div id="login-err" class="banner banner-err hidden"></div>
        <button id="login-btn" class="btn-primary" type="submit">Đăng nhập</button>
      </form>
      <p class="muted" style="margin-top: 14px; font-size: 11px;">
        Không hỗ trợ tự đăng ký. Tài khoản quản lý, bảng lương và dữ liệu nhóm khác bị chặn trên link này.
      </p>
    </div>

    <div id="view-app" class="hidden">
      <div class="topbar">
        <div>
          <p class="eyebrow" style="margin-bottom: 2px;">MEEHOA TIME · NHÂN VIÊN PILOT</p>
          <div style="font-size: 15px; font-weight: 800;">
            <span id="user-name"></span>
            <span class="pill" id="user-code"></span>
          </div>
        </div>
        <button id="logout-btn" type="button" class="btn-outline">Đăng xuất</button>
      </div>

      <div id="tab-checkin" class="card">
        <p class="eyebrow">Chấm công GPS tại tiệm</p>
        <h2 id="shop-title">Tiệm hoa MEEHOA (Bán kính 120m)</h2>
        <div id="checkin-body" style="margin-top: 12px;"></div>
        <div id="punch-msg" class="banner hidden"></div>
      </div>

      <div id="tab-schedule" class="card hidden">
        <p class="eyebrow">Ca thử đã xếp riêng (Giờ Việt Nam UTC+7)</p>
        <h2>Lịch làm việc của bạn</h2>
        <div id="schedule-list" style="margin-top: 10px;"></div>
      </div>

      <nav class="nav" aria-label="Điều hướng nhân viên">
        <div class="nav-inner">
          <button id="nav-checkin" type="button" class="active">Chấm công GPS</button>
          <button id="nav-schedule" type="button">Lịch làm</button>
        </div>
      </nav>
    </div>
  </div>

  <script>
    (function () {
      const $ = (id) => document.getElementById(id);
      let activeTab = 'checkin';
      let currentAttendance = null;
      let busyPunch = false;

      function fmtVn(iso) {
        if (!iso) return '--:--';
        return new Date(iso).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour12: false,
        });
      }

      function fmtTimeVn(iso) {
        if (!iso) return '--:--';
        return new Date(iso).toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }

      function fmtTimeSecVn(iso) {
        if (!iso) return '--:--:--';
        return new Date(iso).toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
      }

      function fmtVnDateKeyClient(isoOrMs) {
        return new Date(isoOrMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
      }

      function fmtDateVn(iso) {
        if (!iso) return '';
        return new Date(iso).toLocaleDateString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          weekday: 'short',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
      }

      function fmtShortDayMonthVn(iso) {
        if (!iso) return '';
        return new Date(iso).toLocaleDateString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
      }

      function fmtShiftHeader(s) {
        const startDay = fmtVnDateKeyClient(s.starts_at);
        const endMinusOneDay = fmtVnDateKeyClient(new Date(s.ends_at).getTime() - 1);
        const overnightTag = startDay !== endMinusOneDay ? ' (+1 ngày)' : '';
        return fmtDateVn(s.starts_at) + ' · ' + fmtTimeVn(s.starts_at) + ' → ' + fmtTimeVn(s.ends_at) + overnightTag;
      }

      function buildCompletedShiftBox(s, headingText) {
        const box = document.createElement('div');
        box.className = 'shift-item';
        box.style.background = '#f4fbf6';
        box.style.borderColor = '#bbf7d0';

        if (headingText) {
          const eyebrow = document.createElement('div');
          eyebrow.className = 'eyebrow';
          eyebrow.style.marginBottom = '6px';
          eyebrow.textContent = headingText;
          box.appendChild(eyebrow);
        }

        const title = document.createElement('div');
        title.style.fontWeight = '800';
        title.style.fontSize = '15px';
        title.textContent = fmtShiftHeader(s);
        box.appendChild(title);

        if (s.note) {
          const noteEl = document.createElement('div');
          noteEl.className = 'muted';
          noteEl.style.marginTop = '4px';
          noteEl.textContent = s.note;
          box.appendChild(noteEl);
        }

        const stEl = document.createElement('div');
        stEl.style.marginTop = '8px';
        const pill = document.createElement('span');
        pill.className = 'pill';
        pill.textContent = 'Đã hoàn thành Check-in & Check-out';
        stEl.appendChild(pill);
        box.appendChild(stEl);

        const evIn = (s.events || []).find((e) => e.event === 'check_in');
        const evOut = (s.events || []).find((e) => e.event === 'check_out');
        const punchBox = document.createElement('div');
        punchBox.className = 'banner banner-ok';
        punchBox.style.background = '#ffffff';

        const lineIn = document.createElement('div');
        lineIn.innerHTML = '';
        lineIn.textContent =
          'Giờ vào: ' +
          (evIn
            ? fmtTimeSecVn(evIn.occurredAt) + ' · ' + fmtShortDayMonthVn(evIn.occurredAt) + ' (cách tiệm ' + evIn.distanceMeters + 'm)'
            : '--:--:--');
        punchBox.appendChild(lineIn);

        const lineOut = document.createElement('div');
        lineOut.style.marginTop = '4px';
        lineOut.textContent =
          'Giờ ra: ' +
          (evOut
            ? fmtTimeSecVn(evOut.occurredAt) + ' · ' + fmtShortDayMonthVn(evOut.occurredAt) + ' (cách tiệm ' + evOut.distanceMeters + 'm)'
            : '--:--:--');
        punchBox.appendChild(lineOut);
        box.appendChild(punchBox);

        if (Number(s.extra_after_shift_minutes || 0) > 0) {
          const warn = document.createElement('div');
          warn.className = 'banner banner-warn';
          warn.textContent = 'Ra sau giờ ca ' + s.extra_after_shift_minutes + ' phút (giữ nguyên giờ chấm gốc).';
          box.appendChild(warn);
        }

        return box;
      }

      function buildNextShiftCard(nextShift) {
        const box = document.createElement('div');
        box.className = 'shift-item';
        box.style.background = '#f7f9f7';
        box.style.marginTop = '14px';

        const hdr = document.createElement('div');
        hdr.className = 'eyebrow';
        hdr.style.color = '#5d6c61';
        hdr.style.marginBottom = '6px';
        hdr.textContent = 'Ca tiếp theo';
        box.appendChild(hdr);

        const title = document.createElement('div');
        title.style.fontWeight = '700';
        title.style.fontSize = '14px';
        title.textContent = fmtShiftHeader(nextShift);
        box.appendChild(title);

        if (nextShift.note) {
          const noteEl = document.createElement('div');
          noteEl.className = 'muted';
          noteEl.style.marginTop = '4px';
          noteEl.textContent = nextShift.note;
          box.appendChild(noteEl);
        }

        const hint = document.createElement('div');
        hint.className = 'muted';
        hint.style.marginTop = '8px';
        hint.style.fontSize = '12px';
        hint.textContent = nextShift.punchOpensAt
          ? 'Chưa đến giờ chấm công · Mở chấm từ ' + fmtTimeVn(nextShift.punchOpensAt) + ' ngày ' + fmtShortDayMonthVn(nextShift.punchOpensAt)
          : 'Chưa đến giờ chấm công.';
        box.appendChild(hint);

        return box;
      }

      function setView(view) {
        $('view-loading').classList.toggle('hidden', view !== 'loading');
        $('view-login').classList.toggle('hidden', view !== 'login');
        $('view-app').classList.toggle('hidden', view !== 'app');
      }

      function setTab(tab) {
        activeTab = tab;
        $('tab-checkin').classList.toggle('hidden', tab !== 'checkin');
        $('tab-schedule').classList.toggle('hidden', tab !== 'schedule');
        $('nav-checkin').classList.toggle('active', tab === 'checkin');
        $('nav-schedule').classList.toggle('active', tab === 'schedule');
        if (tab === 'checkin') void loadAttendance();
        else void loadSchedule();
      }

      function showMsg(el, kind, text) {
        el.className = 'banner ' + (kind === 'ok' ? 'banner-ok' : kind === 'warn' ? 'banner-warn' : 'banner-err');
        el.textContent = text;
        el.classList.remove('hidden');
      }

      async function api(url, opts) {
        const res = await fetch(url, {
          credentials: 'same-origin',
          ...opts,
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
      }

      function renderAttendance() {
        const container = $('checkin-body');
        container.textContent = '';
        if (!currentAttendance) return;

        const { shop, activeShift, completedTodayShifts, nextShift } = currentAttendance;
        const completedList = completedTodayShifts || [];
        $('shop-title').textContent = shop.name + ' (Bán kính ' + shop.radiusMeters + 'm)';

        if (activeShift) {
          const box = document.createElement('div');
          box.className = 'shift-item';

          const eyebrow = document.createElement('div');
          eyebrow.className = 'eyebrow';
          eyebrow.style.marginBottom = '6px';
          eyebrow.textContent = activeShift.status === 'in_progress' ? 'Ca đang làm' : 'Ca đang mở chấm công';
          box.appendChild(eyebrow);

          const title = document.createElement('div');
          title.style.fontWeight = '800';
          title.style.fontSize = '15px';
          title.textContent = fmtShiftHeader(activeShift);
          box.appendChild(title);

          if (activeShift.note) {
            const noteEl = document.createElement('div');
            noteEl.className = 'muted';
            noteEl.style.marginTop = '4px';
            noteEl.textContent = activeShift.note;
            box.appendChild(noteEl);
          }

          const stEl = document.createElement('div');
          stEl.style.marginTop = '8px';
          const pill = document.createElement('span');
          pill.className = 'pill';
          pill.textContent = activeShift.status === 'in_progress' ? 'Đang làm ca (đã Check-in)' : 'Chưa chấm công';
          stEl.appendChild(pill);
          box.appendChild(stEl);

          const evIn = (activeShift.events || []).find((e) => e.event === 'check_in');
          if (evIn) {
            const log = document.createElement('div');
            log.className = 'banner banner-ok';
            log.textContent =
              'Giờ vào: ' + fmtTimeSecVn(evIn.occurredAt) + ' · ' + fmtShortDayMonthVn(evIn.occurredAt) + ' (cách tiệm ' + evIn.distanceMeters + 'm)';
            box.appendChild(log);
          }

          container.appendChild(box);

          const nextEv = activeShift.status === 'in_progress' ? 'check_out' : 'check_in';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-primary';
          btn.disabled = busyPunch;
          btn.textContent = busyPunch
            ? 'Đang lấy vị trí GPS và gửi máy chủ...'
            : nextEv === 'check_in'
              ? 'Bấm Check-in bằng GPS'
              : 'Bấm Check-out bằng GPS';
          btn.onclick = () => void submitPunch(activeShift.id, nextEv);
          container.appendChild(btn);

          for (const doneShift of completedList) {
            container.appendChild(buildCompletedShiftBox(doneShift, 'Đã hoàn thành ca hôm nay'));
          }
        } else if (completedList.length > 0) {
          for (const doneShift of completedList) {
            container.appendChild(buildCompletedShiftBox(doneShift, 'Đã hoàn thành ca hôm nay'));
          }
        } else {
          const emptyBox = document.createElement('div');
          emptyBox.className = 'shift-item';
          emptyBox.style.background = '#f7f9f7';
          const title = document.createElement('div');
          title.style.fontWeight = '700';
          title.style.fontSize = '14px';
          title.textContent = 'Hôm nay không có ca làm việc';
          emptyBox.appendChild(title);
          const sub = document.createElement('div');
          sub.className = 'muted';
          sub.style.marginTop = '4px';
          sub.textContent = nextShift
            ? 'Ca tiếp theo được hiển thị ở thẻ bên dưới.'
            : 'Hiện chưa có ca nào được xếp.';
          emptyBox.appendChild(sub);
          container.appendChild(emptyBox);
        }

        if (nextShift) {
          container.appendChild(buildNextShiftCard(nextShift));
        }
      }

      async function loadAttendance() {
        const res = await api('/api/attendance/current');
        if (res.status === 401 || res.status === 403) {
          setView('login');
          return;
        }
        if (res.ok) {
          currentAttendance = res.data;
          renderAttendance();
        }
      }

      async function loadSchedule() {
        const res = await api('/api/schedule');
        if (res.status === 401 || res.status === 403) {
          setView('login');
          return;
        }
        if (!res.ok) return;
        const list = $('schedule-list');
        list.textContent = '';
        const shifts = res.data.shifts || [];
        if (shifts.length === 0) {
          const p = document.createElement('p');
          p.className = 'muted';
          p.textContent = 'Chưa có ca thử nào được xếp.';
          list.appendChild(p);
          return;
        }
        for (const s of shifts) {
          const row = document.createElement('div');
          row.className = 'shift-item';
          const top = document.createElement('div');
          top.style.fontWeight = '800';
          top.style.fontSize = '14px';
          top.textContent = fmtDateVn(s.starts_at) + ' · ' + fmtTimeVn(s.starts_at) + ' → ' + fmtTimeVn(s.ends_at);
          row.appendChild(top);

          const sub = document.createElement('div');
          sub.className = 'muted';
          sub.style.marginTop = '4px';
          const label = s.status === 'completed' ? 'Đã hoàn thành' : s.status === 'in_progress' ? 'Đang trong ca' : 'Đã xếp lịch';
          sub.textContent = label + (s.note ? ' · ' + s.note : '');
          row.appendChild(sub);

          if (s.events && s.events.length > 0) {
            const evLine = document.createElement('div');
            evLine.className = 'muted';
            evLine.style.marginTop = '6px';
            evLine.style.color = '#14532d';
            evLine.style.fontWeight = '700';
            evLine.textContent = s.events
              .map((ev) => (ev.event === 'check_in' ? 'Check-in: ' : 'Check-out: ') + fmtTimeVn(ev.occurredAt) + ' (' + ev.distanceMeters + 'm)')
              .join(' · ');
            row.appendChild(evLine);
          }
          list.appendChild(row);
        }
      }

      async function submitPunch(shiftId, event) {
        const msgEl = $('punch-msg');
        msgEl.classList.add('hidden');
        if (!navigator.geolocation) {
          showMsg(msgEl, 'err', 'Trình duyệt không hỗ trợ định vị GPS.');
          return;
        }
        busyPunch = true;
        renderAttendance();

        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const idempotencyKey =
                (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2));
              const res = await api('/api/attendance/punch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  shiftId,
                  event,
                  lat: pos.coords.latitude,
                  lng: pos.coords.longitude,
                  accuracy: pos.coords.accuracy,
                  idempotencyKey,
                }),
              });
              if (!res.ok) {
                if (res.data.error === 'OUTSIDE_GEOFENCE') {
                  showMsg(msgEl, 'err', 'Ngoài phạm vi tiệm (' + res.data.distanceMeters + 'm / cho phép ' + res.data.radiusMeters + 'm). Không lưu công.');
                } else if (res.data.error === 'LOW_GPS_ACCURACY') {
                  showMsg(msgEl, 'err', 'Sai số GPS quá lớn (' + res.data.accuracyMeters + 'm > ' + res.data.maxAccuracyMeters + 'm). Hãy bật Vị trí chính xác và thử lại.');
                } else if (res.data.error === 'OUTSIDE_SHIFT_PUNCH_WINDOW') {
                  showMsg(msgEl, 'err', 'Chưa tới khung giờ mở chấm cho ca này.');
                } else {
                  showMsg(msgEl, 'err', 'Không ghi nhận được lượt chấm (' + (res.data.error || res.status) + ').');
                }
              } else {
                showMsg(
                  msgEl,
                  'ok',
                  (event === 'check_in' ? 'Check-in GPS thành công' : 'Check-out GPS thành công') +
                    ' lúc ' + fmtVn(res.data.event.occurredAt) + ' (cách tiệm ' + res.data.event.distanceMeters + 'm).',
                );
                await loadAttendance();
              }
            } finally {
              busyPunch = false;
              renderAttendance();
            }
          },
          (err) => {
            busyPunch = false;
            renderAttendance();
            showMsg(msgEl, 'err', 'Không lấy được vị trí GPS (' + err.message + '). Vui lòng bật Quyền vị trí chính xác cho Safari.');
          },
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
        );
      }

      $('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = $('login-err');
        errEl.classList.add('hidden');
        $('login-btn').disabled = true;
        try {
          const employeeCode = $('emp-code').value.trim().toUpperCase();
          const password = $('emp-pass').value;
          const res = await api('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ employeeCode, password }),
          });
          if (!res.ok) {
            if (res.status === 429) {
              showMsg(errEl, 'err', 'Quá nhiều lần thử sai. Vui lòng thử lại sau ít phút.');
            } else if (res.status === 403) {
              showMsg(errEl, 'err', 'Tài khoản thử đã bị khóa hoặc không phải tài khoản nhân viên pilot.');
            } else {
              showMsg(errEl, 'err', 'Sai mã nhân viên hoặc mật khẩu thử.');
            }
            return;
          }
          $('emp-pass').value = '';
          $('user-name').textContent = res.data.user.fullName;
          $('user-code').textContent = res.data.user.employeeCode;
          setView('app');
          setTab('checkin');
        } finally {
          $('login-btn').disabled = false;
        }
      });

      $('logout-btn').addEventListener('click', async () => {
        await api('/api/logout', { method: 'POST' });
        currentAttendance = null;
        setView('login');
      });

      $('nav-checkin').addEventListener('click', () => setTab('checkin'));
      $('nav-schedule').addEventListener('click', () => setTab('schedule'));

      async function boot() {
        const res = await api('/api/me');
        if (res.ok && res.data?.user) {
          $('user-name').textContent = res.data.user.fullName;
          $('user-code').textContent = res.data.user.employeeCode;
          setView('app');
          setTab(activeTab);
        } else {
          setView('login');
        }
      }
      void boot();
    })();
  </script>
</body>
</html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (FORBIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'))) {
      return jsonResponse({ error: 'FORBIDDEN_EMPLOYEE_PILOT_ONLY' }, 403);
    }

    if (pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      return htmlResponse(renderHtmlApp(), 200);
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      return handleLogin(req, env);
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      return handleLogout(req, env);
    }

    if (pathname.startsWith('/api/')) {
      const auth = await getAuthenticatedEmployee(req, env);
      if (!auth) {
        return jsonResponse({ error: 'UNAUTHORIZED' }, 401);
      }

      if (pathname === '/api/me' && req.method === 'GET') {
        return jsonResponse({ user: auth.user });
      }
      if (pathname === '/api/schedule' && req.method === 'GET') {
        return handleSchedule(auth, env);
      }
      if (pathname === '/api/attendance/current' && req.method === 'GET') {
        return handleCurrentAttendance(auth, env);
      }
      if (pathname === '/api/attendance/punch' && req.method === 'POST') {
        return handlePunch(auth, req, env);
      }

      return jsonResponse({ error: 'NOT_FOUND' }, 404);
    }

    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS },
    });
  },
};
