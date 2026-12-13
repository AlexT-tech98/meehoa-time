-- MEEHOA TIME — Migration: Ended-Session Check for admin-staff Edge Function
-- Ensures admin-staff verifies both an active manager_access_grants row AND a live
-- auth.sessions row, matching SQL private.has_valid_manager_access().

create or replace function public.verify_manager_access_session(
  p_session_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.manager_access_grants g
    join auth.sessions s
      on s.id = g.session_id
     and s.user_id = g.user_id
    where g.session_id = p_session_id
      and g.user_id = p_user_id
      and g.revoked_at is null
      and g.cf_access_exp > now()
      and (s.not_after is null or s.not_after > now())
  )
$$;

revoke all on function public.verify_manager_access_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.verify_manager_access_session(uuid, uuid) to service_role;
