-- MEEHOA TIME — Migration 202612090003: Day Multipliers ("Nhân lương theo ngày") & Trial 1x Extra Time
-- Non-destructive migration: adds owner-only day multipliers with history & audit logging,
-- splits shift regular minutes by Vietnam (Asia/Ho_Chi_Minh) calendar date across midnight,
-- separates in-shift multiplied pay from 1x confirmed extra-time pay, and preserves locked periods.

-- -----------------------------------------------------------------------------
-- 1. Tables & RLS for Day Multipliers
-- -----------------------------------------------------------------------------

create table if not exists public.day_multipliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_date date not null,
  multiplier numeric(5,2) not null check (multiplier > 0 and multiplier <= 10),
  label text,
  active boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint day_multipliers_org_date_unique unique (organization_id, work_date)
);

create index if not exists day_multipliers_org_active_idx
  on public.day_multipliers(organization_id, active, work_date);

create table if not exists public.day_multiplier_histories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  work_date date not null,
  action text not null check (action in ('set', 'update', 'remove')),
  old_multiplier numeric(5,2),
  new_multiplier numeric(5,2),
  old_label text,
  new_label text,
  note text,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);

create index if not exists day_multiplier_histories_org_idx
  on public.day_multiplier_histories(organization_id, changed_at desc);

alter table public.day_multipliers enable row level security;
alter table public.day_multiplier_histories enable row level security;

revoke all on table public.day_multipliers, public.day_multiplier_histories from anon, authenticated;
grant select on table public.day_multipliers, public.day_multiplier_histories to authenticated;

do $$ begin
  create policy day_multipliers_read on public.day_multipliers
    for select to authenticated
    using (organization_id = private.current_org());
exception when duplicate_object then null;
end $$;

do $$ begin
  create policy day_multiplier_histories_read on public.day_multiplier_histories
    for select to authenticated
    using (organization_id = private.current_org() and private.is_manager());
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.day_multipliers;
exception when others then null;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Payroll Line Breakdown Columns
-- -----------------------------------------------------------------------------

alter table public.payroll_lines
  add column if not exists day_multiplier_minutes integer not null default 0,
  add column if not exists day_multiplier_amount numeric(14,2) not null default 0,
  add column if not exists day_multiplier_breakdown jsonb not null default '[]'::jsonb;

-- -----------------------------------------------------------------------------
-- 3. Private Helpers: Owner Check, Locked Date Check & VN-Date Overnight Splitter
-- -----------------------------------------------------------------------------

create or replace function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.role = 'owner'::public.app_role
    from public.profiles p
    where p.id = (select auth.uid())
      and p.active = true
    limit 1
  ), false)
$$;

create or replace function private.is_date_in_locked_period(p_org uuid, p_work_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.payroll_periods pp
    where pp.organization_id = p_org
      and pp.status in ('locked', 'paid')
      and p_work_date between pp.starts_on and pp.ends_on
  )
$$;

create or replace function private.split_shift_minutes_by_vn_date(
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_payable_start timestamptz,
  p_payable_end timestamptz,
  p_regular_minutes integer,
  p_tz text default 'Asia/Ho_Chi_Minh'
)
returns table (work_date date, minutes integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz text := coalesce(nullif(trim(p_tz), ''), 'Asia/Ho_Chi_Minh');
  v_reg integer := coalesce(p_regular_minutes, 0);
  v_eff_start timestamptz;
  v_eff_end timestamptz;
  v_d_start date;
  v_d_end date;
  v_cur date;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_seg integer;
  v_dates date[] := '{}';
  v_raws integer[] := '{}';
  v_raw_sum integer := 0;
  v_count integer := 0;
  v_assigned integer := 0;
  v_alloc integer;
  i integer;
begin
  if v_reg <= 0 or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    return;
  end if;

  if p_payable_start is not null and p_payable_end is not null and p_payable_end > p_payable_start then
    v_eff_start := greatest(p_payable_start, p_starts_at);
    v_eff_end := least(p_payable_end, p_ends_at);
  else
    v_eff_start := p_starts_at;
    v_eff_end := p_ends_at;
  end if;

  if v_eff_end <= v_eff_start then
    v_eff_start := p_starts_at;
    v_eff_end := p_ends_at;
  end if;

  v_d_start := (v_eff_start at time zone v_tz)::date;
  v_d_end := ((v_eff_end - interval '1 microsecond') at time zone v_tz)::date;

  v_cur := v_d_start;
  while v_cur <= v_d_end loop
    v_day_start := (v_cur::timestamp at time zone v_tz);
    v_day_end := ((v_cur + 1)::timestamp at time zone v_tz);
    v_seg := greatest(
      0,
      round(extract(epoch from (least(v_eff_end, v_day_end) - greatest(v_eff_start, v_day_start))) / 60.0)::integer
    );
    if v_seg > 0 then
      v_dates := array_append(v_dates, v_cur);
      v_raws := array_append(v_raws, v_seg);
      v_raw_sum := v_raw_sum + v_seg;
    end if;
    v_cur := v_cur + 1;
  end loop;

  v_count := coalesce(array_length(v_dates, 1), 0);
  if v_count = 0 then
    work_date := v_d_start;
    minutes := v_reg;
    return next;
    return;
  end if;

  if v_count = 1 then
    work_date := v_dates[1];
    minutes := v_reg;
    return next;
    return;
  end if;

  if v_raw_sum = v_reg then
    for i in 1..v_count loop
      work_date := v_dates[i];
      minutes := v_raws[i];
      return next;
    end loop;
    return;
  end if;

  for i in 1..v_count loop
    if i = v_count then
      v_alloc := greatest(0, v_reg - v_assigned);
    else
      v_alloc := floor((v_reg::numeric * v_raws[i]) / nullif(v_raw_sum, 0))::integer;
      v_assigned := v_assigned + v_alloc;
    end if;
    work_date := v_dates[i];
    minutes := v_alloc;
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Updated Refresh & Lock Payroll Period (Day Multipliers + Exact 1x Trial Extra Time)
-- -----------------------------------------------------------------------------

create or replace function public.refresh_payroll_period(p_period_id uuid default null::uuid)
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
  shift_date_segments as (
    select
      s.employee_id,
      seg.work_date,
      coalesce(dm.multiplier, 1.00)::numeric(5,2) as multiplier,
      dm.label as multiplier_label,
      sum(seg.minutes)::integer as seg_minutes
    from public.shifts s
    cross join lateral private.split_shift_minutes_by_vn_date(
      s.starts_at, s.ends_at, s.payable_start, s.payable_end, s.regular_minutes, v_tz
    ) seg
    left join public.day_multipliers dm
      on dm.organization_id = v_org
     and dm.work_date = seg.work_date
     and dm.active = true
    where s.organization_id = v_org
      and s.status <> 'cancelled'::public.shift_status
      and (s.starts_at at time zone v_tz)::date between v_period.starts_on and v_period.ends_on
      and s.regular_minutes > 0
    group by s.employee_id, seg.work_date, coalesce(dm.multiplier, 1.00), dm.label
  ),
  seg_enriched as (
    select
      sds.employee_id,
      sds.work_date,
      sds.multiplier,
      sds.multiplier_label,
      sds.seg_minutes,
      case
        when p.payroll_type = 'hourly'::public.payroll_type then p.hourly_rate::numeric
        else coalesce(p.monthly_salary / nullif(v_settings.standard_monthly_days * v_settings.standard_daily_hours, 0), 0)::numeric
      end as equiv_hourly_rate
    from shift_date_segments sds
    join public.profiles p on p.id = sds.employee_id
  ),
  seg_rollup as (
    select
      se.employee_id,
      coalesce(sum(se.seg_minutes) filter (where se.multiplier <> 1.00), 0)::integer as day_multiplier_minutes,
      round(coalesce(sum((se.seg_minutes / 60.0) * se.equiv_hourly_rate * (se.multiplier - 1.00)), 0))::numeric(14,2) as day_multiplier_amount,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'work_date', se.work_date,
            'minutes', se.seg_minutes,
            'multiplier', se.multiplier,
            'label', se.multiplier_label,
            'base_amount', round((se.seg_minutes / 60.0) * se.equiv_hourly_rate),
            'extra_amount', round((se.seg_minutes / 60.0) * se.equiv_hourly_rate * (se.multiplier - 1.00)),
            'total_amount', round((se.seg_minutes / 60.0) * se.equiv_hourly_rate * se.multiplier)
          )
          order by se.work_date asc
        ),
        '[]'::jsonb
      ) as day_multiplier_breakdown
    from seg_enriched se
    group by se.employee_id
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
      coalesce(sr.day_multiplier_minutes, 0) as day_multiplier_minutes,
      coalesce(sc.pending_minutes, 0) as pending_minutes,
      coalesce(ac.adjustment_amount, 0)::numeric(14,2) as adjustment_amount,
      coalesce(sr.day_multiplier_breakdown, '[]'::jsonb) as day_multiplier_breakdown,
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
      end as regular_amount_1x,
      coalesce(sr.day_multiplier_amount, 0)::numeric(14,2) as day_multiplier_amount,
      -- Trial extra-time calculation: exact confirmed minutes x converted hourly rate (1x, no day/OT multiplier, no round-down)
      case
        when p.payroll_type = 'hourly'::public.payroll_type then
          round((coalesce(sc.overtime_minutes, 0) / 60.0) * p.hourly_rate)
        else
          round(
            (coalesce(sc.overtime_minutes, 0) / 60.0)
            * coalesce(p.monthly_salary / nullif(v_settings.standard_monthly_days * v_settings.standard_daily_hours, 0), 0)
          )
      end as overtime_amount,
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
    left join seg_rollup sr on sr.employee_id = p.id
    left join open_flags ofl on ofl.employee_id = p.id
    left join adj_calc ac on ac.employee_id = p.id
    where p.organization_id = v_org
      and p.active = true
  )
  insert into public.payroll_lines(
    period_id, organization_id, employee_id,
    regular_minutes, overtime_minutes, holiday_minutes, day_multiplier_minutes, pending_minutes,
    base_amount, overtime_amount, holiday_amount, day_multiplier_amount, day_multiplier_breakdown,
    adjustment_amount, pending_amount, confidence
  )
  select
    v_period.id,
    s.organization_id,
    s.employee_id,
    s.regular_minutes,
    s.overtime_minutes,
    s.holiday_minutes,
    s.day_multiplier_minutes,
    s.pending_minutes,
    (s.regular_amount_1x + s.day_multiplier_amount + s.overtime_amount),
    s.overtime_amount,
    s.day_multiplier_amount,
    s.day_multiplier_amount,
    s.day_multiplier_breakdown,
    s.adjustment_amount,
    s.pending_amount,
    case when s.has_pending then 'pending' else 'ready' end
  from staff_calc s
  on conflict (period_id, employee_id) do update
  set regular_minutes = excluded.regular_minutes,
      overtime_minutes = excluded.overtime_minutes,
      holiday_minutes = excluded.holiday_minutes,
      day_multiplier_minutes = excluded.day_multiplier_minutes,
      pending_minutes = excluded.pending_minutes,
      base_amount = excluded.base_amount,
      overtime_amount = excluded.overtime_amount,
      holiday_amount = excluded.holiday_amount,
      day_multiplier_amount = excluded.day_multiplier_amount,
      day_multiplier_breakdown = excluded.day_multiplier_breakdown,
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
  v_day_rules jsonb;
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

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'work_date', dm.work_date,
        'multiplier', dm.multiplier,
        'label', dm.label
      )
      order by dm.work_date asc
    ),
    '[]'::jsonb
  )
  into v_day_rules
  from public.day_multipliers dm
  where dm.organization_id = v_period.organization_id
    and dm.active = true
    and dm.work_date between v_period.starts_on and v_period.ends_on;

  update public.payroll_lines l
  set snapshot_payroll_type = p.payroll_type,
      snapshot_rate = case when p.payroll_type = 'hourly'::public.payroll_type then p.hourly_rate else p.monthly_salary end,
      snapshot_rules = jsonb_build_object(
        'standard_monthly_days', s.standard_monthly_days,
        'standard_daily_hours', s.standard_daily_hours,
        'rounding_minutes', s.rounding_minutes,
        'grace_minutes', s.grace_minutes,
        'grace_full_shift_on_complete', true,
        'day_multiplier_policy', 'per_vn_calendar_date_in_shift_only',
        'day_multiplier_rules', v_day_rules,
        'extra_time_policy', 'exact_1x_trial_not_for_real_payroll'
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
-- 5. Owner-Only Day Multiplier RPCs (No Stacking, Audit Trail, Locked Period Guard)
-- -----------------------------------------------------------------------------

create or replace function public.upsert_day_multipliers(
  p_dates date[],
  p_multiplier numeric,
  p_label text default null,
  p_note text default null
)
returns setof public.day_multipliers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid := private.current_org();
  v_mult numeric(5,2);
  v_label text := nullif(trim(p_label), '');
  v_note text := nullif(trim(p_note), '');
  v_date date;
  v_existing public.day_multipliers%rowtype;
  v_saved public.day_multipliers%rowtype;
  v_period public.payroll_periods%rowtype;
  v_action text;
  v_old_mult numeric(5,2);
  v_old_label text;
begin
  if not private.is_owner() then
    raise exception 'OWNER_REQUIRED_FOR_DAY_MULTIPLIER';
  end if;
  if v_org is null then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;
  if p_dates is null or coalesce(array_length(p_dates, 1), 0) = 0 then
    raise exception 'DAY_MULTIPLIER_DATES_REQUIRED';
  end if;
  if p_multiplier is null or p_multiplier <= 0 or p_multiplier > 10 then
    raise exception 'INVALID_DAY_MULTIPLIER';
  end if;

  v_mult := round(p_multiplier, 2);

  for v_date in
    select distinct d from unnest(p_dates) as d where d is not null order by 1
  loop
    if private.is_date_in_locked_period(v_org, v_date) then
      raise exception 'PAYROLL_PERIOD_LOCKED';
    end if;

    select * into v_existing
    from public.day_multipliers dm
    where dm.organization_id = v_org
      and dm.work_date = v_date
    for update;

    v_old_mult := case when found and v_existing.active then v_existing.multiplier else 1.00 end;
    v_old_label := case when found and v_existing.active then v_existing.label else null end;

    if v_mult = 1.00 then
      if found and v_existing.active then
        update public.day_multipliers
        set active = false,
            multiplier = 1.00,
            label = null,
            updated_by = v_uid,
            updated_at = now()
        where id = v_existing.id
        returning * into v_saved;

        insert into public.day_multiplier_histories(
          organization_id, work_date, action, old_multiplier, new_multiplier, old_label, new_label, note, changed_by
        ) values (
          v_org, v_date, 'remove', v_old_mult, 1.00, v_old_label, null,
          coalesce(v_note, 'Đưa hệ số ngày về mặc định 1×'), v_uid
        );
      end if;
    else
      v_action := case when found and v_existing.active then 'update' else 'set' end;

      insert into public.day_multipliers(
        organization_id, work_date, multiplier, label, active, updated_by, updated_at
      ) values (
        v_org, v_date, v_mult, v_label, true, v_uid, now()
      )
      on conflict (organization_id, work_date) do update
      set multiplier = excluded.multiplier,
          label = excluded.label,
          active = true,
          updated_by = v_uid,
          updated_at = now()
      returning * into v_saved;

      insert into public.day_multiplier_histories(
        organization_id, work_date, action, old_multiplier, new_multiplier, old_label, new_label, note, changed_by
      ) values (
        v_org, v_date, v_action, v_old_mult, v_saved.multiplier, v_old_label, v_saved.label,
        coalesce(v_note, case when v_action = 'set' then 'Cài hệ số nhân lương theo ngày' else 'Cập nhật hệ số nhân lương theo ngày' end),
        v_uid
      );

      return next v_saved;
    end if;
  end loop;

  insert into public.audit_logs(
    organization_id, actor_id, action, entity_type, entity_id, metadata
  ) values (
    v_org, v_uid, 'upsert_day_multipliers',
    'day_multipliers', v_org::text,
    jsonb_build_object('dates', p_dates, 'multiplier', v_mult, 'label', v_label, 'note', v_note)
  );

  for v_period in
    select * from public.payroll_periods pp
    where pp.organization_id = v_org
      and pp.status in ('draft', 'review')
      and exists (
        select 1 from unnest(p_dates) as d
        where d between pp.starts_on and pp.ends_on
      )
  loop
    perform public.refresh_payroll_period(v_period.id);
  end loop;

  return;
end;
$$;

revoke execute on function public.upsert_day_multipliers(date[], numeric, text, text) from public, anon;
grant execute on function public.upsert_day_multipliers(date[], numeric, text, text) to authenticated;

create or replace function public.remove_day_multiplier(
  p_work_date date,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid := private.current_org();
  v_note text := nullif(trim(p_note), '');
  v_existing public.day_multipliers%rowtype;
  v_period public.payroll_periods%rowtype;
begin
  if not private.is_owner() then
    raise exception 'OWNER_REQUIRED_FOR_DAY_MULTIPLIER';
  end if;
  if v_org is null then
    raise exception 'PROFILE_INACTIVE_OR_MISSING';
  end if;
  if p_work_date is null then
    raise exception 'DAY_MULTIPLIER_DATES_REQUIRED';
  end if;
  if private.is_date_in_locked_period(v_org, p_work_date) then
    raise exception 'PAYROLL_PERIOD_LOCKED';
  end if;

  select * into v_existing
  from public.day_multipliers dm
  where dm.organization_id = v_org
    and dm.work_date = p_work_date
    and dm.active = true
  for update;

  if not found then
    return false;
  end if;

  update public.day_multipliers
  set active = false,
      multiplier = 1.00,
      label = null,
      updated_by = v_uid,
      updated_at = now()
  where id = v_existing.id;

  insert into public.day_multiplier_histories(
    organization_id, work_date, action, old_multiplier, new_multiplier, old_label, new_label, note, changed_by
  ) values (
    v_org, p_work_date, 'remove', v_existing.multiplier, 1.00, v_existing.label, null,
    coalesce(v_note, 'Gỡ hệ số ngày, đưa về mặc định 1×'), v_uid
  );

  insert into public.audit_logs(
    organization_id, actor_id, action, entity_type, entity_id, before_data, metadata
  ) values (
    v_org, v_uid, 'remove_day_multiplier',
    'day_multipliers', v_existing.id::text, to_jsonb(v_existing),
    jsonb_build_object('work_date', p_work_date, 'note', v_note)
  );

  for v_period in
    select * from public.payroll_periods pp
    where pp.organization_id = v_org
      and pp.status in ('draft', 'review')
      and p_work_date between pp.starts_on and pp.ends_on
  loop
    perform public.refresh_payroll_period(v_period.id);
  end loop;

  return true;
end;
$$;

revoke execute on function public.remove_day_multiplier(date, text) from public, anon;
grant execute on function public.remove_day_multiplier(date, text) to authenticated;
