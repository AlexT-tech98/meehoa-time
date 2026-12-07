# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Local + PostgreSQL)

> **Kết luận trạng thái:** **CHƯA ĐẠT / CÒN CHẶN** để báo *"sẵn sàng deploy"* vì chưa dựng và kiểm chứng được kho Supabase đích sạch trong nhóm `MEEHOA TIME` (`supabase_mcp` OAuth chưa có quyền vào org `MEEHOA TIME`, và suất Free `2/2` hiện bị dự án cũ `lhgjyujbodxsdnbttkln` chiếm dụng). Chưa thử nghiệm trên iPhone thật với GPS ngoài thực địa hay chạy song song tại tiệm.

---

## 1. Bảng phân tách phạm vi kiểm chứng

| Hạng mục | Thực hiện trên | Kết quả | Phần CHƯA kiểm chứng được |
|---|---|---|---|
| **SQL Schema, RLS, Triggers & RPCs** | **PostgreSQL 17 thật** qua PGlite (`verify-sql.mjs`, không dùng mock DB) trên cả 2 luồng: **DB A** (`00_FULL_SETUP_MEEHOA_V1.sql` + `202612070001`) và **DB B** (toàn bộ 7 file `supabase/migrations/*.sql`) | **Đạt 10/10 nhóm kiểm tra** cho cả DB A & DB B (`exit code 0`) | Chưa chạy trên project Supabase Hosted thật trong org `MEEHOA TIME`; chưa test Edge Function `employee-login` / `admin-staff` runtime với Supabase Auth thật |
| **Logic thời gian, luồng dữ liệu & kịch bản chấp nhận** | **Vitest** (`npm test`: `time-engine.test.ts`, `data-service.test.ts`, `acceptance-scenarios.test.ts`) dùng mock adapter | **37/37 PASS** | Mock store chạy in-memory trong Node, không thay thế Supabase Auth/Realtime thật |
| **Lint, TypeScript & Build tĩnh sạch mock** | `oxlint`, `tsc --noEmit`, `vite build:static` (`VITE_SUPABASE_URL` / `ANON_KEY` giả lập env CI) | **0 lỗi / 0 cảnh báo**; `dist_static/assets/` sạch 100% không chứa `mock-acceptance-store` hay dữ liệu giả | Chưa test build với URL/Key kho sạch thật |
| **Giao diện Desktop & Mobile trình duyệt** | Chrome/WebView tại `http://127.0.0.1:4173/` (`390×844` & `1280×800`, chế độ `VITE_MOCK_ACCEPTANCE=1`) | **Đạt các kiểm tra UI/layout/payroll/CSV**, 0 console/page error | Nút `Bấm Check-in bằng GPS` gặp timeout GPS do WebView không hỗ trợ `setGeolocation` → luồng bấm Check-in/Check-out thực tế & persistence sau reload trên trình duyệt **chưa bấm thông hoàn toàn**, cần test trên iPhone Safari HTTPS thật |

---

## 2. Kết quả kiểm chứng trên PostgreSQL 17 thật (PGlite — DB A & DB B)

Kiểm chứng với vai trò `anon` và `authenticated` (`SET LOCAL ROLE`, thiết lập `request.jwt.claim.sub` theo `auth.uid()` cho `QL01`, `NV01`, `NV02`), tái tạo quyền mặc định của Supabase trên schema `public` trước khi chạy SQL:

1. **Hàm & quá tải (`pg_proc` & ACL):** Xác nhận chỉ còn duy nhất 1 hàm `public.capture_attendance` (chữ ký 9 tham số; hàm 6 tham số cũ từ `202609160002_functions.sql` đã bị `DROP`). Hàm `public.bootstrap_organization` tồn tại trên cả **DB A** và **DB B**, bị từ chối khi gọi từ `anon` hoặc `authenticated` (`permission denied`), chỉ chạy thành công dưới quyền quản trị/`service_role`.
2. **Sửa lỗi chuỗi `migrations/` sạch (`DB_B_MIGRATIONS_CHAIN`):** Lần chạy đầu phát hiện `202610020001_production_readiness.sql:626` gọi trần `revoke execute on function public.bootstrap_organization(...)` khiến chuỗi migration trên kho trống thất bại trước khi tới `202612070001`. Đã bọc trong khối `do $$ ... exception when undefined_function then null; end $$;`, sau đó **DB B** chạy thông suốt 7/7 file và vượt 10/10 nhóm kiểm tra.
3. **Chặn chèn trực tiếp `attendance_events`:** Tài khoản `NV01` (`authenticated`) gọi `INSERT INTO public.attendance_events` bị từ chối (`permission denied`), bắt buộc phải đi qua RPC `capture_attendance`.
4. **Geofence, độ chính xác GPS & thứ tự chấm công:**
   - Từ chối check-out trước khi check-in (`CHECK_IN_REQUIRED`).
   - Từ chối tọa độ ngoài bán kính 120m (`OUTSIDE_GEOFENCE`).
   - Từ chối độ chính xác GPS kém 250m > 150m (`GPS_ACCURACY_TOO_LOW`).
   - Lưu `within_geofence = true` tính toán phía server khi hợp lệ.
5. **Chống trùng lượt (`p_idempotency_key`):** Gọi lại `capture_attendance` cùng `p_idempotency_key` cho cả `check_in` và `check_out` trả về đúng UUID bản ghi cũ, `count(*) attendance_events` không tăng.
6. **Ca qua nửa đêm & ranh giới múi giờ `Asia/Ho_Chi_Minh` (`+07:00`):** Kiểm chứng thành công ca `22:00 — 02:00 (+1 ngày)` chấm công qua nửa đêm (`capture_attendance` check-in & check-out, `CANNOT_APPROVE_LATE_WITHOUT_CHECK_OUT` trước khi check-out), và ca đầu tháng `YYYY-MM-01 00:30+07` (= ngày cuối tháng trước `17:30Z` UTC) được `refresh_payroll_period` gom đúng vào kỳ tháng hiện tại.
7. **Duyệt/Từ chối tăng ca (`review_overtime`):**
   - Nhân viên tự duyệt bị chặn (`PERMISSION_DENIED_NOT_MANAGER`).
   - Duyệt `60` phút trên ca 4h có OT chờ 90p → `overtime_minutes = 60`, `pending_minutes = 0`.
   - Từ chối `45` phút OT → `overtime_minutes = 0`, `pending_minutes = 0`.
8. **Quên chấm công, giải trình & bảo toàn giờ chấm gốc:**
   - Ca đã qua chỉ có `check_in` (`08:02+07`) bị `refresh_payroll_period` gắn cờ `missing_check_out`, giữ `240` phút vào `pending_minutes`, đặt `confidence = 'pending'` và chặn khóa kỳ (`PAYROLL_HAS_PENDING_ITEMS`).
   - Sau khi `NV01` gửi `explanations` và `QL01` duyệt `review_explanation('approved', 08:02+07, 12:00+07)`, ca được tính `238` phút thường, đồng thời timestamp gốc trong `attendance_events` **vẫn giữ nguyên `08:02+07` (không bị sửa hoặc chèn lượt check-out giả)**.
9. **Bất biến ca đã chấm & Cô lập RLS:**
   - Sửa giờ hoặc xóa ca đã có `attendance_events` bị chặn (`PUNCHED_SHIFT_IMMUTABLE` / `PUNCHED_SHIFT_SCHEDULE_IMMUTABLE`); xóa ca chưa chấm thành công.
   - `NV01` truy vấn `profiles`, `payroll_lines`, `wage_histories` chỉ thấy bản ghi của chính mình; `audit_logs` trả `0` dòng; `NV02` truy vấn `payroll_lines` của `NV01` trả `0` dòng.
10. **Đối chiếu số tiền VNĐ & Khóa kỳ (`lock_payroll_period`):**
    - `NV01` (`25.000đ/h`, `718` phút thường + `60` phút OT đã duyệt × 1.5): `regular_amount = 299.167đ`, `overtime_amount = 37.500đ`, `base_amount = 336.667đ` — khớp chính xác công thức tính tay.
    - `NV02` (`7.800.000đ/tháng`, ca ranh giới UTC+7 `240` phút thường): `base_amount = round((240 / 12480) × 7.800.000) = 150.000đ` — khớp chính xác.
    - Sau `lock_payroll_period`: kỳ chuyển `'locked'`, dòng lương ghi `is_locked = true` và `snapshot_rate = 25000` (`ot_multiplier = 1.5`), gọi lại `refresh_payroll_period` không thay đổi dữ liệu, đồng thời chặn toàn bộ `capture_attendance` (`PAYROLL_PERIOD_LOCKED`), `UPDATE public.payroll_lines` (`PAYROLL_LINE_LOCKED`), `INSERT public.payroll_adjustments` (`PAYROLL_LINE_LOCKED`), `UPDATE public.payroll_periods`, `review_overtime` và `INSERT public.shifts`.

---

## 3. Kết quả kiểm thử ứng dụng & giao diện trình duyệt

- **Unit & Mock Acceptance Tests (`npm test`):** **37/37 PASS** (`tests/time-engine.test.ts` 23/23, `tests/data-service.test.ts` 6/6, `tests/acceptance-scenarios.test.ts` 8/8 — bao gồm ca qua nửa đêm `22:00–02:00`, mất mạng retry không trùng với `idempotency_key`, GPS ngoài vùng/thiếu chính xác, giải trình giữ giờ gốc, OT duyệt/từ chối, tách tiền thường/OT/chờ duyệt và khóa kỳ).
- **ESLint (`npm run lint`) & TypeScript (`npx tsc --noEmit`):** **0 lỗi, 0 cảnh báo** (bao gồm đã sửa type trong `supabase/functions/employee-login/index.ts` và `admin-staff/index.ts`).
- **Build tĩnh (`build:static`):** Xuất `dist_static/` thành công (`NO_MOCK_STORE_IN_PROD_BUNDLE` — đã kiểm tra không rò rỉ dữ liệu mock; thư mục build tạm được dọn trước commit).
- **Trình duyệt (`http://127.0.0.1:4173/`, `VITE_MOCK_ACCEPTANCE=1`, 0 console/page error):**
  - **Mobile (`390×844`):** Modal đổi tài khoản hiển thị sạch (`NV01 · Lương giờ`, `NV02 · Lương tháng`, `QL01 · Lương tháng` — không còn dấu `` ` `` thừa); ca qua nửa đêm `22:00 — 02:00 (+1 ngày)` hiển thị đúng; không tràn ngang (`375px` bên trong khung `390px`); toast thông báo xuống dòng gọn trong chiều rộng mobile; riêng thao tác bấm `Bấm Check-in bằng GPS` dừng ở thông báo lỗi timeout GPS do WebView test không hỗ trợ giả lập `navigator.geolocation`.
  - **Desktop (`1280×800`):** Tab `Bảng lương` hiển thị rõ từng người với 3 nhóm tách biệt (`Giờ thường`, `OT đã duyệt`, huy hiệu `Chờ duyệt:` luôn hiển thị) và trạng thái `Đã khóa snapshot`; Tab `Cài đặt` → `Import tài khoản CSV` với dòng thiếu mức lương (`NV99,Test Thieu Luong,employee,hourly`) bị **từ chối** kèm toast `"Lỗi import tài khoản: Dòng 1 (NV99): thiếu hoặc sai mức lương (> 0)."` và không thêm `NV99` (đã gỡ fallback mặc định `25000`).
