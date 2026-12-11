# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Hệ thống Chính + Pilot D1 + Local Mock)

> **Kết luận trạng thái:** **ĐẠT ĐỦ 3/3 MỤC CHUẨN BỊ PHÁT HÀNH TRÊN MÔI TRƯỜNG THỬ** *(đã khóa chuẩn phát hành Worker nhân viên, tắt `disable_signup: true`, và diễn tập quay lại `V2 → V1 → V2` không mất/trùng lượt; còn phần duyệt mở web thật & chốt công thức OT chính thức trước khi chi trả thật)*  
> - **Supabase sạch (`MEEHOA TIME` / `meehoa-time-clean` `kuawjxyzmbdnrrzbadob`):** **ĐẠT E2E + KHỚP LỊCH SỬ `11/11`** (`202609160001` → `20261209062632_login_rate_limit`, **`20/20` bảng bật RLS**, **`disable_signup: true`** chặn `POST /auth/v1/signup` với `422 signup_disabled`, `employee-login` v2 chặn quản lý ở cổng nhân viên & rate-limit `429`, `admin-staff` v2 `ACTIVE`, giữ nguyên `Org 1` đã khóa kỳ, `Org 2`/`NVTEST` và `Org 3`).  
> - **Hai Worker nối trực tiếp hệ thống chính (`kuawjxyzmbdnrrzbadob`):**  
>   - **Chuẩn phát hành cổng nhân viên (`https://meehoa-time-employee.meehoasg.workers.dev/`, [workers/employee-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/employee-portal/wrangler.json)):** `V2 = a3ff3f26-c47a-434d-941c-0b89ae74c643` (`V1 = d1428e5c-f517-4e70-9999-875e409025af`), build bằng `npm run build:employee` (`VITE_PORTAL_MODE=employee`, xác minh `!0` qua `verify:employee-bundle`), trả `HTTP/2 200`, `x-robots-tag: noindex, nofollow`, `/release-meta.json` trả `"portal":"employee"`. [.github/workflows/deploy.yml](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/.github/workflows/deploy.yml) đã khóa không tự deploy chế độ chung khi push `main`.  
>   - **Cổng quản lý (`https://meehoa-time-staging.meehoasg.workers.dev/`, [workers/manager-portal/wrangler.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/manager-portal/wrangler.json)):** Version `7cfd0faf-bbe0-46e0-a80a-a4a7b351aa5a`, giữ nguyên Cloudflare Access OTP (`HTTP/2 302`).  
> - **Diễn tập quay lại phiên bản (`wrangler rollback` trên `meehoa-time-employee`):**  
>   - Chuyển `V2 (a3ff3f26...) → V1 (d1428e5c...)` trong **`3,59s`**, `/release-meta.json` chuyển sang SPA HTML của `V1`, kiểm tra trình duyệt thật `NVUAT01` đăng nhập `1` lần & tải lại vẫn giữ phiên; khôi phục `V1 → V2 (a3ff3f26...)` khôi phục `100%` traffic về `V2` & `/release-meta.json`.  
>   - Đối chiếu Postgres qua cả `3` mốc (trước diễn tập → đang ở `V1` → sau khôi phục `V2`): `attendance_events` giữ nguyên tuyệt đối **`32` dòng / `32` `id` / `32` `idempotency_key` duy nhất** (`Org 1: 8`, `Org 2: 13`, `Org 3: 11`), kỳ khóa `Org 1` (`452.500đ`) & `Org 3` (`610.000đ`) không đổi, `NVTEST` `4/4` `scheduled` + `0` events.  
> - **Bản thử Pilot iPhone GPS (`https://meehoa-time-pilot.meehoasg.workers.dev/` / D1 `meehoa-time-pilot-db`):** Bảo toàn nguyên vẹn `2` bản ghi GPS của `NVPILOT01` ngày `09/12` (`98fe9c63...` `12:54:07` VN; `16cafcb7...` `12:54:13` VN).  
> - **Chính sách tính thử (`202612090003`):** **Nhân lương theo ngày** & **Làm thêm ngoài ca `1×` thử nghiệm** — **CHƯA dùng trả lương thực tế**; xem [GO_LIVE_AND_SECURITY_RUNBOOK.md](./GO_LIVE_AND_SECURITY_RUNBOOK.md).

---

## 1. Bảng bằng chứng kiểm thử tách bạch theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả xác minh | Phần còn thiếu / lưu ý |
|---|---|---|---|
| **Cổng nhân viên bản chính, tắt tự đăng ký & chống lộ quản lý** | `https://meehoa-time-employee.meehoasg.workers.dev/` (`V2 = a3ff3f26-c47a-434d-941c-0b89ae74c643`) + `employee-login` v2 trên `kuawjxyzmbdnrrzbadob` (`Org 3`) | Mở trực tiếp trả **`HTTP/2 200`** (không qua Cloudflare OTP); `/auth/v1/settings` trả **`disable_signup: true`** và `POST /auth/v1/signup` bị chặn **`422 signup_disabled`**; tài khoản quản lý tạo (`NVUAT01`, `NVUAT02`, `NVMAIN01`) đăng nhập **`200`**; `QLUAT01` & `QLUATAD` bị chặn **`403 MANAGER_PORTAL_REQUIRED`** trên cổng nhân viên nhưng vẫn vào **`200`** ở cổng quản lý (`meehoa-time-staging` giữ **`HTTP/2 302`** Cloudflare Access OTP); `RLPROBE99` 5 lần sai → `429 TOO_MANY_ATTEMPTS`. | Không còn lỗ hổng tự đăng ký công khai trên kho thử `kuawjxyzmbdnrrzbadob` |
| **Diễn tập Rollback `V2 → V1 → V2` trên Worker chính** | `meehoa-time-employee` (`workers/employee-portal/wrangler.json`) + `kuawjxyzmbdnrrzbadob` + `pilot-worker` D1 | Quay lại `V2 (a3ff3f26...) → V1 (d1428e5c...)` (`3,59s`) → khôi phục `V1 → V2 (a3ff3f26...)`: Chrome `390×844` đăng nhập `1` lần & reload giữ phiên trên cả `V1` & `V2`; đối chiếu Postgres qua `3` mốc giữ nguyên **`32` bản ghi / `32` UUID / `32` `idempotency_key` duy nhất** (`Org 1: 8`, `Org 2: 13`, `Org 3: 11`), kỳ khóa `452.500đ` & `610.000đ` nguyên vẹn, `pilot-worker` D1 giữ `2` bản ghi `NVPILOT01`. | Không mất hoặc trùng bất kỳ lượt chấm nào khi rollback |
| **Chấm công, reload & 2 ca/ngày trên bản chính** | Headless Chrome `390×844` trên `meehoa-time-employee.meehoasg.workers.dev` + `kuawjxyzmbdnrrzbadob` (`Org 3`, `NVUAT01`) | Ngoài `120m` (UI + RPC `capture_attendance`) bị từ chối `OUTSIDE_GEOFENCE` và lưu **`0` dòng**; trong `120m` bấm `Check-in` & retry cùng `idempotency_key` trả về đúng **1 event** không trùng; hoàn thành `Ca sáng UAT` xong `Ca chiều UAT` vẫn mở chấm; `Ca chiều UAT` chấm trong `5p` đầu áp đúng `payable_start === starts_at` (`0` cảnh báo trễ); sau `Check-out` + reload vẫn giữ **`ĐÃ HOÀN THÀNH CA HÔM NAY`** (`Giờ vào` / `Giờ ra`) và tách riêng thẻ đọc **`CA TIẾP THEO`** (`10/12`, không nút chấm) — đã kiểm chứng trực quan qua `main-uat-01-employee-completed.png`. | Không yêu cầu chủ tiệm lặp lại bài GPS pilot. |
| **GPS thực địa iPhone Safari tại tiệm** | **Pilot Worker** (`meehoa-time-pilot` / D1 `meehoa-time-pilot-db`, tách kho chính) | Anh xác minh trực tiếp tại tiệm ngày `09/12` với `NVPILOT01`: lưu đúng **1 `check_in` (`12:54:07`)** và **1 `check_out` (`12:54:13`)**; 2 bản ghi cũ còn nguyên vẹn. | Đạt trên pilot Worker D1; bản chính chỉ có thêm tài khoản `NVMAIN01` dự phòng nếu anh muốn thử riêng 1 lượt. |
| **E2E nghiệp vụ, Duyệt công, Đổi ca, Nhân lương ngày, Làm thêm `1×` & Khóa kỳ trên bản chính** | `Org 3` (`kuawjxyzmbdnrrzbadob`: `QLUAT01`, `QLUATAD`, `NVUAT01`, `NVUAT02` @ `30.000đ/h`) + đối chiếu `Org 1`/`Org 2` | **Đạt 100% trên Postgres thật**: `2×` ngày `06/12` & `08/12`; thiếu giờ ra `04/12` tự phát hiện, chặn duyệt rỗng (`EXPLICIT_PAYABLE_REQUIRED`), xác nhận `120m` giữ nguyên `check_in` gốc `08:00:00+07`; `NVUAT01` trước xác nhận `20p` OT = **`420.000đ`** (`0đ` OT, `20p` chờ), sau xác nhận `20p` = **`430.000đ`** (`+10.000đ` tách riêng); `NVUAT02` ca qua đêm `05/12 22:00 → 06/12 02:00` tách **`60.000đ` (`1×`) + `120.000đ` (`2×`) = `180.000đ`**; đổi ca chặn `SHIFT_ALREADY_STARTED`, hỗ trợ từ chối/hủy, chặn `SWAP_SCHEDULE_OVERLAP`, tự hủy đơn cạnh tranh và hoán đổi nguyên tử `14/12 ↔ 12/12` (`0` đơn đổi ca vào hàng đợi quản lý); `lock_payroll_period` khóa kỳ `2026-12` (`is_locked = true`) và chặn sửa hệ số sau khóa (`PAYROLL_PERIOD_LOCKED`). | `Org 1` kỳ khóa (`212.500đ`, `240.000đ`, `0đ`) và `Org 2` `NVTEST` (`4/4` ca `scheduled`, `0` events) **nguyên vẹn 100%**. |
| **Unit test, Mock `TC01–TC13`, Lint & TypeScript** | `vitest`, `node --test`, `oxlint`, `tsc --noEmit` trên nhánh `fix/meehoa-time-recovery` | **Vitest `49/49 PASS`** (`time-engine` `30`, `data-service` `6`, `acceptance-scenarios` `13`), **`pilot-worker` `4/4 PASS`**, `oxlint` **`0 errors / 0 warnings`**, `tsc` thoát `0`. | Xác minh sau lần sửa mã nguồn cuối. |

---

## 2. Chi tiết kiểm thử E2E trên Hosted Supabase thật (`kuawjxyzmbdnrrzbadob`)

Toàn bộ dữ liệu dưới đây chạy bằng **tài khoản giả (`QL01`, `NV01`, `NV02`, `QLTEST`, `QLADMIN`, `NVTEST`, `NVLINH`, `NVMAI`, `NVAN`)**, không đụng kho OPS (`zxnfhshnavbmvdthrmrd`), không dùng mật khẩu thật.

### Kiểm chứng bổ sung đợt bàn giao iPhone & chống lưu ngoài `120m`
- Đã căn khớp lịch sử cài đặt trong `supabase_migrations.schema_migrations` (`202609160001` → `202612090003`) để các lần deploy sau bằng CLI chỉ chạy phần mới, không chạy lại các bước đã cài.
- Đã sửa lỗi `lib/supabase.ts` (`'env' in import.meta` làm `hasSupabase = false` trong bundle tĩnh `build:static`), build lại và xác minh bundle `meehoa-time-staging` nối trực tiếp tới `kuawjxyzmbdnrrzbadob.supabase.co` không chứa mock.
- Tổ chức cô lập `MEEHOA TIME - Thử nghiệm iPhone` giữ nguyên tài khoản `NVTEST` (`25.000đ/giờ`, **`4/4` ca `scheduled`**, **`0` lượt chấm** trong `attendance_events`) để anh thử GPS trong vùng `120m`.
- Gọi RPC `capture_attendance` của `NVTEST` với tọa độ ngoài `120m` `(10.805, 106.715)` bị máy chủ từ chối `OUTSIDE_GEOFENCE`.

### Kết quả đối chiếu Nhân lương theo ngày & Làm thêm ngoài ca `1×` (`NVLINH`, `NVMAI` @ `30.000đ/giờ`)
- **Phân quyền & ghi đè:** Chỉ `QLTEST` (`owner`) cài được hệ số; `QLADMIN` (`admin`) & `NVLINH` (`employee`) bị chặn `OWNER_REQUIRED_FOR_DAY_MULTIPLIER`. Cài `08/12` `1,5×` rồi ghi đè `2×` cho kết quả `2×` (không nhân chồng); đưa `13/12` về `1×` giữ lại đủ `5` dòng lịch sử (`set`, `update`, `remove`).
- **`NVLINH` (Thảo Linh, `30.000đ/giờ`):**
  - Ngày thường `07/12` (`1×`, check-in `08:04`, check-out `12:00` hưởng grace `≤5p`): `240p` × `30.000đ/h` = **`120.000đ`**.
  - Ngày `08/12` (`2×`, check-in `08:03`, check-out `12:20` giữ nguyên chấm gốc): công trong ca `240p` × `2×` = **`240.000đ`** (cộng thêm `+120.000đ`). Tổng công trong ca = **`360.000đ`**.
  - Làm thêm `20p` ngoài ca (`08/12`): trước khi quản lý xác nhận = **`0đ`** (`20p` chờ xác nhận, tổng `360.000đ`); sau khi `QLTEST` xác nhận `20p` = **`10.000đ`** tách dòng riêng (`20/60 × 30.000đ × 1×`, không nhân hệ số ngày/OT), tổng kỳ = **`370.000đ`**.
- **`NVMAI` (Ngọc Mai, `30.000đ/giờ`, ca qua nửa đêm `07/12 22:00 → 08/12 02:00`):** tách đúng giờ Việt Nam (`120p` thuộc `07/12` × `1×` = **`60.000đ`**, `120p` thuộc `08/12` × `2×` = **`120.000đ`**), tổng = **`180.000đ`**.
- **Đổi ca vào ngày có hệ số:** `NVLINH` (`10/12`, `1×`) ↔ `NVMAI` (`11/12`, `1,5×`) hoán đổi nguyên tử qua `request_shift_swap` / `respond_shift_swap`, hiện nhãn `1,5×` ngay trên thẻ trước/sau & bảng lịch.

---

## 3. Chi tiết Vitest & Pilot Unit (`49/49 PASS` + `4/4 PASS`)

- **`tests/time-engine.test.ts` (30/30 PASS):** đi trễ `4p` đủ ca (`240p`), đi trễ `4p` + về sớm `20p` (`216p`), ca `4h` + ra muộn `20p`, tách ca qua nửa đêm (`splitShiftByVnDate`, kể cả kết thúc `00:00`), và bộ test `25–28` kiểm tra `selectAttendanceDashboard` (giữ `completedTodayShifts` sau checkout/reload, tách `nextShift`, 2 ca/ngày, ca qua đêm và không tràn ca `00:00` ngày trước).
- **`tests/data-service.test.ts` (6/6 PASS):** kiểm tra tầng dịch vụ, cấu trúc `ApprovalItemData` mới & chống rò rỉ dữ liệu.
- **`tests/acceptance-scenarios.test.ts` (13/13 PASS, `TC01–TC13`):**
  - `TC01–TC12`: ca chuẩn/qua đêm, grace `≤5p`, chống sửa/vượt giờ OT, tách công ngày lễ, quên chấm ra, làm thêm `1×` thử nghiệm, `Duyệt đơn`, `Đổi ca` 2 chiều, **Nhân lương theo ngày** & chặn sửa kỳ đã khóa (`PAYROLL_PERIOD_LOCKED`).
  - `TC13`: `fetchAttendanceDashboard` giữ thẻ hoàn thành + giờ chấm gốc sau checkout và tải lại phiên, tách `nextShift` đọc-only, mở chấm ca 2 trong ngày và giữ ca qua đêm sau tải lại.
- **`pilot-worker/test/attendance-view.test.mjs` (4/4 PASS):** bộ kiểm tra hiển thị trên bản pilot D1 tách riêng.
