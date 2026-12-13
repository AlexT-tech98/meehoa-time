-- MEEHOA TIME — Migration: Defensive Hardening for Google Activation Auth
-- 1. Normalized exact equality lookup & storage check for approved_manager_email (no ILIKE wildcards)
-- 2. Verified session & grant revocation summary returned from public.revoke_user_sessions
-- 3. Atomic transactional RPCs (FOR UPDATE row locking) for activation link lifecycle,
--    claim, 1-time owner approval, rejection, unlink, and instant access revocation.

-- -----------------------------------------------------------------------------
-- 1. Enforce normalized exact-match approved_manager_email on public.profiles
-- -----------------------------------------------------------------------------

update public.profiles
set approved_manager_email = nullif(lower(btrim(approved_manager_email)), '')
where approved_manager_email is not null
  and approved_manager_email is distinct from nullif(lower(btrim(approved_manager_email)), '');

do $$ begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_approved_manager_email_normalized_chk'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_approved_manager_email_normalized_chk
      check (
        approved_manager_email is null
        or (
          approved_manager_email = lower(btrim(approved_manager_email))
          and approved_manager_email <> ''
          and position('%' in approved_manager_email) = 0
        )
      );
  end if;
end $$;

create or replace function public.find_active_managers_by_approved_email(p_email text)
returns table (
  id uuid,
  organization_id uuid,
  employee_code text,
  role text,
  active boolean,
  google_sub text,
  google_email text,
  approved_manager_email text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_norm text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if v_norm is null or position('@' in v_norm) = 0 then
    return;
  end if;

  return query
  select
    p.id,
    p.organization_id,
    p.employee_code,
    p.role::text,
    p.active,
    p.google_sub,
    p.google_email,
    p.approved_manager_email
  from public.profiles p
  where p.active = true
    and p.role in ('owner'::public.app_role, 'admin'::public.app_role)
    and p.approved_manager_email is not null
    and lower(btrim(p.approved_manager_email)) = v_norm
  limit 2;
end;
$$;

revoke all on function public.find_active_managers_by_approved_email(text) from public, anon, authenticated;
grant execute on function public.find_active_managers_by_approved_email(text) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Verified session & manager_access_grants revocation
-- -----------------------------------------------------------------------------

drop function if exists public.revoke_user_sessions(uuid);

create function public.revoke_user_sessions(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revoked_sessions integer := 0;
  v_revoked_grants integer := 0;
  v_remaining_sessions integer := 0;
  v_remaining_grants integer := 0;
begin
  if p_user_id is null then
    raise exception 'USER_ID_REQUIRED';
  end if;

  update auth.sessions
  set not_after = now() - interval '1 second'
  where user_id = p_user_id
    and (not_after is null or not_after > now() - interval '1 second');
  get diagnostics v_revoked_sessions = row_count;

  update public.manager_access_grants
  set revoked_at = now()
  where user_id = p_user_id
    and revoked_at is null;
  get diagnostics v_revoked_grants = row_count;

  select count(*)::integer into v_remaining_sessions
  from auth.sessions s
  where s.user_id = p_user_id
    and (s.not_after is null or s.not_after > now());

  select count(*)::integer into v_remaining_grants
  from public.manager_access_grants g
  where g.user_id = p_user_id
    and g.revoked_at is null
    and g.cf_access_exp > now();

  return jsonb_build_object(
    'revoked_sessions', v_revoked_sessions,
    'revoked_grants', v_revoked_grants,
    'active_sessions_remaining', v_remaining_sessions,
    'active_grants_remaining', v_remaining_grants,
    'verified', (v_remaining_sessions = 0 and v_remaining_grants = 0)
  );
end;
$$;

revoke all on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 3. Helper: serializable profile summary payload
-- -----------------------------------------------------------------------------

create or replace function private.google_profile_summary_jsonb(p public.profiles)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'organization_id', p.organization_id,
    'employee_code', p.employee_code,
    'full_name', p.full_name,
    'role', p.role::text,
    'active', p.active,
    'google_sub', p.google_sub,
    'google_email', p.google_email,
    'google_linked_at', p.google_linked_at,
    'approved_manager_email', p.approved_manager_email
  )
$$;

revoke all on function private.google_profile_summary_jsonb(public.profiles) from public, anon, authenticated;
grant execute on function private.google_profile_summary_jsonb(public.profiles) to service_role;

-- -----------------------------------------------------------------------------
-- 4. Atomic claim_staff_activation_link RPC
-- -----------------------------------------------------------------------------

create or replace function public.claim_staff_activation_link(
  p_token_hash text,
  p_google_sub text,
  p_google_email text,
  p_google_name text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_token_hash text := btrim(coalesce(p_token_hash, ''));
  v_google_sub text := btrim(coalesce(p_google_sub, ''));
  v_google_email text := lower(btrim(coalesce(p_google_email, '')));
  v_google_name text := nullif(btrim(coalesce(p_google_name, '')), '');
  v_profile_id uuid;
  v_profile public.profiles%rowtype;
  v_link public.staff_activation_links%rowtype;
  v_existing_req public.google_link_requests%rowtype;
  v_request_id uuid;
  v_updated_link_id uuid;
begin
  if v_token_hash = '' then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;
  if v_google_sub = '' or v_google_email = '' or position('@' in v_google_email) = 0 then
    return jsonb_build_object('ok', false, 'error', 'GOOGLE_IDENTITY_INCOMPLETE', 'http_status', 401);
  end if;

  select l.profile_id into v_profile_id
  from public.staff_activation_links l
  where l.token_hash = v_token_hash;

  if v_profile_id is null then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;

  -- Lock profile first, then activation link, matching all lifecycle RPCs to avoid deadlocks.
  select * into v_profile
  from public.profiles p
  where p.id = v_profile_id
  for update;

  select * into v_link
  from public.staff_activation_links l
  where l.token_hash = v_token_hash
  for update;

  if v_link.id is null or v_profile.id is null then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;

  -- Idempotent retry after transient network failure for the exact same Google identity while still pending.
  if v_link.status = 'used' and v_link.claimed_google_sub = v_google_sub then
    select * into v_existing_req
    from public.google_link_requests r
    where r.activation_link_id = v_link.id
      and r.google_sub = v_google_sub
      and r.status = 'pending'
    for update;

    if v_existing_req.id is not null and v_profile.active = true and v_profile.role = 'employee'::public.app_role and v_profile.google_sub is null then
      return jsonb_build_object(
        'ok', true,
        'already_claimed', true,
        'request_id', v_existing_req.id,
        'google_email', coalesce(v_existing_req.google_email, v_google_email)
      );
    end if;
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;

  if v_link.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;

  if v_link.expires_at <= v_now then
    update public.staff_activation_links
    set status = 'expired'
    where id = v_link.id
      and status = 'active';
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
  end if;

  if not v_profile.active then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_ACTIVE', 'http_status', 403);
  end if;
  if v_profile.role <> 'employee'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_EMPLOYEE_ONLY', 'http_status', 403);
  end if;
  if v_profile.google_sub is not null then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_ALREADY_LINKED_UNLINK_FIRST', 'http_status', 409);
  end if;

  if exists (select 1 from public.profiles p where p.google_sub = v_google_sub) then
    return jsonb_build_object('ok', false, 'error', 'GOOGLE_IDENTITY_ALREADY_BOUND', 'http_status', 409);
  end if;

  if exists (
    select 1 from public.google_link_requests r
    where r.google_sub = v_google_sub and r.status = 'pending'
  ) then
    return jsonb_build_object('ok', false, 'error', 'GOOGLE_IDENTITY_ALREADY_PENDING', 'http_status', 409);
  end if;

  if exists (
    select 1 from public.google_link_requests r
    where r.profile_id = v_profile.id and r.status = 'pending'
  ) then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_ALREADY_HAS_PENDING_REQUEST', 'http_status', 409);
  end if;

  begin
    update public.staff_activation_links
    set status = 'used',
        used_at = v_now,
        claimed_google_sub = v_google_sub,
        claimed_google_email = v_google_email
    where id = v_link.id
      and status = 'active'
      and expires_at > v_now
    returning id into v_updated_link_id;

    if v_updated_link_id is null then
      return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_INVALID_OR_EXPIRED', 'http_status', 400);
    end if;

    insert into public.google_link_requests (
      organization_id,
      profile_id,
      activation_link_id,
      google_sub,
      google_email,
      google_name,
      status,
      requested_at
    ) values (
      v_profile.organization_id,
      v_profile.id,
      v_link.id,
      v_google_sub,
      v_google_email,
      v_google_name,
      'pending',
      v_now
    )
    returning id into v_request_id;

    insert into public.google_identity_histories (
      organization_id,
      profile_id,
      action,
      new_google_sub,
      new_google_email,
      actor_id,
      reason
    ) values (
      v_profile.organization_id,
      v_profile.id,
      'link_claimed',
      v_google_sub,
      v_google_email,
      v_profile.id,
      'Nhân viên xác minh Google qua link kích hoạt 1 lần'
    );

    insert into public.audit_logs (
      organization_id,
      actor_id,
      action,
      entity_type,
      entity_id,
      metadata
    ) values (
      v_profile.organization_id,
      v_profile.id,
      'google_activation_claimed',
      'google_link_requests',
      v_request_id::text,
      jsonb_build_object(
        'profileId', v_profile.id,
        'activationLinkId', v_link.id,
        'googleEmail', v_google_email
      )
    );
  exception
    when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'GOOGLE_LINK_REQUEST_CONFLICT', 'http_status', 409);
  end;

  return jsonb_build_object(
    'ok', true,
    'already_claimed', false,
    'request_id', v_request_id,
    'google_email', v_google_email
  );
end;
$$;

revoke all on function public.claim_staff_activation_link(text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_staff_activation_link(text, text, text, text, timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 5. Atomic activation link creation & cancellation RPCs
-- -----------------------------------------------------------------------------

create or replace function public.create_staff_activation_link(
  p_organization_id uuid,
  p_actor_id uuid,
  p_profile_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_expires_in_hours integer default 24,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_token_hash text := btrim(coalesce(p_token_hash, ''));
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_link_id uuid;
begin
  if v_token_hash = '' then
    return jsonb_build_object('ok', false, 'error', 'TOKEN_HASH_REQUIRED', 'http_status', 400);
  end if;

  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role not in ('owner'::public.app_role, 'admin'::public.app_role) then
    return jsonb_build_object('ok', false, 'error', 'MANAGER_REQUIRED', 'http_status', 403);
  end if;

  select * into v_target
  from public.profiles p
  where p.id = p_profile_id
    and p.organization_id = p_organization_id
  for update;

  if v_target.id is null then
    return jsonb_build_object('ok', false, 'error', 'EMPLOYEE_NOT_FOUND', 'http_status', 404);
  end if;
  if not v_target.active then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_ACTIVE', 'http_status', 400);
  end if;
  if v_target.role <> 'employee'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_EMPLOYEE_ONLY', 'http_status', 403);
  end if;
  if v_target.google_sub is not null then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_ALREADY_LINKED_UNLINK_FIRST', 'http_status', 409);
  end if;

  update public.staff_activation_links
  set status = 'cancelled',
      cancelled_at = v_now,
      cancelled_by = p_actor_id
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'active';

  update public.google_link_requests
  set status = 'cancelled',
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_note = 'Tự động đóng khi cấp lại link kích hoạt mới'
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'pending';

  insert into public.staff_activation_links (
    organization_id,
    profile_id,
    token_hash,
    status,
    expires_at,
    created_by,
    created_at
  ) values (
    p_organization_id,
    v_target.id,
    v_token_hash,
    'active',
    p_expires_at,
    p_actor_id,
    v_now
  )
  returning id into v_link_id;

  insert into public.google_identity_histories (
    organization_id,
    profile_id,
    action,
    actor_id,
    reason
  ) values (
    p_organization_id,
    v_target.id,
    'link_created',
    p_actor_id,
    format('Tạo link kích hoạt hiệu lực %s giờ', coalesce(p_expires_in_hours, 24))
  );

  insert into public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_organization_id,
    p_actor_id,
    'create_activation_link',
    'staff_activation_links',
    v_link_id::text,
    jsonb_build_object(
      'profileId', v_target.id,
      'employeeCode', v_target.employee_code,
      'expiresAt', p_expires_at
    )
  );

  return jsonb_build_object(
    'ok', true,
    'link_id', v_link_id,
    'profile_id', v_target.id,
    'employee_code', v_target.employee_code
  );
end;
$$;

revoke all on function public.create_staff_activation_link(uuid, uuid, uuid, text, timestamptz, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.create_staff_activation_link(uuid, uuid, uuid, text, timestamptz, integer, timestamptz) to service_role;

create or replace function public.cancel_staff_activation_links(
  p_organization_id uuid,
  p_actor_id uuid,
  p_profile_id uuid,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_cancelled_links integer := 0;
begin
  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role not in ('owner'::public.app_role, 'admin'::public.app_role) then
    return jsonb_build_object('ok', false, 'error', 'MANAGER_REQUIRED', 'http_status', 403);
  end if;

  select * into v_target
  from public.profiles p
  where p.id = p_profile_id
    and p.organization_id = p_organization_id
  for update;

  if v_target.id is null then
    return jsonb_build_object('ok', false, 'error', 'EMPLOYEE_NOT_FOUND', 'http_status', 404);
  end if;
  if v_target.role <> 'employee'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_EMPLOYEE_ONLY', 'http_status', 403);
  end if;

  update public.staff_activation_links
  set status = 'cancelled',
      cancelled_at = v_now,
      cancelled_by = p_actor_id
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'active';
  get diagnostics v_cancelled_links = row_count;

  update public.google_link_requests
  set status = 'cancelled',
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_note = 'Quản lý hủy link và yêu cầu đang mở'
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'pending';

  insert into public.google_identity_histories (
    organization_id,
    profile_id,
    action,
    actor_id,
    reason
  ) values (
    p_organization_id,
    v_target.id,
    'link_cancelled',
    p_actor_id,
    'Quản lý hủy link kích hoạt đang mở'
  );

  insert into public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_organization_id,
    p_actor_id,
    'cancel_activation_link',
    'profiles',
    v_target.id::text,
    jsonb_build_object(
      'employeeCode', v_target.employee_code,
      'cancelledCount', v_cancelled_links
    )
  );

  return jsonb_build_object(
    'ok', true,
    'profile_id', v_target.id,
    'cancelled_count', v_cancelled_links
  );
end;
$$;

revoke all on function public.cancel_staff_activation_links(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.cancel_staff_activation_links(uuid, uuid, uuid, timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Atomic approve_staff_google_link & reject_staff_google_link RPCs
-- -----------------------------------------------------------------------------

create or replace function public.approve_staff_google_link(
  p_organization_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_note text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_actor public.profiles%rowtype;
  v_target_id uuid;
  v_profile public.profiles%rowtype;
  v_req public.google_link_requests%rowtype;
begin
  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role <> 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL', 'http_status', 403);
  end if;

  select r.profile_id into v_target_id
  from public.google_link_requests r
  where r.organization_id = p_organization_id
    and r.id = p_request_id;

  if v_target_id is null then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_FOUND', 'http_status', 404);
  end if;

  select * into v_profile
  from public.profiles p
  where p.id = v_target_id
    and p.organization_id = p_organization_id
  for update;

  select * into v_req
  from public.google_link_requests r
  where r.organization_id = p_organization_id
    and r.id = p_request_id
  for update;

  if v_req.id is null then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_FOUND', 'http_status', 404);
  end if;
  if v_profile.id is null then
    return jsonb_build_object('ok', false, 'error', 'EMPLOYEE_NOT_FOUND', 'http_status', 404);
  end if;

  -- Idempotent retry / double-click guard: if already approved for the exact same profile + google_sub,
  -- return success cleanly so caller can verify unbanAuthUser without duplicating audit/history.
  if v_req.status = 'approved'
     and v_profile.active = true
     and v_profile.role = 'employee'::public.app_role
     and v_profile.google_sub = v_req.google_sub then
    return jsonb_build_object(
      'ok', true,
      'already_approved', true,
      'request_id', v_req.id,
      'profile', private.google_profile_summary_jsonb(v_profile)
    );
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_PENDING', 'http_status', 400);
  end if;
  if not v_profile.active then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_ACTIVE', 'http_status', 400);
  end if;
  if v_profile.role <> 'employee'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'ACTIVATION_LINK_EMPLOYEE_ONLY', 'http_status', 403);
  end if;
  if v_profile.google_sub is not null then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_ALREADY_LINKED_UNLINK_FIRST', 'http_status', 409);
  end if;

  if exists (
    select 1 from public.profiles p
    where p.google_sub = v_req.google_sub
      and p.id <> v_profile.id
  ) then
    return jsonb_build_object('ok', false, 'error', 'GOOGLE_IDENTITY_ALREADY_BOUND', 'http_status', 409);
  end if;

  begin
    perform set_config('meehoa.allow_google_identity_update', 'on', true);

    update public.profiles
    set google_sub = v_req.google_sub,
        google_email = v_req.google_email,
        google_linked_at = v_now,
        google_linked_by = p_actor_id,
        updated_at = v_now
    where id = v_profile.id
      and organization_id = p_organization_id
    returning * into v_profile;

    update public.google_link_requests
    set status = 'approved',
        reviewed_by = p_actor_id,
        reviewed_at = v_now,
        review_note = v_note
    where id = v_req.id
      and organization_id = p_organization_id
      and status = 'pending';

    update public.staff_activation_links
    set status = 'cancelled',
        cancelled_at = v_now,
        cancelled_by = p_actor_id
    where organization_id = p_organization_id
      and profile_id = v_profile.id
      and status = 'active';

    insert into public.google_identity_histories (
      organization_id,
      profile_id,
      action,
      new_google_sub,
      new_google_email,
      actor_id,
      reason
    ) values (
      p_organization_id,
      v_profile.id,
      'link_approved',
      v_req.google_sub,
      v_req.google_email,
      p_actor_id,
      coalesce(v_note, 'Chủ tiệm xác nhận liên kết Google 1 lần')
    );

    insert into public.audit_logs (
      organization_id,
      actor_id,
      action,
      entity_type,
      entity_id,
      metadata
    ) values (
      p_organization_id,
      p_actor_id,
      'approve_google_link',
      'profiles',
      v_profile.id::text,
      jsonb_build_object(
        'requestId', v_req.id,
        'employeeCode', v_profile.employee_code,
        'googleEmail', v_req.google_email
      )
    );
  exception
    when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'GOOGLE_IDENTITY_ALREADY_BOUND', 'http_status', 409);
  end;

  return jsonb_build_object(
    'ok', true,
    'already_approved', false,
    'request_id', v_req.id,
    'profile', private.google_profile_summary_jsonb(v_profile)
  );
end;
$$;

revoke all on function public.approve_staff_google_link(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.approve_staff_google_link(uuid, uuid, uuid, text, timestamptz) to service_role;

create or replace function public.reject_staff_google_link(
  p_organization_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_note text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_actor public.profiles%rowtype;
  v_target_id uuid;
  v_req public.google_link_requests%rowtype;
begin
  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role <> 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL', 'http_status', 403);
  end if;

  select r.profile_id into v_target_id
  from public.google_link_requests r
  where r.organization_id = p_organization_id
    and r.id = p_request_id;

  if v_target_id is null then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_FOUND', 'http_status', 404);
  end if;

  perform 1
  from public.profiles p
  where p.id = v_target_id
    and p.organization_id = p_organization_id
  for update;

  select * into v_req
  from public.google_link_requests r
  where r.organization_id = p_organization_id
    and r.id = p_request_id
  for update;

  if v_req.id is null then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_FOUND', 'http_status', 404);
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'LINK_REQUEST_NOT_PENDING', 'http_status', 400);
  end if;

  update public.google_link_requests
  set status = 'rejected',
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_note = v_note
  where id = v_req.id
    and organization_id = p_organization_id
    and status = 'pending';

  insert into public.google_identity_histories (
    organization_id,
    profile_id,
    action,
    new_google_sub,
    new_google_email,
    actor_id,
    reason
  ) values (
    p_organization_id,
    v_req.profile_id,
    'link_rejected',
    v_req.google_sub,
    v_req.google_email,
    p_actor_id,
    coalesce(v_note, 'Chủ tiệm từ chối yêu cầu liên kết Google')
  );

  insert into public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_organization_id,
    p_actor_id,
    'reject_google_link',
    'google_link_requests',
    v_req.id::text,
    jsonb_build_object(
      'profileId', v_req.profile_id,
      'googleEmail', v_req.google_email
    )
  );

  return jsonb_build_object(
    'ok', true,
    'request_id', v_req.id,
    'status', 'rejected'
  );
end;
$$;

revoke all on function public.reject_staff_google_link(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.reject_staff_google_link(uuid, uuid, uuid, text, timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Atomic unlink_staff_google_identity & revoke_staff_access_record RPCs
-- -----------------------------------------------------------------------------

create or replace function public.unlink_staff_google_identity(
  p_organization_id uuid,
  p_actor_id uuid,
  p_profile_id uuid,
  p_reason text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Chủ tiệm gỡ Gmail cũ để liên kết tài khoản Google mới');
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_old_sub text;
  v_old_email text;
begin
  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role <> 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'OWNER_REQUIRED_FOR_GOOGLE_REVOKE', 'http_status', 403);
  end if;

  select * into v_target
  from public.profiles p
  where p.id = p_profile_id
    and p.organization_id = p_organization_id
  for update;

  if v_target.id is null then
    return jsonb_build_object('ok', false, 'error', 'EMPLOYEE_NOT_FOUND', 'http_status', 404);
  end if;
  if v_target.id = p_actor_id or v_target.role = 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'CANNOT_UNLINK_OWNER', 'http_status', 400);
  end if;

  v_old_sub := v_target.google_sub;
  v_old_email := v_target.google_email;

  update public.staff_activation_links
  set status = 'cancelled',
      cancelled_at = v_now,
      cancelled_by = p_actor_id
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'active';

  update public.google_link_requests
  set status = 'cancelled',
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_note = v_reason
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'pending';

  perform set_config('meehoa.allow_google_identity_update', 'on', true);

  update public.profiles
  set google_sub = null,
      google_email = null,
      google_linked_at = null,
      google_linked_by = null,
      updated_at = v_now
  where id = v_target.id
    and organization_id = p_organization_id
  returning * into v_target;

  insert into public.google_identity_histories (
    organization_id,
    profile_id,
    action,
    old_google_sub,
    old_google_email,
    actor_id,
    reason
  ) values (
    p_organization_id,
    v_target.id,
    'google_unlinked',
    v_old_sub,
    v_old_email,
    p_actor_id,
    v_reason
  );

  insert into public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_organization_id,
    p_actor_id,
    'unlink_google_for_rebind',
    'profiles',
    v_target.id::text,
    jsonb_build_object(
      'employeeCode', v_target.employee_code,
      'oldGoogleEmail', v_old_email,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'ok', true,
    'profile', private.google_profile_summary_jsonb(v_target)
  );
end;
$$;

revoke all on function public.unlink_staff_google_identity(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.unlink_staff_google_identity(uuid, uuid, uuid, text, timestamptz) to service_role;

create or replace function public.revoke_staff_access_record(
  p_organization_id uuid,
  p_actor_id uuid,
  p_profile_id uuid,
  p_reason text default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Chủ tiệm thu hồi quyền truy cập nhân sự');
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_old_sub text;
  v_old_email text;
begin
  select * into v_actor
  from public.profiles p
  where p.id = p_actor_id
    and p.organization_id = p_organization_id;

  if v_actor.id is null or not v_actor.active or v_actor.role <> 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'OWNER_REQUIRED_FOR_GOOGLE_REVOKE', 'http_status', 403);
  end if;

  select * into v_target
  from public.profiles p
  where p.id = p_profile_id
    and p.organization_id = p_organization_id
  for update;

  if v_target.id is null then
    return jsonb_build_object('ok', false, 'error', 'EMPLOYEE_NOT_FOUND', 'http_status', 404);
  end if;
  if v_target.id = p_actor_id then
    return jsonb_build_object('ok', false, 'error', 'CANNOT_REVOKE_SELF', 'http_status', 400);
  end if;
  if v_target.role = 'owner'::public.app_role then
    return jsonb_build_object('ok', false, 'error', 'CANNOT_REVOKE_OWNER', 'http_status', 403);
  end if;

  v_old_sub := v_target.google_sub;
  v_old_email := v_target.google_email;

  update public.staff_activation_links
  set status = 'cancelled',
      cancelled_at = v_now,
      cancelled_by = p_actor_id
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'active';

  update public.google_link_requests
  set status = 'cancelled',
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_note = v_reason
  where organization_id = p_organization_id
    and profile_id = v_target.id
    and status = 'pending';

  perform set_config('meehoa.allow_google_identity_update', 'on', true);

  update public.profiles
  set google_sub = null,
      google_email = null,
      google_linked_at = null,
      google_linked_by = null,
      approved_manager_email = null,
      active = false,
      updated_at = v_now
  where id = v_target.id
    and organization_id = p_organization_id
  returning * into v_target;

  insert into public.google_identity_histories (
    organization_id,
    profile_id,
    action,
    old_google_sub,
    old_google_email,
    actor_id,
    reason
  ) values (
    p_organization_id,
    v_target.id,
    'staff_revoked',
    v_old_sub,
    v_old_email,
    p_actor_id,
    v_reason
  );

  insert into public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_organization_id,
    p_actor_id,
    'revoke_staff_access',
    'profiles',
    v_target.id::text,
    jsonb_build_object(
      'employeeCode', v_target.employee_code,
      'oldGoogleEmail', v_old_email,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'ok', true,
    'profile', private.google_profile_summary_jsonb(v_target)
  );
end;
$$;

revoke all on function public.revoke_staff_access_record(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.revoke_staff_access_record(uuid, uuid, uuid, text, timestamptz) to service_role;
