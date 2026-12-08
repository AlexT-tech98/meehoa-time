# MEEHOA TIME — Báo cáo Kiểm chứng Kỹ thuật & Nghiệm thu (Hosted Supabase + Staging HTTPS + Local)

> **Kết luận trạng thái:** **CHƯA SẴN SÀNG DEPLOY**  
> - **Supabase sạch (`MEEHOA TIME` / `meehoa-time-clean` `kuawjxyzmbdnrrzbadob`):** **ĐẠT E2E + KHỚP LỊCH SỬ `10/10`** (`202609160001` → `202612090003`, `19/19` bảng bật RLS, thu hồi toàn bộ quyền `anon` và quyền ghi trực tiếp bảng RPC, chặn `admin -> owner` và mật khẩu yếu ở `admin-staff` v2, `T1–T6`, `Duyệt đơn`, `Đổi ca` 2 chiều, **Nhân lương theo ngày** chỉ Chủ tiệm & **Làm thêm ngoài ca `1×` thử nghiệm**, giữ nguyên `NVTEST`/`QLTEST` và kỳ đã khóa `Org 1`).  
> - **Bản thử HTTPS riêng nối kho thật (`https://meehoa-time-staging.meehoasg.workers.dev/`):** Đã cập nhật & deploy phiên bản **`4405c130-00e7-440b-a70f-e36a50ce854f`** trên Cloudflare Workers + khóa Cloudflare Access (`workjocelyn7@gmail.com`, trả `HTTP/2 302`); kiểm tra desktop `1280×900` và di động `390×844` trên bản tĩnh nối `kuawjxyzmbdnrrzbadob` xác nhận không tràn ngang (`390/390`) ở cả `Cài đặt → Nhân lương theo ngày`, `Lịch làm` (ca qua đêm + đổi ca) và `Bảng lương`.  
> - **iPhone Safari tại tiệm:** Anh đã xác minh **ngoài vùng báo `"Ngoài phạm vi"`**; **trong vùng `120m` (check-in → check-out → tải lại trang) CHƯA THỬ.**  
> - **Chính sách tính thử mới nhất (`202612090003`):** Thay phương án hệ số OT cố định `1.5×` trước đây bằng **Nhân lương theo ngày** (chủ tiệm tự chọn ngày + hệ số cho giờ trong ca) và **Làm thêm ngoài ca `1×` thử nghiệm** (`số phút xác nhận × đơn giá giờ`, tách dòng riêng). Công thức này **CHƯA dùng trả lương thực tế**; xem chi tiết tại [GO_LIVE_AND_SECURITY_RUNBOOK.md](./GO_LIVE_AND_SECURITY_RUNBOOK.md).

---

## 1. Bảng bằng chứng kiểm thử theo từng môi trường

| Phạm vi kiểm tra | Môi trường thực tế | Kết quả xác minh | Phần còn thiếu / lưu ý |
|---|---|---|---|
| **Ngoài vùng `120m` trên bản nối kho thật** | (1) RPC `capture_attendance` trên `kuawjxyzmbdnrrzbadob` với token `NVTEST` + tọa độ `(10.805, 106.715)`<br>(2) UI staging (`lib/supabase.ts` đã sửa) đăng nhập `NVTEST` thật qua `employee-login` (`HTTP 200`)<br>(3) Phản hồi thực tế của anh trên Safari iPhone | (1) Server trả lỗi `OUTSIDE_GEOFENCE`, bảng `attendance_events` của `NVTEST` giữ **`0` dòng**, cả 4 ca giữ `scheduled`<br>(2) UI nạp đúng ca từ `kuawjxyzmbdnrrzbadob`; khi WebView không lấy được GPS báo timeout và ghi **`0` dòng** vào kho<br>(3) Anh xác nhận trên Safari iPhone ngoài vùng báo **`Ngoài phạm vi`** | Cần anh bấm thử **trong vùng `120m`** trực tiếp trên Safari iPhone tại `meehoa-time-staging` |
| **Giới hạn truy cập bản thử riêng** | `https://meehoa-time-staging.meehoasg.workers.dev/` (Cloudflare Access `MEEHOA Owner Only`) | `curl -sSI` sau deploy `4405c130-00e7-440b-a70f-e36a50ce854f` trả **`HTTP/2 302`** chuyển hướng về Cloudflare Access (`workjocelyn7@gmail.com`) | Người ngoài không vào được app thử |
| **Đối chiếu cấu trúc, lịch sử `10/10` & phân quyền 4 vai trò** | `kuawjxyzmbdnrrzbadob` (Postgres `17.12.0.002` + `admin-staff` v2) | `list_migrations` khớp **1:1** `202609160001..202612090003`; **`19/19` bảng bật RLS** (gồm `day_multipliers` & `day_multiplier_histories`); thu hồi hết quyền `anon`, thu hồi ghi trực tiếp bảng RPC, siết `explanations_insert`, trigger `guard_profiles_mutation()`, khóa `search_path` cho helper `public`; kiểm thử thực tế `anon`/`employee`/`admin`/`owner` trên lương, duyệt công, OT, đổi ca, **Nhân lương theo ngày** (chỉ `owner`) & mật khẩu yếu đạt 100% | Ghi nhận riêng cảnh báo HIBP gói Free (đã giảm thiểu bằng `admin-staff` v2 + tắt self-signup) và các RPC `SECURITY DEFINER` có chủ đích |
| **E2E `Duyệt đơn`, `Đổi ca`, `Nhân lương theo ngày` & `Làm thêm 1×` trên kho thật** | Tổ chức 2 trên `kuawjxyzmbdnrrzbadob` (`QLTEST`, `QLADMIN`, `NVLINH` & `NVMAI` `30.000đ/h`; giữ nguyên `NVTEST` `4/4` ca `scheduled`, `0` events) | **Đạt 100% trên Postgres thật**: `QLADMIN`/`NVLINH` bị chặn `OWNER_REQUIRED_FOR_DAY_MULTIPLIER`; ghi đè `08/12` `1,5× → 2×` không nhân chồng + xóa `13/12` về `1×` lưu `5` dòng lịch sử; `NVLINH` trước xác nhận `20p` = **`360.000đ`** (`07/12` `120.000đ` + `08/12` `240.000đ`, `0đ` làm thêm), sau xác nhận `20p` tách riêng **`+10.000đ`** (`1×` chính xác) = **`370.000đ`** giữ nguyên chấm gốc `08:03`/`12:20`; `NVMAI` ca qua đêm `07/12 22:00 → 08/12 02:00` tách **`60.000đ` (`1×`) + `120.000đ` (`2×`) = `180.000đ`**; `Đổi ca` `10/12 ↔ 11/12` (`1,5×`) hoán đổi nguyên tử | Công thức thử nghiệm (`1×` làm thêm ngoài ca) **chưa dùng trả lương thật** |
| **Giao diện Desktop `1280×900` & Di động `390×844`** | Headless Chrome trên bundle tĩnh `index--Iiddz4s.js` nối trực tiếp `kuawjxyzmbdnrrzbadob` | **`390/390` (`0` tràn ngang)**; đã chụp & kiểm tra trực quan `Cài đặt → Nhân lương theo ngày` (khóa `QLADMIN` chỉ xem), `Lịch làm` (nhãn `2×`/`1,5×`, tách ca qua đêm theo ngày VN, đổi ca `1,5×`) và `Bảng lương` (`370.000đ` / `180.000đ`, tách `20p (10.000đ)`) | Chưa bấm thử chấm công trong vùng `120m` trên Safari iPhone thật ngoài tiệm |
| **Trọn luồng Supabase Hosted (`T1–T6`)** | Tổ chức E2E (`QL01`/`NV01`/`NV02`) trên `kuawjxyzmbdnrrzbadob` | Kỳ test `2026-12` của `QL01` đã khóa (`212.500đ`, `240.000đ`, `0đ`) **giữ nguyên 100%** sau migration `202612090003` (`private.is_date_in_locked_period` = `true`) | Không tính lại kỳ lương đã khóa |
| **Unit test, Lint & TypeScript** | `npm test` (`vitest`), `npm run lint` (`oxlint`), `npx tsc --noEmit` | **44/44 PASS**, `0 errors / 0 warnings`, `tsc` thoát `0` | Chạy sau lần sửa cuối |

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

## 3. Chi tiết Vitest (`44/44 PASS`)

- **`tests/time-engine.test.ts` (26/26 PASS):** đi trễ 4p đủ ca (`240p`), đi trễ 4p + về sớm 20p (`216p`), ca 4h + ra muộn 20p giữ nguyên công thường `240p` và thông báo cảnh báo OT đúng từng chữ, tách ca qua nửa đêm theo ngày VN (`splitShiftByVnDate`, `formatMultiplierVi`) kể cả ca kết thúc đúng `00:00`.
- **`tests/data-service.test.ts` (6/6 PASS):** kiểm tra tầng dịch vụ, cấu trúc `ApprovalItemData` mới & chống rò rỉ dữ liệu.
- **`tests/acceptance-scenarios.test.ts` (12/12 PASS, `TC01–TC12`):**
  - `TC01–TC09`: các ca chuẩn, ca qua đêm, đi trễ 4p/ra muộn 20p, chặn xin OT vượt giờ thực tế, tách công ngày lễ, xử lý quên chấm ra & làm thêm `1×` thử nghiệm (`TC03`, `TC06`).
  - `TC10`: `Duyệt đơn` tách `Thiếu lượt chấm` và `Tăng ca`, chặn duyệt mù khi `Chưa có giải trình`, xác nhận công thực tế giữ nguyên giờ chấm gốc và ghi người duyệt/thời điểm/ghi chú.
  - `TC11`: `Đổi ca` 2 chiều trong `Lịch làm` — đồng ý hoán đổi 2 ca, từ chối, hủy, chặn trùng ca qua đêm, chặn ca đã bắt đầu/đã chấm, tự hủy đơn cạnh tranh, ẩn đơn đổi ca khỏi `Duyệt đơn` và kiểm tra RLS.
  - `TC12`: `Nhân lương theo ngày` chỉ Chủ tiệm (`OWNER_REQUIRED_FOR_DAY_MULTIPLIER`), ghi đè không nhân chồng, tách ca qua nửa đêm theo giờ VN (`10/12` `1×` + `11/12` `2×`), đổi ca sang ngày `1,5×`, tách riêng làm thêm `20p` (`0đ → 10.000đ`) và chặn sửa trên kỳ đã khóa (`PAYROLL_PERIOD_LOCKED`).
