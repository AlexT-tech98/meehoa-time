-- MEEHOA TIME — Recovery & Production Readiness Consolidated Migration
-- Idempotent migration unifying PR #1 security/locking with PR #2 payroll/review
-- and fixing timezone, overnight shift, incomplete-punch resolution, and geofence accuracy.

-- -----------------------------------------------------------------------------
-- 1. Private helper schema & RLS helper functions
-- -----------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.current_org()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.organization_id
  from public.profiles p
  where p.id = (select auth.uid())
    and p.active = true
  limit 1
$$;

create or replace function private.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.role in ('owner'::public.app_role, 'admin'::public.app_role)
    from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
    limit 1
  ), false)
$$;

create or replace function private.org_timezone(p_org_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select o.timezone from public.organizations o where o.id = p_org_id), 'Asia/Ho_Chi_Minh')
$$;

create or replace function private.is_shift_in_locked_period(p_org_id uuid, p_starts_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.payroll_periods pp
    where pp.organization_id = p_org_id
      and pp.status in ('locked', 'paid')
      and (p_starts_at at time zone private.org_timezone(p_org_id))::date
          between pp.starts_on and pp.ends_on
  )
$$;

revoke execute on function private.current_org() from public, anon;
revoke execute on function private.is_manager() from public, anon;
revoke execute on function private.org_timezone(uuid) from public, anon;
revoke execute on function private.is_shift_in_locked_period(uuid, timestamptz) from public, anon;
grant execute on function private.current_org() to authenticated;
grant execute on function private.is_manager() to authenticated;
grant execute on function private.org_timezone(uuid) to authenticated;
grant execute on function private.is_shift_in_locked_period(uuid, timestamptz) to authenticated;

-- Remove direct browser callable access to public legacy helpers if present
do $$ begin
  revoke execute on function public.current_org() from public, anon, authenticated;
  revoke execute on function public.is_manager() from public, anon, authenticated;
exception when undefined_function then null;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Schema additions & performance indexes
-- -----------------------------------------------------------------------------

alter table public.shifts
  add column if not exists is_holiday boolean not null default false;

alter table public.payroll_lines
  add column if not exists overtime_amount numeric(14,2) not null default 0,
  add column if not exists holiday_minutes integer not null default 0,
  add column if not exists holiday_amount numeric(14,2) not null default 0;

create index if not exists attendance_events_shift_event_time_idx
  on public.attendance_events(shift_id, event, occurred_at desc);

create index if not exists attendance_events_employee_time_idx
  on public.attendance_events(employee_id, occurred_at desc);

create index if not exists overtime_requests_shift_status_idx
  on public.overtime_requests(shift_id, status);

create index if not exists explanations_exception_idx
  on public.explanations(exception_id, status);

-- -----------------------------------------------------------------------------
-- 3. Strict Row-Level Security (employee isolation + manager org scope)
-- -----------------------------------------------------------------------------

drop policy if exists org_read on public.organizations;
create policy org_read on public.organizations
  for select to authenticated
  using (id = private.current_org());

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists profiles_manage on public.profiles;
create policy profiles_manage on public.profiles
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists locations_read on public.locations;
create policy locations_read on public.locations
  for select to authenticated
  using (organization_id = private.current_org() and active = true);

drop policy if exists locations_manage on public.locations;
create policy locations_manage on public.locations
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings
  for select to authenticated
  using (organization_id = private.current_org());

drop policy if exists settings_manage on public.settings;
create policy settings_manage on public.settings
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists templates_read on public.shift_templates;
create policy templates_read on public.shift_templates
  for select to authenticated
  using (organization_id = private.current_org());

drop policy if exists templates_manage on public.shift_templates;
create policy templates_manage on public.shift_templates
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists shifts_read on public.shifts;
create policy shifts_read on public.shifts
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists shifts_manage on public.shifts;
create policy shifts_manage on public.shifts
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

-- Attendance events: strictly append-only via capture_attendance() RPC
drop policy if exists events_read on public.attendance_events;
create policy events_read on public.attendance_events
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists events_insert on public.attendance_events;
revoke insert, update, delete on table public.attendance_events from anon, authenticated;

drop policy if exists exceptions_read on public.attendance_exceptions;
create policy exceptions_read on public.attendance_exceptions
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists exceptions_manage on public.attendance_exceptions;
create policy exceptions_manage on public.attendance_exceptions
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists explanations_read on public.explanations;
create policy explanations_read on public.explanations
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists explanations_insert on public.explanations;
create policy explanations_insert on public.explanations
  for insert to authenticated
  with check (
    organization_id = private.current_org()
    and employee_id = (select auth.uid())
    and exists (
      select 1
      from public.attendance_exceptions e
      where e.id = exception_id
        and e.organization_id = private.current_org()
        and e.employee_id = (select auth.uid())
    )
  );

drop policy if exists explanations_review on public.explanations;
create policy explanations_review on public.explanations
  for update to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists ot_read on public.overtime_requests;
create policy ot_read on public.overtime_requests
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists ot_insert on public.overtime_requests;
create policy ot_insert on public.overtime_requests
  for insert to authenticated
  with check (
    organization_id = private.current_org()
    and employee_id = (select auth.uid())
    and exists (
      select 1
      from public.shifts s
      where s.id = shift_id
        and s.organization_id = private.current_org()
        and s.employee_id = (select auth.uid())
    )
  );

drop policy if exists ot_review on public.overtime_requests;
create policy ot_review on public.overtime_requests
  for update to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

-- Employees may view period metadata so their own line can display period dates
drop policy if exists payroll_period_read on public.payroll_periods;
create policy payroll_period_read on public.payroll_periods
  for select to authenticated
  using (organization_id = private.current_org());

drop policy if exists payroll_period_manage on public.payroll_periods;
create policy payroll_period_manage on public.payroll_periods
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists payroll_line_read on public.payroll_lines;
create policy payroll_line_read on public.payroll_lines
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists payroll_line_manage on public.payroll_lines;
create policy payroll_line_manage on public.payroll_lines
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists adjustment_read on public.payroll_adjustments;
create policy adjustment_read on public.payroll_adjustments
  for select to authenticated
  using (
    exists (
      select 1 from public.payroll_lines l
      where l.id = payroll_line_id
        and l.organization_id = private.current_org()
        and (l.employee_id = (select auth.uid()) or private.is_manager())
    )
  );

drop policy if exists adjustment_manage on public.payroll_adjustments;
create policy adjustment_manage on public.payroll_adjustments
  for all to authenticated
  using (
    private.is_manager()
    and exists (
      select 1 from public.payroll_lines l
      where l.id = payroll_line_id
        and l.organization_id = private.current_org()
    )
  )
  with check (
    private.is_manager()
    and exists (
      select 1 from public.payroll_lines l
      where l.id = payroll_line_id
        and l.organization_id = private.current_org()
    )
  );

drop policy if exists wage_histories_read on public.wage_histories;
create policy wage_histories_read on public.wage_histories
  for select to authenticated
  using (
    organization_id = private.current_org()
    and (employee_id = (select auth.uid()) or private.is_manager())
  );

drop policy if exists wage_histories_manage on public.wage_histories;
create policy wage_histories_manage on public.wage_histories
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs
  for select to authenticated
  using (organization_id = private.current_org() and private.is_manager());

drop policy if exists outbox_manage on public.notification_outbox;
create policy outbox_manage on public.notification_outbox
  for all to authenticated
  using (organization_id = private.current_org() and private.is_manager())
  with check (organization_id = private.current_org() and private.is_manager());

-- -----------------------------------------------------------------------------
-- 4. Immutability triggers: punched shifts & locked payroll periods/lines
-- -----------------------------------------------------------------------------

create or replace function private.protect_punched_shift()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_has_attendance boolean;
begin
  if private.is_shift_in_locked_period(old.organization_id, old.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  select exists(
    select 1
    from public.attendance_events a
    where a.shift_id = old.id
  ) into v_has_attendance;

  if not v_has_attendance then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'PUNCHED_SHIFT_IMMUTABLE';
  end if;

  if new.organization_id is distinct from old.organization_id
     or new.employee_id is distinct from old.employee_id
     or new.location_id is distinct from old.location_id
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.break_minutes is distinct from old.break_minutes then
    raise exception 'PUNCHED_SHIFT_SCHEDULE_IMMUTABLE';
  end if;

  return new;
end;
$$;

revoke execute on function private.protect_punched_shift() from public, anon;
grant execute on function private.protect_punched_shift() to authenticated;

drop trigger if exists protect_punched_shift on public.shifts;
create trigger protect_punched_shift
before update or delete on public.shifts
for each row execute function private.protect_punched_shift();

create or replace function private.protect_locked_period_shift_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_shift_in_locked_period(new.organization_id, new.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;
  return new;
end;
$$;

revoke execute on function private.protect_locked_period_shift_insert() from public, anon;
grant execute on function private.protect_locked_period_shift_insert() to authenticated;

drop trigger if exists protect_locked_period_shift_insert on public.shifts;
create trigger protect_locked_period_shift_insert
before insert on public.shifts
for each row execute function private.protect_locked_period_shift_insert();

create or replace function private.prevent_locked_payroll_line_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.is_locked then
    raise exception 'PAYROLL_LINE_LOCKED';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke execute on function private.prevent_locked_payroll_line_change() from public, anon;
grant execute on function private.prevent_locked_payroll_line_change() to authenticated;

drop trigger if exists payroll_lines_locked_guard on public.payroll_lines;
create trigger payroll_lines_locked_guard
before update or delete on public.payroll_lines
for each row execute function private.prevent_locked_payroll_line_change();

create or replace function private.prevent_locked_payroll_period_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status in ('locked', 'paid') then
    if tg_op = 'DELETE' then
      raise exception 'PAYROLL_PERIOD_LOCKED';
    end if;
    if new.status not in ('locked', 'paid')
       or new.starts_on is distinct from old.starts_on
       or new.ends_on is distinct from old.ends_on
       or new.organization_id is distinct from old.organization_id then
      raise exception 'PAYROLL_PERIOD_LOCKED';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke execute on function private.prevent_locked_payroll_period_change() from public, anon;
grant execute on function private.prevent_locked_payroll_period_change() to authenticated;

drop trigger if exists payroll_periods_locked_guard on public.payroll_periods;
create trigger payroll_periods_locked_guard
before update or delete on public.payroll_periods
for each row execute function private.prevent_locked_payroll_period_change();

create or replace function private.prevent_locked_adjustment_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_line_id uuid;
  v_locked boolean;
begin
  v_line_id := case when tg_op = 'DELETE' then old.payroll_line_id else new.payroll_line_id end;
  select l.is_locked into v_locked from public.payroll_lines l where l.id = v_line_id;
  if coalesce(v_locked, false) then
    raise exception 'PAYROLL_LINE_LOCKED';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke execute on function private.prevent_locked_adjustment_change() from public, anon;
grant execute on function private.prevent_locked_adjustment_change() to authenticated;

drop trigger if exists payroll_adjustments_locked_guard on public.payroll_adjustments;
create trigger payroll_adjustments_locked_guard
before insert or update or delete on public.payroll_adjustments
for each row execute function private.prevent_locked_adjustment_change();

-- -----------------------------------------------------------------------------
-- 5. Server-authoritative attendance capture (FOR UPDATE, idempotent, geofence)
-- -----------------------------------------------------------------------------

-- Remove legacy 6-arg overload from 202609160002_functions.sql so clients cannot bypass geofence/lock guards
drop function if exists public.capture_attendance(
  uuid, public.event_type, double precision, double precision, double precision, text
);

create or replace function public.capture_attendance(
  p_shift_id uuid,
  p_event public.event_type,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision,
  p_idempotency_key text,
  p_client_time timestamptz default null,
  p_user_agent text default null,
  p_note text default null
)
returns public.attendance_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_shift public.shifts%rowtype;
  v_location public.locations%rowtype;
  v_settings public.settings%rowtype;
  v_event public.attendance_events%rowtype;
  v_last_event public.attendance_events%rowtype;
  v_check_in public.attendance_events%rowtype;
  v_distance double precision;
  v_within_geofence boolean;
  v_late_minutes integer := 0;
  v_early_minutes integer := 0;
  v_regular_minutes integer := 0;
  v_grace integer := 5;
  v_effective_start timestamptz;
  v_effective_end timestamptz;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select * into v_profile
  from public.profiles p
  where p.id = v_uid and p.active = true;
  if not found then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;

  -- Exact idempotency retry returns the original committed event
  if nullif(p_idempotency_key, '') is not null then
    select * into v_event
    from public.attendance_events a
    where a.idempotency_key = p_idempotency_key
      and a.employee_id = v_uid
    limit 1;
    if found then
      return v_event;
    end if;
  end if;

  select * into v_shift
  from public.shifts s
  where s.id = p_shift_id
    and s.employee_id = v_uid
    and s.organization_id = v_profile.organization_id
  for update;

  if not found or v_shift.status = 'cancelled'::public.shift_status then
    raise exception 'SHIFT_NOT_FOUND_OR_ACCESS_DENIED';
  end if;

  if private.is_shift_in_locked_period(v_shift.organization_id, v_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  if v_now < v_shift.starts_at - interval '2 hours'
     or v_now > v_shift.ends_at + interval '6 hours' then
    raise exception 'SHIFT_OUTSIDE_ALLOWED_WINDOW';
  end if;

  select * into v_settings
  from public.settings s
  where s.organization_id = v_shift.organization_id;
  if not found then
    raise exception 'SETTINGS_NOT_FOUND';
  end if;

  if v_shift.location_id is null then
    raise exception 'SHIFT_LOCATION_MISSING';
  end if;

  select * into v_location
  from public.locations l
  where l.id = v_shift.location_id
    and l.organization_id = v_shift.organization_id
    and l.active = true;
  if not found then
    raise exception 'LOCATION_NOT_FOUND';
  end if;

  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'GPS_REQUIRED';
  end if;

  if p_accuracy is null or p_accuracy <= 0
     or p_accuracy > coalesce(v_settings.max_gps_accuracy_meters, 150) then
    raise exception 'GPS_ACCURACY_TOO_LOW';
  end if;

  v_distance := 6371000 * 2 * asin(
    least(1.0, sqrt(
      power(sin(radians(p_lat - v_location.latitude) / 2), 2) +
      cos(radians(v_location.latitude)) * cos(radians(p_lat)) *
      power(sin(radians(p_lng - v_location.longitude) / 2), 2)
    ))
  );
  v_within_geofence := v_distance <= coalesce(v_location.radius_meters, 120);

  if coalesce(v_settings.require_geofence, true) and not v_within_geofence then
    raise exception 'OUTSIDE_GEOFENCE';
  end if;

  select * into v_last_event
  from public.attendance_events a
  where a.shift_id = v_shift.id
    and a.employee_id = v_uid
  order by a.occurred_at desc
  limit 1;

  if p_event = 'check_in'::public.event_type then
    if found and v_last_event.event = 'check_in'::public.event_type then
      if v_now - v_last_event.occurred_at <= interval '30 seconds' then
        return v_last_event;
      end if;
      raise exception 'ALREADY_CHECKED_IN';
    end if;
    if found and v_last_event.event = 'check_out'::public.event_type then
      raise exception 'SHIFT_ALREADY_COMPLETED';
    end if;
  else
    if not found then
      raise exception 'CHECK_IN_REQUIRED';
    end if;
    if v_last_event.event = 'check_out'::public.event_type then
      if v_now - v_last_event.occurred_at <= interval '30 seconds' then
        return v_last_event;
      end if;
      raise exception 'ALREADY_CHECKED_OUT';
    end if;
  end if;

  insert into public.attendance_events (
    organization_id, employee_id, shift_id, event, occurred_at,
    client_occurred_at, latitude, longitude, accuracy_meters,
    distance_meters, within_geofence, device_id, idempotency_key,
    user_agent, exception_note
  ) values (
    v_shift.organization_id, v_uid, v_shift.id, p_event, v_now,
    p_client_time, p_lat, p_lng, p_accuracy, v_distance, v_within_geofence, null,
    coalesce(nullif(p_idempotency_key, ''), gen_random_uuid()::text),
    p_user_agent, p_note
  ) returning * into v_event;

  v_grace := coalesce(v_settings.grace_minutes, 5);

  if p_event = 'check_in'::public.event_type then
    v_late_minutes := greatest(0, floor(extract(epoch from (v_now - v_shift.starts_at)) / 60)::integer);

    if v_late_minutes > v_grace then
      insert into public.attendance_exceptions (
        organization_id, employee_id, shift_id, kind, status, minutes
      ) values (
        v_shift.organization_id, v_uid, v_shift.id,
        'late'::public.exception_type, 'open'::public.approval_status, v_late_minutes
      )
      on conflict (shift_id, kind) do update
      set minutes = excluded.minutes,
          status = 'open'::public.approval_status,
          resolved_at = null;
    end if;

    update public.shifts
    set status = 'in_progress'::public.shift_status,
        payable_start = case
          when v_late_minutes <= v_grace then starts_at
          else greatest(v_now, starts_at)
        end,
        updated_at = v_now
    where id = v_shift.id;
  else
    select * into v_check_in
    from public.attendance_events a
    where a.shift_id = v_shift.id
      and a.employee_id = v_uid
      and a.event = 'check_in'::public.event_type
    order by a.occurred_at asc
    limit 1;

    if not found then
      raise exception 'CHECK_IN_REQUIRED';
    end if;

    v_late_minutes := greatest(0, floor(extract(epoch from (v_check_in.occurred_at - v_shift.starts_at)) / 60)::integer);
    v_early_minutes := greatest(0, floor(extract(epoch from (v_shift.ends_at - v_now)) / 60)::integer);

    -- Up to 5m late still counts full scheduled shift if remaining shift conditions are met (no early leave)
    if v_late_minutes <= v_grace and v_early_minutes = 0 then
      v_effective_start := v_shift.starts_at;
    else
      v_effective_start := greatest(v_check_in.occurred_at, v_shift.starts_at);
    end if;
    v_effective_end := least(v_now, v_shift.ends_at);

    v_regular_minutes := greatest(
      0,
      floor(extract(epoch from (v_effective_end - v_effective_start)) / 60)::integer - coalesce(v_shift.break_minutes, 0)
    );

    if v_early_minutes > v_grace then
      insert into public.attendance_exceptions (
        organization_id, employee_id, shift_id, kind, status, minutes
      ) values (
        v_shift.organization_id, v_uid, v_shift.id,
        'early_leave'::public.exception_type, 'open'::public.approval_status, v_early_minutes
      )
      on conflict (shift_id, kind) do update
      set minutes = excluded.minutes,
          status = 'open'::public.approval_status,
          resolved_at = null;
    end if;

    -- Preserve raw check-out in attendance_events without rounding or auto-adding out-of-shift time.
    -- Extra minutes after scheduled ends_at require explicit employee OT request + manager approval.
    update public.shifts
    set status = 'completed'::public.shift_status,
        payable_start = v_effective_start,
        payable_end = v_effective_end,
        regular_minutes = v_regular_minutes,
        overtime_minutes = 0,
        pending_minutes = 0,
        updated_at = v_now
    where id = v_shift.id;
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    v_shift.organization_id, v_uid, p_event::text,
    'attendance_event', v_event.id::text, to_jsonb(v_event)
  );

  return v_event;
end;
$$;

revoke execute on function public.capture_attendance(
  uuid, public.event_type, double precision, double precision, double precision,
  text, timestamptz, text, text
) from public, anon;
grant execute on function public.capture_attendance(
  uuid, public.event_type, double precision, double precision, double precision,
  text, timestamptz, text, text
) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Employee explicit OT request & Manager approvals: OT, Explanations, Exceptions
-- -----------------------------------------------------------------------------

create or replace function public.submit_overtime_request(
  p_shift_id uuid,
  p_requested_minutes integer,
  p_reason text default null
)
returns public.overtime_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_shift public.shifts%rowtype;
  v_check_in public.attendance_events%rowtype;
  v_check_out public.attendance_events%rowtype;
  v_extra_minutes integer := 0;
  v_existing uuid;
  v_result public.overtime_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select * into v_profile
  from public.profiles p
  where p.id = v_uid and p.active = true;
  if not found then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;

  select * into v_shift
  from public.shifts s
  where s.id = p_shift_id
    and s.employee_id = v_uid
    and s.organization_id = v_profile.organization_id
  for update;
  if not found or v_shift.status = 'cancelled'::public.shift_status then
    raise exception 'SHIFT_NOT_FOUND_OR_ACCESS_DENIED';
  end if;

  if private.is_shift_in_locked_period(v_shift.organization_id, v_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  select * into v_check_in
  from public.attendance_events a
  where a.shift_id = v_shift.id
    and a.employee_id = v_uid
    and a.event = 'check_in'::public.event_type
  order by a.occurred_at asc
  limit 1;

  select * into v_check_out
  from public.attendance_events a
  where a.shift_id = v_shift.id
    and a.employee_id = v_uid
    and a.event = 'check_out'::public.event_type
  order by a.occurred_at desc
  limit 1;

  if v_check_in.id is null or v_check_out.id is null then
    raise exception 'SHIFT_NOT_COMPLETED';
  end if;

  v_extra_minutes := greatest(0, floor(extract(epoch from (v_check_out.occurred_at - v_shift.ends_at)) / 60)::integer);
  if v_extra_minutes <= 0 then
    raise exception 'NO_EXTRA_OVERTIME_DETECTED';
  end if;

  if p_requested_minutes is null or p_requested_minutes <= 0 or p_requested_minutes > v_extra_minutes then
    raise exception 'OT_EXCEEDS_ACTUAL_EXTRA_MINUTES';
  end if;

  select o.id into v_existing
  from public.overtime_requests o
  where o.shift_id = v_shift.id
    and o.employee_id = v_uid
    and o.status in ('open'::public.approval_status, 'submitted'::public.approval_status, 'approved'::public.approval_status)
  limit 1;
  if found then
    raise exception 'OT_REQUEST_ALREADY_EXISTS';
  end if;

  insert into public.overtime_requests (
    organization_id, shift_id, employee_id, requested_minutes, reason, status
  ) values (
    v_shift.organization_id, v_shift.id, v_uid, p_requested_minutes,
    coalesce(nullif(trim(p_reason), ''), 'Yêu cầu tăng ca sau ca'),
    'submitted'::public.approval_status
  )
  returning * into v_result;

  update public.shifts
  set pending_minutes = p_requested_minutes,
      updated_at = now()
  where id = v_shift.id;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, after_data, metadata
  ) values (
    v_shift.organization_id, v_uid, 'submit_overtime_request',
    'overtime_requests', v_result.id::text, to_jsonb(v_result),
    jsonb_build_object('shift_id', v_shift.id, 'actual_extra_minutes', v_extra_minutes)
  );

  return v_result;
end;
$$;

revoke execute on function public.submit_overtime_request(uuid, integer, text) from public, anon;
grant execute on function public.submit_overtime_request(uuid, integer, text) to authenticated;

create or replace function public.review_overtime(
  p_ot_id uuid,
  p_decision text,
  p_approved_minutes integer default null,
  p_note text default null
)
returns public.overtime_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_ot public.overtime_requests%rowtype;
  v_shift public.shifts%rowtype;
  v_result public.overtime_requests%rowtype;
  v_minutes integer;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_ot
  from public.overtime_requests o
  where o.id = p_ot_id and o.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'OVERTIME_REQUEST_NOT_FOUND';
  end if;

  select * into v_shift
  from public.shifts s
  where s.id = v_ot.shift_id and s.organization_id = private.current_org()
  for update;
  if found and private.is_shift_in_locked_period(v_shift.organization_id, v_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  v_minutes := case
    when p_decision = 'approved'
      then greatest(0, least(coalesce(p_approved_minutes, v_ot.requested_minutes), v_ot.requested_minutes))
    else 0
  end;

  update public.overtime_requests
  set status = p_decision::public.approval_status,
      approved_minutes = v_minutes,
      reviewed_by = v_uid,
      reviewed_at = now()
  where id = v_ot.id
  returning * into v_result;

  update public.shifts
  set overtime_minutes = v_minutes,
      pending_minutes = 0,
      updated_at = now()
  where id = v_ot.shift_id;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now()
  where shift_id = v_ot.shift_id
    and kind = 'unscheduled_overtime'::public.exception_type;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, after_data, metadata
  ) values (
    v_ot.organization_id, v_uid, 'review_overtime:' || p_decision,
    'overtime_requests', v_result.id::text, to_jsonb(v_result),
    jsonb_build_object('note', p_note)
  );

  return v_result;
end;
$$;

revoke execute on function public.review_overtime(uuid, text, integer, text) from public, anon;
grant execute on function public.review_overtime(uuid, text, integer, text) to authenticated;

create or replace function public.review_explanation(
  p_explanation_id uuid,
  p_decision text,
  p_payable_start timestamptz default null,
  p_payable_end timestamptz default null,
  p_review_note text default null
)
returns public.explanations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_explanation public.explanations%rowtype;
  v_exception public.attendance_exceptions%rowtype;
  v_shift public.shifts%rowtype;
  v_result public.explanations%rowtype;
  v_payable_start timestamptz;
  v_payable_end timestamptz;
  v_regular integer;
  v_open_ot integer;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_explanation
  from public.explanations e
  where e.id = p_explanation_id and e.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'EXPLANATION_NOT_FOUND';
  end if;

  select * into v_exception
  from public.attendance_exceptions ex
  where ex.id = v_explanation.exception_id and ex.organization_id = private.current_org()
  for update;

  select * into v_shift
  from public.shifts s
  where s.id = v_exception.shift_id and s.organization_id = private.current_org()
  for update;
  if found and private.is_shift_in_locked_period(v_shift.organization_id, v_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  update public.explanations
  set status = p_decision::public.approval_status,
      reviewed_by = v_uid,
      reviewed_at = now(),
      review_note = p_review_note
  where id = p_explanation_id
  returning * into v_result;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now()
  where id = v_explanation.exception_id;

  if v_shift.id is not null then
    select coalesce(sum(o.requested_minutes), 0)::integer
    into v_open_ot
    from public.overtime_requests o
    where o.shift_id = v_shift.id
      and o.status in ('open'::public.approval_status, 'submitted'::public.approval_status);

    if p_decision = 'approved' then
      v_payable_start := greatest(coalesce(p_payable_start, v_explanation.proposed_start, v_shift.payable_start, v_shift.starts_at), v_shift.starts_at);
      v_payable_end := least(coalesce(p_payable_end, v_explanation.proposed_end, v_shift.payable_end, v_shift.ends_at), v_shift.ends_at);
      v_regular := greatest(
        0,
        floor(extract(epoch from (v_payable_end - v_payable_start)) / 60)::integer
        - coalesce(v_shift.break_minutes, 0)
      );

      update public.shifts
      set payable_start = v_payable_start,
          payable_end = v_payable_end,
          regular_minutes = v_regular,
          pending_minutes = v_open_ot,
          status = 'approved'::public.shift_status,
          updated_at = now()
      where id = v_shift.id;
    else
      update public.shifts
      set pending_minutes = v_open_ot,
          updated_at = now()
      where id = v_shift.id;
    end if;
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, after_data, metadata
  ) values (
    v_explanation.organization_id, v_uid, 'review_explanation:' || p_decision,
    'explanations', v_result.id::text, to_jsonb(v_result),
    jsonb_build_object('note', p_review_note, 'shift_id', v_shift.id)
  );

  return v_result;
end;
$$;

revoke execute on function public.review_explanation(uuid, text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.review_explanation(uuid, text, timestamptz, timestamptz, text) to authenticated;

create or replace function public.review_attendance_exception(
  p_exception_id uuid,
  p_decision text,
  p_review_note text default null
)
returns public.attendance_exceptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_exc public.attendance_exceptions%rowtype;
  v_shift public.shifts%rowtype;
  v_result public.attendance_exceptions%rowtype;
  v_check_in timestamptz;
  v_check_out timestamptz;
  v_payable_start timestamptz;
  v_payable_end timestamptz;
  v_regular integer;
  v_open_ot integer;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_exc
  from public.attendance_exceptions e
  where e.id = p_exception_id and e.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'ATTENDANCE_EXCEPTION_NOT_FOUND';
  end if;

  select * into v_shift
  from public.shifts s
  where s.id = v_exc.shift_id and s.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'SHIFT_NOT_FOUND';
  end if;

  if private.is_shift_in_locked_period(v_shift.organization_id, v_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now()
  where id = p_exception_id
  returning * into v_result;

  update public.explanations
  set status = p_decision::public.approval_status,
      reviewed_by = v_uid,
      reviewed_at = now(),
      review_note = coalesce(p_review_note, review_note)
  where exception_id = p_exception_id
    and status in ('open'::public.approval_status, 'submitted'::public.approval_status);

  select coalesce(sum(o.requested_minutes), 0)::integer
  into v_open_ot
  from public.overtime_requests o
  where o.shift_id = v_shift.id
    and o.status in ('open'::public.approval_status, 'submitted'::public.approval_status);

  if p_decision = 'approved' then
    select min(a.occurred_at) filter (where a.event = 'check_in'::public.event_type),
           max(a.occurred_at) filter (where a.event = 'check_out'::public.event_type)
    into v_check_in, v_check_out
    from public.attendance_events a
    where a.shift_id = v_shift.id
      and a.employee_id = v_shift.employee_id;

    if v_exc.kind = 'missing_check_in'::public.exception_type then
      if v_check_out is null then
        raise exception 'CANNOT_APPROVE_WITHOUT_CHECK_OUT';
      end if;
      v_payable_start := v_shift.starts_at;
      v_payable_end := least(v_check_out, v_shift.ends_at);
    elsif v_exc.kind = 'missing_check_out'::public.exception_type then
      if v_check_in is null then
        raise exception 'CANNOT_APPROVE_WITHOUT_CHECK_IN';
      end if;
      v_payable_start := greatest(v_check_in, v_shift.starts_at);
      v_payable_end := v_shift.ends_at;
    elsif v_exc.kind = 'late'::public.exception_type then
      if v_check_out is null then
        raise exception 'CANNOT_APPROVE_LATE_WITHOUT_CHECK_OUT';
      end if;
      v_payable_start := v_shift.starts_at;
      v_payable_end := least(v_check_out, v_shift.ends_at);
    elsif v_exc.kind = 'early_leave'::public.exception_type then
      if v_check_in is null then
        raise exception 'CANNOT_APPROVE_EARLY_LEAVE_WITHOUT_CHECK_IN';
      end if;
      v_payable_start := greatest(v_check_in, v_shift.starts_at);
      v_payable_end := v_shift.ends_at;
    else
      if v_check_in is not null and v_check_out is not null then
        v_payable_start := greatest(v_check_in, v_shift.starts_at);
        v_payable_end := least(v_check_out, v_shift.ends_at);
      else
        v_payable_start := v_shift.payable_start;
        v_payable_end := v_shift.payable_end;
      end if;
    end if;

    if v_payable_start is not null and v_payable_end is not null and v_payable_end >= v_payable_start then
      v_regular := greatest(
        0,
        floor(extract(epoch from (v_payable_end - v_payable_start)) / 60)::integer
        - coalesce(v_shift.break_minutes, 0)
      );

      update public.shifts
      set payable_start = v_payable_start,
          payable_end = v_payable_end,
          regular_minutes = v_regular,
          pending_minutes = v_open_ot,
          status = 'approved'::public.shift_status,
          updated_at = now()
      where id = v_shift.id;
    end if;
  else
    update public.shifts
    set pending_minutes = v_open_ot,
        updated_at = now()
    where id = v_shift.id;
  end if;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, after_data, metadata
  ) values (
    v_exc.organization_id, v_uid, 'review_attendance_exception:' || p_decision,
    'attendance_exceptions', v_result.id::text, to_jsonb(v_result),
    jsonb_build_object('note', p_review_note, 'shift_id', v_exc.shift_id)
  );

  return v_result;
end;
$$;

revoke execute on function public.review_attendance_exception(uuid, text, text) from public, anon;
grant execute on function public.review_attendance_exception(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Payroll refresh & lock pipeline (timezone-safe, separated regular vs OT vs pending)
-- -----------------------------------------------------------------------------

create or replace function public.refresh_payroll_period(p_period_id uuid default null)
returns public.payroll_periods
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_tz text;
  v_today date;
  v_start date;
  v_end date;
  v_period public.payroll_periods%rowtype;
  v_settings public.settings%rowtype;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  v_org := private.current_org();
  v_tz := private.org_timezone(v_org);
  v_today := (now() at time zone v_tz)::date;

  if p_period_id is null then
    v_start := date_trunc('month', v_today)::date;
    v_end := (date_trunc('month', v_today) + interval '1 month - 1 day')::date;

    insert into public.payroll_periods(organization_id, starts_on, ends_on, status)
    values (v_org, v_start, v_end, 'draft')
    on conflict (organization_id, starts_on, ends_on) do nothing;

    select * into v_period
    from public.payroll_periods pp
    where pp.organization_id = v_org
      and pp.starts_on = v_start
      and pp.ends_on = v_end;
  else
    select * into v_period
    from public.payroll_periods pp
    where pp.id = p_period_id and pp.organization_id = v_org;
  end if;

  if not found then
    raise exception 'PAYROLL_PERIOD_NOT_FOUND';
  end if;

  if v_period.status in ('locked', 'paid') then
    return v_period;
  end if;

  select * into v_settings
  from public.settings s
  where s.organization_id = v_org;

  -- Flag ended shifts missing check-in only if not already resolved by an approved/rejected exception
  insert into public.attendance_exceptions(
    organization_id, employee_id, shift_id, kind, status, minutes
  )
  select
    s.organization_id, s.employee_id, s.id,
    'missing_check_in'::public.exception_type,
    'open'::public.approval_status,
    greatest(0, floor(extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer - coalesce(s.break_minutes, 0))
  from public.shifts s
  where s.organization_id = v_org
    and s.status not in ('cancelled'::public.shift_status, 'approved'::public.shift_status)
    and s.ends_at < now()
    and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
    and not exists (
      select 1 from public.attendance_events ae
      where ae.shift_id = s.id and ae.employee_id = s.employee_id and ae.event = 'check_in'::public.event_type
    )
    and not exists (
      select 1 from public.attendance_exceptions ex
      where ex.shift_id = s.id and ex.kind = 'missing_check_in'::public.exception_type
        and ex.status in ('approved'::public.approval_status, 'rejected'::public.approval_status)
    )
  on conflict (shift_id, kind) do nothing;

  -- Flag ended shifts missing check-out only if not already resolved
  insert into public.attendance_exceptions(
    organization_id, employee_id, shift_id, kind, status, minutes
  )
  select
    s.organization_id, s.employee_id, s.id,
    'missing_check_out'::public.exception_type,
    'open'::public.approval_status,
    greatest(0, floor(extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer - coalesce(s.break_minutes, 0))
  from public.shifts s
  where s.organization_id = v_org
    and s.status not in ('cancelled'::public.shift_status, 'approved'::public.shift_status)
    and s.ends_at < now()
    and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
    and exists (
      select 1 from public.attendance_events ae
      where ae.shift_id = s.id and ae.employee_id = s.employee_id and ae.event = 'check_in'::public.event_type
    )
    and not exists (
      select 1 from public.attendance_events ae
      where ae.shift_id = s.id and ae.employee_id = s.employee_id and ae.event = 'check_out'::public.event_type
    )
    and not exists (
      select 1 from public.attendance_exceptions ex
      where ex.shift_id = s.id and ex.kind = 'missing_check_out'::public.exception_type
        and ex.status in ('approved'::public.approval_status, 'rejected'::public.approval_status)
    )
  on conflict (shift_id, kind) do nothing;

  with shift_calc as (
    select
      s.employee_id,
      coalesce(sum(s.regular_minutes), 0)::integer as regular_minutes,
      coalesce(sum(s.overtime_minutes), 0)::integer as overtime_minutes,
      coalesce(sum(case when s.is_holiday then s.regular_minutes else 0 end), 0)::integer as holiday_minutes,
      coalesce(sum(
        case
          when exists (
            select 1 from public.attendance_exceptions ex
            where ex.shift_id = s.id
              and ex.kind in ('missing_check_in'::public.exception_type, 'missing_check_out'::public.exception_type)
              and ex.status in ('open'::public.approval_status, 'submitted'::public.approval_status)
          )
          then greatest(0, floor(extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer - coalesce(s.break_minutes, 0))
          else s.pending_minutes
        end
      ), 0)::integer as pending_minutes
    from public.shifts s
    where s.organization_id = v_org
      and s.status <> 'cancelled'::public.shift_status
      and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
    group by s.employee_id
  ),
  open_flags as (
    select distinct ae.employee_id
    from public.attendance_exceptions ae
    join public.shifts s on s.id = ae.shift_id
    where ae.organization_id = v_org
      and ae.status in ('open'::public.approval_status, 'submitted'::public.approval_status)
      and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
    union
    select distinct o.employee_id
    from public.overtime_requests o
    join public.shifts s on s.id = o.shift_id
    where o.organization_id = v_org
      and o.status in ('open'::public.approval_status, 'submitted'::public.approval_status)
      and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
    union
    select distinct ex.employee_id
    from public.explanations ex
    join public.attendance_exceptions ae on ae.id = ex.exception_id
    join public.shifts s on s.id = ae.shift_id
    where ex.organization_id = v_org
      and ex.status in ('open'::public.approval_status, 'submitted'::public.approval_status)
      and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
  ),
  adj_calc as (
    select
      l.employee_id,
      coalesce(sum(pa.amount), 0)::numeric(14,2) as adjustment_amount
    from public.payroll_lines l
    join public.payroll_adjustments pa on pa.payroll_line_id = l.id
    where l.period_id = v_period.id
    group by l.employee_id
  ),
  staff_calc as (
    select
      p.id as employee_id,
      p.organization_id,
      coalesce(sc.regular_minutes, 0) as regular_minutes,
      coalesce(sc.overtime_minutes, 0) as overtime_minutes,
      coalesce(sc.holiday_minutes, 0) as holiday_minutes,
      coalesce(sc.pending_minutes, 0) as pending_minutes,
      coalesce(ac.adjustment_amount, 0)::numeric(14,2) as adjustment_amount,
      case
        when p.payroll_type = 'hourly'::public.payroll_type then
          round((coalesce(sc.regular_minutes, 0) / 60.0) * p.hourly_rate)
        else
          round(
            least(
              1.0,
              coalesce(sc.regular_minutes, 0)::numeric
              / nullif(v_settings.standard_monthly_days * v_settings.standard_daily_hours * 60, 0)
            ) * p.monthly_salary
          )
      end as regular_amount,
      -- Trial OT calculation pending owner finalization of OT multiplier and odd-minute payment policy
      case
        when p.payroll_type = 'hourly'::public.payroll_type then
          round((coalesce(sc.overtime_minutes, 0) / 60.0) * p.hourly_rate * 1.5)
        else
          round(
            (coalesce(sc.overtime_minutes, 0) / 60.0)
            * coalesce(p.monthly_salary / nullif(v_settings.standard_monthly_days * v_settings.standard_daily_hours, 0), 0)
            * 1.5
          )
      end as overtime_amount,
      0::numeric(14,2) as holiday_amount,
      case
        when p.payroll_type = 'hourly'::public.payroll_type then
          round((coalesce(sc.pending_minutes, 0) / 60.0) * p.hourly_rate)
        else
          round(
            (coalesce(sc.pending_minutes, 0) / 60.0)
            * coalesce(p.monthly_salary / nullif(v_settings.standard_monthly_days * v_settings.standard_daily_hours, 0), 0)
          )
      end as pending_amount,
      (coalesce(sc.pending_minutes, 0) > 0 or ofl.employee_id is not null) as has_pending
    from public.profiles p
    left join shift_calc sc on sc.employee_id = p.id
    left join open_flags ofl on ofl.employee_id = p.id
    left join adj_calc ac on ac.employee_id = p.id
    where p.organization_id = v_org
      and p.active = true
  )
  insert into public.payroll_lines(
    period_id, organization_id, employee_id,
    regular_minutes, overtime_minutes, holiday_minutes, pending_minutes,
    base_amount, overtime_amount, holiday_amount, adjustment_amount, pending_amount, confidence
  )
  select
    v_period.id,
    s.organization_id,
    s.employee_id,
    s.regular_minutes,
    s.overtime_minutes,
    s.holiday_minutes,
    s.pending_minutes,
    (s.regular_amount + s.overtime_amount),
    s.overtime_amount,
    s.holiday_amount,
    s.adjustment_amount,
    s.pending_amount,
    case when s.has_pending then 'pending' else 'ready' end
  from staff_calc s
  on conflict (period_id, employee_id) do update
  set regular_minutes = excluded.regular_minutes,
      overtime_minutes = excluded.overtime_minutes,
      holiday_minutes = excluded.holiday_minutes,
      pending_minutes = excluded.pending_minutes,
      base_amount = excluded.base_amount,
      overtime_amount = excluded.overtime_amount,
      holiday_amount = excluded.holiday_amount,
      adjustment_amount = excluded.adjustment_amount,
      pending_amount = excluded.pending_amount,
      confidence = excluded.confidence;

  return v_period;
end;
$$;

revoke execute on function public.refresh_payroll_period(uuid) from public, anon;
grant execute on function public.refresh_payroll_period(uuid) to authenticated;

create or replace function public.lock_payroll_period(p_period_id uuid)
returns public.payroll_periods
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_period public.payroll_periods%rowtype;
  v_result public.payroll_periods%rowtype;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  select * into v_period
  from public.payroll_periods pp
  where pp.id = p_period_id and pp.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'PERIOD_NOT_FOUND';
  end if;

  if v_period.status in ('locked', 'paid') then
    return v_period;
  end if;

  perform public.refresh_payroll_period(p_period_id);

  if exists (
    select 1 from public.payroll_lines l
    where l.period_id = p_period_id
      and (l.confidence = 'pending' or l.pending_minutes > 0)
  ) then
    raise exception 'PAYROLL_HAS_PENDING_ITEMS';
  end if;

  update public.payroll_lines l
  set snapshot_payroll_type = p.payroll_type,
      snapshot_rate = case when p.payroll_type = 'hourly'::public.payroll_type then p.hourly_rate else p.monthly_salary end,
      snapshot_rules = jsonb_build_object(
        'standard_monthly_days', s.standard_monthly_days,
        'standard_daily_hours', s.standard_daily_hours,
        'rounding_minutes', s.rounding_minutes,
        'grace_minutes', s.grace_minutes,
        'grace_full_shift_on_complete', true,
        'ot_multiplier', 1.5,
        'holiday_multiplier', null,
        'ot_multiplier_policy', 'trial_pending_owner_approval',
        'odd_ot_minute_policy', 'exact_trial_pending_owner_approval'
      ),
      is_locked = true,
      locked_at = now()
  from public.profiles p
  cross join public.settings s
  where l.period_id = p_period_id
    and l.employee_id = p.id
    and s.organization_id = l.organization_id;

  update public.payroll_periods
  set status = 'locked',
      locked_at = now(),
      locked_by = v_uid
  where id = p_period_id
  returning * into v_result;

  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, after_data)
  values (
    v_period.organization_id, v_uid, 'lock_payroll_period',
    'payroll_periods', v_result.id::text, to_jsonb(v_result)
  );

  return v_result;
end;
$$;

revoke execute on function public.lock_payroll_period(uuid) from public, anon;
grant execute on function public.lock_payroll_period(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Staff compensation update & RPC execution permissions
-- -----------------------------------------------------------------------------

create or replace function public.save_staff_compensation(
  p_employee_id uuid,
  p_payroll_type public.payroll_type,
  p_hourly_rate numeric,
  p_monthly_salary numeric,
  p_effective_date date,
  p_note text default 'Điều chỉnh mức lương'
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  update public.profiles
  set payroll_type = p_payroll_type,
      hourly_rate = case when p_payroll_type = 'hourly'::public.payroll_type then greatest(0, coalesce(p_hourly_rate, 0)) else 0 end,
      monthly_salary = case when p_payroll_type = 'monthly'::public.payroll_type then greatest(0, coalesce(p_monthly_salary, 0)) else 0 end,
      effective_date = p_effective_date,
      updated_at = now()
  where id = p_employee_id
    and organization_id = private.current_org()
  returning * into v_profile;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND';
  end if;

  insert into public.wage_histories(
    organization_id, employee_id, payroll_type,
    hourly_rate, monthly_salary, effective_date, note, created_by
  ) values (
    v_profile.organization_id, v_profile.id, v_profile.payroll_type,
    v_profile.hourly_rate, v_profile.monthly_salary,
    p_effective_date, p_note, v_uid
  );

  insert into public.audit_logs(
    organization_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    v_profile.organization_id, v_uid, 'update_compensation',
    'profiles', v_profile.id::text, to_jsonb(v_profile)
  );

  return v_profile;
end;
$$;

revoke execute on function public.save_staff_compensation(uuid, public.payroll_type, numeric, numeric, date, text) from public, anon;
grant execute on function public.save_staff_compensation(uuid, public.payroll_type, numeric, numeric, date, text) to authenticated;

-- Clean-DB bootstrap RPC (service_role only; safe across both setup script and migrations chain)
create or replace function public.bootstrap_organization(
  p_owner_user_id uuid,
  p_org_name text default 'MEEHOA TIME',
  p_store_name text default 'Meehoasg - Tiệm Hoa Tươi Bình Thạnh',
  p_lat double precision default 10.7932193,
  p_lng double precision default 106.7037517,
  p_radius integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_loc public.locations%rowtype;
  v_prof public.profiles%rowtype;
begin
  insert into public.organizations (name, timezone, currency)
  values (p_org_name, 'Asia/Ho_Chi_Minh', 'VND')
  returning * into v_org;

  insert into public.locations (organization_id, name, latitude, longitude, radius_meters)
  values (v_org.id, p_store_name, p_lat, p_lng, p_radius)
  returning * into v_loc;

  insert into public.settings (
    organization_id, grace_minutes, require_geofence, require_ot_approval,
    hold_incomplete_attendance, standard_monthly_days, standard_daily_hours,
    rounding_minutes, max_gps_accuracy_meters
  )
  values (v_org.id, 5, true, true, true, 26, 8, 0, 150)
  on conflict (organization_id) do nothing;

  insert into public.profiles (
    id, organization_id, employee_code, full_name, role, active,
    payroll_type, hourly_rate, monthly_salary, location_id
  )
  values (
    p_owner_user_id, v_org.id, 'QL01', 'Chủ cửa hàng MEEHOA', 'owner', true,
    'monthly', 0, 15000000, v_loc.id
  )
  on conflict (id) do update
  set organization_id = v_org.id,
      role = 'owner',
      location_id = v_loc.id
  returning * into v_prof;

  return jsonb_build_object(
    'organization_id', v_org.id,
    'location_id', v_loc.id,
    'owner_profile_id', v_prof.id,
    'status', 'success'
  );
end;
$$;

-- Ensure bootstrap_organization cannot be called from client APIs
revoke execute on function public.bootstrap_organization(
  uuid, text, text, double precision, double precision, integer
) from public, anon, authenticated;
grant execute on function public.bootstrap_organization(
  uuid, text, text, double precision, double precision, integer
) to service_role;
