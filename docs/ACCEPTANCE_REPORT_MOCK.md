# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Hosted Supabase + Staging HTTPS + Local)

> **Kết luận trạng thái:** **CHƯA SẴN SÀNG DEPLOY**  
> - **Supabase sạch (`MEEHOA TIME` / `meehoa-time-clean` `kuawjxyzmbdnrrzbadob`):** **ĐẠT E2E + KHỚP LỊCH SỬ `7/7`** (`202609160001` → `202612070001`, 2 Edge Functions `ACTIVE`, `T1–T6` + đối chiếu tiền công VND + khóa kỳ, cộng tổ chức thử iPhone `NVTEST`/`QLTEST` với 4 ca xếp sẵn).  
> - **Bản thử HTTPS riêng nối kho thật (`https://meehoa-time-staging.meehoasg.workers.dev/`):** Đã deploy trên Cloudflare Workers + khóa Cloudflare Access (`workjocelyn7@gmail.com`, trả `302`), đã phát hiện và sửa xong lỗi nạp cấu hình `lib/supabase.ts` trên bundle tĩnh, xác minh đăng nhập `NVTEST` (`HTTP 200`) tải đúng ca thật trên kho và chặn ngoài `120m` không lưu công (`0` dòng `attendance_events`).  
> - **iPhone Safari tại tiệm:** Anh đã xác minh **ngoài vùng báo `"Ngoài phạm vi"`**; **trong vùng `120m` (check-in → check-out → tải lại trang) CHƯA THỬ.**  
> - **Chính sách lương còn mở (3 mục):** Đã chốt lương theo giờ; còn **3 mục hệ số ngày lễ / hệ số tăng ca / cách trả phút lẻ sau duyệt OT** mới dùng số thử nghiệm (`1.5×`, phút chính xác, `holiday_amount = 0`).

---

## 1. Bảng bằng chứng kiểm thử theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả xác minh | Phần còn thiếu / lưu ý |
|---|---|---|---|
| **Ngoài vùng `120m` trên bản nối kho thật** | (1) RPC `capture_attendance` trên `kuawjxyzmbdnrrzbadob` với token `NVTEST` + tọa độ `(10.805, 106.715)`<br>(2) UI staging (`lib/supabase.ts` đã sửa) đăng nhập `NVTEST` thật qua `employee-login` (`HTTP 200`)<br>(3) Phản hồi thực tế của anh trên Safari iPhone | (1) Server trả lỗi `OUTSIDE_GEOFENCE`, bảng `attendance_events` của `NVTEST` giữ **`0` dòng**, cả 4 ca giữ `scheduled`<br>(2) UI nạp đúng ca `22:00 — 01:00 (+1 ngày)` từ `kuawjxyzmbdnrrzbadob`; khi WebView không lấy được GPS báo timeout và ghi **`0` dòng** vào kho<br>(3) Anh xác nhận trên Safari iPhone ngoài vùng báo **`Ngoài phạm vi`** | Môi trường sandbox `webview_browser` chặn API giả lập GPS (`setGeolocation`/`addInitScript`/`evaluate`), nên cần anh bấm thử **trong vùng `120m`** trực tiếp trên Safari iPhone tại `meehoa-time-staging` |
| **Giới hạn truy cập bản thử riêng** | `https://meehoa-time-staging.meehoasg.workers.dev/` (Cloudflare Access app `6bc192e4-...`, policy `MEEHOA Owner Only`) | `curl -sSI` trả **`HTTP/2 302`** chuyển hướng về Cloudflare Access (`workjocelyn7@gmail.com`) | Người ngoài không vào được app thử |
| **Đối chiếu cấu trúc & lịch sử `7/7`** | `kuawjxyzmbdnrrzbadob` (Postgres `17.12.0.002`) | `list_migrations` khớp **1:1** `202609160001..202612070001`; `16/16` bảng bật RLS; view `payroll_fund_realtime` bật `{security_invoker=true}`; `5` trigger; `1` `capture_attendance`; `0` lỗi Security Advisor | `2` WARN (8 RPC `SECURITY DEFINER` cho `authenticated`, tắt `auth_leaked_password_protection`) |
| **Trọn luồng Supabase Hosted (`T1–T6`)** | Tổ chức E2E (`QL01`/`NV01`/`NV02`) trên `kuawjxyzmbdnrrzbadob` | **Đạt 100% (`T1–T6`)**: `NV01` = **`212.500đ`**, `NV02` = **`240.000đ`** (gồm `240p` `holiday_minutes`), RLS cô lập hoàn toàn, khóa kỳ chặn đủ 5 thao tác sửa | Dữ liệu & tài khoản giả, kỳ test `2026-12` của `QL01` đã khóa |
| **Unit test, Lint & TypeScript** | `npm test` (`vitest`), `npm run lint` (`oxlint`), `npx tsc --noEmit` | **40/40 PASS**, `0 errors / 0 warnings`, `tsc` thoát `0` | Chạy sau lần sửa `lib/supabase.ts` và tài liệu |

---

## 2. Chi tiết kiểm thử E2E trên Hosted Supabase thật (`kuawjxyzmbdnrrzbadob`)

Toàn bộ dữ liệu dưới đây chạy bằng **tài khoản giả (`QL01`, `NV01`, `NV02` và nhóm test iPhone `QLTEST`, `NVTEST`)**, không đụng kho OPS (`zxnfhshnavbmvdthrmrd`), không dùng mật khẩu thật.

### Kiểm chứng bổ sung đợt bàn giao iPhone & chống lưu ngoài `120m`
- Đã căn khớp `7/7` bản ghi trong `supabase_migrations.schema_migrations` (`202609160001` → `202612070001`) để các lần deploy sau bằng CLI không chạy lại 7 bước đã cài.
- Đã sửa lỗi `lib/supabase.ts` (`'env' in import.meta` làm `hasSupabase = false` trong bundle tĩnh `build:static`), build lại và xác minh bundle `meehoa-time-staging` nối trực tiếp tới `kuawjxyzmbdnrrzbadob.supabase.co` không chứa mock.
- Đã tạo tổ chức cô lập `MEEHOA TIME - Thử nghiệm iPhone`, cấp tài khoản `QLTEST` + `NVTEST` (`25.000đ/giờ`) qua `employee-login` + `admin-staff`, xếp sẵn 4 ca (`08/12 22:00–01:00`, `09/12 08:00–18:00`, `10/12 10:00–18:00`, `11/12 10:00–18:00`).
- Gọi RPC `capture_attendance` của `NVTEST` với tọa độ ngoài `120m` `(10.805, 106.715)` bị máy chủ từ chối `OUTSIDE_GEOFENCE`; truy vấn kiểm tra `attendance_events` của `NVTEST` = **`0` dòng** và `4/4` ca giữ `status = 'scheduled'`.

### Tóm tắt kết quả đối chiếu luồng `T1–T6` (`QL01` / `NV01` / `NV02` giả)
- `NV01` đi trễ `4p` + ra muộn `20p` trên ca 4h được tính đủ `240p` thường (`100.000đ`), không tự tạo đơn OT; xin `25p` bị chặn `OT_EXCEEDS_ACTUAL_EXTRA_MINUTES`, xin `20p` hợp lệ ở `submitted` (chưa duyệt không cộng lương).
- `NV01` quên checkout ca `06/12` bị gắn `missing_check_out` (chặn `lock_payroll_period`); duyệt giải trình qua `review_explanation` cộng đủ `240p` mà giữ nguyên giờ `check_in` gốc `08:02:00+07`.
- `NV02` check-in ca sống bị chặn xóa/sửa giờ ca (`PUNCHED_SHIFT_IMMUTABLE`, `PUNCHED_SHIFT_SCHEDULE_IMMUTABLE`); ca qua đêm ngày lễ (`22:00+07 → 02:00+07`, `is_holiday = true`, `240p`) tách riêng vào `holiday_minutes` (`holiday_amount = 0đ`); từ chối OT `30p` về `0p`.
- Sau khi duyệt `20p` OT cho `NV01` (`1.5×` thử nghiệm): `NV01` đạt **`212.500đ`** (`480p` thường `200.000đ` + `20p` OT `12.500đ`), `NV02` đạt **`240.000đ`** (`480p` thường); `lock_payroll_period` khóa kỳ kèm `snapshot_rate`/`snapshot_rules` và chặn đủ 5 thao tác thay đổi sau khóa kỳ.

---

## 3. Chi tiết Vitest (`40/40 PASS`)

- **`tests/time-engine.test.ts` (25/25 PASS):** đi trễ 4p đủ ca (`240p`), đi trễ 4p + về sớm 20p (`216p`), ca 4h + ra muộn 20p giữ nguyên công thường `240p` và thông báo cảnh báo OT đúng từng chữ.
- **`tests/data-service.test.ts` (6/6 PASS):** kiểm tra tầng dịch vụ & chống rò rỉ dữ liệu.
- **`tests/acceptance-scenarios.test.ts` (9/9 PASS, `TC01–TC09`):** kiểm chứng các ca chuẩn, ca qua đêm, đi trễ 4p/ra muộn 20p, chặn xin OT vượt giờ thực tế, tách công ngày lễ và xử lý quên chấm ra.
