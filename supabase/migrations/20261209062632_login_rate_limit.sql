-- =====================================================================
-- MEEHOA TIME: Server-side login rate-limit backing table for employee-login
-- Accessed strictly via service_role in Edge Function; anon/authenticated have 0 access.
-- =====================================================================

create table if not exists public.login_rate_limits (
  id bigserial primary key,
  ip_hash text not null,
  employee_code text not null,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_login_rate_limits_ip_code_time
  on public.login_rate_limits (ip_hash, employee_code, attempted_at desc);

create index if not exists idx_login_rate_limits_ip_time
  on public.login_rate_limits (ip_hash, attempted_at desc);

alter table public.login_rate_limits enable row level security;

revoke all on table public.login_rate_limits from anon, authenticated;
revoke all on sequence public.login_rate_limits_id_seq from anon, authenticated;
