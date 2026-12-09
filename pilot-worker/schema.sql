-- Isolated D1 schema for MEEHOA TIME employee pilot link
-- Strictly employee-only: zero manager/owner accounts, zero payroll, zero external DB bindings.

CREATE TABLE IF NOT EXISTS pilot_shop_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  shop_name TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  radius_meters INTEGER NOT NULL CHECK (radius_meters > 0),
  max_accuracy_meters INTEGER NOT NULL CHECK (max_accuracy_meters > 0),
  grace_minutes INTEGER NOT NULL CHECK (grace_minutes >= 0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh'
);

CREATE TABLE IF NOT EXISTS pilot_users (
  id TEXT PRIMARY KEY,
  employee_code TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role = 'employee'),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  locked_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pilot_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES pilot_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pilot_login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  employee_code TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pilot_shifts (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES pilot_users(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed')),
  regular_minutes INTEGER NOT NULL DEFAULT 0,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  extra_after_shift_minutes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pilot_attendance_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES pilot_users(id) ON DELETE CASCADE,
  shift_id TEXT NOT NULL REFERENCES pilot_shifts(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('check_in', 'check_out')),
  occurred_at TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  accuracy_meters REAL NOT NULL,
  distance_meters REAL NOT NULL,
  within_geofence INTEGER NOT NULL CHECK (within_geofence = 1),
  idempotency_key TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (shift_id, event)
);

CREATE INDEX IF NOT EXISTS idx_pilot_sessions_user ON pilot_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_pilot_attempts_ip_code_time ON pilot_login_attempts(ip_hash, employee_code, attempted_at);
CREATE INDEX IF NOT EXISTS idx_pilot_attempts_ip_time ON pilot_login_attempts(ip_hash, attempted_at);
CREATE INDEX IF NOT EXISTS idx_pilot_shifts_emp_start ON pilot_shifts(employee_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_pilot_events_shift ON pilot_attendance_events(shift_id, occurred_at);
