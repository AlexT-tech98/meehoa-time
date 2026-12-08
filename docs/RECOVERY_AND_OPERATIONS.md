# MEEHOA TIME — Hướng dẫn Khôi phục, Kiểm thử & Bàn giao Triển khai

> **Kết luận trạng thái hiện tại:** **CHƯA SẴN SÀNG DEPLOY**  
> 1. **Kho Supabase sạch (`MEEHOA TIME` / `kuawjxyzmbdnrrzbadob`):** **ĐÃ DỰNG VÀ ĐẠT E2E BẰNG TÀI KHOẢN GIẢ** (`7/7` migration, 2 Edge Functions `ACTIVE`, kịch bản `T1–T6` + đối chiếu tiền công theo giờ VND + khóa kỳ đạt trên Supabase Hosted thật).  
> 2. **iPhone thật & GPS tại tiệm:** **CHƯA ĐẠT** — chưa thử trên Safari iPhone thật tại tiệm; mới kiểm tra HTTP/WebView trên bản xem thử HTTPS dùng dữ liệu giả.  
> 3. **Chính sách tiền công chưa chốt (3 mục):** chủ tiệm đã chốt **lương theo giờ** cho luồng vận hành hiện tại, nhưng **3 mục hệ số/phút lẻ** (hệ số ngày lễ, hệ số tăng ca, cách trả phút lẻ sau duyệt OT) hiện mới dùng số thử nghiệm, cần chốt trước khi tính lương thật.  
> 4. **Phạm vi bảo toàn:** **Chưa thay đổi** DNS `meehoasg.com`, cài đặt GitHub Pages `chamcong.meehoasg.com`, nhánh `main`, hay nhóm `meehoasgg` / kho OPS (`zxnfhshnavbmvdthrmrd`).

---

## 1. Phân tách môi trường đã kiểm chứng (Không nhầm bản giả với kho thật)

| Thành phần | Kho / Môi trường thực tế | Kết quả đã xác minh | Giới hạn / phần chưa thử |
|---|---|---|---|
| **CSDL + Auth + Edge Functions (kho sạch)** | Hosted Supabase `meehoa-time-clean` (`kuawjxyzmbdnrrzbadob`, nhóm `MEEHOA TIME`, `ap-southeast-1`, Postgres `17.12.0.002`) | Đạt `7/7` migration, 2 Edge Functions (`employee-login`, `admin-staff`), `T1–T6` + RLS + khóa kỳ với `QL01`, `NV01`, `NV02` | Dùng tài khoản/dữ liệu giả; chưa nối web thật hay chạy trên Safari iPhone thật |
| **Bản xem thử HTTPS riêng** | Cloudflare Pages `https://meehoa-time-preview.pages.dev/` (deploy `dab5a774-fd50-4f5c-869b-83712e685273`) | HTTPS hợp lệ (`HTTP/2 200`), tách khỏi `chamcong.meehoasg.com` và OPS | Đóng gói với `VITE_MOCK_ACCEPTANCE=1` (`hasSupabase = false`), dùng dữ liệu giả trong bộ nhớ trình duyệt |
| **Kiểm thử iPhone thật + GPS tại tiệm** | Chưa thực hiện | **CHƯA ĐẠT** | Cần chủ tiệm mở link xem thử bằng Safari trên iPhone thật tại tiệm trong/ngoài vùng `120m` |
| **Kiểm thử local & mã nguồn** | `vitest`, `oxlint`, `tsc --noEmit`, PostgreSQL 17 PGlite, `build:static` | Xem chi tiết trong [ACCEPTANCE_REPORT_MOCK.md](ACCEPTANCE_REPORT_MOCK.md) | Kiểm tra logic, SQL schema và sạch mock trên bundle sản xuất |

---

## 2. Kịch bản ngắn để anh thử trên iPhone thật tại tiệm (Bản xem thử HTTPS giả)

- **Link xem thử HTTPS:** `https://meehoa-time-preview.pages.dev/` (bản này chỉ chạy dữ liệu giả cục bộ trên trình duyệt để test giao diện & GPS Safari, không đọc/ghi kho `kuawjxyzmbdnrrzbadob` hay web thật).
- *(Mở trực tiếp trên Safari iPhone để bật quyền Vị trí chính xác; màn hình đăng nhập bản xem thử có sẵn 3 nút vào nhanh **1 chạm**, không cần nhập mật khẩu).*

1. **Thử chấm công & cảnh báo 20 phút (`NV giờ (NV01)`):**
   - Mở `https://meehoa-time-preview.pages.dev/` → xác nhận ổ khóa HTTPS hợp lệ → bấm nút **`NV giờ (NV01)`** → vào tab **`Chấm công GPS`**.
   - Kiểm tra tên ca hiển thị đúng ca được xếp trên lịch (không còn cố định `10:00–18:00`).
   - Đứng trong phạm vi `120m` → bấm **Check-in** (chỉ báo thành công sau khi xử lý xong), reload trang để xác nhận trạng thái giữ nguyên.
   - Thử đứng ngoài vùng `> 120m` hoặc tắt mạng rồi bấm để xác nhận app báo lỗi rõ và không tạo lượt trùng.
   - *(Nếu chấm ra sau giờ kết thúc ca trên lịch, UI hiện cảnh báo số phút làm thêm và cho phép bấm **`Gửi yêu cầu tăng ca (... phút)`**; khi chưa duyệt sẽ không cộng vào lương).*
2. **Thử duyệt, tách quỹ lương & khóa kỳ (`Quản lý (QL01)`):**
   - Chuyển sang **`Quản lý (QL01)`** → vào tab **`Duyệt đơn`** (duyệt/từ chối giải trình hoặc tăng ca) → vào tab **`Bảng lương`**: xác nhận tách riêng **`Công theo ca`**, **`OT đã duyệt`**, **`Nhân lương ngày lễ`**, kèm mục **`Chờ duyệt`** và ghi chú công thức thử nghiệm.

---

## 3. Quy tắc nghiệp vụ đã cài & 3 mục chính sách lương cần anh chốt

### Quy tắc chấm công & tính công đã khóa trên nhánh `fix/meehoa-time-recovery`
1. Lấy **ca đã xếp trên lịch làm chuẩn** đối chiếu giờ vào/ra thực tế.
2. **Giữ nguyên giờ chấm gốc** trong `attendance_events`, **không làm tròn** (`rounding_minutes = 0`) và **không tự cộng thời gian ngoài ca vào lương**.
3. **Đi trễ tối đa 5 phút** (`<= 5p`) vẫn tính **đủ cả ca** nếu hoàn tất các điều kiện còn lại của ca (đã chấm vào/ra hợp lệ, không về sớm).
4. **Làm thêm sau ca (ví dụ ca 4 tiếng, đủ ca và ra muộn 20 phút):** chỉ ghi nhận **4 tiếng công thường**; hiển thị cảnh báo:
   > *"Bạn làm thêm 20 phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt."*
   và cho gửi yêu cầu **tối đa đúng số phút thực tế ngoài ca (`20` phút)** qua RPC `submit_overtime_request`. Khi chưa duyệt **không tính vào lương**.
5. **Quên chấm ra:** giữ ở trạng thái **chờ xác nhận** (`missing_check_out`), chặn khóa kỳ lương, không tự coi là nghỉ hoặc tăng ca.
6. **Tách riêng 3 nhóm trong bảng lương & dữ liệu:** `Công theo ca` (`regular_minutes`), `OT đã duyệt` (`overtime_minutes`), và `Nhân lương ngày lễ` (`shifts.is_holiday` → `holiday_minutes`, tạm để `holiday_amount = 0` chờ chủ tiệm chốt hệ số).

### Phân định quy tắc đã chốt vs. 3 mục CHƯA tự đặt trước khi chốt lương thật

| Chính sách | Trạng thái | Giá trị thử nghiệm đang chạy trên kho test | Cần anh chốt trước khi tính lương thật |
|---|---|---|---|
| **Tính lương theo giờ cho luồng hiện tại** | **ĐÃ CHỐT** | `(phút_hợp_lệ / 60) × đơn_giá_giờ` | Không còn là điểm nghẽn cho đợt triển khai này |
| **1. Hệ số ngày lễ** | **CHƯA CHỐT** | Đang tách riêng `holiday_minutes`, đặt `holiday_amount = 0` và `holiday_multiplier = null` | Anh chốt hệ số ngày lễ (ví dụ `2.0×`, `3.0×`...) |
| **2. Hệ số tăng ca (OT)** | **CHƯA CHỐT** | Tạm dùng **`1.5×`** làm số thử (`trial_pending_owner_approval`) | Anh chốt hệ số `1.5×`, `1.0×` hay phân biệt theo loại ngày |
| **3. Cách trả phần phút lẻ sau duyệt OT** | **CHƯA CHỐT** | Tạm tính theo **phút chính xác** `(phút_duyệt / 60) × đơn_giá × hệ_số` (`exact_trial_pending_owner_approval`) | Anh chốt trả theo từng phút chính xác sau duyệt hay làm tròn theo block (`15p`/`30p`) |

---

## 4. Hiện trạng kho Supabase sạch `meehoa-time-clean` (`MEEHOA TIME`)

1. **Giải phóng suất Free & cô lập OPS:**
   - Dự án cũ `MEEHOA CHECK IN` (`lhgjyujbodxsdnbttkln`) đã được kiểm tra chỉ đọc xác nhận không phục vụ nhân viên thật (`shifts: 0`, `attendance_events: 0`, `payroll_periods: 0`, `audit_logs: 0`) và đã chuyển sang trạng thái **Tạm dừng (`INACTIVE`)**.
   - Nhóm `meehoasgg` và kho OPS (`zxnfhshnavbmvdthrmrd`) không bị chạm tới.
2. **Kho sạch mới đang chạy kiểm thử:**
   - Tổ chức: **`MEEHOA TIME`** (`xxtxfinkwkdewzgtwbpo`)
   - Dự án: **`meehoa-time-clean`** (`kuawjxyzmbdnrrzbadob`, `ap-southeast-1`, Postgres `17.12.0.002`, `ACTIVE_HEALTHY`)
   - Chuỗi migration đã áp dụng tuần tự **1 luồng duy nhất** (`supabase/migrations/`, đủ **`7/7`** trong `supabase_migrations.schema_migrations`: `202609160001` → `202612070001`).
   - **Edge Functions (`ACTIVE`):** `employee-login` (`verify_jwt: false`), `admin-staff` (`verify_jwt: true`).
   - **Security Advisors (`get_advisors`):** `0` lỗi (`ERROR`); có `2` cảnh báo mức `WARN`:
     - `authenticated_security_definer_function_executable` (`8` hàm RPC cố ý cấp quyền cho `authenticated`: `capture_attendance`, `submit_overtime_request`, `review_overtime`, `review_explanation`, `review_attendance_exception`, `refresh_payroll_period`, `lock_payroll_period`, `save_staff_compensation`; trong khi `bootstrap_organization` và schema `private` đã thu hồi quyền khỏi `anon`/`authenticated`).
     - `auth_leaked_password_protection` (tùy chọn bật HaveIBeenPwned trong Supabase Auth Dashboard trước khi mở vận hành thật).
3. **Lưu ý khi phát hành thật (sau khi anh test iPhone & chốt 3 mục trên):**
   - Trước khi phát hành nhân viên thật trên `kuawjxyzmbdnrrzbadob` (hoặc dựng một kho mới sạch hơn nếu muốn bỏ hết dòng ca/lương test `QL01`/`NV01`/`NV02` đã khóa kỳ `2026-12-01..2026-12-31`), cập nhật 3 chính sách đã chốt vào SQL + bật `Leaked Password Protection` trong Auth Settings, rồi mới cấu hình GitHub Variables (`SUPABASE_URL`, publishable/anon key) cho build production. Không bao giờ đưa `service_role` key, secret key hay mật khẩu vào git hoặc frontend.

---

## 5. Phương án sửa HTTPS riêng cho web thật `chamcong.meehoasg.com` & Rollback

### Hiện trạng đã xác minh (chưa thay đổi gì lúc này)
- DNS `CNAME chamcong.meehoasg.com` → `alext-tech98.github.io.`, Cloudflare đang đặt `proxied: false` (DNS-only), `CAA meehoasg.com` rỗng.
- GitHub Pages của `AlexT-tech98/meehoa-time` đang có `https_enforced: false` và chứng chỉ TLS của `https://chamcong.meehoasg.com/` chưa khớp hostname.

### Cách sửa cô lập cho `chamcong.meehoasg.com` (khi được duyệt triển khai)
1. Giữ nguyên bản ghi `chamcong` trên Cloudflare dạng `CNAME → alext-tech98.github.io.` với **DNS only (`proxied: false`)** — không đụng các bản ghi OPS.
2. Trong repo `AlexT-tech98/meehoa-time` → **Settings → Pages → Custom domain**: bấm **Remove** `chamcong.meehoasg.com`, Save, đợi 1–2 phút rồi nhập lại `chamcong.meehoasg.com` để GitHub Pages cấp chứng chỉ Let's Encrypt mới.
3. Chờ xác nhận TLS `curl -Iv https://chamcong.meehoasg.com/` trả chứng chỉ hợp lệ & HTTP `200`, sau đó bật **Enforce HTTPS**.

### Thứ tự phát hành & Cách quay lại nếu có sự cố (Rollback)
- **Thứ tự:** (1) Anh thử Safari + GPS trên iPhone thật tại tiệm → (2) Anh chốt 3 chính sách ngày lễ / OT / phút lẻ → (3) Cập nhật SQL chính thức & bật Auth Leaked Password Protection → (4) Cập nhật GitHub Variables trỏ kho sạch + sửa HTTPS `chamcong.meehoasg.com` → (5) Merge `fix/meehoa-time-recovery` vào `main` → (6) Chạy song song 1 kỳ lương với bảng chấm công hiện tại.
- **Rollback nhanh (< 2 phút):**
  - Giao diện web: chạy `git revert -m 1 <merge_commit_sha>` trên `main` và push (hoặc chạy lại workflow deploy ổn định trước đó trên GitHub Actions).
  - Dữ liệu: giữ nguyên `attendance_events` (append-only), không chạy lệnh xóa/reset; mọi chênh lệch trong kỳ chạy song song tiếp tục đối soát theo bảng chấm công hiện tại của tiệm.
