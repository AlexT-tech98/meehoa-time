-- MEEHOA TIME — Dữ liệu giả (Synthetic Sandbox Seed) cho môi trường thử Google OAuth CÁCH LY
-- CẢNH BÁO AN TOÀN: CHỈ chạy trên dự án Supabase sandbox thử riêng, TUYỆT ĐỐI KHÔNG chạy trên kuawjxyzmbdnrrzbadob.
-- Bắt buộc mở khóa guard trong phiên chạy bằng:
--   select set_config('meehoa.allow_synthetic_seed', 'yes_isolated_sandbox', true);
-- trước khi thực thi phần seed bên dưới (hoặc chạy trong cùng transaction).

do $$
declare
  v_org_id uuid := 'e0000000-0000-4000-8000-000000000001';
  v_loc_id uuid := 'e0000000-0000-4000-8000-000000000002';
  v_owner_id uuid := 'e0000000-0000-4000-8000-000000000011';
  v_nv1_id uuid := 'e0000000-0000-4000-8000-000000000012';
  v_nv2_id uuid := 'e0000000-0000-4000-8000-000000000013';
  v_shift1_id uuid := 'e0000000-0000-4000-8000-000000000021';
  v_shift2_id uuid := 'e0000000-0000-4000-8000-000000000022';
  v_period_id uuid := 'e0000000-0000-4000-8000-000000000031';
  v_wage1_id uuid := 'e0000000-0000-4000-8000-000000000041';
  v_wage2_id uuid := 'e0000000-0000-4000-8000-000000000042';
  v_has_full_gotrue_cols boolean := false;
  v_owner_test_email text := lower(btrim(coalesce(
    nullif(current_setting('meehoa.sandbox_owner_email', true), ''),
    'owner.sandbox.test@example.com'
  )));
begin
  if coalesce(current_setting('meehoa.allow_synthetic_seed', true), '') <> 'yes_isolated_sandbox' then
    raise exception 'SANDBOX_SEED_GUARD_BLOCKED: Thao tac bi chan vi thieu co meehoa.allow_synthetic_seed = yes_isolated_sandbox';
  end if;

  -- Nếu anh truyền meehoa.sandbox_owner_email hoặc sửa trực tiếp email giả dưới đây bằng Dashboard sandbox,
  -- ràng buộc này đảm bảo email luôn viết thường, không rỗng và không chứa ký tự đại diện.
  if v_owner_test_email = '' or position('@' in v_owner_test_email) = 0 or position('%' in v_owner_test_email) > 0 then
    raise exception 'INVALID_SANDBOX_OWNER_EMAIL';
  end if;

  insert into public.organizations (id, name, timezone, currency)
  values (v_org_id, 'MEEHOA TIME SANDBOX (TEST ONLY)', 'Asia/Ho_Chi_Minh', 'VND')
  on conflict (id) do nothing;

  insert into public.locations (id, organization_id, name, latitude, longitude, radius_meters, active)
  values (v_loc_id, v_org_id, 'Cua hang Thu Nghiem (Sandbox)', 10.7932193, 106.7037517, 150, true)
  on conflict (id) do nothing;

  insert into public.settings (
    organization_id,
    grace_minutes,
    require_geofence,
    require_ot_approval,
    hold_incomplete_attendance,
    standard_monthly_days,
    standard_daily_hours,
    rounding_minutes,
    max_gps_accuracy_meters
  ) values (
    v_org_id, 5, true, true, true, 26, 8, 5, 150
  )
  on conflict (organization_id) do nothing;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'auth'
      and table_name = 'users'
      and column_name = 'aud'
  ) into v_has_full_gotrue_cols;

  if v_has_full_gotrue_cols then
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, banned_until, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    ) values
      (
        v_owner_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'ql_test_01@auth.meehoasg.com', '', now(), null,
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'organization_id', v_org_id, 'role', 'owner'),
        jsonb_build_object('full_name', 'Chu Tiem Thu (Sandbox)'),
        now(), now()
      ),
      (
        v_nv1_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'unbound-sandbox-nv01@auth.meehoasg.com', '', now(), now() + interval '100 years',
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'organization_id', v_org_id, 'role', 'employee'),
        jsonb_build_object('full_name', 'Nhan Vien Thu 01 (Sandbox)'),
        now(), now()
      ),
      (
        v_nv2_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'unbound-sandbox-nv02@auth.meehoasg.com', '', now(), now() + interval '100 years',
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'organization_id', v_org_id, 'role', 'employee'),
        jsonb_build_object('full_name', 'Nhan Vien Thu 02 (Sandbox)'),
        now(), now()
      )
    on conflict (id) do nothing;
  else
    insert into auth.users (id, email, banned_until)
    values
      (v_owner_id, 'ql_test_01@auth.meehoasg.com', null),
      (v_nv1_id, 'unbound-sandbox-nv01@auth.meehoasg.com', now() + interval '100 years'),
      (v_nv2_id, 'unbound-sandbox-nv02@auth.meehoasg.com', now() + interval '100 years')
    on conflict (id) do nothing;
  end if;

  -- Hồ sơ giả: 1 Chủ tiệm thử + 2 Nhân viên thử CHƯA gắn Gmail và ĐANG KHÓA cho tới khi duyệt 1 lần
  insert into public.profiles (
    id, organization_id, employee_code, full_name, email, role, active,
    payroll_type, hourly_rate, monthly_salary, effective_date, location_id,
    google_sub, google_email, approved_manager_email
  ) values
    (
      v_owner_id, v_org_id, 'QL_TEST_01', 'Chu Tiem Thu (Sandbox)',
      'ql_test_01@auth.meehoasg.com', 'owner', true,
      'monthly', 0, 0, '2026-12-01', v_loc_id,
      null, null, v_owner_test_email
    ),
    (
      v_nv1_id, v_org_id, 'NV_TEST_01', 'Nhan Vien Thu 01 (Sandbox)',
      'unbound-sandbox-nv01@auth.meehoasg.com', 'employee', true,
      'hourly', 35000, 0, '2026-12-01', v_loc_id,
      null, null, null
    ),
    (
      v_nv2_id, v_org_id, 'NV_TEST_02', 'Nhan Vien Thu 02 (Sandbox)',
      'unbound-sandbox-nv02@auth.meehoasg.com', 'employee', true,
      'monthly', 0, 9000000, '2026-12-01', v_loc_id,
      null, null, null
    )
  on conflict (id) do nothing;

  insert into public.wage_histories (
    id, organization_id, employee_id, payroll_type, hourly_rate, monthly_salary,
    effective_date, note, created_by
  ) values
    (v_wage1_id, v_org_id, v_nv1_id, 'hourly', 35000, 0, '2026-12-01', 'Khoi tao du lieu gia sandbox NV_TEST_01', v_owner_id),
    (v_wage2_id, v_org_id, v_nv2_id, 'monthly', 0, 9000000, '2026-12-01', 'Khoi tao du lieu gia sandbox NV_TEST_02', v_owner_id)
  on conflict (id) do nothing;

  insert into public.shifts (
    id, organization_id, employee_id, location_id, starts_at, ends_at,
    break_minutes, note, status, regular_minutes, overtime_minutes, pending_minutes, source
  ) values
    (
      v_shift1_id, v_org_id, v_nv1_id, v_loc_id,
      '2026-12-12T01:00:00Z', '2026-12-12T05:00:00Z',
      0, 'Ca gia thu nghiem NV_TEST_01', 'completed', 240, 0, 0, 'sandbox_seed'
    ),
    (
      v_shift2_id, v_org_id, v_nv2_id, v_loc_id,
      '2026-12-12T06:00:00Z', '2026-12-12T10:00:00Z',
      0, 'Ca gia thu nghiem NV_TEST_02', 'completed', 240, 0, 0, 'sandbox_seed'
    )
  on conflict (id) do nothing;

  insert into public.attendance_events (
    organization_id, employee_id, shift_id, event, occurred_at,
    within_geofence, idempotency_key, exception_note
  ) values
    (v_org_id, v_nv1_id, v_shift1_id, 'check_in', '2026-12-12T01:00:00Z', true, 'sandbox-seed-nv01-in', 'Du lieu gia sandbox'),
    (v_org_id, v_nv1_id, v_shift1_id, 'check_out', '2026-12-12T05:00:00Z', true, 'sandbox-seed-nv01-out', 'Du lieu gia sandbox')
  on conflict (idempotency_key) do nothing;

  insert into public.payroll_periods (id, organization_id, starts_on, ends_on, status)
  values (v_period_id, v_org_id, '2026-12-01', '2026-12-31', 'draft')
  on conflict (organization_id, starts_on, ends_on) do nothing;

  insert into public.payroll_lines (
    period_id, organization_id, employee_id, regular_minutes, overtime_minutes,
    pending_minutes, base_amount, adjustment_amount, pending_amount, confidence
  ) values
    (v_period_id, v_org_id, v_nv1_id, 240, 0, 0, 140000, 0, 0, 'ready'),
    (v_period_id, v_org_id, v_nv2_id, 240, 0, 0, 346154, 0, 0, 'ready')
  on conflict (period_id, employee_id) do nothing;
end $$;
