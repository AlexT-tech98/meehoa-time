# MEEHOA TIME — Báo cáo Bảo mật, Quy trình Dọn Test, Bảng Chốt Lương & Kế hoạch Đưa lên Web Chính

> **Trạng thái hiện tại:** **CHƯA SẴN SÀNG DEPLOY WEB CHÍNH** *(còn cổng duyệt chủ tiệm: tắt `disable_signup: false` trên Supabase Auth, chốt chính sách OT chính thức và duyệt dọn dữ liệu thử / HTTPS `chamcong.meehoasg.com`)*  
> **Phạm vi đã kiểm chứng:** Kho Supabase thử `kuawjxyzmbdnrrzbadob` (`11/11` migration, `20/20` bảng bật RLS, Edge Functions `employee-login` v2 & `admin-staff` v2 `ACTIVE`), hai bản Worker thử nối thẳng kho chính (`meehoa-time-staging` giữ Cloudflare Access OTP `HTTP/2 302`; `meehoa-time-employee` không OTP `HTTP/2 200` chỉ nhận `employee`), không nâng gói trả phí, giữ nguyên pilot D1 (`meehoa-time-pilot`), `Org 1`, `NVTEST`, OPS (`zxnfhshnavbmvdthrmrd`), `meehoasgg`, DNS `meehoasg.com`, web thật `chamcong.meehoasg.com` và nhánh `main`.

---

## 1. Rà soát cảnh báo bảo mật, cấu hình Auth & kiểm thử 4 vai trò

### 1.1. Tình trạng Supabase Security Advisor & Auth trên `kuawjxyzmbdnrrzbadob`

| Cảnh báo Advisor / Auth | Mức | Tình trạng sau xử lý (`20261209062632` + `employee-login` v2 + `admin-staff` v2) | Đã sửa những gì / Lý do giữ lại |
|---|---|---|---|
| `rls_enabled_no_policy` trên `public.login_rate_limits` | `INFO` | **Đã cô lập có chủ đích (`0` quyền client)** | Bảng ghi lịch sử thử đăng nhập sai băm IP chỉ phục vụ `service_role` trong `employee-login` v2 (`revoke all ... from anon, authenticated`). Không tạo policy cho client nên không lộ dữ liệu qua PostgREST. |
| `authenticated_security_definer_function_executable` (`SECURITY DEFINER` RPC trong `public`) | `WARN` | **Đã vá rỗng quyền trực tiếp quanh các hàm; giữ `WARN` có kiểm soát** | (1) Thu hồi toàn bộ quyền bảng/view của `anon` và quyền ghi trực tiếp từ client trên các bảng ghi qua RPC (`attendance_*`, `overtime_requests`, `payroll_*`, `shift_swap_requests`, `wage_histories`, `day_multipliers`, `day_multiplier_histories`, `organizations`, `audit_logs`); (2) Siết RLS `explanations_insert`, trigger `private.guard_profiles_mutation()`, khóa `search_path = ''`; (3) Các RPC `SECURITY DEFINER` là cổng ghi duy nhất có kiểm tra `auth.uid()`, `private.is_manager()`, khóa kỳ lương và ghi `audit_logs`. |
| `auth_leaked_password_protection` (HaveIBeenPwned) | `WARN` | **Còn `WARN` ở Auth Dashboard (giới hạn gói Free); đã giảm thiểu bằng mã miễn phí** | Supabase chỉ mở HIBP từ gói **Pro** trở lên (đúng nguyên tắc **không nâng gói, không phát sinh phí**). Bù lại: `admin-staff` tạo mật khẩu ngẫu nhiên `17` ký tự (`crypto.getRandomValues`), `validateCustomPassword` chặn mật khẩu yếu, và `employee-login` v2 giới hạn thử sai (`5` lần/mã+IP, `10` lần/IP trong `15` phút → `429 TOO_MANY_ATTEMPTS`). |
| Auth `GET /auth/v1/settings` (`disable_signup: false`) | **Cần chủ tiệm bật** | **Đang BẬT cho phép tự đăng ký công khai (`disable_signup: false`)** | Trước khi mở cho nhân viên thật, chủ tiệm **bắt buộc** vào **Supabase Dashboard → Authentication → Providers / Signups** gạt **OFF** tính năng **Allow new users to sign up** (`disable_signup: true`) để không ai tự tạo tài khoản ngoài `admin-staff`. |

> **Lưu ý minh bạch về kiến trúc xác thực dùng chung:** Hai Worker `meehoa-time-staging` (cổng quản lý, giữ Cloudflare Access OTP `HTTP/2 302`) và `meehoa-time-employee` (`VITE_PORTAL_MODE=employee`, không OTP) đều nối cùng Supabase Auth (`kuawjxyzmbdnrrzbadob`). Lớp `employee-login` v2 đã chặn vai trò `owner`/`admin` ở máy chủ khi `portal = 'employee'` (`403 MANAGER_PORTAL_REQUIRED` trước khi cấp token) và giới hạn brute-force `429`; tuy vậy endpoint chuẩn `/auth/v1/token` của Supabase vẫn tồn tại ở tầng Auth, nên cần giữ mật khẩu mạnh riêng cho chủ/quản lý, tắt `disable_signup`, và khuyến nghị bật MFA/TOTP cho tài khoản chủ tiệm khi vận hành thật.

### 1.2. Kết quả kiểm thử phân quyền thực tế trên `kuawjxyzmbdnrrzbadob` (`4` vai trò × `4` nghiệp vụ)

Đã kiểm tra trực tiếp trên tổ chức cô lập `Org 2` (`MEEHOA TIME - Thử nghiệm iPhone`) và xác nhận lại trên `Org 3` (`MEEHOA TIME - UAT Bản Chính`: `QLUAT01`, `QLUATAD`, `NVUAT01`, `NVUAT02`, giữ nguyên `NVTEST` & `QL01`):

| Vai trò | Lương (`profiles`, `payroll_*`, `wage_histories`) | Duyệt công (`attendance_exceptions`, `explanations`) | Duyệt tăng ca (`overtime_requests`) | Đổi ca & Cổng đăng nhập |
|---|---|---|---|---|
| **`anon`** (chưa đăng nhập) | Bị chặn đọc toàn bộ bảng (`42501`) và bị chặn mọi RPC lương. | Bị chặn đọc bảng (`42501`) và mọi RPC duyệt công. | Bị chặn đọc bảng (`42501`) và mọi RPC OT. | Giao diện `meehoa-time-employee` chỉ hiện form đăng nhập; `anon` không đọc được ca hay dữ liệu nhóm nào (`42501`). |
| **`employee`** (`NVLINH`, `NVMAI`, `NVAN`, `NVUAT01`) | Chỉ đọc đúng dòng của chính mình trong cùng tổ chức; bị chặn `save_staff_compensation`, `refresh/lock_payroll_period`, `admin-staff` (`403`) và bị chặn `upsert_day_multipliers` (`OWNER_REQUIRED_FOR_DAY_MULTIPLIER`). | Chỉ gửi `explanations` cho ngoại lệ của chính mình; bị chặn RPC duyệt (`PERMISSION_DENIED_NOT_MANAGER`). | Chỉ gửi qua `submit_overtime_request`; bị chặn `review_overtime` (`PERMISSION_DENIED_NOT_MANAGER`). | Chỉ đăng nhập qua `portal: 'employee'`; thấy đúng 4 tab nhân viên; bị chặn sửa/đổi ca thay người khác (`ONLY_TARGET_CAN_RESPOND`). |
| **`admin`** (`QLADMIN`, `QLUATAD`) | Được đổi lương `employee` qua `save_staff_compensation` và `refresh_payroll_period`; bị chặn nâng quyền `owner` **và bị chặn đổi hệ số ngày (`OWNER_REQUIRED_FOR_DAY_MULTIPLIER`)**. | Được gọi RPC duyệt công (`confirm_exception_payable`), lưu `reviewed_by`/`resolved_at`. | Được gọi `review_overtime`. | **Bị chặn đăng nhập trên cổng nhân viên (`403 MANAGER_PORTAL_REQUIRED`)**; chỉ vào qua cổng quản lý có Cloudflare Access OTP; không đồng ý đổi ca thay nhân viên. |
| **`owner`** (`QLTEST`, `QLUAT01`) | Toàn quyền chỉnh lương, mở/khóa kỳ lương, tạo/reset `admin`, **và là vai trò duy nhất được cài/xóa hệ số ngày (`upsert_day_multipliers`, `remove_day_multiplier`)**. | Toàn quyền xác nhận giờ công thực tế, giữ nguyên giờ chấm gốc. | Toàn quyền duyệt/từ chối OT qua `review_overtime`. | **Bị chặn đăng nhập trên cổng nhân viên (`403 MANAGER_PORTAL_REQUIRED`)**; chỉ vào qua cổng quản lý có Cloudflare Access OTP. |

---

## 2. Quy trình dọn tài khoản giả trước khi mở cho nhân viên thật

> **Lưu ý:** **CHƯA thực hiện bước này ngay lúc này** vì đang giữ nguyên dữ liệu đối chiếu thử (`Org 1`, `Org 2`/`NVTEST`, `Org 3` cùng tài khoản `NVMAIN01` sạch) và Worker pilot D1 (`meehoa-time-pilot`) cho đến khi chủ tiệm duyệt dọn.

Khi chủ tiệm chốt công thức và duyệt mở cho nhân viên thật trên `kuawjxyzmbdnrrzbadob`, thực hiện lần lượt:
1. **Sao lưu nhẹ (tùy chọn):** xuất bản ghi đối chiếu thử nếu cần giữ làm lưu trữ nội bộ.
2. **Dọn cả `3` tổ chức thử & toàn bộ tài khoản `@auth.meehoasg.com` thử** (chạy trong phiên quản trị `postgres`/`service_role` trên đúng `kuawjxyzmbdnrrzbadob`, kèm xóa các dòng trong `public.login_rate_limits`):
   - Ba tổ chức giả cần dọn:
     - `6bb0f068-3cc9-4e4e-a8fe-f052d8808e3b` (`MEEHOA TIME`: `QL01`, `NV01`, `NV02`).
     - `a1ea0156-fad8-4d0b-8d2d-bed82fe0b87c` (`MEEHOA TIME - Thử nghiệm iPhone`: `QLTEST`, `NVTEST`, `QLADMIN`, `NVLINH`, `NVMAI`, `NVAN`).
     - `ce31d618-3f93-407e-9fca-85989d0e7646` (`MEEHOA TIME - UAT Bản Chính`: `QLUAT01`, `QLUATAD`, `NVUAT01`, `NVUAT02`, `NVMAIN01`).
   - Thu thập toàn bộ `id` của các hồ sơ thuộc `3` `organization_id` trên trước khi xóa dữ liệu (với các kỳ đã khóa ở `Org 1` và `Org 3`, chạy trong phiên `postgres` không qua client rồi gọi `auth.admin.deleteUser(uid)` cho từng tài khoản giả để sạch cả `auth.users`).
   - Sau khi bản chính hoạt động ổn định, gỡ hoặc khóa Worker pilot `meehoa-time-pilot` (chỉ giữ lưu D1 làm bằng chứng nếu muốn).
3. **Khởi tạo tổ chức thật sạch duy nhất:**
   - Gọi `public.bootstrap_organization(...)` cho tài khoản `owner` thật của chủ tiệm, gắn tọa độ & bán kính tiệm hoa (`locations`), cài đặt `settings`.
   - Vào **Supabase Dashboard → Authentication → Providers / Signups**: tắt **Allow new users to sign up** (`disable_signup: true`) để khóa tự đăng ký công khai.
   - Tạo danh sách nhân viên thật qua màn hình quản trị (`admin-staff` v2 — tự cấp mật khẩu mạnh 17 ký tự) và chuyển từng nhân viên qua kênh riêng tư (không gửi chung nhóm chat).
4. **Kiểm tra sau dọn:** `SELECT employee_code, role FROM public.profiles ORDER BY employee_code;` chỉ còn đúng nhân sự thật của tiệm, `0` tài khoản thử (`QL01`, `NVTEST`, `QLUAT01`, `NVMAIN01`...).

---

## 3. Công thức thử hiện tại (`202612090003`) & Bảng tham chiếu chốt lương chính thức

> **Lưu ý:** Trên bản thử `202612090003`, phần trong ca áp **Nhân lương theo ngày** do Chủ tiệm tự chọn (`1×` mặc định), còn phần làm thêm ngoài ca sau xác nhận tạm tính riêng theo công thức thử **`số phút xác nhận × đơn giá giờ (1×)`** (không làm tròn xuống, không tự nhân hệ số ngày/OT). **Công thức thử này CHƯA dùng để trả lương thực tế.** Khi anh chốt chính sách trả lương thật cho tiệm, đối chiếu bảng lựa chọn dưới đây (ví dụ tính theo mức **`25.000đ/giờ`**).

| Mục cần chốt | Phương án lựa chọn & Ví dụ minh họa (`25.000đ/giờ`) | Đề xuất | Nguồn chính thức (BLLĐ 2019 & NĐ 145/2020/NĐ-CP) |
|---|---|---|---|
| **1. Lương ngày lễ / ngày đặc biệt (trong giờ ca đã xếp)** | - Đợt thử `202612090003` cho phép Chủ tiệm chọn ngày & nhập hệ số trực tiếp trong `Cài đặt → Nhân lương theo ngày` (ví dụ `1,5×`, `2×`, `3×`; ca qua nửa đêm tách phần giờ theo ngày VN).<br>- Khi chi trả thật vào ngày lễ luật định (**Phương án A — tổng `300%` cho giờ làm ngày lễ**): tách `100%` công thường + `+200%` cộng thêm ngày lễ (ca `4h` = `300.000đ` ở mức `25.000đ/h`). | Dùng mục **Nhân lương theo ngày** để bật `3×` cho ngày lễ luật định (11 ngày/năm) và linh hoạt `1,5×`/`2×` cho ngày bận riêng của tiệm hoa | **Điều 98 khoản 1 điểm c** & **Điều 112** Bộ luật Lao động 2019 (Luật số `45/2019/QH14`): làm việc vào ngày nghỉ lễ, tết **ít nhất bằng `300%`**.<br>**Điều 55** Nghị định `145/2020/NĐ-CP`. |
| **2. Lương làm thêm ngoài ca đã xác nhận (OT)** | - **Đang chạy thử trên kho test (`1×` thử nghiệm):** tách dòng riêng `số phút × đơn giá giờ quy đổi (1×)` (`20p` ở mức `30.000đ/h` = **`10.000đ`**). **Chưa dùng trả lương thật.**<br>- **Chính thức theo luật:** Ngày thường `150%` (`25.000đ/h` → `1h` OT = `37.500đ`, `20p` = `12.500đ`); Chủ Nhật/ngày nghỉ tuần `200%`; OT ban ngày vào ngày lễ `300%` (`75.000đ/h`, ban đêm ngày lễ `390%`). Không nhân chồng `300% × 150%`. | Anh chốt rõ dùng `1×` hay chuyển sang `150%` (ngày thường) / `200%` / `300%` trước khi mở cho nhân viên thật | **Điều 98 khoản 1, 2, 3** Bộ luật Lao động 2019.<br>**Điều 55, Điều 56, Điều 57** Nghị định `145/2020/NĐ-CP`. |
| **3. Cách trả phần phút lẻ sau khi quản lý đã xác nhận làm thêm** | - **Đang chạy thử & Đề xuất giữ nguyên (Phương án A — Trả đúng từng phút đã xác nhận):** không làm tròn xuống block `15p`/`30p`, làm tròn đồng VND ở tổng dòng. Khớp với quy tắc giữ nguyên giờ chấm gốc và cho phép quản lý xác nhận đúng `20` phút thực tế.<br>- Phương án B/C (làm tròn xuống block `15p`/`30p`) có thể làm nhân viên mất giờ đã được xác nhận. | **Phương án A — Trả đúng từng phút đã xác nhận**, làm tròn đến hàng đồng | **Điều 98** BLLĐ 2019 & **Điều 55** NĐ `145/2020/NĐ-CP`: trả lương theo thời gian thực tế làm thêm đã huy động/duyệt. |

---

## 4. Quy trình đưa lên web chính `chamcong.meehoasg.com`, Rollback & Đối soát kỳ đầu

> **Lưu ý an toàn:** **CHƯA thay đổi DNS, CHƯA bật HTTPS trên web thật, CHƯA merge `main`, CHƯA deploy thật và KHÔNG đụng kho OPS.**

### 4.1. Phân tách việc làm ngay được vs. việc cần chủ tiệm duyệt trước giờ G

| Nhóm việc | Chi tiết | Điều kiện mở |
|---|---|---|
| **Đã xong / có thể test ngay trên bản thử** | - Khớp `11/11` migration (`202609160001..20261209062632`), `20/20` RLS, `employee-login` v2 + `admin-staff` v2 `ACTIVE`.<br>- Hai Worker thử đã sẵn sàng trên `kuawjxyzmbdnrrzbadob`: cổng quản lý `https://meehoa-time-staging.meehoasg.workers.dev/` (OTP) và cổng nhân viên `https://meehoa-time-employee.meehoasg.workers.dev/` (`VITE_PORTAL_MODE=employee`, không OTP).<br>- Đã chuẩn bị sẵn 1 tài khoản sạch `NVMAIN01` (`Org 3`) nếu anh muốn thử nhanh 1 lượt Safari trên bản chính (không lặp lại bài pilot). | Không cần thay đổi web thật hay OPS |
| **Chờ chủ tiệm duyệt / thao tác trước go-live** | 1. Tắt tự đăng ký công khai trên Supabase Dashboard (`disable_signup = true`) và khuyến nghị bật MFA cho tài khoản chủ tiệm.<br>2. Chốt công thức trả lương chính thức (giờ làm thêm ngoài ca `1×` hay `150%`/`200%`/`300%`, giữ nguyên làm tròn từng phút).<br>3. Duyệt dọn 3 tổ chức giả + tắt pilot worker + khởi tạo tổ chức thật.<br>4. Duyệt làm mới chứng chỉ HTTPS trên `chamcong.meehoasg.com` và quyết định tách subdomain quản lý (`quanly.chamcong...` có Access) hay giữ cổng nhân viên trên `chamcong.meehoasg.com` + cổng quản lý trên Worker có Access.<br>5. Duyệt merge `fix/meehoa-time-recovery` → `main` để deploy thật. | Chỉ chạy sau khi anh xác nhận |

### 4.2. Thứ tự kích hoạt HTTPS & triển khai web chính
1. **Giữ nguyên DNS cô lập (không đụng OPS):** kiểm tra trên Cloudflare chỉ duy nhất bản ghi `CNAME chamcong.meehoasg.com` trỏ `alext-tech98.github.io.` với `proxied: false` (`DNS only`); không chạm bản ghi của `meehoasg.com` hay dịch vụ OPS.
2. **Làm mới chứng chỉ TLS trên GitHub Pages:** vào GitHub Repository **Settings → Pages → Custom domain** → bấm **Remove** `chamcong.meehoasg.com` → nhập lại `chamcong.meehoasg.com` và **Save** → chờ GitHub cấp lại chứng chỉ TLS → kiểm tra `curl -sSI https://chamcong.meehoasg.com/` trả `HTTP/2 200` → tích chọn **Enforce HTTPS**.
3. **Kiểm tra cấu hình build & lịch sử migration trước khi merge `main`:**
   - Trong GitHub **Settings → Secrets and variables → Actions → Variables**: xác minh `vars.SUPABASE_URL` trỏ `https://kuawjxyzmbdnrrzbadob.supabase.co`, `vars.SUPABASE_ANON_KEY` là khóa publishable của `kuawjxyzmbdnrrzbadob`, và xác nhận mode cổng (`VITE_PORTAL_MODE=employee` nếu `chamcong.meehoasg.com` dành riêng cho nhân viên, hoặc giữ Worker quản lý riêng có Cloudflare Access OTP).
   - Xác minh Edge Functions `employee-login` v2 (`verify_jwt: false`) và `admin-staff` v2 (`verify_jwt: true`) đều `ACTIVE`.
   - Xác minh `supabase_migrations.schema_migrations` trên `kuawjxyzmbdnrrzbadob` khớp **1:1** với `11` file trong `supabase/migrations/` (`202609160001` → `20261209062632` + migration chốt OT nếu có) để `supabase db push` không chạy lại các bước đã cài.
4. **Dọn test + tắt `disable_signup: false` → Merge `fix/meehoa-time-recovery` vào `main`:**
   - Hoàn tất Mục 2, bật `disable_signup: true` trong Supabase Auth, merge `--no-ff` vào `main` để [deploy.yml](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/.github/workflows/deploy.yml) chạy `npm ci` → `npm test` → `npm run lint` → `Verify Supabase config` → `npm run build:static` → `Deploy to GitHub Pages`.

### 4.3. Kiểm tra ngay sau khi đưa lên web chính (5 phút)
1. Mở `https://chamcong.meehoasg.com/` bằng iPhone Safari (dữ liệu di động/Wi-Fi tiệm): kiểm tra khóa HTTPS hợp lệ (`HTTP/2 200`, không báo `Not Secure`) và badge trạng thái **`Supabase Cloud (Singapore)`**.
2. Kiểm tra `/auth/v1/settings` trả `disable_signup: true`; kiểm tra `employee-login` từ cổng nhân viên trả `403 MANAGER_PORTAL_REQUIRED` khi thử bằng mã quản lý.
3. Kiểm tra 1 ca thử sạch (hoặc ca thật đầu tiên): chấm vào/ra trong `120m` → tải lại trang vẫn giữ `Đã hoàn thành ca hôm nay` + 2 mốc giờ; đối chiếu `attendance_events` chỉ có đúng `1` dòng `check_in` và `1` dòng `check_out`.
4. Kiểm tra phía `owner`: mở `Duyệt đơn`, `Lịch làm → Đổi ca`, `Cài đặt → Nhân lương theo ngày` và `Bảng lương` khớp chính sách đã chốt.

### 4.4. Phương án quay lại (Rollback) nếu phát sinh lỗi (< 2 phút) & Đối soát song song kỳ đầu
- **Rollback giao diện web (< 2 phút):** chạy `git revert -m 1 <merge_commit_sha>` ngay trên `main` và `git push` để `.github/workflows/deploy.yml` tự build và triển khai lại phiên bản trước (hoặc tạm trỏ nhân viên dùng Worker dự phòng nếu cần).
- **Rollback cấu hình hoặc công thức DB:** **tuyệt đối không `DROP`/`TRUNCATE`/`DELETE` dữ liệu chấm công thật** (`attendance_events` là bất biến append-only); giữ nguyên bảng và phát hành migration mới theo hướng tiến (`CREATE OR REPLACE FUNCTION`), giữ mở kỳ lương đến khi đối chiếu xong.
- **Đối soát song song kỳ lương đầu tiên:** trong tháng đầu vận hành thật, giữ kỳ lương ở trạng thái `draft`/`review`, mỗi tuần xuất/đọc tổng `regular_minutes`, `day_multiplier_amount`, `overtime_minutes`, `overtime_amount` và `gross_amount` trên hệ thống so với bảng tính đối soát thủ công của chủ tiệm theo công thức đã chốt; **chỉ bấm `Khóa kỳ lương`** sau khi 100% nhân viên khớp xuống đến từng đồng và không còn đơn `open`/`submitted`.
