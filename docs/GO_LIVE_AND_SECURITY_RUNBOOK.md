# MEEHOA TIME — Báo cáo Bảo mật, Quy trình Dọn Test, Bảng Chốt Lương & Kế hoạch Đưa lên Web Chính

> **Trạng thái hiện tại:** **CHƯA SẴN SÀNG DEPLOY WEB CHÍNH**  
> **Phạm vi đã kiểm chứng:** Kho Supabase thử `kuawjxyzmbdnrrzbadob` (`9/9` migration, Edge Function `admin-staff` v2 `ACTIVE`), không nâng gói trả phí, không chạm kho OPS (`zxnfhshnavbmvdthrmrd`), không chạm `meehoasgg`, DNS `meehoasg.com`, web thật `chamcong.meehoasg.com` hay nhánh `main`.

---

## 1. Rà soát 2 cảnh báo bảo mật, phương án gói Free & kiểm thử 4 vai trò

### 1.1. Hai cảnh báo trên Supabase Security Advisor

| Cảnh báo Advisor | Mức | Tình trạng sau xử lý (`202612090002` + `admin-staff` v2) | Đã sửa những gì / Lý do giữ lại |
|---|---|---|---|
| `authenticated_security_definer_function_executable` (`13` hàm `SECURITY DEFINER` trong `public`) | `WARN` | **Đã vá rỗng quyền trực tiếp quanh các hàm; giữ `WARN` có kiểm soát đối với 13 RPC nghiệp vụ** | **Đã sửa thực chất:** (1) Thu hồi toàn bộ quyền bảng/view của `anon` trên `17` bảng + `payroll_fund_realtime`; (2) Thu hồi `TRUNCATE`, `REFERENCES`, `TRIGGER` của `authenticated` và chặn `INSERT/UPDATE/DELETE` trực tiếp từ client trên `10` bảng/view ghi qua RPC (`attendance_events`, `attendance_exceptions`, `audit_logs`, `organizations`, `overtime_requests`, `payroll_fund_realtime`, `payroll_lines`, `payroll_periods`, `shift_swap_requests`, `wage_histories`; riêng `explanations` chỉ giữ `SELECT, INSERT`); (3) Siết RLS `explanations_insert` bắt buộc `status = 'submitted'` và `reviewed_* IS NULL`; (4) Cập nhật `save_staff_compensation` + gắn trigger `private.guard_profiles_mutation()` chặn `admin` nâng quyền lên `owner`/`admin`, sửa hồ sơ `owner` hoặc sửa lương trực tiếp ngoài RPC; (5) Khóa `search_path = ''` cho `public.current_org()` và `public.is_manager()`.<br>**Lý do còn `WARN`:** Advisor tự động cảnh báo mọi hàm `SECURITY DEFINER` cho `authenticated` gọi qua API (`capture_attendance`, `submit_overtime_request`, `confirm_exception_payable`, `review_*`, `request/respond/cancel_shift_swap`, `list_swappable_shifts`, `refresh/lock_payroll_period`, `save_staff_compensation`). Đây là cổng ghi duy nhất có kiểm tra `auth.uid()`, `private.is_manager()`, khóa kỳ lương và ghi `audit_logs`, nên phải giữ `SECURITY DEFINER`. |
| `auth_leaked_password_protection` (Kiểm tra mật khẩu lộ HaveIBeenPwned) | `WARN` | **Còn `WARN` ở tầng Auth Dashboard (giới hạn gói Free); đã giảm thiểu bằng mã nguồn miễn phí** | **Lý do còn lại:** Supabase chỉ mở tính năng đối chiếu HIBP từ gói **Pro** trở lên (theo đúng yêu cầu **không nâng gói, không phát sinh phí**).<br>**Phương án đã áp dụng miễn phí trên gói hiện tại:** (1) `admin-staff` tạo mật khẩu ngẫu nhiên `17` ký tự đủ cả 4 nhóm (hoa, thường, số, ký tự `@`) bằng `crypto.getRandomValues`; (2) nếu truyền mật khẩu tùy chọn khi tạo nhân viên, `validateCustomPassword` bắt buộc tối thiểu `10` ký tự (`12` ký tự với `admin`), đủ 4 nhóm ký tự, không trùng mã nhân viên và chặn các mật khẩu yếu phổ biến (`WEAK_OR_COMPROMISED_PASSWORD`); (3) khi mở cho nhân viên thật, **tắt tính năng tự đăng ký (`Enable email signup` OFF)** trong Supabase Auth để chỉ `owner`/`admin` mới tạo được tài khoản qua `admin-staff` (`verify_jwt: true`). |

### 1.2. Kết quả kiểm thử phân quyền thực tế trên `kuawjxyzmbdnrrzbadob` (`4` vai trò × `4` nghiệp vụ)

Đã kiểm tra trực tiếp bằng JWT/phiên thật của `anon`, `employee` (`NVLINH`, `NVMAI`, `NVAN`), `admin` (`QLADMIN`) và `owner` (`QLTEST`) trong tổ chức thử `MEEHOA TIME - Thử nghiệm iPhone` (không động tới `NVTEST` hay tổ chức `QL01`):

| Vai trò | Lương (`profiles`, `payroll_*`, `wage_histories`) | Duyệt công (`attendance_exceptions`, `explanations`) | Duyệt tăng ca (`overtime_requests`) | Đổi ca (`shift_swap_requests`, `shifts`) |
|---|---|---|---|---|
| **`anon`** (chưa đăng nhập) | Bị chặn đọc toàn bộ bảng (`42501`) và bị chặn mọi RPC lương. | Bị chặn đọc bảng (`42501`) và mọi RPC duyệt công. | Bị chặn đọc bảng (`42501`) và mọi RPC OT. | Bị chặn đọc bảng (`42501`) và `list_swappable_shifts` / mọi RPC đổi ca. |
| **`employee`** (`NVLINH`, `NVMAI`, `NVAN`) | Chỉ đọc đúng dòng của bản thân; sửa thẳng `hourly_rate` đổi `0` dòng; bị chặn `save_staff_compensation` và `refresh_payroll_period` (`PERMISSION_DENIED_NOT_MANAGER`). | Chỉ gửi `explanations` cho ngoại lệ của chính mình với `status = 'submitted'`; bị chặn giả mạo `status = 'approved'` (`42501`) và bị chặn mọi RPC duyệt (`PERMISSION_DENIED_NOT_MANAGER`). | Chỉ gửi qua `submit_overtime_request`; bị chặn chèn thẳng `overtime_requests` (`42501`) và bị chặn `review_overtime` (`PERMISSION_DENIED_NOT_MANAGER`). | `list_swappable_shifts` không trả cột lương; bị chặn tự sửa `shifts`/`shift_swap_requests` (`42501` / `0` dòng); bị chặn tự duyệt đơn của mình (`ONLY_TARGET_CAN_RESPOND`); không thấy đơn đổi ca của cặp khác. |
| **`admin`** (`QLADMIN`) | Được đổi lương `employee` qua `save_staff_compensation` và chạy `refresh_payroll_period`; bị chặn sửa thẳng `profiles.hourly_rate` (`USE_SAVE_STAFF_COMPENSATION_RPC`), chặn nâng vai trò thành `owner` (`OWNER_REQUIRED_FOR_ROLE_CHANGE`), chặn sửa hồ sơ `owner` (`OWNER_REQUIRED_FOR_OWNER_PROFILE`), chặn đổi lương `owner`/`admin` (`OWNER_REQUIRED_FOR_PRIVILEGED_COMPENSATION`), chặn tạo `admin` mới (`OWNER_REQUIRED_TO_CREATE_ADMIN`). | Được gọi RPC duyệt công (`confirm_exception_payable`, `review_explanation`, `review_attendance_exception`); bị chặn sửa thẳng bảng `attendance_exceptions` / `explanations` (`42501`). | Được gọi `review_overtime`; bị chặn sửa thẳng bảng `overtime_requests` (`42501`). | Xem được đơn đổi ca trong tiệm (`shift_swap_read`) nhưng **bị chặn đồng ý/từ chối thay nhân viên** (`ONLY_TARGET_CAN_RESPOND`). |
| **`owner`** (`QLTEST`) | Toàn quyền chỉnh lương cho mọi vai trò qua `save_staff_compensation` (vẫn chặn sửa thẳng `profiles.hourly_rate` để bắt buộc ghi `wage_histories` + `audit_logs`), quản lý mở/khóa kỳ lương và tạo/reset `admin`. | Toàn quyền duyệt/xác nhận công qua RPC, ghi nhận `reviewed_by`/`resolved_at`/`review_note`. | Toàn quyền duyệt/từ chối OT qua `review_overtime`. | Xem được đơn đổi ca của tiệm nhưng **không thể đồng ý/từ chối thay nhân viên** (`ONLY_TARGET_CAN_RESPOND`). |

---

## 2. Quy trình dọn tài khoản giả trước khi mở cho nhân viên thật

> **Lưu ý:** **CHƯA thực hiện bước này ngay lúc này** vì cần giữ nguyên `NVTEST` (`4` ca `08/12–11/12`, `0` lượt chấm) và `QLTEST` trên `kuawjxyzmbdnrrzbadob` để anh thử GPS trong vùng `120m` trên Safari iPhone tại tiệm.

Khi anh thử iPhone xong và chuẩn bị đón nhân viên thật trên `kuawjxyzmbdnrrzbadob`, thực hiện lần lượt:
1. **Sao lưu nhẹ (tùy chọn):** xuất bản ghi đối chiếu thử nếu cần giữ làm lưu trữ nội bộ.
2. **Dọn 2 tổ chức thử & tài khoản `@auth.meehoasg.com` cũ** (chỉ chạy trong SQL Editor / script quản trị với quyền `postgres`/`service_role` trên đúng `kuawjxyzmbdnrrzbadob`):
   - Hai tổ chức giả cần dọn:
     - `6bb0f068-3cc9-4e4e-a8fe-f052d8808e3b` (`MEEHOA TIME`: `QL01`, `NV01`, `NV02`).
     - `a1ea0156-fad8-4d0b-8d2d-bed82fe0b87c` (`MEEHOA TIME - Thử nghiệm iPhone`: `QLTEST`, `NVTEST`, `QLADMIN`, `NVLINH`, `NVMAI`, `NVAN`).
   - Thu thập toàn bộ `id` của các hồ sơ thuộc 2 `organization_id` trên trước khi xóa dữ liệu tổ chức thử (nếu xóa org đang khóa kỳ `6bb0f068-...`, tạm mở hoặc xóa bằng phiên `postgres` không qua client rồi gọi `auth.admin.deleteUser(uid)` cho từng tài khoản giả để sạch cả `auth.users`).
3. **Khởi tạo tổ chức thật sạch duy nhất:**
   - Gọi `public.bootstrap_organization(...)` cho tài khoản `owner` thật của chủ tiệm, gắn tọa độ & bán kính tiệm hoa (`locations`), cài đặt `settings`.
   - Vào **Supabase Dashboard → Authentication → Providers / Email**: tắt **Enable email signup** (tự đăng ký công khai) để tránh người lạ tự tạo user.
   - Tạo danh sách nhân viên thật qua màn hình quản trị (`admin-staff` v2 — tự cấp mật khẩu mạnh 17 ký tự).
4. **Kiểm tra sau dọn:** `SELECT employee_code, role FROM public.profiles ORDER BY employee_code;` chỉ còn đúng nhân sự thật của tiệm, `0` tài khoản thử (`NVTEST`, `QLTEST`, `NV01`...).

---

## 3. Bảng chốt 3 mục chính sách lương (chưa sửa công thức trước khi anh duyệt)

> Các con số đang dùng trên kho thử (`holiday_amount = 0`, OT `1.5×`, phút lẻ đúng từng phút) **chỉ là dữ liệu thử nghiệm** và **không được mặc định làm công thức trả lương thật**. Ví dụ minh họa bên dưới tính theo mức cơ sở **`25.000đ/giờ`** (`~416,67đ/phút`).

| Mục cần chốt | Phương án lựa chọn & Ví dụ minh họa (`25.000đ/giờ`) | Đề xuất | Nguồn chính thức (BLLĐ 2019 & NĐ 145/2020/NĐ-CP) |
|---|---|---|---|
| **1. Lương ngày lễ (trong giờ ca đã xếp)** | - **Phương án A (tổng `300%` cho giờ làm ngày lễ — đề xuất):** Tách `100%` vào **công thường** + **`+200%`** vào **phụ trội ngày lễ** (tổng nhận `300%`). Ví dụ ca `4h` ngày lễ: `100.000đ` công thường + `200.000đ` lương ngày lễ = **`300.000đ`**.<br>- **Phương án B (`300%` trả thêm ngoài lương ngày nghỉ hưởng nguyên lương, tổng `400%`):** Ví dụ ca `4h` = `100.000đ` + `300.000đ` = **`400.000đ`** (áp dụng nếu tiệm trả trọn `100%` lương ngày lễ cho nhân viên kể cả không đi làm, cộng thêm `300%` khi đi làm).<br>- **Phương án C (hệ số thấp hơn `300%`, ví dụ `200%` = `200.000đ` cho 4h):** *Không khuyến nghị vì thấp hơn mức sàn luật định đối với ngày lễ, tết.* | **Phương án A** (tổng `300%`, tách rõ cột công thường `100%` + phụ trội ngày lễ `+200%`) và chốt rõ danh sách ngày lễ áp dụng (theo luật là 11 ngày/năm; ngày bận của shop như 20/10, 8/3 nếu thưởng riêng nên tách thành phụ cấp/thưởng lễ). | **Điều 98 khoản 1 điểm c** & **Điều 112** Bộ luật Lao động 2019 (Luật số `45/2019/QH14`): làm việc vào ngày nghỉ lễ, tết, ngày nghỉ có hưởng lương **ít nhất bằng `300%`** chưa kể tiền lương ngày lễ đối với người hưởng lương ngày.<br>**Điều 55** Nghị định `145/2020/NĐ-CP`. |
| **2. Lương tăng ca đã duyệt (OT) & Quy tắc khi trùng ngày lễ** | - **Ngày thường:**<br>  - `150%` *(đề xuất — sàn luật)*: `1h` OT = **`37.500đ`** (`20p` = **`12.500đ`**).<br>  - `200%` *(cuối tuần/ngày nghỉ hằng tuần hoặc tự thưởng cao hơn)*: `1h` OT = `50.000đ` (`20p` = `16.667đ`).<br>- **Tách riêng ngày lễ khỏi OT & Xử lý khi CẢ HAI cùng xảy ra (OT vào ngày lễ):**<br>  - Giờ trong khung ca ngày lễ đi vào **`holiday_minutes`**. Giờ làm thêm ngoài ca đã duyệt đi vào **`overtime_minutes`** — **không cộng đúp 2 lần phần giống nhau**.<br>  - **Khi vừa tăng ca vừa rơi vào ngày lễ:** áp dụng **hệ số OT ngày lễ tối thiểu `300%`** (ban ngày: `1h` OT = **`75.000đ`**, `20p` = **`25.000đ`**); **nếu OT ban đêm (`22:00–06:00`) trong ngày lễ** theo luật là **`390%`** (`300%` lễ + `30%` đêm + `20% × 300%` thêm đêm ngày lễ = **`97.500đ/giờ`**). Tuyệt đối **không nhân chồng `300% × 150% = 450%`** và **không hạ xuống `150%`**. | **Ngày thường: `150%`**, **Chủ Nhật/ngày nghỉ tuần (nếu có): `200%`**, **OT ban ngày vào ngày lễ: `300%`** (và tách cột `OT ngày lễ` riêng trong công thức bảng lương để không nhầm hệ số). | **Điều 98 khoản 1, 2, 3** Bộ luật Lao động 2019.<br>**Điều 55, Điều 56, Điều 57** Nghị định `145/2020/NĐ-CP` (hướng dẫn chi tiết `150%` ngày thường, `200%` ngày nghỉ tuần, `300%` ngày lễ, `+30%` làm đêm, `+20%` làm thêm ban đêm). |
| **3. Cách trả phần phút lẻ sau khi quản lý đã duyệt OT** | *(Áp dụng với giả định OT `150%` = `37.500đ/giờ`; ví dụ duyệt **`20` phút** hoặc **`35` phút** OT)*:<br>- **Phương án A (Trả đúng từng phút đã duyệt — đề xuất):** `20p` OT = **`12.500đ`**; `35p` OT = **`21.875đ`** (làm tròn đồng VND cuối kỳ). Khớp với quy tắc giữ nguyên giờ chấm gốc và cho phép duyệt đúng `20` phút thực tế.<br>- **Phương án B (Làm tròn xuống block `15 phút`):** `20p` tính `15p` (**`9.375đ`**); `35p` tính `30p` (**`18.750đ`**). Dễ gây nhân viên thiệt giờ đã được quản lý duyệt.<br>- **Phương án C (Block `30 phút`):** làm tròn xuống `30p` thì `20p` = **`0đ`** (`35p` = `18.750đ`), hoặc làm tròn lên `30p` thì `20p` = `18.750đ` (`35p` cũng chỉ `18.750đ` nếu làm tròn xuống). | **Phương án A — Trả đúng từng phút đã duyệt**, làm tròn đến hàng đồng (hoặc `1.000đ` ở dòng tổng lương nếu tiệm muốn, nhưng ghi rõ). | **Điều 98** BLLĐ 2019 & **Điều 55** NĐ `145/2020/NĐ-CP`: trả lương làm thêm theo **thời gian thực tế làm thêm** đã được người sử dụng lao động huy động/duyệt; pháp luật không cho phép cắt bớt giờ làm thêm đã duyệt bằng làm tròn xuống block. |

---

## 4. Quy trình đưa lên web chính `chamcong.meehoasg.com` & Rollback

> **Lưu ý an toàn:** **CHƯA thay đổi DNS, CHƯA bật HTTPS trên web thật, CHƯA merge `main`, CHƯA deploy thật và KHÔNG đụng kho OPS.**

### 4.1. Điều kiện mở khóa trước giờ G
1. Anh thử thành công **chấm vào → chấm ra → tải lại trang** trong vùng `120m` trên iPhone Safari qua `meehoa-time-staging.meehoasg.workers.dev` và đối chiếu khớp `attendance_events`.
2. Anh chốt xong 3 mục bảng lương ở Mục 3 → viết thêm 1 migration cuối (`> 202612090002`) áp dụng lên `kuawjxyzmbdnrrzbadob` và kiểm thử đối chiếu lương khớp đúng 100%.
3. Hoàn tất dọn `2` tổ chức thử nghiệm (`Mục 2`), tắt `Enable email signup` trong Supabase Auth và khởi tạo tổ chức thật của tiệm.

### 4.2. Các bước kích hoạt HTTPS & triển khai web chính
1. **Giữ nguyên DNS cô lập (không đụng OPS):** kiểm tra trên Cloudflare chỉ duy nhất bản ghi `CNAME chamcong.meehoasg.com` trỏ `alext-tech98.github.io.` với `proxied: false` (`DNS only`); không chạm bản ghi của `meehoasg.com` hay dịch vụ OPS.
2. **Làm mới chứng chỉ TLS trên GitHub Pages:** vào GitHub Repository **Settings → Pages → Custom domain** → bấm **Remove** `chamcong.meehoasg.com` → nhập lại `chamcong.meehoasg.com` và **Save** → chờ GitHub cấp lại chứng chỉ TLS → kiểm tra `curl -sSI https://chamcong.meehoasg.com/` trả `HTTP/2 200` → tích chọn **Enforce HTTPS**.
3. **Kiểm tra cấu hình build & lịch sử migration trước khi merge `main`:**
   - Trong GitHub **Settings → Secrets and variables → Actions → Variables**: xác minh `vars.SUPABASE_URL` trỏ `https://kuawjxyzmbdnrrzbadob.supabase.co` và `vars.SUPABASE_ANON_KEY` là khóa publishable tương ứng của `kuawjxyzmbdnrrzbadob` (vì [deploy.yml](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/.github/workflows/deploy.yml) build trực tiếp từ 2 biến này, không có biến mock).
   - Xác minh Edge Functions `employee-login` (`verify_jwt: false`) và `admin-staff` (`verify_jwt: true`) đều `ACTIVE`.
   - Xác minh `supabase_migrations.schema_migrations` trên `kuawjxyzmbdnrrzbadob` khớp **1:1** với toàn bộ danh sách file trong `supabase/migrations/` (`202609160001` → `202612090002` + migration chốt 3 hệ số lương).
4. **Merge `fix/meehoa-time-recovery` vào `main`:**
   - Merge `--no-ff`, đẩy lên `origin/main` để GitHub Actions `Verify and deploy GitHub Pages` chạy tự động: `npm ci` → `npm test` → `npm run lint` → `Verify Supabase config` → `npm run build:static` → `Deploy to GitHub Pages`.

### 4.3. Kiểm tra ngay sau khi đưa lên web chính (5 phút)
1. Mở `https://chamcong.meehoasg.com/` bằng iPhone Safari (dữ liệu di động/Wi-Fi tiệm): kiểm tra khóa HTTPS hợp lệ (không báo `Not Secure`) và badge trạng thái hiển thị **`Supabase Cloud (Singapore)`**.
2. Kiểm tra đăng nhập `employee`: nhìn thấy đúng ca xếp sẵn, chấm thử ngoài/trong `120m` (hoặc tạo 1 ca thử sạch rồi xóa/đối chiếu trước khi chốt kỳ), tải lại trang thấy giờ chấm gốc giữ nguyên và đúng 1 dòng trong `attendance_events`.
3. Kiểm tra `owner`: mở `Duyệt đơn` (tách `Thiếu lượt chấm` / `Tăng ca`), mở `Lịch làm → Đổi ca`, mở `Bảng lương` thấy số liệu khớp chính sách vừa chốt.

### 4.4. Phương án quay lại (Rollback) nếu phát sinh lỗi
- **Lỗi giao diện / luồng web (< 2 phút):** chạy `git revert -m 1 <merge_commit_sha>` ngay trên `main` và `git push` để `.github/workflows/deploy.yml` tự build và triển khai lại phiên bản trước.
- **Lỗi cấu hình hoặc công thức ở DB:** **tuyệt đối không `DROP`/`TRUNCATE`/`DELETE` dữ liệu chấm công thật** (`attendance_events` là bất biến append-only); giữ nguyên bảng và phát hành ngay 1 migration sửa hàm theo hướng tiến (`CREATE OR REPLACE FUNCTION`), đồng thời tạm giữ mở kỳ lương chưa khóa (`lock_payroll_period`) đến khi đối chiếu xong.
