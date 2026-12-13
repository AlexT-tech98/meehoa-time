-- MEEHOA TIME — Migration: Passwordless Google Sign-In, One-Time Activation Links & Instant Revocation
-- Strictly additive & idempotent; never alters attendance/payroll formulas or relaxes existing manager guards.

-- -----------------------------------------------------------------------------
-- 1. Extend public.profiles with 1-to-1 Google OIDC identity & manager allowlist
-- -----------------------------------------------------------------------------

alter table public.profiles
  add column if not exists google_sub text,
  add column if not exists google_email text,
  add column if not exists google_linked_at timestamptz,
  add column if not exists google_linked_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_manager_email text;

create unique index if not exists profiles_google_sub_unique_idx
  on public.profiles (google_sub)
  where google_sub is not null;

create unique index if not exists profiles_approved_manager_email_unique_idx
  on public.profiles (lower(approved_manager_email))
  where approved_manager_email is not null and active = true;

do $$ begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_approved_manager_email_role_chk'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_approved_manager_email_role_chk
      check (
        approved_manager_email is null
        or role in ('owner'::public.app_role, 'admin'::public.app_role)
      );
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Single-use, expiring, SHA-256-hashed per-employee activation links
--    (Accessed strictly via service_role in Edge Functions; 0 client privileges)
-- -----------------------------------------------------------------------------

create table if not exists public.staff_activation_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  status text not null default 'active' check (status in ('active', 'used', 'cancelled', 'expired')),
  expires_at timestamptz not null,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id) on delete set null,
  claimed_google_sub text,
  claimed_google_email text
);

create unique index if not exists idx_staff_activation_links_one_active
  on public.staff_activation_links (profile_id)
  where status = 'active';

create index if not exists idx_staff_activation_links_org_created
  on public.staff_activation_links (organization_id, created_at desc);

alter table public.staff_activation_links enable row level security;

revoke all on table public.staff_activation_links from public, anon, authenticated;
grant all on table public.staff_activation_links to service_role;

-- -----------------------------------------------------------------------------
-- 3. Pending Google identity link requests awaiting 1-time Owner approval
--    (Accessed strictly via service_role; 0 client privileges)
-- -----------------------------------------------------------------------------

create table if not exists public.google_link_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  activation_link_id uuid not null references public.staff_activation_links(id) on delete restrict,
  google_sub text not null,
  google_email text not null,
  google_name text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text
);

create unique index if not exists idx_google_link_requests_one_pending_profile
  on public.google_link_requests (profile_id)
  where status = 'pending';

create unique index if not exists idx_google_link_requests_one_pending_sub
  on public.google_link_requests (google_sub)
  where status = 'pending';

create index if not exists idx_google_link_requests_org_status
  on public.google_link_requests (organization_id, status, requested_at desc);

alter table public.google_link_requests enable row level security;

revoke all on table public.google_link_requests from public, anon, authenticated;
grant all on table public.google_link_requests to service_role;

-- -----------------------------------------------------------------------------
-- 4. Immutable Google identity & revocation audit history
-- -----------------------------------------------------------------------------

create table if not exists public.google_identity_histories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (
    action in (
      'link_created',
      'link_cancelled',
      'link_claimed',
      'link_approved',
      'link_rejected',
      'google_unlinked',
      'staff_revoked'
    )
  ),
  old_google_sub text,
  new_google_sub text,
  old_google_email text,
  new_google_email text,
  actor_id uuid references public.profiles(id) on delete set null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_google_identity_histories_org_created
  on public.google_identity_histories (organization_id, created_at desc);

create index if not exists idx_google_identity_histories_profile_created
  on public.google_identity_histories (profile_id, created_at desc);

alter table public.google_identity_histories enable row level security;

revoke all on table public.google_identity_histories from public, anon, authenticated;
grant select on table public.google_identity_histories to authenticated;
grant all on table public.google_identity_histories to service_role;

drop policy if exists google_identity_histories_read on public.google_identity_histories;
create policy google_identity_histories_read on public.google_identity_histories
  for select to authenticated
  using (
    organization_id = private.current_org()
    and private.is_manager()
  );

-- -----------------------------------------------------------------------------
-- 5. Instant session revocation & Google identity mutation protection
-- -----------------------------------------------------------------------------

create or replace function private.has_live_auth_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.sessions s
    where s.id = private.current_session_id()
      and s.user_id = (select auth.uid())
      and (s.not_after is null or s.not_after > now())
  )
$$;

revoke execute on function private.has_live_auth_session() from public, anon;
grant execute on function private.has_live_auth_session() to authenticated, service_role;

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
    and private.has_live_auth_session()
  limit 1
$$;

revoke execute on function private.current_org() from public, anon;
grant execute on function private.current_org() to authenticated;

create or replace function public.revoke_user_sessions(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.sessions
  set not_after = now()
  where user_id = p_user_id
    and (not_after is null or not_after > now());

  update public.manager_access_grants
  set revoked_at = now()
  where user_id = p_user_id
    and revoked_at is null;
end;
$$;

revoke all on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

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

  if new.google_sub is distinct from old.google_sub
     or new.google_email is distinct from old.google_email
     or new.google_linked_at is distinct from old.google_linked_at
     or new.google_linked_by is distinct from old.google_linked_by
     or new.approved_manager_email is distinct from old.approved_manager_email then
    if coalesce(current_setting('meehoa.allow_google_identity_update', true), '') <> 'on' then
      raise exception 'USE_ADMIN_STAFF_GOOGLE_ACTION';
    end if;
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
