-- MEEHOA TIME — Migration 202612090001: Clarified Approvals & Mutual Two-Way Shift Swap
-- Non-destructive migration (idempotent DDL/RPC additions only).

-- -----------------------------------------------------------------------------
-- 1. Audit columns for exception & overtime review history
-- -----------------------------------------------------------------------------

alter table public.attendance_exceptions
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists review_note text;

alter table public.overtime_requests
  add column if not exists review_note text;

-- -----------------------------------------------------------------------------
-- 2. Explicit payable confirmation & audit metadata for Duyệt đơn
-- -----------------------------------------------------------------------------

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
      reviewed_at = now(),
      review_note = nullif(trim(p_note), '')
  where id = v_ot.id
  returning * into v_result;

  update public.shifts
  set overtime_minutes = v_minutes,
      pending_minutes = 0,
      updated_at = now()
  where id = v_ot.shift_id;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now(),
      reviewed_by = v_uid,
      review_note = nullif(trim(p_note), '')
  where shift_id = v_ot.shift_id
    and kind = 'unscheduled_overtime'::public.exception_type;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_ot.organization_id, v_uid, 'review_overtime:' || p_decision,
    'overtime_requests', v_result.id::text, to_jsonb(v_ot), to_jsonb(v_result),
    jsonb_build_object('note', p_note, 'approved_minutes', v_minutes)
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
      resolved_at = now(),
      reviewed_by = v_uid,
      review_note = nullif(trim(p_review_note), '')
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
      if v_payable_end < v_payable_start then
        raise exception 'INVALID_PAYABLE_RANGE';
      end if;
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
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_explanation.organization_id, v_uid, 'review_explanation:' || p_decision,
    'explanations', v_result.id::text, to_jsonb(v_explanation), to_jsonb(v_result),
    jsonb_build_object('note', p_review_note, 'shift_id', v_shift.id)
  );

  return v_result;
end;
$$;

revoke execute on function public.review_explanation(uuid, text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.review_explanation(uuid, text, timestamptz, timestamptz, text) to authenticated;

-- Harden missing-punch path: never blindly auto-credit scheduled shift without an explanation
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
  v_has_explanation boolean := false;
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

  select exists (
    select 1 from public.explanations ex
    where ex.exception_id = p_exception_id
      and ex.status in ('submitted'::public.approval_status, 'approved'::public.approval_status)
  ) into v_has_explanation;

  if p_decision = 'approved'
     and v_exc.kind in ('missing_check_in'::public.exception_type, 'missing_check_out'::public.exception_type)
     and not v_has_explanation then
    raise exception 'EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED';
  end if;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now(),
      reviewed_by = v_uid,
      review_note = nullif(trim(p_review_note), '')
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
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_exc.organization_id, v_uid, 'review_attendance_exception:' || p_decision,
    'attendance_exceptions', v_result.id::text, to_jsonb(v_exc), to_jsonb(v_result),
    jsonb_build_object('note', p_review_note, 'shift_id', v_exc.shift_id)
  );

  return v_result;
end;
$$;

revoke execute on function public.review_attendance_exception(uuid, text, text) from public, anon;
grant execute on function public.review_attendance_exception(uuid, text, text) to authenticated;

-- Dedicated explicit confirmation RPC (never auto-credits missing punches)
create or replace function public.confirm_exception_payable(
  p_exception_id uuid,
  p_decision text,
  p_confirmed_minutes integer default null,
  p_payable_start timestamptz default null,
  p_payable_end timestamptz default null,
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
  v_payable_start timestamptz;
  v_payable_end timestamptz;
  v_scheduled_net integer;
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

  select coalesce(sum(o.requested_minutes), 0)::integer
  into v_open_ot
  from public.overtime_requests o
  where o.shift_id = v_shift.id
    and o.status in ('open'::public.approval_status, 'submitted'::public.approval_status);

  v_scheduled_net := greatest(
    0,
    floor(extract(epoch from (v_shift.ends_at - v_shift.starts_at)) / 60)::integer - coalesce(v_shift.break_minutes, 0)
  );

  if p_decision = 'approved' then
    if p_payable_start is not null and p_payable_end is not null then
      v_payable_start := greatest(p_payable_start, v_shift.starts_at);
      v_payable_end := least(p_payable_end, v_shift.ends_at);
      if v_payable_end < v_payable_start then
        raise exception 'INVALID_PAYABLE_RANGE';
      end if;
      v_regular := greatest(
        0,
        floor(extract(epoch from (v_payable_end - v_payable_start)) / 60)::integer - coalesce(v_shift.break_minutes, 0)
      );
    elsif p_confirmed_minutes is not null then
      if p_confirmed_minutes < 0 or p_confirmed_minutes > v_scheduled_net then
        raise exception 'EXCEEDS_SCHEDULED_SHIFT_MINUTES';
      end if;
      v_regular := p_confirmed_minutes;
      v_payable_start := v_shift.starts_at;
      v_payable_end := least(
        v_shift.ends_at,
        v_shift.starts_at + make_interval(mins => v_regular + coalesce(v_shift.break_minutes, 0))
      );
    else
      raise exception 'EXPLICIT_PAYABLE_REQUIRED';
    end if;

    update public.shifts
    set payable_start = v_payable_start,
        payable_end = v_payable_end,
        regular_minutes = v_regular,
        pending_minutes = v_open_ot,
        status = 'approved'::public.shift_status,
        updated_at = now()
    where id = v_shift.id;
  else
    v_regular := v_shift.regular_minutes;
    update public.shifts
    set pending_minutes = v_open_ot,
        updated_at = now()
    where id = v_shift.id;
  end if;

  update public.attendance_exceptions
  set status = p_decision::public.approval_status,
      resolved_at = now(),
      reviewed_by = v_uid,
      review_note = nullif(trim(p_review_note), '')
  where id = p_exception_id
  returning * into v_result;

  update public.explanations
  set status = p_decision::public.approval_status,
      reviewed_by = v_uid,
      reviewed_at = now(),
      review_note = coalesce(nullif(trim(p_review_note), ''), review_note)
  where exception_id = p_exception_id
    and status in ('open'::public.approval_status, 'submitted'::public.approval_status);

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_exc.organization_id,
    v_uid,
    'confirm_exception_payable:' || p_decision,
    'attendance_exceptions',
    v_result.id::text,
    jsonb_build_object('exception', to_jsonb(v_exc), 'shift_regular_minutes', v_shift.regular_minutes),
    jsonb_build_object('exception', to_jsonb(v_result), 'shift_regular_minutes', v_regular),
    jsonb_build_object('note', p_review_note, 'shift_id', v_shift.id, 'confirmed_minutes', v_regular)
  );

  return v_result;
end;
$$;

revoke execute on function public.confirm_exception_payable(uuid, text, integer, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.confirm_exception_payable(uuid, text, integer, timestamptz, timestamptz, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Mutual Two-Way Shift Swap table & RLS (no manager approval, never in Duyệt đơn)
-- -----------------------------------------------------------------------------

create table if not exists public.shift_swap_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  requester_employee_id uuid not null references public.profiles(id) on delete cascade,
  target_employee_id uuid not null references public.profiles(id) on delete cascade,
  requester_shift_id uuid not null references public.shifts(id) on delete cascade,
  target_shift_id uuid not null references public.shifts(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  note text,
  response_note text,
  before_schedule jsonb not null,
  after_schedule jsonb not null,
  created_at timestamptz not null default now(),
  responded_by uuid references public.profiles(id) on delete set null,
  responded_at timestamptz,
  executed_at timestamptz,
  constraint shift_swap_distinct_employees check (requester_employee_id <> target_employee_id),
  constraint shift_swap_distinct_shifts check (requester_shift_id <> target_shift_id)
);

create index if not exists shift_swap_requests_org_status_idx
  on public.shift_swap_requests(organization_id, status, created_at desc);

create index if not exists shift_swap_requests_requester_idx
  on public.shift_swap_requests(requester_employee_id, created_at desc);

create index if not exists shift_swap_requests_target_idx
  on public.shift_swap_requests(target_employee_id, status, created_at desc);

create index if not exists shift_swap_requests_shifts_idx
  on public.shift_swap_requests(requester_shift_id, target_shift_id, status);

alter table public.shift_swap_requests enable row level security;

revoke insert, update, delete on table public.shift_swap_requests from anon, authenticated;
grant select on table public.shift_swap_requests to authenticated;

do $$ begin
  create policy shift_swap_read on public.shift_swap_requests
    for select to authenticated
    using (
      organization_id = private.current_org()
      and (
        requester_employee_id = (select auth.uid())
        or target_employee_id = (select auth.uid())
        or private.is_manager()
      )
    );
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.shift_swap_requests;
exception when others then null;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Shift Swap RPCs (list non-sensitive swappable shifts + mutual request/accept/reject/cancel)
-- -----------------------------------------------------------------------------

create or replace function public.list_swappable_shifts(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  shift_id uuid,
  employee_id uuid,
  employee_code text,
  employee_name text,
  location_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  note text,
  is_holiday boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  v_org := private.current_org();
  if v_org is null then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;

  return query
  select
    s.id as shift_id,
    s.employee_id,
    p.employee_code,
    p.full_name as employee_name,
    s.location_id,
    s.starts_at,
    s.ends_at,
    s.note,
    s.is_holiday
  from public.shifts s
  join public.profiles p on p.id = s.employee_id
  where s.organization_id = v_org
    and p.organization_id = v_org
    and p.active = true
    and s.status = 'scheduled'::public.shift_status
    and s.starts_at > now()
    and (p_from is null or s.ends_at >= p_from)
    and (p_to is null or s.starts_at <= p_to)
    and not exists (
      select 1 from public.attendance_events ae where ae.shift_id = s.id
    )
    and not private.is_shift_in_locked_period(s.organization_id, s.starts_at)
  order by s.starts_at asc;
end;
$$;

revoke execute on function public.list_swappable_shifts(timestamptz, timestamptz) from public, anon;
grant execute on function public.list_swappable_shifts(timestamptz, timestamptz) to authenticated;

create or replace function public.request_shift_swap(
  p_requester_shift_id uuid,
  p_target_shift_id uuid,
  p_note text default null
)
returns public.shift_swap_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_now timestamptz := now();
  v_org uuid;
  v_req_profile public.profiles%rowtype;
  v_tgt_profile public.profiles%rowtype;
  v_req_shift public.shifts%rowtype;
  v_tgt_shift public.shifts%rowtype;
  v_dummy public.shifts%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_result public.shift_swap_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_requester_shift_id is null or p_target_shift_id is null or p_requester_shift_id = p_target_shift_id then
    raise exception 'INVALID_SWAP_SHIFTS';
  end if;

  select * into v_req_profile
  from public.profiles p
  where p.id = v_uid and p.active = true;
  if not found then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;
  v_org := v_req_profile.organization_id;

  perform pg_advisory_xact_lock(hashtext(v_org::text));

  -- Lock both shifts in deterministic order to avoid deadlocks
  for v_dummy in
    select * from public.shifts s
    where s.id in (p_requester_shift_id, p_target_shift_id)
      and s.organization_id = v_org
    order by s.id
    for update
  loop
    if v_dummy.id = p_requester_shift_id then
      v_req_shift := v_dummy;
    elsif v_dummy.id = p_target_shift_id then
      v_tgt_shift := v_dummy;
    end if;
  end loop;

  if v_req_shift.id is null or v_tgt_shift.id is null then
    raise exception 'SHIFT_NOT_FOUND';
  end if;
  if v_req_shift.employee_id <> v_uid then
    raise exception 'REQUESTER_SHIFT_NOT_OWNED';
  end if;
  if v_tgt_shift.employee_id = v_uid then
    raise exception 'CANNOT_SWAP_WITH_SELF';
  end if;

  select * into v_tgt_profile
  from public.profiles p
  where p.id = v_tgt_shift.employee_id
    and p.organization_id = v_org
    and p.active = true;
  if not found then
    raise exception 'TARGET_EMPLOYEE_INACTIVE';
  end if;

  if v_req_shift.status <> 'scheduled'::public.shift_status
     or v_tgt_shift.status <> 'scheduled'::public.shift_status then
    raise exception 'SHIFT_NOT_SWAPPABLE';
  end if;
  if v_req_shift.starts_at <= v_now or v_tgt_shift.starts_at <= v_now then
    raise exception 'SHIFT_ALREADY_STARTED';
  end if;
  if exists (
    select 1 from public.attendance_events ae
    where ae.shift_id in (v_req_shift.id, v_tgt_shift.id)
  ) then
    raise exception 'SHIFT_ALREADY_PUNCHED';
  end if;
  if private.is_shift_in_locked_period(v_org, v_req_shift.starts_at)
     or private.is_shift_in_locked_period(v_org, v_tgt_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  if exists (
    select 1 from public.shift_swap_requests sr
    where sr.status = 'pending'
      and sr.requester_shift_id = v_req_shift.id
      and sr.target_shift_id = v_tgt_shift.id
  ) then
    raise exception 'DUPLICATE_SWAP_REQUEST';
  end if;

  -- Verify neither employee has a schedule overlap (including overnight shifts) after swap
  if exists (
    select 1 from public.shifts s
    where s.organization_id = v_org
      and s.employee_id = v_req_shift.employee_id
      and s.id <> v_req_shift.id
      and s.status <> 'cancelled'::public.shift_status
      and s.starts_at < v_tgt_shift.ends_at
      and s.ends_at > v_tgt_shift.starts_at
  ) then
    raise exception 'SWAP_SCHEDULE_OVERLAP';
  end if;
  if exists (
    select 1 from public.shifts s
    where s.organization_id = v_org
      and s.employee_id = v_tgt_shift.employee_id
      and s.id <> v_tgt_shift.id
      and s.status <> 'cancelled'::public.shift_status
      and s.starts_at < v_req_shift.ends_at
      and s.ends_at > v_req_shift.starts_at
  ) then
    raise exception 'SWAP_SCHEDULE_OVERLAP';
  end if;

  v_before := jsonb_build_object(
    'requester', jsonb_build_object(
      'employee_id', v_req_profile.id,
      'employee_code', coalesce(v_req_profile.employee_code, ''),
      'full_name', v_req_profile.full_name,
      'shift_id', v_req_shift.id,
      'starts_at', v_req_shift.starts_at,
      'ends_at', v_req_shift.ends_at
    ),
    'target', jsonb_build_object(
      'employee_id', v_tgt_profile.id,
      'employee_code', coalesce(v_tgt_profile.employee_code, ''),
      'full_name', v_tgt_profile.full_name,
      'shift_id', v_tgt_shift.id,
      'starts_at', v_tgt_shift.starts_at,
      'ends_at', v_tgt_shift.ends_at
    )
  );

  v_after := jsonb_build_object(
    'requester', jsonb_build_object(
      'employee_id', v_req_profile.id,
      'employee_code', coalesce(v_req_profile.employee_code, ''),
      'full_name', v_req_profile.full_name,
      'shift_id', v_tgt_shift.id,
      'starts_at', v_tgt_shift.starts_at,
      'ends_at', v_tgt_shift.ends_at
    ),
    'target', jsonb_build_object(
      'employee_id', v_tgt_profile.id,
      'employee_code', coalesce(v_tgt_profile.employee_code, ''),
      'full_name', v_tgt_profile.full_name,
      'shift_id', v_req_shift.id,
      'starts_at', v_req_shift.starts_at,
      'ends_at', v_req_shift.ends_at
    )
  );

  insert into public.shift_swap_requests (
    organization_id, requester_employee_id, target_employee_id,
    requester_shift_id, target_shift_id, status, note,
    before_schedule, after_schedule
  ) values (
    v_org, v_req_profile.id, v_tgt_profile.id,
    v_req_shift.id, v_tgt_shift.id, 'pending', nullif(trim(p_note), ''),
    v_before, v_after
  )
  returning * into v_result;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_org, v_uid, 'shift_swap:requested',
    'shift_swap_requests', v_result.id::text, v_before, v_after,
    jsonb_build_object('note', p_note)
  );

  return v_result;
end;
$$;

revoke execute on function public.request_shift_swap(uuid, uuid, text) from public, anon;
grant execute on function public.request_shift_swap(uuid, uuid, text) to authenticated;

create or replace function public.respond_shift_swap(
  p_swap_id uuid,
  p_decision text,
  p_note text default null
)
returns public.shift_swap_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_now timestamptz := now();
  v_swap public.shift_swap_requests%rowtype;
  v_req_profile public.profiles%rowtype;
  v_tgt_profile public.profiles%rowtype;
  v_req_shift public.shifts%rowtype;
  v_tgt_shift public.shifts%rowtype;
  v_dummy public.shifts%rowtype;
  v_result public.shift_swap_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_decision not in ('accepted', 'rejected') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_swap
  from public.shift_swap_requests sr
  where sr.id = p_swap_id
    and sr.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'SWAP_REQUEST_NOT_FOUND';
  end if;
  if v_swap.target_employee_id <> v_uid then
    raise exception 'ONLY_TARGET_CAN_RESPOND';
  end if;
  if v_swap.status <> 'pending' then
    raise exception 'SWAP_NOT_PENDING';
  end if;

  if p_decision = 'rejected' then
    update public.shift_swap_requests
    set status = 'rejected',
        responded_by = v_uid,
        responded_at = v_now,
        response_note = nullif(trim(p_note), '')
    where id = v_swap.id
    returning * into v_result;

    insert into public.audit_logs (
      organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
    ) values (
      v_swap.organization_id, v_uid, 'shift_swap:rejected',
      'shift_swap_requests', v_result.id::text, v_swap.before_schedule, to_jsonb(v_result),
      jsonb_build_object('note', p_note)
    );

    return v_result;
  end if;

  -- Acceptance: lock org and re-verify both shifts & employees before swapping
  perform pg_advisory_xact_lock(hashtext(v_swap.organization_id::text));

  select * into v_req_profile
  from public.profiles p
  where p.id = v_swap.requester_employee_id and p.organization_id = v_swap.organization_id and p.active = true;
  if not found then
    raise exception 'EMPLOYEE_INACTIVE';
  end if;

  select * into v_tgt_profile
  from public.profiles p
  where p.id = v_swap.target_employee_id and p.organization_id = v_swap.organization_id and p.active = true;
  if not found then
    raise exception 'EMPLOYEE_INACTIVE';
  end if;

  for v_dummy in
    select * from public.shifts s
    where s.id in (v_swap.requester_shift_id, v_swap.target_shift_id)
      and s.organization_id = v_swap.organization_id
    order by s.id
    for update
  loop
    if v_dummy.id = v_swap.requester_shift_id then
      v_req_shift := v_dummy;
    elsif v_dummy.id = v_swap.target_shift_id then
      v_tgt_shift := v_dummy;
    end if;
  end loop;

  if v_req_shift.id is null or v_tgt_shift.id is null then
    raise exception 'SHIFT_NOT_FOUND';
  end if;
  if v_req_shift.employee_id <> v_swap.requester_employee_id
     or v_tgt_shift.employee_id <> v_swap.target_employee_id then
    raise exception 'SHIFT_OWNER_CHANGED';
  end if;
  if v_req_shift.starts_at <> (v_swap.before_schedule->'requester'->>'starts_at')::timestamptz
     or v_req_shift.ends_at <> (v_swap.before_schedule->'requester'->>'ends_at')::timestamptz
     or v_tgt_shift.starts_at <> (v_swap.before_schedule->'target'->>'starts_at')::timestamptz
     or v_tgt_shift.ends_at <> (v_swap.before_schedule->'target'->>'ends_at')::timestamptz then
    raise exception 'SHIFT_SCHEDULE_CHANGED';
  end if;
  if v_req_shift.status <> 'scheduled'::public.shift_status
     or v_tgt_shift.status <> 'scheduled'::public.shift_status then
    raise exception 'SHIFT_NOT_SWAPPABLE';
  end if;
  if v_req_shift.starts_at <= v_now or v_tgt_shift.starts_at <= v_now then
    raise exception 'SHIFT_ALREADY_STARTED';
  end if;
  if exists (
    select 1 from public.attendance_events ae
    where ae.shift_id in (v_req_shift.id, v_tgt_shift.id)
  ) then
    raise exception 'SHIFT_ALREADY_PUNCHED';
  end if;
  if private.is_shift_in_locked_period(v_swap.organization_id, v_req_shift.starts_at)
     or private.is_shift_in_locked_period(v_swap.organization_id, v_tgt_shift.starts_at) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  if exists (
    select 1 from public.shifts s
    where s.organization_id = v_swap.organization_id
      and s.employee_id = v_swap.requester_employee_id
      and s.id <> v_req_shift.id
      and s.status <> 'cancelled'::public.shift_status
      and s.starts_at < v_tgt_shift.ends_at
      and s.ends_at > v_tgt_shift.starts_at
  ) then
    raise exception 'SWAP_SCHEDULE_OVERLAP';
  end if;
  if exists (
    select 1 from public.shifts s
    where s.organization_id = v_swap.organization_id
      and s.employee_id = v_swap.target_employee_id
      and s.id <> v_tgt_shift.id
      and s.status <> 'cancelled'::public.shift_status
      and s.starts_at < v_req_shift.ends_at
      and s.ends_at > v_req_shift.starts_at
  ) then
    raise exception 'SWAP_SCHEDULE_OVERLAP';
  end if;

  -- Swap both shifts atomically within this transaction; do not touch attendance_events or worked minutes
  update public.shifts
  set employee_id = v_swap.target_employee_id,
      updated_at = v_now
  where id = v_req_shift.id;

  update public.shifts
  set employee_id = v_swap.requester_employee_id,
      updated_at = v_now
  where id = v_tgt_shift.id;

  update public.shift_swap_requests
  set status = 'accepted',
      responded_by = v_uid,
      responded_at = v_now,
      executed_at = v_now,
      response_note = nullif(trim(p_note), '')
  where id = v_swap.id
  returning * into v_result;

  -- Auto-cancel any competing pending swap requests referencing either swapped shift
  update public.shift_swap_requests
  set status = 'cancelled',
      responded_by = v_uid,
      responded_at = v_now,
      response_note = 'Tự động hủy do một trong hai ca đã được đổi ở yêu cầu khác'
  where organization_id = v_swap.organization_id
    and id <> v_swap.id
    and status = 'pending'
    and (
      requester_shift_id in (v_req_shift.id, v_tgt_shift.id)
      or target_shift_id in (v_req_shift.id, v_tgt_shift.id)
    );

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_swap.organization_id, v_uid, 'shift_swap:accepted',
    'shift_swap_requests', v_result.id::text, v_swap.before_schedule, v_swap.after_schedule,
    jsonb_build_object(
      'note', p_note,
      'requester_shift_id', v_req_shift.id,
      'target_shift_id', v_tgt_shift.id,
      'executed_at', v_now
    )
  );

  return v_result;
end;
$$;

revoke execute on function public.respond_shift_swap(uuid, text, text) from public, anon;
grant execute on function public.respond_shift_swap(uuid, text, text) to authenticated;

create or replace function public.cancel_shift_swap(
  p_swap_id uuid,
  p_note text default null
)
returns public.shift_swap_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_now timestamptz := now();
  v_swap public.shift_swap_requests%rowtype;
  v_result public.shift_swap_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  select * into v_swap
  from public.shift_swap_requests sr
  where sr.id = p_swap_id
    and sr.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'SWAP_REQUEST_NOT_FOUND';
  end if;
  if v_swap.requester_employee_id <> v_uid then
    raise exception 'ONLY_REQUESTER_CAN_CANCEL';
  end if;
  if v_swap.status <> 'pending' then
    raise exception 'SWAP_NOT_PENDING';
  end if;

  update public.shift_swap_requests
  set status = 'cancelled',
      responded_by = v_uid,
      responded_at = v_now,
      response_note = coalesce(nullif(trim(p_note), ''), 'Người gửi tự hủy yêu cầu đổi ca')
  where id = v_swap.id
  returning * into v_result;

  insert into public.audit_logs (
    organization_id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata
  ) values (
    v_swap.organization_id, v_uid, 'shift_swap:cancelled',
    'shift_swap_requests', v_result.id::text, v_swap.before_schedule, to_jsonb(v_result),
    jsonb_build_object('note', p_note)
  );

  return v_result;
end;
$$;

revoke execute on function public.cancel_shift_swap(uuid, text) from public, anon;
grant execute on function public.cancel_shift_swap(uuid, text) to authenticated;
