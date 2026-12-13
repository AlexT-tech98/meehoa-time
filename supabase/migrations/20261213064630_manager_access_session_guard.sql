-- MEEHOA TIME — Migration: Session-Bound Server-Side Manager Access Enforcement
-- Binds manager/owner SQL privileges (private.is_manager, private.is_owner, guard_profiles_mutation)
-- to an active, unrevoked, unexpired Cloudflare Access proof recorded in public.manager_access_grants
-- for the caller's live auth.sessions id.

create table if not exists public.manager_access_grants (
  session_id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  cf_access_sub text not null,
  cf_access_email text,
  cf_access_aud text not null,
  cf_access_exp timestamptz not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists idx_manager_access_grants_user_active
  on public.manager_access_grants (user_id, cf_access_exp desc)
  where revoked_at is null;

alter table public.manager_access_grants enable row level security;

revoke all on table public.manager_access_grants from public, anon, authenticated;
grant all on table public.manager_access_grants to service_role;

create or replace function private.current_session_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when coalesce((select auth.jwt()) ->> 'session_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then ((select auth.jwt()) ->> 'session_id')::uuid
    else null
  end
$$;

revoke execute on function private.current_session_id() from public, anon;
grant execute on function private.current_session_id() to authenticated, service_role;

create or replace function private.has_valid_manager_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.manager_access_grants g
    where g.session_id = private.current_session_id()
      and g.user_id = (select auth.uid())
      and g.revoked_at is null
      and g.cf_access_exp > now()
      and exists (
        select 1
        from auth.sessions s
        where s.id = g.session_id
          and s.user_id = g.user_id
          and (s.not_after is null or s.not_after > now())
      )
  )
$$;

revoke execute on function private.has_valid_manager_access() from public, anon;
grant execute on function private.has_valid_manager_access() to authenticated, service_role;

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
  and private.has_valid_manager_access()
$$;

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
  and private.has_valid_manager_access()
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_manager()
$$;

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

  if not private.has_valid_manager_access() then
    raise exception 'MANAGER_ACCESS_REQUIRED';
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
