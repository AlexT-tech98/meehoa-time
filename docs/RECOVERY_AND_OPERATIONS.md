# MEEHOA TIME — Hướng dẫn Khôi phục, Xem thử HTTPS & Bàn giao Triển khai

> **Trạng thái hiện tại:** **CHƯA SẴN SÀNG DEPLOY**  
> 1. Phiên MCP Supabase hiện tại vẫn chỉ nhìn thấy org `meehoasgg` (chứa OPS `zxnfhshnavbmvdthrmrd`), chưa có quyền truy cập org `MEEHOA TIME` (`get_project("lhgjyujbodxsdnbttkln")` trả `MCP error -32600`), nên **chưa thể dựng kho Supabase sạch mới** trong `MEEHOA TIME`.  
> 2. **Kiểm thử trên iPhone thật & GPS tại tiệm: CHƯA ĐẠT** (chưa có iPhone thật chạy thử qua Safari/GPS; đã chuẩn bị bản xem thử HTTPS riêng dùng dữ liệu giả).  
> 3. **Chưa thay đổi** DNS `meehoasg.com`, cài đặt GitHub Pages `chamcong.meehoasg.com`, nhánh `main`, hay hệ thống đang chạy của tiệm/OPS.

---

## 1. Bản xem thử HTTPS riêng (dữ liệu giả — không đụng web thật)

- **Link xem thử HTTPS:** `https://meehoa-time-preview.pages.dev/` (Cloudflare Pages project `meehoa-time-preview`, deployment `dab5a774-fd50-4f5c-869b-83712e685273`, tài khoản Cloudflare `Workjocelyn7@gmail.com`).
- **Tính chất an toàn:**
  - Tách biệt hoàn toàn với domain thật `chamcong.meehoasg.com`, GitHub Pages và toàn bộ Worker/CSDL của OPS.
  - Đóng gói với `VITE_MOCK_ACCEPTANCE=1` và **không nối URL/Key Supabase nào** (`hasSupabase = false`), toàn bộ dữ liệu chỉ nằm trong bộ nhớ/session trình duyệt.
  - Bản build sản xuất thông thường (khi không bật `VITE_MOCK_ACCEPTANCE=1`) đã được kiểm tra loại bỏ 100% mã/dữ liệu mock (`NO_MOCK_STORE_IN_PROD_BUNDLE`).

### Kịch bản ngắn để anh thử trên iPhone tại tiệm
*(Lưu ý: Mở trực tiếp trên Safari iPhone để trình duyệt cho phép GPS. Trên màn hình đăng nhập bản xem thử có sẵn 3 nút vào nhanh **1 chạm**, không cần nhập mật khẩu).*

1. **Thử chấm công & cảnh báo 20 phút (`NV giờ (NV01)`):**
   - Mở `https://meehoa-time-preview.pages.dev/` → xác nhận ổ khóa HTTPS hợp lệ → bấm nút **`NV giờ (NV01)`** → vào tab **`Chấm công GPS`**.
   - Kiểm tra tên ca hiển thị đúng ca được xếp trên lịch (không còn cố định `10:00–18:00`).
   - Đứng trong phạm vi `120m` (bật *Vị trí chính xác* trên iOS) → bấm **Check-in** (chỉ báo thành công sau khi xử lý xong), thử reload trang để xem trạng thái giữ nguyên.
   - Thử đứng ngoài vùng `> 120m` hoặc tắt mạng rồi bấm để xác nhận app báo lỗi rõ và không tạo lượt trùng.
   - *(Nếu chấm ra sau giờ kết thúc ca trên lịch, UI sẽ hiện đúng cảnh báo số phút làm thêm và nút **`Gửi yêu cầu tăng ca (... phút)`** để gửi cho quản lý duyệt; khi chưa duyệt sẽ không cộng vào lương).*
2. **Thử duyệt, tách quỹ lương & khóa kỳ (`Quản lý (QL01)`):**
   - Bấm badge tài khoản ở góc trên phải → chuyển sang **`Quản lý (QL01)`** (hoặc đăng xuất và bấm nút 1 chạm **`Quản lý (QL01)`**).
   - Xem tab **`Duyệt đơn`** (xem giải trình quên chấm công mẫu / tăng ca nếu vừa gửi), và xem tab **`Bảng lương`**: xác nhận tách riêng 3 mục **`Công theo ca`**, **`OT đã duyệt`**, **`Nhân lương ngày lễ`** (kèm **`Chờ duyệt`**) và dòng lưu ý phần công thức thử nghiệm chưa chốt chính thức.

---

## 2. Nhận diện phiên bản mã & các quy tắc đã khóa trên nhánh `fix/meehoa-time-recovery`

- **Repository:** `https://github.com/AlexT-tech98/meehoa-time` (nhánh `fix/meehoa-time-recovery`, tách khỏi `main` đang ở `62cd2d5`).
- **Quy tắc chấm công & tính công đã cập nhật trong mã và SQL (`202612070001_recovery_production_readiness.sql`, `lib/time-engine.ts`, `lib/mock-acceptance-store.ts`, `app/page.tsx`):**
  1. Lấy **ca đã xếp trên lịch làm chuẩn** đối chiếu giờ vào/ra thực tế.
  2. **Giữ nguyên giờ chấm gốc** trong `attendance_events`, **không làm tròn** (`rounding_minutes = 0`) và **không tự cộng thời gian ngoài ca vào lương**.
  3. **Đi trễ tối đa 5 phút** (`<= 5p` trong `grace_minutes`) vẫn tính **đủ cả ca** nếu các điều kiện còn lại của ca đã đủ (chấm vào + chấm ra hợp lệ và không về sớm).
  4. **Làm thêm sau ca (ví dụ ca 4 tiếng, đủ ca và ra muộn 20 phút):** chỉ ghi nhận **4 tiếng công thường**; hiển thị cảnh báo:
     > *"Bạn làm thêm 20 phút so với ca đã xếp. Nếu được yêu cầu ở lại hoặc có tăng ca, hãy gửi yêu cầu tăng ca để quản lý duyệt."*
     và chỉ cho phép gửi yêu cầu **tối đa đúng số phút thực tế ngoài ca (`20` phút)** qua RPC `submit_overtime_request`. Khi chưa duyệt **không tính vào lương**.
  5. **Quên chấm ra:** giữ ở trạng thái **chờ xác nhận** (`missing_check_out`), không tự coi là nghỉ và không tự cộng thành tăng ca.
  6. **Tách riêng 3 nhóm trong bảng lương & dữ liệu:** `Công theo ca` (`regular_minutes`), `OT đã duyệt` (`overtime_minutes`), và `Nhân lương ngày lễ` (`shifts.is_holiday` → `holiday_minutes`, để `holiday_amount = 0` chờ chủ tiệm chốt hệ số).

### Các mục CHƯA tự đặt — cần anh chốt trước khi áp dụng tính lương thật
*(Trong bản thử hiện tại chỉ dùng số thử để đối chiếu luồng, KHÔNG coi là chính sách thật):*

| Mục cần chốt | Hiện trạng thử nghiệm | Ghi chú để anh quyết định |
|---|---|---|
| **1. Hệ số ngày lễ** | `holiday_amount = 0` (tách riêng `holiday_minutes`) | Anh chốt hệ số nhân ngày lễ (ví dụ `2.0×`, `3.0×`, hoặc cộng thêm `+100%`/`+200%`). |
| **2. Hệ số tăng ca (OT)** | Tạm dùng **`1.5×`** làm số thử trong SQL/mock | Anh chốt áp dụng `1.5×`, `1.0×`, hay phân biệt ngày thường/cuối tuần/lễ. |
| **3. Cách tính tiền cho phút lẻ sau duyệt OT** | Tạm tính theo **số phút chính xác** `(phút_duyệt / 60) × đơn_giá × hệ_số` | Anh chốt trả theo từng phút chính xác sau duyệt hay làm tròn theo block (`15p` / `30p`). |
| **4. Lương tháng chia theo giờ hay ngày công** | Tạm chia theo giờ thực tế `phút / (26 × 8 × 60)` | Anh chốt chia theo giờ công thực tế hay theo số ngày đi làm / `26`. |

---

## 3. Hướng dẫn dựng kho Supabase sạch (`MEEHOA TIME`) — chạy 1 luồng SQL duy nhất

> **Cảnh báo:** Phiên này không có quyền vào org `MEEHOA TIME` (OPS `zxnfhshnavbmvdthrmrd` nằm ở org `meehoasgg` — tuyệt đối không đụng).

1. **Giải phóng suất Free (trên Dashboard org `MEEHOA TIME`):** kiểm tra lại dự án cũ `lhgjyujbodxsdnbttkln` (`MEEHOA CHECK IN`) xác nhận không phục vụ nhân viên thật → bấm **Pause project** (không xóa vĩnh viễn).
2. **Tạo dự án Free sạch mới** trong org `MEEHOA TIME` (ví dụ `meehoa-time-clean`, region Singapore/Tokyo).
3. **Chạy ĐÚNG MỘT luồng SQL** (tuyệt đối không chạy chồng hai luồng):
   - **Nếu dùng SQL Editor:** chạy toàn bộ `supabase/00_FULL_SETUP_MEEHOA_V1.sql`, rồi chạy tiếp `supabase/migrations/202612070001_recovery_production_readiness.sql`.
   - **Hoặc nếu dùng Supabase CLI (`supabase db push`):** chạy chuỗi 7 file trong `supabase/migrations/` (đã sửa guard ở `202610020001` để chạy tuần tự sạch từ đầu).
4. **Tạo user Owner đầu tiên trong Auth** và chạy `public.bootstrap_organization('<OWNER_UUID>'::uuid, ...)` trong SQL Editor (client API đã bị khóa không gọi được hàm này), rồi cập nhật `email` vào `public.profiles`.
5. **Deploy 2 Edge Functions:**
   - `supabase functions deploy employee-login --project-ref <NEW_PROJECT_REF> --no-verify-jwt`
   - `supabase functions deploy admin-staff --project-ref <NEW_PROJECT_REF>`
6. **Nối GitHub Actions Variables** (chỉ khi sẵn sàng phát hành): `SUPABASE_URL` và `SUPABASE_ANON_KEY` trỏ sang project mới (không đưa `service_role` key vào git hay frontend).

---

## 4. Phương án sửa HTTPS riêng cho web thật `chamcong.meehoasg.com` & Rollback

### Hiện trạng đã xác minh (không thay đổi gì lúc này)
- DNS `CNAME chamcong.meehoasg.com` → `alext-tech98.github.io.`, Cloudflare đang đặt `proxied: false` (DNS-only), `CAA meehoasg.com` rỗng.
- GitHub Pages của `AlexT-tech98/meehoa-time` đang có `https_enforced: false` và chứng chỉ TLS của `https://chamcong.meehoasg.com/` chưa khớp hostname.

### Cách sửa cô lập cho `chamcong.meehoasg.com` (khi được duyệt triển khai)
1. Giữ nguyên bản ghi `chamcong` trên Cloudflare dạng `CNAME → alext-tech98.github.io.` với **DNS only (`proxied: false`)** — không đụng các bản ghi OPS.
2. Trong repo `AlexT-tech98/meehoa-time` → **Settings → Pages → Custom domain**: bấm **Remove** `chamcong.meehoasg.com`, Save, đợi 1–2 phút rồi nhập lại `chamcong.meehoasg.com` để GitHub Pages cấp chứng chỉ Let's Encrypt mới.
3. Chờ xác nhận TLS `curl -Iv https://chamcong.meehoasg.com/` trả chứng chỉ hợp lệ & HTTP `200`, sau đó bật **Enforce HTTPS**.

### Thứ tự phát hành & Cách quay lại nếu có sự cố (Rollback)
- **Thứ tự:** (1) Anh chốt 4 chính sách lương chưa đặt → (2) Dựng kho sạch trong `MEEHOA TIME` + chạy thử kịch bản trên kho thật → (3) Cập nhật GitHub Variables trỏ kho mới + sửa HTTPS `chamcong.meehoasg.com` → (4) Merge `fix/meehoa-time-recovery` vào `main` → (5) Chạy song song 1 kỳ lương với bảng chấm công hiện tại.
- **Rollback nhanh (< 2 phút):**
  - Giao diện web: chạy `git revert -m 1 <merge_commit_sha>` trên `main` và push (hoặc chạy lại workflow deploy ổn định trước đó trên GitHub Actions).
  - Dữ liệu: giữ nguyên `attendance_events` (append-only), không chạy lệnh xóa/reset; mọi chênh lệch trong kỳ chạy song song tiếp tục đối soát theo bảng chấm công hiện tại của tiệm.
