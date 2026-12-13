# MEEHOA TIME — Chuẩn bị & Checklist Thử Google OAuth Thật CÁCH LY trên iPhone

> **Tình trạng hiện tại:** Đã hoàn tất nghiệm thu **cục bộ / giả lập** và `deno check` trên nhánh `feat/google-activation-auth`. **CHƯA** tạo môi trường cloud thử, **CHƯA** nối Google Cloud OAuth và **CHƯA** chạy thử với tài khoản Google thật hay iPhone thật. Tuyệt đối không coi kết quả giả lập là đã nghiệm thu Google thật.

---

## 1. Kết quả kiểm kê chỉ đọc (Cloud & Local)

| Hệ thống | Hiện trạng kiểm kê (chỉ đọc) | Tài nguyên đang chạy (CẤM ĐỤNG) | Khả năng mở sandbox $0 |
| --- | --- | --- | --- |
| **Supabase** (Org `MEEHOA TIME`, ID `xxtxfinkwkdewzgtwbpo`) | Gói **Free** (`tier_free`). Có 1 dự án đang chạy (`kuawjxyzmbdnrrzbadob`, `ap-southeast-1`) và 1 dự án cũ đang paused (`lhgjyujbodxsdnbttkln`, `INACTIVE`, tạo 30/09/2026). | `kuawjxyzmbdnrrzbadob` (TIME chính) và `lhgjyujbodxsdnbttkln` (cũ, giữ paused — không tái sử dụng). | **Khả thi $0:** Org gói Free còn slot tạo **1 dự án Free mới cách ly** (`ap-southeast-1`) — chỉ thực thi khi anh duyệt và xác nhận giá $0 từ Supabase MCP. |
| **Cloudflare** (Account `1e6471cd334eaedfa609d98fa1442466`) | Đã đăng nhập qua MCP + Wrangler (`workers: write`, `workers_scripts: write`). Access org `ancient-frost-e7e5.cloudflareaccess.com` đang dùng 1 user seat; IdP hiện tại chỉ có **One-time PIN** (`b4b33010-608a-4d4e-a8a9-3273dd6afaa3`), **chưa có Google IdP**. | `meehoa-time-employee` (`chamcong.meehoasg.com`), `meehoa-time-staging` + Access App `6bc192e4-cc98-4565-9622-3432bdd6bc22`, cùng `meehoa-time-pilot`, OPS, Studio, Order Bot, CMS. | **Khả thi $0:** Tạo mới 2 Worker `*.meehoasg.workers.dev` (`meehoa-time-google-emp-test`, `meehoa-time-google-mgr-test`) và 1 Access App thử mới miễn phí (Workers Free & Access Free ≤ 50 user); Google IdP trong Access phụ thuộc bước Google Cloud của anh. |
| **Google Cloud** | Máy local không có `gcloud` CLI / env `GOOGLE_*`; chưa có OAuth 2.0 Web Client cho môi trường thử. | Không có cấu hình Google sản xuất nào. | **Khả thi $0:** Tạo 1 OAuth Client (Web App) ở trạng thái **Testing** (free, tối đa 100 test users; chỉ điền 1–2 email thử của chính anh). |
| **Công cụ cục bộ** | Đã chạy trực tiếp `deno 2.5.6` kiểm type cho cả 3 Edge Function entrypoints (`google-auth`, `admin-staff`, `employee-login`): **0 lỗi**. | Toàn bộ mã cô lập trên nhánh `feat/google-activation-auth`. | Sẵn sàng triển khai lên sandbox ngay khi anh cấp phép. |

---

## 2. Phương án duy nhất được chọn ($0, Cách ly hoàn toàn)

1. **Supabase sandbox riêng:** 1 dự án Free mới (`meehoa-time-google-sandbox`, `ap-southeast-1`, `$0`), áp dụng đủ 15 file migration, giữ `disable_signup = true`, nạp dữ liệu giả từ [seed-synthetic-sandbox.sql](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/seed-synthetic-sandbox.sql) (`QL_TEST_01`, `NV_TEST_01`, `NV_TEST_02`, không chứa Gmail nhân viên thật).
2. **Cloudflare cổng thử riêng:** 2 Worker mới hoàn toàn trên `*.meehoasg.workers.dev` theo 2 mẫu cấu hình không bí mật:
   - Nhân viên thử: [wrangler.employee-sandbox.template.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/wrangler.employee-sandbox.template.json) (`https://meehoa-time-google-emp-test.meehoasg.workers.dev`)
   - Quản lý thử: [wrangler.manager-sandbox.template.json](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/wrangler.manager-sandbox.template.json) (`https://meehoa-time-google-mgr-test.meehoasg.workers.dev`) + 1 Access App mới bật **Google** và giữ **One-time PIN** dự phòng.
3. **Google Cloud OAuth (Testing mode, $0):** 1 OAuth Client ID cho `meehoa-time-google-emp-test` (và/hoặc Client cho Cloudflare Access Google IdP), tuyệt đối **không** gửi link hay thu thập Gmail của nhân viên thật trong bước thử này.

### Phân công rõ: Em làm gì vs. Anh bắt buộc làm/duyệt gì

- **Em (Anti) tự làm sau khi anh duyệt bước tạo sandbox:**
  1. Tạo 1 dự án Supabase Free thử mới (`$0`) trong org `MEEHOA TIME` (hoặc nhận Ref dự án sandbox do anh chỉ định) và xác minh `disable_signup = true`.
  2. Áp dụng đủ 15 migration (bao gồm `20261213100000` và `20261213120000`), kiểm tra RLS 25/25 bảng và nạp dữ liệu giả bằng [seed-synthetic-sandbox.sql](file:///Users/heymac/Downloads/Mee%20Ch%E1%BA%A5m%20C%C3%B4ng/docs/google-sandbox/seed-synthetic-sandbox.sql).
  3. Deploy 3 Edge Functions (`employee-login`, `admin-staff`, `google-auth`) lên đúng dự án sandbox đó.
  4. Tạo 2 Worker thử (`meehoa-time-google-emp-test`, `meehoa-time-google-mgr-test`) và 1 Access App thử mới bảo vệ riêng `meehoa-time-google-mgr-test.meehoasg.workers.dev` (không chạm cổng staging/production đang dùng).
  5. Build và deploy bundle thử trỏ đúng Supabase sandbox cho cả 2 Worker.

- **Thao tác BẮT BUỘC ANH làm hoặc duyệt (không gửi secret qua chat):**
  1. **Duyệt phạm vi:** xác nhận đồng ý để Anti khởi tạo 1 dự án Supabase Free sandbox (`$0`), 2 Workers `*.workers.dev` thử và 1 Cloudflare Access App thử mới. *(Hoặc nếu org Free báo cần giải phóng slot / có phí, anh quyết định trước — Anti sẽ dừng ngay nếu không phải `$0`.)*
  2. **Trên Google Cloud Console (tài khoản Google của anh):**
     - Tạo **OAuth consent screen** (`External`, trạng thái **Testing**, phạm vi `openid`, `email`, `profile`), thêm **chỉ 1–2 email thử của chính anh** vào mục **Test users**.
     - Tạo **OAuth 2.0 Client ID (Web application)** cho cổng nhân viên thử:
       - Authorized JavaScript origins: `https://meehoa-time-google-emp-test.meehoasg.workers.dev`
       - Authorized redirect URIs: `https://meehoa-time-google-emp-test.meehoasg.workers.dev/`
     - (Nếu muốn thử 1 chạm Google cho Cloudflare Access): thêm Authorized redirect URI `https://ancient-frost-e7e5.cloudflareaccess.com/cdn-cgi/access/callback` (hoặc tạo OAuth Client riêng cho Zero Trust).
  3. **Nhập bí mật trực tiếp trên Dashboard (KHÔNG gửi qua chat):**
     - Trong **Supabase Dashboard (dự án sandbox) → Edge Functions → Secrets**: tự nhập `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, và thiết lập:
       - `EMPLOYEE_PORTAL_ORIGIN` = `https://meehoa-time-google-emp-test.meehoasg.workers.dev`
       - `GOOGLE_OAUTH_REDIRECT_URIS` = `https://meehoa-time-google-emp-test.meehoasg.workers.dev/`
       - `CF_ACCESS_ISSUER` = `https://ancient-frost-e7e5.cloudflareaccess.com`
       - `CF_ACCESS_AUD` = `<AUD của Access App thử mới>`
     - Trong **Cloudflare Zero Trust Dashboard → Settings → Authentication**: thêm **Google** Login Method với Client ID/Secret của anh, rồi gắn Google + One-time PIN + email thử của anh vào đúng Access App `meehoa-time-google-mgr-test`.
  4. **Gán email Chủ tiệm thử trong DB sandbox:** dùng SQL Editor của đúng dự án sandbox để gán `approved_manager_email` của dòng `QL_TEST_01` sang đúng email Google thử của anh (viết thường).

---

## 3. Checklist Thử Chuyển Trình Duyệt trên iPhone Thật & Google Thật

> Chỉ thực hiện bằng 1–2 Gmail thử của chính anh. **Không** rủ nhân viên, **không** gom Gmail nhân viên, **không** ghi dữ liệu công/lương thật.

### A. Mở link kích hoạt từ ứng dụng nhắn tin trên iPhone → chuyển sang Safari / Chrome
- [ ] **A1 (Quản lý tạo link thử):** Vào `https://meehoa-time-google-mgr-test.meehoasg.workers.dev` → qua Cloudflare Access bằng **Google** (và kiểm riêng **OTP** vẫn vào được làm dự phòng). Vào tab `Cài đặt → Liên kết Google & Kích hoạt` → tạo link kích hoạt cho `NV_TEST_01`.
- [ ] **A2 (Mở trong Zalo iOS):** Tự gửi link `https://meehoa-time-google-emp-test.meehoasg.workers.dev/?activate=...` vào cuộc trò chuyện riêng với chính mình trên **Zalo iPhone** → bấm mở ngay trong trình duyệt trong Zalo.
  - **Đạt khi:** Hiện hộp hướng dẫn tiếng Việt *"Vui lòng mở bằng Safari hoặc Chrome để đăng nhập Google"*; nút Google bị khóa tránh lỗi `disallowed_useragent`; URL vẫn giữ `?activate=...`; kiểm tra `staff_activation_links` thấy link **vẫn `status = 'active'`** (chưa bị trừ lượt).
- [ ] **A3 (Chuyển sang Safari / Chrome iOS):** Bấm nút menu góc màn hình Zalo → chọn **Mở bằng Safari** (hoặc nút *Sao chép link* rồi dán vào Safari/Chrome). Lặp lại tương tự với **Messenger iPhone**.
  - **Đạt khi:** Safari/Chrome nhận đúng token từ URL, sau đó xóa `?activate=...` khỏi thanh địa chỉ (`history.replaceState`), màn hình chỉ hiện lời mời kích hoạt (0 tên/lương nhân viên lộ trước khi xác nhận).

### B. Xác thực Google OAuth thật & Chờ duyệt 1 lần
- [ ] **B1 (Chọn Gmail nhân viên thử trong Safari/Chrome):** Bấm *Chọn tài khoản Google để gửi yêu cầu* → đăng nhập Google thật (tài khoản test khác hoặc tài khoản thử thứ 2 của anh).
  - **Đạt khi:** Google redirect về `https://meehoa-time-google-emp-test.meehoasg.workers.dev/?code=...&state=...`; `google-auth` kiểm tra chữ ký RS256 + `nonce` + callback allowlist; app báo **"Đã gửi yêu cầu liên kết Google · Yêu cầu đang chờ xác nhận"**.
- [ ] **B2 (Chặn trước khi duyệt):** Mở tab mới truy cập cổng nhân viên thử và bấm **Đăng nhập bằng Google** bằng Gmail vừa gửi yêu cầu (trước khi Chủ tiệm duyệt).
  - **Đạt khi:** Bị chặn rõ ràng (`GOOGLE_LINK_PENDING_APPROVAL`), **0 session** được cấp, không thấy lịch hay lương.
- [ ] **B3 (Chủ tiệm duyệt 1 lần & giữ nguyên dữ liệu):** Quay lại cổng quản lý thử → `Cài đặt → Liên kết Google & Kích hoạt` → đối chiếu đúng `NV_TEST_01` + Gmail Google đã xác minh → bấm **Duyệt liên kết**.
  - **Đạt khi:** `NV_TEST_01` giữ nguyên `profiles.id` (`...0012`), vẫn nguyên ca mẫu `2026-12-12` và dòng lương `140.000đ`.

### C. Đăng nhập sau duyệt, Cách ly dữ liệu & Thu hồi tức thì
- [ ] **C1 (Đăng nhập thật không cần mã/mật khẩu/OTP):** Trên iPhone Safari, bấm **Đăng nhập bằng Google** → chọn Gmail đã duyệt.
  - **Đạt khi:** Vào thẳng 4 tab nhân viên, chỉ thấy dữ liệu của `NV_TEST_01`, **không** thấy lương `NV_TEST_02`. Thử bấm *Đăng nhập bằng Google* bằng Gmail quản lý trên cổng nhân viên → bị chặn `MANAGER_PORTAL_REQUIRED`.
- [ ] **C2 (Gmail lạ & link đã dùng):** Thử mở lại link cũ hoặc bấm đăng nhập bằng Gmail khác chưa cấp link → đều bị chặn (`ACTIVATION_LINK_INVALID_OR_EXPIRED` / `GOOGLE_ACCOUNT_NOT_APPROVED`).
- [ ] **C3 (Đổi Gmail & Thu hồi quyền tức thì):**
  - Bấm *Gỡ Gmail để đổi tài khoản mới* với `NV_TEST_01` → phiên Safari đang mở bị vô hiệu ngay khi gọi dữ liệu/RLS, `profiles.id` & lương vẫn còn.
  - Bấm *Thu hồi quyền* với `NV_TEST_02` → `active = false`, `auth.users` bị khóa, `revoke_user_sessions` trả `verified = true` và `0` phiên còn sống.

---

## 4. Thu dọn sau thử nghiệm (trước khi cân nhắc gộp `main`)
- Giữ nguyên web thật `chamcong.meehoasg.com` và dự án `kuawjxyzmbdnrrzbadob` suốt thời gian thử.
- Sau khi hoàn tất mọi bước trên iPhone thật và có kết quả bằng chứng sạch, tổng hợp kết quả cho Codex nghiệm thu lại trước mọi thao tác gộp nhánh `main`.
- Xóa/tạm ngưng dự án sandbox và 2 Worker thử khi không còn nhu cầu thử nghiệm.
