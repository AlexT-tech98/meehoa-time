# MEEHOA TIME — Thiết kế & Quy trình Triển khai Đăng nhập Google + Link Kích hoạt

> **Trạng thái hiện tại (nhánh `feat/google-activation-auth`):** Đã hoàn tất cài đặt mã nguồn phía client/Edge Functions/Worker, migration SQL và kiểm thử local + giả lập. **CHƯA** áp dụng lên `main`, web chính `chamcong.meehoasg.com`, cổng quản lý đang dùng hay kho Supabase thật `kuawjxyzmbdnrrzbadob`.

---

## 1. Kiến trúc bảo mật & luồng nghiệp vụ

### 1.1. Luồng nhân viên (cổng nhân viên, không OTP Cloudflare, không tự đăng ký)
1. **Tạo hồ sơ không mật khẩu:** Quản lý hoặc Chủ tiệm tạo hồ sơ nhân viên trong `Cài đặt → Thêm nhân viên mới` (hoặc CSV) mà không cần biết trước Gmail và không đặt mật khẩu. Nhân viên được tạo với `auth.users` bị khóa tạm (`ban_duration: 876000h`) cho tới khi liên kết Google được duyệt.
2. **Tạo link kích hoạt riêng 1 lần:** Quản lý bấm `Tạo link kích hoạt` ([google-link-core.ts](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/supabase/functions/admin-staff/google-link-core.ts)) và tự gửi riêng cho đúng nhân viên (ứng dụng không tự nhắn).
   - Token ngẫu nhiên 32 byte (`base64url`), máy chủ chỉ lưu băm `SHA-256` trong `public.staff_activation_links`, hết hạn tối đa 24–72 giờ, hủy/cấp lại được, không ghi token thô vào log hay `audit_logs`.
   - Link nhân viên kiểm tra `target.role === 'employee'` phía máy chủ (`ACTIVATION_LINK_EMPLOYEE_ONLY`): tuyệt đối không tạo hay cấp quyền quản lý/chủ tiệm.
   - **Mở link từ ứng dụng nhắn tin trên iPhone (Zalo / Messenger):** nếu người nhận mở link trong trình duyệt nhúng trong app chat, frontend nhận diện in-app WebView (`detectInAppBrowser` trong [google-oauth.ts](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/lib/google-oauth.ts)), **giữ nguyên** `?activate=` trên URL, không tiêu thụ lượt dùng link ở máy chủ và hướng dẫn mở sang Safari/Chrome để Google OAuth hoạt động bình thường.
3. **Nhân viên chọn Gmail cá nhân (trạng thái chờ, 0 quyền xem dữ liệu):**
   - Trong Safari/Chrome, frontend tách token khỏi URL bằng `history.replaceState` và hiển thị màn hình kích hoạt tối giản (không lộ tên nhân viên, mã NV, ca làm hay lương).
   - Edge Function `google-auth` (`mode: 'claim_activation'`) bắt buộc `nonce` (`>= 16` ký tự), chỉ chấp nhận `redirectUri` khớp danh sách cấu hình phía máy chủ (`GOOGLE_OAUTH_REDIRECT_URIS` / `EMPLOYEE_PORTAL_ORIGIN`), xác minh chữ ký RS256 Google ID token (`email_verified === true` + `nonce`), rồi thực thi RPC giao dịch nguyên tử `public.claim_staff_activation_link(...)` (`FOR UPDATE`, gộp cập nhật `status = 'used'` + tạo `google_link_requests` + lịch sử + `audit_logs` trong 1 giao dịch DB).
   - Phản hồi trả `{ status: 'PENDING_OWNER_APPROVAL' }` với **0 session token**. Khi đang chờ duyệt hoặc chưa duyệt, mọi lần đăng nhập Google đều bị chặn (`403 GOOGLE_LINK_PENDING_APPROVAL` / `GOOGLE_ACCOUNT_NOT_APPROVED`).
4. **Chủ tiệm xác nhận 1 lần → sử dụng ổn định:**
   - Chủ tiệm (`owner`) kiểm tra đúng người ngoài hệ thống và bấm `Duyệt liên kết` trong `Cài đặt → Liên kết Google & Kích hoạt`.
   - RPC nguyên tử `public.approve_staff_google_link(...)` (`FOR UPDATE`) gắn 1-1 `google_sub` + `google_email` lên **đúng `profiles.id` hiện có**, giữ nguyên lịch ca, lương và lịch sử chấm công, ghi `public.google_identity_histories`, sau đó `admin-staff` gọi `unbanAuthUser` và kiểm tra kết quả (không báo thành công nếu mở khóa Auth lỗi; hỗ trợ thử lại an toàn).
   - Từ lần sau, nhân viên chỉ bấm **Đăng nhập bằng Google** trên cổng nhân viên: `google-auth` (`mode: 'employee_google_login'`) kiểm tra `nonce` + callback allowlist + `google_sub` + `role === 'employee'`, cấp phiên Supabase chuẩn qua `generateLink` + `verifyOtp`.
5. **Đổi Gmail & Thu hồi quyền tức thì:**
   - **Đổi Gmail (`unlink_google_for_rebind` — chỉ Owner):** khóa `auth.users` (`banAuthUser`, kiểm lỗi chặt), gọi `public.revoke_user_sessions(user_id)` và kiểm tra `active_sessions_remaining = 0` và `active_grants_remaining = 0`, rồi mới xóa `google_sub`/`google_email` cũ trong giao dịch `public.unlink_staff_google_identity(...)` nhưng giữ nguyên `profiles.id`, ca làm, bảng lương và lượt chấm.
   - **Nghỉ làm (`revoke_staff_access` — chỉ Owner):** khóa `auth.users` + xác minh ngắt toàn bộ `auth.sessions` và `manager_access_grants` (`verified = true`), rồi đặt `profiles.active = false`, xóa liên kết Google/email quản lý và hủy mọi link đang mở trong giao dịch `public.revoke_staff_access_record(...)`. Không bao giờ báo HTTP 200 nếu bước khóa Auth hoặc thu hồi phiên lỗi.

### 1.2. Luồng Chủ tiệm & Quản lý (cổng riêng giữ Cloudflare Access)
1. Cổng quản lý giữ nguyên lớp bảo vệ Cloudflare Access (`meehoa-time-staging` hoặc cổng quản lý riêng sau này).
2. Chủ tiệm/Quản lý chọn **Google IdP trong Cloudflare Access** (giữ **Email OTP** làm phương án dự phòng trong cùng Access policy, không hạ bảo vệ).
3. Frontend cổng quản lý gọi `POST /api/manager-google-session` trên Worker cổng quản lý ([workers/manager-portal/src/index.mjs](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/workers/manager-portal/src/index.mjs)).
4. Worker xác minh JWT Cloudflare Access (`Cf-Access-Jwt-Assertion`), chuyển về Edge Function `google-auth` (`mode: 'manager_access_exchange'`) kiểm tra email đã xác minh khớp 1-1 với `public.profiles.approved_manager_email` (`role IN ('owner', 'admin')` và `active = true`), cấp phiên Supabase chuẩn và ghi `public.manager_access_grants`.

---

## 2. Những bước anh cần chuẩn bị/xác nhận khi nối Google thật (môi trường thử riêng)

> Tài liệu chuẩn bị chi tiết, mẫu Wrangler không bí mật, SQL dữ liệu giả có guard an toàn và checklist thử chuyển trình duyệt trên iPhone thật nằm tại [IPHONE_GOOGLE_SANDBOX_CHECKLIST.md](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/IPHONE_GOOGLE_SANDBOX_CHECKLIST.md), [seed-synthetic-sandbox.sql](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/seed-synthetic-sandbox.sql), [wrangler.employee-sandbox.template.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/wrangler.employee-sandbox.template.json) và [wrangler.manager-sandbox.template.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/wrangler.manager-sandbox.template.json).
> Thực hiện trên một **dự án Supabase sandbox riêng** và **Access App thử riêng** trước — **không** đụng `kuawjxyzmbdnrrzbadob`, `chamcong.meehoasg.com` hay cổng quản lý đang dùng.

1. **Google Cloud Console (chọn dự án Google riêng cho MEEHOA TIME):**
   - Tạo **OAuth consent screen** (External, thêm test users nếu ở trạng thái Testing; phạm vi chỉ cần `openid`, `email`, `profile`).
   - Tạo **OAuth 2.0 Client ID (Web application)** cho **cổng nhân viên thử**:
     - Authorized JavaScript origins: URL thử riêng của cổng nhân viên (sau này khi mở thật mới thêm `https://chamcong.meehoasg.com`).
     - Authorized redirect URIs: `<URL_CONG_NHAN_VIEN_THU>/`.
   - Nếu bật nút Google cho Cloudflare Access trên cổng quản lý: tạo hoặc dùng OAuth Client cho Cloudflare Zero Trust với Redirect URI do Cloudflare cấp (`https://ancient-frost-e7e5.cloudflareaccess.com/cdn-cgi/access/callback`).
2. **Cloudflare Zero Trust (chỉ trên Access App thử riêng, giữ OTP dự phòng):**
   - Vào **Settings → Authentication → Login methods → Add new → Google** (dán Client ID / Client Secret dành cho Cloudflare Access).
   - Tại **Access App thử riêng** của cổng quản lý: bật cả **One-time PIN** (dự phòng) và **Google**; giữ nguyên danh sách email được phép.
3. **Supabase sandbox riêng (sau khi anh cấp hoặc mở sandbox):**
   - Áp dụng đầy đủ chuỗi migration, gồm [20261213100000_google_activation_link_auth.sql](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/supabase/migrations/20261213100000_google_activation_link_auth.sql) và [20261213120000_google_activation_defensive_hardening.sql](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/supabase/migrations/20261213120000_google_activation_defensive_hardening.sql).
   - Thiết lập Edge Function secrets (qua Dashboard hoặc CLI bí mật, **không gửi qua chat**):
     - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (của OAuth app cổng nhân viên)
     - `EMPLOYEE_PORTAL_ORIGIN` (URL cổng nhân viên thử) và `GOOGLE_OAUTH_REDIRECT_URIS` (danh sách callback URL chính xác phía máy chủ cho OAuth nhân viên, phân cách bằng dấu phẩy)
     - `CF_ACCESS_ISSUER`, `CF_ACCESS_AUD` (của Access App quản lý thử)
   - Deploy `employee-login`, `admin-staff` và `google-auth` (`supabase functions deploy ...`).
   - Gán `approved_manager_email` (viết thường, khớp chính xác, không ký tự đại diện) cho đúng 1 hồ sơ `owner` thử để kiểm tra đăng nhập 1 chạm qua Cloudflare Access Google.

---

## 3. Nghiệm thu trên môi trường thử thật & Quay lui

- **Tiêu chí trước khi cân nhắc gộp `main`:**
  1. Thử thực tế bằng Google thật trên iPhone: mở link kích hoạt từ ứng dụng nhắn tin (Zalo/Messenger) → chuyển sang Safari/Chrome mà không làm mất lượt link → chọn Gmail → thấy màn hình chờ không có dữ liệu → Chủ tiệm bấm duyệt → nhân viên bấm **Đăng nhập bằng Google** vào đúng 4 tab và chỉ thấy lương của mình.
  2. Thử Gmail lạ / Gmail chưa duyệt / link hết hạn / link đã hủy / link đã dùng / thiếu nonce / callback lạ → đều bị chặn.
  3. Chủ tiệm vào cổng quản lý qua **Cloudflare Access Google** 1 chạm (khớp chính xác email quản lý, giữ kiểm quyền phía máy chủ), OTP vẫn dự phòng được, thu hồi/đổi Gmail cắt phiên cũ tức thì và không báo thành công nếu bước khóa Auth/ngắt phiên lỗi.
- **Quay lui an toàn:** Không kích hoạt Google production khi chưa qua 3 kiểm tra trên; mọi thay đổi hiện tại nằm cô lập trên nhánh `feat/google-activation-auth`, không ảnh hưởng `main` (`4ae0b3f4853278a9b1318c06cfddde73abe870fe`).
