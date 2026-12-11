# MEEHOA TIME — Hướng dẫn Khôi phục, Vận hành Bản Chính & Bàn giao Triển khai

> **Kết luận trạng thái hiện tại:** **ĐẠT ĐỦ 3/3 MỤC CHUẨN BỊ PHÁT HÀNH TRÊN MÔI TRƯỜNG THỬ** *(đã khóa chuẩn phát hành Worker cổng nhân viên, tắt `disable_signup: true` trên `kuawjxyzmbdnrrzbadob`, và diễn tập rollback `V2 → V1 → V2` không mất/trùng lượt; chỉ giữ `CHƯA GỘP main / CHƯA BẬT DNS / CHƯA TRIỂN KHAI WEB THẬT` chờ lệnh mở chính thức & chốt chính sách OT khi chi trả thật)*  
> 1. **Kho Supabase sạch (`MEEHOA TIME` / `kuawjxyzmbdnrrzbadob`):** **KHỚP LỊCH SỬ `11/11`, TẮT TỰ ĐĂNG KÝ (`disable_signup: true`) & ĐẠT E2E BẢN CHÍNH** (`202609160001` → `20261209062632_login_rate_limit`, **`20/20` bảng bật RLS**, `POST /auth/v1/signup` bị chặn `422 signup_disabled`, `employee-login` v2 chặn quản lý ở cổng nhân viên & rate-limit `429`, `admin-staff` v2 `ACTIVE`, giữ nguyên `Org 1`, `Org 2`/`NVTEST` và `Org 3`).  
> 2. **Chuẩn phát hành Worker chính thức + khóa CI (`deploy.yml`) + bảo toàn Pilot:**  
>    - **Bản sẽ phát hành cho nhân viên:** Cloudflare Worker `meehoa-time-employee` ([workers/employee-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/employee-portal/wrangler.json)), build qua `npm run build:employee && npm run verify:employee-bundle` (`VITE_PORTAL_MODE=employee`, Version hiện hành **`V2 = a3ff3f26-c47a-434d-941c-0b89ae74c643`**, không Cloudflare OTP `HTTP/2 200`, `X-Robots-Tag: noindex, nofollow`, `/release-meta.json` trả `"portal":"employee"`). [.github/workflows/deploy.yml](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/.github/workflows/deploy.yml) đã khóa không tự deploy chế độ chung khi push `main` (chỉ build & xác minh `employee` trên CI; Pages chỉ là `workflow_dispatch` dự phòng).  
>    - **Cổng quản lý:** Cloudflare Worker `meehoa-time-staging` ([workers/manager-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/manager-portal/wrangler.json), Version `7cfd0faf-bbe0-46e0-a80a-a4a7b351aa5a`), giữ nguyên **Cloudflare Access OTP (`HTTP/2 302`)**.  
>    - **Diễn tập Rollback:** đã thử thực tế `V2 (a3ff3f26...) → V1 (d1428e5c-f517-4e70-9999-875e409025af) → V2` trong `3,59s`; `32/32` bản ghi `attendance_events` và các kỳ lương khóa nguyên vẹn 100%, đăng nhập 1 lần giữ phiên bình thường trên cả hai phiên bản.  
>    - **Worker Pilot (`meehoa-time-pilot.meehoasg.workers.dev`):** D1 `meehoa-time-pilot-db` giữ nguyên `2` bản ghi GPS tại tiệm của `NVPILOT01` lúc `12:54` ngày `09/12`.  
> 3. **Công thức thử nghiệm (`202612090003` — CHƯA dùng trả lương thực tế):** giữ **Nhân lương theo ngày** (Chủ tiệm tự cấu hình cho công trong ca, ca qua nửa đêm tách theo giờ VN `UTC+7`) và **Làm thêm ngoài ca tách riêng `1×` thử nghiệm** (`đúng số phút xác nhận × đơn giá giờ quy đổi`). Xem chi tiết tại [GO_LIVE_AND_SECURITY_RUNBOOK.md](./GO_LIVE_AND_SECURITY_RUNBOOK.md).  
> 4. **Phạm vi bảo toàn:** **Chưa thay đổi** DNS `meehoasg.com`, cài đặt GitHub Pages `chamcong.meehoasg.com`, nhánh `main` (`62cd2d5`), hay nhóm `meehoasgg` / kho OPS (`zxnfhshnavbmvdthrmrd`).

---

## 1. Phân tách môi trường thử nối kho chính vs. pilot D1 vs. mock cũ

| Môi trường / URL | Kết nối dữ liệu | Giới hạn truy cập | Mục đích & trạng thái |
|---|---|---|---|
| **Cổng nhân viên thử (hệ thống chính):** `https://meehoa-time-employee.meehoasg.workers.dev/` | Nối **trực tiếp** `kuawjxyzmbdnrrzbadob` (`VITE_PORTAL_MODE=employee`) | Không qua Cloudflare OTP (`HTTP/2 200`, `noindex`); `employee-login` v2 chặn `owner`/`admin` (`403`) + rate-limit (`429`); chưa đăng nhập chỉ hiện form đăng nhập. | Đã nghiệm thu trọn luồng trình duyệt `390×844` + DB thật trên `Org 3` (`NVUAT01`); giữ thêm tài khoản `NVMAIN01` sạch nếu chủ tiệm muốn tự mở Safari thử 1 lượt (không lặp lại bài pilot). |
| **Cổng quản lý thử (hệ thống chính):** `https://meehoa-time-staging.meehoasg.workers.dev/` | Nối **trực tiếp** `kuawjxyzmbdnrrzbadob` (đủ quyền quản trị) | Khóa **Cloudflare Access** (`HTTP/2 302`). | Phục vụ chủ/quản lý duyệt công, xếp lịch, cài hệ số ngày & đối soát lương. |
| **Bản thử Pilot tại tiệm cũ:** `https://meehoa-time-pilot.meehoasg.workers.dev/` | **Cloudflare D1 riêng** (`meehoa-time-pilot-db`) | Chỉ dành cho mã pilot D1 | Giữ nguyên bằng chứng GPS thực địa `NVPILOT01` ngày `09/12` (`12:54:07` / `12:54:13`). Không trộn sang kho chính. |
| **Tổ chức thử nghiệm trên `kuawjxyzmbdnrrzbadob`** | `Org 1` (`QL01` khóa kỳ `2026-12`), `Org 2` (`QLTEST`/`NVTEST` nguyên vẹn), `Org 3` (`MEEHOA TIME - UAT Bản Chính`: `QLUAT01`, `QLUATAD`, `NVUAT01`, `NVUAT02`, `NVMAIN01`) | RLS chặt theo `organization_id` | Chờ lệnh chủ tiệm dọn cả `3` tổ chức thử trước khi tạo dữ liệu thật (`Mục 2` Runbook). |
| **Bản xem thử mock cũ (`pages.dev`)** | `VITE_MOCK_ACCEPTANCE=1` (chỉ trình duyệt) | Không nối Supabase | Không dùng cho nghiệm thu nối kho. |

---

## 2. Xác minh Safari thực địa (không cần lặp lại bài Pilot) & tài khoản dự phòng trên bản chính

- **Không yêu cầu thử lại bài GPS pilot:** Anh đã xác minh thành công GPS thật tại tiệm trên bản pilot (`meehoa-time-pilot`, `NVPILOT01`, `1` lượt vào lúc `12:54:07` và `1` lượt ra lúc `12:54:13` ngày `09/12`, vẫn giữ nguyên vẹn trên D1 `meehoa-time-pilot-db`).
- **Tài khoản sạch tùy chọn trên bản chính (`Org 3`, không bắt buộc):** nếu muốn kiểm tra thêm `1` lượt Safari iPhone trực tiếp trên hệ thống chính trước khi mở web thật, dùng cổng nhân viên không OTP **`https://meehoa-time-employee.meehoasg.workers.dev/`** với mã **`NVMAIN01`** (ca xếp sẵn `09/12 20:00–23:00`, `10/12 09:00–17:00`, `11/12 09:00–17:00`; mật khẩu thử ngẫu nhiên lưu riêng trong tệp bảo mật `chmod 600` ngoài git để chuyển qua kênh an toàn khi cần).
- **Bảo toàn dữ liệu thử:** `Org 1` (`QL01`), `Org 2` (`QLTEST`/`NVTEST`, `4/4` ca `scheduled`, `0` events) và `pilot-worker` D1 đều còn nguyên vẹn 100%.

---

## 3. Lỗi đóng gói & điều hướng đã xử lý trên bản nối kho thật

1. **Lỗi nạp biến môi trường (`lib/supabase.ts`):** trước đây kiểm tra `'env' in import.meta`, khiến bản tĩnh `build:static` báo `"Supabase chưa được cấu hình"`. Đã sửa sang đọc trực tiếp `import.meta.env?.VITE_*`; xác minh bundle không còn `'env' in import.meta` và không chứa `mock-acceptance-store`.
2. **Làm rõ màn hình `Duyệt đơn` (`ApprovalsTab`, `data-service.ts`, `202612090001`):** tách riêng `Thiếu lượt chấm`, `Tăng ca` và `Lịch sử đã xử lý`; hiển thị người gửi, ngày, ca lịch, giờ vào/ra thực tế gốc và tác động giờ công; phân biệt `Cảnh báo tự động từ hệ thống` với giải trình/đơn OT nhân viên; hiển thị rõ `Chưa có giải trình` và chặn duyệt mù (`EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED`), không tự cộng đủ ca; thay `"Duyệt & Cộng Payable"` bằng `Xem & xác nhận giờ công` và `Duyệt <phút> phút tăng ca`; giữ nguyên giờ chấm gốc và lưu người duyệt, thời điểm, ghi chú.
3. **Chức năng `Đổi ca` 2 chiều trong `Lịch làm` (`ScheduleTab`, `shift_swap_requests`, `202612090001`):** hoán đổi trực tiếp 2 ca đã xếp giữa 2 nhân viên (không có làm thay 1 chiều, không cần quản lý duyệt, không vào `Duyệt đơn`); hiển thị rõ lịch TRƯỚC/SAU; giữ nguyên lịch khi chờ/từ chối/hủy; khi đồng ý khóa transaction kiểm tra lại đúng người, đúng giờ, chưa bắt đầu, chưa chấm công, không trùng lịch (kể cả ca qua đêm) và tự hủy yêu cầu cạnh tranh; lưu lịch trước/sau, người đồng ý và thời điểm đổi.
4. **Sửa race condition reset tab sau đăng nhập (`app/page.tsx`):** gắn `loadedUserIdRef` và bỏ qua `TOKEN_REFRESHED` để `checkAuthAndLoad()` chỉ gán tab mặc định một lần khi chuyển tài khoản, không đẩy người dùng quay lại `Tổng quan` khi chuyển sang `Duyệt đơn` hay `Lịch làm`. Hai Worker thử hiện tại nối `kuawjxyzmbdnrrzbadob` là `7cfd0faf-bbe0-46e0-a80a-a4a7b351aa5a` (`meehoa-time-staging`) và `d1428e5c-f517-4e70-9999-875e409025af` (`meehoa-time-employee`).
5. **Mục `Nhân lương theo ngày` & `Làm thêm ngoài ca 1×` (`202612090003`):**
   - Trong **`Cài đặt → Nhân lương theo ngày`**: **chỉ Chủ tiệm (`owner`)** được cài/đổi/đưa về `1×` cho 1 ngày, nhiều ngày lẻ hoặc khoảng ngày; ngày không cài tính `1×`; ghi đè ngày cũ không nhân chồng; lưu `day_multiplier_histories`; tự hiện nhãn trên `Lịch làm` (gồm ca qua nửa đêm tách theo ngày VN và thẻ `Đổi ca`) và tách dòng tiền trên `Bảng lương`; không tính lại kỳ lương đã khóa.
   - **Làm thêm ngoài ca đã xác nhận (bản thử nghiệm):** giữ nguyên giờ chấm gốc và quy tắc trễ tối đa `5` phút; tách dòng riêng tính theo đúng `số phút xác nhận × đơn giá giờ quy đổi (1×)`, không làm tròn xuống và không tự nhân hệ số ngày/OT.
6. **Sửa dứt điểm hiển thị sau Check-out & tách cổng nhân viên trên hệ thống chính (`selectAttendanceDashboard`, `fetchAttendanceDashboard`, `employee-login` v2, `20261209062632`):**
   - Trước đây `fetchAttendanceShift` tự đôn ca ngày mai sau khi ca hôm nay `completed`, làm mất giờ vào/ra và khiến ca ngày mai trông như phải chấm ngay. Hiện đã tách 3 vùng rõ ràng ở `CheckinTab`: `activeShift` (đang mở chấm trong cửa sổ `[-2h, +6h]`), `completedTodayShifts` (**`ĐÃ HOÀN THÀNH CA HÔM NAY`** giữ nguyên giờ vào/ra gốc sau tải lại), và `nextShift` (**`CA TIẾP THEO`** chỉ đọc, không có nút chấm; ca thứ 2 trong ngày vẫn mở chấm khi tới giờ).
   - Bổ sung `VITE_PORTAL_MODE=employee` + kiểm tra máy chủ ở `employee-login` v2 (`403 MANAGER_PORTAL_REQUIRED`, brute-force `429 TOO_MANY_ATTEMPTS` lưu băm IP trong `public.login_rate_limits`).

---

## 4. Đối chiếu cấu trúc, lịch sử cài đặt `11/11` & lưu trữ mã nguồn

- **Lưu trữ bản mã đã kiểm thử:** Toàn bộ mã nguồn, `11` file SQL migration, Edge Functions và bộ tài liệu vận hành/bảo mật/bảng chốt lương ([GO_LIVE_AND_SECURITY_RUNBOOK.md](./GO_LIVE_AND_SECURITY_RUNBOOK.md)) được lưu kiểm soát phiên bản trên nhánh **`fix/meehoa-time-recovery`** của repo `https://github.com/AlexT-tech98/meehoa-time` (chưa merge vào `main`).
- **Đối chiếu lịch sử cài đặt để lần sau KHÔNG chạy lại 11 bước đã cài:**
  - Bảng `supabase_migrations.schema_migrations` trên `kuawjxyzmbdnrrzbadob` đã khớp **1:1** với tiền tố 11 file trong `supabase/migrations/`:
    1. `202609160001` — `202609160001_initial_schema`
    2. `202609160002` — `202609160002_functions`
    3. `202609160003` — `202609160003_v1_complete_schema`
    4. `202610020001` — `202610020001_production_readiness`
    5. `202610020002` — `202610020002_staff_compensation_history`
    6. `202610020003` — `202610020003_exception_payable_review`
    7. `202612070001` — `202612070001_recovery_production_readiness`
    8. `202612090001` — `202612090001_approvals_and_shift_swap`
    9. `202612090002` — `202612090002_security_role_hardening`
    10. `202612090003` — `202612090003_day_multipliers_and_trial_extra_time`
    11. `20261209062632` — `20261209062632_login_rate_limit`
  - **Cấu trúc đã đối chiếu:** **`20/20` bảng `public`** đã bật RLS (`relrowsecurity = true`), thu hồi toàn bộ quyền `anon`, `public.login_rate_limits` khóa 0 quyền với `anon`/`authenticated`, thu hồi ghi trực tiếp cho `authenticated` trên các bảng ghi qua RPC, trigger `private.guard_profiles_mutation()`, view `public.payroll_fund_realtime` bật `{security_invoker=true}`, và 2 Edge Functions v2 `ACTIVE` (`employee-login` `verify_jwt: false`, `admin-staff` `verify_jwt: true`).
  - Nhờ khớp `version` 1:1, lần triển khai sau bằng `supabase db push` (hoặc tạo migration mới `> 20261209062632` khi chốt công thức OT chính thức) sẽ nhận diện đủ `11/11` và **chỉ chạy phần bổ sung mới**, không chạy lại 11 bước đã cài.

---

## 5. Chính sách đang chạy thử vs. Cần chốt trước khi chi trả thật

| Chính sách | Trạng thái | Công thức / Giá trị thử nghiệm đang dùng | Lưu ý trước khi chi trả thật |
|---|---|---|---|
| **Tính lương theo giờ & Trễ tối đa `5` phút** | **ĐÃ CHỐT** | `(phút_hợp_lệ / 60) × đơn_giá_giờ`, trễ `≤5p` và đủ giờ còn lại tính đủ ca; giữ nguyên giờ chấm gốc | Đang áp dụng |
| **Nhân lương theo ngày (giờ công trong ca)** | **CHẠY THỬ** | Chủ tiệm tự cài ngày & hệ số (`1×` mặc định, không nhân chồng, ca qua nửa đêm tách theo giờ VN `UTC+7`) | Anh nghiệm thu giao diện & số tiền đối chiếu |
| **Làm thêm ngoài ca đã xác nhận** | **CHƯA CHỐT (CHẠY THỬ `1×`)** | Tách dòng riêng = **`số phút xác nhận × đơn giá giờ (1×)`**, không làm tròn xuống, không tự nhân hệ số ngày/OT | **Không dùng số thử để chi trả thật** trước khi anh chốt công thức OT/ngày lễ chính thức |

---

## 6. Chuẩn phát hành web chính & Quy trình Rollback đã diễn tập

- **Hiện trạng đã xác minh (không đụng lúc này):** DNS `CNAME chamcong.meehoasg.com` → `alext-tech98.github.io.` (`proxied: false`), GitHub Pages đang `https_enforced: false`; nhánh `fix/meehoa-time-recovery` chưa merge `main`.
- **Chuẩn phát hành sẽ đưa lên khi được duyệt:** dùng trực tiếp Worker nhân viên [workers/employee-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/employee-portal/wrangler.json) (`npm run build:employee && npm run verify:employee-bundle`, giữ `VITE_PORTAL_MODE=employee`, bỏ `VITE_NOINDEX` cho bản chạy thật nếu cần) cho nhân viên và Worker [workers/manager-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/manager-portal/wrangler.json) có Cloudflare Access OTP cho quản lý. Quy trình [deploy.yml](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/.github/workflows/deploy.yml) chỉ chạy CI xác minh `build:employee` khi push `main` và chỉ đẩy GitHub Pages khi bấm thủ công `workflow_dispatch`.
- **Cách quay lại nhanh (< 5 giây API, đã diễn tập thực tế trên `V2 = a3ff3f26... → V1 = d1428e5c... → V2`):** chạy `npx wrangler rollback <version_id> -c workers/employee-portal/wrangler.json -m "Rollback incident" -y`; với nhánh dự phòng Pages (< 2 phút) chạy `git revert -m 1 <merge_commit_sha>` + `workflow_dispatch`; tuyệt đối không xóa bảng dữ liệu append-only `attendance_events`. Giữ mở kỳ lương đầu đến khi đối soát khớp thủ công 100% trước khi khóa.
