# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Hệ thống Chính + Pilot D1 + Local Mock)

> **Kết luận trạng thái:** **CHƯA SẴN SÀNG DEPLOY WEB CHÍNH** *(bản chính đã vượt qua toàn bộ kiểm thử bắt buộc trên `kuawjxyzmbdnrrzbadob` + Worker thử riêng và có phương án quay lại `< 2 phút`; còn chờ chủ tiệm tắt `disable_signup: false`, chốt chính sách OT chính thức và duyệt dọn dữ liệu giả / bật HTTPS `chamcong.meehoasg.com`)*  
> - **Supabase sạch (`MEEHOA TIME` / `meehoa-time-clean` `kuawjxyzmbdnrrzbadob`):** **ĐẠT E2E + KHỚP LỊCH SỬ `11/11`** (`202609160001` → `20261209062632_login_rate_limit`, **`20/20` bảng bật RLS**, `employee-login` v2 chặn quản lý ở cổng nhân viên & rate-limit `429`, `admin-staff` v2 `ACTIVE`, nghiệm thu trọn luồng mới trên `Org 3` cô lập, giữ nguyên `Org 1` đã khóa kỳ và `Org 2`/`NVTEST`).  
> - **Hai Worker nối trực tiếp hệ thống chính (`kuawjxyzmbdnrrzbadob`):**  
>   - **Cổng quản lý (`https://meehoa-time-staging.meehoasg.workers.dev/`):** Version `7cfd0faf-bbe0-46e0-a80a-a4a7b351aa5a`, giữ nguyên Cloudflare Access OTP (`HTTP/2 302`).  
>   - **Cổng nhân viên không OTP (`https://meehoa-time-employee.meehoasg.workers.dev/`):** Version `d1428e5c-f517-4e70-9999-875e409025af`, build với `VITE_PORTAL_MODE=employee` (`!0`), trả `HTTP/2 200`, `x-robots-tag: noindex, nofollow`.  
> - **Bản thử Pilot iPhone GPS (`https://meehoa-time-pilot.meehoasg.workers.dev/` / D1 `meehoa-time-pilot-db`):** Bảo toàn nguyên vẹn bằng chứng chấm GPS thật tại tiệm của `NVPILOT01` ngày `09/12` (`98fe9c63...` `check_in` lúc `05:54:07.218Z` = `12:54:07` VN; `16cafcb7...` `check_out` lúc `05:54:13.354Z` = `12:54:13` VN); không trộn dữ liệu hay tài khoản pilot sang hệ thống chính.  
> - **Chính sách tính thử mới nhất (`202612090003`):** **Nhân lương theo ngày** do Chủ tiệm chọn và **Làm thêm ngoài ca `1×` thử nghiệm** (`số phút xác nhận × đơn giá giờ`). Công thức này **CHƯA dùng trả lương thực tế**; xem chi tiết tại [GO_LIVE_AND_SECURITY_RUNBOOK.md](./GO_LIVE_AND_SECURITY_RUNBOOK.md).

---

## 1. Bảng bằng chứng kiểm thử tách bạch theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả xác minh | Phần còn thiếu / lưu ý |
|---|---|---|---|
| **Cổng nhân viên bản chính & chống lộ quản lý** | `https://meehoa-time-employee.meehoasg.workers.dev/` + `employee-login` v2 trên `kuawjxyzmbdnrrzbadob` (`Org 3`) | Mở trực tiếp trả **`HTTP/2 200`** (không qua Cloudflare OTP); `QLUAT01` (`owner`) & `QLUATAD` (`admin`) bị chặn **`403 MANAGER_PORTAL_REQUIRED`**; `RLPROBE99` 5 lần sai → lần 6 trả **`429 TOO_MANY_ATTEMPTS`**; chưa đăng nhập chỉ thấy form đăng nhập; `NVUAT01` đăng nhập `1` lần, reload giữ phiên, bị chặn `admin-staff` (`403`) & mọi RPC quản lý/chỉ chủ tiệm (`OWNER_REQUIRED_FOR_DAY_MULTIPLIER`). | `meehoa-time-staging` giữ nguyên **`HTTP/2 302`** Cloudflare Access OTP; `disable_signup: false` cần chủ tiệm gạt OFF trước go-live. |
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
