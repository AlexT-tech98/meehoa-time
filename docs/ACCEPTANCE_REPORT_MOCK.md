# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Local + PostgreSQL 17 + Preview HTTPS)

> **Kết luận trạng thái:** **CHƯA SẴN SÀNG DEPLOY**  
> - **Supabase thật (`MEEHOA TIME`):** **CHƯA ĐẠT / BỊ CHẶN QUYỀN MCP** — `supabase_mcp` chỉ thấy org `meehoasgg` (chứa OPS `zxnfhshnavbmvdthrmrd`), không thấy/không có quyền trên org `MEEHOA TIME` hay dự án cũ `lhgjyujbodxsdnbttkln` (`MCP error -32600`).  
> - **iPhone thật & GPS tại tiệm:** **CHƯA ĐẠT** — chưa thử trên Safari iPhone thật tại tiệm; mới dựng bản xem thử HTTPS riêng (`https://meehoa-time-preview.pages.dev/`) dùng dữ liệu giả để anh test trên iPhone.

---

## 1. Bảng bằng chứng kiểm thử theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả mới nhất | Phần còn thiếu / chưa kiểm chứng |
|---|---|---|---|
| **SQL Schema, RLS, Triggers & RPCs** | **PostgreSQL 17 thật** (PGlite WASM `verify-sql.mjs`, không mock DB) trên cả **DB A** (`00_FULL_SETUP_MEEHOA_V1.sql` + `202612070001`) và **DB B** (7 file `supabase/migrations/*.sql`) | **Đạt 10/10 nhóm kiểm tra** cho cả DB A và DB B (`exit code 0`) | Chưa chạy trên Supabase Hosted thật thuộc org `MEEHOA TIME`; chưa chạy Edge Functions runtime với Auth thật |
| **Time Engine & Kịch bản nghiệm thu** | **Vitest** (`npm test`: `time-engine.test.ts` + `data-service.test.ts` + `acceptance-scenarios.test.ts`) | **40/40 PASS** | Dữ liệu trong bộ nhớ (mock adapter) phục vụ kiểm logic nghiệp vụ |
| **Lint, TypeScript & Sạch bundle sản xuất** | `oxlint`, `tsc --noEmit`, `vite build:static` (không bật `VITE_MOCK_ACCEPTANCE`) | **0 errors / 0 warnings**; `NO_MOCK_STORE_IN_PROD_BUNDLE` | Chưa build kèm `SUPABASE_URL` / `ANON_KEY` của kho sạch thật |
| **Bản xem thử HTTPS riêng** | Cloudflare Pages `meehoa-time-preview` (`https://meehoa-time-preview.pages.dev/`, deploy `dab5a774-fd50-4f5c-869b-83712e685273`) | **Deploy success**, `curl -sSI` trả TLS hợp lệ + `HTTP/2 200` cho HTML & 5 asset JS/CSS/SVG/Manifest | Chưa mở trực tiếp trên iPhone Safari thật hoặc Chrome DevTools từ host (`DevToolsActivePort` không tồn tại trên máy) |

---

## 2. Chi tiết bằng chứng trên PostgreSQL 17 thật (PGlite — DB A & DB B)

Kiểm tra với role `anon` và `authenticated` (`auth.uid()` cho `QL01`, `NV01`, `NV02`), mô phỏng quyền mặc định Supabase trên schema `public` trước khi nạp SQL:

1. **Khởi tạo 1 luồng sạch & hàm bảo mật:** Cả **DB A** và **DB B** chạy sạch từ đầu; chỉ còn 1 hàm `public.capture_attendance` (9 tham số; hàm 6 tham số cũ từ `202609160002` đã bị xóa); `public.bootstrap_organization` tồn tại và chặn `anon`/`authenticated` (`permission denied`).
2. **Chặn ghi trực tiếp `attendance_events`:** `NV01` (`authenticated`) gọi `INSERT INTO public.attendance_events` bị từ chối (`permission denied`).
3. **Đi trễ ≤ 5 phút & giữ nguyên giờ gốc, không làm tròn:** Ca 4h có `check_in` trễ 4 phút (`starts_at + 4 phút`) và `check_out` sau giờ kết thúc ca → `capture_attendance` giữ nguyên giờ chấm gốc, tính đủ `regular_minutes = 240`, `overtime_minutes = 0`, `pending_minutes = 0`, và **không** tự tạo bản ghi `overtime_requests`.
4. **Gửi yêu cầu OT đúng số phút thực tế (`submit_overtime_request`):**
   - Xin vượt số phút ngoài ca thực tế (`150` > ~`90`) bị chặn (`OT_EXCEEDS_ACTUAL_EXTRA_MINUTES`).
   - Xin hợp lệ (`60` phút) lưu `status = 'submitted'`, đặt `shifts.pending_minutes = 60` và giữ `overtime_minutes = 0` tới khi quản lý duyệt.
   - Gửi trùng trên cùng ca bị chặn (`OT_REQUEST_ALREADY_EXISTS`).
5. **Duyệt/từ chối OT, quên chấm ra & giữ giờ gốc:**
   - Nhân viên tự duyệt OT bị chặn (`PERMISSION_DENIED_NOT_MANAGER`); quản lý duyệt 60p → `overtime_minutes = 60`, từ chối 45p → `overtime_minutes = 0`.
   - Quên chấm ra bị `refresh_payroll_period` gắn `missing_check_out`, giữ `240p` vào `pending_minutes` (`confidence = 'pending'`, chặn khóa kỳ `PAYROLL_HAS_PENDING_ITEMS`).
   - Sau khi giải trình được duyệt (`08:02+07 → 12:00+07`), ca nhận `238p` nhưng giờ check-in gốc trong `attendance_events` không bị sửa hay thêm lượt check-out giả.
6. **Ca qua đêm, ranh giới UTC+7 & tách mục ngày lễ:**
   - Chấm công qua nửa đêm (`22:00 — 02:00 (+1 ngày)`) và ca ngày lễ đầu tháng `00:30+07 → 04:30+07` (= ngày cuối tháng trước `17:30Z`) gom đúng vào kỳ hiện tại.
   - `payroll_lines` tách riêng `regular_minutes`, `overtime_minutes`, `holiday_minutes = 240` với `holiday_amount = 0` (chưa tự đặt hệ số lễ).
7. **Bất biến ca đã chấm, cô lập RLS & khóa kỳ:**
   - Chặn sửa/xóa ca đã chấm (`PUNCHED_SHIFT_IMMUTABLE` / `PUNCHED_SHIFT_SCHEDULE_IMMUTABLE`); cô lập dữ liệu từng nhân viên qua RLS.
   - Đối chiếu tiền thử nghiệm khớp số tính tay (`NV01`: `718p` thường + `60p` OT × `1.5` @ `25.000đ/h` = `336.667đ`; `NV02`: `240p` @ `7.800.000đ/tháng` = `150.000đ`).
   - Sau `lock_payroll_period`: lưu `snapshot_rules` (`grace_full_shift_on_complete = true`, `holiday_multiplier = null`), khóa sửa dòng lương/bổ sung điều chỉnh/chấm công trong kỳ đã khóa.

---

## 3. Chi tiết kịch bản nghiệm thu Vitest (`40/40 PASS`)

- **`tests/time-engine.test.ts` (25/25 PASS):** bao gồm test đi trễ 4p đủ ca (`240p`), đi trễ 4p + về sớm 20p không hưởng ân hạn (`216p`), ca 4h + ra muộn 20p (`regularMinutes = 240`, `overtimeMinutes = 0`, `extraAfterShiftMinutes = 20`) và câu cảnh báo đúng từng chữ:
  `"Bạn làm thêm 20 phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt."`
- **`tests/data-service.test.ts` (6/6 PASS):** kiểm tra luồng service & chống rò rỉ dữ liệu.
- **`tests/acceptance-scenarios.test.ts` (9/9 PASS, gồm `TC01–TC09`):**
  - `TC09` kiểm chứng trọn vẹn kịch bản anh giao: ca `08:00–12:00`, vào `08:04` + ra `12:20` → giữ nguyên giờ gốc `08:04`/`12:20`, tính `4h` công thường (`100.000đ`), chặn gửi OT vượt quá `20` phút (`25` phút → lỗi `OT_EXCEEDS_ACTUAL_EXTRA_MINUTES`), cho gửi đúng `20` phút ở trạng thái chờ duyệt (không cộng vào lương trước khi duyệt), tách ca ngày lễ `240` phút vào `holiday_minutes` với `holiday_amount = 0`, và quên check-out chỉ tạo `missing_check_out` chờ xác nhận (không coi là nghỉ hoặc OT).
