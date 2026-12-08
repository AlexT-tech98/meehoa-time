# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Hosted Supabase + Local + Preview HTTPS)

> **Kết luận trạng thái:** **CHƯA SẴN SÀNG DEPLOY**  
> - **Supabase thật (`MEEHOA TIME` / `meehoa-time-clean` `kuawjxyzmbdnrrzbadob`):** **ĐẠT E2E BẰNG TÀI KHOẢN GIẢ** (`7/7` migration, 2 Edge Functions `ACTIVE`, trọn luồng `T1–T6` + đối chiếu tiền công theo giờ VND + RLS + khóa kỳ đạt trên Postgres Hosted thật).  
> - **iPhone thật & GPS tại tiệm:** **CHƯA ĐẠT** — chưa thử trên Safari iPhone thật tại tiệm; mới có bản xem thử HTTPS riêng dùng dữ liệu giả (`https://meehoa-time-preview.pages.dev/`).  
> - **Chính sách lương còn mở (3 mục):** Đã chốt lương theo giờ cho luồng đang làm; còn **3 mục hệ số ngày lễ / hệ số tăng ca / cách trả phút lẻ sau duyệt OT** mới dùng số thử nghiệm (`1.5×`, phút chính xác, `holiday_amount = 0`).

---

## 1. Bảng bằng chứng kiểm thử theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả xác minh | Phần còn thiếu / lưu ý |
|---|---|---|---|
| **Trọn luồng Supabase Hosted (`T1–T6`)** | Dự án Free sạch `meehoa-time-clean` (`kuawjxyzmbdnrrzbadob`), nhóm `MEEHOA TIME`, Edge Functions `employee-login` + `admin-staff` + PostgREST/RPC thật | **Đạt 100% (`T1–T6`)** bằng 1 quản lý (`QL01`) + 2 nhân viên theo giờ giả (`NV01`, `NV02`) | Dùng tài khoản giả & GPS giả lập qua RPC; chưa test từ Safari iPhone thật; kỳ test `2026-12-01..2026-12-31` đã khóa |
| **SQL Schema, Triggers & Advisors trên kho thật** | `kuawjxyzmbdnrrzbadob` (Postgres `17.12.0.002`) | **`7/7` migration**, 5 trigger bất biến, chỉ còn 1 hàm `capture_attendance` (9 tham số), `0` lỗi Security Advisor | `2` cảnh báo WARN (8 RPC `SECURITY DEFINER` cho `authenticated` và tắt `auth_leaked_password_protection`) |
| **Time Engine & Kịch bản nghiệm thu** | **Vitest** (`npm test`: `time-engine.test.ts`, `data-service.test.ts`, `acceptance-scenarios.test.ts`) | **40/40 PASS** | Dữ liệu giả trong bộ nhớ (mock adapter) |
| **Lint & TypeScript** | `npm run lint` (`oxlint`), `npx tsc --noEmit` | **0 errors / 0 warnings** | Đã chạy kiểm chứng sau lần sửa tài liệu cuối cùng |
| **PostgreSQL 17 local & Production bundle** *(từ lần kiểm tra mã nguồn `fb37348`)* | PGlite DB A/B & `vite build:static` | **DB A & DB B đạt `10/10`**, `NO_MOCK_STORE_IN_PROD_BUNDLE` | Chỉ chạy trên DB giả lập cục bộ trước khi dựng `kuawjxyzmbdnrrzbadob` |
| **Bản xem thử HTTPS riêng** | Cloudflare Pages `https://meehoa-time-preview.pages.dev/` (deploy `dab5a774-fd50-4f5c-869b-83712e685273`) | **HTTPS hợp lệ (`HTTP/2 200`)** | Chỉ chạy ở chế độ mock (`VITE_MOCK_ACCEPTANCE=1`, `hasSupabase = false`), chưa mở trên iPhone thật |

---

## 2. Chi tiết kiểm thử E2E trên Hosted Supabase thật (`kuawjxyzmbdnrrzbadob`)

Toàn bộ dữ liệu dưới đây chạy bằng **tài khoản giả (`QL01`, `NV01`, `NV02`)**, không đụng kho OPS (`zxnfhshnavbmvdthrmrd`), không dùng mật khẩu thật và đã xóa script/tệp chứa thông tin đăng nhập tạm ngay sau khi chạy xong.

### T1–T2: Khởi tạo sạch, đăng nhập `employee-login` & phân quyền `admin-staff`
- `QL01` được bootstrap qua `public.bootstrap_organization` cho tổ chức `MEEHOA TIME` và địa điểm `Meehoasg - Tiệm Hoa Tươi Bình Thạnh` (`10.7932193, 106.7037517`, bán kính `120m`, `grace_minutes = 5`, `rounding_minutes = 0`, `max_gps_accuracy_meters = 150`).
- `employee-login` (`verify_jwt: false`) trả HTTP `401` (`INVALID_CREDENTIALS`) khi sai mật khẩu và HTTP `200` khi đúng mật khẩu.
- `QL01` gọi Edge Function `admin-staff` (`action = 'create'`) tạo thành công `NV01` (`25.000đ/giờ`, `hourly`) và `NV02` (`30.000đ/giờ`, `hourly`), tự ghi nhận bảng `wage_histories`; `NV01` và `NV02` đều đăng nhập được qua `employee-login`.
- `NV01` gọi `admin-staff` bị chặn với HTTP `403` (`MANAGER_REQUIRED`).

### T3–T4: Chấm GPS qua RPC, đi trễ ≤ 5p, cảnh báo 20p OT, idempotency & bất biến ca
- **Chặn GPS sai/yếu:** `NV01` gọi `capture_attendance('check_out')` ngoài vùng (`10.805, 106.715`) bị từ chối `OUTSIDE_GEOFENCE`; độ chính xác `220m` bị từ chối `GPS_ACCURACY_TOO_LOW`.
- **Đi trễ 4p & ra muộn 20p trên ca 4h (`NV01` — Shift 1):** sau check-out hợp lệ trong vùng (`18m`), `capture_attendance` giữ nguyên giờ gốc, tính đủ `regular_minutes = 240`, `overtime_minutes = 0`, `pending_minutes = 0`, và **không** tự tạo yêu cầu tăng ca.
- **Idempotency & chặn ghi trực tiếp:** gọi lại `capture_attendance` với cùng `idempotency_key` trả đúng bản ghi gốc, không tạo lượt trùng (`check_out` = `1` dòng; `NV02` check-in ca sống Shift 3 cũng không tạo trùng). Nhân viên gọi `INSERT` trực tiếp vào `attendance_events` bị từ chối.
- **Gửi yêu cầu OT đúng số phút thực tế:** `NV01` xin `25` phút bị chặn `OT_EXCEEDS_ACTUAL_EXTRA_MINUTES`; xin đúng `20` phút (`submit_overtime_request`) được lưu ở trạng thái `submitted` (`pending_minutes = 20`); xin trùng bị chặn `OT_REQUEST_ALREADY_EXISTS`.
- **Bất biến ca đã chấm & ca qua đêm/ngày lễ:** Quản lý sửa `starts_at` hoặc xóa ca đã có chấm công (Shift 3 của `NV02`) bị chặn bởi trigger (`PUNCHED_SHIFT_SCHEDULE_IMMUTABLE`, `PUNCHED_SHIFT_IMMUTABLE`). Ca qua đêm ngày lễ (`22:00+07 → 02:00+07`, `is_holiday = true`, `240` phút) của `NV02` giữ đúng 1 ca hoàn chỉnh; ca làm thêm `30` phút bị quản lý từ chối (`review_overtime(..., 'rejected')`) về `overtime_minutes = 0`, `pending_minutes = 0`.

### T5: Quên chấm ra, chưa duyệt OT không cộng lương, giữ giờ gốc sau giải trình
- Chạy `refresh_payroll_period(null)` tạo kỳ `2026-12-01` → `2026-12-31`, tự gắn ngoại lệ `missing_check_out` (`status = 'open'`) cho Shift 2 của `NV01` và giữ `240` phút vào `pending_minutes` (tổng `pending_minutes = 260`, `gross_amount = 100.000đ`, `confidence = 'pending'`).
- Gọi `lock_payroll_period` lúc đang có pending bị chặn (`PAYROLL_HAS_PENDING_ITEMS`).
- `NV01` gửi giải trình quên chấm ra và `QL01` duyệt qua `review_explanation` (`08:00+07 → 12:00+07`): ca chuyển `approved` với `regular_minutes = 240` trong khi giờ `check_in` gốc trong `attendance_events` vẫn giữ nguyên `08:02:00+07`.
- Làm mới kỳ lương ngay lúc này xác nhận `NV01` lên `480` phút công thường (`200.000đ`), nhưng `20` phút tăng ca **chưa duyệt vẫn không cộng vào lương** (`overtime_minutes = 0`, `overtime_amount = 0`, `pending_minutes = 20`, `confidence = 'pending'`).

### T6: Đối chiếu lương tay (VND), cô lập RLS & khóa kỳ bất biến
Sau khi `QL01` duyệt `20` phút OT của Shift 1 (`review_overtime(..., 'approved', 20)`) và chạy `refresh_payroll_period`:

| Mã NV | Đơn giá giờ | Công theo ca | OT đã duyệt (thử `1.5×`) | Công ngày lễ (`holiday_amount = 0`) | Tổng `gross_amount` (khớp tính tay) | `confidence` / `is_locked` |
|---|---|---|---|---|---|---|
| `NV01` | `25.000đ/giờ` | `480p` (`8h` = `200.000đ`) | `20p` (`12.500đ`) | `0p` (`0đ`) | **`212.500đ`** (`200.000 + 12.500`) | `ready` / `locked (true)` |
| `NV02` | `30.000đ/giờ` | `480p` (`8h` = `240.000đ`) | `0p` (`0đ`, sau từ chối `30p`) | `240p` (`0đ`) | **`240.000đ`** | `ready` / `locked (true)` |
| `QL01` | — | `0p` (`0đ`) | `0p` (`0đ`) | `0p` (`0đ`) | **`0đ`** | `ready` / `locked (true)` |

- **Cô lập RLS qua PostgREST:** Đăng nhập bằng token `NV01` và `NV02` xác nhận mỗi người chỉ thấy đúng `1` dòng `payroll_lines` và `1` hồ sơ `profiles` của chính mình, chỉ thấy ca của mình (`2` ca của `NV01`, `3` ca của `NV02`), và bảng `audit_logs` trả `0` dòng cho nhân viên.
- **Khóa kỳ & chụp snapshot:** `lock_payroll_period` khóa kỳ `2026-12-01..2026-12-31` thành `locked`; lưu `snapshot_payroll_type = 'hourly'`, `snapshot_rate = 25000` / `30000`, `snapshot_rules.ot_multiplier = 1.5`, `snapshot_rules.holiday_multiplier = null`, `snapshot_rules.grace_full_shift_on_complete = true`.
- **Chặn mọi thay đổi sau khóa kỳ (đủ 5 chốt chặn):** thêm ca mới trong kỳ (`PAYROLL_PERIOD_LOCKED`), sửa ca trong kỳ (`PAYROLL_PERIOD_LOCKED`), chấm công `check_out` vào ca thuộc kỳ đã khóa (`PAYROLL_PERIOD_LOCKED`), sửa trực tiếp `payroll_lines` (`PAYROLL_LINE_LOCKED`), và chèn `payroll_adjustments` (`PAYROLL_LINE_LOCKED`) đều bị Postgres chặn thành công.

---

## 3. Chi tiết kịch bản nghiệm thu Vitest (`40/40 PASS`)

- **`tests/time-engine.test.ts` (25/25 PASS):** gồm test đi trễ 4p đủ ca (`240p`), đi trễ 4p + về sớm 20p không hưởng ân hạn (`216p`), ca 4h + ra muộn 20p (`regularMinutes = 240`, `overtimeMinutes = 0`, `extraAfterShiftMinutes = 20`) và thông báo:
  `"Bạn làm thêm 20 phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt."`
- **`tests/data-service.test.ts` (6/6 PASS):** kiểm tra tầng dịch vụ & chống rò rỉ dữ liệu.
- **`tests/acceptance-scenarios.test.ts` (9/9 PASS, `TC01–TC09`):** kiểm chứng các ca chuẩn, ca qua đêm, đi trễ 4p/ra muộn 20p, chặn xin OT vượt giờ thực tế, tách công ngày lễ và xử lý quên chấm ra.
