-- MEEHOA TIME — Migration 202612090002: Security & Role Privilege Hardening
-- Non-destructive migration: closes anonymous grants, direct table mutation bypasses,
-- explanation forged status inserts, and admin->owner escalation / direct salary edits.

-- -----------------------------------------------------------------------------
-- 1. Revoke all anonymous table/view grants in public schema
-- -----------------------------------------------------------------------------

revoke all on table
  public.attendance_events,
  public.attendance_exceptions,
  public.audit_logs,
  public.explanations,
  public.locations,
  public.notification_outbox,
  public.organizations,
  public.overtime_requests,
  public.payroll_adjustments,
  public.payroll_fund_realtime,
  public.payroll_lines,
  public.payroll_periods,
  public.profiles,
  public.settings,
  public.shift_swap_requests,
  public.shift_templates,
  public.shifts,
  public.wage_histories
from anon;

-- -----------------------------------------------------------------------------
-- 2. Restrict authenticated role privileges to least-privilege access
--    (removes TRUNCATE/REFERENCES/TRIGGER everywhere and direct writes on RPC-managed tables)
-- -----------------------------------------------------------------------------

revoke all on table
  public.attendance_events,
  public.attendance_exceptions,
  public.audit_logs,
  public.explanations,
  public.locations,
  public.notification_outbox,
  public.organizations,
  public.overtime_requests,
  public.payroll_adjustments,
  public.payroll_fund_realtime,
  public.payroll_lines,
  public.payroll_periods,
  public.profiles,
  public.settings,
  public.shift_swap_requests,
  public.shift_templates,
  public.shifts,
  public.wage_histories
from authenticated;

-- Read-only from PostgREST for authenticated; mutations flow through SECURITY DEFINER RPCs
grant select on table
  public.attendance_events,
  public.attendance_exceptions,
  public.audit_logs,
  public.organizations,
  public.overtime_requests,
  public.payroll_fund_realtime,
  public.payroll_lines,
  public.payroll_periods,
  public.shift_swap_requests,
  public.wage_histories
to authenticated;

-- Explanations may only be read or submitted (status enforced by RLS policy below)
grant select, insert on table public.explanations to authenticated;

-- Manager-managed operational tables (governed by strict RLS + trigger guards below)
grant select, insert, update, delete on table
  public.locations,
  public.notification_outbox,
  public.payroll_adjustments,
  public.profiles,
  public.settings,
  public.shift_templates,
  public.shifts
to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Prevent employees from forging pre-approved explanation status/reviewer fields
-- -----------------------------------------------------------------------------

alter policy explanations_insert on public.explanations
  with check (
    organization_id = private.current_org()
    and employee_id = (select auth.uid())
    and status = 'submitted'::public.approval_status
    and reviewed_by is null
    and reviewed_at is null
    and review_note is null
    and exists (
      select 1
      from public.attendance_exceptions e
      where e.id = explanations.exception_id
        and e.organization_id = private.current_org()
        and e.employee_id = (select auth.uid())
        and e.status in ('open'::public.approval_status, 'submitted'::public.approval_status)
    )
  );

-- -----------------------------------------------------------------------------
-- 4. Guard profiles against privilege escalation (admin -> owner) & direct salary edits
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
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_profile public.profiles%rowtype;
begin
  if not private.is_manager() then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  select * into v_actor
  from public.profiles p
  where p.id = v_uid
    and p.organization_id = private.current_org()
    and p.active = true;
  if not found then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  select * into v_target
  from public.profiles p
  where p.id = p_employee_id
    and p.organization_id = private.current_org()
  for update;
  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND';
  end if;

  if v_target.role in ('owner'::public.app_role, 'admin'::public.app_role)
     and v_actor.role <> 'owner'::public.app_role then
    raise exception 'OWNER_REQUIRED_FOR_PRIVILEGED_COMPENSATION';
  end if;

  perform set_config('meehoa.allow_comp_update', 'on', true);

  update public.profiles
  set payroll_type = p_payroll_type,
      hourly_rate = case when p_payroll_type = 'hourly'::public.payroll_type then greatest(0, coalesce(p_hourly_rate, 0)) else 0 end,
      monthly_salary = case when p_payroll_type = 'monthly'::public.payroll_type then greatest(0, coalesce(p_monthly_salary, 0)) else 0 end,
      effective_date = p_effective_date,
      updated_at = now()
  where id = p_employee_id
    and organization_id = private.current_org()
  returning * into v_profile;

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

create or replace function private.guard_profiles_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_actor_role public.app_role;
begin
  if v_uid is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  select p.role into v_actor_role
  from public.profiles p
  where p.id = v_uid
    and p.organization_id = old.organization_id
    and p.active = true;

  if v_actor_role is null or v_actor_role not in ('owner'::public.app_role, 'admin'::public.app_role) then
    raise exception 'PERMISSION_DENIED_NOT_MANAGER';
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'owner'::public.app_role then
      raise exception 'OWNER_REQUIRED_FOR_OWNER_PROFILE';
    end if;
    if old.role = 'admin'::public.app_role and v_actor_role <> 'owner'::public.app_role then
      raise exception 'OWNER_REQUIRED_FOR_ROLE_CHANGE';
    end if;
    return old;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'ORGANIZATION_IMMUTABLE';
  end if;

  if v_actor_role <> 'owner'::public.app_role then
    if old.role = 'owner'::public.app_role then
      raise exception 'OWNER_REQUIRED_FOR_OWNER_PROFILE';
    end if;
    if (new.role is distinct from old.role and new.role in ('owner'::public.app_role, 'admin'::public.app_role))
       or (old.role = 'admin'::public.app_role and (new.role is distinct from old.role or new.active is distinct from old.active)) then
      raise exception 'OWNER_REQUIRED_FOR_ROLE_CHANGE';
    end if;
  end if;

  if new.payroll_type is distinct from old.payroll_type
     or new.hourly_rate is distinct from old.hourly_rate
     or new.monthly_salary is distinct from old.monthly_salary
     or new.effective_date is distinct from old.effective_date then
    if coalesce(current_setting('meehoa.allow_comp_update', true), '') <> 'on' then
      raise exception 'USE_SAVE_STAFF_COMPENSATION_RPC';
    end if;
  end if;

  return new;
end;
$$;

do $$ begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_guard_profiles_mutation'
      and tgrelid = 'public.profiles'::regclass
  ) then
    create trigger trg_guard_profiles_mutation
      before update or delete on public.profiles
      for each row
      execute function private.guard_profiles_mutation();
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Lock search_path on legacy public helpers
-- -----------------------------------------------------------------------------

alter function public.current_org() set search_path = '';
alter function public.is_manager() set search_path = '';
